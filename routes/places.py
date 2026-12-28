import base64
import json
import urllib.error
import urllib.parse
import urllib.request
from datetime import date as date_cls, datetime

from flask import jsonify, request

import aggregator
import storage
from web import app, config
from routes.phone import _push


@app.route('/api/locations', methods=['GET', 'POST'])
def locations():
    if request.method == 'POST':
        data = request.get_json()
        result = storage.create_location(
            data['name'], data['lat'], data['lng'], data.get('radius_m') or 150,
            active=0 if data.get('active') == 0 else 1)
        return jsonify(result), 201
    return jsonify(storage.get_locations())


_arrival_sent = {}


def _resolve_arrival(data):
    locs = storage.get_locations()
    if data.get('location_id') is not None:
        return next((l for l in locs if l['id'] == data['location_id']), None)
    name = (data.get('desc') or data.get('name') or '').strip().lower()
    if name:
        return next((l for l in locs if (l['name'] or '').strip().lower() == name), None)
    try:
        lat, lng = float(data['lat']), float(data.get('lon', data.get('lng')))
    except (KeyError, TypeError, ValueError):
        return None
    best = None
    for l in locs:
        d = _haversine_m(lat, lng, l['lat'], l['lng'])
        if d <= (l['radius_m'] or 150) and (best is None or d < best[0]):
            best = (d, l)
    return best[1] if best else None


def _haversine_m(a_lat, a_lng, b_lat, b_lng):
    import math
    R = 6371000.0
    dlat = math.radians(b_lat - a_lat)
    dlng = math.radians(b_lng - a_lng)
    h = (math.sin(dlat / 2) ** 2
         + math.cos(math.radians(a_lat)) * math.cos(math.radians(b_lat)) * math.sin(dlng / 2) ** 2)
    return 2 * R * math.asin(math.sqrt(h))


@app.route('/api/arrival', methods=['POST'])
def post_arrival():
    data = request.get_json(silent=True) or {}

    def seen(note):
        storage.set_setting('arrival_last_seen',
                            f'{datetime.now().isoformat(timespec="seconds")} {note}')

    want = (config.get('arrival_token') or '').strip()
    if not want:
        seen('REJECTED - arrival_token is not set on the server')
        return jsonify({'error': 'arrival_token is not set'}), 503
    auth = request.authorization
    sent = (data.get('token') or request.args.get('token')
            or (auth.password if auth and auth.password else '') or '').strip()
    if sent != want:
        seen('REJECTED - bad token' + ('' if sent else ' (none sent)'))
        return jsonify({'error': 'bad token'}), 403
    kind = (data.get('_type') or '').strip().lower()
    if kind and kind != 'transition':
        seen(f'ping ({kind}) - authenticated, no region crossed yet')
        return '', 204
    event = (data.get('event') or 'enter').strip().lower()
    if event != 'enter':
        seen(f'{event} {data.get("desc") or ""}'.strip())
        return '', 204
    seen(f'enter {data.get("desc") or "(by coordinates)"}')
    loc = _resolve_arrival(data)
    if not loc:
        storage.set_setting('arrival_last', f'{datetime.now().isoformat(timespec="seconds")} '
                                            f'unknown place')
        return jsonify({'error': 'no matching location'}), 404
    today = date_cls.today().isoformat()
    items = storage.items_at_location(loc['id'], today)
    storage.set_setting('arrival_last',
                        f'{datetime.now().isoformat(timespec="seconds")} '
                        f'{loc["name"]} — {len(items)} live')
    if not items:
        return '', 204
    key = (loc['id'], today)
    stamp = tuple(sorted(i['id'] for i in items))
    if _arrival_sent.get(key) == stamp:
        return '', 204
    _arrival_sent[key] = stamp

    lines = [i['content'] for i in items[:5]]
    if len(items) > 5:
        lines.append(f'+{len(items) - 5} more')
    message = '\n'.join(lines)
    if not (config.get('notify_live') or '').strip():
        storage.set_setting('arrival_last_send',
                            f'{datetime.now().isoformat(timespec="seconds")} DRY RUN '
                            f'{loc["name"]}: {len(items)} item(s)')
        return jsonify({'dry_run': True, 'location': loc['name'], 'items': len(items),
                        'message': message}), 200
    try:
        _push(loc['name'], message)
        storage.set_setting('arrival_last_send',
                            f'{datetime.now().isoformat(timespec="seconds")} sent '
                            f'{loc["name"]}: {len(items)} item(s)')
    except Exception as e:
        _arrival_sent.pop(key, None)
        storage.set_setting('arrival_last_send',
                            f'{datetime.now().isoformat(timespec="seconds")} FAILED '
                            f'{loc["name"]}: {e}')
        print(f'arrival: send failed for {loc["name"]}: {e}')
        return jsonify({'error': f'send failed: {e}'}), 502
    return '', 204


