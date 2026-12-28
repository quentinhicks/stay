const refView = {
  lists: [],
  open: null,
  dragIds: null,
  picked: [],
  selecting: false,
  anchor: null,
  last: {},
  heldAt: null
};

let refWrites = 0;

async function refreshRef() {
  const lists = await apiGet("/api/ref", refView.lists);
  if (refWrites) return;
  if (refView.open != null && lists !== refView.lists && !lists.some(l => l.id === refView.open)) refView.open = null;
  refView.lists = lists;
  renderRef();
}

const REF_SHELF = 25;

const REF_GOAL = 15;

const refEntry = id => refView.lists.find(l => l.id === id);

const refShelfSize = pid => refChildren(refView.lists, pid || null).length;

function refTopOf(l) {
  while (l && l.parent_id && refEntry(l.parent_id)) l = refEntry(l.parent_id);
  return l;
}

function refReview() {
  try {
    return JSON.parse((state.settings || {}).lists_review || "null");
  } catch (e) {
    return null;
  }
}

const refReviewing = () => {
  const rev = refReview();
  return rev && rev.on ? rev : null;
};

let refReviewWrite = Promise.resolve();

function refReviewSave(rev) {
  const value = rev ? JSON.stringify(rev) : null;
  state.settings = {
    ...state.settings,
    lists_review: value
  };
  refReviewWrite = refReviewWrite.then(() => apiSend("/api/settings", "PATCH", {
    lists_review: value
  })).catch(() => toast("Could not save your place in the review"));
  return refReviewWrite;
}

function refWalk(pid) {
  return refChildren(refView.lists, pid || null).flatMap(l => l.kind === "dir" ? refWalk(l.id) : [ l.id ]);
}

function refUpcoming(from, done, gone) {
  const w = refWalk(null), i = w.indexOf(from) + 1;
  return [ ...w.slice(i), ...w.slice(0, i) ].find(id => !done.includes(id) && !(gone || []).includes(id)) || null;
}

const refHeld = rev => rev.must.filter(k => (!k || refEntry(k)) && refShelfSize(k) >= REF_GOAL);

const refReviewComplete = rev => !!rev && refView.open == null && refView.heldAt == null && !refUpcoming(null, rev.done) && !refHeld(rev).length;

function refReviewGo(rev, id, shelf) {
  const held = refHeld(rev);
  const at = refEntry(refView.open);
  const near = shelf != null ? shelf : at ? at.kind === "dir" ? at.id : at.parent_id || 0 : 0;
  refView.heldAt = null;
  refView.picked = [];
  if (id) refView.open = id; else if (held.length) {
    refView.heldAt = held.includes(near) ? near : held[0];
    refView.open = refView.heldAt || null;
  } else refView.open = null;
  refReviewSave({
    ...rev,
    at: refView.open
  });
  renderRef();
}

async function refReviewToggle() {
  const now = refReviewing();
  refView.picked = [];
  refView.heldAt = null;
  if (now) {
    refReviewSave({
      ...now,
      on: false,
      at: refView.open
    });
    renderRef();
    return;
  }
  await refReviewWrite;
  state.settings = await apiGet("/api/settings", state.settings);
  const was = refReview();
  if (was) {
    const at = was.at && refEntry(was.at) && !was.done.includes(was.at) ? was.at : null;
    refReviewGo({
      ...was,
      on: true
    }, at || refUpcoming(null, was.done));
    return;
  }
  const shelves = [ 0, ...refView.lists.filter(l => l.kind === "dir").map(l => l.id) ];
  refReviewGo({
    on: true,
    done: [],
    at: null,
    must: shelves.filter(k => refShelfSize(k) > REF_SHELF)
  }, refUpcoming(null, []));
  const inbox = await apiGet("/api/inbox", []);
  if (inbox.length) await openClarify();
}

function refReviewNext() {
  const rev = refReviewing();
  if (!rev) return;
  if (refReviewComplete(rev)) {
    refReviewSave(null);
    renderRef();
    toast("Review complete");
    return;
  }
  const at = refEntry(refView.open);
  if (at && at.kind !== "dir" && !rev.done.includes(at.id)) rev.done.push(at.id);
  refReviewGo(rev, refUpcoming(refView.open, rev.done));
  const next = document.getElementById("ref-next");
  if (next) next.focus();
}

function refLeaving(ids, moving) {
  const at = refEntry(refView.open);
  const goes = l => !!l && (ids.includes(l.id) || goes(refEntry(l.parent_id)));
  if (!at || (moving ? !ids.includes(at.id) : !goes(at))) return () => renderRef();
  const rev = refReviewing();
  if (rev) {
    const all = refWalk(null).filter(id => goes(refEntry(id)));
    const next = refUpcoming(at.id, rev.done, all);
    return () => {
      if (moving) rev.done.push(at.id);
      refReviewGo(rev, next || refUpcoming(null, rev.done), at.parent_id || 0);
    };
  }
  const shelf = refChildren(refView.lists, at.parent_id).filter(l => l.kind !== "dir").map(l => l.id);
  const i = shelf.indexOf(at.id);
  const near = SETTINGS_WIDE.matches && ids.includes(at.id) ? [ ...shelf.slice(i), ...shelf.slice(0, Math.max(i, 0)).reverse() ].find(id => !ids.includes(id)) : null;
  const up = at.parent_id && !goes(refEntry(at.parent_id)) ? at.parent_id : null;
  return () => {
    refView.open = near || up;
    renderRef();
  };
}

