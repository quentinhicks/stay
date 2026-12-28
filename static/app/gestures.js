let lastLongPressAt = 0;

function justLongPressed() {
  return Date.now() - lastLongPressAt < 800;
}

let lastPointerDragAt = 0;

function justPointerDragged() {
  return Date.now() - lastPointerDragAt < 400;
}

function inlineEdit(span, {value: value, className: className, onCommit: onCommit, onCancel: onCancel, row: row, allowBlank: allowBlank}) {
  const input = document.createElement("input");
  input.type = "text";
  input.className = className || "s2-rename-input";
  input.value = value;
  if (row) row.draggable = false;
  span.replaceWith(input);
  input.focus();
  input.select();
  let settled = false;
  const finish = async save => {
    if (settled) return;
    settled = true;
    input.blur();
    if (row) row.draggable = true;
    const v = input.value.trim();
    if (save && v !== value && (v || allowBlank)) await onCommit(v); else await onCancel();
  };
  input.addEventListener("keydown", e => {
    if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      finish(true);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      finish(false);
    }
  });
  input.addEventListener("blur", () => finish(true));
  input.addEventListener("click", e => e.stopPropagation());
  return input;
}

const DBL_WAIT_MS = 220;

function onTapOrDouble(el, tap, dbl, within) {
  let t = null;
  el.addEventListener("click", e => {
    if (within && !e.target.closest(within)) return;
    if (justLongPressed() || justPointerDragged()) return;
    if (e.detail > 1) return;
    clearTimeout(t);
    t = setTimeout(() => tap(e), DBL_WAIT_MS);
  });
  el.addEventListener("dblclick", e => {
    if (within && !e.target.closest(within)) return;
    clearTimeout(t);
    dbl(e);
  });
}

const longPress = {
  timer: null,
  fired: false,
  down: false
};

function longPressCancel() {
  clearTimeout(longPress.timer);
  longPress.timer = null;
}

function longPressMenu(el, x, y) {
  const target = el.isConnected ? el : document.elementFromPoint(x, y);
  if (!target) return;
  const handled = !target.dispatchEvent(new MouseEvent("contextmenu", {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    view: window
  }));
  if (!handled) return;
  longPress.fired = true;
  lastLongPressAt = Date.now();
  const sel = window.getSelection && window.getSelection();
  if (sel && sel.removeAllRanges) sel.removeAllRanges();
}

document.addEventListener("pointerdown", e => {
  longPress.fired = false;
  if (e.pointerType === "mouse") return;
  longPressCancel();
  if (typingIn(e.target)) return;
  longPress.down = true;
  const x = e.clientX, y = e.clientY;
  longPress.timer = setTimeout(() => {
    longPress.timer = setTimeout(() => {
      longPress.timer = null;
      if (pointerDrag.live) return;
      longPressMenu(e.target, x, y);
    }, pointerDrag.claim ? 30 : 0);
  }, 550);
  const sx = x, sy = y;
  const moved = ev => {
    if (Math.abs(ev.clientX - sx) > 10 || Math.abs(ev.clientY - sy) > 10) longPressCancel();
  };
  const up = () => {
    longPress.down = false;
    longPressCancel();
    document.removeEventListener("pointermove", moved, true);
    document.removeEventListener("pointerup", up, true);
    document.removeEventListener("pointercancel", up, true);
  };
  document.addEventListener("pointermove", moved, true);
  document.addEventListener("pointerup", up, true);
  document.addEventListener("pointercancel", up, true);
}, true);

document.addEventListener("contextmenu", e => {
  if (e.isTrusted && (longPress.down || longPress.fired) && !typingIn(e.target)) {
    e.preventDefault();
    e.stopImmediatePropagation();
  }
}, true);

document.addEventListener("click", e => {
  if (!longPress.fired) return;
  longPress.fired = false;
  e.preventDefault();
  e.stopImmediatePropagation();
}, true);

const sheetCatch = {
  el: null,
  x: 0,
  y: 0
};

function catcherAt(x, y) {
  const open = [ ...document.querySelectorAll(".sheet-backdrop:not(.hidden)") ];
  if (!open.length) return null;
  const under = document.elementFromPoint(x, y);
  if (under && under.closest("#top-nav .tn-tools, #top-nav .tn-where, #eg-undo, #eg-panel-btn, #wait-line")) return null;
  open.forEach(b => {
    b.style.pointerEvents = "auto";
  });
  const hit = document.elementFromPoint(x, y);
  open.forEach(b => {
    b.style.pointerEvents = "";
  });
  return open.includes(hit) ? hit : null;
}

document.addEventListener("pointerdown", e => {
  sheetCatch.el = e.button === 0 ? catcherAt(e.clientX, e.clientY) : null;
  sheetCatch.x = e.clientX;
  sheetCatch.y = e.clientY;
}, true);

