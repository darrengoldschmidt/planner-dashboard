import { itemStore } from '../state/itemStore';
import type { Item } from '../types';
import { showCaptureFlair } from './captureFlair';
import { showCelebration } from './celebration';
import { mountFocusDuelOverlay } from './focusDuelOverlay';
import { playFocusEntryAnimation } from './focusEntryAnimation';
import { showFocusMilestone } from './focusMilestone';
import { showToast } from './toast';
import {
  dueFocusMilestones,
  elapsedFocusMs,
  endFocusSession,
  getFocusSession,
  markFocusMilestone,
  nextFocusMilestoneMinutes,
  pauseFocusSession,
  resumeFocusSession,
  setFocusCurrentItem,
  startFocusSession,
  subscribeFocusSession,
  type FocusSession,
} from '../utils/focusSession';
import { appendFocusLog, focusPointsForMinutes } from '../utils/focusLog';
import { FOCUS_LIGHTNING_KEY, uiPrefs } from '../utils/prefs';

type FocusModeMount = {
  element: HTMLElement;
  stop: () => void;
};

const TASK_LIMIT = 40;

type FocusRank = {
  key: 'starting' | 'warming' | 'momentum' | 'locked' | 'deep' | 'flow';
  label: string;
  headline: string;
};

type Edge = 'top' | 'right' | 'bottom' | 'left';
type Point = { x: number; y: number };
type LightningBolt = {
  points: Point[];
  branches: Point[][];
  bornAt: number;
  ttl: number;
  width: number;
};
type Spark = Point & {
  vx: number;
  vy: number;
  bornAt: number;
  ttl: number;
  size: number;
};

