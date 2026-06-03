import { itemStore } from '../state/itemStore';
import { openSendToBoardMenu } from './boards';
import { showCaptureFlair } from '../components/captureFlair';
import { showCelebration } from '../components/celebration';
import { openConfirm } from '../components/confirm';
import { openEditModal } from '../components/editModal';
import { createLogWinChip } from '../components/logWinChip';
import { activeRoadblockCount, openRoadblocksModal } from '../components/roadblocksModal';
import { openScorePromptModal } from '../components/scorePromptModal';
import { openStepsModal, pendingStepCount } from '../components/stepsModal';
import { showToast } from '../components/toast';
import { parseCapture } from '../utils/parse';
import { uiPrefs } from '../utils/prefs';
import { pointsForFinish } from '../utils/points';
import { daysSinceLabel, relativeTime } from '../utils/time';
import type { Item, Quadrant } from '../types';

// Anything due within this many days counts as "urgent" for auto placement.
const URGENT_DAYS = 2;

type QuadrantMeta = {
  id: Quadrant;
  label: string;
  tagline: string;
  hint: string;
  className: string;
};

type ColorOption = { id: string; label: string; value: string | null };

// Palette for the per-card accent picker. `value === null` clears the color.
// Values are CSS color strings stored verbatim on `item.color`, so we can
// render them later without needing a lookup table.
const CARD_COLORS: ColorOption[] = [
  { id: 'red', label: 'Red', value: '#ef4444' },
  { id: 'orange', label: 'Orange', value: '#f97316' },
  { id: 'amber', label: 'Amber', value: '#f59e0b' },
  { id: 'yellow', label: 'Yellow', value: '#eab308' },
  { id: 'green', label: 'Green', value: '#22c55e' },
  { id: 'teal', label: 'Teal', value: '#14b8a6' },
  { id: 'blue', label: 'Blue', value: '#3b82f6' },
  { id: 'purple', label: 'Purple', value: '#a855f7' },
  { id: 'pink', label: 'Pink', value: '#ec4899' },
];

// Default swatch on the button when no color has been chosen yet. Purple
// reads as "pick a color" rather than a warning — red next to the Delete
// button looked like a destructive action.
const DEFAULT_COLOR_CHIP = '#a855f7';

const QUADRANTS: QuadrantMeta[] = [
  {
    id: 'q1',
    label: 'Urgent + Important',
    tagline: 'Do First',
    hint: 'Handle now. If this list is always full, move more into Q2.',
    className: 'q-do',
  },
  {
    id: 'q2',
    label: 'Not Urgent + Important',
    tagline: 'Schedule',
    hint: 'Covey\u2019s sweet spot. Block time for these \u2014 they prevent Q1 work later.',
    className: 'q-schedule',
  },
  {
    id: 'q3',
    label: 'Urgent + Not Important',
    tagline: 'Delegate',
    hint: 'Hand off, batch, or say no. Their deadline, not yours.',
    className: 'q-delegate',
  },
  {
    id: 'q4',
    label: 'Not Urgent + Not Important',
    tagline: 'Don\u2019t Do',
    hint: 'Delete, hide, or park. If it stays here a week, drop it.',
    className: 'q-eliminate',
  },
];

function isUrgent(it: Item): boolean {
  if (!it.dueDate) return false;
  const ms = new Date(it.dueDate).getTime();
  return ms < Date.now() + URGENT_DAYS * 24 * 60 * 60 * 1000;
}

function isImportant(it: Item): boolean {
  return !!it.pinned || it.kind === 'project' || it.tags.includes('important');
}

function autoQuadrant(it: Item): Quadrant {
  const u = isUrgent(it);
  const i = isImportant(it);
  if (u && i) return 'q1';
  if (!u && i) return 'q2';
  if (u && !i) return 'q3';
  return 'q4';
}

function resolvedQuadrant(it: Item): Quadrant {
  return it.quadrant ?? autoQuadrant(it);
}

