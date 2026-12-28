import sqlite3
from datetime import date as date_cls, datetime, timedelta

import day_plan

from .base import get_conn, _UNSET
from .areas import FILED_DOMAIN_SQL, filing_updates
from .day_plans import _plan_edit_lines, _plan_placed, _plan_unplaced
from .blocks import block_segments_for
from .calendar import get_gcal_events, _local_span


def get_inbox_items():
    today = date_cls.today().isoformat()
    conn = get_conn()
    rows = conn.execute(
        '''SELECT * FROM inbox_item
           WHERE (defer_until IS NULL OR defer_until <= ?)
             AND status IS NULL
             AND kind = 'item'
           ORDER BY captured_at ASC, id ASC''',
        (today,)
    ).fetchall()
    conn.close()
    return [dict(r) for r in rows]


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
        if 'filed_domain_id' in r:
            r['domain_id'] = r.pop('filed_domain_id')
    return rows


def get_active_items_all():
    today = date_cls.today().isoformat()
    conn = get_conn()
    rows = conn.execute(
        f'''SELECT i.*, {FILED_DOMAIN_SQL} AS filed_domain_id, a.name AS area_name
           FROM inbox_item i LEFT JOIN area a ON a.id = i.area_id
           WHERE {_AVAILABLE}
           ORDER BY i.captured_at DESC''',
        (today,)
    ).fetchall()
    out = _apply_inherited(conn, [dict(r) for r in rows])
    conn.close()
    return out


def get_active_items_for_domain(domain_id):
    today = date_cls.today().isoformat()
    conn = get_conn()
    rows = conn.execute(
        f'''SELECT i.*, {FILED_DOMAIN_SQL} AS filed_domain_id
           FROM inbox_item i LEFT JOIN area a ON a.id = i.area_id
           WHERE ({FILED_DOMAIN_SQL} = ? OR {FILED_DOMAIN_SQL} IS NULL) AND {_AVAILABLE}
           ORDER BY i.captured_at DESC''',
        (domain_id, today)
    ).fetchall()
    out = _apply_inherited(conn, [dict(r) for r in rows])
    conn.close()
    return out


def items_at_location(location_id, day=None):
    today = day or date_cls.today().isoformat()
    conn = get_conn()
    binds = {r['tag']: r['location_id'] for r in conn.execute(
        'SELECT tag, location_id FROM tag_location').fetchall()}
    rows = conn.execute(
        f'''SELECT i.*, a.name AS area_name, {FILED_DOMAIN_SQL} AS filed_domain_id
            FROM inbox_item i LEFT JOIN area a ON a.id = i.area_id
            WHERE {_AVAILABLE}
            ORDER BY i.captured_at DESC''',
        (today,)
    ).fetchall()
    out = _apply_inherited(conn, [dict(r) for r in rows])
    out = [r for r in out
           if len({binds[t] for t in (r['effective_tags'] or '').split() if t in binds}
                  ) == 1
           and location_id in {binds[t] for t in (r['effective_tags'] or '').split()
                               if t in binds}]
    conn.close()
    return out


def get_map_items():
    conn = get_conn()
    rows = conn.execute(
        f'''SELECT i.*, a.name AS area_name, {FILED_DOMAIN_SQL} AS filed_domain_id,
                  d.name AS domain_name
           FROM inbox_item i
           LEFT JOIN area a ON a.id = i.area_id
           LEFT JOIN domain d ON d.id = {FILED_DOMAIN_SQL}
           WHERE i.status IN ('active', 'waiting', 'on_hold') AND NOT {_IN_A_LIST}
                 AND NOT {_IN_A_GROUPING}
           ORDER BY d.name, a.name, i.id'''
    ).fetchall()
    out = _apply_inherited(conn, [dict(r) for r in rows])
    conn.close()
    return out


