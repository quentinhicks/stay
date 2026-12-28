function blockObjAttrs(s) {
  if (s.planDate) return `data-obj="plan:${s.planDate}"`;
  return s.dayBlockId ? `data-obj="dayblock:${s.dayBlockId}" data-day-block-id="${s.dayBlockId}"` : `data-obj="block:${s.b.id}" data-block-id="${s.b.id}"`;
}

function blockPurpose(s) {
  const when = `${hhmmToAmPm(clockHHMM(s.startMin))}–${hhmmToAmPm(clockHHMM(s.endMin))}`;
  return [ s.label, s.description, when ].filter(Boolean).join(" · ");
}

function purposeItem(blockEl) {
  return blockEl && blockEl.dataset.purpose ? [ {
    info: true,
    label: blockEl.dataset.purpose
  } ] : [];
}

const calPin = {
  cat: null,
  key: null,
  name: "",
  color: "",
  blockId: null,
  date: null,
  what: ""
};

function blockCatAttrs(s) {
  const when = `${hhmmToAmPm(clockHHMM(s.startMin))}–${hhmmToAmPm(clockHHMM(s.endMin))}`;
  return `data-cat="${escHtml(s.cat)}" data-name="${escHtml(s.name)}"\n    data-what="${escHtml([ s.description, when ].filter(Boolean).join(" · "))}"`;
}

const CG_LIT = "#cal-groups .cg-group[data-sel]";

const CAL_LIT = `#cal-week [data-sel], ${CG_LIT}`;

function calPinSelector() {
  return calPin.cat ? `[data-cat="${CSS.escape(calPin.cat)}"]` : calPin.key ? `[data-sel="${CSS.escape(calPin.key)}"]` : null;
}

function paintCalPin() {
  let style = document.getElementById("cal-pin-style");
  if (!style) {
    style = document.createElement("style");
    style.id = "cal-pin-style";
    document.head.appendChild(style);
  }
  const k = calPinSelector();
  style.textContent = !k ? "" : `#cal-overlay [data-sel]:not(${k}) { opacity: 0.35; }\n#cal-overlay .wk-block:not(.wk-plan)[data-sel]:not(${k}) { opacity: 0.3; }\n#cal-overlay .wk-block${k} { --wk-hatch: var(--wk-hatch-on); }\n#cal-overlay .wk-frame${k} { --frame-w: 2.5px; --frame-tint: var(--frame-tint-on); }`;
  paintCalRings();
}

function calRingHtml(el, cls) {
  const col = el.closest(".wk-col");
  if (!col) {
    if (!el.matches(".cg-group")) return null;
    const own = document.createElement("div");
    own.className = `wk-ring wk-ring-group ${cls}`;
    el.appendChild(own);
    return own;
  }
  const c = col.getBoundingClientRect(), r = el.getBoundingClientRect();
  const ring = document.createElement("div");
  ring.className = `wk-ring ${cls}${el.classList.contains("wk-ev") ? " wk-ring-ev" : ""}`;
  const color = el.style.getPropertyValue("--block-color") || el.style.getPropertyValue("--ev-color");
  ring.style.cssText = `top:${r.top - c.top}px;left:${r.left - c.left}px;width:${r.width}px;` + `height:${r.height}px;--block-color:${color}`;
  col.appendChild(ring);
  return ring;
}

function paintCalRings() {
  document.querySelectorAll("#cal-overlay .wk-ring-lit").forEach(r => r.remove());
  const k = calPinSelector();
  if (!k) return;
  document.querySelectorAll(`#cal-week [data-sel]${k}:not(.wk-frame), ${CG_LIT}${k}`).forEach(el => calRingHtml(el, "wk-ring-lit"));
}

function clearCalPin() {
  if (!calPin.cat && !calPin.key) return false;
  calPin.cat = null;
  calPin.key = null;
  paintCalPin();
  hideBlockHover();
  return true;
}

function toggleCalPin(el) {
  const cat = el.dataset.cat || null, key = el.dataset.sel || null;
  if (calPin.key === key && calPin.cat === cat) {
    clearCalPin();
    return;
  }
  Object.assign(calPin, {
    cat: cat,
    key: key,
    name: el.dataset.name,
    what: el.dataset.what || "",
    color: el.style.getPropertyValue("--block-color"),
    blockId: el.dataset.blockId,
    date: el.dataset.date || null
  });
  paintCalPin();
}

