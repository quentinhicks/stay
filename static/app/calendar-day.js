registerObjectVerbs("timeline-block", (kind, id, el) => {
  if (kind !== "block" || !el.closest("#tl-qr-layer, #tl-body")) return [];
  const dateStr = viewDay();
  const blockEl = el.closest(".tl-block") || el;
  return [ ...purposeItem(blockEl), {
    label: "Cancel for today",
    danger: true,
    run: () => toggleBlockCancelOn(parseInt(id), dateStr, state.overrides, async () => {
      await fetchOverridesForDate(state.currentDate);
      renderTimeline();
    })
  } ];
});

function dayDragGeo() {
  const body = document.getElementById("tl-body");
  return {
    start: state.view.start,
    end: state.view.end,
    px: () => body.getBoundingClientRect().height,
    place: (el, s, e) => {
      el.style.top = `${Math.max(0, minutesToViewPercent(s))}%`;
      el.style.height = `${Math.min(100, minutesToViewPercent(e)) - Math.max(0, minutesToViewPercent(s))}%`;
    },
    overrides: () => state.overrides,
    dropped: async (blockId, dateStr, data) => {
      const idx = state.overrides.findIndex(o => o.block_id === blockId && o.date === dateStr);
      if (idx !== -1) state.overrides[idx] = data; else state.overrides.push(data);
      await fetchOverridesForDate(state.currentDate);
    },
    repaint: () => renderTimeline()
  };
}

function initBlockBarDrag(layer, dateStr, geo) {
  const g = geo || dayDragGeo();
  layer.querySelectorAll(".tl-block:not(.tl-block-cont):not(.tl-block-cancelled):not(.tl-block-plan) .tl-block-bar").forEach(bar => {
    const blockEl = bar.parentElement;
    const blockId = parseInt(blockEl.dataset.blockId);
    const dayBlockId = parseInt(blockEl.dataset.dayBlockId);
    const origStart = parseInt(blockEl.dataset.startMin);
    const origEnd = parseInt(blockEl.dataset.endMin);
    bar.addEventListener("mousemove", e => {
      const r = bar.getBoundingClientRect();
      const edge = e.clientY - r.top < 10 || r.bottom - e.clientY < 10;
      bar.style.cursor = edge ? "ns-resize" : "grab";
    });
    bar.addEventListener("click", e => e.stopPropagation());
    onPointerDrag(bar, {
      holdMenu: true,
      start(e) {
        if (e.pointerType === "mouse" && e.button !== 0) return null;
        if (calSel.has(blockEl.dataset.sel)) return null;
        e.stopPropagation();
        const span = g.end - g.start;
        if (origEnd - origStart >= span) return null;
        const r = bar.getBoundingClientRect();
        const touch = e.pointerType !== "mouse";
        const mode = touch ? r.height < 36 ? "move" : e.clientY - r.top < r.height / 3 ? "start" : r.bottom - e.clientY < r.height / 3 ? "end" : "move" : e.clientY - r.top < 10 ? "start" : r.bottom - e.clientY < 10 ? "end" : "move";
        const startY = e.clientY;
        const bodyPx = g.px();
        let moved = false;
        let curS = origStart, curE = origEnd;
        const slop = touch ? 0 : 5;
        const groupId = dayBlockId ? groupOfDayBlock(dayBlockId) : null;
        function onMove(clientY, ev) {
          if (!moved && Math.abs(clientY - startY) < slop) return;
          moved = true;
          if (groupId) calGroupsOver(ev);
          const deltaMin = Math.round((clientY - startY) / bodyPx * span / 5) * 5;
          if (mode === "move") {
            const len = origEnd - origStart;
            curS = Math.min(Math.max(g.start, origStart + deltaMin), g.end - len);
            curE = curS + len;
          } else if (mode === "start") {
            curS = Math.min(Math.max(g.start, origStart + deltaMin), origEnd - 15);
          } else {
            curE = Math.max(Math.min(g.end, origEnd + deltaMin), origStart + 15);
          }
          g.place(blockEl, curS, curE);
        }
        async function onUp(clientY, ev) {
          document.body.style.cursor = "";
          if (groupId && moved && calGroupsOver(ev, true)) {
            await undoableGroupFloat(groupId);
            return;
          }
          if (!moved) return;
          if (curS === origStart && curE === origEnd) {
            g.repaint();
            return;
          }
          if (dayBlockId) {
            await undoableDayBlockMove(dayBlockId, curS, curE);
            g.repaint();
            return;
          }
          const prevOv = g.overrides().find(o => o.block_id === blockId && o.date === dateStr) || null;
          const res = await apiSend("/api/overrides", "POST", {
            block_id: blockId,
            date: dateStr,
            cancelled: false,
            start_time: clockHHMM(curS),
            end_time: clockHHMM(curE)
          });
          if (res.ok) {
            const data = await res.json();
            undoableBlockOverride(blockId, dateStr, prevOv, data.id, `moved "${blockEl.querySelector(".tl-block-label")?.textContent || "block"}"`);
            await g.dropped(blockId, dateStr, data);
          }
          g.repaint();
        }
        document.body.style.cursor = mode === "move" ? "grabbing" : "ns-resize";
        return {
          move: onMove,
          end: onUp
        };
      }
    });
  });
}

