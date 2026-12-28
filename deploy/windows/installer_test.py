"""The real installer, on a real Windows. Run by .github/workflows/windows-app.yml:

    python deploy/windows/installer_test.py dist/STAYSetup.exe

It installs for one person without asking anything, starts the installed app,
pastes a setup link into its first window, chooses the password, and finds the
day on screen. Then: the computer's key was kept, the hotkey bridge answers with
it, a second start opens nothing, a restart asks nothing, Ctrl+Alt+I captures
from another program, also with no connection, Ctrl+Alt+O shows Clarify, a newer server brings newer
windows and one whose windows are broken does not, an update by installer keeps
the sign-in, and uninstalling leaves nothing behind.

It installs and removes a program, so it refuses to run outside CI.
"""
import ctypes
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request

from PIL import ImageGrab
from playwright.sync_api import sync_playwright

if not (os.environ.get('CI') and sys.platform == 'win32'):
    sys.exit('Run by CI on Windows only: it installs and uninstalls the app.')

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
SETUP = os.path.abspath(sys.argv[1])
LOCAL = os.environ['LOCALAPPDATA']
APP = os.path.join(LOCAL, 'Programs', 'STAYApp')
EXE = os.path.join(APP, 'STAY.exe')
KEPT = os.path.join(LOCAL, 'STAY')
OUT = os.path.abspath('installer-test')
DEBUG, PORT = 9333, 5099
PASSWORD = 'a long test password'
os.makedirs(OUT, exist_ok=True)
fails = []


def check(label, cond, got=''):
    print(('PASS  ' if cond else 'FAIL  ') + label + ('' if cond else '\n        got: %s' % (got,)), flush=True)
    if not cond:
        fails.append(label)
    return cond


def until(ask, seconds=60):
    end = time.time() + seconds
    while time.time() < end:
        try:
            got = ask()
            if got:
                return got
        except Exception:
            pass
        time.sleep(0.5)
    return None


def running():
    out = subprocess.run(['tasklist', '/FO', 'CSV', '/NH', '/FI', 'IMAGENAME eq STAY.exe'],
                         capture_output=True, text=True).stdout
    return out.count('STAY.exe')


def install(log):
    return subprocess.run([SETUP, '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART',
                           '/LOG=' + os.path.join(OUT, log)], timeout=300).returncode


def start(*args, minimized=False):
    # minimized: as a shortcut whose "Run" is set to "Minimized" starts it.
    how = subprocess.STARTUPINFO()
    if minimized:
        how.dwFlags, how.wShowWindow = subprocess.STARTF_USESHOWWINDOW, 7
    return subprocess.Popen([EXE, *args], startupinfo=how, env=dict(os.environ, QPA_TEST_DEBUG_PORT=str(DEBUG)),
                            stdout=open(os.path.join(OUT, 'app.log'), 'ab'), stderr=subprocess.STDOUT)


def close():
    # As a person does: the main window's own close button (WM_CLOSE).
    user = ctypes.windll.user32
    for title in ('STAY', 'STAY setup'):
        hwnd = user.FindWindowW(None, title)
        if hwnd:
            user.PostMessageW(hwnd, 0x0010, 0, 0)
    if until(lambda: running() == 0, 30):
        return True
    subprocess.run(['taskkill', '/F', '/T', '/IM', 'STAY.exe'], capture_output=True)
    until(lambda: running() == 0, 20)
    return False


def full():
    """Whether the app's window fills the screen."""
    user = ctypes.windll.user32
    hwnd = user.FindWindowW(None, 'STAY')
    return bool(hwnd and user.IsWindowVisible(hwnd) and user.IsZoomed(hwnd))


def day(p, name):
    """Whether this window shows the day, with a picture of what it shows if not."""
    if not p:
        return False
    try:
        p.wait_for_selector('#top-nav', state='attached', timeout=30000)
        return True
    except Exception:
        shot(p, name)
        print('        %s shows: %s' % (p.url, p.inner_text('body')[:200]))
        return False


def shot(p, name):
    try:
        p.screenshot(path=os.path.join(OUT, name + '.png'))
    except Exception as e:
        print('no picture of %s: %s' % (name, e))


# ── a copy for someone else, as new-copy.sh makes one ──
data = tempfile.mkdtemp()
base = 'http://127.0.0.1:%d' % PORT


def serve(root):
    it = subprocess.Popen([sys.executable, os.path.join(root, 'app.py')],
                          env=dict(os.environ, PT_HEADLESS='1', PT_COPY='1', PT_HOST='127.0.0.1',
                                   PT_PORT=str(PORT), PT_DATA_DIR=data),
                          stdout=open(os.path.join(OUT, 'server.log'), 'ab'), stderr=subprocess.STDOUT)
    until(lambda: urllib.request.urlopen(base + '/login', timeout=3).status == 200)
    return it


