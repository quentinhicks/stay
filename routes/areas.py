from flask import jsonify, request

import storage
from web import app, given, words
from storage import Refused


@app.route('/api/areas')
def get_areas():
    return jsonify(storage.get_areas())


@app.route('/api/areas', methods=['POST'])
def post_area():
    return jsonify(storage.create_area(request.get_json()['name'])), 201


@app.route('/api/areas/order', methods=['PUT'])
def put_area_order():
    ids = (request.get_json() or {}).get('ids')
    if not isinstance(ids, list) or not all(isinstance(i, int) for i in ids):
        raise Refused('ids must be a list of area ids')
    return jsonify(storage.set_area_order(ids))


@app.route('/api/areas/<int:id>', methods=['PATCH'])
def patch_area(id):
    data = request.get_json()
    fields = given(data, 'name', 'active')
    if 'name' in fields:
        fields['name'] = words(data, 'name', 'An area needs a name.')
    return jsonify(storage.update_area(id, **fields))


@app.route('/api/areas/<int:id>', methods=['DELETE'])
def delete_area(id):
    storage.delete_area(id)
    return '', 204
