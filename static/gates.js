"use strict";

const PX_PER_MIN = .8;

const SNAP_MIN = 5;

const HOLD_MS = 550;

const JUDGE_STALE_MIN = 30;

const ARM_CONFIRM_MS = 6e3;

const G = {
  date: null,
  day: null,
  nodes: [],
  billing: null,
  ledger: null,
  events: [],
  segments: [],
  locations: [],
  settings: {},
  sel: null,
  sheet: null,
  edit: null,
  tags: [],
  tagForm: null,
  taps: {},
  tokenCheck: null,
  armConfirmUntil: 0,
  charges: null,
  disputes: {},
  price: null,
  capAsk: null,
  ledgerGate: ""
};

const $ = sel => document.querySelector(sel);

const money = c => "$" + (Number(c || 0) / 100).toFixed(2);

applyTheme(storedTheme());

function plusDays(ymd, n) {
  const [y, m, d] = ymd.split("-").map(Number);
  return formatDateYMD(new Date(y, m - 1, d + n));
}

function dayDiff(a, b) {
  const [ay, am, ad] = a.split("-").map(Number);
  const [by, bm, bd] = b.split("-").map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 864e5);
}

function minOn(ymd, iso) {
  const s = String(iso || "");
  return dayDiff(ymd, s.slice(0, 10)) * DAY_MIN + (+s.slice(11, 13) || 0) * 60 + (+s.slice(14, 16) || 0);
}

function clockLabel(min) {
  return clockHHMM(min) + (min >= DAY_MIN ? " +1d" : "");
}

function hhmmMin(s) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || "").trim());
  return m ? +m[1] * 60 + +m[2] : null;
}

function dayLabel(ymd) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short"
  });
}

function stamp(iso) {
  return iso ? String(iso).slice(0, 16).replace("T", " ") : "";
}

function agoLabel(iso) {
  if (!iso) return "never";
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 6e4);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
}

const judgeStale = iso => !iso || (Date.now() - new Date(iso).getTime()) / 6e4 > JUDGE_STALE_MIN;

const refusal = (res, what) => res.data && res.data.error || `${what} (${res.status || "offline"})`;

const lastUndo = {
  top: null,
  n: 0
};

const gatesUndo = makeUndoStack((top, n) => {
  Object.assign(lastUndo, {
    top: top,
    n: n
  });
  paintUndo(top, n);
});

function pushUndo(label, inverse) {
  gatesUndo.push(label, inverse);
}

function runUndo() {
  return gatesUndo.run();
}

function paintUndo(top, n) {
  const b = $("#gd-undo");
  if (!b) return;
  b.disabled = !n;
  b.title = top ? `Undo: ${top.label} (Ctrl+Z)` : "Nothing to undo";
}

const PROOF = {
  link: {
    name: "Link + geofence",
    strength: "honour system",
    cls: "gd-weak",
    threat: "The scan link never changes, and the location is whatever the phone reports. " + "Anyone holding the link (a photo of the sticker is enough) can send any coordinates " + "and clear this gate from anywhere. It keeps an honest person honest; it cannot " + "stop a determined one."
  },
  tag: {
    name: "NFC tag only",
    strength: "cryptographic",
    cls: "gd-strong",
    threat: "Each tap is signed with AES keys the tag never gives up, over a counter that " + "only goes up, and the server claims each counter once — a copied tap URL is " + "worthless. It proves the TAG was tapped: fixed in place, that is where you were. " + "It cannot tell whether someone else carried a loose tag for you."
  },
  routine: {
    name: "Routine (retired)",
    strength: "never runs",
    cls: "gd-weak",
    retired: true,
    threat: "Routine gates are gone: this gate never runs and is never charged until it is " + "given another proof."
  },
  hours: {
    name: "Hours reported",
    strength: "self-reported",
    cls: "gd-weak",
    threat: "Cleared by the number of minutes you report. Nothing checks the number."
  }
};

const proofOf = n => PROOF[n && n.proof_mode || "link"] || PROOF.link;

const unpinned = n => (n.proof_mode || "link") === "link" && n.geofence_lat == null;

function proofBadge(n) {
  const p = proofOf(n);
  return `<span class="badge ${p.cls === "gd-strong" ? "badge-ok" : "badge-warn"}" title="${escHtml(p.threat)}">${escHtml(p.strength)}` + `${unpinned(n) ? " · no place pinned" : ""}</span>`;
}

const GATE_FIELDS = {
  charge_cents: "stake",
  window_start: "from",
  window_end: "to",
  window_end_offset_days: "crosses midnight",
  days_of_week: "days",
  geofence_lat: "place",
  geofence_lng: "place",
  geofence_radius_m: "radius",
  strict: "strict",
  weekly_windows: "per-day times",
  active: "state",
  source_uid: "schedule",
  __delete__: "delete gate",
  all_day: "all day",
  proof_mode: "proof",
  label: "name",
  target_minutes: "target"
};

const GATE_FENCE = [ "geofence_lat", "geofence_lng", "geofence_radius_m" ];

const falsyFlag = v => v === 0 || v === false || v === "0" || v === "false" || v == null || v === "";

const GATE_REASONS = {
  absent: "no scan",
  no_scan: "no scan",
  geofence: "scanned somewhere else",
  geofence_fail: "scanned somewhere else",
  routine_incomplete: "routine not done",
  routine_late: "routine done late",
  hours_short: "short of the hours",
  social_floor: "social floor not met"
};

const gateReason = r => GATE_REASONS[r] || (r || "failed").replace(/_/g, " ");

const OUTCOME_WORD = {
  met: "met",
  partial: "half",
  missed: "missed",
  off: "off"
};

function pendingGroups(pending) {
  const out = [];
  const fence = pending.filter(p => GATE_FENCE.includes(p.field));
  const days = [ ...new Set(fence.map(p => p.effective_date)) ];
  if (fence.length && days.length === 1) {
    const lat = (fence.find(p => p.field === "geofence_lat") || {}).new_value;
    const loc = G.locations.find(l => String(l.lat) === String(lat));
    out.push({
      label: "place",
      text: loc ? loc.name : "a new place",
      effective_date: days[0],
      fields: fence.map(p => p.field)
    });
  } else {
    fence.forEach(p => out.push({
      label: GATE_FIELDS[p.field],
      text: String(p.new_value),
      effective_date: p.effective_date,
      fields: [ p.field ]
    }));
  }
  pending.filter(p => !GATE_FENCE.includes(p.field)).forEach(p => out.push({
    label: p.field === "__delete__" ? "" : GATE_FIELDS[p.field] || p.field,
    text: p.field === "__delete__" ? "the gate is deleted" : p.field === "charge_cents" ? p.new_value == null ? "the default" : money(p.new_value) : p.field === "strict" ? falsyFlag(p.new_value) ? "your word is final" : "a second judge decides" : p.field === "active" ? falsyFlag(p.new_value) ? "paused" : "active" : p.field === "all_day" ? falsyFlag(p.new_value) ? "the window judges" : "the whole day judges" : p.new_label || String(p.new_value),
    effective_date: p.effective_date,
    fields: [ p.field ]
  }));
  return out;
}

const loadSeq = {};

function claim(keys) {
  const c = {};
  keys.forEach(k => {
    c[k] = loadSeq[k] = (loadSeq[k] || 0) + 1;
  });
  return c;
}

const current = (c, k) => loadSeq[k] === c[k];

async function loadAll() {
  const date = G.date;
  const c = claim([ "day", "nodes", "billing", "ledger", "charges", "segments", "context" ]);
  const [day, nodes, billing, ledger, events, segments, locations, settings, tags, charges] = await Promise.all([ apiGet(`/api/gates/day?date=${date}`, G.day), apiGet("/api/accountability/nodes", G.nodes), apiGet("/api/gates/billing", G.billing), apiGet("/api/gates/ledger", G.ledger), apiGet("/api/gcal", G.events), apiGet(`/api/blocks/day?date=${date}&all=1`, G.segments), apiGet("/api/locations", G.locations), apiGet("/api/settings", G.settings), apiGet("/api/nfc-tags", G.tags), apiGet("/api/gates/charges", G.charges) ]);
  if (G.date !== date) return;
  if (current(c, "day")) G.day = day;
  if (current(c, "billing")) G.billing = billing;
  if (current(c, "ledger")) G.ledger = ledger;
  if (current(c, "charges")) G.charges = charges;
  if (current(c, "nodes")) {
    G.nodes = Array.isArray(nodes) ? nodes : G.nodes;
    G.tags = Array.isArray(tags) ? tags : G.tags;
  }
  if (current(c, "segments")) G.segments = Array.isArray(segments) ? segments : G.segments;
  if (current(c, "context")) {
    G.settings = settings || G.settings;
    G.events = Array.isArray(events) ? events : G.events;
    G.locations = Array.isArray(locations) ? locations : G.locations;
  }
  if (G.settings.theme) {
    applyTheme(G.settings.theme);
    try {
      localStorage.setItem("theme", G.settings.theme);
    } catch (e) {}
  }
  renderAll();
}

function tellHost() {
  try {
    if (window.parent !== window && typeof window.parent.refreshVisible === "function") {
      window.parent.refreshVisible();
    }
  } catch (e) {}
}

async function reloadDay(afterWrite = true) {
  const date = G.date;
  const c = claim([ "day", "nodes", "segments" ]);
  const [day, nodes, segments] = await Promise.all([ apiGet(`/api/gates/day?date=${date}`, G.day), apiGet("/api/accountability/nodes", G.nodes), apiGet(`/api/blocks/day?date=${date}&all=1`, G.segments) ]);
  if (G.date !== date) return;
  if (current(c, "day")) G.day = day;
  if (current(c, "nodes")) G.nodes = Array.isArray(nodes) ? nodes : G.nodes;
  if (current(c, "segments")) G.segments = Array.isArray(segments) ? segments : G.segments;
  if (afterWrite) tellHost();
  if (!current(c, "day")) return;
  renderDays();
  renderGates();
  paintSheet();
}

async function reloadConfig() {
  const date = G.date;
  const c = claim([ "day", "nodes", "billing", "ledger", "charges" ]);
  const [nodes, day, billing, ledger, tags, charges] = await Promise.all([ apiGet("/api/accountability/nodes", G.nodes), apiGet(`/api/gates/day?date=${date}`, G.day), apiGet("/api/gates/billing", G.billing), apiGet("/api/gates/ledger", G.ledger), apiGet("/api/nfc-tags", G.tags), apiGet("/api/gates/charges", G.charges) ]);
  if (current(c, "nodes")) {
    G.nodes = Array.isArray(nodes) ? nodes : G.nodes;
    G.tags = Array.isArray(tags) ? tags : G.tags;
  }
  if (current(c, "day") && G.date === date) G.day = day;
  if (current(c, "billing")) G.billing = billing;
  if (current(c, "ledger")) G.ledger = ledger;
  if (current(c, "charges")) G.charges = charges;
  tellHost();
  renderAll();
}

function renderAll() {
  renderGates();
  renderDays();
  renderCharges();
  renderMoney();
  renderTags();
  paintSheet();
  writeRoute();
}

function writeRoute() {
  const parts = [];
  if (G.date && G.date !== wallDay()) parts.push(`date=${G.date}`);
  if (G.edit && G.edit.id) parts.push(`gate=${G.edit.id}`); else if (G.edit) parts.push("gate=new"); else if (G.sheet && G.sheet.kind === "day") parts.push(G.sel ? `sel=${G.sel}` : "day");
  const h = parts.length ? "#" + parts.join("&") : "";
  if (location.hash !== h) history.replaceState(null, "", location.pathname + location.search + h);
}

function readRoute() {
  const p = new URLSearchParams(location.hash.slice(1));
  const d = p.get("date");
  G.date = d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : wallDay();
  const sel = parseInt(p.get("sel"));
  G.sel = isNaN(sel) ? null : sel;
  return p.get("gate");
}

function followRoute(gate) {
  if (gate === "new") openEditor(null); else if (gate && G.nodes.some(n => String(n.id) === gate)) openEditor(+gate); else if (G.sel != null || G.date !== wallDay() || location.hash === "#day") {
    openSheet("day");
    showDetail();
  }
}

const subHead = title => `<div class="be-sub-head">${escHtml(title)}</div>`;

const sheetRow = (kind, name, opts) => beRow(Object.assign({
  name: name,
  attrs: `data-sheet="${kind}"`
}, opts));

const failedRow = what => `<div class="be-list"><div class="be-set-row"><span class="be-set-name gd-bad-text">${escHtml(what)}</span>\n    <button class="be-btn-secondary" data-retry="1">Try again</button></div></div>`;

function wireRows(el) {
  el.querySelectorAll("[data-sheet]").forEach(b => b.addEventListener("click", () => openSheet(b.dataset.sheet, b.dataset.row === "" ? null : +b.dataset.row)));
  el.querySelectorAll("[data-copy]").forEach(b => b.addEventListener("click", () => copyAndSay(b.dataset.copy, b.dataset.what)));
  el.querySelectorAll("[data-retry]").forEach(b => b.addEventListener("click", loadAll));
}

const SHEETS = {
  gate: {
    paint: renderSheet
  },
  day: {
    paint: paintDaySheet
  },
  ledger: {
    paint: renderLedger
  },
  charge: {
    paint: paintCharge
  },
  price: {
    paint: paintPrice
  },
  stake: {
    paint: paintStake
  },
  account: {
    paint: paintAccount,
    keep: true
  },
  card: {
    paint: paintCard,
    keep: true
  },
  checks: {
    paint: paintChecks
  },
  tag: {
    paint: paintTag
  },
  steps: {
    paint: () => drawSheet("How to program a tag", TAG_STEPS)
  },
  rules: {
    paint: () => drawSheet("How gates work", rulesHtml())
  },
  lesson: {
    paint: () => {},
    keep: true
  }
};

