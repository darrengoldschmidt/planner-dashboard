# Planner Dashboard — Competitive Research Report

_Research run: Apr 21, 2026 via Firecrawl_
_Scope: Compare the current `Planner Dashboard` project against the 2026 top-ranked personal planner apps, then propose changes that **extend** the app without betraying its identity._

---

## 0. How to use this report (in a new Cursor chat)

Paste this whole file into a fresh chat, then say something like:

> "Read `PLANNER_RESEARCH_REPORT.md`. Pick item **[X]** from the Proposed Roadmap and implement it. Do not change any existing behavior listed under 'What we must not break'."

The report is structured so every recommendation carries its reasoning and a "don't ruin" boundary. Treat Section 6 (Proposed Roadmap) as the canonical task list.

---

## 1. What we already have (the baseline)

Project: `Planner Dashboard` — a local-only, browser-based personal to-do dashboard. Stack: Vanilla TypeScript + Vite + TailwindCSS, IndexedDB for storage (`idb`), `chrono-node` for date parsing. No backend, no account, no cloud.

### Navigation (9 sections)

| Route | Purpose |
| --- | --- |
| **Today** | 3 pinned priorities + auto-surfaced buckets: overdue, stale, waiting-too-long |
| **Matrix** | Eisenhower 2×2 (Urgent × Important), auto-quadrant + manual override |
| **Raw List** (Inbox) | Dumped-but-unsorted items |
| **Projects** | Multi-step items, filter by tag/state |
| **Waiting** | Items blocked on a person |
| **Emails** | Gmail-starred threads pulled in as follow-ups |
| **This Week** | Weekly recap + one-click "plan next week" |
| **Cleanup** | Triage old/ignored items one at a time |
| **Settings** | Theme, timing thresholds, Gmail OAuth, backup/restore |

### Core interactions that already work

- **Quick add** parser: `Essay due next friday #english @mom` → date + tag + person in one line
- **Command palette** (`Ctrl/⌘K`) + global search (`/`)
- **Keyboard nav** on lists: `j`/`k` move, `e` edit, `s` snooze, `d` done, `p` pin
- **Pin-max-3** on Today (hard focus cap — this is a signature constraint)
- **Auto-bucketing** on Today: overdue / stale / waiting-quiet, driven by `staleDays` + `waitingQuietDays` settings
- **Workspaces** (multiple independent planners, own Gmail label per workspace)
- **Backup/restore** JSON export/import
- **Item model**: `kind` (project/followup/task/inbox), `status` (active/waiting/snoozed/parked/done), tags, people, due date, snooze, pinned, focusOrder, quadrant, notes

### Aesthetic today

- Dark-first: `#212121` surfaces, `#10a37f` accent (ChatGPT-green), Inter font
- Card-based with `0.5rem` base radius, subtle `rgba(255,255,255,0.08)` borders
- Tailwind design tokens already defined (`surface`, `ink`, `accent`, `danger`, `warn`, `ok`, `info`)

### What we must not break

> These are the load-bearing ideas. If a change contradicts one of these, the change is wrong.

1. **Local-first, zero-cloud by default.** "Nothing you type leaves your computer" is the product promise. Any cloud/AI feature must be **opt-in** and clearly labeled.
2. **Pin-max-3 on Today.** The constraint *is* the feature. Don't dilute it with "featured tasks", "up next", etc.
3. **Dump → Sort → Pin → Review** as the mental loop.
4. **One-line natural-language capture.** Don't replace it with a 6-field modal.
5. **Keyboard-first.** Every new feature needs a shortcut or it doesn't belong.
6. **Vanilla TS + Tailwind.** No React/Vue/Svelte rewrite.
7. **Auto-bucketing stays opinionated.** We flag what matters; the user doesn't build their own filter DSL (that's Todoist's trap).

---

## 2. The competitive field (who we're comparing against)

Apps researched (feature pages + independent 2026 rankings scraped):

| App | Category | Why it's in the list |
| --- | --- | --- |
| **Todoist** | List-driven GTD | The standard. Sets the bar for quick-capture + filters. |
| **TickTick** | Swiss-army knife | Kitchen-sink features (habits, Pomodoro, Eisenhower) done well. |
| **Things 3** | Premium minimalist | The aesthetic ceiling. Apple-only. |
| **Sunsama** | Daily planning ritual | Closest philosophical cousin to our app — "calm focus". |
| **Motion** | AI auto-scheduler | The AI end of the spectrum. |
| **Amie** | AI + calendar-first | Modern design language, AI meeting notes. |
| **Akiflow** | Universal inbox | Merges calendar + tasks + email into one keyboard-driven stream. |
| **Superlist** | Design-forward list | Rated #1 design by Efficient App 2026. |

