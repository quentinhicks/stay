from flask import jsonify, request

import storage
from aggregator import sheets_set_done
import windows
from web import app, _touch_and_sync_inbox
from routes.sheets import _sheets_feed_conf, _sheets_missing


VALID_INBOX_STATUSES = {None, 'active', 'waiting', 'on_hold'}


@app.route('/api/inbox')
def get_inbox():
    return jsonify(storage.get_inbox_items())


@app.route('/api/inbox/active')
def get_inbox_active():
    domain_id = request.args.get('domain_id', type=int)
    storage.seed_recurring_tasks()
    storage.clear_stale_started()
    if domain_id:
        return jsonify(storage.get_active_items_for_domain(domain_id))
    return jsonify(storage.get_active_items_all())


@app.route('/api/inbox', methods=['POST'])
def post_inbox():
    data = request.get_json()
    status = data.get('status')
    if status not in VALID_INBOX_STATUSES:
        return jsonify({'error': 'status must be null, active, waiting, or on_hold'}), 400
    try:
        item = storage.create_inbox_item(data['content'], status,
                                         data.get('area_id'), data.get('project_id'),
                                         data.get('tags'), domain_id=data.get('domain_id'),
                                         list_id=data.get('list_id'),
                                         capture_key=data.get('capture_key'))
    except ValueError as e:
        return jsonify({'error': str(e)}), 400
    _touch_and_sync_inbox()
    if windows._main_window:
        try:
            windows._main_window.evaluate_js('refreshTodoNow()')
        except Exception:
            pass
    return jsonify(item), 201


@app.route('/api/inbox/<int:id>')
def get_inbox_item_route(id):
    item = storage.get_inbox_item(id)
    if not item:
        return jsonify({'error': 'not found'}), 404
    return jsonify(item)


@app.route('/api/inbox/<int:id>', methods=['DELETE'])
def delete_inbox(id):
    err = _finish_item(id)
    if err:
        return jsonify({'error': err[0]}), err[1]
    _touch_and_sync_inbox()
    return '', 204


def _finish_item(id):
    err = _tick_sheet(id, True)
    if not err:
        storage.delete_inbox_item(id)
    return err


def _tick_sheet(id, done):
    seed = storage.sheets_seed_for_item(id)
    if seed and seed.get('row_number') and seed.get('done_col') is not None:
        sheet_id, tab, creds, _area = _sheets_feed_conf()
        missing = _sheets_missing(sheet_id, tab, creds)
        if missing:
            return missing, 400
        try:
            sheets_set_done(creds, sheet_id, seed['tab'] or tab,
                            seed['row_number'], seed['done_col'],
                            seed['title_col'], seed['title'], done)
        except Exception as exc:
            return f'could not tick the sheet: {exc}', 502
        storage.mark_sheets_written_back(id, done)
    return None


@app.route('/api/inbox/<int:id>', methods=['PATCH'])
def patch_inbox(id):
    data = request.get_json()
    _s = object()
    content = data.get('content', _s)
    status = data.get('status', _s)
    area_id = data.get('area_id', _s)
    domain_id = data.get('domain_id', _s)
    defer_until = data.get('defer_until', _s)
    project_id = data.get('project_id', _s)
    tags = data.get('tags', _s)
    waiting_on = data.get('waiting_on', _s)
    chase_on = data.get('chase_on', _s)
    notes = data.get('notes', _s)
    pushed = data.get('pushed', _s)
    started_at = data.get('started_at', _s)
    deadline = data.get('deadline', _s)
    after_id = data.get('after_id', _s)
    on_projects = data.get('on_projects', _s)
    if status is not _s and status not in VALID_INBOX_STATUSES:
        return jsonify({'error': 'status must be null, active, waiting, or on_hold'}), 400
    kwargs = {}
    if content is not _s:
        kwargs['content'] = content
    if status is not _s:
        kwargs['status'] = status
    if area_id is not _s:
        kwargs['area_id'] = area_id
    if domain_id is not _s:
        kwargs['domain_id'] = domain_id
    if defer_until is not _s:
        kwargs['defer_until'] = defer_until
    if project_id is not _s:
        kwargs['project_id'] = project_id
    if tags is not _s:
        kwargs['tags'] = tags
    if waiting_on is not _s:
        kwargs['waiting_on'] = waiting_on
    if chase_on is not _s:
        kwargs['chase_on'] = chase_on
    if notes is not _s:
        kwargs['notes'] = notes
    if pushed is not _s:
        kwargs['pushed'] = pushed
    if started_at is not _s:
        kwargs['started_at'] = started_at
    if deadline is not _s:
        kwargs['deadline'] = deadline
    if after_id is not _s:
        kwargs['after_id'] = after_id
    if on_projects is not _s:
        kwargs['on_projects'] = on_projects
    if 'entered_at' in data:
        kwargs['entered_at'] = data['entered_at']
    if 'sent_from' in data:
        kwargs['sent_from'] = data['sent_from']
    if 'list_id' in data:
        kwargs['list_id'] = data['list_id']
    if 'group_id' in data and data['group_id'] is None:
        kwargs['group_id'] = None
    if data.get('kind') in ('item', 'project'):
        kwargs['kind'] = data['kind']
    try:
        item = storage.update_inbox_item(id, **kwargs)
    except ValueError as e:
        return jsonify({'error': str(e)}), 400
    if item is None:
        return jsonify({'error': 'that item is gone — deleted, perhaps on another device'}), 404
    _touch_and_sync_inbox()
    return jsonify(item)


