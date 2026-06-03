// Browser → planner server proxy for Google Contacts (People API). OAuth token stays on the server.

import { connection } from './api';
import { refreshGoogleStatus } from './google';

export type GoogleContactSuggestion = {
  email: string;
  name: string;
  photoUrl?: string;
};

export type ContactsLoadResult = {
  contacts: GoogleContactSuggestion[];
  /** Set when autosuggest couldn't load contacts (vs. genuinely empty roster). */
  error?: 'forbidden' | 'people_api_unavailable' | 'unknown';
  serverMessage?: string;
};

async function contactsFetch(workspaceId: string): Promise<Response> {
  await refreshGoogleStatus(workspaceId);
  const base = connection.getServerUrl();
  const token = connection.getToken();
  if (!token) throw new Error('Connect to the planner server first.');
  const url = `${base}/api/google/contacts?workspaceId=${encodeURIComponent(workspaceId)}`;
  return fetch(url, { headers: { Authorization: `Bearer ${token}` } });
}

/** Load contacts for guest autosuggest. Server merges Address Book + "Other contacts". */
export async function fetchGoogleContacts(workspaceId: string): Promise<ContactsLoadResult> {
  let res: Response;
  try {
    res = await contactsFetch(workspaceId);
  } catch {
    return { contacts: [], error: 'unknown', serverMessage: 'Network error loading contacts.' };
  }

  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      /* ignore */
    }
  }

  const serverMessage =
    typeof data.message === 'string' ? data.message : typeof data.error === 'string' ? data.error : undefined;
  const apiErr = typeof data.error === 'string' ? data.error : undefined;

  if (res.status === 412) {
    return {
      contacts: [],
      error: 'unknown',
      serverMessage:
        serverMessage ??
        'Connect Google on the Calendar tab first, then try guest suggestions again.',
    };
  }

  if (res.status === 403 || apiErr === 'google_contacts_forbidden') {
    return {
      contacts: [],
      error: 'forbidden',
      serverMessage:
        serverMessage ??
        'Reconnect Google Calendar and approve Contacts permission on the consent screen.',
    };
  }

  if (res.status === 502 || apiErr === 'people_api_unavailable') {
    return {
      contacts: [],
      error: 'people_api_unavailable',
      serverMessage:
        serverMessage ??
        'Enable the People API on your OAuth project in Google Cloud Console.',
    };
  }

  if (!res.ok) {
    return {
      contacts: [],
      error: 'unknown',
      serverMessage:
        serverMessage ??
        data.message?.toString() ??
        `Could not load contacts (${res.status}).`,
    };
  }

  const contacts = (data.contacts as GoogleContactSuggestion[] | undefined) ?? [];
  return { contacts };
}
