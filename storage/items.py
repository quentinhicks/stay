import sqlite3
from datetime import date as date_cls, datetime, timedelta

import day_plan

from .base import db, get_conn, read, read_one, write, row_of, insert, update, Refused
from .day_plans import _plan_edit_lines, _plan_placed, _plan_unplaced


def get_inbox_items():
    today = date_cls.today().isoformat()
    return read(
        '''SELECT * FROM inbox_item
           WHERE (defer_until IS NULL OR defer_until <= ?)
             AND status IS NULL
             AND kind = 'item'
           ORDER BY captured_at ASC, id ASC''',
        (today,))


_IN_A_LIST = 'EXISTS (SELECT 1 FROM ref_list rl WHERE rl.id = i.list_id)'
_IN_A_GROUPING = ('EXISTS (SELECT 1 FROM block_group_task gt JOIN block_group bg '
                  'ON bg.id = gt.group_id WHERE gt.item_id = i.id)')

_AVAILABLE = f"""i.status = 'active'
             AND (i.defer_until IS NULL OR i.defer_until <= ?)
             AND (i.after_id IS NULL
                  OR NOT EXISTS (SELECT 1 FROM inbox_item p WHERE p.id = i.after_id))
             AND NOT {_IN_A_LIST} AND NOT {_IN_A_GROUPING}"""


_DEFERRED = f"""i.kind = 'item' AND i.status = 'active'
             AND i.defer_until IS NOT NULL AND i.defer_until > ?
             AND NOT {_IN_A_LIST} AND NOT {_IN_A_GROUPING}"""


def _inherit_chain(conn):
    return {r['id']: (r['project_id'], r['deadline'], r['tags'])
            for r in conn.execute(
                'SELECT id, project_id, deadline, tags FROM inbox_item')}


def _walk_up(chain, item_id):
    best, tags, seen = None, [], set()
    cur = item_id
    while cur is not None and cur not in seen:
        seen.add(cur)
        node = chain.get(cur)
        if node is None:
            break
        parent, deadline, own = node
        if deadline and (best is None or deadline < best):
            best = deadline
        for t in (own or '').split():
            if t not in tags:
                tags.append(t)
        cur = parent
    return best, ' '.join(tags)


def _apply_inherited(conn, rows):
    chain = _inherit_chain(conn)
    for r in rows:
        r['effective_deadline'], r['effective_tags'] = _walk_up(chain, r['id'])
    return rows


def get_active_items_all():
    today = date_cls.today().isoformat()
    with db() as conn:
        rows = conn.execute(
            f'''SELECT i.*, a.name AS area_name
               FROM inbox_item i LEFT JOIN area a ON a.id = i.area_id
               WHERE {_AVAILABLE}
               ORDER BY i.captured_at DESC''',
            (today,)
        ).fetchall()
        return _apply_inherited(conn, [dict(r) for r in rows])


def get_map_items():
    with db() as conn:
        rows = conn.execute(
            f'''SELECT i.*, a.name AS area_name
               FROM inbox_item i
               LEFT JOIN area a ON a.id = i.area_id
               WHERE i.status IN ('active', 'waiting', 'on_hold') AND NOT {_IN_A_LIST}
                     AND NOT {_IN_A_GROUPING}
               ORDER BY a.name, i.id'''
        ).fetchall()
        return _apply_inherited(conn, [dict(r) for r in rows])


def get_inbox_item(id):
    with db() as conn:
        row = conn.execute(
            '''SELECT i.*, a.name AS area_name
               FROM inbox_item i LEFT JOIN area a ON a.id = i.area_id
               WHERE i.id = ?''', (id,)).fetchone()
        return _apply_inherited(conn, [dict(row)])[0] if row else None


def get_deferred_items():
    today = date_cls.today().isoformat()
    with db() as conn:
        rows = conn.execute(
            f'''SELECT i.*, a.name AS area_name,
                       p.content AS project_name
                FROM inbox_item i
                LEFT JOIN area a ON a.id = i.area_id
                LEFT JOIN inbox_item p ON p.id = i.project_id
                WHERE {_DEFERRED}
                ORDER BY i.defer_until, i.captured_at''',
            (today,)
        ).fetchall()
        return _apply_inherited(conn, [dict(r) for r in rows])


def push_item_to_tomorrow(id):
    tomorrow = (date_cls.today() + timedelta(days=1)).isoformat()
    write('UPDATE inbox_item SET defer_until = ?, pushed = pushed + 1 WHERE id = ?',
          (tomorrow, id))
    return read_one('SELECT * FROM inbox_item WHERE id = ?', (id,))


