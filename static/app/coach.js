const COACH_TODO_MAX = 40;

const coachView = {
  available: false,
  busy: false
};

function coachApi() {
  if (state.settings && state.settings.own_copy) return null;
  const api = !CLARIFY_WINDOW && window.pywebview && window.pywebview.api;
  return api && api.coach_send ? api : null;
}

function coachBlockNow(nowMin) {
  if (todaySegments.date !== wallDay()) return null;
  return todaySegments.segments.find(s => !s.cancelled && s.start <= nowMin && nowMin < s.end) || null;
}

function coachContext() {
  const now = new Date;
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const today = wallDay();
  const lines = [ `It is ${weekdayOf(now).long} ${today}, ${clockHHMM(nowMin)}.` ];
  const blk = coachBlockNow(nowMin);
  lines.push(blk ? `Block running now: ${blk.label} (${clockHHMM(blk.start)}–${clockHHMM(blk.end)}).` : "No block is running now.");
  const places = ((engageView.plan || {}).frames || []).filter(f => f.end > nowMin);
  const span = f => `${f.label} (${clockHHMM(f.start)}–${clockHHMM(f.end)})`;
  const here = places.filter(f => f.start <= nowMin), later = places.filter(f => f.start > nowMin);
  if (here.length) lines.push(`Place now, where whatever is planned gets done: ${here.map(span).join("; ")}.`);
  if (later.length) lines.push(`Places later today: ${later.map(span).join("; ")}.`);
  const {rows: rows, placedIds: placedIds} = engageDayRows(now, today, now, true, isoMin);
  const left = rows.filter(r => !r.cancelled && (r.endMin != null ? r.endMin : r.minute) > nowMin);
  const kinds = {
    block: "block",
    event: "event",
    qr: "gate deadline",
    action: "placed to-do"
  };
  lines.push("", "The rest of today:");
  lines.push(...left.length ? left.map(r => `- ${clockHHMM(r.minute)}${r.endMin > r.minute ? "–" + clockHHMM(r.endMin) : ""} ${kinds[r.kind] || r.kind}: ${r.label}${r.kind === "qr" && r.outcome ? ` (${r.outcome})` : ""}`) : [ "- nothing else scheduled" ]);
  const {pool: pool, currentId: currentId} = engageTodoList(nowMin, placedIds);
  lines.push("", "To-do list, in its order (▶ the current task — the last dot; ● dotted; ○ not):");
  lines.push(...pool.slice(0, COACH_TODO_MAX).map(i => `${i.id === currentId ? "▶" : i.started_at ? "●" : "○"} ` + `${i.content} [id ${i.id}]${dueOf(i) ? ` (due ${dueOf(i)})` : ""}`));
  if (!pool.length) lines.push("- empty");
  if (pool.length > COACH_TODO_MAX) lines.push(`… and ${pool.length - COACH_TODO_MAX} more (GET /api/inbox/active)`);
  return lines.join("\n");
}

function coachDocs() {
  const s = state.settings || {};
  return [ [ "How he wants you to answer (his Coach preferences)", s.coach_rules ], [ horizonName("areas"), s[HZ_DOC_KEYS.areas] ], [ horizonName("goals"), s[HZ_DOC_KEYS.goals] ], [ horizonName("purpose"), s[HZ_DOC_KEYS.purpose] ] ].filter(([, v]) => v && String(v).trim()).map(([k, v]) => `## ${k}\n${String(v).trim()}`).join("\n\n");
}

