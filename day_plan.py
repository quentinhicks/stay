
import re

LINE_RE = re.compile(r'^(\s*)(!{0,2})\s*(\d{1,2})(?::(\d{2}))?\s*[-–—]\s*(\d{1,2})(?::(\d{2}))?\.?\s*(.*)$')
TASK_RE = re.compile(r'^(\s*)[*•]\s+(.*)$')
TASK_ID_RE = re.compile(r'\s*\[([0-9a-fA-F]{1,5})\]\s*$')
STRUCK_TASK_RE = re.compile(r'^\s*[*•]\s+~~(.+?)~~\s*(?:\[[0-9a-fA-F]{1,5}\]\s*)?$')
TASK_PARTS_RE = re.compile(r'^(\s*[*•]\s+)(.*?)(\s*\[[0-9a-fA-F]{1,5}\]\s*)?$')
FRAME_RE = re.compile(r'^@\s*(.+?)\.?\s*$')
CAT_RE = re.compile(r'^([A-Za-z][\w&/+ -]{0,18}?):\s*(.*)$')
LOC_RE = re.compile(r'\s*@\s*(.+)$')
STRIKE_RE = re.compile(r'~~(.+?)~~', re.S)

FIRST_REF = 6 * 60
FRAME_REF = 7 * 60
NIGHT_END = 1440 + FIRST_REF


def _pick(h, m, after, strict):
    if h == 24 and m == 0:
        return next((c for c in (1440, 2880) if (c > after if strict else c >= after)), 2880)
    if h > 23 or m > 59:
        return None
    base = (h if h > 12 else h % 12) * 60 + m
    if h == 0:
        if not strict and after <= FIRST_REF:
            return base
        return base if base > after else base + 1440
    cands = [base] if h > 12 else [base, base + 720, base + 1440]
    for c in cands:
        if (c > after) if strict else (c >= after):
            return c
    return cands[-1]


def _span(m, ref):
    s = _pick(int(m.group(3)), int(m.group(4) or 0), ref, False)
    if s is None:
        return None
    e = _pick(int(m.group(5)), int(m.group(6) or 0), s, True)
    if e is None or e <= s or s >= NIGHT_END or e > 2880:
        return None
    return s, e


def _line(m, ref, n):
    span = _span(m, ref)
    if not span:
        return None
    cat, title, loc = split_label(m.group(7))
    return {'start': span[0], 'end': span[1], 'cat': cat, 'title': title, 'loc': loc,
            'notes': [], 'tasks': [], 'kids': [], 'struck': False, 'gate': bool(m.group(2)),
            'strict': m.group(2) == '!!',
            'line': n, 'indent': len(m.group(1).replace('\t', '  '))}


def split_label(rest):
    rest, cat, loc = (rest or '').strip(), '', ''
    cm = CAT_RE.match(rest)
    if cm:
        cat, rest = cm.group(1).strip(), cm.group(2)
    lm = LOC_RE.search(rest)
    if lm:
        loc, rest = lm.group(1).strip(), rest[:lm.start()]
    return cat, rest.strip(), loc


def join_label(cat, title, loc=''):
    words = f'{cat}: {title}'.strip() if cat else (title or '').strip()
    return f'{words} @ {loc}'.strip() if loc else words


def _frame(m, n):
    fm = FRAME_RE.match(m.group(7).strip())
    span = fm and not m.group(2) and _span(m, 0 if re.match(r'0\d', m.group(3)) else FRAME_REF)
    if not span:
        return None
    return {'start': span[0], 'end': span[1], 'label': fm.group(1).strip(), 'tasks': [],
            'notes': [], 'kids': [], 'struck': False, 'gate': False, 'frame': True,
            'line': n, 'indent': len(m.group(1).replace('\t', '  '))}


def _task(clean, whole, orig, n):
    if not (TASK_RE.match(orig) or TASK_RE.match(clean)):
        return None
    sm = STRUCK_TASK_RE.match(orig)
    cm = TASK_RE.match(clean)
    body = sm.group(1) if sm else (cm.group(2) if cm else '')
    idm = TASK_ID_RE.search(orig) or TASK_ID_RE.search(clean)
    return {'text': TASK_ID_RE.sub('', body).strip(), 'id': int(idm.group(1), 16) if idm else None,
            'struck': bool(whole or sm), 'line': n}


