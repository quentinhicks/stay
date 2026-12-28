import json
import sqlite3
from datetime import date as date_cls, datetime, timedelta

import schedule

from .base import get_conn, _memo, _new_uid
from .dated import effective_date_for, falsy, _pend_row, _pending_value, revisions_for, row_as_of, _unpend_row
from .recurring import RRULE_EPOCH
from .schedules import schedule_resolver


def _adopt_gate_schedules(conn):
    cols = [r[1] for r in conn.execute('PRAGMA table_info(qr_node)').fetchall()]
    if not cols:
        return
    if 'source_uid' not in cols:
        conn.execute('ALTER TABLE qr_node ADD COLUMN source_uid TEXT')
        conn.commit()
    if 'created_at' not in cols:
        conn.execute('ALTER TABLE qr_node ADD COLUMN created_at TEXT')
        conn.commit()
    rows = conn.execute('SELECT * FROM qr_node WHERE source_uid IS NULL').fetchall()
    for n in rows:
        uid = _gate_source_from_windows(conn, n)
        conn.execute('UPDATE qr_node SET source_uid = ? WHERE id = ?', (uid, n['id']))
    if rows:
        conn.commit()


def qr_ensure_node_source(node_id):
    ''
    conn = get_conn()
    row = conn.execute('SELECT * FROM qr_node WHERE id = ?', (node_id,)).fetchone()
    if row is None or row['source_uid']:
        conn.close()
        return None
    uid = _gate_source_from_windows(conn, row)
    conn.execute('UPDATE qr_node SET source_uid = ? WHERE id = ?', (uid, node_id))
    conn.commit()
    conn.close()
    return uid


def qr_windows_from_source(uid, days=21):
    ''
    resolve, _ = schedule_resolver()
    src = resolve(uid)
    if not src:
        return {}
    today = date_cls.today()
    try:
        occs = schedule.occurrences(src, resolve, today, today + timedelta(days=days))
    except schedule.Cycle:
        return {}
    if not occs:
        return {}
    dows = sorted({str(s.weekday()) for s, _ in occs})
    first_start, first_end = occs[0]
    return {
        'window_start': first_start.strftime('%H:%M'),
        'window_end': first_end.strftime('%H:%M'),
        'window_end_offset_days': (first_end.date() - first_start.date()).days,
        'days_of_week': ''.join(dows),
    }


def qr_node_as_of(node, ymd, revisions=None):
    if revisions is None:
        revisions = revisions_for('gate', node['id'])
    return row_as_of(node, revisions, ymd) if revisions else node


def qr_gate_day_windows(node, days=17, start=None):
    ''
    import qr_judge
    start = start or (date_cls.today() - timedelta(days=3))
    resolve, _ = schedule_resolver()
    revisions = revisions_for('gate', node['id'])
    out = {}
    for i in range(days):
        day = (start + timedelta(days=i)).isoformat()
        as_of = qr_node_as_of(node, day, revisions)
        if not as_of or falsy(as_of.get('active', 1)):
            continue
        ov = qr_get_override(node['id'], day)
        skipped = bool(ov and ov.get('skipped'))
        if not skipped and not qr_judge.applies_on(as_of, day, ov):
            continue
        w = qr_judge.resolve_window(as_of, day)
        out[day] = {'window_start': w[0], 'window_end': w[1],
                    'window_end_offset_days': w[2], 'skipped': skipped}
        if any(r['effective_date'] <= day for r in revisions):
            out[day]['scheduled_change'] = True
    return out


