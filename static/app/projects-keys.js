function mapRows() {
  return [ ...document.querySelectorAll("#map-body .map-row[data-id]") ];
}

function mapSelSync() {
  const rows = mapRows();
  let row = rows.find(r => r.dataset.id === String(mapView.sel));
  if (!row) {
    row = rows[0];
    mapView.sel = row ? parseInt(row.dataset.id) : null;
  }
  rows.forEach(r => {
    r.classList.toggle("map-row-sel", r === row);
    r.classList.toggle("map-row-tmode", r === row && mapView.tMode);
    const armed = r === row && mapView.delArm === mapView.sel;
    r.classList.toggle("map-row-delarm", armed);
    r.classList.toggle("map-row-delholds", armed && projectHolds(mapView.sel));
  });
  return row;
}

function mapSelItem() {
  const id = mapView.sel;
  return (state.mapItems || []).find(i => i.id === id) || (state.inbox || []).find(i => i.id === id) || null;
}

function rowCursorStep(rows, id, step) {
  if (!rows.length) return null;
  const at = rows.findIndex(r => r.dataset.id === String(id));
  const next = rows[at < 0 ? 0 : Math.max(0, Math.min(rows.length - 1, at + step))];
  next.scrollIntoView({
    block: "nearest"
  });
  return parseInt(next.dataset.id);
}

function todoRowKeys(e, c) {
  if (e.ctrlKey || e.metaKey || e.altKey || typingIn(e.target)) return false;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const step = k === "Tab" ? c.tab ? e.shiftKey ? -1 : 1 : 0 : {
    ArrowDown: 1,
    j: 1,
    ArrowUp: -1,
    k: -1
  }[k];
  const at = c.cursor();
  if (step) {
    const id = rowCursorStep(c.rows(), at, at == null ? 0 : step);
    if (id == null) return false;
    e.preventDefault();
    c.select(id);
    return true;
  }
  if (at == null) return false;
  const flow = CLARIFY_FLOWS.find(f => f.route && f.k.toLowerCase() === k);
  if (k !== "Enter" && !flow) return false;
  const found = c.item(at);
  if (!found) return false;
  e.preventDefault();
  Promise.resolve(found).then(item => {
    if (!item) {
      toast("That to-do is gone");
      return;
    }
    if (c.leave) c.leave();
    openClarifyForItem(item, c.after).then(() => {
      if (flow) setClarifyFlow(flow.key);
    });
  });
  return true;
}

function noSurfaceOver() {
  const settings = document.getElementById("modal-overlay");
  return !(settings && !settings.classList.contains("hidden")) && !(clarifyView.open && !clarifyView.picking) && !entrySheet.open && !seSheet.kind && !objMenu.open && !occasionView.open && !ctxSheet.tag && !coachPrefs.open;
}

function typingIn(t) {
  return !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
}

function mapMoveSel(step) {
  const id = rowCursorStep(mapRows(), mapView.sel, step);
  if (id == null) return;
  mapView.sel = id;
  mapSelSync();
}

function mapKeysLive() {
  const ov = document.getElementById("map-overlay");
  return !!ov && !ov.classList.contains("hidden") && noSurfaceOver() && !mapView.menuOpen && mapView.horizon === "projects" && !hzView.menuOpen;
}

async function mapAfterWrite() {
  await refreshMap();
  await refreshActiveItems();
}

async function mapSetTags(item, tags, label) {
  undoablePatch(item, [ "tags" ], label);
  await patchInboxItem(item.id, {
    tags: tags.join(" ")
  });
  await mapAfterWrite();
}

function mapToggleIn(item, tag, drop, what) {
  const own = ownTags(item);
  const had = own.includes(tag);
  const rest = own.filter(t => !drop(t));
  return mapSetTags(item, had ? rest : [ ...rest, tag ], `${had ? "cleared" : "set"} ${what} ${tag} on "${item.content}"`);
}

const MAP_EST_KEYS = {
  ArrowLeft: "5m",
  ArrowUp: "15m",
  ArrowRight: "45m",
  ArrowDown: "2h"
};

function mapPromptDue(item) {
  openEntrySheet({
    title: `Due — ${item.content}`,
    when: {
      date: item.deadline || ""
    },
    save: async ({date: date}) => {
      if ((date || null) === (item.deadline || null)) return;
      undoablePatch(item, [ "deadline" ], `due date on "${item.content}"`);
      await patchInboxItem(item.id, {
        deadline: date || null
      });
      await mapAfterWrite();
    }
  });
}

