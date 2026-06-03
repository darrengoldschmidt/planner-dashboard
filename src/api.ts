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
} from './types';
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';

// ---------------------------------------------------------------------------
// Client-side connection config
// ---------------------------------------------------------------------------
//
// The web UI used to read/write directly from IndexedDB. Now it talks to the
// planner server over HTTP. Server URL + bearer token live in localStorage so
// users only paste the token once.
//
// When served by `npm run dev` Vite proxies /api/* to the server automatically,
// so the default baseUrl is "" (same-origin). Override with a full URL if you
// host the UI and server on different machines (e.g. a remote tunnel).

const TOKEN_KEY = 'plannerToken';
const SERVER_KEY = 'plannerServerUrl';
const BACKEND_MODE_KEY = 'plannerBackendMode';
const SUPABASE_URL_KEY = 'plannerSupabaseUrl';
const SUPABASE_ANON_KEY = 'plannerSupabaseAnonKey';
const REMEMBER_ME_KEY = 'plannerRememberMe';
// User-supplied Anthropic key for the Break-it-down coach. Kept browser-local
// (not synced through Settings) so it never crosses the network except as a
// per-request override header to our own server.
const COACH_API_KEY = 'plannerCoachAnthropicKey';

export type BackendMode = 'local' | 'cloud';

export class PlannerAuthRequiredError extends Error {
  constructor(message = 'Planner server token is missing. Configure it in Settings.') {
    super(message);
    this.name = 'PlannerAuthRequiredError';
  }
}

export class PlannerRequestError extends Error {
  status: number;
  body: unknown;
  constructor(status: number, message: string, body?: unknown) {
    super(message);
    this.name = 'PlannerRequestError';
    this.status = status;
    this.body = body;
  }
}

export const connection = {
  getBackendMode(): BackendMode {
    try {
      const stored = localStorage.getItem(BACKEND_MODE_KEY);
      if (stored === 'cloud' || stored === 'local') return stored;
      // No explicit choice yet. Existing users had a bearer token in
      // localStorage from before cloud mode existed — keep them on local
      // mode so their daily flow is undisturbed. A brand-new browser hitting
      // a build that has VITE_SUPABASE_URL baked in defaults to cloud so the
      // login screen shows up instead of the legacy bearer-token form.
      //
      // EXCEPT: MCP keys (prefix `pln_mcp_`) are minted by `ensureCloudPlannerToken`
      // for cloud users so the frontend can call the planner server's
      // `/api/google/*` endpoints. An MCP key in TOKEN_KEY is *not* a legacy
      // local-token — it's the cloud user's bearer for Google proxies, and
      // misclassifying it as "local" routes all REST calls through the
      // SQLite-only planner server (and now 403s on the multi-tenant guard).
      const rawToken = localStorage.getItem(TOKEN_KEY) ?? '';
      const hasLegacyToken = rawToken.length > 0 && !rawToken.startsWith('pln_mcp_');
      if (hasLegacyToken) return 'local';
      if (import.meta.env.VITE_SUPABASE_URL) return 'cloud';
      return 'local';
    } catch {
      return 'local';
    }
  },
  setBackendMode(mode: BackendMode): void {
    try {
      localStorage.setItem(BACKEND_MODE_KEY, mode);
    } catch {
      // Ignore storage failures; the app will fall back to local mode.
    }
  },
  getToken(): string {
    try {
      return localStorage.getItem(TOKEN_KEY) ?? '';
    } catch {
      return '';
    }
  },
  setToken(token: string): void {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  },
  getServerUrl(): string {
    // Public cloud builds bake the planner server URL in via
    // VITE_PLANNER_SERVER_URL so a logged-in user never has to paste it.
    // localStorage still wins so power users / local dev can override.
    try {
      const stored = localStorage.getItem(SERVER_KEY);
      if (stored) return stored;
      return import.meta.env.VITE_PLANNER_SERVER_URL ?? '';
    } catch {
      return import.meta.env.VITE_PLANNER_SERVER_URL ?? '';
    }
  },
  setServerUrl(url: string): void {
    const trimmed = url.trim().replace(/\/+$/, '');
    if (trimmed) localStorage.setItem(SERVER_KEY, trimmed);
    else localStorage.removeItem(SERVER_KEY);
  },
  getSupabaseUrl(): string {
    try {
      return localStorage.getItem(SUPABASE_URL_KEY) ?? import.meta.env.VITE_SUPABASE_URL ?? '';
    } catch {
      return import.meta.env.VITE_SUPABASE_URL ?? '';
    }
  },
  getSupabaseAnonKey(): string {
    try {
      return localStorage.getItem(SUPABASE_ANON_KEY) ?? import.meta.env.VITE_SUPABASE_ANON_KEY ?? '';
    } catch {
      return import.meta.env.VITE_SUPABASE_ANON_KEY ?? '';
    }
  },
  setSupabaseConfig(url: string, anonKey: string): void {
    const trimmedUrl = url.trim().replace(/\/+$/, '');
    const trimmedKey = anonKey.trim();
    if (trimmedUrl) localStorage.setItem(SUPABASE_URL_KEY, trimmedUrl);
    else localStorage.removeItem(SUPABASE_URL_KEY);
    if (trimmedKey) localStorage.setItem(SUPABASE_ANON_KEY, trimmedKey);
    else localStorage.removeItem(SUPABASE_ANON_KEY);
    resetSupabaseClient();
  },
  isCloudConfigured(): boolean {
    return Boolean(connection.getSupabaseUrl() && connection.getSupabaseAnonKey());
  },
  // "Remember me" picks the storage Supabase uses for the session token.
  // Checked → localStorage (default; survives browser restart).
  // Unchecked → sessionStorage (cleared when the tab/browser closes).
  // The flag itself is always kept in localStorage so the choice persists.
  getRememberMe(): boolean {
    try {
      const raw = localStorage.getItem(REMEMBER_ME_KEY);
      // Default to true — matches the long-standing Supabase behavior so
      // existing users don't suddenly get logged out on the next refresh.
      if (raw === null) return true;
      return raw !== 'false';
    } catch {
      return true;
    }
  },
  getCoachApiKey(): string {
    try {
      return localStorage.getItem(COACH_API_KEY) ?? '';
    } catch {
      return '';
    }
  },
  setCoachApiKey(key: string): void {
    const trimmed = key.trim();
    try {
      if (trimmed) localStorage.setItem(COACH_API_KEY, trimmed);
      else localStorage.removeItem(COACH_API_KEY);
    } catch {
      // localStorage may be unavailable; fall back to "no key" silently.
    }
  },
  setRememberMe(remember: boolean): void {
    try {
      localStorage.setItem(REMEMBER_ME_KEY, remember ? 'true' : 'false');
    } catch {
      // localStorage may be unavailable (private mode); ignore.
    }
    // Storage changed → next getSupabase() must build a fresh client.
    resetSupabaseClient();
  },
  isConfigured(): boolean {
    if (connection.getBackendMode() === 'cloud') return connection.isCloudConfigured();
    return connection.getToken().length > 0;
  },
  // Returns whether a session was created. If false, the project requires
  // email confirmation and the user has been emailed a verification link.
  async signUp(email: string, password: string): Promise<{ requiresEmailConfirmation: boolean }> {
    const { data, error } = await getSupabase().auth.signUp({ email, password });
    if (error) throw new PlannerRequestError(400, error.message, error);
    // Pin backend mode so a stray MCP key in TOKEN_KEY can't trick the
    // auto-detect into thinking this is a legacy local-token install.
    if (data.session) connection.setBackendMode('cloud');
    return { requiresEmailConfirmation: !data.session };
  },
  async resetPassword(email: string): Promise<void> {
    const redirectTo = typeof window !== 'undefined' ? `${window.location.origin}${window.location.pathname}` : undefined;
    const { error } = await getSupabase().auth.resetPasswordForEmail(email, { redirectTo });
    if (error) throw new PlannerRequestError(400, error.message, error);
  },
  async updatePassword(password: string): Promise<void> {
    const { error } = await getSupabase().auth.updateUser({ password });
    if (error) throw new PlannerRequestError(400, error.message, error);
  },
  async signIn(email: string, password: string): Promise<void> {
    const { error } = await getSupabase().auth.signInWithPassword({ email, password });
    if (error) throw new PlannerRequestError(401, error.message, error);
    connection.setBackendMode('cloud');
  },
  // Kicks off the Supabase Google OAuth flow. The browser is redirected to
  // Google's consent screen; on success Supabase brings the user back to the
  // current page with a session in the URL hash, which the supabase-js client
  // picks up automatically on the next load.
  async signInWithGoogle(): Promise<void> {
    const redirectTo =
      typeof window !== 'undefined' ? `${window.location.origin}${window.location.pathname}` : undefined;
    // Pin backend mode *before* the redirect — by the time Supabase brings
    // the browser back, this localStorage write needs to already be in
    // place so the post-redirect refresh routes through cloudRequest.
    connection.setBackendMode('cloud');
    const { error } = await getSupabase().auth.signInWithOAuth({
      provider: 'google',
      options: redirectTo ? { redirectTo } : undefined,
    });
    if (error) throw new PlannerRequestError(400, error.message, error);
  },
  async signOut(): Promise<void> {
    const { error } = await getSupabase().auth.signOut();
    if (error) throw new PlannerRequestError(400, error.message, error);
  },
  async getCloudUser(): Promise<User | null> {
    if (!connection.isCloudConfigured()) return null;
    const { data, error } = await getSupabase().auth.getUser();
    if (error) return null;
    return data.user;
  },
  async testCloudConnection(url: string, anonKey: string): Promise<void> {
    connection.setSupabaseConfig(url, anonKey);
    const client = getSupabase();
    const { error } = await client.auth.getSession();
    if (error) throw new PlannerRequestError(400, error.message, error);
  },
  async testConnection(serverUrl: string, token: string): Promise<void> {
    const base = serverUrl.trim().replace(/\/+$/, '');
    const url = `${base}/api/workspaces`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 401) {
      throw new PlannerRequestError(401, 'Server rejected the token. Double-check you copied the whole thing.');
    }
    if (!res.ok) {
      throw new PlannerRequestError(res.status, `Server responded with ${res.status}.`);
    }
  },
  // Loopback bootstrap: ask the server for its token without auth. Only works
  // when the browser and the server are on the same machine (the server
  // checks req.ip against the loopback set). Used for the first-run "just
  // work" experience so users don't have to copy/paste a token from a
  // terminal. Returns true if a token was successfully picked up and saved.
  async bootstrap(): Promise<boolean> {
    const base = connection.getServerUrl().trim().replace(/\/+$/, '');
    const url = `${base}/api/bootstrap`;
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) return false;
      const data = (await res.json()) as { token?: unknown };
      if (typeof data.token === 'string' && data.token.length > 0) {
        connection.setToken(data.token);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  },
};

