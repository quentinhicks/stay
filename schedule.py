''

from datetime import date as date_cls, datetime, time as time_cls, timedelta
from calendar import monthrange
import re

import recurrence

KINDS = ('rule', 'schedule', 'derived')

_DAYS = ('mo', 'tu', 'we', 'th', 'fr', 'sa', 'su')
_FREQ = {'daily': 'DAILY', 'weekly': 'WEEKLY', 'monthly': 'MONTHLY', 'yearly': 'YEARLY'}

MAX_EXPAND = 2000

_WALK_YEARS = 12


class Cycle(Exception):
    pass


_DUR_RE = re.compile(
    r'^(?P<sign>-)?P(?:(?P<d>\d+)D)?(?:T(?:(?P<h>\d+)H)?(?:(?P<m>\d+)M)?(?:(?P<s>\d+)S)?)?$')


def parse_duration(text):
    ''
    if not text:
        return None
    m = _DUR_RE.match(text.strip())
    if not m:
        return None
    parts = {k: int(v) for k, v in m.groupdict().items() if k != 'sign' and v}
    delta = timedelta(days=parts.get('d', 0), hours=parts.get('h', 0),
                      minutes=parts.get('m', 0), seconds=parts.get('s', 0))
    return -delta if m.group('sign') else delta


def format_duration(delta):
    ''
    if delta is None:
        return None
    sign = '-' if delta.total_seconds() < 0 else ''
    total = int(abs(delta).total_seconds())
    days, rest = divmod(total, 86400)
    hours, rest = divmod(rest, 3600)
    minutes, seconds = divmod(rest, 60)
    out = f'{sign}P'
    if days:
        out += f'{days}D'
    out += 'T'
    if hours:
        out += f'{hours}H'
    if minutes:
        out += f'{minutes}M'
    if seconds or (not hours and not minutes):
        out += f'{seconds}S'
    return out


def human_duration(delta):
    ''
    if delta is None:
        return 'no duration'
    total = int(delta.total_seconds())
    days, rest = divmod(total, 86400)
    hours, rest = divmod(rest, 3600)
    minutes = rest // 60
    if days and not hours and not minutes:
        return f'{days} day' + ('' if days == 1 else 's')
    bits = []
    if days:
        bits.append(f'{days}d')
    if hours:
        bits.append(f'{hours} hr')
    if minutes:
        bits.append(f'{minutes}' if hours else f'{minutes} min')
    return ' '.join(bits) or '0 min'


def rrule_string(rule):
    if not rule:
        return ''
    freq = _FREQ.get(str(rule.get('frequency', '')).lower())
    if not freq:
        return ''
    parts = [f'FREQ={freq}']
    interval = int(rule.get('interval') or 1)
    if interval > 1:
        parts.append(f'INTERVAL={interval}')
    by_day = rule.get('byDay') or []
    if by_day:
        toks = []
        for d in by_day:
            day = str(d.get('day', '')).lower()
            if day not in _DAYS:
                continue
            nth = d.get('nthOfPeriod')
            toks.append(f'{nth}{day.upper()}' if nth else day.upper())
        if toks:
            parts.append('BYDAY=' + ','.join(toks))
    if rule.get('byMonthDay'):
        parts.append('BYMONTHDAY=' + ','.join(str(int(x)) for x in rule['byMonthDay']))
    if rule.get('byMonth'):
        parts.append('BYMONTH=' + ','.join(str(int(x)) for x in rule['byMonth']))
    if interval > 1 and rule.get('firstDayOfWeek'):
        wkst = str(rule['firstDayOfWeek']).lower()
        if wkst in _DAYS:
            parts.append('WKST=' + wkst.upper())
    return ';'.join(parts)


def rules_from_rrule(text):
    ''
    parsed = recurrence.parse(text or '')
    if not parsed.get('FREQ'):
        return [{'@type': 'RecurrenceRule', 'frequency': 'daily'}]
    inverse = {v: k for k, v in _FREQ.items()}
    rule = {'@type': 'RecurrenceRule', 'frequency': inverse.get(parsed['FREQ'], 'weekly')}
    if parsed.get('INTERVAL', 1) > 1:
        rule['interval'] = parsed['INTERVAL']
    if parsed.get('BYDAY'):
        rule['byDay'] = [
            dict({'@type': 'NDay', 'day': _DAYS[weekday]},
                 **({'nthOfPeriod': ordinal} if ordinal else {}))
            for ordinal, weekday in parsed['BYDAY']]
    if parsed.get('BYMONTHDAY'):
        rule['byMonthDay'] = parsed['BYMONTHDAY']
    if parsed.get('BYMONTH'):
        rule['byMonth'] = parsed['BYMONTH']
    if parsed.get('WKST'):
        wkst = parsed['WKST'].lower()
        if wkst in _DAYS:
            rule['firstDayOfWeek'] = wkst
    return [rule]


