import re
from datetime import date as date_cls, timedelta

import day_plan

from .base import get_conn, _hhmm_to_min
from .areas import filing_updates


def _planned_dates(conn, dates):
    marks = ', '.join('?' * len(dates))
    return {r['date'] for r in conn.execute(
        f'SELECT date FROM day_plan WHERE replaces = 1 AND date IN ({marks})', tuple(dates))}


PLAN_NO_CATEGORY = '#8c9298'
NAME_STOP_WORDS = {'the', 'of', 'and', 'a', 'an', 'to', 'at', 'on', 'for', 'in', 'schedule', 'events'}


def _name_words(s):
    return {w for w in re.split(r'[^a-z0-9]+', re.sub(r'[@#:]', ' ', (s or '').lower()))
            if len(w) > 1 and w not in NAME_STOP_WORDS}


def _hash_color(key):
    x = 5381
    for ch in key.lower():
        x = ((x * 33) ^ ord(ch)) & 0xffffffff
    h, s, light = x % 360, 0.45, 0.62
    a = s * min(light, 1 - light)

    def f(n):
        k = (n + h / 30) % 12
        return round((light - a * max(-1, min(k - 3, 9 - k, 1))) * 255)
    return '#%02x%02x%02x' % (f(0), f(8), f(4))


def _name_color(groups, name):
    key = re.sub(r'[@#:]', '', name or '').strip()
    if not key:
        return PLAN_NO_CATEGORY
    words = _name_words(key)
    for group in groups:
        for n, c in group:
            if n.strip().lower() == key.lower() and c:
                return c
        for n, c in group:
            if c and words & _name_words(n):
                return c
    return _hash_color(key)


def _plan_names(conn):
    areas = {r['name'].strip().lower(): (r['id'], r['domain_id']) for r in conn.execute(
        'SELECT id, name, domain_id FROM area WHERE active = 1 ORDER BY id DESC')}
    places = {r['name'].strip().lower(): r['id'] for r in conn.execute(
        'SELECT id, name FROM location ORDER BY id DESC')}
    first = [(r['label'], r['color']) for r in conn.execute(
        'SELECT label, color FROM recurring_block UNION ALL SELECT label, color FROM day_block')]
    first += [(r['name'], r['color']) for r in conn.execute(
        'SELECT a.name, b.color FROM area a JOIN recurring_block b ON b.area_id = a.id '
        'WHERE a.active = 1 ORDER BY b.id')]
    cals = [(r['name'], r['color']) for r in conn.execute(
        'SELECT name, color FROM calendar_source WHERE active = 1 ORDER BY id')]
    return areas, places, (first, cals)


def _plan_tasks(it):
    return [{'id': t['id'], 'text': t['text'], 'struck': t['struck'], 'line': t['line']} for t in it['tasks']]


def _plan_block(names, it, offset):
    areas, places, groups = names
    area_id, domain_id = areas.get(it['cat'].lower(), (None, None)) if it['cat'] else (None, None)
    loc_id = places.get(it['loc'].lower()) if it['loc'] else None
    label = day_plan.label_of(it)
    if it['loc'] and not loc_id:
        label += f" @ {it['loc']}"
    return {'label': label, 'title': it['title'], 'start': it['start'] + offset,
            'end': it['end'] + offset, 'color': _name_color(groups, it['cat']),
            'area_id': area_id, 'domain_id': domain_id, 'location_id': loc_id,
            'notes': it['notes'], 'tasks': _plan_tasks(it), 'category': it['cat'],
            'line': it['line'], 'gate': it['gate'],
            'kids': [_plan_block(names, k, offset) for k in it['kids'] if not k['struck']]}


