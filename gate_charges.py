import json
import secrets
from datetime import datetime, timedelta

import storage

HOLD_H = 12
REVIEW_H = 12
LATE_H = 24
CAP_DAYS = 7
BEEMINDER_MIN = 100
OPEN = ('held', 'disputed')


def _iso(at):
    return at.isoformat(timespec='seconds')


def _dt(text):
    return datetime.fromisoformat(text)


def dollars(cents):
    return '$%.2f' % (cents / 100)


PRICE_KEYS = {'gate_punishment_mode': 'mode', 'gate_charge_cents': 'default_cents',
              'gate_increment_cents': 'increment_cents', 'gate_low_cents': 'low_cents',
              'gate_high_cents': 'high_cents', 'gate_high_odds': 'high_odds',
              'gate_card_fee_cents': 'fee_cents'}


def terms(st):
    ''
    num = lambda k, unset: int(st[k]) if str(st.get(k) or '').strip() else unset
    amount = num('gate_charge_cents', 200)
    return {'mode': 'variable' if st.get('gate_punishment_mode') == 'variable' else 'static',
            'default_cents': amount,
            'increment_cents': num('gate_increment_cents', amount),
            'low_cents': num('gate_low_cents', 100), 'high_cents': num('gate_high_cents', 2100),
            'high_odds': num('gate_high_odds', 10), 'fee_cents': num('gate_card_fee_cents', 0)}


def offer(s):
    if s['mode'] == 'variable':
        return {'mode': 'variable', 'low': s['low_cents'], 'high': s['high_cents'], 'odds': s['high_odds']}
    return {'mode': 'static', 'amount': s['default_cents'], 'increment': s['increment_cents'],
            'streak': s['streak'], 'cents': s['default_cents'] + s['increment_cents'] * s['streak']}


def most(price):
    return price['high'] if price['mode'] == 'variable' else price['cents']


def expected(price):
    if price['mode'] == 'static':
        return price['cents']
    return round((price['low'] * (100 - price['odds']) + price['high'] * price['odds']) / 100)


def draw(price, roll=None):
    ''
    if price['mode'] == 'static':
        return price['cents'], price
    roll = secrets.randbelow(100) + 1 if roll is None else roll
    cents = price['high'] if roll <= price['odds'] else price['low']
    return cents, dict(price, roll=roll, cents=cents)


def price_words(price):
    if price['mode'] == 'variable':
        base = '%d in 100 chance of %s, else %s' % (price['odds'], dollars(price['high']), dollars(price['low']))
        return base + ('. Drew %d' % price['roll'] if 'roll' in price else '')
    if price.get('streak') and price.get('increment'):
        return '%s, plus %s for each of %d misses in a row before it' % (
            dollars(price['amount']), dollars(price['increment']), price['streak'])
    return dollars(price['cents']) + ' each time'


def price_refusal(s):
    ''
    floor = BEEMINDER_MIN + s['fee_cents']
    if s['mode'] == 'variable':
        if not 1 <= s['high_odds'] <= 99:
            return 'The chance of the high amount must be from 1 to 99 in 100'
        if s['high_cents'] <= s['low_cents']:
            return 'The high amount must be more than the low one'
    least, top = ((s['low_cents'], s['high_cents']) if s['mode'] == 'variable'
                  else (s['default_cents'], s['default_cents']))
    if least < floor:
        return ('The least a miss can cost is %s: Beeminder charges %s or more%s'
                % (dollars(floor), dollars(BEEMINDER_MIN),
                   ', and the card fee is %s' % dollars(s['fee_cents']) if s['fee_cents'] else ''))
    if top > s['cap_cents']:
        return ('%s is more than the weekly cap of %s, so it could never be charged'
                % (dollars(top), dollars(s['cap_cents'])))
    return None


CAP_WAIT_H = 24


def cap(st, now):
    ''
    cents = int(st.get('gate_weekly_cap_cents') or 2500)
    try:
        wait = json.loads(st.get('gate_cap_pending') or 'null')
    except ValueError:
        wait = None
    if wait and _dt(wait['apply_at']) <= now:
        return wait['cents'], None
    return cents, wait


def cap_change(want, confirmed, now=None):
    ''
    now = now or datetime.now()
    have, wait = cap(storage.get_settings() or {}, now)
    if want > have and not confirmed:
        return None, ('Raise the most you can be charged in %d days from %s to %s?'
                      % (CAP_DAYS, dollars(have), dollars(want)))
    if wait and want == wait['cents']:
        return 'same', None
    if want < have:
        storage.set_setting('gate_weekly_cap_cents', str(have))
        storage.set_setting('gate_cap_pending', json.dumps(
            {'cents': want, 'apply_at': _iso(now + timedelta(hours=CAP_WAIT_H))}))
        return 'pending', None
    storage.set_setting('gate_weekly_cap_cents', str(want))
    storage.set_setting('gate_cap_pending', None)
    return ('now' if want > have else 'same'), None


