import type { Bucket, ChartCategory, ChartMode } from '../utils/winsBuckets';
import { pointsFor } from '../utils/winsBuckets';

// Inline-SVG line chart for the Wins tab. No libraries — we draw everything
// ourselves so the celebratory details (draw-on, sparkle, milestone glow,
// pulsing latest dot) stay tightly integrated with the site's theme tokens.
//
// Layout decisions worth knowing:
// - The SVG uses a viewBox so it scales with the container width. We listen
//   for ResizeObserver-driven layout changes via CSS alone — the tooltip is
//   positioned in SVG pixel coordinates, not DOM coordinates, to stay honest
//   when the chart is resized.
// - We still put the tooltip in DOM (absolute-positioned inside the chart
//   container) so it can use native text wrapping and box-shadow without
//   fighting SVG's foreignObject.

const SVG_NS = 'http://www.w3.org/2000/svg';

// Fixed viewBox. Actual pixel size is driven by CSS (width: 100%, height set
// on the card). Picking a wide-ish box keeps the line feel airy and lets
// tightly-packed axis labels breathe.
const VB_W = 800;
const VB_H = 260;
const PAD_L = 36;
const PAD_R = 18;
const PAD_T = 18;
const PAD_B = 34;
const PLOT_W = VB_W - PAD_L - PAD_R;
const PLOT_H = VB_H - PAD_T - PAD_B;

// Milestone ladders. Per-period milestones reward having a great day/week/
// etc.; cumulative ladders reward crossing "big-career-number" thresholds.
const PERIOD_MILESTONES = [10, 25, 50, 100, 250, 500];
const CUMULATIVE_MILESTONES = [50, 100, 250, 500, 1000, 2500, 5000, 10000];

// Stable tooltip flavor. Picked by bucket-key hash so re-hovering the same
// bucket shows the same line, which feels less gimmicky than a fresh random.
const FLAVOR = [
  'Nice day.',
  'That counts.',
  "You showed up.",
  'Keep it rolling.',
  'Every point adds up.',
  'Small wins, big stack.',
  'Momentum building.',
  'Proof of progress.',
  'Earned it.',
  'Chain stays unbroken.',
];
const FLAVOR_EMPTY = [
  'Quiet day.',
  'Rest is part of it.',
  'Tomorrow is a new chance.',
  'No points today.',
];

export type WinsChartProps = {
  buckets: Bucket[];
  mode: ChartMode;
  // Which stream the line plots: total = finish + breakdown, or either
  // alone. Tooltip still surfaces both sub-totals so the user can see the
  // split at a glance even when viewing a single stream.
  category: ChartCategory;
  bestIndex: number | null;
  reduceMotion?: boolean;
};