def _first_rule(src):
    rules = src.get('recurrenceRules') or []
    return rules[0] if rules else None


def _rule_days(src, start, end):
    ''
    rule = _first_rule(src)
    if not rule:
        return []
    dtstart = _start_dt(src).date()
    if str(rule.get('skip', '')).lower() == 'backward' and rule.get('byMonthDay'):
        return _clamped_month_days(rule, dtstart, start, end)
    text = rrule_string(rule)
    if not text:
        return []
    return recurrence.between(text, dtstart, start, end)


def _clamped_month_days(rule, dtstart, start, end):
    ''
    interval = max(1, int(rule.get('interval') or 1))
    wanted = sorted({int(d) for d in rule['byMonthDay'] if int(d) > 0})
    out = []
    months = (end.year - dtstart.year) * 12 + (end.month - dtstart.month)
    for n in range(0, months + 1, interval):
        y, m = divmod(dtstart.month - 1 + n, 12)
        y += dtstart.year
        m += 1
        last = monthrange(y, m)[1]
        for d in wanted:
            day = date_cls(y, m, min(d, last))
            if day >= dtstart and start <= day <= end:
                out.append(day)
    return sorted(set(out))


def _start_dt(src):
    raw = src.get('start')
    if not raw:
        return datetime.combine(date_cls.today(), time_cls(0, 0))
    try:
        return datetime.fromisoformat(raw)
    except ValueError:
        return datetime.combine(date_cls.fromisoformat(raw[:10]), time_cls(0, 0))


def _as_date(d):
    if isinstance(d, datetime):
        return d.date()
    if isinstance(d, str):
        return date_cls.fromisoformat(d[:10])
    return d


def occurrences(src, resolve, start, end, _seen=None):
    ''
    if not src:
        return []
    start = _as_date(start)
    end = _as_date(end)
    seen = set(_seen or ())
    uid = src.get('uid')
    if uid:
        if uid in seen:
            raise Cycle(uid)
        seen.add(uid)

    kind = src.get('sf:kind') or src.get('kind') or 'rule'
    if kind == 'schedule':
        ivals = []
        for entry in src.get('entries') or []:
            member = resolve(entry)
            if member:
                ivals += occurrences(member, resolve, start, end, seen)
    elif kind == 'derived':
        ivals = _derived(src, resolve, start, end, seen)
    else:
        ivals = _rule_occurrences(src, resolve, start, end)

    ivals = _apply_ends(src, resolve, ivals, seen - ({uid} if uid else set()))
    return sorted(ivals)


def _rule_occurrences(src, resolve, start, end):
    base = _start_dt(src)
    dur = parse_duration(src.get('duration'))
    overrides = src.get('recurrenceOverrides') or {}
    out = []
    for day in _rule_days(src, start, end):
        s = datetime.combine(day, base.time())
        ov = overrides.get(s.isoformat())
        if ov is None:
            ov = overrides.get(s.isoformat(timespec='seconds'))
        this_dur = dur
        if ov:
            if ov.get('excluded'):
                continue
            if ov.get('start'):
                s = datetime.fromisoformat(ov['start'])
            if 'duration' in ov:
                this_dur = parse_duration(ov['duration'])
        out.append((s, s + this_dur if this_dur else s))
    return out


def _derived(src, resolve, start, end, seen):
    ''
    follows = src.get('sf:follows') or src.get('follows') or {}
    target = resolve(follows.get('source'))
    if not target:
        return []
    offset = parse_duration(follows.get('offset')) or timedelta(0)
    pad = timedelta(days=abs(offset.days) + 2)
    base = occurrences(target, resolve, start - pad, end + pad, seen)

    only = follows.get('only') or {}
    only_days = {str(d).lower() for d in (only.get('byDay') or [])}

    extent = follows.get('extent') or 'until-source-start'
    relative_to = follows.get('relativeTo') or 'start'
    out = []
    for b_start, b_end in base:
        anchor = b_end if relative_to == 'end' else b_start
        s = anchor + offset
        if only_days and _DAYS[s.weekday()] not in only_days:
            continue
        if extent == 'until-source-start':
            e = b_start
        elif extent == 'until-source-end':
            e = b_end
        elif extent == 'same-as-source':
            e = s + (b_end - b_start)
        else:
            e = s + (parse_duration(extent) or timedelta(0))
        if e < s:
            e = s
        if start <= s.date() <= end or start <= e.date() <= end:
            out.append((s, e))
    return out


