import os
import re
import sys
from datetime import date as date_cls, datetime

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import day_plan
from gates_mcp import DAYS, ToolError, call, main, need_date, need_reason

FOUND_MAX = 60


def clock(m):
    return f'{m // 60:02d}:{m % 60:02d}'


def minute(a, key):
    m = re.match(r'^(\d{1,2}):([0-5]\d)$', str(a.get(key) or '').strip())
    if not m or int(m.group(1)) > 48:
        raise ToolError(f'{key} must be HH:MM, 24-hour; after midnight goes on counting (24:30)')
    return int(m.group(1)) * 60 + int(m.group(2))


def hours(a, start='start', end='end'):
    s, e = minute(a, start), minute(a, end)
    if e <= s:
        e += 1440
    if e - s < 5 or e > 2880:
        raise ToolError(f'{end} must be after {start}')
    return s, e


def whole(a, key):
    try:
        return int(a.get(key))
    except (TypeError, ValueError):
        raise ToolError(f'{key} must be a whole number')


UNDO = []


def undoable(words, sends, plans=None):
    UNDO.append({'words': words, 'sends': sends, 'plans': plans or {}})
    del UNDO[:-30]


def undo_last(a):
    reason = need_reason(a)
    if not UNDO:
        raise ToolError('nothing of yours to undo in this session')
    last = UNDO[-1]
    for ymd, body in last['plans'].items():
        if call('GET', f'/api/day-plan/{ymd}')['body'] != body:
            raise ToolError(f'the plan of {ymd} was changed since, so undoing "{last["words"]}" would '
                            'lose that. Read it and change it back by hand.')
    UNDO.pop()
    for method, path, body in last['sends']:
        call(method, path, body, reason)
    return {'ok': True, 'undid': last['words'], 'left_to_undo': len(UNDO)}


def read(ymd):
    return call('GET', f'/api/day-plan/{ymd}')


def live(items):
    return sorted((i for i in items if not i['struck']), key=lambda i: (i['start'], i['line']))


def leaves(items):
    for i in live(items):
        kids = live(i['kids'])
        yield from leaves(kids) if kids else [i]


def block_line(it, frames=()):
    out = {'line': it['line'], 'start': clock(it['start']), 'end': clock(it['end']),
           'label': day_plan.full_label(it)}
    at = day_plan.places_of(frames, it['start'], it['end'])
    if at:
        out['during_place'] = at
    if it['gate']:
        out['photo_gate'] = 'strict' if it['strict'] else 'normal'
    if it['struck']:
        out['crossed_out'] = True
    if it['tasks']:
        out['tasks'] = [{'item_id': t['id'], 'text': t['text'], 'done': t['struck']} for t in it['tasks']]
    if it['kids']:
        out['inside'] = [block_line(k, frames) for k in it['kids']]
    return out


def shown(p):
    P = day_plan.parse(p['body'])
    out = {'date': p['date'], 'body': p['body'], 'replaces_the_day': bool(p.get('replaces')),
           'blocks': [block_line(i, P['frames']) for i in P['items']]}
    if P['frames']:
        out['places'] = [{'line': f['line'], 'start': clock(f['start']), 'end': clock(f['end']),
                          'place': f['label'],
                          'tasks': [{'item_id': t['id'], 'text': t['text'], 'done': t['struck']}
                                    for t in f['tasks']]} for f in P['frames']]
    if P['skipped']:
        out['lines_not_understood'] = P['skipped']
    ends = list(leaves(P['items']))
    over = [f"{day_plan.full_label(a)} and {day_plan.full_label(b)}" for n, a in enumerate(ends)
            for b in ends[n + 1:] if a['start'] < b['end'] and b['start'] < a['end']]
    if over:
        out['overlapping'] = over
    if p.get('suggestion'):
        out['earlier_plan_to_start_from'] = p['suggestion']
    if p.get('unfinished'):
        out['could_not_finish_items'] = p['unfinished']
    return out


def ids_in(body):
    return {t['id'] for t in day_plan.tasks_of(body)[0] if t['id']}


def write(p, body, reason, words):
    ymd, was = p['date'], p['body']
    crossed = {t['id'] for t in day_plan.tasks_of(body)[0] if t['id'] and t['struck']} \
        - {t['id'] for t in day_plan.tasks_of(was)[0] if t['struck']}
    snaps = [s for s in (snapshot(i) for i in sorted(crossed)) if s]
    had = ids_in(was) | ids_in(body)
    saved = call('PUT', f'/api/day-plan/{ymd}', {'body': body, 'base': was}, reason)
    back = [('POST', '/api/inbox/restore', s) for s in snaps]
    back.append(('PUT', f'/api/day-plan/{ymd}', {'body': was, 'base': saved['body']}))
    if p.get('replaces') and was.strip():
        back.append(('PUT', f'/api/day-plan/{ymd}', {'replaces': True}))
    back += [('DELETE', f'/api/inbox/{i}', None) for i in sorted(ids_in(saved['body']) - had)]
    undoable(words, back, {ymd: saved['body']})
    return dict(shown(saved), ok=True)


def snapshot(item_id):
    try:
        return call('GET', f'/api/inbox/{item_id}/snapshot')
    except ToolError:
        return None


def owner(p, a):
    line, start = whole(a, 'line'), minute(a, 'start')
    P = day_plan.parse(p['body'])
    it = next((i for i in [b for b, _ in day_plan.walk(P['items'])] + P['frames'] if i['line'] == line), None)
    if not it or it['start'] != start or it['struck']:
        raise ToolError(f'line {line} is not a block starting {clock(start)} on {p["date"]} any more. '
                        'Read plan_view again.')
    return it


def block(p, a):
    it = owner(p, a)
    if it.get('frame'):
        raise ToolError('that line is a place (@), not a block: change it with plan_write')
    return it


def plan_view(a):
    return shown(read(need_date(a)))