def _gate_source_from_windows(conn, node):
    ''
    days = str(node['days_of_week'] or '0123456')
    weekly = {}
    if node['weekly_windows']:
        try:
            weekly = json.loads(node['weekly_windows']) or {}
        except (ValueError, TypeError):
            weekly = {}

    def rule_uid(day_nums, start, end, offset):
        minutes = _hhmm(end) + (int(offset or 0) * 24 * 60) - _hhmm(start)
        if minutes <= 0:
            minutes += 24 * 60
        uid = _new_uid('rule')
        rule = {'@type': 'RecurrenceRule', 'frequency': 'weekly',
                'byDay': [{'@type': 'NDay', 'day': schedule._DAYS[int(d)]}
                          for d in sorted(day_nums)]}
        conn.execute(
            'INSERT INTO schedule_source (uid, kind, title, start, duration,'
            ' recurrence_rules) VALUES (?, ?, NULL, ?, ?, ?)',
            (uid, 'rule', f'{RRULE_EPOCH.isoformat()}T{start}:00',
             schedule.format_duration(timedelta(minutes=minutes)), json.dumps([rule])))
        return uid

    groups = {}
    for d in days:
        w = weekly.get(str(d)) or {}
        key = (w.get('window_start') or node['window_start'],
               w.get('window_end') or node['window_end'],
               int(w.get('window_end_offset_days') or node['window_end_offset_days'] or 0))
        groups.setdefault(key, []).append(d)

    if len(groups) == 1:
        (start, end, offset), day_nums = next(iter(groups.items()))
        return rule_uid(day_nums, start, end, offset)

    entries = [rule_uid(day_nums, start, end, offset)
               for (start, end, offset), day_nums in groups.items()]
    uid = _new_uid('schedule')
    conn.execute(
        'INSERT INTO schedule_source (uid, kind, title, entries)'
        ' VALUES (?, ?, NULL, ?)', (uid, 'schedule', json.dumps(entries)))
    return uid


def _window_duration(start_time, end_time):
    ''
    s = _hhmm(start_time or '00:00')
    e = _hhmm(end_time) if end_time else 24 * 60
    minutes = (e - s) if e > s else (e + 24 * 60 - s)
    return schedule.format_duration(timedelta(minutes=minutes))


def _hhmm(text):
    parts = str(text).split(':')
    return int(parts[0]) * 60 + int(parts[1] if len(parts) > 1 else 0)


def qr_get_nodes(active_only=False):
    conn = get_conn()
    q = 'SELECT * FROM qr_node'
    if active_only:
        q += ' WHERE active = 1'
    rows = conn.execute(q + ' ORDER BY id').fetchall()
    conn.close()
    return [dict(r) for r in rows]


def qr_get_node_by_token(token):
    conn = get_conn()
    row = conn.execute(
        'SELECT * FROM qr_node WHERE token = ? AND active = 1', (token,)).fetchone()
    conn.close()
    return dict(row) if row else None


def qr_create_node(label, token, window_start, window_end, offset_days=0,
                   lat=None, lng=None, radius=None, days='0123456', weekly=None,
                   created_at=None):
    conn = get_conn()
    cur = conn.execute(
        '''INSERT INTO qr_node (label, token, window_start, window_end,
                                window_end_offset_days, geofence_lat, geofence_lng,
                                geofence_radius_m, days_of_week, weekly_windows,
                                created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?)''',
        (label, token, window_start, window_end, offset_days, lat, lng, radius,
         days, weekly, created_at))
    conn.commit()
    node_id = cur.lastrowid
    conn.close()
    return node_id


QR_NODE_FIELDS = ('label', 'window_start', 'window_end', 'window_end_offset_days',
                  'geofence_lat', 'geofence_lng', 'geofence_radius_m', 'active',
                  'days_of_week', 'weekly_windows', 'charge_cents', 'source_uid',
                  'proof_mode', 'target_minutes', 'all_day', 'strict')

QR_DELETE_FIELD = '__delete__'


def qr_update_node(node_id, fields):
    import day_marks
    day_marks.before_change(node_id, fields)
    qr_write_node(node_id, fields)
    day_marks.after_change(node_id, fields)


def qr_write_node(node_id, fields):
    sets = [(k, v) for k, v in fields.items() if k in QR_NODE_FIELDS]
    if not sets:
        return
    conn = get_conn()
    conn.execute('UPDATE qr_node SET ' + ', '.join(k + ' = ?' for k, _ in sets) +
                 ' WHERE id = ?', [v for _, v in sets] + [node_id])
    conn.commit()
    conn.close()


