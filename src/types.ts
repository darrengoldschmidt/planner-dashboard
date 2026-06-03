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
  // User-chosen accent color for the matrix card (CSS color string, usually a hex).
  color?: string;
  // Self-rated importance 1-10. Drives how many points finishing is worth.
  // Optional so legacy items and old backups still load. If absent we treat
  // the item as worth 1 point on completion.
  importanceScore?: number;
  // Self-rated difficulty 1-10. Adds to the finish-points on top of
  // importance, so a "hard and important" task pays out more than a trivial
  // one. Optional for the same backward-compat reason as importanceScore.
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
// Mirror of server/src/types.ts. Boards live alongside Items but are a
// separate entity — a card may optionally link to an Item via linkedItemId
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
  order: number;
  showPositionNumbers: boolean;
  createdAt: string;
  archivedAt?: string;
};

export type BoardList = {
  id: string;
  boardId: string;
  name: string;
  position: number;
  // Optional user-set width in pixels. Persisted so resized columns survive
  // reloads. Absent = use the default width from CSS.
  width?: number;
  createdAt: string;
};

export type BoardCard = {
  id: string;
  boardId: string;
  listId: string;
  title: string;
  notes: string;
  position: number;
  dueDate?: string;
  checklist?: ChecklistItem[];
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
  /** @deprecated Moved to Workspace. Kept here so old backups still import. */
  gmailClientId?: string;
  /** @deprecated Moved to Workspace. Kept here so old backups still import. */
  gmailTrackingLabel?: string;
  activeWorkspaceId?: string;
  // Default reminder offsets (minutes before event start) used when an event
  // doesn't have its own override. Empty array = no reminders by default.
  defaultReminderOffsets?: number[];
};

export type TodayBuckets = {
  overdue: Item[];
  stale: Item[];
  waitingQuiet: Item[];
};
