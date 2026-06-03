// Lightweight, client-only counter for "bonus" points — rewards earned for
// healthy planning behaviours (breaking a task down into steps, ticking off
// individual steps) rather than finishing the whole Item. Item-finish points
// are still derived from importance × difficulty in utils/points.ts.
//
// We persist in localStorage (not on the server) because these are pure UX
// dopamine: they should survive a reload but we don't need them synced or
// agent-visible. Safe on SSR / private-mode failures — every call is wrapped.

const KEY = 'planner.bonusPoints.v1';

function readRaw(): number {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return 0;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  } catch {
    return 0;
  }
}

function writeRaw(value: number): void {
  try {
    localStorage.setItem(KEY, String(Math.max(0, Math.round(value))));
  } catch {
    // Ignore — private mode / quota — the in-session counter still works.
  }
}

export function getBonusPoints(): number {
  return readRaw();
}

/** Add `delta` (can be negative) and return the new total. */
export function addBonusPoints(delta: number): number {
  const next = Math.max(0, readRaw() + Math.round(delta));
  writeRaw(next);
  return next;
}
