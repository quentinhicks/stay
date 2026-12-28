const WEEK_MQ = window.matchMedia("(min-width: 800px)");

const WK_HOUR_MIN = 22, WK_HEAD_H = 34, WK_HEAD_PHONE_H = 44, WK_ALLDAY_H = 18, WK_BODY_PAD = 8;

let wkHourPx = 46;

const WK_BIG_HOUR = 64;

function wkBig() {
  return calWeek.view === "day";
}

function fitWeekHours(host, minutes, alldayMost) {
  if (!host.clientHeight || document.documentElement.classList.contains("kb-open")) return;
  calWeek.fitH = host.clientHeight;
  if (wkBig()) {
    wkHourPx = WK_BIG_HOUR;
    document.getElementById("cal-overlay").style.setProperty("--wk-hour", `${wkHourPx}px`);
    return;
  }
  const allday = alldayMost ? alldayMost * (WK_ALLDAY_H + 2) - 2 + 9 : 0;
  const room = Math.floor(host.getBoundingClientRect().height) - (SHEET_AT_BOTTOM.matches ? WK_HEAD_PHONE_H : WK_HEAD_H) - allday - 2 * WK_BODY_PAD - 1;
  wkHourPx = Math.max(WK_HOUR_MIN, room / (minutes / 60));
  document.getElementById("cal-overlay").style.setProperty("--wk-hour", `${wkHourPx}px`);
}

const CAL_VIEWS = [ {
  key: "day",
  label: "1 day",
  unit: "day",
  days: 1,
  phone: true
}, {
  key: "week",
  label: "Week",
  unit: "week",
  days: 7,
  sunday: true
}, {
  key: "seven",
  label: "7 days",
  unit: "7 days",
  days: 7
}, {
  key: "four",
  label: "4 days",
  unit: "4 days",
  days: 4
} ];

function calViewOf(key) {
  return CAL_VIEWS.find(v => v.key === key) || CAL_VIEWS.find(v => v.key === "four");
}

function calViewsHere() {
  return CAL_VIEWS.filter(v => !v.phone || !WEEK_MQ.matches);
}

const calWeek = {
  on: false,
  view: "four",
  start: null,
  days: {},
  pop: null,
  focus: null,
  focusDate: null,
  objDate: null,
  scrollKey: null,
  pref: calViewSaved(),
  get week() {
    return this.view === "week";
  }
};

function calViewKey() {
  return WEEK_MQ.matches ? "calView" : "calViewPhone";
}

function calViewSaved() {
  try {
    const v = localStorage.getItem(calViewKey());
    return calViewsHere().some(x => x.key === v) ? v : null;
  } catch (e) {
    return null;
  }
}

function saveCalView(v) {
  calWeek.pref = v;
  try {
    localStorage.setItem(calViewKey(), v);
  } catch (e) {}
}

function calWantedView() {
  return calWeek.pref || (WEEK_MQ.matches ? "week" : "day");
}

function weekStartOf(ymd) {
  return localDatePlusDays(ymd, -((jsDateToDayOfWeek(new Date(ymd + "T12:00:00")) + 1) % 7));
}

function weekDates() {
  return [ ...Array(calViewOf(calWeek.view).days).keys() ].map(i => localDatePlusDays(calWeek.start, i));
}

function calGridStart(ymd) {
  return calViewOf(calWeek.view).sunday ? weekStartOf(ymd) : ymd;
}

async function setCalView(view) {
  calWeek.view = calViewOf(view).key;
  calWeek.on = true;
  calWeek.pop = null;
  document.getElementById("cal-overlay").classList.add("cal-wk");
  calFilter.render();
  state.gateSel = null;
  await refreshCalWeek();
}

async function refreshCalWeek() {
  const start = calGridStart(viewDay());
  calWeek.start = start;
  renderCalWeek();
  const dates = weekDates();
  const fill = (field, pick) => results => {
    if (calWeek.start !== start) return;
    dates.forEach((d, i) => {
      const day = calWeek.days[d] || (calWeek.days[d] = {
        segments: [],
        gates: []
      });
      const v = pick(results[i], d);
      if (v) day[field] = v;
    });
    renderCalWeek();
  };
  const range = `from=${dates[0]}&to=${dates[dates.length - 1]}`;
  const byDate = r => dates.map(d => r && r[d] || null);
  await Promise.all([ apiGet("/api/gcal", state.gcalEvents).then(ev => {
    state.gcalEvents = ev;
    lastGcalRead = Date.now();
    if (calWeek.start === start) renderCalWeek();
  }), apiGet(`/api/calendar/days?${range}`, null).then(byDate).then(rows => {
    fill("segments", r => r && Array.isArray(r.segments) ? r.segments : null)(rows);
    fill("overrides", r => r && Array.isArray(r.overrides) ? r.overrides : null)(rows);
    fill("plan", r => r && r.plan && typeof r.plan.body === "string" ? r.plan : null)(rows);
    rows.forEach((r, i) => {
      if (r && calWeek.days[dates[i]]) calWeek.days[dates[i]].beneath = r.beneath || [];
    });
    dayPlanFollow();
  }), apiGet(`/api/gates/days?${range}`, null).then(byDate).then(rows => {
    fill("gates", (r, d) => r && r.date === d && Array.isArray(r.gates) ? r.gates : null)(rows);
    fill("marks", (r, d) => r && r.date === d && r.marks ? r.marks : null)(rows);
    fill("plan_gates", (r, d) => r && r.date === d && Array.isArray(r.plan_gates) ? r.plan_gates : null)(rows);
  }), refreshCalTasks(start), refreshGroups() ]);
  if (calPin.cat || calPin.key) paintCalPin();
}

