let fetchFailed = false;

function renderTimeline() {
  if (calWeek.on) renderCalWeek();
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
