const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function relativeTime(iso?: string | null): string {
  if (!iso) return '—';
  const target = new Date(iso).getTime();
  if (Number.isNaN(target)) return '—';
  const diff = target - Date.now();
  const abs = Math.abs(diff);
  const future = diff > 0;
  if (abs < MINUTE) return future ? 'in a moment' : 'just now';
  if (abs < HOUR) {
    const m = Math.round(abs / MINUTE);
    return future ? `in ${m}m` : `${m}m ago`;
  }
  if (abs < DAY) {
    const h = Math.round(abs / HOUR);
    return future ? `in ${h}h` : `${h}h ago`;
  }
  const d = Math.round(abs / DAY);
  if (abs < 30 * DAY) return future ? `in ${d}d` : `${d}d ago`;
  const months = Math.round(abs / (30 * DAY));
  if (abs < 365 * DAY) return future ? `in ${months}mo` : `${months}mo ago`;
  const years = Math.round(abs / (365 * DAY));
  return future ? `in ${years}y` : `${years}y ago`;
}

export function isoDateOnly(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

export function dateInputToIso(value: string): string | undefined {
  if (!value) return undefined;
  const d = new Date(`${value}T00:00:00`);
  if (Number.isNaN(d.getTime())) return undefined;
  return d.toISOString();
}

export function daysSince(iso?: string | null): number {
  if (!iso) return 0;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return 0;
  const startOfTarget = new Date(t);
  startOfTarget.setHours(0, 0, 0, 0);
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const diff = Math.max(0, startOfToday.getTime() - startOfTarget.getTime());
  return Math.floor(diff / DAY);
}

export function daysSinceLabel(iso?: string | null): string {
  const n = daysSince(iso);
  if (n <= 0) return 'Added today';
  if (n === 1) return '1 day here';
  return `${n} days here`;
}

export function daysAgoIso(days: number): string {
  return new Date(Date.now() - days * DAY).toISOString();
}

export function daysFromNowIso(days: number): string {
  return new Date(Date.now() + days * DAY).toISOString();
}

export function startOfWeek(date = new Date()): Date {
  const d = new Date(date);
  const day = d.getDay();
  const diff = (day + 6) % 7;
  d.setDate(d.getDate() - diff);
  d.setHours(0, 0, 0, 0);
  return d;
}

export function startOfMonth(date = new Date()): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), 1);
  d.setHours(0, 0, 0, 0);
  return d;
}

export function startOfYear(date = new Date()): Date {
  const d = new Date(date.getFullYear(), 0, 1);
  d.setHours(0, 0, 0, 0);
  return d;
}
