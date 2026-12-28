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
  routineItems: [],
  adding: [],
  routinePop: null,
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
  escRung(90, () => {
    if (engageView.routinePop == null) return false;
    engageView.routinePop = null;
    renderEngage();
    return true;
  });
}

async function openEngage(reads) {
  await refreshEngage(reads);
}

let egWrites = 0;

async function refreshEngage(reads) {
  const dateStr = wallDay();
  const [placements, futurePlaced, pool, all, daySegments, routineItems, schedules, planGates, plan] = await (reads || engageReads(dateStr));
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
  engageView.routineItems = routineItems;
  state.schedules = Array.isArray(schedules) ? schedules : [];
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
  return Promise.all([ apiGet(`/api/engage/placements?date=${dateStr}`, engageView.placements), apiGet(`/api/engage/placements?from=${dateStr}`, engageView.futurePlaced), apiGet("/api/inbox/active", engageView.pool), apiGet("/api/map", engageView.allItems), apiGet(`/api/blocks/day?date=${dateStr}&all=1`, engageView.segments), apiGet("/api/routine-items", []), apiGet(`/api/schedules?date=${dateStr}&unnamed=1`, state.schedules), apiGet(`/api/plan-gates?date=${dateStr}`, engageView.planGates), apiGet(`/api/day-plan/${dateStr}`, engageView.plan) ]);
}

function onTodoList(i) {
  return (i.kind || "item") === "item" && !i.on_projects;
}

function engagePoolGates(nowMin) {
  const tagLoc = {};
  (state.tagLocations || []).forEach(b => {
    const loc = (state.locations || []).find(l => l.id === b.location_id);
    if (loc) tagLoc[b.tag] = loc;
  });
  const locOk = i => !state.geo.ok || itemTags(i).every(t => {
    const loc = tagLoc[t];
    return !loc || geoDistM(state.geo.lat, state.geo.lng, loc.lat, loc.lng) <= (loc.radius_m || 150);
  });
  const device = currentDevice();
  const tagDev = deviceTagMap();
  const deviceOk = i => itemOnDevice(i, device, tagDev);
  const tagTime = {};
  (state.tagTimes || []).forEach(b => {
    const p = (state.schedules || []).find(x => x.uid === b.source_uid);
    if (p) tagTime[b.tag] = p;
  });
  const inPeriod = p => (p.intervals || []).some(iv => {
    const from = timeToMinutes(iv.start);
    const to = iv.end === "24:00" ? DAY_MIN : timeToMinutes(iv.end);
    return nowMin >= from && nowMin < to;
  });
  const gateOn = timeGateOn();
  const timeOk = i => !gateOn || itemTags(i).every(t => {
    const p = tagTime[t];
    return !p || inPeriod(p);
  });
  const dayAns = (state.tagDaily || {}).answers || {};
  const dayOk = i => itemTags(i).every(t => dayAns[t] !== false);
  return {
    locOk: locOk,
    deviceOk: deviceOk,
    timeOk: timeOk,
    dayOk: dayOk,
    device: device,
    tagLoc: tagLoc,
    tagDev: tagDev,
    tagTime: tagTime,
    gateOn: gateOn
  };
}