function hideBlockHover() {
  const tip = document.getElementById("blk-hover");
  if (tip) tip.classList.add("hidden");
  document.querySelectorAll("#cal-overlay .wk-ring-hover").forEach(r => r.remove());
  document.querySelectorAll("#cal-week .wk-frame-hot").forEach(f => f.classList.remove("wk-frame-hot"));
}

function showBlockHover(el) {
  let tip = document.getElementById("blk-hover");
  if (!tip) {
    tip = document.createElement("div");
    tip.id = "blk-hover";
    document.body.appendChild(tip);
  }
  const r = el.getBoundingClientRect();
  const sc = el.closest(".wk-scroll, #cg-list");
  const floor = sc ? sc.getBoundingClientRect().top : 0;
  const color = el.style.getPropertyValue("--block-color") || el.style.getPropertyValue("--ev-color");
  const solid = el.classList.contains("wk-ev") || el.classList.contains("wk-plan") || el.classList.contains("wk-frame") || el.classList.contains("cg-group");
  tip.innerHTML = `<span class="cal-pin-sw${solid ? " cal-pin-solid" : ""}" style="--block-color:${escHtml(color)}"></span><b>${escHtml(el.dataset.name || "")}</b><span>${escHtml(el.dataset.what || "")}</span>`;
  tip.style.maxWidth = `${Math.max(290, r.width - 16)}px`;
  tip.classList.remove("hidden");
  const above = r.top - 21;
  fitInViewport(tip, r.left + 3, above >= floor ? above : Math.max(r.top, floor) + 3);
}

function calHover(el) {
  hideBlockHover();
  if (!el) return;
  showBlockHover(el);
  if (el.classList.contains("wk-frame")) el.classList.add("wk-frame-hot"); else calRingHtml(el, "wk-ring-hover");
}

function initCalBlockPin() {
  const cal = document.getElementById("cal-overlay");
  let over = null;
  const off = () => {
    over = null;
    hideBlockHover();
  };
  cal.addEventListener("click", calSelClick, true);
  cal.addEventListener("pointerover", e => {
    if (e.pointerType !== "mouse" || pointerDrag.live) return;
    const el = e.target.closest(CAL_LIT);
    const real = el && !e.target.closest(".wk-gate") ? el : null;
    if (real === over) return;
    over = real;
    calHover(real);
  });
  cal.addEventListener("pointerleave", off);
  cal.addEventListener("pointerdown", off);
  document.addEventListener("scroll", off, true);
  cal.addEventListener("click", e => {
    const el = e.target.closest(CAL_LIT);
    if (!el || e.target.closest(`.wk-gate, .wk-pop, ${CG_CONTROLS}`)) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (justPointerDragged() || justLongPressed()) return;
    if (el.dataset.lpDragged === "1") {
      delete el.dataset.lpDragged;
      return;
    }
    e.stopPropagation();
    toggleCalPin(el);
    if (calPin.key) showBlockHover(el); else hideBlockHover();
  });
}

function wkTasksAt(date, minute, evKey) {
  const m = Math.round(minute);
  const blockHere = evKey && ((calWeek.days[date] || {}).segments || []).some(s => !s.cancelled && s.start >= 0 && Math.round(s.start) === m);
  return (calWeek.tasks || []).filter(t => t.date === date && Math.round(t.minute) === m && (evKey ? t.anchor === evKey || !t.anchor && !blockHere : !t.anchor));
}

const WK_TASK_LINE = 12.4, WK_TASK_LABEL = 23;

function wkTaskTop(top, bottom, spans, n) {
  const big = wkBig() ? 1.45 : 1, label = WK_TASK_LABEL * big, need = n * WK_TASK_LINE * big + 2;
  const gaps = [];
  let at = top + label;
  spans.filter(([s, e]) => e > at && s < bottom).sort((p, q) => p[0] - q[0]).forEach(([s, e]) => {
    if (s > at) gaps.push([ at, s ]);
    at = Math.max(at, e + 2);
  });
  if (at < bottom - 2) gaps.push([ at, bottom - 2 ]);
  const fit = gaps.find(([s, e]) => e - s >= need) || gaps.sort((p, q) => q[1] - q[0] - (p[1] - p[0]))[0];
  return (fit ? fit[0] : top + label) - top;
}

