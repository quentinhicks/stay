"use strict";

const helpShown = sel => [ ...document.querySelectorAll(sel) ].find(el => el.getClientRects().length);

const HELP_TOUCH = window.matchMedia("(hover: none)").matches;

const HELP_HOLD = HELP_TOUCH ? "hold" : "right-click";

const helpKeyName = k => k.replace("⇧", "Shift+").replace("⏎", "Enter").replace("⌫", "Backspace").replace(/^t /, "T, then ");

const HELP_KEYS = () => [ [ "Anywhere", [ [ "Ctrl+Z", "Undo the last thing you did. In a text field it undoes your typing." ], [ "Ctrl+Tab, Ctrl+Shift+Tab", "Next tab, previous tab. A web browser keeps these for its own tabs." ], [ "Ctrl+Alt+P", "Privacy mode: fade the screen, or bring it back." ], [ "Ctrl+R or F5", "Refresh: read everything again, Google Calendar too, and load the newest version of the app if there is one. Works while typing." ], [ "Esc", "Close what is open, or clear what is selected, one thing at a time." ], [ "Enter", "In the bar at the bottom, save what you typed to sort later." ], [ "Ctrl+J", "Turn that bar over to the Coach for one request, or back. Works while typing." ] ] ], [ "Now", [ [ "Enter", "In the field at the bottom of the page, send it. Shift+Enter starts a new line." ] ] ], [ "To-dos: under Groupings, or on a block’s card", [ [ "J or ↓, K or ↑", "Next row, previous row. Under Groupings, J or K starts it." ], [ "Tab, Shift+Tab", "Next row, previous row, on a block’s card." ], [ "Enter", "Open the selected row in Clarify." ], ...CLARIFY_FLOWS.filter(f => f.route).map(f => [ f.k, `Open it in Clarify with ${f.name} chosen.` ]) ] ], [ "Clarify", [ ...CLARIFY_FLOWS.map(f => [ f.k, `Choose ${f.name}.` ]), [ "Ctrl+L", "File into a list: type part of its name, ↑ or ↓ to pick, Enter to file. Works while typing." ], [ "Enter", "File it and go to the next one." ], [ "Backspace", "Trash it." ], [ "Ctrl+click", "While choosing a time: pick that block, event, grouping or empty time on the Calendar. It picks a project, an area or a list too, but a plain click is enough for those." ] ] ], [ "Calendar", [ [ "←, →", "Previous week, next week. In the day view, previous day, next day." ], [ "Ctrl+click", "Select more than one block, grouping or to-do, to move them together. A to-do in a block is picked by its words, and a block by anything else." ], [ "Right-click twice", "Cancel that block, event or gate for the day. A block from a day’s plan has no such shortcut." ] ] ], [ "Horizons", [ [ "←, →", "Previous level, next level." ], [ "1 to 5", "Go to that level. Not on Projects, where 1 to 3 are priorities." ] ] ], [ "Projects: the selected row", [ [ "↑, ↓", "Select the previous row, the next row." ], ...mapRowVerbs({
  id: 0,
  status: "active",
  kind: "item",
  content: "",
  tags: ""
}).map(v => [ helpKeyName(v.hint || v.key.toUpperCase()), v.label.replace("…", "") + (v.key === "Backspace" ? ". A project asks for a second press, and takes its actions along." : "") ]), [ "Shift+Backspace", "On a project: delete it and keep its actions. It asks for a second press." ] ] ], [ "Lists", [ [ "↑, ↓, Enter", "In the search field, move through what was found and open it. The Calendar’s search does the same." ], [ "Ctrl+click, Shift+click", "Select several lists or documents, or a run of them." ] ] ], [ "Writing a document or a note", [ [ "Ctrl+B, Ctrl+I, Ctrl+E", "Bold, italic, code." ], [ "Ctrl+Shift+X", "Cross out." ], [ "Ctrl+K", "Make a link." ], [ "Ctrl+1 to Ctrl+6", "Heading of that size. Ctrl+0 makes it plain text again." ], [ "Ctrl+Shift+8, Ctrl+Shift+7", "Bulleted list, numbered list." ], [ "Ctrl+Shift+.", "Quote." ], [ "Ctrl+Enter", "Add a checkbox to the line, or tick it." ], [ "Tab, Shift+Tab", "Indent, or take the indent back." ], [ "Alt+↑, Alt+↓", "Move the line up or down." ], [ "Alt+Shift+↑, Alt+Shift+↓", "Copy the line below itself." ], [ "Ctrl+Shift+K", "Delete the line." ], [ "Ctrl+S", "Save now. It also saves by itself." ], [ "( [ { and the like", "With words selected, put them inside the pair." ] ] ], [ "From any program on your computer", [ [ "Ctrl+Alt+I", "Capture something, without opening the app." ], [ "Ctrl+Alt+O", "Show Clarify at the right edge of the screen, or put it away." ], [ "Ctrl+Alt+G", "Show Google Calendar, or put it away." ], [ "Ctrl+Alt+P", "Privacy mode, in all of the app’s windows." ] ], true ], [ "From any program on your computer, while the Windows app is open", [ [ "Ctrl+Alt+I", "Capture something. It works with the app minimized, and without a connection." ], [ "Ctrl+Alt+O", "Show Clarify at the right edge of the screen, or put it away." ] ], false ] ].filter(([, , mine]) => mine === undefined || mine !== !!(state.settings || {}).own_copy);

