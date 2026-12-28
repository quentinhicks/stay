const state = {
  currentDate: new Date,
  gcalEvents: [],
  calendars: [],
  blocks: [],
  areas: [],
  domains: [],
  todo: null,
  yesterdayTodo: null,
  overrides: [],
  viewSegments: {
    date: null,
    segments: []
  },
  inbox: [],
  projects: [],
  activeBlock: null,
  activeAreaId: null,
  activeDomainId: null,
  inboxMode: "capture",
  lastFetched: null,
  planningState: "unstarted",
  timerSeconds: 600,
  timerInterval: null,
  accountabilityNodes: null,
  gateSel: null,
  qrOutcomes: {},
  locations: [],
  tagLocations: [],
  tagDevices: [],
  tagDaily: {
    tags: [],
    answers: {}
  },
  tagTimes: [],
  schedules: [],
  allSources: [],
  geo: {
    ok: false
  },
  settings: {},
  view: {
    start: 0,
    end: DAY_MIN
  },
  tlHidden: {
    block: {},
    event: {}
  }
};

async function loadAll() {
  const dateStr = viewDay();
  const [blocks, projects, domains, gcal, overrides, inbox, accountabilityNodes, calendars, settings, qrOutcomes, dismissals, locations, tagLocations, tagDevices, tagTimes, tagDaily, viewSegments, viewGates, projectRows] = await Promise.all([ apiGet("/api/blocks", state.blocks), apiGet("/api/areas", state.areas), apiGet("/api/domains", state.domains), apiGet("/api/gcal", state.gcalEvents), apiGet(`/api/overrides?date=${dateStr}`, state.overrides), apiGet("/api/inbox", state.inbox).then(v => {
    if (Array.isArray(v)) {
      state.inbox = v;
      state.inboxRead = true;
      renderInbox();
    }
    return v;
  }), apiGet("/api/accountability/nodes", []), apiGet("/api/calendars", []), apiGet("/api/settings", {}), apiGet(`/api/accountability/outcomes?from=${localDatePlusDays(dateStr, -4)}&to=${dateStr}`, []), apiGet("/api/dismissals", null), apiGet("/api/locations", state.locations), apiGet("/api/tag-locations", state.tagLocations), apiGet("/api/tag-devices", state.tagDevices), apiGet("/api/tag-times", state.tagTimes), apiGet("/api/tag-daily", state.tagDaily), apiGet(`/api/blocks/day?date=${dateStr}&all=1`, viewSegmentsFor(dateStr)), apiGet(`/api/gates/day?date=${dateStr}`, null), apiGet("/api/projects", state.projects) ]);
  setViewGates(dateStr, viewGates);
  state.viewSegments = {
    date: dateStr,
    segments: Array.isArray(viewSegments) ? viewSegments : []
  };
  state.locations = Array.isArray(locations) ? locations : [];
  state.tagLocations = Array.isArray(tagLocations) ? tagLocations : [];
  state.tagDevices = Array.isArray(tagDevices) ? tagDevices : [];
  state.tagTimes = Array.isArray(tagTimes) ? tagTimes : [];
  if (tagDaily && Array.isArray(tagDaily.tags)) state.tagDaily = tagDaily;
  state.blocks = blocks;
  state.areas = projects;
  state.domains = domains;
  state.gcalEvents = gcal;
  state.overrides = overrides;
  state.inbox = inbox;
  state.accountabilityNodes = Array.isArray(accountabilityNodes) ? accountabilityNodes : [];
  state.calendars = calendars;
  state.settings = settings;
  const soBtn = document.getElementById("tn-social");
  if (soBtn) soBtn.classList.toggle("hidden", !socialEnabled());
  paintPanelToggle(settings.panel_hidden === "1");
  paintNoticeToggle();
  if (settings.theme) {
    localStorage.setItem("theme", settings.theme);
    applyTheme(settings.theme);
  }
  applyLook(settings);
  sayBackupTrouble(settings);
  state.qrOutcomes = {};
  (Array.isArray(qrOutcomes) ? qrOutcomes : []).forEach(o => {
    state.qrOutcomes[`${o.node_id}:${o.date}`] = o.outcome;
  });
  setDismissals(dismissals);
  state.lastFetched = new Date;
  const activeBlock = detectCurrentStandardBlock();
  state.activeBlock = activeBlock;
  state.activeAreaId = activeBlock ? activeBlock.area_id || null : null;
  state.activeDomainId = filingDomainId(activeBlock);
  state.projects = projectRows;
  const SIX_HOURS = 6 * 60 * 60 * 1e3;
  const lastRefresh = parseInt(localStorage.getItem("lastExternalRefresh") || "0");
  const anyNeverFetched = state.calendars.some(c => !c.last_fetched_at);
  if (anyNeverFetched || Date.now() - lastRefresh > SIX_HOURS) {
    refreshExternal();
  }
  renderAll();
}

function renderAll() {
  renderTimeline();
  renderInbox();
}
