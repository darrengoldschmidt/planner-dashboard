import type { WinCategory, WinEvent } from './winsEvents';
import { startOfMonth, startOfWeek } from './time';

// Granularity = "what does one dot on the chart represent?"
// The chart toggle drives both the bucket size AND the visible window so the
// x-axis stays readable: more granular buckets cover less history.
export type Granularity = 'daily' | 'weekly' | 'monthly' | 'yearly' | 'overall';

// period = points inside the bucket
// cumulative = running total up to and including the bucket. Cumulative is
// the crowd-pleaser: the line only ever goes up.
export type ChartMode = 'period' | 'cumulative';

// Category the chart is currently filtering to. 'total' sums all streams,
// the others narrow to a single stream.
export type ChartCategory = 'total' | WinCategory;

export type Bucket = {
  // Stable key we can use to dedupe / hash for tooltip flavor text.
  key: string;
  // Short label shown on the x-axis (e.g. "Mon", "W42", "Jan", "2024").
  label: string;
  // Longer label shown in the tooltip (e.g. "Mon Apr 15", "Week of Apr 14").
  longLabel: string;
  start: Date;
  // Exclusive end — first instant of the next bucket.
  end: Date;

  // Per-period sums. `points` / `count` = total across all categories, so
  // older call sites that just asked for "points" keep working.
  points: number;
  count: number;
  capturePoints: number;
  captureCount: number;
  breakdownPoints: number;
  breakdownCount: number;
  finishPoints: number;
  finishCount: number;

  // Running totals across every prior bucket in the SAME array, inclusive
  // of this one. Independent of history outside the window — this matters
  // for Cumulative mode, where we want the line to start at 0 on the left
  // edge of the visible window.
  cumulative: number;
  cumulativeCapture: number;
  cumulativeBreakdown: number;
  cumulativeFinish: number;
};

export type Trend = {
  delta: number;
  pct: number | null;
  direction: 'up' | 'down' | 'flat';
};

const DAY_MS = 24 * 60 * 60 * 1000;

// Pick the right point value off a bucket given the current chart category
// and mode. Small helper so chart / trend / best-index code stays DRY.
export function pointsFor(
  bucket: Bucket,
  category: ChartCategory,
  mode: ChartMode,
): number {
  if (mode === 'cumulative') {
    if (category === 'capture') return bucket.cumulativeCapture;
    if (category === 'breakdown') return bucket.cumulativeBreakdown;
    if (category === 'finish') return bucket.cumulativeFinish;
    return bucket.cumulative;
  }
  if (category === 'capture') return bucket.capturePoints;
  if (category === 'breakdown') return bucket.breakdownPoints;
  if (category === 'finish') return bucket.finishPoints;
  return bucket.points;
}

// Extract events inside a half-open [start, end) range.
function eventsBetween(events: WinEvent[], start: Date, end: Date): WinEvent[] {
  const s = start.getTime();
  const e = end.getTime();
  return events.filter((ev) => {
    const t = new Date(ev.timestamp).getTime();
    return t >= s && t < e;
  });
}

function tallyEvents(events: WinEvent[]): {
  points: number;
  count: number;
  capturePoints: number;
  captureCount: number;
  breakdownPoints: number;
  breakdownCount: number;
  finishPoints: number;
  finishCount: number;
} {
  let capturePoints = 0;
  let captureCount = 0;
  let breakdownPoints = 0;
  let breakdownCount = 0;
  let finishPoints = 0;
  let finishCount = 0;
  for (const ev of events) {
    if (ev.category === 'capture') {
      capturePoints += ev.points;
      captureCount++;
    } else if (ev.category === 'breakdown') {
      breakdownPoints += ev.points;
      breakdownCount++;
    } else {
      finishPoints += ev.points;
      finishCount++;
    }
  }
  return {
    points: capturePoints + breakdownPoints + finishPoints,
    count: captureCount + breakdownCount + finishCount,
    capturePoints,
    captureCount,
    breakdownPoints,
    breakdownCount,
    finishPoints,
    finishCount,
  };
}

function makeBucket(
  key: string,
  label: string,
  longLabel: string,
  start: Date,
  end: Date,
  events: WinEvent[],
): Bucket {
  const t = tallyEvents(eventsBetween(events, start, end));
  return {
    key,
    label,
    longLabel,
    start,
    end,
    points: t.points,
    count: t.count,
    capturePoints: t.capturePoints,
    captureCount: t.captureCount,
    breakdownPoints: t.breakdownPoints,
    breakdownCount: t.breakdownCount,
    finishPoints: t.finishPoints,
    finishCount: t.finishCount,
    cumulative: 0,
    cumulativeCapture: 0,
    cumulativeBreakdown: 0,
    cumulativeFinish: 0,
  };
}

// --- individual bucketers ---------------------------------------------------

