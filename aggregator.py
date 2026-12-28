import csv
import io
import json
import re
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import recurrence


def _parse_dt(val, tzid=None):
    val = val.strip()
    if val.endswith('Z'):
        dt = datetime.strptime(val, '%Y%m%dT%H%M%SZ').replace(tzinfo=timezone.utc)
        return dt.astimezone().replace(tzinfo=None)
    if 'T' in val:
        dt = datetime.strptime(val[:15], '%Y%m%dT%H%M%S')
        if tzid:
            try:
                dt = dt.replace(tzinfo=ZoneInfo(tzid)).astimezone().replace(tzinfo=None)
            except ZoneInfoNotFoundError:
                pass
        return dt
    return datetime.strptime(val[:8], '%Y%m%d')


def _fmt(dt):
    return dt.strftime('%Y-%m-%dT%H:%M:%S')


def expand_rrule(rrule_str, dtstart, duration):
    ''
    rule = recurrence.parse(rrule_str)
    if not rule:
        return []
    end = rule.get('UNTIL') or (max(dtstart.date(), datetime.now().date()) + timedelta(days=365))
    days = recurrence.between(rule, dtstart.date(), dtstart.date(), end)
    m = re.search(r'(?:^|;)UNTIL=([^;]+)', rrule_str)
    until = _parse_dt(m.group(1)) if m and 'T' in m.group(1) else None
    out = []
    for d in days:
        start = datetime.combine(d, dtstart.time())
        if until and start > until:
            continue
        out.append((_fmt(start), _fmt(start + duration)))
    return out

def _download(url):
    with urllib.request.urlopen(url) as response:
        return response.read().decode('utf-8')


def _prop_value(line):
    quoted = False
    for i, ch in enumerate(line):
        if ch == '"':
            quoted = not quoted
        elif ch == ':' and not quoted:
            return line[i + 1:]
    return ''


_ICAL_ESCAPES = {'n': '\n', 'N': '\n', '\\': '\\', ',': ',', ';': ';'}


def _ical_text(val):
    out, i = [], 0
    while i < len(val):
        ch = val[i]
        if ch == '\\' and i + 1 < len(val):
            nxt = val[i + 1]
            out.append(_ICAL_ESCAPES.get(nxt, nxt))
            i += 2
            continue
        out.append(ch)
        i += 1
    return ''.join(out).strip() or None


def _parse_events(unfolded):
    events = []
    in_event = False
    current = {}
    for line in unfolded.splitlines():
        if line == 'BEGIN:VEVENT':
            in_event = True
            current = {}
        elif line == 'END:VEVENT':
            in_event = False
            dtstart = current.get('dtstart')
            dtend = current.get('dtend')
            if dtstart:
                events.append({
                    'uid': current.get('uid', ''),
                    'summary': current.get('summary', ''),
                    'dtstart': dtstart,
                    'dtend': dtend or dtstart,
                    'rrule': current.get('rrule'),
                    'allday': current.get('allday', False),
                    'recurrence_id': current.get('recurrence_id'),
                    'exdates': current.get('exdates', []),
                    'cancelled': current.get('cancelled', False),
                    'location': current.get('location'),
                    'description': current.get('description'),
                })
        elif in_event:
            if line.startswith('DTSTART'):
                tzid = re.search(r'TZID=([^;:]+)', line)
                val = line.split(':', 1)[-1]
                current['allday'] = 'T' not in val
                current['dtstart'] = _parse_dt(val, tzid.group(1) if tzid else None)
            elif line.startswith('DTEND'):
                tzid = re.search(r'TZID=([^;:]+)', line)
                val = line.split(':', 1)[-1]
                current['dtend'] = _parse_dt(val, tzid.group(1) if tzid else None)
            elif line.startswith('RECURRENCE-ID'):
                tzid = re.search(r'TZID=([^;:]+)', line)
                val = line.split(':', 1)[-1]
                current['recurrence_id'] = _parse_dt(val, tzid.group(1) if tzid else None)
            elif line.startswith('SUMMARY:'):
                current['summary'] = line[8:]
            elif line.startswith('LOCATION'):
                current['location'] = _ical_text(_prop_value(line))
            elif line.startswith('DESCRIPTION'):
                current['description'] = _ical_text(_prop_value(line))
            elif line.startswith('UID:'):
                current['uid'] = line[4:]
            elif line.startswith('RRULE:'):
                current['rrule'] = line[6:]
            elif line.startswith('EXDATE'):
                tzid = re.search(r'TZID=([^;:]+)', line)
                for v in _prop_value(line).split(','):
                    if v.strip():
                        current.setdefault('exdates', []).append(
                            _parse_dt(v, tzid.group(1) if tzid else None))
            elif line.startswith('STATUS:'):
                current['cancelled'] = line[7:].strip().upper() == 'CANCELLED'
    return events