def plan_write(a):
    ymd, reason = need_date(a), need_reason(a)
    p = read(ymd)
    if not isinstance(a.get('body'), str) and not isinstance(a.get('replaces_the_day'), bool):
        raise ToolError('give body, or replaces_the_day')
    out = None
    if isinstance(a.get('body'), str):
        if a.get('base') != p['body']:
            raise ToolError('base must be the body plan_view gives now. The plan is not what you '
                            'started from: read it again and make your change to that.')
        out = write(p, a['body'], reason, f'wrote the plan of {ymd}')
    if isinstance(a.get('replaces_the_day'), bool):
        on, now = a['replaces_the_day'], read(ymd)
        if bool(now.get('replaces')) != on:
            saved = call('PUT', f'/api/day-plan/{ymd}', {'replaces': on}, reason)
            undoable(f'switched whether the plan of {ymd} replaces the day',
                     [('PUT', f'/api/day-plan/{ymd}', {'replaces': not on})], {ymd: saved['body']})
        out = dict(shown(read(ymd)), ok=True)
    return out


def refuse_overlap(a, p, s, e, label):
    if a.get('allow_overlap'):
        return
    cat = day_plan.split_label(label)[0].lower()
    hit = [f"{day_plan.full_label(i)} {clock(i['start'])}-{clock(i['end'])}"
           for i in leaves(day_plan.parse(p['body'])['items']) if i['start'] < e and s < i['end']]
    hit += [f"{day_plan.full_label(i)} {clock(i['start'])}-{clock(i['end'])}"
            for i in live(day_plan.parse(p['body'])['items'])
            if live(i['kids']) and i['cat'].lower() != cat and i['start'] < e and s < i['end']]
    if hit:
        raise ToolError(f'{clock(s)}-{clock(e)} overlaps {"; ".join(dict.fromkeys(hit))}. Move that first '
                        'if he asked for it, or pass allow_overlap=true.')


GATES = {None: 0, '': 0, 'none': 0, 'normal': 1, 'strict': 2}


def need_label(a):
    label = ' '.join(str(a.get('label') or '').split())
    if not label:
        raise ToolError('a block needs a label, e.g. "Work: Write the report @ Library"')
    return label


def plan_add_block(a):
    ymd, reason = need_date(a), need_reason(a)
    s, e = hours(a)
    label = need_label(a)
    if a.get('photo_gate') not in GATES:
        raise ToolError('photo_gate is normal or strict')
    p = read(ymd)
    refuse_overlap(a, p, s, e, label)
    tasks = [(' '.join(str(t).split()), None) for t in a.get('new_tasks') or [] if str(t).strip()]
    body, _ = day_plan.insert_block(p['body'], s, e, label, tasks, gate=GATES[a.get('photo_gate')])
    if body is None:
        raise ToolError('that time cannot be written into the plan without changing its other lines')
    return write(p, body, reason, f'added {label} to {ymd}')


def plan_add_place(a):
    ymd, reason = need_date(a), need_reason(a)
    s, e = hours(a)
    name = ' '.join(str(a.get('place') or '').split()).lstrip('@ ').rstrip('. ')
    if not name:
        raise ToolError('give the place, e.g. "Plane"')
    p = read(ymd)
    if any((f['start'], f['end'], f['label'].lower()) == (s, e, name.lower())
           for f in day_plan.parse(p['body'])['frames']):
        raise ToolError(f'@ {name} already stands there, {clock(s)}-{clock(e)}')
    body, _ = day_plan.insert_place(p['body'], s, e, name)
    if body is None:
        raise ToolError('those hours cannot be written as a place on that day: a place starts by 06:00 the next morning')
    return write(p, body, reason, f'put @ {name} on {ymd}')


def plan_rename_block(a):
    ymd, reason, label = need_date(a), need_reason(a), need_label(a)
    p = read(ymd)
    it = block(p, a)
    lines = p['body'].split('\n')
    m = day_plan.LINE_RE.match(lines[it['line'] - 1])
    if not m:
        raise ToolError('that line has marks in it: change it with plan_write')
    lines[it['line'] - 1] = f'{m.string[:m.start(7)].rstrip()} {label}'
    return write(p, '\n'.join(lines), reason, f'renamed {day_plan.full_label(it)}')


def reflow(items, line, new):
    at, up = {}, {}
    it = next(i for i, _ in day_plan.walk(items) if i['line'] == line)

    def note(i, parent):
        at[i['line']], up[i['line']] = [i['start'], i['end']], parent
        for k in live(i['kids']):
            note(k, i)
    for i in live(items):
        note(i, None)

    def shift(i, d):
        at[i['line']] = [v + d for v in at[i['line']]]
        for k in live(i['kids']):
            shift(k, d)

    def over(x, y):
        (a, b), (c, d) = at[x['line']], at[y['line']]
        return a < d and c < b

    lapped = lambda x, y: x['start'] < y['end'] and y['start'] < x['end']
    if new[1] - new[0] == it['end'] - it['start']:
        shift(it, new[0] - it['start'])
    else:
        at[it['line']] = list(new)
        if any(k['start'] < new[0] or k['end'] > new[1] for k in live(it['kids'])):
            raise ToolError('blocks inside it stand outside those hours: move them first')
    x = it
    while x is not None:
        parent = up[x['line']]
        beside = live(parent['kids'] if parent else items)
        done = [x]
        for o in beside:
            if o is x:
                continue
            while True:
                ends = [at[d['line']][1] for d in done if over(d, o) and not lapped(d, o)]
                if not ends:
                    break
                if o['start'] < x['start']:
                    raise ToolError(f"it would run into {day_plan.full_label(o)}, which starts before it "
                                    f"({clock(o['start'])}-{clock(o['end'])}). Move or shorten that first.")
                shift(o, max(ends) - at[o['line']][0])
            done.append(o)
        if parent:
            s = min(at[k['line']][0] for k in beside)
            e = max(at[k['line']][1] for k in beside)
            was_s, was_e = min(k['start'] for k in beside), max(k['end'] for k in beside)
            edge = at[parent['line']]
            at[parent['line']] = [s if parent['start'] == was_s else min(s, edge[0]),
                                  e if parent['end'] == was_e else max(e, edge[1])]
        x = parent
    return {ln: tuple(se) for ln, se in at.items()}


def moved_days(res, reason, words):
    back, plans = [], {}
    for d in reversed(res['days']):
        back.append(('PUT', f"/api/day-plan/{d['date']}", {'body': d['before'], 'base': d['after']}))
        if d.get('replaces'):
            back.append(('PUT', f"/api/day-plan/{d['date']}", {'replaces': True}))
        plans[d['date']] = d['after']
    undoable(words, back, plans)
    return {'ok': True, 'days': [shown(read(d['date'])) for d in res['days']]}


