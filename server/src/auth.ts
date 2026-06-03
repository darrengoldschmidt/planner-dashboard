import type { FastifyReply, FastifyRequest } from 'fastify';
import { createHash, timingSafeEqual } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export type AuthOptions = {
  token: string;
  supabase?: {
    url: string;
    serviceRoleKey: string;
  } | null;
  skip?: (req: FastifyRequest) => boolean;
};

declare module 'fastify' {
  interface FastifyRequest {
    plannerUserId?: string;
    plannerAuthKind?: 'local-token' | 'mcp-key' | 'supabase-jwt';
  }
}

function extractToken(req: FastifyRequest): string | undefined {
  const header = req.headers.authorization;
  if (header?.toLowerCase().startsWith('bearer ')) {
    return header.slice(7).trim();
  }
  const xToken = req.headers['x-planner-token'];
  if (typeof xToken === 'string' && xToken.trim()) return xToken.trim();
  // Query fallback for EventSource clients that can't set headers.
  const url = req.raw.url ?? '';
  const qMatch = url.match(/[?&]token=([^&#]+)/);
  if (qMatch) return decodeURIComponent(qMatch[1]);
  return undefined;
}

function tokensMatch(a: string, b: string): boolean {
  const aBuf = Buffer.from(a);
  const bBuf = Buffer.from(b);
  if (aBuf.length !== bBuf.length) return false;
  return timingSafeEqual(aBuf, bBuf);
}

function hashToken(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function createSupabaseClient(config: NonNullable<AuthOptions['supabase']>): SupabaseClient {
  return createClient(config.url, config.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function resolveMcpKey(
  client: SupabaseClient,
  presented: string,
): Promise<{ userId: string } | null> {
  const { data, error } = await client
    .from('mcp_keys')
    .select('user_id')
    .eq('key_hash', hashToken(presented))
    .is('revoked_at', null)
    .maybeSingle();
  if (error || !data?.user_id) return null;
  await client
    .from('mcp_keys')
    .update({ last_used_at: new Date().toISOString() })
    .eq('key_hash', hashToken(presented));
  return { userId: data.user_id as string };
}

// JWTs are base64url("header").base64url("payload").base64url("sig"). Header
// always starts with "eyJ" because the JSON `{` encodes that way. MCP keys
// use the `pln_mcp_` prefix, so the two namespaces are unambiguous.
function looksLikeJwt(token: string): boolean {
  if (!token.startsWith('eyJ')) return false;
  return token.split('.').length === 3;
}

async function resolveSupabaseJwt(
  client: SupabaseClient,
  jwt: string,
): Promise<{ userId: string } | null> {
  // The service-role client validates the JWT signature + expiry against
  // the project's JWT secret server-side and returns the user record. A
  // tampered or expired token comes back as `error` and we reject.
  const { data, error } = await client.auth.getUser(jwt);
  if (error || !data?.user?.id) return null;
  return { userId: data.user.id };
}

export function createAuthHook({ token, supabase, skip }: AuthOptions) {
  const supabaseClient = supabase ? createSupabaseClient(supabase) : null;
  return async function authHook(req: FastifyRequest, reply: FastifyReply): Promise<void> {
    if (skip?.(req)) return;
    const presented = extractToken(req);
    if (!presented) {
      reply.code(401).send({ error: 'unauthorized', message: 'Valid bearer token required.' });
      return;
    }
    if (tokensMatch(presented, token)) {
      req.plannerAuthKind = 'local-token';
      return;
    }
    if (supabaseClient) {
      // JWT vs MCP key are unambiguous (different prefixes), so we route
      // to the matching verifier rather than trying both. This also keeps
      // a malformed JWT from spuriously hitting the mcp_keys table.
      if (looksLikeJwt(presented)) {
        const resolved = await resolveSupabaseJwt(supabaseClient, presented);
        if (resolved) {
          req.plannerAuthKind = 'supabase-jwt';
          req.plannerUserId = resolved.userId;
          return;
        }
      } else {
        const resolved = await resolveMcpKey(supabaseClient, presented);
        if (resolved) {
          req.plannerAuthKind = 'mcp-key';
          req.plannerUserId = resolved.userId;
          return;
        }
      }
    }
    reply.code(401).send({ error: 'unauthorized', message: 'Valid bearer token required.' });
  };
}
