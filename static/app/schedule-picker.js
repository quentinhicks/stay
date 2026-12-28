async function renderSchedules() {
  const el = document.getElementById("be-times-section");
  if (!el) return;
  state.schedules = await fetch(`/api/schedules?date=${wallDay()}`).then(r => r.json()).catch(() => state.schedules || []);
  const all = state.schedules || [];
  const schedules = all.filter(s => s.kind !== "rule");
  const rules = all.filter(s => s.kind === "rule");
  beCounts.times = all.length;
  el.innerHTML = `\n    <div class="be-sub-head">Schedules</div>\n    <div class="be-list" id="be-sched-list">\n      ${schedules.map(s => beRow({
    id: s.uid,
    name: s.title,
    meta: scheduleReachLine(s),
    badge: s.due ? "today" : ""
  })).join("")}${beAddRow("New schedule")}\n    </div>\n    <div class="be-sub-head">Rules</div>\n    <div class="be-list" id="be-rule-list">\n      ${rules.map(s => beRow({
    id: s.uid,
    name: s.title,
    meta: scheduleReachLine(s),
    badge: s.due ? "today" : ""
  })).join("")}${beAddRow("New rule")}\n    </div>`;
  wireScheduleList(document.getElementById("be-sched-list"), all, "schedule");
  wireScheduleList(document.getElementById("be-rule-list"), all, "rule");
}

function scheduleReachLine(s) {
  const bits = [];
  if (s.kind === "derived") {
    const target = (state.schedules || []).find(x => x.uid === (s.follows || {}).source);
    bits.push(`Follows ${(target || {}).title || "its own unnamed hours"}`);
  } else if (s.kind === "schedule") {
    bits.push(plural((s.entries || []).length, "rule"));
  } else {
    bits.push(s.label || "");
  }
  const reach = s.reach || {
    total: 0,
    in_schedules: [],
    followed_by: [],
    holders: []
  };
  const held = [];
  if (s.kind === "rule" && reach.in_schedules.length) {
    held.push("In " + reach.in_schedules.map(x => x.title).join(", "));
  }
  if (reach.followed_by.length) {
    held.push(`${plural(reach.followed_by.length, "schedule")} follow${reach.followed_by.length === 1 ? "s" : ""} it`);
  }
  reach.holders.forEach(h => held.push(`#${h.name}`));
  bits.push(held.length ? held.join(" · ") : "unused");
  return bits.filter(Boolean).join(" · ");
}

function wireScheduleList(el, all, kind) {
  if (!el) return;
  el.querySelectorAll("[data-row]").forEach(btn => {
    const src = all.find(s => s.uid === btn.dataset.row);
    if (src) btn.addEventListener("click", () => openPicker({
      source: src
    }));
  });
  const add = el.querySelector("[data-add]");
  if (add) add.addEventListener("click", () => openPicker({
    wantSchedule: kind === "schedule",
    wantName: true
  }));
}

const DURATIONS = [ [ "PT5M", "5 min" ], [ "PT10M", "10 min" ], [ "PT15M", "15 min" ], [ "PT20M", "20 min" ], [ "PT30M", "30 min" ], [ "PT45M", "45 min" ], [ "PT1H", "1 hr" ], [ "PT1H30M", "1 hr 30" ], [ "PT2H", "2 hr" ], [ "PT2H30M", "2 hr 30" ], [ "PT3H", "3 hr" ], [ "PT3H30M", "3 hr 30" ], [ "PT4H", "4 hr" ], [ "PT5H", "5 hr" ], [ "PT6H", "6 hr" ], [ "PT8H", "8 hr" ], [ "PT10H", "10 hr" ], [ "PT12H", "12 hr" ], [ "P1D", "all day" ], [ "", "no duration" ] ];

const FREQS = [ [ "daily", "day" ], [ "weekly", "week" ], [ "monthly", "month" ], [ "yearly", "year" ] ];

const MONTH_MODES = [ [ "date", "a day of the month" ], [ "nth", "an nth weekday" ] ];

const NTHS = [ [ 1, "1st" ], [ 2, "2nd" ], [ 3, "3rd" ], [ 4, "4th" ], [ -1, "last" ] ];

