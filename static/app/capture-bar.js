const undoStack = makeUndoStack(() => paintUndo());

function pushUndo(label, inverse) {
  undoStack.push(label, inverse);
}

async function runUndo() {
  await undoStack.run();
}

function paintUndo() {
  const eg = document.getElementById("eg-undo");
  if (eg) eg.disabled = !undoStack.size;
}

async function captureToInbox(content) {
  const c = {
    key: captureKeyFor(content),
    text: content
  };
  const kept = captureKeep(c);
  const slow = setTimeout(() => {
    captureFlying.delete(c.key);
    paintWaitLine();
  }, 3e3);
  const sent = await captureSend(c);
  clearTimeout(slow);
  if (sent.refused || sent.away && !kept) {
    captureDrop(c.key);
    paintWaitLine();
    toast(sent.refused ? `Not captured: ${sent.refused}` : "Not captured: no connection");
    return null;
  }
  captureKeyDone(content);
  pushUndo(`captured "${content}"`, async () => {
    await captureTakeBack(c.key);
    paintWaitLine();
    await refreshInboxCount();
  });
  paintWaitLine();
  if (sent.away) {
    capturesLater();
    return {
      waiting: true
    };
  }
  await refreshInboxCount();
  return sent.item;
}

let captureTimer = null, captureGap = 0;

async function capturesGo() {
  clearTimeout(captureTimer);
  if (!capturesWaiting().length) {
    captureGap = 0;
    paintWaitLine();
    return;
  }
  const went = await sendCaptures();
  paintWaitLine();
  if (went) {
    captureGap = 0;
    await refreshInboxCount();
  }
  if (capturesWaiting().length) capturesLater();
}

function capturesLater() {
  clearTimeout(captureTimer);
  captureGap = Math.min(12e4, captureGap ? captureGap * 2 : 8e3);
  captureTimer = setTimeout(() => {
    if (document.visibilityState === "visible") capturesGo();
  }, captureGap);
}

function initCaptures() {
  capturesGo();
  window.addEventListener("online", capturesGo);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") capturesGo();
  });
  window.addEventListener("storage", e => {
    if (e.key === CAPTURE_QUEUE_KEY) paintWaitLine();
  });
}

function waitLineNow() {
  const pk = clarifyView.open && clarifyView.picking;
  if (pk && pk.hidden) {
    const f = CLARIFY_FLOWS.find(x => x.key === pk.flow);
    return {
      text: `Pick ${f.what} for`,
      name: clarifyView.action.trim() || "this",
      tap: clarifyPicked,
      end: endClarifyPick
    };
  }
  if (calMove.run) return {
    text: "Tap the new time for",
    name: calMove.name,
    end: endCalMove
  };
  if (refSelecting()) {
    const n = refView.picked.length;
    return {
      text: `${n} selected`,
      act: "Actions…",
      tap: () => refMenu(0, 0, (refEntry(refView.picked[0]) || {}).parent_id || null, document.querySelector("#ref-body .ref-row.ref-picked")),
      end: () => refSelect([]),
      endWord: "Done"
    };
  }
  const n = capturesWaiting().length;
  const off = staleShown && SHEET_AT_BOTTOM.matches ? "Not connected" : "";
  if (n) return {
    text: [ off, `${n} not sent yet` ].filter(Boolean).join(" · "),
    act: "Show",
    tap: showCapturesWaiting
  };
  return off ? {
    text: `${off} · showing the last copy`
  } : null;
}

function showCapturesWaiting() {
  openObjectMenu(8, window.innerHeight, null, null, [ {
    info: true,
    label: "Kept on this device. They send themselves when there is a connection."
  }, {
    label: "Try now",
    run: async () => {
      await capturesGo();
      if (capturesWaiting().length) toast("Still no connection");
    }
  }, ...capturesWaiting().map(c => ({
    label: `Delete “${c.text}”`,
    danger: true,
    run: () => {
      captureDrop(c.key);
      paintWaitLine();
      pushUndo(`deleted "${c.text}"`, async () => {
        captureKeep(c);
        await capturesGo();
      });
    }
  })) ]);
}

let waitLine = null;

