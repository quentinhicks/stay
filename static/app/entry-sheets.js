const evSheet = {
  open: false
};

function openGoogleCalendar() {
  const api = window.pywebview && window.pywebview.api;
  if (api && api.gcal_show) api.gcal_show(); else window.open("https://calendar.google.com/calendar/r", "_blank", "noopener");
}

function openEvSheet() {
  evSheet.open = true;
  renderEvSheet();
}

function closeEvSheet() {
  evSheet.open = false;
  hideSheet("ev-sheet");
}

defineSheet("ev-sheet", {
  rank: 51,
  isOpen: () => evSheet.open,
  close: closeEvSheet
});

async function reloadGcal() {
  state.gcalEvents = await fetch("/api/gcal").then(r => r.json()).catch(() => state.gcalEvents);
  renderTimeline();
  renderEngage();
}

function renderEvSheet() {
  const sheet = document.getElementById("ev-sheet");
  showSheet("ev-sheet");
  sheet.innerHTML = `\n    <div class="cl-head">\n      <span class="cl-eyebrow">new calendar event</span>\n      <span class="cl-spacer"></span>\n      <button class="modal-close-btn" id="ev-close">✕</button>\n    </div>\n    <div class="cl-action-wrap">\n      <input type="text" class="cl-action" id="ev-summary" placeholder="What is it?">\n    </div>\n    <div class="cl-sec"><span class="cl-label">When</span></div>\n    <div class="cl-row ev-when">\n      <input type="date" class="cl-date" id="ev-date"\n        value="${escHtml(viewDay())}">\n      <input type="time" class="cl-date" id="ev-start">\n      <span class="ev-dash">–</span>\n      <input type="time" class="cl-date" id="ev-end" title="Blank = one hour">\n    </div>\n    ${recentList("evtime").length ? `<div class="cl-chips">\n      ${recentList("evtime").slice(0, 4).map(t => {
    const [s, e] = t.split("|");
    return `<button class="chip chip-sm" data-evtime="${escHtml(t)}">${escHtml(s + (e ? "–" + e : ""))}</button>`;
  }).join("")}\n    </div>` : ""}\n    <div class="cl-row">\n      <button class="cl-pill" id="ev-save">Add to Google Calendar</button>\n    </div>`;
  const save = async () => {
    const summary = sheet.querySelector("#ev-summary").value.trim();
    const date = sheet.querySelector("#ev-date").value;
    const start = sheet.querySelector("#ev-start").value;
    const end = sheet.querySelector("#ev-end").value;
    if (!summary) {
      toast("The event needs a name");
      return;
    }
    if (!date || !start) {
      toast("The event needs a date and a start time");
      return;
    }
    const resp = await apiSend("/api/gcal/events", "POST", {
      summary: summary,
      date: date,
      start: start,
      end: end || null
    });
    const created = await resp.json();
    if (!resp.ok) {
      toast(created.error || "Google refused the write");
      return;
    }
    recentBump("evtime", start + "|" + (end || ""));
    pushUndo(`added event "${summary}"`, async () => {
      const r = await apiSend(`/api/gcal/events/${encodeURIComponent(created.event_id)}` + `?uid=${encodeURIComponent(created.uid)}`, "DELETE");
      if (!r.ok) throw new Error("delete failed");
      await reloadGcal();
    });
    closeEvSheet();
    await reloadGcal();
  };
  sheet.querySelector("#ev-close").addEventListener("click", closeEvSheet);
  sheet.querySelector("#ev-save").addEventListener("click", save);
  sheet.querySelectorAll("[data-evtime]").forEach(b => b.addEventListener("click", () => {
    const [s, e] = b.dataset.evtime.split("|");
    sheet.querySelector("#ev-start").value = s;
    sheet.querySelector("#ev-end").value = e || "";
  }));
  sheet.querySelectorAll("input").forEach(el => el.addEventListener("keydown", e => {
    if (e.key === "Enter") {
      e.stopPropagation();
      save();
    } else if (e.key === "Escape") {
      e.stopPropagation();
      closeEvSheet();
    }
  }));
  sheet.querySelector("#ev-summary").focus();
}

const occasionView = {
  open: false,
  summary: "",
  occ: null
};

function occasionFor(list, summary) {
  const s = (summary || "").toLowerCase();
  return (list || []).find(o => (o.match_text || "").trim() && s.includes(o.match_text.trim().toLowerCase())) || null;
}

async function openOccasionSheet(summary) {
  const list = await apiGet("/api/occasions", []);
  occasionView.summary = summary || "";
  occasionView.occ = occasionFor(list, summary);
  occasionView.open = true;
  renderOccasionSheet();
}

