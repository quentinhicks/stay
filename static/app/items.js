function navBounds() {
  return {
    min: -Infinity,
    max: Infinity
  };
}

function dayOffset(date) {
  const today = new Date;
  today.setHours(0, 0, 0, 0);
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return Math.round((d - today) / 864e5);
}

function domainName(id) {
  const d = (state.domains || []).find(x => String(x.id) === String(id));
  return d && d.name || "—";
}

function domainIdForArea(areaId) {
  const a = areaId ? (state.areas || []).find(p => String(p.id) === String(areaId)) : null;
  return a && a.domain_id || null;
}

function filingDomainId(row) {
  if (!row) return null;
  if (row.area_id) return domainIdForArea(row.area_id);
  return row.domain_id || null;
}

function filingKey(row) {
  if (row && row.area_id) return `a:${row.area_id}`;
  if (row && row.domain_id) return `d:${row.domain_id}`;
  return "";
}

function filingBody(key) {
  const [k, id] = String(key || "").split(":");
  const n = parseInt(id) || null;
  return {
    area_id: k === "a" ? n : null,
    domain_id: k === "d" ? n : null
  };
}

function filingLabel(row) {
  if (row && row.area_id) {
    return ((state.areas || []).find(a => String(a.id) === String(row.area_id)) || {}).name || "";
  }
  return row && row.domain_id ? domainName(row.domain_id) : "";
}

function preserveCaret(id, rerender) {
  const before = document.getElementById(id);
  const pos = before ? [ before.selectionStart, before.selectionEnd ] : null;
  rerender();
  const after = document.getElementById(id);
  if (!after || !pos) return;
  after.focus();
  try {
    after.setSelectionRange(pos[0], pos[1]);
  } catch (e) {}
}

function undoablePatch(item, fields, label) {
  const prev = {};
  fields.forEach(f => {
    prev[f] = item[f] === undefined ? null : item[f];
  });
  pushUndo(label, async () => {
    await patchInboxItem(item.id, prev);
    await refreshAfterUndo();
  });
}

const NOTES_SAVE_MS = 700;

const openNotes = [];

function autoGrowNotes(ta) {
  if (!ta) return;
  const cap = ta.dataset.grow === "full" ? Infinity : Math.max(120, Math.round(window.innerHeight * .4));
  ta.style.height = "auto";
  ta.style.height = Math.min(ta.scrollHeight, cap) + "px";
  ta.style.overflowY = ta.scrollHeight > cap ? "auto" : "hidden";
}

function wireNotesAutosave(ta, commit) {
  let timer = null;
  let pending = false;
  const flush = async () => {
    clearTimeout(timer);
    timer = null;
    if (!pending) return;
    pending = false;
    await commit(ta.value);
  };
  ta.addEventListener("input", () => {
    autoGrowNotes(ta);
    pending = true;
    clearTimeout(timer);
    timer = setTimeout(flush, NOTES_SAVE_MS);
  });
  autoGrowNotes(ta);
  ta.__flushNotes = flush;
  wireMdShortcuts(ta);
  for (let i = openNotes.length - 1; i >= 0; i--) {
    if (!openNotes[i].isConnected) openNotes.splice(i, 1);
  }
  openNotes.push(ta);
  return flush;
}

function flushOpenNotes() {
  const all = openNotes.splice(0, openNotes.length);
  openNotes.push(...all.filter(ta => ta.isConnected));
  return Promise.all(all.map(ta => ta.__flushNotes()));
}

async function undoableDelete(id, label) {
  const snap = await snapshotItem(id);
  const res = await apiSend(`/api/inbox/${id}`, "DELETE");
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    toast(err.error || "Could not delete that");
    return false;
  }
  if (snap) {
    pushUndo(label, async () => {
      await apiSend("/api/inbox/restore", "POST", snap);
      await refreshAfterUndo();
    });
  }
  return true;
}

async function undoableProjectDelete(item, keep) {
  const res = await apiSend(`/api/projects/${item.id}${keep ? "?actions=keep" : ""}`, "DELETE").catch(() => null);
  const out = res && await res.json().catch(() => ({}));
  if (!res || !res.ok) {
    toast(out && out.error || "Could not delete that");
    return null;
  }
  const and = out.actions ? ` and ${plural(out.actions, "action")}` : "";
  const back = async () => {
    for (const snap of out.undo) await apiSend("/api/inbox/restore", "POST", snap);
  };
  pushUndo(`deleted "${item.content}"${and}`, async () => {
    await back();
    await refreshAfterUndo();
  });
  if (and) toast(`Deleted "${item.content}"${and}`);
  return out;
}

