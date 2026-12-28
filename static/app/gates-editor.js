const GATE_PROOF = {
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

const gateProof = n => GATE_PROOF[n && n.proof_mode || "link"] || GATE_PROOF.link;

const unpinned = n => (n.proof_mode || "link") === "link" && n.geofence_lat == null;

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
    const loc = state.locations.find(l => String(l.lat) === String(lat));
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

const GATE_REASONS = {
  absent: "no scan",
  no_scan: "no scan",
  geofence: "scanned somewhere else",
  geofence_fail: "scanned somewhere else",
  routine_incomplete: "routine not done",
  routine_late: "routine done late",
  hours_short: "short of the hours"
};

const gateReason = r => GATE_REASONS[r] || (r || "failed").replace(/_/g, " ");

function renderGates() {
  const el = document.getElementById("gd-gates");
  el.innerHTML = '<div class="be-list">' + state.accountabilityNodes.map(n => {
    const pend = pendingGroups(n.pending_changes || []).length;
    const paused = !n.active || (n.pending_changes || []).some(p => p.field === "active" && falsyFlag(p.new_value));
    return gateRow("gate", n.label, {
      id: n.id,
      dim: paused,
      meta: n.schedule_label || "no schedule",
      sub: [ gateProof(n).name, unpinned(n) ? "no place pinned" : "", n.all_day ? "any time that day" : "", n.strict ? "strict" : "" ].filter(Boolean).join(" · "),
      badge: !n.active ? "paused" : pend ? `${pend} scheduled` : ""
    });
  }).join("") + `${beAddRow("Add gate", 'id="gd-new"')}</div>`;
  document.getElementById("gd-new").addEventListener("click", () => openGateEditor(null));
  wireGateRows(el);
}

function openGateEditor(id) {
  const n = id == null ? null : state.accountabilityNodes.find(x => x.id === id);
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
  gatesView.edit = {
    id: n ? n.id : null,
    v: v,
    confirmDelete: false,
    error: ""
  };
  if (n) loadTaps(n.id);
  showGateSheet("gate", n ? n.id : null);
}

async function loadTaps(id) {
  const rows = await apiGet(`/api/accountability/nodes/${id}/taps`, gatesView.taps[id] || null);
  gatesView.taps[id] = rows || [];
  if (gatesView.edit && gatesView.edit.id === id) renderGateForm();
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

function gatePlaceSelect(v, keepLabel) {
  return `<select data-k="location"><option value="">${escHtml(keepLabel)}</option>${state.locations.filter(l => l.active || String(l.id) === v.location).map(l => `<option value="${l.id}"${String(l.id) === v.location ? " selected" : ""}>${escHtml(l.name)} (${l.radius_m} m)</option>`).join("")}</select>`;
}

function renderGateForm() {
  const el = document.getElementById("gd-sheet");
  const E = gatesView.edit;
  if (!E) return;
  const v = E.v;
  const n = E.id != null ? state.accountabilityNodes.find(x => x.id === E.id) : null;
  if (E.id != null && !n) {
    closeGateSheet();
    return;
  }
  if (typingInGate() && !E.forceRender) return;
  E.forceRender = false;
  let body;
  if (!n) {
    body = `<label class="se-field"><span class="se-flabel">Name</span>\n        <input type="text" data-k="label" value="${escHtml(v.label)}" placeholder="e.g. Gym"></label>\n      <div class="se-field"><div class="se-flabel">When it runs</div>${schedFields(v)}</div>\n      <div class="se-pair">\n        <label class="se-field se-half"><span class="se-flabel">Place</span>${gatePlaceSelect(v, "— no place —")}</label>\n        <label class="se-field se-half"><span class="se-flabel">Radius</span><input type="number" min="10" data-k="radius" value="${escHtml(v.radius)}" placeholder="the place's"></label>\n      </div>\n      <div class="se-fhint">A new gate starts as a link gate: it prints as a QR code, and a scan inside\n        the window (and the place, if you pin one) clears it. Make it tag-only once its tag is set up —\n        that is the only proof that cannot be faked.</div>`;
  } else {
    const p = GATE_PROOF[v.proof] || GATE_PROOF.link;
    const scanKind = v.proof === "link" || v.proof === "tag";
    const pend = pendingGroups(n.pending_changes || []);
    const scanUrl = `${state.settings.gate_scan_url || ""}/scan/${n.token}`;
    const taps = gatesView.taps[n.id];
    body = `\n      <label class="se-field"><span class="se-flabel">Name</span>\n        <input type="text" data-k="label" value="${escHtml(v.label)}"></label>\n\n      <div class="se-field"><div class="se-flabel">Passes when</div>\n        <div class="gd-strong-line">${escHtml(passesWhen(v, n))}.</div></div>\n\n      <label class="se-field"><span class="se-flabel">Proof</span>\n        <select data-k="proof" data-rerender="1">\n          ${Object.entries(GATE_PROOF).filter(([k, pp]) => !pp.retired || v.proof0 === k).map(([k, pp]) => `<option value="${k}"${v.proof === k ? " selected" : ""}${pp.retired ? " disabled" : ""}>${escHtml(pp.name)} — ${escHtml(pp.strength)}</option>`).join("")}\n        </select></label>\n      <div class="gd-threat ${p.cls}"><b>${escHtml(p.strength)}.</b> ${escHtml(p.threat)}</div>\n      <div class="se-fhint">${v.proof === "tag" ? "Going back to the link is an easing, so it waits 24h." : "Switching to tag-only applies at once, and is refused until a tag with its keys is live."}</div>\n\n      ${v.proof === "routine" ? "" : `<label class="se-field"><span class="se-flabel">Judged on</span>\n        <select data-k="allDay" data-rerender="1">\n          <option value="0"${v.allDay === "0" ? " selected" : ""}>Inside the window</option>\n          <option value="1"${v.allDay === "1" ? " selected" : ""}>Any time that day</option>\n        </select></label>\n        <div class="se-fhint">${v.allDay === "1" ? "The times only place it on the day. Putting the window back in charge applies at once." : "The window IS the deadline. Making it all-day is the largest easing there is, so it waits 24h."}</div>`}\n\n      <div class="se-field"><div class="se-flabel">When it runs</div>\n        ${n.schedule_rows ? n.schedule_rows.map(r => `<div>${escHtml(WEEKDAYS.filter(w => r.days.includes(w.nday)).map(w => w.name).join(", "))} · ${escHtml(r.from)}–${escHtml(r.to)}</div>`).join("") : `<div>${escHtml(n.schedule_label || "no schedule")}</div>`}\n        ${v.sched ? schedFields(v) + '<div class="se-fhint">Saving writes a NEW schedule and points the gate at it; the old one is left untouched for everything else using it. More days, an earlier deadline or a later opening apply at once; anything easier — fewer days, a later deadline, an earlier opening — waits 24h.</div>' : `<button type="button" class="be-btn-secondary" id="gd-sched">${n.schedule_rows ? "Change days and times" : "Replace with a weekly schedule"}</button>`}\n      </div>\n\n      ${v.proof === "link" ? `<div class="se-pair">\n        <label class="se-field se-half"><span class="se-flabel">Place</span>${gatePlaceSelect(v, n.geofence_lat != null ? "— keep the current place —" : "— none —")}</label>\n        <label class="se-field se-half"><span class="se-flabel">Radius</span><input type="number" min="10" data-k="radius" value="${escHtml(v.radius)}"></label>\n      </div>\n      <div class="se-fhint">${n.geofence_lat != null ? `Pinned at ${Number(n.geofence_lat).toFixed(5)}, ${Number(n.geofence_lng).toFixed(5)}. ` : "No place pinned: a scan from anywhere counts. "}Widening the radius or moving the place waits 24h.</div>` : ""}\n\n      ${scanKind ? `<div class="se-field"><div class="se-flabel">Scan link</div>\n        <div class="gd-mono gd-wrap">${escHtml(scanUrl)}</div>\n        <button type="button" class="be-btn-secondary" data-copy="${escHtml(scanUrl)}" data-what="Scan link">Copy</button>\n        <div class="se-fhint">The QR code to print. ${v.proof === "tag" ? "On a tag-only gate a link scan is logged and does NOT clear it." : "Anyone with this link can clear the gate — keep it out of photos and chats."}</div></div>\n        ${gateTagsHtml(n)}\n        <div class="se-field"><div class="se-flabel">Last taps <button type="button" class="be-btn-secondary" id="gd-taps">Refresh</button></div>\n          ${taps == null ? emptyHtml("reading…") : taps.length ? `<ul class="gd-list gd-mono">${taps.map(t => `<li class="${t.ok && !t.reason ? "gd-good-text" : "gd-bad-text"}">${t.ok && !t.reason ? "✓" : "✗"} ${escHtml(t.at || "??")} · ${escHtml(t.orphan ? "unidentified tag" : t.tag_label || "tag")} · ${t.ok ? "read " + escHtml(t.counter) + (t.reason ? " · " + escHtml(t.reason) : "") : escHtml(t.reason || "refused")}</li>`).join("")}</ul>` : emptyHtml("None yet. Every tap of /t is written down, refused ones with the reason.")}\n        </div>\n` : ""}\n\n      <label class="se-field"><span class="se-flabel">If you dispute a miss</span>\n        <select data-k="strict"><option value="0"${v.strict === "0" ? " selected" : ""}>Your word is final</option>\n          <option value="1"${v.strict === "1" ? " selected" : ""}>Strict: a second AI judge decides</option></select></label>\n      <div class="se-fhint">Strict applies at once and leaving it waits 24h. While a strict gate is open or its miss is waiting,\n        charging cannot be switched off. If the second judge is not sure, nothing is charged.</div>\n\n      <label class="se-field"><span class="se-flabel">State</span>\n        <select data-k="active"><option value="1"${v.active ? " selected" : ""}>Active</option><option value="0"${!v.active ? " selected" : ""}>Paused</option></select></label>\n      <div class="se-fhint">Pausing is an easing: it takes effect in 24h, and setting it back to Active before then calls it off.</div>\n\n      <div class="se-field"><span class="se-flabel">One day only</span>\n        <span class="se-frow"><input type="date" id="gd-day" value="${wallDay()}">\n          <button type="button" class="se-inline-act" id="gd-day-open">Open</button></span>\n        <span class="se-fhint">What happened that day, and moving it, calling it off or hiding it. The calendar opens the same.</span></div>\n\n      <label class="se-field"><span class="se-flabel">Takes effect</span>\n        <input type="date" data-k="effective" value="${escHtml(v.effective)}"></label>\n      <div class="se-fhint">Blank: now, with easings waiting their 24h. A date moves the whole save to that day; an easing dated sooner than 24h still waits. Nothing reaches back into a day already judged.</div>\n\n      ${pend.length ? `<div class="se-field"><div class="se-flabel">Scheduled</div>${pend.map((pg, i) => `<div class="gd-pend-row"><span>${pg.label ? escHtml(pg.label) + " → " : ""}${escHtml(pg.text)} from ${escHtml(pg.effective_date)}</span>\n          <button type="button" class="be-btn-secondary" data-calloff="${i}">Call off</button></div>`).join("")}\n        <div class="se-fhint">Anything that makes a gate easier waits 24h, so it cannot be loosened in the moment you want to dodge it.</div></div>` : ""}`;
  }
  drawGateSheet(n ? n.label : "New gate", body, `${E.error ? `<div class="se-error">${escHtml(E.error)}</div>` : ""}\n      <button class="se-save" id="gd-save">${n ? "Save gate" : "Create gate"}</button>\n      ${n ? `<button class="se-del" id="gd-delete">${E.confirmDelete ? "Tap again to delete" + (n.active ? " (in 24h)" : "") : "Delete gate"}</button>` : ""}`);
  wireGateForm(n);
}

const ALL_DIGITS = "0123456";

const tagDigits = a => a.days_of_week == null ? ALL_DIGITS : String(a.days_of_week);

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
  return !a.keys_set ? "no keys yet" : a.pending_live_at ? `starts counting ${gateStamp(a.pending_live_at)}` : !a.active ? "paused" : !a.last_tap_at ? "live, never tapped" : `last tap ${gateStamp(a.last_tap_at)}`;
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
    const offer = gatesView.tags.filter(t => !full.includes(t.id));
    const missing = [ ...g.digits ].filter(d => bare.includes(d));
    return `<div class="gd-sched-row">\n      <div class="gd-row-line"><span class="gd-row-name">${escHtml(g.label)}</span><span class="gd-mono">${escHtml(g.time)}</span></div>\n      ${here.map(a => {
      const part = [ ...g.digits ].filter(d => tagDigits(a).includes(d));
      return `<div class="gd-tag">\n          <div class="gd-row-line"><span class="gd-row-name">${escHtml(a.label)}</span>${part.length < g.digits.length ? `<span class="se-fhint">only ${escHtml(tagDaysPhrase(part.join("")))}</span>` : ""}</div>\n          <div class="se-fhint">${escHtml(tagStateWords(a))}${(a.also_on || []).length ? ` · also clears ${escHtml(a.also_on.join(", "))}` : ""}${a.pending_days_at ? ` · ${escHtml(tagDaysPhrase(a.pending_days))} from ${escHtml(gateStamp(a.pending_days_at))}` : ""}</div>\n          <div class="gd-actions">\n            <button type="button" class="be-btn-secondary" data-tagactive="${a.id}" data-to="${a.active ? 0 : 1}">${a.active ? "Pause" : "Resume"}</button>\n            <button type="button" class="be-btn-secondary gd-danger" data-tagoff="${a.id}" data-group="${gi}">Take off these days</button>\n          </div></div>`;
    }).join("")}\n      ${missing.length ? `<div class="se-fhint gd-bad-text">No live tag with keys clears it on ${escHtml(tagDaysPhrase(missing.join("")))}.</div>` : ""}\n      ${offer.length ? `<select data-tagassign="${gi}"><option value="">+ Tag for these days…</option>${offer.map(t => `<option value="${t.id}">${escHtml(t.label)}${t.keys_set ? "" : " (no keys yet)"}</option>`).join("")}</select>` : gatesView.tags.length ? "" : '<div class="se-fhint">No tags yet — set one up under Tags in Settings → Gates.</div>'}\n    </div>`;
  }).join("");
  const stray = assigned.filter(a => !onSomeRow.has(a.id));
  return `<div class="se-field"><div class="se-flabel">Tags, by schedule</div>\n    ${rowsHtml}\n    ${stray.map(a => `<div class="gd-tag">\n        <div class="gd-row-line"><span class="gd-row-name">${escHtml(a.label)}</span>\n          <span class="se-fhint">${escHtml(tagDaysPhrase(a.days_of_week))}, which the gate does not run on</span></div>\n        <div class="gd-actions"><button type="button" class="be-btn-secondary gd-danger" data-tagdel="${a.id}">Take off this gate</button></div>\n      </div>`).join("")}\n    <div class="se-fhint">A tap counts only on the days its tag is under — on the gate's day, so a 00:30 tap on a 23:00\n      window counts for the night it belongs to. On a tag-only gate a tag added to a row starts counting in 24h\n      (it is another way to clear the gate); taking one off lands at once, unless a day would be left with no\n      tag. Tags themselves — names, UIDs, keys — are set up under Tags.</div>\n  </div>`;
}

