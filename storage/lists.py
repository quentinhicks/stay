import re

from .base import get_conn, Stale, _UNSET
from .areas import FILED_DOMAIN_SQL
from .items import (_apply_inherited, create_inbox_item, create_project, delete_inbox_item_conn,
                    get_inbox_item, get_inbox_snapshot, _IN_A_LIST, _list_error, restore_inbox_item)


def get_ref_lists():
    conn = get_conn()
    lists = [dict(r) for r in conn.execute(
        'SELECT * FROM ref_list ORDER BY position, id').fetchall()]
    items = _apply_inherited(conn, [dict(r) for r in conn.execute(
        f'''SELECT i.*, {FILED_DOMAIN_SQL} AS filed_domain_id, a.name AS area_name,
                   (SELECT MIN(p.id) FROM inbox_item p
                    WHERE p.from_item_id = i.id AND p.kind = 'project') AS started_project_id
            FROM inbox_item i LEFT JOIN area a ON a.id = i.area_id
            WHERE {_IN_A_LIST}
            ORDER BY COALESCE(i.entered_at, i.captured_at), i.id''').fetchall()])
    for l in lists:
        l['items'] = [i for i in items if i['list_id'] == l['id']]
    conn.close()
    return lists


REF_KINDS = ('dir', 'list', 'doc')


def _ref_parent_error(conn, parent_id, moving_id=None):
    if not parent_id:
        return None
    seen = set()
    cur = parent_id
    while cur:
        if cur == moving_id or cur in seen:
            return 'a directory cannot go inside itself'
        seen.add(cur)
        row = conn.execute('SELECT kind, parent_id FROM ref_list WHERE id = ?', (cur,)).fetchone()
        if not row:
            return 'no such directory'
        if cur == parent_id and row['kind'] != 'dir':
            return 'only a directory can hold lists and documents'
        cur = row['parent_id']
    return None


def create_ref_list(name, parent_id=None, kind='list', body=''):
    if kind not in REF_KINDS:
        raise ValueError('kind must be dir, list or doc')
    conn = get_conn()
    err = _ref_parent_error(conn, parent_id)
    if err:
        conn.close()
        raise ValueError(err)
    row = conn.execute('SELECT COALESCE(MAX(position), 0) + 1 AS p FROM ref_list').fetchone()
    cur = conn.execute('INSERT INTO ref_list (name, position, parent_id, kind, body) VALUES (?, ?, ?, ?, ?)',
                       (name, row['p'], parent_id or None, kind, body or ''))
    out = conn.execute('SELECT * FROM ref_list WHERE id = ?', (cur.lastrowid,)).fetchone()
    conn.commit()
    conn.close()
    d = dict(out)
    d['items'] = []
    return d


def update_ref_list(id, name=None, body=None, parent_id=_UNSET, base=None):
    conn = get_conn()
    if body is not None and base is not None:
        hit = conn.execute("UPDATE ref_list SET body = ? WHERE id = ? AND kind = 'doc' "
                           "AND COALESCE(body, '') = ?", (body, id, base)).rowcount
        if not hit:
            row = conn.execute("SELECT body FROM ref_list WHERE id = ? AND kind = 'doc'", (id,)).fetchone()
            conn.close()
            raise Stale(row['body'] or '' if row else None)
        body = None
    if parent_id is not _UNSET:
        err = _ref_parent_error(conn, parent_id, moving_id=id)
        if err:
            conn.close()
            raise ValueError(err)
        conn.execute('UPDATE ref_list SET parent_id = ? WHERE id = ?', (parent_id or None, id))
    if name is not None:
        conn.execute('UPDATE ref_list SET name = ? WHERE id = ?', (name, id))
    if body is not None:
        conn.execute("UPDATE ref_list SET body = ? WHERE id = ? AND kind = 'doc'", (body, id))
    conn.commit()
    row = conn.execute('SELECT * FROM ref_list WHERE id = ?', (id,)).fetchone()
    conn.close()
    return dict(row) if row else None


def append_ref_doc(id, text):
    conn = get_conn()
    row = conn.execute('SELECT kind, body FROM ref_list WHERE id = ?', (id,)).fetchone()
    if not row or row['kind'] != 'doc':
        conn.close()
        raise ValueError('only a document can be added to this way')
    prev = (row['body'] or '').rstrip()
    conn.execute('UPDATE ref_list SET body = ? WHERE id = ?',
                 ((prev + '\n\n' if prev else '') + text, id))
    conn.commit()
    out = conn.execute('SELECT * FROM ref_list WHERE id = ?', (id,)).fetchone()
    conn.close()
    return dict(out)


def delete_ref_list(id):
    conn = get_conn()
    row = conn.execute('SELECT parent_id FROM ref_list WHERE id = ?', (id,)).fetchone()
    conn.execute('UPDATE ref_list SET parent_id = ? WHERE parent_id = ?',
                 (row['parent_id'] if row else None, id))
    for r in conn.execute('SELECT id FROM inbox_item WHERE list_id = ?', (id,)).fetchall():
        delete_inbox_item_conn(conn, r['id'])
    conn.execute('DELETE FROM ref_item WHERE list_id = ?', (id,))
    conn.execute('DELETE FROM ref_list WHERE id = ?', (id,))
    conn.commit()
    conn.close()


