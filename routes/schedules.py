
from flask import jsonify, request

import schedule
import storage
from web import app
from storage import Refused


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


@app.route('/api/schedules', methods=['POST'])
def post_schedule():
    data = request.get_json()
    kind = data.get('kind')
    if kind not in schedule.KINDS:
        raise Refused('kind must be rule, schedule or derived')
    fields = {k: data[k] for k in _SOURCE_FIELDS if k in data}
    try:
        return jsonify(_with_label(storage.create_schedule_source(kind, **fields))), 201
    except schedule.Cycle as e:
        raise Refused(f'that would make {e} contain itself')
