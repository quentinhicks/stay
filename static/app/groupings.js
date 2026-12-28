async function restoreBlockOverride(blockId, date, prev, createdId) {
  let res;
  if (prev) {
    res = await apiSend("/api/overrides", "POST", {
      block_id: blockId,
      date: date,
      cancelled: !!prev.cancelled,
      start_time: prev.start_time,
      end_time: prev.end_time
    });
  } else if (createdId != null) {
    res = await apiSend(`/api/overrides/${createdId}`, "DELETE");
  } else {
    return;
  }
  if (!res || !res.ok) {
    toast("Could not undo that block");
    return;
  }
  await fetchOverridesForDate(state.currentDate);
  if (calWeek.on) await refreshCalWeek();
  renderTimeline();
}

function undoableBlockOverride(blockId, date, prev, createdId, label) {
  pushUndo(label, () => restoreBlockOverride(blockId, date, prev, createdId));
}

async function undoableDayBlockMove(id, startMin, endMin) {
  const prev = await apiGet(`/api/day-blocks/${id}`, null);
  if (!prev || !prev.id) {
    toast("That block is gone");
    return;
  }
  const res = await apiSend(`/api/day-blocks/${id}`, "PATCH", {
    start_min: startMin,
    end_min: endMin
  });
  if (!res.ok) {
    toast("Could not move that block");
    return;
  }
  pushUndo(`moved "${prev.label}"`, async () => {
    await apiSend(`/api/day-blocks/${id}`, "PATCH", {
      start_min: prev.start_min,
      end_min: prev.end_min
    });
    await refreshAfterUndo();
  });
  await refreshAfterUndo();
}

async function removeDayBlock(id) {
  const row = await apiGet(`/api/day-blocks/${id}`, null);
  if (!row || !row.id) {
    toast("That block is gone");
    return false;
  }
  const res = await apiSend(`/api/day-blocks/${id}`, "DELETE");
  if (!res.ok) {
    toast("Could not remove that block");
    return false;
  }
  pushUndo(`removed "${row.label}"`, async () => {
    await apiSend("/api/day-blocks", "POST", row);
    await refreshAfterUndo();
  });
  await refreshAfterUndo();
  return true;
}

registerObjectVerbs("dayblock", (kind, id) => {
  if (kind !== "dayblock") return [];
  const gid = groupOfDayBlock(parseInt(id));
  return gid ? [ {
    label: "Back to groupings",
    run: () => undoableGroupFloat(gid)
  } ] : [ {
    label: "Remove from this date",
    danger: true,
    cancel: true,
    run: () => removeDayBlock(parseInt(id))
  } ];
});

function calGroupsOn() {
  const v = localStorage.getItem("calGroups");
  return v == null ? SETTINGS_WIDE.matches : v === "1";
}

function paintCalGroupsClass(drawing) {
  const ov = document.getElementById("cal-overlay");
  const pk = typeof pickHere === "function" && pickHere();
  const picking = !!pk && pk.flow === "calendar" && (state.groups || []).some(g => !g.placed);
  if (!ov) return;
  const was = ov.classList.contains("cal-groups-on");
  ov.classList.toggle("cal-groups-on", calGroupsOn() || picking);
  if (!drawing && was !== ov.classList.contains("cal-groups-on")) renderCalGroups();
}

function toggleCalGroups() {
  localStorage.setItem("calGroups", calGroupsOn() ? "0" : "1");
  renderCalGroups();
  calFilter.render();
}

function groupOfDayBlock(id) {
  const g = (state.groups || []).find(x => x.placed && x.placed.id === id);
  return g ? g.id : null;
}

async function refreshGroups() {
  state.groups = await apiGet("/api/groups", state.groups || []);
  renderCalGroups();
  if (calWeek.on && calWeek.taskPop && calWeek.taskPop.isGroup) renderCalWeek();
}

function groupMinutes(m) {
  const h = Math.floor(m / 60), r = m % 60;
  return `${h ? h + "h" : ""}${h && r ? " " : ""}${r ? r + "m" : ""}`;
}

