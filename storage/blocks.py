from datetime import date as date_cls, datetime, timedelta

from .base import db, read, read_one, write, row_of, insert, update, _hhmm_to_min
from .dated import (effective_date_for, falsy, _pend_row, _pending_value, _revisions_by_row, row_as_of,
                    _unpend_row)
from .day_plans import _plan_segments, _planned_dates


def block_segments_for(date_str, with_cancelled=False, plan=True):
    day = date_cls.fromisoformat(date_str)
    with db() as conn:
        apply_due_block_pendings(conn)
        out = []
        blocks = [dict(r) for r in conn.execute('SELECT * FROM recurring_block').fetchall()]
        revisions = _revisions_by_row(conn, 'block')

        def add(day_dow, on_date, offset):
            for raw in blocks:
                b = row_as_of(raw, revisions.get(raw['id'], ()), on_date)
                if not b or falsy(b['active']) or int(b['day_of_week']) != day_dow:
                    continue
                ov = conn.execute('SELECT * FROM block_override WHERE block_id = ? AND date = ?',
                                  (b['id'], on_date)).fetchone()
                cancelled = bool(ov and ov['cancelled'] == 1)
                if cancelled and not with_cancelled:
                    continue
                start_t = ov['start_time'] if ov and ov['start_time'] else b['start_time']
                end_t = ov['end_time'] if ov and ov['end_time'] else b['end_time']
                start = _hhmm_to_min(start_t) + offset
                end = _hhmm_to_min(end_t) + (1440 if end_t < start_t else 0) + offset
                if end <= 0:
                    continue
                out.append({'block_id': b['id'], 'area_id': b['area_id'],
                            'label': b['label'],
                            'start': start, 'end': end, 'date': on_date,
                            'overridden': bool(ov), 'cancelled': cancelled,
                            'color': b['color'], 'location_id': b['location_id'],
                            'description': b.get('description') or '',
                            'priority': b.get('priority'),
                            'scheduled_change': any(r['effective_date'] <= on_date
                                                    for r in revisions.get(raw['id'], ()))})

        def add_day_blocks(on_date, offset):
            for r in conn.execute('SELECT * FROM day_block WHERE date = ?', (on_date,)):
                start, end = r['start_min'] + offset, r['end_min'] + offset
                if end <= 0:
                    continue
                out.append({'block_id': None, 'day_block_id': r['id'], 'area_id': r['area_id'],
                            'group_id': r['group_id'],
                            'label': r['label'],
                            'start': start, 'end': end, 'date': on_date,
                            'overridden': False, 'cancelled': False,
                            'color': r['color'], 'location_id': r['location_id'],
                            'description': r['description'] or '', 'priority': None,
                            'scheduled_change': False})

        yday = (day - timedelta(days=1)).isoformat()
        add(day.weekday(), date_str, 0)
        add((day.weekday() - 1) % 7, yday, -1440)
        add_day_blocks(date_str, 0)
        add_day_blocks(yday, -1440)
        if plan:
            planned = _planned_dates(conn, (date_str, yday))
            out = [s for s in out if s['date'] not in planned]
            out += _plan_segments(conn, date_str, 0)
            out += _plan_segments(conn, yday, -1440)
    out = [s for s in _under_day_blocks(out) if not s.get('crossed')]
    out.sort(key=lambda r: r['start'])
    return out


def _layer(s):
    return 2 if s.get('plan_date') else 1 if s.get('day_block_id') else 0


def _under_day_blocks(segs):
    if not any(_layer(s) for s in segs):
        return segs
    out = []
    for s in segs:
        cuts = [(c['start'], c['end']) for c in segs if _layer(c) > _layer(s)]
        if not cuts or s['cancelled']:
            out.append(s)
            continue
        pieces = [(s['start'], s['end'])]
        for a, b in cuts:
            nxt = []
            for x, y in pieces:
                if b <= x or a >= y:
                    nxt.append((x, y))
                    continue
                nxt += [p for p in ((x, min(y, a)), (max(x, b), y)) if p[1] - p[0] >= 5]
            pieces = nxt
        for x, y in pieces:
            out.append(s if (x, y) == (s['start'], s['end'])
                       else dict(s, start=x, end=y, trimmed=True))
    return out


