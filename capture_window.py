import ctypes
import os
import threading
import urllib.error
import uuid
from ctypes import wintypes

import app_key
import captures
import windows

TITLE = 'Capture'
W, H = 440, 104
RETRY_S = 120
KEPT = os.path.join(os.path.dirname(app_key.PATH), 'unsent')

PAGE = '''<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><style>
html{color-scheme:SCHEME}body{margin:0;height:100vh;box-sizing:border-box;padding:14px 16px;overflow:hidden;
background:GROUND;color:INK;font:15px/1.4 "Segoe UI",sans-serif;border:1px solid #7776;display:flex;
flex-direction:column;gap:8px}
input{font:inherit;padding:10px 12px;border-radius:8px;border:1px solid #7779;background:FIELD;color:inherit;outline:0}
input:focus{border-color:#4c8dff}p{margin:0;font-size:12.5px;opacity:.75}
</style></head><body><input id="text" aria-label="Capture" placeholder="Capture something" autocomplete="off" maxlength="5000">
<p id="say" role="status"></p><script>
const HINT = 'Enter saves it to sort later. Esc closes.';
const text = document.getElementById('text'), say = document.getElementById('say');
let busy = false;
function ask() { if (!busy) { text.value = ''; say.textContent = HINT; } text.focus(); }
document.addEventListener('keydown', async e => {
  if (e.key === 'Escape') { e.preventDefault(); window.pywebview.api.put_away(); return; }
  if (e.key !== 'Enter' || e.isComposing || busy) return;
  e.preventDefault();
  if (!text.value.trim()) { window.pywebview.api.put_away(); return; }
  busy = true; say.textContent = 'Saving…';
  const [ok, words] = await window.pywebview.api.add(text.value.trim());
  say.textContent = words; busy = false;
  if (!ok) return;
  text.value = '';
  setTimeout(() => { if (!text.value && !busy) window.pywebview.api.put_away(); }, words.length > 10 ? 2600 : 700);
});
</script></body></html>'''


def _send(text, key):
    captures.post(windows._CLIENT_SERVER, text, key)


def _send_kept():
    sent, _ = captures.send_kept(KEPT, _send)
    if sent:
        _heard()


def _heard():
    try:
        windows._main_window.evaluate_js("typeof refreshTodoNow === 'function' && refreshTodoNow()")
    except Exception:
        pass


class CaptureApi:
    _window = None
    _from = None

    def add(self, text):
        ''
        key = uuid.uuid4().hex
        try:
            _send(text, key)
        except Exception as e:
            try:
                captures.keep(KEPT, text, key)
            except OSError:
                return [False, 'It could not be saved. Copy it, then try again.']
            signed_out = isinstance(e, urllib.error.HTTPError) and e.code in (401, 403)
            return [True, 'Kept on this computer. Sign in to the app and it will be sent.' if signed_out
                    else 'No connection. It is kept here and will be sent later.']
        threading.Thread(target=lambda: (_send_kept(), _heard()), daemon=True).start()
        return [True, 'Saved.']

    def put_away(self):
        user32, hwnd = ctypes.windll.user32, windows._own_window(TITLE)
        mine = user32.GetForegroundWindow() == hwnd
        self._window.hide()
        if mine and self._from:
            user32.SetForegroundWindow(ctypes.c_void_p(self._from))

    def _show(self):
        user32, hwnd = ctypes.windll.user32, windows._own_window(TITLE)
        if not hwnd:
            return
        front = user32.GetForegroundWindow()
        if front != hwnd:
            self._from = front
            hmon = windows._cursor_monitor()
            work, scale = windows._monitor_rects(hmon)[1], windows._monitor_dpi(hmon) / 96
            w, h = int(W * scale), int(H * scale)
            x = (work.left + work.right - w) // 2
            y = work.top + (work.bottom - work.top - h) // 3
            user32.SetWindowPos(ctypes.c_void_p(hwnd), None, x, y, w, h, 0x0014)
            self._window.show()
        user32.SetForegroundWindow(ctypes.c_void_p(hwnd))
        self._window.evaluate_js('ask()')


def _clarify():
    if windows._clarify_toggle():
        ctypes.windll.user32.SetForegroundWindow(ctypes.c_void_p(windows._own_window('Clarify')))


def _listen(api):
    user32, message = ctypes.windll.user32, wintypes.MSG()
    keys = {'I': api._show, 'O': _clarify}
    for key in keys:
        if not user32.RegisterHotKey(None, ord(key), 0x0001 | 0x0002 | 0x4000, ord(key)):
            print('Ctrl+Alt+%s belongs to another program.' % key, flush=True)
    while user32.GetMessageW(ctypes.byref(message), None, 0, 0) > 0:
        if message.message == 0x0312:
            try:
                keys[chr(message.wParam)]()
            except Exception as e:
                print('hotkey:', e, flush=True)


def _retry():
    while True:
        try:
            _send_kept()
        except Exception as e:
            print('capture:', e, flush=True)
        threading.Event().wait(RETRY_S)


def make(light):
    ''
    page = PAGE
    for name, value in {'SCHEME': 'light' if light else 'dark', 'GROUND': '#f6f7f9' if light else '#171717',
                        'INK': '#1a1a1a' if light else '#e8e8e8', 'FIELD': '#fff' if light else '#0d0d0d'}.items():
        page = page.replace(name, value)
    api = CaptureApi()
    api._window = windows.webview.create_window(
        TITLE, html=page, width=W, height=H, frameless=True, on_top=True, easy_drag=False, hidden=True, js_api=api,
        background_color='#f6f7f9' if light else '#171717')
    started = []

    def _loaded():
        if not started:
            started.append(True)
            threading.Thread(target=_listen, args=(api,), daemon=True).start()
            threading.Thread(target=_retry, daemon=True).start()
    api._window.events.loaded += _loaded
    return api._window
