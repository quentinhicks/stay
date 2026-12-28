function habitHealthDot(t) {
  if (t.health == null) return '<span class="gr-hb-dot" style="background:var(--border-soft)" title="fewer than 5 marks in 14 days"></span>';
  return `<span class="gr-hb-dot" style="background:hsl(${Math.round(t.health * 120)},55%,45%)" title="adherence ${Math.round(t.health * 100)}% over 14 days"></span>`;
}

function humanMinutes(m) {
  if (!m) return "";
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h} hr ${r}` : `${h} hr`;
}

const metricsView = {
  all: []
};

async function loadMetrics() {
  metricsView.all = await apiGet("/api/metrics", metricsView.all);
  return metricsView.all;
}

const METRIC_KIND_LABELS = {
  scale: "likert scale",
  count: "count",
  yesno: "yes / no",
  text: "text"
};

function renderMetricsSettings() {
  const el = document.getElementById("be-metrics-list");
  if (!el) return;
  const rows = metricsView.all || [];
  el.innerHTML = rows.map(m => beRow({
    id: m.id,
    name: m.name,
    dim: !m.active,
    meta: metricShape(m),
    sub: (m.steps || []).length ? "asked on " + m.steps.map(s => s.flow_name).join(", ") : "not asked anywhere yet",
    subClass: "",
    badge: m.active ? "" : "paused"
  })).join("") + beAddRow("Add metric");
  wireBeList(el, "metric", rows);
}

function metricShape(m) {
  return (METRIC_KIND_LABELS[m.kind] || m.kind) + (m.kind === "scale" ? ` ${m.scale_min}–${m.scale_max}` : "") + (m.unit ? ` · ${m.unit}` : "") + (m.days_of_week ? " · " + daysWord(m.days_of_week) : "");
}

function daysWord(dow) {
  return [ ...dow ].sort().map(d => (WEEKDAYS[parseInt(d)] || {}).letter || "").join("");
}

async function refreshMetricsSettings() {
  await loadMetrics();
  renderMetricsSettings();
  if (settingsView.section == null) renderSettingsIndex();
}

const trackingView = {
  metrics: [],
  habits: null,
  open: null,
  days: 60,
  day: null
};

async function openTracking() {
  trackingView.open = null;
  await refreshTracking();
}

window.openTracking = openTracking;

async function refreshTracking() {
  trackingView.day = wallDay();
  const day = trackingView.day;
  const [ov, habits, daily] = await Promise.all([ apiGet(`/api/metrics/overview?days=${trackingView.days}&end=${day}`, {
    metrics: trackingView.metrics
  }), apiGet("/api/habits", trackingView.habits), apiGet(`/api/tag-daily?date=${day}`, state.tagDaily) ]);
  trackingView.metrics = ov && ov.metrics || [];
  trackingView.habits = habits;
  if (daily && Array.isArray(daily.tags)) state.tagDaily = daily;
  renderTracking();
  renderToday();
  if (settingsView.section == null) renderSettingsIndex();
}

function todayEntry(m) {
  const es = (m.entries || []).filter(e => e.date === trackingView.day);
  return es.find(e => e.step_id === 0) || es[0] || null;
}

function todayControl(m, e) {
  const btn = (val, label, on) => `<button class="chip chip-sm mx-set${on ? " on" : ""}"` + ` data-metric="${m.id}" data-val="${val}">${escHtml(label)}</button>`;
  if (m.kind === "yesno") {
    return `<span class="mx-yn">${btn("1", "yes", e && e.value_num === 1)}${btn("0", "no", e && e.value_num === 0)}</span>`;
  }
  if (m.kind === "scale") {
    const vals = [];
    for (let v = m.scale_min; v <= m.scale_max; v++) vals.push(v);
    return `<span class="mx-yn">${vals.map(v => btn(String(v), String(v), e && e.value_num === v)).join("")}</span>`;
  }
  if (m.kind === "count") {
    return `<input class="mx-edit mx-num mx-today-in" type="number" data-metric="${m.id}"` + ` value="${e && e.value_num != null ? e.value_num : ""}" placeholder="${escHtml(m.unit || "")}">`;
  }
  return `<textarea class="mx-edit mx-today-in" rows="2" data-metric="${m.id}">${escHtml(e && e.value_text || "")}</textarea>`;
}

function renderToday() {
  const body = document.getElementById("today-body");
  if (!body) return;
  if (body.contains(document.activeElement) && document.activeElement.matches("input, textarea")) return;
  const due = (trackingView.metrics || []).filter(m => m.due);
  const daily = state.tagDaily || {};
  const asked = daily.live || daily.tags || [];
  const ans = daily.answers || {};
  body.innerHTML = `\n    <div class="mx-list">${due.map(m => `\n      <div class="mx-today">\n        <span class="mx-name">${escHtml(m.name)}</span>\n        ${m.prompt ? `<span class="mx-meta">${escHtml(m.prompt)}</span>` : ""}\n        ${todayControl(m, todayEntry(m))}\n      </div>`).join("") || emptyHtml("Nothing is asked today. The questions are written in Settings → Metrics.")}\n    </div>\n    ${asked.length ? `<div class="mx-sec">Today's contexts</div>\n      <div class="mx-list">${asked.map(t => `\n        <div class="mx-today">\n          <span class="mx-name">${escHtml(t)}</span>\n          <span class="mx-yn">${[ [ true, "today" ], [ false, "not today" ] ].map(([v, label]) => `<button class="chip chip-sm mx-set${ans[t] === v ? " on" : ""}" data-tag="${escHtml(t)}"` + ` data-val="${v ? 1 : 0}">${label}</button>`).join("")}</span>\n        </div>`).join("")}</div>` : ""}`;
  const save = async (id, value) => {
    const m = trackingView.metrics.find(x => x.id === id);
    const e = m && todayEntry(m);
    const res = await apiSend("/api/metrics/entry", "PUT", {
      date: trackingView.day,
      metric_id: id,
      step_id: e ? e.step_id : 0,
      value: value
    });
    if (!res.ok) {
      toast("Could not save that answer");
      return;
    }
    await refreshTracking();
  };
  body.querySelectorAll(".mx-set[data-metric]").forEach(b => b.addEventListener("click", () => save(parseInt(b.dataset.metric), b.classList.contains("on") ? null : b.dataset.val)));
  body.querySelectorAll(".mx-today-in").forEach(el => el.addEventListener("change", () => {
    el.blur();
    save(parseInt(el.dataset.metric), el.value);
  }));
  body.querySelectorAll(".mx-set[data-tag]").forEach(b => b.addEventListener("click", async () => {
    const applies = b.classList.contains("on") ? null : b.dataset.val === "1";
    const res = await apiSend("/api/tag-daily/answer", "POST", {
      tag: b.dataset.tag,
      date: trackingView.day,
      applies: applies
    });
    if (!res.ok) {
      toast("Could not save that answer");
      return;
    }
    await refreshTracking();
  }));
}

function metricValueText(m, e) {
  if (!e) return "";
  if (m.kind === "text") return e.value_text || "";
  if (m.kind === "yesno") return e.value_num ? "yes" : "no";
  const n = e.value_num;
  const shown = Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10);
  return m.kind === "scale" ? `${shown}/${m.scale_max}` : `${shown}${m.unit ? " " + m.unit : ""}`;
}

function metricSpark(m) {
  const pts = m.entries.filter(e => e.value_num != null);
  if (pts.length < 2) return "";
  const vals = pts.map(e => e.value_num);
  const lo = m.kind === "scale" ? m.scale_min : Math.min(...vals);
  const hi = m.kind === "scale" ? m.scale_max : Math.max(...vals);
  const span = hi - lo || 1;
  const W = 72, H = 20;
  const d = pts.map((e, i) => {
    const x = i / (pts.length - 1) * W;
    const y = H - (e.value_num - lo) / span * H;
    return `${x.toFixed(1)},${Math.max(1, Math.min(H - 1, y)).toFixed(1)}`;
  }).join(" ");
  return `<svg class="mx-spark" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"` + ` fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">` + `<polyline points="${d}" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
}

