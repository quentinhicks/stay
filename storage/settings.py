import os
import re
import sqlite3
import time
from datetime import date as date_cls

from .base import get_conn, Stale


def apply_timezone():
    if not hasattr(time, 'tzset'):
        return None
    tz = get_settings().get('timezone')
    if not tz:
        return None
    os.environ['TZ'] = tz
    time.tzset()
    return tz


BACKUPS_DIR = 'backups'
BACKUP_KEEP = 14


def backup_db():
    os.makedirs(BACKUPS_DIR, exist_ok=True)
    today = date_cls.today().isoformat()
    src = get_conn()
    dest = sqlite3.connect(os.path.join(BACKUPS_DIR, f'tracker-{today}.db'))
    src.backup(dest)
    dest.close()
    with open(os.path.join(BACKUPS_DIR, 'tracker.sql'), 'w', encoding='utf-8', newline='\n') as f:
        for line in src.iterdump():
            f.write(line + '\n')
    src.close()
    if os.name == 'posix':
        for name in (f'tracker-{today}.db', 'tracker.sql'):
            os.chmod(os.path.join(BACKUPS_DIR, name), 0o600)
    snapshots = sorted(f for f in os.listdir(BACKUPS_DIR)
                       if re.match(r'tracker-\d{4}-\d{2}-\d{2}\.db$', f))
    for old in snapshots[:-BACKUP_KEEP]:
        os.remove(os.path.join(BACKUPS_DIR, old))
    set_setting('last_backup_date', today)


def set_setting_over(key, value, base):
    ''
    conn = get_conn()
    conn.execute('BEGIN IMMEDIATE')
    row = conn.execute('SELECT value FROM setting WHERE key = ?', (key,)).fetchone()
    now = (row['value'] if row else '') or ''
    if now != (base or ''):
        conn.close()
        raise Stale(now)
    if value is None:
        conn.execute('DELETE FROM setting WHERE key = ?', (key,))
    else:
        conn.execute('INSERT INTO setting (key, value) VALUES (?, ?) '
                     'ON CONFLICT(key) DO UPDATE SET value = excluded.value', (key, value))
    conn.commit()
    conn.close()


def get_settings():
    conn = get_conn()
    rows = conn.execute('SELECT key, value FROM setting').fetchall()
    conn.close()
    return {r['key']: r['value'] for r in rows}


def set_setting(key, value):
    conn = get_conn()
    if value is None:
        conn.execute('DELETE FROM setting WHERE key = ?', (key,))
    else:
        conn.execute(
            'INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
            (key, value)
        )
    conn.commit()
    conn.close()