document.addEventListener("click", e => {
  const bd = sheetCatch.el;
  sheetCatch.el = null;
  if (!bd || bd.classList.contains("hidden") || !e.isTrusted) return;
  if (Math.abs(e.clientX - sheetCatch.x) > 6 || Math.abs(e.clientY - sheetCatch.y) > 6) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  bd.dispatchEvent(new MouseEvent("click", {
    bubbles: true,
    clientX: e.clientX,
    clientY: e.clientY
  }));
}, true);

const swipe = {
  at: null
};

function scrollsSideways(el) {
  for (;el && el !== document.documentElement; el = el.parentElement) {
    if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true;
  }
  return false;
}

document.addEventListener("touchstart", e => {
  const t = e.touches.length === 1 && e.touches[0];
  swipe.at = t && !typingIn(e.target) && !scrollsSideways(e.target) && !swipeRowAt(e.target) ? {
    x: t.clientX,
    y: t.clientY,
    t: Date.now()
  } : null;
}, {
  passive: true
});

document.addEventListener("touchend", e => {
  const from = swipe.at;
  swipe.at = null;
  const t = e.changedTouches[0];
  if (!from || !t || e.touches.length) return;
  if (pointerDrag.live || justPointerDragged() || longPress.fired) return;
  const dx = t.clientX - from.x, dy = Math.abs(t.clientY - from.y);
  if (Date.now() - from.t > 600 || Math.abs(dx) < 60 || dy > Math.abs(dx) / 2) return;
  document.body.dispatchEvent(new KeyboardEvent("keydown", {
    key: dx < 0 ? "ArrowRight" : "ArrowLeft",
    bubbles: true,
    cancelable: true
  }));
}, {
  passive: true
});

document.addEventListener("touchcancel", () => {
  swipe.at = null;
}, {
  passive: true
});

const pointerDrag = {
  live: null,
  el: null,
  pid: null,
  prevTouch: null,
  moved: false,
  from: null,
  claim: false,
  menuAt: null,
  carried: null,
  carryX: 0,
  carryY: 0,
  finger: false,
  slop: 0,
  last: null,
  startY: 0,
  scrolled: 0,
  edge: null
};

const DRAG_SLOP = 4;

const HOLD_SLOP = 10;

const CARRY_GAP = 3, CARRY_LIFT = 28;

function dragCopyOf(el) {
  const copy = el.cloneNode(true);
  const from = [ el, ...el.querySelectorAll("*") ], to = [ copy, ...copy.querySelectorAll("*") ];
  from.forEach((a, i) => {
    const cs = getComputedStyle(a), b = to[i];
    const css = [ ...cs ].map(p => `${p}:${cs.getPropertyValue(p)}`).join(";");
    [ ...b.attributes ].forEach(t => b.removeAttribute(t.name));
    b.style.cssText = `${css};pointer-events:none;transition:none;animation:none`;
    if (a.value != null) b.value = a.value;
  });
  copy.style.opacity = "1";
  return copy;
}

function dragCarryStart(d, e) {
  const els = d.live.carry, at = d.from || {
    x: e.clientX,
    y: e.clientY
  };
  const box = document.createElement("div");
  box.className = "drag-carry";
  box.setAttribute("aria-hidden", "true");
  let y = 0;
  els.forEach(el => {
    const r = el.getBoundingClientRect(), copy = dragCopyOf(el);
    Object.assign(copy.style, {
      position: "absolute",
      left: "0",
      top: `${y}px`,
      right: "auto",
      bottom: "auto",
      width: `${r.width}px`,
      height: `${r.height}px`,
      margin: "0"
    });
    if (el === d.el) {
      d.carryX = at.x - r.left;
      d.carryY = at.y - r.top + y;
    }
    box.style.width = `${r.width}px`;
    box.style.height = `${y + r.height}px`;
    y += r.height + CARRY_GAP;
    box.appendChild(copy);
  });
  if (d.finger) d.carryY += CARRY_LIFT;
  document.body.appendChild(box);
  d.carried = box;
}

function pointerDragMove(e) {
  const d = pointerDrag;
  if (d.live.carry && !d.carried) dragCarryStart(d, e);
  const landed = d.live.move(e.clientY + d.scrolled, e) === true;
  if (!d.carried) return;
  d.carried.style.transform = `translate(${e.clientX - d.carryX}px, ${e.clientY - d.carryY}px)`;
  d.carried.style.display = landed ? "none" : "";
}

function pointerDragRelease() {
  const d = pointerDrag;
  if (d.carried) d.carried.remove();
  d.carried = null;
  clearInterval(d.edge);
  d.edge = null;
  d.last = null;
  d.scrolled = 0;
  if (d.el) {
    d.el.classList.remove("held");
    if (d.prevTouch !== null) d.el.style.touchAction = d.prevTouch;
    if (d.pid != null && d.el.hasPointerCapture && d.el.hasPointerCapture(d.pid)) {
      d.el.releasePointerCapture(d.pid);
    }
  }
  d.el = null;
  d.pid = null;
  d.prevTouch = null;
}

