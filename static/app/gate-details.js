const gatePop = {
  paint: null
};

function openGatePop(nodeId, date, anchorEl) {
  return showGatePop(nodeId, date, anchorEl, () => apiGet(`/api/accountability/nodes/${nodeId}/day?date=${date}`, null), gatePopHtml, () => {
    closeGatePop();
    openGatesDashboard(nodeId);
  }, wireGateDay);
}

function openPlanGatePop(id, date, anchorEl) {
  return showGatePop(`photo:${id}`, date, anchorEl, async () => {
    const r = await apiGet(`/api/plan-gates?date=${date}`, null);
    return r && r.gates.find(g => g.id === id) || null;
  }, planGatePopHtml, () => {
    closeGatePop();
    openDayPlan(date);
  });
}

function planGatePopHtml(g) {
  const at = iso => (iso || "").slice(11, 16);
  const cost = c => `<span class="gp-mono">${money(c)}</span>`;
  const [name, ...asks] = (g.task || "").split("\n");
  const proofs = g.proofs.map(p => gpRow(at(p.created_at), `${p.verdict === "pass" ? '<span class="gp-ok">passed</span>' : p.verdict ? '<span class="gp-no">not passed</span>' : "waiting to be judged"}${escHtml(` · ${p.photos.length} photo${p.photos.length === 1 ? "" : "s"}${p.kind !== "proof" ? " · disagreed" : ""}`)}${[ p.comment, p.reason ].filter(Boolean).map(t => `<div class="gp-note">${escHtml(t)}</div>`).join("")}`)).join("");
  return `<div class="gp-head">\n      <span class="gp-title">${escHtml(g.title)}</span>\n      <button class="gp-close" title="Close">✕</button>\n    </div>\n    <div class="gp-date">${escHtml(g.date)}</div>\n    ${gpRow("Window", `<span class="gp-mono">${escHtml(wkSpan(g.start_min, g.end_min))}</span>`)}\n    ${gpRow("Kind", g.strict ? "strict photo gate (!!)" : "photo gate (!)")}\n    <div class="gp-sect">What the photos must show</div>\n    ${[ name, ...asks ].filter(Boolean).map(t => `<div>${escHtml(t)}</div>`).join("")}\n    <div class="gp-sect">Photos sent</div>\n    ${proofs || '<div class="gp-note">None.</div>'}\n    <div class="gp-sect">The verdict</div>\n    <div class="gp-note">${escHtml(pgWords(g))}</div>\n    ${g.staked_cents ? gpRow("At stake", escHtml(g.price || money(g.staked_cents))) : ""}\n    ${g.charge_status ? gpRow("Charge", escHtml(gateStatus(g.charge_status)) + (g.amount_cents ? ` · ${cost(g.amount_cents)}` : "")) : ""}\n    <div class="gp-foot"><button id="gp-open" class="se-inline-act">Open the plan ›</button></div>`;
}

async function showGatePop(nodeId, date, anchorEl, read, html, openIt, wire) {
  const el = document.getElementById("gate-pop");
  const back = document.getElementById("gate-pop-backdrop");
  el.innerHTML = '<div class="gp-note">reading…</div>';
  el.classList.remove("hidden");
  back.classList.remove("hidden");
  placeGatePop(el, anchorEl);
  const paint = gatePop.paint = async () => {
    const d = await read();
    if (gatePop.paint !== paint) return;
    if (!d) {
      el.innerHTML = '<div class="gp-note">Could not read this gate — the app is' + " offline, so the day cannot be resolved. Nothing has changed.</div>";
      return;
    }
    el.innerHTML = html(d);
    placeGatePop(el, anchorEl);
    el.querySelector(".gp-close").addEventListener("click", closeGatePop);
    el.querySelector("#gp-open").addEventListener("click", openIt);
    if (wire) wire(el, d);
  };
  await paint();
}

