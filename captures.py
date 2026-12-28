import datetime
import json
import os
import urllib.error
import urllib.request

import app_key


def post(server, text, key, timeout=10):
    req = urllib.request.Request(
        server + '/api/inbox', data=json.dumps({'content': text, 'capture_key': key}).encode(), method='POST',
        headers=app_key.headers(server, **{'Content-Type': 'application/json',
                                           'User-Agent': 'stay/1.0'}))
    with urllib.request.urlopen(req, timeout=timeout) as r:
        r.read()


def keep(folder, text, key):
    os.makedirs(folder, exist_ok=True)
    name = datetime.datetime.now().strftime('%Y%m%d-%H%M%S-') + key
    part = os.path.join(folder, name + '.part')
    with open(part, 'w', encoding='utf-8') as f:
        json.dump({'content': text, 'capture_key': key}, f)
    os.replace(part, os.path.join(folder, name + '.json'))


def send_kept(folder, send):
    ''
    try:
        names = sorted(n for n in os.listdir(folder) if n.endswith('.json'))
    except OSError:
        return 0, 0
    sent = 0
    for n in names:
        path = os.path.join(folder, n)
        try:
            with open(path, encoding='utf-8') as f:
                row = json.load(f)
            send(row['content'], row['capture_key'])
        except FileNotFoundError:
            continue
        except (urllib.error.HTTPError, ValueError, KeyError):
            continue
        except Exception:
            return sent, len(names) - sent
        sent += 1
        try:
            os.remove(path)
        except OSError:
            pass
    return sent, len(names) - sent
