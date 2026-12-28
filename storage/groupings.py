from datetime import date as date_cls, timedelta

import day_plan

from .base import get_conn
from .areas import filing_updates
from .day_plans import get_day_plan, _plan_block, _plan_names, _plan_placed, _plan_unplaced


def _label_block(names, label, dur_min):
    cat, title, loc = day_plan.split_label(label)
    return _plan_block(names, {'start': 0, 'end': dur_min, 'cat': cat, 'title': title, 'loc': loc,
                               'notes': [], 'tasks': [], 'kids': [], 'line': None, 'gate': False}, 0)


def _group_row(conn, g, names=None):
    b = _label_block(names or _plan_names(conn), g['label'], g['dur_min'])
    tasks = [{'id': r['id'], 'text': r['content'], 'struck': False} for r in conn.execute(
        'SELECT i.id, i.content FROM block_group_task t JOIN inbox_item i ON i.id = t.item_id '
        'WHERE t.group_id = ? ORDER BY t.position, t.rowid', (g['id'],))]
    placed = conn.execute('SELECT id, date, start_min, end_min FROM day_block WHERE group_id = ?',
                          (g['id'],)).fetchone()
    return dict(g, tasks=tasks, color=b['color'], category=b['category'], title=b['title'],
                loc=day_plan.split_label(g['label'])[2], area_id=b['area_id'],
                domain_id=b['domain_id'], location_id=b['location_id'],
                placed=dict(placed) if placed else None)


def get_groups():
    conn = get_conn()
    names = _plan_names(conn)
    rows = [_group_row(conn, g, names) for g in conn.execute(
        'SELECT * FROM block_group ORDER BY position IS NULL, position, id')]
    conn.close()
    return rows


def get_group(id):
    conn = get_conn()
    g = conn.execute('SELECT * FROM block_group WHERE id = ?', (id,)).fetchone()
    row = _group_row(conn, g) if g else None
    conn.close()
    return row


def create_group(label, dur_min, id=None, tasks=(), gate=False):
    conn = get_conn()
    cur = conn.execute('INSERT INTO block_group (id, label, dur_min, gate) VALUES (?, ?, ?, ?)',
                       (id or None, label, int(dur_min), int(gate or 0)))
    gid = id or cur.lastrowid
    for n, item_id in enumerate(tasks):
        conn.execute('INSERT OR IGNORE INTO block_group_task (group_id, item_id, position) VALUES (?, ?, ?)',
                     (gid, item_id, n))
    conn.commit()
    conn.close()
    return get_group(gid)


def update_group(id, fields):
    conn = get_conn()
    fields = dict(fields)
    if 'title' in fields:
        g = conn.execute('SELECT label FROM block_group WHERE id = ?', (id,)).fetchone()
        cat, _, loc = day_plan.split_label(g['label'] if g else '')
        label = day_plan.join_label(cat, fields.pop('title'), loc)
        if label:
            fields['label'] = label
    for k in ('label', 'dur_min'):
        if k in fields:
            conn.execute(f'UPDATE block_group SET {k} = ? WHERE id = ?', (fields[k], id))
    b = conn.execute('SELECT * FROM day_block WHERE group_id = ?', (id,)).fetchone()
    if b and 'label' in fields:
        conn.execute('UPDATE day_block SET label = ? WHERE id = ?', (fields['label'], b['id']))
    if b and 'dur_min' in fields:
        conn.execute('UPDATE day_block SET end_min = ? WHERE id = ?',
                     (b['start_min'] + int(fields['dur_min']), b['id']))
    conn.commit()
    conn.close()
    return get_group(id)


def delete_group(id):
    conn = get_conn()
    conn.execute('DELETE FROM block_group_task WHERE group_id = ?', (id,))
    conn.execute('DELETE FROM block_group WHERE id = ?', (id,))
    conn.commit()
    conn.close()


def group_add_task(id, item_id, position=None):
    conn = get_conn()
    if position is None:
        position = conn.execute('SELECT COALESCE(MAX(position), -1) + 1 FROM block_group_task '
                                'WHERE group_id = ?', (id,)).fetchone()[0]
    conn.execute('INSERT OR REPLACE INTO block_group_task (group_id, item_id, position) VALUES (?, ?, ?)',
                 (id, item_id, position))
    conn.commit()
    conn.close()
    return get_group(id)


def group_remove_task(id, item_id):
    conn = get_conn()
    conn.execute('DELETE FROM block_group_task WHERE group_id = ? AND item_id = ?', (id, item_id))
    conn.commit()
    conn.close()
    return get_group(id)


def group_plan_text(id, ymd, start_min):
    g = get_group(id)
    if not g:
        return None, None, 'no such grouping'
    body = get_day_plan(ymd)['body']
    start = int(start_min)
    text, line = day_plan.insert_block(body, start, start + g['dur_min'], g['label'],
                                       [(t['text'], t['id']) for t in g['tasks']], gate=int(g.get('gate') or 0))
    if text is None:
        return None, None, 'That time cannot be written into the plan without changing its other lines.'
    return text, line, None