function renderCalGroups() {
  const host = document.getElementById("cal-groups");
  if (!host) return;
  paintCalGroupsClass(true);
  const floating = (state.groups || []).filter(g => !g.placed);
  if (!document.getElementById("cal-overlay").classList.contains("cal-groups-on")) {
    host.innerHTML = '<button class="cg-handle" data-cg="show" title="Show groupings and to-dos">' + '<span class="cg-handle-text"></span></button>';
    renderCalTodos();
    host.querySelector('[data-cg="show"]').addEventListener("click", toggleCalGroups);
    return;
  }
  if (!host.querySelector("#cg-todos")) {
    host.innerHTML = `<div id="cg-list"></div>\n      <div id="cg-todos"><div class="cg-head"><span class="cg-title">Ungrouped to-dos</span></div>\n        <div id="cg-todo-rows"></div>\n        ${addZoneHtml("New to-do", '<span class="eg-check eg-check-ghost"></span>', 'id="eg-add-zone"')}</div>\n      <div id="cg-rest" title="Click to add"></div>`;
    wireAddZone(host.querySelector("#eg-add-zone"), addEngageTodo);
    host.querySelector("#cg-rest").addEventListener("click", () => host.querySelector("#eg-add-zone .add-zone-fill").click());
  }
  const list = host.querySelector("#cg-list");
  list.innerHTML = `<div class="cg-head"><span class="cg-title">Groupings</span>\n      <button class="cg-new" data-cg="new">+ New</button>\n      <button class="cg-hide" data-cg="hide" title="Put the groupings away">${WK_SVG.close}</button></div>\n    ${floating.map(g => {
    const title = g.title || g.category || g.label;
    return `<div class="cg-group" data-group="${g.id}" data-sel="g:${g.id}"\n        ${g.category ? `data-cat="${escHtml(blockCatKey(g.category))}"` : ""} data-name="${escHtml(g.category || title)}"\n        data-what="${escHtml([ g.category ? g.title : "", groupMinutes(g.dur_min) ].filter(Boolean).join(" · "))}"\n        style="--cg-color:${g.color};--block-color:${g.color};--cg-hours:${g.dur_min / 60}">\n        <div class="cg-row">\n          ${g.gate ? '<span class="cg-cat" title="A photo gate: put back on a day, it is one again">!</span>' : ""}\n          ${g.category ? `<span class="cg-cat">${escHtml(g.category)}</span>` : ""}\n          <input class="cg-name" value="${escHtml(g.title)}" placeholder="${escHtml(title)}" aria-label="Grouping name">\n          ${g.loc ? `<span class="cg-cat">@ ${escHtml(g.loc)}</span>` : ""}\n          <button class="cg-step" data-cg="less" title="15 minutes shorter">−</button>\n          <span class="cg-dur">${groupMinutes(g.dur_min)}</span>\n          <button class="cg-step" data-cg="more" title="15 minutes longer">+</button>\n          <button class="cg-step" data-cg="delete" title="Delete this grouping">×</button>\n        </div>\n        ${g.tasks.map(t => `<div class="cg-task" data-id="${t.id}"><span class="cg-dot"></span>\n          <span class="cg-task-text">${escHtml(t.text)}</span>\n          <button class="cg-x" data-cg="untask" data-item="${t.id}" title="Take it out of this grouping">×</button></div>`).join("")}\n        ${addZoneHtml(`Add a to-do to ${title}`, "", 'data-cg-add="1"')}\n        <div class="cg-resize" title="Drag to change its length"></div>\n      </div>`;
  }).join("")}`;
  wireCalGroups(list);
  paintCalRings();
  paintCalSel();
  renderCalTodos();
}

function renderCalTodos() {
  const now = new Date;
  const {placedIds: placedIds, routineAreaIds: routineAreaIds} = engageDayRows(now, wallDay(), now, true, isoMin);
  const {pool: pool, currentId: currentId} = engageTodoList(nowMinute(), placedIds, routineAreaIds);
  const handle = document.querySelector("#cal-groups .cg-handle-text");
  if (handle) {
    const n = (state.groups || []).filter(g => !g.placed).length;
    handle.textContent = `Groupings${n ? ` · ${n}` : ""}${pool.length ? ` / To-dos · ${pool.length}` : ""}`;
  }
  const host = document.getElementById("cg-todo-rows");
  if (!host) return;
  host.innerHTML = pool.map(i => todoRowHtml(i, i.id === currentId)).join("") + engageView.adding.map(content => `<div class="eg-row eg-pool-item eg-adding">\n        <span class="eg-check eg-check-ghost"></span><span class="eg-text">${escHtml(content)}</span></div>`).join("");
  host.querySelectorAll(".eg-pool-item[data-id]").forEach(row => {
    wireTodoRow(row);
    wireTodoDrag(row);
  });
  egCursorSync();
}

function calGroupsHold(filing) {
  const host = document.getElementById("cal-groups");
  const list = document.getElementById("cg-list");
  const top = list.scrollTop;
  host.style.gridTemplateRows = getComputedStyle(host).gridTemplateRows;
  if (filing) host.classList.add("cg-filing");
  return () => {
    host.style.gridTemplateRows = "";
    host.classList.remove("cg-filing");
    list.scrollTop = top;
  };
}

const CG_EDGE_PX = 28;

function dropAim(sel) {
  let on = null, at = null, timer = null;
  const mark = el => {
    if (on === el) return;
    if (on) on.classList.remove("cg-drop");
    on = el;
    if (on) on.classList.add("cg-drop");
  };
  const look = () => {
    const hit = document.elementFromPoint(at.clientX, at.clientY);
    const to = hit && hit.closest(sel);
    mark(to && to.id === "cg-rest" ? document.getElementById("cg-todos") : to || null);
  };
  const edge = () => {
    const list = document.getElementById("cg-list");
    const r = list && list.getBoundingClientRect();
    if (!r || at.clientX < r.left || at.clientX > r.right || at.clientY < r.top || at.clientY > r.bottom) return;
    const by = at.clientY > r.bottom - CG_EDGE_PX ? 6 : at.clientY < r.top + CG_EDGE_PX ? -6 : 0;
    if (!by) return;
    list.scrollTop += by;
    look();
  };
  return {
    move(ev) {
      at = ev;
      look();
      if (!timer) timer = setInterval(edge, 16);
    },
    done(ev) {
      clearInterval(timer);
      const to = on;
      mark(null);
      return ev.type === "pointercancel" ? null : to;
    }
  };
}

