import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z, type ZodSchema } from 'zod';
import type { PlannerStore } from './store.js';
import type { ServerConfig } from './config.js';
import type { CloudPlannerStore } from './cloudStore.js';
import { getCachedCloudStore } from './mcp/cloudStoreCache.js';
import {
  buildAuthUrl,
  cloudTokenStore,
  consumeState,
  createState,
  exchangeCode,
  fetchUserEmail,
  getStatus,
  getValidAccessToken,
  localTokenStore,
  revokeWithGoogle,
  type TokenStore,
} from './google.js';
import { PLANNER_TOOL_INFO } from './mcp/tool-info.js';
import { mcpActivity } from './mcp/activity.js';
import {
  appendNoteSchema,
  boardCardCreateSchema,
  boardCardFromItemSchema,
  boardCardLinkItemSchema,
  boardCardMoveSchema,
  boardCardPatchSchema,
  boardCreateSchema,
  boardListCreateSchema,
  boardListMoveSchema,
  boardListPatchSchema,
  boardPatchSchema,
  boardReorderSchema,
  coachChatRequestSchema,
  emailsBulkSchema,
  feedbackSubmitSchema,
  supportChatRequestSchema,
  importSnapshotSchema,
  itemCreateSchema,
  itemPatchSchema,
  reorderFocusSchema,
  setActiveWorkspaceSchema,
  setColorSchema,
  setPinnedSchema,
  setQuadrantSchema,
  setStatusSchema,
  settingsSchema,
  workspaceCreateSchema,
  workspacePatchSchema,
} from './schema.js';
import { runCoachChat } from './coach.js';
import { runSupportChat, type EscalateInput, type EscalateResult } from './support.js';
import { randomBytes } from 'node:crypto';

function parse<T>(schema: ZodSchema<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    const err = new Error(result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }
  return result.data;
}

function httpError(status: number, code: string, message: string): Error {
  const err = new Error(message) as Error & { statusCode?: number; errorCode?: string };
  err.statusCode = status;
  err.errorCode = code;
  return err;
}

/**
 * Returns the per-user CloudPlannerStore when the request is cloud-authed, or
 * null for local-token / unauthenticated. Routes that need to dispatch
 * between SQLite and Supabase call this once at the top of the handler.
 */
function getCloudStoreForReq(
  req: FastifyRequest,
  config: ServerConfig,
): CloudPlannerStore | null {
  if (
    (req.plannerAuthKind === 'mcp-key' || req.plannerAuthKind === 'supabase-jwt') &&
    req.plannerUserId &&
    config.supabase
  ) {
    return getCachedCloudStore({
      url: config.supabase.url,
      serviceRoleKey: config.supabase.serviceRoleKey,
      userId: req.plannerUserId,
    });
  }
  return null;
}

/**
 * Pick the right Google token backend for this request. Cloud-authed callers
 * get a Supabase-backed store scoped to their user_id; local-token callers
 * keep using SQLite. This is the load-bearing primitive for the calendar /
 * gmail cross-tenant fix.
 */
function pickTokenStore(
  req: FastifyRequest,
  store: PlannerStore,
  config: ServerConfig,
): TokenStore {
  const cloud = getCloudStoreForReq(req, config);
  return cloud ? cloudTokenStore(cloud) : localTokenStore(store);
}

/**
 * Resolve the effective workspaceId for a Google request and confirm the
 * caller owns it. Local-token mode falls back to the SQLite singleton
 * (single-tenant by design); cloud-authed mode resolves against Supabase
 * `workspaces` so a user can't authorize / read tokens for someone else's
 * workspace by passing their UUID.
 */
async function resolveOwnedWorkspaceId(
  req: FastifyRequest,
  store: PlannerStore,
  config: ServerConfig,
  raw: string | undefined,
): Promise<string> {
  const wsId = (raw ?? '').trim();
  const cloud = getCloudStoreForReq(req, config);
  if (cloud) {
    const effective = wsId || (await cloud.getActiveWorkspaceId());
    const owns = await cloud.verifyWorkspaceOwnership(effective);
    if (!owns) {
      throw httpError(
        404,
        'workspace_not_found',
        'Workspace not found for this user.',
      );
    }
    return effective;
  }
  return wsId || store.getActiveWorkspaceId();
}

