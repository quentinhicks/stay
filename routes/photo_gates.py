import base64
import os
import re
from datetime import date as date_cls, datetime

from flask import jsonify, request, send_from_directory

import claude_api
import gate_charges
import qr_judge
import storage
from web import app, _is_assistant_write, _YMD_RE
from routes.coach import _second_judge, _server_judge


@app.route('/api/plan-gates')
def get_plan_gates():
    ymd = request.args.get('date') or date_cls.today().isoformat()
    if not _YMD_RE.match(ymd):
        return jsonify({'error': 'date must be YYYY-MM-DD'}), 400
    return jsonify(qr_judge.plan_gates_view(ymd))


@app.route('/api/plan-gates/<int:id>/proof', methods=['POST'])
def post_plan_gate_proof(id):
    if _is_assistant_write():
        return jsonify({'error': 'Only he sends proof for a gate'}), 403
    data = request.get_json() or {}
    try:
        tried_at = datetime.fromisoformat(str(data['tried_at'])) if data.get('tried_at') else None
    except ValueError:
        tried_at = None
    g = storage.plan_gate_get(id)
    kind, refusal = qr_judge.photo_proof_kind(g, tried_at=tried_at if tried_at and not tried_at.tzinfo else None)
    if refusal:
        return jsonify({'error': refusal}), 409
    if kind == 'dispute':
        c = storage.gate_charge_for('photo', id, g['date'])
        return _dispute(c['id'], data.get('comment'), data.get('photos'))
    photos, bad = _gate_photos(data.get('photos'))
    if bad:
        return bad
    comment = str(data.get('comment') or '').strip()[:2000]
    if not photos:
        return jsonify({'error': 'Paste a photo'}), 400
    proof = storage.plan_gate_add_proof(id, kind, photos, comment)
    _server_judge.wake.set()
    return jsonify({'id': proof, 'kind': kind})


def _gate_photos(sent):
    ''
    shots = [re.match(r'^data:([\w/+.-]+);base64,(.*)$', d if isinstance(d, str) else '', re.S)
             for d in sent or []]
    if not all(m and m.group(1) in storage.GATE_PHOTO_TYPES for m in shots):
        return None, (jsonify({'error': 'Photos must be JPEG, PNG, WebP, GIF or HEIC images'}), 400)
    return [storage.save_photo(storage.GATE_PHOTO_DIR, base64.b64decode(m.group(2)), m.group(1),
                               types=storage.GATE_PHOTO_TYPES) for m in shots], None


@app.route('/api/gates/charges')
def get_gate_charges():
    return jsonify(gate_charges.read())


@app.route('/api/gates/charges/<int:id>/dispute', methods=['POST'])
def post_gate_dispute(id):
    if _is_assistant_write():
        return jsonify({'error': 'Only the person disputes a charge'}), 403
    data = request.get_json() or {}
    return _dispute(id, data.get('why'), data.get('photos'))


def _dispute(id, why, photos):
    names, bad = _gate_photos(photos)
    if bad:
        return bad
    state, refusal = gate_charges.dispute(id, why, names)
    if refusal:
        return jsonify({'error': refusal}), 409 if str(why or '').strip() else 400
    if state == 'disputed':
        _second_judge.wake.set()
    return jsonify({'id': id, 'kind': 'dispute', 'state': state})


@app.route('/api/plan-gates/judge', methods=['POST'])
def post_photo_judge_poll():
    if _is_assistant_write():
        return jsonify({'error': 'The photo judge is not an assistant tool'}), 403
    d = request.get_json() or {}
    failed = [i for i in d.get('failed') or [] if isinstance(i, int)]
    out = qr_judge.photo_judge_poll(bool(d.get('claude')), failed=failed)
    if failed:
        _server_judge.wake.set()
    return jsonify(out)


@app.route('/api/claude/desk', methods=['POST'])
def post_claude_desk():
    if _is_assistant_write():
        return jsonify({'error': 'The desk is not an assistant tool'}), 403
    if storage.own_copy():
        return jsonify({'closed': True})
    return jsonify(claude_api.desk.take() or {})


@app.route('/api/claude/desk/<int:id>', methods=['POST'])
def post_claude_desk_answer(id):
    if _is_assistant_write():
        return jsonify({'error': 'The desk is not an assistant tool'}), 403
    d = request.get_json() or {}
    return jsonify({'ok': claude_api.desk.give(id, d.get('answer'), d.get('model'))})


@app.route('/api/plan-gates/proofs/<int:id>/verdict', methods=['POST'])
def post_photo_verdict(id):
    if _is_assistant_write():
        return jsonify({'error': 'The photo judge is not an assistant tool'}), 403
    data = request.get_json() or {}
    if not isinstance(data.get('pass'), bool):
        return jsonify({'error': 'send pass (true or false) and a reason'}), 400
    refusal = qr_judge.photo_verdict(id, data)
    if refusal:
        return jsonify({'error': refusal}), 409
    return jsonify({'ok': True})


@app.route('/api/plan-gates/<int:id>/notified', methods=['POST'])
def post_plan_gate_notified(id):
    if _is_assistant_write():
        return jsonify({'error': 'The photo judge is not an assistant tool'}), 403
    data = request.get_json() or {}
    if str(data.get('notice') or '').startswith('charge:'):
        gate_charges.noticed(data['notice'])
    elif data.get('notice'):
        storage.plan_gate_noticed(id, str(data['notice']))
    else:
        storage.plan_gate_notified(id, str(data.get('key') or ''))
    return jsonify({'ok': True})


@app.route('/gate-photos/<name>')
def gate_photo_file(name):
    if not storage.VISION_NAME.match(name):
        return jsonify({'error': 'No such photo'}), 404
    return send_from_directory(os.path.abspath(storage.GATE_PHOTO_DIR), name)