def _apply_ends(src, resolve, ivals, seen):
    ''
    ends = src.get('sf:ends') if 'sf:ends' in src else src.get('ends')
    if not ends:
        return ivals
    if ends.get('date'):
        last = _as_date(ends['date'])
        return [i for i in ivals if i[0].date() <= last]
    count = ends.get('count')
    if not count:
        return ivals
    cutoff = _nth_start(src, resolve, int(count), seen)
    if cutoff is None:
        return ivals
    return [i for i in ivals if i[0] <= cutoff]


def _nth_start(src, resolve, count, seen):
    ''
    if count < 1:
        return None
    origin = _origin_date(src, resolve, set(seen))
    if origin is None:
        return None
    span = timedelta(days=366)
    frm = origin
    found = []
    bare = dict(src)
    bare.pop('sf:ends', None)
    bare.pop('ends', None)
    for _ in range(_WALK_YEARS):
        found = occurrences(bare, resolve, origin, frm + span, set(seen))
        if len(found) >= count or len(found) >= MAX_EXPAND:
            break
        frm += span
    return found[count - 1][0] if len(found) >= count else None


def _origin_date(src, resolve, seen):
    ''
    uid = src.get('uid')
    if uid:
        if uid in seen:
            return None
        seen.add(uid)
    kind = src.get('sf:kind') or src.get('kind') or 'rule'
    if kind == 'schedule':
        dates = []
        for entry in src.get('entries') or []:
            member = resolve(entry)
            if member:
                d = _origin_date(member, resolve, seen)
                if d:
                    dates.append(d)
        return min(dates) if dates else None
    if kind == 'derived':
        follows = src.get('sf:follows') or src.get('follows') or {}
        target = resolve(follows.get('source'))
        return _origin_date(target, resolve, seen) if target else None
    return _start_dt(src).date()


def day_intervals(src, resolve, day):
    ''
    day = _as_date(day)
    out = []
    back = max(1, max_span_days(src, resolve))
    for s, e in occurrences(src, resolve, day - timedelta(days=back), day):
        if s.date() > day or e.date() < day:
            continue
        if s.date() < day and e.date() == day and e.time() == time_cls(0, 0):
            continue
        out.append({
            'start': s.strftime('%H:%M') if s.date() == day else '00:00',
            'end': e.strftime('%H:%M') if e.date() == day else '24:00',
            'from_previous': s.date() < day,
            'into_next': e.date() > day,
        })
    return sorted(out, key=lambda i: i['start'])


def occurs_on(src, resolve, day):
    return bool(day_intervals(src, resolve, day))