export async function registerRoutes(
  app: FastifyInstance,
  store: PlannerStore,
  config: ServerConfig,
) {
  app.get('/api/healthz', async () => ({ ok: true }));

  // ---- MCP metadata (for the web UI's "Agent access" panel) --------------
  // Returns the MCP URL path, tool list, and pre-built registration snippets
  // for Claude Code / Cursor / Claude Desktop. The client renders copy
  // buttons for these — we never return the token itself, the caller already
  // knows it (it's what authed this request).
  app.get('/api/mcp/info', async () => ({
    mcpPath: '/mcp',
    transport: 'streamable-http',
    serverName: 'planner-dashboard',
    tools: PLANNER_TOOL_INFO,
    toolCount: PLANNER_TOOL_INFO.length,
  }));

  // Recent MCP activity for the web UI. This answers the user's real
  // question after copy/paste setup: "Did my agent actually connect and do
  // anything?" Newest-first, ephemeral, in-memory only.
  app.get('/api/mcp/activity', async () => ({
    entries: mcpActivity.list(),
    recentCount: mcpActivity.recentCount(30_000),
  }));

  // ---- Workspaces --------------------------------------------------------

  app.get('/api/workspaces', async () => ({
    workspaces: store.workspaceApi.list(),
    activeId: store.workspaceApi.getActiveId(),
  }));

  app.post('/api/workspaces', async (req) => {
    const body = parse(workspaceCreateSchema, req.body);
    const ws = store.workspaceApi.create(body.name);
    return { workspace: ws };
  });

  app.patch('/api/workspaces/:id', async (req) => {
    const { id } = req.params as { id: string };
    const body = parse(workspacePatchSchema, req.body);
    const updated = store.workspaceApi.update(id, body);
    if (!updated) {
      const err = new Error('Workspace not found') as Error & { statusCode?: number };
      err.statusCode = 404;
      throw err;
    }
    return { workspace: updated };
  });

  app.delete('/api/workspaces/:id', async (req) => {
    const { id } = req.params as { id: string };
    store.workspaceApi.remove(id);
    return { ok: true };
  });

  app.put('/api/workspaces/active', async (req) => {
    const body = parse(setActiveWorkspaceSchema, req.body);
    store.workspaceApi.setActive(body.id);
    return { ok: true, activeId: store.workspaceApi.getActiveId() };
  });

  // ---- Items -------------------------------------------------------------

  app.get('/api/items', async (req) => {
    const query = req.query as { workspaceId?: string };
    return { items: store.itemApi.list(query.workspaceId) };
  });

  app.get('/api/items/:id', async (req) => {
    const { id } = req.params as { id: string };
    const item = store.itemApi.get(id);
    if (!item) {
      const err = new Error('Item not found') as Error & { statusCode?: number };
      err.statusCode = 404;
      throw err;
    }
    return { item };
  });

  app.post('/api/items', async (req) => {
    const body = parse(itemCreateSchema, req.body);
    const item = store.itemApi.create(body);
    return { item };
  });

  app.patch('/api/items/:id', async (req) => {
    const { id } = req.params as { id: string };
    const query = req.query as { touch?: string };
    const touch = query.touch !== 'false';
    const body = parse(itemPatchSchema, req.body);
    const existing = store.itemApi.get(id);
    if (!existing) {
      const err = new Error('Item not found') as Error & { statusCode?: number };
      err.statusCode = 404;
      throw err;
    }
    const merged = { ...existing, ...body, id: existing.id };
    const item = store.itemApi.upsert(merged, touch);
    return { item };
  });

  app.delete('/api/items/:id', async (req) => {
    const { id } = req.params as { id: string };
    store.itemApi.remove(id);
    return { ok: true };
  });

  app.post('/api/items/:id/append-note', async (req) => {
    const { id } = req.params as { id: string };
    const body = parse(appendNoteSchema, req.body);
    store.itemApi.appendNote(id, body.note);
    return { item: store.itemApi.get(id) ?? null };
  });

  app.post('/api/items/:id/status', async (req) => {
    const { id } = req.params as { id: string };
    const body = parse(setStatusSchema, req.body);
    store.itemApi.setStatus(id, body.status);
    return { item: store.itemApi.get(id) ?? null };
  });

  app.post('/api/items/:id/pin', async (req) => {
    const { id } = req.params as { id: string };
    const body = parse(setPinnedSchema, req.body);
    store.itemApi.setPinned(id, body.pinned);
    return { item: store.itemApi.get(id) ?? null };
  });

  app.post('/api/items/:id/quadrant', async (req) => {
    const { id } = req.params as { id: string };
    const body = parse(setQuadrantSchema, req.body);
    store.itemApi.setQuadrant(id, body.quadrant);
    return { item: store.itemApi.get(id) ?? null };
  });

  app.post('/api/items/:id/color', async (req) => {
    const { id } = req.params as { id: string };
    const body = parse(setColorSchema, req.body);
    store.itemApi.setColor(id, body.color);
    return { item: store.itemApi.get(id) ?? null };
  });

  app.post('/api/items/:id/reorder-focus', async (req) => {
    const { id } = req.params as { id: string };
    const body = parse(reorderFocusSchema, req.body);
    store.itemApi.reorderFocus(id, body.direction);
    return { focus: store.itemApi.focusList() };
  });

  // ---- Boards ------------------------------------------------------------

  app.get('/api/boards', async (req) => {
    const query = req.query as { workspaceId?: string };
    return { boards: store.boardApi.list(query.workspaceId) };
  });

  app.get('/api/boards/:id', async (req) => {
    const { id } = req.params as { id: string };
    const board = store.boardApi.get(id);
    if (!board) {
      const err = new Error('Board not found') as Error & { statusCode?: number };
      err.statusCode = 404;
      throw err;
    }
    return {
      board,
      lists: store.boardApi.listLists(id),
      cards: store.boardApi.listCards(id),
    };
  });

  app.post('/api/boards', async (req) => {
    const body = parse(boardCreateSchema, req.body);
    const board = store.boardApi.create(body);
    return { board };
  });

  app.patch('/api/boards/:id', async (req) => {
    const { id } = req.params as { id: string };
    const body = parse(boardPatchSchema, req.body);
    const patch: Parameters<typeof store.boardApi.patch>[1] = {};
    if (body.name !== undefined) patch.name = body.name;
    if (body.description !== undefined) patch.description = body.description;
    if (body.showPositionNumbers !== undefined)
      patch.showPositionNumbers = body.showPositionNumbers;
    if (body.archivedAt !== undefined) patch.archivedAt = body.archivedAt ?? undefined;
    const board = store.boardApi.patch(id, patch);
    if (!board) {
      const err = new Error('Board not found') as Error & { statusCode?: number };
      err.statusCode = 404;
      throw err;
    }
    return { board };
  });

  app.delete('/api/boards/:id', async (req) => {
    const { id } = req.params as { id: string };
    store.boardApi.remove(id);
    return { ok: true };
  });

  app.post('/api/boards/:id/reorder', async (req) => {
    const { id } = req.params as { id: string };
    const body = parse(boardReorderSchema, req.body);
    store.boardApi.reorder(id, body.direction);
    return { ok: true };
  });

  app.get('/api/boards/:id/lists', async (req) => {
    const { id } = req.params as { id: string };
    return { lists: store.boardApi.listLists(id) };
  });

  app.post('/api/boards/:id/lists', async (req) => {
    const { id } = req.params as { id: string };
    const body = parse(boardListCreateSchema, req.body);
    const list = store.boardApi.createList(id, body.name);
    return { list };
  });

  app.patch('/api/lists/:id', async (req) => {
    const { id } = req.params as { id: string };
    const body = parse(boardListPatchSchema, req.body);
    const list = store.boardApi.patchList(id, body);
    if (!list) {
      const err = new Error('List not found') as Error & { statusCode?: number };
      err.statusCode = 404;
      throw err;
    }
    return { list };
  });

  app.delete('/api/lists/:id', async (req) => {
    const { id } = req.params as { id: string };
    store.boardApi.removeList(id);
    return { ok: true };
  });

  app.post('/api/lists/:id/move', async (req) => {
    const { id } = req.params as { id: string };
    const body = parse(boardListMoveSchema, req.body);
    const list = store.boardApi.moveList(id, body.position);
    if (!list) {
      const err = new Error('List not found') as Error & { statusCode?: number };
      err.statusCode = 404;
      throw err;
    }
    return { list };
  });

  app.get('/api/boards/:id/cards', async (req) => {
    const { id } = req.params as { id: string };
    return { cards: store.boardApi.listCards(id) };
  });

  /** Every board card in the active workspace — for Wins / analytics. */
  app.get('/api/board-cards', async () => ({
    cards: store.boardApi.listCardsForWorkspace(),
  }));

  app.post('/api/lists/:id/cards', async (req) => {
    const { id } = req.params as { id: string };
    const body = parse(boardCardCreateSchema, req.body);
    const card = store.boardApi.createCard(id, body);
    return { card };
  });

  app.patch('/api/cards/:id', async (req) => {
    const { id } = req.params as { id: string };
    const body = parse(boardCardPatchSchema, req.body);
    const patch: Parameters<typeof store.boardApi.patchCard>[1] = {};
    if (body.title !== undefined) patch.title = body.title;
    if (body.notes !== undefined) patch.notes = body.notes;
    if (body.dueDate !== undefined) patch.dueDate = body.dueDate ?? undefined;
    if (body.checklist !== undefined) patch.checklist = body.checklist ?? undefined;
    if (body.linkedItemId !== undefined) patch.linkedItemId = body.linkedItemId ?? undefined;
    if (body.completedAt !== undefined) patch.completedAt = body.completedAt ?? undefined;
    if (body.roadblocks !== undefined) patch.roadblocks = body.roadblocks ?? null;
    if (body.importanceScore !== undefined) patch.importanceScore = body.importanceScore ?? null;
    if (body.difficultyScore !== undefined) patch.difficultyScore = body.difficultyScore ?? null;
    const card = store.boardApi.patchCard(id, patch);
    if (!card) {
      const err = new Error('Card not found') as Error & { statusCode?: number };
      err.statusCode = 404;
      throw err;
    }
    return { card };
  });

  app.delete('/api/cards/:id', async (req) => {
    const { id } = req.params as { id: string };
    store.boardApi.removeCard(id);
    return { ok: true };
  });

  app.post('/api/cards/:id/move', async (req) => {
    const { id } = req.params as { id: string };
    const body = parse(boardCardMoveSchema, req.body);
    const card = store.boardApi.moveCard(id, body.listId, body.position);
    if (!card) {
      const err = new Error('Card not found') as Error & { statusCode?: number };
      err.statusCode = 404;
      throw err;
    }
    return { card };
  });

  app.post('/api/cards/:id/link-item', async (req) => {
    const { id } = req.params as { id: string };
    const body = parse(boardCardLinkItemSchema, req.body);
    const card = store.boardApi.linkCardToItem(id, body.itemId);
    if (!card) {
      const err = new Error('Card not found') as Error & { statusCode?: number };
      err.statusCode = 404;
      throw err;
    }
    return { card };
  });

  app.post('/api/lists/:id/cards/from-item', async (req) => {
    const { id } = req.params as { id: string };
    const body = parse(boardCardFromItemSchema, req.body);
    const card = store.boardApi.createCardFromItem(id, body.itemId);
    return { card };
  });

  // ---- Derived lists -----------------------------------------------------

  app.get('/api/today', async () => ({
    buckets: store.itemApi.todayBuckets(),
    focus: store.itemApi.focusList(),
  }));

  app.get('/api/focus', async () => ({ focus: store.itemApi.focusList() }));

  app.get('/api/stale-for-review', async () => ({ items: store.itemApi.staleForReview() }));

  app.get('/api/completed-since', async (req) => {
    const query = req.query as { since?: string };
    if (!query.since) {
      const err = new Error('Missing "since" query parameter') as Error & { statusCode?: number };
      err.statusCode = 400;
      throw err;
    }
    return { items: store.itemApi.completedSince(query.since) };
  });

  // ---- Emails ------------------------------------------------------------

  app.get('/api/emails', async () => ({ emails: store.emailApi.list() }));

  app.post('/api/emails/bulk', async (req) => {
    const body = parse(emailsBulkSchema, req.body);
    store.emailApi.upsertMany(body.threads);
    return { ok: true, count: body.threads.length };
  });

  // ---- Settings ----------------------------------------------------------

  app.get('/api/settings', async () => ({ settings: store.settingsApi.get() }));

  app.patch('/api/settings', async (req) => {
    const body = parse(settingsSchema.partial(), req.body);
    const settings = store.settingsApi.update(body);
    return { settings };
  });

  // ---- Export / import ---------------------------------------------------

  app.get('/api/export', async () => store.exportSnapshot());

  app.post('/api/import', async (req) => {
    const body = parse(importSnapshotSchema, req.body);
    const result = store.importSnapshot(body);
    return { ok: true, ...result };
  });

  // ---- Feedback ----------------------------------------------------------
  // Public route (auth skipped in buildApp.ts). Sends an email via Resend
  // when RESEND_API_KEY + FEEDBACK_RECIPIENT_EMAIL are configured. If the
  // server isn't configured, the route still validates input and returns
  // 503 so the UI can surface a clear "feedback isn't set up" message.

  app.post('/api/feedback', async (req, reply) => {
    const body = parse(feedbackSubmitSchema, req.body);
    if (!config.feedback) {
      reply.code(503).send({
        error: 'feedback_not_configured',
        message:
          'Feedback isn’t configured on the server. Set RESEND_API_KEY and FEEDBACK_RECIPIENT_EMAIL in the planner server environment.',
      });
      return;
    }
    const { html, text, subject } = renderFeedbackEmail({
      category: body.category,
      message: body.message,
      contactEmail: body.contactEmail,
      pageUrl: body.pageUrl,
      submittedAt: new Date(),
    });
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.feedback.resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: config.feedback.fromAddress,
          to: [config.feedback.recipientEmail],
          // Reply-To lets the recipient hit Reply and write back to the
          // submitter when they shared an address. When omitted, replies go
          // back to the From address (Resend's onboarding inbox), which is fine.
          ...(body.contactEmail ? { reply_to: [body.contactEmail] } : {}),
          subject,
          html,
          text,
        }),
      });
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        req.log?.error({ status: res.status, errBody }, 'feedback: resend api error');
        reply.code(502).send({
          error: 'email_send_failed',
          message: 'Could not deliver the feedback email. Please try again in a moment.',
        });
        return;
      }
      return { ok: true };
    } catch (err) {
      req.log?.error({ err }, 'feedback: resend fetch threw');
      reply.code(502).send({
        error: 'email_send_failed',
        message: 'Could not reach the email provider. Please try again in a moment.',
      });
    }
  });

  // ---- Coach (Break-it-down chat) ---------------------------------------
  // Streaming SSE endpoint that proxies to Anthropic's Messages API. The web
  // app's "Break it down" modal opens a coach panel that hits this. We
  // stream so the UI can paint tokens as they arrive, and we surface
  // tool-use blocks (`propose_steps`) as discrete events the client can
  // render as accept/reject suggestion cards.
  //
  // The bearer token already proves the caller is a real planner user; we
  // don't expose Anthropic to the open internet. Per-IP rate limiting from
  // buildApp.ts gives a basic abuse cap on top.

  app.post('/api/coach/chat', async (req, reply) => {
    const body = parse(coachChatRequestSchema, req.body);

    // User-supplied key wins over the server fallback. If neither is
    // present, return 503 with a clear message — the UI surfaces this.
    const apiKey = body.userApiKey || config.coach?.anthropicApiKey;
    if (!apiKey) {
      reply.code(503).send({
        error: 'coach_not_configured',
        message:
          'The coach isn’t set up. Add ANTHROPIC_API_KEY to the server, or paste your own key in Settings → Coach.',
      });
      return;
    }

    // SSE response. We flush headers before the first event so a slow
    // upstream connection (Anthropic warming up) doesn't look like the
    // server hung.
    //
    // Important: @fastify/cors stages its headers in Fastify's reply
    // abstraction and copies them to `reply.raw` on `reply.send()`. Since
    // we write directly to `reply.raw` for SSE, those headers never make
    // it onto the response unless we copy them ourselves. Without this,
    // the browser sees a successful 200 with no Access-Control-Allow-Origin
    // and reports "Failed to fetch" client-side.
    const origin = req.headers.origin;
    if (origin && config.allowedOrigins.includes(origin)) {
      reply.raw.setHeader('Access-Control-Allow-Origin', origin);
      reply.raw.setHeader('Access-Control-Allow-Credentials', 'true');
      reply.raw.setHeader('Vary', 'Origin');
    }
    reply.raw.setHeader('Content-Type', 'text/event-stream');
    reply.raw.setHeader('Cache-Control', 'no-cache, no-transform');
    reply.raw.setHeader('Connection', 'keep-alive');
    reply.raw.setHeader('X-Accel-Buffering', 'no'); // disable nginx/Vercel buffering
    // Tell Fastify we're managing the response ourselves so it doesn't
    // try to send headers/body again (which would warn about double-send).
    reply.hijack();
    reply.raw.flushHeaders?.();

    const send = (event: { type: string; [key: string]: unknown }) => {
      reply.raw.write(`data: ${JSON.stringify(event)}\n\n`);
    };

    let aborted = false;
    req.raw.on('close', () => {
      aborted = true;
    });

    try {
      await runCoachChat(
        {
          apiKey,
          model: config.coach?.model ?? 'claude-sonnet-4-6',
          item: body.item,
          currentSteps: body.currentSteps ?? [],
          history: body.messages,
          userMessage: body.userMessage,
          isAborted: () => aborted,
        },
        send,
      );
      send({ type: 'done' });
    } catch (err) {
      const message = (err as Error)?.message ?? 'Coach failed';
      req.log?.error({ err }, 'coach: stream failed');
      // Anthropic's 401 means the key is bad. Surface that distinctly so
      // the UI can prompt the user to fix their override key.
      const status = (err as { status?: number })?.status ?? 500;
      send({
        type: 'error',
        message,
        code: status === 401 ? 'invalid_api_key' : 'coach_failed',
      });
    } finally {
      reply.raw.end();
    }
  });

  // ---- Support (Pace, in-app CS bot) ------------------------------------
  // Same SSE pattern as the coach. Differences:
  //   - Cheaper Haiku model by default (support is short-turn, latency-sensitive).
  //   - Ships its own knowledge base inline in the system prompt (see
  //     server/src/support-kb.md).
  //   - Tool calls hit a real side effect: escalate_to_human sends a Resend
  //     email so the operator gets the transcript when the bot can't help.
  //
  // We require the same auth as the coach. Anonymous support is intentionally
  // not exposed — every escalation should have a known userId for follow-up.

  app.post('/api/support/chat', async (req, reply) => {
    const body = parse(supportChatRequestSchema, req.body);

    const apiKey = config.coach?.anthropicApiKey;
    if (!apiKey) {
      reply.code(503).send({
        error: 'support_not_configured',
        message:
          "Support isn't set up. Add ANTHROPIC_API_KEY to the planner server's environment.",
      });
      return;
    }

    // Same SSE plumbing as the coach route — see the long comment there for
    // why we copy CORS headers manually onto reply.raw.
    const origin = req.headers.origin;
    if (origin && config.allowedOrigins.includes(origin)) {
      reply.raw.setHeader('Access-Control-Allow-Origin', origin);
      reply.raw.setHeader('Access-Control-Allow-Credentials', 'true');
      reply.raw.setHeader('Vary', 'Origin');
    }
    reply.raw.setHeader('Content-Type', 'text/event-stream');
    reply.raw.setHeader('Cache-Control', 'no-cache, no-transform');
    reply.raw.setHeader('Connection', 'keep-alive');
    reply.raw.setHeader('X-Accel-Buffering', 'no');
    reply.hijack();
    reply.raw.flushHeaders?.();

    const send = (event: { type: string; [key: string]: unknown }) => {
      reply.raw.write(`data: ${JSON.stringify(event)}\n\n`);
    };

    let aborted = false;
    req.raw.on('close', () => {
      aborted = true;
    });

    // Escalation handler: model invokes escalate_to_human → we send a Resend
    // email and report success/failure back to the model so it can write a
    // truthful confirmation. If Resend isn't configured, we still log it so
    // operators can see attempted escalations and we tell the model
    // explicitly so it can apologize and route the user to the Feedback
    // button (which goes to the same inbox once Resend is configured).
    const escalate = async (input: EscalateInput): Promise<EscalateResult> => {
      const ticketRef = randomBytes(4).toString('hex');
      const conversationLog = buildSupportTranscript({
        history: body.messages,
        userMessage: body.userMessage,
      });
      const meta = {
        userId: req.plannerUserId ?? null,
        authKind: req.plannerAuthKind ?? null,
        userEmail: body.userEmail ?? null,
        userName: body.userName ?? null,
        pageUrl: body.pageUrl ?? null,
        ticketRef,
        receivedAt: new Date(),
      };

      if (!config.feedback) {
        req.log?.warn(
          { meta, summary: input.summary },
          'support: escalation requested but RESEND_API_KEY/FEEDBACK_RECIPIENT_EMAIL not set',
        );
        return {
          ok: false,
          reason:
            "Email isn't configured on this server, so I couldn't deliver the message automatically.",
        };
      }

      const { html, text, subject } = renderEscalationEmail({
        ...input,
        ...meta,
        transcript: conversationLog,
      });

      try {
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${config.feedback.resendApiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: config.feedback.fromAddress,
            to: [config.feedback.recipientEmail],
            ...(body.userEmail ? { reply_to: [body.userEmail] } : {}),
            subject,
            html,
            text,
          }),
        });
        if (!res.ok) {
          const errBody = await res.text().catch(() => '');
          req.log?.error({ status: res.status, errBody }, 'support: resend api error');
          return { ok: false, reason: 'The email service rejected the request.' };
        }
        return { ok: true, ticketRef };
      } catch (err) {
        req.log?.error({ err }, 'support: resend fetch threw');
        return { ok: false, reason: "Couldn't reach the email service." };
      }
    };

    try {
      await runSupportChat(
        {
          apiKey,
          // Default to Haiku 4.5 — fast, cheap, plenty smart for support.
          // Override with SUPPORT_MODEL on the server if you want to test
          // Sonnet. We don't expose this per-user; users shouldn't have to
          // think about model selection for support.
          model: process.env.SUPPORT_MODEL?.trim() || 'claude-haiku-4-5-20251001',
          history: body.messages,
          userMessage: body.userMessage,
          userEmail: body.userEmail,
          userName: body.userName,
          pageUrl: body.pageUrl,
          isAborted: () => aborted,
          onEscalate: escalate,
        },
        send,
      );
      send({ type: 'done' });
    } catch (err) {
      const message = (err as Error)?.message ?? 'Support failed';
      req.log?.error({ err }, 'support: stream failed');
      const status = (err as { status?: number })?.status ?? 500;
      send({
        type: 'error',
        message,
        code: status === 401 ? 'invalid_api_key' : 'support_failed',
      });
    } finally {
      reply.raw.end();
    }
  });

  // ---- Google OAuth + proxies -------------------------------------------

  // GET /api/auth/google/start — full-page redirect (called via window.location).
  // Auth is via the existing ?token=BEARER query param the auth hook already
  // accepts (browser nav can't set Authorization header). For cloud-authed
  // callers we record their userId in the state so the callback (which is
  // unauthed by Google's redirect) saves tokens into the right tenant.
  app.get('/api/auth/google/start', async (req, reply) => {
    if (!config.google) {
      reply.code(503).send({
        error: 'google_not_configured',
        message:
          'Google OAuth is not configured on the server. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in server/.env.',
      });
      return;
    }
    const query = req.query as { workspaceId?: string; returnTo?: string };
    const workspaceId = await resolveOwnedWorkspaceId(req, store, config, query.workspaceId);
    const returnTo = sanitizeReturnTo(query.returnTo, config);
    const userId = req.plannerUserId ?? null;
    const state = createState(workspaceId, returnTo, userId);
    const url = buildAuthUrl(config.google, state);
    reply.redirect(url, 302);
  });

  // GET /api/auth/google/callback — Google sends the user here. No bearer
  // auth (skipped in buildApp.ts); the state parameter is the CSRF guard
  // *and* binds the OAuth completion to the user who started it.
  app.get('/api/auth/google/callback', async (req, reply) => {
    const query = req.query as { code?: string; state?: string; error?: string };
    if (query.error) {
      reply.type('text/html').send(htmlMessage(`Google sign-in cancelled: ${escapeHtml(query.error)}`));
      return;
    }
    if (!query.code || !query.state) {
      reply.code(400).type('text/html').send(htmlMessage('Missing code or state from Google.'));
      return;
    }
    if (!config.google) {
      reply.code(503).type('text/html').send(htmlMessage('Server is not configured for Google OAuth.'));
      return;
    }
    const entry = consumeState(query.state);
    if (!entry) {
      reply
        .code(400)
        .type('text/html')
        .send(htmlMessage('This sign-in link expired or was already used. Click Connect again.'));
      return;
    }
    try {
      const tokenResp = await exchangeCode(config.google, query.code);
      const email = await fetchUserEmail(tokenResp.access_token);
      // Pick the right token backend based on who started the flow. The
      // state was created when the user was still authed, so we trust its
      // userId — there's no way for an attacker to forge a state entry
      // pointing at someone else's userId without minting it via /start.
      const tokens: TokenStore =
        entry.userId && config.supabase
          ? cloudTokenStore(
              getCachedCloudStore({
                url: config.supabase.url,
                serviceRoleKey: config.supabase.serviceRoleKey,
                userId: entry.userId,
              }),
            )
          : localTokenStore(store);
      await tokens.save({
        workspaceId: entry.workspaceId,
        accessToken: tokenResp.access_token,
        refreshToken: tokenResp.refresh_token ?? null,
        expiresAt: Date.now() + tokenResp.expires_in * 1000,
        scopes: tokenResp.scope ? tokenResp.scope.split(' ') : [],
        email,
      });
      reply.redirect(entry.returnTo, 302);
    } catch (err) {
      reply
        .code(500)
        .type('text/html')
        .send(htmlMessage(`Failed to finish Google sign-in: ${escapeHtml((err as Error).message)}`));
    }
  });

  app.get('/api/google/status', async (req) => {
    const query = req.query as { workspaceId?: string };
    const workspaceId = await resolveOwnedWorkspaceId(req, store, config, query.workspaceId);
    const tokens = pickTokenStore(req, store, config);
    const status = await getStatus(tokens, workspaceId);
    return { workspaceId, configured: Boolean(config.google), ...status };
  });

  app.post('/api/google/disconnect', async (req) => {
    const query = req.query as { workspaceId?: string };
    const workspaceId = await resolveOwnedWorkspaceId(req, store, config, query.workspaceId);
    const tokens = pickTokenStore(req, store, config);
    const current = await tokens.get(workspaceId);
    if (current) {
      // Try to revoke at Google so the grant goes away cleanly. Best-effort.
      await revokeWithGoogle(current.refreshToken ?? current.accessToken);
      await tokens.remove(workspaceId);
    }
    return { ok: true };
  });

  // --- Calendar proxies ---------------------------------------------------
  // The browser never sees the Google access token. Server attaches it.

  app.get('/api/google/calendar/events', async (req) => {
    const query = req.query as { workspaceId?: string; timeMin?: string; timeMax?: string };
    const workspaceId = await resolveOwnedWorkspaceId(req, store, config, query.workspaceId);
    const tokens = pickTokenStore(req, store, config);
    const accessToken = await getValidAccessToken(config, tokens, workspaceId);

    const params = new URLSearchParams({
      singleEvents: 'true',
      orderBy: 'startTime',
      maxResults: '100',
    });
    if (query.timeMin) params.set('timeMin', query.timeMin);
    if (query.timeMax) params.set('timeMax', query.timeMax);

    // Fetch every calendar the user has marked "shown" in Google Calendar
    // (selected !== false and hidden !== true). Querying only `primary` would
    // miss work calendars, shared calendars, and subscribed calendars — which
    // is exactly what bit a real user. minAccessRole=reader keeps freeBusy-only
    // calendars out so we don't waste a roundtrip on them.
    //
    // Falls back to `primary` only when the user's token predates the
    // calendar.calendarlist.readonly scope (Google returns 403). Once they
    // disconnect + reconnect, the scope catches up and the next call gets
    // the full list.
    let calendars: Array<{ id: string; backgroundColor?: string }>;
    try {
      const calendarListData = (await googleApiCall(
        accessToken,
        'https://www.googleapis.com/calendar/v3/users/me/calendarList?minAccessRole=reader',
      )) as {
        items?: Array<{
          id: string;
          selected?: boolean;
          hidden?: boolean;
          primary?: boolean;
          backgroundColor?: string;
          summary?: string;
        }>;
      };
      calendars = (calendarListData.items ?? []).filter(
        (c) => c.id && c.selected !== false && c.hidden !== true,
      );
    } catch (err) {
      const gStatus = (err as { googleStatus?: number }).googleStatus;
      if (gStatus === 401 || gStatus === 403) {
        calendars = [{ id: 'primary' }];
      } else {
        throw err;
      }
    }
    if (calendars.length === 0) return { items: [] };

    // Fan out in parallel. One calendar failing (e.g. a stale subscription)
    // shouldn't sink the whole view — allSettled + skip rejected results.
    const results = await Promise.allSettled(
      calendars.map(async (cal) => {
        const data = (await googleApiCall(
          accessToken,
          `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(cal.id)}/events?${params.toString()}`,
        )) as { items?: Array<Record<string, unknown>> };
        return (data.items ?? []).map((item) => ({
          ...item,
          // Routing hint for PATCH/DELETE: the client echoes this back so we
          // hit the calendar the event actually lives on, not `primary`.
          _plannerCalendarId: cal.id,
          _plannerCalendarColor: cal.backgroundColor,
        }));
      }),
    );

    // Dedupe events that appear on multiple calendars (e.g. an invite that
    // shows on both your primary calendar and a shared calendar). Google
    // assigns the same `iCalUID` to copies of the same underlying event, so
    // key by iCalUID + start time (recurring instances share iCalUID but
    // have different start times).
    const seen = new Set<string>();
    const items: Array<Record<string, unknown>> = [];
    for (const r of results) {
      if (r.status !== 'fulfilled') continue;
      for (const ev of r.value) {
        const iCalUID = String((ev as { iCalUID?: unknown }).iCalUID ?? '');
        const startField = (ev as { start?: { dateTime?: string; date?: string } }).start;
        const startStr = startField?.dateTime ?? startField?.date ?? '';
        const dedupeKey = iCalUID ? `${iCalUID}|${startStr}` : `id:${String((ev as { id?: unknown }).id ?? '')}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        items.push(ev);
      }
    }
    items.sort((a, b) => {
      const sa = (a as { start?: { dateTime?: string; date?: string } }).start;
      const sb = (b as { start?: { dateTime?: string; date?: string } }).start;
      const ta = new Date(sa?.dateTime ?? sa?.date ?? 0).getTime();
      const tb = new Date(sb?.dateTime ?? sb?.date ?? 0).getTime();
      return ta - tb;
    });
    return { items };
  });

  app.post('/api/google/calendar/events', async (req) => {
    const query = req.query as { workspaceId?: string; calendarId?: string };
    const workspaceId = await resolveOwnedWorkspaceId(req, store, config, query.workspaceId);
    const tokens = pickTokenStore(req, store, config);
    const accessToken = await getValidAccessToken(config, tokens, workspaceId);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const calendarId = query.calendarId?.trim() || 'primary';
    const url = calendarEventsWriteUrl(
      'POST',
      body,
      `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`,
    );
    return googleApiCall(accessToken, url, { method: 'POST', body: JSON.stringify(body) });
  });

  app.patch('/api/google/calendar/events/:id', async (req) => {
    const query = req.query as { workspaceId?: string; calendarId?: string };
    const { id } = req.params as { id: string };
    const workspaceId = await resolveOwnedWorkspaceId(req, store, config, query.workspaceId);
    const tokens = pickTokenStore(req, store, config);
    const accessToken = await getValidAccessToken(config, tokens, workspaceId);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const calendarId = query.calendarId?.trim() || 'primary';
    const url = calendarEventsWriteUrl(
      'PATCH',
      body,
      `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(id)}`,
    );
    return googleApiCall(accessToken, url, { method: 'PATCH', body: JSON.stringify(body) });
  });

  app.delete('/api/google/calendar/events/:id', async (req, reply) => {
    const query = req.query as { workspaceId?: string; calendarId?: string };
    const { id } = req.params as { id: string };
    const workspaceId = await resolveOwnedWorkspaceId(req, store, config, query.workspaceId);
    const tokens = pickTokenStore(req, store, config);
    const accessToken = await getValidAccessToken(config, tokens, workspaceId);
    const calendarId = query.calendarId?.trim() || 'primary';
    await googleApiCall(
      accessToken,
      `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
    );
    reply.code(204).send();
  });

  // Google Contacts (People API) — autocomplete for calendar guests
  app.get('/api/google/contacts', async (req, reply) => {
    const query = req.query as { workspaceId?: string };
    const workspaceId = await resolveOwnedWorkspaceId(req, store, config, query.workspaceId);
    const tokens = pickTokenStore(req, store, config);
    try {
      const accessToken = await getValidAccessToken(config, tokens, workspaceId);
      const contacts = await listGooglePeopleContacts(accessToken);
      return { contacts };
    } catch (err) {
      const gStatus = (err as { googleStatus?: number }).googleStatus;
      const msg = ((err as Error).message ?? '').replace(/\s+/g, ' ');
      // Distinguish "API not enabled / project misconfigured" from OAuth scope denial.
      if (
        /People API has not been used|SERVICE_DISABLED|API_DISABLED|API has not been used|ENABLE_API|does not recognize|disabled.*People/i.test(
          msg,
        )
      ) {
        return reply.code(502).send({
          error: 'people_api_unavailable',
          message:
            'Enable the Google People API for this OAuth client\'s Cloud project (APIs & Services → Library → "People API" → Enable).',
        });
      }
      if (gStatus === 403 || gStatus === 401) {
        return reply.code(403).send({
          error: 'google_contacts_forbidden',
          message:
            'Could not read Google Contacts. Disconnect and connect Google again, review any consent prompts, then accept Contacts access.',
        });
      }
      throw err;
    }
  });

  // --- Gmail proxies ------------------------------------------------------

  // Convenience: list + expand metadata in one round trip from the browser's
  // perspective. Returns an array of normalised EmailThread shapes so the
  // client doesn't need to know the Gmail wire format.
  app.get('/api/google/gmail/messages', async (req) => {
    const query = req.query as { workspaceId?: string; q?: string; labelIds?: string; max?: string };
    const workspaceId = await resolveOwnedWorkspaceId(req, store, config, query.workspaceId);
    const tokens = pickTokenStore(req, store, config);
    const accessToken = await getValidAccessToken(config, tokens, workspaceId);
    const max = Math.min(Math.max(Number(query.max ?? '25') || 25, 1), 100);
    const params = new URLSearchParams({ maxResults: String(max) });
    if (query.q) params.set('q', query.q);
    if (query.labelIds) {
      // Gmail expects repeated labelIds= params; URLSearchParams supports append.
      for (const lab of query.labelIds.split(',').map((s) => s.trim()).filter(Boolean)) {
        params.append('labelIds', lab);
      }
    }
    const list = (await googleApiCall(
      accessToken,
      `https://gmail.googleapis.com/gmail/v1/users/me/messages?${params.toString()}`,
    )) as { messages?: { id: string }[] };
    const messages = list.messages ?? [];
    // Gmail rejects bursts with "Too many concurrent requests for user" at
    // ~10 parallel calls per user. Keep it well under that and auto-retry the
    // handful of requests that still get slapped by the limiter.
    const expanded = await mapWithConcurrency(messages, 5, (m) =>
      googleApiCallWithRetry(
        accessToken,
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(m.id)}?format=metadata`,
      ),
    );
    return { threads: expanded.map(normalizeGmailMessage) };
  });

  // Catch-all for /api/* misses.
  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api/')) {
      reply.code(404).send({ error: 'not_found', path: req.url });
    } else {
      reply.code(404).send({ error: 'not_found' });
    }
  });

}

/** Google Calendar requires these query flags for Meet creation and guest email invites. */
function calendarEventsWriteUrl(
  method: 'POST' | 'PATCH',
  body: Record<string, unknown>,
  patchBaseUrl?: string,
): string {
  const base =
    patchBaseUrl ?? 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
  const params = new URLSearchParams();
  if (body.conferenceData) params.set('conferenceDataVersion', '1');
  const attendees = body.attendees;
  const hasGuests = Array.isArray(attendees) && attendees.length > 0;
  const shouldNotify =
    hasGuests ||
    Boolean(body.conferenceData) ||
    (method === 'PATCH' && 'attendees' in body);
  if (shouldNotify) params.set('sendUpdates', 'all');
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

async function googleApiCall(
  accessToken: string,
  url: string,
  init?: { method?: string; body?: string },
): Promise<unknown> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
  };
  if (init?.body) headers['Content-Type'] = 'application/json';
  const res = await fetch(url, {
    method: init?.method ?? 'GET',
    headers,
    body: init?.body,
  });
  if (res.status === 204) return null;
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (!res.ok) {
    const message =
      (data &&
      typeof data === 'object' &&
      'error' in data &&
      data.error &&
      typeof data.error === 'object' &&
      'message' in (data.error as object)
        ? String((data.error as { message: unknown }).message)
        : null) ?? `Google API error ${res.status}`;
    const err = new Error(message) as Error & { statusCode?: number; googleStatus?: number };
    err.statusCode = res.status === 401 ? 401 : 502;
    err.googleStatus = res.status;
    throw err;
  }
  return data;
}

type PeopleConnection = {
  names?: { displayName?: string }[];
  emailAddresses?: { value?: string; metadata?: { primary?: boolean } }[];
  photos?: { url?: string; default?: boolean }[];
};

type ContactRow = { email: string; name: string; photoUrl?: string };

function normalizePersonEmails(p: PeopleConnection): ContactRow[] {
  const pairs = (p.emailAddresses ?? [])
    .map((e) => ({ value: e.value?.trim(), primary: Boolean(e.metadata?.primary) }))
    .filter((e): e is { value: string; primary: boolean } => Boolean(e.value));
  if (!pairs.length) return [];
  pairs.sort((a, b) => Number(b.primary) - Number(a.primary));
  const name =
    p.names?.[0]?.displayName?.trim() ||
    pairs[0].value.split('@')[0] ||
    'Contact';
  const photoUrl =
    (p.photos?.find((ph) => ph.url && !ph.default)?.url ?? p.photos?.find((ph) => ph.url)?.url) ??
    undefined;
  return pairs.map(({ value }) => ({
    email: value,
    name,
    photoUrl,
  }));
}

/** Address book (`My Contacts` group). */
async function fetchConnectionRows(accessToken: string): Promise<ContactRow[]> {
  const rows: ContactRow[] = [];
  let pageToken: string | undefined;
  for (let pages = 0; pages < 40; pages += 1) {
    const params = new URLSearchParams({
      pageSize: '100',
      personFields: 'names,emailAddresses,photos',
    });
    if (pageToken) params.set('pageToken', pageToken);
    const raw = (await googleApiCall(
      accessToken,
      `https://people.googleapis.com/v1/people/me/connections?${params.toString()}`,
    )) as { connections?: PeopleConnection[]; nextPageToken?: string };
    for (const p of raw.connections ?? []) rows.push(...normalizePersonEmails(p));
    pageToken = raw.nextPageToken;
    if (!pageToken) break;
  }
  return rows;
}

