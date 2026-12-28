import os
import re
import uuid
from datetime import datetime


VISION_DIR = 'vision'
VISION_TYPES = {'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif'}
VISION_NAME = re.compile(r'^\d{14}-[0-9a-f]{6}\.(jpg|png|webp|gif|heic|heif)$')
GATE_PHOTO_TYPES = dict(VISION_TYPES, **{'image/heic': 'heic', 'image/heif': 'heif'})


def vision_photos():
    if not os.path.isdir(VISION_DIR):
        return []
    return sorted(n for n in os.listdir(VISION_DIR) if VISION_NAME.match(n))


def save_photo(folder, data, mime, name=None, types=VISION_TYPES):
    ext = types.get(mime)
    if not ext:
        return None
    if not (name and VISION_NAME.match(name) and name.endswith('.' + ext)
            and not os.path.exists(os.path.join(folder, name))):
        name = '%s-%s.%s' % (datetime.now().strftime('%Y%m%d%H%M%S'), uuid.uuid4().hex[:6], ext)
    os.makedirs(folder, exist_ok=True)
    with open(os.path.join(folder, name), 'wb') as f:
        f.write(data)
    return name


GATE_PHOTO_DIR = 'gate-photos'
DOC_IMAGE_DIR = 'doc-images'


def vision_add(data, mime, name=None):
    name = save_photo(VISION_DIR, data, mime, name)
    if not name:
        return None
    for old in vision_photos():
        if old != name:
            os.remove(os.path.join(VISION_DIR, old))
    return name


def vision_remove(name):
    path = os.path.join(VISION_DIR, name)
    if not VISION_NAME.match(name) or not os.path.exists(path):
        return False
    os.remove(path)
    return True
