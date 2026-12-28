import secrets
from datetime import date as date_cls, datetime, timedelta, timezone

from flask import jsonify, request

import day_marks
import ntag
import qr_judge
import schedule
import storage
from web import app, _gate_scan_url, _YMD_RE


def _node_payload(node, today):
    ov = storage.qr_get_override(node['id'], today)
    resolve, _ = storage.schedule_resolver()
    label = _schedule_label(node)
    pending = storage.qr_get_pending_changes(node['id'])
    for p in pending:
        if p['field'] == 'source_uid':
            new_src = resolve(p['new_value'])
            if new_src:
                try:
                    p['new_label'] = schedule.describe(new_src, resolve)
                except schedule.Cycle:
                    p['new_label'] = 'a schedule that refers to itself'
    state_now = storage.qr_node_day_state(node['id'], today)
    if state_now.get('scan'):
        state_now = dict(state_now, scan=dict(
            state_now['scan'],
            local_time=_scan_local_hhmm(state_now['scan']['scanned_at'])))
    return dict(node,
                today_override=ov,
                today_state=state_now,
                schedule_label=label,
                schedule_rows=schedule.weekly_rows(resolve(node.get('source_uid')), resolve)
                if node.get('source_uid') else None,
                day_windows=storage.qr_gate_day_windows(node),
                pending_changes=pending,
                tags=_tag_payloads(node['id']),
                tags_uncovered=qr_judge.uncovered_days(
                    node, storage.qr_tags_for_node(node['id']),
                    {u.upper() for u in ntag.load_keys()}),
                tap_url=_tap_url())


def _tap_url():
    base = (_gate_scan_url() or '').rstrip('/')
    if not base:
        return ''
    root = base[:-len('/scan')] if base.endswith('/scan') else base
    return root + '/t?e=' + '0' * 32 + '&c=' + '0' * 16


def _tag_payloads(node_id):
    keys = ntag.load_keys()
    every = storage.qr_all_tags()
    out = []
    for t in storage.qr_tags_for_node(node_id):
        also = [r['node_label'] for r in every
                if r['tag_id'] == t['tag_id'] and r['node_id'] != node_id]
        days_pending = storage.qr_tag_days_pending(t['id'])
        out.append(dict(t, keys_set=t['uid'].upper() in keys, also_on=also,
                        pending_live_at=storage.qr_tag_pending(t['id']),
                        pending_days=days_pending[0] if days_pending else None,
                        pending_days_at=days_pending[1] if days_pending else None))
    return out


@app.route('/api/accountability/nodes', methods=['GET', 'POST'])
def accountability_nodes():
    today = date_cls.today().isoformat()
    if request.method == 'POST':
        d = request.get_json() or {}
        token = secrets.token_urlsafe(32)
        if d.get('source_uid'):
            d = dict(d, **storage.qr_windows_from_source(d['source_uid']))
        node_id = storage.qr_create_node(
            d.get('label', 'Untitled'), token,
            d.get('window_start', '09:00'), d.get('window_end', '10:00'),
            d.get('window_end_offset_days') or 0,
            d.get('geofence_lat'), d.get('geofence_lng'), d.get('geofence_radius_m'),
            d.get('days_of_week') or '0123456', d.get('weekly_windows'),
            created_at=datetime.now().strftime('%Y-%m-%d %H:%M:%S'))
        if d.get('source_uid'):
            storage.qr_update_node(node_id, {'source_uid': d['source_uid']})
        else:
            storage.qr_ensure_node_source(node_id)
        node = [n for n in storage.qr_get_nodes() if n['id'] == node_id][0]
        return jsonify(_node_payload(node, today)), 201
    storage.qr_apply_due_pending_changes(datetime.now().isoformat())
    with storage.read_scope():
        return jsonify([_node_payload(n, today) for n in storage.qr_get_nodes()])


def _scan_local_hhmm(iso, fmt='%H:%M'):
    try:
        dt = datetime.strptime(iso[:19], '%Y-%m-%dT%H:%M:%S')
    except ValueError:
        return None
    return datetime.fromtimestamp(
        dt.replace(tzinfo=timezone.utc).timestamp()).strftime(fmt)


