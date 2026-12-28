import json
from datetime import date as date_cls, datetime, timedelta

from flask import jsonify, request

import gate_charges
import money_lesson
import qr_judge
import storage
from web import app, _is_assistant_write, _update_config


@app.route('/api/gates/billing')
def get_gates_billing():
    storage.qr_ensure_charge_columns()
    s = qr_judge.charge_settings()
    today = date_cls.today()
    week_from = (today - timedelta(days=6)).isoformat()
    labels = {n['id']: n['label'] for n in storage.qr_get_nodes()}
    return jsonify({
        'live': s['live'],
        'armed_at': s['armed_at'],
        'cap_cents': s['cap_cents'],
        'cap_pending': s['cap_pending'],
        'default_cents': s['default_cents'],
        'fee_cents': s['fee_cents'],
        **{k: s[k] for k in ('mode', 'increment_cents', 'low_cents', 'high_cents', 'high_odds')},
        'price': gate_charges.price_words(gate_charges.offer(s)),
        'expected_cents': gate_charges.expected(gate_charges.offer(s)),
        'price_error': gate_charges.price_refusal(s),
        'card': s['card'],
        'streak': s['streak'],
        'stake_cents': qr_judge.stake_cents(s),
        'spent_cents': storage.gate_spent_cents(gate_charges.spent_since(datetime.now())),
        'judge_last_run': (storage.get_settings() or {}).get('gate_judge_last_run'),
        'token': qr_judge.verify_token() if request.args.get('verify') else None,
        'has_token': bool(s['token']),
        'user': s['user'],
        'has_user': bool(s['user']),
        'recent': storage.qr_charge_rows_between(week_from, today.isoformat()),
        'commitments': [dict(c, sealed=bool(c['sealed_at']), price=_price_said(c), terms=None,
                             label=labels.get(c['node_id'], f'gate {c["node_id"]}'))
                        for c in storage.qr_commitments_between(
                            today.isoformat(), (today + timedelta(days=1)).isoformat())]
        + _plan_commitments(today),
        'photo_judge': qr_judge.photo_judge_status(),
    })


def _price_said(row):
    return gate_charges.price_words(json.loads(row['price'])) if row.get('price') else None


def _plan_commitments(today):
    clock = lambda m: '%02d:%02d' % divmod(m % 1440, 60)
    return [{'date': g['date'], 'label': 'Photo · ' + g['title'],
             'window_start': clock(g['start_min']), 'window_end': clock(g['end_min']),
             'offset_days': g['end_min'] // 1440, 'staked_cents': g['staked_cents'],
             'sealed': bool(g['sealed_at']), 'sealed_at': g['sealed_at'], 'price': _price_said(g)}
            for g in storage.plan_gates_between(today.isoformat(),
                                                (today + timedelta(days=1)).isoformat())
            if g['charge_status'] is None]


@app.route('/api/gates/lesson')
def get_gates_lesson():
    return jsonify(money_lesson.view(qr_judge.charge_settings()))


@app.route('/api/gates/lesson', methods=['POST'])
def post_gates_lesson():
    return jsonify(money_lesson.answer(qr_judge.charge_settings(),
                                       (request.get_json() or {}).get('answers')))


@app.route('/api/gates/billing', methods=['PATCH'])
def patch_gates_billing():
    if _is_assistant_write():
        return jsonify({'error': 'Only the person changes what a gate costs'}), 403
    data = request.get_json() or {}
    now = datetime.now()
    change = {}
    try:
        for k in list(gate_charges.PRICE_KEYS) + ['gate_weekly_cap_cents']:
            if k in data:
                change[k] = (('variable' if data[k] == 'variable' else 'static')
                             if k == 'gate_punishment_mode' else max(0, int(data[k])))
    except (TypeError, ValueError):
        return jsonify({'error': 'Give each amount as a number'}), 400
    prices = {k: v for k, v in change.items() if k in gate_charges.PRICE_KEYS}
    cap = change.get('gate_weekly_cap_cents')
    if 'armed' in data or 'gate_charging_live' in data:
        change['armed'] = data.get('armed', data.get('gate_charging_live'))
    if str(data.get('beeminder_user') or '').strip():
        change['beeminder_user'] = data['beeminder_user']
    refusal = qr_judge.billing_lock_refusal(change)
    if refusal:
        return jsonify({'error': refusal}), 409
    settings = qr_judge.charge_settings()
    after = dict(settings, **{gate_charges.PRICE_KEYS[k]: v for k, v in prices.items()})
    if cap is not None:
        after['cap_cents'] = cap
    if (prices or cap is not None) and gate_charges.price_refusal(after):
        return jsonify({'error': gate_charges.price_refusal(after)}), 400
    user = str(data.get('beeminder_user') or '').strip() or settings['user']
    card = None
    if 'card' in data:
        card, why = gate_charges.card_from(data['card'], user, now)
        if why:
            return jsonify({'error': why}), 400
    if change.get('armed') and not settings['armed_at']:
        if money_lesson.refusal(after):
            return jsonify({'error': money_lesson.refusal(after), 'lesson': True}), 409
        if not (user and (str(data.get('beeminder_auth_token') or '').strip() or settings['token'])):
            return jsonify({'error': 'Save the Beeminder user and token before charging can be switched on'}), 409
        if not (card or gate_charges.card(storage.get_settings(), user)):
            return jsonify({'error': 'Say which card Beeminder charges, and confirm the limit you set on it, '
                                     'before charging can be switched on', 'card': True}), 409
        if gate_charges.price_refusal(after):
            return jsonify({'error': gate_charges.price_refusal(after)}), 409
    cap_was = None
    if cap is not None:
        cap_was, ask = gate_charges.cap_change(cap, data.get('confirm') is True, now)
        if ask:
            return jsonify({'error': ask, 'confirm': ask}), 409
    if 'gate_charge_cents' in prices and 'gate_increment_cents' not in prices:
        if str((storage.get_settings() or {}).get('gate_increment_cents') or '') == '':
            prices['gate_increment_cents'] = prices['gate_charge_cents']
    for key, value in prices.items():
        storage.set_setting(key, str(value))
    if card:
        storage.set_setting('gate_card', json.dumps(card))
    key = 'armed' if 'armed' in data else ('gate_charging_live'
                                           if 'gate_charging_live' in data else None)
    if key:
        if data[key]:
            if not (storage.get_settings() or {}).get('gate_charging_armed_at'):
                storage.set_setting('gate_charging_armed_at', now.isoformat(timespec='seconds'))
        else:
            storage.set_setting('gate_charging_armed_at', '')
    creds = {k: str(data[k]).strip() for k in ('beeminder_auth_token', 'beeminder_user')
             if str(data.get(k) or '').strip()}
    if creds:
        _update_config(creds)
    return jsonify(qr_judge.charge_settings() | {'token': None, 'user': None, 'cap_change': cap_was})
