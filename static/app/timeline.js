let fetchFailed = false;

function renderTimeline() {
  if (calWeek.on) renderCalWeek();
}

const TL_LINE_PX = 17;

function settleTimelineLabels() {
  const body = document.getElementById("tl-body");
  if (!body || !body.offsetHeight) return;
  const labels = [ ...body.querySelectorAll(".tl-text") ];
  labels.forEach(el => {
    el.style.transform = "";
    el.classList.remove("tl-text-pushed");
  });
  const items = labels.map(el => ({
    el: el,
    r: el.getBoundingClientRect(),
    rank: parseInt(el.dataset.tlRank) || 0
  })).filter(x => x.r.width > 0 && x.r.height > 0).sort((a, b) => (Math.abs(a.r.top - b.r.top) > 1 ? a.r.top - b.r.top : 0) || a.rank - b.rank || a.r.left - b.r.left);
  const placed = [];
  for (const it of items) {
    let top = it.r.top;
    for (let moved = true; moved; ) {
      moved = false;
      for (const q of placed) {
        if (it.r.left < q.right && q.left < it.r.right && top < q.bottom + 1 && q.top < top + it.r.height) {
          top = q.bottom + 1;
          moved = true;
        }
      }
    }
    const dy = Math.round(top - it.r.top);
    if (dy > 0) {
      it.el.style.transform = `translateY(${dy}px)`;
      it.el.classList.add("tl-text-pushed");
    }
    placed.push({
      left: it.r.left,
      right: it.r.right,
      top: top,
      bottom: top + it.r.height
    });
  }
}

function eventKey(e) {
  return `${e.uid}|${e.orig_start || e.start}`;
}

function setDismissals(list) {
  if (!Array.isArray(list)) return;
  state.tlHidden = {
    block: {},
    event: {}
  };
  list.forEach(d => {
    if (state.tlHidden[d.type]) state.tlHidden[d.type][d.key] = true;
  });
}

function hideTimelineItem(type, key, label) {
  if (state.tlHidden[type][key]) return;
  state.tlHidden[type][key] = true;
  apiSend("/api/dismissals", "POST", {
    type: type,
    key: key
  }).then(r => {
    if (!r.ok) throw new Error(r.status);
  }).catch(() => {
    delete state.tlHidden[type][key];
    toast("Could not remove that — nothing changed");
    renderTimeline();
    renderEngage();
  });
  renderTimeline();
  renderEngage();
  pushUndo(`hid "${label || "item"}"`, async () => {
    delete state.tlHidden[type][key];
    await apiSend("/api/dismissals", "DELETE", {
      type: type,
      key: key
    }).catch(() => {});
    renderTimeline();
    renderEngage();
  });
}

function computeViewWindow() {
  const marks = state.viewGates && state.viewGates.date === viewDay() ? state.viewGates.marks : {};
  if (!marks.wake || !marks.sleep) return {
    start: 0,
    end: DAY_MIN
  };
  const start = marks.wake.minute;
  let end = marks.sleep.minute;
  if (end <= start) end += DAY_MIN;
  return gateSelBounds({
    start: start,
    end: end
  });
}

function gateSelBounds(win) {
  const mins = gateSelLines().map(l => l.min);
  if (!mins.length) return win;
  const pad = 10;
  return {
    start: Math.min(win.start, Math.min(...mins) - pad),
    end: Math.max(win.end, Math.max(...mins) + pad)
  };
}

function gateSelLines() {
  const sel = state.gateSel;
  if (!sel || sel.date !== viewDay() || !sel.day) return [];
  const w = sel.day.window || {};
  const lines = [];
  if (w.start_min != null) {
    lines.push({
      kind: "scan-open",
      min: w.start_min,
      label: "scan opens"
    });
  }
  if (w.end_min != null) {
    lines.push({
      kind: "scan-close",
      min: w.end_min,
      label: "scan closes"
    });
  }
  return lines;
}

function minutesToViewPercent(mins) {
  return (mins - state.view.start) / (state.view.end - state.view.start) * 100;
}

function renderDateLabel() {
  const host = document.getElementById("tl-nav");
  if (!host) return;
  const d = state.currentDate;
  const diff = dayOffset(d);
  const bounds = navBounds();
  host.innerHTML = dateNavHtml({
    prev: 'id="nav-prev"',
    next: 'id="nav-next"',
    today: diff === 0 ? null : 'id="nav-today"',
    prevDisabled: diff <= bounds.min,
    nextDisabled: diff >= bounds.max,
    label: `<span id="tl-date-label"><span class="tl-dow">${escHtml(weekdayOf(d).long)}</span>` + `<span class="tl-dm">${d.getDate()} ${escHtml(_MONTHS_SHORT[d.getMonth()])}</span></span>`
  });
}

async function toggleBlockCancelOn(blockId, dateStr, overrides, after) {
  const existing = (overrides || []).find(o => o.block_id === blockId && o.date === dateStr);
  const hasTimes = existing && (existing.start_time || existing.end_time);
  const label = (state.blocks.find(b => b.id === blockId) || {}).label || "block";
  if (existing && existing.cancelled === 1 && !hasTimes) {
    await apiSend(`/api/overrides/${existing.id}`, "DELETE");
    pushUndo(`restored "${label}"`, async () => {
      await apiSend("/api/overrides", "POST", {
        block_id: blockId,
        date: dateStr,
        cancelled: true
      });
      await refreshAfterUndo();
    });
  } else {
    const target = !(existing && existing.cancelled === 1);
    await apiSend("/api/overrides", "POST", {
      block_id: blockId,
      date: dateStr,
      cancelled: target
    });
    pushUndo(`${target ? "cancelled" : "restored"} "${label}"`, async () => {
      await apiSend("/api/overrides", "POST", {
        block_id: blockId,
        date: dateStr,
        cancelled: !target
      });
      await refreshAfterUndo();
    });
  }
  await after();
}

registerObjectVerbs("week-block", (kind, id, el) => {
  if (kind !== "block" || !el.closest("#cal-week")) return [];
  const blockEl = el.closest(".tl-block") || el;
  const d = blockEl.dataset.date;
  if (!d) return [];
  const overrides = (calWeek.days[d] || {}).overrides || [];
  return [ ...purposeItem(blockEl), {
    label: "Cancel for this day",
    danger: true,
    cancel: true,
    run: () => toggleBlockCancelOn(parseInt(id), d, overrides, refreshCalWeek)
  } ];
});

function wkRestoreMenu(e) {
  const head = e.target.closest(".wk-day[data-date]");
  if (!head) return false;
  e.preventDefault();
  const d = head.dataset.date;
  const day = calWeek.days[d] || {};
  const items = (day.segments || []).filter(s => s.cancelled && s.block_id && s.start >= 0).map(s => ({
    label: `Restore ${s.label} ${clockHHMM(s.start)}–${wkClock(s.end)}`,
    run: () => toggleBlockCancelOn(s.block_id, d, day.overrides || [], refreshCalWeek)
  }));
  openObjectMenu(e.clientX, e.clientY, "calday", d, [ {
    label: "Plan this day…",
    run: () => openDayPlan(d)
  }, ...calViewsHere().filter(v => !v.sunday && (v.key !== calWeek.view || d !== calWeek.start)).map(v => ({
    label: `${v.label} from here`,
    run: async () => {
      state.currentDate = new Date(d + "T12:00:00");
      saveCalView(v.key);
      await setCalView(v.key);
    }
  })), ...items.length ? items : [ {
    info: true,
    label: "Nothing cancelled this day"
  } ] ]);
  return true;
}
