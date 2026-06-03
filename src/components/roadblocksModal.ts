import { itemStore } from '../state/itemStore';
import type { Item, Roadblock } from '../types';
import { relativeTime } from '../utils/time';
import { showToast } from './toast';

type RoadblocksModalOptions = {
  item: Item;
  onSaved: () => Promise<void>;
};

function genId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `rb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function makeBlank(): Roadblock {
  return {
    id: genId(),
    problem: '',
    solution: '',
    createdAt: new Date().toISOString(),
  };
}

/**
 * Opens the "roadblocks" modal for an item. The user can brainstorm blockers
 * on the left and solutions on the right, add as many rows as they need,
 * delete them, and mark individual roadblocks as resolved.
 *
 * State is kept in a local working copy and only persisted on Save so Cancel
 * is truly non-destructive.
 */
export function openRoadblocksModal({ item, onSaved }: RoadblocksModalOptions): void {
  let working: Roadblock[] = (item.roadblocks ?? []).map((r) => ({ ...r }));
  if (!working.length) working = [makeBlank()];

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay roadblocks-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.innerHTML = `
    <div class="modal modal-roadblocks" role="document">
      <header class="modal-header roadblocks-header">
        <div class="roadblocks-heading">
          <h2 id="roadblocks-title">What are the roadblocks?</h2>
          <p class="muted small roadblocks-sub">${escapeHtml(item.title)}</p>
        </div>
        <button class="modal-close" type="button" aria-label="Close">&times;</button>
      </header>
      <div class="modal-body roadblocks-body stack gap-sm">
        <p class="muted small roadblocks-intro">
          Left: what\u2019s actually blocking you. Right: one small move that would get past it.
          Be specific \u2014 \u201cI don\u2019t know who to ask\u201d beats \u201cI\u2019m stuck.\u201d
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

  const render = () => {
    listEl.innerHTML = '';
    working.forEach((rb, idx) => listEl.appendChild(createRow(rb, idx)));
    const active = working.filter((r) => !r.resolvedAt && (r.problem.trim() || r.solution.trim())).length;
    const resolved = working.filter((r) => r.resolvedAt).length;
    countEl.textContent =
      active === 0 && resolved === 0
        ? 'No roadblocks yet.'
        : `${active} active${resolved ? ` \u00b7 ${resolved} resolved` : ''}`;
  };

  const createRow = (rb: Roadblock, idx: number): HTMLElement => {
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
            placeholder="What\u2019s actually stopping progress? Be specific."
            ${rb.resolvedAt ? 'disabled' : ''}
          >${escapeHtml(rb.problem)}</textarea>
        </label>
        <label class="field">
          <span>How to get past it</span>
          <textarea
            data-field="solution"
            rows="3"
            placeholder="One small move you could actually do next."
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
      render();
    });
    row.querySelector<HTMLButtonElement>('[data-action="delete"]')!.addEventListener('click', () => {
      working = working.filter((r) => r.id !== rb.id);
      if (!working.length) working = [makeBlank()];
      render();
    });

    return row;
  };

  render();

  // Focus first empty problem textarea (or first textarea) for fast capture.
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
    working.push(makeBlank());
    render();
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

    const next: Item = { ...item, roadblocks: cleaned };
    void itemStore.upsert(next);
    close();
    void showToast({
      message: cleaned.length
        ? `Saved ${cleaned.length} roadblock${cleaned.length === 1 ? '' : 's'}.`
        : 'Cleared roadblocks.',
    });
    void onSaved();
  });
}

/** Convenience: count of un-resolved roadblocks for a given item. */
export function activeRoadblockCount(item: Item): number {
  if (!item.roadblocks) return 0;
  return item.roadblocks.filter((r) => !r.resolvedAt && (r.problem.trim() || r.solution.trim())).length;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
