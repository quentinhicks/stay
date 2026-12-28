const PG_FINAL = [ "met", "missed", "dropped", "off" ];

const PG_AWAY = "Nothing can judge photos right now: no working Claude API key, and Claude Code is not " + "reachable on your PC. Send them anyway: a photo nobody judges costs nothing.";

const PG_JUDGING_MS = 5e3;

function pgUnjudgeable(g) {
  return !engageView.planGates.judge.online && !PG_FINAL.includes(g.state);
}

function pgNeedsYou(g) {
  return g.can_prove || g.state === "judging" && engageView.planGates.judge.online;
}

function pgCalState(g) {
  return g.state === "met" ? "met" : [ "failed", "missed", "review" ].includes(g.state) ? "missed" : g.state === "off" || g.state === "dropped" ? "off" : "open";
}

function pgOutcome(g) {
  return g.state === "met" ? " eg-qr-success" : [ "failed", "missed", "review" ].includes(g.state) ? " eg-qr-failed" : "";
}

function pgMark(g) {
  if (g.state === "met") return '<span class="eg-qr-tick">✓</span>';
  return pgUnjudgeable(g) ? `<span class="eg-pg-warn" title="${escHtml(PG_AWAY)}">!</span>` : "";
}

function pgReason(g) {
  return {
    absent: "no photos were sent in its window",
    rejected: "the photos did not show it done",
    unjudged: "nobody could judge the photos"
  }[g.reason] || g.reason || "";
}

const PG_STRICT = " Strict: only the task DONE passes, and a second judge decides a dispute.";

function pgWords(g) {
  const at = iso => (iso || "").slice(11, 16);
  const strict = g.strict ? PG_STRICT : "";
  switch (g.state) {
   case "upcoming":
    return `Photo gate — send photos that show it done between ${at(g.opens)} and ${at(g.closes)}.${strict}`;

   case "open":
    return `Send photos that show it done, by ${at(g.closes)}.${strict}`;

   case "judging":
    return engageView.planGates.judge.online ? "Claude is judging the photos…" : "Waiting to be judged. If nobody can, it costs nothing.";

   case "met":
    return g.reason ? `Met — ${g.reason}` : "Met.";

   case "off":
    return "Not a commitment: it was not seen before its window opened, so it costs nothing.";

   case "missed":
   case "dropped":
   case "review":
    return `${g.state === "dropped" ? "Not counted" : "Missed"} — ${pgReason(g)}.${g.charge ? ` ${chargeWords(g.charge)}.` : ""}`;
  }
  return g.can_appeal ? `Missed — ${pgReason(g)}. ${chargeWords(g.charge)}. Dispute it on the Gates page if that is wrong.` : g.can_prove ? `Not met — ${pgReason(g)}. Send more photos by ${at(g.closes)}.${strict}` : `Not met — ${pgReason(g)}.`;
}

function pgCardHtml(g) {
  const d = engageView.pgDraft[g.id] || {
    photos: [],
    note: ""
  };
  const wait = engageView.pgOutbox.find(p => p.gate === g.id);
  return `<div class="eg-pg-card${pgOutcome(g)}" data-pg="${g.id}">\n    <div class="eg-pg-head"><span class="eg-swatch eg-swatch-gate"></span>\n      <span class="eg-pg-title">${escHtml(g.title)}</span>${pgMark(g)}</div>\n    <div class="eg-pg-words">${escHtml(pgWords(g))}</div>\n    ${wait ? `<div class="eg-pg-words">Your photos from ${escHtml(wait.tried_at.slice(11, 16))} are kept on this device and are sent when there is a connection. They count from when you sent them.</div>` : ""}\n    ${g.can_prove ? photoNoteHtml(d, "Paste photos here — and a note for the judge", '<button class="eg-pg-send">Send</button>') : ""}\n  </div>`;
}

function wirePgCard(card) {
  const id = Number(card.dataset.pg);
  const note = card.querySelector(".eg-pg-note");
  if (!note) return;
  const draft = engageView.pgDraft[id] = engageView.pgDraft[id] || {
    photos: [],
    note: ""
  };
  wirePhotoNote(card, draft);
  card.querySelector(".eg-pg-send").addEventListener("click", async e => {
    const btn = e.currentTarget;
    btn.disabled = true;
    const proof = {
      gate: id,
      photos: draft.photos,
      comment: draft.note.trim(),
      tried_at: localStamp()
    };
    const res = await sendProof(proof);
    btn.disabled = false;
    if (!res.status && proof.photos.length && await outboxPut(proof)) {
      delete engageView.pgDraft[id];
      note.blur();
      renderEngage();
      toast("No connection. Your photos are kept and will be sent.");
      return;
    }
    if (!res.ok) {
      toast(res.data.error || "Not sent");
      return;
    }
    delete engageView.pgDraft[id];
    note.blur();
    await refreshPlanGates();
  });
}