WAYPOINT_TST_BASE = 1750000000


@app.route('/api/locations/waypoints')
def get_location_waypoints():
    want = (config.get('arrival_token') or '').strip()
    if not want:
        return jsonify({'error': 'arrival_token is not set'}), 503
    auth = request.authorization
    sent = ((request.args.get('token') or '')
            or (auth.password if auth and auth.password else '')).strip()
    if sent != want:
        return jsonify({'error': 'bad token'}), 403
    return jsonify({
        '_type': 'waypoints',
        'waypoints': [{
            '_type': 'waypoint',
            'desc': l['name'],
            'lat': l['lat'],
            'lon': l['lng'],
            'rad': l['radius_m'] or 150,
            'tst': WAYPOINT_TST_BASE + l['id'],
        } for l in storage.get_locations()],
    })


OWNTRACKS_MODE_HTTP = 3


def _owntracks_config(token, req):
    scheme = req.headers.get('X-Forwarded-Proto') or req.scheme
    return {
        '_type': 'configuration',
        'mode': OWNTRACKS_MODE_HTTP,
        'url': f'{scheme}://qpa:{token}@{req.host}/api/arrival',
        'waypoints': [{
            '_type': 'waypoint',
            'desc': l['name'],
            'lat': l['lat'],
            'lon': l['lng'],
            'rad': l['radius_m'] or 150,
            'tst': WAYPOINT_TST_BASE + l['id'],
        } for l in storage.get_locations()],
    }


@app.route('/api/owntracks/config')
def get_owntracks_config():
    want = (config.get('arrival_token') or '').strip()
    if not want:
        return jsonify({'error': 'arrival_token is not set'}), 503
    auth = request.authorization
    sent = ((request.args.get('token') or '')
            or (auth.password if auth and auth.password else '')).strip()
    if sent != want:
        return jsonify({'error': 'bad token'}), 403
    payload = _owntracks_config(want, request)
    return app.response_class(
        json.dumps(payload, indent=2),
        mimetype='application/json',
        headers={'Content-Disposition': 'attachment; filename="owntracks.otrc"'})


@app.route('/api/owntracks/install')
def get_owntracks_install():
    want = (config.get('arrival_token') or '').strip()
    if not want:
        return jsonify({'error': 'arrival_token is not set'}), 503
    if (request.args.get('token') or '').strip() != want:
        return jsonify({'error': 'bad token'}), 403
    blob = json.dumps(_owntracks_config(want, request)).encode('utf-8')
    b64 = base64.b64encode(blob).decode('ascii')
    target = 'owntracks:///config?inline=' + urllib.parse.quote(b64, safe='')
    resp = app.response_class(status=302)
    resp.headers['Location'] = target
    return resp


@app.route('/api/locations/<int:id>/items')
def get_location_items(id):
    return jsonify(storage.items_at_location(id, request.args.get('date')))


@app.route('/api/geocode')
def get_geocode():
    q = (request.args.get('q') or '').strip()
    if not q:
        return jsonify([])
    try:
        return jsonify(aggregator.geocode(q, config.get('geocode_user_agent', '')))
    except ValueError as e:
        return jsonify({'error': str(e)}), 400
    except Exception as e:
        return jsonify({'error': f'lookup failed: {e}'}), 502


@app.route('/api/locations/<int:id>', methods=['PATCH'])
def patch_location(id):
    data = request.get_json() or {}
    name = None
    if 'name' in data:
        name = (data.get('name') or '').strip()
        if not name:
            return jsonify({'error': 'name is required'}), 400
    active = data.get('active') if 'active' in data else None
    if name is None and active is None:
        return jsonify({'error': 'name or active is required'}), 400
    row = storage.update_location(id, name, active)
    if row is None:
        return jsonify({'error': 'unknown location'}), 404
    return jsonify(row)


@app.route('/api/locations/<int:id>', methods=['DELETE'])
def delete_location(id):
    storage.delete_location(id)
    return jsonify({'ok': True})