def _schedule_label(node):
    if not node.get('source_uid'):
        return ''
    resolve, _ = storage.schedule_resolver()
    src = resolve(node['source_uid'])
    if not src:
        return ''
    try:
        return schedule.describe(src, resolve)
    except schedule.Cycle:
        return 'broken: this schedule refers to itself'


@app.route('/api/accountability/nodes/<int:id>', methods=['PATCH', 'DELETE'])
def patch_accountability_node(id):
    nodes = {n['id']: n for n in storage.qr_get_nodes()}
    node = nodes.get(id)
    if not node:
        return jsonify({'error': 'unknown node'}), 404

    data = request.get_json(silent=True) or {}
    effective_from = (data.pop('effective_from', None) or
                      request.args.get('effective_from') or None)
    if effective_from and not _YMD_RE.match(effective_from):
        return jsonify({'error': 'effective_from must be YYYY-MM-DD'}), 400

    if request.method == 'DELETE':
        if not node['active'] and not effective_from:
            storage.qr_delete_node(id)
            return jsonify({'ok': True})
        at, effective = _gate_landing(effective_from, eases=True)
        storage.qr_cancel_pending_change(id, storage.QR_DELETE_FIELD)
        storage.qr_add_pending_change(id, storage.QR_DELETE_FIELD, '1', at, effective)
        return jsonify({'pending': True, 'apply_at': at, 'effective_date': effective})

    if str(data.get('proof_mode') or '') == 'routine':
        return jsonify({'error': 'routine gates are gone'}), 400

    if str(data.get('proof_mode') or '') == 'tag' and node.get('proof_mode') != 'tag':
        live = [t for t in storage.qr_tags_for_node(id, active_only=True)
                if t['uid'].upper() in ntag.load_keys()]
        if not live:
            return jsonify({'error': 'add a tag with its keys first — a tag-only gate '
                                     'with no live tag could never be cleared'}), 400
        bare = qr_judge.uncovered_days(dict(node, proof_mode='tag'),
                                       storage.qr_tags_for_node(id),
                                       {u.upper() for u in ntag.load_keys()})
        if bare:
            return jsonify({'error': 'no live tag clears it on ' + qr_judge.day_names(bare)
                                     + ' — give a tag those days first'}), 400
    immediate, pending = qr_judge.schedule_node_patch(node, data, effective_from)
    if immediate:
        storage.qr_update_node(id, immediate)
        for field in immediate:
            storage.qr_cancel_pending_change(id, field)
    for field, p in pending.items():
        storage.qr_cancel_pending_change(id, field)
        storage.qr_add_pending_change(id, field, p['value'], p['apply_at'],
                                      p['effective_date'])
    return jsonify({'immediate': list(immediate), 'pending': list(pending),
                    'scheduled': {f: {'apply_at': p['apply_at'],
                                      'effective_date': p['effective_date']}
                                  for f, p in pending.items()},
                    'apply_at': (max(p['apply_at'] for p in pending.values())
                                 if pending else None),
                    'effective_date': (max(p['effective_date'] for p in pending.values())
                                       if pending else None)})


def _gate_landing(effective_from, eases=True, now=None):
    now = now or datetime.now()
    at = now + timedelta(hours=qr_judge.LOOSEN_DELAY_H) if eases else now
    if effective_from:
        want = datetime.combine(date_cls.fromisoformat(effective_from),
                                datetime.min.time())
        if want > at:
            at = want
    return at.isoformat(), storage.effective_date_for(at)


@app.route('/api/accountability/nodes/<int:id>/disable', methods=['PATCH'])
def disable_accountability_node(id):
    data = request.get_json(silent=True) or {}
    effective_from = data.get('effective_from') or None
    if effective_from and not _YMD_RE.match(effective_from):
        return jsonify({'error': 'effective_from must be YYYY-MM-DD'}), 400
    at, effective = _gate_landing(effective_from, eases=True)
    storage.qr_cancel_pending_change(id, 'active')
    storage.qr_add_pending_change(id, 'active', '0', at, effective)
    return jsonify({'pending': True, 'apply_at': at, 'effective_date': effective})


@app.route('/api/accountability/nodes/<int:id>/pending/<field>', methods=['DELETE'])
def cancel_accountability_pending(id, field):
    storage.qr_cancel_pending_change(id, field)
    return jsonify(storage.qr_get_pending_changes(id))