function coachSplit(reply) {
  const done = [];
  const text = String(reply || "").replace(/^[ \t]*\**DONE\**:\**[ \t]*((?:#?\d+[ \t,]*)+)\**[ \t]*$\n?/gim, (line, ids) => {
    done.push(...ids.match(/\d+/g).map(Number));
    return "";
  });
  const m = text.match(/^\s*\**NEXT\**:?\**\s*(.+?)\**\s*(?:\n|$)/i);
  return m ? {
    next: m[1].trim(),
    rest: text.slice(m[0].length).trim(),
    isStep: true,
    done: done
  } : {
    next: "",
    rest: text.trim(),
    done: done
  };
}

async function coachLoad() {
  const api = coachApi();
  coachView.available = false;
  if (!api) return;
  const h = await api.coach_history();
  coachView.available = !!h.available;
  coachView.busy = !!h.busy;
  renderNowHelp();
  const said = [ ...h.messages || [] ].reverse().find(m => m.role === "user");
  if (h.busy && said && !nowHelp.busy) {
    Object.assign(nowHelp, {
      busy: true,
      asked: said.text
    });
    renderNowHelp();
  }
}

window.addEventListener("pywebviewready", coachLoad);

async function coachSend(text, context) {
  const api = coachApi();
  if (!api || !coachView.available || coachView.busy) return false;
  coachView.busy = true;
  await refreshCoachPrefs();
  const res = await api.coach_send("user", text, context, coachDocs()).catch(() => null);
  if (res && !res.error) return true;
  coachView.busy = false;
  return false;
}

function coachHear(evt) {
  if (evt.type === "tool") {
    nowHelp.working = true;
    renderNowHelp();
    return;
  }
  coachView.busy = false;
  const m = evt.type === "reply" ? evt.message : {
    error: true,
    text: evt.text
  };
  const used = nowHelp.working || (m.tools || []).length > 0;
  if (used) coachUsed(m);
  if (!nowHelp.asked) return;
  if (!m.error) nowHelpAnswer(coachSplit(m.text)); else if (used) nowHelpFail(m.text); else nowHelpAskServer(nowHelp.asked);
}

function coachUsed(m) {
  if (coachRefreshed(m)) setTimeout(() => refreshApp(true), 0);
  refreshVisible();
  refreshCoachPrefs();
  refreshCheckIns();
}

const coachRefreshed = m => (m.tools || []).some(t => /(^|_)app_refresh$/.test(t));

swipeRows("#engage-body .eg-pool-item[data-id], #cg-todos .eg-pool-item[data-id]", row => row.swipeVerbs ? row.swipeVerbs() : []);

const nowHelp = {
  turns: [],
  steps: [],
  checks: [],
  all: false,
  busy: false,
  working: false,
  asked: "",
  error: "",
  day: "",
  pop: false
};

const NH_STEPS_SHOWN = 4;

function nowHelpDay() {
  const {cur: cur, tasks: tasks} = nowGlance(nowMinute());
  const lines = [ coachContext() ];
  if (cur) {
    lines.push("", `On the page now: ${[ cur.within, cur.name ].filter(Boolean).join(" / ")}, until ${clockHHMM(cur.end)}.`, ...tasks.map(i => `- ${i.started_at ? "(started) " : ""}${i.content}`));
  }
  const due = [ ...engageView.planGates.gates.filter(pgNeedsYou).map(g => g.label), ...nowScanGates(nowMinute()).map(({g: g}) => g.label) ];
  if (due.length) lines.push("", `Gates due now: ${due.join("; ")}.`);
  const open = nowHelp.steps.filter(x => x.id);
  if (open.length) {
    lines.push("", "Steps you gave earlier that are still open, on the page now (number, then the step):", ...open.map(x => `${x.id}: ${x.text}`));
  }
  if (nowHelp.checks.length) {
    lines.push("", "Check-ins asked for and still open (number, when, the question):", ...nowHelp.checks.map(c => `${c.id}: ${c.at.replace("T", " ")}, ${c.text}${c.due ? " (due: asked, not answered yet)" : ""}`));
  }
  return lines.join("\n");
}

function wireNowHelp() {
  const el = document.getElementById("now-help");
  if (el && !el.firstChild) {
    el.innerHTML = `<div class="nh-out" hidden><div class="nh-said" role="status"><div class="nh-text"></div>\n        <div class="nh-more md"></div></div>\n        <button class="modal-close-btn" id="nh-close" title="Put it away">✕</button></div>\n      <div class="nh-checks"></div>\n      <div class="nh-steps"></div>\n      <textarea id="nh-input" rows="1" maxlength="4000" enterkeyhint="send" autocomplete="off"\n        aria-label="Say what is going on" placeholder="Stuck, or want something done? Say so"></textarea>`;
    const ta = el.querySelector("#nh-input");
    try {
      ta.value = localStorage.getItem("nowHelpDraft") || "";
    } catch (e) {}
    ta.addEventListener("input", nowHelpKeep);
    ta.addEventListener("keydown", e => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        nowHelpSend();
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        ta.blur();
      }
    });
    wireChangeActs(el);
    el.querySelector("#nh-close").addEventListener("click", () => {
      const last = nowHelp.turns[nowHelp.turns.length - 1];
      if (nowHelp.error) nowHelp.error = ""; else if (last) last.away = true;
      nowHelpKeepTurns();
      renderNowHelp();
    });
    el.querySelector(".nh-steps").addEventListener("click", e => {
      if (e.target.closest(".nh-rest")) {
        nowHelp.all = true;
        renderNowHelp();
        return;
      }
      const row = e.target.closest(".nh-step");
      if (!row || !e.target.closest("button")) return;
      nowStepClose(parseInt(row.dataset.id), e.target.closest(".eg-check") ? "finished" : "dropped");
    });
    el.querySelector(".nh-checks").addEventListener("click", e => {
      const row = e.target.closest("button") && e.target.closest(".nh-check");
      if (row) checkInClose(parseInt(row.dataset.id));
    });
    try {
      const kept = JSON.parse(localStorage.getItem("nowHelpTurns") || "null");
      if (kept && kept.day === wallDay()) Object.assign(nowHelp, kept);
      if (nowHelp.turns.some(t => t.change)) loadChanges();
    } catch (e) {}
  }
  if (nowHelp.day !== wallDay() && !nowHelp.busy) {
    nowHelp.day = wallDay();
    nowHelp.turns = [];
    nowHelp.error = "";
    nowHelpKeepTurns();
  }
  renderNowHelp();
}