const OPENS = [ [ "-PT8H|start", "8 hr before it starts" ], [ "-PT6H|start", "6 hr before it starts" ], [ "-PT4H|start", "4 hr before it starts" ], [ "-PT3H|start", "3 hr before it starts" ], [ "-PT2H|start", "2 hr before it starts" ], [ "-PT1H30M|start", "1 hr 30 before it starts" ], [ "-PT1H|start", "1 hr before it starts" ], [ "-PT45M|start", "45 min before it starts" ], [ "-PT30M|start", "30 min before it starts" ], [ "-PT15M|start", "15 min before it starts" ], [ "PT0S|start", "when it starts" ], [ "PT0S|end", "when it ends" ], [ "PT15M|end", "15 min after it ends" ], [ "PT30M|end", "30 min after it ends" ], [ "PT45M|end", "45 min after it ends" ], [ "PT1H|end", "1 hr after it ends" ], [ "PT1H30M|end", "1 hr 30 after it ends" ], [ "PT2H|end", "2 hr after it ends" ], [ "PT3H|end", "3 hr after it ends" ], [ "PT4H|end", "4 hr after it ends" ], [ "PT6H|end", "6 hr after it ends" ] ];

const EXTENTS = [ [ "until-source-start", "until it starts" ], [ "until-source-end", "until it ends" ], [ "same-as-source", "as long as it runs" ], [ "PT15M", "for 15 min" ], [ "PT30M", "for 30 min" ], [ "PT45M", "for 45 min" ], [ "PT1H", "for 1 hr" ], [ "PT1H30M", "for 1 hr 30" ], [ "PT2H", "for 2 hr" ], [ "PT3H", "for 3 hr" ], [ "PT4H", "for 4 hr" ], [ "PT5H", "for 5 hr" ], [ "PT6H", "for 6 hr" ], [ "PT8H", "for 8 hr" ], [ "PT10H", "for 10 hr" ], [ "PT12H", "for 12 hr" ], [ "PT16H", "for 16 hr" ], [ "P1D", "for 24 hr" ] ];

const ONLY_ON = [ [ "", "every day it runs" ], [ "mo,tu,we,th,fr", "weekdays only" ], [ "sa,su", "weekends only" ] ];

function isoHuman(iso) {
  if (!iso) return "no duration";
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(iso);
  if (!m) return iso;
  const [, d, h, min] = m.map(x => x ? Number(x) : 0);
  if (d && !h && !min) return `${d} day${d === 1 ? "" : "s"}`;
  const bits = [];
  if (d) bits.push(`${d}d`);
  if (h) bits.push(`${h} hr`);
  if (min) bits.push(h ? String(min) : `${min} min`);
  return bits.join(" ") || "0 min";
}

function durationOptions(current) {
  const opts = DURATIONS.map(([v, l]) => [ v, v ? `for ${l}` : l ]);
  if (current && !DURATIONS.some(([v]) => v === current)) {
    opts.unshift([ current, `for ${isoHuman(current)}` ]);
  }
  return opts;
}

function spOptionsWith(options, value, label) {
  if (value == null || value === "") return options;
  if (options.some(([v]) => String(v) === String(value))) return options;
  return [ [ value, label(value) ], ...options ];
}

function opensLabel(value) {
  const [offset, rel] = String(value).split("|");
  const anchor = rel === "end" ? "it ends" : "it starts";
  if (!offset || offset === "PT0S") return `when ${anchor}`;
  const neg = offset.startsWith("-");
  return `${isoHuman(offset.replace(/^-/, ""))} ${neg ? "before" : "after"} ${anchor}`;
}

function extentLabel(value) {
  return /^P/.test(String(value)) ? `for ${isoHuman(value)}` : String(value);
}

const SP_DAYS = WEEKDAYS.map(w => w.nday);

const spDayName = d => (WEEKDAYS[SP_DAYS.indexOf(d)] || {}).name;

const DAY_PRESETS = [ [ "mo,tu,we,th,fr", "Mon – Fri" ], [ "sa,su", "Weekends" ], [ "mo,tu,we,th,fr,sa,su", "Every day" ] ];

const pickerView = {
  open: false,
  uid: null,
  draft: null,
  error: null,
  dayMenu: null
};

