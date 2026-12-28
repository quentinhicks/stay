function openM(id) {
  document.querySelectorAll(".m-overlay").forEach(o => o.classList.add("hidden"));
  document.getElementById(id).classList.remove("hidden");
  if (id === "cal-overlay") requestAnimationFrame(settleTimelineLabels);
  renderBar();
}

function closeM(id) {
  flushOpenNotes();
  const el = document.getElementById(id);
  el.classList.add("hidden");
  if (id === "cal-overlay") {
    clearCalPin();
    clearCalSel();
    hideBlockHover();
    endCalSwap();
  }
  renderBar();
}

function initHub() {
  document.getElementById("gate-pop-backdrop").addEventListener("click", closeGatePop);
  document.getElementById("event-pop-backdrop").addEventListener("click", closeEventPop);
  escRung(5, () => {
    flushOpenNotes();
    return false;
  });
  escRung(20, () => {
    if (gatePop.nodeId == null) return false;
    closeGatePop();
    return true;
  });
  escRung(21, () => {
    if (eventPop.key == null) return false;
    closeEventPop();
    return true;
  });
  escRung(-20, () => {
    if (!objMenu.open) return false;
    closeObjectMenu();
    return true;
  });
  escRung(23, () => clearGateSel());
  escRung(24, () => closeCalWeekPops());
  escRung(25, () => clearCalPin());
  escRung(24.5, () => clearCalSel());
  escRung(22, () => endCalSwap());
  escRung(26, () => mapFilter.close() || hzMenu.close());
  escRung(29, () => calFilter.close() || refViewMenu.close());
  escRung(28, () => {
    if (!nowHelp.pop || nowHelp.busy) return false;
    closeCoachPop();
    return true;
  });
  escRung(40, () => {
    for (const id of [ "person-add-overlay", "bucket-mgr-overlay", "person-detail-overlay", "modal-overlay", "map-overlay" ]) {
      const el = document.getElementById(id);
      if (el && !el.classList.contains("hidden")) {
        if (id === "map-overlay") document.getElementById("map-close").click(); else if (id === "modal-overlay" && settingsView.section && !SETTINGS_WIDE.matches) backToSettingsIndex(); else if (id === "modal-overlay") closeBlockEditor(); else el.classList.add("hidden");
        return true;
      }
    }
    return false;
  });
  escRung(70, () => {
    const soEl = document.getElementById("tab-social");
    if (!soEl || soEl.classList.contains("hidden") || !socialView.form) return false;
    socialView.form = null;
    renderSocial();
    return true;
  });
  escRung(70.5, () => {
    const refEl = document.getElementById("tab-lists");
    if (!refEl || refEl.classList.contains("hidden") || !refView.picked.length) return false;
    refSelect([]);
    return true;
  });
  escRung(71, () => {
    const refEl = document.getElementById("tab-lists");
    if (!refEl || refEl.classList.contains("hidden") || refView.open == null) return false;
    const openList = refView.lists.find(l => l.id === refView.open);
    refView.open = openList && openList.parent_id || null;
    renderRef();
    return true;
  });
  escRung(80, () => {
    const open = [ ...document.querySelectorAll(".m-overlay:not(.hidden)") ].pop();
    if (!open) return false;
    closeM(open.id);
    return true;
  });
  document.addEventListener("keydown", e => {
    if (e.key !== "Escape") return;
    for (const rung of ESC_RUNGS) if (rung.peel()) return;
  });
}

function initTopNav() {
  const nav = document.getElementById("top-nav");
  nav.querySelectorAll("[data-nav]").forEach(btn => {
    btn.addEventListener("click", () => navigateTo(btn.dataset.nav));
  });
  document.getElementById("eg-undo").addEventListener("click", runUndo);
  paintUndo();
  const eye = document.getElementById("eg-panel-btn");
  paintPrivacyEye();
  eye.addEventListener("click", togglePrivacy);
  const nowDoor = async () => {
    if (window.pywebview) {
      await togglePanel();
    } else {
      await navigateTo("");
      openM("now-full");
      renderNowFull();
    }
  };
  eye.addEventListener("contextmenu", e => {
    e.preventDefault();
    e.stopPropagation();
    nowDoor();
  });
  wireEdgeFade(nav);
  nav.querySelectorAll(".tn-search input").forEach(wireEdgeFade);
  window.addEventListener("resize", paintEdgeFadesSoon);
  initTabDock();
  paintTopNav();
}