function nowHelpKeepTurns() {
  try {
    localStorage.setItem("nowHelpTurns", JSON.stringify({
      day: nowHelp.day,
      turns: nowHelp.turns
    }));
  } catch (e) {}
}

function takeNowSteps(steps) {
  nowHelp.steps = [ ...steps, ...nowHelp.steps.filter(x => !x.id) ];
  renderNowHelp();
}

let nowStepWrites = 0, nowStepQueue = Promise.resolve();

function writeNowStep(path, method, body) {
  nowStepWrites++;
  const run = nowStepQueue.then(() => apiSendData(path, method, body));
  nowStepQueue = run.catch(() => null);
  return run;
}

async function refreshNowSteps() {
  const n = nowStepWrites;
  const steps = await apiGet("/api/now-steps", null);
  if (!Array.isArray(steps) || n !== nowStepWrites) return;
  takeNowSteps(steps);
  for (const x of nowHelp.steps.filter(y => !y.id && !y.saving)) await saveNowStep(x);
}

async function saveNowStep(step) {
  step.saving = true;
  const res = await writeNowStep("/api/now-steps", "POST", {
    text: step.text,
    more: step.more
  });
  step.saving = false;
  if (!res.ok) return;
  nowHelp.steps = nowHelp.steps.filter(x => x !== step);
  takeNowSteps(res.data);
}

