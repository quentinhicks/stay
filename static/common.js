"use strict";

const DAY_MIN = 1440;

const UNDO_MAX = 30;

function escHtml(s) {
  return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function emptyHtml(text, cls) {
  return `<div class="empty${cls ? " " + cls : ""}">${escHtml(text)}</div>`;
}

function plural(n, word) {
  n = n || 0;
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

function beRow(opts) {
  return `<button class="be-list-row${opts.dim ? " be-dim" : ""}" data-row="${opts.id == null ? "" : opts.id}"${opts.attrs ? " " + opts.attrs : ""}>\n    ${opts.color ? `<span class="be-swatch" style="background:${escHtml(opts.color)}"></span>` : ""}\n    <span class="be-row-text">\n      <span class="be-row-name">${escHtml(opts.name)}</span>\n      ${opts.meta ? `<span class="be-row-meta">${escHtml(opts.meta)}</span>` : ""}\n      ${opts.sub ? `<span class="be-row-sub${opts.subClass ? " " + opts.subClass : ""}">${escHtml(opts.sub)}</span>` : ""}\n    </span>\n    ${opts.badge ? `<span class="badge">${escHtml(opts.badge)}</span>` : ""}\n    <span class="be-chev">›</span>\n  </button>`;
}

function beAddRow(label, attrs) {
  return `<button class="be-add-row" data-add="1"${attrs ? " " + attrs : ""}>+ ${escHtml(label)}</button>`;
}

function formatDateYMD(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function wallDay() {
  return formatDateYMD(new Date);
}

const WEEKDAYS = [ {
  i: 0,
  rrule: "MO",
  nday: "mo",
  name: "Mon",
  long: "Monday",
  letter: "M"
}, {
  i: 1,
  rrule: "TU",
  nday: "tu",
  name: "Tue",
  long: "Tuesday",
  letter: "T"
}, {
  i: 2,
  rrule: "WE",
  nday: "we",
  name: "Wed",
  long: "Wednesday",
  letter: "W"
}, {
  i: 3,
  rrule: "TH",
  nday: "th",
  name: "Thu",
  long: "Thursday",
  letter: "R"
}, {
  i: 4,
  rrule: "FR",
  nday: "fr",
  name: "Fri",
  long: "Friday",
  letter: "F"
}, {
  i: 5,
  rrule: "SA",
  nday: "sa",
  name: "Sat",
  long: "Saturday",
  letter: "S"
}, {
  i: 6,
  rrule: "SU",
  nday: "su",
  name: "Sun",
  long: "Sunday",
  letter: "U"
} ];

function jsDateToDayOfWeek(date) {
  return (date.getDay() + 6) % 7;
}

function weekdayOf(date) {
  return WEEKDAYS[jsDateToDayOfWeek(date)];
}

function weekdayName(i) {
  const w = WEEKDAYS[parseInt(i, 10)];
  return w ? w.name : undefined;
}

function weekdayToggles(selected, opts) {
  const o = opts || {};
  const value = o.value || (w => w.i);
  const attr = o.attr || "day";
  return `<div class="wd-toggles${o.cls ? " " + o.cls : ""}"${o.wrapAttrs ? " " + o.wrapAttrs : ""}>${WEEKDAYS.map(w => {
    const v = value(w);
    return `<button type="button" class="chip wd-toggle${selected.includes(v) ? " on" : ""}" data-${attr}="${escHtml(String(v))}" title="${w.long}">${w.letter}</button>`;
  }).join("")}</div>`;
}

const DATE_NAV_SVG = {
  prev: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>',
  next: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>'
};

function dateNavHtml(o) {
  const unit = o.unit || "day";
  return `<div class="date-nav${o.cls ? " " + o.cls : ""}">\n    <button type="button" class="date-nav-step" ${o.prev} title="Previous ${unit}" aria-label="Previous ${unit}"${o.prevDisabled ? " disabled" : ""}>${DATE_NAV_SVG.prev}</button>\n    ${o.label}\n    <button type="button" class="date-nav-step" ${o.next} title="Next ${unit}" aria-label="Next ${unit}"${o.nextDisabled ? " disabled" : ""}>${DATE_NAV_SVG.next}</button>\n    ${o.today ? `<button type="button" class="chip chip-sm date-nav-today" ${o.today}\n      title="Back to the current ${unit}">Today</button>` : ""}\n  </div>`;
}

function timeToMinutes(timeStr) {
  const [h, m] = timeStr.split(":").map(Number);
  return h * 60 + m;
}

function minutesToHHMM(minutes) {
  const h = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function spanEndMin(startHHMM, endHHMM) {
  const s = timeToMinutes(startHHMM);
  const e = timeToMinutes(endHHMM);
  return e < s ? e + DAY_MIN : e;
}

function windowEndMin(endHHMM, offsetDays) {
  return timeToMinutes(endHHMM) + (offsetDays ? DAY_MIN : 0);
}

function clockHHMM(minutes) {
  return minutesToHHMM((Math.round(minutes) % DAY_MIN + DAY_MIN) % DAY_MIN);
}

function gateDayState(g) {
  return g.hidden ? "hidden" : g.skipped ? "off" : "on";
}

function gateDayBody(from, to) {
  return to === "on" ? {
    skipped: false
  } : to === "hidden" ? {
    hidden: true
  } : from === "hidden" ? {
    hidden: false
  } : {
    skipped: true
  };
}

const GATE_DAY_WORDS = {
  on: {
    verb: "put that day back on",
    done: "is back on",
    undo: "put back"
  },
  off: {
    verb: "call that day off",
    done: "is called off",
    undo: "called off"
  },
  hidden: {
    verb: "hide that day",
    done: "is hidden",
    undo: "hid"
  }
};

function localDatePlusDays(dateStr, days) {
  const d = new Date(dateStr + "T12:00:00");
  d.setDate(d.getDate() + days);
  return formatDateYMD(d);
}

function minutesSince(now, then) {
  const d = now - then;
  return d < -DAY_MIN / 2 ? d + DAY_MIN : d;
}

let REQUEST_MS = 12e3;

const SLOW_REQUEST_MS = 9e4;

const SLOW_REQUEST = /\/api\/(gcal|sheets)\/refresh|\/api\/vision|\/api\/doc-images|\/api\/calendars|\/api\/plan-gates\/\d+\/proof|\/api\/claude\/check/;

let lastStallToast = 0;

function signedOutCheck(res) {
  if (res.status === 401) {
    try {
      const last = Number(sessionStorage.getItem("signedOutAt")) || 0;
      if (Date.now() - last > 1e4) {
        sessionStorage.setItem("signedOutAt", String(Date.now()));
        (window.top || window).location.reload();
      }
    } catch (e) {}
  }
  return res;
}

(function limitRequests() {
  const send = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const method = (init && init.method || input && input.method || "GET").toUpperCase();
    if (method !== "GET" && method !== "HEAD") getsInFlight.clear();
    if (init && init.signal) return send(input, init);
    const url = typeof input === "string" ? input : input && input.url || "";
    const ctl = new AbortController;
    let stalled = false;
    const timer = setTimeout(() => {
      stalled = true;
      ctl.abort(new Error("the server did not answer"));
    }, SLOW_REQUEST.test(url) ? SLOW_REQUEST_MS : REQUEST_MS);
    return send(input, {
      ...init || {},
      signal: ctl.signal
    }).then(signedOutCheck).finally(() => {
      clearTimeout(timer);
      if (stalled && Date.now() - lastStallToast > 8e3) {
        lastStallToast = Date.now();
        toast("The server did not answer — check the connection");
      }
    });
  };
})();

const getsInFlight = new Map;

function apiGet(path, fallback) {
  let body = getsInFlight.get(path);
  if (!body) {
    body = getBatch ? new Promise((resolve, reject) => getBatch.push({
      path: path,
      resolve: resolve,
      reject: reject
    })) : getText(path);
    getsInFlight.set(path, body);
    const done = () => {
      if (getsInFlight.get(path) === body) getsInFlight.delete(path);
    };
    body.then(done, done);
  }
  return body.then(text => JSON.parse(text)).catch(() => fallback);
}

function getText(path) {
  return fetch(path).then(r => r.ok ? r.text() : Promise.reject(r.status));
}

let getBatch = null;

function batchGets(run, copy) {
  if (getBatch) return run();
  getBatch = [];
  try {
    return run();
  } finally {
    const asked = getBatch;
    getBatch = null;
    sendBatch(asked, copy);
  }
}

function sendBatch(asked, copy) {
  if (!asked.length) return;
  if (asked.length === 1) {
    getText(asked[0].path).then(asked[0].resolve, asked[0].reject);
    return;
  }
  fetch("/api/batch?" + (copy ? "copy=1&" : "") + asked.map(a => "p=" + encodeURIComponent(a.path)).join("&")).then(r => r.ok ? r.json() : Promise.reject(r.status)).then(parts => asked.forEach(a => {
    const part = parts[a.path];
    if (part && part.status === 200) a.resolve(part.body); else a.reject(part ? part.status : "missing");
  }), () => asked.forEach(a => getText(a.path).then(a.resolve, a.reject)));
}

let captureKeyPending = null;

function captureKeyFor(text) {
  if (!captureKeyPending || captureKeyPending.text !== text) {
    const b = crypto.getRandomValues(new Uint8Array(12));
    captureKeyPending = {
      text: text,
      key: Array.from(b, x => x.toString(16).padStart(2, "0")).join("")
    };
  }
  return captureKeyPending.key;
}

function captureKeyDone(text) {
  if (captureKeyPending && captureKeyPending.text === text) captureKeyPending = null;
}

const CAPTURE_QUEUE_KEY = "captureQueue";

const captureFlying = new Set;

const captureSentAs = new Map;

function capturesKept() {
  try {
    const q = JSON.parse(localStorage.getItem(CAPTURE_QUEUE_KEY) || "[]");
    return Array.isArray(q) ? q.filter(c => c && c.key && c.text) : [];
  } catch (e) {
    return [];
  }
}

function captureKeep(c) {
  try {
    localStorage.setItem(CAPTURE_QUEUE_KEY, JSON.stringify([ ...capturesKept().filter(x => x.key !== c.key), c ]));
    return true;
  } catch (e) {
    return false;
  }
}

function captureDrop(key) {
  const left = capturesKept().filter(c => c.key !== key);
  try {
    if (left.length) localStorage.setItem(CAPTURE_QUEUE_KEY, JSON.stringify(left)); else localStorage.removeItem(CAPTURE_QUEUE_KEY);
  } catch (e) {}
}

const capturesWaiting = () => capturesKept().filter(c => !captureFlying.has(c.key));

async function captureSend(c) {
  captureFlying.add(c.key);
  const res = await apiSend("/api/inbox", "POST", {
    content: c.text,
    capture_key: c.key
  }).catch(() => null);
  const item = res && res.ok ? await res.json().catch(() => null) : null;
  captureFlying.delete(c.key);
  if (item) {
    captureSentAs.set(c.key, item);
    captureDrop(c.key);
    return {
      item: item
    };
  }
  return !res || res.ok || res.status >= 500 ? {
    away: true
  } : {
    refused: `the server said ${res.status}`,
    status: res.status
  };
}

let captureRound = null;

function sendCaptures() {
  captureRound = captureRound || (async () => {
    let went = 0;
    for (const c of capturesWaiting()) {
      if (!capturesKept().some(x => x.key === c.key)) continue;
      const sent = await captureSend(c);
      if (sent.away) break;
      if (sent.item) went++;
    }
    return went;
  })().finally(() => {
    captureRound = null;
  });
  return captureRound;
}

async function captureTakeBack(key) {
  captureDrop(key);
  const item = captureSentAs.get(key);
  return item ? apiSend(`/api/inbox/${item.id}`, "DELETE") : null;
}

function apiSend(path, method, body) {
  return fetch(path, body === undefined ? {
    method: method
  } : {
    method: method,
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  });
}

async function apiSendData(path, method, body) {
  try {
    const r = await apiSend(path, method, body);
    const data = await r.json().catch(() => ({}));
    return {
      ok: r.ok,
      status: r.status,
      data: data
    };
  } catch (e) {
    return {
      ok: false,
      status: 0,
      data: {
        error: "No connection — nothing was saved."
      }
    };
  }
}

let toastTimer = null;

function toast(msg) {
  if (window.frameElement) {
    window.parent.toast(msg);
    return;
  }
  let el = document.getElementById("app-toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "app-toast";
    el.setAttribute("role", "status");
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add("toast-on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("toast-on"), Math.max(2600, 60 * String(msg).length));
}

function freeArea(vt, vh) {
  let top = 0, bottom = vh;
  if (!SHEET_AT_BOTTOM.matches) return {
    top: top,
    bottom: bottom
  };
  const box = id => {
    const el = document.getElementById(id);
    const r = el && el.getBoundingClientRect();
    return r && r.height ? r : null;
  };
  const nav = box("top-nav");
  if (nav) top = Math.max(0, nav.bottom - vt);
  [ "wait-line", "global-bar", "tab-dock" ].map(box).filter(Boolean).forEach(r => {
    bottom = Math.min(bottom, r.top - vt);
  });
  return bottom - top > 120 ? {
    top: top,
    bottom: bottom
  } : {
    top: 0,
    bottom: vh
  };
}

function fitInViewport(el, x, y, pad = 8) {
  if (x != null) {
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
  }
  const vv = window.visualViewport;
  let vw = window.innerWidth;
  if (!el.closest(".dock-panel") && el.closest(".m-overlay, #map-overlay")) {
    document.querySelectorAll(".dock-panel:not(.hidden)").forEach(d => {
      const r = d.getBoundingClientRect();
      if (r.width && r.left > vw / 2) vw = Math.min(vw, r.left);
    });
  }
  const vh = vv ? Math.min(vv.height, window.innerHeight) : window.innerHeight;
  const vt = vv && Math.abs(vv.scale - 1) <= .01 ? Math.max(0, vv.offsetTop) : 0;
  const free = freeArea(vt, vh), room = free.bottom - free.top - 2 * pad;
  if (el.dataset.fitCap) {
    el.style.maxHeight = "";
    el.style.maxWidth = "";
    delete el.dataset.fitCap;
  }
  let r = el.getBoundingClientRect();
  if (r.height > room) {
    el.style.maxHeight = `${room}px`;
    el.style.overflowY = "auto";
    el.dataset.fitCap = "1";
  }
  if (r.width > vw - 2 * pad) {
    el.style.maxWidth = `${vw - 2 * pad}px`;
    el.dataset.fitCap = "1";
  }
  if (el.dataset.fitCap) r = el.getBoundingClientRect();
  const back = (lo, hi, from, to) => Math.max(from + pad - lo, Math.min(0, to - pad - hi));
  const dx = back(r.left, r.right, 0, vw), dy = back(r.top - vt, r.bottom - vt, free.top, free.bottom);
  if (dx) {
    el.style.left = `${el.offsetLeft + dx}px`;
    el.style.right = "auto";
  }
  if (dy) {
    el.style.top = `${el.offsetTop + dy}px`;
    el.style.bottom = "auto";
  }
}

const TOUCH = window.matchMedia("(hover: none)").matches;

const ENTER_MARK = TOUCH ? "" : " ⏎";

const SHEET_AT_BOTTOM = (window.frameElement ? window.parent : window).matchMedia("(max-width: 899px)");

const popPress = {
  at: null
};

const POP_PASSES = "#obj-menu, #obj-menu-scrim, .wk-pop, .tn-menu, .pop-panel";

function popRecord(target, x, y) {
  if (!target || !target.closest || target.closest(POP_PASSES)) return;
  const el = target.closest("[data-obj], [data-wk], button, a, input, .chip, [data-row], [data-id]") || target;
  const r = el.getBoundingClientRect();
  let {left: left, right: right, top: top, bottom: bottom} = r;
  const wide = r.width > 320;
  if (x != null && wide) {
    left = x - 12;
    right = x + 12;
  }
  if (y != null && r.height > 200) {
    top = y - 12;
    bottom = y + 12;
  }
  popPress.at = {
    left: left,
    right: right,
    top: top,
    bottom: bottom,
    under: wide
  };
}

function popBounds() {
  const strip = document.getElementById("top-nav"), dock = document.getElementById("global-bar");
  const t = strip && strip.getBoundingClientRect(), b = dock && dock.getBoundingClientRect();
  const own = {
    top: t && t.height ? t.bottom : 0,
    bottom: b && b.height ? b.top : window.innerHeight
  };
  if (!window.frameElement) return own;
  const f = window.frameElement.getBoundingClientRect(), p = window.parent.popBounds();
  return {
    top: Math.max(own.top, p.top - f.top),
    bottom: Math.min(own.bottom, p.bottom - f.top)
  };
}

function popOpen(el, at) {
  el.__popAt = at;
  placePop(el);
}

function placePop(el) {
  if (el.classList.contains("hidden") && !SHEET_AT_BOTTOM.matches) return;
  if (SHEET_AT_BOTTOM.matches) {
    if (!el.__popStood) return;
    el.__popStood = false;
    if (!el.matches('.sheet, [role="dialog"]')) {
      fitInViewport(el);
      return;
    }
    popClear(el);
    return;
  }
  el.__popStood = true;
  const gap = 8;
  const w = el.offsetWidth, vw = window.innerWidth;
  const see = popBounds();
  const nav = see.top + gap, floor = see.bottom - gap;
  const r = el.__popAt || {
    left: (vw - w) / 2,
    right: (vw - w) / 2,
    top: nav,
    bottom: nav,
    under: true
  };
  const below = floor - r.bottom - gap, above = r.top - nav - gap;
  const down = below >= 320 || below >= above;
  const room = down ? below : above;
  el.style.setProperty("--pop-room", r.under && room >= 420 ? `${room}px` : `${floor - nav}px`);
  const h = el.offsetHeight;
  let x, y;
  if (!r.under) {
    const right = vw - gap - r.right, left = r.left - gap;
    x = right >= w + gap || right >= left ? r.right + gap : r.left - gap - w;
    y = r.top;
  } else {
    x = r.left;
    y = down ? r.bottom + gap : r.top - gap - h;
  }
  y = Math.max(nav, Math.min(y, floor - h));
  el.style.bottom = "auto";
  fitInViewport(el, x, y);
}

function popClear(el) {
  el.__popStood = false;
  [ "left", "top", "right", "bottom", "max-height", "overflow-y" ].forEach(k => el.style.removeProperty(k));
}

function popInstall() {
  document.addEventListener("pointerdown", e => popRecord(e.target, e.clientX, e.clientY), true);
  document.addEventListener("contextmenu", e => popRecord(e.target, e.clientX, e.clientY), true);
  document.addEventListener("keydown", e => {
    const on = document.activeElement && document.activeElement !== document.body ? document.activeElement : document.querySelector("#map-body .map-row-sel");
    if (!on || !on.getBoundingClientRect().width) return;
    popRecord(on, on.getBoundingClientRect().left + 40);
  }, true);
  const place = el => {
    if (el.classList.contains("pop-panel")) placePop(el);
  };
  const grown = new ResizeObserver(list => list.forEach(x => place(x.target)));
  document.querySelectorAll(".pop-panel, .sheet").forEach(el => grown.observe(el));
  window.addEventListener("resize", () => document.querySelectorAll(".pop-panel").forEach(place));
}

async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (e) {}
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-1000px";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return !!ok;
  } catch (e) {
    return false;
  }
}

async function copyAndSay(text, label) {
  if (await copyText(text)) {
    toast(`${label} copied`);
    return true;
  }
  toast(`Could not copy — ${text}`);
  return false;
}

function makeUndoStack(onChange) {
  const entries = [];
  const changed = () => {
    if (onChange) onChange(entries.length ? entries[entries.length - 1] : null, entries.length);
  };
  return {
    push(label, inverse) {
      entries.push({
        label: label,
        inverse: inverse
      });
      if (entries.length > UNDO_MAX) entries.shift();
      changed();
    },
    async run() {
      const entry = entries.pop();
      changed();
      if (!entry) {
        toast("Nothing to undo");
        return;
      }
      try {
        if (await entry.inverse() !== false) toast("Undone: " + entry.label);
      } catch (e) {
        toast("Couldn't undo " + entry.label);
      }
    },
    clear() {
      entries.length = 0;
      changed();
    },
    get size() {
      return entries.length;
    }
  };
}

function applyTheme(theme) {
  const light = theme === "light";
  document.documentElement.classList.toggle("theme-light", light);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = getComputedStyle(document.documentElement).getPropertyValue("--surface-mid").trim() || meta.content;
  const label = document.getElementById("theme-label");
  if (!label) return;
  label.textContent = light ? "Light" : "Dark";
  document.getElementById("theme-icon-sun").classList.toggle("hidden", !light);
  document.getElementById("theme-icon-moon").classList.toggle("hidden", light);
}

function storedTheme() {
  try {
    return localStorage.getItem("theme") || "dark";
  } catch (e) {
    return "dark";
  }
}

function privacyOn() {
  return document.documentElement.classList.contains("priv-mode");
}

function setPrivacy(on) {
  document.documentElement.classList.toggle("priv-mode", !!on);
  try {
    if (on) sessionStorage.setItem("privacy", "1"); else sessionStorage.removeItem("privacy");
  } catch (e) {}
  document.dispatchEvent(new Event("privacychange"));
}

try {
  if (sessionStorage.getItem("privacy") === "1") {
    document.documentElement.classList.add("priv-mode");
  }
} catch (e) {}

function isPrivacyChord(e) {
  return e.altKey && (e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === "p" || e.key === "P");
}

function isRefreshChord(e) {
  if (e.altKey || e.shiftKey) return false;
  return e.key === "F5" ? !e.ctrlKey && !e.metaKey : (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "r";
}

const typedFields = new Set;

document.addEventListener("input", e => {
  if (e.target.type !== "checkbox" && e.target.type !== "radio") typedFields.add(e.target);
}, true);

function unsavedTyping() {
  for (const el of typedFields) if (!el.isConnected) typedFields.delete(el);
  return [ ...typedFields ].some(el => !el.__flushNotes && ![ "eg-capture", "nh-input" ].includes(el.id) && el.getClientRects().length && (el.isContentEditable ? el.textContent : el.value || "").trim());
}

function readDataUrl(blob) {
  return new Promise(res => {
    const r = new FileReader;
    r.onload = () => res(r.result);
    r.onerror = () => res(null);
    r.readAsDataURL(blob);
  });
}

async function fitPhoto(file, size) {
  const data = await readDataUrl(file);
  if (!data || file.type === "image/gif") return data;
  const img = await new Promise(res => {
    const im = new Image;
    im.onload = () => res(im);
    im.onerror = () => res(null);
    im.src = data;
  });
  if (!img) return data;
  const {w: w, h: h, max: max, keep: keep} = size;
  const sw = max ? img.naturalWidth : Math.min(img.naturalWidth, img.naturalHeight * w / h);
  const sh = max ? img.naturalHeight : sw * h / w;
  const scale = Math.min(1, max ? max / Math.max(sw, sh) : w / sw);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(sw * scale);
  canvas.height = Math.round(sh * scale);
  canvas.getContext("2d").drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, 0, 0, canvas.width, canvas.height);
  const type = max && !keep || /hei[cf]/i.test(file.type || file.name) ? "image/jpeg" : /^image\/(png|jpeg|webp)$/.test(file.type) ? file.type : "image/png";
  return canvas.toDataURL(type, .92);
}

const PG_HEIC = /\.(heic|heif)$/i;

function pgIsHeic(f) {
  return /^image\/hei[cf]/.test(f.type) || PG_HEIC.test(f.name || "");
}

function pgShotsHtml(d) {
  return d.photos.map((p, i) => `<span class="eg-pg-shot">${p.startsWith("data:image/hei") ? '<span class="eg-pg-heic">HEIC</span>' : `<img src="${p}" alt="">`}\n    <button class="eg-pg-unshot" data-i="${i}" title="Take this photo out">×</button></span>`).join("");
}

function photoNoteHtml(d, placeholder, extra) {
  return `<div class="eg-pg-shots">${pgShotsHtml(d)}</div>\n    <textarea class="eg-pg-note" rows="2" placeholder="${escHtml(placeholder)}">${escHtml(d.note)}</textarea>\n    <div class="eg-pg-actions">\n      <label class="eg-pg-pick">Add photos<input type="file" accept="image/*,.heic,.heif" multiple hidden></label>\n      ${extra}\n    </div>`;
}

function wirePhotoNote(card, draft) {
  const note = card.querySelector(".eg-pg-note");
  const paint = () => {
    const box = card.querySelector(".eg-pg-shots");
    box.innerHTML = pgShotsHtml(draft);
    box.querySelectorAll(".eg-pg-unshot").forEach(b => b.addEventListener("click", () => {
      draft.photos.splice(Number(b.dataset.i), 1);
      paint();
    }));
  };
  const stage = async files => {
    for (const f of files) {
      if (pgIsHeic(f)) {
        const raw = await readDataUrl(f);
        if (raw) draft.photos.push("data:image/heic;base64," + raw.slice(raw.indexOf(",") + 1));
        continue;
      }
      const data = await fitPhoto(f, {
        max: 1568
      });
      if (data && /^data:image\/(jpeg|png|webp|gif);/.test(data)) draft.photos.push(data); else toast(`${f.name || "That photo"} can't be read — send it as JPEG, PNG or HEIC`);
    }
    paint();
  };
  const images = list => [ ...list || [] ].filter(f => f.type.startsWith("image/") || pgIsHeic(f));
  paint();
  note.addEventListener("input", () => {
    draft.note = note.value;
  });
  card.addEventListener("paste", e => {
    const files = images(e.clipboardData && e.clipboardData.files);
    if (!files.length) return;
    e.preventDefault();
    stage(files);
  });
  card.addEventListener("dragover", e => e.preventDefault());
  card.addEventListener("drop", e => {
    const files = images(e.dataTransfer && e.dataTransfer.files);
    if (!files.length) return;
    e.preventDefault();
    stage(files);
  });
  const pick = card.querySelector(".eg-pg-pick input");
  pick.addEventListener("change", () => {
    stage(images(pick.files));
    pick.value = "";
  });
}

const GATE_STATUSES = {
  held: "waiting, can be disputed",
  disputed: "disputed, with the second judge",
  succeeded: "charged",
  charging: "charging…",
  failed: "not charged (nothing was sent, or it was refused)",
  unknown: "may have been charged (no answer)",
  capped: "not charged (weekly cap)",
  dryrun: "dry run, no money moved",
  would_fire: "not charged (charging was off)",
  stale: "not charged (too late)",
  too_small: "not charged (under Beeminder’s $1)",
  excused: "dropped after your dispute",
  unsure: "not charged (not sure it was missed)",
  ok: "met",
  "n/a": "did not run"
};

const gateStatus = st => GATE_STATUSES[st] || (st || "—").replace(/_/g, " ");

function chargeAt(iso) {
  const day = String(iso).slice(0, 10), time = String(iso).slice(11, 16), today = wallDay();
  if (day === today) return time;
  const next = new Date(today + "T12:00:00");
  next.setDate(next.getDate() + 1);
  return `${time} ${day === formatDateYMD(next) ? "tomorrow" : "on " + day}`;
}

function chargeWords(c) {
  const cost = "$" + (c.amount_cents / 100).toFixed(2);
  if (c.state === "held") {
    return c.staked ? `${cost} at ${chargeAt(c.until)}` : `Nothing at stake. You can dispute it until ${chargeAt(c.until)}`;
  }
  if (c.state === "disputed") {
    return c.review === "missed" ? `The second judge says it was missed${c.staked ? `. ${cost} will be charged` : ""}` : `Disputed. A second judge decides by ${chargeAt(c.until)}`;
  }
  const said = gateStatus(c.state);
  return [ "succeeded", "unknown" ].includes(c.state) ? `${cost} ${said}` : said[0].toUpperCase() + said.slice(1);
}

function disputeHtml(c, draft) {
  return `<div class="dispute">\n    <div class="eg-pg-words">${c.strict ? "This gate is strict: a second, stronger AI judge decides from your sentence, your photos and the record. If it is not sure, nothing is charged." : "Your word is final: once you dispute it, this miss is dropped and nothing is charged."}</div>\n    ${photoNoteHtml(draft, "One sentence: why is this wrong?", '<button class="eg-pg-send">Dispute</button>')}</div>`;
}

function wireDispute(el, c, draft, done) {
  wirePhotoNote(el, draft);
  const btn = el.querySelector(".eg-pg-send");
  btn.addEventListener("click", async () => {
    if (!draft.note.trim()) {
      toast("Say in a sentence why it is wrong");
      el.querySelector(".eg-pg-note").focus();
      return;
    }
    btn.disabled = true;
    const res = await apiSendData(`/api/gates/charges/${c.id}/dispute`, "POST", {
      why: draft.note,
      photos: draft.photos
    });
    btn.disabled = false;
    if (!res.ok) {
      toast(res.data.error || "Not sent");
      return;
    }
    toast(res.data.state === "excused" ? "Dropped. Nothing is charged." : "Sent to the second judge");
    if (document.activeElement) document.activeElement.blur();
    await done();
  });
}
