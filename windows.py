import ctypes
import json
import os
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser

try:
    import webview
except ImportError:
    webview = None
from flask import jsonify, request

import access
import app_key
import change_builder
import claude_desk
import coach
import photo_judge
import storage
from web import app, config, _REPO_DIR
from routes.coach import _second_judge, _server_judge
from routes.phone import _block_start_loop, _plan_notice_loop


_panel_window = None
_main_window = None
MAIN_TITLE = 'STAY'


@app.route('/api/panel/switch', methods=['POST'])
def panel_switch():
    if _panel_window and not _panel_toggled_off():
        _panel_window.evaluate_js('npOpenSwitch()')
    return '', 204


@app.route('/api/panel/interrupted', methods=['POST'])
def panel_interrupted():
    if _panel_window and not _panel_toggled_off():
        _panel_window.evaluate_js('npMarkInterrupted()')
    return '', 204


@app.route('/api/panel/hide', methods=['POST'])
def panel_hide():
    if _panel_window and not _panel_toggled_off():
        _panel_window.hide()
        threading.Timer(10, lambda: None if _panel_off() else _panel_show()).start()
    return '', 204


def _panel_toggled_off():
    return storage.get_settings().get('panel_hidden') == '1'


def _panel_off():
    return _client_panel_hidden if _CLIENT_SERVER else _panel_toggled_off()


_panel_pending_height = None


def _panel_show():
    global _panel_pending_height
    _panel_window.show()
    if _panel_pending_height is not None:
        _panel_window.resize(320, _panel_pending_height)
        _panel_pending_height = None


@app.route('/api/panel/toggle', methods=['POST'])
def panel_toggle():
    hidden = not _panel_toggled_off()
    storage.set_setting('panel_hidden', '1' if hidden else '0')
    if _panel_window:
        if hidden:
            _panel_window.hide()
        else:
            _panel_show()
    return jsonify({'hidden': hidden})


@app.route('/api/panel/saved', methods=['POST'])
def panel_saved():
    if _main_window:
        _main_window.evaluate_js('refreshTodoNow()')
    return '', 204


_privacy_on = False


@app.route('/api/panel/privacy', methods=['POST'])
def panel_privacy():
    global _privacy_on
    body = request.get_json(silent=True) or {}
    _privacy_on = (not _privacy_on) if body.get('on') is None else bool(body['on'])
    _drive_privacy(_privacy_on)
    return jsonify({'on': _privacy_on})


def _drive_privacy(on):
    js = 'true' if on else 'false'
    for w in (_main_window, _clarify_window, _notice_window):
        if w:
            w.evaluate_js('setPrivacy(%s)' % js)
    if _panel_window:
        _panel_window.evaluate_js('npSetPrivacy(%s)' % js)


_clarify_window = None
_clarify_shown = False
CLARIFY_W = 430
HIDDEN_WINDOWS_AFTER_S = 1.5
_hidden_loaded = False


_clarify_bar = None


class _POINT(ctypes.Structure):
    _fields_ = [('x', ctypes.c_long), ('y', ctypes.c_long)]


class _RECT(ctypes.Structure):
    _fields_ = [('left', ctypes.c_long), ('top', ctypes.c_long),
                ('right', ctypes.c_long), ('bottom', ctypes.c_long)]


class _MONITORINFO(ctypes.Structure):
    _fields_ = [('cbSize', ctypes.c_ulong), ('rcMonitor', _RECT),
                ('rcWork', _RECT), ('dwFlags', ctypes.c_ulong)]


class _APPBARDATA(ctypes.Structure):
    _fields_ = [('cbSize', ctypes.c_ulong), ('hWnd', ctypes.c_void_p),
                ('uCallbackMessage', ctypes.c_uint), ('uEdge', ctypes.c_uint),
                ('rc', _RECT), ('lParam', ctypes.c_ssize_t)]


def _clarify_place():
    if sys.platform != 'win32':
        left, top, right, bottom = _work_area()
        _clarify_window.resize(CLARIFY_W, bottom - top)
        _clarify_window.move(right - CLARIFY_W, top)
        return
    user32 = ctypes.windll.user32
    hwnd = _own_window('Clarify')
    if not hwnd:
        return
    hwnd = ctypes.c_void_p(hwnd)
    docked = _clarify_bar is not None
    hmon = user32.MonitorFromWindow(hwnd, 2) if docked else _cursor_monitor()
    work = _monitor_rects(hmon)[1]
    if docked:
        rc = _clarify_dock(hwnd, hmon)
        left, top, right, bottom = rc.left, rc.top, rc.right, rc.bottom
    else:
        right, top, bottom = work.right, work.top, work.bottom
        left = right - _clarify_strip_w(hmon)
    user32.SetWindowPos(hwnd, None, left, top, right - left, bottom - top, 0x0004 | 0x0010)