def fetch_gcal(url):
    unfolded = re.sub(r'\r?\n[ \t]', '', _download(url))
    return _parse_events(unfolded)


def fetch_gcal_named(url):
    text = _download(url)
    if 'BEGIN:VCALENDAR' not in text:
        raise ValueError('not an iCalendar feed')
    unfolded = re.sub(r'\r?\n[ \t]', '', text)
    name = None
    m = re.search(r'^X-WR-CALNAME:(.*)$', unfolded, re.MULTILINE)
    if m:
        name = m.group(1).strip()
    return name, _parse_events(unfolded)


GCAL_API = 'https://www.googleapis.com/calendar/v3/calendars'


def _gcal_session(creds_path):
    from google.oauth2 import service_account
    from google.auth.transport.requests import AuthorizedSession
    creds = service_account.Credentials.from_service_account_file(
        creds_path, scopes=['https://www.googleapis.com/auth/calendar.events'])
    return AuthorizedSession(creds)


def create_gcal_event(creds_path, calendar_id, summary, start, end):
    body = {'summary': summary,
            'start': {'dateTime': start.astimezone().isoformat()},
            'end': {'dateTime': end.astimezone().isoformat()}}
    sess = _gcal_session(creds_path)
    resp = sess.post(
        f'{GCAL_API}/{urllib.parse.quote(calendar_id)}/events',
        json=body, timeout=15)
    resp.raise_for_status()
    data = resp.json()
    return {'event_id': data['id'],
            'uid': data.get('iCalUID') or data['id'] + '@google.com'}


def delete_gcal_event(creds_path, calendar_id, event_id):
    sess = _gcal_session(creds_path)
    resp = sess.delete(
        f'{GCAL_API}/{urllib.parse.quote(calendar_id)}/events/{urllib.parse.quote(event_id)}',
        timeout=15)
    if resp.status_code not in (200, 204, 404, 410):
        resp.raise_for_status()


def _parse_bool(val):
    return str(val).strip().upper() in ('TRUE', '1', 'YES', 'Y')


def fetch_sheets(url):
    with urllib.request.urlopen(url) as response:
        text = response.read().decode('utf-8')
    reader = csv.DictReader(io.StringIO(text))
    rows = []
    for row in reader:
        title = row.get('title', '').strip()
        rows.append({
            'title': title,
            'name': title,
            'due_date': row.get('due_date', '').strip(),
            'due_time': row.get('due_time', '').strip() or None,
            'course': row.get('course', '').strip(),
            'done': _parse_bool(row.get('done', 'false')),
            'due_yes': _parse_bool(row.get('due_yes', 'false')),
        })
    return rows


SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets'

SHEETS_COLUMNS = {
    'TITLE': 'title',
    'DUE': 'due_date',
    'TIME': 'due_time',
    'DONE': 'done',
    'C': 'course',
    'G||B&&!BLACK': 'due_yes',
}


def _sheets_session(creds_path):
    from google.oauth2 import service_account
    from google.auth.transport.requests import AuthorizedSession
    creds = service_account.Credentials.from_service_account_file(
        creds_path, scopes=['https://www.googleapis.com/auth/spreadsheets'])
    return AuthorizedSession(creds)


def _norm_header(val):
    return re.sub(r'\s+', '', str(val or '')).upper()


def col_letter(index):
    letters = ''
    n = int(index) + 1
    while n > 0:
        n, rem = divmod(n - 1, 26)
        letters = chr(ord('A') + rem) + letters
    return letters