function engageDayRows(now, dateStr, viewDate, isToday, isoMin) {
  const rows = [];
  const qrMinutes = {};
  (state.accountabilityNodes || []).filter(n => n.active).filter(n => gateAppliesOnDate(n, dateStr)).forEach(n => {
    const ov = isToday ? n.today_override : null;
    const def = nodeWindowForDate(n, dateStr);
    const end = ov ? ov.window_end : def.window_end;
    const off = ov ? ov.window_end_offset_days || 0 : def.window_end_offset_days || 0;
    const outcome = state.qrOutcomes[`${n.id}:${dateStr}`];
    const minute = windowEndMin(end, off);
    qrMinutes[n.id] = minute;
    rows.push({
      kind: "qr",
      minute: minute,
      nodeId: n.id,
      label: n.label,
      outcome: outcome
    });
  });
  const routineAreaIds = new Set(state.areas.filter(a => a.type === "routine").map(a => a.id));
  const routineGroups = {};
  drawnSegments(engageView.segments).filter(s => s.start >= 0).forEach(s => {
    const seg = {
      minute: s.start,
      endMin: s.end,
      id: s.block_id,
      dayBlockId: s.day_block_id,
      planDate: s.plan_date,
      label: s.label,
      cancelled: !!s.cancelled,
      color: s.color
    };
    if (routineAreaIds.has(s.area_id)) {
      (routineGroups[s.area_id] = routineGroups[s.area_id] || []).push(seg);
      return;
    }
    rows.push({
      kind: "block",
      ...seg
    });
  });
  Object.entries(routineGroups).forEach(([areaId, blocks]) => {
    blocks.sort((a, b) => a.minute - b.minute);
    blocks.forEach(b => {
      rows.push({
        kind: "routine",
        areaId: parseInt(areaId),
        label: b.label,
        minute: b.minute,
        endMin: b.endMin,
        cancelled: b.cancelled,
        color: b.color,
        blocks: blocks
      });
    });
  });
  state.areas.filter(a => a.type === "routine" && a.active && a.qr_node_id && !routineGroups[a.id] && qrMinutes[a.qr_node_id] != null).forEach(a => {
    const qm = qrMinutes[a.qr_node_id];
    rows.push({
      kind: "routine",
      areaId: a.id,
      label: a.name,
      minute: qm,
      endMin: qm,
      blocks: []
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
  const tieRank = r => r.kind === "qr" || r.kind === "pgate" || r.kind === "routine" && !r.blocks.length ? 0 : r.kind === "action" ? 2 : 1;
  rows.sort((a, b) => a.minute - b.minute || tieRank(a) - tieRank(b));
  return {
    rows: rows,
    qrMinutes: qrMinutes,
    routineAreaIds: routineAreaIds,
    routineGroups: routineGroups,
    itemById: itemById,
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
  const routine = chain.map(b => state.areas.find(a => a.id === b.area_id && a.type === "routine")).find(Boolean);
  const next = [ ...flat, ...events ].filter(x => x.start > nowMin).sort((a, b) => a.start - b.start)[0] || null;
  return {
    cur: cur,
    next: next,
    routine: routine ? routine.id : null,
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

function routineOf(kind, id) {
  if (kind === "gate") return state.areas.find(a => a.type === "routine" && a.active && String(a.qr_node_id) === String(id));
  if (kind !== "block") return null;
  const b = Object.values(calWeek.days).flatMap(d => d.segments || []).find(s => String(s.block_id) === String(id));
  return b && state.areas.find(a => a.type === "routine" && a.id === b.area_id);
}

registerObjectVerbs("routine-checklist", (kind, id, el) => {
  const area = el.closest("#cal-week") && routineOf(kind, id);
  return area ? [ {
    label: "Routine checklist",
    run: async () => {
      await navigateTo("");
      engageView.routinePop = area.id;
      renderEngage();
    }
  } ] : [];
});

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
  const {cur: cur, next: next, routine: routine, tasks: tasks} = nowGlance(nowMin);
  const {rows: rows} = engageDayRows(now, dateStr, now, true, isoMin);
  const scans = nowScanGates(nowMin);
  const photos = engageView.planGates.gates.filter(pgNeedsYou);
  engageView.shown = nowGlanceKey();
  header.innerHTML = `<button class="eg-day-btn" id="eg-day-btn" title="Open today in the Calendar">\n      <span class="eg-day-name">${weekdayOf(now).long}</span>\n      <span class="eg-day-date">${now.getDate()} ${_MONTHS_SHORT[now.getMonth()]}</span>\n    </button>`;
  let popHtml = "";
  if (engageView.routinePop != null) {
    const rt = rows.find(r => r.kind === "routine" && r.areaId === engageView.routinePop);
    const area = state.areas.find(a => a.id === engageView.routinePop) || {};
    const items = engageView.routineItems.filter(i => i.area_id === engageView.routinePop);
    const steps = (rt && rt.blocks || []).map(b => `\n      <div class="eg-rt-step${b.cancelled ? " eg-cancelled" : ""}${b.endMin <= nowMin ? " eg-past" : ""}">\n        <span class="eg-time">${clockHHMM(b.minute)}</span>\n        <span class="eg-text">${escHtml(b.label)}</span>\n        <span class="eg-end">${clockHHMM(b.endMin)}</span>\n      </div>`).join("");
    popHtml = `<div class="eg-rt-pop">\n      <div class="eg-rt-head">\n        <span class="eg-rt-title">${escHtml(area.name || "Routine")}</span>\n        <button class="modal-close-btn" id="eg-rt-close">✕</button>\n      </div>\n      ${steps ? `<div class="eg-rt-steps">${steps}</div>` : ""}\n      <div class="eg-rt-items">\n        ${items.map(i => {
      const done = i.done_date === dateStr;
      return `<div class="eg-rt-item">\n            <span class="eg-check eg-rt-check${done ? " eg-rt-checked" : ""}" data-rt="${i.id}"\n              title="${done ? "Undo" : "Done today"}">${done ? "✓" : ""}</span>\n            <span class="eg-text eg-rt-text${done ? " eg-rt-done" : ""}" data-rt="${i.id}"\n              title="Double-click to rewrite">${escHtml(i.content)}</span>\n            <button class="eg-rt-del" data-rt="${i.id}" title="Remove from the routine">×</button>\n          </div>`;
    }).join("") || emptyHtml("No checklist yet — add the first line below.")}\n      </div>\n      <input type="text" class="eg-rt-add" placeholder="+ add to the routine…" autocomplete="off">\n    </div>`;
  }
  const checklist = areaId => engageView.routineItems.filter(i => i.area_id === areaId && i.done_date !== dateStr).map(i => `<div class="eg-row"><span class="eg-check eg-rt-check" data-rt="${i.id}" title="Done today"></span>\n      <span class="eg-text">${escHtml(i.content)}</span></div>`).join("");
  const checklistBtn = areaId => `<button class="eg-routine-btn" data-area="${areaId}" title="Change this routine's checklist">☰</button>`;
  const scanHtml = ({g: g, date: date}) => {
    const r = routineOf("gate", g.node_id);
    return `<div class="nw-gate">\n      <button class="nw-scan" data-gate-node="${g.node_id}" data-gate-date="${date}" title="What clears this gate">\n        <span class="eg-swatch eg-swatch-gate"></span>\n        <span class="nw-gate-name">${escHtml(g.label)}</span>\n        ${g.window.all_day ? "" : `<span class="nw-when">by ${clockHHMM(g.window.end_min)}</span>`}</button>\n      ${r && r.id !== routine ? `${checklistBtn(r.id)}${checklist(r.id)}` : ""}\n    </div>`;
  };
  const unjudged = engageView.planGates.gates.some(g => pgUnjudgeable(g) && !pgNeedsYou(g)) ? `<div class="nw-warn"><span class="eg-pg-warn">!</span> ${escHtml(PG_AWAY)}</div>` : "";
  const curHtml = cur ? `<section class="nw-cur" style="--block-color:${escHtml(cur.color || "#888888")}">\n      ${cur.within ? `<div class="nw-within">${escHtml(cur.within)}</div>` : ""}\n      <div class="nw-head"${nowBlockAttrs(cur, dateStr)}><h2 class="nw-name">${escHtml(cur.name)}</h2>\n        ${routine ? checklistBtn(routine) : ""}\n        <span class="nw-when">until ${clockHHMM(cur.end)}</span></div>\n      ${routine ? checklist(routine) : ""}\n      ${tasks.map(i => todoRowHtml(i, false)).join("")}\n    </section>` : `<section class="nw-none"><span>Nothing planned</span>\n        <button class="nw-link" id="nw-cal">Open Calendar</button></section>`;
  wireNowHelp();
  body.innerHTML = `\n    ${photos.map(pgCardHtml).join("")}\n    ${(engageView.planGates.held || []).map(heldHtml).join("")}\n    ${scans.map(scanHtml).join("")}\n    ${unjudged}\n    ${curHtml}\n    ${next ? `<div class="nw-next"><span>Next: ${escHtml(next.name)}</span>\n      <span class="nw-when">${clockHHMM(next.start)}</span></div>` : ""}\n    ${popHtml}`;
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
  body.querySelectorAll(".eg-routine-btn").forEach(el => {
    el.addEventListener("click", () => {
      const key = parseInt(el.dataset.area);
      engageView.routinePop = engageView.routinePop === key ? null : key;
      renderEngage();
    });
  });
  body.querySelectorAll(".eg-rt-check").forEach(el => {
    el.addEventListener("click", async () => {
      const id = parseInt(el.dataset.rt);
      const item = engageView.routineItems.find(i => i.id === id);
      if (!item) return;
      const wasDone = item.done_date === dateStr;
      await apiSend(`/api/routine-items/${id}`, "PATCH", {
        done: !wasDone
      });
      pushUndo(`${wasDone ? "un-checked" : "checked"} "${item.content}"`, async () => {
        await apiSend(`/api/routine-items/${id}`, "PATCH", {
          done: wasDone
        });
        await refreshAfterUndo();
      });
      await refreshEngage();
    });
  });
  const pop = body.querySelector(".eg-rt-pop");
  if (pop) {
    const by = body.querySelector(`.eg-routine-btn[data-area="${engageView.routinePop}"]`);
    if (by && !SHEET_AT_BOTTOM.matches) placeGatePop(pop, by);
    pop.querySelector("#eg-rt-close").addEventListener("click", () => {
      engageView.routinePop = null;
      renderEngage();
    });
    pop.querySelectorAll(".eg-rt-del").forEach(el => {
      el.addEventListener("click", async () => {
        const id = parseInt(el.dataset.rt);
        const row = engageView.routineItems.find(i => i.id === id);
        await apiSend(`/api/routine-items/${id}`, "DELETE");
        if (row) {
          pushUndo(`removed "${row.content}" from the routine`, async () => {
            await apiSend("/api/routine-items/restore", "POST", row);
            await refreshAfterUndo();
          });
        }
        await refreshEngage();
      });
    });
    pop.querySelectorAll(".eg-rt-text").forEach(span => {
      span.addEventListener("dblclick", () => {
        const id = parseInt(span.dataset.rt);
        const item = engageView.routineItems.find(i => i.id === id);
        if (!item) return;
        inlineEdit(span, {
          value: item.content,
          onCancel: () => renderEngage(),
          onCommit: async content => {
            await apiSend(`/api/routine-items/${id}`, "PATCH", {
              content: content
            });
            await refreshEngage();
          }
        });
      });
    });
    const rtAdd = pop.querySelector(".eg-rt-add");
    rtAdd.addEventListener("keydown", async e => {
      if (e.key === "Escape") {
        e.stopPropagation();
        rtAdd.value = "";
        rtAdd.blur();
        return;
      }
      if (e.key !== "Enter") return;
      const content = rtAdd.value.trim();
      if (!content) return;
      rtAdd.value = "";
      await apiSend("/api/routine-items", "POST", {
        area_id: engageView.routinePop,
        content: content
      });
      await refreshEngage();
      body.querySelector(".eg-rt-add")?.focus();
    });
  }
}

async function renderNowFull() {
  const body = document.getElementById("now-full-body");
  if (!body) return;
  const day = await apiGet("/api/engage/day", null);
  if (!day) {
    body.innerHTML = emptyHtml("Could not load the day.");
    return;
  }
  const d = new Date;
  const m = d.getHours() * 60 + d.getMinutes();
  const PRIO = {
    event: 3,
    routine: 2,
    block: 1
  };
  const active = day.rows.filter(r => r.start <= m && m < r.end).sort((a, b) => b.start - a.start || PRIO[b.kind] - PRIO[a.kind])[0] || null;
  const next = day.rows.filter(r => r.start > m).sort((a, b) => a.start - b.start)[0] || null;
  const hhmm = clockHHMM;
  let checklist = [];
  if (active && active.kind === "routine") {
    checklist = day.routine_items.filter(i => i.area_id === active.area_id && i.done_date !== day.date).map(i => ({
      type: "routine",
      id: i.id,
      text: i.content
    }));
  } else if (active) {
    checklist = day.placed.filter(p => p.minute >= active.start && p.minute < active.end).map(p => ({
      type: "action",
      id: p.id,
      text: p.content
    }));
  }
  body.innerHTML = active ? `\n    <div class="nf-kind">${escHtml(active.kind.toUpperCase())}</div>\n    <div class="nf-label">${escHtml(active.label)}</div>\n    <div class="nf-elapsed">NOW · ${Math.max(0, m - active.start)} min in · ${hhmm(active.start)}–${hhmm(active.end)}</div>\n    <div class="nf-todos">${checklist.map(t => `\n      <button class="nf-todo" data-type="${t.type}" data-id="${t.id}">\n        <span class="nf-check">○</span><span class="nf-text">${escHtml(t.text)}</span>\n      </button>`).join("")}</div>\n    ${next ? `<div class="nf-next">next: ${escHtml(next.label)} at ${hhmm(next.start)}</div>` : ""}\n  ` : `\n    <div class="nf-label nf-idle">nothing active</div>\n    <div class="nf-next">${next ? `next: ${escHtml(next.label)} at ${hhmm(next.start)}` : day.rows.length ? "day complete" : "no fixed points today"}</div>\n  `;
  body.querySelectorAll(".nf-todo").forEach(b => {
    b.addEventListener("click", async () => {
      const id = parseInt(b.dataset.id);
      const label = b.querySelector(".nf-text")?.textContent || "item";
      if (b.dataset.type === "routine") {
        await apiSend(`/api/routine-items/${id}`, "PATCH", {
          done: true
        });
        pushUndo(`checked "${label}"`, async () => {
          await apiSend(`/api/routine-items/${id}`, "PATCH", {
            done: false
          });
          await renderNowFull();
          await refreshAfterUndo();
        });
      } else {
        await undoableDelete(id, `completed "${label}"`);
      }
      await renderNowFull();
      await refreshEngage();
    });
  });
}
