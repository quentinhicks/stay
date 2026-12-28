import hmac
import json
import re
import urllib.error
import urllib.request
from datetime import datetime, timedelta

from flask import jsonify, request

import access
import claude_api
import storage

WORK_PATH = '/api/changes/work'
MAX_TEXT = 4000
MAX_TOKENS = 4000
CHATS_A_DAY = 60
OPEN_MAX = 5
BUILDING_LEASE = timedelta(minutes=70)
TRIES = 3

PAGES = {'calendar': 'Calendar', 'map': 'Horizons', 'lists': 'Lists'}
NAMED = dict(PAGES, now='Now')


def _hex(v):
    v = v.lower()
    return v if re.fullmatch(r'#[0-9a-f]{6}', v) else None


def _name(v):
    v = ' '.join(v.split())
    return v if 0 < len(v) <= 14 else None


SMALL = {
    'theme': (None, lambda v: v if v in ('light', 'dark') else None),
    'accent': (None, _hex),
    'page_name': (NAMED, _name),
    'page_shown': (PAGES, lambda v: v if v in ('yes', 'no') else None),
}


def look():
    try:
        got = json.loads(storage.get_settings().get('look') or '{}')
    except ValueError:
        got = {}
    return got if isinstance(got, dict) else {}


def _apply_small(wanted):
    ''
    new, did = look(), 0
    for w in wanted:
        pages, check = SMALL.get(w.get('what'), (None, None))
        page = w.get('page') or ''
        if not check or (pages is not None and page not in pages):
            continue
        key = w['what'] + (':' + page if pages is not None else '')
        if w.get('value') == 'default':
            did += new.pop(key, None) is not None
            continue
        value = check(str(w.get('value') or ''))
        if value is None or new.get(key) == value:
            continue
        new[key] = value
        did += 1
    return new if did else None


PROMPT = """You answer one field in a personal productivity app. The person writing uses
their own copy of the app, and has asked for a change to it.
They are not a programmer. Write plainly and briefly: one to three short
sentences, no code, no jargon.

Every request is one of two sizes.

SMALL: you make it now, by filling `small`. ONLY these exist:
- what "theme": value "light" or "dark".
- what "accent": the highlight colour, value "#rrggbb". Pick one that reads well
  on their theme.
- what "page_name": renames a tab. page is now, calendar, map (shown as
  Horizons) or lists; value is the new name, at most 14 characters.
- what "page_shown": value "no" hides a tab, "yes" brings it back. page is
  calendar, map or lists. Now cannot be hidden.
The value "default" puts any of them back. Give page as "" where it has none.
Never say you changed something that is not in `small`.

BIG: anything else about how the app looks or works. Fill `big` with one
request: a short title, and a description that a programmer who cannot see this
conversation can build from: what happens now, what should happen instead, on
which page, and why they want it. Put in only what they told you. If you cannot
tell what they want, ask ONE short question and leave `big` empty. A request is
only a draft: they press Send under your message, then the person who runs their
app has it built and must agree before it arrives. So say it is written up and
ready for them to send, never that it is done or promised.
That person reads the title and description, so leave out private details, such
as names, health or money, and say you did if you left something out.

Leave both empty when there is nothing to change: a question, thanks, or
something the app already does. If they only want advice about their day, ask
them to type just that.

Everything after [app] in a message is written by the app, not the person."""

ALONE = """

THIS PERSON RUNS THE APP THEMSELVES. There is nobody to send a big request to.
For anything that is not SMALL, leave `big` empty and say in one sentence that
this cannot be changed from here. Never offer to write it up or send it."""

PREFS = """

How they want to be answered, in their own words. Keep to it in `reply` only; it
never changes what goes in `small` or `big`:
<preferences>
%s
</preferences>"""

SCHEMA = {
    'type': 'object', 'additionalProperties': False, 'required': ['reply', 'small', 'big'],
    'properties': {
        'reply': {'type': 'string'},
        'small': {'type': 'array', 'items': {
            'type': 'object', 'additionalProperties': False, 'required': ['what', 'page', 'value'],
            'properties': {'what': {'type': 'string', 'enum': list(SMALL)},
                           'page': {'type': 'string', 'enum': [''] + list(NAMED)},
                           'value': {'type': 'string'}}}},
        'big': {'type': 'array', 'items': {
            'type': 'object', 'additionalProperties': False, 'required': ['title', 'detail'],
            'properties': {'title': {'type': 'string'}, 'detail': {'type': 'string'}}}},
    }}


def _now():
    return datetime.now().isoformat(timespec='microseconds')


