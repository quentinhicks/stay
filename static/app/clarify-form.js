function clarifyStands(pops) {
  const sheet = document.getElementById("clarify-sheet");
  if (pops === sheet.classList.contains("pop-panel")) return;
  sheet.classList.toggle("pop-panel", pops);
  sheet.classList.toggle("dock-panel", !pops);
  if (!pops) popClear(sheet);
}

function renderClarify() {
  const sheet = document.getElementById("clarify-sheet");
  const item = clarifyView.queue[0];
  if (!clarifyView.open || !item && !clarifyView.external && !clarifyView.forRecurring) {
    closeClarify();
    return;
  }
  if (clarifyView.picking && clarifyView.picking.hidden) return;
  if (!clarifyView.picking) document.getElementById("engage-body").classList.add("eg-dimmed");
  clarifyStands(!!(clarifyView.forRecurring || clarifyView.forOccasion));
  showSheet("clarify-sheet");
  if (clarifyView.picking) document.getElementById("clarify-sheet-backdrop").classList.add("hidden");
  if (clarifyView.compose) {
    renderClarifyCompose(sheet);
    return;
  }
  if (clarifyView.projSearch != null) {
    renderClarifyProjSearch(sheet, item);
    return;
  }
  const n = clarifyView.total - clarifyView.queue.length + 1;
  const verb = clarifyView.verb;
  const rec = clarifyView.forRecurring;
  const flowMode = clarifyFlowMode();
  const isProj = clarifyView.project && !clarifyView.external && (!!item || !!rec) && !flowMode;
  const tpl = !!clarifyView.forOccasion;
  const doProgress = verb === "do" && clarifyView.doVariant === "progress";
  const doVariantChips = () => `\n    <div class="cl-chips">\n      <button class="chip chip-sm${clarifyView.doVariant === "done" ? " on" : ""}"\n        data-dovar="done" title="Two-minute rule — filing marks it done">finish it now</button>\n      <button class="chip chip-sm${doProgress ? " on" : ""}"\n        data-dovar="progress" title="Starting it — it stays in the pool, marked ◐">start it now <span class="cl-key">I</span></button>\n    </div>`;
  const verbBtn = (v, label, key) => `<button class="cl-verb${verb === v ? " cl-verb-on" : ""}" data-verb="${v}">${label} <span class="cl-key">${key}</span></button>`;
  let middle = "";
  if (rec) {
    middle = `\n      <div class="cl-sec"><span class="cl-label">Comes back</span>\n        <span class="cl-hint">a new one appears, this often</span></div>\n      <div class="cl-chips">\n        ${REC_PERIODS.map(p => `<button class="chip chip-sm${rec.interval === p.n ? " on" : ""}" data-recper="${p.n}">${p.label}</button>`).join("")}\n      </div>\n      <div class="cl-row">\n        <span class="cl-label">First one</span>\n        <input type="date" id="cl-rec-anchor" class="cl-date"\n          title="The day it first appears — and the day of the month it uses from then on"\n          value="${escHtml(rec.anchor || "")}">\n        <span class="cl-label">Due</span>\n        <input type="date" id="cl-rec-due" class="cl-date"\n          title="Only the month and day are kept — the year is decided when it appears"\n          value="${escHtml(rec.dueMd ? recDueInputValue(rec) : "")}">\n        ${rec.dueMd ? '<button id="cl-rec-due-x" class="cl-x" title="No deadline">✕</button>' : ""}\n      </div>\n      <div class="cl-row">\n        <span class="cl-hint">${rec.dueMd ? `due ${escHtml(recDueLabel(rec.dueMd))}, in whichever year it appears` : "no deadline: it appears and waits to be decomposed"}</span>\n      </div>\n      <div class="cl-sec"><span class="cl-label">State</span>\n        <span class="cl-hint">paused: nothing new is seeded</span></div>\n      <div class="cl-row"><div class="seg">\n        <button class="${rec.active ? "on" : ""}" data-recact="1">Active</button>\n        <button class="${rec.active ? "" : "on"}" data-recact="0">Paused</button>\n      </div></div>\n      <div class="cl-row"><span class="cl-hint">Paused stops new ones being seeded.\n        Any already filed stay exactly where they are.</span></div>`;
  } else if (isProj) {
    middle = verb === "trash" ? '<div class="cl-donow">Not a real outcome. Deleting it splices its actions up one level.</div>' : `<div class="cl-sec"><span class="cl-label">Contexts</span>\n        <span class="cl-hint">every action under it inherits these</span></div>\n      <div class="cl-chips">\n        ${clarifyView.tagVocab.filter(t => !EST_TAGS.includes(t)).map(t => `<button class="chip chip-sm${clarifyView.tags.has(t) ? " on" : ""}" data-tag="${escHtml(t)}">${escHtml(t)}</button>`).join("")}\n        <input type="text" id="cl-tag-new" class="cl-chip-input" placeholder="+ new">\n      </div>\n      <div class="cl-row">\n        <span class="cl-label">Show on</span>\n        <input type="date" id="cl-show-date" class="cl-date"\n          title="Held back until this day — a date defers it, no date is active" value="${clarifyView.showDate}">\n        <span class="cl-label">Due</span>\n        <input type="date" id="cl-due" class="cl-date" title="Real deadlines only" value="${clarifyView.due}">\n      </div>`;
  } else if (verb === "delegate") {
    const custom = clarifyView.peopleNames.includes(clarifyView.who) ? "" : clarifyView.who;
    middle = `\n      <div class="cl-sec"><span class="cl-label">Waiting on</span><span class="cl-hint">who owns it now</span></div>\n      <div class="cl-chips">\n        ${clarifyView.peopleNames.map(nm => `<button class="chip chip-sm${clarifyView.who === nm ? " on" : ""}" data-who="${escHtml(nm)}">${escHtml(nm)}</button>`).join("")}\n        <input type="text" id="cl-who-custom" class="cl-chip-input" placeholder="+ someone" value="${escHtml(custom)}">\n      </div>\n      <div class="cl-row">\n        <span class="cl-pill cl-pill-static">Handed off ${(new Date).toLocaleDateString("en-US", {
      weekday: "short",
      day: "numeric",
      month: "short"
    })}</span>\n        <span class="cl-label">Chase</span>\n        <input type="date" id="cl-chase" class="cl-date" title="Optional — when to chase" value="${clarifyView.chase}">\n        <span class="cl-label">Due</span>\n        <input type="date" id="cl-due" class="cl-date" title="Real deadlines only" value="${clarifyView.due}">\n      </div>`;
  } else if (verb === "defer" || doProgress) {
    middle = `\n      ${doProgress ? doVariantChips() : ""}\n      <div class="cl-sec"><span class="cl-label">Contexts</span><span class="cl-hint">${clarifyView.tags.size} selected · pick any${handOffAvailable() ? " · hold pc/phone to send it there" : ""}</span></div>\n      <div class="cl-chips">\n        ${clarifyView.tagVocab.map(t => `<button class="chip chip-sm${clarifyView.tags.has(t) ? " on" : ""}" data-tag="${escHtml(t)}">${escHtml(t)}</button>`).join("")}\n        <input type="text" id="cl-tag-new" class="cl-chip-input" placeholder="+ new">\n      </div>\n      ${clarifyInherited().length ? `<div class="cl-row"><span class="cl-hint">from the project:\n        ${clarifyInherited().map(t => escHtml(t)).join(" · ")} — change them on the project itself</span></div>` : ""}\n      ${tpl ? "" : `<div class="cl-row">\n        ${doProgress ? "" : `<span class="cl-label">Show on</span>\n        <input type="date" id="cl-show-date" class="cl-date"\n          title="Date alone defers; adding a time places it into that day's schedule" value="${clarifyView.showDate}">\n        <input type="time" id="cl-show-time" class="cl-date" value="${clarifyView.showTime}" title="A time schedules it into that day">\n        ${clarifyView.showTime ? '<button id="cl-show-time-x" class="cl-x" title="Clear the time — date alone just defers">✕</button>' : ""}\n        ${clarifyView.showDateFrom === "sticky" ? '<button id="cl-show-date-x" class="cl-x" title="Carried over from the last item you deferred — tap to clear">✕ carried</button>' : ""}`}\n        <span class="cl-label">Due</span>\n        <input type="date" id="cl-due" class="cl-date" title="Real deadlines only" value="${clarifyView.due}">\n      </div>`}\n      <div class="cl-row">\n        <span class="cl-label">Project</span>\n        <button id="cl-proj" class="cl-pill${clarifyView.projectId ? " cl-pill-on" : ""}">${clarifyView.projectId ? escHtml(clarifyView.projectName) : "none"} ⌕</button>\n        ${clarifyView.projectId ? `<button id="cl-proj-notes-btn" class="cl-pill${clarifyView.projNotesOpen ? " cl-pill-on" : ""}"\n          title="The project's support material — saved to the project, not this item">✎</button>\n        <button id="cl-proj-chain" class="cl-pill"\n          title="Order this project's actions and set dependencies">⛓</button>\n        <button id="cl-proj-open" class="cl-pill"\n          title="Clarify the project itself — its outcome, its deadline, the contexts everything in it inherits">›</button>` : ""}\n      </div>\n      ${clarifyView.projNotesOpen && clarifyView.projectId ? `\n      ${mdFieldHtml("cl-notes", 'id="cl-proj-notes" rows="3"', ((state.projects || []).find(p => p.id === clarifyView.projectId) || {}).notes, `Support material for ${clarifyView.projectName}… markdown ok`)}` : ""}`;
  } else if (verb === "do") {
    middle = doVariantChips() + '<div class="cl-donow">Under two minutes — do it now. Filing marks it done.</div>';
  } else {
    middle = "";
  }
  if ((verb !== "do" || doProgress) && verb !== "trash") middle += clarifyAreaHtml();
  if (flowMode) middle = clarifyFlowsHtml();
  const next = clarifyView.queue[1];
  const ext = clarifyView.external;
  const notesHtml = (flowMode ? clarifyView.flow === "now" : verb === "do" && !doProgress || verb === "trash") ? "" : `\n    <div class="cl-sec"><span class="cl-label">Notes</span><span class="cl-hint">support material — optional</span></div>\n    ${mdFieldHtml("cl-notes", 'id="cl-notes" rows="2"', clarifyView.notes, "Links, thinking… markdown ok")}`;
  const acts = isProj && item ? ((state.projects || []).find(p => p.id === item.id) || {}).action_count : null;
  const timed = !!item && !clarifyView.single && !ext && !rec && !tpl;
  if (timed && clarifyView.clockFor !== item.id) {
    clarifyView.clockFor = item.id;
    clarifyView.clockStart = Date.now();
  }
  const fromList = item && item.from_item_id && !clarifyWindowApi() ? (clarifyView.refLists || []).find(l => (l.items || []).some(i => i.id === item.from_item_id)) : null;
  const left = timed ? clarifyClockLeft() : 0;
  sheet.innerHTML = `\n    ${timed ? `<div class="cl-timebar"><div id="cl-timebar-fill"\n      style="width:${left / CLARIFY_ITEM_SEC * 100}%"></div></div>` : ""}\n    <div class="cl-head">\n      <span class="cl-eyebrow">${rec ? "Recurring · project" : tpl ? "Occasion" : `Clarify${isProj ? " · project" : ""}`}</span>\n      <span class="cl-count">${rec ? escHtml(recPeriodLabel(rec.interval)) : tpl ? escHtml(clarifyView.forOccasion.name) : ext ? clarifyView.forProject ? "new action" : "outside the app" : `${n} of ${clarifyView.total}`}</span>\n      ${timed ? `<span id="cl-clock" class="cl-clock${left ? "" : " cl-clock-out"}">${clarifyClockText(left)}</span>` : ""}\n      <span class="cl-spacer"></span>\n      ${rec || tpl ? "" : `<span class="cl-hint">one at a time${TOUCH ? "" : " · esc / tap off"}</span>`}\n    </div>\n    ${rec ? `\n    <div class="cl-item">\n      <div class="cl-title">${escHtml(clarifyView.action || "An outcome that comes back")}</div>\n      <div class="cl-captured">a project is seeded on the day it comes round, with\n        these notes and this deadline — then you decompose it as you would any other</div>\n    </div>` : tpl ? `\n    <div class="cl-item">\n      <div class="cl-title">${item ? escHtml(item.content) : "A standing action"}</div>\n      <div class="cl-captured">every time an event matches this occasion, a copy of\n        this lands on that day — clarified exactly as you leave it here</div>\n    </div>` : ext && clarifyView.forProject ? `\n    <div class="cl-item">\n      <div class="cl-title">${escHtml(clarifyView.forProject.name)}</div>\n      <div class="cl-captured">a new next action, filed here as you write it</div>\n    </div>` : ext ? `\n    <div class="cl-item">\n      <div class="cl-title">Anything still in your head — or on it?</div>\n      <div class="cl-captured">sticky notes · emails · paper. Type the next physical action; the source stays where it is.</div>\n    </div>` : `\n    <div class="cl-item">\n      <div class="cl-title">${escHtml(item.content)}</div>\n      <div class="cl-captured">${isProj ? acts ? `${acts} next action${acts === 1 ? "" : "s"}` : '<span class="cl-proj-bad">no next action</span>' : `captured ${(item.captured_at || "").slice(0, 10)}`}</div>\n    </div>`}\n    ${fromList ? `<div class="cl-row"><button class="cl-pill" id="cl-from-list"\n      title="The list it was started from">From ${escHtml(fromList.name)} ›</button></div>` : ""}\n    ${isProj && !rec ? `<div class="cl-row">\n      <button class="cl-pill" id="cl-self-add">+ next action</button>\n      ${acts >= 2 ? '<button class="cl-pill" id="cl-self-chain">⛓ order them</button>' : ""}\n    </div>` : ""}\n    <div class="cl-sec"><span class="cl-q">${isProj ? "What's the outcome?" : "What's the next physical action?"}</span></div>\n    <div class="cl-action-wrap"><input type="text" id="cl-action" class="cl-action" value="${escHtml(clarifyView.action)}" autocomplete="off"${ext ? ' placeholder="e.g. Reply to Sam about the venue"' : ""}></div>\n    ${tpl || rec || flowMode ? "" : `<div class="cl-verbs">${isProj ? `${verbBtn("active", "Active", "A")}${verbBtn("defer", "Defer", "F")}${verbBtn("trash", "Trash", "⌫")}` : `${verbBtn("do", "Do now", "D")}${verbBtn("delegate", "Delegate", "G")}${verbBtn("defer", "Defer", "F")}`}</div>`}\n    ${middle}\n    ${notesHtml}\n    ${tpl || rec || flowMode ? "" : `<div class="cl-row cl-or">\n      <span class="cl-label">Or</span>\n      ${isProj ? "" : `<button class="cl-pill" id="cl-todo" title="File it as an action, available now">To-do <span class="cl-key">T</span></button>`}\n      ${ext || isProj ? "" : `<button class="cl-pill" id="cl-trash">Trash <span class="cl-key">⌫</span></button>`}\n      <button class="cl-pill" id="cl-someday">Someday <span class="cl-key">S</span></button>\n      <button class="cl-pill${clarifyView.refOpen ? " cl-pill-on" : ""}" id="cl-reference">Reference <span class="cl-key">R</span></button>\n    </div>`}\n    ${clarifyView.refOpen && !tpl && !rec ? clarifyRefHtml() : ""}\n    <div class="cl-foot">\n      <span class="cl-then">${rec ? `First one ${escHtml(rec.anchor || "—")}` : tpl ? `Every ${escHtml(clarifyView.forOccasion.name)}` : ext ? "Repeat until your head is empty" : next ? `Then: ${escHtml(next.content)}` : clarifyView.single ? "Then: back to the day" : "Then: anything outside the app"}</span>\n      ${tpl && item ? '<button id="cl-occ-del" class="cl-pill oc-del">Delete</button>' : ""}\n      ${rec && rec.id ? '<button id="cl-rec-del" class="cl-pill oc-del">Delete</button>' : ""}\n      ${flowMode && !ext ? item && clarifyView.trashArm === item.id ? `<button class="cl-pill oc-del" id="cl-trash">${projectHolds(item.id) ? "Delete with actions" : "Delete project"} <span class="cl-key">⌫</span></button>\n          ${projectHolds(item.id) ? '<button class="cl-pill" id="cl-trash-keep">Delete, keep actions</button>' : ""}` : '<button class="cl-pill" id="cl-trash">Trash <span class="cl-key">⌫</span></button>' : ""}\n      ${ext && !tpl ? '<button id="cl-ext-done" class="cl-pill">Done</button>' : ""}\n      <button id="cl-file">${rec ? rec.id ? `Save${ENTER_MARK}` : `Add it${ENTER_MARK}` : tpl ? item ? `Save${ENTER_MARK}` : `Add it${ENTER_MARK}` : flowMode && clarifyView.flow === "now" ? `Done${ENTER_MARK}` : ext ? `Add it${ENTER_MARK}` : `File it${ENTER_MARK}`}</button>\n    </div>`;
  clarifyClockRun();
  sheet.querySelectorAll("[data-dovar]").forEach(b => b.addEventListener("click", () => {
    clarifyView.doVariant = b.dataset.dovar;
    renderClarify();
  }));
  wireClarifyFlows(sheet);
  sheet.querySelectorAll(".cl-verb[data-verb]").forEach(b => b.addEventListener("click", () => {
    clarifyView.verb = b.dataset.verb;
    if (clarifyView.verb === "active") clarifyView.showDate = "";
    renderClarify();
  }));
  sheet.querySelector("#cl-action").addEventListener("input", e => {
    clarifyView.action = e.target.value;
  });
  sheet.querySelectorAll("[data-recper]").forEach(b => b.addEventListener("click", () => {
    clarifyView.forRecurring.interval = parseInt(b.dataset.recper);
    renderClarify();
  }));
  sheet.querySelectorAll("[data-recact]").forEach(b => b.addEventListener("click", () => {
    clarifyView.forRecurring.active = b.dataset.recact === "1";
    renderClarify();
  }));
  const recAnchor = sheet.querySelector("#cl-rec-anchor");
  if (recAnchor) recAnchor.addEventListener("change", e => {
    clarifyView.forRecurring.anchor = e.target.value;
    renderClarify();
  });
  const recDue = sheet.querySelector("#cl-rec-due");
  if (recDue) recDue.addEventListener("change", e => {
    clarifyView.forRecurring.dueMd = recMdFromDate(e.target.value);
    renderClarify();
  });
  const recDueX = sheet.querySelector("#cl-rec-due-x");
  if (recDueX) recDueX.addEventListener("click", () => {
    clarifyView.forRecurring.dueMd = "";
    renderClarify();
  });
  const recDel = sheet.querySelector("#cl-rec-del");
  if (recDel) recDel.addEventListener("click", () => {
    askHere(recDel, "Delete this recurring project? Any already seeded stay.", "Delete", async () => {
      await apiSend(`/api/recurring/${clarifyView.forRecurring.id}`, "DELETE");
      toast("Deleted");
      closeClarify();
    });
  });
  sheet.querySelectorAll(".chip[data-tag]").forEach(b => {
    b.addEventListener("click", () => {
      const t = b.dataset.tag;
      if (clarifyView.tags.has(t)) clarifyView.tags.delete(t); else {
        if (EST_TAGS.includes(t)) EST_TAGS.forEach(e => clarifyView.tags.delete(e));
        clarifyView.tags.add(t);
      }
      renderClarify();
    });
    if (DEVICE_TAGS.includes(b.dataset.tag)) {
      b.title = `Long-press or right-click to send this to the ${b.dataset.tag} inbox, unclarified`;
      b.addEventListener("contextmenu", e => {
        e.preventDefault();
        handOffToDevice(b.dataset.tag);
      });
    }
  });
  sheet.querySelectorAll(".chip[data-who]").forEach(b => b.addEventListener("click", () => {
    clarifyView.who = clarifyView.who === b.dataset.who ? "" : b.dataset.who;
    renderClarify();
  }));
  sheet.querySelectorAll(".chip[data-area]").forEach(b => {
    b.addEventListener("click", () => {
      const aid = parseInt(b.dataset.area);
      if (clarifyView.areaId === aid) {
        clarifyView.domainId = null;
        clarifyView.areaId = null;
      } else {
        clarifyView.areaId = aid;
        clarifyView.domainId = null;
        clarifyShowPick({
          area: aid
        });
      }
      renderClarify();
    });
  });
  const whoCustom = sheet.querySelector("#cl-who-custom");
  if (whoCustom) whoCustom.addEventListener("input", e => {
    clarifyView.who = e.target.value;
  });
  const tagNew = sheet.querySelector("#cl-tag-new");
  if (tagNew) tagNew.addEventListener("keydown", e => {
    if (e.key !== "Enter") return;
    e.stopPropagation();
    const t = tagNew.value.trim().toLowerCase().replace(/^#/, "");
    if (!t) return;
    if (!clarifyView.tagVocab.includes(t)) clarifyView.tagVocab.push(t);
    clarifyView.tagVocab.sort();
    clarifyView.tags.add(t);
    renderClarify();
  });
  const showDate = sheet.querySelector("#cl-show-date");
  if (showDate) showDate.addEventListener("change", e => {
    clarifyView.showDate = e.target.value;
    clarifyView.calPick = "";
    clarifyView.calAnchor = null;
    if (clarifyView.project && !clarifyFlowMode() && !clarifyView.forRecurring) {
      clarifyView.verb = e.target.value ? "defer" : "active";
      renderClarify();
      return;
    }
    if (clarifyView.showDateFrom) {
      clarifyView.showDateFrom = "";
      renderClarify();
    }
  });
  const showDateX = sheet.querySelector("#cl-show-date-x");
  if (showDateX) showDateX.addEventListener("click", () => {
    clarifyView.showDate = "";
    clarifyView.showDateFrom = "";
    renderClarify();
  });
  const showTime = sheet.querySelector("#cl-show-time");
  if (showTime) showTime.addEventListener("change", e => {
    clarifyView.showTime = e.target.value;
    clarifyView.calPick = "";
    clarifyView.calAnchor = null;
    if (e.target.value && !clarifyView.showDate) clarifyView.showDate = wallDay();
    renderClarify();
  });
  const showTimeX = sheet.querySelector("#cl-show-time-x");
  if (showTimeX) showTimeX.addEventListener("click", () => {
    clarifyView.showTime = "";
    clarifyView.calPick = "";
    clarifyView.calAnchor = null;
    renderClarify();
  });
  const chase = sheet.querySelector("#cl-chase");
  if (chase) chase.addEventListener("change", e => {
    clarifyView.chase = e.target.value;
  });
  const due = sheet.querySelector("#cl-due");
  if (due) due.addEventListener("change", e => {
    clarifyView.due = e.target.value;
  });
  const proj = sheet.querySelector("#cl-proj");
  if (proj) proj.addEventListener("click", () => {
    clarifyView.projSearch = "";
    renderClarify();
  });
  const selfChain = sheet.querySelector("#cl-self-chain");
  if (selfChain) selfChain.addEventListener("click", async () => {
    await openComposeFor({
      id: item.id,
      content: item.content,
      area_id: item.area_id
    }, "pick");
  });
  const selfAdd = sheet.querySelector("#cl-self-add");
  if (selfAdd) selfAdd.addEventListener("click", () => openClarifyNewAction(item, clarifyView.after));
  const projOpen = sheet.querySelector("#cl-proj-open");
  if (projOpen) projOpen.addEventListener("click", async () => {
    const proj = (state.projects || []).find(x => x.id === clarifyView.projectId);
    if (!proj) return;
    const snap = clarifySnapshot();
    await openClarifyForItem(proj, async () => {
      state.projects = await fetch("/api/projects").then(r => r.json()).catch(() => state.projects);
      clarifyRestore(snap);
      const again = (state.projects || []).find(x => x.id === clarifyView.projectId);
      if (again) clarifyView.projectName = again.content;
      renderClarify();
    });
  });
  const chainBtn = sheet.querySelector("#cl-proj-chain");
  if (chainBtn) chainBtn.addEventListener("click", async () => {
    const p = (state.projects || []).find(x => x.id === clarifyView.projectId);
    if (p) await openComposeFor(p, "pick");
  });
  const notesTa = sheet.querySelector("#cl-notes");
  if (notesTa) {
    notesTa.addEventListener("input", e => {
      clarifyView.notes = e.target.value;
      autoGrowNotes(notesTa);
    });
    wireMdField(notesTa);
    autoGrowNotes(notesTa);
  }
  const pnBtn = sheet.querySelector("#cl-proj-notes-btn");
  if (pnBtn) pnBtn.addEventListener("click", () => {
    clarifyView.projNotesOpen = !clarifyView.projNotesOpen;
    renderClarify();
    if (clarifyView.projNotesOpen) sheet.querySelector("#cl-proj-notes")?.focus();
  });
  const pnTa = sheet.querySelector("#cl-proj-notes");
  if (pnTa) {
    wireMdField(pnTa);
    let pnUndoPushed = false;
    const pnFlush = wireNotesAutosave(pnTa, async value => {
      const target = (state.projects || []).find(p => p.id === clarifyView.projectId);
      if (!target || value === (target.notes || "")) return;
      if (!pnUndoPushed) {
        pnUndoPushed = true;
        undoablePatch(target, [ "notes" ], `edited notes on "${target.content}"`);
      }
      await patchInboxItem(target.id, {
        notes: value
      });
      target.notes = value;
    });
    pnTa.addEventListener("blur", pnFlush);
    pnTa.addEventListener("keydown", e => {
      if (e.key === "Escape") {
        e.stopPropagation();
        pnFlush();
        clarifyView.projNotesOpen = false;
        renderClarify();
      }
    });
  }
  const trash = sheet.querySelector("#cl-trash");
  if (trash) trash.addEventListener("click", () => fileClarify("trash"));
  const trashKeep = sheet.querySelector("#cl-trash-keep");
  if (trashKeep) trashKeep.addEventListener("click", () => fileClarify("trash", null, true));
  const todo = sheet.querySelector("#cl-todo");
  if (todo) todo.addEventListener("click", () => fileClarify("todo"));
  const someday = sheet.querySelector("#cl-someday");
  if (someday) someday.addEventListener("click", () => fileClarify("someday"));
  const reference = sheet.querySelector("#cl-reference");
  if (reference) reference.addEventListener("click", clarifyToggleRef);
  const occDel = sheet.querySelector("#cl-occ-del");
  if (occDel) occDel.addEventListener("click", async () => {
    await apiSend(`/api/occasions/items/${item.id}`, "DELETE");
    const back = clarifyView.after;
    closeClarify();
    if (back) back();
  });
  wireClarifyRef(sheet);
  sheet.querySelector("#cl-file").addEventListener("click", clarifyFile);
  const extDone = sheet.querySelector("#cl-ext-done");
  if (extDone) extDone.addEventListener("click", closeClarify);
}

function relScore(a, b) {
  const words = s => new Set(s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(w => w.length > 2));
  const wa = words(a), wb = words(b);
  let overlap = 0;
  wa.forEach(w => {
    if (wb.has(w)) overlap++;
  });
  const grams = s => {
    const g = new Set;
    const t = s.toLowerCase();
    for (let i = 0; i < t.length - 1; i++) g.add(t.slice(i, i + 2));
    return g;
  };
  const ga = grams(a), gb = grams(b);
  let inter = 0;
  ga.forEach(x => {
    if (gb.has(x)) inter++;
  });
  const dice = ga.size + gb.size ? 2 * inter / (ga.size + gb.size) : 0;
  return overlap * 2 + dice;
}

function renderClarifyProjSearch(sheet, item) {
  const q = (clarifyView.projSearch || "").toLowerCase();
  const matches = state.projects.filter(p => !q || p.content.toLowerCase().includes(q));
  const active = matches.filter(p => p.status !== "on_hold");
  const dormant = matches.filter(p => p.status === "on_hold");
  const byArea = {};
  active.forEach(p => {
    const k = p.area_name || "—";
    (byArea[k] = byArea[k] || []).push(p);
  });
  const seed = clarifyView.action.trim() || item && item.content || "";
  const best = !q && seed ? state.projects.filter(p => p.status !== "on_hold").map(p => [ relScore(seed, p.content), p ]).filter(([s]) => s >= .5).sort((x, y) => y[0] - x[0]).slice(0, 3).map(([, p]) => p) : [];
  const countMeta = p => p.action_count ? `${p.action_count} action${p.action_count === 1 ? "" : "s"}` : "no next action";
  const bestHtml = best.length ? `\n    <div class="cl-proj-group">Closest matches</div>\n    ${best.map(p => `\n      <button class="cl-proj-row" data-proj="${p.id}">\n        <span class="cl-proj-name">${escHtml(p.content)}</span>\n        <span class="cl-proj-meta${p.action_count ? "" : " cl-proj-bad"}">${escHtml(p.area_name || "—")} · ${countMeta(p)}</span>\n      </button>`).join("")}` : "";
  const bestIds = new Set(best.map(p => p.id));
  const recent = !q ? recentList("project").map(id => state.projects.find(p => p.id === id)).filter(p => p && p.status !== "on_hold" && !bestIds.has(p.id)).slice(0, 4) : [];
  const recentHtml = recent.length ? `\n    <div class="cl-proj-group">Recently used</div>\n    ${recent.map(p => `\n      <button class="cl-proj-row" data-proj="${p.id}">\n        <span class="cl-proj-name">${escHtml(p.content)}</span>\n        <span class="cl-proj-meta${p.action_count ? "" : " cl-proj-bad"}">${escHtml(p.area_name || "—")} · ${countMeta(p)}</span>\n      </button>`).join("")}` : "";
  const rows = Object.keys(byArea).sort().map(area => `\n    <div class="cl-proj-group">${escHtml(area)} · ${byArea[area].length} open</div>\n    ${byArea[area].map(p => `\n      <button class="cl-proj-row" data-proj="${p.id}">\n        <span class="cl-proj-name">${escHtml(p.content)}</span>\n        <span class="cl-proj-meta${p.action_count ? "" : " cl-proj-bad"}">${p.action_count ? `${p.action_count} action${p.action_count === 1 ? "" : "s"}` : "no next action"}</span>\n      </button>`).join("")}`).join("");
  const dorm = dormant.length ? `\n    <div class="cl-proj-group">Someday / maybe</div>\n    ${dormant.map(p => `\n      <button class="cl-proj-row" data-proj="${p.id}">\n        <span class="cl-proj-name cl-proj-dormant">${escHtml(p.content)}</span>\n        <span class="cl-proj-meta">dormant · ${countMeta(p)}</span>\n      </button>`).join("")}` : "";
  sheet.innerHTML = `\n    <div class="cl-head">\n      <span class="cl-eyebrow">Clarify · project</span>\n      <span class="cl-spacer"></span>\n      <span class="cl-hint">esc to go back</span>\n    </div>\n    <div class="cl-item">\n      <div class="cl-proj-for">${escHtml(clarifyView.action.trim() || item && item.content || "")}</div>\n      <div class="cl-captured">Which open loop does this belong to?</div>\n    </div>\n    <div class="cl-action-wrap cl-proj-search">\n      <input type="text" id="cl-proj-q" class="cl-action" placeholder="⌕ filter, or name a new project" value="${escHtml(clarifyView.projSearch || "")}" autocomplete="off">\n      <span class="cl-hint">${matches.length} of ${state.projects.length}</span>\n    </div>\n    ${q ? `<button class="cl-proj-row cl-proj-new" id="cl-proj-new">\n      <span>+ New project — "${escHtml(clarifyView.projSearch)}"</span><span class="cl-key">⏎</span>\n    </button>` : `<button class="cl-proj-row cl-proj-new cl-proj-new-empty" id="cl-proj-new-hint">\n      <span>+ New project — name it above</span>\n    </button>`}\n    <div class="cl-proj-list">${bestHtml}${recentHtml}${rows}${dorm}</div>\n    <button class="cl-proj-row" id="cl-proj-none">No project — file as a standalone action</button>`;
  const input = sheet.querySelector("#cl-proj-q");
  input.addEventListener("input", e => {
    clarifyView.projSearch = e.target.value;
    preserveCaret("cl-proj-q", renderClarify);
  });
  input.addEventListener("keydown", async e => {
    if (e.key !== "Enter") return;
    e.stopPropagation();
    const nq = input.value.trim();
    if (!nq) return;
    await clarifyCreateProject(nq);
  });
  const newBtn = sheet.querySelector("#cl-proj-new");
  if (newBtn) newBtn.addEventListener("click", () => clarifyCreateProject(clarifyView.projSearch.trim()));
  const newHint = sheet.querySelector("#cl-proj-new-hint");
  if (newHint) newHint.addEventListener("click", () => input.focus());
  sheet.querySelectorAll(".cl-proj-row[data-proj]").forEach(b => b.addEventListener("click", async () => {
    const p = state.projects.find(x => x.id === parseInt(b.dataset.proj));
    recentBump("project", p.id);
    clarifyView.projectId = p.id;
    clarifyView.projectName = p.content;
    clarifyView.projSearch = null;
    clarifyView.areaId = p.area_id || null;
    clarifyView.domainId = p.area_id ? null : p.domain_id || null;
    clarifyShowPick({
      projectId: p.id
    });
    renderClarify();
  }));
  sheet.querySelector("#cl-proj-none").addEventListener("click", () => {
    clarifyView.projectId = null;
    clarifyView.projectName = "";
    clarifyView.projSearch = null;
    renderClarify();
  });
}

async function clarifyCreateProject(name) {
  if (!name) return;
  const p = await apiSend("/api/projects", "POST", {
    content: name,
    ...clarifyFiling()
  }).then(r => r.json());
  state.projects = await fetch("/api/projects").then(r => r.json());
  recentBump("project", p.id);
  clarifyView.projectId = p.id;
  clarifyView.projectName = p.content;
  clarifyView.projSearch = null;
  pushUndo(`new project "${p.content}"`, async () => {
    await apiSend(`/api/inbox/${p.id}`, "DELETE");
    if (clarifyView.projectId === p.id) {
      clarifyView.projectId = null;
      clarifyView.projectName = "";
    }
    await refreshAfterUndo();
  });
  renderClarify();
}

async function openComposeFor(project, origin) {
  clarifyView.compose = {
    id: project.id,
    name: project.content,
    areaId: project.area_id || clarifyView.areaId || state.activeAreaId,
    actions: [],
    arm: null,
    origin: origin
  };
  await refreshCompose();
}

async function refreshCompose() {
  if (!clarifyView.compose) return;
  const all = await apiGet("/api/map", []);
  clarifyView.compose.actions = all.filter(i => i.project_id === clarifyView.compose.id && i.kind !== "project");
  renderClarify();
}

function renderClarifyCompose(sheet) {
  const c = clarifyView.compose;
  const nums = chainNumbers(c.actions);
  const byId = {};
  c.actions.forEach(a => {
    byId[a.id] = a;
  });
  sheet.innerHTML = `\n    <div class="cl-head">\n      <span class="cl-eyebrow">Clarify · breaking down</span>\n      <span class="cl-spacer"></span>\n      <span class="cl-hint">esc when you're done</span>\n    </div>\n    <div class="cl-item">\n      <div class="cl-proj-for">${escHtml(c.name)}</div>\n      <div class="cl-captured">${c.origin === "pick" ? "Order what is already here, then keep clarifying — this item joins the project when you file it." : "What has to happen? Add the actions, then say which waits on which."}</div>\n    </div>\n    <div class="cl-sec"><span class="cl-label">Actions</span>\n      <span class="cl-hint">${c.arm != null ? "now tap the action it comes AFTER" : "drag one onto the one it comes after"}</span></div>\n    <div class="cl-chain">\n      ${c.actions.map(a => `\n        <div class="cl-chain-row${c.arm === a.id ? " cl-chain-armed" : ""}"\n          draggable="true" data-id="${a.id}">\n          ${nums[a.id] ? `<span class="cl-chain-n">[${nums[a.id]}]</span>` : '<span class="cl-chain-n cl-chain-free"></span>'}\n          <span class="cl-chain-text">${escHtml(a.content)}</span>\n          <span class="cl-chain-tags">${(a.tags || "").split(" ").filter(Boolean).map(t => `<span class="map-tag">${escHtml(t)}</span>`).join("")}${dueOf(a) ? dueChip(a, "badge") : ""}</span>\n          ${a.after_id ? `<button class="cl-chain-x" data-id="${a.id}"\n            title="Unchain — it stops waiting on ${escHtml((byId[a.after_id] || {}).content || "that")}">✕</button>` : ""}\n          <button class="cl-chain-go" data-go="${a.id}"\n            title="Clarify this action — contexts, due, show-on, notes">›</button>\n        </div>`).join("") || emptyHtml("No actions yet — type the first one below.")}\n    </div>\n    <div class="cl-action-wrap">\n      <input type="text" id="cl-compose-add" class="cl-action"\n        placeholder="+ add an action…" autocomplete="off">\n    </div>\n    <div class="cl-row">\n      <button class="cl-pill cl-pill-on" id="cl-compose-done">${c.origin === "pick" ? "Back to clarify" : "Done"}<span class="cl-key">⏎⏎</span></button>\n    </div>`;
  sheet.querySelectorAll(".cl-chain-go").forEach(btn => {
    btn.addEventListener("click", e => {
      e.stopPropagation();
      const action = byId[btn.dataset.go];
      if (!action) return;
      const saved = {
        id: c.id,
        name: c.name,
        areaId: c.areaId
      };
      openClarifyForItem(action, async () => {
        clarifyView.compose = {
          ...saved,
          actions: [],
          arm: null
        };
        clarifyView.open = true;
        clarifyView.single = false;
        showSheet("clarify-sheet");
        document.getElementById("engage-body").classList.add("eg-dimmed");
        await refreshCompose();
      });
    });
  });
  const add = sheet.querySelector("#cl-compose-add");
  add.addEventListener("keydown", async e => {
    if (e.key !== "Enter") return;
    e.stopPropagation();
    const raw = add.value.trim();
    if (!raw) {
      closeCompose();
      return;
    }
    add.value = "";
    const {content: content, tags: tags} = parseTags(raw);
    const created = await apiSend("/api/inbox", "POST", {
      content: content,
      status: "active",
      area_id: c.areaId,
      project_id: c.id,
      tags: tags.join(" ")
    }).then(r => r.json());
    pushUndo(`added "${content}"`, async () => {
      await apiSend(`/api/inbox/${created.id}`, "DELETE");
      await refreshAfterUndo();
      if (clarifyView.compose) await refreshCompose();
    });
    await refreshCompose();
    document.getElementById("cl-compose-add").focus();
  });
  add.focus();
  const link = async (fromId, toId) => {
    if (fromId === toId) return;
    const it = byId[fromId];
    if (!it) return;
    let cur = byId[toId];
    const seen = new Set;
    while (cur && cur.after_id && !seen.has(cur.id)) {
      if (cur.after_id === fromId) {
        toast("That would make a loop");
        return;
      }
      seen.add(cur.id);
      cur = byId[cur.after_id];
    }
    undoablePatch(it, [ "after_id" ], `chained "${it.content}"`);
    await apiSend(`/api/inbox/${fromId}`, "PATCH", {
      after_id: toId
    });
    c.arm = null;
    await refreshCompose();
  };
  sheet.querySelectorAll(".cl-chain-row").forEach(rw => {
    const id = parseInt(rw.dataset.id);
    rw.addEventListener("dragstart", e => {
      e.dataTransfer.setData("text/plain", String(id));
      e.dataTransfer.effectAllowed = "link";
    });
    rw.addEventListener("dragover", e => e.preventDefault());
    rw.addEventListener("drop", e => {
      e.preventDefault();
      const from = parseInt(e.dataTransfer.getData("text/plain"));
      if (from) link(from, id);
    });
    rw.addEventListener("click", e => {
      if (e.target.classList.contains("cl-chain-x")) return;
      if (c.arm == null || c.arm === id) {
        c.arm = c.arm === id ? null : id;
        renderClarify();
      } else link(c.arm, id);
    });
  });
  sheet.querySelectorAll(".cl-chain-x").forEach(b => b.addEventListener("click", async () => {
    const id = parseInt(b.dataset.id);
    const it = byId[id];
    undoablePatch(it, [ "after_id" ], `unchained "${it.content}"`);
    await apiSend(`/api/inbox/${id}`, "PATCH", {
      after_id: null
    });
    await refreshCompose();
  }));
  sheet.querySelector("#cl-compose-done").addEventListener("click", closeCompose);
}

function closeCompose() {
  const origin = clarifyView.compose && clarifyView.compose.origin;
  clarifyView.compose = null;
  clarifyView.projSearch = null;
  if (origin === "pick") {
    renderClarify();
    return;
  }
  if (clarifyView.single) {
    closeClarify();
    return;
  }
  if (clarifyView.queue.length) clarifyResetItem(); else {
    clarifyView.external = true;
    clarifyResetItem();
  }
  renderClarify();
  refreshEngage();
}

document.addEventListener("keydown", e => {
  const here = clarifyView.open && clarifyView.picking;
  if (!(here || !clarifyView.open && stripPick) || typingIn(e.target)) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const f = CLARIFY_FLOWS.find(x => x.k.toLowerCase() === e.key.toLowerCase());
  if (!f && e.key !== "Enter" && e.key !== "Backspace") return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (here) clarifyPickKey(e.key); else stripTell({
    key: e.key
  });
}, true);

function clarifyPickKey(key) {
  const f = CLARIFY_FLOWS.find(x => x.k.toLowerCase() === key.toLowerCase());
  if (f) setClarifyFlow(f.key); else if (key === "Enter") clarifyFile(); else if (key === "Backspace" && !clarifyView.external) fileClarify("trash");
}

document.addEventListener("keydown", e => {
  if (!clarifyView.open) return;
  const typing = e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA");
  if (clarifyView.picking && !(typing && e.key === "Enter")) return;
  if (clarifyView.projSearch != null || clarifyView.compose) return;
  if (e.key === "Enter") {
    if (e.target && e.target.tagName === "TEXTAREA") return;
    e.preventDefault();
    clarifyFile();
    return;
  }
  if (typing) return;
  if (clarifyView.forOccasion) return;
  const k = e.key.toLowerCase();
  if (clarifyFlowMode()) {
    const f = CLARIFY_FLOWS.find(x => x.k.toLowerCase() === k);
    if (f && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      setClarifyFlow(f.key);
    } else if (e.key === "Backspace" && !clarifyView.external) {
      e.preventDefault();
      fileClarify("trash");
    }
    return;
  }
  if (clarifyView.project && !clarifyView.external) {
    if (k === "a") {
      clarifyView.verb = "active";
      clarifyView.showDate = "";
      renderClarify();
    } else if (k === "f") {
      clarifyView.verb = "defer";
      renderClarify();
    } else if (e.key === "Backspace") {
      e.preventDefault();
      clarifyView.verb = "trash";
      renderClarify();
    } else if (k === "s") {
      fileClarify("someday");
    } else if (k === "r") clarifyToggleRef();
    return;
  }
  if (k === "d") {
    clarifyView.verb = "do";
    clarifyView.doVariant = "done";
    renderClarify();
  } else if (k === "i") {
    clarifyView.verb = "do";
    clarifyView.doVariant = "progress";
    renderClarify();
  } else if (k === "g") {
    clarifyView.verb = "delegate";
    renderClarify();
  } else if (k === "f") {
    clarifyView.verb = "defer";
    renderClarify();
  } else if (k === "s") {
    fileClarify("someday");
  } else if (k === "t") {
    fileClarify("todo");
  } else if (k === "r") clarifyToggleRef(); else if (e.key === "Backspace") {
    e.preventDefault();
    fileClarify("trash");
  }
});
