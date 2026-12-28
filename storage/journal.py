import sqlite3
from datetime import date as date_cls, datetime, timedelta, timezone

from .base import get_conn, own_copy, _UNSET
from .reviews import _week_start


def _ts_key(ts):
    if not ts:
        return datetime.min.replace(tzinfo=timezone.utc)
    try:
        dt = datetime.fromisoformat(str(ts).replace('Z', '+00:00').replace(' ', 'T'))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt
    except Exception:
        return datetime.min.replace(tzinfo=timezone.utc)


JOURNAL_METRICS = (
    ('journal_metric_rating', 'Day rating', 'scale', 'How was today?'),
    ('journal_metric_bottleneck', 'Overreaction',
     'text', 'What interesting way did you subconsciously overreact today?'),
    ('journal_metric_problem', 'Solvable problem',
     'text', 'What is a formulation of a problem you have that you can explicitly solve?'),
    ('journal_metric_experiment', 'Experiment note',
     'text', 'How did the experiment feel today?'),
)

JOURNAL_REWORDS = (
    ('journal_prompt_reword_260819', 'journal_metric_bottleneck',
     'What do you want to do better tomorrow?',
     'Overreaction', 'What interesting way did you subconsciously overreact today?'),
)

JOURNAL_STEP_ID = 0


def _journal_metric_ids(conn):
    out = {}
    for key, name, kind, prompt in JOURNAL_METRICS if not own_copy() else JOURNAL_METRICS[:1]:
        row = conn.execute('SELECT value FROM setting WHERE key = ?', (key,)).fetchone()
        mid = int(row['value']) if row and str(row['value']).isdigit() else None
        if mid is not None:
            if not conn.execute('SELECT 1 FROM metric WHERE id = ?', (mid,)).fetchone():
                mid = None
        if mid is None:
            pos = conn.execute(
                'SELECT COALESCE(MAX(position), 0) + 1 AS p FROM metric').fetchone()['p']
            cur = conn.execute(
                '''INSERT INTO metric (name, kind, prompt, scale_min, scale_max, position)
                   VALUES (?, ?, ?, 1, 7, ?)''', (name, kind, prompt, pos))
            mid = cur.lastrowid
            conn.execute('INSERT OR REPLACE INTO setting (key, value) VALUES (?, ?)',
                         (key, str(mid)))
        out[key] = mid
    return out


def journal_metric_ids():
    conn = get_conn()
    ids = _journal_metric_ids(conn)
    conn.commit()
    conn.close()
    return ids


_JOURNAL_FIELD_KEYS = {'rating': 'journal_metric_rating',
                       'bottleneck': 'journal_metric_bottleneck',
                       'problem': 'journal_metric_problem',
                       'active_experiment': 'journal_metric_experiment'}

def _empty_journal_day(date):
    return {'date': date, 'bottleneck': '', 'problem': '',
            'active_experiment': '', 'rating': None}


def _migrate_journal_metrics(conn):
    done = conn.execute(
        "SELECT value FROM setting WHERE key = 'journal_metrics_migrated'").fetchone()
    if done:
        return
    try:
        rows = conn.execute('SELECT * FROM journal_day ORDER BY date').fetchall()
    except sqlite3.OperationalError:
        rows = []
    ids = _journal_metric_ids(conn)
    moved = 0
    for r in rows:
        for field, key in _JOURNAL_FIELD_KEYS.items():
            value = r[field] if field in r.keys() else None
            if value in (None, ''):
                continue
            num = float(value) if field == 'rating' else None
            text = None if field == 'rating' else str(value)
            conn.execute(
                '''INSERT OR IGNORE INTO metric_entry
                     (date, metric_id, step_id, value_num, value_text)
                   VALUES (?,?,?,?,?)''',
                (r['date'], ids[key], JOURNAL_STEP_ID, num, text))
            moved += 1
    conn.execute("INSERT OR REPLACE INTO setting (key, value) VALUES ('journal_metrics_migrated', ?)",
                 (str(moved),))
    conn.commit()
    if moved:
        print('journal: %d entries moved into metrics' % moved)


def _migrate_journal_prompts(conn):
    for key, metric_key, was, name, prompt in JOURNAL_REWORDS:
        if conn.execute('SELECT 1 FROM setting WHERE key = ?', (key,)).fetchone():
            continue
        row = conn.execute('SELECT value FROM setting WHERE key = ?',
                           (metric_key,)).fetchone()
        mid = int(row['value']) if row and str(row['value']).isdigit() else None
        if mid is not None:
            conn.execute(
                'UPDATE metric SET name = ?, prompt = ? WHERE id = ? AND prompt = ?',
                (name, prompt, mid, was))
        conn.execute('INSERT OR REPLACE INTO setting (key, value) VALUES (?, ?)',
                     (key, prompt))
    conn.commit()


