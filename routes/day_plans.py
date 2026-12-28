from flask import jsonify, request

import qr_judge
import storage
from web import app, _touch_and_sync_inbox, _YMD_RE
from routes.items import _finish_item


def _group_body(data):
    out = {}
    if 'label' in data:
        label = (data.get('label') or '').strip()
        if not label:
            return None, 'A grouping needs a name.'
        out['label'] = label
    if isinstance(data.get('title'), str):
        out['title'] = data['title'].strip()
    if 'dur_min' in data:
        try:
            dur = int(data['dur_min'])
        except (TypeError, ValueError):
            return None, 'dur_min must be minutes'
        if not 15 <= dur <= 16 * 60:
            return None, 'A grouping is 15 minutes to 16 hours.'
        out['dur_min'] = dur
    return out, None


@app.route('/api/groups', methods=['GET', 'POST'])
def groups_route():
    if request.method == 'GET':
        return jsonify(storage.get_groups())
    data = request.get_json(force=True) or {}
    body, err = _group_body(dict({'label': 'New grouping', 'dur_min': 60}, **data))
    if err:
        return jsonify({'error': err}), 400
    return jsonify(storage.create_group(body['label'], body['dur_min'], id=data.get('id') or None,
                                        tasks=[int(t) for t in data.get('tasks') or []],
                                        gate=data.get('gate') if data.get('gate') in (1, 2) else 0)), 201


@app.route('/api/groups/<int:id>', methods=['PATCH', 'DELETE'])
def group_route(id):
    g = storage.get_group(id)
    if not g:
        return jsonify({'error': 'no such grouping'}), 404
    if request.method == 'DELETE':
        if g['placed']:
            return jsonify({'error': 'Take it off the calendar first.'}), 409
        storage.delete_group(id)
        return '', 204
    body, err = _group_body(request.get_json(force=True) or {})
    if err:
        return jsonify({'error': err}), 400
    return jsonify(storage.update_group(id, body))


@app.route('/api/groups/<int:id>/tasks', methods=['POST'])
def group_task_add(id):
    data = request.get_json(force=True) or {}
    if not storage.get_group(id) or not data.get('item_id'):
        return jsonify({'error': 'a grouping and an item_id'}), 400
    return jsonify(storage.group_add_task(id, int(data['item_id']), data.get('position')))


@app.route('/api/groups/<int:id>/tasks/<int:item_id>', methods=['DELETE'])
def group_task_remove(id, item_id):
    return jsonify(storage.group_remove_task(id, item_id))


@app.route('/api/groups/<int:id>/place', methods=['POST'])
def group_place(id):
    data = request.get_json(force=True) or {}
    ymd = data.get('date') or ''
    if not _YMD_RE.match(ymd) or not isinstance(data.get('start_min'), int):
        return jsonify({'error': 'date (YYYY-MM-DD) and start_min are required'}), 400
    base = storage.get_day_plan(ymd)['body']
    text, line, err = storage.group_plan_text(id, ymd, data['start_min'])
    if err:
        return jsonify({'error': err}), 409
    g = storage.get_group(id)
    key = (data['start_min'], data['start_min'] + g['dur_min'])
    free = {key} if g.get('gate') and any((r['start_min'], r['end_min']) == key
                                          for r in storage.plan_gates_on(ymd)) else ()
    plan = _write_day_plan(ymd, text, base, free=free)
    if plan.get('refused'):
        return jsonify({'error': plan['refused']}), 409
    storage.delete_group(id)
    return jsonify({'date': ymd, 'line': line, 'start_min': data['start_min'], 'label': g['label']})


@app.route('/api/plan-blocks/float', methods=['POST'])
def plan_block_float():
    data = request.get_json(force=True) or {}
    ymd = data.get('date') or ''
    if not _YMD_RE.match(ymd):
        return jsonify({'error': 'date (YYYY-MM-DD) is required'}), 400
    base = storage.get_day_plan(ymd)['body']
    text, fields, err = storage.plan_block_group(ymd, line=data.get('line'), start=data.get('start'),
                                                 label=data.get('label'))
    if err:
        return jsonify({'error': err}), 409
    free = {(fields['start'], fields['end'])} if fields['gate'] else ()
    plan = _write_day_plan(ymd, text, base, free=free)
    if plan.get('refused'):
        return jsonify({'error': plan['refused']}), 409
    gid = data.get('id') if type(data.get('id')) is int else None
    g = storage.create_group(fields['label'], fields['dur_min'], id=None if gid and storage.get_group(gid) else gid,
                             tasks=fields['tasks'], gate=fields['gate'])
    return jsonify(dict(g, from_start=fields['start'], from_date=ymd))


