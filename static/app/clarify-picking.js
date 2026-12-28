function clarifyTakePick(p) {
  if (clarifyView.open) clarifyApplyPick(p); else stripTell({
    pick: p
  });
}

function clarifyShowPick(target) {
  const pk = clarifyView.picking;
  if (!pk || pk.flow !== "project") return;
  if (pk.inApp) {
    const app = clarifyWindowApi();
    if (app && app.app_show) app.app_show(target);
    return;
  }
  mapRevealPick(target);
}

function stripPickShow(target) {
  if (stripPick && stripPick.flow === "project") mapRevealPick(target);
}

function mapRevealPick(target, again) {
  const body = document.getElementById("map-body");
  const sel = target.projectId ? `.map-row[data-id="${target.projectId}"]` : `.mp-sec[data-sec="${target.area ? "a" + target.area : "none"}"]`;
  const el = body && body.querySelector(sel);
  if (!el) {
    if (!again) setTimeout(() => mapRevealPick(target, true), 400);
    return;
  }
  body.scrollTop += el.getBoundingClientRect().top - body.getBoundingClientRect().top - 8;
  el.classList.add("mp-revealed");
  setTimeout(() => el.classList.remove("mp-revealed"), 1200);
}

function clarifyApplyPick(p) {
  if (p.flow === "list") {
    clarifyView.refPick = {
      kind: p.kind,
      id: p.id,
      label: p.label
    };
    clarifyListClear();
  } else if (p.flow === "project" && p.projectId) {
    clarifyView.projectId = p.projectId;
    clarifyView.projectName = p.projectName || "";
  } else if (p.flow === "project") clarifyPickLoose(p.area ? parseInt(p.area) : null); else if (p.group) {
    clarifyView.groupPick = {
      id: p.group,
      label: p.label
    };
    clarifyView.showDate = "";
    clarifyView.showTime = "";
    clarifyView.calAnchor = null;
    clarifyView.showDateFrom = "";
    clarifyView.calPick = `Grouping · ${p.label}`;
  } else {
    clarifyView.groupPick = null;
    clarifyView.showDate = p.date;
    clarifyView.showTime = clockHHMM(p.minute);
    clarifyView.calAnchor = p.anchor || null;
    clarifyView.showDateFrom = "";
    const day = new Date(p.date + "T12:00:00");
    clarifyView.calPick = `${p.label === "At" ? "" : p.label + " · "}${weekdayOf(day).name} ${day.getDate()} ${hhmmToAmPm(clockHHMM(p.minute))}`;
  }
  clarifyPicked();
}

function projectPick(id) {
  const p = (state.projects || []).find(x => x.id === id) || (state.mapItems || []).find(x => x.id === id);
  return {
    flow: "project",
    projectId: id,
    projectName: p ? p.content : ""
  };
}

function pickHere() {
  if (clarifyView.open) return clarifyView.picking && !clarifyView.picking.inApp ? clarifyView.picking : null;
  return stripPick;
}

function pickVerb(flow, pick) {
  const pk = pickHere();
  if (!pk || pk.flow !== flow || !pick) return [];
  return [ {
    label: "File here",
    pick: true,
    run: () => clarifyTakePick(pick)
  } ];
}

function clarifyPickVerb({projectId: projectId, area: area}) {
  return pickVerb("project", projectId ? projectPick(projectId) : {
    flow: "project",
    area: area
  });
}

registerObjectVerbs("clarify-pick", (kind, id, el) => {
  if (!el || !el.closest || !el.closest("#cal-overlay") || !el.matches(".tl-block, .tl-gcal-event")) return [];
  const at = calPickFrom(el);
  return at ? pickVerb("calendar", {
    flow: "calendar",
    ...at
  }) : [];
});

let stripPick = null;

async function stripPickStart(flow) {
  const f = CLARIFY_FLOWS.find(x => x.key === flow);
  if (!f || !f.route) return;
  stripPick = {
    flow: flow,
    from: stripPick ? stripPick.from : currentRoute()
  };
  await goRoute(f.route(), true);
}

async function stripPickStop() {
  const pk = stripPick;
  stripPick = null;
  if (pk && pk.from !== currentRoute()) await goRoute(pk.from, true);
}

function stripPickGiveUp(back) {
  const pk = stripPick;
  stripPick = null;
  stripTell({
    end: true
  });
  if (back && pk && pk.from !== currentRoute()) goRoute(pk.from, true);
}

function stripTell(msg) {
  const pk = stripPick;
  const api = window.pywebview && window.pywebview.api;
  const drop = () => {
    if (stripPick === pk) stripPick = null;
  };
  if (!api || !api.clarify_hear) {
    drop();
    return;
  }
  Promise.resolve(api.clarify_hear(msg)).then(heard => {
    if (!heard) drop();
  }, drop);
}

