import re

from flask import jsonify, request

import ntag
import qr_judge
import storage
from web import app, _config_file, _update_config
from routes.gates import _scan_local_hhmm


def _tag_uid(raw):
    return re.sub(r'[^0-9A-Fa-f]', '', str(raw or '')).upper()


def _nfc_payload(t, keys=None, every=None):
    keys = ntag.load_keys() if keys is None else keys
    every = storage.qr_all_tags() if every is None else every
    return dict(t, keys_set=t['uid'].upper() in keys,
                gates=[{'id': r['id'], 'node_id': r['node_id'], 'node_label': r['node_label'],
                        'days_of_week': r['days_of_week'], 'active': r['active']}
                       for r in every if r['tag_id'] == t['id']])


@app.route('/api/nfc-tags', methods=['GET', 'POST'])
def nfc_tags_route():
    if request.method == 'GET':
        keys, every = ntag.load_keys(), storage.qr_all_tags()
        return jsonify([_nfc_payload(t, keys, every) for t in storage.nfc_tags()])
    d = request.get_json() or {}
    uid = _tag_uid(d.get('uid'))
    if len(uid) != 14:
        return jsonify({'error': 'the UID is 7 bytes — 14 hex characters'}), 400
    label = (d.get('label') or '').strip() or ('Tag ' + uid[-4:])
    tag = storage.nfc_add_tag(label, uid)
    if not tag:
        return jsonify({'error': 'a tag with that UID is already set up'}), 409
    return jsonify(_nfc_payload(tag)), 201


@app.route('/api/nfc-tags/<int:tag_id>', methods=['PATCH', 'DELETE'])
def nfc_tag_route(tag_id):
    tag = storage.nfc_tag(tag_id)
    if not tag:
        return jsonify({'error': 'unknown tag'}), 404
    if request.method == 'DELETE':
        for row in storage.qr_all_tags():
            if row['tag_id'] != tag_id:
                continue
            bare = _uncovered_if(row['node_id'], row['id'], None)
            if bare:
                return jsonify({'error': 'without this tag nothing could clear ' + row['node_label']
                                         + ' on ' + qr_judge.day_names(bare) + ' — give another tag those '
                                         'days, move the gate to link proof, or pause it first'}), 400
        storage.nfc_delete_tag(tag_id)
        return jsonify({'ok': True})
    d = request.get_json(silent=True) or {}
    if 'label' in d:
        label = (d.get('label') or '').strip()
        if not label:
            return jsonify({'error': 'a tag needs a name'}), 400
        tag = storage.nfc_rename_tag(tag_id, label)
    return jsonify(_nfc_payload(tag))


@app.route('/api/accountability/nodes/<int:id>/tags', methods=['POST'])
def post_accountability_tag(id):
    node = next((n for n in storage.qr_get_nodes() if n['id'] == id), None)
    if not node:
        return jsonify({'error': 'unknown node'}), 404
    d = request.get_json() or {}
    try:
        tag = storage.nfc_tag(int(d.get('tag_id')))
    except (TypeError, ValueError):
        tag = None
    if not tag:
        return jsonify({'error': 'pick a tag from the registry — set it up under Tags first'}), 400
    days = qr_judge.norm_days(d.get('days_of_week'))
    if days == '':
        return jsonify({'error': 'a tag needs at least one day'}), 400
    hard = (node.get('proof_mode') or 'link') == 'tag'
    row = storage.qr_assign_tag(id, tag['id'], days, active=0 if hard else 1)
    if not row:
        return jsonify({'error': 'that tag is already on this gate — give it more days instead'}), 409
    if hard:
        row['pending_live_at'] = storage.qr_pend_tag_live(row['id'])
    row['keys_set'] = tag['uid'].upper() in ntag.load_keys()
    return jsonify(row), 201


def _uncovered_if(node_id, assign_id, change, keyed=None):
    node = next((n for n in storage.qr_get_nodes() if n['id'] == node_id), None)
    if not node:
        return []
    tags = [t if t['id'] != assign_id else (dict(t, **change) if change is not None else None)
            for t in storage.qr_tags_for_node(node_id)]
    keyed = ntag.load_keys().keys() if keyed is None else keyed
    return qr_judge.uncovered_days(node, [t for t in tags if t],
                                   {str(u).upper() for u in keyed})


