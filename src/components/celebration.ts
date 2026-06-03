// Ambient celebration shown when the user finishes a task. Goal: maximum
// dopamine, zero friction. The overlay floats over the app but does NOT
// block interaction — the user can keep clicking, typing, and finishing
// more tasks while the confetti is still in the air. The only interactive
// element is the optional Undo pill.
//
// Dismiss rules: any click anywhere (after a short grace period to avoid
// eating the originating click), Escape, Undo, or the auto-timer.
//
// Stage 2 supports a `points` number; stage 1 callers can omit it and the
// celebration just shows the hype headline + encouragement.

export type CelebrationOptions = {
  headline?: string;
  message?: string;
  points?: number;
  actionLabel?: string;
  onAction?: () => void | Promise<void>;
  durationMs?: number;
};

// Hype headlines. We rotate these so two finishes in a row don't show the
// exact same words — keeps the moment feeling fresh, not formulaic.
const HYPE_HEADLINES: string[] = [
  'Crushed it!',
  'Nailed it!',
  "Let's gooo!",
  'Boom!',
  'Done and dusted!',
  'Keep it rolling!',
  'Another one down!',
  "That's the way!",
  'Momentum!',
  'Huge.',
  'Shipped!',
  'On fire!',
  'Yes!',
  'Locked in.',
];

// Encouragement subtitles — longer, sentence-style. Designed to actually land
// emotionally, not just be filler. Add freely.
const ENCOURAGEMENTS: string[] = [
  'Success breeds more success.',
  'Celebrate to keep the momentum.',
  'One down. Keep the chain going.',
  'Progress beats perfection.',
  'Small wins stack into big ones.',
  'Done is better than perfect.',
  'Momentum is the real productivity hack.',
  'You showed up. That\u2019s half the battle.',
  'Finish energy \u2014 bottle it.',
  'Future-you just said thanks.',
  'Action cures anxiety.',
  'Keep shipping. Keep proving it.',
  'That\u2019s how it gets done.',
  'Every finish makes the next one easier.',
  'You\u2019re building a streak. Keep going.',
  'This is what showing up looks like.',
];

export function pickEncouragement(): string {
  return ENCOURAGEMENTS[Math.floor(Math.random() * ENCOURAGEMENTS.length)];
}

export function pickHypeHeadline(): string {
  return HYPE_HEADLINES[Math.floor(Math.random() * HYPE_HEADLINES.length)];
}

// Confetti palette. Saturated + varied so the burst reads as colorful party
// vibes instead of one-note.
const CONFETTI_PALETTE = [
  '#ef4444', '#f97316', '#f59e0b', '#eab308',
  '#22c55e', '#14b8a6', '#3b82f6', '#6366f1',
  '#a855f7', '#ec4899', '#f43f5e',
];

// Grace period before the document-level "click anywhere dismisses" listener
// starts caring. Protects against the tail end of whatever click triggered
// the finish (e.g. synthetic events, touch → mouse replays).
const DISMISS_GRACE_MS = 200;

