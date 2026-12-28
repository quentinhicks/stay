function handOffAvailable() {
  return !!clarifyView.queue.length && !clarifyView.external && !clarifyView.single && !clarifyView.forRecurring && !clarifyView.forOccasion;
}

async function handOffToDevice(dev) {
  const item = clarifyView.queue[0];
  if (!item || clarifyView.filing || !handOffAvailable()) return;
  const tags = ownTags(item).filter(t => !DEVICE_TAGS.includes(t)).concat([ dev ]);
  undoablePatch(item, [ "tags" ], `sent "${item.content}" to the ${dev} inbox`);
  await patchInboxItem(item.id, {
    tags: tags.join(" ")
  });
  state.inbox = await fetch("/api/inbox").then(r => r.json()).catch(() => state.inbox);
  const fresh = state.inbox.find(i => i.id === item.id);
  if (fresh && !itemOnDevice(fresh, currentDevice())) {
    clarifyView.queue.shift();
    clarifyView.total = Math.max(clarifyView.queue.length, clarifyView.total - 1);
    toast(`Waiting on the ${dev}`);
  } else {
    if (fresh) clarifyView.queue[0] = fresh;
    toast(`Marked ${dev}`);
  }
  renderInbox();
  if (!clarifyView.queue.length) clarifyView.external = true;
  clarifyResetItem();
  renderClarify();
}

function clarifyOwnFields() {
  const base = clarifyView.base || {};
  const own = {};
  const typed = clarifyView.action.trim();
  if (typed && typed !== base.content) own.content = typed;
  const tags = [ ...clarifyView.tags ].join(" ");
  if (tags !== base.tags) own.tags = tags;
  if (clarifyView.notes !== base.notes) own.notes = clarifyView.notes;
  if ((clarifyView.due || "") !== base.due) own.deadline = clarifyView.due || null;
  return own;
}