function openOccasionFor(occ) {
  occasionView.summary = "";
  occasionView.occ = occ;
  occasionView.open = true;
  renderOccasionSheet();
}

function openOccasionNew() {
  occasionView.summary = "";
  occasionView.occ = null;
  occasionView.open = true;
  renderOccasionSheet();
}

function closeOccasionSheet() {
  const was = occasionView.open;
  occasionView.open = false;
  occasionView.occ = null;
  hideSheet("oc-sheet");
  if (!was) return;
  refreshEngage();
  if (!document.getElementById("modal-overlay").classList.contains("hidden")) {
    refreshBeOccasions();
  }
}

async function refreshOccasionSheet() {
  const list = await apiGet("/api/occasions", []);
  const id = occasionView.occ && occasionView.occ.id;
  occasionView.occ = id != null ? list.find(o => o.id === id) || null : occasionFor(list, occasionView.summary);
  renderOccasionSheet();
  await refreshEngage();
}

defineSheet("oc-sheet", {
  rank: 30,
  isOpen: () => occasionView.open,
  close: closeOccasionSheet
});

function backToOccasion(id) {
  const at = popPress.at, summary = occasionView.summary;
  return async () => {
    const list = await apiGet("/api/occasions", []);
    popPress.at = at;
    Object.assign(occasionView, {
      summary: summary,
      occ: list.find(o => o.id === id) || null,
      open: true
    });
    renderOccasionSheet();
  };
}

