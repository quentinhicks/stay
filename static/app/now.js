const engageView = {
  placements: [],
  pool: [],
  allItems: [],
  cursor: null,
  cursorAt: 0,
  futurePlaced: [],
  segments: [],
  plan: {},
  scanGates: [],
  gone: new Set,
  adding: [],
  planGates: {
    gates: [],
    held: [],
    judge: {
      online: true
    }
  },
  pgDraft: {},
  pgOutbox: [],
  disputes: {}
};

function initUndo() {
  document.addEventListener("keydown", e => {
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
    if (e.key !== "z" && e.key !== "Z") return;
    const t = e.target;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
    e.preventDefault();
    runUndo();
  });
}

function initPrivacyHotkey() {
  document.addEventListener("keydown", e => {
    if (!isPrivacyChord(e)) return;
    e.preventDefault();
    togglePrivacy();
  });
}

function egRows() {
  const at = currentRoute().split("/")[0];
  const list = at === "" ? "#engage-body" : at === "calendar" ? "#cg-todos" : null;
  return list ? [ ...document.querySelectorAll(`${list} .eg-pool-item[data-id]`) ] : [];
}

function egCursorSync() {
  if (engageView.cursor == null) return null;
  const rows = egRows();
  let at = rows.findIndex(r => r.dataset.id === String(engageView.cursor));
  if (at < 0) at = Math.min(engageView.cursorAt, rows.length - 1);
  const row = rows[at] || null;
  engageView.cursor = row ? parseInt(row.dataset.id) : null;
  engageView.cursorAt = Math.max(0, at);
  rows.forEach(r => r.classList.toggle("eg-row-sel", r === row));
  return row;
}

escRung(23.6, () => {
  const row = egCursorSync();
  if (!row) return false;
  engageView.cursor = null;
  row.classList.remove("eg-row-sel");
  return true;
});

document.addEventListener("keydown", e => {
  if (!noSurfaceOver() || calWeek.pop || !egRows().length) return;
  const on = !!egCursorSync();
  if (currentRoute() !== "" && !on && ![ "j", "k" ].includes(e.key.toLowerCase())) return;
  todoRowKeys(e, {
    rows: egRows,
    cursor: () => egCursorSync() ? engageView.cursor : null,
    select: id => {
      engageView.cursor = id;
      egCursorSync();
    },
    item: wkCardItem,
    after: refreshVisible
  });
});

function initEngage() {
  const peelClarify = () => {
    if (clarifyView.compose) {
      closeCompose();
    } else if (clarifyView.projSearch != null) {
      clarifyView.projSearch = null;
      renderClarify();
    } else {
      closeClarify();
    }
  };
  escRung(0, () => {
    if (clarifyView.picking) {
      endClarifyPick();
      return true;
    }
    if (clarifyView.open || !stripPick) return false;
    stripPickGiveUp(true);
    return true;
  });
  defineSheet("clarify-sheet", {
    rank: 1,
    isOpen: () => clarifyView.open,
    close: peelClarify
  });
}

async function openEngage(reads) {
  await refreshEngage(reads);
}

let egWrites = 0;

async function refreshEngage(reads) {
  const dateStr = wallDay();
  const [placements, futurePlaced, pool, all, daySegments, planGates, plan] = await (reads || engageReads(dateStr));
  if (egWrites) return;
  engageView.placements = placements;
  engageView.futurePlaced = futurePlaced;
  engageView.pool = pool;
  engageView.allItems = all;
  engageView.segments = Array.isArray(daySegments) ? daySegments : [];
  if (viewDay() === dateStr) state.viewSegments = {
    date: dateStr,
    segments: engageView.segments
  };
  engageView.plan = plan || {};
  engageView.gone.clear();
  engageView.planGates = planGates;
  renderEngage();
  refreshScanGates();
  refreshNowSteps();
  refreshCheckIns();
}

async function refreshScanGates() {
  const today = wallDay(), last = localDatePlusDays(today, -1);
  const days = await apiGet(`/api/gates/days?from=${last}&to=${today}`, null);
  if (!days) return;
  engageView.scanGates = [ [ last, DAY_MIN ], [ today, 0 ] ].flatMap(([date, shift]) => ((days[date] || {}).gates || []).map(g => ({
    g: g,
    date: date,
    shift: shift
  })));
  if (nowGlanceKey() !== engageView.shown) renderEngage();
}

function engageReads(dateStr) {
  return Promise.all([ apiGet(`/api/engage/placements?date=${dateStr}`, engageView.placements), apiGet(`/api/engage/placements?from=${dateStr}`, engageView.futurePlaced), apiGet("/api/inbox/active", engageView.pool), apiGet("/api/map", engageView.allItems), apiGet(`/api/blocks/day?date=${dateStr}&all=1`, engageView.segments), apiGet(`/api/plan-gates?date=${dateStr}`, engageView.planGates), apiGet(`/api/day-plan/${dateStr}`, engageView.plan) ]);
}

function onTodoList(i) {
  return (i.kind || "item") === "item" && !i.on_projects;
}