def qr_delete_node(node_id):
    import day_marks
    day_marks.before_change(node_id)
    conn = get_conn()
    for t in ('qr_scan', 'qr_override', 'qr_charge_log', 'qr_commitment'):
        conn.execute('DELETE FROM ' + t + ' WHERE node_id = ?', (node_id,))
    conn.execute("DELETE FROM easing_pending WHERE kind = 'gate' AND row_id = ?",
                 (node_id,))
    for (tag_id,) in conn.execute('SELECT id FROM qr_gate_tag WHERE node_id = ?', (node_id,)).fetchall():
        _unpend_row(conn, 'gate_tag', tag_id, 'active')
        _unpend_row(conn, 'gate_tag', tag_id, 'days_of_week')
    conn.execute('DELETE FROM qr_gate_tag WHERE node_id = ?', (node_id,))
    conn.execute('DELETE FROM qr_node WHERE id = ?', (node_id,))
    conn.commit()
    conn.close()


def qr_log_scan(node_id, scanned_at, lat, lng, geofence_pass, accuracy=None,
                proof='link', tag_id=None):
    conn = get_conn()
    cur = conn.execute(
        '''INSERT INTO qr_scan (node_id, scanned_at, lat, lng, geofence_pass, accuracy_m,
                                proof, tag_id)
           VALUES (?,?,?,?,?,?,?,?)''',
        (node_id, scanned_at, lat, lng, geofence_pass, accuracy, proof, tag_id))
    conn.commit()
    scan_id = cur.lastrowid
    conn.close()
    return scan_id


TAP_ATTEMPT_KEEP = 500


def qr_log_tap(tapped_at, ok, reason=None, node_id=None, tag_id=None,
               uid=None, counter=None):
    ''
    conn = get_conn()
    conn.execute(
        '''INSERT INTO qr_tap_attempt (tapped_at, node_id, tag_id, uid, counter, ok, reason)
           VALUES (?,?,?,?,?,?,?)''',
        (tapped_at, node_id, tag_id, uid, counter, 1 if ok else 0, reason))
    conn.execute(
        '''DELETE FROM qr_tap_attempt WHERE id <= COALESCE(
             (SELECT MAX(id) FROM qr_tap_attempt) - ?, -1)''',
        (TAP_ATTEMPT_KEEP,))
    conn.commit()
    conn.close()


def qr_recent_taps(node_id, limit=8):
    ''
    conn = get_conn()
    rows = conn.execute(
        '''SELECT a.*, t.label AS tag_label
             FROM qr_tap_attempt a
             LEFT JOIN qr_gate_tag g ON g.id = a.tag_id
             LEFT JOIN nfc_tag t ON t.id = g.tag_id
            WHERE a.node_id = ? OR a.node_id IS NULL
            ORDER BY a.id DESC LIMIT ?''',
        (node_id, limit)).fetchall()
    conn.close()
    return [dict(r, orphan=r['node_id'] is None) for r in rows]


_ASSIGNED = """g.*, t.label, t.uid, t.last_counter, t.last_tap_at
           FROM qr_gate_tag g JOIN nfc_tag t ON t.id = g.tag_id"""


def nfc_tags():
    conn = get_conn()
    rows = conn.execute('SELECT * FROM nfc_tag ORDER BY label COLLATE NOCASE, id').fetchall()
    conn.close()
    return [dict(r) for r in rows]


def nfc_tag(tag_id):
    conn = get_conn()
    row = conn.execute('SELECT * FROM nfc_tag WHERE id = ?', (tag_id,)).fetchone()
    conn.close()
    return dict(row) if row else None


def nfc_tag_by_uid(uid):
    conn = get_conn()
    row = conn.execute('SELECT * FROM nfc_tag WHERE uid = ?', ((uid or '').upper(),)).fetchone()
    conn.close()
    return dict(row) if row else None


def nfc_add_tag(label, uid):
    conn = get_conn()
    try:
        cur = conn.execute('INSERT INTO nfc_tag (label, uid) VALUES (?,?)',
                           (label, (uid or '').upper()))
    except sqlite3.IntegrityError:
        conn.close()
        return None
    conn.commit()
    row = conn.execute('SELECT * FROM nfc_tag WHERE id = ?', (cur.lastrowid,)).fetchone()
    conn.close()
    return dict(row)


