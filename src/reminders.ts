// Calendar-event reminder scheduler.
//
// Why this exists: Google Calendar's own reminders fire either as email or via
// the Google Calendar mobile app — neither helps a user sitting in front of
// the planner web app. This module gives us *in-tab* reminders that pop up an
// OS-level notification + play a chime whenever an upcoming event is about to
// start.
//
// Scope: works as long as the planner tab is open in any browser window. If
// the browser is fully closed, nothing fires (true closed-browser support
// would need a service worker + Web Push, which is a much bigger lift).
//
// Data model:
//   - Default offsets live in Settings.defaultReminderOffsets (server-synced).
//   - Per-event overrides live in localStorage, keyed by event id. They
//     either replace the default list entirely (if the user picked "custom")
//     or stay absent (in which case defaults apply).
//
// Scheduling strategy:
//   - On a periodic refresh (every 2 min), fetch the next ~24h of events.
//   - For each event × applicable offset, compute fireAt = start - offset.
//   - If fireAt is in the future and within ~24h, schedule a setTimeout.
//   - Track fired pairs in a Set so we don't double-fire if the refresh races.

import { settingsApi } from './api';
import {
  isCalendarSignedIn,
  listEvents,
  type CalendarEvent,
} from './calendar';
import { workspaceApi } from './api';

const OVERRIDE_STORAGE_KEY = 'planner.reminderOverrides';
const PERMISSION_NUDGED_KEY = 'planner.notifPermissionNudged';

// How often we re-pull events and re-compute scheduled timeouts. Lets us pick
// up new events the user (or someone else) added without having to reload.
const REFRESH_INTERVAL_MS = 2 * 60 * 1000;

// Look-ahead window for scheduled reminders. We don't schedule a 1-day-before
// reminder more than 24h out — instead the next refresh tick will pick it up.
// Keeping the window short means setTimeout doesn't have to be precise over
// hours, and the system stays self-healing if the laptop sleeps.
const LOOKAHEAD_MS = 26 * 60 * 60 * 1000;

type ReminderOverride = {
  /** When set, replaces defaults for this event. Empty array = "no reminders for this event". */
  offsets: number[];
};

type OverrideMap = Record<string, ReminderOverride>;

type ScheduledKey = string; // `${eventId}::${offsetMinutes}`

let activeWorkspaceId: string | null = null;
let refreshTimer: number | null = null;
const scheduledTimeouts = new Map<ScheduledKey, number>();
const firedThisLifetime = new Set<ScheduledKey>();
let lastEvents: CalendarEvent[] = [];
// Defaults are fetched on every refresh; cache the latest so the event
// editor can populate the picker synchronously instead of flashing empty.
let cachedDefaults: number[] = [];
let defaultsLoaded = false;

// ---------- Public API ----------

/**
 * Boot the scheduler. Safe to call multiple times — re-initializes for the
 * (possibly new) active workspace and clears any prior schedule.
 */
export async function initReminders(): Promise<void> {
  try {
    const ws = await workspaceApi.getActive();
    activeWorkspaceId = ws?.id ?? null;
  } catch {
    activeWorkspaceId = null;
  }
  if (refreshTimer !== null) {
    window.clearInterval(refreshTimer);
    refreshTimer = null;
  }
  clearAllTimeouts();
  await refreshSchedule();
  refreshTimer = window.setInterval(() => void refreshSchedule(), REFRESH_INTERVAL_MS);
}

/**
 * Re-pull events and reschedule. Call this whenever the user creates / edits /
 * deletes a calendar event so the new schedule reflects the change without
 * waiting for the next 2-minute tick.
 */
export async function refreshReminders(): Promise<void> {
  await refreshSchedule();
}

/**
 * Synchronous read of the most recently fetched default reminder offsets.
 * Returns [] if the scheduler hasn't fetched settings yet — callers that
 * need a guaranteed-fresh value should `await settingsApi.get()` instead.
 */
export function getCachedDefaultOffsets(): number[] {
  return cachedDefaults.slice();
}

export function areDefaultsCached(): boolean {
  return defaultsLoaded;
}

/** Per-event override CRUD, keyed off the Google event id. */
export const reminderOverrides = {
  get(eventId: string): ReminderOverride | null {
    const map = readOverrides();
    return map[eventId] ?? null;
  },
  set(eventId: string, offsets: number[]): void {
    const map = readOverrides();
    map[eventId] = { offsets: dedupeAndSort(offsets) };
    writeOverrides(map);
    void refreshSchedule();
  },
  /** Drop the override so the event falls back to the global defaults. */
  clear(eventId: string): void {
    const map = readOverrides();
    if (eventId in map) {
      delete map[eventId];
      writeOverrides(map);
      void refreshSchedule();
    }
  },
  /** Get the resolved offset list for an event (override or defaults). */
  resolve(eventId: string, defaults: number[]): number[] {
    const override = this.get(eventId);
    return override ? override.offsets : defaults;
  },
};