function openSheet(kind, id) {
  if (kind === "gate") {
    openEditor(id);
    return;
  }
  G.edit = null;
  G.price = G.capAsk = null;
  G.tagForm = kind === "tag" ? tagDraft(id) : null;
  showGateSheet(kind, id);
}

function showGateSheet(kind, id) {
  G.sheet = {
    kind: kind,
    id: id == null ? null : id
  };
  const sheet = $("#gd-sheet");
  sheet.innerHTML = "";
  sheet.dataset.kind = kind;
  paintSheet(true);
  raiseGateSheet();
  writeRoute();
}

function closeSheet() {
  const was = G.sheet;
  G.sheet = G.edit = G.tagForm = G.price = G.capAsk = G.sel = null;
  $("#gd-sheet").classList.add("hidden");
  $("#gd-sheet-back").classList.add("hidden");
  holdPage(false);
  if (was && G.date !== wallDay()) goDay(wallDay());
  writeRoute();
}

function typingIn(el) {
  const f = document.activeElement;
  return !!f && el.contains(f) && f.matches("textarea, input:not([type]), input[type=text], input[type=number], input[type=password]");
}

function paintSheet(force) {
  if (!G.sheet) return;
  const s = SHEETS[G.sheet.kind];
  if (!force && (s.keep || typingIn($("#gd-sheet")))) return;
  s.paint();
}

function drawSheet(title, body, foot, o = {}) {
  const el = $("#gd-sheet");
  const was = el.querySelector(".se-body");
  const at = was ? was.scrollTop : 0;
  el.innerHTML = `<div class="se-head"><span class="se-title">${escHtml(title)}</span>${o.head || ""}\n      <button class="se-cancel" id="gd-close">${foot ? "Cancel" : "Close"}</button></div>\n    <div class="se-body">${body}</div>${foot ? `<div class="se-foot">${foot}</div>` : ""}`;
  el.querySelector(".se-body").scrollTop = at;
  el.querySelector("#gd-close").addEventListener("click", closeSheet);
  el.querySelectorAll("[data-copy]").forEach(b => b.addEventListener("click", () => copyAndSay(b.dataset.copy, b.dataset.what)));
  return el;
}

const field = (label, control, hint, cls) => `<label class="se-field${cls ? " " + cls : ""}"><span class="se-flabel">${escHtml(label)}</span>\n    <span class="se-frow">${control}</span>${hint ? `<span class="se-fhint">${hint}</span>` : ""}</label>`;

const half = (label, control) => field(label, control, "", "se-half");

const cash = attrs => `<span class="se-fsuffix">$</span><input type="number" ${attrs}>`;

function moneyVerdict(b) {
  if (judgeStale(b.judge_last_run)) {
    return {
      cls: "gd-bad",
      text: "Judgment isn't running.",
      sub: `Nothing has been judged since ${agoLabel(b.judge_last_run)}, so no gate is being ` + "decided. Nothing below matters until the judge runs again."
    };
  }
  if (!b.armed_at) {
    return {
      cls: "gd-good",
      text: "Not armed. No money moves.",
      sub: "Every day is still judged, frozen and priced — the ledger below says what each " + 'would have cost ("would have charged").'
    };
  }
  if (!b.live) {
    return {
      cls: "gd-bad",
      text: "Armed, but it cannot charge.",
      sub: b.has_token && b.has_user ? "The card on this Beeminder account is not confirmed, so nothing is charged." : `The Beeminder ${!b.has_token ? "token" : "user"} is missing, so nothing is charged.`
    };
  }
  return {
    cls: "gd-live",
    text: "LIVE. A missed gate bills real money.",
    sub: `Bills ${escHtml(b.user)}, 12 hours after a clear miss that you did not dispute, and at most ` + `${money(b.cap_cents)} in any 7 days.`
  };
}

function checksOf(b) {
  const tok = G.tokenCheck, pj = b.photo_judge;
  return [ {
    ok: !judgeStale(b.judge_last_run),
    name: "The judge",
    val: agoLabel(b.judge_last_run),
    hint: "Runs on the server every few minutes and freezes each finished day. Stale = nothing is being decided."
  }, {
    ok: !!(pj && pj.online),
    name: "Photo judge",
    val: pj && pj.online ? pj.by === "api" ? "Haiku, by the API key" : "Haiku, by your Claude subscription" : `not reachable${pj && pj.seen_at ? ` — last heard ${agoLabel(pj.seen_at)}` : ""}`,
    hint: "Judges the photos for a ! line in a day's plan: Haiku on the server when a Claude API key is set " + "(Settings → Connections), otherwise Claude Code on your PC. A photo nobody judges within 12 hours " + "costs nothing." + (G.settings.own_copy ? " If neither can be reached when a line's time begins, that line is not a gate and costs nothing." : "")
  }, {
    ok: !!b.armed_at,
    idle: !b.armed_at,
    name: "Armed",
    val: b.armed_at ? `since ${stamp(b.armed_at)}` : "no",
    hint: "The one switch. Only this page's Live button arms it, and the time is recorded."
  }, {
    ok: b.has_user,
    name: "Bills",
    val: b.has_user ? b.user : "no Beeminder user set",
    hint: ""
  }, {
    ok: tok ? tok.valid : b.has_token,
    name: "Token",
    val: tok ? tok.valid ? "checked just now — valid" : tok.reason || "invalid" : b.has_token ? "set — not checked" : "not set",
    hint: "Kept in config.json on the server, never in the database or its backups. This page can " + "set it or clear it, and can never read it back."
  }, {
    ok: !!b.card,
    name: "Card",
    val: b.card ? cardWords(b.card) : "not confirmed",
    hint: "The limit on the card itself holds even if this app is wrong."
  } ];
}

const cardWords = c => `ending ${c.last4}, limit ${money(c.limit_cents)} ${CARD_PERIODS[c.period]}`;

function renderMoney() {
  const el = $("#gd-money");
  const b = G.billing;
  if (!b) {
    el.innerHTML = subHead("Charging") + failedRow("The billing state did not load, so nothing here is known.");
    wireRows(el);
    return;
  }
  const v = moneyVerdict(b);
  const mode = b.armed_at ? "live" : "off";
  const confirming = Date.now() < G.armConfirmUntil;
  const bad = checksOf(b).filter(c => !c.ok && !c.idle).map(c => c.name);
  const cs = b.commitments || [];
  const days = [ ...new Set(cs.map(c => c.date)) ].map(d => d === wallDay() ? "today" : dayLabel(d));
  el.innerHTML = subHead("Charging") + `<div class="be-list">\n      <div class="be-set-row be-config-row">\n        <span class="be-set-name">Missed gates</span>\n        <div class="seg gd-seg" role="group" aria-label="Charging">\n          <button data-mode="off" class="${mode === "off" ? "on" : ""}">Off</button>\n          <button data-mode="live" class="${mode === "live" ? "on gd-on-live" : ""}${confirming ? " gd-confirm" : ""}">${confirming ? `Tap again: bill ${escHtml(b.user || "nobody")}` : "Live"}</button>\n        </div>\n        <span class="be-config-hint gd-verdict"><b class="${v.cls === "gd-good" ? "" : "gd-bad-text"}">${escHtml(v.text)}</b> ${v.sub}</span>\n      </div>\n      ${sheetRow("price", "What a miss costs", {
    meta: `${b.price || money(b.default_cents)} · ${money(b.spent_cents)} of ${money(b.cap_cents)} used in 7 days`,
    sub: b.cap_pending ? `The cap drops to ${money(b.cap_pending.cents)} on ${stamp(b.cap_pending.apply_at)}` : b.price_error || "",
    subClass: b.price_error && !b.cap_pending ? "be-row-warn" : ""
  })}\n      ${sheetRow("stake", "At stake", {
    meta: cs.length ? `${plural(cs.length, "gate")}, ${days.join(" and ")}` : "nothing today or tomorrow"
  })}\n      ${sheetRow("account", "Beeminder account", {
    meta: `${b.has_user ? b.user : "no user"} · ${b.has_token ? "token set" : "no token"}`
  })}\n      ${sheetRow("card", "Card", {
    meta: b.card ? cardWords(b.card) : "not confirmed"
  })}\n      ${sheetRow("checks", "Checks", {
    meta: bad.length ? `not passing: ${bad.join(", ")}` : "all passing"
  })}\n      ${sheetRow("rules", "How gates work", {})}\n    </div>`;
  el.querySelectorAll("[data-mode]").forEach(btn => btn.addEventListener("click", () => setMode(btn.dataset.mode)));
  wireRows(el);
}

function paintChecks() {
  const b = G.billing;
  const mark = c => c.idle ? '<span class="gd-mark gd-idle">○</span>' : `<span class="gd-mark ${c.ok ? "gd-good" : "gd-bad"}">${c.ok ? "✓" : "✗"}</span>`;
  const el = drawSheet("Checks", '<span class="se-fhint">In the order they are made.</span>' + checksOf(b).map(c => `<div class="gd-row">${mark(c)}<div class="gd-row-main">\n        <div class="gd-row-line"><span class="gd-row-name">${c.name}</span><span class="gd-row-val">${escHtml(c.val)}</span></div>\n        ${c.hint ? `<div class="se-fhint">${c.hint}</div>` : ""}</div></div>`).join("") + '<button class="be-btn-secondary" id="gd-verify">Check the token with Beeminder</button>');
  el.querySelector("#gd-verify").addEventListener("click", async () => {
    const r = await apiGet("/api/gates/billing?verify=1", null);
    if (!r) {
      toast("Could not reach the server");
      return;
    }
    G.billing = r;
    G.tokenCheck = r.token || {
      valid: false,
      reason: "no token set"
    };
    renderMoney();
    paintSheet();
  });
}

function paintAccount() {
  const b = G.billing;
  const el = drawSheet("Beeminder account", field("User", `<input type="text" id="gd-user" autocomplete="off" value="${escHtml(b.user || "")}">`) + field("Token", `<input type="password" id="gd-token" autocomplete="new-password" placeholder="${b.has_token ? "set — blank leaves it" : "paste the auth token"}">`, "Write-only: it is never shown again."), `<button class="se-save" id="gd-save-cred">Save account</button>\n     ${b.has_token ? '<button class="se-del" id="gd-clear-token">Remove the token</button>' : ""}`);
  $("#gd-save-cred").addEventListener("click", async () => {
    const body = {
      beeminder_user: $("#gd-user").value.trim(),
      beeminder_auth_token: $("#gd-token").value.trim()
    };
    if (!body.beeminder_user && !body.beeminder_auth_token) {
      toast("Nothing typed — nothing changed");
      return;
    }
    const res = await apiSendData("/api/gates/billing", "PATCH", body);
    if (!res.ok) {
      toast(refusal(res, "Account not saved"));
      return;
    }
    G.tokenCheck = null;
    toast(body.beeminder_auth_token ? "Saved. The token is stored and will not be shown again." : "User saved");
    await reloadConfig();
    closeSheet();
  });
  const clr = el.querySelector("#gd-clear-token");
  if (clr) clr.addEventListener("click", async () => {
    const res = await apiSendData("/api/config", "PATCH", {
      beeminder_auth_token: "__clear__"
    });
    if (!res.ok) {
      toast(refusal(res, "Token not removed"));
      return;
    }
    G.tokenCheck = null;
    toast("Token removed — nothing can be charged until a new one is saved");
    await reloadConfig();
    closeSheet();
  });
}

const CARD_PERIODS = {
  day: "a day",
  month: "a month",
  year: "a year"
};

function priceDraft(b) {
  const d = c => (c / 100).toFixed(2);
  return G.price || {
    mode: b.mode,
    amount: d(b.default_cents),
    increment: d(b.increment_cents),
    low: d(b.low_cents),
    high: d(b.high_cents),
    odds: String(b.high_odds),
    fee: d(b.fee_cents),
    cap: d(b.cap_pending ? b.cap_pending.cents : b.cap_cents)
  };
}

function priceSays(p) {
  if (p.mode === "static") {
    const a = Number(p.amount) || 0, inc = Number(p.increment) || 0;
    return inc ? `Misses in a row cost ${[ 0, 1, 2 ].map(n => money((a + inc * n) * 100)).join(", then ")}. Any gate met starts it over.` : `Every miss costs ${money(a * 100)}.`;
  }
  const odds = Number(p.odds) || 0;
  const avg = ((Number(p.low) || 0) * (100 - odds) + (Number(p.high) || 0) * odds) / 100;
  return `Averages ${money(avg * 100)} a miss over many misses. The weekly cap can stop a high one, which makes it less.`;
}