def _lines(text):
    struck, marks = set(), set()
    for m in STRIKE_RE.finditer(text):
        struck.update(range(*m.span()))
        marks.update((m.start(), m.start() + 1, m.end() - 2, m.end() - 1))
    out, pos = [], 0
    for raw in text.split('\n'):
        cells = [(c, pos + j) for j, c in enumerate(raw)]
        pos += len(raw) + 1
        whole = any(c.strip() for c, _ in cells) and \
            all(i in struck or not c.strip() for c, i in cells)
        drop = marks if whole else struck
        out.append((''.join(c for c, i in cells if i not in drop), whole, raw))
    return out


def parse(text, stretch=True):
    items, frames, skipped = [], [], []
    ref = FIRST_REF
    last = None
    stack = []
    for n, (clean, struck, orig) in enumerate(_lines(text or ''), 1):
        if not clean.strip():
            continue
        task = (TASK_RE.match(orig) or (struck and TASK_RE.match(clean))) and _task(clean, struck, orig, n)
        if task and last is not None:
            if last['struck']:
                task['struck'] = True
            if task['text']:
                last['tasks'].append(task)
                if not task['struck']:
                    last['notes'].append(task['text'])
            continue
        m = LINE_RE.match(clean)
        fr = m and _frame(m, n)
        if fr:
            fr['struck'] = struck
            if not struck:
                frames.append(fr)
            while stack and stack[-1][0] >= fr['indent']:
                stack.pop()
            stack.append((fr['indent'], fr))
            last = fr
            continue
        ind = len(m.group(1).replace('\t', '  ')) if m else 0
        prior = stack[-1][1]['start'] if m and ind and stack else ref
        while stack and stack[-1][0] >= ind:
            stack.pop()
        parent = next((b for _, b in reversed(stack) if not b.get('frame')), None) if m and ind else None
        it = m and _line(m, prior, n)
        if not it:
            if not struck:
                skipped.append({'n': n, 'text': clean.strip()[:60]})
            continue
        it['struck'] = struck or bool(parent and parent['struck'])
        if parent:
            it['cat'] = it['cat'] or parent['cat']
            parent['kids'].append(it)
        else:
            items.append(it)
            ref = it['start']
        stack.append((ind, it))
        last = it
    if stretch:
        for it in items:
            _stretch(it)
    return {'items': items, 'frames': frames, 'skipped': skipped}


def _stretch(it):
    for k in it['kids']:
        _stretch(k)
    kids = [k for k in it['kids'] if it['struck'] or not k['struck']]
    if kids:
        it['start'] = min([it['start']] + [k['start'] for k in kids])
        it['end'] = max([it['end']] + [k['end'] for k in kids])


def places_of(frames, start, end):
    return list(dict.fromkeys(f['label'] for f in frames if f['start'] < end and start < f['end']))


def label_of(it):
    return it['title'] or it['cat'] or 'Plan'


def walk(items, parent=None):
    for it in items:
        yield it, parent
        yield from walk(it['kids'], it)


def tasks_of(text):
    P = parse(text)
    out = []
    for owner, _ in list(walk(P['items'])) + [(f, None) for f in P['frames']]:
        out.extend(dict(t, idx=t['line'] - 1, owner=owner) for t in owner['tasks'])
    return out, P


def hex_id(item_id):
    return format(int(item_id), 'x')


def task_line(indent, content, item_id, struck=False):
    words = f'~~{content}~~' if struck else content
    tag = f' [{hex_id(item_id)}]' if item_id is not None else ''
    return f"{' ' * indent}* {words}{tag}"


def with_id(line, item_id):
    return f'{line.rstrip()} [{hex_id(item_id)}]'


def strike_line(line):
    m = TASK_PARTS_RE.match(line)
    if not m or STRUCK_TASK_RE.match(line):
        return line
    return f'{m.group(1)}~~{m.group(2)}~~{m.group(3) or ""}'


def unstrike_line(line):
    m = TASK_PARTS_RE.match(line)
    if not m or not STRUCK_TASK_RE.match(line):
        return line
    body = m.group(2)
    if body.startswith('~~') and body.endswith('~~') and len(body) > 4:
        body = body[2:-2]
    return f'{m.group(1)}{body}{m.group(3) or ""}'


