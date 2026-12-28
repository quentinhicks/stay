from datetime import date as date_cls

from .base import get_conn
from .recurring import step_due_on


METRIC_KINDS = ('scale', 'count', 'yesno', 'text', 'tags')


def _metric_row(r):
    m = dict(r)
    m['active'] = bool(m.get('active', 1))
    return m


def _norm_tags(v):
    if v is None:
        return ''
    parts = v.split() if isinstance(v, str) else [str(x) for x in v]
    seen, out = set(), []
    for t in parts:
        t = t.strip()
        if t and t not in seen:
            seen.add(t)
            out.append(t)
    return ' '.join(out)


def _norm_days(v):
    if v is None:
        return None
    if isinstance(v, (list, tuple, set)):
        v = ''.join(sorted(str(int(d)) for d in v))
    v = ''.join(sorted(set(ch for ch in str(v) if ch in '0123456')))
    return None if v in ('', '0123456') else v


def get_metrics(include_paused=True):
    conn = get_conn()
    where = '' if include_paused else 'WHERE active = 1'
    rows = conn.execute(f'SELECT * FROM metric {where} ORDER BY position, id').fetchall()
    out = [_metric_row(r) for r in rows]
    for m in out:
        rows2 = conn.execute(
            '''SELECT ms.step_id, s.content, f.name AS flow_name
               FROM metric_step ms
               JOIN flow_step s ON s.id = ms.step_id
               JOIN flow f ON f.id = s.flow_id
               WHERE ms.metric_id = ? ORDER BY f.position, f.id, s.position, s.id''',
            (m['id'],)).fetchall()
        m['steps'] = [dict(r) for r in rows2]
        m['step_ids'] = [r['step_id'] for r in rows2]
    conn.close()
    return out


def create_metric(data):
    kind = data.get('kind') if data.get('kind') in METRIC_KINDS else 'scale'
    conn = get_conn()
    pos = conn.execute('SELECT COALESCE(MAX(position), 0) + 1 AS p FROM metric').fetchone()['p']
    cur = conn.execute(
        '''INSERT INTO metric (name, kind, prompt, scale_min, scale_max, unit, position,
                               days_of_week, options)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)''',
        ((data.get('name') or '').strip(), kind, (data.get('prompt') or '').strip(),
         int(data.get('scale_min') or 1), int(data.get('scale_max') or 7),
         (data.get('unit') or '').strip(), pos, _norm_days(data.get('days_of_week')),
         _norm_tags(data.get('options'))))
    mid = cur.lastrowid
    conn.commit()
    conn.close()
    if 'step_ids' in data:
        set_metric_steps(mid, data.get('step_ids') or [])
    return get_metric(mid)


def get_metric(id):
    conn = get_conn()
    row = conn.execute('SELECT * FROM metric WHERE id = ?', (id,)).fetchone()
    out = _metric_row(row) if row else None
    if out:
        out['step_ids'] = [x['step_id'] for x in conn.execute(
            'SELECT step_id FROM metric_step WHERE metric_id = ? ORDER BY step_id',
            (id,)).fetchall()]
    conn.close()
    return out


def update_metric(id, data):
    fields = {}
    for c in ('name', 'prompt', 'unit'):
        if c in data:
            fields[c] = (data[c] or '').strip()
    if data.get('kind') in METRIC_KINDS:
        fields['kind'] = data['kind']
    for c in ('scale_min', 'scale_max', 'position'):
        if c in data and data[c] is not None:
            fields[c] = int(data[c])
    if 'days_of_week' in data:
        fields['days_of_week'] = _norm_days(data['days_of_week'])
    if 'options' in data:
        fields['options'] = _norm_tags(data['options'])
    if 'active' in data:
        fields['active'] = 1 if data['active'] else 0
    conn = get_conn()
    if fields:
        sets = ', '.join(f'{k} = ?' for k in fields)
        conn.execute(f'UPDATE metric SET {sets} WHERE id = ?', list(fields.values()) + [id])
        conn.commit()
    conn.close()
    if 'step_ids' in data:
        set_metric_steps(id, data.get('step_ids') or [])
    return get_metric(id)


def set_metric_steps(metric_id, step_ids):
    conn = get_conn()
    conn.execute('DELETE FROM metric_step WHERE metric_id = ?', (metric_id,))
    for sid in step_ids or []:
        conn.execute('INSERT OR IGNORE INTO metric_step (metric_id, step_id) VALUES (?, ?)',
                     (metric_id, int(sid)))
    conn.commit()
    conn.close()