async function nowStepClose(id, how) {
  const step = nowHelp.steps.find(x => x.id === id);
  if (!step) return;
  const set = async open => {
    const res = await writeNowStep(`/api/now-steps/${id}`, "PATCH", {
      open: open
    });
    if (res.ok) takeNowSteps(res.data);
    return res.ok;
  };
  if (!await set(false)) {
    toast("Could not cross that off");
    return;
  }
  pushUndo(`${how} "${step.text}"`, () => set(true));
}

async function refreshCheckIns() {
  const checks = await apiGet("/api/check-ins", null);
  if (!Array.isArray(checks)) return;
  nowHelp.checks = checks;
  renderNowHelp();
}

async function writeCheckIn(id, body) {
  const res = await apiSendData(`/api/check-ins/${id}`, "PATCH", body);
  await refreshCheckIns();
  return res.ok;
}

async function checkInClose(id) {
  const c = nowHelp.checks.find(x => x.id === id);
  if (!c) return;
  if (!await writeCheckIn(id, {
    open: false
  })) {
    toast("Could not put that away");
    return;
  }
  pushUndo(`${c.due ? "put away" : "cancelled"} the check-in "${c.text}"`, () => writeCheckIn(id, {
    open: true
  }));
}

function checkInChanged({was: was, now: now}) {
  refreshCheckIns();
  pushUndo(!was ? `set a check-in for ${now.at.slice(11)}` : now.open ? "changed a check-in" : `closed the check-in "${now.text}"`, () => writeCheckIn(now.id, was ? {
    at: was.at,
    text: was.text,
    open: was.open
  } : {
    open: false
  }));
}

async function answerCheckIn() {
  await navigateTo("");
  await refreshCheckIns();
  const ta = document.getElementById("nh-input");
  if (ta) ta.focus();
}

function checkInsHtml() {
  const today = wallDay();
  return nowHelp.checks.map(c => `<div class="nh-check${c.due ? " nh-due" : ""}" data-id="${c.id}">\n      <span class="nh-at">${c.at.slice(0, 10) === today ? "" : `${weekdayOf(new Date(`${c.at}:00`)).long.slice(0, 3)} `}${c.at.slice(11)}</span>\n      <div class="nh-step-text">${escHtml(c.text)}</div>\n      <button class="modal-close-btn" title="${c.due ? "Put it away" : "Cancel this check-in"}"\n        aria-label="${c.due ? "Put away" : "Cancel"}: ${escHtml(c.text)}">✕</button></div>`).join("");
}

function nowStepsHtml(first) {
  const steps = [ ...nowHelp.steps ].reverse();
  const shown = nowHelp.all ? steps : steps.slice(0, NH_STEPS_SHOWN);
  return shown.map((x, n) => `<div class="nh-step${first && !n ? " nh-first" : ""}" data-id="${x.id || ""}">\n      <button class="eg-check" title="Done" aria-label="Done: ${escHtml(x.text)}"${x.id ? "" : " disabled"}></button>\n      <div class="nh-step-text"><span>${escHtml(x.text)}</span>${x.more ? `<div class="nh-more md">${mdHtml(x.more)}</div>` : ""}</div>\n      <button class="modal-close-btn" title="Drop it" aria-label="Drop: ${escHtml(x.text)}"${x.id ? "" : " disabled"}>✕</button></div>`).join("") + (steps.length > shown.length ? `<button class="nh-rest">${steps.length - shown.length} more</button>` : "");
}

function nowHelpKeep() {
  try {
    localStorage.setItem("nowHelpDraft", document.getElementById("nh-input").value);
  } catch (e) {}
}

