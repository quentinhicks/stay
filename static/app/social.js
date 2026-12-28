function socialEnabled() {
  return (state.settings || {}).social_enabled === true;
}

const socialView = {
  config: null,
  day: null,
  date: null,
  cues: "",
  form: null,
  calOpen: false
};

function socialQ() {
  return socialView.date ? `?date=${socialView.date}` : "";
}

async function refreshSocialDot() {
  if (!socialEnabled()) return;
  socialView.day = await apiGet("/api/social/day", socialView.day);
  paintSocialDot();
}

function paintSocialDot() {
  const btn = document.getElementById("tn-social");
  const day = socialView.day;
  if (!btn) return;
  btn.classList.toggle("has-due", !!(day && day.d != null && !(day.specOk && day.doseCleared)));
}

async function refreshSocial() {
  if (!socialEnabled()) return;
  const [config, day, engage] = await Promise.all([ apiGet("/api/social", socialView.config), apiGet(`/api/social/day${socialQ()}`, socialView.day), apiGet("/api/engage/day", null) ]);
  socialView.config = config;
  socialView.day = day;
  if (engage && engage.rows) {
    socialView.cues = [ ...new Set(engage.rows.filter(r => r.kind !== "action" && r.label).map(r => r.label)) ].join(" → ");
  }
  paintSocialDot();
  renderSocial();
}

async function refreshSocialIfOpen() {
  if (!socialEnabled()) return;
  const el = document.getElementById("tab-social");
  if (el && !el.classList.contains("hidden")) await refreshSocial(); else await refreshSocialDot();
}

function socialLevelById(id) {
  return ((socialView.config || {}).levels || []).find(l => l.id === id);
}

function socialShortLabel(id) {
  const l = socialLevelById(id);
  return l ? l.label.split("—")[0].split("(")[0].trim() : "";
}

function socialRepDesc(rep) {
  const parts = Object.values(rep.levels || {}).map(socialShortLabel).filter(Boolean);
  return parts.join(" · ") + (rep.person ? ` — ${rep.person}` : "");
}

function socialFormPrice(f) {
  const axes = ((socialView.config || {}).axes || {})[f.family] || [];
  let sum = 0;
  for (const a of axes) {
    const l = socialLevelById((f.levels || {})[a]);
    if (!l || l.rating == null) return null;
    sum += l.rating;
  }
  return sum;
}

const SOCIAL_AXIS_TITLES = {
  warmth: "Warmth",
  medium: "Medium",
  ask: "Ask size",
  audience: "Audience",
  disclosure: "Self-disclosure",
  micro: "Micro moves — price = rating"
};