function renderTracking() {
  const body = document.getElementById("tracking-body");
  if (!body) return;
  if (trackingView.open) {
    renderMetricDetail(body);
    return;
  }
  const rows = trackingView.metrics.map(m => {
    const last = m.last;
    const recentText = m.kind === "text" ? m.entries.slice(-2).reverse().map(e => `<span class="mx-quote">${escHtml((e.value_text || "").slice(0, 90))}</span>`).join("") : "";
    return `<button class="mx-row" data-metric="${m.id}" data-obj="metric:${m.id}">\n      <span class="mx-top">\n        <span class="mx-name">${escHtml(m.name)}</span>\n        <span class="mx-right">${metricSpark(m)}${m.kind === "text" ? "" : `<span class="mx-last">${last ? escHtml(metricValueText(m, last)) : "—"}</span>`}</span>\n      </span>\n      <span class="mx-meta">${escHtml(m.kind)}${m.answered ? ` · ${m.answered} day${m.answered === 1 ? "" : "s"}${last ? ` · last ${escHtml(last.date)}` : ""}` : " · not answered yet"}</span>\n      ${recentText}\n    </button>`;
  }).join("");
  body.innerHTML = `\n    <div class="mx-list">${rows || `<div class="empty">No metrics yet — Settings → ` + `Metrics is where the questions are written.</div>`}</div>\n    <div class="mx-sec">Habits and experiments</div>\n    <div id="tracking-habit"></div>`;
  renderHabitPanel(trackingView.habits);
  body.querySelectorAll("[data-metric]").forEach(el => el.addEventListener("click", () => {
    trackingView.open = parseInt(el.dataset.metric);
    renderTracking();
  }));
}