async function fileClarify(bucket, refTarget, keepActions) {
  if (clarifyView.filing) return;
  if (bucket === "active") {
    clarifyView.showDate = "";
    bucket = "defer";
  }
  if (clarifyView.forRecurring) {
    await saveClarifyRecurring();
    return;
  }
  if (clarifyView.forOccasion) {
    await fileClarifyOccasion();
    return;
  }
  if (clarifyView.external) {
    await fileClarifyExternal(bucket, refTarget);
    return;
  }
  const startNow = bucket === "do" && clarifyView.doVariant === "progress";
  bucket = clarifyActiveNow(bucket, startNow);
  const item = clarifyView.queue[0];
  if (!item) {
    closeClarify();
    return;
  }
  if (bucket === "trash" && item.kind === "project" && clarifyView.trashArm !== item.id) {
    clarifyView.trashArm = item.id;
    renderClarify();
    return;
  }
  clarifyView.trashArm = null;
  if (bucket === "delegate" && !clarifyView.who.trim()) return;
  if (bucket === "reference" && !refTarget) return;
  if (bucket === "reference" && refTarget.kind === "list" && item.kind === "project") {
    toast("A project can’t go in a list — its actions would be left behind");
    return;
  }
  const filedProjectId = bucket !== "trash" && bucket !== "reference" ? clarifyView.projectId : null;
  clarifyView.filing = true;
  paintClarifyBusy(true);
  let refUndo = null;
  let inside = null;
  try {
    const snap = await snapshotItem(item.id);
    const patch = body => apiSend(`/api/inbox/${item.id}`, "PATCH", body);
    const own = clarifyOwnFields();
    const content = own.content || (snap && snap.row ? snap.row.content : item.content);
    const filing = clarifyFiling();
    if (bucket === "trash" && item.kind === "project") {
      const res = await apiSend(`/api/projects/${item.id}${keepActions ? "?actions=keep" : ""}`, "DELETE");
      const out = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast(out.error || "Could not delete that");
        return;
      }
      inside = out.undo;
      if (out.actions) toast(`Deleted "${item.content}" and ${plural(out.actions, "action")}`);
    } else if (bucket === "trash" || bucket === "do") {
      await apiSend(`/api/inbox/${item.id}`, "DELETE");
    } else if (bucket === "reference" && refTarget.kind === "list") {
      const res = await patch({
        ...own,
        status: "active",
        list_id: refTarget.id,
        group_id: null,
        defer_until: null,
        sent_from: null
      });
      if (!res.ok) {
        toast((await res.json().catch(() => ({}))).error || "Could not file it");
        return;
      }
      clarifyView.refLists = await apiGet("/api/ref", clarifyView.refLists);
    } else if (bucket === "reference") {
      refUndo = await refFileCapture(refTarget, content, "notes" in own ? own.notes : snap && snap.row && snap.row.notes || "");
      await apiSend(`/api/inbox/${item.id}`, "DELETE");
    } else if (bucket === "someday") {
      await patch({
        ...own,
        status: "on_hold",
        ...filing,
        list_id: null,
        group_id: null
      });
    } else if (bucket === "delegate") {
      await patch({
        ...own,
        status: "waiting",
        ...filing,
        list_id: null,
        group_id: null,
        waiting_on: clarifyView.who.trim(),
        chase_on: clarifyView.chase || null
      });
    } else {
      const keepParked = clarifyView.flow === "project" && item.status === "on_hold";
      const body = {
        ...own,
        status: keepParked ? "on_hold" : "active",
        ...filing,
        defer_until: clarifyView.showDate || null,
        list_id: null,
        group_id: null
      };
      if (startNow) body.started_at = (new Date).toISOString();
      if (clarifyView.projectId) body.project_id = clarifyView.projectId; else if (clarifyOnProjects()) body.project_id = null;
      body.on_projects = clarifyOnProjects();
      if (clarifyView.flow === "project") body.sent_from = null; else if (clarifyView.fromProjects && (clarifyView.flow === "todo" || clarifyView.flow === "calendar")) {
        body.sent_from = clarifyView.flow === "todo" ? "T" : "C";
      }
      await patch(body);
      if (clarifyView.flow === "project" || clarifyView.groupPick) {
        for (const p of snap && snap.placements || []) {
          await apiSend(`/api/engage/placements/${item.id}?date=${p.date}`, "DELETE");
        }
      }
      if (clarifyView.flow === "calendar" && clarifyView.groupPick) {
        const gid = clarifyView.groupPick.id;
        await apiSend(`/api/groups/${gid}/tasks`, "POST", {
          item_id: item.id
        });
        refUndo = () => apiSend(`/api/groups/${gid}/tasks/${item.id}`, "DELETE");
        clarifyView.groupPick = null;
        if (calWeek.on) refreshGroups();
      }
      stickyRemember("showDate", clarifyView.showDate);
      if (clarifyView.showDate && clarifyView.showTime) {
        for (const p of snap && snap.placements || []) {
          await apiSend(`/api/engage/placements/${item.id}?date=${p.date}`, "DELETE");
        }
        await apiSend("/api/engage/placements", "POST", {
          item_id: item.id,
          date: clarifyView.showDate,
          minute: timeToMinutes(clarifyView.showTime),
          anchor: clarifyView.flow === "calendar" && clarifyView.calAnchor || null
        });
      }
    }
    if (snap) {
      const verb = {
        do: "did",
        trash: "trashed",
        someday: "parked",
        delegate: "delegated",
        defer: "filed",
        reference: "referenced"
      }[bucket] || "filed";
      pushUndo(`${verb} "${item.content}"`, async () => {
        if (refUndo) await refUndo();
        for (const s of inside || [ snap ]) await apiSend("/api/inbox/restore", "POST", s);
        if (clarifyView.open) {
          clarifyView.queue.unshift(snap.row);
          clarifyResetItem();
          renderClarify();
        }
        await refreshAfterUndo();
      });
    }
    clarifyView.queue.shift();
    state.inbox = await fetch("/api/inbox").then(r => r.json());
    state.projects = await fetch("/api/projects").then(r => r.json()).catch(() => state.projects);
    renderInbox();
    await refreshVisible();
    await refreshActiveItems();
    if (filedProjectId != null) {
      const proj = state.projects.find(x => x.id === filedProjectId);
      if (proj && (proj.action_count || 0) >= 2) {
        await openComposeFor(proj);
        return;
      }
    }
    if (!clarifyView.queue.length) {
      if (clarifyView.single) {
        closeClarify();
        return;
      }
      clarifyView.external = true;
    }
    clarifyResetItem();
    renderClarify();
  } finally {
    clarifyView.filing = false;
    paintClarifyBusy(false);
  }
}

async function fileClarifyOccasion() {
  const content = clarifyView.action.trim();
  const item = clarifyView.queue[0];
  if (!content && !item) return;
  const body = {
    content: content || item.content,
    ...clarifyFiling(),
    project_id: clarifyView.projectId || null,
    tags: [ ...clarifyView.tags ].join(" "),
    notes: clarifyView.notes
  };
  clarifyView.filing = true;
  paintClarifyBusy(true);
  try {
    if (item) {
      await apiSend(`/api/inbox/${item.id}`, "PATCH", body);
    } else {
      await apiSend(`/api/occasions/${clarifyView.forOccasion.id}/items`, "POST", body);
    }
  } finally {
    clarifyView.filing = false;
    paintClarifyBusy(false);
  }
  const back = clarifyView.after;
  closeClarify();
  if (back) back();
}

function fileClarifyFlow() {
  const flow = clarifyView.flow;
  if (flow === "now") {
    clarifyView.doVariant = "done";
    return fileClarify("do");
  }
  if (flow === "todo") return fileClarify("todo");
  if (flow === "project") {
    stickyRemember("clProject", clarifyView.projectId ? {
      id: clarifyView.projectId
    } : {
      id: null,
      areaId: clarifyView.areaId || null
    });
    return fileClarify("defer");
  }
  if (flow === "calendar" && clarifyView.groupPick) return fileClarify("defer");
  if (flow === "calendar") {
    if (!clarifyView.showDate || !clarifyView.showTime) {
      toast("Pick a block, an event, a time or a grouping first");
      return;
    }
    stickyRemember("clCal", {
      date: clarifyView.showDate,
      time: clarifyView.showTime,
      label: clarifyView.calPick,
      anchor: clarifyView.calAnchor || null
    });
    return fileClarify("defer");
  }
  if (!clarifyView.refPick) {
    toast(clarifyView.listQ.trim() ? "No list or document by that name" : "Pick a list or document first");
    return;
  }
  stickyRemember("clList", clarifyView.refPick);
  return fileClarify("reference", {
    kind: clarifyView.refPick.kind,
    id: clarifyView.refPick.id
  });
}

