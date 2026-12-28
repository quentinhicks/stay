import json
import sqlite3
from datetime import date as date_cls

import schedule

from .base import get_conn, _memo, _new_uid
from .items import get_active_items_all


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
    conn = get_conn()
    row = conn.execute('SELECT * FROM schedule_source WHERE uid = ?', (uid,)).fetchone()
    conn.close()
    return _row_to_source(row)


def schedule_resolver():
    ''
    def read():
        conn = get_conn()
        store = _all_sources(conn)
        conn.close()
        return store
    store = _memo(('schedule_sources',), read)
    return store.get, store


_SOURCE_HOLDERS = (
    ('tag', 'tag_time', 'source_uid'),
    ('gate', 'qr_node', 'source_uid'),
)


def _reach(store, holders_by_uid, uid):
    ''
    in_schedules = [s for s in store.values()
                    if s['sf:kind'] == 'schedule' and uid in (s['entries'] or [])]
    followed_by = [s for s in store.values()
                   if (s.get('sf:follows') or {}).get('source') == uid]
    holders = holders_by_uid.get(uid, [])
    return {
        'in_schedules': [{'uid': s['uid'], 'title': s['title']} for s in in_schedules],
        'followed_by': [{'uid': s['uid'], 'title': s['title']} for s in followed_by],
        'holders': holders,
        'total': len(in_schedules) + len(followed_by) + len(holders),
    }


def _holders_by_uid(conn):
    out = {}
    for label, table, column in _SOURCE_HOLDERS:
        try:
            rows = conn.execute(f'SELECT * FROM {table}').fetchall()
        except sqlite3.OperationalError:
            continue
        for r in rows:
            uid = r[column]
            if not uid:
                continue
            name = r['tag'] if 'tag' in r.keys() else (
                r['label'] if 'label' in r.keys() else r['name'] if 'name' in r.keys() else '')
            out.setdefault(uid, []).append({'kind': label, 'name': name})
    return out


def get_schedule_sources(date=None, include_unnamed=False):
    ''
    conn = get_conn()
    store = _all_sources(conn)
    holders = _holders_by_uid(conn)
    conn.close()
    resolve = store.get
    day = date_cls.fromisoformat(date) if date else None

    out = []
    for src in store.values():
        if not include_unnamed and not src['title']:
            continue
        row = {
            'uid': src['uid'],
            'kind': src['sf:kind'],
            'title': src['title'],
            'start': src['start'],
            'duration': src['duration'],
            'recurrenceRules': src['recurrenceRules'],
            'entries': src['entries'],
            'follows': src['sf:follows'],
            'ends': src['sf:ends'],
            'overrides': src['recurrenceOverrides'],
            'used_at': src['used_at'],
            'reach': _reach(store, holders, src['uid']),
        }
        try:
            row['label'] = schedule.describe(src, resolve)
            row['intervals'] = schedule.day_intervals(src, resolve, day) if day else []
        except schedule.Cycle:
            row['label'] = 'broken: this schedule refers to itself'
            row['intervals'] = []
        row['due'] = bool(row['intervals']) if day else None
        out.append(row)
    out.sort(key=lambda r: (r['kind'] != 'schedule', r['used_at'] or ''), reverse=False)
    out.sort(key=lambda r: r['used_at'] or '', reverse=True)
    out.sort(key=lambda r: r['kind'] != 'schedule')
    return out


def create_schedule_source(kind, **fields):
    if kind not in schedule.KINDS:
        raise ValueError('kind must be rule, schedule or derived')
    uid = _new_uid(kind)
    conn = get_conn()
    conn.execute(
        'INSERT INTO schedule_source (uid, kind, title, start, duration,'
        ' recurrence_rules, overrides, entries, follows, ends) '
        'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        (uid, kind, fields.get('title') or None, fields.get('start') or None,
         fields.get('duration') or None,
         _dump(fields.get('recurrenceRules')), _dump(fields.get('overrides')),
         _dump(fields.get('entries')), _dump(fields.get('follows')),
         _dump(fields.get('ends'))))
    conn.commit()
    conn.close()
    _check_acyclic_or_raise(uid)
    return get_schedule_source(uid)


_SOURCE_WRITABLE = {
    'title': 'title', 'start': 'start', 'duration': 'duration',
    'recurrenceRules': 'recurrence_rules', 'overrides': 'overrides',
    'entries': 'entries', 'follows': 'follows', 'ends': 'ends',
}
_SOURCE_JSON = {'recurrenceRules', 'overrides', 'entries', 'follows', 'ends'}


def update_schedule_source(uid, **fields):
    conn = get_conn()
    for key, column in _SOURCE_WRITABLE.items():
        if key not in fields:
            continue
        value = _dump(fields[key]) if key in _SOURCE_JSON else (fields[key] or None)
        conn.execute(f'UPDATE schedule_source SET {column} = ? WHERE uid = ?', (value, uid))
    if 'kind' in fields and fields['kind'] in schedule.KINDS:
        conn.execute('UPDATE schedule_source SET kind = ? WHERE uid = ?',
                     (fields['kind'], uid))
    conn.execute("UPDATE schedule_source SET used_at = datetime('now','localtime') WHERE uid = ?", (uid,))
    conn.commit()
    conn.close()
    _check_acyclic_or_raise(uid)
    return get_schedule_source(uid)


