import { boardApi } from '../api';
import { itemStore } from '../state/itemStore';
import type { BoardCard, Item } from '../types';

type PickerEntry =
  | { kind: 'item'; item: Item; hint?: string }
  | { kind: 'board-unlinked'; card: BoardCard; boardName: string }
  | { kind: 'create'; title: string };

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function kindLabel(kind: Item['kind']): string {
  const m: Record<Item['kind'], string> = {
    task: 'Task',
    project: 'Project',
    followup: 'Follow-up',
    inbox: 'Unsorted',
  };
  return m[kind] ?? kind;
}

export type FocusPickerIntent =
  | { type: 'append'; existingFocus: Item[] }
  | { type: 'replace'; existingFocus: Item[]; slotIndex: number };

function disallowedForIntent(intent: FocusPickerIntent): Set<string> {
  if (intent.type === 'append') {
    return new Set(intent.existingFocus.map((f) => f.id));
  }
  return new Set(
    intent.existingFocus.filter((_, j) => j !== intent.slotIndex).map((f) => f.id),
  );
}

async function reorderPinnedToSlot(itemId: string, targetSlot: number): Promise<void> {
  for (let guard = 0; guard < 8; guard++) {
    // itemStore.reorderFocus revalidates from the server after each swap,
    // so focusList() reflects the new order on the next loop iteration.
    const list = itemStore.focusList();
    const idx = list.findIndex((it) => it.id === itemId);
    if (idx < 0 || idx === targetSlot) break;
    if (idx > targetSlot) await itemStore.reorderFocus(itemId, -1);
    else await itemStore.reorderFocus(itemId, 1);
  }
}

/**
 * Modal to pick any planner task (or board card that creates / links a planner item)
 * so it can be pinned to Today.
 */