function renderOccasionSheet() {
  const sheet = document.getElementById("oc-sheet");
  showSheet("oc-sheet");
  const o = occasionView.occ;
  const areaName = id => (state.areas.find(a => a.id === id) || {}).name || "";
  sheet.innerHTML = `\n    <div class="cl-head">\n      <span class="cl-eyebrow">Occasion</span>\n      <span class="cl-spacer"></span>\n      <button class="modal-close-btn" id="oc-close">✕</button>\n    </div>\n    ${occasionView.summary ? `<div class="oc-ev">${escHtml(occasionView.summary)}</div>` : ""}\n    ${!o && occasionView.summary ? `\n    <div class="oc-hint">Nothing is attached to events like this yet. Set one up and\n      every future event whose title contains the word you choose brings these\n      actions onto its day by itself.</div>\n    <div class="cl-row"><button class="cl-pill" id="oc-new">Set up an occasion</button></div>` : !o ? `\n    <div class="oc-hint">An occasion is a set of actions that arrive with a kind of\n      calendar event. Name it, and give it a word its title contains.</div>\n    <div class="cl-sec"><span class="cl-label">Called</span></div>\n    <div class="cl-action-wrap">\n      <input type="text" class="cl-action" id="oc-new-name" placeholder="e.g. Dave 1:1"></div>\n    <div class="cl-sec"><span class="cl-label">Fires on</span>\n      <span class="cl-hint">any event whose title contains this</span></div>\n    <div class="cl-row">\n      <input type="text" class="oc-match" id="oc-new-match" placeholder="e.g. dave"></div>\n    <div class="cl-row"><button class="cl-pill" id="oc-create">Create occasion</button></div>` : `\n    <div class="cl-sec"><span class="cl-label">Called</span></div>\n    <div class="cl-action-wrap">\n      <input type="text" class="cl-action" id="oc-name" value="${escHtml(o.name)}"></div>\n    <div class="cl-sec"><span class="cl-label">Fires on</span>\n      <span class="cl-hint">any event whose title contains this</span></div>\n    <div class="cl-row">\n      <input type="text" class="oc-match" id="oc-match" value="${escHtml(o.match_text)}"\n        placeholder="e.g. dave"></div>\n    <div class="oc-hint">Case doesn't matter. It matches anywhere in the title, so <em>dave</em> would also catch\n      “Dave's birthday”.</div>\n    <div class="cl-sec"><span class="cl-label">State</span>\n      <span class="cl-hint">paused: no new actions are minted, and ones already\n        on a day stay. Nothing is deleted.</span></div>\n    <div class="cl-row"><div class="seg">\n      <button class="${o.active ? "on" : ""}" data-ocstate="1">Active</button>\n      <button class="${o.active ? "" : "on"}" data-ocstate="0">Paused</button>\n    </div></div>\n    <div class="cl-sec"><span class="cl-label">Every time</span>\n      <span class="cl-hint">${o.items.length} action${o.items.length === 1 ? "" : "s"}</span></div>\n    ${o.items.map(it => `\n      <div class="oc-item">\n        <span class="oc-item-text">${escHtml(it.content)}</span>\n        <span class="oc-item-meta">${escHtml(filingLabel(it))}</span>\n        <button class="oc-item-go" data-ocitem="${it.id}" title="Clarify this action">›</button>\n      </div>`).join("")}\n    <div class="cl-row"><button class="cl-pill" id="oc-add">+ action</button></div>\n    <div class="cl-foot">\n      <span class="cl-then">Already-placed actions stay put</span>\n      <button class="cl-pill oc-del" id="oc-delete">Delete occasion</button>\n    </div>`}`;
  sheet.querySelector("#oc-close").addEventListener("click", closeOccasionSheet);
  const newBtn = sheet.querySelector("#oc-new");
  if (newBtn) newBtn.addEventListener("click", async () => {
    const seed = (occasionView.summary || "Occasion").trim();
    const created = await apiSend("/api/occasions", "POST", {
      name: seed,
      match_text: seed
    }).then(r => r.json());
    occasionView.occ = created;
    renderOccasionSheet();
  });
  const createBtn = sheet.querySelector("#oc-create");
  if (createBtn) {
    const create = async () => {
      const name = sheet.querySelector("#oc-new-name").value.trim();
      const match = sheet.querySelector("#oc-new-match").value.trim() || name;
      if (!name) {
        toast("The occasion needs a name");
        return;
      }
      const res = await apiSend("/api/occasions", "POST", {
        name: name,
        match_text: match
      });
      const created = await res.json();
      if (!res.ok) {
        toast(created.error || "Could not create it");
        return;
      }
      occasionView.occ = created;
      renderOccasionSheet();
    };
    createBtn.addEventListener("click", create);
    sheet.querySelectorAll("#oc-new-name, #oc-new-match").forEach(el => el.addEventListener("keydown", e => {
      if (e.key === "Enter") {
        e.stopPropagation();
        create();
      }
    }));
  }
  const patch = async body => {
    const updated = await apiSend(`/api/occasions/${o.id}`, "PATCH", body).then(r => r.json());
    occasionView.occ = updated;
  };
  const nameEl = sheet.querySelector("#oc-name");
  if (nameEl) nameEl.addEventListener("change", async e => {
    const v = e.target.value.trim();
    if (!v) {
      e.target.value = o.name;
      return;
    }
    await patch({
      name: v
    });
  });
  const matchEl = sheet.querySelector("#oc-match");
  if (matchEl) matchEl.addEventListener("change", async e => {
    const v = e.target.value.trim();
    if (!v) {
      e.target.value = o.match_text;
      return;
    }
    await patch({
      match_text: v
    });
    await refreshOccasionSheet();
  });
  sheet.querySelectorAll("[data-ocstate]").forEach(b => b.addEventListener("click", async () => {
    await patch({
      active: b.dataset.ocstate === "1"
    });
    renderOccasionSheet();
  }));
  sheet.querySelectorAll("[data-ocitem]").forEach(b => b.addEventListener("click", () => {
    const it = o.items.find(x => x.id === parseInt(b.dataset.ocitem));
    if (!it) return;
    closeOccasionSheet();
    openClarifyForOccasion(o, it, backToOccasion(o.id));
  }));
  const addBtn = sheet.querySelector("#oc-add");
  if (addBtn) addBtn.addEventListener("click", () => {
    closeOccasionSheet();
    openClarifyForOccasion(o, null, backToOccasion(o.id));
  });
  const delBtn = sheet.querySelector("#oc-delete");
  if (delBtn) delBtn.addEventListener("click", () => {
    askHere(delBtn, `Delete "${o.name}"? Its ${plural(o.items.length, "standing action")}` + " go with it. Actions already on a day stay.", "Delete", async () => {
      await apiSend(`/api/occasions/${o.id}`, "DELETE");
      closeOccasionSheet();
      toast(`deleted the “${o.name}” occasion`);
      await refreshEngage();
    });
  });
  sheet.querySelectorAll("input").forEach(el => el.addEventListener("keydown", e => {
    if (e.key === "Enter") {
      e.stopPropagation();
      e.target.blur();
    } else if (e.key === "Escape") {
      e.stopPropagation();
      closeOccasionSheet();
    }
  }));
}

const entrySheet = {
  open: false,
  spec: null,
  tags: new Set
};