function initEventDrag(layer, dateOf, geo) {
  const g = geo || dayDragGeo();
  const surfaces = [];
  layer.querySelectorAll(".tl-gcal-event").forEach(box => {
    surfaces.push([ box.querySelector(".tl-ev-bar"), box, "both" ]);
    surfaces.push([ box, box, "mouse" ]);
  });
  surfaces.forEach(([bar, el, inputs]) => {
    if (!bar) return;
    const origStart = parseInt(el.dataset.startMin);
    const origEnd = parseInt(el.dataset.endMin);
    const dateStr = dateOf || viewDay();
    bar.addEventListener("mousemove", e => {
      const r = bar.getBoundingClientRect();
      const edge = e.clientY - r.top < 10 || r.bottom - e.clientY < 10;
      bar.style.cursor = edge ? "ns-resize" : "grab";
    });
    if (inputs === "both") {
      bar.addEventListener("click", e => e.stopPropagation());
    } else {
      bar.addEventListener("click", e => {
        if (el.dataset.lpDragged === "1") {
          e.stopPropagation();
          e.preventDefault();
        }
      }, true);
    }
    onPointerDrag(bar, {
      keepClick: inputs === "mouse",
      holdMenu: inputs === "both",
      start(e) {
        if (e.pointerType === "mouse" && e.button !== 0) return null;
        if (inputs === "mouse" && e.pointerType !== "mouse") return null;
        e.stopPropagation();
        const span = g.end - g.start;
        if (origEnd - origStart >= span) return null;
        const r = bar.getBoundingClientRect();
        const touch = e.pointerType !== "mouse";
        const mode = touch ? r.height < 36 ? "move" : e.clientY - r.top < r.height / 3 ? "start" : r.bottom - e.clientY < r.height / 3 ? "end" : "move" : e.clientY - r.top < 10 ? "start" : r.bottom - e.clientY < 10 ? "end" : "move";
        const startY = e.clientY;
        const bodyPx = g.px();
        let moved = false;
        let curS = origStart, curE = origEnd;
        const slop = touch ? 0 : 5;
        function onMove(clientY) {
          if (!moved && Math.abs(clientY - startY) < slop) return;
          moved = true;
          el.dataset.lpDragged = "1";
          const deltaMin = Math.round((clientY - startY) / bodyPx * span / 5) * 5;
          if (mode === "move") {
            const len = origEnd - origStart;
            curS = Math.min(Math.max(g.start, origStart + deltaMin), g.end - len);
            curE = curS + len;
          } else if (mode === "start") {
            curS = Math.min(Math.max(g.start, origStart + deltaMin), origEnd - 15);
          } else {
            curE = Math.max(Math.min(g.end, origEnd + deltaMin), origStart + 15);
          }
          g.place(el, curS, curE);
        }
        async function onUp() {
          document.body.style.cursor = "";
          if (!moved) return;
          if (curS === origStart && curE === origEnd) {
            g.repaint();
            return;
          }
          await moveEvent(el.dataset.evUid, el.dataset.evStart, el.dataset.evLabel, dateStr, curS, curE);
        }
        document.body.style.cursor = mode === "move" ? "grabbing" : "ns-resize";
        return {
          move: onMove,
          end: onUp
        };
      }
    });
  });
}