@app.route('/api/inbox/<int:id>/to-list', methods=['POST'])
def post_inbox_to_list(id):
    try:
        out = storage.move_to_list(id, (request.get_json() or {}).get('list_id'))
    except ValueError as e:
        return jsonify({'error': str(e)}), 400
    _touch_and_sync_inbox()
    return jsonify(out)


@app.route('/api/inbox/<int:id>/snapshot')
def get_inbox_snapshot_route(id):
    snap = storage.get_inbox_snapshot(id)
    if not snap:
        return jsonify({'error': 'not found'}), 404
    return jsonify(snap)


@app.route('/api/inbox/restore', methods=['POST'])
def post_inbox_restore():
    item = storage.restore_inbox_item(request.get_json())
    if not item:
        return jsonify({'error': 'bad snapshot'}), 400
    seed = storage.sheets_seed_for_item(item['id'])
    if seed and seed.get('written_back') and seed.get('done_col') is not None:
        sheet_id, tab, creds, _area = _sheets_feed_conf()
        if not _sheets_missing(sheet_id, tab, creds):
            try:
                sheets_set_done(creds, sheet_id, seed['tab'] or tab,
                                seed['row_number'], seed['done_col'],
                                seed['title_col'], seed['title'], False)
                storage.mark_sheets_written_back(item['id'], False)
            except Exception as exc:
                print('sheet untick failed:', exc)
    _touch_and_sync_inbox()
    return jsonify(item), 201


@app.route('/api/routine-items/restore', methods=['POST'])
def post_routine_item_restore():
    item = storage.restore_routine_item(request.get_json())
    if not item:
        return jsonify({'error': 'bad snapshot'}), 400
    return jsonify(item), 201


@app.route('/api/inbox/<int:id>/push', methods=['POST'])
def push_inbox(id):
    item = storage.push_item_to_tomorrow(id)
    _touch_and_sync_inbox()
    return jsonify(item)


@app.route('/api/map')
def get_map():
    return jsonify(storage.get_map_items())


@app.route('/api/inbox/deferred')
def get_deferred_route():
    return jsonify(storage.get_deferred_items())


@app.route('/api/projects')
def list_projects():
    area_id = request.args.get('area_id', type=int)
    if area_id:
        return jsonify(storage.get_area_projects(area_id))
    return jsonify(storage.get_all_projects())


@app.route('/api/projects', methods=['POST'])
def post_project():
    data = request.get_json()
    content = (data.get('content') or '').strip()
    if not content:
        return jsonify({'error': 'content is required'}), 400
    return jsonify(storage.create_project(content, data.get('area_id'),
                                          data.get('domain_id'))), 201


@app.route('/api/projects/<int:id>', methods=['PATCH'])
def patch_project(id):
    data = request.get_json()
    content = (data.get('content') or '').strip()
    if not content:
        return jsonify({'error': 'content is required'}), 400
    return jsonify(storage.update_inbox_item(id, content=content))


@app.route('/api/projects/<int:id>', methods=['DELETE'])
def delete_project_route(id):
    keep = request.args.get('actions') == 'keep'
    try:
        ticked = []
        for i in [] if keep else storage.project_tree(id):
            err = _tick_sheet(i, True)
            if err:
                for t in ticked:
                    _tick_sheet(t, False)
                return jsonify({'error': err[0]}), err[1]
            ticked.append(i)
        out = storage.delete_project(id, keep)
    except ValueError as e:
        return jsonify({'error': str(e)}), 400
    _touch_and_sync_inbox()
    return jsonify(out)
