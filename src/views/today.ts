import { workspaceApi } from '../api';
import { itemStore } from '../state/itemStore';
import {
  endOfDay,
  formatEventTime,
  isCalendarSignedIn,
  listEvents,
  startOfDay,
  type CalendarEvent,
} from '../calendar';
import { createItemCard } from '../components/itemCard';
import { pickTaskForToday } from '../components/focusTaskPicker';
import { createLogWinChip } from '../components/logWinChip';
import { showToast } from '../components/toast';
import { refreshGoogleStatus } from '../google';
import type { Item } from '../types';

const BUCKET_META: Record<
  'overdue' | 'stale' | 'waitingQuiet',
  { title: string; hint: string }
> = {
  overdue: {
    title: 'Past due or due today',
    hint: "The due date already passed or it's today. Finish it, push it, or change the date.",
  },
  stale: {
    title: "Haven't touched in a while",
    hint: 'Active items you have not opened or updated recently. Nudge them or let them go.',
  },
  waitingQuiet: {
    title: 'Waiting too long \u2014 time to nudge',
    hint: "You're waiting on someone who has gone silent. Send a reminder or change the plan.",
  },
};

export async function renderToday(onChange: () => Promise<void>) {
  const root = document.createElement('section');
  root.className = 'stack gap view-today';

  // list() hydrates the store; focusList is then derived locally (used to
  // be a separate fetch). One round-trip saved per Today render.
  const [allItems, buckets] = await Promise.all([
    itemStore.list(),
    itemStore.todayBuckets(),
  ]);
  const focus = itemStore.focusList();
  const anyBucket = buckets.overdue.length + buckets.stale.length + buckets.waitingQuiet.length > 0;
  const totalItems = allItems.length;

  // First-time welcome for brand-new users.
  if (totalItems === 0) {
    root.innerHTML = `
      <header class="view-header">
        <h1>Welcome</h1>
        <p class="muted">This is your personal dashboard. Nothing you type here leaves your computer.</p>
      </header>
      <section class="card welcome-card stack gap">
        <h2>How to get started (takes 60 seconds)</h2>
        <ol class="help-steps">
          <li>Look at the <strong>Quick add</strong> box at the bottom of the screen.</li>
          <li>Type something you need to do \u2014 a homework assignment, a chore, an email to send. Then hit Enter.</li>
          <li>Type a few more. Don't organize anything yet. Just dump.</li>
          <li>When you're done, click <strong>Raw List</strong> at the top to sort what you dumped.</li>
        </ol>
        <div class="welcome-tips">
          <p class="muted small"><strong>Tip:</strong> You can type things like <code>Essay due next friday #english</code> and the date and tag get picked up automatically.</p>
          <p class="muted small">Need a tour of what each section does? Click <strong>Help</strong> (top right) or press <kbd>?</kbd>.</p>
        </div>
      </section>
    `;
    return root;
  }

  root.innerHTML = `
    <header class="view-header view-header-with-action">
      <div class="view-header-text">
        <h1>Today</h1>
        <p class="muted">Pick at most <strong>3 things</strong> you actually want to finish today. Everything else can wait.</p>
      </div>
      <div class="view-header-actions" data-role="log-win-slot"></div>
    </header>
    <section id="today-meetings" class="today-meetings"></section>
    <section class="card focus-card" aria-labelledby="focus-title">
      <div class="row between wrap gap-sm">
        <div>
          <h2 id="focus-title">Choose 3 things to do today</h2>
          <p class="muted focus-sub" id="focus-sub"></p>
        </div>
        <div class="row gap-sm wrap">
          <button id="focus-autofill" type="button" title="Fill empty priority slots with your most overdue items">Auto-fill from past due</button>
          <button id="focus-clear" type="button">Clear all</button>
        </div>
      </div>
      <p class="muted focus-motivation">Just start, you'll feel better</p>
      <div id="focus-slots" class="focus-slots" role="group" aria-label="Three daily priority slots"></div>
      <div id="focus-list" class="stack gap-sm focus-list"></div>
    </section>
    <section id="buckets" class="stack gap"></section>
  `;

  const logWinSlot = root.querySelector<HTMLElement>('[data-role="log-win-slot"]');
  if (logWinSlot) {
    logWinSlot.appendChild(createLogWinChip({ onLogged: onChange }));
  }

  const focusList = root.querySelector<HTMLElement>('#focus-list')!;
  const focusSlots = root.querySelector<HTMLElement>('#focus-slots')!;
  const focusSub = root.querySelector<HTMLElement>('#focus-sub')!;
  const bucketMount = root.querySelector<HTMLElement>('#buckets')!;
  const meetingsMount = root.querySelector<HTMLElement>('#today-meetings')!;
  void renderTodayMeetings(meetingsMount);

  focusSub.textContent = focus.length
    ? `${focus.length} of 3 chosen \u2014 ${focus.length === 3 ? 'you\u2019re full. Finish one before adding another.' : 'room for ' + (3 - focus.length) + ' more.'}`
    : 'Tap a slot to pick from all tasks and boards — or use the star on any card.';

  mountFocusSlots(focusSlots, focus, onChange);

  if (focus.length) {
    focus.forEach((item, index) => {
      focusList.appendChild(
        createItemCard({
          item,
          onChange,
          showPin: true,
          focusControls: {
            canMoveUp: index > 0,
            canMoveDown: index < focus.length - 1,
          },
          highlight: true,
        }),
      );
    });
  }

  root.querySelector<HTMLButtonElement>('#focus-autofill')!.addEventListener('click', async () => {
    await autofillFocus(focus, buckets.overdue);
    await onChange();
  });
  root.querySelector<HTMLButtonElement>('#focus-clear')!.addEventListener('click', () => {
    if (!focus.length) return;
    if (!window.confirm('Unpin all priorities?')) return;
    for (const item of focus) void itemStore.setPinned(item.id, false);
    void onChange();
  });

  if (!anyBucket) {
    bucketMount.innerHTML = `
      <section class="card empty-state">
        <h2>Past Due</h2>
        <p class="muted">Nothing past due, nothing ignored too long, nothing stuck waiting. Enjoy it.</p>
      </section>
    `;
    return root;
  }

  // Intro strip that explains what the three buckets are.
  const intro = document.createElement('section');
  intro.className = 'card attention-strip';
  intro.innerHTML = `
    <div class="stack gap-sm">
      <h2>Stuff that wants your attention</h2>
      <p class="muted small">These are things this dashboard is quietly flagging. You don't have to do all of them \u2014 just decide what to do about each one.</p>
    </div>
  `;
  bucketMount.appendChild(intro);

  const order: ('overdue' | 'stale' | 'waitingQuiet')[] = ['overdue', 'stale', 'waitingQuiet'];
  const visible = order.filter((key) => bucketMap(buckets)[key].length);
  const grid = document.createElement('div');
  grid.className = visible.length > 1 ? 'grid two' : 'stack gap';
  bucketMount.appendChild(grid);

  for (const key of visible) {
    const items = bucketMap(buckets)[key];
    const section = document.createElement('section');
    section.className = 'card bucket-card';
    section.innerHTML = `
      <header class="row between">
        <div>
          <h2>${BUCKET_META[key].title}</h2>
          <p class="muted">${BUCKET_META[key].hint}</p>
        </div>
        <span class="chip chip-soft" title="How many items in this group">${items.length}</span>
      </header>
      <div class="stack gap-sm bucket-items"></div>
    `;
    const list = section.querySelector<HTMLElement>('.bucket-items')!;
    items.forEach((item) => list.appendChild(createItemCard({ item, onChange })));
    grid.appendChild(section);
  }

  return root;
}

