import json
import os
import re
import sqlite3
from datetime import date as date_cls

import schedule

from .base import DB_PATH, _new_uid
from .dated import _pendings
from .areas import FILED_TABLES, filing_updates
from .recurring import RRULE_EPOCH
from .gates import _window_duration


def _migrate_project_to_area(conn):
    tables = {r['name'] for r in
              conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    if 'project' in tables and 'area' not in tables:
        conn.execute('ALTER TABLE project RENAME TO area')
        conn.commit()
    for t in ('inbox_item', 'recurring_block', 'recurring_task', 'monthly_project_status'):
        if t not in tables:
            continue
        cols = {r['name'] for r in conn.execute(f'PRAGMA table_info({t})')}
        if 'project_id' in cols and 'area_id' not in cols:
            conn.execute(f'ALTER TABLE {t} RENAME COLUMN project_id TO area_id')
            conn.commit()
    if 'inbox_item' in tables:
        cols = {r['name'] for r in conn.execute('PRAGMA table_info(inbox_item)')}
        if 'parent_id' in cols and 'project_id' not in cols:
            conn.execute('ALTER TABLE inbox_item RENAME COLUMN parent_id TO project_id')
            conn.commit()


def _split_qr_tags(conn):
    if not conn.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' "
                        "AND name = 'qr_tag'").fetchone():
        return
    cols = {r['name'] for r in conn.execute('PRAGMA table_info(qr_tag)')}
    rows = [dict(r) for r in conn.execute('SELECT * FROM qr_tag ORDER BY id')]
    by_uid = {}
    for r in rows:
        uid = (r['uid'] or '').upper()
        t = by_uid.get(uid)
        if t is None:
            by_uid[uid] = {'label': r['label'], 'last_counter': r['last_counter'],
                           'last_tap_at': r['last_tap_at'], 'created_at': r['created_at']}
            continue
        t['last_counter'] = max(t['last_counter'], r['last_counter'])
        if (r['last_tap_at'] or '') > (t['last_tap_at'] or ''):
            t['last_tap_at'] = r['last_tap_at']
    ids = {}
    for uid, t in by_uid.items():
        cur = conn.execute(
            'INSERT INTO nfc_tag (label, uid, last_counter, last_tap_at, created_at) '
            'VALUES (?,?,?,?,?)',
            (t['label'], uid, t['last_counter'], t['last_tap_at'], t['created_at']))
        ids[uid] = cur.lastrowid
    for r in rows:
        conn.execute(
            'INSERT INTO qr_gate_tag (id, node_id, tag_id, days_of_week, active, created_at) '
            'VALUES (?,?,?,?,?,?)',
            (r['id'], r['node_id'], ids[(r['uid'] or '').upper()],
             r['days_of_week'] if 'days_of_week' in cols else None,
             r['active'], r['created_at']))
    conn.execute('DROP TABLE qr_tag')
    conn.commit()


def _add_filing_columns(conn):
    for t in FILED_TABLES:
        cols = {r['name'] for r in conn.execute(f'PRAGMA table_info({t})')}
        if 'domain_id' not in cols:
            conn.execute(f'ALTER TABLE {t} ADD COLUMN domain_id INTEGER')
    conn.commit()
    sql = conn.execute("SELECT sql FROM sqlite_master WHERE type = 'table' "
                       "AND name = 'recurring_task'").fetchone()['sql']
    if re.search(r'area_id\s+INTEGER\s+NOT NULL', sql):
        cols = ', '.join(r['name'] for r in conn.execute('PRAGMA table_info(recurring_task)'))
        new = re.sub(r'(area_id\s+INTEGER)\s+NOT NULL', r'\1', sql, count=1)
        new = re.sub(r'CREATE TABLE\s+(IF NOT EXISTS\s+)?"?recurring_task"?',
                     'CREATE TABLE recurring_task_new', new, count=1)
        conn.execute(new)
        conn.execute(f'INSERT INTO recurring_task_new ({cols}) SELECT {cols} FROM recurring_task')
        conn.execute('DROP TABLE recurring_task')
        conn.execute('ALTER TABLE recurring_task_new RENAME TO recurring_task')
        conn.commit()


