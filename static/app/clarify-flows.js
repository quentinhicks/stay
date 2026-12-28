const CLARIFY_FLOWS = [ {
  key: "now",
  name: "Do now",
  k: "N"
}, {
  key: "todo",
  name: "To-do",
  k: "T"
}, {
  key: "project",
  name: "Project",
  k: "P",
  route: () => "map",
  what: "a project",
  tip: "Click a project or an area on the page"
}, {
  key: "calendar",
  name: "Calendar",
  k: "C",
  what: "a block, an event or a time",
  route: () => calWantedView() === "week" ? "calendar/week" : "calendar",
  tip: "Ctrl-click a block, an event, a grouping or an empty time"
}, {
  key: "list",
  name: "List",
  k: "L",
  route: () => "lists",
  what: "a list or document",
  tip: "Click a list or document on the page, or press Ctrl+L and type its name"
} ];

function clarifyFlowMode() {
  return !clarifyView.forRecurring && !clarifyView.forOccasion;
}

function clarifyOnProjects() {
  return clarifyFlowMode() && clarifyView.flow === "project" ? 1 : 0;
}

function clarifyPickLoose(areaId) {
  clarifyView.projectId = null;
  clarifyView.projectName = "";
  if (areaId !== undefined) clarifyView.areaId = areaId;
}

function clarifyFlowDest(key) {
  if (key === "now") return "mark done";
  if (key === "todo") return "to-do list";
  if (key === "project") {
    if (clarifyView.projectId) return clarifyView.projectName || "";
    const a = clarifyView.areaId && (state.areas || []).find(x => x.id === clarifyView.areaId);
    return `No project · ${a ? a.name : "no area"}`;
  }
  if (key === "calendar") return clarifyView.calPick || "";
  return clarifyView.refPick ? clarifyView.refPick.label : "";
}

function clarifyHasPick() {
  const flow = clarifyView.flow;
  if (flow === "project") return !!(clarifyView.projectId || clarifyView.areaId);
  if (flow === "calendar") return !!clarifyView.calPick;
  return flow === "list" && !!clarifyView.refPick;
}

function clarifyUnpick() {
  const flow = clarifyView.flow;
  if (flow === "project") clarifyPickLoose(null); else if (flow === "calendar") clarifyDropCalPick(); else {
    clarifyView.refPick = null;
    clarifyListClear();
  }
  clarifyPicked();
}

function clarifyDropCalPick() {
  clarifyView.showDate = "";
  clarifyView.showTime = "";
  clarifyView.calPick = "";
  clarifyView.calAnchor = null;
  clarifyView.groupPick = null;
}

function clarifyFlowsHtml() {
  const flow = clarifyView.flow;
  const rows = CLARIFY_FLOWS.map(f => {
    const on = flow === f.key;
    return `<div class="cl-flow-row"><button class="cl-flow${on ? " cl-flow-on" : ""}" data-flow="${f.key}"${f.tip && !TOUCH ? ` title="${escHtml(f.tip)}"` : ""}>\n      <span class="cl-key">${f.k}</span><span class="cl-flow-name">${f.name}</span>\n      <span class="cl-flow-dest">${on ? escHtml(clarifyFlowDest(f.key) + (clarifyView.pickCarried ? " · carried" : "")) : ""}</span></button>${on && clarifyHasPick() ? '<button id="cl-unpick" class="cl-x" title="Pick nothing" aria-label="Pick nothing">✕</button>' : ""}</div>`;
  }).join("");
  const dates = flow !== "project" ? "" : `\n    <div class="cl-dates">\n      <div class="cl-when"><span class="cl-label">Show on</span>\n        ${clarifyView.showDateFrom === "sticky" ? '<button id="cl-show-date-x" class="cl-x" title="Carried over from the last item — tap to clear">✕ carried</button>' : ""}\n        <input type="date" id="cl-show-date" class="cl-date" aria-label="Show on" title="Held back until this day" value="${clarifyView.showDate}"></div>\n      <div class="cl-when"><span class="cl-label">Due</span>\n        <input type="date" id="cl-due" class="cl-date" aria-label="Due" title="Real deadlines only" value="${clarifyView.due}"></div>\n    </div>`;
  return `<div class="cl-flows">${rows}</div>${dates}${flow === "list" && clarifyView.listNamed ? clarifyListHtml() : ""}`;
}

function clarifyWordsHtml(item) {
  const ext = clarifyView.external;
  const ask = !ext ? item.content : "Anything still in your head, or on it?";
  return `<div class="cl-item">\n      <textarea id="cl-action" class="cl-words" rows="1" aria-label="What it is" autocomplete="off"\n        placeholder="${escHtml(ask)}">${escHtml(clarifyView.action)}</textarea>\n      <div class="cl-captured">${!ext ? `captured ${(item.captured_at || "").slice(0, 10)}<span id="cl-was">${escHtml(clarifyWasText(item))}</span>` : "sticky notes · emails · paper"}</div>\n    </div>\n    ${mdFieldHtml("cl-notes", 'id="cl-notes" rows="2" aria-label="Details"', clarifyView.notes, "Details")}`;
}