def rename_line(line, content):
    m = TASK_PARTS_RE.match(line)
    if not m:
        return line
    body = f'~~{content}~~' if STRUCK_TASK_RE.match(line) else content
    return f'{m.group(1)}{body}{m.group(3) or ""}'


def task_insert_at(lines, owner):
    after = owner['tasks'][-1]['line'] - 1 if owner['tasks'] else owner['line'] - 1
    return after, owner.get('indent', 0) + 2


def gate_lines(text, done=False):
    out = {}
    for g, parent in walk(parse(text)['items']):
        if g['gate'] and not g['struck']:
            out[(g['start'], g['end'])] = {'title': label_of(g), 'task': _gate_task(g, parent, done),
                                           'strict': g['strict']}
    return out


def _gate_task(g, parent, done=False):
    named = lambda it: ': '.join(x for x in (it['cat'], it['title']) if x) or 'Plan'
    said = lambda it: [t['text'] for t in it['tasks']] if done else it['notes']
    lines = [named(g)] + ['- ' + n for n in said(g)]
    if parent:
        lines.append('Inside the block: ' + named(parent))
        lines += ['- ' + n for n in said(parent)]
    return '\n'.join(lines)


def locked_change(old, new, now_min, free=()):
    before, after = gate_lines(old, done=True), gate_lines(new, done=True)
    for key in sorted(set(before) | set(after)):
        if key in free and (key not in before or key not in after):
            continue
        if key[0] <= now_min and before.get(key) != after.get(key):
            return (before.get(key) or after.get(key))['title']
    return None


def clock(minute):
    h, m = divmod(minute % 1440, 60)
    return f'{h}:{m:02d}' if m else str(h)


def _readings(text):
    return [(it['line'], it['start'], it['end'], it['struck'])
            for it, _ in walk(parse(text, stretch=False)['items'])]


def _pin(lines, idx, start, end):
    m = LINE_RE.match(lines[idx])
    if not m:
        return False
    rest = m.group(7)
    lines[idx] = f'{m.group(1)}{m.group(2)}{clock(start)}-{clock(end)}. {rest}'.rstrip()
    return True


def _settle(lines, want):
    for _ in range(len(want) + 1):
        now = {ln - 1: (a, b) for ln, a, b, struck in _readings('\n'.join(lines)) if not struck}
        off = sorted(i for i, se in want.items() if now.get(i) != se)
        if not off:
            return lines
        i = off[0]
        if not _pin(lines, i, *want[i]):
            return None
    return None


def insert_block(text, start, end, label, tasks, gate=False, under=()):
    lines = text.split('\n') if (text or '').strip() else []
    old = [r for r in _readings(text or '') if not r[3]]
    nest = not gate and not under and _nest_under(text or '', start, end, label, tasks)
    if nest:
        lines, origin, want, at = nest
    else:
        tops = parse(text or '', stretch=False)['items']
        at = next((it['line'] - 1 for it in tops if it['start'] > start), len(lines))
        at, pad = _under_place(text or '', tops, at, start)
        new = [f'{" " * pad}{"!" * int(gate)}{clock(start)}-{clock(end)}. {label}'] + [task_line(pad + 2, *t) for t in tasks]
        want = {at: (start, end)}
        want.update({at + len(new) + i: se for i, (_, se) in enumerate(under) if se})
        new += [' ' * pad + ln for ln, _ in under]
        origin = list(range(len(lines)))
        lines[at:at] = new
        origin[at:at] = [None] * len(new)
    back = {o: i for i, o in enumerate(origin) if o is not None}
    for ln, a, b, _ in old:
        if ln - 1 in back:
            want.setdefault(back[ln - 1], (a, b))
    out = _settle(lines, want)
    return ('\n'.join(out), at + 1) if out is not None else (None, None)


def _under_place(text, tops, at, start):
    beside = next((it for it in tops if it['line'] - 1 == at and it['indent']), None)
    held = beside and max((f for f in parse(text)['frames'] if f['line'] - 1 < at and f['indent'] < beside['indent']),
                          key=lambda f: f['line'], default=None)
    if not beside:
        return at, 0
    return (at, beside['indent']) if not held or start >= held['start'] else (held['line'] - 1, held['indent'])