def sheets_header_map(header_row):
    ''
    out = {}
    for idx, cell in enumerate(header_row):
        field = SHEETS_COLUMNS.get(_norm_header(cell))
        if field and field not in out:
            out[field] = idx
    return out


def fetch_sheets_tab(creds_path, sheet_id, tab):
    ''
    sess = _sheets_session(creds_path)
    resp = sess.get(
        f'{SHEETS_API}/{urllib.parse.quote(sheet_id)}/values/'
        f'{urllib.parse.quote(tab)}',
        params={'valueRenderOption': 'UNFORMATTED_VALUE',
                'dateTimeRenderOption': 'FORMATTED_STRING'},
        timeout=20)
    resp.raise_for_status()
    values = resp.json().get('values') or []

    header_at, cols = None, {}
    for n, row in enumerate(values):
        found = sheets_header_map(row)
        if 'title' in found and 'done' in found:
            header_at, cols = n, found
            break
    if header_at is None:
        raise ValueError(f'no TITLE/DONE header row found in tab {tab!r}')

    def cell(row, field):
        idx = cols.get(field)
        return row[idx] if idx is not None and idx < len(row) else ''

    rows = []
    for n, row in enumerate(values[header_at + 1:], start=header_at + 2):
        title = str(cell(row, 'title')).strip()
        if not title:
            continue
        rows.append({
            'row_number': n,
            'title': title,
            'name': title,
            'due_date': str(cell(row, 'due_date')).strip(),
            'due_time': str(cell(row, 'due_time')).strip() or None,
            'course': str(cell(row, 'course')).strip(),
            'done': _parse_bool(cell(row, 'done')),
            'due_yes': _parse_bool(cell(row, 'due_yes')),
        })
    return {'rows': rows, 'done_col': cols.get('done'),
            'title_col': cols.get('title'), 'tab': tab}


def sheets_read_cell(creds_path, sheet_id, tab, row_number, col_index):
    sess = _sheets_session(creds_path)
    ref = f'{tab}!{col_letter(col_index)}{int(row_number)}'
    resp = sess.get(
        f'{SHEETS_API}/{urllib.parse.quote(sheet_id)}/values/'
        f'{urllib.parse.quote(ref)}',
        params={'valueRenderOption': 'UNFORMATTED_VALUE'}, timeout=15)
    resp.raise_for_status()
    values = resp.json().get('values') or []
    return values[0][0] if values and values[0] else ''


def sheets_set_done(creds_path, sheet_id, tab, row_number, done_col,
                    title_col, expect_title, value=True):
    ''
    if title_col is not None and expect_title:
        actual = str(sheets_read_cell(creds_path, sheet_id, tab, row_number,
                                      title_col)).strip()
        if actual != str(expect_title).strip():
            raise ValueError(
                f'row {row_number} of {tab} says {actual!r}, expected '
                f'{expect_title!r} - the sheet moved, refusing to write')
    sess = _sheets_session(creds_path)
    ref = f'{tab}!{col_letter(done_col)}{int(row_number)}'
    resp = sess.put(
        f'{SHEETS_API}/{urllib.parse.quote(sheet_id)}/values/'
        f'{urllib.parse.quote(ref)}',
        params={'valueInputOption': 'USER_ENTERED'},
        json={'values': [[bool(value)]]}, timeout=15)
    resp.raise_for_status()
    return True


NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search'
GEOCODE_LIMIT = 6


def geocode(query, user_agent, limit=GEOCODE_LIMIT):
    query = (query or '').strip()
    if not query:
        return []
    if not (user_agent or '').strip():
        raise ValueError('geocode_user_agent is not set')
    url = NOMINATIM_URL + '?' + urllib.parse.urlencode({
        'q': query, 'format': 'jsonv2', 'limit': max(1, min(int(limit), 20)),
        'addressdetails': 0,
    })
    req = urllib.request.Request(url, headers={
        'User-Agent': user_agent.strip(),
        'Accept': 'application/json',
        'Accept-Language': 'en',
    })
    with urllib.request.urlopen(req, timeout=15) as response:
        rows = json.loads(response.read().decode('utf-8'))
    out = []
    for r in rows:
        try:
            lat, lng = float(r['lat']), float(r['lon'])
        except (KeyError, TypeError, ValueError):
            continue
        label = (r.get('display_name') or '').strip()
        out.append({
            'label': label,
            'name': label.split(',')[0].strip(),
            'lat': lat,
            'lng': lng,
            'kind': r.get('type') or r.get('category') or '',
        })
    return out


