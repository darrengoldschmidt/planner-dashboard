// Focus-mode milestone celebration. The longer the user stays locked in,
// the bigger and louder the moment. Tiers map to the rank thresholds:
// 5m → tier 1 (Warming Up), 15m → 2 (Momentum), 30m → 3 (Locked In),
// 60m → 4 (Deep Work), 90m+ → 5 (Flow State).
//
// The overlay is non-blocking: pointer-events route through to the planner
// so the user can keep working while the show plays out. Click / Escape /
// timer auto-dismiss.

import { focusPointsForMinutes } from '../utils/focusLog';

export type FocusMilestoneOptions = {
  minutes: number;
  /** Optional override; defaults to the cumulative formula. */
  totalPoints?: number;
};

type Tier = 1 | 2 | 3 | 4 | 5;

type TierSpec = {
  rank: string;
  rankSub: string;
  badge: string;
  duration: number;
  burstCount: number;
  rainCount: number;
  shockwaves: number;
  fireworks: number;
  rays: number;
  mandala: boolean;
  aurora: boolean;
  sparkles: number;
  cardScale: number;
  palette: string[];
  primary: string;
  secondary: string;
  glow: string;
  message: string[];
};

const TIERS: Record<Tier, TierSpec> = {
  1: {
    rank: 'Warming Up',
    rankSub: '5 minute mark',
    badge: 'Milestone I',
    duration: 4200,
    burstCount: 50,
    rainCount: 26,
    shockwaves: 1,
    fireworks: 0,
    rays: 0,
    mandala: false,
    aurora: false,
    sparkles: 18,
    cardScale: 1.0,
    palette: ['#fde68a', '#fbbf24', '#f59e0b', '#fcd34d', '#fff7bd'],
    primary: '#f59e0b',
    secondary: '#fbbf24',
    glow: 'rgba(251, 191, 36, 0.55)',
    message: [
      'You are on the board. Keep stacking minutes.',
      'First five clean. Don’t break the chain.',
      'Engine warm. Let’s get into it.',
    ],
  },
  2: {
    rank: 'Momentum',
    rankSub: '15 minute mark',
    badge: 'Milestone II',
    duration: 5200,
    burstCount: 80,
    rainCount: 42,
    shockwaves: 2,
    fireworks: 3,
    rays: 0,
    mandala: false,
    aurora: true,
    sparkles: 32,
    cardScale: 1.12,
    palette: ['#fb923c', '#f97316', '#ef4444', '#fbbf24', '#fff'],
    primary: '#f97316',
    secondary: '#fb923c',
    glow: 'rgba(249, 115, 22, 0.6)',
    message: [
      'Quarter hour deep. This is the part that matters.',
      'You broke past the warm-up. Don’t blink.',
      'The hard part is starting. You’re past it.',
    ],
  },
  3: {
    rank: 'Locked In',
    rankSub: '30 minute mark',
    badge: 'Milestone III',
    duration: 6200,
    burstCount: 110,
    rainCount: 60,
    shockwaves: 3,
    fireworks: 6,
    rays: 8,
    mandala: true,
    aurora: true,
    sparkles: 50,
    cardScale: 1.25,
    palette: ['#f43f5e', '#ec4899', '#a855f7', '#f59e0b', '#fff'],
    primary: '#f43f5e',
    secondary: '#ec4899',
    glow: 'rgba(244, 63, 94, 0.65)',
    message: [
      'Half an hour locked. This is real work.',
      'Phone is dead to you. Beautiful.',
      'Thirty minute block. That’s a whole craft session.',
    ],
  },
  4: {
    rank: 'Deep Work',
    rankSub: '60 minute mark',
    badge: 'Milestone IV',
    duration: 7400,
    burstCount: 150,
    rainCount: 80,
    shockwaves: 4,
    fireworks: 10,
    rays: 12,
    mandala: true,
    aurora: true,
    sparkles: 70,
    cardScale: 1.4,
    palette: ['#a855f7', '#6366f1', '#22d3ee', '#f472b6', '#fff'],
    primary: '#a855f7',
    secondary: '#6366f1',
    glow: 'rgba(168, 85, 247, 0.7)',
    message: [
      'A full hour. Most people don’t do this in a week.',
      'Deep work is the rarest currency. You just minted some.',
      'Sixty minutes of singular attention. Elite.',
    ],
  },
  5: {
    rank: 'Flow State',
    rankSub: '90 minute mark',
    badge: 'Milestone V',
    duration: 8600,
    burstCount: 200,
    rainCount: 120,
    shockwaves: 5,
    fireworks: 16,
    rays: 18,
    mandala: true,
    aurora: true,
    sparkles: 120,
    cardScale: 1.55,
    palette: ['#22d3ee', '#a78bfa', '#fbbf24', '#f472b6', '#34d399', '#fff'],
    primary: '#22d3ee',
    secondary: '#a78bfa',
    glow: 'rgba(34, 211, 238, 0.7)',
    message: [
      'Flow state. Time stopped existing for a minute.',
      'Ninety minutes of one thing. That’s a masterpiece in the making.',
      'You crossed the threshold. This is what mastery feels like.',
    ],
  },
};

