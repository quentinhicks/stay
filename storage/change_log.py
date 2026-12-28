from .base import db, read, write


def log_assistant_change(method, path, body, reason, status):
    write('''INSERT INTO assistant_change (method, path, body, reason, status)
             VALUES (?, ?, ?, ?, ?)''', (method, path, body, reason, status))


def get_assistant_changes(limit=200):
    return read('SELECT * FROM assistant_change ORDER BY id DESC LIMIT ?',
                (limit,))


def change_chat(limit=60):
    with db() as conn:
        rows = conn.execute('SELECT * FROM change_chat ORDER BY id DESC LIMIT ?', (limit,)).fetchall()
        return [dict(r) for r in reversed(rows)]


def change_chat_count(role, since):
    with db() as conn:
        return conn.execute('SELECT COUNT(*) FROM change_chat WHERE role = ? AND created_at >= ?',
                            (role, since)).fetchone()[0]


def change_chat_add(role, text, at, request_id=None, look_before=None):
    with db() as conn:
        return conn.execute('INSERT INTO change_chat (role, text, request_id, look_before, created_at)'
                            ' VALUES (?, ?, ?, ?, ?)', (role, text, request_id, look_before, at)).lastrowid


def change_look_take(id):
    with db() as conn:
        row = conn.execute('SELECT look_before FROM change_chat WHERE id = ?', (id,)).fetchone()
        before = row['look_before'] if row else None
        if before is not None:
            conn.execute('UPDATE change_chat SET look_before = NULL WHERE id >= ?', (id,))
            conn.commit()
    return before


def change_requests(id=None):
    return read('SELECT * FROM change_request' + (' WHERE id = ?' if id is not None else '')
                + ' ORDER BY id DESC LIMIT 50', (id,) if id is not None else ())


def change_request_add(title, detail, at):
    with db() as conn:
        return conn.execute('INSERT INTO change_request (title, detail, created_at, updated_at)'
                            ' VALUES (?, ?, ?, ?)', (title, detail, at, at)).lastrowid


def change_request_move(id, was, values):
    cols = ('status', 'tries', 'summary', 'note', 'branch', 'commit_id', 'link', 'updated_at')
    keep = [k for k in cols if k in values]
    with db() as conn:
        n = conn.execute('UPDATE change_request SET %s WHERE id = ? AND status = ? AND updated_at = ?'
                         % ', '.join(k + ' = ?' for k in keep),
                         [values[k] for k in keep] + [id, was['status'], was['updated_at']]).rowcount
    return n == 1
