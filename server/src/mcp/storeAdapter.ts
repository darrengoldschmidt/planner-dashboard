import type { PlannerStore } from '../store.js';
import type { CloudPlannerStore } from '../cloudStore.js';
import type {
  Board,
  BoardCard,
  BoardList,
  ChecklistItem,
  EmailThread,
  Item,
  ItemStatus,
  Quadrant,
  Roadblock,
  Settings,
  TodayBuckets,
  Workspace,
} from '../types.js';

// Unified async surface used by MCP tools so the same handlers work for
// both the local SQLite store (sync under the hood) and the Supabase-backed
// cloud store (async). MCP HTTP request dispatches to one or the other based
// on which credential authed the request.
export type AsyncPlannerStore = {
  workspaceApi: {
    list(): Promise<Workspace[]>;
    getActiveId(): Promise<string>;
    setActive(id: string): Promise<void>;
    create(name: string): Promise<Workspace>;
    update(
      id: string,
      patch: Partial<Pick<Workspace, 'name' | 'gmailClientId' | 'gmailTrackingLabel'>>,
    ): Promise<Workspace | undefined>;
    remove(id: string): Promise<void>;
  };
  itemApi: {
    list(workspaceId?: string): Promise<Item[]>;
    get(id: string): Promise<Item | undefined>;
    upsert(item: Item, touch?: boolean): Promise<Item>;
    create(partial: Pick<Item, 'title' | 'kind'> & Partial<Item>): Promise<Item>;
    setStatus(id: string, status: ItemStatus): Promise<void>;
    appendNote(id: string, note: string): Promise<void>;
    remove(id: string): Promise<void>;
    todayBuckets(workspaceId?: string): Promise<TodayBuckets>;
    focusList(workspaceId?: string): Promise<Item[]>;
    setPinned(id: string, pinned: boolean): Promise<{ pinned: boolean; focusFull: boolean }>;
    setQuadrant(id: string, quadrant: Quadrant | null): Promise<void>;
    setColor(id: string, color: string | null): Promise<void>;
    reorderFocus(id: string, direction: -1 | 1): Promise<void>;
    completedSince(sinceIso: string, workspaceId?: string): Promise<Item[]>;
    staleForReview(workspaceId?: string): Promise<Item[]>;
  };
  boardApi: {
    list(workspaceId?: string): Promise<Board[]>;
    get(id: string): Promise<Board | undefined>;
    create(input: {
      name: string;
      description?: string;
      showPositionNumbers?: boolean;
    }): Promise<Board>;
    patch(
      id: string,
      patch: Partial<Pick<Board, 'name' | 'description' | 'showPositionNumbers' | 'archivedAt'>>,
    ): Promise<Board | undefined>;
    remove(id: string): Promise<void>;
    reorder(id: string, direction: -1 | 1): Promise<void>;
    listLists(boardId: string): Promise<BoardList[]>;
    createList(boardId: string, name: string): Promise<BoardList>;
    patchList(
      id: string,
      patch: { name?: string; width?: number | null },
    ): Promise<BoardList | undefined>;
    removeList(id: string): Promise<void>;
    moveList(id: string, position: number): Promise<BoardList | undefined>;
    listCards(boardId: string): Promise<BoardCard[]>;
    listCardsForWorkspace(workspaceId?: string): Promise<BoardCard[]>;
    getCard(id: string): Promise<BoardCard | undefined>;
    createCard(
      listId: string,
      input: {
        title: string;
        notes?: string;
        dueDate?: string;
        checklist?: ChecklistItem[];
        linkedItemId?: string;
      },
    ): Promise<BoardCard>;
    patchCard(
      id: string,
      patch: Partial<
        Pick<BoardCard, 'title' | 'notes' | 'dueDate' | 'checklist' | 'linkedItemId' | 'completedAt'>
      > &
        Partial<{
          importanceScore: number | null;
          difficultyScore: number | null;
          roadblocks: Roadblock[] | null;
        }>,
    ): Promise<BoardCard | undefined>;
    removeCard(id: string): Promise<void>;
    moveCard(cardId: string, listId: string, position: number): Promise<BoardCard | undefined>;
    linkCardToItem(cardId: string, itemId: string | null): Promise<BoardCard | undefined>;
    createCardFromItem(listId: string, itemId: string): Promise<BoardCard>;
  };
  settingsApi: {
    get(): Promise<Settings>;
    update(patch: Partial<Settings>): Promise<Settings>;
  };
  emailApi: {
    upsertMany(threads: EmailThread[]): Promise<void>;
    list(): Promise<EmailThread[]>;
  };
  exportSnapshot(): Promise<{
    exportedAt: string;
    items: Item[];
    emails: EmailThread[];
    settings: Settings;
    workspaces: Workspace[];
  }>;
};

