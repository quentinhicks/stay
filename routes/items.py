from flask import jsonify, request

import storage
import windows
from web import app, given, words
from storage import Refused


VALID_INBOX_STATUSES = {None, 'active', 'waiting', 'on_hold'}


@app.route('/api/inbox')
def get_inbox():
    return jsonify(storage.get_inbox_items())


@app.route('/api/inbox/active')
def get_inbox_active():
    storage.seed_recurring_tasks()
    storage.clear_stale_started()
    return jsonify(storage.get_active_items_all())


@app.route('/api/inbox', methods=['POST'])
def post_inbox():
    data = request.get_json()
    status = data.get('status')
    if status not in VALID_INBOX_STATUSES:
        raise Refused('status must be null, active, waiting, or on_hold')
    item = storage.create_inbox_item(data['content'], status,
                                     data.get('area_id'), data.get('project_id'),
                                     data.get('tags'),
                                     list_id=data.get('list_id'),
                                     capture_key=data.get('capture_key'))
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
        raise Refused('not found', 404)
    return jsonify(item)


@app.route('/api/inbox/<int:id>', methods=['DELETE'])
def delete_inbox(id):
    storage.delete_inbox_item(id)
    return '', 204


@app.route('/api/inbox/<int:id>', methods=['PATCH'])
def patch_inbox(id):
    fields = given(request.get_json(), *storage.ITEM_FIELDS)
    if fields.get('status') not in VALID_INBOX_STATUSES:
        raise Refused('status must be null, active, waiting, or on_hold')
    item = storage.update_inbox_item(id, **fields)
    if item is None:
        raise Refused('that item is gone — deleted, perhaps on another device', 404)
    return jsonify(item)


@app.route('/api/inbox/<int:id>/to-list', methods=['POST'])
def post_inbox_to_list(id):
    return jsonify(storage.move_to_list(id, (request.get_json() or {}).get('list_id')))


@app.route('/api/inbox/<int:id>/snapshot')
def get_inbox_snapshot_route(id):
    snap = storage.get_inbox_snapshot(id)
    if not snap:
        raise Refused('not found', 404)
    return jsonify(snap)


@app.route('/api/inbox/restore', methods=['POST'])
def post_inbox_restore():
    item = storage.restore_inbox_item(request.get_json())
    if not item:
        raise Refused('bad snapshot')
    return jsonify(item), 201


@app.route('/api/inbox/<int:id>/push', methods=['POST'])
def push_inbox(id):
    return jsonify(storage.push_item_to_tomorrow(id))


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
    content = words(data, 'content', 'content is required')
    return jsonify(storage.create_project(content, data.get('area_id'))), 201


@app.route('/api/projects/<int:id>', methods=['PATCH'])
def patch_project(id):
    data = request.get_json()
    content = words(data, 'content', 'content is required')
    return jsonify(storage.update_inbox_item(id, content=content))


@app.route('/api/projects/<int:id>', methods=['DELETE'])
def delete_project_route(id):
    return jsonify(storage.delete_project(id, request.args.get('actions') == 'keep'))
