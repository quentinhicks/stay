"""The app on a server of one's own, for real: installed, used, updated, broken,
put back, backed up and removed. Run as root on a machine to throw away:

    sudo STAY_TEST=1 python3 deploy/selfhost/install_test.py <new> [<before>]

<new> holds what a release does (stay, version.txt, stay-x.y.z.tar.gz), and
<before>, if it holds one, the release servers have now: then this is also the
very update they are about to make. Tailscale is stood in for, because it needs an
account. Nothing else is.
"""
import hashlib
import json
import os
import pty
import re
import shutil
import sqlite3
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

if os.geteuid() or not os.environ.get('STAY_TEST'):
    sys.exit('This installs and removes the app. Run it as root on a machine to throw away.')

NEW = os.path.abspath(sys.argv[1])
BEFORE = os.path.abspath(sys.argv[2]) if len(sys.argv) > 2 else ''
SITE, LOG = '/tmp/stay-site', '/tmp/tailscale-calls'
VAR, OPT, DATA = '/var/lib/stay', '/opt/stay', '/var/lib/stay/data'
HOST = 'box.example.ts.net'
PASSWORD = 'a long test password'
fails = []


def check(label, cond, got=''):
    print(('PASS  ' if cond else 'FAIL  ') + label + ('' if cond else '\n        got: %s' % (got,)), flush=True)
    if not cond:
        fails.append(label)
    return cond


def run(*args, **k):
    r = subprocess.run(args, capture_output=True, text=True, timeout=900, **k)
    return r.returncode, r.stdout + r.stderr


def typed(args, answer):
    """A command that asks: `answer` is typed at it, as at a keyboard."""
    out = b''
    pid, fd = pty.fork()
    if not pid:
        os.execvp(args[0], args)
    try:
        while True:
            got = os.read(fd, 4096)
            if not got:
                break
            out += got
            if b'Type yes: ' in got:
                os.write(fd, answer.encode() + b'\n')
    except OSError:
        pass
    return os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]), out.decode(errors='replace')


def offer(version, tarball, digest=''):
    """Make this the newest release."""
    digest = digest or hashlib.sha256(open(tarball, 'rb').read()).hexdigest()
    there = '%s/releases/download/v%s' % (SITE, version)
    os.makedirs(there, exist_ok=True)
    os.makedirs(SITE + '/releases/latest/download', exist_ok=True)
    shutil.copy(tarball, '%s/stay-%s.tar.gz' % (there, version))
    with open(SITE + '/releases/latest/download/version.txt', 'w') as f:
        f.write('%s %s\n' % (version, digest))


def made_from(tarball, version, edit=None):
    """The same version under another number, with something changed in it."""
    top = '/tmp/make-' + version
    shutil.rmtree(top, ignore_errors=True)
    os.makedirs(top)
    subprocess.run(['tar', '-xzf', tarball, '-C', top], check=True)
    old = os.path.join(top, os.listdir(top)[0])
    new = os.path.join(top, 'stay-' + version)
    os.rename(old, new)
    with open(os.path.join(new, 'VERSION'), 'w') as f:
        f.write(version + '\n')
    if edit:
        edit(new)
    out = '/tmp/stay-%s.tar.gz' % version
    subprocess.run(['tar', '-czf', out, '-C', top, 'stay-' + version], check=True)
    return out


class Visitor:
    """Someone with a browser, coming in at the published address."""
    cookie = ''

    def ask(self, path, body=None, form=None):
        data = json.dumps(body).encode() if body is not None else urllib.parse.urlencode(form).encode() if form else None
        req = urllib.request.Request('http://127.0.0.1:5100' + path, data, {'Host': HOST, 'X-Forwarded-Proto': 'https'})
        if body is not None:
            req.add_header('Content-Type', 'application/json')
        if self.cookie:
            req.add_header('Cookie', self.cookie)
        opener = urllib.request.build_opener(Still)
        try:
            r = opener.open(req, timeout=20)
        except urllib.error.HTTPError as e:
            r = e
        got = r.headers.get('Set-Cookie')
        if got:
            self.cookie = got.split(';')[0]
        return r.status, r.read().decode('utf-8', 'replace')


