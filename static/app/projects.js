let mapWired = false;

function mapScheduled(i, today) {
  return !!i.defer_until && i.defer_until > today;
}

function mapSomeday(i, today) {
  return i.status === "on_hold" && !mapScheduled(i, today);
}

function mapHeld(items, today) {
  const byId = new Map(items.map(i => [ i.id, i ]));
  return i => {
    const seen = new Set;
    let cur = i;
    for (;;) {
      if (mapScheduled(cur, today)) return "scheduled";
      seen.add(cur.id);
      const up = byId.get(cur.project_id);
      if (!up || seen.has(up.id)) return mapSomeday(cur, today) ? "someday" : null;
      cur = up;
    }
  };
}

const MAP_LENSES = [ {
  key: "all",
  name: "All",
  keep: (i, held) => held !== "someday"
}, {
  key: "projects",
  name: "Projects",
  keep: (i, held) => i.kind === "project" && held !== "someday"
}, {
  key: "someday",
  name: "Someday / maybe",
  keep: (i, held, today) => held === "someday" || mapSomeday(i, today)
}, {
  key: "inbox",
  name: "Inbox",
  keep: () => false
} ];

function mapLenses() {
  const today = wallDay();
  return MAP_LENSES.filter(l => l.key !== "someday" || (state.mapItems || []).some(i => mapSomeday(i, today)));
}

function mapShowScheduled() {
  try {
    return localStorage.getItem("mapScheduled") === "on";
  } catch (e) {
    return false;
  }
}

const mapView = {
  q: "",
  lens: "all",
  tags: new Set,
  menuOpen: false,
  sel: null,
  tMode: false,
  delArm: null,
  todo: new Set,
  placed: new Set,
  horizon: "projects"
};

function mapLens() {
  return mapLenses().find(l => l.key === mapView.lens) || MAP_LENSES[0];
}

function mapFilterExtras() {
  return mapView.tags.size;
}

function mapVisibleItems(items, today, searching) {
  const lens = mapLens();
  const heldBy = mapHeld(items, today);
  const everything = searching && lens.key === "all";
  return items.filter(i => {
    const held = heldBy(i);
    if (held === "scheduled" && !searching && !mapShowScheduled()) return false;
    return i.sent_from || !(mapView.todo.has(i.id) && onTodoList(i)) && !(i.kind !== "project" && mapView.placed.has(i.id)) && (everything || lens.keep(i, held, today)) && [ ...mapView.tags ].every(t => itemTags(i).includes(t));
  });
}

function mapInboxItems() {
  return mapView.lens === "inbox" && !mapView.tags.size ? state.inbox || [] : [];
}

async function openMap(horizon) {
  mapView.horizon = HORIZONS.some(h => h.key === horizon) ? horizon : "projects";
  if (!mapWired) {
    const overlay = document.getElementById("map-overlay");
    const shut = () => {
      flushOpenNotes();
      overlay.classList.add("hidden");
    };
    document.getElementById("map-close").addEventListener("click", shut);
    document.getElementById("map-body").addEventListener("pointerdown", e => {
      const row = e.target.closest(".map-row[data-id]");
      if (!row) return;
      mapView.sel = parseInt(row.dataset.id);
      mapSelSync();
    });
    const mapBody = document.getElementById("map-body");
    let spy = 0;
    mapBody.addEventListener("scroll", () => {
      cancelAnimationFrame(spy);
      spy = requestAnimationFrame(() => mapIndexSpy(mapBody));
    });
    const q = document.getElementById("map-q");
    q.addEventListener("input", e => {
      mapView.q = e.target.value;
      renderMap();
    });
    q.addEventListener("keydown", e => {
      if (e.key !== "Escape") return;
      if (!mapView.q) return;
      e.stopPropagation();
      mapView.q = "";
      q.value = "";
      renderMap();
    });
    mapWired = true;
  }
  mapView.sel = null;
  mapView.tMode = false;
  mapView.delArm = null;
  document.getElementById("map-overlay").classList.remove("hidden");
  renderMap();
  await refreshMap();
}

function mapTagVocab() {
  return [ ...new Set([ ...(state.mapItems || []).flatMap(itemTags), ...mapView.tags ]) ].sort();
}

