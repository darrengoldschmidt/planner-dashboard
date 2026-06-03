import { z } from 'zod';

export const itemStatusSchema = z.enum(['active', 'waiting', 'snoozed', 'parked', 'done']);
export const itemKindSchema = z.enum(['project', 'followup', 'task', 'inbox']);
export const quadrantSchema = z.enum(['q1', 'q2', 'q3', 'q4']);

export const roadblockSchema = z.object({
  id: z.string(),
  problem: z.string(),
  solution: z.string(),
  createdAt: z.string(),
  resolvedAt: z.string().optional(),
});

export const stepSchema = z.object({
  id: z.string(),
  text: z.string(),
  done: z.boolean(),
  createdAt: z.string(),
  completedAt: z.string().optional(),
});

export const itemSchema = z.object({
  id: z.string(),
  kind: itemKindSchema,
  title: z.string(),
  nextAction: z.string().optional(),
  notes: z.string(),
  status: itemStatusSchema,
  people: z.array(z.string()),
  tags: z.array(z.string()),
  dueDate: z.string().optional(),
  snoozeUntil: z.string().optional(),
  waitingSince: z.string().optional(),
  gmailThreadId: z.string().optional(),
  createdAt: z.string(),
  lastTouchedAt: z.string(),
  completedAt: z.string().optional(),
  pinned: z.boolean().optional(),
  focusOrder: z.number().optional(),
  projectId: z.string().optional(),
  quadrant: quadrantSchema.optional(),
  workspaceId: z.string().optional(),
  roadblocks: z.array(roadblockSchema).optional(),
  steps: z.array(stepSchema).optional(),
  color: z.string().optional(),
  importanceScore: z.number().int().min(1).max(10).optional(),
  difficultyScore: z.number().int().min(1).max(10).optional(),
});

export const workspaceSchema = z.object({
  id: z.string(),
  name: z.string(),
  order: z.number(),
  createdAt: z.string(),
  gmailClientId: z.string().optional(),
  gmailTrackingLabel: z.string().optional(),
});

export const emailThreadSchema = z.object({
  id: z.string(),
  subject: z.string(),
  from: z.string(),
  snippet: z.string(),
  date: z.string(),
  labelIds: z.array(z.string()),
  workspaceId: z.string().optional(),
});

export const settingsSchema = z.object({
  staleDays: z.number().int().positive(),
  waitingQuietDays: z.number().int().positive(),
  reviewDay: z.number().int().min(0).max(6),
  theme: z.enum(['dark', 'light']),
  activeWorkspaceId: z.string().optional(),
  defaultReminderOffsets: z.array(z.number().int().min(0).max(60 * 24 * 14)).optional(),
});

export const itemUpsertSchema = itemSchema;

// Partial writes for PATCH /api/items/:id.
export const itemPatchSchema = itemSchema.partial().extend({
  id: z.string().optional(),
});

export const itemCreateSchema = itemSchema
  .partial()
  .extend({
    title: z.string().min(1),
    kind: itemKindSchema,
  })
  .omit({ id: true, createdAt: true, lastTouchedAt: true });

export const workspaceCreateSchema = z.object({
  name: z.string().min(1),
});

export const workspacePatchSchema = z.object({
  name: z.string().optional(),
  gmailClientId: z.string().optional(),
  gmailTrackingLabel: z.string().optional(),
});

// `mode` controls whether the import wipes the DB first or upserts into it.
// "replace" is the backup-restore semantic (destructive, default for safety of
// backward compatibility). "merge" is for non-destructive recovery flows like
// the IndexedDB migration, where we want to add old items without nuking
// anything the user has already created in the new version.
export const importSnapshotSchema = z.object({
  items: z.array(itemSchema).optional(),
  emails: z.array(emailThreadSchema).optional(),
  settings: settingsSchema.partial().optional(),
  workspaces: z.array(workspaceSchema).optional(),
  mode: z.enum(['replace', 'merge']).optional(),
});

export const emailsBulkSchema = z.object({
  threads: z.array(emailThreadSchema),
});

export const appendNoteSchema = z.object({
  note: z.string().min(1),
});

export const setStatusSchema = z.object({
  status: itemStatusSchema,
});

export const setQuadrantSchema = z.object({
  quadrant: quadrantSchema.nullable(),
});

export const setColorSchema = z.object({
  color: z.string().nullable(),
});

export const setPinnedSchema = z.object({
  pinned: z.boolean(),
});

export const reorderFocusSchema = z.object({
  direction: z.union([z.literal(-1), z.literal(1)]),
});

export const setActiveWorkspaceSchema = z.object({
  id: z.string(),
});

// ---- Feedback --------------------------------------------------------------
// Public, unauthenticated endpoint. Caps message length so the route can never
// be used to relay arbitrary payloads through Resend.
// ---- Coach (Break-it-down chat) -------------------------------------------
// Lightweight context the web app sends so the model can speak in specifics.
// We deliberately keep this tighter than the full Item — the coach doesn't
// need (and shouldn't see) tags, projectId, etc.

export const coachChatMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().max(8000),
});

