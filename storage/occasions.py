from datetime import date as date_cls

from .base import db, read, row_of, insert, update, _hhmm_to_min


_OCC_COPIED = ('content', 'area_id', 'project_id', 'tags', 'notes')


def get_occasions():
    return [_with_items(o) for o in read('SELECT * FROM occasion ORDER BY active DESC, name')]


def get_occasion(id):
    occ = row_of('occasion', id)
    return occ and _with_items(occ)


def _with_items(occ):
    return dict(occ, items=read("SELECT * FROM inbox_item WHERE occasion_id = ? AND status = 'occasion' ORDER BY id",
                                (occ['id'],)))


def create_occasion(name, match_text):
    return get_occasion(insert('occasion', name=name, match_text=match_text)['id'])


def update_occasion(id, **fields):
    update('occasion', id, **fields)
    return get_occasion(id)


def delete_occasion(id):
    with db() as conn:
        tpl = [r['id'] for r in conn.execute(
            """SELECT id FROM inbox_item
               WHERE occasion_id = ? AND status = 'occasion'""", (id,)).fetchall()]
        for t in tpl:
            conn.execute('DELETE FROM occasion_mint WHERE template_id = ?', (t,))
            conn.execute('DELETE FROM inbox_item WHERE id = ?', (t,))
        conn.execute('DELETE FROM occasion WHERE id = ?', (id,))


def add_occasion_item(occasion_id, content, area_id=None, project_id=None,
                      tags='', notes=''):
    return insert('inbox_item', content=content, status='occasion', kind='item', area_id=area_id or None,
                  project_id=project_id, tags=tags, notes=notes, occasion_id=occasion_id)


def delete_occasion_item(item_id):
    with db() as conn:
        conn.execute('DELETE FROM occasion_mint WHERE template_id = ?', (item_id,))
        conn.execute("DELETE FROM inbox_item WHERE id = ? AND status = 'occasion'", (item_id,))


def _retract_stale_mints(conn, day):
    summaries = [(r['summary'] or '').lower() for r in conn.execute(
        """SELECT e.summary FROM gcal_event e
           JOIN calendar_source c ON e.source_id = c.id
           WHERE c.active = 1 AND substr(e.start, 1, 10) = ?""", (day,)).fetchall()]
    rows = conn.execute(
        """SELECT m.template_id, m.item_id, o.match_text
           FROM occasion_mint m
           JOIN inbox_item t ON t.id = m.template_id
           JOIN occasion o ON o.id = t.occasion_id
           WHERE m.date = ?""", (day,)).fetchall()
    for m in rows:
        needle = (m['match_text'] or '').strip().lower()
        if needle and any(needle in s for s in summaries):
            continue
        live = conn.execute('SELECT 1 FROM inbox_item WHERE id = ?',
                            (m['item_id'],)).fetchone()
        if not live:
            continue
        conn.execute('DELETE FROM engage_placement WHERE item_id = ?', (m['item_id'],))
        conn.execute('DELETE FROM inbox_item WHERE id = ?', (m['item_id'],))
        conn.execute('DELETE FROM occasion_mint WHERE date = ? AND template_id = ?',
                     (day, m['template_id']))


def mint_occasions(day):
    today = date_cls.today().isoformat()
    if day < today:
        return
    with db() as conn:
        _retract_stale_mints(conn, day)
        conn.commit()
        events = [dict(r) for r in conn.execute(
            """SELECT e.uid, e.summary, e.start FROM gcal_event e
               JOIN calendar_source c ON e.source_id = c.id
               WHERE c.active = 1 AND substr(e.start, 1, 10) = ?
               ORDER BY e.start""",
            (day,)).fetchall()]
        if not events:
            return
        occs = [dict(r) for r in conn.execute(
            'SELECT * FROM occasion WHERE active = 1').fetchall()]
        for o in occs:
            needle = (o['match_text'] or '').strip().lower()
            if not needle:
                continue
            hit = next((e for e in events if needle in (e['summary'] or '').lower()), None)
            if hit is None:
                continue
            minute = 0
            if 'T' in (hit['start'] or ''):
                try:
                    minute = _hhmm_to_min(hit['start'].split('T')[1][:5])
                except Exception:
                    minute = 0
            for t in conn.execute(
                    """SELECT * FROM inbox_item
                       WHERE occasion_id = ? AND status = 'occasion' ORDER BY id""",
                    (o['id'],)).fetchall():
                done = conn.execute(
                    'SELECT 1 FROM occasion_mint WHERE date = ? AND template_id = ?',
                    (day, t['id'])).fetchone()
                if done:
                    continue
                area_id = t['area_id']
                if t['project_id']:
                    parent = conn.execute('SELECT area_id FROM inbox_item WHERE id = ?',
                                          (t['project_id'],)).fetchone()
                    if parent:
                        area_id = parent['area_id']
                cur = conn.execute(
                    """INSERT INTO inbox_item (content, status, kind, area_id,
                                               project_id, tags, notes, occasion_id, defer_until)
                       VALUES (?, 'active', 'item', ?, ?, ?, ?, ?, ?)""",
                    (t['content'], area_id, t['project_id'], t['tags'], t['notes'],
                     o['id'], day if day > today else None))
                item_id = cur.lastrowid
                conn.execute(
                    'INSERT OR REPLACE INTO engage_placement (date, item_id, minute, anchor) VALUES (?, ?, ?, ?)',
                    (day, item_id, minute, f"{hit['uid']}|{hit['start']}"))
                conn.execute(
                    'INSERT INTO occasion_mint (date, template_id, item_id) VALUES (?, ?, ?)',
                    (day, t['id'], item_id))
