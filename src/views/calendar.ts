import { settingsApi, workspaceApi } from '../api';
import { itemStore } from '../state/itemStore';
import {
  addDays,
  createEvent,
  deleteEvent,
  endOfDay,
  formatEventTime,
  isCalendarSignedIn,
  listEvents,
  signOutCalendar,
  startOfDay,
  updateEvent,
  type CalendarEvent,
  type EventDraft,
} from '../calendar';
import { openConfirm } from '../components/confirm';
import type { GuestPickerHandle } from '../components/guestPicker';
import { mountGuestPicker } from '../components/guestPicker';
import type { ReminderPickerHandle } from '../components/reminderPicker';
import { mountReminderPicker } from '../components/reminderPicker';
import { showToast } from '../components/toast';
import { getCachedGoogleStatus, refreshGoogleStatus, startGoogleConnect } from '../google';
import {
  ensureNotificationPermission,
  getCachedDefaultOffsets,
  refreshReminders,
  reminderOverrides,
} from '../reminders';

type ViewMode = 'day' | 'week' | 'month';

type ViewState = {
  mode: ViewMode;
  anchor: Date; // day shown (day mode) or any day in the visible week (week mode)
};

const state: ViewState = {
  mode: 'week',
  anchor: startOfDay(new Date()),
};

// Time-grid geometry. 48px per hour feels close to Google Calendar.
const HOUR_PX = 48;
const DAY_MINUTES = 24 * 60;
const GRID_PX = HOUR_PX * 24;

// Deterministic-ish palette for events, hashed off the summary so the same
// meeting keeps the same color across reloads (Google Calendar vibes).
const EVENT_PALETTE = [
  { bg: '#d50000', ink: '#ffffff' }, // tomato
  { bg: '#e67c73', ink: '#ffffff' }, // flamingo
  { bg: '#f4511e', ink: '#ffffff' }, // tangerine
  { bg: '#f6bf26', ink: '#1f1f1f' }, // banana
  { bg: '#33b679', ink: '#ffffff' }, // sage
  { bg: '#0b8043', ink: '#ffffff' }, // basil
  { bg: '#039be5', ink: '#ffffff' }, // peacock
  { bg: '#3f51b5', ink: '#ffffff' }, // blueberry
  { bg: '#7986cb', ink: '#ffffff' }, // lavender
  { bg: '#8e24aa', ink: '#ffffff' }, // grape
  { bg: '#616161', ink: '#ffffff' }, // graphite
];

