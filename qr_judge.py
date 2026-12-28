import json
import math
import os
import sys
import time
import urllib.parse
import urllib.request
from datetime import date as date_cls, datetime, timedelta

import day_plan
import gate_charges
import storage
import schedule

DOW = '0123456'


def _dow_of(ymd):
    return str(datetime.strptime(ymd, '%Y-%m-%d').weekday())


def _date_plus(ymd, days):
    return (datetime.strptime(ymd, '%Y-%m-%d').date() + timedelta(days=days)).isoformat()


def close_date_of(ymd, offset):
    return _date_plus(ymd, int(offset or 0))


def haversine_m(lat1, lng1, lat2, lng2):
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def weekly_window_for(node, ymd):
    raw = node.get('weekly_windows')
    if not raw:
        return None
    try:
        weekly = json.loads(raw)
    except (ValueError, TypeError):
        return None
    return weekly.get(_dow_of(ymd)) or None


def source_window_for(node, ymd, resolve=None):
    ''
    occ = _starting_occurrence(node, ymd, resolve)
    if not occ:
        return None
    start, end = occ
    return (start.strftime('%H:%M'), end.strftime('%H:%M'),
            (end.date() - start.date()).days)


def _starting_occurrence(node, ymd, resolve=None):
    ''
    uid = node.get('source_uid')
    if not uid:
        return None
    if resolve is None:
        resolve, _ = storage.schedule_resolver()
    src = resolve(uid)
    if not src:
        return None
    day = date_cls.fromisoformat(ymd)
    try:
        occs = schedule.occurrences(src, resolve, day, day)
    except schedule.Cycle:
        return None
    return next(((s, e) for s, e in occs if s.date() == day), None)


def resolve_window(node, ymd, override=None):
    sealed = storage.qr_sealed_window(node['id'], ymd)
    if sealed:
        return sealed
    if override is None:
        override = storage.qr_get_override(node['id'], ymd)
    if override:
        return (override['window_start'], override['window_end'],
                override.get('window_end_offset_days') or 0)
    from_source = source_window_for(node, ymd)
    if from_source:
        return from_source
    weekly = weekly_window_for(node, ymd)
    if weekly:
        return (weekly['window_start'], weekly['window_end'],
                weekly.get('window_end_offset_days') or 0)
    return (node['window_start'], node['window_end'],
            node.get('window_end_offset_days') or 0)


def _hhmm_min(hhmm):
    h, m = str(hhmm).split(':')
    return int(h) * 60 + int(m)


def applies_on(node, ymd, override=None):
    if storage.qr_sealed_window(node['id'], ymd):
        return True
    if override is None:
        override = storage.qr_get_override(node['id'], ymd)
    if override and override.get('skipped'):
        return False
    if opened_before_created(node, ymd, override):
        return False
    if is_retired_proof(node):
        return False
    if node.get('source_uid'):
        resolve, _ = storage.schedule_resolver()
        if resolve(node['source_uid']):
            return bool(_starting_occurrence(node, ymd, resolve))
    days = node.get('days_of_week')
    return days is None or _dow_of(ymd) in str(days)


def opened_before_created(node, ymd, override=None):
    born = node.get('created_at')
    if not born:
        return False
    if is_all_day(node):
        opens = datetime.strptime(ymd, '%Y-%m-%d')
    else:
        opens = _local_dt(ymd, resolve_window(node, ymd, override)[0])
    return datetime.strptime(born[:19], '%Y-%m-%d %H:%M:%S') > opens


def _local_dt(ymd, hhmm):
    return datetime.strptime(ymd + ' ' + hhmm, '%Y-%m-%d %H:%M')


def _utc_iso(ymd, hhmm):
    epoch = time.mktime(time.strptime(ymd + ' ' + hhmm, '%Y-%m-%d %H:%M'))
    return datetime.utcfromtimestamp(epoch).strftime('%Y-%m-%dT%H:%M:%S.000Z')


def day_verdict(node, ymd, scans, now=None, hours=None):
    ''
    if is_hours_gate(node):
        passed = (hours or hours_satisfies(node, ymd))[0]
        return (True, None) if passed else (False, 'hours_short')

    return ((True, None) if any(scan_satisfies(node, sc, ymd) for sc in scans)
            else (False, 'absent'))


def settle_after(node, ymd, window):
    ''
    if is_all_day(node):
        return _local_dt(_date_plus(ymd, 1), '00:00')
    start, end, offset = window
    return _local_dt(close_date_of(ymd, offset), end)


BACKFILL_MAX_DAYS = 14


def _days_to_judge(node, today):
    yesterday = _date_plus(today, -1)
    last = storage.qr_last_judged_date(node['id'])
    first = _date_plus(today, -BACKFILL_MAX_DAYS)
    if last and last >= first:
        first = _date_plus(last, 1)
    older = []
    ymd = first
    while ymd < yesterday:
        older.append(ymd)
        ymd = _date_plus(ymd, 1)
    return older + [yesterday, today]


COMMIT_LEAD_MIN = 15


def day_opens_at(node, ymd, window):
    if is_all_day(node):
        return _local_dt(ymd, '00:00')
    return _local_dt(ymd, window[0])


COMMIT_TERMS = ('proof_mode', 'all_day', 'target_minutes', 'geofence_lat', 'strict')


def committed_node(node, commitment):
    return dict(node, **json.loads(commitment.get('terms') or '{}'))


