
DAYS = 'Weekdays are digits: 0 is Monday, 6 is Sunday ("024" is Mon, Wed, Fri).'

PLAN_GRAMMAR = """A day's plan is text, one line per block, in order:

12:40-14. HIS201: A4 @ Library      a time range, a full stop, then "Category: title @ place"
  * Finish Q3 [2b1]                  a to-do on the block above; [2b1] is its id in hex. KEEP it exactly.
  * Buy pens                         a new to-do has no id; the app writes one in
  * ~~Submit~~ [2b2]                 crossed out: finishing that to-do
19-21. CWR201:                       a category alone, holding the blocks indented under it
  19-19:10. Walk to the library
  19:10-21. Find book, read
15-17. @ LIBRARY.                     only a place: where he has to be, taking no hours
!12-12:10. Photo of problems 1-4     ! makes it a PHOTO GATE (money may ride on it), !! a strict one
~~16-17. Gym~~                       crossed out: draws nothing

- Write 24-hour times. An hour of 12 or less is read as the next one at or after the line before, so 1 after 9 is
  13:00. A line may start after midnight, up to 06:00: 23:30-0:30, then 0:30-1.
- A category is an area's name, or any word; the same word always has the same colour.
- To-dos left when their block ends go back to the to-do list by themselves.
- A photo gate's line locks when its hours begin: until the day is over it cannot be changed."""

