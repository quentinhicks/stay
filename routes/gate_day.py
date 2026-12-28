from datetime import date as date_cls, datetime, timedelta

from flask import jsonify, request

import day_marks
import qr_judge
import storage
from web import app, _YMD_RE
from routes.calendar import _date_range
from routes.gates import (_remove_override_locked, _scan_local_hhmm, _schedule_label, _tag_payloads,
                          _window_moves_freely)


HISTORY_DAYS = 14


def _gate_day_payload(node, ymd, now=None):
    now = now or datetime.now()
    node = storage.qr_node_as_of(node, ymd) or dict(node, active=0)
    override = storage.qr_get_override(node['id'], ymd)
    applies = qr_judge.applies_on(node, ymd, override)
    skipped = bool(override and override.get('skipped'))
    start, end, offset = qr_judge.resolve_window(node, ymd, override)
    close_date = qr_judge.close_date_of(ymd, offset)
    open_iso, close_iso = qr_judge.day_scan_bounds(node, ymd, (start, end, offset))
    all_day = qr_judge.is_all_day(node)

    if skipped:
        source = 'the day it was called off at'
    elif override:
        source = 'this day only (dragged on the timeline)'
    elif qr_judge.source_window_for(node, ymd):
        source = 'the schedule: ' + (_schedule_label(node) or 'its own rule')
    elif qr_judge.weekly_window_for(node, ymd):
        source = 'the weekly window for this weekday'
    else:
        source = 'the gate default'

    loc = None
    if node.get('geofence_lat') is not None:
        named = next((l for l in storage.get_locations()
                      if l['lat'] == node['geofence_lat']
                      and l['lng'] == node['geofence_lng']), None)
        loc = {'name': (named or {}).get('name'),
               'lat': node['geofence_lat'], 'lng': node['geofence_lng'],
               'radius_m': node.get('geofence_radius_m')}

    scans = []
    for sc in storage.qr_scans_in_window(
            node['id'], qr_judge._utc_iso(ymd, '00:00'),
            qr_judge._utc_iso(qr_judge._date_plus(ymd, 2), '00:00')):
        dist = None
        if loc and sc.get('lat') is not None:
            dist = round(qr_judge.haversine_m(sc['lat'], sc['lng'],
                                              node['geofence_lat'], node['geofence_lng']))
        why_not = qr_judge.refusal_words(node, sc, ymd)
        scans.append(dict(sc, distance_m=dist,
                          local_time=_scan_local_hhmm(sc['scanned_at']),
                          in_window=open_iso <= sc['scanned_at'] <= close_iso,
                          satisfies=why_not is None,
                          why_not=why_not))

    settings = qr_judge.charge_settings()
    in_window = [sc for sc in scans if sc['in_window']]
    passed, verdict_reason = qr_judge.day_verdict(node, ymd, in_window)
    judged = storage.qr_node_day_state(node['id'], ymd)['judged']
    if judged:
        verdict_reason = judged.get('failure_reason')
        passed = not verdict_reason
    off = bool(judged) and judged.get('charge_status') in storage.NEUTRAL_STATES
    if off:
        passed = False
    c = storage.qr_get_commitment(node['id'], ymd)
    stake = (c and c['staked_cents']) or qr_judge.stake_cents(settings)

    hist_from = qr_judge._date_plus(ymd, -HISTORY_DAYS + 1)
    days = []
    charged = 0
    for r in storage.qr_judged_rows_for_node(node['id'], hist_from, ymd):
        row_off = r.get('charge_status') in storage.NEUTRAL_STATES
        days.append({
            'date': r['date'],
            'outcome': 'off' if row_off else qr_judge.judged_outcome(r),
            'amount_cents': r.get('amount_cents') or 0,
        })
        charged += r.get('amount_cents') or 0
    history = {'from': hist_from, 'to': ymd, 'days': days,
               'charged_cents': charged}

    hours = None
    if qr_judge.is_hours_gate(node):
        if judged and judged.get('req_minutes') is not None:
            hours = {'required_minutes': judged['req_minutes'],
                     'logged_minutes': judged['minutes_logged'],
                     'bucket_after_minutes': judged['bucket_after_minutes'],
                     'bucket_minutes': None, 'frozen': True,
                     'passes': not judged.get('failure_reason')}
        else:
            bucket = storage.qr_bucket_before(node['id'], ymd)
            passes, logged, req, after = qr_judge.hours_satisfies(
                node, ymd, bucket_in=bucket)
            hours = {'required_minutes': req, 'logged_minutes': logged,
                     'bucket_after_minutes': after, 'bucket_minutes': bucket,
                     'frozen': False, 'passes': passes}
        hours['target_minutes'] = qr_judge.target_minutes(node)

    return {
        'node_id': node['id'], 'label': node['label'], 'date': ymd,
        'applies': applies, 'active': bool(node.get('active')),
        'skipped': skipped,
        'hidden': bool(override and override.get('hidden')),
        'skip_locked': qr_judge.override_locked(node, ymd, now),
        'window_locked': qr_judge.override_locked(node, ymd, now)
                         and not _window_moves_freely(node['id'], ymd),
        'remove_locked': _remove_override_locked(node, ymd, now),
        'override': override,
        'proof_mode': node.get('proof_mode') or 'link',
        'window': {'start': start, 'end': end, 'offset_days': offset,
                   'close_date': close_date, 'from': source,
                   'start_min': qr_judge._hhmm_min(start),
                   'end_min': qr_judge._hhmm_min(end) + int(offset or 0) * 1440,
                   'all_day': all_day,
                   'closed': now >= qr_judge.settle_after(
                       node, ymd, (start, end, offset))},
        'history': history,
        'location': loc,
        'clears_with': (qr_judge.tags_clearing(node, ymd)
                        if (node.get('proof_mode') or 'link') == 'tag' else None),
        'scans': scans,
        'hours': hours,
        'judged': judged,
        'verdict': {
            'passed': bool(passed),
            'reason': verdict_reason,
            'owed_cents': 0 if (passed or off) else stake,
            'off': off,
            'proof': node.get('proof_mode') or 'link',
            'met': any(sc['satisfies'] for sc in in_window),
            'settles_at': qr_judge.settle_after(
                node, ymd, (start, end, offset)).strftime('%Y-%m-%d %H:%M'),
        },
        'stake_cents': stake,
        'strict': bool(node.get('strict')),
        'live': settings['live'],
        'commitment': _commitment_payload(node['id'], ymd),
        'tags': _tag_payloads(node['id']),
        'pending_changes': storage.qr_get_pending_changes(node['id']),
    }