function paintPrice() {
  const b = G.billing, p = priceDraft(b);
  const price = (k, label, step) => half(label, cash(`min="0" step="${step}" data-price="${k}" value="${escHtml(p[k])}"`));
  const pct = b.cap_cents ? Math.min(100, Math.round(b.spent_cents / b.cap_cents * 100)) : 0;
  const el = drawSheet("What a miss costs", `\n    <div class="se-field"><span class="se-flabel">Kind</span>\n      <div class="seg gd-seg" role="group" aria-label="Kind of punishment">\n        <button data-kind="static" class="${p.mode === "static" ? "on" : ""}">Same amount</button>\n        <button data-kind="variable" class="${p.mode === "variable" ? "on" : ""}">Variable</button></div></div>\n    <div class="se-pair">${p.mode === "static" ? price("amount", "A miss", "0.25") + price("increment", "More each in a row", "0.25") : price("low", "Usually", "0.25") + price("high", "Sometimes", "1")}</div>\n    ${p.mode === "static" ? "" : field("Chance of the high one", `<input type="number" min="1" max="99" step="1" data-price="odds" value="${escHtml(p.odds)}"><span class="se-fsuffix">in 100</span>`)}\n    <span class="se-fhint" id="gd-price-says">${escHtml(priceSays(p))}</span>\n    <div class="se-pair">${price("cap", "Most in any 7 days", "1")}${price("fee", "Card’s own fee", "0.05")}</div>\n    <div class="se-field"><div class="gd-meter" title="${pct}% of the weekly cap"><span style="width:${pct}%"></span></div>\n      <span class="se-fhint">${money(b.spent_cents)} of ${money(b.cap_cents)} charged in the last 7 days. A charge that would go over is skipped\n        whole.${b.cap_pending ? ` The cap drops to ${money(b.cap_pending.cents)} on ${escHtml(stamp(b.cap_pending.apply_at))}.` : ""}\n        Raising the cap asks you to confirm. Lowering it takes 24 hours.</span></div>\n    <span class="se-fhint">Every gate costs the same. The card’s fee is part of the amount, not added to it. A day’s price is set when its\n      window opens.</span>`, `${G.capAsk || b.price_error ? `<div class="se-error">${escHtml(G.capAsk || b.price_error)}</div>` : ""}\n    <button class="se-save" id="gd-save-prices">${G.capAsk ? "Yes, raise the cap" : "Save"}</button>`);
  el.querySelectorAll("[data-kind]").forEach(btn => btn.addEventListener("click", () => {
    G.price = Object.assign(priceDraft(b), {
      mode: btn.dataset.kind
    });
    G.capAsk = null;
    paintPrice();
  }));
  el.querySelectorAll("[data-price]").forEach(input => input.addEventListener("input", () => {
    G.price = Object.assign(priceDraft(b), {
      [input.dataset.price]: input.value
    });
    $("#gd-price-says").textContent = priceSays(G.price);
    if (G.capAsk) {
      G.capAsk = null;
      el.querySelector(".se-error").remove();
      $("#gd-save-prices").textContent = "Save";
    }
  }));
  $("#gd-save-prices").addEventListener("click", async () => {
    const p = priceDraft(b), cents = k => Math.round(parseFloat(p[k] || "0") * 100);
    const body = Object.assign({
      gate_punishment_mode: p.mode,
      gate_card_fee_cents: cents("fee"),
      gate_weekly_cap_cents: cents("cap")
    }, p.mode === "static" ? {
      gate_charge_cents: cents("amount"),
      gate_increment_cents: cents("increment")
    } : {
      gate_low_cents: cents("low"),
      gate_high_cents: cents("high"),
      gate_high_odds: parseInt(p.odds) || 0
    }, G.capAsk ? {
      confirm: true
    } : {});
    const res = await apiSendData("/api/gates/billing", "PATCH", body);
    if (!res.ok && res.data.confirm) {
      G.price = p;
      G.capAsk = res.data.confirm;
      paintPrice();
      return;
    }
    if (!res.ok) {
      toast(refusal(res, "Not saved"));
      return;
    }
    toast(res.data.cap_change === "pending" ? "Saved. The lower cap takes 24 hours." : "Saved");
    await reloadConfig();
    closeSheet();
  });
}

function paintCard() {
  const b = G.billing, c = b.card || {
    last4: "",
    limit_cents: 0,
    period: "month"
  };
  drawSheet("Card", `<span class="se-fhint">Use a virtual card that only Beeminder has, such as one from Privacy.com, and set a spending limit on the card\n      itself. That limit holds even if this app is wrong. The app cannot see the card, so say here what you set.</span>\n    ${field("Last four digits", `<input type="text" id="gd-card-last4" inputmode="numeric" maxlength="4" autocomplete="off" value="${escHtml(c.last4)}">`)}\n    <div class="se-pair">${half("Its limit", cash(`min="1" step="1" id="gd-card-limit" value="${c.limit_cents ? c.limit_cents / 100 : ""}"`))}\n      ${half("Every", `<select id="gd-card-period">${[ "day", "month", "year" ].map(k => `<option value="${k}"${c.period === k ? " selected" : ""}>${k}</option>`).join("")}</select>`)}</div>\n    <label class="gd-check"><input type="checkbox" id="gd-card-ok"> This limit is set on the card, and it is the card Beeminder charges</label>`, `<button class="se-save" id="gd-save-card">${b.card ? "Change the card" : "Confirm the card"}</button>`);
  $("#gd-save-card").addEventListener("click", async () => {
    const res = await apiSendData("/api/gates/billing", "PATCH", {
      card: {
        last4: $("#gd-card-last4").value.trim(),
        limit_cents: Math.round(parseFloat($("#gd-card-limit").value || "0") * 100),
        period: $("#gd-card-period").value,
        confirmed: $("#gd-card-ok").checked
      }
    });
    if (!res.ok) {
      toast(refusal(res, "Card not saved"));
      return;
    }
    toast("Card saved");
    await reloadConfig();
    closeSheet();
  });
}

function receiptHtml(c) {
  const line = (k, v) => v ? `<dt>${k}</dt><dd>${v}</dd>` : "";
  const shots = names => (names || []).map(n => `<a href="/gate-photos/${encodeURIComponent(n)}" target="_blank" rel="noopener">\n    <img class="gd-shot" src="/gate-photos/${encodeURIComponent(n)}" alt="A photo sent for this gate" loading="lazy"></a>`).join("");
  const e = c.evidence, by = {
    missed: "Clearly missed",
    met: "Met",
    unsure: "Not sure"
  }[c.review];
  return `<dl class="gd-dl">\n      ${line("Day", escHtml(dayLabel(c.date)))}\n      ${line("Why", escHtml(c.why))}\n      ${line("The rule", escHtml(e.rule || ""))}\n      ${line("Judged on", escHtml(e.window || ""))}\n      ${line("Recorded", (e.seen || []).map(escHtml).join("<br>") || "Nothing")}\n      ${line("Photos", shots(e.photos))}\n      ${line("Price", escHtml(c.how.startsWith(money(c.amount_cents) + " each") ? c.how : `${money(c.amount_cents)} (${c.how})`))}\n      ${line("Strict", c.strict ? "Yes: a second judge decides a dispute" : "")}\n      ${line("You said", c.dispute ? escHtml(c.dispute) + shots(c.dispute_photos) : "")}\n      ${line("Second judge", c.review ? `${by}. ${escHtml(c.review_reason || "")}` : "")}\n      ${line("Sent", c.sent_at ? `${money(c.billed_cents)} to Beeminder, ${escHtml(stamp(c.sent_at))}` : "")}\n      ${line("Beeminder’s number", c.charge_id ? `<span class="gd-mono">${escHtml(c.charge_id)}</span>` : "")}\n    </dl>\n    ${c.can_dispute ? disputeHtml(c, G.disputes[c.id] || {
    photos: [],
    note: ""
  }) : ""}`;
}

function renderCharges() {
  const el = $("#gd-charges");
  const C = G.charges;
  if (!C) {
    el.innerHTML = subHead("Misses") + failedRow("The misses did not load.");
    wireRows(el);
    return;
  }
  const d = C.disputes;
  el.innerHTML = subHead("Misses") + `<div class="be-list">${C.charges.map(c => sheetRow("charge", c.label, {
    id: c.id,
    meta: c.date,
    sub: chargeWords(c),
    subClass: c.state === "held" && c.staked || c.state === "unknown" ? "be-row-warn" : ""
  })).join("") || emptyHtml("None in the last 60 days.")}</div>` + (d.missed ? `<div class="be-note">In the last ${d.days} days: ${d.missed} missed, ${d.disputed} disputed, ${d.dropped} of those dropped.</div>` : "");
  wireRows(el);
}

function paintCharge() {
  const c = ((G.charges || {}).charges || []).find(x => x.id === G.sheet.id);
  if (!c) {
    closeSheet();
    return;
  }
  const el = drawSheet(c.label, `<div class="gd-strong-line">${escHtml(chargeWords(c))}</div>${receiptHtml(c)}`);
  const box = el.querySelector(".dispute");
  if (box) wireDispute(box, c, G.disputes[c.id] = G.disputes[c.id] || {
    photos: [],
    note: ""
  }, async () => {
    delete G.disputes[c.id];
    await reloadConfig();
  });
}

function gateSheetPops() {
  const on = !SHEET_AT_BOTTOM.matches;
  document.body.classList.toggle("gd-pop", on);
  return on;
}

function standSheet() {
  const el = $("#gd-sheet");
  if (gateSheetPops() || !G.sheet) {
    [ "--sheet-bottom", "--sheet-room" ].forEach(k => el.style.removeProperty(k));
    return;
  }
  const pane = window.frameElement && window.frameElement.closest("#be-panes");
  if (pane) pane.scrollTop -= Math.max(0, window.parent.popBounds().bottom - window.frameElement.getBoundingClientRect().bottom);
  const see = popBounds();
  if (pane) see.top = Math.max(see.top, pane.getBoundingClientRect().top - window.frameElement.getBoundingClientRect().top);
  el.style.setProperty("--sheet-bottom", `${Math.max(0, window.innerHeight - see.bottom)}px`);
  el.style.setProperty("--sheet-room", `${Math.max(160, see.bottom - see.top - 8)}px`);
}

function holdPage(on) {
  document.body.classList.toggle("gd-sheet-open", on);
  if (window.frameElement) window.parent.document.body.classList.toggle("gates-sheet", on);
  standSheet();
}

function raiseGateSheet() {
  const sheet = $("#gd-sheet"), opening = sheet.classList.contains("hidden");
  sheet.classList.remove("hidden");
  $("#gd-sheet-back").classList.remove("hidden");
  holdPage(true);
  if (opening) popOpen(sheet, popPress.at);
}

function openLesson(L) {
  showGateSheet("lesson");
  const sheet = drawSheet("What a missed gate costs", `\n    ${L.read.map(r => `<h3>${escHtml(r.title)}</h3><p>${escHtml(r.text)}</p>`).join("")}\n    <h3>A week, at your prices</h3>\n    <table class="gd-lweek"><tr><th>Day</th><th>At stake</th><th>Gate</th><th>Billed</th></tr>\n      ${L.example.map(d => `<tr><td>${escHtml(d.day)}</td><td>${escHtml(d.at_stake)}</td>\n        <td>${escHtml(d.outcome)}</td><td>${escHtml(d.costs)}</td></tr>`).join("")}</table>\n    <h3>Three questions</h3>\n    ${L.questions.map((q, i) => `<fieldset class="gd-lq" data-q="${i}"><legend>${escHtml(q.q)}</legend>\n      ${q.options.map((o, j) => `<label><input type="radio" name="gd-lq${i}" value="${j}"> ${escHtml(o)}</label>`).join("")}\n      <div class="gd-lwhy" aria-live="polite"></div></fieldset>`).join("")}`, `<button class="se-save" id="gd-lgo">Check answers</button>\n    <button class="se-cancel" id="gd-lno">Leave charging off</button>`);
  $("#gd-lno").addEventListener("click", closeSheet);
  $("#gd-lgo").addEventListener("click", async () => {
    const answers = L.questions.map((q, i) => {
      const on = sheet.querySelector(`[name="gd-lq${i}"]:checked`);
      return on ? Number(on.value) : null;
    });
    const res = await apiSendData("/api/gates/lesson", "POST", {
      answers: answers
    });
    if (!res.ok) {
      toast(refusal(res, "Could not check the answers"));
      return;
    }
    res.data.marks.forEach((m, i) => {
      const el = sheet.querySelector(`[data-q="${i}"] .gd-lwhy`);
      el.textContent = `${m.ok ? "Right." : answers[i] == null ? "Not answered." : "Not quite."} ${m.why}`;
      el.classList.toggle("gd-lbad", !m.ok);
    });
    if (!res.data.passed) return;
    $("#gd-lno").textContent = "Close";
    const go = $("#gd-lgo");
    go.replaceWith(Object.assign(document.createElement("div"), {
      className: "se-fhint",
      textContent: "Charging is still off. Live switches it on, and asks you to tap twice."
    }));
  });
}

function streakLine(b) {
  if (b.stake_cents == null) return "";
  const n = b.streak || 0;
  return `<div class="se-fhint">${b.mode === "static" && b.increment_cents && n ? `${n} gate${n === 1 ? "" : "s"} missed in a row. ` : ""}The next gate to\n    open: <b>${escHtml(b.price)}</b>.</div>`;
}

function stakeList(b) {
  const cs = b.commitments || [];
  if (!cs.length) return emptyHtml("Nothing is committed for today or tomorrow.");
  return '<div class="gd-ledger">' + cs.map(c => `<div class="gd-lrow">\n      <span class="gd-ldate">${escHtml(c.date)}</span>\n      <span class="gd-lgate">${escHtml(c.label)}</span>\n      <span class="gd-lout">${escHtml(c.window_start)}–${escHtml(c.window_end)}${c.offset_days ? " +1d" : ""}</span>\n      <span class="gd-lcharge">${commitmentWords(c, b.live)}</span>\n    </div>`).join("") + "</div>";
}

function paintStake() {
  drawSheet("At stake", streakLine(G.billing) + stakeList(G.billing));
}

function commitmentWords(c, live) {
  if (!c) return "nothing — this day was not committed, so it cannot cost anything";
  const amount = c.staked_cents ? /chance/.test(c.price || "") ? c.price : money(c.staked_cents) : null;
  if (c.sealed) return amount ? `${amount} at stake — sealed ${escHtml(stamp(c.sealed_at))}` : "judged for the record — nothing at stake (not armed when it opened)";
  return amount ? `${amount} if nothing changes before it opens` : live ? "not at stake yet" : "record only — not armed";
}

