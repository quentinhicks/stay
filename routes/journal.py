from datetime import date as date_cls, timedelta

from flask import jsonify, request

import storage
from web import app


@app.route('/api/metrics')
def get_metrics_route():
    return jsonify(storage.get_metrics())


@app.route('/api/metrics', methods=['POST'])
def post_metric():
    data = request.get_json() or {}
    if not (data.get('name') or '').strip():
        return jsonify({'error': 'name is required'}), 400
    return jsonify(storage.create_metric(data)), 201


@app.route('/api/metrics/<int:id>', methods=['PATCH'])
def patch_metric(id):
    data = request.get_json() or {}
    if 'name' in data and not (data.get('name') or '').strip():
        return jsonify({'error': 'name cannot be blank'}), 400
    return jsonify(storage.update_metric(id, data))


@app.route('/api/metrics/<int:id>', methods=['DELETE'])
def delete_metric_route(id):
    storage.delete_metric(id)
    return '', 204


@app.route('/api/metrics/step/<int:step_id>')
def get_metrics_for_step(step_id):
    ymd = request.args.get('date') or date_cls.today().isoformat()
    return jsonify({
        'date': ymd,
        'metrics': storage.metrics_for_step(step_id, ymd),
        'complete': storage.metrics_step_complete(step_id, ymd),
    })


@app.route('/api/metrics/entry', methods=['PUT'])
def put_metric_entry():
    data = request.get_json() or {}
    if data.get('metric_id') is None or data.get('step_id') is None:
        return jsonify({'error': 'metric_id and step_id are required'}), 400
    ymd = data.get('date') or date_cls.today().isoformat()
    entry = storage.set_metric_entry(ymd, int(data['metric_id']), int(data['step_id']),
                                     data.get('value'))
    return jsonify({'entry': entry,
                    'complete': storage.metrics_step_complete(int(data['step_id']), ymd)})


@app.route('/api/metrics/overview')
def get_metrics_overview():
    end = request.args.get('end') or date_cls.today().isoformat()
    days = max(1, min(int(request.args.get('days') or 60), 400))
    start = (date_cls.fromisoformat(end) - timedelta(days=days - 1)).isoformat()
    return jsonify({'start': start, 'end': end,
                    'metrics': storage.metrics_overview(start, end)})


@app.route('/api/metrics/<int:id>/history')
def get_metric_history(id):
    end = request.args.get('end') or date_cls.today().isoformat()
    start = request.args.get('start') or (
        date_cls.fromisoformat(end) - timedelta(days=59)).isoformat()
    return jsonify(storage.metric_history(id, start, end))


@app.route('/api/journal')
def get_journal():
    today = date_cls.today().isoformat()
    return jsonify({
        'days': storage.get_journal_days(),
        'habit': storage.get_habit_week_for(today),
        'habits': storage.list_habit_weeks(),
    })


@app.route('/api/journal/<date>', methods=['PATCH'])
def patch_journal(date):
    data = request.get_json() or {}
    fields = {}
    if 'bottleneck' in data:
        fields['bottleneck'] = data['bottleneck'] or ''
    if 'problem' in data:
        fields['problem'] = data['problem'] or ''
    if 'active_experiment' in data:
        fields['active_experiment'] = data['active_experiment'] or ''
    if 'rating' in data:
        r = data['rating']
        if r in ('', None):
            fields['rating'] = None
        else:
            try:
                r = int(r)
            except (TypeError, ValueError):
                return jsonify({'error': 'rating must be 1-7'}), 400
            if not 1 <= r <= 7:
                return jsonify({'error': 'rating must be 1-7'}), 400
            fields['rating'] = r
    if 'habit_mark' in data:
        m = data['habit_mark']
        if m in ('', None):
            fields['habit_mark'] = None
        elif m in ('ehh', 'good', 'great'):
            fields['habit_mark'] = m
        else:
            return jsonify({'error': 'habit_mark must be ehh, good, or great'}), 400
    row = storage.upsert_journal_day(date, fields)
    return jsonify(row)


@app.route('/api/habits')
def get_habits_route():
    today = request.args.get('date') or date_cls.today().isoformat()
    return jsonify(dict(storage.get_habits_overview(today),
                        experiments=dict(storage.get_habit_experiments_overview(today),
                                         on_day=storage.experiment_on(today)),
                        marks_today=storage.habit_marks_for(today)))


@app.route('/api/habits', methods=['POST'])
def post_habit():
    content = (request.get_json() or {}).get('content', '').strip()
    if not content:
        return jsonify({'error': 'content is required'}), 400
    return jsonify(storage.create_habit(content, date_cls.today().isoformat())), 201