function openEntrySheet(spec) {
  entrySheet.open = true;
  entrySheet.spec = spec;
  entrySheet.tags = new Set(spec.initialTags || []);
  if (spec.when) {
    const date = spec.when.date || "";
    entrySheet.when = {
      date: date,
      month: (date || wallDay()).slice(0, 7),
      time: spec.when.minute != null ? clockHHMM(spec.when.minute) : ""
    };
  }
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
  const sheet = document.getElementById("en-sheet");
  const spec = entrySheet.spec;
  showSheet("en-sheet");
  if (spec.when) {
    renderEntryWhen(sheet, spec);
    return;
  }
  sheet.innerHTML = `\n    <div class="cl-head">\n      <span class="cl-eyebrow">${escHtml(spec.title)}</span>\n      <span class="cl-spacer"></span>\n      <button class="modal-close-btn" id="en-close">✕</button>\n    </div>\n    <div class="cl-action-wrap">\n      <input type="text" class="cl-action" id="en-input"\n        placeholder="${escHtml(spec.placeholder || "")}" autocomplete="off">\n    </div>\n    ${spec.hint ? `<div class="cl-donow">${escHtml(spec.hint)}</div>` : ""}\n    ${spec.suggest && spec.suggest.length ? `\n    <div class="cl-chips">\n      ${spec.suggest.map(t => `<button class="chip" data-ensug="${escHtml(t)}">${escHtml(t)}</button>`).join("")}\n    </div>` : ""}\n    ${spec.tags ? `\n    <div class="cl-sec"><span class="cl-label">Tags</span></div>\n    <div class="cl-chips" id="en-tag-chips">\n      ${tagChipsHtml([ ...new Set([ ...spec.tagVocab || [], ...entrySheet.tags ]) ].sort(), entrySheet.tags, "data-entag")}\n      <input type="text" class="cl-action en-tag-new" id="en-tag-new"\n        placeholder="+ tag" autocomplete="off">\n    </div>` : ""}\n    <div class="cl-row">\n      <button class="cl-pill" id="en-add">${escHtml(spec.button || "Add")}</button>\n      <button class="cl-pill" id="en-done">Done</button>\n    </div>`;
  const input = sheet.querySelector("#en-input");
  if (spec.tags) {
    sheet.querySelectorAll("[data-entag]").forEach(b => b.addEventListener("click", () => {
      toggleInSet(entrySheet.tags, b.dataset.entag);
      const typed = input.value;
      renderEntrySheet();
      const again = document.getElementById("en-input");
      if (again) {
        again.value = typed;
        again.focus();
      }
    }));
    const tagNew = sheet.querySelector("#en-tag-new");
    tagNew.addEventListener("keydown", e => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      e.stopPropagation();
      const t = (tagNew.value || "").trim().toLowerCase().replace(/^#/, "").replace(/[^a-z0-9_-]/g, "");
      if (!t) return;
      entrySheet.tags.add(t);
      const typed = input.value;
      renderEntrySheet();
      const again = document.getElementById("en-input");
      if (again) {
        again.value = typed;
      }
      const field = document.getElementById("en-tag-new");
      if (field) field.focus();
    });
  }
  const add = async () => {
    const raw = input.value.trim();
    if (!raw) {
      closeEntrySheet();
      return;
    }
    input.value = "";
    await spec.add(raw, [ ...entrySheet.tags ]);
    if (spec.closeOnAdd) {
      closeEntrySheet();
      return;
    }
    input.focus();
  };
  sheet.querySelectorAll("[data-ensug]").forEach(b => b.addEventListener("click", () => {
    input.value = b.dataset.ensug;
    add();
  }));
  sheet.querySelector("#en-close").addEventListener("click", closeEntrySheet);
  sheet.querySelector("#en-done").addEventListener("click", closeEntrySheet);
  sheet.querySelector("#en-add").addEventListener("click", add);
  input.addEventListener("keydown", e => {
    if (e.key === "Enter") {
      e.stopPropagation();
      add();
    } else if (e.key === "Escape") {
      e.stopPropagation();
      if (input.value) {
        input.value = "";
        return;
      }
      closeEntrySheet();
    }
  });
  input.focus();
}