def _commitment_payload(node_id, ymd):
    c = storage.qr_get_commitment(node_id, ymd)
    if not c:
        return None
    return {'sealed': bool(c['sealed_at']), 'sealed_at': c['sealed_at'],
            'staked_cents': c['staked_cents'], 'window_start': c['window_start'],
            'window_end': c['window_end'], 'offset_days': c['offset_days'] or 0}


@app.route('/api/accountability/nodes/<int:id>/day', methods=['GET'])
def accountability_node_day(id):
    ymd = request.args.get('date') or date_cls.today().isoformat()
    if not _YMD_RE.match(ymd):
        return jsonify({'error': 'date must be YYYY-MM-DD'}), 400
    node = next((n for n in storage.qr_get_nodes() if n['id'] == id), None)
    if not node:
        return jsonify({'error': 'no such gate'}), 404
    return jsonify(_gate_day_payload(node, ymd))


def _hours_node(id):
    node = next((n for n in storage.qr_get_nodes() if n['id'] == id), None)
    if not node:
        return None, (jsonify({'error': 'no such gate'}), 404)
    if not qr_judge.is_hours_gate(node):
        return None, (jsonify({'error': 'not an hours gate'}), 400)
    return node, None


@app.route('/api/accountability/nodes/<int:id>/hours', methods=['GET'])
def accountability_node_hours(id):
    node, err = _hours_node(id)
    if err:
        return err
    ymd = request.args.get('date') or date_cls.today().isoformat()
    if not _YMD_RE.match(ymd):
        return jsonify({'error': 'date must be YYYY-MM-DD'}), 400
    return jsonify(_hours_day_payload(node, ymd))