function wireTodoDrag(row) {
  onPointerDrag(row, {
    keepClick: true,
    holdMenu: true,
    start(e) {
      if (e.pointerType === "mouse" && e.button !== 0) return null;
      if (e.target.closest(".eg-check, input")) return null;
      const id = parseInt(row.dataset.id);
      const item = engageView.pool.find(i => i.id === id);
      if (!item) return null;
      const aim = dropAim("#cg-list .cg-group, #cal-week .wk-block[data-date]:not(.tl-block-cont):not(.tl-block-cancelled)");
      let release = null;
      row.classList.add("eg-dragging");
      return {
        carry: [ row ],
        move: (y, ev) => {
          release = release || calGroupsHold(true);
          aim.move(ev);
        },
        end: async (y, ev) => {
          const to = aim.done(ev);
          row.classList.remove("eg-dragging");
          if (release) release();
          if (!to) return;
          if (to.dataset.group) await undoableTodoGroup(item, parseInt(to.dataset.group)); else await undoableTodoPlace(item, to.dataset.date, parseInt(to.dataset.occMin), to.dataset.name);
        }
      };
    }
  });
}

function wireGroupTaskDrag(row, g) {
  onPointerDrag(row, {
    keepClick: true,
    holdMenu: true,
    start(e) {
      if (e.pointerType === "mouse" && e.button !== 0) return null;
      const task = g.tasks.find(t => t.id === parseInt(row.dataset.id));
      if (!task || e.target.closest("button")) return null;
      const aim = dropAim(`#cg-todos, #cg-rest, #cg-list .cg-group:not([data-group="${g.id}"])`);
      let release = null;
      row.classList.add("eg-dragging");
      return {
        carry: [ row ],
        move: (y, ev) => {
          release = release || calGroupsHold(false);
          aim.move(ev);
        },
        end: async (y, ev) => {
          const to = aim.done(ev);
          row.classList.remove("eg-dragging");
          if (release) release();
          if (to) await undoableGroupUntask(g, task, to.dataset.group ? parseInt(to.dataset.group) : null);
        }
      };
    }
  });
}

function undoableGroupUntask(g, task, into) {
  const pos = g.tasks.findIndex(t => t.id === task.id);
  const other = into && (state.groups || []).find(x => x.id === into);
  return groupWrite(other ? `moved "${task.text}" to ${other.label}` : `took "${task.text}" out of ${g.label}`, async () => {
    if (into) {
      const res = await apiSend(`/api/groups/${into}/tasks`, "POST", {
        item_id: task.id
      });
      if (!res.ok) return res;
    }
    return apiSend(`/api/groups/${g.id}/tasks/${task.id}`, "DELETE");
  }, async () => {
    await apiSend(`/api/groups/${g.id}/tasks`, "POST", {
      item_id: task.id,
      position: pos
    });
    if (into) await apiSend(`/api/groups/${into}/tasks/${task.id}`, "DELETE");
  });
}

function undoableTodoGroup(item, gid) {
  const g = (state.groups || []).find(x => x.id === gid);
  return groupWrite(`put "${item.content}" in ${g ? g.label : "a grouping"}`, () => apiSend(`/api/groups/${gid}/tasks`, "POST", {
    item_id: item.id
  }), () => apiSend(`/api/groups/${gid}/tasks/${item.id}`, "DELETE"));
}

async function undoableTodoPlace(item, date, minute, name) {
  const ahead = date > wallDay();
  const was = ahead ? null : engageView.placements.find(p => p.item_id === item.id);
  const res = await apiSend("/api/engage/placements", "POST", {
    date: date,
    item_id: item.id,
    minute: minute
  });
  if (!res.ok) {
    toast("Could not put it there");
    return;
  }
  if (ahead) await patchInboxItem(item.id, {
    defer_until: date
  });
  pushUndo(`put "${item.content}" on ${name}`, async () => {
    if (was) await apiSend("/api/engage/placements", "POST", {
      date: date,
      item_id: item.id,
      minute: was.minute,
      anchor: was.anchor
    }); else await apiSend(`/api/engage/placements/${item.id}?date=${date}`, "DELETE");
    if (ahead) await patchInboxItem(item.id, {
      defer_until: item.defer_until || null
    });
    await refreshAfterUndo();
  });
  await refreshAfterPlanWrite();
}

async function groupWrite(label, run, back) {
  const res = await run();
  if (res && res.ok === false) {
    toast((await res.json().catch(() => ({}))).error || "Could not change that grouping");
    return null;
  }
  pushUndo(label, async () => {
    await back(res);
    await refreshAfterUndo();
    await refreshGroups();
  });
  await Promise.all([ refreshGroups(), refreshEngage() ]);
  return res;
}

