// Tiny "+1 Captured" flair shown the instant a new task lands. Designed to
// be *noticeably* celebratory (capture-blue pill, soft confetti puff,
// floating rise) but never disruptive — it's pointer-events: none, never
// grabs focus, and lives in the document layer so it floats over whatever
// the user is doing without locking them out of it.
//
// Different from showCelebration() (the big finish overlay) on every axis:
// no card, no headline, no Undo affordance, no auto-dismiss timer to fight
// — it just floats up and disappears in ~1.6s. The user can keep typing
// the next task while it's still in the air, which is the whole point.

const PUFF_PALETTE = [
  '#3b82f6',
  '#60a5fa',
  '#93c5fd',
  '#a855f7',
  '#22c55e',
  '#fbbf24',
];

// Cap stacked flairs so a stress-test (paste 30 tasks at once, agent batch
// dump, etc.) doesn't litter the screen with overlapping pills. Anything
// older than this gets evicted as new ones come in.
const MAX_LIVE_FLAIRS = 4;

export type CaptureFlairOptions = {
  // Where the pill should sprout from. Element → its center; {x,y} →
  // pixel coords (viewport, since the flair is fixed-positioned). Omit
  // for a sensible default (top-center, ~80px down).
  anchor?: HTMLElement | { x: number; y: number };
  points?: number;
  label?: string;
  // How long the whole flair lives (entrance + hold + exit), ms.
  durationMs?: number;
};

export function showCaptureFlair(opts: CaptureFlairOptions = {}): void {
  if (!document.body) return;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const points = opts.points ?? 1;
  const label = opts.label ?? 'Captured!';
  const duration = opts.durationMs ?? 1600;

  // Evict the oldest flair if we're at the cap. Keeps the screen breath-
  // able when someone batch-creates tasks.
  const live = document.querySelectorAll<HTMLElement>('.capture-flair');
  if (live.length >= MAX_LIVE_FLAIRS) {
    live[0].remove();
  }

  const { x, y } = resolveAnchor(opts.anchor);

  const wrap = document.createElement('div');
  wrap.className = 'capture-flair';
  wrap.setAttribute('aria-hidden', 'true');
  wrap.style.left = `${x}px`;
  wrap.style.top = `${y}px`;
  wrap.innerHTML = `
    <span class="capture-flair-amount">+${points}</span>
    <span class="capture-flair-label"></span>
  `;
  // Set label via textContent to avoid HTML injection.
  wrap.querySelector<HTMLElement>('.capture-flair-label')!.textContent = label;

  document.body.appendChild(wrap);

  if (!reduceMotion) {
    spawnPuff(wrap, 12);
  }

  // Defer one frame so the entrance transition fires.
  requestAnimationFrame(() => wrap.classList.add('is-floating'));
  window.setTimeout(() => wrap.remove(), duration);
}

function resolveAnchor(anchor: CaptureFlairOptions['anchor']): {
  x: number;
  y: number;
} {
  if (anchor && typeof (anchor as HTMLElement).getBoundingClientRect === 'function') {
    const rect = (anchor as HTMLElement).getBoundingClientRect();
    // Center of the element. The flair itself uses translate(-50%, -50%)
    // in CSS, so this is the visual center.
    return {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    };
  }
  if (anchor && typeof (anchor as { x: number }).x === 'number') {
    return anchor as { x: number; y: number };
  }
  // Default: top-center of the viewport, similar to where toasts usually
  // live. Visible without being right where the user's eyes are working.
  return { x: window.innerWidth / 2, y: 96 };
}

function spawnPuff(host: HTMLElement, count: number): void {
  for (let i = 0; i < count; i++) {
    const piece = document.createElement('span');
    piece.className = 'capture-flair-piece';
    const angle = (360 / count) * i + Math.random() * 30 - 15;
    const distance = 28 + Math.random() * 38;
    const delay = Math.random() * 80;
    const duration = 700 + Math.random() * 400;
    const size = 4 + Math.random() * 4;
    piece.style.setProperty('--angle', `${angle}deg`);
    piece.style.setProperty('--distance', `${distance}px`);
    piece.style.animationDelay = `${delay}ms`;
    piece.style.animationDuration = `${duration}ms`;
    piece.style.background = PUFF_PALETTE[i % PUFF_PALETTE.length];
    piece.style.width = `${size}px`;
    piece.style.height = `${size}px`;
    host.appendChild(piece);
  }
}