function renderMetricDetail(body) {
  const m = trackingView.metrics.find(x => x.id === trackingView.open);
  if (!m) {
    trackingView.open = null;
    renderTracking();
    return;
  }
  const entries = m.entries.slice().reverse();
  const stepName = id => {
    const s = (m.steps || []).find(x => x.step_id === id);
    if (s) return s.flow_name;
    return id === 0 ? "nightly journal" : "";
  };
  const control = e => {
    if (m.kind === "text") {
      return `<textarea class="mx-edit" rows="2" data-date="${e.date}"` + ` data-step="${e.step_id}">${escHtml(e.value_text || "")}</textarea>`;
    }
    if (m.kind === "yesno") {
      return `<span class="mx-yn">${[ "1", "0" ].map(v => `<button class="chip chip-sm mx-set${String(e.value_num) === v ? " on" : ""}"` + ` data-date="${e.date}" data-step="${e.step_id}" data-val="${v}">` + `${v === "1" ? "yes" : "no"}</button>`).join("")}</span>`;
    }
    return `<input class="mx-edit mx-num" type="number" data-date="${e.date}"` + ` data-step="${e.step_id}" value="${e.value_num == null ? "" : e.value_num}"` + `${m.kind === "scale" ? ` min="${m.scale_min}" max="${m.scale_max}"` : ""}>`;
  };
  body.innerHTML = `\n    <div class="mx-detail-bar">\n      <button class="log-back-btn" id="mx-back">‹ All metrics</button>\n      <span class="mx-name">${escHtml(m.name)}</span>\n      <span class="mx-meta">${escHtml(m.prompt || "")}</span>\n    </div>\n    ${entries.map(e => `\n      <div class="mx-day">\n        <span class="mx-day-date">${escHtml(e.date)}</span>\n        ${control(e)}\n        <span class="mx-day-step">${escHtml(stepName(e.step_id))}</span>\n      </div>`).join("") || emptyHtml("Nothing answered in this window yet.")}`;
  document.getElementById("mx-back").addEventListener("click", () => {
    trackingView.open = null;
    renderTracking();
  });
  const save = async (date, stepId, value) => {
    const res = await apiSend("/api/metrics/entry", "PUT", {
      date: date,
      metric_id: m.id,
      step_id: stepId,
      value: value
    });
    if (!res.ok) {
      toast("Could not save that answer");
      return;
    }
    await refreshTracking();
  };
  body.querySelectorAll(".mx-edit").forEach(el => el.addEventListener("change", () => save(el.dataset.date, parseInt(el.dataset.step), el.value)));
  body.querySelectorAll(".mx-set").forEach(el => el.addEventListener("click", () => save(el.dataset.date, parseInt(el.dataset.step), el.dataset.val)));
}

function renderHabitPanel(hb) {
  const el = document.getElementById("tracking-habit");
  if (!el) return;
  if (!hb) {
    el.innerHTML = emptyHtml("Habits unavailable.");
    return;
  }
  trackingView.habits = hb;
  const ex = hb.experiments || {};
  const rows = [];
  if (ex.running) {
    rows.push(`<div class="jh-row"><span class="jh-label">experiment</span>\n      ${escHtml(ex.running.content)} <span class="jh-since">since ${escHtml(ex.running.started_on)}</span>\n      <button class="cl-pill" id="jh-resolve">end it</button></div>`);
  } else {
    rows.push(`<div class="jh-row"><span class="jh-label">experiment</span>\n      <input type="text" id="jh-exp-new" class="gr-ht-input"\n        placeholder="what you are trying">\n      <button class="cl-pill" id="jh-exp-start">start</button></div>`);
  }
  (ex.awaiting || []).forEach(e => rows.push(`<div class="jh-row"><span class="jh-label">resolved</span>\n      ${escHtml(e.content)} <span class="jh-since">awaits the weekly review</span></div>`));
  (hb.forming || []).forEach(h => rows.push(`<div class="jh-row">${habitHealthDot(h.tally)} ${escHtml(h.content)}\n      <span class="jh-since">forming since ${escHtml(h.started_on)}${h.suggest ? " · mostly automatic — review will offer graduation" : ""}</span></div>`));
  (hb.ledger || []).forEach(h => rows.push(`<div class="jh-row jh-done"><span class="jh-label">${h.status === "graduated" ? "✓" : "✗"}</span>\n      ${escHtml(h.content)}${h.verdict ? ` <span class="jh-since">— ${escHtml(h.verdict)}</span>` : ""}</div>`));
  (hb.legacy || []).forEach(w => rows.push(`<div class="jh-row jh-legacy">${escHtml(w.habit)}\n      <span class="jh-since">week of ${escHtml(w.week_start_date)} (pre-ledger)</span></div>`));
  el.innerHTML = rows.join("");
  const start = el.querySelector("#jh-exp-start");
  if (start) start.addEventListener("click", async () => {
    const content = el.querySelector("#jh-exp-new").value.trim();
    if (!content) return;
    const res = await apiSend("/api/habit-experiments", "POST", {
      content: content
    });
    if (!res.ok) {
      toast((await res.json()).error || "could not start");
      return;
    }
    renderHabitPanel(await fetch("/api/habits").then(r => r.json()));
  });
  const resolve = el.querySelector("#jh-resolve");
  if (resolve) resolve.addEventListener("click", () => endExperimentSheet(ex.running, wallDay(), async () => renderHabitPanel(await fetch("/api/habits").then(r => r.json()))));
}