function visibleForMatrix(it: Item): boolean {
  if (it.status === 'done') return false;
  if (it.status === 'snoozed') return false;
  return true;
}

type SelectionCtx = {
  selected: Set<string>;
  onSelectionChange: () => void;
};

export async function renderMatrix(onChange: () => Promise<void>) {
  const root = document.createElement('section');
  root.className = 'stack gap view-matrix';

  const items = (await itemStore.list()).filter(visibleForMatrix);

  const grouped: Record<Quadrant, Item[]> = { q1: [], q2: [], q3: [], q4: [] };
  for (const it of items) grouped[resolvedQuadrant(it)].push(it);
  for (const q of Object.keys(grouped) as Quadrant[]) {
    grouped[q].sort((a, b) => sortItems(a, b));
  }

  const selected = new Set<string>();
  const itemsById = new Map(items.map((it) => [it.id, it] as const));
  const updateBulkBar = () => {
    const bar = root.querySelector<HTMLElement>('#matrix-bulk-bar');
    if (!bar) return;
    if (selected.size === 0) {
      bar.hidden = true;
      return;
    }
    bar.hidden = false;
    bar.querySelector<HTMLElement>('.bulk-count')!.textContent =
      `${selected.size} selected`;
  };
  const ctx: SelectionCtx = { selected, onSelectionChange: updateBulkBar };

  root.innerHTML = `
    <header class="view-header view-header-with-action">
      <div class="view-header-text">
        <h1>Matrix</h1>
        <p class="muted">From <em>7 Habits</em>: sort what you\u2019re juggling by <strong>urgent vs important</strong>. Drag anything to the quadrant it really belongs in. Tick the boxes to delete a few at once.</p>
      </div>
      <div class="view-header-actions" data-role="log-win-slot"></div>
    </header>
    <div class="matrix-bulk-bar" id="matrix-bulk-bar" hidden role="region" aria-label="Bulk actions">
      <span class="bulk-count">0 selected</span>
      <div class="row gap-sm">
        <button type="button" class="danger" id="bulk-delete">Delete selected</button>
        <button type="button" id="bulk-clear">Clear selection</button>
      </div>
    </div>
    <section class="card matrix-summary">
      <div class="matrix-summary-grid">
        <div class="matrix-summary-item">
          <span class="matrix-summary-value" data-count="q1">${grouped.q1.length}</span>
          <span class="matrix-summary-label">Q1 \u00b7 Urgent + Important</span>
        </div>
        <div class="matrix-summary-item">
          <span class="matrix-summary-value" data-count="q2">${grouped.q2.length}</span>
          <span class="matrix-summary-label">Q2 \u00b7 Not Urgent + Important</span>
        </div>
        <div class="matrix-summary-item">
          <span class="matrix-summary-value" data-count="q3">${grouped.q3.length}</span>
          <span class="matrix-summary-label">Q3 \u00b7 Urgent + Not Important</span>
        </div>
        <div class="matrix-summary-item">
          <span class="matrix-summary-value" data-count="q4">${grouped.q4.length}</span>
          <span class="matrix-summary-label">Q4 \u00b7 Not Urgent + Not Important</span>
        </div>
      </div>
      <p class="muted small matrix-summary-hint">Aim to spend most of your week on <strong>Q2 (Not Urgent + Important)</strong>. Everything else is the cost of neglecting it.</p>
    </section>
    <div class="matrix-layout">
      <div class="matrix-axis-top" aria-hidden="true">
        <span class="matrix-axis-label matrix-axis-urgent">Urgent</span>
        <span class="matrix-axis-label matrix-axis-not-urgent">Not Urgent</span>
      </div>
      <div class="matrix-axis-left" aria-hidden="true">
        <span class="matrix-axis-label matrix-axis-important">Important</span>
        <span class="matrix-axis-label matrix-axis-not-important">Not Important</span>
      </div>
      <div class="matrix-grid" id="matrix-grid"></div>
    </div>
  `;

  const logWinSlot = root.querySelector<HTMLElement>('[data-role="log-win-slot"]');
  if (logWinSlot) {
    logWinSlot.appendChild(createLogWinChip({ onLogged: onChange }));
  }

  const grid = root.querySelector<HTMLElement>('#matrix-grid')!;

  for (const meta of QUADRANTS) {
    const section = document.createElement('section');
    section.className = `card quadrant ${meta.className}`;
    section.dataset.quadrant = meta.id;
    const inputId = `quadrant-add-${meta.id}`;
    section.innerHTML = `
      <header class="quadrant-header">
        <div class="quadrant-title-row">
          <span class="quadrant-badge" aria-hidden="true">${meta.id.toUpperCase()}</span>
          <h2>${meta.tagline}</h2>
          <span class="chip chip-soft" title="Items in this quadrant" data-count="${meta.id}">${grouped[meta.id].length}</span>
        </div>
        <p class="quadrant-sub">${meta.label}</p>
      </header>
      <div class="quadrant-items stack gap-sm" data-drop="${meta.id}"></div>
      <form class="quadrant-add" data-quadrant-add="${meta.id}">
        <input
          id="${inputId}"
          type="text"
          name="title"
          placeholder="+ Add to ${meta.label}\u2026"
          autocomplete="off"
          aria-label="Add item to ${meta.label}"
        />
      </form>
      <p class="quadrant-hint muted small">${meta.hint}</p>
    `;
    const list = section.querySelector<HTMLElement>('.quadrant-items')!;

    if (!grouped[meta.id].length) {
      const empty = document.createElement('div');
      empty.className = 'matrix-empty';
      empty.innerHTML =
        meta.id === 'q2'
          ? '<p><strong>This is where growth lives.</strong></p><p class="muted small">Type below or drag something here \u2014 the class you keep putting off, the habit you want to build, the plan you haven\u2019t made.</p>'
          : `<p class="muted small">Nothing here yet. Type below to add one, or drag an item in.</p>`;
      list.appendChild(empty);
    } else {
      for (const item of grouped[meta.id]) {
        list.appendChild(createMatrixCard(item, meta.id, onChange, ctx));
      }
    }

    wireDropZone(list, meta.id, onChange);
    wireQuickAdd(section, meta, onChange);
    grid.appendChild(section);
  }

  const bulkBar = root.querySelector<HTMLElement>('#matrix-bulk-bar')!;
  bulkBar.querySelector<HTMLButtonElement>('#bulk-clear')!.addEventListener('click', () => {
    selected.clear();
    root
      .querySelectorAll<HTMLInputElement>('.matrix-card .matrix-card-select')
      .forEach((cb) => {
        cb.checked = false;
      });
    root.querySelectorAll('.matrix-card.is-selected').forEach((el) => el.classList.remove('is-selected'));
    updateBulkBar();
  });
  bulkBar.querySelector<HTMLButtonElement>('#bulk-delete')!.addEventListener('click', async () => {
    if (selected.size === 0) return;
    const ids = [...selected];
    const titles = ids.map((id) => itemsById.get(id)?.title ?? '(missing)');
    const previewed = titles.slice(0, 5);
    const extra = titles.length > 5 ? [`\u2026and ${titles.length - 5} more`] : [];
    const confirmed = await openConfirm({
      title: `Delete ${ids.length} item${ids.length === 1 ? '' : 's'}?`,
      message: 'This cannot be undone.',
      details: [...previewed, ...extra],
      confirmLabel: `Delete ${ids.length}`,
    });
    if (!confirmed) return;
    await Promise.all(ids.map((id) => itemStore.remove(id)));
    selected.clear();
    await showToast({ message: `Deleted ${ids.length} item${ids.length === 1 ? '' : 's'}.` });
    await onChange();
  });

  return root;
}

