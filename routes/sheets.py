import os

from flask import jsonify

import storage
from aggregator import fetch_sheets, fetch_sheets_tab
from web import app, config, _touch_and_sync_inbox


@app.route('/api/sheets')
def get_sheets():
    return jsonify(storage.get_deadlines())


def _sheets_feed_conf():
    return (config.get('sheets_id', ''), config.get('sheets_tab', ''),
            config.get('gcal_credentials_path', 'credentials.json'),
            config.get('sheets_area', ''))


def _sheets_missing(sheet_id, tab, creds):
    if not sheet_id or not tab:
        return ('Sheet feed not configured: set sheets_id and sheets_tab in '
                'Settings -> Connections')
    if not os.path.exists(creds):
        return (f'Sheet feed needs the service-account JSON at {creds}, and '
                f'the sheet shared with that address as an Editor')
    return None


@app.route('/api/sheets/refresh', methods=['POST'])
def refresh_sheets():
    url = config.get('sheets_url', '')
    if url:
        try:
            storage.upsert_deadlines(fetch_sheets(url))
        except Exception as exc:
            print('sheets csv refresh failed:', exc)

    sheet_id, tab, creds, area = _sheets_feed_conf()
    missing = _sheets_missing(sheet_id, tab, creds)
    if missing:
        return jsonify({'error': missing, 'seeded': 0, 'retracted': 0}), 400
    try:
        feed = fetch_sheets_tab(creds, sheet_id, tab)
    except Exception as exc:
        return jsonify({'error': f'{type(exc).__name__}: {exc}'}), 502
    storage.upsert_deadlines(feed['rows'])
    result = storage.seed_sheets_items(feed, area)
    _touch_and_sync_inbox()
    return jsonify(result)


@app.route('/api/sheets/<int:row_index>/done', methods=['PATCH'])
def patch_sheets_done(row_index):
    storage.mark_deadline_done(row_index)
    return jsonify({})
