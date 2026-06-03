import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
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
  Step,
  TodayBuckets,
  Workspace,
} from './types.js';

const FOCUS_CAP = 3;
const DEFAULT_WORKSPACE_NAME = 'My planner';

const defaultSettings: Settings = {
  staleDays: 7,
  waitingQuietDays: 3,
  reviewDay: 5,
  theme: 'dark',
  defaultReminderOffsets: [30, 5],
};

const nowIso = () => new Date().toISOString();
const daysAgoMs = (days: number) => Date.now() - days * 24 * 60 * 60 * 1000;
const inFuture = (iso?: string) => (iso ? new Date(iso).getTime() > Date.now() : false);
const endOfToday = () => {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  return d.getTime();
};

function dropUndefined<T extends Record<string, unknown>>(obj: T): T {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as T;
}

function toItem(row: Record<string, any>): Item {
  return dropUndefined({
    id: row.id,
    kind: row.kind,
    title: row.title,
    nextAction: row.next_action ?? undefined,
    notes: row.notes ?? '',
    status: row.status,
    people: (row.people as string[]) ?? [],
    tags: (row.tags as string[]) ?? [],
    dueDate: row.due_date ?? undefined,
    snoozeUntil: row.snooze_until ?? undefined,
    waitingSince: row.waiting_since ?? undefined,
    gmailThreadId: row.gmail_thread_id ?? undefined,
    createdAt: row.created_at,
    lastTouchedAt: row.last_touched_at,
    completedAt: row.completed_at ?? undefined,
    pinned: row.pinned ?? undefined,
    focusOrder: row.focus_order ?? undefined,
    projectId: row.project_id ?? undefined,
    quadrant: (row.quadrant as Quadrant | null) ?? undefined,
    workspaceId: row.workspace_id ?? undefined,
    roadblocks: (row.roadblocks as Roadblock[]) ?? undefined,
    steps: (row.steps as Step[]) ?? undefined,
    color: row.color ?? undefined,
    importanceScore: row.importance_score ?? undefined,
    difficultyScore: row.difficulty_score ?? undefined,
  }) as Item;
}

function itemToRow(item: Item, userId: string) {
  return dropUndefined({
    id: item.id,
    user_id: userId,
    kind: item.kind,
    title: item.title,
    next_action: item.nextAction,
    notes: item.notes ?? '',
    status: item.status,
    people: item.people ?? [],
    tags: item.tags ?? [],
    due_date: item.dueDate,
    snooze_until: item.snoozeUntil,
    waiting_since: item.waitingSince,
    gmail_thread_id: item.gmailThreadId,
    created_at: item.createdAt,
    last_touched_at: item.lastTouchedAt,
    completed_at: item.completedAt,
    pinned: item.pinned,
    focus_order: item.focusOrder,
    project_id: item.projectId,
    quadrant: item.quadrant,
    workspace_id: item.workspaceId,
    roadblocks: item.roadblocks,
    steps: item.steps,
    color: item.color,
    importance_score: item.importanceScore,
    difficulty_score: item.difficultyScore,
  });
}

function toWorkspace(row: Record<string, any>): Workspace {
  return dropUndefined({
    id: row.id,
    name: row.name,
    order: row.order_index ?? 0,
    createdAt: row.created_at,
    gmailClientId: row.gmail_client_id ?? undefined,
    gmailTrackingLabel: row.gmail_tracking_label ?? undefined,
  }) as Workspace;
}

function workspaceToRow(workspace: Workspace, userId: string) {
  return dropUndefined({
    id: workspace.id,
    user_id: userId,
    name: workspace.name,
    order_index: workspace.order,
    created_at: workspace.createdAt,
    gmail_client_id: workspace.gmailClientId,
    gmail_tracking_label: workspace.gmailTrackingLabel,
  });
}

function toEmail(row: Record<string, any>): EmailThread {
  return dropUndefined({
    id: row.id,
    subject: row.subject,
    from: row.from_addr,
    snippet: row.snippet,
    date: row.date,
    labelIds: (row.label_ids as string[]) ?? [],
    workspaceId: row.workspace_id ?? undefined,
  }) as EmailThread;
}

function toBoard(row: Record<string, any>): Board {
  return dropUndefined({
    id: row.id,
    workspaceId: row.workspace_id,
    name: row.name,
    description: row.description ?? undefined,
    order: row.order_index ?? 0,
    showPositionNumbers: row.show_position_numbers ?? true,
    createdAt: row.created_at,
    archivedAt: row.archived_at ?? undefined,
  }) as Board;
}