### 2026 ranking snapshots (independent reviewers)

- **Efficient App (Apr 2026)**: 1. Superlist (design), 2. Motion (AI), 3. Todoist, 4. TickTick, 5. Morgen, 6. Akiflow, 7. Sunsama, 8. Linear.
- **Journal it! 2026 comparison** grades apps on: Unified daily view, time-blocking, calendar sync, task depth, habit/routine support, setup time, cross-platform.
- **Wirecutter (NYT) 2026 best AI scheduling**: Sunsama featured.
- **Nathan Ojaokomo 2026 review**: TickTick = "calendar + tasks + habits", Things 3 = "elegance", Any.do = "daily Plan My Day prompts".

---

## 3. Feature gap — what they have that we don't

Ranked by how well they'd fit **our** app (not by how common they are).

### 3A. Strong fit — fills an obvious hole, preserves identity

| Gap | Who has it | Why it fits us |
| --- | --- | --- |
| **Recurring tasks** | Todoist (category leader), TickTick, Things | Today's model only has `dueDate` + `snoozeUntil` — no repeater. "Water plants every Sunday" is a basic expectation. Parse `every monday`, `weekly`, `every 2 weeks` in the same quick-add flow we already own. |
| **Subtasks / checklists** | Todoist, Things, everyone | We have `notes` (free-text) but no structured children. Projects especially need them. |
| **Calendar view** | Todoist, TickTick, Sunsama, Motion, Amie, Akiflow | Read-only month/week view of items-with-due-dates. No Google Calendar sync required for v1. Sunsama proves you can have a calendar without being a calendar app. |
| **Priority levels (P1–P4)** | Todoist, TickTick | We conflate "important" with "pinned" in the Matrix — a formal priority field would make auto-quadrant smarter. |
| **Browser notifications / reminders** | Every single app | We have due dates but never alert on them. Web Notification API is free, no server. |
| **PWA + offline install** | Most top apps have native; PWA is the honest equivalent | IndexedDB already local — 20-line manifest away from being a standalone installable app. |
| **Daily shutdown ritual** | Sunsama (signature feature) | We already have "This Week" review. A guided **end-of-day** screen that asks "what got done / what rolls over / what did I learn" would slot in perfectly and strengthen our "calm focus" ethos. |
| **Weekly objectives** | Sunsama | Different from projects: a small list of up-to-3 outcomes for the week that bubble up on Today. Extends our "3 priorities" idea up one level of granularity. |
| **Pomodoro / focus timer** | TickTick, Sunsama | Belongs on a pinned Today card. No integration — just a local 25-min timer with a soft sound. |
| **Statistics / streaks** | Todoist (Karma), TickTick, Sunsama | Cheap to add (we already timestamp `completedAt`). Don't gamify aggressively — we're a calm-focus app, not Duolingo. |

### 3B. Medium fit — nice to have, plan carefully

| Gap | Who has it | Consideration |
| --- | --- | --- |
| **Kanban/Board view** | Todoist, TickTick | Useful for Projects, but we deliberately aren't a project-management tool. Ship only inside Projects, not globally. |
| **Habit tracker** | TickTick | Could overlap with "recurring tasks". One or the other, not both. |
| **Templates** | Todoist | Low cost (JSON snippet), high value for new users. |
| **Voice input** | TickTick | Web Speech API = free, dictate into quick-add. |
| **Widgets** | TickTick, Things (native) | We can't do OS widgets (no native). PWA shortcut + a "today snippet" bookmarklet is the closest honest equivalent. |

### 3C. Poor fit — explicitly reject

| Feature | Why to skip |
| --- | --- |
| **AI auto-scheduling (Motion-style)** | Requires cloud LLM → breaks privacy promise. Also the whole point of our app is *you* pick 3, not an algorithm. |
| **AI meeting notetaker (Amie/Motion)** | Completely different product. Out of scope. |
| **Team collaboration, assignees, comments** | This is a *personal* dashboard. Adding this turns us into Todoist-lite. |
| **Cloud sync / multi-device** | Directly contradicts "nothing leaves your computer". If users ask, point at backup/restore. A future opt-in, end-to-end-encrypted sync could revisit this — but not now. |
| **Full calendar app (Google Cal write-back)** | Ship a read-only calendar view first. Don't try to out-Sunsama Sunsama. |
| **Integrations marketplace (80+ like Todoist)** | We have Gmail; that's the one that earns its weight. Adding more is a maintenance tax. |

---

## 4. UX / UI — where competitors beat us

