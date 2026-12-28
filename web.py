import gzip
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone

from flask import Flask, g, jsonify, redirect, render_template, request, send_from_directory

import access
import changes
import storage


_DEFAULT_DATA_DIR = os.path.join(os.path.expanduser('~'), 'Documents', 'stay')
_REPO_DIR = os.path.dirname(os.path.abspath(__file__))
_data_dir = os.environ.get('PT_DATA_DIR')
if getattr(sys, 'frozen', False) and not (_data_dir and os.path.isdir(_data_dir)):
    _data_dir = _DEFAULT_DATA_DIR
if _data_dir:
    if not os.path.isdir(_data_dir):
        os.makedirs(_data_dir, exist_ok=True)
    os.chdir(_data_dir)
if getattr(sys, 'frozen', False):
    app = Flask(__name__,
                template_folder=os.path.join(sys._MEIPASS, 'templates'),
                static_folder=os.path.join(sys._MEIPASS, 'static'))
else:
    app = Flask(__name__)
access.install(app)
changes.install(app)
if not os.environ.get('PT_SERVER'):
    storage.init_db()
    storage.apply_timezone()
try:
    with open('config.json') as f:
        config = json.load(f)
except (FileNotFoundError, json.JSONDecodeError):
    config = {}


def _config_file():
    try:
        with open('config.json') as f:
            return json.load(f) or {}
    except (FileNotFoundError, json.JSONDecodeError):
        return {}


def _update_config(values):
    try:
        with open('config.json') as f:
            current = json.load(f)
    except (FileNotFoundError, json.JSONDecodeError):
        current = {}
    current.update(values)
    tmp = 'config.json.tmp'
    with open(tmp, 'w') as f:
        json.dump(current, f, indent=2)
    os.chmod(tmp, 0o600)
    os.replace(tmp, 'config.json')
    config.update(current)
    for key in set(config) - set(current):
        del config[key]
    return current


def _gate_scan_url():
    return (config.get('gate_scan_url') or config.get('qr_worker_url', '')
            or (access.is_copy() and (config.get('app_url') or '').rstrip('/')) or '')


_TAILNET_HOST = re.compile(r'^[A-Za-z0-9._-]+\.ts\.net$')


def _app_url_ranked():
    ''
    explicit = (config.get('app_url') or '').strip().rstrip('/')
    if explicit:
        return explicit, 'set in Connections'
    known = storage.get_settings()
    seen = (known.get('app_url_seen') or '').rstrip('/')
    found = (known.get('app_url_detected') or '').rstrip('/')
    if seen.startswith('https://'):
        return seen, 'seen in use'
    if found:
        return found, 'from tailscale'
    if seen:
        return seen, 'seen in use'
    return '', ''


def _app_url():
    return _app_url_ranked()[0]


def _app_url_source():
    return _app_url_ranked()[1]


@app.before_request
def _open_conn_scope():
    g.conn_scope = storage.conn_scope()
    g.conn_scope.__enter__()


@app.teardown_request
def _close_conn_scope(exc):
    scope = g.pop('conn_scope', None)
    if scope is not None:
        scope.__exit__(None, None, None)


@app.before_request
def _learn_app_url():
    if access.is_copy():
        return
    host = (request.host or '').split(':')[0]
    if not _TAILNET_HOST.match(host):
        return
    url = f'{request.scheme}://{request.host}'.rstrip('/')
    if storage.get_settings().get('app_url_seen') != url:
        storage.set_setting('app_url_seen', url)


def _detect_app_url():
    ''
    if storage.get_settings().get('app_url_detected'):
        return
    exe = shutil.which('tailscale')
    if not exe:
        return
    try:
        out = subprocess.run([exe, 'status', '--json'], capture_output=True,
                             text=True, timeout=5)
        name = (json.loads(out.stdout).get('Self') or {}).get('DNSName') or ''
    except Exception:
        return
    name = name.strip().rstrip('.')
    if _TAILNET_HOST.match(name):
        storage.set_setting('app_url_detected', f'https://{name}')

_SEED_PALETTE = [
    '#d9a3a8', '#d9b48f', '#d8cb96', '#adc9a0', '#93cbb4',
    '#8fc6cf', '#98b9dd', '#a9a9dd', '#c3a6d8', '#d5a3c8',
]


def _seed_calendars():
    if storage.get_calendar_sources():
        return
    i = 0
    for k, v in config.items():
        if k.endswith('_ical_url') and v:
            name = k[:-len('_ical_url')].replace('_', ' ').strip().title() or 'Calendar'
            storage.create_calendar_source(name, v, _SEED_PALETTE[i % len(_SEED_PALETTE)])
            i += 1


if not os.environ.get('PT_SERVER'):
    _seed_calendars()


def _parse_ts(ts):
    dt = datetime.fromisoformat(ts.replace('Z', '+00:00').replace(' ', 'T'))
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


def _touch_and_sync_inbox():
    storage.touch_inbox()


_STATIC_REF = re.compile(r'"/static/([\w./-]+\.(?:css|js))"')
_static_stamps = {}


