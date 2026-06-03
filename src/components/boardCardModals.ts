import { boardApi } from '../api';
import { itemStore } from '../state/itemStore';
import type { BoardCard, ChecklistItem, Item, Roadblock } from '../types';
import { addBonusPoints, getBonusPoints } from '../utils/bonusPoints';
import { relativeTime } from '../utils/time';
import { showToast } from './toast';

// Mirrors the Matrix steps modal palette so finish puffs feel consistent.
const PUFF_PALETTE = ['#22c55e', '#14b8a6', '#3b82f6', '#a855f7', '#f59e0b', '#ef4444'];

function genId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `bc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function activeRoadblockCountBoard(card: BoardCard): number {
  if (!card.roadblocks) return 0;
  return card.roadblocks.filter(
    (r) => !r.resolvedAt && (r.problem.trim() || r.solution.trim()),
  ).length;
}

function makeBlankRb(): Roadblock {
  return {
    id: genId(),
    problem: '',
    solution: '',
    createdAt: new Date().toISOString(),
  };
}

/** Same mental model as the Matrix item modal; persists on board cards only. */
export function openRoadblocksModalForBoardCard({
  card,
  linkedItem,
  onSaved,
}: {
  card: BoardCard;
  linkedItem?: Item;
  onSaved: () => Promise<void>;
}): void {
  let working: Roadblock[] =
    linkedItem != null
      ? [...(linkedItem.roadblocks ?? [])].map((r) => ({ ...r }))
      : [...(card.roadblocks ?? [])].map((r) => ({ ...r }));
  if (!working.length) working = [makeBlankRb()];

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay roadblocks-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.innerHTML = `
    <div class="modal modal-roadblocks" role="document">
      <header class="modal-header roadblocks-header">
        <div class="roadblocks-heading">
          <h2 id="roadblocks-title">What are the roadblocks?</h2>
          <p class="muted small roadblocks-sub">${escapeHtml(card.title)}</p>
        </div>
        <button class="modal-close" type="button" aria-label="Close">&times;</button>
      </header>
      <div class="modal-body roadblocks-body stack gap-sm">
        <p class="muted small roadblocks-intro">
          Left: what\u2019s blocking you. Right: one move past it.
        </p>
        <div class="roadblocks-list" id="roadblocks-list"></div>
        <div class="row gap-sm">
          <button type="button" class="ghost" id="roadblocks-add">+ Add another roadblock</button>
        </div>
      </div>
      <footer class="modal-footer row between gap-sm wrap">
        <span class="muted small" id="roadblocks-count"></span>
        <div class="row gap-sm">
          <button type="button" id="roadblocks-cancel">Cancel</button>
          <button type="button" class="primary" id="roadblocks-save">Save</button>
        </div>
      </footer>
    </div>
  `;

  document.body.appendChild(overlay);

  const listEl = overlay.querySelector<HTMLElement>('#roadblocks-list')!;
  const countEl = overlay.querySelector<HTMLElement>('#roadblocks-count')!;

  function createRow(rb: Roadblock, idx: number): HTMLElement {
    const row = document.createElement('div');
    row.className = 'roadblock-row';
    if (rb.resolvedAt) row.classList.add('is-resolved');
    row.dataset.rbId = rb.id;
    row.innerHTML = `
      <div class="roadblock-row-header">
        <span class="roadblock-index">#${idx + 1}</span>
        <span class="muted small roadblock-age" title="Added ${new Date(rb.createdAt).toLocaleString()}">Added ${escapeHtml(relativeTime(rb.createdAt))}</span>
        <div class="roadblock-row-actions">
          <button type="button" class="ghost small" data-action="toggle-resolved" title="${rb.resolvedAt ? 'Mark as still blocking' : 'Mark as resolved'}">
            ${rb.resolvedAt ? 'Reopen' : 'Mark resolved'}
          </button>
          <button type="button" class="ghost small danger" data-action="delete" title="Remove this roadblock">Remove</button>
        </div>
      </div>
      <div class="roadblock-row-grid">
        <label class="field">
          <span>The roadblock</span>
          <textarea
            data-field="problem"
            rows="3"
            placeholder="What\u2019s actually stopping progress?"
            ${rb.resolvedAt ? 'disabled' : ''}
          >${escapeHtml(rb.problem)}</textarea>
        </label>
        <label class="field">
          <span>How to get past it</span>
          <textarea
            data-field="solution"
            rows="3"
            placeholder="One small move you could do next."
            ${rb.resolvedAt ? 'disabled' : ''}
          >${escapeHtml(rb.solution)}</textarea>
        </label>
      </div>
    `;

    const problemEl = row.querySelector<HTMLTextAreaElement>('textarea[data-field="problem"]')!;
    const solutionEl = row.querySelector<HTMLTextAreaElement>('textarea[data-field="solution"]')!;
    problemEl.addEventListener('input', () => {
      rb.problem = problemEl.value;
    });
    solutionEl.addEventListener('input', () => {
      rb.solution = solutionEl.value;
    });

    row.querySelector<HTMLButtonElement>('[data-action="toggle-resolved"]')!.addEventListener('click', () => {
      rb.resolvedAt = rb.resolvedAt ? undefined : new Date().toISOString();
      renderRb();
    });
    row.querySelector<HTMLButtonElement>('[data-action="delete"]')!.addEventListener('click', () => {
      working = working.filter((r) => r.id !== rb.id);
      if (!working.length) working = [makeBlankRb()];
      renderRb();
    });

    return row;
  }

  function renderRb() {
    listEl.innerHTML = '';
    working.forEach((rb, idx) => listEl.appendChild(createRow(rb, idx)));
    const active = working.filter((r) => !r.resolvedAt && (r.problem.trim() || r.solution.trim())).length;
    const resolved = working.filter((r) => r.resolvedAt).length;
    countEl.textContent =
      active === 0 && resolved === 0
        ? 'No roadblocks yet.'
        : `${active} active${resolved ? ` \u00b7 ${resolved} resolved` : ''}`;
  }

  renderRb();

  requestAnimationFrame(() => {
    const firstEmpty =
      overlay.querySelector<HTMLTextAreaElement>('textarea[data-field="problem"]:not([disabled])');
    firstEmpty?.focus();
  });

  const close = () => {
    overlay.remove();
    document.removeEventListener('keydown', keyHandler);
  };
  const keyHandler = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  };
  document.addEventListener('keydown', keyHandler);

  overlay.querySelector('.modal-close')!.addEventListener('click', close);
  overlay.querySelector('#roadblocks-cancel')!.addEventListener('click', close);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
  });

  overlay.querySelector('#roadblocks-add')!.addEventListener('click', () => {
    working.push(makeBlankRb());
    renderRb();
    const rows = listEl.querySelectorAll<HTMLElement>('.roadblock-row');
    const last = rows[rows.length - 1];
    last?.querySelector<HTMLTextAreaElement>('textarea[data-field="problem"]')?.focus();
  });

  overlay.querySelector('#roadblocks-save')!.addEventListener('click', async () => {
    const cleaned = working
      .map((r) => ({
        ...r,
        problem: r.problem.trim(),
        solution: r.solution.trim(),
      }))
      .filter((r) => r.problem || r.solution || r.resolvedAt);

    if (linkedItem != null) {
      const next: Item = { ...linkedItem, roadblocks: cleaned };
      void itemStore.upsert(next);
    } else {
      // Board cards don't go through itemStore — boardApi has its own
      // cache (or rather doesn't), so leave this awaited until we have a
      // boardStore.
      await boardApi.patchCard(card.id, { roadblocks: cleaned.length ? cleaned : null });
    }
    close();
    void showToast({
      message: cleaned.length
        ? `Saved ${cleaned.length} roadblock${cleaned.length === 1 ? '' : 's'}.`
        : 'Cleared roadblocks.',
    });
    void onSaved();
  });
}

// Same _rewarded / _preexisting flag pattern as the Matrix stepsModal: keeps
// transient session state out of the persisted ChecklistItem so reopening
// the modal can't re-award old points.
type WorkingChecklistItem = ChecklistItem & {
  _rewarded?: boolean;
  _preexisting?: boolean;
};

function makeChecklistBlank(): WorkingChecklistItem {
  return {
    id: genId(),
    text: '',
    done: false,
    createdAt: new Date().toISOString(),
    _rewarded: false,
    _preexisting: false,
  };
}

/** Checklist = board-native steps; same win rules as Matrix breakdown. */
export function openChecklistModalForBoardCard({
  card,
  onSaved,
}: {
  card: BoardCard;
  onSaved: () => Promise<void>;
}): void {
  let working: WorkingChecklistItem[] = (card.checklist ?? []).map((c) => ({
    ...c,
    _rewarded: true,
    _preexisting: true,
  }));

  let sessionPoints = 0;
  const startingTotal = getBonusPoints();

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay steps-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.innerHTML = `
    <div class="modal modal-steps" role="document" aria-labelledby="board-checklist-title">
      <header class="modal-header steps-header">
        <div class="steps-heading">
          <p class="steps-eyebrow">Break it down</p>
          <h2 id="board-checklist-title" class="steps-title">${escapeHtml(card.title)}</h2>
        </div>
        <div class="steps-header-right">
          <div
            class="steps-points-chip"
            id="board-checklist-points-chip"
            title="Bonus points earned from breaking this card down and finishing checklist lines"
            aria-live="polite"
          >
            <span class="steps-points-icon" aria-hidden="true">\u2605</span>
            <span class="steps-points-value" id="board-checklist-points-value">${startingTotal}</span>
            <span class="steps-points-unit">pts</span>
            <span class="steps-points-delta" id="board-checklist-points-delta" aria-hidden="true"></span>
          </div>
          <button class="modal-close" type="button" aria-label="Close">&times;</button>
        </div>
      </header>
      <div class="modal-body steps-body">
        <p class="steps-intro">
          One short line per step. Each line you fill in earns a breakdown point; ticking one off earns a finish point.
        </p>
        <div class="steps-list-wrap">
          <div class="steps-list" id="board-checklist-list"></div>
          <button type="button" class="steps-add-btn" id="board-checklist-add">
            <span class="steps-add-plus" aria-hidden="true">+</span>
            <span>Add a line</span>
          </button>
        </div>
      </div>
      <footer class="modal-footer steps-footer">
        <div class="steps-footer-actions">
          <button type="button" id="board-checklist-cancel">Cancel</button>
          <button type="button" class="primary" id="board-checklist-save">Save</button>
        </div>
      </footer>
    </div>
  `;

  document.body.appendChild(overlay);
  const listEl = overlay.querySelector<HTMLElement>('#board-checklist-list')!;
  const pointsChip = overlay.querySelector<HTMLElement>('#board-checklist-points-chip')!;
  const pointsValue = overlay.querySelector<HTMLElement>('#board-checklist-points-value')!;
  const pointsDelta = overlay.querySelector<HTMLElement>('#board-checklist-points-delta')!;

  const awardPoints = (
    amount: number,
    opts: { row?: HTMLElement; label: string; kind: 'breakdown' | 'finish' },
  ) => {
    if (amount <= 0) return;
    sessionPoints += amount;
    const total = addBonusPoints(amount);
    pointsValue.textContent = String(total);
    pointsChip.classList.remove('is-bumping');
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

  function createRow(line: WorkingChecklistItem, idx: number): HTMLElement {
    const row = document.createElement('div');
    row.className = 'step-row';
    if (line.done) row.classList.add('is-done');
    row.dataset.lineId = line.id;
    row.innerHTML = `
      <span class="step-index" aria-hidden="true">${idx + 1}</span>
      <textarea
        data-field="text"
        rows="1"
        placeholder="Next small move\u2026"
      >${escapeHtml(line.text)}</textarea>
      <button
        type="button"
        class="step-finish-chip"
        data-field="done"
        aria-pressed="${line.done ? 'true' : 'false'}"
        title="${line.done ? 'Un-mark' : 'Mark done'}"
      >
        <span class="step-finish-check" aria-hidden="true">\u2713</span>
        <span class="step-finish-label">${line.done ? 'Done' : 'Finish'}</span>
      </button>
      <button type="button" class="step-remove" data-action="delete" title="Remove line (no points lost)" aria-label="Remove line">&times;</button>
    `;

    const textEl = row.querySelector<HTMLTextAreaElement>('textarea[data-field="text"]')!;
    const finishBtn = row.querySelector<HTMLButtonElement>('.step-finish-chip')!;
    const finishLabel = finishBtn.querySelector<HTMLElement>('.step-finish-label')!;

    const autoSize = () => {
      textEl.style.height = 'auto';
      textEl.style.height = `${textEl.scrollHeight}px`;
    };
    requestAnimationFrame(autoSize);
    textEl.addEventListener('input', () => {
      const prevEmpty = !line.text.trim();
      line.text = textEl.value;
      const nowFilled = !!line.text.trim();
      autoSize();
      if (prevEmpty && nowFilled && !line._rewarded && !line._preexisting) {
        line._rewarded = true;
        awardPoints(1, {
          row,
          label: 'Points for breaking it down!',
          kind: 'breakdown',
        });
      }
    });

    textEl.addEventListener('keydown', (event) => {
      if (event.isComposing) return;
      if (event.key === 'Enter' && !event.shiftKey && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        const idxNow = working.findIndex((l) => l.id === line.id);
        const blank = makeChecklistBlank();
        working.splice(idxNow + 1, 0, blank);
        renderCl();
        listEl
          .querySelector<HTMLElement>(`[data-line-id="${blank.id}"]`)
          ?.querySelector<HTMLTextAreaElement>('textarea[data-field="text"]')
          ?.focus();
      } else if (event.key === 'Backspace' && textEl.value === '' && working.length > 1) {
        event.preventDefault();
        const idxNow = working.findIndex((l) => l.id === line.id);
        const prev = working[idxNow - 1];
        working = working.filter((l) => l.id !== line.id);
        renderCl();
        if (prev) {
          listEl
            .querySelector<HTMLElement>(`[data-line-id="${prev.id}"]`)
            ?.querySelector<HTMLTextAreaElement>('textarea[data-field="text"]')
            ?.focus();
        }
      }
    });

    finishBtn.addEventListener('click', () => {
      const becoming = !line.done;
      line.done = becoming;
      line.completedAt = becoming ? new Date().toISOString() : undefined;
      row.classList.toggle('is-done', becoming);
      finishBtn.setAttribute('aria-pressed', becoming ? 'true' : 'false');
      finishLabel.textContent = becoming ? 'Done' : 'Finish';
      if (becoming) {
        awardPoints(1, { row, label: 'Step done!', kind: 'finish' });
      }
    });

    row.querySelector<HTMLButtonElement>('[data-action="delete"]')!.addEventListener('click', () => {
      working = working.filter((l) => l.id !== line.id);
      renderCl();
    });

    return row;
  }

  function renderCl() {
    if (!working.length) working = [makeChecklistBlank()];
    listEl.innerHTML = '';
    working.forEach((line, idx) => listEl.appendChild(createRow(line, idx)));
  }

  renderCl();

  const close = () => {
    overlay.remove();
    document.removeEventListener('keydown', keyHandler);
  };
  const keyHandler = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  };
  document.addEventListener('keydown', keyHandler);

  overlay.querySelector('.modal-close')!.addEventListener('click', close);
  overlay.querySelector('#board-checklist-cancel')!.addEventListener('click', close);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
  });

  overlay.querySelector('#board-checklist-add')!.addEventListener('click', () => {
    working.push(makeChecklistBlank());
    renderCl();
  });

  overlay.querySelector('#board-checklist-save')!.addEventListener('click', async () => {
    // Drop transient client-only flags before persisting.
    const cleaned: ChecklistItem[] = working
      .map((l) => ({
        id: l.id,
        text: l.text.trim(),
        done: l.done,
        createdAt: l.createdAt,
        ...(l.completedAt ? { completedAt: l.completedAt } : {}),
      }))
      .filter((l) => l.text || l.done);
    await boardApi.patchCard(card.id, { checklist: cleaned.length ? cleaned : null });
    close();
    const base = 'Checklist saved.';
    const msg =
      sessionPoints > 0
        ? `${base} +${sessionPoints} bonus point${sessionPoints === 1 ? '' : 's'}.`
        : base;
    await showToast({ message: msg });
    await onSaved();
  });
}

// Small "+N Label" bubble matching the Matrix stepsModal flyout. Kept inline
// here (rather than imported) so the two modals can drift independently if
// the visual treatment ever needs to diverge \u2014 the helpers themselves are
// tiny and the styles are already shared CSS classes.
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
