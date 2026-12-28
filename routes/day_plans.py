from flask import jsonify, request

import day_plan
import qr_judge
import storage
from web import app, _YMD_RE
from storage import Refused


def _group_body(data):
    out = {}
    if 'label' in data:
        label = (data.get('label') or '').strip()
        if not label:
            raise Refused('A grouping needs a name.')
        out['label'] = label
    if isinstance(data.get('title'), str):
        out['title'] = data['title'].strip()
    if 'dur_min' in data:
        try:
            dur = int(data['dur_min'])
        except (TypeError, ValueError):
            raise Refused('dur_min must be minutes')
        if not 15 <= dur <= 16 * 60:
            raise Refused('A grouping is 15 minutes to 16 hours.')
        out['dur_min'] = dur
    return out


def _span(v):
    return isinstance(v, list) and len(v) == 2 and all(type(n) is int for n in v)


@app.route('/api/groups', methods=['GET', 'POST'])
def groups_route():
    if request.method == 'GET':
        return jsonify(storage.get_groups())
    data = request.get_json(force=True) or {}
    body = _group_body(dict({'label': 'New grouping', 'dur_min': 60}, **data))
    return jsonify(storage.create_group(body['label'], body['dur_min'], id=data.get('id') or None,
                                        tasks=[int(t) for t in data.get('tasks') or []],
                                        gate=data.get('gate') if data.get('gate') in (1, 2) else 0)), 201


@app.route('/api/groups/<int:id>', methods=['PATCH', 'DELETE'])
def group_route(id):
    g = storage.get_group(id)
    if not g:
        raise Refused('no such grouping', 404)
    if request.method == 'DELETE':
        if g['placed']:
            raise Refused('Take it off the calendar first.', 409)
        storage.delete_group(id)
        return '', 204
    body = _group_body(request.get_json(force=True) or {})
    return jsonify(storage.update_group(id, body))


@app.route('/api/groups/<int:id>/tasks', methods=['POST'])
def group_task_add(id):
    data = request.get_json(force=True) or {}
    if not storage.get_group(id) or not data.get('item_id'):
        raise Refused('a grouping and an item_id')
    return jsonify(storage.group_add_task(id, int(data['item_id']), data.get('position')))


@app.route('/api/groups/<int:id>/tasks/<int:item_id>', methods=['DELETE'])
def group_task_remove(id, item_id):
    return jsonify(storage.group_remove_task(id, item_id))


@app.route('/api/groups/<int:id>/place', methods=['POST'])
def group_place(id):
    data = request.get_json(force=True) or {}
    ymd = data.get('date') or ''
    if not _YMD_RE.match(ymd) or not isinstance(data.get('start_min'), int):
        raise Refused('date (YYYY-MM-DD) and start_min are required')
    base = storage.get_day_plan(ymd)['body']
    text, line = storage.group_plan_text(id, ymd, data['start_min'])
    g = storage.get_group(id)
    key = (data['start_min'], data['start_min'] + g['dur_min'])
    free = {key} if g.get('gate') and any((r['start_min'], r['end_min']) == key
                                          for r in storage.plan_gates_on(ymd)) else ()
    _write_day_plan(ymd, text, base, free=free)
    storage.delete_group(id)
    return jsonify({'date': ymd, 'line': line, 'start_min': data['start_min'], 'label': g['label']})


@app.route('/api/plan-blocks/float', methods=['POST'])
def plan_blocks_float():
    data = request.get_json(force=True) or {}
    ymd = data.get('date') or ''
    blocks = data.get('blocks', [{'line': data['line']}] if data.get('line') else [])
    if not _YMD_RE.match(ymd) or not isinstance(blocks, list) or ('blocks' in data and not blocks) \
            or not all(isinstance(b, dict) and type(b.get('line')) is int
                       and ('was' not in b or _span(b['was'])) for b in blocks):
        raise Refused('date (YYYY-MM-DD) and blocks ([{line, was}]) are required')
    was = storage.get_day_plan(ymd)
    text, groups = storage.plan_blocks_group(ymd, blocks, start=data.get('start'), label=data.get('label'))
    free = set(day_plan.gate_lines(was['body'])) - set(day_plan.gate_lines(text))
    plan = _write_day_plan(ymd, text, was['body'], free=free)
    gid = data.get('id') if type(data.get('id')) is int and len(groups) == 1 else None
    made = [storage.create_group(g['label'], g['dur_min'], id=None if gid and storage.get_group(gid) else gid,
                                 tasks=g['tasks'], gate=g['gate']) for g in groups]
    return jsonify({'groups': made, 'date': ymd, 'before': was['body'], 'after': plan['body'],
                    'replaces': bool(was.get('replaces'))})