function renderNowHelp() {
  const el = document.getElementById("now-help");
  if (!el || !el.firstChild) return;
  renderCoachPop();
  const quiet = nowHelpQuiet();
  const turn = nowHelp.turns[nowHelp.turns.length - 1];
  const last = quiet || !turn || turn.isStep || turn.away ? null : turn;
  const said = quiet || (last ? last.step : "");
  const more = nowHelpMoreHtml(last);
  const text = el.querySelector(".nh-text"), under = el.querySelector(".nh-more");
  if (text.textContent !== said) text.textContent = said;
  text.classList.toggle("nh-quiet", !!quiet);
  text.classList.toggle("nh-plain", !!(last && last.change));
  if (nowHelp.under !== more) {
    nowHelp.under = more;
    under.innerHTML = more;
  }
  el.querySelector(".nh-out").hidden = !said && !more;
  el.querySelector("#nh-close").hidden = nowHelp.busy;
  const steps = nowStepsHtml(!said && !more);
  if (nowHelp.drawn !== steps) {
    nowHelp.drawn = steps;
    el.querySelector(".nh-steps").innerHTML = steps;
  }
  const checks = checkInsHtml();
  if (nowHelp.drawnChecks !== checks) {
    nowHelp.drawnChecks = checks;
    el.querySelector(".nh-checks").innerHTML = checks;
  }
  const ta = el.querySelector("#nh-input");
  ta.readOnly = nowHelp.busy;
  ta.placeholder = (state.settings || {}).own_copy ? "Stuck, or want something done or changed? Say so" : "Stuck, or want something done? Say so";
}

function nowHelpSend() {
  const text = document.getElementById("nh-input").value.trim();
  if (text) nowHelpAsk(text, false);
}

function nowHelpAsk(text, pop) {
  if (nowHelp.busy) return false;
  Object.assign(nowHelp, {
    busy: true,
    working: false,
    asked: text,
    error: "",
    pop: pop
  });
  renderNowHelp();
  (async () => {
    if (!await coachSend(text, nowHelpDay())) await nowHelpAskServer(text);
  })();
  return true;
}

function askCoach(text) {
  if (!document.getElementById("nh-input")) wireNowHelp();
  return nowHelpAsk(text, true);
}

function closeCoachPop() {
  nowHelp.pop = false;
  renderCoachPop();
}

function coachPopEl() {
  let el = document.getElementById("coach-pop");
  if (el) return el;
  el = document.createElement("div");
  el.id = "coach-pop";
  el.hidden = true;
  el.innerHTML = `<div class="nh-said" role="status"><div class="cp-asked"></div><div class="nh-text"></div>\n      <div class="nh-more md"></div>\n      <button class="cp-act" data-cp="retry">Try again</button>\n      <button class="cp-act" data-cp="now">Kept on Now until it is done</button></div>\n    <button class="modal-close-btn" data-cp="close" title="Close">✕</button>`;
  wireChangeActs(el);
  el.addEventListener("click", e => {
    const b = e.target.closest("[data-cp]");
    if (!b) return;
    if (b.dataset.cp === "close") closeCoachPop(); else if (b.dataset.cp === "now") navigateTo(""); else nowHelpAsk(nowHelp.failed, true);
  });
  return el;
}

function renderCoachPop() {
  const bar = document.getElementById("global-bar");
  const onNow = (routeView.moving ? routeView.target : currentRoute()) === "";
  if (nowHelp.pop && !nowHelp.busy && onNow) nowHelp.pop = false;
  const el = coachPopEl();
  if (el.parentNode !== bar) bar.appendChild(el);
  el.hidden = !nowHelp.pop || onNow;
  if (el.hidden) return;
  const turn = nowHelp.turns[nowHelp.turns.length - 1];
  const quiet = nowHelpQuiet(), t = quiet || !turn ? null : turn;
  el.querySelector(".cp-asked").textContent = nowHelp.busy ? nowHelp.asked : nowHelp.error ? nowHelp.failed : t ? t.text : "";
  const text = el.querySelector(".nh-text"), more = el.querySelector(".nh-more");
  text.textContent = quiet || (t ? t.step : "");
  text.classList.toggle("nh-quiet", !!quiet);
  const html = nowHelpMoreHtml(t);
  if (el.dataset.more !== html) {
    el.dataset.more = html;
    more.innerHTML = html;
  }
  el.querySelector('[data-cp="retry"]').hidden = !nowHelp.error;
  el.querySelector('[data-cp="now"]').hidden = !(t && t.isStep);
  el.querySelector('[data-cp="close"]').hidden = nowHelp.busy;
}

