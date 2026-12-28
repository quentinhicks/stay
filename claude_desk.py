import itertools
import json
import threading
import time
import urllib.error
import urllib.request

import app_key
import coach
import photo_judge

HOLD_S = 20
TAKE_S = 2
ANSWER_S = 25
RETRY_S = 15


class Desk:
    def __init__(self):
        self._cond = threading.Condition()
        self._ids = itertools.count(1)
        self._jobs = {}
        self._waiting = 0

    def listening(self):
        with self._cond:
            return self._waiting > 0

    def ask(self, question, take_s=None, answer_s=None):
        ''
        with self._cond:
            if not self._waiting:
                return None
            id = next(self._ids)
            job = self._jobs[id] = {'ask': question, 'taken': False, 'done': False, 'answer': None}
            self._cond.notify_all()
            try:
                if self._cond.wait_for(lambda: job['taken'], TAKE_S if take_s is None else take_s):
                    self._cond.wait_for(lambda: job['done'], ANSWER_S if answer_s is None else answer_s)
                return job['answer']
            finally:
                del self._jobs[id]

    def take(self, hold_s=None):
        ''
        def free():
            return next((i for i, j in self._jobs.items() if not j['taken']), None)
        with self._cond:
            self._waiting += 1
            try:
                if not self._cond.wait_for(lambda: free() is not None, HOLD_S if hold_s is None else hold_s):
                    return None
                id = free()
                self._jobs[id]['taken'] = True
                self._cond.notify_all()
                return {'id': id, 'ask': self._jobs[id]['ask']}
            finally:
                self._waiting -= 1

    def give(self, id, answer, model=None):
        ''
        with self._cond:
            job = self._jobs.get(id)
            if not job or job['done']:
                return False
            asked = job['ask'].get('model', photo_judge.MODEL)
            ok = isinstance(answer, dict) and (model or photo_judge.MODEL) == asked
            job.update(done=True, answer=answer if ok else None)
            self._cond.notify_all()
            return True


class DeskWorker:
    ''

    def __init__(self, server):
        self.server = server

    def start(self):
        threading.Thread(target=self._loop, daemon=True).start()

    def _loop(self):
        while True:
            try:
                if self.tick():
                    continue
            except Exception as e:
                print('claude desk:', e)
            time.sleep(RETRY_S)

    def _post(self, path, body):
        req = urllib.request.Request(self.server + path, json.dumps(body).encode(),
                                     app_key.headers(self.server, **{'Content-Type': 'application/json'}),
                                     method='POST')
        with urllib.request.urlopen(req, timeout=HOLD_S + 15) as r:
            return json.loads(r.read() or b'{}')

    def tick(self):
        ''
        claude = coach._claude()
        if not claude:
            return False
        got = self._post('/api/claude/desk', {})
        if got.get('closed'):
            return False
        if got.get('id'):
            threading.Thread(target=self._answer, args=(claude, got), daemon=True).start()
        return True

    def _answer(self, claude, got):
        ask = got['ask']
        try:
            said = ask['messages'][-1]['content']
            content = said if isinstance(said, list) else [{'type': 'text', 'text': transcript(ask['messages'])}]
            model = ask.get('model', photo_judge.MODEL)
            answer = photo_judge.run_claude(claude, content, ask['system'], ask['schema'], ask['effort'],
                                            ask.get('wait_s', ANSWER_S), plain=True, model=model)
            self._post('/api/claude/desk/%d' % got['id'], {'answer': answer, 'model': model})
        except (OSError, KeyError, ValueError) as e:
            print('claude desk:', e)


def transcript(messages):
    ''
    said = messages[-1]['content']
    if len(messages) == 1:
        return said
    before = '\n\n'.join('%s: %s' % ('THEY SAID' if m['role'] == 'user' else 'YOU ANSWERED', m['content'])
                         for m in messages[:-1])
    return '<earlier>\n%s\n</earlier>\n\n%s' % (before, said)
