import hashlib
import hmac
import ipaddress
import json
import os
import re
import secrets
import sys
import threading
import time
import urllib.parse

from flask import jsonify, redirect, render_template, request
from werkzeug.security import check_password_hash, generate_password_hash

COOKIE = 'qpa_session'
SESSION_S = 365 * 24 * 3600
RENEW_S = 24 * 3600
MIN_PASSWORD = 10
FREE_TRIES = 5
MAX_WAIT_S = 900

OPEN_PATHS = {'/login', '/sw.js', '/manifest.webmanifest', '/api/arrival', '/api/locations/waypoints',
              '/api/owntracks/config', '/api/owntracks/install', '/api/changes/work'}

_lock = threading.Lock()
_tries = {'n': 0, 'until': 0.0}


def is_copy():
    return os.environ.get('PT_COPY') == '1'


def self_hosted():
    return is_copy() and os.environ.get('PT_SELF_HOST') == '1'


def login_needed():
    return is_copy() or bool(_read().get('login_on') and _read().get('login_hash'))


def _read():
    try:
        with open('config.json') as f:
            return json.load(f) or {}
    except (FileNotFoundError, json.JSONDecodeError):
        return {}


def _write(values):
    cfg = _read()
    cfg.update(values)
    fd = os.open('config.json.tmp', os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, 'w') as f:
        json.dump(cfg, f, indent=2)
    os.replace('config.json.tmp', 'config.json')


def setup_code():
    ''
    cfg = _read()
    if cfg.get('login_hash'):
        return None
    if not cfg.get('login_setup_code'):
        _write({'login_setup_code': secrets.token_urlsafe(18)})
    return _read()['login_setup_code']


def tools_key():
    cfg = _read()
    if not cfg.get('tools_key'):
        _write({'tools_key': secrets.token_urlsafe(32)})
    return _read()['tools_key']


def _sign(cfg, stamp):
    key = hashlib.sha256(('session:' + cfg['login_hash']).encode()).digest()
    return hmac.new(key, stamp.encode(), hashlib.sha256).hexdigest()


def _session(cfg):
    stamp = str(int(time.time()))
    return stamp + '.' + _sign(cfg, stamp)


def _session_ok(cfg, value):
    stamp, _, mac = (value or '').partition('.')
    if not cfg.get('login_hash') or not stamp.isdigit():
        return False
    return hmac.compare_digest(mac, _sign(cfg, stamp)) and time.time() - int(stamp) < SESSION_S


def _cookie_name():
    port = urllib.parse.urlsplit('//' + request.host).port
    return COOKIE + ('_%d' % port if port else '')


def _give_session(resp, cfg):
    resp.set_cookie(_cookie_name(), _session(cfg), max_age=SESSION_S, httponly=True, samesite='Lax',
                    secure=_secure())
    return resp


def _renewed(resp):
    ''
    if request.environ.get('qpa.inner') or request.path == '/logout':
        return resp
    value = request.cookies.get(_cookie_name())
    if value and value.partition('.')[0].isdigit() and time.time() - int(value.partition('.')[0]) > RENEW_S:
        cfg = _read()
        if _session_ok(cfg, value):
            _give_session(resp, cfg)
    return resp


def _secure():
    return request.is_secure or request.headers.get('X-Forwarded-Proto') == 'https'


def _host_ok(netloc, extra=()):
    host = urllib.parse.urlsplit('//' + (netloc or '')).hostname or ''
    if host == 'localhost' or host.endswith(('.ts.net', '.local')) or host in extra:
        return True
    try:
        ipaddress.ip_address(host)
        return True
    except ValueError:
        return bool(re.match(r'^[a-z0-9_-]+$', host))


def _known_hosts():
    named = [urllib.parse.urlsplit(str(_read().get('app_url') or '')).hostname]
    return [h for h in named + os.environ.get('PT_HOSTS', '').split(',') if h]


def refusal():
    ''
    if not _host_ok(request.host) and not _host_ok(request.host, _known_hosts()):
        return 'This address is not one of the app\'s own'
    if request.method in ('GET', 'HEAD', 'OPTIONS'):
        return None
    origin = request.headers.get('Origin')
    if origin and urllib.parse.urlsplit(origin).netloc.lower() != request.host.lower():
        return 'This request came from another site'
    return None


def signed_in():
    cfg = _read()
    auth = request.headers.get('Authorization') or ''
    key = cfg.get('tools_key')
    if key and auth.startswith('Bearer ') and hmac.compare_digest(auth[7:].encode(), key.encode()):
        return True
    return _session_ok(cfg, request.cookies.get(_cookie_name()))


def _wait():
    return max(0, int(_tries['until'] - time.time() + 0.999))


def _missed():
    _tries['n'] += 1
    over = _tries['n'] - FREE_TRIES
    if over >= 0:
        _tries['until'] = time.time() + min(MAX_WAIT_S, 2 ** (over + 1))


def _page(status=401, **words):
    cfg = _read()
    resp = render_template('login.html', new=not cfg.get('login_hash'),
                           least=MIN_PASSWORD, **words), status
    return resp


def _next(path):
    return path if re.match(r'^/(?![/\\])', path or '') and not path.startswith('/login') else '/'