function wkTaskList(date, minute, cont, top, evKey) {
  if (cont) return "";
  const lines = wkTasksAt(date, minute, evKey);
  return lines.length ? `<div class="wk-tasks"${top != null ? ` style="top:${top}px"` : ""}>${lines.map(t => `<div class="wk-task" data-id="${t.id}">${escHtml(t.content)}</div>`).join("")}</div>` : "";
}

async function refreshCalTasks(start) {
  const wk = start || calWeek.start;
  const dates = weekDates();
  const rows = await apiGet(`/api/calendar/tasks?from=${dates[0]}&to=${dates[dates.length - 1]}`, null);
  if (calWeek.start !== wk) return;
  if (Array.isArray(rows)) calWeek.tasks = rows;
  renderCalWeek();
}

function wkOccOf(el) {
  if (el.classList.contains("wk-plan") || el.classList.contains("wk-frame")) {
    const line = parseInt(el.dataset.planLine);
    const owner = wkPlanOwner(el.dataset.date, line);
    if (!owner) return null;
    return {
      key: el.dataset.sel,
      sel: el.dataset.sel,
      obj: el.dataset.obj,
      isPlan: true,
      isBlock: false,
      date: el.dataset.date,
      line: line,
      minute: parseInt(el.dataset.occMin),
      name: el.classList.contains("wk-plan-nested") && owner.label || el.dataset.name || "Plan",
      span: wkSpan(parseInt(el.dataset.startMin), parseInt(el.dataset.endMin))
    };
  }
  if (el.classList.contains("wk-ev")) {
    const ev = state.gcalEvents.find(x => eventKey(x) === el.dataset.evKey);
    if (!ev) return null;
    return {
      key: `e:${el.dataset.evKey}`,
      evKey: el.dataset.evKey,
      isBlock: false,
      date: formatDateYMD(new Date(ev.start)),
      minute: isoMin(ev.start),
      name: ev.summary || "Event",
      span: `${isoToAmPm(ev.start)}–${isoToAmPm(ev.end)}`
    };
  }
  const minute = parseInt(el.dataset.occMin);
  if (Number.isNaN(minute)) return null;
  const label = el.querySelector(".tl-block-label");
  return {
    key: `b:${el.dataset.obj}:${el.dataset.date}:${minute}`,
    obj: el.dataset.obj,
    isBlock: true,
    date: el.dataset.date,
    minute: minute,
    name: label && label.textContent.trim() || el.dataset.name || "Block",
    span: `${hhmmToAmPm(clockHHMM(minute))}–${hhmmToAmPm(clockHHMM(parseInt(el.dataset.endMin)))}`
  };
}

function wkTaskPopHtml() {
  const t = calWeek.pop === "tasks" && calWeek.taskPop;
  if (!t) return "";
  const a = document.activeElement;
  t.focus = !!(a && a.matches && a.matches(".wk-task-add"));
  const grp = t.isGroup && (state.groups || []).find(x => x.id === t.groupId && !x.placed);
  if (t.isGroup && !grp) {
    calWeek.pop = null;
    calWeek.taskPop = null;
    return "";
  }
  if (grp) Object.assign(t, {
    name: grp.label,
    span: groupMinutes(grp.dur_min)
  });
  const tasks = grp ? grp.tasks.map(x => ({
    id: x.id,
    content: x.text
  })) : t.isPlan ? ((wkPlanOwner(t.date, t.line) || {}).tasks || []).filter(x => !x.struck && x.id).map(x => ({
    id: x.id,
    content: x.text
  })) : wkTasksAt(t.date, t.minute, t.evKey);
  if (!tasks.some(x => x.id === t.cursor)) t.cursor = null;
  t.verbs = wkCardVerbs(t);
  const verbs = `<div class="wk-card-verbs">${t.verbs.map((v, i) => `<button class="om-item${v.danger ? " om-danger" : ""}" data-task-verb="${i}">${escHtml(v.label)}</button>`).join("")}</div>`;
  return `<div class="wk-pop wk-task-pop" data-x="${t.x}" data-y="${t.y}" style="width:${t.w || 260}px">\n    <div class="wk-pop-head"><span>${escHtml(t.name)}</span>\n      <button class="wk-icon" data-task-close title="Close">${WK_SVG.close}</button></div>\n    <div class="wk-pop-note">${grp ? "Grouping" : (d => `${weekdayOf(d).name} ${d.getDate()}`)(new Date(t.date + "T12:00:00"))} · ${escHtml(t.span)}</div>\n    <div class="ref-list">${tasks.map(x => `<div class="ref-row ref-item${x.id === t.cursor ? " eg-row-sel" : ""}" data-id="${x.id}">\n        <span class="eg-check" data-task-done="${x.id}" title="Done"></span>\n        <span class="ref-text">${escHtml(x.content)}</span></div>`).join("")}\n      <div class="wk-task-new"><input type="text" class="wk-task-add" placeholder="Add a task" value="${escHtml(t.draft || "")}">\n        <button class="wk-link" data-task-add>Add task</button></div></div>\n    ${verbs}\n  </div>`;
}