const mapFilter = stripMenu({
  pill: "map-filter",
  menu: "map-filter-menu",
  title: "What the list is showing — lens and tags",
  isOpen: () => mapView.menuOpen,
  setOpen: on => {
    mapView.menuOpen = on;
  },
  pillText: () => {
    const n = mapFilterExtras();
    return viewPill([ mapLens().key !== "all" && mapLens().name, n && `${n} tag${n === 1 ? "" : "s"}` ]);
  },
  sections: () => [ {
    html: mapLenses().map(l => menuRowHtml(l === mapLens(), `data-lens="${l.key}"`, l.name, true)).join("") + '<div class="tn-menu-rule"></div>' + menuRowHtml(mapShowScheduled(), 'id="map-scheduled" title="Items with a start date still to come"', "Show scheduled")
  }, {
    title: "Order",
    html: menuRowHtml(mapSortOn(), 'data-mapsort="on" title="Due dates first, then deferred by how soon they return"', "Due first", true) + menuRowHtml(!mapSortOn(), 'data-mapsort="off"', "Tree order", true)
  }, mapTagVocab().length && {
    title: "Tags",
    html: `<div class="tn-menu-two">${mapTagVocab().map(t => menuRowHtml(mapView.tags.has(t), `data-maptag="${escHtml(t)}" title="Every ticked tag is required"`, t)).join("")}</div>`
  } ],
  foot: () => '<button class="chip" id="map-export" title="Downloads it and copies it">⤓ Download Markdown</button>',
  clear: () => {
    mapView.lens = "all";
    mapView.tags.clear();
  },
  onChange: () => renderMap(),
  wire: (menu, stay) => {
    menu.querySelectorAll("[data-lens]").forEach(b => stay(b, () => {
      mapView.lens = b.dataset.lens;
    }));
    stay(menu.querySelector("#map-scheduled"), () => {
      localStorage.setItem("mapScheduled", mapShowScheduled() ? "off" : "on");
    });
    menu.querySelectorAll("[data-maptag]").forEach(b => stay(b, () => toggleInSet(mapView.tags, b.dataset.maptag)));
    menu.querySelectorAll("[data-mapsort]").forEach(b => stay(b, () => {
      if (b.dataset.mapsort === "off") localStorage.setItem("mapSort", "off"); else localStorage.removeItem("mapSort");
    }));
    menu.querySelector("#map-export").addEventListener("click", e => {
      e.stopPropagation();
      exportMap();
    });
  }
});

function mpSection(label, sub, rows) {
  return `<section class="mp-area">\n    <div class="mp-label"><div class="mp-label-in">${label ? `<span class="mp-name">${escHtml(label)}</span>` : ""}${sub ? `<span class="mp-sub">${escHtml(sub)}</span>` : ""}</div></div>\n    <div class="mp-col">${rows}</div>\n    <div class="mp-right"></div>\n  </section>`;
}

function mapSections(items, inboxItems) {
  const narrowed = mapLens().key !== "all" || !!mapFilterExtras();
  const byArea = {};
  items.forEach(i => {
    (byArea[i.area_id || 0] = byArea[i.area_id || 0] || []).push(i);
  });
  const areas = (state.areas || []).filter(a => a.type === "standard" && (byArea[a.id] || !narrowed && a.active));
  const secs = areas.map(a => ({
    key: `a${a.id}`,
    name: a.name,
    obj: `area:${a.id}`,
    areaId: a.id,
    paused: !a.active,
    items: byArea[a.id] || []
  }));
  const known = new Set(areas.map(a => a.id));
  const loose = items.filter(i => !known.has(i.area_id));
  if (loose.length) secs.push({
    key: "none",
    name: "General",
    areaId: 0,
    items: loose
  });
  const at = new Map(areaOrderIds().map((id, n) => [ id, n ]));
  secs.sort((x, y) => at.get(x.areaId) - at.get(y.areaId));
  if (inboxItems.length) secs.push({
    key: "in",
    name: "In",
    sub: "not yet clarified",
    inbox: true,
    items: inboxItems
  });
  return secs;
}

function mapIndexSpy(body) {
  const secs = [ ...body.querySelectorAll(".mp-sec[data-sec]") ];
  if (!secs.length) return;
  const at = body.scrollTop;
  const first = secs[0].getBoundingClientRect().top;
  const tops = secs.map(sec => sec.getBoundingClientRect().top - first);
  const end = body.scrollHeight - body.clientHeight;
  let cur = 0;
  tops.forEach((y, n) => {
    if (at >= y - 40) cur = n;
  });
  secs.forEach((sec, n) => {
    const btn = body.querySelector(`.mp-idx[data-go="${sec.dataset.sec}"]`);
    if (!btn) return;
    const next = n + 1 < tops.length ? tops[n + 1] : Math.max(end, tops[n] + 1);
    const read = Math.max(0, Math.min(1, (at - tops[n]) / (next - tops[n])));
    btn.style.setProperty("--read", read.toFixed(3));
    btn.classList.toggle("on", n === cur);
    if (n === cur) btn.setAttribute("aria-current", "true"); else btn.removeAttribute("aria-current");
  });
}

