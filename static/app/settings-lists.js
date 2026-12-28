function initBlockEditor() {
  const panes = document.getElementById("be-panes");
  SETTINGS_SECTIONS.forEach(sec => {
    const el = panes.querySelector(`.be-section[data-betab-panel="${sec.key}"]`);
    if (el) panes.appendChild(el);
  });
  document.getElementById("modal-close").addEventListener("click", closeBlockEditor);
  document.getElementById("be-back").addEventListener("click", backToSettingsIndex);
  SETTINGS_WIDE.addEventListener("change", () => {
    if (document.getElementById("modal-overlay").classList.contains("hidden")) return;
    if (SETTINGS_WIDE.matches && !settingsView.section) openSettingsSection(settingsSections()[0].key); else paintSettingsNav();
  });
  document.getElementById("be-download-ics-btn").addEventListener("click", async () => {
    const btn = document.getElementById("be-download-ics-btn");
    const status = document.getElementById("be-ics-status");
    btn.disabled = true;
    status.textContent = "Saving…";
    const res = await fetch("/api/blocks/export.ics").catch(() => null);
    if (!res || !res.ok) {
      btn.disabled = false;
      status.textContent = "Could not build the calendar";
      toast("Could not build the calendar");
      return;
    }
    const path = await saveDownload(`blocks-${wallDay()}.ics`, await res.text(), "text/calendar");
    btn.disabled = false;
    status.textContent = `Saved ${path || "blocks.ics"} to Downloads`;
  });
}

async function openBlockEditor(section) {
  closeSeSheet();
  settingsView.section = null;
  document.getElementById("modal-overlay").classList.remove("hidden");
  renderSettingsIndex();
  if (!section && SETTINGS_WIDE.matches) section = settingsSections()[0].key;
  if (section) openSettingsSection(section); else paintSettingsNav();
  await reloadSettingsState();
  renderBeAreas();
  renderBeBlocks();
  await renderQrManager();
  await refreshRecurringList();
  renderBeOccasions(await apiGet("/api/occasions", []));
  if (METRICS_SHOWN) {
    await loadMetrics();
    renderMetricsSettings();
    await refreshTracking();
  }
  renderBeCalendars();
  await renderSchedules();
  renderSettingsIndex();
}

async function closeBlockEditor() {
  closeSeSheet();
  document.getElementById("modal-overlay").classList.add("hidden");
  state.gcalEvents = await apiGet("/api/gcal", state.gcalEvents);
  await refreshDayAfterSettings();
}

async function reloadSettingsState() {
  const [areas, domains, blocks, locations, calendars] = await Promise.all([ apiGet("/api/areas", state.areas), apiGet("/api/domains", state.domains), apiGet("/api/blocks", state.blocks), apiGet("/api/locations", state.locations), apiGet("/api/calendars", state.calendars) ]);
  Object.assign(state, {
    areas: areas,
    domains: domains,
    blocks: blocks,
    locations: locations,
    calendars: calendars
  });
}

async function refreshDayAfterSettings() {
  await refreshTodaySegments();
  state.activeDomainId = filingDomainId(state.activeBlock);
  await fetchOverridesForDate(state.currentDate);
  await refreshActiveItems();
  renderTimeline();
  if (calWeek.on) refreshCalWeek();
  if (!document.getElementById("map-overlay").classList.contains("hidden")) refreshMap();
}

async function refreshBlockEditor() {
  await reloadSettingsState();
  renderBeAreas();
  renderBeBlocks();
  renderBeCalendars();
  renderInbox();
}

async function refreshAfterSettingsWrite() {
  await refreshBlockEditor();
  renderSettingsIndex();
  await refreshDayAfterSettings();
}

async function refreshCalendars() {
  state.calendars = await apiGet("/api/calendars", state.calendars);
  renderBeCalendars();
}

async function patchCalendar(id, body) {
  await apiSend(`/api/calendars/${id}`, "PATCH", body);
}

function renderBeOccasions(occs) {
  const list = document.getElementById("be-occasions-list");
  if (!list) return;
  state.occasions = Array.isArray(occs) ? occs : [];
  beCounts.occasions = state.occasions.filter(o => o.active).length;
  list.innerHTML = `\n    ${state.occasions.map(o => beRow({
    id: o.id,
    name: o.name,
    dim: !o.active,
    meta: `“${o.match_text}” · ${plural((o.items || []).length, "action")}`,
    badge: o.active ? "" : "paused"
  })).join("")}\n    ${state.occasions.length ? "" : '<div class="empty">No occasions yet. ' + "Add one here, or tap an event on the day.</div>"}\n    ${beAddRow("Add occasion")}`;
  list.querySelectorAll("[data-row]").forEach(btn => btn.addEventListener("click", () => {
    const o = state.occasions.find(x => String(x.id) === btn.dataset.row);
    if (o) openOccasionFor(o);
  }));
  const add = list.querySelector("[data-add]");
  if (add) add.addEventListener("click", () => openOccasionNew());
}

