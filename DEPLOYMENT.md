# Deployment & integrations

This doc explains the **architecture** of the deployed app, **what each piece does**, and **what env vars / OAuth credentials** each piece needs. If you're trying to figure out why a feature doesn't work in production, start here.

---

## This project's actual deployment (as of 2026-05-10)

Don't go hunting — these are the live URLs and tools for this project:

| Piece | Where it lives | How to reach it |
| --- | --- | --- |
| Frontend | Vercel | `https://planner-dashboard-one.vercel.app` |
| Database + Auth | Supabase | `https://ftliypuoitbxqnxlbzpa.supabase.co` |
| Node planner server | **Fly.io app `planner-mcp-darren`** | `https://planner-mcp-darren.fly.dev` |
| Feedback delivery | Resend (`planner-feedback` API key, sending-only) | Submissions land in `darrengoldschmidt@gmail.com` |
| Stripe billing | Account `RELY ON GOD LLC` (`acct_1T29SGFpkW4X4hOL`); product `Planner Pro` (`prod_UTQLNIXgwYR6cE`) | Monthly Payment Link `https://buy.stripe.com/dRm7sLej20pe1My9ma24001`; yearly Payment Link `https://buy.stripe.com/3cI4gza2Mb3Sbn81TI24002` |
| flyctl on this Windows machine | `C:\Users\Owner\.fly\bin\flyctl.exe` | **not on PATH** — call by full path |
| Fly account | logged in as `darrengoldschmidt@gmail.com` | `flyctl auth whoami` to verify |

**Quick health check from this machine** (PowerShell):

```powershell
& "$env:USERPROFILE\.fly\bin\flyctl.exe" status -a planner-mcp-darren
& "$env:USERPROFILE\.fly\bin\flyctl.exe" secrets list -a planner-mcp-darren
```

If a future agent sees the planner server is "missing" — check first whether the Fly app is just running without certain secrets set. Don't assume the server isn't deployed.

### One-time migration: 2026-05-11 multi-tenant Google tokens

Before this date, the server stored Google OAuth tokens in its local SQLite, keyed only by `workspaceId`. Cloud users could end up reading whoever connected first under that workspace ID — which caused a real cross-tenant calendar leak. Since 2026-05-11 the planner server saves cloud users' tokens to Supabase `google_tokens(user_id, workspace_id)`. Local-token mode (single-machine dev) still uses SQLite.

**What this means operationally:** any cloud user who connected Google before the deploy needs to disconnect + reconnect once. Their old tokens still sit in the SQLite `google_tokens` table on the Fly volume but the server no longer reads from it for cloud users. Telling users "go to Settings → Calendar → Disconnect, then Connect again" is the recovery path. **No tasks/boards/workspaces are affected** — those have always lived in Supabase under RLS.

If you want to nuke the orphaned SQLite token rows for cleanliness:
```powershell
& "$env:USERPROFILE\.fly\bin\flyctl.exe" ssh console -a planner-mcp-darren -C "sqlite3 /data/planner.db 'DELETE FROM google_tokens;'"
```
Not strictly necessary — those rows are simply unreachable now.

---

## OAuth consent screen: "Testing" mode and test users

If the consent screen blocks you with **"Access blocked: ... has not completed the Google verification process"** + `Error 403: access_denied`, your OAuth app is in **Testing** mode (the default for new OAuth clients). Google only lets explicitly-listed **test users** grant consent in this mode — even the project owner is blocked until they're added.

**Fix:**
1. https://console.cloud.google.com/apis/credentials/consent
2. Confirm the right Google Cloud project is selected
3. "Test users" → **+ Add users** → add the email that's trying to sign in → Save
4. Retry the Connect flow

