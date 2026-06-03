import type { FocusLogEntry } from '../utils/focusLog';
import { startOfMonth, startOfWeek } from '../utils/time';

// Lightweight area-line chart for the Wins focus card. Drawn inline with the
// same visual language as winsChart.ts (gradient area + glow line + hover
// guide) but single-stream (focus points only) — no category toggles, no
// cumulative mode. Granularity controls the bucket size and visible window.

export type FocusChartGranularity = 'daily' | 'weekly' | 'monthly';

const SVG_NS = 'http://www.w3.org/2000/svg';
const VB_W = 800;
const VB_H = 200;
const PAD_L = 36;
const PAD_R = 18;
const PAD_T = 14;
const PAD_B = 30;
const PLOT_W = VB_W - PAD_L - PAD_R;
const PLOT_H = VB_H - PAD_T - PAD_B;
const DAY_MS = 24 * 60 * 60 * 1000;

type FocusBucket = {
  key: string;
  label: string;
  longLabel: string;
  start: Date;
  end: Date;
  points: number;
  ms: number;
  sessions: number;
};

export type FocusChartProps = {
  entries: FocusLogEntry[];
  granularity: FocusChartGranularity;
  reduceMotion?: boolean;
};

export function renderFocusChart(props: FocusChartProps): HTMLElement {
  const container = document.createElement('div');
  container.className = 'focus-chart';

  const buckets = bucketizeFocus(props.entries, props.granularity);

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${VB_W} ${VB_H}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', buildAriaLabel(buckets));
  svg.classList.add('focus-chart-svg');

  const defs = document.createElementNS(SVG_NS, 'defs');
  defs.innerHTML = `
    <linearGradient id="focusAreaGradient" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="currentColor" stop-opacity="0.42" />
      <stop offset="60%" stop-color="currentColor" stop-opacity="0.08" />
      <stop offset="100%" stop-color="currentColor" stop-opacity="0" />
    </linearGradient>
    <filter id="focusLineGlow" x="-10%" y="-50%" width="120%" height="200%">
      <feGaussianBlur stdDeviation="3" />
    </filter>
  `;
  svg.appendChild(defs);

  const values = buckets.map((b) => b.points);
  const maxRaw = Math.max(...values, 0);
  const maxScaled = maxRaw === 0 ? 1 : maxRaw * 1.15;

  // Gridlines.
  const gridGroup = document.createElementNS(SVG_NS, 'g');
  gridGroup.setAttribute('class', 'focus-chart-grid');
  for (let i = 0; i <= 4; i++) {
    const y = PAD_T + (PLOT_H * i) / 4;
    const line = document.createElementNS(SVG_NS, 'line');
    line.setAttribute('x1', String(PAD_L));
    line.setAttribute('x2', String(VB_W - PAD_R));
    line.setAttribute('y1', String(y));
    line.setAttribute('y2', String(y));
    line.setAttribute('class', 'focus-chart-gridline');
    gridGroup.appendChild(line);
    const val = Math.round(maxScaled - (maxScaled * i) / 4);
    const label = document.createElementNS(SVG_NS, 'text');
    label.setAttribute('x', String(PAD_L - 8));
    label.setAttribute('y', String(y + 3.5));
    label.setAttribute('text-anchor', 'end');
    label.setAttribute('class', 'focus-chart-axis-label');
    label.textContent = String(val);
    gridGroup.appendChild(label);
  }
  svg.appendChild(gridGroup);

  if (buckets.length === 0 || maxRaw === 0) {
    const msg = document.createElementNS(SVG_NS, 'text');
    msg.setAttribute('x', String(VB_W / 2));
    msg.setAttribute('y', String(PAD_T + PLOT_H / 2 + 4));
    msg.setAttribute('text-anchor', 'middle');
    msg.setAttribute('class', 'focus-chart-empty-label');
    msg.textContent = 'No focus sessions yet — start one and watch the line climb.';
    svg.appendChild(msg);
    container.appendChild(svg);
    return container;
  }

  const xAt = (i: number): number => {
    if (buckets.length === 1) return PAD_L + PLOT_W / 2;
    return PAD_L + (PLOT_W * i) / (buckets.length - 1);
  };
  const yAt = (v: number): number => PAD_T + PLOT_H - (v / maxScaled) * PLOT_H;

  let linePath = '';
  for (let i = 0; i < buckets.length; i++) {
    linePath +=
      (i === 0 ? 'M' : 'L') + xAt(i).toFixed(2) + ',' + yAt(values[i]).toFixed(2) + ' ';
  }
  const areaPath =
    linePath +
    `L${xAt(buckets.length - 1).toFixed(2)},${(PAD_T + PLOT_H).toFixed(2)} ` +
    `L${xAt(0).toFixed(2)},${(PAD_T + PLOT_H).toFixed(2)} Z`;

  const area = document.createElementNS(SVG_NS, 'path');
  area.setAttribute('d', areaPath);
  area.setAttribute('class', 'focus-chart-area');
  area.setAttribute('fill', 'url(#focusAreaGradient)');
  svg.appendChild(area);

  const glow = document.createElementNS(SVG_NS, 'path');
  glow.setAttribute('d', linePath);
  glow.setAttribute('class', 'focus-chart-line-glow');
  glow.setAttribute('filter', 'url(#focusLineGlow)');
  svg.appendChild(glow);

  const line = document.createElementNS(SVG_NS, 'path');
  line.setAttribute('d', linePath);
  line.setAttribute('class', 'focus-chart-line');
  svg.appendChild(line);

  const guide = document.createElementNS(SVG_NS, 'line');
  guide.setAttribute('class', 'focus-chart-guide');
  guide.setAttribute('y1', String(PAD_T));
  guide.setAttribute('y2', String(PAD_T + PLOT_H));
  guide.setAttribute('x1', '0');
  guide.setAttribute('x2', '0');
  guide.style.opacity = '0';
  svg.appendChild(guide);

  // Dots — last bucket pulses.
  const dotsGroup = document.createElementNS(SVG_NS, 'g');
  dotsGroup.setAttribute('class', 'focus-chart-dots');
  for (let i = 0; i < buckets.length; i++) {
    const x = xAt(i);
    const y = yAt(values[i]);
    const isLatest = i === buckets.length - 1;
    const dot = document.createElementNS(SVG_NS, 'circle');
    dot.setAttribute('cx', String(x));
    dot.setAttribute('cy', String(y));
    dot.setAttribute('r', isLatest ? '5' : '3.2');
    let cls = 'focus-chart-dot';
    if (isLatest) cls += ' is-latest';
    if (values[i] === 0) cls += ' is-zero';
    dot.setAttribute('class', cls);
    dotsGroup.appendChild(dot);
    if (isLatest && !props.reduceMotion) {
      const pulse = document.createElementNS(SVG_NS, 'circle');
      pulse.setAttribute('cx', String(x));
      pulse.setAttribute('cy', String(y));
      pulse.setAttribute('r', '5');
      pulse.setAttribute('class', 'focus-chart-dot-pulse');
      dotsGroup.appendChild(pulse);
    }
  }
  svg.appendChild(dotsGroup);

  // X-axis labels.
  const axisGroup = document.createElementNS(SVG_NS, 'g');
  axisGroup.setAttribute('class', 'focus-chart-axis');
  const stride = labelStride(buckets.length);
  for (let i = 0; i < buckets.length; i++) {
    if (i % stride !== 0 && i !== buckets.length - 1) continue;
    const x = xAt(i);
    const text = document.createElementNS(SVG_NS, 'text');
    text.setAttribute('x', String(x));
    text.setAttribute('y', String(VB_H - PAD_B + 18));
    text.setAttribute('text-anchor', 'middle');
    text.setAttribute('class', 'focus-chart-axis-label');
    text.textContent = buckets[i].label;
    axisGroup.appendChild(text);
  }
  svg.appendChild(axisGroup);

  // Hit areas.
  const hitGroup = document.createElementNS(SVG_NS, 'g');
  hitGroup.setAttribute('class', 'focus-chart-hits');
  const hitWidth = buckets.length === 1 ? PLOT_W : PLOT_W / (buckets.length - 1);
  for (let i = 0; i < buckets.length; i++) {
    const rect = document.createElementNS(SVG_NS, 'rect');
    const cx = xAt(i);
    rect.setAttribute('x', String(cx - hitWidth / 2));
    rect.setAttribute('y', String(PAD_T));
    rect.setAttribute('width', String(hitWidth));
    rect.setAttribute('height', String(PLOT_H));
    rect.setAttribute('class', 'focus-chart-hit');
    rect.setAttribute('data-idx', String(i));
    rect.setAttribute('fill', 'transparent');
    hitGroup.appendChild(rect);
  }
  svg.appendChild(hitGroup);

  container.appendChild(svg);

  const tooltip = document.createElement('div');
  tooltip.className = 'focus-chart-tooltip';
  tooltip.setAttribute('aria-hidden', 'true');
  tooltip.hidden = true;
  container.appendChild(tooltip);

  const onHover = (idx: number) => {
    const b = buckets[idx];
    const v = values[idx];
    const xPct = (xAt(idx) / VB_W) * 100;
    const yPct = (yAt(v) / VB_H) * 100;
    guide.style.opacity = '1';
    guide.setAttribute('x1', String(xAt(idx)));
    guide.setAttribute('x2', String(xAt(idx)));
    tooltip.hidden = false;
    tooltip.innerHTML = `
      <div class="focus-chart-tooltip-head">${escapeHtml(b.longLabel)}</div>
      <div class="focus-chart-tooltip-body">
        <span class="focus-chart-tooltip-val">${v}</span>
        <span class="focus-chart-tooltip-unit">focus point${v === 1 ? '' : 's'}</span>
      </div>
      <div class="focus-chart-tooltip-sub">${formatDuration(b.ms)} · ${b.sessions} session${b.sessions === 1 ? '' : 's'}</div>
    `;
    tooltip.style.left = `${xPct}%`;
    tooltip.style.top = `${yPct}%`;
    tooltip.classList.toggle('is-right', xPct > 75);
    tooltip.classList.toggle('is-left', xPct < 25);
  };

  const onLeave = () => {
    tooltip.hidden = true;
    guide.style.opacity = '0';
  };

  hitGroup.addEventListener('mousemove', (ev) => {
    const target = ev.target as Element | null;
    if (!target) return;
    const idxStr = (target.closest('.focus-chart-hit') as Element | null)?.getAttribute('data-idx');
    if (idxStr == null) return;
    onHover(Number(idxStr));
  });
  hitGroup.addEventListener('mouseleave', onLeave);

  if (!props.reduceMotion) {
    requestAnimationFrame(() => {
      try {
        const length = (line as SVGPathElement).getTotalLength();
        line.style.setProperty('--line-len', String(length));
        line.classList.add('is-drawing');
        glow.style.setProperty('--line-len', String(length));
        glow.classList.add('is-drawing');
      } catch {
        // Layout not ready — skip the draw-on; static line still renders.
      }
    });
  }

  return container;
}