// ---------------------------------------------------------------------------
// Low-level HTTP
// ---------------------------------------------------------------------------

const FOCUS_CAP = 3;
const DEFAULT_WORKSPACE_NAME = 'My planner';

const defaultSettings: Settings = {
  staleDays: 7,
  waitingQuietDays: 3,
  reviewDay: 5,
  theme: 'dark',
  defaultReminderOffsets: [30, 5],
};

let supabaseClient: SupabaseClient | null = null;
let supabaseClientKey = '';
// Cache the resolved User object across API calls. Without this, every single
// itemApi/settingsApi/workspaceApi call hit auth.getUser() — a network
// roundtrip to Supabase /auth/v1/user — before the actual query, adding
// hundreds of ms of latency to every request. The session JWT in localStorage
// already contains the user; we only need to validate it once per page load.
let cachedUser: User | null = null;

function resetSupabaseClient(): void {
  supabaseClient = null;
  supabaseClientKey = '';
  cachedUser = null;
  // Clear request-level dedup caches so a fresh client doesn't get a stale
  // user's data from in-flight maps.
  itemsInFlight.clear();
  settingsInFlight.clear();
  workspacesInFlight.clear();
  bootstrappedUsers.clear();
  bootstrapInFlight.clear();
}

function getSupabase(): SupabaseClient {
  const url = connection.getSupabaseUrl();
  const anonKey = connection.getSupabaseAnonKey();
  if (!url || !anonKey) {
    throw new PlannerAuthRequiredError('Supabase URL and anon key are required for cloud mode.');
  }
  const remember = connection.getRememberMe();
  const cacheKey = `${url}\n${anonKey}\n${remember ? 'persist' : 'session'}`;
  if (!supabaseClient || supabaseClientKey !== cacheKey) {
    // sessionStorage clears when the tab/browser closes — that's the
    // "Remember me unchecked" behavior. Falls back to localStorage if
    // sessionStorage is unavailable.
    const storage =
      typeof window !== 'undefined' && !remember && window.sessionStorage
        ? window.sessionStorage
        : undefined; // undefined → supabase-js default (localStorage)
    supabaseClient = createClient(url, anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        ...(storage ? { storage } : {}),
      },
    });
    supabaseClientKey = cacheKey;
    // Invalidate the user cache on any auth event (sign-in, sign-out, token
    // refresh) so the next requireCloudContext() picks up the new user.
    supabaseClient.auth.onAuthStateChange((_event, session) => {
      cachedUser = session?.user ?? null;
    });
  }
  return supabaseClient;
}

type CloudContext = {
  db: SupabaseClient;
  user: User;
};

function nowIso() {
  return new Date().toISOString();
}

function daysAgoMs(days: number) {
  return Date.now() - days * 24 * 60 * 60 * 1000;
}

function inFuture(iso?: string) {
  return iso ? new Date(iso).getTime() > Date.now() : false;
}

function endOfToday() {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  return d.getTime();
}

function dropUndefined<T extends Record<string, unknown>>(obj: T): T {
  return Object.fromEntries(Object.entries(obj).filter(([, value]) => value !== undefined)) as T;
}

async function requireCloudContext(): Promise<CloudContext> {
  const db = getSupabase();
  // Fast path: we've already resolved the user this page load. Every
  // subsequent API call reuses it instead of round-tripping to /auth/v1/user.
  if (cachedUser) return { db, user: cachedUser };
  // First call of the page: read the session from local storage (no
  // network). The JWT inside is sent on every PostgREST request anyway, so
  // if it's actually expired the request will 401 and we'll surface that.
  // We only fall back to a network getUser() if the session is missing.
  const sessionRes = await db.auth.getSession();
  const sessionUser = sessionRes.data.session?.user;
  if (sessionUser) {
    cachedUser = sessionUser;
    return { db, user: sessionUser };
  }
  const { data, error } = await db.auth.getUser();
  if (error || !data.user) {
    throw new PlannerAuthRequiredError('Sign in to your cloud planner.');
  }
  cachedUser = data.user;
  return { db, user: data.user };
}

// Once we've confirmed a workspace exists for this user, we don't need to
// run the bootstrap check again for the rest of this page session.
const bootstrappedUsers = new Set<string>();
const bootstrapInFlight = new Map<string, Promise<void>>();
async function ensureCloudBootstrap(ctx: CloudContext): Promise<void> {
  const userId = ctx.user.id;
  if (bootstrappedUsers.has(userId)) return;
  const existing = bootstrapInFlight.get(userId);
  if (existing) return existing;
  const promise = ensureCloudBootstrapImpl(ctx);
  bootstrapInFlight.set(userId, promise);
  try {
    await promise;
    bootstrappedUsers.add(userId);
  } finally {
    bootstrapInFlight.delete(userId);
  }
}

async function ensureCloudBootstrapImpl(ctx: CloudContext): Promise<void> {
  const userId = ctx.user.id;
  // First check whether the on_auth_user_created trigger (or a previous
  // session) has already provisioned a workspace for this user.
  const existing = await ctx.db.from('workspaces').select('id').eq('user_id', userId).limit(1);
  if (existing.error) {
    // A 401-ish error here usually means the JWT in localStorage is stale.
    // Refresh the session once and retry — getUser() in requireCloudContext
    // doesn't itself rotate the access token.
    if (isAuthRecoverable(existing.error)) {
      await ctx.db.auth.refreshSession().catch(() => undefined);
      const retry = await ctx.db.from('workspaces').select('id').eq('user_id', userId).limit(1);
      if (retry.error) throw cloudError(retry.error);
      if (retry.data?.length) return;
    } else {
      throw cloudError(existing.error);
    }
  } else if (existing.data?.length) {
    return;
  }

  // No workspace yet — try to create one. If the trigger fired
  // concurrently (race with first sign-in) the unique key on workspaces
  // would prevent duplicates; if the insert is rejected we fall back to a
  // re-check before declaring failure.
  const workspaceId = crypto.randomUUID();
  const createdAt = nowIso();
  const insertResult = await ctx.db.from('workspaces').insert({
    id: workspaceId,
    user_id: userId,
    name: DEFAULT_WORKSPACE_NAME,
    order_index: 0,
    created_at: createdAt,
  });
  if (insertResult.error) {
    // The DB-side handle_new_user() trigger may have already created a row
    // under a different id. If a workspace exists now, treat the original
    // RLS / unique-violation error as benign.
    const recheck = await ctx.db.from('workspaces').select('id').eq('user_id', userId).limit(1);
    if (!recheck.error && recheck.data?.length) {
      // Trigger handled it. Settings should also exist; nothing left to do.
      return;
    }
    throw cloudError(insertResult.error);
  }
  const settingsResult = await ctx.db.from('settings').upsert({
    user_id: userId,
    key: 'main',
    value: { ...defaultSettings, activeWorkspaceId: workspaceId },
  });
  if (settingsResult.error) throw cloudError(settingsResult.error);
}

function isAuthRecoverable(error: { code?: string; message?: string }): boolean {
  const code = error.code ?? '';
  const msg = error.message ?? '';
  return code === 'PGRST301' || code === '401' || /JWT|jwt|token/i.test(msg);
}

function cloudError(error: { message?: string; code?: string; details?: string }): PlannerRequestError {
  return new PlannerRequestError(400, error.message ?? 'Supabase request failed.', error);
}

function notFound(message: string): PlannerRequestError {
  return new PlannerRequestError(404, message);
}

function toWorkspace(row: Record<string, any>): Workspace {
  return dropUndefined({
    id: row.id,
    name: row.name,
    order: row.order_index ?? 0,
    createdAt: row.created_at,
    gmailClientId: row.gmail_client_id ?? undefined,
    gmailTrackingLabel: row.gmail_tracking_label ?? undefined,
  });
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

function toItem(row: Record<string, any>): Item {
  return dropUndefined({
    id: row.id,
    kind: row.kind,
    title: row.title,
    nextAction: row.next_action ?? undefined,
    notes: row.notes ?? '',
    status: row.status,
    people: row.people ?? [],
    tags: row.tags ?? [],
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
    quadrant: row.quadrant ?? undefined,
    workspaceId: row.workspace_id ?? undefined,
    roadblocks: row.roadblocks ?? undefined,
    steps: row.steps ?? undefined,
    color: row.color ?? undefined,
    importanceScore: row.importance_score ?? undefined,
    difficultyScore: row.difficulty_score ?? undefined,
  });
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

function toEmail(row: Record<string, any>): EmailThread {
  return dropUndefined({
    id: row.id,
    subject: row.subject,
    from: row.from_addr,
    snippet: row.snippet,
    date: row.date,
    labelIds: row.label_ids ?? [],
    workspaceId: row.workspace_id ?? undefined,
  });
}

function emailToRow(email: EmailThread, userId: string, workspaceId: string) {
  return dropUndefined({
    id: email.id,
    user_id: userId,
    subject: email.subject,
    from_addr: email.from,
    snippet: email.snippet,
    date: email.date,
    label_ids: email.labelIds ?? [],
    workspace_id: email.workspaceId ?? workspaceId,
  });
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
  });
}

