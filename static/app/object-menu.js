const OBJECT_KINDS = {
  gate: {
    noun: "gate",
    opensLabel: "Open in Gates…",
    opens: id => openGatesDashboard(id, calWeek.on && calWeek.objDate || viewDay()),
    find: id => (state.accountabilityNodes || []).find(n => String(n.id) === String(id))
  },
  mark: {
    noun: "time",
    opensLabel: "Set the usual time…",
    opens: role => openMarks(role, calWeek.objDate),
    find: role => role
  },
  area: {
    noun: "area",
    find: id => (state.areas || []).find(a => String(a.id) === String(id))
  },
  domain: {
    noun: "domain",
    find: id => (state.domains || []).find(d => String(d.id) === String(id))
  },
  location: {
    noun: "location",
    find: id => (state.locations || []).find(l => String(l.id) === String(id))
  },
  block: {
    noun: "block",
    find: id => beBlockGroups().find(g => g.rows.some(r => String(r.id) === String(id)))
  },
  metric: {
    noun: "metric",
    find: async id => ((await apiGet("/api/metrics/overview", {}) || {}).metrics || []).find(m => String(m.id) === String(id))
  },
  recurring: {
    noun: "recurring task",
    find: async id => (await apiGet("/api/recurring", [])).find(t => String(t.id) === String(id))
  },
  dayblock: {
    noun: "block",
    find: async id => {
      const r = await apiGet(`/api/day-blocks/${id}`, null);
      return r && r.id ? r : null;
    }
  },
  plan: {
    noun: "plan",
    opensLabel: "Edit plan…",
    opens: d => openDayPlan(d),
    find: d => d
  }
};

function beBlockGroups() {
  return groupBlocks(state.blocks || []).map((g, i) => ({
    ...g,
    id: `g${i}`
  }));
}

async function openObjectSheet(kind, id, returnTo) {
  const spec = OBJECT_KINDS[kind];
  if (spec && spec.opens) {
    spec.opens(id);
    return true;
  }
  if (!spec || !SETTINGS_SHEETS[kind]) {
    toast("Nothing edits that yet");
    return false;
  }
  let item = null;
  try {
    item = await spec.find(id);
  } catch (e) {
    item = null;
  }
  if (!item) {
    toast(`That ${spec.noun} is gone`);
    return false;
  }
  openSeSheet(kind, item, returnTo);
  return true;
}

const objMenu = {
  open: false
};

const OBJTAP_MS = 250;

const objTap = {
  el: null,
  timer: null
};

function objTapCancel() {
  if (objTap.timer) clearTimeout(objTap.timer);
  objTap.timer = null;
  objTap.el = null;
}

function objectMenuItems(kind, extra) {
  const spec = OBJECT_KINDS[kind];
  const items = (extra || []).slice();
  if (spec && spec.opens) {
    items.push({
      label: spec.opensLabel,
      edit: true
    });
  } else if (spec && SETTINGS_SHEETS[kind]) {
    items.push({
      label: `Edit ${spec.noun}…`,
      edit: true
    });
  }
  return items;
}

function askHere(btn, text, yes, run) {
  const r = btn.getBoundingClientRect();
  openObjectMenu(r.left, r.bottom + 6, null, null, [ {
    info: true,
    label: text
  }, {
    label: yes,
    danger: true,
    run: run
  } ]);
  document.querySelector("#obj-menu .om-item").focus();
}

function closeObjectMenu() {
  const el = document.getElementById("obj-menu");
  if (el) el.remove();
  const scrim = document.getElementById("obj-menu-scrim");
  if (scrim) scrim.remove();
  objMenu.open = false;
}

function openObjectMenu(x, y, kind, id, extra, opts) {
  closeObjectMenu();
  objTapCancel();
  const items = objectMenuItems(kind, extra);
  if (!items.length) return false;
  const asSheet = SHEET_AT_BOTTOM.matches;
  const el = document.createElement("div");
  el.id = "obj-menu";
  el.innerHTML = (opts && opts.filter ? `<input type="text" class="om-filter" placeholder="${escHtml(opts.filter)}" autocomplete="off">` : "") + items.map((it, i) => it.info ? `<div class="om-info">${escHtml(it.label)}</div>` : `<button class="om-item${it.danger ? " om-danger" : ""}" data-i="${i}">${escHtml(it.label)}${it.hint ? `<span class="om-key">${escHtml(it.hint)}</span>` : ""}</button>`).join("") + (asSheet ? '<button class="om-cancel">Cancel</button>' : "");
  if (asSheet) {
    el.classList.add("om-sheet");
    const scrim = document.createElement("div");
    scrim.id = "obj-menu-scrim";
    scrim.addEventListener("click", closeObjectMenu);
    document.body.appendChild(scrim);
    el.querySelector(".om-cancel").addEventListener("click", ev => {
      ev.stopPropagation();
      closeObjectMenu();
    });
  }
  document.body.appendChild(el);
  if (!asSheet) fitInViewport(el, x, y);
  objMenu.open = true;
  const openedAt = Date.now();
  el.querySelectorAll(".om-item").forEach(btn => {
    btn.addEventListener("click", ev => {
      ev.stopPropagation();
      if (Date.now() - openedAt < 250) return;
      const it = items[parseInt(btn.dataset.i)];
      closeObjectMenu();
      if (it.edit) openObjectSheet(kind, id); else if (it.run) it.run();
    });
  });
  const filter = el.querySelector(".om-filter");
  if (filter) {
    const shown = () => [ ...el.querySelectorAll(".om-item:not(.hidden)") ];
    const light = btn => el.querySelectorAll(".om-item").forEach(b => b.classList.toggle("om-lit", b === btn));
    filter.addEventListener("input", () => {
      const q = filter.value.trim().toLowerCase();
      el.querySelectorAll(".om-item").forEach(b => b.classList.toggle("hidden", !items[parseInt(b.dataset.i)].label.toLowerCase().includes(q)));
      light(shown()[0]);
    });
    filter.addEventListener("keydown", ev => {
      ev.stopPropagation();
      const list = shown();
      const at = list.findIndex(b => b.classList.contains("om-lit"));
      if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
        ev.preventDefault();
        light(list[Math.max(0, Math.min(list.length - 1, at + (ev.key === "ArrowDown" ? 1 : -1)))]);
      } else if (ev.key === "Enter") {
        ev.preventDefault();
        const it = list[at] && items[parseInt(list[at].dataset.i)];
        closeObjectMenu();
        if (it && it.run) it.run();
      } else if (ev.key === "Escape") {
        ev.preventDefault();
        closeObjectMenu();
      }
    });
    light(shown()[0]);
    filter.focus();
  }
  setTimeout(() => document.addEventListener("pointerdown", function once(ev) {
    if (ev.target.closest && ev.target.closest("#obj-menu, #obj-menu-scrim")) {
      document.addEventListener("pointerdown", once, {
        once: true
      });
      return;
    }
    closeObjectMenu();
  }, {
    once: true
  }), 0);
  return true;
}

