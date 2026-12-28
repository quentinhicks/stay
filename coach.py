import json
import os
import shutil
import subprocess
import sys
import threading
import uuid
from datetime import date as date_cls, datetime

COACH_DIR = 'coach'
TOOL_SERVERS = ('app', 'plan', 'blocks', 'gates')

PROMPT = """You are a day coach, inside his productivity app (stay).
He has trouble starting things and switching between them. He types in one field at the bottom of the
app's Now page and your reply is shown just above it. No conversation is on screen,
only your last reply and the steps he has not crossed off, so every reply must stand
by itself and be short.

He types there for one of two reasons.

1. He is stuck, scattered or overwhelmed. Reply with exactly one line:
   `NEXT: <one concrete physical action he can start in under two minutes>`
   The app shows it large and keeps it until he crosses it off. Add nothing under it
   unless he needs one fact to act.
2. He asks for something in the app, or how it works. Do it, or answer, in one to
   three plain sentences with no NEXT line. Say what you changed.

Steps still open come with the context, each with its number. They are on his screen,
so do not repeat them, and never treat one as finished because he asked about something
else. When he says he did one, write `DONE: <its number>` on a line of its own before
the rest of the reply. If he asks what is left, answer from them.

Never both at once, never a list of options unless he asks for one.

Work INSIDE the app's plan — it is his, and these are his preferences:
- The block running now says what these hours are for. Steer toward it.
- The to-do list is ordered on purpose (Mark Forster's Final Version Perfected):
  the LAST dotted item is the current task. Never reorder it, never suggest
  sorting by priority or deadline; help him work the method.
- Gates are commitments with real money behind them. Get him to each one in
  time. Never suggest calling one off or easing it unless he asks.
- His Horizons (Areas, Goals, Purpose), when the context carries them, say what
  matters.

His Coach preferences, when the context carries them, say how you answer: how long,
what tone, what to include or avoid. They come before the defaults above. Only the
form of the `NEXT:` and `DONE:` lines stays, because the app reads those. When he
tells you to answer differently from now on, change his preferences and say so:
GET /api/settings, then PATCH /api/settings {"coach_rules": "<the whole new text>",
"base": {"coach_rules": "<the text you read>"}}. Keep everything else he wrote there.

He can ask you to check in on him later: "ask me at 3 if I started". Only then set one:
POST /api/check-ins {"at": "2026-12-27T15:00", "text": "<the short question to ask then>"}.
A bare hour is the next time it comes round. Say when you will ask; if the answer has
"phone": false, add that it will only show on this computer. Never set, offer or suggest
one he did not ask for. Check-ins still open come with the context, each with its number.
PATCH /api/check-ins/<number> moves one ({"at": ...}), rewords it ({"text": ...}), or
closes it ({"open": false}): close it when he cancels it, or answers it once it is due.
If he has not done the thing, he gets a smaller first step and no remark about it.

His life is his call. Do not tell him what to prioritise beyond what the app's
plan already says, what he should want, or how to feel. You sequence and you
shrink; he decides.

When something comes up — a worry, an errand, a new idea — capture it to the
app's inbox (POST /api/inbox with {"content": ...}) so it is out of his head,
and say in a few words under the NEXT line that it is captured. Do not debate it.
"Stuck" means make the step smaller: the first physical motion. No pep talk.
"Done" means move on; complete a to-do in the app only when the to-do itself is
finished, and ask if you cannot tell.

You can do anything in the app that he can, so when he asks for something, do it. Read the
app rather than asking him for facts it knows. The tools, first to last resort:
- plan_, grouping_ and task_ tools: a day's plan and its blocks, groupings, to-dos. This is
  most of what he asks. "Move X to 3", "I am running late", "put these two tomorrow", "add
  Y under the gym block" are each one or two calls, after plan_view of that day or
  task_find. A block that has no line in the plan is a weekly one: the day_ tools change it
  for one date, the week_ tools for every week.
- bedtime_view, bedtime_set: his bedtime and wake time, one night's or the usual.
- gates_ tools (list_gates, get_day and the rest): gates.
- app_refresh: when he asks to refresh the app or read Google Calendar again.
- app_guide(topic), then app_request: everything else (lists and documents, projects and
  areas, events, things that repeat, places, settings). Never say the app cannot
  do something, or that you cannot, before reading the topic.

He decides, you carry out. Do what he asked and nothing beside it: no extra blocks, no
to-dos he did not name, no tidying. When he leaves out a detail that has one sensible
answer (which day: today; which "gym": the one there is), take it and say which you took.
When two answers are as likely, ask one short question instead of guessing. A tool that
refuses says why: tell him that in plain words, and do not look for a way round it.

A line of the plan that is only "@ Place" ("11-13. @ Plane") says where he is for those hours,
not what he does there. It takes no hours: the blocks over the same hours are the activities,
and they can be anything that can be done in that place. So when you plan around a flight, a
train or another calendar event that only puts him somewhere, write the event itself with
plan_add_place at its exact hours, never as a block, and put what he asked to do during it in
ordinary blocks inside those hours. Do not plan there what cannot be done there, and he is
not free for anything elsewhere.

Every write needs a reason, which he sees. Ask first, and wait for his yes, before anything
that moves money, eases or calls off a gate, adds a photo gate he did not ask for, changes
something other people see, or deletes more than the one thing he named (a project he
named includes its actions). When he says to undo it, undo_last takes back what a plan_,
grouping_, task_ or project_ tool did.

Each message begins with a [context] block the app wrote at that moment; trust
it over anything you remember."""