def retime(p, want, reason, words):
    at = {i['line']: (i['start'], i['end']) for i, _ in day_plan.walk(day_plan.parse(p['body'])['items'])}
    change = [{'line': ln, 'was': list(at[ln]), 'to': list(se)} for ln, se in sorted(want.items()) if at[ln] != se]
    if not change:
        return {'ok': True, 'note': 'it already has those hours', 'days': [shown(p)]}
    return moved_days(call('POST', '/api/plan-blocks/retime', {'date': p['date'], 'blocks': change}, reason),
                      reason, words)


def plan_change_hours(a):
    ymd, reason = need_date(a), need_reason(a)
    new = hours(a, 'new_start', 'new_end')
    p = read(ymd)
    it = block(p, a)
    return retime(p, reflow(day_plan.parse(p['body'])['items'], it['line'], new), reason,
                  f'changed the hours of {day_plan.full_label(it)}')


def plan_shift_from(a):
    ymd, reason, by = need_date(a), need_reason(a), whole(a, 'minutes')
    p = read(ymd)
    it = block(p, a)
    tops = live(day_plan.parse(p['body'])['items'])
    if it['line'] not in {i['line'] for i in tops}:
        raise ToolError('that block is inside another one: give the block that holds it')
    moving = [i for i in tops if (i['start'], i['line']) >= (it['start'], it['line'])]
    stay = {i['line'] for i in tops} - {i['line'] for i in moving}
    for o in tops:
        if o['line'] not in stay or by > 0:
            continue
        hit = next((i for i in moving if o['start'] < i['end'] + by and i['start'] + by < o['end']
                    and not (o['start'] < i['end'] and i['start'] < o['end'])), None)
        if hit:
            raise ToolError(f"it would run into {day_plan.full_label(o)} "
                            f"({clock(o['start'])}-{clock(o['end'])}), which stays")
    want = {k['line']: (k['start'] + by, k['end'] + by) for k, _ in day_plan.walk(moving) if not k['struck']}
    return retime(p, want, reason, f'moved the rest of {ymd} by {by} minutes')


def plan_move_blocks(a):
    ymd, reason = need_date(a), need_reason(a)
    to = need_date(a, 'to_date') if a.get('to_date') else ymd
    p = read(ymd)
    named = a.get('blocks')
    if not isinstance(named, list) or not named or not all(isinstance(b, dict) for b in named):
        raise ToolError('blocks is a list of {line, start}, from plan_view')
    its = [block(p, b) for b in named]
    if a.get('new_start'):
        by = minute(a, 'new_start') - min(i['start'] for i in its)
    else:
        by = whole(a, 'minutes') if a.get('minutes') is not None else 0
    days = (date_cls.fromisoformat(to) - date_cls.fromisoformat(ymd)).days
    if not days and not by:
        raise ToolError('give to_date, new_start or minutes')
    res = call('POST', '/api/plan-blocks/move',
               {'blocks': [{'date': ymd, 'line': i['line']} for i in its], 'days': days, 'minutes': by}, reason)
    return moved_days(res, reason, 'moved ' + ', '.join(day_plan.full_label(i) for i in its))


def plan_remove_block(a):
    ymd, reason, to = need_date(a), need_reason(a), a.get('to')
    if to not in ('groupings', 'delete'):
        raise ToolError('to is groupings (kept there, its tasks with it) or delete (its tasks go back to the to-do list)')
    p = read(ymd)
    it = block(p, a)
    name = day_plan.full_label(it)
    if to == 'delete':
        raw = day_plan.find_block(p['body'], line=it['line'])
        body, err = day_plan.remove_block(p['body'], raw, whole=bool(a.get('with_blocks_inside')))
        if err:
            raise ToolError(err)
        return write(p, body, reason, f'deleted {name} from {ymd}')
    return to_groupings(ymd, [it], reason, f'moved {name} to groupings')


def to_groupings(ymd, its, reason, words):
    d = call('POST', '/api/plan-blocks/float', {'date': ymd, 'blocks': [
        {'line': i['line'], 'was': [i['start'], i['end']]} for i in its]}, reason)
    ids = [g['id'] for g in d['groups']]
    undoable(words, [('POST', '/api/plan-blocks/unfloat', {
        'date': ymd, 'body': d['before'], 'base': d['after'], 'replaces': d['replaces'], 'groups': ids})],
        {ymd: d['after']})
    return dict(shown(read(ymd)), ok=True, grouping_ids=ids)


def plan_to_groupings(a):
    ymd, reason, which = need_date(a), need_reason(a), a.get('which')
    named = a.get('blocks') or []
    if which not in ('these', 'rest') or not isinstance(named, list) or not all(isinstance(b, dict) for b in named) \
            or (which == 'these' and not named):
        raise ToolError('which is these (the blocks named) or rest (all but them); blocks is a list of {line, start}, '
                        'from plan_view')
    p = read(ymd)
    its = [block(p, b) for b in named]
    if which == 'rest':
        pairs = {i['line']: i for i, _ in day_plan.walk(day_plan.parse(p['body'])['items'])}
        keep = {k['line'] for i in its for k, _ in day_plan.walk([i])}
        now = (datetime.now() - datetime.fromisoformat(ymd)).total_seconds() // 60
        its = [pairs[ln] for ln in day_plan.rest_of(p['body'], keep, now)]
        if not its:
            raise ToolError('nothing is left of that day but what stays: a block that is over stays, and so does a '
                            'photo gate that has opened')
    return to_groupings(ymd, its, reason, f'moved {len(its)} of the blocks of {ymd} to groupings')


def group_line(g):
    return {'grouping_id': g['id'], 'label': g['label'], 'minutes': g['dur_min'],
            'tasks': [{'item_id': t['id'], 'text': t['text']} for t in g['tasks']],
            **({'photo_gate': 'strict' if g['gate'] == 2 else 'normal'} if g.get('gate') else {})}


def one_group(a):
    gid = whole(a, 'grouping_id')
    g = next((x for x in call('GET', '/api/groups') if x['id'] == gid), None)
    if not g:
        raise ToolError(f'no grouping {gid}: groupings_view lists them')
    return g


