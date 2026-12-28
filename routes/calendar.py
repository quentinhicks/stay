from datetime import date as date_cls, timedelta

from flask import jsonify, request

import storage
from web import app, _YMD_RE


@app.route('/api/engage/placements')
def get_engage_placements_route():
    frm = request.args.get('from')
    if frm:
        return jsonify(storage.get_engage_placements_from(frm))
    date = request.args.get('date') or date_cls.today().isoformat()
    storage.mint_occasions(date)
    return jsonify(storage.get_engage_placements(date))


@app.route('/api/calendar/tasks')
def get_calendar_tasks_route():
    frm = request.args.get('from')
    to = request.args.get('to')
    if not frm or not to:
        return jsonify({'error': 'from and to are required'}), 400
    return jsonify(storage.get_placed_tasks(frm, to))


@app.route('/api/engage/placements', methods=['POST'])
def post_engage_placement():
    data = request.get_json()
    date = data.get('date') or date_cls.today().isoformat()
    storage.set_engage_placement(date, data['item_id'], data['minute'], data.get('anchor'))
    return jsonify(storage.get_engage_placements(date)), 201


@app.route('/api/engage/placements/<int:item_id>', methods=['DELETE'])
def delete_engage_placement_route(item_id):
    date = request.args.get('date') or date_cls.today().isoformat()
    storage.delete_engage_placement(date, item_id)
    return '', 204


@app.route('/api/blocks/day')
def get_blocks_day_route():
    date = request.args.get('date') or date_cls.today().isoformat()
    return jsonify(storage.block_segments_for(date, with_cancelled=bool(request.args.get('all'))))


def _date_range(frm, to):
    if not (_YMD_RE.match(frm or '') and _YMD_RE.match(to or '')) or frm > to:
        return None
    d, end, out = date_cls.fromisoformat(frm), date_cls.fromisoformat(to), []
    while d <= end and len(out) < 42:
        out.append(d.isoformat())
        d += timedelta(days=1)
    return out


@app.route('/api/calendar/days')
def get_calendar_days_route():
    dates = _date_range(request.args.get('from'), request.args.get('to'))
    if dates is None:
        return jsonify({'error': 'from and to are YYYY-MM-DD, in order'}), 400
    out = {}
    for d in dates:
        plan = storage.get_day_plan(d)
        out[d] = {'segments': storage.block_segments_for(d, with_cancelled=True),
                  'overrides': storage.get_overrides_for_date(d), 'plan': plan}
        if plan['body'].strip():
            out[d]['beneath'] = storage.block_segments_for(d, plan=False)
    return jsonify(out)


@app.route('/api/engage/day')
def get_engage_day_route():
    storage.mint_occasions(date_cls.today().isoformat())
    return jsonify(storage.get_engage_day())
