const MD_EMOJI = {
  smile: "😄",
  smiley: "😃",
  grin: "😁",
  joy: "😂",
  wink: "😉",
  blush: "😊",
  thinking: "🤔",
  cry: "😢",
  sob: "😭",
  angry: "😠",
  heart: "❤️",
  thumbsup: "👍",
  "+1": "👍",
  thumbsdown: "👎",
  "-1": "👎",
  clap: "👏",
  wave: "👋",
  pray: "🙏",
  muscle: "💪",
  ok_hand: "👌",
  point_right: "👉",
  eyes: "👀",
  fire: "🔥",
  star: "⭐",
  sparkles: "✨",
  tada: "🎉",
  rocket: "🚀",
  bulb: "💡",
  zap: "⚡",
  warning: "⚠️",
  x: "❌",
  white_check_mark: "✅",
  heavy_check_mark: "✔️",
  question: "❓",
  exclamation: "❗",
  hourglass: "⌛",
  calendar: "📅",
  memo: "📝",
  books: "📚",
  pushpin: "📌",
  link: "🔗",
  lock: "🔒",
  moneybag: "💰",
  coffee: "☕",
  sunny: "☀️",
  moon: "🌙",
  arrow_right: "➡️",
  arrow_left: "⬅️",
  100: "💯"
};

const MD_TABLE_RULE = /^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?$/;

const mdSlug = s => String(s).toLowerCase().replace(/<[^>]*>/g, "").replace(/&\w+;/g, "").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");

const mdUrl = u => /^(https?:\/\/|mailto:)/i.test(u);