function wkDayGatesFrom(list) {
  return (list || []).filter(g => (g.applies || g.skipped) && !g.hidden && g.window && g.window.end_min != null);
}

function wkDayGates(d) {
  const free = Object.values(wkMarks(d)).filter(m => m && m.by === "marker").map(m => m.node_id);
  return wkDayGatesFrom((calWeek.days[d] || {}).gates).filter(g => !free.includes(g.node_id));
}

const WK_MARK_NAMES = {
  wake: "Wake time",
  sleep: "Bedtime"
};

function wkMarks(d) {
  return (calWeek.days[d] || {}).marks || {};
}

function wkFreeMarks(d) {
  return Object.keys(WK_MARK_NAMES).map(role => ({
    role: role,
    ...wkMarks(d)[role]
  })).filter(m => m.by === "marker");
}

function wkGateMark(nodeId) {
  const role = wkRole(nodeId);
  return role === "wake" ? WK_SVG.sun : role === "sleep" ? WK_SVG.moon : '<span class="wk-gate-dot"></span>';
}

function wkGateState(g) {
  if (!g.active && !(g.commitment && g.commitment.sealed)) return "paused";
  if (g.skipped || g.verdict && g.verdict.off) return "off";
  if (g.verdict && g.verdict.passed) return "met";
  if (!g.window.closed) return "open";
  return "missed";
}

function wkRole(nodeId) {
  const id = String(nodeId);
  if (String(state.settings.qr_wake_node_id || "") === id) return "wake";
  if (String(state.settings.qr_sleep_node_id || "") === id) return "sleep";
  return "none";
}

function calWeekRange(dates) {
  const ends = role => dates.map(d => wkMarks(d)[role]).filter(Boolean).map(m => m.minute);
  const wakes = ends("wake"), sleeps = ends("sleep");
  let start = wakes.length ? Math.min(...wakes) : 0;
  let end = sleeps.length ? Math.max(...sleeps) : DAY_MIN;
  if (end <= start) end += DAY_MIN;
  dates.forEach(d => {
    const day = calWeek.days[d] || {};
    drawnSegments(day.segments || []).map(segmentRow).filter(s => s.planDate === d).forEach(s => {
      start = Math.min(start, s.startMin);
      end = Math.max(end, s.endMin);
    });
    (day.plan_gates || []).forEach(g => {
      if (g.end_min == null) return;
      start = Math.min(start, g.end_min);
      end = Math.max(end, g.end_min);
    });
  });
  return {
    start: Math.floor(start / 60) * 60,
    end: Math.ceil(end / 60) * 60
  };
}

function wkClock(min) {
  return min === DAY_MIN ? "24:00" : clockHHMM(min) + (min > DAY_MIN ? " +1d" : "");
}

function wkLanes(boxes) {
  boxes.sort((a, b) => a.s - b.s || b.e - a.e);
  let cluster = [], clusterEnd = -Infinity;
  const flush = () => {
    const n = Math.max(...cluster.map(b => b.lane)) + 1;
    cluster.forEach(b => {
      b.lanes = n;
    });
    cluster = [];
    clusterEnd = -Infinity;
  };
  for (const b of boxes) {
    if (cluster.length && b.s >= clusterEnd) flush();
    const used = cluster.filter(c => c.e > b.s).map(c => c.lane);
    let lane = 0;
    while (used.includes(lane)) lane++;
    b.lane = lane;
    cluster.push(b);
    clusterEnd = Math.max(clusterEnd, b.e);
  }
  if (cluster.length) flush();
  return boxes;
}

const WK_SVG = {
  sun: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>',
  moon: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>',
  refresh: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></svg>',
  info: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>',
  close: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>'
};

let WK_ROW, WK_TITLE, WK_MIN_BLOCK, WK_SMALL;

const WK_NEST = 7;

function wkSizes() {
  [WK_ROW, WK_TITLE, WK_MIN_BLOCK, WK_SMALL] = wkBig() ? [ 19, 21, 21, 23 ] : [ 11.5, 13, 11, 15 ];
}

const WK_TAB_H = 14, WK_GATE_REACH = 15;

const WK_BACK_SVG = '<svg width="4" height="4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"><path d="m8 4 8 8-8 8"/></svg>';

function wkFitRows(H, lh, tasks, edges) {
  const hit = (a, b) => edges.find(o => o.a < b + 1 && o.b > a - 2);
  const clear = t => {
    let e, n = 0;
    while ((e = hit(t, t + WK_ROW)) && n++ < 6) t = e.b + 2;
    return t;
  };
  const all = [ ...tasks.filter(t => !t.struck), ...tasks.filter(t => t.struck) ];
  const hmt = Math.round(clear(0));
  let cur = hmt + lh;
  const rows = [], curs = [];
  for (const t of all) {
    const at = clear(cur);
    if (at + WK_ROW > H) break;
    curs.push(cur);
    rows.push({
      t: t,
      mt: Math.round(at - cur)
    });
    cur = at + WK_ROW;
  }
  let more = all.length - rows.length, moreMt = 0, inline = "";
  while (more) {
    const at = clear(cur);
    if (at + WK_ROW <= H) {
      moreMt = Math.round(at - cur);
      break;
    }
    if (!rows.length) {
      const open = all.filter(t => !t.struck).length;
      inline = open ? `· ${open}` : "";
      more = 0;
      break;
    }
    rows.pop();
    cur = curs.pop();
    more++;
  }
  return {
    hmt: hmt,
    rows: rows,
    more: more,
    moreMt: moreMt,
    inline: inline
  };
}