def nfc_rename_tag(tag_id, label):
    conn = get_conn()
    conn.execute('UPDATE nfc_tag SET label = ? WHERE id = ?', (label, tag_id))
    conn.commit()
    row = conn.execute('SELECT * FROM nfc_tag WHERE id = ?', (tag_id,)).fetchone()
    conn.close()
    return dict(row) if row else None


def nfc_delete_tag(tag_id):
    ''
    conn = get_conn()
    for (aid,) in conn.execute('SELECT id FROM qr_gate_tag WHERE tag_id = ?', (tag_id,)).fetchall():
        _unpend_row(conn, 'gate_tag', aid, 'active')
        _unpend_row(conn, 'gate_tag', aid, 'days_of_week')
    conn.execute('DELETE FROM qr_gate_tag WHERE tag_id = ?', (tag_id,))
    cur = conn.execute('DELETE FROM nfc_tag WHERE id = ?', (tag_id,))
    conn.commit()
    gone = bool(cur.rowcount)
    conn.close()
    return gone


def qr_tags_for_node(node_id, active_only=False):
    conn = get_conn()
    apply_due_tag_pendings(conn)
    rows = conn.execute(
        'SELECT ' + _ASSIGNED + ' WHERE g.node_id = ?'
        + (' AND g.active = 1' if active_only else '') + ' ORDER BY g.id',
        (node_id,)).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def qr_all_tags():
    ''
    conn = get_conn()
    apply_due_tag_pendings(conn)
    rows = conn.execute(
        'SELECT n.label AS node_label, n.proof_mode, ' + _ASSIGNED
        + ' JOIN qr_node n ON g.node_id = n.id ORDER BY g.node_id, g.id').fetchall()
    conn.close()
    return [dict(r) for r in rows]


def qr_tags_by_uid(uid):
    ''
    conn = get_conn()
    apply_due_tag_pendings(conn)
    rows = conn.execute(
        'SELECT n.label AS node_label, n.active AS node_active, ' + _ASSIGNED
        + ' JOIN qr_node n ON g.node_id = n.id WHERE t.uid = ? ORDER BY g.id',
        ((uid or '').upper(),)).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def qr_assign_tag(node_id, tag_id, days_of_week=None, active=1):
    conn = get_conn()
    try:
        cur = conn.execute(
            'INSERT INTO qr_gate_tag (node_id, tag_id, days_of_week, active) VALUES (?,?,?,?)',
            (node_id, tag_id, days_of_week, 1 if active else 0))
    except sqlite3.IntegrityError:
        conn.close()
        return None
    conn.commit()
    row = conn.execute('SELECT ' + _ASSIGNED + ' WHERE g.id = ?', (cur.lastrowid,)).fetchone()
    conn.close()
    return dict(row)


QR_TAG_FIELDS = ('active', 'days_of_week')


def qr_update_tag(assign_id, fields):
    sets = [(k, v) for k, v in fields.items() if k in QR_TAG_FIELDS]
    if not sets:
        return None
    conn = get_conn()
    conn.execute('UPDATE qr_gate_tag SET ' + ', '.join(k + ' = ?' for k, _ in sets)
                 + ' WHERE id = ?', [v for _, v in sets] + [assign_id])
    conn.commit()
    row = conn.execute('SELECT ' + _ASSIGNED + ' WHERE g.id = ?', (assign_id,)).fetchone()
    conn.close()
    return dict(row) if row else None


def qr_delete_tag(assign_id):
    ''
    conn = get_conn()
    cur = conn.execute('DELETE FROM qr_gate_tag WHERE id = ?', (assign_id,))
    _unpend_row(conn, 'gate_tag', assign_id, 'active')
    _unpend_row(conn, 'gate_tag', assign_id, 'days_of_week')
    conn.commit()
    gone = bool(cur.rowcount)
    conn.close()
    return gone


