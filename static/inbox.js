"use strict";

const field = document.getElementById("ib-field");

const note = document.getElementById("ib-note");

const DRAFT_KEY = "inboxPageDraft";

const RECEIPT_MS = 6e3;

const UNDO = '<button type="button" id="ib-undo">Undo</button>';

let noteTimer = null;

applyTheme(storedTheme());

try {
  field.value = localStorage.getItem(DRAFT_KEY) || "";
} catch (e) {}

function saveDraft() {
  try {
    localStorage.setItem(DRAFT_KEY, field.value);
  } catch (e) {}
}

function say(html, bad) {
  clearTimeout(noteTimer);
  note.className = bad ? "ib-bad" : "";
  note.innerHTML = html;
  if (!bad) noteTimer = setTimeout(() => {
    note.innerHTML = "";
  }, RECEIPT_MS);
}

async function capture() {
  const content = field.value.trim();
  if (!content) return;
  const c = {
    key: captureKeyFor(content),
    text: content
  };
  const kept = captureKeep(c);
  const sent = await captureSend(c);
  if (sent.refused || sent.away && !kept) {
    captureDrop(c.key);
    say(`Not saved — ${sent.refused || "no connection"}. Your text is still here.`, true);
    return;
  }
  captureKeyDone(content);
  if (field.value.trim() === content) field.value = "";
  saveDraft();
  say(sent.away ? `Kept “${escHtml(content)}”. It is sent when there is a connection. ${UNDO}` : `Added “${escHtml(content)}” ${UNDO}`);
  const undo = document.getElementById("ib-undo");
  if (undo) undo.addEventListener("click", async () => {
    const ok = await captureTakeBack(c.key).then(r => !r || r.ok, () => false);
    say(ok ? `Removed “${escHtml(content)}”` : "Could not undo — it is still in the inbox.", !ok);
    field.focus();
  });
}

sendCaptures();

window.addEventListener("online", sendCaptures);

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") sendCaptures();
});

field.addEventListener("input", saveDraft);

field.addEventListener("keydown", e => {
  if (e.key === "Enter" && !e.isComposing && !e.repeat) {
    e.preventDefault();
    capture();
  }
});

field.focus();