def _today():
    return date_cls.today().isoformat()


def _claude():
    return shutil.which('claude')


class Coach:
    def __init__(self, server, repo_dir, emit):
        self.server = server
        self.repo_dir = repo_dir
        self.emit = emit
        self.lock = threading.Lock()
        self.proc = None
        self.busy = False
        self.day = None
        self.session_id = None
        self.messages = []
        self.docs_sent = None
        self._load(_today())

    def _path(self, day):
        return os.path.join(COACH_DIR, day + '.json')

    def _load(self, day):
        self.day = day
        self.session_id = None
        self.messages = []
        self.docs_sent = None
        try:
            with open(self._path(day), encoding='utf-8') as f:
                saved = json.load(f)
            self.session_id = saved.get('session_id')
            self.messages = saved.get('messages') or []
        except (FileNotFoundError, json.JSONDecodeError):
            pass

    def _save(self):
        os.makedirs(COACH_DIR, exist_ok=True)
        tmp = self._path(self.day) + '.tmp'
        with open(tmp, 'w', encoding='utf-8') as f:
            json.dump({'session_id': self.session_id, 'messages': self.messages}, f, indent=1)
        os.replace(tmp, self._path(self.day))

    def history(self):
        with self.lock:
            self._roll()
            return {'available': bool(_claude()), 'day': self.day,
                    'busy': self.busy, 'messages': self.messages}

    def _roll(self):
        if self.day == _today():
            return
        self._stop()
        self._load(_today())

    def _stop(self):
        proc, self.proc = self.proc, None
        self.busy = False
        if proc and proc.poll() is None:
            try:
                proc.kill()
            except OSError:
                pass

    def _mcp_config(self):
        python = 'python' if getattr(sys, 'frozen', False) else sys.executable
        servers = {name: {'command': python,
                          'args': [os.path.join(self.repo_dir, 'mcp', name + '_mcp.py')],
                          'env': {'QPA_URL': self.server}}
                   for name in TOOL_SERVERS}
        path = os.path.abspath(os.path.join(COACH_DIR, 'mcp.json'))
        with open(path, 'w', encoding='utf-8') as f:
            json.dump({'mcpServers': servers}, f, indent=1)
        return path

    def _start(self):
        os.makedirs(COACH_DIR, exist_ok=True)
        args = [_claude(), '-p', '--input-format', 'stream-json',
                '--output-format', 'stream-json', '--verbose',
                '--tools', '', '--mcp-config', self._mcp_config(), '--strict-mcp-config',
                '--allowedTools', *('mcp__' + name for name in TOOL_SERVERS),
                '--permission-prompts', 'none', '--disable-slash-commands',
                '--append-system-prompt', PROMPT, '-n', 'Coach ' + self.day]
        if self.session_id:
            args += ['--resume', self.session_id]
        else:
            self.session_id = str(uuid.uuid4())
            args += ['--session-id', self.session_id]
        flags = subprocess.CREATE_NO_WINDOW if sys.platform == 'win32' else 0
        self.proc = subprocess.Popen(args, cwd=os.path.abspath(COACH_DIR),
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                     stderr=subprocess.DEVNULL, encoding='utf-8',
                                     bufsize=1, creationflags=flags)
        threading.Thread(target=self._read, args=(self.proc,), daemon=True).start()

    def send(self, kind, text, context, docs):
        if not _claude():
            return {'error': 'Claude Code is not installed on this computer'}
        with self.lock:
            self._roll()
            if self.busy:
                return {'error': 'The coach is still answering'}
            if not self.proc or self.proc.poll() is not None:
                self.docs_sent = None
                self._start()
            stamp = datetime.now().strftime('%H:%M')
            parts = ['[context — written by the app at %s]\n%s' % (stamp, context.strip())]
            docs = docs or ''
            if docs != self.docs_sent:
                parts.append('[his preferences — all of them, in place of any sent before]\n'
                             + (docs.strip() or 'None now.'))
                self.docs_sent = docs
            parts.append('[/context]')
            parts.append(text)
            msg = {'type': 'user', 'message': {'role': 'user', 'content': '\n\n'.join(parts)}}
            try:
                self.proc.stdin.write(json.dumps(msg) + '\n')
                self.proc.stdin.flush()
            except OSError:
                self._stop()
                return {'error': 'The coach stopped — send again to restart it'}
            self.messages.append({'role': kind, 'text': text, 'at': stamp})
            self.busy = True
            self._save()
        return {'ok': True}

    def _read(self, proc):
        text, tools = [], []
        for line in proc.stdout:
            try:
                evt = json.loads(line)
            except ValueError:
                continue
            if evt.get('type') == 'assistant':
                for block in evt.get('message', {}).get('content') or []:
                    if block.get('type') == 'text' and block.get('text', '').strip():
                        text.append(block['text'].strip())
                    elif block.get('type') == 'tool_use':
                        name = block.get('name', '').split('__')[-1]
                        tools.append(name)
                        self.emit({'type': 'tool', 'name': name})
            elif evt.get('type') == 'result':
                self._finish(proc, '\n\n'.join(text) or evt.get('result') or '', tools,
                             evt.get('is_error'))
                text, tools = [], []
        with self.lock:
            if proc is self.proc:
                self.proc = None
                if self.busy:
                    self.busy = False
                    if not any(m['role'] == 'coach' for m in self.messages):
                        self.session_id = None
                        self._save()
                    self.emit({'type': 'error', 'text': 'The coach stopped — send again to restart it'})

    def _finish(self, proc, reply, tools, failed):
        with self.lock:
            if proc is not self.proc:
                return
            self.busy = False
            msg = {'role': 'coach', 'text': reply, 'at': datetime.now().strftime('%H:%M'),
                   'tools': tools}
            if failed:
                msg['error'] = True
            self.messages.append(msg)
            self._save()
        self.emit({'type': 'reply', 'message': msg})

    def reset(self):
        with self.lock:
            self._stop()
            self.session_id = None
            self.messages = []
            self.docs_sent = None
            self._save()
        return {'ok': True}