function wireMapIndex(body) {
  body.querySelectorAll(".mp-idx[data-go]").forEach(btn => btn.addEventListener("click", () => {
    const sec = body.querySelector(`.mp-sec[data-sec="${btn.dataset.go}"]`);
    if (sec) body.scrollTop += sec.getBoundingClientRect().top - body.getBoundingClientRect().top - 8;
  }));
  body.querySelectorAll(".mp-add-area").forEach(btn => btn.addEventListener("click", () => {
    openSeSheet("area", null, async () => {
      closeSeSheet();
      await refreshMap();
    });
  }));
  mapIndexSpy(body);
}

async function mapAddItem(content, patch) {
  const res = await apiSend("/api/inbox", "POST", {
    content: content,
    status: "active"
  }).catch(() => null);
  if (!res || !res.ok) {
    toast("Could not add that — it is still in the box");
    return null;
  }
  const item = await res.json();
  await apiSend(`/api/inbox/${item.id}`, "PATCH", {
    status: "active",
    on_projects: 1,
    ...patch
  });
  pushUndo(`added "${content}"`, async () => {
    await apiSend(`/api/inbox/${item.id}`, "DELETE");
    await refreshAfterUndo();
  });
  await refreshMap();
  mapRevealSel(item.id);
  return item;
}

function mapRevealSel(id) {
  mapView.sel = id;
  const row = mapSelSync();
  if (row && row.dataset.id === String(id)) row.scrollIntoView({
    block: "nearest"
  });
}

function wireMapAdds(body) {
  body.querySelectorAll(".add-zone[data-add-area]").forEach(zone => {
    const areaId = zone.dataset.addArea ? parseInt(zone.dataset.addArea) : null;
    const sec = zone.closest(".mp-sec").dataset.sec;
    wireAddZone(zone, async (content, keepOpen) => {
      const item = await mapAddItem(content, {
        area_id: areaId
      });
      const again = keepOpen && document.querySelector(`#map-overlay .mp-sec[data-sec="${sec}"] > .add-zone`);
      if (item && again) again.querySelector(".add-zone-fill").click();
      return item;
    });
  });
  body.querySelectorAll(".add-zone[data-add-proj]").forEach(zone => {
    const id = parseInt(zone.dataset.addProj);
    wireAddZone(zone, async (content, keepOpen) => {
      const item = await mapAddItem(content, {
        project_id: id
      });
      if (item && keepOpen) mapOpenKidZone(id);
      return item;
    });
  });
}

function mapOpenKidZone(id) {
  const standing = document.querySelector(`#map-overlay .add-zone[data-add-proj="${id}"] .add-zone-fill`);
  if (standing) {
    standing.click();
    return;
  }
  const open = document.querySelector("#map-overlay .add-zone[data-add-kid] .add-zone-input");
  if (open) {
    open.focus();
    return;
  }
  const row = document.querySelector(`#map-overlay .map-row[data-id="${id}"]`);
  if (!row) return;
  const kids = row.nextElementSibling && row.nextElementSibling.classList.contains("map-kids") ? row.nextElementSibling : null;
  const holder = document.createElement("div");
  holder.className = "map-kids";
  holder.innerHTML = addZoneHtml("Add an action inside", "", "data-add-kid");
  const zone = holder.firstElementChild;
  let gone = false;
  if (kids) kids.appendChild(zone); else row.after(holder);
  wireAddZone(zone, async (content, keepOpen) => {
    const item = await mapAddItem(content, {
      project_id: id
    });
    if (item && keepOpen) mapOpenKidZone(id);
    return item;
  }, () => {
    if (gone) return;
    gone = true;
    (kids ? zone : holder).remove();
  });
  zone.querySelector(".add-zone-fill").click();
}

async function refreshMap() {
  const [items, projects, inbox, areas, todo, vision, settings, placed] = await Promise.all([ apiGet("/api/map", state.mapItems || []), apiGet("/api/projects", state.projects || []), apiGet("/api/inbox", state.inbox || []), apiGet("/api/areas", state.areas || []), apiGet("/api/inbox/active", null), apiGet("/api/vision", state.vision || []), apiGet("/api/settings", null), apiGet(`/api/engage/placements?from=${wallDay()}`, null) ]);
  if (Array.isArray(placed)) mapView.placed = new Set(placed.map(p => p.item_id));
  state.vision = vision;
  if (settings) state.settings = settings;
  state.mapItems = items;
  state.projects = projects;
  state.inbox = inbox;
  state.areas = areas;
  if (Array.isArray(todo)) mapView.todo = new Set(todo.map(i => i.id));
  renderMap();
}

function dragEdgeScroll(el) {
  if (el.__dragScroll) return;
  el.__dragScroll = true;
  el.addEventListener("dragover", e => {
    const r = el.getBoundingClientRect();
    const EDGE = 56;
    if (e.clientY < r.top + EDGE) el.scrollTop -= 16; else if (e.clientY > r.bottom - EDGE) el.scrollTop += 16;
  });
}

