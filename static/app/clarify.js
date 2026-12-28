const CLARIFY_WINDOW = location.pathname.replace(/\/+$/, "") === "/clarify";

if (CLARIFY_WINDOW) document.documentElement.classList.add("clarify-strip");

function clarifyWindowApi() {
  const api = CLARIFY_WINDOW && window.pywebview && window.pywebview.api;
  return api && api.app_pick ? api : null;
}

function clarifyStripPage(on) {
  if (CLARIFY_WINDOW) document.documentElement.classList.toggle("clarify-strip", !on);
}

const clarifyView = {
  open: false,
  queue: [],
  total: 0,
  verb: "defer",
  action: "",
  tags: new Set,
  showDate: "",
  showTime: "",
  showDateFrom: "",
  flow: "todo",
  picking: null,
  calPick: "",
  calAnchor: null,
  refPick: null,
  projectId: null,
  projectName: "",
  who: "",
  chase: "",
  notes: "",
  due: "",
  refOpen: false,
  refDir: null,
  refLists: [],
  listQ: "",
  listAt: 0,
  listBase: null,
  projNotesOpen: false,
  areaId: null,
  domainId: null,
  projSearch: null,
  doVariant: "done",
  compose: null,
  peopleNames: [],
  tagVocab: [],
  single: false,
  external: false,
  forProject: null,
  forOccasion: null,
  forRecurring: null,
  project: false,
  after: null,
  filing: false,
  clockFor: null,
  clockStart: 0
};

const CLARIFY_ITEM_SEC = 120;

let clarifyClockTimer = null;

function clarifyClockLeft() {
  return Math.max(0, CLARIFY_ITEM_SEC - Math.floor((Date.now() - clarifyView.clockStart) / 1e3));
}

function clarifyClockText(left) {
  return Math.floor(left / 60) + ":" + String(left % 60).padStart(2, "0");
}

function paintClarifyClock() {
  const fill = document.getElementById("cl-timebar-fill");
  const clock = document.getElementById("cl-clock");
  if (!clarifyView.open || !fill || !clock) return false;
  const left = clarifyClockLeft();
  const text = clarifyClockText(left);
  if (clock.textContent !== text) {
    clock.textContent = text;
    fill.style.width = left / CLARIFY_ITEM_SEC * 100 + "%";
    clock.classList.toggle("cl-clock-out", left === 0);
  }
  return left > 0;
}

function clarifyClockRun() {
  clearInterval(clarifyClockTimer);
  clarifyClockTimer = null;
  if (!paintClarifyClock()) return;
  clarifyClockTimer = setInterval(() => {
    if (!paintClarifyClock()) {
      clearInterval(clarifyClockTimer);
      clarifyClockTimer = null;
    }
  }, 250);
}

async function clarifyLoadAux() {
  const [people, all, projects, refLists] = await Promise.all([ apiGet("/api/people", []), apiGet("/api/map", []), apiGet("/api/projects", []), apiGet("/api/ref", []) ]);
  clarifyView.refLists = Array.isArray(refLists) ? refLists : [];
  clarifyView.peopleNames = (Array.isArray(people) ? people : []).map(p => p.name).filter(Boolean).slice(0, 8);
  const observed = [ ...new Set((Array.isArray(all) ? all : []).flatMap(itemTags)) ].filter(t => !EST_TAGS.includes(t) && !DEVICE_TAGS.includes(t)).sort();
  clarifyView.tagVocab = [ ...EST_TAGS, ...DEVICE_TAGS, ...observed ];
  state.projects = Array.isArray(projects) ? projects : [];
}

async function openClarify() {
  state.inbox = await fetch("/api/inbox").then(r => r.json());
  renderInbox();
  await clarifyLoadAux();
  const device = currentDevice();
  const tagDev = deviceTagMap();
  clarifyView.queue = [ ...state.inbox ].filter(i => itemOnDevice(i, device, tagDev)).sort((a, b) => (a.captured_at || "").localeCompare(b.captured_at || "") || a.id - b.id);
  clarifyView.total = clarifyView.queue.length;
  clarifyView.single = false;
  clarifyView.fromProjects = false;
  clarifyView.external = !clarifyView.queue.length;
  clarifyView.open = true;
  clarifyView.clockFor = null;
  clarifyResetItem();
  renderClarify();
}

