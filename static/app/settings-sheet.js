const seSheet = {
  kind: null,
  item: null,
  values: null,
  error: "",
  returnTo: null
};

function openSeSheet(kind, item, returnTo, seed) {
  const spec = SETTINGS_SHEETS[kind];
  seSheet.kind = kind;
  seSheet.item = item || null;
  seSheet.returnTo = returnTo || null;
  seSheet.values = item ? spec.load(item) : {
    ...spec.blank(),
    ...seed || {}
  };
  seSheet.error = "";
  seSheet.infoOpen = {};
  showSheet("se-sheet");
  if (!overIsOpen("se-sheet")) {
    const modal = document.getElementById("modal-overlay");
    const hosted = modal && !modal.classList.contains("hidden");
    openOver("se-sheet", hosted ? {
      raise: () => document.getElementById("block-editor-modal").classList.add("be-sheet-open"),
      lower: () => document.getElementById("block-editor-modal").classList.remove("be-sheet-open")
    } : {});
  }
  renderSeSheet();
  if (spec.onOpen) spec.onOpen(item);
  const first = document.querySelector("#se-sheet .se-input");
  if (first && (!item || kind === "ask")) first.focus();
}

function closeSeSheet() {
  seSheet.kind = null;
  seSheet.item = null;
  seSheet.values = null;
  seSheet.returnTo = null;
  hideSheet("se-sheet");
  closeOver("se-sheet");
}

defineSheet("se-sheet", {
  rank: 10,
  isOpen: () => !!seSheet.kind,
  close: closeSeSheet
});