function wkRowsHtml(titleHtml, H, small, tasks, edges, past) {
  const lh = small ? Math.max(7, H - 1) : WK_TITLE;
  const f = wkFitRows(H, lh, tasks, edges);
  return `<div class="wk-ttl${small ? " wk-ttl-small" : ""}" style="margin-top:${f.hmt}px;height:${lh}px;line-height:${lh}px">\n      <span class="wk-ttl-text">${titleHtml}</span>${f.inline ? `<span class="wk-tmore">${f.inline}</span>` : ""}</div>${f.rows.map(({t: t, mt: mt}) => {
    const back = past && !t.struck;
    return `<div class="wk-trow${t.struck ? " wk-trow-done" : ""}${back ? " wk-trow-back" : ""}"${t.id && !t.struck ? ` data-id="${t.id}"` : ""} style="margin-top:${mt}px">\n        <span class="wk-tmark">${back ? WK_BACK_SVG : "<i></i>"}</span><span class="wk-ttext">${escHtml(t.text)}</span></div>`;
  }).join("")}${f.more ? `<div class="wk-tmore wk-tmore-row" style="margin-top:${f.moreMt}px">+${f.more} more</div>` : ""}`;
}

function wkSpan(s, e) {
  return `${hhmmToAmPm(clockHHMM(s))}–${hhmmToAmPm(clockHHMM(e))}`;
}

function wkPlanHtml(d, segs, frames, y, clip, marks) {
  const flat = [];
  const walk = (b, depth, parent) => {
    const it = {
      b: b,
      depth: depth,
      parent: parent,
      kids: [],
      atStart: !!parent && b.start === parent.b.start
    };
    if (parent) parent.kids.push(it);
    flat.push(it);
    (b.kids || []).forEach(k => walk(k, depth + 1, it));
  };
  segs.forEach(s => walk(s, 0, null));
  const lay = new Map, lastBot = new Map;
  flat.forEach(it => {
    const [a, b] = clip(Math.max(0, it.b.start), it.b.end);
    if (b <= a) return;
    const pl = it.parent && lay.get(it.parent);
    const T = Math.max(y(a), lastBot.get(it.parent || "root") || 0, pl && it.atStart ? pl.T : 0);
    const B = Math.max(T + WK_MIN_BLOCK, y(b));
    lay.set(it, {
      T: T,
      B: B
    });
    lastBot.set(it.parent || "root", B);
    for (let p = it.parent; p; p = p.parent) {
      const q = lay.get(p);
      if (q && q.B < B) q.B = B;
    }
  });
  const lines = frames.flatMap(f => [ y(f.start), y(f.end) ]);
  const ended = b => d < wallDay() || d === wallDay() && b.end <= nowMinute();
  const blocks = flat.filter(it => lay.has(it)).map(it => {
    const {T: T, B: B} = lay.get(it);
    const H = Math.max(3, B - T), small = H < WK_SMALL;
    const b = it.b, cat = b.category || "";
    const pre = [];
    for (let c = it; c.parent && c.atStart; c = c.parent) {
      const p = c.parent;
      pre.unshift(p.depth ? p.b.label : (p.b.category ? `${p.b.category}: ` : "") + (p.b.title || ""));
    }
    const covered = it.kids.some(k => k.atStart);
    const title = covered ? "" : it.depth ? pre.length ? `<b>${escHtml(pre.join(" / ").replace(/:\s*$/, ":"))}</b> ${escHtml(b.label)}` : escHtml(b.label) : planLabelHtml(cat, b.label);
    const edges = lines.map(v => ({
      a: v - T,
      b: v - T
    })).filter(o => o.b > 0 && o.a < H);
    const line = b.line;
    return `<div class="tl-block wk-block tl-block-plan wk-plan${small ? " wk-plan-small" : ""}${it.depth ? " wk-plan-nested" : ""}" data-obj="plan:${b.plan_date || d}"\n      data-sel="p:${d}:${line}" ${cat ? `data-cat="${escHtml(blockCatKey(cat))}"` : ""} data-plan-line="${line}"\n      data-date="${d}" data-start-min="${b.start}" data-end-min="${b.end}" data-occ-min="${b.start}"\n      data-name="${escHtml(cat || b.label)}" data-what="${escHtml([ cat ? b.label : "", wkSpan(b.start, b.end) ].filter(Boolean).join(" · "))}"\n      data-purpose="${escHtml([ cat, b.label, wkSpan(b.start, b.end) ].filter(Boolean).join(" · "))}"\n      style="top:${T}px;height:${H}px;left:${it.depth * WK_NEST}px;z-index:${Math.min(4, 2 + it.depth)};--block-color:${b.color}">${wkRowsHtml(title, H, small, covered ? [] : (b.tasks || []).filter(t => t.text), edges, ended(b))}</div>`;
  }).join("");
  const frameHtml = frames.map(f => {
    const [a, b] = clip(f.start, f.end);
    if (b <= a) return "";
    const name = `@ ${f.label.toUpperCase()}`;
    const top = y(a);
    const shy = (marks || []).some(m => m - WK_GATE_REACH < top && m + WK_GATE_REACH > top - WK_TAB_H);
    return `<div class="wk-frame${shy ? " wk-frame-shy" : ""}" data-obj="plan:${d}" data-sel="f:${d}:${f.line}" data-plan-line="${f.line}"\n      data-date="${d}" data-start-min="${f.start}" data-end-min="${f.end}" data-occ-min="${f.start}"\n      data-name="${escHtml(name)}" data-what="${escHtml(wkSpan(f.start, f.end))}"\n      style="top:${top}px;height:${y(b) - top}px;--block-color:${f.color}"><span class="wk-frame-tab">${escHtml(name)}</span></div>`;
  }).join("");
  return {
    blocks: blocks,
    frames: frameHtml
  };
}