const HELP_TOPICS = [ {
  key: "start",
  name: "The parts of the app",
  route: "",
  about: "Capture holds a thought, Clarify decides what it is, and the pages hold the result.",
  steps: [ {
    at: "#eg-capture",
    say: "Type anything here, from any page, and press Enter. It is saved to sort later. Try it with one thing.",
    done: () => state.inbox.length > helpTour.was
  }, {
    at: "#eg-clarify",
    say: "Clarify is where captured things wait. The number is how many."
  }, {
    at: [ "#tab-dock", "#top-nav .tn-tabs" ],
    say: "Now is today. Calendar is the week. Horizons is projects and what they are for. Lists is things you keep."
  }, {
    at: "#eg-undo",
    say: "Undo takes back the last thing you did, on any page. Up to 30 steps." + (HELP_TOUCH ? "" : " Ctrl+Z does the same.")
  }, {
    at: "#help-open",
    say: "This opens Help for the page you are on. Each page also offers a short tour the first time."
  } ],
  more: [ [ "Where is my data?", "On the server this app runs on, in a folder and database of its own. It is not in the browser: signing in on another device shows the same things." ], [ "Who can read it?", "Your password keeps out anyone using the app. The person who runs the server could still open its files on purpose, as with any server you do not run yourself." ], [ "Does it work offline?", "The last pages you opened can be read offline. What you capture is kept on the device and sends itself when the connection returns; a line over the bar says how many are waiting. Every other change needs a connection, and the app says so when one is not saved." ] ]
}, {
  key: "now",
  name: "Now",
  route: "",
  about: "What matters in the next few minutes, and nothing else.",
  steps: [ {
    at: "#engage-body",
    say: "The block running now, when it ends, and the tasks written in it. Under it is what comes next."
  }, {
    at: "#engage-body",
    say: "A gate shows here only while it is due. A photo gate takes its photos here."
  }, {
    at: "#eg-day-btn",
    say: "Tap the date to open the Calendar, where the day is planned."
  }, {
    at: "#nh-input",
    say: "When you cannot get going, type what is going on and press Enter. It answers with one small step from what you already planned."
  } ],
  more: [ [ "It says Nothing planned", "No block, event or plan covers this minute. Open the Calendar and write a plan for the day, or place a block." ], [ "Where is the to-do list?", "On the Calendar, under Groupings." ], [ "The step is still too big", "Type that in the same field. It remembers what it said today." ], [ "I asked about something else. Where is the first step?", "Under the newest one. A step stays until you tick its box or press ✕, even overnight." ], [ "Can I ask from another page?", "Yes. Press the speech bubble at the left of the bar at the bottom, or Ctrl+J, then type and press Enter. The bar goes back to capturing at once. The answer shows over it, and a step is kept here too." ], [ "What does that field send?", "What you typed, today’s plan, your to-do list, the steps still open and your Coach preferences go to Claude. It needs a Claude API key (Settings, then Connections), or a computer that is on with the desktop app and Claude Code." ], [ "Can I change how it answers?", "Yes. Right-click the speech bubble in the bar at the bottom (on a phone, hold it) and choose Edit Coach preferences. Or tell it here, for example “from now on, keep it to one sentence”." ], [ "Can it check in on me?", "Only if you ask. Type “ask me at 3 if I started”. At that time a small notification asks, once: on the computer if the desktop app is open there, otherwise on your phone if notifications are set up (Settings, then Connections). The question also waits here until you answer it in the field or press ✕. To cancel one, press ✕ or say so." ], [ "I ticked something by mistake", "Press Undo in the top strip." ] ]
}, {
  key: "clarify",
  name: "Clarify",
  route: "",
  about: "Takes captured things one at a time and asks what each one is.",
  steps: [ {
    at: "#eg-clarify",
    say: "Press Clarify to open it. If nothing is waiting, capture something first.",
    open: true,
    done: () => !!helpShown("#clarify-sheet #cl-action")
  }, {
    at: [ "#cl-action", "#eg-clarify" ],
    say: "Rewrite it as the next thing to do, right in the title. What you captured then shows under it. Details go in the field below."
  }, {
    at: [ '#clarify-sheet [data-flow="todo"]', "#clarify-sheet [data-flow]", "#eg-clarify" ],
    say: "Choose where it goes: do it now, the to-do list, a project, the calendar, or a list. On a keyboard, press the letter shown."
  }, {
    at: [ "#cl-file", "#eg-clarify" ],
    say: "File it saves the choice and brings the next one. Trash deletes it. Undo works on both."
  } ],
  more: [ [ "Do I have to finish them all?", "No. Close it at any point and the rest wait." ], [ "How do I choose the project, the time or the list?", HELP_TOUCH ? "Press Project, Calendar or List and that page comes up. Tap a project, an area’s name, a time or a list to choose it, then File it. For a new project, tap the space under its area, write it, then tap it." : "Press Project, Calendar or List and that page comes up beside it. Click a project, an area’s name, a list or a document. On the Calendar hold Ctrl and click, because a plain click there still opens things. The choice shows on its row; ✕ lets go of it. For a new project, click the space under its area, write it, then Ctrl+click it. Nothing is filed until File it." ], [ "How do I file into a list quickly?", HELP_TOUCH ? "Press List, then tap the list. The line over the bar says what you are filing; tap it to go back." : "On a keyboard press Ctrl+L, type a few letters of the list’s name, and press Enter." ], [ "What is the timer?", "It counts two minutes for the item in front of you. Nothing happens when it ends." ] ]
}, {
  key: "calendar",
  name: "Calendar",
  route: "calendar",
  about: "Your Google Calendar, your weekly blocks and your plans, on one grid.",
  steps: [ {
    at: [ "#cal-week .wk-scroll", "#cal-week" ],
    say: "Three things are drawn here. Events come from Google Calendar. Blocks repeat every week. Plans are written for one day."
  }, {
    at: "#cal-where",
    say: (HELP_TOUCH ? "The arrows move between days." : "The arrows move between weeks.") + " Today appears here when you are away from it."
  }, {
    at: "#cal-filter",
    say: "View sets how many days are shown and which kinds of thing. The buttons at its foot add an event, " + (HELP_TOUCH ? "search, " : "") + "or read Google Calendar again."
  }, {
    at: [ "#cal-week .wk-today .wk-dow", "#cal-week .wk-dow", "#cal-week" ],
    say: "Tap a day’s name to write its plan."
  }, {
    at: [ "#cal-groups", "#cal-week" ],
    say: "Groupings are blocks without a time yet. " + (HELP_TOUCH ? "Hold one and choose Put on the calendar, then tap a time." : "Drag one onto the week to place it.")
  }, {
    at: [ "#cg-todos", "#cal-groups", "#cal-week" ],
    say: "Under them is the to-do list: what is in no grouping and on no day. " + (HELP_TOUCH ? "Tap Groupings to open it. Hold a to-do, then drag" : "Drag a to-do") + " onto a grouping or a block, or out of one, back to the list. Tap the space under the list to add one."
  }, {
    at: [ "#cg-todos .eg-pool-item[data-id] .eg-check", "#cg-todos", "#cal-groups", "#cal-week" ],
    say: "A to-do’s box takes two taps. The first puts a dot in it: chosen. The second marks it done."
  } ],
  more: [ [ "How do I connect Google Calendar?", "See “Connect Google Calendar”." ], [ "Can I change a Google event here?", "Changes made here stay here: hiding or moving an event does not touch Google. Edit the event itself in Google Calendar." ], [ "Why did my to-do not move when I dotted it?", "The list stays in the order things were added. Dots mark rows; they do not sort them. The last dotted row is highlighted as the current one." ], [ "Where did a to-do go?", "If it is in a grouping or on a day, it is there. If it was deferred, it returns on its date. If it has a place, time or device tag, it shows only when that matches." ], [ "How do I take a to-do out of a block or a grouping?", HELP_TOUCH ? "Hold the block and let go: its to-dos are listed. Hold one of them and let go, then choose Back to ungrouped to-dos. With Groupings open, you can also hold it and drag it there." : "Drag it by its words, to Ungrouped to-dos, to a grouping, or to another block. If the block is too short to show it, right-click the block and drag it from there." ], [ "How do I rename a grouping?", HELP_TOUCH ? "Hold it and choose Rename." : "Double-click its name, or right-click it and choose Rename. One click highlights it, as it does a block." ], [ "Can I put several groupings on a day at once?", HELP_TOUCH ? "Yes. Hold one and choose Select to move, tap the others, then hold any of them and drag. They land one after the other." : "Yes. Ctrl-click each one, then drag any of them onto the day. They land one after the other, in the order they have in the panel." ], [ "Can I put several blocks or to-dos into groupings at once?", HELP_TOUCH ? "Yes. Hold one, let go and choose Select to move, then tap the others. Then hold any of them and drag: blocks to Groupings, to-dos onto one grouping. For blocks, the menu of a selected one also has Move all to groupings." : "Yes. Ctrl-click each one, then drag any of them: blocks onto Groupings, where each becomes a grouping, and to-dos onto one grouping. For blocks, right-clicking a selected one also has Move all to groupings." ], [ "How do I move something on a phone?", "Hold it, let go, and choose Move. Turn to another day if you want one, then tap the new time. Cancel, over the bar, puts it down." ], [ "How do I set my bedtime and wake time?", `They are the moon and the sun on each day. Drag one to change that day. The usual times are under View, on the button with the hours. A dimmed one is only a plan. One whose gate runs that day is the gate, and moves by the gate’s rules.` ], [ "How do I cancel a block for one day?", `Find it on the day and ${HELP_HOLD} it, then choose Cancel for this day. The other weeks are unchanged.` ] ]
}, {
  key: "gcal",
  name: "Connect Google Calendar",
  route: "settings/calendars",
  about: "Shows your Google events here. It reads them and cannot change them.",
  steps: [ {
    at: "#top-nav",
    say: "On a computer, open calendar.google.com. Next to your calendar’s name choose ⋮, then Settings and sharing."
  }, {
    at: "#top-nav",
    say: "Scroll to Integrate calendar and copy “Secret address in iCal format”. Anyone with that address can read the calendar, so paste it only here."
  }, {
    at: [ "#be-calendars-list button", "#be-calendars-list" ],
    say: "Press Add calendar, paste the address, choose a colour, and press Fetch calendar."
  } ],
  more: [ [ "There is no secret address", "A work or school account may have it switched off by its administrator." ], [ "A new event is not showing", "The calendar is read again about once an hour. Refresh, under View on the Calendar page, or Ctrl+R on any page, reads it now, though Google itself can take longer to update the address." ], [ "How do I stop sharing it?", "In the same Google settings, Reset makes a new secret address and the old one stops working." ] ]
}, {
  key: "plan",
  name: "Planning a day",
  route: "calendar",
  about: "A day’s plan is written as text, one line for each stretch of time.",
  steps: [ {
    at: [ "#cal-week .wk-today .wk-dow", "#cal-week .wk-dow", "#cal-week" ],
    say: "Tap a day’s name to open its plan.",
    open: true,
    done: () => !!helpShown("#dp-text")
  }, {
    at: [ "#dp-text", "#cal-week" ],
    say: "Write a time range, a full stop, then what: “13-14:30. Write the report”. 24-hour time works best. It is saved and drawn as you type."
  }, {
    at: [ "#dp-text", "#cal-week" ],
    say: "A word or phrase with a colon after it makes a category with its own colour: “13-14:30. Work: Write the report”."
  }, {
    at: [ "#dp-text", "#cal-week" ],
    say: "Start a line with * to put a to-do under the block above it. Indent a time line to nest it inside the one above."
  }, {
    at: [ "#dp-text", "#cal-week" ],
    say: "! at the start of a line makes it a photo gate: “!13-13:10. Photo of the clean desk”. !! makes it strict: the photo has to show it finished, and an AI judge, not you, decides a dispute."
  }, {
    at: [ "#dp-text", "#cal-week" ],
    say: "The plan follows the calendar. Move one of its blocks there, or add a to-do to one, and the plan’s text changes by itself."
  }, {
    at: [ "#dp-replaces", "#cal-week" ],
    say: "A plan covers only the hours it names. Replaces day makes it take the place of the whole day’s blocks and events. On a planned day, tapping its number on the calendar switches that too."
  } ],
  more: [ [ "Move a plan around once the day has started", "Edit its hours in the plan. In the desktop app, the notification when a block starts has Replan: drag a block there and the ones right after it come along, or drag its top or bottom line to change when it starts or ends. Whatever is in the way moves later. Ctrl+click highlights blocks, one inside another too, to move only those." ], [ "Take blocks off the day while replanning", "Highlighted to groupings moves the highlighted blocks to Groupings with their to-dos. Rest to groupings moves everything else that is not over yet. Undo brings them back." ], [ "What happens to a to-do I did not finish?", "When its block ends it is back on the to-do list, under Groupings." ], [ "The notification when a block starts", "The desktop app shows it for a few seconds, and Replan on it opens the day right there. Your phone gets the same words if notifications are set up (Settings, then Connections), with a link to Replan. There, hold a block until it lifts and drag it, or hold its top or bottom edge. Tap blocks first to move only those. Settings, then Display, turns off both." ], [ "Do I write am or pm?", "No. Write 24-hour time, so 1 pm is 13. A time of 12 or less is read as the next one after the line before it: 9, then 11, then 1 means 1 pm. That guess can be wrong; 13 cannot." ], [ "What are the letters in brackets after a to-do?", "They tie the line to the to-do on your list. The app writes them. Leave them where they are." ], [ "A photo gate will not change", "Its line locks when its hours begin. Until then it is text like any other." ], [ "What does a word before a colon do?", "“Work: Write the report” files the block under Work. The same word has the same colour every time." ], [ "How do I say where I have to be?", "“15-17. @ Library” is where you are, not what you do there. It draws an outline over those hours and does not use them up, so write what you do as blocks in the same hours, indented under it if you like. A calendar event with exactly those hours, such as a flight, is drawn as that outline instead of its own box. Before 7 in the morning, write the hour with a 0: “06:10-9. @ Plane”." ], [ "Cross a line out", "Put ~~ on both sides of it." ] ]
}, {
  key: "blocks",
  name: "Weekly blocks",
  route: "settings/blocks",
  about: "A block is a stretch of time that repeats every week.",
  steps: [ {
    at: [ "#be-blocks-list button", "#be-blocks-list" ],
    say: "Add a block with a name, its days, and its hours. It appears on every week of the calendar."
  }, {
    at: [ "#be-back", '#be-index [data-section="areas"]' ],
    say: "Areas and Locations, also in Settings, are what a block can be filed under and where it happens."
  } ],
  more: [ [ "Change one week only", `On the calendar, ${HELP_HOLD} the block. Changes made here in Settings apply to every week.` ] ]
}, {
  key: "horizons",
  name: "Horizons",
  route: "map",
  about: "Five levels, from projects up to purpose. The app keeps what you write and does nothing with it.",
  steps: [ {
    at: "#hz-pill",
    say: "This switches between Projects, Areas of accountability, Goals, Vision and Purpose."
  }, {
    at: "#map-overlay",
    say: "Projects are grouped by area. Under each one are its next actions."
  }, {
    at: [ "#map-filter", "#map-overlay" ],
    say: "View narrows what is shown. What starts on a later date is hidden until you tick Show scheduled here. Search, beside it, finds a project by name."
  } ],
  more: [ [ "What is a project here?", "Something that takes more than one action. It has an outcome and a list of next actions." ], [ "What is an area?", "A part of life that projects are filed under. Add, rename, or reorder them on this page." ], [ "Do I have to fill in all five?", "No. Nothing else depends on Goals, Vision or Purpose." ] ]
}, {
  key: "lists",
  name: "Lists and documents",
  route: "lists",
  about: "Things to keep, with nothing to do about them: films, gift ideas, notes.",
  steps: [ {
    at: HELP_TOUCH ? "#ref-body" : [ "#ref-body .ref-shelf", "#ref-body" ],
    say: `${HELP_TOUCH ? "Hold" : "Right-click"} the empty space here to make a list, a document, or a directory to put them in.`
  }, {
    at: "#ref-body",
    say: `Tap one to open it. ${HELP_TOUCH ? "Hold" : "Right-click"} one to rename, move, or delete it.`
  }, {
    at: [ "#ref-search", "#tab-lists" ],
    say: "Find a list by typing part of its name."
  }, {
    at: "#ref-view",
    say: "Review, under View, walks through every list once, in order, so you can remove what you no longer want. You can stop and carry on later."
  } ],
  more: [ [ "Turn something on a list into a project", "Press the arrow at the right of the item. It goes to Clarify, and the item stays on the list." ], [ "What happens to an item I send somewhere else?", "It stays on its list and says where it went, such as Sent to to-dos. It is one to-do in both places, so finishing it in either one finishes it." ], [ "Group several lists", HELP_TOUCH ? "Hold one and choose Select, then tap the others. Actions, over the bar, groups, moves or deletes them together." : "Ctrl-click each one, then right-click and choose Group." ], [ "Why will the review not finish?", "A page that had more than 25 entries when the review began has to come down below 15 first. You can stop the review without finishing it: under View, press Review again." ] ]
}, {
  key: "gates",
  name: "Gates",
  route: "settings/qr",
  about: "A gate is a place and a time you commit to being there. It is met by scanning a code there within the time.",
  steps: [ {
    at: '[data-mode="off"]',
    say: "Charging is off until you switch it on. While it is off, gates are recorded and cost nothing."
  }, {
    at: "#gd-new",
    say: "Add a gate: a name, its days, and the time to be there by. It starts as a QR code you print and leave at the place."
  }, {
    at: [ '[data-sheet="gate"]', "#gd-new" ],
    say: "Open a gate to change it for good. To change one day only, tap the gate on that day of the Calendar."
  }, {
    at: '[data-sheet="ledger"]',
    say: "Once a day is over, each gate is written down here as met or missed, and does not change."
  } ],
  more: [ [ "How do I meet a gate?", "Point the phone’s camera at the code, open the link, and allow location if it asks. It says at once whether it counted." ], [ "What is an NFC tag for?", "It is a sticker you tap with the phone instead of scanning. A code can be photographed and scanned from elsewhere; a tag cannot be copied." ], [ "Change or cancel a gate", "Making it harder is immediate. Making it easier, pausing, or deleting takes effect 24 hours later. In the last 24 hours before it closes, that day can only be made harder." ], [ "My phone was broken, or the scan failed", "Dispute it within 12 hours, on Now or under Misses on the Gates page. Nothing is charged before that. For a normal gate your word is final. If the server itself was down, it does not count as a miss." ] ]
}, {
  key: "money",
  name: "Money on gates",
  route: "settings/qr",
  about: "A missed gate can bill your card, through an account you hold at Beeminder. It is off until you switch it on.",
  steps: [ {
    at: '[data-mode="live"]',
    say: "Live is the switch. It needs your Beeminder account and the limit on your card first."
  }, {
    at: '[data-sheet="price"]',
    say: "What a miss costs, the same for every gate, and the most that can be billed in 7 days."
  }, {
    at: "#gd-charges",
    say: "Every miss waits here for 12 hours before anything is charged. Open one to see why, and to dispute it."
  }, {
    at: '[data-mode="off"]',
    say: "Off stops every charge at once, including the ones still waiting."
  } ],
  more: [ [ "What do I need?", "An account at beeminder.com with a card on it, and its “auth token”, which their site shows you when you are signed in. Beeminder takes the money and keeps it. Use a virtual card with a spending limit of its own, so that nothing can charge past it." ], [ "How much can I lose?", "The weekly cap is the most in any 7 days. A miss costs either the same amount each time, with an increase for misses in a row if you set one, or a small amount with a stated chance of a large one." ], [ "Can I get money back?", "Not through this app, which is why every miss waits 12 hours and can be disputed first. After that it is something to take up with Beeminder." ], [ "Is anything billed when the app is closed?", "Yes. Gates are judged on the server, whether or not the app is open." ], [ "Who can see the token?", "The app never shows it again once saved. It is kept in a file on the server, which the person who runs the server could open." ], [ "Strict gates", "A line starting with !! in a day plan, or a gate set to strict. If you dispute its miss, a second, stronger AI judge decides. If it is not sure, nothing is charged. It can still be wrong. While one is open or waiting, charging cannot be switched off or lowered." ] ]
}, {
  key: "photo",
  name: "Photo gates",
  route: "calendar",
  about: "A line in a day’s plan that you prove with a photo. Claude judges it.",
  steps: [ {
    at: [ "#cal-week .wk-today", "#cal-week .wk-day", "#cal-week" ],
    say: "In a day’s plan, a line starting with ! asks for a photo in those hours: “!12-12:10. Photo of the clean desk”. Start it with !! for a strict one."
  }, {
    at: "#cal-week",
    say: "Claude judges the photo, once a Claude API key is set in Settings, then Connections. If nothing can judge it when its time begins, the line is an ordinary block and costs nothing."
  } ],
  more: [ [ "Is it set up for me?", "Open Settings, then Gates. “Photo judge” says whether it can be reached. It needs a working Claude API key (Settings, then Connections)." ], [ "Where do I send the photo?", "On Now, during those hours, a card for the gate has Add photos and Send." ], [ "The verdict is wrong", "Once it closes, a miss waits 12 hours. Dispute it on Now or on the Gates page, with a sentence and more photos. For a normal gate your word is final; for a strict one (!!) a second AI judge decides." ], [ "My photo did not send", "It is kept on the phone and sent when there is a connection. It counts from when you first sent it. A photo that nobody could judge costs nothing." ] ]
}, {
  key: "recurring",
  name: "Things that repeat",
  route: "settings/recurring",
  about: "Tasks and projects that come back by themselves.",
  steps: [ {
    at: [ "#be-recurring-list button", "#be-recurring-list" ],
    say: "Add a task and how often it repeats. It joins the to-do list on its day."
  } ],
  more: [ [ "Actions that come with an event", "Settings, then Occasions. Give a word, such as “dinner”, and the actions. Each calendar event with that word in its title brings them." ], [ "Skip one", "Tick it or delete it. The next one still comes." ] ]
}, {
  key: "places",
  name: "Places",
  route: "settings/locations",
  about: "Somewhere a gate or a block can name.",
  steps: [ {
    at: "#be-loc-section",
    say: "Save a place here, by address or by where you are now."
  } ],
  more: [ [ "Does the app track me?", "No. It reads where you are only when you press Here to save a place." ] ]
}, {
  key: "phone",
  name: "Put it on your phone or computer",
  route: "settings/about",
  about: "It opens like any other app, and stays signed in.",
  steps: [ {
    at: "#top-nav",
    say: "On an iPhone: open the app in Safari, tap Share, then Add to Home Screen. Sign in once more in the installed app."
  }, {
    at: "#top-nav",
    say: "On Windows: open the app’s installer, then paste your link when it asks. Without the installer, open the app in Edge and choose Install, in the ⋯ menu."
  } ],
  more: [ [ "It asks for my password again", "An installed app keeps its own sign-in. After that the device stays signed in, unless it goes a year without being used." ], [ "I forgot my password", "Ask the person who runs the server for a new setup link. Your data is not affected." ], [ "Sign out", "Settings, then About, at the bottom." ] ]
}, {
  key: "ask",
  name: "Ask the app to do something",
  route: "",
  about: "The field at the bottom of Now can use the app for you, on a computer or a phone.",
  steps: [ {
    at: "#nh-input",
    say: "Type what you want done in the app, or ask how something works, and press Enter."
  } ],
  more: [ [ "What can I ask for?", "Anything you can do on a page: “push everything after lunch by 30 minutes”, “move the essay block to tomorrow”, “put pens under the gym block”. Photo proof, disputes, money and passwords stay yours. “Undo that” takes back its last change to a plan, a grouping or a to-do." ], [ "Where does it work?", "On your computer and on your phone, with the computer off too. Anywhere but the desktop app with Claude Code, it needs a Claude API key (Settings, then Connections)." ], [ "What did it change?", "Settings, then AI changes, lists every change with its reason." ], [ "Tell it how to answer you", "Right-click the speech bubble in the bar at the bottom and choose Edit Coach preferences, or just tell it." ] ]
}, {
  key: "change",
  name: "Change the app",
  route: "",
  only: "copy",
  about: "Tell the app what you would like to be different. It makes small changes at once and writes up big ones for you to send.",
  steps: [ {
    at: "#nh-input",
    say: "Type what bothers you or what you wish the app did, in your own words, and press Enter."
  } ],
  more: [ [ "What counts as small?", "Light or dark, the highlight colour, the names of the tabs, and hiding the Calendar, Horizons or Lists tab. Each has an Undo, also in Settings, then Changes you asked for." ], [ "What happens to a big one?", "Nothing until you press Send. Then the person who runs your app reads it. If they accept it, it is built on their computer, and after they have looked at the result it goes into both your app and theirs, which are always the same version. Settings, then Changes you asked for, says where each one stands." ], [ "Who reads it?", "The person who runs your app reads the requests you send. They are not shown the rest of the conversation. Claude, the AI, reads what you write here." ] ]
}, {
  key: "keys",
  name: "Keyboard shortcuts",
  route: "",
  about: "Every hotkey, by where it works. On a Mac, ⌘ also works for Ctrl inside the app, except with Tab.",
  steps: [ {
    at: "#eg-panel-btn",
    say: "The eye fades everything on the screen, so someone beside you cannot read it easily. Press it again to bring it back." + (HELP_TOUCH ? "" : " Ctrl+Alt+P does the same.")
  } ],
  keys: HELP_KEYS,
  more: [ [ "A letter does nothing", "Letters and arrows are shortcuts only while you are not typing in a field. Press Esc to leave it." ], [ "Without a keyboard", "Hold a thing to open the menu a right-click opens. It has the same actions." ], [ "Change the look or the timezone", "Settings, then Display." ] ]
} ];