const REF_KIND_WORD = {
  dir: "directory",
  list: "list",
  doc: "document"
};

const REF_ICON = {
  dir: '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.6l2 2h8.4A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4.5 6h.01M4.5 12h.01M4.5 18h.01" stroke-width="2.8"/>',
  doc: '<path d="M14 3H6.5A1.5 1.5 0 0 0 5 4.5v15A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V8z"/><path d="M14 3v5h5"/>'
};

const refIcon = kind => `<svg class="ref-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"\n  stroke-linecap="round" stroke-linejoin="round">${REF_ICON[kind]}</svg>`;

function refChildren(lists, pid) {
  const here = lists.filter(l => (l.parent_id || null) === (pid || null)).sort((a, b) => a.name.localeCompare(b.name, undefined, {
    numeric: true,
    sensitivity: "base"
  }));
  return [ ...here.filter(l => l.kind === "dir"), ...here.filter(l => l.kind === "list"), ...here.filter(l => l.kind === "doc") ];
}

function refPath(lists, id) {
  const names = [];
  for (let cur = lists.find(l => l.id === id); cur; cur = lists.find(l => l.id === cur.parent_id)) {
    names.unshift(cur.name);
  }
  return "~/" + names.map(n => n + "/").join("");
}

function refEntryRow(l, on, path) {
  const rev = refReviewing();
  const n = l.kind === "dir" ? refShelfSize(l.id) : l.kind === "list" ? l.items.length : "";
  const held = l.kind === "dir" && (rev ? refHeld(rev).includes(l.id) : n > REF_SHELF);
  const inside = rev && l.kind === "dir" ? refWalk(l.id) : [];
  const done = rev && (l.kind === "dir" ? inside.length > 0 && !held && inside.every(id => rev.done.includes(id)) : rev.done.includes(l.id));
  return `<div class="ref-row${on ? " ref-on" : path ? " ref-path" : ""}${refView.picked.includes(l.id) ? " ref-picked" : ""}${done ? " ref-done" : ""}" data-id="${l.id}">\n    ${refIcon(l.kind)}\n    <span class="ref-name" title="Tap to open · double-click to rename">${escHtml(l.name)}</span>\n    <span class="count${held ? " ref-over" : ""}">${n}</span>\n    <span class="ref-chev">${done ? "✓" : l.kind === "dir" ? "›" : ""}</span>\n    <button class="ref-del" data-id="${l.id}" title="Delete ${REF_KIND_WORD[l.kind]}">×</button>\n  </div>`;
}

function refDirHtml(pid, onId, pathId) {
  const rev = refReviewing();
  const key = pid || 0;
  const must = !!rev && rev.must.includes(key);
  const rows = refChildren(refView.lists, pid);
  const lineAt = must ? REF_GOAL - 1 : REF_SHELF;
  const held = rev && refView.heldAt === key && refHeld(rev).includes(key);
  return `<div class="ref-list ref-shelf" data-ref-dir="${pid || ""}">${rows.map((l, i) => (i === lineAt ? `<div class="ref-line${must ? " ref-line-must" : ""}"></div>` : "") + refEntryRow(l, l.id === onId, l.id === pathId)).join("") || emptyHtml(rev || !SETTINGS_WIDE.matches ? "Empty." : "Empty — right-click, or hold, to make something here.")}\n    ${rows.length ? '<div class="ref-slot"></div>'.repeat(Math.max(0, REF_SHELF - rows.length)) : ""}\n    ${rev || SETTINGS_WIDE.matches ? "" : '<button class="ref-add" data-ref-add>+ Add</button>'}\n    ${held ? `<div class="ref-held" role="alert">Still ${rows.length} here. Remove, move or group until fewer\n      than ${REF_GOAL} are left, then finish.</div>` : ""}\n</div>`;
}

function refCreate(kind, pid) {
  const where = pid ? (refView.lists.find(l => l.id === pid) || {}).name : null;
  openSeSheet("ask", {
    title: `New ${REF_KIND_WORD[kind]}${where ? ` in ${where}` : ""}`,
    placeholder: `Name the ${REF_KIND_WORD[kind]}…`,
    button: "Create",
    add: async name => {
      const res = await apiSend("/api/ref/lists", "POST", {
        name: name,
        kind: kind,
        parent_id: pid
      });
      const created = await res.json();
      if (!res.ok) {
        toast(created.error || "Could not create it");
        return;
      }
      pushUndo(`created ${REF_KIND_WORD[kind]} "${name}"`, async () => {
        await apiSend(`/api/ref/lists/${created.id}`, "DELETE");
        await refreshAfterUndo();
      });
      refView.open = created.id;
      await refreshRef();
    }
  });
}