const TAB_ICONS = {
  "": "time-outline",
  calendar: "calendar-outline",
  map: "telescope-outline",
  lists: "list-outline",
  social: "people-outline"
};

function initTabDock() {
  const dock = document.getElementById("tab-dock");
  if (!dock) return;
  const tabs = [ ...document.querySelectorAll("#top-nav .tn-tab") ];
  dock.innerHTML = tabs.map(t => {
    const nav = t.dataset.nav;
    return `<ion-tab-button tab="${escHtml(nav || "now")}" data-nav="${escHtml(nav)}">\n      <ion-icon name="${TAB_ICONS[nav] || "ellipse-outline"}" aria-hidden="true"></ion-icon>\n      <ion-label>${escHtml(t.textContent.trim())}</ion-label></ion-tab-button>`;
  }).join("");
  dock.querySelectorAll("[data-nav]").forEach(b => b.addEventListener("click", () => navigateTo(b.dataset.nav)));
  const mirror = () => {
    tabs.forEach(t => {
      const twin = dock.querySelector(`[data-nav="${t.dataset.nav}"]`);
      [ "hidden", "has-due", "on" ].forEach(c => twin.classList.toggle(c, t.classList.contains(c)));
    });
    const lit = tabs.find(t => t.classList.contains("on"));
    if (lit) dock.setAttribute("selected-tab", lit.dataset.nav || "now"); else dock.removeAttribute("selected-tab");
  };
  new MutationObserver(mirror).observe(document.querySelector("#top-nav .tn-tabs"), {
    subtree: true,
    attributes: true,
    attributeFilter: [ "class" ]
  });
  mirror();
}

function paintEdgeFade(el) {
  const max = el.scrollWidth - el.clientWidth;
  el.classList.toggle("fade-l", el.scrollLeft > 1);
  el.classList.toggle("fade-r", el.scrollLeft < max - 1);
}

let edgeFadeFrame = 0;

function paintEdgeFadesSoon() {
  if (edgeFadeFrame) return;
  edgeFadeFrame = requestAnimationFrame(() => {
    edgeFadeFrame = 0;
    document.querySelectorAll(".edge-fade").forEach(paintEdgeFade);
  });
}

function wireEdgeFade(el) {
  el.classList.add("edge-fade");
  const paint = () => requestAnimationFrame(() => paintEdgeFade(el));
  [ "scroll", "input", "focus", "blur", "keyup", "pointerup" ].forEach(t => el.addEventListener(t, paint));
  paint();
}

function paintTopNav() {
  renderCoachPop();
  const top = routeView.moving ? routeView.target : currentRoute().split("/")[0];
  const lit = top;
  document.querySelectorAll("#top-nav [data-nav]").forEach(btn => {
    btn.classList.toggle("on", btn.dataset.nav === lit);
  });
  const tab = document.querySelector(`#top-nav .tn-tab[data-nav="${lit}"]`);
  document.querySelector("#top-nav .tn-title").textContent = tab ? tab.textContent.trim() : lit ? lit[0].toUpperCase() + lit.slice(1) : "";
  document.querySelectorAll("#top-nav .tn-tools, #top-nav .tn-where").forEach(g => g.classList.toggle("hidden", g.dataset.page !== lit));
  if (lit === "calendar") {
    calFilter.render();
    paintCalWhere();
  }
  paintEdgeFadesSoon();
}

