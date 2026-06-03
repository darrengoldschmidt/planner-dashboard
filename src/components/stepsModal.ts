import { itemStore } from '../state/itemStore';
import type { Item, Step } from '../types';
import { showToast } from './toast';
import { addBonusPoints, getBonusPoints } from '../utils/bonusPoints';
import { mountCoachPanel } from './coachPanel';

type StepsModalOptions = {
  item: Item;
  onSaved: () => Promise<void>;
};

// Client-only flags on each working step. Kept out of the persisted Step
// shape so reopening the modal doesn't re-award old rewards.
type WorkingStep = Step & {
  /** True once we've already paid the +1 "breaking it down" bonus for this
   *  step in this session — prevents farming points by retyping the text. */
  _rewarded?: boolean;
  /** True for steps that existed on the Item before the modal opened. They
   *  were presumably rewarded the first time they were created, so we skip
   *  awarding breakdown points for them on this session. */
  _preexisting?: boolean;
};

function genId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `step_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function makeBlank(): WorkingStep {
  return {
    id: genId(),
    text: '',
    done: false,
    createdAt: new Date().toISOString(),
    _rewarded: false,
    _preexisting: false,
  };
}

// Small palette used by the row-level confetti puff so it reads as celebratory
// without dragging in the full-screen celebration.
const PUFF_PALETTE = ['#22c55e', '#14b8a6', '#3b82f6', '#a855f7', '#f59e0b', '#ef4444'];

/**
 * "Break it down" modal — captures the very next action plus a short
 * follow-on plan. Gamified: filling in a step pays out a small "breaking it
 * down" bonus, and marking a step finished fires a confetti puff + points.
 * Deleting a step is always free (no reward either direction), so users can
 * prune freely without feeling penalised.
 */
export function openStepsModal({ item, onSaved }: StepsModalOptions): void {
  let nextAction = item.nextAction ?? '';
  let working: WorkingStep[] = (item.steps ?? []).map((s) => ({
    ...s,
    _rewarded: true, // already saved → treat as already paid out
    _preexisting: true,
  }));

  // Points earned in this specific modal session. Separate from the
  // persistent total so the header chip can animate the delta.
  let sessionPoints = 0;
  const startingTotal = getBonusPoints();

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay steps-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.innerHTML = `
    <div class="modal modal-steps" role="document" aria-labelledby="steps-title">
      <header class="modal-header steps-header">
        <div class="steps-heading">
          <p class="steps-eyebrow">Break it down</p>
          <h2 id="steps-title" class="steps-title">${escapeHtml(item.title)}</h2>
        </div>
        <div class="steps-header-right">
          <button
            type="button"
            class="steps-coach-toggle"
            id="steps-coach-toggle"
            aria-pressed="false"
            title="Open the Break-it-down coach \u2014 a friendly chat that helps you turn this task into small moves"
          >
            <span class="steps-coach-toggle-icon" aria-hidden="true">\u{1F4AC}</span>
            <span class="steps-coach-toggle-label">Chat with coach</span>
          </button>
          <div
            class="steps-points-chip"
            id="steps-points-chip"
            title="Bonus points earned from breaking tasks down and finishing steps"
            aria-live="polite"
          >
            <span class="steps-points-icon" aria-hidden="true">\u2605</span>
            <span class="steps-points-value" id="steps-points-value">${startingTotal}</span>
            <span class="steps-points-unit">pts</span>
            <span class="steps-points-delta" id="steps-points-delta" aria-hidden="true"></span>
          </div>
          <button class="modal-close" type="button" aria-label="Close">&times;</button>
        </div>
      </header>
      <div class="modal-body steps-body">
        <div class="steps-layout">
          <div class="steps-layout-main">
            <p class="steps-intro">
              Name the one move you can do next, then sketch what comes after.
              Small, concrete actions are much easier to start.
            </p>

            <section class="steps-section">
              <div class="steps-section-head">
                <span class="steps-chip">1</span>
                <div>
                  <h3 class="steps-section-title">The very next move</h3>
                  <p class="steps-section-hint">One tiny, concrete action you could start right now.</p>
                </div>
              </div>
              <div class="steps-next-wrap">
                <input
                  type="text"
                  id="steps-next-action"
                  class="steps-next-input"
                  value="${escapeAttr(nextAction)}"
                  placeholder='e.g. "Email prof for extension" or "Open the doc and write intro"'
                  autocomplete="off"
                />
              </div>
            </section>

            <section class="steps-section">
              <div class="steps-section-head">
                <span class="steps-chip">2</span>
                <div>
                  <h3 class="steps-section-title">Then what?</h3>
                  <p class="steps-section-hint">Rough it out \u2014 one short action per line. Each step you fill in earns a point.</p>
                </div>
              </div>
              <div class="steps-list-wrap">
                <div class="steps-list" id="steps-list"></div>
                <div class="steps-empty" id="steps-empty" hidden>
                  <p class="steps-empty-title">No follow-on steps yet</p>
                  <p class="steps-empty-hint">Jot down 2\u20134 moves you\u2019ll likely take after the first. Future-you will thank you.</p>
                </div>
                <button type="button" class="steps-add-btn" id="steps-add">
                  <span class="steps-add-plus" aria-hidden="true">+</span>
                  <span>Add a step</span>
                  <kbd class="steps-kbd" aria-hidden="true">Enter</kbd>
                </button>
              </div>
            </section>
          </div>
          <aside class="steps-layout-coach" id="steps-coach-host" hidden></aside>
        </div>
      </div>
      <footer class="modal-footer steps-footer">
        <div class="steps-progress" id="steps-progress" hidden>
          <div class="steps-progress-bar"><div class="steps-progress-fill" id="steps-progress-fill"></div></div>
          <span class="steps-progress-text" id="steps-progress-text"></span>
        </div>
        <div class="steps-footer-actions">
          <button type="button" id="steps-cancel">Cancel</button>
          <button type="button" class="primary" id="steps-save">Save plan</button>
        </div>
      </footer>
    </div>
  `;

  document.body.appendChild(overlay);

  const listEl = overlay.querySelector<HTMLElement>('#steps-list')!;
  const emptyEl = overlay.querySelector<HTMLElement>('#steps-empty')!;
  const progressEl = overlay.querySelector<HTMLElement>('#steps-progress')!;
  const progressFill = overlay.querySelector<HTMLElement>('#steps-progress-fill')!;
  const progressText = overlay.querySelector<HTMLElement>('#steps-progress-text')!;
  const nextInput = overlay.querySelector<HTMLInputElement>('#steps-next-action')!;
  const pointsChip = overlay.querySelector<HTMLElement>('#steps-points-chip')!;
  const pointsValue = overlay.querySelector<HTMLElement>('#steps-points-value')!;
  const pointsDelta = overlay.querySelector<HTMLElement>('#steps-points-delta')!;

  nextInput.addEventListener('input', () => {
    nextAction = nextInput.value;
  });

  const clearStepDropIndicators = () => {
    listEl
      .querySelectorAll('.is-step-drop-before')
      .forEach((el) => el.classList.remove('is-step-drop-before'));
    listEl.classList.remove('is-step-drop-end');
  };

  // Find the row whose vertical midpoint is below the cursor; null means
  // "drop after the last row." Excludes the row currently being dragged.
  const findStepDropTarget = (clientY: number): HTMLElement | null => {
    const rows = [
      ...listEl.querySelectorAll<HTMLElement>('.step-row:not(.is-dragging)'),
    ];
    for (const r of rows) {
      const rect = r.getBoundingClientRect();
      if (clientY < rect.top + rect.height / 2) return r;
    }
    return null;
  };

  listEl.addEventListener('dragover', (event) => {
    if (!event.dataTransfer?.types.includes('application/x-planner-step')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const target = findStepDropTarget(event.clientY);
    clearStepDropIndicators();
    if (target) target.classList.add('is-step-drop-before');
    else listEl.classList.add('is-step-drop-end');
  });

  listEl.addEventListener('dragleave', (event) => {
    // Only clear when the cursor truly leaves the list, not when crossing
    // between child rows.
    const next = event.relatedTarget as Node | null;
    if (!next || !listEl.contains(next)) clearStepDropIndicators();
  });

  listEl.addEventListener('drop', (event) => {
    const draggedId = event.dataTransfer?.getData('application/x-planner-step');
    if (!draggedId) return;
    event.preventDefault();
    const target = findStepDropTarget(event.clientY);
    clearStepDropIndicators();
    const fromIdx = working.findIndex((s) => s.id === draggedId);
    if (fromIdx === -1) return;
    const [moved] = working.splice(fromIdx, 1);
    if (!target) {
      working.push(moved);
    } else {
      const targetId = target.dataset.stepId;
      const toIdx = working.findIndex((s) => s.id === targetId);
      if (toIdx === -1) working.push(moved);
      else working.splice(toIdx, 0, moved);
    }
    render();
  });

  // Award `amount` points, persist them, and animate the chip so the user
  // feels the change. `label` is optional copy shown in the floating flyout
  // next to `row` (if provided). Leaving `row` undefined just animates the
  // chip without a spatial flyout.
  const awardPoints = (
    amount: number,
    opts: { row?: HTMLElement; label: string; kind: 'breakdown' | 'finish' },
  ) => {
    if (amount <= 0) return;
    sessionPoints += amount;
    const total = addBonusPoints(amount);
    pointsValue.textContent = String(total);
    pointsChip.classList.remove('is-bumping');
    // Force reflow so re-adding the class restarts the animation.
    void pointsChip.offsetWidth;
    pointsChip.classList.add('is-bumping');

    pointsDelta.textContent = `+${amount}`;
    pointsDelta.classList.remove('is-showing');
    void pointsDelta.offsetWidth;
    pointsDelta.classList.add('is-showing');
    window.setTimeout(() => pointsDelta.classList.remove('is-showing'), 1200);

    if (opts.row) {
      spawnFlyout(opts.row, amount, opts.label, opts.kind);
      if (opts.kind === 'finish') spawnRowPuff(opts.row);
    }
  };

  const updateProgress = () => {
    const total = working.filter((s) => s.text.trim() || s.done).length;
    const done = working.filter((s) => s.done && (s.text.trim() || s.done)).length;
    if (total === 0) {
      progressEl.hidden = true;
      return;
    }
    progressEl.hidden = false;
    const pct = total === 0 ? 0 : Math.round((done / total) * 100);
    progressFill.style.width = `${pct}%`;
    progressText.textContent = done === 0
      ? `${total} step${total === 1 ? '' : 's'} planned`
      : `${done} of ${total} done`;
  };

  const render = () => {
    listEl.innerHTML = '';
    working.forEach((step, idx) => listEl.appendChild(createRow(step, idx)));
    emptyEl.hidden = working.length > 0;
    updateProgress();
  };

  const focusRow = (stepId: string) => {
    const row = listEl.querySelector<HTMLElement>(`[data-step-id="${stepId}"]`);
    row?.querySelector<HTMLTextAreaElement>('textarea[data-field="text"]')?.focus();
  };

  const addStepAfter = (afterId?: string): string => {
    const blank = makeBlank();
    if (!afterId) {
      working.push(blank);
    } else {
      const idx = working.findIndex((s) => s.id === afterId);
      if (idx === -1) working.push(blank);
      else working.splice(idx + 1, 0, blank);
    }
    render();
    focusRow(blank.id);
    return blank.id;
  };

  const createRow = (step: WorkingStep, idx: number): HTMLElement => {
    const row = document.createElement('div');
    row.className = 'step-row';
    if (step.done) row.classList.add('is-done');
    row.dataset.stepId = step.id;
    row.innerHTML = `
      <button
        type="button"
        class="step-drag-handle"
        draggable="true"
        tabindex="-1"
        aria-label="Drag to reorder step"
        title="Drag to reorder"
      >
        <span aria-hidden="true">\u22ee\u22ee</span>
      </button>
      <span class="step-index" aria-hidden="true">${idx + 1}</span>
      <textarea
        data-field="text"
        rows="1"
        placeholder="What happens after step ${idx}?"
      >${escapeHtml(step.text)}</textarea>
      <button
        type="button"
        class="step-finish-chip"
        data-field="done"
        aria-pressed="${step.done ? 'true' : 'false'}"
        title="${step.done ? 'Un-mark as finished' : 'Mark this step finished'}"
      >
        <span class="step-finish-check" aria-hidden="true">\u2713</span>
        <span class="step-finish-label">${step.done ? 'Finished' : 'Finish'}</span>
      </button>
      <button type="button" class="step-remove" data-action="delete" title="Remove this step (no points lost)" aria-label="Remove step">&times;</button>
    `;

    const dragHandle = row.querySelector<HTMLButtonElement>('.step-drag-handle')!;
    dragHandle.addEventListener('dragstart', (event) => {
      if (!event.dataTransfer) return;
      event.dataTransfer.setData('application/x-planner-step', step.id);
      event.dataTransfer.effectAllowed = 'move';
      const rect = row.getBoundingClientRect();
      event.dataTransfer.setDragImage(row, event.clientX - rect.left, event.clientY - rect.top);
      // Defer the fade so the drag-image snapshot captures the un-faded row.
      requestAnimationFrame(() => row.classList.add('is-dragging'));
    });
    dragHandle.addEventListener('dragend', () => {
      row.classList.remove('is-dragging');
      clearStepDropIndicators();
    });

    const textEl = row.querySelector<HTMLTextAreaElement>('textarea[data-field="text"]')!;
    const finishBtn = row.querySelector<HTMLButtonElement>('.step-finish-chip')!;
    const finishLabel = finishBtn.querySelector<HTMLElement>('.step-finish-label')!;

    const autoSize = () => {
      textEl.style.height = 'auto';
      textEl.style.height = `${textEl.scrollHeight}px`;
    };
    requestAnimationFrame(autoSize);
    textEl.addEventListener('input', () => {
      const prevEmpty = !step.text.trim();
      step.text = textEl.value;
      const nowFilled = !!step.text.trim();
      autoSize();
      updateProgress();
      // Pay out the breakdown bonus the first time a step's text goes from
      // empty → non-empty in this session. Skip pre-existing steps (they
      // were presumably already rewarded when first created).
      if (prevEmpty && nowFilled && !step._rewarded && !step._preexisting) {
        step._rewarded = true;
        awardPoints(1, {
          row,
          label: 'Points for breaking it down!',
          kind: 'breakdown',
        });
      }
    });

    textEl.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        addStepAfter(step.id);
      } else if (event.key === 'Backspace' && textEl.value === '' && working.length > 1) {
        event.preventDefault();
        const idxNow = working.findIndex((s) => s.id === step.id);
        const prev = working[idxNow - 1];
        working = working.filter((s) => s.id !== step.id);
        render();
        if (prev) focusRow(prev.id);
      }
    });

    finishBtn.addEventListener('click', () => {
      const becomingDone = !step.done;
      step.done = becomingDone;
      step.completedAt = becomingDone ? new Date().toISOString() : undefined;
      row.classList.toggle('is-done', becomingDone);
      finishBtn.setAttribute('aria-pressed', becomingDone ? 'true' : 'false');
      finishBtn.title = becomingDone ? 'Un-mark as finished' : 'Mark this step finished';
      finishLabel.textContent = becomingDone ? 'Finished' : 'Finish';
      updateProgress();
      if (becomingDone) {
        awardPoints(1, { row, label: 'Step done!', kind: 'finish' });
      }
    });

    row.querySelector<HTMLButtonElement>('[data-action="delete"]')!.addEventListener('click', () => {
      // Deletion is always free — no points awarded, none reclaimed. This
      // lets people prune a plan without guilt.
      working = working.filter((s) => s.id !== step.id);
      render();
    });

    return row;
  };

  render();

  requestAnimationFrame(() => {
    nextInput.focus();
    nextInput.select();
  });

  // ---- Coach panel (lazy-mounted on first toggle) -----------------------
  const modalEl = overlay.querySelector<HTMLElement>('.modal-steps')!;
  const coachHost = overlay.querySelector<HTMLElement>('#steps-coach-host')!;
  const coachToggle = overlay.querySelector<HTMLButtonElement>('#steps-coach-toggle')!;
  const coachToggleLabel = coachToggle.querySelector<HTMLElement>('.steps-coach-toggle-label')!;
  let coachHandle: { dispose: () => void } | null = null;

  // Pushes coach-suggested steps into the working list and awards the
  // breakdown bonus once per accepted step (matches what the user gets for
  // typing one in themselves — accepting a coach idea is just as much "you
  // did the work of breaking it down").
  const addCoachSteps = (texts: string[]) => {
    let added = 0;
    for (const raw of texts) {
      const text = raw.trim();
      if (!text) continue;
      working.push({
        id: genId(),
        text,
        done: false,
        createdAt: new Date().toISOString(),
        // Mark rewarded so the textarea-input handler doesn't double-pay
        // when this step's text moves "empty → non-empty" on first render.
        _rewarded: true,
        _preexisting: false,
      });
      added++;
    }
    if (added === 0) return;
    awardPoints(added, {
      label: added === 1 ? 'Coach step added!' : `+${added} coach steps`,
      kind: 'breakdown',
    });
    render();
  };

  const setCoachOpen = (open: boolean) => {
    if (open) {
      coachHost.hidden = false;
      modalEl.classList.add('is-coach-open');
      coachToggle.setAttribute('aria-pressed', 'true');
      coachToggleLabel.textContent = 'Hide coach';
      if (!coachHandle) {
        coachHandle = mountCoachPanel(coachHost, {
          getContext: () => ({
            item,
            currentSteps: working
              .filter((s) => s.text.trim() || s.done)
              .map((s) => ({ text: s.text, done: s.done })),
            nextAction,
          }),
          onAddSteps: addCoachSteps,
        });
      }
    } else {
      coachHost.hidden = true;
      modalEl.classList.remove('is-coach-open');
      coachToggle.setAttribute('aria-pressed', 'false');
      coachToggleLabel.textContent = 'Chat with coach';
    }
  };

  coachToggle.addEventListener('click', () => {
    const open = coachToggle.getAttribute('aria-pressed') === 'true';
    setCoachOpen(!open);
  });

  const close = () => {
    coachHandle?.dispose();
    coachHandle = null;
    overlay.remove();
    document.removeEventListener('keydown', keyHandler);
  };

  const save = async () => {
    // Drop transient client-only flags before persisting.
    const cleaned: Step[] = working
      .map((s) => ({
        id: s.id,
        text: s.text.trim(),
        done: s.done,
        createdAt: s.createdAt,
        ...(s.completedAt ? { completedAt: s.completedAt } : {}),
      }))
      .filter((s) => s.text || s.done);

    const next: Item = {
      ...item,
      nextAction: nextAction.trim(),
      steps: cleaned,
    };
    void itemStore.upsert(next);
    close();
    const base =
      cleaned.length === 0
        ? nextAction.trim()
          ? 'Next step saved.'
          : 'Cleared next step.'
        : `Saved next step + ${cleaned.length} step${cleaned.length === 1 ? '' : 's'}.`;
    const msg =
      sessionPoints > 0
        ? `${base} +${sessionPoints} bonus point${sessionPoints === 1 ? '' : 's'}.`
        : base;
    void showToast({ message: msg });
    void onSaved();
  };

  const keyHandler = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      void save();
    }
  };
  document.addEventListener('keydown', keyHandler);

  nextInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (working.length === 0) addStepAfter();
      else focusRow(working[0].id);
    }
  });

  overlay.querySelector('.modal-close')!.addEventListener('click', close);
  overlay.querySelector('#steps-cancel')!.addEventListener('click', close);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
  });

  overlay.querySelector('#steps-add')!.addEventListener('click', () => {
    addStepAfter();
  });

  overlay.querySelector('#steps-save')!.addEventListener('click', () => {
    void save();
  });
}

/** Number of remaining (not-done) follow-on steps, for card badges. */
export function pendingStepCount(item: Item): number {
  if (!item.steps) return 0;
  return item.steps.filter((s) => !s.done && s.text.trim()).length;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeAttr(value: string): string {
  return escapeHtml(value);
}

// A small "+N Label" bubble that floats up from the step row and fades. Used
// for per-step rewards so the reinforcement lands right where the user's eye
// already is, rather than in some far corner of the screen.
function spawnFlyout(
  row: HTMLElement,
  amount: number,
  label: string,
  kind: 'breakdown' | 'finish',
): void {
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const flyout = document.createElement('div');
  flyout.className = `step-points-flyout step-points-flyout-${kind}`;
  flyout.setAttribute('aria-hidden', 'true');
  flyout.innerHTML = `
    <span class="step-points-flyout-amount">+${amount}</span>
    <span class="step-points-flyout-label">${escapeHtml(label)}</span>
  `;
  row.appendChild(flyout);
  if (reduceMotion) {
    window.setTimeout(() => flyout.remove(), 800);
    return;
  }
  requestAnimationFrame(() => flyout.classList.add('is-floating'));
  window.setTimeout(() => flyout.remove(), 1600);
}

// A tiny confetti burst confined to the step row. We generate a handful of
// colored dots and let CSS animate them outward. Intentionally smaller than
// the full-screen celebration so rapid-fire finishes don't overwhelm the UI.
function spawnRowPuff(row: HTMLElement): void {
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduceMotion) return;
  const layer = document.createElement('div');
  layer.className = 'step-puff-layer';
  layer.setAttribute('aria-hidden', 'true');
  const count = 10;
  for (let i = 0; i < count; i++) {
    const piece = document.createElement('span');
    piece.className = 'step-puff-piece';
    const angle = (360 / count) * i + Math.random() * 24 - 12;
    const distance = 34 + Math.random() * 28;
    const delay = Math.random() * 80;
    const duration = 650 + Math.random() * 350;
    const size = 4 + Math.random() * 4;
    piece.style.setProperty('--angle', `${angle}deg`);
    piece.style.setProperty('--distance', `${distance}px`);
    piece.style.animationDelay = `${delay}ms`;
    piece.style.animationDuration = `${duration}ms`;
    piece.style.background = PUFF_PALETTE[i % PUFF_PALETTE.length];
    piece.style.width = `${size}px`;
    piece.style.height = `${size}px`;
    layer.appendChild(piece);
  }
  row.appendChild(layer);
  window.setTimeout(() => layer.remove(), 1100);
}