function wireQuickAdd(
  section: HTMLElement,
  meta: QuadrantMeta,
  onChange: () => Promise<void>,
): void {
  const form = section.querySelector<HTMLFormElement>('.quadrant-add')!;
  const input = form.querySelector<HTMLInputElement>('input[name="title"]')!;

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const raw = input.value;
    const parsed = parseCapture(raw);
    if (!parsed.title) return;
    input.disabled = true;
    try {
      const created = await itemStore.create({
        title: parsed.title,
        kind: 'task',
        status: 'active',
        tags: parsed.tags,
        people: parsed.people,
        dueDate: parsed.dueDate,
        quadrant: meta.id,
      });
      input.value = '';
      // Pop the +1 right at the quadrant's input — eyes are already there.
      showCaptureFlair({ anchor: input });
      await showToast({ message: `Added "${parsed.title}" to ${meta.label}.` });
      await onChange();
      if (uiPrefs.getPromptScoresOnCreate()) {
        openScorePromptModal({ item: created, onSaved: onChange });
      }
    } finally {
      input.disabled = false;
    }
  });

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      input.value = '';
      input.blur();
    }
  });

  // Click anywhere on the quadrant's empty space (not on a card, button, or the input itself)
  // to focus the add input \u2014 matches the "click a quadrant to type" expectation.
  section.addEventListener('click', (event) => {
    const target = event.target as HTMLElement;
    if (
      target.closest('.matrix-card') ||
      target.closest('button') ||
      target.closest('a') ||
      target.closest('input') ||
      target.closest('textarea')
    ) {
      return;
    }
    input.focus();
  });
}

