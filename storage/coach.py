from datetime import datetime, timedelta

from .base import get_conn, _UNSET


def get_now_steps():
    conn = get_conn()
    rows = conn.execute('SELECT id, text, more FROM now_step WHERE closed_at IS NULL ORDER BY id').fetchall()
    conn.close()
    return [dict(r) for r in rows]


def add_now_step(text, more=''):
    conn = get_conn()
    conn.execute("UPDATE now_step SET closed_at = datetime('now','localtime') "
                 'WHERE closed_at IS NULL AND text = ? COLLATE NOCASE', (text,))
    conn.execute('INSERT INTO now_step (text, more) VALUES (?, ?)', (text, more))
    conn.commit()
    conn.close()
    return get_now_steps()


def set_now_step(id, is_open):
    conn = get_conn()
    n = conn.execute("UPDATE now_step SET closed_at = CASE WHEN ? THEN NULL ELSE datetime('now','localtime') END "
                     'WHERE id = ?', (1 if is_open else 0, id)).rowcount
    conn.commit()
    conn.close()
    return get_now_steps() if n else None


CHECK_IN_DAYS = 14
CHECK_IN_MAX = 300
CHECK_INS_OPEN = 20


def _check_in(r):
    return {'id': r['id'], 'at': r['at'], 'text': r['text'], 'open': r['closed_at'] is None,
            'told': r['told_at'] is not None, 'due': r['at'] <= datetime.now().strftime('%Y-%m-%dT%H:%M')}


def get_check_ins():
    conn = get_conn()
    rows = conn.execute('SELECT * FROM check_in WHERE closed_at IS NULL ORDER BY at, id').fetchall()
    conn.close()
    return [_check_in(r) for r in rows]


def get_check_in(id):
    conn = get_conn()
    r = conn.execute('SELECT * FROM check_in WHERE id = ?', (id,)).fetchone()
    conn.close()
    return _check_in(r) if r else None


def _check_in_at(at):
    try:
        t = datetime.strptime(at, '%Y-%m-%dT%H:%M')
    except (TypeError, ValueError):
        raise ValueError('at is a local time like 2026-12-27T15:00')
    now = datetime.now().replace(second=0, microsecond=0)
    if t < now:
        raise ValueError('That time has passed')
    if t > now + timedelta(days=CHECK_IN_DAYS):
        raise ValueError(f'A check-in is at most {CHECK_IN_DAYS} days ahead')
    return t.strftime('%Y-%m-%dT%H:%M')


def _check_in_text(text):
    if not isinstance(text, str) or not text.strip():
        raise ValueError('text is what to ask then')
    text = ' '.join(text.split())
    if len(text) > CHECK_IN_MAX:
        raise ValueError(f'text is at most {CHECK_IN_MAX} characters')
    return text


def add_check_in(at, text):
    at, text = _check_in_at(at), _check_in_text(text)
    rows = get_check_ins()
    same = next((c for c in rows if c['at'] == at and c['text'].lower() == text.lower()), None)
    if same:
        return same
    if len(rows) >= CHECK_INS_OPEN:
        raise ValueError(f'{CHECK_INS_OPEN} check-ins are open already')
    conn = get_conn()
    id = conn.execute('INSERT INTO check_in (at, text) VALUES (?, ?)', (at, text)).lastrowid
    conn.commit()
    conn.close()
    return get_check_in(id)


def set_check_in(id, at=_UNSET, text=_UNSET, is_open=_UNSET):
    was = get_check_in(id)
    if not was:
        return None
    sets, args = [], []
    if at is not _UNSET and at != was['at']:
        sets.append('at = ?, told_at = NULL')
        args.append(_check_in_at(at))
    if text is not _UNSET:
        sets.append('text = ?')
        args.append(_check_in_text(text))
    if is_open is not _UNSET:
        sets.append("closed_at = CASE WHEN ? THEN NULL ELSE datetime('now','localtime') END")
        args.append(1 if is_open else 0)
    if sets:
        conn = get_conn()
        conn.execute(f"UPDATE check_in SET {', '.join(sets)} WHERE id = ?", (*args, id))
        conn.commit()
        conn.close()
    return get_check_in(id)


def check_in_told(id):
    conn = get_conn()
    n = conn.execute("UPDATE check_in SET told_at = COALESCE(told_at, datetime('now','localtime')) WHERE id = ?",
                     (id,)).rowcount
    conn.commit()
    conn.close()
    return bool(n)


def check_ins_for_phone(seconds):
    by = (datetime.now() - timedelta(seconds=seconds)).strftime('%Y-%m-%dT%H:%M:%S')
    return [c for c in get_check_ins() if not c['told'] and c['at'] + ':00' <= by]
