import { boardApi } from '../api';
import { itemStore } from '../state/itemStore';
import {
  activeRoadblockCountBoard,
  openChecklistModalForBoardCard,
  openRoadblocksModalForBoardCard,
} from '../components/boardCardModals';
import { openStepsModal } from '../components/stepsModal';
import { showCaptureFlair } from '../components/captureFlair';
import { showCelebration } from '../components/celebration';
import { openConfirm } from '../components/confirm';
import { createLogWinChip } from '../components/logWinChip';
import { openPrompt } from '../components/prompt';
import { showToast } from '../components/toast';
import type { Board, BoardCard, BoardList, Item } from '../types';
import { pointsForFinish } from '../utils/points';
import { daysSinceLabel } from '../utils/time';

const POSITION_STEP = 1024;

// Min/max width (px) for a resizable board list. The lower bound keeps the
// header readable; the upper bound stops a single column from eating the whole
// canvas. Cards naturally wrap inside this range.
const LIST_MIN_WIDTH = 220;
const LIST_MAX_WIDTH = 600;
const LIST_DEFAULT_WIDTH = 280;

function pendingChecklistLines(card: BoardCard): number {
  return (card.checklist ?? []).filter((c) => !c.done && c.text.trim()).length;
}

// Persistent selection state across re-mounts of the board.
const selectedCardIds = new Set<string>();
// Per-list "show archived" toggle.
const expandedArchivedLists = new Set<string>();

// ---- Inline SVG icons (so we don't pull in a font/lib) -------------------
const ICON_EDIT = `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11.5 1.5l3 3-9 9H2.5v-3l9-9z"/></svg>`;
const ICON_ARCHIVE = `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="3" rx="0.5"/><path d="M2.5 5.5v7a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-7"/><path d="M6.5 8.5h3"/></svg>`;
const ICON_UNLINK = `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 9.5l3-3"/><path d="M9 4.5l1-1a2.5 2.5 0 0 1 3.5 3.5l-1 1"/><path d="M7 11.5l-1 1a2.5 2.5 0 0 1-3.5-3.5l1-1"/><path d="M11.5 1.5v2"/><path d="M13.5 3.5h-2"/><path d="M4.5 12.5v2"/><path d="M2.5 14.5h2"/></svg>`;
const ICON_TRASH = `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 4.5h11"/><path d="M6.5 4.5V3a1 1 0 0 1 1-1h1a1 1 0 0 1 1 1v1.5"/><path d="M3.5 4.5l1 9a1 1 0 0 0 1 .9h5a1 1 0 0 0 1-.9l1-9"/><path d="M6.5 7v5"/><path d="M9.5 7v5"/></svg>`;
const ICON_MOVE = `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2.5" width="11" height="11" rx="1.5"/><path d="M7 8h6"/><path d="M10.5 5.5L13 8l-2.5 2.5"/></svg>`;
const ICON_RESTORE = `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8a5 5 0 1 1 1.5 3.6"/><path d="M3 5v3h3"/></svg>`;
const ICON_CHECK = `<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7"/></svg>`;
const ICON_CHEVRON_DOWN = `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6l5 5 5-5"/></svg>`;
const ICON_ARROW_LEFT = `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 8H3"/><path d="M7 4L3 8l4 4"/></svg>`;
const ICON_SEARCH = `<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5L13.5 13.5"/></svg>`;
const ICON_SEND_TO_TASKS = `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5.5 9.5l5-5"/><path d="M6.5 4.5h4v4"/><path d="M9.5 11.5H4a.5.5 0 0 1-.5-.5V5.5"/></svg>`;

// MRU tracking for the board switcher dropdown. We push the current board to
// the front of this list whenever a board mounts, so the dropdown shows the
// user's recent boards first. Capped to a sane size to keep the JSON small.
const BOARDS_MRU_KEY = 'planner:boards:mru';
const BOARDS_MRU_CAP = 50;

