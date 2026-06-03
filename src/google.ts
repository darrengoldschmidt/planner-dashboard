// Browser-side Google connection helper.
//
// All OAuth token handling lives on the planner server. The browser only
// asks "is this workspace connected?" and triggers a full-page redirect to
// kick off the consent flow. Tokens are never sent to the browser.

import { connection, ensureCloudPlannerToken } from './api';

export type GoogleStatus = {
  workspaceId: string;
  configured: boolean; // server has GOOGLE_CLIENT_ID/SECRET set
  connected: boolean;
  email: string | null;
  scopes: string[];
  expiresAt: number | null;
};

const cache = new Map<string, GoogleStatus>();
let inflight: Promise<GoogleStatus> | null = null;
let inflightWs: string | null = null;

function emptyStatus(workspaceId: string, configured = false): GoogleStatus {
  return { workspaceId, configured, connected: false, email: null, scopes: [], expiresAt: null };
}

export async function refreshGoogleStatus(workspaceId: string): Promise<GoogleStatus> {
  if (inflight && inflightWs === workspaceId) return inflight;
  inflightWs = workspaceId;
  inflight = (async () => {
    const base = connection.getServerUrl();
    const token = connection.getToken() || (await ensureCloudPlannerToken()) || '';
    if (!token) {
      const empty = emptyStatus(workspaceId);
      cache.set(workspaceId, empty);
      return empty;
    }
    try {
      const res = await fetch(
        `${base}/api/google/status?workspaceId=${encodeURIComponent(workspaceId)}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      if (!res.ok) {
        const empty = emptyStatus(workspaceId);
        cache.set(workspaceId, empty);
        return empty;
      }
      const data = (await res.json()) as GoogleStatus;
      cache.set(workspaceId, data);
      return data;
    } catch {
      const empty = emptyStatus(workspaceId);
      cache.set(workspaceId, empty);
      return empty;
    } finally {
      inflight = null;
      inflightWs = null;
    }
  })();
  return inflight;
}

export function getCachedGoogleStatus(workspaceId: string): GoogleStatus {
  return cache.get(workspaceId) ?? emptyStatus(workspaceId);
}

export function isGoogleConnected(workspaceId: string): boolean {
  return cache.get(workspaceId)?.connected ?? false;
}

// Triggers the full-page OAuth flow. The server redirects to Google's consent
// screen, then back to the URL we pass as returnTo when the user is done.
//
// We pass the bearer token as a query param because a full-page navigation
// can't set the Authorization header. The server's auth hook already accepts
// ?token= for this exact reason (used by EventSource clients).
export async function startGoogleConnect(workspaceId: string, returnTo?: string): Promise<void> {
  const base = connection.getServerUrl();
  const token = connection.getToken() || (await ensureCloudPlannerToken());
  if (!token) {
    window.alert('Connect to the planner server first (Settings → Planner server).');
    return;
  }
  const target = returnTo ?? `${window.location.origin}${window.location.pathname}#settings?gconnected=1`;
  const url =
    `${base}/api/auth/google/start?token=${encodeURIComponent(token)}` +
    `&workspaceId=${encodeURIComponent(workspaceId)}` +
    `&returnTo=${encodeURIComponent(target)}`;
  window.location.href = url;
}

export async function disconnectGoogle(workspaceId: string): Promise<void> {
  const base = connection.getServerUrl();
  const token = connection.getToken();
  if (!token) return;
  await fetch(`${base}/api/google/disconnect?workspaceId=${encodeURIComponent(workspaceId)}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  cache.delete(workspaceId);
}
