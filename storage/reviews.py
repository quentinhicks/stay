import json
from datetime import date as date_cls, timedelta, timezone

from .base import get_conn
from .items import _DEFERRED


def _week_start(d=None):
    d = d or date_cls.today()
    return (d - timedelta(days=d.weekday())).isoformat()


def get_gtd_review(week_start_date=None):
    week = week_start_date or _week_start()
    conn = get_conn()
    row = conn.execute('SELECT * FROM gtd_review WHERE week_start_date = ?', (week,)).fetchone()
    if not row:
        conn.execute('INSERT INTO gtd_review (week_start_date) VALUES (?)', (week,))
        conn.commit()
        row = conn.execute('SELECT * FROM gtd_review WHERE week_start_date = ?', (week,)).fetchone()
    conn.close()
    out = dict(row)
    out['steps'] = json.loads(out['steps'] or '{}')
    return out


def finish_gtd_review(week_start_date, note=''):
    conn = get_conn()
    conn.execute('''UPDATE gtd_review SET completed_at = datetime('now','localtime'), note = ?
                    WHERE week_start_date = ?''', (note, week_start_date))
    conn.commit()
    conn.close()
    return get_gtd_review(week_start_date)


def get_gtd_review_counts():
    today = date_cls.today().isoformat()
    conn = get_conn()
    inbox = conn.execute(
        '''SELECT COUNT(*) n FROM inbox_item
           WHERE kind = 'item' AND status IS NULL
             AND (defer_until IS NULL OR defer_until <= ?)''', (today,)).fetchone()['n']
    someday = conn.execute(
        "SELECT COUNT(*) n FROM inbox_item WHERE kind = 'item' AND status = 'on_hold'").fetchone()['n']
    deferred = conn.execute(
        f'''SELECT COUNT(*) n FROM inbox_item i WHERE {_DEFERRED}''',
        (today,)).fetchone()['n']
    waiting_list = [dict(r) for r in conn.execute(
        '''SELECT i.id, i.content, i.captured_at, a.name AS area_name
           FROM inbox_item i LEFT JOIN area a ON a.id = i.area_id
           WHERE i.status = 'waiting'
           ORDER BY i.captured_at''').fetchall()]
    pushed_list = [dict(r) for r in conn.execute(
        '''SELECT i.id, i.content, i.pushed, a.name AS area_name
           FROM inbox_item i LEFT JOIN area a ON a.id = i.area_id
           WHERE i.status = 'active' AND i.pushed >= 3
           ORDER BY i.pushed DESC, i.content''').fetchall()]
    project_rows = [dict(r) for r in conn.execute(
        '''SELECT pr.id, pr.content, a.name AS area_name FROM inbox_item pr
           LEFT JOIN area a ON a.id = pr.area_id
           WHERE pr.kind = 'project' AND COALESCE(pr.status, 'active') = 'active'
           ORDER BY a.name, pr.content''').fetchall()]
    action_rows = conn.execute(
        '''WITH RECURSIVE tree(root, id) AS (
               SELECT id, id FROM inbox_item WHERE kind = 'project'
               UNION
               SELECT t.root, i.id FROM inbox_item i JOIN tree t ON i.project_id = t.id
           )
           SELECT t.root AS root_id, c.id, c.content, c.status, c.defer_until,
                  c.deadline, c.pushed
           FROM tree t JOIN inbox_item c ON c.id = t.id
           WHERE c.kind = 'item' AND c.status IN ('active', 'waiting')
           ORDER BY c.content''').fetchall()
    by_project = {}
    for r in action_rows:
        by_project.setdefault(r['root_id'], []).append(
            {k: r[k] for k in ('id', 'content', 'status', 'defer_until', 'deadline', 'pushed')})
    for p in project_rows:
        p['actions'] = by_project.get(p['id'], [])
    stalled = [{'id': p['id'], 'content': p['content'], 'area_name': p['area_name']}
               for p in project_rows if not p['actions']]
    projects = conn.execute(
        "SELECT COUNT(*) n FROM inbox_item WHERE kind = 'project'").fetchone()['n']
    conn.close()
    return {'inbox': inbox, 'someday': someday, 'deferred': deferred,
            'projects': projects, 'stalled': stalled,
            'project_list': project_rows,
            'waiting': len(waiting_list), 'waiting_list': waiting_list,
            'pushed_list': pushed_list}


