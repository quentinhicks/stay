from datetime import date as date_cls

from flask import jsonify, request

import schedule
import storage
from web import app


_SOURCE_FIELDS = ('title', 'start', 'duration', 'recurrenceRules',
                  'overrides', 'entries', 'follows', 'ends')


def _with_label(row):
    if not row:
        return row
    resolve, _ = storage.schedule_resolver()
    try:
        row['label'] = schedule.describe(resolve(row['uid']), resolve)
    except schedule.Cycle:
        row['label'] = 'broken: this schedule refers to itself'
    return row


@app.route('/api/schedules')
def get_schedules_route():
    return jsonify(storage.get_schedule_sources(
        request.args.get('date'),
        include_unnamed=request.args.get('unnamed') == '1'))


@app.route('/api/schedules', methods=['POST'])
def post_schedule():
    data = request.get_json()
    kind = data.get('kind')
    if kind not in schedule.KINDS:
        return jsonify({'error': 'kind must be rule, schedule or derived'}), 400
    fields = {k: data[k] for k in _SOURCE_FIELDS if k in data}
    try:
        return jsonify(_with_label(storage.create_schedule_source(kind, **fields))), 201
    except schedule.Cycle as e:
        return jsonify({'error': f'that would make {e} contain itself'}), 400


@app.route('/api/schedules/<uid>', methods=['PATCH'])
def patch_schedule(uid):
    data = request.get_json()
    fields = {k: data[k] for k in _SOURCE_FIELDS if k in data}
    if data.get('kind') in schedule.KINDS:
        fields['kind'] = data['kind']
    try:
        row = storage.update_schedule_source(uid, **fields)
    except schedule.Cycle as e:
        return jsonify({'error': f'that would make {e} contain itself'}), 400
    return jsonify(_with_label(row)) if row else ('', 404)


@app.route('/api/schedules/<uid>', methods=['DELETE'])
def delete_schedule(uid):
    storage.delete_schedule_source(uid)
    return '', 204


@app.route('/api/tag-times')
def get_tag_times_route():
    return jsonify(storage.get_tag_times())


@app.route('/api/tag-times', methods=['POST'])
def post_tag_time():
    data = request.get_json()
    tag = (data.get('tag') or '').strip().lower()
    if not tag or not data.get('source_uid'):
        return jsonify({'error': 'tag and source_uid are required'}), 400
    storage.set_tag_time(tag, data['source_uid'])
    return jsonify(storage.get_tag_times()), 201


@app.route('/api/tag-times/<tag>', methods=['DELETE'])
def delete_tag_time_route(tag):
    storage.delete_tag_time(tag)
    return '', 204


@app.route('/api/tag-daily')
def get_tag_daily_route():
    date = request.args.get('date') or date_cls.today().isoformat()
    return jsonify({'tags': storage.get_tag_daily(),
                    'live': storage.tag_daily_live(),
                    'answers': storage.get_tag_day(date)})


@app.route('/api/tag-daily', methods=['POST'])
def post_tag_daily():
    data = request.get_json() or {}
    tag = (data.get('tag') or '').strip().lower()
    if not tag:
        return jsonify({'error': 'tag is required'}), 400
    storage.set_tag_daily(tag, bool(data.get('on', True)))
    return jsonify({'tags': storage.get_tag_daily(),
                    'live': storage.tag_daily_live()}), 201


@app.route('/api/tag-daily/answer', methods=['POST'])
def post_tag_day():
    data = request.get_json() or {}
    tag = (data.get('tag') or '').strip().lower()
    if not tag:
        return jsonify({'error': 'tag is required'}), 400
    date = data.get('date') or date_cls.today().isoformat()
    return jsonify(storage.set_tag_day(tag, date, data.get('applies')))


@app.route('/api/tag-devices')
def get_tag_devices_route():
    return jsonify(storage.get_tag_devices())


@app.route('/api/tag-devices', methods=['POST'])
def post_tag_device():
    data = request.get_json()
    tag = (data.get('tag') or '').strip().lower()
    device = (data.get('device') or '').strip().lower()
    if not tag or device not in ('pc', 'phone'):
        return jsonify({'error': 'tag and device (pc|phone) are required'}), 400
    storage.set_tag_device(tag, device)
    return jsonify(storage.get_tag_devices()), 201


@app.route('/api/tag-devices/<tag>', methods=['DELETE'])
def delete_tag_device_route(tag):
    storage.delete_tag_device(tag)
    return '', 204


@app.route('/api/tag-locations')
def get_tag_locations_route():
    return jsonify(storage.get_tag_locations())


@app.route('/api/tag-locations', methods=['POST'])
def post_tag_location():
    data = request.get_json()
    tag = (data.get('tag') or '').strip().lower()
    if not tag or not data.get('location_id'):
        return jsonify({'error': 'tag and location_id are required'}), 400
    storage.set_tag_location(tag, data['location_id'])
    return jsonify(storage.get_tag_locations()), 201


@app.route('/api/tag-locations/<tag>', methods=['DELETE'])
def delete_tag_location_route(tag):
    storage.delete_tag_location(tag)
    return '', 204