def _commit(node, ymd, now, settings):
    c = storage.qr_get_commitment(node['id'], ymd)
    if c and c['sealed_at']:
        return
    if storage.qr_judgment_exists(node['id'], ymd):
        return
    runs = bool(node['active']) and applies_on(node, ymd)
    window = resolve_window(node, ymd)
    opens = day_opens_at(node, ymd, window)
    if now < opens:
        if runs:
            terms = json.dumps({k: node.get(k) for k in COMMIT_TERMS})
            price = gate_charges.offer(settings)
            stake = gate_charges.most(price) if settings['live'] else None
            storage.qr_put_commitment(node['id'], ymd, window, terms, stake,
                                      now.isoformat(timespec='seconds'), json.dumps(price))
        else:
            storage.qr_drop_commitment(node['id'], ymd)
        return
    if not c:
        return
    seen = datetime.fromisoformat(c['checked_at'])
    if runs and seen >= opens - timedelta(minutes=COMMIT_LEAD_MIN):
        storage.qr_seal_commitment(node['id'], ymd, now.isoformat(timespec='seconds'),
                                   c['staked_cents'] if settings['live'] else None)
    else:
        storage.qr_drop_commitment(node['id'], ymd)


def _settle(node, ymd, now, today, lines):
    if storage.qr_judgment_exists(node['id'], ymd):
        return
    c = storage.qr_get_commitment(node['id'], ymd)
    if not (c and c['sealed_at']):
        window = resolve_window(node, ymd)
        if now >= settle_after(node, ymd, window):
            storage.qr_drop_commitment(node['id'], ymd)
            storage.qr_reserve_judgment(node['id'], ymd, None, 'n/a', None, window=window)
        return

    term = committed_node(node, c)
    window = (c['window_start'], c['window_end'], c['offset_days'] or 0)
    if now < settle_after(term, ymd, window):
        return
    if is_retired_proof(term):
        storage.qr_reserve_judgment(node['id'], ymd, None, 'n/a', None, window=window)
        return
    open_iso, close_iso = day_scan_bounds(term, ymd, window)
    scans = storage.qr_scans_in_window(node['id'], open_iso, close_iso)
    hrs = hours_satisfies(term, ymd) if is_hours_gate(term) else None
    stamp = (hrs[2], hrs[1], hrs[3]) if hrs else None
    _ok, reason = day_verdict(term, ymd, scans, now, hours=hrs)
    if reason is None:
        storage.qr_reserve_judgment(node['id'], ymd, None, 'ok', None, window=window,
                                    credit_pct=100, hours=stamp)
        return
    if ymd < _date_plus(today, -1):
        if storage.qr_reserve_judgment(node['id'], ymd, reason, 'stale', None,
                                       window=window, credit_pct=0, hours=stamp):
            lines.append('X   %s (%s): %s -> stale' % (node['label'], ymd, reason))
        return
    service = 'app' if hrs or storage.own_copy() else 'scan'
    if gate_charges.outage(service, day_opens_at(term, ymd, window), settle_after(term, ymd, window), now):
        status = 'unsure' if storage.qr_reserve_judgment(
            node['id'], ymd, reason, 'unsure', None, window=window, credit_pct=0, hours=stamp) else None
    else:
        status = charge_for_failure(term, ymd, reason, c['staked_cents'], window=window, hours=stamp,
                                    price=c.get('price'), sealed_at=c['sealed_at'], now=now)
    if status is not None:
        lines.append('X   %s (%s): %s -> %s' % (node['label'], ymd, reason, status))


def judge(now=None, verbose=False):
    now = now or datetime.now()
    today = now.date().isoformat()
    lines = []

    applied = storage.qr_apply_due_pending_changes(now.isoformat())
    for a in applied:
        lines.append('applied pending %s on node %s' % (a['field'], a['node_id']))

    settings = charge_settings()
    for node in storage.qr_get_nodes():
        for ymd in (_date_plus(today, -1), today, _date_plus(today, 1)):
            _commit(node, ymd, now, settings)
        for ymd in _days_to_judge(node, today):
            _settle(node, ymd, now, today, lines)
    plan_judge(now, settings, lines)
    charge_tick(now, lines)

    if verbose:
        for line in lines:
            print(line)
    return lines


def outcomes(from_date, to_date, now=None):
    now = now or datetime.now()
    judged = {(j['node_id'], j['date']): j
              for j in storage.qr_judgments_between(from_date, to_date)}
    overrides = {(o['node_id'], o['date']): o
                 for o in storage.qr_overrides_between(from_date, to_date)}
    scans = storage.qr_scans_between(_utc_iso(from_date, '00:00'),
                                     _utc_iso(_date_plus(to_date, 2), '00:00'))
    by_node = {}
    for s in scans:
        by_node.setdefault(s['node_id'], []).append(s)

    out = []
    for node in storage.qr_get_nodes(active_only=True):
        ymd = from_date
        while ymd <= to_date:
            if not applies_on(node, ymd, overrides.get((node['id'], ymd))):
                ymd = _date_plus(ymd, 1)
                continue
            start, end, offset = resolve_window(
                node, ymd, overrides.get((node['id'], ymd)))
            open_iso, close_iso = day_scan_bounds(node, ymd, (start, end, offset))
            settles = settle_after(node, ymd, (start, end, offset))
            j = judged.get((node['id'], ymd))
            if j and j['charge_status'] in storage.NEUTRAL_STATES:
                ymd = _date_plus(ymd, 1)
                continue
            if j:
                out.append({'node_id': node['id'], 'date': ymd,
                            'outcome': judged_outcome(j)})
            elif now >= settles:
                if is_hours_gate(node):
                    ok = hours_satisfies(node, ymd)[0]
                else:
                    ok = any(
                        open_iso <= s['scanned_at'] <= close_iso and scan_satisfies(node, s, ymd)
                        for s in by_node.get(node['id'], []))
                out.append({'node_id': node['id'], 'date': ymd,
                            'outcome': 'success' if ok else 'failed'})
            ymd = _date_plus(ymd, 1)
    return out


LOOSEN_DELAY_H = 24


def judged_outcome(judgment):
    ''
    if not judgment.get('failure_reason'):
        return 'success'
    return 'partial' if (judgment.get('credit_pct') or 0) > 0 else 'failed'


def scan_satisfies(node, scan, ymd):
    ''
    return scan_refusal(node, scan, ymd) is None