async function openClarifyNewAction(project, after) {
  await clarifyLoadAux();
  clarifyView.queue = [];
  clarifyView.total = 0;
  clarifyView.single = false;
  clarifyView.external = true;
  clarifyView.open = true;
  clarifyView.after = after || null;
  clarifyView.forProject = {
    id: project.id,
    name: project.content || project.name,
    areaId: project.area_id || null
  };
  clarifyResetItem();
  renderClarify();
  setTimeout(() => {
    const el = document.getElementById("cl-action");
    if (el) el.focus();
  }, 30);
}

async function openClarifyForItem(item, after, flow) {
  await clarifyLoadAux();
  clarifyView.queue = [ item ];
  clarifyView.total = 1;
  clarifyView.single = true;
  clarifyView.external = false;
  clarifyView.open = true;
  clarifyView.after = after || null;
  clarifyResetItem();
  clarifyView.fromProjects = flow === "project";
  if (clarifyFlowMode() && (item.on_projects || item.kind === "project" || flow === "project")) {
    clarifyView.flow = "project";
  } else if (clarifyFlowMode() && item.list_id) {
    const l = (clarifyView.refLists || []).find(x => x.id === item.list_id);
    clarifyView.flow = "list";
    if (l) clarifyView.refPick = {
      kind: "list",
      id: l.id,
      label: l.name
    };
  }
  renderClarify();
}

async function openClarifyForOccasion(occ, item, after) {
  await clarifyLoadAux();
  clarifyView.queue = item ? [ item ] : [];
  clarifyView.total = item ? 1 : 0;
  clarifyView.single = !!item;
  clarifyView.external = !item;
  clarifyView.open = true;
  clarifyView.after = after || null;
  clarifyView.forOccasion = {
    id: occ.id,
    name: occ.name
  };
  clarifyResetItem();
  clarifyView.verb = "defer";
  clarifyView.showDate = "";
  clarifyView.showTime = "";
  renderClarify();
  setTimeout(() => {
    const el = document.getElementById("cl-action");
    if (el) el.focus();
  }, 30);
}

async function openClarifyForRecurring(task, after) {
  await clarifyLoadAux();
  clarifyView.queue = [];
  clarifyView.total = 0;
  clarifyView.single = false;
  clarifyView.external = false;
  clarifyView.open = true;
  clarifyView.after = after || null;
  clarifyResetItem();
  clarifyView.forRecurring = {
    id: task ? task.id : null,
    interval: task ? task.interval || 12 : 12,
    anchor: task ? task.anchor_date : recNextAnchor(),
    dueMd: task ? task.deadline_md || "" : "",
    active: task ? !!task.active : true
  };
  clarifyView.action = task ? task.name : "";
  clarifyView.notes = task ? task.notes || "" : "";
  clarifyView.areaId = task && task.area_id || null;
  clarifyView.domainId = task && !task.area_id ? task.domain_id || null : null;
  clarifyView.verb = "active";
  clarifyView.project = true;
  renderClarify();
  setTimeout(() => {
    const el = document.getElementById("cl-action");
    if (el) el.focus();
  }, 30);
}

function recNextAnchor() {
  const d = new Date;
  d.setMonth(d.getMonth() + 1);
  return formatDateYMD(d);
}

function recDueLabel(md) {
  if (!md) return "";
  const [m, d] = String(md).split("-").map(x => parseInt(x));
  if (!m || !d) return "";
  return new Date(2001, m - 1, d).toLocaleDateString(undefined, {
    day: "numeric",
    month: "long"
  });
}

function recDueInputValue(rec) {
  const year = (rec.anchor || "").slice(0, 4) || String((new Date).getFullYear());
  return `${year}-${rec.dueMd}`;
}

function recMdFromDate(ymd) {
  return ymd && ymd.length >= 10 ? ymd.slice(5, 10) : "";
}

async function saveClarifyRecurring() {
  const rec = clarifyView.forRecurring;
  const name = clarifyView.action.trim();
  if (!name) {
    toast("Name the outcome first");
    return;
  }
  if (!rec.anchor) {
    toast("Say when the first one starts");
    return;
  }
  const body = {
    name: name,
    ...clarifyFiling(),
    kind: "monthly_date",
    interval: rec.interval,
    anchor_date: rec.anchor,
    spawn: "project",
    deadline_md: rec.dueMd || null,
    notes: clarifyView.notes
  };
  const res = rec.id ? await apiSend(`/api/recurring/${rec.id}`, "PATCH", Object.assign({
    active: rec.active ? 1 : 0
  }, body)) : await apiSend("/api/recurring", "POST", body);
  if (!res.ok) {
    toast((await res.json().catch(() => ({}))).error || "Could not save it");
    return;
  }
  toast(rec.id ? "Saved" : `"${name}" comes back ${recPeriodLabel(rec.interval)}`);
  closeClarify();
}