export function mountFocusMode(): FocusModeMount {
  const root = document.createElement('div');
  root.className = 'focus-mode-root';
  root.innerHTML = `
    <div class="focus-mode-ambient" aria-hidden="true">
      <span class="focus-mode-aura focus-mode-aura-one"></span>
      <span class="focus-mode-aura focus-mode-aura-two"></span>
      <span class="focus-mode-aura focus-mode-aura-three"></span>
      <span class="focus-mode-grid"></span>
      <span class="focus-mode-comets"></span>
      <canvas class="focus-mode-electricity"></canvas>
    </div>
    <div class="focus-mode-progress" aria-hidden="true"><span></span></div>
    <div class="focus-mode-dock">
      <button type="button" class="focus-mode-chip" aria-expanded="false" aria-controls="focus-mode-panel">
        <span class="focus-mode-orb" aria-hidden="true"></span>
        <span class="focus-mode-chip-copy">
        <span class="focus-mode-chip-main">Focus Mode</span>
          <span class="focus-mode-chip-sub">time your work</span>
        </span>
        <span class="focus-mode-chip-rank" hidden>Starting</span>
      </button>
      <section id="focus-mode-panel" class="focus-mode-panel" hidden aria-label="Focus mode">
        <div class="focus-mode-panel-head">
          <p class="focus-mode-kicker">Focus Mode</p>
          <div class="focus-mode-panel-head-actions">
            <button type="button" class="focus-mode-close" aria-label="Hide focus panel">Hide</button>
            <div class="focus-mode-lightning-row" title="Animated edge bolts (gold frame stays on)">
              <span class="focus-mode-lightning-text">Lightning</span>
              <label class="focus-mode-lightning-switch">
                <input
                  type="checkbox"
                  name="edgeLightning"
                  class="focus-mode-lightning-input"
                  role="switch"
                  checked
                  aria-label="Lightning"
                />
                <span class="focus-mode-lightning-track" aria-hidden="true">
                  <span class="focus-mode-lightning-thumb"></span>
                </span>
              </label>
            </div>
            <div class="focus-mode-lightning-row" title="Animation that plays when a focus session starts">
              <span class="focus-mode-lightning-text">Entry FX</span>
              <select name="entryAnimation" class="focus-mode-entry-select" aria-label="Entry animation">
                <option value="cinematic">Cinematic</option>
                <option value="supernova">Supernova</option>
                <option value="off">Off</option>
              </select>
            </div>
          </div>
        </div>
        <div class="focus-mode-panel-hero">
          <div class="focus-mode-time">00:00</div>
          <div class="focus-mode-rank">Ready</div>
        </div>
        <p class="muted small focus-mode-status">Ready when you are.</p>
        <div class="focus-mode-mini-progress" aria-hidden="true"><span></span></div>
        <label class="focus-mode-task-field">
          <span class="muted small">Current task</span>
          <select name="currentItem">
            <option value="">No task selected</option>
          </select>
        </label>
        <div class="focus-mode-milestones"></div>
        <div class="focus-mode-actions">
          <button type="button" class="primary focus-mode-start">Start</button>
          <button type="button" class="focus-mode-pause" hidden>Pause</button>
          <button type="button" class="danger focus-mode-end" hidden>End</button>
        </div>
      </section>
    </div>
  `;

  const progress = root.querySelector<HTMLElement>('.focus-mode-progress span')!;
  const electricityCanvas = root.querySelector<HTMLCanvasElement>('.focus-mode-electricity')!;
  const electricityCtx = electricityCanvas.getContext('2d');
  const chip = root.querySelector<HTMLButtonElement>('.focus-mode-chip')!;
  const chipMain = root.querySelector<HTMLElement>('.focus-mode-chip-main')!;
  const chipSub = root.querySelector<HTMLElement>('.focus-mode-chip-sub')!;
  const chipRank = root.querySelector<HTMLElement>('.focus-mode-chip-rank')!;
  const panel = root.querySelector<HTMLElement>('.focus-mode-panel')!;
  const closeBtn = root.querySelector<HTMLButtonElement>('.focus-mode-close')!;
  const timeEl = root.querySelector<HTMLElement>('.focus-mode-time')!;
  const rankEl = root.querySelector<HTMLElement>('.focus-mode-rank')!;
  const statusEl = root.querySelector<HTMLElement>('.focus-mode-status')!;
  const miniProgress = root.querySelector<HTMLElement>('.focus-mode-mini-progress span')!;
  const select = root.querySelector<HTMLSelectElement>('select[name="currentItem"]')!;
  const milestonesEl = root.querySelector<HTMLElement>('.focus-mode-milestones')!;
  const startBtn = root.querySelector<HTMLButtonElement>('.focus-mode-start')!;
  const pauseBtn = root.querySelector<HTMLButtonElement>('.focus-mode-pause')!;
  const endBtn = root.querySelector<HTMLButtonElement>('.focus-mode-end')!;
  const edgeLightningInput = root.querySelector<HTMLInputElement>('input[name="edgeLightning"]')!;
  const entryAnimationSelect = root.querySelector<HTMLSelectElement>('select[name="entryAnimation"]')!;
  entryAnimationSelect.value = uiPrefs.getFocusEntryAnimation();
  entryAnimationSelect.addEventListener('change', () => {
    const value = entryAnimationSelect.value;
    if (value === 'cinematic' || value === 'supernova' || value === 'off') {
      uiPrefs.setFocusEntryAnimation(value);
    }
  });

  let panelOpen = false;
  let tasks: Item[] = [];
  let taskOptionsLoaded = false;
  let interval: ReturnType<typeof setInterval> | null = null;
  let electricityFrame: number | null = null;
  let lastStrikeAt = 0;
  let bolts: LightningBolt[] = [];
  let sparks: Spark[] = [];
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const duelOverlay = mountFocusDuelOverlay(chip);

  const applyEdgeLightningUi = () => {
    const on = uiPrefs.getFocusEdgeLightning();
    edgeLightningInput.checked = on;
    root.classList.toggle('focus-mode-lightning-off', !on);
  };

  const render = () => {
    const session = getFocusSession();
    const active = !!session;
    const paused = !!session?.pausedAt;
    const elapsed = session ? elapsedFocusMs(session) : 0;
    const rank = rankForElapsed(elapsed);
    const nextMilestone = session
      ? nextFocusMilestoneMinutes(elapsed, session.hitMilestones)
      : 5;
    const elapsedMinutes = elapsed / 60000;
    const previousMilestone = session
      ? Math.max(0, ...session.hitMilestones.filter((minute) => minute < nextMilestone))
      : 0;
    const progressPct = active
      ? clamp(((elapsedMinutes - previousMilestone) / (nextMilestone - previousMilestone)) * 100, 0, 100)
      : 0;

    document.body.classList.toggle('focus-mode-active', active);
    document.body.classList.toggle('focus-mode-paused', paused);
    document.body.dataset.focusRank = active ? rank.key : '';
    root.dataset.rank = active ? rank.key : 'idle';
    root.classList.toggle('is-active', active);
    root.classList.toggle('is-paused', paused);
    chip.setAttribute('aria-expanded', panelOpen ? 'true' : 'false');
    panel.hidden = !panelOpen;
    progress.style.width = `${progressPct}%`;
    miniProgress.style.width = `${progressPct}%`;

    chipMain.textContent = active ? formatElapsed(elapsed) : 'Focus Mode';
    chipSub.textContent = active ? (paused ? 'paused' : rank.label) : 'time your work';
    chipRank.hidden = !active;
    chipRank.textContent = rank.headline;
    timeEl.textContent = formatElapsed(elapsed);
    rankEl.textContent = active ? rank.headline : 'Ready';
    statusEl.textContent = active
      ? paused
        ? 'Paused. Resume when you are ready.'
        : `${rank.label}. Next celebration at ${nextMilestone} min.`
      : 'Start a focus session and keep using the planner.';

    startBtn.hidden = active;
    pauseBtn.hidden = !active;
    endBtn.hidden = !active;
    pauseBtn.textContent = paused ? 'Resume' : 'Pause';
    select.disabled = !active;
    select.value = session?.currentItemId ?? '';

    renderMilestones(session);
    checkMilestones(session);
    applyEdgeLightningUi();
    syncElectricity(active && !paused, rank);
    duelOverlay.setSession(session);
    duelOverlay.setVisible(active && panelOpen);
  };

  const openPanel = () => {
    panelOpen = true;
    void ensureTaskOptions();
    render();
  };

  const closePanel = () => {
    panelOpen = false;
    render();
  };

  chip.addEventListener('click', () => {
    if (!getFocusSession()) {
      startFocusSession();
      void playFocusEntryAnimation();
      void showToast({ message: 'Focus started. Timer is running.' });
    }
    if (panelOpen) closePanel();
    else openPanel();
  });

  closeBtn.addEventListener('click', closePanel);
  startBtn.addEventListener('click', () => {
    startFocusSession(select.value || undefined);
    void playFocusEntryAnimation();
    void showToast({ message: 'Focus started. Stay locked in.' });
    render();
  });
  pauseBtn.addEventListener('click', () => {
    const session = getFocusSession();
    if (!session) return;
    if (session.pausedAt) resumeFocusSession();
    else pauseFocusSession();
    render();
  });
  endBtn.addEventListener('click', () => {
    const session = getFocusSession();
    if (!session) return;
    const elapsed = elapsedFocusMs(session);
    const taskTitle = taskTitleFor(session.currentItemId);
    const milestones = session.hitMilestones.length
      ? ` Milestones hit: ${session.hitMilestones.join(', ')} min.`
      : '';
    const totalMinutes = Math.floor(elapsed / 60000);
    const points = focusPointsForMinutes(totalMinutes);
    if (totalMinutes > 0) {
      appendFocusLog({
        startedAt: session.startedAt,
        endedAt: new Date().toISOString(),
        durationMs: elapsed,
        points,
        currentItemId: session.currentItemId,
      });
    }
    endFocusSession();
    closePanel();
    const pointsLine = points > 0 ? ` +${points} focus pt${points === 1 ? '' : 's'}.` : '';
    void showCelebration({
      headline: `${rankForElapsed(elapsed).headline} complete`,
      message: `${formatLongElapsed(elapsed)} focused.${pointsLine}${taskTitle ? ` Worked on ${taskTitle}.` : ''}${milestones}`,
      durationMs: 3600,
    });
  });
  select.addEventListener('change', () => {
    setFocusCurrentItem(select.value || undefined);
    render();
  });
  edgeLightningInput.addEventListener('change', () => {
    uiPrefs.setFocusEdgeLightning(edgeLightningInput.checked);
    render();
  });

  const onStorage = (event: StorageEvent) => {
    if (event.key != null && event.key !== FOCUS_LIGHTNING_KEY) return;
    render();
  };
  window.addEventListener('storage', onStorage);

  const unsubscribe = subscribeFocusSession(render);
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && panelOpen) closePanel();
  };
  document.addEventListener('keydown', onKey);

  interval = setInterval(render, 1000);
  void ensureTaskOptions();
  render();

  const stop = () => {
    if (interval) clearInterval(interval);
    interval = null;
    unsubscribe();
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('storage', onStorage);
    document.body.classList.remove('focus-mode-active', 'focus-mode-paused');
    delete document.body.dataset.focusRank;
    duelOverlay.destroy();
    stopElectricity();
  };
  window.addEventListener('beforeunload', stop);

  async function ensureTaskOptions(): Promise<void> {
    if (taskOptionsLoaded) return;
    taskOptionsLoaded = true;
    try {
      const all = await itemStore.list();
      const focus = itemStore.focusList();
      const seen = new Set<string>();
      tasks = [...focus, ...all.filter((item) => item.status !== 'done')]
        .filter((item) => {
          if (seen.has(item.id)) return false;
          seen.add(item.id);
          return true;
        })
        .slice(0, TASK_LIMIT);
      select.innerHTML =
        '<option value="">No task selected</option>' +
        tasks.map((item) => `<option value="${item.id}">${escape(item.title)}</option>`).join('');
      render();
    } catch {
      select.innerHTML = '<option value="">Tasks unavailable</option>';
    }
  }

  function renderMilestones(session: FocusSession | null): void {
    const hit = new Set(session?.hitMilestones ?? []);
    const upcoming = session
      ? nextFocusMilestoneMinutes(elapsedFocusMs(session), session.hitMilestones)
      : 5;
    const visible = [5, 15, 30, 60, upcoming]
      .filter((minute, index, all) => all.indexOf(minute) === index)
      .sort((a, b) => a - b);
    milestonesEl.innerHTML = visible
      .map((minute) => {
        const done = hit.has(minute);
        const current = minute === upcoming && !done;
        return `<span class="focus-mode-milestone${done ? ' is-done' : ''}${current ? ' is-next' : ''}">${minute}m</span>`;
      })
      .join('');
  }

  function checkMilestones(session: FocusSession | null): void {
    if (!session || session.pausedAt) return;
    const due = dueFocusMilestones(session);
    if (!due.length) return;
    for (const minute of due) markFocusMilestone(minute);
    const biggest = due[due.length - 1];
    showCaptureFlair({ anchor: chip, points: biggest, label: 'min focus' });
    void showFocusMilestone({ minutes: biggest });
  }

  function taskTitleFor(id: string | undefined): string {
    if (!id) return '';
    return tasks.find((item) => item.id === id)?.title ?? '';
  }

  function syncElectricity(active: boolean, rank: FocusRank): void {
    if (!active || reduceMotion || !electricityCtx || !uiPrefs.getFocusEdgeLightning()) {
      stopElectricity();
      return;
    }
    electricityCanvas.dataset.rank = rank.key;
    if (electricityFrame != null) return;
    lastStrikeAt = 0;
    electricityFrame = requestAnimationFrame(drawElectricity);
  }

  function stopElectricity(): void {
    if (electricityFrame != null) {
      cancelAnimationFrame(electricityFrame);
      electricityFrame = null;
    }
    bolts = [];
    sparks = [];
    if (electricityCtx) {
      const rect = resizeElectricityCanvas();
      electricityCtx.clearRect(0, 0, rect.width, rect.height);
    }
  }

  function drawElectricity(now: number): void {
    if (!electricityCtx) return;
    if (!uiPrefs.getFocusEdgeLightning()) {
      stopElectricity();
      return;
    }
    const session = getFocusSession();
    if (!session || session.pausedAt || reduceMotion) {
      stopElectricity();
      return;
    }

    const rect = resizeElectricityCanvas();
    electricityCtx.clearRect(0, 0, rect.width, rect.height);

    const rank = rankForElapsed(elapsedFocusMs(session));
    const intensity = electricityIntensity(rank.key);
    if (now - lastStrikeAt > 300 - intensity * 150) {
      const count = Math.random() < 0.5 + intensity * 0.35 ? 2 : 1;
      for (let i = 0; i < count; i++) spawnLightning(rect.width, rect.height, intensity, now);
      lastStrikeAt = now;
    }

    bolts = bolts.filter((bolt) => now - bolt.bornAt < bolt.ttl);
    sparks = sparks.filter((spark) => now - spark.bornAt < spark.ttl);
    bolts.forEach((bolt) => drawBolt(electricityCtx, bolt, now));
    sparks.forEach((spark) => drawSpark(electricityCtx, spark, now));

    electricityFrame = requestAnimationFrame(drawElectricity);
  }

  function resizeElectricityCanvas(): { width: number; height: number } {
    const rect = electricityCanvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.max(1, rect.width);
    const height = Math.max(1, rect.height);
    const targetWidth = Math.round(width * dpr);
    const targetHeight = Math.round(height * dpr);
    if (electricityCanvas.width !== targetWidth || electricityCanvas.height !== targetHeight) {
      electricityCanvas.width = targetWidth;
      electricityCanvas.height = targetHeight;
    }
    electricityCtx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { width, height };
  }

  function spawnLightning(width: number, height: number, intensity: number, now: number): void {
    const edge = pickEdge();
    const points = makeMainBolt(edge, width, height, intensity);
    const branches = makeBranches(edge, points, intensity);
    const bolt: LightningBolt = {
      points,
      branches,
      bornAt: now,
      ttl: random(180, 330 + intensity * 170),
      width: random(2.2, 3.8 + intensity * 2.4),
    };
    bolts.push(bolt);
    sparks.push(...makeSparks(points, branches, now, intensity));
  }

  return { element: root, stop };
}

