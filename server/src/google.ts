import { randomBytes } from 'node:crypto';
import type { ServerConfig } from './config.js';
import type { PlannerStore, GoogleTokens } from './store.js';
import type { CloudGoogleTokens, CloudPlannerStore } from './cloudStore.js';

// Shared shape used by the OAuth + proxy code so it doesn't care whether
// tokens live in SQLite (local-token mode) or Supabase (cloud-authed users).
export type TokenStore = {
  get(workspaceId: string): Promise<GoogleTokens | CloudGoogleTokens | undefined>;
  save(input: {
    workspaceId: string;
    accessToken: string;
    refreshToken?: string | null;
    expiresAt: number;
    scopes: string[];
    email?: string | null;
  }): Promise<GoogleTokens | CloudGoogleTokens>;
  remove(workspaceId: string): Promise<void>;
};

export function localTokenStore(store: PlannerStore): TokenStore {
  return {
    async get(workspaceId) {
      return store.googleApi.get(workspaceId);
    },
    async save(input) {
      return store.googleApi.save(input);
    },
    async remove(workspaceId) {
      store.googleApi.remove(workspaceId);
    },
  };
}

export function cloudTokenStore(cloud: CloudPlannerStore): TokenStore {
  return {
    get: (workspaceId) => cloud.googleApi.get(workspaceId),
    save: (input) => cloud.googleApi.save(input),
    remove: (workspaceId) => cloud.googleApi.remove(workspaceId),
  };
}

// Both scopes asked for in one consent — keeps UX to a single button.
// gmail.modify is broad on purpose: the existing client code reads + acts on
// labels. calendar.events covers read/write on every calendar the user can
// access; calendar.calendarlist.readonly is the *least*-privilege scope that
// also lets us enumerate the user's calendar list (so the planner shows
// every calendar they've toggled on in Google, not just `primary`).
export const GOOGLE_SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
  // People & contacts — guest autosuggest. `connections`: address book entries;
  // `otherContacts`: people you've emailed (fills in when My Contacts is empty).
  'https://www.googleapis.com/auth/contacts.readonly',
  'https://www.googleapis.com/auth/contacts.other.readonly',
];

const AUTH_BASE = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';

// Five-minute safety window so we never hand out a token that's about to expire.
const REFRESH_LEEWAY_MS = 5 * 60 * 1000;

export class GoogleNotConfiguredError extends Error {
  statusCode = 503;
  errorCode = 'google_not_configured';
  constructor() {
    super('Google OAuth is not configured on the server. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in server/.env.');
    this.name = 'GoogleNotConfiguredError';
  }
}

export class GoogleNotConnectedError extends Error {
  statusCode = 412;
  errorCode = 'google_not_connected';
  constructor(workspaceId: string) {
    super(`No Google connection for workspace ${workspaceId}. The user needs to click Connect first.`);
    this.name = 'GoogleNotConnectedError';
  }
}

// In-memory CSRF state map. Keys live for 10 minutes. Restarting the server
// invalidates any in-flight OAuth attempts, which is fine — the user just
// clicks Connect again.
// `userId` is the Supabase auth.users.id of the caller (cloud-authed users)
// or null for local-token mode. The callback uses it to pick the right
// token store and to refuse OAuth completion if the workspace doesn't
// belong to that user.
type StateEntry = {
  workspaceId: string;
  returnTo: string;
  userId: string | null;
  expiresAt: number;
};
const stateMap = new Map<string, StateEntry>();

function pruneStates() {
  const now = Date.now();
  for (const [k, v] of stateMap) {
    if (v.expiresAt < now) stateMap.delete(k);
  }
}

export function createState(
  workspaceId: string,
  returnTo: string,
  userId: string | null,
): string {
  pruneStates();
  const state = randomBytes(24).toString('hex');
  stateMap.set(state, {
    workspaceId,
    returnTo,
    userId,
    expiresAt: Date.now() + 10 * 60 * 1000,
  });
  return state;
}

export function consumeState(state: string): StateEntry | undefined {
  pruneStates();
  const entry = stateMap.get(state);
  if (!entry) return undefined;
  stateMap.delete(state);
  if (entry.expiresAt < Date.now()) return undefined;
  return entry;
}