async function refreshBeOccasions() {
  renderBeOccasions(await apiGet("/api/occasions", state.occasions || []));
  if (settingsView.section == null) renderSettingsIndex();
}

function renderBeCalendars() {
  const list = document.getElementById("be-calendars-list");
  if (!list) return;
  const calendars = state.calendars || [];
  beCounts.calendars = calendars.filter(c => c.active).length;
  list.innerHTML = calendars.map(c => beRow({
    id: c.id,
    color: c.color,
    name: c.name,
    dim: !c.active,
    meta: c.active ? "On the timeline" : "Off the timeline",
    badge: c.active ? "" : "paused"
  })).join("") + beAddRow("Add calendar");
  wireBeList(list, "calendar", calendars);
}

function renderBeAreas() {
  const list = document.getElementById("be-areas-list");
  if (!list) return;
  const projects = state.areas || [];
  beCounts.areas = projects.filter(p => p.active).length;
  const domainName = id => (state.domains.find(d => d.id === id) || {}).name || "no domain";
  list.innerHTML = projects.map(p => beRow({
    id: p.id,
    name: p.name,
    dim: !p.active,
    meta: `${p.type} · ${domainName(p.domain_id)}`,
    badge: p.active ? "" : "paused"
  })).join("") + beAddRow("Add area");
  wireBeList(list, "area", projects);
}

function groupBlocks(blocks) {
  const groups = new Map;
  for (const b of blocks) {
    const key = `${b.label}|${b.color}|${b.start_time}|${b.end_time}|${filingKey(b)}|${b.location_id ?? ""}|${b.description || ""}|${b.priority || ""}`;
    if (!groups.has(key)) {
      groups.set(key, {
        ...b,
        days: [ b.day_of_week ],
        rows: [ b ]
      });
    } else {
      const g = groups.get(key);
      g.days.push(b.day_of_week);
      g.rows.push(b);
    }
  }
  return [ ...groups.values() ].sort((a, b) => {
    const pa = a.project_name || "";
    const pb = b.project_name || "";
    return pa.localeCompare(pb) || a.label.localeCompare(b.label);
  });
}

function formatDays(days) {
  const sorted = [ ...days ].sort((a, b) => a - b);
  if (sorted.length === 7) return "Every day";
  const isConsecutive = sorted.length >= 3 && sorted.every((d, i) => i === 0 || d === sorted[i - 1] + 1);
  if (isConsecutive) return `${weekdayName(sorted[0])}–${weekdayName(sorted[sorted.length - 1])}`;
  return sorted.map(weekdayName).join(", ");
}

function renderBeBlocks() {
  const list = document.getElementById("be-blocks-list");
  if (!list) return;
  const cats = blockCategories();
  beCounts.blocks = cats.length;
  list.innerHTML = cats.map(c => {
    const on = c.rows.filter(r => r.active);
    const mins = on.reduce((n, r) => n + spanEndMin(r.start_time, r.end_time) - timeToMinutes(r.start_time), 0);
    const from = c.groups.flatMap(blockGroupChanges).map(x => x.effective_date).sort()[0];
    return beRow({
      id: c.id,
      color: c.color,
      name: c.label,
      dim: !on.length,
      meta: `${c.rows.length}× a week · ${humanMinutes(mins)}`,
      sub: [ from ? `changes ${seWhenLabel(from)}` : null, ...c.groups.map(blockTimeLabel) ].filter(Boolean).join(" · "),
      subClass: "be-row-sub-wrap",
      badge: on.length ? from ? "scheduled" : "" : "paused"
    });
  }).join("") + beAddRow("Add block");
  wireBeList(list, "blockcat", cats, "block");
}

function blockCatKey(label) {
  return String(label || "").trim().toLowerCase();
}

function blockCategories() {
  const cats = new Map;
  for (const g of beBlockGroups()) {
    const key = blockCatKey(g.label);
    if (!cats.has(key)) cats.set(key, {
      key: key,
      label: g.label,
      color: g.color,
      groups: [],
      rows: []
    });
    const c = cats.get(key);
    c.groups.push(g);
    c.rows.push(...g.rows);
  }
  const byDay = g => Math.min(...g.days) * DAY_MIN + timeToMinutes(g.start_time);
  return [ ...cats.values() ].sort((x, y) => x.label.localeCompare(y.label)).map((c, i) => ({
    ...c,
    id: `c${i}`,
    groups: c.groups.sort((x, y) => byDay(x) - byDay(y))
  }));
}