const SELF_HOSTED = {
  "Who can read it?": "Your password keeps out anyone using the app. Anyone who can sign in to your server, or to your account where it runs, could open its files.",
  "Who can see the token?": "The app never shows it again once saved. It is kept in a file on your server.",
  "I forgot my password": "On your server, run “sudo stay password”. It prints a link for choosing a new one. Your data is not affected.",
  "What happens to a big one?": null,
  "Who reads it?": "Claude, the AI, reads what you write here. Nobody else does."
};

const SELF_HOSTED_TOPICS = {
  change: {
    about: "Tell the app how you would like it to look. It makes these changes at once."
  }
};

function helpTopics() {
  const s = state.settings || {};
  const mine = HELP_TOPICS.filter(t => !t.only || t.only === "copy" === !!s.own_copy);
  if (!s.self_hosted) return mine;
  return mine.map(t => ({
    ...t,
    ...SELF_HOSTED_TOPICS[t.key],
    more: t.more.filter(([q]) => SELF_HOSTED[q] !== null).map(([q, a]) => [ q, SELF_HOSTED[q] || a ])
  }));
}

const helpTopic = key => HELP_TOPICS.find(t => t.key === key);

const HELP_FOR_PAGE = {
  "": "now",
  calendar: "calendar",
  map: "horizons",
  lists: "lists",
  "settings/qr": "gates",
  "settings/blocks": "blocks",
  "settings/today": "today",
  "settings/calendars": "gcal",
  "settings/recurring": "recurring",
  "settings/locations": "places"
};

