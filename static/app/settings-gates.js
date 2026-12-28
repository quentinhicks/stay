function gatesFrameSrc(nodeId, date) {
  const parts = [];
  if (date && date !== wallDay()) parts.push(`date=${date}`);
  if (nodeId != null) parts.push(`sel=${nodeId}`);
  return "/gates?embed=1" + (parts.length ? "#" + parts.join("&") : "");
}

function mountGatesFrame(src) {
  const frame = document.getElementById("gates-frame");
  if (!frame) return;
  if (src) frame.src = src; else if (!frame.getAttribute("src")) frame.src = gatesFrameSrc(null, null);
}

async function openGatesDashboard(nodeId, date) {
  mountGatesFrame(gatesFrameSrc(nodeId, date));
  await goRoute("settings/qr", true);
}

async function renderQrManager() {
  const panel = document.getElementById("be-qr-section");
  const locPanel = document.getElementById("be-loc-section");
  if (!panel || !locPanel) return;
  panel.innerHTML = emptyHtml("Loading…");
  let nodes = null;
  let locations = null;
  try {
    [nodes, locations] = await Promise.all([ fetch("/api/accountability/nodes").then(r => r.json()), fetch("/api/locations").then(r => r.json()) ]);
  } catch (e) {
    nodes = null;
  }
  if (!Array.isArray(nodes)) {
    panel.innerHTML = emptyHtml("Failed to load gates.", "se-error");
    locPanel.innerHTML = "";
    return;
  }
  state.accountabilityNodes = nodes;
  state.locations = Array.isArray(locations) ? locations : [];
  beCounts.qr = nodes.filter(n => n.active).length;
  beCounts.locations = state.locations.filter(l => l.active !== 0).length;
  panel.innerHTML = gatesBoundary(nodes);
  [ [ "ac-wake-node", "qr_wake_node_id" ], [ "ac-sleep-node", "qr_sleep_node_id" ] ].forEach(([selId, key]) => {
    const sel = document.getElementById(selId);
    if (!sel) return;
    sel.addEventListener("change", async e => {
      const value = e.target.value || null;
      state.settings = await apiSend("/api/settings", "PATCH", {
        [key]: value
      }).then(r => r.json());
      renderTimeline();
      if (calWeek.on) refreshCalWeek();
    });
  });
  locPanel.innerHTML = `\n    <div class="be-list" id="be-location-list">\n      ${state.locations.map(l => beRow({
    id: l.id,
    name: l.name,
    dim: l.active === 0,
    meta: `${l.lat}, ${l.lng} · ${l.radius_m}m`,
    badge: l.active === 0 ? "paused" : ""
  })).join("")}${beAddRow("Add location")}\n    </div>`;
  wireBeList(document.getElementById("be-location-list"), "location", state.locations);
}

const GATE_REASONS = {
  absent: "no scan",
  no_scan: "no scan",
  geofence: "scanned somewhere else",
  geofence_fail: "scanned somewhere else",
  routine_incomplete: "routine not done",
  routine_late: "routine done late",
  hours_short: "short of the hours",
  social_floor: "social floor not met"
};

const gateReason = r => GATE_REASONS[r] || (r || "failed").replace(/_/g, " ");

function gatesBoundary(nodes) {
  const row = (id, name, sel) => `<div class="be-set-row">\n      <span class="be-set-name">${name}</span>\n      <select id="${id}" class="be-set-ctl"><option value="">— none —</option>${nodes.map(n => `<option value="${n.id}"${String(n.id) === String(sel) ? " selected" : ""}>${escHtml(n.label)}${n.active ? "" : " (paused)"}</option>`).join("")}</select>\n    </div>`;
  return `<div class="be-sub-head">Calendar</div>\n    <div class="be-list">${row("ac-wake-node", "Wake time gate", state.settings.qr_wake_node_id)}${row("ac-sleep-node", "Bedtime gate", state.settings.qr_sleep_node_id)}</div>\n    <div class="be-note">On the days it runs, the gate sets that time. On other days the time is yours to move on the calendar.</div>`;
}