async function setMode(mode) {
  const b = G.billing || {};
  if (mode === "live" && !b.armed_at) {
    const lesson = await apiGet("/api/gates/lesson", null);
    if (!lesson) {
      toast("Could not reach the server");
      return;
    }
    if (lesson.needed) {
      openLesson(lesson);
      return;
    }
    const lacks = !b.has_user || !b.has_token ? [ "account", "#gd-user", "Save your Beeminder user and token first" ] : !b.card ? [ "card", "#gd-card-last4", "Confirm the card and its own limit first" ] : null;
    if (lacks) {
      openSheet(lacks[0]);
      $(lacks[1]).focus({
        preventScroll: true
      });
      toast(lacks[2]);
      return;
    }
    if (Date.now() >= G.armConfirmUntil) {
      G.armConfirmUntil = Date.now() + ARM_CONFIRM_MS;
      renderMoney();
      setTimeout(() => {
        if (Date.now() >= G.armConfirmUntil) renderMoney();
      }, ARM_CONFIRM_MS + 50);
      return;
    }
  }
  G.armConfirmUntil = 0;
  const body = {
    armed: mode !== "off"
  };
  const res = await apiSendData("/api/gates/billing", "PATCH", body);
  if (!res.ok) {
    toast(refusal(res, "Charging not changed"));
  } else toast(mode === "off" ? "Disarmed. No money can move." : "LIVE — gates committed from now on bill real money when missed");
  await reloadConfig();
}

function dayGates() {
  return G.day && G.day.date === G.date && Array.isArray(G.day.gates) ? G.day.gates : [];
}

const gateDay = id => dayGates().find(g => g.node_id === id);

function dayState(g) {
  if (g.verdict && g.verdict.off) return "off";
  if (g.judged) return g.verdict && g.verdict.passed ? "met" : "missed";
  if (g.skipped) return "off";
  if (!g.active) return "off";
  return g.verdict && g.verdict.met ? "met" : "open";
}

function dragRefusal(g) {
  if (g.judged) return "This day is judged and frozen.";
  if (g.window && g.window.closed) return "This day has closed.";
  return null;
}

const INWARD_ONLY = "Within 24h of the deadline: drag an edge inward to tighten this day — it cannot be loosened now.";

function renderDays() {
  const el = $("#gd-days");
  const L = G.ledger, today = G.date === wallDay();
  const on = dayGates().filter(g => g.applies || g.skipped);
  const n = st => on.filter(g => dayState(g) === st).length;
  const words = [ [ "met", "met" ], [ "missed", "missed" ], [ "open", "to do" ], [ "off", "off" ] ].filter(([k]) => n(k)).map(([k, w]) => `${n(k)} ${w}`);
  el.innerHTML = subHead("Days") + `<div class="be-list">\n      ${sheetRow("day", today ? "Today" : dayLabel(G.date), {
    meta: !G.day ? "did not load" : on.length ? `${plural(on.length, "gate")}: ${words.join(", ")}` : "no gates run"
  })}\n      ${sheetRow("ledger", "Judged days", {
    meta: !L ? "did not load" : L.rows.length ? `${plural(L.rows.length, "result")} since ${L.from}` : "none yet"
  })}\n    </div>`;
  wireRows(el);
}

function paintDaySheet() {
  if (!$("#gd-day")) {
    drawSheet("The day", '<div id="gd-day"></div>', "", {
      head: '<button id="gd-undo" class="gd-icon" title="Undo (Ctrl+Z)" disabled>↩</button>'
    });
    $("#gd-undo").addEventListener("click", runUndo);
    paintUndo(lastUndo.top, lastUndo.n);
  }
  renderDay();
}

function renderDay() {
  const el = $("#gd-day");
  if (!el) return;
  const date = G.date;
  const gates = dayGates();
  const shown = gates.filter(g => g.applies || g.skipped);
  const idle = gates.filter(g => !g.applies && !g.skipped);
  const isToday = date === wallDay();
  const evs = G.events.filter(e => !e.allday).map(e => ({
    s: minOn(date, e.start),
    e: minOn(date, e.end),
    title: e.summary || "",
    color: e.color
  })).filter(e => e.e > 0 && e.s < DAY_MIN);
  const allDayEvs = G.events.filter(e => e.allday && String(e.start).slice(0, 10) <= date && String(e.end || e.start).slice(0, 10) >= date);
  const segs = G.segments.filter(s => !s.cancelled);
  let lo = 6 * 60, hi = DAY_MIN;
  shown.forEach(g => {
    lo = Math.min(lo, g.window.start_min);
    hi = Math.max(hi, g.window.end_min);
  });
  evs.forEach(e => {
    lo = Math.min(lo, Math.max(0, e.s));
  });
  lo = Math.max(0, Math.floor(lo / 60) * 60);
  hi = Math.min(2 * DAY_MIN, Math.ceil(hi / 60) * 60);
  const y = m => (m - lo) * PX_PER_MIN;
  const hours = [];
  for (let m = lo; m <= hi; m += 60) {
    hours.push(`<div class="gd-hour" style="top:${y(m)}px"><span>${clockHHMM(m)}</span></div>`);
  }
  const segHtml = segs.map(s => `<div class="gd-seg-band" style="top:${y(Math.max(lo, s.start))}px;height:${Math.max(2, y(Math.min(hi, s.end)) - y(Math.max(lo, s.start)))}px;--c:${escHtml(s.color || "var(--border)")}">\n      <span>${escHtml(s.label || "")}</span></div>`).join("");
  const evHtml = evs.map(e => {
    const s = Math.max(lo, e.s), en = Math.min(hi, e.e);
    return `<div class="gd-ev" style="top:${y(s)}px;height:${Math.max(12, y(en) - y(s))}px;--c:${escHtml(e.color || "var(--text-secondary)")}"\n      title="${escHtml(e.title)} ${clockHHMM(e.s)}–${clockHHMM(e.e)}"><span>${escHtml(e.title)}</span></div>`;
  }).join("");
  const items = shown.map(g => ({
    g: g,
    s: g.window.start_min,
    e: g.window.end_min
  })).sort((a, b) => a.s - b.s);
  const ends = [];
  items.forEach(it => {
    let i = ends.findIndex(e => e <= it.s);
    if (i < 0) {
      i = ends.length;
      ends.push(0);
    }
    ends[i] = it.e;
    it.lane = i;
  });
  const lanes = Math.max(1, ends.length);
  const GRAB_REACH = 10;
  const reach = (it, dir) => {
    const gaps = items.filter(o => o !== it && o.lane === it.lane).map(o => dir < 0 ? it.s - o.e : o.s - it.e).filter(d => d >= 0);
    const gap = gaps.length ? Math.min(...gaps) * PX_PER_MIN : Infinity;
    return Math.max(0, Math.min(GRAB_REACH, Math.floor(gap / 2)));
  };
  const gateHtml = items.map(it => {
    const {g: g, lane: lane} = it;
    const st = dayState(g);
    const top = y(g.window.start_min), h = Math.max(22, y(g.window.end_min) - top);
    const locked = dragRefusal(g);
    const up = reach(it, -1), down = reach(it, 1);
    return `<div class="gd-gate gd-st-${st}${G.sel === g.node_id ? " gd-picked" : ""}${g.skipped ? " gd-skipped" : ""}${g.hidden ? " gd-hidden" : ""}${g.window.all_day ? " gd-allday" : ""}${locked ? " gd-locked" : ""}" data-gate="${g.node_id}"\n      style="top:${top}px;height:${h}px;left:calc(${lane} * (100% / ${lanes}));width:calc(100% / ${lanes} - 4px)"\n      title="${escHtml(locked || (g.window_locked ? INWARD_ONLY : "Drag the top or bottom edge to move this day only"))}">\n      ${locked ? "" : `<span class="gd-grab gd-grab-top" data-edge="start" style="top:${-up}px;height:${10 + up}px"></span>`}\n      <div class="gd-gate-name">${escHtml(g.label)}</div>\n      <div class="gd-gate-time">${clockHHMM(g.window.start_min)}–${clockLabel(g.window.end_min)}${g.window.all_day ? " · all day" : ""}</div>\n      ${locked ? "" : `<span class="gd-grab gd-grab-bot" data-edge="end" style="bottom:${-down}px;height:${10 + down}px"></span>`}\n    </div>`;
  }).join("");
  const nowMin = isToday ? (new Date).getHours() * 60 + (new Date).getMinutes() : null;
  el.innerHTML = dateNavHtml({
    prev: 'id="gd-prev"',
    next: 'id="gd-next"',
    today: isToday ? null : 'id="gd-today"',
    cls: "gd-daynav",
    label: `<input type="date" id="gd-date" value="${date}">`
  }) + `<div class="se-fhint">Gates on the right, your calendar on the left. Drag a gate's top or bottom edge to change this\n      day only${TOUCH ? " (hold it first)" : ""}. Tap a gate to see how it is judged.</div>` + (allDayEvs.length ? `<div class="gd-allday-evs">${allDayEvs.map(e => `<span class="gd-chip">${escHtml(e.summary || "")}</span>`).join("")}</div>` : "") + (gates.length ? `<div class="gd-tl" style="height:${y(hi) + 8}px">\n        ${hours.join("")}\n        <div class="gd-ctx">${segHtml}${evHtml}</div>\n        <div class="gd-lanes">${gateHtml}</div>\n        ${nowMin != null && nowMin >= lo && nowMin <= hi ? `<div class="gd-now" style="top:${y(nowMin)}px"></div>` : ""}\n      </div>` : emptyHtml("No gates yet.")) + (idle.length ? `<div class="se-fhint">Not running ${isToday ? "today" : "this day"}: ${idle.map(g => escHtml(g.label)).join(", ")}.</div>` : "") + '<div id="gd-detail"></div>';
  $("#gd-prev").addEventListener("click", () => goDay(plusDays(G.date, -1)));
  $("#gd-next").addEventListener("click", () => goDay(plusDays(G.date, 1)));
  $("#gd-date").addEventListener("change", e => {
    if (e.target.value) goDay(e.target.value);
  });
  const t = $("#gd-today");
  if (t) t.addEventListener("click", () => goDay(wallDay()));
  el.querySelectorAll(".gd-gate").forEach(band => {
    band.addEventListener("click", () => {
      if (band.dataset.dragged === "1") {
        delete band.dataset.dragged;
        return;
      }
      G.sel = +band.dataset.gate === G.sel ? null : +band.dataset.gate;
      renderDay();
      showDetail();
      writeRoute();
    });
    band.querySelectorAll(".gd-grab").forEach(h => wireGrab(h, band));
  });
  renderDetail();
}

function showDetail() {
  const card = $("#gd-detail .gd-card"), body = $("#gd-sheet .se-body");
  if (card) body.scrollTop += card.getBoundingClientRect().top - body.getBoundingClientRect().top - 12;
}

async function goDay(ymd) {
  G.date = ymd;
  writeRoute();
  await reloadDay(false);
}

let liveDrag = null;

document.addEventListener("touchmove", e => {
  if (liveDrag) e.preventDefault();
}, {
  passive: false
});

document.addEventListener("pointermove", e => {
  if (!liveDrag) return;
  e.preventDefault();
  liveDrag.move(e.clientY);
}, {
  passive: false
});

[ "pointerup", "pointercancel" ].forEach(type => document.addEventListener(type, e => {
  if (!liveDrag) return;
  const d = liveDrag;
  liveDrag = null;
  d.end(e.type === "pointerup");
}));

function wireGrab(handle, band) {
  handle.addEventListener("click", e => e.stopPropagation());
  handle.addEventListener("pointerdown", e => {
    e.stopPropagation();
    const g = gateDay(+band.dataset.gate);
    if (!g || dragRefusal(g)) return;
    const arm = () => {
      band.style.touchAction = "none";
      try {
        handle.setPointerCapture(e.pointerId);
      } catch (err) {}
      band.classList.add("gd-dragging");
      liveDrag = startDrag(g, band, handle.dataset.edge, e.clientY, e.pointerId, handle);
    };
    if (e.pointerType === "mouse") {
      e.preventDefault();
      arm();
      return;
    }
    const sx = e.clientX, sy = e.clientY;
    let down = true;
    const t = setTimeout(() => {
      if (down) arm();
    }, HOLD_MS);
    const cancelOnMove = ev => {
      if (Math.abs(ev.clientY - sy) > 10 || Math.abs(ev.clientX - sx) > 10) clearTimeout(t);
    };
    const stop = () => {
      down = false;
      clearTimeout(t);
      document.removeEventListener("pointermove", cancelOnMove);
    };
    document.addEventListener("pointermove", cancelOnMove);
    [ "pointerup", "pointercancel" ].forEach(ev => document.addEventListener(ev, stop, {
      once: true
    }));
  });
}

function startDrag(g, band, edge, y0, pid, handle) {
  const s0 = g.window.start_min, e0 = g.window.end_min;
  let ns = s0, ne = e0, moved = false;
  const timeEl = band.querySelector(".gd-gate-time");
  const lo = parseFloat(band.style.top) - s0 * PX_PER_MIN;
  return {
    move(cy) {
      const dy = cy - y0;
      if (!moved && Math.abs(dy) < 3) return;
      moved = true;
      const dm = Math.round(dy / PX_PER_MIN / SNAP_MIN) * SNAP_MIN;
      const inward = g.window_locked;
      if (edge === "start") {
        ns = Math.max(inward ? s0 : 0, Math.min(DAY_MIN - SNAP_MIN, e0 - SNAP_MIN, s0 + dm));
        ne = e0;
      } else {
        ns = s0;
        ne = Math.max(s0 + SNAP_MIN, Math.min(s0 + DAY_MIN - SNAP_MIN, 2 * DAY_MIN - SNAP_MIN, inward ? e0 : Infinity, e0 + dm));
      }
      band.style.top = `${lo + ns * PX_PER_MIN}px`;
      band.style.height = `${Math.max(22, (ne - ns) * PX_PER_MIN)}px`;
      timeEl.textContent = `${clockHHMM(ns)}–${clockLabel(ne)}`;
    },
    async end(dropped) {
      band.classList.remove("gd-dragging");
      band.style.touchAction = "";
      try {
        if (handle.hasPointerCapture(pid)) handle.releasePointerCapture(pid);
      } catch (err) {}
      if (!moved) return;
      band.dataset.dragged = "1";
      if (!dropped || ns === s0 && ne === e0) {
        renderDay();
        return;
      }
      await writeWindow(g, G.date, ns, ne, edge);
    }
  };
}