function renderSocial() {
  const body = document.getElementById("social-body");
  if (!body || !socialView.config) return;
  const cfg = socialView.config;
  const day = socialView.day || {
    reps: [],
    total: 0
  };
  const calibrated = cfg.d != null;
  const byAxis = {};
  (cfg.levels || []).forEach(l => {
    (byAxis[l.axis] = byAxis[l.axis] || []).push(l);
  });
  const f = socialView.form;
  const chipRow = (axis, sel) => (byAxis[axis] || []).map(l => `<button class="chip chip-sm so-lvl${sel === l.id ? " on" : ""}" data-axis="${axis}" data-id="${l.id}">\n       ${escHtml(socialShortLabel(l.id))}${l.rating != null ? ` <span class="so-rating">${l.rating}</span>` : ""}\n     </button>`).join("");
  let main = "";
  if (calibrated) {
    const pct = Math.min(100, Math.round(100 * day.total / day.d));
    main += `\n      <div class="so-meter">\n        <span class="so-meter-text">${day.total} / ${day.d}</span>\n        <div class="so-meter-bar"><div class="so-meter-fill${day.doseCleared ? " so-fill-ok" : ""}" style="width:${pct}%"></div></div>\n        <span class="so-line${day.specOk ? " so-ok" : ""}" title="The morning line: today's plan sums to D">spec ${day.specTotal || 0}/${day.d} ${day.specOk ? "✓" : "·"}</span>\n        <span class="so-line${day.doseCleared ? " so-ok" : ""}" title="The evening line: logged prices sum to D">dose ${day.doseCleared ? "✓" : "·"}</span>\n      </div>`;
    const specs = day.specs || [];
    const specShort = day.d == null ? 0 : Math.max(0, day.d - (day.specTotal || 0));
    if (!f || f.intent !== "spec") {
      specs.forEach((s, i) => {
        main += `\n        <div class="so-card">\n          <div class="so-card-top"><span class="cl-label">${specs.length > 1 ? `Spec ${i + 1}` : "Today's spec"}</span>\n            <span class="so-price">${s.price}</span>\n            ${s.price >= day.d ? '<span class="so-ok">carries the line</span>' : ""}</div>\n          <div class="so-spec-desc">${escHtml(socialRepDesc(s))}</div>\n          ${s.opener ? `<div class="so-opener">“${escHtml(s.opener)}”</div>` : ""}\n          <div class="so-card-btns">\n            <button class="so-spec-did" data-spec="${s.id}" title="Log it as done, planned">✓ did it</button>\n            <button class="so-spec-edit" data-spec="${s.id}" title="Re-spec — free, any time">↻ replace</button>\n            <button class="so-spec-del" data-spec="${s.id}" title="Unplan it">×</button>\n          </div>\n        </div>`;
      });
    }
    if (!f) {
      main += specs.length ? `<button id="so-spec-new" class="so-add">+ plan another interaction${specShort ? ` <span class="cl-hint">${specShort} still short of D</span>` : ""}</button>` : `<button id="so-spec-new" class="so-add">+ plan today's rep <span class="cl-hint">the morning line — person, channel, opener</span></button>`;
    }
    if (f) {
      const price = socialFormPrice(f);
      const spec = f.intent === "spec";
      main += `\n        <div class="so-card so-form">\n          <div class="so-card-top"><span class="cl-label">${spec ? "Plan today's rep" : "Log a rep"}</span></div>\n          <div class="cl-chips">\n            <button class="chip chip-sm so-fam${f.family === "directed" ? " on" : ""}" data-fam="directed">directed</button>\n            <button class="chip chip-sm so-fam${f.family === "broadcast" ? " on" : ""}" data-fam="broadcast">broadcast</button>\n          </div>\n          ${(cfg.axes[f.family] || []).map(axis => `\n            <div class="so-axis"><span class="cl-hint">${SOCIAL_AXIS_TITLES[axis] || axis}</span>\n              <div class="cl-chips">${chipRow(axis, (f.levels || {})[axis])}</div></div>`).join("")}\n          ${f.family === "directed" ? `<input type="text" id="so-person" class="so-input" placeholder="who — name them" value="${escHtml(f.person || "")}">` : ""}\n          ${spec ? `<textarea id="so-opener" class="cl-notes" rows="2" placeholder="the opening message, verbatim — ready to send">${escHtml(f.opener || "")}</textarea>` : ""}\n          ${spec ? "" : `<input type="number" id="so-pre" class="so-input so-pre" min="0" max="10" placeholder="pressure 0–10 (optional)" value="${f.pre ?? ""}">`}\n          <div class="so-card-btns">\n            <span class="so-price">${price == null ? "—" : price}</span>\n            ${spec && price != null ? (() => {
        const others = (day.specs || []).filter(s => s.id !== f.editId).reduce((n, s) => n + s.price, 0);
        const left = cfg.d - (others + price);
        return left <= 0 ? `<span class="so-ok">${others ? "plan clears D" : "clears D"}</span>` : `<span class="so-short">plan still ${left} short of D</span>`;
      })() : ""}\n            <button id="so-form-go" ${price == null ? "disabled" : ""}>${spec ? "Save spec" : "Log it"}</button>\n            <button id="so-form-x">cancel</button>\n          </div>\n        </div>`;
    }
    main += `\n      <div class="so-axis"><span class="cl-hint">micro — one tap logs it</span>\n        <div class="cl-chips">${(byAxis.micro || []).map(l => {
      const n = (day.reps || []).filter(r => r.family === "micro" && r.levels.micro === l.id).length;
      return `<button class="chip chip-sm so-micro" data-id="${l.id}" ${l.rating == null ? 'disabled title="rate this in calibration first"' : ""}>\n            ${escHtml(socialShortLabel(l.id))}${l.rating != null ? ` <span class="so-rating">${l.rating}</span>` : ""}${n ? ` ×${n}` : ""}</button>`;
    }).join("")}\n        ${f ? "" : '<button class="chip chip-sm" id="so-log-open">+ log a rep…</button>'}</div></div>`;
    if (socialView.cues) main += `<div class="so-cues cl-hint" title="The evening tally's retrieval cue">walk the day: ${escHtml(socialView.cues)}</div>`;
    main += `<div class="so-reps">${(day.reps || []).map(r => `\n      <div class="so-rep" data-id="${r.id}">\n        <span class="so-price">${r.price}</span>\n        <span class="so-rep-text">${escHtml(socialRepDesc(r))}</span>\n        ${r.planned ? '<span class="so-planned" title="spec’d in advance">◆</span>' : ""}\n        ${r.pre_rating != null ? `<span class="cl-hint">felt ${r.pre_rating}</span>` : ""}\n        <button class="so-del" data-id="${r.id}" title="Remove">×</button>\n      </div>`).join("") || emptyHtml("Nothing logged today.")}</div>`;
  } else {
    main += `<div class="so-intro">Rate each level below for anticipatory pressure (0–10),\n      then pick the <b>anchor</b> — the directed cell whose price becomes D, your daily dose.\n      Moderate band: hard enough to train, clearable 6 of 7 days. Dryrun — ✓/✗ only, no money.</div>`;
  }
  const anchor = cfg.anchor || {};
  main += `<div class="so-fold-head" id="so-cal-head">Calibration &amp; anchor\n    <span class="cl-hint">${calibrated ? `D = ${cfg.d}` : "required first"} ${socialView.calOpen || !calibrated ? "⌃" : "⌄"}</span></div>`;
  if (socialView.calOpen || !calibrated) {
    main += Object.keys(byAxis).map(axis => `\n      <div class="so-axis"><span class="cl-hint">${SOCIAL_AXIS_TITLES[axis] || axis}</span>\n        ${(byAxis[axis] || []).map(l => `\n        <div class="so-cal-row"><span class="so-rep-text">${escHtml(l.label)}</span>\n          <input type="number" class="so-input so-rate" data-id="${l.id}" min="0" max="10" value="${l.rating ?? ""}"></div>`).join("")}\n      </div>`).join("");
    main += `\n      <div class="so-axis"><span class="cl-hint">Anchor — the cell whose price IS D (one at-anchor rep clears the day)</span>\n        ${[ "warmth", "medium", "ask" ].map(axis => `<div class="cl-chips so-anchor" data-axis="${axis}">${chipRow(axis, anchor[axis])}</div>`).join("")}\n      </div>`;
  }
  body.innerHTML = main;
  const head = body.querySelector("#so-cal-head");
  if (head) head.addEventListener("click", () => {
    socialView.calOpen = !socialView.calOpen;
    renderSocial();
  });
  body.querySelectorAll(".so-rate").forEach(inp => inp.addEventListener("change", async () => {
    const v = inp.value === "" ? null : Math.max(0, Math.min(10, parseInt(inp.value) || 0));
    await apiSend(`/api/social/levels/${inp.dataset.id}`, "PATCH", {
      rating: v
    });
    await refreshSocial();
  }));
  body.querySelectorAll(".so-anchor .so-lvl").forEach(b => b.addEventListener("click", async () => {
    const next = {
      ...socialView.config.anchor || {}
    };
    next[b.dataset.axis] = parseInt(b.dataset.id);
    if (next.warmth && next.medium && next.ask) {
      await apiSend("/api/social/anchor", "PUT", next);
      await refreshSocial();
    } else {
      socialView.config.anchor = next;
      renderSocial();
    }
  }));
  const specNew = body.querySelector("#so-spec-new");
  if (specNew) specNew.addEventListener("click", () => {
    socialView.form = {
      intent: "spec",
      family: "directed",
      levels: {},
      person: "",
      opener: ""
    };
    renderSocial();
  });
  const specById = id => (socialView.day.specs || []).find(s => s.id === parseInt(id));
  const respec = s => apiSend("/api/social/specs", "POST", {
    id: s.id,
    date: s.date,
    family: s.family,
    levels: s.levels,
    person: s.person,
    opener: s.opener,
    price: s.price
  });
  body.querySelectorAll(".so-spec-edit").forEach(b => b.addEventListener("click", () => {
    const s = specById(b.dataset.spec);
    socialView.form = {
      intent: "spec",
      editId: s.id,
      family: s.family,
      levels: {
        ...s.levels
      },
      person: s.person,
      opener: s.opener
    };
    renderSocial();
  }));
  body.querySelectorAll(".so-spec-did").forEach(b => b.addEventListener("click", async () => {
    const s = specById(b.dataset.spec);
    const rep = await apiSend("/api/social/reps", "POST", {
      family: s.family,
      levels: s.levels,
      person: s.person,
      planned: 1
    }).then(r => r.json());
    pushUndo(`logged the spec'd rep (+${rep.price})`, async () => {
      await apiSend(`/api/social/reps/${rep.id}`, "DELETE");
      await refreshSocialIfOpen();
    });
    await refreshSocial();
  }));
  body.querySelectorAll(".so-spec-del").forEach(b => b.addEventListener("click", async () => {
    const s = specById(b.dataset.spec);
    await apiSend(`/api/social/specs/${s.id}`, "DELETE");
    pushUndo("unplanned an interaction", async () => {
      await respec(s);
      await refreshSocialIfOpen();
    });
    await refreshSocial();
  }));
  const logOpen = body.querySelector("#so-log-open");
  if (logOpen) logOpen.addEventListener("click", () => {
    socialView.form = {
      intent: "log",
      family: "directed",
      levels: {},
      person: "",
      pre: ""
    };
    renderSocial();
  });
  if (f) {
    body.querySelectorAll(".so-fam").forEach(b => b.addEventListener("click", () => {
      f.family = b.dataset.fam;
      f.levels = {};
      renderSocial();
    }));
    body.querySelectorAll(".so-form .so-lvl").forEach(b => b.addEventListener("click", () => {
      f.levels[b.dataset.axis] = parseInt(b.dataset.id);
      renderSocial();
    }));
    const person = body.querySelector("#so-person");
    if (person) person.addEventListener("input", e => {
      f.person = e.target.value;
    });
    const opener = body.querySelector("#so-opener");
    if (opener) opener.addEventListener("input", e => {
      f.opener = e.target.value;
    });
    const pre = body.querySelector("#so-pre");
    if (pre) pre.addEventListener("input", e => {
      f.pre = e.target.value;
    });
    body.querySelectorAll(".so-form input, .so-form textarea").forEach(el => el.addEventListener("keydown", e => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      socialView.form = null;
      renderSocial();
    }));
    const go = body.querySelector("#so-form-go");
    if (go) go.addEventListener("click", async () => {
      if (f.intent === "spec") {
        const prev = f.editId ? specById(f.editId) : null;
        const spec = await apiSend("/api/social/specs", "POST", {
          family: f.family,
          levels: f.levels,
          person: f.person,
          opener: f.opener,
          date: socialView.date || undefined
        }).then(r => r.json());
        if (spec.error) return;
        if (prev) await apiSend(`/api/social/specs/${prev.id}`, "DELETE");
        pushUndo(prev ? "replaced a planned interaction" : "planned an interaction", async () => {
          await apiSend(`/api/social/specs/${spec.id}`, "DELETE");
          if (prev) await respec(prev);
          await refreshSocialIfOpen();
        });
      } else {
        const rep = await apiSend("/api/social/reps", "POST", {
          family: f.family,
          levels: f.levels,
          person: f.person,
          date: socialView.date || undefined,
          pre_rating: f.pre === "" || f.pre == null ? null : Math.max(0, Math.min(10, parseInt(f.pre) || 0))
        }).then(r => r.json());
        if (rep.error) return;
        pushUndo(`logged social rep (+${rep.price})`, async () => {
          await apiSend(`/api/social/reps/${rep.id}`, "DELETE");
          await refreshSocialIfOpen();
        });
      }
      socialView.form = null;
      await refreshSocial();
    });
    const cancel = body.querySelector("#so-form-x");
    if (cancel) cancel.addEventListener("click", () => {
      socialView.form = null;
      renderSocial();
    });
  }
  body.querySelectorAll(".so-micro").forEach(b => b.addEventListener("click", async () => {
    const rep = await apiSend("/api/social/reps", "POST", {
      family: "micro",
      levels: {
        micro: parseInt(b.dataset.id)
      },
      date: socialView.date || undefined
    }).then(r => r.json());
    if (rep.error) return;
    pushUndo(`logged "${socialShortLabel(rep.levels.micro)}" (+${rep.price})`, async () => {
      await apiSend(`/api/social/reps/${rep.id}`, "DELETE");
      await refreshSocialIfOpen();
    });
    await refreshSocial();
  }));
  body.querySelectorAll(".so-del").forEach(b => b.addEventListener("click", async () => {
    const id = parseInt(b.dataset.id);
    const rep = (socialView.day.reps || []).find(r => r.id === id);
    await apiSend(`/api/social/reps/${id}`, "DELETE");
    pushUndo(`removed rep (${rep ? "+" + rep.price : ""})`, async () => {
      await apiSend("/api/social/reps", "POST", rep);
      await refreshSocialIfOpen();
    });
    await refreshSocial();
  }));
}
