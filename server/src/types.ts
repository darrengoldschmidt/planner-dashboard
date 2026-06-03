// Kept in sync with src/types.ts in the frontend package.
// Duplicated rather than imported so the server can build independently.

export type ItemStatus = 'active' | 'waiting' | 'snoozed' | 'parked' | 'done';
export type ItemKind = 'project' | 'followup' | 'task' | 'inbox';
export type Quadrant = 'q1' | 'q2' | 'q3' | 'q4';

export type Roadblock = {
  id: string;
  problem: string;
  solution: string;
  createdAt: string;
  resolvedAt?: string;
};

export type Step = {
  id: string;
  text: string;
  done: boolean;
  createdAt: string;
  completedAt?: string;
};

export type Item = {
  id: string;
  kind: ItemKind;
  title: string;
  nextAction?: string;
  notes: string;
  status: ItemStatus;
  people: string[];
  tags: string[];
  dueDate?: string;
  snoozeUntil?: string;
  waitingSince?: string;
  gmailThreadId?: string;
  createdAt: string;
  lastTouchedAt: string;
  completedAt?: string;
  pinned?: boolean;
  focusOrder?: number;
  projectId?: string;
  quadrant?: Quadrant;
  workspaceId?: string;
  roadblocks?: Roadblock[];
  steps?: Step[];
  color?: string;
  importanceScore?: number;
  difficultyScore?: number;
};

export type Workspace = {
  id: string;
  name: string;
  order: number;
  createdAt: string;
  gmailClientId?: string;
  gmailTrackingLabel?: string;
};

export type EmailThread = {
  id: string;
  subject: string;
  from: string;
  snippet: string;
  date: string;
  labelIds: string[];
  workspaceId?: string;
};

// ---- Boards (Trello-style kanban) ------------------------------------------
// Boards are workspace-scoped. Each board has lists (columns) and each list
// holds cards. Cards are intentionally separate from `Item` — they have their
// own lifecycle. A card may optionally point at an Item via `linkedItemId`
// when the user "brings in" a planner task.

export type ChecklistItem = {
  id: string;
  text: string;
  done: boolean;
  createdAt: string;
  completedAt?: string;
};

export type Board = {
  id: string;
  workspaceId: string;
  name: string;
  description?: string;
  /** Order on the board picker. Lower = earlier. */
  order: number;
  /** Per-board toggle for the position-number badges on cards. */
  showPositionNumbers: boolean;
  createdAt: string;
  archivedAt?: string;
};

export type BoardList = {
  id: string;
  boardId: string;
  name: string;
  /** Float sort key. Insert between two = average; renumber on tight gap. */
  position: number;
  /** Optional user-set width in pixels. Absent = use the UI's default. */
  width?: number;
  createdAt: string;
};

export type BoardCard = {
  id: string;
  boardId: string;
  listId: string;
  title: string;
  notes: string;
  /** Float sort key. Same scheme as BoardList.position. */
  position: number;
  dueDate?: string;
  checklist?: ChecklistItem[];
  /** Optional one-way link to a planner Item (for "bring in" cards). */
  linkedItemId?: string;
  roadblocks?: Roadblock[];
  importanceScore?: number;
  difficultyScore?: number;
  createdAt: string;
  lastTouchedAt: string;
  completedAt?: string;
};

export type Settings = {
  staleDays: number;
  waitingQuietDays: number;
  reviewDay: number;
  theme: 'dark' | 'light';
  activeWorkspaceId?: string;
  defaultReminderOffsets?: number[];
};

export type TodayBuckets = {
  overdue: Item[];
  stale: Item[];
  waitingQuiet: Item[];
};
