let calShow = {};

try {
  calShow = JSON.parse(localStorage.getItem("calShow") || "{}") || {};
} catch (e) {
  calShow = {};
}

function saveCalShow() {
  try {
    localStorage.setItem("calShow", JSON.stringify(calShow));
  } catch (e) {}
}

function calShowsEvent(e) {
  return !state.tlHidden.event[eventKey(e)] && calShow.events !== false && !((calShow.cals || {})[e.source_id] === false);
}

function paintCalShowClasses() {
  const ov = document.getElementById("cal-overlay");
  if (!ov) return;
  ov.classList.toggle("cal-hide-blocks", calShow.blocks === false);
  ov.classList.toggle("cal-hide-gates", calShow.gates === false);
}

const calFilterView = {
  open: false
};

function calShowOff() {
  const cals = (state.calendars || []).filter(c => c.active !== 0);
  return [ "blocks", "gates", "events" ].filter(k => calShow[k] === false).length + cals.filter(c => (calShow.cals || {})[c.id] === false).length;
}

const calFilter = stripMenu({
  pill: "cal-filter",
  menu: "cal-filter-menu",
  title: "How many days, and what the calendar draws",
  isOpen: () => calFilterView.open,
  setOpen: on => {
    calFilterView.open = on;
  },
  pillText: () => {
    const off = calShowOff();
    return viewPill([ off && `${off} off` ]);
  },
  sections: () => {
    const cals = (state.calendars || []).filter(c => c.active !== 0);
    return [ {
      html: calViewsHere().map(v => menuRowHtml(v.key === calWeek.view, `data-cal-view="${v.key}"`, v.label, true)).join("")
    }, {
      title: "Show",
      html: [ "blocks", "gates", "events" ].map(k => menuRowHtml(calShow[k] !== false, `data-calshow="${k}"`, k[0].toUpperCase() + k.slice(1))).join("") + menuRowHtml(calGroupsOn(), 'data-wk="groups" title="Blocks staged beside the calendar"', "Groupings")
    }, cals.length && {
      title: "Calendars",
      html: cals.map(c => menuRowHtml((calShow.cals || {})[c.id] !== false, `data-calsrc="${c.id}"`, c.name || "Calendar")).join("")
    } ];
  },
  foot: () => {
    const t = calWeek.on && calWeek.tools;
    return t ? `<div class="tn-menu-chips cf-tools">\n      <button class="chip cf-search" data-wk="search">Search</button>\n      <button class="chip" data-wk="add-event" title="Add an event to Google Calendar">+ Event</button>\n      <button class="chip" data-wk="range" title="Wake time and bedtime">${WK_SVG.sun} ${escHtml(t.rangeLabel)}</button>\n      <button class="chip" data-wk="gcal" title="Google Calendar itself (Ctrl+Alt+G)">Google ↗</button>\n      <button class="chip" data-wk="refresh" title="Refresh the calendar feed (Ctrl+R refreshes the whole app)">${WK_SVG.refresh} Refresh</button>\n      ${t.fetchFailed ? '<span class="fetch-failed wk-fetch">Last fetch failed</span>' : ""}\n    </div>` : "";
  },
  clear: () => {
    calShow = {};
  },
  onChange: () => {
    saveCalShow();
    paintCalShowClasses();
    calFilter.render();
    renderTimeline();
    if (calWeek.on) renderCalWeek();
  },
  wire: (menu, stay) => {
    menu.querySelectorAll("[data-calshow]").forEach(b => stay(b, () => {
      const k = b.dataset.calshow;
      calShow[k] = calShow[k] === false ? true : false;
    }));
    menu.querySelectorAll("[data-calsrc]").forEach(b => stay(b, () => {
      calShow.cals = calShow.cals || {};
      const id = b.dataset.calsrc;
      calShow.cals[id] = calShow.cals[id] === false ? true : false;
    }));
  }
});