def insert_place(text, start, end, name):
    lines = text.split('\n') if (text or '').strip() else []
    P = parse(text or '', stretch=False)
    at = next((it['line'] - 1 for it in P['items'] if it['start'] >= start), len(lines))
    at = _under_place(text or '', P['items'], at, -1)[0]
    says = f'{start // 60:02d}:{start % 60:02d}' if start < FRAME_REF else clock(start)
    out = '\n'.join(lines[:at] + [f'{says}-{clock(end)}. @ {name}'] + lines[at:])
    down = lambda ln: ln + (ln > at)
    got = parse(out, stretch=False)
    new = next((f for f in got['frames'] if f['line'] == at + 1), None)
    if not new or (new['start'], new['end'], new['label']) != (start, end, name) \
            or _readings(out) != [(down(ln), *r) for ln, *r in _readings(text or '')]:
        return None, None
    return out, at + 1


def _times(m):
    return m.string[m.end(2):m.start(7)].strip()


def _nest_under(text, start, end, label, tasks):
    cat, title, loc = split_label(label)
    if not cat or not title:
        return None
    tops = parse(text, stretch=True)['items']
    raw = parse(text, stretch=False)['items']
    for k, (nb, nb0) in enumerate(zip(tops, raw)):
        if nb['struck'] or nb['gate'] or nb['cat'].lower() != cat.lower():
            continue
        if nb['start'] > end or nb['end'] < start:
            continue
        lines = text.split('\n')
        origin = list(range(len(lines)))
        head = nb['line'] - 1
        stop = tops[k + 1]['line'] - 1 if k + 1 < len(tops) else len(lines)
        while stop > head + 1 and not lines[stop - 1].strip():
            stop -= 1
        pad = ' ' * (nb['kids'][0]['indent'] if nb['kids'] else nb['indent'] + 2)
        want = {}
        if nb['kids'] or not nb['title']:
            at = next((kd['line'] - 1 for kd in nb['kids'] if kd['start'] > start), stop)
        else:
            m = LINE_RE.match(lines[head])
            tl = [t['line'] - 1 for t in nb['tasks']]
            kid = [f"{pad}{_times(m)} {join_label('', nb['title'], nb['loc'])}"] + ['  ' + lines[i] for i in tl]
            lines[head] = f"{m.group(1)}{clock(nb0['start'])}-{clock(nb0['end'])}. {nb['cat']}:"
            origin[head] = None
            for i in sorted(tl, reverse=True):
                del lines[i]
                del origin[i]
            first = start < nb0['start']
            lines[head + 1:head + 1] = kid
            origin[head + 1:head + 1] = [None] * len(kid)
            want[head + 1] = (nb0['start'], nb0['end'])
            at = head + 1 if first else head + 1 + len(kid)
        new = [f'{pad}{clock(start)}-{clock(end)}. {join_label("", title, loc)}'] + \
              [task_line(len(pad) + 2, *t) for t in tasks]
        lines[at:at] = new
        origin[at:at] = [None] * len(new)
        want = {(i + len(new) if i >= at else i): se for i, se in want.items()}
        want[at] = (start, end)
        span = (min(start, nb0['start']), max(end, nb0['end']))
        if span != (nb0['start'], nb0['end']) or origin[head] is None:
            want[head] = span
            origin[head] = None
        return lines, origin, want, at
    return None


def nest_typed(text, base):
    key = lambda it: (it['start'], it['end'], full_label(it).lower())
    old = {key(it) for it in parse(base or '', stretch=False)['items']}
    loose = lambda it: not (it['struck'] or it['gate'])
    for _ in range((text or '').count('\n') + 1):
        tops, wide = parse(text, stretch=False)['items'], parse(text)['items']
        moves = sorted((b for b in tops if loose(b) and not b['kids'] and b['cat'] and b['title'] and any(
            a is not b and loose(a) and (a['title'] or a['kids'])
            and a['cat'].lower() == b['cat'].lower()
            and aw['start'] <= b['end'] and aw['end'] >= b['start']
            and not (key(a) in old and key(b) in old)
            for a, aw in zip(tops, wide))), key=lambda b: key(b) in old)
        for move in moves:
            rest, err = remove_block(text, move)
            out = rest and insert_block(rest, move['start'], move['end'], full_label(move),
                                        [(t['text'], t['id'], t['struck']) for t in move['tasks']])[0]
            if out and key(move) not in {key(it) for it in parse(out, stretch=False)['items']}:
                text = out
                break
        else:
            return text
    return text