// --- Bucketing --------------------------------------------------------------

function bucketizeFocus(entries: FocusLogEntry[], gran: FocusChartGranularity): FocusBucket[] {
  const now = new Date();
  if (gran === 'daily') return dailyBuckets(entries, 30, now);
  if (gran === 'weekly') return weeklyBuckets(entries, 12, now);
  return monthlyBuckets(entries, 12, now);
}

function dailyBuckets(entries: FocusLogEntry[], days: number, anchor: Date): FocusBucket[] {
  const start = new Date(anchor);
  start.setHours(0, 0, 0, 0);
  const out: FocusBucket[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const s = new Date(start.getTime() - i * DAY_MS);
    const e = new Date(s.getTime() + DAY_MS);
    out.push(makeBucket(
      `d:${s.toISOString().slice(0, 10)}`,
      s.toLocaleDateString(undefined, { weekday: 'short' }),
      s.toLocaleDateString(undefined, { month: 'short', day: 'numeric', weekday: 'short' }),
      s,
      e,
      entries,
    ));
  }
  return out;
}

function weeklyBuckets(entries: FocusLogEntry[], weeks: number, anchor: Date): FocusBucket[] {
  const thisWeek = startOfWeek(anchor);
  const out: FocusBucket[] = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const s = new Date(thisWeek);
    s.setDate(s.getDate() - i * 7);
    const e = new Date(s);
    e.setDate(e.getDate() + 7);
    out.push(makeBucket(
      `w:${s.toISOString().slice(0, 10)}`,
      `W${isoWeekNumber(s)}`,
      `Week of ${s.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`,
      s,
      e,
      entries,
    ));
  }
  return out;
}

