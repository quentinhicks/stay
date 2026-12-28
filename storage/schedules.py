import json

import schedule

from .base import db, write, _memo, _new_uid


_SOURCE_COLS = ('uid', 'kind', 'title', 'start', 'duration', 'recurrence_rules',
                'overrides', 'entries', 'follows', 'ends', 'used_at', 'created_at')


def _row_to_source(row):
    ''
    if row is None:
        return None
    r = dict(row)
    src = {
        '@type': 'Group' if r['kind'] == 'schedule' else 'Event',
        'uid': r['uid'],
        'sf:kind': r['kind'],
        'title': r['title'],
        'start': r['start'],
        'timeZone': None,
        'duration': r['duration'],
        'recurrenceRules': json.loads(r['recurrence_rules'] or 'null') or [],
        'recurrenceOverrides': json.loads(r['overrides'] or 'null') or {},
        'entries': json.loads(r['entries'] or 'null') or [],
        'sf:follows': json.loads(r['follows'] or 'null'),
        'sf:ends': json.loads(r['ends'] or 'null'),
        'used_at': r['used_at'],
    }
    return src


def _all_sources(conn):
    rows = conn.execute('SELECT * FROM schedule_source').fetchall()
    return {r['uid']: _row_to_source(r) for r in rows}


def get_schedule_source(uid):
    with db() as conn:
        row = conn.execute('SELECT * FROM schedule_source WHERE uid = ?', (uid,)).fetchone()
    return _row_to_source(row)


def schedule_resolver():
    ''
    def ask():
        with db() as conn:
            return _all_sources(conn)
    store = _memo(('schedule_sources',), ask)
    return store.get, store


def create_schedule_source(kind, **fields):
    if kind not in schedule.KINDS:
        raise ValueError('kind must be rule, schedule or derived')
    uid = _new_uid(kind)
    write(
        'INSERT INTO schedule_source (uid, kind, title, start, duration,'
        ' recurrence_rules, overrides, entries, follows, ends) '
        'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        (uid, kind, fields.get('title') or None, fields.get('start') or None,
         fields.get('duration') or None,
         _dump(fields.get('recurrenceRules')), _dump(fields.get('overrides')),
         _dump(fields.get('entries')), _dump(fields.get('follows')),
         _dump(fields.get('ends'))))
    _check_acyclic_or_raise(uid)
    return get_schedule_source(uid)


_SOURCE_WRITABLE = {
    'title': 'title', 'start': 'start', 'duration': 'duration',
    'recurrenceRules': 'recurrence_rules', 'overrides': 'overrides',
    'entries': 'entries', 'follows': 'follows', 'ends': 'ends',
}
_SOURCE_JSON = {'recurrenceRules', 'overrides', 'entries', 'follows', 'ends'}


def _check_acyclic_or_raise(uid):
    resolve, store = schedule_resolver()
    src = store.get(uid)
    if src:
        schedule.check_acyclic(uid, src, resolve)


def _dump(value):
    if value is None:
        return None
    return json.dumps(value)