function readBoardsMru(): string[] {
  try {
    const raw = localStorage.getItem(BOARDS_MRU_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

function writeBoardsMru(ids: string[]): void {
  try {
    localStorage.setItem(BOARDS_MRU_KEY, JSON.stringify(ids.slice(0, BOARDS_MRU_CAP)));
  } catch {
    // Quota errors are non-fatal — MRU is a nice-to-have.
  }
}

function touchBoardsMru(boardId: string): void {
  const cur = readBoardsMru();
  if (cur[0] === boardId) return;
  writeBoardsMru([boardId, ...cur.filter((id) => id !== boardId)]);
}

function sortBoardsByMru(boards: Board[]): Board[] {
  const mru = readBoardsMru();
  const byId = new Map(boards.map((b) => [b.id, b]));
  const ordered: Board[] = [];
  const seen = new Set<string>();
  for (const id of mru) {
    const b = byId.get(id);
    if (b && !seen.has(id)) {
      ordered.push(b);
      seen.add(id);
    }
  }
  for (const b of boards) {
    if (!seen.has(b.id)) ordered.push(b);
  }
  return ordered;
}

// ---- Boards picker --------------------------------------------------------

export async function renderBoardsPicker(onChange: () => Promise<void>): Promise<HTMLElement> {
  const root = document.createElement('section');
  root.className = 'stack gap view-boards';
  const boards = (await boardApi.list()).filter((b) => !b.archivedAt);

  root.innerHTML = `
    <header class="view-header view-header-with-action">
      <div class="view-header-text">
        <h1>Boards</h1>
        <p class="muted">Trello-style kanban boards. Drag cards between lists, bring planner items in, keep things visual.</p>
      </div>
      <div class="view-header-actions" data-role="log-win-slot"></div>
    </header>
    <div class="boards-picker-toolbar row gap-sm wrap">
      <button type="button" class="primary" id="new-board">+ New board</button>
      <span class="muted small">Tip: press <kbd>#</kbd> on a board to toggle position numbers.</span>
    </div>
    <div class="boards-picker-grid" id="boards-picker-grid"></div>
  `;

  const logWinSlot = root.querySelector<HTMLElement>('[data-role="log-win-slot"]');
  if (logWinSlot) {
    logWinSlot.appendChild(createLogWinChip({ onLogged: onChange }));
  }

  const grid = root.querySelector<HTMLElement>('#boards-picker-grid')!;
  if (!boards.length) {
    grid.innerHTML = `
      <section class="card empty-state">
        <h2>No boards yet.</h2>
        <p class="muted">Create your first board to start dragging things around.</p>
      </section>
    `;
  } else {
    for (const board of boards) {
      grid.appendChild(renderBoardTile(board));
    }
  }

  root.querySelector<HTMLButtonElement>('#new-board')!.addEventListener('click', async () => {
    const name = await openPrompt({
      title: 'Create a board',
      message: 'Boards are kanban-style spaces with lists and cards.',
      label: 'Board name',
      placeholder: 'e.g. Sprint 14, Reading list',
      confirmLabel: 'Create board',
    });
    if (!name) return;
    const board = await boardApi.create({ name });
    window.location.hash = `boards/${board.id}`;
  });

  return root;
}

function renderBoardTile(board: Board): HTMLElement {
  const tile = document.createElement('a');
  tile.className = 'boards-picker-tile';
  tile.href = `#boards/${board.id}`;
  tile.innerHTML = `
    <span class="boards-picker-tile-name">${escapeHtml(board.name)}</span>
    ${board.description ? `<span class="boards-picker-tile-desc muted small">${escapeHtml(board.description)}</span>` : ''}
  `;
  return tile;
}

// ---- Single board ---------------------------------------------------------

export async function renderBoard(
  boardId: string,
  onChange: () => Promise<void>,
): Promise<HTMLElement> {
  const root = document.createElement('section');
  root.className = 'stack gap view-board';
  await mountBoard(root, boardId, onChange);
  return root;
}

async function mountBoard(
  root: HTMLElement,
  boardId: string,
  onChange: () => Promise<void>,
): Promise<void> {
  // Fetch this board's snapshot in parallel with the full board list — the
  // list is needed to populate the switcher dropdown in the header. Both
  // requests are cheap and run independently on the server.
  const [snapshot, allBoardsRaw] = await Promise.all([
    boardApi.get(boardId),
    boardApi.list().catch(() => [] as Board[]),
  ]);
  if (!snapshot) {
    root.innerHTML = `
      <header class="view-header">
        <h1>Board not found</h1>
        <p class="muted">It may have been deleted. <a href="#boards">Back to boards</a>.</p>
      </header>
    `;
    return;
  }
  const { board, lists, cards } = snapshot;
  const allBoards = allBoardsRaw.filter((b) => !b.archivedAt);
  // Bump this board to the front of the MRU list every time it mounts, so the
  // switcher shows recently visited boards first.
  touchBoardsMru(board.id);

  if (board.showPositionNumbers) document.body.classList.remove('boards-hide-positions');
  else document.body.classList.add('boards-hide-positions');

  // Drop selection IDs that no longer exist on this board (e.g. cards deleted).
  const existingIds = new Set(cards.map((c) => c.id));
  for (const id of [...selectedCardIds]) {
    if (!existingIds.has(id)) selectedCardIds.delete(id);
  }

  const visibleCardCount = cards.length;
  root.innerHTML = `
    <header class="board-header">
      <div class="board-header-left">
        <div class="board-switcher" data-role="board-switcher"></div>
        <span class="board-header-meta muted small">${lists.length} list${lists.length === 1 ? '' : 's'} \u00b7 ${visibleCardCount} card${visibleCardCount === 1 ? '' : 's'}</span>
      </div>
      <div class="board-header-center">
        <div class="board-search">
          <span class="board-search-icon" aria-hidden="true">\u{1F50D}</span>
          <input type="search" class="board-search-input" id="board-search" placeholder="Search cards\u2026" aria-label="Search cards on this board" />
        </div>
        <button type="button" class="board-create-btn" data-action="create-list" title="Add a new list">
          <span aria-hidden="true">+</span>
          <span>Create</span>
        </button>
      </div>
      <div class="board-header-right">
        <div class="board-toolbar">
          <span data-role="log-win-slot" class="board-toolbar-log-win"></span>
          <button type="button" class="board-tool" data-action="toggle-positions" title="Show / hide position numbers" aria-pressed="${board.showPositionNumbers}">
            <span class="board-tool-icon" aria-hidden="true">#</span>
            <span>${board.showPositionNumbers ? 'Hide' : 'Show'}</span>
          </button>
          <button type="button" class="board-tool" data-action="rename" title="Rename board">
            <span class="board-tool-icon" aria-hidden="true">${ICON_EDIT}</span>
            <span>Rename</span>
          </button>
          <button type="button" class="board-tool danger" data-action="delete" title="Delete board">
            <span class="board-tool-icon" aria-hidden="true">${ICON_TRASH}</span>
            <span>Delete</span>
          </button>
        </div>
      </div>
    </header>
    <div class="board-canvas" id="board-canvas"></div>
    <div class="board-bulk-bar" id="board-bulk-bar" data-visible="false" role="toolbar" aria-label="Selected cards">
      <span class="board-bulk-count" data-role="count">0 cards selected</span>
      <div class="board-bulk-actions row gap-xs">
        <button type="button" class="board-bulk-btn" data-action="bulk-archive">
          ${ICON_ARCHIVE}<span>Archive</span>
        </button>
        <button type="button" class="board-bulk-btn danger" data-action="bulk-delete">
          ${ICON_TRASH}<span>Delete</span>
        </button>
        <button type="button" class="board-bulk-btn" data-action="bulk-clear" aria-label="Clear selection">
          \u2715
        </button>
      </div>
    </div>
  `;

  const canvas = root.querySelector<HTMLElement>('#board-canvas')!;
  const refresh = async () => {
    await mountBoard(root, boardId, onChange);
  };

  const logWinSlot = root.querySelector<HTMLElement>('[data-role="log-win-slot"]');
  if (logWinSlot) {
    logWinSlot.appendChild(
      createLogWinChip({
        onLogged: async () => {
          await Promise.resolve(onChange());
          await refresh();
        },
        extraClass: 'log-win-chip-board',
      }),
    );
  }

  // Mount the board switcher trigger inside the header slot. We render
  // imperatively (rather than as innerHTML) so the dropdown can attach event
  // listeners directly without re-querying the DOM.
  const switcherSlot = root.querySelector<HTMLElement>('[data-role="board-switcher"]');
  if (switcherSlot) {
    switcherSlot.replaceWith(renderBoardSwitcher(board, allBoards));
  }

  for (const list of lists) {
    canvas.appendChild(renderListColumn(canvas, board, list, lists, cards, refresh));
  }
  canvas.appendChild(renderAddListButton(board.id, refresh));

  // Hide any leftover drop-line indicators when a drag ends without a drop
  // (e.g. the user releases over an invalid target). Per-column dragleave
  // already handles the in-bounds case.
  const hideAllDropLines = () => {
    canvas
      .querySelectorAll<HTMLElement>('.board-card-drop-line, .board-list-drop-line')
      .forEach((el) => (el.style.display = 'none'));
  };
  canvas.addEventListener('dragend', hideAllDropLines, true);
  canvas.addEventListener('drop', hideAllDropLines, true);

  updateBulkBar(root);
  wireBulkBar(root, cards, refresh);

  // Toolbar actions
  root
    .querySelector<HTMLButtonElement>('[data-action="toggle-positions"]')!
    .addEventListener('click', async () => {
      const next = !board.showPositionNumbers;
      await boardApi.patch(board.id, { showPositionNumbers: next });
      await refresh();
    });

  root.querySelector<HTMLButtonElement>('[data-action="rename"]')!.addEventListener('click', async () => {
    const name = await openPrompt({
      title: 'Rename board',
      label: 'Board name',
      initialValue: board.name,
      confirmLabel: 'Save',
    });
    if (!name || name === board.name) return;
    await boardApi.patch(board.id, { name });
    await refresh();
  });

  root.querySelector<HTMLButtonElement>('[data-action="delete"]')!.addEventListener('click', async () => {
    const ok = await openConfirm({
      title: 'Delete board?',
      message: `"${board.name}" and all its lists & cards will be deleted permanently.`,
      confirmLabel: 'Delete board',
    });
    if (!ok) return;
    await boardApi.remove(board.id);
    window.location.hash = 'boards';
  });

  // Create button (adds a new list, same flow as the trailing + Add list button).
  root.querySelector<HTMLButtonElement>('[data-action="create-list"]')!.addEventListener('click', async () => {
    const name = await openPrompt({
      title: 'Add a list',
      label: 'List name',
      placeholder: 'e.g. To do, Doing, Done',
      confirmLabel: 'Add list',
    });
    if (!name) return;
    await boardApi.createList(board.id, name);
    await refresh();
  });

  // Live card search — hide non-matching cards and dim empty lists.
  const search = root.querySelector<HTMLInputElement>('#board-search')!;
  search.addEventListener('input', () => {
    const q = search.value.trim().toLowerCase();
    const cardEls = root.querySelectorAll<HTMLElement>('.board-card');
    if (!q) {
      cardEls.forEach((el) => el.classList.remove('is-search-hidden'));
      root.querySelectorAll<HTMLElement>('.board-list-column').forEach((c) => {
        c.classList.remove('is-search-empty');
      });
      return;
    }
    cardEls.forEach((el) => {
      const title = el.querySelector('.board-card-title')?.textContent?.toLowerCase() ?? '';
      const notes = el.querySelector('.board-card-notes')?.textContent?.toLowerCase() ?? '';
      const match = title.includes(q) || notes.includes(q);
      el.classList.toggle('is-search-hidden', !match);
    });
    root.querySelectorAll<HTMLElement>('.board-list-column').forEach((col) => {
      const visible = col.querySelectorAll('.board-card:not(.is-search-hidden)').length;
      col.classList.toggle('is-search-empty', visible === 0);
    });
  });

  // Keyboard: # toggles position numbers (when not typing).
  const keyHandler = async (event: KeyboardEvent) => {
    const target = event.target as HTMLElement | null;
    const typing =
      target &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
    if (typing) return;
    if (event.key === '#') {
      event.preventDefault();
      await boardApi.patch(board.id, { showPositionNumbers: !board.showPositionNumbers });
      await refresh();
    }
  };
  document.addEventListener('keydown', keyHandler);
  // Cleanup when this view leaves: hashchange triggers refreshView which
  // replaces innerHTML — so attach a one-shot observer to drop the listener.
  const observer = new MutationObserver(() => {
    if (!document.body.contains(root)) {
      document.removeEventListener('keydown', keyHandler);
      observer.disconnect();
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
}

function renderListColumn(
  canvas: HTMLElement,
  board: Board,
  list: BoardList,
  allLists: BoardList[],
  allCards: BoardCard[],
  refresh: () => Promise<void>,
): HTMLElement {
  const col = document.createElement('div');
  col.className = 'board-list-column';
  col.dataset.listId = list.id;
  if (typeof list.width === 'number' && list.width > 0) {
    const clamped = Math.max(LIST_MIN_WIDTH, Math.min(LIST_MAX_WIDTH, list.width));
    col.style.flexBasis = `${clamped}px`;
    col.style.width = `${clamped}px`;
  }

  const listCards = allCards
    .filter((c) => c.listId === list.id)
    .sort((a, b) => a.position - b.position);
  const activeCards = listCards.filter((c) => !c.completedAt);
  const archivedCards = listCards.filter((c) => c.completedAt);
  const showArchived = expandedArchivedLists.has(list.id) && archivedCards.length > 0;

  col.innerHTML = `
    <header class="board-list-header" draggable="true" data-list-handle>
      <span class="board-list-name" data-role="list-name">${escapeHtml(list.name)}</span>
      <span class="board-list-count muted small">${activeCards.length}</span>
      <button type="button" class="board-list-menu" data-action="list-menu" title="List actions">\u22ee</button>
    </header>
    <div class="board-list-cards" data-card-drop></div>
    ${
      archivedCards.length
        ? `<button type="button" class="board-list-archived-toggle" data-action="toggle-archived">
            ${showArchived ? '\u25be Hide' : '\u25b8 Show'} ${archivedCards.length} archived
          </button>`
        : ''
    }
    <div class="board-list-add">
      <button type="button" class="board-add-card" data-action="add-card">+ Add card</button>
      <button type="button" class="board-add-from-item" data-action="from-item" title="Bring a planner item in">From planner\u2026</button>
    </div>
    <div class="board-list-resize-handle" data-resize-handle role="separator" aria-orientation="vertical" aria-label="Resize list" title="Drag to resize. Double-click to reset."></div>
  `;

  // Use activeCards for drag/drop positional math (archived stay where they are).
  const cards = activeCards;
  const cardsHost = col.querySelector<HTMLElement>('[data-card-drop]')!;
  activeCards.forEach((card, idx) => {
    cardsHost.appendChild(renderCard(board, card, idx + 1, refresh, false));
  });
  if (showArchived) {
    archivedCards.forEach((card) => {
      cardsHost.appendChild(renderCard(board, card, 0, refresh, true));
    });
  }

  col
    .querySelector<HTMLButtonElement>('[data-action="toggle-archived"]')
    ?.addEventListener('click', async () => {
      if (expandedArchivedLists.has(list.id)) expandedArchivedLists.delete(list.id);
      else expandedArchivedLists.add(list.id);
      await refresh();
    });

  // List header drag-drop (reorder lists). Use a distinct mime type.
  const header = col.querySelector<HTMLElement>('[data-list-handle]')!;
  header.addEventListener('dragstart', (event) => {
    event.dataTransfer?.setData('application/x-board-list', list.id);
    event.dataTransfer!.effectAllowed = 'move';
    col.classList.add('is-dragging');
    document.body.classList.add('boards-dragging');
  });
  header.addEventListener('dragend', () => {
    col.classList.remove('is-dragging');
    document.body.classList.remove('boards-dragging');
  });

  col.addEventListener('dragover', (event) => {
    if (!event.dataTransfer) return;
    const types = event.dataTransfer.types;
    if (types.includes('application/x-board-list')) {
      event.preventDefault();
      const rect = col.getBoundingClientRect();
      const side: 'before' | 'after' =
        event.clientX < rect.left + rect.width / 2 ? 'before' : 'after';
      col.dataset.listDropSide = side;
      showListDropLine(canvas, col, side);
    } else if (types.includes('application/x-board-card')) {
      event.preventDefault();
      showCardDropLine(cardsHost, event.clientY);
    }
  });
  col.addEventListener('dragleave', (event) => {
    // Only hide when the pointer truly leaves the column subtree, otherwise
    // moving between the column header and the cards inside flickers the line.
    const related = event.relatedTarget as Node | null;
    if (!related || !col.contains(related)) {
      delete col.dataset.listDropSide;
      hideListDropLine(canvas);
      hideCardDropLine(cardsHost);
    }
  });
  col.addEventListener('drop', async (event) => {
    if (!event.dataTransfer) return;
    const wasBefore = col.dataset.listDropSide === 'before';
    delete col.dataset.listDropSide;
    hideListDropLine(canvas);
    hideCardDropLine(cardsHost);

    const draggedListId = event.dataTransfer.getData('application/x-board-list');
    if (draggedListId && draggedListId !== list.id) {
      event.preventDefault();
      const rect = col.getBoundingClientRect();
      const placement: 'before' | 'after' = wasBefore
        ? 'before'
        : event.clientX < rect.left + rect.width / 2
          ? 'before'
          : 'after';
      const newPos = computeListMovePosition(allLists, draggedListId, list.id, placement);
      if (newPos == null) return;

      // Optimistic DOM reorder so the user sees instant motion.
      const draggedCol = col.parentElement?.querySelector<HTMLElement>(
        `.board-list-column[data-list-id="${CSS.escape(draggedListId)}"]`,
      );
      if (draggedCol) {
        if (placement === 'before') col.parentElement!.insertBefore(draggedCol, col);
        else col.parentElement!.insertBefore(draggedCol, col.nextSibling);
      }

      // Fire-and-forget the server update — no full refresh needed.
      void boardApi.moveList(draggedListId, newPos).catch(() => {
        void refresh();
      });
      return;
    }

    const cardId = event.dataTransfer.getData('application/x-board-card');
    if (cardId) {
      event.preventDefault();
      // Drop directly on column = append to end of this list.
      const last = cards[cards.length - 1];
      const newPos = last ? last.position + POSITION_STEP : POSITION_STEP;
      await boardApi.moveCard(cardId, list.id, newPos);
      await refresh();
    }
  });

  // Card drop with positional insertion.
  cardsHost.addEventListener('drop', async (event) => {
    if (!event.dataTransfer) return;
    const cardId = event.dataTransfer.getData('application/x-board-card');
    if (!cardId) return;
    event.preventDefault();
    // Stop the column-level drop handler from also running — it would
    // interpret the same drop as "append to end" and fire a second move.
    event.stopPropagation();
    hideCardDropLine(cardsHost);
    const insertBefore = findCardInsertionTarget(cardsHost, event.clientY);
    let newPos: number;
    if (!cards.length) {
      newPos = POSITION_STEP;
    } else if (!insertBefore) {
      newPos = cards[cards.length - 1].position + POSITION_STEP;
    } else {
      const beforeIndex = cards.findIndex((c) => c.id === insertBefore.dataset.cardId);
      const before = cards[beforeIndex];
      const prev = beforeIndex > 0 ? cards[beforeIndex - 1] : null;
      newPos = prev ? (prev.position + before.position) / 2 : before.position / 2;
    }
    await boardApi.moveCard(cardId, list.id, newPos);
    await refresh();
  });

  // Add-card composer
  col
    .querySelector<HTMLButtonElement>('[data-action="add-card"]')!
    .addEventListener('click', () => openAddCardComposer(col, list, refresh));

  col
    .querySelector<HTMLButtonElement>('[data-action="from-item"]')!
    .addEventListener('click', () => openBringItemPicker(list.id, refresh));

  // List menu (rename / delete)
  const listMenuBtn = col.querySelector<HTMLButtonElement>('[data-action="list-menu"]')!;
  listMenuBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    openListMenu(listMenuBtn, list, cards.length, refresh);
  });

  // Resize handle: drag horizontally to set this list's width. Double-click
  // resets to the default. We update inline width during drag for instant
  // feedback, and persist once on mouseup.
  const resizeHandle = col.querySelector<HTMLElement>('[data-resize-handle]');
  if (resizeHandle) {
    resizeHandle.addEventListener('mousedown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      const startX = event.clientX;
      const startWidth = col.getBoundingClientRect().width;
      let lastWidth = startWidth;
      document.body.classList.add('boards-list-resizing');
      col.classList.add('is-resizing');

      const onMove = (e: MouseEvent) => {
        const delta = e.clientX - startX;
        const next = Math.max(
          LIST_MIN_WIDTH,
          Math.min(LIST_MAX_WIDTH, Math.round(startWidth + delta)),
        );
        if (next === lastWidth) return;
        lastWidth = next;
        col.style.flexBasis = `${next}px`;
        col.style.width = `${next}px`;
      };
      const onUp = () => {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
        document.body.classList.remove('boards-list-resizing');
        col.classList.remove('is-resizing');
        if (Math.round(lastWidth) !== Math.round(startWidth)) {
          void boardApi.patchList(list.id, { width: Math.round(lastWidth) }).catch(() => {
            void refresh();
          });
        }
      };
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });

    // Double-click resets to the default width.
    resizeHandle.addEventListener('dblclick', async (event) => {
      event.preventDefault();
      event.stopPropagation();
      col.style.flexBasis = `${LIST_DEFAULT_WIDTH}px`;
      col.style.width = `${LIST_DEFAULT_WIDTH}px`;
      await boardApi.patchList(list.id, { width: null });
    });

    // Don't let a mousedown on the handle start the column's HTML5 drag.
    resizeHandle.addEventListener('dragstart', (event) => event.preventDefault());
  }

  return col;
}

function renderCard(
  board: Board,
  card: BoardCard,
  positionNumber: number,
  refresh: () => Promise<void>,
  isArchived: boolean,
): HTMLElement {
  const el = document.createElement('article');
  el.className = 'board-card';
  if (isArchived) el.classList.add('is-archived');
  if (selectedCardIds.has(card.id)) el.classList.add('is-selected');
  el.tabIndex = 0;
  el.draggable = !isArchived;
  el.dataset.cardId = card.id;
  el.dataset.listId = card.listId;

  const due = card.dueDate ? formatDue(card.dueDate) : null;
  const checklistDone = (card.checklist ?? []).filter((c) => c.done).length;
  const checklistTotal = (card.checklist ?? []).length;
  const rbCount = activeRoadblockCountBoard(card);
  const rbBadge = rbCount
    ? `<span class="roadblock-count" aria-label="${rbCount} active roadblock${rbCount === 1 ? '' : 's'}">${rbCount}</span>`
    : '';
  const checklistPending = pendingChecklistLines(card);
  const checklistPendingBadge = checklistPending
    ? `<span class="roadblock-count step-count" aria-label="${checklistPending} checklist line${checklistPending === 1 ? '' : 's'} to do">${checklistPending}</span>`
    : '';
  const matrixRowHtml = !isArchived
    ? `
    <div class="item-roadblocks board-card-matrix-strip" title="Created ${new Date(card.createdAt).toLocaleString()}">
      <span class="item-roadblocks-age">${escapeHtml(daysSinceLabel(card.createdAt))}</span>
      <button type="button" class="roadblock-link" data-action="board-roadblocks" title="What's blocking progress on this card?">
        What are the roadblocks?${rbBadge}
      </button>
      <div class="board-card-break-row">
        <button type="button" class="roadblock-link" data-action="board-checklist" title="Sketch concrete checklist lines">
          Break it down${checklistPendingBadge}
        </button>
        <button type="button" class="board-card-finish" data-action="finish" title="Mark this card finished — and celebrate">✓ Finished</button>
      </div>
    </div>`
    : '';

  // Action buttons differ for active vs archived cards.
  const chipsHtml = isArchived
    ? `
      <button type="button" class="board-card-chip" data-action="restore" data-tooltip="Restore card" aria-label="Restore card">${ICON_RESTORE}</button>
      <button type="button" class="board-card-chip board-card-chip-danger" data-action="delete" data-tooltip="Delete card" aria-label="Delete card">${ICON_TRASH}</button>
    `
    : `
      <button type="button" class="board-card-chip" data-action="edit" data-tooltip="Edit card" aria-label="Edit card">${ICON_EDIT}</button>
      <button type="button" class="board-card-chip" data-action="archive" data-tooltip="Archive card" aria-label="Archive card">${ICON_ARCHIVE}</button>
      ${card.linkedItemId
        ? `<button type="button" class="board-card-chip" data-action="unlink" data-tooltip="Unlink from planner item" aria-label="Unlink from planner item">${ICON_UNLINK}</button>`
        : `<button type="button" class="board-card-chip" data-action="to-task" data-tooltip="Add to tasks" aria-label="Add to tasks">${ICON_SEND_TO_TASKS}</button>`}
      <button type="button" class="board-card-chip" data-action="move" data-tooltip="Move to another board" aria-label="Move to another board">${ICON_MOVE}</button>
      <button type="button" class="board-card-chip board-card-chip-danger" data-action="delete" data-tooltip="Delete card" aria-label="Delete card">${ICON_TRASH}</button>
    `;

  el.innerHTML = `
    ${
      isArchived
        ? ''
        : `<button type="button" class="board-card-select" data-action="select" draggable="false" aria-label="Select card" aria-pressed="${selectedCardIds.has(card.id)}">
            <span class="board-card-select-check">${ICON_CHECK}</span>
          </button>`
    }
    ${!isArchived ? `<span class="board-card-position" aria-hidden="${board.showPositionNumbers ? 'false' : 'true'}">${positionNumber}</span>` : ''}
    <div class="board-card-body">
      <div class="board-card-title">${escapeHtml(card.title)}</div>
      ${card.notes ? `<div class="board-card-notes muted small">${escapeHtml(truncate(card.notes, 140))}</div>` : ''}
      ${matrixRowHtml}
      <div class="board-card-meta">
        <div class="board-card-meta-tags">
          ${due ? `<span class="board-card-due ${due.tone}" title="Due ${escapeHtml(card.dueDate ?? '')}">\u23f0 ${escapeHtml(due.label)}</span>` : ''}
          ${checklistTotal ? `<span class="board-card-checklist muted small">\u2611 ${checklistDone}/${checklistTotal}</span>` : ''}
          ${card.linkedItemId ? `<span class="board-card-link muted small" title="Linked to a planner item">\u{1F517} linked</span>` : ''}
        </div>
        <div class="board-card-chips">
          ${chipsHtml}
        </div>
      </div>
    </div>
  `;

  // Selection checkbox — never opens the editor or starts a drag.
  const selectBtn = el.querySelector<HTMLButtonElement>('[data-action="select"]');
  if (selectBtn) {
    selectBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      if (selectedCardIds.has(card.id)) selectedCardIds.delete(card.id);
      else selectedCardIds.add(card.id);
      el.classList.toggle('is-selected', selectedCardIds.has(card.id));
      selectBtn.setAttribute('aria-pressed', String(selectedCardIds.has(card.id)));
      const root = el.closest<HTMLElement>('.view-board');
      if (root) updateBulkBar(root);
    });
    // Don't let mousedown on the checkbox initiate the article's HTML5 drag.
    selectBtn.addEventListener('mousedown', (event) => event.stopPropagation());
  }

  if (!isArchived) {
    el.querySelector<HTMLButtonElement>('[data-action="board-roadblocks"]')?.addEventListener(
      'click',
      async (event) => {
        event.stopPropagation();
        if (card.linkedItemId) {
          const item = await itemStore.getAsync(card.linkedItemId);
          if (!item) {
            await showToast({ message: 'Could not load the linked planner item.' });
            return;
          }
          openRoadblocksModalForBoardCard({ card, linkedItem: item, onSaved: refresh });
        } else {
          openRoadblocksModalForBoardCard({ card, linkedItem: undefined, onSaved: refresh });
        }
      },
    );
    el.querySelector<HTMLButtonElement>('[data-action="board-checklist"]')?.addEventListener(
      'click',
      async (event) => {
        event.stopPropagation();
        if (card.linkedItemId) {
          const item = await itemStore.getAsync(card.linkedItemId);
          if (!item) {
            await showToast({ message: 'Could not load the linked planner item.' });
            return;
          }
          openStepsModal({ item, onSaved: refresh });
          return;
        }
        openChecklistModalForBoardCard({ card, onSaved: refresh });
      },
    );

    el.addEventListener('dragstart', (event) => {
      event.dataTransfer?.setData('application/x-board-card', card.id);
      event.dataTransfer!.effectAllowed = 'move';
      el.classList.add('is-dragging');
      document.body.classList.add('boards-dragging');
    });
    el.addEventListener('dragend', () => {
      el.classList.remove('is-dragging');
      document.body.classList.remove('boards-dragging');
    });
  }

  el.addEventListener('click', (event) => {
    const target = event.target as HTMLElement;
    if (target.closest('[data-action]')) return;
    openCardEditor(card, refresh);
  });

  el.querySelector<HTMLButtonElement>('[data-action="edit"]')?.addEventListener('click', (event) => {
    event.stopPropagation();
    openCardEditor(card, refresh);
  });

  const finishCard = async () => {
    const points = pointsForFinish(card);
    const prevCompletedAt = card.completedAt ?? null;
    await boardApi.patchCard(card.id, { completedAt: new Date().toISOString() });
    selectedCardIds.delete(card.id);
    // Fire refresh + celebration in parallel — see the matching comment in
    // matrix.ts. Awaiting refresh first made the archive feel sluggish on
    // larger boards because mountBoard re-fetches the whole snapshot.
    void refresh();
    void showCelebration({
      points,
      actionLabel: 'Undo',
      onAction: async () => {
        await boardApi.patchCard(card.id, { completedAt: prevCompletedAt });
        void refresh();
      },
    });
  };

  el.querySelector<HTMLButtonElement>('[data-action="archive"]')?.addEventListener('click', async (event) => {
    event.stopPropagation();
    await finishCard();
  });

  el.querySelector<HTMLButtonElement>('[data-action="finish"]')?.addEventListener('click', async (event) => {
    event.stopPropagation();
    await finishCard();
  });

  el.querySelector<HTMLButtonElement>('[data-action="restore"]')?.addEventListener('click', async (event) => {
    event.stopPropagation();
    await boardApi.patchCard(card.id, { completedAt: null });
    await refresh();
  });

  el.querySelector<HTMLButtonElement>('[data-action="delete"]')?.addEventListener('click', async (event) => {
    event.stopPropagation();
    const ok = await openConfirm({
      title: 'Delete card?',
      message: `"${card.title}" will be removed.`,
      confirmLabel: 'Delete card',
    });
    if (!ok) return;
    await boardApi.removeCard(card.id);
    selectedCardIds.delete(card.id);
    await refresh();
  });

  el.querySelector<HTMLButtonElement>('[data-action="unlink"]')?.addEventListener('click', async (event) => {
    event.stopPropagation();
    await boardApi.linkCardToItem(card.id, null);
    await refresh();
  });

  el.querySelector<HTMLButtonElement>('[data-action="to-task"]')?.addEventListener('click', async (event) => {
    event.stopPropagation();
    try {
      const created = await itemStore.create({
        title: card.title,
        kind: 'task',
        status: 'active',
        notes: card.notes,
        dueDate: card.dueDate,
        importanceScore: card.importanceScore,
        difficultyScore: card.difficultyScore,
      });
      await boardApi.linkCardToItem(card.id, created.id);
      await showToast({ message: 'Added to tasks.' });
      await refresh();
    } catch {
      await showToast({ message: 'Could not add to tasks. Try again.' });
    }
  });

  el.querySelector<HTMLButtonElement>('[data-action="move"]')?.addEventListener('click', (event) => {
    event.stopPropagation();
    void openMoveCardToBoardMenu(card, board.id, refresh);
  });

  return el;
}

function updateBulkBar(root: HTMLElement): void {
  const bar = root.querySelector<HTMLElement>('#board-bulk-bar');
  if (!bar) return;
  const count = selectedCardIds.size;
  bar.dataset.visible = count > 0 ? 'true' : 'false';
  const countEl = bar.querySelector<HTMLElement>('[data-role="count"]');
  if (countEl) countEl.textContent = `${count} card${count === 1 ? '' : 's'} selected`;
}

function wireBulkBar(
  root: HTMLElement,
  allCards: BoardCard[],
  refresh: () => Promise<void>,
): void {
  const bar = root.querySelector<HTMLElement>('#board-bulk-bar');
  if (!bar) return;

  bar.querySelector<HTMLButtonElement>('[data-action="bulk-clear"]')!.addEventListener('click', () => {
    selectedCardIds.clear();
    refresh();
  });

  bar.querySelector<HTMLButtonElement>('[data-action="bulk-archive"]')!.addEventListener('click', async () => {
    const cardsToArchive = allCards.filter(
      (c) => selectedCardIds.has(c.id) && !c.completedAt,
    );
    if (!cardsToArchive.length) return;
    const ids = cardsToArchive.map((c) => c.id);
    const totalPoints = cardsToArchive.reduce((sum, c) => sum + pointsForFinish(c), 0);
    const now = new Date().toISOString();
    await Promise.all(ids.map((id) => boardApi.patchCard(id, { completedAt: now })));
    selectedCardIds.clear();
    // Refresh + celebration in parallel so the confetti doesn't wait on
    // the whole board re-render. See matching comment in matrix.ts.
    void refresh();
    void showCelebration({
      points: totalPoints,
      message: `Archived ${ids.length} card${ids.length === 1 ? '' : 's'}.`,
      actionLabel: 'Undo',
      onAction: async () => {
        await Promise.all(ids.map((id) => boardApi.patchCard(id, { completedAt: null })));
        void refresh();
      },
    });
  });

  bar.querySelector<HTMLButtonElement>('[data-action="bulk-delete"]')!.addEventListener('click', async () => {
    const ids = [...selectedCardIds];
    if (!ids.length) return;
    const ok = await openConfirm({
      title: `Delete ${ids.length} card${ids.length === 1 ? '' : 's'}?`,
      message: 'This permanently removes the selected cards.',
      confirmLabel: 'Delete',
    });
    if (!ok) return;
    await Promise.all(ids.map((id) => boardApi.removeCard(id)));
    selectedCardIds.clear();
    await refresh();
  });
}

function findCardInsertionTarget(host: HTMLElement, clientY: number): HTMLElement | null {
  const cards = [
    ...host.querySelectorAll<HTMLElement>('.board-card:not(.is-dragging):not(.is-archived)'),
  ];
  for (const c of cards) {
    const rect = c.getBoundingClientRect();
    if (clientY < rect.top + rect.height / 2) return c;
  }
  return null;
}

// ---- Drop-line indicators ------------------------------------------------
// The cardsHost / canvas each get a single floating line element that we
// position to show *exactly* where the dragged item will land. Replaces the
// older "highlight the whole column" approach which made it hard to tell
// whether a card would slot above or below the hovered card.

function getOrCreateCardDropLine(cardsHost: HTMLElement): HTMLElement {
  let line = cardsHost.querySelector<HTMLElement>(':scope > .board-card-drop-line');
  if (!line) {
    line = document.createElement('div');
    line.className = 'board-card-drop-line';
    line.setAttribute('aria-hidden', 'true');
    cardsHost.appendChild(line);
  }
  return line;
}

function showCardDropLine(cardsHost: HTMLElement, clientY: number): void {
  const line = getOrCreateCardDropLine(cardsHost);
  const cards = [
    ...cardsHost.querySelectorAll<HTMLElement>(
      ':scope > .board-card:not(.is-dragging):not(.is-archived)',
    ),
  ];
  let top: number;
  if (!cards.length) {
    top = 4;
  } else {
    let target: HTMLElement | null = null;
    for (const c of cards) {
      const rect = c.getBoundingClientRect();
      if (clientY < rect.top + rect.height / 2) {
        target = c;
        break;
      }
    }
    if (target) {
      // Land in the gap above the target card. cardsHost has gap: 8px;
      // place the line ~4px above the card so it sits centered in the gap.
      top = target.offsetTop - 4;
    } else {
      const last = cards[cards.length - 1];
      top = last.offsetTop + last.offsetHeight + 4;
    }
  }
  line.style.top = `${top}px`;
  line.style.display = 'block';
}

function hideCardDropLine(cardsHost: HTMLElement): void {
  const line = cardsHost.querySelector<HTMLElement>(':scope > .board-card-drop-line');
  if (line) line.style.display = 'none';
}

function getOrCreateListDropLine(canvas: HTMLElement): HTMLElement {
  let line = canvas.querySelector<HTMLElement>(':scope > .board-list-drop-line');
  if (!line) {
    line = document.createElement('div');
    line.className = 'board-list-drop-line';
    line.setAttribute('aria-hidden', 'true');
    canvas.appendChild(line);
  }
  return line;
}

function showListDropLine(
  canvas: HTMLElement,
  col: HTMLElement,
  side: 'before' | 'after',
): void {
  const line = getOrCreateListDropLine(canvas);
  // canvas has gap: 12px between columns; offset the line by half so it sits
  // centered in the gap (or snug to the canvas edge for first/last column).
  const left =
    side === 'before' ? col.offsetLeft - 6 : col.offsetLeft + col.offsetWidth + 6;
  line.style.left = `${left}px`;
  line.style.display = 'block';
}

function hideListDropLine(canvas: HTMLElement): void {
  const line = canvas.querySelector<HTMLElement>(':scope > .board-list-drop-line');
  if (line) line.style.display = 'none';
}

function computeListMovePosition(
  lists: BoardList[],
  draggedId: string,
  targetId: string,
  placement: 'before' | 'after',
): number | null {
  if (draggedId === targetId) return null;
  const sorted = [...lists]
    .sort((a, b) => a.position - b.position)
    .filter((l) => l.id !== draggedId);
  const targetIndex = sorted.findIndex((l) => l.id === targetId);
  if (targetIndex < 0) return null;
  const target = sorted[targetIndex];
  if (placement === 'before') {
    const prev = targetIndex > 0 ? sorted[targetIndex - 1] : null;
    return prev ? (prev.position + target.position) / 2 : target.position - POSITION_STEP;
  }
  const next = targetIndex < sorted.length - 1 ? sorted[targetIndex + 1] : null;
  return next ? (target.position + next.position) / 2 : target.position + POSITION_STEP;
}

function renderAddListButton(boardId: string, refresh: () => Promise<void>): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'board-add-list';
  wrap.innerHTML = `<button type="button" class="board-add-list-btn">+ Add list</button>`;
  wrap.querySelector<HTMLButtonElement>('button')!.addEventListener('click', async () => {
    const name = await openPrompt({
      title: 'Add a list',
      label: 'List name',
      placeholder: 'e.g. To do, Doing, Done',
      confirmLabel: 'Add list',
    });
    if (!name) return;
    await boardApi.createList(boardId, name);
    await refresh();
  });
  return wrap;
}