def scan_refusal(node, scan, ymd):
    ''
    if scan.get('proof') == 'tag' and not tag_clears_on(scan.get('tag_days'), ymd):
        return 'tag_day'
    if (node.get('proof_mode') or 'link') == 'tag':
        return None if scan.get('proof') == 'tag' else 'needs_tag'
    if scan.get('proof') == 'tag':
        return None
    if node.get('geofence_lat') is None or scan.get('geofence_pass') == 1:
        return None
    return 'outside_fence'


DAY_NAMES = ('Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday')


def day_names(digits):
    return ', '.join(DAY_NAMES[int(d)] for d in digits)


def tags_clearing(node, ymd):
    return [t['label'] or t['uid'] for t in storage.qr_tags_for_node(node['id'], active_only=True)
            if tag_clears_on(t.get('days_of_week'), ymd)]


def refusal_words(node, scan, ymd):
    ''
    why = scan_refusal(node, scan, ymd)
    if why == 'tag_day':
        day = DAY_NAMES[int(_dow_of(ymd))]
        other = tags_clearing(node, ymd)
        return '%s clears this gate only on %s — on a %s %s.' % (
            scan.get('tag_label') or 'This tag', day_names(scan.get('tag_days') or ''), day,
            ('it takes ' + ' or '.join(other)) if other else 'no live tag clears it')
    if why == 'needs_tag':
        return 'This gate takes a verified tag tap, and a link scan is not one.'
    if why == 'outside_fence':
        return 'It was outside the geofence, or carried no location.'
    return None


def _window_words(node, ymd, window):
    if is_all_day(node):
        return 'all of %s' % DAY_NAMES[int(_dow_of(ymd))]
    start, end, offset = window
    return "%s's %s–%s%s window" % (DAY_NAMES[int(_dow_of(ymd))], start, end,
                                    ' +%dd' % offset if offset else '')


def tap_standing(node, scan, now=None):
    ''
    now = now or datetime.now()
    today = now.date().isoformat()
    at = scan['scanned_at']
    for ymd in (_date_plus(today, -1), today):
        if not applies_on(node, ymd):
            continue
        window = resolve_window(node, ymd)
        c = storage.qr_get_commitment(node['id'], ymd)
        term = committed_node(node, c) if c and c.get('sealed_at') else node
        open_iso, close_iso = day_scan_bounds(term, ymd, window)
        if not open_iso <= at <= close_iso:
            continue
        why = refusal_words(term, scan, ymd)
        if why:
            return False, 'does NOT count. ' + why
        return True, 'counts — %s is met.' % _window_words(term, ymd, window)
    if not applies_on(node, today):
        return False, 'does not count — the gate does not run today.'
    window = resolve_window(node, today)
    late = now >= settle_after(node, today, window)
    why = refusal_words(node, scan, today)
    return False, 'is %s — %s %s.%s' % (
        'too late' if late else 'too early', _window_words(node, today, window),
        'has closed' if late else 'has not opened', (' And ' + why) if why else '')


ALL_DAYS = '0123456'


def norm_days(days):
    got = ''.join(sorted(set(str(days or '')) & set(ALL_DAYS)))
    return None if days is None or got == ALL_DAYS else got


def tag_clears_on(tag_days, ymd):
    return tag_days is None or _dow_of(ymd) in str(tag_days)


def tag_days_loosen(old, new):
    return bool(set(new or ALL_DAYS) - set(old or ALL_DAYS))


def uncovered_days(node, tags, keyed_uids):
    ''
    if (node.get('proof_mode') or 'link') != 'tag':
        return []
    live = [t for t in tags if t.get('active') and str(t['uid']).upper() in keyed_uids]
    out = []
    today = date_cls.today()
    for i in range(7):
        ymd = (today + timedelta(days=i)).isoformat()
        runs = (bool(_starting_occurrence(node, ymd)) if node.get('source_uid')
                else _dow_of(ymd) in str(node.get('days_of_week') or ALL_DAYS))
        if runs and not any(tag_clears_on(t.get('days_of_week'), ymd) for t in live):
            out.append(_dow_of(ymd))
    return sorted(out)


DEFAULT_TARGET_MINUTES = 343


def target_minutes(node):
    v = node.get('target_minutes')
    return int(v) if v not in (None, '') else DEFAULT_TARGET_MINUTES