function gateDayHtml(d) {
  const pend = pendingGroups(d.pending_changes || []).map(p => `<div class="gp-note">${p.label ? escHtml(p.label) + " → " : ""}${escHtml(p.text)} from ${escHtml(p.effective_date)}</div>`).join("");
  const coming = pend && `<div class="gp-sect">Changes already scheduled</div>${pend}`;
  if (d.judged || !(d.applies || d.skipped)) return coming;
  const locked = d.skip_locked && !d.skipped;
  const btn = (to, text, off) => `<button class="be-btn-secondary" data-day-state="${to}"${off ? " disabled" : ""}>${text}</button>`;
  const time = (which, at) => `<input type="time" class="se-input" id="gp-${which}" aria-label="${which === "from" ? "From" : "To"}" value="${escHtml(at)}">`;
  return `${coming}<div class="gp-sect">This day only</div>\n    ${d.window.closed ? "" : `<div class="gp-times">${time("from", d.window.start)}–${time("to", d.window.end)}\n      <button class="be-btn-secondary" id="gp-move">Change the times</button></div>`}\n    <div class="gp-acts">${{
    on: btn("off", "Call this day off", locked) + btn("hidden", "Hide this day", locked),
    off: btn("on", "Put this day back") + btn("hidden", "Hide this day"),
    hidden: btn("on", "Put this day back") + btn("off", "Show it, still called off")
  }[gateDayState(d)]}${d.override && !d.override.skipped ? `<button class="be-btn-secondary" id="gp-unmove"${d.remove_locked ? " disabled" : ""}>Back to its usual times</button>` : ""}</div>\n    ${d.window_locked ? '<div class="gp-note">It closes within 24 hours, so this day can only be made stricter: closing earlier or opening later.</div>' : ""}`;
}

function wireGateDay(el, d) {
  const on = (sel, fn) => {
    const b = el.querySelector(sel);
    if (b) b.addEventListener("click", fn);
  };
  el.querySelectorAll("[data-day-state]").forEach(b => b.addEventListener("click", () => moveCalGateDay(d.node_id, d.label, d.date, gateDayState(d), b.dataset.dayState)));
  on("#gp-move", () => {
    const [from, to] = [ "from", "to" ].map(k => el.querySelector(`#gp-${k}`).value);
    if (!from || !to) {
      toast("Set both times");
      return;
    }
    const s = timeToMinutes(from), e = timeToMinutes(to);
    moveGateWindow(d, d.date, s, e > s ? e : e + DAY_MIN);
  });
  on("#gp-unmove", async () => {
    if (await restoreCalGateWindow(d.node_id, d.date, null)) undoableGateWindow(d.node_id, d.date, d.override, `put "${d.label}" back to its usual times`);
  });
}

function placeGatePop(el, anchorEl) {
  if (!SHEET_AT_BOTTOM.matches) {
    const m = anchorEl && (anchorEl.getBoundingClientRect ? anchorEl.getBoundingClientRect() : anchorEl);
    const gone = !m || !(m.right > m.left);
    const at = gone ? popPress.at : {
      left: m.left,
      right: m.right,
      top: m.top,
      bottom: m.bottom,
      under: m.right - m.left > 320
    };
    popOpen(el, at);
    return;
  }
  const pad = 12;
  const r = !anchorEl ? {
    left: pad,
    right: pad,
    top: window.innerHeight / 3,
    bottom: window.innerHeight / 3
  } : anchorEl.getBoundingClientRect ? anchorEl.getBoundingClientRect() : anchorEl;
  const h = el.offsetHeight || 300;
  const top = r.bottom + 8 + h > window.innerHeight - pad ? r.top - h - 8 : r.bottom + 8;
  fitInViewport(el, r.left, top, pad);
}

function closeGatePop() {
  gatePop.paint = null;
  document.getElementById("gate-pop").classList.add("hidden");
  document.getElementById("gate-pop-backdrop").classList.add("hidden");
}

const eventPop = {
  key: null
};