/**
 * "Other" contacts (often populated from Gmail). Uses a separate scope;
 * merges into suggestions when Address Book rows are scarce.
 */
async function fetchOtherContactRows(accessToken: string): Promise<ContactRow[]> {
  const rows: ContactRow[] = [];
  let pageToken: string | undefined;
  try {
    for (let pages = 0; pages < 30; pages += 1) {
      const params = new URLSearchParams({
        pageSize: '100',
        readMask: 'names,emailAddresses',
      });
      if (pageToken) params.set('pageToken', pageToken);
      const raw = (await googleApiCall(
        accessToken,
        `https://people.googleapis.com/v1/otherContacts?${params.toString()}`,
      )) as { otherContacts?: PeopleConnection[]; nextPageToken?: string };
      for (const p of raw.otherContacts ?? []) rows.push(...normalizePersonEmails(p));
      pageToken = raw.nextPageToken;
      if (!pageToken) break;
    }
  } catch {
    // Usually missing `contacts.other.readonly` on an old OAuth grant.
    return [];
  }
  return rows;
}

async function listGooglePeopleContacts(accessToken: string): Promise<ContactRow[]> {
  const seen = new Set<string>();
  const merged = new Map<string, ContactRow>();

  const ingest = (list: ContactRow[]) => {
    for (const r of list) {
      const key = r.email.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      merged.set(key, r);
    }
  };

  ingest(await fetchConnectionRows(accessToken));

  /** Gmail-style "Other" contacts (often populated even when Address Book is empty). */
  ingest(await fetchOtherContactRows(accessToken));

  const rows = [...merged.values()].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }),
  );
  return rows;
}