async function writeWindow(g, date, ns, ne, edge) {
  const prev = g.override || null;
  const res = await apiSendData(`/api/accountability/nodes/${g.node_id}/overrides`, "POST", {
    date: date,
    window_start: clockHHMM(ns),
    window_end: clockHHMM(ne),
    window_end_offset_days: ne >= DAY_MIN ? 1 : 0
  });
  if (!res.ok) {
    toast(refusal(res, "Could not move it"));
    renderDay();
    return;
  }
  pushUndo(`moved the ${edge === "start" ? "opening" : "deadline"} of "${g.label}" on ${dayLabel(date)}`, () => restoreWindow(g.node_id, date, prev));
  await reloadDay();
}

async function restoreWindow(id, date, prev) {
  const res = prev ? await apiSendData(`/api/accountability/nodes/${id}/overrides`, "POST", {
    date: date,
    window_start: prev.window_start,
    window_end: prev.window_end,
    window_end_offset_days: prev.window_end_offset_days || 0
  }) : await apiSendData(`/api/accountability/nodes/${id}/overrides/${date}`, "DELETE");
  if (!res.ok) {
    toast(refusal(res, "Could not undo that window"));
    return false;
  }
  if (date === G.date) await reloadDay();
  return true;
}

async function setDayState(id, date, from, to) {
  const res = await apiSendData(`/api/accountability/nodes/${id}/overrides`, "POST", {
    date: date,
    ...gateDayBody(from, to)
  });
  if (!res.ok) {
    toast(refusal(res, `Could not ${GATE_DAY_WORDS[to].verb}`));
    return false;
  }
  if (date === G.date) await reloadDay();
  return true;
}

function recordStrip(h) {
  if (!h) return "";
  const byDate = {};
  (h.days || []).forEach(d => {
    byDate[d.date] = d;
  });
  const cells = [];
  for (let d = h.from; d <= h.to; d = plusDays(d, 1)) {
    const r = byDate[d];
    const o = r ? r.outcome : "none";
    cells.push(`<span class="gd-rec gd-rec-${o}" title="${escHtml(dayLabel(d))}: ${r ? escHtml(OUTCOME_WORD[o] || o) + (r.amount_cents ? " · " + money(r.amount_cents) : "") : "not judged"}"></span>`);
  }
  return `<div class="gd-record">${cells.join("")}</div>\n    <div class="se-fhint">Last 14 days, read back off the frozen rows: filled = met, hollow = did not run,\n      red = missed, blank = not judged. ${money(h.charged_cents)} charged over them.</div>`;
}

function dayStateButtons(g, lockedWhy) {
  const from = gateDayState(g);
  const btn = (to, text, gated) => `<button class="be-btn-secondary" data-day-state="${to}" ${gated && lockedWhy || g.judged ? "disabled" : ""}>${text}</button>`;
  return {
    on: btn("off", "Call this day off", true) + btn("hidden", "Hide this day", true),
    off: btn("on", "Put this day back") + btn("hidden", "Hide this day"),
    hidden: btn("on", "Put this day back") + btn("off", "Show it, still called off")
  }[from];
}

function renderDetail() {
  const el = $("#gd-detail");
  if (!el) return;
  const g = G.sel != null ? gateDay(G.sel) : null;
  if (!g) {
    el.innerHTML = "";
    return;
  }
  const node = G.nodes.find(n => n.id === g.node_id) || {
    proof_mode: g.proof_mode
  };
  const p = proofOf(g);
  const w = g.window;
  const v = g.verdict || {};
  let verdict;
  if (v.off) {
    verdict = "○ Nothing was committed this day, so it cannot cost anything.";
  } else if (g.judged) {
    verdict = v.passed ? `✓ Met — judged and frozen.` : `✗ ${escHtml(gateReason(g.judged.failure_reason))} — ${escHtml(gateStatus(g.judged.charge_status))}` + (g.judged.amount_cents ? ` · ${money(g.judged.amount_cents)}` : "");
  } else if (!g.applies) {
    verdict = g.hidden ? '○ Called off and hidden from the calendar — this day lands "did not run".' : g.skipped ? '○ Called off — this day lands "did not run".' : "○ Does not run this day.";
  } else {
    verdict = v.met ? "✓ Cleared. It settles at " + escHtml(stamp(v.settles_at)) + "." : `Not cleared yet. If the day ended now it would owe ${money(v.owed_cents)}` + `${g.commitment && g.commitment.staked_cents && g.live ? "" : " (nothing is at stake this day)"}` + `. It settles at ${escHtml(stamp(v.settles_at))}.`;
  }
  const lockedWhy = g.skip_locked && !g.skipped ? "Locked: this gate closes within 24h, so it can be tightened and not loosened." : "";
  const scans = (g.scans || []).map(sc => `<li class="${sc.satisfies && sc.in_window ? "gd-good-text" : ""}">\n      ${escHtml(sc.local_time || "?")} · ${sc.proof === "tag" ? "tag tap" : "link scan"}${sc.distance_m != null ? ` · ${sc.distance_m} m away` : ""}${sc.accuracy_m != null ? ` (±${Math.round(sc.accuracy_m)} m, as the phone reported it)` : ""} · ${sc.in_window ? "inside the window" : "outside the window"} · ${sc.satisfies ? sc.in_window ? "counts" : "would count, wrong time" : "does not count" + (sc.why_not ? " — " + escHtml(sc.why_not) : "")}</li>`).join("");
  const pend = pendingGroups(g.pending_changes || []);
  el.innerHTML = `<div class="gd-card">\n    <div class="gd-card-head"><h3>${escHtml(g.label)}</h3>${proofBadge(node)}</div>\n    <div class="gd-verdict-line">${verdict}</div>\n    <dl class="gd-dl">\n      <dt>Window</dt><dd>${clockHHMM(w.start_min)} – ${clockLabel(w.end_min)} · set by ${escHtml(w.from)}</dd>\n      <dt>Judged on</dt><dd>${w.all_day ? "the whole day — the window only places it here" : "the window — proof after it closes is not proof"}</dd>\n      <dt>Proof</dt><dd>${escHtml(p.name)}. ${escHtml(p.threat)}</dd>\n      <dt>Stake</dt><dd>${money(g.stake_cents)} · ${commitmentWords(g.commitment, g.live)}</dd>\n      ${g.clears_with ? `<dt>Tap</dt><dd>${g.clears_with.length ? escHtml(g.clears_with.join(" or ")) : "none — no live tag clears this day"}</dd>` : g.location ? `<dt>Place</dt><dd>${escHtml(g.location.name || "a pinned point")} · within ${escHtml(g.location.radius_m)} m of ${Number(g.location.lat).toFixed(5)}, ${Number(g.location.lng).toFixed(5)}</dd>` : ""}\n      ${g.hours ? `<dt>Hours</dt><dd>${g.hours.logged_minutes || 0} of ${g.hours.required_minutes || 0} min${g.hours.frozen ? " (frozen)" : ""}</dd>` : ""}\n    </dl>\n    <h4>Every scan and tap of the day</h4>\n    ${scans ? `<ul class="gd-list">${scans}</ul>` : emptyHtml("None.")}\n    ${pend.length ? `<h4>Changes already scheduled</h4><ul class="gd-list">${pend.map(pg => `<li>${pg.label ? escHtml(pg.label) + " → " : ""}${escHtml(pg.text)} from ${escHtml(pg.effective_date)}</li>`).join("")}</ul>` : ""}\n    <h4>Record</h4>${recordStrip(g.history)}\n    <div class="gd-actions">\n      ${g.applies || g.skipped ? dayStateButtons(g, lockedWhy) : ""}\n      ${g.override && !g.override.skipped && !g.judged ? `<button class="be-btn-secondary" id="gd-unov" ${g.remove_locked ? 'disabled title="Removing it would loosen this day, and it closes within 24h."' : ""}>Remove this day's change</button>` : ""}\n      <button class="be-btn-secondary" id="gd-edit">Edit gate ›</button>\n    </div>\n    ${lockedWhy ? `<div class="se-fhint">${lockedWhy} Calling it off is a loosening; dragging the window's edges inward is not.</div>` : ""}\n  </div>`;
  el.querySelectorAll("[data-day-state]").forEach(b => b.addEventListener("click", async () => {
    const date = G.date, from = gateDayState(g), to = b.dataset.dayState, id = g.node_id;
    if (await setDayState(id, date, from, to)) {
      pushUndo(`${GATE_DAY_WORDS[to].undo} "${g.label}" on ${dayLabel(date)}`, () => setDayState(id, date, to, from));
    }
  }));
  const unov = $("#gd-unov");
  if (unov) unov.addEventListener("click", async () => {
    const date = G.date, prev = g.override, id = g.node_id;
    const res = await apiSendData(`/api/accountability/nodes/${id}/overrides/${date}`, "DELETE");
    if (!res.ok) {
      toast(refusal(res, "Could not remove it"));
      return;
    }
    pushUndo(`removed "${g.label}"'s change on ${dayLabel(date)}`, () => restoreWindow(id, date, prev));
    await reloadDay();
  });
  $("#gd-edit").addEventListener("click", () => openEditor(g.node_id));
}

function renderGates() {
  const el = $("#gd-gates");
  el.innerHTML = '<div class="be-list">' + G.nodes.map(n => {
    const pend = pendingGroups(n.pending_changes || []).length;
    const paused = !n.active || (n.pending_changes || []).some(p => p.field === "active" && falsyFlag(p.new_value));
    return sheetRow("gate", n.label, {
      id: n.id,
      dim: paused,
      meta: n.schedule_label || "no schedule",
      sub: [ proofOf(n).name, unpinned(n) ? "no place pinned" : "", n.all_day ? "any time that day" : "", n.strict ? "strict" : "" ].filter(Boolean).join(" · "),
      badge: !n.active ? "paused" : pend ? `${pend} scheduled` : ""
    });
  }).join("") + `${beAddRow("Add gate", 'id="gd-new"')}</div>`;
  $("#gd-new").addEventListener("click", () => openEditor(null));
  wireRows(el);
}

function openEditor(id) {
  const n = id == null ? null : G.nodes.find(x => x.id === id);
  if (id != null && !n) {
    toast("That gate no longer exists");
    return;
  }
  const pausing = n && (n.pending_changes || []).some(p => p.field === "active" && falsyFlag(p.new_value));
  const active = n ? !!n.active && !pausing : true;
  const v = n ? {
    label: n.label,
    active: active,
    active0: active,
    proof: n.proof_mode || "link",
    proof0: n.proof_mode || "link",
    allDay: n.all_day ? "1" : "0",
    allDay0: n.all_day ? "1" : "0",
    strict: n.strict ? "1" : "0",
    strict0: n.strict ? "1" : "0",
    location: "",
    radius: n.geofence_radius_m || "",
    sched: false,
    rows: [],
    effective: ""
  } : {
    label: "",
    sched: true,
    rows: [ newSchedRow([ "mo", "tu", "we", "th", "fr" ], "09:00", "10:00") ],
    location: "",
    radius: ""
  };
  G.edit = {
    id: n ? n.id : null,
    v: v,
    confirmDelete: false,
    error: ""
  };
  if (n) loadTaps(n.id);
  showGateSheet("gate", n ? n.id : null);
}

async function loadTaps(id) {
  const rows = await apiGet(`/api/accountability/nodes/${id}/taps`, G.taps[id] || null);
  G.taps[id] = rows || [];
  if (G.edit && G.edit.id === id) renderSheet();
}

function passesWhen(v, n) {
  if (v.proof === "routine") return "nothing — routine gates are gone, so it never runs";
  if (v.proof === "hours") {
    return "the minutes you report meet the day's requirement" + (v.allDay === "1" ? ", reported any time that day" : ", inside the window");
  }
  return [ v.proof === "tag" ? "you tap one of its tags" : "you open its scan link", v.allDay === "1" ? "any time that day" : "inside the window", v.proof !== "tag" && n.geofence_lat != null ? `within ${n.geofence_radius_m} m of the pinned place` : null ].filter(Boolean).join(", ");
}

function newSchedRow(days, from, to) {
  return {
    days: days.slice(),
    from: from,
    to: to
  };
}

function schedFields(v) {
  return v.rows.map((r, i) => `<div class="gd-sched-row">\n      ${weekdayToggles(r.days, {
    value: w => w.nday,
    wrapAttrs: `data-row="${i}"`
  })}\n      <div class="se-pair">\n        <label class="se-field se-half"><span class="se-flabel">From</span><input type="time" data-rk="from" data-row="${i}" value="${escHtml(r.from)}"></label>\n        <label class="se-field se-half"><span class="se-flabel">To</span><input type="time" data-rk="to" data-row="${i}" value="${escHtml(r.to)}"></label>\n      </div>\n      ${v.rows.length > 1 ? `<button type="button" class="be-btn-secondary" data-rowdel="${i}">Remove these times</button>` : ""}\n    </div>`).join("") + `<button type="button" class="be-btn-secondary" id="gd-rowadd">+ Other days, other times</button>\n    <div class="se-fhint">A "To" earlier than "From" closes the next morning. A day belongs to one row: picking\n      it in one row takes it out of the others. A tag stays on the DAYS it was given, so after moving a day\n      between rows, check the tags under each row below.</div>`;
}

function tagDaysPhrase(digits) {
  if (digits == null) return "every day";
  const on = WEEKDAYS.filter(w => String(digits).includes(String(w.i)));
  return on.length ? on.map(w => w.name).join(", ") : "no days";
}