function epLinkify(text) {
  return escHtml(text).replace(/https?:\/\/[^\s<]+/g, u => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
}

function eventPopFind(key) {
  return (state.gcalEvents || []).find(e => eventKey(e) === key) || null;
}

function openEventPop(key, anchorEl) {
  const e = eventPopFind(key);
  if (!e) return;
  eventPop.key = key;
  const el = document.getElementById("event-pop");
  const back = document.getElementById("event-pop-backdrop");
  const when = e.allday ? "All day" : `${isoToAmPm(e.start)}–${isoToAmPm(e.end)}`;
  const day = formatTodoDate(new Date(e.start));
  const bits = [];
  if (e.location) {
    bits.push(`<div class="ep-loc"><span class="ep-loc-mark">⌖</span>` + `<span>${epLinkify(e.location)}</span></div>`);
  }
  if (e.description) bits.push(`<div class="ep-desc">${epLinkify(e.description)}</div>`);
  if (!bits.length) {
    bits.push(`<div class="ep-none">${(e.start || "") < wallDay() ? "Nothing was stored for this event — the feed only fills in today forward." : "No location or notes on this event."}</div>`);
  }
  el.innerHTML = `\n    <div class="gp-head">\n      <span class="gp-title">${escHtml(e.summary || "Event")}</span>\n      <button class="gp-close" id="ep-close">✕</button>\n    </div>\n    <div class="ep-when">${escHtml(day)} · ${escHtml(when)}${e.moved ? " · moved here" : ""}</div>\n    ${bits.join("")}\n    <div class="ep-foot">\n      <button class="cl-pill" id="ep-occasion">Open occasion ›</button>\n    </div>`;
  el.classList.remove("hidden");
  back.classList.remove("hidden");
  placeGatePop(el, anchorEl);
  el.querySelector("#ep-close").addEventListener("click", closeEventPop);
  el.querySelector("#ep-occasion").addEventListener("click", () => {
    const summary = e.summary || "";
    closeEventPop();
    openOccasionFor(summary);
  });
}

function closeEventPop() {
  eventPop.key = null;
  document.getElementById("event-pop").classList.add("hidden");
  document.getElementById("event-pop-backdrop").classList.add("hidden");
}

function gpRow(k, v, cls) {
  return `<div class="gp-row"><span class="gp-k">${escHtml(k)}</span>` + `<span class="gp-v${cls ? " " + cls : ""}">${v}</span></div>`;
}

function gatePopHoursHtml(hr) {
  let s = '<div class="gp-sect">The hours it asks for</div>';
  s += gpRow("Target", `<span class="gp-mono">${humanMinutes(hr.target_minutes)}</span> a day`);
  if (hr.bucket_minutes != null) {
    s += gpRow("Carried in", hr.bucket_minutes ? `<span class="gp-mono">${humanMinutes(hr.bucket_minutes)}</span> banked from the days before` : "nothing — the bucket is empty");
  }
  s += gpRow("This day owes", hr.required_minutes > 0 ? `<span class="gp-mono">${humanMinutes(hr.required_minutes)}</span>` : '<span class="gp-ok">nothing — the bucket already covers it</span>');
  s += gpRow("Logged", hr.logged_minutes ? `<span class="gp-mono">${humanMinutes(hr.logged_minutes)}</span>` + (hr.passes ? ' <span class="gp-ok">— enough</span>' : ` <span class="gp-no">— ${humanMinutes(hr.required_minutes - hr.logged_minutes)} short</span>`) : '<span class="gp-no">nothing entered</span>');
  s += gpRow("Carries forward", `<span class="gp-mono">${hr.bucket_after_minutes > 0 ? humanMinutes(hr.bucket_after_minutes) : "nothing"}</span>`);
  s += `<div class="gp-note">${hr.frozen ? "These are the numbers this day was JUDGED against, read back off its own row." + " Correcting the hours now cannot move them — a judged day is frozen, which is" + " what stops a change today rewriting what a past day was charged for." : "A met day banks whatever it worked beyond the target; a missed one still banks" + " half of what was worked, so missing never raises tomorrow’s bar. The bucket" + " needs no cap because a met day always spends the full target."}</div>`;
  return s;
}

function gatePopHtml(d) {
  const w = d.window;
  const allDay = !!w.all_day;
  const rows = [];
  rows.push(gpRow(allDay ? "Drawn at" : "Window", `<span class="gp-mono">${escHtml(w.start)}–${escHtml(w.end)}` + `${w.offset_days && !allDay ? " +1d" : ""}</span>`));
  rows.push(gpRow("Set by", escHtml(w.from)));
  if (allDay) rows.push(gpRow("", '<span class="gp-note">Where it sits on the day.' + " This gate has no deadline — the times judge nothing, and anything that" + " clears it counts any time today.</span>"));
  if (!d.applies) rows.push(gpRow("Runs today", d.skipped ? `<span class="gp-no">no — called off${d.hidden ? ", and hidden from the calendar" : ""}</span>` : d.proof_mode === "routine" ? '<span class="gp-no">no — routine gates are gone, so this gate never runs.' + " Give it another proof in Gates.</span>" : '<span class="gp-no">no — its schedule has no occurrence on this day</span>'));
  if (!d.active) rows.push(gpRow("Gate", '<span class="gp-no">paused</span>'));
  let out = "";
  if (d.clears_with) {
    out += '<div class="gp-sect">What must be tapped</div>';
    out += gpRow("Tag", d.clears_with.length ? escHtml(d.clears_with.join(" or ")) : '<span class="gp-no">none — no live tag clears this day</span>');
  } else if (d.location) {
    out += '<div class="gp-sect">Where it must be scanned</div>';
    out += gpRow("Pinned", escHtml(d.location.name || "an unnamed place"));
    out += gpRow("Position", `<span class="gp-mono">${d.location.lat.toFixed(5)}, ` + `${d.location.lng.toFixed(5)}</span>`);
    out += gpRow("Radius", `<span class="gp-mono">${d.location.radius_m || 0}m</span>`);
  }
  let scans = d.hours ? gatePopHoursHtml(d.hours) : '<div class="gp-sect">Scans on this day</div>';
  if (d.hours) {} else if (!d.scans.length) {
    scans += '<div class="gp-note">None. Nothing reached this gate on this day.</div>';
  } else {
    scans += d.scans.map(sc => {
      const t = sc.local_time || sc.scanned_at.slice(11, 16);
      const bits = [];
      if (sc.distance_m != null) bits.push(`${sc.distance_m}m away`);
      if (sc.accuracy_m != null) bits.push(`±${Math.round(sc.accuracy_m)}m fix`);
      if (sc.proof === "tag") bits.push("tag tap");
      if (!sc.in_window) bits.push("outside the window");
      const verdict = sc.satisfies && sc.in_window ? '<span class="gp-ok">counts</span>' : `<span class="gp-no">${sc.satisfies ? "too late" : "does not count"}</span>`;
      return gpRow(t, `${verdict}${bits.length ? " · " + escHtml(bits.join(" · ")) : ""}` + (sc.why_not ? `<div class="gp-note">${escHtml(sc.why_not)}</div>` : ""));
    }).join("");
    const near = d.scans.filter(sc => sc.distance_m != null && !sc.satisfies);
    if (near.length && d.location) {
      const best = Math.min(...near.map(sc => sc.distance_m));
      scans += `<div class="gp-note">The closest scan landed ${best}m from the pin,` + ` and the fence is ${d.location.radius_m || 0}m. Either the pin is not where` + ` you actually stand, or the radius is tighter than the fix your phone gets` + ` indoors — widening it is an easing, so it takes 24h.</div>`;
    }
  }
  const cr = d.verdict || {};
  let verdict = '<div class="gp-sect">The verdict</div>';
  if (cr.proof !== "hours" && cr.proof !== "routine") {
    verdict += gpRow("Scan", cr.met ? '<span class="gp-ok">met — scanned inside the window</span>' : '<span class="gp-no">not met — no scan counted in the window</span>');
  }
  if (d.judged) {
    verdict += gpRow("Judged", d.judged.failure_reason ? `<span class="gp-no">${escHtml(gateReason(d.judged.failure_reason))}</span>` : '<span class="gp-ok">satisfied</span>');
    verdict += gpRow("Charge", escHtml(gateStatus(d.judged.charge_status)) + (d.judged.amount_cents ? ` · ${money(d.judged.amount_cents)}` : ""));
  } else if (!d.applies) {
    verdict += '<div class="gp-note">It does not run on this day, so nothing is judged.</div>';
  } else if (!w.closed) {
    verdict += `<div class="gp-note">Still open. It is judged when the window closes at` + ` ${escHtml(w.end)}${w.offset_days ? " tomorrow" : ""}.</div>`;
  } else {
    verdict += '<div class="gp-note">Closed, and the judge has not reached it yet.</div>';
  }
  verdict += gpRow(d.judged ? "Cost" : "As it stands", `<span class="gp-mono">${money(cr.owed_cents == null ? d.stake_cents : cr.owed_cents)}</span> of ${money(d.stake_cents)}` + `${d.live ? "" : " · not charging for real yet"}`);
  if (d.proof_mode === "tag") {
    verdict += gpRow("Proof", "a verified NFC tap, and nothing else");
  }
  if (d.proof_mode === "hours") {
    verdict += gpRow("Proof", "the hours you report, on the honor system");
  }
  let hist = "";
  const h = d.history;
  if (h && h.days.length) {
    const cells = h.days.map(x => `<i class="gh-d gh-${x.outcome}" title="${escHtml(x.date)}${x.amount_cents ? " · " + money(x.amount_cents) : ""}"></i>`).join("");
    const met = h.days.filter(x => x.outcome === "success").length;
    const ran = h.days.filter(x => x.outcome !== "off").length;
    hist = '<div class="gp-sect">The last 14 days</div>' + `<div class="gh-strip">${cells}</div>` + gpRow("Met", ran ? `${met} of ${ran} day${ran === 1 ? "" : "s"} it ran` : "it has not run yet") + gpRow("Cost so far", `<span class="gp-mono">${money(h.charged_cents)}</span>`);
  } else if (h) {
    hist = '<div class="gp-sect">The last 14 days</div>' + '<div class="gp-note">Nothing judged yet — this gate has no record to show.</div>';
  }
  const foot = '<div class="gp-foot"><button id="gp-open" class="se-inline-act">Edit gate ›</button></div>';
  return `<div class="gp-head">\n      <span class="gp-title">${escHtml(d.label)}</span>\n      <button class="gp-close" title="Close">✕</button>\n    </div>\n    <div class="gp-date">${escHtml(d.date)}</div>\n    ${rows.join("")}${out}${scans}${verdict}${gateDayHtml(d)}${hist}${foot}`;
}

function calGateOn(el, nodeId) {
  const col = el.closest("#cal-week [data-date]");
  const d = col && col.dataset.date;
  const list = (calWeek.days[d] || {}).gates;
  const g = (list || []).find(x => String(x.node_id) === String(nodeId));
  return g ? {
    g: g,
    d: d
  } : null;
}

async function reloadCalGates(dateStr) {
  const nodes = apiGet("/api/accountability/nodes", state.accountabilityNodes);
  if (calWeek.on && dateStr && calWeek.days[dateStr]) {
    const [n, day] = await Promise.all([ nodes, apiGet(`/api/gates/day?date=${dateStr}`, null) ]);
    state.accountabilityNodes = n;
    if (day && day.date === dateStr && Array.isArray(day.gates) && calWeek.days[dateStr]) {
      calWeek.days[dateStr].gates = day.gates;
      calWeek.days[dateStr].marks = day.marks || {};
    }
    renderCalWeek();
  } else {
    state.accountabilityNodes = await nodes;
    await refreshVisible();
  }
  if (gatePop.paint) await gatePop.paint();
}

async function calGateSetState(nodeId, dateStr, from, to) {
  const res = await apiSend(`/api/accountability/nodes/${nodeId}/overrides`, "POST", {
    date: dateStr,
    ...gateDayBody(from, to)
  });
  if (!res || !res.ok) {
    const msg = res ? await res.json().catch(() => ({})) : {};
    toast(msg.error || `Could not ${GATE_DAY_WORDS[to].verb}`);
    return false;
  }
  await reloadCalGates(dateStr);
  return true;
}

async function moveCalGateDay(nodeId, label, dateStr, from, to) {
  if (!await calGateSetState(nodeId, dateStr, from, to)) return;
  const when = formatTodoDate(new Date(dateStr + "T12:00:00"));
  toast(`"${label}" ${GATE_DAY_WORDS[to].done} for ${when}`);
  pushUndo(`${GATE_DAY_WORDS[to].undo} "${label}"`, () => calGateSetState(nodeId, dateStr, to, from));
}

registerObjectVerbs("calendar-gate", (kind, id, el) => {
  if (kind !== "gate" || !el.closest("#cal-week")) return [];
  const hit = calGateOn(el, id);
  if (!hit || !hit.g.applies && !hit.g.skipped) return [];
  const {g: g, d: d} = hit;
  const from = gateDayState(g);
  const move = to => () => moveCalGateDay(g.node_id, g.label, d, from, to);
  return [ from === "off" ? {
    label: "Put this day back on",
    run: move("on")
  } : {
    label: "Call this day off",
    danger: true,
    cancel: true,
    run: move("off")
  }, {
    label: "Hide this day",
    run: move("hidden")
  } ];
});

async function restoreCalGateWindow(nodeId, dateStr, prev) {
  const res = prev ? await apiSend(`/api/accountability/nodes/${nodeId}/overrides`, "POST", {
    date: dateStr,
    window_start: prev.window_start,
    window_end: prev.window_end,
    window_end_offset_days: prev.window_end_offset_days || 0
  }) : await apiSend(`/api/accountability/nodes/${nodeId}/overrides/${dateStr}`, "DELETE");
  if (!res || !res.ok) {
    const msg = res ? await res.json().catch(() => ({})) : {};
    toast(msg.error || "Could not put that window back");
    return false;
  }
  await reloadCalGates(dateStr);
  return true;
}

function undoableGateWindow(nodeId, dateStr, prev, label) {
  pushUndo(label, () => restoreCalGateWindow(nodeId, dateStr, prev));
}

async function moveGateWindow(g, dateStr, start, end) {
  const res = await apiSendData(`/api/accountability/nodes/${g.node_id}/overrides`, "POST", {
    date: dateStr,
    window_start: clockHHMM(start),
    window_end: clockHHMM(end),
    window_end_offset_days: end >= DAY_MIN ? 1 : 0
  });
  if (res.ok) undoableGateWindow(g.node_id, dateStr, g.override || null, `moved "${g.label}"`); else toast(res.data.error || "Could not move it");
  await reloadCalGates(dateStr);
}

function dragTip(el, text) {
  let tip = document.getElementById("drag-tip");
  if (!tip) {
    tip = document.createElement("div");
    tip.id = "drag-tip";
    document.body.appendChild(tip);
  }
  tip.textContent = text;
  tip.classList.remove("hidden");
  const r = el.getBoundingClientRect();
  const w = tip.offsetWidth;
  const left = r.right + 8 + w > window.innerWidth - 8 ? r.left - 8 - w : r.right + 8;
  fitInViewport(tip, left, r.top + r.height / 2 - tip.offsetHeight / 2);
}

function dragTipHide() {
  const tip = document.getElementById("drag-tip");
  if (tip) tip.classList.add("hidden");
}

function initGateDrag(handle, g, dateStr, geo, place) {
  if (!g.window || g.window.start_min == null || g.window.end_min == null) return;
  const s0 = g.window.start_min, e0 = g.window.end_min;
  const locked = !!g.window_locked;
  dragMark(handle, g.label, e0, geo, place, {
    lo: locked ? Math.min(0, s0 + 5 - e0) : Math.max(-s0, -720),
    hi: locked ? 0 : Math.min(2 * DAY_MIN - 5 - e0, 720),
    noLater: locked && "Within 24h of its deadline a gate can only be moved earlier.",
    async drop(delta) {
      const ns = locked ? s0 : Math.min(s0 + delta, DAY_MIN - 5), ne = e0 + delta;
      await moveGateWindow(g, dateStr, ns, ne);
    }
  });
}

function dragMark(handle, label, e0, geo, place, {lo: lo, hi: hi, noLater: noLater, drop: drop}) {
  onPointerDrag(handle, {
    keepClick: true,
    holdMenu: true,
    start(e) {
      if (e.pointerType === "mouse" && e.button !== 0) return null;
      e.stopPropagation();
      const touch = e.pointerType !== "mouse";
      const startY = e.clientY;
      const bodyPx = geo.px();
      const span = geo.end - geo.start;
      const slop = touch ? 0 : 5;
      const title = handle.title;
      let moved = false, delta = 0, wantedLater = false;
      return {
        move(clientY) {
          if (!moved && Math.abs(clientY - startY) < slop) return;
          moved = true;
          handle.dataset.lpDragged = "1";
          const raw = Math.round((clientY - startY) / bodyPx * span / 5) * 5;
          wantedLater = !!noLater && raw > 0;
          delta = Math.min(hi, Math.max(lo, raw));
          const at = e0 + delta;
          place(at);
          const says = `${hhmmToAmPm(clockHHMM(at))}${at >= DAY_MIN ? " +1d" : ""}`;
          handle.title = `${label} → ${says}`;
          dragTip(handle, says);
          document.body.style.cursor = "grabbing";
        },
        async end() {
          document.body.style.cursor = "";
          handle.title = title;
          dragTipHide();
          if (!moved) return;
          if (!delta) {
            if (wantedLater) toast(noLater);
            geo.repaint();
            return;
          }
          await drop(delta);
        }
      };
    }
  });
}

function nodeWindowForDow(node, dow) {
  const fromSource = nodeSourceWindowForDow(node, dow);
  if (fromSource) return fromSource;
  let w = null;
  if (node.weekly_windows) {
    try {
      w = JSON.parse(node.weekly_windows)[String(dow)] || null;
    } catch (e) {
      w = null;
    }
  }
  return w ? {
    window_start: w.window_start,
    window_end: w.window_end,
    window_end_offset_days: w.window_end_offset_days || 0
  } : {
    window_start: node.window_start,
    window_end: node.window_end,
    window_end_offset_days: node.window_end_offset_days
  };
}

function gateAppliesOnDow(node, dow) {
  if (node.day_windows) return !!nodeSourceWindowForDow(node, dow);
  return node.days_of_week == null || String(node.days_of_week).includes(String(dow));
}

function nodeSourceWindowForDow(node, dow) {
  const days = node.day_windows;
  if (!days) return null;
  for (const date of Object.keys(days).sort()) {
    if (jsDateToDayOfWeek(new Date(date + "T12:00:00")) === Number(dow)) return days[date];
  }
  return null;
}

function nodeWindowForDate(node, dateStr) {
  const days = node.day_windows;
  if (days && dateStr && Object.keys(days).length) {
    const exact = days[dateStr];
    if (exact) return exact;
    const known = Object.keys(days).sort();
    if (dateStr >= known[0] && dateStr <= known[known.length - 1]) {
      return nodeWindowForDow(node, jsDateToDayOfWeek(new Date(dateStr + "T12:00:00")));
    }
  }
  return nodeWindowForDow(node, jsDateToDayOfWeek(new Date(dateStr + "T12:00:00")));
}

function gateAppliesOnDate(node, dateStr) {
  const days = node.day_windows;
  if (days && dateStr && Object.keys(days).length) {
    const known = Object.keys(days).sort();
    if (dateStr >= known[0] && dateStr <= known[known.length - 1]) return !!days[dateStr];
  }
  return gateAppliesOnDow(node, String(jsDateToDayOfWeek(new Date(dateStr + "T12:00:00"))));
}
