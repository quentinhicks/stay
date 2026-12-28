function wireSpanDrag(bar, el, g, o) {
  const origStart = parseInt(el.dataset.startMin);
  const origEnd = parseInt(el.dataset.endMin);
  const span = g.end - g.start;
  const modeAt = e => {
    const r = bar.getBoundingClientRect();
    const touch = e.pointerType !== "mouse";
    if (touch && r.height < 36) return "move";
    const edge = touch ? r.height / 3 : 10;
    return e.clientY - r.top < edge ? "start" : r.bottom - e.clientY < edge ? "end" : "move";
  };
  bar.addEventListener("mousemove", e => {
    const r = bar.getBoundingClientRect();
    bar.style.cursor = e.clientY - r.top < 10 || r.bottom - e.clientY < 10 ? "ns-resize" : "grab";
  });
  onPointerDrag(bar, {
    ...o.drag,
    start(e) {
      if (e.pointerType === "mouse" && e.button !== 0) return null;
      if (o.block && o.block(e)) return null;
      e.stopPropagation();
      if (origEnd - origStart >= span) return null;
      const mode = modeAt(e), startY = e.clientY, bodyPx = g.px();
      const slop = e.pointerType === "mouse" ? 5 : 0;
      let moved = false, curS = origStart, curE = origEnd;
      document.body.style.cursor = mode === "move" ? "grabbing" : "ns-resize";
      return {
        move(clientY, ev) {
          if (!moved && Math.abs(clientY - startY) < slop) return;
          moved = true;
          if (o.over) o.over(ev);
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
        },
        async end(clientY, ev) {
          document.body.style.cursor = "";
          if (!moved || o.over && o.over(ev, true)) return;
          if (curS === origStart && curE === origEnd) {
            g.repaint();
            return;
          }
          await o.drop(curS, curE);
        }
      };
    }
  });
}

function initBlockBarDrag(layer, dateStr, g) {
  layer.querySelectorAll(".tl-block:not(.tl-block-cont):not(.tl-block-cancelled):not(.tl-block-plan) .tl-block-bar").forEach(bar => {
    const blockEl = bar.parentElement;
    const blockId = parseInt(blockEl.dataset.blockId);
    const dayBlockId = parseInt(blockEl.dataset.dayBlockId);
    let groupId = null;
    bar.addEventListener("click", e => e.stopPropagation());
    wireSpanDrag(bar, blockEl, g, {
      drag: {
        holdMenu: true
      },
      block: () => {
        if (calSel.has(blockEl.dataset.sel)) return true;
        groupId = dayBlockId ? groupOfDayBlock(dayBlockId) : null;
        return false;
      },
      over: (ev, dropped) => {
        if (!groupId || !calGroupsOver(ev, dropped) || !dropped) return false;
        undoableGroupFloat(groupId);
        return true;
      },
      async drop(curS, curE) {
        if (dayBlockId) {
          await undoableDayBlockMove(dayBlockId, curS, curE);
          g.repaint();
          return;
        }
        const prevOv = g.overrides().find(v => v.block_id === blockId && v.date === dateStr) || null;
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
    });
  });
}

function initEventDrag(layer, dateStr, g) {
  layer.querySelectorAll(".tl-gcal-event").forEach(el => {
    const drop = (curS, curE) => moveEvent(el.dataset.evUid, el.dataset.evStart, el.dataset.evLabel, dateStr, curS, curE);
    const over = (ev, dropped) => {
      if (!dropped) el.dataset.lpDragged = "1";
      return false;
    };
    const bar = el.querySelector(".tl-ev-bar");
    if (bar) {
      bar.addEventListener("click", e => e.stopPropagation());
      wireSpanDrag(bar, el, g, {
        drag: {
          holdMenu: true
        },
        over: over,
        drop: drop
      });
    }
    el.addEventListener("click", e => {
      if (el.dataset.lpDragged === "1") {
        e.stopPropagation();
        e.preventDefault();
      }
    }, true);
    wireSpanDrag(el, el, g, {
      drag: {
        keepClick: true,
        holdMenu: false
      },
      over: over,
      drop: drop,
      block: e => e.pointerType !== "mouse"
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
  const [gcalResult, outcomesResult] = await Promise.allSettled([ apiSend("/api/gcal/refresh", "POST").then(r => {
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
  if (outcomesResult.status === "fulfilled" && Array.isArray(outcomesResult.value)) {
    state.qrOutcomes = {};
    outcomesResult.value.forEach(o => {
      state.qrOutcomes[`${o.node_id}:${o.date}`] = o.outcome;
    });
  }
  if (!fetchFailed) localStorage.setItem("lastExternalRefresh", Date.now().toString());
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
  e.preventDefault();
  calStepWeek(e.key === "ArrowLeft" ? -1 : 1);
});

function initTimeline() {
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
  const [overrides, segments] = await Promise.all([ apiGet(`/api/overrides?date=${dateStr}`, state.overrides), apiGet(`/api/blocks/day?date=${dateStr}&all=1`, []) ]);
  state.overrides = overrides;
  state.viewSegments = {
    date: dateStr,
    segments: segments
  };
  if (calPin.cat || calPin.key) paintCalPin();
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

function blockAreaNow() {
  const now = nowMinute();
  const seg = todaySegments.segments.find(s => s.area_id && now >= s.start && now < s.end);
  return seg ? seg.area_id : null;
}
