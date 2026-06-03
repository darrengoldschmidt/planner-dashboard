# Planner dashboard — agent notes

README.md covers what the app is and how to run it. **[DEPLOYMENT.md](DEPLOYMENT.md) covers the production architecture and integration setup** (Vercel + Supabase + Node server, env vars, OAuth). Read it before debugging anything that "should work in prod but doesn't." This file only captures things you'd *miss* or *get wrong* from just reading the code.

## Keep these docs current
Treat doc drift as a bug, not a TODO. When you change anything that affects how the app behaves, is set up, or is deployed, **update the relevant doc in the same task**:

- New/changed feature → update README.md (user-facing) and/or this file (agent-facing).
- New/renamed env var, deployment platform change, or new external integration (OAuth, third-party API, MCP server) → update [DEPLOYMENT.md](DEPLOYMENT.md), including any setup gotchas.
- Data-shape change → update the cross-cutting-edits list below.
- Spotted stale wording while working on something else → fix it in the same PR.

Before reporting a non-trivial change as done, scan the docs and ask: "did I just make any of this wrong?" If yes, fix it first.

### Fix wrong info, don't just append new info
Doc maintenance is a two-sided job. Most agents only do half of it:

- ✅ **Adding** a new fact you discovered (the easy half).
- ❌ **Deleting or rewriting** wording that's now misleading or wrong (the half people skip).

If a section tells the user to do X but X no longer works (a CLI not on PATH, a renamed env var, a removed feature, a hallucinated route, a placeholder URL where the real one belongs), **rewrite the section so it's correct, don't just add a note saying "actually do Y instead."** Two sets of instructions side-by-side is worse than one wrong set — readers follow the first one they see.

When you fix a wrong instruction, also consider whether to leave a one-line "common wrong values" note so the next agent doesn't repeat the mistake (especially for things other AI tools commonly hallucinate, e.g. wrong OAuth callback paths).

**Close doc gaps you discover, even when you weren't asked to.** If you had to *figure out* a fact during this task — a deployed URL, an install path, the exact OAuth callback route, a quirk that bit you — and that fact wasn't already in the docs, write it down before the task ends. Examples worth recording:

- Deployed service URLs and app names → [DEPLOYMENT.md](DEPLOYMENT.md) "actual deployment" table.
- A wrong value another tool/agent suggested (hallucinated route, etc.) → record the right value with an explicit "common wrong values" note so the next agent doesn't repeat the mistake.
- A binary that isn't on PATH but exists at a known location → record the full path.
- A non-obvious invariant in the code → mention it here if it's load-bearing.

The test: would a future agent with no memory of this conversation save real time if this fact were in the doc? If yes, write it.

## Vite stale-chunk recovery on the deployed app
After every Vercel redeploy, old browser tabs hold the previous `index.html` and reference content-hashed chunk filenames (e.g. `inbox-CbWk1U7E.js`) that no longer exist on the new build. The next dynamic `import()` rejects with **"Failed to fetch dynamically imported module"** and looks like a server outage to the user.

Recovery is in [src/main.ts](src/main.ts) `tryRecoverFromStaleChunks` — when `refreshView`'s catch block sees a chunk-load error, it does a one-shot `window.location.reload()` guarded by `sessionStorage['planner:stale-chunk-reload']` so a genuinely-broken deploy doesn't loop. The guard is cleared once any view renders successfully, so the next deploy can recover the same way.

**If you change code-splitting, lazy imports, or the build output**, re-verify this still works: deploy version A, open the app, deploy version B without closing the tab, navigate to a route → it should silently reload, not show the "Couldn't reach the planner server" error.

The error message in `refreshView`'s catch also branches on `window.location.hostname` — local dev (`localhost` / `127.0.0.1`) gets the "Is the server running? Check `npm run dev`" hint, deployed users get a hosted-instance hint instead. Don't put the dev hint in the cloud branch; that's what bit a real user.

## MCP client wiring (gotchas that bit prior agents)