export async function renderCalendar(onChange: () => Promise<void>) {
  const workspace = await workspaceApi.getActive();
  const workspaceId = workspace?.id ?? '';
  if (workspaceId) await refreshGoogleStatus(workspaceId);
  const googleStatus = workspaceId ? getCachedGoogleStatus(workspaceId) : null;
  const isConfigured = googleStatus?.configured ?? false;
  const isConnected = googleStatus?.connected ?? false;
  // Users who connected before we added the calendar.calendarlist.readonly
  // scope only see their `primary` calendar. They need to disconnect +
  // reconnect to grant the new scope so the planner can fetch every calendar.
  const hasCalendarListScope = Boolean(
    googleStatus?.scopes?.includes('https://www.googleapis.com/auth/calendar.calendarlist.readonly'),
  );
  const needsReconnectForAllCalendars = isConnected && !hasCalendarListScope;

  const root = document.createElement('section');
  root.className = 'stack gap view-calendar';
  root.innerHTML = `
    <header class="view-header cal-view-header">
      <div class="row between wrap gap-sm">
        <div class="stack gap-xs">
          <h1>Calendar</h1>
          <p class="muted small">Google Calendar, right next to your tasks. Click any slot to add an event.</p>
        </div>
        <div class="row gap-sm wrap">
          <button type="button" id="cal-connect" class="primary"${isConfigured ? '' : ' disabled title="Google login isn\u2019t set up on this planner server. See Settings."'}>${isConnected ? 'Refresh' : 'Connect Google'}</button>
          <button type="button" id="cal-signout" title="Disconnect Google for this planner"${isConnected ? '' : ' hidden'}>Disconnect</button>
          <button type="button" id="cal-new" class="primary"${isConnected ? '' : ' disabled'}>+ Create</button>
        </div>
      </div>
      <p class="muted small cal-status-line">
        Planner: <strong>${escape(workspace?.name ?? 'My planner')}</strong>
        ${
          !isConfigured
            ? '\u00b7 <span class="warn">Google login isn\u2019t set up on this planner server.</span>'
            : isConnected && googleStatus?.email
              ? `\u00b7 connected as <strong>${escape(googleStatus.email)}</strong>`
              : '\u00b7 not connected yet'
        }
        ${
          needsReconnectForAllCalendars
            ? '\u00b7 <span class="warn">Only your primary calendar is showing. <button type="button" id="cal-reconnect-scope" style="background:none;border:0;padding:0;color:inherit;text-decoration:underline;cursor:pointer;font:inherit">Reconnect to see all your calendars</button>.</span>'
            : ''
        }
      </p>
    </header>

    <div class="card gcal">
      <div class="gcal-toolbar">
        <div class="row gap-sm">
          <button type="button" data-nav="today" class="gcal-today">Today</button>
          <div class="row gap-xs">
            <button type="button" data-nav="prev" class="icon-btn" aria-label="Previous">\u2039</button>
            <button type="button" data-nav="next" class="icon-btn" aria-label="Next">\u203a</button>
          </div>
          <h2 class="gcal-range" id="cal-range"></h2>
        </div>
        <div class="seg-control" role="tablist" aria-label="View mode">
          <button type="button" class="seg-btn${state.mode === 'day' ? ' is-active' : ''}" data-mode="day" role="tab">Day</button>
          <button type="button" class="seg-btn${state.mode === 'week' ? ' is-active' : ''}" data-mode="week" role="tab">Week</button>
          <button type="button" class="seg-btn${state.mode === 'month' ? ' is-active' : ''}" data-mode="month" role="tab">Month</button>
        </div>
      </div>

      <div class="gcal-grid" id="gcal-grid"></div>
    </div>
  `;

  const rangeLabel = root.querySelector<HTMLElement>('#cal-range')!;
  const gridHost = root.querySelector<HTMLElement>('#gcal-grid')!;

  const getRange = (): { start: Date; end: Date; days: Date[] } => {
    if (state.mode === 'day') {
      const start = startOfDay(state.anchor);
      return { start, end: endOfDay(start), days: [start] };
    }
    if (state.mode === 'month') {
      // Month view: visible grid spans from the Sunday on/before the 1st of
      // the anchor's month through enough rows to cover the last day. Always
      // 6 rows for a stable layout (Google does the same — it avoids the grid
      // jumping between 5 and 6 rows month-to-month).
      const monthStart = startOfDay(new Date(state.anchor.getFullYear(), state.anchor.getMonth(), 1));
      const gridStart = startOfWeek(monthStart);
      const days = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
      return { start: gridStart, end: endOfDay(days[days.length - 1]), days };
    }
    const weekStart = startOfWeek(state.anchor);
    const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
    return { start: weekStart, end: endOfDay(addDays(weekStart, 6)), days };
  };

  const updateRangeLabel = () => {
    const { start, end } = getRange();
    if (state.mode === 'day') {
      rangeLabel.textContent = start.toLocaleDateString(undefined, {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      });
    } else if (state.mode === 'month') {
      // Always show the *anchor's* month, not the grid's start (which can
      // belong to the previous month).
      rangeLabel.textContent = state.anchor.toLocaleDateString(undefined, {
        month: 'long',
        year: 'numeric',
      });
    } else {
      const sameMonth = start.getMonth() === end.getMonth();
      const sameYear = start.getFullYear() === end.getFullYear();
      if (sameMonth) {
        rangeLabel.textContent = start.toLocaleDateString(undefined, {
          month: 'long',
          year: 'numeric',
        });
      } else if (sameYear) {
        const a = start.toLocaleDateString(undefined, { month: 'short' });
        const b = end.toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
        rangeLabel.textContent = `${a} \u2013 ${b}`;
      } else {
        const a = start.toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
        const b = end.toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
        rangeLabel.textContent = `${a} \u2013 ${b}`;
      }
    }
  };

  const renderNotConnected = () => {
    gridHost.innerHTML = `
      <div class="gcal-empty">
        <h2>${isConfigured ? 'Not connected yet' : 'Google login isn\u2019t set up'}</h2>
        <p class="muted">${
          isConfigured
            ? 'Click <strong>Connect Google</strong> to see your calendar here.'
            : 'Set up Google OAuth on the planner server (see README) to use the calendar.'
        }</p>
      </div>
    `;
  };

  const renderLoading = () => {
    gridHost.innerHTML = '<div class="gcal-empty"><p class="muted">Loading events\u2026</p></div>';
  };

  const renderError = (msg: string) => {
    gridHost.innerHTML = `<div class="gcal-empty"><p class="view-error-inline">${escape(msg)}</p></div>`;
  };

  const renderGrid = (events: CalendarEvent[]) => {
    const { days } = getRange();
    gridHost.innerHTML = '';

    const callbacks: GridCallbacks = {
      workspaceId,
      onEventChanged: () => void load(),
      onEventToTask: async (ev) => {
        const attendees = (ev.attendees ?? []).filter(
          (a) => !a.responseStatus || a.responseStatus !== 'declined',
        );
        await itemStore.create({
          title: ev.summary,
          kind: 'followup',
          status: 'active',
          notes: [
            ev.description ?? '',
            ev.start ? `When: ${new Date(ev.start).toLocaleString()}` : '',
            ev.location ? `Where: ${ev.location}` : '',
            ev.htmlLink ? `Calendar: ${ev.htmlLink}` : '',
          ]
            .filter(Boolean)
            .join('\n'),
          people: attendees.map((a) => a.displayName || a.email),
        });
        await showToast({ message: `Added "${ev.summary}" as a follow-up.` });
        await onChange();
      },
      onSlotClick: (startDate) => {
        if (!isCalendarSignedIn(workspaceId)) return;
        openEventEditor({
          mode: 'create',
          workspaceId,
          defaultStart: startDate,
          onSaved: async () => {
            await load();
          },
        });
      },
    };

    if (state.mode === 'month') {
      gridHost.appendChild(buildMonthGrid(days, events, state.anchor, callbacks));
      return;
    }

    gridHost.appendChild(buildTimeGrid(days, events, callbacks));

    // Scroll so the working hours are visible. Has to wait for layout — at
    // the moment this runs the root may still be detached from the DOM, and
    // scrollTop on an unlaid-out element silently stays at 0.
    const body = gridHost.querySelector<HTMLElement>('.gcal-body');
    if (body) {
      const now = new Date();
      const inRange = days.some((d) => isSameDay(d, now));
      const hour = inRange ? Math.max(now.getHours() - 1, 7) : 8;
      const target = hour * HOUR_PX;
      const apply = () => {
        body.scrollTop = target;
      };
      requestAnimationFrame(() => {
        apply();
        // Safari/Chrome occasionally clamp scrollTop on the first frame when
        // the flex parent is still settling; re-apply on the next frame.
        requestAnimationFrame(apply);
      });
    }
  };

  const load = async () => {
    updateRangeLabel();
    if (!isCalendarSignedIn(workspaceId)) {
      renderNotConnected();
      return;
    }
    renderLoading();
    try {
      const { start, end } = getRange();
      const events = await listEvents(workspaceId, start, end);
      if (isCalDebugOn()) {
        // eslint-disable-next-line no-console
        console.table(
          events.map((ev) => ({
            summary: ev.summary,
            allDay: ev.allDay,
            rawStart: ev.start,
            rawEnd: ev.end,
            startHours: new Date(ev.start).getHours(),
            startMinutes: new Date(ev.start).getMinutes(),
            startDate: new Date(ev.start).getDate(),
            sameDay:
              new Date(ev.start).toDateString() === new Date(ev.end).toDateString(),
            durationMin: Math.round(
              (new Date(ev.end).getTime() - new Date(ev.start).getTime()) / 60000,
            ),
          })),
        );
      }
      renderGrid(events);
    } catch (err) {
      renderError((err as Error).message);
    }
  };

  updateRangeLabel();
  if (!isCalendarSignedIn(workspaceId)) {
    renderNotConnected();
  }

  // Wire up toolbar.
  root.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.mode as ViewMode;
      if (mode === state.mode) return;
      state.mode = mode;
      root.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) => {
        b.classList.toggle('is-active', b.dataset.mode === mode);
      });
      void load();
    });
  });
  root.querySelector<HTMLButtonElement>('[data-nav="prev"]')!.addEventListener('click', () => {
    if (state.mode === 'month') {
      state.anchor = startOfDay(
        new Date(state.anchor.getFullYear(), state.anchor.getMonth() - 1, 1),
      );
    } else {
      const delta = state.mode === 'day' ? -1 : -7;
      state.anchor = startOfDay(addDays(state.anchor, delta));
    }
    void load();
  });
  root.querySelector<HTMLButtonElement>('[data-nav="next"]')!.addEventListener('click', () => {
    if (state.mode === 'month') {
      state.anchor = startOfDay(
        new Date(state.anchor.getFullYear(), state.anchor.getMonth() + 1, 1),
      );
    } else {
      const delta = state.mode === 'day' ? 1 : 7;
      state.anchor = startOfDay(addDays(state.anchor, delta));
    }
    void load();
  });
  root.querySelector<HTMLButtonElement>('[data-nav="today"]')!.addEventListener('click', () => {
    state.anchor = startOfDay(new Date());
    void load();
  });

  root.querySelector<HTMLButtonElement>('#cal-connect')!.addEventListener('click', async () => {
    if (isConnected) {
      await load();
      return;
    }
    // Full-page redirect to Google; user returns via #calendar?gconnected=1.
    startGoogleConnect(workspaceId, `${window.location.origin}${window.location.pathname}#calendar?gconnected=1`);
  });
  root.querySelector<HTMLButtonElement>('#cal-reconnect-scope')?.addEventListener('click', async () => {
    // Disconnect first so Google's consent screen treats this as a fresh
    // grant; otherwise it skips the screen and we keep the old token without
    // the new scope.
    await signOutCalendar(workspaceId);
    startGoogleConnect(workspaceId, `${window.location.origin}${window.location.pathname}#calendar?gconnected=1`);
  });
  root.querySelector<HTMLButtonElement>('#cal-signout')!.addEventListener('click', async () => {
    await signOutCalendar(workspaceId);
    renderNotConnected();
    await showToast({ message: 'Disconnected from Google.' });
    await onChange();
  });
  root.querySelector<HTMLButtonElement>('#cal-new')!.addEventListener('click', () => {
    if (!isCalendarSignedIn(workspaceId)) {
      window.alert('Connect Google Calendar first.');
      return;
    }
    openEventEditor({
      mode: 'create',
      workspaceId,
      defaultStart: defaultStartForNewEvent(state.anchor),
      onSaved: async () => {
        await load();
      },
    });
  });

  // Kick off the first fetch only if we're connected; otherwise the empty
  // state rendered above stays until the user clicks Connect Google.
  if (isCalendarSignedIn(workspaceId)) void load();

  return root;
}

