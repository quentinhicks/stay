from flask import jsonify, request

import storage
from web import app


@app.route('/api/areas')
def get_areas():
    return jsonify(storage.get_areas())


VALID_PROJECT_TYPES = {'standard', 'review', 'sleep', 'routine'}


@app.route('/api/areas', methods=['POST'])
def post_area():
    data = request.get_json()
    type_ = data.get('type', 'standard')
    if type_ not in VALID_PROJECT_TYPES:
        return jsonify({'error': 'type must be standard, review, sleep, or routine'}), 400
    project = storage.create_area(data['name'], type_, data.get('domain_id'))
    return jsonify(project), 201


@app.route('/api/areas/order', methods=['PUT'])
def put_area_order():
    ids = (request.get_json() or {}).get('ids')
    if not isinstance(ids, list) or not all(isinstance(i, int) for i in ids):
        return jsonify({'error': 'ids must be a list of area ids'}), 400
    return jsonify(storage.set_area_order(ids))


@app.route('/api/areas/<int:id>', methods=['PATCH'])
def patch_area(id):
    data = request.get_json()
    if 'type' in data:
        if data['type'] not in VALID_PROJECT_TYPES:
            return jsonify({'error': 'type must be standard, review, sleep, or routine'}), 400
        project = storage.set_project_type(id, data['type'])
    elif 'domain_id' in data:
        project = storage.set_area_domain(id, data['domain_id'])
    elif 'qr_node_id' in data:
        project = storage.set_area_qr_node(id, data['qr_node_id'])
    elif 'name' in data:
        name = (data['name'] or '').strip()
        if not name:
            return jsonify({'error': 'An area needs a name.'}), 400
        project = storage.rename_area(id, name)
    else:
        project = storage.set_project_active(id, data['active'])
    return jsonify(project)


@app.route('/api/domains')
def get_domains():
    return jsonify(storage.get_domains())


@app.route('/api/domains', methods=['POST'])
def post_domain():
    data = request.get_json()
    name = (data.get('name') or '').strip()
    if not name:
        return jsonify({'error': 'name is required'}), 400
    return jsonify(storage.create_domain(name, (data.get('color') or '').strip() or None)), 201


@app.route('/api/domains/<int:id>', methods=['PATCH'])
def patch_domain(id):
    data = request.get_json() or {}
    name = None
    if 'name' in data:
        name = (data.get('name') or '').strip()
        if not name:
            return jsonify({'error': 'name is required'}), 400
    active = data.get('active') if 'active' in data else None
    color = storage._UNSET
    if 'color' in data:
        color = (data.get('color') or '').strip()
    if name is None and active is None and color is storage._UNSET:
        return jsonify({'error': 'name, active or color is required'}), 400
    return jsonify(storage.update_domain(id, name, active, color))


@app.route('/api/domains/<int:id>', methods=['DELETE'])
def delete_domain_route(id):
    storage.delete_domain(id)
    return '', 204


@app.route('/api/areas/<int:id>', methods=['DELETE'])
def delete_area(id):
    storage.delete_area(id)
    return '', 204