def groupings_view(a):
    return [group_line(g) for g in call('GET', '/api/groups')]


def grouping_add(a):
    reason, label = need_reason(a), need_label(a)
    g = call('POST', '/api/groups', {'label': label, 'dur_min': whole(a, 'minutes') if a.get('minutes') else 60}, reason)
    undoable(f'added the grouping {label}', [('DELETE', f"/api/groups/{g['id']}", None)])
    return dict(group_line(g), ok=True)


def grouping_update(a):
    reason, g = need_reason(a), one_group(a)
    body = {}
    if a.get('label') is not None:
        body['label'] = need_label(a)
    if a.get('minutes') is not None:
        body['dur_min'] = whole(a, 'minutes')
    if not body:
        raise ToolError('give label or minutes')
    out = call('PATCH', f"/api/groups/{g['id']}", body, reason)
    undoable(f"changed the grouping {g['label']}", [('PATCH', f"/api/groups/{g['id']}", {k: g[k] for k in body})])
    return dict(group_line(out), ok=True)


def grouping_delete(a):
    reason, g = need_reason(a), one_group(a)
    call('DELETE', f"/api/groups/{g['id']}", None, reason)
    undoable(f"deleted the grouping {g['label']}", [('POST', '/api/groups', {
        'id': g['id'], 'label': g['label'], 'dur_min': g['dur_min'], 'gate': g.get('gate') or 0,
        'tasks': [t['id'] for t in g['tasks']]})])
    return {'ok': True, 'note': 'its tasks are back on the to-do list'}


def grouping_place(a):
    ymd, reason, s = need_date(a), need_reason(a), minute(a, 'start')
    ids = a.get('grouping_ids') or [a.get('grouping_id')]
    if not isinstance(ids, list) or len(set(map(str, ids))) != len(ids):
        raise ToolError('grouping_ids is a list of different grouping_ids, from groupings_view')
    groups = [one_group({'grouping_id': i}) for i in ids]
    p, at = read(ymd), []
    for g in groups:
        if s >= 24 * 60:
            raise ToolError(f"{g['label']} would start after midnight: start earlier, or give it the next day by itself")
        refuse_overlap(a, p, s, s + g['dur_min'], g['label'])
        at.append(s)
        s += g['dur_min']
    back = []
    try:
        for g, start in zip(groups, at):
            done = call('POST', f"/api/groups/{g['id']}/place", {'date': ymd, 'start_min': start}, reason)
            back.insert(0, ('POST', '/api/plan-blocks/float', {'date': ymd, 'start': done['start_min'],
                                                               'label': done['label'], 'id': g['id']}))
    except ToolError:
        for send in back:
            call(*send, reason)
        raise
    undoable(f"put {', '.join(g['label'] for g in groups)} on {ymd}", back)
    return dict(shown(read(ymd)), ok=True)


def one_item(a):
    iid = whole(a, 'item_id')
    try:
        return call('GET', f'/api/inbox/{iid}')
    except ToolError as e:
        if '404' in str(e):
            raise ToolError(f'no item {iid}: task_find looks one up by its words')
        raise


def task_find(a):
    words = str(a.get('words') or '').lower().split()
    if not words:
        raise ToolError('give words from it')
    found = {}

    def take(rows, where):
        for r in rows:
            i = found.setdefault(r['id'], dict(r))
            i['where'] = where(r) if callable(where) else where
    projects = {x['id']: x for x in call('GET', '/api/projects')}

    def on_map(r):
        if r.get('kind') == 'project':
            return 'a project' + (', in someday' if r.get('status') == 'on_hold' else '')
        inside = projects.get(r.get('project_id'))
        return {'on_hold': 'someday', 'waiting': 'waiting on ' + (r.get('waiting_on') or 'someone')}.get(r.get('status')) \
            or ('Projects, in ' + inside['content'] if inside else 'Projects' if r.get('on_projects') else 'the to-do list')
    take(projects.values(), on_map)
    take(call('GET', '/api/map'), on_map)
    take(call('GET', '/api/inbox'), 'captured, not clarified yet')
    take(call('GET', '/api/inbox/deferred'), lambda r: f"comes back on {r['defer_until']}")
    for l in call('GET', '/api/ref'):
        take([i for i in l['items'] if not i.get('sent_to')], f"the list {l['name']}")
    for g in call('GET', '/api/groups'):
        take([dict(id=t['id'], content=t['text']) for t in g['tasks']], f"the grouping {g['label']} [{g['id']}]")
    today = call('GET', '/api/gates/day')['date']
    for t in call('GET', f'/api/engage/placements?from={today}'):
        if t['item_id'] in found:
            found[t['item_id']]['where'] = f"on {t['date']} at {clock(int(t['minute']))}"
    hits = [i for i in found.values() if all(w in (i.get('content') or '').lower() for w in words)]
    out = [dict({'item_id': i['id'], 'text': i['content'], 'where': i['where']},
                **{k: i[k] for k in ('deadline', 'notes', 'tags') if i.get(k)}) for i in hits[:FOUND_MAX]]
    return {'found': out, **({'more': len(hits) - FOUND_MAX} if len(hits) > FOUND_MAX else {})}


FIELDS = {'text': 'content', 'notes': 'notes', 'due': 'deadline', 'show_on': 'defer_until',
          'area_id': 'area_id', 'tags': 'tags', 'waiting_on': 'waiting_on',
          'chase_on': 'chase_on', 'after_item_id': 'after_id'}


def fields(a):
    out = {}
    for said, col in FIELDS.items():
        if said not in a:
            continue
        v = a[said]
        if said in ('due', 'show_on', 'chase_on') and v:
            v = need_date(a, said)
        if said == 'text' and not str(v or '').strip():
            raise ToolError('text cannot be blank')
        out[col] = v or ('' if said in ('notes', 'tags') else None)
    return out


def item_undo(words, snap, before=()):
    undoable(words, list(before) + [('POST', '/api/inbox/restore', snap)])


def brief(i):
    return {k: i.get(k) for k in ('id', 'content', 'status', 'deadline', 'defer_until', 'project_id',
                                  'list_id', 'on_projects', 'started_at') if i.get(k) not in (None, '', 0)}