function renderTags() {
  const el = document.getElementById("gd-tags");
  const tapUrl = (state.accountabilityNodes[0] || {}).tap_url || "";
  el.innerHTML = gateHead("NFC tags") + '<div class="be-list">' + gatesView.tags.map(t => gateRow("tag", t.label, {
    id: t.id,
    meta: t.uid,
    sub: t.gates.length ? "On " + t.gates.map(a => `${a.node_label} (${tagDaysPhrase(a.days_of_week)})` + (a.active ? "" : ", paused")).join("; ") : "On no gate yet",
    badge: t.keys_set ? "" : "no keys"
  })).join("") + beAddRow("Add tag", 'id="gd-tagadd"') + `<div class="be-set-row"><span class="be-row-text"><span class="be-row-name">Tap URL</span>\n        <span class="be-row-meta gd-wrap">${escHtml(tapUrl || "set a Scan URL in Connections first")}</span></span>\n        ${tapUrl ? `<button class="be-btn-secondary" data-copy="${escHtml(tapUrl)}" data-what="Tap URL">Copy</button>` : ""}</div>` + gateRow("steps", "How to program a tag", {}) + "</div>";
  document.getElementById("gd-tagadd").addEventListener("click", () => openGateSheet("tag"));
  wireGateRows(el);
}

