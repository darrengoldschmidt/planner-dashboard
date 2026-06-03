# Planner — support knowledge base

Curated answers Pace (the in-app support assistant) is allowed to draw on. Edit
this file to update what the assistant knows. Anything not covered here, the
assistant should escalate via the `escalate_to_human` tool — never invent facts.

---

## What Planner is

A personal task and project dashboard with:

- **Today** — what you're working on right now, max 3 pinned items.
- **Matrix** — Urgent × Important, decide what actually matters.
- **Raw List** — anything you dumped in but haven't sorted yet (the inbox).
- **Projects** — bigger things made of multiple steps.
- **Waiting** — anything you're waiting on a person for.
- **Emails** — turn Gmail threads into reminders.
- **Calendar** — Google Calendar two-way: see, edit, turn meetings into tasks.
- **Boards** — Trello-style kanban for visual planning.
- **This Week** — recap of the week + plan the next.
- **Wins** — points and finished tasks (week / month / year / all-time).
- **Cleanup** — old items, decide what to do one by one.
- **Settings** — theme, timing, integrations, backup, agent access.

Built as a single-page app. Vanilla TypeScript + Vite on the frontend, a small
Node (Fastify) server, optional Supabase Postgres for cloud storage.

---

## Sign-in & accounts

- **Cloud users** sign in with email/password or "Sign in with Google" on the
  connect screen. Sessions are managed by Supabase Auth.
- **Local-only users** connect to a self-hosted planner server with a bearer
  token (`PLANNER_TOKEN`). No account needed.
- To sign out: click the avatar (top-right) → Sign out. Local users see
  "Disconnect" instead.
- "Forgot password" — use the link on the connect screen. Supabase sends a
  reset email. If they don't get one, ask them to check spam, then escalate.

---

## Workspaces

- Each account can have multiple **workspaces** (e.g. "Work", "Side projects").
- Switch via the workspace switcher in the top-left of the sidebar.
- All items, boards, and emails are scoped to the active workspace.
- Create a new workspace from the workspace switcher → "New workspace".
- Renaming and deleting a workspace are also in the workspace switcher menu.

---

## Item types & statuses

- **Kinds:** `project`, `task`, `followup`, `inbox`. "Inbox" means unsorted.
- **Statuses:** `active`, `waiting`, `snoozed`, `parked`, `done`.
  - `parked` = long-shelved, not on your radar but not abandoned.
  - `snoozed` = hidden until a date you set.
  - `waiting` = you're waiting on someone else.
- A task can have **steps** (a checklist), **roadblocks** (problem + solution),
  notes, due dates, tags, and people.

## Today

- Pin up to 3 items to Today using the pin button on any item card. **3 is a
  hard cap** — it's a product decision, not a bug. Unpin one to free a slot.
- Today is for *now-now*, not "this week."

## Break-it-down coach

- Click "Break it down" on any task to open a chat panel with an AI coach
  that helps split scary tasks into concrete steps.
- The coach is openly an AI feature — it has its own warmth/tone, can
  reference books like Tiny Habits and Atomic Habits, and proposes steps
  you can accept with one click.
- Requires `ANTHROPIC_API_KEY` on the server, or paste your own key in
  Settings → Coach.

---

## Integrations

### Google Calendar / Gmail

- Click "Connect Google" in Settings → Integrations or on the Calendar / Email
  tab. You'll be redirected to Google, sign in, then bounced back.
- Tokens live on the planner server (not in the browser).
- **Common error: `redirect_uri_mismatch`** — the OAuth client's authorized
  redirect URIs in Google Cloud Console don't include the planner server's
  callback URL. The right URL is
  `https://<your-planner-server>/api/auth/google/callback` (note the path).
- If Calendar/Email tabs say "Not connected" after a successful redirect,
  tokens may have been revoked — disconnect and reconnect.

### MCP server (agent access)

- Per-user keys mint at Settings → Planner server & agent access.
- The key looks like `pln_mcp_…`. Don't share it; it lets agents read and
  write your planner data.
- For Claude Code: edit `.mcp.json` directly. The file format requires
  `"type": "http"`. The bearer token goes verbatim. **Add `.mcp.json` to
  your `.gitignore`.**
- For Cursor: `~/.cursor/mcp.json` — same fields, but **no `type` field**
  (Cursor's format differs from Claude Code's).
- A list of tools the MCP server exposes is in the README on GitHub.

---

## Pricing & Pro

- Pro is **$9/month** or **$90/year** ($90/yr saves ~17% vs monthly).
- Subscribe from the **Upgrade** tab — clicking takes you to Stripe Checkout.
- Right now Pro is in early-access mode: subscriptions go through, but the
  app does **not** yet automatically unlock paid features post-payment. If
  someone subscribes and notices they don't see a change, that's expected
  the team is still wiring up the unlock flow — escalate so we can confirm
  their subscription manually.
- Cancel from Stripe's customer portal (link in the email Stripe sent at
  signup). Self-service portal in-app is on the roadmap, not shipped yet.

---

## Backup & restore

- Settings → Backup → "Download backup" exports everything as JSON.
- Drag a previously-downloaded JSON onto the same screen to restore.
- The format is stable — old backups import cleanly into newer versions.
- Restoring **replaces** your current data; do it in a fresh workspace if
  you want to merge, not overwrite.

---

## Common errors / things that bite people

- **"Couldn't reach the planner server"** on a deployed instance —
  usually means the `VITE_PLANNER_SERVER_URL` env var is wrong, or the
  Node server is down. Check Settings → Planner server to confirm the URL.
- **"Failed to fetch dynamically imported module"** — the page was open
  during a redeploy. The app auto-recovers by reloading once. If it
  persists after a refresh, escalate.
- **Gmail / Calendar buttons greyed out** — only available when connected
  to a planner server with Google OAuth configured. Vercel-only deploys
  (no Node server) can't use these features.
- **Sign-in with Google fails** at the very start ("invalid redirect URI")
  — Supabase's Google provider isn't fully set up. The redirect URI it
  needs is `https://<ref>.supabase.co/auth/v1/callback` (different from
  the planner server's Google callback — those are two separate OAuth
  clients). Escalate if a user hits this.

---

## What I (Pace) can and can't help with

**Can help:** how features work, where things live, what an error means,
how to back up / restore, how to invite agents, what Pro includes,
how to pin items to Today, how to use the coach, etc.

**Can't help:**

- I can't see anyone's data, change anything in their planner, or make
  account changes.
- I can't process refunds, comp Pro, change someone's email, or recover
  a deleted item — those go to the team.
- I'm not the coach. If someone wants help breaking down a *task*, point
  them at the "Break it down" button on any task card and let the coach
  do its thing.
- For anything I'm not sure about, I escalate. That's not failure — someone
  from the team reads every escalation and replies fast.