function projectHolds(id) {
  return [ ...state.mapItems || [], ...state.inbox || [] ].some(i => i.project_id === id) || (state.projects || []).some(p => p.id === id && p.action_count > 0);
}

const EST_TAGS = [ "5m", "15m", "45m", "2h" ];

const PRIORITY_TAGS = [ "p1", "p2", "p3" ];

function dueOf(item) {
  return item.effective_deadline || item.deadline || null;
}

function dueChip(item, cls) {
  const due = dueOf(item);
  if (!due) return "";
  const own = item.deadline === due;
  return `<span class="${cls} due-chip${due <= wallDay() ? " due-chip-hot" : ""}${own ? "" : " due-chip-inherited"}"${own ? "" : ' title="From the project this belongs to"'}>${dueWords(due)}</span>`;
}

function geoDistM(aLat, aLng, bLat, bLng) {
  const R = 6371e3, toR = d => d * Math.PI / 180;
  const dLat = toR(bLat - aLat), dLng = toR(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toR(aLat)) * Math.cos(toR(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

let _geoWatchId = null;

function initGeo() {
  if (!("geolocation" in navigator)) return;
  if (_geoWatchId != null) navigator.geolocation.clearWatch(_geoWatchId);
  let last = null;
  _geoWatchId = navigator.geolocation.watchPosition(pos => {
    const {latitude: lat, longitude: lng} = pos.coords;
    const moved = !last || geoDistM(last.lat, last.lng, lat, lng) > 30;
    state.geo = {
      ok: true,
      lat: lat,
      lng: lng
    };
    if (moved) {
      last = {
        lat: lat,
        lng: lng
      };
      renderEngage();
    }
  }, () => {
    const was = state.geo.ok;
    state.geo = {
      ok: false
    };
    if (was !== false) renderEngage();
  }, {
    enableHighAccuracy: false,
    maximumAge: 6e4,
    timeout: 2e4
  });
}

const DEVICE_TAGS = [ "pc", "phone" ];

function detectDevice() {
  if (window.pywebview) return "pc";
  const ua = navigator.userAgent || "";
  if (/iPhone|iPod|Android|Windows Phone|Mobile/i.test(ua)) return "phone";
  return (navigator.maxTouchPoints || 0) > 0 && window.matchMedia("(pointer: coarse)").matches ? "phone" : "pc";
}

function timeGateOn() {
  return localStorage.getItem("timeGate") !== "off";
}

function currentDevice() {
  const override = localStorage.getItem("device");
  return DEVICE_TAGS.includes(override) ? override : detectDevice();
}

function deviceTagMap() {
  const tagDev = {};
  DEVICE_TAGS.forEach(t => {
    tagDev[t] = t;
  });
  (state.tagDevices || []).forEach(b => {
    tagDev[b.tag] = b.device;
  });
  return tagDev;
}

function itemOnDevice(item, device, tagDev) {
  const map = tagDev || deviceTagMap();
  const devs = itemTags(item).map(t => map[t]).filter(Boolean);
  return !devs.length || devs.includes(device);
}

function itemDevices(item, tagDev) {
  const map = tagDev || deviceTagMap();
  return [ ...new Set(itemTags(item).map(t => map[t]).filter(Boolean)) ];
}

function itemTags(item) {
  return ((item.effective_tags != null ? item.effective_tags : item.tags) || "").split(/\s+/).filter(Boolean);
}

function ownTags(item) {
  return (item.tags || "").split(/\s+/).filter(Boolean);
}

function inheritedTags(item) {
  const own = new Set(ownTags(item));
  return itemTags(item).filter(t => !own.has(t));
}

function parseTags(text) {
  const tags = [];
  const content = text.replace(/(^|\s)#([a-z0-9_-]+)\b/gi, (m, sp, t) => {
    tags.push(t.toLowerCase());
    return sp;
  }).replace(/\s+/g, " ").trim();
  if (!content) return {
    content: text.trim(),
    tags: []
  };
  return {
    content: content,
    tags: [ ...new Set(tags) ]
  };
}

function clarifyBarLabel() {
  if (!state.inboxRead) return "Clarify";
  const device = currentDevice();
  const tagDev = deviceTagMap();
  const away = state.inbox.filter(i => !itemOnDevice(i, device, tagDev));
  const here = state.inbox.length - away.length;
  if (!away.length) return `Clarify ${here}`;
  const where = {};
  away.forEach(i => itemDevices(i, tagDev).forEach(d => {
    where[d] = (where[d] || 0) + 1;
  }));
  const parts = Object.keys(where).sort().map(d => `${where[d]} ${d}`);
  return `Clarify ${here} · ${parts.join(" ")}`;
}

function renderInbox() {
  const el = document.getElementById("eg-clarify");
  if (el) el.textContent = clarifyBarLabel();
}