async function mapPromptShow(item) {
  const snap = await snapshotItem(item.id);
  const prevPlaces = snap && snap.placements || [];
  const onDay = prevPlaces.find(p => p.date === item.defer_until);
  openEntrySheet({
    title: `Show on — ${item.content}`,
    when: {
      date: item.defer_until || "",
      minute: onDay ? onDay.minute : null,
      withTime: true
    },
    save: async ({date: date, minute: minute}) => {
      const prevDefer = item.defer_until || null;
      const placing = !!date && minute != null;
      pushUndo(`show-on date for "${item.content}"`, async () => {
        await patchInboxItem(item.id, {
          defer_until: prevDefer
        });
        if (placing) {
          await apiSend(`/api/engage/placements/${item.id}?date=${date}`, "DELETE");
          for (const p of prevPlaces) {
            await apiSend("/api/engage/placements", "POST", {
              item_id: item.id,
              date: p.date,
              minute: p.minute,
              anchor: p.anchor || null
            });
          }
        }
        await refreshAfterUndo();
      });
      await patchInboxItem(item.id, {
        defer_until: date || null
      });
      stickyRemember("showDate", date || "");
      if (placing) {
        for (const p of prevPlaces) {
          await apiSend(`/api/engage/placements/${item.id}?date=${p.date}`, "DELETE");
        }
        await apiSend("/api/engage/placements", "POST", {
          item_id: item.id,
          date: date,
          minute: minute
        });
      }
      await mapAfterWrite();
    }
  });
}

async function mapDeleteSel(item, keep) {
  if (item.kind === "project" && mapView.delArm !== item.id) {
    mapView.delArm = item.id;
    mapSelSync();
    return;
  }
  mapView.delArm = null;
  const rows = mapRows();
  const at = rows.findIndex(r => r.dataset.id === String(item.id));
  const next = rows[at + 1] || rows[at - 1];
  const gone = item.kind === "project" ? await undoableProjectDelete(item, keep) : await undoableDelete(item.id, `deleted "${item.content}"`);
  if (!gone) {
    mapSelSync();
    return;
  }
  mapView.sel = next ? parseInt(next.dataset.id) : null;
  await mapAfterWrite();
}