def get_blocks():
    with db() as conn:
        apply_due_block_pendings(conn)
        rows = conn.execute('''
            SELECT rb.*, p.name AS project_name, l.name AS location_name
            FROM recurring_block rb
            LEFT JOIN area p ON rb.area_id = p.id
            LEFT JOIN location l ON rb.location_id = l.id
            ORDER BY rb.day_of_week, rb.start_time
        ''').fetchall()
        changes = {}
        for c in _block_changes(conn):
            changes.setdefault(c['block_id'], []).append(c)
    return [dict(r, scheduled_changes=changes.get(r['id'], [])) for r in rows]


def get_block(id):
    return read_one('SELECT rb.*, p.name AS project_name, l.name AS location_name FROM recurring_block rb '
                    'LEFT JOIN area p ON rb.area_id = p.id LEFT JOIN location l ON rb.location_id = l.id '
                    'WHERE rb.id = ?', (id,))


BLOCK_FIELDS = ('label', 'color', 'day_of_week', 'start_time', 'end_time', 'area_id', 'location_id',
                'description', 'priority')


def _block_row(fields):
    out = {k: fields[k] for k in BLOCK_FIELDS if k in fields}
    if 'description' in out:
        out['description'] = out['description'] or ''
    if 'priority' in out:
        out['priority'] = block_priority(out['priority'])
    return out


def create_block(**fields):
    return get_block(insert('recurring_block', **_block_row(fields))['id'])


def update_block(id, **fields):
    update('recurring_block', id, **_block_row(fields))
    return get_block(id)


BLOCK_SCHEDULED_FIELDS = ('label', 'color', 'day_of_week', 'start_time', 'end_time',
                          'area_id', 'location_id', 'active',
                          'description', 'priority')

BLOCK_PRIORITIES = (1, 2, 3)


def block_priority(value):
    try:
        p = int(value)
    except (TypeError, ValueError):
        return None
    return p if p in BLOCK_PRIORITIES else None

BLOCK_DELETE_FIELD = 'delete'


def schedule_block_change(id, fields, effective_from):
    with db() as conn:
        at = datetime.combine(date_cls.fromisoformat(effective_from), datetime.min.time())
        now = datetime.now()
        if at < now:
            at = now
        for field, value in fields.items():
            if field not in BLOCK_SCHEDULED_FIELDS and field != BLOCK_DELETE_FIELD:
                continue
            _unpend_row(conn, 'block', id, field)
            _pend_row(conn, 'block', id, field, value, at.isoformat())
        return _block_changes(conn, id)


def _block_changes(conn, id=None):
    if id is None:
        rows = conn.execute(
            "SELECT * FROM easing_pending WHERE kind = 'block' ORDER BY effective_date").fetchall()
    else:
        rows = conn.execute(
            """SELECT * FROM easing_pending WHERE kind = 'block' AND row_id = ?
               ORDER BY effective_date""", (id,)).fetchall()
    return [{'block_id': r['row_id'], 'field': r['field'],
             'new_value': _pending_value(r['value']), 'apply_at': r['apply_at'],
             'effective_date': r['effective_date'] or effective_date_for(r['apply_at'])}
            for r in rows]


def block_scheduled_changes(id=None):
    with db() as conn:
        return _block_changes(conn, id)


def cancel_block_change(id, field):
    with db() as conn:
        _unpend_row(conn, 'block', id, field)