export async function showCelebration(options: CelebrationOptions = {}): Promise<void> {
  // Wait for body to exist (mirrors the toast container bootstrap). This
  // matters on the very first render before the app shell is mounted.
  if (!document.body) {
    await new Promise<void>((r) => document.addEventListener('DOMContentLoaded', () => r(), { once: true }));
  }

  // If one is already up from a rapid-fire finish, dismiss it instantly so
  // the new celebration isn't fighting stale confetti.
  document.querySelectorAll('.celebration-overlay').forEach((el) => el.remove());

  const headline = options.headline ?? pickHypeHeadline();
  const message = options.message ?? pickEncouragement();
  const duration = options.durationMs ?? 2800;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const overlay = document.createElement('div');
  overlay.className = 'celebration-overlay';
  // role=status + aria-live keeps screen readers in the loop without the
  // modal semantics — this isn't a dialog anymore, it's an ambient update.
  overlay.setAttribute('role', 'status');
  overlay.setAttribute('aria-live', 'polite');
  overlay.setAttribute('aria-label', 'Task finished');

  const card = document.createElement('div');
  card.className = 'celebration-card';

  // The floating confetti lives at the overlay layer so pieces can fly out
  // past the card. Two kinds in parallel: a radial burst from the center of
  // the card, and a rain of pieces falling from the top of the viewport.
  const confettiLayer = document.createElement('div');
  confettiLayer.className = 'celebration-confetti-layer';
  confettiLayer.setAttribute('aria-hidden', 'true');

  if (!reduceMotion) {
    spawnBurst(confettiLayer, 34);
    spawnRain(confettiLayer, 22);
  }

  const badge = document.createElement('div');
  badge.className = 'celebration-badge';
  badge.textContent = 'Finished';

  const head = document.createElement('h2');
  head.className = 'celebration-headline';
  head.textContent = headline;

  card.append(badge, head);

  if (typeof options.points === 'number' && options.points > 0) {
    const pts = document.createElement('div');
    pts.className = 'celebration-points-big';
    const plus = document.createElement('span');
    plus.className = 'celebration-points-plus';
    plus.textContent = '+';
    const num = document.createElement('span');
    num.className = 'celebration-points-num';
    num.textContent = String(options.points);
    const unit = document.createElement('span');
    unit.className = 'celebration-points-unit';
    unit.textContent = options.points === 1 ? 'point' : 'points';
    pts.append(plus, num, unit);
    card.appendChild(pts);
  }

  const sub = document.createElement('p');
  sub.className = 'celebration-sub';
  sub.textContent = message;
  card.appendChild(sub);

  // Undo is the only interactive affordance now. If the caller didn't pass
  // one we skip the actions row entirely — there's no "Keep going" button
  // anymore because returning to work *is* dismissing.
  if (options.actionLabel && options.onAction) {
    const actions = document.createElement('div');
    actions.className = 'celebration-actions';

    const undo = document.createElement('button');
    undo.type = 'button';
    undo.className = 'celebration-btn celebration-btn-ghost';
    undo.textContent = options.actionLabel;
    undo.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      try {
        await options.onAction?.();
      } finally {
        close();
      }
    });
    actions.appendChild(undo);
    card.appendChild(actions);
  }

  overlay.append(confettiLayer, card);
  document.body.appendChild(overlay);

  // Entrance: next frame flip so the CSS transitions fire.
  requestAnimationFrame(() => overlay.classList.add('is-open'));

  // We deliberately do NOT grab focus. The user is in flow; yanking focus
  // away from whatever they were doing would defeat the whole point of
  // going non-blocking.

  const bornAt = performance.now();
  let timer: number | null = window.setTimeout(() => close(), duration);
  let closed = false;

  function close() {
    if (closed) return;
    closed = true;
    if (timer != null) {
      window.clearTimeout(timer);
      timer = null;
    }
    overlay.classList.add('is-leaving');
    overlay.classList.remove('is-open');
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('pointerdown', onDocPointerDown, true);
    window.setTimeout(() => overlay.remove(), 260);
  }

  function onKey(ev: KeyboardEvent) {
    // Only Escape. Enter/Space would fight the user if they're typing in
    // the quick-capture box right after finishing something.
    if (ev.key === 'Escape') {
      close();
    }
  }
  document.addEventListener('keydown', onKey);

  // Any click anywhere dismisses the overlay. The overlay itself is
  // pointer-events: none (see styles.css), so this listener is the only
  // way clicks get observed — and clicks still pass through to whatever
  // UI is underneath, which is the whole point. Capture phase so we run
  // regardless of stopPropagation elsewhere. The grace period avoids
  // dismissing from the tail of the click that triggered the finish.
  function onDocPointerDown() {
    if (performance.now() - bornAt < DISMISS_GRACE_MS) return;
    close();
  }
  document.addEventListener('pointerdown', onDocPointerDown, true);
}

function spawnBurst(layer: HTMLElement, count: number): void {
  for (let i = 0; i < count; i++) {
    const piece = document.createElement('span');
    piece.className = 'celebration-piece celebration-piece-burst';
    const angle = (360 / count) * i + Math.random() * 18 - 9;
    const distance = 180 + Math.random() * 220;
    const rotStart = Math.random() * 360;
    const rotEnd = rotStart + 360 + Math.random() * 720;
    const delay = Math.random() * 180;
    const duration = 900 + Math.random() * 600;
    const color = CONFETTI_PALETTE[i % CONFETTI_PALETTE.length];
    const size = 7 + Math.random() * 8;
    piece.style.setProperty('--angle', `${angle}deg`);
    piece.style.setProperty('--distance', `${distance}px`);
    piece.style.setProperty('--rot-start', `${rotStart}deg`);
    piece.style.setProperty('--rot-end', `${rotEnd}deg`);
    piece.style.animationDelay = `${delay}ms`;
    piece.style.animationDuration = `${duration}ms`;
    piece.style.background = color;
    piece.style.width = `${size}px`;
    piece.style.height = `${size * 1.6}px`;
    layer.appendChild(piece);
  }
}

function spawnRain(layer: HTMLElement, count: number): void {
  for (let i = 0; i < count; i++) {
    const piece = document.createElement('span');
    piece.className = 'celebration-piece celebration-piece-rain';
    const xPct = Math.random() * 100;
    const drift = -30 + Math.random() * 60;
    const rotStart = Math.random() * 360;
    const rotEnd = rotStart + 360 + Math.random() * 720;
    const delay = 150 + Math.random() * 900;
    const duration = 1800 + Math.random() * 1600;
    const color = CONFETTI_PALETTE[(i + 3) % CONFETTI_PALETTE.length];
    const size = 6 + Math.random() * 8;
    piece.style.left = `${xPct}%`;
    piece.style.setProperty('--drift', `${drift}px`);
    piece.style.setProperty('--rot-start', `${rotStart}deg`);
    piece.style.setProperty('--rot-end', `${rotEnd}deg`);
    piece.style.animationDelay = `${delay}ms`;
    piece.style.animationDuration = `${duration}ms`;
    piece.style.background = color;
    piece.style.width = `${size}px`;
    piece.style.height = `${size * 1.8}px`;
    layer.appendChild(piece);
  }
}