const localStamp = (d = new Date) => new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 19);

function outbox(mode, run) {
  return new Promise(res => {
    if (!window.indexedDB) {
      res(null);
      return;
    }
    const open = indexedDB.open("qpa-outbox", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("proof", {
      keyPath: "gate"
    });
    open.onerror = () => res(null);
    open.onsuccess = () => {
      const tx = open.result.transaction("proof", mode);
      const req = run(tx.objectStore("proof"));
      tx.oncomplete = () => {
        open.result.close();
        res(req.result === undefined ? true : req.result);
      };
      tx.onerror = tx.onabort = () => {
        open.result.close();
        res(null);
      };
    };
  });
}

const outboxRead = async () => {
  engageView.pgOutbox = await outbox("readonly", s => s.getAll()) || [];
};

async function outboxPut(proof) {
  const kept = await outbox("readwrite", s => s.put(proof));
  await outboxRead();
  return kept;
}

const sendProof = p => apiSendData(`/api/plan-gates/${p.gate}/proof`, "POST", {
  photos: p.photos,
  comment: p.comment,
  tried_at: p.tried_at
});

let outboxBusy = false;

async function outboxSend() {
  if (outboxBusy) return;
  outboxBusy = true;
  try {
    await outboxRead();
    for (const p of [ ...engageView.pgOutbox ]) {
      const res = await sendProof(p);
      if (!res.status || res.status >= 500) continue;
      await outbox("readwrite", s => s.delete(p.gate));
      toast(res.ok ? "The photos you took earlier are sent" : `Your earlier photos were not taken: ${res.data.error || res.status}`);
      await outboxRead();
      refreshPlanGates();
    }
  } finally {
    outboxBusy = false;
  }
}

function heldHtml(c) {
  const d = engageView.disputes[c.id];
  return `<div class="nw-held" data-charge="${c.id}">\n    <div class="nw-held-line"><span class="eg-swatch eg-swatch-gate"></span>\n      <span class="nw-gate-name">${escHtml(c.label)}</span>\n      <span class="nw-held-words">missed · ${escHtml(chargeWords(c))}</span>\n      ${c.can_dispute ? `<button class="nw-link nw-dispute">${d ? "Close" : "Dispute"}</button>` : ""}</div>\n    ${d && c.can_dispute ? `<div class="nw-held-why">${escHtml(c.why)}</div>${disputeHtml(c, d)}` : ""}</div>`;
}

function wireHeld(el) {
  const c = engageView.planGates.held.find(x => x.id === Number(el.dataset.charge));
  const btn = el.querySelector(".nw-dispute");
  if (!btn) return;
  btn.addEventListener("click", () => {
    if (engageView.disputes[c.id]) delete engageView.disputes[c.id]; else engageView.disputes[c.id] = {
      photos: [],
      note: ""
    };
    renderEngage();
    const note = document.querySelector(`[data-charge="${c.id}"] .eg-pg-note`);
    if (note) note.focus();
  });
  const box = el.querySelector(".dispute");
  if (box) wireDispute(box, c, engageView.disputes[c.id], async () => {
    delete engageView.disputes[c.id];
    await refreshPlanGates();
  });
}

let pgJudgingTimer = null;

async function refreshPlanGates() {
  engageView.planGates = await apiGet(`/api/plan-gates?date=${wallDay()}`, engageView.planGates);
  renderEngage();
  clearTimeout(pgJudgingTimer);
  if (!document.hidden && engageView.planGates.judge.online && engageView.planGates.gates.some(g => g.state === "judging")) {
    pgJudgingTimer = setTimeout(refreshPlanGates, PG_JUDGING_MS);
  }
}

function pgTick() {
  if (engageView.pgOutbox.length) outboxSend();
  if ((state.accountabilityNodes || []).some(n => n.active) || (engageView.planGates.held || []).length || engageView.planGates.gates.some(g => !PG_FINAL.includes(g.state))) refreshPlanGates();
}

function photoGatesHeard() {
  refreshPlanGates();
}