function monthlyBuckets(entries: FocusLogEntry[], months: number, anchor: Date): FocusBucket[] {
  const thisMonth = startOfMonth(anchor);
  const out: FocusBucket[] = [];
  for (let i = months - 1; i >= 0; i--) {
    const s = new Date(thisMonth.getFullYear(), thisMonth.getMonth() - i, 1);
    const e = new Date(s.getFullYear(), s.getMonth() + 1, 1);
    out.push(makeBucket(
      `m:${s.getFullYear()}-${String(s.getMonth() + 1).padStart(2, '0')}`,
      s.toLocaleDateString(undefined, { month: 'short' }),
      s.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }),
      s,
      e,
      entries,
    ));
  }
  return out;
}

function makeBucket(
  key: string,
  label: string,
  longLabel: string,
  start: Date,
  end: Date,
  entries: FocusLogEntry[],
): FocusBucket {
  const s = start.getTime();
  const e = end.getTime();
  let points = 0;
  let ms = 0;
  let sessions = 0;
  for (const entry of entries) {
    const t = new Date(entry.endedAt).getTime();
    if (t >= s && t < e) {
      points += entry.points;
      ms += entry.durationMs;
      sessions++;
    }
  }
  return { key, label, longLabel, start, end, points, ms, sessions };
}

function isoWeekNumber(date: Date): number {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d.getTime() - yearStart.getTime()) / DAY_MS + 1) / 7);
}

function labelStride(n: number): number {
  if (n <= 8) return 1;
  if (n <= 14) return 2;
  if (n <= 24) return 3;
  if (n <= 40) return 5;
  return Math.ceil(n / 8);
}

function formatDuration(ms: number): string {
  if (ms < 60000) {
    if (ms <= 0) return '0m';
    return '<1m';
  }
  const totalMinutes = Math.floor(ms / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}m`;
  if (minutes === 0) return `${hours}h`;
  return `${hours}h ${minutes}m`;
}

function buildAriaLabel(buckets: FocusBucket[]): string {
  if (buckets.length === 0) return 'No focus sessions yet.';
  const total = buckets.reduce((n, b) => n + b.points, 0);
  return `Focus points across ${buckets.length} buckets. ${total} focus points in view.`;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
