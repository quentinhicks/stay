const HORIZONS = [ {
  key: "projects",
  name: "Projects"
}, {
  key: "areas",
  name: "Areas of accountability"
}, {
  key: "goals",
  name: "Goals"
}, {
  key: "vision",
  name: "Vision"
}, {
  key: "purpose",
  name: "Purpose"
} ];

const HZ_DOC_KEYS = {
  areas: "horizon_areas",
  goals: "horizon_goals",
  purpose: "horizon_purpose"
};

const HZ_PLACEHOLDER = {
  areas: "The areas you keep up, and the standard each is held to. Start a line with ### for a heading, - for a list.",
  goals: "Your goals. Start a line with ### for a heading, - for a list.",
  purpose: "Anything you want to write here"
};

const hzView = {
  menuOpen: false
};

function horizonName(key) {
  return (HORIZONS.find(h => h.key === key) || HORIZONS[0]).name;
}

const hzMenu = stripMenu({
  pill: "hz-pill",
  menu: "hz-menu",
  title: "Which horizon — 1–5, or ← →",
  isOpen: () => hzView.menuOpen,
  setOpen: on => {
    hzView.menuOpen = on;
  },
  pillText: () => ({
    text: horizonName(mapView.horizon),
    narrowed: false
  }),
  sections: () => [ {
    html: HORIZONS.map(h => menuRowHtml(h.key === mapView.horizon, `data-hz-pick="${h.key}"`, h.name, true)).join("")
  } ],
  onChange: () => {},
  wire: (menu, stay) => menu.querySelectorAll("[data-hz-pick]").forEach(b => stay(b, () => setHorizon(b.dataset.hzPick)))
});

function setHorizon(key) {
  if (!HORIZONS.some(h => h.key === key)) return;
  flushOpenNotes();
  hzView.menuOpen = false;
  mapView.horizon = key;
  renderMap();
  document.getElementById("map-body").scrollTop = 0;
  syncRoute();
}

document.addEventListener("keydown", e => {
  const ov = document.getElementById("map-overlay");
  if (!ov || ov.classList.contains("hidden") || e.defaultPrevented) return;
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
  if (typingIn(e.target)) return;
  if (!noSurfaceOver() || mapView.tMode) return;
  const i = HORIZONS.findIndex(h => h.key === mapView.horizon);
  let to = -1;
  if (e.key === "ArrowRight") to = i + 1; else if (e.key === "ArrowLeft") to = i - 1; else if (/^[1-5]$/.test(e.key) && mapView.horizon !== "projects") to = +e.key - 1;
  if (to < 0 || to >= HORIZONS.length || to === i) return;
  e.preventDefault();
  setHorizon(HORIZONS[to].key);
});

async function saveSettingDoc(key, value, base) {
  state.settings = state.settings || {};
  const res = await apiSendData("/api/settings", "PATCH", {
    [key]: value || null,
    base: {
      [key]: base
    }
  });
  state.settings[key] = res.status === 409 ? res.data.body : value;
  return res;
}

function wireHorizonPurpose(el) {
  const key = HZ_DOC_KEYS.purpose;
  let timer = null, pending = false, undoPushed = false;
  const prev = (state.settings || {})[key] || "";
  const doc = docSaver(horizonName("purpose"), prev, (value, base) => saveSettingDoc(key, value, base));
  const flush = async () => {
    clearTimeout(timer);
    timer = null;
    if (!pending) return;
    pending = false;
    const value = el.textContent.trim();
    if (value === doc.stored()) return;
    if (!undoPushed) {
      undoPushed = true;
      pushUndo(`edited ${horizonName("purpose")}`, () => doc.undo(prev, async (was, base) => {
        const ok = undone(await saveSettingDoc(key, was, base));
        renderMap();
        return ok;
      }));
    }
    await doc.put(value);
  };
  el.addEventListener("input", () => {
    pending = true;
    clearTimeout(timer);
    timer = setTimeout(flush, NOTES_SAVE_MS);
  });
  el.addEventListener("blur", flush);
  el.addEventListener("paste", e => {
    e.preventDefault();
    const text = (e.clipboardData || window.clipboardData).getData("text/plain");
    document.execCommand("insertText", false, text.replace(/\s*\n\s*/g, " "));
  });
  el.addEventListener("keydown", e => {
    if (e.key === "Escape") {
      e.stopPropagation();
      el.blur();
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      el.blur();
    }
  });
  el.__flushNotes = flush;
  openNotes.push(el);
}

function visionSize() {
  const box = document.querySelector(".hz-photo");
  const w = box ? box.clientWidth : window.innerWidth, h = box ? box.clientHeight : window.innerHeight;
  return {
    w: 1920,
    h: Math.round(1920 * h / Math.max(1, w))
  };
}