const nowHelpQuiet = () => nowHelp.busy ? nowHelp.working ? "Working in the app…" : "Thinking…" : nowHelp.error;

const nowHelpMoreHtml = t => !t ? "" : t.change ? changeActsHtml(t.change) : t.more ? mdHtml(t.more) : "";

async function nowHelpAskServer(text) {
  const lost = nowHelp.lost && nowHelp.lost.text === text ? nowHelp.lost : null;
  const ask = lost ? lost.ask : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const body = {
    text: text,
    ask: ask,
    day: nowHelpDay(),
    turns: nowHelp.turns.map(t => ({
      text: t.text,
      step: [ t.step, t.more ].filter(Boolean).join("\n")
    })).filter(t => t.step).slice(-6)
  };
  const send = () => apiSendData("/api/claude/next-step", "POST", body);
  let res = await send();
  if (res.status === 0) {
    await new Promise(r => setTimeout(r, 1500));
    res = await send();
  }
  nowHelp.lost = res.status === 0 ? {
    text: text,
    ask: ask
  } : null;
  const tools = res.ok && res.data.tools || [];
  if (tools.length) coachUsed({
    tools: tools
  });
  if (res.ok && res.data.change) {
    const got = await askChange(text);
    if (got.id) nowHelpAnswer({
      next: got.text,
      change: got.id
    }); else nowHelpFail(got.error);
    return;
  }
  if (res.ok && res.data.preferences) {
    const {was: was, now: now} = res.data.preferences;
    state.settings.coach_rules = now;
    paintCoachPrefs();
    pushUndo("changed your Coach preferences", () => restoreCoachPrefs(was, now));
  }
  if (res.ok && res.data.check_in) checkInChanged(res.data.check_in);
  if (res.ok && res.data.step) {
    nowHelpAnswer({
      next: res.data.step,
      isStep: res.data.is_step !== false,
      done: res.data.done
    });
    return;
  }
  nowHelpFail(res.status === 0 ? "No connection. What you typed is still here." : res.data.no_key ? "This needs a Claude API key (Settings, then Connections), or your computer on with Claude Code." : res.data.error || "No answer came. What you typed is still here.");
}

function nowHelpAnswer({next: next, rest: rest, change: change, isStep: isStep, done: done = []}) {
  const did = done.filter(id => nowHelp.steps.some(x => x.id === id));
  if (!next && !rest && !did.length) {
    nowHelpFail("No answer came. What you typed is still here.");
    return;
  }
  const asked = nowHelp.asked;
  nowHelp.turns.push({
    text: asked,
    step: next || "",
    more: rest || "",
    change: change,
    isStep: !!isStep
  });
  nowHelpKeepTurns();
  Object.assign(nowHelp, {
    busy: false,
    working: false,
    asked: "",
    error: "",
    all: false
  });
  const ta = document.getElementById("nh-input");
  if (!nowHelp.pop || ta.value.trim() === asked) ta.value = "";
  nowHelpKeep();
  did.forEach(id => nowStepClose(id, "finished"));
  if (isStep && next) {
    const step = {
      text: next,
      more: rest || ""
    };
    nowHelp.steps = [ ...nowHelp.steps, step ];
    saveNowStep(step);
  }
  renderNowHelp();
}

function nowHelpFail(why) {
  const ta = document.getElementById("nh-input");
  if (!ta.value.trim()) {
    ta.value = nowHelp.asked;
    nowHelpKeep();
  }
  nowHelp.failed = nowHelp.asked;
  Object.assign(nowHelp, {
    busy: false,
    working: false,
    asked: "",
    error: why
  });
  renderNowHelp();
}