@app.route('/api/accountability/nodes/<int:id>/hours', methods=['PUT'])
def put_accountability_node_hours(id):
    node, err = _hours_node(id)
    if err:
        return err
    data = request.get_json(force=True) or {}
    ymd = (data.get('date') or '').strip()
    if not _YMD_RE.match(ymd):
        return jsonify({'error': 'date must be YYYY-MM-DD'}), 400
    try:
        minutes = int(data.get('minutes'))
    except (TypeError, ValueError):
        return jsonify({'error': 'minutes must be a whole number'}), 400
    if minutes < 0 or minutes > 1440:
        return jsonify({'error': 'minutes must be between 0 and 1440'}), 400
    if storage.qr_judgment_exists(id, ymd):
        return jsonify({'error': 'that day is already judged'}), 409
    start, end, offset = qr_judge.resolve_window(node, ymd)
    close = qr_judge._local_dt(qr_judge.close_date_of(ymd, offset), end)
    if datetime.now() > close:
        return jsonify({'error': 'that day closed at ' + close.strftime('%Y-%m-%d %H:%M'),
                        'closed': True}), 409
    storage.put_study_entry(id, ymd, minutes)
    return jsonify(_hours_day_payload(node, ymd))


def _hours_day_payload(node, ymd):
    bucket = storage.qr_bucket_before(node['id'], ymd)
    passed, logged, req, after = qr_judge.hours_satisfies(node, ymd, bucket_in=bucket)
    return {'date': ymd, 'node_id': node['id'],
            'target_minutes': qr_judge.target_minutes(node),
            'bucket_minutes': bucket,
            'required_minutes': req, 'logged_minutes': logged,
            'passes': passed, 'bucket_after_minutes': after,
            'judged': bool(storage.qr_judgment_exists(node['id'], ymd))}


@app.route('/api/gates/day', methods=['GET'])
def gates_day():
    ymd = request.args.get('date') or date_cls.today().isoformat()
    if not _YMD_RE.match(ymd):
        return jsonify({'error': 'date must be YYYY-MM-DD'}), 400
    storage.qr_apply_due_pending_changes(datetime.now().isoformat())
    now = datetime.now()
    with storage.read_scope():
        return jsonify({'date': ymd, 'marks': day_marks.day(ymd),
                        'gates': [_gate_day_payload(n, ymd, now) for n in storage.qr_get_nodes()]})


@app.route('/api/gates/days', methods=['GET'])
def gates_days():
    dates = _date_range(request.args.get('from'), request.args.get('to'))
    if dates is None:
        return jsonify({'error': 'from and to are YYYY-MM-DD, in order'}), 400
    storage.qr_apply_due_pending_changes(datetime.now().isoformat())
    now = datetime.now()
    with storage.read_scope():
        nodes = storage.qr_get_nodes()
        return jsonify({d: {'date': d, 'marks': day_marks.day(d), 'gates': [_gate_day_payload(n, d, now) for n in nodes],
                            'plan_gates': qr_judge.plan_gates_read(d)}
                        for d in dates})


@app.route('/api/gates/ledger', methods=['GET'])
def gates_ledger():
    to_date = request.args.get('to') or date_cls.today().isoformat()
    from_date = request.args.get('from') or (date_cls.fromisoformat(to_date)
                                             - timedelta(days=29)).isoformat()
    if not (_YMD_RE.match(from_date) and _YMD_RE.match(to_date)) or from_date > to_date:
        return jsonify({'error': 'from and to must be YYYY-MM-DD, in order'}), 400
    labels = {n['id']: n['label'] for n in storage.qr_get_nodes()}
    rows = []
    for r in storage.qr_ledger_between(from_date, to_date):
        off = r.get('charge_status') in storage.NEUTRAL_STATES
        rows.append(dict(r, label=labels.get(r['node_id'], f'gate {r["node_id"]} (deleted)'),
                         outcome='off' if off else qr_judge.judged_outcome(r)))
    return jsonify({'from': from_date, 'to': to_date, 'rows': rows})


@app.route('/api/accountability/outcomes', methods=['GET'])
def accountability_outcomes():
    from_date = request.args.get('from', '')
    to_date = request.args.get('to', '')
    if not (_YMD_RE.match(from_date) and _YMD_RE.match(to_date)) or from_date > to_date:
        return jsonify({'error': 'from and to required (YYYY-MM-DD)'}), 400
    with storage.read_scope():
        return jsonify(qr_judge.outcomes(from_date, to_date))