def _plan_segments(conn, on_date, offset):
    row = conn.execute('SELECT body FROM day_plan WHERE date = ?', (on_date,)).fetchone()
    if not row:
        return []
    names = _plan_names(conn)
    out = []
    for i, it in enumerate(day_plan.parse(row['body'])['items']):
        seg = _plan_block(names, it, offset)
        if seg['end'] <= 0:
            continue
        seg.update({'block_id': None, 'day_block_id': None, 'plan_date': on_date,
                    'plan_index': i, 'date': on_date, 'overridden': False,
                    'cancelled': False, 'description': '', 'priority': None,
                    'scheduled_change': False, 'crossed': it['struck']})
        out.append(seg)
        if not it['struck']:
            for k, parent in day_plan.walk(it['kids'], it):
                if k['struck'] and not parent['struck'] and k['end'] + offset > 0:
                    out.append(dict(seg, **dict(_plan_block(names, k, offset), kids=[]), crossed=True))
    return out


def day_plans_with_strict(ymd):
    conn = get_conn()
    rows = conn.execute("SELECT date, body FROM day_plan WHERE date >= ? AND body LIKE '%!!%' "
                        'ORDER BY date', (ymd,)).fetchall()
    conn.close()
    return [(r['date'], r['body']) for r in rows]


def find_in_plans(q):
    words = q.lower().split()
    if not words:
        return []
    conn = get_conn()
    rows = conn.execute('SELECT date, body FROM day_plan ORDER BY date').fetchall()
    conn.close()
    out = []
    for r in rows:
        body = r['body'].lower()
        if not all(w in body for w in words):
            continue
        P = day_plan.parse(r['body'])
        names = [': '.join(x for x in (it['cat'], it['title']) if x) or 'Plan'
                 for it, _ in day_plan.walk(P['items'])] + [f['label'] for f in P['frames']]
        out += [{'date': r['date'], 'label': n} for n in names if all(w in n.lower() for w in words)]
    return out


def get_day_plan(ymd):
    conn = get_conn()
    row = conn.execute('SELECT body, replaces FROM day_plan WHERE date = ?', (ymd,)).fetchone()
    body = row['body'] if row else ''
    replaces = bool(row and row['replaces'])
    P = day_plan.parse(body)
    groups = _plan_names(conn)[2] if P['frames'] else None
    conn.close()
    return {'date': ymd, 'body': body, 'replaces': replaces, 'skipped': P['skipped'],
            'frames': [{'start': f['start'], 'end': f['end'], 'label': f['label'],
                        'line': f['line'], 'color': _name_color(groups, f['label']),
                        'tasks': _plan_tasks(f)} for f in P['frames']]}


def plan_suggestion(ymd):
    conn = get_conn()
    week = (date_cls.fromisoformat(ymd) - timedelta(days=7)).isoformat()
    rows = [('week', conn.execute("SELECT date, body FROM day_plan WHERE date = ? AND TRIM(body) != ''",
                                  (week,)).fetchone()),
            ('latest', conn.execute("SELECT date, body FROM day_plan WHERE date < ? AND TRIM(body) != '' "
                                    'ORDER BY date DESC LIMIT 1', (ymd,)).fetchone())]
    conn.close()
    for why, row in rows:
        body = row and day_plan.template(row['body'])
        if body and body.strip():
            return {'date': row['date'], 'body': body, 'why': why}
    return None


def set_day_plan(ymd, body, base=None, guard=None, nest=False):
    conn = get_conn()
    row = conn.execute('SELECT body FROM day_plan WHERE date = ?', (ymd,)).fetchone()
    stored = row['body'] if row else ''
    base = stored if base is None else base
    body = day_plan.nest_typed(body or '', base) if nest else (body or '')
    body, complete = _plan_sync(conn, ymd, body, base, stored)
    refusal = guard and guard(stored, body)
    if refusal:
        conn.rollback()
        conn.close()
        return {'refused': refusal}
    _plan_store(conn, ymd, body)
    conn.commit()
    conn.close()
    out = get_day_plan(ymd)
    out['complete'] = complete
    return out


def set_day_plan_replaces(ymd, on):
    conn = get_conn()
    n = conn.execute('UPDATE day_plan SET replaces = ? WHERE date = ?', (1 if on else 0, ymd)).rowcount
    conn.commit()
    conn.close()
    return bool(n)


