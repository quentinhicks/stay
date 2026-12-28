from flask import jsonify, request

import qr_judge
import storage
from web import app, config, _update_config


CLEAR_SENTINEL = '__clear__'

CONFIG_KEYS = [
    {'key': 'beeminder_user', 'label': 'Beeminder user',
     'hint': 'the account the gates bill'},
    {'key': 'beeminder_auth_token', 'label': 'Beeminder token', 'secret': True,
     'hint': 'moves real money — write-only, never shown again'},
    {'key': 'claude_api_key', 'label': 'Claude API key', 'secret': True,
     'hint': 'Haiku judges photo gates with it, on the server, so no computer has to be on, '
             'and answers the field at the bottom of Now. '
             + ('' if storage.own_copy() else 'Your Claude subscription is asked first '
                'while your computer is awake with the app open. ') +
             'Its verdicts decide real charges. From platform.claude.com — write-only'},
    {'key': 'gate_scan_url', 'label': 'Scan URL',
     'hint': 'where a gate\'s QR link points'},
    {'key': 'app_url', 'label': 'App URL',
     'hint': 'the stable link to this app, shown in Settings -> About'},
    {'key': 'sheets_url', 'label': 'Sheets URL',
     'hint': 'published-CSV feed, read only (the deadline list)'},
    {'key': 'sheets_id', 'label': 'Sheets file id',
     'hint': 'the id out of the spreadsheet URL — needed to TICK rows back, '
             'which a published CSV cannot do'},
    {'key': 'sheets_tab', 'label': 'Sheets tab',
     'hint': 'which tab the pool seeds from, e.g. Tasks'},
    {'key': 'sheets_area', 'label': 'Sheets area',
     'hint': 'the area seeded rows file under (its domain follows); blank = '
             'the default area'},
    {'key': 'gcal_credentials_path', 'label': 'Google credentials',
     'hint': 'path to the service-account JSON'},
    {'key': 'gcal_write_calendar_id', 'label': 'Calendar to write to',
     'hint': 'the one calendar the app may create events in'},
    {'key': 'gcal_write_source_id', 'label': 'Write-back source',
     'hint': 'which local calendar those events belong to'},
    {'key': 'autohotkey_path', 'label': 'AutoHotkey', 'hint': 'path to AutoHotkey.exe (Windows)'},
    {'key': 'arrival_token', 'label': 'Arrival token', 'secret': True,
     'hint': 'the shared secret the phone sends to /api/arrival — arrivals are '
             'refused until it is set'},
    {'key': 'notify_kind', 'label': 'Phone notifications via', 'choices': [['', 'ntfy'], ['pushover', 'Pushover']],
     'hint': 'ntfy is free, and its topic name is the only secret. Pushover is $4.99 once after 30 days'},
    {'key': 'notify_url', 'label': 'ntfy topic URL', 'for': '',
     'hint': 'the topic URL'},
    {'key': 'notify_user', 'label': 'Pushover user key', 'secret': True, 'for': 'pushover',
     'hint': 'on your dashboard at pushover.net — write-only'},
    {'key': 'notify_token', 'label': 'Pushover app token', 'secret': True, 'for': 'pushover',
     'hint': 'from pushover.net/apps/build, for an application you name yourself — write-only'},
    {'key': 'notify_live', 'label': 'Phone notifications', 'choices': [['', 'Off'], ['1', 'On']],
     'hint': 'plan blocks starting, photo gates, check-ins you asked for, places you arrive at, backup trouble'},
    {'key': 'geocode_user_agent', 'label': 'Geocoder contact',
     'hint': 'OpenStreetMap requires a real contact, e.g. "qpa (you@example.com)" '
             '— address search is off until it is set'},
]
_CONFIG_BY_KEY = {c['key']: c for c in CONFIG_KEYS}


@app.route('/api/config')
def get_config():
    out = []
    for spec in CONFIG_KEYS:
        row = dict(spec)
        if spec.get('secret'):
            row['set'] = bool(str(config.get(spec['key']) or '').strip())
            if spec['key'] == 'claude_api_key':
                row['error'] = storage.get_settings().get('claude_api_error') or ''
        else:
            row['value'] = config.get(spec['key']) or ''
            if spec['key'] == 'notify_kind':
                row['value'] = 'pushover' if row['value'].strip().lower() == 'pushover' else ''
            if spec['key'] == 'notify_live':
                row['value'] = '1' if str(row['value']).strip() else ''
                row['error'] = storage.get_settings().get('notify_error') or ''
        out.append(row)
    return jsonify(out)


@app.route('/api/config', methods=['PATCH'])
def patch_config():
    data = request.get_json() or {}
    values, cleared = {}, []
    for key, raw in data.items():
        spec = _CONFIG_BY_KEY.get(key)
        if not spec:
            continue
        text = '' if raw is None else str(raw).strip()
        if spec.get('secret'):
            if text == CLEAR_SENTINEL:
                cleared.append(key)
            elif text:
                values[key] = text
        elif text == CLEAR_SENTINEL or text == '':
            cleared.append(key)
        else:
            values[key] = text
    if cleared:
        values.update({k: '' for k in cleared})
    refusal = qr_judge.billing_lock_refusal({k: values[k] for k in ('beeminder_auth_token', 'beeminder_user')
                                             if k in values})
    if refusal:
        return jsonify({'error': refusal}), 409
    if values:
        old_tab = (config.get('sheets_tab') or '').strip()
        if 'sheets_tab' in values and values['sheets_tab'].strip() != old_tab:
            storage.clear_sheets_seeds(old_tab)
        _update_config(values)
    return get_config()
