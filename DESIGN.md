---
name: Planner Dashboard
description: Calm, dense, ChatGPT-adjacent productivity surface. Dark-first, accent green, generous radii, restrained shadows.
defaultTheme: dark
colors:
  brand:
    accent: "#10a37f"
    accent-hover: "#0e8f6e"
    accent-soft: "rgba(16,163,127,0.12)"
  surface-dark:
    sidebar: "#181818"
    base: "#212121"
    raised: "#2a2a2a"
    muted: "#2f2f2f"
    hover: "#2f2f2f"
    border: "rgba(255,255,255,0.08)"
  surface-light:
    sidebar: "#f9f9f9"
    base: "#ffffff"
    raised: "#ffffff"
    muted: "#f4f4f4"
    hover: "#f2f2f2"
    border: "rgba(0,0,0,0.10)"
  ink-dark:
    default: "rgb(236 236 236)"
    muted: "rgb(180 180 180)"
    faint: "rgb(142 142 142)"
  ink-light:
    default: "rgb(13 13 13)"
    muted: "rgb(74 74 74)"
    faint: "rgb(107 107 107)"
  semantic:
    danger: "#ef4444"
    warn: "#eab308"
    ok: "#10a37f"
    info: "#60a5fa"
  matrix:
    q1-do-first: { text: "#16a34a", border-light: "#7ccc9d", bg-light: "#d4efe0" }
    q2-schedule: { text: "#2563eb", border-light: "#8fb3f5", bg-light: "#d5e3fc" }
    q3-delegate: { text: "#eab308", border-light: "#e8c664", bg-light: "#fbeeb7" }
    q4-eliminate: { text: "#ec4899", border-light: "#f196b8", bg-light: "#fbd3e3" }
  focus-mode:
    primary: "#f6c453"
    secondary: "#ffdd78"
    warm: "#b87916"
  marketing:
    hero-accent: "#7c3aed"
    hero-accent-deep: "#6d28d9"
    hero-soft: "rgba(180, 140, 255, 0.2)"
    cta-bg: "#0d0d0d"
    cta-bg-hover: "#1f1f1f"
    card-bg: "#ffffff"
    shadow-card: "0 22px 50px -22px rgba(80, 40, 160, 0.2), 0 4px 14px -4px rgba(80, 40, 160, 0.07)"
    shadow-pro: "0 26px 60px -20px rgba(124, 58, 237, 0.3), 0 8px 22px -6px rgba(80, 40, 160, 0.12)"
typography:
  fontFamily:
    sans: "Inter, 'SF Pro Text', 'Segoe UI', system-ui, sans-serif"
    mono: "JetBrains Mono, Menlo, Consolas, monospace"
  weights: [400, 500, 600, 700]
  scale:
    body: "15px"
    body-form: "0.92rem"
    label: "0.78rem"
    label-tiny: "0.72rem"
    chip: "0.72rem"
    h3: "0.98rem"
    h2: "1.1rem"
    h2-quadrant: "1.15rem"
    h1: "1.55rem"
  letterSpacing:
    heading: "-0.01em"
    label-uppercase: "0.02em"
    rank-display: "0.18em"
  lineHeight:
    body: "1.5"
    item: "1.2"
spacing:
  gutter-sm: "0.5rem"
  gutter: "1rem"
  gutter-lg: "1.5rem"
  scale: ["0.25rem", "0.5rem", "0.75rem", "1rem", "1.5rem", "2rem"]
rounded:
  sm: "0.375rem"
  DEFAULT: "0.5rem"
  md: "0.625rem"
  lg: "0.75rem"
  xl: "1rem"
  "2xl": "1.25rem"
  "3xl": "1.75rem"
  full: "9999px"