function refMenu(x, y, dirPid, row) {
  const l = row && refView.lists.find(v => String(v.id) === row.dataset.id);
  const into = l && l.kind === "dir" ? l.id : dirPid;
  const name = into ? (refEntry(into) || {}).name : "Home";
  const make = refReviewing() || l && l.kind !== "dir" ? [] : [ "list", "doc" ].map(kind => ({
    label: `New ${REF_KIND_WORD[kind]}${into !== dirPid ? ` in ${name}` : ""}`,
    run: () => refCreate(kind, into)
  }));
  if (!l) {
    openObjectMenu(x, y, "ref", into || 0, make);
    return;
  }
  const ids = refView.picked.includes(l.id) ? refView.picked : [ l.id ];
  const n = ids.length;
  if (n === 1 && refView.picked.length && !refSelecting()) refSelect([]);
  const items = n === 1 && l.kind !== "dir" ? [ ...pickVerb("list", {
    flow: "list",
    kind: l.kind,
    id: l.id,
    label: l.name
  }) ] : [];
  if (n > 1) items.push({
    label: `Delete ${n}`,
    danger: true,
    run: () => refDelete(ids)
  }); else items.push(...refDeleteVerbs(l), {
    label: "Rename",
    run: () => refListRename(row.querySelector(".ref-name"))
  });
  if (refMoveTargets(ids).length) items.push({
    label: "Move to…",
    run: () => refMoveMenu(x, y, ids)
  });
  if (l.kind !== "dir") {
    if (!refSelecting() && (pickByFinger || SHEET_AT_BOTTOM.matches)) items.push({
      label: "Select",
      run: () => {
        refView.selecting = true;
        refSelect([ l.id ]);
      }
    });
    items.push({
      label: `Group ${n > 1 ? `${n} ` : ""}into a directory`,
      run: () => refGroup(ids)
    });
  }
  openObjectMenu(x, y, "ref", into || 0, [ ...items, ...make ]);
}

function refDeleteVerbs(l) {
  if (l.kind !== "dir" || !refShelfSize(l.id)) {
    return [ {
      label: `Delete ${REF_KIND_WORD[l.kind]}`,
      danger: true,
      run: () => refDelete([ l.id ])
    } ];
  }
  return [ {
    label: "Delete, keep contents",
    run: () => refDelete([ l.id ])
  }, {
    label: "Delete with contents",
    danger: true,
    run: () => refDelete([ l.id ], true)
  } ];
}

swipeRows("#tab-lists .ref-row[data-id]", row => {
  const l = refView.lists.find(v => String(v.id) === row.dataset.id);
  if (!l) return [];
  const del = refDeleteVerbs(l);
  return [ rowMoreVerb(row), ...del.length === 1 ? del : [] ];
});

swipeRows("#tab-lists .ref-row[data-item]", row => row.swipeVerbs ? row.swipeVerbs() : []);

function refMoveTargets(ids) {
  const moving = ids.map(refEntry).filter(Boolean);
  const dirs = moving.some(l => l.kind === "dir") ? [] : refView.lists.filter(d => d.kind === "dir").map(d => ({
    id: d.id,
    path: refPath(refView.lists, d.id)
  })).sort((a, b) => a.path.localeCompare(b.path, undefined, {
    numeric: true,
    sensitivity: "base"
  }));
  return [ {
    id: null,
    path: "~/"
  }, ...dirs ].filter(t => moving.some(l => (l.parent_id || null) !== t.id));
}

function refMoveMenu(x, y, ids) {
  openObjectMenu(x, y, "ref", ids[0], refMoveTargets(ids).map(t => ({
    label: t.path,
    hint: String(refShelfSize(t.id)),
    run: () => refMove(ids, t.id)
  })));
}

const refNamed = ids => ids.length > 1 ? `${ids.length} entries` : `"${(refEntry(ids[0]) || {}).name}"`;

async function refPlace(ids, pid, back) {
  for (const id of ids) {
    const from = (refEntry(id) || {}).parent_id || null;
    const res = await apiSend(`/api/ref/lists/${id}`, "PATCH", {
      parent_id: pid
    }).catch(() => null);
    if (!res || !res.ok) {
      toast(res && (await res.json().catch(() => ({}))).error || "Could not move it");
      return false;
    }
    back.push(() => apiSend(`/api/ref/lists/${id}`, "PATCH", {
      parent_id: from
    }));
  }
  return true;
}

async function refMove(ids, pid) {
  ids = ids.filter(id => refEntry(id) && (refEntry(id).parent_id || null) !== (pid || null));
  if (!ids.length) return;
  const settle = refLeaving(ids, true);
  const label = `moved ${refNamed(ids)} to ${refPath(refView.lists, pid)}`;
  const back = [];
  await refPlace(ids, pid, back);
  if (back.length) {
    pushUndo(label, async () => {
      for (const put of back) await put();
      await refreshAfterUndo();
    });
  }
  refView.picked = [];
  await refreshRef();
  settle();
}

