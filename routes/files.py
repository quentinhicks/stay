import base64
import os
import re

from flask import jsonify, request, send_from_directory

import storage
from web import app


@app.route('/api/vision', methods=['GET'])
def get_vision():
    return jsonify(storage.vision_photos())


@app.route('/api/vision', methods=['POST'])
def post_vision():
    data = request.get_json() or {}
    m = re.match(r'^data:([\w/+.-]+);base64,(.*)$', data.get('data') or '', re.S)
    name = m and storage.vision_add(base64.b64decode(m.group(2)), m.group(1), data.get('name'))
    if not name:
        return jsonify({'error': 'That is not a JPEG, PNG, WebP or GIF image'}), 400
    return jsonify({'name': name})


@app.route('/api/vision/<name>', methods=['DELETE'])
def delete_vision(name):
    if not storage.vision_remove(name):
        return jsonify({'error': 'No such photo'}), 404
    return jsonify({'ok': True})


@app.route('/vision/<name>')
def vision_file(name):
    if not storage.VISION_NAME.match(name):
        return jsonify({'error': 'No such photo'}), 404
    return send_from_directory(os.path.abspath(storage.VISION_DIR), name)


@app.route('/api/doc-images', methods=['POST'])
def post_doc_image():
    data = request.get_json() or {}
    m = re.match(r'^data:([\w/+.-]+);base64,(.*)$', data.get('data') or '', re.S)
    name = m and storage.save_photo(storage.DOC_IMAGE_DIR, base64.b64decode(m.group(2)), m.group(1))
    if not name:
        return jsonify({'error': 'That is not a JPEG, PNG, WebP or GIF image'}), 400
    return jsonify({'url': '/doc-images/' + name}), 201


@app.route('/doc-images/<name>')
def doc_image_file(name):
    if not storage.VISION_NAME.match(name):
        return jsonify({'error': 'No such image'}), 404
    return send_from_directory(os.path.abspath(storage.DOC_IMAGE_DIR), name)
