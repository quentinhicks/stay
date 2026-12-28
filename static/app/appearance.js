applyTheme(storedTheme());

document.addEventListener("privacychange", () => paintPrivacyEye());

function paintPrivacyEye() {
  const eg = document.getElementById("eg-panel-btn");
  if (!eg) return;
  eg.innerHTML = panelEyeSvg(privacyOn());
  eg.title = privacyEyeTitle();
  eg.classList.toggle("eg-priv-on", privacyOn());
}

function privacyEyeTitle() {
  return `${privacyOn() ? "Privacy mode — on" : "Privacy mode"} (Ctrl+Alt+P)` + ` · right-click or long-press for ${window.pywebview ? "the NOW panel" : "NOW"}`;
}

async function togglePrivacy() {
  const on = !privacyOn();
  setPrivacy(on);
  if (window.pywebview) {
    if (window.pywebview.api && window.pywebview.api.set_privacy) {
      await window.pywebview.api.set_privacy(on);
    } else {
      await apiSend("/api/panel/privacy", "POST", {
        on: on
      });
    }
  }
  toast(on ? `Privacy mode on${TOUCH ? "" : " · Ctrl+Alt+P"}` : "Privacy mode off");
}

function initThemeToggle() {
  applyTheme(storedTheme());
  document.getElementById("theme-toggle").addEventListener("click", async () => {
    const theme = document.documentElement.classList.contains("theme-light") ? "dark" : "light";
    applyTheme(theme);
    localStorage.setItem("theme", theme);
    state.settings = await apiSend("/api/settings", "PATCH", {
      theme: theme
    }).then(r => r.json());
  });
}

function panelEyeSvg(hidden) {
  return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none"\n    stroke="currentColor" stroke-width="2">${hidden ? `\n    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/>\n    <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/>\n    <line x1="1" y1="1" x2="23" y2="23"/>` : `\n    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>`}\n  </svg>`;
}

function paintPanelToggle(hidden) {
  const label = document.getElementById("panel-toggle-label");
  if (!label) return;
  label.textContent = hidden ? "Panel off" : "Panel";
  document.getElementById("panel-icon-on").classList.toggle("hidden", hidden);
  document.getElementById("panel-icon-off").classList.toggle("hidden", !hidden);
}

async function togglePanel() {
  let hidden;
  if (window.pywebview && window.pywebview.api && window.pywebview.api.toggle_panel) {
    hidden = await window.pywebview.api.toggle_panel();
  } else {
    const res = await apiSend("/api/panel/toggle", "POST").then(r => r.json());
    hidden = res.hidden;
  }
  state.settings.panel_hidden = hidden ? "1" : "0";
  paintPanelToggle(hidden);
}

function currentTimezone() {
  return state.settings.timezone || (Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
}

async function initTimezone() {
  const sel = document.getElementById("tz-select");
  if (!sel) return;
  const zones = await apiGet("/api/timezones", []);
  const current = currentTimezone();
  if (current && !zones.includes(current)) zones.push(current);
  sel.innerHTML = zones.map(z => `<option value="${escHtml(z)}"${z === current ? " selected" : ""}>${escHtml(z)}</option>`).join("");
  sel.addEventListener("change", async () => {
    sel.disabled = true;
    state.settings = await apiSend("/api/settings", "PATCH", {
      timezone: sel.value
    }).then(r => r.json());
    toast(`Timezone → ${sel.value}. Re-reading the calendar…`);
    setTimeout(async () => {
      await loadAll();
      await refreshEngage();
      sel.disabled = false;
      toast("Day re-shifted to " + sel.value);
    }, 3e3);
  });
}

function initPanelToggle() {
  document.getElementById("panel-toggle").addEventListener("click", togglePanel);
  document.getElementById("notice-toggle").addEventListener("click", async () => {
    const res = await apiSendData("/api/settings", "PATCH", {
      block_notice: state.settings.block_notice === "0" ? "1" : "0"
    });
    if (!res.ok) {
      toast("Could not switch it");
      return;
    }
    state.settings = res.data;
    paintNoticeToggle();
  });
}

function paintNoticeToggle() {
  const on = state.settings.block_notice !== "0", b = document.getElementById("notice-toggle");
  b.textContent = on ? "On" : "Off";
  b.setAttribute("aria-checked", on);
}