function refGroup(ids) {
  const make = async name => {
    const res = await apiSend("/api/ref/lists", "POST", {
      name: name,
      kind: "dir",
      parent_id: null
    }).catch(() => null);
    const dir = res && await res.json();
    if (!res || !res.ok) {
      toast(dir && dir.error || "Could not make it");
      return;
    }
    const settle = refLeaving(ids, true);
    const label = `grouped ${refNamed(ids)} into "${name}"`;
    const back = [];
    await refPlace(ids, dir.id, back);
    pushUndo(label, async () => {
      for (const put of back) await put();
      await apiSend(`/api/ref/lists/${dir.id}`, "DELETE");
      await refreshAfterUndo();
    });
    refView.picked = [];
    await refreshRef();
    settle();
  };
  const home = document.querySelector('#ref-body .ref-shelf[data-ref-dir=""]');
  if (!home) {
    openSeSheet("ask", {
      title: `Group ${refNamed(ids)}`,
      placeholder: "Name the directory…",
      button: "Group",
      add: make
    });
    return;
  }
  const row = document.createElement("div");
  row.className = "ref-row ref-naming";
  row.innerHTML = `${refIcon("dir")}<span class="ref-name"></span>`;
  const after = [ ...home.querySelectorAll(".ref-row[data-id]") ].filter(r => (refEntry(parseInt(r.dataset.id)) || {}).kind === "dir").pop();
  if (after) after.after(row); else home.prepend(row);
  inlineEdit(row.querySelector(".ref-name"), {
    value: "",
    onCancel: renderRef,
    onCommit: make
  }).placeholder = "Name this directory";
}

const refSelecting = () => refView.selecting && refView.picked.length > 0 && currentRoute().startsWith("lists");

function refSelect(ids) {
  refView.picked = ids;
  if (!ids.length) refView.selecting = false;
  paintWaitLine();
  document.querySelectorAll("#ref-body .ref-row[data-id]").forEach(row => row.classList.toggle("ref-picked", ids.includes(parseInt(row.dataset.id))));
}

function refSelectClick(e, l) {
  if (l.kind === "dir") return;
  const shelf = refChildren(refView.lists, l.parent_id).filter(x => x.kind !== "dir").map(x => x.id);
  let had = refView.picked.filter(id => shelf.includes(id));
  if (!had.length && shelf.includes(refView.open)) had = [ refView.open ];
  if (e.shiftKey) {
    const from = shelf.indexOf(shelf.includes(refView.anchor) ? refView.anchor : had[0]);
    const to = shelf.indexOf(l.id), a = from < 0 ? to : from;
    refSelect(shelf.slice(Math.min(a, to), Math.max(a, to) + 1));
    return;
  }
  refView.anchor = l.id;
  refSelect(had.includes(l.id) ? had.filter(id => id !== l.id) : [ ...had, l.id ]);
}

function refOpenEntry(id) {
  const l = refEntry(id);
  if (!l) return;
  refView.picked = [];
  refView.heldAt = null;
  refView.anchor = id;
  refView.open = id;
  if (l.kind === "dir" && SETTINGS_WIDE.matches) {
    const kids = refChildren(refView.lists, id).filter(k => k.kind !== "dir");
    const kid = kids.find(k => k.id === refView.last[id]) || kids[0];
    if (kid) refView.open = kid.id;
  }
  renderRef();
}

function wireRefEntries(scope) {
  scope.querySelectorAll("[data-ref-dir]").forEach(dirEl => {
    const pid = dirEl.dataset.refDir ? parseInt(dirEl.dataset.refDir) : null;
    const area = dirEl.closest(".ref-col") || dirEl;
    area.addEventListener("contextmenu", e => {
      e.preventDefault();
      refMenu(e.clientX, e.clientY, pid, e.target.closest(".ref-row[data-id]"));
    });
    const add = dirEl.querySelector("[data-ref-add]");
    if (add) add.addEventListener("click", e => refMenu(e.clientX, e.clientY, pid, null));
    const dropAt = e => {
      const over = e.target.closest(".ref-row[data-id]");
      const dir = over && refView.lists.find(v => String(v.id) === over.dataset.id && v.kind === "dir");
      const to = dir ? dir.id : pid;
      return refMoveTargets(refView.dragIds).some(t => t.id === to) ? {
        to: to,
        mark: dir ? over : area
      } : null;
    };
    const unmark = () => document.querySelectorAll(".ref-drop").forEach(r => r.classList.remove("ref-drop"));
    area.addEventListener("dragover", e => {
      if (!refView.dragIds) return;
      unmark();
      const at = dropAt(e);
      if (!at) return;
      e.preventDefault();
      at.mark.classList.add("ref-drop");
    });
    area.addEventListener("dragleave", e => {
      if (!area.contains(e.relatedTarget)) unmark();
    });
    area.addEventListener("drop", e => {
      const at = refView.dragIds && dropAt(e);
      if (!at) return;
      e.preventDefault();
      const ids = refView.dragIds;
      refView.dragIds = null;
      refMove(ids, at.to);
    });
    dirEl.querySelectorAll(".ref-row[data-id]").forEach(row => {
      const id = parseInt(row.dataset.id);
      row.draggable = true;
      row.addEventListener("dragstart", e => {
        refView.dragIds = refView.picked.includes(id) ? refView.picked : [ id ];
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", row.dataset.id);
      });
      row.addEventListener("dragend", () => {
        refView.dragIds = null;
        unmark();
      });
      row.addEventListener("click", e => {
        if (!(e.ctrlKey || e.metaKey || e.shiftKey || refSelecting())) return;
        e.stopImmediatePropagation();
        refSelectClick(e, refEntry(id));
      });
      onTapOrDouble(row, () => refOpenEntry(id), () => refListRename(row.querySelector(".ref-name")));
    });
    dirEl.querySelectorAll(".ref-del[data-id]").forEach(b => b.addEventListener("click", e => {
      e.stopPropagation();
      const verbs = refDeleteVerbs(refEntry(parseInt(b.dataset.id)));
      if (verbs.length === 1) verbs[0].run(); else openObjectMenu(e.clientX, e.clientY, "ref", parseInt(b.dataset.id), verbs);
    }));
  });
}

