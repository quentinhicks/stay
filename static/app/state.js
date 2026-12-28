const state = {
  currentDate: new Date,
  gcalEvents: [],
  calendars: [],
  blocks: [],
  areas: [],
  todo: null,
  overrides: [],
  viewSegments: {
    date: null,
    segments: []
  },
  inbox: [],
  projects: [],
  activeAreaId: null,
  accountabilityNodes: null,
  qrOutcomes: {},
  locations: [],
  settings: {},
  tlHidden: {
    block: {},
    event: {}
  }
};

async function loadAll() {
  const dateStr = viewDay();
  const [blocks, projects, gcal, overrides, inbox, accountabilityNodes, calendars, settings, qrOutcomes, dismissals, locations, viewSegments, projectRows] = await Promise.all([ apiGet("/api/blocks", state.blocks), apiGet("/api/areas", state.areas), apiGet("/api/gcal", state.gcalEvents), apiGet(`/api/overrides?date=${dateStr}`, state.overrides), apiGet("/api/inbox", state.inbox).then(v => {
    if (Array.isArray(v)) {
      state.inbox = v;
      state.inboxRead = true;
      renderInbox();
    }
    return v;
  }), apiGet("/api/accountability/nodes", []), apiGet("/api/calendars", []), apiGet("/api/settings", {}), apiGet(`/api/accountability/outcomes?from=${localDatePlusDays(dateStr, -4)}&to=${dateStr}`, []), apiGet("/api/dismissals", null), apiGet("/api/locations", state.locations), apiGet(`/api/blocks/day?date=${dateStr}&all=1`, viewSegmentsFor(dateStr)), apiGet("/api/projects", state.projects) ]);
  state.viewSegments = {
    date: dateStr,
    segments: Array.isArray(viewSegments) ? viewSegments : []
  };
  state.locations = Array.isArray(locations) ? locations : [];
  state.blocks = blocks;
  state.areas = projects;
  state.gcalEvents = gcal;
  state.overrides = overrides;
  state.inbox = inbox;
  state.accountabilityNodes = Array.isArray(accountabilityNodes) ? accountabilityNodes : [];
  state.calendars = calendars;
  state.settings = settings;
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
  state.activeAreaId = blockAreaNow();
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