def hours_satisfies(node, ymd, bucket_in=None):
    ''
    t = target_minutes(node)
    b = storage.qr_bucket_before(node['id'], ymd) if bucket_in is None else bucket_in
    req = t - b
    logged = storage.study_entry_minutes(node['id'], ymd)
    passed = logged >= req
    after = (b + logged - t) if passed else (b + logged // 2)
    return passed, logged, req, after


def is_hours_gate(node):
    return (node.get('proof_mode') or 'link') == 'hours'


def is_retired_proof(node):
    return (node.get('proof_mode') or 'link') == 'routine'


def is_all_day(node):
    return bool(node.get('all_day'))


def day_scan_bounds(node, ymd, window):
    ''
    start, end, offset = window
    if is_all_day(node):
        return _utc_iso(ymd, '00:00'), _utc_iso(_date_plus(ymd, 1), '00:00')
    return _utc_iso(ymd, start), _utc_iso(close_date_of(ymd, offset), end)


def is_loosening(field, current, nxt, node=None):
    if field == 'source_uid':
        resolve, _ = storage.schedule_resolver()
        if not resolve(current):
            return False
        if not resolve(nxt):
            return True
        today = date_cls.today()
        for i in range(EASING_HORIZON_DAYS):
            ymd = (today + timedelta(days=i)).isoformat()
            old = source_window_for({'source_uid': current}, ymd, resolve)
            if not old:
                continue
            new = source_window_for({'source_uid': nxt}, ymd, resolve)
            if not new or not window_within(new, old):
                return True
        return False
    if field == 'target_minutes':
        cur = target_minutes({'target_minutes': current})
        new = target_minutes({'target_minutes': nxt})
        return new < cur
    if field == 'charge_cents':
        default = charge_settings()['default_cents']
        cur = int(current) if current not in (None, '') else default
        new = int(nxt) if nxt not in (None, '') else default
        return new < cur
    if field in WINDOW_FIELDS:
        base = dict(zip(WINDOW_FIELDS, node_window(node or {})))
        return not window_within(node_window(dict(base, **{field: nxt})),
                                 node_window(dict(base, **{field: current})))
    if field == 'geofence_radius_m':
        return (nxt or 0) > (current or 0)
    if field == 'days_of_week':
        return any(d not in str(nxt) for d in str(current or ''))
    if field == 'weekly_windows':
        def parse(v):
            if not v:
                return {}
            try:
                return json.loads(v)
            except (ValueError, TypeError):
                return {}
        cur, new = parse(current), parse(nxt)
        base = {'window_start': node['window_start'], 'window_end': node['window_end'],
                'window_end_offset_days': node.get('window_end_offset_days') or 0}
        for d in range(7):
            c = dict(base, **(cur.get(str(d)) or {}))
            n = dict(base, **(new.get(str(d)) or {}))
            if not window_within(node_window(n), node_window(c)):
                return True
        return False
    if field == 'all_day':
        return not _falsy(nxt) and _falsy(current)
    if field == 'active':
        return _falsy(nxt) and not _falsy(current)
    if field == 'strict':
        return _falsy(nxt) and not _falsy(current)
    if field == 'proof_mode':
        return not (str(current) != 'tag' and str(nxt) == 'tag')
    if field in ('geofence_lat', 'geofence_lng'):
        if current in (None, ''):
            return False
        return str(nxt) != str(current)
    return True


def _falsy(v):
    return storage.falsy(v)


def override_locked(node, ymd, now=None):
    now = now or datetime.now()
    start, end, offset = resolve_window(node, ymd)
    close_date = close_date_of(ymd, offset)
    return _local_dt(close_date, end) <= now + timedelta(hours=LOOSEN_DELAY_H)


def window_tightens(node, ymd, window):
    return window_within(window, resolve_window(node, ymd))


WINDOW_FIELDS = ('window_start', 'window_end', 'window_end_offset_days')
EASING_HORIZON_DAYS = 14


def node_window(row):
    if isinstance(row, (tuple, list)):
        return tuple(row)
    return (row.get('window_start'), row.get('window_end'),
            row.get('window_end_offset_days') or 0)


def window_within(window, outer):
    try:
        ns, ne = _window_span(window)
        cs, ce = _window_span(outer)
    except (TypeError, ValueError, AttributeError):
        return False
    return cs <= ns <= ne <= ce


def _window_span(w):
    return _hhmm_min(w[0]), _hhmm_min(w[1]) + int(w[2] or 0) * 1440


QR_IMMEDIATE_FIELDS = ('label',)


def schedule_node_patch(node, fields, effective_from=None, now=None):
    now = now or datetime.now()
    want = None
    if effective_from:
        want = datetime.combine(date_cls.fromisoformat(effective_from),
                                datetime.min.time())
    immediate, pending = {}, {}
    moved = {f: v for f, v in fields.items() if f in WINDOW_FIELDS}
    window_eases = moved and not window_within(
        node_window(dict(zip(WINDOW_FIELDS, node_window(node)), **moved)), node_window(node))
    for field, value in fields.items():
        if field not in storage.QR_NODE_FIELDS:
            continue
        if field in WINDOW_FIELDS:
            eases = window_eases
        else:
            eases = (field not in QR_IMMEDIATE_FIELDS
                     and is_loosening(field, node.get(field), value, node))
        at = now + timedelta(hours=LOOSEN_DELAY_H) if eases else now
        if want and want > at:
            at = want
        if at <= now:
            immediate[field] = value
        else:
            pending[field] = {
                'value': value, 'apply_at': at.isoformat(),
                'effective_date': storage.effective_date_for(
                    at, _governs_min(node, fields, at))}
    return immediate, pending


def _governs_min(node, fields, at):
    ''
    try:
        start, _, _ = resolve_window(node, at.date().isoformat())
        opens = _hhmm_min(start)
    except Exception:
        return None
    want = (fields or {}).get('window_start')
    if want:
        try:
            opens = min(opens, _hhmm_min(want))
        except Exception:
            pass
    return opens


def apply_node_patch(node, fields, now=None):
    immediate, pending = schedule_node_patch(node, fields, None, now)
    return immediate, {f: p['value'] for f, p in pending.items()}

BEEMINDER_CHARGES_URL = 'https://www.beeminder.com/api/v1/charges.json'
BEEMINDER_ME_URL = 'https://www.beeminder.com/api/v1/users/me.json'


def _cfg():
    try:
        with open('config.json') as f:
            return json.load(f)
    except Exception:
        return {}


def charge_settings(now=None):
    cfg = _cfg()
    st = storage.get_settings() or {}
    token = cfg.get('beeminder_auth_token') or ''
    user = cfg.get('beeminder_user') or ''
    armed_at = st.get('gate_charging_armed_at') or None
    card = gate_charges.card(st, user)
    cap, cap_pending = gate_charges.cap(st, now or datetime.now())
    return dict(gate_charges.terms(st), live=bool(armed_at and token and user and card),
                armed_at=armed_at, cap_cents=cap, cap_pending=cap_pending, card=card,
                streak=storage.gate_miss_streak(), token=token, user=user)


def stake_cents(settings):
    return gate_charges.most(gate_charges.offer(settings))


def beeminder_charge(settings, amount_cents, note, sender=None):
    ''
    if not settings['token'] or not settings['user']:
        return 'failed', None
    dollars = '%.2f' % (amount_cents / 100.0)
    body = {'auth_token': settings['token'], 'user_id': settings['user'],
            'amount': dollars, 'note': note}
    send = sender or _http_post
    try:
        ok, data = send(BEEMINDER_CHARGES_URL, body)
    except Exception:
        return 'unknown', None
    if not ok:
        return 'failed', None
    return 'succeeded', _charge_id(data)


def _charge_id(data):
    cid = (data or {}).get('id')
    if isinstance(cid, dict):
        cid = cid.get('$oid') or json.dumps(cid)
    return None if cid is None else str(cid)


def _http_post(url, body):
    data = urllib.parse.urlencode(body).encode()
    req = urllib.request.Request(url, data, method='POST')
    with urllib.request.urlopen(req, timeout=20) as r:
        return 200 <= r.status < 300, json.loads(r.read() or b'{}')


def verify_token(sender=None):
    ''
    s = charge_settings()
    if not s['token']:
        return {'valid': False, 'reason': 'no token in config.json'}
    if not s['user']:
        return {'valid': False, 'reason': 'no beeminder_user in config.json'}
    send = sender or _http_get
    try:
        ok, data = send('%s?auth_token=%s' % (BEEMINDER_ME_URL,
                                              urllib.parse.quote(s['token'])))
    except Exception as e:
        return {'valid': False, 'reason': 'could not reach beeminder: %s' % e}
    if not ok:
        return {'valid': False, 'reason': 'beeminder rejected the token'}
    name = (data or {}).get('username')
    if name and s['user'] and name != s['user']:
        return {'valid': False, 'reason': 'token belongs to %s, not %s' % (name, s['user'])}
    return {'valid': True, 'username': name or s['user']}


def _http_get(url):
    with urllib.request.urlopen(url, timeout=20) as r:
        return 200 <= r.status < 300, json.loads(r.read() or b'{}')


def _price(price, staked_cents):
    if price:
        return json.loads(price)
    if staked_cents:
        return {'mode': 'static', 'amount': staked_cents, 'increment': 0, 'streak': 0, 'cents': staked_cents}
    return gate_charges.offer(charge_settings())


def _staked(staked_cents, sealed_at, settings):
    return bool(staked_cents and settings['live']
                and (not sealed_at or settings['armed_at'] <= sealed_at))


def charge_for_failure(node, ymd, reason, staked_cents, window=None, hours=None, price=None,
                       sealed_at=None, now=None):
    ''
    now = now or datetime.now()
    if not storage.qr_reserve_judgment(node['id'], ymd, reason, 'held', None, window=window,
                                       credit_pct=0, hours=hours):
        return None
    window = window or resolve_window(node, ymd)
    gate_charges.hold('gate', node['id'], ymd, node['label'], node.get('strict'), reason,
                      _scan_evidence(node, ymd, window, hours),
                      _staked(staked_cents, sealed_at, charge_settings(now)),
                      _price(price, staked_cents), now)
    return 'held'


def _scan_evidence(node, ymd, window, hours):
    if is_hours_gate(node):
        rule = 'Report the hours the day asks for'
    elif (node.get('proof_mode') or 'link') == 'tag':
        rule = 'Tap one of the gate’s NFC tags'
    else:
        rule = 'Open the gate’s scan link' + (
            ' within %s m of its place' % node.get('geofence_radius_m')
            if node.get('geofence_lat') is not None else '')
    seen = []
    today_utc = (_utc_iso(ymd, '00:00'), _utc_iso(_date_plus(ymd, 2), '00:00'))
    open_iso, close_iso = day_scan_bounds(node, ymd, window)
    for sc in storage.qr_scans_in_window(node['id'], *today_utc):
        why = refusal_words(node, sc, ymd)
        when = 'before its window' if sc['scanned_at'] < open_iso else (
            'after its window' if sc['scanned_at'] > close_iso else None)
        local = datetime.fromtimestamp(datetime.fromisoformat(
            sc['scanned_at'].replace('Z', '+00:00')).timestamp())
        seen.append('%s: %s' % (local.strftime('%Y-%m-%d %H:%M'),
                                ' '.join(x for x in ('A scan ' + when + '.' if when else 'A scan.', why) if x)))
    if hours:
        seen.append('%d minutes reported, %d asked for' % (hours[1], hours[0]))
    return {'rule': rule + ('.' if hours or not is_all_day(node) else ', any time that day.'),
            'window': _window_words(node, ymd, window), 'seen': seen}


def charge_tick(now=None, lines=None, sender=None):
    ''
    now = now or datetime.now()
    settings = charge_settings(now)
    gate_charges.tick(settings, lambda s, cents, note: beeminder_charge(s, cents, note, sender),
                      now, [] if lines is None else lines, _photo_waiting)


def _photo_waiting(c):
    return c['kind'] == 'photo' and any(
        p['kind'] == 'proof' and not p['verdict'] and
        datetime.now() < datetime.fromisoformat(p['created_at']) + timedelta(minutes=PHOTO_JUDGE_GRACE_MIN)
        for p in storage.plan_gate_proofs(c['gate_id']))


PHOTO_JUDGE_GRACE_MIN = 12 * 60
PHOTO_JUDGE_STALE_S = 120


def _plan_dt(ymd, minute):
    return _local_dt(ymd, '00:00') + timedelta(minutes=minute)


def plan_commit(ymd, now=None, settings=None):
    ''
    now = now or datetime.now()
    if storage.own_copy() and not photo_judge_status(now)['online']:
        return
    settings = settings or charge_settings()
    price = gate_charges.offer(settings)
    stake = gate_charges.most(price) if settings['live'] else None
    rows = {(r['start_min'], r['end_min']): r for r in storage.plan_gates_on(ymd)}
    lines = day_plan.gate_lines(storage.get_day_plan(ymd)['body'])
    stamp = now.isoformat(timespec='seconds')
    for key, g in lines.items():
        if now < _plan_dt(ymd, key[0]):
            storage.plan_gate_put(ymd, key[0], key[1], g['title'], g['task'], stake, stamp, g['strict'],
                                 json.dumps(price))
    for key, r in rows.items():
        opens = _plan_dt(ymd, key[0])
        if now < opens:
            if key not in lines:
                storage.plan_gate_drop(r['id'])
        elif not r['sealed_at'] and r['charge_status'] is None and r['checked_at'] \
                and datetime.fromisoformat(r['checked_at']) >= opens - timedelta(minutes=COMMIT_LEAD_MIN):
            storage.plan_gate_seal(r['id'], stamp, r['staked_cents'] if settings['live'] else None)


def strict_gates_standing(now=None):
    now = now or datetime.now()
    today = now.date().isoformat()
    out = []
    for ymd, body in storage.day_plans_with_strict(today):
        out += [g['title'] for key, g in day_plan.gate_lines(body).items()
                if g['strict'] and now < _plan_dt(ymd, key[1])]
    out += [g['title'] for g in storage.plan_gates_between(_date_plus(today, -1), '9999-12-31')
            if g['strict'] and g['charge_status'] is None and g['title'] not in out]
    out += [t for t in gate_charges.strict_standing() if t not in out]
    out += [t for t in _strict_scans_open(now) if t not in out]
    return out


def _strict_scans_open(now):
    today = now.date().isoformat()
    labels = {n['id']: n['label'] for n in storage.qr_get_nodes()}
    return [labels[c['node_id']] for c in storage.qr_commitments_between(_date_plus(today, -1), today)
            if c['sealed_at'] and c['staked_cents'] and c['node_id'] in labels
            and json.loads(c['terms'] or '{}').get('strict')
            and not storage.qr_judgment_exists(c['node_id'], c['date'])]


def billing_lock_refusal(change, now=None):
    ''
    standing = strict_gates_standing(now)
    if not standing:
        return None
    s = charge_settings()
    num = lambda k: max(0, int(change[k]))
    changed = dict(s, **{gate_charges.PRICE_KEYS[k]: (change[k] if k == 'gate_punishment_mode' else num(k))
                         for k in gate_charges.PRICE_KEYS if k in change and k != 'gate_card_fee_cents'})
    was, now_ = gate_charges.offer(s), gate_charges.offer(changed)
    user = str(change.get('beeminder_user') or '').strip()
    off = (('armed' in change and not change['armed'])
           or gate_charges.most(now_) < gate_charges.most(was)
           or gate_charges.expected(now_) < gate_charges.expected(was)
           or (user and s['card'] and user != s['user'])
           or ('gate_weekly_cap_cents' in change and num('gate_weekly_cap_cents') < s['cap_cents'])
           or ('gate_card_fee_cents' in change and num('gate_card_fee_cents') > s['fee_cents'])
           or any(k in change and not str(change[k] or '').strip()
                  for k in ('beeminder_auth_token', 'beeminder_user')))
    if not off:
        return None
    return ('"%s" is a strict gate, so billing cannot be turned off, lowered or '
            'disconnected until it is settled' % standing[0])


def plan_lock_refusal(ymd, body, now=None, old=None, free=()):
    ''
    now = now or datetime.now()
    now_min = int((now - _local_dt(ymd, '00:00')).total_seconds() // 60)
    old = storage.get_day_plan(ymd)['body'] if old is None else old
    title = day_plan.locked_change(old, body, now_min, free)
    if title is None:
        return None
    return ('"%s" is a gate whose window has opened, so it can no longer be added, '
            'changed or removed' % title)


def plan_gate_state(g, proofs, now=None):
    ''
    now = now or datetime.now()
    opens, closes = _plan_dt(g['date'], g['start_min']), _plan_dt(g['date'], g['end_min'])
    grace = timedelta(minutes=PHOTO_JUDGE_GRACE_MIN)
    out = {'opens': opens, 'closes': closes, 'appeal_until': None, 'fail_key': None,
           'reason': None, 'final': None, 'can_prove': False, 'can_appeal': False, 'charge': None}

    def decided(p):
        return bool(p['verdict']) or now >= datetime.fromisoformat(p['created_at']) + grace

    waiting = [p for p in proofs if not decided(p)]
    status = g['charge_status']
    if status in gate_charges.OPEN:
        c = storage.gate_charge_for('photo', g['id'], g['date'])
        last = next((p for p in reversed(proofs) if p['verdict']), None)
        out.update(charge=c, reason=last['reason'] if last else g['failure_reason'])
        if waiting:
            return dict(out, state='judging')
        if status == 'disputed' or not c:
            return dict(out, state='review')
        until = datetime.fromisoformat(c['until'])
        return dict(out, state='failed', appeal_until=until, can_appeal=now < until)
    if status is not None:
        st = ('met' if status == 'ok' else 'off' if status == 'n/a' else
              'dropped' if status in storage.NEUTRAL_STATES else 'missed')
        return dict(out, state=st, reason=g['failure_reason'],
                    charge=storage.gate_charge_for('photo', g['id'], g['date']))
    if not g['sealed_at']:
        if now < opens:
            return dict(out, state='upcoming')
        return dict(out, state='off', final=(None, False) if now >= closes else None)

    passed = [p for p in proofs if p['verdict'] == 'pass']
    if passed:
        return dict(out, state='met', reason=passed[-1]['reason'], final=(None, True))
    done = [p for p in proofs if p not in waiting]
    last = done[-1] if done else None
    if last:
        out['reason'] = last['reason'] if last['verdict'] else 'unjudged'
    if now < opens:
        return dict(out, state='upcoming')
    if now < closes:
        out['fail_key'] = str(last['id']) if last and last['verdict'] else None
        return dict(out, state='judging' if waiting else ('failed' if last else 'open'),
                    can_prove=True)
    if waiting:
        return dict(out, state='judging')
    reason = 'absent' if not last else ('unjudged' if any(not p['verdict'] for p in done) else 'rejected')
    return dict(out, state='failed', reason=out['reason'] or 'absent', final=(reason, False))


def _plan_settle(g, now, today, lines):
    st = plan_gate_state(g, storage.plan_gate_proofs(g['id']), now)
    if not st['final']:
        return
    reason, met = st['final']
    if met:
        storage.plan_gate_reserve(g['id'], None, 'ok', None)
        return
    if not g['sealed_at']:
        storage.plan_gate_reserve(g['id'], None, 'n/a', None)
        return
    label = 'Plan: %s' % g['title']
    status = None
    if g['date'] < _date_plus(today, -1):
        status = 'stale' if storage.plan_gate_reserve(g['id'], reason, 'stale', None) else None
    elif reason == 'unjudged' or gate_charges.outage('app', st['opens'], st['closes'], now):
        status = 'unsure' if storage.plan_gate_reserve(g['id'], reason, 'unsure', None) else None
    elif storage.plan_gate_reserve(g['id'], reason, 'held', None):
        status = 'held'
        proofs = storage.plan_gate_proofs(g['id'])
        gate_charges.hold('photo', g['id'], g['date'], g['title'], g['strict'], reason,
                          {'rule': g['task'], 'window': '%s–%s' % (st['opens'].strftime('%H:%M'),
                                                                   st['closes'].strftime('%H:%M')),
                           'seen': ['%s: %d photo%s%s' % (p['created_at'][11:16], len(p['photos']),
                                                          '' if len(p['photos']) == 1 else 's',
                                                          '. Judge: ' + p['reason'] if p['reason'] else '')
                                    for p in proofs],
                           'photos': [n for p in proofs for n in p['photos']],
                           'comments': [p['comment'] for p in proofs if p['comment']]},
                          _staked(g['staked_cents'], g['sealed_at'], charge_settings(now)),
                          _price(g.get('price'), g['staked_cents']), now)
    if status is not None:
        lines.append('X   %s (%s): %s -> %s' % (label, g['date'], reason, status))


def plan_judge(now=None, settings=None, lines=None):
    ''
    now = now or datetime.now()
    today = now.date().isoformat()
    lines = [] if lines is None else lines
    for ymd in (_date_plus(today, -1), today, _date_plus(today, 1)):
        plan_commit(ymd, now, settings)
    for g in storage.plan_gates_open():
        if g['date'] >= _date_plus(today, -BACKFILL_MAX_DAYS):
            _plan_settle(g, now, today, lines)
    return lines


def claude_route(now=None):
    ''
    return photo_judge_status(now)['by']


PHOTO_DESKTOP_S = 150
_desktop_failed = {}
DESKTOP_RETRY_MIN = 15


def _waits_for_desktop(proof, now):
    ''
    return (not storage.own_copy() and claude_route(now) == 'desktop'
            and proof['id'] not in _desktop_failed
            and (now - datetime.fromisoformat(proof['created_at'])).total_seconds() < PHOTO_DESKTOP_S)


def _fresh(seen, now):
    return bool(seen) and (now - datetime.fromisoformat(seen)).total_seconds() < PHOTO_JUDGE_STALE_S


def photo_judge_status(now=None):
    ''
    now = now or datetime.now()
    st = storage.get_settings() or {}

    api, seen = st.get('photo_judge_api_seen_at') or None, st.get('photo_judge_seen_at') or None
    there = {'api': _fresh(api, now), 'desktop': _fresh(seen, now) and st.get('photo_judge_claude') == '1'}
    order = ('api', 'desktop') if storage.own_copy() else ('desktop', 'api')
    by = next((who for who in order if there[who]), None)
    return {'seen_at': api if by == 'api' else seen, 'online': bool(by), 'by': by}


def _plan_view(g, now):
    proofs = storage.plan_gate_proofs(g['id'])
    st = plan_gate_state(g, proofs, now)
    iso = lambda d: d.isoformat(timespec='seconds') if d else None
    return {'id': g['id'], 'date': g['date'], 'start_min': g['start_min'],
            'end_min': g['end_min'], 'title': g['title'], 'task': g['task'],
            'strict': bool(g.get('strict')), 'state': st['state'], 'reason': st['reason'], 'fail_key': st['fail_key'],
            'can_prove': st['can_prove'], 'can_appeal': st['can_appeal'],
            'charge': gate_charges.view(st['charge'], now) if st['charge'] else None,
            'opens': iso(st['opens']), 'closes': iso(st['closes']),
            'appeal_until': iso(st['appeal_until']),
            'committed': bool(g['sealed_at']), 'staked_cents': g['staked_cents'],
            'charge_status': g['charge_status'], 'amount_cents': g['amount_cents'],
            'price': gate_charges.price_words(_price(g.get('price'), g['staked_cents'])),
            'notified': g['notified'],
            'proofs': [{k: p[k] for k in ('id', 'kind', 'photos', 'comment', 'verdict',
                                         'reason', 'created_at', 'judged_at')} for p in proofs]}


def plan_gates_read(ymd, now=None):
    ''
    now = now or datetime.now()
    return [_plan_view(g, now) for g in storage.plan_gates_on(ymd)]


def plan_gates_view(ymd, now=None):
    ''
    now = now or datetime.now()
    plan_commit(ymd, now)
    return {'gates': plan_gates_read(ymd, now), 'judge': photo_judge_status(now),
            'held': [gate_charges.view(c, now) for c in storage.gate_charges_in(gate_charges.OPEN)
                     if c['staked']]}


PLAN_CLOSING_MIN = 10


def plan_gate_notice(v, now):
    ''
    if not v['committed'] or not v['can_prove'] or v['state'] not in ('open', 'failed'):
        return None
    closes = datetime.fromisoformat(v['closes'])
    lead = min(PLAN_CLOSING_MIN, (v['end_min'] - v['start_min']) / 2)
    stake = ' At stake: %s.' % v['price'] if v['staked_cents'] else ''
    if closes - now <= timedelta(minutes=lead):
        left = max(1, round((closes - now).total_seconds() / 60))
        return {'kind': 'closing', 'title': '%d min left: %s' % (left, v['title']),
                'body': 'Closes at %s and no photo has passed.%s' % (v['closes'][11:16], stake)}
    return {'kind': 'open', 'title': 'Gate open: ' + v['title'],
            'body': 'Send a photo by %s.%s' % (v['closes'][11:16], stake)}


def plan_gate_notices(channel, now=None):
    ''
    now = now or datetime.now()
    today = now.date().isoformat()
    out = []
    for ymd in (_date_plus(today, -1), today):
        plan_commit(ymd, now)
        for g in storage.plan_gates_on(ymd):
            n = plan_gate_notice(_plan_view(g, now), now)
            token = n and '%s:%s' % (channel, n['kind'])
            if n and token not in g['noticed'].split():
                out.append(dict(n, id=g['id'], token=token))
    return out


def photo_judge_queue(now=None):
    ''
    now = now or datetime.now()
    today = now.date().isoformat()
    grace = timedelta(minutes=PHOTO_JUDGE_GRACE_MIN)
    queue = []
    for ymd in (_date_plus(today, -1), today):
        plan_commit(ymd, now)
        for g in storage.plan_gates_on(ymd):
            v = _plan_view(g, now)
            for p in v['proofs']:
                if not p['verdict'] and now < datetime.fromisoformat(p['created_at']) + grace \
                        and v['state'] in ('judging', 'open', 'failed'):
                    queue.append({'proof': p, 'gate': v,
                                  'earlier': [q for q in v['proofs'] if q['id'] < p['id']]})
    return queue


def photo_judge_queue_api(now=None):
    ''
    now = now or datetime.now()
    return [i for i in photo_judge_queue(now) if not _waits_for_desktop(i['proof'], now)]


def photo_judge_poll(claude, now=None, failed=()):
    ''
    now = now or datetime.now()
    _desktop_failed.update({id: now for id in failed})
    storage.set_setting('photo_judge_seen_at', now.isoformat(timespec='seconds'))
    storage.set_setting('photo_judge_claude', '1' if claude else '0')
    today = now.date().isoformat()
    queue = photo_judge_queue(now)
    if _fresh((storage.get_settings() or {}).get('photo_judge_api_seen_at'), now):
        queue = [i for i in queue if _waits_for_desktop(i['proof'], now)]
    else:
        queue = [i for i in queue if i['proof']['id'] not in _desktop_failed
                 or now >= _desktop_failed[i['proof']['id']] + timedelta(minutes=DESKTOP_RETRY_MIN)]
    notify = []
    for ymd in (_date_plus(today, -1), today):
        for g in storage.plan_gates_on(ymd):
            v = _plan_view(g, now)
            if v['fail_key'] and v['state'] == 'failed' and v['fail_key'] != g['notified']:
                notify.append(v)
    return {'queue': queue, 'notify': notify, 
            'notices': plan_gate_notices('desktop', now) + gate_charges.notices('desktop', now)}


def photo_verdict_refusal(proof, now=None, verdict=None):
    ''
    now = now or datetime.now()
    if not proof:
        return 'No such proof'
    verdict = verdict or {}
    if verdict.get('pass') and not verdict.get('strict'):
        g = storage.plan_gate_get(proof['gate_id'])
        if g and g.get('strict'):
            return 'A strict gate is judged by the strict standard; update the photo judge'
    if proof['verdict']:
        return 'This proof was already judged'
    if now >= datetime.fromisoformat(proof['created_at']) + timedelta(minutes=PHOTO_JUDGE_GRACE_MIN):
        return 'Too late: a proof nobody judged in %d hours is let go' % (PHOTO_JUDGE_GRACE_MIN // 60)
    return None


def photo_verdict(id, verdict):
    ''
    refusal = photo_verdict_refusal(storage.plan_gate_proof_get(id), verdict=verdict)
    if refusal:
        return refusal
    if not storage.plan_gate_verdict(id, 'pass' if verdict['pass'] else 'fail',
                                     str(verdict.get('reason') or '')[:2000]):
        return 'This proof was already judged'
    proof = storage.plan_gate_proof_get(id)
    g = storage.plan_gate_get(proof['gate_id'])
    c = storage.gate_charge_for('photo', g['id'], g['date']) if g['charge_status'] in gate_charges.OPEN else None
    now = datetime.now()
    if c and verdict['pass']:
        storage.gate_charge_close(c['id'], 'ok', now.isoformat(timespec='seconds'), met=True)
    elif c:
        storage.gate_charge_extend(c['id'], (now + timedelta(hours=1)).isoformat(timespec='seconds'))
    return None


def photo_proof_kind(g, now=None, tried_at=None):
    ''
    now = now or datetime.now()
    if not g:
        return None, 'No such gate'
    plan_commit(g['date'], now)
    g = storage.plan_gate_get(g['id'])
    proofs = storage.plan_gate_proofs(g['id'])
    st = plan_gate_state(g, proofs, now)
    if st['can_prove']:
        return 'proof', None
    if tried_at and st['opens'] <= tried_at <= st['closes'] and st['state'] in ('failed', 'judging') \
            and g['charge_status'] in (None, 'held') \
            and not any(datetime.fromisoformat(p['created_at']) > st['closes'] for p in proofs):
        if st['charge']:
            storage.gate_charge_extend(st['charge']['id'], (now + timedelta(hours=1)).isoformat(timespec='seconds'))
        return 'proof', None
    if st['can_appeal']:
        return 'dispute', None
    if st['state'] == 'met':
        return None, 'This gate is already met'
    if st['state'] == 'judging':
        return None, 'Claude is still judging what was sent'
    if st['state'] == 'review':
        return None, 'You already disputed this one, and the second judge has it'
    if st['state'] == 'upcoming':
        return None, 'Its window has not opened yet'
    if st['state'] == 'off':
        return None, 'This gate was never committed, so it costs nothing and takes no proof'
    if st['state'] == 'failed':
        return None, 'Its window has closed. It can be disputed as soon as the miss is recorded, in a few minutes'
    return None, 'This gate is settled'


if __name__ == '__main__':
    _data_dir = os.environ.get('PT_DATA_DIR')
    if _data_dir and os.path.isdir(_data_dir):
        os.chdir(_data_dir)
    storage.apply_timezone()
    storage.ensure_gate_charges()
    found = judge(verbose=True)
    storage.set_setting('gate_judge_last_run', datetime.now().isoformat(timespec='seconds'))
    print('qr-judge: %d failure(s) recorded %s' % (len(found), datetime.now().isoformat()))
    sys.exit(0)