async function visionSnapshot(name) {
  const blob = await fetch(`/vision/${encodeURIComponent(name)}`).then(r => r.ok ? r.blob() : null).catch(() => null);
  return blob && await readDataUrl(blob);
}

async function addVisionPhoto(file) {
  if (!file || !/^image\//.test(file.type)) {
    toast("That is not an image");
    return;
  }
  const prev = (state.vision || [])[0];
  const prevData = prev && await visionSnapshot(prev);
  const res = await apiSendData("/api/vision", "POST", {
    data: await fitPhoto(file, visionSize())
  });
  if (!res.ok) {
    toast(res.data.error || "Could not add that photo");
    return;
  }
  const name = res.data.name;
  pushUndo(prev ? "replaced the photo" : "added a photo", async () => {
    if (prevData) await apiSend("/api/vision", "POST", {
      data: prevData,
      name: prev
    }); else await apiSend(`/api/vision/${encodeURIComponent(name)}`, "DELETE");
    await refreshMap();
  });
  await refreshMap();
}

async function removeVisionPhoto(name) {
  const data = await visionSnapshot(name);
  const res = await apiSendData(`/api/vision/${encodeURIComponent(name)}`, "DELETE");
  if (!res.ok) {
    toast(res.data.error || "Could not remove that photo");
    return;
  }
  if (data) {
    pushUndo("removed the photo", async () => {
      await apiSend("/api/vision", "POST", {
        data: data,
        name: name
      });
      await refreshMap();
    });
  }
  await refreshMap();
}

function renderHorizon(body) {
  const h = mapView.horizon;
  const live = body.querySelector(`[data-hz="${h}"]`);
  if (live && live === document.activeElement) return;
  const key = HZ_DOC_KEYS[h];
  const saved = () => (state.settings || {})[key] || "";
  if (h === "purpose") {
    body.innerHTML = `<div class="hz-purpose"><div class="hz-doc hz-doc-purpose" contenteditable="true"\n      data-hz="${h}" data-ph="${escHtml(HZ_PLACEHOLDER[h])}" spellcheck="true"></div></div>`;
    const el = body.querySelector(".hz-doc");
    el.textContent = saved();
    wireHorizonPurpose(el);
    return;
  }
  if (key) {
    body.innerHTML = `<div class="mp-page hz-page"><div class="mp-main hz-main">${mdDocHtml(saved(), `data-hz="${h}"`, HZ_PLACEHOLDER[h])}</div></div>`;
    wireMdDoc(body, {
      name: horizonName(h),
      label: `edited ${horizonName(h)}`,
      saved: saved,
      save: (value, base) => saveSettingDoc(key, value, base),
      restore: async (prev, base) => {
        const ok = undone(await saveSettingDoc(key, prev, base));
        renderMap();
        return ok;
      }
    });
    return;
  }
  const photo = (state.vision || [])[0];
  body.innerHTML = `<div class="hz-vision">${photo ? `<div class="hz-photo" data-photo="${escHtml(photo)}" title="Right-click or hold to replace or remove">\n        <img src="/vision/${encodeURIComponent(photo)}" alt=""></div>` : `<button class="hz-photo hz-slot"></button>`}\n    <input type="file" accept="image/*" class="hidden" id="hz-file">\n  </div>`;
  const frame = body.querySelector(".hz-photo");
  if (!photo) {
    const size = visionSize();
    frame.textContent = `${TOUCH ? "Tap to add a" : "Drop a"} ${size.w} × ${size.h} photo`;
  }
  const file = body.querySelector("#hz-file");
  file.addEventListener("change", () => {
    if (file.files[0]) addVisionPhoto(file.files[0]);
    file.value = "";
  });
  if (!photo) frame.addEventListener("click", () => file.click());
  frame.addEventListener("dragover", e => {
    e.preventDefault();
    frame.classList.add("hz-slot-over");
  });
  frame.addEventListener("dragleave", () => frame.classList.remove("hz-slot-over"));
  frame.addEventListener("drop", e => {
    e.preventDefault();
    frame.classList.remove("hz-slot-over");
    const f = e.dataTransfer.files[0];
    if (f) addVisionPhoto(f);
  });
  if (photo) {
    frame.addEventListener("contextmenu", e => {
      e.preventDefault();
      openObjectMenu(e.clientX, e.clientY, "vision", photo, [ {
        label: "Replace photo…",
        run: () => file.click()
      }, {
        label: "Remove photo",
        danger: true,
        run: () => removeVisionPhoto(photo)
      } ]);
    });
  }
}