function blankRule() {
  return {
    uid: null,
    frequency: "weekly",
    interval: 1,
    days: [ weekdayOf(new Date).nday ],
    monthMode: "date",
    monthDay: (new Date).getDate(),
    nth: 1,
    nthDay: "mo",
    skip: "omit",
    firstDayOfWeek: "mo",
    at: "09:00",
    duration: "PT1H",
    anchor: wallDay()
  };
}

function draftFromSource(src) {
  const byUid = uid => (state.schedules || []).find(s => s.uid === uid) || (state.allSources || []).find(s => s.uid === uid);
  const readRule = s => {
    const r = (s.recurrenceRules || [])[0] || {};
    const at = (s.start || "").slice(11, 16) || "09:00";
    const days = (r.byDay || []).filter(d => !d.nthOfPeriod).map(d => d.day);
    const nthEntry = (r.byDay || []).find(d => d.nthOfPeriod);
    return {
      uid: s.uid,
      frequency: r.frequency || "weekly",
      interval: r.interval || 1,
      days: days.length ? days : [ SP_DAYS[0] ],
      monthMode: nthEntry ? "nth" : "date",
      monthDay: (r.byMonthDay || [])[0] || 1,
      nth: nthEntry ? nthEntry.nthOfPeriod : 1,
      nthDay: nthEntry ? nthEntry.day : "mo",
      skip: r.skip || "omit",
      firstDayOfWeek: r.firstDayOfWeek || "mo",
      at: at,
      duration: s.duration || "",
      anchor: (s.start || "").slice(0, 10) || wallDay()
    };
  };
  const members = src.kind === "schedule" ? (src.entries || []).map(byUid).filter(Boolean).map(readRule) : [];
  return {
    title: src.title || "",
    follows: src.kind === "derived" ? {
      ...src.follows || {}
    } : null,
    lastFollows: null,
    rules: src.kind === "schedule" ? members.length ? members : [ blankRule() ] : [ readRule(src) ],
    removed: [],
    ends: src.ends || null,
    reach: src.reach || null
  };
}

async function openPicker(opts) {
  state.allSources = await fetch("/api/schedules?unnamed=1").then(r => r.json()).catch(() => []);
  const src = opts.source || (opts.sourceUid ? (state.allSources || []).find(x => x.uid === opts.sourceUid) : null);
  pickerView.open = true;
  pickerView.noFollows = !!opts.noFollows;
  pickerView.onSaved = opts.onSaved || null;
  pickerView.uid = src ? src.uid : null;
  pickerView.error = null;
  pickerView.dayMenu = null;
  pickerView.draft = src ? draftFromSource(src) : {
    title: "",
    follows: null,
    lastFollows: null,
    rules: [ blankRule() ],
    removed: [],
    ends: null,
    reach: null
  };
  pickerView.wantName = !opts.onSaved && (!!opts.wantName || !!opts.wantSchedule || !!(src && (src.kind !== "rule" || src.title)));
  showSheet("sp-sheet");
  renderPicker();
}

function closePicker() {
  pickerView.open = false;
  pickerView.draft = null;
  hideSheet("sp-sheet");
}

defineSheet("sp-sheet", {
  rank: -10,
  isOpen: () => pickerView.open,
  close: closePicker
});

function pickerKind() {
  const d = pickerView.draft;
  if (d.follows) return "derived";
  return d.rules.length > 1 ? "schedule" : "rule";
}

function spSelect(key, options, value, extra) {
  return `<select class="sp-input" data-sp="${key}"${extra || ""}>${options.map(([v, label]) => `<option value="${escHtml(String(v))}"${String(v) === String(value) ? " selected" : ""}>${escHtml(label)}</option>`).join("")}</select>`;
}

function dayLabel(days) {
  const preset = DAY_PRESETS.find(([v]) => v === days.slice().sort((a, b) => SP_DAYS.indexOf(a) - SP_DAYS.indexOf(b)).join(","));
  if (preset) return preset[1];
  if (!days.length) return "no days chosen";
  return days.slice().sort((a, b) => SP_DAYS.indexOf(a) - SP_DAYS.indexOf(b)).map(spDayName).join(", ");
}

