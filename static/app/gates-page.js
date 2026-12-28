const JUDGE_STALE_MIN = 30;

const ARM_CONFIRM_MS = 6e3;

const gatesView = {
  billing: null,
  ledger: null,
  charges: null,
  tags: [],
  taps: {},
  sheet: null,
  edit: null,
  tagForm: null,
  price: null,
  capAsk: null,
  disputes: {},
  tokenCheck: null,
  armConfirmUntil: 0,
  ledgerGate: ""
};

function dayLabel(ymd) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short"
  });
}

function gateStamp(iso) {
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

const gateRefusal = (res, what) => res.data && res.data.error || `${what} (${res.status || "offline"})`;

let nodeReads = 0;

async function readGates() {
  const n = ++nodeReads;
  const [nodes, locations] = await Promise.all([ apiGet("/api/accountability/nodes", state.accountabilityNodes), apiGet("/api/locations", state.locations) ]);
  if (n !== nodeReads) return;
  Object.assign(state, {
    accountabilityNodes: nodes,
    locations: locations
  });
  beCounts.qr = nodes.filter(n => n.active).length;
  beCounts.locations = locations.filter(l => l.active !== 0).length;
  renderGates();
  renderGatesBoundary();
  renderLocations();
}

let gateReads = 0;

async function loadGates() {
  const n = ++gateReads, v = gatesView;
  const [billing, ledger, tags, charges] = await Promise.all([ apiGet("/api/gates/billing", v.billing), apiGet("/api/gates/ledger", v.ledger), apiGet("/api/nfc-tags", v.tags), apiGet("/api/gates/charges", v.charges), readGates() ]);
  if (n !== gateReads) return;
  Object.assign(v, {
    billing: billing,
    ledger: ledger,
    tags: tags,
    charges: charges
  });
  renderCharges();
  renderMoney();
  renderTags();
  paintGateSheet();
}

async function gateWritten() {
  await loadGates();
  refreshVisible();
}

async function openGatesDashboard(nodeId) {
  await goRoute("settings/qr", true);
  if (nodeId != null) openGateEditor(+nodeId);
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && currentRoute() === "settings/qr" && !gatesView.sheet) loadGates();
});

const gateHead = title => `<div class="be-sub-head">${escHtml(title)}</div>`;

const gateRow = (kind, name, opts) => beRow(Object.assign({
  name: name,
  attrs: `data-sheet="${kind}"`
}, opts));

const gatesFailed = what => `<div class="be-list"><div class="be-set-row"><span class="be-set-name gd-bad-text">${escHtml(what)}</span>\n    <button class="be-btn-secondary" data-retry="1">Try again</button></div></div>`;

function wireGateRows(el) {
  el.querySelectorAll("[data-sheet]").forEach(b => b.addEventListener("click", () => openGateSheet(b.dataset.sheet, b.dataset.row === "" ? null : +b.dataset.row)));
  el.querySelectorAll("[data-copy]").forEach(b => b.addEventListener("click", () => copyAndSay(b.dataset.copy, b.dataset.what)));
  el.querySelectorAll("[data-retry]").forEach(b => b.addEventListener("click", loadGates));
}

const GATE_SHEETS = {
  gate: {
    paint: renderGateForm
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
    paint: () => drawGateSheet("How to program a tag", TAG_STEPS)
  },
  rules: {
    paint: () => drawGateSheet("How gates work", rulesHtml())
  },
  lesson: {
    paint: () => {},
    keep: true
  }
};

function openGateSheet(kind, id) {
  if (kind === "gate") {
    openGateEditor(id);
    return;
  }
  gatesView.edit = null;
  gatesView.price = gatesView.capAsk = null;
  gatesView.tagForm = kind === "tag" ? tagDraft(id) : null;
  showGateSheet(kind, id);
}

function showGateSheet(kind, id) {
  gatesView.sheet = {
    kind: kind,
    id: id == null ? null : id
  };
  const sheet = document.getElementById("gd-sheet");
  sheet.innerHTML = "";
  sheet.dataset.kind = kind;
  paintGateSheet(true);
  showSheet("gd-sheet");
}

function closeGateSheet() {
  gatesView.sheet = gatesView.edit = gatesView.tagForm = gatesView.price = gatesView.capAsk = null;
  hideSheet("gd-sheet");
}

