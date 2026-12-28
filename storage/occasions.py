from datetime import date as date_cls

from .base import get_conn, _hhmm_to_min, _UNSET
from .areas import filing_updates


_OCC_COPIED = ('content', 'area_id', 'domain_id', 'project_id', 'tags', 'notes')


def get_occasions():
    conn = get_conn()
    occs = [dict(r) for r in conn.execute(
        'SELECT * FROM occasion ORDER BY active DESC, name').fetchall()]
    for o in occs:
        o['items'] = [dict(r) for r in conn.execute(
            """SELECT * FROM inbox_item
               WHERE occasion_id = ? AND status = 'occasion' ORDER BY id""",
            (o['id'],)).fetchall()]
    conn.close()
    return occs


def get_occasion(id):
    conn = get_conn()
    row = conn.execute('SELECT * FROM occasion WHERE id = ?', (id,)).fetchone()
    if row is None:
        conn.close()
        return None
    occ = dict(row)
    occ['items'] = [dict(r) for r in conn.execute(
        """SELECT * FROM inbox_item
           WHERE occasion_id = ? AND status = 'occasion' ORDER BY id""",
        (id,)).fetchall()]
    conn.close()
    return occ


def create_occasion(name, match_text):
    conn = get_conn()
    cur = conn.execute('INSERT INTO occasion (name, match_text) VALUES (?, ?)',
                       (name, match_text))
    new_id = cur.lastrowid
    conn.commit()
    conn.close()
    return get_occasion(new_id)


def update_occasion(id, name=_UNSET, match_text=_UNSET, active=_UNSET):
    conn = get_conn()
    if name is not _UNSET:
        conn.execute('UPDATE occasion SET name = ? WHERE id = ?', (name, id))
    if match_text is not _UNSET:
        conn.execute('UPDATE occasion SET match_text = ? WHERE id = ?', (match_text, id))
    if active is not _UNSET:
        conn.execute('UPDATE occasion SET active = ? WHERE id = ?', (1 if active else 0, id))
    conn.commit()
    conn.close()
    return get_occasion(id)


def delete_occasion(id):
    conn = get_conn()
    tpl = [r['id'] for r in conn.execute(
        """SELECT id FROM inbox_item
           WHERE occasion_id = ? AND status = 'occasion'""", (id,)).fetchall()]
    for t in tpl:
        conn.execute('DELETE FROM occasion_mint WHERE template_id = ?', (t,))
        conn.execute('DELETE FROM inbox_item WHERE id = ?', (t,))
    conn.execute('DELETE FROM occasion WHERE id = ?', (id,))
    conn.commit()
    conn.close()


def add_occasion_item(occasion_id, content, area_id=None, project_id=None,
                      tags='', notes='', domain_id=None):
    f = filing_updates(area_id, domain_id)
    conn = get_conn()
    cur = conn.execute(
        """INSERT INTO inbox_item (content, status, kind, area_id, domain_id, project_id,
                                   tags, notes, occasion_id)
           VALUES (?, 'occasion', 'item', ?, ?, ?, ?, ?, ?)""",
        (content, f['area_id'], f['domain_id'], project_id, tags, notes, occasion_id))
    new_id = cur.lastrowid
    conn.commit()
    row = conn.execute('SELECT * FROM inbox_item WHERE id = ?', (new_id,)).fetchone()
    conn.close()
    return dict(row)


def delete_occasion_item(item_id):
    conn = get_conn()
    conn.execute('DELETE FROM occasion_mint WHERE template_id = ?', (item_id,))
    conn.execute("DELETE FROM inbox_item WHERE id = ? AND status = 'occasion'", (item_id,))
    conn.commit()
    conn.close()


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
    conn = get_conn()
    _retract_stale_mints(conn, day)
    conn.commit()
    events = [dict(r) for r in conn.execute(
        """SELECT e.uid, e.summary, e.start FROM gcal_event e
           JOIN calendar_source c ON e.source_id = c.id
           WHERE c.active = 1 AND substr(e.start, 1, 10) = ?
           ORDER BY e.start""",
        (day,)).fetchall()]
    if not events:
        conn.close()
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
            area_id, domain_id = t['area_id'], t['domain_id']
            if t['project_id']:
                parent = conn.execute('SELECT area_id, domain_id FROM inbox_item WHERE id = ?',
                                      (t['project_id'],)).fetchone()
                if parent:
                    area_id, domain_id = parent['area_id'], parent['domain_id']
            cur = conn.execute(
                """INSERT INTO inbox_item (content, status, kind, area_id, domain_id,
                                           project_id, tags, notes, occasion_id, defer_until)
                   VALUES (?, 'active', 'item', ?, ?, ?, ?, ?, ?, ?)""",
                (t['content'], area_id, domain_id, t['project_id'], t['tags'], t['notes'],
                 o['id'], day if day > today else None))
            item_id = cur.lastrowid
            conn.execute(
                'INSERT OR REPLACE INTO engage_placement (date, item_id, minute, anchor) VALUES (?, ?, ?, ?)',
                (day, item_id, minute, f"{hit['uid']}|{hit['start']}"))
            conn.execute(
                'INSERT INTO occasion_mint (date, template_id, item_id) VALUES (?, ?, ?)',
                (day, t['id'], item_id))
    conn.commit()
    conn.close()
