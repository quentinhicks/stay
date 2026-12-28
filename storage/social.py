import json

from .base import get_conn
from .settings import get_settings
from .items import create_inbox_item, delete_inbox_item, get_inbox_items_like, update_inbox_item


SOCIAL_ENABLED = False

SOCIAL_ITEM_PREFIX = 'Social plan: '


def sync_social_spec_items(date):
    existing = get_inbox_items_like(SOCIAL_ITEM_PREFIX + '%', date)
    labels = []
    for spec in (get_social_day(date)['specs'] if SOCIAL_ENABLED else []):
        who = spec.get('person') or ''
        opener = (spec.get('opener') or '').strip()
        labels.append((SOCIAL_ITEM_PREFIX
                       + (', '.join(x for x in [who, opener] if x) or 'run the spec'))[:120])
    for row, label in zip(existing, labels):
        if row['content'] != label:
            update_inbox_item(row['id'], content=label)
    for label in labels[len(existing):]:
        item = create_inbox_item(label, 'active', None, None, '5m')
        update_inbox_item(item['id'], deadline=date)
    for row in existing[len(labels):]:
        delete_inbox_item(row['id'])


SOCIAL_ACTIONS = [
    ('Responding/processing texts/comms the moment I receive them', 'responsive', 5, 2, 0, 0, 1),
    ('Meaningful reply to a post/story', 'responsive', 2, 2, 0, 0, 0),
    ("Replying to someone's story", 'responsive', 3, 2, 0, 0, 0),
    ("Replying to someone's post", 'responsive', 3, 2, 0, 0, 0),
    ('Attend an event you were invited to', 'responsive', 4, 2, 0, 0, 0),
    ('Say yes to a spontaneous invite', 'responsive', 4, 3, 0, 0, 0),
    ('"Thought of you" meme/link', 'initiating', 2, 3, 0, 1, 0),
    ('Check-in text to a friend', 'initiating', 3, 3, 0, 1, 0),
    ('Voice memo (you start it)', 'initiating', 3, 3, 0, 1, 0),
    ('Call/video you initiate', 'initiating', 3, 3, 0, 1, 0),
    ('Follow up with someone new you met', 'initiating', 4, 4, 0, 1, 0),
    ('Suggest a specific plan', 'initiating', 4, 4, 0, 1, 0),
    ('Introduce yourself to a new person', 'initiating', 4, 4, 0, 1, 0),
    ('Reschedule instead of canceling', 'initiating', 4, 4, 0, 1, 0),
    ('Ask for help or a favor', 'initiating', 4, 4, 0, 1, 0),
    ('Ask an acquaintance to hang 1:1', 'initiating', 4, 5, 0, 1, 0),
    ('Reach out to a lapsed friend', 'initiating', 5, 5, 0, 1, 0),
    ('Tell someone they matter to you', 'depth', 4, 4, 0, 1, 0),
    ('Share something genuinely vulnerable', 'depth', 5, 4, 0, 0, 0),
    ("Have the honest conversation you've avoided", 'depth', 5, 5, 0, 1, 0),
    ('Introduce two people to each other', 'structural', 4, 3, 1, 1, 0),
    ('Return to a recurring thing', 'structural', 5, 2, 1, 0, 0),
    ('Join a recurring group/class/club', 'structural', 5, 4, 1, 1, 0),
    ('Organize a group outing (one-off)', 'structural', 5, 5, 0, 1, 0),
    ('Host a small gathering (one-off)', 'structural', 5, 5, 0, 1, 0),
    ('Start/host a standing (recurring) hangout', 'structural', 5, 5, 1, 1, 0),
    ('Repost a reel to your story', 'broadcast', 2, 2, 0, 0, 0),
    ('Post on your close friends story', 'broadcast', 3, 3, 0, 0, 0),
    ('Post on your story', 'broadcast', 3, 4, 0, 0, 0),
    ('Post a feed post', 'broadcast', 5, 5, 0, 0, 0),
]


def _social_points(value, effort, structural):
    p = max(1, value * effort)
    if structural:
        p = round(p * 1.5)
    return int(p)


def _seed_social_actions(conn):
    for i, (label, cat, val, eff, struct, init, once) in enumerate(SOCIAL_ACTIONS):
        conn.execute(
            '''INSERT OR IGNORE INTO social_action
               (label, category, value, effort, structural, initiation, once_per_day,
                points, sort_order)
               VALUES (?,?,?,?,?,?,?,?,?)''',
            (label, cat, val, eff, struct, init, once,
             _social_points(val, eff, struct), i)
        )
    for label, _c, _v, _e, _s, _i, once in SOCIAL_ACTIONS:
        if once:
            conn.execute('UPDATE social_action SET once_per_day = 1 WHERE label = ?', (label,))


