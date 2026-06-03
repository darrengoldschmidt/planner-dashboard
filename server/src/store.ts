import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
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
const DEFAULT_GMAIL_LABEL = 'STARRED';
const SETTINGS_KEY = 'main';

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

// ---- SQLite row shapes ------------------------------------------------------

type ItemRow = {
  id: string;
  kind: string;
  title: string;
  nextAction: string | null;
  notes: string;
  status: string;
  people: string;
  tags: string;
  dueDate: string | null;
  snoozeUntil: string | null;
  waitingSince: string | null;
  gmailThreadId: string | null;
  createdAt: string;
  lastTouchedAt: string;
  completedAt: string | null;
  pinned: number | null;
  focusOrder: number | null;
  projectId: string | null;
  quadrant: string | null;
  workspaceId: string | null;
  roadblocks: string | null;
  steps: string | null;
  color: string | null;
  importanceScore: number | null;
  difficultyScore: number | null;
};

type WorkspaceRow = {
  id: string;
  name: string;
  orderIndex: number;
  createdAt: string;
  gmailClientId: string | null;
  gmailTrackingLabel: string | null;
};

type EmailRow = {
  id: string;
  subject: string;
  fromAddr: string;
  snippet: string;
  date: string;
  labelIds: string;
  workspaceId: string | null;
};

type SettingsRow = {
  key: string;
  value: string;
};

type GoogleTokensRow = {
  workspaceId: string;
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number;
  scopes: string;
  email: string | null;
  updatedAt: string;
};

export type GoogleTokens = {
  workspaceId: string;
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number;
  scopes: string[];
  email: string | null;
  updatedAt: string;
};

type BoardRow = {
  id: string;
  workspaceId: string;
  name: string;
  description: string | null;
  orderIndex: number;
  showPositionNumbers: number;
  createdAt: string;
  archivedAt: string | null;
};

type BoardListRow = {
  id: string;
  boardId: string;
  name: string;
  position: number;
  width: number | null;
  createdAt: string;
};

type BoardCardRow = {
  id: string;
  boardId: string;
  listId: string;
  title: string;
  notes: string;
  position: number;
  dueDate: string | null;
  checklist: string | null;
  linkedItemId: string | null;
  roadblocks: string | null;
  importanceScore: number | null;
  difficultyScore: number | null;
  createdAt: string;
  lastTouchedAt: string;
  completedAt: string | null;
};

// ---- Converters -------------------------------------------------------------

const toItem = (r: ItemRow): Item => ({
  id: r.id,
  kind: r.kind as Item['kind'],
  title: r.title,
  nextAction: r.nextAction ?? undefined,
  notes: r.notes,
  status: r.status as ItemStatus,
  people: r.people ? JSON.parse(r.people) : [],
  tags: r.tags ? JSON.parse(r.tags) : [],
  dueDate: r.dueDate ?? undefined,
  snoozeUntil: r.snoozeUntil ?? undefined,
  waitingSince: r.waitingSince ?? undefined,
  gmailThreadId: r.gmailThreadId ?? undefined,
  createdAt: r.createdAt,
  lastTouchedAt: r.lastTouchedAt,
  completedAt: r.completedAt ?? undefined,
  pinned: r.pinned == null ? undefined : r.pinned === 1,
  focusOrder: r.focusOrder ?? undefined,
  projectId: r.projectId ?? undefined,
  quadrant: (r.quadrant as Quadrant | null) ?? undefined,
  workspaceId: r.workspaceId ?? undefined,
  roadblocks: parseRoadblocks(r.roadblocks),
  steps: parseSteps(r.steps),
  color: r.color ?? undefined,
  importanceScore: r.importanceScore ?? undefined,
  difficultyScore: r.difficultyScore ?? undefined,
});

function parseRoadblocks(value: string | null): Roadblock[] | undefined {
  if (!value) return undefined;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? (parsed as Roadblock[]) : undefined;
  } catch {
    return undefined;
  }
}

function parseSteps(value: string | null): Step[] | undefined {
  if (!value) return undefined;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? (parsed as Step[]) : undefined;
  } catch {
    return undefined;
  }
}

const toWorkspace = (r: WorkspaceRow): Workspace => ({
  id: r.id,
  name: r.name,
  order: r.orderIndex,
  createdAt: r.createdAt,
  gmailClientId: r.gmailClientId ?? undefined,
  gmailTrackingLabel: r.gmailTrackingLabel ?? undefined,
});

const toEmail = (r: EmailRow): EmailThread => ({
  id: r.id,
  subject: r.subject,
  from: r.fromAddr,
  snippet: r.snippet,
  date: r.date,
  labelIds: r.labelIds ? JSON.parse(r.labelIds) : [],
  workspaceId: r.workspaceId ?? undefined,
});

const toBoard = (r: BoardRow): Board => ({
  id: r.id,
  workspaceId: r.workspaceId,
  name: r.name,
  description: r.description ?? undefined,
  order: r.orderIndex,
  showPositionNumbers: r.showPositionNumbers !== 0,
  createdAt: r.createdAt,
  archivedAt: r.archivedAt ?? undefined,
});

const toBoardList = (r: BoardListRow): BoardList => ({
  id: r.id,
  boardId: r.boardId,
  name: r.name,
  position: r.position,
  width: r.width ?? undefined,
  createdAt: r.createdAt,
});

function parseChecklist(value: string | null): ChecklistItem[] | undefined {
  if (!value) return undefined;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? (parsed as ChecklistItem[]) : undefined;
  } catch {
    return undefined;
  }
}

const toBoardCard = (r: BoardCardRow): BoardCard => ({
  id: r.id,
  boardId: r.boardId,
  listId: r.listId,
  title: r.title,
  notes: r.notes,
  position: r.position,
  dueDate: r.dueDate ?? undefined,
  checklist: parseChecklist(r.checklist),
  linkedItemId: r.linkedItemId ?? undefined,
  roadblocks: parseRoadblocks(r.roadblocks),
  importanceScore: r.importanceScore ?? undefined,
  difficultyScore: r.difficultyScore ?? undefined,
  createdAt: r.createdAt,
  lastTouchedAt: r.lastTouchedAt,
  completedAt: r.completedAt ?? undefined,
});

// ---- Store ------------------------------------------------------------------

export type PlannerStore = ReturnType<typeof createStore>;