function toBoardList(row: Record<string, any>): BoardList {
  return dropUndefined({
    id: row.id,
    boardId: row.board_id,
    name: row.name,
    position: row.position,
    width: row.width ?? undefined,
    createdAt: row.created_at,
  });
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
    checklist: row.checklist ?? undefined,
    linkedItemId: row.linked_item_id ?? undefined,
    roadblocks: row.roadblocks ?? undefined,
    importanceScore: row.importance_score ?? undefined,
    difficultyScore: row.difficulty_score ?? undefined,
    createdAt: row.created_at,
    lastTouchedAt: row.last_touched_at,
    completedAt: row.completed_at ?? undefined,
  });
}

type ReqOpts = {
  method?: string;
  body?: unknown;
  query?: Record<string, string | undefined>;
};

// Concurrent callers share the same fetch. The Today view used to trigger
// 3+ parallel reads of the same settings row.
const settingsInFlight = new Map<string, Promise<Settings>>();
async function getCloudSettings(ctx: CloudContext): Promise<Settings> {
  const key = ctx.user.id;
  const existing = settingsInFlight.get(key);
  if (existing) return existing;
  const promise = (async () => {
    await ensureCloudBootstrap(ctx);
    const { data, error } = await ctx.db
      .from('settings')
      .select('value')
      .eq('user_id', ctx.user.id)
      .eq('key', 'main')
      .maybeSingle();
    if (error) throw cloudError(error);
    const next = { ...defaultSettings, ...((data?.value as Partial<Settings> | null) ?? {}) };
    if (!next.activeWorkspaceId) {
      const workspaces = await listCloudWorkspaces(ctx);
      next.activeWorkspaceId = workspaces[0]?.id;
      await writeCloudSettings(ctx, next);
    }
    return next;
  })();
  settingsInFlight.set(key, promise);
  void promise.finally(() => settingsInFlight.delete(key));
  return promise;
}

async function writeCloudSettings(ctx: CloudContext, settings: Settings): Promise<Settings> {
  const next = { ...defaultSettings, ...settings };
  const { error } = await ctx.db.from('settings').upsert({
    user_id: ctx.user.id,
    key: 'main',
    value: next,
  });
  if (error) throw cloudError(error);
  return next;
}

const workspacesInFlight = new Map<string, Promise<Workspace[]>>();
async function listCloudWorkspaces(ctx: CloudContext): Promise<Workspace[]> {
  const key = ctx.user.id;
  const existing = workspacesInFlight.get(key);
  if (existing) return existing;
  const promise = (async () => {
    await ensureCloudBootstrap(ctx);
    const { data, error } = await ctx.db
      .from('workspaces')
      .select('*')
      .eq('user_id', ctx.user.id)
      .order('order_index', { ascending: true })
      .order('created_at', { ascending: true });
    if (error) throw cloudError(error);
    return (data ?? []).map(toWorkspace);
  })();
  workspacesInFlight.set(key, promise);
  void promise.finally(() => workspacesInFlight.delete(key));
  return promise;
}

async function getCloudActiveWorkspaceId(ctx: CloudContext): Promise<string> {
  const settings = await getCloudSettings(ctx);
  if (settings.activeWorkspaceId) return settings.activeWorkspaceId;
  const first = (await listCloudWorkspaces(ctx))[0];
  if (!first) throw notFound('No cloud planner exists yet.');
  return first.id;
}

// Concurrent calls to listCloudItems share a single fetch. The Today view
// alone fires /api/focus, /api/today, and /api/items in parallel — each
// triggered its own "select * from items" round-trip before this. With dedup
// they all wait on the same promise.
const itemsInFlight = new Map<string, Promise<Item[]>>();
async function listCloudItems(ctx: CloudContext, workspaceId?: string): Promise<Item[]> {
  const wsId = workspaceId ?? (await getCloudActiveWorkspaceId(ctx));
  const key = `${ctx.user.id}:${wsId}`;
  const existing = itemsInFlight.get(key);
  if (existing) return existing;
  const promise = (async () => {
    const { data, error } = await ctx.db
      .from('items')
      .select('*')
      .eq('user_id', ctx.user.id)
      .eq('workspace_id', wsId);
    if (error) throw cloudError(error);
    return (data ?? []).map(toItem);
  })();
  itemsInFlight.set(key, promise);
  void promise.finally(() => itemsInFlight.delete(key));
  return promise;
}

async function getCloudItem(ctx: CloudContext, id: string): Promise<Item> {
  const { data, error } = await ctx.db
    .from('items')
    .select('*')
    .eq('user_id', ctx.user.id)
    .eq('id', id)
    .maybeSingle();
  if (error) throw cloudError(error);
  if (!data) throw notFound('Item not found');
  return toItem(data);
}

async function upsertCloudItem(ctx: CloudContext, item: Item, touch = true): Promise<Item> {
  const wsId = item.workspaceId ?? (await getCloudActiveWorkspaceId(ctx));
  const next: Item = {
    ...item,
    workspaceId: wsId,
    notes: item.notes ?? '',
    people: item.people ?? [],
    tags: item.tags ?? [],
    lastTouchedAt: touch ? nowIso() : item.lastTouchedAt,
  };
  const { data, error } = await ctx.db
    .from('items')
    .upsert(itemToRow(next, ctx.user.id))
    .select('*')
    .single();
  if (error) throw cloudError(error);
  return toItem(data);
}

async function createCloudItem(
  ctx: CloudContext,
  partial: Pick<Item, 'title' | 'kind'> & Partial<Item>,
): Promise<Item> {
  const createdAt = nowIso();
  const item: Item = {
    id: partial.id ?? crypto.randomUUID(),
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
    workspaceId: partial.workspaceId ?? (await getCloudActiveWorkspaceId(ctx)),
    createdAt: partial.createdAt ?? createdAt,
    lastTouchedAt: partial.lastTouchedAt ?? createdAt,
  };
  return upsertCloudItem(ctx, item, false);
}

