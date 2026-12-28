''

import os
import re
import sqlite3
from datetime import date as date_cls, timedelta

import storage

DAYBOOK_DIR = 'daybook'

TIME_COLS = ('date', 'captured_at', 'scanned_at', 'started_at', 'created_at')

UTC_COLS = {'scanned_at', 'tapped_at'}

OVERRIDES = {
    'flow_run': 'date',
    'gtd_review': 'week_start_date',
    'gcal_event': 'start',
    'gcal_move': 'start',
    'habit_day': 'date',
    'inbox_item': 'captured_at',
    'occasion_mint': 'date',
    'qr_tap_attempt': 'tapped_at',
    'routine_item': 'done_date',
}

SKIP = {'gcal_recurring_seen', 'todo_sync', 'qr_todo_push',
        'sheets_item_seed',
        'timeline_dismissal', 'review_annotation', 'time_preset',
        'row_revision',
        'service_gap'}

STATE = ('domain', 'area', 'qr_node', 'nfc_tag', 'qr_gate_tag', 'qr_pending_change',
         'easing_pending', 'day_mark',
         'flow', 'flow_step',
         'ref_list', 'recurring_block', 'recurring_task', 'routine_item',
         'location', 'bucket', 'person_bucket', 'calendar_source', 'deadline',
         'occasion',
         'block_group_task',
         'schedule_source', 'social_action', 'social_axis_level',
         'metric', 'metric_step',
         'tag_time', 'tag_device', 'tag_location', 'tag_daily', 'setting')

STATE_ALSO_DATED = {'inbox_item', 'routine_item'}

TITLES = {
    'easing_pending': 'Easings waiting out their 24h',
    'qr_tap_attempt': 'Tag taps, accepted and refused',
    'inbox_item': 'Captured',
    'engage_placement': 'Placed on the day',
    'occasion_mint': 'Minted by an occasion',
    'flow_task_seed': 'Routines seeded as tasks',
    'flow_run': 'Routines run',
    'gtd_review': 'Weekly review',
    'journal_day': 'Journal',
    'metric_entry': 'Metrics answered',
    'habit_day': 'Habit marks',
    'gcal_event': 'Calendar',
    'qr_scan': 'Gate scans',
    'qr_charge_log': 'Gate judgments and charges',
    'gate_charge': 'Missed gates — what each was held for, disputed and charged',
    'qr_commitment': 'Gate commitments — what each day was held to',
    'qr_override': 'Gate overrides for the day',
    'day_mark': 'Usual wake time and bedtime (Monday = 0, minutes from midnight)',
    'day_mark_day': 'Wake time or bedtime moved for the day',
    'social_log': 'Social — logged',
    'social_rep': 'Social — reps',
    'social_spec': 'Social — planned',
    'interaction': 'People — interactions',
    'observation': 'Observations',
    'block_override': 'Block changes',
    'day_block': 'Blocks for this day only',
    'day_plan': 'Plan written for the day',
    'plan_gate': 'Photo gates — what each was held to, and judged',
    'plan_gate_proof': 'Photo gate proofs and verdicts',
    'block_feedback': 'Block feedback',
    'daily_todo': 'Day plan',
    'daily_review': 'Daily review',
    'crm_night': 'CRM night',
}