function mapSortOn() {
  return localStorage.getItem("mapSort") !== "off";
}

function mapSortRank(i, todayStr) {
  if (mapScheduled(i, todayStr)) return [ 2, i.defer_until ];
  const due = dueOf(i);
  return due ? [ 0, due ] : [ 1, "" ];
}

function mapSortSiblings(list, todayStr) {
  if (!mapSortOn()) return list;
  return list.map((i, n) => [ mapSortRank(i, todayStr), n, i ]).sort((a, b) => a[0][0] - b[0][0] || a[0][1].localeCompare(b[0][1]) || a[1] - b[1]).map(x => x[2]);
}

function mapAreaForest(areaItems, todayStr) {
  const inView = new Set(areaItems.map(i => i.id));
  const kidsOf = {};
  const roots = [];
  areaItems.forEach(item => {
    const pid = item.project_id && inView.has(item.project_id) ? item.project_id : null;
    if (pid) (kidsOf[pid] = kidsOf[pid] || []).push(item); else roots.push(item);
  });
  const isProj = r => r.kind === "project";
  const live = mapSortSiblings(roots.filter(r => !mapScheduled(r, todayStr)), todayStr);
  const later = roots.filter(r => mapScheduled(r, todayStr)).sort((a, b) => a.defer_until.localeCompare(b.defer_until));
  return {
    roots: [ ...live.filter(isProj), ...live.filter(r => !isProj(r)), ...later ],
    kids: item => mapSortSiblings(kidsOf[item.id] || [], todayStr)
  };
}

function mapPriorityClass(item) {
  const p = PRIORITY_TAGS.find(t => ownTags(item).includes(t));
  return p ? ` map-row-${p}` : "";
}

function wireMapRows(body, byId, afterFn) {
  const after = afterFn || (async () => {
    await refreshMap();
    await refreshActiveItems();
  });
  body.querySelectorAll(".map-row").forEach(row => {
    const id = parseInt(row.dataset.id);
    onTapOrDouble(row, () => {
      const item = byId[id];
      if (item) mapOpenRow(item, after);
    }, () => {
      const span = row.querySelector(".map-text");
      const item = byId[id];
      if (!item || !span) return;
      inlineEdit(span, {
        value: item.content,
        row: row,
        onCancel: after,
        onCommit: async content => {
          undoablePatch(item, [ "content" ], `renamed "${item.content}"`);
          await patchInboxItem(id, {
            content: content
          });
          await after();
        }
      });
    });
  });
  body.querySelectorAll(".map-open").forEach(btn => {
    btn.addEventListener("click", () => {
      const item = byId[parseInt(btn.dataset.id)];
      if (item) mapOpenRow(item, after);
    });
  });
}

function mapOpenRow(item, after, flow = mapClarifyFlow(item)) {
  if (!clarifyView.open || !clarifyView.picking) return openClarifyForItem(item, after, flow);
  const snap = clarifySnapshot();
  clarifyView.picking = null;
  return openClarifyForItem(item, async () => {
    await after();
    clarifyRestore(snap);
    renderClarify();
  }, flow);
}

function mapDay(ymd, more = {}) {
  const away = Math.round((new Date(ymd + "T12:00:00") - new Date(wallDay() + "T12:00:00")) / 864e5);
  const year = away > 365 || away < -180 || away < 0 && ymd.slice(0, 4) !== wallDay().slice(0, 4);
  return new Date(ymd + "T12:00:00").toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...year ? {
      year: "numeric"
    } : {},
    ...more
  });
}

function dueWords(due, more) {
  const today = wallDay();
  return due === today ? "due today" : `${due < today ? "was due" : "due"} ${mapDay(due, more)}`;
}

function mapClarifyFlow(item) {
  return item.status ? "project" : null;
}