function dailyBuckets(events: WinEvent[], days: number, anchor: Date): Bucket[] {
  const start = new Date(anchor);
  start.setHours(0, 0, 0, 0);
  const out: Bucket[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const s = new Date(start.getTime() - i * DAY_MS);
    const e = new Date(s.getTime() + DAY_MS);
    out.push(
      makeBucket(
        `d:${s.toISOString().slice(0, 10)}`,
        s.toLocaleDateString(undefined, { weekday: 'short' }),
        s.toLocaleDateString(undefined, {
          month: 'short',
          day: 'numeric',
          weekday: 'short',
        }),
        s,
        e,
        events,
      ),
    );
  }
  return out;
}

function weeklyBuckets(events: WinEvent[], weeks: number, anchor: Date): Bucket[] {
  const thisWeek = startOfWeek(anchor);
  const out: Bucket[] = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const s = new Date(thisWeek);
    s.setDate(s.getDate() - i * 7);
    const e = new Date(s);
    e.setDate(e.getDate() + 7);
    out.push(
      makeBucket(
        `w:${s.toISOString().slice(0, 10)}`,
        // "W42" is terse and monospace-friendly for a packed axis.
        `W${isoWeekNumber(s)}`,
        `Week of ${s.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`,
        s,
        e,
        events,
      ),
    );
  }
  return out;
}

function monthlyBuckets(events: WinEvent[], months: number, anchor: Date): Bucket[] {
  const thisMonth = startOfMonth(anchor);
  const out: Bucket[] = [];
  for (let i = months - 1; i >= 0; i--) {
    const s = new Date(thisMonth.getFullYear(), thisMonth.getMonth() - i, 1);
    const e = new Date(s.getFullYear(), s.getMonth() + 1, 1);
    out.push(
      makeBucket(
        `m:${s.getFullYear()}-${String(s.getMonth() + 1).padStart(2, '0')}`,
        s.toLocaleDateString(undefined, { month: 'short' }),
        s.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }),
        s,
        e,
        events,
      ),
    );
  }
  return out;
}

function yearlyBuckets(events: WinEvent[], startYear: number, endYear: number): Bucket[] {
  const out: Bucket[] = [];
  for (let y = startYear; y <= endYear; y++) {
    const s = new Date(y, 0, 1);
    const e = new Date(y + 1, 0, 1);
    out.push(makeBucket(`y:${y}`, String(y), String(y), s, e, events));
  }
  return out;
}

function applyCumulative(buckets: Bucket[]): Bucket[] {
  let total = 0;
  let capture = 0;
  let breakdown = 0;
  let finish = 0;
  for (const b of buckets) {
    total += b.points;
    capture += b.capturePoints;
    breakdown += b.breakdownPoints;
    finish += b.finishPoints;
    b.cumulative = total;
    b.cumulativeCapture = capture;
    b.cumulativeBreakdown = breakdown;
    b.cumulativeFinish = finish;
  }
  return buckets;
}

// Earliest event timestamp in the set, or null if nothing yet.
function earliestEvent(events: WinEvent[]): Date | null {
  let earliest: number | null = null;
  for (const ev of events) {
    const t = new Date(ev.timestamp).getTime();
    if (Number.isNaN(t)) continue;
    if (earliest === null || t < earliest) earliest = t;
  }
  return earliest === null ? null : new Date(earliest);
}

// --- public API -------------------------------------------------------------

export function bucketize(events: WinEvent[], granularity: Granularity): Bucket[] {
  const now = new Date();
  switch (granularity) {
    case 'daily':
      return applyCumulative(dailyBuckets(events, 30, now));
    case 'weekly':
      return applyCumulative(weeklyBuckets(events, 12, now));
    case 'monthly':
      return applyCumulative(monthlyBuckets(events, 12, now));
    case 'yearly': {
      const earliest = earliestEvent(events);
      const thisYear = now.getFullYear();
      const startYear = earliest
        ? Math.min(earliest.getFullYear(), thisYear - 4)
        : thisYear - 4;
      return applyCumulative(yearlyBuckets(events, startYear, thisYear));
    }
    case 'overall': {
      const earliest = earliestEvent(events);
      if (!earliest) return applyCumulative(dailyBuckets(events, 30, now));
      const spanDays = (now.getTime() - earliest.getTime()) / DAY_MS;
      if (spanDays <= 45)
        return applyCumulative(
          dailyBuckets(events, Math.max(14, Math.ceil(spanDays) + 1), now),
        );
      const spanWeeks = spanDays / 7;
      if (spanWeeks <= 26)
        return applyCumulative(
          weeklyBuckets(events, Math.max(8, Math.ceil(spanWeeks) + 1), now),
        );
      const spanMonths = spanDays / 30;
      if (spanMonths <= 24)
        return applyCumulative(
          monthlyBuckets(events, Math.max(6, Math.ceil(spanMonths) + 1), now),
        );
      return applyCumulative(
        yearlyBuckets(events, earliest.getFullYear(), now.getFullYear()),
      );
    }
  }
}