const STICKY_IDLE_MS = 24 * 60 * 60 * 1e3;

const STICKY_FIELDS = {
  showDate: "idle",
  clProject: "idle",
  clCal: "idle",
  clList: "idle"
};

function stickyGet(field) {
  try {
    const raw = JSON.parse(localStorage.getItem("sticky." + field) || "null");
    if (!raw) return null;
    if (STICKY_FIELDS[field] === "day") {
      if (raw.day !== wallDay()) return null;
    } else if (Date.now() - (raw.at || 0) >= STICKY_IDLE_MS) {
      return null;
    }
    return raw.value;
  } catch (e) {
    return null;
  }
}

function stickyUse(field) {
  const value = stickyGet(field);
  if (value != null && value !== "") stickyRemember(field, value);
  return value;
}

function stickyRemember(field, value) {
  if (!(field in STICKY_FIELDS)) return;
  if (value == null || value === "") return;
  localStorage.setItem("sticky." + field, JSON.stringify({
    value: value,
    day: wallDay(),
    at: Date.now()
  }));
}

function clarifyFiling() {
  return clarifyView.areaId ? {
    area_id: clarifyView.areaId,
    domain_id: null
  } : {
    area_id: null,
    domain_id: clarifyView.domainId || null
  };
}

const RECENT_MAX = 8;

function recentList(key) {
  try {
    return JSON.parse(localStorage.getItem("recent." + key)) || [];
  } catch {
    return [];
  }
}

function recentBump(key, value) {
  const list = recentList(key).filter(v => v !== value);
  list.unshift(value);
  localStorage.setItem("recent." + key, JSON.stringify(list.slice(0, RECENT_MAX)));
}

function clarifyResetItem() {
  const item = clarifyView.queue[0];
  clarifyView.trashArm = null;
  clarifyView.compose = null;
  clarifyView.project = !!(item && item.kind === "project");
  clarifyView.verb = "defer";
  clarifyView.doVariant = "done";
  clarifyView.action = item ? item.content : "";
  clarifyView.tags = new Set(item ? ownTags(item) : []);
  clarifyView.showDate = "";
  clarifyView.showTime = "";
  clarifyView.showDateFrom = "";
  clarifyView.calPick = "";
  clarifyView.calAnchor = null;
  clarifyView.groupPick = null;
  clarifyView.refPick = null;
  if (clarifyView.project) {
    const parked = item.defer_until && item.defer_until > wallDay();
    clarifyView.verb = parked ? "defer" : "active";
    clarifyView.showDate = parked ? item.defer_until : "";
  } else if (item) {
    const deferred = item.defer_until && item.defer_until > wallDay();
    clarifyView.showDate = deferred ? item.defer_until : stickyUse("showDate") || "";
    clarifyView.showDateFrom = !deferred && clarifyView.showDate ? "sticky" : "";
  }
  clarifyView.projectId = null;
  clarifyView.projectName = "";
  if (item && item.project_id) {
    const p = (state.projects || []).find(x => x.id === item.project_id);
    clarifyView.projectId = item.project_id;
    clarifyView.projectName = p ? p.content : "";
  }
  if (clarifyView.forProject && clarifyView.external) {
    clarifyView.projectId = clarifyView.forProject.id;
    clarifyView.projectName = clarifyView.forProject.name;
    clarifyView.verb = "defer";
  }
  clarifyView.who = "";
  clarifyView.chase = "";
  clarifyView.notes = item ? item.notes || "" : "";
  clarifyView.due = item ? item.deadline || "" : "";
  clarifyView.base = item ? {
    content: item.content,
    tags: ownTags(item).join(" "),
    notes: item.notes || "",
    due: item.deadline || ""
  } : null;
  clarifyView.areaId = item && item.area_id ? item.area_id : null;
  clarifyView.domainId = item && !item.area_id && item.status != null ? item.domain_id || null : null;
  if (!clarifyView.areaId && !clarifyView.domainId && !(item && item.status != null) && state.activeAreaId) {
    clarifyView.areaId = state.activeAreaId;
  }
  clarifyView.projSearch = null;
  clarifyView.projNotesOpen = false;
  clarifyView.refOpen = false;
  clarifyListClear();
  clarifyCarryPick();
}