// ---------- Time grid rendering ----------

type GridCallbacks = {
  workspaceId: string;
  onEventChanged: () => void;
  onEventToTask: (ev: CalendarEvent) => Promise<void>;
  onSlotClick: (startDate: Date) => void;
};

function buildTimeGrid(
  days: Date[],
  events: CalendarEvent[],
  cb: GridCallbacks,
): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = `gcal-wrap gcal-${days.length === 1 ? 'day' : 'week'}`;

  // Split events into all-day and timed, bucketed per day column.
  const allDayByDay: CalendarEvent[][] = days.map(() => []);
  const timedByDay: CalendarEvent[][] = days.map(() => []);
  for (const ev of events) {
    for (let i = 0; i < days.length; i++) {
      const day = days[i];
      if (eventOverlapsDay(ev, day)) {
        if (ev.allDay) allDayByDay[i].push(ev);
        else timedByDay[i].push(ev);
      }
    }
  }

  // Header: blank gutter + day-of-week columns.
  const head = document.createElement('div');
  head.className = 'gcal-head';
  head.style.gridTemplateColumns = `var(--gcal-gutter) repeat(${days.length}, minmax(0, 1fr))`;

  const gutter = document.createElement('div');
  gutter.className = 'gcal-head-gutter';
  gutter.textContent = timezoneLabel();
  head.appendChild(gutter);

  const today = new Date();
  for (const day of days) {
    const cell = document.createElement('div');
    cell.className = 'gcal-head-day' + (isSameDay(day, today) ? ' is-today' : '');
    const weekday = day.toLocaleDateString(undefined, { weekday: 'short' }).toUpperCase();
    cell.innerHTML = `
      <span class="gcal-head-weekday">${escape(weekday)}</span>
      <span class="gcal-head-date">${day.getDate()}</span>
    `;
    head.appendChild(cell);
  }
  wrap.appendChild(head);

  // All-day strip (only visible if any all-day events in range).
  const hasAllDay = allDayByDay.some((b) => b.length);
  if (hasAllDay) {
    const strip = document.createElement('div');
    strip.className = 'gcal-allday';
    strip.style.gridTemplateColumns = `var(--gcal-gutter) repeat(${days.length}, minmax(0, 1fr))`;
    const label = document.createElement('div');
    label.className = 'gcal-allday-label';
    label.textContent = 'All day';
    strip.appendChild(label);
    for (let i = 0; i < days.length; i++) {
      const col = document.createElement('div');
      col.className = 'gcal-allday-col';
      for (const ev of allDayByDay[i]) {
        col.appendChild(renderEventBlock(ev, { allDay: true }, cb));
      }
      strip.appendChild(col);
    }
    wrap.appendChild(strip);
  }

  // Scrollable body: hour gutter + day columns.
  const body = document.createElement('div');
  body.className = 'gcal-body';
  const scroller = document.createElement('div');
  scroller.className = 'gcal-scroller';
  scroller.style.gridTemplateColumns = `var(--gcal-gutter) repeat(${days.length}, minmax(0, 1fr))`;
  scroller.style.height = `${GRID_PX}px`;

  // Hour gutter labels.
  const hoursCol = document.createElement('div');
  hoursCol.className = 'gcal-hours';
  hoursCol.style.height = `${GRID_PX}px`;
  for (let h = 0; h < 24; h++) {
    const row = document.createElement('div');
    row.className = 'gcal-hour-label';
    row.style.height = `${HOUR_PX}px`;
    if (h > 0) row.textContent = formatHour(h);
    hoursCol.appendChild(row);
  }
  scroller.appendChild(hoursCol);

  // Day columns.
  for (let i = 0; i < days.length; i++) {
    const day = days[i];
    const col = document.createElement('div');
    col.className = 'gcal-day-col' + (isSameDay(day, today) ? ' is-today' : '');
    // Force `position: relative` inline — absolute-positioned event pills
    // anchor to this column, and we hit a bug where they were rendering at
    // the top of some unexpected ancestor. Belt and braces.
    col.style.setProperty('position', 'relative', 'important');
    col.style.height = `${GRID_PX}px`;

    // Hour horizontal grid lines.
    for (let h = 0; h < 24; h++) {
      const line = document.createElement('div');
      line.className = 'gcal-hour-line';
      line.style.top = `${h * HOUR_PX}px`;
      col.appendChild(line);
    }

    // Click-to-create. We use mousedown+mouseup on the column so a user
    // clicking an event doesn't also create a new one (events stop
    // propagation).
    col.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('.gcal-event')) return;
      const rect = col.getBoundingClientRect();
      const y = e.clientY - rect.top;
      const minutes = Math.max(0, Math.min(DAY_MINUTES - 30, Math.floor(y / HOUR_PX * 60 / 30) * 30));
      const slot = new Date(day);
      slot.setHours(0, 0, 0, 0);
      slot.setMinutes(minutes);
      cb.onSlotClick(slot);
    });

    // Lay out timed events inside this column (overlap = side-by-side).
    const laid = layoutColumn(timedByDay[i], day);
    for (const piece of laid) {
      col.appendChild(renderEventBlock(piece.event, { layout: piece }, cb));
    }

    // Now line.
    if (isSameDay(day, today)) {
      const now = new Date();
      const mins = now.getHours() * 60 + now.getMinutes();
      const line = document.createElement('div');
      line.className = 'gcal-now-line';
      line.style.top = `${(mins / 60) * HOUR_PX}px`;
      line.innerHTML = '<span class="gcal-now-dot"></span>';
      col.appendChild(line);
    }

    scroller.appendChild(col);
  }

  body.appendChild(scroller);
  wrap.appendChild(body);
  return wrap;
}