// Streak is a pure "did you move the needle today?" signal, so it counts
// days with ANY event (finish or breakdown). A day spent planning still
// counts — that's the whole point of rewarding the breakdown.
export function computeStreak(events: WinEvent[]): number {
  if (events.length === 0) return 0;
  const dayKeys = new Set<string>();
  for (const ev of events) {
    const d = new Date(ev.timestamp);
    if (Number.isNaN(d.getTime())) continue;
    d.setHours(0, 0, 0, 0);
    dayKeys.add(d.toISOString().slice(0, 10));
  }
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todayKey = today.toISOString().slice(0, 10);
  const yKey = new Date(today.getTime() - DAY_MS).toISOString().slice(0, 10);

  let cursor: Date;
  if (dayKeys.has(todayKey)) {
    cursor = new Date(today);
  } else if (dayKeys.has(yKey)) {
    cursor = new Date(today.getTime() - DAY_MS);
  } else {
    return 0;
  }
  let streak = 0;
  while (dayKeys.has(cursor.toISOString().slice(0, 10))) {
    streak++;
    cursor = new Date(cursor.getTime() - DAY_MS);
  }
  return streak;
}

// Longest run of consecutive days with at least one event in the supplied
// set. Same "any event counts" rule as computeStreak — planning days count
// the same as finishing days. Returns 0 for an empty set.
export function longestStreak(events: WinEvent[]): number {
  if (events.length === 0) return 0;
  const dayKeys = new Set<string>();
  for (const ev of events) {
    const d = new Date(ev.timestamp);
    if (Number.isNaN(d.getTime())) continue;
    d.setHours(0, 0, 0, 0);
    dayKeys.add(d.toISOString().slice(0, 10));
  }
  if (dayKeys.size === 0) return 0;
  const sorted = [...dayKeys].sort();
  let longest = 1;
  let current = 1;
  for (let i = 1; i < sorted.length; i++) {
    const prev = new Date(`${sorted[i - 1]}T00:00:00`).getTime();
    const cur = new Date(`${sorted[i]}T00:00:00`).getTime();
    const diff = Math.round((cur - prev) / DAY_MS);
    if (diff === 1) {
      current++;
      if (current > longest) longest = current;
    } else {
      current = 1;
    }
  }
  return longest;
}

// Compare the total points (in the active category) in the visible window
// to the equivalent window immediately before it. Returns null pct when
// the prior window was empty so the caller can show an absolute-only trend.
export function computeTrend(
  buckets: Bucket[],
  granularity: Granularity,
  events: WinEvent[],
  category: ChartCategory = 'total',
): Trend {
  if (buckets.length === 0) return { delta: 0, pct: null, direction: 'flat' };
  const windowStart = buckets[0].start;
  const windowEnd = buckets[buckets.length - 1].end;
  const windowMs = windowEnd.getTime() - windowStart.getTime();
  const prevStart = new Date(windowStart.getTime() - windowMs);
  const prevEnd = windowStart;

  const currentBucketPts = (b: Bucket) =>
    category === 'capture'
      ? b.capturePoints
      : category === 'breakdown'
        ? b.breakdownPoints
        : category === 'finish'
          ? b.finishPoints
          : b.points;
  const current = buckets.reduce((n, b) => n + currentBucketPts(b), 0);

  const prevEvents = eventsBetween(events, prevStart, prevEnd);
  const prev =
    category === 'total'
      ? prevEvents.reduce((n, ev) => n + ev.points, 0)
      : prevEvents.reduce((n, ev) => (ev.category === category ? n + ev.points : n), 0);

  const delta = current - prev;
  const direction: Trend['direction'] = delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat';
  const pct = prev > 0 ? Math.round((delta / prev) * 100) : null;
  void granularity;
  return { delta, pct, direction };
}

// Index of the bucket with the highest per-period points for the active
// category. We want the "personal best" sparkle to celebrate the peak
// *performance* moment, not simply the most-recent bucket. In cumulative
// mode the caller suppresses the sparkle (cumulative always peaks at the
// last dot, which is redundant with the pulsing "you are here" marker).
export function personalBestIndex(
  buckets: Bucket[],
  category: ChartCategory = 'total',
): number | null {
  if (buckets.length === 0) return null;
  let bestIdx = -1;
  let bestVal = 0;
  for (let i = 0; i < buckets.length; i++) {
    const v =
      category === 'capture'
        ? buckets[i].capturePoints
        : category === 'breakdown'
          ? buckets[i].breakdownPoints
          : category === 'finish'
            ? buckets[i].finishPoints
            : buckets[i].points;
    if (v > bestVal) {
      bestVal = v;
      bestIdx = i;
    }
  }
  return bestIdx === -1 ? null : bestIdx;
}

// ISO 8601 week number. Used for compact "W42" axis labels; we don't need
// full year-week formatting because the axis is always the trailing N weeks
// of the current era, so collisions across years are visually obvious from
// position alone.
function isoWeekNumber(date: Date): number {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d.getTime() - yearStart.getTime()) / DAY_MS + 1) / 7);
}