def _dissolve_domain_generals(conn):
    if conn.execute("SELECT 1 FROM setting WHERE key = 'domain_generals_dissolved'").fetchone():
        return
    cols = {r['name'] for r in conn.execute('PRAGMA table_info(area)')}
    flag = 'is_domain_default = 1 OR is_default = 1' if 'is_domain_default' in cols         else 'is_default = 1'
    moved = 0
    for g in conn.execute(f'SELECT id, domain_id FROM area WHERE {flag}').fetchall():
        for t in FILED_TABLES:
            moved += conn.execute(
                f'UPDATE {t} SET domain_id = ?, area_id = NULL WHERE area_id = ?',
                (g['domain_id'], g['id'])).rowcount
        held = any(conn.execute(f'SELECT 1 FROM {t} WHERE area_id = ? LIMIT 1',
                                (g['id'],)).fetchone()
                   for t in ('routine_item', 'monthly_project_status'))
        if held:
            conn.execute('UPDATE area SET is_default = 0 WHERE id = ?', (g['id'],))
            if 'is_domain_default' in cols:
                conn.execute('UPDATE area SET is_domain_default = 0 WHERE id = ?', (g['id'],))
        else:
            conn.execute('DELETE FROM area WHERE id = ?', (g['id'],))
    conn.execute("INSERT OR REPLACE INTO setting (key, value) VALUES "
                 "('domain_generals_dissolved', datetime('now','localtime'))")
    conn.commit()
    if moved:
        print('filing: %d row(s) moved from general areas onto their domains' % moved)


def _migrate_time_presets(conn):
    cols = [r[1] for r in conn.execute('PRAGMA table_info(tag_time)').fetchall()]
    if 'preset_id' not in cols:
        return
    presets = conn.execute('SELECT * FROM time_preset').fetchall()
    mapping = {}
    for p in presets:
        uid = _new_uid('rule')
        mapping[p['id']] = uid
        start_time = p['start_time'] or '00:00'
        anchor = p['dtstart'] or RRULE_EPOCH.isoformat()
        rules = schedule.rules_from_rrule(p['rrule'])
        conn.execute(
            'INSERT INTO schedule_source (uid, kind, title, start, duration,'
            ' recurrence_rules, ends) VALUES (?, ?, ?, ?, ?, ?, ?)',
            (uid, 'rule', p['name'], f'{anchor[:10]}T{start_time}:00',
             _window_duration(p['start_time'], p['end_time']),
             json.dumps(rules), None))
    conn.execute('''
        CREATE TABLE IF NOT EXISTS tag_time_new (
            tag        TEXT PRIMARY KEY,
            source_uid TEXT NOT NULL REFERENCES schedule_source(uid)
        )''')
    for row in conn.execute('SELECT tag, preset_id FROM tag_time').fetchall():
        uid = mapping.get(row['preset_id'])
        if uid:
            conn.execute('INSERT OR REPLACE INTO tag_time_new (tag, source_uid)'
                         ' VALUES (?, ?)', (row['tag'], uid))
    conn.execute('DROP TABLE tag_time')
    conn.execute('ALTER TABLE tag_time_new RENAME TO tag_time')
    conn.commit()


def _repair_time_preset_conversion(conn):
    try:
        presets = conn.execute('SELECT * FROM time_preset').fetchall()
    except sqlite3.OperationalError:
        return
    for p in presets:
        want_rules = json.dumps(schedule.rules_from_rrule(p['rrule']))
        rows = conn.execute(
            'SELECT * FROM schedule_source WHERE kind = ? AND title IS ?'
            ' AND recurrence_rules = ?', ('rule', p['name'], want_rules)).fetchall()
        if len(rows) != 1:
            continue
        row = rows[0]
        anchor = p['dtstart'] or RRULE_EPOCH.isoformat()
        want_start = f"{anchor[:10]}T{p['start_time'] or '00:00'}:00"
        want_duration = _window_duration(p['start_time'], p['end_time'])
        same_time = row['start'][11:16] == (p['start_time'] or '00:00')
        date_ok = row['start'][:10] == want_start[:10] or not p['dtstart']
        if not (same_time and date_ok):
            continue
        if row['start'] == want_start and row['duration'] == want_duration:
            continue
        conn.execute('UPDATE schedule_source SET start = ?, duration = ? WHERE uid = ?',
                     (want_start, want_duration, row['uid']))
    conn.commit()


_UTC_SHAPE = "%_-__-__ __:__:__"