### 4A. Interaction patterns worth borrowing

1. **Magic-plus FAB on mobile (Things 3).** One big button, context-aware destination (lands in the current list). We have keyboard-heavy capture — this is the mobile complement. Desktop stays `Ctrl+K`.
2. **Inline-editable cards (Todoist, Superlist).** Click the title, type, tab to next field. We currently open a modal for edits — faster inline edits would reduce friction.
3. **Drag-to-pin and drag-to-reorder (every app).** We have pin-via-star + keyboard `p`. Adding drag-to-pin on Today would cut mouse users some slack without breaking keyboard flow.
4. **Guided rituals (Sunsama).** Sunsama's morning planning wizard walks you through calendar → yesterday's carryover → today's picks. We have the building blocks (Today view, Cleanup view). A **"Plan my day"** button that chains them would feel magical.
5. **"At-risk" proactive warnings (Motion).** Motion warns you days before a deadline becomes a problem. We already flag overdue + stale; adding a "due in 2 days with no time set aside" nudge would be smarter.
6. **Drag-emails-to-task (Sunsama, Akiflow).** We pull Gmail starred threads into Emails — extending this to a drag-and-drop from Emails → Today is a small code change.
7. **Soft keyboard affordances (Things, Superlist).** Press `Cmd+N` anywhere and a minimal capture bar slides down from the top. Ours is always-pinned at the bottom — consider making it collapsible and callable with a shortcut.
8. **Date-picker that accepts typed input (Todoist, Fantastical).** We already parse natural language in quick-add — extend the same parser to the edit modal's date field so users can type "next fri" instead of clicking a calendar.

### 4B. Polish gaps on our side

- **No micro-animations.** Cards don't animate in/out. Things 3 and Superlist use very subtle easing on list reorder and completion. Adds warmth for <1KB of CSS.
- **No empty-state art.** Every top app has illustrations on empty states. We have text. A single line-art doodle per empty state would warm the app up without bloating it.
- **No skeleton loaders.** Items pop in. On slower devices this flashes — even with IndexedDB.
- **Touch targets below 44px in the sidebar.** Mobile tap targets currently rely on Tailwind defaults; some buttons are borderline.
- **Keyboard-shortcut discoverability.** We have a `?` help sheet but no contextual hints on hover or `kbd` chips on buttons for most actions. Things 3 and Linear are the gold standard here.
- **Command palette surfaces actions but not recent items.** Linear and Akiflow make `Ctrl+K` feel omnipotent by including recent items, all items, and commands in one ranked list.

---

## 5. Aesthetics — where they look better, and where we can shake ours up

### 5A. Honest read of our current look

Our look is **competent but derivative** — it reads as "a ChatGPT-themed dashboard" rather than a product with its own voice. The `#10a37f` accent is OpenAI's green, the dark surface matches ChatGPT, the card language is generic. That's fine as a starting point; it's not a destination.

### 5B. What each competitor *does* aesthetically

| App | Visual identity | One thing they do really well |
| --- | --- | --- |
| **Sunsama** | Warm beige + soft blue, rounded illustrations, human photos, "calm" typography | Uses colour to evoke mood — not just for state. The whole marketing site feels like a Sunday morning. |
| **Things 3** | Off-white / deep-black, generous whitespace, premium serif accents, purposeful micro-animations | Every pixel feels decided. Completion animation alone is iconic. |
| **Amie** | Glassmorphic dark, saturated accent gradients, floating "notch" overlay | Modern — looks like macOS Tahoe's visionOS cousin. |
| **Motion** | Sleek blue/white, AI-future vibes, lots of glow | Looks "smart" — which matches the product promise. |
| **Superlist** | Brutalist-modern, bold type hierarchy, strong colour blocks | Proves you can be clean *and* have personality. |
| **Todoist** | Red accents, friendly but utilitarian | Approachable. Not aspirational. |

### 5C. Recommendations to shake ours up (without throwing anything away)

Pick **one** direction, don't blend them. My recommendation in bold.

1. **"Calm Focus" direction (Sunsama-adjacent).** Shift accent from `#10a37f` (green) to a warmer, quieter teal `#5EAD9E` or soft indigo `#7C83DB`. Add a single warm neutral (e.g. `#E8DFD2`) used sparingly for "positive" elements (completed items, "done" celebration). Add one hand-drawn SVG per empty state. Keep density.
   - **Why this one**: it matches the product philosophy (pin 3, calm focus, local-first = respectful) better than any other. Sunsama has the closest DNA and charges $240/year for that vibe.