function seFieldHtml(f, v) {
  if (f.kind === "info") {
    const open = !!(seSheet.infoOpen || {})[f.key];
    const body = !open ? "" : `<div class="se-info-body">${f.sections.map(sec => `\n      <div class="se-info-h">${escHtml(sec.h)}</div>\n      <ol class="se-info-list" start="${sec.start}">${sec.items.map(it => `\n        <li>${escHtml(it.t)}\n          ${it.code ? `<code class="se-info-code">${escHtml(it.code)}</code>` : ""}\n          ${it.sub ? `<ul class="se-info-sub">${it.sub.map(x => `<li>${escHtml(x)}</li>`).join("")}</ul>` : ""}\n        </li>`).join("")}</ol>`).join("")}</div>`;
    return `<div class="se-field se-info">\n      <button type="button" class="se-info-btn" data-f="${f.key}" aria-expanded="${open}">\n        <span class="se-info-i">ⓘ</span>\n        <span class="se-info-t">${escHtml(f.text)}</span>\n        <span class="be-chev">${open ? "⌄" : "›"}</span>\n      </button>${body}</div>`;
  }
  const label = `<span class="se-flabel">${escHtml(f.label)}</span>`;
  const val = v[f.key];
  let control = "";
  if (f.kind === "static") {
    control = `<div class="se-static${f.mono ? " se-mono" : ""}">${escHtml(f.text)}</div>`;
  } else if (f.kind === "openpicker") {
    control = `<button type="button" class="se-openpicker" data-f="${f.key}">\n      <span>${escHtml(f.text || "not set")}</span><span class="be-chev">›</span></button>`;
  } else if (f.kind === "action") {
    control = `<div class="se-static${f.mono ? " se-mono" : ""}">${escHtml(f.text)}</div>` + `<button type="button" class="se-inline-act" data-f="${f.key}">${escHtml(f.action)}</button>`;
  } else if (f.kind === "geocode") {
    control = `<div class="se-geocode" data-f="${f.key}">\n      <div class="se-geo-row">\n        <input class="se-input se-geo-q" type="search" autocomplete="off"\n          placeholder="${escHtml(f.placeholder || "search an address…")}">\n        <button type="button" class="se-inline-act se-geo-go">Search</button>\n        <button type="button" class="se-inline-act se-geo-here"\n          title="Use this device's current position — exact, and nothing leaves the machine">Here</button>\n      </div>\n      <div class="se-geo-out"></div>\n    </div>`;
  } else if (f.kind === "select") {
    const opts = f.options(v);
    const missing = !opts.some(o => String(o.value) === String(val == null ? "" : val));
    const all = missing ? [ {
      value: val == null ? "" : val,
      name: f.placeholder || "— pick one —"
    } ].concat(opts) : opts;
    control = `<select class="se-input se-select" data-f="${f.key}">${all.map(o => `<option value="${escHtml(String(o.value))}"${String(o.value) === String(val) ? " selected" : ""}>${escHtml(o.name)}</option>`).join("")}</select>`;
  } else if (f.kind === "swatches") {
    control = `<div class="se-swatches" data-f="${f.key}">${(f.clearable ? [ `<button type="button" class="se-swatch se-swatch-none${val ? "" : " se-on"}" data-color="" title="No colour">×</button>` ] : []).concat(BLOCK_COLORS.map(c => `<button type="button" class="se-swatch${c === val ? " se-on" : ""}" data-color="${c}" style="background:${c}" title="${c}"></button>`)).join("")}</div>`;
  } else if (f.kind === "days") {
    control = weekdayToggles(val, {
      wrapAttrs: `data-f="${f.key}"`
    });
  } else if (f.kind === "check") {
    control = `<button type="button" class="chip se-check${val ? " on" : ""}" data-f="${f.key}">${escHtml(val ? f.on : f.off)}</button>`;
  } else if (f.kind === "weekly") {
    control = `<div class="se-weekly" data-f="${f.key}">${v.days.slice().sort().map(i => {
      const w = val[i] || {
        start: v.start,
        end: v.end,
        offset: v.offset
      };
      return `<div class="se-wk-row" data-dow="${i}">\n        <span class="se-wk-day">${weekdayName(i)}</span>\n        <input type="time" class="se-input se-wk-start" value="${escHtml(w.start || "")}">\n        <span class="se-wk-sep">–</span>\n        <input type="time" class="se-input se-wk-end" value="${escHtml(w.end || "")}">\n        <button type="button" class="chip chip-sm se-wk-off${w.offset ? " on" : ""}">+1d</button>\n      </div>`;
    }).join("")}</div>`;
  } else if (f.kind === "picks") {
    control = `<div class="cl-chips" data-f="${f.key}">${f.options.map((o, i) => `<button type="button" class="chip chip-sm" data-pick="${i}">${escHtml(o.name)}</button>`).join("")}</div>`;
  } else if (f.kind === "textarea") {
    control = `<textarea class="se-input se-textarea" data-f="${f.key}" rows="3"` + `${f.placeholder ? ` placeholder="${escHtml(f.placeholder)}"` : ""}>${escHtml(String(val == null ? "" : val))}</textarea>`;
  } else {
    control = `<input class="se-input${f.kind === "time" || f.kind === "number" ? " se-mono" : ""}"` + ` type="${f.kind}" data-f="${f.key}" value="${escHtml(String(val == null ? "" : val))}"` + `${f.placeholder ? ` placeholder="${escHtml(f.placeholder)}"` : ""}` + `${f.min != null ? ` min="${f.min}"` : ""}${f.step ? ` step="${f.step}"` : ""} autocomplete="off">`;
  }
  const hint = f.hint ? `<span class="se-fhint">${escHtml(f.hint)}</span>` : "";
  const suffix = f.suffix ? `<span class="se-fsuffix">${escHtml(f.suffix)}</span>` : "";
  return `<div class="se-field${f.half ? " se-half" : ""}">${label}\n    <div class="se-frow">${control}${suffix}</div>${hint}</div>`;
}

function seSheetRefuse(msg) {
  seSheet.error = msg;
  if (msg) toast(msg);
  renderSeSheet();
}

function renderSeSheet() {
  const spec = SETTINGS_SHEETS[seSheet.kind];
  const v = seSheet.values;
  const fields = spec.fields(v, seSheet.item);
  let body = "";
  for (let i = 0; i < fields.length; i++) {
    if (fields[i].half && fields[i + 1] && fields[i + 1].half) {
      body += `<div class="se-pair">${seFieldHtml(fields[i], v)}${seFieldHtml(fields[i + 1], v)}</div>`;
      i++;
    } else {
      body += seFieldHtml(fields[i], v);
    }
  }
  const el = document.getElementById("se-sheet");
  el.innerHTML = `\n    <div class="se-head">\n      <span class="se-title">${escHtml(spec.title(seSheet.item))}</span>\n      <button class="se-cancel">Cancel</button>\n    </div>\n    <div class="se-body">${body}</div>\n    <div class="se-foot">\n      ${seSheet.error ? `<div class="se-error">${escHtml(seSheet.error)}</div>` : ""}\n      <button class="se-save">${escHtml(spec.save(seSheet.item))}</button>\n      ${spec.remove && seSheet.item && (!spec.canRemove || spec.canRemove(seSheet.item)) ? `<button class="se-del">${escHtml((typeof spec.removeLabel === "function" ? spec.removeLabel(seSheet.item) : spec.removeLabel) || "Delete")}</button>` : ""}\n    </div>`;
  wireSeSheet(fields);
}

