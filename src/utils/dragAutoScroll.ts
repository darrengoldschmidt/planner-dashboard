// Auto-scroll while the user is performing an HTML5 drag. Walks up from the
// element under the pointer to find the nearest ancestor that is *both*
// scrollable on the relevant axis *and* has content overflowing right now.
// Then triggers scroll based on how close the pointer is to that ancestor's
// edges — independent of the window edge. This matters on the boards view,
// where the canvas's left edge sits ~276px in (sidebar + view padding) and
// pointer position is never close to the window edge during a real drag.

const EDGE_SIZE = 90;
const MAX_SPEED = 1500;
const MIN_INTENSITY = 0.04;

let active = false;
let pointerX = 0;
let pointerY = 0;
let havePointer = false;
let rafId: number | null = null;
let lastTimestamp = 0;

function canScrollY(el: HTMLElement, dir: -1 | 1): boolean {
  if (dir < 0) return el.scrollTop > 0;
  return el.scrollTop + el.clientHeight < el.scrollHeight - 0.5;
}

function canScrollX(el: HTMLElement, dir: -1 | 1): boolean {
  if (dir < 0) return el.scrollLeft > 0;
  return el.scrollLeft + el.clientWidth < el.scrollWidth - 0.5;
}

function windowCanScrollY(dir: -1 | 1): boolean {
  const root = document.scrollingElement || document.documentElement;
  if (dir < 0) return root.scrollTop > 0;
  return root.scrollTop + window.innerHeight < root.scrollHeight - 0.5;
}

function windowCanScrollX(dir: -1 | 1): boolean {
  const root = document.scrollingElement || document.documentElement;
  if (dir < 0) return root.scrollLeft > 0;
  return root.scrollLeft + window.innerWidth < root.scrollWidth - 0.5;
}

type ScrollTarget = { el: HTMLElement; rect: DOMRect };

function findScrollableX(start: Element | null): ScrollTarget | null {
  let node: Element | null = start;
  while (node && node !== document.body && node !== document.documentElement) {
    if (node instanceof HTMLElement) {
      const overflow = getComputedStyle(node).overflowX;
      if (
        /(auto|scroll|overlay)/.test(overflow) &&
        node.scrollWidth - node.clientWidth > 0.5
      ) {
        return { el: node, rect: node.getBoundingClientRect() };
      }
    }
    node = node.parentElement;
  }
  return null;
}

function findScrollableY(start: Element | null): ScrollTarget | null {
  let node: Element | null = start;
  while (node && node !== document.body && node !== document.documentElement) {
    if (node instanceof HTMLElement) {
      const overflow = getComputedStyle(node).overflowY;
      if (
        /(auto|scroll|overlay)/.test(overflow) &&
        node.scrollHeight - node.clientHeight > 0.5
      ) {
        return { el: node, rect: node.getBoundingClientRect() };
      }
    }
    node = node.parentElement;
  }
  return null;
}

function ease(t: number): number {
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  return c * c;
}

// Returns intensity in [-1, 1]. Negative = scroll backward, positive = forward.
// Pointer past the edge clamps to max intensity (so dragging past the screen
// edge keeps scrolling at full speed instead of stopping).
function axisIntensity(pointer: number, start: number, end: number): number {
  const size = end - start;
  if (size <= 0) return 0;
  const edge = Math.min(EDGE_SIZE, size / 4);
  if (edge <= 0) return 0;
  if (pointer < start + edge) {
    const dist = Math.max(0, pointer - start);
    return -ease(1 - dist / edge);
  }
  if (pointer > end - edge) {
    const dist = Math.max(0, end - pointer);
    return ease(1 - dist / edge);
  }
  return 0;
}

function tick(timestamp: number) {
  if (!active) {
    rafId = null;
    lastTimestamp = 0;
    return;
  }
  const dt = lastTimestamp ? Math.min(64, timestamp - lastTimestamp) : 16;
  lastTimestamp = timestamp;
  rafId = requestAnimationFrame(tick);

  if (!havePointer) return;

  const elAtPoint = document.elementFromPoint(pointerX, pointerY);

  // X axis
  const tx = findScrollableX(elAtPoint);
  if (tx) {
    const intensity = axisIntensity(pointerX, tx.rect.left, tx.rect.right);
    if (Math.abs(intensity) >= MIN_INTENSITY) {
      const dir: -1 | 1 = intensity < 0 ? -1 : 1;
      if (canScrollX(tx.el, dir)) {
        tx.el.scrollLeft += intensity * MAX_SPEED * (dt / 1000);
      }
    }
  } else {
    const intensity = axisIntensity(pointerX, 0, window.innerWidth);
    if (Math.abs(intensity) >= MIN_INTENSITY) {
      const dir: -1 | 1 = intensity < 0 ? -1 : 1;
      if (windowCanScrollX(dir)) {
        window.scrollBy(intensity * MAX_SPEED * (dt / 1000), 0);
      }
    }
  }

  // Y axis
  const ty = findScrollableY(elAtPoint);
  if (ty) {
    const intensity = axisIntensity(pointerY, ty.rect.top, ty.rect.bottom);
    if (Math.abs(intensity) >= MIN_INTENSITY) {
      const dir: -1 | 1 = intensity < 0 ? -1 : 1;
      if (canScrollY(ty.el, dir)) {
        ty.el.scrollTop += intensity * MAX_SPEED * (dt / 1000);
      }
    }
  } else {
    const intensity = axisIntensity(pointerY, 0, window.innerHeight);
    if (Math.abs(intensity) >= MIN_INTENSITY) {
      const dir: -1 | 1 = intensity < 0 ? -1 : 1;
      if (windowCanScrollY(dir)) {
        window.scrollBy(0, intensity * MAX_SPEED * (dt / 1000));
      }
    }
  }
}

function start() {
  if (active) return;
  active = true;
  lastTimestamp = 0;
  if (rafId === null) rafId = requestAnimationFrame(tick);
}

function stop() {
  active = false;
  havePointer = false;
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  lastTimestamp = 0;
}

function updatePointer(e: DragEvent) {
  if (e.clientX === 0 && e.clientY === 0) return;
  pointerX = e.clientX;
  pointerY = e.clientY;
  havePointer = true;
}

function onDragStart(e: DragEvent) {
  updatePointer(e);
  start();
}

function onDragOver(e: DragEvent) {
  updatePointer(e);
}

function onDragEnd() {
  stop();
}

let installed = false;

export function installDragAutoScroll(): void {
  if (installed) return;
  installed = true;
  document.addEventListener('dragstart', onDragStart, true);
  document.addEventListener('dragover', onDragOver, true);
  document.addEventListener('dragend', onDragEnd, true);
  document.addEventListener('drop', onDragEnd, true);
  window.addEventListener('blur', onDragEnd);
}