defineSheet("gd-sheet", {
  rank: 10,
  isOpen: () => !!gatesView.sheet,
  close: closeGateSheet
});

function typingInGate() {
  const f = document.activeElement;
  return typingIn(f) && f.tagName !== "SELECT" && !!f.closest("#gd-sheet");
}

function paintGateSheet(force) {
  if (!gatesView.sheet) return;
  const s = GATE_SHEETS[gatesView.sheet.kind];
  if (!force && (s.keep || typingInGate())) return;
  s.paint();
}

function drawGateSheet(title, body, foot, o = {}) {
  const el = document.getElementById("gd-sheet");
  const was = el.querySelector(".se-body");
  const at = was ? was.scrollTop : 0;
  el.innerHTML = `<div class="se-head"><span class="se-title">${escHtml(title)}</span>${o.head || ""}\n      <button class="se-cancel" id="gd-close">${foot ? "Cancel" : "Close"}</button></div>\n    <div class="se-body">${body}</div>${foot ? `<div class="se-foot">${foot}</div>` : ""}`;
  el.querySelector(".se-body").scrollTop = at;
  el.querySelector("#gd-close").addEventListener("click", closeGateSheet);
  el.querySelectorAll("[data-copy]").forEach(b => b.addEventListener("click", () => copyAndSay(b.dataset.copy, b.dataset.what)));
  return el;
}

const gateField = (label, control, hint, cls) => `<label class="se-field${cls ? " " + cls : ""}"><span class="se-flabel">${escHtml(label)}</span>\n    <span class="se-frow">${control}</span>${hint ? `<span class="se-fhint">${hint}</span>` : ""}</label>`;

const gateHalf = (label, control) => gateField(label, control, "", "se-half");