function verbsFor(kind, id, el) {
  const out = [];
  objectVerbProviders.forEach(fn => {
    try {
      (fn(kind, id, el) || []).forEach(v => out.push(v));
    } catch (e) {}
  });
  out.sort((a, b) => (b.pick ? 1 : 0) - (a.pick ? 1 : 0));
  return out;
}

const DBL_RIGHT_MS = 450;

const dblRight = {
  at: 0,
  x: 0,
  y: 0,
  verb: null
};

function cancelVerbAt(el) {
  const ev = el.closest("#cal-week .wk-ev[data-ev-key]");
  if (ev) return wkCardVerbs({
    isBlock: false,
    evKey: ev.dataset.evKey
  }).find(v => v.cancel);
  const obj = el.closest("#cal-week .wk-block[data-obj], #cal-week .wk-gate[data-obj]");
  if (!obj) return null;
  const [kind, id] = obj.dataset.obj.split(":");
  return verbsFor(kind, id, obj).find(v => v.cancel);
}

document.addEventListener("contextmenu", e => {
  if (!e.isTrusted) return;
  const now = performance.now();
  const again = dblRight.verb && now - dblRight.at < DBL_RIGHT_MS && Math.abs(e.clientX - dblRight.x) < 6 && Math.abs(e.clientY - dblRight.y) < 6;
  if (again) {
    const verb = dblRight.verb;
    dblRight.verb = null;
    e.preventDefault();
    e.stopImmediatePropagation();
    closeObjectMenu();
    closeCalWeekPops();
    verb.run();
    return;
  }
  Object.assign(dblRight, {
    at: now,
    x: e.clientX,
    y: e.clientY,
    verb: cancelVerbAt(e.target) || null
  });
}, true);

function openObjectMenuOrRemove(x, y, kind, id, el) {
  if (el.matches("#cal-week .wk-block[data-cat], #cal-week .wk-plan, #cal-week .wk-frame") && wkOpenCard(el, x, y)) return;
  openObjectMenu(x, y, kind, id, verbsFor(kind, id, el));
}

function initObjectDoors() {
  document.addEventListener("click", e => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (justPointerDragged()) return;
    const el = e.target.closest("[data-obj-tap]");
    if (objTap.el && objTap.el !== el) objTapCancel();
    if (!el) return;
    if (e.target.closest("button, a, input, select, textarea") !== null && e.target.closest("button, a, input, select, textarea") !== el) return;
    const [kind, id] = String(el.dataset.obj || "").split(":");
    if (!OBJECT_KINDS[kind]) return;
    e.preventDefault();
    e.stopPropagation();
    const r = el.getBoundingClientRect();
    const x = e.clientX || r.left + r.width / 2;
    const y = e.clientY || r.top + 8;
    if (el.dataset.objDbl) {
      if (objTap.el === el && objTap.timer) {
        objTapCancel();
        openObjectSheet(kind, id);
        return;
      }
      objTap.el = el;
      objTap.timer = setTimeout(() => {
        objTapCancel();
        openObjectMenu(x, y, kind, id, verbsFor(kind, id, el));
      }, OBJTAP_MS);
      return;
    }
    openObjectMenu(x, y, kind, id, verbsFor(kind, id, el));
  }, true);
  document.addEventListener("contextmenu", e => {
    const el = e.target.closest("[data-obj]");
    if (!el) return;
    const [kind, id] = String(el.dataset.obj).split(":");
    if (!OBJECT_KINDS[kind]) return;
    e.preventDefault();
    e.stopPropagation();
    openObjectMenuOrRemove(e.clientX, e.clientY, kind, id, el);
  }, true);
}

const overLayers = [];

function openOver(name, spec) {
  const {raise: raise, lower: lower, back: back} = spec || {};
  if (raise) raise();
  overLayers.push({
    name: name,
    lower: lower,
    back: back
  });
}

function overIsOpen(name) {
  return overLayers.some(l => l.name === name);
}

function closeOver(name) {
  let i = -1;
  for (let n = overLayers.length - 1; n >= 0; n--) {
    if (!name || overLayers[n].name === name) {
      i = n;
      break;
    }
  }
  if (i < 0) return false;
  const layer = overLayers.splice(i, 1)[0];
  if (layer.lower) layer.lower();
  if (layer.back) layer.back();
  return true;
}