def max_span_days(src, resolve, _seen=None):
    if not src:
        return 1
    seen = set(_seen or ())
    uid = src.get('uid')
    if uid:
        if uid in seen:
            return 1
        seen.add(uid)
    longest = parse_duration(src.get('duration')) or timedelta(0)
    for ov in (src.get('recurrenceOverrides') or {}).values():
        d = parse_duration((ov or {}).get('duration'))
        if d and d > longest:
            longest = d
    days = int(longest.total_seconds() // 86400) + 1
    for entry in src.get('entries') or []:
        member = resolve(entry)
        if member:
            days = max(days, max_span_days(member, resolve, seen))
    follows = src.get('sf:follows')
    if follows and follows.get('source'):
        base = resolve(follows['source'])
        if base:
            days = max(days, max_span_days(base, resolve, seen))
    return days


_DAY_NAMES = {'mo': 'Mon', 'tu': 'Tue', 'we': 'Wed', 'th': 'Thu',
              'fr': 'Fri', 'sa': 'Sat', 'su': 'Sun'}
_FREQ_NOUN = {'daily': 'day', 'weekly': 'week', 'monthly': 'month', 'yearly': 'year'}


def _ordinal(n):
    if n == -1:
        return 'last'
    return {1: '1st', 2: '2nd', 3: '3rd'}.get(n, f'{n}th')


def _day_phrase(by_day):
    names = []
    for d in by_day:
        day = str(d.get('day', '')).lower()
        if day not in _DAY_NAMES:
            continue
        nth = d.get('nthOfPeriod')
        names.append(f'{_ordinal(nth)} {_DAY_NAMES[day]}' if nth else _DAY_NAMES[day])
    if not names:
        return ''
    plain = [str(d.get('day', '')).lower() for d in by_day if not d.get('nthOfPeriod')]
    if len(plain) == len(names) >= 3:
        idx = sorted(_DAYS.index(d) for d in plain if d in _DAYS)
        if idx == list(range(idx[0], idx[-1] + 1)):
            return f'{_DAY_NAMES[_DAYS[idx[0]]]}–{_DAY_NAMES[_DAYS[idx[-1]]]}'
    return ', '.join(names)


def describe_rule(src):
    rule = _first_rule(src) or {}
    freq = str(rule.get('frequency', 'weekly')).lower()
    interval = max(1, int(rule.get('interval') or 1))
    bits = []
    day_part = _day_phrase(rule.get('byDay') or [])
    if rule.get('byMonthDay'):
        days = ', '.join(_ordinal(int(d)) for d in rule['byMonthDay'])
        day_part = f'the {days}'
    if interval > 1:
        every = f'every {interval} {_FREQ_NOUN.get(freq, freq)}s'
        bits.append(f'{day_part} {every}' if day_part else every)
    elif day_part:
        bits.append(day_part)
    else:
        bits.append({'daily': 'Every day', 'weekly': 'Every week',
                     'monthly': 'Every month', 'yearly': 'Every year'}.get(freq, freq))
    at = _start_dt(src).strftime('%H:%M')
    dur = parse_duration(src.get('duration'))
    bits.append(f'at {at}' + (f' for {human_duration(dur)}' if dur else ''))
    return ' '.join(bits)


def weekly_rows(src, resolve=None):
    ''
    if not src:
        return None
    resolve = resolve or (lambda uid: None)
    kind = src.get('sf:kind') or src.get('kind') or 'rule'
    if kind == 'schedule':
        members = [resolve(u) for u in src.get('entries') or []]
        if not members or not all(members) or src.get('sf:ends') or src.get('ends'):
            return None
        rows = [weekly_rows(m, resolve) for m in members]
        if not all(r and len(r) == 1 for r in rows):
            return None
        return [r[0] for r in rows]
    if kind != 'rule' or len(src.get('recurrenceRules') or []) != 1:
        return None
    rule = _first_rule(src)
    if (str(rule.get('frequency', '')).lower() != 'weekly' or int(rule.get('interval') or 1) != 1
            or rule.get('byMonthDay') or src.get('recurrenceOverrides') or src.get('overrides')
            or src.get('sf:ends') or src.get('ends')):
        return None
    days = [d.get('day') if isinstance(d, dict) else d for d in rule.get('byDay') or []]
    if not days:
        return None
    start = _start_dt(src)
    dur = parse_duration(src.get('duration')) or timedelta(0)
    return [{'days': [d for d in _DAYS if d in days],
             'from': start.strftime('%H:%M'),
             'to': (start + dur).strftime('%H:%M')}]


def describe(src, resolve=None):
    ''
    if not src:
        return ''
    resolve = resolve or (lambda uid: None)
    kind = src.get('sf:kind') or src.get('kind') or 'rule'

    if kind == 'derived':
        follows = src.get('sf:follows') or src.get('follows') or {}
        target = resolve(follows.get('source'))
        name = (target or {}).get('title') or 'it'
        offset = parse_duration(follows.get('offset'))
        rel = 'ends' if (follows.get('relativeTo') == 'end') else 'starts'
        if not offset or not offset.total_seconds():
            when = f'When {name} {rel}'
        elif offset.total_seconds() < 0:
            when = f'{human_duration(-offset)} before {name} {rel}'
        else:
            when = f'{human_duration(offset)} after {name} {rel}'
        extent = follows.get('extent') or 'until-source-start'
        if extent == 'until-source-start':
            until = f'until {name} starts'
        elif extent == 'until-source-end':
            until = f'until {name} ends'
        elif extent == 'same-as-source':
            until = f'for as long as {name} runs'
        else:
            until = f'for {human_duration(parse_duration(extent))}'
        return f'{when}, {until}'

    if kind == 'schedule':
        members = [resolve(e) for e in (src.get('entries') or [])]
        members = [m for m in members if m]
        if not members:
            return 'no rules yet'
        head = describe_rule(members[0])
        if len(members) == 1:
            return _with_ends(head, src)
        rest = ', '.join(describe_rule(m) for m in members[1:])
        return _with_ends(f'{head}, except {rest}', src)

    return _with_ends(describe_rule(src), src)


def _with_ends(text, src):
    ends = src.get('sf:ends') if 'sf:ends' in src else src.get('ends')
    if not ends:
        return text
    if ends.get('date'):
        return f'{text}, until {ends["date"]}'
    if ends.get('count'):
        return f'{text}, {ends["count"]} times'
    return text


def check_acyclic(uid, src, resolve):
    ''
    def walk(node, seen):
        if not node:
            return
        node_uid = node.get('uid')
        if node_uid:
            if node_uid in seen:
                raise Cycle(node_uid)
            seen = seen | {node_uid}
        kind = node.get('sf:kind') or node.get('kind') or 'rule'
        if kind == 'schedule':
            for entry in node.get('entries') or []:
                walk(resolve(entry), seen)
        elif kind == 'derived':
            follows = node.get('sf:follows') or node.get('follows') or {}
            walk(resolve(follows.get('source')), seen)

    walk(dict(src, uid=uid), set())