function clarifyFile() {
  return clarifyFlowMode() ? fileClarifyFlow() : fileClarify(clarifyView.verb);
}

function clarifyActiveNow(bucket, startNow) {
  if (!startNow && bucket !== "todo") return bucket;
  clarifyView.showDate = "";
  clarifyView.showTime = "";
  return "defer";
}

async function fileClarifyExternal(bucket, refTarget) {
  const content = clarifyView.action.trim();
  const startNow = bucket === "do" && clarifyView.doVariant === "progress";
  bucket = clarifyActiveNow(bucket, startNow);
  if (!content && bucket !== "trash") return;
  if (bucket === "delegate" && !clarifyView.who.trim()) return;
  if (bucket === "reference" && !refTarget) return;
  clarifyView.filing = true;
  paintClarifyBusy(true);
  try {
    if (bucket === "reference" && refTarget.kind === "list") {
      const res = await apiSend("/api/inbox", "POST", {
        content: content,
        status: "active",
        list_id: refTarget.id,
        tags: [ ...clarifyView.tags ].join(" ")
      });
      const created = await res.json();
      if (!res.ok) {
        toast(created.error || "Could not file it");
        return;
      }
      const more = {};
      if (clarifyView.notes) more.notes = clarifyView.notes;
      if (clarifyView.due) more.deadline = clarifyView.due;
      if (Object.keys(more).length) await apiSend(`/api/inbox/${created.id}`, "PATCH", more);
      clarifyView.refLists = await apiGet("/api/ref", clarifyView.refLists);
      pushUndo(`listed "${content}"`, async () => {
        await apiSend(`/api/inbox/${created.id}`, "DELETE");
        await refreshAfterUndo();
      });
    } else if (bucket === "reference") {
      const refUndo = await refFileCapture(refTarget, content, clarifyView.notes || "");
      pushUndo(`referenced "${content}"`, async () => {
        await refUndo();
        await refreshAfterUndo();
      });
    } else if (bucket !== "trash" && bucket !== "do") {
      const filing = clarifyFiling();
      const created = await apiSend("/api/inbox", "POST", {
        content: content
      }).then(r => r.json());
      const patch = body => apiSend(`/api/inbox/${created.id}`, "PATCH", body);
      if (bucket === "someday") {
        await patch({
          status: "on_hold",
          ...filing,
          notes: clarifyView.notes,
          deadline: clarifyView.due || null
        });
      } else if (bucket === "delegate") {
        await patch({
          status: "waiting",
          ...filing,
          waiting_on: clarifyView.who.trim(),
          chase_on: clarifyView.chase || null,
          notes: clarifyView.notes,
          deadline: clarifyView.due || null,
          tags: [ ...clarifyView.tags ].join(" ")
        });
      } else {
        const body = {
          status: "active",
          ...filing,
          tags: [ ...clarifyView.tags ].join(" "),
          notes: clarifyView.notes,
          deadline: clarifyView.due || null,
          defer_until: clarifyView.showDate || null
        };
        if (startNow) body.started_at = (new Date).toISOString();
        if (clarifyView.projectId) body.project_id = clarifyView.projectId;
        body.on_projects = clarifyOnProjects();
        await patch(body);
        stickyRemember("showDate", clarifyView.showDate);
        if (clarifyView.showDate && clarifyView.showTime) {
          await apiSend("/api/engage/placements", "POST", {
            item_id: created.id,
            date: clarifyView.showDate,
            minute: timeToMinutes(clarifyView.showTime),
            anchor: clarifyView.flow === "calendar" && clarifyView.calAnchor || null
          });
        }
      }
      pushUndo(`clarified "${content}"`, async () => {
        await apiSend(`/api/inbox/${created.id}`, "DELETE");
        await refreshAfterUndo();
      });
    }
    state.inbox = await fetch("/api/inbox").then(r => r.json());
    renderInbox();
    await refreshVisible();
    clarifyView.queue = [];
    clarifyResetItem();
    renderClarify();
  } finally {
    clarifyView.filing = false;
    paintClarifyBusy(false);
  }
}

function paintClarifyBusy(busy) {
  const sheet = document.getElementById("clarify-sheet");
  if (!sheet) return;
  sheet.classList.toggle("cl-busy", busy);
  const btn = sheet.querySelector("#cl-file");
  if (btn) {
    btn.disabled = busy;
    btn.textContent = busy ? "Filing…" : `File it${ENTER_MARK}`;
  }
}