def get_social_actions(include_inactive=False):
    conn = get_conn()
    q = 'SELECT * FROM social_action'
    if not include_inactive:
        q += ' WHERE active = 1'
    q += ' ORDER BY sort_order'
    rows = conn.execute(q).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def log_social_interaction(data):
    conn = get_conn()
    action = conn.execute(
        'SELECT points, once_per_day FROM social_action WHERE id = ?', (data['action_id'],)
    ).fetchone()
    if not action:
        conn.close()
        return None
    if action['once_per_day']:
        dupe = conn.execute(
            'SELECT * FROM social_log WHERE action_id = ? AND date = ?',
            (data['action_id'], data['date'])
        ).fetchone()
        if dupe:
            conn.close()
            return dict(dupe)
    cur = conn.execute(
        '''INSERT INTO social_log (action_id, date, points, person_id, note, source)
           VALUES (?,?,?,?,?,?)''',
        (data['action_id'], data['date'], action['points'], data.get('person_id'),
         data.get('note', ''), data.get('source', 'desktop'))
    )
    lid = cur.lastrowid
    conn.commit()
    row = conn.execute('SELECT * FROM social_log WHERE id = ?', (lid,)).fetchone()
    conn.close()
    return dict(row)


def social_points_for_date(date):
    conn = get_conn()
    row = conn.execute(
        'SELECT COALESCE(SUM(points), 0) AS total FROM social_log WHERE date = ?', (date,)
    ).fetchone()
    conn.close()
    return row['total']


def get_social_log(date):
    conn = get_conn()
    rows = conn.execute(
        '''SELECT sl.*, sa.label, sa.category FROM social_log sl
           JOIN social_action sa ON sa.id = sl.action_id
           WHERE sl.date = ? ORDER BY sl.created_at''', (date,)
    ).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def delete_social_log(id):
    conn = get_conn()
    conn.execute('DELETE FROM social_log WHERE id = ?', (id,))
    conn.commit()
    conn.close()


def update_social_action(id, data):
    conn = get_conn()
    row = conn.execute('SELECT * FROM social_action WHERE id = ?', (id,)).fetchone()
    if not row:
        conn.close()
        return None
    a = dict(row)
    val = data.get('value', a['value'])
    eff = data.get('effort', a['effort'])
    struct = data.get('structural', a['structural'])
    active = data.get('active', a['active'])
    conn.execute(
        'UPDATE social_action SET value=?, effort=?, structural=?, active=?, points=? WHERE id=?',
        (val, eff, struct, active, _social_points(val, eff, struct), id)
    )
    conn.commit()
    row = conn.execute('SELECT * FROM social_action WHERE id = ?', (id,)).fetchone()
    conn.close()
    return dict(row)


def social_bank(floor):
    conn = get_conn()
    row = conn.execute(
        '''SELECT COALESCE(SUM(surplus), 0) AS bank FROM (
               SELECT MAX(0, SUM(points) - ?) AS surplus
               FROM social_log GROUP BY date
           )''', (floor,)
    ).fetchone()
    conn.close()
    return row['bank']


def social_history(since):
    conn = get_conn()
    rows = conn.execute(
        'SELECT date, SUM(points) AS total FROM social_log WHERE date >= ? GROUP BY date',
        (since,)
    ).fetchall()
    conn.close()
    return {r['date']: r['total'] for r in rows}


SOCIAL_AXES = {
    'warmth': ['warm — spoke <14d ago', 'cool — 14–90d', 'cold — 90d+ / never'],
    'medium': ['text / DM', 'voice memo', 'call', 'in person'],
    'ask': ['no ask — share / thought-of-you', 'check-in / question',
            'favor / help ask', 'concrete plan proposal', '1:1 hang ask'],
    'audience': ['close friends', 'story', 'feed post', 'public / unfamiliar'],
    'disclosure': ['repost / meme', 'original opinion', 'personal / vulnerable'],
    'micro': ['say hi (acquaintance)', 'start a conversation', 'stay past role end'],
}

SOCIAL_FAMILY_AXES = {
    'directed': ['warmth', 'medium', 'ask'],
    'broadcast': ['audience', 'disclosure'],
    'micro': ['micro'],
}


def _seed_social_axes(conn):
    for axis, labels in SOCIAL_AXES.items():
        for i, label in enumerate(labels):
            conn.execute(
                'INSERT OR IGNORE INTO social_axis_level (axis, label, position) VALUES (?, ?, ?)',
                (axis, label, i))


def get_social_levels():
    conn = get_conn()
    rows = conn.execute(
        'SELECT * FROM social_axis_level ORDER BY axis, position').fetchall()
    conn.close()
    return [dict(r) for r in rows]