// ---------- Month grid rendering ----------

const MONTH_VISIBLE_EVENTS = 3;

function buildMonthGrid(
  days: Date[],
  events: CalendarEvent[],
  anchor: Date,
  cb: GridCallbacks,
): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'gcal-wrap gcal-month';

  // Weekday header row (SUN MON TUE … SAT).
  const head = document.createElement('div');
  head.className = 'gcal-month-head';
  const sample = startOfWeek(days[0]);
  for (let i = 0; i < 7; i++) {
    const cell = document.createElement('div');
    cell.className = 'gcal-month-head-day';
    cell.textContent = addDays(sample, i)
      .toLocaleDateString(undefined, { weekday: 'short' })
      .toUpperCase();
    head.appendChild(cell);
  }
  wrap.appendChild(head);

  // Day-cell grid: 6 rows × 7 cols. Bucket events per day.
  const grid = document.createElement('div');
  grid.className = 'gcal-month-grid';
  const today = new Date();
  const anchorMonth = anchor.getMonth();

  for (const day of days) {
    const cell = document.createElement('div');
    cell.className = 'gcal-month-cell';
    if (isSameDay(day, today)) cell.classList.add('is-today');
    if (day.getMonth() !== anchorMonth) cell.classList.add('is-other-month');

    // Click on empty area opens the event editor at 9am that day.
    cell.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('.gcal-event, .gcal-month-more')) return;
      const slot = new Date(day);
      slot.setHours(9, 0, 0, 0);
      cb.onSlotClick(slot);
    });

    // Date number (Google puts it at top-center; "today" gets the accent pill).
    const dateLabel = document.createElement('div');
    dateLabel.className = 'gcal-month-date';
    const dateNum = document.createElement('span');
    dateNum.className = 'gcal-month-date-num';
    dateNum.textContent = String(day.getDate());
    dateLabel.appendChild(dateNum);
    cell.appendChild(dateLabel);

    // Events bucket: anything that overlaps this day, sorted (all-day first,
    // then by start time). Clip to MONTH_VISIBLE_EVENTS with a "+N more" link.
    const dayEvents = events
      .filter((ev) => eventOverlapsDay(ev, day))
      .sort((a, b) => {
        if (a.allDay && !b.allDay) return -1;
        if (!a.allDay && b.allDay) return 1;
        return new Date(a.start).getTime() - new Date(b.start).getTime();
      });

    const list = document.createElement('div');
    list.className = 'gcal-month-events';
    const visible = dayEvents.slice(0, MONTH_VISIBLE_EVENTS);
    for (const ev of visible) {
      list.appendChild(renderMonthEvent(ev, cb));
    }
    const overflow = dayEvents.length - visible.length;
    if (overflow > 0) {
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'gcal-month-more';
      more.textContent = `+${overflow} more`;
      more.addEventListener('click', (e) => {
        e.stopPropagation();
        // Switch to day view for that date so all events are visible.
        state.mode = 'day';
        state.anchor = startOfDay(day);
        const seg = document.querySelector<HTMLElement>('.gcal-toolbar .seg-control');
        seg?.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) => {
          b.classList.toggle('is-active', b.dataset.mode === 'day');
        });
        cb.onEventChanged();
      });
      list.appendChild(more);
    }
    cell.appendChild(list);

    grid.appendChild(cell);
  }
  wrap.appendChild(grid);
  return wrap;
}

function renderMonthEvent(ev: CalendarEvent, cb: GridCallbacks): HTMLElement {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'gcal-month-event' + (ev.allDay ? ' is-allday' : '');
  const color = colorForEvent(ev);
  el.style.setProperty('--ev-bg', color.bg);
  el.style.setProperty('--ev-ink', color.ink);

  if (ev.allDay) {
    // Solid colored bar with white title — matches Google's all-day chip.
    el.style.background = color.bg;
    el.style.color = color.ink;
    el.innerHTML = `<span class="gcal-month-event-title">${escape(ev.summary || '(No title)')}</span>`;
  } else {
    // Compact single line: dot + time + title.
    const start = new Date(ev.start);
    const time = start
      .toLocaleTimeString(undefined, { hour: 'numeric', minute: start.getMinutes() ? '2-digit' : undefined })
      .replace(/\s/g, '')
      .toLowerCase();
    el.innerHTML = `
      <span class="gcal-month-event-dot" style="background:${color.bg}"></span>
      <span class="gcal-month-event-time">${escape(time)}</span>
      <span class="gcal-month-event-title">${escape(ev.summary || '(No title)')}</span>
    `;
  }
  el.title = `${ev.summary}${ev.allDay ? '' : ` · ${formatEventTime(ev)}`}${ev.location ? ` · ${ev.location}` : ''}`;
  el.addEventListener('click', (e) => {
    e.stopPropagation();
    openEventPopover(ev, el, cb);
  });
  return el;
}

type Layout = {
  event: CalendarEvent;
  topPx: number;
  heightPx: number;
  col: number;
  totalCols: number;
};

// Pill height tracks the event's duration so a 15-min slot reads as a thin
// strip and a 1-hour meeting reads tall. The floor is one 15-min slot
// (HOUR_PX / 4) so even sub-15-min events stay visible — but a 15-min event
// still ends exactly at its real end-time line. Anything taller than this
// would make a 1:45–2:00 event look like it runs past 2:00, which is the
// "my 15-min event shows till 2:15" bug.
const MIN_PILL_HEIGHT_PX = HOUR_PX / 4;