function dayControl(idx, days) {
  const open = pickerView.dayMenu === idx;
  return `<button type="button" class="sp-input sp-drop${days.length ? "" : " sp-bad"}"\n      data-sp="daymenu" data-idx="${idx}">\n      <span>${escHtml(dayLabel(days))}</span><span class="sp-caret">▾</span></button>\n    ${open ? `<div class="sp-menu" data-idx="${idx}">\n      ${""}\n      ${SP_DAYS.map(d => `<button type="button" class="sp-menu-row${days.includes(d) ? " sp-on" : ""}" data-day="${d}">\n        <span>${spDayName(d)}</span>${days.includes(d) ? "<span>✓</span>" : ""}</button>`).join("")}\n    </div>` : ""}`;
}

function patternRows(rule, idx, compact) {
  const rows = [];
  const label = text => `<span class="sp-label">${text}</span>`;
  if (!compact) {
    rows.push(`<div class="sp-row">${label("Every")}\n      <input class="sp-input sp-num" type="number" min="1" data-sp="interval" data-idx="${idx}"\n        value="${rule.interval}">\n      ${spSelect("frequency", FREQS, rule.frequency, ` data-idx="${idx}"`)}</div>`);
  }
  if (rule.frequency === "weekly" || rule.frequency === "daily" && false) {
    rows.push(`<div class="sp-row">${label("On")}${dayControl(idx, rule.days)}</div>`);
  }
  if (rule.frequency === "monthly" || rule.frequency === "yearly") {
    rows.push(`<div class="sp-row">${label("On")}${spSelect("monthMode", MONTH_MODES, rule.monthMode, ` data-idx="${idx}"`)}</div>`);
    if (rule.monthMode === "date") {
      rows.push(`<div class="sp-row">${label("Day")}\n        <input class="sp-input sp-num" type="number" min="1" max="31" data-sp="monthDay"\n          data-idx="${idx}" value="${rule.monthDay}"></div>`);
      if (Number(rule.monthDay) > 28) {
        rows.push(`<div class="sp-row">${label("Short months")}${spSelect("skip", [ [ "backward", "use the last day" ], [ "omit", "skip the month" ] ], rule.skip, ` data-idx="${idx}"`)}</div>`);
      }
    } else {
      rows.push(`<div class="sp-row">${label("The")}\n        ${spSelect("nth", NTHS, rule.nth, ` data-idx="${idx}"`)}\n        ${spSelect("nthDay", WEEKDAYS.map(w => [ w.nday, w.name ]), rule.nthDay, ` data-idx="${idx}"`)}\n      </div>`);
    }
  }
  if (!compact && rule.frequency === "weekly" && Number(rule.interval) > 1) {
    rows.push(`<div class="sp-row">${label("Week starts")}${spSelect("firstDayOfWeek", WEEKDAYS.map(w => [ w.nday, w.name ]), rule.firstDayOfWeek, ` data-idx="${idx}"`)}</div>`);
  }
  rows.push(`<div class="sp-row">${label("At")}\n    <input class="sp-input sp-time" type="time" data-sp="at" data-idx="${idx}" value="${rule.at}">\n    ${spSelect("duration", durationOptions(rule.duration), rule.duration, ` data-idx="${idx}"`)}</div>`);
  return rows.join("");
}