def release(line):
    """The code with one more line in its windows, as a later version has."""
    root = os.path.join(tempfile.mkdtemp(), 'code')
    shutil.copytree(ROOT, root, ignore=shutil.ignore_patterns(
        '.git', 'build-env', 'test-env', 'dist', 'build', 'installer-test', 'tests', '__pycache__'))
    with open(os.path.join(root, 'windows.py'), 'a', encoding='utf-8') as f:
        f.write('\n\n' + line + '\n')
    return root


# ── the capture key, pressed as a person does ──
def press(*keys, held=()):
    user = ctypes.windll.user32
    for k in held:
        user.keybd_event(k, 0, 0, 0)
    for k in keys:
        user.keybd_event(k, 0, 0, 0)
        user.keybd_event(k, 0, 2, 0)
        time.sleep(0.05)
    for k in reversed(held):
        user.keybd_event(k, 0, 2, 0)


def box(title='Capture'):
    user = ctypes.windll.user32
    hwnd = user.FindWindowW(None, title)
    return hwnd if hwnd and user.IsWindowVisible(hwnd) else None


def capture(word, picture):
    """Ctrl+Alt+I, the word, Enter. Whether the box came up, and went away again."""
    user = ctypes.windll.user32
    press(ord('I'), held=(0x11, 0x12))
    if not until(lambda: box() and user.GetForegroundWindow() == box(), 15):
        return 'it did not come to the front'
    time.sleep(1)
    press(*word.upper().encode())
    time.sleep(0.5)
    ImageGrab.grab().save(os.path.join(OUT, picture + '.png'))
    press(0x0D)
    time.sleep(1)
    ImageGrab.grab().save(os.path.join(OUT, picture + '-said.png'))
    return '' if until(lambda: not box(), 20) else 'it did not go away'


def inbox():
    return [i['content'] for i in json.loads(urllib.request.urlopen('http://127.0.0.1:5000/api/inbox', timeout=5).read())]


server = serve(ROOT)
link = base + subprocess.run([sys.executable, os.path.join(ROOT, 'access.py')], capture_output=True, text=True,
                             env=dict(os.environ, PT_DATA_DIR=data)).stdout.strip()