CARD_PERIODS = {'day': 'a day', 'month': 'a month', 'year': 'a year'}


def card(st, user):
    try:
        c = json.loads(st.get('gate_card') or 'null')
    except ValueError:
        c = None
    return c if c and c.get('user') == user else None


def card_from(data, user, now=None):
    ''
    data = data if isinstance(data, dict) else {}
    last4 = str(data.get('last4') or '').strip()
    if not user:
        return None, 'Save the Beeminder user first: the card is the one on that account'
    if not (len(last4) == 4 and last4.isascii() and last4.isdigit()):
        return None, "Give the card's last four digits"
    if data.get('period') not in CARD_PERIODS:
        return None, "Say whether the card's limit is a day, a month or a year"
    try:
        limit = int(data.get('limit_cents'))
    except (TypeError, ValueError):
        limit = 0
    if limit <= 0:
        return None, 'Give the spending limit you set on the card'
    if data.get('confirmed') is not True:
        return None, 'Confirm that the limit is set on the card itself'
    return {'last4': last4, 'limit_cents': limit, 'period': data['period'], 'user': user,
            'confirmed_at': _iso(now or datetime.now())}, None


def card_words(c):
    return 'card ending %s, limited to %s %s' % (c['last4'], dollars(c['limit_cents']), CARD_PERIODS[c['period']])


BEAT_GAP_S = 180
LAST_MIN = 30


def beat(service, now=None):
    now = now or datetime.now()
    key = 'beat_' + service
    seen = (storage.get_settings() or {}).get(key)
    if seen and (now - _dt(seen)).total_seconds() > BEAT_GAP_S:
        storage.service_gap_add(service, seen, _iso(now))
    storage.set_setting(key, _iso(now))


def outage(service, opens, closes, now):
    ''
    gaps = [(_dt(a), _dt(b)) for a, b in storage.service_gaps(service, _iso(opens), _iso(closes))]
    seen = (storage.get_settings() or {}).get('beat_' + service)
    if seen and (now - _dt(seen)).total_seconds() > BEAT_GAP_S:
        gaps.append((_dt(seen), now))
    last = max(opens, closes - timedelta(minutes=LAST_MIN))
    down = sum((max(timedelta(0), min(b, closes) - max(a, opens)) for a, b in gaps), timedelta(0))
    return any(a < closes and b > last for a, b in gaps) or down * 2 > closes - opens


def hold(kind, gate_id, date, label, strict, reason, evidence, staked, price, now):
    ''
    cents, price = draw(price)
    storage.gate_charge_open(kind, gate_id, date, label, strict, reason, evidence, staked, cents,
                             price, _iso(now), _iso(now + timedelta(hours=HOLD_H)))


def dispute(id, why, photos=(), now=None):
    ''
    now = now or datetime.now()
    why = ' '.join(str(why or '').split())[:1000]
    c = storage.gate_charge_get(id)
    if not c:
        return None, 'No such charge'
    if c['state'] == 'disputed':
        return None, 'You already disputed this one, and the second judge has it'
    if c['state'] != 'held' or now >= _dt(c['until']):
        return None, 'This one is settled, so it can no longer be disputed'
    if not why:
        return None, 'Say in a sentence why it is wrong'
    until = _iso(now + timedelta(hours=REVIEW_H)) if c['strict'] else None
    if not storage.gate_charge_dispute(id, why, list(photos), _iso(now), until):
        return None, 'This one is settled, so it can no longer be disputed'
    return ('disputed' if c['strict'] else 'excused'), None


def to_review(now=None):
    now = now or datetime.now()
    return [c for c in storage.gate_charges_in(('disputed',)) if not c['review'] and now < _dt(c['until'])]


def review(id, answer, by, now=None):
    ''
    now = now or datetime.now()
    verdict, reason = answer.get('verdict'), ' '.join(str(answer.get('reason') or '').split())[:2000]
    if verdict not in ('missed', 'met') or not reason:
        verdict = 'unsure'
    if storage.gate_charge_review(id, verdict, reason, by, _iso(now)) and verdict != 'missed':
        storage.gate_charge_close(id, 'excused' if verdict == 'met' else 'unsure', _iso(now))


def tick(settings, send, now, lines, waiting=lambda c: False):
    ''
    for c in storage.gate_charges_in(OPEN):
        until = _dt(c['until'])
        if c['state'] == 'disputed':
            if c['review'] != 'missed':
                if now >= until:
                    storage.gate_charge_close(c['id'], 'unsure', _iso(now))
                continue
            until = _dt(c['reviewed_at'])
        elif now < until or waiting(c):
            continue
        if now > until + timedelta(hours=LATE_H):
            storage.gate_charge_close(c['id'], 'stale', _iso(now))
            continue
        state = _send(c, settings, send, now)
        if state:
            lines.append('X   %s (%s): %s -> %s' % (c['label'], c['date'], c['reason'], state))
    for c in storage.gate_charges_in(('charging',)):
        if now > _dt(c['sent_at']) + timedelta(minutes=30):
            storage.gate_charge_sent(c['id'], 'unknown', None, _iso(now))


