import re
from datetime import datetime

from flask import jsonify, request

import day_marks
import storage
from web import app, _YMD_RE


def _mark_minute(role, time):
    if not re.match(r'^(([01]?\d|2[0-3]):[0-5]\d|24:00)$', str(time or '')):
        return None
    return day_marks.minute_of(role, time)


def _mark_gated(node):
    return jsonify({'error': f'“{node["label"]}” sets this time while it is on. Move the gate instead',
                    'gate_id': node['id']}), 409


@app.route('/api/day-marks', methods=['GET'])
def get_day_marks():
    storage.qr_apply_due_pending_changes(datetime.now().isoformat())
    return jsonify(day_marks.summary())


@app.route('/api/day-marks/<role>', methods=['PUT', 'DELETE'])
def put_day_mark(role):
    if role not in day_marks.ROLES:
        return jsonify({'error': 'wake or sleep'}), 404
    storage.qr_apply_due_pending_changes(datetime.now().isoformat())
    if request.method == 'DELETE':
        day_marks.clear(role)
        return jsonify(day_marks.summary())
    data = request.get_json(silent=True) or {}
    node, gated = day_marks.linked(role), day_marks.summary()[role]['gate_days']
    if 'usual' in data:
        week = data['usual']
        if not (isinstance(week, list) and len(week) == 7 and all(type(m) is int and 0 <= m < 2880 for m in week)):
            return jsonify({'error': 'usual is seven whole minutes, Monday first'}), 400
        storage.set_day_mark_week(role, dict(enumerate(week)))
        return jsonify(day_marks.summary())
    minute = _mark_minute(role, data.get('time'))
    if minute is None:
        return jsonify({'error': 'time must be HH:MM'}), 400
    days = data.get('days', list(range(7)))
    if not isinstance(days, list) or not days or any(type(d) is not int or not 0 <= d <= 6 for d in days):
        return jsonify({'error': 'days are weekdays, 0 (Monday) to 6'}), 400
    free = [d for d in days if d not in gated]
    if not free:
        return _mark_gated(node)
    storage.set_day_mark_week(role, {**day_marks.usual(role), **{d: minute for d in free}})
    return jsonify(day_marks.summary())


@app.route('/api/day-marks/<role>/days/<ymd>', methods=['PUT', 'DELETE'])
def put_day_mark_day(role, ymd):
    if role not in day_marks.ROLES:
        return jsonify({'error': 'wake or sleep'}), 404
    if not _YMD_RE.match(ymd):
        return jsonify({'error': 'date must be YYYY-MM-DD'}), 400
    storage.qr_apply_due_pending_changes(datetime.now().isoformat())
    node = day_marks.linked(role)
    if day_marks.governed(node, ymd):
        return _mark_gated(node)
    now = day_marks.on(role, ymd)
    if request.method == 'DELETE':
        storage.drop_day_mark_on(role, ymd)
        if now and (day_marks.on(role, ymd) or {}).get('moved'):
            storage.set_day_mark_on(role, ymd, now['usual'])
        return jsonify(day_marks.on(role, ymd))
    minute = _mark_minute(role, (request.get_json(silent=True) or {}).get('time'))
    if minute is None:
        return jsonify({'error': 'time must be HH:MM'}), 400
    if not now:
        return jsonify({'error': 'Set the usual time first'}), 400
    storage.set_day_mark_on(role, ymd, minute)
    return jsonify(day_marks.on(role, ymd))
