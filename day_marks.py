
import json
from datetime import date as date_cls, timedelta

import qr_judge
import schedule
import storage

ROLES = {'wake': 'qr_wake_node_id', 'sleep': 'qr_sleep_node_id'}
NAMES = {'wake': 'Wake time', 'sleep': 'Bedtime'}
DAY = 1440


def clock(minute):
    return '%02d:%02d' % divmod(minute % DAY, 60)


def minute_of(role, hhmm):
    ''
    m = qr_judge._hhmm_min(hhmm)
    return m + DAY if role == 'sleep' and m < DAY // 2 else m


def linked(role):
    node_id = storage._memo(('day_marks', 'settings'), storage.get_settings).get(ROLES[role])
    if not node_id:
        return None
    nodes = storage._memo(('day_marks', 'nodes'), storage.qr_get_nodes)
    return next((n for n in nodes if str(n['id']) == str(node_id)), None)


def roles_of(node_id):
    s = storage.get_settings()
    return [r for r, key in ROLES.items() if str(s.get(key) or '') == str(node_id)]


def _end(window):
    return qr_judge._hhmm_min(window[1]) + int(window[2] or 0) * DAY


def gate_week(node):
    ''
    def read():
        out, first = {}, date_cls.today() + timedelta(days=1)
        for i in range(14):
            d = first + timedelta(days=i)
            if d.weekday() not in out and qr_judge.applies_on(node, d.isoformat(), {}):
                out[d.weekday()] = qr_judge.resolve_window(node, d.isoformat(), override=False)
        return out
    return storage._memo(('day_marks', 'week', node['id']), read)


def usual(role):
    ''
    node = linked(role)
    mine = storage.day_mark_week(role)
    gate = {d: _end(w) for d, w in gate_week(node).items()} if node else {}
    out = {**mine, **gate} if node and node['active'] else {**gate, **mine}
    if not out:
        return {}
    return {d: next(out[(d - back) % 7] for back in range(7) if (d - back) % 7 in out) for d in range(7)}


def governed(node, ymd):
    ''
    if not node:
        return None
    if storage.qr_sealed_window(node['id'], ymd):
        return node
    then = storage.qr_node_as_of(node, ymd)
    if not then or storage.falsy(then.get('active', 1)):
        return None
    ov = storage.qr_get_override(node['id'], ymd) or {}
    return then if ov.get('skipped') or qr_judge.applies_on(then, ymd, ov) else None


def on(role, ymd):
    ''
    node = linked(role)
    gate = governed(node, ymd)
    if gate:
        if (storage.qr_get_override(node['id'], ymd) or {}).get('hidden'):
            return None
        return {'by': 'gate', 'node_id': node['id'], 'label': node['label'],
                'minute': _end(qr_judge.resolve_window(gate, ymd))}
    week = usual(role)
    if not week:
        return None
    normal = week[date_cls.fromisoformat(ymd).weekday()]
    at = storage.day_mark_on(role, ymd)
    if at is None and node:
        ov = storage.qr_get_override(node['id'], ymd)
        at = _end(qr_judge.resolve_window(node, ymd, ov)) if ov else None
    return {'by': 'marker', 'node_id': node['id'] if node else None, 'usual': normal,
            'minute': normal if at is None else at, 'moved': at is not None and at != normal}


def day(ymd):
    return {role: on(role, ymd) for role in ROLES}


def summary():
    out = {}
    for role in ROLES:
        node, week = linked(role), usual(role)
        out[role] = {'usual': [week[d] for d in range(7)] if week else None,
                     'gate': node and {'id': node['id'], 'label': node['label'], 'active': bool(node['active'])},
                     'gate_days': sorted(gate_week(node)) if node and node['active'] else []}
    return out


def take(role, node):
    ''
    week = usual(role)
    if week:
        storage.set_day_mark_week(role, week)


def take_days(role, node):
    ''
    today = date_cls.today().isoformat()
    for ov in storage.qr_overrides_from(node['id'], today):
        if storage.day_mark_on(role, ov['date']) is None or governed(node, ov['date']):
            storage.set_day_mark_on(role, ov['date'], _end(qr_judge.resolve_window(node, ov['date'], ov)))


def give(role, node):
    ''
    week, runs = usual(role), gate_week(node)
    if not week or not runs or not node.get('source_uid'):
        return
    resolve, _ = storage.schedule_resolver()
    if any(_end(w) != week[d] for d, w in runs.items()) and schedule.weekly_rows(resolve(node['source_uid']), resolve):
        moved = {d: _ending_at(w, week[d]) for d, w in runs.items()}
        uid = storage.gate_source_from_week(moved)
        storage.qr_write_node(node['id'], dict(storage.qr_windows_from_source(uid), source_uid=uid))
        node = next(n for n in storage.qr_get_nodes() if n['id'] == node['id'])
    for ymd, minute in storage.day_marks_from(role, date_cls.today().isoformat()).items():
        ov = storage.qr_get_override(node['id'], ymd)
        if not qr_judge.applies_on(node, ymd, dict(ov, skipped=0) if ov else {}):
            continue
        if storage.qr_judgment_exists(node['id'], ymd) or storage.qr_sealed_window(node['id'], ymd):
            continue
        storage.qr_set_override(node['id'], ymd, *_ending_at(qr_judge.resolve_window(node, ymd), minute))
        storage.drop_day_mark_on(role, ymd)


def _ending_at(window, end):
    ''
    start, was = qr_judge._hhmm_min(window[0]), _end(window)
    start = min(max(start + end - was, 0, end - DAY), end, DAY - 5)
    return clock(start), clock(end), end // DAY


def before_change(node_id, fields=None):
    ''
    roles = roles_of(node_id)
    node = roles and next((n for n in storage.qr_get_nodes() if n['id'] == node_id), None)
    if not node:
        return
    for role in roles:
        if fields is None:
            unlink(role)
        elif 'active' in fields and storage.falsy(fields['active']) and node['active']:
            take(role, node)
        elif 'active' in fields and not storage.falsy(fields['active']) and not node['active']:
            give(role, node)


def after_change(node_id, fields):
    ''
    if not {'source_uid', 'window_start', 'window_end', 'window_end_offset_days', 'weekly_windows',
            'days_of_week'} & set(fields):
        return
    for role in roles_of(node_id):
        node = linked(role)
        mine = storage.day_mark_week(role)
        if node and not node['active'] and mine:
            storage.set_day_mark_week(role, {**mine, **{d: _end(w) for d, w in gate_week(node).items()}})


def unlink(role):
    node = linked(role)
    if node:
        take(role, node)
        take_days(role, node)
    storage.set_setting(ROLES[role], None)


def link(role, node_id):
    ''
    if str(node_id or '') == str(storage.get_settings().get(ROLES[role]) or ''):
        return
    unlink(role)
    if node_id:
        storage.set_setting(ROLES[role], str(node_id))
        node = linked(role)
        for ymd in storage.day_marks_from(role, date_cls.today().isoformat()):
            if governed(node, ymd):
                storage.drop_day_mark_on(role, ymd)


def clear(role):
    storage.set_setting(ROLES[role], None)
    storage.clear_day_mark(role)