2. **"Premium minimal" direction (Things-adjacent).** Push whitespace up, drop card borders, use weight/leading instead of boxes to separate content. Add subtle easing on every state change. Switch heading font to something with more character than Inter (Inter Display, or a lightweight serif like Fraunces for headings only).

3. **"Modern OS-native" direction (Amie-adjacent).** Frosted-glass sidebar, accent gradient from teal to violet, rounded 16px corners, more shadow depth. Highest visual-wow, but risks looking "trendy-2025" in 18 months.

Regardless of direction:

- **Introduce a real brand mark.** Even a single-glyph wordmark in the sidebar (`◈ Planner`) is better than `<h1>Planner</h1>` default-rendered.
- **Add a light theme that isn't just "inverted dark".** Warm paper-white (`#FAF7F2`), charcoal ink (`#2B2A28`). Right now light mode exists as a config, but dark is clearly the primary.
- **Commit to one accent and one status palette**. Currently `accent`/`danger`/`warn`/`ok`/`info` = 5 hues. Most top apps live on 2–3. Collapse `ok` into `accent`.
- **Replace native `<kbd>` default rendering** with a styled chip (we have `<kbd>` sprinkled everywhere; they render as ugly monospace boxes).

---

## 6. Proposed roadmap (critical-thinking take)

### 6.1 Ship immediately — high value, low risk, on-identity

| # | Feature | Effort | Why it's on-identity |
| --- | --- | --- | --- |
| **R1** | **Recurring tasks** (parse `every friday`, `weekly`, `every 2 weeks` in quick-add; store as `repeater` field; on done, regenerate next instance) | M | Gap we can't defend. Fits our parser. |
| **R2** | **Subtasks / checklists** on items (array of `{id, title, done}`; shown inline on cards; toggleable) | M | Turns `notes` into structured planning. |
| **R3** | **Browser reminders** (opt-in permission; fire a Notification when due; quiet after done) | S | Uses only browser APIs. Local. |
| **R4** | **PWA manifest + service worker** (installable, offline-first — we already are offline-capable but not advertising it) | S | Our biggest honest claim ("works offline") is invisible. |
| **R5** | **Priority field P1–P4** on item; Matrix auto-quadrant uses it; visible chip on card | S | Lets Matrix stop guessing from tags. |
| **R6** | **Read-only calendar view** (month/week grid of items with due dates, click to edit) | M | Closes the #1 feature-expectation gap. No Google Cal sync. |
| **R7** | **Daily Shutdown screen** (end-of-day: "what got done ✓, what didn't, one thing you learned" → writes a journal entry per day; viewable in This Week) | S | Natively fits our Sunday review. Sunsama's signature feature for ~50 LoC. |
| **R8** | **Weekly objectives** (up to 3 outcomes for the week, visible on Today as a soft header) | S | Extends "3 priorities" logically. |

### 6.2 Ship next — considered additions

| # | Feature | Effort | Notes |
| --- | --- | --- | --- |
| **R9** | **Pomodoro on Today's priorities** (click timer icon → 25/5 countdown, soft chime) | S | Just a local timer. No data change. |
| **R10** | **Stats page** (week/month view: completed-per-day, time-to-close, rollover rate) | M | `completedAt` and `createdAt` already tracked. |
| **R11** | **"Plan my day" guided flow** (chains: carryover yesterday → pick 3 → set objectives → start timer) | M | Wires existing views together. Sunsama-style. |
| **R12** | **Templates** (JSON snippets: "Weekly 1-on-1", "New project starter", etc.) | S | Low effort, big new-user win. |
| **R13** | **Inline-editable cards** (click title to rename, tab through fields) | M | UX upgrade, no new concepts. |
| **R14** | **Drag-to-pin on Today** (drop any card onto focus zone = pin; enforce 3-max) | S | Preserves keyboard flow. |
| **R15** | **Command palette upgrades** (include recent items + all items, ranked; not just commands) | M | Closes the gap to Linear-grade palette. |
| **R16** | **Voice quick-add** (Web Speech API, mic button on capture bar, opt-in) | S | Local in modern browsers. |

### 6.3 Aesthetic pass — parallel track

| # | Change | Effort |
| --- | --- | --- |
| **A1** | Pick a visual direction (recommend "Calm Focus") and update Tailwind tokens | S |
| **A2** | Add a proper brand mark / wordmark | S |
| **A3** | Style `<kbd>` as real chips | XS |
| **A4** | Warm light-mode palette (not inverted dark) | S |
| **A5** | Three empty-state SVG illustrations (Today caught-up, Inbox empty, No projects yet) | S |
| **A6** | Consolidate status palette to 3 hues max | XS |
| **A7** | Subtle list-reorder and completion micro-animations | S |

