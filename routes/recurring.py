import re

from flask import jsonify, request

import storage
from web import app


@app.route('/api/recurring')
def get_recurring():
    return jsonify(storage.get_recurring_tasks())


RECURRING_KINDS = ('weekly', 'monthly_nth', 'monthly_date', 'every_n_days')

def _deadline_md(value):
    if value in (None, ''):
        return None, None
    m = re.fullmatch(r'(\d{1,2})-(\d{1,2})', str(value).strip())
    if not m:
        return None, 'deadline_md must be MM-DD'
    month, dom = int(m.group(1)), int(m.group(2))
    if not (1 <= month <= 12 and 1 <= dom <= 31):
        return None, 'deadline_md must be a real month and day'
    return '%02d-%02d' % (month, dom), None


@app.route('/api/recurring', methods=['POST'])
def post_recurring():
    data = request.get_json()
    if data.get('kind') not in RECURRING_KINDS:
        return jsonify({'error': 'invalid kind'}), 400
    if data.get('spawn') not in (None, 'item', 'project'):
        return jsonify({'error': 'spawn must be item or project'}), 400
    md, err = _deadline_md(data.get('deadline_md'))
    if err:
        return jsonify({'error': err}), 400
    task = storage.create_recurring_task(
        data['name'], data.get('area_id'), data['kind'],
        data.get('days_of_week'), data.get('nth'), data.get('weekday'),
        data.get('interval') or 1, data['anchor_date'], data.get('project_id'),
        spawn=data.get('spawn') or 'item', deadline_md=md, notes=data.get('notes'),
        domain_id=data.get('domain_id')
    )
    return jsonify(task), 201


@app.route('/api/recurring/<int:id>', methods=['PATCH'])
def patch_recurring(id):
    data = request.get_json()
    kwargs = {}
    for key in ('active', 'project_id', 'name', 'area_id', 'domain_id', 'days_of_week', 'nth',
                'weekday', 'interval', 'anchor_date', 'notes'):
        if key in data:
            kwargs[key] = data[key]
    if 'kind' in data:
        if data['kind'] not in RECURRING_KINDS:
            return jsonify({'error': 'invalid kind'}), 400
        kwargs['kind'] = data['kind']
    if 'spawn' in data:
        if data['spawn'] not in ('item', 'project'):
            return jsonify({'error': 'spawn must be item or project'}), 400
        kwargs['spawn'] = data['spawn']
    if 'deadline_md' in data:
        md, err = _deadline_md(data['deadline_md'])
        if err:
            return jsonify({'error': err}), 400
        kwargs['deadline_md'] = md
    if not kwargs:
        return jsonify({'error': 'nothing to update'}), 400
    task = storage.update_recurring_task(id, **kwargs)
    return jsonify(task)


@app.route('/api/recurring/<int:id>', methods=['DELETE'])
def delete_recurring(id):
    storage.delete_recurring_task(id)
    return '', 204
