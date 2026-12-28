"use strict";

const NT_SHOW_MS = 8e3;

const NT_CHECK_MS = 6e4;

const NT_LATE_MIN = 2;

const NT_PAGE = new URLSearchParams(location.search).has("open");

const NT_HOUR_PX = NT_PAGE ? 72 : 56;

const NT_HOLD_MS = 550, NT_HOLD_SLOP = 10;

const NT_NIGHT = 6 * 60;

const nt = {
  date: null,
  shift: 0,
  segs: [],
  frames: [],
  minute: null,
  seen: null,
  check: null,
  checks: [],
  up: false,
  open: false,
  timer: null,
  busy: false,
  drag: false,
  picked: new Set,
  take: {},
  view: null
};

const ntEl = id => document.getElementById(id);

const ntApi = () => window.pywebview && window.pywebview.api || {};

const ntUndo = makeUndoStack((top, n) => {
  ntEl("nt-undo").disabled = !n;
});

applyTheme(storedTheme());

function ntClock() {
  const d = new Date;
  return d.getHours() * 60 + d.getMinutes();
}

async function ntLoad() {
  const today = wallDay(), m = ntClock();
  const days = m < NT_NIGHT ? [ [ localDatePlusDays(today, -1), DAY_MIN ], [ today, 0 ] ] : [ [ today, 0 ] ];
  const [settings, ...got] = await batchGets(() => Promise.all([ apiGet("/api/settings", null), ...days.flatMap(([d]) => [ apiGet(`/api/blocks/day?date=${d}`, null), apiGet(`/api/day-plan/${d}`, null) ]) ]));
  const plans = days.map(([date, shift], i) => ({
    date: date,
    shift: shift,
    segs: (got[2 * i] || []).filter(s => s.plan_date === date),
    frames: (got[2 * i + 1] || {}).frames || []
  }));
  if (got.some(x => !x)) return false;
  Object.assign(nt, plans.find(p => p.segs.some(s => s.end > m + p.shift)) || plans[plans.length - 1]);
  if (settings) {
    nt.off = settings.block_notice === "0";
    if (settings.theme) applyTheme(settings.theme);
  }
  return true;
}

function ntBlocks() {
  const out = [];
  const walk = (list, p) => (list || []).forEach(b => {
    out.push({
      b: b,
      p: p
    });
    walk(b.kids, b);
  });
  walk(nt.segs, null);
  return out;
}

function ntName({b: b, p: p}) {
  const cat = b.category && b.category !== b.label && !(p && p.category === b.category) ? b.category : "";
  return `${cat ? `<b>${escHtml(cat)}</b> ` : ""}${escHtml(b.label)}`;
}

async function ntTick() {
  const m = ntClock();
  if (nt.check) return;
  if (m === nt.minute || nt.open) {
    nt.minute = m;
    await ntCheckIn();
    return;
  }
  nt.minute = m;
  const checks = apiGet("/api/check-ins", null);
  const loaded = await ntLoad();
  nt.checks = (await checks || []).filter(c => c.due && !c.told);
  if (!loaded || nt.open) return;
  const now = ntClock() + nt.shift, since = nt.seen && nt.seen.date === nt.date ? nt.seen.minute : now - 1;
  nt.seen = {
    date: nt.date,
    minute: now
  };
  const hit = ntBlocks().filter(({b: b}) => b.start > since && b.start <= now && now - b.start <= NT_LATE_MIN && b.end > now).pop();
  if (hit && !nt.off) await ntShow(hit);
  await ntCheckIn();
}

async function ntCheckIn() {
  if (nt.up || nt.open || nt.busy || !nt.checks.length) return;
  const c = nt.checks.shift();
  nt.check = c;
  ntEl("nt-name").textContent = c.text;
  ntEl("nt-hours").textContent = `Check-in, ${c.at.slice(11)}`;
  ntEl("nt-task").textContent = "";
  if (await ntUp()) await apiSend(`/api/check-ins/${c.id}/told`, "POST"); else nt.check = null;
}

function ntAnswer() {
  ntAway();
  if (ntApi().answer) ntApi().answer();
}

async function ntShow(hit) {
  const task = (hit.b.tasks || []).find(t => t.text && !t.struck);
  ntEl("nt-name").innerHTML = ntName(hit);
  ntEl("nt-hours").textContent = `${clockHHMM(hit.b.start)}–${clockHHMM(hit.b.end)}`;
  ntEl("nt-task").textContent = task ? task.text : "";
  await ntUp();
}

async function ntUp() {
  ntEl("nt-replan").hidden = !!nt.check;
  ntEl("nt-answer").hidden = !nt.check;
  ntEl("nt-card").classList.remove("hidden");
  const h = Math.ceil(ntEl("nt-card").getBoundingClientRect().height);
  if (ntApi().show_card && !await ntApi().show_card(h)) {
    ntEl("nt-card").classList.add("hidden");
    return false;
  }
  nt.up = true;
  ntLeaveLater();
  return true;
}

function ntLeaveLater() {
  clearTimeout(nt.timer);
  if (nt.up && !nt.open) nt.timer = setTimeout(ntAway, nt.check ? NT_CHECK_MS : NT_SHOW_MS);
}

