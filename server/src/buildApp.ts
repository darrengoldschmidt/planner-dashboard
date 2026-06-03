import type { FastifyInstance } from 'fastify';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import type { PlannerStore } from './store.js';
import type { ServerConfig } from './config.js';
import { createAuthHook } from './auth.js';
import { registerRoutes } from './routes.js';
import { registerMcpHttp } from './mcp/http.js';

const LOOPBACK_IPS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

function isLoopback(ip: string | undefined): boolean {
  if (!ip) return false;
  return LOOPBACK_IPS.has(ip);
}

export type BuildAppOptions = {
  /** When false, disables Fastify's request logger (tests). Default true. */
  enableRequestLogger?: boolean;
};

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

/**
 * Routes a cloud-authed user (Supabase JWT or per-user MCP key) is allowed
 * to hit on the planner server. Everything else under /api/* is
 * SQLite-backed and single-tenant by design — cloud users must use the
 * `/mcp` endpoint or Supabase directly for tenant-isolated data.
 *
 * If you add a new route to routes.ts that needs to serve cloud users,
 * either add its path here *and* make sure it dispatches to the per-user
 * cloud store (see pickTokenStore / getCloudStoreForReq in routes.ts), or
 * leave it off the list and it'll 403 for cloud callers.
 */
function isCloudAllowedPath(path: string): boolean {
  // Always-open routes (auth is skipped, but keep them allowlisted for clarity).
  if (path === '/api/healthz' || path === '/api/bootstrap') return true;
  if (path === '/api/feedback') return true;
  if (path === '/api/auth/google/callback') return true;
  // MCP transport (cloud users get per-user cloud store via pickStore there).
  if (path === '/mcp') return true;
  // MCP UI metadata (read-only, in-memory or static — safe).
  if (path === '/api/mcp/info' || path === '/api/mcp/activity') return true;
  // Coach + Pace support both proxy Anthropic; user identity flows from the
  // JWT/MCP key only as escalation metadata, no tenant data is read.
  if (path === '/api/coach/chat' || path === '/api/support/chat') return true;
  // Google OAuth + proxies. Now dispatch on auth kind and validate workspace
  // ownership before consuming the workspaceId.
  if (path.startsWith('/api/auth/google/')) return true;
  if (path.startsWith('/api/google/')) return true;
  return false;
}

/**
 * Build the Fastify app (REST + MCP) without calling listen().
 * Used by `index.ts` and integration tests.
 */
export async function buildApp(
  store: PlannerStore,
  config: ServerConfig,
  options: BuildAppOptions = {},
): Promise<FastifyInstance> {
  const enableRequestLogger = options.enableRequestLogger !== false;

  const app = Fastify({
    logger: enableRequestLogger
      ? {
          level: process.env.LOG_LEVEL ?? 'info',
        }
      : false,
    bodyLimit: 20 * 1024 * 1024, // 20 MB for /api/import snapshots.
  });

  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);
      if (config.allowedOrigins.includes(origin)) return cb(null, true);
      cb(null, false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Planner-Token', 'Mcp-Session-Id'],
    exposedHeaders: ['Mcp-Session-Id'],
  });

  // Layer 1 — per-IP: brute-force / noisy client containment (runs onRequest, before auth).
  await app.register(rateLimit, {
    max: parsePositiveInt(process.env.RATE_LIMIT_IP_MAX, 600),
    timeWindow: process.env.RATE_LIMIT_IP_WINDOW ?? '1 minute',
    keyGenerator: (req) => req.ip,
    nameSpace: 'planner-ip-',
  });

  app.addHook(
    'preHandler',
    createAuthHook({
      token: config.token,
      supabase: config.supabase,
      skip: (req) => {
        const url = req.raw.url ?? '';
        if (url === '/api/healthz' || url.startsWith('/api/healthz?')) return true;
        if (url === '/api/bootstrap' || url.startsWith('/api/bootstrap?')) return true;
        if (url === '/api/auth/google/callback' || url.startsWith('/api/auth/google/callback?'))
          return true;
        // Feedback is public so the modal works for any visitor (including
        // signed-out cloud users). Per-IP rate limiting still applies.
        if (req.method === 'POST' && (url === '/api/feedback' || url.startsWith('/api/feedback?')))
          return true;
        if (req.method === 'OPTIONS') return true;
        return false;
      },
    }),
  );

  // Cloud-authed tenant guard: SQLite-backed REST endpoints are not
  // multi-tenant. They serve / mutate one global database. So if a
  // cloud-authed user (Supabase JWT or per-user MCP key) somehow hits them,
  // refuse — they have a Supabase-backed path via the `/mcp` endpoint, and
  // the cloud frontend reads/writes Supabase directly. Allowing these calls
  // is exactly how the cross-tenant leak happened.
  app.addHook('preHandler', async (req, reply) => {
    if (req.plannerAuthKind !== 'mcp-key' && req.plannerAuthKind !== 'supabase-jwt') return;
    if (req.method === 'OPTIONS') return;
    const path = (req.raw.url ?? '').split('?')[0];
    if (isCloudAllowedPath(path)) return;
    reply.code(403).send({
      error: 'cloud_authed_rest_forbidden',
      message:
        'This REST endpoint is only available in local-token mode. Cloud users should query Supabase directly or use the /mcp endpoint.',
    });
  });

  app.get('/api/bootstrap', async (req, reply) => {
    const ip = req.ip;
    if (!isLoopback(ip)) {
      reply.code(403).send({
        error: 'forbidden',
        message: 'Bootstrap is only available to loopback clients. Paste the token manually.',
      });
      return;
    }
    return {
      token: config.token,
      serverUrl: `http://${config.host}:${config.port}`,
      mcpPath: '/mcp',
    };
  });

  app.setErrorHandler((error: unknown, _req, reply) => {
    const e = error as Error & { statusCode?: number; errorCode?: string };
    const status = e.statusCode ?? 500;
    const errorCode =
      e.errorCode ??
      (status === 400
        ? 'bad_request'
        : status === 401
          ? 'unauthorized'
          : status === 404
            ? 'not_found'
            : status === 412
              ? 'precondition_failed'
              : status === 429
                ? 'too_many_requests'
                : status === 503
                  ? 'service_unavailable'
                  : 'internal_error');
    reply.code(status).send({
      error: errorCode,
      message: e.message ?? 'Unknown error',
    });
  });

  await registerRoutes(app, store, config);

  // Layer 2 — MCP only, after auth: per Supabase user id when present, else per-IP
  // for local-token mode. Stops one cloud tenant from consuming the full server
  // budget when many MCP keys share an egress IP.
  await app.register(async (mcpScope) => {
    await mcpScope.register(rateLimit, {
      global: true,
      hook: 'preHandler',
      max: parsePositiveInt(process.env.MCP_RATE_LIMIT_TENANT_MAX, 600),
      timeWindow: process.env.MCP_RATE_LIMIT_TENANT_WINDOW ?? '1 minute',
      nameSpace: 'planner-mcp-tenant-',
      keyGenerator: (req) => {
        if (req.plannerUserId) return `user:${req.plannerUserId}`;
        return `local:${req.ip}`;
      },
    });
    await registerMcpHttp(mcpScope, store, config, '/mcp');
  });

  return app;
}