async function refDelete(ids, contents) {
  const label = `deleted ${ids.length > 1 ? "" : `${REF_KIND_WORD[(refEntry(ids[0]) || {}).kind]} `}${refNamed(ids)}${contents ? " and what was in it" : ""}`;
  const open = refEntry(refView.open);
  const kept = !contents && open && !ids.includes(open.id);
  const settle = kept ? () => renderRef() : refLeaving(ids, false);
  const res = await apiSend("/api/ref/delete", "POST", {
    ids: ids,
    contents: !!contents
  }).catch(() => null);
  if (!res || !res.ok) {
    toast("Could not delete it");
    return;
  }
  const snap = await res.json();
  pushUndo(label, async () => {
    await apiSend("/api/ref/restore", "POST", snap);
    await refreshAfterUndo();
  });
  refView.picked = [];
  await refreshRef();
  settle();
}

function refItemHtml(content) {
  const m = content.match(/https?:\/\/\S+/);
  if (!m) return escHtml(content);
  const words = content.replace(m[0], "").replace(/\s+/g, " ").trim().replace(/:$/, "");
  return `${words ? escHtml(words) : '<span class="ref-why" title="Double-click to add a note"></span>'}\n    <a class="ref-link" href="${escHtml(m[0])}" target="_blank" rel="noopener noreferrer">${escHtml(m[0].replace(/^https?:\/\/(www\.)?/, ""))}</a>`;
}

function refAge(i) {
  const days = Math.floor((Date.now() - new Date((i.captured_at || "").replace(" ", "T"))) / 864e5);
  if (!(days >= 0)) return "";
  return days < 14 ? `${days}d` : days < 60 ? `${Math.floor(days / 7)}w` : days < 730 ? `${Math.floor(days / 30.4)}mo` : `${Math.floor(days / 365)}y`;
}

async function refItemProject(item) {
  if (item.started_project_id) {
    const p = await apiGet(`/api/inbox/${item.started_project_id}`, null);
    if (p) mapOpenRow(p, refreshVisible, "project");
    return;
  }
  const res = await apiSend(`/api/inbox/${item.id}/project`, "POST", {}).catch(() => null);
  const made = res && await res.json().catch(() => ({}));
  if (!res || !res.ok) {
    toast(made && made.error || "Could not start a project");
    return;
  }
  if (made.plan) {
    pushUndo(`started the project "${made.project.content}"`, async () => {
      await apiSend(`/api/inbox/${made.plan.id}`, "DELETE");
      await apiSend(`/api/projects/${made.project.id}?actions=keep`, "DELETE");
      await refreshAfterUndo();
    });
    toast(`Started “${made.project.content}” · planning it waits in Clarify`);
  }
  await refreshAfterUndo();
}