shadow:
  card: "0 1px 2px rgba(0, 0, 0, 0.15)"
  card-light: "0 1px 2px rgba(0, 0, 0, 0.04)"
  card-hover: "0 6px 22px rgba(0, 0, 0, 0.35)"
  card-hover-light: "0 6px 22px rgba(0, 0, 0, 0.08)"
  pop: "0 12px 32px rgba(0, 0, 0, 0.35)"
  pop-light: "0 12px 32px rgba(0, 0, 0, 0.12)"
  ring: "0 0 0 2px rgba(16, 163, 127, 0.45)"
  focus-ring: "0 0 0 2px rgba(16, 163, 127, 0.25)"
  cta: "0 10px 24px rgba(16, 163, 127, 0.32)"
layout:
  sidebar-width: "260px"
  view-max-width: "820px"
  modal-max-width: "600px"
  modal-max-width-sm: "440px"
motion:
  fast: "120ms ease"
  base: "160ms ease-out"
  slow: "200ms ease"
---

# Planner Dashboard — Design System

Read this first if you're an agent generating UI for this app, or a human about to add a new view. The goal is that any new screen feels like it belongs next to the existing ones.

## Overview
A calm, dense productivity surface. The aesthetic borrows from ChatGPT's app shell: a quiet dark sidebar, a single-column main area with a generous max-width, soft `2xl` radii, and a single brand-green accent (`#10a37f`) that signals only the most important action.

The interface is **dark-first**. Light mode exists and is functional, but dark is the canonical design — boot splash, focus mode, and most polish live there. New components should be designed in dark and verified in light.

## Theming
- Theme is controlled by `body[data-theme="dark" | "light"]`. Default is dark.
- Tailwind's `darkMode` selector targets `body[data-theme="dark"]`, so use `dark:` utilities sparingly — most theming is done via the `surface-*` and `ink-*` color families which already swap automatically.
- Text colors are defined as `rgb(var(--c-ink) / <alpha-value>)` so opacity utilities (`text-ink/70`) work in both themes.
- A `color-scheme` meta + inline `<body>` background in [index.html](index.html) prevents flash before CSS lands. Don't remove it.

## Colors

### Accent — the only brand color
`#10a37f` is used **sparingly**: primary CTAs, the active nav indicator, focus rings, the workspace badge. Never use it for body copy, decorative icons, or large fills. If something feels noisy, you're using accent where you shouldn't be.

Soft variant `rgba(16,163,127,0.12)` is for hover states on accent-tinted rows and the workspace chip background.

### Surfaces
Layered, not flat. Three depth steps in dark mode:

| Layer | Dark | Light | Use |
|---|---|---|---|
| Sidebar | `#181818` | `#f9f9f9` | App nav, separated from main |
| Base | `#212121` | `#ffffff` | Main content background |
| Raised | `#2a2a2a` | `#ffffff` + `card` shadow | Cards, modals, popovers |
| Muted | `#2f2f2f` | `#f4f4f4` | Inputs, chip backgrounds |
| Hover | `#2f2f2f` | `#f2f2f2` | Row/button hover state |

In light mode `raised` and `base` collapse to the same `#ffffff` — separation comes from the `card` shadow instead of a different fill.

### Ink (text)
Three steps: default, muted, faint. Avoid hardcoding `text-white` or `text-black` — always go through the `ink-*` scale so theming works.

### Semantic
- `danger #ef4444` — destructive actions, validation errors, overdue
- `warn #eab308` — pinned-to-Today indicator, warnings
- `ok #10a37f` — success (reuses accent intentionally)
- `info #60a5fa` — informational chips, hints

### Matrix quadrants
The Eisenhower matrix uses four corner-coded colors. They are **only** for the matrix view. Don't reuse Q1 green for unrelated success states — use `ok` for that.

## Typography

- **Family**: Inter for everything. JetBrains Mono is configured but only falls back; there's no actual mono font loaded yet.
- **Weights**: 400 / 500 / 600 / 700. Don't add 300 or 800.
- **Semantic scale** (use these for new code): `text-chip` `text-label` `text-body-sm` `text-body` `text-h3` `text-h2` `text-h1` `text-display`. Defined in [tailwind.config.js](tailwind.config.js) with line-height and letter-spacing baked in, so `text-h1` already includes `tracking-tight`. Equivalent CSS variables (`--fs-*`) live in [src/styles.css](src/styles.css) for plain-CSS rules.
- **Don't introduce new sizes.** If something doesn't fit the scale, either pick the closest token or argue here for adding a new one. Existing arbitrary sizes (`text-[15px]`, `text-[0.92rem]`) will be migrated incrementally.