def _migrate_utc_stamps(conn):
    if conn.execute("SELECT value FROM setting WHERE key = 'utc_stamps_localised'"
                    ).fetchone():
        return
    pairs = []
    for r in conn.execute(
            "SELECT name, sql FROM sqlite_master WHERE type='table'").fetchall():
        for line in (r['sql'] or '').splitlines():
            if 'datetime(' in line and "'now'" in line and 'DEFAULT' in line:
                pairs.append((r['name'], line.strip().split()[0]))
    moved = 0
    for table, col in pairs:
        try:
            cur = conn.execute(
                f'''UPDATE "{table}" SET {col} = datetime({col}, 'localtime')
                    WHERE {col} LIKE ? AND length({col}) = 19''', (_UTC_SHAPE,))
            moved += cur.rowcount or 0
        except sqlite3.OperationalError:
            continue
    conn.execute(
        "INSERT OR REPLACE INTO setting (key, value) VALUES ('utc_stamps_localised', ?)",
        (f'{date_cls.today().isoformat()}: {moved} stamp(s) UTC->local '
         f'across {len(pairs)} column(s)',))
    conn.commit()
    if moved:
        print(f'timezone: localised {moved} UTC stamp(s) written before the '
              f'DEFAULTs were fixed')


def _retire_operating_experiments(conn):
    if conn.execute("SELECT value FROM setting WHERE key = 'operating_experiments_retired'"
                    ).fetchone():
        return
    dump = {}
    for table in ('experiment', 'monthly_experiment_verdict'):
        try:
            dump[table] = [dict(r) for r in conn.execute(f'SELECT * FROM "{table}"').fetchall()]
        except sqlite3.OperationalError:
            continue
    rows = sum(len(v) for v in dump.values())
    where = ''
    if rows:
        where = os.path.join(os.path.dirname(os.path.abspath(DB_PATH)),
                             'retired-operating-experiments.json')
        with open(where, 'w', encoding='utf-8') as f:
            json.dump(dump, f, indent=2, ensure_ascii=False)
        print(f'retired the operating-experiment schema: {rows} row(s) -> {where}')
    for table in ('monthly_experiment_verdict', 'experiment'):
        conn.execute(f'DROP TABLE IF EXISTS "{table}"')
    conn.execute(
        "INSERT OR REPLACE INTO setting (key, value) VALUES ('operating_experiments_retired', ?)",
        (f'{date_cls.today().isoformat()}: dropped experiment + '
         f'monthly_experiment_verdict, {rows} row(s)'
         + (f' archived to {where}' if rows else ', none to archive'),))
    conn.commit()


def _migrate_easing_pendings(conn):
    try:
        rows = conn.execute('SELECT * FROM qr_pending_change').fetchall()
    except sqlite3.OperationalError:
        rows = []
    for r in rows:
        conn.execute(
            '''INSERT OR IGNORE INTO easing_pending (kind, row_id, field, value, apply_at)
               VALUES (?,?,?,?,?)''',
            ('gate', r['node_id'], r['field'], json.dumps(r['new_value']),
             r['apply_at']))
    if rows:
        conn.execute('DELETE FROM qr_pending_change')
    for table in ('flow', 'flow_step'):
        try:
            live = conn.execute(
                f'SELECT id, pending FROM {table} WHERE pending IS NOT NULL').fetchall()
        except sqlite3.OperationalError:
            continue
        for r in live:
            for pnd in _pendings(r['pending']):
                conn.execute(
                    '''INSERT OR IGNORE INTO easing_pending
                         (kind, row_id, field, value, apply_at)
                       VALUES (?,?,?,?,?)''',
                    (table, r['id'], pnd.get('field'),
                     json.dumps(pnd.get('value')), pnd.get('apply_at')))
            conn.execute(f'UPDATE {table} SET pending = NULL WHERE id = ?', (r['id'],))
    conn.commit()