function helpPageTopic() {
  const [top, sub] = currentRoute().split("/");
  return HELP_FOR_PAGE[top === "settings" ? `${top}/${sub}` : top];
}

function helpSeen() {
  return new Set(String((state.settings || {}).help_seen || "").split(" ").filter(Boolean));
}

function helpMark(key) {
  const seen = helpSeen().add(key);
  state.settings.help_seen = [ ...seen ].join(" ");
  apiSend("/api/settings", "PATCH", {
    help_seen: state.settings.help_seen
  }).catch(() => {});
}

const helpTour = {
  topic: null,
  at: 0,
  was: 0,
  timer: null
};

function helpFind(step) {
  for (const sel of [].concat(step.at)) {
    const el = [ ...document.querySelectorAll(sel) ].find(x => x.getClientRects().length);
    if (el) return el;
  }
  return null;
}

async function startTour(key) {
  const topic = helpTopic(key);
  if (!topic || !topic.steps.length) return;
  hideHelpOffer();
  helpMark(key);
  helpTour.topic = topic;
  if (currentRoute().split("/").slice(0, 2).join("/") !== topic.route) await goRoute(topic.route, true);
  if (helpTour.topic !== topic) return;
  document.body.classList.add("help-touring");
  await showTourStep(0);
}

function endTour() {
  if (!helpTour.topic) return;
  helpTour.topic = null;
  clearInterval(helpTour.timer);
  document.body.classList.remove("help-touring");
  [ "help-ring", "help-card", "help-shade" ].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.remove();
  });
}

