import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import type {
  ChecklistItem,
  Item,
  ItemKind,
  ItemStatus,
  Quadrant,
  Roadblock,
  Step,
} from '../types.js';
import { itemKindSchema, itemStatusSchema, quadrantSchema } from '../schema.js';
import { mcpActivity } from './activity.js';
import type { AsyncPlannerStore } from './storeAdapter.js';
import { mcpErrorResult, MCP_ERR } from './errors.js';

// Compact output shape so the agent sees useful context, not a wall of JSON.
function summarize(item: Item) {
  return {
    id: item.id,
    title: item.title,
    kind: item.kind,
    status: item.status,
    pinned: item.pinned === true,
    dueDate: item.dueDate,
    tags: item.tags,
    people: item.people,
    nextAction: item.nextAction,
    lastTouchedAt: item.lastTouchedAt,
    workspaceId: item.workspaceId,
    importanceScore: item.importanceScore,
    difficultyScore: item.difficultyScore,
  };
}

function jsonResult(value: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }],
  };
}

function textResult(text: string) {
  return { content: [{ type: 'text' as const, text }] };
}

type ListItemsFilters = {
  status?: ItemStatus;
  kind?: ItemKind;
  tag?: string;
  person?: string;
  search?: string;
  limit?: number;
  workspaceId?: string;
};

function applyFilters(items: Item[], filters: ListItemsFilters): Item[] {
  let out = items;
  if (filters.status) out = out.filter((it) => it.status === filters.status);
  if (filters.kind) out = out.filter((it) => it.kind === filters.kind);
  if (filters.tag) {
    const needle = filters.tag.toLowerCase();
    out = out.filter((it) => it.tags.some((t) => t.toLowerCase() === needle));
  }
  if (filters.person) {
    const needle = filters.person.toLowerCase();
    out = out.filter((it) => it.people.some((p) => p.toLowerCase() === needle));
  }
  if (filters.search) {
    const q = filters.search.toLowerCase();
    out = out.filter(
      (it) =>
        it.title.toLowerCase().includes(q) ||
        it.notes.toLowerCase().includes(q) ||
        (it.nextAction ?? '').toLowerCase().includes(q),
    );
  }
  out = [...out].sort(
    (a, b) => new Date(b.lastTouchedAt).getTime() - new Date(a.lastTouchedAt).getTime(),
  );
  if (filters.limit && filters.limit > 0) out = out.slice(0, filters.limit);
  return out;
}

function startOfMondayIso(): string {
  const d = new Date();
  const day = d.getDay(); // 0 Sun .. 6 Sat
  const diff = (day + 6) % 7; // days since Monday
  d.setDate(d.getDate() - diff);
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
}