TOPICS = {
    'plan': ("a day's plan, its blocks and photo gates", PLAN_GRAMMAR + '\n\nUse the plan_ tools; these are what they '
             'send. Minutes count from the day\'s midnight.', [
        ('GET /api/day-plan/<ymd>', 'the plan; `suggestion` on an empty day is an earlier plan to start from'),
        ('PUT /api/day-plan/<ymd>', '{body, base: the text yours was made from, nest: true to put a new block under one of its category}, or {replaces: true|false}'),
        ('GET /api/day-plans/find', '?q=words: the days whose plan has a block or place by that name'),
        ('POST /api/plan-blocks/nest', '{date, line, start: minutes}: put a block under another of its category there'),
        ('POST /api/plan-blocks/move', '{blocks: [{date, line}], days, minutes}'),
        ('POST /api/plan-blocks/retime', '{date, blocks: [{line, was: [start, end], to: [start, end]}]}'),
        ('POST /api/plan-blocks/float', '{date, line}: off the day, into groupings'),
        ('GET /api/plan-gates', '?date=: its photo gates, where each stands and what was sent'),
    ]),
    'groupings': ('blocks with no time yet, and the to-dos in them', 'Use the grouping_ tools and task_move.', [
        ('GET /api/groups', 'all of them, with their tasks'),
        ('POST /api/groups', '{label, dur_min: 15 to 960, gate: 0|1|2, a photo gate or a strict one, only if he '
         'asked}'),
        ('PATCH /api/groups/<int:id>', '{label, dur_min}, or {title} to keep its category and place'),
        ('DELETE /api/groups/<int:id>', 'its to-dos go back to the to-do list'),
        ('POST /api/groups/<int:id>/tasks', '{item_id, position}'),
        ('DELETE /api/groups/<int:id>/tasks/<int:item_id>', 'take a to-do out'),
        ('POST /api/groups/<int:id>/place', '{date, start_min}: it becomes a line of that plan'),
        ('POST /api/groups/<int:id>/float', 'only for one placed before 2026-11-28'),
    ]),
    'tasks': ('to-dos, the inbox, waiting, someday, what is on a day', """Use the task_ tools; these are the rest.
An item's fields, for POST and PATCH /api/inbox: content; status (null: captured, not clarified; active; waiting;
on_hold: someday); area_id or domain_id; project_id; list_id; on_projects (true: loose on Projects, off the to-do
list); defer_until (hidden until that day); deadline; notes; tags (space-separated: p1 p2 p3 priority, 5m 15m 45m 2h
estimate, multitask, his own); waiting_on; chase_on; after_id (waits for that item); started_at (its dot);
entered_at "now" (back to the end of the list); kind "project" or "item"; group_id null (out of its grouping).
There is no archive: finishing and deleting are the same DELETE.""", [
        ('GET /api/inbox', 'captured things waiting in Clarify'),
        ('GET /api/inbox/active', 'every action he could do now'),
        ('GET /api/inbox/deferred', 'what comes back on a later day'),
        ('GET /api/map', 'everything on Projects: active, waiting and someday, flat (project_id says what holds it)'),
        ('GET /api/inbox/<int:id>', 'one item'),
        ('POST /api/inbox', '{content, status, ...}; {content} alone captures it'),
        ('PATCH /api/inbox/<int:id>', 'any of the fields above; only what is sent changes'),
        ('DELETE /api/inbox/<int:id>', 'done, or deleted'),
        ('GET /api/inbox/<int:id>/snapshot', 'all of an item; take it BEFORE a delete to be able to undo it'),
        ('POST /api/inbox/restore', 'the snapshot, as it came: puts the item back'),
        ('POST /api/inbox/<int:id>/push', 'not today: hidden until tomorrow, and counted'),
        ('GET /api/engage/placements', '?date= or ?from=: the to-dos put on days'),
        ('POST /api/engage/placements', '{date, item_id, minute, anchor}: on what starts at that minute; anchor '
         '"<uid>|<start>" puts it on that event'),
        ('DELETE /api/engage/placements/<int:item_id>', '?date=: off that day'),
        ('GET /api/calendar/tasks', '?from=&to=: every placed to-do in a range'),
    ]),
    'projects': ('projects and what is in them, areas, domains, the Horizons pages', """A project is an item of kind
"project"; its actions are items with its project_id, and projects nest. An area belongs to a domain or to none.
The Horizons documents are settings: horizon_areas, horizon_goals, horizon_purpose (topic settings).""", [
        ('GET /api/projects', '?area_id= to narrow; action_count 0 means it has no next action'),
        ('POST /api/projects', '{content, area_id or domain_id}; its actions: task_add with to=project'),
        ('PATCH /api/projects/<int:id>', '{content}: rename. Its other fields: PATCH /api/inbox/<id>'),
        ('DELETE /api/projects/<int:id>', 'the project and every action in it; ?actions=keep moves them up a level instead. '
         'Use project_delete, which can be undone'),
        ('POST /api/inbox/<int:id>/project', 'start a project from an item in a list; the item stays there'),
        ('POST /api/inbox/<int:id>/to-list', '{list_id}: a whole project (or action) becomes one item of a list, its '
         'steps in its notes'),
        ('GET /api/areas', 'all areas'),
        ('POST /api/areas', '{name, domain_id}'),
        ('PATCH /api/areas/<int:id>', 'ONE of {name}, {domain_id}, {active}, {type}, {qr_node_id: the gate it is tied to}'),
        ('DELETE /api/areas/<int:id>', 'ask first: things are filed under it'),
        ('PUT /api/areas/order', '{ids: [every area, in order]}'),
        ('GET /api/domains', 'all domains'),
        ('POST /api/domains', '{name, color: "#rrggbb"}'),
        ('PATCH /api/domains/<int:id>', '{name, active, color}'),
        ('DELETE /api/domains/<int:id>', 'ask first'),
        ('GET /api/vision', 'the photos on Vision'),
        ('DELETE /api/vision/<name>', 'ask first: the photo is gone'),
    ]),
    'lists': ('the Lists page: directories, lists, documents', """GET /api/ref gives every entry: kind "dir", "list"
(its items are to-dos, moved with task_move and added with task_add to=list) or "doc" (markdown in body), and the
parent_id of its directory (null: at the top). A document's text is replaced whole, so send `base`, the body you read:
if he changed it since, nothing is written.""", [
        ('GET /api/ref', 'everything on the page, items included'),
        ('POST /api/ref/lists', '{name, kind: "list"|"doc"|"dir", parent_id, body}'),
        ('PATCH /api/ref/lists/<int:id>', '{name}, {parent_id} to move it, or {body, base}'),
        ('POST /api/ref/lists/<int:id>/append', '{text}: add to the end of a document'),
        ('POST /api/ref/delete', '{ids, contents: true|false}: a directory with what is in it, or without. KEEP the '
         'answer: /api/ref/restore takes it to put all of it back. Ask first'),
        ('POST /api/ref/restore', 'what /api/ref/delete answered'),
        ('DELETE /api/ref/lists/<int:id>', 'the same with no way back; use /api/ref/delete'),
    ]),
    'week': ('weekly blocks, and one date\'s changes to them', 'Use the week_ and day_ tools. ' + DAYS +
             ' priority (1 to 3) is the one field they do not carry.', [
        ('GET /api/blocks', 'the weekly blocks'),
        ('POST /api/blocks', '{label, color, days: [0..6], start_time, end_time, area_id, domain_id, location_id, '
         'description, priority}'),
        ('PATCH /api/blocks/<int:id>', 'the whole row, its day_of_week as digits; {active}; or with effective_from only what changes'),
        ('DELETE /api/blocks/<int:id>', '?effective_from='),
        ('DELETE /api/blocks/<int:id>/scheduled/<field>', 'call off a scheduled change'),
        ('GET /api/overrides', '?date=: what is different that day'),
        ('POST /api/overrides', '{block_id, date, cancelled, start_time, end_time}'),
        ('DELETE /api/overrides/<int:id>', 'that day follows the week again'),
        ('GET /api/day-blocks', '?from=&to='),
        ('POST /api/day-blocks', '{date, start_min, end_min, label, color, ...}'),
        ('GET /api/day-blocks/<int:id>', 'one'),
        ('PATCH /api/day-blocks/<int:id>', 'any of its fields'),
        ('DELETE /api/day-blocks/<int:id>', 'remove it'),
        ('GET /api/blocks/day', '?date=&all=1: the blocks in force that day'),
        ('GET /api/calendar/days', '?from=&to=: blocks, changes and plans, by day'),
        ('GET /api/engage/day', 'today as Now reads it'),
        ('GET /api/blocks/export.ics', 'the blocks as a calendar file'),
    ]),
    'events': ('Google Calendar events and which calendars are read', """An event's times are its own: moving or
hiding one is this app's alone and never reaches Google. Only an event made here can be deleted from Google, by the
event_id its creation answered. uid and start are the event's from GET /api/gcal (orig_start when it has one).""", [
        ('GET /api/gcal', 'every event, a wide range: use days_view for a few days'),
        ('POST /api/gcal/events', '{summary, date, start: "HH:MM", end}: makes it IN GOOGLE; ask first if others see '
         'that calendar'),
        ('DELETE /api/gcal/events/<event_id>', '?uid=: one made here'),
        ('POST /api/gcal/moves', '{uid, start, new_start, new_end}: full local times, 2026-12-27T14:00:00'),
        ('DELETE /api/gcal/moves', '{uid, start}: back where Google has it'),
        ('GET /api/dismissals', 'what is hidden from the calendar'),
        ('POST /api/dismissals', '{type: "event", key: "<uid>|<start>"} hides it; or {type: "block", key: '
         '"<block id>:<date>"}, which only hides (day_cancel_block cancels)'),
        ('DELETE /api/dismissals', 'the same body: show it again'),
        ('POST /api/gcal/refresh', 'read Google again now'),
        ('GET /api/calendars', 'the calendars read'),
        ('POST /api/calendars', '{url: its secret iCal address, color}'),
        ('PATCH /api/calendars/<int:id>', '{name, color, active}'),
        ('DELETE /api/calendars/<int:id>', 'stop reading it; ask first'),
    ]),
    'recurring': ('to-dos and projects that repeat, and actions an event brings', DAYS + """
kind: weekly (days_of_week, interval in weeks); every_n_days (interval); monthly_date (the anchor's day, interval in
months, 12 is yearly); monthly_nth (nth, weekday). anchor_date is the first day it can fall on.""", [
        ('GET /api/recurring', 'all of them'),
        ('POST /api/recurring', '{name, kind, anchor_date, interval, days_of_week, nth, weekday, area_id or domain_id, '
         'project_id, notes, spawn: "item"|"project", deadline_md: "MM-DD"}'),
        ('PATCH /api/recurring/<int:id>', 'any of those, and {active: 0|1} to pause'),
        ('DELETE /api/recurring/<int:id>', 'it stops coming back; one already on the list stays'),
        ('GET /api/occasions', 'a word in an event\'s title, and the to-dos such an event brings'),
        ('POST /api/occasions', '{name, match_text}'),
        ('PATCH /api/occasions/<int:id>', '{name, match_text, active}'),
        ('DELETE /api/occasions/<int:id>', 'ask first'),
        ('POST /api/occasions/<int:id>/items', '{content, area_id, project_id, tags, notes}'),
        ('DELETE /api/occasions/items/<int:item_id>', 'take one of its to-dos out'),
        ('GET /api/routine-items', 'checklists kept on routine areas'),
        ('POST /api/routine-items', '{area_id, content}'),
        ('PATCH /api/routine-items/<int:id>', '{content, done}'),
        ('DELETE /api/routine-items/<int:id>', 'remove a line'),
        ('POST /api/routine-items/restore', 'the row, as it was: put it back'),
    ]),
    'gates': ('gates: their days, schedules, proof, tags and record', """Use the gates_ tools (list_gates, get_day,
set_day_window, call_off_day, set_weekly_schedule and so on). Real money rides on gates: ask before any change he did
not spell out. Making one harder is at once; making one easier, pausing or deleting waits 24 hours; in the last 24
hours before it closes a day can only get harder; a judged day never changes. The app refuses the rest in words: say
them to him. """ + DAYS + """
A gate's fields: label, source_uid (a schedule's uid), proof_mode (link, tag, hours), strict (0|1), all_day (0|1),
target_minutes (hours gates), geofence_lat, geofence_lng, geofence_radius_m, days_of_week, window_start, window_end.
His bedtime and wake time are marks of their own (bedtime_view, bedtime_set). On a day their gate runs the gate sets
them; on any other day they move freely. Which gate each has is the setting qr_wake_node_id or qr_sleep_node_id.""", [
        ('GET /api/day-marks', 'the usual bedtime and wake time, and the gate of each'),
        ('PUT /api/day-marks/<role>', 'role wake or sleep. {time: "23:30"} usual every day, {time, days: [0 to 6, Monday 0]} on '
         'those; bedtime_set does this'),
        ('DELETE /api/day-marks/<role>', 'no such mark, and no gate for it: that end of the calendar goes back to midnight'),
        ('PUT /api/day-marks/<role>/days/<ymd>', '{time}: that night only'),
        ('DELETE /api/day-marks/<role>/days/<ymd>', 'that night is the usual one again'),
        ('GET /api/accountability/nodes', 'every gate'),
        ('POST /api/accountability/nodes', '{label, window_start, window_end, days_of_week} or {label, source_uid}; '
         'its other fields with a PATCH after'),
        ('PATCH /api/accountability/nodes/<int:id>', 'its fields, with effective_from to start later'),
        ('DELETE /api/accountability/nodes/<int:id>', 'delete it, 24 hours from now while it is on'),
        ('PATCH /api/accountability/nodes/<int:id>/disable', 'pause it, in 24 hours'),
        ('PATCH /api/accountability/nodes/<int:id>/activate', 'turn it on, or call a pause or deletion off'),
        ('DELETE /api/accountability/nodes/<int:id>/pending/<field>', 'call off one scheduled change'),
        ('GET /api/accountability/nodes/<int:id>/day', '?date=: one gate on one day, and its last two weeks'),
        ('POST /api/accountability/nodes/<int:id>/overrides', '{date, window_start, window_end, '
         'window_end_offset_days}, {date, skipped} or {date, hidden}'),
        ('DELETE /api/accountability/nodes/<int:id>/overrides/<date>', 'that day follows the schedule again'),
        ('GET /api/accountability/nodes/<int:id>/hours', '?date=: an hours gate\'s target and what is logged'),
        ('PUT /api/accountability/nodes/<int:id>/hours', '{date, minutes}: the day\'s total. Only the number HE gives '
         'you, never one you worked out: it is his proof'),
        ('GET /api/accountability/nodes/<int:id>/taps', 'the last taps, and why any was refused'),
        ('GET /api/accountability/outcomes', '?from=&to='),
        ('GET /api/gates/day', '?date=: every gate that day'),
        ('GET /api/gates/days', '?from=&to='),
        ('GET /api/gates/ledger', '?from=&to=: every judged day, met or missed, and what it cost'),
        ('GET /api/gates/charges', 'every miss: waiting, disputed, dropped or charged'),
        ('GET /api/gates/billing', 'what a miss costs, the cap, and whether charging is on'),
        ('GET /api/gates/lesson', 'the questions asked before charging can be switched on'),
        ('GET /api/nfc-tags', 'his NFC tags'),
        ('POST /api/nfc-tags', '{label, uid: 14 hex characters}'),
        ('PATCH /api/nfc-tags/<int:tag_id>', '{label}'),
        ('DELETE /api/nfc-tags/<int:tag_id>', 'ask first'),
        ('POST /api/accountability/nodes/<int:id>/tags', '{tag_id, days_of_week}: that tag clears that gate'),
        ('PATCH /api/accountability/tags/<int:tag_id>', 'the assignment\'s id: {days_of_week} or {active}'),
        ('DELETE /api/accountability/tags/<int:tag_id>', 'the tag no longer clears that gate'),
        ('GET /api/schedules', '?date=&unnamed=1: schedules by uid'),
        ('POST /api/schedules', '{kind: "rule", title, start: "2026-12-28T09:00:00", duration: "PT1H30M", '
         'recurrenceRules: [{"@type": "RecurrenceRule", frequency: "weekly", byDay: [{"@type": "NDay", day: "mo"}]}]}; '
         'or {kind: "schedule", title, entries: [uids]} for several together'),
        ('PATCH /api/schedules/<uid>', 'the same fields'),
        ('DELETE /api/schedules/<uid>', 'whatever used it keeps its hours'),
    ]),
    'places': ('saved places, and tags that show a to-do only where, when or on what it can be done',
               'A tag here is a word in an item\'s tags. An item whose tag does not match right now is hidden.', [
        ('GET /api/locations', 'his places'),
        ('GET /api/geocode', '?q=address: candidates with lat and lng'),
        ('POST /api/locations', '{name, lat, lng, radius_m}'),
        ('PATCH /api/locations/<int:id>', '{name, active}'),
        ('DELETE /api/locations/<int:id>', 'ask first'),
        ('GET /api/locations/<int:id>/items', '?date=: what can be done there'),
        ('GET /api/tag-locations', 'which tag means which place'),
        ('POST /api/tag-locations', '{tag, location_id}'),
        ('DELETE /api/tag-locations/<tag>', 'untie it'),
        ('GET /api/tag-times', 'which tag means which hours'),
        ('POST /api/tag-times', '{tag, source_uid: a schedule (topic gates)}'),
        ('DELETE /api/tag-times/<tag>', 'untie it'),
        ('GET /api/tag-devices', 'which tag means which device'),
        ('POST /api/tag-devices', '{tag, device: "pc"|"phone"}'),
        ('DELETE /api/tag-devices/<tag>', 'untie it'),
        ('GET /api/tag-daily', '?date=: the tags asked about each morning, and the answers'),
        ('POST /api/tag-daily', '{tag, on}'),
        ('POST /api/tag-daily/answer', '{tag, date, applies: true|false|null}'),
    ]),
    'tracking': ('daily questions, journal, habits, experiments, the weekly review', DAYS + """
These are his own answers: write only what he tells you, for the day he means.""", [
        ('GET /api/metrics', 'the daily questions'),
        ('POST /api/metrics', '{name, kind: scale|count|yesno|text|tags, prompt, scale_min, scale_max, unit, '
         'days_of_week, options}'),
        ('PATCH /api/metrics/<int:id>', 'any of those, and {active, position}'),
        ('DELETE /api/metrics/<int:id>', 'ask first; {active: 0} pauses it and keeps its answers'),
        ('GET /api/metrics/step/<int:step_id>', '?date=: one step\'s questions and answers'),
        ('PUT /api/metrics/entry', '{metric_id, step_id, date, value}'),
        ('GET /api/metrics/overview', '?days=&end='),
        ('GET /api/metrics/<int:id>/history', '?start=&end='),
        ('GET /api/journal', 'the journal by day'),
        ('PATCH /api/journal/<date>', '{bottleneck, problem, active_experiment, rating: 1 to 7, habit_mark: '
         'ehh|good|great}'),
        ('GET /api/habits', '?date=: habits and experiments'),
        ('POST /api/habits', '{content}'),
        ('PATCH /api/habits/<int:id>', '{status: forming|graduated|dropped, verdict}'),
        ('POST /api/habits/<int:id>/mark', '{date, mark: ehh|good|great, effort: auto|deliberate}'),
        ('POST /api/habit-experiments', '{content}; one runs at a time'),
        ('PATCH /api/habit-experiments/<int:id>', '{content}, {resolution, date, next} to end it, or {outcome: '
         'extend|habit|drop}'),
        ('POST /api/habit-experiments/<int:id>/reopen', 'undo the ending'),
        ('GET /api/gtd-review', 'the week\'s review'),
        ('POST /api/gtd-review/finish', '{week: its Monday, note, habit}'),
        ('GET /api/observations', '?since=: switches and interruptions'),
        ('POST /api/observations', '{kind: "switch"|"interruption", note}'),
        ('GET /api/sheets', 'the deadline list from his spreadsheet'),
        ('POST /api/sheets/refresh', 'read the spreadsheet again'),
        ('PATCH /api/sheets/<int:row_index>/done', 'mark a deadline done'),
    ]),
    'settings': ('display, timezone, the Horizons documents, connections, windows, check-ins he asks for', """PATCH /api/settings keys he
sets on the pages: theme (light|dark), timezone (GET /api/timezones, or any other IANA name), block_notice (1|0: the notification when a block
starts, on the computer and the phone), qr_wake_node_id and qr_sleep_node_id (the gate that sets his wake time and his bedtime on the days it runs; null for none), coach_rules (his Coach
preferences: how you answer him), horizon_areas, horizon_goals, horizon_purpose (markdown), lists_review. For the four documents send {key: text,
base: {key: the text you read}}, so an edit of his is never written over. Set no key you were not told of here.
Kept in each browser and out of your reach: which days and kinds of thing the Calendar shows, and filters.""", [
        ('GET /api/settings', 'all of them'),
        ('PATCH /api/settings', '{key: value, ...}'),
        ('GET /api/timezones', 'the ones it knows'),
        ('GET /api/config', 'Settings, Connections; a secret says only whether it is set'),
        ('PATCH /api/config', '{key: value}. notify_live 1|"" turns phone notifications on or off, notify_kind pushover|"" (ntfy) is what '
         'sends them. Never a password, token or key: he types those in Settings himself'),
        ('POST /api/notify/test', 'one test message to his phone; the answer says why it did not go'),
        ('GET /api/about', 'the app\'s address'),
        ('GET /api/login', 'whether signing in is on'),
        ('POST /api/panel/toggle', 'the small NOW window, on or off'),
        ('GET /api/now-steps', 'the steps still open on Now'),
        ('PATCH /api/now-steps/<int:id>', '{open: false} crosses one off, true brings it back'),
        ('GET /api/assistant/changes', 'what assistants changed, newest first'),
        ('GET /api/check-ins', 'the check-ins he asked for and has not closed; `due` once their time has come'),
        ('POST /api/check-ins', '{at: "2026-12-27T15:00", text: the question to ask then}. ONLY when he asked to be '
         'checked in on; the answer\'s `phone` says whether it can reach his phone'),
        ('PATCH /api/check-ins/<int:id>', '{at} moves it, {text} rewords it, {open: false} cancels it or marks it '
         'answered, true brings it back'),
    ]),
}