async function cloudRequest<T>(path: string, opts: ReqOpts = {}): Promise<T> {
  const ctx = await requireCloudContext();
  const method = opts.method ?? 'GET';
  const body = (opts.body ?? {}) as Record<string, any>;

  if (path === '/api/workspaces' && method === 'GET') {
    const workspaces = await listCloudWorkspaces(ctx);
    const activeId = await getCloudActiveWorkspaceId(ctx);
    return { workspaces, activeId } as T;
  }
  if (path === '/api/workspaces' && method === 'POST') {
    const workspaces = await listCloudWorkspaces(ctx);
    const workspace: Workspace = {
      id: crypto.randomUUID(),
      name: String(body.name ?? 'New planner'),
      order: workspaces.length ? Math.max(...workspaces.map((w) => w.order)) + 1 : 0,
      createdAt: nowIso(),
    };
    const { data, error } = await ctx.db
      .from('workspaces')
      .insert(workspaceToRow(workspace, ctx.user.id))
      .select('*')
      .single();
    if (error) throw cloudError(error);
    return { workspace: toWorkspace(data) } as T;
  }
  if (path === '/api/workspaces/active' && method === 'PUT') {
    const settings = await getCloudSettings(ctx);
    const next = await writeCloudSettings(ctx, { ...settings, activeWorkspaceId: String(body.id) });
    return { ok: true, activeId: next.activeWorkspaceId } as T;
  }
  const workspaceMatch = path.match(/^\/api\/workspaces\/([^/]+)$/);
  if (workspaceMatch && method === 'PATCH') {
    const id = decodeURIComponent(workspaceMatch[1]);
    const patch = dropUndefined({
      name: body.name,
      gmail_client_id: body.gmailClientId,
      gmail_tracking_label: body.gmailTrackingLabel,
    });
    const { data, error } = await ctx.db
      .from('workspaces')
      .update(patch)
      .eq('user_id', ctx.user.id)
      .eq('id', id)
      .select('*')
      .maybeSingle();
    if (error) throw cloudError(error);
    if (!data) throw notFound('Workspace not found');
    return { workspace: toWorkspace(data) } as T;
  }
  if (workspaceMatch && method === 'DELETE') {
    const id = decodeURIComponent(workspaceMatch[1]);
    const workspaces = await listCloudWorkspaces(ctx);
    if (workspaces.length <= 1) return { ok: true } as T;
    const { error } = await ctx.db.from('workspaces').delete().eq('user_id', ctx.user.id).eq('id', id);
    if (error) throw cloudError(error);
    const settings = await getCloudSettings(ctx);
    if (settings.activeWorkspaceId === id) {
      const next = (await listCloudWorkspaces(ctx))[0];
      if (next) await writeCloudSettings(ctx, { ...settings, activeWorkspaceId: next.id });
    }
    return { ok: true } as T;
  }

  if (path === '/api/items' && method === 'GET') {
    return { items: await listCloudItems(ctx, opts.query?.workspaceId) } as T;
  }
  if (path === '/api/items' && method === 'POST') {
    return { item: await createCloudItem(ctx, body as Pick<Item, 'title' | 'kind'> & Partial<Item>) } as T;
  }
  const itemMatch = path.match(/^\/api\/items\/([^/]+)$/);
  if (itemMatch && method === 'GET') {
    return { item: await getCloudItem(ctx, decodeURIComponent(itemMatch[1])) } as T;
  }
  if (itemMatch && method === 'PATCH') {
    const existing = await getCloudItem(ctx, decodeURIComponent(itemMatch[1]));
    return { item: await upsertCloudItem(ctx, { ...existing, ...(body as Partial<Item>), id: existing.id }, opts.query?.touch !== 'false') } as T;
  }
  if (itemMatch && method === 'DELETE') {
    const { error } = await ctx.db.from('items').delete().eq('user_id', ctx.user.id).eq('id', decodeURIComponent(itemMatch[1]));
    if (error) throw cloudError(error);
    return { ok: true } as T;
  }

  const itemActionMatch = path.match(/^\/api\/items\/([^/]+)\/([^/]+)$/);
  if (itemActionMatch) {
    const id = decodeURIComponent(itemActionMatch[1]);
    const action = itemActionMatch[2];
    const item = await getCloudItem(ctx, id);
    if (action === 'status' && method === 'POST') {
      item.status = body.status as ItemStatus;
      item.lastTouchedAt = nowIso();
      if (item.status === 'waiting' && !item.waitingSince) item.waitingSince = nowIso();
      if (item.status !== 'waiting') item.waitingSince = undefined;
      if (item.status === 'done') {
        item.completedAt = nowIso();
        item.pinned = false;
      } else {
        item.completedAt = undefined;
      }
      return { item: await upsertCloudItem(ctx, item, false) } as T;
    }
    if (action === 'append-note' && method === 'POST') {
      const note = String(body.note ?? '').trim();
      if (!note) return { item } as T;
      const prefix = item.notes ? `${item.notes}\n\n` : '';
      item.notes = `${prefix}- ${new Date().toLocaleString()}: ${note}`;
      item.lastTouchedAt = nowIso();
      return { item: await upsertCloudItem(ctx, item, false) } as T;
    }
    if (action === 'pin' && method === 'POST') {
      const pinned = Boolean(body.pinned);
      if (pinned) {
        const existing = (await listCloudItems(ctx, item.workspaceId))
          .filter((it) => it.pinned && it.id !== id && it.status !== 'done')
          .sort((a, b) => (a.focusOrder ?? 0) - (b.focusOrder ?? 0));
        if (existing.length >= FOCUS_CAP) return { item } as T;
        item.pinned = true;
        item.focusOrder = existing.length ? Math.max(...existing.map((it) => it.focusOrder ?? 0)) + 1 : 0;
      } else {
        item.pinned = false;
        item.focusOrder = undefined;
      }
      item.lastTouchedAt = nowIso();
      return { item: await upsertCloudItem(ctx, item, false) } as T;
    }
    if (action === 'quadrant' && method === 'POST') {
      item.quadrant = (body.quadrant as Quadrant | null) ?? undefined;
      return { item: await upsertCloudItem(ctx, { ...item, lastTouchedAt: nowIso() }, false) } as T;
    }
    if (action === 'color' && method === 'POST') {
      item.color = body.color ? String(body.color) : undefined;
      return { item: await upsertCloudItem(ctx, { ...item, lastTouchedAt: nowIso() }, false) } as T;
    }
    if (action === 'reorder-focus' && method === 'POST') {
      const focus = (await listCloudItems(ctx, item.workspaceId))
        .filter((it) => it.pinned && it.status !== 'done')
        .sort((a, b) => (a.focusOrder ?? 0) - (b.focusOrder ?? 0))
        .slice(0, FOCUS_CAP);
      const index = focus.findIndex((it) => it.id === id);
      const target = index + Number(body.direction);
      if (index >= 0 && target >= 0 && target < focus.length) {
        const a = focus[index];
        const b = focus[target];
        await upsertCloudItem(ctx, { ...a, focusOrder: b.focusOrder ?? 0 }, false);
        await upsertCloudItem(ctx, { ...b, focusOrder: a.focusOrder ?? 0 }, false);
      }
      const nextFocus = (await listCloudItems(ctx, item.workspaceId))
        .filter((it) => it.pinned && it.status !== 'done')
        .sort((a, b) => (a.focusOrder ?? 0) - (b.focusOrder ?? 0))
        .slice(0, FOCUS_CAP);
      return { focus: nextFocus } as T;
    }
  }

  if (path === '/api/today' && method === 'GET') {
    const items = await listCloudItems(ctx);
    const settings = await getCloudSettings(ctx);
    const staleBoundary = daysAgoMs(settings.staleDays);
    const waitingBoundary = daysAgoMs(settings.waitingQuietDays);
    const activeItems = items.filter((it) => it.status !== 'done' && it.kind !== 'inbox');
    return {
      buckets: {
        overdue: activeItems
          .filter((it) => it.dueDate && new Date(it.dueDate).getTime() < endOfToday())
          .sort((a, b) => new Date(a.dueDate ?? 0).getTime() - new Date(b.dueDate ?? 0).getTime()),
        stale: activeItems
          .filter((it) => it.status === 'active' && !inFuture(it.snoozeUntil) && new Date(it.lastTouchedAt).getTime() < staleBoundary)
          .sort((a, b) => new Date(a.lastTouchedAt).getTime() - new Date(b.lastTouchedAt).getTime()),
        waitingQuiet: activeItems
          .filter((it) => it.status === 'waiting' && it.waitingSince && new Date(it.waitingSince).getTime() < waitingBoundary)
          .sort((a, b) => new Date(a.waitingSince ?? '').getTime() - new Date(b.waitingSince ?? '').getTime()),
      },
    } as T;
  }
  if (path === '/api/focus' && method === 'GET') {
    const focus = (await listCloudItems(ctx))
      .filter((it) => it.pinned && it.status !== 'done')
      .sort((a, b) => (a.focusOrder ?? 0) - (b.focusOrder ?? 0))
      .slice(0, FOCUS_CAP);
    return { focus } as T;
  }
  if (path === '/api/stale-for-review' && method === 'GET') {
    const settings = await getCloudSettings(ctx);
    const staleBoundary = daysAgoMs(settings.staleDays);
    const items = (await listCloudItems(ctx))
      .filter((it) => it.status === 'active' && new Date(it.lastTouchedAt).getTime() < staleBoundary)
      .sort((a, b) => new Date(a.lastTouchedAt).getTime() - new Date(b.lastTouchedAt).getTime());
    return { items } as T;
  }
  if (path === '/api/completed-since' && method === 'GET') {
    const since = new Date(opts.query?.since ?? 0).getTime();
    const items = (await listCloudItems(ctx))
      .filter((it) => it.status === 'done' && it.completedAt && new Date(it.completedAt).getTime() >= since)
      .sort((a, b) => new Date(b.completedAt ?? '').getTime() - new Date(a.completedAt ?? '').getTime());
    return { items } as T;
  }

  if (path === '/api/emails' && method === 'GET') {
    const wsId = await getCloudActiveWorkspaceId(ctx);
    const { data, error } = await ctx.db.from('email_threads').select('*').eq('user_id', ctx.user.id).eq('workspace_id', wsId);
    if (error) throw cloudError(error);
    return { emails: (data ?? []).map(toEmail) } as T;
  }
  if (path === '/api/emails/bulk' && method === 'POST') {
    const threads = (body.threads ?? []) as EmailThread[];
    if (!threads.length) return { ok: true } as T;
    const wsId = await getCloudActiveWorkspaceId(ctx);
    const { error } = await ctx.db.from('email_threads').upsert(threads.map((thread) => emailToRow(thread, ctx.user.id, wsId)));
    if (error) throw cloudError(error);
    return { ok: true } as T;
  }

  if (path === '/api/settings' && method === 'GET') return { settings: await getCloudSettings(ctx) } as T;
  if (path === '/api/settings' && method === 'PATCH') {
    const settings = await getCloudSettings(ctx);
    return { settings: await writeCloudSettings(ctx, { ...settings, ...(body as Partial<Settings>) }) } as T;
  }

  if (path === '/api/export' && method === 'GET') {
    const wsIds = (await listCloudWorkspaces(ctx)).map((w) => w.id);
    const { data: emails, error: emailError } = await ctx.db.from('email_threads').select('*').eq('user_id', ctx.user.id);
    if (emailError) throw cloudError(emailError);
    return {
      exportedAt: nowIso(),
      items: wsIds.length ? (await ctx.db.from('items').select('*').eq('user_id', ctx.user.id)).data?.map(toItem) ?? [] : [],
      emails: (emails ?? []).map(toEmail),
      settings: await getCloudSettings(ctx),
      workspaces: await listCloudWorkspaces(ctx),
    } as T;
  }
  if (path === '/api/import' && method === 'POST') {
    const mode = (body.mode ?? 'replace') as 'replace' | 'merge';
    if (mode === 'replace') {
      await ctx.db.from('board_cards').delete().eq('user_id', ctx.user.id).neq('id', '');
      await ctx.db.from('board_lists').delete().eq('user_id', ctx.user.id).neq('id', '');
      await ctx.db.from('boards').delete().eq('user_id', ctx.user.id).neq('id', '');
      await ctx.db.from('items').delete().eq('user_id', ctx.user.id).neq('id', '');
      await ctx.db.from('email_threads').delete().eq('user_id', ctx.user.id).neq('id', '');
      await ctx.db.from('workspaces').delete().eq('user_id', ctx.user.id).neq('id', '');
    }
    let workspaces = ((body.workspaces ?? []) as Workspace[]);
    if (mode === 'replace' && !workspaces.length) {
      workspaces = [{ id: crypto.randomUUID(), name: DEFAULT_WORKSPACE_NAME, order: 0, createdAt: nowIso() }];
    }
    if (workspaces.length) {
      const { error } = await ctx.db.from('workspaces').upsert(workspaces.map((ws) => workspaceToRow(ws, ctx.user.id)));
      if (error) throw cloudError(error);
    }
    const defaultWsId = workspaces[0]?.id ?? (await getCloudActiveWorkspaceId(ctx));
    const items = ((body.items ?? []) as Item[]).map((item) => itemToRow({ ...item, workspaceId: item.workspaceId ?? defaultWsId }, ctx.user.id));
    if (items.length) {
      const { error } = await ctx.db.from('items').upsert(items);
      if (error) throw cloudError(error);
    }
    const emails = ((body.emails ?? []) as EmailThread[]).map((email) => emailToRow(email, ctx.user.id, email.workspaceId ?? defaultWsId));
    if (emails.length) {
      const { error } = await ctx.db.from('email_threads').upsert(emails);
      if (error) throw cloudError(error);
    }
    if (mode === 'replace') {
      await writeCloudSettings(ctx, { ...defaultSettings, ...((body.settings ?? {}) as Partial<Settings>), activeWorkspaceId: defaultWsId });
    }
    return { ok: true, mode, items: items.length, workspaces: workspaces.length, emails: emails.length } as T;
  }

  if (path === '/api/mcp/info' && method === 'GET') {
    return { mcpPath: '/mcp', transport: 'streamable-http', serverName: 'planner-dashboard-cloud', tools: [], toolCount: 0 } as T;
  }
  if (path === '/api/mcp/activity' && method === 'GET') return { entries: [], recentCount: 0 } as T;
  if (path === '/api/healthz' && method === 'GET') return { ok: true } as T;

  return cloudBoardRequest<T>(ctx, path, opts);
}

