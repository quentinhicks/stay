from datetime import date as date_cls, datetime, timezone

from .base import get_conn
from .settings import get_settings, set_setting
from .items import delete_inbox_item_conn, get_inbox_items


def get_todo(date):
    conn = get_conn()
    row = conn.execute('SELECT * FROM daily_todo WHERE date = ?', (date,)).fetchone()
    conn.close()
    return dict(row) if row else None


def create_or_get_todo(date):
    conn = get_conn()
    cur = conn.execute('INSERT OR IGNORE INTO daily_todo (date) VALUES (?)', (date,))
    if cur.rowcount:
        conn.commit()
    row = conn.execute('SELECT * FROM daily_todo WHERE date = ?', (date,)).fetchone()
    conn.close()
    return dict(row)


def update_todo(date, content=None, planning_started_at=None, planning_finished_at=None):
    updates = {}
    if content is not None:
        updates['content'] = content
        updates['updated_at'] = datetime.now(timezone.utc).isoformat()
    if planning_started_at is not None:
        updates['planning_started_at'] = planning_started_at
    if planning_finished_at is not None:
        updates['planning_finished_at'] = planning_finished_at
    if not updates:
        return get_todo(date)
    fields = ', '.join(f'{k} = ?' for k in updates)
    values = list(updates.values()) + [date]
    conn = get_conn()
    conn.execute(f'UPDATE daily_todo SET {fields} WHERE date = ?', values)
    conn.commit()
    row = conn.execute('SELECT * FROM daily_todo WHERE date = ?', (date,)).fetchone()
    conn.close()
    return dict(row)


def mark_todo_unsynced(date):
    conn = get_conn()
    conn.execute('INSERT OR IGNORE INTO todo_sync (date) VALUES (?)', (date,))
    conn.commit()
    conn.close()


def get_unsynced_todos():
    conn = get_conn()
    rows = conn.execute(
        'SELECT t.date, t.content, t.updated_at, t.created_at FROM daily_todo t JOIN todo_sync s ON s.date = t.date'
    ).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def clear_todo_synced(date):
    conn = get_conn()
    conn.execute('DELETE FROM todo_sync WHERE date = ?', (date,))
    conn.commit()
    conn.close()


def apply_remote_todo(date, content, updated_at):
    conn = get_conn()
    conn.execute('INSERT OR IGNORE INTO daily_todo (date) VALUES (?)', (date,))
    conn.execute(
        'UPDATE daily_todo SET content = ?, updated_at = ? WHERE date = ?',
        (content, updated_at, date)
    )
    conn.execute('DELETE FROM todo_sync WHERE date = ?', (date,))
    conn.commit()
    conn.close()


def inbox_content_blob():
    return '\n'.join(i['content'] for i in get_inbox_items())


def get_inbox_sync_state():
    settings = get_settings()
    return {
        'updated_at': settings.get('inbox_updated_at'),
        'unsynced': settings.get('inbox_unsynced') == '1',
    }


def touch_inbox():
    set_setting('inbox_updated_at', datetime.now(timezone.utc).isoformat())
    set_setting('inbox_unsynced', '1')


def mark_inbox_unsynced():
    set_setting('inbox_unsynced', '1')


def clear_inbox_synced():
    set_setting('inbox_unsynced', '0')


def apply_remote_inbox(content, updated_at):
    remote_counts = {}
    for line in (content or '').splitlines():
        line = line.strip()
        if line:
            remote_counts[line] = remote_counts.get(line, 0) + 1
    conn = get_conn()
    for item in get_inbox_items():
        c = item['content'].strip()
        if remote_counts.get(c):
            remote_counts[c] -= 1
        else:
            conn.execute('DELETE FROM inbox_item WHERE id = ?', (item['id'],))
    for line, count in remote_counts.items():
        for _ in range(count):
            conn.execute('INSERT INTO inbox_item (content) VALUES (?)', (line,))
    conn.commit()
    conn.close()
    set_setting('inbox_updated_at', updated_at)
    set_setting('inbox_unsynced', '0')


def queue_todo_push(node_id, date):
    conn = get_conn()
    conn.execute('INSERT OR IGNORE INTO qr_todo_push (node_id, date) VALUES (?, ?)', (node_id, date))
    conn.commit()
    conn.close()


