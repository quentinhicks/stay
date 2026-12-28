import json
import os

PATH = os.environ.get('QPA_KEY_FILE') or os.path.join(os.path.expanduser('~'), '.qpa-keys.json')


def _all(path=None):
    try:
        with open(path or PATH, encoding='utf-8') as f:
            got = json.load(f)
        return got if isinstance(got, dict) else {}
    except (OSError, ValueError):
        return {}


def get(server):
    return os.environ.get('QPA_KEY') or _all().get((server or '').rstrip('/')) or ''


def stored(server, path):
    return _all(path).get(server) or ''


def keep(server, key):
    keys = dict(_all(), **{server.rstrip('/'): key})
    part = PATH + '.part'
    fd = os.open(part, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, 'w', encoding='utf-8') as f:
        json.dump(keys, f, indent=1)
    os.replace(part, PATH)


def headers(server, **more):
    key = get(server)
    return dict(more, **({'Authorization': 'Bearer ' + key} if key else {}))