export function buildAuthUrl(config: NonNullable<ServerConfig['google']>, state: string): string {
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: 'code',
    scope: GOOGLE_SCOPES.join(' '),
    access_type: 'offline',
    // Force a consent so we always get a refresh token, not just on first connect.
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  });
  return `${AUTH_BASE}?${params.toString()}`;
}

type TokenResponse = {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope?: string;
  token_type?: string;
  id_token?: string;
};

async function postForm(url: string, body: Record<string, string>): Promise<TokenResponse> {
  const params = new URLSearchParams(body);
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  });
  const text = await res.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`Google token endpoint returned non-JSON: ${text.slice(0, 200)}`);
  }
  if (!res.ok) {
    const message =
      (parsed && typeof parsed === 'object' && 'error_description' in parsed
        ? String((parsed as { error_description: unknown }).error_description)
        : null) ??
      (parsed && typeof parsed === 'object' && 'error' in parsed
        ? String((parsed as { error: unknown }).error)
        : `HTTP ${res.status}`);
    throw new Error(`Google token exchange failed: ${message}`);
  }
  return parsed as TokenResponse;
}

export async function exchangeCode(
  config: NonNullable<ServerConfig['google']>,
  code: string,
): Promise<TokenResponse> {
  return postForm(TOKEN_URL, {
    code,
    client_id: config.clientId,
    client_secret: config.clientSecret,
    redirect_uri: config.redirectUri,
    grant_type: 'authorization_code',
  });
}

export async function refreshAccessToken(
  config: NonNullable<ServerConfig['google']>,
  refreshToken: string,
): Promise<TokenResponse> {
  return postForm(TOKEN_URL, {
    client_id: config.clientId,
    client_secret: config.clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });
}

export async function fetchUserEmail(accessToken: string): Promise<string | null> {
  try {
    const res = await fetch(USERINFO_URL, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { email?: string };
    return data.email ?? null;
  } catch {
    return null;
  }
}

// Returns a valid access token, refreshing if needed. Throws if the workspace
// has no stored connection or if Google rejects the refresh (e.g. user revoked
// access from their Google account settings).
export async function getValidAccessToken(
  config: ServerConfig,
  tokens: TokenStore,
  workspaceId: string,
): Promise<string> {
  if (!config.google) throw new GoogleNotConfiguredError();
  const current = await tokens.get(workspaceId);
  if (!current) throw new GoogleNotConnectedError(workspaceId);
  if (current.expiresAt - REFRESH_LEEWAY_MS > Date.now()) return current.accessToken;
  if (!current.refreshToken) {
    // Access token expired and we have no refresh token to recover. Force re-connect.
    await tokens.remove(workspaceId);
    throw new GoogleNotConnectedError(workspaceId);
  }
  try {
    const refreshed = await refreshAccessToken(config.google, current.refreshToken);
    const updated = await tokens.save({
      workspaceId,
      accessToken: refreshed.access_token,
      refreshToken: refreshed.refresh_token ?? current.refreshToken,
      expiresAt: Date.now() + refreshed.expires_in * 1000,
      scopes: refreshed.scope ? refreshed.scope.split(' ') : current.scopes,
      email: current.email,
    });
    return updated.accessToken;
  } catch (err) {
    // Refresh failed — treat as disconnected.
    await tokens.remove(workspaceId);
    throw err;
  }
}

// Convenience: status snapshot for a workspace. Used by the web UI to render
// the Connect button vs. "connected as foo@example.com".
export async function getStatus(
  tokens: TokenStore,
  workspaceId: string,
): Promise<{
  connected: boolean;
  email: string | null;
  scopes: string[];
  expiresAt: number | null;
}> {
  const current = await tokens.get(workspaceId);
  if (!current) return { connected: false, email: null, scopes: [], expiresAt: null };
  return {
    connected: true,
    email: current.email,
    scopes: current.scopes,
    expiresAt: current.expiresAt,
  };
}

// Best-effort revoke. Google's /revoke takes either an access or refresh token.
export async function revokeWithGoogle(token: string): Promise<void> {
  try {
    await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });
  } catch {
    // Swallow — we still drop our local copy regardless.
  }
}

export type { GoogleTokens };