function renderPicker() {
  const d = pickerView.draft;
  const kind = pickerKind();
  const el = document.getElementById("sp-sheet");
  let body = "";
  if (!pickerView.noFollows) {
    body += `<div class="sp-row"><span class="sp-label">Follows</span>${spSelect("follows", followOptions(), (d.follows || {}).source || "")}</div>`;
  }
  if (pickerView.wantName || d.rules.length > 1) {
    body += `<div class="sp-row"><span class="sp-label">Name</span>\n      <input class="sp-input" data-sp="title" value="${escHtml(d.title)}"\n        placeholder="e.g. Weekday mornings" autocomplete="off"></div>`;
  }
  body += '<div class="sp-rule"></div>';
  if (kind === "derived") {
    const f = d.follows;
    const target = (state.allSources || []).find(s => s.uid === f.source);
    const opensVal = `${f.offset || "PT0S"}|${f.relativeTo || "start"}`;
    const extentVal = f.extent || "until-source-start";
    body += `<div class="sp-row"><span class="sp-label">Opens</span>${spSelect("opens", spOptionsWith(OPENS, opensVal, opensLabel), opensVal)}</div>`;
    body += `<div class="sp-row"><span class="sp-label">Stays open</span>${spSelect("extent", spOptionsWith(EXTENTS, extentVal, extentLabel), extentVal)}</div>`;
    body += `<div class="sp-row"><span class="sp-label">Only on</span>${spSelect("only", ONLY_ON, ((f.only || {}).byDay || []).join(","))}</div>`;
    body += '<div class="sp-rule"></div>';
    body += `<div class="sp-stated"><span class="sp-label">Ends</span>\n      <span>When ${escHtml((target || {}).title || "it")} ends. Skipped days are skipped\n      here too.</span></div>`;
  } else {
    if (d.rules.length === 1) {
      body += patternRows(d.rules[0], 0, false);
      body += `<button type="button" class="sp-add" data-sp="variation">+ Add a variation</button>`;
      body += '<div class="sp-rule"></div>';
      body += endsRadios(d.ends);
    } else {
      d.rules.forEach((rule, i) => {
        body += `<div class="sp-card">\n          <div class="sp-card-head"><span class="sp-card-title">Rule ${i + 1}</span>\n            <button type="button" class="sp-x" data-sp="drop" data-idx="${i}">✕</button></div>\n          ${patternRows(rule, i, true)}\n          ${rule.note ? `<span class="sp-note">${escHtml(rule.note)}</span>` : ""}\n        </div>`;
      });
      body += `<button type="button" class="sp-add" data-sp="variation">+ Add a variation</button>`;
      body += '<div class="sp-rule"></div>';
      body += `<div class="sp-row"><span class="sp-label">Ends</span>${spSelect("endsKind", [ [ "never", "never" ], [ "date", "on a date" ], [ "count", "after N times" ] ], d.ends ? d.ends.date ? "date" : "count" : "never")}\n        <span class="sp-aside">whole set</span></div>`;
      body += endsDetail(d.ends);
    }
  }
  const shared = d.reach && d.reach.total ? `<div class="sp-shared">${escHtml(sharedLine(d.reach))}</div>` : "";
  el.innerHTML = `\n    <div class="se-head"><span class="se-title">Repeats</span>\n      <button class="sp-cancel">Cancel</button></div>\n    <div class="sp-body">${body}</div>\n    <div class="sp-foot">\n      <div class="sp-sentence">${escHtml(describeDraft())}</div>\n      ${shared}\n      ${pickerView.error ? `<div class="se-error">${escHtml(pickerView.error)}</div>` : ""}\n      <div class="sp-actions">\n        ${pickerView.uid ? `<button class="sp-del">Delete</button>` : '<span class="sp-grow"></span>'}\n        <span class="sp-grow"></span>\n        <button class="sp-cancel2">Cancel</button>\n        <button class="sp-done">Done</button>\n      </div>\n    </div>`;
  wirePicker();
}

function sharedLine(reach) {
  const names = [].concat(reach.in_schedules.map(s => `${s.title} (schedule)`)).concat(reach.followed_by.map(s => `${s.title} (follows it)`)).concat(reach.holders.map(h => `#${h.name} (${h.kind})`));
  if (!names.length) return "";
  return `${plural(names.length, "thing")} use${names.length === 1 ? "s" : ""} this: ` + names.join(", ") + ". Saving changes it for all of them.";
}

function endsRadios(ends) {
  const which = !ends ? "never" : ends.date ? "date" : "count";
  const radio = on => `<span class="sp-radio${on ? " sp-on" : ""}"></span>`;
  return `<div class="sp-ends"><span class="sp-label">Ends</span>\n    <button type="button" class="sp-ends-row" data-sp="ends" data-value="never">\n      ${radio(which === "never")}<span>Never</span></button>\n    <button type="button" class="sp-ends-row" data-sp="ends" data-value="date">\n      ${radio(which === "date")}<span class="sp-ends-word">On</span>\n      <input class="sp-input sp-date" type="date" data-sp="endsDate"\n        value="${escHtml((ends || {}).date || "")}"></button>\n    <button type="button" class="sp-ends-row" data-sp="ends" data-value="count">\n      ${radio(which === "count")}<span class="sp-ends-word">After</span>\n      <input class="sp-input sp-num" type="number" min="1" data-sp="endsCount"\n        value="${escHtml(String((ends || {}).count || ""))}" placeholder="13">\n      <span class="sp-aside">times</span></button>\n  </div>`;
}

