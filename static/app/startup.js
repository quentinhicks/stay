let dayStamp = wallDay();

function nowTick() {
  if (nowGlanceKey() !== engageView.shown) {
    refreshEngage();
    if (calWeek.on && !pointerDrag.live) renderCalWeek();
  } else if (nowScanGates(nowMinute()).length) refreshScanGates();
  if (nowHelp.checks.some(c => !c.due && c.at <= `${wallDay()}T${clockHHMM(nowMinute())}`)) refreshCheckIns();
}

async function checkDayRollover() {
  const now = wallDay();
  if (now === dayStamp) return;
  const follow = viewDay() === dayStamp;
  dayStamp = now;
  if (follow) {
    state.currentDate = new Date;
    await fetchOverridesForDate(state.currentDate);
  }
  await loadAll();
  await refreshEngage();
  const lists = document.getElementById("tab-lists");
  if (lists && !lists.classList.contains("hidden")) await refreshRef();
}

function initVisibleHeight() {
  const vv = window.visualViewport;
  const root = document.documentElement.style;
  let visibleH = 0;
  const set = () => {
    const zoomed = vv && Math.abs(vv.scale - 1) > .01;
    const vh = Math.round(vv ? vv.height : window.innerHeight);
    root.setProperty("--vvh", vh + "px");
    root.setProperty("--vvt", (vv && !zoomed ? Math.max(0, Math.round(vv.offsetTop)) : 0) + "px");
    const kb = !!vv && !zoomed && typingIn(document.activeElement) && document.documentElement.clientHeight - vv.height > 120;
    document.documentElement.classList.toggle("kb-open", kb);
    document.documentElement.classList.toggle("kb-other", kb && !document.activeElement.closest("#global-bar"));
    if (vh !== visibleH) {
      visibleH = vh;
      fitCalPops();
    }
    if (!zoomed && (window.scrollY || window.scrollX)) window.scrollTo(0, 0);
  };
  set();
  if (vv) {
    vv.addEventListener("resize", set);
    vv.addEventListener("scroll", set);
  }
  window.addEventListener("resize", set);
  window.addEventListener("scroll", set, {
    passive: true
  });
  document.addEventListener("focusin", set);
  document.addEventListener("focusout", () => setTimeout(set, 0));
  window.addEventListener("orientationchange", () => setTimeout(set, 80));
}

document.addEventListener("DOMContentLoaded", () => {
  initVisibleHeight();
  initThemeToggle();
  initPanelToggle();
  initBlockEditor();
  initTimeline();
  initHub();
  initTopNav();
  initObjectDoors();
  initCalBlockPin();
  initUndo();
  initPrivacyHotkey();
  renderBar();
  initCaptures();
  initGeo();
  initEngage();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "hidden") {
      checkDayRollover();
      return;
    }
    flushOpenNotes();
  });
  window.addEventListener("pagehide", () => {
    flushOpenNotes();
  });
  let firstEngage, shell;
  batchGets(() => {
    firstEngage = engageReads(wallDay());
    shell = loadAll();
  }, true);
  shell.then(() => {
    openEngage(firstEngage);
    initTimezone();
    refreshSocialDot();
    initRoutes();
    coachLoad();
    initHelp();
    sayRefreshed();
  });
  setInterval(() => {
    checkDayRollover();
    checkActiveBlock();
    nowTick();
    pgTick();
    if (Date.now() - lastGcalRead > 60 * 6e4) refreshGcalEvents();
    if (calWeek.on) moveWeekNowLine();
  }, 6e4);
});