HIS = 'only the person does this'
WINDOW = "a keyboard shortcut's own door to this computer's windows"
MACHINE = 'one part of the app talking to another'
SOCIAL = 'the feature is switched off'

NOT_FOR = {
    'POST /api/plan-gates/<int:id>/proof': HIS,
    'POST /api/gates/charges/<int:id>/dispute': HIS,
    'PATCH /api/gates/billing': HIS,
    'POST /api/gates/lesson': HIS,
    'POST /api/claude/check': HIS,
    'PUT /api/nfc-tags/<int:tag_id>/keys': 'a secret, which he types himself',
    'DELETE /api/nfc-tags/<int:tag_id>/keys': 'a secret, which he clears himself',
    'POST /api/login/on': HIS,
    'POST /api/login/off': HIS,
    'POST /api/login/key': MACHINE,
    'GET /api/copies/requests': HIS,
    'POST /api/copies/requests/<copy>/<int:id>/decide': HIS,
    'POST /api/copies/requests/<copy>/<int:id>/build': HIS,
    'POST /api/vision': 'it takes a photo, and he has it',
    'POST /api/doc-images': 'it takes a photo, and he has it',
    'POST /api/claude/next-step': 'the field that asks you',
    'POST /api/now-steps': 'your NEXT line makes one',
    'POST /api/check-ins/<int:id>/told': MACHINE,
    'POST /api/claude/desk': MACHINE,
    'POST /api/claude/desk/<int:id>': MACHINE,
    'POST /api/plan-gates/judge': MACHINE,
    'POST /api/plan-gates/<int:id>/notified': MACHINE,
    'POST /api/plan-gates/proofs/<int:id>/verdict': MACHINE,
    'POST /api/arrival': MACHINE,
    'GET /api/locations/waypoints': MACHINE,
    'GET /api/owntracks/config': MACHINE,
    'GET /api/owntracks/install': MACHINE,
    'GET /api/batch': MACHINE,
    'POST /api/panel/clarify': WINDOW,
    'POST /api/panel/gcal': WINDOW,
    'POST /api/panel/hide': WINDOW,
    'POST /api/panel/interrupted': WINDOW,
    'POST /api/panel/privacy': WINDOW,
    'POST /api/panel/saved': WINDOW,
    'POST /api/panel/switch': WINDOW,
    'GET /api/social': SOCIAL,
    'GET /api/social/day': SOCIAL,
    'PUT /api/social/anchor': SOCIAL,
    'PATCH /api/social/levels/<int:id>': SOCIAL,
    'POST /api/social/reps': SOCIAL,
    'DELETE /api/social/reps/<int:id>': SOCIAL,
    'POST /api/social/specs': SOCIAL,
    'DELETE /api/social/specs/<int:id>': SOCIAL,
}

UNSAID = {
    'PUT /api/day-marks/<role>': ('usual',),
    'POST /api/plan-blocks/float': ('id', 'label', 'dur_min', 'tasks'),
    'POST /api/groups': ('id',),
    'POST /api/day-blocks': ('id',),
    'POST /api/inbox': ('capture_key',),
    'PATCH /api/inbox/<int:id>': ('pushed', 'sent_from'),
    'POST /api/accountability/nodes': ('weekly_windows',),
}


def plain(route):
    """`<int:id>` as a reader needs it: `<id>`."""
    return route.replace('<int:', '<')


def page(topic):
    about, notes, routes = TOPICS[topic]
    return '%s: %s\n\n%s\n\n%s' % (topic, about, notes, '\n'.join(
        '- %s: %s' % (plain(route), what) for route, what in routes))