PUSHOVER_URL = 'https://api.pushover.net/1/messages.json'
PUSHOVER_MAX = {'message': 1024, 'title': 250, 'url': 512}


class NotifyRefused(ValueError):
    pass


def _pushover_refusal(e):
    try:
        errors = json.loads(e.read()).get('errors') or []
    except (ValueError, AttributeError, OSError):
        errors = []
    return '; '.join(str(x) for x in errors) or f'HTTP {e.code}'


def notify(kind, url, message, title=None, token=None, user=None, priority=None, click=None, ttl=None):
    kind = (kind or 'ntfy').strip().lower()
    url = (url or '').strip()
    if kind == 'pushover':
        if not token or not user:
            raise ValueError('Pushover needs the app token and the user key')
        body = {'token': token, 'user': user, 'message': message, 'title': title, 'priority': priority,
                'url': click, 'ttl': ttl}
        for field, most in PUSHOVER_MAX.items():
            if body[field] and len(body[field]) > most:
                body[field] = None if field == 'url' else body[field][:most - 1] + '…'
        req = urllib.request.Request(PUSHOVER_URL, method='POST', data=urllib.parse.urlencode(
            {k: v for k, v in body.items() if v not in (None, '')}).encode())
        try:
            with urllib.request.urlopen(req, timeout=15) as response:
                return response.status
        except urllib.error.HTTPError as e:
            if 400 <= e.code < 500:
                raise NotifyRefused('Pushover refused it: ' + _pushover_refusal(e)) from None
            raise
    if not url:
        raise ValueError('The ntfy topic URL is not set')
    if kind == 'ntfy':
        headers = {'Content-Type': 'text/plain; charset=utf-8'}
        if title:
            flat = ' '.join(str(title).split())
            try:
                flat.encode('latin-1')
                headers['Title'] = flat
            except UnicodeEncodeError:
                message = f'{flat}\n{message}'
        if priority is not None:
            headers['Priority'] = str(priority)
        if click:
            headers['Click'] = click
        req = urllib.request.Request(url, data=message.encode('utf-8'),
                                     headers=headers, method='POST')
    else:
        raise ValueError(f'unknown notify_kind: {kind}')
    with urllib.request.urlopen(req, timeout=15) as response:
        return response.status


ICS_PRIORITY = {1: 1, 2: 5, 3: 9}


def _ics_text(s):
    return (s.replace('\\', '\\\\').replace(';', '\\;').replace(',', '\\,')
            .replace('\r\n', '\\n').replace('\n', '\\n'))


def blocks_ics(days):
    lines = ['BEGIN:VCALENDAR', 'VERSION:2.0',
             'PRODID:-//stay//blocks//EN', 'CALSCALE:GREGORIAN']
    for day, segments in days:
        ymd = day.isoformat()
        midnight = datetime.combine(day, datetime.min.time())
        for seg in segments:
            if seg['date'] != ymd:
                continue
            start = midnight + timedelta(minutes=seg['start'])
            end = midnight + timedelta(minutes=seg['end'])
            desc = seg.get('description') or ''
            if seg.get('priority'):
                desc = f"Priority {seg['priority']}" + (f'\n\n{desc}' if desc else '')
            lines += ['BEGIN:VEVENT',
                      f"UID:block-{seg['block_id']}-{day.strftime('%Y%m%d')}@stay",
                      f"DTSTART:{start.strftime('%Y%m%dT%H%M%S')}",
                      f"DTEND:{end.strftime('%Y%m%dT%H%M%S')}",
                      f"SUMMARY:{_ics_text(seg['label'])}"]
            if desc:
                lines.append(f'DESCRIPTION:{_ics_text(desc)}')
            if seg.get('priority') in ICS_PRIORITY:
                lines.append(f"PRIORITY:{ICS_PRIORITY[seg['priority']]}")
            lines.append('END:VEVENT')
    lines.append('END:VCALENDAR')
    return '\r\n'.join(lines) + '\r\n'
