import functools
import glob
import hashlib
import io
import json
import os
import re
import shutil
import tempfile
import urllib.error
import urllib.request
import zipfile

FOLDERS = ('', 'routes', 'storage')
NAME = re.compile(r'^(?:(?:routes|storage)/)?\w+\.py$')
LARGEST = 30_000_000
TRIES = 2


def _version(files):
    h = hashlib.sha256()
    for name in sorted(files):
        h.update(b'%s\0%d\0' % (name.encode(), len(files[name])))
        h.update(files[name])
    return h.hexdigest()[:20]


@functools.lru_cache(maxsize=1)
def pack(root):
    ''
    files = {}
    for folder in FOLDERS:
        for path in glob.glob(os.path.join(glob.escape(root), folder, '*.py')):
            with open(path, 'rb') as f:
                files['/'.join(filter(None, (folder, os.path.basename(path))))] = f.read()
    out = io.BytesIO()
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
        for name in sorted(files):
            z.writestr(name, files[name])
    return _version(files), out.getvalue()


def _folder(home, version=''):
    return os.path.join(home, 'code', version)


def _state(home):
    try:
        with open(_folder(home, 'state.json'), encoding='utf-8') as f:
            got = json.load(f)
    except (OSError, ValueError):
        got = {}
    got = got if isinstance(got, dict) else {}
    return {'next': got.get('next') or '', 'good': got.get('good') or '',
            'refused': list(got.get('refused') or [])[-20:], 'tries': int(got.get('tries') or 0)}


def _save(home, state):
    os.makedirs(_folder(home), exist_ok=True)
    path = _folder(home, 'state.json')
    with open(path + '.part', 'w', encoding='utf-8') as f:
        json.dump(state, f)
    os.replace(path + '.part', path)


def _here(home, version):
    return bool(version) and os.path.isfile(os.path.join(_folder(home, version), 'app.py'))


def fetch(server, home, headers):
    ''
    state = _state(home)
    have = [v for v in {state['next'], state['good']} if _here(home, v)] + state['refused']
    req = urllib.request.Request(server + '/api/window-code', headers=dict(
        headers, **({'If-None-Match': ', '.join('"%s"' % v for v in have)} if have else {})))
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            version, body = (r.headers.get('ETag') or '').strip('"'), r.read(LARGEST + 1)
    except urllib.error.HTTPError as e:
        version = (e.headers.get('ETag') or '').strip('"') if e.code == 304 else ''
        if version in have and version not in state['refused'] and version != state['next']:
            _save(home, dict(state, next=version, tries=0))
            return True
        return False
    if len(body) > LARGEST:
        return False
    with zipfile.ZipFile(io.BytesIO(body)) as z:
        if sum(i.file_size for i in z.infolist()) > LARGEST or not all(NAME.match(n) for n in z.namelist()):
            return False
        files = {n: z.read(n) for n in z.namelist()}
    if 'app.py' not in files or _version(files) != version:
        return False
    os.makedirs(_folder(home), exist_ok=True)
    part = tempfile.mkdtemp(prefix='part-', dir=_folder(home))
    try:
        for name, text in files.items():
            path = os.path.join(part, *name.split('/'))
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, 'wb') as f:
                f.write(text)
        shutil.rmtree(_folder(home, version), ignore_errors=True)
        os.rename(part, _folder(home, version))
    finally:
        shutil.rmtree(part, ignore_errors=True)
    _save(home, dict(_state(home), next=version, tries=0))
    return True


def choose(home):
    ''
    state = _state(home)
    version = state['next']
    if version and version != state['good'] and state['tries'] >= TRIES:
        refuse(home, version)
        state = _state(home)
        version = state['next']
    if not _here(home, version) or version in state['refused']:
        version = state['good']
    if not _here(home, version) or version in state['refused']:
        return '', ''
    if version != state['good']:
        _save(home, dict(state, tries=state['tries'] + 1))
    return version, _folder(home, version)


def good(home, version):
    ''
    state = _state(home)
    if state['good'] == version:
        return
    _save(home, dict(state, good=version, tries=0))
    keep = {version, state['next']}
    for name in os.listdir(_folder(home)):
        if name not in keep and os.path.isdir(_folder(home, name)):
            shutil.rmtree(_folder(home, name), ignore_errors=True)


def refuse(home, version):
    state = _state(home)
    back = state['good'] if state['good'] != version else ''
    _save(home, {'next': back, 'good': back, 'tries': 0, 'refused': state['refused'] + [version]})
    shutil.rmtree(_folder(home, version), ignore_errors=True)