function locationSelect(v, keepLabel) {
  return `<select data-k="location"><option value="">${escHtml(keepLabel)}</option>${G.locations.filter(l => l.active || String(l.id) === v.location).map(l => `<option value="${l.id}"${String(l.id) === v.location ? " selected" : ""}>${escHtml(l.name)} (${l.radius_m} m)</option>`).join("")}</select>`;
}

function renderSheet() {
  const el = $("#gd-sheet");
  const E = G.edit;
  if (!E) return;
  const v = E.v;
  const n = E.id != null ? G.nodes.find(x => x.id === E.id) : null;
  if (E.id != null && !n) {
    closeSheet();
    return;
  }
  if (typingIn(el) && !E.forceRender) return;
  E.forceRender = false;
  let body;
  if (!n) {
    body = `<label class="se-field"><span class="se-flabel">Name</span>\n        <input type="text" data-k="label" value="${escHtml(v.label)}" placeholder="e.g. Gym"></label>\n      <div class="se-field"><div class="se-flabel">When it runs</div>${schedFields(v)}</div>\n      <div class="se-pair">\n        <label class="se-field se-half"><span class="se-flabel">Place</span>${locationSelect(v, "— no place —")}</label>\n        <label class="se-field se-half"><span class="se-flabel">Radius</span><input type="number" min="10" data-k="radius" value="${escHtml(v.radius)}" placeholder="the place's"></label>\n      </div>\n      <div class="se-fhint">A new gate starts as a link gate: it prints as a QR code, and a scan inside\n        the window (and the place, if you pin one) clears it. Make it tag-only once its tag is set up —\n        that is the only proof that cannot be faked.</div>`;
  } else {
    const p = PROOF[v.proof] || PROOF.link;
    const scanKind = v.proof === "link" || v.proof === "tag";
    const pend = pendingGroups(n.pending_changes || []);
    const scanUrl = `${G.settings.gate_scan_url || ""}/scan/${n.token}`;
    const taps = G.taps[n.id];
    body = `\n      <label class="se-field"><span class="se-flabel">Name</span>\n        <input type="text" data-k="label" value="${escHtml(v.label)}"></label>\n\n      <div class="se-field"><div class="se-flabel">Passes when</div>\n        <div class="gd-strong-line">${escHtml(passesWhen(v, n))}.</div></div>\n\n      <label class="se-field"><span class="se-flabel">Proof</span>\n        <select data-k="proof" data-rerender="1">\n          ${Object.entries(PROOF).filter(([k, pp]) => !pp.retired || v.proof0 === k).map(([k, pp]) => `<option value="${k}"${v.proof === k ? " selected" : ""}${pp.retired ? " disabled" : ""}>${escHtml(pp.name)} — ${escHtml(pp.strength)}</option>`).join("")}\n        </select></label>\n      <div class="gd-threat ${p.cls}"><b>${escHtml(p.strength)}.</b> ${escHtml(p.threat)}</div>\n      <div class="se-fhint">${v.proof === "tag" ? "Going back to the link is an easing, so it waits 24h." : "Switching to tag-only applies at once, and is refused until a tag with its keys is live."}</div>\n\n      ${v.proof === "routine" ? "" : `<label class="se-field"><span class="se-flabel">Judged on</span>\n        <select data-k="allDay" data-rerender="1">\n          <option value="0"${v.allDay === "0" ? " selected" : ""}>Inside the window</option>\n          <option value="1"${v.allDay === "1" ? " selected" : ""}>Any time that day</option>\n        </select></label>\n        <div class="se-fhint">${v.allDay === "1" ? "The times only place it on the day. Putting the window back in charge applies at once." : "The window IS the deadline. Making it all-day is the largest easing there is, so it waits 24h."}</div>`}\n\n      <div class="se-field"><div class="se-flabel">When it runs</div>\n        ${n.schedule_rows ? n.schedule_rows.map(r => `<div>${escHtml(WEEKDAYS.filter(w => r.days.includes(w.nday)).map(w => w.name).join(", "))} · ${escHtml(r.from)}–${escHtml(r.to)}</div>`).join("") : `<div>${escHtml(n.schedule_label || "no schedule")}</div>`}\n        ${v.sched ? schedFields(v) + '<div class="se-fhint">Saving writes a NEW schedule and points the gate at it; the old one is left untouched for everything else using it. More days, an earlier deadline or a later opening apply at once; anything easier — fewer days, a later deadline, an earlier opening — waits 24h.</div>' : `<button type="button" class="be-btn-secondary" id="gd-sched">${n.schedule_rows ? "Change days and times" : "Replace with a weekly schedule"}</button>`}\n      </div>\n\n      ${v.proof === "link" ? `<div class="se-pair">\n        <label class="se-field se-half"><span class="se-flabel">Place</span>${locationSelect(v, n.geofence_lat != null ? "— keep the current place —" : "— none —")}</label>\n        <label class="se-field se-half"><span class="se-flabel">Radius</span><input type="number" min="10" data-k="radius" value="${escHtml(v.radius)}"></label>\n      </div>\n      <div class="se-fhint">${n.geofence_lat != null ? `Pinned at ${Number(n.geofence_lat).toFixed(5)}, ${Number(n.geofence_lng).toFixed(5)}. ` : "No place pinned: a scan from anywhere counts. "}Widening the radius or moving the place waits 24h.</div>` : ""}\n\n      ${scanKind ? `<div class="se-field"><div class="se-flabel">Scan link</div>\n        <div class="gd-mono gd-wrap">${escHtml(scanUrl)}</div>\n        <button type="button" class="be-btn-secondary" data-copy="${escHtml(scanUrl)}" data-what="Scan link">Copy</button>\n        <div class="se-fhint">The QR code to print. ${v.proof === "tag" ? "On a tag-only gate a link scan is logged and does NOT clear it." : "Anyone with this link can clear the gate — keep it out of photos and chats."}</div></div>\n        ${gateTagsHtml(n)}\n        <div class="se-field"><div class="se-flabel">Last taps <button type="button" class="be-btn-secondary" id="gd-taps">Refresh</button></div>\n          ${taps == null ? emptyHtml("reading…") : taps.length ? `<ul class="gd-list gd-mono">${taps.map(t => `<li class="${t.ok && !t.reason ? "gd-good-text" : "gd-bad-text"}">${t.ok && !t.reason ? "✓" : "✗"} ${escHtml(t.at || "??")} · ${escHtml(t.orphan ? "unidentified tag" : t.tag_label || "tag")} · ${t.ok ? "read " + escHtml(t.counter) + (t.reason ? " · " + escHtml(t.reason) : "") : escHtml(t.reason || "refused")}</li>`).join("")}</ul>` : emptyHtml("None yet. Every tap of /t is written down, refused ones with the reason.")}\n        </div>\n` : ""}\n\n      <label class="se-field"><span class="se-flabel">If you dispute a miss</span>\n        <select data-k="strict"><option value="0"${v.strict === "0" ? " selected" : ""}>Your word is final</option>\n          <option value="1"${v.strict === "1" ? " selected" : ""}>Strict: a second AI judge decides</option></select></label>\n      <div class="se-fhint">Strict applies at once and leaving it waits 24h. While a strict gate is open or its miss is waiting,\n        charging cannot be switched off. If the second judge is not sure, nothing is charged.</div>\n\n      <label class="se-field"><span class="se-flabel">State</span>\n        <select data-k="active"><option value="1"${v.active ? " selected" : ""}>Active</option><option value="0"${!v.active ? " selected" : ""}>Paused</option></select></label>\n      <div class="se-fhint">Pausing is an easing: it takes effect in 24h, and setting it back to Active before then calls it off.</div>\n\n      <label class="se-field"><span class="se-flabel">Takes effect</span>\n        <input type="date" data-k="effective" value="${escHtml(v.effective)}"></label>\n      <div class="se-fhint">Blank: now, with easings waiting their 24h. A date moves the whole save to that day; an easing dated sooner than 24h still waits. Nothing reaches back into a day already judged.</div>\n\n      ${pend.length ? `<div class="se-field"><div class="se-flabel">Scheduled</div>${pend.map((pg, i) => `<div class="gd-pend-row"><span>${pg.label ? escHtml(pg.label) + " → " : ""}${escHtml(pg.text)} from ${escHtml(pg.effective_date)}</span>\n          <button type="button" class="be-btn-secondary" data-calloff="${i}">Call off</button></div>`).join("")}\n        <div class="se-fhint">Anything that makes a gate easier waits 24h, so it cannot be loosened in the moment you want to dodge it.</div></div>` : ""}`;
  }
  drawSheet(n ? n.label : "New gate", body, `${E.error ? `<div class="se-error">${escHtml(E.error)}</div>` : ""}\n      <button class="se-save" id="gd-save">${n ? "Save gate" : "Create gate"}</button>\n      ${n ? `<button class="se-del" id="gd-delete">${E.confirmDelete ? "Tap again to delete" + (n.active ? " (in 24h)" : "") : "Delete gate"}</button>` : ""}`);
  wireSheet(n);
}

const ALL_DIGITS = "0123456";

const tagDigits = a => a.days_of_week == null ? ALL_DIGITS : String(a.days_of_week);

const ndayDigit = d => String(WEEKDAYS.find(w => w.nday === d).i);

function schedGroups(n) {
  if (!n.schedule_rows) return [ {
    label: "Every day it runs",
    time: "",
    digits: ALL_DIGITS
  } ];
  return n.schedule_rows.map(r => ({
    label: WEEKDAYS.filter(w => r.days.includes(w.nday)).map(w => w.name).join(", "),
    time: `${r.from}–${r.to}`,
    digits: WEEKDAYS.filter(w => r.days.includes(w.nday)).map(w => String(w.i)).join("")
  }));
}

function tagStateWords(a) {
  return !a.keys_set ? "no keys yet" : a.pending_live_at ? `starts counting ${stamp(a.pending_live_at)}` : !a.active ? "paused" : !a.last_tap_at ? "live, never tapped" : `last tap ${stamp(a.last_tap_at)}`;
}

function gateTagsHtml(n) {
  const assigned = n.tags || [];
  const groups = schedGroups(n);
  const bare = String((n.tags_uncovered || []).join(""));
  const onSomeRow = new Set;
  const rowsHtml = groups.map((g, gi) => {
    const here = assigned.filter(a => [ ...g.digits ].some(d => tagDigits(a).includes(d)));
    here.forEach(a => onSomeRow.add(a.id));
    const full = here.filter(a => [ ...g.digits ].every(d => tagDigits(a).includes(d))).map(a => a.tag_id);
    const offer = G.tags.filter(t => !full.includes(t.id));
    const missing = [ ...g.digits ].filter(d => bare.includes(d));
    return `<div class="gd-sched-row">\n      <div class="gd-row-line"><span class="gd-row-name">${escHtml(g.label)}</span><span class="gd-mono">${escHtml(g.time)}</span></div>\n      ${here.map(a => {
      const part = [ ...g.digits ].filter(d => tagDigits(a).includes(d));
      return `<div class="gd-tag">\n          <div class="gd-row-line"><span class="gd-row-name">${escHtml(a.label)}</span>${part.length < g.digits.length ? `<span class="se-fhint">only ${escHtml(tagDaysPhrase(part.join("")))}</span>` : ""}</div>\n          <div class="se-fhint">${escHtml(tagStateWords(a))}${(a.also_on || []).length ? ` · also clears ${escHtml(a.also_on.join(", "))}` : ""}${a.pending_days_at ? ` · ${escHtml(tagDaysPhrase(a.pending_days))} from ${escHtml(stamp(a.pending_days_at))}` : ""}</div>\n          <div class="gd-actions">\n            <button type="button" class="be-btn-secondary" data-tagactive="${a.id}" data-to="${a.active ? 0 : 1}">${a.active ? "Pause" : "Resume"}</button>\n            <button type="button" class="be-btn-secondary gd-danger" data-tagoff="${a.id}" data-group="${gi}">Take off these days</button>\n          </div></div>`;
    }).join("")}\n      ${missing.length ? `<div class="se-fhint gd-bad-text">No live tag with keys clears it on ${escHtml(tagDaysPhrase(missing.join("")))}.</div>` : ""}\n      ${offer.length ? `<select data-tagassign="${gi}"><option value="">+ Tag for these days…</option>${offer.map(t => `<option value="${t.id}">${escHtml(t.label)}${t.keys_set ? "" : " (no keys yet)"}</option>`).join("")}</select>` : G.tags.length ? "" : '<div class="se-fhint">No tags yet — set one up under Tags in Settings → Gates.</div>'}\n    </div>`;
  }).join("");
  const stray = assigned.filter(a => !onSomeRow.has(a.id));
  return `<div class="se-field"><div class="se-flabel">Tags, by schedule</div>\n    ${rowsHtml}\n    ${stray.map(a => `<div class="gd-tag">\n        <div class="gd-row-line"><span class="gd-row-name">${escHtml(a.label)}</span>\n          <span class="se-fhint">${escHtml(tagDaysPhrase(a.days_of_week))}, which the gate does not run on</span></div>\n        <div class="gd-actions"><button type="button" class="be-btn-secondary gd-danger" data-tagdel="${a.id}">Take off this gate</button></div>\n      </div>`).join("")}\n    <div class="se-fhint">A tap counts only on the days its tag is under — on the gate's day, so a 00:30 tap on a 23:00\n      window counts for the night it belongs to. On a tag-only gate a tag added to a row starts counting in 24h\n      (it is another way to clear the gate); taking one off lands at once, unless a day would be left with no\n      tag. Tags themselves — names, UIDs, keys — are set up under Tags.</div>\n  </div>`;
}