async function listCloudBoards(ctx: CloudContext, workspaceId?: string): Promise<Board[]> {
  const wsId = workspaceId ?? (await getCloudActiveWorkspaceId(ctx));
  const { data, error } = await ctx.db
    .from('boards')
    .select('*')
    .eq('user_id', ctx.user.id)
    .eq('workspace_id', wsId)
    .order('order_index', { ascending: true })
    .order('created_at', { ascending: true });
  if (error) throw cloudError(error);
  return (data ?? []).map(toBoard);
}

async function getCloudBoard(ctx: CloudContext, id: string): Promise<Board> {
  const { data, error } = await ctx.db.from('boards').select('*').eq('user_id', ctx.user.id).eq('id', id).maybeSingle();
  if (error) throw cloudError(error);
  if (!data) throw notFound('Board not found');
  return toBoard(data);
}

async function cloudBoardRequest<T>(ctx: CloudContext, path: string, opts: ReqOpts): Promise<T> {
  const method = opts.method ?? 'GET';
  const body = (opts.body ?? {}) as Record<string, any>;

  if (path === '/api/boards' && method === 'GET') return { boards: await listCloudBoards(ctx, opts.query?.workspaceId) } as T;
  if (path === '/api/boards' && method === 'POST') {
    const boards = await listCloudBoards(ctx);
    const createdAt = nowIso();
    const board = {
      id: crypto.randomUUID(),
      user_id: ctx.user.id,
      workspace_id: await getCloudActiveWorkspaceId(ctx),
      name: String(body.name),
      description: body.description,
      order_index: boards.length ? Math.max(...boards.map((b) => b.order)) + 1 : 0,
      show_position_numbers: body.showPositionNumbers ?? true,
      created_at: createdAt,
    };
    const { data, error } = await ctx.db.from('boards').insert(dropUndefined(board)).select('*').single();
    if (error) throw cloudError(error);
    return { board: toBoard(data) } as T;
  }
  if (path === '/api/board-cards' && method === 'GET') {
    const boards = await listCloudBoards(ctx);
    if (!boards.length) return { cards: [] } as T;
    const { data, error } = await ctx.db.from('board_cards').select('*').eq('user_id', ctx.user.id).in('board_id', boards.map((b) => b.id));
    if (error) throw cloudError(error);
    return { cards: (data ?? []).map(toBoardCard) } as T;
  }

  const boardMatch = path.match(/^\/api\/boards\/([^/]+)$/);
  if (boardMatch && method === 'GET') {
    const id = decodeURIComponent(boardMatch[1]);
    const board = await getCloudBoard(ctx, id);
    const { data: lists, error: listError } = await ctx.db.from('board_lists').select('*').eq('user_id', ctx.user.id).eq('board_id', id).order('position', { ascending: true });
    if (listError) throw cloudError(listError);
    const { data: cards, error: cardError } = await ctx.db.from('board_cards').select('*').eq('user_id', ctx.user.id).eq('board_id', id).order('position', { ascending: true });
    if (cardError) throw cloudError(cardError);
    return { board, lists: (lists ?? []).map(toBoardList), cards: (cards ?? []).map(toBoardCard) } as T;
  }
  if (boardMatch && method === 'PATCH') {
    const patch = dropUndefined({
      name: body.name,
      description: body.description,
      show_position_numbers: body.showPositionNumbers,
      archived_at: body.archivedAt === null ? null : body.archivedAt,
    });
    const { data, error } = await ctx.db.from('boards').update(patch).eq('user_id', ctx.user.id).eq('id', decodeURIComponent(boardMatch[1])).select('*').maybeSingle();
    if (error) throw cloudError(error);
    if (!data) throw notFound('Board not found');
    return { board: toBoard(data) } as T;
  }
  if (boardMatch && method === 'DELETE') {
    const { error } = await ctx.db.from('boards').delete().eq('user_id', ctx.user.id).eq('id', decodeURIComponent(boardMatch[1]));
    if (error) throw cloudError(error);
    return { ok: true } as T;
  }

  const boardActionMatch = path.match(/^\/api\/boards\/([^/]+)\/reorder$/);
  if (boardActionMatch && method === 'POST') {
    const id = decodeURIComponent(boardActionMatch[1]);
    const boards = await listCloudBoards(ctx);
    const index = boards.findIndex((b) => b.id === id);
    const target = index + Number(body.direction);
    if (index >= 0 && target >= 0 && target < boards.length) {
      await ctx.db.from('boards').update({ order_index: boards[target].order }).eq('user_id', ctx.user.id).eq('id', boards[index].id);
      await ctx.db.from('boards').update({ order_index: boards[index].order }).eq('user_id', ctx.user.id).eq('id', boards[target].id);
    }
    return { ok: true } as T;
  }

  const createListMatch = path.match(/^\/api\/boards\/([^/]+)\/lists$/);
  if (createListMatch && method === 'POST') {
    const boardId = decodeURIComponent(createListMatch[1]);
    const { data: lists, error: listError } = await ctx.db.from('board_lists').select('position').eq('user_id', ctx.user.id).eq('board_id', boardId);
    if (listError) throw cloudError(listError);
    const createdAt = nowIso();
    const row = {
      id: crypto.randomUUID(),
      user_id: ctx.user.id,
      board_id: boardId,
      name: String(body.name),
      position: lists?.length ? Math.max(...lists.map((l) => Number(l.position))) + 1 : 0,
      created_at: createdAt,
    };
    const { data, error } = await ctx.db.from('board_lists').insert(row).select('*').single();
    if (error) throw cloudError(error);
    return { list: toBoardList(data) } as T;
  }

  const listMatch = path.match(/^\/api\/lists\/([^/]+)$/);
  if (listMatch && method === 'PATCH') {
    const patch = dropUndefined({ name: body.name, width: body.width === null ? null : body.width });
    const { data, error } = await ctx.db.from('board_lists').update(patch).eq('user_id', ctx.user.id).eq('id', decodeURIComponent(listMatch[1])).select('*').maybeSingle();
    if (error) throw cloudError(error);
    if (!data) throw notFound('List not found');
    return { list: toBoardList(data) } as T;
  }
  if (listMatch && method === 'DELETE') {
    const { error } = await ctx.db.from('board_lists').delete().eq('user_id', ctx.user.id).eq('id', decodeURIComponent(listMatch[1]));
    if (error) throw cloudError(error);
    return { ok: true } as T;
  }
  const listMoveMatch = path.match(/^\/api\/lists\/([^/]+)\/move$/);
  if (listMoveMatch && method === 'POST') {
    const { data, error } = await ctx.db.from('board_lists').update({ position: body.position }).eq('user_id', ctx.user.id).eq('id', decodeURIComponent(listMoveMatch[1])).select('*').maybeSingle();
    if (error) throw cloudError(error);
    if (!data) throw notFound('List not found');
    return { list: toBoardList(data) } as T;
  }

  const createCardMatch = path.match(/^\/api\/lists\/([^/]+)\/cards$/);
  if (createCardMatch && method === 'POST') {
    const listId = decodeURIComponent(createCardMatch[1]);
    const { data: list, error: listError } = await ctx.db.from('board_lists').select('*').eq('user_id', ctx.user.id).eq('id', listId).maybeSingle();
    if (listError) throw cloudError(listError);
    if (!list) throw notFound('List not found');
    const { data: cards, error: cardsError } = await ctx.db.from('board_cards').select('position').eq('user_id', ctx.user.id).eq('list_id', listId);
    if (cardsError) throw cloudError(cardsError);
    const createdAt = nowIso();
    const row = {
      id: crypto.randomUUID(),
      user_id: ctx.user.id,
      board_id: list.board_id,
      list_id: listId,
      title: String(body.title),
      notes: body.notes ?? '',
      position: cards?.length ? Math.max(...cards.map((c) => Number(c.position))) + 1 : 0,
      due_date: body.dueDate,
      checklist: body.checklist,
      linked_item_id: body.linkedItemId,
      created_at: createdAt,
      last_touched_at: createdAt,
    };
    const { data, error } = await ctx.db.from('board_cards').insert(dropUndefined(row)).select('*').single();
    if (error) throw cloudError(error);
    return { card: toBoardCard(data) } as T;
  }

  const cardMatch = path.match(/^\/api\/cards\/([^/]+)$/);
  if (cardMatch && method === 'PATCH') {
    const patch = dropUndefined({
      title: body.title,
      notes: body.notes,
      due_date: body.dueDate === null ? null : body.dueDate,
      checklist: body.checklist === null ? null : body.checklist,
      linked_item_id: body.linkedItemId === null ? null : body.linkedItemId,
      completed_at: body.completedAt === null ? null : body.completedAt,
      roadblocks: body.roadblocks === null ? null : body.roadblocks,
      importance_score: body.importanceScore === null ? null : body.importanceScore,
      difficulty_score: body.difficultyScore === null ? null : body.difficultyScore,
      last_touched_at: nowIso(),
    });
    const { data, error } = await ctx.db.from('board_cards').update(patch).eq('user_id', ctx.user.id).eq('id', decodeURIComponent(cardMatch[1])).select('*').maybeSingle();
    if (error) throw cloudError(error);
    if (!data) throw notFound('Card not found');
    return { card: toBoardCard(data) } as T;
  }
  if (cardMatch && method === 'DELETE') {
    const { error } = await ctx.db.from('board_cards').delete().eq('user_id', ctx.user.id).eq('id', decodeURIComponent(cardMatch[1]));
    if (error) throw cloudError(error);
    return { ok: true } as T;
  }
  const cardMoveMatch = path.match(/^\/api\/cards\/([^/]+)\/move$/);
  if (cardMoveMatch && method === 'POST') {
    const { data: list, error: listError } = await ctx.db.from('board_lists').select('board_id').eq('user_id', ctx.user.id).eq('id', body.listId).maybeSingle();
    if (listError) throw cloudError(listError);
    if (!list) throw notFound('List not found');
    const { data, error } = await ctx.db.from('board_cards').update({ list_id: body.listId, board_id: list.board_id, position: body.position, last_touched_at: nowIso() }).eq('user_id', ctx.user.id).eq('id', decodeURIComponent(cardMoveMatch[1])).select('*').maybeSingle();
    if (error) throw cloudError(error);
    if (!data) throw notFound('Card not found');
    return { card: toBoardCard(data) } as T;
  }
  const cardLinkMatch = path.match(/^\/api\/cards\/([^/]+)\/link-item$/);
  if (cardLinkMatch && method === 'POST') {
    const { data, error } = await ctx.db.from('board_cards').update({ linked_item_id: body.itemId ?? null, last_touched_at: nowIso() }).eq('user_id', ctx.user.id).eq('id', decodeURIComponent(cardLinkMatch[1])).select('*').maybeSingle();
    if (error) throw cloudError(error);
    if (!data) throw notFound('Card not found');
    return { card: toBoardCard(data) } as T;
  }
  const fromItemMatch = path.match(/^\/api\/lists\/([^/]+)\/cards\/from-item$/);
  if (fromItemMatch && method === 'POST') {
    const item = await getCloudItem(ctx, String(body.itemId));
    return cloudBoardRequest<T>(ctx, `/api/lists/${fromItemMatch[1]}/cards`, {
      method: 'POST',
      body: { title: item.title, notes: item.notes, dueDate: item.dueDate, linkedItemId: item.id },
    });
  }

  throw new PlannerRequestError(404, `Cloud API route not implemented: ${method} ${path}`);
}

