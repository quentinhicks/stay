import re
from datetime import date as date_cls, timedelta

from flask import Response, jsonify, request

import aggregator
import storage
from web import app, _YMD_RE
from storage import Refused


@app.route('/api/blocks')
def get_blocks():
    return jsonify(storage.get_blocks())


@app.route('/api/blocks', methods=['POST'])
def post_block():
    data = request.get_json()
    _refuse_dated_weekly(data)
    days = data['days']
    for day in days:
        overlap = storage.validate_no_overlap(day, data['start_time'], data['end_time'])
        if overlap:
            raise Refused(f'Overlaps with {overlap}', 409)
    return jsonify([storage.create_block(**dict(data, day_of_week=day)) for day in days]), 201


@app.route('/api/blocks/<int:id>', methods=['DELETE'])
def delete_block(id):
    effective_from = request.args.get('effective_from') or None
    if effective_from:
        if not _YMD_RE.match(effective_from):
            raise Refused('effective_from must be YYYY-MM-DD')
        return jsonify(storage.schedule_block_change(
            id, {storage.BLOCK_DELETE_FIELD: 1}, effective_from))
    storage.delete_block(id)
    return '', 204


@app.route('/api/blocks/<int:id>/scheduled/<field>', methods=['DELETE'])
def cancel_block_scheduled(id, field):
    storage.cancel_block_change(id, field)
    return jsonify(storage.block_scheduled_changes(id))


@app.route('/api/blocks/<int:id>', methods=['PATCH'])
def patch_block(id):
    data = request.get_json()
    _refuse_dated_weekly(data)
    effective_from = data.pop('effective_from', None) or None
    if effective_from:
        if not _YMD_RE.match(effective_from):
            raise Refused('effective_from must be YYYY-MM-DD')
        return jsonify(storage.schedule_block_change(id, data, effective_from))
    if set(data) == {'active'}:
        return jsonify(storage.set_block_active(id, data['active']))
    overlap = storage.validate_no_overlap(
        data['day_of_week'], data['start_time'], data['end_time'], exclude_id=id
    )
    if overlap:
        raise Refused(f'Overlaps with {overlap}', 409)
    return jsonify(storage.update_block(id, **data))


@app.route('/api/overrides')
def get_overrides():
    date = request.args.get('date', '')
    return jsonify(storage.get_overrides_for_date(date))


@app.route('/api/overrides', methods=['POST'])
def post_override():
    data = request.get_json()
    fields = {k: data[k] for k in ('start_time', 'end_time') if k in data}
    if 'cancelled' in data:
        fields['cancelled'] = 1 if data['cancelled'] else 0
    return jsonify(storage.upsert_override(data['block_id'], data['date'], **fields)), 201


@app.route('/api/overrides/<int:id>', methods=['DELETE'])
def delete_override(id):
    storage.delete_override(id)
    return '', 204


WEEKLY_ONLY = ('days', 'day_of_week', 'effective_from', 'active', 'priority')


def _refuse_dated_weekly(data):
    if 'date' in (data or {}):
        raise Refused('the weekly schedule has no dates — a block for one '
                      'date is POST /api/day-blocks, a weekly block\'s one '
                      'date is POST /api/overrides')


def _day_block_span(data):
    start, end = data.get('start_min'), data.get('end_min')
    if not all(str(n).lstrip('-').isdigit() for n in (start, end)) or int(start) < 0 or int(end) > 2880 \
            or int(end) - int(start) < 5:
        raise Refused('start_min and end_min are minutes from that date\'s midnight, at least 5 apart, ending by 2880')
    return int(start), int(end)


def _day_block_body(data, partial):
    weekly = [k for k in WEEKLY_ONLY if k in data]
    if weekly:
        raise Refused(f'{", ".join(weekly)} belong to the weekly schedule '
                      '(/api/blocks); a day block is one date')
    out = {}
    if 'date' in data or not partial:
        if not _YMD_RE.match(str(data.get('date') or '')):
            raise Refused('date must be YYYY-MM-DD')
        out['date'] = data['date']
    if 'start_min' in data or 'end_min' in data or not partial:
        out['start_min'], out['end_min'] = _day_block_span(data)
    if 'label' in data or not partial:
        label = str(data.get('label') or '').strip()
        if not label:
            raise Refused('a block needs a label')
        out['label'] = label
    if 'color' in data or not partial:
        if not re.match(r'^#[0-9a-fA-F]{6}$', str(data.get('color') or '')):
            raise Refused('color must be #rrggbb')
        out['color'] = data['color']
    for k in ('area_id', 'location_id'):
        if k in data:
            out[k] = data[k] or None
    if 'description' in data:
        out['description'] = str(data.get('description') or '')
    return out


@app.route('/api/day-blocks')
def get_day_blocks_route():
    start = request.args.get('from') or ''
    end = request.args.get('to') or start
    if not (_YMD_RE.match(start) and _YMD_RE.match(end)):
        raise Refused('from and to must be YYYY-MM-DD')
    return jsonify(storage.get_day_blocks(start, end))


@app.route('/api/day-blocks', methods=['POST'])
def post_day_block():
    data = request.get_json(force=True) or {}
    body = _day_block_body(data, partial=False)
    return jsonify(storage.create_day_block(
        body['date'], body['start_min'], body['end_min'], body['label'], body['color'],
        body.get('area_id'), body.get('location_id'),
        body.get('description') or '', id=data.get('id') or None)), 201


@app.route('/api/day-blocks/<int:id>', methods=['GET', 'PATCH', 'DELETE'])
def day_block_route(id):
    row = storage.get_day_block(id)
    if not row:
        raise Refused('no such day block', 404)
    if request.method == 'GET':
        return jsonify(row)
    if request.method == 'DELETE':
        if row.get('group_id'):
            storage.float_group(row['group_id'])
        else:
            storage.delete_day_block(id)
        return '', 204
    data = request.get_json(force=True) or {}
    body = _day_block_body(data, partial=True)
    return jsonify(storage.update_day_block(id, body))


EXPORT_DAYS = 8 * 7


@app.route('/api/blocks/export.ics')
def export_blocks_ics():
    first = date_cls.today()
    days = [first + timedelta(days=n) for n in range(EXPORT_DAYS)]
    return Response(aggregator.blocks_ics(
        [(d, storage.block_segments_for(d.isoformat())) for d in days]),
        mimetype='text/calendar')