def delete_refs(ids, contents=False):
    conn = get_conn()
    rows = {r['id']: dict(r) for r in conn.execute('SELECT * FROM ref_list').fetchall()}
    gone = [i for i in dict.fromkeys(ids) if i in rows]
    if contents:
        for i in gone:
            gone.extend(k for k, row in rows.items() if row['parent_id'] == i and k not in gone)
    moved = [{'id': k, 'parent_id': row['parent_id']} for k, row in rows.items()
             if row['parent_id'] in gone and k not in gone]
    marks = ', '.join('?' * len(gone))
    item_ids = [r['id'] for r in conn.execute(
        f'SELECT id FROM inbox_item WHERE list_id IN ({marks})', gone).fetchall()]
    snap = {'lists': [rows[i] for i in gone], 'moved': moved,
            'items': [get_inbox_snapshot(i) for i in item_ids]}
    for m in moved:
        to = m['parent_id']
        while to in gone:
            to = rows[to]['parent_id'] if to in rows else None
        conn.execute('UPDATE ref_list SET parent_id = ? WHERE id = ?', (to, m['id']))
    for i in item_ids:
        delete_inbox_item_conn(conn, i)
    conn.execute(f'DELETE FROM ref_item WHERE list_id IN ({marks})', gone)
    conn.execute(f'DELETE FROM ref_list WHERE id IN ({marks})', gone)
    conn.commit()
    conn.close()
    return snap


def restore_refs(snap):
    conn = get_conn()
    cols = [r['name'] for r in conn.execute('PRAGMA table_info(ref_list)').fetchall()]
    for row in snap.get('lists') or []:
        keep = [c for c in cols if c in row]
        conn.execute(f"INSERT OR REPLACE INTO ref_list ({', '.join(keep)}) "
                     f"VALUES ({', '.join('?' * len(keep))})", [row[c] for c in keep])
    for m in snap.get('moved') or []:
        conn.execute('UPDATE ref_list SET parent_id = ? WHERE id = ?', (m['parent_id'], m['id']))
    conn.execute('''UPDATE ref_list SET parent_id = NULL WHERE parent_id IS NOT NULL
                    AND parent_id NOT IN (SELECT id FROM ref_list)''')
    conn.commit()
    conn.close()
    for item in snap.get('items') or []:
        restore_inbox_item(item)


def start_project_from_item(id):
    item = get_inbox_item(id)
    if not item or not item.get('list_id') or item['kind'] == 'project':
        raise ValueError('only an item in a list can start a project')
    conn = get_conn()
    row = conn.execute("SELECT * FROM inbox_item WHERE from_item_id = ? AND kind = 'project'",
                       (id,)).fetchone()
    conn.close()
    if row:
        return {'project': dict(row), 'plan': None}
    name = re.sub(r'https?://\S+', '', item['content']).strip(' :-\n\t') or item['content']
    project = create_project(name, item.get('area_id'), item.get('domain_id'))
    conn = get_conn()
    conn.execute('UPDATE inbox_item SET from_item_id = ? WHERE id = ?', (id, project['id']))
    conn.commit()
    conn.close()
    plan = create_inbox_item('Plan “%s”' % name, project_id=project['id'])
    return {'project': dict(project, from_item_id=id), 'plan': plan}


def move_to_list(id, list_id):
    conn = get_conn()
    err = _list_error(conn, list_id)
    top = conn.execute('SELECT * FROM inbox_item WHERE id = ?', (id,)).fetchone()
    if err or not top:
        conn.close()
        raise ValueError(err or 'that item is gone')
    steps, lines = [], []

    def walk(parent, depth):
        for r in conn.execute('SELECT * FROM inbox_item WHERE project_id = ? ORDER BY id',
                              (parent,)).fetchall():
            pad = '  ' * depth
            due = f" (due {r['deadline']})" if r['deadline'] else ''
            lines.append(f"{pad}- {r['content']}{due}")
            lines.extend(f'{pad}  {n}' for n in (r['notes'] or '').splitlines() if n.strip())
            steps.append(r)
            walk(r['id'], depth + 1)
    walk(id, 0)
    ids = [id] + [r['id'] for r in steps]
    marks = ','.join('?' * len(ids))
    if (any(r['status'] == 'occasion' for r in steps)
            or conn.execute(f'SELECT 1 FROM recurring_task WHERE project_id IN ({marks})', ids).fetchone()):
        conn.close()
        raise ValueError('something that repeats adds to this project — change or delete that first')
    conn.close()
    undo = [get_inbox_snapshot(i) for i in ids]
    notes = '\n\n'.join(p for p in ((top['notes'] or '').strip(),
                                    'Steps:\n' + '\n'.join(lines) if lines else '') if p)
    conn = get_conn()
    for r in steps:
        delete_inbox_item_conn(conn, r['id'])
    conn.execute("""UPDATE inbox_item SET kind = 'item', status = 'active', list_id = ?, project_id = NULL,
                    on_projects = 0, sent_from = NULL, defer_until = NULL, notes = ? WHERE id = ?""",
                 (list_id, notes, id))
    conn.commit()
    conn.close()
    return {'item': get_inbox_item(id), 'steps': len(steps), 'undo': undo}
