// "Log a win" chip — a small pill button used in view headers (Matrix, Boards,
// Raw List, Today, Wins) that lets the user record a task they finished but
// never actually captured in the planner. Creates a finished Item on the spot
// so the Wins ledger picks it up automatically (capture + finish points), then
// fires the same celebration overlay used by the regular Finish button.
//
// The popover anchored to the chip keeps friction near zero: type a title,
// hit Enter. Importance / difficulty sliders are tucked behind a small
// disclosure so a true "quick win" stays one input + one keypress, but power
// users can still earn the same points a rated finish would pay out.
//
// Undo is honest — clicking Undo on the celebration deletes the item we just
// created so capture *and* finish points both reverse together.

import { itemStore } from '../state/itemStore';
import { showCelebration } from './celebration';
import { showToast } from './toast';
import { pointsForFinish } from '../utils/points';

export type LogWinChipOptions = {
  // Called after a win is logged (or undone) so the host view can re-render
  // its lists / summary cards / counts.
  onLogged: () => void | Promise<void>;
  // Optional CSS class to layer on top of the base chip styling (e.g. for
  // header-specific positioning tweaks).
  extraClass?: string;
  // Customize the label and tooltip for context-specific framing — Boards
  // calls it "Log a quick win", Wins calls it the same. Defaults to a
  // friendly default that reads everywhere.
  label?: string;
  title?: string;
};

const DEFAULT_LABEL = 'Log a win';
const DEFAULT_TITLE = 'Already finished something that wasn’t on the list? Log it and get the points.';

export function createLogWinChip(options: LogWinChipOptions): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `log-win-chip${options.extraClass ? ` ${options.extraClass}` : ''}`;
  btn.title = options.title ?? DEFAULT_TITLE;
  btn.setAttribute('aria-label', options.title ?? DEFAULT_TITLE);
  btn.innerHTML = `
    <span class="log-win-chip-icon" aria-hidden="true">
      <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor"
           stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M8 3v10"/>
        <path d="M3 8h10"/>
      </svg>
    </span>
    <span class="log-win-chip-label">${escapeHtml(options.label ?? DEFAULT_LABEL)}</span>
    <span class="log-win-chip-spark" aria-hidden="true">✨</span>
  `;
  btn.addEventListener('click', () => {
    openLogWinPopover(btn, options.onLogged);
  });
  return btn;
}

