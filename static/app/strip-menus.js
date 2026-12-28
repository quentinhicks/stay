const stripMenus = [];

function placeStripMenu(menu, pill) {
  if (menu.classList.contains("hidden")) return;
  const r = pill.getBoundingClientRect();
  menu.style.right = "auto";
  fitInViewport(menu, r.left + r.width / 2 < window.innerWidth / 2 ? r.left : r.right - menu.offsetWidth, document.getElementById("top-nav").getBoundingClientRect().bottom + 6, 16);
}

function viewPill(said) {
  const more = said.filter(Boolean);
  return {
    text: [ "View", ...more ].join(" · "),
    narrowed: !!more.length
  };
}

function menuRowHtml(on, attrs, label, one) {
  return `<button class="tn-menu-row${on ? " on" : ""}" role="${one ? "radio" : "checkbox"}" aria-checked="${!!on}"\n    ${attrs}>${escHtml(label)}</button>`;
}

function stripMenu(spec) {
  const pill = document.getElementById(spec.pill);
  const menu = document.getElementById(spec.menu);
  const stay = (el, fn) => el.addEventListener("click", e => {
    e.stopPropagation();
    fn();
    spec.onChange();
  });
  function render() {
    const p = spec.pillText();
    pill.textContent = `${p.text} ▾`;
    pill.classList.toggle("tn-pill-on", !!p.narrowed);
    pill.title = spec.title;
    pill.setAttribute("aria-expanded", !!spec.isOpen());
    menu.classList.toggle("hidden", !spec.isOpen());
    if (!spec.isOpen()) {
      menu.innerHTML = "";
      return;
    }
    const foot = (p.narrowed && spec.clear ? '<button class="chip" data-tn-clear>⟳ show everything</button>' : "") + (spec.foot ? spec.foot() : "");
    menu.innerHTML = spec.sections().filter(Boolean).map(s => `${s.title ? `<div class="tn-menu-sec">${escHtml(s.title)}</div>` : ""}${s.chips != null ? `<div class="tn-menu-chips">${s.chips}</div>` : s.html}`).join("") + (foot ? `<div class="tn-menu-foot">${foot}</div>` : "");
    const clear = menu.querySelector("[data-tn-clear]");
    if (clear) stay(clear, spec.clear);
    spec.wire(menu, stay);
    placeStripMenu(menu, pill);
  }
  function close() {
    if (!spec.isOpen()) return false;
    spec.setOpen(false);
    render();
    return true;
  }
  pill.addEventListener("click", e => {
    e.stopPropagation();
    const open = !spec.isOpen();
    if (open) stripMenus.forEach(m => m.close());
    spec.setOpen(open);
    render();
  });
  window.addEventListener("resize", () => {
    if (spec.isOpen()) placeStripMenu(menu, pill);
  });
  document.addEventListener("click", e => {
    if (spec.isOpen() && !e.composedPath().some(n => n === menu || n === pill)) close();
  });
  const it = {
    render: render,
    close: close
  };
  stripMenus.push(it);
  return it;
}

function stripSearch(spec) {
  const q = document.getElementById(spec.input), menu = document.getElementById(spec.menu);
  let found = [], at = 0, asked = 0;
  const paint = () => {
    at = found.length ? (at + found.length) % found.length : 0;
    menu.classList.toggle("hidden", !q.value.trim());
    menu.innerHTML = found.map((m, i) => `\n      <button class="cl-proj-row${i === at ? " cl-list-on" : ""}" data-hit="${i}">\n        <span class="cl-proj-name">${escHtml(m.name)}</span>\n        <span class="cl-proj-meta">${escHtml(m.meta)}</span></button>`).join("") || `<span class="cl-hint">${escHtml(spec.none)}</span>`;
    placeStripMenu(menu, q.closest(".tn-search"));
    menu.querySelectorAll("[data-hit]").forEach(b => b.addEventListener("pointerdown", e => {
      e.preventDefault();
      pick(found[+b.dataset.hit]);
    }));
  };
  const close = () => {
    asked++;
    q.value = "";
    found = [];
    paint();
  };
  const pick = m => {
    close();
    q.blur();
    m.open();
  };
  q.addEventListener("input", async () => {
    const mine = ++asked;
    const got = q.value.trim() ? await spec.find(q.value.trim()) : [];
    if (mine !== asked) return;
    found = got;
    at = 0;
    paint();
  });
  q.addEventListener("blur", close);
  q.addEventListener("keydown", e => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      at += e.key === "ArrowDown" ? 1 : -1;
      paint();
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (found[at]) pick(found[at]);
    } else if (e.key === "Escape") {
      e.stopPropagation();
      q.blur();
    }
  });
}

function tagChipsHtml(vocab, selected, attr, empty) {
  if (!vocab.length) return empty ? `<span class="cl-hint">${escHtml(empty)}</span>` : "";
  return vocab.map(t => {
    const on = selected.has(t);
    return `<button class="chip${on ? " on" : ""}" ${attr}="${escHtml(t)}"\n      title="${on ? "required — click to clear" : "click to require"}"\n      >${on ? "∧" : ""}${escHtml(t)}</button>`;
  }).join("");
}

function pickChipsHtml(opts, current, attr) {
  return opts.map(o => `<button class="chip${o.value === current ? " on" : ""}"\n    ${attr}="${escHtml(o.value)}"${o.title ? ` title="${escHtml(o.title)}"` : ""}\n    >${escHtml(o.label)}</button>`).join("");
}

function toggleChipHtml(on, attrs, label) {
  return `<button class="chip${on ? " on" : ""}" ${attrs}>${escHtml(label)}</button>`;
}

function toggleInSet(set, v) {
  if (set.has(v)) set.delete(v); else set.add(v);
}