function endsDetail(ends) {
  if (!ends) return "";
  if (ends.date !== undefined && ends.date !== null) {
    return `<div class="sp-row"><span class="sp-label">On</span>\n      <input class="sp-input sp-date" type="date" data-sp="endsDate"\n        value="${escHtml(ends.date || "")}"></div>`;
  }
  return `<div class="sp-row"><span class="sp-label">After</span>\n    <input class="sp-input sp-num" type="number" min="1" data-sp="endsCount"\n      value="${escHtml(String(ends.count || ""))}"><span class="sp-aside">times</span></div>`;
}

function followOptions() {
  const opts = [ [ "", "nothing — set a pattern" ] ];
  (state.accountabilityNodes || []).forEach(n => {
    if (n.active && n.source_uid && n.source_uid !== pickerView.uid) {
      opts.push([ n.source_uid, `${n.label} (gate)` ]);
    }
  });
  const named = (state.allSources || []).filter(s => s.title && s.uid !== pickerView.uid);
  const groups = [ [ "schedule", "Schedules" ], [ "derived", "Schedules" ], [ "rule", "Rules" ] ];
  const seen = new Set;
  groups.forEach(([kind]) => {
    named.filter(s => s.kind === kind).forEach(s => {
      if (seen.has(s.uid)) return;
      seen.add(s.uid);
      opts.push([ s.uid, s.title ]);
    });
  });
  return opts;
}

function describeDraft() {
  const d = pickerView.draft;
  if (d.follows) {
    const target = (state.allSources || []).find(s => s.uid === d.follows.source);
    const name = (target || {}).title || "it";
    const opens = (OPENS.find(([v]) => v === `${d.follows.offset || "PT0S"}|${d.follows.relativeTo || "start"}`) || [])[1] || "";
    const extent = (EXTENTS.find(([v]) => v === d.follows.extent) || [])[1] || "";
    return `${name}: ${opens}, ${extent}.`;
  }
  const one = r => {
    const bits = [];
    if (Number(r.interval) > 1) bits.push(`every ${r.interval} ${(FREQS.find(([v]) => v === r.frequency) || [])[1]}s`);
    if (r.frequency === "weekly") bits.push(dayLabel(r.days)); else if (r.frequency === "daily" && Number(r.interval) <= 1) bits.push("Every day"); else if (r.frequency === "monthly" || r.frequency === "yearly") {
      bits.push(r.monthMode === "date" ? `the ${r.monthDay}th` : `the ${(NTHS.find(([v]) => String(v) === String(r.nth)) || [])[1]} ${spDayName(r.nthDay)}`);
    }
    bits.push(`at ${r.at}` + (r.duration ? ` for ${isoHuman(r.duration)}` : ""));
    return bits.join(" ");
  };
  let text = one(d.rules[0]);
  if (d.rules.length > 1) text += ", except " + d.rules.slice(1).map(one).join(", ");
  if (d.ends && d.ends.date) text += `, until ${d.ends.date}`;
  if (d.ends && d.ends.count) text += `, ${d.ends.count} times`;
  return text + ".";
}