def touch_schedule_source(uid):
    ''
    conn = get_conn()
    conn.execute("UPDATE schedule_source SET used_at = datetime('now','localtime') WHERE uid = ?", (uid,))
    conn.commit()
    conn.close()


def _check_acyclic_or_raise(uid):
    resolve, store = schedule_resolver()
    src = store.get(uid)
    if src:
        schedule.check_acyclic(uid, src, resolve)


def _dump(value):
    if value is None:
        return None
    return json.dumps(value)


def delete_schedule_source(uid):
    ''
    conn = get_conn()
    row = conn.execute('SELECT * FROM schedule_source WHERE uid = ?', (uid,)).fetchone()
    if row is None:
        conn.close()
        return
    store = _all_sources(conn)
    holders = _holders_by_uid(conn)
    reach = _reach(store, holders, uid)

    copies = {}

    def private_copy():
        new_uid = _new_uid(row['kind'])
        conn.execute(
            'INSERT INTO schedule_source (uid, kind, title, start, duration,'
            ' recurrence_rules, overrides, entries, follows, ends)'
            ' SELECT ?, kind, NULL, start, duration, recurrence_rules, overrides,'
            ' entries, follows, ends FROM schedule_source WHERE uid = ?',
            (new_uid, uid))
        return new_uid

    for label, table, column in _SOURCE_HOLDERS:
        try:
            rows = conn.execute(
                f'SELECT rowid FROM {table} WHERE {column} = ?', (uid,)).fetchall()
        except sqlite3.OperationalError:
            continue
        for r in rows:
            copies[(table, r['rowid'])] = private_copy()
            conn.execute(f'UPDATE {table} SET {column} = ? WHERE rowid = ?',
                         (copies[(table, r['rowid'])], r['rowid']))

    for s in reach['in_schedules']:
        entries = [private_copy() if e == uid else e
                   for e in (store[s['uid']]['entries'] or [])]
        conn.execute('UPDATE schedule_source SET entries = ? WHERE uid = ?',
                     (json.dumps(entries), s['uid']))
    for s in reach['followed_by']:
        follows = dict(store[s['uid']]['sf:follows'] or {})
        follows['source'] = private_copy()
        conn.execute('UPDATE schedule_source SET follows = ? WHERE uid = ?',
                     (json.dumps(follows), s['uid']))

    conn.execute('DELETE FROM schedule_source WHERE uid = ?', (uid,))
    conn.commit()
    conn.close()


def get_tag_times():
    conn = get_conn()
    rows = conn.execute('SELECT tag, source_uid FROM tag_time').fetchall()
    conn.close()
    return [dict(r) for r in rows]


def set_tag_time(tag, source_uid):
    conn = get_conn()
    conn.execute('INSERT OR REPLACE INTO tag_time (tag, source_uid) VALUES (?, ?)',
                 (tag, source_uid))
    conn.commit()
    conn.close()
    touch_schedule_source(source_uid)


def delete_tag_time(tag):
    conn = get_conn()
    conn.execute('DELETE FROM tag_time WHERE tag = ?', (tag,))
    conn.commit()
    conn.close()


def get_tag_daily():
    conn = get_conn()
    rows = [r['tag'] for r in conn.execute('SELECT tag FROM tag_daily ORDER BY tag').fetchall()]
    conn.close()
    return rows


def tag_daily_live():
    asked = set(get_tag_daily())
    if not asked:
        return []
    on_board = set()
    for row in get_active_items_all():
        on_board.update((row.get('effective_tags') or '').split())
    return sorted(asked & on_board)


def set_tag_daily(tag, on):
    conn = get_conn()
    if on:
        conn.execute('INSERT OR IGNORE INTO tag_daily (tag) VALUES (?)', (tag,))
    else:
        conn.execute('DELETE FROM tag_daily WHERE tag = ?', (tag,))
        conn.execute('DELETE FROM tag_day WHERE tag = ?', (tag,))
    conn.commit()
    conn.close()


def get_tag_day(date):
    conn = get_conn()
    rows = conn.execute('SELECT tag, applies FROM tag_day WHERE date = ?', (date,)).fetchall()
    conn.close()
    return {r['tag']: bool(r['applies']) for r in rows}


def set_tag_day(tag, date, applies):
    conn = get_conn()
    if applies is None:
        conn.execute('DELETE FROM tag_day WHERE tag = ? AND date = ?', (tag, date))
    else:
        conn.execute('''INSERT INTO tag_day (tag, date, applies) VALUES (?,?,?)
                        ON CONFLICT(tag, date) DO UPDATE SET applies = excluded.applies''',
                     (tag, date, 1 if applies else 0))
    conn.commit()
    conn.close()
    return get_tag_day(date)


def get_tag_devices():
    conn = get_conn()
    rows = conn.execute('SELECT tag, device FROM tag_device').fetchall()
    conn.close()
    return [dict(r) for r in rows]


def set_tag_device(tag, device):
    conn = get_conn()
    conn.execute('INSERT OR REPLACE INTO tag_device (tag, device) VALUES (?, ?)',
                 (tag, device))
    conn.commit()
    conn.close()


def delete_tag_device(tag):
    conn = get_conn()
    conn.execute('DELETE FROM tag_device WHERE tag = ?', (tag,))
    conn.commit()
    conn.close()