@app.route('/api/accountability/tags/<int:tag_id>', methods=['PATCH', 'DELETE'])
def patch_accountability_tag(tag_id):
    tag = next((t for t in storage.qr_all_tags() if t['id'] == tag_id), None)
    if not tag:
        return jsonify({'error': 'unknown tag'}), 404
    hard = (tag.get('proof_mode') or 'link') == 'tag'

    if request.method == 'DELETE':
        bare = _uncovered_if(tag['node_id'], tag_id, None)
        if bare:
            return jsonify({'error': 'without this tag nothing could clear ' + tag['node_label']
                                     + ' on ' + qr_judge.day_names(bare) + ' — give another tag those '
                                     'days, move the gate to link proof, or pause it first'}), 400
        storage.qr_delete_tag(tag_id)
        return jsonify({'ok': True})

    d = request.get_json(silent=True) or {}
    fields = {}
    if 'active' in d:
        want = 0 if storage.falsy(d.get('active')) else 1
        if want and not tag['active']:
            if hard:
                return jsonify({'pending': True,
                                'apply_at': storage.qr_pend_tag_live(tag_id)})
            fields['active'] = 1
        elif not want and tag['active']:
            bare = _uncovered_if(tag['node_id'], tag_id, {'active': 0})
            if bare:
                return jsonify({'error': 'pausing it would leave nothing to clear '
                                         + tag['node_label'] + ' on ' + qr_judge.day_names(bare)}), 400
            storage.qr_unpend_tag(tag_id)
            fields['active'] = 0
    if 'days_of_week' in d:
        want = qr_judge.norm_days(d.get('days_of_week'))
        if want == '':
            return jsonify({'error': 'a tag needs at least one day — take it off the gate instead'}), 400
        if want == tag.get('days_of_week'):
            storage.qr_unpend_tag_days(tag_id)
        else:
            if hard and qr_judge.tag_days_loosen(tag.get('days_of_week'), want):
                return jsonify({'pending': True,
                                'apply_at': storage.qr_pend_tag_days(tag_id, want)})
            bare = _uncovered_if(tag['node_id'], tag_id, {'days_of_week': want})
            if bare:
                return jsonify({'error': 'nothing else clears ' + tag['node_label'] + ' on '
                                         + qr_judge.day_names(bare) + ' — give another tag those days '
                                         'first'}), 400
            storage.qr_unpend_tag_days(tag_id)
            fields['days_of_week'] = want
    if not fields:
        return jsonify(tag)
    return jsonify(storage.qr_update_tag(tag_id, fields))


@app.route('/api/nfc-tags/<int:tag_id>/keys', methods=['PUT'])
def put_nfc_tag_keys(tag_id):
    ''
    tag = storage.nfc_tag(tag_id)
    if not tag:
        return jsonify({'error': 'unknown tag'}), 404
    d = request.get_json() or {}
    pair = {}
    for name, field in (('meta', 'meta'), ('mac', 'mac')):
        raw = re.sub(r'[^0-9A-Fa-f]', '', str(d.get(field) or ''))
        if len(raw) != 32:
            return jsonify({'error': 'the ' + name + ' key is 16 bytes — '
                                     '32 hex characters'}), 400
        pair[field] = raw.upper()
    keys = dict(_config_file().get('ntag_keys') or {})
    keys[tag['uid'].upper()] = pair
    _update_config({'ntag_keys': keys})
    return jsonify({'ok': True, 'keys_set': True})


@app.route('/api/nfc-tags/<int:tag_id>/keys', methods=['DELETE'])
def delete_nfc_tag_keys(tag_id):
    tag = storage.nfc_tag(tag_id)
    if not tag:
        return jsonify({'error': 'unknown tag'}), 404
    uid = tag['uid'].upper()
    keyed = {u.upper() for u in ntag.load_keys()} - {uid}
    for row in storage.qr_all_tags():
        if row['tag_id'] != tag_id or (row.get('proof_mode') or 'link') != 'tag':
            continue
        bare = _uncovered_if(row['node_id'], None, None, keyed)
        if bare:
            return jsonify({'error': 'clearing these keys would leave '
                                     + row['node_label'] + ' with no way to be '
                                     'cleared on ' + qr_judge.day_names(bare)}), 400
    keys = dict(_config_file().get('ntag_keys') or {})
    keys.pop(uid, None)
    _update_config({'ntag_keys': keys})
    return jsonify({'ok': True, 'keys_set': False})


@app.route('/api/accountability/nodes/<int:id>/taps')
def accountability_node_taps(id):
    ''
    if not any(n['id'] == id for n in storage.qr_get_nodes()):
        return jsonify({'error': 'unknown gate'}), 404
    out = []
    for t in storage.qr_recent_taps(id):
        out.append(dict(t, at=_scan_local_hhmm(t['tapped_at'], '%m-%d %H:%M')))
    return jsonify(out)