function engageDayRows(now, dateStr, viewDate, isToday, isoMin) {
  const rows = [];
  (state.accountabilityNodes || []).filter(n => n.active).filter(n => gateAppliesOnDate(n, dateStr)).forEach(n => {
    const ov = isToday ? n.today_override : null;
    const def = nodeWindowForDate(n, dateStr);
    const end = ov ? ov.window_end : def.window_end;
    const off = ov ? ov.window_end_offset_days || 0 : def.window_end_offset_days || 0;
    const outcome = state.qrOutcomes[`${n.id}:${dateStr}`];
    rows.push({
      kind: "qr",
      minute: windowEndMin(end, off),
      nodeId: n.id,
      label: n.label,
      outcome: outcome
    });
  });
  drawnSegments(engageView.segments).filter(s => s.start >= 0).forEach(s => {
    rows.push({
      kind: "block",
      minute: s.start,
      endMin: s.end,
      id: s.block_id,
      dayBlockId: s.day_block_id,
      planDate: s.plan_date,
      label: s.label,
      cancelled: !!s.cancelled,
      color: s.color
    });
  });
  dayTimedEvents(viewDate).forEach(e => {
    rows.push({
      kind: "event",
      minute: isoMin(e.start),
      endMin: isoMin(e.end),
      label: e.summary || "Event",
      ekey: eventKey(e),
      moved: !!e.moved,
      color: e.color
    });
  });
  const itemById = {};
  engageView.allItems.forEach(i => {
    itemById[i.id] = i;
  });
  const placedIds = new Set;
  engageView.placements.forEach(p => {
    const item = itemById[p.item_id];
    if (!item || item.status !== "active") return;
    placedIds.add(item.id);
    rows.push({
      kind: "action",
      minute: p.minute,
      id: item.id,
      label: item.content,
      started: !!item.started_at
    });
  });
  engageView.planGates.gates.filter(g => g.date === dateStr).forEach(g => {
    rows.push({
      kind: "pgate",
      minute: g.end_min,
      endMin: g.end_min,
      gate: g
    });
  });
  const tieRank = r => r.kind === "qr" || r.kind === "pgate" ? 0 : r.kind === "action" ? 2 : 1;
  rows.sort((a, b) => a.minute - b.minute || tieRank(a) - tieRank(b));
  return {
    rows: rows,
    placedIds: placedIds
  };
}

function egRowControl(i, started, title) {
  return `<span class="eg-check${started ? " eg-check-started" : ""}" data-id="${i.id}"\n    title="${title}">${started ? '<span class="eg-check-dot"></span>' : ""}</span>`;
}

function nowGlance(nowMin) {
  const on = x => x.start <= nowMin && nowMin < x.end;
  const latest = xs => xs.filter(on).sort((a, b) => b.start - a.start)[0];
  const name = s => s.category && s.category !== s.label ? `${s.category}: ${s.label}` : s.label;
  const segs = drawnSegments(engageView.segments);
  const flat = [];
  const walk = (list, top) => (list || []).forEach(s => {
    flat.push({
      ...s,
      name: top ? name(s) : s.label
    });
    walk(s.kids, false);
  });
  walk(segs, true);
  const events = dayTimedEvents(new Date).map(e => {
    const start = isoMin(e.start), end = isoMin(e.end);
    return {
      start: start,
      end: end < start ? DAY_MIN : end,
      name: e.summary || "Event",
      color: e.color,
      event: eventKey(e)
    };
  });
  const frames = (engageView.plan.frames || []).map(f => ({
    ...f,
    name: `@ ${f.label}`
  }));
  const chain = [];
  for (let b = latest(segs); b; b = latest(b.kids || [])) chain.unshift(b);
  const block = chain[0];
  const cur = block ? {
    ...block,
    name: chain.length > 1 ? block.label : name(block),
    within: chain.slice(1).reverse().map(name).join(" / ")
  } : latest(events) || latest(frames) || null;
  const itemById = new Map(engageView.allItems.map(i => [ i.id, i ]));
  const planned = [ ...flat, ...frames ].flatMap(b => b.tasks || []);
  const inPlan = new Set(planned.map(t => t.id));
  const tasks = [ ...chain, ...frames.filter(on) ].flatMap(b => b.tasks || []).filter(t => t.text && t.id && !t.struck).map(t => itemById.get(t.id) || {
    id: t.id,
    content: t.text
  });
  if (cur) {
    engageView.placements.forEach(p => {
      const item = itemById.get(p.item_id);
      if (item && item.status === "active" && !inPlan.has(item.id) && p.minute >= cur.start && p.minute < cur.end) tasks.push(item);
    });
  }
  const next = [ ...flat, ...events ].filter(x => x.start > nowMin).sort((a, b) => a.start - b.start)[0] || null;
  return {
    cur: cur,
    next: next,
    tasks: tasks.filter(t => !engageView.gone.has(t.id))
  };
}

function nowScanGates(nowMin) {
  return engageView.scanGates.filter(({g: g, shift: shift}) => g.applies && wkGateState(g) === "open" && g.window.start_min <= nowMin + shift && nowMin + shift < g.window.end_min);
}