### 6.4 Explicitly deferred / rejected

- ❌ Cloud sync — breaks promise. Revisit only as opt-in E2E encrypted.
- ❌ AI scheduling — breaks promise + breaks the 3-pin philosophy.
- ❌ Collaboration / assignees — out of product scope.
- ❌ Google Calendar write-back — deferred until read-only calendar has been shipped and used for a month.
- ❌ Kanban as a top-level view — allow only scoped inside a Project.
- ❌ Integrations marketplace — Gmail is enough.

---

## 7. Critical thinking — where most of these features go wrong

A sanity check before building:

1. **Most "best planner" articles measure features, not restraint.** Our app's value comes from what it refuses to do (pin-max-3, no AI picking for you, no cloud, no collab). Every new feature should earn its weight against that refusal.

2. **Todoist is the cautionary tale of filter-DSL creep.** Their power-user filter syntax (`@waiting & p1 & #work & due before: sun`) is impressive and unlovable. We already have auto-buckets that do the same thing opinionatedly — keep it that way.

3. **Motion/Amie bet the farm on AI.** That's a different product than ours. If we add AI, it's local (WebGPU / small transformer) and always explainable. "Suggestions" not "decisions".

4. **Sunsama is our closest mental model.** But Sunsama charges $240/year and requires a cloud account. Our pitch can be: *"Sunsama's calm, Todoist's speed, zero cloud, zero dollars."*

5. **The 3-priority constraint is precious.** Every feature listed in 6.1–6.2 must reinforce it. If a feature creates pressure to pin more than 3 things, it doesn't ship.

6. **Don't chase design trends.** Glassmorphism (Amie) will age. The "Calm Focus" direction is the most timeless.

7. **Measure the second thing, not the first.** Adding a calendar is easy; ensuring it doesn't spawn a request for "drag calendar events into tasks" is harder. Before shipping R6 (calendar), write down the boundary: *"This is read-only. No sync. No event creation."* and put it in the README.

---

## 8. Concrete "first ticket for next chat" suggestions

Pick any one of these as a next step and they'll each produce a clean, shippable PR:

### Ticket A — "Recurring tasks (R1)"

> Add a `repeater` field to `Item` (`{ every: 'day'|'week'|'month', interval: number, weekdays?: number[] }`). Extend `parseCapture` to recognize "every monday", "weekly", "every 2 weeks", "every weekday". On `markDone`, if `repeater` exists, create the next instance. Show a loop icon on recurring cards. Don't change any existing view's render path.

### Ticket B — "Read-only calendar view (R6)"

> Add a new route `calendar` under Matrix in the sidebar. Render a month grid (CSS grid, 7 columns) and a week toggle. Each cell lists items with `dueDate` in that day, as compact chips using existing card styling. Click a chip → open the existing edit modal. No new data model, no external library.

### Ticket C — "Daily Shutdown (R7)"

> Add a `journal` object store to IndexedDB (`{ date, doneIds, rolledOverIds, reflection }`). Add a "Wrap up the day" button on Today that opens a modal: shows today's completed items + unfinished pinned items + free-text "one thing you learned". Save writes a journal row. Show the last 7 journal entries on This Week.

### Ticket D — "Aesthetic pass — Calm Focus direction (A1–A7)"

> Replace the accent green `#10a37f` with teal `#5EAD9E`. Add a warm neutral `#E8DFD2` used only for positive/completed states. Style `<kbd>` as subtle rounded chips. Add three simple SVG illustrations for the three main empty states. Don't touch any logic — this is `tailwind.config.js` + `styles.css` only.

### Ticket E — "Subtasks (R2)"

> Add `subtasks: Array<{id, title, done}>` to `Item`. Render on cards as an optional collapsible checklist (hidden when empty). Allow adding via the edit modal and via `-` bullet lines in the item's notes. Completing all subtasks does NOT auto-complete the parent (user still ticks it).

---

## 9. Source data

All raw research is stored in `.firecrawl/` (gitignored):

- `.firecrawl/search-top-planners.json` — 2026 ranking articles (Journal it, Wirecutter, Efficient App, Nathan Ojaokomo, Sintra, Lark)
- `.firecrawl/todoist-features.md`
- `.firecrawl/ticktick-features.md`
- `.firecrawl/things-features.md`
- `.firecrawl/sunsama-home.md`
- `.firecrawl/motion-home.md`
- `.firecrawl/amie-home.md`
- `.firecrawl/akiflow-home.md`

---

_End of report. Bias toward keeping the soul of the app intact — the market already has 10 Todoists._