const gateCash = attrs => `<span class="se-fsuffix">$</span><input type="number" ${attrs}>`;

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
  const tok = gatesView.tokenCheck, pj = b.photo_judge;
  return [ {
    ok: !judgeStale(b.judge_last_run),
    name: "The judge",
    val: agoLabel(b.judge_last_run),
    hint: "Runs on the server every few minutes and freezes each finished day. Stale = nothing is being decided."
  }, {
    ok: !!(pj && pj.online),
    name: "Photo judge",
    val: pj && pj.online ? pj.by === "api" ? "Haiku, by the API key" : "Haiku, by your Claude subscription" : `not reachable${pj && pj.seen_at ? ` — last heard ${agoLabel(pj.seen_at)}` : ""}`,
    hint: "Judges the photos for a ! line in a day's plan: Haiku on the server when a Claude API key is set " + "(Settings → Connections), otherwise Claude Code on your PC. A photo nobody judges within 12 hours " + "costs nothing." + (state.settings.own_copy ? " If neither can be reached when a line's time begins, that line is not a gate and costs nothing." : "")
  }, {
    ok: !!b.armed_at,
    idle: !b.armed_at,
    name: "Armed",
    val: b.armed_at ? `since ${gateStamp(b.armed_at)}` : "no",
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
  const el = document.getElementById("gd-money");
  const b = gatesView.billing;
  if (!b) {
    el.innerHTML = gateHead("Charging") + gatesFailed("The billing state did not load, so nothing here is known.");
    wireGateRows(el);
    return;
  }
  const v = moneyVerdict(b);
  const mode = b.armed_at ? "live" : "off";
  const confirming = Date.now() < gatesView.armConfirmUntil;
  const bad = checksOf(b).filter(c => !c.ok && !c.idle).map(c => c.name);
  const cs = b.commitments || [];
  const days = [ ...new Set(cs.map(c => c.date)) ].map(d => d === wallDay() ? "today" : dayLabel(d));
  el.innerHTML = gateHead("Charging") + `<div class="be-list">\n      <div class="be-set-row be-config-row">\n        <span class="be-set-name">Missed gates</span>\n        <div class="seg gd-seg" role="group" aria-label="Charging">\n          <button data-mode="off" class="${mode === "off" ? "on" : ""}">Off</button>\n          <button data-mode="live" class="${mode === "live" ? "on gd-on-live" : ""}${confirming ? " gd-confirm" : ""}">${confirming ? `Tap again: bill ${escHtml(b.user || "nobody")}` : "Live"}</button>\n        </div>\n        <span class="be-config-hint gd-verdict"><b class="${v.cls === "gd-good" ? "" : "gd-bad-text"}">${escHtml(v.text)}</b> ${v.sub}</span>\n      </div>\n      ${gateRow("price", "What a miss costs", {
    meta: `${b.price || money(b.default_cents)} · ${money(b.spent_cents)} of ${money(b.cap_cents)} used in 7 days`,
    sub: b.cap_pending ? `The cap drops to ${money(b.cap_pending.cents)} on ${gateStamp(b.cap_pending.apply_at)}` : b.price_error || "",
    subClass: b.price_error && !b.cap_pending ? "be-row-warn" : ""
  })}\n      ${gateRow("stake", "At stake", {
    meta: cs.length ? `${plural(cs.length, "gate")}, ${days.join(" and ")}` : "nothing today or tomorrow"
  })}\n      ${gateRow("account", "Beeminder account", {
    meta: `${b.has_user ? b.user : "no user"} · ${b.has_token ? "token set" : "no token"}`
  })}\n      ${gateRow("card", "Card", {
    meta: b.card ? cardWords(b.card) : "not confirmed"
  })}\n      ${gateRow("checks", "Checks", {
    meta: bad.length ? `not passing: ${bad.join(", ")}` : "all passing"
  })}\n      ${gateRow("rules", "How gates work", {})}\n    </div>`;
  el.querySelectorAll("[data-mode]").forEach(btn => btn.addEventListener("click", () => setCharging(btn.dataset.mode)));
  wireGateRows(el);
}

function paintChecks() {
  const b = gatesView.billing;
  const mark = c => c.idle ? '<span class="gd-mark gd-idle">○</span>' : `<span class="gd-mark ${c.ok ? "gd-good" : "gd-bad"}">${c.ok ? "✓" : "✗"}</span>`;
  const el = drawGateSheet("Checks", '<span class="se-fhint">In the order they are made.</span>' + checksOf(b).map(c => `<div class="gd-row">${mark(c)}<div class="gd-row-main">\n        <div class="gd-row-line"><span class="gd-row-name">${c.name}</span><span class="gd-row-val">${escHtml(c.val)}</span></div>\n        ${c.hint ? `<div class="se-fhint">${c.hint}</div>` : ""}</div></div>`).join("") + '<button class="be-btn-secondary" id="gd-verify">Check the token with Beeminder</button>');
  el.querySelector("#gd-verify").addEventListener("click", async () => {
    const r = await apiGet("/api/gates/billing?verify=1", null);
    if (!r) {
      toast("Could not reach the server");
      return;
    }
    gatesView.billing = r;
    gatesView.tokenCheck = r.token || {
      valid: false,
      reason: "no token set"
    };
    renderMoney();
    paintGateSheet();
  });
}

function paintAccount() {
  const b = gatesView.billing;
  const el = drawGateSheet("Beeminder account", gateField("User", `<input type="text" id="gd-user" autocomplete="off" value="${escHtml(b.user || "")}">`) + gateField("Token", `<input type="password" id="gd-token" autocomplete="new-password" placeholder="${b.has_token ? "set — blank leaves it" : "paste the auth token"}">`, "Write-only: it is never shown again."), `<button class="se-save" id="gd-save-cred">Save account</button>\n     ${b.has_token ? '<button class="se-del" id="gd-clear-token">Remove the token</button>' : ""}`);
  document.getElementById("gd-save-cred").addEventListener("click", async () => {
    const body = {
      beeminder_user: document.getElementById("gd-user").value.trim(),
      beeminder_auth_token: document.getElementById("gd-token").value.trim()
    };
    if (!body.beeminder_user && !body.beeminder_auth_token) {
      toast("Nothing typed — nothing changed");
      return;
    }
    const res = await apiSendData("/api/gates/billing", "PATCH", body);
    if (!res.ok) {
      toast(gateRefusal(res, "Account not saved"));
      return;
    }
    gatesView.tokenCheck = null;
    toast(body.beeminder_auth_token ? "Saved. The token is stored and will not be shown again." : "User saved");
    await gateWritten();
    closeGateSheet();
  });
  const clr = el.querySelector("#gd-clear-token");
  if (clr) clr.addEventListener("click", async () => {
    const res = await apiSendData("/api/config", "PATCH", {
      beeminder_auth_token: "__clear__"
    });
    if (!res.ok) {
      toast(gateRefusal(res, "Token not removed"));
      return;
    }
    gatesView.tokenCheck = null;
    toast("Token removed — nothing can be charged until a new one is saved");
    await gateWritten();
    closeGateSheet();
  });
}

const CARD_PERIODS = {
  day: "a day",
  month: "a month",
  year: "a year"
};

function priceDraft(b) {
  const d = c => (c / 100).toFixed(2);
  return gatesView.price || {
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
  const b = gatesView.billing, p = priceDraft(b);
  const price = (k, label, step) => gateHalf(label, gateCash(`min="0" step="${step}" data-price="${k}" value="${escHtml(p[k])}"`));
  const pct = b.cap_cents ? Math.min(100, Math.round(b.spent_cents / b.cap_cents * 100)) : 0;
  const el = drawGateSheet("What a miss costs", `\n    <div class="se-field"><span class="se-flabel">Kind</span>\n      <div class="seg gd-seg" role="group" aria-label="Kind of punishment">\n        <button data-kind="static" class="${p.mode === "static" ? "on" : ""}">Same amount</button>\n        <button data-kind="variable" class="${p.mode === "variable" ? "on" : ""}">Variable</button></div></div>\n    <div class="se-pair">${p.mode === "static" ? price("amount", "A miss", "0.25") + price("increment", "More each in a row", "0.25") : price("low", "Usually", "0.25") + price("high", "Sometimes", "1")}</div>\n    ${p.mode === "static" ? "" : gateField("Chance of the high one", `<input type="number" min="1" max="99" step="1" data-price="odds" value="${escHtml(p.odds)}"><span class="se-fsuffix">in 100</span>`)}\n    <span class="se-fhint" id="gd-price-says">${escHtml(priceSays(p))}</span>\n    <div class="se-pair">${price("cap", "Most in any 7 days", "1")}${price("fee", "Card’s own fee", "0.05")}</div>\n    <div class="se-field"><div class="gd-meter" title="${pct}% of the weekly cap"><span style="width:${pct}%"></span></div>\n      <span class="se-fhint">${money(b.spent_cents)} of ${money(b.cap_cents)} charged in the last 7 days. A charge that would go over is skipped\n        whole.${b.cap_pending ? ` The cap drops to ${money(b.cap_pending.cents)} on ${escHtml(gateStamp(b.cap_pending.apply_at))}.` : ""}\n        Raising the cap asks you to confirm. Lowering it takes 24 hours.</span></div>\n    <span class="se-fhint">Every gate costs the same. The card’s fee is part of the amount, not added to it. A day’s price is set when its\n      window opens.</span>`, `${gatesView.capAsk || b.price_error ? `<div class="se-error">${escHtml(gatesView.capAsk || b.price_error)}</div>` : ""}\n    <button class="se-save" id="gd-save-prices">${gatesView.capAsk ? "Yes, raise the cap" : "Save"}</button>`);
  el.querySelectorAll("[data-kind]").forEach(btn => btn.addEventListener("click", () => {
    gatesView.price = Object.assign(priceDraft(b), {
      mode: btn.dataset.kind
    });
    gatesView.capAsk = null;
    paintPrice();
  }));
  el.querySelectorAll("[data-price]").forEach(input => input.addEventListener("input", () => {
    gatesView.price = Object.assign(priceDraft(b), {
      [input.dataset.price]: input.value
    });
    document.getElementById("gd-price-says").textContent = priceSays(gatesView.price);
    if (gatesView.capAsk) {
      gatesView.capAsk = null;
      el.querySelector(".se-error").remove();
      document.getElementById("gd-save-prices").textContent = "Save";
    }
  }));
  document.getElementById("gd-save-prices").addEventListener("click", async () => {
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
    }, gatesView.capAsk ? {
      confirm: true
    } : {});
    const res = await apiSendData("/api/gates/billing", "PATCH", body);
    if (!res.ok && res.data.confirm) {
      gatesView.price = p;
      gatesView.capAsk = res.data.confirm;
      paintPrice();
      return;
    }
    if (!res.ok) {
      toast(gateRefusal(res, "Not saved"));
      return;
    }
    toast(res.data.cap_change === "pending" ? "Saved. The lower cap takes 24 hours." : "Saved");
    await gateWritten();
    closeGateSheet();
  });
}