When wiring an MCP client to the planner server, four things have caught agents out:

1. **The `/mcp` "Authenticate" button in Claude Code does NOT work for this server.** It kicks off OAuth (Claude Code calls it "SDK auth") and the planner only accepts bearer tokens — the user sees *"SDK auth failed"*. The fix is always: paste the bearer token into `.mcp.json` directly. The Settings → Planner server & agent access panel now shows a yellow callout warning users about this; if you ever change the auth model, update or remove that callout in [src/components/agentsPanel.ts](src/components/agentsPanel.ts).
2. **`claude mcp add` only works if the `claude` CLI is on PATH.** On Windows and VS Code-extension installs of Claude Code, it usually isn't. Edit `.mcp.json` directly instead — see README "Claude Code" section.
3. **Claude Code's `.mcp.json` requires `"type": "http"`.** Cursor's `~/.cursor/mcp.json` does **not** have this field. Mixing the two formats silently fails to load the server.
4. **`.mcp.json` carries the bearer token verbatim.** It must be in `.gitignore`. The repo's root `.gitignore` already lists it; preserve that entry.

Per-user MCP keys (`pln_mcp_...`) are minted from the app at **Settings → Planner server & agent access**. The same panel surfaces the URL, the create/revoke key list, an AI-assisted setup path (a paste-into-chat prompt + a `cursor://...` one-click install deeplink for Cursor), and a `.mcp.json` snippet pre-filled with the freshly-minted key. The server scopes every request to that user's Supabase account, so users can't see each other's data even though they hit the same URL.

### AI-assisted setup (default path; manual download is fallback)
The Claude Code and Cursor tabs in the agents panel both have an `aiAssist` block in their `step2` config ([src/components/agentsPanel.ts](src/components/agentsPanel.ts)). `aiAssist.prompt(ctx)` returns a self-contained instruction the user pastes into the assistant's chat — it tells the agent which file to edit (`.mcp.json` for Claude Code, `~/.cursor/mcp.json` for Cursor), what JSON to write (with URL + freshly-minted bearer token already baked in), how to merge with existing `mcpServers` entries, and the restart hint. The Cursor tab additionally has `aiAssist.deeplink(ctx)` which builds a `cursor://anysphere.cursor-deeplink/mcp/install?name=planner&config=<base64>` URL — clicking it pops Cursor's native install confirmation.

When you change the wire format (e.g. add a new required header, change the URL pattern, switch transports), update **both** the prompt strings (`buildClaudeCodePrompt`, `buildCursorPrompt`) and the deeplink encoder (`buildCursorDeeplink`) at the top of agentsPanel.ts. The prompt explicitly warns Cursor users NOT to add `"type": "http"` because every prior agent added it from muscle memory — keep that warning unless Cursor's schema actually starts accepting the field.

### One unified agents panel for both modes
[src/components/agentsPanel.ts](src/components/agentsPanel.ts) is the single surface for "how do I point my agent at this planner?" — used by both local-server users (single bearer token) and cloud users (key list with create/revoke). It auto-detects mode from `connection.getBackendMode()`. **Don't reintroduce a per-mode branch in [src/views/settings.ts](src/views/settings.ts) that bypasses this panel** — the previous split (cloud got a bare key list with no snippet; local got the rich panel) was the root cause of users falling into the OAuth/Authenticate trap because they had no other instructions in front of them.

## Tenant isolation on the planner server (read before touching routes)
The Fly-deployed planner server uses **two completely separate data backends** and which one a request hits depends on how it authed:

- **Local SQLite** ([server/src/store.ts](server/src/store.ts)) — *single-tenant by design*. No `user_id` column anywhere; the "active workspace" is a process-wide singleton. Used by local-token mode (development on your own machine) and that's it.
- **Per-user Supabase store** ([server/src/cloudStore.ts](server/src/cloudStore.ts)) — instantiated with a userId, every query is `.eq('user_id', userId)`, all tables are RLS-protected. Used by cloud-authed requests (Supabase JWT or per-user MCP key).