For a single-user / family-of-users setup, leaving the app in Testing and adding a handful of test users is the right answer. Full verification is only needed if you publish the app to arbitrary external users (and triggers a Google review for sensitive scopes like Gmail/Calendar). The scopes this server requests are at [server/src/google.ts:8-18](server/src/google.ts#L8-L18).

---

## OAuth callback path (easy to get wrong)

The Node server's Google OAuth callback is **exactly**:

```
/api/auth/google/callback
```

Implementation: [server/src/routes.ts:460](server/src/routes.ts#L460). Other AI tools have hallucinated `/api/google/oauth/callback` or `/oauth/google/callback` — those are wrong and will 404.

For this project's deployed server the full URI is:
```
https://planner-mcp-darren.fly.dev/api/auth/google/callback
```
That's the value `GOOGLE_REDIRECT_URI` must be set to, and that's the URI that must be added to "Authorized redirect URIs" in Google Cloud Console.

---

## OAuth consent screen branding (the "sketchy-looking" fix)

> **🟡 Status — NOT YET DONE (as of 2026-05-11).** The code side is finished (Privacy + Terms pages live at `/privacy` and `/terms`, sign-in card links to them), but the Cloud Console fields below have **not** been filled in yet. Darren will do this manually — future agents should not assume the consent screen has been updated. If you see the raw `planner-mcp-darren.fly.dev` title or the blue "no Privacy/Terms" warning in a screenshot, this is why. Don't re-do the code work; just remind Darren the Cloud Console step is still pending.

If users see Google's consent screen titled `planner-mcp-darren.fly.dev` (the raw redirect host), with no logo, and a blue warning "Learn why you're not seeing links to Privacy Policy or Terms of Service", **the OAuth consent screen branding isn't filled in yet.** That's a Cloud Console config issue, not a code bug. Code-side this app is already set up for it: see [public/privacy.html](public/privacy.html), [public/terms.html](public/terms.html), and the `cleanUrls` rewrite in [vercel.json](vercel.json) that exposes them at `/privacy` and `/terms`.

**Fill these in at https://console.cloud.google.com/apis/credentials/consent → Edit App:**

| Field | Value |
| --- | --- |
| App name | `Planner Dashboard` (not the raw fly.dev host) |
| User support email | `darrengoldschmidt@gmail.com` |
| App logo | A 120×120 PNG. Resize `public/icon-512.png` (the maskable purple/green planner mark). Google requires square, ≤1 MB, no transparency around the logo. |
| Application home page | `https://planner-dashboard-one.vercel.app` |
| Application privacy policy link | `https://planner-dashboard-one.vercel.app/privacy` |
| Application terms of service link | `https://planner-dashboard-one.vercel.app/terms` |
| Authorized domains | `vercel.app` *and* `fly.dev` — Google may reject these as "common shared hosts." If so, the only fix is a custom domain (point a domain you own at Vercel + Fly and use it in all three URLs above). |
| Developer contact information | `darrengoldschmidt@gmail.com` |

After saving, the consent screen shows the app name + logo, and the blue Privacy/Terms warning disappears.

**What still won't go away in Testing mode:** the "Make sure you trust planner-mcp-darren.fly.dev" warning and the unverified-app red interstitial. Those come from being unverified *with restricted scopes* (`gmail.modify`, `calendar.events`, contacts). The only way to remove them is to submit for **Google OAuth app verification + brand verification + restricted-scope review** — a multi-week Google-side process, not a config change. For a personal/family-of-users setup, staying in Testing mode and adding test users (see section above) is the right answer.

**Common wrong values:** don't put `https://planner-mcp-darren.fly.dev` as the home page or privacy URL — that domain has no user-facing landing page (it's the Fastify API). Use the Vercel frontend URL.

---

## Architecture at a glance

The app has **three independent pieces**. None of them are optional once you go past local-machine usage:

```
┌────────────────────────────┐    ┌──────────────────────────┐    ┌─────────────────────────┐
│  Frontend (static)         │    │  Supabase project        │    │  Planner Node server    │
│                            │    │                          │    │  (Fastify + MCP)        │
│  • Vercel / Netlify /      │    │  • Postgres (tasks,      │    │                         │
│    Cloudflare Pages        │◄──►│    workspaces, boards)   │    │  • Google OAuth broker  │
│  • Vite-built bundle       │    │  • Auth (email + Google  │    │  • Calendar / Gmail API │
│    from `src/`             │    │    sign-in)              │    │    proxy                │
│  • No backend code         │    │  • RLS per `auth.uid()`  │    │  • MCP HTTP transport   │
│                            │    │                          │    │  • SQLite (local mode)  │
└────────────────────────────┘    └──────────────────────────┘    └─────────────────────────┘
```

**Which piece does what:**

| Feature | Frontend | Supabase | Node server |
| --- | :-: | :-: | :-: |
| Tasks / projects / boards (cloud mode) | reads/writes | stores | — |
| Sign in (email or Google) | — | handles | — |
| **Google Calendar tab** | UI only | — | **required** (holds OAuth tokens) |
| **Gmail integration** | UI only | — | **required** (holds OAuth tokens) |
| MCP for AI agents (Claude Code, Cursor, etc.) | — | — | **required** |
| Local-only mode (single-machine SQLite) | reads/writes | — | **required** |

**Key insight:** the Vercel deployment is **frontend-only** ([vercel.json](vercel.json)). Calendar, Gmail, and MCP do **not** work from a Vercel-only deployment — they need the Node server running somewhere reachable over HTTPS.

---

## Two completely different Google OAuth clients

A common confusion: "I set up Google OAuth, why doesn't Calendar work?"

There are **two separate** OAuth flows in this app, and they need **two separate** OAuth clients (or one client with **both** redirect URIs added):

### 1. Supabase Auth — "Sign in with Google" on the login screen
- **Purpose:** lets users log into the planner using their Google account
- **Redirect URI:** `https://<your-supabase-ref>.supabase.co/auth/v1/callback`
- **Configured in:** Supabase Dashboard → Authentication → Providers → Google
- **Required for:** logging in (only if you want Google sign-in alongside email/password)

### 2. Planner server — Calendar & Gmail API access
- **Purpose:** lets the planner read/write your Google Calendar events and Gmail threads
- **Redirect URI:** `https://<your-planner-server>/api/auth/google/callback`
- **Configured in:** the Node server's environment (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`)
- **Required for:** the Calendar tab, the Emails tab

You can use **one OAuth client** for both — just add **both redirect URIs** to its "Authorized redirect URIs" list in Google Cloud Console. The scopes requested by the planner server are listed at [server/src/google.ts:8-18](server/src/google.ts#L8-L18).

---

## What each piece needs

### Frontend (Vercel / Netlify / Cloudflare Pages)

Build-time env vars (set in the hosting platform's dashboard):

```bash
VITE_SUPABASE_URL=https://<your-ref>.supabase.co
VITE_SUPABASE_ANON_KEY=<anon-key-from-supabase-dashboard>
VITE_PLANNER_SERVER_URL=https://<your-planner-server>   # required for Calendar/Gmail/MCP in cloud mode

# Optional Stripe-hosted billing links for the Upgrade tab
VITE_STRIPE_PRO_MONTHLY_URL=https://buy.stripe.com/...
VITE_STRIPE_PRO_YEARLY_URL=https://buy.stripe.com/...
VITE_STRIPE_UPGRADE_URL=https://buy.stripe.com/...       # fallback if there is only one checkout link
VITE_STRIPE_CUSTOMER_PORTAL_URL=https://billing.stripe.com/...
VITE_STRIPE_CONTACT_URL=mailto:billing@example.com?subject=Planner%20Enterprise
VITE_STRIPE_PRO_MONTHLY_PRICE_LABEL=$9/mo
VITE_STRIPE_PRO_YEARLY_PRICE_LABEL=$90/yr
```

**Why `VITE_PLANNER_SERVER_URL` matters:** without it, cloud-mode users have no way to point the frontend at the Node server that brokers Google API calls — the Calendar / Gmail tabs would stay disabled forever. Setting this baked-in URL means a brand-new logged-in user can click "Connect Google" with zero localStorage setup. The frontend also auto-mints a per-user MCP key on first login so the bearer-token side is automatic too (see [src/api.ts](src/api.ts) `ensureCloudPlannerToken`).

**Stripe billing links:** the Upgrade tab currently uses Stripe-hosted Payment Links for new subscriptions. Do not put Stripe secret keys in Vercel/Vite env vars; any future server-side webhook, Checkout Session, or Customer Portal integration belongs in the Node planner server.

The live `Planner Pro` Stripe objects are:

| Purpose | Stripe ID / URL | Notes |
| --- | --- | --- |
| Product | `prod_UTQLNIXgwYR6cE` | Dashboard: `https://dashboard.stripe.com/products/prod_UTQLNIXgwYR6cE` |
| Monthly recurring price | `price_1TUTWrFpkW4X4hOLOf4Au6HM` | `$9/mo` |
| Yearly recurring price | `price_1TUTWsFpkW4X4hOLoxsneI7K` | `$90/yr` |
| Monthly Payment Link | `https://buy.stripe.com/dRm7sLej20pe1My9ma24001` | Currently baked into Vercel Production via `VITE_STRIPE_PRO_MONTHLY_URL` |
| Yearly Payment Link | `https://buy.stripe.com/3cI4gza2Mb3Sbn81TI24002` | Currently baked into Vercel Production via `VITE_STRIPE_PRO_YEARLY_URL` |

Current limitation: payment links can collect subscriptions, but the app does not yet know which Supabase user paid. The success notice in [src/views/upgrade.ts](src/views/upgrade.ts) is informational only; there is no feature unlock, entitlement check, webhook handling, subscription table, or customer portal session endpoint yet.

Recommended next implementation:

1. Add Stripe server env vars to the Node planner server only: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, and price IDs such as `STRIPE_PRO_MONTHLY_PRICE_ID` / `STRIPE_PRO_YEARLY_PRICE_ID`.
2. Add authenticated server endpoints for creating Checkout Sessions and Customer Portal Sessions. Include the Supabase user/workspace identity in Checkout Session metadata or `client_reference_id`.
3. Add a Supabase table for subscriptions/customers, with RLS and `user_id`, to store Stripe customer ID, subscription ID, status, current period end, and price ID.
4. Add a raw-body Stripe webhook route on the Node server. Handle at minimum `checkout.session.completed`, `invoice.paid`, `invoice.payment_failed`, `customer.subscription.updated`, and `customer.subscription.deleted`.
5. Update the Upgrade tab to call the server endpoints instead of static Payment Links, then show "Manage subscription" only when the server knows the user has a Stripe customer/subscription.

Vercel env gotcha: when the Stripe URLs were added with `npx vercel env add`, Vercel/PowerShell stored newline characters in the encrypted values. [src/views/upgrade.ts](src/views/upgrade.ts) uses `cleanEnv()` to trim all `VITE_STRIPE_*` values before rendering links; keep this unless the env vars are recreated and verified without trailing whitespace.

Build command: `npm run build:web`. Output: `dist/`.

The frontend defaults to **cloud mode** when `VITE_SUPABASE_URL` is set ([src/api.ts:68](src/api.ts#L68)).

The user pastes the **Planner server URL** into Settings → Planner server (stored in localStorage). That's how the frontend knows where to find Calendar / Gmail / MCP. Without it, those features stay disabled.

### Supabase project

In the Supabase dashboard:

1. **Database** — apply `supabase/migrations/` (the cloud bootstrap script does this; see README "Cloud account mode").
2. **Authentication → Providers → Google** (optional, only for "Sign in with Google"):
   - Client ID + Client Secret from Google Cloud Console
   - Authorized redirect URI on the Google client: `https://<ref>.supabase.co/auth/v1/callback`
3. **Authentication → URL Configuration** — add your Vercel domain to "Site URL" and "Redirect URLs".

### Planner Node server (Fly / Railway / Render / Docker)

Required env vars:

```bash
HOST=0.0.0.0
PORT=4317
DATA_DIR=/data                              # mounted volume in the container

# Auth into the planner server itself
PLANNER_TOKEN=<random-32-byte-hex>          # legacy local-mode bearer; still required

# Cloud-mode Postgres (so the server can read your Supabase data with RLS bypassed)
SUPABASE_URL=https://<ref>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<service-role-key>   # SECRET — never ship to browser

# Google Calendar + Gmail OAuth (required for the Calendar / Emails tabs)
GOOGLE_CLIENT_ID=<from-google-cloud-console>
GOOGLE_CLIENT_SECRET=<from-google-cloud-console>
GOOGLE_REDIRECT_URI=https://<your-planner-server>/api/auth/google/callback

# CORS — let your frontend domain call the server
ALLOWED_ORIGINS=https://your-app.vercel.app,https://your-custom-domain.com

# In-app feedback modal -> your inbox via Resend (https://resend.com)
# Free tier covers 3,000 emails/month with no credit card.
RESEND_API_KEY=re_<your-key>
FEEDBACK_RECIPIENT_EMAIL=you@example.com
# Optional: override the sender once you've verified a domain in Resend.
# Defaults to "Planner Feedback <onboarding@resend.dev>" which works without
# DNS setup but lands in some inboxes' Promotions tab.
# FEEDBACK_FROM_EMAIL=Planner Feedback <feedback@yourdomain.com>

# Break-it-down coach (chat agent inside the "Break it down" modal)
# When set, every signed-in user can use the coach without configuring their
# own key. Users can also paste their own key in Settings → Break-it-down
# coach, which overrides this server fallback for their requests only.
# Get a key at https://console.anthropic.com/.
ANTHROPIC_API_KEY=sk-ant-<your-key>
# Optional: override the model. Defaults to claude-sonnet-4-6 (warmer + better
# at nuance and book references — chosen specifically for this coach).
# COACH_MODEL=claude-sonnet-4-6

# Future Stripe subscription authority (not wired yet)
# STRIPE_SECRET_KEY=sk_live_...
# STRIPE_WEBHOOK_SECRET=whsec_...
# STRIPE_PRO_MONTHLY_PRICE_ID=price_1TUTWrFpkW4X4hOLOf4Au6HM
# STRIPE_PRO_YEARLY_PRICE_ID=price_1TUTWsFpkW4X4hOLoxsneI7K
```

Reference: [server/src/config.ts](server/src/config.ts) for the full env-var list. Stripe env vars are documented for the next server-side billing pass, but `server/src/config.ts` does not read them yet; add them there when implementing webhooks or Checkout Session endpoints.

---

## Deploying the Node server

Three pre-configured options. Pick one. All three host the same Docker image built from [Dockerfile.mcp](Dockerfile.mcp).

### Fly.io (recommended for personal use)

Config: [fly.toml](fly.toml).

```bash
fly launch --no-deploy --copy-config --name planner-mcp-<your-name>
fly volumes create planner_data --size 1
fly secrets set \
  PLANNER_TOKEN=$(openssl rand -hex 32) \
  SUPABASE_URL=https://<ref>.supabase.co \
  SUPABASE_SERVICE_ROLE_KEY=<service-role-key> \
  GOOGLE_CLIENT_ID=<...> \
  GOOGLE_CLIENT_SECRET=<...> \
  GOOGLE_REDIRECT_URI=https://planner-mcp-<your-name>.fly.dev/api/auth/google/callback \
  ALLOWED_ORIGINS=https://<your-vercel-domain>.vercel.app
fly deploy
```

### Railway

Config: [railway.json](railway.json). Add the env vars above in the Railway dashboard, then `railway up`.

### Render

Config: [render.yaml](render.yaml). Push to a connected repo, create a Blueprint from `render.yaml`, paste the env vars when prompted.

---

## Wiring it all together — first-time checklist

Going from zero to a working Calendar tab on the Vercel deployment:

- [ ] **Supabase project created** with the migrations applied (one-shot via `npm run cloud:bootstrap`, see README).
- [ ] **Vercel deployment** has `VITE_SUPABASE_URL` + `VITE_SUPABASE_ANON_KEY` set as env vars.
- [ ] **Google Cloud OAuth client** exists in Google Cloud Console with **two redirect URIs**:
  - `https://<supabase-ref>.supabase.co/auth/v1/callback` (for Supabase Auth — optional)
  - `https://<planner-server>/api/auth/google/callback` (for Calendar / Gmail — required)
- [ ] **Node server deployed** to Fly / Railway / Render with all env vars from "Planner Node server" above, including `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `SUPABASE_*`, `ALLOWED_ORIGINS`.
- [ ] **Frontend points at the server**: open the deployed app → Settings → Planner server → paste the deployed server URL + a planner token. (Cloud-mode users mint a per-user MCP key under Settings → Planner server & agent access.)
- [ ] **Calendar tab** now shows "Connect Google" as enabled. Click it → consent → return to app → events load.
- [ ] **PWA assets present**: `public/manifest.webmanifest`, `public/icon-192.png`, `public/icon-512.png`, `public/icon-maskable-512.png`, `public/apple-touch-icon.png`. Vercel auto-copies everything in `public/`, so the only failure mode here is git-tracking — confirm those files are committed. Verify after deploy: `curl https://<frontend>/manifest.webmanifest`.
  - **Common wrong values:** `theme-color` meta tags in [index.html](index.html) currently match `#212121` (dark) and `#f6f7fb` (light). If those tokens change in [src/styles.css](src/styles.css) (`--c-surface`), update both meta tags too — they paint the mobile browser chrome and a mismatch shows as a visible seam between page and toolbar.

If the Connect Google button is **still disabled** after this:

1. Open `https://<planner-server>/api/google/status?workspaceId=<id>` with `Authorization: Bearer <token>` — `configured: false` means the server didn't load the Google env vars (typo / not redeployed).
2. Check `ALLOWED_ORIGINS` includes the exact frontend domain (no trailing slash).
3. Check the Vercel build is on a recent commit — older builds may not include the calendar UI.

---

## Local development

`npm run dev` runs the server (:4317) and the web UI (:5173) concurrently. Vite proxies `/api/*` and `/mcp` to the server, so same-origin "just works." For Calendar locally, put `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` in `server/.env` and add `http://127.0.0.1:4317/api/auth/google/callback` as a redirect URI on the OAuth client.

---

## Where things break, and where to look

| Symptom | First place to check |
| --- | --- |
| "Connect Google" button disabled | server `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` not set, or frontend can't reach server |
| Login works but Calendar tab shows "not connected" forever | redirect URI mismatch — Google's must match `GOOGLE_REDIRECT_URI` exactly |
| CORS errors in browser console | `ALLOWED_ORIGINS` missing the frontend domain |
| Cloud-mode tasks don't load | `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` wrong on the Node server |
| MCP clients can't connect | wrong bearer token, or planner server URL not HTTPS |
| Connect Google opens then says "configuration error" | `GOOGLE_REDIRECT_URI` env var doesn't match the URI registered in Google Cloud Console |
| Feedback modal returns "Feedback isn't set up" (503) | server is missing `RESEND_API_KEY` or `FEEDBACK_RECIPIENT_EMAIL` — set both and redeploy |
| Feedback returns "Couldn't reach the email provider" (502) | Resend is down or the API key is wrong; check the planner server logs for the underlying error |
| Coach panel says "isn't set up" (503) | server is missing `ANTHROPIC_API_KEY` (and the user hasn't pasted their own in Settings → Break-it-down coach) |
| Coach panel says "invalid_api_key" | the user-pasted Anthropic key is malformed or revoked — open Settings and clear it, or replace it with a fresh `sk-ant-…` key |

---

## Feedback modal (in-app → your inbox)

The sidebar **Feedback** button opens a modal that POSTs to `/api/feedback` on the planner server, which forwards the message to `FEEDBACK_RECIPIENT_EMAIL` via [Resend](https://resend.com). Implementation: [src/components/feedbackModal.ts](src/components/feedbackModal.ts) (UI), [server/src/routes.ts](server/src/routes.ts) (`/api/feedback`).

**Setup (one-time):**

1. Create a free Resend account at https://resend.com (3,000 emails/mo, no card).
2. Generate an API key → copy it.
3. On the planner server, set `RESEND_API_KEY` and `FEEDBACK_RECIPIENT_EMAIL` (see env-var block above) and redeploy. On Fly:
   ```powershell
   & "$env:USERPROFILE\.fly\bin\flyctl.exe" secrets set `
     RESEND_API_KEY=re_xxx `
     FEEDBACK_RECIPIENT_EMAIL=darrengoldschmidt@gmail.com `
     -a planner-mcp-darren
   ```
4. Submit a test message from the app — it should land in your inbox within seconds.

**Notes:**
- The route is **unauthenticated** so any visitor (signed-in or not) can submit feedback. Per-IP rate limiting (`RATE_LIMIT_IP_MAX`) still applies.
- Default sender uses Resend's `onboarding@resend.dev` so no DNS setup is required. If your messages end up in the Promotions tab, verify a custom domain in Resend and set `FEEDBACK_FROM_EMAIL` to use it.
- The `Reply-To` header is set to whatever the submitter typed in the optional "Email for follow-up" field. Hitting Reply in your inbox will write back to them.