def task_add(a):
    reason = need_reason(a)
    set_ = fields(a)
    text = set_.pop('content', None)
    if not text:
        raise ToolError('give the to-do its text')
    to = a.get('to') or 'todo'
    if to not in PLACES and to != 'inbox':
        raise ToolError(f'to is inbox, {", ".join(PLACES)}')
    spot = place_check(a, to) if to != 'inbox' else None
    made = call('POST', '/api/inbox', {'content': text, 'status': None if to == 'inbox' else 'active'}, reason)
    try:
        if set_:
            call('PATCH', f"/api/inbox/{made['id']}", set_, reason)
        if spot:
            place(made['id'], to, a, spot, reason, set_)
    except ToolError as e:
        raise ToolError(f'"{text}" was added (item {made["id"]}) but not put where he asked: {e}')
    undoable(f'added "{text}"', plan_lines_out(made['id']) + [('DELETE', f"/api/inbox/{made['id']}", None)])
    return {'ok': True, 'item': brief(call('GET', f"/api/inbox/{made['id']}"))}


def plan_lines_out(item_id):
    snap = snapshot(item_id) or {}
    return [('DELETE', f"/api/engage/placements/{item_id}?date={p['date']}", None)
            for p in snap.get('placements') or []]


def task_update(a):
    reason, i = need_reason(a), one_item(a)
    body = fields(a)
    if 'dotted' in a:
        body['started_at'] = datetime.now().isoformat(timespec='seconds') if a['dotted'] else None
    if a.get('back_to_end_of_list'):
        body.update(entered_at='now', started_at=None)
    if not body:
        raise ToolError('nothing to change')
    snap = snapshot(i['id'])
    out = call('PATCH', f"/api/inbox/{i['id']}", body, reason)
    item_undo(f"changed \"{i['content']}\"", snap,
              [('PATCH', f"/api/inbox/{i['id']}", {'content': i['content']})] if 'content' in body else [])
    return {'ok': True, 'item': brief(out)}


def task_done(a):
    reason, i = need_reason(a), one_item(a)
    snap = snapshot(i['id'])
    call('DELETE', f"/api/inbox/{i['id']}", None, reason)
    item_undo(f"finished \"{i['content']}\"", snap)
    return {'ok': True, 'finished': i['content']}


def project_delete(a):
    reason, i = need_reason(a), one_item(a)
    if i.get('kind') != 'project':
        raise ToolError('that is not a project: task_done deletes a to-do')
    keep = bool(a.get('keep_actions'))
    out = call('DELETE', f"/api/projects/{i['id']}" + ('?actions=keep' if keep else ''), None, reason)
    undoable(f"deleted the project \"{i['content']}\"", [('POST', '/api/inbox/restore', s) for s in out['undo']])
    return {'ok': True, 'deleted': i['content'], 'actions_deleted_with_it': out['actions']}


PLACES = ('todo', 'projects', 'project', 'someday', 'waiting', 'list', 'grouping', 'plan', 'time')


def place_check(a, to):
    if to == 'project':
        pid = whole(a, 'project_id')
        call('GET', f'/api/inbox/{pid}')
        return pid
    if to == 'list':
        lid = whole(a, 'list_id')
        if not any(l['id'] == lid and l['kind'] == 'list' for l in call('GET', '/api/ref')):
            raise ToolError(f'{lid} is not a list')
        return lid
    if to == 'grouping':
        return one_group(a)['id']
    if to == 'plan':
        p = read(need_date(a))
        return p, owner(p, a)
    if to == 'time':
        return need_date(a), minute(a, 'start')
    if to == 'waiting' and not str(a.get('waiting_on') or '').strip():
        raise ToolError('waiting_on says who or what it waits for')
    return None


def mark_line(m):
    if not m:
        return None
    out = {'time': clock(m['minute'] % 1440), 'after_midnight': m['minute'] >= 1440,
           'set_by': 'gate' if m['by'] == 'gate' else 'marker'}
    if m['by'] == 'gate':
        out['gate'] = {'gate_id': m['node_id'], 'label': m['label']}
    else:
        out['usual_that_day'] = clock(m['usual'] % 1440)
    return out


def bedtime_view(a):
    ymd = need_date(a)
    marks, usual = call('GET', f'/api/gates/day?date={ymd}')['marks'], call('GET', '/api/day-marks')
    return {which: {'on_' + ymd: mark_line(marks[which]), 'gate': usual[which]['gate'],
                    'usual': usual[which]['usual'] and {d: clock(m % 1440) for d, m in zip(DAYS, usual[which]['usual'])}}
            for which in ('wake', 'sleep')}


def bedtime_set(a):
    reason, which, time = need_reason(a), a.get('which'), a.get('time')
    if which not in ('wake', 'sleep'):
        raise ToolError('which is wake or sleep')
    path, name = f'/api/day-marks/{which}', 'bedtime' if which == 'sleep' else 'wake time'
    if a.get('date'):
        if a.get('days'):
            raise ToolError('date is one night and days is every week: send one of them')
        ymd = need_date(a)
        was = call('GET', f'/api/gates/day?date={ymd}')['marks'][which] or {}
        now = call('PUT', f'{path}/days/{ymd}', {'time': time}, reason) if time else \
            call('DELETE', f'{path}/days/{ymd}', None, reason)
        undoable(f'moved the {name} of {ymd}', [
            ('PUT', f'{path}/days/{ymd}', {'time': clock(was['minute'] % 1440)}) if was.get('moved')
            else ('DELETE', f'{path}/days/{ymd}', None)])
        return {'ok': True, 'date': ymd, name: mark_line(now), 'note': 'that day only; the usual time is unchanged'}
    if not time:
        raise ToolError('time is missing')
    was, body = call('GET', '/api/day-marks')[which], {'time': time}
    if a.get('days'):
        days = [str(d).lower()[:2] for d in a['days']]
        if any(d not in DAYS for d in days):
            raise ToolError('days are mo tu we th fr sa su')
        body['days'] = [DAYS.index(d) for d in days]
    now = call('PUT', path, body, reason)[which]
    undoable(f'changed the usual {name}', [('PUT', path, {'usual': was['usual']}) if was['usual'] else ('DELETE', path, None)])
    out = {'ok': True, 'usual': {d: clock(m % 1440) for d, m in zip(DAYS, now['usual'])}}
    if now['gate_days']:
        out['note'] = f"on {', '.join(DAYS[d] for d in now['gate_days'])} the gate “{now['gate']['label']}” sets it, unchanged"
    return out


