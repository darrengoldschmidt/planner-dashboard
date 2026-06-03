import { workspaceApi } from '../api';
import { itemStore } from '../state/itemStore';
import { isCalendarSignedIn } from '../calendar';
import { refreshGoogleStatus } from '../google';
import type { Item, ItemKind, ItemStatus } from '../types';
import { daysSinceLabel, relativeTime } from '../utils/time';
import { openEditModal } from './editModal';
import { activeRoadblockCount, openRoadblocksModal } from './roadblocksModal';
import { openSnoozeMenu } from './snoozeMenu';
import { openStepsModal, pendingStepCount } from './stepsModal';
import { showToast } from './toast';
import { openEventEditor } from '../views/calendar';
import { openSendToBoardMenu } from '../views/boards';

type ItemCardOptions = {
  item: Item;
  onChange: () => Promise<void>;
  showPin?: boolean;
  focusControls?: { canMoveUp: boolean; canMoveDown: boolean };
  highlight?: boolean;
};

const STATUS_DOT: Record<string, string> = {
  active: 'dot-active',
  waiting: 'dot-waiting',
  snoozed: 'dot-snoozed',
  parked: 'dot-parked',
  done: 'dot-done',
};

const STATUS_LABEL: Record<ItemStatus, string> = {
  active: 'In progress',
  waiting: 'Waiting on someone',
  snoozed: 'Hidden until later',
  parked: 'On hold',
  done: 'Done',
};

const KIND_LABEL: Record<ItemKind, string> = {
  task: 'Task',
  project: 'Project',
  followup: 'Follow-up',
  inbox: 'Unsorted',
};