def _tables(conn):
    return sorted(r[0] for r in conn.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"))


def _cols(conn, table):
    return [r[1] for r in conn.execute(f'PRAGMA table_info({table})')]


def _time_col(cols, table):
    if table in OVERRIDES:
        return OVERRIDES[table]
    if table in STATE and table not in STATE_ALSO_DATED:
        return None
    for c in TIME_COLS:
        if c in cols:
            return c
    return None


def _fmt_value(v):
    if v is None:
        return ''
    s = str(v)
    return s.replace('\r', '').replace('\n', ' ⏎ ')


def _fmt_row(cols, row):
    parts = [f'{c}={_fmt_value(row[c])}' for c in cols
             if row[c] is not None and str(row[c]) != '']
    return ' · '.join(parts)


def _rows_for(conn, table, cols, col, day):
    conn.row_factory = sqlite3.Row
    if table == 'flow_run':
        return _flow_run_rows(conn, day)
    if table == 'gtd_review':
        return conn.execute('SELECT * FROM gtd_review WHERE week_start_date = ?',
                            (storage._week_start(date_cls.fromisoformat(day)),)).fetchall()
    if col in UTC_COLS:
        return conn.execute(
            f'''SELECT * FROM "{table}" WHERE date(datetime({col}, 'localtime')) = ?
                ORDER BY {col}''', (day,)).fetchall()
    return conn.execute(
        f'SELECT * FROM "{table}" WHERE {col} LIKE ? ORDER BY {col}', (day + '%',)).fetchall()


def _flow_run_rows(conn, day):
    week = storage._week_start(date_cls.fromisoformat(day))
    return conn.execute(
        """SELECT r.*, f.name AS flow_name, COALESCE(f.period, 'day') AS flow_period
             FROM flow_run r JOIN flow f ON f.id = r.flow_id
            WHERE (COALESCE(f.period, 'day') = 'day'  AND r.date = ?)
               OR (COALESCE(f.period, 'day') = 'week' AND r.date = ?)
            ORDER BY f.position, f.id""", (day, week)).fetchall()


def _collect(conn, day):
    ''
    events, uncovered = [], []
    for t in _tables(conn):
        if t in SKIP or (t in STATE and t not in STATE_ALSO_DATED):
            continue
        cols = _cols(conn, t)
        col = _time_col(cols, t)
        if col is None:
            uncovered.append(t)
            continue
        try:
            rows = _rows_for(conn, t, cols, col, day)
        except sqlite3.Error as e:
            events.append((t, None, f'could not be read: {e}'))
            continue
        if rows:
            events.append((t, rows, None))
    return events, uncovered


def render_day(day, conn=None):
    ''
    close = conn is None
    if conn is None:
        conn = storage.get_conn()
    conn.row_factory = sqlite3.Row
    tables = _tables(conn)
    events, uncovered = _collect(conn, day)

    out = [f'# {day}', '',
           f'_Written by daybook.py. Every row is rendered from the schema as it '
           f'was on {date_cls.today().isoformat()}; column names are the app\'s own._', '']

    if not events:
        out += ['Nothing was recorded on this day.', '']
    for t, rows, err in events:
        out.append(f'## {TITLES.get(t, t)}' + (f'  `{t}`' if t in TITLES else ''))
        out.append('')
        if err:
            out += [f'⚠ {err}', '']
            continue
        cols = _cols(conn, t)
        for r in rows:
            keys = r.keys()
            out.append('- ' + _fmt_row(keys, r))
        out.append('')

    out += ['## The system as it stood', '']
    for t in STATE:
        if t not in tables:
            continue
        rows = conn.execute(f'SELECT * FROM "{t}"').fetchall()
        if not rows:
            continue
        out.append(f'### {t}')
        out.append('')
        for r in rows:
            out.append('- ' + _fmt_row(r.keys(), r))
        out.append('')

    out += ['## Not covered by this file', '']
    if uncovered:
        for t in uncovered:
            n = conn.execute(f'SELECT COUNT(*) FROM "{t}"').fetchone()[0]
            out.append(f'- `{t}` — {n} row(s), no time column and not standing state')
    else:
        out.append('- nothing: every table is either dated, standing state, or a cache')
    out += ['', 'Excluded on purpose (caches, derived and retired tables): '
            + ', '.join(f'`{t}`' for t in sorted(SKIP)), '']

    if close:
        conn.close()
    return '\n'.join(out)


def _path(day):
    return os.path.join(DAYBOOK_DIR, day[:4], f'{day}.md')


def write_day(day, force=False):
    ''
    p = _path(day)
    today = date_cls.today().isoformat()
    if os.path.exists(p) and not force and day != today:
        return False
    if day != today and not os.path.exists(p):
        conn = storage.get_conn()
        conn.row_factory = sqlite3.Row
        empty = not _collect(conn, day)[0]
        conn.close()
        if empty:
            return False
    os.makedirs(os.path.dirname(p), exist_ok=True)
    text = render_day(day)
    if os.path.exists(p):
        with open(p, encoding='utf-8') as f:
            if f.read() == text:
                return False
    with open(p, 'w', encoding='utf-8', newline='\n') as f:
        f.write(text)
    return True


def _earliest_day(conn):
    best = None
    for t in _tables(conn):
        if t in SKIP or (t in STATE and t not in STATE_ALSO_DATED):
            continue
        cols = _cols(conn, t)
        col = _time_col(cols, t)
        if col is None or t == 'gcal_event':
            continue
        expr = f"date(datetime({col}, 'localtime'))" if col in UTC_COLS else col
        try:
            row = conn.execute(f'SELECT MIN({expr}) AS m FROM "{t}"').fetchone()
        except sqlite3.Error:
            continue
        m = row['m'] if row else None
        if not m:
            continue
        d = str(m)[:10]
        if re.match(r'^\d{4}-\d{2}-\d{2}$', d) and (best is None or d < best):
            best = d
    return best


def catch_up(limit_days=400):
    ''
    conn = storage.get_conn()
    conn.row_factory = sqlite3.Row
    earliest = _earliest_day(conn)
    conn.close()
    today = date_cls.today()
    if not earliest:
        return [today.isoformat()] if write_day(today.isoformat()) else []
    start = max(date_cls.fromisoformat(earliest), today - timedelta(days=limit_days))
    written = []
    d = start
    while d <= today:
        if write_day(d.isoformat()):
            written.append(d.isoformat())
        d += timedelta(days=1)
    return written


if __name__ == '__main__':
    import sys
    if len(sys.argv) > 1 and re.match(r'^\d{4}-\d{2}-\d{2}$', sys.argv[1]):
        print(render_day(sys.argv[1]))
    else:
        w = catch_up()
        print(f'daybook: {len(w)} file(s) written' + (f' ({w[0]} … {w[-1]})' if w else ''))