class Still(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a):
        return None


def version_running(who):
    return json.loads(who.ask('/api/settings')[1]).get('version')


def captured(who):
    return [i['content'] for i in json.loads(who.ask('/api/inbox')[1])]


def bump(v, by=1):
    a, b, c = map(int, v.split('.'))
    return '%d.%d.%d' % (a, b, c + by)


def stay(*args):
    return run('stay', *args)


# ── the stand-in for Tailscale, and the releases ──
with open('/usr/local/bin/tailscale', 'w') as f:
    f.write('''#!/bin/sh
echo "$*" >> %s
case "$1 $2" in
  "status --json") echo '{"Self": {"DNSName": "%s.", "KeyExpiry": "2099-01-01T00:00:00Z"}}' ;;
  "serve status") echo '{}' ;;
esac
''' % (LOG, HOST))
os.chmod('/usr/local/bin/tailscale', 0o755)
shutil.rmtree(SITE, ignore_errors=True)


def release(folder):
    v, digest = open(folder + '/version.txt').read().split()
    return v, '%s/stay-%s.tar.gz' % (folder, v), digest


version, tarball, digest = release(NEW)
earlier = BEFORE and os.path.exists(BEFORE + '/version.txt')
if earlier:
    first, first_tarball, first_digest = release(BEFORE)
else:
    first, first_tarball, first_digest = version, tarball, digest
offer(first, first_tarball, first_digest)
me, stranger = Visitor(), Visitor()
env = dict(os.environ, STAY_WAIT='45')
os.environ.update(STAY_WAIT='45')