function blockTimeLabel(g) {
  return [ formatDays(g.days), `${g.start_time}–${g.end_time}`, g.description || null, g.rows.some(r => r.active) ? null : "(paused)" ].filter(Boolean).join(" ");
}

function reopenBlockCategory(key) {
  return async () => {
    const c = blockCategories().find(x => x.key === key);
    if (c) {
      openSeSheet("blockcat", c);
      return;
    }
    closeSeSheet();
    renderSettingsIndex();
  };
}

function ordinalNth(n) {
  return [ "1st", "2nd", "3rd", "4th", "5th" ][n - 1] || `${n}th`;
}

const REC_PERIODS = [ {
  n: 1,
  label: "Monthly"
}, {
  n: 3,
  label: "Quarterly"
}, {
  n: 6,
  label: "Twice a year"
}, {
  n: 12,
  label: "Yearly"
} ];

function recPeriodLabel(interval) {
  const p = REC_PERIODS.find(x => x.n === interval);
  return p ? p.label.toLowerCase() : `every ${interval} months`;
}

function recurringScheduleLabel(t) {
  const every = (n, unit) => n > 1 ? `every ${n} ${unit}s` : `every ${unit}`;
  if (t.kind === "weekly") {
    const days = (t.days_of_week || "").split("").map(weekdayName).join(", ");
    return `${days} ${every(t.interval, "week")}`;
  }
  if (t.kind === "monthly_nth") return `${ordinalNth(t.nth)} ${weekdayName(t.weekday)} ${every(t.interval, "month")}`;
  if (t.kind === "monthly_date") {
    const day = parseInt(t.anchor_date.slice(8, 10));
    if (t.interval === 12) {
      const d = new Date(`${t.anchor_date}T12:00:00`);
      return `${d.toLocaleDateString(undefined, {
        day: "numeric",
        month: "long"
      })}, yearly`;
    }
    return REC_PERIODS.some(p => p.n === t.interval) ? `Day ${day}, ${recPeriodLabel(t.interval)}` : `Day ${day} ${every(t.interval, "month")}`;
  }
  return `Every ${t.interval} days`;
}

async function refreshRecurringList() {
  const [tasks, areas] = await Promise.all([ fetch("/api/recurring").then(r => r.json()), fetch("/api/areas").then(r => r.json()) ]);
  state.projects = await fetch("/api/projects").then(r => r.json());
  renderBeRecurring(tasks, areas);
}

function renderBeRecurring(tasks, areas) {
  const list = document.getElementById("be-recurring-list");
  if (!list) return;
  beCounts.recurring = tasks.filter(t => t.active).length;
  const byId = Object.fromEntries(areas.map(p => [ p.id, p ]));
  const projectName = id => ((state.projects || []).find(p => p.id === id) || {}).content;
  list.innerHTML = tasks.map(t => beRow({
    id: t.id,
    name: t.name,
    dim: !t.active,
    meta: recurringScheduleLabel(t),
    sub: [ filingLabel(t) || null, projectName(t.project_id), t.spawn === "project" && t.deadline_md ? `due ${recDueLabel(t.deadline_md)}` : null ].filter(Boolean).join(" · "),
    badge: !t.active ? "paused" : t.spawn === "project" ? "project" : ""
  })).join("") + beAddRow("Add recurring task") + `<button class="be-add-row" data-add-project="1">+ Add recurring project</button>`;
  list.querySelectorAll("[data-row]").forEach(btn => {
    btn.addEventListener("click", () => {
      const t = tasks.find(x => String(x.id) === btn.dataset.row);
      if (!t) return;
      if (t.spawn === "project") openClarifyForRecurring(t, refreshRecurringList); else openSeSheet("recurring", t);
    });
  });
  const add = list.querySelector("[data-add]");
  if (add) add.addEventListener("click", () => openSeSheet("recurring", null));
  const addProj = list.querySelector("[data-add-project]");
  if (addProj) addProj.addEventListener("click", () => openClarifyForRecurring(null, refreshRecurringList));
}

async function checkActiveBlock() {
  await refreshTodaySegments();
  const newBlock = detectCurrentStandardBlock();
  const newProjectId = newBlock ? newBlock.area_id || null : null;
  const newDomainId = filingDomainId(newBlock);
  if (newProjectId === state.activeAreaId && newDomainId === state.activeDomainId) return;
  state.activeBlock = newBlock;
  state.activeAreaId = newProjectId;
  const domainChanged = newDomainId !== state.activeDomainId;
  state.activeDomainId = newDomainId;
  if (domainChanged) await refreshEngage();
  const inboxSection = document.getElementById("inbox-section");
  if (inboxSection && !inboxSection.contains(document.activeElement)) renderInbox();
}