@app.route('/api/accountability/nodes/<int:id>/activate', methods=['PATCH'])
def activate_accountability_node(id):
    node = next((n for n in storage.qr_get_nodes() if n['id'] == id), None)
    if not node:
        return jsonify({'error': 'unknown node'}), 404
    storage.qr_cancel_pending_change(id, 'active')
    storage.qr_cancel_pending_change(id, storage.QR_DELETE_FIELD)
    if not node['active']:
        immediate, _ = qr_judge.schedule_node_patch(node, {'active': 1})
        if immediate:
            storage.qr_update_node(id, immediate)
    return jsonify({'ok': True})


@app.route('/api/accountability/nodes/<int:id>/overrides', methods=['POST'])
def post_accountability_override(id):
    d = request.get_json() or {}
    date = d.get('date', '')
    nodes = {n['id']: n for n in storage.qr_get_nodes()}
    if id not in nodes or not _YMD_RE.match(date):
        return jsonify({'error': 'unknown node or bad date'}), 400
    node = storage.qr_node_as_of(nodes[id], date) or nodes[id]

    if 'skipped' in d or 'hidden' in d:
        existing = storage.qr_get_override(id, date) or {}
        was_off = bool(existing.get('skipped'))
        if 'hidden' in d:
            hide = bool(d['hidden'])
            off, hidden = (True if hide else None), hide
        else:
            off = bool(d['skipped'])
            hidden = None if off else False
        if off and not was_off and qr_judge.override_locked(node, date):
            return jsonify({'error': 'Locked — deadline within 24h'}), 403
        w = qr_judge.resolve_window(node, date)
        beneath = qr_judge.resolve_window(node, date, override=False)
        if off is False and (w[0], w[1], w[2] or 0) == (beneath[0], beneath[1], beneath[2] or 0):
            storage.qr_delete_override(id, date)
        else:
            storage.qr_set_override(id, date, w[0], w[1], w[2], skipped=off, hidden=hidden)
        ov = storage.qr_get_override(id, date) or {}
        return jsonify({'ok': True, 'skipped': bool(ov.get('skipped')), 'hidden': bool(ov.get('hidden'))})

    offset = d.get('window_end_offset_days') or 0
    if not _window_moves_freely(id, date) and qr_judge.override_locked(node, date) \
            and not qr_judge.window_tightens(node, date, (d['window_start'], d['window_end'], offset)):
        return jsonify({'error': 'Locked — within 24h of the deadline a day can only be tightened'}), 403
    span = qr_judge._hhmm_min(d['window_end']) + offset * 1440 - qr_judge._hhmm_min(d['window_start'])
    if span < 0:
        return jsonify({'error': 'A deadline cannot come before the window opens'}), 400
    if span > 1440:
        return jsonify({'error': 'A window cannot be open for more than a day'}), 400
    storage.qr_set_override(id, date, d['window_start'], d['window_end'], offset)
    for role in day_marks.roles_of(id):
        storage.drop_day_mark_on(role, date)
    return jsonify({'ok': True})


def _window_moves_freely(node_id, ymd):
    ov = storage.qr_get_override(node_id, ymd)
    return bool(ov and ov.get('skipped')) and not storage.qr_judgment_exists(node_id, ymd)


def _remove_override_locked(node, ymd, now=None):
    if not qr_judge.override_locked(node, ymd, now):
        return False
    beneath = qr_judge.resolve_window(node, ymd, override=False)
    return not qr_judge.window_tightens(node, ymd, beneath)


@app.route('/api/accountability/nodes/<int:id>/overrides/<date>', methods=['DELETE'])
def delete_accountability_override(id, date):
    nodes = {n['id']: n for n in storage.qr_get_nodes()}
    if id not in nodes or not _YMD_RE.match(date):
        return jsonify({'error': 'unknown node or bad date'}), 400
    existing = storage.qr_get_override(id, date)
    if not (existing and existing.get('skipped')) and _remove_override_locked(
            storage.qr_node_as_of(nodes[id], date) or nodes[id], date):
        return jsonify({'error': 'Locked — within 24h of the deadline a day can only be tightened'}), 403
    storage.qr_delete_override(id, date)
    return jsonify({'ok': True})