function sortItems(a: Item, b: Item): number {
  // pinned first, then by due date, then by last touched
  if (!!b.pinned !== !!a.pinned) return a.pinned ? -1 : 1;
  const aDue = a.dueDate ? new Date(a.dueDate).getTime() : Infinity;
  const bDue = b.dueDate ? new Date(b.dueDate).getTime() : Infinity;
  if (aDue !== bDue) return aDue - bDue;
  return new Date(b.lastTouchedAt).getTime() - new Date(a.lastTouchedAt).getTime();
}

function createMatrixCard(
  item: Item,
  current: Quadrant,
  onChange: () => Promise<void>,
  ctx: SelectionCtx,
): HTMLElement {
  const card = document.createElement('article');
  card.className = 'matrix-card';
  card.dataset.itemId = item.id;
  card.draggable = true;
  applyCardColor(card, item.color);

  const overdue =
    item.dueDate && item.status !== 'done' && new Date(item.dueDate).getTime() < endOfToday();
  const dueChip = item.dueDate
    ? `<span class="chip ${overdue ? 'chip-danger' : ''}" title="Due ${new Date(item.dueDate).toLocaleDateString()}">${overdue ? 'Past due' : 'Due'} ${relativeTime(item.dueDate)}</span>`
    : '';
  const kindChip = `<span class="chip chip-soft">${kindLabel(item)}</span>`;
  const peopleChip = item.people.length
    ? `<span class="chip chip-soft" title="With ${escape(item.people.join(', '))}">@${escape(item.people[0])}${item.people.length > 1 ? ` +${item.people.length - 1}` : ''}</span>`
    : '';
  const tagChip = item.tags.length
    ? `<span class="chip chip-soft">#${escape(item.tags[0])}${item.tags.length > 1 ? ` +${item.tags.length - 1}` : ''}</span>`
    : '';
  const isSelected = ctx.selected.has(item.id);
  if (isSelected) card.classList.add('is-selected');

  const rbCount = activeRoadblockCount(item);
  const rbBadge = rbCount
    ? `<span class="roadblock-count" aria-label="${rbCount} active roadblock${rbCount === 1 ? '' : 's'}">${rbCount}</span>`
    : '';
  const stepCount = pendingStepCount(item);
  const stepBadge = stepCount
    ? `<span class="roadblock-count step-count" aria-label="${stepCount} step${stepCount === 1 ? '' : 's'} to do">${stepCount}</span>`
    : '';
  const daysLabel = daysSinceLabel(item.createdAt);

  card.innerHTML = `
    <div class="matrix-card-top">
      <label class="matrix-card-select-wrap" title="Select for bulk actions" aria-label="Select item">
        <input type="checkbox" class="matrix-card-select" ${isSelected ? 'checked' : ''} />
      </label>
      <h3 class="matrix-card-title">${escape(item.title)}</h3>
      <div class="matrix-card-age" title="Created ${new Date(item.createdAt).toLocaleString()}">
        <span class="matrix-card-age-value">${daysLabel}</span>
        <button type="button" class="roadblock-link" data-action="roadblocks" title="Write down what's blocking this and how to get past it">
          What are the roadblocks?${rbBadge}
        </button>
        <button type="button" class="roadblock-link" data-action="steps" title="Break this task into smaller, concrete steps">
          Break the steps down${stepBadge}
        </button>
      </div>
    </div>
    <div class="matrix-card-meta">
      ${dueChip}
      ${kindChip}
      ${peopleChip}
      ${tagChip}
    </div>
    <div class="matrix-card-actions">
      <button type="button" data-action="move" aria-haspopup="menu" title="Move to another quadrant">Move\u2026</button>
      <button
        type="button"
        class="matrix-card-color-btn"
        data-action="color"
        aria-haspopup="menu"
        title="Set a color for this task"
        aria-label="Set task color"
        style="--dot-color: ${item.color ?? DEFAULT_COLOR_CHIP};"
      >
        <span class="matrix-card-color-dot" aria-hidden="true"></span>
      </button>
      ${renderPointsPill(item)}
      <button type="button" data-action="finish" class="matrix-card-finish" title="Mark this task finished \u2014 and celebrate">\u2713 Finished</button>
      <button type="button" data-action="delete" class="danger" title="Delete this item">Delete</button>
    </div>
  `;

  const checkbox = card.querySelector<HTMLInputElement>('.matrix-card-select')!;
  const selectWrap = card.querySelector<HTMLElement>('.matrix-card-select-wrap')!;
  selectWrap.addEventListener('click', (event) => {
    event.stopPropagation();
  });
  checkbox.addEventListener('change', () => {
    if (checkbox.checked) {
      ctx.selected.add(item.id);
      card.classList.add('is-selected');
    } else {
      ctx.selected.delete(item.id);
      card.classList.remove('is-selected');
    }
    ctx.onSelectionChange();
  });

  card.addEventListener('dragstart', (event) => {
    card.classList.add('is-dragging');
    document.body.classList.add('matrix-dragging');
    if (event.dataTransfer) {
      event.dataTransfer.setData('text/plain', item.id);
      event.dataTransfer.effectAllowed = 'move';
    }
  });
  card.addEventListener('dragend', () => {
    card.classList.remove('is-dragging');
    document.body.classList.remove('matrix-dragging');
    document
      .querySelectorAll('.quadrant-items.is-drop-target')
      .forEach((el) => el.classList.remove('is-drop-target'));
  });

  card.addEventListener('click', async (event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>('[data-action]');
    if (!target) {
      openEditModal({ item, onSaved: onChange });
      return;
    }
    const action = target.dataset.action;
    event.stopPropagation();
    if (action === 'edit') {
      openEditModal({ item, onSaved: onChange });
      return;
    }
    if (action === 'move') {
      openMoveMenu({ anchor: target, item, current, onChange });
      return;
    }
    if (action === 'color') {
      openColorMenu({ anchor: target, card, item });
      return;
    }
    if (action === 'roadblocks') {
      openRoadblocksModal({ item, onSaved: onChange });
      return;
    }
    if (action === 'steps') {
      openStepsModal({ item, onSaved: onChange });
      return;
    }
    if (action === 'finish') {
      // Snapshot first so Undo can restore status + completedAt + pinned
      // back to exactly where the card was before the finish.
      const prev = { ...item };
      const points = pointsForFinish(item);
      ctx.selected.delete(item.id);
      // Fire-and-forget — itemStore mutates the cache synchronously before
      // hitting the network, so the next render sees the change immediately.
      // The store reverts + toasts on failure if the server says no.
      void itemStore.setStatus(item.id, 'done');
      void onChange();
      void showCelebration({
        points,
        actionLabel: 'Undo',
        onAction: () => {
          void itemStore.upsert({
            ...prev,
            status: prev.status,
            completedAt: prev.completedAt,
          });
          void onChange();
        },
      });
      return;
    }
    if (action === 'delete') {
      const confirmed = await openConfirm({
        title: 'Delete this item?',
        message: `"${item.title}" will be removed. This cannot be undone.`,
        confirmLabel: 'Delete',
      });
      if (!confirmed) return;
      ctx.selected.delete(item.id);
      void itemStore.remove(item.id);
      void showToast({ message: `Deleted "${item.title}".` });
      void onChange();
      return;
    }
  });

  return card;
}