function toBoardList(row: Record<string, any>): BoardList {
  return dropUndefined({
    id: row.id,
    boardId: row.board_id,
    name: row.name,
    position: row.position,
    width: row.width ?? undefined,
    createdAt: row.created_at,
  }) as BoardList;
}

function toBoardCard(row: Record<string, any>): BoardCard {
  return dropUndefined({
    id: row.id,
    boardId: row.board_id,
    listId: row.list_id,
    title: row.title,
    notes: row.notes ?? '',
    position: row.position,
    dueDate: row.due_date ?? undefined,
    checklist: (row.checklist as ChecklistItem[]) ?? undefined,
    linkedItemId: row.linked_item_id ?? undefined,
    roadblocks: (row.roadblocks as Roadblock[]) ?? undefined,
    importanceScore: row.importance_score ?? undefined,
    difficultyScore: row.difficulty_score ?? undefined,
    createdAt: row.created_at,
    lastTouchedAt: row.last_touched_at,
    completedAt: row.completed_at ?? undefined,
  }) as BoardCard;
}

export type CloudGoogleTokens = {
  workspaceId: string;
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number;
  scopes: string[];
  email: string | null;
  updatedAt: string;
};

function toGoogleTokens(row: Record<string, any>): CloudGoogleTokens {
  const scopesRaw = row.scopes;
  const scopes = typeof scopesRaw === 'string' && scopesRaw.length
    ? scopesRaw.split(' ').filter(Boolean)
    : [];
  return {
    workspaceId: row.workspace_id,
    accessToken: row.access_token,
    refreshToken: row.refresh_token ?? null,
    expiresAt: Number(row.expires_at ?? 0),
    scopes,
    email: row.email ?? null,
    updatedAt: row.updated_at ?? nowIso(),
  };
}

function fail(label: string, error: unknown): never {
  const msg = error && typeof error === 'object' && 'message' in error
    ? String((error as { message: unknown }).message)
    : 'Supabase request failed';
  const err = new Error(`${label}: ${msg}`);
  throw err;
}

export type CloudStoreOptions = {
  url: string;
  serviceRoleKey: string;
  userId: string;
};

export type CloudPlannerStore = ReturnType<typeof createCloudStore>;

