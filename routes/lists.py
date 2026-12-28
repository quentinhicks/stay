from flask import jsonify, request

import storage
from web import app, given, words
from storage import Refused


@app.route('/api/occasions')
def get_occasions_route():
    return jsonify(storage.get_occasions())


@app.route('/api/occasions', methods=['POST'])
def post_occasion_route():
    data = request.get_json() or {}
    no = 'an occasion needs a name and a word to match'
    return jsonify(storage.create_occasion(words(data, 'name', no), words(data, 'match_text', no))), 201


@app.route('/api/occasions/<int:id>', methods=['PATCH'])
def patch_occasion_route(id):
    data = request.get_json() or {}
    kwargs = given(data, 'name', 'match_text', 'active')
    for f in set(kwargs) - {'active'}:
        kwargs[f] = words(data, f, f'{f} cannot be empty')
    occ = storage.update_occasion(id, **kwargs)
    if occ is None:
        raise Refused('no such occasion', 404)
    return jsonify(occ)


@app.route('/api/occasions/<int:id>', methods=['DELETE'])
def delete_occasion_route(id):
    storage.delete_occasion(id)
    return '', 204


@app.route('/api/occasions/<int:id>/items', methods=['POST'])
def post_occasion_item_route(id):
    data = request.get_json() or {}
    return jsonify(storage.add_occasion_item(
        id, words(data, 'content', 'the action needs text'),
        area_id=data.get('area_id'), project_id=data.get('project_id'),
        tags=data.get('tags') or '', notes=data.get('notes') or '')), 201


@app.route('/api/occasions/items/<int:item_id>', methods=['DELETE'])
def delete_occasion_item_route(item_id):
    storage.delete_occasion_item(item_id)
    return '', 204


@app.route('/api/ref')
def get_ref_route():
    return jsonify(storage.get_ref_lists())


@app.route('/api/ref/lists', methods=['POST'])
def post_ref_list():
    data = request.get_json()
    return jsonify(storage.create_ref_list(words(data, 'name', 'name is required'), data.get('parent_id'),
                                           data.get('kind') or 'list', data.get('body') or '')), 201


@app.route('/api/ref/lists/<int:id>', methods=['PATCH'])
def patch_ref_list(id):
    data = request.get_json()
    fields = given(data, 'name', 'body', 'parent_id', 'base')
    if fields.get('name') is not None:
        fields['name'] = words(data, 'name', 'name is required')
    return jsonify(storage.update_ref_list(id, **fields))


@app.route('/api/ref/lists/<int:id>/append', methods=['POST'])
def post_ref_doc_append(id):
    return jsonify(storage.append_ref_doc(id, words(request.get_json() or {}, 'text', 'text is required')))


@app.route('/api/ref/lists/<int:id>', methods=['DELETE'])
def delete_ref_list_route(id):
    storage.delete_ref_list(id)
    return '', 204


@app.route('/api/ref/delete', methods=['POST'])
def post_ref_delete():
    data = request.get_json() or {}
    return jsonify(storage.delete_refs(data.get('ids') or [], bool(data.get('contents'))))


@app.route('/api/ref/restore', methods=['POST'])
def post_ref_restore():
    storage.restore_refs(request.get_json() or {})
    return '', 204


@app.route('/api/inbox/<int:id>/project', methods=['POST'])
def post_inbox_project(id):
    return jsonify(storage.start_project_from_item(id)), 201