function renderEntryWhen(sheet, spec) {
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
  if (!entrySheet.open || !entrySheet.spec || !entrySheet.spec.when) return;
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

const endSheet = {
  open: false,
  spec: null
};

function openEndSheet(spec) {
  endSheet.open = true;
  endSheet.spec = spec;
  renderEndSheet();
}

function closeEndSheet() {
  endSheet.open = false;
  endSheet.spec = null;
  hideSheet("ex-sheet");
}

defineSheet("ex-sheet", {
  rank: 53,
  isOpen: () => endSheet.open,
  close: closeEndSheet
});

function renderEndSheet() {
  const sheet = document.getElementById("ex-sheet");
  const spec = endSheet.spec;
  showSheet("ex-sheet");
  sheet.innerHTML = `\n    <div class="cl-head">\n      <span class="cl-eyebrow">${escHtml(spec.title)}</span>\n      <span class="cl-spacer"></span>\n      <button class="modal-close-btn" id="ex-close">✕</button>\n    </div>\n    <div class="ex-subject">${escHtml(spec.subject)}</div>\n    ${spec.meta ? `<div class="ex-meta">${escHtml(spec.meta)}</div>` : ""}\n    <div class="cl-sec"><span class="cl-label">${escHtml(spec.label)}</span></div>\n    <div class="cl-action-wrap">\n      <input type="text" class="cl-action" id="ex-note"\n        placeholder="${escHtml(spec.placeholder || "")}" autocomplete="off">\n    </div>\n    ${spec.next ? `\n    <div class="cl-sec"><span class="cl-label">${escHtml(spec.next.label)}</span></div>\n    <div class="cl-action-wrap">\n      <input type="text" class="cl-action" id="ex-next"\n        placeholder="${escHtml(spec.next.placeholder || "")}" autocomplete="off">\n    </div>\n    ${spec.next.hint ? `<div class="cl-donow">${escHtml(spec.next.hint)}</div>` : ""}` : ""}\n    <div class="cl-row">\n      ${spec.actions.map((a, i) => `<button class="cl-pill" data-exdo="${i}">${escHtml(a.label)}</button>`).join("")}\n      <button class="cl-pill" id="ex-cancel">Cancel</button>\n    </div>`;
  const note = sheet.querySelector("#ex-note");
  const nextField = sheet.querySelector("#ex-next");
  const run = async i => {
    const text = note.value.trim();
    if (spec.required && !text) {
      toast(spec.requireHint || "One line first");
      return;
    }
    if (await spec.actions[i].run(text, nextField ? nextField.value.trim() : "")) closeEndSheet();
  };
  sheet.querySelectorAll("[data-exdo]").forEach(b => b.addEventListener("click", () => run(parseInt(b.dataset.exdo))));
  sheet.querySelector("#ex-close").addEventListener("click", closeEndSheet);
  sheet.querySelector("#ex-cancel").addEventListener("click", closeEndSheet);
  [ note, nextField ].forEach(f => {
    if (!f) return;
    f.addEventListener("keydown", e => {
      if (e.key === "Enter") {
        e.stopPropagation();
        if (spec.actions.length === 1) run(0); else if (f === note && nextField) nextField.focus();
      } else if (e.key === "Escape") {
        e.stopPropagation();
        if (f.value) {
          f.value = "";
          return;
        }
        closeEndSheet();
      }
    });
  });
  note.focus();
}

function endExperimentSheet(ex, day, after) {
  openEndSheet({
    title: "End the experiment",
    subject: ex.content,
    meta: ex.started_on ? `running since ${ex.started_on}` : "",
    label: "How did it resolve?",
    placeholder: "how it went, in one line",
    required: true,
    requireHint: "One line on how it resolved — that line is what the review judges",
    next: {
      label: "Tomorrow’s experiment",
      placeholder: "what you will try",
      hint: "Optional, and it starts as soon as this one ends — nothing else on the page has to be saved first."
    },
    actions: [ {
      label: "End it → weekly review",
      run: (n, nx) => endExperiment(ex, day, n, nx, false, after)
    }, {
      label: "End it → drop",
      run: (n, nx) => endExperiment(ex, day, n, nx, true, after)
    } ]
  });
}

async function endExperiment(ex, day, note, next, drop, after) {
  const body = {
    resolution: note,
    date: day
  };
  if (drop) body.outcome = "drop";
  if (next) body.next = next;
  const res = await apiSend(`/api/habit-experiments/${ex.id}`, "PATCH", body);
  if (!res.ok) {
    toast((await res.json()).error || "could not end it");
    return false;
  }
  const row = await res.json().catch(() => ({}));
  const started = row && row.next_experiment || null;
  pushUndo(started ? `ended the experiment and started “${started.content}”` : drop ? "dropped the experiment" : "sent the experiment to the review", async () => {
    if (started) await apiSend(`/api/habit-experiments/${started.id}`, "PATCH", {
      resolution: "undone",
      outcome: "drop"
    });
    const r = await apiSend(`/api/habit-experiments/${ex.id}/reopen`, "POST");
    if (!r.ok) toast((await r.json()).error || "could not reopen it");
    if (after) await after();
  });
  toast(started ? `running: ${started.content}` : drop ? "dropped" : "waiting for the weekly review");
  if (after) await after();
  return true;
}