function layoutColumn(events: CalendarEvent[], day: Date): Layout[] {
  // Compute each event's start/end minute-of-day relative to *this column's*
  // local midnight. We deliberately read getHours()/getMinutes() off the
  // parsed Date instead of doing ms math against `dayStart`, because the
  // latter is sensitive to DST transitions and to any subtle inconsistency
  // between how `day` (constructed via setDate/addDays) and the event's
  // dateTime get re-anchored to local midnight — which was the source of the
  // "everything renders at top:0" bug we saw in the user's GMT+3 calendar.
  type Piece = { event: CalendarEvent; startMin: number; endMin: number };
  const pieces: Piece[] = [];
  for (const ev of events) {
    const evStart = new Date(ev.start);
    const evEnd = new Date(ev.end);
    if (Number.isNaN(evStart.getTime()) || Number.isNaN(evEnd.getTime())) continue;

    let startMin: number;
    if (isSameDay(evStart, day)) {
      startMin = evStart.getHours() * 60 + evStart.getMinutes();
    } else if (evStart.getTime() < startOfDay(day).getTime()) {
      // Event started on a previous day and continues into this one.
      startMin = 0;
    } else {
      // Event starts after this day (bucketing fluke) — skip.
      continue;
    }

    let endMin: number;
    if (isSameDay(evEnd, day)) {
      endMin = evEnd.getHours() * 60 + evEnd.getMinutes();
    } else if (evEnd.getTime() > endOfDay(day).getTime()) {
      endMin = DAY_MINUTES;
    } else {
      endMin = startMin + 15;
    }
    endMin = Math.min(DAY_MINUTES, Math.max(startMin + 15, endMin));

    pieces.push({ event: ev, startMin, endMin });
  }
  pieces.sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);

  // Group transitively-overlapping events. Within a group, the LONGEST event
  // takes col 0 — backmost, full-width anchor that "spans the row" — and
  // shorter overlapping events get cascade indices 1+ (offset right, stacked
  // on top via z-index). This matches the desired visual: bigger event on the
  // left as the row's anchor, smaller overlap as a box on top of its right.
  const out: Layout[] = [];
  let group: typeof pieces = [];
  let groupEnd = -1;
  const flush = () => {
    if (!group.length) return;
    const ordered = [...group].sort(
      (a, b) =>
        (b.endMin - b.startMin) - (a.endMin - a.startMin) ||
        a.startMin - b.startMin,
    );
    ordered.forEach((p, idx) => {
      out.push({
        event: p.event,
        topPx: (p.startMin / 60) * HOUR_PX,
        heightPx: Math.max(MIN_PILL_HEIGHT_PX, ((p.endMin - p.startMin) / 60) * HOUR_PX),
        col: idx,
        totalCols: group.length,
      });
    });
    group = [];
    groupEnd = -1;
  };
  for (const p of pieces) {
    if (group.length && p.startMin < groupEnd) {
      group.push(p);
      groupEnd = Math.max(groupEnd, p.endMin);
    } else {
      flush();
      group.push(p);
      groupEnd = p.endMin;
    }
  }
  flush();
  return out;
}

// Compact start-time label for inline pill rendering: "5:15pm", "2pm", "11am".
// We only show the start time (not the range) because the pill is one line.
function formatPillStartTime(ev: CalendarEvent): string {
  const start = new Date(ev.start);
  if (Number.isNaN(start.getTime())) return '';
  const h12 = ((start.getHours() + 11) % 12) + 1;
  const minutes = start.getMinutes();
  const suffix = start.getHours() < 12 ? 'am' : 'pm';
  return minutes === 0 ? `${h12}${suffix}` : `${h12}:${String(minutes).padStart(2, '0')}${suffix}`;
}