function clarifyFromApp(msg) {
  const pk = clarifyView.picking;
  if (!clarifyView.open || !pk || !pk.inApp) return false;
  if (msg.end) endClarifyPick(); else if (msg.key) clarifyPickKey(msg.key); else if (msg.pick && msg.pick.flow === pk.flow) clarifyApplyPick(msg.pick);
  return true;
}

function calPickFrom(el, e) {
  if (el.classList.contains("tl-gcal-event")) {
    const ev = state.gcalEvents.find(x => eventKey(x) === el.dataset.evKey);
    if (!ev) return null;
    return {
      date: formatDateYMD(new Date(ev.start)),
      minute: isoMin(ev.start),
      label: ev.summary || "Event",
      anchor: eventKey(ev)
    };
  }
  if (el.classList.contains("tl-block")) {
    const label = el.querySelector(".tl-block-label");
    return {
      date: el.dataset.date || viewDay(),
      minute: Math.max(0, parseInt(el.dataset.startMin) || 0) % DAY_MIN,
      label: label && label.textContent.trim() || "Block"
    };
  }
  if (!el.classList.contains("wk-col")) return null;
  return {
    ...wkColAt(el, e.clientY),
    label: "At"
  };
}

const WK_SNAP_PX = 10;

function wkColAt(col, clientY, less, len) {
  const r = col.getBoundingClientRect(), rg = calWeek.range;
  const raw = rg.start + Math.min(1, Math.max(0, (clientY - r.top) / r.height)) * (rg.end - rg.start) - (less || 0);
  let minute = Math.round(raw / 15) * 15, snapped = false;
  if (len) {
    let best = WK_SNAP_PX / r.height * (rg.end - rg.start);
    col.querySelectorAll(".wk-block:not(.tl-block-cancelled)").forEach(b => {
      for (const m of [ parseInt(b.dataset.endMin), parseInt(b.dataset.startMin) - len ]) {
        if (Math.abs(m - raw) < best) {
          best = Math.abs(m - raw);
          minute = m;
          snapped = true;
        }
      }
    });
  }
  minute = Math.max(rg.start, minute);
  let date = col.dataset.date;
  if (minute >= DAY_MIN) {
    date = localDatePlusDays(date, 1);
    minute -= DAY_MIN;
  }
  return {
    date: date,
    minute: minute,
    snapped: snapped
  };
}

let pickByFinger = false;

window.addEventListener("pointerdown", e => {
  pickByFinger = e.pointerType !== "mouse";
}, true);

const CLARIFY_PICK_TARGETS = {
  calendar: "#cal-overlay .tl-block, #cal-overlay .tl-gcal-event, #cal-overlay .wk-col[data-date], " + "#cal-groups .cg-group[data-group]",
  project: "#map-overlay .map-row-project[data-id], #map-overlay .mp-sec[data-drop-area] > .mp-sec-title, " + "#map-overlay .mp-sec[data-drop-area] > .add-zone > .add-zone-fill, #map-overlay .mp-idx[data-drop-area]",
  list: "#tab-lists .ref-row[data-id]"
};

window.addEventListener("click", e => {
  const pk = pickHere();
  if (!pk || !CLARIFY_PICK_TARGETS[pk.flow] || !(e.ctrlKey || e.metaKey || pickByFinger)) return;
  if (e.target.closest("#clarify-sheet")) return;
  const el = e.target.closest(CLARIFY_PICK_TARGETS[pk.flow]);
  if (!el) return;
  if (pk.flow === "list") {
    const l = refView.lists.find(x => String(x.id) === el.dataset.id);
    if (!l || l.kind === "dir") return;
    e.preventDefault();
    e.stopPropagation();
    clarifyTakePick({
      flow: "list",
      kind: l.kind,
      id: l.id,
      label: l.name
    });
    return;
  }
  e.preventDefault();
  e.stopPropagation();
  if (pk.flow === "project") {
    clarifyTakePick(el.classList.contains("map-row-project") ? projectPick(parseInt(el.dataset.id)) : {
      flow: "project",
      area: el.closest("[data-drop-area]").dataset.dropArea
    });
    return;
  }
  const grp = el.closest("#cal-groups .cg-group[data-group]");
  if (grp) {
    if (e.target.closest("input, button, .add-zone")) return;
    const g = (state.groups || []).find(x => String(x.id) === grp.dataset.group);
    if (g) clarifyTakePick({
      flow: "calendar",
      group: g.id,
      label: g.label
    });
    return;
  }
  const pick = calPickFrom(el.closest(".tl-block, .tl-gcal-event") || el, e);
  if (pick) clarifyTakePick({
    flow: "calendar",
    ...pick
  });
}, true);