def get_journal_days(since=None, until=None):
    conn = get_conn()
    ids = _journal_metric_ids(conn)
    by_key = {v: k for k, v in ids.items()}
    q = ('SELECT date, metric_id, value_num, value_text FROM metric_entry '
         'WHERE metric_id IN (%s)' % ','.join('?' * len(ids)))
    params = list(ids.values())
    if since:
        q += ' AND date >= ?'; params.append(since)
    if until:
        q += ' AND date <= ?'; params.append(until)
    rows = conn.execute(q, params).fetchall()
    conn.commit()
    conn.close()
    days = {}
    field_of = {v: k for k, v in _JOURNAL_FIELD_KEYS.items()}
    for r in rows:
        d = days.setdefault(r['date'], _empty_journal_day(r['date']))
        field = field_of.get(by_key.get(r['metric_id']))
        if field == 'rating':
            d['rating'] = int(r['value_num']) if r['value_num'] is not None else None
        elif field:
            d[field] = r['value_text'] or ''
    return sorted(days.values(), key=lambda d: d['date'], reverse=True)


def get_journal_day(date):
    days = get_journal_days(since=date, until=date)
    return days[0] if days else None


def upsert_journal_day(date, fields, updated_at=None):
    conn = get_conn()
    ids = _journal_metric_ids(conn)
    for field, key in _JOURNAL_FIELD_KEYS.items():
        if field not in fields or key not in ids:
            continue
        value = fields[field]
        if value in (None, ''):
            conn.execute(
                'DELETE FROM metric_entry WHERE date = ? AND metric_id = ? AND step_id = ?',
                (date, ids[key], JOURNAL_STEP_ID))
            continue
        num = float(value) if field == 'rating' else None
        text = None if field == 'rating' else str(value)
        conn.execute(
            '''INSERT INTO metric_entry (date, metric_id, step_id, value_num, value_text)
               VALUES (?,?,?,?,?)
               ON CONFLICT(date, metric_id, step_id) DO UPDATE SET
                 value_num = excluded.value_num, value_text = excluded.value_text''',
            (date, ids[key], JOURNAL_STEP_ID, num, text))
    conn.commit()
    conn.close()
    return get_journal_day(date) or _empty_journal_day(date)


def merge_journal_entries(entries):
    conn = get_conn()
    changed = 0
    for e in entries or []:
        d = e.get('date')
        if not d:
            continue
        ts = e.get('updated_at') or datetime.now(timezone.utc).isoformat()
        existing = conn.execute('SELECT updated_at FROM journal_day WHERE date = ?', (d,)).fetchone()
        if existing and _ts_key(existing['updated_at']) >= _ts_key(ts):
            continue
        conn.execute(
            '''INSERT INTO journal_day (date, bottleneck, active_experiment, rating, habit_mark, updated_at)
               VALUES (?,?,?,?,?,?)
               ON CONFLICT(date) DO UPDATE SET
                 bottleneck = excluded.bottleneck,
                 active_experiment = excluded.active_experiment,
                 rating = excluded.rating,
                 habit_mark = excluded.habit_mark,
                 updated_at = excluded.updated_at''',
            (d, e.get('bottleneck') or '', e.get('active_experiment') or '',
             e.get('rating'), e.get('habit_mark'), ts)
        )
        changed += 1
    conn.commit()
    conn.close()
    return changed


def set_habit_week(week_start_date, habit):
    conn = get_conn()
    conn.execute(
        '''INSERT INTO habit_week (week_start_date, habit) VALUES (?, ?)
           ON CONFLICT(week_start_date) DO UPDATE SET habit = excluded.habit''',
        (week_start_date, habit)
    )
    conn.commit()
    row = conn.execute('SELECT * FROM habit_week WHERE week_start_date = ?', (week_start_date,)).fetchone()
    conn.close()
    return dict(row)


def get_habit_week_for(date):
    conn = get_conn()
    row = conn.execute(
        'SELECT * FROM habit_week WHERE week_start_date <= ? ORDER BY week_start_date DESC LIMIT 1',
        (date,)
    ).fetchone()
    conn.close()
    return dict(row) if row else None


