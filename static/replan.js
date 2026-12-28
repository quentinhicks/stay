"use strict";

const RP_STEP = 5, RP_MIN = 10;

const RP_LAST_START = 30 * 60;

function rpTree(segs, nowMin) {
  const nodes = new Map;
  const walk = (list, p) => (list || []).map(b => {
    const n = {
      id: b.line,
      s: b.start,
      e: b.end,
      p: p,
      b: b,
      fixed: !!b.gate && nowMin != null && b.start <= nowMin
    };
    nodes.set(n.id, n);
    n.kids = walk(b.kids, n);
    return n;
  });
  return {
    nodes: nodes,
    roots: walk(segs, null).sort((a, b) => a.s - b.s || a.id - b.id)
  };
}

function rpRoot(n) {
  while (n.p) n = n.p;
  return n;
}

function rpRun(tree, n) {
  const run = new Set([ n ]);
  let end = n.e;
  for (const x of tree.roots.slice(tree.roots.indexOf(n) + 1)) {
    if (x.s > end) break;
    run.add(x);
    end = Math.max(end, x.e);
  }
  return run;
}

function rpGrab(tree, n, zone, picked) {
  if (zone !== "mid") return {
    kind: zone,
    n: n,
    held: new Set([ n ])
  };
  const root = rpRoot(n);
  return picked.has(root.id) ? {
    kind: "sel",
    n: root,
    held: new Set(tree.roots.filter(r => picked.has(r.id)))
  } : {
    kind: "run",
    n: root,
    held: rpRun(tree, root)
  };
}

function rpTry(tree, drag, by, lo, hi) {
  const at = new Map([ ...tree.nodes.values() ].map(n => [ n, [ n.s, n.e ] ]));
  const over = (a, b) => at.get(a)[0] < at.get(b)[1] && at.get(b)[0] < at.get(a)[1];
  const lapped = (a, b) => a.s < b.e && b.s < a.e;
  const shift = (n, d) => {
    at.set(n, at.get(n).map(v => v + d));
    n.kids.forEach(k => shift(k, d));
  };
  const settle = (list, held) => {
    const done = list.filter(n => held.has(n));
    list.filter(n => !held.has(n)).forEach(n => {
      for (;;) {
        const ends = done.filter(d => over(d, n) && !lapped(d, n)).map(d => at.get(d)[1]);
        if (!ends.length) break;
        shift(n, Math.max(...ends) - at.get(n)[0]);
      }
      done.push(n);
    });
  };
  const inOrder = list => [ ...list ].sort((a, b) => a.s - b.s || a.id - b.id);
  const n = drag.n;
  if (drag.kind === "end" || drag.kind === "start") {
    const end = drag.kind === "end", side = end ? 1 : 0;
    const reach = (list, get) => (end ? Math.max : Math.min)(...list.map(get));
    const past = (a, b) => end ? a > b : a < b;
    at.get(n)[side] += by;
    if (at.get(n)[1] - at.get(n)[0] < RP_MIN) return {
      no: true
    };
    if (n.kids.some(k => past(at.get(k)[side], at.get(n)[side]))) return {
      no: true
    };
    for (let x = n; x; x = x.p) {
      const beside = x.p ? inOrder(x.p.kids) : tree.roots;
      if (end) settle(beside, new Set([ x ])); else {
        const wall = beside.find(o => o !== x && over(o, x) && !lapped(o, x));
        if (wall) return {
          no: true,
          wall: wall
        };
      }
      if (!x.p) break;
      const was = end ? x.p.e : x.p.s, now = reach(x.p.kids, k => at.get(k)[side]);
      if (was === reach(x.p.kids, k => end ? k.e : k.s) || past(now, was)) at.get(x.p)[side] = now;
    }
  } else {
    drag.held.forEach(r => shift(r, by));
    const first = Math.min(...[ ...drag.held ].map(r => at.get(r)[0]));
    const wall = tree.roots.find(r => !drag.held.has(r) && (r.s < first || drag.kind === "run" && by < 0) && [ ...drag.held ].some(h => over(h, r) && !lapped(h, r)));
    if (wall) return {
      no: true,
      wall: wall
    };
    settle(tree.roots, drag.held);
  }
  for (const [x, [s, e]] of at) {
    if (s === x.s && e === x.e) continue;
    if (x.fixed) return {
      no: true,
      wall: x
    };
    if (s < Math.min(lo, x.s) || e > Math.max(hi, x.e) || s >= RP_LAST_START) return {
      no: true
    };
  }
  return {
    at: at
  };
}