def _plan_store(conn, ymd, body):
    if body.strip():
        conn.execute("INSERT INTO day_plan (date, body) VALUES (?, ?) ON CONFLICT(date) DO "
                     "UPDATE SET body = excluded.body, updated_at = datetime('now','localtime')",
                     (ymd, body))
    else:
        conn.execute('DELETE FROM day_plan WHERE date = ?', (ymd,))


def _plan_sync(conn, ymd, text, base, stored):
    if not text.strip():
        conn.execute("DELETE FROM engage_placement WHERE date = ? AND anchor = 'plan'", (ymd,))
        return text, []
    lines = text.split('\n')
    tasks, P = day_plan.tasks_of(text)
    base_tasks = {t['id']: t for t in day_plan.tasks_of(base)[0] if t['id']}
    stored_tasks = {t['id']: t for t in day_plan.tasks_of(stored)[0] if t['id']}
    present = {t['id'] for t in tasks if t['id']}
    known = present | set(base_tasks) | set(stored_tasks)
    rows = {r['id']: dict(r) for r in conn.execute(
        f"SELECT id, content, status FROM inbox_item WHERE id IN ({', '.join('?' * len(known))})",
        tuple(known))} if known else {}
    spare = {t['text']: i for i, t in stored_tasks.items()
             if i not in present and i not in base_tasks and i in rows}
    areas = _plan_names(conn)[0]
    complete = []
    for t in tasks:
        owner = t['owner']
        if not t['id']:
            if t['struck'] or len(t['text']) < 2:
                continue
            t['id'] = spare.pop(t['text'], None)
            if t['id'] is None:
                area_id = areas.get((owner.get('cat') or '').lower(), (None, None))[0]
                f = filing_updates(area_id, None)
                t['id'] = conn.execute(
                    "INSERT INTO inbox_item (content, status, area_id, domain_id, defer_until) "
                    "VALUES (?, 'active', ?, ?, ?)",
                    (t['text'], f['area_id'], f['domain_id'],
                     ymd if ymd > date_cls.today().isoformat() else None)).lastrowid
            rows[t['id']] = {'id': t['id'], 'content': t['text'], 'status': 'active'}
            present.add(t['id'])
            lines[t['idx']] = day_plan.with_id(lines[t['idx']], t['id'])
        elif t['id'] not in rows:
            if t['struck']:
                continue
            was = base_tasks.get(t['id'])
            if not (was and was['struck']):
                lines[t['idx']] = day_plan.strike_line(lines[t['idx']])
                continue
            conn.execute("INSERT INTO inbox_item (id, content, status) VALUES (?, ?, 'active')",
                         (t['id'], t['text']))
            rows[t['id']] = {'id': t['id'], 'content': t['text'], 'status': 'active'}
        elif t['struck']:
            complete.append(t['id'])
            continue
        elif t['text'] and rows[t['id']]['content'] != t['text']:
            was = base_tasks.get(t['id'])
            if was and was['text'] == t['text'] and rows[t['id']]['content'].strip():
                lines[t['idx']] = day_plan.rename_line(lines[t['idx']], rows[t['id']]['content'].strip())
            else:
                conn.execute('UPDATE inbox_item SET content = ? WHERE id = ?', (t['text'], t['id']))
        conn.execute("INSERT OR REPLACE INTO engage_placement (date, item_id, minute, anchor) "
                     "VALUES (?, ?, ?, 'plan')", (ymd, t['id'], owner['start']))
    for gone in set(base_tasks) - present:
        conn.execute('DELETE FROM engage_placement WHERE date = ? AND item_id = ?', (ymd, gone))
    seen = present | set(base_tasks)
    for p in conn.execute(
            """SELECT p.item_id, p.minute, i.content FROM engage_placement p
                 JOIN inbox_item i ON i.id = p.item_id
                WHERE p.date = ? AND i.status = 'active' ORDER BY p.minute, p.item_id""",
            (ymd,)).fetchall():
        if p['item_id'] not in seen:
            lines = _plan_take(conn, ymd, lines, P, p)
            seen.add(p['item_id'])
    return '\n'.join(lines), complete