The dispatch primitives live at the top of [server/src/routes.ts](server/src/routes.ts):

- `pickTokenStore(req, store, config)` — returns the right Google `TokenStore` (SQLite vs Supabase `google_tokens`) for this request. Used by every `/api/google/*` and `/api/auth/google/*` route.
- `getCloudStoreForReq(req, config)` — returns the per-user `CloudPlannerStore`, or null for local-token.
- `resolveOwnedWorkspaceId(req, store, config, raw)` — resolves the effective workspaceId and **verifies the caller owns it** before returning. Always go through this for any route that consumes a `workspaceId` query parameter.

A global `preHandler` in [server/src/buildApp.ts](server/src/buildApp.ts) (`isCloudAllowedPath`) **rejects cloud-authed requests** that try to hit a SQLite-only REST endpoint (items, boards, workspaces, settings, emails, export/import, today/focus). Cloud users get items/boards/etc. directly from Supabase via the frontend, or through the `/mcp` endpoint (which already routes to the per-user cloud store). If you add a new REST route that should serve cloud users, you must (1) make it dispatch to the cloud store and (2) add its path to `isCloudAllowedPath`. Otherwise leave it off and it'll 403 for cloud callers — the safe default.

OAuth state now carries the originating `userId`, so the unauthenticated Google callback can save tokens into the right tenant. Don't strip that field out without thinking through the callback flow.

**The bug this guard was added to fix (2026-05-10):** Google tokens lived only in SQLite, keyed by workspaceId alone. Combined with a global `getActiveWorkspaceId()` fallback, a cloud user clicking "Connect Google" sometimes pulled back the previous connector's tokens. Same shape of bug existed across items/boards in local-token mode. Don't reintroduce SQLite-keyed-by-workspaceId-alone for tenant-scoped data.

## Production topology (don't forget the third piece)
The deployed app is **three independent services**. Confusing them is the #1 source of "why doesn't this work?" questions:

1. **Frontend** (Vercel/Netlify/Cloudflare Pages) — static Vite bundle. No backend code lives here.
2. **Supabase project** — Postgres + Auth. Stores tasks/boards/workspaces. Optionally provides "Sign in with Google" via its own OAuth client.
3. **Node planner server** ([server/](server/), deploys via [Dockerfile.mcp](Dockerfile.mcp) to Fly/Railway/Render) — Fastify + MCP. **Holds Google API tokens** for Calendar / Gmail. Required for those features and for MCP. The Vercel-only deployment cannot use Calendar / Gmail / MCP without it.

**Two Google OAuth clients (or one with both redirect URIs):**
- Supabase Auth login: redirect URI `https://<ref>.supabase.co/auth/v1/callback`
- Calendar/Gmail API: redirect URI `https://<planner-server>/api/auth/google/callback`

These are different flows for different purposes. Setting up one does **not** enable the other. See [DEPLOYMENT.md](DEPLOYMENT.md) for the full env-var list and the first-time checklist.

### Pending manual task: OAuth consent-screen branding
Code-side, the Privacy Policy ([public/privacy.html](public/privacy.html)) and Terms ([public/terms.html](public/terms.html)) pages exist and are linked from the sign-in card. **The Google Cloud Console OAuth consent-screen fields (app name, logo, home/privacy/terms URLs, authorized domains) have NOT been filled in yet** — Darren is doing that manually later. Until then, the consent screen still shows the raw `planner-mcp-darren.fly.dev` title with no logo and a blue "no Privacy/Terms" warning. Don't waste cycles thinking this is a code bug; the values to paste are in [DEPLOYMENT.md → OAuth consent screen branding](DEPLOYMENT.md#oauth-consent-screen-branding-the-sketchy-looking-fix). If you're touching anything OAuth-related, give Darren a quick reminder.