## Spacing & layout
- App shell is `260px sidebar + 1fr main`.
- Main views cap at `820px` and center. Resist widening — density comes from typography, not from filling the viewport.
- Default gap inside cards: `0.75rem` (gap-3). Default page padding: `1.5rem` (gutter-lg).

## Shape & elevation

- **Radii** trend large. Cards and modals are `2xl` (`1.25rem`); quadrants are `3xl` (`1.75rem`). Buttons are `lg`. Chips and pill buttons are `full`.
- **Shadows** are restrained. All available as Tailwind utilities (`shadow-card`, `shadow-pop`, …) and as CSS vars (`--shadow-card`, …) which auto-swap between dark/light:
  - `card` — barely visible, just enough to lift cards in light mode.
  - `card-hover` — cards/quadrants on hover.
  - `pop` — modals and popovers.
  - `ring` / `focus-ring` — focus indicators (ring is the bolder default; focus-ring is the softer input variant).
  - `cta` — only the primary CTA gets a colored accent glow.
  Don't invent a new shadow without a reason.
- **Borders** are almost always `1px`. The `2px` focus ring is the exception. Dashed borders are reserved for "type here to add" inputs (e.g. quadrant add fields).

## Components

### Buttons
- **Primary** — `bg-accent text-white rounded-full px-4 py-1.5`. Pill-shaped. Rare on screen — usually one per view.
- **Secondary** — `bg-transparent border border-surface-border rounded-lg`. Default for any non-primary action.
- **Ghost** — same as secondary but no border until hover; used in toolbars and item rows.
- **Danger** — `text-danger`, `hover:bg-danger/10`. Border stays transparent.
- **Icon button** — `w-8 h-8 rounded-lg`, centered icon. Pinned-state icons get `text-warn`.

### Inputs
- Standard: `bg-surface-muted border border-surface-border rounded-xl px-3 py-2`.
- Focus: border darkens to `border-ink/30` plus a `0 0 0 2px rgba(16,163,127,0.25)` ring.
- The **quick-capture pill** at the top of Today is the only input that intentionally has no border or background — it melts into its container. Don't replicate that pattern elsewhere unless it's genuinely the same idiom.

### Cards
`bg-surface-raised border border-surface-border rounded-2xl px-5 py-4`. In light mode, the border softens (`border-black/10`) and a `card` shadow does the lifting.

### Item rows
`flex items-center justify-between gap-3 px-3 py-2 rounded-lg`. Lighter visual weight than a card — they're list elements, not standalone surfaces.

### Chips
`rounded-full px-2.5 py-0.5 text-[0.72rem]`. Default fill is `surface-muted`. Variants exist for accent (workspace), danger, warn — all built by swapping fill + text color, never by changing shape.

### Modals
Overlay `bg-black/60 backdrop-blur-sm`, dialog uses `pop` shadow and the standard card chrome plus a thin border-divided header and footer.

### Sidebar nav
`260px` fixed. Items are `rounded-lg`, `text-sm`, `px-3 py-2`. Active state uses a soft accent fill, never pure accent. Reorderable via drag — keep `is-drop-before`/`is-drop-after` markers if you touch it.

## Focus mode (special case)
Focus mode is the only place that breaks the green accent. It uses a gold/amber palette (`#f6c453` / `#ffdd78` / `#b87916`) and progresses through five rank states (`warming` → `momentum` → `locked` → `deep` → `flow`) which scale `--focus-energy`, `--focus-edge-alpha`, and `--focus-edge-size` to make the surface feel more "lit" the longer the user stays in flow. It's intentionally a different visual language — when in focus mode, the rest of the app is supposed to recede.

