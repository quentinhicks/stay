from datetime import date as date_cls, datetime, timezone

from .base import get_conn
from .settings import set_setting
from .items import delete_inbox_item_conn


def touch_inbox():
    set_setting('inbox_updated_at', datetime.now(timezone.utc).isoformat())
    set_setting('inbox_unsynced', '1')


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