async function wkTaskClick(e) {
  if (!calWeek.on || !e.target.closest(".wk-task-pop")) return false;
  const done = e.target.closest("[data-task-done]");
  if (done) {
    const t = calWeek.taskPop;
    await (t && t.isGroup ? wkGroupTaskDone : t && t.isPlan ? wkPlanTaskDone : wkTaskDone)(parseInt(done.dataset.taskDone));
  } else if (e.target.closest("[data-task-close]")) {
    calWeek.pop = null;
    calWeek.taskPop = null;
    renderCalWeek();
  } else if (e.target.closest("[data-task-verb]")) {
    const t = calWeek.taskPop;
    const v = t.verbs[parseInt(e.target.closest("[data-task-verb]").dataset.taskVerb)];
    if (!v) return true;
    calWeek.pop = null;
    calWeek.taskPop = null;
    if (v.change) {
      renderCalWeek();
      const el = document.querySelector(`#cal-week .wk-block[data-obj="${CSS.escape(t.obj)}"][data-date="${t.date}"][data-occ-min="${t.minute}"]`);
      if (el) startCalSwap(t, el);
      return true;
    }
    renderCalWeek();
    if (v.edit && t.isPlan) await openDayPlan(t.obj.split(":")[1], t.line); else if (v.edit) openObjectSheet(...t.obj.split(":")); else if (v.run) await v.run();
  } else if (e.target.closest("[data-task-add]")) {
    const field = document.querySelector(".wk-task-add");
    if (field && field.value.trim()) await wkTaskAdd(field.value); else if (field) field.focus();
  }
  return true;
}

function wkOpenCard(el, px, py) {
  if (!calWeek.on || !el || el.classList.contains("tl-block-cont")) return false;
  const occ = wkOccOf(el);
  if (!occ) return false;
  clearTimeout(calWeek.evTap);
  hideBlockHover();
  if (eventPop.key != null) closeEventPop();
  closeObjectMenu();
  const W = Math.min(280, window.innerWidth - 16);
  const colEl = el.closest(".wk-col");
  const col = colEl.getBoundingClientRect();
  let x;
  const n = weekDates().length;
  if (n > 1 && col.width < W) {
    const i = weekDates().indexOf(colEl.dataset.date);
    x = i >= Math.ceil(n * .6) || col.right + 6 + W > window.innerWidth ? col.left - W - 6 : col.right + 6;
  } else x = px;
  const y = Math.max(56, py - 24);
  calWeek.pop = "tasks";
  calWeek.taskPop = {
    ...occ,
    x: x,
    y: y,
    w: W,
    draft: "",
    focus: false,
    cursor: null
  };
  renderCalWeek();
  return true;
}

function wkCardRows() {
  return [ ...document.querySelectorAll("#cal-week .wk-task-pop .ref-row[data-id]") ];
}

function wkCardSelect(id) {
  calWeek.taskPop.cursor = id;
  wkCardRows().forEach(r => r.classList.toggle("eg-row-sel", r.dataset.id === String(id)));
}

