from .base import db, read, write, insert, update, _UNSET
from .settings import set_setting

FILED_TABLES = ('inbox_item', 'recurring_block', 'day_block', 'plan_span', 'recurring_task',
                'flow')


def get_areas():
    return read('SELECT * FROM area ORDER BY position IS NULL, position, name')


def set_area_order(ids):
    if 0 in ids:
        set_setting('general_area_position', str(ids.index(0)))
        ids = [i for i in ids if i != 0]
    with db() as conn:
        conn.execute('UPDATE area SET position = NULL')
        for n, id in enumerate(ids):
            conn.execute('UPDATE area SET position = ? WHERE id = ?', (n, id))
    return get_areas()


def create_area(name):
    return insert('area', name=name, type='standard')


def update_area(id, name=_UNSET, active=_UNSET):
    return update('area', id, name=name, active=active)


def delete_area(id):
    with db() as conn:
        for t in FILED_TABLES:
            conn.execute(f'UPDATE {t} SET area_id = NULL WHERE area_id = ?', (id,))
        conn.execute('DELETE FROM area WHERE id = ?', (id,))


def get_locations():
    return read('SELECT * FROM location ORDER BY name')


def create_location(name, lat, lng, radius_m, active=1):
    return insert('location', name=name, lat=lat, lng=lng, radius_m=radius_m, active=1 if active else 0)


def update_location(id, name=_UNSET, active=_UNSET):
    return update('location', id, name=name, active=active)


def delete_location(id):
    write('DELETE FROM location WHERE id = ?', (id,))