function wkBeneathHtml(segs, evs, y, clip) {
  const blocks = segs.map(segmentRow).map(s => {
    const [a, b] = clip(s.startMin, s.endMin);
    if (b <= a) return "";
    return `<div class="wk-ghost-block${s.dayBlockId ? " wk-ghost-day" : ""}" title="${escHtml(blockPurpose(s))}"\n      style="top:${y(a)}px;height:${y(b) - y(a)}px;--block-color:${s.b.color}"><span>${escHtml(s.label)}</span></div>`;
  }).join("");
  const cards = wkLanes(evs).map(x => {
    const w = 100 / x.lanes, top = y(x.s) + 1, h = Math.max(14, y(x.e) - y(x.s) - 2);
    return `<div class="wk-ghost-ev" title="${escHtml(`${x.ev.summary || "Event"} · ${isoToAmPm(x.ev.start)}–${isoToAmPm(x.ev.end)}`)}"\n      style="top:${top}px;height:${h}px;left:calc(${x.lane * w}% + 1px);width:calc(${w}% - 2px);--ev-color:${x.ev.color || "#888888"}"><b>${escHtml(x.ev.summary || "")}</b> ${escHtml(isoToAmPm(x.ev.start))}</div>`;
  }).join("");
  return blocks + cards;
}

function wkPlanOwner(d, line) {
  const day = calWeek.days[d] || {};
  const find = list => {
    for (const b of list || []) {
      if (b.line === line) return b;
      const k = find(b.kids);
      if (k) return k;
    }
    return null;
  };
  return find((day.segments || []).filter(s => s.plan_date === d)) || ((dayPlanOf(d) || {}).frames || []).find(f => f.line === line) || null;
}

function fitCalPops() {
  document.querySelectorAll("#cal-week .wk-pop").forEach(p => p.dataset.x ? fitInViewport(p, parseFloat(p.dataset.x), parseFloat(p.dataset.y)) : fitInViewport(p));
}