function helpPart(id, cls) {
  let el = document.getElementById(id);
  if (!el) {
    el = document.createElement("div");
    el.id = id;
    if (cls) el.className = cls;
    document.body.appendChild(el);
  }
  return el;
}

async function showTourStep(n) {
  const topic = helpTour.topic;
  if (!topic) return;
  if (n >= topic.steps.length) {
    endTour();
    offerHelp();
    return;
  }
  helpTour.at = n;
  const step = topic.steps[n];
  helpTour.was = state.inbox.length;
  clearInterval(helpTour.timer);
  let el = helpFind(step);
  for (let i = 0; !el && i < 30 && helpTour.topic === topic; i++) {
    await new Promise(r => setTimeout(r, 100));
    el = helpFind(step);
  }
  if (helpTour.topic !== topic || helpTour.at !== n) return;
  if (el) el.scrollIntoView({
    block: el.offsetHeight < window.innerHeight / 2 ? "center" : "nearest"
  });
  const shade = helpPart("help-shade");
  shade.classList.toggle("help-through", !!step.done);
  const card = helpPart("help-card");
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-label", topic.name);
  const last = n === topic.steps.length - 1;
  card.innerHTML = `\n    <div class="help-count">${escHtml(topic.name)} · ${n + 1} of ${topic.steps.length}</div>\n    <div class="help-say" aria-live="polite">${escHtml(step.say)}</div>\n    <div class="help-acts">\n      <button class="be-btn-secondary" data-help="end">Close</button>\n      <span></span>\n      ${n ? '<button class="be-btn-secondary" data-help="back">Back</button>' : ""}\n      <button class="help-next" data-help="next">${last ? "Done" : step.done ? "Skip" : "Next"}</button>\n    </div>`;
  card.querySelector('[data-help="end"]').addEventListener("click", endTour);
  card.querySelector('[data-help="next"]').addEventListener("click", () => {
    const at = step.open && !step.done() && helpFind(step);
    if (at) at.click();
    showTourStep(n + 1);
  });
  const back = card.querySelector('[data-help="back"]');
  if (back) back.addEventListener("click", () => showTourStep(n - 1));
  if (!step.done) card.querySelector('[data-help="next"]').focus({
    preventScroll: true
  });
  placeTour(step);
  helpTour.timer = setInterval(() => {
    if (step.done && step.done()) {
      showTourStep(n + 1);
      return;
    }
    placeTour(step);
  }, 200);
}

