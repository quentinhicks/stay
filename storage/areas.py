from .base import get_conn, _UNSET
from .settings import set_setting


FILED_TABLES = ('inbox_item', 'recurring_block', 'day_block', 'plan_span', 'recurring_task',
                'flow')

FILED_DOMAIN_SQL = 'COALESCE(a.domain_id, i.domain_id)'


def filing_updates(area_id=None, domain_id=None):
    if area_id:
        return {'area_id': area_id, 'domain_id': None}
    return {'area_id': None, 'domain_id': domain_id or None}


def get_areas():
    conn = get_conn()
    rows = conn.execute('SELECT * FROM area ORDER BY position IS NULL, position, name').fetchall()
    conn.close()
    return [dict(r) for r in rows]


def rename_area(id, name):
    conn = get_conn()
    conn.execute('UPDATE area SET name = ? WHERE id = ?', (name, id))
    conn.commit()
    row = conn.execute('SELECT * FROM area WHERE id = ?', (id,)).fetchone()
    conn.close()
    return dict(row) if row else None


def set_area_order(ids):
    if 0 in ids:
        set_setting('general_area_position', str(ids.index(0)))
        ids = [i for i in ids if i != 0]
    conn = get_conn()
    conn.execute('UPDATE area SET position = NULL')
    for n, id in enumerate(ids):
        conn.execute('UPDATE area SET position = ? WHERE id = ?', (n, id))
    conn.commit()
    conn.close()
    return get_areas()


def create_area(name, type, domain_id=None):
    conn = get_conn()
    cur = conn.execute('INSERT INTO area (name, type, domain_id) VALUES (?, ?, ?)',
                       (name, type, domain_id or None))
    row_id = cur.lastrowid
    conn.commit()
    row = conn.execute('SELECT * FROM area WHERE id = ?', (row_id,)).fetchone()
    conn.close()
    return dict(row)


def set_area_domain(id, domain_id):
    conn = get_conn()
    conn.execute('UPDATE area SET domain_id = ? WHERE id = ?', (domain_id or None, id))
    conn.commit()
    row = conn.execute('SELECT * FROM area WHERE id = ?', (id,)).fetchone()
    conn.close()
    return dict(row)


def set_area_qr_node(id, qr_node_id):
    conn = get_conn()
    conn.execute('UPDATE area SET qr_node_id = ? WHERE id = ?', (qr_node_id, id))
    conn.commit()
    row = conn.execute('SELECT * FROM area WHERE id = ?', (id,)).fetchone()
    conn.close()
    return dict(row)


def get_domains():
    conn = get_conn()
    rows = conn.execute('SELECT * FROM domain ORDER BY name').fetchall()
    conn.close()
    return [dict(r) for r in rows]


def create_domain(name, color=None):
    conn = get_conn()
    cur = conn.execute('INSERT INTO domain (name, color) VALUES (?,?)', (name, color or None))
    row_id = cur.lastrowid
    conn.commit()
    row = conn.execute('SELECT * FROM domain WHERE id = ?', (row_id,)).fetchone()
    conn.close()
    return dict(row)


def update_domain(id, name=None, active=None, color=_UNSET):
    conn = get_conn()
    if name is not None:
        conn.execute('UPDATE domain SET name = ? WHERE id = ?', (name, id))
    if active is not None:
        conn.execute('UPDATE domain SET active = ? WHERE id = ?', (1 if active else 0, id))
    if color is not _UNSET:
        conn.execute('UPDATE domain SET color = ? WHERE id = ?', (color or None, id))
    conn.commit()
    row = conn.execute('SELECT * FROM domain WHERE id = ?', (id,)).fetchone()
    conn.close()
    return dict(row) if row else None


def delete_domain(id):
    conn = get_conn()
    conn.execute('UPDATE area SET domain_id = NULL WHERE domain_id = ?', (id,))
    for t in FILED_TABLES:
        conn.execute(f'UPDATE {t} SET domain_id = NULL WHERE domain_id = ?', (id,))
    conn.execute('DELETE FROM domain WHERE id = ?', (id,))
    conn.commit()
    conn.close()


def delete_area(id):
    conn = get_conn()
    row = conn.execute('SELECT domain_id FROM area WHERE id = ?', (id,)).fetchone()
    if row:
        for t in FILED_TABLES:
            conn.execute(f'UPDATE {t} SET domain_id = ?, area_id = NULL WHERE area_id = ?',
                         (row['domain_id'], id))
        conn.execute('DELETE FROM routine_item WHERE area_id = ?', (id,))
        conn.execute('DELETE FROM area WHERE id = ?', (id,))
    conn.commit()
    conn.close()


def set_project_active(id, active):
    conn = get_conn()
    conn.execute('UPDATE area SET active = ? WHERE id = ?', (active, id))
    conn.commit()
    row = conn.execute('SELECT * FROM area WHERE id = ?', (id,)).fetchone()
    conn.close()
    return dict(row)


def set_project_type(id, type):
    conn = get_conn()
    conn.execute('UPDATE area SET type = ? WHERE id = ?', (type, id))
    conn.commit()
    row = conn.execute('SELECT * FROM area WHERE id = ?', (id,)).fetchone()
    conn.close()
    return dict(row)


def get_locations():
    conn = get_conn()
    rows = conn.execute('SELECT * FROM location ORDER BY name').fetchall()
    conn.close()
    return [dict(r) for r in rows]


def get_tag_locations():
    conn = get_conn()
    rows = conn.execute('SELECT tag, location_id FROM tag_location').fetchall()
    conn.close()
    return [dict(r) for r in rows]


def set_tag_location(tag, location_id):
    conn = get_conn()
    conn.execute('INSERT OR REPLACE INTO tag_location (tag, location_id) VALUES (?, ?)',
                 (tag, location_id))
    conn.commit()
    conn.close()


def delete_tag_location(tag):
    conn = get_conn()
    conn.execute('DELETE FROM tag_location WHERE tag = ?', (tag,))
    conn.commit()
    conn.close()


def create_location(name, lat, lng, radius_m, active=1):
    conn = get_conn()
    cur = conn.execute(
        'INSERT INTO location (name, lat, lng, radius_m, active) VALUES (?, ?, ?, ?, ?)',
        (name, lat, lng, radius_m, 1 if active else 0)
    )
    conn.commit()
    row = conn.execute('SELECT * FROM location WHERE id = ?', (cur.lastrowid,)).fetchone()
    conn.close()
    return dict(row)


def update_location(id, name=None, active=None):
    conn = get_conn()
    if name is not None:
        conn.execute('UPDATE location SET name = ? WHERE id = ?', (name, id))
    if active is not None:
        conn.execute('UPDATE location SET active = ? WHERE id = ?', (1 if active else 0, id))
    conn.commit()
    row = conn.execute('SELECT * FROM location WHERE id = ?', (id,)).fetchone()
    conn.close()
    return dict(row) if row else None


def delete_location(id):
    conn = get_conn()
    conn.execute('DELETE FROM location WHERE id = ?', (id,))
    conn.commit()
    conn.close()