function mdInline(src, notes) {
  const keep = [];
  const hold = html => `\0${keep.push(html) - 1}\0`;
  const deco = s => escHtml(s).replace(/\*\*\*(?=\S)([\s\S]*?\S)\*\*\*/g, "<strong><em>$1</em></strong>").replace(/(^|[^\w])___(?=\S)([\s\S]*?\S)___(?!\w)/g, "$1<strong><em>$2</em></strong>").replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, "<strong>$1</strong>").replace(/(^|[^\w])__(?=\S)([\s\S]*?\S)__(?!\w)/g, "$1<strong>$2</strong>").replace(/\*(?=\S)([^*]*?\S)\*/g, "<em>$1</em>").replace(/(^|[^\w])_(?=\S)([^_]*?\S)_(?!\w)/g, "$1<em>$2</em>").replace(/~~(?=\S)([^~]*?\S)~~/g, "<del>$1</del>").replace(/==(?=\S)([^=]*?\S)==/g, "<mark>$1</mark>").replace(/~([^~\s]+)~/g, "<sub>$1</sub>").replace(/\^([^^\s]+)\^/g, "<sup>$1</sup>").replace(/:([\w+-]+):/g, (m, k) => MD_EMOJI[k] || m);
  const title = t => t ? ` title="${escHtml(t)}"` : "";
  const link = (text, url, tip) => url.startsWith("#") ? hold(`<a class="md-jump" data-md-jump="${escHtml(mdSlug(url.slice(1)))}"${title(tip)}>${deco(text)}</a>`) : hold(`<a href="${escHtml(url)}" target="_blank" rel="noopener"${title(tip)}>${deco(text)}</a>`);
  let t = String(src).replace(/\u0000/g, "").replace(/\\([\\`*_{}[\]()#+\-.!|~=^:<>])/g, (m, c) => hold(escHtml(c))).replace(/`([^`]+)`/g, (m, c) => hold(`<code>${escHtml(c)}</code>`)).replace(/!\[([^\]]*)\]\(((?:https?:\/\/|\/)[^)\s]+)(?:\s+"([^"]*)")?\)/g, (m, alt, url, tip) => hold(`<img src="${escHtml(url)}" alt="${escHtml(alt)}"${title(tip)}>`)).replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, (m, text, url, tip) => mdUrl(url) || url.startsWith("#") ? link(text, url, tip) : m).replace(/<((?:https?:\/\/|mailto:)[^>\s]+)>/g, (m, url) => link(url, url)).replace(/\bhttps?:\/\/[^\s<\u0000]*[^\s<\u0000.,;:!?'")\]]/g, url => link(url, url));
  if (notes) {
    t = t.replace(/\[\^([^\]\s]+)\]/g, (m, id) => {
      if (!(id in notes.text)) return m;
      const first = !notes.order.includes(id);
      if (first) notes.order.push(id);
      const n = notes.order.indexOf(id) + 1, key = mdSlug(id);
      return hold(`<sup class="md-fnref"${first ? ` id="md-fnref-${key}"` : ""}><a data-md-jump="fn-${key}">${n}</a></sup>`);
    });
  }
  let html = deco(t);
  while (html.includes("\0")) html = html.replace(/\u0000(\d+)\u0000/g, (m, n) => keep[n]);
  return html;
}

function mdHtml(src) {
  const notes = {
    order: [],
    text: {}
  };
  const lines = [];
  let fenced = null;
  for (const raw of String(src).replace(/\r\n?/g, "\n").split("\n")) {
    const f = raw.match(/^(```|~~~)/);
    const wasFenced = fenced;
    if (f) fenced = fenced ? raw.startsWith(fenced) ? null : fenced : f[1];
    const fn = !wasFenced && !f && raw.match(/^\[\^([^\]\s]+)\]: ?(.*)/);
    if (fn) notes.text[fn[1]] = fn[2]; else lines.push(raw);
  }
  const inline = s => mdInline(s, notes);
  const out = [ mdBlocks(lines, inline) ];
  if (notes.order.length) {
    const items = [];
    for (let k = 0; k < notes.order.length; k++) {
      const id = notes.order[k], key = mdSlug(id);
      items.push(`<li id="md-fn-${key}">${inline(notes.text[id])} <a class="md-fnback" data-md-jump="fnref-${key}">↩</a></li>`);
    }
    out.push(`<section class="md-footnotes"><ol>${items.join("")}</ol></section>`);
  }
  return out.join("");
}

const MD_ITEM = /^(\s*)(?:[-*+]|(\d+)[.)]) +(?:\[([ xX])\] +)?(.*)$/;

function mdBlocks(lines, inline) {
  const cells = row => row.trim().replace(/^\|/, "").replace(/(^|[^\\])\|$/, "$1").split(/(?<!\\)\|/).map(c => c.trim());
  const out = [];
  const lists = [];
  let gap = false;
  const closeLists = () => {
    while (lists.length) out.push(`</li></${lists.pop().kind}>`);
  };
  const indentOf = ws => ws.replace(/\t/g, "    ").length;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trimEnd(), next = (lines[i + 1] || "").trim();
    const fence = line.match(/^(```|~~~)\s*([\w+#.-]*)/);
    if (fence) {
      closeLists();
      const code = [];
      while (++i < lines.length && !lines[i].startsWith(fence[1])) code.push(lines[i]);
      const lang = fence[2] ? ` class="language-${escHtml(fence[2])}"` : "";
      out.push(`<pre><code${lang}>${escHtml(code.join("\n"))}</code></pre>`);
      continue;
    }
    if (/^ {0,3}>/.test(line)) {
      closeLists();
      const inner = [];
      for (;i < lines.length && /^ {0,3}>/.test(lines[i]); i++) inner.push(lines[i].replace(/^ {0,3}> ?/, ""));
      i--;
      out.push(`<blockquote>${mdBlocks(inner, inline)}</blockquote>`);
      continue;
    }
    if (line.includes("|") && next.includes("|") && MD_TABLE_RULE.test(next)) {
      closeLists();
      const align = cells(next).map(c => /^:-+:$/.test(c) ? "center" : /-:$/.test(c) ? "right" : /^:/.test(c) ? "left" : "");
      const row = (r, tag) => `<tr>${cells(r).map((c, k) => `<${tag}${align[k] ? ` style="text-align:${align[k]}"` : ""}>${inline(c)}</${tag}>`).join("")}</tr>`;
      const rows = [];
      for (i += 2; i < lines.length && lines[i].includes("|") && lines[i].trim(); i++) rows.push(row(lines[i], "td"));
      i--;
      out.push(`<div class="md-table"><table><thead>${row(line, "th")}</thead><tbody>${rows.join("")}</tbody></table></div>`);
      continue;
    }
    if (line.trim() && /^: /.test(next) && !MD_ITEM.test(line) && !/^#/.test(line)) {
      closeLists();
      out.push("<dl>");
      for (;i < lines.length && lines[i].trim(); i++) {
        const dd = lines[i].match(/^: +(.*)/);
        out.push(dd ? `<dd>${inline(dd[1])}</dd>` : `<dt>${inline(lines[i].trim())}</dt>`);
      }
      out.push("</dl>");
      continue;
    }
    const h = line.match(/^(#{1,6}) +(.*?)(?: +#+)?(?: +\{#([\w-]+)\})?$/);
    if (h) {
      closeLists();
      const body = inline(h[2]), n = h[1].length;
      out.push(`<h${n} id="md-${mdSlug(h[3] || body)}">${body}</h${n}>`);
      continue;
    }
    if (/^ {0,3}(-{3,}|\*{3,}|_{3,})$/.test(line)) {
      closeLists();
      out.push("<hr>");
      continue;
    }
    const item = line.match(MD_ITEM);
    if (item) {
      const n = indentOf(item[1]), kind = item[2] ? "ol" : "ul";
      while (lists.length && lists[lists.length - 1].indent > n) out.push(`</li></${lists.pop().kind}>`);
      const top = lists[lists.length - 1];
      if (top && top.indent === n && top.kind === kind) out.push("</li>"); else {
        if (top && top.indent === n) out.push(`</li></${lists.pop().kind}>`);
        const from = kind === "ol" && parseInt(item[2]) !== 1 ? ` start="${parseInt(item[2])}"` : "";
        out.push(`<${kind}${from}>`);
        lists.push({
          indent: n,
          kind: kind
        });
      }
      out.push(item[3] === undefined ? `<li>${inline(item[4])}` : `<li class="md-task${item[3] === " " ? "" : " md-done"}"><span class="md-box">${item[3] === " " ? "" : "✓"}</span>${inline(item[4])}`);
      gap = false;
      continue;
    }
    if (!line.trim()) {
      let k = i + 1;
      while (k < lines.length && !lines[k].trim()) k++;
      if (lists.length && k < lines.length && (MD_ITEM.test(lines[k]) || /^\s+\S/.test(lines[k]))) gap = true; else closeLists();
      continue;
    }
    if (lists.length && /^\s/.test(line)) {
      out.push(gap ? `<p>${inline(line.trim())}</p>` : `<br>${inline(line.trim())}`);
      gap = false;
      continue;
    }
    closeLists();
    out.push(`<p>${inline(line)}</p>`);
  }
  closeLists();
  return out.join("");
}

function mdhInline(esc) {
  return esc.split(/(`[^`\n]+`)/g).map(seg => {
    if (/^`[^`\n]+`$/.test(seg)) return `<span class="mdh-code">${seg}</span>`;
    return seg.replace(/(\\[\\`*_{}[\]()#+\-.!|~=^:])|(\*\*[^*\n]+\*\*|__[^_\n]+__)|(~~[^~\n]+~~)|(==[^=\n]+==)|(\*[^*\n]+\*)|(\b_[^_\n]+_\b)|(!?\[[^\]\n]*\]\([^)\n]*\))|(\[\^[^\]\s]+\])|(https?:\/\/(?:(?!&[lg]t;)\S)*[^\s.,;:!?)&])|(~[^~\s]+~|\^[^^\s]+\^)|(:[a-z_+-][\w+-]*:)/g, (m, escaped, bold, strike, mark, star, under, link, fnref, url, script, emoji) => {
      if (bold) return `<span class="mdh-bold">${m}</span>`;
      if (strike) return `<span class="mdh-strike">${m}</span>`;
      if (mark) return `<span class="mdh-mark">${m}</span>`;
      if (star || under) return `<span class="mdh-italic">${m}</span>`;
      if (link || fnref || url) return `<span class="mdh-link">${m}</span>`;
      return `<span class="mdh-marker">${m}</span>`;
    });
  }).join("");
}

function mdHighlight(text) {
  if (text.endsWith("\n")) text += " ";
  const out = [];
  let fence = null;
  for (const line of text.split("\n")) {
    const esc = escHtml(line);
    const f = line.match(/^(```|~~~)/);
    if (fence || f) {
      if (f) fence = fence ? f[1] === fence ? null : fence : f[1];
      out.push(`<span class="mdh-codeblock">${esc}</span>`);
    } else if (/^#{1,6}(\s|$)/.test(line)) {
      out.push(`<span class="mdh-heading">${mdhInline(esc)}</span>`);
    } else if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      out.push(`<span class="mdh-marker">${esc}</span>`);
    } else if (/^\s*\|/.test(line) || MD_TABLE_RULE.test(line.trim())) {
      out.push(/^[\s|:-]+$/.test(line) ? `<span class="mdh-marker">${esc}</span>` : esc.split("|").map(mdhInline).join('<span class="mdh-marker">|</span>'));
    } else if (/^(\[\^[^\]\s]+\]:|: )/.test(line)) {
      const m = line.match(/^(\[\^[^\]\s]+\]:|: )/)[0];
      out.push(`<span class="mdh-marker">${escHtml(m)}</span>` + mdhInline(escHtml(line.slice(m.length))));
    } else if (/^\s*>/.test(line)) {
      const m = line.match(/^\s*(>\s?)+/)[0];
      out.push(`<span class="mdh-marker">${escHtml(m)}</span><span class="mdh-quote">${mdhInline(escHtml(line.slice(m.length)))}</span>`);
    } else {
      const m = line.match(/^(\s*)([-*+]|\d+[.)])( \[[ xX]\])?(\s)/);
      out.push(m ? `<span class="mdh-marker">${escHtml(m[0])}</span>` + mdhInline(escHtml(line.slice(m[0].length))) : mdhInline(esc));
    }
  }
  return out.join("\n");
}

function mdFieldHtml(cls, attrs, value, placeholder) {
  return `<div class="md-field"><textarea class="${cls}" ${attrs || ""}${/\bspellcheck=/.test(attrs || "") ? "" : ' spellcheck="true"'}\n    placeholder="${escHtml(placeholder || "Write in markdown…")}">${escHtml(value || "")}</textarea></div>`;
}

const MD_FIELD_COPY = [ "fontFamily", "fontSize", "fontWeight", "fontStyle", "fontVariantLigatures", "lineHeight", "letterSpacing", "wordSpacing", "tabSize", "textIndent", "whiteSpace", "overflowWrap", "wordBreak", "marginTop", "marginLeft", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth" ];

function paintMdField(ta) {
  const hl = ta.__mdHl;
  if (!hl) return;
  const cs = getComputedStyle(ta);
  MD_FIELD_COPY.forEach(p => {
    hl.style[p] = cs[p];
  });
  hl.style.width = ta.clientWidth + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth) + "px";
  hl.style.height = ta.offsetHeight + "px";
  hl.innerHTML = (ta.__mdHlFn || mdHighlight)(ta.value);
  hl.scrollTop = ta.scrollTop;
}

const mdFieldSizes = new ResizeObserver(entries => entries.forEach(en => {
  if (en.target.isConnected) paintMdField(en.target); else mdFieldSizes.unobserve(en.target);
}));

function wireMdField(ta, opts) {
  if (!ta || ta.__mdHl || !ta.parentElement || !ta.parentElement.classList.contains("md-field")) return;
  ta.__mdHlFn = opts && opts.highlight || null;
  const hl = document.createElement("div");
  hl.className = "md-hl";
  hl.setAttribute("aria-hidden", "true");
  ta.parentElement.append(hl);
  ta.parentElement.classList.add("md-live");
  ta.__mdHl = hl;
  ta.addEventListener("input", () => paintMdField(ta));
  ta.addEventListener("scroll", () => {
    hl.scrollTop = ta.scrollTop;
  });
  mdFieldSizes.observe(ta);
  if (!opts || opts.shortcuts !== false) wireMdShortcuts(ta);
  paintMdField(ta);
}

function mdDocHtml(body, attrs, placeholder) {
  const has = !!String(body || "").trim();
  return `<div class="md-doc-view md${has ? "" : " hidden"}" title="Double-click to write" tabindex="-1">${mdHtml(body || "")}</div>\n    ${mdFieldHtml(`md-doc${has ? " hidden" : ""}`, `${attrs || ""} data-grow="full"`, body, placeholder)}`;
}

function docSaver(name, first, send) {
  let stored = first, kept = null, tail = Promise.resolve();
  const tried = [];
  const put = async value => {
    if (kept) {
      const r = await apiSendData(`/api/ref/lists/${kept}`, "PATCH", {
        body: value
      });
      if (!r.ok) toast(r.data.error || "Not saved");
      return;
    }
    if (value === stored) return;
    let res = await send(value, stored);
    if (res.status === 409 && tried.includes(res.data.body)) res = await send(value, res.data.body);
    if (res.ok) {
      stored = value;
      return;
    }
    tried.push(value);
    if (res.status !== 409) {
      toast(res.data.error || "Not saved");
      return;
    }
    const own = `${name} (other version)`;
    const made = await apiSendData("/api/ref/lists", "POST", {
      name: own,
      kind: "doc",
      body: value
    });
    if (!made.ok) {
      toast(made.data.error || "Not saved");
      return;
    }
    kept = made.data.id;
    toast(`“${name}” was changed on another device. What you write here is kept in Lists as “${own}”.`);
  };
  return {
    put: value => tail = tail.catch(() => {}).then(() => put(value)),
    stored: () => stored,
    undo: async (prev, restore) => {
      const ok = await restore(prev, stored);
      if (ok !== false && !kept) stored = prev;
      return ok;
    }
  };
}

function undone(res) {
  if (!res.ok) toast(res.status === 409 ? "Changed on another device since, so it was not undone" : res.data.error || "Not undone");
  return res.ok;
}

function wireMdDoc(scope, {name: name, label: label, saved: saved, save: save, restore: restore}) {
  const ta = scope.querySelector("textarea.md-doc");
  const view = scope.querySelector(".md-doc-view");
  let undoPushed = false;
  const before = saved();
  const doc = docSaver(name, before, save);
  wireMdField(ta);
  wireNotesAutosave(ta, async value => {
    if (value === doc.stored()) return;
    if (!undoPushed) {
      undoPushed = true;
      pushUndo(label, () => doc.undo(before, restore));
    }
    await doc.put(value);
  });
  const write = e => {
    if (!ta.classList.contains("hidden")) return;
    if (e && e.target.closest("a")) return;
    view.classList.add("hidden");
    ta.classList.remove("hidden");
    autoGrowNotes(ta);
    paintMdField(ta);
    ta.focus();
  };
  view.addEventListener("dblclick", write);
  view.addEventListener("click", e => {
    const jump = e.target.closest("[data-md-jump]");
    if (jump) {
      const to = view.querySelector(`[id="md-${jump.dataset.mdJump}"]`);
      if (to) to.scrollIntoView({
        block: "center",
        behavior: "smooth"
      });
      return;
    }
    if (e.detail >= 2 || pickByFinger && !justLongPressed() && !String(window.getSelection())) write(e);
  });
  ta.addEventListener("keydown", e => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      ta.blur();
    }
  });
  let uploading = 0;
  const addImages = async (e, list) => {
    const files = [ ...list || [] ].filter(f => f.type.startsWith("image/") || /\.hei[cf]$/i.test(f.name));
    if (!files.length) return;
    e.preventDefault();
    const reading = ta.classList.contains("hidden") || document.activeElement !== ta;
    uploading++;
    const links = [];
    try {
      for (const f of files) {
        const data = await fitPhoto(f, {
          max: 1920,
          keep: true
        });
        const res = data && /^data:image\/(jpeg|png|webp|gif);/.test(data) ? await apiSendData("/api/doc-images", "POST", {
          data: data
        }).catch(() => ({})) : null;
        if (res && res.ok && res.data.url) links.push(`![](${res.data.url})`); else toast(res ? res.data && res.data.error || "The image was not saved" : `${f.name || "That image"} can't be read — use a JPEG, PNG, WebP or GIF`);
      }
    } finally {
      uploading--;
    }
    if (!links.length) return;
    if (!ta.isConnected) {
      const was = saved();
      pushUndo(label, () => doc.undo(was, restore));
      await doc.put([ was.trimEnd(), ...links ].filter(Boolean).join("\n\n"));
      await refreshVisible();
      return;
    }
    write();
    ta.focus();
    if (reading) {
      const end = ta.value.trimEnd();
      ta.setSelectionRange(end.length, ta.value.length);
      document.execCommand("insertText", false, (end ? "\n\n" : "") + links.join("\n\n") + "\n");
      ta.blur();
      view.scrollIntoView({
        block: "end"
      });
    } else document.execCommand("insertText", false, links.join("\n"));
  };
  [ ta, view ].forEach(el => {
    el.addEventListener("paste", e => addImages(e, e.clipboardData && e.clipboardData.files));
    el.addEventListener("dragover", e => {
      if (e.dataTransfer && [ ...e.dataTransfer.types ].includes("Files")) e.preventDefault();
    });
    el.addEventListener("drop", e => addImages(e, e.dataTransfer && e.dataTransfer.files));
  });
  const pick = scope.querySelector("[data-md-photo]");
  if (pick) pick.addEventListener("change", async e => {
    const files = [ ...pick.files ];
    pick.value = "";
    await addImages(e, files);
  });
  ta.addEventListener("blur", async () => {
    await ta.__flushNotes();
    if (uploading) return;
    if (!ta.value.trim()) return;
    view.innerHTML = mdHtml(ta.value);
    ta.classList.add("hidden");
    view.classList.remove("hidden");
  });
}

const LOG_PAIRS = {
  "*": "*",
  _: "_",
  "`": "`",
  "~": "~",
  "(": ")",
  "[": "]",
  "{": "}",
  '"': '"',
  "'": "'"
};

const LOG_WORD = /[\p{L}\p{N}_]/u;

function logEdit(ta, start, end, text, selStart, selEnd) {
  if (!text && start === end) return;
  ta.setSelectionRange(start, end);
  if (text) document.execCommand("insertText", false, text); else document.execCommand("delete");
  if (selStart != null) ta.setSelectionRange(selStart, selEnd == null ? selStart : selEnd);
}

function logLineStart(v, pos) {
  return pos <= 0 ? 0 : v.lastIndexOf("\n", pos - 1) + 1;
}

function logLineEnd(v, pos) {
  const i = v.indexOf("\n", pos);
  return i === -1 ? v.length : i;
}

function logWordAt(v, pos) {
  let s = pos, e = pos;
  while (s > 0 && LOG_WORD.test(v[s - 1])) s--;
  while (e < v.length && LOG_WORD.test(v[e])) e++;
  return [ s, e ];
}

function logWrap(ta, left, right) {
  const v = ta.value;
  let s = ta.selectionStart, e = ta.selectionEnd;
  if (s === e) [s, e] = logWordAt(v, s);
  const sel = v.slice(s, e);
  const doubled = left === "*" && sel.startsWith("**") && sel.endsWith("**");
  if (!doubled && sel.length >= left.length + right.length && sel.startsWith(left) && sel.endsWith(right)) {
    const inner = sel.slice(left.length, sel.length - right.length);
    logEdit(ta, s, e, inner, s, s + inner.length);
    return;
  }
  if (v.slice(s - left.length, s) === left && v.slice(e, e + right.length) === right && !(left === "*" && v.slice(s - 2, s) === "**")) {
    const ns = s - left.length;
    logEdit(ta, ns, e + right.length, sel, ns, ns + sel.length);
    return;
  }
  logEdit(ta, s, e, left + sel + right, s + left.length, s + left.length + sel.length);
}

function logMapLines(ta, fn) {
  const v = ta.value;
  const caret = ta.selectionStart, caretEnd = ta.selectionEnd;
  const s = logLineStart(v, caret);
  const e = logLineEnd(v, caretEnd);
  const before = v.slice(s, e);
  const lines = before.split("\n");
  const after = lines.map(fn).join("\n");
  if (after === before) return;
  if (caret === caretEnd) {
    const d = after.split("\n")[0].length - lines[0].length;
    logEdit(ta, s, e, after, Math.max(s, caret + d));
  } else {
    logEdit(ta, s, e, after, s, s + after.length);
  }
}

function logHeading(ta, level) {
  logMapLines(ta, line => {
    const indent = line.match(/^\s*/)[0];
    const rest = line.slice(indent.length);
    const m = rest.match(/^(#{1,6})\s+/);
    const bare = m ? rest.slice(m[0].length) : rest;
    if (!level || m && m[1].length === level) return indent + bare;
    return indent + "#".repeat(level) + " " + bare;
  });
}

function logBlockToggle(ta, kind) {
  const v = ta.value;
  const s = logLineStart(v, ta.selectionStart);
  const e = logLineEnd(v, ta.selectionEnd);
  const lines = v.slice(s, e).split("\n");
  const re = kind === "quote" ? /^\s*>\s?/ : kind === "ordered" ? /^\s*\d+\.\s+/ : /^\s*[-*+]\s+/;
  const all = lines.every(l => !l.trim() || re.test(l));
  let n = 0;
  logMapLines(ta, line => {
    const indent = line.match(/^\s*/)[0];
    const rest = line.slice(indent.length);
    if (kind === "quote") {
      return all ? indent + rest.replace(/^>\s?/, "") : indent + "> " + rest;
    }
    const bare = rest.replace(/^([-*+]|\d+\.)\s+/, "");
    if (all) return indent + bare;
    if (!line.trim()) return line;
    n++;
    return indent + (kind === "ordered" ? n + ". " : "- ") + bare;
  });
}

function logCheckbox(ta) {
  logMapLines(ta, line => {
    const indent = line.match(/^\s*/)[0];
    const rest = line.slice(indent.length);
    const m = rest.match(/^([-*+]|\d+\.)\s+(\[([ xX])\]\s+)?/);
    if (m && m[2]) {
      return indent + m[1] + " [" + (m[3] === " " ? "x" : " ") + "] " + rest.slice(m[0].length);
    }
    if (m) return indent + m[1] + " [ ] " + rest.slice(m[0].length);
    return indent + "- [ ] " + rest;
  });
}

function logEnter(ta) {
  const v = ta.value;
  const pos = ta.selectionStart;
  if (pos !== ta.selectionEnd) return false;
  const s = logLineStart(v, pos);
  const line = v.slice(s, pos);
  const m = line.match(/^(\s*)(>\s?|([-*+])\s+(\[[ xX]\]\s+)?|(\d+)\.\s+(\[[ xX]\]\s+)?)/);
  if (!m) return false;
  if (line.length === m[0].length && !v.slice(pos, logLineEnd(v, pos)).trim()) {
    logEdit(ta, s, pos, "", s);
    return true;
  }
  const marker = m[5] ? parseInt(m[5]) + 1 + ". " + (m[6] ? "[ ] " : "") : m[3] ? m[3] + " " + (m[4] ? "[ ] " : "") : "> ";
  const ins = "\n" + m[1] + marker;
  logEdit(ta, pos, pos, ins, pos + ins.length);
  return true;
}

function logIndent(ta, out) {
  const v = ta.value;
  const multi = ta.selectionStart !== ta.selectionEnd && v.slice(ta.selectionStart, ta.selectionEnd).includes("\n");
  const line = v.slice(logLineStart(v, ta.selectionStart), logLineEnd(v, ta.selectionStart));
  const onList = /^\s*([-*+]|\d+\.)\s/.test(line) || /^\s*>/.test(line);
  if (!out && !multi && !onList) {
    document.execCommand("insertText", false, "  ");
    return;
  }
  logMapLines(ta, l => out ? l.replace(/^ {1,2}/, "") : l.trim() ? "  " + l : l);
}

function logMoveLines(ta, dir) {
  const v = ta.value;
  const s = logLineStart(v, ta.selectionStart);
  const e = logLineEnd(v, ta.selectionEnd);
  const block = v.slice(s, e);
  if (dir < 0) {
    if (s === 0) return;
    const ps = logLineStart(v, s - 1);
    const text = block + "\n" + v.slice(ps, s - 1);
    logEdit(ta, ps, e, text, ps, ps + block.length);
  } else {
    if (e >= v.length) return;
    const ne = logLineEnd(v, e + 1);
    const next = v.slice(e + 1, ne);
    const text = next + "\n" + block;
    logEdit(ta, s, ne, text, s + next.length + 1, s + next.length + 1 + block.length);
  }
}

function logDuplicateLines(ta) {
  const v = ta.value;
  const s = logLineStart(v, ta.selectionStart);
  const e = logLineEnd(v, ta.selectionEnd);
  const block = v.slice(s, e);
  logEdit(ta, e, e, "\n" + block, e + 1, e + 1 + block.length);
}

function logDeleteLines(ta) {
  const v = ta.value;
  const s = logLineStart(v, ta.selectionStart);
  let e = logLineEnd(v, ta.selectionEnd);
  if (e < v.length) e++; else if (s > 0) {
    logEdit(ta, s - 1, e, "", s - 1);
    return;
  }
  logEdit(ta, s, e, "", s);
}

function logLink(ta) {
  const v = ta.value;
  let s = ta.selectionStart, e = ta.selectionEnd;
  if (s === e) [s, e] = logWordAt(v, s);
  const sel = v.slice(s, e);
  if (/^(https?:\/\/|mailto:|www\.)\S*$/.test(sel)) {
    logEdit(ta, s, e, `[](${sel})`, s + 1);
  } else {
    const out = `[${sel}]()`;
    logEdit(ta, s, e, out, s + out.length - 1);
  }
}

function logKeydown(e) {
  const ta = e.currentTarget;
  const mod = e.metaKey || e.ctrlKey;
  const k = e.key;
  if (!mod && !e.altKey && LOG_PAIRS[k] && ta.selectionStart !== ta.selectionEnd) {
    e.preventDefault();
    logWrap(ta, k, LOG_PAIRS[k]);
    return;
  }
  if (k === "Tab") {
    e.preventDefault();
    logIndent(ta, e.shiftKey);
    return;
  }
  if (k === "Enter" && mod) {
    e.preventDefault();
    logCheckbox(ta);
    return;
  }
  if (k === "Enter" && !e.shiftKey && !e.altKey) {
    if (logEnter(ta)) e.preventDefault();
    return;
  }
  if (e.altKey && !mod && (k === "ArrowUp" || k === "ArrowDown")) {
    e.preventDefault();
    if (e.shiftKey) logDuplicateLines(ta); else logMoveLines(ta, k === "ArrowUp" ? -1 : 1);
    return;
  }
  if (!mod) return;
  if (e.shiftKey) {
    if (e.code === "Digit8") {
      e.preventDefault();
      logBlockToggle(ta, "bullet");
      return;
    }
    if (e.code === "Digit7") {
      e.preventDefault();
      logBlockToggle(ta, "ordered");
      return;
    }
    if (e.code === "Period") {
      e.preventDefault();
      logBlockToggle(ta, "quote");
      return;
    }
    if (k.toLowerCase() === "x") {
      e.preventDefault();
      logWrap(ta, "~~", "~~");
      return;
    }
    if (k.toLowerCase() === "k") {
      e.preventDefault();
      logDeleteLines(ta);
      return;
    }
    return;
  }
  const digit = e.code.match(/^Digit([0-6])$/);
  if (digit) {
    e.preventDefault();
    logHeading(ta, parseInt(digit[1]));
    return;
  }
  switch (k.toLowerCase()) {
   case "b":
    e.preventDefault();
    logWrap(ta, "**", "**");
    break;

   case "i":
    e.preventDefault();
    logWrap(ta, "*", "*");
    break;

   case "e":
    e.preventDefault();
    logWrap(ta, "`", "`");
    break;

   case "k":
    e.preventDefault();
    logLink(ta);
    break;

   case "s":
    e.preventDefault();
    if (ta.__flushNotes) ta.__flushNotes();
    break;
  }
}

function wireMdShortcuts(ta) {
  if (ta.__mdKeys) return;
  ta.__mdKeys = true;
  ta.addEventListener("keydown", logKeydown);
  ta.addEventListener("paste", logPaste);
}

function logPaste(e) {
  const ta = e.currentTarget;
  if (!e.clipboardData) return;
  if (ta.selectionStart === ta.selectionEnd) return;
  const url = (e.clipboardData.getData("text") || "").trim();
  if (!/^(https?:\/\/|mailto:)\S+$/.test(url)) return;
  e.preventDefault();
  const s = ta.selectionStart, en = ta.selectionEnd;
  const out = `[${ta.value.slice(s, en)}](${url})`;
  logEdit(ta, s, en, out, s + out.length);
}