function wireDropZone(
  list: HTMLElement,
  quadrant: Quadrant,
  onChange: () => Promise<void>,
): void {
  list.addEventListener('dragover', (event) => {
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    list.classList.add('is-drop-target');
  });
  list.addEventListener('dragleave', (event) => {
    // Without this guard the highlight flickers off every time the pointer
    // crosses from the list into a child card and back.
    const next = event.relatedTarget as Node | null;
    if (!next || !list.contains(next)) list.classList.remove('is-drop-target');
  });
  list.addEventListener('drop', async (event) => {
    event.preventDefault();
    list.classList.remove('is-drop-target');
    const id = event.dataTransfer?.getData('text/plain');
    if (!id) return;
    void itemStore.setQuadrant(id, quadrant);
    void onChange();
  });
}

type MoveOptions = {
  anchor: HTMLElement;
  item: Item;
  current: Quadrant;
  onChange: () => Promise<void>;
};

function openMoveMenu({ anchor, item, current, onChange }: MoveOptions): void {
  closeExistingMove();
  const menu = document.createElement('div');
  menu.className = 'popover move-menu';
  menu.setAttribute('role', 'menu');
  const options = QUADRANTS.map((q) => {
    const isCurrent = q.id === current;
    return `<button type="button" role="menuitem" data-q="${q.id}" ${isCurrent ? 'disabled' : ''}>
      <span class="move-dot ${q.className}" aria-hidden="true"></span>
      <span class="move-label">${q.id.toUpperCase()} \u00b7 ${q.label}</span>
    </button>`;
  }).join('');
  menu.innerHTML = `
    <div class="popover-title">Move to\u2026</div>
    ${options}
    ${item.quadrant ? '<div class="popover-divider"></div><button type="button" role="menuitem" data-reset>Reset to auto suggestion</button>' : ''}
    <div class="popover-divider"></div>
    <button type="button" role="menuitem" data-send-board>Send to board\u2026</button>
  `;
  document.body.appendChild(menu);
  positionMenu(menu, anchor);

  const close = () => {
    menu.remove();
    document.removeEventListener('click', outside, true);
    document.removeEventListener('keydown', keyHandler);
    window.removeEventListener('resize', close);
  };
  const outside = (e: MouseEvent) => {
    if (!menu.contains(e.target as Node) && e.target !== anchor) close();
  };
  const keyHandler = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };
  document.addEventListener('click', outside, true);
  document.addEventListener('keydown', keyHandler);
  window.addEventListener('resize', close);

  menu.querySelectorAll<HTMLButtonElement>('button[data-q]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const q = btn.dataset.q as Quadrant;
      close();
      void itemStore.setQuadrant(item.id, q);
      void onChange();
    });
  });
  const reset = menu.querySelector<HTMLButtonElement>('button[data-reset]');
  reset?.addEventListener('click', () => {
    close();
    void itemStore.setQuadrant(item.id, null);
    void showToast({ message: 'Back to auto placement.' });
    void onChange();
  });
  const sendBoard = menu.querySelector<HTMLButtonElement>('button[data-send-board]');
  sendBoard?.addEventListener('click', async () => {
    close();
    await openSendToBoardMenu(item);
  });
}

