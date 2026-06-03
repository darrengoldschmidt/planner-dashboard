// Persisted log of completed focus sessions. The live FocusSession lives in
// localStorage too (focusSession.ts) and is cleared on end — this log is the
// permanent record that powers the Wins tab's focus rollup.

export type FocusLogEntry = {
  id: string;
  startedAt: string;
  endedAt: string;
  durationMs: number;
  points: number;
  currentItemId?: string;
};

const STORAGE_KEY = 'planner.focusLog';
const listeners = new Set<() => void>();

// Tiered scoring matched to the focus rank thresholds (5/15/30/60/90 min).
// Minutes 1-5 = 1pt each, 6-15 = 2pt, 16-30 = 3pt, 31-60 = 4pt, 61-90 = 5pt,
// 91+ = 6pt. So 5 min = 5 pts, 15 min = 25 pts, 30 min = 70 pts, 60 min =
// 190 pts, 90 min = 340 pts.
const FOCUS_TIERS: ReadonlyArray<readonly [number, number]> = [
  [5, 1],
  [15, 2],
  [30, 3],
  [60, 4],
  [90, 5],
];
const FOCUS_OVERFLOW_RATE = 6;

export function focusPointsForMinutes(totalMinutes: number): number {
  const m = Math.max(0, Math.floor(totalMinutes));
  let points = 0;
  let prev = 0;
  for (const [threshold, rate] of FOCUS_TIERS) {
    if (m <= prev) return points;
    const upTo = Math.min(m, threshold);
    points += (upTo - prev) * rate;
    prev = upTo;
  }
  if (m > prev) points += (m - prev) * FOCUS_OVERFLOW_RATE;
  return points;
}

export function getFocusLog(): FocusLogEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isFocusLogEntry);
  } catch {
    return [];
  }
}

export function appendFocusLog(entry: Omit<FocusLogEntry, 'id'> & { id?: string }): FocusLogEntry {
  const log = getFocusLog();
  const next: FocusLogEntry = {
    id: entry.id ?? (crypto.randomUUID?.() ?? `flog-${Date.now()}`),
    startedAt: entry.startedAt,
    endedAt: entry.endedAt,
    durationMs: entry.durationMs,
    points: entry.points,
    currentItemId: entry.currentItemId,
  };
  log.push(next);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(log));
  } catch {
    // ignore — private mode shouldn't break in-memory UI
  }
  notify();
  return next;
}

export function deleteFocusLogEntry(id: string): void {
  const log = getFocusLog().filter((e) => e.id !== id);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(log));
  } catch {
    // ignore
  }
  notify();
}

export function subscribeFocusLog(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

window.addEventListener('storage', (event) => {
  if (event.key === STORAGE_KEY) notify();
});

function notify(): void {
  listeners.forEach((listener) => listener());
}

function isFocusLogEntry(value: unknown): value is FocusLogEntry {
  if (!value || typeof value !== 'object') return false;
  const m = value as Partial<FocusLogEntry>;
  return (
    typeof m.id === 'string' &&
    typeof m.startedAt === 'string' &&
    typeof m.endedAt === 'string' &&
    typeof m.durationMs === 'number' &&
    typeof m.points === 'number'
  );
}