def _clarify_reserve():
    if sys.platform != 'win32' or _clarify_bar is not None:
        return
    hwnd = _own_window('Clarify')
    if hwnd:
        hwnd = ctypes.c_void_p(hwnd)
        _clarify_dock(hwnd, ctypes.windll.user32.MonitorFromWindow(hwnd, 2))
        _clarify_place()


def _clarify_strip_w(hmon):
    mon = _monitor_rects(hmon)[0]
    return min(mon.right - mon.left, CLARIFY_W * _monitor_dpi(hmon) // 96)


def _clarify_dock(hwnd, hmon):
    global _clarify_bar
    shell32, user32 = ctypes.windll.shell32, ctypes.windll.user32
    if _clarify_bar is None:
        bar = _APPBARDATA()
        bar.cbSize = ctypes.sizeof(_APPBARDATA)
        bar.hWnd = hwnd.value
        bar.uCallbackMessage = user32.RegisterWindowMessageW('QPA clarify appbar')
        shell32.SHAppBarMessage(0, ctypes.byref(bar))
        _clarify_bar = bar
    bar = _clarify_bar
    w = _clarify_strip_w(hmon)
    mon = _monitor_rects(hmon)[0]
    bar.uEdge = 2
    bar.rc.left, bar.rc.top, bar.rc.right, bar.rc.bottom = mon.right - w, mon.top, mon.right, mon.bottom
    shell32.SHAppBarMessage(2, ctypes.byref(bar))
    bar.rc.left = bar.rc.right - w
    shell32.SHAppBarMessage(3, ctypes.byref(bar))
    return bar.rc


def _clarify_undock():
    global _clarify_bar
    if _clarify_bar is not None:
        ctypes.windll.shell32.SHAppBarMessage(1, ctypes.byref(_clarify_bar))
    _clarify_bar = None


def _clarify_hide():
    global _clarify_shown
    if not _clarify_shown:
        return
    _clarify_shown = False
    _clarify_window.hide()
    _clarify_undock()
    _clarify_changed()


_notice_window = None
_notice_from = None
NOTICE_W, PLAN_W, PLAN_H, NOTICE_GAP = 364, 420, 640, 12


def _notice_unwelcome():
    state = ctypes.c_int()
    if ctypes.windll.shell32.SHQueryUserNotificationState(ctypes.byref(state)):
        return False
    return state.value in (1, 2, 3, 4)


def _notice_place(w, h, hmon):
    user32 = ctypes.windll.user32
    hwnd = ctypes.c_void_p(_own_window('Replan'))
    scale = _monitor_dpi(hmon) / 96
    work, gap = _monitor_rects(hmon)[1], int(NOTICE_GAP * scale)
    w = min(int(w * scale), work.right - work.left - 2 * gap)
    h = min(int(h * scale), work.bottom - work.top - 2 * gap)
    user32.SetWindowPos(hwnd, ctypes.c_void_p(-1), work.right - gap - w, work.bottom - gap - h, w, h, 0x0010)
    user32.ShowWindow(hwnd, 8)


def _notice_dress(hwnd):
    user32 = ctypes.windll.user32
    style = user32.GetWindowLongW(ctypes.c_void_p(hwnd), -20)
    user32.SetWindowLongW(ctypes.c_void_p(hwnd), -20, (style | 0x80) & ~0x40000)
    ctypes.windll.dwmapi.DwmSetWindowAttribute(ctypes.c_void_p(hwnd), 33, ctypes.byref(ctypes.c_int(2)), 4)


class NoticeApi:
    _window = None

    def show_card(self, height):
        global _notice_from
        hwnd = _own_window('Replan')
        if not hwnd or _notice_unwelcome():
            return False
        _notice_from = ctypes.windll.user32.GetForegroundWindow()
        _notice_dress(hwnd)
        _notice_place(NOTICE_W, int(height), _cursor_monitor())
        return True

    def open_plan(self):
        hwnd = ctypes.c_void_p(_own_window('Replan'))
        _notice_place(PLAN_W, PLAN_H, ctypes.windll.user32.MonitorFromWindow(hwnd, 2))

    def put_away(self):
        user32, hwnd = ctypes.windll.user32, _own_window('Replan')
        if not hwnd:
            return
        mine = user32.GetForegroundWindow() == hwnd
        user32.ShowWindow(ctypes.c_void_p(hwnd), 0)
        if mine and _notice_from:
            user32.SetForegroundWindow(ctypes.c_void_p(_notice_from))

    def answer(self):
        self.put_away()
        if _main_window:
            _main_window.show()
            _main_window.evaluate_js('answerCheckIn()')

    def saved(self):
        if _main_window:
            _main_window.evaluate_js('refreshAfterPlanWrite()')


def _clarify_changed():
    if _main_window:
        _main_window.evaluate_js('refreshTodoNow().then(refreshVisible)')


def _clarify_toggle():
    global _clarify_shown
    if not (_clarify_window and _hidden_loaded):
        return False
    if _clarify_shown:
        _clarify_window.evaluate_js('clarifyView.open && closeClarify()')
        _clarify_hide()
    else:
        _clarify_place()
        _clarify_shown = True
        _clarify_window.show()
        _clarify_reserve()
        _clarify_window.evaluate_js('openClarify()')
    return _clarify_shown


@app.route('/api/panel/clarify', methods=['POST'])
def panel_clarify():
    return jsonify({'shown': _clarify_toggle()})


def _app_pick(flow):
    if not _main_window:
        return
    if not flow:
        _main_window.evaluate_js('stripPickStop()')
        return
    _main_window.maximize()
    _main_window.show()
    _main_window.evaluate_js('stripPickStart(%s)' % json.dumps(flow))


def _app_show(target):
    if _main_window:
        _main_window.evaluate_js('stripPickShow(%s)' % json.dumps(target))


def _clarify_hear(msg):
    if not (_clarify_window and _clarify_shown):
        return False
    return bool(_clarify_window.evaluate_js('clarifyFromApp(%s)' % json.dumps(msg)))


GCAL_URL = 'https://calendar.google.com/calendar/r'
GCAL_TITLE = 'Google Calendar'
GCAL_HOSTS = {'calendar.google.com', 'accounts.google.com', 'accounts.youtube.com',
              'myaccount.google.com', 'gds.google.com',
              'login.microsoftonline.com', 'login.microsoft.com', 'login.live.com'}
GCAL_DOMAINS = ('duosecurity.com', 'example.edu')
_gcal_window = None
_gcal_shown = False
_quitting = False


def _gcal_keeps(url):
    p = urllib.parse.urlsplit(url)
    if p.scheme in ('about', 'data', 'blob'):
        return True
    host = (p.hostname or '').lower()
    if p.scheme != 'https':
        return False
    if host in GCAL_HOSTS or any(host == d or host.endswith('.' + d) for d in GCAL_DOMAINS):
        return True
    return host == 'www.google.com' and p.path.startswith(('/a/', '/accounts/'))


GCAL_SIGNIN = ('https://accounts.google.com/ServiceLogin?service=cl&continue='
               + urllib.parse.quote(GCAL_URL, safe=''))


def _gcal_navigating(sender, args):
    url = str(args.Uri)
    if _gcal_keeps(url):
        return
    args.Cancel = True
    p = urllib.parse.urlsplit(url)
    if p.hostname == 'workspace.google.com' and '/products/calendar' in p.path:
        threading.Thread(target=_gcal_window.load_url, args=(GCAL_SIGNIN,), daemon=True).start()
        return
    print('Google Calendar window: sent to the browser:', url)
    webbrowser.open(url)


def _gcal_hook(window):
    if sys.platform == 'win32':
        control = window.native.browser.webview
        control.NavigationStarting += _gcal_navigating
        control.CoreWebView2InitializationCompleted += _gcal_ready
        window.native.Activated += lambda *_: control.Focus()
    else:
        _gcal_quiet.set()


GCAL_QUIET_JS = ("Object.defineProperty(window, 'alert', "
                 "{ get: () => function () {}, set: () => {}, configurable: false });")
GCAL_ORIGINS = ('https://calendar.google.com', 'https://www.google.com')
_gcal_quiet = threading.Event()


def _gcal_ready(sender, args):
    if not args.IsSuccess:
        return
    from Microsoft.Web.WebView2.Core import CoreWebView2PermissionKind, CoreWebView2PermissionState
    core = sender.CoreWebView2
    core.Settings.AreDefaultScriptDialogsEnabled = False
    core.ScriptDialogOpening += _gcal_dialog
    core.AddScriptToExecuteOnDocumentCreatedAsync(GCAL_QUIET_JS)
    core.PermissionRequested += _gcal_permission
    core.NotificationReceived += _gcal_notification
    for origin in GCAL_ORIGINS:
        core.Profile.SetPermissionStateAsync(CoreWebView2PermissionKind.Notifications, origin,
                                             CoreWebView2PermissionState.Deny)
    _gcal_quiet.set()


def _gcal_load():
    _gcal_quiet.wait(30)
    _gcal_window.load_url(GCAL_URL)


def _gcal_dialog(sender, args):
    from Microsoft.Web.WebView2.Core import CoreWebView2ScriptDialogKind
    if args.Kind == CoreWebView2ScriptDialogKind.Beforeunload:
        args.Accept()


def _gcal_permission(sender, args):
    from Microsoft.Web.WebView2.Core import CoreWebView2PermissionKind, CoreWebView2PermissionState
    if args.PermissionKind == CoreWebView2PermissionKind.Notifications:
        args.State = CoreWebView2PermissionState.Deny


def _gcal_notification(sender, args):
    args.Handled = True


def _gcal_in_front():
    if sys.platform != 'win32':
        return True
    hwnd = _own_window(GCAL_TITLE)
    return bool(hwnd) and ctypes.windll.user32.GetForegroundWindow() == hwnd


class _WINDOWPLACEMENT(ctypes.Structure):
    _fields_ = [('length', ctypes.c_uint), ('flags', ctypes.c_uint),
                ('showCmd', ctypes.c_uint), ('ptMinPosition', _POINT),
                ('ptMaxPosition', _POINT), ('rcNormalPosition', _RECT)]


SW_SHOWNORMAL, SW_SHOWMINIMIZED, SW_SHOWMAXIMIZED = 1, 2, 3
WPF_RESTORETOMAXIMIZED = 2


def _gcal_over_app():
    user32 = ctypes.windll.user32
    main, mine = _own_window(MAIN_TITLE), _own_window(GCAL_TITLE)
    if not main or not mine:
        return False
    wp = _WINDOWPLACEMENT()
    wp.length = ctypes.sizeof(wp)
    if not user32.GetWindowPlacement(ctypes.c_void_p(main), ctypes.byref(wp)):
        return False
    zoomed = wp.showCmd == SW_SHOWMAXIMIZED or (
        wp.showCmd == SW_SHOWMINIMIZED and wp.flags & WPF_RESTORETOMAXIMIZED)
    wp.showCmd = SW_SHOWMAXIMIZED if zoomed else SW_SHOWNORMAL
    wp.flags = 0
    return bool(user32.SetWindowPlacement(ctypes.c_void_p(mine), ctypes.byref(wp)))


def _gcal_bring():
    global _gcal_shown
    _gcal_shown = True
    if sys.platform != 'win32':
        if _main_window:
            _gcal_window.resize(_main_window.width, _main_window.height)
        _gcal_window.show()
        return
    placed = _gcal_over_app()
    _gcal_window.show()
    hwnd = _own_window(GCAL_TITLE)
    if not placed and hwnd and ctypes.windll.user32.IsIconic(ctypes.c_void_p(hwnd)):
        _gcal_window.restore()


def _gcal_put_away():
    global _gcal_shown
    _gcal_shown = False
    _gcal_window.hide()


def _gcal_toggle():
    if not (_gcal_window and _hidden_loaded):
        return False
    if _gcal_shown and _gcal_in_front():
        _gcal_put_away()
    else:
        _gcal_bring()
    return _gcal_shown


def _gcal_closing():
    if _quitting:
        return True
    _gcal_put_away()
    return False


def _gcal_create():
    w = webview.create_window(GCAL_TITLE, None, width=1200, height=860, hidden=True)
    w.events.before_show += _gcal_hook
    w.events.closing += _gcal_closing
    return w


@app.route('/api/panel/gcal', methods=['POST'])
def panel_gcal():
    return jsonify({'shown': _gcal_toggle()})


def _webview_storage():
    if os.environ.get('QPA_WINDOW_DATA'):
        return os.environ['QPA_WINDOW_DATA']
    root = os.environ.get('LOCALAPPDATA') or os.path.expanduser('~')
    return os.path.join(root, 'stay', 'webview')


_CLIENT_SERVER = os.environ.get('PT_SERVER', '').rstrip('/')
_client_panel_hidden = True
_coach = None


def _coach_emit(evt):
    if _main_window:
        _main_window.evaluate_js('coachHear(%s)' % json.dumps(evt))


def _photo_emit():
    if _main_window:
        _main_window.evaluate_js('photoGatesHeard()')


class WindowApi:
    _window = None

    def toggle_panel(self):
        global _client_panel_hidden
        if _CLIENT_SERVER:
            hidden = not _client_panel_hidden
            try:
                req = urllib.request.Request(_CLIENT_SERVER + '/api/panel/toggle', method='POST',
                                             headers=app_key.headers(_CLIENT_SERVER))
                with urllib.request.urlopen(req, timeout=5) as r:
                    hidden = json.loads(r.read().decode()).get('hidden', hidden)
            except Exception:
                pass
            _client_panel_hidden = hidden
        else:
            hidden = not _panel_toggled_off()
            storage.set_setting('panel_hidden', '1' if hidden else '0')
        if _panel_window:
            if hidden:
                _panel_window.hide()
            else:
                _panel_show()
        return hidden

    def key_keep(self, key):
        app_key.keep(_CLIENT_SERVER or 'http://localhost:5000', str(key))
        return True

    def set_privacy(self, on):
        global _privacy_on
        _privacy_on = bool(on)
        js = 'true' if _privacy_on else 'false'
        if _panel_window:
            _panel_window.evaluate_js('npSetPrivacy(%s)' % js)
        for w in (_main_window, _clarify_window, _notice_window):
            if w and w is not self._window:
                w.evaluate_js('setPrivacy(%s)' % js)
        return _privacy_on

    def save_download(self, name, text):
        folder = os.path.join(os.path.expanduser('~'), 'Downloads')
        base, ext = os.path.splitext(os.path.basename(name) or 'download')
        path = os.path.join(folder, base + ext)
        n = 1
        while os.path.exists(path):
            path = os.path.join(folder, f'{base} ({n}){ext}')
            n += 1
        with open(path, 'w', encoding='utf-8', newline='') as f:
            f.write(text)
        return path

    def coach_history(self):
        return _coach.history() if _coach else {'available': False, 'messages': []}

    def coach_send(self, kind, text, context, docs):
        return _coach.send(kind, text, context, docs)

    def coach_reset(self):
        return _coach.reset()

    def gcal_show(self):
        if not (_gcal_window and _hidden_loaded):
            return False
        _gcal_bring()
        return True

    def clarify_hear(self, msg):
        return _clarify_hear(msg)


class ClarifyApi(WindowApi):
    def app_pick(self, flow):
        _app_pick(flow)

    def app_show(self, target):
        _app_show(target)

    def clarify_hide(self):
        _clarify_hide()

    def clarify_changed(self):
        _clarify_changed()


def _remote_settings(server):
    try:
        req = urllib.request.Request(server + '/api/settings', headers=app_key.headers(server))
        with urllib.request.urlopen(req, timeout=5) as r:
            return json.loads(r.read().decode())
    except Exception:
        return {}


def _client_panel_read(server, settings):
    global _client_panel_hidden
    _client_panel_hidden = not settings or settings.get('panel_hidden') == '1'
    if not settings:
        threading.Thread(target=_client_panel_settle, args=(server,), daemon=True).start()


def _client_panel_settle(server, wait=5):
    global _client_panel_hidden
    while not _quitting:
        time.sleep(wait)
        if not _client_panel_hidden:
            return
        settings = _remote_settings(server)
        if settings:
            if settings.get('panel_hidden') != '1':
                _client_panel_hidden = False
                if _panel_window:
                    _panel_show()
            return


def _client_bridge():
    from http.server import BaseHTTPRequestHandler, HTTPServer

    class Bridge(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def _done(self, code=204, body=None):
            self.send_response(code)
            if body is not None:
                self.send_header('Content-Type', 'application/json')
            self.end_headers()
            if body is not None:
                self.wfile.write(body)

        def _proxy(self):
            length = int(self.headers.get('Content-Length') or 0)
            data = self.rfile.read(length) if length else None
            req = urllib.request.Request(_CLIENT_SERVER + self.path, data=data,
                                         method=self.command,
                                         headers=app_key.headers(
                                             _CLIENT_SERVER, **{'Content-Type': 'application/json'}))
            try:
                with urllib.request.urlopen(req, timeout=10) as r:
                    self._done(r.status, r.read())
            except urllib.error.HTTPError as e:
                self._done(e.code, e.read())
            except Exception:
                self._done(502, b'{"error": "server unreachable"}')

        def do_GET(self):
            self._proxy()

        def do_POST(self):
            if self.path == '/api/panel/switch':
                if _panel_window and not _client_panel_hidden:
                    _panel_window.evaluate_js('npOpenSwitch()')
                self._done()
            elif self.path == '/api/panel/interrupted':
                if _panel_window and not _client_panel_hidden:
                    _panel_window.evaluate_js('npMarkInterrupted()')
                self._done()
            elif self.path == '/api/panel/privacy':
                global _privacy_on
                length = int(self.headers.get('Content-Length') or 0)
                body = json.loads(self.rfile.read(length).decode()) if length else {}
                _privacy_on = (not _privacy_on) if body.get('on') is None else bool(body['on'])
                _drive_privacy(_privacy_on)
                self._done()
            elif self.path == '/api/panel/hide':
                if _panel_window and not _client_panel_hidden:
                    _panel_window.hide()
                    threading.Timer(10, lambda: None if _panel_off() else _panel_show()).start()
                self._done()
            elif self.path == '/api/panel/clarify':
                _clarify_toggle()
                self._done()
            elif self.path == '/api/panel/gcal':
                _gcal_toggle()
                self._done()
            else:
                self._proxy()
                if self.path == '/api/inbox' and _main_window:
                    try:
                        _main_window.evaluate_js('refreshTodoNow()')
                    except Exception:
                        pass

    port = int(os.environ.get('PT_BRIDGE_PORT', '5000'))
    HTTPServer(('127.0.0.1', port), Bridge).serve_forever()


def _active_monitor_origin():
    if sys.platform != 'win32':
        return 0, 0
    return _work_area()[:2]


def _work_area():
    if sys.platform != 'win32':
        screens = webview.screens
        s = (screens() if callable(screens) else screens)[0]
        return s.x, s.y, s.x + s.width, s.y + s.height
    w = _monitor_rects(_cursor_monitor())[1]
    return w.left, w.top, w.right, w.bottom


def _cursor_monitor():
    user32 = ctypes.windll.user32
    pt = _POINT()
    user32.GetCursorPos(ctypes.byref(pt))
    return user32.MonitorFromPoint(pt, 2)


def _monitor_dpi(hmon):
    dpi_x, dpi_y = ctypes.c_uint(), ctypes.c_uint()
    ctypes.windll.shcore.GetDpiForMonitor(ctypes.c_void_p(hmon), 0,
                                          ctypes.byref(dpi_x), ctypes.byref(dpi_y))
    return dpi_x.value


def _monitor_rects(hmon):
    mi = _MONITORINFO()
    mi.cbSize = ctypes.sizeof(_MONITORINFO)
    ctypes.windll.user32.GetMonitorInfoW(ctypes.c_void_p(hmon), ctypes.byref(mi))
    return mi.rcMonitor, mi.rcWork


def _own_window(title):
    user32 = ctypes.windll.user32
    pid, hwnd = ctypes.c_ulong(), 0
    while True:
        hwnd = user32.FindWindowExW(None, ctypes.c_void_p(hwnd), None, title)
        if not hwnd:
            return None
        user32.GetWindowThreadProcessId(ctypes.c_void_p(hwnd), ctypes.byref(pid))
        if pid.value == os.getpid():
            return hwnd


def _panel_yield_to_app():
    user32 = ctypes.windll.user32
    HWND_TOPMOST = ctypes.c_void_p(-1)
    KEEP_PLACE = 0x0001 | 0x0002 | 0x0010 | 0x4000
    GWL_EXSTYLE, WS_EX_TOPMOST = -20, 0x8
    GW_HWNDNEXT = 2
    pid = ctypes.c_ulong()
    ours = os.getpid()
    while True:
        time.sleep(0.3)
        hwnd = _own_window('NOW')
        if not hwnd:
            continue
        fg = user32.GetForegroundWindow()
        user32.GetWindowThreadProcessId(fg, ctypes.byref(pid))
        if pid.value != ours or fg == _own_window('Clarify'):
            if not user32.GetWindowLongW(hwnd, GWL_EXSTYLE) & WS_EX_TOPMOST:
                user32.SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, KEEP_PLACE)
        elif fg != hwnd and user32.GetWindow(fg, GW_HWNDNEXT) != hwnd:
            user32.SetWindowPos(hwnd, ctypes.c_void_p(fg), 0, 0, 0, 0, KEEP_PLACE)


HS_BEGIN = '-- >>> stay hotkeys (managed — do not edit this block) >>>'
HS_END = '-- <<< stay hotkeys <<<'


def _ensure_hammerspoon_config():
    target = os.path.join(_REPO_DIR, 'inbox-hotkey', 'inbox.lua')
    if not os.path.exists(target):
        return False
    cfg_dir = os.path.expanduser(os.path.join('~', '.hammerspoon'))
    cfg = os.path.join(cfg_dir, 'init.lua')
    block = '%s\ndofile("%s")\n%s' % (HS_BEGIN, target, HS_END)
    try:
        existing = ''
        if os.path.exists(cfg):
            with open(cfg, encoding='utf-8') as f:
                existing = f.read()
        if block in existing:
            return False
        if HS_BEGIN in existing and HS_END in existing:
            head, rest = existing.split(HS_BEGIN, 1)
            updated = head + block + rest.split(HS_END, 1)[1]
        else:
            kept = [ln for ln in existing.splitlines()
                    if 'inbox.lua' not in ln
                    and 'STAY hotkeys' not in ln]
            while kept and not kept[-1].strip():
                kept.pop()
            updated = ('\n'.join(kept) + '\n\n' if kept else '') + block + '\n'
        os.makedirs(cfg_dir, exist_ok=True)
        with open(cfg, 'w', encoding='utf-8') as f:
            f.write(updated)
        print('Hammerspoon config pointed at', target)
        return True
    except OSError as e:
        print('Hammerspoon config not written:', e)
        return False


def _start_inbox_hotkeys():
    if sys.platform == 'darwin':
        if os.path.exists('/Applications/Hammerspoon.app'):
            if _ensure_hammerspoon_config():
                subprocess.run(['killall', 'Hammerspoon'],
                               capture_output=True)
            subprocess.Popen(['open', '-ga', 'Hammerspoon'])
        return
    if sys.platform != 'win32':
        return
    exe = config.get('autohotkey_path', '')
    if not exe:
        for p in (r'C:\Program Files\AutoHotkey\v2\AutoHotkey64.exe',
                  r'C:\Program Files\AutoHotkey\v2\AutoHotkey32.exe',
                  r'C:\Program Files\AutoHotkey\AutoHotkey.exe'):
            if os.path.exists(p):
                exe = p
                break
    script = os.path.join(_REPO_DIR, 'inbox-hotkey', 'inbox.ahk')
    if not exe or not os.path.exists(exe) or not os.path.exists(script):
        return
    subprocess.Popen([exe, script], cwd=os.path.dirname(script),
                     creationflags=subprocess.CREATE_NO_WINDOW)


class PanelApi:
    def set_height(self, height):
        global _panel_pending_height
        if _panel_off():
            _panel_pending_height = int(height)
            return
        self._window.resize(320, int(height))


def _serve_scans():
    import qr_scan_server
    inner, scans = app.wsgi_app, qr_scan_server.app.wsgi_app

    def door(environ, start_response):
        path = environ.get('PATH_INFO', '')
        scan = path.startswith('/scan/') or path in ('/t', '/health')
        return (scans if scan else inner)(environ, start_response)
    app.wsgi_app = door


def run():
    global _clarify_window, _coach, _gcal_window, _main_window, _notice_window, _panel_window

    if getattr(sys, 'frozen', False):
        try:
            ctypes.windll.user32.ShowWindow(ctypes.windll.kernel32.GetConsoleWindow(), 0)
        except Exception:
            pass


    if os.environ.get('PT_HEADLESS'):
        storage.init_db()
        port = int(os.environ.get('PT_PORT', '5000'))
        host = os.environ.get('PT_HOST', '0.0.0.0')
        print(f'Headless server mode — Flask on {host}:{port}, no windows.')
        threading.Thread(target=_plan_notice_loop, daemon=True).start()
        threading.Thread(target=_block_start_loop, daemon=True).start()
        _server_judge.start()
        _second_judge.start()
        if access.is_copy():
            _serve_scans()
        app.run(host=host, port=port, use_reloader=False)
        sys.exit(0)

    if webview is None:
        print('pywebview is not installed — set PT_HEADLESS=1 to run as a server.')
        sys.exit(1)

    if _CLIENT_SERVER:
        base = _CLIENT_SERVER
        launch_settings = _remote_settings(base)
        _client_panel_read(base, launch_settings)
        panel_hidden = _client_panel_hidden
        _start_inbox_hotkeys()
        threading.Thread(target=_client_bridge, daemon=True).start()
        print(f'Client mode — windows on {base}, hotkey bridge on 127.0.0.1:5000.')
    else:
        base = 'http://localhost:5000'
        storage.init_db()
        _start_inbox_hotkeys()
        try:
            _probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            _probe.connect(('8.8.8.8', 80))
            print(f'Phone URL: http://{_probe.getsockname()[0]}:5000')
            _probe.close()
        except Exception:
            pass
        t = threading.Thread(target=lambda: app.run(host='0.0.0.0', port=5000, use_reloader=False))
        t.daemon = True
        t.start()
        threading.Thread(target=_plan_notice_loop, daemon=True).start()
        threading.Thread(target=_block_start_loop, daemon=True).start()
        _server_judge.start()
        _second_judge.start()
        launch_settings = storage.get_settings()
        panel_hidden = _panel_toggled_off()

    _coach = coach.Coach(base, _REPO_DIR, _coach_emit)
    photo_judge.PhotoJudge(base, _photo_emit).start()
    claude_desk.DeskWorker(base).start()
    change_builder.ChangeBuilder(base, _REPO_DIR).start()
    main_api = WindowApi()
    main_window = webview.create_window(
        MAIN_TITLE,
        base + os.environ.get('QPA_FIRST_PAGE', ''),
        maximized=True,
        width=1100,
        height=700,
        js_api=main_api,
        background_color='#f6f7f9' if launch_settings.get('theme') == 'light' else '#0d0d0d',
    )
    main_api._window = main_window
    origin_x, origin_y = _active_monitor_origin()
    panel_api = PanelApi()
    panel_window = webview.create_window(
        'NOW',
        base + '/panel',
        width=320,
        height=84,
        frameless=True,
        on_top=True,
        easy_drag=False,
        x=origin_x + 16,
        y=origin_y + 16,
        js_api=panel_api,
        hidden=panel_hidden,
    )
    panel_api._window = panel_window
    _panel_window = panel_window
    _main_window = main_window
    clarify_api = ClarifyApi()
    _clarify_window = webview.create_window(
        'Clarify',
        None,
        width=CLARIFY_W,
        height=930,
        frameless=True,
        on_top=True,
        easy_drag=False,
        hidden=True,
        js_api=clarify_api,
    )
    clarify_api._window = _clarify_window
    _gcal_window = _gcal_create()
    if sys.platform == 'win32':
        notice_api = NoticeApi()
        _notice_window = webview.create_window(
            'Replan', None, width=NOTICE_W, height=160, frameless=True, on_top=True,
            easy_drag=False, hidden=True, js_api=notice_api)
        notice_api._window = _notice_window

    def _load_hidden_windows():
        global _hidden_loaded
        if _quitting:
            return
        _clarify_window.load_url(base + '/clarify')
        _gcal_load()
        if _notice_window:
            _notice_window.load_url(base + '/replan')
        _hidden_loaded = True

    hidden_timer = []

    def _main_loaded():
        if not hidden_timer:
            hidden_timer.append(threading.Timer(HIDDEN_WINDOWS_AFTER_S, _load_hidden_windows))
            hidden_timer[0].start()
        elif _hidden_loaded and _notice_window:
            _notice_window.evaluate_js("typeof ntInit === 'function' || location.replace('/replan')")

    main_window.events.loaded += _main_loaded

    def _close_panel(*args):
        global _quitting
        _quitting = True
        panel_window.destroy()
        _clarify_window.destroy()
        _gcal_window.destroy()
        if _notice_window:
            _notice_window.destroy()

    main_window.events.closed += _close_panel
    if sys.platform == 'win32':
        threading.Thread(target=_panel_yield_to_app, daemon=True).start()
    if os.environ.get('QPA_TEST_DEBUG_PORT'):
        webview.settings['REMOTE_DEBUGGING_PORT'] = int(os.environ['QPA_TEST_DEBUG_PORT'])
    webview.start(private_mode=False, storage_path=_webview_storage())
