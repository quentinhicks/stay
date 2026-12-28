
from flask import jsonify, request

import aggregator
import storage
from web import app, config, given, words
from storage import Refused


@app.route('/api/locations', methods=['GET', 'POST'])
def locations():
    if request.method == 'POST':
        data = request.get_json()
        result = storage.create_location(
            data['name'], data['lat'], data['lng'], data.get('radius_m') or 150,
            active=0 if data.get('active') == 0 else 1)
        return jsonify(result), 201
    return jsonify(storage.get_locations())


@app.route('/api/geocode')
def get_geocode():
    q = (request.args.get('q') or '').strip()
    if not q:
        return jsonify([])
    try:
        return jsonify(aggregator.geocode(q, config.get('geocode_user_agent', '')))
    except ValueError as e:
        raise Refused(str(e))
    except Exception as e:
        raise Refused(f'lookup failed: {e}', 502)


@app.route('/api/locations/<int:id>', methods=['PATCH'])
def patch_location(id):
    data = request.get_json() or {}
    fields = given(data, 'name', 'active')
    if 'name' in fields:
        fields['name'] = words(data, 'name', 'name is required')
    if not fields:
        raise Refused('name or active is required')
    row = storage.update_location(id, **fields)
    if row is None:
        raise Refused('unknown location', 404)
    return jsonify(row)


@app.route('/api/locations/<int:id>', methods=['DELETE'])
def delete_location(id):
    storage.delete_location(id)
    return jsonify({'ok': True})