def get_inbox_item(id):
    conn = get_conn()
    row = conn.execute(
        f'''SELECT i.*, a.name AS area_name, {FILED_DOMAIN_SQL} AS filed_domain_id
           FROM inbox_item i LEFT JOIN area a ON a.id = i.area_id
           WHERE i.id = ?''', (id,)).fetchone()
    out = _apply_inherited(conn, [dict(row)])[0] if row else None
    conn.close()
    return out


def get_deferred_items():
    today = date_cls.today().isoformat()
    conn = get_conn()
    rows = conn.execute(
        f'''SELECT i.*, a.name AS area_name, {FILED_DOMAIN_SQL} AS filed_domain_id,
                   p.content AS project_name
            FROM inbox_item i
            LEFT JOIN area a ON a.id = i.area_id
            LEFT JOIN inbox_item p ON p.id = i.project_id
            WHERE {_DEFERRED}
            ORDER BY i.defer_until, i.captured_at''',
        (today,)
    ).fetchall()
    out = _apply_inherited(conn, [dict(r) for r in rows])
    conn.close()
    return out


def push_item_to_tomorrow(id):
    tomorrow = (date_cls.today() + timedelta(days=1)).isoformat()
    conn = get_conn()
    conn.execute('UPDATE inbox_item SET defer_until = ?, pushed = pushed + 1 WHERE id = ?',
                 (tomorrow, id))
    conn.commit()
    row = conn.execute('SELECT * FROM inbox_item WHERE id = ?', (id,)).fetchone()
    conn.close()
    return dict(row)


def get_area_projects(area_id):
    conn = get_conn()
    rows = conn.execute(
        '''SELECT * FROM inbox_item
           WHERE kind = 'project' AND area_id = ?
           ORDER BY captured_at ASC''',
        (area_id,)
    ).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def get_all_projects():
    conn = get_conn()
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
    out = _apply_inherited(conn, [dict(r) for r in rows])
    conn.close()
    return out


def create_project(content, area_id=None, domain_id=None):
    f = filing_updates(area_id, domain_id)
    conn = get_conn()
    cur = conn.execute(
        '''INSERT INTO inbox_item (content, status, area_id, domain_id, kind)
           VALUES (?, 'active', ?, ?, 'project')''',
        (content, f['area_id'], f['domain_id'])
    )
    row_id = cur.lastrowid
    conn.commit()
    row = conn.execute('SELECT * FROM inbox_item WHERE id = ?', (row_id,)).fetchone()
    conn.close()
    return dict(row)


def project_tree(id):
    ''
    conn = get_conn()
    try:
        top = conn.execute('SELECT kind FROM inbox_item WHERE id = ?', (id,)).fetchone()
        if not top or top['kind'] != 'project':
            raise ValueError('that project is gone')
        ids = [id]
        for i in ids:
            ids.extend(r['id'] for r in conn.execute(
                'SELECT id FROM inbox_item WHERE project_id = ? ORDER BY id', (i,)) if r['id'] not in ids)
        marks = ','.join('?' * len(ids))
        if (conn.execute(f"SELECT 1 FROM inbox_item WHERE status = 'occasion' AND id IN ({marks})", ids).fetchone()
                or conn.execute(f'SELECT 1 FROM recurring_task WHERE project_id IN ({marks})', ids).fetchone()):
            raise ValueError('something that repeats adds to this project — change or delete that first, '
                             'or keep the actions')
        return ids
    finally:
        conn.close()


def delete_project(id, keep_actions=False):
    ''
    if keep_actions:
        top = get_inbox_item(id)
        if not top or top['kind'] != 'project':
            raise ValueError('that project is gone')
        ids = [id]
    else:
        ids = project_tree(id)
    undo = [get_inbox_snapshot(i) for i in ids]
    conn = get_conn()
    for i in ids:
        delete_inbox_item_conn(conn, i)
    conn.commit()
    conn.close()
    return {'actions': len(ids) - 1, 'undo': undo}