async function ntAway() {
  clearTimeout(nt.timer);
  if (NT_PAGE) {
    location.replace("/calendar");
    return;
  }
  if (!nt.check) nt.seen = {
    date: nt.date,
    minute: ntClock() + nt.shift
  };
  Object.assign(nt, {
    up: false,
    open: false,
    check: null
  });
  nt.picked.clear();
  ntUndo.clear();
  if (ntApi().put_away) await ntApi().put_away();
  ntEl("nt-card").classList.add("hidden");
  ntEl("nt-plan").classList.add("hidden");
}

async function ntOpen() {
  clearTimeout(nt.timer);
  nt.open = true;
  if (ntApi().open_plan) await ntApi().open_plan();
  ntEl("nt-card").classList.add("hidden");
  ntEl("nt-plan").classList.remove("hidden");
  ntDraw();
  ntEl("nt-scroll").scrollTop = nt.view.y(ntClock() + nt.shift) - 110;
  if (await ntLoad() && !nt.drag) ntDraw();
}

async function ntPage() {
  document.body.classList.add("nt-page");
  nt.open = true;
  ntEl("nt-plan").classList.remove("hidden");
  if (!await ntLoad()) {
    toast("Could not load the day. Open the notification again.");
    return;
  }
  ntDraw();
  ntEl("nt-scroll").scrollTop = nt.view.y(ntClock() + nt.shift) - 110;
}

function ntDraw() {
  const now = ntClock() + nt.shift, flat = ntBlocks();
  const tree = rpTree(nt.segs, now);
  const first = Math.min(now, ...nt.segs.map(s => s.start)), last = Math.max(now, ...nt.segs.map(s => s.end));
  const lo = Math.max(0, Math.floor(first / 60) * 60 - 60);
  const hi = Math.min(RP_LAST_START, Math.max(DAY_MIN, Math.ceil(last / 60) * 60 + 60));
  const y = m => (m - lo) / 60 * NT_HOUR_PX;
  const day = ntEl("nt-day");
  day.style.height = `${y(hi)}px`;
  let h = "";
  for (let m = lo; m <= hi; m += 60) h += `<div class="nt-hour" style="top:${y(m)}px"><span>${clockHHMM(m)}</span></div>`;
  h += nt.frames.map(f => `<div class="nt-frame" style="top:${y(f.start)}px;height:${y(f.end) - y(f.start)}px;--block-color:${f.color}"><span>@ ${escHtml(f.label)}</span></div>`).join("");
  h += flat.map(x => {
    let depth = 0;
    for (let n = tree.nodes.get(x.b.line); n.p; n = n.p) depth++;
    const covered = (x.b.kids || []).some(k => k.start === x.b.start);
    const tall = y(x.b.end) - y(x.b.start), room = covered ? 0 : Math.max(0, Math.floor((tall - 24) / 17));
    const tasks = (x.b.tasks || []).filter(t => t.text).slice(0, room);
    const name = covered ? "" : ntName(depth && x.p.start === x.b.start ? {
      b: x.b,
      p: null
    } : x);
    return `<div class="nt-block${nt.picked.has(x.b.line) ? " nt-picked" : ""}" data-line="${x.b.line}"\n      style="top:${y(x.b.start)}px;height:${tall}px;left:${46 + depth * 10}px;z-index:${2 + depth};--block-color:${x.b.color}">\n      <div class="nt-title">${name}</div>${tasks.map(t => `<div class="nt-line${t.struck ? " nt-struck" : ""}">${escHtml(t.text)}</div>`).join("")}</div>`;
  }).join("");
  h += `<div class="nt-now" style="top:${y(now)}px"></div>`;
  day.innerHTML = h;
  ntOffer(tree, now);
  ntEl("nt-date").textContent = new Date(`${nt.date}T12:00:00`).toLocaleDateString("en-US", {
    weekday: "long",
    month: "short",
    day: "numeric"
  });
  nt.view = {
    tree: tree,
    lo: lo,
    hi: hi,
    y: y,
    hourPx: NT_HOUR_PX,
    scroller: ntEl("nt-scroll"),
    place: (at, held) => tree.nodes.forEach(n => rpPlace(day.querySelector(`[data-line="${n.id}"]`), n, at, held, y)),
    done: ntDrop
  };
}

function ntOffer(tree, now) {
  nt.take = {
    picked: rpTops(tree, nt.picked),
    rest: rpRest(tree, nt.picked, now)
  };
  Object.entries(nt.take).forEach(([which, list]) => {
    ntEl(`nt-take-${which}`).disabled = !list.length;
  });
}

function ntShowTake(which) {
  const list = new Set(which ? nt.take[which] : []);
  nt.view.tree.nodes.forEach(n => {
    const el = ntEl("nt-day").querySelector(`[data-line="${n.id}"]`);
    if (el) el.classList.toggle("nt-going", rpIn(n, list));
  });
}