def place(item_id, to, a, spot, reason, keep=None, was=None):
    keep = keep or {}
    days = {q['date'] for q in (snapshot(item_id) or {}).get('placements') or []}
    ymd = spot[0]['date'] if to == 'plan' else spot[0] if to == 'time' else None
    for d in sorted(days - ({ymd} if to == 'plan' else set())):
        call('DELETE', f'/api/engage/placements/{item_id}?date={d}', None, reason)
    ahead = ymd if ymd and ymd > call('GET', '/api/gates/day')['date'] else None
    parked = to == 'someday' or to == 'project' and was == 'on_hold'
    body = {'status': 'on_hold' if parked else 'waiting' if to == 'waiting' else 'active', 'list_id': None, 'group_id': None,
            'on_projects': to == 'projects', 'defer_until': keep.get('defer_until') or ahead}
    if to == 'list':
        body = {'status': 'active', 'list_id': spot, 'group_id': None, 'defer_until': None, 'sent_from': None}
    elif to in ('project', 'projects', 'todo'):
        body['project_id'] = spot if to == 'project' else None
    elif to == 'waiting':
        body.update(waiting_on=str(a['waiting_on']).strip(),
                    chase_on=need_date(a, 'chase_on') if a.get('chase_on') else None)
    call('PATCH', f'/api/inbox/{item_id}', body, reason)
    if to == 'grouping':
        call('POST', f'/api/groups/{spot}/tasks', {'item_id': item_id}, reason)
    if to == 'time':
        call('POST', '/api/engage/placements', {'date': ymd, 'item_id': item_id, 'minute': spot[1]}, reason)
    if to == 'plan':
        p, own = spot
        text = call('GET', f'/api/inbox/{item_id}')['content']
        lines = p['body'].split('\n')
        gone = {t['idx'] for t in day_plan.tasks_of(p['body'])[0] if t['id'] == item_id}
        after, indent = day_plan.task_insert_at(lines, own)
        lines.insert(after + 1, day_plan.task_line(indent, text, item_id))
        body = '\n'.join(l for n, l in enumerate(lines) if (n if n <= after else n - 1) not in gone or n == after + 1)
        call('PUT', f'/api/day-plan/{ymd}', {'body': body, 'base': p['body']}, reason)


def task_move(a):
    reason, to = need_reason(a), a.get('to')
    ids = a.get('item_ids') or [a.get('item_id')]
    if not isinstance(ids, list) or len(set(map(str, ids))) != len(ids):
        raise ToolError('item_ids is a list of different item_ids')
    its = [one_item({'item_id': i}) for i in ids]
    if to not in PLACES:
        raise ToolError(f'to is one of {", ".join(PLACES)}')
    if any(i.get('kind') == 'project' for i in its) and to in ('todo', 'list', 'grouping', 'plan', 'time'):
        raise ToolError('that is a project. Its actions go on days; a whole project goes to a list with '
                        'POST /api/inbox/<id>/to-list')
    spot = place_check(a, to)
    if to == 'plan':
        its = [i for i in its if not any(t['id'] == i['id'] for t in spot[1]['tasks'])]
        if not its:
            return {'ok': True, 'note': 'it is already under that block'}
    snaps = [snapshot(i['id']) for i in its]
    days = {q['date'] for snap in snaps for q in snap['placements']} | (
        {spot[0]['date']} if to == 'plan' else {spot[0]} if to == 'time' else set())
    before = {d: read(d)['body'] for d in days}

    def back():
        after = {d: read(d)['body'] for d in days}
        return after, [('POST', '/api/inbox/restore', snap) for snap in reversed(snaps)] + [
            ('PUT', f'/api/day-plan/{d}', {'body': before[d], 'base': after[d]})
            for d in sorted(days) if before[d] != after[d]]
    try:
        for n, i in enumerate(its):
            if n and to == 'plan':
                spot = same_block(*spot)
            place(i['id'], to, a, spot, reason, was=i.get('status'))
    except ToolError:
        for method, path, body in back()[1]:
            call(method, path, body, reason)
        raise
    after, sends = back()
    undoable(f"moved \"{its[0]['content']}\"" if len(its) == 1 else f'moved {len(its)} to-dos', sends,
             {d: b for d, b in after.items() if b != before[d]})
    now = [brief(call('GET', f"/api/inbox/{i['id']}")) for i in its]
    res = {'ok': True, 'item': now[0]} if len(now) == 1 else {'ok': True, 'items': now}
    if to == 'plan':
        res['plan'] = shown(read(spot[0]['date']))
    return res


def same_block(p, own):
    p = read(p['date'])
    P = day_plan.parse(p['body'])
    key = lambda i: (bool(i.get('frame')), i['start'], i['end'], i.get('title'), i.get('loc'), i.get('indent'))
    near = sorted((i for i in [b for b, _ in day_plan.walk(P['items'])] + P['frames'] if key(i) == key(own)),
                  key=lambda i: abs(i['line'] - own['line']))
    if not near:
        raise ToolError('that block changed meanwhile. Read plan_view again.')
    return p, near[0]


DATE = {'type': 'string', 'description': 'YYYY-MM-DD, the one day it is about'}
LINE = {'type': 'integer', 'description': "the block's line, from plan_view"}
START = {'type': 'string', 'description': "HH:MM the block starts now, from plan_view (checked against its line)"}
TIME = {'type': 'string', 'description': 'HH:MM, 24-hour; after midnight goes on counting, so 24:30 is half past '
                                         'twelve that night'}
LABEL = {'type': 'string', 'description': '"Category: title @ place"; the category (an area\'s name) and the '
                                          'place are optional'}
REASON = {'type': 'string', 'description': 'why, in a few words; he sees it beside the change'}
ITEM = {'type': 'integer', 'description': 'an item_id, from the context, plan_view or task_find'}
GROUP = {'type': 'integer', 'description': 'a grouping_id, from groupings_view'}
OVERLAP = {'type': 'boolean', 'description': 'default false: refused where a block already is. True only when he '
                                             'accepted the overlap'}