function tagDraft(id) {
  const t = id == null ? null : gatesView.tags.find(x => x.id === id);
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
  const F = gatesView.tagForm;
  const t = F.id == null ? null : gatesView.tags.find(x => x.id === F.id);
  if (F.id != null && !t) {
    closeGateSheet();
    return;
  }
  const key = (k, label) => F.reveal ? `<div class="se-field"><span class="se-flabel">${label}</span><div class="se-frow"><span class="se-static gd-mono">${escHtml(F[k])}</span>\n        <button type="button" class="se-inline-act" data-copy="${escHtml(F[k])}" data-what="${label}">Copy</button></div></div>` : gateField(label, `<input type="password" data-tf="${k}" autocomplete="off" value="${escHtml(F[k])}" placeholder="${t && t.keys_set ? "set — type to replace" : "32 hex chars"}" class="gd-mono">`);
  const el = drawGateSheet(t ? t.label : "New tag", gateField("Name", `<input type="text" data-tf="label" value="${escHtml(F.label)}" placeholder="e.g. Gym door">`) + (t ? `<div class="se-field"><span class="se-flabel">UID</span><span class="se-static gd-mono">${escHtml(t.uid)}</span>\n        <span class="se-fhint">${t.last_tap_at ? `Last tap ${escHtml(gateStamp(t.last_tap_at))}, read ${escHtml(t.last_counter)}.` : "Never tapped."}\n          ${t.gates.length ? "" : "On no gate yet: add it to a gate's schedule in that gate's form."}</span></div>` : gateField("UID", `<input type="text" data-tf="uid" value="${escHtml(F.uid)}" placeholder="7 bytes, 14 hex chars" class="gd-mono">`)) + key("meta", "Meta key") + key("mac", "File key") + `<button type="button" class="be-btn-secondary" id="gd-genkeys">${F.reveal ? "Regenerate" : "Generate both keys"}</button>\n      <span class="se-fhint">${F.reveal ? "Copy BOTH into your tag writer before saving — once stored they are never shown again. " + "The way back is a new pair and a rewritten tag, not a lookup." : "Generated keys come from this device's cryptographic random source and are stored in config.json on the server — never the " + "database, which is backed up. One pair serves every gate the tag is on."}</span>`, `<button class="se-save" id="gd-tfsave">${t ? "Save tag" : "Add tag"}</button>\n    ${t ? `<button class="se-del" id="gd-tfdel">${F.confirmDelete ? "Tap again — off every gate" : "Delete tag"}</button>` : ""}`);
  el.querySelectorAll("[data-tf]").forEach(inp => inp.addEventListener("input", () => {
    F[inp.dataset.tf] = inp.value;
  }));
  document.getElementById("gd-genkeys").addEventListener("click", () => {
    if (!(window.crypto && crypto.getRandomValues)) {
      toast("This browser has no cryptographic random source — paste keys from your tag writer instead.");
      return;
    }
    F.meta = randomKey();
    F.mac = randomKey();
    F.reveal = true;
    paintTag();
  });
  document.getElementById("gd-tfsave").addEventListener("click", saveTagForm);
  const del = document.getElementById("gd-tfdel");
  if (del) del.addEventListener("click", async () => {
    if (!F.confirmDelete) {
      F.confirmDelete = true;
      paintTag();
      return;
    }
    const res = await apiSendData(`/api/nfc-tags/${F.id}`, "DELETE");
    if (!res.ok) {
      toast(gateRefusal(res, "Delete refused"));
      return;
    }
    await gateWritten();
    closeGateSheet();
  });
}