function undoableGroupPatch(g, fields, label) {
  const prev = {};
  Object.keys(fields).forEach(k => {
    prev[k] = g[k];
  });
  return groupWrite(label, () => apiSend(`/api/groups/${g.id}`, "PATCH", fields), () => apiSend(`/api/groups/${g.id}`, "PATCH", prev));
}

async function undoableGroupsPlace(puts) {
  const made = [];
  const back = async () => {
    for (const p of made.splice(0).reverse()) {
      await apiSend("/api/plan-blocks/float", "POST", {
        date: p.date,
        start: p.start_min,
        label: p.label,
        id: p.id
      });
    }
  };
  const res = await groupWrite(puts.length === 1 ? "placed a grouping" : `placed ${puts.length} groupings`, async () => {
    let last = null;
    for (const p of puts) {
      last = await apiSendData(`/api/groups/${p.id}/place`, "POST", {
        date: p.date,
        start_min: p.minute
      });
      if (!last.ok) {
        await back();
        return {
          ok: false,
          json: async () => last.data
        };
      }
      made.push({
        ...last.data,
        id: p.id
      });
    }
    return last;
  }, back);
  if (res) await refreshAfterPlanWrite(); else await refreshGroups();
}

function undoableGroupPlace(id, date, minute) {
  return undoableGroupsPlace([ {
    id: id,
    date: date,
    minute: minute
  } ]);
}

async function undoablePlanFloat(date, line) {
  const res = await groupWrite("moved a plan block to groupings", () => apiSend("/api/plan-blocks/float", "POST", {
    date: date,
    line: line
  }), async r => {
    const g = await r.clone().json();
    return apiSend(`/api/groups/${g.id}/place`, "POST", {
      date: g.from_date,
      start_min: g.from_start
    });
  });
  if (res) await refreshAfterPlanWrite();
}

function wkGhost(col, at, len, color, name) {
  const base = at.date === col.dataset.date ? 0 : DAY_MIN;
  const top = Math.round((at.minute + base - calWeek.range.start) / 60 * wkHourPx);
  const height = Math.round(len / 60 * wkHourPx);
  const ghost = document.createElement("div");
  ghost.className = `cg-ghost${at.snapped ? " cg-ghost-snap" : ""}`;
  ghost.style.cssText = `top:${top}px;height:${height}px;--cg-color:${color}`;
  const hours = document.createElement("span"), what = document.createElement("b");
  hours.textContent = `${hhmmToAmPm(clockHHMM(at.minute))}–${hhmmToAmPm(clockHHMM((at.minute + len) % DAY_MIN))}`;
  what.textContent = name || "";
  const tall = height >= (wkBig() ? 36 : 28);
  if (tall) ghost.classList.add("cg-ghost-tall");
  ghost.append(...tall ? [ what, hours ] : [ hours, " ", what ]);
  col.appendChild(ghost);
}

function wkGhostClear() {
  document.querySelectorAll(".cg-ghost").forEach(x => x.remove());
  document.querySelectorAll(".wk-nest-target").forEach(x => x.classList.remove("wk-nest-target"));
}

function wirePlanFloatDrag(col, d) {
  col.querySelectorAll(".tl-block-plan[data-plan-line]").forEach(el => {
    onPointerDrag(el, {
      keepClick: true,
      holdMenu: true,
      start(e) {
        if (e.pointerType === "mouse" && e.button !== 0) return null;
        if (e.target.closest(".tl-block-plan[data-plan-line]") !== el) return null;
        if (calSel.has(el.dataset.sel)) return null;
        const date = el.dataset.obj.slice("plan:".length);
        const len = parseInt(el.dataset.endMin) - parseInt(el.dataset.startMin);
        const grab = (e.clientY - el.getBoundingClientRect().top) / wkHourPx * 60;
        let moved = false, nest = null;
        return {
          carry: [ el ],
          move: (y, ev) => {
            moved = true;
            el.classList.add("cg-floating");
            wkGhostClear();
            nest = null;
            if (calGroupsOver(ev) || !ev) return false;
            const hit = document.elementFromPoint(ev.clientX, ev.clientY);
            const on = hit && hit.closest("#cal-week .tl-block-plan[data-plan-line]");
            const wcol = on && on.closest(".wk-col[data-date]");
            if (!on || on === el || !el.dataset.cat || on.dataset.cat !== el.dataset.cat || on.dataset.obj !== el.dataset.obj || !wcol) return false;
            const at = wkColAt(wcol, ev.clientY, grab, len);
            if (at.date !== date) return false;
            nest = at;
            on.classList.add("wk-nest-target");
            wkGhost(wcol, at, len, getComputedStyle(el).getPropertyValue("--block-color"), el.dataset.name);
            return true;
          },
          end: async (y, ev) => {
            el.classList.remove("cg-floating");
            wkGhostClear();
            if (moved && calGroupsOver(ev, true)) await undoablePlanFloat(d, parseInt(el.dataset.planLine)); else if (nest) await undoablePlanNest(date, parseInt(el.dataset.planLine), nest.minute);
          }
        };
      }
    });
  });
}

