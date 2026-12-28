const DP_EXAMPLE = "9-10:30. Work: Write the report\n  * Draft the intro\n13-14. Home: Laundry\n  13-13:10. Start the wash\n15:45-18. @ Library\n  16-17. Work: Read chapter 4";

const dayPlanSheet = {
  open: false,
  date: null,
  base: "",
  server: "",
  logged: false,
  failed: false,
  ink: {}
};

function dayPlanOf(d) {
  const p = (calWeek.days[d] || {}).plan;
  return p && typeof p.body === "string" ? p : null;
}

function planLabelHtml(category, label) {
  if (!category) return escHtml(label);
  return `<b>${escHtml(category)}</b>${label !== category ? ` ${escHtml(label)}` : ""}`;
}

function isPlannedDay(d) {
  const p = dayPlanOf(d);
  return !!(p && p.body.trim());
}

async function openDayPlan(d, line) {
  if (dayPlanSheet.open) await closeDayPlan();
  const p = await apiGet(`/api/day-plan/${d}`, dayPlanOf(d));
  if (!p) {
    toast("Could not read that day’s plan");
    return;
  }
  Object.assign(dayPlanSheet, {
    open: true,
    date: d,
    base: p.body,
    server: p.body,
    logged: false,
    failed: false,
    nest: true
  });
  renderDayPlanSheet(p);
  if (calWeek.on) renderCalWeek();
  const ta = document.getElementById("dp-text");
  if (ta && line) {
    const pos = ta.value.split("\n").slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0);
    ta.setSelectionRange(pos, pos);
    ta.scrollTop = Math.max(0, (line - 1) * 17 - 60);
  }
}

const DP_FRAME_RE = /^(\s*\d{1,2}(?::\d{2})?\s*[-–—]\s*\d{1,2}(?::\d{2})?\.?\s*)(@.*)$/;

function dpFrameInk(p) {
  const lines = (p.body || "").split("\n");
  const ink = {};
  (p.frames || []).forEach(f => {
    const m = (lines[f.line - 1] || "").match(DP_FRAME_RE);
    if (m && /^#[0-9a-f]{3,8}$/i.test(f.color || "")) ink[m[2].trim()] = f.color;
  });
  return ink;
}

function dpHighlight(text) {
  if (text.endsWith("\n")) text += " ";
  return text.split("\n").map(line => {
    const fm = line.match(DP_FRAME_RE);
    if (fm) {
      const c = dayPlanSheet.ink[fm[2].trim()];
      return `${escHtml(fm[1])}<span class="dph-frame"${c ? ` style="--frame-c: ${c}"` : ""}>${escHtml(fm[2])}</span>`;
    }
    const tm = line.match(/^(\s*[*•]\s+)(.*?)(\s*\[[0-9a-fA-F]{1,5}\])?(\s*)$/);
    if (!tm) return escHtml(line);
    const done = tm[2].length > 4 && /^~~[\s\S]*~~$/.test(tm[2]);
    return `<span class="dph-mark">${escHtml(tm[1])}</span><span${done ? ' class="dph-done"' : ""}>${escHtml(tm[2])}</span><span class="dph-id">${escHtml((tm[3] || "") + tm[4])}</span>`;
  }).join("\n");
}

function renderDayPlanSheet(p) {
  const sheet = document.getElementById("dp-sheet");
  const name = new Date(dayPlanSheet.date + "T12:00:00").toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric"
  });
  showSheet("dp-sheet");
  sheet.innerHTML = `\n    <div class="cl-head">\n      <span class="cl-eyebrow">Plan</span><span class="dp-day">${escHtml(name)}</span>\n      <span class="cl-spacer"></span>\n      <button class="dp-replaces${p.replaces ? " active" : ""}" id="dp-replaces" aria-pressed="${!!p.replaces}"\n        title="On: the plan replaces the day's blocks and events. Off: it takes only the hours it names.">Replaces day</button>\n      <button class="modal-close-btn" id="dp-close">✕</button>\n    </div>\n    ${dpSuggestHtml(p)}\n    ${mdFieldHtml("dp-text", 'id="dp-text" spellcheck="false"', p.body, p.suggestion && p.suggestion.body || DP_EXAMPLE)}\n    <div class="dp-skipped" id="dp-skipped"></div>\n    <button class="dp-clear" id="dp-clear">Clear plan and restore blocks</button>`;
  const ta = sheet.querySelector("#dp-text");
  const d = dayPlanSheet.date;
  wireMdField(ta, {
    highlight: dpHighlight,
    shortcuts: false
  });
  wireNotesAutosave(ta, body => saveDayPlan(d, body));
  ta.addEventListener("input", e => {
    if (e.inputType === "historyUndo") dayPlanSheet.nest = false;
  });
  paintDayPlanSheet(p);
  sheet.querySelector("#dp-close").addEventListener("click", () => closeDayPlan());
  sheet.querySelector("#dp-replaces").addEventListener("click", async () => {
    await dayPlanFlush(d);
    if (!isPlannedDay(d)) {
      toast("Write a plan first");
      return;
    }
    await setPlanReplaces(d, !dayPlanOf(d).replaces);
  });
  sheet.querySelector("#dp-clear").addEventListener("click", clearDayPlan);
  const use = sheet.querySelector("#dp-use");
  if (use) use.addEventListener("click", () => {
    ta.focus();
    ta.select();
    document.execCommand("insertText", false, p.suggestion.body);
  });
  ta.focus();
}