// Gmail's per-user concurrency limiter fires at ~10 parallel requests and
// returns 429 / 403 with "Too many concurrent requests for user". Retry those
// transparently — the burst usually clears within a few hundred ms.
async function googleApiCallWithRetry(
  accessToken: string,
  url: string,
  init?: { method?: string; body?: string },
  attempts = 3,
): Promise<unknown> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await googleApiCall(accessToken, url, init);
    } catch (err) {
      lastErr = err;
      const status = (err as { googleStatus?: number }).googleStatus;
      const msg = (err as Error).message ?? '';
      const retryable =
        status === 429 ||
        status === 503 ||
        (status === 403 && /concurrent|rate/i.test(msg));
      if (!retryable || i === attempts - 1) throw err;
      // Backoff: 200ms, 600ms, ... with a little jitter.
      const delay = 200 * Math.pow(3, i) + Math.floor(Math.random() * 150);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastErr;
}

// Simple bounded-concurrency map. Preserves input order in the output array.
async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const i = cursor++;
      if (i >= items.length) return;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

type GmailMessage = {
  id?: string;
  threadId?: string;
  snippet?: string;
  labelIds?: string[];
  payload?: { headers?: { name: string; value: string }[] };
};

function normalizeGmailMessage(raw: unknown) {
  const msg = (raw ?? {}) as GmailMessage;
  const headers = msg.payload?.headers ?? [];
  const getHeader = (name: string) =>
    headers.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? '';
  return {
    id: msg.threadId ?? msg.id ?? '',
    subject: getHeader('Subject') || '(No subject)',
    from: getHeader('From') || 'Unknown',
    snippet: msg.snippet ?? '',
    date: getHeader('Date') || new Date().toUTCString(),
    labelIds: msg.labelIds ?? [],
  };
}