export function createStore(options: { dataDir: string }) {
  fs.mkdirSync(options.dataDir, { recursive: true });
  const dbPath = path.join(options.dataDir, 'planner.db');
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS workspaces (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      orderIndex INTEGER NOT NULL DEFAULT 0,
      createdAt TEXT NOT NULL,
      gmailClientId TEXT,
      gmailTrackingLabel TEXT
    );
    CREATE TABLE IF NOT EXISTS items (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      nextAction TEXT,
      notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL,
      people TEXT NOT NULL DEFAULT '[]',
      tags TEXT NOT NULL DEFAULT '[]',
      dueDate TEXT,
      snoozeUntil TEXT,
      waitingSince TEXT,
      gmailThreadId TEXT,
      createdAt TEXT NOT NULL,
      lastTouchedAt TEXT NOT NULL,
      completedAt TEXT,
      pinned INTEGER,
      focusOrder INTEGER,
      projectId TEXT,
      quadrant TEXT,
      workspaceId TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_items_workspace ON items(workspaceId);
    CREATE INDEX IF NOT EXISTS idx_items_status ON items(status);
    CREATE TABLE IF NOT EXISTS emails (
      id TEXT PRIMARY KEY,
      subject TEXT NOT NULL,
      fromAddr TEXT NOT NULL,
      snippet TEXT NOT NULL,
      date TEXT NOT NULL,
      labelIds TEXT NOT NULL DEFAULT '[]',
      workspaceId TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_emails_workspace ON emails(workspaceId);
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS google_tokens (
      workspaceId TEXT PRIMARY KEY,
      accessToken TEXT NOT NULL,
      refreshToken TEXT,
      expiresAt INTEGER NOT NULL,
      scopes TEXT NOT NULL DEFAULT '',
      email TEXT,
      updatedAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS boards (
      id TEXT PRIMARY KEY,
      workspaceId TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT,
      orderIndex INTEGER NOT NULL DEFAULT 0,
      showPositionNumbers INTEGER NOT NULL DEFAULT 1,
      createdAt TEXT NOT NULL,
      archivedAt TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_boards_workspace ON boards(workspaceId);
    CREATE TABLE IF NOT EXISTS board_lists (
      id TEXT PRIMARY KEY,
      boardId TEXT NOT NULL,
      name TEXT NOT NULL,
      position REAL NOT NULL,
      width INTEGER,
      createdAt TEXT NOT NULL,
      FOREIGN KEY (boardId) REFERENCES boards(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_board_lists_board ON board_lists(boardId);
    CREATE TABLE IF NOT EXISTS board_cards (
      id TEXT PRIMARY KEY,
      boardId TEXT NOT NULL,
      listId TEXT NOT NULL,
      title TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      position REAL NOT NULL,
      dueDate TEXT,
      checklist TEXT,
      linkedItemId TEXT,
      roadblocks TEXT,
      importanceScore INTEGER,
      difficultyScore INTEGER,
      createdAt TEXT NOT NULL,
      lastTouchedAt TEXT NOT NULL,
      completedAt TEXT,
      FOREIGN KEY (listId) REFERENCES board_lists(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_board_cards_list ON board_cards(listId);
    CREATE INDEX IF NOT EXISTS idx_board_cards_board ON board_cards(boardId);
    CREATE INDEX IF NOT EXISTS idx_board_cards_linked ON board_cards(linkedItemId);
  `);

  // Idempotent column migration: older DBs may not have the roadblocks / steps
  // columns. SQLite can't do "ADD COLUMN IF NOT EXISTS", so we check
  // table_info first.
  const itemCols = db.prepare<[], { name: string }>(`PRAGMA table_info(items)`).all();
  if (!itemCols.some((c) => c.name === 'roadblocks')) {
    db.exec(`ALTER TABLE items ADD COLUMN roadblocks TEXT`);
  }
  if (!itemCols.some((c) => c.name === 'steps')) {
    db.exec(`ALTER TABLE items ADD COLUMN steps TEXT`);
  }
  if (!itemCols.some((c) => c.name === 'color')) {
    db.exec(`ALTER TABLE items ADD COLUMN color TEXT`);
  }
  if (!itemCols.some((c) => c.name === 'importanceScore')) {
    db.exec(`ALTER TABLE items ADD COLUMN importanceScore INTEGER`);
  }
  if (!itemCols.some((c) => c.name === 'difficultyScore')) {
    db.exec(`ALTER TABLE items ADD COLUMN difficultyScore INTEGER`);
  }

  const boardCardCols = db.prepare<[], { name: string }>(`PRAGMA table_info(board_cards)`).all();
  if (!boardCardCols.some((c) => c.name === 'roadblocks')) {
    db.exec(`ALTER TABLE board_cards ADD COLUMN roadblocks TEXT`);
  }
  if (!boardCardCols.some((c) => c.name === 'importanceScore')) {
    db.exec(`ALTER TABLE board_cards ADD COLUMN importanceScore INTEGER`);
  }
  if (!boardCardCols.some((c) => c.name === 'difficultyScore')) {
    db.exec(`ALTER TABLE board_cards ADD COLUMN difficultyScore INTEGER`);
  }

  const boardListCols = db.prepare<[], { name: string }>(`PRAGMA table_info(board_lists)`).all();
  if (!boardListCols.some((c) => c.name === 'width')) {
    db.exec(`ALTER TABLE board_lists ADD COLUMN width INTEGER`);
  }

  // ---- Prepared statements -------------------------------------------------

  const stmts = {
    getSettings: db.prepare<[string], SettingsRow>('SELECT * FROM settings WHERE key = ?'),
    putSettings: db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)'),

    listWorkspaces: db.prepare<[], WorkspaceRow>(
      'SELECT * FROM workspaces ORDER BY orderIndex ASC, createdAt ASC',
    ),
    getWorkspace: db.prepare<[string], WorkspaceRow>('SELECT * FROM workspaces WHERE id = ?'),
    insertWorkspace: db.prepare(
      `INSERT INTO workspaces (id, name, orderIndex, createdAt, gmailClientId, gmailTrackingLabel)
       VALUES (@id, @name, @orderIndex, @createdAt, @gmailClientId, @gmailTrackingLabel)`,
    ),
    updateWorkspace: db.prepare(
      `UPDATE workspaces SET name = @name, orderIndex = @orderIndex,
       gmailClientId = @gmailClientId, gmailTrackingLabel = @gmailTrackingLabel WHERE id = @id`,
    ),
    deleteWorkspace: db.prepare('DELETE FROM workspaces WHERE id = ?'),
    deleteItemsByWorkspace: db.prepare('DELETE FROM items WHERE workspaceId = ?'),
    deleteEmailsByWorkspace: db.prepare('DELETE FROM emails WHERE workspaceId = ?'),

    listItemsByWorkspace: db.prepare<[string], ItemRow>(
      'SELECT * FROM items WHERE workspaceId = ?',
    ),
    listAllItems: db.prepare<[], ItemRow>('SELECT * FROM items'),
    getItem: db.prepare<[string], ItemRow>('SELECT * FROM items WHERE id = ?'),
    upsertItem: db.prepare(
      `INSERT INTO items (
         id, kind, title, nextAction, notes, status, people, tags,
         dueDate, snoozeUntil, waitingSince, gmailThreadId,
         createdAt, lastTouchedAt, completedAt, pinned, focusOrder,
         projectId, quadrant, workspaceId, roadblocks, steps, color,
         importanceScore, difficultyScore
       ) VALUES (
         @id, @kind, @title, @nextAction, @notes, @status, @people, @tags,
         @dueDate, @snoozeUntil, @waitingSince, @gmailThreadId,
         @createdAt, @lastTouchedAt, @completedAt, @pinned, @focusOrder,
         @projectId, @quadrant, @workspaceId, @roadblocks, @steps, @color,
         @importanceScore, @difficultyScore
       )
       ON CONFLICT(id) DO UPDATE SET
         kind = excluded.kind,
         title = excluded.title,
         nextAction = excluded.nextAction,
         notes = excluded.notes,
         status = excluded.status,
         people = excluded.people,
         tags = excluded.tags,
         dueDate = excluded.dueDate,
         snoozeUntil = excluded.snoozeUntil,
         waitingSince = excluded.waitingSince,
         gmailThreadId = excluded.gmailThreadId,
         createdAt = excluded.createdAt,
         lastTouchedAt = excluded.lastTouchedAt,
         completedAt = excluded.completedAt,
         pinned = excluded.pinned,
         focusOrder = excluded.focusOrder,
         projectId = excluded.projectId,
         quadrant = excluded.quadrant,
         workspaceId = excluded.workspaceId,
         roadblocks = excluded.roadblocks,
         steps = excluded.steps,
         color = excluded.color,
         importanceScore = excluded.importanceScore,
         difficultyScore = excluded.difficultyScore`,
    ),
    deleteItem: db.prepare('DELETE FROM items WHERE id = ?'),
    clearItems: db.prepare('DELETE FROM items'),
    clearEmails: db.prepare('DELETE FROM emails'),
    clearWorkspaces: db.prepare('DELETE FROM workspaces'),

    getGoogleTokens: db.prepare<[string], GoogleTokensRow>(
      'SELECT * FROM google_tokens WHERE workspaceId = ?',
    ),
    upsertGoogleTokens: db.prepare(
      `INSERT INTO google_tokens (workspaceId, accessToken, refreshToken, expiresAt, scopes, email, updatedAt)
       VALUES (@workspaceId, @accessToken, @refreshToken, @expiresAt, @scopes, @email, @updatedAt)
       ON CONFLICT(workspaceId) DO UPDATE SET
         accessToken = excluded.accessToken,
         refreshToken = COALESCE(excluded.refreshToken, google_tokens.refreshToken),
         expiresAt = excluded.expiresAt,
         scopes = excluded.scopes,
         email = COALESCE(excluded.email, google_tokens.email),
         updatedAt = excluded.updatedAt`,
    ),
    deleteGoogleTokens: db.prepare('DELETE FROM google_tokens WHERE workspaceId = ?'),

    listEmailsByWorkspace: db.prepare<[string], EmailRow>(
      'SELECT * FROM emails WHERE workspaceId = ? ORDER BY date DESC',
    ),
    listAllEmails: db.prepare<[], EmailRow>('SELECT * FROM emails'),
    upsertEmail: db.prepare(
      `INSERT INTO emails (id, subject, fromAddr, snippet, date, labelIds, workspaceId)
       VALUES (@id, @subject, @fromAddr, @snippet, @date, @labelIds, @workspaceId)
       ON CONFLICT(id) DO UPDATE SET
         subject = excluded.subject,
         fromAddr = excluded.fromAddr,
         snippet = excluded.snippet,
         date = excluded.date,
         labelIds = excluded.labelIds,
         workspaceId = excluded.workspaceId`,
    ),

    listBoardsByWorkspace: db.prepare<[string], BoardRow>(
      'SELECT * FROM boards WHERE workspaceId = ? ORDER BY orderIndex ASC, createdAt ASC',
    ),
    getBoard: db.prepare<[string], BoardRow>('SELECT * FROM boards WHERE id = ?'),
    insertBoard: db.prepare(
      `INSERT INTO boards (id, workspaceId, name, description, orderIndex, showPositionNumbers, createdAt, archivedAt)
       VALUES (@id, @workspaceId, @name, @description, @orderIndex, @showPositionNumbers, @createdAt, @archivedAt)`,
    ),
    updateBoard: db.prepare(
      `UPDATE boards SET name = @name, description = @description, orderIndex = @orderIndex,
         showPositionNumbers = @showPositionNumbers, archivedAt = @archivedAt WHERE id = @id`,
    ),
    deleteBoard: db.prepare('DELETE FROM boards WHERE id = ?'),

    listListsByBoard: db.prepare<[string], BoardListRow>(
      'SELECT * FROM board_lists WHERE boardId = ? ORDER BY position ASC, createdAt ASC',
    ),
    getList: db.prepare<[string], BoardListRow>('SELECT * FROM board_lists WHERE id = ?'),
    insertList: db.prepare(
      `INSERT INTO board_lists (id, boardId, name, position, width, createdAt)
       VALUES (@id, @boardId, @name, @position, @width, @createdAt)`,
    ),
    updateList: db.prepare(
      `UPDATE board_lists SET name = @name, position = @position, width = @width WHERE id = @id`,
    ),
    deleteList: db.prepare('DELETE FROM board_lists WHERE id = ?'),

    listCardsByBoard: db.prepare<[string], BoardCardRow>(
      'SELECT * FROM board_cards WHERE boardId = ? ORDER BY position ASC, createdAt ASC',
    ),
    listCardsByList: db.prepare<[string], BoardCardRow>(
      'SELECT * FROM board_cards WHERE listId = ? ORDER BY position ASC, createdAt ASC',
    ),
    getCard: db.prepare<[string], BoardCardRow>('SELECT * FROM board_cards WHERE id = ?'),
    maxCardPositionInList: db.prepare<[string], { maxPos: number | null }>(
      'SELECT MAX(position) as maxPos FROM board_cards WHERE listId = ?',
    ),
    maxListPositionInBoard: db.prepare<[string], { maxPos: number | null }>(
      'SELECT MAX(position) as maxPos FROM board_lists WHERE boardId = ?',
    ),
    listCardsByWorkspace: db.prepare<[string], BoardCardRow>(
      `SELECT c.* FROM board_cards c
       INNER JOIN boards b ON c.boardId = b.id
       WHERE b.workspaceId = ?
       ORDER BY c.createdAt ASC`,
    ),
    insertCard: db.prepare(
      `INSERT INTO board_cards (id, boardId, listId, title, notes, position, dueDate, checklist,
         linkedItemId, roadblocks, importanceScore, difficultyScore, createdAt, lastTouchedAt, completedAt)
       VALUES (@id, @boardId, @listId, @title, @notes, @position, @dueDate, @checklist,
         @linkedItemId, @roadblocks, @importanceScore, @difficultyScore, @createdAt, @lastTouchedAt, @completedAt)`,
    ),
    updateCard: db.prepare(
      `UPDATE board_cards SET listId = @listId, title = @title, notes = @notes, position = @position,
         dueDate = @dueDate, checklist = @checklist, linkedItemId = @linkedItemId,
         roadblocks = @roadblocks, importanceScore = @importanceScore, difficultyScore = @difficultyScore,
         lastTouchedAt = @lastTouchedAt, completedAt = @completedAt WHERE id = @id`,
    ),
    deleteCard: db.prepare('DELETE FROM board_cards WHERE id = ?'),
  };

  // ---- Helpers -------------------------------------------------------------

  function readSettings(): Settings {
    const row = stmts.getSettings.get(SETTINGS_KEY);
    if (!row) return { ...defaultSettings };
    try {
      return { ...defaultSettings, ...JSON.parse(row.value) };
    } catch {
      return { ...defaultSettings };
    }
  }

  function writeSettings(settings: Settings): void {
    stmts.putSettings.run(SETTINGS_KEY, JSON.stringify(settings));
  }

  function itemToRow(item: Item): Record<string, unknown> {
    return {
      id: item.id,
      kind: item.kind,
      title: item.title,
      nextAction: item.nextAction ?? null,
      notes: item.notes,
      status: item.status,
      people: JSON.stringify(item.people ?? []),
      tags: JSON.stringify(item.tags ?? []),
      dueDate: item.dueDate ?? null,
      snoozeUntil: item.snoozeUntil ?? null,
      waitingSince: item.waitingSince ?? null,
      gmailThreadId: item.gmailThreadId ?? null,
      createdAt: item.createdAt,
      lastTouchedAt: item.lastTouchedAt,
      completedAt: item.completedAt ?? null,
      pinned: item.pinned === undefined ? null : item.pinned ? 1 : 0,
      focusOrder: item.focusOrder ?? null,
      projectId: item.projectId ?? null,
      quadrant: item.quadrant ?? null,
      workspaceId: item.workspaceId ?? null,
      roadblocks:
        item.roadblocks && item.roadblocks.length ? JSON.stringify(item.roadblocks) : null,
      steps: item.steps && item.steps.length ? JSON.stringify(item.steps) : null,
      color: item.color ?? null,
      importanceScore: item.importanceScore ?? null,
      difficultyScore: item.difficultyScore ?? null,
    };
  }

  function emailToRow(email: EmailThread): Record<string, unknown> {
    return {
      id: email.id,
      subject: email.subject,
      fromAddr: email.from,
      snippet: email.snippet,
      date: email.date,
      labelIds: JSON.stringify(email.labelIds ?? []),
      workspaceId: email.workspaceId ?? null,
    };
  }

  function workspaceToRow(ws: Workspace): Record<string, unknown> {
    return {
      id: ws.id,
      name: ws.name,
      orderIndex: ws.order,
      createdAt: ws.createdAt,
      gmailClientId: ws.gmailClientId ?? null,
      gmailTrackingLabel: ws.gmailTrackingLabel ?? null,
    };
  }

  function ensureInitialized(): void {
    const workspaces = stmts.listWorkspaces.all().map(toWorkspace);
    const settings = readSettings();
    let settingsDirty = false;
    let defaultId: string;

    if (!workspaces.length) {
      const ws: Workspace = {
        id: randomUUID(),
        name: DEFAULT_WORKSPACE_NAME,
        order: 0,
        createdAt: nowIso(),
        gmailTrackingLabel: DEFAULT_GMAIL_LABEL,
      };
      stmts.insertWorkspace.run(workspaceToRow(ws));
      defaultId = ws.id;
    } else {
      defaultId = workspaces[0].id;
    }

    const workspaceIds = new Set(
      (workspaces.length ? workspaces.map((w) => w.id) : [defaultId]),
    );
    if (!settings.activeWorkspaceId || !workspaceIds.has(settings.activeWorkspaceId)) {
      settings.activeWorkspaceId = defaultId;
      settingsDirty = true;
    }
    if (settingsDirty) writeSettings(settings);

    // Ensure items with no workspaceId get stamped with the default.
    const orphans = stmts.listAllItems.all().filter((r) => !r.workspaceId);
    if (orphans.length) {
      const tx = db.transaction((rows: ItemRow[]) => {
        for (const r of rows) {
          const item = toItem(r);
          item.workspaceId = defaultId;
          stmts.upsertItem.run(itemToRow(item));
        }
      });
      tx(orphans);
    }
    const orphanEmails = stmts.listAllEmails.all().filter((r) => !r.workspaceId);
    if (orphanEmails.length) {
      const tx = db.transaction((rows: EmailRow[]) => {
        for (const r of rows) {
          const em = toEmail(r);
          em.workspaceId = defaultId;
          stmts.upsertEmail.run(emailToRow(em));
        }
      });
      tx(orphanEmails);
    }
  }

  ensureInitialized();

  function getActiveWorkspaceId(): string {
    const settings = readSettings();
    if (settings.activeWorkspaceId) return settings.activeWorkspaceId;
    const first = stmts.listWorkspaces.all()[0];
    return first.id;
  }

  // ---- Workspace API -------------------------------------------------------

  const workspaceApi = {
    list(): Workspace[] {
      return stmts.listWorkspaces.all().map(toWorkspace);
    },
    getActive(): Workspace {
      const id = getActiveWorkspaceId();
      const row = stmts.getWorkspace.get(id);
      if (row) return toWorkspace(row);
      const fallback = stmts.listWorkspaces.all()[0];
      return toWorkspace(fallback);
    },
    getActiveId(): string {
      return getActiveWorkspaceId();
    },
    setActive(id: string): void {
      const row = stmts.getWorkspace.get(id);
      if (!row) return;
      const settings = readSettings();
      settings.activeWorkspaceId = id;
      writeSettings(settings);
    },
    create(name: string): Workspace {
      const trimmed = name.trim() || 'Untitled planner';
      const all = workspaceApi.list();
      const nextOrder = all.length ? Math.max(...all.map((w) => w.order)) + 1 : 0;
      const ws: Workspace = {
        id: randomUUID(),
        name: trimmed,
        order: nextOrder,
        createdAt: nowIso(),
      };
      stmts.insertWorkspace.run(workspaceToRow(ws));
      return ws;
    },
    rename(id: string, name: string): void {
      const trimmed = name.trim();
      if (!trimmed) return;
      const row = stmts.getWorkspace.get(id);
      if (!row) return;
      const ws = toWorkspace(row);
      ws.name = trimmed;
      stmts.updateWorkspace.run(workspaceToRow(ws));
    },
    update(
      id: string,
      patch: Partial<Pick<Workspace, 'name' | 'gmailClientId' | 'gmailTrackingLabel'>>,
    ): Workspace | undefined {
      const row = stmts.getWorkspace.get(id);
      if (!row) return undefined;
      const current = toWorkspace(row);
      const merged: Workspace = { ...current, ...patch };
      if (patch.name !== undefined) merged.name = patch.name.trim() || current.name;
      stmts.updateWorkspace.run(workspaceToRow(merged));
      return merged;
    },
    remove(id: string): void {
      const all = workspaceApi.list();
      if (all.length <= 1) return;
      const tx = db.transaction((targetId: string) => {
        stmts.deleteItemsByWorkspace.run(targetId);
        stmts.deleteEmailsByWorkspace.run(targetId);
        stmts.deleteWorkspace.run(targetId);
      });
      tx(id);
      const activeId = getActiveWorkspaceId();
      if (activeId === id) {
        const next = workspaceApi.list()[0];
        workspaceApi.setActive(next.id);
      }
    },
  };

  // ---- Item API ------------------------------------------------------------

  const itemApi = {
    list(workspaceId?: string): Item[] {
      const wsId = workspaceId ?? getActiveWorkspaceId();
      return stmts.listItemsByWorkspace.all(wsId).map(toItem);
    },
    get(id: string): Item | undefined {
      const row = stmts.getItem.get(id);
      return row ? toItem(row) : undefined;
    },
    upsert(item: Item, touch = true): Item {
      const wsId = item.workspaceId ?? getActiveWorkspaceId();
      const next: Item = {
        ...item,
        workspaceId: wsId,
        lastTouchedAt: touch ? nowIso() : item.lastTouchedAt,
      };
      stmts.upsertItem.run(itemToRow(next));
      return next;
    },
    create(
      partial: Pick<Item, 'title' | 'kind'> & Partial<Item>,
    ): Item {
      const createdAt = nowIso();
      const wsId = partial.workspaceId ?? getActiveWorkspaceId();
      const item: Item = {
        id: randomUUID(),
        title: partial.title,
        kind: partial.kind,
        status: partial.status ?? 'active',
        nextAction: partial.nextAction ?? '',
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
        workspaceId: wsId,
        createdAt,
        lastTouchedAt: createdAt,
      };
      stmts.upsertItem.run(itemToRow(item));
      return item;
    },
    setStatus(id: string, status: ItemStatus): void {
      const row = stmts.getItem.get(id);
      if (!row) return;
      const item = toItem(row);
      item.status = status;
      item.lastTouchedAt = nowIso();
      if (status === 'waiting' && !item.waitingSince) item.waitingSince = nowIso();
      if (status !== 'waiting') item.waitingSince = undefined;
      if (status === 'done') {
        item.completedAt = nowIso();
        item.pinned = false;
      } else {
        item.completedAt = undefined;
      }
      stmts.upsertItem.run(itemToRow(item));
    },
    appendNote(id: string, note: string): void {
      if (!note.trim()) return;
      const row = stmts.getItem.get(id);
      if (!row) return;
      const item = toItem(row);
      const prefix = item.notes ? `${item.notes}\n\n` : '';
      item.notes = `${prefix}- ${new Date().toLocaleString()}: ${note.trim()}`;
      item.lastTouchedAt = nowIso();
      stmts.upsertItem.run(itemToRow(item));
    },
    remove(id: string): void {
      stmts.deleteItem.run(id);
    },
    todayBuckets(workspaceId?: string): TodayBuckets {
      const items = itemApi.list(workspaceId);
      const settings = settingsApi.get();
      const staleBoundary = daysAgoMs(settings.staleDays);
      const waitingBoundary = daysAgoMs(settings.waitingQuietDays);
      const activeItems = items.filter((it) => it.status !== 'done' && it.kind !== 'inbox');
      const overdue = activeItems
        .filter((it) => it.dueDate && new Date(it.dueDate).getTime() < endOfToday())
        .sort((a, b) => new Date(a.dueDate ?? 0).getTime() - new Date(b.dueDate ?? 0).getTime());
      const stale = activeItems
        .filter(
          (it) =>
            it.status === 'active' &&
            !inFuture(it.snoozeUntil) &&
            new Date(it.lastTouchedAt).getTime() < staleBoundary,
        )
        .sort(
          (a, b) => new Date(a.lastTouchedAt).getTime() - new Date(b.lastTouchedAt).getTime(),
        );
      const waitingQuiet = activeItems
        .filter(
          (it) =>
            it.status === 'waiting' &&
            it.waitingSince &&
            new Date(it.waitingSince).getTime() < waitingBoundary,
        )
        .sort(
          (a, b) =>
            new Date(a.waitingSince ?? '').getTime() - new Date(b.waitingSince ?? '').getTime(),
        );
      return { overdue, stale, waitingQuiet };
    },
    focusList(workspaceId?: string): Item[] {
      const items = itemApi.list(workspaceId);
      return items
        .filter((it) => it.pinned && it.status !== 'done')
        .sort((a, b) => (a.focusOrder ?? 0) - (b.focusOrder ?? 0))
        .slice(0, FOCUS_CAP);
    },
    setPinned(id: string, pinned: boolean): { pinned: boolean; focusFull: boolean } {
      const row = stmts.getItem.get(id);
      if (!row) return { pinned: false, focusFull: false };
      const item = toItem(row);
      if (pinned) {
        const wsId = item.workspaceId ?? getActiveWorkspaceId();
        const existing = itemApi
          .list(wsId)
          .filter((it) => it.pinned && it.id !== id && it.status !== 'done')
          .sort((a, b) => (a.focusOrder ?? 0) - (b.focusOrder ?? 0));
        if (existing.length >= FOCUS_CAP) return { pinned: item.pinned ?? false, focusFull: true };
        const nextOrder = existing.length
          ? Math.max(...existing.map((it) => it.focusOrder ?? 0)) + 1
          : 0;
        item.pinned = true;
        item.focusOrder = nextOrder;
      } else {
        item.pinned = false;
        item.focusOrder = undefined;
      }
      item.lastTouchedAt = nowIso();
      stmts.upsertItem.run(itemToRow(item));
      return { pinned: item.pinned ?? false, focusFull: false };
    },
    setQuadrant(id: string, quadrant: Quadrant | null): void {
      const row = stmts.getItem.get(id);
      if (!row) return;
      const item = toItem(row);
      item.quadrant = quadrant ?? undefined;
      item.lastTouchedAt = nowIso();
      stmts.upsertItem.run(itemToRow(item));
    },
    setColor(id: string, color: string | null): void {
      const row = stmts.getItem.get(id);
      if (!row) return;
      const item = toItem(row);
      item.color = color ? color : undefined;
      item.lastTouchedAt = nowIso();
      stmts.upsertItem.run(itemToRow(item));
    },
    reorderFocus(id: string, direction: -1 | 1): void {
      const list = itemApi.focusList();
      const index = list.findIndex((it) => it.id === id);
      if (index < 0) return;
      const target = index + direction;
      if (target < 0 || target >= list.length) return;
      const a = list[index];
      const b = list[target];
      const aOrder = a.focusOrder ?? 0;
      const bOrder = b.focusOrder ?? 0;
      a.focusOrder = bOrder;
      b.focusOrder = aOrder;
      stmts.upsertItem.run(itemToRow(a));
      stmts.upsertItem.run(itemToRow(b));
    },
    staleForReview(workspaceId?: string): Item[] {
      const items = itemApi.list(workspaceId);
      const settings = settingsApi.get();
      const staleBoundary = daysAgoMs(settings.staleDays);
      return items
        .filter(
          (it) =>
            it.status === 'active' &&
            new Date(it.lastTouchedAt).getTime() < staleBoundary,
        )
        .sort(
          (a, b) => new Date(a.lastTouchedAt).getTime() - new Date(b.lastTouchedAt).getTime(),
        );
    },
    completedSince(sinceIso: string, workspaceId?: string): Item[] {
      const items = itemApi.list(workspaceId);
      const since = new Date(sinceIso).getTime();
      return items
        .filter(
          (it) => it.status === 'done' && it.completedAt && new Date(it.completedAt).getTime() >= since,
        )
        .sort(
          (a, b) => new Date(b.completedAt ?? '').getTime() - new Date(a.completedAt ?? '').getTime(),
        );
    },
  };

  // ---- Email API -----------------------------------------------------------

  const emailApi = {
    upsertMany(threads: EmailThread[]): void {
      const wsId = getActiveWorkspaceId();
      const tx = db.transaction((rows: EmailThread[]) => {
        for (const thread of rows) {
          const withWs: EmailThread = { ...thread, workspaceId: thread.workspaceId ?? wsId };
          stmts.upsertEmail.run(emailToRow(withWs));
        }
      });
      tx(threads);
    },
    list(): EmailThread[] {
      const wsId = getActiveWorkspaceId();
      return stmts.listEmailsByWorkspace.all(wsId).map(toEmail);
    },
  };

  // ---- Board API -----------------------------------------------------------

  const POSITION_STEP = 1024;
  const POSITION_MIN_GAP = 0.0001;

  function boardToRow(b: Board): Record<string, unknown> {
    return {
      id: b.id,
      workspaceId: b.workspaceId,
      name: b.name,
      description: b.description ?? null,
      orderIndex: b.order,
      showPositionNumbers: b.showPositionNumbers ? 1 : 0,
      createdAt: b.createdAt,
      archivedAt: b.archivedAt ?? null,
    };
  }

  function boardListToRow(l: BoardList): Record<string, unknown> {
    return {
      id: l.id,
      boardId: l.boardId,
      name: l.name,
      position: l.position,
      width: l.width ?? null,
      createdAt: l.createdAt,
    };
  }

  function boardCardToRow(c: BoardCard): Record<string, unknown> {
    return {
      id: c.id,
      boardId: c.boardId,
      listId: c.listId,
      title: c.title,
      notes: c.notes,
      position: c.position,
      dueDate: c.dueDate ?? null,
      checklist: c.checklist && c.checklist.length ? JSON.stringify(c.checklist) : null,
      linkedItemId: c.linkedItemId ?? null,
      roadblocks: c.roadblocks && c.roadblocks.length ? JSON.stringify(c.roadblocks) : null,
      importanceScore: c.importanceScore ?? null,
      difficultyScore: c.difficultyScore ?? null,
      createdAt: c.createdAt,
      lastTouchedAt: c.lastTouchedAt,
      completedAt: c.completedAt ?? null,
    };
  }

  // Renumber every card in a list to evenly-spaced positions if any two adjacent
  // positions have collapsed below POSITION_MIN_GAP. Cheap to call after every
  // move that lands "between" two cards.
  function maybeRenumberListCards(listId: string): void {
    const cards = stmts.listCardsByList.all(listId).map(toBoardCard);
    if (cards.length < 2) return;
    let needsRenumber = false;
    for (let i = 1; i < cards.length; i++) {
      if (cards[i].position - cards[i - 1].position < POSITION_MIN_GAP) {
        needsRenumber = true;
        break;
      }
    }
    if (!needsRenumber) return;
    const tx = db.transaction(() => {
      cards.forEach((card, i) => {
        const next: BoardCard = { ...card, position: (i + 1) * POSITION_STEP };
        stmts.updateCard.run(boardCardToRow(next));
      });
    });
    tx();
  }

  function maybeRenumberBoardLists(boardId: string): void {
    const lists = stmts.listListsByBoard.all(boardId).map(toBoardList);
    if (lists.length < 2) return;
    let needsRenumber = false;
    for (let i = 1; i < lists.length; i++) {
      if (lists[i].position - lists[i - 1].position < POSITION_MIN_GAP) {
        needsRenumber = true;
        break;
      }
    }
    if (!needsRenumber) return;
    const tx = db.transaction(() => {
      lists.forEach((list, i) => {
        const next: BoardList = { ...list, position: (i + 1) * POSITION_STEP };
        stmts.updateList.run(boardListToRow(next));
      });
    });
    tx();
  }

  const boardApi = {
    list(workspaceId?: string): Board[] {
      const wsId = workspaceId ?? getActiveWorkspaceId();
      return stmts.listBoardsByWorkspace.all(wsId).map(toBoard);
    },
    get(id: string): Board | undefined {
      const row = stmts.getBoard.get(id);
      return row ? toBoard(row) : undefined;
    },
    create(input: { name: string; description?: string; showPositionNumbers?: boolean }): Board {
      const wsId = getActiveWorkspaceId();
      const existing = boardApi.list(wsId);
      const nextOrder = existing.length ? Math.max(...existing.map((b) => b.order)) + 1 : 0;
      const board: Board = {
        id: randomUUID(),
        workspaceId: wsId,
        name: input.name.trim() || 'Untitled board',
        description: input.description?.trim() || undefined,
        order: nextOrder,
        showPositionNumbers: input.showPositionNumbers ?? true,
        createdAt: nowIso(),
      };
      stmts.insertBoard.run(boardToRow(board));
      return board;
    },
    patch(
      id: string,
      patch: Partial<Pick<Board, 'name' | 'description' | 'showPositionNumbers' | 'archivedAt'>>,
    ): Board | undefined {
      const row = stmts.getBoard.get(id);
      if (!row) return undefined;
      const current = toBoard(row);
      const next: Board = {
        ...current,
        name: patch.name !== undefined ? patch.name.trim() || current.name : current.name,
        description: patch.description !== undefined ? patch.description : current.description,
        showPositionNumbers:
          patch.showPositionNumbers !== undefined
            ? patch.showPositionNumbers
            : current.showPositionNumbers,
        archivedAt: patch.archivedAt !== undefined ? patch.archivedAt : current.archivedAt,
      };
      stmts.updateBoard.run(boardToRow(next));
      return next;
    },
    remove(id: string): void {
      stmts.deleteBoard.run(id);
    },
    reorder(id: string, direction: -1 | 1): void {
      const row = stmts.getBoard.get(id);
      if (!row) return;
      const current = toBoard(row);
      const siblings = boardApi.list(current.workspaceId).sort((a, b) => a.order - b.order);
      const index = siblings.findIndex((b) => b.id === id);
      if (index < 0) return;
      const target = index + direction;
      if (target < 0 || target >= siblings.length) return;
      const a = siblings[index];
      const b = siblings[target];
      const aOrder = a.order;
      const bOrder = b.order;
      a.order = bOrder;
      b.order = aOrder;
      stmts.updateBoard.run(boardToRow(a));
      stmts.updateBoard.run(boardToRow(b));
    },

    // ---- Lists ----
    listLists(boardId: string): BoardList[] {
      return stmts.listListsByBoard.all(boardId).map(toBoardList);
    },
    createList(boardId: string, name: string): BoardList {
      const board = stmts.getBoard.get(boardId);
      if (!board) throw new Error('Board not found');
      const maxPos = stmts.maxListPositionInBoard.get(boardId)?.maxPos ?? 0;
      const list: BoardList = {
        id: randomUUID(),
        boardId,
        name: name.trim() || 'Untitled list',
        position: maxPos + POSITION_STEP,
        createdAt: nowIso(),
      };
      stmts.insertList.run(boardListToRow(list));
      return list;
    },
    patchList(
      id: string,
      patch: { name?: string; width?: number | null },
    ): BoardList | undefined {
      const row = stmts.getList.get(id);
      if (!row) return undefined;
      const current = toBoardList(row);
      const next: BoardList = {
        ...current,
        name: patch.name !== undefined ? patch.name.trim() || current.name : current.name,
        width:
          patch.width !== undefined
            ? patch.width === null
              ? undefined
              : patch.width
            : current.width,
      };
      stmts.updateList.run(boardListToRow(next));
      return next;
    },
    removeList(id: string): void {
      stmts.deleteList.run(id);
    },
    moveList(id: string, position: number): BoardList | undefined {
      const row = stmts.getList.get(id);
      if (!row) return undefined;
      const next: BoardList = { ...toBoardList(row), position };
      stmts.updateList.run(boardListToRow(next));
      maybeRenumberBoardLists(next.boardId);
      const refreshed = stmts.getList.get(id);
      return refreshed ? toBoardList(refreshed) : next;
    },

    // ---- Cards ----
    listCardsForWorkspace(workspaceId?: string): BoardCard[] {
      const wsId = workspaceId ?? getActiveWorkspaceId();
      return stmts.listCardsByWorkspace.all(wsId).map(toBoardCard);
    },
    listCards(boardId: string): BoardCard[] {
      return stmts.listCardsByBoard.all(boardId).map(toBoardCard);
    },
    listCardsForList(listId: string): BoardCard[] {
      return stmts.listCardsByList.all(listId).map(toBoardCard);
    },
    getCard(id: string): BoardCard | undefined {
      const row = stmts.getCard.get(id);
      return row ? toBoardCard(row) : undefined;
    },
    createCard(
      listId: string,
      input: {
        title: string;
        notes?: string;
        dueDate?: string;
        checklist?: ChecklistItem[];
        linkedItemId?: string;
      },
    ): BoardCard {
      const listRow = stmts.getList.get(listId);
      if (!listRow) throw new Error('List not found');
      const list = toBoardList(listRow);
      const maxPos = stmts.maxCardPositionInList.get(listId)?.maxPos ?? 0;
      const now = nowIso();
      const card: BoardCard = {
        id: randomUUID(),
        boardId: list.boardId,
        listId,
        title: input.title.trim(),
        notes: input.notes ?? '',
        position: maxPos + POSITION_STEP,
        dueDate: input.dueDate,
        checklist: input.checklist,
        linkedItemId: input.linkedItemId,
        roadblocks: undefined,
        importanceScore: undefined,
        difficultyScore: undefined,
        createdAt: now,
        lastTouchedAt: now,
      };
      stmts.insertCard.run(boardCardToRow(card));
      return card;
    },
    patchCard(
      id: string,
      // The first half is the simple `T | undefined` set. The second half defines
      // the three nullable-on-clear fields explicitly — kept OUT of the Pick<> so
      // that the intersection doesn't collapse `null` away (Pick<BoardCard, …>
      // would type them as `number | undefined`, and `(number | undefined) &
      // (number | null | undefined)` resolves to `number | undefined`).
      patch: Partial<
        Pick<
          BoardCard,
          'title' | 'notes' | 'dueDate' | 'checklist' | 'linkedItemId' | 'completedAt'
        >
      > &
        Partial<{
          importanceScore: number | null;
          difficultyScore: number | null;
          roadblocks: Roadblock[] | null;
        }>,
    ): BoardCard | undefined {
      const row = stmts.getCard.get(id);
      if (!row) return undefined;
      const current = toBoardCard(row);
      const next: BoardCard = {
        ...current,
        title: patch.title !== undefined ? patch.title.trim() || current.title : current.title,
        notes: patch.notes !== undefined ? patch.notes : current.notes,
        dueDate: patch.dueDate !== undefined ? patch.dueDate : current.dueDate,
        checklist: patch.checklist !== undefined ? patch.checklist : current.checklist,
        linkedItemId:
          patch.linkedItemId !== undefined ? patch.linkedItemId : current.linkedItemId,
        roadblocks:
          patch.roadblocks !== undefined
            ? patch.roadblocks === null
              ? undefined
              : patch.roadblocks
            : current.roadblocks,
        importanceScore:
          patch.importanceScore !== undefined
            ? patch.importanceScore === null
              ? undefined
              : patch.importanceScore
            : current.importanceScore,
        difficultyScore:
          patch.difficultyScore !== undefined
            ? patch.difficultyScore === null
              ? undefined
              : patch.difficultyScore
            : current.difficultyScore,
        completedAt: patch.completedAt !== undefined ? patch.completedAt : current.completedAt,
        lastTouchedAt: nowIso(),
      };
      stmts.updateCard.run(boardCardToRow(next));
      return next;
    },
    removeCard(id: string): void {
      stmts.deleteCard.run(id);
    },
    moveCard(id: string, listId: string, position: number): BoardCard | undefined {
      const row = stmts.getCard.get(id);
      if (!row) return undefined;
      const listRow = stmts.getList.get(listId);
      if (!listRow) return undefined;
      const list = toBoardList(listRow);
      const next: BoardCard = {
        ...toBoardCard(row),
        listId,
        boardId: list.boardId,
        position,
        lastTouchedAt: nowIso(),
      };
      stmts.updateCard.run(boardCardToRow(next));
      maybeRenumberListCards(listId);
      const refreshed = stmts.getCard.get(id);
      return refreshed ? toBoardCard(refreshed) : next;
    },
    linkCardToItem(id: string, itemId: string | null): BoardCard | undefined {
      const row = stmts.getCard.get(id);
      if (!row) return undefined;
      const next: BoardCard = {
        ...toBoardCard(row),
        linkedItemId: itemId ?? undefined,
        lastTouchedAt: nowIso(),
      };
      stmts.updateCard.run(boardCardToRow(next));
      return next;
    },
    createCardFromItem(listId: string, itemId: string): BoardCard {
      const item = itemApi.get(itemId);
      if (!item) throw new Error('Item not found');
      return boardApi.createCard(listId, {
        title: item.title,
        notes: item.notes,
        dueDate: item.dueDate,
        linkedItemId: item.id,
      });
    },
  };

  // ---- Google tokens API ---------------------------------------------------

  function tokensRowToObj(r: GoogleTokensRow): GoogleTokens {
    return {
      workspaceId: r.workspaceId,
      accessToken: r.accessToken,
      refreshToken: r.refreshToken,
      expiresAt: r.expiresAt,
      scopes: r.scopes ? r.scopes.split(' ').filter(Boolean) : [],
      email: r.email,
      updatedAt: r.updatedAt,
    };
  }

  const googleApi = {
    get(workspaceId: string): GoogleTokens | undefined {
      const row = stmts.getGoogleTokens.get(workspaceId);
      return row ? tokensRowToObj(row) : undefined;
    },
    save(input: {
      workspaceId: string;
      accessToken: string;
      refreshToken?: string | null;
      expiresAt: number;
      scopes: string[];
      email?: string | null;
    }): GoogleTokens {
      const row = {
        workspaceId: input.workspaceId,
        accessToken: input.accessToken,
        refreshToken: input.refreshToken ?? null,
        expiresAt: input.expiresAt,
        scopes: (input.scopes ?? []).join(' '),
        email: input.email ?? null,
        updatedAt: nowIso(),
      };
      stmts.upsertGoogleTokens.run(row);
      return tokensRowToObj({ ...row, refreshToken: row.refreshToken ?? null });
    },
    remove(workspaceId: string): void {
      stmts.deleteGoogleTokens.run(workspaceId);
    },
  };

  // ---- Settings API --------------------------------------------------------

  const settingsApi = {
    get(): Settings {
      return readSettings();
    },
    update(next: Partial<Settings>): Settings {
      const current = readSettings();
      const merged: Settings = { ...current, ...next };
      writeSettings(merged);
      return merged;
    },
  };

  // ---- Export / import -----------------------------------------------------

  function exportSnapshot() {
    return {
      exportedAt: nowIso(),
      items: stmts.listAllItems.all().map(toItem),
      emails: stmts.listAllEmails.all().map(toEmail),
      settings: readSettings(),
      workspaces: workspaceApi.list(),
    };
  }

  function importSnapshot(payload: {
    items?: Item[];
    emails?: EmailThread[];
    settings?: Partial<Settings>;
    workspaces?: Workspace[];
    mode?: 'replace' | 'merge';
  }): { mode: 'replace' | 'merge'; items: number; workspaces: number; emails: number } {
    const mode: 'replace' | 'merge' = payload.mode ?? 'replace';
    const itemCount = (payload.items ?? []).length;
    const wsCount = (payload.workspaces ?? []).length;
    const emailCount = (payload.emails ?? []).length;

    const tx = db.transaction(() => {
      if (mode === 'replace') {
        stmts.clearItems.run();
        stmts.clearEmails.run();
        stmts.clearWorkspaces.run();

        let workspaces = payload.workspaces ?? [];
        if (!workspaces.length) {
          workspaces = [
            { id: randomUUID(), name: DEFAULT_WORKSPACE_NAME, order: 0, createdAt: nowIso() },
          ];
        }
        const defaultWsId = workspaces[0].id;
        for (const ws of workspaces) stmts.insertWorkspace.run(workspaceToRow(ws));

        for (const item of payload.items ?? []) {
          const next: Item = { ...item, workspaceId: item.workspaceId ?? defaultWsId };
          stmts.upsertItem.run(itemToRow(next));
        }
        for (const email of payload.emails ?? []) {
          const next: EmailThread = { ...email, workspaceId: email.workspaceId ?? defaultWsId };
          stmts.upsertEmail.run(emailToRow(next));
        }

        const wsIds = new Set(workspaces.map((w) => w.id));
        const incoming = payload.settings ?? {};
        const next: Settings = {
          ...defaultSettings,
          ...incoming,
          activeWorkspaceId:
            incoming.activeWorkspaceId && wsIds.has(incoming.activeWorkspaceId)
              ? incoming.activeWorkspaceId
              : defaultWsId,
        };
        writeSettings(next);
        return;
      }

      // --- merge ---
      // Upsert incoming workspaces without clearing existing ones. Any items or
      // emails referencing a workspace that doesn't exist (and wasn't included
      // in the payload) fall back to the currently-active workspace so nothing
      // ends up orphaned and invisible.
      const activeId = getActiveWorkspaceId();
      for (const ws of payload.workspaces ?? []) {
        const existing = stmts.getWorkspace.get(ws.id);
        if (existing) {
          stmts.updateWorkspace.run(workspaceToRow(ws));
        } else {
          stmts.insertWorkspace.run(workspaceToRow(ws));
        }
      }
      const knownWs = new Set(stmts.listWorkspaces.all().map((w) => w.id));
      for (const item of payload.items ?? []) {
        const wsId = item.workspaceId && knownWs.has(item.workspaceId) ? item.workspaceId : activeId;
        const next: Item = { ...item, workspaceId: wsId };
        stmts.upsertItem.run(itemToRow(next));
      }
      for (const email of payload.emails ?? []) {
        const wsId =
          email.workspaceId && knownWs.has(email.workspaceId) ? email.workspaceId : activeId;
        const next: EmailThread = { ...email, workspaceId: wsId };
        stmts.upsertEmail.run(emailToRow(next));
      }
      // In merge mode we intentionally do NOT overwrite settings — the caller
      // is recovering data, not restoring a whole backup.
    });
    tx();
    return { mode, items: itemCount, workspaces: wsCount, emails: emailCount };
  }

  return {
    db,
    workspaceApi,
    itemApi,
    emailApi,
    boardApi,
    settingsApi,
    googleApi,
    exportSnapshot,
    importSnapshot,
    getActiveWorkspaceId,
  };
}