function pickEdge(): Edge {
  const edges: Edge[] = ['top', 'right', 'bottom', 'left'];
  return edges[Math.floor(Math.random() * edges.length)];
}

function makeMainBolt(edge: Edge, width: number, height: number, intensity: number): Point[] {
  const points: Point[] = [];
  const edgeBand = Math.min(62, 30 + intensity * 24);
  const length = edge === 'top' || edge === 'bottom'
    ? random(width * 0.18, width * 0.34)
    : random(height * 0.18, height * 0.34);
  const segments = Math.floor(random(5, 9));
  const start = edge === 'top' || edge === 'bottom'
    ? random(-20, width - length + 20)
    : random(-20, height - length + 20);

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const along = start + length * t;
    const jitter = random(-14, 14);
    const inward = random(5, edgeBand * (i % 2 === 0 ? 0.38 : 0.82));
    if (edge === 'top') points.push({ x: along + jitter, y: inward });
    if (edge === 'bottom') points.push({ x: along + jitter, y: height - inward });
    if (edge === 'left') points.push({ x: inward, y: along + jitter });
    if (edge === 'right') points.push({ x: width - inward, y: along + jitter });
  }
  return points;
}

function makeBranches(edge: Edge, points: Point[], intensity: number): Point[][] {
  const branches: Point[][] = [];
  const branchCount = Math.floor(random(1, 2 + intensity * 3));
  for (let i = 0; i < branchCount; i++) {
    const root = points[Math.floor(random(1, Math.max(2, points.length - 1)))];
    const branch: Point[] = [root];
    const steps = Math.floor(random(2, 4));
    const maxLength = random(14, 34 + intensity * 18);
    for (let step = 1; step <= steps; step++) {
      const sideways = random(-18, 18) * step;
      const inward = (maxLength / steps) * step;
      if (edge === 'top') branch.push({ x: root.x + sideways, y: root.y + inward });
      if (edge === 'bottom') branch.push({ x: root.x + sideways, y: root.y - inward });
      if (edge === 'left') branch.push({ x: root.x + inward, y: root.y + sideways });
      if (edge === 'right') branch.push({ x: root.x - inward, y: root.y + sideways });
    }
    branches.push(branch);
  }
  return branches;
}