async function saveTagForm() {
  const F = gatesView.tagForm;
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
      toast(gateRefusal(res, "Could not add it"));
      return;
    }
    F.id = res.data.id;
  } else if (label !== (gatesView.tags.find(t => t.id === F.id) || {}).label) {
    const res = await apiSendData(`/api/nfc-tags/${F.id}`, "PATCH", {
      label: label
    });
    if (!res.ok) {
      toast(gateRefusal(res, "Not renamed"));
      return;
    }
  }
  if (keys) {
    const res = await apiSendData(`/api/nfc-tags/${F.id}/keys`, "PUT", {
      meta: F.meta,
      mac: F.mac
    });
    if (!res.ok) {
      toast(gateRefusal(res, "Those keys were refused"));
      await gateWritten();
      return;
    }
  }
  toast("Tag saved");
  await gateWritten();
  closeGateSheet();
}

function randomKey() {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return Array.from(b, x => x.toString(16).padStart(2, "0")).join("").toUpperCase();
}

function wireGateForm(n) {
  const el = document.getElementById("gd-sheet");
  const E = gatesView.edit;
  const v = E.v;
  el.querySelectorAll("[data-k]").forEach(inp => {
    const k = inp.dataset.k;
    const ev = inp.tagName === "SELECT" || inp.type === "date" || inp.type === "time" ? "change" : "input";
    inp.addEventListener(ev, () => {
      v[k] = k === "active" ? inp.value === "1" : inp.value;
      if (inp.dataset.rerender) {
        E.forceRender = true;
        renderGateForm();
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
    renderGateForm();
  }));
  el.querySelectorAll("[data-rk]").forEach(inp => inp.addEventListener("change", () => {
    v.rows[+inp.dataset.row][inp.dataset.rk] = inp.value;
  }));
  el.querySelectorAll("[data-rowdel]").forEach(b => b.addEventListener("click", () => {
    v.rows.splice(+b.dataset.rowdel, 1);
    E.forceRender = true;
    renderGateForm();
  }));
  const rowAdd = el.querySelector("#gd-rowadd");
  if (rowAdd) rowAdd.addEventListener("click", () => {
    const used = v.rows.flatMap(r => r.days);
    const last = v.rows[v.rows.length - 1] || newSchedRow([], "09:00", "10:00");
    v.rows.push(newSchedRow(WEEKDAYS.map(w => w.nday).filter(d => !used.includes(d)), last.from, last.to));
    E.forceRender = true;
    renderGateForm();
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
    renderGateForm();
  });
  const day = el.querySelector("#gd-day-open");
  if (day) day.addEventListener("click", () => {
    const date = el.querySelector("#gd-day").value, at = el.getBoundingClientRect();
    if (!date) return;
    closeGateSheet();
    openGatePop(n.id, date, at);
  });
  const taps = el.querySelector("#gd-taps");
  if (taps) taps.addEventListener("click", () => loadTaps(n.id));
  el.querySelectorAll("[data-calloff]").forEach(b => b.addEventListener("click", async () => {
    const grp = pendingGroups(n.pending_changes || [])[+b.dataset.calloff];
    for (const f of grp.fields) {
      const res = await apiSendData(`/api/accountability/nodes/${n.id}/pending/${f}`, "DELETE");
      if (!res.ok) {
        toast(gateRefusal(res, "Could not call it off"));
        break;
      }
    }
    await gateWritten();
  }));
  const groups = n ? schedGroups(n) : [];
  const answered = async (res, what) => {
    if (!res.ok) {
      toast(gateRefusal(res, what));
      return false;
    }
    const at = res.data && (res.data.pending_live_at || res.data.pending && res.data.apply_at);
    if (at) toast(`It starts counting ${gateStamp(at)}`);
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
    await gateWritten();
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
    await gateWritten();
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
    await gateWritten();
  }));
  el.querySelectorAll("[data-tagactive]").forEach(b => b.addEventListener("click", async () => {
    const res = await apiSendData(`/api/accountability/tags/${b.dataset.tagactive}`, "PATCH", {
      active: +b.dataset.to
    });
    await answered(res, "That change was refused");
    E.forceRender = true;
    await gateWritten();
  }));
  const del = el.querySelector("#gd-delete");
  if (del) del.addEventListener("click", async () => {
    if (!E.confirmDelete) {
      E.confirmDelete = true;
      E.forceRender = true;
      renderGateForm();
      return;
    }
    const q = v.effective ? `?effective_from=${encodeURIComponent(v.effective)}` : "";
    const res = await apiSendData(`/api/accountability/nodes/${n.id}${q}`, "DELETE");
    if (!res.ok) {
      toast(gateRefusal(res, "Delete refused"));
      return;
    }
    if (res.data && res.data.pending) toast(`Deleted from ${res.data.effective_date} — it runs until then`); else {
      toast("Gate deleted");
      closeGateSheet();
    }
    await gateWritten();
  });
  el.querySelector("#gd-save").addEventListener("click", () => n ? saveGate(n) : createGate());
}