function placeTour(step) {
  const el = helpFind(step);
  const ring = helpPart("help-ring");
  const card = document.getElementById("help-card");
  if (!card) return;
  const W = window.innerWidth, H = window.innerHeight, pad = 6;
  let r = null;
  if (el) {
    const b = el.getBoundingClientRect();
    r = {
      left: Math.max(2, b.left - pad),
      top: Math.max(2, b.top - pad),
      right: Math.min(W - 2, b.right + pad),
      bottom: Math.min(H - 2, b.bottom + pad)
    };
    if (r.bottom - r.top < 8 || r.right - r.left < 8) r = null;
  }
  ring.classList.toggle("hidden", !r);
  if (r) {
    Object.assign(ring.style, {
      left: `${r.left}px`,
      top: `${r.top}px`,
      width: `${r.right - r.left}px`,
      height: `${r.bottom - r.top}px`
    });
  }
  const cw = card.offsetWidth, ch = card.offsetHeight, gap = 10;
  let left = r ? (r.left + r.right - cw) / 2 : (W - cw) / 2;
  let top = (H - ch) / 2;
  if (r) {
    if (r.bottom + gap + ch < H) top = r.bottom + gap; else if (r.top - gap - ch > 0) top = r.top - gap - ch; else if (r.left - gap - cw > 0) {
      left = r.left - gap - cw;
      top = Math.max(gap, r.top);
    } else if (r.right + gap + cw < W) {
      left = r.right + gap;
      top = Math.max(gap, r.top);
    } else top = H - ch - 120;
  }
  card.style.left = `${Math.max(gap, Math.min(W - cw - gap, left))}px`;
  card.style.top = `${Math.max(gap, Math.min(H - ch - gap, top))}px`;
}