function wireSeSheet(fields) {
  const el = document.getElementById("se-sheet");
  const v = seSheet.values;
  el.querySelector(".se-cancel").addEventListener("click", closeSeSheet);
  el.querySelector(".se-save").addEventListener("click", submitSeSheet);
  const del = el.querySelector(".se-del"), spec = SETTINGS_SHEETS[seSheet.kind];
  if (del) del.addEventListener("click", () => {
    if (spec.confirm) askHere(del, spec.confirm(seSheet.item), "Delete", removeSeItem); else removeSeItem();
  });
  fields.forEach(f => {
    const wrap = el.querySelector(`[data-f="${f.key}"]`);
    if (!wrap) return;
    if (f.kind === "info") {
      wrap.addEventListener("click", () => {
        seSheet.infoOpen = seSheet.infoOpen || {};
        seSheet.infoOpen[f.key] = !seSheet.infoOpen[f.key];
        renderSeSheet();
      });
    } else if (f.kind === "openpicker") {
      wrap.addEventListener("click", () => f.open(v, seSheet.item));
    } else if (f.kind === "action") {
      wrap.addEventListener("click", async () => {
        await f.run(seSheet.item, v);
        if (f.keepOpen) return;
        closeSeSheet();
        renderSettingsIndex();
      });
    } else if (f.kind === "geocode") {
      const out = wrap.querySelector(".se-geo-out");
      const q = wrap.querySelector(".se-geo-q");
      const say = html => {
        out.innerHTML = html;
      };
      const setField = (key, value) => {
        const input = el.querySelector(`input[data-f="${key}"]`);
        if (input) {
          input.value = value;
          input.dispatchEvent(new Event("input", {
            bubbles: true
          }));
        } else {
          v[key] = value;
        }
      };
      const pick = (name, lat, lng, label) => {
        setField("lat", lat);
        setField("lng", lng);
        const nameInput = el.querySelector('input[data-f="name"]');
        if (nameInput && !nameInput.value.trim()) setField("name", name);
        say(`<div class="se-geo-picked" title="${escHtml(label || name)}">✓ ${escHtml(name)}\n          <span class="se-geo-coords">${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)}</span></div>\n          <div class="se-hint">The name is yours to rewrite — it is only a suggestion.</div>`);
      };
      const search = async () => {
        const term = q.value.trim();
        if (!term) return;
        say('<div class="se-hint">searching…</div>');
        try {
          const res = await fetch(`/api/geocode?q=${encodeURIComponent(term)}`);
          const data = await res.json();
          if (!res.ok) {
            say(`<div class="se-error">${escHtml(data.error || "lookup failed")}</div>`);
            return;
          }
          if (!data.length) {
            say('<div class="se-hint">nothing found — try a fuller address</div>');
            return;
          }
          say(`<div class="se-geo-list">${data.map((r, i) => `\n            <button type="button" class="se-geo-hit" data-i="${i}">\n              <span class="se-geo-name">${escHtml(r.name)}</span>\n              <span class="se-geo-label">${escHtml(r.label)}</span>\n            </button>`).join("")}</div>`);
          out.querySelectorAll(".se-geo-hit").forEach(b => b.addEventListener("click", () => {
            const r = data[parseInt(b.dataset.i)];
            pick(r.name, r.lat, r.lng, r.label);
          }));
        } catch (e) {
          say('<div class="se-error">lookup failed — no network?</div>');
        }
      };
      wrap.querySelector(".se-geo-go").addEventListener("click", search);
      q.addEventListener("keydown", e => {
        if (e.key === "Enter") {
          e.preventDefault();
          search();
        }
      });
      wrap.querySelector(".se-geo-here").addEventListener("click", () => {
        const none = () => say('<div class="se-hint">no fix — allow location for this site, or search an address</div>');
        if (!navigator.geolocation) {
          none();
          return;
        }
        navigator.geolocation.getCurrentPosition(({coords: coords}) => pick("Here", coords.latitude, coords.longitude, "this device’s current position"), none);
      });
    } else if (f.kind === "select") {
      wrap.addEventListener("change", () => {
        v[f.key] = wrap.value;
        if (f.onChange) f.onChange(v);
        if (f.rerender) renderSeSheet();
      });
    } else if (f.kind === "swatches") {
      wrap.addEventListener("click", e => {
        const btn = e.target.closest(".se-swatch");
        if (!btn) return;
        v[f.key] = btn.dataset.color;
        wrap.querySelectorAll(".se-swatch").forEach(b => b.classList.toggle("se-on", b === btn));
      });
    } else if (f.kind === "picks") {
      wrap.addEventListener("click", e => {
        const btn = e.target.closest("[data-pick]");
        if (!btn) return;
        Object.assign(v, f.options[btn.dataset.pick].set);
        renderSeSheet();
      });
    } else if (f.kind === "days") {
      wrap.addEventListener("click", e => {
        const btn = e.target.closest(".wd-toggle");
        if (!btn) return;
        const n = parseInt(btn.dataset.day);
        const at = v[f.key].indexOf(n);
        if (at === -1) v[f.key].push(n); else v[f.key].splice(at, 1);
        if (f.onChange) f.onChange(v);
        if (f.rerender) renderSeSheet(); else btn.classList.toggle("on", at === -1);
      });
    } else if (f.kind === "check") {
      wrap.addEventListener("click", () => {
        v[f.key] = !v[f.key];
        wrap.classList.toggle("on", v[f.key]);
        wrap.textContent = v[f.key] ? f.on : f.off;
        if (f.rerender) renderSeSheet();
      });
    } else if (f.kind === "weekly") {
      wrap.querySelectorAll(".se-wk-row").forEach(row => {
        const dow = row.dataset.dow;
        const read = () => ({
          start: row.querySelector(".se-wk-start").value,
          end: row.querySelector(".se-wk-end").value,
          offset: row.querySelector(".se-wk-off").classList.contains("on") ? 1 : 0
        });
        row.querySelectorAll("input").forEach(inp => inp.addEventListener("change", () => {
          v[f.key][dow] = read();
        }));
        row.querySelector(".se-wk-off").addEventListener("click", e => {
          e.currentTarget.classList.toggle("on");
          v[f.key][dow] = read();
        });
      });
    } else if (f.kind !== "static") {
      wrap.addEventListener("input", () => {
        v[f.key] = wrap.value;
        if (f.onInput) f.onInput(v);
      });
      if (f.kind === "text") wrap.addEventListener("keydown", e => {
        if (e.key === "Enter" && !e.isComposing) {
          e.preventDefault();
          submitSeSheet();
        }
      });
    }
  });
}