def find_block(text, line=None, start=None, label=None):
    for it, _ in walk(parse(text or '', stretch=False)['items']):
        if (line and it['line'] == line) or (line is None and it['start'] == start
                                             and full_label(it).lower() == (label or '').lower()):
            return it
    return None


def full_label(it):
    return join_label(it['cat'], it['title'], it['loc']) or label_of(it)


def template(text):
    text = text or ''
    reads = _readings(text)
    want_at = {ln: (a, b) for ln, a, b, struck in reads if not struck}
    gone = {ln for ln, _, _, struck in reads if struck}
    keep, want = [], {}
    for n, (clean, whole, raw) in enumerate(_lines(text), 1):
        if whole or n in gone or TASK_RE.match(raw) or TASK_RE.match(clean):
            continue
        line = re.sub(r'^(\s*)!\s*', r'\1', clean.rstrip()) if LINE_RE.match(clean) else clean.rstrip()
        if not line.strip() and (not keep or not keep[-1].strip()):
            continue
        if n in want_at:
            want[len(keep)] = want_at[n]
        keep.append(line)
    while keep and not keep[-1].strip():
        keep.pop()
    out = _settle(keep, want)
    return '\n'.join(out if out is not None else keep)


def nest_block(text, it, start):
    if it['gate']:
        return None, None, 'A photo gate stands alone: it does not nest under a block.'
    rest, err = remove_block(text, it)
    if err:
        return None, None, err
    out, line = insert_block(rest, start, start + it['end'] - it['start'], full_label(it),
                             [(t['text'], t['id'], t['struck']) for t in it['tasks']])
    if out is None:
        return None, None, 'That time cannot be written into the plan without changing its other lines.'
    if not any(k['line'] == line and p for k, p in walk(parse(out, stretch=False)['items'])):
        return None, None, 'It shares no category with a block there, so it does not nest.'
    return out, line, None


def take_blocks(text, picked):
    text, units, _, err = _lift(text, picked)
    return text, units, err


def is_bare(it):
    return not (it['title'] or it['loc'] or it['tasks'] or it['gate'])


def _lift(text, picked):
    text = text or ''
    pairs = list(walk(parse(text, stretch=False)['items']))
    picked = set(picked)
    if picked - {it['line'] for it, _ in pairs if not it['struck']}:
        return None, None, None, 'That block is no longer in the plan.'
    for it, _ in reversed(pairs):
        live = [k for k in it['kids'] if not k['struck']]
        if live and is_bare(it) and all(k['line'] in picked for k in live):
            picked.add(it['line'])
    inside = {k['line'] for it, _ in pairs if it['line'] in picked for k, _ in walk(it['kids'])}
    units = []
    for it, _ in pairs:
        if it['line'] in picked and it['line'] not in inside:
            units.append({'line': it['line'], 'start': it['start'], 'end': it['end'], 'label': full_label(it),
                          'gate': 2 if it['strict'] else int(it['gate']),
                          'tasks': [(t['text'], t['id'], t['struck']) for t in it['tasks']],
                          'under': _under(text, it), 'loose': _loose(it)})
    moved = {it['line']: it['line'] for it, _ in pairs if not it['struck']}
    for u in units:
        text, step, err = _take_out(text, find_block(text, line=moved[u['line']]))
        if err:
            return None, None, None, err
        moved = {was: step[now] for was, now in moved.items() if now in step}
    alone = {moved[it['line']] - 1: (it['start'], it['end']) for it, _ in pairs if it['line'] in moved and it['kids']
             and not any(k['line'] in moved for k in it['kids'])}
    if alone:
        want = {ln - 1: (a, b) for ln, a, b, struck in _readings(text) if not struck}
        lines = _settle(text.split('\n'), {**want, **alone})
        if lines is None:
            return None, None, None, 'Taking it out would change how the lines after it read.'
        text = '\n'.join(lines)
    return text, units, moved, None