function refPaneHtml(open) {
  if (open.kind === "doc") {
    return `<div class="ref-pane"><div class="ref-doc-head"><div\n      class="ref-doc-title" title="Double-click to rename">${escHtml(open.name)}</div>\n      <label class="ref-photo" title="Add photos"><svg width="20" height="20" viewBox="0 0 24 24" fill="none"\n        stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4.5"\n        width="18" height="15" rx="2"/><circle cx="8.5" cy="10" r="1.6"/><path d="m21 15.5-5-5-9 9"/></svg><input\n        type="file" accept="image/*,.heic,.heif" multiple data-md-photo aria-label="Add photos"></label></div>\n      ${mdDocHtml(open.body, `data-ref-doc="${open.id}"`)}</div>`;
  }
  const items = [ ...open.items ].sort(todoOrder);
  const sentTo = i => i.sent_to || (i.started_project_id ? "projects" : "");
  const currentId = todoCurrentId(items.filter(i => !i.sent_to));
  return `<div class="ref-pane"><div class="ref-pane-head"><span class="ref-pane-name">${escHtml(open.name)}</span>\n      <span class="count">${items.length}</span></div>\n    <div class="ref-list">${items.map(i => `\n      <div class="ref-row ref-item${i.started_at ? " eg-inprog" : ""}${i.id === currentId ? " eg-current" : ""}" data-item="${i.id}">\n        ${egRowControl(i, i.started_at, todoBoxTitle(i, i.id === currentId))}\n        <span class="ref-text">${refItemHtml(i.content)}</span>\n        ${sentTo(i) ? `<span class="count ref-sent">Sent to ${escHtml(sentTo(i))}</span>` : ""}\n        ${dueChip(i, "eg-tag")}\n        ${refReviewing() ? `<span class="count ref-age" title="In the app since ${escHtml((i.captured_at || "").slice(0, 10))}">${refAge(i)}</span>` : ""}\n        <button class="ref-proj${i.started_project_id ? " ref-proj-on" : i.sent_to ? " ref-proj-none" : ""}" title="${i.started_project_id ? "Open its project" : "Start a project"}"><svg width="14" height="14" viewBox="0 0 24 24"\n          fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path\n          d="M5 12h14M13 6l6 6-6 6"/></svg></button>\n      </div>`).join("")}</div>\n    ${refReviewing() ? "" : addZoneHtml(`Add to ${open.name}`, '<span class="eg-check eg-check-ghost"></span>')}</div>`;
}

function wireRefPane(scope, open) {
  if (open.kind === "doc") {
    const title = scope.querySelector(".ref-doc-title");
    const renameDoc = () => inlineEdit(title, {
      value: open.name,
      onCancel: refreshRef,
      onCommit: async name => {
        await apiSend(`/api/ref/lists/${open.id}`, "PATCH", {
          name: name
        });
        await refreshRef();
      }
    });
    title.addEventListener("dblclick", renameDoc);
    title.addEventListener("click", () => {
      if (pickByFinger && title.isConnected) renameDoc();
    });
    const write = (body, base) => apiSendData(`/api/ref/lists/${open.id}`, "PATCH", {
      body: body,
      base: base
    });
    wireMdDoc(scope, {
      name: open.name,
      label: `edited "${open.name}"`,
      saved: () => open.body || "",
      save: async (value, base) => {
        const res = await write(value, base);
        if (res.ok) open.body = value;
        return res;
      },
      restore: async (prev, base) => {
        const ok = undone(await write(prev, base));
        await refreshAfterUndo();
        return ok;
      }
    });
    return;
  }
  const zoneEl = scope.querySelector(".add-zone");
  if (zoneEl) wireAddZone(zoneEl, async (raw, keepOpen) => {
    const res = await apiSend("/api/inbox", "POST", {
      content: raw,
      status: "active",
      list_id: open.id
    }).catch(() => null);
    if (!res || !res.ok) {
      toast("Could not add that — it is still in the box");
      return null;
    }
    const created = await res.json();
    pushUndo(`added "${raw}" to ${open.name}`, async () => {
      await apiSend(`/api/inbox/${created.id}`, "DELETE");
      await refreshAfterUndo();
    });
    await refreshRef();
    const zone = keepOpen && document.querySelector("#tab-lists .ref-pane .add-zone");
    if (zone) zone.querySelector(".add-zone-fill").click();
    return created;
  });
  const acts = todoActs({
    find: id => open.items.filter(i => i.id === id),
    drop: id => {
      open.items = open.items.filter(i => i.id !== id);
    },
    redraw: renderRef,
    track: async run => {
      refWrites++;
      try {
        return await run();
      } finally {
        if (--refWrites === 0) await refreshRef();
      }
    }
  });
  scope.querySelectorAll(".ref-row[data-item]").forEach(row => {
    const id = parseInt(row.dataset.item);
    const item = () => open.items.find(i => i.id === id);
    const canReenter = () => row.classList.contains("eg-inprog");
    row.addEventListener("contextmenu", e => {
      e.preventDefault();
      e.stopPropagation();
      openObjectMenu(e.clientX, e.clientY, null, null, [ ...acts.menu(id, canReenter(), {
        clarify: () => {
          if (item()) openClarifyForItem(item(), refreshRef);
        },
        rename: () => rename(todoRowNow(row))
      }), ...item() && item().sent_to && !item().started_project_id ? [] : [ {
        label: item() && item().started_project_id ? "Open its project" : "Start a project",
        run: () => {
          if (item()) refItemProject(item());
        }
      } ] ]);
    });
    row.swipeVerbs = () => acts.swipe(id, canReenter());
    row.querySelector(".ref-proj").addEventListener("click", e => {
      e.stopPropagation();
      if (item()) refItemProject(item());
    });
    const link = row.querySelector(".ref-link");
    if (link) [ "click", "dblclick" ].forEach(ev => link.addEventListener(ev, e => e.stopPropagation()));
    onTapOrDouble(row, () => {
      if (item()) openClarifyForItem(item(), refreshRef);
    }, () => rename(row), ".ref-text");
    const rename = on => {
      const it = item();
      if (!it || !on) return;
      inlineEdit(on.querySelector(".ref-text"), {
        value: it.content,
        onCancel: refreshRef,
        onCommit: async content => {
          undoablePatch(it, [ "content" ], `renamed "${it.content}"`);
          await patchInboxItem(id, {
            content: content
          });
          await refreshRef();
        }
      });
    };
  });
  scope.querySelectorAll(".ref-row[data-item] .eg-check[data-id]").forEach(el => {
    el.addEventListener("click", async () => {
      if (justLongPressed()) return;
      await acts.tap(parseInt(el.dataset.id));
    });
  });
}