async function undoablePlanNest(date, line, start) {
  const res = await apiSend("/api/plan-blocks/nest", "POST", {
    date: date,
    line: line,
    start: start
  }).catch(() => null);
  const out = res && await res.json().catch(() => ({}));
  if (!res || !res.ok) {
    toast(out && out.error || "Could not nest that block");
    return;
  }
  pushUndo("nested a plan block", async () => {
    await apiSend(`/api/day-plan/${date}`, "PUT", {
      body: out.before,
      base: out.after
    });
    await refreshAfterPlanWrite(true);
  });
  await refreshAfterPlanWrite();
}

const calSel = new Map;

const CAL_SEL_BLOCKS = ".wk-block[data-sel]:not(.tl-block-cont):not(.tl-block-cancelled)";

const CG_CONTROLS = "#cal-groups :is(input, button, .add-zone, .cg-resize)";

function cgEl(id) {
  return document.querySelector(`#cg-list .cg-group[data-group="${id}"]`);
}

function calSelOf(el) {
  const grouping = el && el.closest(CG_LIT);
  if (grouping) return grouping;
  const b = el && el.closest(`#cal-week ${CAL_SEL_BLOCKS}`);
  if (!b || parseInt(b.dataset.startMin) < 0) return null;
  return b.dataset.obj.startsWith("plan:") && b.dataset.obj !== `plan:${b.dataset.date}` ? null : b;
}

function calSelMark(el) {
  return el.dataset.group ? "grouping" : `${el.dataset.occMin}|${el.dataset.name}|${el.dataset.what}`;
}

function calSelToggle(el) {
  const grouping = !!el.dataset.group;
  if ([ ...calSel.keys() ].some(k => k.startsWith("g:") !== grouping)) calSel.clear();
  if (!calSel.delete(el.dataset.sel)) calSel.set(el.dataset.sel, calSelMark(el));
  paintCalSel();
}

function clearCalSel() {
  if (!calSel.size) return false;
  calSel.clear();
  paintCalSel();
  return true;
}

function calSelEls() {
  return [ ...document.querySelectorAll(`#cal-week ${CAL_SEL_BLOCKS}, ${CG_LIT}`) ].filter(el => calSel.has(el.dataset.sel));
}

function paintCalSel() {
  document.querySelectorAll("#cal-overlay .wk-ring-sel").forEach(r => r.remove());
  document.querySelectorAll("#cal-overlay .wk-selected").forEach(el => el.classList.remove("wk-selected"));
  const live = calSelEls().filter(el => calSel.get(el.dataset.sel) === calSelMark(el));
  const keys = new Set(live.map(el => el.dataset.sel));
  [ ...calSel.keys() ].forEach(k => {
    if (!keys.has(k)) calSel.delete(k);
  });
  live.forEach(el => {
    el.classList.add("wk-selected");
    calRingHtml(el, "wk-ring-sel");
  });
}

function calSelClick(e) {
  if (calSwap.src || justPointerDragged() || justLongPressed()) return;
  if (!e.target.closest("#cal-week .wk-scroll, #cg-list") || e.target.closest(`.wk-gate, ${CG_CONTROLS}`)) return;
  const el = calSelOf(e.target);
  if (el && (e.ctrlKey || e.metaKey || calSel.size && pickByFinger)) {
    e.preventDefault();
    e.stopPropagation();
    hideBlockHover();
    calSelToggle(el);
  } else if (!e.ctrlKey && !e.metaKey) clearCalSel();
}

function calSelVerb(b) {
  return b ? [ {
    label: calSel.has(b.dataset.sel) ? "Take out of the selection" : "Select to move",
    run: () => calSelToggle(b)
  } ] : [];
}

registerObjectVerbs("cal-select", (kind, id, el) => calSelVerb(calSelOf(el)));

function calSelItems(els = calSelEls()) {
  const out = new Map;
  els.forEach(el => {
    const date = el.dataset.date, [kind, id] = el.dataset.obj.split(":");
    const color = el.style.getPropertyValue("--block-color"), name = el.dataset.name;
    if (kind === "plan") {
      out.set(el.dataset.sel, {
        kind: kind,
        date: date,
        line: parseInt(el.dataset.planLine),
        color: color,
        name: name,
        start: parseInt(el.dataset.startMin),
        end: parseInt(el.dataset.endMin)
      });
      return;
    }
    const segs = ((calWeek.days[date] || {}).segments || []).filter(s => !s.cancelled && s.start >= 0 && String(kind === "dayblock" ? s.day_block_id : !s.day_block_id && s.block_id) === id);
    if (!segs.length) return;
    out.set(`${kind}:${id}:${date}`, {
      kind: kind,
      id: parseInt(id),
      date: date,
      color: color,
      name: name,
      seg: segs[0],
      start: Math.min(...segs.map(s => s.start)),
      end: Math.max(...segs.map(s => s.end))
    });
  });
  return [ ...out.values() ];
}

const calMove = {
  name: "",
  len: 0,
  run: null
};