function paintWaitLine() {
  let el = document.getElementById("wait-line");
  if (!el) {
    el = document.createElement("div");
    el.id = "wait-line";
    el.setAttribute("role", "status");
    document.body.appendChild(el);
    el.addEventListener("click", e => {
      const w = waitLine;
      if (!w) return;
      e.stopPropagation();
      if (e.target.closest(".wl-end")) w.end(); else if (w.tap) w.tap();
    });
  }
  waitLine = waitLineNow();
  const w = waitLine;
  const html = !w ? "" : `<${w.tap ? "button" : "span"} class="wl-say"><span class="wl-text">${escHtml(w.text)}${w.name ? ` <b>${escHtml(w.name)}</b>` : ""}</span>${w.act ? `<span class="wl-act">${escHtml(w.act)}</span>` : ""}</${w.tap ? "button" : "span"}>${w.end ? `<button class="wl-end">${escHtml(w.endWord || "Cancel")}</button>` : ""}`;
  if (el.dataset.html !== html) {
    el.dataset.html = html;
    el.innerHTML = html;
  }
  document.documentElement.classList.toggle("has-wait", !!w);
  document.documentElement.classList.toggle("cal-moving", !!calMove.run);
}

async function refreshInboxCount() {
  state.inbox = await apiGet("/api/inbox", state.inbox);
  const clarify = document.getElementById("eg-clarify");
  if (clarify) clarify.textContent = clarifyBarLabel();
  renderInbox();
}

const CAPTURE_DRAFT_KEY = "captureDraft";

function captureDraftSet(v) {
  try {
    if (v) localStorage.setItem(CAPTURE_DRAFT_KEY, v); else localStorage.removeItem(CAPTURE_DRAFT_KEY);
  } catch (e) {}
}

function captureDraftGet() {
  try {
    return localStorage.getItem(CAPTURE_DRAFT_KEY) || "";
  } catch (e) {
    return "";
  }
}

function renderBarCounts(bar) {
  const clarify = bar.querySelector("#eg-clarify");
  if (clarify) clarify.textContent = clarifyBarLabel();
}

let barCoach = false;

const COACH_ICON = `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"\n  stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 4H4v12h4v4l5-4h7z"/></svg>`;

function setBarCoach(on) {
  barCoach = on;
  const bar = document.getElementById("global-bar");
  const btn = bar.querySelector("#eg-coach");
  if (!btn) return;
  bar.classList.toggle("bar-coach", on);
  btn.setAttribute("aria-pressed", on);
  btn.title = on ? "Back to the inbox (Ctrl+J)" : "Ask the Coach (Ctrl+J)";
  bar.querySelector("#eg-capture").placeholder = on ? "Ask for one thing..." : "Capture anything...";
}

function toggleBarCoach() {
  setBarCoach(!barCoach);
  document.getElementById("eg-capture").focus();
}

document.addEventListener("keydown", e => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "j") return;
  const bar = document.getElementById("global-bar");
  if (!bar.getClientRects().length || !bar.querySelector("#eg-coach")) return;
  e.preventDefault();
  e.stopPropagation();
  if (!e.repeat) toggleBarCoach();
}, true);

function renderBar() {
  const bar = document.getElementById("global-bar");
  if (!bar) return;
  const live = bar.querySelector("#eg-capture");
  if (live && (document.activeElement === live || live.value)) {
    renderBarCounts(bar);
    return;
  }
  bar.innerHTML = `\n    <button id="eg-coach" aria-label="Ask the Coach">${COACH_ICON}</button>\n    <input type="text" id="eg-capture" placeholder="Capture anything..." autocomplete="off" enterkeyhint="send">\n    <button id="eg-clarify" title="Process the inbox">${clarifyBarLabel()}</button>\n  `;
  const input = bar.querySelector("#eg-capture");
  input.value = captureDraftGet();
  input.addEventListener("input", () => captureDraftSet(input.value));
  input.addEventListener("keydown", async e => {
    if (e.key === "Escape") {
      if (input.value) {
        e.stopPropagation();
        input.value = "";
        captureDraftSet("");
        return;
      }
      if (barCoach) {
        e.stopPropagation();
        setBarCoach(false);
        return;
      }
      input.blur();
      return;
    }
    if (e.key !== "Enter" || e.repeat) return;
    e.stopPropagation();
    const raw = input.value.trim();
    if (!raw) return;
    if (barCoach) {
      if (!askCoach(raw)) {
        toast("It is still answering the last one");
        return;
      }
      input.value = "";
      captureDraftSet("");
      setBarCoach(false);
      return;
    }
    input.value = "";
    const got = await captureToInbox(raw);
    if (got) {
      captureDraftSet(input.isConnected ? input.value : "");
      if (got.waiting) return;
      const mapEl = document.getElementById("map-overlay");
      if (mapEl && !mapEl.classList.contains("hidden")) await refreshMap();
    } else {
      input.value = [ raw, input.value ].filter(Boolean).join(" ");
      captureDraftSet(input.value);
    }
  });
  input.addEventListener("blur", () => {
    if (barCoach && !input.value.trim() && document.hasFocus()) setBarCoach(false);
  });
  const coach = bar.querySelector("#eg-coach");
  coach.addEventListener("mousedown", e => e.preventDefault());
  coach.addEventListener("click", toggleBarCoach);
  coach.addEventListener("contextmenu", e => {
    e.preventDefault();
    e.stopPropagation();
    openObjectMenu(e.clientX, e.clientY, null, null, [ {
      label: "Edit Coach preferences…",
      run: openCoachPrefs
    } ]);
  });
  bar.querySelector("#eg-clarify").addEventListener("click", openClarify);
  setBarCoach(barCoach);
  renderCoachPop();
}

