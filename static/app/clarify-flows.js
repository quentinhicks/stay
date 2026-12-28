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
  what: "a project"
}, {
  key: "calendar",
  name: "Calendar",
  k: "C",
  what: "a block, an event or a time",
  route: () => calWantedView() === "week" ? "calendar/week" : "calendar"
}, {
  key: "list",
  name: "List",
  k: "L",
  route: () => "lists",
  what: "a list or document"
} ];

function clarifyPickWords(hint) {
  const finger = window.matchMedia("(pointer: coarse)").matches;
  return hint.replace("{pick}", finger ? "Tap" : "Ctrl-click").replace("{usual}", finger ? "" : " Clicks work as usual.");
}

const CLARIFY_FLOW_HINT = {
  now: "Marks it done and moves to the next item. Nothing is filed.",
  todo: "Goes on the to-do list, available now.",
  project: "{pick} a project or an area on the Projects page (or File here on its menu) to pick it, then File it.{usual} Either way it leaves the to-do list.",
  calendar: "{pick} a block or an event to add it there, an empty time to put it at that time, or a grouping to carry it — or File here on its menu.{usual}",
  list: "{pick} a list or document on the Lists page (or File here on its menu), or type its name here.{usual}"
};

function clarifyFlowMode() {
  return !clarifyView.forRecurring && !clarifyView.forOccasion;
}

function clarifyOnProjects() {
  return clarifyFlowMode() && clarifyView.flow === "project" ? 1 : 0;
}

function clarifyPickLoose(areaId) {
  clarifyView.projectId = null;
  clarifyView.projectName = "";
  if (areaId !== undefined) {
    clarifyView.areaId = areaId;
    clarifyView.domainId = null;
  }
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

function clarifyFlowsHtml() {
  const flow = clarifyView.flow;
  const rows = CLARIFY_FLOWS.map(f => `<button class="cl-flow${flow === f.key ? " cl-flow-on" : ""}" data-flow="${f.key}">\n      <span class="cl-key">${f.k}</span><span class="cl-flow-name">${f.name}</span>\n      <span class="cl-flow-dest">${flow === f.key ? escHtml(clarifyFlowDest(f.key) + (clarifyView.pickCarried ? " · carried" : "")) : ""}</span></button>`).join("");
  const project = flow !== "project" ? "" : `\n    <div class="cl-row">\n      <span class="cl-label">Project</span>\n      <button id="cl-proj" class="cl-pill${clarifyView.projectId ? " cl-pill-on" : ""}">${clarifyView.projectId ? escHtml(clarifyView.projectName) : "search"} ⌕</button>\n      <button id="cl-loose" class="cl-pill${!clarifyView.projectId ? " cl-pill-on" : ""}" title="An action on Projects, in no project">No project</button>\n    </div>\n    <div class="cl-row">\n      <span class="cl-label">Show on</span>\n      <input type="date" id="cl-show-date" class="cl-date" title="Held back until this day" value="${clarifyView.showDate}">\n      ${clarifyView.showDateFrom === "sticky" ? '<button id="cl-show-date-x" class="cl-x" title="Carried over from the last item — tap to clear">✕ carried</button>' : ""}\n      <span class="cl-label">Due</span>\n      <input type="date" id="cl-due" class="cl-date" title="Real deadlines only" value="${clarifyView.due}">\n    </div>\n    ${clarifyView.projectId ? '<div class="cl-row"><span class="cl-hint">It takes its project’s area.</span></div>' : clarifyAreaHtml()}`;
  const hint = flow === "project" && !clarifyView.picking ? "Search for a project, or leave it in none under an area. Either way it stays off the to-do list." : flow === "list" && clarifyView.picking && clarifyView.picking.named ? `Type its name, then Enter. ${TOUCH ? "Tap" : "Click"} List above to pick it on the Lists page instead.` : clarifyPickWords(CLARIFY_FLOW_HINT[flow]);
  return `<div class="cl-flows">${rows}</div>${project}${flow === "list" ? clarifyListHtml() : ""}\n    <div class="cl-row"><span class="cl-hint">${hint}</span></div>`;
}

function clarifyAreaHtml() {
  const shown = state.areas.filter(a => a.active && a.type === "standard" || a.id === clarifyView.areaId);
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
  const loose = sheet.querySelector("#cl-loose");
  if (loose) loose.addEventListener("click", () => {
    clarifyPickLoose();
    clarifyPicked();
  });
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
  clarifyView.listQ = "";
  clarifyView.listAt = 0;
  clarifyView.listBase = null;
}

function clarifyListHtml() {
  const q = clarifyView.listQ;
  const found = clarifyListMatches(clarifyView.refLists || [], q);
  const rows = found.slice(0, CLARIFY_LIST_SHOWN).map((m, i) => `\n    <button class="cl-proj-row${i === clarifyView.listAt ? " cl-list-on" : ""}" data-list-at="${i}">\n      <span class="cl-proj-name">${escHtml(m.l.name)}</span>\n      <span class="cl-proj-meta">${escHtml(m.path)} · ${REF_KIND_WORD[m.l.kind]}</span>\n    </button>`).join("");
  const more = found.length - CLARIFY_LIST_SHOWN;
  return `<div class="cl-action-wrap">\n      <input type="text" id="cl-list-q" class="cl-action" placeholder="Type a list’s name" title="Ctrl+L"\n        aria-label="Find a list or document by name" value="${escHtml(q)}" autocomplete="off">\n      <span class="cl-key">Ctrl+L</span>\n    </div>${rows}${!q.trim() || found.length && more <= 0 ? "" : `\n    <div class="cl-row"><span class="cl-hint">${found.length ? `${more} more · keep typing` : "No list or document by that name"}</span></div>`}`;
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
  if (!pk || pk.flow !== "list") setClarifyFlow("list", true); else if (pk.hidden) clarifyPicked();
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
    if (prev === "calendar") {
      clarifyView.showDate = "";
      clarifyView.showTime = "";
      clarifyView.calPick = "";
      clarifyView.calAnchor = null;
      clarifyView.groupPick = null;
    }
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