## Marketing surfaces (the "selling" side)
The Upgrade tab ([src/views/upgrade.ts](src/views/upgrade.ts), `.upgrade-*` rules in [src/styles.css](src/styles.css)) is intentionally **a different design system** from the rest of the app. The working surface is calm and dense; the marketing surface is bigger, brighter, more confident. Don't try to unify them — splitting "working" UI from "selling" UI is the point.

When adding a landing page, onboarding hero, share-invite screen, or any other "selling" surface, follow the marketing language below, not the working language above.

**Marketing palette:**
- **Hero accent** — violet `#7c3aed`, deeper text variant `#6d28d9`, soft fills `rgba(180, 140, 255, 0.2)` and `rgba(124, 58, 237, 0.18)`. Used for category labels, "Most popular" badges, dot indicators.
- **Primary CTA** — jet black `#0d0d0d` (hover `#1f1f1f`), white text, pill-shaped. Not green. The "Upgrade with Stripe" button is intentionally black.
- **Cards** — pure white `#ffffff` even in dark mode. Pro card adds a subtle radial gradient (`rgba(180, 140, 255, 0.2)` top-right, `rgba(190, 158, 255, 0.1)` bottom-left). Background is light, never dark.
- **Shadows** — purple-tinted, layered: `0 22px 50px -22px rgba(80, 40, 160, 0.2)` plus `0 4px 14px -4px rgba(80, 40, 160, 0.07)`. Pro card gets a heavier violet glow. These are *marketing* shadows — don't use them on working surfaces.

**Marketing scale:**
- Card radius: `1.75rem` (larger than the app's `1.25rem` cards)
- Plan title (h2): `1.6rem`, weight 700, tracking `-0.015em`
- Price amount: `2.6rem`, weight 700, tracking `-0.035em` (much tighter than the working scale)
- Body / feature list: `0.95rem`, line-height `1.5`
- Price-suffix and sub-copy: `0.85rem`, gray `#888`

**Marketing motion:**
- Cards lift on hover: `transform: translateY(-3px)` (Pro card: `-5px`)
- Transitions use `200ms ease` (slower, more "show off" than the working surface's snappy 120/160ms)
- Buttons use `140ms ease` for press feedback

**Don't:**
- Don't put the green accent on a marketing surface. It belongs to the working app.
- Don't use marketing shadows or violet shadows on working surfaces — they'll feel out of place.
- Don't migrate marketing surfaces to dark mode. They are always light, always white-card.

## Do's and don'ts
- **Do** route every theme-aware color through the `surface-*` / `ink-*` scales so light mode works.
- **Do** prefer existing radius and shadow tokens over inventing new ones.
- **Do** keep accent green rare. One per view is usually right.
- **Don't** widen the main content area past `820px`.
- **Don't** mix `rounded-md` and `rounded-2xl` in the same component. Pick a scale and stay there.
- **Don't** introduce new shades of gray. There are already five surface layers and three ink layers — that's enough.
- **Don't** add `transition-all` blanket rules. Animate specific properties (`transition-colors`, `transition-transform`).

## Known weak spots (active polish targets)
This is real, not aspirational — the app has accumulated some inconsistency that's worth fixing. Documented here so an agent doing UI work knows what's deliberate and what isn't:

1. **Light mode is rougher than dark.** Surface hierarchy is less coherent (multiple ad-hoc grays in inline overrides). Treat any new light-mode work as an opportunity to consolidate.
2. **Existing arbitrary sizes haven't been migrated to the semantic scale yet.** Tokens (`text-chip` … `text-display`) exist; many older components still use `text-[15px]`, `text-[0.92rem]`. Migrate opportunistically when you touch a component.
3. **Two button systems.** Both `button.primary` and `.button-like.primary` exist. Prefer the `button` selector path for new work.
4. **Focus mode colors are inline.** They're not in [tailwind.config.js](tailwind.config.js) — they live as raw hex in HTML/CSS. Fine for now; refactor when focus mode gets touched.

When you fix one of these, update this section in the same PR.