@app.route('/api/plan-blocks/unfloat', methods=['POST'])
def plan_blocks_unfloat():
    data = request.get_json(force=True) or {}
    ymd, ids = data.get('date') or '', data.get('groups')
    if not _YMD_RE.match(ymd) or not isinstance(data.get('body'), str) or not isinstance(data.get('base'), str) \
            or not isinstance(ids, list) or not all(type(i) is int for i in ids):
        raise Refused('date, body, base and groups ([id]) are required')
    found = [storage.get_group(i) for i in ids]
    if not all(g and not g['placed'] for g in found):
        raise Refused('Those groupings have moved since. Nothing was put back.', 409)
    stands = set(day_plan.gate_lines(storage.get_day_plan(ymd)['body']))
    _write_day_plan(ymd, data['body'], data['base'],
                    free={(r['start_min'], r['end_min']) for r in storage.plan_gates_on(ymd)} - stands)
    for i in ids:
        storage.delete_group(i)
    if data.get('replaces') is True:
        storage.set_day_plan_replaces(ymd, True)
    return jsonify(storage.get_day_plan(ymd))


@app.route('/api/plan-blocks/nest', methods=['POST'])
def plan_block_nest():
    data = request.get_json(force=True) or {}
    ymd = data.get('date') or ''
    if not _YMD_RE.match(ymd) or not isinstance(data.get('line'), int) or not isinstance(data.get('start'), int):
        raise Refused('date (YYYY-MM-DD), line and start are required')
    base = storage.get_day_plan(ymd)['body']
    text, line = storage.plan_block_nest(ymd, data['line'], data['start'])
    plan = _write_day_plan(ymd, text, base)
    return jsonify({'line': line, 'before': base, 'after': plan['body']})


@app.route('/api/plan-blocks/move', methods=['POST'])
def plan_blocks_move():
    data = request.get_json(force=True) or {}
    blocks, days, minutes = data.get('blocks'), data.get('days'), data.get('minutes')
    if not isinstance(blocks, list) or not blocks or type(days) is not int or type(minutes) is not int \
            or not all(isinstance(b, dict) and _YMD_RE.match(str(b.get('date') or ''))
                       and type(b.get('line')) is int for b in blocks):
        raise Refused('blocks ([{date, line}]), days and minutes are required')
    picked = {}
    for b in blocks:
        picked.setdefault(b['date'], []).append(b['line'])
    texts = storage.plan_blocks_move(picked, days, minutes)
    was = {ymd: storage.get_day_plan(ymd) for ymd in texts}
    for ymd, text in texts.items():
        err = qr_judge.plan_lock_refusal(ymd, text)
        if err:
            raise Refused(err, 409)
    out = []
    for ymd, text in texts.items():
        try:
            plan = _write_day_plan(ymd, text, was[ymd]['body'])
        except Refused:
            for d in reversed(out):
                _write_day_plan(d['date'], d['before'], d['after'])
            raise
        out.append({'date': ymd, 'before': was[ymd]['body'], 'after': plan['body'],
                    'replaces': bool(was[ymd].get('replaces'))})
    return jsonify({'days': out})


@app.route('/api/plan-blocks/retime', methods=['POST'])
def plan_blocks_retime():
    data = request.get_json(force=True) or {}
    ymd, blocks = data.get('date') or '', data.get('blocks')
    if not _YMD_RE.match(ymd) or not isinstance(blocks, list) or not blocks \
            or not all(isinstance(b, dict) and type(b.get('line')) is int
                       and _span(b.get('was')) and _span(b.get('to')) for b in blocks):
        raise Refused('date and blocks ([{line, was, to}]) are required')
    was = storage.get_day_plan(ymd)
    text = storage.plan_blocks_retime(ymd, blocks)
    plan = _write_day_plan(ymd, text, was['body'])
    return jsonify({'days': [{'date': ymd, 'before': was['body'], 'after': plan['body'],
                              'replaces': bool(was.get('replaces'))}]})


@app.route('/api/groups/<int:id>/float', methods=['POST'])
def group_float(id):
    if not storage.get_group(id):
        raise Refused('no such grouping', 404)
    return jsonify(storage.float_group(id))


@app.route('/api/day-plans/find')
def find_day_plans():
    return jsonify(storage.find_in_plans(request.args.get('q', '')))


@app.route('/api/day-plan/<ymd>', methods=['GET', 'PUT'])
def day_plan_route(ymd):
    if not _YMD_RE.match(ymd):
        raise Refused('date must be YYYY-MM-DD')
    if request.method == 'GET':
        p = storage.get_day_plan(ymd)
        if not p['body'].strip():
            p['suggestion'] = storage.plan_suggestion(ymd)
        return jsonify(p)
    data = request.get_json(force=True) or {}
    if 'body' not in data and isinstance(data.get('replaces'), bool):
        if not storage.set_day_plan_replaces(ymd, data['replaces']):
            raise Refused('that day has no plan', 409)
        return jsonify(storage.get_day_plan(ymd))
    if not isinstance(data.get('body'), str):
        raise Refused('send the plan as body (text; blank clears it)')
    base = data.get('base') if isinstance(data.get('base'), str) else None
    plan = _write_day_plan(ymd, data['body'], base, nest=data.get('nest') is True)
    return jsonify(plan)


def _write_day_plan(ymd, body, base, nest=False, free=()):
    plan = storage.set_day_plan(ymd, body, base, nest=nest,
                                guard=lambda old, new: qr_judge.plan_lock_refusal(ymd, new, old=old,
                                                                                  free=free))
    for i in plan.pop('complete'):
        storage.delete_inbox_item(i)
    qr_judge.plan_commit(ymd)
    return plan