def _ask_haiku(text):
    turns = [{'role': 'user' if m['role'] == 'user' else 'assistant', 'content': m['text']}
             for m in storage.change_chat(20)]
    while turns and turns[0]['role'] != 'user':
        turns.pop(0)
    sent = [{'title': r['title'], 'status': r['status']} for r in storage.change_requests()
            if r['status'] not in ('dropped', 'draft')][:10]
    turns.append({'role': 'user', 'content': '%s\n\n[app] Small changes in force: %s. Requests sent: %s'
                  % (text, json.dumps(look()), json.dumps(sent))})
    prefs = (storage.get_settings().get('coach_rules') or '').strip()
    system = PROMPT + (ALONE if access.self_hosted() else '') + (PREFS % prefs if prefs else '')
    r = claude_api._ask(lambda c: c.messages.create(
        model=claude_api.MODEL, max_tokens=MAX_TOKENS, system=system, messages=turns,
        output_config={'effort': 'medium', 'format': {'type': 'json_schema', 'schema': SCHEMA}}))
    said = next((b.text for b in reversed(r.content) if b.type == 'text'), '')
    try:
        got = json.loads(said) if r.stop_reason == 'end_turn' else None
    except ValueError:
        got = None
    if not isinstance(got, dict) or not str(got.get('reply') or '').strip():
        raise claude_api.Unavailable('No usable answer came. Try again.')
    return got


MOVES = {
    'her': {'draft': {'sent', 'dropped'}, 'sent': {'dropped'}, 'waiting': {'dropped'}},
    'builder': {'waiting': {'building', 'failed'}, 'building': {'ready', 'waiting', 'failed'},
                'approved': {'released', 'waiting', 'failed'}},
    'him': {'sent': {'waiting', 'declined'}, 'ready': {'approved', 'declined', 'waiting'}, 'failed': {'waiting', 'declined'},
            'waiting': {'declined'}},
}
OPEN = ('sent', 'waiting', 'building', 'ready', 'approved', 'failed')
_TEXTS = {'summary': 4000, 'note': 1000, 'branch': 100, 'link': 300}


def move(id, who, to, values=None):
    ''
    values = values or {}
    row = next(iter(storage.change_requests(id)), None)
    if not row or to not in MOVES[who].get(row['status'], ()):
        return 'This request has moved on. Reload to see where it stands.'
    new = {k: str(values[k])[:n] for k, n in _TEXTS.items() if k in values}
    if to == 'ready':
        if not re.fullmatch(r'[0-9a-f]{40}', str(values.get('commit_id') or '')):
            return 'A built request names its commit'
        new['commit_id'] = values['commit_id']
    if to == 'approved' and (not row['commit_id'] or values.get('commit_id') != row['commit_id']):
        return 'This was built again since you opened it. Look at the new version first.'
    if to == 'building':
        new['tries'] = row['tries'] + 1
    if to == 'waiting' and who in ('her', 'him'):
        new['tries'] = 0
    new.update(status=to, updated_at=_now())
    return '' if storage.change_request_move(id, row, new) else 'This request just changed. Try again.'


def _work_list():
    ''
    late = (datetime.now() - BUILDING_LEASE).isoformat()
    out = []
    for r in storage.change_requests():
        if r['status'] == 'building' and r['updated_at'] < late:
            move(r['id'], 'builder', 'failed' if r['tries'] >= TRIES else 'waiting',
                 {'note': 'Claude Code stopped before it finished.'})
            r = storage.change_requests(r['id'])[0]
        if r['status'] not in ('draft', 'dropped'):
            out.append(r)
    return out


def _bearer_ok():
    key = str(access._read().get('changes_key') or '')
    auth = request.headers.get('Authorization') or ''
    return bool(key) and auth.startswith('Bearer ') and hmac.compare_digest(auth[7:].encode(), key.encode())


def _state(**more):
    return jsonify(dict(more, look=look(), theme=storage.get_settings().get('theme') or 'dark',
                        messages=[{k: m[k] for k in ('id', 'role', 'text', 'request_id')}
                                  | {'undo': m['look_before'] is not None} for m in storage.change_chat()],
                        requests=[{k: r[k] for k in ('id', 'title', 'detail', 'status', 'note', 'summary')}
                                  for r in storage.change_requests() if r['status'] != 'dropped']))


def _save_look(new):
    theme = new.pop('theme', None)
    storage.set_setting('look', json.dumps(new))
    if theme:
        storage.set_setting('theme', theme)


def get_changes():
    return _state(available=bool(claude_api.key()))