function rpWork(tree, drag, by, lo, hi) {
  let got = rpTry(tree, drag, by, lo, hi);
  if (drag.kind === "sel") {
    for (let k = RP_STEP; got.no && k <= DAY_MIN; k += RP_STEP) {
      for (const x of [ by + k, by - k ]) if (got.no) got = rpTry(tree, drag, x, lo, hi);
    }
  }
  for (let x = by; got.no && x; x -= Math.sign(by) * RP_STEP) got = rpTry(tree, drag, x, lo, hi);
  return got.no ? new Map : got.at;
}

function rpChanges(at) {
  return [ ...at ].filter(([n, [s, e]]) => s !== n.s || e !== n.e).map(([n, to]) => ({
    line: n.id,
    was: [ n.s, n.e ],
    to: to
  }));
}

function rpZone(el, e) {
  const r = el.getBoundingClientRect();
  const reach = Math.min(e.pointerType === "mouse" ? 9 : 15, r.height / 3.2);
  return e.clientY - r.top < reach ? "start" : r.bottom - e.clientY < reach ? "end" : "mid";
}

const RP_ROLL_PX = 28;

function rpDrag(view, id, el, e, picked) {
  const n = view.tree.nodes.get(id);
  if (!n) return null;
  const drag = rpGrab(view.tree, n, rpZone(el, e), picked);
  const down = y => y + (view.scroller ? view.scroller.scrollTop : 0);
  const from = down(e.clientY);
  let at = new Map, last = 0, yNow = e.clientY, roll = null;
  const follow = () => {
    const by = Math.round((down(yNow) - from) / view.hourPx * 60 / RP_STEP) * RP_STEP;
    if (by === last) return;
    last = by;
    at = by ? rpWork(view.tree, drag, by, view.lo, view.hi) : new Map;
    view.place(at, drag.held);
  };
  const rolling = () => {
    const sc = view.scroller, r = sc && sc.getBoundingClientRect();
    const to = !r ? 0 : yNow > r.bottom - RP_ROLL_PX ? 1 : yNow < r.top + RP_ROLL_PX ? -1 : 0;
    if (to) {
      sc.scrollTop += to * 8;
      follow();
    } else {
      clearInterval(roll);
      roll = null;
    }
  };
  return {
    move(y) {
      yNow = y;
      follow();
      if (!roll) roll = setInterval(rolling, 16);
    },
    end(y, ev) {
      clearInterval(roll);
      view.done(ev && ev.type === "pointercancel" ? [] : rpChanges(at), drag.n);
    }
  };
}

const RP_TIP_MS = 1e3;

function rpHover(host, sel, on) {
  let tip = null, timer = null, lit = null;
  const off = () => {
    clearTimeout(timer);
    if (tip) tip.classList.add("hidden");
    if (lit) lit.classList.remove("rp-at-start", "rp-at-end");
    lit = null;
  };
  host.addEventListener("pointermove", e => {
    off();
    const el = on() && e.pointerType === "mouse" && !e.buttons && e.target.closest(sel);
    if (!el) return;
    const zone = rpZone(el, e);
    if (zone !== "mid") {
      lit = el;
      el.classList.add(`rp-at-${zone}`);
    }
    timer = setTimeout(() => {
      if (!on()) return;
      if (!tip) {
        tip = document.createElement("div");
        tip.id = "rp-tip";
        tip.setAttribute("role", "tooltip");
        document.body.appendChild(tip);
      }
      tip.textContent = `${/Mac/.test(navigator.platform) ? "⌘" : "Ctrl"}+click to select more than one`;
      tip.classList.remove("hidden");
      fitInViewport(tip, e.clientX + 14, e.clientY + 18);
    }, RP_TIP_MS);
  });
  [ "pointerdown", "pointerleave", "wheel" ].forEach(t => host.addEventListener(t, off, {
    passive: true
  }));
}

function rpPlace(el, n, at, held, y) {
  if (!el) return;
  const [s, e] = at.get(n) || [ n.s, n.e ], moved = s !== n.s || e !== n.e;
  el.style.top = `${y(s)}px`;
  el.style.height = `${y(e) - y(s)}px`;
  el.classList.toggle("rp-held", moved && held.has(n));
  el.classList.toggle("rp-gave", moved && !held.has(n) && !held.has(rpRoot(n)));
  let says = el.querySelector(":scope > .rp-hours");
  if (says && !(moved && held.has(n))) says.remove();
  if (!moved || !held.has(n)) return;
  if (!says) {
    says = document.createElement("span");
    says.className = "rp-hours";
    el.appendChild(says);
  }
  says.textContent = `${clockHHMM(s)}–${clockHHMM(e)}`;
}

async function restorePlanDays(days) {
  for (const d of days.slice().reverse()) {
    await apiSend(`/api/day-plan/${d.date}`, "PUT", {
      body: d.before,
      base: d.after
    });
    if (d.replaces) await apiSend(`/api/day-plan/${d.date}`, "PUT", {
      replaces: true
    });
  }
}