function sanitizeReturnTo(raw: string | undefined, config: ServerConfig): string {
  // Default landing if the caller forgot to send returnTo: send them to the
  // first allowed origin, on the Settings hash, with a connected flag.
  const fallback = `${config.allowedOrigins[0] ?? `http://${config.host}:${config.port}`}/#settings?gconnected=1`;
  if (!raw) return fallback;
  try {
    const url = new URL(raw);
    const origin = `${url.protocol}//${url.host}`;
    if (config.allowedOrigins.includes(origin)) return raw;
    return fallback;
  } catch {
    return fallback;
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function htmlMessage(message: string): string {
  return `<!doctype html><meta charset="utf-8"><title>Planner</title><body style="font-family:system-ui;padding:2rem;max-width:32rem;margin:auto;">
<h2>${escapeHtml(message)}</h2>
<p><a href="javascript:window.close()">Close window</a></p>
</body>`;
}

const FEEDBACK_CATEGORY_LABEL: Record<'bug' | 'idea' | 'improvement' | 'other', string> = {
  bug: 'Bug',
  idea: 'Idea',
  improvement: 'Improvement',
  other: 'Other',
};

function renderFeedbackEmail(input: {
  category: 'bug' | 'idea' | 'improvement' | 'other';
  message: string;
  contactEmail?: string;
  pageUrl?: string;
  submittedAt: Date;
}): { html: string; text: string; subject: string } {
  const label = FEEDBACK_CATEGORY_LABEL[input.category];
  const submitted = input.submittedAt.toISOString();
  // Email subject is intentionally generic so the inbox view stays scannable.
  const subject = `Planner feedback — ${label}`;
  const messageHtml = escapeHtml(input.message).replace(/\r?\n/g, '<br>');
  const reply = input.contactEmail
    ? `<p style="margin:0 0 8px;color:#555;">Reply to: <a href="mailto:${escapeHtml(input.contactEmail)}">${escapeHtml(input.contactEmail)}</a></p>`
    : '<p style="margin:0 0 8px;color:#888;">No reply address provided.</p>';
  const ctxLine = input.pageUrl
    ? `<p style="margin:0;color:#888;font-size:12px;">From: ${escapeHtml(input.pageUrl)} · ${escapeHtml(submitted)}</p>`
    : `<p style="margin:0;color:#888;font-size:12px;">${escapeHtml(submitted)}</p>`;
  const html = `<!doctype html>
<html>
<body style="margin:0;padding:24px;background:#f7f7f8;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1a1a1a;">
  <div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #e5e5e5;border-radius:12px;overflow:hidden;">
    <div style="padding:18px 20px;border-bottom:1px solid #eee;display:flex;align-items:center;gap:8px;">
      <span style="font-size:11px;letter-spacing:0.04em;text-transform:uppercase;color:#888;">${escapeHtml(label)}</span>
      <span style="margin-left:auto;font-size:12px;color:#888;">Planner</span>
    </div>
    <div style="padding:20px;">
      <div style="font-size:15px;line-height:1.6;color:#1a1a1a;white-space:normal;">${messageHtml}</div>
    </div>
    <div style="padding:14px 20px;border-top:1px solid #eee;background:#fafafa;">
      ${reply}
      ${ctxLine}
    </div>
  </div>
</body>
</html>`;
  const text = [
    `Planner feedback — ${label}`,
    '',
    input.message,
    '',
    input.contactEmail ? `Reply to: ${input.contactEmail}` : 'No reply address provided.',
    input.pageUrl ? `From: ${input.pageUrl}` : '',
    submitted,
  ]
    .filter(Boolean)
    .join('\n');
  return { html, text, subject };
}

// ---- Support escalation email --------------------------------------------
// Format Pace's escalations into a readable email. Subject is intentionally
// noisy ("Planner support — bug — short snippet") so a busy inbox can still
// be triaged at a glance.

const SUPPORT_CATEGORY_LABEL: Record<'bug' | 'billing' | 'how-to' | 'account' | 'other', string> = {
  bug: 'bug',
  billing: 'billing',
  'how-to': 'how-to',
  account: 'account',
  other: 'other',
};

function buildSupportTranscript(input: {
  history: { role: 'user' | 'assistant'; content: string }[];
  userMessage: string;
}): string {
  const lines: string[] = [];
  for (const m of input.history) {
    lines.push(`${m.role === 'user' ? 'User' : 'Pace'}: ${m.content}`);
  }
  lines.push(`User: ${input.userMessage}`);
  return lines.join('\n\n');
}

function renderEscalationEmail(input: {
  summary: string;
  user_question: string;
  category?: 'bug' | 'billing' | 'how-to' | 'account' | 'other';
  userId: string | null;
  authKind: string | null;
  userEmail: string | null;
  userName: string | null;
  pageUrl: string | null;
  ticketRef: string;
  receivedAt: Date;
  transcript: string;
}): { html: string; text: string; subject: string } {
  const label = input.category ? SUPPORT_CATEGORY_LABEL[input.category] : 'support';
  const submitted = input.receivedAt.toISOString();
  // Snippet of the user's actual question keeps the inbox scannable.
  const snippet = input.user_question.replace(/\s+/g, ' ').slice(0, 80);
  const subject = `Planner support — ${label} — ${snippet}${input.user_question.length > 80 ? '…' : ''}`;

  const summaryHtml = escapeHtml(input.summary).replace(/\r?\n/g, '<br>');
  const transcriptHtml = escapeHtml(input.transcript).replace(/\r?\n/g, '<br>');
  const userQHtml = escapeHtml(input.user_question).replace(/\r?\n/g, '<br>');

  const replyLine = input.userEmail
    ? `<a href="mailto:${escapeHtml(input.userEmail)}">${escapeHtml(input.userEmail)}</a>`
    : '<span style="color:#888;">(no email on file)</span>';
  const nameLine = input.userName ? escapeHtml(input.userName) : '<span style="color:#888;">(no name)</span>';

  const html = `<!doctype html>
<html>
<body style="margin:0;padding:24px;background:#f7f7f8;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1a1a1a;">
  <div style="max-width:640px;margin:0 auto;background:#fff;border:1px solid #e5e5e5;border-radius:12px;overflow:hidden;">
    <div style="padding:18px 20px;border-bottom:1px solid #eee;display:flex;align-items:center;gap:8px;">
      <span style="font-size:11px;letter-spacing:0.04em;text-transform:uppercase;color:#888;">${escapeHtml(label)} · ref ${escapeHtml(input.ticketRef)}</span>
      <span style="margin-left:auto;font-size:12px;color:#888;">Pace · Planner support</span>
    </div>
    <div style="padding:20px;">
      <p style="margin:0 0 6px;font-size:11px;color:#888;text-transform:uppercase;letter-spacing:0.04em;">User asked</p>
      <div style="font-size:15px;line-height:1.55;color:#1a1a1a;background:#fafafa;border:1px solid #eee;border-radius:8px;padding:12px 14px;">${userQHtml}</div>
      <p style="margin:18px 0 6px;font-size:11px;color:#888;text-transform:uppercase;letter-spacing:0.04em;">Pace's summary</p>
      <div style="font-size:14px;line-height:1.55;color:#333;">${summaryHtml}</div>
      <p style="margin:18px 0 6px;font-size:11px;color:#888;text-transform:uppercase;letter-spacing:0.04em;">Full transcript</p>
      <div style="font-size:13px;line-height:1.55;color:#333;background:#fafafa;border:1px solid #eee;border-radius:8px;padding:12px 14px;white-space:pre-wrap;">${transcriptHtml}</div>
    </div>
    <div style="padding:14px 20px;border-top:1px solid #eee;background:#fafafa;font-size:12px;color:#555;">
      <div>Reply to: ${replyLine}</div>
      <div>Name: ${nameLine}</div>
      ${input.pageUrl ? `<div>Was on: ${escapeHtml(input.pageUrl)}</div>` : ''}
      <div>User ID: ${input.userId ? escapeHtml(input.userId) : '<span style="color:#888;">(unauthenticated)</span>'} · auth: ${input.authKind ? escapeHtml(input.authKind) : '?'}</div>
      <div style="color:#888;">${escapeHtml(submitted)}</div>
    </div>
  </div>
</body>
</html>`;

  const text = [
    `Planner support — ${label} (ref ${input.ticketRef})`,
    '',
    'User asked:',
    input.user_question,
    '',
    "Pace's summary:",
    input.summary,
    '',
    'Full transcript:',
    input.transcript,
    '',
    `Reply to: ${input.userEmail ?? '(no email on file)'}`,
    `Name: ${input.userName ?? '(no name)'}`,
    input.pageUrl ? `Was on: ${input.pageUrl}` : '',
    `User ID: ${input.userId ?? '(unauthenticated)'} · auth: ${input.authKind ?? '?'}`,
    submitted,
  ]
    .filter(Boolean)
    .join('\n');

  return { html, text, subject };
}

// Silences unused-import warnings while keeping zod side-effects for tree-shake hints.
void z;
