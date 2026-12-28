import json
import os
import time

import access
import changes

OWN = os.path.join('~', '.config', 'qpa', 'last-backup.json')
COPIES_DIR = '/var/lib/qpa-release/backups'
LATE_S = 24 * 3600


def _read(path):
    try:
        with open(path, encoding='utf-8') as f:
            got = json.load(f)
        return {'ok': got['result'] == 'ok', 'epoch': float(got['epoch']), 'note': str(got.get('note') or '')}
    except (OSError, ValueError, KeyError, TypeError):
        return None


def _wrong(who, got, now):
    if got is None:
        return '%s: no offsite backup has been recorded. Run deploy/new-copy.sh again on the server.' % who
    if not got['ok']:
        return '%s: the last offsite backup failed (%s).' % (who, got['note'])
    late = now - got['epoch']
    if late > LATE_S:
        return '%s: the last offsite backup was %d hours ago.' % (who, late // 3600)
    return None


def trouble(now=None):
    ''
    now = time.time() if now is None else now
    if access.self_hosted():
        path = os.environ.get('QPA_BACKUP_STATUS')
        return [w for w in [_wrong('Your app', _read(path), now)] if w] if path and os.path.exists(path) else []
    if access.is_copy():
        return []
    own = os.path.expanduser(os.environ.get('QPA_BACKUP_STATUS') or OWN)
    found = []
    if os.path.exists(own):
        found.append(_wrong('Your app', _read(own), now))
    folder = os.environ.get('QPA_COPY_BACKUPS') or COPIES_DIR
    for c in changes.copies():
        found.append(_wrong(c['name'], _read(os.path.join(folder, c['name'] + '.json')), now))
    return [f for f in found if f]