function paintCard() {
  const b = gatesView.billing, c = b.card || {
    last4: "",
    limit_cents: 0,
    period: "month"
  };
  drawGateSheet("Card", `<span class="se-fhint">Use a virtual card that only Beeminder has, such as one from Privacy.com, and set a spending limit on the card\n      itself. That limit holds even if this app is wrong. The app cannot see the card, so say here what you set.</span>\n    ${gateField("Last four digits", `<input type="text" id="gd-card-last4" inputmode="numeric" maxlength="4" autocomplete="off" value="${escHtml(c.last4)}">`)}\n    <div class="se-pair">${gateHalf("Its limit", gateCash(`min="1" step="1" id="gd-card-limit" value="${c.limit_cents ? c.limit_cents / 100 : ""}"`))}\n      ${gateHalf("Every", `<select id="gd-card-period">${[ "day", "month", "year" ].map(k => `<option value="${k}"${c.period === k ? " selected" : ""}>${k}</option>`).join("")}</select>`)}</div>\n    <label class="gd-check"><input type="checkbox" id="gd-card-ok"> This limit is set on the card, and it is the card Beeminder charges</label>`, `<button class="se-save" id="gd-save-card">${b.card ? "Change the card" : "Confirm the card"}</button>`);
  document.getElementById("gd-save-card").addEventListener("click", async () => {
    const res = await apiSendData("/api/gates/billing", "PATCH", {
      card: {
        last4: document.getElementById("gd-card-last4").value.trim(),
        limit_cents: Math.round(parseFloat(document.getElementById("gd-card-limit").value || "0") * 100),
        period: document.getElementById("gd-card-period").value,
        confirmed: document.getElementById("gd-card-ok").checked
      }
    });
    if (!res.ok) {
      toast(gateRefusal(res, "Card not saved"));
      return;
    }
    toast("Card saved");
    await gateWritten();
    closeGateSheet();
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
  return `<dl class="gd-dl">\n      ${line("Day", escHtml(dayLabel(c.date)))}\n      ${line("Why", escHtml(c.why))}\n      ${line("The rule", escHtml(e.rule || ""))}\n      ${line("Judged on", escHtml(e.window || ""))}\n      ${line("Recorded", (e.seen || []).map(escHtml).join("<br>") || "Nothing")}\n      ${line("Photos", shots(e.photos))}\n      ${line("Price", escHtml(c.how.startsWith(money(c.amount_cents) + " each") ? c.how : `${money(c.amount_cents)} (${c.how})`))}\n      ${line("Strict", c.strict ? "Yes: a second judge decides a dispute" : "")}\n      ${line("You said", c.dispute ? escHtml(c.dispute) + shots(c.dispute_photos) : "")}\n      ${line("Second judge", c.review ? `${by}. ${escHtml(c.review_reason || "")}` : "")}\n      ${line("Sent", c.sent_at ? `${money(c.billed_cents)} to Beeminder, ${escHtml(gateStamp(c.sent_at))}` : "")}\n      ${line("Beeminder’s number", c.charge_id ? `<span class="gd-mono">${escHtml(c.charge_id)}</span>` : "")}\n    </dl>\n    ${c.can_dispute ? disputeHtml(c, gatesView.disputes[c.id] || {
    photos: [],
    note: ""
  }) : ""}`;
}

function renderCharges() {
  const el = document.getElementById("gd-charges");
  const C = gatesView.charges, L = gatesView.ledger;
  if (!C) {
    el.innerHTML = gateHead("Misses") + gatesFailed("The misses did not load.");
    wireGateRows(el);
    return;
  }
  const d = C.disputes;
  el.innerHTML = gateHead("Misses") + `<div class="be-list">${C.charges.map(c => gateRow("charge", c.label, {
    id: c.id,
    meta: c.date,
    sub: chargeWords(c),
    subClass: c.state === "held" && c.staked || c.state === "unknown" ? "be-row-warn" : ""
  })).join("") || emptyHtml("None in the last 60 days.")}\n      ${gateRow("ledger", "Judged days", {
    meta: !L ? "did not load" : L.rows.length ? `${plural(L.rows.length, "result")} since ${L.from}` : "none yet"
  })}</div>` + (d.missed ? `<div class="be-note">In the last ${d.days} days: ${d.missed} missed, ${d.disputed} disputed, ${d.dropped} of those dropped.</div>` : "");
  wireGateRows(el);
}

function paintCharge() {
  const c = ((gatesView.charges || {}).charges || []).find(x => x.id === gatesView.sheet.id);
  if (!c) {
    closeGateSheet();
    return;
  }
  const el = drawGateSheet(c.label, `<div class="gd-strong-line">${escHtml(chargeWords(c))}</div>${receiptHtml(c)}`);
  const box = el.querySelector(".dispute");
  if (box) wireDispute(box, c, gatesView.disputes[c.id] = gatesView.disputes[c.id] || {
    photos: [],
    note: ""
  }, async () => {
    delete gatesView.disputes[c.id];
    await gateWritten();
  });
}

function openLesson(L) {
  showGateSheet("lesson");
  const sheet = drawGateSheet("What a missed gate costs", `\n    ${L.read.map(r => `<h3>${escHtml(r.title)}</h3><p>${escHtml(r.text)}</p>`).join("")}\n    <h3>A week, at your prices</h3>\n    <table class="gd-lweek"><tr><th>Day</th><th>At stake</th><th>Gate</th><th>Billed</th></tr>\n      ${L.example.map(d => `<tr><td>${escHtml(d.day)}</td><td>${escHtml(d.at_stake)}</td>\n        <td>${escHtml(d.outcome)}</td><td>${escHtml(d.costs)}</td></tr>`).join("")}</table>\n    <h3>Three questions</h3>\n    ${L.questions.map((q, i) => `<fieldset class="gd-lq" data-q="${i}"><legend>${escHtml(q.q)}</legend>\n      ${q.options.map((o, j) => `<label><input type="radio" name="gd-lq${i}" value="${j}"> ${escHtml(o)}</label>`).join("")}\n      <div class="gd-lwhy" aria-live="polite"></div></fieldset>`).join("")}`, `<button class="se-save" id="gd-lgo">Check answers</button>\n    <button class="se-cancel" id="gd-lno">Leave charging off</button>`);
  document.getElementById("gd-lno").addEventListener("click", closeGateSheet);
  document.getElementById("gd-lgo").addEventListener("click", async () => {
    const answers = L.questions.map((q, i) => {
      const on = sheet.querySelector(`[name="gd-lq${i}"]:checked`);
      return on ? Number(on.value) : null;
    });
    const res = await apiSendData("/api/gates/lesson", "POST", {
      answers: answers
    });
    if (!res.ok) {
      toast(gateRefusal(res, "Could not check the answers"));
      return;
    }
    res.data.marks.forEach((m, i) => {
      const el = sheet.querySelector(`[data-q="${i}"] .gd-lwhy`);
      el.textContent = `${m.ok ? "Right." : answers[i] == null ? "Not answered." : "Not quite."} ${m.why}`;
      el.classList.toggle("gd-lbad", !m.ok);
    });
    if (!res.data.passed) return;
    document.getElementById("gd-lno").textContent = "Close";
    const go = document.getElementById("gd-lgo");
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
  drawGateSheet("At stake", streakLine(gatesView.billing) + stakeList(gatesView.billing));
}

function commitmentWords(c, live) {
  if (!c) return "nothing — this day was not committed, so it cannot cost anything";
  const amount = c.staked_cents ? /chance/.test(c.price || "") ? c.price : money(c.staked_cents) : null;
  if (c.sealed) return amount ? `${amount} at stake — sealed ${escHtml(gateStamp(c.sealed_at))}` : "judged for the record — nothing at stake (not armed when it opened)";
  return amount ? `${amount} if nothing changes before it opens` : live ? "not at stake yet" : "record only — not armed";
}

async function setCharging(mode) {
  const b = gatesView.billing || {};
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
      openGateSheet(lacks[0]);
      document.querySelector(lacks[1]).focus({
        preventScroll: true
      });
      toast(lacks[2]);
      return;
    }
    if (Date.now() >= gatesView.armConfirmUntil) {
      gatesView.armConfirmUntil = Date.now() + ARM_CONFIRM_MS;
      renderMoney();
      setTimeout(() => {
        if (Date.now() >= gatesView.armConfirmUntil) renderMoney();
      }, ARM_CONFIRM_MS + 50);
      return;
    }
  }
  gatesView.armConfirmUntil = 0;
  const body = {
    armed: mode !== "off"
  };
  const res = await apiSendData("/api/gates/billing", "PATCH", body);
  if (!res.ok) {
    toast(gateRefusal(res, "Charging not changed"));
  } else toast(mode === "off" ? "Disarmed. No money can move." : "LIVE — gates committed from now on bill real money when missed");
  await gateWritten();
}

function renderLedger() {
  const L = gatesView.ledger;
  if (!L) {
    drawGateSheet("Judged days", emptyHtml("The record did not load. Close this and try again.", "gd-bad-text"));
    return;
  }
  const rows = L.rows.filter(r => !gatesView.ledgerGate || String(r.node_id) === gatesView.ledgerGate);
  const sum = st => rows.filter(r => st.includes(r.charge_status)).reduce((t, r) => t + (r.amount_cents || 0), 0);
  const gates = [ ...new Map(L.rows.map(r => [ r.node_id, r.label ])).entries() ];
  drawGateSheet("Judged days", (gates.length > 1 ? gateField("Gate", `<select id="gd-lgate"><option value="">every gate</option>${gates.map(([id, label]) => `<option value="${id}"${String(id) === gatesView.ledgerGate ? " selected" : ""}>${escHtml(label)}</option>`).join("")}</select>`) : "") + `<div class="se-fhint">Every day the judge has frozen from ${escHtml(L.from)} to ${escHtml(L.to)} — met, missed and\n      called off. A frozen row is never re-scored under later settings. The receipts are under Misses. Charged: ${money(sum([ "succeeded" ]))}${sum([ "unknown" ]) ? ` · unknown (may have charged): ${money(sum([ "unknown" ]))}` : ""} · would have charged if live:\n      ${money(sum([ "would_fire", "dryrun" ]))}.</div>` + (rows.length ? `<div class="gd-ledger">${rows.map(r => `<div class="gd-lrow gd-lo-${escHtml(r.outcome)}">\n        <span class="gd-ldate">${escHtml(r.date)}</span>\n        <span class="gd-lgate">${escHtml(r.label)}</span>\n        <span class="gd-lout">${escHtml(OUTCOME_WORD[r.outcome] || r.outcome)}${r.failure_reason ? " · " + escHtml(gateReason(r.failure_reason)) : ""}</span>\n        <span class="gd-lcharge">${r.outcome === "met" || r.outcome === "off" ? "" : escHtml(gateStatus(r.charge_status))}${r.amount_cents ? " · " + money(r.amount_cents) : ""}${r.charge_id ? ` · <span class="gd-mono">#${escHtml(r.charge_id)}</span>` : ""}</span>\n        ${r.window_start ? `<span class="gd-lwin">judged against ${escHtml(r.window_start)}–${escHtml(r.window_end)}${r.offset_days ? " +1d" : ""}</span>` : ""}\n      </div>`).join("")}</div>` : emptyHtml("Nothing judged in this range.")));
  const sel = document.getElementById("gd-lgate");
  if (sel) sel.addEventListener("change", () => {
    gatesView.ledgerGate = sel.value;
    renderLedger();
  });
}

function rulesHtml() {
  const b = gatesView.billing || {};
  return `<ol class="gd-rules">\n    <li><b>Where a day's window comes from.</b> This day's change (a drag on the day) beats the schedule, which beats\n      the weekly window, which beats the gate's default. The day view says which one set each window.</li>\n    <li><b>Easing waits 24h; tightening is immediate.</b> Anything that makes a gate easier — a later deadline or an earlier opening, a\n      wider radius, pausing, deleting, all-day, link instead of tag — lands 24h later and can be\n      called off until then. A tightening applies at once and cancels the pending easing on that field.</li>\n    <li><b>Near the deadline, only tighter.</b> Within 24h of a gate's close its day can only be tightened —\n      an earlier deadline or a later opening — and cannot be moved later, widened or called off. Putting a\n      called-off day back is always allowed.</li>\n    <li><b>A judged day is frozen.</b> After a day settles the judge writes one row for it — met, missed, or did\n      not run — stamped with the window it was judged against. Later settings never rewrite it. Only yesterday\n      and today can move money; an older day found unjudged costs nothing.</li>\n    <li><b>Only a clear miss costs money.</b> A photo nobody could judge, or a window the server was down for, is not a\n      miss. Neither counts as a gate met.</li>\n    <li><b>Every miss waits 12 hours.</b> You are told, and can dispute it with a sentence and photos. For a normal gate your\n      word is final. For a strict one a second, stronger AI judge decides, and has to say why it was clearly missed; if it is not\n      sure, or does not answer within 12 hours, nothing is charged. It can still be wrong.</li>\n    <li><b>One price for every gate.</b> Now: ${escHtml(b.price || "")}. It is fixed when a day's window opens. A variable price is\n      drawn once, when the miss is recorded, and the receipt shows the draw.</li>\n    <li><b>Live reaches forward only.</b> It asks twice, and a day is at stake only if charging was live before its window\n      opened. Off is immediate, unless a strict gate is open or its miss is waiting.</li>\n    <li><b>One miss, one charge.</b> A charge is marked as being sent before it is sent. If Beeminder's answer is lost it is logged as\n      possibly charged, counts against the cap, and is never tried again.</li>\n    <li><b>Three limits.</b> The cap here, ${money(b.cap_cents)} in any 7 days, skips a charge that would go over it. The limit on your card\n      holds even if this app is wrong. Off stops everything that is still waiting, except while a strict gate is open or waiting.</li>\n    <li><b>What each proof is worth.</b> A tag tap is cryptographic. A link scan and its geofence are an honour\n      system — the phone reports its own location. Hours are self-reported.</li>\n    <li><b>Who can change this page.</b> ${state.settings.own_copy ? `Any device signed in with your password, and ${state.settings.self_hosted ? "anyone who can sign in to your server" : "the person who runs the server"}.` : "It has no login: any device on your tailnet can open it and change anything here, including arming. The tailnet is the whole boundary."} The only public part is the scan\n      server, which serves the scan and tap routes and can read nothing but a gate's name.</li>\n    <li><b>Secrets.</b> The Beeminder token and every tag's keys live in config.json on the server, never in the\n      database or its backups. This page can set or clear them and can never read them back.</li>\n  </ol>`;
}

function renderGatesBoundary() {
  const nodes = state.accountabilityNodes;
  const row = (key, name) => `<div class="be-set-row">\n      <span class="be-set-name">${name}</span>\n      <select data-key="${key}" class="be-set-ctl"><option value="">— none —</option>${nodes.map(n => `<option value="${n.id}"${String(n.id) === String(state.settings[key]) ? " selected" : ""}>${escHtml(n.label)}${n.active ? "" : " (paused)"}</option>`).join("")}</select>\n    </div>`;
  const panel = document.getElementById("be-qr-section");
  panel.innerHTML = `${gateHead("Calendar")}\n    <div class="be-list">${row("qr_wake_node_id", "Wake time gate")}${row("qr_sleep_node_id", "Bedtime gate")}</div>\n    <div class="be-note">On the days it runs, the gate sets that time. On other days the time is yours to move on the calendar.</div>`;
  panel.querySelectorAll("select").forEach(sel => sel.addEventListener("change", async () => {
    state.settings = await apiSend("/api/settings", "PATCH", {
      [sel.dataset.key]: sel.value || null
    }).then(r => r.json());
    renderTimeline();
    if (calWeek.on) refreshCalWeek();
  }));
}

function renderLocations() {
  document.getElementById("be-loc-section").innerHTML = `\n    <div class="be-list" id="be-location-list">\n      ${state.locations.map(l => beRow({
    id: l.id,
    name: l.name,
    dim: l.active === 0,
    meta: `${l.lat}, ${l.lng} · ${l.radius_m}m`,
    badge: l.active === 0 ? "paused" : ""
  })).join("")}${beAddRow("Add location")}\n    </div>`;
  wireBeList(document.getElementById("be-location-list"), "location", state.locations);
}
