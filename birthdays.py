''
import re
from datetime import date as date_cls

LIST_NAMES = ('birthdays', 'birthday')

_MONTHS = ('jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec')
_MONTH = (r'(?P<{0}>jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|'
          r'aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?')
_DAY = r'(?P<{0}>\d{{1,2}})(?:st|nd|rd|th)?'
_YEAR = r'(?:19|20)\d\d'
_DATE = (r'(?:(?P<m>\d{1,2})/(?P<d>\d{1,2})(?:/(?P<y>' + _YEAR + r'))?'
         r'|' + _MONTH.format('mon1') + r'\s+' + _DAY.format('d1')
         + r'|' + _DAY.format('d2') + r'\s+' + _MONTH.format('mon2') + r')(?!\w)')
_SEP = ' \t:,;-–—'
_AT_START = re.compile(r'^' + _DATE, re.I)
_AT_END = re.compile(r'(?<!\w)' + _DATE + r'$', re.I)
_YEAR_END = re.compile(r'(?:\((' + _YEAR + r')\)|[\s,/](' + _YEAR + r'))$')


def parse_line(text):
    ''
    s = (text or '').strip()
    year = None
    m = _YEAR_END.search(s)
    if m:
        year, s = int(m.group(1) or m.group(2)), s[:m.start()].rstrip(_SEP)
    m = _AT_START.search(s)
    rest = s[m.end():] if m else None
    if not m:
        m = _AT_END.search(s)
        rest = s[:m.start()] if m else None
    if not m:
        return None
    name = rest.strip(_SEP)
    g = m.groupdict()
    if g['m']:
        month, day = int(g['m']), int(g['d'])
        year = year or (int(g['y']) if g['y'] else None)
    else:
        month = _MONTHS.index((g['mon1'] or g['mon2'])[:3].lower()) + 1
        day = int(g['d1'] or g['d2'])
    try:
        date_cls(2000, month, day)
    except ValueError:
        return None
    return (name, month, day, year) if name else None


def occurrences(month, day, first, last):
    ''
    out = []
    for y in range(first.year, last.year + 1):
        try:
            d = date_cls(y, month, day)
        except ValueError:
            d = date_cls(y, 2, 28)
        if first <= d <= last:
            out.append(d)
    return out


def title(name, year, on):
    if year and on.year > year:
        return f'{name} turns {on.year - year}'
    return f'{name}’ birthday' if name[-1:].lower() == 's' else f'{name}’s birthday'


def name_key(name):
    return ' '.join((name or '').casefold().split())


_EVENT = re.compile(r"^(.+?)(?:\s+turns\s+\d+|(?:['’]s?)?\s+(?:birthday|bday|b-day))$", re.I)


def event_name_key(summary):
    ''
    m = _EVENT.match((summary or '').strip())
    return name_key(m.group(1)) if m else None