function openListMenu(
  anchor: HTMLElement,
  list: BoardList,
  cardCount: number,
  refresh: () => Promise<void>,
): void {
  // Close any existing open menu first.
  document.querySelectorAll('.board-list-menu-popover').forEach((el) => el.remove());

  const pop = document.createElement('div');
  pop.className = 'popover board-list-menu-popover';
  pop.innerHTML = `
    <button type="button" data-action="rename">Rename list\u2026</button>
    <div class="popover-divider"></div>
    <button type="button" class="danger" data-action="delete">Delete list</button>
  `;
  document.body.appendChild(pop);

  const rect = anchor.getBoundingClientRect();
  pop.style.position = 'fixed';
  pop.style.top = `${rect.bottom + 4}px`;
  pop.style.left = `${Math.max(8, rect.right - pop.offsetWidth)}px`;
  pop.style.zIndex = '300';

  const close = () => {
    pop.remove();
    document.removeEventListener('click', onDocClick, true);
    document.removeEventListener('keydown', onKey, true);
  };
  const onDocClick = (event: MouseEvent) => {
    if (!pop.contains(event.target as Node)) close();
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape') close();
  };
  document.addEventListener('click', onDocClick, true);
  document.addEventListener('keydown', onKey, true);

  pop.querySelector<HTMLButtonElement>('[data-action="rename"]')!.addEventListener('click', async () => {
    close();
    const name = await openPrompt({
      title: 'Rename list',
      label: 'List name',
      initialValue: list.name,
      confirmLabel: 'Save',
    });
    if (!name || name === list.name) return;
    await boardApi.patchList(list.id, { name });
    await refresh();
  });

  pop.querySelector<HTMLButtonElement>('[data-action="delete"]')!.addEventListener('click', async () => {
    close();
    const ok = await openConfirm({
      title: 'Delete list?',
      message: `"${list.name}" and its ${cardCount} card(s) will be deleted.`,
      confirmLabel: 'Delete list',
    });
    if (!ok) return;
    await boardApi.removeList(list.id);
    await refresh();
  });
}