function renderCalWeek() {
  const host = document.getElementById("cal-week");
  if (!host || !calWeek.on || !calWeek.start) return;
  const dates = weekDates();
  const {start: start, end: end} = calWeekRange(dates);
  const alldayByDay = dates.map(d => {
    const dt = new Date(d + "T12:00:00");
    return state.gcalEvents.filter(e => e.allday && sameDay(dt, e.start) && calShowsEvent(e));
  });
  wkSizes();
  document.getElementById("cal-overlay").classList.toggle("cal-big", wkBig());
  fitWeekHours(host, end - start, Math.max(...alldayByDay.map(list => list.length)));
  const y = min => Math.round((min - start) / 60 * wkHourPx);
  const H = y(end);
  const today = wallDay();
  const now = new Date;
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const hours = [];
  for (let m = start; m <= end; m += 60) hours.push(m);
  const clip = (s, e) => [ Math.max(s, start), Math.min(e, end) ];
  const first = new Date(dates[0] + "T12:00:00"), last = new Date(dates[dates.length - 1] + "T12:00:00");
  const title = dates.length === 1 ? first.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric"
  }) : first.getMonth() === last.getMonth() ? `${_MONTHS_SHORT[first.getMonth()]} ${first.getDate()}–${last.getDate()}` : `${_MONTHS_SHORT[first.getMonth()]} ${first.getDate()} – ${_MONTHS_SHORT[last.getMonth()]} ${last.getDate()}`;
  const rangeLabel = `${wkClock(start)}–${wkClock(end)}`;
  const legendBlocks = new Map;
  const heads = dates.map(d => {
    const on = d === today;
    const open = dayPlanSheet.open && dayPlanSheet.date === d;
    return `<button class="wk-day${on ? " wk-today" : ""}${open ? " wk-day-planning" : ""}${isPlannedDay(d) ? " wk-day-planned" : ""}" data-wk="day" data-date="${d}" title="${isPlannedDay(d) ? dayPlanOf(d).replaces ? "Planned — the plan replaces this day’s blocks and events" : "Planned — the plan keeps this day’s blocks and events" : "Plan this day"}">\n      <span class="wk-day-name"><span class="wk-dow">${weekdayOf(new Date(d + "T12:00:00")).name}</span>\n        <span class="wk-num">${new Date(d + "T12:00:00").getDate()}</span></span><span class="wk-day-mark"></span></button>`;
  }).join("");
  const hasAllday = alldayByDay.some(list => list.length);
  const alldayRow = alldayByDay.map(list => `<div class="wk-allday-cell">${list.map(e => `<div class="wk-allday" data-wk="event" data-ev-key="${escHtml(eventKey(e))}"\n      style="--ev-color:${e.color || "#888888"}">${escHtml(e.summary || "")}</div>`).join("")}</div>`);
  const cols = dates.map(d => {
    const dt = new Date(d + "T12:00:00");
    const next = new Date(localDatePlusDays(d, 1) + "T12:00:00");
    const day = calWeek.days[d] || {
      segments: [],
      gates: []
    };
    const planning = dayPlanSheet.open && dayPlanSheet.date === d;
    const timed = withCovered => state.gcalEvents.filter(e => !e.allday && calShowsEvent(e) && (withCovered || !e.plan_covered) && (sameDay(dt, e.start) || end > DAY_MIN && sameDay(next, e.start))).map(e => {
      const base = sameDay(next, e.start) ? DAY_MIN : 0;
      const s = base + isoMin(e.start);
      let en = base + isoMin(e.end);
      if (en <= s) en += DAY_MIN;
      const [a, b] = clip(s, en);
      return {
        ev: e,
        s: a,
        e: b
      };
    }).filter(x => x.e > x.s);
    const boxes = planning ? [] : timed(false);
    const evGeo = x => ({
      top: y(x.s) + 1,
      h: Math.max(14, y(x.e) - y(x.s) - 2)
    });
    const evSpans = boxes.map(x => {
      const g = evGeo(x);
      return [ g.top, g.top + g.h ];
    });
    const segs = drawnSegments(day.segments);
    const qrGates = wkDayGates(d).filter(g => g.window.end_min >= start && g.window.end_min <= end);
    const photoGates = ((calWeek.days[d] || {}).plan_gates || []).filter(g => g.end_min >= start && g.end_min <= end);
    const freeMarks = wkFreeMarks(d).filter(m => m.minute >= start && m.minute <= end);
    const marks = [ ...qrGates.map(g => y(g.window.end_min)), ...freeMarks.map(m => y(m.minute)), ...photoGates.map(g => y(g.end_min)) ];
    const plan = wkPlanHtml(d, segs.filter(s => s.plan_date), (dayPlanOf(d) || {}).frames || [], y, clip, marks);
    const blocks = planning ? `<div class="wk-lane wk-lane-day">${wkBeneathHtml(isPlannedDay(d) ? drawnSegments(day.beneath || []) : segs.filter(s => !s.plan_date), timed(true), y, clip)}</div>\n         <div class="wk-lane wk-lane-plan">${plan.blocks}</div>${plan.frames}` : segs.filter(s => !s.plan_date).map(segmentRow).filter(s => !state.tlHidden.block[`${s.b.id}:${d}`]).map(s => {
      const [a, b] = clip(s.startMin, s.endMin);
      if (b <= a) return "";
      if (!s.cancelled) legendBlocks.set(s.label.replace(/ \(cont\.\)$/, ""), s.b.color);
      return `<div class="tl-block wk-block${s.cancelled ? " tl-block-cancelled" : ""}${s.cont ? " tl-block-cont" : ""}${s.dayBlockId ? " tl-block-day" : ""}"\n          ${blockObjAttrs(s)} data-sel="b:${d}:${escHtml(s.b.id || s.dayBlockId)}:${s.startMin}"\n          data-date="${d}" data-start-min="${a}" data-end-min="${b}" data-occ-min="${s.startMin}"\n          data-purpose="${escHtml(blockPurpose(s))}" ${blockCatAttrs(s)}\n          style="top:${y(a)}px;height:${y(b) - y(a)}px;--block-color:${s.b.color}">\n          <div class="tl-block-bar"></div><div class="tl-text"><span class="tl-block-label">${escHtml(s.label)}</span></div>${wkTaskList(d, s.startMin, s.cont, wkTaskTop(y(a), y(b), evSpans, wkTasksAt(d, s.startMin).length), null)}</div>`;
    }).join("") + plan.blocks + plan.frames;
    const evs = wkLanes(boxes).map(x => {
      const e = x.ev;
      const {top: top, h: h} = evGeo(x);
      const w = 100 / x.lanes;
      const time = isoToAmPm(e.start);
      return `<div class="tl-gcal-event wk-ev${h < 30 ? " tl-event-tight" : ""}${e.moved ? " tl-event-moved" : ""}"\n        data-sel="e:${escHtml(eventKey(e))}" data-name="${escHtml(e.summary || "Event")}"\n        data-what="${escHtml(`${isoToAmPm(e.start)}–${isoToAmPm(e.end)}`)}"\n        data-ev-key="${escHtml(eventKey(e))}" data-ev-label="${escHtml(e.summary || "Event")}"\n        data-ev-uid="${escHtml(e.uid)}" data-ev-start="${escHtml(e.orig_start || e.start)}"\n        data-start-min="${x.s}" data-end-min="${x.e}"\n        ${e.moved ? `title="${escHtml(`Moved here — the calendar still says ${isoToAmPm(e.orig_start)}. Right-click it to put it back.`)}"` : ""}\n        style="top:${top}px;height:${h}px;left:calc(${x.lane * w}% + 1px);width:calc(${w}% - 2px);--ev-color:${e.color || "#888888"}">\n        <div class="tl-ev-bar"></div><div class="tl-event-row"><span class="tl-event-summary">${escHtml(e.summary || "")}</span>${h >= 30 ? `<span class="tl-event-time">${escHtml(time)}</span>` : ""}</div>${wkTaskList(formatDateYMD(new Date(e.start)), isoMin(e.start), false, null, eventKey(e))}</div>`;
    }).join("");
    const gates = qrGates.map(g => {
      const st = wkGateState(g);
      const role = wkRole(g.node_id);
      const mark = wkGateMark(g.node_id);
      const say = {
        open: "due",
        met: "met",
        missed: "missed",
        off: "called off",
        paused: "paused, not judged ·"
      }[st];
      return `<button class="wk-gate wk-gate-${st}${role !== "none" ? " wk-gate-role" : ""}"\n          data-wk="gate" data-node="${g.node_id}" data-date="${d}" data-obj="gate:${g.node_id}"\n          data-obj-date="${d}" title="${escHtml(`${g.label} · ${say} ${hhmmToAmPm(clockHHMM(g.window.end_min))}`)}"\n          style="top:${y(g.window.end_min) - 7}px">${mark}</button>`;
    }).join("") + freeMarks.map(m => `<button class="wk-gate wk-gate-paused wk-gate-role" data-wk="mark" data-role="${m.role}" data-date="${d}"\n          data-obj="mark:${m.role}" data-obj-date="${d}" title="${escHtml(`${WK_MARK_NAMES[m.role]} ${hhmmToAmPm(clockHHMM(m.minute))} · no gate`)}"\n          style="top:${y(m.minute) - 7}px">${m.role === "wake" ? WK_SVG.sun : WK_SVG.moon}</button>`).join("") + photoGates.map(g => `<button class="wk-gate wk-gate-${pgCalState(g)}" data-wk="photo-gate" data-gate="${g.id}" data-date="${d}" data-obj="plan:${d}" data-obj-date="${d}"\n          title="${escHtml(`${g.title} · photo gate · ${pgWords(g)}`)}"\n          style="top:${y(g.end_min) - 7}px"><span class="wk-gate-dot"></span></button>`).join("");
    const nowLine = d === today && nowMin >= start && nowMin <= end ? `<div class="wk-now" style="top:${y(nowMin)}px"></div>` : "";
    return `<div class="wk-col${d === today ? " wk-col-today" : ""}" data-date="${d}" style="height:${H}px">\n      ${hours.map(m => `<div class="wk-line" style="top:${y(m)}px"></div>`).join("")}\n      ${blocks}<div class="wk-evs">${evs}</div>${gates}${nowLine}</div>`;
  }).join("");
  const markRow = role => {
    const m = (calWeek.markSet || {})[role] || {}, week = m.usual, gated = (m.gate_days || []).length;
    const free = week && week.filter((_, i) => !(m.gate_days || []).includes(i));
    const one = !week ? null : free.length ? free.every(x => x === free[0]) && free[0] : week.every(x => x === week[0]) && week[0];
    const range = week && `${hhmmToAmPm(clockHHMM(Math.min(...week)))}–${hhmmToAmPm(clockHHMM(Math.max(...week)))}`;
    const meta = !week ? "not set" : gated === 7 ? `set by its gate${one === false ? ` · ${range}` : ""}` : gated ? "on days without the gate" : one === false ? `${range}, by weekday` : "";
    const nodes = state.accountabilityNodes || [];
    const at = calWeek.focusDate;
    return `<div class="wk-role-row${calWeek.focus === role ? " wk-role-focus" : ""}">\n      <div class="wk-role-name"><span>${WK_MARK_NAMES[role]}</span><span class="wk-role-meta">${escHtml(meta)}${m.gate ? `${meta ? " · " : ""}<a href="#" data-wk="open-gate" data-node="${m.gate.id}" data-date="${at || wallDay()}">Open in Gates ›</a>` : ""}</span></div>\n      <div class="wk-mark-set">\n        <input type="time" data-mark-time="${role}" aria-label="${WK_MARK_NAMES[role]}" value="${typeof one === "number" ? clockHHMM(one) : ""}"${gated === 7 ? " disabled" : ""}>\n        <select data-mark-gate="${role}" aria-label="${WK_MARK_NAMES[role]} gate"><option value="">No gate</option>${nodes.map(n => `<option value="${n.id}"${m.gate && m.gate.id === n.id ? " selected" : ""}>${escHtml(n.label)}${n.active ? "" : " (paused)"}</option>`).join("")}</select>\n      </div></div>`;
  };
  const hasMarks = Object.values(calWeek.markSet || {}).some(m => m.usual || m.gate);
  const rangePop = calWeek.pop !== "range" ? "" : `\n    <div class="wk-pop wk-range-pop">\n      <div class="wk-pop-head"><span>Wake time and bedtime</span>\n        <button class="wk-icon" data-wk="range" title="Close">${WK_SVG.close}</button></div>\n      <div class="wk-roles">${calWeek.markSet ? markRow("wake") + markRow("sleep") : ""}</div>\n      <div class="wk-pop-foot"><span class="wk-mono">Showing ${rangeLabel}</span>\n        ${hasMarks ? '<button class="wk-link" data-wk="clear-roles">Back to 24 hours</button>' : ""}</div>\n    </div>`;
  const calRows = (state.calendars || []).filter(c => c.active !== 0).map(c => `<span class="wk-leg"><span class="wk-leg-ev" style="--ev-color:${c.color || "#888888"}"></span>${escHtml(c.name || "Calendar")}</span>`).join("");
  const legendPop = calWeek.pop !== "legend" ? "" : `\n    <div class="wk-pop wk-legend-pop">\n      <div class="wk-leg-sec"><span class="wk-leg-h">Blocks</span>${[ ...legendBlocks ].map(([n, c]) => `<span class="wk-leg"><span class="wk-leg-block" style="--block-color:${c}"></span>${escHtml(n)}</span>`).join("") || '<span class="wk-leg">None this week</span>'}</div>\n      <div class="wk-leg-sec"><span class="wk-leg-h">Events</span>${calRows || '<span class="wk-leg">No calendars</span>'}</div>\n      <div class="wk-leg-sec"><span class="wk-leg-h">Gates</span>\n        <span class="wk-leg"><span class="wk-leg-mark wk-gate-open"><span class="wk-gate-dot"></span></span>Due</span>\n        <span class="wk-leg"><span class="wk-leg-mark wk-gate-met"><span class="wk-gate-dot"></span></span>Met</span>\n        <span class="wk-leg"><span class="wk-leg-mark wk-gate-missed"><span class="wk-gate-dot"></span></span>Missed</span>\n        <span class="wk-leg"><span class="wk-leg-mark wk-gate-off"><span class="wk-gate-dot"></span></span>Called off</span>\n        <span class="wk-leg"><span class="wk-leg-mark wk-gate-paused"><span class="wk-gate-dot"></span></span>No gate, or paused</span>\n        <span class="wk-leg"><span class="wk-leg-mark wk-gate-open">${WK_SVG.sun}</span>Wake time</span>\n        <span class="wk-leg"><span class="wk-leg-mark wk-gate-open">${WK_SVG.moon}</span>Bedtime</span>\n        <span class="wk-leg-note">Click a gate to read its day, or a wake time or bedtime to set it.</span></div>\n    </div>`;
  const oldScroll = host.querySelector(".wk-scroll");
  const keepTop = oldScroll ? oldScroll.scrollTop : 0;
  const key = `${calWeek.start}|${start}|${end}`;
  calWeek.tools = {
    title: title,
    rangeLabel: rangeLabel,
    fetchFailed: fetchFailed,
    thisWeek: calWeek.start === calGridStart(wallDay())
  };
  calFilter.render();
  paintCalWhere();
  host.style.setProperty("--wk-n", dates.length);
  const ov = document.getElementById("cal-overlay");
  if (ov) ov.style.setProperty("--wk-fr", dates.length + (dayPlanSheet.open && dates.includes(dayPlanSheet.date) ? 1.4 : 0));
  if (dayPlanSheet.open && dates.includes(dayPlanSheet.date)) {
    host.style.setProperty("--wk-cols", dates.map(d => `minmax(0, ${d === dayPlanSheet.date ? 2.4 : 1}fr)`).join(" "));
  } else host.style.removeProperty("--wk-cols");
  host.innerHTML = `\n    ${rangePop}\n    <div class="wk-grid wk-days">\n      <div class="wk-corner"><button class="wk-legend-btn${calWeek.pop === "legend" ? " on" : ""}"\n        data-wk="legend" title="Legend">${WK_SVG.info}</button></div>${heads}\n    </div>\n    ${hasAllday ? `<div class="wk-grid wk-allday-row"><div></div>${alldayRow.join("")}</div>` : ""}\n    ${legendPop}\n    ${wkTaskPopHtml()}\n    <div class="wk-scroll">\n      <div class="wk-grid wk-body">\n        <div class="wk-gutter" style="height:${H}px">${hours.map(m => `<div class="wk-hour" style="top:${y(m) - 7}px">${wkClock(m).replace(" +1d", "")}</div>`).join("")}</div>\n        ${cols}\n      </div>\n    </div>`;
  calWeek.range = {
    start: start,
    end: end
  };
  fitCalPops();
  const taskIn = calWeek.taskPop && calWeek.taskPop.focus && host.querySelector(".wk-task-add");
  if (taskIn) {
    taskIn.focus();
    taskIn.setSelectionRange(taskIn.value.length, taskIn.value.length);
  }
  host.querySelectorAll(".wk-col[data-date]").forEach(col => {
    const d = col.dataset.date;
    const geo = {
      start: start,
      end: end,
      px: () => H,
      place: (el, s0, e0) => {
        el.style.top = `${y(s0)}px`;
        el.style.height = `${y(e0) - y(s0)}px`;
      },
      overrides: () => (calWeek.days[d] || {}).overrides || [],
      dropped: async () => {
        await refreshCalWeek();
      },
      repaint: () => renderCalWeek()
    };
    initBlockBarDrag(col, d, geo);
    wirePlanFloatDrag(col, d);
    wireSelDrag(col);
    col.querySelectorAll(".wk-gate[data-node]").forEach(btn => {
      const g = wkDayGates(d).find(x => String(x.node_id) === btn.dataset.node);
      if (g) initGateDrag(btn, g, d, geo, min => {
        btn.style.top = `${y(min) - 7}px`;
      });
    });
    col.querySelectorAll('.wk-gate[data-wk="mark"]').forEach(btn => {
      const m = wkMarks(d)[btn.dataset.role];
      if (m) initMarkDrag(btn, btn.dataset.role, m, d, geo, min => {
        btn.style.top = `${y(min) - 7}px`;
      });
    });
    const evs = col.querySelector(".wk-evs");
    if (evs) initEventDrag(evs, d, geo);
    col.querySelectorAll(".tl-gcal-event").forEach(el => {
      el.addEventListener("contextmenu", e => {
        e.preventDefault();
        if (!wkOpenCard(el, e.clientX, e.clientY)) hideTimelineItem("event", el.dataset.evKey, el.dataset.evLabel);
      });
    });
  });
  const sc = host.querySelector(".wk-scroll");
  if (calWeek.scrollKey !== key) {
    calWeek.scrollKey = key;
    sc.scrollTop = wkBig() && dates[0] === today ? y(nowMin) - sc.clientHeight / 3 : start === 0 ? 7 * wkHourPx : 0;
  } else {
    sc.scrollTop = keepTop;
  }
  paintCalSwap();
  paintCalRings();
  paintCalSel();
}