def post_chat():
    text = str((request.get_json() or {}).get('text') or '').strip()[:MAX_TEXT]
    if not text:
        return jsonify({'error': 'Nothing was written'}), 400
    now = _now()
    if storage.change_chat_count('user', now[:10]) >= CHATS_A_DAY:
        return jsonify({'error': 'That is all the changes the app can take today. Try again tomorrow.'}), 429
    try:
        got = _ask_haiku(text)
    except claude_api.Unavailable as e:
        return jsonify({'error': 'No answer now: ' + str(e)}), 503
    storage.change_chat_add('user', text, now)
    before = dict(look(), theme=storage.get_settings().get('theme') or 'dark')
    new = _apply_small([w for w in got.get('small') or [] if isinstance(w, dict)])
    if new is not None:
        _save_look(new)
    request_id = None
    big = None if access.self_hosted() else next((b for b in got.get('big') or [] if isinstance(b, dict)
                and str(b.get('title') or '').strip() and str(b.get('detail') or '').strip()), None)
    if big:
        request_id = storage.change_request_add(' '.join(big['title'].split())[:120],
                                                big['detail'].strip()[:MAX_TEXT], now)
    storage.change_chat_add('coach', got['reply'].strip(), _now(), request_id,
                            json.dumps(before) if new is not None else None)
    return _state(available=True)


def post_undo(id):
    before = storage.change_look_take(id)
    if before is None:
        return jsonify({'error': 'That is already undone'}), 409
    _save_look(json.loads(before))
    return _state(available=bool(claude_api.key()))


def post_mine(id):
    to = str((request.get_json() or {}).get('status') or '')
    if request.headers.get('X-QPA-Actor') == 'assistant':
        return jsonify({'error': 'Only the person sends or withdraws a request'}), 403
    if to == 'sent' and sum(r['status'] in OPEN for r in storage.change_requests()) >= OPEN_MAX:
        return jsonify({'error': '%d requests are already on their way. Send this one when one is done.'
                        % OPEN_MAX}), 409
    why = move(id, 'her', to)
    return (jsonify({'error': why}), 409) if why else _state(available=bool(claude_api.key()))


def post_work():
    request.max_content_length = 32768
    if not _bearer_ok():
        return jsonify({'error': 'Signed out'}), 401
    d = request.get_json(silent=True) or {}
    if d.get('id') is not None:
        if d.get('who') not in ('builder', 'him'):
            return jsonify({'error': 'Who is asking?'}), 400
        why = move(d['id'], d['who'], str(d.get('status') or ''), d.get('values') or {})
        if why:
            return jsonify({'error': why}), 409
    return jsonify({'requests': _work_list()})


def copies():
    got = access._read().get('copies')
    return [c for c in got if isinstance(c, dict) and c.get('name') and c.get('url') and c.get('key')] \
        if isinstance(got, list) else []


def _ask_copy(copy, body):
    req = urllib.request.Request(copy['url'].rstrip('/') + WORK_PATH, json.dumps(body).encode(),
                                 {'Content-Type': 'application/json',
                                  'Authorization': 'Bearer ' + copy['key']}, method='POST')
    try:
        with urllib.request.urlopen(req, timeout=8) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        try:
            return {'error': json.loads(e.read()).get('error') or 'refused'}
        except ValueError:
            return {'error': 'It answered with an error (%d)' % e.code}
    except (OSError, ValueError):
        return {'error': 'It cannot be reached'}


def _all_requests():
    out, away = [], []
    for c in copies():
        got = _ask_copy(c, {})
        if got.get('error'):
            away.append({'copy': c['name'], 'error': got['error']})
        out += [dict(r, copy=c['name']) for r in got.get('requests') or []]
    return {'requests': out, 'away': away}


def get_requests():
    return jsonify(_all_requests())


def _pass_on(copy, id, who):
    if request.headers.get('X-QPA-Actor') == 'assistant':
        return jsonify({'error': 'An assistant cannot decide a request'}), 403
    c = next((c for c in copies() if c['name'] == copy), None)
    if not c:
        return jsonify({'error': 'There is no copy by that name'}), 404
    d = request.get_json() or {}
    got = _ask_copy(c, {'id': id, 'who': who, 'status': d.get('status'), 'values': d.get('values') or {}})
    return (jsonify(got), 409) if got.get('error') else jsonify(_all_requests())


def decide_request(copy, id):
    return _pass_on(copy, id, 'him')


def build_request(copy, id):
    return _pass_on(copy, id, 'builder')


def served():
    ''
    if access.is_copy():
        return {}
    return {'copies': len(copies())}


def install(app):
    if access.is_copy():
        app.add_url_rule('/api/changes', 'changes', get_changes)
        app.add_url_rule('/api/changes/chat', 'changes_chat', post_chat, methods=['POST'])
        app.add_url_rule('/api/changes/undo/<int:id>', 'changes_undo', post_undo, methods=['POST'])
        app.add_url_rule('/api/changes/<int:id>', 'changes_mine', post_mine, methods=['POST'])
        app.add_url_rule(WORK_PATH, 'changes_work', post_work, methods=['POST'])
        return
    app.add_url_rule('/api/copies/requests', 'copies_requests', get_requests)
    app.add_url_rule('/api/copies/requests/<copy>/<int:id>/decide', 'copies_decide', decide_request,
                     methods=['POST'])
    app.add_url_rule('/api/copies/requests/<copy>/<int:id>/build', 'copies_build', build_request,
                     methods=['POST'])
