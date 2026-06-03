import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createPlannerMcpServer } from './server.js';
import { asyncFromLocal, type AsyncPlannerStore } from './storeAdapter.js';
import { getCachedAsyncCloudStore } from './cloudStoreCache.js';
import type { PlannerStore } from '../store.js';
import type { ServerConfig } from '../config.js';

// Stateless Streamable HTTP: each request gets a fresh transport + server.
// The store handed to that server depends on which credential authed the
// request: a local bearer token gets the SQLite store, a Supabase MCP key
// gets a per-user cloud store scoped to that user_id.
export async function registerMcpHttp(
  app: FastifyInstance,
  store: PlannerStore,
  config: ServerConfig,
  routePath = '/mcp',
) {
  const localAsync = asyncFromLocal(store);

  function pickStore(req: FastifyRequest): AsyncPlannerStore {
    if (req.plannerAuthKind === 'mcp-key' && req.plannerUserId && config.supabase) {
      return getCachedAsyncCloudStore({
        url: config.supabase.url,
        serviceRoleKey: config.supabase.serviceRoleKey,
        userId: req.plannerUserId,
      });
    }
    return localAsync;
  }

  const handler = async (req: FastifyRequest, reply: FastifyReply) => {
    try {
      const server = createPlannerMcpServer(pickStore(req));
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });

      reply.raw.on('close', () => {
        void transport.close();
        void server.close();
      });

      await server.connect(transport);
      await transport.handleRequest(req.raw, reply.raw, req.body);
    } catch (err) {
      if (!reply.raw.headersSent) {
        reply.code(500).send({
          jsonrpc: '2.0',
          error: { code: -32603, message: (err as Error).message ?? 'Internal error' },
          id: null,
        });
      }
    }
  };

  app.route({
    method: ['GET', 'POST', 'DELETE'],
    url: routePath,
    handler,
  });
}
