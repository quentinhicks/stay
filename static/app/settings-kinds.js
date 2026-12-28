const SETTINGS_SHEETS = {
  blockcat: {
    title: () => "Block category",
    save: () => "Save category",
    removeLabel: "Delete category",
    confirm: c => `Delete ${c.label} and all ${c.groups.length} of its time${c.groups.length === 1 ? "" : "s"}?`,
    blank: () => ({
      label: "",
      color: BLOCK_COLORS[0],
      active: true
    }),
    load: c => ({
      label: c.label,
      color: c.color,
      active: c.rows.some(r => r.active)
    }),
    fields: (v, c) => [ {
      key: "label",
      label: "Name",
      kind: "text",
      placeholder: "e.g. Classes"
    }, {
      key: "color",
      label: "Colour",
      kind: "swatches",
      hint: "Every time of this category is drawn in it."
    }, ...(c ? c.groups : []).map((g, i) => ({
      key: `time_${i}`,
      label: i === 0 ? "Times" : "",
      kind: "action",
      text: blockTimeLabel(g),
      action: "Edit",
      keepOpen: true,
      run: () => openSeSheet("block", g, reopenBlockCategory(c.key))
    })), ...c ? [ {
      key: "add_time",
      label: c.groups.length ? "" : "Times",
      kind: "action",
      text: "Another stretch of the week",
      action: "+ Add a time",
      keepOpen: true,
      run: () => {
        const g = c.groups[0];
        openSeSheet("block", null, reopenBlockCategory(c.key), {
          label: v.label.trim() || c.label,
          color: v.color,
          area: g ? g.area_id || "" : "",
          location: g ? g.location_id || "" : ""
        });
      }
    } ] : [], ...c ? [ seStateRow("Paused: every time of this category leaves the timeline, and its " + "hours are free. Nothing is deleted.") ] : [] ],
    submit: async (v, c) => {
      const label = v.label.trim();
      if (!label || !v.color) return "A name and a colour are required.";
      for (const r of c.rows.filter(r => r.label !== label || r.color !== v.color)) {
        const res = await apiSend(`/api/blocks/${r.id}`, "PATCH", {
          label: label,
          color: v.color,
          day_of_week: r.day_of_week,
          start_time: r.start_time,
          end_time: r.end_time,
          area_id: r.area_id || null,
          location_id: r.location_id || null
        });
        if (!res || !res.ok) {
          const msg = res ? await res.json().catch(() => ({})) : {};
          await refreshBlockEditor();
          return msg.error || "Could not save the category.";
        }
      }
      const want = v.active ? 1 : 0;
      await Promise.all(c.rows.filter(r => (r.active ? 1 : 0) !== want).map(r => apiSend(`/api/blocks/${r.id}`, "PATCH", {
        active: want
      })));
      if (calPin.cat === c.key) {
        Object.assign(calPin, {
          cat: blockCatKey(label),
          name: label,
          color: v.color
        });
        paintCalPin();
      }
      await refreshBlockEditor();
      return null;
    },
    remove: async c => {
      await Promise.all(c.rows.map(r => apiSend(`/api/blocks/${r.id}`, "DELETE")));
      await refreshBlockEditor();
    }
  },
  block: {
    title: it => it ? "Edit time" : "Add block",
    save: () => "Save block",
    removeLabel: "Delete block",
    blank: () => ({
      label: "",
      color: BLOCK_COLORS[0],
      days: [],
      start: "",
      end: "",
      area: "",
      location: "",
      description: "",
      priority: "",
      active: true,
      effective: ""
    }),
    load: g => ({
      label: g.label,
      color: g.color,
      days: g.days.slice(),
      start: g.start_time,
      end: g.end_time,
      area: g.area_id || "",
      location: g.location_id || "",
      description: g.description || "",
      priority: g.priority ? String(g.priority) : "",
      active: g.rows.some(r => r.active),
      effective: ""
    }),
    fields: (v, g) => [ {
      key: "label",
      label: "Label",
      kind: "text",
      placeholder: "e.g. Deep work"
    }, {
      key: "color",
      label: "Colour",
      kind: "swatches"
    }, {
      key: "days",
      label: "Days",
      kind: "days"
    }, {
      key: "start",
      label: "From",
      kind: "time",
      half: true
    }, {
      key: "end",
      label: "To",
      kind: "time",
      half: true
    }, {
      key: "area",
      label: "Filed under",
      kind: "select",
      half: true,
      options: () => seFilingOptions(v.area)
    }, {
      key: "location",
      label: "Location",
      kind: "select",
      half: true,
      options: () => seLocationOptions(null, v.location)
    }, {
      key: "description",
      label: "What for",
      kind: "textarea",
      placeholder: "e.g. Assignment time",
      hint: "Shown when you hover or tap this stretch on the calendar."
    }, {
      key: "priority",
      label: "Priority",
      kind: "select",
      options: () => BLOCK_PRIORITY_OPTIONS,
      hint: "How firmly these hours hold against something else wanting them. " + "Not drawn on the calendar."
    }, ...g ? [ seStateRow("Paused: off the timeline, and its hours are free for " + "another block. Nothing is deleted.") ] : [], ...g ? [ seWhenRow("Blank: now, as always. A date leaves this week alone and " + "moves the block from that day — the timeline draws it " + "there before it happens.") ] : [], ...g ? blockGroupChanges(g).map(c => ({
      key: `cancel_${c.block_id}_${c.field}`,
      label: "",
      kind: "action",
      text: `${BLOCK_FIELDS[c.field] || c.field} → ${blockChangeValue(c)}` + ` from ${seWhenLabel(c.effective_date)}`,
      action: "Call off",
      run: async () => {
        await apiSend(`/api/blocks/${c.block_id}/scheduled/${c.field}`, "DELETE");
        await refreshBlockEditor();
      }
    })) : [] ],
    submit: async (v, g) => {
      if (!v.label.trim() || !v.color || !v.start || !v.end) return "Label, colour, from and to are required.";
      if (!v.days.length) return "Select at least one day.";
      if (g && v.effective) {
        const err = await scheduleBlockGroup(g, v);
        if (err) return err;
        await refreshBlockEditor();
        return null;
      }
      if (g) await Promise.all(g.rows.map(r => apiSend(`/api/blocks/${r.id}`, "DELETE")));
      const res = await apiSend("/api/blocks", "POST", {
        label: v.label.trim(),
        color: v.color,
        days: v.days,
        start_time: v.start,
        end_time: v.end,
        area_id: parseInt(v.area) || null,
        location_id: v.location || null,
        description: v.description.trim(),
        priority: v.priority ? Number(v.priority) : null
      });
      const data = await res.json();
      if (!res.ok) {
        if (g) {
          await apiSend("/api/blocks", "POST", {
            label: g.label,
            color: g.color,
            days: g.days,
            start_time: g.start_time,
            end_time: g.end_time,
            area_id: g.area_id || null,
            location_id: g.location_id || null,
            description: g.description || "",
            priority: g.priority || null
          }).catch(() => {});
          await refreshBlockEditor();
        }
        return data.error || "Error saving block.";
      }
      if (!v.active) {
        await Promise.all(data.map(b => apiSend(`/api/blocks/${b.id}`, "PATCH", {
          active: 0
        })));
      }
      await refreshBlockEditor();
      return null;
    },
    remove: async g => {
      const when = (seSheet.values || {}).effective;
      const q = when ? `?effective_from=${encodeURIComponent(when)}` : "";
      await Promise.all(g.rows.map(r => apiSend(`/api/blocks/${r.id}${q}`, "DELETE")));
      if (when) toast(`${g.label} gone from ${seWhenLabel(when)}`);
      await refreshBlockEditor();
    }
  },
  recurring: {
    title: it => it ? "Recurring task" : "Add recurring task",
    save: it => it ? "Save task" : "Add task",
    removeLabel: "Delete task",
    confirm: () => "Delete this recurring task? Occurrences already filed stay.",
    blank: () => ({
      name: "",
      area: "",
      kind: "weekly",
      days: [],
      interval: 1,
      nth: 1,
      weekday: 0,
      anchor: wallDay(),
      due: ""
    }),
    load: t => ({
      project: t.project_id || "",
      active: !!t.active
    }),
    fields: (v, it) => {
      if (it) return [ {
        key: "name",
        label: "Task",
        kind: "static",
        text: it.name
      }, {
        key: "sched",
        label: "Repeats",
        kind: "static",
        text: recurringScheduleLabel(it)
      }, {
        key: "project",
        label: "File under",
        kind: "select",
        options: () => [ {
          value: "",
          name: "— no project —"
        } ].concat((state.projects || []).map(p => ({
          value: p.id,
          name: p.area_name ? `${p.content} · ${p.area_name}` : p.content
        })))
      }, seStateRow("Paused: no new occurrences are seeded. Ones already filed stay.") ];
      const unit = v.kind === "every_n_days" ? "day(s)" : v.kind === "weekly" ? "week(s)" : "month(s)";
      return [ {
        key: "name",
        label: "Name",
        kind: "text",
        placeholder: "e.g. Water the plants"
      }, {
        key: "area",
        label: "Filed under",
        kind: "select",
        options: () => seFilingOptions(v.area)
      }, {
        key: "kind",
        label: "Repeats",
        kind: "select",
        rerender: true,
        options: () => [ {
          value: "weekly",
          name: "Days of the week"
        }, {
          value: "monthly_nth",
          name: "Nth weekday of the month"
        }, {
          value: "monthly_date",
          name: "Day of the month"
        }, {
          value: "every_n_days",
          name: "Every N days"
        } ]
      }, ...v.kind === "weekly" ? [ {
        key: "days",
        label: "Days",
        kind: "days"
      } ] : [], ...v.kind === "monthly_nth" ? [ {
        key: "nth",
        label: "On the",
        kind: "select",
        half: true,
        options: () => [ 1, 2, 3, 4, 5 ].map(n => ({
          value: n,
          name: ordinalNth(n)
        }))
      }, {
        key: "weekday",
        label: "Weekday",
        kind: "select",
        half: true,
        options: () => WEEKDAYS.map(w => ({
          value: w.i,
          name: w.name
        }))
      } ] : [], {
        key: "interval",
        label: "Every",
        kind: "number",
        min: 1,
        suffix: unit,
        half: true,
        hint: v.kind === "monthly_date" ? "Yearly is 12 months — there is one scheduler, not a second kind." : null
      }, {
        key: "anchor",
        label: "Starting",
        kind: "date",
        half: true
      }, {
        key: "due",
        label: "Due",
        kind: "date",
        half: true,
        hint: v.due ? `Due ${recDueLabel(v.due.slice(5))} of whichever year it appears in.` : "Optional. Only the month and day are kept."
      } ];
    },
    submit: async (v, it) => {
      if (it) {
        const res = await apiSend(`/api/recurring/${it.id}`, "PATCH", {
          project_id: v.project ? parseInt(v.project) : null,
          active: v.active ? 1 : 0
        });
        if (!res.ok) return "Error saving.";
        await refreshRecurringList();
        return null;
      }
      if (!v.name.trim()) return "Give the task a name.";
      if (!v.anchor) return "Set the day it starts.";
      const body = {
        name: v.name.trim(),
        area_id: parseInt(v.area) || null,
        kind: v.kind,
        anchor_date: v.anchor,
        interval: parseInt(v.interval) || 1
      };
      if (v.due) body.deadline_md = v.due.slice(5);
      if (v.kind === "weekly") {
        if (!v.days.length) return "Select at least one day.";
        body.days_of_week = v.days.slice().sort().join("");
      } else if (v.kind === "monthly_nth") {
        body.nth = parseInt(v.nth);
        body.weekday = parseInt(v.weekday);
      }
      const res = await apiSend("/api/recurring", "POST", body);
      if (!res.ok) return "Error saving.";
      await refreshRecurringList();
      return null;
    },
    remove: async it => {
      await apiSend(`/api/recurring/${it.id}`, "DELETE");
      await refreshRecurringList();
    }
  },
  area: {
    title: it => it ? "Area" : "Add area",
    save: it => it ? "Save area" : "Add area",
    removeLabel: "Delete area",
    confirm: it => `Delete area "${it.name}"? What is filed under it moves to nothing in particular.`,
    blank: () => ({
      name: ""
    }),
    load: a => ({
      name: a.name,
      active: !!a.active
    }),
    fields: (v, it) => [ {
      key: "name",
      label: "Name",
      kind: "text",
      placeholder: "Area name"
    }, ...it ? [ seStateRow("Paused: not offered anywhere new. Its items and history stay.") ] : [] ],
    submit: async (v, a) => {
      const name = v.name.trim();
      if (!name) return "Name is required.";
      await (a ? apiSend(`/api/areas/${a.id}`, "PATCH", {
        name: name,
        active: v.active ? 1 : 0
      }) : apiSend("/api/areas", "POST", {
        name: name
      }));
      await refreshBlockEditor();
      return null;
    },
    remove: async a => {
      await apiSend(`/api/areas/${a.id}`, "DELETE");
      await refreshBlockEditor();
    }
  },
  dayblock: {
    title: () => "Block for one date",
    save: () => "Save block",
    removeLabel: "Remove from this date",
    blank: () => ({
      label: "",
      date: "",
      start: "",
      end: "",
      area: "",
      description: ""
    }),
    load: b => ({
      label: b.label,
      date: b.date,
      start: clockHHMM(b.start_min),
      end: clockHHMM(b.end_min),
      area: b.area_id || "",
      description: b.description || ""
    }),
    fields: v => [ {
      key: "label",
      label: "Name",
      kind: "text",
      hint: "This date only. The weekly schedule is not touched — to change every " + "week, edit the weekly block in Settings → Blocks."
    }, {
      key: "date",
      label: "Date",
      kind: "date"
    }, {
      key: "start",
      label: "From",
      kind: "time",
      half: true
    }, {
      key: "end",
      label: "To",
      kind: "time",
      half: true
    }, {
      key: "area",
      label: "For",
      kind: "select",
      options: () => seFilingOptions(v.area)
    }, {
      key: "description",
      label: "Purpose",
      kind: "text",
      placeholder: "e.g. midterm review"
    } ],
    submit: async (v, b) => {
      const label = (v.label || "").trim();
      if (!label || !v.date || !v.start || !v.end) return "Name, date, from and to are required.";
      const lo = timeToMinutes(v.start);
      const end = spanEndMin(v.start, v.end);
      if (isNaN(lo) || isNaN(end) || end - lo < 5) return "A block runs at least 5 minutes.";
      const fields = {
        label: label,
        date: v.date,
        start_min: lo,
        end_min: end,
        area_id: parseInt(v.area) || null,
        description: (v.description || "").trim()
      };
      const prev = {};
      Object.keys(fields).forEach(k => {
        prev[k] = b[k] === undefined ? null : b[k];
      });
      const res = await apiSend(`/api/day-blocks/${b.id}`, "PATCH", fields);
      if (!res.ok) return (await res.json().catch(() => ({}))).error || "Error saving that block.";
      pushUndo(`edited "${b.label}"`, async () => {
        await apiSend(`/api/day-blocks/${b.id}`, "PATCH", prev);
        await refreshAfterUndo();
      });
      await refreshAfterUndo();
      return null;
    },
    remove: async b => removeDayBlock(b.id)
  },
  location: {
    title: it => it ? "Location" : "Add location",
    save: it => it ? "Save location" : "Save location",
    removeLabel: "Delete location",
    confirm: it => `Delete "${it.name}"? Gates and tags pinned to it lose their anchor.`,
    blank: () => ({
      name: "",
      lat: "",
      lng: "",
      radius: "",
      active: true,
      offer: true
    }),
    load: l => ({
      name: l.name,
      lat: l.lat,
      lng: l.lng,
      radius: l.radius_m,
      active: l.active !== 0
    }),
    fields: (v, it) => it ? [ {
      key: "name",
      label: "Name",
      kind: "text",
      placeholder: "e.g. Office"
    }, {
      key: "coords",
      label: "Coordinates",
      kind: "static",
      text: `${it.lat}, ${it.lng}`,
      hint: "Fixed — a gate quotes these, so moving them would move the gate."
    }, {
      key: "radius",
      label: "Radius",
      kind: "static",
      text: `${it.radius_m}m`
    }, seStateRow("Paused: not offered to gates or tags. Ones already pinned keep their anchor.") ] : [ {
      key: "find",
      label: "Find it",
      kind: "geocode",
      placeholder: "e.g. 12 Main St, Springfield",
      hint: "Search an address, or take this device's position if you are there."
    }, {
      key: "name",
      label: "Name",
      kind: "text",
      placeholder: "e.g. Office"
    }, {
      key: "lat",
      label: "Latitude",
      kind: "number",
      step: "any",
      half: true
    }, {
      key: "lng",
      label: "Longitude",
      kind: "number",
      step: "any",
      half: true
    }, {
      key: "radius",
      label: "Radius",
      kind: "number",
      suffix: "m",
      hint: "blank = 150m"
    }, {
      key: "offer",
      label: "Offer it",
      kind: "check",
      on: "A place I use",
      off: "Just this once",
      hint: "Just this once still works as a geofence — it is simply never offered " + "in the pickers. Un-pause it later to promote it."
    } ],
    submit: async (v, it) => {
      if (it) {
        if (!v.name.trim()) return "Name is required.";
        const res = await apiSend(`/api/locations/${it.id}`, "PATCH", {
          name: v.name.trim(),
          active: v.active ? 1 : 0
        });
        if (!res.ok) return "Error saving location.";
        await readGates();
        return null;
      }
      const lat = parseFloat(v.lat);
      const lng = parseFloat(v.lng);
      if (!v.name.trim() || isNaN(lat) || isNaN(lng)) return "Name, latitude and longitude are required.";
      const radius = parseInt(v.radius);
      await apiSend("/api/locations", "POST", {
        name: v.name.trim(),
        lat: lat,
        lng: lng,
        radius_m: isNaN(radius) ? null : radius,
        active: v.offer === false ? 0 : 1
      });
      await readGates();
      return null;
    },
    remove: async l => {
      await apiSend(`/api/locations/${l.id}`, "DELETE");
      await readGates();
    }
  },
  calendar: {
    title: it => it ? "Calendar" : "Add calendar",
    save: it => it ? "Save calendar" : "Fetch calendar",
    removeLabel: "Delete calendar",
    confirm: it => `Delete "${it.name}"? Its events leave the timeline.`,
    blank: () => ({
      url: "",
      color: BLOCK_COLORS[0]
    }),
    load: c => ({
      name: c.name,
      color: c.color,
      active: !!c.active
    }),
    fields: (v, it) => it ? [ {
      key: "name",
      label: "Name",
      kind: "text"
    }, {
      key: "color",
      label: "Colour",
      kind: "swatches"
    }, seStateRow("Paused: not fetched, and its events leave the timeline.") ] : [ {
      key: "url",
      label: "iCal URL",
      kind: "url",
      placeholder: "https://…/basic.ics"
    }, {
      key: "color",
      label: "Colour",
      kind: "swatches"
    } ],
    submit: async (v, c) => {
      if (c) {
        await patchCalendar(c.id, {
          name: v.name.trim() || c.name,
          color: v.color,
          active: v.active ? 1 : 0
        });
        await refreshCalendars();
        return null;
      }
      if (!v.url.trim()) return "Paste an iCal URL.";
      const res = await apiSend("/api/calendars", "POST", {
        url: v.url.trim(),
        color: v.color
      });
      const data = await res.json();
      if (!res.ok) return data.error || "Could not add calendar.";
      await refreshCalendars();
      document.getElementById("be-ics-status").textContent = `Added — ${data.count} event${data.count === 1 ? "" : "s"} found.`;
      return null;
    },
    remove: async c => {
      await apiSend(`/api/calendars/${c.id}`, "DELETE");
      await refreshCalendars();
    }
  },
  occasion: {
    title: o => o ? "Occasion" : "Add occasion",
    save: o => o ? "Save occasion" : "Create occasion",
    removeLabel: "Delete occasion",
    confirm: o => `Delete "${o.name}"? Its ${plural(o.items.length, "standing action")}` + " go with it. Actions already on a day stay.",
    blank: () => ({
      name: "",
      match: ""
    }),
    load: o => ({
      name: o.name,
      match: o.match_text,
      active: !!o.active
    }),
    fields: (v, o) => [ {
      key: "name",
      label: "Called",
      kind: "text",
      placeholder: "e.g. Dave 1:1"
    }, {
      key: "match",
      label: "Fires on",
      kind: "text",
      placeholder: "e.g. dave",
      hint: "Any event whose title contains this, in capitals or not."
    }, ...o ? [ ...o.items, null ].map((it, i) => ({
      key: `item_${it ? it.id : "new"}`,
      label: i === 0 ? "Every time" : "",
      kind: "action",
      keepOpen: true,
      text: it ? [ it.content, areaName(it.area_id) ].filter(Boolean).join(" · ") : "Another action it brings",
      action: it ? "Edit" : "+ Add an action",
      run: () => clarifyOccasionItem(o, it, v)
    })) : [], ...o ? [ seStateRow("Paused: no new actions arrive, and ones already on a day stay.") ] : [] ],
    own: true,
    submit: async (v, o) => {
      const name = v.name.trim();
      if (!name) return "The occasion needs a name.";
      const res = await apiSend(o ? `/api/occasions/${o.id}` : "/api/occasions", o ? "PATCH" : "POST", {
        name: name,
        match_text: v.match.trim() || name,
        ...o ? {
          active: v.active
        } : {}
      });
      const saved = await res.json();
      if (!res.ok) return saved.error || "Could not save it.";
      await occasionsChanged();
      if (!o) seSheet.returnTo = () => openSeSheet("occasion", saved);
      return null;
    },
    remove: async o => {
      await apiSend(`/api/occasions/${o.id}`, "DELETE");
      await occasionsChanged();
    }
  },
  gcalevent: {
    title: () => "New calendar event",
    save: () => "Add to Google Calendar",
    blank: () => ({
      summary: "",
      date: viewDay(),
      start: "",
      end: ""
    }),
    fields: () => [ {
      key: "summary",
      label: "What",
      kind: "text"
    }, {
      key: "date",
      label: "When",
      kind: "date"
    }, {
      key: "start",
      label: "From",
      kind: "time",
      half: true
    }, {
      key: "end",
      label: "To",
      kind: "time",
      half: true,
      hint: "Blank: one hour."
    }, ...recentList("evtime").length ? [ {
      key: "recent",
      label: "Used lately",
      kind: "picks",
      options: recentList("evtime").slice(0, 4).map(t => {
        const [start, end] = t.split("|");
        return {
          name: start + (end ? "–" + end : ""),
          set: {
            start: start,
            end: end || ""
          }
        };
      })
    } ] : [] ],
    own: true,
    submit: async v => {
      const summary = v.summary.trim();
      if (!summary) return "The event needs a name.";
      if (!v.date || !v.start) return "The event needs a date and a start time.";
      const res = await apiSend("/api/gcal/events", "POST", {
        summary: summary,
        date: v.date,
        start: v.start,
        end: v.end || null
      });
      const created = await res.json();
      if (!res.ok) return created.error || "Google refused the write.";
      recentBump("evtime", `${v.start}|${v.end}`);
      pushUndo(`added event "${summary}"`, async () => {
        const r = await apiSend(`/api/gcal/events/${encodeURIComponent(created.event_id)}` + `?uid=${encodeURIComponent(created.uid)}`, "DELETE");
        if (!r.ok) throw new Error("delete failed");
        await reloadGcal();
      });
      await reloadGcal();
      return null;
    }
  },
  ask: {
    title: ask => ask.title,
    save: ask => ask.button,
    load: () => ({
      text: ""
    }),
    fields: (v, ask) => [ {
      key: "text",
      label: "Name",
      kind: "text",
      placeholder: ask.placeholder
    } ],
    own: true,
    submit: async (v, ask) => {
      if (!v.text.trim()) return "It needs a name.";
      await ask.add(v.text.trim());
      return null;
    }
  }
};

function wireBeList(el, kind, items, addKind) {
  el.querySelectorAll("[data-row]").forEach(btn => {
    btn.addEventListener("click", () => {
      const item = items.find(i => String(i.id != null ? i.id : i.key) === btn.dataset.row);
      if (item) openSeSheet(kind, item);
    });
  });
  const add = el.querySelector("[data-add]");
  if (add) add.addEventListener("click", () => openSeSheet(addKind || kind, null));
}