function wkCardPlace() {
  const t = calWeek.taskPop;
  if (t.isGroup) return {
    from: {
      group: t.groupId
    },
    own: `[data-group="${t.groupId}"]`
  };
  if (t.isPlan) return {
    from: {
      date: t.obj.slice("plan:".length),
      line: t.line
    },
    own: `[data-sel="${t.sel}"]`
  };
  return {
    from: {
      date: t.date,
      minute: t.minute
    },
    own: t.evKey ? ".wk-ev" : `[data-obj="${t.obj}"][data-date="${t.date}"][data-occ-min="${t.minute}"]`
  };
}

function wireCardDrag() {
  wkCardRows().forEach(wireTodoDrag);
}

function wkCardItem(id) {
  return engageView.allItems.find(i => i.id === id) || apiGet(`/api/inbox/${id}`, null).then(it => it && it.id ? it : null);
}

document.addEventListener("keydown", e => {
  const t = calWeek.on && calWeek.pop === "tasks" && calWeek.taskPop;
  if (!t || !noSurfaceOver()) return;
  todoRowKeys(e, {
    tab: true,
    rows: wkCardRows,
    cursor: () => t.cursor,
    select: wkCardSelect,
    item: wkCardItem,
    leave: () => {
      calWeek.pop = null;
      calWeek.taskPop = null;
      renderCalWeek();
    },
    after: () => refreshAfterPlanWrite()
  });
});

escRung(23.5, () => {
  const t = calWeek.on && calWeek.pop === "tasks" && calWeek.taskPop;
  if (!t || t.cursor == null) return false;
  wkCardSelect(null);
  return true;
});

const TODO_ROW_HOLD = "#cal-week .wk-task-pop .ref-row[data-id], #cal-groups .cg-task[data-id]";

const TODO_ROW_RIGHT = `${TODO_ROW_HOLD}, ` + "#engage-body .eg-pool-item[data-id], #cg-todos .eg-pool-item[data-id], #tab-lists .ref-row[data-item]";

window.addEventListener("contextmenu", e => {
  const row = !calSwap.src && e.target.closest && e.target.closest(pickByFinger ? TODO_ROW_HOLD : TODO_ROW_RIGHT);
  if (!row || typingIn(e.target)) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  const onCal = !!row.closest("#cal-overlay");
  const id = parseInt(row.dataset.id || row.dataset.item);
  const clarify = async () => {
    const item = await wkCardItem(id);
    if (!item) {
      toast("That to-do is gone");
      return;
    }
    hideBlockHover();
    closeObjectMenu();
    closeCalWeekPops();
    mapOpenRow(item, onCal ? () => refreshAfterPlanWrite() : refreshVisible, null);
  };
  if (!pickByFinger) {
    clarify();
    return;
  }
  const inGroup = row.closest(".cg-group[data-group]");
  const {from: from} = inGroup ? {
    from: {
      group: parseInt(inGroup.dataset.group)
    }
  } : wkCardPlace();
  const text = row.querySelector(".cg-task-text, .ref-text").textContent;
  openObjectMenu(e.clientX, e.clientY, null, null, [ {
    label: "Clarify…",
    run: clarify
  }, {
    label: "Done",
    run: async () => {
      if (!inGroup) {
        const box = document.querySelector(`#cal-week [data-task-done="${id}"]`);
        if (box) box.click();
      } else if (await undoableDelete(id, `completed "${text}"`)) await refreshGroups();
    }
  }, {
    label: from.group ? "Take out of this grouping" : "Back to ungrouped to-dos",
    run: () => undoableTodoMove([ {
      id: id,
      text: text,
      from: from
    } ], {})
  }, ...calSelVerb(row) ]);
}, true);

