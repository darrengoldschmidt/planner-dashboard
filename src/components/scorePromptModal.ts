import { itemStore } from '../state/itemStore';
import type { Item } from '../types';

type ScorePromptOptions = {
  item: Item;
  // Called after the user either saves scores or skips. Lets the caller refresh
  // views that depend on importance/difficulty (e.g. points display).
  onSaved?: () => Promise<void> | void;
};

// Popup that asks for importance + difficulty after a task is created. Only
// shown when the user has opted in via Settings. Skipping leaves both scores
// unset (item keeps whatever defaults the server gave it).
export function openScorePromptModal({ item, onSaved }: ScorePromptOptions): void {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay score-prompt-overlay';
  overlay.innerHTML = `
    <div class="modal score-prompt-modal" role="dialog" aria-modal="true" aria-labelledby="score-prompt-title">
      <header class="modal-header">
        <h2 id="score-prompt-title">Rate this task</h2>
        <button class="modal-close" type="button" aria-label="Close">&times;</button>
      </header>
      <form class="modal-body stack gap" id="score-prompt-form">
        <p class="muted small">How should <strong>${escapeText(item.title)}</strong> pay out when you finish it? These add up to the points you earn.</p>
        <label class="field importance-field">
          <span>How important is this? <span class="muted small">(1 = trivial, 10 = life-changing)</span></span>
          <div class="importance-row">
            <input name="importanceScore" type="range" min="1" max="10" step="1" value="${item.importanceScore ?? 5}" />
            <span class="importance-value${item.importanceScore === undefined ? ' is-unset' : ''}" data-importance-value>${item.importanceScore ?? '\u2014'}</span>
          </div>
        </label>
        <label class="field importance-field">
          <span>How hard is this? <span class="muted small">(1 = easy, 10 = brutal)</span></span>
          <div class="importance-row">
            <input name="difficultyScore" type="range" min="1" max="10" step="1" value="${item.difficultyScore ?? 5}" />
            <span class="importance-value${item.difficultyScore === undefined ? ' is-unset' : ''}" data-difficulty-value>${item.difficultyScore ?? '\u2014'}</span>
          </div>
        </label>
      </form>
      <footer class="modal-footer row between wrap gap-sm">
        <button type="button" id="score-skip" class="ghost" title="Leave both ratings blank">Skip</button>
        <div class="row gap-sm">
          <button type="submit" form="score-prompt-form" class="primary">Save</button>
        </div>
      </footer>
    </div>
  `;

  document.body.appendChild(overlay);
  const form = overlay.querySelector<HTMLFormElement>('#score-prompt-form')!;
  const importanceRange = form.querySelector<HTMLInputElement>('input[name="importanceScore"]')!;
  const difficultyRange = form.querySelector<HTMLInputElement>('input[name="difficultyScore"]')!;
  const importanceValue = form.querySelector<HTMLElement>('[data-importance-value]')!;
  const difficultyValue = form.querySelector<HTMLElement>('[data-difficulty-value]')!;

  // Slider visibility mirrors the edit modal: an untouched slider shows "—"
  // so the user can see they haven't rated it yet. First interaction flips it
  // to the numeric value.
  let importanceSet = item.importanceScore !== undefined;
  let difficultySet = item.difficultyScore !== undefined;
  importanceRange.addEventListener('input', () => {
    importanceSet = true;
    importanceValue.textContent = importanceRange.value;
    importanceValue.classList.remove('is-unset');
  });
  difficultyRange.addEventListener('input', () => {
    difficultySet = true;
    difficultyValue.textContent = difficultyRange.value;
    difficultyValue.classList.remove('is-unset');
  });

  requestAnimationFrame(() => importanceRange.focus());

  const close = async () => {
    overlay.remove();
    document.removeEventListener('keydown', escHandler);
    if (onSaved) await onSaved();
  };
  const escHandler = (event: KeyboardEvent) => {
    if (event.key === 'Escape') void close();
  };
  document.addEventListener('keydown', escHandler);

  overlay.querySelector('.modal-close')!.addEventListener('click', () => void close());
  overlay.querySelector('#score-skip')!.addEventListener('click', () => void close());
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) void close();
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    // Only persist scores the user actually touched. An untouched slider ==
    // "skip for this score" even if the other one got set.
    const importanceScore = importanceSet ? Number(importanceRange.value) : item.importanceScore;
    const difficultyScore = difficultySet ? Number(difficultyRange.value) : item.difficultyScore;
    if (importanceScore !== item.importanceScore || difficultyScore !== item.difficultyScore) {
      void itemStore.upsert(
        { ...item, importanceScore, difficultyScore },
        // Don't bump lastTouchedAt — rating is bookkeeping, not engagement.
        false,
      );
    }
    await close();
  });
}

function escapeText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