function bucketMap(buckets: { overdue: Item[]; stale: Item[]; waitingQuiet: Item[] }) {
  return buckets;
}

function truncateTitle(s: string, n: number): string {
  if (s.length <= n) return s;
  return s.slice(0, n - 1) + '\u2026';
}

function mountFocusSlots(host: HTMLElement, focus: Item[], onChange: () => Promise<void>): void {
  host.innerHTML = '';
  for (let i = 0; i < 3; i++) {
    const filled = i < focus.length;
    const deadEmpty = !filled && i > focus.length;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'focus-slot';

    if (deadEmpty) {
      btn.disabled = true;
      btn.textContent = `${i + 1}. \u2014`;
      btn.title = 'Fill the earlier open slot first';
      host.appendChild(btn);
      continue;
    }

    if (filled && focus[i]) {
      const item = focus[i];
      btn.textContent = truncateTitle(item.title, 52);
      btn.title = `Replace priority ${i + 1}`;
      btn.classList.add('focus-slot-filled');
      btn.addEventListener('click', () => {
        void pickTaskForToday({
          intent: { type: 'replace', existingFocus: focus, slotIndex: i },
          onPicked: onChange,
        });
      });

      const wrap = document.createElement('div');
      wrap.className = 'focus-slot-wrap';
      wrap.appendChild(btn);

      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'focus-slot-clear';
      clearBtn.setAttribute('aria-label', `Remove "${item.title}" from Today`);
      clearBtn.title = 'Remove from Today';
      clearBtn.innerHTML = '\u00d7';
      clearBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        void itemStore.setPinned(item.id, false);
        void onChange();
      });
      wrap.appendChild(clearBtn);

      host.appendChild(wrap);
      continue;
    }

    btn.textContent = `${i + 1}. Choose a task\u2026`;
    btn.title = 'Choose from all tasks and boards';
    btn.addEventListener('click', () => {
      void pickTaskForToday({
        intent: { type: 'append', existingFocus: focus },
        onPicked: onChange,
      });
    });
    host.appendChild(btn);
  }
}