export function renderWinsChart(props: WinsChartProps): HTMLElement {
  const container = document.createElement('div');
  container.className = 'wins-chart';

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${VB_W} ${VB_H}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', buildAriaLabel(props));
  svg.classList.add('wins-chart-svg');

  // <defs> — gradient for the area fill and a drop-shadow filter for the
  // milestone glow. `currentColor` makes both theme-reactive through the
  // container's CSS custom property.
  const defs = document.createElementNS(SVG_NS, 'defs');
  defs.innerHTML = `
    <linearGradient id="winsAreaGradient" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="currentColor" stop-opacity="0.35" />
      <stop offset="60%" stop-color="currentColor" stop-opacity="0.08" />
      <stop offset="100%" stop-color="currentColor" stop-opacity="0" />
    </linearGradient>
    <filter id="winsMilestoneGlow" x="-60%" y="-60%" width="220%" height="220%">
      <feGaussianBlur stdDeviation="4" result="blur" />
      <feMerge>
        <feMergeNode in="blur" />
        <feMergeNode in="SourceGraphic" />
      </feMerge>
    </filter>
    <filter id="winsLineGlow" x="-10%" y="-50%" width="120%" height="200%">
      <feGaussianBlur stdDeviation="3" />
    </filter>
  `;
  svg.appendChild(defs);

  const values = props.buckets.map((b) => pointsFor(b, props.category, props.mode));
  const maxRaw = Math.max(...values, 0);
  const maxScaled = maxRaw === 0 ? 1 : maxRaw * 1.1;

  // Gridlines (4 horizontal). Subtle — just enough to read height.
  const gridGroup = document.createElementNS(SVG_NS, 'g');
  gridGroup.setAttribute('class', 'wins-chart-grid');
  for (let i = 0; i <= 4; i++) {
    const y = PAD_T + (PLOT_H * i) / 4;
    const line = document.createElementNS(SVG_NS, 'line');
    line.setAttribute('x1', String(PAD_L));
    line.setAttribute('x2', String(VB_W - PAD_R));
    line.setAttribute('y1', String(y));
    line.setAttribute('y2', String(y));
    line.setAttribute('class', 'wins-chart-gridline');
    gridGroup.appendChild(line);
    // Y-axis label on every gridline.
    const val = Math.round(maxScaled - (maxScaled * i) / 4);
    const label = document.createElementNS(SVG_NS, 'text');
    label.setAttribute('x', String(PAD_L - 8));
    label.setAttribute('y', String(y + 3.5));
    label.setAttribute('text-anchor', 'end');
    label.setAttribute('class', 'wins-chart-axis-label');
    label.textContent = String(val);
    gridGroup.appendChild(label);
  }
  svg.appendChild(gridGroup);

  // Empty-state: draw a flat baseline with a ghost label and bail.
  if (props.buckets.length === 0 || maxRaw === 0) {
    const msg = document.createElementNS(SVG_NS, 'text');
    msg.setAttribute('x', String(VB_W / 2));
    msg.setAttribute('y', String(PAD_T + PLOT_H / 2 + 4));
    msg.setAttribute('text-anchor', 'middle');
    msg.setAttribute('class', 'wins-chart-empty-label');
    msg.textContent =
      props.buckets.length === 0
        ? 'Start finishing to see your line climb.'
        : 'No points in this range yet — finish something.';
    svg.appendChild(msg);
    container.appendChild(svg);
    return container;
  }

  // X positions: evenly spaced. With only one bucket, center the single dot.
  const xAt = (i: number): number => {
    if (props.buckets.length === 1) return PAD_L + PLOT_W / 2;
    return PAD_L + (PLOT_W * i) / (props.buckets.length - 1);
  };
  const yAt = (v: number): number => PAD_T + PLOT_H - (v / maxScaled) * PLOT_H;

  // Build the line path + area path.
  let linePath = '';
  let areaPath = '';
  for (let i = 0; i < props.buckets.length; i++) {
    const x = xAt(i);
    const y = yAt(values[i]);
    linePath += (i === 0 ? 'M' : 'L') + x.toFixed(2) + ',' + y.toFixed(2) + ' ';
  }
  areaPath = linePath + `L${xAt(props.buckets.length - 1).toFixed(2)},${(PAD_T + PLOT_H).toFixed(2)} ` +
    `L${xAt(0).toFixed(2)},${(PAD_T + PLOT_H).toFixed(2)} Z`;

  // Area fill — gradient tied to currentColor (accent).
  const area = document.createElementNS(SVG_NS, 'path');
  area.setAttribute('d', areaPath);
  area.setAttribute('class', 'wins-chart-area');
  area.setAttribute('fill', 'url(#winsAreaGradient)');
  svg.appendChild(area);

  // Soft underglow line — wider stroke, blurred, low-opacity.
  const glow = document.createElementNS(SVG_NS, 'path');
  glow.setAttribute('d', linePath);
  glow.setAttribute('class', 'wins-chart-line-glow');
  glow.setAttribute('filter', 'url(#winsLineGlow)');
  svg.appendChild(glow);

  // Main line.
  const line = document.createElementNS(SVG_NS, 'path');
  line.setAttribute('d', linePath);
  line.setAttribute('class', 'wins-chart-line');
  svg.appendChild(line);

  // Vertical guide line (hidden by default, moved on hover).
  const guide = document.createElementNS(SVG_NS, 'line');
  guide.setAttribute('class', 'wins-chart-guide');
  guide.setAttribute('y1', String(PAD_T));
  guide.setAttribute('y2', String(PAD_T + PLOT_H));
  guide.setAttribute('x1', '0');
  guide.setAttribute('x2', '0');
  guide.style.opacity = '0';
  svg.appendChild(guide);

  // Dots (one per bucket). Milestone glow classed per-bucket.
  const dotsGroup = document.createElementNS(SVG_NS, 'g');
  dotsGroup.setAttribute('class', 'wins-chart-dots');
  const milestones = props.mode === 'cumulative' ? CUMULATIVE_MILESTONES : PERIOD_MILESTONES;
  for (let i = 0; i < props.buckets.length; i++) {
    const x = xAt(i);
    const y = yAt(values[i]);
    const v = values[i];
    const isMilestone = crossedMilestone(v, i, values, milestones);
    const isLatest = i === props.buckets.length - 1;

    if (isMilestone) {
      const halo = document.createElementNS(SVG_NS, 'circle');
      halo.setAttribute('cx', String(x));
      halo.setAttribute('cy', String(y));
      halo.setAttribute('r', '9');
      halo.setAttribute('class', 'wins-chart-dot-halo');
      halo.setAttribute('filter', 'url(#winsMilestoneGlow)');
      dotsGroup.appendChild(halo);
    }

    const dot = document.createElementNS(SVG_NS, 'circle');
    dot.setAttribute('cx', String(x));
    dot.setAttribute('cy', String(y));
    dot.setAttribute('r', isLatest ? '5' : '3.5');
    let cls = 'wins-chart-dot';
    if (isMilestone) cls += ' is-milestone';
    if (isLatest) cls += ' is-latest';
    if (v === 0) cls += ' is-zero';
    dot.setAttribute('class', cls);
    dotsGroup.appendChild(dot);

    // Separate pulse ring for the latest dot.
    if (isLatest && !props.reduceMotion) {
      const pulse = document.createElementNS(SVG_NS, 'circle');
      pulse.setAttribute('cx', String(x));
      pulse.setAttribute('cy', String(y));
      pulse.setAttribute('r', '5');
      pulse.setAttribute('class', 'wins-chart-dot-pulse');
      dotsGroup.appendChild(pulse);
    }
  }
  svg.appendChild(dotsGroup);

  // Personal-best sparkle. Suppress in cumulative mode (peak is always the
  // last bucket, redundant with the latest-dot pulse).
  if (props.mode === 'period' && props.bestIndex !== null && values[props.bestIndex] > 0) {
    const sparkleIdx = props.bestIndex;
    const sx = xAt(sparkleIdx);
    const sy = yAt(values[sparkleIdx]);
    const sparkleGroup = document.createElementNS(SVG_NS, 'g');
    sparkleGroup.setAttribute('class', 'wins-chart-sparkle');
    sparkleGroup.setAttribute('transform', `translate(${sx} ${sy})`);
    // A small 4-point star. Drawn slightly above the dot so the label reads.
    sparkleGroup.innerHTML = `
      <g class="wins-chart-sparkle-spin">
        <path d="M 0 -10 L 2 -2 L 10 0 L 2 2 L 0 10 L -2 2 L -10 0 L -2 -2 Z" />
      </g>
    `;
    svg.appendChild(sparkleGroup);

    // "Best" label above the sparkle. Positioned to avoid clipping at the
    // top edge — if we're within 22px of the top, label goes below instead.
    const labelAbove = sy > PAD_T + 28;
    const labelY = labelAbove ? sy - 18 : sy + 22;
    const label = document.createElementNS(SVG_NS, 'text');
    label.setAttribute('x', String(sx));
    label.setAttribute('y', String(labelY));
    label.setAttribute('text-anchor', 'middle');
    label.setAttribute('class', 'wins-chart-best-label');
    label.textContent = 'Best';
    svg.appendChild(label);
  }

  // X-axis labels. With many buckets (daily → 30), drop every other label
  // so they don't overlap. With years, show every year.
  const axisGroup = document.createElementNS(SVG_NS, 'g');
  axisGroup.setAttribute('class', 'wins-chart-axis');
  const labelStep = labelStride(props.buckets.length);
  for (let i = 0; i < props.buckets.length; i++) {
    if (i % labelStep !== 0 && i !== props.buckets.length - 1) continue;
    const x = xAt(i);
    const text = document.createElementNS(SVG_NS, 'text');
    text.setAttribute('x', String(x));
    text.setAttribute('y', String(VB_H - PAD_B + 20));
    text.setAttribute('text-anchor', 'middle');
    text.setAttribute('class', 'wins-chart-axis-label');
    text.textContent = props.buckets[i].label;
    axisGroup.appendChild(text);
  }
  svg.appendChild(axisGroup);

  // Hit areas. One transparent rect per bucket — simpler and more accurate
  // than mousemove math, and gives keyboard-focusable hitboxes for free.
  const hitGroup = document.createElementNS(SVG_NS, 'g');
  hitGroup.setAttribute('class', 'wins-chart-hits');
  const hitWidth = props.buckets.length === 1 ? PLOT_W : PLOT_W / (props.buckets.length - 1);
  for (let i = 0; i < props.buckets.length; i++) {
    const rect = document.createElementNS(SVG_NS, 'rect');
    const cx = xAt(i);
    rect.setAttribute('x', String(cx - hitWidth / 2));
    rect.setAttribute('y', String(PAD_T));
    rect.setAttribute('width', String(hitWidth));
    rect.setAttribute('height', String(PLOT_H));
    rect.setAttribute('class', 'wins-chart-hit');
    rect.setAttribute('data-idx', String(i));
    rect.setAttribute('fill', 'transparent');
    hitGroup.appendChild(rect);
  }
  svg.appendChild(hitGroup);

  container.appendChild(svg);

  // Tooltip element. Positioned absolutely inside the container using
  // percent-of-viewBox math so it tracks the chart at any size.
  const tooltip = document.createElement('div');
  tooltip.className = 'wins-chart-tooltip';
  tooltip.setAttribute('aria-hidden', 'true');
  tooltip.hidden = true;
  container.appendChild(tooltip);

  const onHover = (idx: number) => {
    const b = props.buckets[idx];
    const v = values[idx];
    const xPct = (xAt(idx) / VB_W) * 100;
    const yPct = (yAt(v) / VB_H) * 100;
    guide.style.opacity = '1';
    guide.setAttribute('x1', String(xAt(idx)));
    guide.setAttribute('x2', String(xAt(idx)));
    tooltip.hidden = false;
    const catLabel =
      props.category === 'capture'
        ? 'capture pts'
        : props.category === 'breakdown'
          ? 'breakdown pts'
          : props.category === 'finish'
            ? 'finish pts'
            : 'total pts';
    const modeLine =
      props.mode === 'cumulative'
        ? `<span class="wins-chart-tooltip-val">${v}</span> <span class="wins-chart-tooltip-unit">${catLabel} cumulative</span>`
        : `<span class="wins-chart-tooltip-val">${v}</span> <span class="wins-chart-tooltip-unit">${v === 1 ? catLabel.replace(/s$/, '') : catLabel}</span>`;
    // Always show the per-period split for all three streams so you can
    // see them even when the chart is narrowed to one.
    const splitLine = `<span class="wins-chart-tooltip-split"><span class="wins-chart-tooltip-pill is-capture">${b.capturePoints} capture</span><span class="wins-chart-tooltip-pill is-breakdown">${b.breakdownPoints} breakdown</span><span class="wins-chart-tooltip-pill is-finish">${b.finishPoints} finish</span></span>`;
    const countLine = `${b.captureCount} captured \u00b7 ${b.breakdownCount} broken down \u00b7 ${b.finishCount} finished`;
    const flavor = pickFlavor(b.key, v);
    tooltip.innerHTML = `
      <div class="wins-chart-tooltip-head">${escapeHtml(b.longLabel)}</div>
      <div class="wins-chart-tooltip-body">${modeLine}</div>
      <div class="wins-chart-tooltip-sub">${splitLine}</div>
      <div class="wins-chart-tooltip-sub">${escapeHtml(countLine)}</div>
      <div class="wins-chart-tooltip-flavor">${escapeHtml(flavor)}</div>
    `;
    // Place using % so the tooltip tracks the SVG viewBox regardless of the
    // container's pixel size. left: xPct% centers on the dot (translate
    // handled in CSS with transform).
    tooltip.style.left = `${xPct}%`;
    tooltip.style.top = `${yPct}%`;
    // If the bucket sits on the right edge, shift the tooltip left so it
    // doesn't clip; ditto for the left edge.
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
    const idxStr = (target.closest('.wins-chart-hit') as Element | null)?.getAttribute('data-idx');
    if (idxStr == null) return;
    onHover(Number(idxStr));
  });
  hitGroup.addEventListener('mouseleave', onLeave);

  // Draw-on animation. Measured after append so getTotalLength is accurate.
  if (!props.reduceMotion) {
    // Defer to next frame so the path is laid out.
    requestAnimationFrame(() => {
      try {
        const length = (line as SVGPathElement).getTotalLength();
        line.style.setProperty('--line-len', String(length));
        line.classList.add('is-drawing');
        glow.style.setProperty('--line-len', String(length));
        glow.classList.add('is-drawing');
      } catch {
        // getTotalLength can fail if the element isn't laid out yet (e.g.
        // chart mounted inside a hidden container). Skipping the animation
        // is fine — the static line still renders correctly.
      }
    });
  }

  return container;
}