function paintCalWhere() {
  const t = calWeek.on && calWeek.tools;
  const el = document.getElementById("cal-where");
  const key = t ? `${t.title}|${t.thisWeek}|${calWeek.view}` : "";
  if (el.dataset.key === key) return;
  const had = el.contains(document.activeElement) ? document.activeElement.dataset.wk : null;
  el.dataset.key = key;
  el.innerHTML = t ? dateNavHtml({
    unit: calViewOf(calWeek.view).unit,
    prev: 'data-wk="prev"',
    next: 'data-wk="next"',
    today: t.thisWeek ? null : 'data-wk="today"',
    label: `<span class="cw-dates">${escHtml(t.title.replace(" – ", "–"))}</span>`
  }) : "";
  const back = had && el.querySelector(`[data-wk="${had}"]`);
  if (back) back.focus();
}

async function calFind(words) {
  const terms = words.toLowerCase().split(/\s+/), today = wallDay();
  const plans = await apiGet(`/api/day-plans/find?q=${encodeURIComponent(words)}`, []);
  const events = state.gcalEvents.filter(e => calShowsEvent(e) && terms.every(w => (e.summary || "").toLowerCase().includes(w))).map(e => ({
    date: e.start.slice(0, 10),
    name: e.summary
  }));
  const all = [ ...events, ...plans.map(p => ({
    date: p.date,
    name: p.label
  })) ];
  const seen = new Set;
  const once = all.filter(m => {
    const k = `${m.date}|${m.name}`;
    return !seen.has(k) && seen.add(k);
  });
  const by = dir => (a, b) => dir * a.date.localeCompare(b.date);
  return [ ...once.filter(m => m.date >= today).sort(by(1)), ...once.filter(m => m.date < today).sort(by(-1)) ].slice(0, 8).map(m => ({
    name: m.name,
    open: () => calFindShow(m.date, m.name),
    meta: new Date(m.date + "T12:00:00").toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
      ...m.date.slice(0, 4) === today.slice(0, 4) ? {} : {
        year: "numeric"
      }
    })
  }));
}

function calGoTo(ymd) {
  state.currentDate = new Date(ymd + "T12:00:00");
  return refreshCalWeek();
}

async function calFindShow(date, name) {
  await calGoTo(date);
  const el = [ ...document.querySelectorAll(`#cal-week .wk-col[data-date="${date}"] :is(.wk-ev, .wk-block)`) ].find(x => x.offsetParent && x.textContent.replace(/\W+/g, "").includes(name.replace(/\W+/g, "")));
  if (el) el.scrollIntoView({
    block: "center"
  });
}

document.addEventListener("DOMContentLoaded", () => stripSearch({
  input: "cal-q",
  menu: "cal-hits",
  find: calFind,
  none: "Nothing by that name"
}));