function clarifyWasText(item) {
  const now = clarifyView.action.trim();
  return now && now !== item.content ? ` · “${item.content}”` : "";
}

function wireClarifyWords(sheet) {
  const words = sheet.querySelector("textarea#cl-action");
  if (!words) return;
  const was = sheet.querySelector("#cl-was");
  words.addEventListener("input", () => {
    if (/[\r\n]/.test(words.value)) {
      const at = words.selectionEnd;
      words.value = words.value.replace(/\r?\n|\r/g, " ");
      words.setSelectionRange(at, at);
    }
    clarifyView.action = words.value;
    if (was) was.textContent = clarifyWasText(clarifyView.queue[0]);
    autoGrowNotes(words);
  });
  autoGrowNotes(words);
}

function clarifyAreaHtml() {
  const shown = state.areas.filter(a => a.active || a.id === clarifyView.areaId);
  return `\n      <div class="cl-sec"><span class="cl-label">Filing to</span>\n        <span class="cl-hint">${clarifyView.areaId ? "tap again to clear" : "nothing in particular"}</span></div>\n      ${shown.length ? `<div class="cl-chips">\n        ${shown.map(a => `<button class="chip chip-sm${a.id === clarifyView.areaId ? " on" : ""}"\n           data-area="${a.id}">${escHtml(a.name)}</button>`).join("")}\n      </div>` : ""}`;
}

function wireClarifyFlows(sheet) {
  const from = sheet.querySelector("#cl-from-list");
  if (from) from.addEventListener("click", async () => {
    const l = clarifyView.refLists.find(x => x.items.some(i => i.id === clarifyView.queue[0].from_item_id));
    closeClarify();
    await goRoute(`lists/${l.id}`, true);
  });
  sheet.querySelectorAll("[data-flow]").forEach(b => b.addEventListener("click", () => setClarifyFlow(b.dataset.flow)));
  const unpick = sheet.querySelector("#cl-unpick");
  if (unpick) unpick.addEventListener("click", clarifyUnpick);
  const close = sheet.querySelector("#cl-close");
  if (close) close.addEventListener("click", closeClarify);
  wireClarifyWords(sheet);
  wireClarifyList(sheet);
}

const CLARIFY_LIST_SHOWN = 6;

function clarifyListMatches(lists, query) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const words = q.split(/\s+/);
  const rank = name => {
    if (name === q) return 0;
    if (name.startsWith(q)) return 1;
    if (name.split(/[^\p{L}\p{N}]+/u).some(w => w.startsWith(words[0]))) return 2;
    return name.includes(words[0]) ? 3 : 4;
  };
  return lists.filter(l => l.kind !== "dir").map(l => ({
    l: l,
    name: l.name.toLowerCase(),
    path: refPath(lists, l.parent_id)
  })).filter(m => words.every(w => m.name.includes(w) || m.path.toLowerCase().includes(w))).map(m => ({
    ...m,
    rank: rank(m.name)
  })).sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name, undefined, {
    numeric: true,
    sensitivity: "base"
  }));
}

function clarifyListClear() {
  clarifyView.listNamed = false;
  clarifyView.listQ = "";
  clarifyView.listAt = 0;
  clarifyView.listBase = null;
}

function clarifyListHtml() {
  const q = clarifyView.listQ;
  const found = clarifyListMatches(clarifyView.refLists || [], q);
  const rows = found.slice(0, CLARIFY_LIST_SHOWN).map((m, i) => `\n    <button class="cl-proj-row${i === clarifyView.listAt ? " cl-list-on" : ""}" data-list-at="${i}">\n      <span class="cl-proj-name">${escHtml(m.l.name)}</span>\n      <span class="cl-proj-meta">${escHtml(m.path)} · ${REF_KIND_WORD[m.l.kind]}</span>\n    </button>`).join("");
  const more = found.length - CLARIFY_LIST_SHOWN;
  return `<div class="cl-action-wrap">\n      <input type="text" id="cl-list-q" class="cl-action" placeholder="Type a list’s name" title="Ctrl+L"\n        aria-label="Find a list or document by name" value="${escHtml(q)}" autocomplete="off">\n    </div>${rows}${!q.trim() || found.length && more <= 0 ? "" : `\n    <div class="cl-row"><span class="cl-hint">${found.length ? `${more} more · keep typing` : "No list or document by that name"}</span></div>`}`;
}