function mapPromptLocation(item) {
  const bound = [ ...new Set((state.tagLocations || []).map(b => b.tag)) ].sort();
  openEntrySheet({
    title: `Location — ${item.content}`,
    placeholder: "Where? e.g. home, office, errands",
    suggest: bound,
    button: "Add",
    closeOnAdd: true,
    add: async raw => {
      const tag = raw.trim().toLowerCase().replace(/^[#@]/, "").replace(/\s+/g, "-").replace(/[^a-z0-9_-]/g, "");
      if (!tag) {
        toast("A location is letters, numbers and dashes");
        return;
      }
      const own = ownTags(item);
      if (own.includes(tag)) return;
      await mapSetTags(item, [ ...own, tag ], `location ${tag} on "${item.content}"`);
    }
  });
}

let mapAltAlone = false;

document.addEventListener("keydown", e => {
  mapAltAlone = e.key === "Alt" && !e.repeat ? true : e.key === "Alt" && mapAltAlone;
}, true);

document.addEventListener("keyup", e => {
  if (e.key !== "Alt" || !mapAltAlone) return;
  mapAltAlone = false;
  if (!mapKeysLive() || typingIn(e.target)) return;
  const item = mapSelItem();
  const verb = item && mapRowVerbs(item).find(v => v.key === "Alt");
  if (!verb) return;
  e.preventDefault();
  verb.run();
});

document.addEventListener("keydown", e => {
  if (!mapKeysLive()) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (typingIn(e.target)) return;
  if (e.key === "Shift") return;
  const item = mapSelItem();
  if (mapView.delArm != null && ![ "Backspace", "Delete", "Shift" ].includes(e.key)) {
    mapView.delArm = null;
    mapSelSync();
  }
  if (mapView.tMode) {
    mapView.tMode = false;
    mapSelSync();
    const est = item && mapRowVerbs(item).find(v => v.key === `t ${e.key}`);
    if (est) {
      e.preventDefault();
      est.run();
      return;
    }
    if (e.key === "Escape") {
      e.stopImmediatePropagation();
      return;
    }
  }
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    mapMoveSel(e.key === "ArrowDown" ? 1 : -1);
    return;
  }
  if (!item) return;
  const combo = (e.shiftKey ? "Shift+" : "") + (e.key === "Delete" ? "Backspace" : e.key.length === 1 ? e.key.toLowerCase() : e.key);
  if (combo === "t") {
    mapView.tMode = true;
    mapSelSync();
    return;
  }
  const verb = mapRowVerbs(item).find(v => v.key === combo);
  if (!verb) return;
  e.preventDefault();
  verb.run();
});

function mapRowVerbs(item) {
  const filed = !!item.status;
  const project = item.kind === "project";
  const parked = item.status === "on_hold";
  const own = ownTags(item);
  const multi = own.includes("multitask");
  const holds = project && projectHolds(item.id);
  const del = keep => ({
    danger: !keep,
    run: () => mapDeleteSel(item, keep),
    pick: () => {
      mapView.delArm = item.id;
      mapDeleteSel(item, keep);
    }
  });
  const est = (key, tag) => ({
    key: `t ${key}`,
    menu: false,
    hint: `t ${{
      ArrowLeft: "←",
      ArrowUp: "↑",
      ArrowRight: "→",
      ArrowDown: "↓"
    }[key]}`,
    label: `${own.includes(tag) ? "Clear estimate" : "Estimate"} ${tag}`,
    run: () => mapToggleIn(item, tag, x => EST_TAGS.includes(x) || /^\d+[mh]$/.test(x), "estimate")
  });
  return [ {
    key: "Enter",
    hint: "⏎",
    label: "Clarify…",
    run: () => mapOpenRow(item, mapAfterWrite)
  }, {
    key: "r",
    label: "Rename",
    run: () => {
      const text = document.querySelector("#map-body .map-row-sel .map-text");
      if (text) text.dispatchEvent(new MouseEvent("dblclick", {
        bubbles: true
      }));
    }
  }, filed && {
    key: "Shift+ArrowRight",
    hint: "⇧→",
    label: "Add an action inside",
    run: () => mapOpenKidZone(item.id)
  }, filed && {
    key: "Alt",
    hint: "Alt",
    label: "Move to area…",
    run: () => mapAreaPicker(item)
  }, !project && {
    key: "Shift+t",
    hint: "⇧T",
    label: "Move to to-do",
    run: () => mapMoveToTodo(item)
  }, !project && {
    key: "Shift+c",
    hint: "⇧C",
    label: "Move to calendar…",
    run: () => mapMoveToCalendar(item)
  }, filed && {
    key: "Shift+l",
    hint: "⇧L",
    label: "Move to a list…",
    run: () => mapListPicker(item)
  }, filed && {
    key: "Shift+p",
    hint: "⇧P",
    label: project ? "Back to an action" : "Make it a project",
    run: () => {
      if (project && (state.mapItems || []).some(i => i.project_id === item.id)) {
        toast("It holds actions, so it stays a project");
        return;
      }
      undoablePatch(item, [ "kind" ], `${project ? "unmade" : "made"} "${item.content}" a project`);
      patchInboxItem(item.id, {
        kind: project ? "item" : "project"
      }).then(async () => {
        await mapAfterWrite();
        mapRevealSel(item.id);
        if (!project) mapOpenKidZone(item.id);
      });
    }
  }, ...[ "1", "2", "3" ].map(n => ({
    key: n,
    menu: false,
    label: `${own.includes("p" + n) ? "Clear priority" : "Priority"} ${n}`,
    run: () => mapToggleIn(item, `p${n}`, x => PRIORITY_TAGS.includes(x), "priority")
  })), {
    key: "d",
    label: "Due…",
    run: () => mapPromptDue(item)
  }, {
    key: "s",
    label: "Show on…",
    run: () => mapPromptShow(item)
  }, ...Object.entries(MAP_EST_KEYS).map(([key, tag]) => est(key, tag)), {
    key: "m",
    menu: false,
    label: multi ? "Clear multitask" : "Multitask",
    run: () => mapSetTags(item, multi ? own.filter(x => x !== "multitask") : [ ...own, "multitask" ], `${multi ? "cleared" : "set"} multitask on "${item.content}"`)
  }, {
    key: "l",
    menu: false,
    label: "Location…",
    run: () => mapPromptLocation(item)
  }, {
    key: "p",
    menu: parked,
    label: parked ? "Bring back from someday" : "Park in someday",
    run: () => {
      undoablePatch(item, [ "status" ], `${parked ? "un-parked" : "parked"} "${item.content}"`);
      patchInboxItem(item.id, {
        status: parked ? "active" : "on_hold"
      }).then(async () => {
        await mapAfterWrite();
        if (!parked && mapLens().key !== "someday") toast("Parked — see it with View → Someday / maybe");
      });
    }
  }, {
    key: "Backspace",
    hint: "⌫",
    label: holds ? "Delete with actions" : project ? "Delete project" : "Delete",
    ...del(false)
  }, holds && {
    key: "Shift+Backspace",
    hint: "⇧⌫",
    label: "Delete, keep actions",
    ...del(true)
  } ].filter(Boolean);
}

document.addEventListener("contextmenu", e => {
  const row = e.target.closest && e.target.closest("#map-overlay .map-row[data-id]");
  if (!row) return;
  e.preventDefault();
  mapView.sel = parseInt(row.dataset.id);
  mapSelSync();
  const item = mapSelItem();
  if (!item) return;
  openObjectMenu(e.clientX, e.clientY, "item", item.id, [ ...item.kind === "project" ? clarifyPickVerb({
    projectId: item.id
  }) : [], ...mapRowVerbs(item).filter(v => v.menu !== false).map(v => ({
    label: v.label,
    hint: v.hint || v.key.toUpperCase(),
    danger: v.danger,
    run: v.pick || v.run
  })) ]);
});

swipeRows("#map-body .map-row[data-id]", row => {
  const item = (state.mapItems || []).find(i => i.id === parseInt(row.dataset.id));
  if (!item) return [];
  const verbs = mapRowVerbs(item);
  const on = key => {
    const v = verbs.find(x => x.key === key);
    return v && {
      label: v.label,
      danger: v.danger,
      run: () => {
        mapView.sel = item.id;
        mapSelSync();
        (v.pick || v.run)();
      }
    };
  };
  return [ rowMoreVerb(row), on("p"), on("Backspace") ];
});

function mapMarkdown() {
  const todayStr = wallDay();
  const items = mapVisibleItems(state.mapItems || [], todayStr);
  const inbox = mapInboxItems();
  const line = (i, depth) => {
    const bits = [];
    if (i.status === "waiting") bits.push(`waiting${i.waiting_on ? ` on ${i.waiting_on}` : ""}`);
    const due = dueOf(i);
    if (due) bits.push(dueWords(due, {
      weekday: "short"
    }));
    if (i.defer_until && i.defer_until > todayStr) bits.push(`starts ${mapDay(i.defer_until, {
      weekday: "short"
    })}`);
    const tags = ownTags(i).map(x => `#${x}`).join(" ");
    return `${"  ".repeat(depth)}- ${i.kind === "project" ? `**${i.content}**` : i.content}${bits.length ? ` — ${bits.join(" · ")}` : ""}${tags ? `  ${tags}` : ""}`;
  };
  const forestLines = areaItems => {
    const f = mapAreaForest(areaItems, todayStr);
    const out = [];
    const walk = (i, depth) => {
      out.push(line(i, depth));
      f.kids(i).forEach(k => walk(k, depth + 1));
    };
    f.roots.forEach(r => walk(r, 0));
    return out;
  };
  const extras = mapFilterExtras();
  const out = [ `# MAP — ${mapDay(todayStr, {
    weekday: "short"
  })}`, "", `_${mapLens().name}${extras ? ` · ${plural(extras, "filter")}` : ""} · ${plural(items.length + inbox.length, "item")}_`, "" ];
  mapSections(items, inbox).forEach(sec => {
    out.push(`## ${sec.name}${sec.sub ? ` — ${sec.sub}` : ""}`, "");
    if (sec.inbox) {
      out.push(...sec.items.map(i => line(i, 0)), "");
      return;
    }
    const rows = forestLines(sec.items);
    if (rows.length) out.push(...rows, "");
  });
  return out.join("\n");
}

async function exportMap() {
  const text = mapMarkdown();
  const name = `map-${wallDay()}.md`;
  const copied = await copyText(text);
  const path = await saveDownload(name, text, "text/markdown");
  toast(`Saved ${path || name} to Downloads${copied ? " — and copied" : ""}`);
}

async function refreshActiveItems() {
  await refreshEngage();
}
