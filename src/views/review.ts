import { itemStore } from '../state/itemStore';
import { createItemCard } from '../components/itemCard';
import { showToast } from '../components/toast';
import type { Item } from '../types';
import { relativeTime, startOfWeek } from '../utils/time';

export async function renderReview(onChange: () => Promise<void>) {
  const root = document.createElement('section');
  root.className = 'stack gap view-review';

  const weekStartIso = startOfWeek().toISOString();
  const [items, completed, staleList] = await Promise.all([
    itemStore.list(),
    itemStore.completedSince(weekStartIso),
    itemStore.staleForReview(),
  ]);
  // Derived from the cache, no round-trip.
  const focus = itemStore.focusList();
  const stillOpen = items
    .filter(
      (it) =>
        it.status !== 'done' &&
        it.kind !== 'inbox' &&
        !staleList.some((s) => s.id === it.id),
    )
    .sort((a, b) => new Date(b.lastTouchedAt).getTime() - new Date(a.lastTouchedAt).getTime());

  root.innerHTML = `
    <header class="view-header">
      <h1>This Week</h1>
      <p class="muted">A recap of your week, plus a one-click way to pick next week\u2019s priorities. Do this every Friday or Sunday.</p>
    </header>
    <div class="card how-strip small muted">
      <strong>Week of ${new Date(weekStartIso).toLocaleDateString()}.</strong> Scroll through, pat yourself on the back, then click <em>Plan next week</em> to pre-fill Today with what to tackle next.
    </div>
    <div class="row gap-sm wrap review-actions">
      <button id="plan-next" class="primary" title="Auto-pin up to 3 items to the Today screen for next week">Plan next week</button>
      <a class="button-like" href="#triage" title="Go through ignored items one at a time">Start Cleanup</a>
    </div>
    <div class="grid two">
      <section class="card review-section" aria-labelledby="review-completed">
        <header class="row between">
          <div>
            <h2 id="review-completed">Finished this week</h2>
            <p class="muted">Small wins still count.</p>
          </div>
          <span class="chip chip-soft">${completed.length}</span>
        </header>
        <div id="completed-list" class="stack gap-sm"></div>
      </section>
      <section class="card review-section" aria-labelledby="review-open">
        <header class="row between">
          <div>
            <h2 id="review-open">Still in progress</h2>
            <p class="muted">Moving along but not done. Normal.</p>
          </div>
          <span class="chip chip-soft">${stillOpen.length}</span>
        </header>
        <div id="open-list" class="stack gap-sm"></div>
      </section>
    </div>
    <section class="card review-section" aria-labelledby="review-decision">
      <header class="row between">
        <div>
          <h2 id="review-decision">You need to decide on these</h2>
          <p class="muted">${
            staleList.length
              ? 'These sat untouched for a while. For each one: keep going, put on hold, or kill it.'
              : 'Nothing is sitting untouched. Clean slate.'
          }</p>
        </div>
        <span class="chip chip-soft">${staleList.length}</span>
      </header>
      <div id="decision-list" class="stack gap-sm"></div>
    </section>
  `;

  const completedList = root.querySelector<HTMLElement>('#completed-list')!;
  if (!completed.length) {
    completedList.innerHTML = `<p class="muted empty-inline">Nothing finished this week yet. That\u2019s fine \u2014 close something from Today to start the count.</p>`;
  } else {
    for (const item of completed.slice(0, 20)) {
      const row = document.createElement('div');
      row.className = 'completed-row';
      row.innerHTML = `
        <span class="status-dot dot-done" aria-hidden="true"></span>
        <span class="completed-title">${escape(item.title)}</span>
        <span class="muted small">${item.completedAt ? relativeTime(item.completedAt) : ''}</span>
      `;
      completedList.appendChild(row);
    }
    if (completed.length > 20) {
      const more = document.createElement('p');
      more.className = 'muted small';
      more.textContent = `\u2026and ${completed.length - 20} more.`;
      completedList.appendChild(more);
    }
  }

  const openList = root.querySelector<HTMLElement>('#open-list')!;
  if (!stillOpen.length) {
    openList.innerHTML = `<p class="muted empty-inline">Nothing open. Enjoy the calm.</p>`;
  } else {
    stillOpen.slice(0, 8).forEach((item) => openList.appendChild(createItemCard({ item, onChange })));
    if (stillOpen.length > 8) {
      const more = document.createElement('p');
      more.className = 'muted small';
      more.textContent = `\u2026and ${stillOpen.length - 8} more.`;
      openList.appendChild(more);
    }
  }

  const decisionList = root.querySelector<HTMLElement>('#decision-list')!;
  if (!staleList.length) {
    decisionList.innerHTML = `<p class="muted empty-inline">Nothing is waiting for a decision. You\u2019re current.</p>`;
  } else {
    staleList.forEach((item) => decisionList.appendChild(createItemCard({ item, onChange })));
  }

  root.querySelector<HTMLButtonElement>('#plan-next')!.addEventListener('click', async () => {
    await planNextWeek(focus, staleList, stillOpen);
    await onChange();
  });

  return root;
}

async function planNextWeek(currentFocus: Item[], stale: Item[], open: Item[]) {
  const available = 3 - currentFocus.length;
  if (available <= 0) {
    await showToast({ message: 'Today already has 3 priorities pinned. Unpin one first.' });
    return;
  }
  const taken = new Set(currentFocus.map((f) => f.id));
  const candidates: Item[] = [];
  for (const item of stale) {
    if (candidates.length >= available) break;
    if (!taken.has(item.id)) candidates.push(item);
  }
  if (candidates.length < available) {
    for (const item of open) {
      if (candidates.length >= available) break;
      if (taken.has(item.id)) continue;
      if (!item.dueDate) continue;
      candidates.push(item);
    }
  }
  if (!candidates.length) {
    await showToast({ message: 'Nothing obvious to pin. Pick manually from Today.' });
    return;
  }
  for (const item of candidates) void itemStore.setPinned(item.id, true);
  void showToast({
    message: `Pinned ${candidates.length} item${candidates.length > 1 ? 's' : ''} to next week.`,
  });
  window.location.hash = 'today';
}

function escape(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