function closeExistingMove() {
  document.querySelectorAll('.move-menu').forEach((el) => el.remove());
}

// Stamp (or clear) the accent color on a matrix card. We write to a CSS
// custom property so the stylesheet controls how the color is used — we just
// set the raw hex and let the border/background rules in styles.css tint the
// card. Clearing removes all inline state so the card returns to its default.
function applyCardColor(card: HTMLElement, color: string | undefined): void {
  if (color) {
    card.dataset.colored = 'true';
    card.style.setProperty('--card-color', color);
  } else {
    delete card.dataset.colored;
    card.style.removeProperty('--card-color');
  }
}

type ColorMenuOptions = {
  anchor: HTMLElement;
  card: HTMLElement;
  item: Item;
};

function openColorMenu({ anchor, card, item }: ColorMenuOptions): void {
  closeExistingColor();
  const menu = document.createElement('div');
  menu.className = 'popover color-menu';
  menu.setAttribute('role', 'menu');

  const currentColor = (item.color ?? '').toLowerCase();
  const swatches = CARD_COLORS.map((c) => {
    const isCurrent = c.value && c.value.toLowerCase() === currentColor;
    return `<button
      type="button"
      role="menuitem"
      class="color-swatch ${isCurrent ? 'is-current' : ''}"
      data-color="${c.value}"
      title="${c.label}"
      aria-label="${c.label}"
      style="background: ${c.value};"
    ></button>`;
  }).join('');

  menu.innerHTML = `
    <div class="popover-title">Color</div>
    <div class="color-swatch-grid">${swatches}</div>
    ${item.color ? '<div class="popover-divider"></div><button type="button" role="menuitem" data-clear>Clear color</button>' : ''}
  `;
  document.body.appendChild(menu);
  positionMenu(menu, anchor);

  const close = () => {
    menu.remove();
    document.removeEventListener('click', outside, true);
    document.removeEventListener('keydown', keyHandler);
    window.removeEventListener('resize', close);
  };
  const outside = (e: MouseEvent) => {
    if (!menu.contains(e.target as Node) && e.target !== anchor && !anchor.contains(e.target as Node)) {
      close();
    }
  };
  const keyHandler = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };
  document.addEventListener('click', outside, true);
  document.addEventListener('keydown', keyHandler);
  window.addEventListener('resize', close);

  menu.querySelectorAll<HTMLButtonElement>('button[data-color]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.color ?? null;
      close();
      // Apply locally *first* so the UI is instant, then fire the save in
      // the background. We intentionally don't await, and don't call
      // `onChange` — a color change is purely cosmetic on a single card,
      // so re-fetching + re-rendering the whole matrix would just flicker.
      applyCardColor(card, next ?? undefined);
      syncDotColor(card, next);
      item.color = next ?? undefined;
      void saveColor(item.id, next);
    });
  });

  const clear = menu.querySelector<HTMLButtonElement>('button[data-clear]');
  clear?.addEventListener('click', () => {
    close();
    applyCardColor(card, undefined);
    syncDotColor(card, null);
    item.color = undefined;
    void saveColor(item.id, null);
  });
}