def get_area_projects(area_id):
    return read(
        '''SELECT * FROM inbox_item
           WHERE kind = 'project' AND area_id = ?
           ORDER BY captured_at ASC''',
        (area_id,))


def get_all_projects():
    with db() as conn:
        rows = conn.execute(
            '''WITH RECURSIVE tree(root, id) AS (
                   SELECT id, id FROM inbox_item WHERE kind = 'project'
                   UNION
                   SELECT t.root, i.id FROM inbox_item i JOIN tree t ON i.project_id = t.id
               )
               SELECT pr.*, a.name AS area_name,
                      (SELECT COUNT(*) FROM tree t JOIN inbox_item c ON c.id = t.id
                        WHERE t.root = pr.id AND c.status IN ('active', 'waiting')
                          AND c.kind = 'item') AS action_count
               FROM inbox_item pr
               LEFT JOIN area a ON a.id = pr.area_id
               WHERE pr.kind = 'project'
               ORDER BY a.name, pr.captured_at ASC'''
        ).fetchall()
        return _apply_inherited(conn, [dict(r) for r in rows])


def create_project(content, area_id=None):
    return insert('inbox_item', content=content, status='active', area_id=area_id or None, kind='project')


def project_tree(id):
    ''
    conn = get_conn()
    try:
        top = conn.execute('SELECT kind FROM inbox_item WHERE id = ?', (id,)).fetchone()
        if not top or top['kind'] != 'project':
            raise Refused('that project is gone')
        ids = [id]
        for i in ids:
            ids.extend(r['id'] for r in conn.execute(
                'SELECT id FROM inbox_item WHERE project_id = ? ORDER BY id', (i,)) if r['id'] not in ids)
        marks = ','.join('?' * len(ids))
        if (conn.execute(f"SELECT 1 FROM inbox_item WHERE status = 'occasion' AND id IN ({marks})", ids).fetchone()
                or conn.execute(f'SELECT 1 FROM recurring_task WHERE project_id IN ({marks})', ids).fetchone()):
            raise Refused('something that repeats adds to this project — change or delete that first, '
                             'or keep the actions')
        return ids
    finally:
        conn.close()


def delete_project(id, keep_actions=False):
    ''
    if keep_actions:
        top = get_inbox_item(id)
        if not top or top['kind'] != 'project':
            raise Refused('that project is gone')
        ids = [id]
    else:
        ids = project_tree(id)
    undo = [get_inbox_snapshot(i) for i in ids]
    with db() as conn:
        for i in ids:
            delete_inbox_item_conn(conn, i)
    return {'actions': len(ids) - 1, 'undo': undo}


def create_inbox_item(content, status=None, area_id=None, project_id=None, tags=None,
                      list_id=None, capture_key=None):
    conn = get_conn()
    if list_id is not None:
        err = _list_error(conn, list_id)
        if err:
            conn.close()
            raise Refused(err)
        status, project_id = 'active', None
    def keyed():
        row = conn.execute('SELECT * FROM inbox_item WHERE capture_key = ?',
                           (capture_key,)).fetchone()
        return dict(row) if row else None
    if capture_key:
        found = keyed()
        if found:
            conn.close()
            return found
    try:
        cur = conn.execute('INSERT INTO inbox_item (content, status, area_id, tags, list_id, capture_key) '
                           'VALUES (?, ?, ?, ?, ?, ?)',
                           (content, status, area_id or None, tags or '', list_id,
                            capture_key or None))
    except sqlite3.IntegrityError:
        conn.rollback()
        found = keyed() if capture_key else None
        conn.close()
        if found:
            return found
        raise
    row_id = cur.lastrowid
    conn.commit()
    row = conn.execute('SELECT * FROM inbox_item WHERE id = ?', (row_id,)).fetchone()
    conn.close()
    if project_id is not None:
        return update_inbox_item(row_id, project_id=project_id)
    return dict(row)


def delete_inbox_item(id):
    with db() as conn:
        conn.execute('''UPDATE inbox_item
                        SET project_id = (SELECT project_id FROM inbox_item WHERE id = ?)
                        WHERE project_id = ?''', (id, id))
        conn.execute('''UPDATE inbox_item
                        SET after_id = (SELECT after_id FROM inbox_item WHERE id = ?)
                        WHERE after_id = ?''', (id, id))
        conn.execute('DELETE FROM inbox_item WHERE id = ?', (id,))
        conn.execute('DELETE FROM engage_placement WHERE item_id = ?', (id,))
        _plan_edit_lines(conn, id, day_plan.strike_line)