function renderTags() {
  const el = $("#gd-tags");
  const tapUrl = (G.nodes[0] || {}).tap_url || "";
  el.innerHTML = subHead("NFC tags") + '<div class="be-list">' + G.tags.map(t => sheetRow("tag", t.label, {
    id: t.id,
    meta: t.uid,
    sub: t.gates.length ? "On " + t.gates.map(a => `${a.node_label} (${tagDaysPhrase(a.days_of_week)})` + (a.active ? "" : ", paused")).join("; ") : "On no gate yet",
    badge: t.keys_set ? "" : "no keys"
  })).join("") + beAddRow("Add tag", 'id="gd-tagadd"') + `<div class="be-set-row"><span class="be-row-text"><span class="be-row-name">Tap URL</span>\n        <span class="be-row-meta gd-wrap">${escHtml(tapUrl || "set a Scan URL in Connections first")}</span></span>\n        ${tapUrl ? `<button class="be-btn-secondary" data-copy="${escHtml(tapUrl)}" data-what="Tap URL">Copy</button>` : ""}</div>` + sheetRow("steps", "How to program a tag", {}) + "</div>";
  $("#gd-tagadd").addEventListener("click", () => openSheet("tag"));
  wireRows(el);
}

function tagDraft(id) {
  const t = id == null ? null : G.tags.find(x => x.id === id);
  return {
    id: t ? t.id : null,
    label: t ? t.label : "",
    uid: "",
    meta: "",
    mac: "",
    reveal: false,
    confirmDelete: false
  };
}

function paintTag() {
  const F = G.tagForm;
  const t = F.id == null ? null : G.tags.find(x => x.id === F.id);
  if (F.id != null && !t) {
    closeSheet();
    return;
  }
  const key = (k, label) => F.reveal ? `<div class="se-field"><span class="se-flabel">${label}</span><div class="se-frow"><span class="se-static gd-mono">${escHtml(F[k])}</span>\n        <button type="button" class="se-inline-act" data-copy="${escHtml(F[k])}" data-what="${label}">Copy</button></div></div>` : field(label, `<input type="password" data-tf="${k}" autocomplete="off" value="${escHtml(F[k])}" placeholder="${t && t.keys_set ? "set — type to replace" : "32 hex chars"}" class="gd-mono">`);
  const el = drawSheet(t ? t.label : "New tag", field("Name", `<input type="text" data-tf="label" value="${escHtml(F.label)}" placeholder="e.g. Gym door">`) + (t ? `<div class="se-field"><span class="se-flabel">UID</span><span class="se-static gd-mono">${escHtml(t.uid)}</span>\n        <span class="se-fhint">${t.last_tap_at ? `Last tap ${escHtml(stamp(t.last_tap_at))}, read ${escHtml(t.last_counter)}.` : "Never tapped."}\n          ${t.gates.length ? "" : "On no gate yet: add it to a gate's schedule in that gate's form."}</span></div>` : field("UID", `<input type="text" data-tf="uid" value="${escHtml(F.uid)}" placeholder="7 bytes, 14 hex chars" class="gd-mono">`)) + key("meta", "Meta key") + key("mac", "File key") + `<button type="button" class="be-btn-secondary" id="gd-genkeys">${F.reveal ? "Regenerate" : "Generate both keys"}</button>\n      <span class="se-fhint">${F.reveal ? "Copy BOTH into your tag writer before saving — once stored they are never shown again. " + "The way back is a new pair and a rewritten tag, not a lookup." : "Generated keys come from this device's cryptographic random source and are stored in config.json on the server — never the " + "database, which is backed up. One pair serves every gate the tag is on."}</span>`, `<button class="se-save" id="gd-tfsave">${t ? "Save tag" : "Add tag"}</button>\n    ${t ? `<button class="se-del" id="gd-tfdel">${F.confirmDelete ? "Tap again — off every gate" : "Delete tag"}</button>` : ""}`);
  el.querySelectorAll("[data-tf]").forEach(inp => inp.addEventListener("input", () => {
    F[inp.dataset.tf] = inp.value;
  }));
  $("#gd-genkeys").addEventListener("click", () => {
    if (!(window.crypto && crypto.getRandomValues)) {
      toast("This browser has no cryptographic random source — paste keys from your tag writer instead.");
      return;
    }
    F.meta = randomKey();
    F.mac = randomKey();
    F.reveal = true;
    paintTag();
  });
  $("#gd-tfsave").addEventListener("click", saveTagForm);
  const del = $("#gd-tfdel");
  if (del) del.addEventListener("click", async () => {
    if (!F.confirmDelete) {
      F.confirmDelete = true;
      paintTag();
      return;
    }
    const res = await apiSendData(`/api/nfc-tags/${F.id}`, "DELETE");
    if (!res.ok) {
      toast(refusal(res, "Delete refused"));
      return;
    }
    await reloadConfig();
    closeSheet();
  });
}

async function saveTagForm() {
  const F = G.tagForm;
  const label = F.label.trim(), keys = !!(F.meta || F.mac);
  if (!label) {
    toast("A tag needs a name");
    return;
  }
  if (keys && !(F.meta && F.mac)) {
    toast("Both keys, or neither");
    return;
  }
  if (F.id == null) {
    const res = await apiSendData("/api/nfc-tags", "POST", {
      label: label,
      uid: F.uid
    });
    if (!res.ok) {
      toast(refusal(res, "Could not add it"));
      return;
    }
    F.id = res.data.id;
  } else if (label !== (G.tags.find(t => t.id === F.id) || {}).label) {
    const res = await apiSendData(`/api/nfc-tags/${F.id}`, "PATCH", {
      label: label
    });
    if (!res.ok) {
      toast(refusal(res, "Not renamed"));
      return;
    }
  }
  if (keys) {
    const res = await apiSendData(`/api/nfc-tags/${F.id}/keys`, "PUT", {
      meta: F.meta,
      mac: F.mac
    });
    if (!res.ok) {
      toast(refusal(res, "Those keys were refused"));
      await reloadConfig();
      return;
    }
  }
  toast("Tag saved");
  await reloadConfig();
  closeSheet();
}

function randomKey() {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return Array.from(b, x => x.toString(16).padStart(2, "0")).join("").toUpperCase();
}

function wireSheet(n) {
  const el = $("#gd-sheet");
  const E = G.edit;
  const v = E.v;
  el.querySelectorAll("[data-k]").forEach(inp => {
    const k = inp.dataset.k;
    const ev = inp.tagName === "SELECT" || inp.type === "date" || inp.type === "time" ? "change" : "input";
    inp.addEventListener(ev, () => {
      v[k] = k === "active" ? inp.value === "1" : inp.value;
      if (inp.dataset.rerender) {
        E.forceRender = true;
        renderSheet();
      }
    });
  });
  el.querySelectorAll("[data-row] [data-day]").forEach(b => b.addEventListener("click", () => {
    const d = b.dataset.day;
    const i = +b.closest("[data-row]").dataset.row;
    const row = v.rows[i];
    if (row.days.includes(d)) row.days = row.days.filter(x => x !== d); else {
      v.rows.forEach((r, j) => {
        if (j !== i) r.days = r.days.filter(x => x !== d);
      });
      row.days = row.days.concat(d);
    }
    E.forceRender = true;
    renderSheet();
  }));
  el.querySelectorAll("[data-rk]").forEach(inp => inp.addEventListener("change", () => {
    v.rows[+inp.dataset.row][inp.dataset.rk] = inp.value;
  }));
  el.querySelectorAll("[data-rowdel]").forEach(b => b.addEventListener("click", () => {
    v.rows.splice(+b.dataset.rowdel, 1);
    E.forceRender = true;
    renderSheet();
  }));
  const rowAdd = el.querySelector("#gd-rowadd");
  if (rowAdd) rowAdd.addEventListener("click", () => {
    const used = v.rows.flatMap(r => r.days);
    const last = v.rows[v.rows.length - 1] || newSchedRow([], "09:00", "10:00");
    v.rows.push(newSchedRow(WEEKDAYS.map(w => w.nday).filter(d => !used.includes(d)), last.from, last.to));
    E.forceRender = true;
    renderSheet();
  });
  const sched = el.querySelector("#gd-sched");
  if (sched) sched.addEventListener("click", () => {
    v.sched = true;
    v.rows = (n && n.schedule_rows ? n.schedule_rows : [ {
      days: [ "mo", "tu", "we", "th", "fr" ],
      from: n && n.window_start || "09:00",
      to: n && n.window_end || "10:00"
    } ]).map(r => newSchedRow(r.days, r.from, r.to));
    E.forceRender = true;
    renderSheet();
  });
  const taps = el.querySelector("#gd-taps");
  if (taps) taps.addEventListener("click", () => loadTaps(n.id));
  el.querySelectorAll("[data-calloff]").forEach(b => b.addEventListener("click", async () => {
    const grp = pendingGroups(n.pending_changes || [])[+b.dataset.calloff];
    for (const f of grp.fields) {
      const res = await apiSendData(`/api/accountability/nodes/${n.id}/pending/${f}`, "DELETE");
      if (!res.ok) {
        toast(refusal(res, "Could not call it off"));
        break;
      }
    }
    await reloadConfig();
  }));
  const groups = n ? schedGroups(n) : [];
  const answered = async (res, what) => {
    if (!res.ok) {
      toast(refusal(res, what));
      return false;
    }
    const at = res.data && (res.data.pending_live_at || res.data.pending && res.data.apply_at);
    if (at) toast(`It starts counting ${stamp(at)}`);
    return true;
  };
  el.querySelectorAll("[data-tagassign]").forEach(sel => sel.addEventListener("change", async () => {
    const tagId = +sel.value;
    if (!tagId) return;
    const g = groups[+sel.dataset.tagassign];
    const a = (n.tags || []).find(x => x.tag_id === tagId);
    const days = a ? [ ...new Set(tagDigits(a) + g.digits) ].sort().join("") : g.digits;
    const res = a ? await apiSendData(`/api/accountability/tags/${a.id}`, "PATCH", {
      days_of_week: days
    }) : await apiSendData(`/api/accountability/nodes/${n.id}/tags`, "POST", {
      tag_id: tagId,
      days_of_week: days
    });
    await answered(res, "That tag was refused");
    E.forceRender = true;
    await reloadConfig();
  }));
  el.querySelectorAll("[data-tagoff]").forEach(b => b.addEventListener("click", async () => {
    if (b.dataset.armed !== "1") {
      b.dataset.armed = "1";
      b.textContent = "Tap again";
      return;
    }
    const a = (n.tags || []).find(x => x.id === +b.dataset.tagoff);
    const g = groups[+b.dataset.group];
    const left = [ ...tagDigits(a) ].filter(d => !g.digits.includes(d)).join("");
    const res = left ? await apiSendData(`/api/accountability/tags/${a.id}`, "PATCH", {
      days_of_week: left
    }) : await apiSendData(`/api/accountability/tags/${a.id}`, "DELETE");
    await answered(res, "That was refused");
    E.forceRender = true;
    await reloadConfig();
  }));
  el.querySelectorAll("[data-tagdel]").forEach(b => b.addEventListener("click", async () => {
    if (b.dataset.armed !== "1") {
      b.dataset.armed = "1";
      b.textContent = "Tap again";
      return;
    }
    const res = await apiSendData(`/api/accountability/tags/${b.dataset.tagdel}`, "DELETE");
    await answered(res, "That was refused");
    E.forceRender = true;
    await reloadConfig();
  }));
  el.querySelectorAll("[data-tagactive]").forEach(b => b.addEventListener("click", async () => {
    const res = await apiSendData(`/api/accountability/tags/${b.dataset.tagactive}`, "PATCH", {
      active: +b.dataset.to
    });
    await answered(res, "That change was refused");
    E.forceRender = true;
    await reloadConfig();
  }));
  const del = el.querySelector("#gd-delete");
  if (del) del.addEventListener("click", async () => {
    if (!E.confirmDelete) {
      E.confirmDelete = true;
      E.forceRender = true;
      renderSheet();
      return;
    }
    const q = v.effective ? `?effective_from=${encodeURIComponent(v.effective)}` : "";
    const res = await apiSendData(`/api/accountability/nodes/${n.id}${q}`, "DELETE");
    if (!res.ok) {
      toast(refusal(res, "Delete refused"));
      return;
    }
    if (res.data && res.data.pending) toast(`Deleted from ${res.data.effective_date} — it runs until then`); else {
      toast("Gate deleted");
      closeSheet();
    }
    await reloadConfig();
  });
  el.querySelector("#gd-save").addEventListener("click", () => n ? saveGate(n) : createGate());
}

async function createWeeklySource(v) {
  const rows = v.rows.filter(r => r.days.length);
  if (!rows.length) return {
    error: "Pick at least one day."
  };
  for (const r of rows) {
    if (hhmmMin(r.from) == null || hhmmMin(r.to) == null) return {
      error: "Set both times on every row."
    };
  }
  const uids = [];
  for (const r of rows) {
    const s = hhmmMin(r.from), e = hhmmMin(r.to);
    let dur = e - s;
    if (dur <= 0) dur += DAY_MIN;
    const res = await apiSendData("/api/schedules", "POST", {
      kind: "rule",
      title: null,
      start: `${wallDay()}T${clockHHMM(s)}:00`,
      duration: `PT${Math.floor(dur / 60)}H${dur % 60}M`,
      recurrenceRules: [ {
        "@type": "RecurrenceRule",
        frequency: "weekly",
        byDay: WEEKDAYS.map(w => w.nday).filter(d => r.days.includes(d)).map(day => ({
          "@type": "NDay",
          day: day
        }))
      } ]
    });
    if (!res.ok || !res.data.uid) return {
      error: refusal(res, "The schedule was not saved")
    };
    uids.push(res.data.uid);
  }
  if (uids.length === 1) return {
    uid: uids[0]
  };
  const res = await apiSendData("/api/schedules", "POST", {
    kind: "schedule",
    title: null,
    entries: uids
  });
  if (!res.ok || !res.data.uid) return {
    error: refusal(res, "The schedule was not saved")
  };
  return {
    uid: res.data.uid
  };
}

