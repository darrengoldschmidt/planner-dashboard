import { itemStore } from '../state/itemStore';
import type { Item, ItemKind, ItemStatus } from '../types';
import { dateInputToIso, isoDateOnly } from '../utils/time';

type EditOptions = {
  item: Item;
  onSaved: () => Promise<void>;
};

const KIND_LABELS: Record<ItemKind, string> = {
  inbox: 'Raw List (not sorted yet)',
  task: 'Quick task',
  project: 'Project (multi-step)',
  followup: 'Follow-up (waiting on a person)',
};

const STATUS_LABELS: Record<ItemStatus, string> = {
  active: 'In progress',
  waiting: 'Waiting on someone',
  snoozed: 'Hidden until later',
  parked: 'On hold',
  done: 'Done',
};

function parseList(value: string): string[] {
  return value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function openEditModal({ item, onSaved }: EditOptions): void {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="edit-modal-title">
      <header class="modal-header">
        <h2 id="edit-modal-title">Edit details</h2>
        <button class="modal-close" type="button" aria-label="Close">&times;</button>
      </header>
      <form class="modal-body stack gap-sm" id="edit-form">
        <label class="field">
          <span>What is it?</span>
          <input name="title" value="${escapeAttr(item.title)}" required placeholder="A short title" />
        </label>
        <label class="field">
          <span>What\u2019s the very next step?</span>
          <input name="nextAction" value="${escapeAttr(item.nextAction ?? '')}" placeholder='e.g. "Email prof for extension" or "Open the doc and write intro"' />
          <span class="muted small">Writing this down is the single best trick for getting unstuck.</span>
        </label>
        <div class="grid two">
          <label class="field">
            <span>Kind of item</span>
            <select name="kind">
              ${Object.entries(KIND_LABELS)
                .map(([k, v]) => `<option value="${k}" ${k === item.kind ? 'selected' : ''}>${v}</option>`)
                .join('')}
            </select>
          </label>
          <label class="field">
            <span>Current state</span>
            <select name="status">
              ${Object.entries(STATUS_LABELS)
                .map(([k, v]) => `<option value="${k}" ${k === item.status ? 'selected' : ''}>${v}</option>`)
                .join('')}
            </select>
          </label>
        </div>
        <div class="grid two">
          <label class="field">
            <span>Due date (optional)</span>
            <input name="dueDate" type="date" value="${isoDateOnly(item.dueDate)}" />
          </label>
          <label class="field">
            <span>Hide until (optional)</span>
            <input name="snoozeUntil" type="date" value="${isoDateOnly(item.snoozeUntil)}" />
            <span class="muted small">Only shows up again after this date.</span>
          </label>
        </div>
        <label class="field importance-field">
          <span>How important is this? <span class="muted small">(1 = trivial, 10 = life-changing)</span></span>
          <div class="importance-row">
            <input name="importanceScore" type="range" min="1" max="10" step="1" value="${item.importanceScore ?? 5}" />
            <span class="importance-value" data-importance-value>${item.importanceScore ?? 5}</span>
            <button type="button" class="importance-clear" data-importance-clear title="Clear importance rating">Clear</button>
          </div>
          <span class="muted small">Importance and difficulty both add to the points you earn. Leave blank if you haven\u2019t decided.</span>
        </label>
        <label class="field importance-field">
          <span>How hard is this? <span class="muted small">(1 = easy, 10 = brutal)</span></span>
          <div class="importance-row">
            <input name="difficultyScore" type="range" min="1" max="10" step="1" value="${item.difficultyScore ?? 5}" />
            <span class="importance-value" data-difficulty-value>${item.difficultyScore ?? 5}</span>
            <button type="button" class="importance-clear" data-difficulty-clear title="Clear difficulty rating">Clear</button>
          </div>
          <span class="muted small">Credit for pulling off hard tasks \u2014 adds on top of the importance points.</span>
        </label>
        <label class="field">
          <span>Tags</span>
          <input name="tags" value="${escapeAttr(item.tags.join(', '))}" placeholder='e.g. "school, urgent"' />
          <span class="muted small">Separate with commas. Used for filtering.</span>
        </label>
        <label class="field">
          <span>People involved</span>
          <input name="people" value="${escapeAttr(item.people.join(', '))}" placeholder='e.g. "Sarah, prof.lee"' />
          <span class="muted small">Separate with commas. Helpful for follow-ups.</span>
        </label>
        <label class="field">
          <span>Notes</span>
          <textarea name="notes" rows="5" placeholder="Context, links, anything you want to remember">${escapeText(item.notes)}</textarea>
        </label>
      </form>
      <footer class="modal-footer row between wrap gap-sm">
        <button type="button" class="danger" id="edit-delete" title="Remove this item for good">Delete</button>
        <div class="row gap-sm">
          <button type="button" id="edit-cancel">Cancel</button>
          <button type="submit" form="edit-form" class="primary">Save changes</button>
        </div>
      </footer>
    </div>
  `;

  document.body.appendChild(overlay);
  const form = overlay.querySelector<HTMLFormElement>('#edit-form')!;
  const titleInput = form.querySelector<HTMLInputElement>('input[name="title"]')!;
  requestAnimationFrame(() => titleInput.focus());

  // Importance + difficulty sliders share the same "has the user touched it?"
  // pattern. A newly-opened item with no prior rating shows `5` as a visual
  // default, but we only persist a score if the user actually moves the
  // slider or the item already had one.
  type ScoreSlider = {
    range: HTMLInputElement;
    valueEl: HTMLElement;
    clearBtn: HTMLButtonElement;
    isSet: boolean;
    refresh: () => void;
  };
  const wireScoreSlider = (
    rangeName: string,
    valueSel: string,
    clearSel: string,
    initial: number | undefined,
  ): ScoreSlider => {
    const range = form.querySelector<HTMLInputElement>(`input[name="${rangeName}"]`)!;
    const valueEl = form.querySelector<HTMLElement>(valueSel)!;
    const clearBtn = form.querySelector<HTMLButtonElement>(clearSel)!;
    const s: ScoreSlider = {
      range,
      valueEl,
      clearBtn,
      isSet: initial !== undefined,
      refresh: () => {},
    };
    s.refresh = () => {
      if (s.isSet) {
        valueEl.textContent = range.value;
        valueEl.classList.remove('is-unset');
        clearBtn.hidden = false;
      } else {
        valueEl.textContent = '\u2014';
        valueEl.classList.add('is-unset');
        clearBtn.hidden = true;
      }
    };
    s.refresh();
    range.addEventListener('input', () => {
      s.isSet = true;
      s.refresh();
    });
    clearBtn.addEventListener('click', () => {
      s.isSet = false;
      range.value = '5';
      s.refresh();
    });
    return s;
  };
  const importance = wireScoreSlider(
    'importanceScore',
    '[data-importance-value]',
    '[data-importance-clear]',
    item.importanceScore,
  );
  const difficulty = wireScoreSlider(
    'difficultyScore',
    '[data-difficulty-value]',
    '[data-difficulty-clear]',
    item.difficultyScore,
  );

  const close = () => {
    overlay.remove();
    document.removeEventListener('keydown', escHandler);
  };
  const escHandler = (event: KeyboardEvent) => {
    if (event.key === 'Escape') close();
  };
  document.addEventListener('keydown', escHandler);

  overlay.querySelector('.modal-close')!.addEventListener('click', close);
  overlay.querySelector('#edit-cancel')!.addEventListener('click', close);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
  });

  overlay.querySelector('#edit-delete')!.addEventListener('click', () => {
    if (!window.confirm(`Delete "${item.title}"?`)) return;
    void itemStore.remove(item.id);
    close();
    void onSaved();
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const nextStatus = data.get('status') as ItemStatus;
    const nextSnooze = dateInputToIso(data.get('snoozeUntil') as string);
    const next: Item = {
      ...item,
      title: (data.get('title') as string).trim() || item.title,
      nextAction: (data.get('nextAction') as string).trim(),
      kind: data.get('kind') as ItemKind,
      status: nextStatus,
      dueDate: dateInputToIso(data.get('dueDate') as string),
      snoozeUntil: nextSnooze,
      tags: parseList(data.get('tags') as string),
      people: parseList(data.get('people') as string),
      notes: (data.get('notes') as string) ?? '',
      importanceScore: importance.isSet ? Number(importance.range.value) : undefined,
      difficultyScore: difficulty.isSet ? Number(difficulty.range.value) : undefined,
    };
    if (nextStatus === 'waiting' && !next.waitingSince) {
      next.waitingSince = new Date().toISOString();
    }
    if (nextStatus !== 'waiting') {
      next.waitingSince = undefined;
    }
    if (nextStatus === 'done' && !next.completedAt) {
      next.completedAt = new Date().toISOString();
    }
    if (nextStatus !== 'done') {
      next.completedAt = undefined;
    }
    void itemStore.upsert(next);
    close();
    void onSaved();
  });
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
