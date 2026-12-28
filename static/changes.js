const TAB_NAMES = {};

function applyLook(settings) {
  let look = {};
  try {
    look = JSON.parse(settings.look || "{}") || {};
  } catch (e) {
    look = {};
  }
  if (!settings.own_copy) return;
  const accent = /^#[0-9a-f]{6}$/.test(look.accent || "") ? look.accent : "";
  const root = document.documentElement.style;
  if (accent) {
    root.setProperty("--accent", accent);
    const [r, g, b] = [ 1, 3, 5 ].map(i => parseInt(accent.slice(i, i + 2), 16));
    root.setProperty("--on-accent", r * .299 + g * .587 + b * .114 > 140 ? "#0d0d0d" : "#ffffff");
  } else {
    root.removeProperty("--accent");
    root.removeProperty("--on-accent");
  }
  document.querySelectorAll("#top-nav .tn-tab").forEach(tab => {
    const nav = tab.dataset.nav;
    const page = nav || "now";
    if (!(nav in TAB_NAMES)) TAB_NAMES[nav] = tab.textContent;
    const name = look[`page_name:${page}`] || TAB_NAMES[nav];
    if (tab.textContent !== name) {
      tab.textContent = name;
      const twin = document.querySelector(`#tab-dock [data-nav="${nav}"] ion-label`);
      if (twin) twin.textContent = name;
    }
    if ([ "calendar", "map", "lists" ].includes(page)) {
      tab.classList.toggle("hidden", look[`page_shown:${page}`] === "no");
    }
  });
  paintTopNav();
}

const changesView = {
  data: null
};

const CHANGE_WORDS = {
  draft: "Not sent yet",
  sent: "Sent. Waiting for the person who runs your app to read it.",
  waiting: "Accepted. It is built once their computer is on.",
  building: "Being built now",
  ready: "Built. Waiting for the person who runs your app to agree.",
  approved: "Agreed. Being tested before it is sent to you.",
  released: "Done. It reaches your app within about an hour.",
  declined: "Not this one",
  failed: "It could not be finished. The person who runs your app has been told."
};

function takeChanges(data) {
  changesView.data = data;
  state.settings = {
    ...state.settings,
    look: JSON.stringify(data.look || {}),
    theme: data.theme
  };
  if (data.theme) {
    localStorage.setItem("theme", data.theme);
    applyTheme(data.theme);
  }
  applyLook(state.settings);
  renderChanges();
  renderNowHelp();
}

async function loadChanges() {
  renderChanges();
  const got = await apiGet("/api/changes", null);
  if (got) takeChanges(got);
}

async function sendChange(path, body) {
  const res = await apiSendData(path, "POST", body);
  if (res.ok) takeChanges(res.data); else toast(res.data.error || "That did not work. Try again.");
  return res.ok;
}

function changeCardHtml(r) {
  if (!r) return "";
  const acts = r.status === "draft" ? `<div class="co-acts"><button class="chip" data-ch-move="sent" data-id="${r.id}">Send</button>\n       <button class="chip" data-ch-move="dropped" data-id="${r.id}">Don’t send</button></div>` : r.status === "sent" || r.status === "waiting" ? `<div class="co-acts"><button class="chip" data-ch-move="dropped" data-id="${r.id}">Take it back</button></div>` : "";
  const more = r.status === "declined" && r.note ? `: ${r.note}` : "";
  return `<div class="ch-card">\n    <div class="ch-title">${escHtml(r.title)}</div>\n    <div class="ch-detail">${escHtml(r.detail)}</div>\n    <div class="co-meta">${escHtml((CHANGE_WORDS[r.status] || r.status) + more)}</div>${acts}</div>`;
}

async function askChange(text) {
  const res = await apiSendData("/api/changes/chat", "POST", {
    text: text
  });
  if (!res.ok) return {
    error: res.status === 0 ? "No connection. What you typed is still here." : res.data.error
  };
  takeChanges(res.data);
  const m = res.data.messages[res.data.messages.length - 1];
  return {
    id: m.id,
    text: m.text
  };
}

function changeActsHtml(id) {
  const d = changesView.data || {
    messages: [],
    requests: []
  };
  const m = d.messages.find(x => x.id === id);
  if (!m) return "";
  return changeCardHtml(d.requests.find(r => r.id === m.request_id)) + (m.undo ? `<div class="co-acts"><button class="chip" data-ch-undo="${m.id}">Undo</button></div>` : "");
}

function wireChangeActs(el) {
  el.addEventListener("click", async e => {
    const b = e.target.closest("[data-ch-move], [data-ch-undo]");
    if (!b || b.disabled) return;
    b.disabled = true;
    if (b.dataset.chUndo) await sendChange(`/api/changes/undo/${b.dataset.chUndo}`, {}); else await sendChange(`/api/changes/${b.dataset.id}`, {
      status: b.dataset.chMove
    });
    b.disabled = false;
  });
}

function changesSummary() {
  const n = (changesView.data && changesView.data.requests || []).filter(r => [ "sent", "waiting", "building", "ready", "approved" ].includes(r.status)).length;
  return n ? `${n} on the way` : "";
}