def _plan_take(conn, ymd, lines, P, p):
    m = p['minute']
    span, label = _block_at(conn, ymd, m) or ((m, m + 1), '')
    depth = {}
    for it, parent in day_plan.walk(P['items']):
        depth[id(it)] = depth[id(parent)] + 1 if parent is not None else 0
    cands = [it for it, _ in _plan_live(P['items']) if it['start'] < span[1] and it['end'] > span[0]]
    if not cands:
        return lines
    over = lambda it: min(span[1], it['end']) - max(span[0], it['start'])
    same = [it for it in cands if label and (it['cat'] or '').lower() == label.lower()]
    target = max(same or cands, key=lambda it: (over(it), depth[id(it)], -it['start']))
    after, indent = day_plan.task_insert_at(lines, target)
    lines = lines[:after + 1] + [day_plan.task_line(indent, p['content'], p['item_id'])] + lines[after + 1:]
    conn.execute("UPDATE engage_placement SET minute = ?, anchor = 'plan' WHERE date = ? AND item_id = ?",
                 (target['start'], ymd, p['item_id']))
    P.update(day_plan.parse('\n'.join(lines)))
    return lines


def _plan_live(items):
    gated = set()
    for it, parent in day_plan.walk(items):
        if it['gate'] or (parent is not None and id(parent) in gated):
            gated.add(id(it))
        elif not it['struck']:
            yield it, parent


def _block_at(conn, ymd, minute):
    for r in conn.execute('SELECT start_min, end_min, label FROM day_block WHERE date = ?', (ymd,)):
        if r['start_min'] == minute:
            return (r['start_min'], r['end_min']), r['label']
    dow = date_cls.fromisoformat(ymd).weekday()
    for r in conn.execute('SELECT * FROM recurring_block WHERE active = 1 AND day_of_week = ?', (dow,)):
        ov = conn.execute('SELECT * FROM block_override WHERE block_id = ? AND date = ?',
                          (r['id'], ymd)).fetchone()
        st = ov['start_time'] if ov and ov['start_time'] else r['start_time']
        en = ov['end_time'] if ov and ov['end_time'] else r['end_time']
        if _hhmm_to_min(st) == minute:
            return (minute, _hhmm_to_min(en) + (1440 if en < st else 0)), r['label']
    return None


def _plan_edit_lines(conn, item_id, edit):
    tag = f'%[{day_plan.hex_id(item_id)}]%'
    for r in conn.execute('SELECT date, body FROM day_plan WHERE body LIKE ?', (tag,)).fetchall():
        lines = r['body'].split('\n')
        for t in day_plan.tasks_of(r['body'])[0]:
            if t['id'] == item_id:
                lines[t['idx']] = edit(lines[t['idx']])
        body = '\n'.join(l for l in lines if l is not None)
        if body != r['body']:
            _plan_store(conn, r['date'], body)


def _plan_placed(conn, ymd, item_id):
    row = conn.execute('SELECT body FROM day_plan WHERE date = ?', (ymd,)).fetchone()
    if not row:
        return
    if any(t['id'] == item_id for t in day_plan.tasks_of(row['body'])[0]):
        return
    p = conn.execute("""SELECT p.item_id, p.minute, i.content FROM engage_placement p
                          JOIN inbox_item i ON i.id = p.item_id
                         WHERE p.date = ? AND p.item_id = ? AND i.status = 'active'""",
                     (ymd, item_id)).fetchone()
    if p:
        P = day_plan.parse(row['body'])
        _plan_store(conn, ymd, '\n'.join(_plan_take(conn, ymd, row['body'].split('\n'), P, p)))


def _plan_unplaced(conn, ymd, item_id):
    row = conn.execute('SELECT body FROM day_plan WHERE date = ?', (ymd,)).fetchone()
    if not row:
        return
    drop = {t['idx'] for t in day_plan.tasks_of(row['body'])[0] if t['id'] == item_id}
    if drop:
        _plan_store(conn, ymd, '\n'.join(l for i, l in enumerate(row['body'].split('\n'))
                                         if i not in drop))
