import { uiPrefs, type FocusEntryAnimation } from '../utils/prefs';

const PARTICLE_COLORS = ['#ffffff', '#f0abfc', '#d946ef', '#a855f7', '#22d3ee'];

/**
 * Plays the entry animation for a brand-new focus session. Resolves when the
 * animation has finished (or immediately if disabled / reduced-motion).
 *
 * Two modes are wired up:
 *   - 'supernova'  ~1000ms: singularity → expanding star with rays + particles
 *                  + soft "FOCUS" title fade.
 *   - 'cinematic'  ~1200ms: white flash + screen shake → supernova burst →
 *                  "FOCUS" crash-in with chromatic aberration → shockwave rings.
 */
export function playFocusEntryAnimation(): Promise<void> {
  const mode = uiPrefs.getFocusEntryAnimation();
  if (mode === 'off') return Promise.resolve();

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduceMotion) return Promise.resolve();

  // Don't double up if a previous burst is still on screen.
  document.querySelectorAll('.focus-entry').forEach((n) => n.remove());
  document.body.classList.remove('focus-entry-shake');

  const overlay = document.createElement('div');
  overlay.className = `focus-entry focus-entry-${mode}`;
  overlay.setAttribute('aria-hidden', 'true');
  overlay.innerHTML = `
    <div class="focus-entry-flash"></div>
    <div class="focus-entry-rays"></div>
    <div class="focus-entry-core"></div>
    <div class="focus-entry-shockwave"></div>
    <div class="focus-entry-shockwave focus-entry-shockwave-2"></div>
    <div class="focus-entry-particles"></div>
    <div class="focus-entry-text"><span>FOCUS</span></div>
  `;

  // Generate particle debris radiating out from center. Each gets a random
  // angle, distance, size, color and small delay so the burst feels organic.
  const particles = overlay.querySelector<HTMLElement>('.focus-entry-particles')!;
  const particleCount = mode === 'cinematic' ? 36 : 24;
  for (let i = 0; i < particleCount; i++) {
    const piece = document.createElement('span');
    piece.className = 'focus-entry-particle';
    const angle = (Math.PI * 2 * i) / particleCount + (Math.random() - 0.5) * 0.4;
    const distance = 200 + Math.random() * 320;
    const dx = Math.cos(angle) * distance;
    const dy = Math.sin(angle) * distance;
    const size = 4 + Math.random() * 6;
    piece.style.setProperty('--dx', `${dx.toFixed(0)}px`);
    piece.style.setProperty('--dy', `${dy.toFixed(0)}px`);
    piece.style.setProperty('--size', `${size.toFixed(1)}px`);
    piece.style.setProperty('--delay', `${Math.floor(Math.random() * 120)}ms`);
    piece.style.background = PARTICLE_COLORS[i % PARTICLE_COLORS.length];
    piece.style.color = PARTICLE_COLORS[i % PARTICLE_COLORS.length];
    particles.appendChild(piece);
  }

  document.body.appendChild(overlay);

  if (mode === 'cinematic') {
    document.body.classList.add('focus-entry-shake');
  }

  const duration = mode === 'cinematic' ? 1200 : 1000;
  return new Promise((resolve) => {
    window.setTimeout(() => {
      overlay.remove();
      document.body.classList.remove('focus-entry-shake');
      resolve();
    }, duration);
  });
}

export type { FocusEntryAnimation };