def get_inbox_snapshot(id):
    with db() as conn:
        row = conn.execute('SELECT * FROM inbox_item WHERE id = ?', (id,)).fetchone()
        if not row:
            return None
        kids = [r['id'] for r in conn.execute(
            'SELECT id FROM inbox_item WHERE project_id = ?', (id,)).fetchall()]
        places = [dict(r) for r in conn.execute(
            'SELECT date, minute, anchor FROM engage_placement WHERE item_id = ?', (id,)).fetchall()]
        chain = [r['id'] for r in conn.execute(
            'SELECT id FROM inbox_item WHERE after_id = ?', (id,)).fetchall()]
        groups = [dict(r) for r in conn.execute(
            'SELECT group_id, position FROM block_group_task WHERE item_id = ?', (id,)).fetchall()]
    return {'row': dict(row), 'children': kids, 'placements': places, 'chain': chain,
            'groups': groups}


def restore_inbox_item(snap):
    row = dict(snap.get('row') or {})
    if not row.get('id'):
        return None
    with db() as conn:
        cols = [r['name'] for r in conn.execute('PRAGMA table_info(inbox_item)').fetchall()]
        keep = [c for c in cols if c in row]
        conn.execute(
            f"INSERT OR REPLACE INTO inbox_item ({', '.join(keep)}) VALUES ({', '.join('?' * len(keep))})",
            [row[c] for c in keep])
        for kid in snap.get('children') or []:
            conn.execute('UPDATE inbox_item SET project_id = ? WHERE id = ?', (row['id'], kid))
        conn.execute('DELETE FROM engage_placement WHERE item_id = ?', (row['id'],))
        for p in snap.get('placements') or []:
            conn.execute('INSERT OR REPLACE INTO engage_placement (date, item_id, minute, anchor) VALUES (?, ?, ?, ?)',
                         (p['date'], row['id'], p['minute'], p.get('anchor')))
        for cid in snap.get('chain') or []:
            conn.execute('UPDATE inbox_item SET after_id = ? WHERE id = ?', (row['id'], cid))
        if 'groups' in snap:
            conn.execute('DELETE FROM block_group_task WHERE item_id = ?', (row['id'],))
            for g in snap['groups'] or []:
                conn.execute('INSERT OR IGNORE INTO block_group_task (group_id, item_id, position) '
                             'SELECT id, ?, ? FROM block_group WHERE id = ?',
                             (row['id'], g.get('position') or 0, g['group_id']))
        _plan_edit_lines(conn, row['id'], day_plan.unstrike_line)
        out = conn.execute('SELECT * FROM inbox_item WHERE id = ?', (row['id'],)).fetchone()
        return dict(out)


def get_engage_placements(date):
    return read('SELECT * FROM engage_placement WHERE date = ? ORDER BY minute',
                (date,))


def get_engage_placements_from(date):
    return read('SELECT * FROM engage_placement WHERE date >= ? ORDER BY date, minute',
                (date,))


def get_placed_tasks(frm, to):
    return read(
        """SELECT p.date, p.minute, p.anchor, i.id, i.content
             FROM engage_placement p JOIN inbox_item i ON i.id = p.item_id
            WHERE p.date >= ? AND p.date <= ? AND i.status = 'active'
            ORDER BY p.date, p.minute, i.id""", (frm, to))


def set_engage_placement(date, item_id, minute, anchor=None):
    with db() as conn:
        row = conn.execute('SELECT body FROM day_plan WHERE date = ?', (date,)).fetchone()
        if row and any(t['id'] == item_id and t['owner']['start'] != minute
                       for t in day_plan.tasks_of(row['body'])[0]):
            _plan_unplaced(conn, date, item_id)
        conn.execute('INSERT OR REPLACE INTO engage_placement (date, item_id, minute, anchor) VALUES (?, ?, ?, ?)',
                     (date, item_id, minute, anchor or None))
        _plan_placed(conn, date, item_id)


def delete_engage_placement(date, item_id):
    with db() as conn:
        conn.execute('DELETE FROM engage_placement WHERE date = ? AND item_id = ?', (date, item_id))
        _plan_unplaced(conn, date, item_id)