function isoAtMinute(dateStr, min) {
  const d = new Date(`${dateStr}T00:00:00`);
  d.setMinutes(d.getMinutes() + min);
  return `${formatDateYMD(d)}T${clockHHMM(min)}:00`;
}

async function moveEvent(uid, start, label, dateStr, curS, curE) {
  const res = await apiSend("/api/gcal/moves", "POST", {
    uid: uid,
    start: start,
    new_start: isoAtMinute(dateStr, curS),
    new_end: isoAtMinute(dateStr, curE)
  });
  if (!res || !res.ok) {
    toast("Could not move it");
    renderTimeline();
    return;
  }
  pushUndo(`moved "${label || "event"}"`, async () => {
    await apiSend("/api/gcal/moves", "DELETE", {
      uid: uid,
      start: start
    }).catch(() => {});
    await refreshGcalEvents();
  });
  await refreshGcalEvents();
}

async function unmoveEvent(uid, start) {
  const res = await apiSend("/api/gcal/moves", "DELETE", {
    uid: uid,
    start: start
  });
  if (!res || !res.ok) {
    toast("Could not put it back");
    return;
  }
  toast("Back where the calendar has it");
  await refreshGcalEvents();
}

let lastGcalRead = Date.now();

async function refreshGcalEvents() {
  lastGcalRead = Date.now();
  state.gcalEvents = await apiGet("/api/gcal", state.gcalEvents);
  renderTimeline();
  renderEngage();
}

async function refreshExternal() {
  fetchFailed = false;
  const todayStr = wallDay();
  const [gcalResult, sheetsResult, outcomesResult] = await Promise.allSettled([ apiSend("/api/gcal/refresh", "POST").then(r => {
    if (!r.ok) throw new Error(r.status);
    return r.json();
  }), apiSend("/api/sheets/refresh", "POST").then(r => {
    if (!r.ok) throw new Error(r.status);
    return r.json();
  }), fetch(`/api/accountability/outcomes?from=${localDatePlusDays(todayStr, -4)}&to=${todayStr}`).then(r => {
    if (!r.ok) throw new Error(r.status);
    return r.json();
  }) ]);
  if (gcalResult.status === "fulfilled") {
    state.gcalEvents = gcalResult.value.events;
    const failed = gcalResult.value.failed || [];
    if (failed.length) {
      toast(`Not refreshed: ${failed.map(f => f.name).join(", ")}${failed.some(f => /429/.test(f.error)) ? " — Google is rate-limiting, try again in a few minutes" : ""}`);
    }
  } else fetchFailed = true;
  if (sheetsResult.status === "rejected") console.warn("sheets refresh:", sheetsResult.reason);
  if (outcomesResult.status === "fulfilled" && Array.isArray(outcomesResult.value)) {
    state.qrOutcomes = {};
    outcomesResult.value.forEach(o => {
      state.qrOutcomes[`${o.node_id}:${o.date}`] = o.outcome;
    });
  }
  if (!fetchFailed) localStorage.setItem("lastExternalRefresh", Date.now().toString());
  state.lastFetched = new Date;
  renderTimeline();
  refreshEngage();
  return !fetchFailed && !(gcalResult.value.failed || []).length;
}

function calStepWeek(dir) {
  state.currentDate = new Date(localDatePlusDays(viewDay(), dir * calViewOf(calWeek.view).days) + "T12:00:00");
  return refreshCalWeek();
}

document.addEventListener("keydown", e => {
  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
  if (!currentRoute().startsWith("calendar") || !noSurfaceOver()) return;
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || typingIn(e.target)) return;
  const prev = e.key === "ArrowLeft";
  if (calWeek.on) {
    e.preventDefault();
    calStepWeek(prev ? -1 : 1);
    return;
  }
  const btn = document.getElementById(prev ? "nav-prev" : "nav-next");
  if (!btn || btn.disabled) return;
  e.preventDefault();
  btn.click();
});