def apply_due_tag_pendings(conn):
    now = datetime.now().isoformat()
    rows = conn.execute(
        """SELECT * FROM easing_pending WHERE kind = 'gate_tag' AND apply_at <= ?
           ORDER BY row_id, apply_at""", (now,)).fetchall()
    for r in rows:
        if r['field'] in QR_TAG_FIELDS:
            conn.execute('UPDATE qr_gate_tag SET ' + r['field'] + ' = ? WHERE id = ?',
                         (_pending_value(r['value']), r['row_id']))
        conn.execute(
            "DELETE FROM easing_pending WHERE kind = 'gate_tag' AND row_id = ? AND field = ?",
            (r['row_id'], r['field']))
    if rows:
        conn.commit()


def qr_pend_tag_live(tag_id):
    ''
    conn = get_conn()
    _pend_row(conn, 'gate_tag', tag_id, 'active', 1)
    conn.commit()
    row = conn.execute(
        """SELECT apply_at FROM easing_pending
           WHERE kind = 'gate_tag' AND row_id = ? AND field = 'active'""",
        (tag_id,)).fetchone()
    conn.close()
    return row['apply_at'] if row else None


def qr_tag_pending(tag_id):
    conn = get_conn()
    row = conn.execute(
        """SELECT apply_at FROM easing_pending
           WHERE kind = 'gate_tag' AND row_id = ? AND field = 'active'""",
        (tag_id,)).fetchone()
    conn.close()
    return row['apply_at'] if row else None


def qr_pend_tag_days(tag_id, days):
    ''
    conn = get_conn()
    _pend_row(conn, 'gate_tag', tag_id, 'days_of_week', days)
    conn.commit()
    row = conn.execute(
        """SELECT apply_at FROM easing_pending
           WHERE kind = 'gate_tag' AND row_id = ? AND field = 'days_of_week'""",
        (tag_id,)).fetchone()
    conn.close()
    return row['apply_at'] if row else None


def qr_tag_days_pending(tag_id):
    ''
    conn = get_conn()
    row = conn.execute(
        """SELECT value, apply_at FROM easing_pending
           WHERE kind = 'gate_tag' AND row_id = ? AND field = 'days_of_week'""",
        (tag_id,)).fetchone()
    conn.close()
    return (_pending_value(row['value']), row['apply_at']) if row else None


def qr_unpend_tag_days(tag_id):
    conn = get_conn()
    _unpend_row(conn, 'gate_tag', tag_id, 'days_of_week')
    conn.commit()
    conn.close()


def qr_unpend_tag(tag_id):
    conn = get_conn()
    _unpend_row(conn, 'gate_tag', tag_id, 'active')
    conn.commit()
    conn.close()


def nfc_accept_tap(uid, counter, when):
    ''
    conn = get_conn()
    cur = conn.execute(
        """UPDATE nfc_tag SET last_counter = ?, last_tap_at = ?
           WHERE uid = ? AND last_counter < ?""",
        (counter, when, (uid or '').upper(), counter))
    conn.commit()
    accepted = bool(cur.rowcount)
    conn.close()
    return accepted


_SCAN_COLS = '''s.*, t.days_of_week AS tag_days, nt.label AS tag_label
           FROM qr_scan s LEFT JOIN qr_gate_tag t ON t.id = s.tag_id
                          LEFT JOIN nfc_tag nt ON nt.id = t.tag_id'''


def qr_get_scan(scan_id):
    conn = get_conn()
    apply_due_tag_pendings(conn)
    row = conn.execute('SELECT ' + _SCAN_COLS + ' WHERE s.id = ?', (scan_id,)).fetchone()
    conn.close()
    return dict(row) if row else None