def list_habit_weeks(limit=12):
    conn = get_conn()
    rows = conn.execute(
        'SELECT * FROM habit_week ORDER BY week_start_date DESC LIMIT ?', (limit,)
    ).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def _habit_stats(conn, habit_id, today):
    d14 = (date_cls.fromisoformat(today) - timedelta(days=14)).isoformat()
    d10 = (date_cls.fromisoformat(today) - timedelta(days=10)).isoformat()
    rows = conn.execute(
        'SELECT date, mark, effort FROM habit_day WHERE habit_id = ?', (habit_id,)).fetchall()
    t = {'ehh': 0, 'good': 0, 'great': 0, 'days': 0}
    recent_n = recent_score = auto = answered = 0
    for r in rows:
        if r['mark']:
            t[r['mark']] += 1
            t['days'] += 1
            if r['date'] > d14:
                recent_n += 1
                recent_score += {'ehh': 0, 'good': 1, 'great': 2}[r['mark']]
        if r['effort'] and r['date'] > d10:
            answered += 1
            auto += 1 if r['effort'] == 'auto' else 0
    t['health'] = None if recent_n < 5 else round(recent_score / (2 * recent_n), 2)
    t['auto_recent'] = auto
    t['effort_answered'] = answered
    return t


def get_habits_overview(today):
    conn = get_conn()
    habits = [dict(r) for r in conn.execute(
        'SELECT * FROM habit ORDER BY started_on DESC, id DESC').fetchall()]
    for h in habits:
        h['tally'] = _habit_stats(conn, h['id'], today)
        t = h['tally']
        age = (date_cls.fromisoformat(today) - date_cls.fromisoformat(h['started_on'])).days
        h['suggest'] = bool(h['status'] == 'forming' and age >= 30
                            and t['effort_answered'] >= 5
                            and t['auto_recent'] / t['effort_answered'] >= 0.7)
    legacy = [dict(r) for r in conn.execute(
        'SELECT * FROM habit_week ORDER BY week_start_date DESC').fetchall()]
    conn.close()
    return {'forming': [h for h in habits if h['status'] == 'forming'],
            'ledger': [h for h in habits if h['status'] != 'forming'],
            'legacy': legacy}


def create_habit(content, started_on, experiment_id=None):
    conn = get_conn()
    cur = conn.execute(
        'INSERT INTO habit (content, started_on, experiment_id) VALUES (?,?,?)',
        (content, started_on, experiment_id))
    conn.commit()
    row = conn.execute('SELECT * FROM habit WHERE id = ?', (cur.lastrowid,)).fetchone()
    conn.close()
    return dict(row)


def set_habit_status(id, status, verdict=None, today=None):
    conn = get_conn()
    conn.execute(
        'UPDATE habit SET status = ?, verdict = ?, ended_on = ? WHERE id = ?',
        (status, verdict,
         None if status == 'forming' else (today or date_cls.today().isoformat()), id))
    conn.commit()
    row = conn.execute('SELECT * FROM habit WHERE id = ?', (id,)).fetchone()
    conn.close()
    return dict(row) if row else None


def mark_habit_day(habit_id, date, mark=_UNSET, effort=_UNSET):
    conn = get_conn()
    conn.execute('INSERT OR IGNORE INTO habit_day (habit_id, date) VALUES (?,?)',
                 (habit_id, date))
    if mark is not _UNSET:
        conn.execute('UPDATE habit_day SET mark = ? WHERE habit_id = ? AND date = ?',
                     (mark, habit_id, date))
    if effort is not _UNSET:
        conn.execute('UPDATE habit_day SET effort = ? WHERE habit_id = ? AND date = ?',
                     (effort, habit_id, date))
    conn.commit()
    row = conn.execute('SELECT * FROM habit_day WHERE habit_id = ? AND date = ?',
                       (habit_id, date)).fetchone()
    conn.close()
    return dict(row)


def habit_marks_for(date):
    conn = get_conn()
    rows = conn.execute('SELECT * FROM habit_day WHERE date = ?', (date,)).fetchall()
    conn.close()
    return {r['habit_id']: dict(r) for r in rows}


def create_habit_experiment(content, started_on):
    conn = get_conn()
    if conn.execute("SELECT id FROM habit_experiment WHERE status = 'running'").fetchone():
        conn.close()
        return None
    cur = conn.execute('INSERT INTO habit_experiment (content, started_on) VALUES (?,?)',
                       (content, started_on))
    conn.commit()
    row = conn.execute('SELECT * FROM habit_experiment WHERE id = ?', (cur.lastrowid,)).fetchone()
    conn.close()
    return dict(row)