// ---- Board switcher dropdown ----------------------------------------------
//
// Replaces the old "← Boards" back button + plain title with a clickable
// dropdown, similar to the project switchers in Linear / Notion / Figma. The
// dropdown shows boards in MRU order, with sticky search at top and a
// "Back to all boards" footer.

let activeBoardSwitcherClose: (() => void) | null = null;

function renderBoardSwitcher(currentBoard: Board, allBoards: Board[]): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'board-switcher';

  // If there's only one board total there's nothing to switch to. Render the
  // title as plain text so the UI doesn't dangle a useless dropdown affordance.
  if (allBoards.length <= 1) {
    wrap.innerHTML = `<h1 class="board-title" data-role="title">${escapeHtml(currentBoard.name)}</h1>`;
    return wrap;
  }

  const accent = boardAccent(currentBoard.name);
  const initials = boardInitials(currentBoard.name);
  wrap.innerHTML = `
    <button type="button" class="board-switcher-trigger" aria-haspopup="listbox" aria-expanded="false" title="Switch board">
      <span class="board-switcher-trigger-avatar" style="--board-switcher-accent: ${accent}">${escapeHtml(initials)}</span>
      <h1 class="board-title board-switcher-trigger-name" data-role="title">${escapeHtml(currentBoard.name)}</h1>
      <span class="board-switcher-trigger-chevron" aria-hidden="true">${ICON_CHEVRON_DOWN}</span>
    </button>
  `;

  const trigger = wrap.querySelector<HTMLButtonElement>('.board-switcher-trigger')!;
  trigger.addEventListener('click', (event) => {
    event.stopPropagation();
    if (trigger.getAttribute('aria-expanded') === 'true') {
      activeBoardSwitcherClose?.();
    } else {
      openBoardSwitcher(trigger, currentBoard, allBoards);
    }
  });

  return wrap;
}