window.addEventListener("keydown", e => {
  if (e.key !== "Escape" || !helpTour.topic) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  endTour();
}, true);

function hideHelpOffer() {
  const el = document.getElementById("help-offer");
  if (el) el.remove();
}

function offerHelp() {
  hideHelpOffer();
  if (!(state.settings || {}).own_copy || CLARIFY_WINDOW || helpTour.topic) return;
  const seen = helpSeen();
  const key = seen.has("start") ? helpPageTopic() : "start";
  const topic = key && helpTopic(key);
  if (!topic || seen.has(key)) return;
  const el = helpPart("help-offer");
  el.innerHTML = `<div><b>${escHtml(key === "start" ? "Welcome" : topic.name)}</b>\n      <span>${escHtml(topic.about)}</span></div>\n    <button class="be-btn-secondary" data-offer="no">Not now</button>\n    <button class="help-next" data-offer="yes">Show me</button>`;
  el.querySelector('[data-offer="yes"]').addEventListener("click", () => startTour(key));
  el.querySelector('[data-offer="no"]').addEventListener("click", () => {
    helpMark(key);
    hideHelpOffer();
  });
}

const helpView = {
  q: "",
  open: null
};

const helpKeysOf = t => t.keys ? t.keys() : [];

function helpMatches(q) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const text = t => [ t.name, t.about, ...t.steps.map(s => s.say), ...helpKeysOf(t).flat(3), ...t.more.flat() ].join(" ").toLowerCase();
  const hits = helpTopics().filter(t => words.every(w => text(t).includes(w)));
  const named = t => words.some(w => t.name.toLowerCase().includes(w));
  return words.length ? [ ...hits.filter(named), ...hits.filter(t => !named(t)) ] : hits;
}