let calRefreshing = false;

async function refreshCalendar() {
  if (calRefreshing) return false;
  calRefreshing = true;
  document.getElementById("cal-overlay").classList.add("cal-refreshing");
  try {
    const read = await refreshExternal();
    setDismissals(await apiGet("/api/dismissals", null));
    state.accountabilityNodes = await apiGet("/api/accountability/nodes", state.accountabilityNodes);
    if (calWeek.on) await refreshCalWeek(); else await fetchOverridesForDate(state.currentDate);
    return read;
  } finally {
    calRefreshing = false;
    document.getElementById("cal-overlay").classList.remove("cal-refreshing");
    renderTimeline();
  }
}

function moveWeekNowLine() {
  const line = document.querySelector("#cal-week .wk-now");
  const r = calWeek.range;
  if (!r) return;
  const now = new Date;
  const m = now.getHours() * 60 + now.getMinutes();
  const col = line && line.closest(".wk-col");
  if (!line || !col || col.dataset.date !== wallDay() || m < r.start || m > r.end) {
    if (!calWeek.pop) renderCalWeek();
    return;
  }
  line.style.top = `${Math.round((m - r.start) / 60 * wkHourPx)}px`;
}

function closeCalWeekPops() {
  if (!calWeek.on || !calWeek.pop) return false;
  calWeek.pop = null;
  calWeek.focus = null;
  renderCalWeek();
  return true;
}