async function refFlushDoc(body) {
  const ta = body.querySelector("[data-ref-doc]");
  if (ta && ta.__flushNotes) await ta.__flushNotes();
}

function renderRefColumns(body, open) {
  const dir = open && open.kind === "dir" ? open : open && open.parent_id ? refEntry(open.parent_id) : null;
  const read = open && open.kind !== "dir" ? open : null;
  if (read && dir) refView.last[dir.id] = read.id;
  const top = refTopOf(dir);
  const up = dir && dir.parent_id ? refEntry(dir.parent_id) : null;
  body.innerHTML = `<div class="ref-cols">\n    <div class="ref-col" data-keep="home">${refDirHtml(null, read && read.id, top && top.id)}</div>\n    ${dir ? `<div class="ref-col ref-col-mid" data-keep="${dir.id}">\n      ${up ? `<button id="ref-back" class="log-back-btn">‹ ${escHtml(up.name)}</button>` : ""}\n      ${refDirHtml(dir.id, read && read.id)}</div>` : ""}\n    <div class="ref-read" data-keep="r${read ? read.id : ""}">${read ? refPaneHtml(read) : refDoneHtml()}</div>\n    ${refNextHtml()}\n  </div>`;
  wireRefEntries(body);
  if (read) wireRefPane(body.querySelector(".ref-pane").parentElement, read);
  const back = body.querySelector("#ref-back");
  if (back) back.addEventListener("click", async () => {
    await refFlushDoc(body);
    refOpenEntry(up.id);
  });
}

function refDoneHtml() {
  return refReviewComplete(refReviewing()) ? '<div class="ref-doc-title" role="status">Review complete</div>' : "";
}

function refNextHtml() {
  const rev = refReviewing();
  if (!rev) return "";
  const left = refWalk(null).some(id => !rev.done.includes(id) && id !== refView.open);
  return `<button id="ref-next" class="ref-next">${refReviewComplete(rev) ? "Done" : left ? "Next" : "Finish"}</button>`;
}

let refViewOpen = false;

const refViewMenu = stripMenu({
  pill: "ref-view",
  menu: "ref-view-menu",
  title: "The review",
  isOpen: () => refViewOpen,
  setOpen: on => {
    refViewOpen = on;
  },
  pillText: () => viewPill([ refReviewing() && "Review" ]),
  sections: () => [ {
    html: menuRowHtml(!!refReviewing(), 'id="ref-review"', refReview() && !refReviewing() ? "Resume review" : "Review")
  } ],
  onChange: () => {},
  wire: menu => menu.querySelector("#ref-review").addEventListener("click", e => {
    e.stopPropagation();
    refViewMenu.close();
    if (refReviewComplete(refReviewing())) refReviewNext(); else refReviewToggle();
  })
});

function paintRefTools() {
  refViewMenu.render();
  document.getElementById("ref-search").classList.toggle("tn-held", !!refReviewing());
}

document.addEventListener("DOMContentLoaded", () => stripSearch({
  input: "ref-q",
  menu: "ref-hits",
  none: "No list or document by that name",
  find: words => clarifyListMatches(refView.lists, words).slice(0, 8).map(m => ({
    name: m.l.name,
    meta: m.path,
    open: () => refOpenEntry(m.l.id)
  }))
}));

function renderRef() {
  const body = document.getElementById("ref-body");
  if (!body) return;
  syncRoute();
  paintRefTools();
  paintWaitLine();
  const open = refView.lists.find(l => l.id === refView.open);
  const wide = SETTINGS_WIDE.matches;
  document.getElementById("tab-lists").classList.toggle("ref-index", wide || !open);
  const live = body.querySelector("[data-ref-doc]");
  if (live && live === document.activeElement && open && live.dataset.refDoc === String(open.id)) return;
  if (document.activeElement && document.activeElement.matches("#ref-body .s2-rename-input")) return;
  const kept = {};
  body.querySelectorAll("[data-keep]").forEach(el => {
    kept[el.dataset.keep] = el.scrollTop;
  });
  if (wide) renderRefColumns(body, open); else renderRefPhone(body, open);
  body.oncontextmenu = wide || open && open.kind !== "dir" ? null : e => {
    if (e.defaultPrevented || typingIn(e.target) || e.target.closest("button")) return;
    e.preventDefault();
    refMenu(e.clientX, e.clientY, open ? open.id : null, null);
  };
  body.querySelectorAll("[data-keep]").forEach(el => {
    el.scrollTop = kept[el.dataset.keep] || 0;
  });
  const next = body.querySelector("#ref-next");
  if (next) next.addEventListener("click", async () => {
    await refFlushDoc(body);
    refReviewNext();
  });
}

