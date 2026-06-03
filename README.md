# Planner Dashboard

Your personal to-do dashboard. Runs locally with a tiny Node server (SQLite) + a browser UI. The same server exposes an **MCP endpoint** so agents like Claude Code, Claude Desktop, and Cursor can read and write your tasks directly.

## Run it

```bash
npm run install:all   # root + server deps
npm run dev           # launches the server (:4317) and the web UI (:5173)
```

Or on Windows, just double-click `start.bat` — it handles first-time installs automatically.

On first boot the server prints a bearer token and saves it to `server/data/token`. The web UI will prompt you to paste it into a "Connect to server" screen once. If you're on the same machine, leave the server URL blank — the Vite dev server proxies `/api/*` and `/mcp` to `http://localhost:4317` automatically.

## Letting AI agents drive the planner

The server exposes an **MCP (Model Context Protocol)** endpoint over both:
- **Streamable HTTP** at `<server URL>/mcp` (for Claude Code, Cursor, and any remote MCP client)
- **stdio** at `server/dist/mcp/stdio.js` (for Claude Desktop's `mcp.json`)

Tools exposed to agents (full surface — agents can drive every part of the dashboard):

- **Workspaces:** `list_workspaces`, `set_active_workspace`, `create_workspace`, `update_workspace`, `delete_workspace`
- **Capture & read:** `add_task`, `list_items`, `get_item`, `search`, `list_today`, `list_this_week`, `list_stale`
- **Triage:** `update_item`, `delete_item`, `set_status`, `append_note`, `pin_to_today`, `unpin_from_today`, `reorder_focus`, `set_quadrant`, `set_color`, `add_roadblock`, `resolve_roadblock`, `add_step`, `toggle_step`, `remove_step`, `bulk_set_status`, `bulk_delete`, `bulk_tag`
- **Boards (kanban):** `list_boards`, `create_board`, `update_board`, `delete_board`, `reorder_board`, `list_board_cards`, `list_workspace_cards`, `create_board_list`, `update_board_list`, `delete_board_list`, `move_board_list`, `create_board_card`, `update_board_card`, `delete_board_card`, `move_board_card`, `link_card_to_item`, `create_card_from_item`
- **Settings & data:** `get_settings`, `update_settings`, `list_emails`, `export_snapshot`

Destructive tools (`delete_workspace`, `delete_board`, `delete_board_list`, `bulk_delete`) require an explicit `confirm: true` parameter so an agent can't nuke a planner from a vague prompt.

### Claude Code

Create `.mcp.json` in your project root (or `~/.claude/.mcp.json` for global). The `"type": "http"` field is required — Claude Code silently fails to load the entry without it (Cursor's format differs; the two are not interchangeable).

```json
{
  "mcpServers": {
    "planner": {
      "type": "http",
      "url": "http://localhost:4317/mcp",
      "headers": {
        "Authorization": "Bearer <your-token>"
      }
    }
  }
}
```

Then **fully quit and reopen Claude Code** — MCP servers only load at session start; reload-window isn't always enough.

> **Don't click "Authenticate" in the `/mcp` UI.** That kicks off OAuth, which the planner server doesn't speak — you'll see *"SDK auth failed"*. The planner uses bearer tokens only; pasting them into `.mcp.json` (above) is the only supported flow.

> **Don't commit `.mcp.json`** — it contains your bearer token verbatim. The repo's `.gitignore` already lists it; if you put the file somewhere else, gitignore it there too.

The CLI form `claude mcp add --transport http planner <url> --header "Authorization: Bearer <token>"` works **only** when the `claude` CLI is on PATH. On Windows / VS Code extension installs it usually isn't — edit `.mcp.json` directly instead.

Then inside Claude Code: _"What's on my planner for today?"_ / _"Add a task to finish the quarterly report by Friday."_

### Cursor

Edit `~/.cursor/mcp.json` (no `type` field needed):

```json
{
  "mcpServers": {
    "planner": {
      "url": "http://localhost:4317/mcp",
      "headers": {
        "Authorization": "Bearer <your-token>"
      }
    }
  }
}
```

### Cloud MCP keys (Supabase mode)

When the app is in **Settings → Storage mode → Cloud account**, open **Settings → Planner server & agent access** in the app. The panel there shows everything you need in one place: the MCP URL, a button to mint a per-user `pln_mcp_...` key (each agent should get its own — name them so you know what to revoke), and a copy-pasteable `.mcp.json` snippet that already has the URL and the freshly-minted key filled in.

The server scopes every request to your Supabase account, so other users can't see your data even though they hit the same URL.

The same shape as the local-mode snippet — just with the deployed URL and your key:

```json
{
  "mcpServers": {
    "planner": {
      "type": "http",
      "url": "https://<your-planner-server>/mcp",
      "headers": {
        "Authorization": "Bearer pln_mcp_..."
      }
    }
  }
}
```

> **The `/mcp` "Authenticate" button in Claude Code does not work for this server.** The planner uses bearer-token auth, not OAuth. The error you'll see is *"SDK auth failed"*. The fix is always the same: paste the snippet above into `.mcp.json` and fully restart Claude Code.

> **This project's live planner server URL is in [DEPLOYMENT.md](DEPLOYMENT.md)** — the "actual deployment" table at the top has the canonical Fly app and URL. Don't hardcode an example domain when wiring up real users.

The shim needs these server-side env vars:

```bash
HOST=0.0.0.0
PORT=4317
PLANNER_TOKEN=<long-random-hex>            # for any local-mode access; generate once
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<service-role-key>
```

`Dockerfile.mcp` builds the Node MCP/REST server. Keep `SUPABASE_SERVICE_ROLE_KEY` out of the browser; only the deployed server should receive it.

#### One-shot deploy

- **Fly.io** — `fly launch --no-deploy --copy-config`, then `fly volumes create planner_data --size 1`, then `fly secrets set PLANNER_TOKEN=... SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=...`, then `fly deploy`. Config: `fly.toml`.
- **Railway** — `railway init`, then add the same secrets in the dashboard, then `railway up`. Config: `railway.json`.
- **Render** — push to a connected repo and create a Blueprint from `render.yaml`; paste the same secrets when prompted.

### Verifying local + cloud parity

Once you have data in both places (local SQLite + Supabase), run the parity check to assert they match:

```bash
SUPABASE_URL=https://your-project.supabase.co \
SUPABASE_SERVICE_ROLE_KEY=<service-role-key> \
npm run parity-check -- --user <auth.users.id>
```

Exits 0 with a JSON summary if items, workspaces, emails, and settings all line up; exits 1 and lists divergences if not. Find your `auth.users.id` in **Supabase → Authentication → Users**, or query `select id from auth.users where email = 'you@example.com';`.

### Claude Desktop (stdio, no server URL needed)

Build once (`npm run build:server`) then add to `%APPDATA%\Claude\claude_desktop_config.json` (macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "planner": {
      "command": "node",
      "args": ["<absolute path>/server/dist/mcp/stdio.js"],
      "env": { "DATA_DIR": "<absolute path>/server/data" }
    }
  }
}
```

Claude Desktop will spawn the stdio server on demand against the same SQLite file your web UI uses — no bearer token required because stdio only reaches the process Claude spawned.

### Rotating the token

```bash
npm run rotate-token   # writes a new token to server/data/token
```

Restart the server and update the token in the web UI's Settings and in any MCP client configs.

### Remote / multi-device access

The server binds to `127.0.0.1` by default (localhost only). If you want to reach it from another device or from Claude's cloud infrastructure:

- **Recommended:** expose it through [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/) or [Tailscale Funnel](https://tailscale.com/kb/1223/tailscale-funnel) so it's encrypted end-to-end.
- If you must bind directly, set `HOST=0.0.0.0` and `PORT=4317` in `server/.env` and put it behind a reverse proxy with HTTPS.
- Do **not** expose the raw port to the public internet — the bearer token is the only auth layer.

Add the tunnel's hostname to `ALLOWED_ORIGINS` in `server/.env` so CORS lets the remote UI through.

## Cloud account mode

The app supports a hosted multi-user mode backed by Supabase (Postgres + Auth + Row-Level Security). The local SQLite server still works — cloud is opt-in until you flip the toggle in **Settings → Storage mode**.

### One-shot bootstrap

After creating an empty Supabase project, fill in `server/.env` with:

```env
SUPABASE_URL=https://<ref>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<service-role-key>
SUPABASE_DB_URL=postgresql://postgres.<ref>:<db-password>@<region>.pooler.supabase.com:6543/postgres
PLANNER_EMAIL=you@example.com
PLANNER_PASSWORD=at-least-six-characters
```

Then run:

```bash
npm run cloud:bootstrap
```

That command:

1. Applies the SQL migration in `supabase/migrations/` to your Supabase Postgres (idempotent).
2. Creates or updates your admin auth user with email confirmed.
3. Imports the contents of `server/data/planner.db` into your cloud account in merge mode.
4. Mints a per-user MCP key and prints it (copy once).
5. Prints a parity summary so you can confirm counts match.

### Switching the web UI to cloud mode

1. Open the app in your browser, go to **Settings → Storage mode**, and select **Cloud account (Supabase)**.
2. Paste the Supabase URL and anon key (from the dashboard), then sign in with the same email + password you set in `PLANNER_EMAIL` / `PLANNER_PASSWORD`.
3. The planner you imported in step 3 of the bootstrap should already be visible.

## What it's for (in plain English)

It's a place to dump every task, project, email follow-up, and half-formed idea in one spot, then pick **at most 3 things** to focus on today. The dashboard quietly flags stuff that's past due, stuff you've been ignoring, and people who haven't replied — so nothing falls through the cracks.

## The daily routine

1. **Dump** into the _Quick add_ box at the bottom. Don't overthink it.
2. **Sort** the _Inbox_ when you have a minute. Each item becomes a Quick task, a Project, or a Follow-up.
3. **Pin 3 things** on _Today_ each morning. Those are your priorities. Everything else can wait.
4. **Review on Friday or Sunday** — open _This Week_ to see wins, and click _Plan next week_.

## The sections

| Section | What it is |
| --- | --- |
| **Today** | Your 3 pinned priorities, plus anything past due, ignored too long, or waiting too long. |
| **Inbox** | Stuff you dumped in but haven't sorted yet. File each one. |
| **Projects** | Bigger things with more than one step. Filter by tag or state. |
| **Waiting** | Anything blocked on a person — both who owes you and who you owe. |
| **Emails** | (Optional) Pull Gmail conversations and turn them into follow-ups. |
| **This Week** | Weekly recap plus a one-click "plan next week" button. |
| **Wins** | Points and history for captured, planned, and finished work. Every view header has a **Log a win** chip you can use to record something you finished off-list — it banks the same capture + finish points a tracked task would. |
| **Upgrade** | A Stripe-ready billing page for Free / Pro / Enterprise plan choices. Configure it with `VITE_STRIPE_*` links. |
| **Cleanup** | Go through ignored items one-at-a-time. Keep, hide, shelve, or finish. |
| **Settings** | Theme, timing rules, Gmail connection, download / restore. |

## Billing / Upgrade tab

The **Upgrade** tab is live at `#upgrade` and opens Stripe-hosted checkout for **Planner Pro**:

- Monthly: `$9/mo`
- Yearly: `$90/yr`

This is currently a payment/checkout surface only. The app does not yet enforce Pro-only feature gates or automatically unlock features after payment. That needs a server-side Stripe webhook + subscription-status pass before paid access is authoritative.

## Break-it-down coach

Open any task and click **Break it down**. The modal that opens has a **Chat with coach** button in the top-right — clicking it opens a friendly chat panel that helps you turn a vague or overwhelming task into one or two concrete next moves.

What it does well:

- Pushes for the *very next physical action* — "open the doc and write the intro paragraph" beats "draft the report."
- Asks you what part is sticking before guessing.
- Suggests 2–5 concrete steps you can accept individually or all-at-once. Accepted steps drop straight into your plan and earn the same breakdown bonus you'd get for typing them yourself.
- Celebrates small wins naturally and references books like *Tiny Habits*, *Atomic Habits*, and *Getting Things Done* when the moment fits — paraphrased, not direct quotes.

What it won't do (intentional guardrails):

- Give medical, legal, financial, or therapy advice. If that's what you need, it'll point you to a real professional.
- Replace a crisis line. If you're in distress, it'll stop coaching and recommend 988 (US) or [findahelpline.com](https://findahelpline.com).
- Promise outcomes or shame you for not having started.

**Setup:** the planner server needs an Anthropic API key. Either set `ANTHROPIC_API_KEY` server-side (covers everyone), or paste your own key in **Settings → Break-it-down coach** (browser-local, never written to disk). Get a key at [console.anthropic.com](https://console.anthropic.com/).

## Quick add tricks

Type things like this into the capture box:

- `Essay due next friday #english` — sets the due date and adds a tag.
- `Text mom tomorrow @mom` — schedules for tomorrow and tags mom as a person.
- `Finish lab report in 3 days #school #urgent` — three days out, two tags.

Phrases understood: `today`, `tomorrow`, `next friday`, `in 3 days`, `next monday`, etc.

## Keyboard shortcuts

| Key | What it does |
| --- | --- |
| `/` | Search your items |
| `?` | Open the full "how this works" guide |
| `j` / `k` | Move to next / previous item in a list |
| `e` | Edit the highlighted item |
| `s` | Hide (snooze) the highlighted item |
| `d` | Mark highlighted item done |
| `p` | Pin the highlighted item to Today (max 3) |
| `Esc` | Close any popup |

## Gmail setup (optional)

Only needed if you want the _Emails_ page to pull conversations from Google. Skip this if you don't care.

1. Create a project in [Google Cloud Console](https://console.cloud.google.com/).
2. Enable the **Gmail API**.
3. Configure the **OAuth consent screen** (personal use is fine).
4. Create an **OAuth Client ID** of type _Web application_.
5. Add `http://localhost:5173` to _Authorized JavaScript origins_.
6. Copy the client ID into **Settings → Google OAuth client ID**.
7. Leave the tracking label as `STARRED` (works immediately — just star emails in Gmail) or set your own.

## Sending feedback

The sidebar **Feedback** button opens a modal that emails the message to whoever runs the instance. Setup (one-time, server-side): create a free [Resend](https://resend.com) API key, then set `RESEND_API_KEY` and `FEEDBACK_RECIPIENT_EMAIL` on the planner server. Full instructions and the troubleshooting table are in [DEPLOYMENT.md](DEPLOYMENT.md#feedback-modal-in-app--your-inbox).

## Backup

Everything lives in `server/data/planner.db` (SQLite). You've got two backup options:

- **Settings → Download backup (.json)** — saves a portable snapshot (items, projects, settings, workspaces). Good for moving between machines.
- Copy `server/data/planner.db` directly — fastest for a 1:1 clone. The server gracefully handles the WAL sidecar files (`planner.db-wal`, `planner.db-shm`) if present.
- **Settings → Restore from backup** — replaces everything on the server with the contents of a `.json` snapshot.

Older browser-only backups (from before the server was added) restore cleanly — the same JSON shape is used.