function startCalMove(name, len, run) {
  Object.assign(calMove, {
    name: name,
    len: len,
    run: run
  });
  clearCalSel();
  paintWaitLine();
}

function endCalMove() {
  if (!calMove.run) return false;
  calMove.run = null;
  paintWaitLine();
  return true;
}

function calMoveVerb(name, len, run) {
  return SHEET_AT_BOTTOM.matches ? [ {
    label: "Move…",
    run: () => startCalMove(name, len, run)
  } ] : [];
}

registerObjectVerbs("cal-move", (kind, id, el) => {
  const b = calSelOf(el);
  const item = b && calSelItems([ b ])[0];
  return !item ? [] : calMoveVerb(item.name, item.end - item.start, at => {
    const now = item.kind === "plan" && wkPlanOwner(item.date, item.line);
    if (now && (now.start !== item.start || now.end !== item.end)) {
      toast("The plan changed since. Choose Move again.");
      return null;
    }
    return undoableBlocksMove([ item ], daysBetween(item.date, at.date), at.minute - item.start);
  });
});

function daysBetween(a, b) {
  return Math.round((new Date(b + "T12:00:00") - new Date(a + "T12:00:00")) / 864e5);
}

document.addEventListener("click", e => {
  if (!calMove.run || justPointerDragged() || justLongPressed()) return;
  const col = e.target.closest && e.target.closest("#cal-week .wk-col[data-date]");
  if (!col) return;
  e.preventDefault();
  e.stopPropagation();
  const run = calMove.run, at = wkColAt(col, e.clientY, 0, calMove.len);
  endCalMove();
  run(at);
}, true);

escRung(23.6, endCalMove);

function wireSelDrag(col) {
  col.querySelectorAll(CAL_SEL_BLOCKS).forEach(el => {
    onPointerDrag(el, {
      keepClick: true,
      holdMenu: true,
      start(e) {
        if (e.pointerType === "mouse" && e.button !== 0) return null;
        if (!calSel.has(el.dataset.sel)) return null;
        const items = calSelItems(), els = calSelEls();
        const cols = [ ...document.querySelectorAll("#cal-week .wk-col[data-date]") ];
        const at0 = cols.indexOf(col), rg = calWeek.range;
        const start = parseInt(el.dataset.startMin), len = parseInt(el.dataset.endMin) - start;
        const grab = (e.clientY - el.getBoundingClientRect().top) / wkHourPx * 60;
        const dayOf = items.map(i => cols.findIndex(c => c.dataset.date === i.date));
        const inside = (v, lo, hi) => Math.max(Math.min(0, lo), Math.min(Math.max(0, hi), v));
        let days = 0, minutes = 0;
        return {
          move: (y, ev) => {
            const over = cols.findIndex(c => {
              const r = c.getBoundingClientRect();
              return ev.clientX >= r.left && ev.clientX < r.right;
            });
            const to = cols[over < 0 ? at0 + days : over];
            const at = wkColAt(to, ev.clientY, grab, len);
            days = inside(cols.indexOf(to) - at0, -Math.min(...dayOf), cols.length - 1 - Math.max(...dayOf));
            minutes = inside(at.minute + (at.date === to.dataset.date ? 0 : DAY_MIN) - start, rg.start - Math.min(...items.map(i => i.start)), rg.end - Math.max(...items.map(i => i.end)));
            els.forEach(x => x.classList.add("cg-floating"));
            wkGhostClear();
            items.forEach((i, n) => {
              const c = cols[dayOf[n] + days];
              wkGhost(c, {
                date: c.dataset.date,
                minute: i.start + minutes,
                snapped: at.snapped
              }, i.end - i.start, i.color, i.name);
            });
          },
          end: async (y, ev) => {
            els.forEach(x => x.classList.remove("cg-floating"));
            wkGhostClear();
            if (ev.type !== "pointercancel" && (days || minutes)) await undoableBlocksMove(items, days, minutes);
          }
        };
      }
    });
  });
}