export function createItemCard({
  item,
  onChange,
  showPin = true,
  focusControls,
  highlight,
}: ItemCardOptions): HTMLElement {
  const article = document.createElement('article');
  article.className = 'card item-card';
  if (highlight) article.classList.add('item-card-highlight');
  article.tabIndex = 0;
  article.dataset.itemId = item.id;

  const overdue =
    item.dueDate && item.status !== 'done' && new Date(item.dueDate).getTime() < endOfToday();
  const dueChip = item.dueDate
    ? `<span class="chip ${overdue ? 'chip-danger' : ''}" title="Due ${new Date(item.dueDate).toLocaleDateString()}">${overdue ? 'Past due' : 'Due'} ${relativeTime(item.dueDate)}</span>`
    : '';
  const tags = item.tags.map((tag) => `<span class="chip chip-soft">#${escape(tag)}</span>`).join('');
  const people = item.people.length
    ? `<span class="muted">With: ${item.people.map(escape).join(', ')}</span>`
    : '';
  const pinBtn = showPin
    ? `<button class="icon-btn ${item.pinned ? 'is-pinned' : ''}" data-action="toggle-pin" title="${item.pinned ? 'Remove from Today\'s priorities' : 'Pin to Today\'s priorities (max 3)'}" aria-label="${item.pinned ? 'Unpin from Today' : 'Pin to Today'}">${item.pinned ? '\u2605' : '\u2606'}</button>`
    : '';
  const focusReorder = focusControls
    ? `<div class="focus-reorder" title="Change priority order">
         <button class="icon-btn" data-action="focus-up" ${focusControls.canMoveUp ? '' : 'disabled'} aria-label="Move up" title="Move up">\u25B2</button>
         <button class="icon-btn" data-action="focus-down" ${focusControls.canMoveDown ? '' : 'disabled'} aria-label="Move down" title="Move down">\u25BC</button>
       </div>`
    : '';

  const statusLabel = STATUS_LABEL[item.status] ?? item.status;
  const kindLabel = KIND_LABEL[item.kind] ?? item.kind;
  const rbCount = activeRoadblockCount(item);
  const rbBadge = rbCount
    ? `<span class="roadblock-count" aria-label="${rbCount} active roadblock${rbCount === 1 ? '' : 's'}">${rbCount}</span>`
    : '';
  const stepCount = pendingStepCount(item);
  const stepBadge = stepCount
    ? `<span class="roadblock-count step-count" aria-label="${stepCount} step${stepCount === 1 ? '' : 's'} to do">${stepCount}</span>`
    : '';
  const daysLabel = daysSinceLabel(item.createdAt);

  article.innerHTML = `
    <div class="row between item-head wrap gap-sm">
      <div class="row gap-sm item-title">
        ${pinBtn}
        <h3>${escape(item.title)}</h3>
      </div>
      <div class="row gap-sm item-meta">
        ${dueChip}
        <span class="chip chip-soft" title="What kind of item">${kindLabel}</span>
      </div>
    </div>
    <div class="row gap-sm item-sub muted wrap">
      <span class="status-dot ${STATUS_DOT[item.status] ?? ''}" aria-hidden="true"></span>
      <span title="Current state">${statusLabel}</span>
      <span aria-hidden="true">\u00b7</span>
      <span title="${new Date(item.lastTouchedAt).toLocaleString()}">last touched ${relativeTime(item.lastTouchedAt)}</span>
      ${item.waitingSince ? `<span aria-hidden="true">\u00b7</span><span>waiting ${relativeTime(item.waitingSince)}</span>` : ''}
      ${item.snoozeUntil && item.status === 'snoozed' ? `<span aria-hidden="true">\u00b7</span><span>comes back ${relativeTime(item.snoozeUntil)}</span>` : ''}
    </div>
    <p class="item-next"><span class="muted">Next step:</span> ${escape(item.nextAction || '\u2014 none written \u2014')}</p>
    <div class="item-roadblocks" title="Created ${new Date(item.createdAt).toLocaleString()}">
      <span class="item-roadblocks-age">${daysLabel}</span>
      <button type="button" class="roadblock-link" data-action="roadblocks" title="Write down what's blocking this and how to get past it">
        What are the roadblocks?${rbBadge}
      </button>
      <button type="button" class="roadblock-link" data-action="steps" title="Break this task into smaller, concrete steps">
        Break the steps down${stepBadge}
      </button>
    </div>
    ${people || tags ? `<div class="row gap-sm wrap item-foot">${people}${tags}</div>` : ''}
    <div class="row gap-sm wrap item-actions">
      ${focusReorder}
      <button data-action="done" title="Mark finished" aria-label="Mark done">Done</button>
      <button data-action="waiting" title="I\u2019m waiting on a person for this">Waiting</button>
      <button data-action="active" title="I\u2019m actively working on it">Working on it</button>
      <button data-action="snooze" aria-haspopup="menu" title="Hide this item until a date you pick">Hide until\u2026</button>
      <button data-action="block-time" title="Block time on your Google Calendar to work on this">Block time\u2026</button>
      <button data-action="send-to-board" title="Send this item to a Trello-style board as a card">Send to board\u2026</button>
      <button data-action="edit" aria-label="Edit details" title="Open full details">Edit\u2026</button>
    </div>
  `;

  article.addEventListener('click', async (event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>('[data-action]');
    if (!target) return;
    const action = target.dataset.action;
    if (!action) return;
    event.stopPropagation();

    if (action === 'toggle-pin') {
      const pinned = !item.pinned;
      if (pinned) {
        // Hydrate so focusList() (which reads off the store cache) is accurate.
        await itemStore.list();
        const focus = itemStore.focusList();
        if (focus.length >= 3) {
          await showToast({
            message: 'Today already has 3 priorities. Unpin one first.',
          });
          return;
        }
      }
      void itemStore.setPinned(item.id, pinned);
      void onChange();
      return;
    }
    if (action === 'focus-up' || action === 'focus-down') {
      // reorderFocus revalidates from the server (the swap rules live there).
      // Awaited so the re-render reads the new order in one pass.
      await itemStore.reorderFocus(item.id, action === 'focus-up' ? -1 : 1);
      void onChange();
      return;
    }
    if (action === 'done') {
      const prev = { ...item };
      void itemStore.setStatus(item.id, 'done');
      void onChange();
      void showToast({
        message: `Marked "${item.title}" done.`,
        actionLabel: 'Undo',
        onAction: () => {
          void itemStore.upsert({
            ...prev,
            status: prev.status,
            completedAt: undefined,
          });
          void onChange();
        },
      });
      return;
    }
    if (action === 'waiting') {
      void itemStore.setStatus(item.id, 'waiting');
      void onChange();
      return;
    }
    if (action === 'active') {
      void itemStore.setStatus(item.id, 'active');
      void onChange();
      return;
    }
    if (action === 'snooze') {
      openSnoozeMenu({ anchor: target, item, onChange });
      return;
    }
    if (action === 'edit') {
      openEditModal({ item, onSaved: onChange });
      return;
    }
    if (action === 'block-time') {
      const workspace = await workspaceApi.getActive();
      if (!workspace) return;
      // Prime the cache — itemCard can render long before the user visits the
      // Calendar or Settings page, so the sync check below can't be trusted.
      await refreshGoogleStatus(workspace.id);
      if (!isCalendarSignedIn(workspace.id)) {
        await showToast({
          message: 'Connect Google on the Calendar tab first.',
          actionLabel: 'Open Calendar',
          onAction: () => {
            window.location.hash = 'calendar';
          },
        });
        return;
      }
      const notes = [
        item.nextAction ? `Next step: ${item.nextAction}` : '',
        item.notes,
      ]
        .filter(Boolean)
        .join('\n\n');
      openEventEditor({
        mode: 'create',
        workspaceId: workspace.id,
        defaultStart: nextQuarterHour(),
        preseed: {
          summary: `Work on: ${item.title}`,
          description: notes,
        },
        onSaved: async () => {
          await showToast({ message: `Blocked time for "${item.title}".` });
        },
      });
      return;
    }
    if (action === 'send-to-board') {
      await openSendToBoardMenu(item);
      return;
    }
    if (action === 'roadblocks') {
      openRoadblocksModal({ item, onSaved: onChange });
      return;
    }
    if (action === 'steps') {
      openStepsModal({ item, onSaved: onChange });
      return;
    }
  });

  return article;
}

function endOfToday() {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  return d.getTime();
}

function nextQuarterHour(): Date {
  const fifteen = 15 * 60 * 1000;
  return new Date(Math.ceil(Date.now() / fifteen) * fifteen);
}

function escape(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