def _static_stamp(name):
    path = os.path.join(app.static_folder, name)
    try:
        st = os.stat(path)
    except OSError:
        return None
    seen = _static_stamps.get(name)
    if not seen or seen[0] != (st.st_mtime_ns, st.st_size):
        with open(path, 'rb') as f:
            digest = hashlib.sha256(f.read()).hexdigest()[:12]
        seen = _static_stamps[name] = ((st.st_mtime_ns, st.st_size), digest)
    return seen[1]


def _document(template):
    text = _STATIC_REF.sub(lambda m: '"/static/%s?v=%s"' % (m.group(1), _static_stamp(m.group(1))),
                           render_template(template))
    digest = hashlib.sha256(text.encode()).hexdigest()[:12]
    return text.replace('<html', '<html data-version="%s"' % digest, 1)


@app.route('/')
def index():
    return _document('index.html')


APP_PAGES = ('coach', 'now', 'calendar', 'horizons', 'projects', 'lists', 'tracking', 'social',
             'settings', 'run', 'clarify')


@app.route('/<any(%s):page>' % ', '.join(APP_PAGES))
@app.route('/<any(%s):page>/<path:rest>' % ', '.join(APP_PAGES))
def app_page(page, rest=None):
    return _document('index.html')


@app.route('/log')
@app.route('/log/<path:rest>')
def old_log_page(rest=None):
    return redirect('/now')


@app.route('/panel')
def panel():
    return _document('panel.html')


@app.route('/replan')
def notice_page():
    return _document('replan.html')


@app.route('/gates')
def gates_dashboard():
    if not request.args.get('embed'):
        return redirect('/settings/qr')
    return _document('gates.html')


@app.route('/inbox')
def inbox_page():
    return _document('inbox.html')


@app.route('/sw.js')
def service_worker():
    return send_from_directory(app.static_folder, 'sw.js')


@app.route('/manifest.webmanifest')
def manifest():
    return send_from_directory(app.static_folder, 'manifest.webmanifest')


@app.after_request
def _no_stale_static(resp):
    if (request.path in ('/', '/panel', '/replan', '/gates', '/inbox', '/sw.js', '/manifest.webmanifest')
            or request.path.startswith('/static/')
            or request.path.strip('/').split('/')[0] in APP_PAGES):
        resp.headers['Cache-Control'] = 'no-cache'
    stamp = request.args.get('v') if request.path.startswith('/static/') else None
    if stamp and resp.status_code in (200, 304) and stamp == _static_stamp(request.path[8:]):
        resp.headers['Cache-Control'] = 'public, max-age=31536000, immutable'
    return resp


_GZIP_TYPES = ('text/', 'application/javascript', 'application/json', 'application/manifest+json')
_gzip_static = {}


@app.after_request
def _gzip(resp):
    if (resp.status_code != 200 or 'Content-Encoding' in resp.headers
            or 'gzip' not in request.headers.get('Accept-Encoding', '')
            or not resp.mimetype.startswith(_GZIP_TYPES)
            or (resp.is_streamed and not resp.direct_passthrough)):
        return resp
    etag = resp.headers.get('ETag')
    cached = _gzip_static.get(request.path)
    if etag and cached and cached[0] == etag:
        body = cached[1]
        close = getattr(resp.response, 'close', None)
        if close:
            resp.call_on_close(close)
    else:
        resp.direct_passthrough = False
        raw = resp.get_data()
        if len(raw) < 1024:
            return resp
        body = gzip.compress(raw, compresslevel=6, mtime=0)
        if etag and request.path.startswith('/static/'):
            _gzip_static[request.path] = (etag, body)
    resp.direct_passthrough = False
    resp.set_data(body)
    resp.headers['Content-Encoding'] = 'gzip'
    resp.vary.add('Accept-Encoding')
    return resp


def _is_assistant_write():
    return (request.headers.get('X-QPA-Actor') == 'assistant'
            and request.method not in ('GET', 'HEAD', 'OPTIONS'))


@app.after_request
def _assistant_log(resp):
    if _is_assistant_write():
        storage.log_assistant_change(
            request.method, request.path, request.get_data(as_text=True)[:4000] or None,
            urllib.parse.unquote(request.headers.get('X-QPA-Reason') or '')[:1000] or None,
            resp.status_code)
    return resp


BATCH_MAX = 60


@app.route('/api/batch')
def get_batch():
    out = {}
    for path in request.args.getlist('p')[:BATCH_MAX]:
        if not path.startswith('/api/') or path.startswith('/api/batch'):
            out[path] = {'status': 400, 'body': ''}
            continue
        try:
            with app.test_request_context(path, method='GET', environ_overrides={'qpa.inner': True}):
                resp = app.full_dispatch_request()
                out[path] = {'status': resp.status_code, 'body': resp.get_data(as_text=True)}
        except Exception:
            out[path] = {'status': 500, 'body': ''}
    return jsonify(out)


_YMD_RE = re.compile(r'^\d{4}-\d{2}-\d{2}$')
