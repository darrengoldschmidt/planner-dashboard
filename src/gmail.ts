// Browser-side Gmail client. All Google API calls go through the planner
// server, which holds the OAuth tokens. This file is a thin wrapper around
// /api/google/gmail/* — no tokens, no Google JS SDK in the browser.

import { connection } from './api';
import {
  disconnectGoogle,
  isGoogleConnected,
  refreshGoogleStatus,
  startGoogleConnect,
} from './google';
import type { EmailThread } from './types';

export function isSignedIn(workspaceId: string): boolean {
  return isGoogleConnected(workspaceId);
}

export async function signInWithGoogle(workspaceId: string, _clientId?: string): Promise<void> {
  // Kept for source compatibility — second arg ignored, server holds the
  // client ID now. Triggers a full-page redirect; this function never resolves
  // because the page navigates away.
  startGoogleConnect(workspaceId);
}

export async function signOutGoogle(workspaceId: string): Promise<void> {
  await disconnectGoogle(workspaceId);
}

async function gmailListMessages(
  workspaceId: string,
  params: { q?: string; labelIds?: string[]; max?: number },
): Promise<EmailThread[]> {
  await refreshGoogleStatus(workspaceId);
  const base = connection.getServerUrl();
  const token = connection.getToken();
  if (!token) throw new Error('Connect to the planner server first.');
  const qs = new URLSearchParams({ workspaceId });
  if (params.q) qs.set('q', params.q);
  if (params.labelIds?.length) qs.set('labelIds', params.labelIds.join(','));
  if (params.max) qs.set('max', String(params.max));
  const res = await fetch(`${base}/api/google/gmail/messages?${qs.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 412) {
    throw new Error('Gmail isn\u2019t connected for this planner. Click Connect Google.');
  }
  if (!res.ok) {
    let msg = `Gmail request failed (${res.status}).`;
    try {
      const body = await res.json();
      if (body?.message) msg = body.message;
    } catch {
      /* ignore */
    }
    throw new Error(msg);
  }
  const data = (await res.json()) as { threads: EmailThread[] };
  return data.threads;
}

export async function fetchTrackedThreads(
  workspaceId: string,
  labelId: string,
): Promise<EmailThread[]> {
  return gmailListMessages(workspaceId, { labelIds: [labelId], max: 25 });
}

export async function scanInboxYouOweReply(
  workspaceId: string,
  days: number,
): Promise<EmailThread[]> {
  return gmailListMessages(workspaceId, {
    q: `in:inbox older_than:${days}d -from:me`,
    max: 25,
  });
}