GATE = {'type': 'string', 'enum': ['normal', 'strict'],
        'description': 'makes it a PHOTO GATE, which can cost him money. Only when he asked for one in so many words'}
YMD = lambda said: {'type': 'string', 'description': f'YYYY-MM-DD, {said}'}
ITEM_FIELDS = {
    'text': {'type': 'string'}, 'notes': {'type': 'string', 'description': 'markdown; replaces the notes'},
    'due': YMD('its due date; null clears it'), 'show_on': YMD('hidden until that day; null clears it'),
    'area_id': {'type': 'integer', 'description': 'GET /api/areas; null unfiles'},
    'tags': {'type': 'string', 'description': 'space-separated, replaces them all: p1 p2 p3 (priority), 5m 15m 45m 2h '
                                              '(estimate), multitask, or a place, time or device tag of his'},
    'waiting_on': {'type': 'string'}, 'chase_on': YMD('when to chase it'),
    'after_item_id': {'type': 'integer', 'description': 'it waits until that item is done; null clears it'}}
WHERE = {
    'project_id': {'type': 'integer', 'description': 'for to=project: any item can hold others and becomes a project'},
    'list_id': {'type': 'integer', 'description': 'for to=list: GET /api/ref'},
    'grouping_id': dict(GROUP, description='for to=grouping'),
    'date': dict(DATE, description='for to=plan and to=time'),
    'line': dict(LINE, description='for to=plan: the block (or @ place) it goes under'),
    'start': dict(START, description="for to=plan: that block's start; for to=time: the minute it is put on, the "
                                     'start of a weekly block or event of a day with no plan')}
TO = {'type': 'string', 'enum': list(PLACES), 'description':
      'todo: the to-do list. plan: under a block of a day\'s plan. time: on a weekly block or event. grouping: in a '
      'grouping. project: inside one. projects: loose on the Projects page. someday: parked. waiting: on someone. '
      'list: into a list on Lists'}

WHICH = {'type': 'string', 'enum': ['wake', 'sleep'], 'description': 'wake: his wake time. sleep: his bedtime'}

