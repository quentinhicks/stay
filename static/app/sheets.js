const objectVerbProviders = new Map;

function registerObjectVerbs(name, fn) {
  objectVerbProviders.set(name, fn);
}

const SHEETS = {};

const ESC_RUNGS = [];

function escRung(rank, peel) {
  ESC_RUNGS.push({
    rank: rank,
    peel: peel
  });
  ESC_RUNGS.sort((a, b) => a.rank - b.rank);
}

function defineSheet(id, spec) {
  SHEETS[id] = spec;
  document.getElementById(id + "-backdrop").addEventListener("click", () => spec.close());
  escRung(spec.rank, () => {
    if (!spec.isOpen()) return false;
    spec.close();
    return true;
  });
  wireSheetSwipe(id, spec);
}

function scrolledInside(target, sheet) {
  for (let el = target; el; el = el.parentElement) {
    if (el.scrollTop > 0) return true;
    if (el === sheet) return false;
  }
  return false;
}

function wireSheetSwipe(id, spec) {
  const sheet = document.getElementById(id);
  let g = null;
  const settle = (to, then) => {
    sheet.style.transition = "transform 220ms cubic-bezier(0.32, 0.72, 0, 1)";
    sheet.style.transform = to ? `translateY(${to}px)` : "";
    setTimeout(() => {
      if (then) then();
      sheet.style.transition = "";
      sheet.style.transform = "";
    }, 220);
  };
  const start = (y, target) => {
    g = SHEET_AT_BOTTOM.matches && spec.isOpen() && !pointerDrag.live && !document.documentElement.classList.contains("clarify-strip") && !scrolledInside(target, sheet) && !(typingIn(target) && target === document.activeElement) ? {
      y: y,
      on: false,
      dy: 0,
      v: 0,
      lastY: y,
      lastT: Date.now()
    } : null;
  };
  const move = (y, e) => {
    if (!g) return;
    if (pointerDrag.live || longPress.fired) {
      g = null;
      return;
    }
    if (!g.on) {
      if (Math.abs(y - g.y) < 10) return;
      if (y < g.y) {
        g = null;
        return;
      }
      g.on = true;
      g.y = y;
      sheet.style.transition = "none";
    }
    if (e.cancelable) e.preventDefault();
    const now = Date.now();
    if (now > g.lastT) g.v = .6 * ((y - g.lastY) / (now - g.lastT)) + .4 * g.v;
    g.lastY = y;
    g.lastT = now;
    g.dy = Math.max(0, y - g.y);
    sheet.style.transform = g.dy ? `translateY(${g.dy}px)` : "";
  };
  const end = () => {
    const was = g;
    g = null;
    if (!was || !was.on) return false;
    const h = sheet.offsetHeight;
    const fast = was.dy > 30 && was.v > .5 && Date.now() - was.lastT < 120;
    if (was.dy > Math.min(140, h * .3) || fast) settle(h, () => spec.close()); else settle(0);
    return true;
  };
  sheet.addEventListener("touchstart", e => {
    if (e.touches.length === 1) start(e.touches[0].clientY, e.target); else g = null;
  }, {
    passive: true
  });
  sheet.addEventListener("touchmove", e => move(e.touches[0].clientY, e), {
    passive: false
  });
  sheet.addEventListener("touchend", end);
  sheet.addEventListener("touchcancel", end);
  sheet.addEventListener("pointerdown", e => {
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    start(e.clientY, e.target);
    const mv = ev => move(ev.clientY, ev);
    const up = () => {
      document.removeEventListener("pointermove", mv);
      document.removeEventListener("pointerup", up);
      if (!end()) return;
      const eat = ev => {
        ev.stopPropagation();
        ev.preventDefault();
      };
      window.addEventListener("click", eat, true);
      setTimeout(() => window.removeEventListener("click", eat, true), 0);
    };
    document.addEventListener("pointermove", mv);
    document.addEventListener("pointerup", up);
  });
}

const ROW_SWIPES = [];

const ROW_ACT_W = 84;

const rowSwipe = {
  cand: null,
  open: null
};

function swipeRows(sel, verbs) {
  ROW_SWIPES.push({
    sel: sel,
    verbs: verbs
  });
}

function swipeRowAt(target) {
  if (!SHEET_AT_BOTTOM.matches || !target.closest) return null;
  for (const s of ROW_SWIPES) {
    const row = target.closest(s.sel);
    if (row) return {
      row: row,
      spec: s
    };
  }
  return null;
}