function renderEventBlock(
  ev: CalendarEvent,
  opts: { allDay?: boolean; layout?: Layout },
  cb: GridCallbacks,
): HTMLElement {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'gcal-event' + (opts.allDay ? ' is-allday' : '');
  const color = colorForEvent(ev);
  el.style.setProperty('--ev-bg', color.bg);
  el.style.setProperty('--ev-ink', color.ink);
  // Inline the cosmetic styles too: PostCSS/Tailwind was silently dropping the
  // base `.gcal-event` rule (we suspect a parser quirk with theme() nested in
  // var()) which left events as bare unstyled buttons. Setting these directly
  // on the element means rendering doesn't depend on that rule surviving the
  // build.
  el.style.background = color.bg;
  el.style.color = color.ink;
  el.style.border = 'none';
  el.style.borderLeft = '3px solid rgba(0, 0, 0, 0.22)';
  el.style.borderRadius = opts.allDay ? '4px' : '6px';
  // Tighter vertical padding for timed pills so a 15-min slot can render thin
  // (≈20px) and still fit one line of text without clipping.
  el.style.padding = opts.allDay ? '2px 8px' : '1px 6px';
  el.style.textAlign = 'left';
  el.style.fontSize = '0.78rem';
  el.style.lineHeight = '1.15';
  el.style.cursor = 'pointer';
  el.style.overflow = 'hidden';
  el.style.gap = '1px';
  el.style.boxShadow = '0 1px 1px rgba(0, 0, 0, 0.18)';
  el.style.zIndex = '2';
  if (opts.allDay) {
    // All-day variant: stays in normal flow inside the all-day strip.
    el.style.position = 'static';
    el.style.width = '100%';
    el.style.height = 'auto';
    el.style.minHeight = '22px';
  }

  if (opts.layout) {
    const { topPx, heightPx, col } = opts.layout;
    // Guard: if anything upstream produced NaN (bad timestamp, etc.), the
    // inline `top: NaNpx` would be silently discarded by the browser and the
    // event would render at the column origin — which looks exactly like the
    // "everything is at midnight" bug. Bail out before that happens.
    if (!Number.isFinite(topPx) || !Number.isFinite(heightPx)) {
      // eslint-disable-next-line no-console
      console.warn('[calendar] skipping event with invalid layout', ev, opts.layout);
      el.style.display = 'none';
      return el;
    }
    // Cascade overlap rendering: backmost event (col 0) is the full-width
    // "anchor"; each subsequent overlapping event is offset right and stacked
    // on top via z-index — "one event spans the row, the next is an overlapping
    // box on top of its right side." Avoids the equal 50/50 tile that chopped
    // names like "Mordechai L…" in narrow week columns.
    const INDENT_PCT = 50;
    const totalCols = opts.layout.totalCols;
    const leftPct = col * INDENT_PCT;
    const widthPct = 100 - leftPct;
    // For pills that have something layered on top of them (any pill that
    // isn't the topmost in the cascade), reserve right-side padding equal to
    // the covered region so the title text wraps/ellipsizes inside the
    // *visible* left portion. Without this, the text renders across the full
    // pill width and the only chars that show through are whichever happen to
    // land in the uncovered strip — i.e. middle-of-title gibberish.
    const layersAbove = totalCols - 1 - col;
    const coveredPct = layersAbove * INDENT_PCT;
    // Force every property the layout depends on with `!important`. We hit a
    // bug where events stacked at top:0 even though topPx was computed as 816,
    // which means `position: absolute` from the stylesheet wasn't winning.
    // Setting position/display inline as well leaves no room for any rule to
    // knock the button back into static flow.
    el.style.setProperty('position', 'absolute', 'important');
    el.style.setProperty('display', 'flex', 'important');
    el.style.setProperty('flex-direction', 'column', 'important');
    el.style.setProperty('align-items', 'stretch', 'important');
    el.style.setProperty('justify-content', 'flex-start', 'important');
    el.style.setProperty('top', `${topPx}px`, 'important');
    // Nearly full slot height — grid stays visible at boundaries without the
    // visibly "floated", centered strip we got from shrinking + button defaults.
    el.style.setProperty('height', `${Math.max(MIN_PILL_HEIGHT_PX, heightPx - 1)}px`, 'important');
    el.style.setProperty(
      'left',
      `calc(${leftPct}% + ${col === 0 ? 2 : 0}px)`,
      'important',
    );
    el.style.setProperty('width', `calc(${widthPct}% - 4px)`, 'important');
    el.style.setProperty('z-index', String(2 + col), 'important');
    if (coveredPct > 0) {
      // Convert "covered fraction of column" to "fraction of *this* pill's
      // width" — the pill is widthPct wide, and coveredPct of the column
      // sits over its right side. Add a tiny extra so chars don't bleed
      // under the front pill's edge.
      const innerCoveredPct = (coveredPct / widthPct) * 100;
      el.style.setProperty(
        'padding-right',
        `calc(${innerCoveredPct}% + 4px)`,
        'important',
      );
    }
    el.dataset.debugTop = String(Math.round(topPx));
    el.dataset.debugHeight = String(Math.round(heightPx));

    // Short rows stay one-line ellipsis; taller blocks wrap (see `.gcal-event-title`).
    // 0.75 * HOUR_PX ≈ 36px ≈ a 45-min event — that's still one-line by design.
    const compactCutoffPx = Math.ceil(0.75 * HOUR_PX);
    if (heightPx <= compactCutoffPx) el.classList.add('is-compact-pill');
  }

  const fullTimeLabel = opts.allDay ? '' : formatEventTime(ev);
  const debugLine = isCalDebugOn() && opts.layout
    ? `<span class="gcal-event-debug">top=${Math.round(opts.layout.topPx)} h=${new Date(ev.start).getHours()}:${String(new Date(ev.start).getMinutes()).padStart(2, '0')}</span>`
    : '';

  if (opts.allDay) {
    el.innerHTML = `
      <span class="gcal-event-title">${escape(ev.summary || '(No title)')}</span>
      ${debugLine}
    `;
  } else {
    // Timed grid label: "Title, 5:15pm". Short slots stay one line (`.is-compact-pill`);
    // taller slots wrap with a line clamp (see `styles.css`).
    const startLabel = formatPillStartTime(ev);
    const titleText = ev.summary || '(No title)';
    const inline = startLabel ? `${titleText}, ${startLabel}` : titleText;
    el.innerHTML = `
      <span class="gcal-event-title">${escape(inline)}</span>
      ${debugLine}
    `;
  }
  el.title = `${ev.summary}${fullTimeLabel ? ` \u00b7 ${fullTimeLabel}` : ''}${ev.location ? ` \u00b7 ${ev.location}` : ''}`;

  el.addEventListener('click', (e) => {
    e.stopPropagation();
    openEventPopover(ev, el, cb);
  });
  return el;
}

// ---------- Event popover ----------

function openEventPopover(ev: CalendarEvent, anchor: HTMLElement, cb: GridCallbacks) {
  // Close any existing popover first.
  document.querySelectorAll('.gcal-popover').forEach((n) => n.remove());

  const pop = document.createElement('div');
  pop.className = 'gcal-popover';
  pop.setAttribute('role', 'dialog');

  const color = colorForEvent(ev);
  const attendees = (ev.attendees ?? []).filter(
    (a) => !a.responseStatus || a.responseStatus !== 'declined',
  );
  const attendeeLabel = attendees.length
    ? `${attendees.length} guest${attendees.length === 1 ? '' : 's'}: ${attendees
        .slice(0, 5)
        .map((a) => escape(a.displayName || a.email))
        .join(', ')}${attendees.length > 5 ? `, +${attendees.length - 5} more` : ''}`
    : '';

  const date = new Date(ev.start);
  const dateLabel = ev.allDay
    ? date.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })
    : `${date.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })} \u00b7 ${formatEventTime(ev)}`;

  pop.innerHTML = `
    <header class="gcal-pop-head">
      <span class="gcal-pop-dot" style="background:${color.bg}"></span>
      <div class="stack gap-xs" style="flex:1;min-width:0">
        <h3 class="gcal-pop-title">${escape(ev.summary || '(No title)')}</h3>
        <p class="muted small">${escape(dateLabel)}</p>
      </div>
      <button type="button" class="icon-btn gcal-pop-close" aria-label="Close">&times;</button>
    </header>
    ${ev.location ? `<p class="gcal-pop-meta"><span class="muted">Where:</span> ${escape(ev.location)}</p>` : ''}
    ${attendeeLabel ? `<p class="gcal-pop-meta"><span class="muted">Guests:</span> ${attendeeLabel}</p>` : ''}
    ${ev.description ? `<p class="gcal-pop-desc">${escape(ev.description)}</p>` : ''}
    <div class="gcal-pop-actions row gap-sm wrap">
      ${ev.hangoutLink ? `<a class="button-like primary" href="${escape(ev.hangoutLink)}" target="_blank" rel="noopener">Join</a>` : ''}
      ${ev.allDay ? '' : '<button type="button" data-action="edit">Edit</button>'}
      <button type="button" data-action="to-task">Turn into task</button>
      <button type="button" class="danger" data-action="delete">Delete</button>
      ${ev.htmlLink ? `<a class="button-like" href="${escape(ev.htmlLink)}" target="_blank" rel="noopener">Open in Google</a>` : ''}
    </div>
  `;

  // Position near the clicked event block, clamped inside the viewport.
  document.body.appendChild(pop);
  const rect = anchor.getBoundingClientRect();
  const popRect = pop.getBoundingClientRect();
  let left = rect.right + 8;
  if (left + popRect.width > window.innerWidth - 8) {
    left = Math.max(8, rect.left - popRect.width - 8);
  }
  let top = rect.top;
  if (top + popRect.height > window.innerHeight - 8) {
    top = Math.max(8, window.innerHeight - popRect.height - 8);
  }
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;

  const close = () => {
    pop.remove();
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('mousedown', onOutside, true);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };
  const onOutside = (e: MouseEvent) => {
    if (!pop.contains(e.target as Node)) close();
  };
  document.addEventListener('keydown', onKey);
  // Defer the outside handler so the click that opened this popover doesn't
  // close it immediately.
  setTimeout(() => document.addEventListener('mousedown', onOutside, true), 0);

  pop.querySelector<HTMLButtonElement>('.gcal-pop-close')!.addEventListener('click', close);
  pop.querySelector<HTMLButtonElement>('[data-action="edit"]')?.addEventListener('click', () => {
    close();
    openEventEditor({
      mode: 'edit',
      event: ev,
      workspaceId: cb.workspaceId,
      onSaved: async () => {
        cb.onEventChanged();
      },
    });
  });
  pop.querySelector<HTMLButtonElement>('[data-action="to-task"]')!.addEventListener('click', async () => {
    close();
    await cb.onEventToTask(ev);
  });
  pop.querySelector<HTMLButtonElement>('[data-action="delete"]')!.addEventListener('click', async () => {
    const confirmed = await openConfirm({
      title: 'Delete event?',
      message: `This will remove "${ev.summary}" from your Google Calendar. This cannot be undone.`,
      confirmLabel: 'Delete',
    });
    if (!confirmed) return;
    try {
      await deleteEvent(cb.workspaceId, ev.id, ev.calendarId);
      await showToast({ message: 'Event deleted.' });
      close();
      cb.onEventChanged();
    } catch (err) {
      window.alert((err as Error).message);
    }
  });
}