function clarifyListType(q, at) {
  if (q.trim() && !clarifyView.listBase) {
    clarifyView.listBase = {
      pick: clarifyView.refPick,
      carried: clarifyView.pickCarried
    };
  }
  clarifyView.listQ = q;
  const shown = clarifyListMatches(clarifyView.refLists || [], q).slice(0, CLARIFY_LIST_SHOWN);
  clarifyView.listAt = shown.length ? (at + shown.length) % shown.length : 0;
  if (q.trim()) {
    const m = shown[clarifyView.listAt];
    clarifyView.refPick = m ? {
      kind: m.l.kind,
      id: m.l.id,
      label: m.l.name
    } : null;
    clarifyView.pickCarried = false;
  } else if (clarifyView.listBase) {
    clarifyView.refPick = clarifyView.listBase.pick;
    clarifyView.pickCarried = clarifyView.listBase.carried;
    clarifyView.listBase = null;
  }
  preserveCaret("cl-list-q", renderClarify);
}

function wireClarifyList(sheet) {
  const input = sheet.querySelector("#cl-list-q");
  if (!input) return;
  input.addEventListener("input", () => clarifyListType(input.value, 0));
  input.addEventListener("keydown", e => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    clarifyListType(input.value, clarifyView.listAt + (e.key === "ArrowDown" ? 1 : -1));
  });
  sheet.querySelectorAll("[data-list-at]").forEach(b => b.addEventListener("click", () => {
    clarifyListType(clarifyView.listQ, parseInt(b.dataset.listAt));
    clarifyListFocus();
  }));
}

function clarifyListFocus() {
  const input = document.getElementById("cl-list-q");
  if (input) {
    input.focus();
    input.select();
  }
}

document.addEventListener("keydown", async e => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "l") return;
  if (!clarifyView.open || !clarifyFlowMode() || clarifyView.filing || clarifyView.projSearch != null || clarifyView.compose) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  const pk = clarifyView.picking;
  clarifyView.listNamed = true;
  if (!pk || pk.flow !== "list") setClarifyFlow("list", true); else if (pk.hidden) clarifyPicked(); else if (!document.getElementById("cl-list-q")) renderClarify();
  clarifyListFocus();
  const lists = await apiGet("/api/ref", clarifyView.refLists);
  if (!clarifyView.open || !Array.isArray(lists)) return;
  clarifyView.refLists = lists;
  if (clarifyView.flow === "list" && clarifyView.listQ.trim() && !clarifyView.filing) {
    clarifyListType(clarifyView.listQ, clarifyView.listAt);
  }
}, true);

async function setClarifyFlow(key, typed) {
  const prev = clarifyView.flow;
  clarifyView.flow = key;
  if (prev !== key) {
    if (prev === "calendar") clarifyDropCalPick();
    if (prev === "list") {
      clarifyView.refPick = null;
      clarifyListClear();
    }
  }
  clarifyCarryPick();
  const f = CLARIFY_FLOWS.find(x => x.key === key);
  if (f.route) {
    await startClarifyPick(f, typed);
    return;
  }
  if (clarifyView.picking) {
    await endClarifyPick();
    return;
  }
  renderClarify();
}

async function startClarifyPick(f, typed) {
  const from = clarifyView.picking ? clarifyView.picking.from : currentRoute();
  const app = clarifyWindowApi();
  const phone = !app && !SETTINGS_WIDE.matches && !clarifyView.pickCarried && !typed;
  const had = clarifyView.picking;
  clarifyView.picking = {
    flow: f.key,
    from: from,
    hidden: phone,
    inApp: !!app,
    named: !!(app && typed)
  };
  if (phone) hideSheet("clarify-sheet");
  paintWaitLine();
  renderClarify();
  if (app) {
    if (!typed) app.app_pick(f.key); else if (had && !had.named) app.app_pick(null);
    return;
  }
  clarifyStripPage(true);
  await goRoute(f.route(), true);
  if (document.activeElement && document.activeElement.id === "cl-list-q") preserveCaret("cl-list-q", renderClarify); else renderClarify();
}

async function endClarifyPick() {
  const back = clarifyLeavePick();
  if (clarifyView.flow !== "now" && clarifyView.flow !== "todo") clarifyView.flow = "todo";
  if (back) await back;
  if (clarifyView.open) renderClarify();
}

function clarifyLeavePick() {
  const pk = clarifyView.picking;
  clarifyView.picking = null;
  paintWaitLine();
  if (!pk) return null;
  if (pk.inApp) {
    const app = clarifyWindowApi();
    if (app) app.app_pick(null);
    return null;
  }
  clarifyStripPage(false);
  paintCalGroupsClass();
  return pk.from != null && pk.from !== currentRoute() ? goRoute(pk.from, true) : null;
}

function clarifyPicked() {
  clarifyView.pickCarried = false;
  if (clarifyView.picking) clarifyView.picking.hidden = false;
  paintWaitLine();
  renderClarify();
}