export const coachChatRequestSchema = z.object({
  item: z.object({
    id: z.string().max(200),
    kind: itemKindSchema,
    title: z.string().max(500),
    notes: z.string().max(8000).optional(),
    nextAction: z.string().max(500).optional(),
    dueDate: z.string().max(40).optional(),
  }),
  currentSteps: z
    .array(
      z.object({
        text: z.string().max(500),
        done: z.boolean(),
      }),
    )
    .max(50)
    .optional(),
  // Recent chat history (omits the in-flight user turn — that lives in
  // `userMessage`). Capped to keep the context bill small.
  messages: z.array(coachChatMessageSchema).max(40),
  userMessage: z.string().min(1).max(4000),
  // Optional per-user override key. Must look like an Anthropic key; we
  // never persist it server-side, just use it for this one request.
  userApiKey: z
    .string()
    .max(300)
    .regex(/^sk-ant-[A-Za-z0-9_\-]{20,}$/)
    .optional(),
});

export const feedbackSubmitSchema = z.object({
  category: z.enum(['bug', 'idea', 'improvement', 'other']),
  message: z.string().trim().min(1).max(4000),
  contactEmail: z
    .string()
    .trim()
    .max(254)
    .email()
    .optional()
    .or(z.literal('').transform(() => undefined)),
  pageUrl: z.string().trim().max(500).optional(),
});

// ---- Support (Pace, the in-app CS bot) ------------------------------------
// Same shape as the coach request minus the per-task context, plus optional
// userEmail/userName that the escalation email surfaces back to Darren so he
// has someone to reply to. The server can't fully verify the email matches
// the authenticated user without a Supabase round-trip — for a single-tenant
// bot answering a single founder's inbox, that's overkill. The userId from
// auth is also included in escalations as a tamper-proof reference.

export const supportChatMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().max(8000),
});

export const supportChatRequestSchema = z.object({
  messages: z.array(supportChatMessageSchema).max(40),
  userMessage: z.string().min(1).max(4000),
  userEmail: z
    .string()
    .trim()
    .max(254)
    .email()
    .optional()
    .or(z.literal('').transform(() => undefined)),
  userName: z.string().trim().max(120).optional(),
  pageUrl: z.string().trim().max(500).optional(),
});

// ---- Boards ----------------------------------------------------------------

export const checklistItemSchema = z.object({
  id: z.string(),
  text: z.string(),
  done: z.boolean(),
  createdAt: z.string(),
  completedAt: z.string().optional(),
});

export const boardSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  name: z.string(),
  description: z.string().optional(),
  order: z.number(),
  showPositionNumbers: z.boolean(),
  createdAt: z.string(),
  archivedAt: z.string().optional(),
});

export const boardListSchema = z.object({
  id: z.string(),
  boardId: z.string(),
  name: z.string(),
  position: z.number(),
  width: z.number().int().positive().optional(),
  createdAt: z.string(),
});

export const boardCardSchema = z.object({
  id: z.string(),
  boardId: z.string(),
  listId: z.string(),
  title: z.string(),
  notes: z.string(),
  position: z.number(),
  dueDate: z.string().optional(),
  checklist: z.array(checklistItemSchema).optional(),
  linkedItemId: z.string().optional(),
  roadblocks: z.array(roadblockSchema).optional(),
  importanceScore: z.number().int().min(1).max(10).optional(),
  difficultyScore: z.number().int().min(1).max(10).optional(),
  createdAt: z.string(),
  lastTouchedAt: z.string(),
  completedAt: z.string().optional(),
});

export const boardCreateSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  showPositionNumbers: z.boolean().optional(),
});

export const boardPatchSchema = z.object({
  name: z.string().min(1).optional(),
  description: z.string().optional(),
  showPositionNumbers: z.boolean().optional(),
  archivedAt: z.string().nullable().optional(),
});

export const boardReorderSchema = z.object({
  direction: z.union([z.literal(-1), z.literal(1)]),
});

export const boardListCreateSchema = z.object({
  name: z.string().min(1),
});

export const boardListPatchSchema = z.object({
  name: z.string().min(1).optional(),
  // Width in pixels. Pass null to clear back to the default.
  width: z.number().int().positive().nullable().optional(),
});

export const boardListMoveSchema = z.object({
  position: z.number(),
});

export const boardCardCreateSchema = z.object({
  title: z.string().min(1),
  notes: z.string().optional(),
  dueDate: z.string().optional(),
  checklist: z.array(checklistItemSchema).optional(),
  linkedItemId: z.string().optional(),
});

export const boardCardPatchSchema = z.object({
  title: z.string().min(1).optional(),
  notes: z.string().optional(),
  dueDate: z.string().nullable().optional(),
  checklist: z.array(checklistItemSchema).nullable().optional(),
  linkedItemId: z.string().nullable().optional(),
  completedAt: z.string().nullable().optional(),
  roadblocks: z.array(roadblockSchema).nullable().optional(),
  importanceScore: z.number().int().min(1).max(10).nullable().optional(),
  difficultyScore: z.number().int().min(1).max(10).nullable().optional(),
});

export const boardCardMoveSchema = z.object({
  listId: z.string(),
  position: z.number(),
});

export const boardCardLinkItemSchema = z.object({
  itemId: z.string().nullable(),
});

export const boardCardFromItemSchema = z.object({
  itemId: z.string(),
});