def set_social_level_rating(id, rating):
    conn = get_conn()
    conn.execute('UPDATE social_axis_level SET rating = ? WHERE id = ?', (rating, id))
    conn.commit()
    row = conn.execute('SELECT * FROM social_axis_level WHERE id = ?', (id,)).fetchone()
    conn.close()
    return dict(row) if row else None


def social_price(family, levels):
    axes = SOCIAL_FAMILY_AXES.get(family)
    if not axes:
        return None
    conn = get_conn()
    total = 0
    for axis in axes:
        lid = (levels or {}).get(axis)
        if not lid:
            conn.close()
            return None
        row = conn.execute(
            'SELECT rating FROM social_axis_level WHERE id = ? AND axis = ?',
            (lid, axis)).fetchone()
        if not row or row['rating'] is None:
            conn.close()
            return None
        total += row['rating']
    conn.close()
    return total


def get_social_anchor():
    raw = get_settings().get('social_anchor')
    try:
        anchor = json.loads(raw) if raw else None
    except ValueError:
        anchor = None
    return anchor if isinstance(anchor, dict) else None


def get_social_d():
    anchor = get_social_anchor()
    if not anchor:
        return None
    return social_price('directed', anchor)


def get_social_day(date):
    conn = get_conn()
    specs = [dict(r) for r in conn.execute(
        'SELECT * FROM social_spec WHERE date = ? ORDER BY id', (date,)).fetchall()]
    reps = [dict(r) for r in conn.execute(
        'SELECT * FROM social_rep WHERE date = ? ORDER BY id', (date,)).fetchall()]
    conn.close()
    for s in specs:
        s['levels'] = json.loads(s['levels'] or '{}')
    for r in reps:
        r['levels'] = json.loads(r['levels'] or '{}')
    d = get_social_d()
    total = sum(r['price'] for r in reps)
    spec_total = sum(s['price'] for s in specs)
    return {
        'date': date, 'd': d, 'specs': specs, 'reps': reps, 'total': total,
        'specTotal': spec_total,
        'specOk': d is not None and spec_total >= d,
        'doseCleared': d is not None and total >= d,
    }


def add_social_spec(date, family, levels, person, opener, id=None, price=None):
    if price is None:
        price = social_price(family, levels)
    if price is None:
        return None
    conn = get_conn()
    cur = conn.execute('''INSERT INTO social_spec
                          (id, date, family, levels, person, opener, price)
                          VALUES (?, ?, ?, ?, ?, ?, ?)''',
                       (id, date, family, json.dumps(levels), person or '',
                        opener or '', price))
    conn.commit()
    row = conn.execute('SELECT * FROM social_spec WHERE id = ?',
                       (cur.lastrowid,)).fetchone()
    conn.close()
    out = dict(row)
    out['levels'] = json.loads(out['levels'] or '{}')
    return out


def delete_social_spec(id):
    conn = get_conn()
    row = conn.execute('SELECT date FROM social_spec WHERE id = ?', (id,)).fetchone()
    conn.execute('DELETE FROM social_spec WHERE id = ?', (id,))
    conn.commit()
    conn.close()
    return row['date'] if row else None


def add_social_rep(data):
    price = data.get('price')
    if price is None:
        price = social_price(data['family'], data.get('levels'))
    if price is None:
        return None
    conn = get_conn()
    if data.get('id'):
        conn.execute('''INSERT OR REPLACE INTO social_rep
                        (id, date, family, levels, price, planned, person, pre_rating)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?)''',
                     (data['id'], data['date'], data['family'],
                      json.dumps(data.get('levels') or {}), price,
                      1 if data.get('planned') else 0, data.get('person') or '',
                      data.get('pre_rating')))
        rep_id = data['id']
    else:
        cur = conn.execute('''INSERT INTO social_rep
                              (date, family, levels, price, planned, person, pre_rating)
                              VALUES (?, ?, ?, ?, ?, ?, ?)''',
                           (data['date'], data['family'],
                            json.dumps(data.get('levels') or {}), price,
                            1 if data.get('planned') else 0, data.get('person') or '',
                            data.get('pre_rating')))
        rep_id = cur.lastrowid
    conn.commit()
    row = conn.execute('SELECT * FROM social_rep WHERE id = ?', (rep_id,)).fetchone()
    conn.close()
    out = dict(row)
    out['levels'] = json.loads(out['levels'] or '{}')
    return out


def delete_social_rep(id):
    conn = get_conn()
    conn.execute('DELETE FROM social_rep WHERE id = ?', (id,))
    conn.commit()
    conn.close()