def rename_habit_experiment(id, content):
    conn = get_conn()
    cur = conn.execute("UPDATE habit_experiment SET content = ? WHERE id = ? AND status = 'running'",
                       (content, id))
    conn.commit()
    if not cur.rowcount:
        conn.close()
        return None
    row = conn.execute('SELECT * FROM habit_experiment WHERE id = ?', (id,)).fetchone()
    conn.close()
    return dict(row) if row else None


def resolve_habit_experiment(id, resolution, today=None):
    conn = get_conn()
    cur = conn.execute(
        """UPDATE habit_experiment SET status = 'resolved', resolution = ?, resolved_on = ?
           WHERE id = ? AND status = 'running'""",
        (resolution, today or date_cls.today().isoformat(), id))
    conn.commit()
    if not cur.rowcount:
        conn.close()
        return None
    row = conn.execute('SELECT * FROM habit_experiment WHERE id = ?', (id,)).fetchone()
    conn.close()
    return dict(row) if row else None


def evaluate_habit_experiment(id, outcome, today=None):
    today = today or date_cls.today().isoformat()
    conn = get_conn()
    row = conn.execute(
        "SELECT * FROM habit_experiment WHERE id = ? AND status = 'resolved'", (id,)).fetchone()
    if not row:
        conn.close()
        return None
    if outcome == 'habit':
        week = _week_start(date_cls.fromisoformat(today))
        taken = conn.execute(
            """SELECT id FROM habit_experiment
               WHERE outcome = 'habit' AND evaluated_on >= ?""", (week,)).fetchone()
        if taken:
            conn.close()
            return {'error': 'promoted'}
    conn.execute(
        """UPDATE habit_experiment SET status = 'evaluated', outcome = ?, evaluated_on = ?
           WHERE id = ?""", (outcome, today, id))
    conn.commit()
    conn.close()
    habit = create_habit(row['content'], today, id) if outcome == 'habit' else None
    return {'experiment': dict(row, status='evaluated', outcome=outcome,
                               evaluated_on=today), 'habit': habit}


def unevaluate_habit_experiment(id):
    conn = get_conn()
    conn.execute(
        """UPDATE habit_experiment SET status = 'resolved', outcome = NULL, evaluated_on = NULL
           WHERE id = ?""", (id,))
    conn.execute('DELETE FROM habit WHERE experiment_id = ?', (id,))
    conn.commit()
    conn.close()


def reopen_habit_experiment(id):
    conn = get_conn()
    other = conn.execute(
        "SELECT id FROM habit_experiment WHERE status = 'running' AND id != ?", (id,)).fetchone()
    if other:
        conn.close()
        return {'error': 'another experiment is running'}
    conn.execute('DELETE FROM habit WHERE experiment_id = ?', (id,))
    conn.execute(
        """UPDATE habit_experiment SET status = 'running', resolution = NULL,
           resolved_on = NULL, outcome = NULL, evaluated_on = NULL WHERE id = ?""", (id,))
    conn.commit()
    row = conn.execute('SELECT * FROM habit_experiment WHERE id = ?', (id,)).fetchone()
    conn.close()
    return dict(row) if row else None


def experiment_on(day):
    conn = get_conn()
    row = conn.execute(
        """SELECT * FROM habit_experiment
           WHERE started_on <= ?
             AND (resolved_on IS NULL OR resolved_on >= ?)
           ORDER BY started_on ASC, id ASC LIMIT 1""", (day, day)).fetchone()
    conn.close()
    return dict(row) if row else None


def get_habit_experiments_overview(today):
    d30 = (date_cls.fromisoformat(today) - timedelta(days=30)).isoformat()
    conn = get_conn()
    running = conn.execute("SELECT * FROM habit_experiment WHERE status = 'running'").fetchone()
    awaiting = [dict(r) for r in conn.execute(
        "SELECT * FROM habit_experiment WHERE status = 'resolved' ORDER BY resolved_on").fetchall()]
    evaluated = [dict(r) for r in conn.execute(
        "SELECT * FROM habit_experiment WHERE status = 'evaluated' AND evaluated_on >= ? ORDER BY evaluated_on DESC",
        (d30,)).fetchall()]
    week = _week_start(date_cls.fromisoformat(today))
    promoted = [dict(r) for r in conn.execute(
        """SELECT * FROM habit_experiment
           WHERE outcome = 'habit' AND evaluated_on >= ?""", (week,)).fetchall()]
    conn.close()
    return {'running': dict(running) if running else None,
            'awaiting': awaiting, 'evaluated': evaluated,
            'promoted_this_week': promoted}