async function undoableBlocksMove(items, days, minutes) {
  const back = [];
  const undo = async () => {
    for (const f of back.splice(0).reverse()) await f();
  };
  const must = async (path, method, body) => {
    const r = await apiSendData(path, method, body);
    if (!r.ok) throw new Error(r.data.error || "Could not move those blocks — nothing changed");
    return r.data;
  };
  const on = i => ({
    date: localDatePlusDays(i.date, days),
    start_min: i.start + minutes,
    end_min: i.end + minutes
  });
  try {
    const plan = items.filter(i => i.kind === "plan");
    if (plan.length) {
      const made = await must("/api/plan-blocks/move", "POST", {
        blocks: plan.map(i => ({
          date: i.date,
          line: i.line
        })),
        days: days,
        minutes: minutes
      });
      back.push(() => restorePlanDays(made.days));
    }
    for (const i of items.filter(x => x.kind === "dayblock")) {
      const prev = await must(`/api/day-blocks/${i.id}`, "GET");
      const was = {
        date: prev.date,
        start_min: prev.start_min,
        end_min: prev.end_min
      };
      await must(`/api/day-blocks/${i.id}`, "PATCH", {
        date: localDatePlusDays(prev.date, days),
        start_min: prev.start_min + minutes,
        end_min: prev.end_min + minutes
      });
      back.push(() => apiSend(`/api/day-blocks/${i.id}`, "PATCH", was));
    }
    for (const i of items.filter(x => x.kind === "block")) {
      const prev = ((calWeek.days[i.date] || {}).overrides || []).find(o => o.block_id === i.id && o.date === i.date) || null;
      const to = on(i), stays = !days && to.start_min < DAY_MIN;
      const ov = await must("/api/overrides", "POST", {
        block_id: i.id,
        date: i.date,
        cancelled: !stays,
        ...stays ? {
          start_time: clockHHMM(to.start_min),
          end_time: clockHHMM(to.end_min)
        } : {}
      });
      back.push(() => restoreBlockOverride(i.id, i.date, prev, ov.id));
      if (stays) continue;
      const s = i.seg;
      const made = await must("/api/day-blocks", "POST", {
        date: i.date,
        start_min: i.start,
        end_min: i.end,
        label: s.label,
        color: s.color,
        area_id: s.area_id || null,
        domain_id: s.domain_id || null,
        location_id: s.location_id || null,
        description: s.description || ""
      });
      back.push(() => apiSend(`/api/day-blocks/${made.id}`, "DELETE"));
      await must(`/api/day-blocks/${made.id}`, "PATCH", to);
      back.push(() => apiSend(`/api/day-blocks/${made.id}`, "PATCH", {
        date: i.date,
        start_min: i.start,
        end_min: i.end
      }));
    }
  } catch (err) {
    await undo();
    toast(err.message);
    await refreshAfterPlanWrite();
    return;
  }
  pushUndo(items.length === 1 ? `moved "${items[0].name}"` : `moved ${items.length} blocks`, async () => {
    await undo();
    await refreshAfterPlanWrite(true);
  });
  calSel.clear();
  await refreshAfterPlanWrite();
}

async function undoableGroupFloat(id) {
  const g = (state.groups || []).find(x => x.id === id);
  const at = g && g.placed;
  await groupWrite("took a grouping off the calendar", () => apiSend(`/api/groups/${id}/float`, "POST"), () => at && apiSend(`/api/groups/${id}/place`, "POST", {
    date: at.date,
    start_min: at.start_min
  }));
  if (calWeek.on) await refreshCalWeek();
}

function calGroupsOver(ev, done) {
  const host = document.getElementById("cal-groups");
  if (!host || !ev) return false;
  const r = host.getBoundingClientRect();
  const over = calGroupsOn() && ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom;
  host.classList.toggle("cg-over", over && !done);
  return over;
}

async function groupAddTask(g, content) {
  const res = await apiSend("/api/inbox", "POST", {
    content: content,
    status: "active"
  }).catch(() => null);
  if (!res || !res.ok) {
    toast("Could not add that");
    return null;
  }
  const item = await res.json();
  await apiSend(`/api/inbox/${item.id}`, "PATCH", {
    status: "active"
  });
  return groupWrite(`added "${content}"`, () => apiSend(`/api/groups/${g.id}/tasks`, "POST", {
    item_id: item.id
  }), () => apiSend(`/api/inbox/${item.id}`, "DELETE"));
}

function groupDelete(g) {
  return groupWrite(`deleted "${g.label}"`, () => apiSend(`/api/groups/${g.id}`, "DELETE"), () => apiSend("/api/groups", "POST", {
    id: g.id,
    label: g.label,
    dur_min: g.dur_min,
    tasks: g.tasks.map(t => t.id),
    gate: g.gate || 0
  }));
}

function wkOpenGroupCard(id, px, py) {
  const g = (state.groups || []).find(x => x.id === id);
  if (!calWeek.on || !g) return false;
  hideBlockHover();
  if (eventPop.key != null) closeEventPop();
  closeObjectMenu();
  const W = Math.min(280, window.innerWidth - 16);
  const panel = document.getElementById("cal-groups").getBoundingClientRect();
  const x = panel.left - W - 6 >= 8 ? panel.left - W - 6 : px;
  calWeek.pop = "tasks";
  calWeek.taskPop = {
    key: `g:${id}`,
    isGroup: true,
    groupId: id,
    isBlock: false,
    name: g.label,
    span: groupMinutes(g.dur_min),
    x: x,
    y: Math.max(56, py - 24),
    w: W,
    draft: "",
    focus: false,
    cursor: null
  };
  renderCalWeek();
  return true;
}

function cgRename(el) {
  const name = el && el.querySelector(".cg-name");
  if (!name) return;
  hideBlockHover();
  name.focus();
  name.select();
}