async function closeSurfaces() {
  const shown = id => {
    const el = document.getElementById(id);
    return !!el && !el.classList.contains("hidden");
  };
  flushOpenNotes();
  stripMenus.forEach(m => m.close());
  if (seSheet.kind) closeSeSheet();
  if (occasionView.open) closeOccasionSheet();
  if (shown("modal-overlay")) closeBlockEditor();
  if (shown("map-overlay")) document.getElementById("map-close").click();
  document.querySelectorAll(".m-overlay:not(.hidden)").forEach(o => closeM(o.id));
}

async function navigateTo(dest) {
  if (dest === "gates") dest = "settings/qr";
  if (dest === "tracking") dest = "settings/tracking";
  if (dest === "settings" && currentRoute().startsWith("settings")) {
    await closeBlockEditor();
    return;
  }
  if (dest && !dest.includes("/") && pageRoutes[dest] && currentRoute().split("/")[0] !== dest) dest = pageRoutes[dest];
  await goRoute(dest, true);
}

document.addEventListener("keydown", e => {
  if (e.key !== "Tab" || !e.ctrlKey || e.altKey || e.metaKey) return;
  const tabs = [ ...document.querySelectorAll("#top-nav .tn-tab:not(.hidden)") ].map(b => b.dataset.nav);
  if (tabs.length < 2) return;
  e.preventDefault();
  e.stopPropagation();
  const at = tabs.indexOf(currentRoute().split("/")[0]);
  const step = e.shiftKey ? -1 : 1;
  const to = at < 0 ? step > 0 ? 0 : tabs.length - 1 : (at + step + tabs.length) % tabs.length;
  navigateTo(tabs[to]);
}, true);

async function goRoute(route, push) {
  const pick = pickHere();
  const pk = pick && CLARIFY_FLOWS.find(f => f.key === pick.flow);
  const pickLeft = !!pk && String(route).split("/")[0] !== pk.route().split("/")[0];
  if (pickLeft && pick === stripPick) stripPickGiveUp(false); else if (pickLeft) {
    clarifyView.picking = null;
    clarifyStripPage(false);
  }
  routeView.moving = true;
  routeView.target = String(route || "").split("/")[0];
  paintTopNav();
  const lands = route === "calendar" && calWantedView() === "week" ? "calendar/week" : route;
  if (push && location.pathname !== routePath(lands)) history.pushState(null, "", routePath(lands));
  try {
    if (!String(route).startsWith("settings")) await closeSurfaces();
    if (route) await openRoute(route);
  } finally {
    routeView.moving = false;
  }
  syncRoute();
  if (pickLeft && clarifyView.open) renderClarify();
}

async function openSurface(dest, sub) {
  sub = sub || {};
  if (dest === "calendar") {
    openM("cal-overlay");
    if (sub.view === "week" && WEEK_MQ.matches) calWeek.pref = "week";
    await setCalView(calWantedView());
    renderTimeline();
  } else if (dest === "lists") {
    refView.open = sub.list != null ? sub.list : null;
    openM("tab-lists");
    refreshRef();
  } else if (dest === "map") {
    openMap(sub.horizon);
  } else if (dest === "tracking") {
    await openSurface("settings", {
      section: "tracking"
    });
  } else if (dest === "gates") {
    await openSurface("settings", {
      section: "qr"
    });
  } else if (dest === "social") {
    if (!socialEnabled()) return;
    socialView.form = null;
    openM("tab-social");
    refreshSocial();
  } else if (dest === "settings") {
    await openBlockEditor(settingsSections().some(s => s.key === sub.section) ? sub.section : null);
  }
}

function currentRoute() {
  const shown = id => {
    const el = document.getElementById(id);
    return !!el && !el.classList.contains("hidden");
  };
  if (shown("modal-overlay")) return settingsView.section ? `settings/${settingsView.section}` : "settings";
  if (shown("map-overlay")) return mapView.horizon === "projects" ? "map" : `map/${mapView.horizon}`;
  if (shown("tab-lists")) {
    return refView.open != null ? `lists/${refView.open}` : "lists";
  }
  if (shown("cal-overlay") && calWeek.week) return "calendar/week";
  for (const [id, name] of [ [ "cal-overlay", "calendar" ], [ "tab-social", "social" ] ]) {
    if (shown(id)) return name;
  }
  return "";
}