def delete_metric(id):
    conn = get_conn()
    conn.execute('DELETE FROM metric_entry WHERE metric_id = ?', (id,))
    conn.execute('DELETE FROM metric_step WHERE metric_id = ?', (id,))
    conn.execute('DELETE FROM metric WHERE id = ?', (id,))
    conn.commit()
    conn.close()


def metrics_for_step(step_id, ymd):
    conn = get_conn()
    rows = conn.execute(
        '''SELECT m.* FROM metric m
           JOIN metric_step ms ON ms.metric_id = m.id
           WHERE ms.step_id = ? AND m.active = 1
           ORDER BY m.position, m.id''', (step_id,)).fetchall()
    day = date_cls.fromisoformat(ymd)
    out = []
    for r in rows:
        m = _metric_row(r)
        e = conn.execute(
            'SELECT * FROM metric_entry WHERE date = ? AND metric_id = ? AND step_id = ?',
            (ymd, m['id'], step_id)).fetchone()
        m['entry'] = dict(e) if e else None
        if not step_due_on(m, day) and not m['entry']:
            continue
        out.append(m)
    conn.close()
    return out


def metrics_linked_to_step(step_id):
    conn = get_conn()
    n = conn.execute(
        'SELECT COUNT(*) n FROM metric_step WHERE step_id = ?',
        (step_id,)).fetchone()['n']
    conn.close()
    return n


def set_metric_entry(ymd, metric_id, step_id, value):
    conn = get_conn()
    row = conn.execute('SELECT kind FROM metric WHERE id = ?', (metric_id,)).fetchone()
    kind = row['kind'] if row else 'scale'
    if value is None or (isinstance(value, str) and not value.strip()):
        conn.execute('DELETE FROM metric_entry WHERE date = ? AND metric_id = ? AND step_id = ?',
                     (ymd, metric_id, step_id))
        conn.commit()
        conn.close()
        return None
    num, text = None, None
    if kind in ('text', 'tags'):
        text = _norm_tags(value) if kind == 'tags' else str(value)
        if not text:
            conn.execute('DELETE FROM metric_entry WHERE date = ? AND metric_id = ? '
                         'AND step_id = ?', (ymd, metric_id, step_id))
            conn.commit()
            conn.close()
            return None
    elif kind == 'yesno':
        num = 1 if value in (True, 1, '1', 'yes', 'true') else 0
    else:
        try:
            num = float(value)
        except (TypeError, ValueError):
            conn.close()
            return None
    conn.execute(
        '''INSERT INTO metric_entry (date, metric_id, step_id, value_num, value_text)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(date, metric_id, step_id)
           DO UPDATE SET value_num = excluded.value_num, value_text = excluded.value_text,
                         created_at = datetime('now','localtime')''',
        (ymd, metric_id, step_id, num, text))
    conn.commit()
    out = conn.execute(
        'SELECT * FROM metric_entry WHERE date = ? AND metric_id = ? AND step_id = ?',
        (ymd, metric_id, step_id)).fetchone()
    conn.close()
    return dict(out) if out else None


def metrics_step_complete(step_id, ymd):
    if not metrics_linked_to_step(step_id):
        return False
    return all(m['entry'] for m in metrics_for_step(step_id, ymd))


def metrics_overview(start, end, include_paused=False):
    conn = get_conn()
    where = '' if include_paused else 'WHERE active = 1'
    metrics = [_metric_row(r) for r in conn.execute(
        f'SELECT * FROM metric {where} ORDER BY position, id').fetchall()]
    rows = conn.execute(
        '''SELECT metric_id, date, step_id, value_num, value_text FROM metric_entry
           WHERE date >= ? AND date <= ? ORDER BY date, step_id''', (start, end)).fetchall()
    conn.close()
    by_metric = {}
    for r in rows:
        by_metric.setdefault(r['metric_id'], []).append(dict(r))
    last_day = date_cls.fromisoformat(end)
    for m in metrics:
        entries = by_metric.get(m['id'], [])
        m['entries'] = entries
        m['answered'] = len({e['date'] for e in entries})
        m['last'] = entries[-1] if entries else None
        m['due'] = step_due_on(m, last_day)
    return metrics


def metric_history(metric_id, start, end):
    conn = get_conn()
    rows = conn.execute(
        '''SELECT date, step_id, value_num, value_text FROM metric_entry
           WHERE metric_id = ? AND date >= ? AND date <= ?
           ORDER BY date, step_id''', (metric_id, start, end)).fetchall()
    conn.close()
    return [dict(r) for r in rows]
