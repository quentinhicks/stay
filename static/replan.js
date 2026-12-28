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

function rpIn(n, set) {
  for (let x = n; x; x = x.p) if (set.has(x)) return true;
  return false;
}

function rpPick(picked, n) {
  const on = !picked.has(n.id);
  const all = x => {
    if (on) picked.add(x.id); else picked.delete(x.id);
    x.kids.forEach(all);
  };
  all(n);
  for (let p = n.p; p; p = p.p) {
    if (!on) picked.delete(p.id); else if (p.b.bare && p.kids.every(k => picked.has(k.id))) picked.add(p.id); else break;
  }
}

function rpTops(tree, picked) {
  return [ ...tree.nodes.values() ].filter(n => picked.has(n.id) && !(n.p && picked.has(n.p.id)));
}

function rpRest(tree, picked, nowMin) {
  const out = [];
  const whole = n => !picked.has(n.id) && n.e > nowMin && !n.fixed && n.kids.every(whole);
  const look = n => {
    if (whole(n)) out.push(n); else if (!picked.has(n.id)) n.kids.forEach(look);
  };
  tree.roots.forEach(look);
  return out;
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
  if (picked.has(n.id)) return {
    kind: "sel",
    n: n,
    held: new Set(rpTops(tree, picked))
  };
  const root = rpRoot(n);
  return {
    kind: "run",
    n: root,
    held: rpRun(tree, root)
  };
}

function rpTry(tree, drag, by, lo, hi) {
  const at = new Map([ ...tree.nodes.values() ].map(n => [ n, [ n.s, n.e ] ]));
  const out = new Set;
  const over = (a, b) => at.get(a)[0] < at.get(b)[1] && at.get(b)[0] < at.get(a)[1];
  const inside = (a, b) => rpIn(a, new Set([ b ]));
  const lapped = (a, b) => a.s < b.e && b.s < a.e && !inside(a, b) && !inside(b, a);
  const shift = (n, d) => {
    at.set(n, at.get(n).map(v => v + d));
    n.kids.forEach(k => {
      if (!out.has(k)) shift(k, d);
    });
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
  } else if (drag.kind === "sel") {
    drag.held.forEach(h => shift(h, by));
    drag.held.forEach(h => {
      if (h.p && (at.get(h)[0] > h.p.e || at.get(h)[1] < h.p.s)) out.add(h);
    });
    const fit = (list, set) => {
      const first = Math.min(...[ ...set ].map(h => at.get(h)[0]));
      const wall = list.find(r => !set.has(r) && r.s < first && [ ...set ].some(h => over(h, r) && !lapped(h, r)));
      if (wall) return wall;
      const held = [ ...set ];
      if (held.some((a, i) => held.slice(i + 1).some(b => over(a, b) && !lapped(a, b)))) return held[0];
      settle(inOrder(list), set);
      return null;
    };
    const depth = x => x.p ? depth(x.p) + 1 : 0;
    const moved = new Map;
    const moves = (p, x) => moved.set(p, (moved.get(p) || new Set).add(x));
    drag.held.forEach(h => {
      if (h.p && !out.has(h)) moves(h.p, h);
    });
    const top = new Set([ ...drag.held ].filter(h => !h.p || out.has(h)));
    const holders = new Set;
    drag.held.forEach(h => {
      for (let p = h.p; p; p = p.p) holders.add(p);
    });
    for (const p of [ ...holders ].sort((a, b) => depth(b) - depth(a))) {
      const stay = p.kids.filter(k => !out.has(k)), set = moved.get(p);
      const wall = set && fit(stay, set);
      if (wall) return {
        no: true,
        wall: wall
      };
      if (!stay.length) continue;
      const edge = (get, far) => far(...stay.map(get)), was = [ p.s, p.e ];
      const s = edge(k => at.get(k)[0], Math.min), e = edge(k => at.get(k)[1], Math.max);
      at.set(p, [ p.s === Math.min(...p.kids.map(k => k.s)) ? s : Math.min(s, was[0]), p.e === Math.max(...p.kids.map(k => k.e)) ? e : Math.max(e, was[1]) ]);
      if (at.get(p)[0] >= was[0] && at.get(p)[1] <= was[1]) continue;
      if (p.p) moves(p.p, p); else top.add(p);
    }
    const wall = top.size && fit([ ...tree.roots.filter(r => !out.has(r)), ...out ], top);
    if (wall) return {
      no: true,
      wall: wall
    };
  } else {
    drag.held.forEach(r => shift(r, by));
    const first = Math.min(...[ ...drag.held ].map(r => at.get(r)[0]));
    const wall = tree.roots.find(r => !drag.held.has(r) && (r.s < first || by < 0) && [ ...drag.held ].some(h => over(h, r) && !lapped(h, r)));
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
    at: at,
    out: out
  };
}

const RP_STILL = {
  at: new Map,
  out: new Set
};

function rpWork(tree, drag, by, lo, hi) {
  let got = rpTry(tree, drag, by, lo, hi);
  if (drag.kind === "sel") {
    for (let k = RP_STEP; got.no && k <= DAY_MIN; k += RP_STEP) {
      for (const x of [ by + k, by - k ]) if (got.no) got = rpTry(tree, drag, x, lo, hi);
    }
  }
  for (let x = by; got.no && x; x -= Math.sign(by) * RP_STEP) got = rpTry(tree, drag, x, lo, hi);
  return got.no ? RP_STILL : got;
}

function rpChanges({at: at, out: out}) {
  return [ ...at ].filter(([n, [s, e]]) => s !== n.s || e !== n.e).map(([n, to]) => ({
    line: n.id,
    was: [ n.s, n.e ],
    to: to,
    ...out.has(n) ? {
      out: true
    } : {}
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
  let got = RP_STILL, last = 0, yNow = e.clientY, roll = null;
  const follow = () => {
    const by = Math.round((down(yNow) - from) / view.hourPx * 60 / RP_STEP) * RP_STEP;
    if (by === last) return;
    last = by;
    got = by ? rpWork(view.tree, drag, by, view.lo, view.hi) : RP_STILL;
    view.place(got.at, drag.held);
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
      view.done(ev && ev.type === "pointercancel" ? [] : rpChanges(got), drag.n);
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
  el.classList.toggle("rp-gave", moved && !rpIn(n, held));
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

function floatPlanBlocks(date, blocks) {
  return apiSendData("/api/plan-blocks/float", "POST", {
    date: date,
    blocks: blocks
  });
}

async function unfloatPlanBlocks(d) {
  const res = await apiSendData("/api/plan-blocks/unfloat", "POST", {
    date: d.date,
    body: d.before,
    base: d.after,
    replaces: d.replaces,
    groups: d.groups.map(g => g.id)
  });
  if (!res.ok) toast(res.data.error || "Could not put them back");
  return res.ok;
}