async function ntTake(which) {
  const list = nt.take[which];
  if (nt.busy || nt.drag || !list.length) return;
  nt.busy = true;
  const res = await floatPlanBlocks(nt.date, list.map(n => ({
    line: n.id,
    was: [ n.s, n.e ]
  })));
  if (res.ok) {
    nt.picked.clear();
    ntUndo.push(list.length === 1 ? `moved ${list[0].b.label} to groupings` : "moved blocks to groupings", async () => {
      const back = await unfloatPlanBlocks(res.data);
      await ntWritten();
      return back;
    });
  } else toast(res.data.error || "Could not move them. Nothing changed.");
  await ntWritten();
  nt.busy = false;
}

async function ntDrop(blocks, n) {
  nt.drag = false;
  if (!blocks.length) {
    ntDraw();
    return;
  }
  nt.busy = true;
  const res = await apiSendData("/api/plan-blocks/retime", "POST", {
    date: nt.date,
    blocks: blocks
  });
  if (res.ok) {
    nt.picked.clear();
    ntUndo.push(`moved ${n.b.label}`, async () => {
      await restorePlanDays(res.data.days);
      await ntWritten();
    });
  } else toast(res.data.error || "Could not move it. Nothing changed.");
  await ntWritten();
  nt.busy = false;
}

async function ntWritten() {
  await ntLoad();
  if (nt.open) ntDraw();
  if (ntApi().saved) ntApi().saved();
}

function ntInit() {
  const day = ntEl("nt-day");
  let live = null, from = null, el = null, hold = null;
  const grab = e => {
    live = rpDrag(nt.view, +el.dataset.line, el, e, nt.picked);
    from = {
      x: e.clientX,
      y: e.clientY,
      moved: false
    };
    day.setPointerCapture(e.pointerId);
  };
  const letGo = () => {
    clearTimeout(hold);
    hold = null;
  };
  day.addEventListener("pointerdown", e => {
    if (live) return;
    letGo();
    el = e.target.closest(".nt-block");
    if (!el || e.button || nt.busy) return;
    if (e.pointerType === "mouse") {
      e.preventDefault();
      grab(e);
      return;
    }
    from = {
      x: e.clientX,
      y: e.clientY,
      moved: false
    };
    hold = setTimeout(() => {
      hold = null;
      el.classList.add("nt-lifted");
      grab(e);
    }, NT_HOLD_MS);
  });
  day.addEventListener("touchmove", e => {
    if (live) e.preventDefault();
  }, {
    passive: false
  });
  day.addEventListener("contextmenu", e => {
    if (hold || live) e.preventDefault();
  });
  day.addEventListener("pointermove", e => {
    if (hold && Math.hypot(e.clientX - from.x, e.clientY - from.y) > NT_HOLD_SLOP) letGo();
    if (!live) return;
    if (!from.moved && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 5) return;
    from.moved = nt.drag = true;
    live.move(e.clientY);
  });
  const up = e => {
    const tap = !!hold, was = live;
    letGo();
    if (!was && !tap) return;
    live = null;
    el.classList.remove("nt-lifted");
    if (was && from.moved) {
      was.end(e.clientY, e);
      return;
    }
    if (e.type === "pointercancel" || was && e.pointerType !== "mouse") return;
    if (e.ctrlKey || e.metaKey || e.pointerType !== "mouse") {
      rpPick(nt.picked, nt.view.tree.nodes.get(+el.dataset.line));
    } else nt.picked.clear();
    ntDraw();
  };
  day.addEventListener("pointerup", up);
  day.addEventListener("pointercancel", up);
  rpHover(day, ".nt-block", () => nt.open && !live && !nt.busy);
  const card = ntEl("nt-card");
  card.addEventListener("pointerenter", () => clearTimeout(nt.timer));
  card.addEventListener("pointerleave", ntLeaveLater);
  ntEl("nt-replan").addEventListener("click", ntOpen);
  ntEl("nt-answer").addEventListener("click", ntAnswer);
  ntEl("nt-close").addEventListener("click", ntAway);
  ntEl("nt-done").addEventListener("click", ntAway);
  [ "picked", "rest" ].forEach(which => {
    const b = ntEl(`nt-take-${which}`);
    b.addEventListener("click", () => ntTake(which));
    b.addEventListener("pointerenter", e => {
      if (e.pointerType === "mouse" && !b.disabled) ntShowTake(which);
    });
    b.addEventListener("pointerleave", () => ntShowTake(null));
  });
  const undo = async () => {
    if (nt.busy || nt.drag) return;
    nt.busy = true;
    await ntUndo.run();
    nt.busy = false;
  };
  ntEl("nt-undo").addEventListener("click", undo);
  document.addEventListener("keydown", e => {
    if (isPrivacyChord(e)) {
      e.preventDefault();
      setPrivacy(!privacyOn());
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") {
      e.preventDefault();
      undo();
    }
    if (e.key !== "Escape" || nt.busy || nt.drag) return;
    if (nt.picked.size) {
      nt.picked.clear();
      ntDraw();
    } else ntAway();
  });
  if (NT_PAGE) {
    ntPage();
    return;
  }
  ntTick();
  setInterval(ntTick, 5e3);
}

ntInit();