async function createGate() {
  const E = G.edit;
  const v = E.v;
  const fail = msg => {
    E.error = msg;
    E.forceRender = true;
    renderSheet();
    toast(msg);
  };
  if (!v.label.trim()) return fail("A gate needs a name.");
  const src = await createWeeklySource(v);
  if (src.error) return fail(src.error);
  const loc = G.locations.find(l => String(l.id) === String(v.location));
  const radius = parseInt(v.radius);
  const res = await apiSendData("/api/accountability/nodes", "POST", {
    label: v.label.trim(),
    source_uid: src.uid,
    geofence_lat: loc ? loc.lat : null,
    geofence_lng: loc ? loc.lng : null,
    geofence_radius_m: loc ? isNaN(radius) ? loc.radius_m : radius : null
  });
  if (!res.ok) return fail(refusal(res, "Create failed"));
  await reloadConfig();
  toast("Gate created — its scan link is in the sheet");
  openEditor(res.data.id);
}

async function saveGate(n) {
  const E = G.edit;
  const v = E.v;
  const fail = msg => {
    E.error = msg;
    E.forceRender = true;
    renderSheet();
    toast(msg);
  };
  const body = {};
  if (v.label.trim() && v.label.trim() !== n.label) body.label = v.label.trim();
  if (v.proof !== v.proof0) body.proof_mode = v.proof;
  if (v.allDay !== v.allDay0 && v.proof !== "routine") body.all_day = v.allDay === "1" ? 1 : 0;
  if (v.strict !== v.strict0) body.strict = Number(v.strict);
  const radius = parseInt(v.radius);
  if (v.proof === "link" && !isNaN(radius) && radius !== n.geofence_radius_m) body.geofence_radius_m = radius;
  if (v.location) {
    const loc = G.locations.find(l => String(l.id) === String(v.location));
    if (loc) {
      body.geofence_lat = loc.lat;
      body.geofence_lng = loc.lng;
      if (isNaN(radius) || n.geofence_lat == null) body.geofence_radius_m = isNaN(radius) ? loc.radius_m : radius;
    }
  }
  if (v.sched) {
    const src = await createWeeklySource(v);
    if (src.error) return fail(src.error);
    body.source_uid = src.uid;
  }
  const messages = [];
  if (Object.keys(body).length) {
    if (v.effective) body.effective_from = v.effective;
    const res = await apiSendData(`/api/accountability/nodes/${n.id}`, "PATCH", body);
    if (!res.ok) return fail(refusal(res, "Not saved"));
    const out = res.data || {};
    if ((out.immediate || []).length) {
      messages.push(`${out.immediate.map(f => GATE_FIELDS[f] || f).join(", ")}: now`);
    }
    if ((out.pending || []).length) {
      const days = [ ...new Set(out.pending.map(f => (out.scheduled[f] || {}).effective_date)) ];
      messages.push(`${[ ...new Set(out.pending.map(f => GATE_FIELDS[f] || f)) ].join(", ")}: from ${days.join(" / ")}` + (v.effective && !days.includes(v.effective) ? ` (not ${v.effective} — an easing waits 24h)` : ""));
    }
  }
  if (v.active !== v.active0) {
    const route = v.active ? "activate" : "disable";
    const res = await apiSendData(`/api/accountability/nodes/${n.id}/${route}`, "PATCH", v.active || !v.effective ? undefined : {
      effective_from: v.effective
    });
    if (!res.ok) return fail(refusal(res, v.active ? "Resume refused" : "Pause refused"));
    messages.push(v.active ? "active" : `paused from ${res.data && res.data.effective_date || "in 24h"}`);
  }
  E.error = "";
  toast(messages.length ? messages.join(" · ") : "Nothing changed");
  await reloadConfig();
  closeSheet();
}

function renderLedger() {
  const L = G.ledger;
  if (!L) {
    drawSheet("Judged days", emptyHtml("The record did not load. Close this and try again.", "gd-bad-text"));
    return;
  }
  const rows = L.rows.filter(r => !G.ledgerGate || String(r.node_id) === G.ledgerGate);
  const sum = st => rows.filter(r => st.includes(r.charge_status)).reduce((t, r) => t + (r.amount_cents || 0), 0);
  const gates = [ ...new Map(L.rows.map(r => [ r.node_id, r.label ])).entries() ];
  drawSheet("Judged days", (gates.length > 1 ? field("Gate", `<select id="gd-lgate"><option value="">every gate</option>${gates.map(([id, label]) => `<option value="${id}"${String(id) === G.ledgerGate ? " selected" : ""}>${escHtml(label)}</option>`).join("")}</select>`) : "") + `<div class="se-fhint">Every day the judge has frozen from ${escHtml(L.from)} to ${escHtml(L.to)} — met, missed and\n      called off. A frozen row is never re-scored under later settings. The receipts are under Misses. Charged: ${money(sum([ "succeeded" ]))}${sum([ "unknown" ]) ? ` · unknown (may have charged): ${money(sum([ "unknown" ]))}` : ""} · would have charged if live:\n      ${money(sum([ "would_fire", "dryrun" ]))}.</div>` + (rows.length ? `<div class="gd-ledger">${rows.map(r => `<div class="gd-lrow gd-lo-${escHtml(r.outcome)}">\n        <span class="gd-ldate">${escHtml(r.date)}</span>\n        <span class="gd-lgate">${escHtml(r.label)}</span>\n        <span class="gd-lout">${escHtml(OUTCOME_WORD[r.outcome] || r.outcome)}${r.failure_reason ? " · " + escHtml(gateReason(r.failure_reason)) : ""}</span>\n        <span class="gd-lcharge">${r.outcome === "met" || r.outcome === "off" ? "" : escHtml(gateStatus(r.charge_status))}${r.amount_cents ? " · " + money(r.amount_cents) : ""}${r.charge_id ? ` · <span class="gd-mono">#${escHtml(r.charge_id)}</span>` : ""}</span>\n        ${r.window_start ? `<span class="gd-lwin">judged against ${escHtml(r.window_start)}–${escHtml(r.window_end)}${r.offset_days ? " +1d" : ""}</span>` : ""}\n      </div>`).join("")}</div>` : emptyHtml("Nothing judged in this range.")));
  const sel = $("#gd-lgate");
  if (sel) sel.addEventListener("change", () => {
    G.ledgerGate = sel.value;
    renderLedger();
  });
}

function rulesHtml() {
  const b = G.billing || {};
  return `<ol class="gd-rules">\n    <li><b>Where a day's window comes from.</b> This day's change (a drag on the day) beats the schedule, which beats\n      the weekly window, which beats the gate's default. The day view says which one set each window.</li>\n    <li><b>Easing waits 24h; tightening is immediate.</b> Anything that makes a gate easier — a later deadline or an earlier opening, a\n      wider radius, pausing, deleting, all-day, link instead of tag — lands 24h later and can be\n      called off until then. A tightening applies at once and cancels the pending easing on that field.</li>\n    <li><b>Near the deadline, only tighter.</b> Within 24h of a gate's close its day can only be tightened —\n      an earlier deadline or a later opening — and cannot be moved later, widened or called off. Putting a\n      called-off day back is always allowed.</li>\n    <li><b>A judged day is frozen.</b> After a day settles the judge writes one row for it — met, missed, or did\n      not run — stamped with the window it was judged against. Later settings never rewrite it. Only yesterday\n      and today can move money; an older day found unjudged costs nothing.</li>\n    <li><b>Only a clear miss costs money.</b> A photo nobody could judge, or a window the server was down for, is not a\n      miss. Neither counts as a gate met.</li>\n    <li><b>Every miss waits 12 hours.</b> You are told, and can dispute it with a sentence and photos. For a normal gate your\n      word is final. For a strict one a second, stronger AI judge decides, and has to say why it was clearly missed; if it is not\n      sure, or does not answer within 12 hours, nothing is charged. It can still be wrong.</li>\n    <li><b>One price for every gate.</b> Now: ${escHtml(b.price || "")}. It is fixed when a day's window opens. A variable price is\n      drawn once, when the miss is recorded, and the receipt shows the draw.</li>\n    <li><b>Live reaches forward only.</b> It asks twice, and a day is at stake only if charging was live before its window\n      opened. Off is immediate, unless a strict gate is open or its miss is waiting.</li>\n    <li><b>One miss, one charge.</b> A charge is marked as being sent before it is sent. If Beeminder's answer is lost it is logged as\n      possibly charged, counts against the cap, and is never tried again.</li>\n    <li><b>Three limits.</b> The cap here, ${money(b.cap_cents)} in any 7 days, skips a charge that would go over it. The limit on your card\n      holds even if this app is wrong. Off stops everything that is still waiting, except while a strict gate is open or waiting.</li>\n    <li><b>What each proof is worth.</b> A tag tap is cryptographic. A link scan and its geofence are an honour\n      system — the phone reports its own location. Hours are self-reported.</li>\n    <li><b>Who can change this page.</b> ${G.settings.own_copy ? `Any device signed in with your password, and ${G.settings.self_hosted ? "anyone who can sign in to your server" : "the person who runs the server"}.` : "It has no login: any device on your tailnet can open it and change anything here, including arming. The tailnet is the whole boundary."} The only public part is the scan\n      server, which serves the scan and tap routes and can read nothing but a gate's name.</li>\n    <li><b>Secrets.</b> The Beeminder token and every tag's keys live in config.json on the server, never in the\n      database or its backups. This page can set or clear them and can never read them back.</li>\n  </ol>`;
}

const TAG_STEPS = `<ol class="gd-rules">\n  <li>In NFC.cool, if the tag already shows "SUN Authenticity", tap <b>Disable SUN Verification</b> first,\n    so the SUN set up below is the only one on the tag.</li>\n  <li>Read the tag's UID — 7 bytes, 14 hex characters, starting 04 for a genuine NXP tag. It is NOT the\n    picc_data or cmac in a programmed tag's URL: picc_data is the UID encrypted with the read counter, and cmac\n    is a signature, so both change on every tap.</li>\n  <li>Add the tag here NOW (NFC tags → + Add tag → name, UID, then Generate both keys), so a half-failed write never\n    leaves you holding a configured tag whose keys are nowhere. Copy both keys while the form is open.</li>\n  <li>Copy the tap URL. The zeros are placeholders; the tag overwrites them on every tap.</li>\n  <li>In NFC.cool Tools, write the full tap URL as the NDEF URL, zeros included.</li>\n  <li>Turn on SUN / SDM on the NDEF file (file 02): encrypted PICC data mirror at the e= zeros with UID and\n    read-counter mirroring on (not the plain uid=…&amp;ctr=… variant — it is rejected deliberately); SDMMAC mirror\n    at the c= zeros; no encrypted file data; MAC input offset = MAC offset; NDEF read access free;\n    <b>SDM Meta Read = key 1, SDM File Read = key 2</b>.</li>\n  <li>In the tag's NTAG 424 DNA key settings, set <b>key 1 to the Meta key</b> and <b>key 2 to the File\n    key</b> from this form — all 32 hex characters, never a short value like 1 (NFC.cool reads "1" as\n    000…001, a key anyone can guess, which makes the tap no proof at all). Do this LAST. If you also change key 0,\n    write it down somewhere durable. Leave it in AES mode, not LRP.</li>\n  <li>Back here: open the gate, put the tag on the schedule rows it should clear, and set Proof to "NFC tag\n    only". It refuses until every day it runs has a tag with its keys — that refusal is the check working.</li>\n  <li>Tap it. You should see "Verified tap, read N" and, per gate, whether it counts right now and why not. If not, the gate's Last taps says which stage failed.\n    Nothing there at all means the tap never reached the server.</li>\n</ol>`;

document.addEventListener("keydown", e => {
  if (isPrivacyChord(e)) {
    e.preventDefault();
    setPrivacy(!privacyOn());
    return;
  }
  if (isRefreshChord(e)) {
    e.preventDefault();
    if (e.repeat) return;
    if (window.parent !== window) window.parent.refreshApp(); else if (unsavedTyping()) toast("Not refreshed: save or close what you are typing first"); else location.reload();
    return;
  }
  const typing = e.target.matches && e.target.matches("input, textarea, select");
  if (e.key === "Escape") {
    if (liveDrag) return;
    if (G.sheet) {
      closeSheet();
      return;
    }
    if (window.frameElement) window.parent.document.dispatchEvent(new window.parent.KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true
    }));
    return;
  }
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key === "z" && !typing) {
    e.preventDefault();
    runUndo();
  }
});

popInstall();

gateSheetPops();

$("#gd-sheet-back").addEventListener("click", closeSheet);

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && !liveDrag && (!G.sheet || G.sheet.kind === "day")) loadAll();
});

window.addEventListener("hashchange", async () => {
  const gate = readRoute();
  await loadAll();
  followRoute(gate);
});

if (window.frameElement) {
  const host = window.parent, off = new AbortController, on = {
    signal: off.signal,
    capture: true
  };
  const main = $("#gd-main");
  new ResizeObserver(() => {
    if (main.offsetHeight) window.frameElement.style.height = `${main.offsetHeight}px`;
  }).observe(main);
  host.document.addEventListener("scroll", standSheet, on);
  host.addEventListener("resize", standSheet, on);
  if (host.visualViewport) host.visualViewport.addEventListener("resize", () => setTimeout(standSheet, 50), on);
  host.document.addEventListener("pointerdown", () => {
    if (G.sheet) closeSheet();
  }, on);
  window.addEventListener("pagehide", () => {
    off.abort();
    host.document.body.classList.remove("gates-sheet");
  });
}

SHEET_AT_BOTTOM.addEventListener("change", standSheet);

(async function start() {
  const gate = readRoute();
  await loadAll();
  followRoute(gate);
})();