const DISMISS_GRACE_MS = 240;

export async function showFocusMilestone(opts: FocusMilestoneOptions): Promise<void> {
  if (!document.body) {
    await new Promise<void>((r) =>
      document.addEventListener('DOMContentLoaded', () => r(), { once: true }),
    );
  }

  // Replace any in-flight celebration so back-to-back milestones don't pile up.
  document.querySelectorAll('.focus-milestone-overlay').forEach((el) => el.remove());

  const minutes = Math.max(1, Math.floor(opts.minutes));
  const tier = tierFor(minutes);
  const spec = TIERS[tier];
  const totalPoints =
    typeof opts.totalPoints === 'number' ? opts.totalPoints : focusPointsForMinutes(minutes);
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // For milestones past 90m, append a "Mark N" tag so the user can feel the
  // streak past the visual ceiling. 90 → no suffix, 120 → II, 150 → III, ...
  const flowChapter = minutes >= 120 ? Math.floor((minutes - 90) / 30) + 1 : 0;

  const overlay = document.createElement('div');
  overlay.className = `focus-milestone-overlay focus-milestone-tier-${tier}`;
  overlay.dataset.tier = String(tier);
  overlay.setAttribute('role', 'status');
  overlay.setAttribute('aria-live', 'polite');
  overlay.setAttribute('aria-label', `${spec.rank} reached at ${minutes} minutes`);
  overlay.style.setProperty('--milestone-primary', spec.primary);
  overlay.style.setProperty('--milestone-secondary', spec.secondary);
  overlay.style.setProperty('--milestone-glow', spec.glow);
  overlay.style.setProperty('--milestone-card-scale', String(spec.cardScale));

  // ---- Backdrop (dim + tint, lifts after the wow moment) -------------------
  const backdrop = document.createElement('div');
  backdrop.className = 'focus-milestone-backdrop';
  overlay.appendChild(backdrop);

  // ---- Aurora: sweeping animated gradient (tier 2+) ------------------------
  if (spec.aurora && !reduceMotion) {
    const aurora = document.createElement('div');
    aurora.className = 'focus-milestone-aurora';
    aurora.setAttribute('aria-hidden', 'true');
    overlay.appendChild(aurora);
  }

  // ---- Mandala: rotating concentric backdrop (tier 3+) ---------------------
  if (spec.mandala && !reduceMotion) {
    const mandala = document.createElement('div');
    mandala.className = 'focus-milestone-mandala';
    mandala.setAttribute('aria-hidden', 'true');
    overlay.appendChild(mandala);
  }

  // ---- Conic light rays sweeping out from card (tier 3+) -------------------
  if (spec.rays > 0 && !reduceMotion) {
    const rays = document.createElement('div');
    rays.className = 'focus-milestone-rays';
    rays.setAttribute('aria-hidden', 'true');
    overlay.appendChild(rays);
  }

  // ---- Shockwave rings -----------------------------------------------------
  if (!reduceMotion) {
    const shockLayer = document.createElement('div');
    shockLayer.className = 'focus-milestone-shockwaves';
    shockLayer.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < spec.shockwaves; i++) {
      const ring = document.createElement('span');
      ring.className = 'focus-milestone-shockwave';
      ring.style.animationDelay = `${i * 320}ms`;
      shockLayer.appendChild(ring);
    }
    overlay.appendChild(shockLayer);
  }

  // ---- Particle layer (confetti, sparkles, fireworks) ----------------------
  const particles = document.createElement('div');
  particles.className = 'focus-milestone-particles';
  particles.setAttribute('aria-hidden', 'true');
  overlay.appendChild(particles);

  if (!reduceMotion) {
    spawnBurst(particles, spec.burstCount, spec.palette);
    spawnRain(particles, spec.rainCount, spec.palette);
    spawnSparkles(particles, spec.sparkles, spec.palette);
  }

  // ---- Card ----------------------------------------------------------------
  const card = document.createElement('div');
  card.className = 'focus-milestone-card';

  const badge = document.createElement('div');
  badge.className = 'focus-milestone-badge';
  badge.textContent = flowChapter > 1 ? `${spec.badge} · Mark ${roman(flowChapter)}` : spec.badge;
  card.appendChild(badge);

  const minutesEl = document.createElement('div');
  minutesEl.className = 'focus-milestone-minutes';
  const minutesNum = document.createElement('span');
  minutesNum.className = 'focus-milestone-minutes-num';
  minutesNum.textContent = '0';
  const minutesUnit = document.createElement('span');
  minutesUnit.className = 'focus-milestone-minutes-unit';
  minutesUnit.textContent = minutes === 1 ? 'minute' : 'minutes';
  minutesEl.append(minutesNum, minutesUnit);
  card.appendChild(minutesEl);

  const rank = document.createElement('div');
  rank.className = 'focus-milestone-rank';
  rank.textContent = spec.rank.toUpperCase();
  card.appendChild(rank);

  const points = document.createElement('div');
  points.className = 'focus-milestone-points';
  const pointsPlus = document.createElement('span');
  pointsPlus.className = 'focus-milestone-points-plus';
  pointsPlus.textContent = '+';
  const pointsNum = document.createElement('span');
  pointsNum.className = 'focus-milestone-points-num';
  pointsNum.textContent = '0';
  const pointsUnit = document.createElement('span');
  pointsUnit.className = 'focus-milestone-points-unit';
  pointsUnit.textContent = 'focus points';
  points.append(pointsPlus, pointsNum, pointsUnit);
  card.appendChild(points);

  const sub = document.createElement('p');
  sub.className = 'focus-milestone-sub';
  sub.textContent = pickMessage(spec.message);
  card.appendChild(sub);

  overlay.appendChild(card);
  document.body.appendChild(overlay);

  // Entrance: next-frame flip so transitions catch.
  requestAnimationFrame(() => overlay.classList.add('is-open'));

  // Count-up animations on the big numbers — eases past the actual value
  // for a bit of overshoot drama, then settles.
  if (!reduceMotion) {
    animateCount(minutesNum, 0, minutes, 1100, 400);
    animateCount(pointsNum, 0, totalPoints, 1300, 700);
  } else {
    minutesNum.textContent = String(minutes);
    pointsNum.textContent = String(totalPoints);
  }

  // Staggered fireworks: extra bursts spawned at random viewport positions
  // after the initial wow has landed.
  const fireworkTimers: number[] = [];
  if (!reduceMotion && spec.fireworks > 0) {
    for (let i = 0; i < spec.fireworks; i++) {
      const delay = 700 + i * 280 + Math.random() * 220;
      const t = window.setTimeout(() => {
        if (closed) return;
        spawnFirework(particles, spec.palette, spec.primary);
      }, delay);
      fireworkTimers.push(t);
    }
  }

  // Lift the heavy backdrop blur after the initial moment so the user can
  // see their work behind the card again — particles keep flying.
  const liftTimer = window.setTimeout(() => {
    overlay.classList.add('is-settled');
  }, 1100);

  const bornAt = performance.now();
  let closed = false;
  let timer: number | null = window.setTimeout(close, spec.duration);

  function close(): void {
    if (closed) return;
    closed = true;
    if (timer != null) {
      window.clearTimeout(timer);
      timer = null;
    }
    window.clearTimeout(liftTimer);
    fireworkTimers.forEach((id) => window.clearTimeout(id));
    overlay.classList.add('is-leaving');
    overlay.classList.remove('is-open');
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('pointerdown', onDocPointerDown, true);
    window.setTimeout(() => overlay.remove(), 360);
  }

  function onKey(ev: KeyboardEvent): void {
    if (ev.key === 'Escape') close();
  }
  document.addEventListener('keydown', onKey);

  function onDocPointerDown(): void {
    if (performance.now() - bornAt < DISMISS_GRACE_MS) return;
    close();
  }
  document.addEventListener('pointerdown', onDocPointerDown, true);
}