try:
    # ── 1. installed ──
    script = open(NEW + '/stay').read()
    code, said = run('bash', '-s', 'install', input=script[:len(script) * 2 // 3], env=env)
    check('a download cut short does nothing', not os.path.exists(OPT), said)
    own = re.search(r'^FROM="(.*)"$', script, re.M)[1]
    check('it gets the app from one public place', re.fullmatch(r'https://github\.com/[\w.-]+/[\w.-]+', own), own)
    script = script.replace(own, 'file://' + SITE)
    began = time.time()
    code, said = run('bash', '-s', 'install', input=script, env=env)
    print(said)
    if not check('it installs with one command (%d s)' % (time.time() - began), code == 0, code):
        print(run('journalctl', '-u', 'stay', '-n', '60', '--no-pager')[1])
        sys.exit(1)
    link = re.search(r'https://%s(/login\?code=\S+)' % re.escape(HOST), said)
    check('it prints the link for choosing a password', link, said)
    check('it was published at the server\'s name', 'funnel --bg --https=443 http://127.0.0.1:5100' in open(LOG).read())

    # ── 2. closed to everyone else ──
    listening = run('ss', '-ltnH')[1]
    mine = [x.split()[3] for x in listening.splitlines() if x.split()[3].endswith(':5100')]
    check('it listens on this machine only', mine == ['127.0.0.1:5100'], mine)
    check('nobody gets in before a password is chosen', stranger.ask('/api/settings')[0] == 401
          and stranger.ask('/login', form={'password': PASSWORD, 'again': PASSWORD, 'code': 'guess'})[0] == 403)
    check('the link lets its owner choose one', me.ask('/login', form={
        'password': PASSWORD, 'again': PASSWORD, 'code': link[1].split('=')[1]})[0] in (302, 303))
    check('...once', stranger.ask('/login', form={'password': 'another password', 'again': 'another password',
                                                  'code': link[1].split('=')[1]})[0] == 403)
    check('...and the app is theirs', version_running(me) == first, me.ask('/api/settings'))
    check('a stranger still gets nothing', [stranger.ask(p)[0] for p in ('/', '/api/settings', '/api/inbox')] == [401] * 3)
    settings = json.loads(me.ask('/api/settings')[1])
    check('it knows it runs by itself', settings['self_hosted'] is True and settings['own_copy'] is True)
    pid = run('systemctl', 'show', '-p', 'MainPID', '--value', 'stay')[1].strip()
    check('it runs as an account of its own', run('ps', '-o', 'user=', '-p', pid)[1].strip() == 'stay')
    reach = lambda path, how: run('nsenter', '-t', pid, '-m', 'runuser', '-u', 'stay', '--', 'test', how, path)[0] == 0   # noqa
    check('it cannot change its own code, or read the keys of the backups', not reach(OPT + '/current/app.py', '-w')
          and reach(OPT + '/current/app.py', '-r') and not reach(VAR + '/private', '-r'))
    check('what is theirs is closed to other accounts', os.stat(DATA).st_mode & 0o77 == 0
          and os.stat(DATA + '/config.json').st_mode & 0o77 == 0)
    check('the app says when it was published where', json.load(open(DATA + '/config.json'))['app_url'] == 'https://' + HOST)
    me.ask('/api/inbox', {'content': 'before the update'})

    # ── 3. updated ──
    if earlier:
        offer(version, tarball, digest)
        code, said = stay('update')
        check('servers that have %s take %s' % (first, version), code == 0 and version_running(me) == version, said)
        check('...and keep what was written, and the sign-in', 'before the update' in captured(me), captured(me))
    code, said = stay('update')
    check('there is nothing to do when it is the newest', code == 0 and 'is the newest' in said, said)
    v2 = bump(version)
    t2 = made_from(tarball, v2)
    offer(v2, t2, '0' * 64)
    code, said = stay('update')
    check('a download that is not what was released is not installed', code and 'Still on ' + version in said
          and version_running(me) == version, said)
    offer(v2, t2)
    code, said = stay('update')
    check('the next version installs', code == 0 and version_running(me) == v2, said)
    check('...with what was written', 'before the update' in captured(me), captured(me))
    check('...and a copy of the data from before it', os.path.exists('%s/before/%s/tracker.db' % (VAR, v2)))

    # ── 4. a version that breaks ──
    def breaks(folder):
        with open(folder + '/app.py', 'w') as f:
            f.write('''import os, signal, sqlite3
c = sqlite3.connect('tracker.db')
c.execute("CREATE TABLE filler AS WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 60000) SELECT i, hex(randomblob(40)) AS t FROM n")
c.commit()
c.execute("DELETE FROM inbox_item")
c.commit()
c.execute("UPDATE filler SET t = t || 'x'")
os.kill(os.getpid(), signal.SIGKILL)
''')
    me.ask('/api/inbox', {'content': 'a minute ago'})
    v3 = bump(version, 2)
    offer(v3, made_from(tarball, v3, breaks))
    os.environ['STAY_WAIT'] = '12'
    code, said = stay('update')
    os.environ['STAY_WAIT'] = '45'
    check('one that does not start is taken back', code and v2 + ' is running again' in said and version_running(me) == v2, said)
    check('...with everything written up to then', {'before the update', 'a minute ago'} <= set(captured(me)), captured(me))
    db = sqlite3.connect('file:%s/tracker.db?mode=ro' % DATA, uri=True)
    check('...and a whole database', db.execute('PRAGMA integrity_check').fetchone()[0] == 'ok'
          and not db.execute("SELECT 1 FROM sqlite_master WHERE name = 'filler'").fetchone())
    db.close()
    code, said = stay('update')
    check('...and is not tried again', code == 0 and 'did not start here' in said, said)
    offer('0.0.1', t2)
    code, said = stay('update')
    check('an older one is never installed', code == 0 and version_running(me) == v2, said)

    # The power goes just after the switch, before anyone looked whether it works.
    v4 = bump(version, 3)
    offer(v4, made_from(tarball, v4))
    code, said = stay('update')
    check('a good one after a bad one installs', code == 0 and version_running(me) == v4, said)
    with open(VAR + '/pending', 'w') as f:
        f.write(v4 + '\n')
    run('systemctl', 'stop', 'stay', 'stay-judge.timer')
    run('systemctl', 'start', 'stay')
    code, said = stay('update')
    check('an update the power cut short is finished', code == 0 and not os.path.exists(VAR + '/pending')
          and run('systemctl', 'is-active', 'stay-judge.timer')[1].strip() == 'active', said)

    # ── 5. going back by hand ──
    me.ask('/api/inbox', {'content': 'written after'})
    code, said = typed(['stay', 'back'], 'no')
    check('going back asks first', code and version_running(me) == v4, said)
    code, said = typed(['stay', 'back'], 'yes')
    check('it goes back to the version before, with its data', code == 0 and version_running(me) == v2
          and 'written after' not in captured(me) and 'a minute ago' in captured(me), said)
    check('...and keeps what was written since', any(
        'written after' in str(r) for r in sqlite3.connect('%s/before/since-%s/tracker.db' % (VAR, v4)).execute(
            'SELECT content FROM inbox_item')))

    # ── 6. backups ──
    os.makedirs(DATA + '/doc-images', exist_ok=True)
    with open(DATA + '/doc-images/kept.png', 'w') as f:
        f.write('a picture')
    shutil.chown(DATA + '/doc-images', 'stay', 'stay')
    shutil.chown(DATA + '/doc-images/kept.png', 'stay', 'stay')
    code, said = stay('backup', '/tmp/all.tar.gz')
    check('everything fits in one private file', code == 0 and os.stat('/tmp/all.tar.gz').st_mode & 0o77 == 0, said)
    with open(VAR + '/private/restic-password', 'w') as f:
        f.write('words\n')
    with open(VAR + '/private/backup.env', 'w') as f:
        f.write("RESTIC_REPOSITORY='/tmp/bucket'\nRESTIC_PASSWORD_FILE='%s/private/restic-password'\n" % VAR)
    run('restic', '-r', '/tmp/bucket', '--password-file', VAR + '/private/restic-password', 'init')
    code, said = stay('backups', 'start')
    check('an encrypted backup elsewhere works', code == 0, said + run('journalctl', '-u', 'stay-backup', '--no-pager')[1])
    check('...and the app is told, and content', json.loads(me.ask('/api/settings')[1])['backup_trouble'] == [])
    for how, args in (('that file', ['stay', 'restore', '/tmp/all.tar.gz']), ('the bucket', ['stay', 'backups', 'restore'])):
        me.ask('/api/inbox', {'content': 'not in it'})
        os.remove(DATA + '/doc-images/kept.png')
        code, said = typed(args, 'yes')
        check('it all comes back from ' + how, code == 0 and 'a minute ago' in captured(me) and 'not in it' not in captured(me)
              and os.path.exists(DATA + '/doc-images/kept.png'), said)
    with open('/tmp/not-one.tar.gz', 'w') as f:
        f.write('nonsense')
    code, said = typed(['stay', 'restore', '/tmp/not-one.tar.gz'], 'yes')
    check('a file that is no backup changes nothing', code and version_running(me) == v2, said)

    # ── 7. the rest ──
    code, said = stay('status')
    print(said)
    check('its state is said in one place', code == 0 and 'Running    yes' in said and 'https://' + HOST in said
          and 'key expiry' in said, said)
    code, said = stay('password')
    check('a forgotten password is chosen again', '/login?code=' in said and me.ask('/api/settings')[0] == 401, said)
    run('systemctl', 'start', 'stay-judge.service')
    check('the judge runs', run('systemctl', 'show', '-p', 'Result', '--value', 'stay-judge')[1].strip() == 'success',
          run('journalctl', '-u', 'stay-judge', '-n', '20', '--no-pager')[1])
    check('new versions are looked for at night', run('systemctl', 'is-enabled', 'stay-update.timer')[1].strip() == 'enabled')
    code, said = typed(['stay', 'uninstall'], 'yes')
    check('it leaves nothing behind but the data', code == 0 and not os.path.exists(OPT) and not os.path.exists('/etc/stay.conf')
          and not [u for u in os.listdir('/etc/systemd/system') if u.startswith('stay')]
          and os.path.exists(DATA + '/tracker.db'), said)
finally:
    if fails:
        print(run('journalctl', '-u', 'stay*', '-n', '80', '--no-pager')[1])

print('\n%d failed' % len(fails))
sys.exit(1 if fails else 0)