def qr_scans_in_window(node_id, open_iso, close_iso):
    conn = get_conn()
    apply_due_tag_pendings(conn)
    rows = conn.execute(
        'SELECT ' + _SCAN_COLS + '''
           WHERE s.node_id = ? AND s.scanned_at >= ? AND s.scanned_at <= ?
           ORDER BY s.scanned_at DESC''', (node_id, open_iso, close_iso)).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def qr_recent_scans(limit=100):
    conn = get_conn()
    rows = conn.execute(
        '''SELECT s.*, n.label, n.geofence_lat, n.geofence_lng, n.geofence_radius_m
           FROM qr_scan s JOIN qr_node n ON n.id = s.node_id
           ORDER BY s.scanned_at DESC LIMIT ?''', (limit,)).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def qr_node_day_state(node_id, date):
    conn = get_conn()
    scan = conn.execute(
        '''SELECT scanned_at, geofence_pass FROM qr_scan
           WHERE node_id = ? AND substr(scanned_at, 1, 10) = ?
           ORDER BY scanned_at DESC LIMIT 1''', (node_id, date)).fetchone()
    judged = None
    try:
        judged = conn.execute(
            '''SELECT failure_reason, charge_status, amount_cents, credit_pct,
                      req_minutes, minutes_logged, bucket_after_minutes
               FROM qr_charge_log
               WHERE node_id = ? AND date = ?''', (node_id, date)).fetchone()
    except sqlite3.OperationalError:
        pass
    conn.close()
    return {'scan': dict(scan) if scan else None,
            'judged': dict(judged) if judged else None}


def qr_get_override(node_id, date):
    def read():
        conn = get_conn()
        row = conn.execute('SELECT * FROM qr_override WHERE node_id = ? AND date = ?',
                           (node_id, date)).fetchone()
        conn.close()
        return dict(row) if row else None
    row = _memo(('qr_override', node_id, date), read)
    return dict(row) if row else None


def qr_set_override(node_id, date, window_start, window_end, offset_days=0,
                    skipped=None, hidden=None):
    skipped = None if skipped is None else int(bool(skipped))
    hidden = None if hidden is None else int(bool(hidden))
    conn = get_conn()
    conn.execute(
        '''INSERT INTO qr_override (node_id, date, window_start, window_end,
                                    window_end_offset_days, skipped, hidden)
           VALUES (?,?,?,?,?,COALESCE(?,0),COALESCE(?,0))
           ON CONFLICT(node_id, date) DO UPDATE SET
             window_start = excluded.window_start,
             window_end = excluded.window_end,
             window_end_offset_days = excluded.window_end_offset_days,
             skipped = COALESCE(?, qr_override.skipped),
             hidden = COALESCE(?, qr_override.hidden)''',
        (node_id, date, window_start, window_end, offset_days,
         skipped, hidden, skipped, hidden))
    conn.commit()
    conn.close()


def qr_overrides_from(node_id, date):
    conn = get_conn()
    rows = conn.execute('SELECT * FROM qr_override WHERE node_id = ? AND date >= ? ORDER BY date',
                        (node_id, date)).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def day_mark_week(role):
    def read():
        conn = get_conn()
        rows = conn.execute('SELECT weekday, minute FROM day_mark WHERE role = ?', (role,)).fetchall()
        conn.close()
        return {r['weekday']: r['minute'] for r in rows}
    return dict(_memo(('day_mark', role), read))


def set_day_mark_week(role, week):
    conn = get_conn()
    conn.executemany('INSERT OR REPLACE INTO day_mark (role, weekday, minute) VALUES (?,?,?)',
                     [(role, d, m) for d, m in week.items()])
    conn.commit()
    conn.close()


def day_marks_from(role, date):
    conn = get_conn()
    rows = conn.execute('SELECT date, minute FROM day_mark_day WHERE role = ? AND date >= ?',
                        (role, date)).fetchall()
    conn.close()
    return {r['date']: r['minute'] for r in rows}


def day_mark_on(role, date):
    conn = get_conn()
    row = conn.execute('SELECT minute FROM day_mark_day WHERE role = ? AND date = ?', (role, date)).fetchone()
    conn.close()
    return row['minute'] if row else None


def set_day_mark_on(role, date, minute):
    conn = get_conn()
    conn.execute('INSERT OR REPLACE INTO day_mark_day (role, date, minute) VALUES (?,?,?)', (role, date, minute))
    conn.commit()
    conn.close()


def drop_day_mark_on(role, date):
    conn = get_conn()
    conn.execute('DELETE FROM day_mark_day WHERE role = ? AND date = ?', (role, date))
    conn.commit()
    conn.close()