def create_inbox_item(content, status=None, area_id=None, project_id=None, tags=None,
                      domain_id=None, list_id=None, capture_key=None):
    f = filing_updates(area_id, domain_id)
    conn = get_conn()
    if list_id is not None:
        err = _list_error(conn, list_id)
        if err:
            conn.close()
            raise ValueError(err)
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
        cur = conn.execute('INSERT INTO inbox_item (content, status, area_id, domain_id, tags, list_id, capture_key) '
                           'VALUES (?, ?, ?, ?, ?, ?, ?)',
                           (content, status, f['area_id'], f['domain_id'], tags or '', list_id,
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
    conn = get_conn()
    conn.execute('''UPDATE inbox_item
                    SET project_id = (SELECT project_id FROM inbox_item WHERE id = ?)
                    WHERE project_id = ?''', (id, id))
    conn.execute('''UPDATE inbox_item
                    SET after_id = (SELECT after_id FROM inbox_item WHERE id = ?)
                    WHERE after_id = ?''', (id, id))
    conn.execute('DELETE FROM inbox_item WHERE id = ?', (id,))
    conn.execute('DELETE FROM engage_placement WHERE item_id = ?', (id,))
    _plan_edit_lines(conn, id, day_plan.strike_line)
    conn.commit()
    conn.close()


def get_inbox_snapshot(id):
    conn = get_conn()
    row = conn.execute('SELECT * FROM inbox_item WHERE id = ?', (id,)).fetchone()
    if not row:
        conn.close()
        return None
    kids = [r['id'] for r in conn.execute(
        'SELECT id FROM inbox_item WHERE project_id = ?', (id,)).fetchall()]
    places = [dict(r) for r in conn.execute(
        'SELECT date, minute, anchor FROM engage_placement WHERE item_id = ?', (id,)).fetchall()]
    chain = [r['id'] for r in conn.execute(
        'SELECT id FROM inbox_item WHERE after_id = ?', (id,)).fetchall()]
    groups = [dict(r) for r in conn.execute(
        'SELECT group_id, position FROM block_group_task WHERE item_id = ?', (id,)).fetchall()]
    conn.close()
    return {'row': dict(row), 'children': kids, 'placements': places, 'chain': chain,
            'groups': groups}


def restore_inbox_item(snap):
    row = dict(snap.get('row') or {})
    if not row.get('id'):
        return None
    conn = get_conn()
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
    conn.commit()
    out = conn.execute('SELECT * FROM inbox_item WHERE id = ?', (row['id'],)).fetchone()
    conn.close()
    return dict(out)


def restore_routine_item(row):
    conn = get_conn()
    conn.execute('''INSERT OR REPLACE INTO routine_item (id, area_id, content, position, done_date)
                    VALUES (?, ?, ?, ?, ?)''',
                 (row['id'], row['area_id'], row['content'], row.get('position', 0),
                  row.get('done_date')))
    conn.commit()
    out = conn.execute('SELECT * FROM routine_item WHERE id = ?', (row['id'],)).fetchone()
    conn.close()
    return dict(out) if out else None


def get_engage_placements(date):
    conn = get_conn()
    rows = conn.execute('SELECT * FROM engage_placement WHERE date = ? ORDER BY minute',
                        (date,)).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def get_engage_placements_from(date):
    conn = get_conn()
    rows = conn.execute('SELECT * FROM engage_placement WHERE date >= ? ORDER BY date, minute',
                        (date,)).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def get_placed_tasks(frm, to):
    conn = get_conn()
    rows = conn.execute(
        """SELECT p.date, p.minute, p.anchor, i.id, i.content
             FROM engage_placement p JOIN inbox_item i ON i.id = p.item_id
            WHERE p.date >= ? AND p.date <= ? AND i.status = 'active'
            ORDER BY p.date, p.minute, i.id""", (frm, to)).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def set_engage_placement(date, item_id, minute, anchor=None):
    conn = get_conn()
    row = conn.execute('SELECT body FROM day_plan WHERE date = ?', (date,)).fetchone()
    if row and any(t['id'] == item_id and t['owner']['start'] != minute
                   for t in day_plan.tasks_of(row['body'])[0]):
        _plan_unplaced(conn, date, item_id)
    conn.execute('INSERT OR REPLACE INTO engage_placement (date, item_id, minute, anchor) VALUES (?, ?, ?, ?)',
                 (date, item_id, minute, anchor or None))
    _plan_placed(conn, date, item_id)
    conn.commit()
    conn.close()


def delete_engage_placement(date, item_id):
    conn = get_conn()
    conn.execute('DELETE FROM engage_placement WHERE date = ? AND item_id = ?', (date, item_id))
    _plan_unplaced(conn, date, item_id)
    conn.commit()
    conn.close()


def get_engage_day():
    today = date_cls.today()
    today_str = today.isoformat()
    conn = get_conn()
    routine_areas = {r['id']: r['name'] for r in conn.execute(
        "SELECT id, name FROM area WHERE type = 'routine'").fetchall()}
    rows = []
    groups = {}

    for seg in block_segments_for(today_str):
        if seg['area_id'] in routine_areas:
            g = groups.get(seg['area_id'])
            if g:
                g['start'] = min(g['start'], seg['start'])
                g['end'] = max(g['end'], seg['end'])
            else:
                groups[seg['area_id']] = {'kind': 'routine', 'area_id': seg['area_id'],
                                          'label': routine_areas[seg['area_id']],
                                          'start': seg['start'], 'end': seg['end']}
        else:
            rows.append({'kind': 'block', 'label': seg['label'],
                         'start': seg['start'], 'end': seg['end']})
    rows.extend(groups.values())

    for e in get_gcal_events():
        span = None if e['allday'] or e['plan_covered'] else _local_span(e['start'], e['end'])
        if not span or span[0] != today_str:
            continue
        rows.append({'kind': 'event', 'label': e['summary'], 'start': span[1], 'end': span[2]})

    routine_items = [dict(r) for r in conn.execute(
        'SELECT * FROM routine_item ORDER BY area_id, position, id').fetchall()]
    placed = [dict(r) for r in conn.execute(
        '''SELECT i.id, i.content, ep.minute FROM engage_placement ep
           JOIN inbox_item i ON i.id = ep.item_id
           WHERE ep.date = ? AND i.status = 'active'
           ORDER BY ep.minute''', (today_str,)).fetchall()]
    conn.close()
    rows.sort(key=lambda r: r['start'])
    return {'date': today_str, 'rows': rows,
            'routine_items': routine_items, 'placed': placed}


def get_routine_items():
    conn = get_conn()
    rows = conn.execute('SELECT * FROM routine_item ORDER BY area_id, position, id').fetchall()
    conn.close()
    return [dict(r) for r in rows]


def create_routine_item(area_id, content):
    conn = get_conn()
    row = conn.execute('SELECT COALESCE(MAX(position), 0) + 1 AS p FROM routine_item WHERE area_id = ?',
                       (area_id,)).fetchone()
    cur = conn.execute('INSERT INTO routine_item (area_id, content, position) VALUES (?, ?, ?)',
                       (area_id, content, row['p']))
    row_id = cur.lastrowid
    conn.commit()
    out = conn.execute('SELECT * FROM routine_item WHERE id = ?', (row_id,)).fetchone()
    conn.close()
    return dict(out)


def update_routine_item(id, content=None, done=None):
    conn = get_conn()
    if content is not None:
        conn.execute('UPDATE routine_item SET content = ? WHERE id = ?', (content, id))
    if done is not None:
        done_date = date_cls.today().isoformat() if done else None
        conn.execute('UPDATE routine_item SET done_date = ? WHERE id = ?', (done_date, id))
    conn.commit()
    row = conn.execute('SELECT * FROM routine_item WHERE id = ?', (id,)).fetchone()
    conn.close()
    return dict(row) if row else None


def delete_routine_item(id):
    conn = get_conn()
    conn.execute('DELETE FROM routine_item WHERE id = ?', (id,))
    conn.commit()
    conn.close()


def _list_error(conn, list_id, item_id=None):
    owner = conn.execute('SELECT kind FROM ref_list WHERE id = ?', (list_id,)).fetchone()
    if not owner or owner['kind'] != 'list':
        return 'only a list holds items'
    if item_id is not None:
        row = conn.execute('SELECT kind FROM inbox_item WHERE id = ?', (item_id,)).fetchone()
        if row and row['kind'] == 'project':
            return 'a project cannot go in a list'
    return None


def update_inbox_item(id, content=_UNSET, status=_UNSET, area_id=_UNSET, defer_until=_UNSET,
                      project_id=_UNSET, tags=_UNSET, waiting_on=_UNSET, chase_on=_UNSET,
                      notes=_UNSET, pushed=_UNSET, started_at=_UNSET, deadline=_UNSET,
                      after_id=_UNSET, domain_id=_UNSET, on_projects=_UNSET, kind=_UNSET,
                      entered_at=_UNSET, sent_from=_UNSET, list_id=_UNSET, group_id=_UNSET):
    if group_id is None:
        conn = get_conn()
        conn.execute('DELETE FROM block_group_task WHERE item_id = ?', (id,))
        conn.commit()
        conn.close()
    if list_id is not _UNSET and list_id is not None:
        conn = get_conn()
        err = _list_error(conn, list_id, id)
        conn.close()
        if err:
            raise ValueError(err)
        project_id, on_projects = None, 0
    elif (project_id is not _UNSET and project_id is not None) or (on_projects is not _UNSET and on_projects):
        list_id = None
    if project_id is not _UNSET and project_id is not None:
        conn = get_conn()
        cur, seen = project_id, set()
        while cur is not None and cur != id and cur not in seen:
            seen.add(cur)
            row = conn.execute('SELECT project_id FROM inbox_item WHERE id = ?', (cur,)).fetchone()
            cur = row['project_id'] if row else None
        conn.close()
        if cur == id:
            project_id = _UNSET
    if status is not _UNSET:
        conn = get_conn()
        row = conn.execute('SELECT status FROM inbox_item WHERE id = ?', (id,)).fetchone()
        conn.close()
        if row and row['status'] == 'occasion' and status != 'occasion':
            status = _UNSET
    updates = {}
    if content is not _UNSET:
        updates['content'] = content
    if status is not _UNSET:
        updates['status'] = status
    if area_id is not _UNSET and area_id:
        updates.update(filing_updates(area_id=area_id))
    elif domain_id is not _UNSET and domain_id:
        updates.update(filing_updates(domain_id=domain_id))
    else:
        if area_id is not _UNSET:
            updates['area_id'] = None
        if domain_id is not _UNSET:
            updates['domain_id'] = None
    if defer_until is not _UNSET:
        updates['defer_until'] = defer_until
    if tags is not _UNSET:
        updates['tags'] = tags or ''
    if waiting_on is not _UNSET:
        updates['waiting_on'] = waiting_on
    if chase_on is not _UNSET:
        updates['chase_on'] = chase_on
    if notes is not _UNSET:
        updates['notes'] = notes or ''
    if pushed is not _UNSET:
        updates['pushed'] = pushed
    if started_at is not _UNSET:
        updates['started_at'] = started_at
    if entered_at is not _UNSET:
        updates['entered_at'] = (datetime.now().strftime('%Y-%m-%d %H:%M:%S')
                                 if entered_at == 'now' else entered_at)
    if deadline is not _UNSET:
        updates['deadline'] = deadline
    if on_projects is not _UNSET:
        updates['on_projects'] = 1 if on_projects else 0
    if sent_from is not _UNSET:
        updates['sent_from'] = sent_from if sent_from in ('T', 'C') else None
    if list_id is not _UNSET:
        updates['list_id'] = list_id
    if kind in ('item', 'project'):
        conn = get_conn()
        holds = conn.execute('SELECT 1 FROM inbox_item WHERE project_id = ? LIMIT 1',
                             (id,)).fetchone()
        conn.close()
        if kind == 'project' or not holds:
            updates['kind'] = kind
    if after_id is not _UNSET:
        ok = True
        if after_id is not None:
            conn = get_conn()
            cur, seen = after_id, set()
            while cur is not None and cur not in seen:
                if cur == id:
                    ok = False
                    break
                seen.add(cur)
                row = conn.execute('SELECT after_id FROM inbox_item WHERE id = ?', (cur,)).fetchone()
                cur = row['after_id'] if row else None
            conn.close()
        if ok:
            updates['after_id'] = after_id
    if project_id is not _UNSET:
        updates['project_id'] = project_id
        if project_id is not None:
            conn = get_conn()
            conn.execute("UPDATE inbox_item SET kind = 'project' WHERE id = ?", (project_id,))
            conn.commit()
            conn.close()
        if project_id is not None:
            conn = get_conn()
            row = conn.execute('SELECT area_id, domain_id FROM inbox_item WHERE id = ?',
                               (project_id,)).fetchone()
            conn.close()
            if row:
                updates['area_id'] = row['area_id']
                updates['domain_id'] = row['domain_id']
    elif 'area_id' in updates or 'domain_id' in updates:
        conn = get_conn()
        row = conn.execute(
            '''SELECT i.area_id, i.domain_id, p.area_id AS parent_area,
                      p.domain_id AS parent_domain FROM inbox_item i
               JOIN inbox_item p ON p.id = i.project_id WHERE i.id = ?''', (id,)
        ).fetchone()
        conn.close()
        if row:
            landing = (updates.get('area_id', row['area_id']),
                       updates.get('domain_id', row['domain_id']))
            if landing != (row['parent_area'], row['parent_domain']):
                updates['project_id'] = None
    if not updates:
        conn = get_conn()
        row = conn.execute('SELECT * FROM inbox_item WHERE id = ?', (id,)).fetchone()
        conn.close()
        return dict(row)
    fields = ', '.join(f'{k} = ?' for k in updates)
    values = list(updates.values()) + [id]
    conn = get_conn()
    conn.execute(f'UPDATE inbox_item SET {fields} WHERE id = ?', values)
    if 'area_id' in updates or 'domain_id' in updates:
        conn.execute('''WITH RECURSIVE sub(sid) AS (
                            SELECT id FROM inbox_item WHERE project_id = ?
                            UNION
                            SELECT i.id FROM inbox_item i JOIN sub ON i.project_id = sub.sid
                        )
                        UPDATE inbox_item
                        SET area_id = (SELECT area_id FROM inbox_item WHERE id = ?),
                            domain_id = (SELECT domain_id FROM inbox_item WHERE id = ?)
                        WHERE id IN (SELECT sid FROM sub)''',
                     (id, id, id))
    if 'content' in updates and (content or '').strip():
        _plan_edit_lines(conn, id, lambda line: day_plan.rename_line(line, content.strip()))
    conn.commit()
    row = conn.execute('SELECT * FROM inbox_item WHERE id = ?', (id,)).fetchone()
    conn.close()
    return dict(row) if row else None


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


def get_inbox_items_like(pattern, deadline):
    conn = get_conn()
    rows = conn.execute(
        "SELECT id, content FROM inbox_item WHERE content LIKE ? AND deadline = ?"
        " AND status = 'active' ORDER BY id",
        (pattern, deadline)).fetchall()
    conn.close()
    return [dict(r) for r in rows]