function nowGlanceKey() {
  const m = nowMinute(), {cur: cur, next: next} = nowGlance(m);
  return JSON.stringify([ wallDay(), cur && [ cur.name, cur.start, cur.end ], next && [ next.name, next.start ], nowScanGates(m).map(x => [ x.g.node_id, x.date ]) ]);
}

function nowBlockAttrs(cur, today) {
  if (cur.event) return ` data-now-event="${escHtml(cur.event)}"`;
  const obj = cur.day_block_id ? `dayblock:${cur.day_block_id}` : cur.block_id && !cur.plan_date ? `block:${cur.block_id}` : `plan:${cur.plan_date || today}`;
  return ` data-obj="${obj}" data-obj-tap="1"`;
}

registerObjectVerbs("now-block", (kind, id, el) => el.closest(".nw-head") ? [ {
  label: "Open in the Calendar",
  run: async () => {
    state.currentDate = new Date;
    await navigateTo("calendar");
  }
} ] : []);

function renderEngage() {
  const header = document.getElementById("engage-header");
  const body = document.getElementById("engage-body");
  if (!header || !body) return;
  if (document.activeElement && document.activeElement.classList.contains("eg-renaming")) return;
  renderCalTodos();
  if (document.activeElement && document.activeElement.classList.contains("eg-pg-note")) return;
  const now = new Date;
  const dateStr = wallDay();
  const nowMin = nowMinute();
  const {cur: cur, next: next, tasks: tasks} = nowGlance(nowMin);
  const scans = nowScanGates(nowMin);
  const photos = engageView.planGates.gates.filter(pgNeedsYou);
  engageView.shown = nowGlanceKey();
  header.innerHTML = `<button class="eg-day-btn" id="eg-day-btn" title="Open today in the Calendar">\n      <span class="eg-day-name">${weekdayOf(now).long}</span>\n      <span class="eg-day-date">${now.getDate()} ${_MONTHS_SHORT[now.getMonth()]}</span>\n    </button>`;
  const scanHtml = ({g: g, date: date}) => `<div class="nw-gate">\n      <button class="nw-scan" data-gate-node="${g.node_id}" data-gate-date="${date}" title="What clears this gate">\n        <span class="eg-swatch eg-swatch-gate"></span>\n        <span class="nw-gate-name">${escHtml(g.label)}</span>\n        ${g.window.all_day ? "" : `<span class="nw-when">by ${clockHHMM(g.window.end_min)}</span>`}</button>\n    </div>`;
  const unjudged = engageView.planGates.gates.some(g => pgUnjudgeable(g) && !pgNeedsYou(g)) ? `<div class="nw-warn"><span class="eg-pg-warn">!</span> ${escHtml(PG_AWAY)}</div>` : "";
  const curHtml = cur ? `<section class="nw-cur" style="--block-color:${escHtml(cur.color || "#888888")}">\n      ${cur.within ? `<div class="nw-within">${escHtml(cur.within)}</div>` : ""}\n      <div class="nw-head"${nowBlockAttrs(cur, dateStr)}><h2 class="nw-name">${escHtml(cur.name)}</h2>\n        <span class="nw-when">until ${clockHHMM(cur.end)}</span></div>\n      ${tasks.map(i => todoRowHtml(i, false)).join("")}\n    </section>` : `<section class="nw-none"><span>Nothing planned</span>\n        <button class="nw-link" id="nw-cal">Open Calendar</button></section>`;
  wireNowHelp();
  body.innerHTML = `\n    ${photos.map(pgCardHtml).join("")}\n    ${(engageView.planGates.held || []).map(heldHtml).join("")}\n    ${scans.map(scanHtml).join("")}\n    ${unjudged}\n    ${curHtml}\n    ${next ? `<div class="nw-next"><span>Next: ${escHtml(next.name)}</span>\n      <span class="nw-when">${clockHHMM(next.start)}</span></div>` : ""}`;
  renderBar();
  egCursorSync();
  body.querySelectorAll(".eg-pg-card").forEach(wirePgCard);
  body.querySelectorAll(".nw-held").forEach(wireHeld);
  body.querySelectorAll(".eg-pool-item[data-id]").forEach(wireTodoRow);
  const toCalendar = async () => {
    state.currentDate = new Date;
    await navigateTo("calendar");
  };
  header.querySelector("#eg-day-btn").addEventListener("click", toCalendar);
  const cal = body.querySelector("#nw-cal");
  if (cal) cal.addEventListener("click", toCalendar);
  const nowEv = body.querySelector("[data-now-event]");
  if (nowEv) [ "click", "contextmenu" ].forEach(t => nowEv.addEventListener(t, e => {
    e.preventDefault();
    openEventPop(nowEv.dataset.nowEvent, nowEv);
  }));
  body.querySelectorAll("[data-gate-node]").forEach(el => el.addEventListener("click", () => openGatePop(parseInt(el.dataset.gateNode), el.dataset.gateDate, el)));
}