def pending_todo_pushes():
    conn = get_conn()
    conn.execute('DELETE FROM qr_todo_push WHERE date < ?', (date_cls.today().isoformat(),))
    conn.commit()
    rows = conn.execute('SELECT node_id, date FROM qr_todo_push').fetchall()
    conn.close()
    return [dict(r) for r in rows]


def clear_todo_push(node_id, date):
    conn = get_conn()
    conn.execute('DELETE FROM qr_todo_push WHERE node_id = ? AND date = ?', (node_id, date))
    conn.commit()
    conn.close()


def _sheets_key(row):
    return f"{row['course']}:{row['title']}:{row['due_date']}"


def sheets_area_id(conn, area_name=''):
    ''
    name = (area_name or '').strip()
    if name:
        row = conn.execute(
            'SELECT id FROM area WHERE active = 1 AND lower(name) = lower(?) LIMIT 1',
            (name,)).fetchone()
        if row:
            return row['id']
    return None


def _sheets_deadline(due):
    text = (due or '').strip()
    if not text:
        return None
    parts = text.replace('-', '/').split('/')
    try:
        nums = [int(p) for p in parts]
    except ValueError:
        return None
    today = date_cls.today()
    if len(nums) == 2:
        month, day = nums
        year = today.year
        if month < today.month - 6:
            year += 1
    elif len(nums) == 3 and nums[0] > 31:
        year, month, day = nums
    elif len(nums) == 3:
        month, day, year = nums
        if year < 100:
            year += 2000
    else:
        return None
    try:
        return date_cls(year, month, day).isoformat()
    except ValueError:
        return None


def seed_sheets_items(feed, area_name=''):
    ''
    rows = feed.get('rows') or []
    tab = feed.get('tab') or ''
    done_col, title_col = feed.get('done_col'), feed.get('title_col')
    qualifying = [r for r in rows if r.get('due_yes') and not r.get('done')]

    conn = get_conn()
    area_id = sheets_area_id(conn, area_name)

    known = {r['sheets_key']: dict(r) for r in conn.execute(
        'SELECT * FROM sheets_item_seed WHERE tab = ?', (tab,)).fetchall()}
    seen, seeded = set(), 0

    for r in qualifying:
        key = _sheets_key(r)
        seen.add(key)
        if key in known:
            conn.execute(
                """UPDATE sheets_item_seed
                   SET row_number = ?, done_col = ?, title_col = ?, title = ?
                   WHERE sheets_key = ?""",
                (r['row_number'], done_col, title_col, r['title'], key))
            continue
        cur = conn.execute(
            """INSERT INTO inbox_item (content, status, kind, area_id, deadline)
               VALUES (?, 'active', 'item', ?, ?)""",
            (r['title'], area_id, _sheets_deadline(r.get('due_date'))))
        conn.execute(
            """INSERT INTO sheets_item_seed
                 (sheets_key, item_id, tab, row_number, done_col, title_col, title)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (key, cur.lastrowid, tab, r['row_number'], done_col, title_col,
             r['title']))
        seeded += 1

    retracted = 0
    for key, prior in known.items():
        if key in seen:
            continue
        if prior['item_id'] is not None:
            delete_inbox_item_conn(conn, prior['item_id'])
        conn.execute('DELETE FROM sheets_item_seed WHERE sheets_key = ?', (key,))
        retracted += 1

    conn.commit()
    conn.close()
    return {'seeded': seeded, 'retracted': retracted, 'area_id': area_id}


def sheets_seed_for_item(item_id):
    ''
    conn = get_conn()
    row = conn.execute(
        'SELECT * FROM sheets_item_seed WHERE item_id = ?', (item_id,)).fetchone()
    conn.close()
    return dict(row) if row else None


def get_sheets_seeded_ids():
    ''
    conn = get_conn()
    rows = conn.execute(
        'SELECT item_id, sheets_key FROM sheets_item_seed WHERE item_id IS NOT NULL'
    ).fetchall()
    conn.close()
    return {r['item_id']: r['sheets_key'] for r in rows}


def mark_sheets_written_back(item_id, written):
    conn = get_conn()
    conn.execute('UPDATE sheets_item_seed SET written_back = ? WHERE item_id = ?',
                 (1 if written else 0, item_id))
    conn.commit()
    conn.close()


def clear_sheets_seeds(tab):
    ''
    conn = get_conn()
    cur = conn.execute('DELETE FROM sheets_item_seed WHERE tab = ?', (tab,))
    conn.commit()
    conn.close()
    return cur.rowcount