def upsert_block_feedback(block_id, date, positive):
    conn = get_conn()
    cur = conn.execute(
        'INSERT OR REPLACE INTO block_feedback (block_id, date, positive) VALUES (?,?,?)',
        (block_id, date, 1 if positive else 0)
    )
    row_id = cur.lastrowid
    conn.commit()
    row = conn.execute('SELECT * FROM block_feedback WHERE id = ?', (row_id,)).fetchone()
    conn.close()
    return dict(row)


def get_block_hit_rate(area_id=None, since=None, until=None):
    conn = get_conn()
    params = []
    where = []
    if area_id is not None:
        where.append('rb.area_id = ?')
        params.append(area_id)
    if since:
        where.append('bf.date >= ?')
        params.append(since)
    if until:
        where.append('bf.date <= ?')
        params.append(until)
    where_clause = ('WHERE ' + ' AND '.join(where)) if where else ''
    rows = conn.execute(f'''
        SELECT bf.positive FROM block_feedback bf
        JOIN recurring_block rb ON bf.block_id = rb.id
        {where_clause}
    ''', params).fetchall()
    conn.close()
    total = len(rows)
    pos = sum(1 for r in rows if r['positive'])
    if total == 0:
        return {'positive': 0, 'total': 0, 'display': '–'}
    return {'positive': pos, 'total': total, 'display': f'{pos}/{total}'}