function clarifyCarryPick() {
  clarifyView.pickCarried = false;
  if (!clarifyFlowMode()) return;
  const flow = clarifyView.flow;
  const item = clarifyView.queue[0];
  if (flow === "project" && !clarifyView.projectId) {
    const s = stickyGet("clProject");
    const p = s && s.id && (state.projects || []).find(x => x.id === s.id);
    if (p) {
      clarifyView.projectId = p.id;
      clarifyView.projectName = p.content;
    } else if (s && !s.id && s.areaId && !(item && item.area_id) && (state.areas || []).some(a => a.id === s.areaId)) {
      clarifyPickLoose(s.areaId);
    } else return;
    stickyRemember("clProject", s);
    clarifyView.pickCarried = true;
  } else if (flow === "calendar" && !clarifyView.showTime) {
    const s = stickyGet("clCal");
    if (!s || !s.date || !s.time || s.date < wallDay()) return;
    clarifyView.showDate = s.date;
    clarifyView.showTime = s.time;
    clarifyView.showDateFrom = "";
    clarifyView.calPick = s.label || "";
    clarifyView.calAnchor = s.anchor || null;
    stickyRemember("clCal", s);
    clarifyView.pickCarried = true;
  } else if (flow === "list" && !clarifyView.refPick) {
    const s = stickyGet("clList");
    const lists = refView && refView.lists || [];
    if (!s || !s.id || lists.length && !lists.some(l => l.id === s.id && l.kind !== "dir")) return;
    clarifyView.refPick = s;
    stickyRemember("clList", s);
    clarifyView.pickCarried = true;
  }
}

function chainNumbers(actions) {
  const byId = {};
  actions.forEach(a => {
    byId[a.id] = a;
  });
  const linked = a => a && a.after_id && byId[a.after_id];
  const pointedAt = new Set(actions.filter(linked).map(a => a.after_id));
  const memo = {};
  const depth = (a, seen) => {
    if (!linked(a)) return 1;
    if (memo[a.id]) return memo[a.id];
    if (seen.has(a.id)) return 1;
    seen.add(a.id);
    const d = 1 + depth(byId[a.after_id], seen);
    memo[a.id] = d;
    return d;
  };
  const nums = {};
  actions.forEach(a => {
    if (linked(a) || pointedAt.has(a.id)) nums[a.id] = depth(a, new Set);
  });
  return nums;
}

function clarifySnapshot() {
  const snap = {};
  for (const k of Object.keys(clarifyView)) {
    const v = clarifyView[k];
    if (typeof v === "function") continue;
    snap[k] = v instanceof Set ? new Set(v) : v;
  }
  return snap;
}

function clarifyRestore(snap) {
  Object.assign(clarifyView, snap);
  clarifyView.open = true;
}

function clarifyInherited() {
  const p = (state.projects || []).find(x => x.id === clarifyView.projectId);
  const item = clarifyView.queue[0];
  const from = [ ...p ? itemTags(p) : [], ...item ? inheritedTags(item) : [] ];
  return [ ...new Set(from) ].filter(t => !clarifyView.tags.has(t));
}

function closeClarify() {
  flushOpenNotes();
  const item = clarifyView.queue[0];
  if (item && !clarifyView.external && !clarifyView.forOccasion && !clarifyView.forRecurring && clarifyView.base && clarifyView.notes !== clarifyView.base.notes) {
    undoablePatch(item, [ "notes" ], `edited notes on "${item.content}"`);
    patchInboxItem(item.id, {
      notes: clarifyView.notes
    });
    item.notes = clarifyView.notes;
  }
  const after = clarifyView.after;
  clarifyLeavePick();
  clarifyView.flow = "todo";
  clarifyView.open = false;
  clarifyView.single = false;
  clarifyView.external = false;
  clarifyView.forProject = null;
  clarifyView.fromProjects = false;
  clarifyView.forOccasion = null;
  clarifyView.forRecurring = null;
  clarifyView.after = null;
  hideSheet("clarify-sheet");
  clarifyStands(false);
  document.getElementById("engage-body").classList.remove("eg-dimmed");
  renderInbox();
  if (after) after();
  const win = clarifyWindowApi();
  if (win && !clarifyView.open) win.clarify_hide();
}