async function refreshAfterUndo() {
  await refreshVisible();
  if (clarifyView.compose) await refreshCompose();
  state.inbox = await fetch("/api/inbox").then(r => r.json());
  renderInbox();
}

async function refreshVisible() {
  const win = clarifyWindowApi();
  if (win) win.clarify_changed();
  await refreshEngage();
  if (calWeek.on) await refreshCalWeek(); else if (!document.getElementById("cal-overlay").classList.contains("hidden")) {
    await fetchOverridesForDate(state.currentDate);
    renderTimeline();
  }
  if (!document.getElementById("map-overlay").classList.contains("hidden")) await refreshMap();
  if (!document.getElementById("tab-lists").classList.contains("hidden")) await refreshRef();
}

const refreshing = {
  on: false,
  warned: 0
};

async function refreshApp(byCoach) {
  if (refreshing.on) return;
  refreshing.on = true;
  try {
    toast("Refreshing…");
    const page = await fetch("/", {
      cache: "no-store"
    }).then(r => r.ok ? r.text() : null).catch(() => null);
    if (page == null) {
      toast("Not refreshed: the server did not answer");
      return;
    }
    await flushOpenNotes();
    const frame = document.getElementById("gates-frame");
    const gates = currentRoute() === "settings/qr" && frame && frame.contentWindow;
    const typed = unsavedTyping() || !!(gates && gates.unsavedTyping && gates.unsavedTyping());
    const newer = !page.includes(`data-version="${document.documentElement.dataset.version}"`);
    if (newer && (!typed || !byCoach && Date.now() - refreshing.warned < 1e4)) {
      try {
        localStorage.removeItem("lastExternalRefresh");
        sessionStorage.setItem("refreshed", "1");
      } catch (e) {}
      location.reload();
      return;
    }
    let shell;
    batchGets(() => {
      shell = loadAll();
    });
    await shell;
    await refreshVisible();
    if (!typed) {
      if (gates) gates.location.reload();
      if (currentRoute().startsWith("settings") && !entrySheet.open) await openBlockEditor(settingsView.section);
    }
    const read = await refreshCalendar();
    if (newer) {
      refreshing.warned = Date.now();
      toast("Refreshed. The app has a newer version, but loading it loses what you are typing. Refresh again to load it anyway.");
    } else if (read) toast("Refreshed"); else if (fetchFailed) toast("Refreshed, but Google Calendar could not be read");
  } finally {
    refreshing.on = false;
  }
}

function sayRefreshed() {
  try {
    if (!sessionStorage.getItem("refreshed")) return;
    sessionStorage.removeItem("refreshed");
    toast("Refreshed, and on the newest version");
  } catch (e) {}
}

document.addEventListener("keydown", e => {
  if (!isRefreshChord(e)) return;
  e.preventDefault();
  e.stopPropagation();
  if (!e.repeat) refreshApp();
}, true);

async function snapshotItem(id) {
  return fetch(`/api/inbox/${id}/snapshot`).then(r => r.ok ? r.json() : null).catch(() => null);
}

function patchInboxItem(id, body) {
  clarifyHears(id, body);
  return apiSend(`/api/inbox/${id}`, "PATCH", body);
}

function clarifyHears(id, body) {
  const item = clarifyView.open && clarifyView.queue[0];
  const base = clarifyView.base;
  if (!item || item.id !== id || !base || clarifyView.external) return;
  let heard = false;
  if ("content" in body && body.content) {
    if (clarifyView.action.trim() === base.content) clarifyView.action = body.content;
    base.content = item.content = body.content;
    heard = true;
  }
  if ("notes" in body) {
    if (clarifyView.notes === base.notes) clarifyView.notes = body.notes || "";
    base.notes = item.notes = body.notes || "";
    heard = true;
  }
  if ("deadline" in body) {
    if ((clarifyView.due || "") === base.due) clarifyView.due = body.deadline || "";
    base.due = item.deadline = body.deadline || "";
    heard = true;
  }
  if ("tags" in body) {
    if ([ ...clarifyView.tags ].join(" ") === base.tags) clarifyView.tags = new Set(parseTags(body.tags || ""));
    base.tags = item.tags = body.tags || "";
    heard = true;
  }
  if (heard) renderClarify();
}