function saveColor(id: string, color: string | null): Promise<void> {
  return itemStore.setColor(id, color).catch((err) => {
    // Fire-and-forget: log but don't disturb the optimistic UI. The next
    // full refresh will pull the server's source of truth anyway.
    console.warn('Failed to save color', err);
  });
}

// Keep the chip-button's `--dot-color` custom property in sync with the
// current color choice. Passing null resets to the default red chip.
function syncDotColor(card: HTMLElement, color: string | null): void {
  const btn = card.querySelector<HTMLElement>('.matrix-card-color-btn');
  if (!btn) return;
  btn.style.setProperty('--dot-color', color ?? DEFAULT_COLOR_CHIP);
}

function closeExistingColor() {
  document.querySelectorAll('.color-menu').forEach((el) => el.remove());
}

// Position a popover under its anchor, anchored to the *document* (not the
// viewport). We append into `.app-main` (the matrix's scroll container) and
// use `position: absolute`, so the menu lives in document space and scrolls
// naturally with the page — when the chip moves, the menu moves with it,
// and a long menu can be revealed by scrolling further down. Caller must
// call this *after* the menu is in the DOM so we can measure its width.
function positionMenu(menu: HTMLElement, anchor: HTMLElement) {
  const scrollParent =
    (document.querySelector('.app-main') as HTMLElement | null) ?? document.body;
  if (menu.parentElement !== scrollParent) scrollParent.appendChild(menu);

  const margin = 8;
  const gap = 6;
  const anchorRect = anchor.getBoundingClientRect();
  const parentRect = scrollParent.getBoundingClientRect();

  // Convert viewport coords to scroll-container coords + scroll offsets so
  // the resulting top/left is in document space relative to scrollParent.
  const top = anchorRect.bottom - parentRect.top + scrollParent.scrollTop + gap;
  const leftRaw = anchorRect.left - parentRect.left + scrollParent.scrollLeft;

  menu.style.position = 'absolute';
  menu.style.zIndex = '90';
  // Clear any leftovers from earlier `fixed`-based positioning attempts.
  menu.style.maxHeight = '';
  menu.style.overflowY = '';

  const menuWidth = menu.offsetWidth || 240;
  const minLeft = scrollParent.scrollLeft + margin;
  const maxLeft = scrollParent.scrollLeft + parentRect.width - menuWidth - margin;
  const left = Math.max(minLeft, Math.min(leftRaw, maxLeft));

  menu.style.top = `${top}px`;
  menu.style.left = `${left}px`;
}

