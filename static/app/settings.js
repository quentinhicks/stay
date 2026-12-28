const BLOCK_COLORS = [ "#d9a3a8", "#d9b48f", "#d8cb96", "#adc9a0", "#93cbb4", "#8fc6cf", "#98b9dd", "#a9a9dd", "#c3a6d8", "#d5a3c8" ];

const settingsView = {
  section: null
};

const SETTINGS_WIDE = window.matchMedia("(min-width: 900px)");

const beCounts = {};

const METRICS_SHOWN = false;

const SETTINGS_SECTIONS = [ {
  key: "help",
  name: "Help",
  group: "Help",
  desc: "What each part does, and a tour of it.",
  summary: () => ""
}, {
  key: "today",
  name: "Today",
  group: "You",
  show: () => METRICS_SHOWN,
  desc: "Today's answers: your metrics, the journal, and the context questions. " + "Tap an answer again to clear it.",
  summary: () => {
    const due = (trackingView.metrics || []).filter(m => m.due);
    const done = due.filter(m => todayEntry(m)).length;
    return due.length ? `${done}/${due.length} answered` : "";
  }
}, {
  key: "tracking",
  name: "Tracking",
  group: "You",
  show: () => METRICS_SHOWN,
  desc: "What your metrics have said, habits and experiments.",
  summary: () => plural((trackingView.metrics || []).filter(m => m.answered).length, "metric")
}, {
  key: "blocks",
  name: "Blocks",
  group: "Your week",
  desc: "Recurring windows the day is built around.",
  summary: () => `${beCounts.blocks || 0} set`
}, {
  key: "times",
  name: "Times",
  group: "Your week",
  desc: "Rules are single patterns. Schedules gather rules, or follow something else.",
  summary: () => plural(beCounts.times, "schedule")
}, {
  key: "recurring",
  name: "Recurring",
  group: "Your week",
  desc: "Tasks and projects that come back on a schedule.",
  summary: () => plural(beCounts.recurring, "task")
}, {
  key: "occasions",
  name: "Occasions",
  group: "Your week",
  desc: "Actions that arrive with a kind of calendar event.",
  summary: () => plural(beCounts.occasions, "occasion")
}, {
  key: "areas",
  name: "Areas",
  group: "Where and what",
  desc: "The areas of your life.",
  summary: () => String(beCounts.areas || 0)
}, {
  key: "locations",
  name: "Locations",
  group: "Where and what",
  desc: "Places a gate or a context tag can be pinned to.",
  summary: () => String(beCounts.locations || 0)
}, {
  key: "qr",
  name: "Gates",
  group: "Where and what",
  desc: "Every gate: its settings, the day, the money and the record.",
  summary: () => plural(beCounts.qr, "gate")
}, {
  key: "metrics",
  name: "Metrics",
  group: "Where and what",
  show: () => METRICS_SHOWN,
  desc: "The questions you track about yourself. Answered in Today, read back in Tracking.",
  summary: () => plural((metricsView.all || []).filter(m => m.active).length, "metric")
}, {
  key: "calendars",
  name: "Calendars",
  group: "App",
  desc: "iCal feeds drawn on the timeline.",
  summary: () => `${beCounts.calendars || 0} connected`
}, {
  key: "config",
  name: "Connections",
  group: "App",
  desc: "Accounts, keys and paths the app talks to the outside world with. " + "Stored in config.json on the server, never in the database.",
  summary: () => `${configView.rows.filter(r => r.secret ? r.set : r.value).length}` + `/${configView.rows.length || CONFIG_ROW_COUNT} set`
}, {
  key: "about",
  name: "About",
  group: "App",
  desc: "What this is, and the link that reaches it.",
  summary: () => (aboutView.url || state.settings.app_url || "").replace(/^https?:\/\//, "") || "not known yet"
}, {
  key: "display",
  name: "Display",
  group: "App",
  desc: "Theme, timezone, and the NOW panel and notifications.",
  summary: () => `${document.documentElement.classList.contains("theme-light") ? "Light" : "Dark"}` + ` · ${currentTimezone().split("/").pop().replace(/_/g, " ")}`
}, {
  key: "coach",
  name: "Coach preferences",
  group: "App",
  desc: "How the Coach should answer you: how long, what tone, what helps, words to avoid. " + (TOUCH ? "Also a hold on the speech bubble at the bottom." : "Also a right-click on the speech bubble at the bottom."),
  summary: () => String((state.settings || {}).coach_rules || "").trim() ? "written" : ""
}, {
  key: "changes",
  name: "Changes you asked for",
  group: "App",
  desc: () => "Ask for one in the field at the bottom of Now. Small ones can be undone here" + ((state.settings || {}).self_hosted ? "." : ", and big ones say where they stand."),
  show: () => !!(state.settings || {}).own_copy,
  summary: () => changesSummary()
}, {
  key: "requests",
  name: "App requests",
  group: "App",
  desc: "What someone with their own copy asked to have changed. Claude Code on your computer " + "builds the ones you accept, each on a branch. Nothing goes live until you say OK here, and then it goes into both apps.",
  show: () => !!(state.settings || {}).copies,
  summary: () => requestsSummary()
}, {
  key: "assistant",
  name: "AI changes",
  group: "Appendix",
  desc: "Every gate deadline and block an assistant changed, with the reason it gave — refusals too.",
  summary: () => assistantView.rows ? plural(assistantView.rows.length, "change") : ""
} ];

const COACH_PREFS_HINT = "For example:\n- Keep answers to one sentence\n- Be blunt, no pep talk\n- Give the reason with each step";

function coachPrefsDoc(el) {
  const saved = () => (state.settings || {}).coach_rules || "";
  el.innerHTML = mdDocHtml(saved(), 'data-co-rules aria-label="Coach preferences"', COACH_PREFS_HINT);
  wireMdDoc(el, {
    name: "Coach preferences",
    label: "edited your Coach preferences",
    saved: saved,
    save: (value, base) => saveSettingDoc("coach_rules", value, base),
    restore: restoreCoachPrefs
  });
}

async function restoreCoachPrefs(prev, base) {
  const ok = undone(await saveSettingDoc("coach_rules", prev, base));
  paintCoachPrefs();
  return ok;
}

function paintCoachPrefs() {
  if (settingsView.section === "coach") coachPrefsDoc(document.getElementById("be-coach"));
  if (coachPrefs.open) coachPrefsDoc(document.querySelector("#coach-prefs-sheet .co-prefs"));
}

async function refreshCoachPrefs() {
  const was = (state.settings || {}).coach_rules || "";
  const got = await apiGet("/api/settings", null);
  if (!got || document.activeElement && document.activeElement.matches("[data-co-rules]")) return;
  state.settings = got;
  if ((got.coach_rules || "") !== was) paintCoachPrefs();
}

const coachPrefs = {
  open: false
};

async function openCoachPrefs() {
  await flushOpenNotes();
  await refreshCoachPrefs();
  coachPrefs.open = true;
  const sheet = document.getElementById("coach-prefs-sheet");
  sheet.innerHTML = `<div class="cl-head"><span class="cl-eyebrow">Coach preferences</span><span class="cl-spacer"></span>\n      <button class="modal-close-btn" aria-label="Close">✕</button></div>\n    <div class="co-prefs"></div>`;
  sheet.querySelector(".modal-close-btn").addEventListener("click", closeCoachPrefs);
  coachPrefsDoc(sheet.querySelector(".co-prefs"));
  showSheet("coach-prefs-sheet");
  const view = sheet.querySelector(".md-doc-view");
  if (!view.classList.contains("hidden")) view.dispatchEvent(new MouseEvent("dblclick"));
  const ta = sheet.querySelector("textarea");
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
}

async function closeCoachPrefs() {
  coachPrefs.open = false;
  hideSheet("coach-prefs-sheet");
  await flushOpenNotes();
  paintCoachPrefs();
}

defineSheet("coach-prefs-sheet", {
  rank: 4,
  isOpen: () => coachPrefs.open,
  close: closeCoachPrefs
});

document.getElementById("coach-prefs-sheet").addEventListener("keydown", e => {
  if (e.key !== "Escape") return;
  e.preventDefault();
  e.stopPropagation();
  closeCoachPrefs();
}, true);

const assistantView = {
  rows: null
};

async function loadAssistantChanges() {
  renderAssistantChanges();
  const rows = await apiGet("/api/assistant/changes", assistantView.rows);
  assistantView.rows = Array.isArray(rows) ? rows : assistantView.rows;
  renderAssistantChanges();
}

function assistantChangeText(r) {
  let body = {};
  try {
    body = JSON.parse(r.body || "{}") || {};
  } catch (e) {
    body = {};
  }
  const m = /\/api\/accountability\/nodes\/(\d+)(?:\/overrides(?:\/(\d{4}-\d{2}-\d{2}))?)?$/.exec(r.path);
  const node = m && (state.accountabilityNodes || []).find(n => String(n.id) === m[1]);
  const gate = m ? `"${node ? node.label : `gate ${m[1]}`}"` : "";
  if (r.path === "/api/schedules") return "wrote a weekly schedule";
  if (m && m[2]) return `put ${gate} back to its schedule on ${m[2]}`;
  if (m && r.path.endsWith("/overrides")) {
    return body.skipped ? `called off ${gate} on ${body.date}` : `moved ${gate} on ${body.date} to ${body.window_start}–${body.window_end}` + (body.window_end_offset_days ? " +1d" : "");
  }
  const fields = Object.keys(body).filter(k => k !== "effective_from");
  if (m && fields.length === 1 && fields[0] === "source_uid") {
    return `pointed ${gate} at a new schedule` + (body.effective_from ? ` from ${body.effective_from}` : "");
  }
  const bt = assistantBlockText(r, body);
  if (bt) return bt;
  if (r.path === "/api/settings" && "coach_rules" in body) return "changed your Coach preferences";
  if (m) return `tried to change ${fields.join(", ") || "nothing"} on ${gate}`;
  if (r.path === "/api/gates/billing") return `tried to change billing (${fields.join(", ")})`;
  return `tried ${r.method} ${r.path}`;
}

function assistantBlockText(r, body) {
  const bm = /^\/api\/blocks(?:\/(\d+)(?:\/scheduled\/(\w+))?)?$/.exec(r.path);
  const ov = /^\/api\/overrides(?:\/(\d+))?$/.exec(r.path);
  if (!bm && !ov) return null;
  const idOf = bm ? bm[1] : body.block_id;
  const b = (state.blocks || []).find(x => String(x.id) === String(idOf));
  const name = `"${b ? b.label : `block ${idOf}`}"`;
  const when = body.effective_from ? ` from ${body.effective_from}` : "";
  if (ov) {
    if (ov[1]) return "put a block's day back to its week";
    return body.cancelled ? `cancelled ${name} on ${body.date}` : `set ${name} to ${body.start_time}–${body.end_time} on ${body.date}`;
  }
  if (!bm[1]) {
    return `added "${body.label}" on ${(body.days || []).map(weekdayName).join(", ")} ` + `${body.start_time}–${body.end_time}`;
  }
  if (bm[2]) return `called off the scheduled ${bm[2]} change on ${name}`;
  if (r.method === "DELETE") return `deleted ${name}`;
  const fields = Object.keys(body).filter(k => k !== "effective_from");
  if (fields.length === 1 && fields[0] === "active") {
    return `${body.active ? "resumed" : "paused"} ${name}${when}`;
  }
  if (!body.effective_from && body.start_time && body.end_time) {
    return `changed ${name} to ${weekdayName(body.day_of_week) || ""} ${body.start_time}–${body.end_time}`;
  }
  const what = fields.map(k => k === "day_of_week" ? `day ${weekdayName(body[k])}` : `${k.replace(/_time$/, "").replace(/_id$/, "")} ${body[k] == null ? "none" : body[k]}`);
  return `changed ${name}${what.length ? ` (${what.join(", ")})` : ""}${when}`;
}

function renderAssistantChanges() {
  const el = document.getElementById("be-assistant");
  if (!el) return;
  const rows = assistantView.rows;
  if (rows == null) {
    el.innerHTML = emptyHtml("Loading…");
    return;
  }
  if (!rows.length) {
    el.innerHTML = '<div class="empty">Nothing yet. When an assistant changes a gate deadline' + " or a block through the Claude Code tools, it is listed here with its reason.</div>";
    return;
  }
  el.innerHTML = rows.map(r => `<div class="be-set-row be-ai-row">\n      <div class="be-ai-main">\n        <div class="be-set-name">${r.status >= 400 ? "✗ refused: " : ""}${escHtml(assistantChangeText(r))}</div>\n        <div class="be-hint">${escHtml(r.created_at)}${r.reason ? " · “" + escHtml(r.reason) + "”" : ""}</div>\n      </div>\n    </div>`).join("");
}

const aboutView = {
  url: "",
  source: ""
};

async function loadAbout() {
  renderAbout();
  const a = await apiGet("/api/about", null);
  if (a) {
    aboutView.url = a.url || "";
    aboutView.source = a.source || "";
  }
  renderAbout();
}

function loginRowsHtml() {
  if (state.settings.own_copy) return "";
  const on = state.settings.login_on;
  const field = (id, label, auto) => `<div class="be-set-row be-config-row">\n      <span class="be-set-name">${label}</span>\n      <input type="password" class="be-config-input" id="${id}" autocomplete="${auto}">\n    </div>`;
  return `<form id="be-login">\n    <input type="text" name="username" value="me" autocomplete="username" hidden>\n    ${field("be-login-pass", on ? "Password" : "New password", on ? "current-password" : "new-password")}\n    ${on ? "" : field("be-login-again", "Again", "new-password")}\n    <div class="be-set-row be-about-row">\n      <span class="be-set-name">Login</span>\n      <button class="be-btn-secondary">${on ? "Turn off" : "Turn on"}</button>\n    </div>\n    <div class="cl-hint" id="be-login-say">${on ? "On. Each device asks for the password once. A computer gets the key for its hotkeys by itself when you sign in there." : "Off. Turn it on from the desktop app, so this computer’s hotkeys keep working. Other computers need " + "the newest version of the app first. A forgotten password is reset on the server."}</div>\n  </form>`;
}

function wireLoginRows(el) {
  const form = el.querySelector("#be-login");
  if (!form) return;
  form.addEventListener("submit", async e => {
    e.preventDefault();
    const on = !state.settings.login_on;
    const api = window.pywebview && window.pywebview.api;
    if (on && api && !api.key_keep) {
      form.querySelector("#be-login-say").textContent = "Update the app on this computer and restart it first, or its hotkeys will stop working.";
      return;
    }
    const again = form.querySelector("#be-login-again");
    const res = await apiSendData(`/api/login/${on ? "on" : "off"}`, "POST", {
      password: form.querySelector("#be-login-pass").value,
      again: again ? again.value : ""
    });
    if (!res.ok) {
      form.querySelector("#be-login-say").textContent = res.data.error || "Not saved";
      return;
    }
    state.settings.login_on = on;
    renderAbout();
    toast(on ? "The login is on" : "The login is off");
    keepToolsKey();
  });
}

async function keepToolsKey() {
  const api = !CLARIFY_WINDOW && window.pywebview && window.pywebview.api;
  if (!api || !api.key_keep) return;
  const {on: on} = await apiGet("/api/login", {});
  if (!on) return;
  const res = await apiSendData("/api/login/key", "POST", {});
  if (res.ok) await api.key_keep(res.data.key);
}

window.addEventListener("pywebviewready", keepToolsKey);

function renderAbout() {
  const el = document.getElementById("be-about");
  if (!el) return;
  const link = aboutView.url || state.settings.app_url || "";
  const here = location.origin;
  const sameAsHere = link && link.replace(/\/$/, "") === here.replace(/\/$/, "");
  el.innerHTML = `\n    <div class="be-set-row be-about-row">\n      <span class="be-set-name">App link</span>\n      ${link ? `<span class="be-nav-value">${escHtml(aboutView.source || "")}</span>\n           <button class="be-btn-secondary" id="be-about-copy">Copy</button>` : `<span class="be-nav-value">not known yet</span>`}\n    </div>\n    <div class="cl-hint be-about-link">${link ? escHtml(link) : "Found by itself once you open the app over the tailnet, or from " + "<code>tailscale</code> on the server. Until then you can set " + "<strong>App URL</strong> in Connections."}</div>\n    <div class="be-set-row be-about-row">\n      <span class="be-set-name">Reached now at</span>\n      <span class="be-nav-value">${escHtml(here.replace(/^https?:\/\//, ""))}</span>\n    </div>\n    <div class="cl-hint">${link && !sameAsHere ? "Different from the link above, which is normal on the desktop window — " + "the link is what you send to a phone or an iPad." : link ? "Same as the link above." : "This is the address this window happens to be on, not necessarily one " + "another device can reach."}</div>\n    ${aboutView.source === "from tailscale" ? `\n    <div class="cl-hint">Read from <code>tailscale</code> on the machine running\n      this — right if that machine is the one serving the app, worth checking if\n      you are running a local copy. It corrects itself the first time you open\n      the app over the tailnet.</div>` : ""}\n    <div class="be-set-row be-about-row">\n      <span class="be-set-name">Data lives on</span>\n      <span class="be-nav-value">the server, not this device</span>\n    </div>\n    <div class="cl-hint">${state.settings.own_copy ? "Any device you sign in on reaches the same day." : state.settings.login_on ? "Any device on the tailnet reaches the same day, once you sign in on it." : "Any device on the tailnet reaches the same day. There is no login: being on the tailnet IS the access."}</div>\n    ${state.settings.version ? `<div class="be-set-row be-about-row">\n      <span class="be-set-name">Version</span>\n      <span class="be-nav-value">${escHtml(state.settings.version)}</span>\n    </div>` : ""}\n    ${loginRowsHtml()}\n    ${state.settings.login_on ? `<form method="post" action="/logout" class="be-set-row be-about-row">\n      <span class="be-set-name">This device</span>\n      <button class="be-btn-secondary">Sign out</button>\n    </form>` : ""}`;
  wireLoginRows(el);
  const copy = el.querySelector("#be-about-copy");
  if (copy) {
    copy.addEventListener("click", () => {
      copyAndSay(link, "App link");
    });
  }
}

async function saveDownload(name, text, type) {
  const api = window.pywebview && window.pywebview.api;
  if (api && api.save_download) return api.save_download(name, text);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([ text ], {
    type: type || "text/plain"
  }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1e3);
  return null;
}

const configView = {
  rows: [],
  status: ""
};

const CONFIG_ROW_COUNT = 10;

async function loadConfigRows() {
  configView.rows = await apiGet("/api/config", configView.rows);
  renderConfig();
}

function renderConfig() {
  const el = document.getElementById("be-config-list");
  if (!el) return;
  const via = (configView.rows.find(r => r.key === "notify_kind") || {}).value || "";
  el.innerHTML = configView.rows.filter(r => r.for === undefined || r.for === via).map(r => r.choices ? `\n    <div class="be-set-row be-config-row">\n      <span class="be-set-name">${escHtml(r.label)}</span>\n      <select class="be-config-input be-config-choice" data-ckey="${r.key}" aria-label="${escHtml(r.label)}">${r.choices.map(([v, name]) => `<option value="${escHtml(v)}"${v === r.value ? " selected" : ""}>${escHtml(name)}</option>`).join("")}</select>\n      ${r.key === "notify_live" ? '<button class="be-btn-secondary" id="be-notify-test">Send a test</button>' : ""}\n      <span class="be-config-hint">${escHtml(r.hint || "")}${r.error ? ` — NOT WORKING: ${escHtml(r.error)}` : ""}</span>\n    </div>` : `\n    <div class="be-set-row be-config-row">\n      <span class="be-set-name">${escHtml(r.label)}</span>\n      <input type="${r.secret ? "password" : "text"}" class="be-config-input" data-ckey="${r.key}"\n        autocomplete="off" ${r.secret ? 'placeholder="' + (r.set ? "set — type to replace" : "not set") + '"' : `value="${escHtml(r.value || "")}"`}>\n      <button class="be-btn-secondary be-config-save" data-ckey="${r.key}">Save</button>\n      ${(r.secret ? r.set : r.value) ? `<button class="be-btn-secondary be-config-clear" data-ckey="${r.key}"\n             title="Remove this value">Clear</button>` : ""}\n      ${r.key === "claude_api_key" && r.set ? '<button class="be-btn-secondary" id="be-claude-check">Check</button>' : ""}\n      <span class="be-config-hint">${escHtml(r.hint || "")}${r.set && r.error ? ` — NOT WORKING: ${escHtml(r.error)}` : ""}</span>\n    </div>`).join("");
  const status = document.getElementById("be-config-status");
  if (status) status.textContent = configView.status;
  const save = async (key, value) => {
    configView.status = "Saving…";
    renderConfig();
    const res = await apiSend("/api/config", "PATCH", {
      [key]: value
    }).catch(() => null);
    if (!res || !res.ok) {
      configView.status = `Could not save (${res ? res.status : "no connection"})`;
      renderConfig();
      return;
    }
    configView.rows = await res.json();
    const spec = configView.rows.find(r => r.key === key) || {};
    configView.status = `${spec.label || key} saved`;
    renderConfig();
    toast(`${spec.label || key} saved`);
    if (key === "claude_api_key" && spec.set) checkClaudeKey();
  };
  const check = document.getElementById("be-claude-check");
  if (check) check.addEventListener("click", checkClaudeKey);
  const test = document.getElementById("be-notify-test");
  if (test) test.addEventListener("click", testNotify);
  el.querySelectorAll(".be-config-choice").forEach(s => s.addEventListener("change", () => save(s.dataset.ckey, s.value)));
  el.querySelectorAll(".be-config-save").forEach(b => b.addEventListener("click", () => {
    const input = el.querySelector(`.be-config-input[data-ckey="${b.dataset.ckey}"]`);
    const row = configView.rows.find(r => r.key === b.dataset.ckey) || {};
    const v = input.value.trim();
    if (row.secret && !v) {
      configView.status = "Nothing typed — the stored value is unchanged.";
      renderConfig();
      return;
    }
    save(b.dataset.ckey, v);
  }));
  el.querySelectorAll(".be-config-clear").forEach(b => b.addEventListener("click", () => {
    save(b.dataset.ckey, "__clear__");
  }));
}

async function checkClaudeKey() {
  configView.status = "Asking Claude… the first time can take a minute.";
  renderConfig();
  const res = await apiSendData("/api/claude/check", "POST", {});
  await loadConfigRows();
  configView.status = !res.ok ? "Could not check the key — try Check again." : res.data.ok ? "The key works. Haiku judges your photo gates now." : `The key does not work: ${res.data.error}`;
  renderConfig();
}

async function testNotify() {
  configView.status = "Sending…";
  renderConfig();
  const res = await apiSendData("/api/notify/test", "POST", {});
  await loadConfigRows();
  configView.status = !res.ok ? "Could not reach the app. Try again." : res.data.ok ? "Sent. It should be on your phone now." : `Not sent. ${res.data.error}`;
  renderConfig();
}

const settingsSections = () => SETTINGS_SECTIONS.filter(s => !s.show || s.show());

function renderSettingsIndex() {
  const el = document.getElementById("be-index");
  if (!el) return;
  const held = el.contains(document.activeElement) ? document.activeElement.dataset.section : null;
  let group = null;
  el.innerHTML = settingsSections().map(s => {
    const head = s.group === group ? "" : `<div class="be-idx-group">${escHtml(s.group)}</div>`;
    group = s.group;
    return `${head}<button class="be-nav-row" data-section="${s.key}">\n      <span class="be-nav-name">${escHtml(s.name)}</span>\n      <span class="be-nav-value">${escHtml(s.summary())}</span>\n      <span class="be-chev">›</span>\n    </button>`;
  }).join("");
  el.querySelectorAll("[data-section]").forEach(btn => {
    btn.addEventListener("click", () => openSettingsSection(btn.dataset.section));
    if (btn.dataset.section === held) btn.focus({
      preventScroll: true
    });
  });
  markSettingsIndex();
}

function markSettingsIndex() {
  document.querySelectorAll("#be-index [data-section]").forEach(btn => {
    if (btn.dataset.section === settingsView.section) btn.setAttribute("aria-current", "page"); else btn.removeAttribute("aria-current");
  });
}

function openSettingsSection(key) {
  if (key !== settingsView.section && seSheet.kind) closeSeSheet();
  settingsView.section = key;
  paintSettingsNav();
  if (key === "times") renderSchedules();
  if (key === "config") {
    configView.status = "";
    loadConfigRows();
  }
  if (key === "metrics") loadMetrics().then(renderMetricsSettings);
  if (key === "about") loadAbout();
  if (key === "help") renderHelp();
  if (key === "assistant") loadAssistantChanges();
  if (key === "requests") loadRequests();
  if (key === "changes") loadChanges();
  if (key === "coach") {
    paintCoachPrefs();
    refreshCoachPrefs();
  }
  if (key === "tracking") openTracking();
  if (key === "today") refreshTracking();
  if (key === "qr") mountGatesFrame();
}

function backToSettingsIndex() {
  closeSeSheet();
  settingsView.section = null;
  renderSettingsIndex();
  paintSettingsNav();
}

function paintSettingsNav() {
  const inSection = settingsView.section != null;
  const sec = SETTINGS_SECTIONS.find(s => s.key === settingsView.section);
  document.getElementById("be-index").classList.toggle("hidden", inSection && !SETTINGS_WIDE.matches);
  markSettingsIndex();
  document.getElementById("be-panes").classList.toggle("hidden", !inSection);
  document.getElementById("be-back").classList.toggle("hidden", !inSection);
  document.getElementById("be-title").classList.toggle("hidden", inSection);
  document.getElementById("be-sec-title").textContent = sec ? sec.name : "";
  syncRoute();
  document.getElementById("be-sec-desc").textContent = sec ? typeof sec.desc === "function" ? sec.desc() : sec.desc : "";
  document.querySelectorAll("#be-panes .be-section").forEach(s => s.classList.toggle("active", s.dataset.betabPanel === settingsView.section));
  document.getElementById("be-panes").scrollTop = 0;
  document.getElementById("block-editor-modal").scrollTop = 0;
}