async function request<T>(path: string, opts: ReqOpts = {}): Promise<T> {
  if (connection.getBackendMode() === 'cloud') return cloudRequest<T>(path, opts);

  // Recovery: a user whose TOKEN_KEY holds an MCP key (`pln_mcp_*`) is
  // a cloud user that got auto-detected as "local" before we fixed the
  // mode logic. Switch them to cloud on the fly and dispatch correctly.
  // Without this, the planner server's multi-tenant guard would 403 every
  // request and leave them stuck.
  const tokenForModeCheck = connection.getToken();
  if (
    tokenForModeCheck.startsWith('pln_mcp_') &&
    import.meta.env.VITE_SUPABASE_URL
  ) {
    connection.setBackendMode('cloud');
    return cloudRequest<T>(path, opts);
  }

  const token = connection.getToken();
  if (!token) throw new PlannerAuthRequiredError();

  const base = connection.getServerUrl();
  const qs = opts.query
    ? '?' +
      Object.entries(opts.query)
        .filter(([, v]) => v !== undefined && v !== null)
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v!)}`)
        .join('&')
    : '';
  const url = `${base}${path}${qs}`;

  let res: Response;
  try {
    res = await fetch(url, {
      method: opts.method ?? 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch (err) {
    throw new PlannerRequestError(0, (err as Error).message || 'Network error');
  }

  if (res.status === 401) {
    throw new PlannerAuthRequiredError('Server rejected the token. Update it in Settings.');
  }
  if (!res.ok) {
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      body = await res.text().catch(() => undefined);
    }
    const fallbackMsg =
      res.status === 502 || res.status === 503
        ? `Planner API unreachable (${res.status}). Start the backend: from the project root run npm run dev so both server and web run, or npm run dev:server in server/.`
        : `Request failed with ${res.status}`;
    const msg =
      (body && typeof body === 'object' && 'message' in body && typeof (body as { message: unknown }).message === 'string'
        ? (body as { message: string }).message
        : null) ?? fallbackMsg;
    throw new PlannerRequestError(res.status, msg, body);
  }

  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

// ---------------------------------------------------------------------------
// workspaceApi
// ---------------------------------------------------------------------------

export const workspaceApi = {
  async list(): Promise<Workspace[]> {
    const res = await request<{ workspaces: Workspace[] }>('/api/workspaces');
    return res.workspaces;
  },
  async getActive(): Promise<Workspace> {
    const res = await request<{ workspaces: Workspace[]; activeId: string }>('/api/workspaces');
    const active = res.workspaces.find((w) => w.id === res.activeId);
    return active ?? res.workspaces[0];
  },
  async getActiveId(): Promise<string> {
    const res = await request<{ activeId: string }>('/api/workspaces');
    return res.activeId;
  },
  // One-shot fetch of {workspaces, active} so the switcher doesn't fire two
  // parallel /api/workspaces calls (each of which also queries settings to
  // resolve the active id).
  async listWithActive(): Promise<{ workspaces: Workspace[]; active: Workspace | undefined }> {
    const res = await request<{ workspaces: Workspace[]; activeId: string }>('/api/workspaces');
    const active = res.workspaces.find((w) => w.id === res.activeId) ?? res.workspaces[0];
    return { workspaces: res.workspaces, active };
  },
  async setActive(id: string): Promise<void> {
    await request('/api/workspaces/active', { method: 'PUT', body: { id } });
  },
  async create(name: string): Promise<Workspace> {
    const res = await request<{ workspace: Workspace }>('/api/workspaces', {
      method: 'POST',
      body: { name },
    });
    return res.workspace;
  },
  async rename(id: string, name: string): Promise<void> {
    await request(`/api/workspaces/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: { name },
    });
  },
  async update(
    id: string,
    patch: Partial<Pick<Workspace, 'name' | 'gmailClientId' | 'gmailTrackingLabel'>>,
  ): Promise<Workspace | undefined> {
    const res = await request<{ workspace: Workspace }>(`/api/workspaces/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: patch,
    });
    return res.workspace;
  },
  async remove(id: string): Promise<void> {
    await request(`/api/workspaces/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },
};

// ---------------------------------------------------------------------------
// itemApi
// ---------------------------------------------------------------------------