async function createWeeklySource(v) {
  const rows = v.rows.filter(r => r.days.length);
  if (!rows.length) return {
    error: "Pick at least one day."
  };
  for (const r of rows) {
    if (!r.from || !r.to) return {
      error: "Set both times on every row."
    };
  }
  const uids = [];
  for (const r of rows) {
    const s = timeToMinutes(r.from), e = timeToMinutes(r.to);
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
      error: gateRefusal(res, "The schedule was not saved")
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
    error: gateRefusal(res, "The schedule was not saved")
  };
  return {
    uid: res.data.uid
  };
}

async function createGate() {
  const E = gatesView.edit;
  const v = E.v;
  const fail = msg => {
    E.error = msg;
    E.forceRender = true;
    renderGateForm();
    toast(msg);
  };
  if (!v.label.trim()) return fail("A gate needs a name.");
  const src = await createWeeklySource(v);
  if (src.error) return fail(src.error);
  const loc = state.locations.find(l => String(l.id) === String(v.location));
  const radius = parseInt(v.radius);
  const res = await apiSendData("/api/accountability/nodes", "POST", {
    label: v.label.trim(),
    source_uid: src.uid,
    geofence_lat: loc ? loc.lat : null,
    geofence_lng: loc ? loc.lng : null,
    geofence_radius_m: loc ? isNaN(radius) ? loc.radius_m : radius : null
  });
  if (!res.ok) return fail(gateRefusal(res, "Create failed"));
  await gateWritten();
  toast("Gate created — its scan link is in the sheet");
  openGateEditor(res.data.id);
}