// Tooltip + pill for the "worth X points" chip that sits next to Finished.
// The breakdown is shown on hover so the user learns why the number is what
// it is without us spamming the card with two extra numbers.
function renderPointsPill(item: Item): string {
  const importance = typeof item.importanceScore === 'number' ? item.importanceScore : null;
  const difficulty = typeof item.difficultyScore === 'number' ? item.difficultyScore : null;
  const points = pointsForFinish(item);
  const rated = importance !== null || difficulty !== null;
  const unit = `pt${points === 1 ? '' : 's'}`;

  let tooltip: string;
  if (importance !== null && difficulty !== null) {
    tooltip = `Worth ${points} ${unit} \u2014 importance ${importance} + difficulty ${difficulty}`;
  } else if (importance !== null) {
    tooltip = `Worth ${points} ${unit} from importance ${importance}. Rate the difficulty to earn more.`;
  } else if (difficulty !== null) {
    tooltip = `Worth ${points} ${unit} from difficulty ${difficulty}. Rate the importance to earn more.`;
  } else {
    tooltip = `Worth 1 point by default. Rate importance and difficulty (1\u201310 each) to earn more.`;
  }

  const starSvg =
    '<svg class="matrix-card-points-icon" viewBox="0 0 24 24" width="11" height="11" aria-hidden="true" fill="currentColor"><path d="M12 2.6l2.76 5.92 6.49.78-4.82 4.45 1.28 6.42L12 16.98l-5.71 3.19 1.28-6.42L2.75 9.3l6.49-.78L12 2.6z"/></svg>';

  return `
    <span
      class="matrix-card-points${rated ? '' : ' is-unrated'}"
      title="${escapeAttr(tooltip)}"
      aria-label="${escapeAttr(tooltip)}"
    >
      ${starSvg}
      <span class="matrix-card-points-value">${points}</span>
      <span class="matrix-card-points-unit">${unit}</span>
    </span>
  `;
}

function kindLabel(item: Item): string {
  switch (item.kind) {
    case 'project':
      return 'Project';
    case 'followup':
      return 'Follow-up';
    case 'inbox':
      return 'Unsorted';
    default:
      return 'Task';
  }
}

function endOfToday(): number {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  return d.getTime();
}

function escape(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