export const itemApi = {
  async list(): Promise<Item[]> {
    const res = await request<{ items: Item[] }>('/api/items');
    return res.items;
  },
  async get(id: string): Promise<Item | undefined> {
    try {
      const res = await request<{ item: Item }>(`/api/items/${encodeURIComponent(id)}`);
      return res.item;
    } catch (err) {
      if (err instanceof PlannerRequestError && err.status === 404) return undefined;
      throw err;
    }
  },
  async upsert(item: Item, touch = true): Promise<Item> {
    try {
      const res = await request<{ item: Item }>(
        `/api/items/${encodeURIComponent(item.id)}`,
        {
          method: 'PATCH',
          body: item,
          query: touch ? undefined : { touch: 'false' },
        },
      );
      return res.item;
    } catch (err) {
      // Item doesn't exist on the server yet -- fall through to create.
      if (err instanceof PlannerRequestError && err.status === 404) {
        return itemApi.create(item);
      }
      throw err;
    }
  },
  async create(partial: Pick<Item, 'title' | 'kind'> & Partial<Item>): Promise<Item> {
    const res = await request<{ item: Item }>('/api/items', {
      method: 'POST',
      body: partial,
    });
    return res.item;
  },
  async setStatus(id: string, status: ItemStatus): Promise<void> {
    await request(`/api/items/${encodeURIComponent(id)}/status`, {
      method: 'POST',
      body: { status },
    });
  },
  async appendNote(id: string, note: string): Promise<void> {
    if (!note.trim()) return;
    await request(`/api/items/${encodeURIComponent(id)}/append-note`, {
      method: 'POST',
      body: { note },
    });
  },
  async remove(id: string): Promise<void> {
    await request(`/api/items/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },
  async todayBuckets(): Promise<TodayBuckets> {
    const res = await request<{ buckets: TodayBuckets }>('/api/today');
    return res.buckets;
  },
  async focusList(): Promise<Item[]> {
    const res = await request<{ focus: Item[] }>('/api/focus');
    return res.focus;
  },
  async setPinned(id: string, pinned: boolean): Promise<void> {
    await request(`/api/items/${encodeURIComponent(id)}/pin`, {
      method: 'POST',
      body: { pinned },
    });
  },
  async setQuadrant(id: string, quadrant: Quadrant | null): Promise<void> {
    await request(`/api/items/${encodeURIComponent(id)}/quadrant`, {
      method: 'POST',
      body: { quadrant },
    });
  },
  async setColor(id: string, color: string | null): Promise<void> {
    await request(`/api/items/${encodeURIComponent(id)}/color`, {
      method: 'POST',
      body: { color },
    });
  },
  async reorderFocus(id: string, direction: -1 | 1): Promise<void> {
    await request(`/api/items/${encodeURIComponent(id)}/reorder-focus`, {
      method: 'POST',
      body: { direction },
    });
  },
  async staleForReview(): Promise<Item[]> {
    const res = await request<{ items: Item[] }>('/api/stale-for-review');
    return res.items;
  },
  async completedSince(sinceIso: string): Promise<Item[]> {
    const res = await request<{ items: Item[] }>('/api/completed-since', {
      query: { since: sinceIso },
    });
    return res.items;
  },
};

// ---------------------------------------------------------------------------
// emailApi
// ---------------------------------------------------------------------------

export const emailApi = {
  async upsertMany(threads: EmailThread[]): Promise<void> {
    if (!threads.length) return;
    await request('/api/emails/bulk', {
      method: 'POST',
      body: { threads },
    });
  },
  async list(): Promise<EmailThread[]> {
    const res = await request<{ emails: EmailThread[] }>('/api/emails');
    return res.emails;
  },
};

// ---------------------------------------------------------------------------
// settingsApi
// ---------------------------------------------------------------------------

export const settingsApi = {
  async get(): Promise<Settings> {
    const res = await request<{ settings: Settings }>('/api/settings');
    return res.settings;
  },
  async update(next: Partial<Settings>): Promise<Settings> {
    const res = await request<{ settings: Settings }>('/api/settings', {
      method: 'PATCH',
      body: next,
    });
    return res.settings;
  },
};

// ---------------------------------------------------------------------------
// mcpApi — metadata about the MCP endpoint the agent uses, plus a lightweight
// health check used by the sidebar status chip.
// ---------------------------------------------------------------------------

export type McpToolInfo = {
  name: string;
  title: string;
  description: string;
  category: 'workspace' | 'capture' | 'triage' | 'views' | 'meta' | 'boards';
};

export type McpInfo = {
  mcpPath: string;
  transport: string;
  serverName: string;
  tools: McpToolInfo[];
  toolCount: number;
};

export type McpActivityEntry = {
  at: number;
  tool: string;
  durationMs: number;
  ok: boolean;
  error?: string;
};

export type McpKey = {
  id: string;
  name: string;
  keyPrefix: string;
  createdAt: string;
  lastUsedAt?: string;
  revokedAt?: string;
};

async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function randomToken(bytes = 32): string {
  const values = new Uint8Array(bytes);
  crypto.getRandomValues(values);
  return Array.from(values)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export const mcpApi = {
  async info(): Promise<McpInfo> {
    return request<McpInfo>('/api/mcp/info');
  },
  async activity(): Promise<{ entries: McpActivityEntry[]; recentCount: number }> {
    return request<{ entries: McpActivityEntry[]; recentCount: number }>('/api/mcp/activity');
  },
  // /api/healthz is unauthenticated, so a plain fetch is enough. Returns true
  // if the server is reachable, false otherwise. Does not throw.
  async health(): Promise<boolean> {
    const base = connection.getServerUrl();
    try {
      const res = await fetch(`${base}/api/healthz`, { cache: 'no-store' });
      return res.ok;
    } catch {
      return false;
    }
  },
  // Convenience: resolve the effective MCP URL the user should paste into an
  // agent config. Uses the configured server URL if set; otherwise defaults
  // to the canonical local server (http://localhost:4317/mcp) so the snippet
  // works for an agent running on the same machine even when the UI is being
  // served through the Vite dev proxy on :5173.
  resolveMcpUrl(): string {
    const base = connection.getServerUrl().trim().replace(/\/+$/, '');
    if (base) return `${base}/mcp`;
    return 'http://localhost:4317/mcp';
  },
};

// ---------------------------------------------------------------------------
// feedbackApi
// ---------------------------------------------------------------------------
// Posts directly to the planner server's /api/feedback (unauthenticated route)
// regardless of backend mode, since cloud users don't always have a planner
// bearer token at hand and the route is public on the server side.

export type FeedbackCategory = 'bug' | 'idea' | 'improvement' | 'other';

export type FeedbackSubmission = {
  category: FeedbackCategory;
  message: string;
  contactEmail?: string;
  pageUrl?: string;
};

export const feedbackApi = {
  async submit(input: FeedbackSubmission): Promise<void> {
    const base = connection.getServerUrl().trim().replace(/\/+$/, '');
    if (!base) {
      throw new PlannerRequestError(
        503,
        'Feedback can’t be sent right now — the planner server URL isn’t configured.',
      );
    }
    let res: Response;
    try {
      res = await fetch(`${base}/api/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
    } catch (err) {
      throw new PlannerRequestError(0, (err as Error).message || 'Network error');
    }
    if (res.ok) return;
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      body = await res.text().catch(() => undefined);
    }
    const fallback =
      res.status === 503
        ? 'Feedback isn’t set up on this planner server yet.'
        : 'Couldn’t send your feedback. Please try again in a moment.';
    const msg =
      body && typeof body === 'object' && 'message' in body && typeof (body as { message: unknown }).message === 'string'
        ? (body as { message: string }).message
        : fallback;
    throw new PlannerRequestError(res.status, msg, body);
  },
};

export const mcpKeyApi = {
  async list(): Promise<McpKey[]> {
    const ctx = await requireCloudContext();
    const { data, error } = await ctx.db
      .from('mcp_keys')
      .select('id,name,key_prefix,created_at,last_used_at,revoked_at')
      .eq('user_id', ctx.user.id)
      .order('created_at', { ascending: false });
    if (error) throw cloudError(error);
    return (data ?? []).map((row) => ({
      id: row.id,
      name: row.name,
      keyPrefix: row.key_prefix,
      createdAt: row.created_at,
      lastUsedAt: row.last_used_at ?? undefined,
      revokedAt: row.revoked_at ?? undefined,
    }));
  },
  async create(name: string): Promise<{ key: McpKey; token: string }> {
    const ctx = await requireCloudContext();
    const token = `pln_mcp_${randomToken(32)}`;
    const row = {
      user_id: ctx.user.id,
      name: name.trim() || 'MCP key',
      key_prefix: `${token.slice(0, 14)}...`,
      key_hash: await sha256Hex(token),
    };
    const { data, error } = await ctx.db
      .from('mcp_keys')
      .insert(row)
      .select('id,name,key_prefix,created_at,last_used_at,revoked_at')
      .single();
    if (error) throw cloudError(error);
    return {
      token,
      key: {
        id: data.id,
        name: data.name,
        keyPrefix: data.key_prefix,
        createdAt: data.created_at,
        lastUsedAt: data.last_used_at ?? undefined,
        revokedAt: data.revoked_at ?? undefined,
      },
    };
  },
  async revoke(id: string): Promise<void> {
    const ctx = await requireCloudContext();
    const { error } = await ctx.db
      .from('mcp_keys')
      .update({ revoked_at: nowIso() })
      .eq('user_id', ctx.user.id)
      .eq('id', id);
    if (error) throw cloudError(error);
  },
};

// In cloud mode the frontend itself needs a bearer token to call the planner
// server's /api/google/* and /api/mcp/* endpoints (the Calendar tab, Gmail,
// MCP activity feed). This auto-mints one on first need so a logged-in user
// can click "Connect Google" without setting up anything else. No-op in local
// mode (which uses the loopback bootstrap token) and no-op once a token exists.
let ensureTokenInflight: Promise<string | null> | null = null;
export async function ensureCloudPlannerToken(): Promise<string | null> {
  if (connection.getBackendMode() !== 'cloud') return connection.getToken() || null;
  const existing = connection.getToken();
  if (existing) return existing;
  if (!connection.getServerUrl()) return null;
  if (ensureTokenInflight) return ensureTokenInflight;
  ensureTokenInflight = (async () => {
    try {
      const user = await connection.getCloudUser();
      if (!user) return null;
      const created = await mcpKeyApi.create('Web app');
      connection.setToken(created.token);
      // We just minted an MCP key for an authenticated Supabase user — pin
      // backend mode to cloud so a later getBackendMode() can't auto-detect
      // them as a legacy local-token install just because TOKEN_KEY is now
      // populated.
      connection.setBackendMode('cloud');
      return created.token;
    } catch {
      return null;
    } finally {
      ensureTokenInflight = null;
    }
  })();
  return ensureTokenInflight;
}

// ---------------------------------------------------------------------------
// boardApi — Trello-style boards, lists, and cards.
// ---------------------------------------------------------------------------

export type BoardSnapshot = {
  board: Board;
  lists: BoardList[];
  cards: BoardCard[];
};

