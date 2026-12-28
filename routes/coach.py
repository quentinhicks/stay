import json
import threading
import time

from flask import jsonify, request

import claude_api
import server_coach
import storage
from web import app, config, _is_assistant_write


_server_judge = claude_api.ServerJudge()
_second_judge = claude_api.SecondJudge()


@app.route('/api/claude/check', methods=['POST'])
def post_claude_check():
    if _is_assistant_write():
        return jsonify({'error': 'Only the person checks the key'}), 403
    error = _server_judge.test()
    return jsonify({'ok': not error, 'error': error})


NEXT_STEP_MAX = {'text': 4000, 'day': 20000}
COACH_PREFS_MAX = 20000


def _keep_coach_preferences(got, was, asked):
    ''
    now = got.pop('preferences', None)
    if now is None:
        return None
    try:
        if len(now) > COACH_PREFS_MAX:
            raise storage.Stale(was)
        storage.set_setting_over('coach_rules', now or None, was)
    except storage.Stale:
        got.update(step='Your Coach preferences could not be changed. Try again, or edit them yourself.',
                   is_step=False)
        return None
    storage.log_assistant_change('PATCH', '/api/settings', json.dumps({'coach_rules': now})[:4000],
                                 asked[:1000], 200)
    return {'was': was, 'now': now}


def _keep_check_in(got, asked):
    ''
    want = got.pop('check_in', None)
    if not want:
        return None
    was = storage.get_check_in(want['id']) if want['id'] else None
    try:
        if want['id']:
            now = was and storage.set_check_in(want['id'], is_open=want['open'], **{
                k: want[k] for k in ('at', 'text') if want['open'] and want[k]})
            if not now:
                raise ValueError('That check-in is gone')
        else:
            now = storage.add_check_in(want['at'], want['text'])
            if not _check_ins_phone():
                got['step'] += ' It will show on your computer: phone notifications are off.'
    except ValueError as e:
        got.update(step=f'Nothing was changed. {e}.', is_step=False)
        return None
    storage.log_assistant_change('PATCH' if was else 'POST', '/api/check-ins' + (f"/{now['id']}" if was else ''),
                                 json.dumps({k: now[k] for k in ('at', 'text', 'open')}), asked[:1000], 200)
    return {'was': was, 'now': now}


def _inside(method, path, body, headers):
    if not path.startswith('/api/') or path.startswith(('/api/batch', '/api/claude/')):
        return 400, {'error': 'not a route for this'}
    with app.test_request_context(path, method=method, json=body, headers=headers,
                                  environ_overrides={'qpa.inner': True}):
        try:
            resp = app.full_dispatch_request()
        except Exception as e:
            print('server coach:', method, path, type(e).__name__, e)
            return 500, {'error': 'the app could not do that'}
        return resp.status_code, resp.get_json(silent=True)


ASK_KEEP_S = 900
_asks, _asks_lock = {}, threading.Lock()


@app.route('/api/claude/next-step', methods=['POST'])
def post_next_step():
    if _is_assistant_write():
        return jsonify({'error': 'Only the person asks for a step'}), 403
    data = request.get_json(silent=True) or {}
    ask = data.get('ask')
    if not isinstance(ask, str) or not ask or len(ask) > 100:
        return _next_step(data)
    with _asks_lock:
        for old in [k for k, a in _asks.items() if time.monotonic() - a['at'] > ASK_KEEP_S]:
            del _asks[old]
        first = ask not in _asks
        mine = _asks.setdefault(ask, {'at': time.monotonic(), 'over': threading.Event(), 'body': None})
    if not first:
        mine['over'].wait(server_coach.TOTAL_S + 60)
        return jsonify(mine['body']) if mine['body'] else \
            (jsonify({'error': 'No answer came. What you typed is still here.'}), 503)
    try:
        resp = app.make_response(_next_step(data))
        if resp.status_code == 200:
            mine['body'] = resp.get_json()
        return resp
    finally:
        if not mine['body']:
            with _asks_lock:
                _asks.pop(ask, None)
        mine['over'].set()