/**
 * Lazily ask the OS for notification permission. Returns the resulting state.
 * Browsers only allow the prompt to run from a user gesture, so callers
 * should invoke this from a click handler.
 */
export async function ensureNotificationPermission(): Promise<NotificationPermission> {
  if (!('Notification' in window)) return 'denied';
  if (Notification.permission === 'granted' || Notification.permission === 'denied') {
    return Notification.permission;
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

/** Emit a sample reminder so the user can confirm sound + popup work. */
export async function fireTestNotification(): Promise<void> {
  const granted = await ensureNotificationPermission();
  if (granted !== 'granted') {
    window.alert(
      'Browser notifications aren’t allowed yet. Click the lock icon in your address bar and allow notifications for this site, then try again.',
    );
    return;
  }
  showReminder({
    title: 'Test reminder',
    body: 'This is what an event reminder will look like.',
  });
}

// ---------- Override storage ----------

function readOverrides(): OverrideMap {
  try {
    const raw = localStorage.getItem(OVERRIDE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const out: OverrideMap = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (
        v &&
        typeof v === 'object' &&
        Array.isArray((v as ReminderOverride).offsets)
      ) {
        const offsets = (v as ReminderOverride).offsets.filter(
          (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0,
        );
        out[k] = { offsets: dedupeAndSort(offsets) };
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeOverrides(map: OverrideMap): void {
  try {
    localStorage.setItem(OVERRIDE_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // localStorage can throw in private modes; the override just won't persist.
  }
}

function dedupeAndSort(values: number[]): number[] {
  return [...new Set(values.filter((n) => Number.isFinite(n) && n >= 0))].sort(
    (a, b) => b - a,
  );
}

// ---------- Permission nudge tracking ----------

export function hasNudgedForPermission(): boolean {
  try {
    return localStorage.getItem(PERMISSION_NUDGED_KEY) === '1';
  } catch {
    return false;
  }
}

export function markPermissionNudged(): void {
  try {
    localStorage.setItem(PERMISSION_NUDGED_KEY, '1');
  } catch {
    // ignore
  }
}

// ---------- Scheduling core ----------

async function refreshSchedule(): Promise<void> {
  if (!activeWorkspaceId) return;
  if (!isCalendarSignedIn(activeWorkspaceId)) {
    clearAllTimeouts();
    return;
  }

  let defaults: number[] = [];
  try {
    const settings = await settingsApi.get();
    defaults = Array.isArray(settings.defaultReminderOffsets)
      ? settings.defaultReminderOffsets
      : [];
    cachedDefaults = defaults.slice();
    defaultsLoaded = true;
  } catch {
    // If settings fetch fails (offline, server hiccup) we keep the previous
    // schedule rather than wiping it.
    return;
  }

  let events: CalendarEvent[];
  try {
    const now = new Date();
    const end = new Date(now.getTime() + LOOKAHEAD_MS);
    events = await listEvents(activeWorkspaceId, now, end);
  } catch {
    return;
  }
  lastEvents = events;

  const overrides = readOverrides();
  const now = Date.now();
  const horizon = now + LOOKAHEAD_MS;

  // Compute desired schedule first, then diff against what's already armed.
  // This avoids cancelling+re-arming every tick — important so we don't lose
  // a timeout that was about to fire.
  const desired = new Map<ScheduledKey, { fireAt: number; event: CalendarEvent; offset: number }>();
  for (const ev of events) {
    if (ev.allDay) continue; // All-day events don't have a clock-time start to count down to.
    const startMs = new Date(ev.start).getTime();
    if (!Number.isFinite(startMs)) continue;

    const offsets = overrides[ev.id]?.offsets ?? defaults;
    for (const minutes of offsets) {
      const fireAt = startMs - minutes * 60_000;
      if (fireAt <= now || fireAt > horizon) continue;
      const key = scheduledKey(ev.id, minutes);
      if (firedThisLifetime.has(key)) continue;
      desired.set(key, { fireAt, event: ev, offset: minutes });
    }
  }

  // Cancel anything we no longer want.
  for (const [key, handle] of scheduledTimeouts.entries()) {
    if (!desired.has(key)) {
      window.clearTimeout(handle);
      scheduledTimeouts.delete(key);
    }
  }

  // Arm anything new.
  for (const [key, plan] of desired.entries()) {
    if (scheduledTimeouts.has(key)) continue;
    const delay = Math.max(0, plan.fireAt - Date.now());
    const handle = window.setTimeout(() => {
      scheduledTimeouts.delete(key);
      firedThisLifetime.add(key);
      fireForEvent(plan.event, plan.offset);
    }, delay);
    scheduledTimeouts.set(key, handle);
  }
}

function fireForEvent(event: CalendarEvent, offsetMinutes: number) {
  const startMs = new Date(event.start).getTime();
  const minutesUntil = Math.max(0, Math.round((startMs - Date.now()) / 60_000));
  const lead =
    minutesUntil < 1
      ? 'starting now'
      : minutesUntil < 60
        ? `in ${minutesUntil} min`
        : minutesUntil < 60 * 24
          ? `in ${Math.round(minutesUntil / 60)} h`
          : `in ${Math.round(minutesUntil / (60 * 24))} d`;
  const time = formatClock(new Date(startMs));
  const body = [
    event.location ? event.location : null,
    `Starts ${lead} (${time})`,
  ]
    .filter(Boolean)
    .join(' · ');

  showReminder({
    title: event.summary || '(No title)',
    body,
    eventId: event.id,
    offsetMinutes,
  });
}

function showReminder(opts: {
  title: string;
  body: string;
  eventId?: string;
  offsetMinutes?: number;
}): void {
  // Always play the chime — Notification API may silently fail (permission
  // revoked, headless browser) but the audio still gets the user's attention.
  void playChime();

  if (!('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  try {
    // Tag dedupes if multiple reminders for the same (event, offset) somehow
    // queue up — the OS replaces the older notification instead of stacking.
    const tag = opts.eventId
      ? `planner-reminder:${opts.eventId}:${opts.offsetMinutes ?? ''}`
      : `planner-reminder:test:${Date.now()}`;
    const n = new Notification(opts.title, {
      body: opts.body,
      tag,
      // requireInteraction keeps the toast on screen until the user dismisses
      // it — critical for "I might be looking at another window when it pops".
      requireInteraction: true,
      silent: true, // we play our own chime above; double-sound is annoying.
    });
    n.onclick = () => {
      // Bring the planner window to the front and route to the calendar.
      try {
        window.focus();
      } catch {
        // ignore
      }
      if (window.location.hash !== '#calendar') {
        window.location.hash = 'calendar';
      }
      n.close();
    };
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn('[reminders] failed to show notification', err);
  }
}

// ---------- Audio chime ----------
//
// Synthesize a short two-tone chime via Web Audio. Avoids bundling an mp3 and
// works around browser autoplay rules — by the time a reminder fires, the
// page has been open long enough that the user gesture requirement on
// AudioContext is satisfied (AudioContext is created lazily on the first
// successful play and reused).

let audioCtx: AudioContext | null = null;

async function playChime(): Promise<void> {
  try {
    if (!audioCtx) {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      audioCtx = new Ctor();
    }
    if (audioCtx.state === 'suspended') {
      // Suspended contexts only resume on user gesture in some browsers. We
      // try, but if it fails the notification still pops — chime is bonus.
      try {
        await audioCtx.resume();
      } catch {
        // ignore
      }
    }

    const ctx = audioCtx;
    const now = ctx.currentTime;
    // Two-tone chime: rising fifth, ~0.5s total. Soft envelope so it doesn't
    // sound harsh through headphones.
    playTone(ctx, 880, now, 0.18);
    playTone(ctx, 1318.5, now + 0.18, 0.32);
  } catch {
    // ignore
  }
}

function playTone(ctx: AudioContext, freq: number, startAt: number, duration: number) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.value = freq;
  // Quick attack, gentle release. Peak level kept low so a focused user
  // doesn't get blasted.
  gain.gain.setValueAtTime(0, startAt);
  gain.gain.linearRampToValueAtTime(0.18, startAt + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);
  osc.connect(gain).connect(ctx.destination);
  osc.start(startAt);
  osc.stop(startAt + duration + 0.05);
}

// ---------- Misc helpers ----------

function clearAllTimeouts() {
  for (const handle of scheduledTimeouts.values()) {
    window.clearTimeout(handle);
  }
  scheduledTimeouts.clear();
}

function scheduledKey(eventId: string, offsetMinutes: number): ScheduledKey {
  return `${eventId}::${offsetMinutes}`;
}

function formatClock(d: Date): string {
  return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

/** Exposed for debugging from the console. */
export function _debugReminderState() {
  return {
    activeWorkspaceId,
    scheduledKeys: [...scheduledTimeouts.keys()],
    firedKeys: [...firedThisLifetime],
    lastEventCount: lastEvents.length,
    overrides: readOverrides(),
  };
}
