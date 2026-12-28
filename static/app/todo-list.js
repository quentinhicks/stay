function todoOrder(a, b) {
  return (a.entered_at || a.captured_at || "").localeCompare(b.entered_at || b.captured_at || "") || a.id - b.id;
}

function todoCurrentId(sorted) {
  return (sorted.filter(i => i.started_at).pop() || {}).id;
}

function todoBoxTitle(i, current) {
  return current ? "Working on this — tap when done · hold if not finished: back to the end" : i.started_at ? "Dotted — tap when done · hold to clear the dot" : "Tap to dot (preselect) · tap again when done";
}

function todoActs(s) {
  const dot = async id => {
    const item = s.find(id)[0];
    if (!item) return;
    undoablePatch(item, [ "started_at" ], item.started_at ? `undotted "${item.content}"` : `dotted "${item.content}"`);
    const started_at = item.started_at ? null : (new Date).toISOString();
    s.find(id).forEach(i => {
      i.started_at = started_at;
    });
    s.redraw();
    await s.track(() => patchInboxItem(id, {
      started_at: started_at
    }));
  };
  const reenter = async id => {
    const item = s.find(id)[0];
    if (!item) return;
    undoablePatch(item, [ "entered_at", "started_at" ], `put "${item.content}" back at the end`);
    s.find(id).forEach(i => {
      i.started_at = null;
      i.entered_at = "￿";
    });
    s.redraw();
    await s.track(() => patchInboxItem(id, {
      entered_at: "now",
      started_at: null
    }));
  };
  const done = async id => {
    const item = s.find(id)[0];
    s.drop(id);
    s.redraw();
    await s.track(() => undoableDelete(id, `completed "${item && item.content || "action"}"`));
  };
  const menu = (id, canReenter, more) => {
    const item = s.find(id)[0];
    if (!item) return [];
    return [ {
      label: "Clarify…",
      run: more.clarify
    }, {
      label: "Done",
      run: () => done(id)
    }, {
      label: item.started_at ? "Remove the dot" : "Dot",
      run: () => dot(id)
    }, ...canReenter ? [ {
      label: "To the end",
      run: () => reenter(id)
    } ] : [], {
      label: "Rename",
      run: more.rename
    } ];
  };
  return {
    tap: id => {
      const item = s.find(id)[0];
      return item && !item.started_at ? dot(id) : done(id);
    },
    menu: menu,
    swipe: (id, canReenter) => [ canReenter ? {
      label: "To the end",
      run: () => reenter(id)
    } : {
      label: "Dot",
      run: () => dot(id)
    }, {
      label: "Done",
      run: () => done(id)
    } ]
  };
}

function addZoneHtml(placeholder, mark, attrs) {
  return `<div class="add-zone"${attrs ? " " + attrs : ""}>\n    <div class="add-zone-row hidden">${mark || ""}\n      <input type="text" class="add-zone-input" placeholder="${escHtml(placeholder)}" autocomplete="off"></div>\n    <div class="add-zone-fill" title="Click to add"></div></div>`;
}

function wireAddZone(zone, add, onClose) {
  const row = zone.querySelector(".add-zone-row");
  const input = zone.querySelector(".add-zone-input");
  const close = () => {
    input.value = "";
    row.classList.add("hidden");
    if (onClose) onClose();
  };
  zone.querySelector(".add-zone-fill").addEventListener("click", () => {
    row.classList.remove("hidden");
    input.focus();
  });
  const commit = async keepOpen => {
    const content = input.value.trim();
    if (!content) {
      close();
      return;
    }
    input.value = "";
    if (!keepOpen) row.classList.add("hidden");
    if (!await add(content, keepOpen)) {
      input.value = content;
      row.classList.remove("hidden");
    }
  };
  input.addEventListener("keydown", e => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
      input.blur();
    } else if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      if (!input.value.trim()) {
        close();
        input.blur();
      } else commit(true);
    }
  });
  input.addEventListener("blur", () => {
    if (input.value.trim()) commit(false); else close();
  });
}

let egAddQueue = Promise.resolve();

async function addEngageTodo(content) {
  engageView.adding.push(content);
  renderEngage();
  egWrites++;
  let item = null;
  try {
    const req = egAddQueue.then(() => apiSend("/api/inbox", "POST", {
      content: content,
      status: "active"
    })).catch(() => null);
    egAddQueue = req;
    const res = await req;
    if (res && res.ok) item = await res.json();
  } finally {
    engageView.adding.splice(engageView.adding.indexOf(content), 1);
    if (item) {
      engageView.pool.push(item);
      engageView.allItems.push(item);
    }
    renderEngage();
    if (--egWrites === 0) refreshEngage();
  }
  if (!item) {
    toast("Could not add that — it is still in the box");
    return null;
  }
  pushUndo(`added "${content}"`, async () => {
    await apiSend(`/api/inbox/${item.id}`, "DELETE");
    await refreshAfterUndo();
  });
  return item;
}