def plan_block_group(ymd, line=None, start=None, label=None):
    body = get_day_plan(ymd)['body']
    it = day_plan.find_block(body, line=line, start=start, label=label)
    if not it:
        return None, None, 'That block is no longer in the plan.'
    text, err = day_plan.remove_block(body, it)
    if err:
        return None, None, err
    tasks = [t['id'] for t in it['tasks'] if t['id'] and not t['struck']]
    return text, {'label': day_plan.full_label(it), 'dur_min': max(15, it['end'] - it['start']),
                  'tasks': tasks, 'start': it['start'], 'end': it['end'],
                  'gate': 2 if it['strict'] else int(it['gate'])}, None


def plan_block_nest(ymd, line, start):
    body = get_day_plan(ymd)['body']
    it = day_plan.find_block(body, line=line)
    if not it:
        return None, None, 'That block is no longer in the plan.'
    return day_plan.nest_block(body, it, int(start))


def plan_blocks_retime(ymd, blocks):
    body = get_day_plan(ymd)['body']
    at = {it['line']: (it['start'], it['end']) for it, _ in day_plan.walk(day_plan.parse(body)['items'])
          if not it['struck']}
    if any(at.get(b['line']) != tuple(b['was']) for b in blocks):
        return None, 'The plan changed meanwhile. Nothing was moved.'
    return day_plan.retime(body, {b['line']: tuple(b['to']) for b in blocks})


def plan_blocks_move(picked, days, minutes):
    texts, units = {}, {}
    for ymd, lines in picked.items():
        text, out, err = day_plan.take_blocks(get_day_plan(ymd)['body'], lines)
        if err:
            return None, err
        texts[ymd] = text
        units[(date_cls.fromisoformat(ymd) + timedelta(days=days)).isoformat()] = out
    for ymd, out in units.items():
        text, err = day_plan.put_blocks(texts[ymd] if ymd in texts else get_day_plan(ymd)['body'], out, minutes)
        if err:
            return None, err
        texts[ymd] = text
    return texts, None


def place_group(id, ymd, start_min):
    conn = get_conn()
    g = conn.execute('SELECT * FROM block_group WHERE id = ?', (id,)).fetchone()
    if not g:
        conn.close()
        return None
    conn.execute('DELETE FROM day_block WHERE group_id = ?', (id,))
    b = _label_block(_plan_names(conn), g['label'], g['dur_min'])
    f = filing_updates(b['area_id'], None if b['area_id'] else b['domain_id'])
    start = int(start_min)
    conn.execute('INSERT INTO day_block (date, start_min, end_min, label, color, area_id, domain_id, group_id)'
                 ' VALUES (?,?,?,?,?,?,?,?)', (ymd, start, start + g['dur_min'], g['label'],
                                               b['color'], f['area_id'], f['domain_id'], id))
    for t in conn.execute('SELECT item_id FROM block_group_task WHERE group_id = ? ORDER BY position',
                          (id,)).fetchall():
        conn.execute('INSERT OR REPLACE INTO engage_placement (date, item_id, minute, anchor) '
                     'VALUES (?, ?, ?, NULL)', (ymd, t['item_id'], start))
        _plan_placed(conn, ymd, t['item_id'])
    conn.execute('DELETE FROM block_group_task WHERE group_id = ?', (id,))
    conn.commit()
    conn.close()
    return get_group(id)


def float_group(id):
    conn = get_conn()
    b = conn.execute('SELECT * FROM day_block WHERE group_id = ?', (id,)).fetchone()
    if b:
        items = [r['item_id'] for r in conn.execute(
            'SELECT item_id FROM engage_placement WHERE date = ? AND minute = ? AND anchor IS NULL',
            (b['date'], b['start_min']))]
        top = conn.execute('SELECT COALESCE(MAX(position), -1) + 1 FROM block_group_task WHERE group_id = ?',
                           (id,)).fetchone()[0]
        for n, item_id in enumerate(items):
            conn.execute('INSERT OR IGNORE INTO block_group_task (group_id, item_id, position) VALUES (?, ?, ?)',
                         (id, item_id, top + n))
            conn.execute('DELETE FROM engage_placement WHERE date = ? AND item_id = ?', (b['date'], item_id))
            _plan_unplaced(conn, b['date'], item_id)
        conn.execute('UPDATE block_group SET dur_min = ?, label = ? WHERE id = ?',
                     (b['end_min'] - b['start_min'], b['label'], id))
        conn.execute('DELETE FROM day_block WHERE id = ?', (b['id'],))
    conn.commit()
    conn.close()
    return get_group(id)