async function openMarks(role, date) {
  calWeek.pop = "range";
  calWeek.focus = role || null;
  calWeek.focusDate = date || null;
  renderCalWeek();
  await readMarks();
}

async function readMarks() {
  const got = await apiGet("/api/day-marks", null);
  if (!got) return;
  calWeek.markSet = got;
  if (calWeek.on && calWeek.pop === "range") renderCalWeek();
}

async function writeMark(path, method, body, undo) {
  const r = await apiSendData(path, method, body);
  if (!r.ok) toast(r.data.error || "Could not save that — nothing changed"); else if (undo) pushUndo(...undo);
  state.settings = await apiGet("/api/settings", state.settings);
  await Promise.all([ refreshCalWeek(), readMarks() ]);
  return r.ok;
}

async function setUsualMark(role, time, days) {
  const was = (await apiGet("/api/day-marks", {}) || {})[role] || {};
  return writeMark(`/api/day-marks/${role}`, "PUT", days ? {
    time: time,
    days: days
  } : {
    time: time
  }, [ `changed your ${WK_MARK_NAMES[role].toLowerCase()}`, () => was.usual ? writeMark(`/api/day-marks/${role}`, "PUT", {
    usual: was.usual
  }) : writeMark(`/api/day-marks/${role}`, "DELETE") ]);
}

