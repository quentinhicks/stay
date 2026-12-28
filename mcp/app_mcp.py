import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import guide
from gates_mcp import ToolError, call, main, need_reason

METHODS = ('GET', 'POST', 'PUT', 'PATCH', 'DELETE')


def app_request(a):
    method = str(a.get('method') or '').upper()
    if method not in METHODS:
        raise ToolError(f'method must be one of {", ".join(METHODS)}')
    path = str(a.get('path') or '')
    if not path.startswith('/api/'):
        raise ToolError('path must be an /api/... route of the app (app_guide lists them)')
    reason = None if method == 'GET' else need_reason(a)
    return call(method, path, a.get('body'), reason)


def app_guide(a):
    topic = str(a.get('topic') or '')
    if topic not in guide.TOPICS:
        raise ToolError(f'topic must be one of {", ".join(guide.TOPICS)}')
    return guide.page(topic)


def app_refresh(a):
    reason = need_reason(a)
    said = []
    for what, path in (('Google Calendar', '/api/gcal/refresh'), ('the spreadsheet', '/api/sheets/refresh')):
        try:
            failed = [f.get('name') for f in call('POST', path, None, reason).get('failed') or []]
            said.append(f'{what}: ' + (f'could not read {", ".join(map(str, failed))}' if failed else 'read'))
        except ToolError as e:
            said.append(f'{what}: not read ({e})')
    return '; '.join(said) + '. The app\'s window reads itself again once you have answered.'


TOOLS = {
    'app_refresh': (app_refresh, 'Refresh the app, as Ctrl+R does: read Google Calendar and the spreadsheet again, '
                    'then the window itself, with the newest version of the app if there is one.',
                    {'reason': {'type': 'string', 'description': 'why, shown to him beside the change'}}, ['reason']),
    'app_guide': (app_guide, 'What the app can do and the exact request for each thing, by topic. Read the topic '
                  'before an app_request you have not made before, and before saying the app cannot do something. '
                  'Topics: ' + '; '.join(f'{k} ({t[0]})' for k, t in guide.TOPICS.items()) + '.',
                  {'topic': {'type': 'string', 'enum': list(guide.TOPICS)}}, ['topic']),
    'app_request': (app_request, 'Do anything the app\'s interface can: one request to any /api route '
                    '(app_guide says which, and what each takes). Writes are logged with the reason and '
                    'meet the same rules the interface does. Prefer the named tools (plans, groupings, '
                    'to-dos, weekly blocks, gates) for what they cover.',
                    {'method': {'type': 'string', 'description': 'GET, POST, PUT, PATCH or DELETE'},
                     'path': {'type': 'string', 'description': 'e.g. /api/inbox or /api/settings, '
                              'with any ?query'},
                     'body': {'type': 'object', 'description': 'the JSON body, as the interface sends it'},
                     'reason': {'type': 'string', 'description': 'why — required for a write, shown '
                                'to him beside the change'}},
                    ['method', 'path']),
}


if __name__ == '__main__':
    main(TOOLS, 'qpa-app')
