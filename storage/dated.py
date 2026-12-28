import json
from datetime import date as date_cls, datetime, timedelta

from .base import get_conn


def _pendings(raw):
    if not raw:
        return []
    try:
        p = json.loads(raw)
    except (ValueError, TypeError):
        return []
    if isinstance(p, dict) and p.get('field'):
        return [p]
    if isinstance(p, list):
        return [x for x in p if isinstance(x, dict) and x.get('field')]
    return []


def _pending_value(raw):
    if raw is None:
        return None
    try:
        return json.loads(raw)
    except (ValueError, TypeError):
        return raw


def effective_date_for(apply_at, governs_min=None):
    ''
    dt = datetime.fromisoformat(apply_at) if isinstance(apply_at, str) else apply_at
    day = dt.date()
    if governs_min is None:
        if dt.hour or dt.minute or dt.second or dt.microsecond:
            day = day + timedelta(days=1)
        return day.isoformat()
    landed = dt.hour * 60 + dt.minute + (1 if dt.second or dt.microsecond else 0)
    if landed > governs_min:
        day = day + timedelta(days=1)
    return day.isoformat()


def _pend_row(conn, kind, row_id, field, value, apply_at=None, effective_date=None):
    apply_at = apply_at or (datetime.now() + timedelta(hours=24)).isoformat()
    effective_date = effective_date or effective_date_for(apply_at)
    conn.execute(
        '''INSERT INTO easing_pending (kind, row_id, field, value, apply_at, effective_date)
           VALUES (?,?,?,?,?,?)
           ON CONFLICT(kind, row_id, field) DO UPDATE
             SET value = excluded.value, apply_at = excluded.apply_at,
                 effective_date = excluded.effective_date''',
        (kind, row_id, field, json.dumps(value), apply_at, effective_date))


def _unpend_row(conn, kind, row_id, field):
    conn.execute(
        'DELETE FROM easing_pending WHERE kind = ? AND row_id = ? AND field = ?',
        (kind, row_id, field))


def _pendings_for(conn, kind, row_id):
    return [{'field': r['field'], 'value': _pending_value(r['value']),
             'apply_at': r['apply_at']}
            for r in conn.execute(
                '''SELECT * FROM easing_pending WHERE kind = ? AND row_id = ?
                   ORDER BY apply_at''', (kind, row_id)).fetchall()]


def revisions_for(kind, row_id, conn=None):
    own = conn is None
    conn = conn or get_conn()
    rows = conn.execute(
        '''SELECT field, value, apply_at, effective_date FROM easing_pending
           WHERE kind = ? AND row_id = ? ORDER BY effective_date, apply_at''',
        (kind, row_id)).fetchall()
    if own:
        conn.close()
    return [{'field': r['field'], 'value': _pending_value(r['value']),
             'apply_at': r['apply_at'],
             'effective_date': r['effective_date'] or effective_date_for(r['apply_at'])}
            for r in rows]


def _revisions_by_row(conn, kind):
    out = {}
    for r in conn.execute(
            '''SELECT row_id, field, value, apply_at, effective_date FROM easing_pending
               WHERE kind = ? ORDER BY effective_date, apply_at''', (kind,)).fetchall():
        out.setdefault(r['row_id'], []).append(
            {'field': r['field'], 'value': _pending_value(r['value']),
             'apply_at': r['apply_at'],
             'effective_date': r['effective_date'] or effective_date_for(r['apply_at'])})
    return out


def falsy(v):
    return v in (None, '', 0, False, '0', 'false', 'False')


_DELETE_FIELDS = ('__delete__', 'delete')


def record_revision(conn, kind, row_id, field, old_value, effective_date=None):
    old_value = None if old_value is None else json.dumps(old_value)
    conn.execute(
        '''INSERT INTO row_revision (kind, row_id, field, old_value, effective_date)
           VALUES (?,?,?,?,?)''',
        (kind, row_id, field, old_value,
         effective_date or date_cls.today().isoformat()))


def _past_revisions(conn, kind, row_id=None):
    if row_id is None:
        rows = conn.execute(
            '''SELECT row_id, field, old_value, effective_date FROM row_revision
               WHERE kind = ? ORDER BY effective_date, id''', (kind,)).fetchall()
    else:
        rows = conn.execute(
            '''SELECT row_id, field, old_value, effective_date FROM row_revision
               WHERE kind = ? AND row_id = ? ORDER BY effective_date, id''',
            (kind, row_id)).fetchall()
    return [{'field': r['field'], 'old_value': _pending_value(r['old_value']),
             'effective_date': r['effective_date'], 'past': True} for r in rows]


def row_as_of(row, revisions, ymd):
    ''
    if not row:
        return None
    out = dict(row)
    restored = set()
    for r in revisions:
        if r.get('past'):
            if r['effective_date'] > ymd and r['field'] not in restored:
                out[r['field']] = r['old_value']
                restored.add(r['field'])
            continue
        if r['effective_date'] > ymd:
            continue
        if r['field'] in _DELETE_FIELDS:
            return None
        out[r['field']] = r['value']
    return out