// ---------- Event editor modal (create / edit) ----------

function defaultStartForNewEvent(anchor: Date): Date {
  const now = new Date();
  const onAnchorDay =
    anchor.getFullYear() === now.getFullYear() &&
    anchor.getMonth() === now.getMonth() &&
    anchor.getDate() === now.getDate();
  const base = onAnchorDay ? now : new Date(anchor);
  const ms = base.getTime();
  const fifteen = 15 * 60 * 1000;
  return new Date(Math.ceil(ms / fifteen) * fifteen);
}

type EventEditorOptions = {
  mode: 'create' | 'edit';
  event?: CalendarEvent;
  workspaceId: string;
  defaultStart?: Date;
  preseed?: { summary?: string; description?: string; location?: string };
  onSaved: () => Promise<void>;
};

export function openEventEditor(opts: EventEditorOptions): void {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  const isEdit = opts.mode === 'edit' && opts.event;
  const start = isEdit
    ? new Date(opts.event!.start)
    : (opts.defaultStart ?? new Date());
  const end = isEdit
    ? new Date(opts.event!.end)
    : new Date(start.getTime() + 30 * 60 * 1000);
  const initialSummary = isEdit ? opts.event!.summary : (opts.preseed?.summary ?? '');
  const initialDescription = isEdit
    ? (opts.event!.description ?? '')
    : (opts.preseed?.description ?? '');
  const initialLocation = isEdit
    ? (opts.event!.location ?? '')
    : (opts.preseed?.location ?? '');
  const hasMeetAlready = Boolean(isEdit && opts.event?.hangoutLink);

  // Resolved offsets to populate the picker with on open: an explicit
  // override if one exists, otherwise the user's current defaults.
  const existingOverride =
    isEdit && opts.event?.id ? reminderOverrides.get(opts.event.id) : null;
  const initialReminderOffsets = existingOverride
    ? existingOverride.offsets
    : getCachedDefaultOffsets();

  overlay.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="event-editor-title">
      <header class="modal-header">
        <h2 id="event-editor-title">${opts.mode === 'create' ? 'New event' : 'Edit event'}</h2>
        <button class="modal-close" type="button" aria-label="Close">&times;</button>
      </header>
      <form class="modal-body stack gap" id="event-form">
        <label class="field">
          <span>Title</span>
          <input name="summary" required value="${escape(initialSummary)}" />
        </label>
        <div class="grid two">
          <label class="field">
            <span>Starts</span>
            <input type="datetime-local" name="start" required value="${toLocalInput(start)}" />
          </label>
          <label class="field">
            <span>Ends</span>
            <input type="datetime-local" name="end" required value="${toLocalInput(end)}" />
          </label>
        </div>
        <label class="field">
          <span>Guests (optional)</span>
          <div id="guest-picker-root"></div>
        </label>
        <label class="field row gap-sm" style="align-items:center">
          <input type="checkbox" name="addMeet" id="event-add-meet"${hasMeetAlready ? ' checked disabled' : ''} />
          <span>Add Google Meet video conferencing</span>
        </label>
        ${
          hasMeetAlready
            ? `<p class="muted small">This event already has a Meet link. Use <strong>Join</strong> on the event card to open it.</p>`
            : ''
        }
        <label class="field">
          <span>Location (optional)</span>
          <input name="location" value="${escape(initialLocation)}" />
        </label>
        <fieldset class="field event-reminders-field">
          <legend>Reminders</legend>
          <div id="event-reminder-picker"></div>
          <p class="muted small event-reminders-hint">
            Default reminders come from <a href="#settings" class="reminders-settings-link">Settings</a>. Edits here apply to this event only.
          </p>
        </fieldset>
        <label class="field">
          <span>Notes (optional)</span>
          <textarea name="description" rows="3">${escape(initialDescription)}</textarea>
        </label>
        <div class="row gap-sm wrap">
          <button type="submit" class="primary">${opts.mode === 'create' ? 'Create event' : 'Save changes'}</button>
          <button type="button" class="ghost" data-action="cancel">Cancel</button>
        </div>
      </form>
    </div>
  `;
  document.body.appendChild(overlay);

  const guestPickerHost = overlay.querySelector<HTMLElement>('#guest-picker-root')!;
  let guestPicker: GuestPickerHandle | null = mountGuestPicker(guestPickerHost, {
    workspaceId: opts.workspaceId,
    initialEmails:
      isEdit && opts.event?.attendees?.length ? opts.event.attendees.map((a) => a.email) : [],
  });

  // Reminder picker. One row per reminder, modeled on Google / Apple
  // Calendar — no modes, no chips. The picker is pre-populated with the
  // event's override (if any) or the user's default offsets. On save we
  // diff the picker's contents against the (then-current) defaults: if the
  // user didn't change anything, we clear the override so future default
  // changes flow through; otherwise we save it as a per-event override.
  const reminderHost = overlay.querySelector<HTMLElement>('#event-reminder-picker')!;
  let reminderPicker: ReminderPickerHandle | null = mountReminderPicker(reminderHost, {
    initial: initialReminderOffsets,
  });
  // If the cached defaults weren't ready when we opened (rare — happens only
  // if the editor opens within ~100ms of app startup), backfill them once
  // settings resolves so the user isn't staring at an empty list.
  if (!existingOverride && initialReminderOffsets.length === 0) {
    void settingsApi.get().then((s) => {
      if (!reminderPicker) return;
      const defaults = Array.isArray(s.defaultReminderOffsets)
        ? s.defaultReminderOffsets
        : [];
      reminderPicker.setOffsets(defaults);
    });
  }

  // Nudge for notification permission as soon as the user opens the editor.
  // Lazy and ignored if already granted/denied — won't pop a prompt on every open.
  void ensureNotificationPermission();

  const close = () => {
    guestPicker?.destroy();
    guestPicker = null;
    reminderPicker?.destroy();
    reminderPicker = null;
    overlay.remove();
    document.removeEventListener('keydown', esc);
  };
  const esc = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };
  document.addEventListener('keydown', esc);
  overlay.querySelector('.modal-close')!.addEventListener('click', close);
  overlay.querySelector<HTMLButtonElement>('[data-action="cancel"]')!.addEventListener('click', close);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close();
  });

  const form = overlay.querySelector<HTMLFormElement>('#event-form')!;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = new FormData(form);
    const guestList = (guestPicker?.getEmails() ?? []).map((email) => ({ email: email.trim() })).filter((a) => a.email);
    const addMeetEl = form.querySelector<HTMLInputElement>('[name="addMeet"]');
    const wantMeet = Boolean(addMeetEl?.checked);
    const draft: EventDraft = {
      summary: String(data.get('summary') ?? '').trim(),
      description: String(data.get('description') ?? '').trim() || undefined,
      location: String(data.get('location') ?? '').trim() || undefined,
      start: new Date(String(data.get('start'))).toISOString(),
      end: new Date(String(data.get('end'))).toISOString(),
      attendees:
        opts.mode === 'edit'
          ? guestList
          : guestList.length
            ? guestList
            : undefined,
      addGoogleMeet: wantMeet && !hasMeetAlready,
    };
    if (!draft.summary) {
      window.alert('Give the event a title.');
      return;
    }
    if (new Date(draft.end).getTime() <= new Date(draft.start).getTime()) {
      window.alert('End time must be after start time.');
      return;
    }
    try {
      let savedEventId: string | null = isEdit && opts.event ? opts.event.id : null;
      if (opts.mode === 'create') {
        const created = await createEvent(opts.workspaceId, draft);
        savedEventId = created.id || null;
        await showToast({ message: `Created "${draft.summary}".` });
      } else if (opts.event) {
        await updateEvent(opts.workspaceId, opts.event.id, draft, opts.event.calendarId);
        await showToast({ message: 'Event updated.' });
      }
      // Persist the reminder override iff the user's selection differs from
      // current defaults. Re-fetch defaults so we compare against the latest
      // (the user may have changed them in another tab).
      if (savedEventId && reminderPicker) {
        const current = reminderPicker.getOffsets();
        let freshDefaults: number[] = [];
        try {
          const s = await settingsApi.get();
          freshDefaults = Array.isArray(s.defaultReminderOffsets)
            ? [...s.defaultReminderOffsets].sort((a, b) => b - a)
            : [];
        } catch {
          // If the fetch fails, fall back to "save as override" so we don't
          // accidentally drop the user's choice on a transient error.
        }
        const matchesDefaults =
          current.length === freshDefaults.length &&
          current.every((v, i) => v === freshDefaults[i]);
        if (matchesDefaults) {
          reminderOverrides.clear(savedEventId);
        } else {
          reminderOverrides.set(savedEventId, current);
        }
      }
      close();
      await opts.onSaved();
      // Re-arm the scheduler so the just-edited event's reminders take effect
      // without waiting for the 2-minute refresh tick.
      void refreshReminders();
    } catch (err) {
      window.alert((err as Error).message);
    }
  });
}

// ---------- Helpers ----------

function startOfWeek(d: Date): Date {
  // Sunday-based weeks, matching Google Calendar's default in en-US.
  const out = startOfDay(d);
  out.setDate(out.getDate() - out.getDay());
  return out;
}

function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function eventOverlapsDay(ev: CalendarEvent, day: Date): boolean {
  if (ev.allDay) {
    // All-day events come from Google as 'YYYY-MM-DD' strings with end
    // EXCLUSIVE. Running them through `new Date()` would parse as UTC
    // midnight — which in timezones east of UTC (e.g. GMT+3 / Israel)
    // becomes 03:00 the next local day, and an event that should sit
    // only on May 10 renders on both May 10 *and* May 11. Compare as
    // local date strings instead.
    const pad = (n: number) => String(n).padStart(2, '0');
    const dayStr = `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
    return ev.start <= dayStr && dayStr < ev.end;
  }
  const s = new Date(ev.start).getTime();
  const e = new Date(ev.end).getTime();
  if (Number.isNaN(s) || Number.isNaN(e)) return false;
  return e > startOfDay(day).getTime() && s < endOfDay(day).getTime();
}

