function openGoogleCalendar() {
  const api = window.pywebview && window.pywebview.api;
  if (api && api.gcal_show) api.gcal_show(); else window.open("https://calendar.google.com/calendar/r", "_blank", "noopener");
}

async function reloadGcal() {
  state.gcalEvents = await fetch("/api/gcal").then(r => r.json()).catch(() => state.gcalEvents);
  renderTimeline();
  renderEngage();
}

function occasionFor(list, summary) {
  const s = (summary || "").toLowerCase();
  return (list || []).find(o => (o.match_text || "").trim() && s.includes(o.match_text.trim().toLowerCase())) || null;
}

async function openOccasionFor(summary) {
  state.occasions = await apiGet("/api/occasions", []);
  openSeSheet("occasion", occasionFor(state.occasions, summary), null, {
    name: summary,
    match: summary
  });
}

async function clarifyOccasionItem(occ, it, values) {
  const error = await SETTINGS_SHEETS.occasion.submit(values, occ);
  if (error) {
    seSheetRefuse(error);
    return;
  }
  const at = popPress.at;
  closeSeSheet();
  openClarifyForOccasion(occ, it, async () => {
    await occasionsChanged();
    popPress.at = at;
    const again = state.occasions.find(o => o.id === occ.id);
    if (again) openSeSheet("occasion", again);
  });
}

async function occasionsChanged() {
  await refreshBeOccasions();
  refreshEngage();
}

const entrySheet = {
  open: false,
  spec: null
};

function openEntrySheet(spec) {
  const date = spec.when.date || "";
  Object.assign(entrySheet, {
    open: true,
    spec: spec,
    when: {
      date: date,
      month: (date || wallDay()).slice(0, 7),
      time: spec.when.minute != null ? clockHHMM(spec.when.minute) : ""
    }
  });
  renderEntrySheet();
}

function closeEntrySheet() {
  entrySheet.open = false;
  entrySheet.spec = null;
  hideSheet("en-sheet");
}

defineSheet("en-sheet", {
  rank: 52,
  isOpen: () => entrySheet.open,
  close: closeEntrySheet
});

