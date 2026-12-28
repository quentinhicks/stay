from datetime import date as date_cls, datetime, timedelta

import recurrence

from .base import get_conn, own_copy
from .areas import filing_updates


RRULE_EPOCH = date_cls(2001, 1, 1)


def _recurring_due(task, today):
    rule = task.get('rrule') if hasattr(task, 'get') else None
    if rule:
        anchor = date_cls.fromisoformat(task['anchor_date']) if task.get('anchor_date') else RRULE_EPOCH
        return recurrence.occurs_on(rule, anchor, today)
    anchor = date_cls.fromisoformat(task['anchor_date'])
    if today < anchor:
        return False
    interval = max(1, task['interval'] or 1)
    if task['kind'] == 'every_n_days':
        return (today - anchor).days % interval == 0
    if task['kind'] == 'weekly':
        if str(today.weekday()) not in (task['days_of_week'] or ''):
            return False
        epoch = date_cls(2001, 1, 1)
        weeks = (today - epoch).days // 7 - (anchor - epoch).days // 7
        return weeks % interval == 0
    months = (today.year - anchor.year) * 12 + (today.month - anchor.month)
    if months % interval != 0:
        return False
    if task['kind'] == 'monthly_nth':
        return today.weekday() == task['weekday'] and (today.day - 1) // 7 + 1 == task['nth']
    next_month = date_cls(today.year + (today.month == 12), today.month % 12 + 1, 1)
    last_dom = (next_month - timedelta(days=1)).day
    return today.day == min(anchor.day, last_dom)


TAX_PROJECT = {
    'name': 'Pay my taxes',
    'start_md': (2, 1),
    'deadline_md': '04-15',
    'notes': ('Every form should have arrived by 31 January (W-2s, 1099s, '
              '1098-T, brokerage statements). Due 15 April.\n\n'
              'Next action is usually: collect the documents into one place.'),
}


def _seed_tax_project(conn):
    if own_copy():
        return
    if conn.execute("SELECT 1 FROM setting WHERE key = 'tax_project_seeded'").fetchone():
        return
    month, dom = TAX_PROJECT['start_md']
    today = date_cls.today()
    year = today.year if (today.month, today.day) <= (month, dom) else today.year + 1
    conn.execute(
        '''INSERT INTO recurring_task
             (name, area_id, kind, days_of_week, nth, weekday, interval, anchor_date,
              spawn, deadline_md, notes)
           VALUES (?, NULL, 'monthly_date', NULL, NULL, NULL, 12, ?, 'project', ?, ?)''',
        (TAX_PROJECT['name'], date_cls(year, month, dom).isoformat(),
         TAX_PROJECT['deadline_md'], TAX_PROJECT['notes']))
    conn.execute("INSERT OR REPLACE INTO setting (key, value) VALUES ('tax_project_seeded', ?)",
                 (date_cls(year, month, dom).isoformat(),))
    conn.commit()
    print('recurring: seeded the "%s" project, first %s' % (
        TAX_PROJECT['name'], date_cls(year, month, dom).isoformat()))


def _md_on_or_after(md, day):
    if not md:
        return None
    try:
        month, dom = [int(x) for x in str(md).split('-')]
    except ValueError:
        return None
    for year in (day.year, day.year + 1, day.year + 2):
        try:
            d = date_cls(year, month, dom)
        except ValueError:
            try:
                d = date_cls(year, month, dom - 1) + timedelta(days=1)
            except ValueError:
                return None
        if d >= day:
            return d.isoformat()
    return None


def clear_stale_started():
    today = date_cls.today()
    conn = get_conn()
    stale = []
    for r in conn.execute('SELECT id, started_at FROM inbox_item WHERE started_at IS NOT NULL'):
        try:
            stamp = datetime.fromisoformat(r['started_at'])
        except ValueError:
            continue
        if stamp.tzinfo is not None:
            stamp = stamp.astimezone()
        if stamp.date() < today:
            stale.append((r['id'],))
    if stale:
        conn.executemany('UPDATE inbox_item SET started_at = NULL WHERE id = ?', stale)
        conn.commit()
    conn.close()