def apply_due_block_pendings(conn):
    now = datetime.now().isoformat()
    rows = conn.execute(
        """SELECT * FROM easing_pending WHERE kind = 'block' AND apply_at <= ?
           ORDER BY row_id, apply_at""", (now,)).fetchall()
    gone = set()
    for r in rows:
        row_id, field = r['row_id'], r['field']
        if row_id in gone:
            continue
        if field == BLOCK_DELETE_FIELD:
            conn.execute('DELETE FROM recurring_block WHERE id = ?', (row_id,))
            conn.execute("DELETE FROM easing_pending WHERE kind = 'block' AND row_id = ?",
                         (row_id,))
            gone.add(row_id)
            continue
        if field in BLOCK_SCHEDULED_FIELDS:
            conn.execute('UPDATE recurring_block SET ' + field + ' = ? WHERE id = ?',
                         (_pending_value(r['value']), row_id))
        _unpend_row(conn, 'block', row_id, field)
    if rows:
        conn.commit()


def delete_block(id):
    with db() as conn:
        conn.execute('DELETE FROM recurring_block WHERE id = ?', (id,))
        conn.execute("DELETE FROM easing_pending WHERE kind = 'block' AND row_id = ?", (id,))


def get_overrides_for_date(date):
    prev = (date_cls.fromisoformat(date) - timedelta(days=1)).isoformat()
    return read('SELECT * FROM block_override WHERE date IN (?, ?)', (date, prev))


def upsert_override(block_id, date, **fields):
    row = read_one('SELECT id FROM block_override WHERE block_id = ? AND date = ?', (block_id, date))
    if row:
        return update('block_override', row['id'], **fields)
    return insert('block_override', **{'block_id': block_id, 'date': date, 'cancelled': 0, **fields})


def delete_override(id):
    write('DELETE FROM block_override WHERE id = ?', (id,))


DAY_BLOCK_FIELDS = ('date', 'start_min', 'end_min', 'label', 'color', 'location_id',
                    'description', 'area_id')


def get_day_blocks(start_ymd, end_ymd):
    return read('SELECT * FROM day_block WHERE date BETWEEN ? AND ? '
                'ORDER BY date, start_min, id', (start_ymd, end_ymd))


def get_day_block(id):
    return row_of('day_block', id)


def create_day_block(ymd, start_min, end_min, label, color, area_id=None,
                     location_id=None, description='', id=None):
    return insert('day_block', id=id or None, date=ymd, start_min=int(start_min), end_min=int(end_min),
                  label=label, color=color, area_id=area_id or None, location_id=location_id or None,
                  description=description or '')


def update_day_block(id, fields):
    updates = {k: fields[k] for k in DAY_BLOCK_FIELDS if k in fields}
    if updates:
        with db() as conn:
            before = conn.execute('SELECT * FROM day_block WHERE id = ?', (id,)).fetchone()
            sets = ', '.join(f'{k} = ?' for k in updates)
            conn.execute(f'UPDATE day_block SET {sets} WHERE id = ?', list(updates.values()) + [id])
            at = before and (updates.get('date', before['date']), int(updates.get('start_min', before['start_min'])))
            if at and at != (before['date'], before['start_min']):
                conn.execute('UPDATE OR REPLACE engage_placement SET date = ?, minute = ? WHERE date = ? '
                             'AND minute = ? AND anchor IS NULL', (*at, before['date'], before['start_min']))
            after = conn.execute('SELECT * FROM day_block WHERE id = ?', (id,)).fetchone()
            if after and after['group_id']:
                conn.execute('UPDATE block_group SET label = ?, dur_min = ? WHERE id = ?',
                             (after['label'], after['end_min'] - after['start_min'], after['group_id']))
    return get_day_block(id)


def delete_day_block(id):
    write('DELETE FROM day_block WHERE id = ?', (id,))


def validate_no_overlap(day_of_week, start_time, end_time, exclude_id=None):
    with db() as conn:
        query = '''
            SELECT label FROM recurring_block
            WHERE day_of_week = ? AND active = 1
              AND start_time < ? AND end_time > ?
        '''
        params = [day_of_week, end_time, start_time]
        if exclude_id is not None:
            query += ' AND id != ?'
            params.append(exclude_id)
        row = conn.execute(query, params).fetchone()
        return row['label'] if row else None


def set_block_active(id, active):
    update('recurring_block', id, active=1 if active else 0)
    return get_block(id)
