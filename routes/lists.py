from flask import jsonify, request

import storage
from web import app, _touch_and_sync_inbox


@app.route('/api/occasions')
def get_occasions_route():
    return jsonify(storage.get_occasions())


@app.route('/api/occasions', methods=['POST'])
def post_occasion_route():
    data = request.get_json() or {}
    name = (data.get('name') or '').strip()
    match_text = (data.get('match_text') or '').strip()
    if not name or not match_text:
        return jsonify({'error': 'an occasion needs a name and a word to match'}), 400
    return jsonify(storage.create_occasion(name, match_text)), 201


@app.route('/api/occasions/<int:id>', methods=['PATCH'])
def patch_occasion_route(id):
    data = request.get_json() or {}
    kwargs = {}
    for f in ('name', 'match_text'):
        if f in data:
            v = (data[f] or '').strip()
            if not v:
                return jsonify({'error': f'{f} cannot be empty'}), 400
            kwargs[f] = v
    if 'active' in data:
        kwargs['active'] = data['active']
    occ = storage.update_occasion(id, **kwargs)
    if occ is None:
        return jsonify({'error': 'no such occasion'}), 404
    return jsonify(occ)


@app.route('/api/occasions/<int:id>', methods=['DELETE'])
def delete_occasion_route(id):
    storage.delete_occasion(id)
    return '', 204


@app.route('/api/occasions/<int:id>/items', methods=['POST'])
def post_occasion_item_route(id):
    data = request.get_json() or {}
    content = (data.get('content') or '').strip()
    if not content:
        return jsonify({'error': 'the action needs text'}), 400
    return jsonify(storage.add_occasion_item(
        id, content,
        area_id=data.get('area_id'), project_id=data.get('project_id'),
        tags=data.get('tags') or '', notes=data.get('notes') or '',
        domain_id=data.get('domain_id'))), 201


@app.route('/api/occasions/items/<int:item_id>', methods=['DELETE'])
def delete_occasion_item_route(item_id):
    storage.delete_occasion_item(item_id)
    return '', 204


@app.route('/api/routine-items')
def get_routine_items_route():
    return jsonify(storage.get_routine_items())


@app.route('/api/routine-items', methods=['POST'])
def post_routine_item():
    data = request.get_json()
    content = (data.get('content') or '').strip()
    if not content:
        return jsonify({'error': 'content is required'}), 400
    return jsonify(storage.create_routine_item(data['area_id'], content)), 201


@app.route('/api/routine-items/<int:id>', methods=['PATCH'])
def patch_routine_item(id):
    data = request.get_json()
    item = storage.update_routine_item(id, content=data.get('content'), done=data.get('done'))
    return jsonify(item)


@app.route('/api/routine-items/<int:id>', methods=['DELETE'])
def delete_routine_item_route(id):
    storage.delete_routine_item(id)
    return '', 204


@app.route('/api/ref')
def get_ref_route():
    return jsonify(storage.get_ref_lists())


@app.route('/api/ref/lists', methods=['POST'])
def post_ref_list():
    data = request.get_json()
    name = (data.get('name') or '').strip()
    if not name:
        return jsonify({'error': 'name is required'}), 400
    try:
        return jsonify(storage.create_ref_list(name, data.get('parent_id'),
                                               data.get('kind') or 'list', data.get('body') or '')), 201
    except ValueError as e:
        return jsonify({'error': str(e)}), 400


@app.route('/api/ref/lists/<int:id>', methods=['PATCH'])
def patch_ref_list(id):
    data = request.get_json()
    name = data.get('name')
    if name is not None:
        name = name.strip()
        if not name:
            return jsonify({'error': 'name is required'}), 400
    try:
        return jsonify(storage.update_ref_list(
            id, name=name, body=data.get('body'),
            parent_id=data['parent_id'] if 'parent_id' in data else storage._UNSET,
            base=data.get('base')))
    except storage.Stale as e:
        return jsonify({'error': str(e), 'body': e.body}), 409
    except ValueError as e:
        return jsonify({'error': str(e)}), 400


@app.route('/api/ref/lists/<int:id>/append', methods=['POST'])
def post_ref_doc_append(id):
    text = ((request.get_json() or {}).get('text') or '').strip()
    if not text:
        return jsonify({'error': 'text is required'}), 400
    try:
        return jsonify(storage.append_ref_doc(id, text))
    except ValueError as e:
        return jsonify({'error': str(e)}), 400


@app.route('/api/ref/lists/<int:id>', methods=['DELETE'])
def delete_ref_list_route(id):
    storage.delete_ref_list(id)
    _touch_and_sync_inbox()
    return '', 204


@app.route('/api/ref/delete', methods=['POST'])
def post_ref_delete():
    data = request.get_json() or {}
    snap = storage.delete_refs(data.get('ids') or [], bool(data.get('contents')))
    _touch_and_sync_inbox()
    return jsonify(snap)


@app.route('/api/ref/restore', methods=['POST'])
def post_ref_restore():
    storage.restore_refs(request.get_json() or {})
    _touch_and_sync_inbox()
    return '', 204


@app.route('/api/inbox/<int:id>/project', methods=['POST'])
def post_inbox_project(id):
    try:
        out = storage.start_project_from_item(id)
    except ValueError as e:
        return jsonify({'error': str(e)}), 400
    _touch_and_sync_inbox()
    return jsonify(out), 201