def login():
    request.max_content_length = 8192
    code = request.values.get('code', '')
    to = _next(request.values.get('next'))
    if request.method == 'GET':
        if signed_in():
            return redirect(to)
        return _page(200, code=code, next=to)
    with _lock:
        if _wait():
            return _page(429, code=code, next=to,
                         error='Too many tries. Wait %d seconds and try again.' % _wait())
        cfg = _read()
        password = request.form.get('password', '')
        if not cfg.get('login_hash'):
            want = cfg.get('login_setup_code') or ''
            if not want or not hmac.compare_digest(code.encode(), want.encode()):
                _missed()
                return _page(403, code='', next=to, error='Open the setup link you were sent. '
                             'It carries the code that lets you choose the password.')
            if len(password) < MIN_PASSWORD:
                return _page(400, code=code, next=to,
                             error='Use at least %d characters.' % MIN_PASSWORD)
            if password != request.form.get('again', ''):
                return _page(400, code=code, next=to, error='The two passwords are not the same.')
            _write({'login_hash': generate_password_hash(password), 'login_setup_code': ''})
            cfg = _read()
        elif not check_password_hash(cfg['login_hash'], password):
            _missed()
            return _page(403, code='', next=to, error='That is not the password.')
        _tries.update(n=0, until=0.0)
    return _give_session(redirect(to), cfg)


def _assistant():
    return request.headers.get('X-QPA-Actor') == 'assistant'


def state():
    return jsonify({'on': login_needed(), 'can_turn_off': not is_copy(), 'least': MIN_PASSWORD})


def turn_on():
    if _assistant():
        return jsonify({'error': 'Only the person sets the password'}), 403
    if login_needed():
        return jsonify({'error': 'The login is already on'}), 409
    d = request.get_json() or {}
    password = str(d.get('password') or '')
    if len(password) < MIN_PASSWORD:
        return jsonify({'error': 'Use at least %d characters' % MIN_PASSWORD}), 400
    if password != str(d.get('again') or ''):
        return jsonify({'error': 'The two passwords are not the same'}), 400
    _write({'login_hash': generate_password_hash(password), 'login_setup_code': '',
            'tools_key': secrets.token_urlsafe(32), 'login_on': True})
    return _give_session(jsonify({'on': True}), _read())


def turn_off():
    if _assistant() or is_copy():
        return jsonify({'error': 'The login of this copy cannot be turned off here'}), 403
    with _lock:
        if _wait():
            return jsonify({'error': 'Too many tries. Wait %d seconds.' % _wait()}), 429
        cfg = _read()
        password = str((request.get_json() or {}).get('password') or '')
        if not cfg.get('login_hash') or not check_password_hash(cfg['login_hash'], password):
            _missed()
            return jsonify({'error': 'That is not the password'}), 403
        _tries.update(n=0, until=0.0)
        _write({'login_on': False, 'login_hash': '', 'tools_key': ''})
    return jsonify({'on': False})


def give_key():
    if _assistant() or not login_needed():
        return jsonify({'error': 'There is no key to give'}), 403
    return jsonify({'key': tools_key()})


def logout():
    resp = redirect('/login')
    resp.delete_cookie(_cookie_name())
    resp.headers['Clear-Site-Data'] = '"cache", "storage"'
    return resp


def install(app):
    @app.before_request
    def _guard():
        if request.environ.get('qpa.inner'):
            return None
        why = refusal()
        if why:
            return jsonify({'error': why}), 403
        if not login_needed() or signed_in():
            return None
        if request.path in OPEN_PATHS or request.path.startswith('/static/'):
            return None
        if request.path.startswith('/api/') or request.method != 'GET':
            return jsonify({'error': 'Signed out'}), 401
        return _page(401, code='', next=request.full_path.rstrip('?'))

    app.after_request(_renewed)
    app.add_url_rule('/login', 'login', login, methods=['GET', 'POST'])
    app.add_url_rule('/logout', 'logout', logout, methods=['POST'])
    app.add_url_rule('/api/login', 'login_state', state)
    app.add_url_rule('/api/login/on', 'login_on', turn_on, methods=['POST'])
    app.add_url_rule('/api/login/off', 'login_off', turn_off, methods=['POST'])
    app.add_url_rule('/api/login/key', 'login_key', give_key, methods=['POST'])
    if is_copy():
        code = setup_code()
        if code:
            print('Not set up yet. Setup link:  <the app\'s address>/login?code=' + code)


if __name__ == '__main__':
    if os.environ.get('PT_DATA_DIR'):
        os.chdir(os.environ['PT_DATA_DIR'])
    word = sys.argv[1] if len(sys.argv) > 1 else ''
    if word == 'key':
        print(tools_key())
    elif word == 'off':
        _write({'login_on': False, 'login_hash': '', 'tools_key': ''})
        print('A copy for someone else always asks: it now needs a new password.'
              if is_copy() else 'The login is off.')
    else:
        if word == 'reset':
            _write({'login_hash': '', 'login_setup_code': ''})
        code = setup_code()
        print('/login?code=' + code if code else
              'A password is already set. "python access.py reset" forgets it.')