export function registerPlannerTools(server: McpServer, store: AsyncPlannerStore) {
  // Wrap the server's registerTool so every handler automatically feeds the
  // activity ring buffer. We keep the original signature so the existing call
  // sites below don't have to change at all — they just transparently get
  // timing + success/failure recording.
  const baseRegister = server.registerTool.bind(server);
  const registerTool: typeof server.registerTool = ((
    name: string,
    config: Parameters<typeof baseRegister>[1],
    handler: Parameters<typeof baseRegister>[2],
  ) => {
    const wrapped = (async (...args: unknown[]) => {
      const startedAt = Date.now();
      try {
        // The SDK's handler type is loose (rest args); we forward everything.
        const result = await (handler as (...a: unknown[]) => unknown)(...args);
        mcpActivity.record({
          at: startedAt,
          tool: name,
          durationMs: Date.now() - startedAt,
          ok: true,
        });
        return result;
      } catch (err) {
        mcpActivity.record({
          at: startedAt,
          tool: name,
          durationMs: Date.now() - startedAt,
          ok: false,
          error: (err as Error)?.message?.slice(0, 200),
        });
        throw err;
      }
    }) as typeof handler;
    return baseRegister(name, config, wrapped);
  }) as typeof server.registerTool;

  // ---- Workspaces --------------------------------------------------------

  registerTool(
    'list_workspaces',
    {
      title: 'List planners (workspaces)',
      description:
        'Returns every planner/workspace plus which one is currently active. Most other tools default to the active workspace unless you pass workspaceId.',
      inputSchema: {},
    },
    async () => {
      const [workspaces, activeId] = await Promise.all([
        store.workspaceApi.list(),
        store.workspaceApi.getActiveId(),
      ]);
      return jsonResult({ workspaces, activeId });
    },
  );

  registerTool(
    'set_active_workspace',
    {
      title: 'Set active planner',
      description: 'Switch which planner subsequent tools operate on by default.',
      inputSchema: {
        id: z.string().describe('The workspace id to activate.'),
      },
    },
    async ({ id }) => {
      await store.workspaceApi.setActive(id);
      return textResult(`Active workspace set to ${id}.`);
    },
  );

  registerTool(
    'create_workspace',
    {
      title: 'Create planner',
      description:
        'Create a new planner (workspace). Returns the new workspace. Does not switch the active planner — pass `setActive: true` if you also want subsequent tools to operate on it.',
      inputSchema: {
        name: z.string().min(1).describe('Display name for the new planner.'),
        setActive: z
          .boolean()
          .optional()
          .describe('If true, also switch the active workspace to the new one.'),
      },
    },
    async ({ name, setActive }) => {
      const workspace = await store.workspaceApi.create(name);
      if (setActive) await store.workspaceApi.setActive(workspace.id);
      return jsonResult({ ok: true, workspace, activeId: setActive ? workspace.id : undefined });
    },
  );

  registerTool(
    'update_workspace',
    {
      title: 'Update planner',
      description: 'Rename a planner or update its Gmail tracking settings.',
      inputSchema: {
        id: z.string(),
        name: z.string().optional(),
        gmailClientId: z.string().optional(),
        gmailTrackingLabel: z.string().optional(),
      },
    },
    async ({ id, ...patch }) => {
      const updated = await store.workspaceApi.update(id, patch);
      if (!updated)
        return mcpErrorResult(MCP_ERR.NOT_FOUND, `No workspace with id ${id}.`, {
          resource: 'workspace',
          id,
        });
      return jsonResult({ ok: true, workspace: updated });
    },
  );

  registerTool(
    'delete_workspace',
    {
      title: 'Delete planner',
      description:
        'Permanently delete a planner and ALL its items, emails, boards, and cards. The last remaining workspace cannot be deleted.',
      inputSchema: {
        id: z.string(),
        confirm: z
          .literal(true)
          .describe('Must be true. Forces the agent to acknowledge the destructive action.'),
      },
    },
    async ({ id, confirm }) => {
      if (confirm !== true)
        return mcpErrorResult(
          MCP_ERR.PRECONDITION_FAILED,
          'Refusing to delete: confirm must be true.',
          { field: 'confirm', expected: true },
        );
      await store.workspaceApi.remove(id);
      return jsonResult({ ok: true, deleted: id });
    },
  );

  // ---- Items: create / read / update / delete ---------------------------

  registerTool(
    'add_task',
    {
      title: 'Add task',
      description:
        'Add a new item to a planner. If kind is omitted it goes into the inbox so you can triage it later. Due date must be an ISO-8601 string.',
      inputSchema: {
        title: z.string().min(1).describe('Short title for the item.'),
        kind: itemKindSchema
          .optional()
          .describe('project | followup | task | inbox. Defaults to inbox.'),
        notes: z.string().optional().describe('Free-form notes.'),
        nextAction: z
          .string()
          .optional()
          .describe('The single next physical action for this item.'),
        dueDate: z
          .string()
          .optional()
          .describe('ISO date/datetime when this is due.'),
        tags: z.array(z.string()).optional().describe('Tags without the #.'),
        people: z
          .array(z.string())
          .optional()
          .describe('People this involves; used for Waiting/Follow-up tracking.'),
        status: itemStatusSchema
          .optional()
          .describe('active | waiting | snoozed | parked | done. Defaults to active.'),
        pinToToday: z
          .boolean()
          .optional()
          .describe('If true, pins this item to Today (max 3 at once).'),
        workspaceId: z
          .string()
          .optional()
          .describe('Override the active workspace.'),
        importanceScore: z
          .number()
          .int()
          .min(1)
          .max(10)
          .optional()
          .describe('Self-rated importance 1-10. Adds to finish points in the week/month/year rollups.'),
        difficultyScore: z
          .number()
          .int()
          .min(1)
          .max(10)
          .optional()
          .describe('Self-rated difficulty 1-10. Adds to finish points on top of importance.'),
      },
    },
    async (input) => {
      const item = await store.itemApi.create({
        title: input.title,
        kind: input.kind ?? 'inbox',
        notes: input.notes ?? '',
        nextAction: input.nextAction,
        dueDate: input.dueDate,
        tags: input.tags ?? [],
        people: input.people ?? [],
        status: input.status ?? 'active',
        workspaceId: input.workspaceId,
        importanceScore: input.importanceScore,
        difficultyScore: input.difficultyScore,
      });
      let pinResult: { pinned: boolean; focusFull: boolean } | undefined;
      if (input.pinToToday) {
        pinResult = await store.itemApi.setPinned(item.id, true);
      }
      const fresh = (await store.itemApi.get(item.id)) ?? item;
      return jsonResult({ ok: true, item: summarize(fresh), pin: pinResult });
    },
  );

  registerTool(
    'list_items',
    {
      title: 'List items',
      description:
        'Returns items in the active (or specified) workspace, with optional filters. Results sorted by most recently touched. Default limit is 50; pass `limit` (1-200) to change.',
      inputSchema: {
        status: itemStatusSchema.optional(),
        kind: itemKindSchema.optional(),
        tag: z.string().optional(),
        person: z.string().optional(),
        search: z.string().optional().describe('Case-insensitive substring across title, notes, next action.'),
        limit: z.number().int().positive().max(200).optional().describe('Default 50.'),
        workspaceId: z.string().optional(),
      },
    },
    async (input) => {
      const all = await store.itemApi.list(input.workspaceId);
      const filtered = applyFilters(all, { ...input, limit: input.limit ?? 50 });
      return jsonResult({ count: filtered.length, items: filtered.map(summarize) });
    },
  );

  registerTool(
    'get_item',
    {
      title: 'Get item',
      description:
        'Returns the full record for a single item by id (including notes, roadblocks, and steps).',
      inputSchema: { id: z.string() },
    },
    async ({ id }) => {
      const item = await store.itemApi.get(id);
      if (!item) return mcpErrorResult(MCP_ERR.NOT_FOUND, `No item with id ${id}.`, { resource: 'item', id });
      return jsonResult(item);
    },
  );

  registerTool(
    'update_item',
    {
      title: 'Update item',
      description:
        'Patch fields on an existing item. Pass `null` for nullable fields (dueDate, snoozeUntil, projectId, importanceScore, difficultyScore) to clear them. Returns the merged item.',
      inputSchema: {
        id: z.string(),
        title: z.string().optional(),
        notes: z.string().optional(),
        nextAction: z.string().optional(),
        dueDate: z.string().nullable().optional(),
        snoozeUntil: z.string().nullable().optional(),
        tags: z.array(z.string()).optional(),
        people: z.array(z.string()).optional(),
        projectId: z.string().nullable().optional(),
        kind: itemKindSchema.optional(),
        status: itemStatusSchema.optional(),
        quadrant: quadrantSchema.nullable().optional(),
        color: z.string().nullable().optional().describe('Hex color string for matrix view, or null to clear.'),
        importanceScore: z
          .number()
          .int()
          .min(1)
          .max(10)
          .nullable()
          .optional()
          .describe('Self-rated importance 1-10. Pass null to clear.'),
        difficultyScore: z
          .number()
          .int()
          .min(1)
          .max(10)
          .nullable()
          .optional()
          .describe('Self-rated difficulty 1-10. Pass null to clear.'),
      },
    },
    async (input) => {
      const existing = await store.itemApi.get(input.id);
      if (!existing) return mcpErrorResult(MCP_ERR.NOT_FOUND, `No item with id ${input.id}.`, {
        resource: 'item',
        id: input.id,
      });
      const patched: Item = {
        ...existing,
        ...(input.title !== undefined && { title: input.title }),
        ...(input.notes !== undefined && { notes: input.notes }),
        ...(input.nextAction !== undefined && { nextAction: input.nextAction }),
        ...(input.dueDate !== undefined && { dueDate: input.dueDate ?? undefined }),
        ...(input.snoozeUntil !== undefined && { snoozeUntil: input.snoozeUntil ?? undefined }),
        ...(input.tags !== undefined && { tags: input.tags }),
        ...(input.people !== undefined && { people: input.people }),
        ...(input.projectId !== undefined && { projectId: input.projectId ?? undefined }),
        ...(input.kind !== undefined && { kind: input.kind }),
        ...(input.quadrant !== undefined && { quadrant: input.quadrant ?? undefined }),
        ...(input.color !== undefined && { color: input.color ?? undefined }),
        ...(input.importanceScore !== undefined && {
          importanceScore: input.importanceScore ?? undefined,
        }),
        ...(input.difficultyScore !== undefined && {
          difficultyScore: input.difficultyScore ?? undefined,
        }),
      };
      const saved = await store.itemApi.upsert(patched, true);
      if (input.status !== undefined && input.status !== existing.status) {
        await store.itemApi.setStatus(saved.id, input.status);
      }
      const fresh = (await store.itemApi.get(saved.id)) ?? saved;
      return jsonResult({ ok: true, item: summarize(fresh) });
    },
  );

  registerTool(
    'delete_item',
    {
      title: 'Delete item',
      description: 'Permanently delete an item.',
      inputSchema: { id: z.string() },
    },
    async ({ id }) => {
      await store.itemApi.remove(id);
      return jsonResult({ ok: true, deleted: id });
    },
  );

  registerTool(
    'set_status',
    {
      title: 'Set item status',
      description:
        'Change status to active/waiting/snoozed/parked/done. Marking done also unpins the item from Today.',
      inputSchema: { id: z.string(), status: itemStatusSchema },
    },
    async ({ id, status }) => {
      await store.itemApi.setStatus(id, status);
      const item = await store.itemApi.get(id);
      return item
        ? jsonResult({ ok: true, item: summarize(item) })
        : mcpErrorResult(MCP_ERR.NOT_FOUND, `No item with id ${id}.`, { resource: 'item', id });
    },
  );

  registerTool(
    'append_note',
    {
      title: 'Append timestamped note',
      description: 'Adds a dated bullet to the item notes field. Useful for logging updates.',
      inputSchema: { id: z.string(), note: z.string().min(1) },
    },
    async ({ id, note }) => {
      await store.itemApi.appendNote(id, note);
      const item = await store.itemApi.get(id);
      return item ? jsonResult({ ok: true, notes: item.notes }) : mcpErrorResult(MCP_ERR.NOT_FOUND, `No item with id ${id}.`, { resource: 'item', id });
    },
  );

  registerTool(
    'pin_to_today',
    {
      title: 'Pin item to Today',
      description:
        'Add the item to the pinned Today list (max 3). If 3 are already pinned, returns `{ ok: false, reason: "focus_full" }` so the agent can unpin something first.',
      inputSchema: { id: z.string() },
    },
    async ({ id }) => {
      const result = await store.itemApi.setPinned(id, true);
      if (result.focusFull) {
        const focus = await store.itemApi.focusList();
        return jsonResult({
          ok: false,
          reason: 'focus_full',
          message: 'Today already has 3 pinned items. Unpin one first.',
          focus: focus.map(summarize),
        });
      }
      const focus = await store.itemApi.focusList();
      return jsonResult({ ok: true, focus: focus.map(summarize) });
    },
  );

  registerTool(
    'unpin_from_today',
    {
      title: 'Unpin item from Today',
      description: 'Remove an item from the Today pinned list.',
      inputSchema: { id: z.string() },
    },
    async ({ id }) => {
      await store.itemApi.setPinned(id, false);
      const focus = await store.itemApi.focusList();
      return jsonResult({ ok: true, focus: focus.map(summarize) });
    },
  );

  registerTool(
    'reorder_focus',
    {
      title: 'Reorder Today list',
      description:
        'Move a pinned item up or down within the Today list. `direction: -1` moves earlier, `1` moves later. No-op if already at the edge.',
      inputSchema: {
        id: z.string(),
        direction: z.union([z.literal(-1), z.literal(1)]),
      },
    },
    async ({ id, direction }) => {
      await store.itemApi.reorderFocus(id, direction);
      const focus = await store.itemApi.focusList();
      return jsonResult({ ok: true, focus: focus.map(summarize) });
    },
  );

  registerTool(
    'set_quadrant',
    {
      title: 'Set Eisenhower quadrant',
      description:
        'Assign item to q1 (urgent+important), q2 (important), q3 (urgent), q4 (neither). Pass null to clear.',
      inputSchema: { id: z.string(), quadrant: quadrantSchema.nullable() },
    },
    async ({ id, quadrant }) => {
      await store.itemApi.setQuadrant(id, (quadrant as Quadrant | null) ?? null);
      const item = await store.itemApi.get(id);
      return item ? jsonResult({ ok: true, item: summarize(item) }) : mcpErrorResult(MCP_ERR.NOT_FOUND, `No item with id ${id}.`, { resource: 'item', id });
    },
  );

  registerTool(
    'set_color',
    {
      title: 'Set item color',
      description:
        'Set or clear the matrix-view color for an item. Pass a hex string like "#3b82f6" or null to clear.',
      inputSchema: {
        id: z.string(),
        color: z.string().nullable(),
      },
    },
    async ({ id, color }) => {
      await store.itemApi.setColor(id, color);
      const item = await store.itemApi.get(id);
      return item ? jsonResult({ ok: true, item: summarize(item) }) : mcpErrorResult(MCP_ERR.NOT_FOUND, `No item with id ${id}.`, { resource: 'item', id });
    },
  );

  // ---- Roadblocks (item-scoped) -----------------------------------------

  registerTool(
    'add_roadblock',
    {
      title: 'Add roadblock to item',
      description:
        'Append a roadblock (problem + solution plan) to an item. Useful for capturing what is blocking progress.',
      inputSchema: {
        id: z.string(),
        problem: z.string().min(1),
        solution: z.string().optional().describe('Initial plan; can be filled in later.'),
      },
    },
    async ({ id, problem, solution }) => {
      const item = await store.itemApi.get(id);
      if (!item) return mcpErrorResult(MCP_ERR.NOT_FOUND, `No item with id ${id}.`, { resource: 'item', id });
      const roadblock: Roadblock = {
        id: randomUUID(),
        problem,
        solution: solution ?? '',
        createdAt: new Date().toISOString(),
      };
      const next: Item = {
        ...item,
        roadblocks: [...(item.roadblocks ?? []), roadblock],
      };
      await store.itemApi.upsert(next, true);
      return jsonResult({ ok: true, roadblock, total: next.roadblocks?.length ?? 0 });
    },
  );

  registerTool(
    'resolve_roadblock',
    {
      title: 'Resolve roadblock',
      description: 'Mark a roadblock as resolved (fills in resolvedAt). Optionally update the solution text.',
      inputSchema: {
        id: z.string().describe('Item id.'),
        roadblockId: z.string(),
        solution: z.string().optional(),
      },
    },
    async ({ id, roadblockId, solution }) => {
      const item = await store.itemApi.get(id);
      if (!item) return mcpErrorResult(MCP_ERR.NOT_FOUND, `No item with id ${id}.`, { resource: 'item', id });
      const list = item.roadblocks ?? [];
      const idx = list.findIndex((r) => r.id === roadblockId);
      if (idx < 0)
        return mcpErrorResult(MCP_ERR.NOT_FOUND, `No roadblock with id ${roadblockId} on item ${id}.`, {
          resource: 'roadblock',
          itemId: id,
          roadblockId,
        });
      const updated: Roadblock = {
        ...list[idx],
        solution: solution ?? list[idx].solution,
        resolvedAt: new Date().toISOString(),
      };
      const next: Item = {
        ...item,
        roadblocks: list.map((r, i) => (i === idx ? updated : r)),
      };
      await store.itemApi.upsert(next, true);
      return jsonResult({ ok: true, roadblock: updated });
    },
  );

  // ---- Steps (subtasks on items) ----------------------------------------

  registerTool(
    'add_step',
    {
      title: 'Add step to item',
      description: 'Append a subtask/step to an item. Steps are tracked separately from notes.',
      inputSchema: { id: z.string(), text: z.string().min(1) },
    },
    async ({ id, text }) => {
      const item = await store.itemApi.get(id);
      if (!item) return mcpErrorResult(MCP_ERR.NOT_FOUND, `No item with id ${id}.`, { resource: 'item', id });
      const step: Step = {
        id: randomUUID(),
        text,
        done: false,
        createdAt: new Date().toISOString(),
      };
      const next: Item = { ...item, steps: [...(item.steps ?? []), step] };
      await store.itemApi.upsert(next, true);
      return jsonResult({ ok: true, step, total: next.steps?.length ?? 0 });
    },
  );

  registerTool(
    'toggle_step',
    {
      title: 'Toggle step done',
      description: 'Flip a step between done and not-done, or set explicitly via `done`.',
      inputSchema: {
        id: z.string().describe('Item id.'),
        stepId: z.string(),
        done: z.boolean().optional().describe('If omitted, the step is toggled.'),
      },
    },
    async ({ id, stepId, done }) => {
      const item = await store.itemApi.get(id);
      if (!item) return mcpErrorResult(MCP_ERR.NOT_FOUND, `No item with id ${id}.`, { resource: 'item', id });
      const list = item.steps ?? [];
      const idx = list.findIndex((s) => s.id === stepId);
      if (idx < 0)
        return mcpErrorResult(MCP_ERR.NOT_FOUND, `No step with id ${stepId} on item ${id}.`, {
          resource: 'step',
          itemId: id,
          stepId,
        });
      const target = list[idx];
      const nextDone = done ?? !target.done;
      const updated: Step = {
        ...target,
        done: nextDone,
        completedAt: nextDone ? new Date().toISOString() : undefined,
      };
      const next: Item = { ...item, steps: list.map((s, i) => (i === idx ? updated : s)) };
      await store.itemApi.upsert(next, true);
      return jsonResult({ ok: true, step: updated });
    },
  );

  registerTool(
    'remove_step',
    {
      title: 'Remove step',
      description: 'Delete a step from an item.',
      inputSchema: { id: z.string(), stepId: z.string() },
    },
    async ({ id, stepId }) => {
      const item = await store.itemApi.get(id);
      if (!item) return mcpErrorResult(MCP_ERR.NOT_FOUND, `No item with id ${id}.`, { resource: 'item', id });
      const next: Item = {
        ...item,
        steps: (item.steps ?? []).filter((s) => s.id !== stepId),
      };
      await store.itemApi.upsert(next, true);
      return jsonResult({ ok: true, total: next.steps?.length ?? 0 });
    },
  );

  // ---- Bulk operations --------------------------------------------------

  registerTool(
    'bulk_set_status',
    {
      title: 'Bulk set status',
      description:
        'Set the same status on a list of items in one tool call. Returns a per-id result so partial failures are visible.',
      inputSchema: {
        ids: z.array(z.string().min(1)).min(1).max(200),
        status: itemStatusSchema,
      },
    },
    async ({ ids, status }) => {
      const results: { id: string; ok: boolean; reason?: string }[] = [];
      for (const id of ids) {
        const existing = await store.itemApi.get(id);
        if (!existing) {
          results.push({ id, ok: false, reason: 'not_found' });
          continue;
        }
        await store.itemApi.setStatus(id, status);
        results.push({ id, ok: true });
      }
      return jsonResult({
        attempted: ids.length,
        succeeded: results.filter((r) => r.ok).length,
        results,
      });
    },
  );

  registerTool(
    'bulk_delete',
    {
      title: 'Bulk delete',
      description:
        'Permanently delete a list of items in one tool call. Requires `confirm: true` to acknowledge the destructive action.',
      inputSchema: {
        ids: z.array(z.string().min(1)).min(1).max(200),
        confirm: z.literal(true),
      },
    },
    async ({ ids, confirm }) => {
      if (confirm !== true)
        return mcpErrorResult(
          MCP_ERR.PRECONDITION_FAILED,
          'Refusing to delete: confirm must be true.',
          { field: 'confirm', expected: true },
        );
      const results: { id: string; ok: boolean }[] = [];
      for (const id of ids) {
        await store.itemApi.remove(id);
        results.push({ id, ok: true });
      }
      return jsonResult({ deleted: results.length, results });
    },
  );

  registerTool(
    'bulk_tag',
    {
      title: 'Bulk tag',
      description:
        'Add, remove, or replace tags across many items in one call. `mode` controls the operation (default: add). Tags are case-insensitive deduplicated.',
      inputSchema: {
        ids: z.array(z.string().min(1)).min(1).max(200),
        tags: z.array(z.string().min(1)).min(1),
        mode: z.enum(['add', 'remove', 'replace']).optional(),
      },
    },
    async ({ ids, tags, mode }) => {
      const op = mode ?? 'add';
      const incoming = tags.map((t) => t.trim()).filter(Boolean);
      const results: { id: string; ok: boolean; reason?: string; tags?: string[] }[] = [];
      for (const id of ids) {
        const existing = await store.itemApi.get(id);
        if (!existing) {
          results.push({ id, ok: false, reason: 'not_found' });
          continue;
        }
        const current = existing.tags ?? [];
        let nextTags: string[];
        if (op === 'replace') {
          nextTags = incoming;
        } else if (op === 'remove') {
          const drop = new Set(incoming.map((t) => t.toLowerCase()));
          nextTags = current.filter((t) => !drop.has(t.toLowerCase()));
        } else {
          const seen = new Set(current.map((t) => t.toLowerCase()));
          nextTags = [...current];
          for (const t of incoming) {
            if (!seen.has(t.toLowerCase())) {
              seen.add(t.toLowerCase());
              nextTags.push(t);
            }
          }
        }
        await store.itemApi.upsert({ ...existing, tags: nextTags }, true);
        results.push({ id, ok: true, tags: nextTags });
      }
      return jsonResult({
        attempted: ids.length,
        succeeded: results.filter((r) => r.ok).length,
        results,
      });
    },
  );

  // ---- Derived views -----------------------------------------------------

  registerTool(
    'list_today',
    {
      title: "What's on today",
      description:
        'Returns pinned focus items plus overdue, stale, and long-waiting items for the active or specified workspace. This is the "Today" dashboard view.',
      inputSchema: {
        workspaceId: z.string().optional(),
      },
    },
    async ({ workspaceId }) => {
      const [buckets, focus] = await Promise.all([
        store.itemApi.todayBuckets(workspaceId),
        store.itemApi.focusList(workspaceId),
      ]);
      return jsonResult({
        focus: focus.map(summarize),
        overdue: buckets.overdue.map(summarize),
        stale: buckets.stale.map(summarize),
        waitingQuiet: buckets.waitingQuiet.map(summarize),
      });
    },
  );

  registerTool(
    'list_this_week',
    {
      title: 'This week recap',
      description:
        'Everything completed since Monday plus still-open pinned items. Useful for weekly reviews.',
      inputSchema: {
        workspaceId: z.string().optional(),
      },
    },
    async ({ workspaceId }) => {
      const since = startOfMondayIso();
      const [completed, focus] = await Promise.all([
        store.itemApi.completedSince(since, workspaceId),
        store.itemApi.focusList(workspaceId),
      ]);
      return jsonResult({
        since,
        completed: completed.map(summarize),
        stillOpenPinned: focus.map(summarize),
      });
    },
  );

  registerTool(
    'search',
    {
      title: 'Search items',
      description:
        'Case-insensitive substring search over title, notes, and next action in the active or specified workspace.',
      inputSchema: {
        query: z.string().min(1),
        limit: z.number().int().positive().max(200).optional(),
        workspaceId: z.string().optional(),
      },
    },
    async ({ query, limit, workspaceId }) => {
      const all = await store.itemApi.list(workspaceId);
      const filtered = applyFilters(all, { search: query, limit: limit ?? 25 });
      return jsonResult({ count: filtered.length, items: filtered.map(summarize) });
    },
  );

  registerTool(
    'list_stale',
    {
      title: 'List stale items',
      description:
        'Active items that have not been touched in longer than the staleDays setting. Candidates for cleanup.',
      inputSchema: {
        workspaceId: z.string().optional(),
      },
    },
    async ({ workspaceId }) => {
      const items = await store.itemApi.staleForReview(workspaceId);
      return jsonResult({ count: items.length, items: items.map(summarize) });
    },
  );

  // ---- Boards -----------------------------------------------------------

  registerTool(
    'list_boards',
    {
      title: 'List boards',
      description: 'List Trello-style boards in the active or specified workspace.',
      inputSchema: {
        workspaceId: z.string().optional(),
      },
    },
    async ({ workspaceId }) => {
      const boards = await store.boardApi.list(workspaceId);
      return jsonResult({ count: boards.length, boards });
    },
  );

  registerTool(
    'create_board',
    {
      title: 'Create board',
      description: 'Create a new kanban board in the active workspace.',
      inputSchema: {
        name: z.string().min(1),
        description: z.string().optional(),
        showPositionNumbers: z.boolean().optional(),
      },
    },
    async (input) => {
      const board = await store.boardApi.create(input);
      return jsonResult({ ok: true, board });
    },
  );

  registerTool(
    'update_board',
    {
      title: 'Update board',
      description:
        'Patch a board: name, description, position-number toggle, or archive (set archivedAt to ISO string; null to unarchive).',
      inputSchema: {
        id: z.string(),
        name: z.string().optional(),
        description: z.string().optional(),
        showPositionNumbers: z.boolean().optional(),
        archivedAt: z.string().nullable().optional(),
      },
    },
    async ({ id, archivedAt, ...rest }) => {
      const patch: Parameters<typeof store.boardApi.patch>[1] = { ...rest };
      if (archivedAt !== undefined) patch.archivedAt = archivedAt ?? undefined;
      const board = await store.boardApi.patch(id, patch);
      if (!board) return mcpErrorResult(MCP_ERR.NOT_FOUND, `No board with id ${id}.`, { resource: 'board', id });
      return jsonResult({ ok: true, board });
    },
  );

  registerTool(
    'delete_board',
    {
      title: 'Delete board',
      description: 'Permanently delete a board and all its lists and cards.',
      inputSchema: {
        id: z.string(),
        confirm: z.literal(true),
      },
    },
    async ({ id, confirm }) => {
      if (confirm !== true)
        return mcpErrorResult(
          MCP_ERR.PRECONDITION_FAILED,
          'Refusing to delete: confirm must be true.',
          { field: 'confirm', expected: true },
        );
      await store.boardApi.remove(id);
      return jsonResult({ ok: true, deleted: id });
    },
  );

  registerTool(
    'reorder_board',
    {
      title: 'Reorder board',
      description: 'Move a board up or down in the workspace board list. direction: -1 earlier, 1 later.',
      inputSchema: {
        id: z.string(),
        direction: z.union([z.literal(-1), z.literal(1)]),
      },
    },
    async ({ id, direction }) => {
      await store.boardApi.reorder(id, direction);
      return jsonResult({ ok: true });
    },
  );

  registerTool(
    'list_board_cards',
    {
      title: 'List board cards',
      description: 'List all lists and cards on a board.',
      inputSchema: { boardId: z.string() },
    },
    async ({ boardId }) => {
      const board = await store.boardApi.get(boardId);
      if (!board) return mcpErrorResult(MCP_ERR.NOT_FOUND, `No board with id ${boardId}.`, {
        resource: 'board',
        id: boardId,
      });
      const [lists, cards] = await Promise.all([
        store.boardApi.listLists(boardId),
        store.boardApi.listCards(boardId),
      ]);
      return jsonResult({ board, lists, cards });
    },
  );

  registerTool(
    'list_workspace_cards',
    {
      title: 'List all cards in a workspace',
      description: 'Every board card in the active or specified workspace. Useful for analytics.',
      inputSchema: {
        workspaceId: z.string().optional(),
      },
    },
    async ({ workspaceId }) => {
      const cards = await store.boardApi.listCardsForWorkspace(workspaceId);
      return jsonResult({ count: cards.length, cards });
    },
  );

  registerTool(
    'create_board_list',
    {
      title: 'Create board list',
      description: 'Add a new list (column) to a board.',
      inputSchema: {
        boardId: z.string(),
        name: z.string().min(1),
      },
    },
    async ({ boardId, name }) => {
      const list = await store.boardApi.createList(boardId, name);
      return jsonResult({ ok: true, list });
    },
  );

  registerTool(
    'update_board_list',
    {
      title: 'Update board list',
      description: 'Rename a list or set its width. Pass `width: null` to clear a custom width.',
      inputSchema: {
        id: z.string(),
        name: z.string().optional(),
        width: z.number().nullable().optional(),
      },
    },
    async ({ id, name, width }) => {
      const list = await store.boardApi.patchList(id, {
        ...(name !== undefined && { name }),
        ...(width !== undefined && { width }),
      });
      if (!list) return mcpErrorResult(MCP_ERR.NOT_FOUND, `No list with id ${id}.`, { resource: 'board_list', id });
      return jsonResult({ ok: true, list });
    },
  );

  registerTool(
    'delete_board_list',
    {
      title: 'Delete board list',
      description: 'Permanently delete a list and all its cards.',
      inputSchema: { id: z.string(), confirm: z.literal(true) },
    },
    async ({ id, confirm }) => {
      if (confirm !== true)
        return mcpErrorResult(
          MCP_ERR.PRECONDITION_FAILED,
          'Refusing to delete: confirm must be true.',
          { field: 'confirm', expected: true },
        );
      await store.boardApi.removeList(id);
      return jsonResult({ ok: true, deleted: id });
    },
  );

  registerTool(
    'move_board_list',
    {
      title: 'Move board list',
      description: 'Set a numeric position for a list (lower = earlier in the board).',
      inputSchema: { id: z.string(), position: z.number() },
    },
    async ({ id, position }) => {
      const list = await store.boardApi.moveList(id, position);
      if (!list) return mcpErrorResult(MCP_ERR.NOT_FOUND, `No list with id ${id}.`, { resource: 'board_list', id });
      return jsonResult({ ok: true, list });
    },
  );

  registerTool(
    'create_board_card',
    {
      title: 'Create board card',
      description:
        'Add a card to a list on a board. Optionally link to a planner item via linkedItemId.',
      inputSchema: {
        listId: z.string(),
        title: z.string().min(1),
        notes: z.string().optional(),
        dueDate: z.string().optional(),
        linkedItemId: z.string().optional(),
      },
    },
    async ({ listId, ...rest }) => {
      const card = await store.boardApi.createCard(listId, rest);
      return jsonResult({ ok: true, card });
    },
  );

  registerTool(
    'update_board_card',
    {
      title: 'Update board card',
      description:
        'Patch a card. Pass `null` for completedAt / importanceScore / difficultyScore / roadblocks to clear them. Set `completedAt` to an ISO string to mark a card done; pass null to reopen it.',
      inputSchema: {
        id: z.string(),
        title: z.string().optional(),
        notes: z.string().optional(),
        dueDate: z.string().nullable().optional(),
        completedAt: z.string().nullable().optional(),
        linkedItemId: z.string().nullable().optional(),
        importanceScore: z.number().int().min(1).max(10).nullable().optional(),
        difficultyScore: z.number().int().min(1).max(10).nullable().optional(),
        checklist: z
          .array(
            z.object({
              id: z.string(),
              text: z.string(),
              done: z.boolean(),
              createdAt: z.string(),
              completedAt: z.string().optional(),
            }),
          )
          .nullable()
          .optional()
          .describe('Replace entire checklist. Use add_card_checklist_item for incremental edits.'),
      },
    },
    async (input) => {
      const patch: Parameters<typeof store.boardApi.patchCard>[1] = {};
      if (input.title !== undefined) patch.title = input.title;
      if (input.notes !== undefined) patch.notes = input.notes;
      if (input.dueDate !== undefined) patch.dueDate = input.dueDate ?? undefined;
      if (input.completedAt !== undefined) patch.completedAt = input.completedAt ?? undefined;
      if (input.linkedItemId !== undefined) patch.linkedItemId = input.linkedItemId ?? undefined;
      if (input.importanceScore !== undefined) patch.importanceScore = input.importanceScore;
      if (input.difficultyScore !== undefined) patch.difficultyScore = input.difficultyScore;
      if (input.checklist !== undefined)
        patch.checklist = (input.checklist ?? undefined) as ChecklistItem[] | undefined;
      const card = await store.boardApi.patchCard(input.id, patch);
      if (!card) return mcpErrorResult(MCP_ERR.NOT_FOUND, `No card with id ${input.id}.`, {
        resource: 'board_card',
        id: input.id,
      });
      return jsonResult({ ok: true, card });
    },
  );

  registerTool(
    'delete_board_card',
    {
      title: 'Delete board card',
      description: 'Permanently delete a card.',
      inputSchema: { id: z.string() },
    },
    async ({ id }) => {
      await store.boardApi.removeCard(id);
      return jsonResult({ ok: true, deleted: id });
    },
  );

  registerTool(
    'move_board_card',
    {
      title: 'Move board card',
      description: 'Move a card to a different list and/or numeric position.',
      inputSchema: {
        cardId: z.string(),
        listId: z.string(),
        position: z.number(),
      },
    },
    async ({ cardId, listId, position }) => {
      const card = await store.boardApi.moveCard(cardId, listId, position);
      return card ? jsonResult({ ok: true, card }) : mcpErrorResult(MCP_ERR.NOT_FOUND, `No card with id ${cardId}.`, {
        resource: 'board_card',
        id: cardId,
      });
    },
  );

  registerTool(
    'link_card_to_item',
    {
      title: 'Link card to item',
      description: 'Attach (or detach with null) a planner item to a board card via linkedItemId.',
      inputSchema: {
        cardId: z.string(),
        itemId: z.string().nullable(),
      },
    },
    async ({ cardId, itemId }) => {
      const card = await store.boardApi.linkCardToItem(cardId, itemId);
      return card ? jsonResult({ ok: true, card }) : mcpErrorResult(MCP_ERR.NOT_FOUND, `No card with id ${cardId}.`, {
        resource: 'board_card',
        id: cardId,
      });
    },
  );

  registerTool(
    'create_card_from_item',
    {
      title: 'Create card from planner item',
      description:
        "Create a board card seeded from an existing planner item's title/notes/dueDate, with linkedItemId pre-set.",
      inputSchema: {
        listId: z.string(),
        itemId: z.string(),
      },
    },
    async ({ listId, itemId }) => {
      const card = await store.boardApi.createCardFromItem(listId, itemId);
      return jsonResult({ ok: true, card });
    },
  );

  // ---- Settings ---------------------------------------------------------

  registerTool(
    'get_settings',
    {
      title: 'Get settings',
      description:
        'Return current planner settings (staleDays, waitingQuietDays, theme, reminders, active workspace).',
      inputSchema: {},
    },
    async () => {
      const settings = await store.settingsApi.get();
      return jsonResult({ settings });
    },
  );

  registerTool(
    'update_settings',
    {
      title: 'Update settings',
      description:
        'Patch planner settings. Affects how list_today / list_stale classify items (staleDays, waitingQuietDays) and what theme the UI uses.',
      inputSchema: {
        staleDays: z.number().int().positive().optional(),
        waitingQuietDays: z.number().int().positive().optional(),
        reviewDay: z.number().int().min(0).max(6).optional().describe('0=Sun .. 6=Sat'),
        theme: z.enum(['dark', 'light']).optional(),
        defaultReminderOffsets: z
          .array(z.number().int().min(0).max(60 * 24 * 14))
          .optional()
          .describe('Reminder offsets in minutes before due time.'),
      },
    },
    async (patch) => {
      const settings = await store.settingsApi.update(patch);
      return jsonResult({ ok: true, settings });
    },
  );

  // ---- Emails -----------------------------------------------------------

  registerTool(
    'list_emails',
    {
      title: 'List tracked emails',
      description:
        'List Gmail threads tracked in the active workspace (the Emails tab content). Read-only.',
      inputSchema: {
        limit: z.number().int().positive().max(200).optional().describe('Default 50.'),
      },
    },
    async ({ limit }) => {
      const all = await store.emailApi.list();
      const sorted = [...all].sort(
        (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
      );
      const out = sorted.slice(0, limit ?? 50);
      return jsonResult({ count: out.length, total: all.length, emails: out });
    },
  );

  // ---- Backup -----------------------------------------------------------

  registerTool(
    'export_snapshot',
    {
      title: 'Export full snapshot',
      description:
        'Return everything for the current account in the same JSON shape as Settings → Download backup. Useful for off-site backup or migration. Caution: large payload.',
      inputSchema: {},
    },
    async () => {
      const snapshot = await store.exportSnapshot();
      return jsonResult({
        exportedAt: snapshot.exportedAt,
        counts: {
          items: snapshot.items.length,
          emails: snapshot.emails.length,
          workspaces: snapshot.workspaces.length,
        },
        snapshot,
      });
    },
  );
}