def _flatten_subareas(conn):
    rows = conn.execute('SELECT id, type, parent_id FROM area '
                        'ORDER BY position IS NULL, position, name').fetchall()
    if not any(r['parent_id'] for r in rows):
        return
    ids = [r['id'] for r in rows if r['type'] == 'standard']
    general = conn.execute("SELECT value FROM setting WHERE key = 'general_area_position'").fetchone()
    if general:
        ids.insert(min(int(general['value']), len(ids)), 0)
    inside = {r['id']: r['parent_id'] for r in rows}
    order = []

    def place(id):
        if id in order:
            return
        order.append(id)
        for sub in ids:
            if id and inside.get(sub) == id:
                place(sub)
    for id in ids:
        if inside.get(id) not in ids:
            place(id)
    for id in ids:
        place(id)
    if 0 in order:
        conn.execute("UPDATE setting SET value = ? WHERE key = 'general_area_position'",
                     (str(order.index(0)),))
        order.remove(0)
    for n, id in enumerate(order):
        conn.execute('UPDATE area SET position = ? WHERE id = ?', (n, id))
    conn.execute('UPDATE area SET parent_id = NULL')
    conn.commit()


ROUTINE_KIND_LABELS = {
    'metrics': 'Metrics', 'journal_night': 'Nightly journal',
    'daily_contexts': 'Today’s contexts', 'social_spec': 'Social spec',
    'social_dose': 'Social dose', 'study_plan': 'Plan the hours',
    'study_hours': 'Hours worked', 'checklist': 'Checklist',
}


def _routines_to_lists(conn):
    if conn.execute(
            "SELECT value FROM setting WHERE key = 'routines_to_lists'").fetchone():
        return
    lists = steps = 0
    for f in conn.execute('SELECT * FROM flow ORDER BY position, id').fetchall():
        f = dict(f)
        pos = conn.execute(
            'SELECT COALESCE(MAX(position), 0) + 1 AS p FROM ref_list').fetchone()['p']
        root = conn.execute('INSERT INTO ref_list (name, position) VALUES (?, ?)',
                            (f['name'] or 'Routine', pos)).lastrowid
        lists += 1
        target, item_pos, child_pos = root, 0, 0
        for st in conn.execute(
                'SELECT * FROM flow_step WHERE flow_id = ? ORDER BY position, id',
                (f['id'],)).fetchall():
            st = dict(st)
            kind = st.get('kind') or 'text'
            text = (st.get('content') or '').strip()
            if kind == 'crm_fill':
                continue
            if kind == 'header':
                child_pos += 1
                target = conn.execute(
                    'INSERT INTO ref_list (name, position, parent_id) VALUES (?, ?, ?)',
                    (text or 'Section', child_pos, root)).lastrowid
                lists += 1
                item_pos = 0
                continue
            text = text or ROUTINE_KIND_LABELS.get(kind) or kind
            if st.get('ref_list_id'):
                named = conn.execute('SELECT name FROM ref_list WHERE id = ?',
                                     (st['ref_list_id'],)).fetchone()
                if named:
                    text = '%s (list: %s)' % (text, named['name'])
            item_pos += 1
            conn.execute(
                'INSERT INTO ref_item (list_id, content, done, position) VALUES (?, ?, 0, ?)',
                (target, text, item_pos))
            steps += 1
        if f.get('as_task'):
            fl = filing_updates(f.get('area_id'), f.get('domain_id'))
            task = conn.execute(
                """INSERT INTO recurring_task (name, area_id, domain_id, kind, days_of_week,
                                               interval, anchor_date, spawn)
                   VALUES (?, ?, ?, 'weekly', ?, 1, ?, 'item')""",
                (f['name'] or 'Routine', fl['area_id'], fl['domain_id'],
                 f.get('days_of_week') or '0123456',
                 date_cls.today().isoformat())).lastrowid
            conn.execute(
                """UPDATE inbox_item SET recurring_task_id = ?
                   WHERE flow_id = ? AND recurring_task_id IS NULL""", (task, f['id']))
    conn.execute('UPDATE inbox_item SET flow_id = NULL WHERE flow_id IS NOT NULL')
    conn.execute(
        "INSERT OR REPLACE INTO setting (key, value) VALUES ('routines_to_lists', ?)",
        (date_cls.today().isoformat(),))
    conn.commit()
    if lists:
        print('routines: %d list(s), %d item(s) - routines are lists now' % (lists, steps))


HORIZON_DOC_KEYS = ('horizon_areas', 'horizon_goals')