function rowMoreVerb(row) {
  return {
    label: "More…",
    run: () => {
      const r = row.getBoundingClientRect();
      row.dispatchEvent(new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: r.left + Math.min(60, r.width / 2),
        clientY: r.top + r.height / 2,
        view: window
      }));
    }
  };
}

function rowSwipeSet(c, x, animate) {
  c.row.classList.toggle("row-swipe-anim", !!animate);
  c.row.style.setProperty("--swipe-x", `${x}px`);
  c.acts.style.width = `${-x}px`;
}

function rowSwipeShut(c, animate = true) {
  if (!c) return;
  if (rowSwipe.open === c) rowSwipe.open = null;
  rowSwipeSet(c, 0, animate);
  setTimeout(() => {
    if (rowSwipe.open === c) return;
    c.acts.remove();
    c.row.classList.remove("row-swiping", "row-swipe-anim");
    c.row.style.removeProperty("--swipe-x");
  }, animate ? 200 : 0);
}

document.addEventListener("touchstart", e => {
  rowSwipe.cand = null;
  if (e.touches.length !== 1) return;
  const open = rowSwipe.open;
  if (open) {
    if (e.target.closest(".row-acts")) return;
    rowSwipeShut(open);
    if (open.row.contains(e.target)) {
      const eat = ev => {
        ev.stopPropagation();
        ev.preventDefault();
      };
      window.addEventListener("click", eat, true);
      setTimeout(() => window.removeEventListener("click", eat, true), 600);
    }
    return;
  }
  const hit = swipeRowAt(e.target);
  if (!hit || typingIn(e.target)) return;
  const t = e.touches[0];
  rowSwipe.cand = {
    ...hit,
    x: t.clientX,
    y: t.clientY,
    on: false,
    dx: 0
  };
}, {
  passive: true,
  capture: true
});

document.addEventListener("touchmove", e => {
  const c = rowSwipe.cand;
  if (!c) return;
  if (pointerDrag.live || longPress.fired) {
    rowSwipe.cand = null;
    return;
  }
  const t = e.touches[0];
  const dx = t.clientX - c.x, dy = t.clientY - c.y;
  if (!c.on) {
    if (Math.hypot(dx, dy) < 10) return;
    if (dx > -8 || Math.abs(dx) < Math.abs(dy) * 1.5) {
      rowSwipe.cand = null;
      return;
    }
    const verbs = c.spec.verbs(c.row).filter(Boolean);
    if (!verbs.length) {
      rowSwipe.cand = null;
      return;
    }
    c.on = true;
    c.w = verbs.length * ROW_ACT_W;
    c.acts = document.createElement("div");
    c.acts.className = "row-acts";
    c.acts.innerHTML = verbs.map((v, i) => `<button class="row-act${v.danger ? " row-act-danger" : ""}" data-i="${i}">${escHtml(v.label)}</button>`).join("");
    c.acts.querySelectorAll(".row-act").forEach(b => b.addEventListener("click", ev => {
      ev.stopPropagation();
      ev.preventDefault();
      rowSwipeShut(c, false);
      verbs[parseInt(b.dataset.i)].run();
    }));
    c.row.classList.add("row-swiping");
    c.row.appendChild(c.acts);
    c.x0 = dx;
  }
  if (e.cancelable) e.preventDefault();
  const raw = Math.min(0, dx - c.x0);
  c.dx = raw < -c.w ? Math.max(-c.w - 48, -c.w + (raw + c.w) / 3) : raw;
  rowSwipeSet(c, c.dx, false);
}, {
  passive: false,
  capture: true
});

const rowSwipeEnd = () => {
  const c = rowSwipe.cand;
  rowSwipe.cand = null;
  if (!c || !c.on) return;
  if (c.dx < -c.w / 2) {
    rowSwipeSet(c, -c.w, true);
    rowSwipe.open = c;
  } else {
    rowSwipeShut(c);
  }
};

document.addEventListener("touchend", rowSwipeEnd, true);

document.addEventListener("touchcancel", rowSwipeEnd, true);

function showSheet(id) {
  const el = document.getElementById(id);
  const opening = el.classList.contains("hidden");
  el.classList.remove("hidden");
  document.getElementById(id + "-backdrop").classList.remove("hidden");
  if (opening && el.classList.contains("pop-panel")) popOpen(el, popPress.at);
}

popInstall();

function hideSheet(id) {
  document.getElementById(id).classList.add("hidden");
  document.getElementById(id + "-backdrop").classList.add("hidden");
}