## Break-it-down coach (in the Steps modal)
Clicking **Chat with coach** in the Break-it-down modal opens a side-panel chat backed by Anthropic Sonnet. Implementation:

- UI: [src/components/coachPanel.ts](src/components/coachPanel.ts) (panel), [src/components/stepsModal.ts](src/components/stepsModal.ts) (toggle + suggestion-acceptance wiring).
- Client API: `coachApi` in [src/api.ts](src/api.ts) — streams SSE from the planner server.
- Server route: `POST /api/coach/chat` in [server/src/routes.ts](server/src/routes.ts), handler in [server/src/coach.ts](server/src/coach.ts).
- System prompt + the `propose_steps` tool definition live in [server/src/coach.ts](server/src/coach.ts). **Edit the persona, guardrails, and book references there**, not in the route.
- Default model: `claude-sonnet-4-6` (override with `COACH_MODEL`). User-explicit choice — Sonnet's nuance was the priority over Haiku's speed/cost.
- Anthropic key resolution: per-request user override (`userApiKey` from the body, stored browser-only in `localStorage[plannerCoachAnthropicKey]`) wins over `ANTHROPIC_API_KEY` on the server. If neither is set, the route returns 503 with `coach_not_configured` and the UI surfaces the "isn't set up" message.

When changing the persona, do *not* lower the hard guardrails block (no medical/legal/financial/therapy advice; crisis → 988 / findahelpline.com; no fabricated quotes). Those exist to keep the coach safely on the right side of "supportive friend" vs. "AI pretending to be a professional."

The coach can call `propose_steps` with 2–5 steps + an optional one-line celebration. The client renders each as a card with Add / Add all buttons; accepting a step pushes it into the working list and pays the breakdown bonus once per accepted step (matches what the user gets for typing one in themselves). New env vars:

- `ANTHROPIC_API_KEY` (optional) — server-wide fallback key. Without it, only users who paste their own key in Settings can use the coach.
- `COACH_MODEL` (optional) — override the default model id.

## Pace — in-app support assistant (account chip → "Get help")

Customer-facing CS bot, branded as **Pace**. Lives behind the user's account
chip → "Get help" menu item, opens as a right-side slide-out drawer. Built
to feel human while still meeting AI-disclosure requirements (California
SB-1001, EU AI Act Art. 50, FTC Section 5):

- The bot has a name (Pace) and never opens with "As an AI…" or other tells.
- A footer line under the input reads `Automated assistant · type human to reach Darren` — that's the disclosure. Don't remove it.
- If a user directly asks "are you AI?", the system prompt requires Pace to admit it honestly and offer to escalate. Don't loosen this guardrail.

**Where it lives:**

- UI: [src/components/supportPanel.ts](src/components/supportPanel.ts) — singleton drawer with starter chips, streaming bubbles, escalation notes.
- Account-chip wiring: [src/components/userMenu.ts](src/components/userMenu.ts) `onOpenSupport` callback, [src/main.ts](src/main.ts) lazy-imports the panel on click.
- Client API: `supportApi` in [src/api.ts](src/api.ts) — streams SSE from the planner server.
- Server route: `POST /api/support/chat` in [server/src/routes.ts](server/src/routes.ts), handler in [server/src/support.ts](server/src/support.ts).
- System prompt + `escalate_to_human` tool definition: [server/src/support.ts](server/src/support.ts).
- Knowledge base (what Pace is allowed to say): [server/src/support-kb.md](server/src/support-kb.md). **This is the file to edit when product behavior changes** — adding a new feature without updating support-kb.md means Pace will escalate every question about it.

**Model:** Haiku 4.5 by default (`claude-haiku-4-5-20251001`). Override with `SUPPORT_MODEL` if you want to test Sonnet. Support is short-turn and latency-sensitive — the unit economics work much better on Haiku, and the quality is indistinguishable for KB-grounded answers.