function initTimeline() {
  document.getElementById("tl-nav").addEventListener("click", async e => {
    const b = e.target.closest("button");
    if (!b || b.disabled) return;
    if (b.id === "nav-prev") {
      if (dayOffset(state.currentDate) <= navBounds().min) return;
      state.currentDate = new Date(state.currentDate.getTime() - 864e5);
    } else if (b.id === "nav-next") {
      if (dayOffset(state.currentDate) >= navBounds().max) return;
      state.currentDate = new Date(state.currentDate.getTime() + 864e5);
    } else if (b.id === "nav-today") {
      state.currentDate = new Date;
    } else return;
    state.gateSel = null;
    await fetchOverridesForDate(state.currentDate);
    renderTimeline();
  });
  document.getElementById("refresh-btn").addEventListener("click", refreshCalendar);
  document.getElementById("tl-add-event").addEventListener("click", openEvSheet);
  document.getElementById("tl-body").addEventListener("click", e => {
    if (e.target.closest(".tl-qr-line, .tl-gate-line")) return;
    clearGateSel();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    focusRefresh();
    const SIX_HOURS = 6 * 60 * 60 * 1e3;
    const lastRefresh = parseInt(localStorage.getItem("lastExternalRefresh") || "0");
    if (Date.now() - lastRefresh > SIX_HOURS) refreshExternal();
  });
  window.addEventListener("focus", focusRefresh);
  initCalWeek();
}

async function fetchOverridesForDate(date) {
  const dateStr = formatDateYMD(date);
  const [overrides, segments, gates] = await Promise.all([ apiGet(`/api/overrides?date=${dateStr}`, state.overrides), apiGet(`/api/blocks/day?date=${dateStr}&all=1`, []), apiGet(`/api/gates/day?date=${dateStr}`, null) ]);
  state.overrides = overrides;
  state.viewSegments = {
    date: dateStr,
    segments: segments
  };
  setViewGates(dateStr, gates);
  if (calPin.cat || calPin.key) paintCalPin();
}

function setViewGates(dateStr, payload) {
  if (payload && payload.date === dateStr && Array.isArray(payload.gates)) {
    state.viewGates = {
      date: dateStr,
      gates: payload.gates,
      marks: payload.marks || {}
    };
  } else if (!state.viewGates || state.viewGates.date !== dateStr) {
    state.viewGates = {
      date: dateStr,
      gates: [],
      marks: {}
    };
  }
}

function viewGatesFor(dateStr) {
  return state.viewGates && state.viewGates.date === dateStr ? state.viewGates.gates : [];
}

function viewSegmentsFor(dateStr) {
  return state.viewSegments && state.viewSegments.date === dateStr ? state.viewSegments.segments : [];
}

function drawnSegments(segs) {
  return segs.filter(s => !s.cancelled);
}

function segmentRow(s) {
  const cont = s.start < 0;
  const loc = (state.locations || []).find(l => String(l.id) === String(s.location_id));
  return {
    b: {
      id: s.block_id,
      area_id: s.area_id,
      domain_id: s.domain_id,
      color: s.color,
      location_id: s.location_id,
      location_name: loc ? loc.name : null
    },
    startMin: cont ? 0 : s.start,
    endMin: s.end,
    cancelled: !!s.cancelled,
    label: s.label + (cont ? " (cont.)" : ""),
    name: s.label,
    cat: blockCatKey(s.category || s.label),
    description: s.description || "",
    dayBlockId: s.day_block_id || null,
    planDate: s.plan_date || null,
    category: s.category || "",
    kids: s.kids || [],
    notes: s.notes || [],
    cont: cont
  };
}

let todaySegments = {
  date: null,
  segments: []
};

async function refreshTodaySegments() {
  const date = wallDay();
  todaySegments = {
    date: date,
    segments: await apiGet(`/api/blocks/day?date=${date}`, [])
  };
}

function detectCurrentStandardBlock() {
  const now = new Date;
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const projectsById = Object.fromEntries(state.areas.map(p => [ p.id, p ]));
  const blocksById = Object.fromEntries((state.blocks || []).map(b => [ b.id, b ]));
  for (const seg of todaySegments.segments) {
    if (seg.area_id) {
      const proj = projectsById[seg.area_id];
      if (!proj || proj.type !== "standard") continue;
    } else if (!seg.domain_id) continue;
    if (nowMin >= seg.start && nowMin < seg.end) return blocksById[seg.block_id] || seg;
  }
  return null;
}