function renderChanges() {
  const el = document.getElementById("be-changes");
  if (!el) return;
  if (!el.dataset.wired) {
    el.dataset.wired = "1";
    wireChangeActs(el);
  }
  const d = changesView.data;
  const turns = [];
  (d && d.messages || []).forEach(m => {
    if (m.role === "user" || !turns.length) turns.push([]);
    turns[turns.length - 1].push(m);
  });
  el.innerHTML = turns.reverse().flat().map(m => m.role === "user" ? `<div class="co-msg co-you">${escHtml(m.text)}</div>` : `<div class="co-msg">${escHtml(m.text)}${changeActsHtml(m.id)}</div>`).join("") || emptyHtml(d ? "Nothing yet. Type what you would like to be different in the field at the bottom of Now." : "Loading…");
}

let backupTroubleSaid = false;

function sayBackupTrouble(settings) {
  const wrong = settings.backup_trouble || [];
  if (backupTroubleSaid || !wrong.length) return;
  backupTroubleSaid = true;
  toast(wrong.join(" "));
}

const requestsView = {
  data: null
};

const REQUEST_WORDS = {
  sent: "New. Claude Code builds it only if you say so.",
  waiting: "Waiting for Claude Code. It starts when your desktop app is open.",
  building: "Claude Code is building it now.",
  ready: "Built. Waiting for your OK.",
  approved: "You said OK. Your computer is testing it, then it goes into both apps.",
  released: "Added. Both apps get it once the tests on GitHub pass.",
  declined: "You said no.",
  failed: "Stopped."
};

function requestsSummary() {
  const n = (requestsView.data && requestsView.data.requests || []).filter(r => [ "sent", "ready" ].includes(r.status)).length;
  return n ? `${n} waiting for you` : "";
}

async function loadRequests() {
  renderRequests();
  const got = await apiGet("/api/copies/requests", null);
  if (got) requestsView.data = got;
  renderRequests();
}

function requestRowHtml(r) {
  const act = (to, label) => `<button class="be-btn-secondary" data-rq="${to}">${label}</button>`;
  const acts = r.status === "ready" ? act("approved", "OK, for both apps") + act("waiting", "Build it again") + act("declined", "No") : r.status === "failed" ? act("waiting", "Try again") + act("declined", "No") : r.status === "sent" ? act("waiting", "Build it") + act("declined", "No") : r.status === "waiting" ? act("declined", "No") : "";
  const code = /^https:\/\/github\.com\//.test(r.link || "") ? `<a href="${escHtml(r.link)}" target="_blank" rel="noopener">Read the code</a>` : "";
  return `<div class="be-set-row be-ai-row rq-row" data-copy="${escHtml(r.copy)}" data-id="${Number(r.id)}" data-commit="${escHtml(r.commit_id)}">\n    <div class="be-ai-main">\n      <div class="be-set-name">${escHtml(r.title)}</div>\n      <div class="rq-text">${escHtml(r.detail)}</div>\n      ${r.summary ? `<div class="rq-text rq-made"><b>What Claude built</b>\n${escHtml(r.summary)}</div>` : ""}\n      <div class="rq-state">${escHtml(r.copy)} · ${escHtml(REQUEST_WORDS[r.status] || r.status)}${r.note ? ` ${escHtml(r.note)}` : ""} ${code}</div>\n      ${acts ? `${[ "ready", "sent" ].includes(r.status) ? `<input type="text" class="be-config-input rq-note" maxlength="500"\n        placeholder="A note for Claude, or why not">` : ""}<div class="rq-acts">${acts}</div>` : ""}\n    </div></div>`;
}

function renderRequests() {
  const el = document.getElementById("be-requests");
  if (!el) return;
  const d = requestsView.data;
  if (!d) {
    el.innerHTML = emptyHtml("Loading…");
    return;
  }
  const order = [ "ready", "sent", "failed", "approved", "building", "waiting", "released", "declined" ];
  const rows = [ ...d.requests ].sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || b.id - a.id);
  el.innerHTML = ((state.settings || {}).backup_trouble || []).map(t => `<div class="empty rq-backup">${escHtml(t)}</div>`).join("") + d.away.map(a => `<div class="empty">${escHtml(a.copy)}: ${escHtml(a.error)}</div>`).join("") + (rows.map(requestRowHtml).join("") || (d.away.length ? "" : emptyHtml("Nothing has been asked for yet.")));
  el.querySelectorAll("[data-rq]").forEach(b => b.addEventListener("click", async () => {
    const row = b.closest(".rq-row");
    const note = row.querySelector(".rq-note");
    row.querySelectorAll("button").forEach(x => {
      x.disabled = true;
    });
    const res = await apiSendData(`/api/copies/requests/${encodeURIComponent(row.dataset.copy)}/${row.dataset.id}/decide`, "POST", {
      status: b.dataset.rq,
      values: {
        commit_id: row.dataset.commit,
        note: note ? note.value.trim() : ""
      }
    });
    if (res.ok) requestsView.data = res.data; else toast(res.data.error || "Not saved");
    renderRequests();
  }));
}