@app.route('/api/habits/<int:id>', methods=['PATCH'])
def patch_habit(id):
    data = request.get_json() or {}
    status = data.get('status')
    if status not in ('forming', 'graduated', 'dropped'):
        return jsonify({'error': 'status must be forming, graduated or dropped'}), 400
    row = storage.set_habit_status(id, status, (data.get('verdict') or '').strip() or None)
    if not row:
        return jsonify({'error': 'no such habit'}), 404
    return jsonify(row)


@app.route('/api/habits/<int:id>/mark', methods=['POST'])
def post_habit_mark(id):
    data = request.get_json() or {}
    date = data.get('date') or date_cls.today().isoformat()
    kwargs = {}
    if 'mark' in data:
        if data['mark'] not in ('ehh', 'good', 'great', None):
            return jsonify({'error': 'mark must be ehh, good or great'}), 400
        kwargs['mark'] = data['mark']
    if 'effort' in data:
        if data['effort'] not in ('auto', 'deliberate', None):
            return jsonify({'error': 'effort must be auto or deliberate'}), 400
        kwargs['effort'] = data['effort']
    return jsonify(storage.mark_habit_day(id, date, **kwargs))


@app.route('/api/habit-experiments', methods=['POST'])
def post_habit_experiment():
    content = (request.get_json() or {}).get('content', '').strip()
    if not content:
        return jsonify({'error': 'content is required'}), 400
    row = storage.create_habit_experiment(content, date_cls.today().isoformat())
    if row is None:
        return jsonify({'error': 'an experiment is already running — resolve it first'}), 409
    return jsonify(row), 201


@app.route('/api/habit-experiments/<int:id>', methods=['PATCH'])
def patch_habit_experiment(id):
    data = request.get_json() or {}
    if 'content' in data:
        content = (data.get('content') or '').strip()
        if not content:
            return jsonify({'error': 'content is required'}), 400
        row = storage.rename_habit_experiment(id, content)
        return jsonify(row) if row else (
            jsonify({'error': 'not running — nothing was reworded'}), 409)
    if 'resolution' in data:
        resolution = (data.get('resolution') or '').strip()
        if not resolution:
            return jsonify({'error': 'one line on how it resolved is required'}), 400
        day = data.get('date') or date_cls.today().isoformat()
        row = storage.resolve_habit_experiment(id, resolution, day)
        if not row:
            return jsonify({'error': 'not running — it was already ended'}), 409
        if data.get('outcome') == 'drop':
            out = storage.evaluate_habit_experiment(id, 'drop', day)
            row = (out or {}).get('experiment') or row
        nxt = (data.get('next') or '').strip()
        tomorrow = (date_cls.fromisoformat(day) + timedelta(days=1)).isoformat()
        row['next_experiment'] = storage.create_habit_experiment(nxt, tomorrow) if nxt else None
        return jsonify(row)
    outcome = data.get('outcome')
    if outcome == 'resolved':
        storage.unevaluate_habit_experiment(id)
        return jsonify({'ok': True})
    if outcome not in ('extend', 'habit', 'drop'):
        return jsonify({'error': 'outcome must be extend, habit or drop'}), 400
    out = storage.evaluate_habit_experiment(id, outcome)
    if out is None:
        return jsonify({'error': 'only a resolved experiment can be evaluated'}), 404
    if out.get('error') == 'promoted':
        return jsonify({'error': 'one promotion per week — this week\'s is already taken'}), 409
    return jsonify(out)


@app.route('/api/habit-experiments/<int:id>/reopen', methods=['POST'])
def reopen_habit_experiment_route(id):
    out = storage.reopen_habit_experiment(id)
    if not out:
        return jsonify({'error': 'no such experiment'}), 404
    if out.get('error'):
        return jsonify(out), 409
    return jsonify(out)


@app.route('/api/gtd-review')
def get_gtd_review():
    review = storage.get_gtd_review(request.args.get('week'))
    review['counts'] = storage.get_gtd_review_counts()
    review['habit'] = storage.get_habit_week_for(date_cls.today().isoformat())
    return jsonify(review)


@app.route('/api/gtd-review/finish', methods=['POST'])
def post_gtd_review_finish():
    data = request.get_json()
    week = data.get('week')
    if not week:
        return jsonify({'error': 'week is required'}), 400
    result = storage.finish_gtd_review(week, (data.get('note') or '').strip())
    habit = (data.get('habit') or '').strip()
    if habit:
        storage.set_habit_week(week, habit)
        result['habit'] = habit
    return jsonify(result)


@app.route('/api/observations')
def list_observations():
    since = request.args.get('since')
    return jsonify(storage.get_observations(since))


@app.route('/api/observations', methods=['POST'])
def create_observation():
    data = request.get_json()
    if not data.get('kind'):
        return jsonify({'error': 'kind is required'}), 400
    result = storage.create_observation(data)
    return jsonify(result), 201