function wirePicker() {
  const el = document.getElementById("sp-sheet");
  const d = pickerView.draft;
  const rerender = () => renderPicker();
  el.querySelectorAll(".sp-cancel, .sp-cancel2").forEach(b => b.addEventListener("click", closePicker));
  el.querySelector(".sp-done").addEventListener("click", savePicker);
  const del = el.querySelector(".sp-del");
  if (del) del.addEventListener("click", () => deleteFromPicker(del));
  const at = (sel, fn) => el.querySelectorAll(sel).forEach(fn);
  at('[data-sp="follows"]', s => s.addEventListener("change", () => {
    if (s.value) {
      d.follows = d.lastFollows && d.lastFollows.source === s.value ? d.lastFollows : {
        source: s.value,
        relativeTo: "start",
        offset: "-PT1H",
        extent: "until-source-start"
      };
    } else {
      d.lastFollows = d.follows;
      d.follows = null;
    }
    rerender();
  }));
  at('[data-sp="opens"]', s => s.addEventListener("change", () => {
    const [offset, relativeTo] = s.value.split("|");
    d.follows.offset = offset;
    d.follows.relativeTo = relativeTo;
    rerender();
  }));
  at('[data-sp="extent"]', s => s.addEventListener("change", () => {
    d.follows.extent = s.value;
    rerender();
  }));
  at('[data-sp="only"]', s => s.addEventListener("change", () => {
    d.follows.only = s.value ? {
      byDay: s.value.split(",")
    } : null;
    rerender();
  }));
  at('[data-sp="title"]', i => i.addEventListener("input", () => {
    d.title = i.value;
  }));
  [ "interval", "frequency", "monthMode", "monthDay", "nth", "nthDay", "skip", "firstDayOfWeek", "at", "duration" ].forEach(key => {
    at(`[data-sp="${key}"]`, input => {
      const evt = input.tagName === "SELECT" ? "change" : "input";
      input.addEventListener(evt, () => {
        const rule = d.rules[Number(input.dataset.idx) || 0];
        rule[key] = input.value;
        if ([ "frequency", "monthMode", "nth", "nthDay", "skip", "duration" ].includes(key) || key === "interval" && rule.frequency === "weekly" || key === "monthDay" && (Number(input.value) > 28 || Number(input.value) === 28)) {
          rerender();
        } else {
          paintSentence();
        }
      });
    });
  });
  at('[data-sp="daymenu"]', b => b.addEventListener("click", () => {
    const idx = Number(b.dataset.idx);
    pickerView.dayMenu = pickerView.dayMenu === idx ? null : idx;
    rerender();
  }));
  at(".sp-menu", menu => {
    const idx = Number(menu.dataset.idx);
    menu.querySelectorAll("[data-day]").forEach(b => b.addEventListener("click", () => {
      const days = d.rules[idx].days;
      const day = b.dataset.day;
      const at2 = days.indexOf(day);
      if (at2 === -1) days.push(day); else days.splice(at2, 1);
      rerender();
    }));
    menu.querySelectorAll("[data-preset]").forEach(b => b.addEventListener("click", () => {
      d.rules[idx].days = b.dataset.preset.split(",");
      pickerView.dayMenu = null;
      rerender();
    }));
  });
  at('[data-sp="variation"]', b => b.addEventListener("click", () => {
    const base = d.rules[0];
    const taken = new Set(d.rules.flatMap(r => r.days));
    const moved = base.days.length > 1 ? base.days[base.days.length - 1] : null;
    const day = moved || SP_DAYS.find(x => !taken.has(x)) || "we";
    if (moved) base.days = base.days.filter(x => x !== moved);
    d.rules.push({
      ...blankRule(),
      ...base,
      uid: null,
      days: [ day ],
      movedDay: moved,
      note: moved ? `${spDayName(day)} was removed from rule 1.` : null
    });
    pickerView.wantName = true;
    rerender();
  }));
  at('[data-sp="drop"]', b => b.addEventListener("click", () => {
    const idx = Number(b.dataset.idx);
    const [gone] = d.rules.splice(idx, 1);
    if (gone && gone.uid) d.removed.push(gone.uid);
    if (gone && gone.movedDay && d.rules[0] && !d.rules[0].days.includes(gone.movedDay)) {
      d.rules[0].days.push(gone.movedDay);
    }
    if (d.rules.length === 1) d.rules[0].note = null;
    rerender();
  }));
  at('[data-sp="ends"]', b => b.addEventListener("click", e => {
    if (e.target.matches("input")) return;
    const value = b.dataset.value;
    d.ends = value === "never" ? null : value === "date" ? {
      date: (d.ends || {}).date || ""
    } : {
      count: (d.ends || {}).count || 13
    };
    rerender();
  }));
  at('[data-sp="endsKind"]', s => s.addEventListener("change", () => {
    d.ends = s.value === "never" ? null : s.value === "date" ? {
      date: (d.ends || {}).date || ""
    } : {
      count: 13
    };
    rerender();
  }));
  at('[data-sp="endsDate"]', i => i.addEventListener("change", () => {
    d.ends = {
      date: i.value
    };
    paintSentence();
  }));
  at('[data-sp="endsCount"]', i => i.addEventListener("input", () => {
    d.ends = {
      count: Number(i.value) || 1
    };
    paintSentence();
  }));
}

function paintSentence() {
  const el = document.querySelector("#sp-sheet .sp-sentence");
  if (el) el.textContent = describeDraft();
}

