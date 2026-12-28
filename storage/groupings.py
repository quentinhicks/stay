from datetime import date as date_cls, timedelta

import day_plan

from .base import db, write, Refused
from .day_plans import get_day_plan, _plan_block, _plan_names, _plan_unplaced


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
                location_id=b['location_id'],
                placed=dict(placed) if placed else None)


def get_groups():
    with db() as conn:
        names = _plan_names(conn)
        return [_group_row(conn, g, names) for g in conn.execute(
            'SELECT * FROM block_group ORDER BY position IS NULL, position, id')]


def get_group(id):
    with db() as conn:
        g = conn.execute('SELECT * FROM block_group WHERE id = ?', (id,)).fetchone()
        return _group_row(conn, g) if g else None


def create_group(label, dur_min, id=None, tasks=(), gate=False):
    with db() as conn:
        cur = conn.execute('INSERT INTO block_group (id, label, dur_min, gate) VALUES (?, ?, ?, ?)',
                           (id or None, label, int(dur_min), int(gate or 0)))
        gid = id or cur.lastrowid
        for n, item_id in enumerate(tasks):
            conn.execute('INSERT OR IGNORE INTO block_group_task (group_id, item_id, position) VALUES (?, ?, ?)',
                         (gid, item_id, n))
    return get_group(gid)


def update_group(id, fields):
    with db() as conn:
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
    return get_group(id)


def delete_group(id):
    with db() as conn:
        conn.execute('DELETE FROM block_group_task WHERE group_id = ?', (id,))
        conn.execute('DELETE FROM block_group WHERE id = ?', (id,))


def group_add_task(id, item_id, position=None):
    with db() as conn:
        if position is None:
            position = conn.execute('SELECT COALESCE(MAX(position), -1) + 1 FROM block_group_task '
                                    'WHERE group_id = ?', (id,)).fetchone()[0]
        conn.execute('INSERT OR REPLACE INTO block_group_task (group_id, item_id, position) VALUES (?, ?, ?)',
                     (id, item_id, position))
    return get_group(id)


def group_remove_task(id, item_id):
    write('DELETE FROM block_group_task WHERE group_id = ? AND item_id = ?', (id, item_id))
    return get_group(id)


def _or_refused(got):
    *out, err = got
    if err:
        raise Refused(err, 409)
    return out[0] if len(out) == 1 else out


def group_plan_text(id, ymd, start_min):
    g = get_group(id)
    if not g:
        raise Refused('no such grouping', 409)
    body = get_day_plan(ymd)['body']
    start = int(start_min)
    text, line = day_plan.insert_block(body, start, start + g['dur_min'], g['label'],
                                       [(t['text'], t['id']) for t in g['tasks']], gate=int(g.get('gate') or 0))
    if text is None:
        raise Refused('That time cannot be written into the plan without changing its other lines.', 409)
    return text, line


def plan_blocks_group(ymd, blocks=(), start=None, label=None):
    body = get_day_plan(ymd)['body']
    if not blocks:
        it = day_plan.find_block(body, start=start, label=label)
        blocks = [{'line': it['line']}] if it else []
    if not blocks:
        raise Refused('That block is no longer in the plan.', 409)
    if _hours_differ(body, [b for b in blocks if b.get('was')]):
        raise Refused('The plan changed meanwhile. Nothing was moved.', 409)
    return _or_refused(day_plan.loosen(body, [b['line'] for b in blocks]))


def _hours_differ(body, blocks):
    at = {it['line']: (it['start'], it['end']) for it, _ in day_plan.walk(day_plan.parse(body)['items'])
          if not it['struck']}
    return any(at.get(b['line']) != tuple(b['was']) for b in blocks)


def plan_block_nest(ymd, line, start):
    body = get_day_plan(ymd)['body']
    it = day_plan.find_block(body, line=line)
    if not it:
        raise Refused('That block is no longer in the plan.', 409)
    return _or_refused(day_plan.nest_block(body, it, int(start)))


def plan_blocks_retime(ymd, blocks):
    body = get_day_plan(ymd)['body']
    if _hours_differ(body, blocks):
        raise Refused('The plan changed meanwhile. Nothing was moved.', 409)
    return _or_refused(day_plan.retime(body, {b['line']: tuple(b['to']) for b in blocks},
                                       [b['line'] for b in blocks if b.get('out')]))


def plan_blocks_move(picked, days, minutes):
    texts, units = {}, {}
    for ymd, lines in picked.items():
        texts[ymd], out = _or_refused(day_plan.take_blocks(get_day_plan(ymd)['body'], lines))
        units[(date_cls.fromisoformat(ymd) + timedelta(days=days)).isoformat()] = out
    for ymd, out in units.items():
        texts[ymd] = _or_refused(day_plan.put_blocks(
            texts[ymd] if ymd in texts else get_day_plan(ymd)['body'], out, minutes))
    return texts


def float_group(id):
    with db() as conn:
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
    return get_group(id)
