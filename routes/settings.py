import os
import threading
import time
import zoneinfo
from datetime import date as date_cls

from flask import Response, jsonify, request

import access
import backup_watch
import changes
import day_marks
import daybook
import gate_charges
import money_lesson
import storage
import window_code
from web import app, _app_url, _app_url_source, _detect_app_url, _gate_scan_url, _REPO_DIR
from storage import Refused
from routes.phone import _push
from routes.events import _refresh_all_calendars


@app.route('/api/assistant/changes')
def assistant_changes():
    return jsonify(storage.get_assistant_changes())


@app.route('/api/window-code')
def get_window_code():
    version, body = window_code.pack(_REPO_DIR)
    resp = Response(body, mimetype='application/zip')
    resp.set_etag(version)
    return resp.make_conditional(request)


@app.route('/api/about')
def get_about():
    _detect_app_url()
    return jsonify({'url': _app_url(), 'source': _app_url_source()})


def _daily_backup():
    try:
        written = daybook.catch_up()
        if written:
            print(f'daybook: {len(written)} day file(s) written '
                  f'({written[0]} … {written[-1]})')
    except Exception as e:
        print(f'daybook: failed, snapshot continues — {e}')
    if storage.get_settings().get('last_backup_date') == date_cls.today().isoformat():
        return
    storage.backup_db()


BACKUP_LOOK_S = 600


def _backup_loop():
    while True:
        try:
            _daily_backup()
        except Exception as e:
            print(f'daily snapshot failed, trying again in {BACKUP_LOOK_S // 60} minutes: {e}')
        while True:
            time.sleep(BACKUP_LOOK_S)
            try:
                _tell_backup_trouble()
                if storage.get_settings().get('last_backup_date') != date_cls.today().isoformat():
                    break
            except Exception as e:
                print(f'backup check failed: {e}')


def _tell_backup_trouble():
    wrong = backup_watch.trouble()
    today = date_cls.today().isoformat()
    if wrong and storage.get_settings().get('backup_trouble_told') != today:
        if _push('Backups need you', '\n'.join(wrong)):
            storage.set_setting('backup_trouble_told', today)


if not os.environ.get('PT_SERVER'):
    threading.Thread(target=_backup_loop, daemon=True).start()


@app.route('/api/settings', methods=['GET'])
def get_settings():
    return jsonify(_served_settings())


def _served_settings():
    return dict(storage.get_settings(), gate_scan_url=_gate_scan_url(),
                app_url=_app_url(),
                own_copy=access.is_copy(), self_hosted=access.self_hosted(), version=VERSION, login_on=access.login_needed(),
                backup_trouble=backup_watch.trouble(),
                **changes.served())


try:
    with open(os.path.join(_REPO_DIR, 'VERSION'), encoding='utf-8') as _f:
        VERSION = _f.read().strip()
except OSError:
    VERSION = ''


VALID_TIMEZONES = [
    'America/Los_Angeles', 'America/Denver', 'America/Chicago', 'America/New_York',
    'America/Sao_Paulo', 'UTC', 'Europe/London', 'Europe/Paris', 'Europe/Berlin',
    'Europe/Athens', 'Africa/Cairo', 'Asia/Dubai', 'Asia/Kolkata', 'Asia/Bangkok',
    'Asia/Shanghai', 'Asia/Tokyo', 'Australia/Sydney', 'Pacific/Auckland',
]


MONEY_SETTINGS = (set(gate_charges.PRICE_KEYS)
                  | {'gate_weekly_cap_cents', 'gate_cap_pending', 'gate_card', 'gate_charging_armed_at',
                     'gate_rules_2026_12_25'})


@app.route('/api/settings', methods=['PATCH'])
def patch_settings():
    data = request.get_json()
    base = data.pop('base', None) or {}
    if 'timezone' in data and data['timezone'] not in VALID_TIMEZONES \
            and data['timezone'] not in zoneinfo.available_timezones():
        raise Refused('unknown timezone')
    if 'gate_streak_since' in data:
        raise Refused('gate_streak_since is written once by the server')
    if any(k in MONEY_SETTINGS or k.startswith('beat_') for k in data):
        raise Refused('What a gate costs is set on the Gates page')
    if money_lesson.PASSED in data:
        raise Refused('The money questions are marked by the server')
    for role, key in day_marks.ROLES.items():
        if key in data:
            day_marks.link(role, data.pop(key))
    for key, value in data.items():
        if key in base:
            try:
                storage.set_setting_over(key, value, base[key])
            except storage.Stale as e:
                return jsonify({'error': str(e), 'body': e.body}), 409
        else:
            storage.set_setting(key, value)
    if 'timezone' in data:
        storage.apply_timezone()
        threading.Thread(target=_refresh_all_calendars, daemon=True).start()
    return jsonify(_served_settings())


@app.route('/api/timezones')
def get_timezones():
    return jsonify(VALID_TIMEZONES)