async function renderTodayMeetings(mount: HTMLElement) {
  // Best-effort: if Calendar isn't connected yet for this planner, stay quiet.
  // The user can connect from the Calendar tab. We don't want to show a giant
  // prompt every time Today loads.
  try {
    const workspace = await workspaceApi.getActive();
    if (!workspace) return;
    // Prime the Google status cache so the sync isCalendarSignedIn check below
    // reflects reality on first page load.
    await refreshGoogleStatus(workspace.id);
    if (!isCalendarSignedIn(workspace.id)) return;
    const events = await listEvents(workspace.id, startOfDay(new Date()), endOfDay(new Date()));
    if (!events.length) {
      mount.innerHTML = `
        <div class="card today-meetings-card stack gap-xs">
          <div class="row between wrap gap-sm">
            <h2>Today's meetings</h2>
            <a class="muted small" href="#calendar">Open calendar \u2192</a>
          </div>
          <p class="muted small">Nothing on the calendar today. Clear runway.</p>
        </div>
      `;
      return;
    }
    const rows = events
      .map((ev) => meetingRow(ev))
      .join('');
    mount.innerHTML = `
      <div class="card today-meetings-card stack gap-sm">
        <div class="row between wrap gap-sm">
          <h2>Today's meetings</h2>
          <a class="muted small" href="#calendar">Open calendar \u2192</a>
        </div>
        <ul class="today-meetings-list">${rows}</ul>
      </div>
    `;
  } catch {
    // Swallow: a failed refresh shouldn't break the Today view.
  }
}

function meetingRow(ev: CalendarEvent): string {
  const safeTitle = escape(ev.summary);
  const time = escape(formatEventTime(ev));
  const link = ev.hangoutLink
    ? `<a class="meeting-join" href="${escape(ev.hangoutLink)}" target="_blank" rel="noopener">Join</a>`
    : '';
  return `
    <li class="meeting-row">
      <span class="meeting-time">${time}</span>
      <span class="meeting-title">${safeTitle}</span>
      ${link}
    </li>
  `;
}

function escape(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

async function autofillFocus(current: Item[], overdue: Item[]) {
  const remaining = 3 - current.length;
  if (remaining <= 0) {
    await showToast({ message: 'All 3 priority slots are full.' });
    return;
  }
  const pool = overdue.filter((it) => !current.some((c) => c.id === it.id)).slice(0, remaining);
  if (!pool.length) {
    await showToast({ message: 'Nothing past due to pull in.' });
    return;
  }
  for (const item of pool) void itemStore.setPinned(item.id, true);
  void showToast({
    message: `Pinned ${pool.length} past-due item${pool.length > 1 ? 's' : ''} to today.`,
  });
}