function ruleBody(r) {
  const rule = {
    "@type": "RecurrenceRule",
    frequency: r.frequency
  };
  if (Number(r.interval) > 1) rule.interval = Number(r.interval);
  if (r.frequency === "weekly") {
    rule.byDay = r.days.map(day => ({
      "@type": "NDay",
      day: day
    }));
    if (Number(r.interval) > 1) rule.firstDayOfWeek = r.firstDayOfWeek;
  } else if (r.frequency === "monthly" || r.frequency === "yearly") {
    if (r.monthMode === "date") {
      rule.byMonthDay = [ Number(r.monthDay) ];
      if (Number(r.monthDay) > 28) rule.skip = r.skip;
    } else {
      rule.byDay = [ {
        "@type": "NDay",
        day: r.nthDay,
        nthOfPeriod: Number(r.nth)
      } ];
    }
  }
  return {
    start: `${r.anchor}T${r.at}:00`,
    duration: r.duration || null,
    recurrenceRules: [ rule ]
  };
}

async function saveSource(uid, body) {
  const res = uid ? await apiSend(`/api/schedules/${uid}`, "PATCH", body) : await apiSend("/api/schedules", "POST", body);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Could not save.");
  return data;
}

async function savePicker() {
  const d = pickerView.draft;
  const kind = pickerKind();
  pickerView.error = null;
  const bad = d.rules.find(r => r.frequency === "weekly" && !r.days.length);
  if (!d.follows && bad) {
    pickerView.error = "Choose at least one day.";
    toast(pickerView.error);
    renderPicker();
    return;
  }
  const named = (pickerView.wantName || d.rules.length > 1) && !pickerView.onSaved;
  if (named && !d.title.trim()) d.title = describeDraft() || "Untitled";
  const btn = document.querySelector("#sp-sheet .sp-done");
  if (btn) btn.disabled = true;
  const target = pickerView.onSaved ? null : pickerView.uid;
  let saved = null;
  try {
    if (kind === "derived") {
      saved = await saveSource(target, {
        kind: "derived",
        title: d.title || null,
        follows: d.follows,
        entries: null,
        recurrenceRules: null,
        start: null,
        duration: null,
        ends: null
      });
    } else if (kind === "rule") {
      saved = await saveSource(target, {
        kind: "rule",
        title: d.title || null,
        ...ruleBody(d.rules[0]),
        entries: null,
        follows: null,
        ends: d.ends
      });
    } else {
      const entries = [];
      for (const r of d.rules) {
        const body = {
          kind: "rule",
          ...ruleBody(r)
        };
        const keep = pickerView.onSaved ? null : r.uid;
        const member = await saveSource(keep, keep ? body : {
          ...body,
          title: null
        });
        entries.push(member.uid);
      }
      saved = await saveSource(target, {
        kind: "schedule",
        title: d.title.trim(),
        entries: entries,
        ends: d.ends,
        recurrenceRules: null,
        start: null,
        duration: null,
        follows: null
      });
    }
    for (const uid of d.removed) {
      if (pickerView.onSaved) break;
      const src = (state.allSources || []).find(s => s.uid === uid);
      if (src && !src.title) await apiSend(`/api/schedules/${uid}`, "DELETE");
    }
  } catch (e) {
    pickerView.error = e.message;
    toast(e.message);
    renderPicker();
    return;
  }
  if (pickerView.onSaved) {
    const done = pickerView.onSaved;
    closePicker();
    await done(saved.uid, saved);
    return;
  }
  closePicker();
  await renderSchedules();
  renderSettingsIndex();
}

function deleteFromPicker(btn) {
  const d = pickerView.draft;
  const reach = d.reach || {
    total: 0
  };
  const detail = reach.total ? ` ${sharedLine(reach)} Each keeps these hours as its own, unnamed — they simply` + " stop changing together." : "";
  askHere(btn, `Delete "${d.title || "this schedule"}"?${detail}`, "Delete", async () => {
    await apiSend(`/api/schedules/${pickerView.uid}`, "DELETE");
    closePicker();
    await renderSchedules();
    renderSettingsIndex();
  });
}

const ctxSheet = {
  tag: null
};

function closeCtxSheet() {
  ctxSheet.tag = null;
  hideSheet("ctx-sheet");
}

defineSheet("ctx-sheet", {
  rank: 50,
  isOpen: () => !!ctxSheet.tag,
  close: closeCtxSheet
});