function wireCalGroups(host) {
  const byId = id => (state.groups || []).find(g => g.id === id);
  host.querySelector('[data-cg="hide"]').addEventListener("click", toggleCalGroups);
  host.querySelector('[data-cg="new"]').addEventListener("click", () => groupWrite("added a grouping", () => apiSend("/api/groups", "POST", {
    label: "New grouping",
    dur_min: 60
  }), async res => {
    const made = await res.clone().json();
    return apiSend(`/api/groups/${made.id}`, "DELETE");
  }));
  host.querySelectorAll(".cg-group").forEach(el => {
    const g = byId(parseInt(el.dataset.group));
    if (!g) return;
    const name = el.querySelector(".cg-name");
    name.addEventListener("change", () => {
      const v = name.value.trim();
      if (!v && !g.category) {
        name.value = g.title;
        return;
      }
      undoableGroupPatch(g, {
        title: v
      }, "renamed a grouping");
    });
    name.addEventListener("keydown", e => {
      if (e.key === "Enter") name.blur();
    });
    el.addEventListener("dblclick", e => {
      const hit = document.elementFromPoint(e.clientX, e.clientY);
      if (hit && hit.closest(".cg-row") && !hit.closest("button, input")) cgRename(el);
    });
    el.querySelector('[data-cg="less"]').addEventListener("click", () => {
      if (g.dur_min > 15) undoableGroupPatch(g, {
        dur_min: g.dur_min - 15
      }, "shortened a grouping");
    });
    el.querySelector('[data-cg="more"]').addEventListener("click", () => {
      if (g.dur_min < 16 * 60) undoableGroupPatch(g, {
        dur_min: g.dur_min + 15
      }, "lengthened a grouping");
    });
    el.querySelector('[data-cg="delete"]').addEventListener("click", () => groupDelete(g));
    el.querySelectorAll('[data-cg="untask"]').forEach(b => b.addEventListener("click", () => {
      const task = g.tasks.find(t => t.id === parseInt(b.dataset.item));
      if (task) undoableGroupUntask(g, task, null);
    }));
    el.querySelectorAll(".cg-task").forEach(row => wireGroupTaskDrag(row, g));
    wireAddZone(el.querySelector(".add-zone"), content => groupAddTask(g, content));
    el.addEventListener("contextmenu", e => {
      if (e.target.closest("input, .add-zone")) return;
      e.preventDefault();
      e.stopPropagation();
      wkOpenGroupCard(g.id, e.clientX, e.clientY);
    });
    onPointerDrag(el.querySelector(".cg-resize"), {
      start(e) {
        if (e.pointerType === "mouse" && e.button !== 0) return null;
        e.stopPropagation();
        const y0 = e.clientY, dur = el.querySelector(".cg-dur");
        let len = g.dur_min;
        return {
          move: y => {
            len = Math.max(15, Math.min(16 * 60, g.dur_min + Math.round((y - y0) / wkHourPx * 4) * 15));
            el.style.minHeight = `${Math.max(16, Math.round(len / 60 * wkHourPx) - 1)}px`;
            dur.textContent = groupMinutes(len);
          },
          end: () => {
            if (len !== g.dur_min) undoableGroupPatch(g, {
              dur_min: len
            }, len < g.dur_min ? "shortened a grouping" : "lengthened a grouping");
          }
        };
      }
    });
    onPointerDrag(el, {
      keepClick: true,
      holdMenu: true,
      start(e) {
        if (e.pointerType === "mouse" && e.button !== 0) return null;
        if (e.target.closest("input, button, .add-zone, .cg-resize, .cg-task")) return null;
        const els = calSel.has(el.dataset.sel) ? calSelEls() : [ el ];
        const all = els.map(x => byId(parseInt(x.dataset.group)));
        const mins = list => list.reduce((n, x) => n + x.dur_min, 0);
        const total = mins(all);
        const grab = mins(all.slice(0, els.indexOf(el))) + Math.min(g.dur_min, (e.clientY - el.getBoundingClientRect().top) / wkHourPx * 60);
        let puts = [];
        els.forEach(x => x.classList.add("cg-dragging"));
        return {
          carry: els,
          move: (y, ev) => {
            calGroupsOver(ev);
            const hit = ev && document.elementFromPoint(ev.clientX, ev.clientY);
            const col = hit && hit.closest("#cal-week .wk-col[data-date]");
            wkGhostClear();
            puts = [];
            if (!col) return false;
            const at = wkColAt(col, ev.clientY, grab, total);
            let from = at.minute + (at.date === col.dataset.date ? 0 : DAY_MIN);
            if (all.length > 1) from = Math.max(calWeek.range.start, Math.min(from, calWeek.range.end - total));
            all.forEach(x => {
              const late = from >= DAY_MIN;
              const put = {
                id: x.id,
                date: late ? localDatePlusDays(col.dataset.date, 1) : col.dataset.date,
                minute: late ? from - DAY_MIN : from
              };
              puts.push(put);
              wkGhost(col, {
                ...put,
                snapped: at.snapped
              }, x.dur_min, x.color, x.label);
              from += x.dur_min;
            });
            return true;
          },
          end: async (y, ev) => {
            wkGhostClear();
            els.forEach(x => x.classList.remove("cg-dragging"));
            calGroupsOver(ev, true);
            if (!puts.length || ev.type === "pointercancel") return;
            if (els.length > 1) clearCalSel();
            await undoableGroupsPlace(puts);
          }
        };
      }
    });
  });
}