function renderEntrySheet() {
  const sheet = document.getElementById("en-sheet"), spec = entrySheet.spec;
  showSheet("en-sheet");
  const w = entrySheet.when;
  const today = wallDay();
  const first = w.month + "-01";
  const lead = jsDateToDayOfWeek(new Date(first + "T12:00:00"));
  const [y, m] = w.month.split("-").map(Number);
  const weeks = Math.ceil((lead + new Date(y, m, 0).getDate()) / 7);
  const cells = [];
  for (let n = 0; n < weeks * 7; n++) cells.push(localDatePlusDays(first, n - lead));
  const monthName = new Date(first + "T12:00:00").toLocaleDateString("en-US", {
    month: "long",
    year: "numeric"
  });
  const picked = w.date ? mapDay(w.date, {
    weekday: "long"
  }) : "No date";
  sheet.innerHTML = `\n    <div class="cl-head">\n      <span class="cl-eyebrow">${escHtml(spec.title)}</span>\n      <span class="cl-spacer"></span>\n      <button class="modal-close-btn" id="en-close">✕</button>\n    </div>\n    <div class="enw-picked">${escHtml(picked)}</div>\n    ${dateNavHtml({
    cls: "enw-nav",
    unit: "month",
    prev: 'data-enw-month="-1"',
    next: 'data-enw-month="1"',
    label: `<span class="enw-month">${escHtml(monthName)}</span>`
  })}\n    <div class="enw-grid">\n      ${""}\n      ${WEEKDAYS.map(w => `<span class="enw-dow">${w.name}</span>`).join("")}\n      ${cells.map(d => `<button class="enw-day${d.slice(0, 7) !== w.month ? " enw-out" : ""}${d === today ? " enw-today" : ""}${d === w.date ? " enw-on" : ""}" data-enw-day="${d}"\n        >${Number(d.slice(8))}</button>`).join("")}\n    </div>\n    <div class="cl-row">\n      <button class="cl-pill" data-enw-day="${today}">Today</button>\n      <button class="cl-pill" data-enw-day="${localDatePlusDays(today, 1)}">Tomorrow</button>\n      <button class="cl-pill" data-enw-day="${localDatePlusDays(today, 7)}">+1 week</button>\n      <button class="cl-pill" data-enw-day="">Clear</button>\n    </div>\n    ${spec.when.withTime ? `\n    <div class="cl-sec"><span class="cl-label">Time</span>\n      <span class="cl-hint">optional — a time also puts it on that day's schedule</span></div>\n    <div class="cl-action-wrap">\n      <input type="text" class="cl-action" id="enw-time" inputmode="numeric"\n        placeholder="e.g. 9:30, 14:00, 7pm" autocomplete="off" value="${escHtml(w.time)}">\n    </div>` : ""}\n    <div class="cl-row">\n      <button class="cl-pill" id="en-add">Save</button>\n      <button class="cl-pill" id="en-done">Cancel</button>\n    </div>`;
  const timeEl = sheet.querySelector("#enw-time");
  const refocus = () => {
    renderEntrySheet();
    document.getElementById("en-sheet").focus();
  };
  const setDay = d => {
    w.date = d;
    if (d) w.month = d.slice(0, 7);
    refocus();
  };
  const save = async () => {
    let minute = null;
    if (timeEl && timeEl.value.trim()) {
      minute = parseClockText(timeEl.value);
      if (minute == null) {
        toast("A time looks like 9:30, 14:00 or 7pm");
        return;
      }
      if (!w.date) {
        toast("Pick a day for that time");
        return;
      }
    }
    closeEntrySheet();
    await spec.save({
      date: w.date,
      minute: minute
    });
  };
  sheet.querySelectorAll("[data-enw-day]").forEach(b => b.addEventListener("click", () => setDay(b.dataset.enwDay)));
  sheet.querySelectorAll("[data-enw-month]").forEach(b => b.addEventListener("click", () => {
    const d = new Date(w.month + "-15T12:00:00");
    d.setMonth(d.getMonth() + Number(b.dataset.enwMonth));
    w.month = formatDateYMD(d).slice(0, 7);
    refocus();
  }));
  if (timeEl) timeEl.addEventListener("input", () => {
    w.time = timeEl.value;
  });
  sheet.querySelector("#en-close").addEventListener("click", closeEntrySheet);
  sheet.querySelector("#en-done").addEventListener("click", closeEntrySheet);
  sheet.querySelector("#en-add").addEventListener("click", save);
  sheet.tabIndex = -1;
  sheet.focus();
}

document.getElementById("en-sheet").addEventListener("keydown", e => {
  if (!entrySheet.open) return;
  const w = entrySheet.when;
  const sheet = e.currentTarget;
  if (e.key === "Escape") {
    e.stopPropagation();
    closeEntrySheet();
    return;
  }
  if (e.key === "Enter") {
    e.preventDefault();
    e.stopPropagation();
    sheet.querySelector("#en-add").click();
    return;
  }
  if (e.target.id === "enw-time") return;
  const step = {
    ArrowLeft: -1,
    ArrowRight: 1,
    ArrowUp: -7,
    ArrowDown: 7
  }[e.key];
  if (!step) return;
  e.preventDefault();
  e.stopPropagation();
  const d = localDatePlusDays(w.date || wallDay(), w.date ? step : 0);
  w.date = d;
  w.month = d.slice(0, 7);
  renderEntrySheet();
  sheet.focus();
});

function parseClockText(text) {
  const m = String(text).trim().toLowerCase().match(/^(\d{1,2})(?::?(\d{2}))?\s*(am?|pm?)?$/);
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  if (m[3]) {
    if (h < 1 || h > 12) return null;
    h = h % 12 + (m[3][0] === "p" ? 12 : 0);
  }
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}
