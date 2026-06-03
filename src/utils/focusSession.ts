export type FocusSession = {
  id: string;
  startedAt: string;
  pausedAt?: string;
  pausedMs: number;
  currentItemId?: string;
  hitMilestones: number[];
};

const STORAGE_KEY = 'planner.focusSession';
const listeners = new Set<() => void>();

export const BASE_FOCUS_MILESTONES_MINUTES = [5, 15, 30, 60];

export function getFocusSession(): FocusSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!isFocusSession(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function startFocusSession(currentItemId?: string): FocusSession {
  const now = new Date().toISOString();
  const session: FocusSession = {
    id: crypto.randomUUID?.() ?? `focus-${Date.now()}`,
    startedAt: now,
    pausedMs: 0,
    currentItemId,
    hitMilestones: [],
  };
  writeSession(session);
  return session;
}

export function pauseFocusSession(): FocusSession | null {
  const session = getFocusSession();
  if (!session || session.pausedAt) return session;
  const next = { ...session, pausedAt: new Date().toISOString() };
  writeSession(next);
  return next;
}

export function resumeFocusSession(): FocusSession | null {
  const session = getFocusSession();
  if (!session || !session.pausedAt) return session;
  const pausedFor = Math.max(0, Date.now() - new Date(session.pausedAt).getTime());
  const { pausedAt: _pausedAt, ...rest } = session;
  const next: FocusSession = {
    ...rest,
    pausedMs: session.pausedMs + pausedFor,
  };
  writeSession(next);
  return next;
}

export function setFocusCurrentItem(currentItemId?: string): FocusSession | null {
  const session = getFocusSession();
  if (!session) return null;
  const next = { ...session, currentItemId: currentItemId || undefined };
  writeSession(next);
  return next;
}

export function markFocusMilestone(minutes: number): FocusSession | null {
  const session = getFocusSession();
  if (!session || session.hitMilestones.includes(minutes)) return session;
  const next = {
    ...session,
    hitMilestones: [...session.hitMilestones, minutes].sort((a, b) => a - b),
  };
  writeSession(next);
  return next;
}

export function endFocusSession(): FocusSession | null {
  const session = getFocusSession();
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
  notify();
  return session;
}

export function elapsedFocusMs(session: FocusSession, now = Date.now()): number {
  const started = new Date(session.startedAt).getTime();
  const pausedTail = session.pausedAt ? Math.max(0, now - new Date(session.pausedAt).getTime()) : 0;
  return Math.max(0, now - started - session.pausedMs - pausedTail);
}

export function nextFocusMilestoneMinutes(elapsedMs: number, hitMilestones: number[]): number {
  const elapsedMinutes = Math.floor(elapsedMs / 60000);
  for (const milestone of BASE_FOCUS_MILESTONES_MINUTES) {
    if (!hitMilestones.includes(milestone) && elapsedMinutes < milestone) return milestone;
  }
  const nextRolling = Math.max(90, Math.ceil((elapsedMinutes + 1) / 30) * 30);
  return hitMilestones.includes(nextRolling) ? nextRolling + 30 : nextRolling;
}

export function dueFocusMilestones(session: FocusSession, now = Date.now()): number[] {
  const elapsedMinutes = Math.floor(elapsedFocusMs(session, now) / 60000);
  const rolling: number[] = [];
  for (let minute = 90; minute <= elapsedMinutes; minute += 30) rolling.push(minute);
  return [...BASE_FOCUS_MILESTONES_MINUTES, ...rolling].filter(
    (minute) => minute <= elapsedMinutes && !session.hitMilestones.includes(minute),
  );
}

export function subscribeFocusSession(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

window.addEventListener('storage', (event) => {
  if (event.key === STORAGE_KEY) notify();
});

function writeSession(session: FocusSession): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  } catch {
    // ignore - private mode should not break the active in-memory UI.
  }
  notify();
}

function notify(): void {
  listeners.forEach((listener) => listener());
}

function isFocusSession(value: unknown): value is FocusSession {
  if (!value || typeof value !== 'object') return false;
  const maybe = value as Partial<FocusSession>;
  return (
    typeof maybe.id === 'string' &&
    typeof maybe.startedAt === 'string' &&
    typeof maybe.pausedMs === 'number' &&
    Array.isArray(maybe.hitMilestones) &&
    maybe.hitMilestones.every((milestone) => typeof milestone === 'number')
  );
}