function crossedMilestone(value: number, idx: number, all: number[], ladders: number[]): boolean {
  // For per-period: "crossed" means the bucket value itself hits a ladder.
  // For cumulative (which is monotonically non-decreasing): "crossed" means
  // this bucket reached a ladder that the prior bucket hadn't. Both cases
  // use the same ladder array by caller choice; we pick behavior from whether
  // the series is monotonic.
  const prev = idx > 0 ? all[idx - 1] : 0;
  if (value <= 0) return false;
  if (value === prev) {
    // Period mode: if two consecutive buckets happen to have the same high
    // points value, each deserves its own glow. Fall through.
  }
  // Monotonic (cumulative) detection: previous <= current throughout.
  const monotonic = all.every((v, i) => i === 0 || v >= all[i - 1]);
  if (monotonic) {
    return ladders.some((m) => prev < m && value >= m);
  }
  return ladders.includes(value) || ladders.some((m) => value >= m && (idx === 0 || all[idx - 1] < m));
}

function labelStride(n: number): number {
  if (n <= 8) return 1;
  if (n <= 14) return 2;
  if (n <= 24) return 3;
  if (n <= 40) return 5;
  return Math.ceil(n / 8);
}

function pickFlavor(key: string, points: number): string {
  const pool = points > 0 ? FLAVOR : FLAVOR_EMPTY;
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) | 0;
  return pool[Math.abs(hash) % pool.length];
}

function buildAriaLabel(props: WinsChartProps): string {
  if (props.buckets.length === 0) return 'No wins yet.';
  const total = props.buckets.reduce(
    (n, b) => n + pointsFor(b, props.category, 'period'),
    0,
  );
  const modeWord = props.mode === 'cumulative' ? 'cumulative' : 'per-period';
  const catWord =
    props.category === 'capture'
      ? 'capture'
      : props.category === 'breakdown'
        ? 'breakdown'
        : props.category === 'finish'
          ? 'finish'
          : 'total';
  return `Line chart showing ${modeWord} ${catWord} points across ${props.buckets.length} buckets. ${total} ${catWord} points total in view.`;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