**Escalations:** When Pace can't answer (or the user types "human"), it calls `escalate_to_human`. The route turns that into a Resend email to `FEEDBACK_RECIPIENT_EMAIL` (same recipient as the Feedback button — no new env var). The email includes Pace's summary, the user's verbatim question, the full transcript, and the user's ID + claimed email. **No new env vars** — reuses `RESEND_API_KEY` + `FEEDBACK_RECIPIENT_EMAIL`. If Resend isn't configured, escalations return `escalate_failed` and Pace tells the user to use the Feedback button instead.

**Auth:** The `/api/support/chat` route requires the same auth as the rest of the API (cloud JWT, MCP key, or local token). No anonymous support — every escalation has a known userId. The route is intentionally NOT in the auth-skip list in [server/src/buildApp.ts](server/src/buildApp.ts).

**Things not to break:**

- Don't lower the legal-disclosure footer or remove the "if asked, admit AI" rule from the system prompt.
- Don't add a "userApiKey" override like the coach has — support is a product feature, not a bring-your-own-key one.
- When you add a new feature, add a paragraph to `support-kb.md` so Pace can answer about it. Treat this like updating any other doc.
- **Runtime assets in `server/src/` need to be copied into `dist/` at build time** — `tsc` only emits `.ts` → `.js`, so plain-text/markdown files the server reads at runtime (currently just `support-kb.md`) ship via [server/scripts/copy-runtime-assets.mjs](server/scripts/copy-runtime-assets.mjs). If you add another non-TS asset the server reads, add it to that script. Otherwise you'll see "Support knowledge base missing" or similar on the first request after deploy because the Dockerfile only copies `dist/`.

## "Log a win" chip (header on every planner view)
The amber→emerald pill in the top-right of Today / Matrix / Raw List / Projects / Waiting / Boards / Wins is the **log-a-win chip** — for users who finish something they never bothered to capture as a planner item. Implementation:

- Component: [src/components/logWinChip.ts](src/components/logWinChip.ts) — `createLogWinChip({ onLogged })` returns a button. Click opens an anchored popover with a title input + optional importance/difficulty sliders (collapsed by default).
- Markup contract: each view header uses `view-header view-header-with-action` with a `view-header-text` block and a `view-header-actions` slot containing `data-role="log-win-slot"`. Append the chip into that slot from the view's render function.
- Submitting creates a `task` Item with `status: 'done'`, `completedAt: now`, and the chosen scores. That single item is the source of *both* the capture point (from `createdAt`) and the finish point (from `completedAt`) in the Wins ledger — no separate event log.
- Celebration: reuses `showCelebration()`. Undo deletes the freshly created item so capture + finish both reverse together.

**Don't add a separate "quick win" entity / table.** The whole point is that it goes through the same Item pipeline so the Wins chart and the matrix counters can't drift. If you add the chip to a new view, follow the same header markup pattern — that's the only thing keeping the popover positioning consistent across views.

## How item data flows (read this before touching anything that reads or writes Items)

The whole "is the app fast?" story comes down to this: views never talk to the network directly. They talk to **`itemStore`** ([src/state/itemStore.ts](src/state/itemStore.ts)), which holds an in-memory cache of every Item in the active workspace, applies writes to the cache *synchronously* before firing the HTTP call, and reverts the cache + toasts on failure. `itemApi` (the HTTP layer in [src/api.ts](src/api.ts)) is an implementation detail of the store — calling `itemApi.X()` from anywhere else silently desyncs the cache and breaks the next render.

A clean grep is the contract: `itemApi\.` should match exactly one file ([src/state/itemStore.ts](src/state/itemStore.ts)) plus the `itemApi` definition itself in [src/api.ts](src/api.ts). If you ever see a second view or component file match, that's a bug — the cache will go stale next time that path runs.

### The default pattern for writes

Every mutation in the store mutates the local cache *before* the first `await`, so a fire-and-forget call updates the UI instantly. The standard click handler looks like:

```ts
button.addEventListener('click', () => {
  void itemStore.setStatus(item.id, 'done');  // cache mutates synchronously, HTTP fires in background
  void onChange();                            // re-render reads the already-updated cache
  void showCelebration(...);                  // confetti shows now
});
```

**Always use `void itemStore.X(...)` for mutations.** The `await` form still works but it blocks the click handler on the network round-trip — which is exactly the lag the store was built to eliminate. The store reverts the cache and shows a toast on failure, so the caller doesn't lose anything by not awaiting.

The same applies to `onChange()` and visible feedback that follows the mutation — `void onChange()`, `void showCelebration(...)`, `void showToast(...)`. Never gate confetti or a toast or a closed modal on `await onChange()`.

### When to keep `await`

Three legitimate cases:

1. **You need the server's authoritative response.** `const created = await itemStore.create(...)` when the next step uses `created.id` — e.g. `boardApi.linkCardToItem(card.id, created.id)` in [src/views/boards.ts](src/views/boards.ts) "Add to tasks", or the focus-task-picker linking a fresh board card. The store does return a temp-id optimistically, but you can't pass a `tmp_...` id to another service.
2. **Server-side ordering matters.** `itemStore.reorderFocus(id, dir)` — the swap rules live on the server, and the store re-fetches after each call. Sequential awaits keep the order deterministic.
3. **Bulk operations where partial failure matters.** `await Promise.all(ids.map((id) => itemStore.remove(id)))` for bulk delete — if you fire-and-forget a 100-item delete and the network drops mid-way, you'd be left with a half-deleted set.

Everything else should be `void`.

### Rules that catch the easy-to-miss footguns

1. **Never call `itemApi` outside the store.** See the grep test above. If you genuinely need a one-off read (you're confident the cache won't be used immediately after), use `itemStore.getAsync(id)` — it hydrates the cache on first call, then reads from it.
2. **Bulk writes that bypass the store must call `itemStore.reset()` after.** Currently only `importSnapshot` does this — see [src/views/settings.ts](src/views/settings.ts) (three import handlers) and [src/components/migrationBanner.ts](src/components/migrationBanner.ts). The reset drops the cache so the next read refetches.
3. **Workspace switching must call `itemStore.reset()`.** Items are workspace-scoped, so the cached items belong to the previous workspace. [src/main.ts](src/main.ts) and [src/views/settings.ts](src/views/settings.ts) already do this. Sign-out path in main.ts does it too.
4. **Server-derived endpoints stay on the store as passthroughs.** `todayBuckets()`, `staleForReview()`, `completedSince()` — their rules live on the server, so the store just forwards. `focusList()` is the exception: it's derived locally from the cache (`pinned && status !== 'done'` sorted by `focusOrder`), saving a round-trip on Today / This Week / Focus Mode.
5. **Don't add non-Item data to the store.** Boards have their own snapshot model (`boardApi`) and don't go through `itemStore`. If you find yourself wanting cards in `itemStore`, build a separate `boardStore` mirroring its design instead.

### What the store deliberately doesn't do yet

If a future agent decides the lag still isn't gone, here's where the next investments are:

- **Views don't subscribe to the store.** They still re-render via `onChange → refreshView`, which rebuilds the entire view's DOM tree. The re-render is now cheap because data is local, but it's still O(n) DOM work. The next step is to have each view call `itemStore.subscribe(...)` and do targeted DOM updates (mutate one card's classList, swap one chip) instead of rebuilding everything. The hook exists; nothing's wired to it yet.
- **Coarse revert on write failure.** If a write fails, the store restores the full prior snapshot of that item. If a *different* field was written concurrently between the start and end of the failed write, that change can be clobbered. Rare in practice. If you see "I changed two things and one disappeared" reports, this is where to look — make the revert field-level.
- **No stale-while-revalidate.** The cache lives until `reset()` or a hard reload. If an MCP agent (Claude Code, Cursor) writes to the planner while the user has the app open, the user won't see it until they reload. A 60-second background `revalidate()` would close that gap.