export const boardApi = {
  async list(): Promise<Board[]> {
    const res = await request<{ boards: Board[] }>('/api/boards');
    return res.boards;
  },
  /** All cards in the active workspace across boards — for Wins and analytics. */
  async listCardsForWorkspace(): Promise<BoardCard[]> {
    const res = await request<{ cards: BoardCard[] }>('/api/board-cards');
    return res.cards;
  },

  async get(id: string): Promise<BoardSnapshot | undefined> {
    try {
      return await request<BoardSnapshot>(`/api/boards/${encodeURIComponent(id)}`);
    } catch (err) {
      if (err instanceof PlannerRequestError && err.status === 404) return undefined;
      throw err;
    }
  },
  async create(input: {
    name: string;
    description?: string;
    showPositionNumbers?: boolean;
  }): Promise<Board> {
    const res = await request<{ board: Board }>('/api/boards', {
      method: 'POST',
      body: input,
    });
    return res.board;
  },
  async patch(
    id: string,
    patch: Partial<Pick<Board, 'name' | 'description' | 'showPositionNumbers'>> & {
      archivedAt?: string | null;
    },
  ): Promise<Board> {
    const res = await request<{ board: Board }>(`/api/boards/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: patch,
    });
    return res.board;
  },
  async remove(id: string): Promise<void> {
    await request(`/api/boards/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },
  async reorder(id: string, direction: -1 | 1): Promise<void> {
    await request(`/api/boards/${encodeURIComponent(id)}/reorder`, {
      method: 'POST',
      body: { direction },
    });
  },

  async createList(boardId: string, name: string): Promise<BoardList> {
    const res = await request<{ list: BoardList }>(
      `/api/boards/${encodeURIComponent(boardId)}/lists`,
      { method: 'POST', body: { name } },
    );
    return res.list;
  },
  async patchList(
    id: string,
    patch: { name?: string; width?: number | null },
  ): Promise<BoardList> {
    const res = await request<{ list: BoardList }>(`/api/lists/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: patch,
    });
    return res.list;
  },
  async removeList(id: string): Promise<void> {
    await request(`/api/lists/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },
  async moveList(id: string, position: number): Promise<BoardList> {
    const res = await request<{ list: BoardList }>(
      `/api/lists/${encodeURIComponent(id)}/move`,
      { method: 'POST', body: { position } },
    );
    return res.list;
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
    const res = await request<{ card: BoardCard }>(
      `/api/lists/${encodeURIComponent(listId)}/cards`,
      { method: 'POST', body: input },
    );
    return res.card;
  },
  async patchCard(
    id: string,
    patch: Partial<{
      title: string;
      notes: string;
      dueDate: string | null;
      checklist: ChecklistItem[] | null;
      linkedItemId: string | null;
      completedAt: string | null;
      roadblocks: Roadblock[] | null;
      importanceScore: number | null;
      difficultyScore: number | null;
    }>,
  ): Promise<BoardCard> {
    const res = await request<{ card: BoardCard }>(`/api/cards/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: patch,
    });
    return res.card;
  },
  async removeCard(id: string): Promise<void> {
    await request(`/api/cards/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },
  async moveCard(id: string, listId: string, position: number): Promise<BoardCard> {
    const res = await request<{ card: BoardCard }>(
      `/api/cards/${encodeURIComponent(id)}/move`,
      { method: 'POST', body: { listId, position } },
    );
    return res.card;
  },
  async linkCardToItem(id: string, itemId: string | null): Promise<BoardCard> {
    const res = await request<{ card: BoardCard }>(
      `/api/cards/${encodeURIComponent(id)}/link-item`,
      { method: 'POST', body: { itemId } },
    );
    return res.card;
  },
  async createCardFromItem(listId: string, itemId: string): Promise<BoardCard> {
    const res = await request<{ card: BoardCard }>(
      `/api/lists/${encodeURIComponent(listId)}/cards/from-item`,
      { method: 'POST', body: { itemId } },
    );
    return res.card;
  },
};

// ---------------------------------------------------------------------------
// coachApi — Break-it-down coach (streaming SSE)
// ---------------------------------------------------------------------------
//
// Talks to POST /api/coach/chat. We don't go through `request()` because the
// response is text/event-stream, not JSON. The helper returns an async
// iterable of typed events; the caller drives a `for await` and writes
// tokens / suggestion cards into the UI as they arrive.

export type CoachEvent =
  | { type: 'text'; delta: string }
  | { type: 'tool'; name: 'propose_steps'; input: { steps: string[]; celebration?: string } }
  | { type: 'tool'; name: string; input: unknown }
  | { type: 'done' }
  | { type: 'error'; message: string; code?: string };

export type CoachChatRequest = {
  item: {
    id: string;
    kind: 'project' | 'followup' | 'task' | 'inbox';
    title: string;
    notes?: string;
    nextAction?: string;
    dueDate?: string;
  };
  currentSteps?: { text: string; done: boolean }[];
  messages: { role: 'user' | 'assistant'; content: string }[];
  userMessage: string;
};

export const coachApi = {
  isConfiguredLocally(): boolean {
    return connection.getCoachApiKey().length > 0;
  },
  /**
   * Open a streaming chat. Yields events as they arrive from the server.
   * The caller can stop iterating to abort (the underlying fetch is
   * cancelled via the AbortController returned alongside the iterator).
   */
  chat(req: CoachChatRequest, signal?: AbortSignal): AsyncIterable<CoachEvent> {
    return {
      [Symbol.asyncIterator]: () => coachStream(req, signal),
    };
  },
};

async function* coachStream(
  req: CoachChatRequest,
  signal: AbortSignal | undefined,
): AsyncGenerator<CoachEvent, void, void> {
  const token = connection.getToken();
  if (!token && connection.getBackendMode() === 'local') {
    throw new PlannerAuthRequiredError();
  }

  const base = connection.getServerUrl();
  // Cloud users authenticate via Supabase JWT; reuse the existing pattern
  // by fetching the access token off the cached supabase client when in
  // cloud mode.
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
  };
  if (connection.getBackendMode() === 'cloud') {
    try {
      const session = await getSupabase().auth.getSession();
      const jwt = session.data.session?.access_token;
      if (jwt) headers.Authorization = `Bearer ${jwt}`;
    } catch {
      // fall through; the server will return 401 and the UI will show it.
    }
  } else {
    headers.Authorization = `Bearer ${token}`;
  }

  const userKey = connection.getCoachApiKey();
  const body = {
    ...req,
    ...(userKey ? { userApiKey: userKey } : {}),
  };

  const res = await fetch(`${base}/api/coach/chat`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok || !res.body) {
    let message = `Coach request failed (${res.status}).`;
    try {
      const j = (await res.json()) as { message?: string };
      if (j?.message) message = j.message;
    } catch {
      // body wasn't JSON; keep generic message.
    }
    yield { type: 'error', message, code: String(res.status) };
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    // SSE messages are separated by blank lines.
    let sep: number;
    while ((sep = buffer.indexOf('\n\n')) !== -1) {
      const raw = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      const dataLine = raw
        .split('\n')
        .find((l) => l.startsWith('data:'));
      if (!dataLine) continue;
      const json = dataLine.slice(5).trim();
      if (!json) continue;
      try {
        const evt = JSON.parse(json) as CoachEvent;
        yield evt;
      } catch {
        // ignore malformed frame
      }
    }
  }
}

// ---------------------------------------------------------------------------
// supportApi — Pace, the in-app support assistant (streaming SSE)
// ---------------------------------------------------------------------------
//
// Talks to POST /api/support/chat. Same SSE-iterator pattern as coachApi,
// different events:
//   - text: a token of Pace's prose
//   - escalated: tool call landed; the operator was emailed
//   - escalate_failed: tool call ran but Resend rejected / wasn't configured
//   - done: stream completed normally
//   - error: fatal error
//
// We deliberately do NOT support a userApiKey override here — support is a
// product feature, not something we want users paying for via their own
// Anthropic key. If support isn't configured on the server, the route 503s
// and the panel shows a clear "support is offline" state.

export type SupportEvent =
  | { type: 'text'; delta: string }
  | { type: 'escalated'; ticketRef: string }
  | { type: 'escalate_failed'; reason: string }
  | { type: 'done' }
  | { type: 'error'; message: string; code?: string };

export type SupportChatRequest = {
  messages: { role: 'user' | 'assistant'; content: string }[];
  userMessage: string;
  userEmail?: string;
  userName?: string;
  pageUrl?: string;
};

export const supportApi = {
  chat(req: SupportChatRequest, signal?: AbortSignal): AsyncIterable<SupportEvent> {
    return {
      [Symbol.asyncIterator]: () => supportStream(req, signal),
    };
  },
};

async function* supportStream(
  req: SupportChatRequest,
  signal: AbortSignal | undefined,
): AsyncGenerator<SupportEvent, void, void> {
  const token = connection.getToken();
  if (!token && connection.getBackendMode() === 'local') {
    throw new PlannerAuthRequiredError();
  }

  const base = connection.getServerUrl();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
  };
  if (connection.getBackendMode() === 'cloud') {
    try {
      const session = await getSupabase().auth.getSession();
      const jwt = session.data.session?.access_token;
      if (jwt) headers.Authorization = `Bearer ${jwt}`;
    } catch {
      // Fall through; the server will return 401 and the panel surfaces it.
    }
  } else {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${base}/api/support/chat`, {
    method: 'POST',
    headers,
    body: JSON.stringify(req),
    signal,
  });

  if (!res.ok || !res.body) {
    // Default to a calm, user-facing message — avoid exposing raw status
    // codes which read as scary errors. The server can still override with
    // a specific message in the JSON body when it has one (e.g. the 503
    // "support not configured" path).
    let message =
      res.status === 404
        ? "Support isn't available right now. Try the Feedback button in the sidebar."
        : res.status === 401 || res.status === 403
          ? 'Please sign in again, then reopen support.'
          : "Couldn't reach support. Try again in a moment.";
    let code = String(res.status);
    try {
      const j = (await res.json()) as { message?: string; error?: string };
      if (j?.message) message = j.message;
      if (j?.error) code = j.error;
    } catch {
      // body wasn't JSON; keep the friendly default above.
    }
    yield { type: 'error', message, code };
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let sep: number;
    while ((sep = buffer.indexOf('\n\n')) !== -1) {
      const raw = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      const dataLine = raw.split('\n').find((l) => l.startsWith('data:'));
      if (!dataLine) continue;
      const json = dataLine.slice(5).trim();
      if (!json) continue;
      try {
        const evt = JSON.parse(json) as SupportEvent;
        yield evt;
      } catch {
        // ignore malformed frame
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Export / import
// ---------------------------------------------------------------------------

export async function exportSnapshot(): Promise<{
  exportedAt: string;
  items: Item[];
  emails: EmailThread[];
  settings: Settings;
  workspaces: Workspace[];
}> {
  return request('/api/export');
}

export type ImportResult = {
  ok: true;
  mode: 'replace' | 'merge';
  items: number;
  workspaces: number;
  emails: number;
};

export async function importSnapshot(payload: {
  items?: Item[];
  emails?: EmailThread[];
  settings?: Partial<Settings>;
  workspaces?: Workspace[];
  // "replace" (default) wipes the server's data before inserting — backup-
  // restore semantics. "merge" upserts and leaves everything else alone — use
  // this for non-destructive recoveries like the IndexedDB migration.
  mode?: 'replace' | 'merge';
}): Promise<ImportResult> {
  return request<ImportResult>('/api/import', { method: 'POST', body: payload });
}