function wkCardVerbs(t) {
  const host = document.getElementById("cal-week");
  if (t.isGroup) {
    const g = (state.groups || []).find(x => x.id === t.groupId);
    return g ? [ ...pickVerb("calendar", {
      flow: "calendar",
      group: g.id,
      label: g.label
    }), ...calSelVerb(cgEl(g.id)), {
      label: "Rename",
      run: () => cgRename(cgEl(g.id))
    }, ...calMoveVerb(g.label, g.dur_min, at => undoableGroupPlace(g.id, at.date, at.minute)).map(v => ({
      ...v,
      label: "Put on the calendar…"
    })), ...g.dur_min > 15 ? [ {
      label: "15 minutes shorter",
      run: () => undoableGroupPatch(g, {
        dur_min: g.dur_min - 15
      }, "shortened a grouping")
    } ] : [], ...g.dur_min < 16 * 60 ? [ {
      label: "15 minutes longer",
      run: () => undoableGroupPatch(g, {
        dur_min: g.dur_min + 15
      }, "lengthened a grouping")
    } ] : [], {
      label: "Delete grouping",
      danger: true,
      run: () => groupDelete(g)
    } ] : [];
  }
  if (t.isPlan) {
    const el = host && host.querySelector(`[data-sel="${CSS.escape(t.sel)}"]`);
    return el ? objectMenuItems("plan", verbsFor("plan", t.obj.split(":")[1], el).filter(v => !v.info)) : [];
  }
  if (t.isBlock) {
    const el = host && host.querySelector(`.wk-block[data-obj="${CSS.escape(t.obj)}"][data-date="${t.date}"][data-occ-min="${t.minute}"]`);
    if (!el) return [];
    const [kind, id] = t.obj.split(":");
    return objectMenuItems(kind, [ ...verbsFor(kind, id, el).filter(v => !v.info), ...kind === "plan" ? [] : [ {
      label: "Change to another block…",
      change: true
    } ] ]);
  }
  const ev = state.gcalEvents.find(x => eventKey(x) === t.evKey);
  if (!ev) return [];
  const el = host && host.querySelector(`.wk-ev[data-ev-key="${CSS.escape(t.evKey)}"]`);
  return [ ...el ? pickVerb("calendar", {
    flow: "calendar",
    ...calPickFrom(el)
  }) : [], {
    label: "Event details",
    run: () => openEventPop(t.evKey, el)
  }, ...ev.allday ? [] : calMoveVerb(ev.summary || "Event", wkEventLen(ev), at => moveEvent(ev.uid, ev.orig_start || ev.start, ev.summary || "Event", at.date, at.minute, at.minute + wkEventLen(ev))), ...ev.moved ? [ {
    label: "Put back at its calendar time",
    run: () => unmoveEvent(ev.uid, ev.orig_start)
  } ] : [], {
    label: "Hide for this day",
    danger: true,
    cancel: true,
    run: () => hideTimelineItem("event", t.evKey, ev.summary || "Event")
  } ];
}

function wkEventLen(ev) {
  const len = isoMin(ev.end) - isoMin(ev.start);
  return len > 0 ? len : len + DAY_MIN;
}

async function wkChangeBlock(t, catKey) {
  const cat = blockCategories().find(c => c.key === catKey);
  if (!cat) return null;
  const rep = cat.rows.find(r => r.active) || cat.rows[0];
  const fields = {
    label: rep.label,
    color: rep.color,
    area_id: rep.area_id || null,
    location_id: rep.location_id || null,
    description: rep.description || ""
  };
  const [kind, id] = t.obj.split(":");
  const day = calWeek.days[t.date] || {};
  if (kind === "dayblock") {
    const prev = await apiGet(`/api/day-blocks/${id}`, null);
    if (!prev || !prev.id) {
      toast("That block is gone");
      return null;
    }
    const res = await apiSend(`/api/day-blocks/${id}`, "PATCH", fields);
    if (!res.ok) {
      toast("Could not change that block");
      return null;
    }
    const back = {};
    Object.keys(fields).forEach(k => {
      back[k] = prev[k] == null ? null : prev[k];
    });
    return {
      label: prev.label,
      undo: () => apiSend(`/api/day-blocks/${id}`, "PATCH", back)
    };
  }
  const seg = (day.segments || []).find(s => String(s.block_id) === id && !s.day_block_id && Math.round(Math.max(0, s.start)) === Math.round(t.minute));
  if (!seg) {
    toast("Could not find that block on this day");
    return null;
  }
  const was = (day.overrides || []).find(o => String(o.block_id) === id && o.date === t.date);
  const ov = await apiSend("/api/overrides", "POST", {
    block_id: parseInt(id),
    date: t.date,
    cancelled: true
  });
  if (!ov.ok) {
    toast("Could not change that block");
    return null;
  }
  const ovRow = await ov.json();
  const res = await apiSend("/api/day-blocks", "POST", {
    date: t.date,
    start_min: Math.max(0, seg.start),
    end_min: seg.end,
    ...fields
  });
  const made = res.ok ? await res.json() : null;
  if (!made) toast("Could not add the new block — the old one is cancelled for the day; undo puts it back");
  return {
    label: seg.label,
    undo: async () => {
      if (made) await apiSend(`/api/day-blocks/${made.id}`, "DELETE");
      if (was) await apiSend("/api/overrides", "POST", {
        block_id: parseInt(id),
        date: t.date,
        cancelled: !!was.cancelled
      }); else await apiSend(`/api/overrides/${ovRow.id}`, "DELETE");
    }
  };
}