## Stripe billing / Upgrade tab state
The **Upgrade** tab is live and intentionally simple right now:

- UI route: [src/views/upgrade.ts](src/views/upgrade.ts), registered in [src/main.ts](src/main.ts) as `upgrade`.
- Styles: [src/styles.css](src/styles.css), search for `Upgrade / billing`.
- Live route: `https://planner-dashboard-one.vercel.app/#upgrade`.
- Stripe account: `RELY ON GOD LLC` (`acct_1T29SGFpkW4X4hOL`).
- Stripe product: `Planner Pro` (`prod_UTQLNIXgwYR6cE`).
- Monthly: `price_1TUTWrFpkW4X4hOLOf4Au6HM`, `$9/mo`, Payment Link `https://buy.stripe.com/dRm7sLej20pe1My9ma24001`.
- Yearly: `price_1TUTWsFpkW4X4hOLoxsneI7K`, `$90/yr`, Payment Link `https://buy.stripe.com/3cI4gza2Mb3Sbn81TI24002`.

Current behavior: the app only links users to Stripe-hosted checkout. It does **not** yet create Checkout Sessions server-side, receive Stripe webhooks, store subscription status, gate paid features, or show a real customer portal session. Do not tell the user "Pro unlocks automatically" until those pieces exist.

Best next step for real subscriptions: add server-side Stripe support in [server/src/](server/src/) using Stripe Billing + Checkout Sessions, listen for `checkout.session.completed`, `invoice.paid`, and `invoice.payment_failed`, then store per-user subscription/customer IDs in Supabase with RLS. Use Stripe Customer Portal for self-service subscription management. Keep `STRIPE_SECRET_KEY` and webhook secrets on the Node planner server only; never expose secret keys through `VITE_` env vars.

Deployment gotcha: Vercel CLI env input has previously stored `VITE_STRIPE_*` values with trailing newlines. [src/views/upgrade.ts](src/views/upgrade.ts) trims env values with `cleanEnv`; keep that defensive trim unless the Vercel values are recreated another way and verified.

## Mobile responsiveness rules
The app is desktop-first but adapts to phones via two **canonical breakpoints** — don't introduce new ones:

- **`max-width: 860px`** — tablet / sidebar pivot. The sidebar becomes a slide-out and `.grid.two` / `.grid.three` collapse to one column.
- **`max-width: 640px`** — phone. All phone-specific rules go inside this media query; never modify a rule that fires above 640px.

Two utility classes carry phone-only DOM additions: **`.mobile-only`** (hidden on desktop, shown on phone) and **`.desktop-only`** (the inverse). Both defined once near the top of `@layer components` in [src/styles.css](src/styles.css). Cost on desktop is zero — `.mobile-only` is `display: none`.

A JS-readable touch flag is set once at boot in [src/main.ts](src/main.ts): `if (matchMedia('(hover: none)').matches) document.body.classList.add('is-touch')`. Use `body.is-touch` (or re-query matchMedia) for any view-level branching.

**Common wrong values:** don't gate touch UI on `'ontouchstart' in window` — touch-capable laptops report `true` and you'll break their mouse experience. Use `matchMedia('(hover: none)')` or `body.is-touch`.

**No service worker.** Adding SW caching would compound the existing Vite stale-chunk recovery path in [src/main.ts](src/main.ts) `tryRecoverFromStaleChunks` — when the next build replaces hashed chunks, a cached SW response can re-serve a stale `index.html` and the auto-reload loop stops working. The PWA manifest under `public/manifest.webmanifest` is install-only; do not add a SW without first reworking the chunk-recovery story.

