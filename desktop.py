import ipaddress
import json
import os
import re
import runpy
import subprocess
import sys
import threading
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request

import app_key
import window_code

NAME = 'STAY'
HOME = os.path.join(os.environ.get('LOCALAPPDATA') or os.path.expanduser('~'), 'STAY')
SERVER_FILE = os.path.join(HOME, 'server.json')
MUTEX = 'STAYApp'


def _private(host):
    try:
        ip = ipaddress.ip_address(host)
        return ip.is_private or ip in ipaddress.ip_network('100.64.0.0/10')
    except ValueError:
        return host == 'localhost' or '.' not in host or host.endswith('.ts.net')


def parse(text):
    ''
    text = (text or '').strip().strip('<>"\'')
    if not text:
        raise ValueError('Paste the link you were sent.')
    if not re.match(r'^[a-z][a-z0-9+.-]*://', text, re.I):
        text = 'https://' + text
    try:
        u = urllib.parse.urlsplit(text)
        host, port = u.hostname, u.port
    except ValueError:
        host = None
    if not host or u.scheme.lower() not in ('http', 'https') or u.username \
            or not re.match(r'^[a-z0-9._:-]+$', host):
        raise ValueError('That does not look like a link to the app.')
    if u.scheme.lower() == 'http' and not _private(host):
        raise ValueError('That link is not secure. It has to start with https.')
    netloc = ('[%s]' % host if ':' in host else host) + (':%d' % port if port else '')
    code = urllib.parse.parse_qs(u.query).get('code', [''])[0] if u.path == '/login' else ''
    return ('%s://%s' % (u.scheme.lower(), netloc),
            '/login?' + urllib.parse.urlencode({'code': code}) if code else '')


def reach(server):
    ''
    try:
        with urllib.request.urlopen(server + '/manifest.webmanifest', timeout=15) as r:
            found = json.loads(r.read(20000)).get('name')
    except (urllib.error.HTTPError, ValueError, AttributeError):
        found = None
    except OSError:
        return 'Nothing answered at that address. Check the link and your internet connection.'
    return '' if found == NAME else 'Something answered there, but it is not this app.'


def saved():
    try:
        with open(SERVER_FILE, encoding='utf-8') as f:
            return parse(json.load(f)['server'])[0]
    except (OSError, ValueError, KeyError, TypeError):
        return ''


def save(server):
    os.makedirs(HOME, exist_ok=True)
    with open(SERVER_FILE + '.part', 'w', encoding='utf-8') as f:
        json.dump({'server': server}, f)
    os.replace(SERVER_FILE + '.part', SERVER_FILE)


PAGE = '''<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><style>
body{margin:0;background:#0d0d0d;color:#e8e8e8;font:15px/1.5 "Segoe UI",sans-serif}
form{padding:32px 28px;display:flex;flex-direction:column;gap:14px}
h1{font-size:21px;font-weight:600;margin:0}p{margin:0;color:#a5a5a5}
input{font:inherit;padding:11px 13px;border-radius:9px;border:1px solid #5a5a5a;background:#171717;color:inherit}
button{font:inherit;font-weight:600;padding:11px;border-radius:9px;border:0;background:#e8e8e8;color:#0d0d0d}
button:disabled{opacity:.5}#say{min-height:3em}
</style></head><body><form id="ask"><h1>Connect to your app</h1>
<p>Paste the link you were sent. You only do this once on this computer.</p>
<input id="link" aria-label="Link to the app" placeholder="https://..." autofocus spellcheck="false">
<button id="go">Connect</button><p id="say" role="status"></p></form><script>
const say = document.getElementById('say'), go = document.getElementById('go');
document.getElementById('ask').addEventListener('submit', async e => {
  e.preventDefault(); go.disabled = true; say.textContent = 'Connecting…';
  say.textContent = await window.pywebview.api.connect(document.getElementById('link').value) || 'Connected.';
  go.disabled = false;
});</script></body></html>'''