function makeSparks(points: Point[], branches: Point[][], now: number, intensity: number): Spark[] {
  const pool = [...points, ...branches.flat()];
  const count = Math.floor(random(5, 10 + intensity * 10));
  const sparks: Spark[] = [];
  for (let i = 0; i < count; i++) {
    const p = pool[Math.floor(Math.random() * pool.length)];
    sparks.push({
      x: p.x,
      y: p.y,
      vx: random(-0.22, 0.22),
      vy: random(-0.22, 0.22),
      bornAt: now,
      ttl: random(140, 360),
      size: random(1.2, 2.8),
    });
  }
  return sparks;
}

function drawBolt(ctx: CanvasRenderingContext2D, bolt: LightningBolt, now: number): void {
  const age = (now - bolt.bornAt) / bolt.ttl;
  const alpha = Math.max(0, 1 - age) * random(0.74, 1);
  drawLightningPath(ctx, bolt.points, bolt.width * 7.4, `rgba(116, 67, 0, ${alpha * 0.28})`, 18);
  drawLightningPath(ctx, bolt.points, bolt.width * 5.4, `rgba(246, 148, 24, ${alpha * 0.34})`, 30);
  drawLightningPath(ctx, bolt.points, bolt.width * 3.4, `rgba(255, 211, 84, ${alpha * 0.72})`, 22);
  drawLightningPath(ctx, bolt.points, bolt.width * 1.15, `rgba(255, 255, 245, ${alpha})`, 10);
  for (const branch of bolt.branches) {
    drawLightningPath(ctx, branch, bolt.width * 3.2, `rgba(246, 148, 24, ${alpha * 0.36})`, 18);
    drawLightningPath(ctx, branch, bolt.width * 1.7, `rgba(255, 211, 84, ${alpha * 0.68})`, 12);
    drawLightningPath(ctx, branch, bolt.width * 0.7, `rgba(255, 255, 255, ${alpha * 0.94})`, 7);
  }
}