const DRAG_EDGE_PX = 44;

function pointerDragEdge() {
  const d = pointerDrag, e = d.last, sc = document.querySelector("#cal-week .wk-scroll");
  if (!d.live || !d.moved || !e || !sc || d.el.matches(".cg-resize")) return;
  const r = sc.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return;
  const by = e.clientY > r.bottom - DRAG_EDGE_PX && e.clientY > d.startY + 4 ? 6 : e.clientY < r.top + DRAG_EDGE_PX && e.clientY < d.startY - 4 ? -6 : 0;
  const was = sc.scrollTop;
  if (by) sc.scrollTop += by;
  if (sc.scrollTop === was) return;
  d.scrolled += sc.scrollTop - was;
  pointerDragMove(e);
}

let pointerDragWired = false;

function wirePointerDragDocument() {
  if (pointerDragWired) return;
  pointerDragWired = true;
  document.addEventListener("touchmove", e => {
    if (pointerDrag.live) e.preventDefault();
  }, {
    passive: false
  });
  document.addEventListener("pointermove", e => {
    if (!pointerDrag.live) return;
    e.preventDefault();
    const from = pointerDrag.from;
    if (!pointerDrag.moved && from && Math.hypot(e.clientX - from.x, e.clientY - from.y) < pointerDrag.slop) return;
    pointerDrag.moved = true;
    pointerDrag.last = e;
    if (!pointerDrag.edge) pointerDrag.edge = setInterval(pointerDragEdge, 16);
    pointerDragMove(e);
  }, {
    passive: false
  });
  [ "pointerup", "pointercancel" ].forEach(ev => document.addEventListener(ev, e => {
    const done = pointerDrag.live;
    if (!done) return;
    pointerDrag.live = null;
    if (pointerDrag.moved) lastPointerDragAt = Date.now();
    const at = !pointerDrag.moved && ev === "pointerup" && pointerDrag.menuAt;
    const y = e.clientY + pointerDrag.scrolled;
    pointerDrag.moved = false;
    pointerDrag.menuAt = null;
    pointerDragRelease();
    done.end(y, e);
    if (at) longPressMenu(at.target, at.x, at.y);
  }));
}

function onPointerDrag(el, spec) {
  wirePointerDragDocument();
  let t = null;
  const arm = e => {
    const live = spec.start(e);
    if (!live) return;
    pointerDragRelease();
    pointerDrag.live = live;
    pointerDrag.moved = false;
    const finger = e.pointerType !== "mouse";
    pointerDrag.from = finger && !spec.holdMenu ? null : {
      x: e.clientX,
      y: e.clientY
    };
    pointerDrag.slop = finger ? HOLD_SLOP : DRAG_SLOP;
    pointerDrag.finger = finger;
    pointerDrag.startY = e.clientY;
    if (finger) el.classList.add("held");
    pointerDrag.menuAt = finger && spec.holdMenu ? {
      target: e.target,
      x: e.clientX,
      y: e.clientY
    } : null;
    pointerDrag.el = el;
    pointerDrag.pid = e.pointerId;
    pointerDrag.prevTouch = el.style.touchAction;
    el.style.touchAction = "none";
    try {
      el.setPointerCapture(e.pointerId);
    } catch (err) {}
  };
  el.addEventListener("pointerdown", e => {
    if (e.pointerType === "mouse") {
      arm(e);
      if (pointerDrag.live && pointerDrag.el === el && !spec.keepClick) e.preventDefault();
      return;
    }
    const sy = e.clientY, sx = e.clientX;
    let down = true;
    if (spec.holdMenu) pointerDrag.claim = true;
    const cancelOnMove = ev => {
      if (t && (Math.abs(ev.clientY - sy) > 10 || Math.abs(ev.clientX - sx) > 10)) {
        clearTimeout(t);
        t = null;
      }
    };
    const stop = () => {
      down = false;
      pointerDrag.claim = false;
      clearTimeout(t);
      t = null;
      document.removeEventListener("pointermove", cancelOnMove);
      document.removeEventListener("pointerup", stop);
      document.removeEventListener("pointercancel", stop);
    };
    t = setTimeout(() => {
      t = null;
      if (down) arm(e);
    }, 550);
    document.addEventListener("pointermove", cancelOnMove);
    document.addEventListener("pointerup", stop);
    document.addEventListener("pointercancel", stop);
  });
  el.addEventListener("click", e => {
    if (el.dataset.lpDragged === "1") {
      delete el.dataset.lpDragged;
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);
}
