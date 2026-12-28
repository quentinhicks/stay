function initOffline() {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.register("/sw.js").catch(() => {});
  navigator.serviceWorker.addEventListener("message", e => {
    const msg = e.data || {};
    if (msg.type === "pt-stale") markStale(true);
    if (msg.type === "pt-live" && staleShown) cameBack();
    if (msg.type === "pt-update" && msg.key === "/" && performance.now() < 4e4) {
      if (!pageTouched) location.reload(); else toast("A newer version is ready — it opens next time");
    }
  });
  if (!navigator.onLine) markStale(true);
  window.addEventListener("offline", () => markStale(true));
  window.addEventListener("online", () => {
    toast("Back online");
    outboxSend();
    cameBack();
  });
  outboxSend();
  document.addEventListener("visibilitychange", () => {
    if (staleShown && document.visibilityState === "visible") staleRetry();
  });
}

let pageTouched = false;

[ "pointerdown", "keydown" ].forEach(t => document.addEventListener(t, () => {
  pageTouched = true;
}, {
  capture: true,
  passive: true
}));

async function cameBack() {
  markStale(false);
  let shell;
  batchGets(() => {
    shell = loadAll();
  });
  await shell;
  await refreshVisible();
}

const STALE_RETRY_MS = 8e3;

let staleTimer = null;

let staleAsking = false;

async function staleRetry() {
  clearTimeout(staleTimer);
  if (!staleShown || staleAsking || document.visibilityState === "hidden") return;
  staleAsking = true;
  const ctl = new AbortController;
  const limit = setTimeout(() => ctl.abort(), STALE_RETRY_MS);
  const there = await fetch("/api/batch?p=/api/settings", {
    signal: ctl.signal
  }).then(r => r.ok, () => false);
  clearTimeout(limit);
  staleAsking = false;
  if (!staleShown) return;
  if (there) cameBack(); else staleTimer = setTimeout(staleRetry, STALE_RETRY_MS);
}

let staleShown = false;

function markStale(on) {
  if (on === staleShown) return;
  staleShown = on;
  paintWaitLine();
  let el = document.getElementById("pt-stale");
  if (!el) {
    el = document.createElement("div");
    el.id = "pt-stale";
    el.textContent = "Not connected · last synced day";
    document.body.appendChild(el);
  }
  el.classList.toggle("stale-on", on);
  document.body.classList.toggle("pt-stale", on);
  document.documentElement.style.setProperty("--stale-h", on ? el.offsetHeight + "px" : "0px");
  clearTimeout(staleTimer);
  if (on) staleTimer = setTimeout(staleRetry, STALE_RETRY_MS);
}

initOffline();