function openBoardSwitcher(
  trigger: HTMLButtonElement,
  currentBoard: Board,
  allBoards: Board[],
): void {
  // Close any other instance first (defensive — shouldn't happen, but cheap).
  activeBoardSwitcherClose?.();

  trigger.setAttribute('aria-expanded', 'true');
  const sorted = sortBoardsByMru(allBoards);

  const pop = document.createElement('div');
  pop.className = 'board-switcher-popover';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', 'Switch board');
  pop.innerHTML = `
    <div class="board-switcher-search">
      <span class="board-switcher-search-icon" aria-hidden="true">${ICON_SEARCH}</span>
      <input type="search" class="board-switcher-search-input" placeholder="Filter boards\u2026" autocomplete="off" aria-label="Filter boards" />
    </div>
    <div class="board-switcher-list" role="listbox" aria-label="Boards"></div>
    <div class="board-switcher-empty" hidden></div>
    <a class="board-switcher-footer" href="#boards">
      <span class="board-switcher-footer-icon" aria-hidden="true">${ICON_ARROW_LEFT}</span>
      <span>Back to all boards</span>
    </a>
  `;
  document.body.appendChild(pop);

  // Position: anchored to the trigger's bottom-left, but kept on-screen by
  // clamping if the popover would overflow the viewport horizontally.
  const rect = trigger.getBoundingClientRect();
  const POP_WIDTH = 320;
  const margin = 8;
  const left = Math.max(
    margin,
    Math.min(rect.left, window.innerWidth - POP_WIDTH - margin),
  );
  pop.style.position = 'fixed';
  pop.style.top = `${rect.bottom + 6}px`;
  pop.style.left = `${left}px`;
  pop.style.zIndex = '320';

  // Animate in on the next frame so the initial transform/opacity get applied.
  requestAnimationFrame(() => pop.classList.add('is-open'));

  const list = pop.querySelector<HTMLElement>('.board-switcher-list')!;
  const empty = pop.querySelector<HTMLElement>('.board-switcher-empty')!;
  const search = pop.querySelector<HTMLInputElement>('.board-switcher-search-input')!;
  const footer = pop.querySelector<HTMLAnchorElement>('.board-switcher-footer')!;

  for (const b of sorted) {
    list.appendChild(renderBoardSwitcherRow(b, b.id === currentBoard.id));
  }

  const visibleRows = (): HTMLElement[] =>
    Array.from(list.querySelectorAll<HTMLElement>('.board-switcher-row')).filter((r) => !r.hidden);

  let activeIdx = -1;
  const setActive = (idx: number) => {
    const r = visibleRows();
    if (!r.length) {
      activeIdx = -1;
      return;
    }
    activeIdx = ((idx % r.length) + r.length) % r.length;
    r.forEach((el, i) => {
      const on = i === activeIdx;
      el.classList.toggle('is-active', on);
      if (on) el.scrollIntoView({ block: 'nearest' });
    });
  };

  const applyFilter = () => {
    const q = search.value.trim().toLowerCase();
    let visible = 0;
    for (const row of list.querySelectorAll<HTMLElement>('.board-switcher-row')) {
      const name = (row.dataset.boardName || '').toLowerCase();
      const desc = (row.dataset.boardDesc || '').toLowerCase();
      const match = !q || name.includes(q) || desc.includes(q);
      row.hidden = !match;
      if (match) visible++;
    }
    if (q && visible === 0) {
      empty.hidden = false;
      empty.textContent = `No boards match "${q}"`;
      list.hidden = true;
    } else {
      empty.hidden = true;
      list.hidden = false;
    }
    // Default the highlight to the first non-current visible row so Enter
    // navigates to a real destination instead of no-op'ing on the current.
    const r = visibleRows();
    let firstSelectable = r.findIndex((el) => !el.classList.contains('is-current'));
    if (firstSelectable === -1) firstSelectable = 0;
    setActive(firstSelectable);
  };

  applyFilter();

  const navigateTo = (boardId: string) => {
    if (boardId === currentBoard.id) return;
    close();
    if (window.location.hash === `#boards/${boardId}`) return;
    window.location.hash = `boards/${boardId}`;
  };

  search.addEventListener('input', applyFilter);

  list.addEventListener('click', (event) => {
    const row = (event.target as HTMLElement).closest<HTMLElement>('.board-switcher-row');
    if (!row || row.classList.contains('is-current')) return;
    const id = row.dataset.boardId;
    if (id) navigateTo(id);
  });

  list.addEventListener('mousemove', (event) => {
    const row = (event.target as HTMLElement).closest<HTMLElement>('.board-switcher-row');
    if (!row || row.hidden) return;
    const r = visibleRows();
    const idx = r.indexOf(row);
    if (idx >= 0 && idx !== activeIdx) setActive(idx);
  });

  // Footer is a real anchor for accessibility, but the click handler closes the
  // popover before nav so it doesn't get orphaned in the DOM after navigation.
  footer.addEventListener('click', () => {
    close();
  });

  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      trigger.focus();
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive(activeIdx + 1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive(activeIdx - 1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      setActive(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      setActive(visibleRows().length - 1);
    } else if (event.key === 'Enter') {
      const r = visibleRows();
      const target = r[activeIdx];
      if (target && !target.classList.contains('is-current')) {
        event.preventDefault();
        const id = target.dataset.boardId;
        if (id) navigateTo(id);
      }
    }
  };

  const onDocMouseDown = (event: MouseEvent) => {
    const t = event.target as Node;
    if (pop.contains(t) || trigger.contains(t)) return;
    close();
  };

  const close = () => {
    pop.classList.remove('is-open');
    pop.remove();
    trigger.setAttribute('aria-expanded', 'false');
    document.removeEventListener('mousedown', onDocMouseDown, true);
    document.removeEventListener('keydown', onKey, true);
    if (activeBoardSwitcherClose === close) activeBoardSwitcherClose = null;
  };

  activeBoardSwitcherClose = close;
  document.addEventListener('mousedown', onDocMouseDown, true);
  document.addEventListener('keydown', onKey, true);

  // The `autofocus` attribute is unreliable when the input is added
  // asynchronously, so force focus after mount.
  setTimeout(() => search.focus(), 0);
}

function renderBoardSwitcherRow(board: Board, isCurrent: boolean): HTMLElement {
  const row = document.createElement('button');
  row.type = 'button';
  row.className = 'board-switcher-row';
  row.dataset.boardId = board.id;
  row.dataset.boardName = board.name;
  row.dataset.boardDesc = board.description ?? '';
  row.setAttribute('role', 'option');
  if (isCurrent) {
    row.classList.add('is-current');
    row.setAttribute('aria-current', 'true');
    row.setAttribute('aria-disabled', 'true');
  }
  const accent = boardAccent(board.name);
  const initials = boardInitials(board.name);
  const sub = board.description?.trim();
  row.style.setProperty('--board-switcher-accent', accent);
  row.innerHTML = `
    <span class="board-switcher-row-avatar">${escapeHtml(initials)}</span>
    <span class="board-switcher-row-text">
      <span class="board-switcher-row-name">${escapeHtml(board.name)}</span>
      ${sub ? `<span class="board-switcher-row-sub">${escapeHtml(truncate(sub, 60))}</span>` : ''}
    </span>
    ${
      isCurrent
        ? `<span class="board-switcher-row-current" title="Current board" aria-label="Current board">${ICON_CHECK}</span>`
        : ''
    }
  `;
  return row;
}

function openAddCardComposer(
  col: HTMLElement,
  list: BoardList,
  refresh: () => Promise<void>,
): void {
  const host = col.querySelector<HTMLElement>('.board-list-add')!;
  if (host.querySelector('.board-add-card-form')) return;
  const form = document.createElement('form');
  form.className = 'board-add-card-form stack gap-sm';
  form.innerHTML = `
    <textarea name="title" rows="2" placeholder="Card title" required></textarea>
    <div class="row gap-sm">
      <button type="submit" class="primary">Add</button>
      <button type="button" data-role="cancel">Cancel</button>
    </div>
  `;
  host.prepend(form);
  const ta = form.querySelector<HTMLTextAreaElement>('textarea')!;
  ta.focus();
  const submit = async () => {
    const title = ta.value.trim();
    if (!title) return;
    await boardApi.createCard(list.id, { title });
    showCaptureFlair({ anchor: ta });
    await refresh();
  };
  ta.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      void submit();
    }
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void submit();
  });
  form.querySelector<HTMLButtonElement>('[data-role="cancel"]')!.addEventListener('click', () =>
    form.remove(),
  );
}