async function saveGate(n) {
  const E = gatesView.edit;
  const v = E.v;
  const fail = msg => {
    E.error = msg;
    E.forceRender = true;
    renderGateForm();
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
    const loc = state.locations.find(l => String(l.id) === String(v.location));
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
    if (!res.ok) return fail(gateRefusal(res, "Not saved"));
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
    if (!res.ok) return fail(gateRefusal(res, v.active ? "Resume refused" : "Pause refused"));
    messages.push(v.active ? "active" : `paused from ${res.data && res.data.effective_date || "in 24h"}`);
  }
  E.error = "";
  toast(messages.length ? messages.join(" · ") : "Nothing changed");
  await gateWritten();
  closeGateSheet();
}

const TAG_STEPS = `<ol class="gd-rules">\n  <li>In NFC.cool, if the tag already shows "SUN Authenticity", tap <b>Disable SUN Verification</b> first,\n    so the SUN set up below is the only one on the tag.</li>\n  <li>Read the tag's UID — 7 bytes, 14 hex characters, starting 04 for a genuine NXP tag. It is NOT the\n    picc_data or cmac in a programmed tag's URL: picc_data is the UID encrypted with the read counter, and cmac\n    is a signature, so both change on every tap.</li>\n  <li>Add the tag here NOW (NFC tags → + Add tag → name, UID, then Generate both keys), so a half-failed write never\n    leaves you holding a configured tag whose keys are nowhere. Copy both keys while the form is open.</li>\n  <li>Copy the tap URL. The zeros are placeholders; the tag overwrites them on every tap.</li>\n  <li>In NFC.cool Tools, write the full tap URL as the NDEF URL, zeros included.</li>\n  <li>Turn on SUN / SDM on the NDEF file (file 02): encrypted PICC data mirror at the e= zeros with UID and\n    read-counter mirroring on (not the plain uid=…&amp;ctr=… variant — it is rejected deliberately); SDMMAC mirror\n    at the c= zeros; no encrypted file data; MAC input offset = MAC offset; NDEF read access free;\n    <b>SDM Meta Read = key 1, SDM File Read = key 2</b>.</li>\n  <li>In the tag's NTAG 424 DNA key settings, set <b>key 1 to the Meta key</b> and <b>key 2 to the File\n    key</b> from this form — all 32 hex characters, never a short value like 1 (NFC.cool reads "1" as\n    000…001, a key anyone can guess, which makes the tap no proof at all). Do this LAST. If you also change key 0,\n    write it down somewhere durable. Leave it in AES mode, not LRP.</li>\n  <li>Back here: open the gate, put the tag on the schedule rows it should clear, and set Proof to "NFC tag\n    only". It refuses until every day it runs has a tag with its keys — that gateRefusal is the check working.</li>\n  <li>Tap it. You should see "Verified tap, read N" and, per gate, whether it counts right now and why not. If not, the gate's Last taps says which stage failed.\n    Nothing there at all means the tap never reached the server.</li>\n</ol>`;