const calSwap = {
  src: null
};

function swapTol(dur) {
  return Math.max(dur * .5, 30);
}

function swapDur(el) {
  return parseInt(el.dataset.endMin) - parseInt(el.dataset.startMin);
}

function swapCandidate(el) {
  const src = calSwap.src;
  if (!src || el.classList.contains("tl-block-cancelled") || el.classList.contains("tl-block-cont") || el.classList.contains("wk-plan")) return false;
  if (el.dataset.cat === src.cat) return false;
  if (Math.abs(swapDur(el) - src.dur) > swapTol(src.dur)) return false;
  const today = wallDay();
  const now = new Date;
  return el.dataset.date > today || el.dataset.date === today && parseInt(el.dataset.endMin) > now.getHours() * 60 + now.getMinutes();
}

function paintCalSwap() {
  const host = document.getElementById("cal-week");
  const ov = document.getElementById("cal-overlay");
  if (ov) ov.classList.toggle("cal-swapping", !!calSwap.src);
  let bar = document.getElementById("cal-swap-bar");
  if (!calSwap.src) {
    if (bar) bar.remove();
  } else {
    if (!bar) {
      bar = document.createElement("div");
      bar.id = "cal-swap-bar";
      document.body.appendChild(bar);
      bar.addEventListener("click", e => {
        if (e.target.closest("[data-swap-cancel]")) endCalSwap();
      });
    }
    const n = host ? [ ...host.querySelectorAll(".wk-block") ].filter(swapCandidate).length : 0;
    bar.innerHTML = `<span>Swap <b>${escHtml(calSwap.src.t.name)}</b> ${escHtml(calSwap.src.t.span)} with… ${n ? `${TOUCH ? "tap" : "click"} a lit block` : `nothing of about this length here — ${TOUCH ? "swipe" : "← →"} for ${wkBig() ? "another day" : "another week"}`}</span>\n      <button class="wk-link" data-swap-cancel>Cancel</button>`;
  }
  if (!host) return;
  host.querySelectorAll(".wk-block").forEach(el => {
    const src = !!calSwap.src && el.dataset.obj === calSwap.src.t.obj && el.dataset.date === calSwap.src.t.date && parseInt(el.dataset.occMin) === calSwap.src.t.minute;
    el.classList.toggle("wk-swap-src", src);
    el.classList.toggle("wk-swap-cand", !src && swapCandidate(el));
  });
}

function startCalSwap(t, el) {
  calSwap.src = {
    t: t,
    cat: el.dataset.cat,
    dur: swapDur(el)
  };
  paintCalSwap();
}

function endCalSwap() {
  if (!calSwap.src) return false;
  calSwap.src = null;
  paintCalSwap();
  return true;
}

async function doCalSwap(el) {
  const a = calSwap.src;
  const b = wkOccOf(el);
  if (!a || !b) return;
  const bCat = el.dataset.cat;
  endCalSwap();
  const one = await wkChangeBlock(a.t, bCat);
  if (!one) return;
  const two = await wkChangeBlock(b, a.cat);
  pushUndo(`swapped "${a.t.name}" and "${b.name}"`, async () => {
    if (two) await two.undo();
    await one.undo();
    await refreshAfterUndo();
  });
  await refreshCalWeek();
}

async function wkTaskDone(id) {
  const t = (calWeek.tasks || []).find(x => x.id === id);
  calWeek.tasks = (calWeek.tasks || []).filter(x => x.id !== id);
  renderCalWeek();
  await undoableDelete(id, `completed "${t && t.content || "task"}"`);
  await refreshCalTasks();
}