@app.route('/api/plan-blocks/nest', methods=['POST'])
def plan_block_nest():
    data = request.get_json(force=True) or {}
    ymd = data.get('date') or ''
    if not _YMD_RE.match(ymd) or not isinstance(data.get('line'), int) or not isinstance(data.get('start'), int):
        return jsonify({'error': 'date (YYYY-MM-DD), line and start are required'}), 400
    base = storage.get_day_plan(ymd)['body']
    text, line, err = storage.plan_block_nest(ymd, data['line'], data['start'])
    if err:
        return jsonify({'error': err}), 409
    plan = _write_day_plan(ymd, text, base)
    if plan.get('refused'):
        return jsonify({'error': plan['refused']}), 409
    return jsonify({'line': line, 'before': base, 'after': plan['body']})


@app.route('/api/plan-blocks/move', methods=['POST'])
def plan_blocks_move():
    data = request.get_json(force=True) or {}
    blocks, days, minutes = data.get('blocks'), data.get('days'), data.get('minutes')
    if not isinstance(blocks, list) or not blocks or type(days) is not int or type(minutes) is not int \
            or not all(isinstance(b, dict) and _YMD_RE.match(str(b.get('date') or ''))
                       and type(b.get('line')) is int for b in blocks):
        return jsonify({'error': 'blocks ([{date, line}]), days and minutes are required'}), 400
    picked = {}
    for b in blocks:
        picked.setdefault(b['date'], []).append(b['line'])
    texts, err = storage.plan_blocks_move(picked, days, minutes)
    if err:
        return jsonify({'error': err}), 409
    was = {ymd: storage.get_day_plan(ymd) for ymd in texts}
    for ymd, text in texts.items():
        err = qr_judge.plan_lock_refusal(ymd, text)
        if err:
            return jsonify({'error': err}), 409
    out = []
    for ymd, text in texts.items():
        plan = _write_day_plan(ymd, text, was[ymd]['body'])
        if plan.get('refused'):
            for d in reversed(out):
                _write_day_plan(d['date'], d['before'], d['after'])
            return jsonify({'error': plan['refused']}), 409
        out.append({'date': ymd, 'before': was[ymd]['body'], 'after': plan['body'],
                    'replaces': bool(was[ymd].get('replaces'))})
    return jsonify({'days': out})


@app.route('/api/plan-blocks/retime', methods=['POST'])
def plan_blocks_retime():
    data = request.get_json(force=True) or {}
    ymd, blocks = data.get('date') or '', data.get('blocks')
    span = lambda v: isinstance(v, list) and len(v) == 2 and all(type(n) is int for n in v)
    if not _YMD_RE.match(ymd) or not isinstance(blocks, list) or not blocks \
            or not all(isinstance(b, dict) and type(b.get('line')) is int
                       and span(b.get('was')) and span(b.get('to')) for b in blocks):
        return jsonify({'error': 'date and blocks ([{line, was, to}]) are required'}), 400
    was = storage.get_day_plan(ymd)
    text, err = storage.plan_blocks_retime(ymd, blocks)
    if err:
        return jsonify({'error': err}), 409
    plan = _write_day_plan(ymd, text, was['body'])
    if plan.get('refused'):
        return jsonify({'error': plan['refused']}), 409
    return jsonify({'days': [{'date': ymd, 'before': was['body'], 'after': plan['body'],
                              'replaces': bool(was.get('replaces'))}]})


@app.route('/api/groups/<int:id>/float', methods=['POST'])
def group_float(id):
    if not storage.get_group(id):
        return jsonify({'error': 'no such grouping'}), 404
    return jsonify(storage.float_group(id))


@app.route('/api/day-plans/find')
def find_day_plans():
    return jsonify(storage.find_in_plans(request.args.get('q', '')))


@app.route('/api/day-plan/<ymd>', methods=['GET', 'PUT'])
def day_plan_route(ymd):
    if not _YMD_RE.match(ymd):
        return jsonify({'error': 'date must be YYYY-MM-DD'}), 400
    if request.method == 'GET':
        p = storage.get_day_plan(ymd)
        if not p['body'].strip():
            p['suggestion'] = storage.plan_suggestion(ymd)
        return jsonify(p)
    data = request.get_json(force=True) or {}
    if 'body' not in data and isinstance(data.get('replaces'), bool):
        if not storage.set_day_plan_replaces(ymd, data['replaces']):
            return jsonify({'error': 'that day has no plan'}), 409
        return jsonify(storage.get_day_plan(ymd))
    if not isinstance(data.get('body'), str):
        return jsonify({'error': 'send the plan as body (text; blank clears it)'}), 400
    base = data.get('base') if isinstance(data.get('base'), str) else None
    plan = _write_day_plan(ymd, data['body'], base, nest=data.get('nest') is True)
    if plan.get('refused'):
        return jsonify({'error': plan['refused']}), 409
    return jsonify(plan)


def _write_day_plan(ymd, body, base, nest=False, free=()):
    plan = storage.set_day_plan(ymd, body, base, nest=nest,
                                guard=lambda old, new: qr_judge.plan_lock_refusal(ymd, new, old=old,
                                                                                  free=free))
    if plan.get('refused'):
        return plan
    failed = [i for i in plan.pop('complete') if _finish_item(i)]
    if failed:
        plan['unfinished'] = failed
    _touch_and_sync_inbox()
    qr_judge.plan_commit(ymd)
    return plan
