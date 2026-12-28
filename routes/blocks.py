import re
from datetime import date as date_cls, timedelta

from flask import Response, jsonify, request

import aggregator
import storage
from web import app, _YMD_RE


@app.route('/api/blocks')
def get_blocks():
    return jsonify(storage.get_blocks())


@app.route('/api/blocks', methods=['POST'])
def post_block():
    data = request.get_json()
    refused = _refuse_dated_weekly(data)
    if refused:
        return refused
    days = data['days']
    for day in days:
        overlap = storage.validate_no_overlap(day, data['start_time'], data['end_time'])
        if overlap:
            return jsonify({'error': f'Overlaps with {overlap}'}), 409
    blocks = []
    for day in days:
        block = storage.create_block(
            data['label'], data['color'], day,
            data['start_time'], data['end_time'], data.get('area_id'),
            data.get('location_id'), data.get('domain_id'),
            data.get('description') or '', data.get('priority')
        )
        blocks.append(block)
    return jsonify(blocks), 201


@app.route('/api/blocks/<int:id>', methods=['DELETE'])
def delete_block(id):
    effective_from = request.args.get('effective_from') or None
    if effective_from:
        if not _YMD_RE.match(effective_from):
            return jsonify({'error': 'effective_from must be YYYY-MM-DD'}), 400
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
    refused = _refuse_dated_weekly(data)
    if refused:
        return refused
    effective_from = data.pop('effective_from', None) or None
    if effective_from:
        if not _YMD_RE.match(effective_from):
            return jsonify({'error': 'effective_from must be YYYY-MM-DD'}), 400
        return jsonify(storage.schedule_block_change(id, data, effective_from))
    if set(data) == {'active'}:
        return jsonify(storage.set_block_active(id, data['active']))
    overlap = storage.validate_no_overlap(
        data['day_of_week'], data['start_time'], data['end_time'], exclude_id=id
    )
    if overlap:
        return jsonify({'error': f'Overlaps with {overlap}'}), 409
    block = storage.update_block(
        id, data['label'], data['color'], data['day_of_week'],
        data['start_time'], data['end_time'], data.get('area_id'),
        data.get('location_id'), data.get('domain_id'),
        {k: data[k] for k in ('description', 'priority') if k in data}
    )
    return jsonify(block)


@app.route('/api/overrides')
def get_overrides():
    date = request.args.get('date', '')
    return jsonify(storage.get_overrides_for_date(date))


@app.route('/api/overrides', methods=['POST'])
def post_override():
    data = request.get_json()
    fields = {}
    if 'cancelled' in data:
        fields['cancelled'] = 1 if data['cancelled'] else 0
    if 'start_time' in data:
        fields['start_time'] = data['start_time']
    if 'end_time' in data:
        fields['end_time'] = data['end_time']
    override = storage.upsert_override(data['block_id'], data['date'], **fields)
    return jsonify(override), 201


@app.route('/api/overrides/<int:id>', methods=['DELETE'])
def delete_override(id):
    storage.delete_override(id)
    return '', 204


WEEKLY_ONLY = ('days', 'day_of_week', 'effective_from', 'active', 'priority')


def _refuse_dated_weekly(data):
    if 'date' in (data or {}):
        return jsonify({'error': 'the weekly schedule has no dates — a block for one '
                                 'date is POST /api/day-blocks, a weekly block\'s one '
                                 'date is POST /api/overrides'}), 400
    return None


def _day_block_body(data, partial):
    out = {}
    if 'date' in data or not partial:
        if not _YMD_RE.match(str(data.get('date') or '')):
            return None, 'date must be YYYY-MM-DD'
        out['date'] = data['date']
    if 'start_min' in data or 'end_min' in data or not partial:
        span, err = _plan_span_bounds(data)
        if err:
            return None, 'start_min and end_min are minutes from that date\'s midnight, ' \
                         'at least 5 apart, ending by 2880'
        out['start_min'], out['end_min'] = span
    if 'label' in data or not partial:
        label = str(data.get('label') or '').strip()
        if not label:
            return None, 'a block needs a label'
        out['label'] = label
    if 'color' in data or not partial:
        if not re.match(r'^#[0-9a-fA-F]{6}$', str(data.get('color') or '')):
            return None, 'color must be #rrggbb'
        out['color'] = data['color']
    for k in ('area_id', 'domain_id', 'location_id'):
        if k in data:
            out[k] = data[k] or None
    if 'description' in data:
        out['description'] = str(data.get('description') or '')
    return out, None


@app.route('/api/day-blocks')
def get_day_blocks_route():
    start = request.args.get('from') or ''
    end = request.args.get('to') or start
    if not (_YMD_RE.match(start) and _YMD_RE.match(end)):
        return jsonify({'error': 'from and to must be YYYY-MM-DD'}), 400
    return jsonify(storage.get_day_blocks(start, end))


@app.route('/api/day-blocks', methods=['POST'])
def post_day_block():
    data = request.get_json(force=True) or {}
    weekly = [k for k in WEEKLY_ONLY if k in data]
    if weekly:
        return jsonify({'error': f'{", ".join(weekly)} belong to the weekly schedule '
                                 '(/api/blocks); a day block is one date'}), 400
    body, err = _day_block_body(data, partial=False)
    if err:
        return jsonify({'error': err}), 400
    return jsonify(storage.create_day_block(
        body['date'], body['start_min'], body['end_min'], body['label'], body['color'],
        body.get('area_id'), body.get('domain_id'), body.get('location_id'),
        body.get('description') or '', id=data.get('id') or None)), 201


@app.route('/api/day-blocks/<int:id>', methods=['GET', 'PATCH', 'DELETE'])
def day_block_route(id):
    row = storage.get_day_block(id)
    if not row:
        return jsonify({'error': 'no such day block'}), 404
    if request.method == 'GET':
        return jsonify(row)
    if request.method == 'DELETE':
        if row.get('group_id'):
            storage.float_group(row['group_id'])
        else:
            storage.delete_day_block(id)
        return '', 204
    data = request.get_json(force=True) or {}
    weekly = [k for k in WEEKLY_ONLY if k in data]
    if weekly:
        return jsonify({'error': f'{", ".join(weekly)} belong to the weekly schedule '
                                 '(/api/blocks); a day block is one date'}), 400
    if ('start_min' in data) != ('end_min' in data):
        return jsonify({'error': 'send start_min and end_min together'}), 400
    body, err = _day_block_body(data, partial=True)
    if err:
        return jsonify({'error': err}), 400
    return jsonify(storage.update_day_block(id, body))


EXPORT_DAYS = 8 * 7


@app.route('/api/blocks/export.ics')
def export_blocks_ics():
    first = date_cls.today()
    days = [first + timedelta(days=n) for n in range(EXPORT_DAYS)]
    return Response(aggregator.blocks_ics(
        [(d, storage.block_segments_for(d.isoformat())) for d in days]),
        mimetype='text/calendar')


def _plan_span_bounds(data):
    try:
        start = int(data.get('start_min'))
        end = int(data.get('end_min'))
    except (TypeError, ValueError):
        return None, (jsonify({'error': 'start_min and end_min must be whole minutes'}), 400)
    if start < 0 or end > 2880 or end - start < 5:
        return None, (jsonify({'error': 'a span runs at least 5 minutes, inside two days'}), 400)
    return (start, end), None