function formatHour(h: number): string {
  const d = new Date();
  d.setHours(h, 0, 0, 0);
  return d.toLocaleTimeString(undefined, { hour: 'numeric' });
}

function isCalDebugOn(): boolean {
  // Toggle visible per-event debug labels with #calendar?caldebug=1 (or just
  // ?caldebug=1 in the URL). Cheap to leave in — most users will never see it.
  try {
    const hashQuery = window.location.hash.split('?')[1] ?? '';
    if (new URLSearchParams(hashQuery).has('caldebug')) return true;
    if (new URLSearchParams(window.location.search).has('caldebug')) return true;
  } catch {
    // ignore
  }
  return false;
}

function timezoneLabel(): string {
  // Short offset like "GMT-5" — matches Google Calendar's gutter label.
  const mins = -new Date().getTimezoneOffset();
  const sign = mins >= 0 ? '+' : '-';
  const hours = Math.floor(Math.abs(mins) / 60);
  const remainder = Math.abs(mins) % 60;
  return remainder
    ? `GMT${sign}${hours}:${String(remainder).padStart(2, '0')}`
    : `GMT${sign}${hours}`;
}

function colorForEvent(ev: CalendarEvent) {
  const key = ev.summary || ev.id || '';
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) | 0;
  const idx = Math.abs(hash) % EVENT_PALETTE.length;
  return EVENT_PALETTE[idx];
}

function toLocalInput(d: Date): string {
  // <input type="datetime-local"> expects YYYY-MM-DDTHH:mm in the user's
  // local timezone. toISOString() would hand back UTC, which displays wrong.
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function escape(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
