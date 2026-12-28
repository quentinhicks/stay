import os
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta

from flask import jsonify, request

import aggregator
import storage
from aggregator import fetch_gcal
from web import app, config, _SEED_PALETTE


def _build_occurrences(events):
    superseded = {(ev['uid'], aggregator._fmt(ev['recurrence_id']))
                  for ev in events if ev.get('recurrence_id')}
    by_key = {}
    for ev in events:
        if ev.get('cancelled'):
            continue
        uid = ev['uid']
        summary = ev['summary']
        dtstart = ev['dtstart']
        dtend = ev['dtend']
        rrule = ev['rrule']
        allday = 1 if ev.get('allday') else 0
        extra = {'location': ev.get('location'), 'description': ev.get('description')}
        if rrule:
            duration = dtend - dtstart
            removed = {aggregator._fmt(x) for x in ev.get('exdates') or []}
            for s, e in aggregator.expand_rrule(rrule, dtstart, duration):
                if (uid, s) in superseded or s in removed:
                    continue
                by_key.setdefault((uid, s), dict(extra, uid=uid, summary=summary,
                                                 start=s, end=e, allday=allday))
        else:
            start = aggregator._fmt(dtstart)
            by_key[(uid, start)] = dict(extra, uid=uid, summary=summary,
                                        start=start, end=aggregator._fmt(dtend),
                                        allday=allday)
    return list(by_key.values())


def _rebuild_source(source):
    events = fetch_gcal(source['url'])
    occurrences = _build_occurrences(events)
    storage.replace_source_events(source['id'], occurrences, datetime.now().isoformat())


def _rebuild_source_safe(source):
    try:
        _rebuild_source(source)
    except Exception as e:
        print(f"calendar {source.get('name')!r} not refreshed: {e}")
        return {'name': source.get('name') or 'a calendar', 'error': str(e)}
    return None


@app.route('/api/gcal')
def get_gcal():
    return jsonify(storage.get_gcal_events())


@app.route('/api/gcal/moves', methods=['POST', 'DELETE'])
def gcal_move():
    d = request.get_json(force=True) or {}
    uid, start = d.get('uid'), d.get('start')
    if not uid or not start:
        return jsonify({'error': 'uid and start are required'}), 400
    if request.method == 'DELETE':
        storage.clear_gcal_move(uid, start)
        return jsonify({'ok': True})
    new_start, new_end = d.get('new_start'), d.get('new_end')
    if not new_start or not new_end or new_end <= new_start:
        return jsonify({'error': 'new_start and new_end must be a real span'}), 400
    storage.set_gcal_move(uid, start, new_start, new_end)
    return jsonify({'ok': True})


def _refresh_all_calendars():
    sources = storage.get_calendar_sources()
    if not sources:
        return []
    with ThreadPoolExecutor(max_workers=len(sources)) as ex:
        return [f for f in ex.map(_rebuild_source_safe, sources) if f]


GCAL_REFRESH_S = 3600


def _gcal_refresh_loop():
    while True:
        time.sleep(GCAL_REFRESH_S)
        try:
            failed = _refresh_all_calendars()
            if failed:
                print(f'calendar refresh: {len(failed)} feed(s) kept their last copy')
        except Exception as e:
            print(f'calendar refresh failed: {e}')


if not os.environ.get('PT_SERVER'):
    threading.Thread(target=_gcal_refresh_loop, daemon=True).start()


@app.route('/api/gcal/refresh', methods=['POST'])
def refresh_gcal():
    failed = _refresh_all_calendars()
    return jsonify({'events': storage.get_gcal_events(), 'failed': failed})


def _gcal_write_conf():
    return (config.get('gcal_write_calendar_id'),
            config.get('gcal_credentials_path', 'credentials.json'),
            config.get('gcal_write_source_id'))


@app.route('/api/gcal/events', methods=['POST'])
def post_gcal_event():
    cal_id, creds, src = _gcal_write_conf()
    if not cal_id or not os.path.exists(creds):
        return jsonify({'error': 'Calendar writes not configured: set '
                        'gcal_write_calendar_id in config.json and put the '
                        f'service-account JSON at {creds}'}), 400
    data = request.get_json()
    summary = (data.get('summary') or '').strip()
    day, start, end = data.get('date'), data.get('start'), data.get('end')
    if not summary or not day or not start:
        return jsonify({'error': 'summary, date and start are required'}), 400
    start_dt = datetime.strptime(f'{day}T{start}', '%Y-%m-%dT%H:%M')
    end_dt = (datetime.strptime(f'{day}T{end}', '%Y-%m-%dT%H:%M')
              if end else start_dt + timedelta(minutes=60))
    if end_dt <= start_dt:
        end_dt += timedelta(days=1)
    try:
        created = aggregator.create_gcal_event(creds, cal_id, summary,
                                               start_dt, end_dt)
    except Exception as e:
        return jsonify({'error': f'Google refused the write: {e}'}), 502
    if src:
        storage.insert_gcal_event(src, created['uid'], summary,
                                  start_dt.strftime('%Y-%m-%dT%H:%M:%S'),
                                  end_dt.strftime('%Y-%m-%dT%H:%M:%S'))
    return jsonify(created)


@app.route('/api/gcal/events/<event_id>', methods=['DELETE'])
def delete_gcal_event_route(event_id):
    cal_id, creds, src = _gcal_write_conf()
    if not cal_id or not os.path.exists(creds):
        return jsonify({'error': 'Calendar writes not configured'}), 400
    try:
        aggregator.delete_gcal_event(creds, cal_id, event_id)
    except Exception as e:
        return jsonify({'error': f'Google refused the delete: {e}'}), 502
    uid = request.args.get('uid', '')
    if src and uid:
        storage.delete_gcal_event_by_uid(src, uid)
    return jsonify({'ok': True})


@app.route('/api/dismissals')
def get_dismissals():
    return jsonify(storage.get_timeline_dismissals())


@app.route('/api/dismissals', methods=['POST'])
def add_dismissal():
    data = request.get_json()
    storage.add_timeline_dismissal(data['type'], data['key'])
    return '', 204


@app.route('/api/dismissals', methods=['DELETE'])
def remove_dismissal():
    data = request.get_json()
    storage.remove_timeline_dismissal(data['type'], data['key'])
    return '', 204


@app.route('/api/calendars')
def get_calendars():
    return jsonify(storage.get_calendar_sources())


@app.route('/api/calendars', methods=['POST'])
def post_calendar():
    data = request.get_json()
    url = (data.get('url') or '').strip()
    color = data.get('color') or _SEED_PALETTE[0]
    if not url:
        return jsonify({'error': 'url is required'}), 400
    try:
        name, events = aggregator.fetch_gcal_named(url)
    except Exception:
        return jsonify({'error': 'Could not fetch a valid iCal feed from that URL'}), 400
    if not name:
        name = 'Untitled calendar'
    source = storage.create_calendar_source(name, url, color)
    occurrences = _build_occurrences(events)
    storage.replace_source_events(source['id'], occurrences, datetime.now().isoformat())
    return jsonify({'source': source, 'count': len(occurrences)}), 201


@app.route('/api/calendars/<int:id>', methods=['PATCH'])
def patch_calendar(id):
    data = request.get_json()
    kwargs = {k: data[k] for k in ('name', 'color', 'active') if k in data}
    source = storage.update_calendar_source(id, **kwargs)
    return jsonify(source)


@app.route('/api/calendars/<int:id>', methods=['DELETE'])
def delete_calendar(id):
    storage.delete_calendar_source(id)
    return '', 204
