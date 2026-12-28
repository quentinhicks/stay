import json
from datetime import date as date_cls

from flask import jsonify, request

import storage
from web import app


def _social_off():
    if not storage.SOCIAL_ENABLED:
        return jsonify({'error': 'the social surface is disabled '
                                 '(storage.SOCIAL_ENABLED)'}), 409
    return None


@app.route('/api/social')
def get_social_route():
    levels = storage.get_social_levels()
    anchor = storage.get_social_anchor()
    return jsonify({'levels': levels, 'anchor': anchor, 'd': storage.get_social_d(),
                    'axes': storage.SOCIAL_FAMILY_AXES})


@app.route('/api/social/levels/<int:id>', methods=['PATCH'])
def patch_social_level(id):
    off = _social_off()
    if off:
        return off
    data = request.get_json()
    rating = data.get('rating')
    if rating is not None:
        rating = max(0, min(10, int(rating)))
    return jsonify(storage.set_social_level_rating(id, rating))


@app.route('/api/social/anchor', methods=['PUT'])
def put_social_anchor():
    off = _social_off()
    if off:
        return off
    data = request.get_json()
    anchor = {k: data.get(k) for k in ('warmth', 'medium', 'ask')}
    if not all(anchor.values()):
        return jsonify({'error': 'anchor needs warmth, medium and ask level ids'}), 400
    storage.set_setting('social_anchor', json.dumps(anchor))
    return jsonify({'anchor': anchor, 'd': storage.get_social_d()})


@app.route('/api/social/day')
def get_social_day_route():
    date = request.args.get('date') or date_cls.today().isoformat()
    return jsonify(storage.get_social_day(date))


@app.route('/api/social/specs', methods=['POST'])
def post_social_spec():
    off = _social_off()
    if off:
        return off
    data = request.get_json()
    date = data.get('date') or date_cls.today().isoformat()
    spec = storage.add_social_spec(date, data.get('family', 'directed'),
                                   data.get('levels') or {},
                                   data.get('person'), data.get('opener'),
                                   id=data.get('id'), price=data.get('price'))
    if spec is None:
        return jsonify({'error': 'unpriceable — calibrate the chosen levels first'}), 400
    storage.sync_social_spec_items(date)
    return jsonify(spec), 201


@app.route('/api/social/specs/<int:id>', methods=['DELETE'])
def delete_social_spec_route(id):
    off = _social_off()
    if off:
        return off
    date = storage.delete_social_spec(id)
    if date:
        storage.sync_social_spec_items(date)
    return '', 204


@app.route('/api/social/reps', methods=['POST'])
def post_social_rep():
    off = _social_off()
    if off:
        return off
    data = request.get_json()
    data['date'] = data.get('date') or date_cls.today().isoformat()
    rep = storage.add_social_rep(data)
    if rep is None:
        return jsonify({'error': 'unpriceable — calibrate the chosen levels first'}), 400
    return jsonify(rep), 201


@app.route('/api/social/reps/<int:id>', methods=['DELETE'])
def delete_social_rep_route(id):
    off = _social_off()
    if off:
        return off
    storage.delete_social_rep(id)
    return '', 204