export function createCloudStore({ url, serviceRoleKey, userId }: CloudStoreOptions) {
  const db: SupabaseClient = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // ---- Workspaces ----------------------------------------------------------

  async function listWorkspaces(): Promise<Workspace[]> {
    const { data, error } = await db
      .from('workspaces')
      .select('*')
      .eq('user_id', userId)
      .order('order_index', { ascending: true })
      .order('created_at', { ascending: true });
    if (error) fail('listWorkspaces', error);
    return (data ?? []).map(toWorkspace);
  }

  async function ensureBootstrap(): Promise<void> {
    const existing = await listWorkspaces();
    if (existing.length) return;
    const ws: Workspace = {
      id: randomUUID(),
      name: DEFAULT_WORKSPACE_NAME,
      order: 0,
      createdAt: nowIso(),
    };
    const { error } = await db.from('workspaces').insert(workspaceToRow(ws, userId));
    if (error) fail('bootstrapWorkspace', error);
    await writeSettings({ ...defaultSettings, activeWorkspaceId: ws.id });
  }

  async function getSettings(): Promise<Settings> {
    await ensureBootstrap();
    const { data, error } = await db
      .from('settings')
      .select('value')
      .eq('user_id', userId)
      .eq('key', 'main')
      .maybeSingle();
    if (error) fail('getSettings', error);
    const next = { ...defaultSettings, ...((data?.value as Partial<Settings>) ?? {}) } as Settings;
    if (!next.activeWorkspaceId) {
      const first = (await listWorkspaces())[0];
      next.activeWorkspaceId = first?.id;
      if (next.activeWorkspaceId) await writeSettings(next);
    }
    return next;
  }

  async function writeSettings(next: Settings): Promise<Settings> {
    const merged = { ...defaultSettings, ...next };
    const { error } = await db
      .from('settings')
      .upsert({ user_id: userId, key: 'main', value: merged }, { onConflict: 'user_id,key' });
    if (error) fail('writeSettings', error);
    return merged;
  }

  async function getActiveWorkspaceId(): Promise<string> {
    const settings = await getSettings();
    if (settings.activeWorkspaceId) return settings.activeWorkspaceId;
    const first = (await listWorkspaces())[0];
    if (!first) throw new Error('No workspace exists for this user.');
    return first.id;
  }

  const workspaceApi = {
    async list(): Promise<Workspace[]> {
      await ensureBootstrap();
      return listWorkspaces();
    },
    getActiveId: getActiveWorkspaceId,
    async setActive(id: string): Promise<void> {
      const settings = await getSettings();
      await writeSettings({ ...settings, activeWorkspaceId: id });
    },
    async create(name: string): Promise<Workspace> {
      const all = await listWorkspaces();
      const ws: Workspace = {
        id: randomUUID(),
        name: name.trim() || 'New planner',
        order: all.length ? Math.max(...all.map((w) => w.order)) + 1 : 0,
        createdAt: nowIso(),
      };
      const { error } = await db.from('workspaces').insert(workspaceToRow(ws, userId));
      if (error) fail('createWorkspace', error);
      return ws;
    },
    async update(
      id: string,
      patch: Partial<Pick<Workspace, 'name' | 'gmailClientId' | 'gmailTrackingLabel'>>,
    ): Promise<Workspace | undefined> {
      const update = dropUndefined({
        name: patch.name,
        gmail_client_id: patch.gmailClientId,
        gmail_tracking_label: patch.gmailTrackingLabel,
      });
      const { data, error } = await db
        .from('workspaces')
        .update(update)
        .eq('user_id', userId)
        .eq('id', id)
        .select('*')
        .maybeSingle();
      if (error) fail('updateWorkspace', error);
      return data ? toWorkspace(data) : undefined;
    },
    async remove(id: string): Promise<void> {
      const all = await listWorkspaces();
      if (all.length <= 1) return;
      const { error } = await db.from('workspaces').delete().eq('user_id', userId).eq('id', id);
      if (error) fail('removeWorkspace', error);
      const settings = await getSettings();
      if (settings.activeWorkspaceId === id) {
        const next = (await listWorkspaces())[0];
        if (next) await writeSettings({ ...settings, activeWorkspaceId: next.id });
      }
    },
  };

  // ---- Items ---------------------------------------------------------------

  async function listItemsRaw(workspaceId?: string): Promise<Item[]> {
    const wsId = workspaceId ?? (await getActiveWorkspaceId());
    const { data, error } = await db
      .from('items')
      .select('*')
      .eq('user_id', userId)
      .eq('workspace_id', wsId);
    if (error) fail('listItems', error);
    return (data ?? []).map(toItem);
  }

  async function getItemRaw(id: string): Promise<Item | undefined> {
    const { data, error } = await db
      .from('items')
      .select('*')
      .eq('user_id', userId)
      .eq('id', id)
      .maybeSingle();
    if (error) fail('getItem', error);
    return data ? toItem(data) : undefined;
  }

  async function upsertItem(item: Item, touch: boolean): Promise<Item> {
    const wsId = item.workspaceId ?? (await getActiveWorkspaceId());
    const next: Item = {
      ...item,
      workspaceId: wsId,
      notes: item.notes ?? '',
      people: item.people ?? [],
      tags: item.tags ?? [],
      lastTouchedAt: touch ? nowIso() : item.lastTouchedAt,
    };
    const { data, error } = await db
      .from('items')
      .upsert(itemToRow(next, userId))
      .select('*')
      .single();
    if (error) fail('upsertItem', error);
    return toItem(data);
  }

  const itemApi = {
    async list(workspaceId?: string): Promise<Item[]> {
      return listItemsRaw(workspaceId);
    },
    async get(id: string): Promise<Item | undefined> {
      return getItemRaw(id);
    },
    async upsert(item: Item, touch = true): Promise<Item> {
      return upsertItem(item, touch);
    },
    async create(partial: Pick<Item, 'title' | 'kind'> & Partial<Item>): Promise<Item> {
      const createdAt = nowIso();
      const item: Item = {
        id: partial.id ?? randomUUID(),
        title: partial.title,
        kind: partial.kind,
        status: partial.status ?? 'active',
        nextAction: partial.nextAction,
        notes: partial.notes ?? '',
        people: partial.people ?? [],
        tags: partial.tags ?? [],
        dueDate: partial.dueDate,
        snoozeUntil: partial.snoozeUntil,
        waitingSince: partial.waitingSince,
        gmailThreadId: partial.gmailThreadId,
        projectId: partial.projectId,
        pinned: partial.pinned,
        focusOrder: partial.focusOrder,
        quadrant: partial.quadrant,
        completedAt: partial.completedAt,
        roadblocks: partial.roadblocks,
        steps: partial.steps,
        color: partial.color,
        importanceScore: partial.importanceScore,
        difficultyScore: partial.difficultyScore,
        workspaceId: partial.workspaceId ?? (await getActiveWorkspaceId()),
        createdAt: partial.createdAt ?? createdAt,
        lastTouchedAt: partial.lastTouchedAt ?? createdAt,
      };
      return upsertItem(item, false);
    },
    async setStatus(id: string, status: ItemStatus): Promise<void> {
      const item = await getItemRaw(id);
      if (!item) return;
      const next: Item = { ...item, status, lastTouchedAt: nowIso() };
      if (status === 'waiting' && !next.waitingSince) next.waitingSince = nowIso();
      if (status !== 'waiting') next.waitingSince = undefined;
      if (status === 'done') {
        next.completedAt = nowIso();
        next.pinned = false;
        next.focusOrder = undefined;
      } else {
        next.completedAt = undefined;
      }
      await upsertItem(next, false);
    },
    async appendNote(id: string, note: string): Promise<void> {
      const trimmed = note.trim();
      if (!trimmed) return;
      const item = await getItemRaw(id);
      if (!item) return;
      const prefix = item.notes ? `${item.notes}\n\n` : '';
      await upsertItem(
        {
          ...item,
          notes: `${prefix}- ${new Date().toLocaleString()}: ${trimmed}`,
          lastTouchedAt: nowIso(),
        },
        false,
      );
    },
    async remove(id: string): Promise<void> {
      const { error } = await db.from('items').delete().eq('user_id', userId).eq('id', id);
      if (error) fail('removeItem', error);
    },
    async todayBuckets(workspaceId?: string): Promise<TodayBuckets> {
      const items = await listItemsRaw(workspaceId);
      const settings = await getSettings();
      const staleBoundary = daysAgoMs(settings.staleDays);
      const waitingBoundary = daysAgoMs(settings.waitingQuietDays);
      const activeItems = items.filter((it) => it.status !== 'done' && it.kind !== 'inbox');
      return {
        overdue: activeItems
          .filter((it) => it.dueDate && new Date(it.dueDate).getTime() < endOfToday())
          .sort((a, b) => new Date(a.dueDate ?? 0).getTime() - new Date(b.dueDate ?? 0).getTime()),
        stale: activeItems
          .filter(
            (it) =>
              it.status === 'active' &&
              !inFuture(it.snoozeUntil) &&
              new Date(it.lastTouchedAt).getTime() < staleBoundary,
          )
          .sort(
            (a, b) =>
              new Date(a.lastTouchedAt).getTime() - new Date(b.lastTouchedAt).getTime(),
          ),
        waitingQuiet: activeItems
          .filter(
            (it) =>
              it.status === 'waiting' &&
              it.waitingSince &&
              new Date(it.waitingSince).getTime() < waitingBoundary,
          )
          .sort(
            (a, b) =>
              new Date(a.waitingSince ?? '').getTime() - new Date(b.waitingSince ?? '').getTime(),
          ),
      };
    },
    async focusList(workspaceId?: string): Promise<Item[]> {
      const items = await listItemsRaw(workspaceId);
      return items
        .filter((it) => it.pinned && it.status !== 'done')
        .sort((a, b) => (a.focusOrder ?? 0) - (b.focusOrder ?? 0))
        .slice(0, FOCUS_CAP);
    },
    async setPinned(id: string, pinned: boolean): Promise<{ pinned: boolean; focusFull: boolean }> {
      const item = await getItemRaw(id);
      if (!item) return { pinned: false, focusFull: false };
      const next: Item = { ...item };
      if (pinned) {
        const wsItems = await listItemsRaw(item.workspaceId);
        const existing = wsItems
          .filter((it) => it.pinned && it.id !== id && it.status !== 'done')
          .sort((a, b) => (a.focusOrder ?? 0) - (b.focusOrder ?? 0));
        if (existing.length >= FOCUS_CAP)
          return { pinned: item.pinned ?? false, focusFull: true };
        next.pinned = true;
        next.focusOrder = existing.length
          ? Math.max(...existing.map((it) => it.focusOrder ?? 0)) + 1
          : 0;
      } else {
        next.pinned = false;
        next.focusOrder = undefined;
      }
      next.lastTouchedAt = nowIso();
      await upsertItem(next, false);
      return { pinned: next.pinned ?? false, focusFull: false };
    },
    async setQuadrant(id: string, quadrant: Quadrant | null): Promise<void> {
      const item = await getItemRaw(id);
      if (!item) return;
      await upsertItem(
        { ...item, quadrant: quadrant ?? undefined, lastTouchedAt: nowIso() },
        false,
      );
    },
    async setColor(id: string, color: string | null): Promise<void> {
      const item = await getItemRaw(id);
      if (!item) return;
      await upsertItem(
        { ...item, color: color ?? undefined, lastTouchedAt: nowIso() },
        false,
      );
    },
    async reorderFocus(id: string, direction: -1 | 1): Promise<void> {
      const item = await getItemRaw(id);
      if (!item) return;
      const focus = (await listItemsRaw(item.workspaceId))
        .filter((it) => it.pinned && it.status !== 'done')
        .sort((a, b) => (a.focusOrder ?? 0) - (b.focusOrder ?? 0))
        .slice(0, FOCUS_CAP);
      const index = focus.findIndex((it) => it.id === id);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= focus.length) return;
      const a = focus[index];
      const b = focus[target];
      await upsertItem({ ...a, focusOrder: b.focusOrder ?? 0 }, false);
      await upsertItem({ ...b, focusOrder: a.focusOrder ?? 0 }, false);
    },
    async staleForReview(workspaceId?: string): Promise<Item[]> {
      const items = await listItemsRaw(workspaceId);
      const settings = await getSettings();
      const staleBoundary = daysAgoMs(settings.staleDays);
      return items
        .filter(
          (it) =>
            it.status === 'active' && new Date(it.lastTouchedAt).getTime() < staleBoundary,
        )
        .sort(
          (a, b) =>
            new Date(a.lastTouchedAt).getTime() - new Date(b.lastTouchedAt).getTime(),
        );
    },
    async completedSince(sinceIso: string, workspaceId?: string): Promise<Item[]> {
      const items = await listItemsRaw(workspaceId);
      const since = new Date(sinceIso).getTime();
      return items
        .filter(
          (it) =>
            it.status === 'done' &&
            it.completedAt &&
            new Date(it.completedAt).getTime() >= since,
        )
        .sort(
          (a, b) =>
            new Date(b.completedAt ?? '').getTime() - new Date(a.completedAt ?? '').getTime(),
        );
    },
  };

  // ---- Emails --------------------------------------------------------------

  const emailApi = {
    async upsertMany(threads: EmailThread[]): Promise<void> {
      if (!threads.length) return;
      const wsId = await getActiveWorkspaceId();
      const rows = threads.map((thread) =>
        dropUndefined({
          id: thread.id,
          user_id: userId,
          subject: thread.subject,
          from_addr: thread.from,
          snippet: thread.snippet,
          date: thread.date,
          label_ids: thread.labelIds ?? [],
          workspace_id: thread.workspaceId ?? wsId,
        }),
      );
      const { error } = await db.from('email_threads').upsert(rows);
      if (error) fail('upsertEmails', error);
    },
    async list(): Promise<EmailThread[]> {
      const wsId = await getActiveWorkspaceId();
      const { data, error } = await db
        .from('email_threads')
        .select('*')
        .eq('user_id', userId)
        .eq('workspace_id', wsId);
      if (error) fail('listEmails', error);
      return (data ?? []).map(toEmail);
    },
  };

  // ---- Boards --------------------------------------------------------------

  async function listBoardsRaw(workspaceId?: string): Promise<Board[]> {
    const wsId = workspaceId ?? (await getActiveWorkspaceId());
    const { data, error } = await db
      .from('boards')
      .select('*')
      .eq('user_id', userId)
      .eq('workspace_id', wsId)
      .order('order_index', { ascending: true })
      .order('created_at', { ascending: true });
    if (error) fail('listBoards', error);
    return (data ?? []).map(toBoard);
  }

  async function getBoardRaw(id: string): Promise<Board | undefined> {
    const { data, error } = await db
      .from('boards')
      .select('*')
      .eq('user_id', userId)
      .eq('id', id)
      .maybeSingle();
    if (error) fail('getBoard', error);
    return data ? toBoard(data) : undefined;
  }

  async function getCardRaw(id: string): Promise<BoardCard | undefined> {
    const { data, error } = await db
      .from('board_cards')
      .select('*')
      .eq('user_id', userId)
      .eq('id', id)
      .maybeSingle();
    if (error) fail('getCard', error);
    return data ? toBoardCard(data) : undefined;
  }

  async function getListRaw(id: string): Promise<BoardList | undefined> {
    const { data, error } = await db
      .from('board_lists')
      .select('*')
      .eq('user_id', userId)
      .eq('id', id)
      .maybeSingle();
    if (error) fail('getList', error);
    return data ? toBoardList(data) : undefined;
  }

  const boardApi = {
    async list(workspaceId?: string): Promise<Board[]> {
      return listBoardsRaw(workspaceId);
    },
    async get(id: string): Promise<Board | undefined> {
      return getBoardRaw(id);
    },
    async create(input: {
      name: string;
      description?: string;
      showPositionNumbers?: boolean;
    }): Promise<Board> {
      const all = await listBoardsRaw();
      const board: Board = {
        id: randomUUID(),
        workspaceId: await getActiveWorkspaceId(),
        name: input.name,
        description: input.description,
        order: all.length ? Math.max(...all.map((b) => b.order)) + 1 : 0,
        showPositionNumbers: input.showPositionNumbers ?? true,
        createdAt: nowIso(),
      };
      const row = dropUndefined({
        id: board.id,
        user_id: userId,
        workspace_id: board.workspaceId,
        name: board.name,
        description: board.description,
        order_index: board.order,
        show_position_numbers: board.showPositionNumbers,
        created_at: board.createdAt,
      });
      const { error } = await db.from('boards').insert(row);
      if (error) fail('createBoard', error);
      return board;
    },
    async patch(
      id: string,
      patch: Partial<Pick<Board, 'name' | 'description' | 'showPositionNumbers' | 'archivedAt'>>,
    ): Promise<Board | undefined> {
      const update = dropUndefined({
        name: patch.name,
        description: patch.description,
        show_position_numbers: patch.showPositionNumbers,
        archived_at: patch.archivedAt,
      });
      const { data, error } = await db
        .from('boards')
        .update(update)
        .eq('user_id', userId)
        .eq('id', id)
        .select('*')
        .maybeSingle();
      if (error) fail('patchBoard', error);
      return data ? toBoard(data) : undefined;
    },
    async remove(id: string): Promise<void> {
      const { error } = await db.from('boards').delete().eq('user_id', userId).eq('id', id);
      if (error) fail('removeBoard', error);
    },
    async reorder(id: string, direction: -1 | 1): Promise<void> {
      const current = await getBoardRaw(id);
      if (!current) return;
      const siblings = (await listBoardsRaw(current.workspaceId)).sort((a, b) => a.order - b.order);
      const index = siblings.findIndex((b) => b.id === id);
      if (index < 0) return;
      const target = index + direction;
      if (target < 0 || target >= siblings.length) return;
      const a = siblings[index];
      const b = siblings[target];
      await Promise.all([
        db.from('boards').update({ order_index: b.order }).eq('user_id', userId).eq('id', a.id),
        db.from('boards').update({ order_index: a.order }).eq('user_id', userId).eq('id', b.id),
      ]);
    },
    async listLists(boardId: string): Promise<BoardList[]> {
      const { data, error } = await db
        .from('board_lists')
        .select('*')
        .eq('user_id', userId)
        .eq('board_id', boardId)
        .order('position', { ascending: true });
      if (error) fail('listBoardLists', error);
      return (data ?? []).map(toBoardList);
    },
    async createList(boardId: string, name: string): Promise<BoardList> {
      const board = await getBoardRaw(boardId);
      if (!board) throw new Error(`No board with id ${boardId}`);
      const lists = await boardApi.listLists(boardId);
      const maxPos = lists.length ? Math.max(...lists.map((l) => l.position)) : 0;
      const list: BoardList = {
        id: randomUUID(),
        boardId,
        name: name.trim() || 'Untitled list',
        position: maxPos + 1024,
        createdAt: nowIso(),
      };
      const row = dropUndefined({
        id: list.id,
        user_id: userId,
        board_id: list.boardId,
        name: list.name,
        position: list.position,
        width: list.width,
        created_at: list.createdAt,
      });
      const { error } = await db.from('board_lists').insert(row);
      if (error) fail('createList', error);
      return list;
    },
    async patchList(
      id: string,
      patch: { name?: string; width?: number | null },
    ): Promise<BoardList | undefined> {
      const update: Record<string, unknown> = {};
      if (patch.name !== undefined) update.name = patch.name.trim() || undefined;
      if (patch.width !== undefined) update.width = patch.width;
      if (!Object.keys(update).length) return getListRaw(id);
      const { data, error } = await db
        .from('board_lists')
        .update(update)
        .eq('user_id', userId)
        .eq('id', id)
        .select('*')
        .maybeSingle();
      if (error) fail('patchList', error);
      return data ? toBoardList(data) : undefined;
    },
    async removeList(id: string): Promise<void> {
      const { error } = await db.from('board_lists').delete().eq('user_id', userId).eq('id', id);
      if (error) fail('removeList', error);
    },
    async moveList(id: string, position: number): Promise<BoardList | undefined> {
      const { data, error } = await db
        .from('board_lists')
        .update({ position })
        .eq('user_id', userId)
        .eq('id', id)
        .select('*')
        .maybeSingle();
      if (error) fail('moveList', error);
      return data ? toBoardList(data) : undefined;
    },
    async listCards(boardId: string): Promise<BoardCard[]> {
      const { data, error } = await db
        .from('board_cards')
        .select('*')
        .eq('user_id', userId)
        .eq('board_id', boardId)
        .order('position', { ascending: true });
      if (error) fail('listBoardCards', error);
      return (data ?? []).map(toBoardCard);
    },
    async listCardsForWorkspace(workspaceId?: string): Promise<BoardCard[]> {
      const wsId = workspaceId ?? (await getActiveWorkspaceId());
      const boards = await listBoardsRaw(wsId);
      if (!boards.length) return [];
      const { data, error } = await db
        .from('board_cards')
        .select('*')
        .eq('user_id', userId)
        .in(
          'board_id',
          boards.map((b) => b.id),
        )
        .order('position', { ascending: true });
      if (error) fail('listCardsForWorkspace', error);
      return (data ?? []).map(toBoardCard);
    },
    async getCard(id: string): Promise<BoardCard | undefined> {
      return getCardRaw(id);
    },
    async createCard(
      listId: string,
      input: {
        title: string;
        notes?: string;
        dueDate?: string;
        checklist?: ChecklistItem[];
        linkedItemId?: string;
      },
    ): Promise<BoardCard> {
      const { data: list, error: listError } = await db
        .from('board_lists')
        .select('id, board_id')
        .eq('user_id', userId)
        .eq('id', listId)
        .maybeSingle();
      if (listError) fail('createCard.listLookup', listError);
      if (!list) throw new Error(`No list with id ${listId}`);
      const { data: cards, error: cardsError } = await db
        .from('board_cards')
        .select('position')
        .eq('user_id', userId)
        .eq('list_id', listId);
      if (cardsError) fail('createCard.positionLookup', cardsError);
      const createdAt = nowIso();
      const card: BoardCard = {
        id: randomUUID(),
        boardId: list.board_id,
        listId,
        title: input.title,
        notes: input.notes ?? '',
        position: cards?.length ? Math.max(...cards.map((c) => Number(c.position))) + 1 : 0,
        dueDate: input.dueDate,
        checklist: input.checklist,
        linkedItemId: input.linkedItemId,
        createdAt,
        lastTouchedAt: createdAt,
      };
      const row = dropUndefined({
        id: card.id,
        user_id: userId,
        board_id: card.boardId,
        list_id: card.listId,
        title: card.title,
        notes: card.notes,
        position: card.position,
        due_date: card.dueDate,
        checklist: card.checklist,
        linked_item_id: card.linkedItemId,
        created_at: card.createdAt,
        last_touched_at: card.lastTouchedAt,
      });
      const { error } = await db.from('board_cards').insert(row);
      if (error) fail('createCard', error);
      return card;
    },
    async patchCard(
      id: string,
      patch: Partial<
        Pick<BoardCard, 'title' | 'notes' | 'dueDate' | 'checklist' | 'linkedItemId' | 'completedAt'>
      > &
        Partial<{
          importanceScore: number | null;
          difficultyScore: number | null;
          roadblocks: Roadblock[] | null;
        }>,
    ): Promise<BoardCard | undefined> {
      const update: Record<string, unknown> = { last_touched_at: nowIso() };
      if (patch.title !== undefined) update.title = patch.title.trim() || undefined;
      if (patch.notes !== undefined) update.notes = patch.notes;
      if (patch.dueDate !== undefined) update.due_date = patch.dueDate;
      if (patch.checklist !== undefined) update.checklist = patch.checklist;
      if (patch.linkedItemId !== undefined) update.linked_item_id = patch.linkedItemId;
      if (patch.completedAt !== undefined) update.completed_at = patch.completedAt;
      if (patch.roadblocks !== undefined)
        update.roadblocks = patch.roadblocks === null ? null : patch.roadblocks;
      if (patch.importanceScore !== undefined) update.importance_score = patch.importanceScore;
      if (patch.difficultyScore !== undefined) update.difficulty_score = patch.difficultyScore;
      const { data, error } = await db
        .from('board_cards')
        .update(update)
        .eq('user_id', userId)
        .eq('id', id)
        .select('*')
        .maybeSingle();
      if (error) fail('patchCard', error);
      return data ? toBoardCard(data) : undefined;
    },
    async removeCard(id: string): Promise<void> {
      const { error } = await db.from('board_cards').delete().eq('user_id', userId).eq('id', id);
      if (error) fail('removeCard', error);
    },
    async moveCard(
      cardId: string,
      listId: string,
      position: number,
    ): Promise<BoardCard | undefined> {
      const { data: list, error: listError } = await db
        .from('board_lists')
        .select('board_id')
        .eq('user_id', userId)
        .eq('id', listId)
        .maybeSingle();
      if (listError) fail('moveCard.listLookup', listError);
      if (!list) return undefined;
      const { data, error } = await db
        .from('board_cards')
        .update({
          list_id: listId,
          board_id: list.board_id,
          position,
          last_touched_at: nowIso(),
        })
        .eq('user_id', userId)
        .eq('id', cardId)
        .select('*')
        .maybeSingle();
      if (error) fail('moveCard', error);
      return data ? toBoardCard(data) : undefined;
    },
    async linkCardToItem(cardId: string, itemId: string | null): Promise<BoardCard | undefined> {
      const { data, error } = await db
        .from('board_cards')
        .update({ linked_item_id: itemId, last_touched_at: nowIso() })
        .eq('user_id', userId)
        .eq('id', cardId)
        .select('*')
        .maybeSingle();
      if (error) fail('linkCardToItem', error);
      return data ? toBoardCard(data) : undefined;
    },
    async createCardFromItem(listId: string, itemId: string): Promise<BoardCard> {
      const item = await getItemRaw(itemId);
      if (!item) throw new Error(`No item with id ${itemId}`);
      return boardApi.createCard(listId, {
        title: item.title,
        notes: item.notes,
        dueDate: item.dueDate,
        linkedItemId: item.id,
      });
    },
  };

  // ---- Workspace ownership check ------------------------------------------

  // Cheap guard the routes call before consuming a `workspaceId` query
  // parameter. Without this, any authed user could pass another tenant's
  // workspaceId and the cloud store would happily 0-row on top of it — but
  // anything keyed by workspace alone (e.g. google_tokens before this fix)
  // would leak. Throws so callers can map to a 404.
  async function verifyWorkspaceOwnership(workspaceId: string): Promise<boolean> {
    const { data, error } = await db
      .from('workspaces')
      .select('id')
      .eq('user_id', userId)
      .eq('id', workspaceId)
      .maybeSingle();
    if (error) fail('verifyWorkspaceOwnership', error);
    return Boolean(data);
  }

  // ---- Google tokens (per-user, per-workspace) ----------------------------

  const googleApi = {
    async get(workspaceId: string): Promise<CloudGoogleTokens | undefined> {
      const { data, error } = await db
        .from('google_tokens')
        .select('*')
        .eq('user_id', userId)
        .eq('workspace_id', workspaceId)
        .maybeSingle();
      if (error) fail('getGoogleTokens', error);
      return data ? toGoogleTokens(data) : undefined;
    },
    async save(input: {
      workspaceId: string;
      accessToken: string;
      refreshToken?: string | null;
      expiresAt: number;
      scopes: string[];
      email?: string | null;
    }): Promise<CloudGoogleTokens> {
      // Preserve the existing refresh_token when Google omits one on refresh.
      const existing = await googleApi.get(input.workspaceId);
      const row = {
        user_id: userId,
        workspace_id: input.workspaceId,
        access_token: input.accessToken,
        refresh_token: input.refreshToken ?? existing?.refreshToken ?? null,
        expires_at: input.expiresAt,
        scopes: (input.scopes ?? []).join(' '),
        email: input.email ?? existing?.email ?? null,
        updated_at: nowIso(),
      };
      const { error } = await db
        .from('google_tokens')
        .upsert(row, { onConflict: 'user_id,workspace_id' });
      if (error) fail('saveGoogleTokens', error);
      return toGoogleTokens(row);
    },
    async remove(workspaceId: string): Promise<void> {
      const { error } = await db
        .from('google_tokens')
        .delete()
        .eq('user_id', userId)
        .eq('workspace_id', workspaceId);
      if (error) fail('removeGoogleTokens', error);
    },
  };

  // ---- Snapshot ------------------------------------------------------------

  async function exportSnapshot() {
    const [items, emails, settings, workspaces] = await Promise.all([
      (async () => {
        const { data, error } = await db.from('items').select('*').eq('user_id', userId);
        if (error) fail('exportItems', error);
        return (data ?? []).map(toItem);
      })(),
      (async () => {
        const { data, error } = await db.from('email_threads').select('*').eq('user_id', userId);
        if (error) fail('exportEmails', error);
        return (data ?? []).map(toEmail);
      })(),
      getSettings(),
      listWorkspaces(),
    ]);
    return { exportedAt: nowIso(), items, emails, settings, workspaces };
  }

  return {
    workspaceApi,
    itemApi,
    emailApi,
    boardApi,
    settingsApi: {
      get: getSettings,
      async update(patch: Partial<Settings>): Promise<Settings> {
        const current = await getSettings();
        return writeSettings({ ...current, ...patch });
      },
    },
    googleApi,
    verifyWorkspaceOwnership,
    exportSnapshot,
    getActiveWorkspaceId,
  };
}