try:
    code = install('install.log')
    check('it installs without a question or an administrator', code == 0 and os.path.exists(EXE), code)
    check('nothing of anyone\'s is inside it', not any(
        n in ('config.json', 'tracker.db', 'credentials.json') for _, _, f in os.walk(APP) for n in f))

    with sync_playwright() as pw:
        def page(like, seconds=60):
            """The installed app's window whose address matches, over WebView2's debugging port."""
            def look():
                b = pw.chromium.connect_over_cdp('http://127.0.0.1:%d' % DEBUG, timeout=5000)
                got = [p for c in b.contexts for p in c.pages if re.search(like, p.url)]
                if got:
                    return got[0]
                b.close()
            return until(look, seconds)

        start()
        ask = page(r'^(?!devtools)', 90)
        if check('the first start asks for the link', ask and ask.wait_for_selector('#link', timeout=20000)):
            shot(ask, '1-first-start')
            ask.fill('#link', 'https://127.0.0.1:1/')
            ask.click('#go')
            ask.wait_for_function("/Nothing answered/.test(document.getElementById('say').textContent)", timeout=30000)
            check('a wrong link is said to be wrong, and asked again', ask.is_visible('#link'))
            ask.fill('#link', link)
            ask.click('#go')

        login = page(r'/login', 90)
        if check('the setup link opens the password page', bool(login), running()):
            login.wait_for_selector('input[name=again]', timeout=20000)
            shot(login, '2-password')
            login.fill('input[name=password]', PASSWORD)
            login.fill('input[name=again]', PASSWORD)
            login.click('button')
            login.wait_for_selector('#top-nav', state='attached', timeout=30000)
            # Its settings come after the page: how long after is up to the machine.
            own = until(lambda: login.evaluate('!!(state.settings || {}).own_copy'), 20)
            shot(login, '3-the-day')
            check('...and then the app', bool(own), login.evaluate('JSON.stringify(state.settings || null)')[:300])

        check('its window fills the screen', bool(until(full, 10)))

        keys = os.path.join(KEPT, 'keys.json')
        check('this computer\'s key was kept', bool(until(lambda: os.path.exists(keys), 20)))
        check('the hotkeys\' bridge answers with it', bool(until(lambda: json.loads(urllib.request.urlopen(
            'http://127.0.0.1:5000/api/settings', timeout=5).read())['login_on'] is True, 20)))

        n = running()
        start().wait(30)
        check('a second start opens nothing new', running() == n, (n, running()))
        check('...and the open window still fills the screen', full())
        user = ctypes.windll.user32
        user.ShowWindow(user.FindWindowW(None, 'STAY'), 6)      # SW_MINIMIZE
        until(lambda: not full(), 10)
        start().wait(30)
        check('...also when it was minimized', bool(until(full, 10)))
        user.ShowWindow(user.FindWindowW(None, 'STAY'), 6)
        said = capture('milk', '3-capture')
        check('Ctrl+Alt+I captures with the app minimized, and the box leaves', not said, said)
        check('...into the inbox', bool(until(lambda: 'milk' in inbox(), 15)), until(inbox, 5))
        # In the first session: its page was the sign-in's until a minute ago.
        strip = page(r'/clarify$', 30)
        if check('Clarify is ready after the first sign-in', strip and until(
                lambda: strip.evaluate("typeof openClarify === 'function'"), 30)):
            time.sleep(3)
            press(ord('O'), held=(0x11, 0x12))
            check('Ctrl+Alt+O shows it, in front', bool(until(
                lambda: box('Clarify') and user.GetForegroundWindow() == box('Clarify'), 15)))
            check('...with what was captured', bool(until(lambda: 'milk' in strip.inner_text('body') or any(
                'milk' in v for v in strip.eval_on_selector_all('input, textarea', 'l => l.map(e => e.value)')), 15)))
            time.sleep(1)
            ImageGrab.grab().save(os.path.join(OUT, '3-clarify.png'))
            press(ord('O'), held=(0x11, 0x12))
            check('...and puts it away', bool(until(lambda: not box('Clarify'), 15)))
        # A new browser profile writes its first cookies to disk after about half a
        # minute. Closed within seconds of the very first sign-in, it may ask for
        # the password once more; from then on it has always kept it.
        time.sleep(40)
        check('it closes by its own window', close())
        start()
        again = page(r'127\.0\.0\.1:%d/?$' % PORT, 90)
        check('the next start asks nothing: the day is there', day(again, '4-next-start'))
        close()
        start(minimized=True)
        page(r'127\.0\.0\.1:%d/?$' % PORT, 90)
        check('a shortcut set to run minimized opens it filling the screen too', bool(until(full, 20)))
        close()

        newer = release("if os.environ.get('PT_SERVER'):\n    open('newer.txt', 'w').close()")
        server.kill(), server.wait()
        server = serve(newer)
        mark = os.path.join(KEPT, 'data', 'newer.txt')
        start()
        after = page(r'127\.0\.0\.1:%d/?$' % PORT, 90)
        check('a newer server brings newer windows, with no installer', day(after, '5-newer') and os.path.exists(mark))
        state = lambda: json.load(open(os.path.join(KEPT, 'code', 'state.json')))
        check('...which count as good once they stood', bool(until(lambda: state()['good'] == state()['next'] != '', 30)), state())
        server.kill(), server.wait()
        said = capture('eggs', '5-no-connection')
        check('with no connection it captures too', not said, said)
        check('...and keeps it on this computer', len(os.listdir(os.path.join(KEPT, 'unsent'))) == 1)
        close()

        stood = state()['good']
        broken = release("if os.environ.get('PT_SERVER'):\n    raise RuntimeError('a broken version')")
        server = serve(broken)
        os.remove(mark)
        start()
        after = page(r'127\.0\.0\.1:%d/?$' % PORT, 90)
        check('windows that do not open are left for the last that did', day(after, '6-broken') and os.path.exists(mark))
        check('...and refused', state()['refused'] and state()['good'] == stood, state())
        check('what was kept has been sent', bool(until(lambda: 'eggs' in inbox(), 20)), until(inbox, 5))
        close()

        check('an update installs over it', install('update.log') == 0)
        start()
        after = page(r'127\.0\.0\.1:%d/?$' % PORT, 90)
        check('...and keeps the sign-in', day(after, '7-after-update'))
        close()

    subprocess.run([os.path.join(APP, 'unins000.exe'), '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART'], timeout=120)
    check('uninstalling removes the app', bool(until(lambda: not os.path.exists(EXE), 60)))
    check('...with this computer\'s address, sign-in and key', bool(until(lambda: not os.path.exists(KEPT), 30)),
          os.path.exists(KEPT) and os.listdir(KEPT))
finally:
    close()
    server.kill()
    shutil.rmtree(data, ignore_errors=True)

print('\n%d failed' % len(fails))
sys.exit(1 if fails else 0)