def clear_day_mark(role):
    conn = get_conn()
    conn.execute('DELETE FROM day_mark WHERE role = ?', (role,))
    conn.execute('DELETE FROM day_mark_day WHERE role = ?', (role,))
    conn.commit()
    conn.close()


def gate_source_from_week(week):
    ''
    conn = get_conn()
    uid = _gate_source_from_windows(conn, {
        'days_of_week': ''.join(str(d) for d in sorted(week)),
        'window_start': '00:00', 'window_end': '00:00', 'window_end_offset_days': 0,
        'weekly_windows': json.dumps({str(d): {'window_start': s, 'window_end': e, 'window_end_offset_days': o}
                                      for d, (s, e, o) in week.items()})})
    conn.commit()
    conn.close()
    return uid


def qr_delete_override(node_id, date):
    conn = get_conn()
    conn.execute('DELETE FROM qr_override WHERE node_id = ? AND date = ?',
                 (node_id, date))
    conn.commit()
    conn.close()


def qr_add_pending_change(node_id, field, new_value, apply_at, effective_date=None):
    conn = get_conn()
    _pend_row(conn, 'gate', node_id, field, new_value, apply_at, effective_date)
    conn.commit()
    conn.close()


def _gate_pending_shape(r):
    apply_at = r['apply_at']
    keys = r.keys() if hasattr(r, 'keys') else r
    effective = r['effective_date'] if 'effective_date' in keys else None
    return {'node_id': r['row_id'], 'field': r['field'],
            'new_value': _pending_value(r['value']), 'apply_at': apply_at,
            'effective_date': effective or effective_date_for(apply_at)}


def qr_get_pending_changes(node_id=None):
    conn = get_conn()
    if node_id is None:
        rows = conn.execute(
            "SELECT * FROM easing_pending WHERE kind = 'gate' ORDER BY apply_at").fetchall()
    else:
        rows = conn.execute(
            """SELECT * FROM easing_pending WHERE kind = 'gate' AND row_id = ?
               ORDER BY apply_at""", (node_id,)).fetchall()
    conn.close()
    return [_gate_pending_shape(r) for r in rows]


def qr_cancel_pending_change(node_id, field):
    conn = get_conn()
    _unpend_row(conn, 'gate', node_id, field)
    conn.commit()
    conn.close()


def qr_apply_due_pending_changes(now_iso):
    import day_marks
    conn = get_conn()
    due = "SELECT * FROM easing_pending WHERE kind = 'gate' AND apply_at <= ?"
    rows = conn.execute(due, (now_iso,)).fetchall()
    if rows:
        conn.close()
        for r in rows:
            if r['field'] == QR_DELETE_FIELD:
                day_marks.before_change(r['row_id'])
            elif r['field'] == 'active':
                day_marks.before_change(r['row_id'], {'active': _pending_value(r['value'])})
        conn = get_conn()
        rows = conn.execute(due, (now_iso,)).fetchall()
    applied = []
    for r in rows:
        value = _pending_value(r['value'])
        if r['field'] == QR_DELETE_FIELD:
            for t in ('qr_scan', 'qr_override', 'qr_charge_log', 'qr_commitment'):
                conn.execute('DELETE FROM ' + t + ' WHERE node_id = ?', (r['row_id'],))
            conn.execute("DELETE FROM easing_pending WHERE kind = 'gate' AND row_id = ?",
                         (r['row_id'],))
            conn.execute('DELETE FROM qr_node WHERE id = ?', (r['row_id'],))
            applied.append(_gate_pending_shape(r))
            continue
        if r['field'] in QR_NODE_FIELDS:
            conn.execute('UPDATE qr_node SET ' + r['field'] + ' = ? WHERE id = ?',
                         (value, r['row_id']))
            applied.append(_gate_pending_shape(r))
        conn.execute(
            "DELETE FROM easing_pending WHERE kind = 'gate' AND row_id = ? AND field = ?",
            (r['row_id'], r['field']))
    conn.commit()
    conn.close()
    for r in applied:
        if r['field'] != QR_DELETE_FIELD:
            day_marks.after_change(r['node_id'], {r['field']: r['new_value']})
    return applied