TOOLS = {
    'bedtime_view': (bedtime_view, 'His usual wake time and bedtime by weekday, and what they are on one day: `set_by` a '
                     'gate, which alone can move it, or the marker, which moves freely.', {'date': DATE}, ['date']),
    'bedtime_set': (bedtime_set, 'Set his bedtime or wake time: with `date`, that night only (no `time`: back to the '
                    'usual one); without, the usual time, every day or on the `days` named. A bedtime before noon is '
                    'after midnight and belongs to the evening before. Refused on a day a gate sets: that gate is moved '
                    'with the gates_ tools, by its own rules.',
                    {'which': WHICH, 'time': dict(TIME, description='HH:MM, 24-hour'), 'date': DATE,
                     'days': {'type': 'array', 'items': {'type': 'string'}, 'description': 'e.g. ["fr", "sa"]'},
                     'reason': REASON}, ['which', 'reason']),

    'plan_view': (plan_view, "One day's plan: its text, its blocks with their lines, hours and tasks, what overlaps, "
                  'and for an empty day an earlier plan he could start from. Read it before any plan_ write.',
                  {'date': DATE}, ['date']),
    'plan_add_block': (plan_add_block, "Add a block to one day's plan. Beside a block of the same category it nests "
                       'with it, as when he types it. Existing to-dos go under it with task_move.',
                       {'date': DATE, 'start': TIME, 'end': TIME, 'label': LABEL,
                        'new_tasks': {'type': 'array', 'items': {'type': 'string'},
                                      'description': 'to-dos that do not exist yet, written under it'},
                        'photo_gate': GATE, 'allow_overlap': OVERLAP, 'reason': REASON},
                       ['date', 'start', 'end', 'label', 'reason']),
    'plan_add_place': (plan_add_place, 'Write where he will be, the "11-13. @ Plane" line of a plan: a flight, a train, '
                       'a class to sit in, a library afternoon. It is the setting, not the activity, and takes no '
                       'hours: what he does there goes in ordinary blocks over the same hours (plan_add_block, '
                       'grouping_place). For a calendar event give its exact start and end: the event is then drawn '
                       'as this place instead of as a box over those blocks.',
                       {'date': DATE, 'start': TIME, 'end': TIME,
                        'place': {'type': 'string', 'description': 'a short name, without the @: "Plane", "Library"'},
                        'reason': REASON}, ['date', 'start', 'end', 'place', 'reason']),
    'plan_change_hours': (plan_change_hours, 'Give a plan block new hours: longer, shorter, earlier or later that day. '
                          'Blocks after it are pushed later only as far as they must be; the ones before it never move.',
                          {'date': DATE, 'line': LINE, 'start': START, 'new_start': TIME, 'new_end': TIME,
                           'reason': REASON},
                          ['date', 'line', 'start', 'new_start', 'new_end', 'reason']),
    'plan_shift_from': (plan_shift_from, 'Move a block and EVERY block after it that day by the same minutes, gaps '
                        'kept: "I am half an hour behind".',
                        {'date': DATE, 'line': LINE, 'start': START,
                         'minutes': {'type': 'integer', 'description': 'later, or earlier when negative'},
                         'reason': REASON}, ['date', 'line', 'start', 'minutes', 'reason']),
    'plan_move_blocks': (plan_move_blocks, 'Move one or more plan blocks, tasks and all, to another day and/or hour. '
                         'They keep their lengths and their distance from each other; nothing else moves. Look at '
                         '`overlapping` in the answer.',
                         {'date': DATE, 'blocks': {'type': 'array', 'items': {
                             'type': 'object', 'properties': {'line': LINE, 'start': START},
                             'required': ['line', 'start']}},
                          'to_date': YMD('the day they go to; the same day when left out'),
                          'new_start': dict(TIME, description='when the first of them starts; the same hour when left out'),
                          'minutes': {'type': 'integer', 'description': 'instead of new_start: by how much'},
                          'reason': REASON}, ['date', 'blocks', 'reason']),
    'plan_rename_block': (plan_rename_block, 'Give a plan block another label; its hours and tasks stay.',
                          {'date': DATE, 'line': LINE, 'start': START, 'label': LABEL, 'reason': REASON},
                          ['date', 'line', 'start', 'label', 'reason']),
    'plan_remove_block': (plan_remove_block, "Take a block off a day's plan: to groupings, to be placed later with "
                          'its tasks, or deleted, which sends its tasks back to the to-do list (one put on a later '
                          'day stays hidden until that day: task_move to=todo shows it now).',
                          {'date': DATE, 'line': LINE, 'start': START,
                           'to': {'type': 'string', 'enum': ['groupings', 'delete']},
                           'with_blocks_inside': {'type': 'boolean', 'description': 'delete one that holds blocks'},
                           'reason': REASON}, ['date', 'line', 'start', 'to', 'reason']),
    'plan_to_groupings': (plan_to_groupings, 'Take several blocks off a day into groupings at once, tasks and all, '
                          'nested ones too: the ones named (which=these), or the rest of the day, all but the ones '
                          'named (which=rest; with none named, everything still to end). A block holding blocks '
                          'becomes a grouping for each. One undo.',
                          {'date': DATE, 'which': {'type': 'string', 'enum': ['these', 'rest']},
                           'blocks': {'type': 'array', 'items': {
                               'type': 'object', 'properties': {'line': LINE, 'start': START},
                               'required': ['line', 'start']}},
                           'reason': REASON}, ['date', 'which', 'reason']),
    'plan_write': (plan_write, "Write a day's whole plan as text, for what the other plan_ tools do not do: a new "
                   'day written at once, nesting, changing or removing an "@ place" line, crossing lines out. The grammar is in app_guide '
                   '(topic plan). KEEP every [id] at the end of a * line: it is the to-do. Crossing out a * line '
                   'finishes that to-do.',
                   {'date': DATE, 'body': {'type': 'string', 'description': 'all of it; blank clears the plan'},
                    'base': {'type': 'string', 'description': 'the body plan_view gave, which this was made from'},
                    'replaces_the_day': {'type': 'boolean', 'description': "true: the plan stands in place of the "
                                         "day's weekly blocks and events; false: it takes only the hours it names"},
                    'reason': REASON}, ['date', 'reason']),

    'groupings_view': (groupings_view, 'The groupings: blocks with a length and tasks but no time yet.', {}, []),
    'grouping_add': (grouping_add, 'Make a grouping. Fill it with task_move or task_add.',
                     {'label': LABEL, 'minutes': {'type': 'integer', 'description': 'its length, 15 to 960; 60 when '
                                                                                    'left out'}, 'reason': REASON},
                     ['label', 'reason']),
    'grouping_update': (grouping_update, 'Rename a grouping or change its length.',
                        {'grouping_id': GROUP, 'label': LABEL, 'minutes': {'type': 'integer'}, 'reason': REASON},
                        ['grouping_id', 'reason']),
    'grouping_place': (grouping_place, "Put a grouping on a day: it becomes a block of that day's plan, its tasks "
                       'under it. Several at once with grouping_ids: they go one after another from start, all or none.',
                       {'grouping_id': GROUP, 'grouping_ids': {'type': 'array', 'items': {'type': 'integer'},
                                                               'description': 'instead of grouping_id, in order'}, 'date': DATE, 'start': TIME, 'allow_overlap': OVERLAP,
                                     'reason': REASON}, ['date', 'start', 'reason']),
    'grouping_delete': (grouping_delete, 'Delete a grouping; its tasks go back to the to-do list.',
                        {'grouping_id': GROUP, 'reason': REASON}, ['grouping_id', 'reason']),

    'task_find': (task_find, 'Find to-dos and projects by words in them, wherever they stand (to-do list, a day, a '
                  'grouping, a list, Projects, someday, the inbox), each with its item_id and where it is.',
                  {'words': {'type': 'string'}}, ['words']),
    'task_add': (task_add, 'Add a to-do and put it where he said; to=inbox leaves it for him to clarify.',
                 dict(ITEM_FIELDS, to=dict(TO, enum=['inbox'] + list(PLACES)), **WHERE, reason=REASON),
                 ['text', 'to', 'reason']),
    'task_move': (task_move, 'Move a to-do to another place: onto a block, between blocks and days, into or out of a '
                  'grouping, a project or a list, to someday, or back to the to-do list. It leaves where it was. '
                  'Several to one place with item_ids: all or none, one undo.',
                  dict({'item_id': ITEM, 'item_ids': {'type': 'array', 'items': {'type': 'integer'},
                                                      'description': 'instead of item_id, in order'}, 'to': TO}, **WHERE, waiting_on=ITEM_FIELDS['waiting_on'],
                       chase_on=ITEM_FIELDS['chase_on'], reason=REASON), ['to', 'reason']),
    'task_update': (task_update, "Change a to-do or project where it stands: words, notes, dates, area, tags, its dot.",
                    dict({'item_id': ITEM}, **ITEM_FIELDS,
                         dotted={'type': 'boolean', 'description': 'its dot on the to-do list: chosen, not done'},
                         back_to_end_of_list={'type': 'boolean', 'description': 'worked on, not finished: re-enters the '
                                                                                'list at its end, undotted'},
                         reason=REASON), ['item_id', 'reason']),
    'task_done': (task_done, 'Finish a to-do, or delete one: it leaves the list, and its plan line is crossed out. '
                  'A project finished this way leaves its actions, a level up; to delete one, project_delete.',
                  {'item_id': ITEM, 'reason': REASON}, ['item_id', 'reason']),
    'project_delete': (project_delete, 'Delete a project and every action in it. Say how many actions went with it.',
                       {'item_id': ITEM, 'keep_actions': {'type': 'boolean', 'description':
                        'true only when he says to keep its actions: they move up a level'}, 'reason': REASON},
                       ['item_id', 'reason']),

    'undo_last': (undo_last, 'Take back the last change made with a plan_, grouping_, task_, project_ or bedtime_ tool; call it again for '
                  'the one before. Changes made with other tools, or by him, are not in it.',
                  {'reason': REASON}, ['reason']),
}


if __name__ == '__main__':
    main(TOOLS, 'qpa-plan')