def seed_recurring_tasks():
    today = date_cls.today()
    today_str = today.isoformat()
    conn = get_conn()
    tasks = [dict(r) for r in conn.execute('SELECT * FROM recurring_task WHERE active = 1').fetchall()]
    for t in tasks:
        if t['last_seeded'] == today_str or not _recurring_due(t, today):
            continue
        live = conn.execute('SELECT 1 FROM inbox_item WHERE recurring_task_id = ?', (t['id'],)).fetchone()
        if not live:
            project = t.get('spawn') == 'project'
            conn.execute(
                '''INSERT INTO inbox_item
                     (content, status, kind, area_id, domain_id, project_id,
                      recurring_task_id, deadline, notes)
                   VALUES (?, 'active', ?, ?, ?, ?, ?, ?, ?)''',
                (t['name'], 'project' if project else 'item', t['area_id'],
                 t['domain_id'], t['project_id'], t['id'],
                 _md_on_or_after(t.get('deadline_md'), today), t.get('notes') or '')
            )
        conn.execute('UPDATE recurring_task SET last_seeded = ? WHERE id = ?', (today_str, t['id']))
    conn.commit()
    conn.close()


def get_recurring_tasks():
    conn = get_conn()
    rows = conn.execute('SELECT * FROM recurring_task ORDER BY active DESC, name').fetchall()
    conn.close()
    return [dict(r) for r in rows]


def create_recurring_task(name, area_id, kind, days_of_week, nth, weekday, interval, anchor_date,
                          project_id=None, spawn='item', deadline_md=None, notes=None,
                          domain_id=None):
    f = filing_updates(area_id, domain_id)
    conn = get_conn()
    cur = conn.execute(
        '''INSERT INTO recurring_task (name, area_id, domain_id, kind, days_of_week, nth,
                                       weekday, interval, anchor_date, project_id, spawn,
                                       deadline_md, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)''',
        (name, f['area_id'], f['domain_id'], kind, days_of_week, nth, weekday, interval,
         anchor_date, project_id,
         'project' if spawn == 'project' else 'item', deadline_md or None, notes or None)
    )
    row_id = cur.lastrowid
    conn.commit()
    row = conn.execute('SELECT * FROM recurring_task WHERE id = ?', (row_id,)).fetchone()
    conn.close()
    return dict(row)


RECURRING_FIELDS = ('name', 'area_id', 'domain_id', 'kind', 'days_of_week', 'nth', 'weekday',
                    'interval', 'anchor_date', 'project_id', 'spawn', 'deadline_md',
                    'notes', 'active')


def update_recurring_task(id, **fields):
    if fields.get('area_id') or fields.get('domain_id'):
        fields.update(filing_updates(fields.get('area_id'), fields.get('domain_id')))
    sets, params = [], []
    for key in RECURRING_FIELDS:
        if key not in fields:
            continue
        value = fields[key]
        if key == 'active':
            value = 1 if value else 0
        sets.append('%s = ?' % key)
        params.append(value)
    conn = get_conn()
    if sets:
        conn.execute('UPDATE recurring_task SET %s WHERE id = ?' % ', '.join(sets),
                     params + [id])
        conn.commit()
    row = conn.execute('SELECT * FROM recurring_task WHERE id = ?', (id,)).fetchone()
    conn.close()
    return dict(row) if row else None


def delete_recurring_task(id):
    conn = get_conn()
    conn.execute('DELETE FROM recurring_task WHERE id = ?', (id,))
    conn.commit()
    conn.close()


def step_due_on(step, day):
    rule = step.get('rrule')
    if rule:
        ds = step.get('dtstart')
        return recurrence.occurs_on(rule, date_cls.fromisoformat(ds) if ds else RRULE_EPOCH, day)
    dow = step.get('days_of_week')
    return not dow or str(day.weekday()) in dow