const MARK_GATE = {
  wake: "qr_wake_node_id",
  sleep: "qr_sleep_node_id"
};

async function setMarkGate(role, nodeId) {
  const prev = state.settings[MARK_GATE[role]] || null;
  await writeMark("/api/settings", "PATCH", {
    [MARK_GATE[role]]: nodeId || null
  }, [ `changed the gate of your ${WK_MARK_NAMES[role].toLowerCase()}`, () => writeMark("/api/settings", "PATCH", {
    [MARK_GATE[role]]: prev
  }) ]);
}

async function clearMarks() {
  const was = await apiGet("/api/day-marks", {}) || {};
  for (const role of Object.keys(WK_MARK_NAMES)) await writeMark(`/api/day-marks/${role}`, "DELETE");
  pushUndo("showed all 24 hours", async () => {
    for (const role of Object.keys(WK_MARK_NAMES)) {
      const m = was[role] || {};
      if (m.usual) await writeMark(`/api/day-marks/${role}`, "PUT", {
        usual: m.usual
      });
      if (m.gate) await writeMark("/api/settings", "PATCH", {
        [MARK_GATE[role]]: String(m.gate.id)
      });
    }
  });
}

async function moveMark(role, d, time, prev) {
  const path = `/api/day-marks/${role}/days/${d}`;
  const r = await apiSendData(path, time ? "PUT" : "DELETE", time ? {
    time: time
  } : undefined);
  if (r.ok) {
    pushUndo(`moved your ${WK_MARK_NAMES[role].toLowerCase()}`, async () => {
      const back = await apiSendData(path, prev.moved ? "PUT" : "DELETE", prev.moved ? {
        time: clockHHMM(prev.minute)
      } : undefined);
      if (!back.ok) toast(back.data.error || "Could not undo that");
      await reloadCalGates(d);
    });
  } else toast(r.data.error || "Could not move it");
  await reloadCalGates(d);
}

function initMarkDrag(handle, role, m, d, geo, place) {
  const [lo, hi] = role === "wake" ? [ 0, DAY_MIN - 5 ] : [ DAY_MIN / 2, DAY_MIN * 1.5 - 5 ];
  dragMark(handle, WK_MARK_NAMES[role], m.minute, geo, place, {
    lo: Math.min(0, lo - m.minute),
    hi: Math.max(0, hi - m.minute),
    drop: delta => moveMark(role, d, clockHHMM(m.minute + delta), m)
  });
}

registerObjectVerbs("calendar-mark", (kind, role, el) => {
  const col = kind === "mark" && el.closest("#cal-week [data-date]");
  const m = col && wkMarks(col.dataset.date)[role];
  if (!m || m.by !== "marker") return [];
  const d = col.dataset.date, time = clockHHMM(m.minute), day = weekdayOf(new Date(d + "T12:00:00"));
  const usual = days => async () => {
    if (await setUsualMark(role, time, days) && m.moved) await reloadCalGates(d);
  };
  return [ m.moved && {
    label: "Back to the usual time",
    run: () => moveMark(role, d, null, m)
  }, m.moved && {
    label: `Make ${hhmmToAmPm(time)} usual, every day`,
    run: usual()
  }, m.moved && {
    label: `Make ${hhmmToAmPm(time)} usual on ${day.long}s`,
    run: usual([ jsDateToDayOfWeek(new Date(d + "T12:00:00")) ])
  } ].filter(Boolean);
});