def get_review_status():
    import json as _json
    from datetime import datetime, timedelta
    conn = get_conn()
    rows = conn.execute('''
        SELECT 'yearly' AS cadence, MAX(created_at) AS last_date FROM yearly_review
        UNION ALL
        SELECT 'quarterly', MAX(created_at) FROM (
            SELECT created_at FROM quarterly_review
            UNION ALL SELECT created_at FROM yearly_review
        )
        UNION ALL
        SELECT 'monthly', MAX(created_at) FROM (
            SELECT created_at FROM monthly_review
            UNION ALL SELECT created_at FROM quarterly_review
            UNION ALL SELECT created_at FROM yearly_review
        )
        UNION ALL
        SELECT 'weekly', MAX(created_at) FROM (
            SELECT created_at FROM weekly_review
            UNION ALL SELECT created_at FROM monthly_review
            UNION ALL SELECT created_at FROM quarterly_review
            UNION ALL SELECT created_at FROM yearly_review
        )
    ''').fetchall()
    conn.close()
    dates = {r['cadence']: r['last_date'] for r in rows}
    priority = ['yearly', 'quarterly', 'monthly', 'weekly']
    today = date_cls.today()
    period_start = {
        'yearly': today.replace(month=1, day=1),
        'quarterly': today.replace(month=((today.month - 1) // 3) * 3 + 1, day=1),
        'monthly': today.replace(day=1),
        'weekly': today - timedelta(days=(today.weekday() + 1) % 7),
    }
    due = None
    for cadence in priority:
        last = dates.get(cadence)
        if last is None:
            due = cadence
            break
        last_dt = datetime.fromisoformat(last.replace(' ', 'T').split('.')[0])
        last_local = last_dt.replace(tzinfo=timezone.utc).astimezone().date()
        if last_local < period_start[cadence]:
            due = cadence
            break

    def _fmt(d):
        return d[:10] if d else None

    return {
        'due': due,
        'last_weekly': _fmt(dates.get('weekly')),
        'last_monthly': _fmt(dates.get('monthly')),
        'last_quarterly': _fmt(dates.get('quarterly')),
        'last_yearly': _fmt(dates.get('yearly')),
    }


def create_weekly_review(data):
    import json as _json
    focuses = data.get('next_focuses')
    if isinstance(focuses, list):
        focuses = _json.dumps(focuses)
    conn = get_conn()
    conn.execute(
        '''INSERT INTO weekly_review (week_start_date, learning_capture, next_focuses, inbox_cleared_at)
           VALUES (?,?,?,?)
           ON CONFLICT(week_start_date) DO UPDATE SET
             learning_capture = excluded.learning_capture,
             next_focuses = excluded.next_focuses,
             inbox_cleared_at = excluded.inbox_cleared_at,
             created_at = datetime('now','localtime')''',
        (data['week_start_date'], data['learning_capture'], focuses,
         data.get('inbox_cleared_at'))
    )
    conn.commit()
    row = conn.execute(
        'SELECT * FROM weekly_review WHERE week_start_date = ?', (data['week_start_date'],)
    ).fetchone()
    conn.close()
    r = dict(row)
    if r.get('next_focuses'):
        r['next_focuses'] = _json.loads(r['next_focuses'])
    return r


def get_weekly_reviews(limit=4):
    import json as _json
    conn = get_conn()
    rows = conn.execute(
        'SELECT * FROM weekly_review ORDER BY week_start_date DESC LIMIT ?', (limit,)
    ).fetchall()
    conn.close()
    result = []
    for row in rows:
        r = dict(row)
        if r.get('next_focuses'):
            r['next_focuses'] = _json.loads(r['next_focuses'])
        result.append(r)
    return result


def create_monthly_review(data):
    import json as _json
    focuses = data.get('next_focuses')
    if isinstance(focuses, list):
        focuses = _json.dumps(focuses)
    conn = get_conn()
    try:
        conn.execute('BEGIN')
        cur = conn.execute(
            'INSERT INTO monthly_review (month, synthesis, next_focuses) VALUES (?,?,?)',
            (data['month'], data['synthesis'], focuses)
        )
        review_id = cur.lastrowid
        for ps in data.get('project_statuses') or []:
            conn.execute(
                '''INSERT INTO monthly_project_status
                   (monthly_review_id, area_id, status, notes) VALUES (?,?,?,?)''',
                (review_id, ps['area_id'], ps['status'], ps.get('notes'))
            )
        conn.execute('COMMIT')
        row = conn.execute('SELECT * FROM monthly_review WHERE id = ?', (review_id,)).fetchone()
        conn.close()
        r = dict(row)
        if r.get('next_focuses'):
            r['next_focuses'] = _json.loads(r['next_focuses'])
        return r
    except Exception:
        conn.execute('ROLLBACK')
        conn.close()
        raise


def get_monthly_reviews(limit=3):
    import json as _json
    conn = get_conn()
    rows = conn.execute(
        'SELECT * FROM monthly_review ORDER BY month DESC LIMIT ?', (limit,)
    ).fetchall()
    conn.close()
    result = []
    for row in rows:
        r = dict(row)
        if r.get('next_focuses'):
            r['next_focuses'] = _json.loads(r['next_focuses'])
        result.append(r)
    return result


def get_monthly_brief(month):
    import json as _json
    from datetime import datetime, timedelta
    conn = get_conn()
    try:
        month_dt = datetime.fromisoformat(month)
    except Exception:
        month_dt = datetime.utcnow().replace(day=1)
    month_start = month_dt.strftime('%Y-%m-01')
    next_month = (month_dt.replace(day=28) + timedelta(days=4)).replace(day=1)
    month_end = (next_month - timedelta(days=1)).strftime('%Y-%m-%d')

    weekly_rows = conn.execute(
        '''SELECT week_start_date, learning_capture, next_focuses FROM weekly_review
           WHERE week_start_date >= ? AND week_start_date <= ?
           ORDER BY week_start_date DESC LIMIT 4''',
        (month_start, month_end)
    ).fetchall()

    project_rows = conn.execute(
        '''SELECT rb.area_id, p.name,
           SUM(bf.positive) as positive, COUNT(bf.id) as total
           FROM block_feedback bf
           JOIN recurring_block rb ON bf.block_id = rb.id
           JOIN area p ON rb.area_id = p.id
           WHERE bf.date >= ? AND bf.date <= ?
           GROUP BY rb.area_id, p.name''',
        (month_start, month_end)
    ).fetchall()

    daily_rows = conn.execute(
        '''SELECT date, synthesis FROM daily_review
           WHERE date >= ? AND date <= ? AND synthesis != ''
           ORDER BY date DESC''',
        (month_start, month_end)
    ).fetchall()

    conn.close()

    weekly_learnings = [
        {'week_start_date': r['week_start_date'], 'learning_capture': r['learning_capture']}
        for r in weekly_rows
    ]
    weekly_focuses = []
    for r in weekly_rows:
        focuses = r['next_focuses']
        if focuses:
            weekly_focuses.append({
                'week_start_date': r['week_start_date'],
                'next_focuses': _json.loads(focuses)
            })

    project_hit_rates = []
    for r in project_rows:
        total = r['total'] or 0
        pos = r['positive'] or 0
        project_hit_rates.append({
            'area_id': r['area_id'],
            'name': r['name'],
            'positive': pos,
            'total': total,
            'display': f'{pos}/{total}' if total else '–'
        })

    return {
        'weekly_learnings': weekly_learnings,
        'weekly_focuses': weekly_focuses,
        'project_hit_rates': project_hit_rates,
        'daily_syntheses': [dict(r) for r in daily_rows]
    }


def create_daily_review(data):
    conn = get_conn()
    conn.execute(
        '''INSERT INTO daily_review (date, pdsa_study, synthesis, tomorrow_focus)
           VALUES (?,?,?,?)
           ON CONFLICT(date) DO UPDATE SET
               pdsa_study=excluded.pdsa_study,
               synthesis=excluded.synthesis,
               tomorrow_focus=excluded.tomorrow_focus''',
        (data['date'], data.get('pdsa_study', ''),
         data.get('synthesis', ''), data.get('tomorrow_focus', ''))
    )
    conn.commit()
    row = conn.execute('SELECT * FROM daily_review WHERE date = ?', (data['date'],)).fetchone()
    conn.close()
    return dict(row)


def get_daily_reviews(since=None, until=None):
    conn = get_conn()
    params = []
    where = []
    if since:
        where.append('date >= ?')
        params.append(since)
    if until:
        where.append('date <= ?')
        params.append(until)
    where_clause = ('WHERE ' + ' AND '.join(where)) if where else ''
    rows = conn.execute(
        f'SELECT * FROM daily_review {where_clause} ORDER BY date DESC', params
    ).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def create_quarterly_review(data):
    import json as _json
    focuses = data.get('focuses')
    if isinstance(focuses, list):
        focuses = _json.dumps(focuses)
    conn = get_conn()
    try:
        conn.execute('BEGIN')
        cur = conn.execute(
            '''INSERT INTO quarterly_review (quarter, theme, focuses, hamming_insight, paper_notes_path)
               VALUES (?,?,?,?,?)''',
            (data['quarter'], data.get('theme'), focuses,
             data['hamming_insight'], data.get('paper_notes_path'))
        )
        review_id = cur.lastrowid
        for lar in data.get('life_area_ratings') or []:
            conn.execute(
                '''INSERT INTO life_area_rating
                   (quarterly_review_id, life_area, rating, is_bottom_3, notes)
                   VALUES (?,?,?,?,?)''',
                (review_id, lar['life_area'], lar['rating'],
                 1 if lar.get('is_bottom_3') else 0, lar.get('notes'))
            )
        conn.execute('COMMIT')
        row = conn.execute('SELECT * FROM quarterly_review WHERE id = ?', (review_id,)).fetchone()
        conn.close()
        r = dict(row)
        if r.get('focuses'):
            r['focuses'] = _json.loads(r['focuses'])
        return r
    except Exception:
        conn.execute('ROLLBACK')
        conn.close()
        raise


def get_quarterly_reviews(limit=4):
    import json as _json
    conn = get_conn()
    rows = conn.execute(
        'SELECT * FROM quarterly_review ORDER BY created_at DESC LIMIT ?', (limit,)
    ).fetchall()
    conn.close()
    result = []
    for row in rows:
        r = dict(row)
        if r.get('focuses'):
            r['focuses'] = _json.loads(r['focuses'])
        result.append(r)
    return result


def get_quarterly_brief(quarter):
    import json as _json
    conn = get_conn()

    monthly_rows = conn.execute(
        'SELECT month, synthesis, next_focuses FROM monthly_review ORDER BY month DESC LIMIT 3'
    ).fetchall()

    project_rows = conn.execute(
        '''SELECT mps.area_id, p.name, mps.status, mr.month
           FROM monthly_project_status mps
           JOIN area p ON mps.area_id = p.id
           JOIN monthly_review mr ON mps.monthly_review_id = mr.id
           ORDER BY mr.month DESC LIMIT 20'''
    ).fetchall()

    prev_ratings = conn.execute(
        '''SELECT life_area, rating, is_bottom_3
           FROM life_area_rating
           WHERE quarterly_review_id = (
               SELECT id FROM quarterly_review ORDER BY created_at DESC LIMIT 1
           )'''
    ).fetchall()

    yearly = conn.execute(
        'SELECT annual_theme, major_goals FROM yearly_review ORDER BY year DESC LIMIT 1'
    ).fetchone()

    conn.close()

    life_area_labels = {
        'values_purpose': 'Values & Purpose',
        'contribution_impact': 'Contribution & Impact',
        'location_tangibles': 'Location & Tangibles',
        'money_finances': 'Money & Finances',
        'career_work': 'Career & Work',
        'health_fitness': 'Health & Fitness',
        'education_skills': 'Education & Skills',
        'social_relationships': 'Social Relationships',
        'emotions_wellbeing': 'Emotions & Wellbeing',
        'character_identity': 'Character & Identity',
        'productivity_organization': 'Productivity & Organization',
        'adventure_creativity': 'Adventure & Creativity',
    }
    canonical_order = list(life_area_labels.keys())
    ratings_map = {r['life_area']: r for r in prev_ratings}
    previous_ratings = []
    for la in canonical_order:
        r = ratings_map.get(la)
        previous_ratings.append({
            'life_area': la,
            'display': life_area_labels[la],
            'rating': r['rating'] if r else None,
            'is_bottom_3': bool(r['is_bottom_3']) if r else False
        })

    monthly_syntheses = []
    for row in monthly_rows:
        entry = {'month': row['month'], 'synthesis': row['synthesis'], 'next_focuses': []}
        if row['next_focuses']:
            entry['next_focuses'] = _json.loads(row['next_focuses'])
        monthly_syntheses.append(entry)

    annual_theme = None
    major_goals = None
    if yearly:
        annual_theme = yearly['annual_theme']
        if yearly['major_goals']:
            major_goals = _json.loads(yearly['major_goals'])

    return {
        'monthly_syntheses': monthly_syntheses,
        'project_activity': [dict(r) for r in project_rows],
        'previous_life_area_ratings': previous_ratings,
        'annual_theme': annual_theme,
        'major_goals': major_goals
    }


def get_yearly_reviews_current():
    import json as _json
    conn = get_conn()
    row = conn.execute(
        'SELECT * FROM yearly_review ORDER BY year DESC LIMIT 1'
    ).fetchone()
    conn.close()
    if not row:
        return None
    r = dict(row)
    if r.get('major_goals'):
        r['major_goals'] = _json.loads(r['major_goals'])
    return r


def get_review_context():
    import json as _json
    conn = get_conn()

    yearly = conn.execute(
        'SELECT annual_theme, major_goals FROM yearly_review ORDER BY year DESC LIMIT 1'
    ).fetchone()

    quarterly = conn.execute(
        'SELECT focuses FROM quarterly_review ORDER BY created_at DESC LIMIT 1'
    ).fetchone()

    conn.close()

    annual_theme = yearly['annual_theme'] if yearly else None
    major_goals = None
    if yearly and yearly['major_goals']:
        major_goals = _json.loads(yearly['major_goals'])

    quarterly_focuses = None
    if quarterly and quarterly['focuses']:
        quarterly_focuses = _json.loads(quarterly['focuses'])

    return {
        'annual_theme': annual_theme,
        'major_goals': major_goals,
        'quarterly_focuses': quarterly_focuses
    }


def create_observation(data):
    conn = get_conn()
    cur = conn.execute(
        'INSERT INTO observation (kind, block_id, note, now_block) VALUES (?,?,?,?)',
        (data['kind'], data.get('block_id'), data.get('note', ''), data.get('now_block'))
    )
    row_id = cur.lastrowid
    conn.commit()
    row = conn.execute('SELECT * FROM observation WHERE id = ?', (row_id,)).fetchone()
    conn.close()
    return dict(row)


def get_observations(since=None):
    conn = get_conn()
    if since:
        rows = conn.execute(
            'SELECT * FROM observation WHERE captured_at >= ? ORDER BY captured_at DESC',
            (since,)
        ).fetchall()
    else:
        rows = conn.execute(
            'SELECT * FROM observation ORDER BY captured_at DESC LIMIT 100'
        ).fetchall()
    conn.close()
    return [dict(r) for r in rows]