// Wrap the local sync store so MCP tools can `await` calls uniformly.
// Every method just returns a Promise that resolves with the sync result.
export function asyncFromLocal(store: PlannerStore): AsyncPlannerStore {
  const localSettings = store.settingsApi as unknown as {
    get(): Settings;
    update(patch: Partial<Settings>): Settings;
  };
  return {
    workspaceApi: {
      list: async () => store.workspaceApi.list(),
      getActiveId: async () => store.workspaceApi.getActiveId(),
      setActive: async (id) => {
        store.workspaceApi.setActive(id);
      },
      create: async (name) => store.workspaceApi.create(name),
      update: async (id, patch) => store.workspaceApi.update(id, patch),
      remove: async (id) => {
        store.workspaceApi.remove(id);
      },
    },
    itemApi: {
      list: async (workspaceId) => store.itemApi.list(workspaceId),
      get: async (id) => store.itemApi.get(id),
      upsert: async (item, touch) => store.itemApi.upsert(item, touch),
      create: async (partial) => store.itemApi.create(partial),
      setStatus: async (id, status) => {
        store.itemApi.setStatus(id, status);
      },
      appendNote: async (id, note) => {
        store.itemApi.appendNote(id, note);
      },
      remove: async (id) => {
        store.itemApi.remove(id);
      },
      todayBuckets: async (workspaceId) => store.itemApi.todayBuckets(workspaceId),
      focusList: async (workspaceId) => store.itemApi.focusList(workspaceId),
      setPinned: async (id, pinned) => store.itemApi.setPinned(id, pinned),
      setQuadrant: async (id, quadrant) => {
        store.itemApi.setQuadrant(id, quadrant);
      },
      setColor: async (id, color) => {
        store.itemApi.setColor(id, color);
      },
      reorderFocus: async (id, direction) => {
        store.itemApi.reorderFocus(id, direction);
      },
      completedSince: async (sinceIso, workspaceId) =>
        store.itemApi.completedSince(sinceIso, workspaceId),
      staleForReview: async (workspaceId) => store.itemApi.staleForReview(workspaceId),
    },
    boardApi: {
      list: async (workspaceId) => store.boardApi.list(workspaceId),
      get: async (id) => store.boardApi.get(id),
      create: async (input) => store.boardApi.create(input),
      patch: async (id, patch) => store.boardApi.patch(id, patch),
      remove: async (id) => {
        store.boardApi.remove(id);
      },
      reorder: async (id, direction) => {
        store.boardApi.reorder(id, direction);
      },
      listLists: async (boardId) => store.boardApi.listLists(boardId),
      createList: async (boardId, name) => store.boardApi.createList(boardId, name),
      patchList: async (id, patch) => store.boardApi.patchList(id, patch),
      removeList: async (id) => {
        store.boardApi.removeList(id);
      },
      moveList: async (id, position) => store.boardApi.moveList(id, position),
      listCards: async (boardId) => store.boardApi.listCards(boardId),
      listCardsForWorkspace: async (workspaceId) =>
        store.boardApi.listCardsForWorkspace(workspaceId),
      getCard: async (id) => store.boardApi.getCard(id),
      createCard: async (listId, input) => store.boardApi.createCard(listId, input),
      patchCard: async (id, patch) => store.boardApi.patchCard(id, patch),
      removeCard: async (id) => {
        store.boardApi.removeCard(id);
      },
      moveCard: async (cardId, listId, position) =>
        store.boardApi.moveCard(cardId, listId, position),
      linkCardToItem: async (cardId, itemId) => store.boardApi.linkCardToItem(cardId, itemId),
      createCardFromItem: async (listId, itemId) =>
        store.boardApi.createCardFromItem(listId, itemId),
    },
    settingsApi: {
      get: async () => localSettings.get(),
      update: async (patch) => localSettings.update(patch),
    },
    emailApi: {
      upsertMany: async (threads) => {
        store.emailApi.upsertMany(threads);
      },
      list: async () => store.emailApi.list(),
    },
    exportSnapshot: async () => store.exportSnapshot(),
  };
}

export function asyncFromCloud(cloud: CloudPlannerStore): AsyncPlannerStore {
  return {
    workspaceApi: cloud.workspaceApi,
    itemApi: cloud.itemApi,
    boardApi: cloud.boardApi,
    settingsApi: cloud.settingsApi,
    emailApi: cloud.emailApi,
    exportSnapshot: cloud.exportSnapshot,
  };
}