def _loose(it):
    kids = [k for k in it['kids'] if not k['struck']]
    inside = [g for k in kids for g in _loose(k)]
    if kids and is_bare(it):
        return inside
    held = 0 if it['gate'] else len({m for k in kids 
                                     for m in range(max(k['start'], it['start']), min(k['end'], it['end']))})
    return [{'label': full_label(it), 'dur_min': max(15, it['end'] - it['start'] - held),
             'tasks': [t['id'] for t in it['tasks'] if t['id'] and not t['struck']],
             'gate': 2 if it['strict'] else int(it['gate']), 'start': it['start']}] + inside


def loosen(text, picked):
    text, units, err = take_blocks(text, picked)
    return text, units and [g for u in units for g in u['loose']], err


def rest_of(text, keep, now):
    out = []

    def whole(it):
        if it['struck']:
            return True
        return it['line'] not in keep and it['end'] > now and not (it['gate'] and it['start'] <= now) \
            and all(whole(k) for k in it['kids'])

    def look(items):
        for it in items:
            if it['struck'] or it['line'] in keep:
                continue
            if whole(it):
                out.append(it['line'])
            else:
                look(it['kids'])
    look(parse(text or '')['items'])
    return out


def put_blocks(text, units, minutes):
    for u in units:
        start, end = u['start'] + minutes, u['end'] + minutes
        under = [(ln, se and (se[0] + minutes, se[1] + minutes)) for ln, se in u['under']]
        spans = [(start, end)] + [se for _, se in under if se]
        if min(a for a, _ in spans) < 0 or max(a for a, _ in spans) >= NIGHT_END or max(b for _, b in spans) > 2880:
            return None, 'That is outside the day.'
        text = insert_block(text, start, end, u['label'], u['tasks'], u['gate'], under)[0]
        if text is None:
            return None, 'That time cannot be written into the plan without changing its other lines.'
    return text, None


def retime(text, want, out=()):
    text = text or ''
    if out:
        return _retime_out(text, want, out)
    lines = text.split('\n')
    P = parse(text)
    live = {it['line']: it for it, _ in walk(P['items']) if not it['struck']}
    if set(want) - set(live):
        return None, 'That block is no longer in the plan.'
    if any(not 0 <= a < b <= 2880 or a >= NIGHT_END for a, b in want.values()):
        return None, 'That is outside the day.'
    hours = {ln: want.get(ln, (it['start'], it['end'])) for ln, it in live.items()}
    pins = {ln: want.get(ln, (a, b)) for ln, a, b, struck in _readings(text) if not struck}
    for ln, se in want.items():
        _write_as_was(lines, ln - 1, *se)
    order = _by_start(P, lines, want)
    for origin in ([order] if order else []) + [range(len(lines))]:
        at = {o + 1: i for i, o in enumerate(origin)}
        out = _settle([lines[o] for o in origin], {at[ln]: se for ln, se in pins.items()})
        if out is None:
            continue
        out = '\n'.join(out)
        now = {it['line']: (it['start'], it['end']) for it, _ in walk(parse(out)['items']) if not it['struck']}
        if now == {at[ln] + 1: se for ln, se in hours.items()}:
            return out, None
    return None, 'That time cannot be written into the plan without changing its other lines.'


def _retime_out(text, want, out):
    ends = lambda t, gone=(): [it for it, _ in walk(parse(t)['items']) if not it['struck']
                               and all(k['struck'] or k['line'] in gone for k in it['kids'])]
    said = lambda it, se: (full_label(it).lower(), *se)
    aim = sorted(said(it, want.get(it['line'], (it['start'], it['end']))) for it in ends(text, out))
    left, units, moved, err = _lift(text, out)
    if err or any(u['line'] not in want for u in units):
        return None, err or 'A block that leaves another needs its hours.'
    stay = {moved[ln]: se for ln, se in want.items() if ln in moved}
    if stay:
        left, err = retime(left, stay)
    for u in units:
        if err:
            return None, err
        left, err = put_blocks(left, [u], want[u['line']][0] - u['start'])
    if not err and sorted(said(it, (it['start'], it['end'])) for it in ends(left)) != aim:
        err = 'That time cannot be written into the plan without changing its other lines.'
    return (None, err) if err else (left, None)


def _write_as_was(lines, idx, start, end):
    m = LINE_RE.match(lines[idx])
    if m and max(int(m.group(3)), int(m.group(5))) <= 12:
        said = [clock(t if t % 1440 < 60 else (t - 60) % 720 + 60) for t in (start, end)]
        lines[idx] = f'{m.group(1)}{m.group(2)}{"-".join(said)}. {m.group(7)}'.rstrip()