function engageTodoList(nowMin, placedIds, routineAreaIds) {
  const {locOk: locOk, deviceOk: deviceOk, timeOk: timeOk, dayOk: dayOk} = engagePoolGates(nowMin);
  const today = wallDay(), over = placementsOver(nowMin);
  const scheduledIds = new Set(engageView.futurePlaced.filter(p => p.date !== today || !over.has(p.item_id)).map(p => p.item_id));
  const poolBase = engageView.pool.filter(i => onTodoList(i) && (!placedIds.has(i.id) || over.has(i.id)) && !scheduledIds.has(i.id) && !routineAreaIds.has(i.area_id));
  const pool = poolBase.filter(i => locOk(i) && deviceOk(i) && timeOk(i) && dayOk(i)).sort(todoOrder);
  const currentId = todoCurrentId(pool);
  return {
    pool: pool,
    currentId: currentId
  };
}

function placementsOver(nowMin) {
  const ends = new Map, starts = new Map;
  const walk = list => (list || []).forEach(b => {
    (b.tasks || []).forEach(t => ends.set(t.id, b.end));
    if (!starts.has(b.start)) starts.set(b.start, b.end);
    walk(b.kids);
  });
  walk(drawnSegments(engageView.segments));
  walk((engageView.plan || {}).frames);
  const events = new Map(dayTimedEvents(new Date).map(e => {
    const s = isoMin(e.start), end = isoMin(e.end);
    return [ eventKey(e), end < s ? DAY_MIN : end ];
  }));
  return new Set(engageView.placements.filter(p => {
    const end = ends.has(p.item_id) ? ends.get(p.item_id) : p.anchor && p.anchor !== "plan" ? events.get(p.anchor) : starts.get(p.minute);
    return end != null && end <= nowMin;
  }).map(p => p.item_id));
}

function nowMinute() {
  const d = new Date;
  return d.getHours() * 60 + d.getMinutes();
}

function todoRowHtml(i, current) {
  return `<div class="eg-row eg-pool-item${i.started_at ? " eg-inprog" : ""}${current ? " eg-current" : ""}" data-id="${i.id}">\n    ${egRowControl(i, i.started_at, todoBoxTitle(i, current))}\n    <span class="eg-text">${escHtml(i.content)}</span>\n    <span class="eg-tags">${dueChip(i, "eg-tag")}</span>\n  </div>`;
}

const engageActs = todoActs({
  find: id => [ ...engageView.pool, ...engageView.allItems ].filter(i => i.id === id),
  drop: id => {
    engageView.gone.add(id);
    engageView.pool = engageView.pool.filter(i => i.id !== id);
    engageView.allItems = engageView.allItems.filter(i => i.id !== id);
  },
  redraw: () => renderEngage(),
  track: async run => {
    egWrites++;
    try {
      return await run();
    } finally {
      if (--egWrites === 0) await (calWeek.on && currentRoute().startsWith("calendar") ? refreshVisible() : refreshEngage());
    }
  }
});

function wireTodoRow(row) {
  const id = parseInt(row.dataset.id);
  const item = () => [ ...engageView.pool, ...engageView.allItems ].find(i => i.id === id);
  const canReenter = () => row.matches("#cg-todos .eg-inprog");
  row.addEventListener("contextmenu", e => {
    e.preventDefault();
    openObjectMenu(e.clientX, e.clientY, null, null, engageActs.menu(id, canReenter(), {
      clarify: () => {
        if (item()) openClarifyForItem(item(), refreshVisible);
      },
      rename: () => rename(todoRowNow(row))
    }));
  });
  row.swipeVerbs = () => engageActs.swipe(id, canReenter());
  row.querySelector(".eg-check").addEventListener("click", async () => {
    if (justLongPressed()) return;
    await engageActs.tap(id);
  });
  onTapOrDouble(row, e => {
    const it = item();
    if (it && !e.target.closest(".eg-check")) openClarifyForItem(it, refreshVisible);
  }, e => {
    if (!e.target.closest(".eg-check")) rename(row);
  });
  const rename = on => {
    const it = item();
    if (!it || !on || !on.querySelector(".eg-text")) return;
    inlineEdit(on.querySelector(".eg-text"), {
      value: it.content,
      className: "s2-rename-input eg-renaming",
      onCancel: () => renderEngage(),
      onCommit: async content => {
        undoablePatch(it, [ "content" ], `renamed "${it.content}"`);
        await patchInboxItem(it.id, {
          content: content
        });
        await refreshVisible();
      }
    });
  };
}

function todoRowNow(row) {
  if (row.isConnected) return row;
  return [ ...document.querySelectorAll(".eg-pool-item[data-id], #tab-lists .ref-row[data-item]") ].find(r => r.offsetParent && (r.dataset.id || r.dataset.item) === (row.dataset.id || row.dataset.item)) || null;
}