async function submitSeSheet() {
  const btn = document.querySelector("#se-sheet .se-save");
  if (btn.disabled) return;
  btn.disabled = true;
  const error = await SETTINGS_SHEETS[seSheet.kind].submit(seSheet.values, seSheet.item);
  if (error) seSheetRefuse(error); else await seSheetDone();
}

async function removeSeItem() {
  await SETTINGS_SHEETS[seSheet.kind].remove(seSheet.item);
  await seSheetDone();
}

async function seSheetDone() {
  const spec = SETTINGS_SHEETS[seSheet.kind];
  if (!spec.own) await refreshAfterSettingsWrite();
  const back = seSheet.returnTo;
  if (back) {
    await back();
    return;
  }
  if (spec.navigates) return;
  closeSeSheet();
  renderSettingsIndex();
}

function seLocationOptions(firstName, current) {
  return [ {
    value: "",
    name: firstName || "— none —"
  } ].concat((state.locations || []).filter(l => l.active !== 0 || String(l.id) === String(current)).map(l => ({
    value: l.id,
    name: l.name + (l.active === 0 ? " (paused)" : "")
  })));
}

function seFilingOptions(current) {
  return [ {
    value: "",
    name: "— nothing —"
  } ].concat((state.areas || []).filter(a => a.active || String(a.id) === String(current)).map(a => ({
    value: a.id,
    name: a.name + (a.active ? "" : " (paused)")
  })));
}