class Ask:
    _window = None
    _next = None

    def connect(self, text):
        try:
            server, page = parse(text)
        except ValueError as e:
            return str(e)
        problem = reach(server)
        if problem:
            return problem
        save(server)
        self._next = page
        self._window.destroy()
        return ''


def ask():
    ''
    import webview
    api = Ask()
    api._window = webview.create_window(NAME + ' setup', html=PAGE, js_api=api, width=460, height=360,
                                        resizable=False, background_color='#0d0d0d')
    if os.environ.get('QPA_TEST_DEBUG_PORT'):
        webview.settings['REMOTE_DEBUGGING_PORT'] = int(os.environ['QPA_TEST_DEBUG_PORT'])
    webview.start(private_mode=True)
    return api._next


_held = None


def first_here():
    ''
    global _held
    if sys.platform != 'win32':
        return True
    import ctypes
    kernel, user = ctypes.WinDLL('kernel32', use_last_error=True), ctypes.windll.user32
    _held = kernel.CreateMutexW(None, False, MUTEX)
    if ctypes.get_last_error() != 183:
        return True
    for title in (NAME, NAME + ' setup'):
        hwnd = user.FindWindowW(None, title)
        if hwnd:
            if user.IsIconic(hwnd):
                user.ShowWindow(hwnd, 9)
            user.SetForegroundWindow(hwnd)
            break
    return False


def restart(page):
    import ctypes
    if _held:
        ctypes.windll.kernel32.CloseHandle(_held)
    args = [sys.executable] if getattr(sys, 'frozen', False) else [sys.executable, os.path.abspath(__file__)]
    subprocess.Popen(args, env=dict(os.environ, QPA_FIRST_PAGE=page), close_fds=True)


UPDATE_WAIT_S = 5


def newest(server):
    ''
    def bring():
        try:
            key = app_key.stored(server, os.environ['QPA_KEY_FILE'])
            window_code.fetch(server, HOME, {'Authorization': 'Bearer ' + key} if key else {})
        except Exception as e:
            print('update:', e, flush=True)
    bringing = threading.Thread(target=bring, daemon=True)
    bringing.start()
    bringing.join(UPDATE_WAIT_S)
    try:
        return window_code.choose(HOME)
    except OSError as e:
        print('update:', e, flush=True)
        return '', ''


def showing():
    ''
    import ctypes
    user, pid = ctypes.windll.user32, ctypes.c_ulong()
    hwnd = user.FindWindowW(None, NAME)
    if not hwnd or not user.IsWindowVisible(hwnd):
        return False
    user.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    return pid.value == os.getpid()


def open_app(version, folder):
    ''
    opened = threading.Event()

    def watch():
        stood = 0
        while stood < 5:
            time.sleep(1)
            stood = stood + 1 if showing() else 0
            if stood:
                opened.set()
        window_code.good(HOME, version)

    for name in ('app_key', 'window_code'):
        sys.modules.pop(name, None)
    if version:
        sys.path.insert(0, folder)
        threading.Thread(target=watch, daemon=True).start()
    try:
        runpy.run_module('app', run_name='__main__', alter_sys=True)
    except BaseException as e:
        fine = isinstance(e, SystemExit) and not e.code
        if fine or not version or opened.is_set():
            raise
        traceback.print_exc()
        window_code.refuse(HOME, version)
        restart(os.environ.get('QPA_FIRST_PAGE', ''))


def main(argv):
    if not first_here():
        return
    server = saved()
    if not server or '--server' in argv:
        page = ask()
        if page is not None:
            restart(page)
        return
    data = os.path.join(HOME, 'data')
    os.makedirs(data, exist_ok=True)
    os.environ.update(PT_SERVER=server, PT_DATA_DIR=data,
                      QPA_WINDOW_DATA=os.path.join(HOME, 'webview'),
                      QPA_KEY_FILE=os.path.join(HOME, 'keys.json'), QPA_HOTKEYS='1')
    os.environ.pop('PT_HEADLESS', None)
    open_app(*(newest(server) if getattr(sys, 'frozen', False) else ('', '')))


if __name__ == '__main__':
    main(sys.argv[1:])