export async function pickTaskForToday(opts: {
  intent: FocusPickerIntent;
  onPicked: () => Promise<void>;
}): Promise<void> {
  if (document.querySelector('#focus-task-picker')) return;

  const disallowedItemIds = disallowedForIntent(opts.intent);

  // Hydrate items from the cache synchronously when possible; only block on
  // the network if the cache hasn't loaded yet. Board data loads in the
  // background and merges in once it arrives — the modal opens instantly.
  let itemsRaw: Item[];
  if (itemStore.isLoaded()) {
    itemsRaw = itemStore.getCached();
  } else {
    itemsRaw = await itemStore.list();
  }

  let boardEntries: PickerEntry[] = [];
  let linkedItemIds = new Set<string>();

  const buildItemEntries = (): PickerEntry[] => {
    const items = itemsRaw.filter(
      (it) => it.status !== 'done' && !disallowedItemIds.has(it.id),
    );
    const out: PickerEntry[] = [];
    for (const item of items) {
      if (linkedItemIds.has(item.id)) continue;
      out.push({ kind: 'item', item });
    }
    return out;
  };

  let baseEntries: PickerEntry[] = sortEntries([...boardEntries, ...buildItemEntries()]);

  const overlay = document.createElement('div');
  overlay.id = 'focus-task-picker';
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal modal-sm search-modal focus-picker-modal" role="dialog" aria-modal="true" aria-labelledby="focus-picker-title">
      <header class="search-header">
        <h2 id="focus-picker-title" class="focus-picker-heading">Choose a task or board card</h2>
        <input id="focus-picker-input" type="search" placeholder="Filter or type a new task…" autocomplete="off" />
      </header>
      <div id="focus-picker-results" class="search-results"></div>
      <footer class="search-footer muted small">
        <span><kbd>↑</kbd><kbd>↓</kbd> move</span>
        <span><kbd>Enter</kbd> select</span>
        <span><kbd>Esc</kbd> close</span>
      </footer>
    </div>
  `;
  document.body.appendChild(overlay);

  const input = overlay.querySelector<HTMLInputElement>('#focus-picker-input')!;
  const results = overlay.querySelector<HTMLElement>('#focus-picker-results')!;
  let filtered: PickerEntry[] = [...baseEntries];
  let selected = 0;

  const close = () => {
    overlay.remove();
    document.removeEventListener('keydown', keyHandler);
  };

  async function resolveChosenItemId(e: PickerEntry): Promise<string> {
    if (e.kind === 'item') return e.item.id;
    if (e.kind === 'create') {
      const created = await itemStore.create({ title: e.title, kind: 'task' });
      return created.id;
    }
    const created = await itemStore.create({ title: e.card.title, kind: 'task' });
    await boardApi.linkCardToItem(e.card.id, created.id);
    return created.id;
  }

  const applySelection = async (index: number) => {
    const entry = filtered[index];
    if (!entry) return;
    const intent = opts.intent;
    const newId = await resolveChosenItemId(entry);

    if (intent.type === 'append') {
      if (intent.existingFocus.length >= 3) return;
      await itemStore.setPinned(newId, true);
    } else {
      const slot = intent.slotIndex;
      const oldId = intent.existingFocus[slot]?.id;
      if (!oldId) {
        close();
        return;
      }
      if (oldId === newId) {
        close();
        return;
      }
      await itemStore.setPinned(oldId, false);
      await itemStore.setPinned(newId, true);
      await reorderPinnedToSlot(newId, slot);
    }
    close();
    await opts.onPicked();
  };

  const render = () => {
    const raw = input.value.trim();
    const q = raw.toLowerCase();
    const matched: PickerEntry[] = !q
      ? [...baseEntries]
      : baseEntries.filter((e) => {
          if (e.kind === 'create') return false;
          const title = e.kind === 'item' ? e.item.title : e.card.title;
          const hint = e.kind === 'item' ? e.hint ?? '' : e.boardName;
          return title.toLowerCase().includes(q) || hint.toLowerCase().includes(q);
        });

    // When the user has typed something, surface a "create new task" row at
    // the top — unless the exact title already exists, in which case the
    // existing match is the better default.
    const hasExact =
      !!q &&
      matched.some((e) => {
        const t = e.kind === 'item' ? e.item.title : e.kind === 'board-unlinked' ? e.card.title : '';
        return t.toLowerCase() === q;
      });
    if (raw && !hasExact) {
      filtered = [{ kind: 'create', title: raw }, ...matched];
    } else {
      filtered = matched;
    }

    selected = 0;
    if (!filtered.length) {
      results.innerHTML = `<div class="search-empty muted">No matches. Try another word.</div>`;
      return;
    }
    results.innerHTML = filtered
      .map((e, index) => {
        if (e.kind === 'create') {
          return `
          <button class="search-result${index === selected ? ' is-selected' : ''}" data-index="${index}" type="button">
            <span class="search-result-title">+ Create &ldquo;${escapeHtml(e.title)}&rdquo;</span>
            <span class="search-result-meta muted">
              <span class="chip chip-soft">New task</span>
              <span class="muted small">Creates a planner task and pins it to Today</span>
            </span>
          </button>`;
        }
        if (e.kind === 'item') {
          const hint = e.hint
            ? `<span class="search-result-meta muted">${escapeHtml(e.hint)}</span>`
            : '';
          return `
          <button class="search-result${index === selected ? ' is-selected' : ''}" data-index="${index}" type="button">
            <span class="search-result-title">${escapeHtml(e.item.title)}</span>
            <span class="search-result-meta muted">
              <span class="chip chip-soft">${kindLabel(e.item.kind)}</span>
              ${hint}
            </span>
          </button>`;
        }
        return `
          <button class="search-result${index === selected ? ' is-selected' : ''}" data-index="${index}" type="button">
            <span class="search-result-title">${escapeHtml(e.card.title)}</span>
            <span class="search-result-meta muted">
              <span class="chip chip-soft">Board</span>
              <span>${escapeHtml(e.boardName)}</span>
              <span class="muted small">Creates a planner task and links it</span>
            </span>
          </button>`;
      })
      .join('');

    results.querySelectorAll<HTMLButtonElement>('.search-result').forEach((btn) => {
      btn.addEventListener('click', () => {
        void applySelection(Number(btn.dataset.index));
      });
      btn.addEventListener('mouseenter', () => {
        selected = Number(btn.dataset.index);
        updateSelection();
      });
    });
  };

  const updateSelection = () => {
    results.querySelectorAll<HTMLButtonElement>('.search-result').forEach((btn, index) => {
      btn.classList.toggle('is-selected', index === selected);
      if (index === selected) btn.scrollIntoView({ block: 'nearest' });
    });
  };

  const keyHandler = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
    const buttons = results.querySelectorAll<HTMLButtonElement>('.search-result');
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!buttons.length) return;
      selected = (selected + 1) % buttons.length;
      updateSelection();
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!buttons.length) return;
      selected = (selected - 1 + buttons.length) % buttons.length;
      updateSelection();
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      void applySelection(selected);
    }
  };

  overlay.addEventListener('click', (ev) => {
    if (ev.target === overlay) close();
  });
  document.addEventListener('keydown', keyHandler);
  input.addEventListener('input', () => render());
  render();
  requestAnimationFrame(() => input.focus());

  // Background-load board cards and merge them in once available. The modal
  // is already interactive at this point; board entries just appear when the
  // network catches up.
  void (async () => {
    try {
      const [boards, cardsRaw] = await Promise.all([
        boardApi.list(),
        boardApi.listCardsForWorkspace(),
      ]);
      if (!document.body.contains(overlay)) return;

      const boardById = new Map(
        boards.filter((b) => !b.archivedAt).map((b) => [b.id, b]),
      );
      const newBoardEntries: PickerEntry[] = [];
      const newLinked = new Set<string>();
      for (const card of cardsRaw) {
        if (card.completedAt) continue;
        const board = boardById.get(card.boardId);
        if (!board) continue;

        if (card.linkedItemId) {
          const item = itemsRaw.find((it) => it.id === card.linkedItemId);
          if (!item || item.status === 'done' || disallowedItemIds.has(item.id)) continue;
          if (newLinked.has(item.id)) continue;
          newLinked.add(item.id);
          newBoardEntries.push({ kind: 'item', item, hint: `${board.name} (board)` });
          continue;
        }
        newBoardEntries.push({ kind: 'board-unlinked', card, boardName: board.name });
      }
      boardEntries = newBoardEntries;
      linkedItemIds = newLinked;
      baseEntries = sortEntries([...boardEntries, ...buildItemEntries()]);
      render();
    } catch (err) {
      // Board enrichment is best-effort; the picker still works with items only.
      console.warn('focusTaskPicker: board load failed', err);
    }
  })();
}

function sortEntries(entries: PickerEntry[]): PickerEntry[] {
  return entries.sort((a, b) => {
    const ta = a.kind === 'item' ? a.item.title : a.kind === 'board-unlinked' ? a.card.title : '';
    const tb = b.kind === 'item' ? b.item.title : b.kind === 'board-unlinked' ? b.card.title : '';
    return ta.localeCompare(tb, undefined, { sensitivity: 'base' });
  });
}