// Anchor a popover under the chip so the entire flow happens close to where
// the user's eyes already are. Closes on outside click, Escape, Cancel,
// successful submit, or viewport resize.
function openLogWinPopover(
  anchor: HTMLElement,
  onLogged: () => void | Promise<void>,
): void {
  document.querySelectorAll('.log-win-popover').forEach((el) => el.remove());
  if (anchor.dataset.popoverOpen === 'true') return;
  anchor.dataset.popoverOpen = 'true';

  const pop = document.createElement('div');
  pop.className = 'log-win-popover';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', 'Log a quick win');
  pop.innerHTML = `
    <div class="log-win-popover-head">
      <span class="log-win-popover-title">Log a quick win</span>
      <span class="log-win-popover-sub muted small">Tap <strong>Log win</strong> to bank a point. Add a note or rating if you want.</span>
    </div>
    <form class="log-win-popover-form" data-role="log-win-form">
      <button type="submit" class="primary log-win-submit" data-role="submit">
        <span aria-hidden="true">✨</span>
        <span>Log win</span>
      </button>
      <label class="log-win-field">
        <span class="sr-only">What did you finish? (optional)</span>
        <input
          type="text"
          class="log-win-input"
          data-role="title"
          autocomplete="off"
          spellcheck="true"
          maxlength="200"
          placeholder="What did you finish? (optional)"
        />
      </label>
      <button type="button" class="log-win-disclose" data-role="toggle-points"
        aria-expanded="false" aria-controls="log-win-points">
        <span class="log-win-disclose-chev" aria-hidden="true">›</span>
        <span>Was it a big one? Rate it</span>
      </button>
      <div class="log-win-points" id="log-win-points" data-open="false" hidden>
        <div class="log-win-slider-row" data-slot="importance">
          <span class="log-win-slider-label">Importance</span>
          <input type="range" min="1" max="10" step="1" value="5" data-score="importance"
                 class="log-win-slider" aria-label="Importance, 1 to 10" />
          <span class="log-win-slider-value" data-score-num="importance">—</span>
        </div>
        <div class="log-win-slider-row" data-slot="difficulty">
          <span class="log-win-slider-label">Difficulty</span>
          <input type="range" min="1" max="10" step="1" value="5" data-score="difficulty"
                 class="log-win-slider" aria-label="Difficulty, 1 to 10" />
          <span class="log-win-slider-value" data-score-num="difficulty">—</span>
        </div>
        <p class="log-win-points-hint muted small">
          Touch either slider to add weight — importance + difficulty stack onto the finish points.
        </p>
      </div>
      <div class="log-win-popover-foot">
        <button type="button" class="log-win-cancel" data-role="cancel">Cancel</button>
      </div>
    </form>
  `;
  document.body.appendChild(pop);
  positionPopover(pop, anchor);

  const input = pop.querySelector<HTMLInputElement>('[data-role="title"]')!;
  const form = pop.querySelector<HTMLFormElement>('[data-role="log-win-form"]')!;
  const cancel = pop.querySelector<HTMLButtonElement>('[data-role="cancel"]')!;
  const submit = pop.querySelector<HTMLButtonElement>('[data-role="submit"]')!;
  const toggle = pop.querySelector<HTMLButtonElement>('[data-role="toggle-points"]')!;
  const pointsRegion = pop.querySelector<HTMLElement>('#log-win-points')!;

  // Sliders default to "not set" — the same way the rest of the app treats
  // unrated scores (1 point of finish credit until you actually rate it).
  type SliderState = {
    slider: HTMLInputElement;
    valueEl: HTMLElement;
    set: boolean;
  };
  const sliders: Record<'importance' | 'difficulty', SliderState> = {
    importance: {
      slider: pop.querySelector<HTMLInputElement>('input[data-score="importance"]')!,
      valueEl: pop.querySelector<HTMLElement>('[data-score-num="importance"]')!,
      set: false,
    },
    difficulty: {
      slider: pop.querySelector<HTMLInputElement>('input[data-score="difficulty"]')!,
      valueEl: pop.querySelector<HTMLElement>('[data-score-num="difficulty"]')!,
      set: false,
    },
  };

  const wireSlider = (key: 'importance' | 'difficulty') => {
    const state = sliders[key];
    state.slider.addEventListener('input', () => {
      state.set = true;
      state.valueEl.textContent = state.slider.value;
      state.valueEl.classList.add('is-set');
    });
  };
  wireSlider('importance');
  wireSlider('difficulty');

  toggle.addEventListener('click', () => {
    const isOpen = pointsRegion.dataset.open === 'true';
    pointsRegion.dataset.open = isOpen ? 'false' : 'true';
    pointsRegion.hidden = isOpen;
    toggle.setAttribute('aria-expanded', isOpen ? 'false' : 'true');
    if (!isOpen) {
      // Reposition once the disclosure expands so the popover doesn't fall
      // off-screen on a tight viewport.
      requestAnimationFrame(() => positionPopover(pop, anchor));
    }
  });

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    delete anchor.dataset.popoverOpen;
    pop.remove();
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('pointerdown', onDocPointer, true);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('scroll', onResize, true);
  };
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') {
      ev.stopPropagation();
      close();
    }
  };
  const onDocPointer = (ev: PointerEvent) => {
    const t = ev.target as Node | null;
    if (!t) return;
    if (pop.contains(t) || anchor.contains(t)) return;
    close();
  };
  const onResize = () => positionPopover(pop, anchor);
  document.addEventListener('keydown', onKey, true);
  setTimeout(() => document.addEventListener('pointerdown', onDocPointer, true), 0);
  window.addEventListener('resize', onResize);
  window.addEventListener('scroll', onResize, true);

  cancel.addEventListener('click', close);

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    // Title is optional. If the user just hits "Log win" without typing,
    // we still create an item so the Wins ledger has a row to attach
    // points to — labelled generically so it's recognisable in the list.
    const typed = input.value.trim();
    const title = typed || 'Quick win';
    const importance = sliders.importance.set ? num(sliders.importance.slider.value) : undefined;
    const difficulty = sliders.difficulty.set ? num(sliders.difficulty.slider.value) : undefined;

    submit.disabled = true;
    input.disabled = true;
    try {
      const now = new Date().toISOString();
      const created = await itemStore.create({
        title,
        kind: 'task',
        status: 'done',
        completedAt: now,
        importanceScore: importance,
        difficultyScore: difficulty,
      });
      // Show only the finish-points number in the celebration. The user
      // doesn't want the "capture" framing surfaced anywhere — both still
      // roll into the Wins chart, they just don't see it broken out here.
      const finishPts = pointsForFinish({
        importanceScore: importance,
        difficultyScore: difficulty,
      });
      close();
      // Fire the celebration and the view refresh in parallel. The view
      // re-render is the slow part (it re-fetches every item from the
      // server), and awaiting it before showing the confetti made the
      // whole interaction feel sluggish. The celebration is pointer-
      // events:none so the user can keep clicking during the refresh.
      void Promise.resolve(onLogged());
      void showCelebration({
        points: finishPts,
        message: typed
          ? `Logged “${truncate(typed, 60)}”. See it in the Wins tab.`
          : 'Logged a win. See it in the Wins tab.',
        actionLabel: 'Undo',
        onAction: () => {
          // Fire-and-forget — store reverts on failure and we toast above.
          void itemStore.remove(created.id);
          void Promise.resolve(onLogged());
          void showToast({ message: 'Undid the win.' });
        },
      });
    } catch {
      submit.disabled = false;
      input.disabled = false;
      await showToast({ message: 'Could not log that win. Try again.' });
    }
  });

  // Defer focus to next frame so the popover transition can settle without
  // a focus jump fighting it on Safari.
  requestAnimationFrame(() => input.focus());
}

// Position the popover against the chip, preferring below but flipping above
// if it would overflow. Constrains horizontally so the right edge never falls
// off-screen on narrow viewports.
function positionPopover(pop: HTMLElement, anchor: HTMLElement): void {
  const rect = anchor.getBoundingClientRect();
  pop.style.position = 'fixed';
  pop.style.visibility = 'hidden';
  // Default width is set in CSS but we still measure to flip vertically.
  requestAnimationFrame(() => {
    const pw = pop.offsetWidth;
    const ph = pop.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const gap = 8;

    let top = rect.bottom + gap;
    if (top + ph > vh - 8) {
      const above = rect.top - ph - gap;
      if (above >= 8) top = above;
      else top = Math.max(8, vh - ph - 8);
    }

    // Align the popover's right edge with the chip when there's room; otherwise
    // snap to the viewport edge with an 8px margin.
    let left = rect.right - pw;
    if (left < 8) left = 8;
    if (left + pw > vw - 8) left = vw - pw - 8;

    pop.style.top = `${top}px`;
    pop.style.left = `${left}px`;
    pop.style.visibility = 'visible';
  });
}

function num(value: string): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 1;
  return Math.max(1, Math.min(10, Math.round(n)));
}

function truncate(s: string, n: number): string {
  if (s.length <= n) return s;
  return s.slice(0, n - 1) + '…';
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