function renderHelp() {
  const el = document.getElementById("be-help");
  if (!el) return;
  if (!el.querySelector("#help-q")) {
    el.innerHTML = `<input type="search" id="help-q" class="se-input" placeholder="Search help" autocomplete="off">\n      <div id="help-list"></div>`;
    el.querySelector("#help-q").addEventListener("input", e => {
      helpView.q = e.target.value;
      helpView.open = null;
      renderHelp();
    });
  }
  const topics = helpMatches(helpView.q);
  const only = topics.length === 1 && helpView.q.trim();
  document.getElementById("help-list").innerHTML = topics.map(t => `\n    <details class="help-topic" data-topic="${t.key}"${only || helpView.open === t.key ? " open" : ""}>\n      <summary><b>${escHtml(t.name)}</b><span>${escHtml(t.about)}</span></summary>\n      ${t.steps.length ? `<ol>${t.steps.map(s => `<li>${escHtml(s.say)}</li>`).join("")}</ol>\n        <button class="be-btn-secondary" data-show="${t.key}">Show me</button>` : ""}\n      ${helpKeysOf(t).map(([where, keys]) => `<h4>${escHtml(where)}</h4>\n        <dl class="help-keys">${keys.map(([k, what]) => `<dt>${escHtml(k)}</dt><dd>${escHtml(what)}</dd>`).join("")}</dl>`).join("")}\n      <dl>${t.more.map(([q, a]) => `<dt>${escHtml(q)}</dt><dd>${escHtml(a)}</dd>`).join("")}</dl>\n    </details>`).join("") || emptyHtml("Nothing in Help matches that.");
  el.querySelectorAll("[data-show]").forEach(b => b.addEventListener("click", () => startTour(b.dataset.show)));
}

async function openHelp() {
  const key = helpPageTopic();
  endTour();
  helpView.q = "";
  helpView.open = key || "start";
  const q = document.getElementById("help-q");
  if (q) q.value = "";
  await goRoute("settings/help", true);
  const at = document.querySelector(`.help-topic[data-topic="${helpView.open}"]`);
  if (at) at.scrollIntoView({
    block: "start"
  });
}

async function initHelp() {
  const s = state.settings || {};
  const btn = document.getElementById("help-open");
  btn.classList.toggle("hidden", !s.own_copy);
  btn.addEventListener("click", openHelp);
  if (!s.own_copy) return;
  if (!s.timezone) {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const res = await apiSendData("/api/settings", "PATCH", {
      timezone: zone
    });
    if (res.ok) {
      state.settings = res.data;
      initTimezone();
    }
  }
  offerHelp();
}
