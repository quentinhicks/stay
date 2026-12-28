import gate_charges
import storage

PASSED = 'money_lesson_passed'


def _dollars(cents):
    return '$%.2f' % (cents / 100)


def _terms(s):
    fields = ('default_cents', 'increment_cents') if s['mode'] == 'static' else ('low_cents', 'high_cents', 'high_odds')
    return '/'.join(str(v) for v in [s['mode'], s['cap_cents'], s['fee_cents']] + [s[k] for k in fields])


def needed(s):
    return storage.own_copy() and (storage.get_settings() or {}).get(PASSED) != _terms(s)


def lesson(s):
    ''
    stake, step, cap = s['default_cents'], s['increment_cents'], s['cap_cents']
    low, high, odds = s['low_cents'], s['high_cents'], s['high_odds']
    variable = s['mode'] == 'variable'
    run, spent, rows = 0, 0, []
    for day in ('Mon', 'Tue', 'Wed', 'Thu', 'Fri'):
        met = day == 'Thu'
        price = (high if day == 'Tue' else low) if variable else stake + step * run
        billed = 0 if met else (price if spent + price <= cap else 0)
        spent += billed
        rows.append({'day': day, 'at_stake': '%s or %s' % (_dollars(low), _dollars(high)) if variable
                     else _dollars(price), 'outcome': 'met' if met else 'missed', 'costs': _dollars(billed)})
        run = 0 if met else run + 1
    if variable:
        price_read = {'title': 'The price is drawn',
                      'text': 'Each miss costs %s, or %s with a chance of %d in 100. Which one is drawn when '
                              'the miss is recorded, and its receipt shows the draw. Over many misses that '
                              'averages %s each, less if the weekly limit stops some.'
                              % (_dollars(low), _dollars(high), odds,
                                 _dollars(gate_charges.expected(gate_charges.offer(s))))}
        price_q = {'q': 'You miss one gate. What can it cost?',
                   'options': ['Always %s' % _dollars(low), '%s or %s' % (_dollars(low), _dollars(high)),
                               'Always %s' % _dollars(gate_charges.expected(gate_charges.offer(s)))], 'right': 1,
                   'why': 'The amount is drawn: %d times in 100 it is the high one.' % odds}
    elif step:
        price_read = {'title': 'Misses in a row cost more',
                      'text': 'The first miss costs %s. The next costs %s, then %s. Meeting any one gate puts '
                              'the price back to %s. The next gate to open costs %s.'
                              % tuple(_dollars(stake + step * n) for n in (0, 1, 2, 0, s['streak']))}
        price_q = {'q': 'You miss a gate on Monday and another on Tuesday, and meet none. What does Tuesday cost?',
                   'options': [_dollars(stake), _dollars(stake + step), _dollars(stake + step * 2)], 'right': 1,
                   'why': 'One miss came before it, so it costs %s more than the first.' % _dollars(step)}
    else:
        price_read = {'title': 'Every miss costs the same', 'text': 'Each miss costs %s.' % _dollars(stake)}
        price_q = {'q': 'You miss a gate on Monday and another on Tuesday, and meet none. What does Tuesday cost?',
                   'options': ['Nothing', _dollars(stake), _dollars(stake * 2)], 'right': 1,
                   'why': 'Every miss costs the same.'}
    hold = gate_charges.HOLD_H
    read = [
        {'title': 'A miss bills your card',
         'text': 'With charging on, each gate you miss costs money. Beeminder bills the card on your '
                 'account there. Once it is charged the money is spent: nothing in the app gives it back.'},
        {'title': 'Every charge waits %d hours first' % hold,
         'text': 'You are told about the miss, and can dispute it until then with a sentence and, if you '
                 'like, a photo. For a normal gate your word is final and nothing is charged. For a strict '
                 'gate (!!) a second, stronger AI judge decides: it must say why the gate was clearly '
                 'missed. If it is not sure, nothing is charged. It can still be wrong.'},
        {'title': 'If the app fails, you pay nothing',
         'text': 'A photo nobody could judge, or a window the server was down for, is not a miss.'},
        price_read,
        {'title': 'There is a weekly limit',
         'text': 'At most %s is billed in any 7 days. A charge that would go over is skipped whole.'
                 % _dollars(cap)},
        {'title': 'Making a gate easier waits a day',
         'text': 'A later deadline, a wider area, pausing or deleting a gate takes effect 24 hours '
                 'later. Inside the last 24 hours a day can only be made harder. Making it harder is '
                 'immediate.'},
        {'title': 'You can switch charging off at any time',
         'text': 'Off is one tap, here. Whatever is still waiting is then not billed either. The one '
                 'exception is a strict gate (!!): while one is open or its miss is waiting, charging '
                 'stays on.'},
    ]
    questions = [
        price_q,
        {'q': 'You did a normal gate, but it was recorded as missed. What do you do?',
         'options': ['Nothing can be done', 'Dispute it within %d hours' % hold, 'Ask Beeminder for the money back'],
         'right': 1,
         'why': 'Nothing is charged for %d hours, and for a normal gate a dispute ends it.' % hold},
        {'q': 'You no longer want any gate to cost money. What stops it now?',
         'options': ['Deleting the gates', 'Switching charging off', 'Closing the app'], 'right': 1,
         'why': 'Off works at once. Deleting a gate takes 24 hours, and gates are judged on the '
                'server whether or not the app is open.'},
    ]
    return read, rows, questions


def view(s):
    read, rows, questions = lesson(s)
    return {'needed': needed(s), 'read': read, 'example': rows,
            'questions': [{'q': q['q'], 'options': q['options']} for q in questions]}


def answer(s, answers):
    ''
    _read, _rows, questions = lesson(s)
    given = list(answers or [])[:len(questions)]
    given += [None] * (len(questions) - len(given))
    marks = [{'ok': a == q['right'], 'why': q['why']} for a, q in zip(given, questions)]
    passed = all(m['ok'] for m in marks)
    if passed:
        storage.set_setting(PASSED, _terms(s))
    return {'passed': passed, 'marks': marks}


def refusal(s):
    if needed(s):
        return 'Read what a missed gate costs, and answer the questions, before charging can be switched on'
    return None
