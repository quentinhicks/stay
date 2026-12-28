from .base import get_conn


def log_assistant_change(method, path, body, reason, status):
    conn = get_conn()
    conn.execute('''INSERT INTO assistant_change (method, path, body, reason, status)
                    VALUES (?, ?, ?, ?, ?)''', (method, path, body, reason, status))
    conn.commit()
    conn.close()


def get_assistant_changes(limit=200):
    conn = get_conn()
    rows = conn.execute('SELECT * FROM assistant_change ORDER BY id DESC LIMIT ?',
                        (limit,)).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def change_chat(limit=60):
    conn = get_conn()
    rows = conn.execute('SELECT * FROM change_chat ORDER BY id DESC LIMIT ?', (limit,)).fetchall()
    conn.close()
    return [dict(r) for r in reversed(rows)]


def change_chat_count(role, since):
    conn = get_conn()
    n = conn.execute('SELECT COUNT(*) FROM change_chat WHERE role = ? AND created_at >= ?',
                     (role, since)).fetchone()[0]
    conn.close()
    return n


def change_chat_add(role, text, at, request_id=None, look_before=None):
    conn = get_conn()
    id = conn.execute('INSERT INTO change_chat (role, text, request_id, look_before, created_at)'
                      ' VALUES (?, ?, ?, ?, ?)', (role, text, request_id, look_before, at)).lastrowid
    conn.commit()
    conn.close()
    return id


def change_look_take(id):
    conn = get_conn()
    row = conn.execute('SELECT look_before FROM change_chat WHERE id = ?', (id,)).fetchone()
    before = row['look_before'] if row else None
    if before is not None:
        conn.execute('UPDATE change_chat SET look_before = NULL WHERE id >= ?', (id,))
        conn.commit()
    conn.close()
    return before


def change_requests(id=None):
    conn = get_conn()
    rows = conn.execute('SELECT * FROM change_request' + (' WHERE id = ?' if id is not None else '')
                        + ' ORDER BY id DESC LIMIT 50', (id,) if id is not None else ()).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def change_request_add(title, detail, at):
    conn = get_conn()
    id = conn.execute('INSERT INTO change_request (title, detail, created_at, updated_at)'
                      ' VALUES (?, ?, ?, ?)', (title, detail, at, at)).lastrowid
    conn.commit()
    conn.close()
    return id


def change_request_move(id, was, values):
    cols = ('status', 'tries', 'summary', 'note', 'branch', 'commit_id', 'link', 'updated_at')
    keep = [k for k in cols if k in values]
    conn = get_conn()
    n = conn.execute('UPDATE change_request SET %s WHERE id = ? AND status = ? AND updated_at = ?'
                     % ', '.join(k + ' = ?' for k in keep),
                     [values[k] for k in keep] + [id, was['status'], was['updated_at']]).rowcount
    conn.commit()
    conn.close()
    return n == 1