def _send(c, s, send, now):
    if not (c['staked'] and s['live'] and s['armed_at'] <= c['opened_at']):
        return storage.gate_charge_close(c['id'], 'would_fire', _iso(now)) and 'would_fire'
    billed = c['amount_cents'] - s['fee_cents']
    if billed < BEEMINDER_MIN:
        return storage.gate_charge_close(c['id'], 'too_small', _iso(now)) and 'too_small'
    state = storage.gate_charge_claim(c['id'], s['cap_cents'], billed, _iso(now), spent_since(now))
    if state != 'charging':
        return state
    state, charge_id = send(s, billed, '%s: %s on %s (receipt %d)' % (c['label'], c['reason'], c['date'], c['id']))
    storage.gate_charge_sent(c['id'], state, charge_id, _iso(now))
    return state


def spent_since(now):
    return _iso(now - timedelta(days=CAP_DAYS))


def strict_standing():
    ''
    return [c['label'] for c in storage.gate_charges_in(OPEN) if c['strict'] and c['staked']]


REASONS = {'absent': {'gate': 'No scan that counts was recorded in its window.',
                      'photo': 'No photos were sent in its window.'},
           'rejected': 'The photos were judged not to show it done.',
           'hours_short': 'The hours reported were less than the day asked for.'}


def reason_words(c):
    r = REASONS.get(c['reason'], c['reason'].replace('_', ' '))
    return r[c['kind']] if isinstance(r, dict) else r


def view(c, now=None):
    ''
    now = now or datetime.now()
    out = {k: c[k] for k in ('id', 'kind', 'gate_id', 'date', 'label', 'reason', 'state', 'evidence',
                             'amount_cents', 'opened_at', 'until', 'dispute', 'dispute_photos',
                             'disputed_at', 'review', 'review_reason', 'review_by', 'reviewed_at',
                             'billed_cents', 'sent_at', 'charge_id')}
    return dict(out, strict=bool(c['strict']), staked=bool(c['staked']), why=reason_words(c),
                how=price_words(c['price']),
                can_dispute=c['state'] == 'held' and now < _dt(c['until']))


COUNT_DAYS = 30


def read(now=None, days=60):
    now = now or datetime.now()
    rows = [view(c, now) for c in storage.gate_charges_since(_iso(now - timedelta(days=days)))]
    recent = [r for r in rows if r['opened_at'] >= _iso(now - timedelta(days=COUNT_DAYS))]
    said = [r for r in recent if r['dispute']]
    return {'charges': rows,
            'disputes': {'days': COUNT_DAYS, 'missed': len(recent), 'disputed': len(said),
                         'dropped': sum(r['state'] in ('excused', 'unsure') for r in said)}}


def notice(c):
    ''
    cost = dollars(c['amount_cents'])
    if c['state'] == 'held':
        if not c['staked']:
            return ('held', 'Gate not met: ' + c['label'], reason_words(c) + ' Nothing is at stake.') \
                if c['kind'] == 'photo' else None
        return ('held', 'Gate not met: ' + c['label'],
                '%s %s will be charged at %s unless you dispute it.' % (reason_words(c), cost, c['until'][11:16]))
    if not c['staked']:
        return None
    if c['state'] == 'succeeded':
        return ('sent', 'Charged %s: %s' % (cost, c['label']),
                (c['review_reason'] or reason_words(c)) + ' The receipt is on the Gates page.')
    if c['state'] == 'unknown':
        return ('sent', 'Maybe charged %s: %s' % (cost, c['label']),
                'Beeminder did not answer. It will not be tried again; check your Beeminder account.')
    if c['review'] and c['state'] in ('excused', 'unsure'):
        return ('dropped', 'Not charged: ' + c['label'], c['review_reason'] or 'The second judge was not sure.')
    return None


def notices(channel, now=None):
    ''
    now = now or datetime.now()
    out = []
    for c in storage.gate_charges_since(_iso(now - timedelta(days=3))):
        n = notice(c)
        token = n and '%s:%s' % (channel, n[0])
        if n and token not in c['noticed'].split():
            out.append({'id': c['id'], 'kind': 'charge', 'token': 'charge:%d:%s' % (c['id'], token),
                        'title': n[1], 'body': n[2]})
    return out


def noticed(token):
    ''
    _charge, id, rest = token.split(':', 2)
    storage.gate_charge_noticed(int(id), rest)