def _list_error(conn, list_id, item_id=None):
    owner = conn.execute('SELECT kind FROM ref_list WHERE id = ?', (list_id,)).fetchone()
    if not owner or owner['kind'] != 'list':
        return 'only a list holds items'
    if item_id is not None:
        row = conn.execute('SELECT kind FROM inbox_item WHERE id = ?', (item_id,)).fetchone()
        if row and row['kind'] == 'project':
            return 'a project cannot go in a list'
    return None


ITEM_FIELDS = ('content', 'status', 'area_id', 'defer_until', 'project_id', 'tags', 'waiting_on', 'chase_on',
               'notes', 'pushed', 'started_at', 'deadline', 'after_id', 'on_projects', 'kind', 'entered_at',
               'sent_from', 'list_id', 'group_id')
_ITEM_KEPT = {
    'area_id': lambda v: v or None,
    'tags': lambda v: v or '',
    'notes': lambda v: v or '',
    'on_projects': lambda v: 1 if v else 0,
    'sent_from': lambda v: v if v in ('T', 'C') else None,
    'entered_at': lambda v: datetime.now().strftime('%Y-%m-%d %H:%M:%S') if v == 'now' else v,
}


def _loops(id, target, column):
    seen = set()
    while target is not None and target not in seen:
        if target == id:
            return True
        seen.add(target)
        row = row_of('inbox_item', target)
        target = row and row[column]
    return False


def update_inbox_item(id, **f):
    if f.pop('group_id', 0) is None:
        write('DELETE FROM block_group_task WHERE item_id = ?', (id,))
    was = row_of('inbox_item', id)
    if not was:
        return None
    if f.get('list_id') is not None:
        with db() as conn:
            err = _list_error(conn, f['list_id'], id)
        if err:
            raise Refused(err)
        f.update(project_id=None, on_projects=0)
    elif f.get('project_id') is not None or f.get('on_projects'):
        f['list_id'] = None
    if 'list_id' in f:
        if f['list_id'] is not None:
            f['from_list'] = None
        elif read_one(f'SELECT 1 FROM inbox_item i WHERE id = ? AND {_IN_A_LIST}', (id,)):
            f['from_list'] = was['list_id']
    for column in ('project_id', 'after_id'):
        if _loops(id, f.get(column), column):
            del f[column]
    if was['status'] == 'occasion':
        f.pop('status', None)
    if f.get('kind') != 'project' and (f.get('kind') != 'item' or read_one(
            'SELECT 1 FROM inbox_item WHERE project_id = ? LIMIT 1', (id,))):
        f.pop('kind', None)
    if f.get('project_id') is not None:
        project = update('inbox_item', f['project_id'], kind='project')
        if project:
            f['area_id'] = project['area_id']
    elif 'area_id' in f and 'project_id' not in f and was['project_id']:
        project = row_of('inbox_item', was['project_id'])
        if project and (f['area_id'] or None) != project['area_id']:
            f['project_id'] = None
    f = {k: _ITEM_KEPT[k](v) if k in _ITEM_KEPT else v for k, v in f.items()}
    if f:
        with db() as conn:
            conn.execute(f"UPDATE inbox_item SET {', '.join(k + ' = ?' for k in f)} WHERE id = ?", (*f.values(), id))
            if 'area_id' in f:
                conn.execute('''WITH RECURSIVE sub(sid) AS (
                                    SELECT id FROM inbox_item WHERE project_id = ?
                                    UNION
                                    SELECT i.id FROM inbox_item i JOIN sub ON i.project_id = sub.sid
                                )
                                UPDATE inbox_item SET area_id = ? WHERE id IN (SELECT sid FROM sub)''',
                             (id, f['area_id']))
            if (f.get('content') or '').strip():
                _plan_edit_lines(conn, id, lambda line: day_plan.rename_line(line, f['content'].strip()))
    return row_of('inbox_item', id)


def delete_inbox_item_conn(conn, id):
    conn.execute("""UPDATE inbox_item
                    SET project_id = (SELECT project_id FROM inbox_item WHERE id = ?)
                    WHERE project_id = ?""", (id, id))
    conn.execute("""UPDATE inbox_item
                    SET after_id = (SELECT after_id FROM inbox_item WHERE id = ?)
                    WHERE after_id = ?""", (id, id))
    conn.execute('DELETE FROM inbox_item WHERE id = ?', (id,))
    conn.execute('DELETE FROM engage_placement WHERE item_id = ?', (id,))
    _plan_edit_lines(conn, id, day_plan.strike_line)
