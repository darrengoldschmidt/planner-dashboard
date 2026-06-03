// Browser-side Google Calendar client. Like src/gmail.ts, this is a thin
// wrapper around the planner server's /api/google/calendar/* proxy. The
// server holds the OAuth token and refreshes it; the browser never touches it.

import { connection } from './api';
import {
  disconnectGoogle,
  isGoogleConnected,
  refreshGoogleStatus,
  startGoogleConnect,
} from './google';

export type CalendarEvent = {
  id: string;
  /** Google calendar this event lives on. Needed so edits/deletes route back
   *  to the right calendar — not every event is on `primary`. */
  calendarId?: string;
  /** Calendar's own background color from Google, if the server passed it. */
  calendarColor?: string;
  summary: string;
  description?: string;
  location?: string;
  start: string; // ISO datetime or 'YYYY-MM-DD' for all-day
  end: string;
  allDay: boolean;
  htmlLink?: string;
  attendees?: { email: string; displayName?: string; responseStatus?: string }[];
  hangoutLink?: string;
};

export type EventDraft = {
  summary: string;
  description?: string;
  location?: string;
  start: string;
  end: string;
  /** Guests invited to the event (Google sends email invites when the server uses sendUpdates). */
  attendees?: { email: string }[];
  /** When true, adds a Google Meet link to the event via Calendar conference data. */
  addGoogleMeet?: boolean;
};

export async function signInToCalendar(workspaceId: string, _clientId?: string): Promise<void> {
  // _clientId kept for source compatibility — server holds the client ID now.
  startGoogleConnect(workspaceId);
}

export async function signOutCalendar(workspaceId: string): Promise<void> {
  await disconnectGoogle(workspaceId);
}

export function isCalendarSignedIn(workspaceId: string): boolean {
  return isGoogleConnected(workspaceId);
}

async function calendarFetch(
  workspaceId: string,
  path: string,
  init?: { method?: string; body?: unknown },
): Promise<unknown> {
  await refreshGoogleStatus(workspaceId);
  const base = connection.getServerUrl();
  const token = connection.getToken();
  if (!token) throw new Error('Connect to the planner server first.');
  const url = `${base}/api/google/calendar/${path}${path.includes('?') ? '&' : '?'}workspaceId=${encodeURIComponent(workspaceId)}`;
  const res = await fetch(url, {
    method: init?.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  if (res.status === 412) {
    throw new Error('Google Calendar isn\u2019t connected for this planner. Click Connect Google.');
  }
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
      (data && typeof data === 'object' && 'message' in data
        ? String((data as { message: unknown }).message)
        : null) ?? `Calendar request failed (${res.status}).`;
    throw new Error(message);
  }
  return data;
}

type RawEvent = {
  id?: string;
  summary?: string;
  description?: string;
  location?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  htmlLink?: string;
  attendees?: { email: string; displayName?: string; responseStatus?: string }[];
  hangoutLink?: string;
  _plannerCalendarId?: string;
  _plannerCalendarColor?: string;
};

function normalizeEvent(raw: RawEvent): CalendarEvent {
  const allDay = Boolean(raw.start?.date && !raw.start?.dateTime);
  return {
    id: raw.id ?? '',
    calendarId: raw._plannerCalendarId,
    calendarColor: raw._plannerCalendarColor,
    summary: raw.summary ?? '(No title)',
    description: raw.description,
    location: raw.location,
    start: raw.start?.dateTime ?? raw.start?.date ?? '',
    end: raw.end?.dateTime ?? raw.end?.date ?? '',
    allDay,
    htmlLink: raw.htmlLink,
    attendees: raw.attendees,
    hangoutLink: raw.hangoutLink,
  };
}

export async function listEvents(
  workspaceId: string,
  timeMin: Date,
  timeMax: Date,
): Promise<CalendarEvent[]> {
  const params = new URLSearchParams({
    timeMin: timeMin.toISOString(),
    timeMax: timeMax.toISOString(),
  });
  const data = (await calendarFetch(workspaceId, `events?${params.toString()}`)) as {
    items?: RawEvent[];
  };
  return (data?.items ?? []).map(normalizeEvent);
}

function buildEventPayload(draft: EventDraft, mode: 'create' | 'update'): Record<string, unknown> {
  const body: Record<string, unknown> = {
    summary: draft.summary,
    description: draft.description,
    location: draft.location,
    start: { dateTime: draft.start },
    end: { dateTime: draft.end },
  };
  const guestList = (draft.attendees ?? [])
    .map((a) => ({ email: a.email.trim() }))
    .filter((a) => a.email);
  if (mode === 'update') {
    body.attendees = guestList;
  } else if (guestList.length) {
    body.attendees = guestList;
  }
  if (draft.addGoogleMeet) {
    body.conferenceData = {
      createRequest: {
        requestId: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
        conferenceSolutionKey: { type: 'hangoutsMeet' },
      },
    };
  }
  return body;
}

export async function createEvent(
  workspaceId: string,
  draft: EventDraft,
  calendarId?: string,
): Promise<CalendarEvent> {
  const data = (await calendarFetch(workspaceId, `events${calendarIdQuery(calendarId)}`, {
    method: 'POST',
    body: buildEventPayload(draft, 'create'),
  })) as RawEvent;
  return normalizeEvent(data);
}

export async function updateEvent(
  workspaceId: string,
  eventId: string,
  draft: EventDraft,
  calendarId?: string,
): Promise<CalendarEvent> {
  const data = (await calendarFetch(
    workspaceId,
    `events/${encodeURIComponent(eventId)}${calendarIdQuery(calendarId)}`,
    {
      method: 'PATCH',
      body: buildEventPayload(draft, 'update'),
    },
  )) as RawEvent;
  return normalizeEvent(data);
}

export async function deleteEvent(
  workspaceId: string,
  eventId: string,
  calendarId?: string,
): Promise<void> {
  await calendarFetch(
    workspaceId,
    `events/${encodeURIComponent(eventId)}${calendarIdQuery(calendarId)}`,
    { method: 'DELETE' },
  );
}

function calendarIdQuery(calendarId: string | undefined): string {
  // Server defaults to `primary` when omitted, which is the right thing for
  // brand-new events. For edits/deletes the caller should pass the event's
  // own calendarId so the request hits the calendar it actually lives on.
  if (!calendarId || calendarId === 'primary') return '';
  return `?calendarId=${encodeURIComponent(calendarId)}`;
}

export function formatEventTime(ev: CalendarEvent): string {
  if (ev.allDay) return 'All day';
  try {
    const s = new Date(ev.start);
    const e = new Date(ev.end);
    if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return '';
    const time = (d: Date) =>
      d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    const sameDay =
      s.getFullYear() === e.getFullYear() &&
      s.getMonth() === e.getMonth() &&
      s.getDate() === e.getDate();
    if (sameDay) return `${time(s)} \u2013 ${time(e)}`;
    // Multi-day events: include the dates so a "5:00 PM \u2013 6:00 PM" label
    // can't quietly hide the fact that the event actually spans midnight.
    const dt = (d: Date) =>
      d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    return `${dt(s)} \u2013 ${dt(e)}`;
  } catch {
    return '';
  }
}

export function startOfDay(d = new Date()): Date {
  const out = new Date(d);
  out.setHours(0, 0, 0, 0);
  return out;
}

export function endOfDay(d = new Date()): Date {
  const out = new Date(d);
  out.setHours(23, 59, 59, 999);
  return out;
}

export function addDays(d: Date, days: number): Date {
  const out = new Date(d);
  out.setDate(out.getDate() + days);
  return out;
}