function tierFor(minutes: number): Tier {
  if (minutes >= 90) return 5;
  if (minutes >= 60) return 4;
  if (minutes >= 30) return 3;
  if (minutes >= 15) return 2;
  return 1;
}

function pickMessage(pool: string[]): string {
  return pool[Math.floor(Math.random() * pool.length)];
}

function roman(n: number): string {
  if (n <= 0) return '';
  const map: Array<[number, string]> = [
    [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
  ];
  let out = '';
  let rem = n;
  for (const [v, s] of map) {
    while (rem >= v) {
      out += s;
      rem -= v;
    }
  }
  return out;
}

function spawnBurst(layer: HTMLElement, count: number, palette: string[]): void {
  for (let i = 0; i < count; i++) {
    const piece = document.createElement('span');
    piece.className = 'focus-milestone-piece focus-milestone-piece-burst';
    const angle = (360 / count) * i + Math.random() * 22 - 11;
    const distance = 280 + Math.random() * 540;
    const rotStart = Math.random() * 360;
    const rotEnd = rotStart + 540 + Math.random() * 900;
    const delay = Math.random() * 220;
    const duration = 1200 + Math.random() * 900;
    const color = palette[i % palette.length];
    const size = 8 + Math.random() * 12;
    piece.style.setProperty('--angle', `${angle}deg`);
    piece.style.setProperty('--distance', `${distance}px`);
    piece.style.setProperty('--rot-start', `${rotStart}deg`);
    piece.style.setProperty('--rot-end', `${rotEnd}deg`);
    piece.style.animationDelay = `${delay}ms`;
    piece.style.animationDuration = `${duration}ms`;
    piece.style.background = color;
    piece.style.width = `${size}px`;
    piece.style.height = `${size * 1.7}px`;
    piece.style.boxShadow = `0 0 ${size * 1.2}px ${color}`;
    layer.appendChild(piece);
  }
}

function spawnRain(layer: HTMLElement, count: number, palette: string[]): void {
  for (let i = 0; i < count; i++) {
    const piece = document.createElement('span');
    piece.className = 'focus-milestone-piece focus-milestone-piece-rain';
    const xPct = Math.random() * 100;
    const drift = -60 + Math.random() * 120;
    const rotStart = Math.random() * 360;
    const rotEnd = rotStart + 540 + Math.random() * 900;
    const delay = 200 + Math.random() * 1500;
    const duration = 2400 + Math.random() * 2200;
    const color = palette[(i + 2) % palette.length];
    const size = 6 + Math.random() * 10;
    piece.style.left = `${xPct}%`;
    piece.style.setProperty('--drift', `${drift}px`);
    piece.style.setProperty('--rot-start', `${rotStart}deg`);
    piece.style.setProperty('--rot-end', `${rotEnd}deg`);
    piece.style.animationDelay = `${delay}ms`;
    piece.style.animationDuration = `${duration}ms`;
    piece.style.background = color;
    piece.style.width = `${size}px`;
    piece.style.height = `${size * 1.9}px`;
    layer.appendChild(piece);
  }
}

function spawnSparkles(layer: HTMLElement, count: number, palette: string[]): void {
  for (let i = 0; i < count; i++) {
    const sp = document.createElement('span');
    sp.className = 'focus-milestone-sparkle';
    const x = Math.random() * 100;
    const y = Math.random() * 100;
    const size = 2 + Math.random() * 4;
    const delay = Math.random() * 1800;
    const duration = 1100 + Math.random() * 1300;
    const color = palette[i % palette.length];
    sp.style.left = `${x}%`;
    sp.style.top = `${y}%`;
    sp.style.width = `${size}px`;
    sp.style.height = `${size}px`;
    sp.style.background = color;
    sp.style.boxShadow = `0 0 ${size * 4}px ${color}`;
    sp.style.animationDelay = `${delay}ms`;
    sp.style.animationDuration = `${duration}ms`;
    layer.appendChild(sp);
  }
}

function spawnFirework(layer: HTMLElement, palette: string[], primary: string): void {
  const cx = 12 + Math.random() * 76;
  const cy = 14 + Math.random() * 60;
  const wrap = document.createElement('span');
  wrap.className = 'focus-milestone-firework';
  wrap.style.left = `${cx}%`;
  wrap.style.top = `${cy}%`;
  // Flash
  const flash = document.createElement('span');
  flash.className = 'focus-milestone-firework-flash';
  flash.style.background = `radial-gradient(circle, ${primary} 0%, transparent 70%)`;
  wrap.appendChild(flash);
  // Petals
  const petals = 18 + Math.floor(Math.random() * 10);
  for (let i = 0; i < petals; i++) {
    const p = document.createElement('span');
    p.className = 'focus-milestone-firework-petal';
    const angle = (360 / petals) * i + Math.random() * 14 - 7;
    const distance = 80 + Math.random() * 120;
    const color = palette[i % palette.length];
    const size = 4 + Math.random() * 4;
    p.style.setProperty('--angle', `${angle}deg`);
    p.style.setProperty('--distance', `${distance}px`);
    p.style.background = color;
    p.style.width = `${size}px`;
    p.style.height = `${size * 1.6}px`;
    p.style.boxShadow = `0 0 ${size * 2}px ${color}`;
    p.style.animationDelay = `${Math.random() * 60}ms`;
    wrap.appendChild(p);
  }
  layer.appendChild(wrap);
  // Cleanup so the DOM doesn't keep dead nodes around for the rest of the
  // overlay's life.
  window.setTimeout(() => wrap.remove(), 1600);
}

// Tween a number with cubic ease-out. Used on the minutes / points displays.
// `holdMs` lets the value sit at zero briefly so the entrance lands first.
function animateCount(
  el: HTMLElement,
  from: number,
  to: number,
  durationMs: number,
  holdMs: number,
): void {
  if (durationMs <= 0 || from === to) {
    el.textContent = String(to);
    return;
  }
  const start = performance.now() + holdMs;
  const ease = (t: number) => 1 - Math.pow(1 - t, 3);
  const step = (now: number) => {
    if (now < start) {
      requestAnimationFrame(step);
      return;
    }
    const t = Math.min(1, (now - start) / durationMs);
    const v = Math.round(from + (to - from) * ease(t));
    el.textContent = String(v);
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