function dpSuggestHtml(p) {
  const sg = p.suggestion;
  if (!sg) return "";
  const day = new Date(sg.date + "T12:00:00").toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric"
  });
  const from = sg.why === "week" ? `Last week’s plan (${day})` : `The last plan written (${day})`;
  return `<div class="dp-suggest${p.body.trim() ? " hidden" : ""}" id="dp-suggest">\n    <span>${escHtml(from)}, shown below without its tasks or gates.</span>\n    <button class="dp-replaces" id="dp-use">Use it</button></div>`;
}

function paintDayPlanSheet(p) {
  const sk = document.getElementById("dp-skipped");
  if (!sk) return;
  sk.innerHTML = (p.skipped || []).map(s => `<div>skipped line ${s.n}: ${escHtml(s.text)}</div>`).join("");
  document.getElementById("dp-clear").classList.toggle("hidden", !p.body.trim());
  const sg = document.getElementById("dp-suggest");
  if (sg && p.body.trim()) sg.classList.add("hidden");
  dayPlanSheet.ink = dpFrameInk(p);
  const ta = document.getElementById("dp-text");
  if (ta) paintMdField(ta);
}

function dpAdopt(ta, body) {
  const old = ta.value;
  if (old === body) return;
  let a = 0;
  while (a < old.length && a < body.length && old[a] === body[a]) a++;
  let b = 0;
  while (b < old.length - a && b < body.length - a && old[old.length - 1 - b] === body[body.length - 1 - b]) b++;
  const delta = body.length - old.length;
  const shift = x => x <= a ? x : x >= old.length - b ? x + delta : body.length - b;
  const s0 = shift(ta.selectionStart), s1 = shift(ta.selectionEnd), top = ta.scrollTop;
  if (document.activeElement === ta) {
    ta.setSelectionRange(a, old.length - b);
    document.execCommand("insertText", false, body.slice(a, body.length - b));
  } else {
    ta.value = body;
    paintMdField(ta);
  }
  ta.setSelectionRange(s0, s1);
  ta.scrollTop = top;
}

function dayPlanFollow() {
  if (!dayPlanSheet.open) return;
  const p = dayPlanOf(dayPlanSheet.date);
  const ta = document.getElementById("dp-text");
  if (!p || !ta || p.body === dayPlanSheet.server || ta.value !== dayPlanSheet.server) return;
  dayPlanSheet.server = p.body;
  dpAdopt(ta, p.body);
  paintDayPlanSheet(p);
}

async function dayPlanFlush(d) {
  if (!dayPlanSheet.open || dayPlanSheet.date !== d) return;
  const ta = document.getElementById("dp-text");
  if (ta && ta.__flushNotes) await ta.__flushNotes();
}

async function saveDayPlan(d, body) {
  const mine = dayPlanSheet.date === d;
  if (mine && body === dayPlanSheet.server) return;
  const res = await apiSend(`/api/day-plan/${d}`, "PUT", mine ? {
    body: body,
    base: dayPlanSheet.server,
    nest: dayPlanSheet.nest
  } : {
    body: body
  }).catch(() => null);
  if (!res || !res.ok) {
    if (mine) dayPlanSheet.failed = true;
    const why = res ? (await res.json().catch(() => ({}))).error : null;
    toast(why ? `${why} — the plan is still in the box` : "Could not save the plan — it is still in the box");
    return;
  }
  const p = await res.json();
  if (mine) {
    dayPlanSheet.failed = false;
    dayPlanSheet.server = p.body;
    const ta = document.getElementById("dp-text");
    if (ta && dayPlanSheet.open && ta.value === body) dpAdopt(ta, p.body);
    if (!dayPlanSheet.logged) {
      dayPlanSheet.logged = true;
      const was = dayPlanSheet.base;
      pushUndo("Plan", () => restoreDayPlan(d, was));
    }
    if (dayPlanSheet.open) paintDayPlanSheet(p);
  }
  if (calWeek.days[d]) calWeek.days[d].plan = p;
  await refreshAfterPlanWrite();
}