function seStateRow(hint) {
  return {
    key: "active",
    label: "State",
    kind: "check",
    on: "Active",
    off: "Paused",
    ...hint ? {
      hint: hint
    } : {}
  };
}

function seWhenRow(hint) {
  return {
    key: "effective",
    label: "Takes effect",
    kind: "date",
    hint: hint || "Blank: now. A date changes nothing until that day."
  };
}

function seWhenLabel(ymd) {
  if (!ymd) return "";
  const d = new Date(ymd + "T12:00:00");
  const today = wallDay();
  if (ymd === today) return "today";
  return d.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric"
  });
}

const BLOCK_FIELDS = {
  label: "Label",
  color: "Colour",
  day_of_week: "Day",
  start_time: "From",
  end_time: "To",
  area_id: "Area",
  location_id: "Location",
  active: "State",
  description: "Description",
  priority: "Priority",
  delete: "Deleted"
};

const BLOCK_PRIORITY_OPTIONS = [ {
  value: "",
  name: "— none —"
}, {
  value: "1",
  name: "1 — most important, can't be infringed"
}, {
  value: "2",
  name: "2"
}, {
  value: "3",
  name: "3 — least important, can be infringed"
} ];

function blockChangeValue(c) {
  if (c.field === "day_of_week") return weekdayName(c.new_value) || c.new_value;
  if (c.field === "active") return c.new_value ? "Active" : "Paused";
  if (c.field === "priority") return c.new_value ? `P${c.new_value}` : "none";
  if (c.field === "area_id") return areaName(c.new_value) || "—";
  if (c.field === "location_id") {
    return ((state.locations || []).find(l => String(l.id) === String(c.new_value)) || {}).name || "—";
  }
  if (c.field === "delete") return "gone";
  return String(c.new_value);
}

function blockGroupChanges(g) {
  const seen = new Set;
  const out = [];
  for (const row of g.rows) {
    for (const c of row.scheduled_changes || []) {
      const key = `${c.field}|${JSON.stringify(c.new_value)}|${c.effective_date}`;
      if (c.field !== "day_of_week" && seen.has(key)) continue;
      seen.add(key);
      out.push(c);
    }
  }
  return out;
}

async function scheduleBlockGroup(g, v) {
  const oldDays = [ ...g.days ].sort((a, b) => a - b);
  const newDays = [ ...v.days ].sort((a, b) => a - b);
  if (oldDays.length !== newDays.length) {
    return "Adding or dropping a day can't be dated yet — clear the date to save " + "the days now, or change only the times, place and state.";
  }
  const fields = {};
  if (v.label.trim() !== g.label) fields.label = v.label.trim();
  if (v.color !== g.color) fields.color = v.color;
  if (v.start !== g.start_time) fields.start_time = v.start;
  if (v.end !== g.end_time) fields.end_time = v.end;
  if (String(v.area || "") !== String(g.area_id || "")) fields.area_id = parseInt(v.area) || null;
  if (String(v.location || "") !== String(g.location_id || "")) fields.location_id = v.location || null;
  if (v.description.trim() !== (g.description || "")) fields.description = v.description.trim();
  if (String(v.priority || "") !== String(g.priority || "")) {
    fields.priority = v.priority ? Number(v.priority) : null;
  }
  const wasActive = g.rows.some(r => r.active);
  if (v.active !== wasActive) fields.active = v.active ? 1 : 0;
  const rowsByDay = Object.fromEntries(g.rows.map(r => [ r.day_of_week, r ]));
  const sends = [];
  oldDays.forEach((day, i) => {
    const row = rowsByDay[day];
    const body = {
      ...fields,
      effective_from: v.effective
    };
    if (newDays[i] !== day) body.day_of_week = newDays[i];
    if (Object.keys(body).length === 1) return;
    sends.push(apiSend(`/api/blocks/${row.id}`, "PATCH", body));
  });
  if (!sends.length) return "Nothing changed, so there is nothing to schedule.";
  const res = await Promise.all(sends);
  if (res.some(r => !r.ok)) return "Could not schedule that change.";
  toast(`${g.label} changes from ${seWhenLabel(v.effective)}`);
  return null;
}
