from datetime import date as date_cls, datetime, timedelta

import birthdays
import day_plan

from .base import db, get_conn, read, write, insert, update, _UNSET
from .day_plans import _plan_segments


GCAL_DAYS_BACK = 30


def get_gcal_events():
    today = date_cls.today()
    window_start = (today - timedelta(days=GCAL_DAYS_BACK)).isoformat()
    window_end = (today + timedelta(days=90)).isoformat()
    with db() as conn:
        rows = conn.execute(
            '''SELECT e.uid, e.summary,
                      COALESCE(m.new_start, e.start) AS start,
                      COALESCE(m.new_end, e.end)     AS end,
                      e.start AS orig_start,
                      CASE WHEN m.uid IS NULL THEN 0 ELSE 1 END AS moved,
                      e.allday, c.color, e.location, e.description, e.source_id
               FROM gcal_event e
               JOIN calendar_source c ON e.source_id = c.id
               LEFT JOIN gcal_move m ON m.uid = e.uid AND m.start = e.start
               WHERE c.active = 1 AND e.start >= ? AND e.start <= ?
               ORDER BY start''',
            (window_start, window_end)
        ).fetchall()
        events = _with_birthdays(conn, [dict(r) for r in rows], today)
        _mark_plan_covered(conn, events)
    return events


BIRTHDAY_DAYS_AHEAD = 366


def _with_birthdays(conn, events, today):
    marks = ','.join('?' * len(birthdays.LIST_NAMES))
    lines = conn.execute(
        f'''SELECT i.id, i.content, l.name AS list_name
            FROM inbox_item i JOIN ref_list l ON l.id = COALESCE(i.list_id, i.from_list)
            WHERE l.kind = 'list' AND LOWER(TRIM(l.name)) IN ({marks})
            ORDER BY i.id''', birthdays.LIST_NAMES).fetchall()
    people = [(r, p) for r in lines for p in [birthdays.parse_line(r['content'])] if p]
    if not people:
        return events
    listed = {birthdays.name_key(p[0]) for _, p in people}
    events = [e for e in events
              if not (e['allday'] and birthdays.event_name_key(e['summary']) in listed)]
    src = conn.execute(
        '''SELECT id, color FROM calendar_source
           WHERE active = 1 AND LOWER(name) LIKE '%birthday%' ORDER BY id''').fetchone()
    first = today - timedelta(days=GCAL_DAYS_BACK)
    last = today + timedelta(days=BIRTHDAY_DAYS_AHEAD)
    for r, (name, month, day, year) in people:
        for d in birthdays.occurrences(month, day, first, last):
            start = f'{d.isoformat()}T00:00:00'
            events.append({
                'uid': f"birthday:{r['id']}", 'summary': birthdays.title(name, year, d),
                'start': start, 'end': f'{(d + timedelta(days=1)).isoformat()}T00:00:00',
                'orig_start': start, 'moved': 0, 'allday': 1,
                'color': src['color'] if src else None,
                'location': None, 'description': f"From your {r['list_name'].strip()} list.",
                'source_id': src['id'] if src else None})
    events.sort(key=lambda e: e['start'])
    return events


def _local_span(start_iso, end_iso):
    try:
        s = datetime.fromisoformat(start_iso.replace('Z', '+00:00'))
        t = datetime.fromisoformat(end_iso.replace('Z', '+00:00'))
    except (ValueError, AttributeError):
        return None
    if s.tzinfo is not None:
        s, t = s.astimezone(), t.astimezone()
    return (s.date().isoformat(), s.hour * 60 + s.minute,
            t.hour * 60 + t.minute + 1440 * (t.date() - s.date()).days)