def horizon_html_to_markdown(html):
    from html.parser import HTMLParser
    lines, cur = [], []
    marks = {'b': '**', 'strong': '**', 'i': '*', 'em': '*', 's': '~~', 'strike': '~~', 'del': '~~'}

    def end_line(prefix=''):
        text = ''.join(cur).strip()
        cur.clear()
        if text:
            lines.append(prefix + text)

    class P(HTMLParser):
        in_li = False

        def handle_starttag(self, tag, attrs):
            if tag in ('p', 'div', 'li', 'ul', 'ol') or tag[:1] == 'h' and tag[1:].isdigit():
                end_line('- ' if self.in_li else '')
                self.in_li = tag == 'li'
            elif tag == 'br':
                end_line('- ' if self.in_li else '')
            elif tag in marks:
                cur.append(marks[tag])

        def handle_endtag(self, tag):
            if tag == 'li':
                end_line('- ')
                self.in_li = False
            elif tag[:1] == 'h' and tag[1:].isdigit():
                end_line('#' * int(tag[1:]) + ' ')
            elif tag in ('p', 'div'):
                end_line()
            elif tag in marks:
                cur.append(marks[tag])

        def handle_data(self, data):
            cur.append(data.replace('\xa0', ' '))

    p = P(convert_charrefs=True)
    p.feed(html)
    p.close()
    end_line()
    out = []
    for line in lines:
        if line.startswith('#') and out:
            out.append('')
        out.append(line)
    return '\n'.join(out)


def _horizon_docs_to_markdown(conn):
    if conn.execute("SELECT value FROM setting WHERE key = 'horizon_docs_markdown'").fetchone():
        return
    done = 0
    for key in HORIZON_DOC_KEYS:
        row = conn.execute('SELECT value FROM setting WHERE key = ?', (key,)).fetchone()
        if row and row['value'] and '<' in row['value']:
            conn.execute('UPDATE setting SET value = ? WHERE key = ?',
                         (horizon_html_to_markdown(row['value']), key))
            done += 1
    conn.execute(
        "INSERT OR REPLACE INTO setting (key, value) VALUES ('horizon_docs_markdown', ?)",
        (date_cls.today().isoformat(),))
    conn.commit()
    if done:
        print('horizons: %d document(s) are markdown now' % done)


def _lists_to_files(conn):
    if conn.execute("SELECT value FROM setting WHERE key = 'lists_to_files'").fetchone():
        return
    dirs = moved = 0
    parents = [r['parent_id'] for r in conn.execute(
        'SELECT DISTINCT parent_id FROM ref_list WHERE parent_id IS NOT NULL').fetchall()]
    for pid in parents:
        row = conn.execute('SELECT name FROM ref_list WHERE id = ?', (pid,)).fetchone()
        if not row:
            continue
        conn.execute("UPDATE ref_list SET kind = 'dir' WHERE id = ?", (pid,))
        dirs += 1
        if conn.execute('SELECT 1 FROM ref_item WHERE list_id = ?', (pid,)).fetchone():
            keep = conn.execute(
                "INSERT INTO ref_list (name, position, parent_id, kind) VALUES (?, 0, ?, 'list')",
                (row['name'], pid)).lastrowid
            moved += conn.execute('UPDATE ref_item SET list_id = ? WHERE list_id = ?',
                                  (keep, pid)).rowcount
    conn.execute(
        "INSERT OR REPLACE INTO setting (key, value) VALUES ('lists_to_files', ?)",
        (date_cls.today().isoformat(),))
    conn.commit()
    if dirs:
        print('lists: %d list(s) became directories, %d item(s) moved into a list inside' % (dirs, moved))


def _ref_items_to_todos(conn):
    if conn.execute("SELECT value FROM setting WHERE key = 'ref_items_to_todos'").fetchone():
        return
    rows = conn.execute(
        """SELECT it.* FROM ref_item it JOIN ref_list l ON l.id = it.list_id
           WHERE it.done = 0 AND l.kind = 'list'
           ORDER BY it.list_id, it.position, it.id""").fetchall()
    for r in rows:
        conn.execute(
            """INSERT INTO inbox_item (content, status, list_id, captured_at)
               VALUES (?, 'active', ?, ?)""", (r['content'], r['list_id'], r['created_at']))
        conn.execute('DELETE FROM ref_item WHERE id = ?', (r['id'],))
    conn.execute(
        "INSERT OR REPLACE INTO setting (key, value) VALUES ('ref_items_to_todos', ?)",
        (date_cls.today().isoformat(),))
    conn.commit()
    if rows:
        print('lists: %d item(s) are to-dos now' % len(rows))
