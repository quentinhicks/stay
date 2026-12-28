import re

from flask import jsonify, request

import storage
from web import app, given
from storage import Refused


@app.route('/api/recurring')
def get_recurring():
    return jsonify(storage.get_recurring_tasks())


RECURRING_KINDS = ('weekly', 'monthly_nth', 'monthly_date', 'every_n_days')

def _deadline_md(value):
    if value in (None, ''):
        return None
    m = re.fullmatch(r'(\d{1,2})-(\d{1,2})', str(value).strip())
    if not m:
        raise Refused('deadline_md must be MM-DD')
    month, dom = int(m.group(1)), int(m.group(2))
    if not (1 <= month <= 12 and 1 <= dom <= 31):
        raise Refused('deadline_md must be a real month and day')
    return '%02d-%02d' % (month, dom)


def _recurring_body(data):
    out = given(data, *storage.RECURRING_FIELDS)
    if 'kind' in out and out['kind'] not in RECURRING_KINDS:
        raise Refused('invalid kind')
    if 'spawn' in out and out['spawn'] not in ('item', 'project'):
        raise Refused('spawn must be item or project')
    if 'deadline_md' in out:
        out['deadline_md'] = _deadline_md(out['deadline_md'])
    return out


@app.route('/api/recurring', methods=['POST'])
def post_recurring():
    data = request.get_json()
    return jsonify(storage.create_recurring_task(**_recurring_body(dict(
        data, kind=data.get('kind'), interval=data.get('interval') or 1, spawn=data.get('spawn') or 'item')))), 201


@app.route('/api/recurring/<int:id>', methods=['PATCH'])
def patch_recurring(id):
    fields = _recurring_body(request.get_json())
    if not fields:
        raise Refused('nothing to update')
    return jsonify(storage.update_recurring_task(id, **fields))


@app.route('/api/recurring/<int:id>', methods=['DELETE'])
def delete_recurring(id):
    storage.delete_recurring_task(id)
    return '', 204