async function wkGroupTaskDone(id) {
  const g = (state.groups || []).find(x => x.id === calWeek.taskPop.groupId);
  const task = g && g.tasks.find(x => x.id === id);
  if (!await undoableDelete(id, `completed "${task && task.text || "task"}"`)) return;
  await refreshGroups();
}

async function wkPlanTaskDone(id) {
  const t = calWeek.taskPop;
  const own = t && wkPlanOwner(t.date, t.line);
  const task = own && (own.tasks || []).find(x => x.id === id);
  if (t) await dayPlanFlush(t.date);
  if (!await undoableDelete(id, `completed "${task && task.text || "task"}"`)) return;
  await refreshAfterPlanWrite();
}

function planTaskAt(lines, line) {
  const head = lines[line - 1];
  if (head == null || !/^\s*!{0,2}\s*\d{1,2}(:\d{2})?\s*[-–—]/.test(head)) return null;
  let after = line - 1;
  for (let j = line; j < lines.length; j++) {
    if (lines[j] == null) continue;
    if (/^\s*[*•]\s/.test(lines[j])) after = j; else if (lines[j].trim()) break;
  }
  return {
    index: after + 1,
    indent: " ".repeat(head.match(/^\s*/)[0].length + 2)
  };
}

async function wkPlanTaskAdd(t, content) {
  const d = t.date;
  await dayPlanFlush(d);
  const p = await apiGet(`/api/day-plan/${d}`, null);
  const lines = p ? p.body.split("\n") : [];
  const at = planTaskAt(lines, t.line);
  if (!at) {
    toast("The plan changed under this card — open it again");
    return;
  }
  lines.splice(at.index, 0, `${at.indent}* ${content}`);
  const res = await apiSend(`/api/day-plan/${d}`, "PUT", {
    body: lines.join("\n"),
    base: p.body
  }).catch(() => null);
  if (!res || !res.ok) {
    toast("Could not add that to the plan");
    return;
  }
  const saved = await res.json();
  const m = (saved.body.split("\n")[at.index] || "").match(/\[([0-9a-f]{1,5})\]\s*$/i);
  const id = m ? parseInt(m[1], 16) : null;
  if (id) {
    pushUndo(`added "${content}" to ${t.name}`, async () => {
      const now = await apiGet(`/api/day-plan/${d}`, null);
      if (now) {
        const tag = `[${id.toString(16)}]`;
        const keep = now.body.split("\n").filter(l => !l.trimEnd().toLowerCase().endsWith(tag));
        await apiSend(`/api/day-plan/${d}`, "PUT", {
          body: keep.join("\n"),
          base: now.body
        });
      }
      await apiSend(`/api/inbox/${id}`, "DELETE");
      await refreshAfterPlanWrite(true);
    });
  }
  t.draft = "";
  if (calWeek.days[d]) calWeek.days[d].plan = saved;
  await refreshAfterPlanWrite();
}

async function wkTaskAdd(text) {
  const t = calWeek.taskPop;
  const content = text.trim();
  if (!t || !content) return;
  if (t.isPlan) {
    await wkPlanTaskAdd(t, content);
    return;
  }
  if (t.isGroup) {
    const g = (state.groups || []).find(x => x.id === t.groupId);
    t.draft = "";
    if (g) await groupAddTask(g, content);
    return;
  }
  const created = await apiSend("/api/inbox", "POST", {
    content: content
  }).then(r => r.json());
  await apiSend(`/api/inbox/${created.id}`, "PATCH", {
    status: "active",
    defer_until: t.date
  });
  await apiSend("/api/engage/placements", "POST", {
    item_id: created.id,
    date: t.date,
    minute: t.minute,
    anchor: t.evKey || null
  });
  pushUndo(`added "${content}" to ${t.name}`, async () => {
    await apiSend(`/api/inbox/${created.id}`, "DELETE");
    await refreshAfterUndo();
  });
  t.draft = "";
  await refreshCalTasks();
}

document.addEventListener("input", e => {
  if (e.target.matches && e.target.matches(".wk-task-add") && calWeek.taskPop) calWeek.taskPop.draft = e.target.value;
});

document.addEventListener("keydown", e => {
  if (e.key !== "Enter" || !(e.target.matches && e.target.matches(".wk-task-add"))) return;
  e.preventDefault();
  e.stopPropagation();
  wkTaskAdd(e.target.value);
}, true);