const routeView = {
  ready: false,
  saved: null,
  timer: null,
  moving: false,
  target: ""
};

const pageRoutes = {};

const PAGE_ROUTES_SKIP = new Set([ "calendar" ]);

const ROUTE_PATHS = {
  map: "horizons"
};

const OLD_ROUTE_PATHS = {
  projects: "map"
};

function routePath(route) {
  if (!route) return "/";
  const [top, ...rest] = route.split("/");
  return "/" + [ ROUTE_PATHS[top] || top, ...rest ].join("/");
}

function pathRoute(path) {
  const [top, ...rest] = String(path || "").replace(/^\/+|\/+$/g, "").split("/");
  if (!top || top === "now") return "";
  const name = Object.keys(ROUTE_PATHS).find(k => ROUTE_PATHS[k] === top) || OLD_ROUTE_PATHS[top] || top;
  return [ name, ...rest ].join("/");
}

function syncRoute() {
  paintTopNav();
  if (routeView.ready && !routeView.moving && !CLARIFY_WINDOW) offerHelp();
  if (CLARIFY_WINDOW) return;
  if (!routeView.ready || routeView.moving) return;
  const route = currentRoute();
  const want = routePath(route);
  if (location.pathname + location.hash !== want) history.replaceState(null, "", want + location.search);
  const top = route.split("/")[0];
  if (top && !PAGE_ROUTES_SKIP.has(top)) pageRoutes[top] = route;
  if (route === routeView.saved) return;
  clearTimeout(routeView.timer);
  routeView.timer = setTimeout(() => {
    routeView.saved = route;
    apiSend("/api/settings", "PATCH", {
      last_route: route,
      page_routes: JSON.stringify(pageRoutes)
    }).catch(() => {});
  }, 1e3);
}

async function openRoute(route) {
  const [top, a, b] = String(route || "").replace(/^#?\/?/, "").split("/");
  const num = v => /^\d+$/.test(v || "") ? parseInt(v) : null;
  if (top === "run") await openSurface("lists", {}); else if (top === "lists") {
    await openSurface("lists", a === "routine" ? {} : {
      list: num(a)
    });
  } else if (top === "settings") await openSurface("settings", {
    section: a
  }); else if (top === "calendar") {
    await openSurface("calendar", {
      view: a === "week" ? "week" : null,
      say: routeView.fromAddress && a === "week"
    });
  } else if (top === "map") await openSurface("map", {
    horizon: a
  }); else if ([ "tracking", "social" ].includes(top)) await openSurface(top);
}

async function initRoutes() {
  const saved = (state.settings || {}).last_route;
  routeView.saved = saved == null ? "" : saved;
  try {
    Object.assign(pageRoutes, JSON.parse((state.settings || {}).page_routes || "{}"));
  } catch (e) {}
  routeView.fromAddress = true;
  const route = location.hash.length > 2 ? location.hash.replace(/^#\/?/, "") : location.pathname !== "/" ? pathRoute(location.pathname) : routeView.saved;
  try {
    await openRoute(CLARIFY_WINDOW ? "" : route);
  } catch (e) {}
  if (CLARIFY_WINDOW) openClarify();
  routeView.fromAddress = false;
  routeView.ready = true;
  const watch = new MutationObserver(syncRoute);
  [ "modal-overlay", "map-overlay", "cal-overlay", "tab-lists", "tab-social" ].forEach(id => {
    const el = document.getElementById(id);
    if (el) watch.observe(el, {
      attributes: true,
      attributeFilter: [ "class" ]
    });
  });
  window.addEventListener("popstate", () => goRoute(pathRoute(location.pathname), false));
  window.addEventListener("hashchange", () => {
    if (location.hash.length > 2) goRoute(location.hash.replace(/^#\/?/, ""), false);
  });
  syncRoute();
}