function openCardEditor(card: BoardCard, refresh: () => Promise<void>): void {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true">
      <header class="modal-header">
        <h2>Edit card</h2>
        <button type="button" class="modal-close" aria-label="Close">&times;</button>
      </header>
      <form class="modal-body stack gap-sm" data-role="card-form">
        <label class="stack gap-xs">
          <span>Title</span>
          <input type="text" name="title" required value="${escapeAttr(card.title)}" />
        </label>
        <label class="stack gap-xs">
          <span>Notes</span>
          <textarea name="notes" rows="6">${escapeHtml(card.notes)}</textarea>
        </label>
        <label class="stack gap-xs">
          <span>Due date</span>
          <input type="date" name="dueDate" value="${card.dueDate ? card.dueDate.slice(0, 10) : ''}" />
        </label>
        <p class="muted small">When you archive this card, finish points use importance + difficulty (1\u201310 each). Leave blank to count as unrated.</p>
        <label class="stack gap-xs">
          <span>Importance</span>
          <input type="number" name="importanceScore" min="1" max="10" step="1" placeholder="Unrated" value="${typeof card.importanceScore === 'number' ? String(card.importanceScore) : ''}" />
        </label>
        <label class="stack gap-xs">
          <span>Difficulty</span>
          <input type="number" name="difficultyScore" min="1" max="10" step="1" placeholder="Unrated" value="${typeof card.difficultyScore === 'number' ? String(card.difficultyScore) : ''}" />
        </label>
        <footer class="row gap-sm justify-end">
          <button type="button" data-role="cancel">Cancel</button>
          <button type="submit" class="primary">Save</button>
        </footer>
      </form>
    </div>
  `;
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
  });
  overlay.querySelector('.modal-close')!.addEventListener('click', close);
  overlay.querySelector('[data-role="cancel"]')!.addEventListener('click', close);

  const form = overlay.querySelector<HTMLFormElement>('[data-role="card-form"]')!;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const title = String(data.get('title') ?? '').trim();
    const notes = String(data.get('notes') ?? '');
    const dueRaw = String(data.get('dueDate') ?? '').trim();
    const impRaw = String(data.get('importanceScore') ?? '').trim();
    const diffRaw = String(data.get('difficultyScore') ?? '').trim();
    const parseScore = (raw: string): number | null => {
      if (!raw) return null;
      const n = parseInt(raw, 10);
      if (!Number.isFinite(n)) return null;
      return Math.min(10, Math.max(1, n));
    };
    if (!title) return;
    await boardApi.patchCard(card.id, {
      title,
      notes,
      dueDate: dueRaw ? new Date(dueRaw).toISOString() : null,
      importanceScore: parseScore(impRaw),
      difficultyScore: parseScore(diffRaw),
    });
    close();
    await refresh();
  });
}

function openBringItemPicker(listId: string, refresh: () => Promise<void>): void {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true">
      <header class="modal-header">
        <h2>Bring an item from your planner</h2>
        <button type="button" class="modal-close" aria-label="Close">&times;</button>
      </header>
      <div class="modal-body stack gap-sm">
        <input type="search" id="bring-item-search" placeholder="Filter by title..." />
        <div id="bring-item-list" class="bring-item-list stack gap-xs"></div>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
  });
  overlay.querySelector('.modal-close')!.addEventListener('click', close);

  const search = overlay.querySelector<HTMLInputElement>('#bring-item-search')!;
  const list = overlay.querySelector<HTMLElement>('#bring-item-list')!;

  void itemStore.list().then((items) => {
    const candidates = items
      .filter((it) => it.status !== 'done' && it.kind !== 'inbox')
      .sort(
        (a, b) => new Date(b.lastTouchedAt).getTime() - new Date(a.lastTouchedAt).getTime(),
      );
    const renderRows = (filter: string) => {
      const q = filter.trim().toLowerCase();
      const filtered = q
        ? candidates.filter((it) => it.title.toLowerCase().includes(q))
        : candidates;
      list.innerHTML = filtered.length
        ? filtered
            .slice(0, 50)
            .map(
              (it) => `
          <button type="button" class="bring-item-row" data-item-id="${it.id}">
            <span class="bring-item-title">${escapeHtml(it.title)}</span>
            <span class="bring-item-meta muted small">${escapeHtml(it.kind)} \u00b7 ${escapeHtml(it.status)}</span>
          </button>
        `,
            )
            .join('')
        : '<p class="muted small">No matching items.</p>';
      list.querySelectorAll<HTMLButtonElement>('.bring-item-row').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.dataset.itemId!;
          await boardApi.createCardFromItem(listId, id);
          close();
          await refresh();
          await showToast({ message: 'Card created from planner item.' });
        });
      });
    };
    renderRows('');
    search.addEventListener('input', () => renderRows(search.value));
  });
}

// ---- "Send to board" picker (used by itemCard / matrix menus) -------------

const ICON_CHEVRON_RIGHT = `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3l5 5-5 5"/></svg>`;
const ICON_CHEVRON_LEFT = `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 3L5 8l5 5"/></svg>`;
const ICON_LIST = `<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4.5h10"/><path d="M3 8h10"/><path d="M3 11.5h7"/></svg>`;

// Soft palette that reads well on both dark and light themes.
const SEND_BOARD_PALETTE = [
  '#d4a85f',
  '#7aa2f7',
  '#9ece6a',
  '#bb9af7',
  '#f7768e',
  '#7dcfff',
  '#e0af68',
  '#73daca',
];

function boardAccent(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return SEND_BOARD_PALETTE[h % SEND_BOARD_PALETTE.length];
}

function boardInitials(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '?';
  const parts = trimmed.split(/\s+/).slice(0, 2);
  const initials = parts
    .map((p) => p[0])
    .join('')
    .toUpperCase();
  return initials || trimmed[0]!.toUpperCase();
}

function renderSendBoardRow(board: Board): string {
  const accent = boardAccent(board.name);
  const initials = boardInitials(board.name);
  const sub = board.description?.trim()
    ? `<span class="send-row-sub">${escapeHtml(truncate(board.description.trim(), 60))}</span>`
    : '';
  return `
    <button type="button" class="send-row" data-board-id="${board.id}">
      <span class="send-row-avatar" style="--send-accent: ${accent}">${escapeHtml(initials)}</span>
      <span class="send-row-text">
        <span class="send-row-name">${escapeHtml(board.name)}</span>
        ${sub}
      </span>
      <span class="send-row-chevron" aria-hidden="true">${ICON_CHEVRON_RIGHT}</span>
    </button>
  `;
}

function renderSendListRow(list: BoardList, cardCount: number): string {
  const meta =
    cardCount > 0
      ? `<span class="send-row-sub">${ICON_LIST} ${cardCount} card${cardCount === 1 ? '' : 's'}</span>`
      : '';
  return `
    <button type="button" class="send-row" data-list-id="${list.id}">
      <span class="send-row-text">
        <span class="send-row-name">${escapeHtml(list.name)}</span>
        ${meta}
      </span>
      <span class="send-row-chevron" aria-hidden="true">${ICON_CHEVRON_RIGHT}</span>
    </button>
  `;
}

export async function openSendToBoardMenu(item: Item): Promise<void> {
  const boards = (await boardApi.list()).filter((b) => !b.archivedAt);
  if (!boards.length) {
    await showToast({ message: 'No boards yet. Create one in the Boards tab first.' });
    return;
  }
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay send-to-board-overlay';
  overlay.innerHTML = `
    <div class="modal modal-sm send-to-board-modal" role="dialog" aria-modal="true">
      <header class="modal-header send-to-board-header">
        <div class="send-to-board-titles">
          <span class="send-to-board-eyebrow">Send to a board</span>
          <span class="send-to-board-item" title="${escapeHtml(item.title)}">${escapeHtml(truncate(item.title, 70))}</span>
        </div>
        <button type="button" class="modal-close" aria-label="Close">&times;</button>
      </header>
      <div class="modal-body stack gap-sm send-to-board-body" id="send-step-host">
        <p class="muted small send-step-hint">Pick a board.</p>
        <div class="stack gap-xs send-row-list" id="send-board-list">
          ${boards.map((b) => renderSendBoardRow(b)).join('')}
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };
  const close = () => {
    overlay.remove();
    document.removeEventListener('keydown', onKey);
  };
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
  });
  overlay.querySelector('.modal-close')!.addEventListener('click', close);
  document.addEventListener('keydown', onKey);

  const renderStep1 = () => {
    const host = overlay.querySelector<HTMLElement>('#send-step-host')!;
    host.innerHTML = `
      <p class="muted small send-step-hint">Pick a board.</p>
      <div class="stack gap-xs send-row-list">
        ${boards.map((b) => renderSendBoardRow(b)).join('')}
      </div>
    `;
    bindStep1();
  };

  const bindStep1 = () => {
    overlay.querySelectorAll<HTMLButtonElement>('[data-board-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const boardId = btn.dataset.boardId!;
        const snapshot = await boardApi.get(boardId);
        const lists = snapshot?.lists ?? [];
        const host = overlay.querySelector<HTMLElement>('#send-step-host')!;
        if (!snapshot) return;
        if (!lists.length) {
          host.innerHTML = `
            <button type="button" class="send-back" data-action="back">
              <span class="send-back-icon" aria-hidden="true">${ICON_CHEVRON_LEFT}</span>
              <span>All boards</span>
            </button>
            <p class="muted small send-step-hint">"${escapeHtml(snapshot.board.name)}" has no lists yet. Open the board and add one first.</p>
          `;
          host.querySelector('[data-action="back"]')!.addEventListener('click', renderStep1);
          return;
        }
        const accent = boardAccent(snapshot.board.name);
        const cardsByList = new Map<string, number>();
        for (const c of snapshot.cards) {
          if (c.completedAt) continue;
          cardsByList.set(c.listId, (cardsByList.get(c.listId) ?? 0) + 1);
        }
        host.innerHTML = `
          <button type="button" class="send-back" data-action="back">
            <span class="send-back-icon" aria-hidden="true">${ICON_CHEVRON_LEFT}</span>
            <span>All boards</span>
          </button>
          <div class="send-step-board" style="--send-accent: ${accent}">
            <span class="send-row-avatar" style="--send-accent: ${accent}">${escapeHtml(boardInitials(snapshot.board.name))}</span>
            <span class="send-step-board-name">${escapeHtml(snapshot.board.name)}</span>
          </div>
          <p class="muted small send-step-hint">Pick a list.</p>
          <div class="stack gap-xs send-row-list">
            ${lists.map((l) => renderSendListRow(l, cardsByList.get(l.id) ?? 0)).join('')}
          </div>
        `;
        host.querySelector('[data-action="back"]')!.addEventListener('click', renderStep1);
        host.querySelectorAll<HTMLButtonElement>('[data-list-id]').forEach((lbtn) => {
          lbtn.addEventListener('click', async () => {
            const listId = lbtn.dataset.listId!;
            await boardApi.createCardFromItem(listId, item.id);
            close();
            await showToast({ message: `Sent to ${snapshot.board.name}.` });
          });
        });
      });
    });
  };

  bindStep1();
}

// ---- "Move to another board" picker (per-card chip on the kanban) ---------
//
// Mirrors openSendToBoardMenu visually so the two flows feel like one family
// of pickers, but operates on an existing BoardCard (relocating it across
// boards) rather than creating a new card from a planner Item. Reuses the
// same `.send-row` / `.send-back` / `.send-step-*` styles.

export async function openMoveCardToBoardMenu(
  card: BoardCard,
  currentBoardId: string,
  refresh: () => Promise<void>,
): Promise<void> {
  const allBoards = (await boardApi.list()).filter((b) => !b.archivedAt);
  const boards = allBoards.filter((b) => b.id !== currentBoardId);
  if (!boards.length) {
    await showToast({
      message: allBoards.length
        ? 'No other boards to move this card to. Create another board first.'
        : 'No boards yet. Create one in the Boards tab first.',
    });
    return;
  }
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay send-to-board-overlay';
  overlay.innerHTML = `
    <div class="modal modal-sm send-to-board-modal" role="dialog" aria-modal="true">
      <header class="modal-header send-to-board-header">
        <div class="send-to-board-titles">
          <span class="send-to-board-eyebrow">Move card to another board</span>
          <span class="send-to-board-item" title="${escapeHtml(card.title)}">${escapeHtml(truncate(card.title, 70))}</span>
        </div>
        <button type="button" class="modal-close" aria-label="Close">&times;</button>
      </header>
      <div class="modal-body stack gap-sm send-to-board-body" id="move-step-host">
        <p class="muted small send-step-hint">Pick a board.</p>
        <div class="stack gap-xs send-row-list">
          ${boards.map((b) => renderSendBoardRow(b)).join('')}
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };
  const close = () => {
    overlay.remove();
    document.removeEventListener('keydown', onKey);
  };
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
  });
  overlay.querySelector('.modal-close')!.addEventListener('click', close);
  document.addEventListener('keydown', onKey);

  const renderStep1 = () => {
    const host = overlay.querySelector<HTMLElement>('#move-step-host')!;
    host.innerHTML = `
      <p class="muted small send-step-hint">Pick a board.</p>
      <div class="stack gap-xs send-row-list">
        ${boards.map((b) => renderSendBoardRow(b)).join('')}
      </div>
    `;
    bindStep1();
  };

  const bindStep1 = () => {
    overlay.querySelectorAll<HTMLButtonElement>('[data-board-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const boardId = btn.dataset.boardId!;
        const snapshot = await boardApi.get(boardId);
        if (!snapshot) return;
        const lists = snapshot.lists;
        const host = overlay.querySelector<HTMLElement>('#move-step-host')!;
        if (!lists.length) {
          host.innerHTML = `
            <button type="button" class="send-back" data-action="back">
              <span class="send-back-icon" aria-hidden="true">${ICON_CHEVRON_LEFT}</span>
              <span>All boards</span>
            </button>
            <p class="muted small send-step-hint">"${escapeHtml(snapshot.board.name)}" has no lists yet. Open the board and add one first.</p>
          `;
          host.querySelector('[data-action="back"]')!.addEventListener('click', renderStep1);
          return;
        }
        const accent = boardAccent(snapshot.board.name);
        const cardsByList = new Map<string, number>();
        for (const c of snapshot.cards) {
          if (c.completedAt) continue;
          cardsByList.set(c.listId, (cardsByList.get(c.listId) ?? 0) + 1);
        }
        host.innerHTML = `
          <button type="button" class="send-back" data-action="back">
            <span class="send-back-icon" aria-hidden="true">${ICON_CHEVRON_LEFT}</span>
            <span>All boards</span>
          </button>
          <div class="send-step-board" style="--send-accent: ${accent}">
            <span class="send-row-avatar" style="--send-accent: ${accent}">${escapeHtml(boardInitials(snapshot.board.name))}</span>
            <span class="send-step-board-name">${escapeHtml(snapshot.board.name)}</span>
          </div>
          <p class="muted small send-step-hint">Pick a list.</p>
          <div class="stack gap-xs send-row-list">
            ${lists.map((l) => renderSendListRow(l, cardsByList.get(l.id) ?? 0)).join('')}
          </div>
        `;
        host.querySelector('[data-action="back"]')!.addEventListener('click', renderStep1);
        host.querySelectorAll<HTMLButtonElement>('[data-list-id]').forEach((lbtn) => {
          lbtn.addEventListener('click', async () => {
            const listId = lbtn.dataset.listId!;
            // Append to the end of the chosen list.
            const lastInList = snapshot.cards
              .filter((c) => c.listId === listId)
              .sort((a, b) => a.position - b.position)
              .at(-1);
            const newPos = lastInList ? lastInList.position + POSITION_STEP : POSITION_STEP;
            try {
              await boardApi.moveCard(card.id, listId, newPos);
              close();
              await refresh();
              await showToast({ message: `Moved to ${snapshot.board.name}.` });
            } catch {
              await showToast({ message: 'Could not move the card. Try again.' });
            }
          });
        });
      });
    });
  };

  bindStep1();
}

// ---- helpers --------------------------------------------------------------

function formatDue(iso: string): { label: string; tone: string } {
  const date = new Date(iso);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const day = 24 * 60 * 60 * 1000;
  const diffDays = Math.floor((date.getTime() - startOfToday) / day);
  if (diffDays < 0) return { label: `${-diffDays}d overdue`, tone: 'is-overdue' };
  if (diffDays === 0) return { label: 'today', tone: 'is-today' };
  if (diffDays === 1) return { label: 'tomorrow', tone: '' };
  if (diffDays < 7) return { label: `in ${diffDays}d`, tone: '' };
  return {
    label: date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
    tone: '',
  };
}

function truncate(value: string, n: number): string {
  if (value.length <= n) return value;
  return value.slice(0, n - 1) + '\u2026';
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