def _next_step(data):
    said = {k: data.get(k) or '' for k in NEXT_STEP_MAX}
    turns = data.get('turns') or []
    if not all(isinstance(v, str) for v in said.values()) or not isinstance(turns, list) \
            or not all(isinstance(t, dict) and all(isinstance(t.get(k), str) and t[k].strip()
                                                   for k in ('text', 'step')) for t in turns):
        return jsonify({'error': 'That is not something to answer'}), 400
    if not said['text'].strip():
        return jsonify({'error': 'Type something first'}), 400
    long = next((k for k, most in NEXT_STEP_MAX.items() if len(said[k]) > most), None)
    if long:
        return jsonify({'error': 'That is too long to send' if long == 'text'
                        else 'Your day is too long to send'}), 400
    prefs = storage.get_settings().get('coach_rules') or ''
    if len(prefs) > COACH_PREFS_MAX:
        return jsonify({'error': 'Your Coach preferences are too long to send'}), 400
    try:
        before = [(t['text'], t['step']) for t in turns[-6:]]
        got = claude_api.next_step(said['text'].strip(), said['day'], prefs.strip(), before)
        if got and got.get('act'):
            if not claude_api.key():
                return jsonify({'error': 'Doing that from here needs a Claude API key (Settings, then Connections)'}), 503
            done = server_coach.act(said['text'].strip(), said['day'], _inside, prefs.strip(), before)
            return jsonify(dict(done, is_step=False, done=[]))
    except claude_api.Unavailable as e:
        return jsonify({'error': str(e), 'no_key': not claude_api.key()}), 503
    if not got:
        return jsonify({'change': True})
    kept = _keep_coach_preferences(got, prefs, said['text'].strip())
    checked = _keep_check_in(got, said['text'].strip())
    return jsonify(dict(got, **({'preferences': kept} if kept else {}), **({'check_in': checked} if checked else {})))


@app.route('/api/now-steps', methods=['GET', 'POST'])
def now_steps_route():
    if request.method == 'GET':
        return jsonify(storage.get_now_steps())
    data = request.get_json(silent=True) or {}
    text, more = data.get('text'), data.get('more') or ''
    if not isinstance(text, str) or not text.strip() or not isinstance(more, str) or len(text) + len(more) > 4000:
        return jsonify({'error': 'text is required'}), 400
    return jsonify(storage.add_now_step(text.strip(), more.strip())), 201


@app.route('/api/now-steps/<int:id>', methods=['PATCH'])
def now_step_route(id):
    is_open = (request.get_json(silent=True) or {}).get('open')
    if not isinstance(is_open, bool):
        return jsonify({'error': 'open is true or false'}), 400
    steps = storage.set_now_step(id, is_open)
    return jsonify(steps) if steps is not None else (jsonify({'error': 'no such step'}), 404)


def _check_ins_phone():
    return bool((config.get('notify_live') or '').strip())


@app.route('/api/check-ins', methods=['GET', 'POST'])
def check_ins_route():
    if request.method == 'GET':
        return jsonify(storage.get_check_ins())
    data = request.get_json(silent=True) or {}
    try:
        got = storage.add_check_in(data.get('at'), data.get('text'))
    except ValueError as e:
        return jsonify({'error': str(e)}), 400
    return jsonify(dict(got, phone=_check_ins_phone())), 201


@app.route('/api/check-ins/<int:id>', methods=['PATCH'])
def check_in_route(id):
    data = request.get_json(silent=True) or {}
    changes = {k: data[k] for k in ('at', 'text') if k in data}
    if 'open' in data:
        if not isinstance(data['open'], bool):
            return jsonify({'error': 'open is true or false'}), 400
        changes['is_open'] = data['open']
    try:
        got = storage.set_check_in(id, **changes)
    except ValueError as e:
        return jsonify({'error': str(e)}), 400
    return jsonify(got) if got else (jsonify({'error': 'no such check-in'}), 404)


@app.route('/api/check-ins/<int:id>/told', methods=['POST'])
def check_in_told_route(id):
    if _is_assistant_write():
        return jsonify({'error': 'Only the notification says that'}), 403
    return jsonify({'ok': storage.check_in_told(id)})
