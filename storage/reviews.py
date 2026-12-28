import json
from datetime import date as date_cls, timedelta

from .base import get_conn
from .items import _DEFERRED


def _week_start(d=None):
    d = d or date_cls.today()
    return (d - timedelta(days=d.weekday())).isoformat()


def get_gtd_review(week_start_date=None):
    week = week_start_date or _week_start()
    conn = get_conn()
    row = conn.execute('SELECT * FROM gtd_review WHERE week_start_date = ?', (week,)).fetchone()
    if not row:
        conn.execute('INSERT INTO gtd_review (week_start_date) VALUES (?)', (week,))
        conn.commit()
        row = conn.execute('SELECT * FROM gtd_review WHERE week_start_date = ?', (week,)).fetchone()
    conn.close()
    out = dict(row)
    out['steps'] = json.loads(out['steps'] or '{}')
    return out


def finish_gtd_review(week_start_date, note=''):
    conn = get_conn()
    conn.execute('''UPDATE gtd_review SET completed_at = datetime('now','localtime'), note = ?
                    WHERE week_start_date = ?''', (note, week_start_date))
    conn.commit()
    conn.close()
    return get_gtd_review(week_start_date)


def get_gtd_review_counts():
    today = date_cls.today().isoformat()
    conn = get_conn()
    inbox = conn.execute(
        '''SELECT COUNT(*) n FROM inbox_item
           WHERE kind = 'item' AND status IS NULL
             AND (defer_until IS NULL OR defer_until <= ?)''', (today,)).fetchone()['n']
    someday = conn.execute(
        "SELECT COUNT(*) n FROM inbox_item WHERE kind = 'item' AND status = 'on_hold'").fetchone()['n']
    deferred = conn.execute(
        f'''SELECT COUNT(*) n FROM inbox_item i WHERE {_DEFERRED}''',
        (today,)).fetchone()['n']
    waiting_list = [dict(r) for r in conn.execute(
        '''SELECT i.id, i.content, i.captured_at, a.name AS area_name
           FROM inbox_item i LEFT JOIN area a ON a.id = i.area_id
           WHERE i.status = 'waiting'
           ORDER BY i.captured_at''').fetchall()]
    pushed_list = [dict(r) for r in conn.execute(
        '''SELECT i.id, i.content, i.pushed, a.name AS area_name
           FROM inbox_item i LEFT JOIN area a ON a.id = i.area_id
           WHERE i.status = 'active' AND i.pushed >= 3
           ORDER BY i.pushed DESC, i.content''').fetchall()]
    project_rows = [dict(r) for r in conn.execute(
        '''SELECT pr.id, pr.content, a.name AS area_name FROM inbox_item pr
           LEFT JOIN area a ON a.id = pr.area_id
           WHERE pr.kind = 'project' AND COALESCE(pr.status, 'active') = 'active'
           ORDER BY a.name, pr.content''').fetchall()]
    action_rows = conn.execute(
        '''WITH RECURSIVE tree(root, id) AS (
               SELECT id, id FROM inbox_item WHERE kind = 'project'
               UNION
               SELECT t.root, i.id FROM inbox_item i JOIN tree t ON i.project_id = t.id
           )
           SELECT t.root AS root_id, c.id, c.content, c.status, c.defer_until,
                  c.deadline, c.pushed
           FROM tree t JOIN inbox_item c ON c.id = t.id
           WHERE c.kind = 'item' AND c.status IN ('active', 'waiting')
           ORDER BY c.content''').fetchall()
    by_project = {}
    for r in action_rows:
        by_project.setdefault(r['root_id'], []).append(
            {k: r[k] for k in ('id', 'content', 'status', 'defer_until', 'deadline', 'pushed')})
    for p in project_rows:
        p['actions'] = by_project.get(p['id'], [])
    stalled = [{'id': p['id'], 'content': p['content'], 'area_name': p['area_name']}
               for p in project_rows if not p['actions']]
    projects = conn.execute(
        "SELECT COUNT(*) n FROM inbox_item WHERE kind = 'project'").fetchone()['n']
    conn.close()
    return {'inbox': inbox, 'someday': someday, 'deferred': deferred,
            'projects': projects, 'stalled': stalled,
            'project_list': project_rows,
            'waiting': len(waiting_list), 'waiting_list': waiting_list,
            'pushed_list': pushed_list}


def create_observation(data):
    conn = get_conn()
    cur = conn.execute(
        'INSERT INTO observation (kind, block_id, note, now_block) VALUES (?,?,?,?)',
        (data['kind'], data.get('block_id'), data.get('note', ''), data.get('now_block'))
    )
    row_id = cur.lastrowid
    conn.commit()
    row = conn.execute('SELECT * FROM observation WHERE id = ?', (row_id,)).fetchone()
    conn.close()
    return dict(row)


def get_observations(since=None):
    conn = get_conn()
    if since:
        rows = conn.execute(
            'SELECT * FROM observation WHERE captured_at >= ? ORDER BY captured_at DESC',
            (since,)
        ).fetchall()
    else:
        rows = conn.execute(
            'SELECT * FROM observation ORDER BY captured_at DESC LIMIT 100'
        ).fetchall()
    conn.close()
    return [dict(r) for r in rows]
