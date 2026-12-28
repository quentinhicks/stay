import time
from datetime import datetime, timedelta

from flask import jsonify

import aggregator
import gate_charges
import qr_judge
import storage
from web import app, _app_url, config
from routes.coach import _check_ins_phone


PLAN_NOTICE_S = 30


def _send_plan_notices():
    for n in qr_judge.plan_gate_notices('phone'):
        if _push(n['title'], n['body']):
            storage.plan_gate_noticed(n['id'], n['token'])
    for n in gate_charges.notices('phone'):
        if _push(n['title'], n['body']):
            gate_charges.noticed(n['token'])


CHECK_IN_PHONE_S = 90


def _send_check_ins():
    for c in storage.check_ins_for_phone(CHECK_IN_PHONE_S):
        if _push('You asked for a check-in', c['text']):
            storage.check_in_told(c['id'])


BLOCK_LATE_MIN = 2
BLOCK_NIGHT = 6 * 60
_block_seen = None


def _plan_in_force(now):
    today, m = now.date(), now.hour * 60 + now.minute
    days = [(today, m)]
    if m < BLOCK_NIGHT:
        days.insert(0, (today - timedelta(days=1), m + 1440))
    for day, minute in days:
        ymd = day.isoformat()
        segs = [s for s in storage.block_segments_for(ymd) if s.get('plan_date') == ymd]
        if any(s['end'] > minute for s in segs):
            break
    return ymd, minute, segs


def _block_start(now, since):
    ymd, minute, segs = _plan_in_force(now)
    after = minute - max(1, round((now - since).total_seconds() / 60))
    hit = None

    def walk(blocks, parent):
        nonlocal hit
        for b in blocks or ():
            if after < b['start'] <= minute < b['end'] and minute - b['start'] <= BLOCK_LATE_MIN:
                hit = (b, parent)
            walk(b.get('kids'), b)
    walk(segs, None)
    if not hit:
        return None
    b, parent = hit
    if any(v['start_min'] == b['start'] and v['end_min'] == b['end'] and v['committed'] and v['can_prove']
           for v in qr_judge.plan_gates_view(ymd, now)['gates']):
        return None
    cat = b.get('category') or ''
    if cat == b['label'] or (parent and parent.get('category') == cat):
        cat = ''
    clock = lambda t: '%02d:%02d' % (t // 60 % 24, t % 60)
    task = next((t['text'] for t in b.get('tasks') or () if t.get('text') and not t.get('struck')), '')
    return {'title': (cat + ': ' if cat else '') + b['label'],
            'body': '%s–%s' % (clock(b['start']), clock(b['end'])) + ('\n' + task if task else ''),
            'ttl': (b['end'] - minute) * 60}


def _send_block_start(now=None):
    global _block_seen
    now = (now or datetime.now()).replace(second=0, microsecond=0)
    since, on = _block_seen or now - timedelta(minutes=1), storage.get_settings().get('block_notice') != '0'
    if now == since:
        return
    if on and _check_ins_phone():
        n = _block_start(now, since)
        if n:
            url = _app_url()
            _push(n['title'], n['body'], click=url and url + '/replan?open', ttl=n['ttl'])
    _block_seen = now


def _block_start_loop():
    while True:
        try:
            _send_block_start()
        except Exception as e:
            print(f'block notice failed: {e}')
        time.sleep(5)


def _plan_notice_loop():
    while True:
        try:
            gate_charges.beat('app')
            _send_plan_notices()
        except Exception as e:
            print(f'plan gate notice failed: {e}')
        try:
            _send_check_ins()
        except Exception as e:
            print(f'check-in notice failed: {e}')
        time.sleep(PLAN_NOTICE_S)


PUSH_HOLD_S = 3600
_push_held = None


def _push(title, message, test=False, **more):
    global _push_held
    if not test and not (config.get('notify_live') or '').strip():
        return False
    using = tuple(config.get(k) or '' for k in ('notify_kind', 'notify_url', 'notify_token', 'notify_user'))
    if not test and _push_held and _push_held[0] == using and time.monotonic() < _push_held[1]:
        raise aggregator.NotifyRefused(_push_held[2])
    error = ''
    try:
        aggregator.notify(using[0], using[1], message, title=title, token=using[2], user=using[3], **more)
        _push_held = None
    except Exception as e:
        error = str(e)[:300] or type(e).__name__
        if isinstance(e, aggregator.NotifyRefused):
            _push_held = (using, time.monotonic() + PUSH_HOLD_S, error)
        raise
    finally:
        if (storage.get_settings().get('notify_error') or '') != error:
            storage.set_setting('notify_error', error)
    return True


@app.route('/api/notify/test', methods=['POST'])
def post_notify_test():
    try:
        _push('It works', 'Notifications from your app reach this phone.', test=True)
    except Exception as e:
        return jsonify({'ok': False, 'error': str(e) or type(e).__name__})
    return jsonify({'ok': True, 'error': ''})