def _mark_plan_covered(conn, events):
    planned = {r['date'] for r in conn.execute('SELECT date FROM day_plan WHERE replaces = 1')}
    places = {(r['date'], f['start'], f['end'])
              for r in conn.execute("SELECT date, body FROM day_plan WHERE body LIKE '%@%'")
              for f in day_plan.parse(r['body'])['frames']}
    tails = {}
    for e in events:
        e['plan_covered'] = e['plan_place'] = False
        if e.get('allday') or not (planned or places):
            continue
        span = _local_span(e['start'], e['end'])
        if not span:
            continue
        d = span[0]
        e['plan_place'] = span in places
        if d in planned or e['plan_place']:
            e['plan_covered'] = True
            continue
        prev = (date_cls.fromisoformat(d) - timedelta(days=1)).isoformat()
        if prev not in planned:
            continue
        if prev not in tails:
            tails[prev] = [(p['start'], p['end']) for p in _plan_segments(conn, prev, -1440)]
        e['plan_covered'] = any(span[1] < pe and ps < span[2] for ps, pe in tails[prev])


def set_gcal_move(uid, start, new_start, new_end):
    write(
        '''INSERT OR REPLACE INTO gcal_move (uid, start, new_start, new_end)
           VALUES (?,?,?,?)''', (uid, start, new_start, new_end))


def clear_gcal_move(uid, start):
    write('DELETE FROM gcal_move WHERE uid = ? AND start = ?', (uid, start))


def insert_gcal_event(source_id, uid, summary, start, end):
    write(
        '''INSERT OR REPLACE INTO gcal_event (uid, summary, start, end, allday, source_id)
           VALUES (?,?,?,?,0,?)''',
        (uid, summary, start, end, source_id))


def delete_gcal_event_by_uid(source_id, uid):
    write('DELETE FROM gcal_event WHERE source_id = ? AND uid = ?',
          (source_id, uid))


def get_calendar_sources():
    return read('SELECT * FROM calendar_source ORDER BY id')


def create_calendar_source(name, url, color):
    return insert('calendar_source', name=name, url=url, color=color)


def update_calendar_source(id, name=_UNSET, color=_UNSET, active=_UNSET):
    return update('calendar_source', id, name=name, color=color, active=active)


def delete_calendar_source(id):
    with db() as conn:
        conn.execute('DELETE FROM gcal_event WHERE source_id = ?', (id,))
        conn.execute('DELETE FROM calendar_source WHERE id = ?', (id,))


def replace_source_events(source_id, occurrences, fetched_at):
    today_d = date_cls.today()
    today = today_d.isoformat()
    window_start = (today_d - timedelta(days=GCAL_DAYS_BACK)).isoformat()
    publishes_past = any((o.get('start') or '') < today for o in occurrences)
    since = window_start if publishes_past else today
    occurrences = [o for o in occurrences if (o.get('start') or '') >= since]
    conn = get_conn()
    try:
        conn.execute('BEGIN')
        conn.execute('DELETE FROM gcal_event WHERE source_id = ? AND start >= ?',
                     (source_id, since))
        conn.executemany(
            '''INSERT INTO gcal_event (uid, summary, start, end, allday, source_id,
                                       location, description)
               VALUES (?,?,?,?,?,?,?,?)''',
            [(o['uid'], o['summary'], o['start'], o['end'], o['allday'], source_id,
              o.get('location'), o.get('description')) for o in occurrences]
        )
        conn.execute('UPDATE calendar_source SET last_fetched_at = ? WHERE id = ?', (fetched_at, source_id))
        conn.execute('COMMIT')
    except Exception:
        conn.execute('ROLLBACK')
        conn.close()
        raise
    conn.close()


def get_timeline_dismissals():
    return read('SELECT type, key FROM timeline_dismissal ORDER BY created_at, rowid')


def add_timeline_dismissal(type, key):
    write('INSERT OR IGNORE INTO timeline_dismissal (type, key) VALUES (?, ?)', (type, key))


def remove_timeline_dismissal(type, key):
    write('DELETE FROM timeline_dismissal WHERE type = ? AND key = ?', (type, key))