PWA assets live in [public/](public/) and are auto-copied by Vite to dist root: `manifest.webmanifest`, `icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `apple-touch-icon.png`. Source SVGs (`pwa-icon-source.svg`, `pwa-icon-maskable-source.svg`) are kept alongside for regeneration via `npx sharp-cli -i <src>.svg -o <dst>.png resize 512 512`. The `theme-color` meta tags in [index.html](index.html) must match the painted background — see DEPLOYMENT.md.

## Stack surprise
Vanilla TypeScript + Vite. **No React, no framework.** Views are async functions that return an `HTMLElement` and get mounted by [src/main.ts](src/main.ts). Don't reach for JSX, hooks, or a virtual DOM — render imperatively.

Routing is hash-based in [src/main.ts](src/main.ts). Adding a view means: create `src/views/<name>.ts` exporting `render…`, then register it in the `Route` union, `routes` map, and `NAV_ITEMS` in main.ts.

## Where things live
- [src/types.ts](src/types.ts) — `Item` is the central shape (kind × status × quadrant). Read this before touching anything data-shaped.
- [src/state/itemStore.ts](src/state/itemStore.ts) — **the only thing views call for item data.** Optimistic in-memory cache wrapping itemApi; see "How item data flows" above before you touch any view that reads or writes Items.
- [src/api.ts](src/api.ts) — HTTP client. Token + server URL in `localStorage`. `PlannerAuthRequiredError` routes the user to the connect screen. `itemApi` is now only called from inside `itemStore` — view code must not import it.
- [src/styles.css](src/styles.css) — **all** CSS lives here (~2500 lines). No CSS modules, no component-scoped styles. Grep before adding new rules; a class probably already exists.
- [server/src/](server/src/) — has its own `package.json`. Runs independently (`npm --prefix server …`).
- [server/src/mcp/](server/src/mcp/) — MCP tools exposed to agents. Tool list is in README.md.

## Cross-cutting edits (easy to miss one)
When you add/rename a field on `Item`:
1. [src/types.ts](src/types.ts) (web)
2. [server/src/types.ts](server/src/types.ts) (server — separate copy)
3. [server/src/schema.ts](server/src/schema.ts) — SQL migration
4. [server/src/routes.ts](server/src/routes.ts) — REST serialization
5. [server/src/mcp/](server/src/mcp/) — if the field should be agent-visible, update tool schemas + `update_item`
6. [supabase/migrations/](supabase/migrations/) — cloud Postgres schema / RLS-visible columns

Every new Supabase table must enable RLS in its first migration and include a tenant-isolation policy based on `auth.uid() = user_id`. Do not add browser-readable tables without a `user_id` owner column unless they are intentionally public lookup data.

The same five-place rule applies to the `Board` / `BoardList` / `BoardCard` types added for the Boards (Trello-style kanban) tab. Cards are a separate entity from Items — a card may optionally link to an Item via `linkedItemId`, but Item itself has no awareness of boards.

Skipping any of these produces a silent drift between UI, DB, and MCP clients.

## Backup compatibility is load-bearing
The JSON backup format is a public contract — users restore old snapshots. Fields marked `@deprecated` in [src/types.ts](src/types.ts) (e.g. `Settings.gmailClientId`) exist only so old backups import cleanly. **Don't delete deprecated fields** unless the user explicitly asks.

## Legacy IndexedDB migration
[src/utils/migrateFromIdb.ts](src/utils/migrateFromIdb.ts) + [src/components/migrationBanner.ts](src/components/migrationBanner.ts) handle users coming from the pre-server version. Keep working until we're sure nobody has local-only data left.

## Conventions worth matching
- `kind: 'project' | 'followup' | 'task' | 'inbox'` — "inbox" means unsorted; don't filter it out of lists silently.
- `status: 'active' | 'waiting' | 'snoozed' | 'parked' | 'done'` — "parked" is long-shelved, distinct from "snoozed".
- Max 3 pinned items on Today is a hard rule (product decision, not a limit to relax).
- Item colors (`Item.color`) are user-chosen hex strings for the matrix view only.

## Running / building
See README.md. `npm run dev` runs server (:4317) + web (:5173) concurrently. Vite proxies `/api/*` and `/mcp` to the server, so same-origin "just works" in dev.