function renderMap() {
  const body = document.getElementById("map-body");
  if (!body) return;
  const todayStr = wallDay();
  hzMenu.render();
  const onProjects = mapView.horizon === "projects";
  [ "map-filter", "map-search", "map-q-count" ].forEach(id => document.getElementById(id).classList.toggle("hidden", !onProjects));
  if (!onProjects) {
    renderHorizon(body);
    return;
  }
  mapFilter.render();
  const q = mapView.q.trim();
  const items = mapVisibleItems(state.mapItems || [], todayStr, !!q);
  const inboxItems = mapInboxItems();
  const byId = {};
  items.forEach(i => {
    byId[i.id] = i;
  });
  inboxItems.forEach(i => {
    byId[i.id] = i;
  });
  const stalled = new Set((state.projects || []).filter(p => !p.action_count).map(p => p.id));
  const badge = (item, alone) => {
    const parts = [];
    if (item.status === "waiting") parts.push('<span class="mp-wait">waiting</span>');
    if (mapScheduled(item, todayStr)) parts.push(`starts ${mapDay(item.defer_until)}`);
    const due = dueOf(item);
    if (due && (alone || item.deadline === due)) {
      parts.push(due <= todayStr ? `<span class="mp-hot">${dueWords(due)}</span>` : dueWords(due));
    }
    if (item.sent_from) parts.push(item.sent_from === "T" ? "on the to-do list" : "on the calendar");
    if (item.pushed >= 3) {
      parts.push(`<span title="Not-today'd ${item.pushed} times — too big, not real, or being avoided">pushed ${item.pushed}x</span>`);
    }
    return parts.join(", ");
  };
  const chainN = {};
  {
    const byProj = {};
    items.forEach(i => {
      if (i.project_id && i.kind !== "project") {
        (byProj[i.project_id] = byProj[i.project_id] || []).push(i);
      }
    });
    Object.values(byProj).forEach(acts => Object.assign(chainN, chainNumbers(acts)));
  }
  const rowHtml = item => {
    const isProject = item.kind === "project";
    const isStalled = isProject && stalled.has(item.id);
    const meta = badge(item);
    return `<div class="map-row${isProject ? " map-row-project" : ""}${isStalled ? " map-row-stalled" : ""}" data-id="${item.id}" draggable="true">\n      ${chainN[item.id] ? `<span class="cl-chain-n" title="Position in this project's dependency chain">[${chainN[item.id]}]</span>` : ""}\n      <span class="map-text" title="Tap to clarify · double-click to rename">${escHtml(item.content)}</span>\n      ${meta ? `<span class="mp-meta">${meta}</span>` : ""}\n    </div>`;
  };
  const areaTreeHtml = areaItems => {
    const forest = mapAreaForest(areaItems, todayStr);
    const subtree = item => {
      const kids = forest.kids(item);
      const zone = item.kind === "project" ? addZoneHtml(`Add to ${item.content}`, "", `data-add-proj="${item.id}"`) : "";
      return rowHtml(item) + (kids.length || zone ? `<div class="map-kids">${kids.map(subtree).join("")}${zone}</div>` : "");
    };
    return forest.roots.map(subtree).join("");
  };
  const inboxRows = list => list.map(i => `<div class="map-row map-row-in" data-id="${i.id}">\n        <span class="map-text" title="Tap to clarify · double-click to reword">${escHtml(i.content)}</span>\n      </div>`).join("");
  const qLower = q.toLowerCase();
  const countEl = document.getElementById("map-q-count");
  if (q) {
    const parentOf = {};
    items.forEach(i => {
      parentOf[i.id] = i.project_id;
    });
    const crumb = i => {
      const parts = [];
      if (i.domain_name) parts.push(i.domain_name);
      if (i.area_name) parts.push(i.area_name);
      const p = i.project_id && byId[i.project_id];
      if (p) parts.push(p.content);
      return parts.join(" › ");
    };
    const hits = [ ...items, ...inboxItems ].map(i => {
      const sub = (i.content || "").toLowerCase().includes(qLower);
      const score = relScore(q, i.content || "");
      return {
        i: i,
        sub: sub,
        score: score
      };
    }).filter(h => h.sub || h.score >= .5).sort((a, b) => b.sub - a.sub || b.score - a.score || (a.i.content || "").localeCompare(b.i.content || ""));
    if (countEl) countEl.textContent = `${hits.length} of ${items.length + inboxItems.length}`;
    body.innerHTML = `<div class="mp-page mp-searching"><div class="mp-main"><section class="mp-sec">\n      <h2 class="mp-sec-title">Search<span class="mp-sub">${hits.length} found</span></h2>${hits.length ? hits.map(({i: i}) => {
      const isIn = !i.status || i.status === "in";
      const isProject = i.kind === "project";
      return `<div class="map-row map-row-hit${isProject ? " map-row-project" : ""}${isProject && stalled.has(i.id) ? " map-row-stalled" : ""}${isIn && !i.area_id ? " map-row-in" : ""}${mapPriorityClass(i)}" data-id="${i.id}">\n        <span class="map-text" title="Tap to clarify · double-click to rename">${escHtml(i.content)}</span>\n        <span class="mp-meta">${[ badge(i, true), `<span class="map-crumb">${escHtml(crumb(i)) || "in"}</span>` ].filter(Boolean).join(" · ")}</span>\n      </div>`;
    }).join("") : `<div class="empty">Nothing matches "${escHtml(q)}".</div>`}</section></div></div>`;
    wireMapRows(body, byId);
    mapSelSync();
    return;
  }
  if (countEl) countEl.textContent = "";
  const secs = mapSections(items, inboxItems);
  const secHtml = sec => {
    const rows = sec.inbox ? inboxRows(sec.items) : areaTreeHtml(sec.items);
    return `<section class="mp-sec" data-sec="${sec.key}"${sec.inbox ? "" : ` data-drop-area="${sec.areaId || ""}"`}>\n      <h2 class="mp-sec-title"${sec.obj ? ` data-obj="${sec.obj}"` : ""}${sec.areaId ? ' title="Double-click to rename"' : ""}><span class="mp-sec-name">${escHtml(sec.name)}</span>${sec.paused ? '<span class="mp-sub">paused</span>' : ""}${sec.sub ? `<span class="mp-sub">${escHtml(sec.sub)}</span>` : ""}</h2>\n      ${sec.inbox ? rows : `${rows}${addZoneHtml(`Add to ${sec.name}`, "", `data-add-area="${sec.obj && sec.obj.startsWith("area:") ? sec.obj.slice(5) : ""}"`)}`}\n    </section>`;
  };
  const empty = `<div class="empty mp-none">${mapLens().key !== "all" || mapFilterExtras() ? `Nothing answers “${escHtml(mapLens().name)}”${mapFilterExtras() ? " with those filters" : ""}.` : "Nothing here yet — the to-do list holds what you will do; this holds the rest."}</div>`;
  body.innerHTML = `<div class="mp-page">\n    <nav class="mp-index">${secs.map(sec => `<button class="mp-idx" data-go="${sec.key}" data-name="${escHtml(sec.name)}"${sec.obj ? ` data-obj="${sec.obj}"` : ""}${sec.areaId != null ? ` data-area="${sec.areaId}" title="Drag to reorder"` : ""}${sec.inbox ? "" : ` data-drop-area="${sec.areaId || ""}"`}>${escHtml(sec.name)}</button>`).join("")}\n      <button class="mp-add-area mp-idx-add">+ Add area</button></nav>\n    <div class="mp-main">${secs.map(secHtml).join("") || empty}\n      <button class="mp-add-area mp-add-foot">+ Add area</button></div>\n  </div>`;
  const patchItem = (id, patch) => apiSend(`/api/inbox/${id}`, "PATCH", patch);
  const after = async () => {
    await refreshMap();
    await refreshActiveItems();
  };
  wireMapRows(body, byId);
  wireMapIndex(body);
  wireMapAdds(body);
  let dragId = null;
  const canDrop = (srcId, dstId) => {
    if (!srcId || srcId === dstId) return false;
    const src = byId[srcId];
    const dst = byId[dstId];
    if (!src || !dst) return false;
    if (src.project_id === dst.id) return false;
    let cur = dst;
    const seen = new Set;
    while (cur && cur.project_id && !seen.has(cur.id)) {
      if (cur.project_id === srcId) return false;
      seen.add(cur.id);
      cur = byId[cur.project_id];
    }
    return true;
  };
  body.querySelectorAll(".map-row:not(.map-row-in)").forEach(row => {
    const id = parseInt(row.dataset.id);
    row.addEventListener("dragstart", e => {
      const t = e.target.tagName;
      if (t === "INPUT" || t === "SELECT" || t === "BUTTON") {
        e.preventDefault();
        return;
      }
      dragId = id;
      row.classList.add("s2-item-dragging");
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", String(id));
    });
    row.addEventListener("dragend", () => {
      dragId = null;
      body.querySelectorAll(".s2-drop-target").forEach(x => x.classList.remove("s2-drop-target"));
      row.classList.remove("s2-item-dragging");
    });
    row.addEventListener("dragover", e => {
      if (!canDrop(dragId, id)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      row.classList.add("s2-drop-target");
    });
    row.addEventListener("dragleave", () => row.classList.remove("s2-drop-target"));
    row.addEventListener("drop", async e => {
      e.preventDefault();
      row.classList.remove("s2-drop-target");
      const srcId = dragId || parseInt(e.dataTransfer.getData("text/plain"));
      if (!canDrop(srcId, id)) return;
      dragId = null;
      if (byId[srcId]) undoablePatch(byId[srcId], [ "project_id", "area_id", "domain_id" ], `filed "${byId[srcId].content}"`);
      await patchItem(srcId, {
        project_id: id
      });
      await after();
    });
  });
  body.querySelectorAll("[data-drop-area]").forEach(target => {
    const areaId = target.dataset.dropArea ? parseInt(target.dataset.dropArea) : null;
    const over = e => dragId && !e.target.closest(".map-row") && byId[dragId] && (byId[dragId].area_id || null) !== areaId;
    target.addEventListener("dragover", e => {
      if (!over(e)) {
        target.classList.remove("s2-drop-target");
        return;
      }
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      target.classList.add("s2-drop-target");
    });
    target.addEventListener("dragleave", e => {
      if (!target.contains(e.relatedTarget)) target.classList.remove("s2-drop-target");
    });
    target.addEventListener("drop", e => {
      if (!over(e)) return;
      e.preventDefault();
      target.classList.remove("s2-drop-target");
      const item = byId[dragId];
      dragId = null;
      mapMoveToArea(item, areaId);
    });
  });
  body.querySelectorAll('.mp-sec-title[data-obj^="area:"] .mp-sec-name').forEach(span => {
    span.addEventListener("dblclick", () => mapRenameArea(parseInt(span.parentElement.dataset.obj.slice(5))));
  });
  wireAreaOrderDrag(body);
  const general = body.querySelector('.mp-sec[data-sec="none"] .mp-sec-title');
  if (general) general.addEventListener("contextmenu", e => {
    e.preventDefault();
    openObjectMenu(e.clientX, e.clientY, null, null, [ ...clarifyPickVerb({
      area: ""
    }), ...areaMoveVerbs(0) ]);
  });
  dragEdgeScroll(body);
  mapSelSync();
}

async function mapMoveToArea(item, areaId) {
  if (!item) return;
  const name = areaId ? ((state.areas || []).find(a => a.id === areaId) || {}).name : "General";
  undoablePatch(item, [ "project_id", "area_id", "domain_id" ], `moved "${item.content}" to ${name}`);
  await patchInboxItem(item.id, areaId ? {
    area_id: areaId,
    project_id: null
  } : {
    area_id: null,
    domain_id: null,
    project_id: null
  });
  await mapAfterWrite();
  mapRevealSel(item.id);
}

function mapAreaPicker(item) {
  const row = document.querySelector(`#map-body .map-row[data-id="${item.id}"]`);
  const r = row ? row.getBoundingClientRect() : {
    left: 40,
    bottom: 80
  };
  const here = item.area_id || null;
  const choices = [ {
    id: null,
    name: "General"
  }, ...(state.areas || []).filter(a => a.type === "standard" && a.active) ].filter(a => a.id !== here).map(a => ({
    label: a.name,
    run: () => mapMoveToArea(item, a.id)
  }));
  openObjectMenu(r.left + 24, r.bottom, null, null, choices, {
    filter: "Move to area…"
  });
}

async function mapListPicker(item) {
  const lists = await apiGet("/api/ref", null);
  if (!Array.isArray(lists)) {
    toast("Could not read the lists");
    return;
  }
  const choices = lists.filter(l => l.kind === "list").map(l => ({
    label: l.name,
    hint: refPath(lists, l.parent_id),
    run: () => mapMoveToList(item, l)
  })).sort((a, b) => a.label.localeCompare(b.label, undefined, {
    numeric: true,
    sensitivity: "base"
  }));
  if (!choices.length) {
    toast("There are no lists yet — make one on the Lists page");
    return;
  }
  const row = document.querySelector(`#map-body .map-row[data-id="${item.id}"]`);
  const r = row ? row.getBoundingClientRect() : {
    left: 40,
    bottom: 80
  };
  openObjectMenu(r.left + 24, r.bottom, null, null, choices, {
    filter: "Move to a list…"
  });
}

async function mapMoveToTodo(item) {
  const snap = await snapshotItem(item.id);
  if (!snap) {
    toast("Could not move it");
    return;
  }
  const res = await patchInboxItem(item.id, {
    status: "active",
    on_projects: 0,
    list_id: null,
    group_id: null,
    defer_until: null,
    ...item.status ? {
      sent_from: "T"
    } : {}
  }).catch(() => null);
  if (!res || res.ok === false) {
    toast("Could not move it");
    return;
  }
  pushUndo(`moved "${item.content}" to the to-do list`, async () => {
    await apiSend("/api/inbox/restore", "POST", snap);
    await refreshAfterUndo();
  });
  await mapAfterWrite();
  toast(mapView.todo.has(item.id) ? "Moved to the to-do list" : "Moved to the to-do list — it shows there once what it waits for is done");
}

async function mapMoveToCalendar(item) {
  await mapOpenRow(item, mapAfterWrite);
  await setClarifyFlow("calendar");
}

async function mapMoveToList(item, list) {
  const inside = [];
  const walk = id => (state.mapItems || []).filter(i => i.project_id === id).forEach(i => {
    inside.push(i);
    walk(i.id);
  });
  walk(item.id);
  const busy = inside.find(i => i.kind !== "project" && (mapView.todo.has(i.id) && onTodoList(i) || mapView.placed.has(i.id)));
  if (busy) {
    toast(`"${busy.content}" is on your to-do list or calendar — do it or take it off first`);
    return;
  }
  const res = await apiSend(`/api/inbox/${item.id}/to-list`, "POST", {
    list_id: list.id
  }).catch(() => null);
  const out = res && await res.json().catch(() => ({}));
  if (!res || !res.ok) {
    toast(out && out.error || "Could not move it");
    return;
  }
  pushUndo(`moved "${item.content}" to ${list.name}`, async () => {
    for (const snap of out.undo) await apiSend("/api/inbox/restore", "POST", snap);
    await refreshAfterUndo();
  });
  await mapAfterWrite();
  toast(`Moved to ${list.name}${out.steps ? ` — ${plural(out.steps, "step")} now in its notes` : ""}`);
}

function mapRenameArea(id) {
  const area = (state.areas || []).find(a => a.id === id);
  const span = document.querySelector(`#map-body .mp-sec-title[data-obj="area:${id}"] .mp-sec-name`);
  if (!area || !span) return;
  span.scrollIntoView({
    block: "nearest"
  });
  inlineEdit(span, {
    value: area.name,
    onCancel: refreshMap,
    onCommit: async name => {
      const old = area.name;
      const res = await apiSend(`/api/areas/${id}`, "PATCH", {
        name: name
      }).catch(() => null);
      if (!res || !res.ok) {
        toast("Could not rename that area");
        await refreshMap();
        return;
      }
      pushUndo(`renamed area "${old}"`, async () => {
        await apiSend(`/api/areas/${id}`, "PATCH", {
          name: old
        });
        await refreshAfterUndo();
      });
      await refreshVisible();
    }
  });
}

function areaOrderIds() {
  const ids = (state.areas || []).filter(a => a.type === "standard").map(a => a.id);
  const g = parseInt((state.settings || {}).general_area_position);
  ids.splice(Number.isNaN(g) ? ids.length : Math.min(g, ids.length), 0, 0);
  return ids;
}

async function setAreaOrder(ids, label) {
  const before = areaOrderIds();
  const res = await apiSend("/api/areas/order", "PUT", {
    ids: ids
  }).catch(() => null);
  if (!res || !res.ok) {
    toast("Could not reorder the areas");
    return;
  }
  pushUndo(label, async () => {
    await apiSend("/api/areas/order", "PUT", {
      ids: before
    });
    await refreshAfterUndo();
  });
  await refreshVisible();
}

function areaOrderMoved(id, to) {
  const ids = areaOrderIds();
  const from = ids.indexOf(id);
  if (from < 0) return null;
  ids.splice(from, 1);
  ids.splice(Math.max(0, Math.min(ids.length, to)), 0, id);
  return ids;
}

function wireAreaOrderDrag(body) {
  const btns = [ ...body.querySelectorAll(".mp-idx[data-area]") ];
  btns.forEach(btn => onPointerDrag(btn, {
    keepClick: true,
    start: e => {
      if (e.button) return null;
      const mids = btns.map(b => {
        const r = b.getBoundingClientRect();
        return r.top + r.height / 2;
      });
      const at = btns.indexOf(btn);
      let to = at;
      return {
        carry: [ btn ],
        move: y => {
          to = mids.filter(m => m < y).length;
          btns.forEach((b, n) => b.classList.toggle("mp-idx-before", n === to && n !== at && n !== at + 1));
          btn.classList.add("mp-idx-dragging");
        },
        end: () => {
          btns.forEach(b => b.classList.remove("mp-idx-before", "mp-idx-dragging"));
          const drawn = btns.map(b => parseInt(b.dataset.area));
          const moved = drawn.slice();
          moved.splice(at, 1);
          moved.splice(to > at ? to - 1 : to, 0, drawn[at]);
          if (moved.join() === drawn.join()) return;
          const all = areaOrderIds();
          let k = 0;
          setAreaOrder(all.map(id => drawn.includes(id) ? moved[k++] : id), "reordered the areas");
        }
      };
    }
  }));
}

registerObjectVerbs("mp-area", (kind, id, el) => {
  if (kind !== "area" || !el || !el.closest("#map-body")) return [];
  const aid = parseInt(id);
  return [ ...clarifyPickVerb({
    area: aid
  }), {
    label: "Rename",
    run: () => mapRenameArea(aid)
  }, ...areaMoveVerbs(aid) ];
});

function areaMoveVerbs(aid) {
  const ids = areaOrderIds();
  const at = ids.indexOf(aid);
  return [ at > 0 && {
    label: "Move up",
    run: () => setAreaOrder(areaOrderMoved(aid, at - 1), "moved an area up")
  }, at >= 0 && at < ids.length - 1 && {
    label: "Move down",
    run: () => setAreaOrder(areaOrderMoved(aid, at + 1), "moved an area down")
  } ].filter(Boolean);
}