function drawLightningPath(
  ctx: CanvasRenderingContext2D,
  points: Point[],
  width: number,
  color: string,
  blur: number,
): void {
  if (points.length < 2) return;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'miter';
  ctx.miterLimit = 2;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.shadowColor = color;
  ctx.shadowBlur = blur;
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (const point of points.slice(1)) ctx.lineTo(point.x, point.y);
  ctx.stroke();
  ctx.restore();
}

function drawSpark(ctx: CanvasRenderingContext2D, spark: Spark, now: number): void {
  const age = (now - spark.bornAt) / spark.ttl;
  const alpha = Math.max(0, 1 - age);
  const x = spark.x + spark.vx * (now - spark.bornAt);
  const y = spark.y + spark.vy * (now - spark.bornAt);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = '#fff7bd';
  ctx.shadowColor = '#f6c453';
  ctx.shadowBlur = 12;
  ctx.beginPath();
  ctx.arc(x, y, spark.size, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function electricityIntensity(rank: FocusRank['key']): number {
  if (rank === 'flow') return 1;
  if (rank === 'deep') return 0.96;
  if (rank === 'locked') return 0.9;
  if (rank === 'momentum') return 0.82;
  if (rank === 'warming') return 0.74;
  return 0.68;
}

function random(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function formatElapsed(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}:${pad(minutes)}:${pad(seconds)}`;
  return `${minutes}:${pad(seconds)}`;
}

function formatLongElapsed(ms: number): string {
  const totalMinutes = Math.floor(ms / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0 && minutes > 0) return `${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h`;
  return `${Math.max(1, totalMinutes)}m`;
}

function rankForElapsed(ms: number): FocusRank {
  const minutes = Math.floor(ms / 60000);
  if (minutes >= 90) return { key: 'flow', label: 'flow state', headline: 'Flow State' };
  if (minutes >= 60) return { key: 'deep', label: 'deep work', headline: 'Deep Work' };
  if (minutes >= 30) return { key: 'locked', label: 'locked in', headline: 'Locked In' };
  if (minutes >= 15) return { key: 'momentum', label: 'momentum', headline: 'Momentum' };
  if (minutes >= 5) return { key: 'warming', label: 'warming up', headline: 'Warming Up' };
  return { key: 'starting', label: 'starting', headline: 'Starting' };
}

function pad(value: number): string {
  return value.toString().padStart(2, '0');
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function escape(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