async function refreshAfterPlanWrite(undo) {
  state.gcalEvents = await apiGet("/api/gcal", state.gcalEvents);
  await (undo ? refreshAfterUndo() : refreshVisible());
}

async function setPlanReplaces(d, on, undo) {
  const res = await apiSend(`/api/day-plan/${d}`, "PUT", {
    replaces: on
  }).catch(() => null);
  if (!res || !res.ok) {
    toast("Could not switch the plan");
    return;
  }
  const p = await res.json();
  if (calWeek.days[d]) calWeek.days[d].plan = Object.assign(calWeek.days[d].plan || {}, {
    replaces: p.replaces
  });
  if (!undo) pushUndo(on ? "Plan replaces the day" : "Plan keeps the day", () => setPlanReplaces(d, !on, true)); else toast("Undone");
  if (dayPlanSheet.open && dayPlanSheet.date === d) {
    const b = document.getElementById("dp-replaces");
    if (b) {
      b.classList.toggle("active", p.replaces);
      b.setAttribute("aria-pressed", p.replaces);
    }
  }
  await refreshAfterPlanWrite(undo);
}

async function restoreDayPlan(d, body) {
  await dayPlanFlush(d);
  const res = await apiSend(`/api/day-plan/${d}`, "PUT", {
    body: body
  });
  const p = res && res.ok ? await res.json() : null;
  if (dayPlanSheet.open && dayPlanSheet.date === d && p) {
    const ta = document.getElementById("dp-text");
    if (ta) {
      ta.value = p.body;
      paintMdField(ta);
    }
    Object.assign(dayPlanSheet, {
      base: p.body,
      server: p.body,
      logged: false
    });
  }
  await refreshAfterPlanWrite(true);
  if (dayPlanSheet.open && dayPlanSheet.date === d) paintDayPlanSheet(dayPlanOf(d) || p || {
    body: body,
    skipped: []
  });
}

async function clearDayPlan() {
  const ta = document.getElementById("dp-text");
  if (!ta) return;
  const d = dayPlanSheet.date, before = ta.value, first = !dayPlanSheet.logged;
  ta.focus();
  ta.select();
  document.execCommand("insertText", false, "");
  await ta.__flushNotes();
  if (!first && before.trim() && !dayPlanSheet.failed) pushUndo("Clear plan", () => restoreDayPlan(d, before));
}

async function closeDayPlan() {
  if (!dayPlanSheet.open) return;
  const ta = document.getElementById("dp-text");
  const d = dayPlanSheet.date;
  if (ta && ta.__flushNotes) await ta.__flushNotes();
  if (!dayPlanSheet.open || dayPlanSheet.date !== d) return;
  if (dayPlanSheet.failed) return;
  dayPlanSheet.open = false;
  hideSheet("dp-sheet");
  document.getElementById("dp-sheet").innerHTML = "";
  if (calWeek.on) renderCalWeek();
}

defineSheet("dp-sheet", {
  rank: 54,
  isOpen: () => dayPlanSheet.open,
  close: closeDayPlan
});

document.getElementById("dp-sheet-backdrop").addEventListener("click", e => {
  const was = dayPlanSheet.date;
  const head = document.elementsFromPoint(e.clientX, e.clientY).map(el => el.closest(".wk-day[data-date]")).find(Boolean);
  if (head && head.dataset.date !== was) openDayPlan(head.dataset.date);
});

function planFloatVerb(date, el) {
  const n = calSel.has(el.dataset.sel) ? calSelItems().filter(i => i.kind === "plan").length : 1;
  return n > 1 ? {
    label: `Move all ${n} to groupings`,
    run: () => floatCalSel()
  } : {
    label: "Move to groupings",
    run: () => undoablePlanFloat([ {
      date: date,
      line: parseInt(el.dataset.planLine)
    } ])
  };
}

registerObjectVerbs("plan", (kind, id, el) => kind !== "plan" || el.closest(".nw-head") ? [] : [ ...purposeItem(el.closest(".tl-block") || el), ...el.closest(".tl-block-plan[data-plan-line]") ? [ planFloatVerb(id, el.closest(".tl-block-plan")) ] : [], {
  label: "Clear this day’s plan",
  danger: true,
  run: async () => {
    const p = await apiGet(`/api/day-plan/${id}`, null);
    if (!p) {
      toast("Could not read that plan");
      return;
    }
    const res = await apiSend(`/api/day-plan/${id}`, "PUT", {
      body: ""
    }).catch(() => null);
    if (!res || !res.ok) {
      toast("Could not clear that plan");
      return;
    }
    if (p.body.trim()) pushUndo("Clear plan", () => restoreDayPlan(id, p.body));
    await refreshAfterPlanWrite();
  }
} ]);