function initCalWeek() {
  const host = document.getElementById("cal-week");
  const overlay = document.getElementById("cal-overlay");
  const strip = document.getElementById("cal-filter-menu");
  if (!host || !overlay) return;
  const viewSwitch = e => {
    const v = e.target.closest("[data-cal-view]");
    if (!v) return;
    saveCalView(calViewOf(v.dataset.calView).key);
    if (!calViewOf(calWeek.pref).sunday && calWeek.week && calWeek.start === calGridStart(wallDay())) state.currentDate = new Date;
    setCalView(calWeek.pref);
  };
  strip.addEventListener("click", viewSwitch);
  paintCalShowClasses();
  SETTINGS_WIDE.addEventListener("change", paintCalGroupsClass);
  host.addEventListener("click", e => {
    if (!calSwap.src) return;
    const page = e.target.closest("[data-wk]");
    if (page && [ "prev", "next", "today" ].includes(page.dataset.wk)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const el = e.target.closest(".wk-block.wk-swap-cand");
    if (el) doCalSwap(el);
  }, true);
  host.addEventListener("contextmenu", e => {
    if (!calSwap.src) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
  host.addEventListener("contextmenu", wkRestoreMenu);
  host.addEventListener("contextmenu", e => {
    const col = e.target.closest(".wk-col[data-date]");
    if (!col || e.defaultPrevented || e.target.closest(".tl-block, .tl-gcal-event, .wk-frame, .wk-gate, .wk-pop")) return;
    const at = calPickFrom(col, e);
    const v = pickVerb("calendar", at && {
      flow: "calendar",
      ...at
    });
    if (!v.length) return;
    e.preventDefault();
    openObjectMenu(e.clientX, e.clientY, "calday", col.dataset.date, [ {
      ...v[0],
      label: `File here · ${hhmmToAmPm(clockHHMM(at.minute))}`
    } ]);
  });
  host.addEventListener("pointerdown", e => {
    const g = e.target.closest("[data-obj-date]");
    calWeek.objDate = g ? g.dataset.objDate : null;
  }, true);
  const weekClick = async e => {
    if (await wkTaskClick(e)) return;
    const a = e.target.closest("[data-wk]");
    const act = a ? a.dataset.wk : null;
    if (calWeek.pop && !e.target.closest(".wk-pop") && ![ "range", "legend" ].includes(act)) {
      calWeek.pop = null;
      calWeek.focus = null;
      renderCalWeek();
      if (!a) return;
    }
    if (!a) return;
    if (act === "prev" || act === "next") {
      await calStepWeek(act === "prev" ? -1 : 1);
    } else if (act === "today") {
      state.currentDate = new Date;
      await refreshCalWeek();
    } else if (act === "range" || act === "legend") {
      if (act === "range" || SHEET_AT_BOTTOM.matches) calFilter.close();
      if (act === "range" && calWeek.pop !== act) {
        await openMarks();
        return;
      }
      calWeek.pop = calWeek.pop === act ? null : act;
      calWeek.focus = null;
      calWeek.focusDate = null;
      renderCalWeek();
    } else if (act === "gate") {
      if (a.dataset.lpDragged === "1" || justPointerDragged()) {
        delete a.dataset.lpDragged;
        return;
      }
      openGatePop(parseInt(a.dataset.node), a.dataset.date, a);
    } else if (act === "photo-gate") {
      openPlanGatePop(parseInt(a.dataset.gate), a.dataset.date, a);
    } else if (act === "mark") {
      if (a.dataset.lpDragged === "1" || justPointerDragged()) {
        delete a.dataset.lpDragged;
        return;
      }
      await openMarks(a.dataset.role, a.dataset.date);
    } else if (act === "clear-roles") {
      await clearMarks();
    } else if (act === "open-gate") {
      e.preventDefault();
      openGatesDashboard(a.dataset.node, a.dataset.date);
    } else if (act === "day") {
      await openDayPlan(a.dataset.date);
    } else if (act === "add-event") {
      if (SHEET_AT_BOTTOM.matches) calFilter.close();
      openEvSheet();
    } else if (act === "search") {
      calFilter.close();
      const nav = document.getElementById("top-nav"), q = document.getElementById("cal-q");
      nav.classList.add("tn-searching");
      q.focus();
      q.addEventListener("blur", () => nav.classList.remove("tn-searching"), {
        once: true
      });
    } else if (act === "gcal") {
      openGoogleCalendar();
    } else if (act === "refresh") {
      await refreshCalendar();
    } else if (act === "groups") {
      toggleCalGroups();
    } else if (act === "event") {
      openEventPop(a.dataset.evKey, a);
    }
  };
  host.addEventListener("click", weekClick);
  host.addEventListener("change", e => {
    const t = e.target.dataset;
    if (t.markTime && e.target.value) setUsualMark(t.markTime, e.target.value);
    if (t.markGate) setMarkGate(t.markGate, e.target.value);
  });
  strip.addEventListener("click", weekClick);
  document.getElementById("cal-where").addEventListener("click", weekClick);
  new ResizeObserver(() => {
    if (!calWeek.on || pointerDrag.live || !host.clientHeight || host.clientHeight === calWeek.fitH || document.documentElement.classList.contains("kb-open")) return;
    renderCalWeek();
  }).observe(host);
  WEEK_MQ.addEventListener("change", () => {
    calWeek.pref = calViewSaved();
    if (!overlay.classList.contains("hidden")) setCalView(calWantedView());
  });
}

async function refreshTodoNow() {
  state.inbox = await apiGet("/api/inbox", state.inbox);
  await refreshEngage();
  return;
}

let lastFocusRefresh = 0;

function focusRefresh() {
  if (document.hidden || Date.now() - lastFocusRefresh < 3e4) return;
  lastFocusRefresh = Date.now();
  refreshTodoNow();
  if (Date.now() - lastGcalRead > 5 * 6e4) refreshGcalEvents();
  const cal = document.getElementById("cal-overlay");
  if (cal && !cal.classList.contains("hidden")) {
    if (calWeek.on) refreshCalWeek(); else reloadCalGates();
  }
}
