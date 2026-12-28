# STAY

**structure to anchor you**

Software that provides freedom through giving you control of the future. Free for any use that is not commercial.

![The Calendar page: a week of plans and events, with groupings and the to-do list beside it](docs/readme/calendar.png)

<p>
  <img src="docs/readme/phone-now.png" width="260" alt="The Now page on a phone: the block running, its tasks, and what comes next">
  <img src="docs/readme/phone-calendar.png" width="260" alt="The Calendar on a phone: one day, with the gates already met">
</p>

## What's the problem?

> Lacking self-control robs you of free will
> 
> — Russell Barkley, expert on Adult ADHD

ADHD is commonly understood as a deficit of executive function, which is one's ability to plan, focus, and self-regulate. From 1997 to 2016, the prevalence of ADHD (Attention-Deficit Hyperactivity Disorder) has increased from 6.1% to 10.2% according to [national population surveys](https://pmc.ncbi.nlm.nih.gov/articles/PMC9616454/). The reasons for this increase is unclear, but the fact is that increasing numbers of people have trouble self-regulating: a fact which almost certainly is related to the amount of time tech companies spend optimizing addicting social media algorithms. **We need to develop systems that allow us to be able to regain control over systems that take our attention away from us.**

## What's the solution?

> Humankind cannot gain anything without first giving something in return. To obtain, something of equal value must be lost. That is Alchemy's first law of Equivalent Exchange
> 
> — Alphonse Elric, protagonist of Fullmetal Alchemist: Brotherhood

The STAY software is a piece of personal management software (similar to to-do lists, calendars, etc.) that takes a radical view towards treating executive dysfunction: instead of treating it as our responsibility to internally self-regulate in a world that unfairly increasingly demands our attention, we should be able to fight back by making our obligations _as clear as possible at every point in time_.

The main principle of this software: everything that one needs to know should be easy to reach, accessible from any platform. There are four pages, and a capture bar under all of them:

* **Now:** the block that is running, its tasks, and what comes next. Nothing else. Typing in its field when you are stuck gets one small step back.
* **Calendar:** for all time related tasks and activities, a week at a time (the first picture above). What is drawn on it:
  * **Plans**: One day, written as text, one line for each stretch of time: `13-14:30. Work: Write the report`. Tasks go under a line.
  * **Events**: Specific scheduled events on a given day, read from Google Calendar.
  * **Blocks**: Larger recurring blocks of time scheduled out on a weekly basis.
  * **Gates**: Endpoints which verify that you did something at a specific point in time (below).
  * **Groupings and to-dos**: Beside the week, tasks grouped into blocks that have no time yet, and the to-do list under them. Drag either onto a day.
* **Horizons:** the longer view, from projects and their next actions up through areas of accountability, goals, vision and purpose.
* **Lists:** folders, lists and documents for whatever is worth keeping and is not a commitment.
* **Capture:** There is a capture bar at the bottom of the screen for any thought that you feel like you need to write down without getting distracted from your current task. Clarify, beside it, takes what was captured one thing at a time and files it.

**Horizons**, with projects under their areas:

![The Horizons page: projects grouped by area, each with its next actions](docs/readme/horizons.png)

**Lists**, with a document open:

![The Lists page: folders on the left, one folder's contents in the middle, and a packing list open on the right](docs/readme/lists.png)

**Gates** check a place or a photo:

* Integrate [NFC tags](https://www.neural-revolution.com/post/adhd-brain-hacks-nfc-tags) to serve a unique URL specified by the app to verify you are exactly where the tag is, or have a photo judged
* Can be connected to commitment contract software such as [Beeminder](https://www.beeminder.com/overview) to provide an accountability mechanism

![The Gates page in Settings: three gates, how today stands, and charging switched off](docs/readme/gates.png)

There are many more features not mentioned here, but they enhance these key components as opposed to adding to them. In addition, your instance of the app can be accessible on all platforms via web URL.

The pictures show made-up data.

This is a productivity workflow largely derived from Getting Things Done by David Allen. Read a summary about it in [GTD in 15 minutes - A Pragmatic Guide to Getting Things Done](https://hamberg.no/gtd). This system takes mostly from Allen's workflow, but we incorporate his emphasis on flexibility with the ability for users to determine their own level of self-imposed structuring:
* By introducing user configurable gates and monetary enforced deadlines, we acknowledge that external stakes are an important aspect of self-regulation.
* By introducing user configurable time blocking, we emphasize that the ability to structure ones time in weekly time blocks allows the user to portion their time appropriately.

## Install it

You run it yourself, on a small server of your own. A free one from Oracle is enough. Your data stays on it: there is no account with me, nothing is sent to me, and I cannot see or reach your copy.

1. **Get a server** with Ubuntu 24.04. [INSTALL.md](deploy/selfhost/INSTALL.md) goes through a free one, click by click. Allow about 45 minutes the first time.
2. **Run one line** on it:
   ```
   curl -fsSL https://github.com/quentinhicks/stay/releases/latest/download/stay | sudo bash -s install
   ```
   It asks you to sign in to [Tailscale](https://tailscale.com), which gives the server a safe address for free, and ends with a link for choosing your password.
3. **Open that link** on your phone and add it to the Home Screen. On Windows, install [STAYSetup.exe](https://github.com/quentinhicks/stay/releases/latest) and paste the link into it.

New versions install themselves at night. Your data is copied first, and a version that does not start is taken back. `sudo stay help`, on the server, lists everything else.

The AI parts (photo gates, and the field on Now) need [a Claude API key of your own](https://platform.claude.com), which Anthropic bills to you. Everything else works without one.

## How it runs

Flask serves JSON and a few static pages, and one SQLite file holds everything. The pages are plain JavaScript, with no framework and no build step. On the server, `stay.service` is the app, `stay-judge.timer` decides the gates every five minutes, and `stay-update.timer` looks for a new version each night. The app listens on the server itself only, and Tailscale publishes it over HTTPS. Every page but the sign-in asks for your password.

A missed gate can charge real money through [Beeminder](https://www.beeminder.com/overview), but only after you connect your own account and switch charging on.

## Licence

[PolyForm Noncommercial 1.0.0](LICENSE): use it, change it and share it for anything that is not commercial. There is no warranty and no promise of support.