function renderRefPhone(body, open) {
  if (!open) {
    const rev = refReviewing();
    body.innerHTML = (refReviewComplete(rev) ? refDoneHtml() : mpSection("", "", refDirHtml(null, null))) + refNextHtml();
    wireRefEntries(body);
    return;
  }
  const parent = open.parent_id ? refView.lists.find(l => l.id === open.parent_id) : null;
  body.innerHTML = `<button id="ref-back" class="log-back-btn">‹ ${parent ? escHtml(parent.name) : "Home"}</button>\n    ${open.kind === "dir" ? `<div class="ref-pane-head"><span class="ref-pane-name">${escHtml(open.name)}</span></div>${refDirHtml(open.id, null)}` : refPaneHtml(open)}${refNextHtml()}`;
  if (open.kind === "dir") wireRefEntries(body); else wireRefPane(body, open);
  document.getElementById("ref-back").addEventListener("click", async () => {
    await refFlushDoc(body);
    refView.open = open.parent_id || null;
    renderRef();
  });
}

SETTINGS_WIDE.addEventListener("change", () => {
  const tab = document.getElementById("tab-lists");
  if (tab && !tab.classList.contains("hidden")) renderRef();
});

async function refFileCapture(target, content, notes) {
  const undo = await refFileWrite(target, content, (notes || "").trim());
  clarifyView.refLists = await apiGet("/api/ref", clarifyView.refLists);
  return undo;
}

async function refFileWrite(target, content, extra) {
  if (target.kind === "new") {
    const res = await apiSend("/api/ref/lists", "POST", {
      name: content,
      kind: "doc",
      body: extra,
      parent_id: target.dir
    });
    const created = await res.json();
    if (!res.ok) throw new Error(created.error || "could not file it");
    return () => apiSend(`/api/ref/lists/${created.id}`, "DELETE");
  }
  const l = (clarifyView.refLists || []).find(x => x.id === target.id);
  const prev = l ? l.body || "" : "";
  const added = await apiSendData(`/api/ref/lists/${target.id}/append`, "POST", {
    text: extra ? `${content}\n${extra}` : content
  });
  if (!added.ok) throw new Error(added.data.error || "could not file it");
  return async () => undone(await apiSendData(`/api/ref/lists/${target.id}`, "PATCH", {
    body: prev,
    base: added.data.body || ""
  }));
}

function clarifyRefHtml() {
  const lists = clarifyView.refLists || [];
  const dir = clarifyView.refDir;
  const chips = refChildren(lists, dir).map(l => l.kind === "dir" ? `<button class="chip chip-sm" data-ref-into="${l.id}">${escHtml(l.name)}/</button>` : `<button class="chip chip-sm" data-ref-file="${l.id}" data-ref-kind="${l.kind}"\n        title="Add this to the end of the ${REF_KIND_WORD[l.kind]}">${escHtml(l.name)}</button>`).join("");
  return `<div class="cl-chips cl-ref-row">\n    <span class="cl-label">${escHtml(refPath(lists, dir))}</span>\n    ${dir ? `<button class="chip chip-sm" id="cl-ref-up" title="Up a directory">‹ up</button>` : ""}\n    ${chips}\n    <button class="chip chip-sm" id="cl-ref-here">+ new document here</button>\n  </div>`;
}

function clarifyToggleRef() {
  clarifyView.refOpen = !clarifyView.refOpen;
  clarifyView.refDir = null;
  renderClarify();
}

function wireClarifyRef(sheet) {
  const into = id => {
    clarifyView.refDir = id;
    renderClarify();
  };
  sheet.querySelectorAll("[data-ref-into]").forEach(b => b.addEventListener("click", () => into(parseInt(b.dataset.refInto))));
  const up = sheet.querySelector("#cl-ref-up");
  if (up) up.addEventListener("click", () => {
    const cur = (clarifyView.refLists || []).find(l => l.id === clarifyView.refDir);
    into(cur ? cur.parent_id || null : null);
  });
  sheet.querySelectorAll("[data-ref-file]").forEach(b => b.addEventListener("click", () => fileClarify("reference", {
    kind: b.dataset.refKind,
    id: parseInt(b.dataset.refFile)
  })));
  const here = sheet.querySelector("#cl-ref-here");
  if (here) here.addEventListener("click", () => fileClarify("reference", {
    kind: "new",
    dir: clarifyView.refDir || null
  }));
}

function refListRename(span) {
  const id = parseInt(span.closest(".ref-row").dataset.id);
  inlineEdit(span, {
    value: span.textContent,
    onCancel: refreshRef,
    onCommit: async name => {
      await apiSend(`/api/ref/lists/${id}`, "PATCH", {
        name: name
      });
      await refreshRef();
    }
  });
}