def _by_start(P, lines, want):
    starts = lambda items: {it['line']: want.get(it['line'], (it['start'], it['end']))[0] for it in items}

    def sort(items, fixed, end):
        at = starts(items)
        marks = sorted(set(at) | fixed)
        ends = dict(zip(marks, marks[1:] + [end]))
        turn, out = iter(sorted((ln for ln in marks if ln in at), key=at.get)), []
        kids = {it['line']: it['kids'] for it in items}
        for ln in marks:
            ln = next(turn) if ln in at else ln
            under = kids.get(ln)
            first = min((k['line'] for k in under), default=0) if under else ends[ln]
            out += range(ln, first)
            if under:
                out += sort(under, set(), ends[ln])
        return out
    marks = [it['line'] for it in P['items']] + [f['line'] for f in P['frames'] if not f['indent']]
    if not marks:
        return None
    out = list(range(1, min(marks))) + sort(P['items'], {f['line'] for f in P['frames'] if not f['indent']}, len(lines) + 1)
    return None if out == list(range(1, len(lines) + 1)) else [ln - 1 for ln in out]


def _under(text, it):
    lines, out = text.split('\n'), {}
    for k, _ in walk(it['kids']):
        out[k['line']] = None if k['struck'] else (k['start'], k['end'])
        out.update({t['line']: None for t in k['tasks']})
    said = []
    for ln, se in sorted(out.items()):
        words = lines[ln - 1].lstrip()
        pad = len(lines[ln - 1][:-len(words)].replace('\t', '  ')) - it['indent']
        said.append((' ' * max(0, pad) + words, se))
    return said


def remove_block(text, it, whole=False):
    if it['kids'] and not whole:
        return None, 'It holds blocks of its own: take those out of the plan first.'
    text, _, err = _take_out(text, it)
    return text, err


def _take_out(text, it):
    lines = (text or '').split('\n')
    gone = {n - 1 for k, _ in walk([it]) for n in [k['line']] + [t['line'] for t in k['tasks']]}
    old = [r for r in _readings(text) if not r[3] and r[0] - 1 not in gone]
    keep = [l for i, l in enumerate(lines) if i not in gone]
    shift = lambda ln: ln - 1 - sum(1 for g in gone if g < ln - 1)
    want = {shift(ln): (a, b) for ln, a, b, _ in old}
    parent = next((p for k, p in walk(parse(text or '', stretch=False)['items']) if k['line'] == it['line']), None)
    folded = None
    if parent:
        keep, want, folded = _fold(keep, want, parent, shift, it)
    out = _settle(keep, want)
    if out is None:
        return None, None, 'Taking it out would change how the lines after it read.'
    moved = {ln: shift(ln) + 1 for ln, *_ in old}
    if folded:
        head, at = shift(parent['line']) + 1, folded + 1
        moved = {ln: head if to == at else to - (to > at) for ln, to in moved.items() if to != head}
    return '\n'.join(out), moved, None


def _fold(keep, want, parent, shift, gone):
    kids = [k for k in parent['kids'] if k['line'] != gone['line'] and not k['struck']]
    if not kids:
        return keep, want, None
    head = shift(parent['line'])
    a, b = parent['start'], parent['end']
    if a == gone['start']:
        a = max(a, min(k['start'] for k in kids))
    if b == gone['end']:
        b = min(b, max(k['end'] for k in kids))
    want[head] = (a, b)
    if not is_bare(parent) or len(kids) > 1 or kids[0]['kids'] or len(parent['kids']) != 2:
        return keep, want, None
    kid = kids[0]
    at = shift(kid['line'])
    m = LINE_RE.match(keep[head])
    keep[head] = f"{m.group(1)}{_times(LINE_RE.match(keep[at]))} {join_label(parent['cat'], kid['title'], kid['loc'])}"
    cut = kid['indent'] - parent['indent']
    for t in kid['tasks']:
        i = shift(t['line'])
        if not keep[i][:cut].strip():
            keep[i] = keep[i][cut:]
    del keep[at]
    want = {(i - 1 if i > at else i): se for i, se in want.items() if i != at}
    want[head] = (kid['start'], kid['end'])
    return keep, want, at
