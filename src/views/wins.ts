import { boardApi } from '../api';
import { itemStore } from '../state/itemStore';
import { openConfirm } from '../components/confirm';
import { openChecklistModalForBoardCard } from '../components/boardCardModals';
import { createLogWinChip } from '../components/logWinChip';
import { openStepsModal } from '../components/stepsModal';
import { showToast } from '../components/toast';
import { renderWinsChart } from '../components/winsChart';
import { renderFocusChart, type FocusChartGranularity } from '../components/focusChart';
import type { BoardCard, Item } from '../types';
import { deleteFocusLogEntry, getFocusLog, type FocusLogEntry } from '../utils/focusLog';
import { relativeTime, startOfMonth, startOfWeek, startOfYear } from '../utils/time';
import {
  bucketize,
  computeStreak,
  computeTrend,
  longestStreak,
  personalBestIndex,
  pointsFor,
  type ChartCategory,
  type ChartMode,
  type Granularity,
} from '../utils/winsBuckets';
import {
  filterEventsByCategory,
  filterEventsSince,
  isBoardWin,
  mergeWinEvents,
  sumEventPoints,
  type WinEvent,
} from '../utils/winsEvents';

// "Wins" = the gamified ledger of things you've either finished or planned.
// Finishing a task / step earns Finish points (importance + difficulty for
// a whole task, a flat +1 for a single step). Breaking a task down into
// steps earns Breakdown points (+1 per step you draft). The chart can show
// either stream or a combined total — same view, three lenses.
//
// Nothing is stored in a separate event log; every event is derived from
// live planner Items and standalone board cards (not linked to an item).
// Undo is honest — archive a card again or delete it and the credit shifts.

type Range = 'week' | 'month' | 'year' | 'all';
type FocusRange = 'today' | Range;

const RANGE_LABEL: Record<Range, string> = {
  week: 'This week',
  month: 'This month',
  year: 'This year',
  all: 'All time',
};

const FOCUS_RANGE_LABEL: Record<FocusRange, string> = {
  today: 'Today',
  week: 'This week',
  month: 'This month',
  year: 'This year',
  all: 'All time',
};

const FOCUS_GRAN_LABEL: Record<FocusChartGranularity, string> = {
  daily: 'Daily',
  weekly: 'Weekly',
  monthly: 'Monthly',
};

const GRAN_LABEL: Record<Granularity, string> = {
  daily: 'Daily',
  weekly: 'Weekly',
  monthly: 'Monthly',
  yearly: 'Yearly',
  overall: 'Overall',
};

const GRAN_PERIOD_WORD: Record<Granularity, string> = {
  daily: 'day',
  weekly: 'week',
  monthly: 'month',
  yearly: 'year',
  overall: 'period',
};

const CATEGORY_LABEL: Record<ChartCategory, string> = {
  total: 'Total',
  capture: 'Capture',
  breakdown: 'Breakdown',
  finish: 'Finish',
};

const CATEGORY_NOUN: Record<ChartCategory, string> = {
  total: 'total points',
  capture: 'capture points',
  breakdown: 'breakdown points',
  finish: 'finish points',
};

// Order tabs in the natural lifecycle of a task: capture -> break down ->
// finish. The "Total" tab leads since it's the default everything-on view.
const CATEGORY_ORDER: ChartCategory[] = ['total', 'capture', 'breakdown', 'finish'];

export async function renderWins(onChange: () => Promise<void>) {
  const root = document.createElement('section');
  root.className = 'stack gap view-wins';

  const weekStart = startOfWeek();
  // Pull the longest window once, then derive events locally. A single
  // list() call keeps this view cheap even with years of history; the
  // client already holds every item in memory.
  const allItems = await itemStore.list();
  const boardCards = await boardApi.listCardsForWorkspace();
  const events = mergeWinEvents(allItems, boardCards);
  const focusLog = getFocusLog();

  const monthStart = startOfMonth();
  const yearStart = startOfYear();

  const byRange: Record<Range, WinEvent[]> = {
    week: filterEventsSince(events, weekStart),
    month: filterEventsSince(events, monthStart),
    year: filterEventsSince(events, yearStart),
    all: events,
  };

  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);

  const focusByRange: Record<FocusRange, FocusLogEntry[]> = {
    today: filterFocusSince(focusLog, todayStart),
    week: filterFocusSince(focusLog, weekStart),
    month: filterFocusSince(focusLog, monthStart),
    year: filterFocusSince(focusLog, yearStart),
    all: focusLog,
  };

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const streak = computeStreak(events);

  root.innerHTML = `
    <header class="view-header view-header-with-action">
      <div class="view-header-text">
        <h1>Wins</h1>
        <p class="muted">Every capture, plan, and finish in one ledger. Points come from three places: <strong>capture points</strong> when you note a task down, <strong>breakdown points</strong> when you sketch out the steps, and <strong>finish points</strong> when you actually do the thing.</p>
      </div>
      <div class="view-header-actions" data-role="log-win-slot"></div>
    </header>
    <div class="card how-strip small muted">
      <strong>How points work.</strong> Adding any planner task earns <strong>+1 capture</strong>; adding a <strong>board card</strong> earns capture too (unless it is linked from the planner \u2014 same task, one capture). Each step or checklist line earns <strong>+1 breakdown</strong>. Finishing a step/checklist line earns <strong>+1 finish</strong>; finishing or archiving a whole card or item earns importance + difficulty (each 1\u201310; unrated finishes count as 1 pt). Deleting or reversing something reclaims those points.
    </div>
    <section class="card wins-chart-card">
      <header class="wins-chart-header">
        <div class="wins-chart-headline">
          <span class="wins-chart-total" id="wins-chart-total">0</span>
          <span class="wins-chart-total-unit" id="wins-chart-total-unit">points</span>
          <span class="wins-chart-total-sub muted small" id="wins-chart-sub"></span>
          <span class="wins-chart-trend" id="wins-chart-trend" hidden></span>
        </div>
        <div class="wins-chart-streak" id="wins-chart-streak"${streak > 0 ? '' : ' hidden'}>
          <span class="wins-streak-flame" aria-hidden="true"></span>
          <span class="wins-streak-text">${streak}-day streak</span>
        </div>
      </header>
      <div class="wins-chart-controls">
        <div class="wins-range-tabs wins-cat-tabs" role="tablist" aria-label="Point category">
          ${CATEGORY_ORDER.map(
            (c) => `
            <button
              type="button"
              class="wins-range-tab wins-cat-tab wins-cat-${c}"
              role="tab"
              aria-selected="${c === 'total' ? 'true' : 'false'}"
              data-cat="${c}"
            >${CATEGORY_LABEL[c]}</button>`,
          ).join('')}
        </div>
        <div class="wins-range-tabs wins-gran-tabs" role="tablist" aria-label="Chart granularity">
          ${(['daily', 'weekly', 'monthly', 'yearly', 'overall'] as Granularity[])
            .map(
              (g) => `
            <button
              type="button"
              class="wins-range-tab"
              role="tab"
              aria-selected="${g === 'weekly' ? 'true' : 'false'}"
              data-gran="${g}"
            >${GRAN_LABEL[g]}</button>`,
            )
            .join('')}
        </div>
        <div class="wins-mode-toggle" role="group" aria-label="Chart mode">
          <button type="button" class="wins-mode-btn" data-mode="period" aria-pressed="true">Per period</button>
          <button type="button" class="wins-mode-btn" data-mode="cumulative" aria-pressed="false">Cumulative</button>
        </div>
      </div>
      <div class="wins-chart-slot" id="wins-chart-slot"></div>
    </section>
    <section class="wins-summary-grid">
      ${(['week', 'month', 'year', 'all'] as Range[])
        .map((r) => {
          const evs = byRange[r];
          const capturePts = sumEventPoints(evs, 'capture');
          const breakdownPts = sumEventPoints(evs, 'breakdown');
          const finishPts = sumEventPoints(evs, 'finish');
          const total = capturePts + breakdownPts + finishPts;
          const captureCount = evs.filter((e) => e.category === 'capture').length;
          const breakdownCount = evs.filter((e) => e.category === 'breakdown').length;
          const finishCount = evs.filter((e) => e.category === 'finish').length;
          const longest = longestStreak(evs);
          const streakTitle =
            r === 'all'
              ? 'Longest run of consecutive days with any win'
              : `Longest run of consecutive days with any win in ${RANGE_LABEL[r].toLowerCase()}`;
          return `
            <div class="card wins-summary-card" data-range="${r}">
              <div class="wins-summary-label muted small">${RANGE_LABEL[r]}</div>
              <div class="wins-summary-points"><span class="wins-points-value">${total}</span><span class="wins-points-unit">point${total === 1 ? '' : 's'}</span></div>
              <div class="wins-summary-streak" title="${streakTitle}">
                <span class="wins-streak-flame" aria-hidden="true"></span>
                <span class="wins-summary-streak-text">Longest streak: <strong>${longest}</strong> day${longest === 1 ? '' : 's'}</span>
              </div>
              <div class="wins-summary-split">
                <span class="wins-summary-chip is-capture" title="Points from capturing/creating tasks"><span class="wins-summary-chip-dot" aria-hidden="true"></span>${capturePts} capture<span class="wins-summary-chip-count muted">\u00b7 ${captureCount}</span></span>
                <span class="wins-summary-chip is-breakdown" title="Points from breaking tasks down into steps"><span class="wins-summary-chip-dot" aria-hidden="true"></span>${breakdownPts} breakdown<span class="wins-summary-chip-count muted">\u00b7 ${breakdownCount}</span></span>
                <span class="wins-summary-chip is-finish" title="Points from finishing tasks and steps"><span class="wins-summary-chip-dot" aria-hidden="true"></span>${finishPts} finish<span class="wins-summary-chip-count muted">\u00b7 ${finishCount}</span></span>
              </div>
            </div>`;
        })
        .join('')}
    </section>
    <section class="card wins-focus-card">
      <header class="wins-focus-header">
        <div class="wins-focus-headline">
          <h2>Focus time</h2>
          <p class="muted small">Logged from Focus Mode sessions. Each minute earns 1 point, then 2 after 5 min, 3 after 15, 4 after 30, 5 after 60, 6 after 90.</p>
        </div>
      </header>
      <div class="wins-focus-totals">
        ${(['today', 'week', 'month', 'year', 'all'] as FocusRange[])
          .map((r) => {
            const t = focusTotals(focusByRange[r]);
            return `
              <div class="wins-focus-stat" data-range="${r}">
                <div class="wins-focus-stat-label muted small">${FOCUS_RANGE_LABEL[r]}</div>
                <div class="wins-focus-stat-time">${formatFocusDuration(t.ms)}</div>
                <div class="wins-focus-stat-points"><span class="wins-points-value">${t.points}</span><span class="wins-points-unit">point${t.points === 1 ? '' : 's'}</span></div>
                <div class="wins-focus-stat-sub muted small">${t.sessions} session${t.sessions === 1 ? '' : 's'}</div>
              </div>`;
          })
          .join('')}
      </div>
      <div class="wins-focus-chart-wrap">
        <div class="wins-focus-chart-controls">
          <div class="wins-range-tabs wins-focus-gran-tabs" role="tablist" aria-label="Focus chart granularity">
            ${(['daily', 'weekly', 'monthly'] as FocusChartGranularity[])
              .map(
                (g) => `
              <button
                type="button"
                class="wins-range-tab"
                role="tab"
                aria-selected="${g === 'daily' ? 'true' : 'false'}"
                data-focus-gran="${g}"
              >${FOCUS_GRAN_LABEL[g]}</button>`,
              )
              .join('')}
          </div>
        </div>
        <div class="wins-focus-chart-slot" id="wins-focus-chart-slot"></div>
      </div>
      <div id="wins-focus-list-slot"></div>
    </section>
    <section class="card wins-list-card">
      <header class="wins-list-header">
        <div class="wins-list-head-left">
          <h2 id="wins-list-title">${RANGE_LABEL.week}</h2>
          <p class="muted small" id="wins-list-sub"></p>
        </div>
        <div class="wins-list-head-controls">
          <div class="wins-range-tabs wins-list-cat-tabs" role="tablist" aria-label="Filter list by category">
            ${CATEGORY_ORDER.map(
              (c) => `
              <button
                type="button"
                class="wins-range-tab wins-cat-tab wins-cat-${c}"
                role="tab"
                aria-selected="${c === 'total' ? 'true' : 'false'}"
                data-list-cat="${c}"
              >${CATEGORY_LABEL[c]}</button>`,
            ).join('')}
          </div>
          <div class="wins-range-tabs" role="tablist" aria-label="Time range">
            ${(['week', 'month', 'year', 'all'] as Range[])
              .map(
                (r) => `
              <button
                type="button"
                class="wins-range-tab"
                role="tab"
                aria-selected="${r === 'week' ? 'true' : 'false'}"
                data-range="${r}"
              >${RANGE_LABEL[r]}</button>`,
              )
              .join('')}
          </div>
        </div>
      </header>
      <div id="wins-list" class="wins-list"></div>
    </section>
  `;

  const logWinSlot = root.querySelector<HTMLElement>('[data-role="log-win-slot"]');
  if (logWinSlot) {
    logWinSlot.appendChild(createLogWinChip({ onLogged: onChange }));
  }

  const focusChartSlot = root.querySelector<HTMLElement>('#wins-focus-chart-slot');
  const focusGranTabs = root.querySelectorAll<HTMLButtonElement>(
    '.wins-focus-gran-tabs .wins-range-tab[data-focus-gran]',
  );
  let focusGranularity: FocusChartGranularity = 'daily';
  const renderFocusChartInto = () => {
    if (!focusChartSlot) return;
    focusChartSlot.innerHTML = '';
    focusChartSlot.appendChild(
      renderFocusChart({
        entries: focusLog,
        granularity: focusGranularity,
        reduceMotion,
      }),
    );
  };
  focusGranTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      const g = tab.dataset.focusGran as FocusChartGranularity;
      if (g === focusGranularity) return;
      focusGranularity = g;
      focusGranTabs.forEach((t) => t.setAttribute('aria-selected', t === tab ? 'true' : 'false'));
      renderFocusChartInto();
    });
  });
  renderFocusChartInto();

  const focusListSlot = root.querySelector<HTMLElement>('#wins-focus-list-slot')!;
  const renderFocusListInto = () => {
    const log = getFocusLog();
    if (log.length === 0) {
      focusListSlot.innerHTML = `<div class="wins-empty"><p class="muted">No focus sessions logged yet.</p><p class="muted small">Start one from the Focus Mode chip — every minute earns points, more per minute the longer you stay locked in.</p></div>`;
    } else {
      focusListSlot.innerHTML = `<div class="wins-focus-list">${log
        .slice()
        .sort((a, b) => new Date(b.endedAt).getTime() - new Date(a.endedAt).getTime())
        .slice(0, 10)
        .map((entry) => renderFocusRow(entry, allItems, boardCards))
        .join('')}</div>`;
    }
  };
  renderFocusListInto();

  focusListSlot.addEventListener('click', async (ev) => {
    const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>(
      '[data-act="delete-focus"]',
    );
    if (!btn) return;
    const row = btn.closest<HTMLElement>('[data-focus-id]');
    const id = row?.dataset.focusId;
    if (!id) return;
    const confirmed = await openConfirm({
      title: 'Delete focus session?',
      message: 'This session and its points will be removed from your log.',
      confirmLabel: 'Delete',
    });
    if (!confirmed) return;
    deleteFocusLogEntry(id);
    await showToast({ message: 'Focus session deleted.' });
    await onChange();
  });

  const listEl = root.querySelector<HTMLElement>('#wins-list')!;
  const titleEl = root.querySelector<HTMLElement>('#wins-list-title')!;
  const subEl = root.querySelector<HTMLElement>('#wins-list-sub')!;
  const rangeTabs = root.querySelectorAll<HTMLButtonElement>(
    '.wins-list-card .wins-range-tab[data-range]',
  );
  const listCatTabs = root.querySelectorAll<HTMLButtonElement>(
    '.wins-list-card .wins-range-tab[data-list-cat]',
  );

  let listRange: Range = 'week';
  let listCategory: ChartCategory = 'total';

  const renderList = () => {
    const evs = filterEventsByCategory(byRange[listRange], listCategory);
    const points = sumEventPoints(evs);
    titleEl.textContent = `${RANGE_LABEL[listRange]} \u2014 ${CATEGORY_LABEL[listCategory]}`;
    subEl.textContent = evs.length
      ? `${evs.length} event${evs.length === 1 ? '' : 's'} \u00b7 ${points} point${points === 1 ? '' : 's'}`
      : emptyListSubtitle(listRange, listCategory);
    if (!evs.length) {
      listEl.innerHTML = `
        <div class="wins-empty">
          <p class="muted">${escape(emptyListMessage(listRange, listCategory))}</p>
          <p class="muted small">${escape(emptyListHint(listCategory))}</p>
        </div>
      `;
      return;
    }
    listEl.innerHTML = evs.map((ev) => renderEventRow(ev)).join('');
  };

  rangeTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      listRange = tab.dataset.range as Range;
      rangeTabs.forEach((t) =>
        t.setAttribute('aria-selected', t === tab ? 'true' : 'false'),
      );
      renderList();
    });
  });
  listCatTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      listCategory = tab.dataset.listCat as ChartCategory;
      listCatTabs.forEach((t) =>
        t.setAttribute('aria-selected', t === tab ? 'true' : 'false'),
      );
      renderList();
    });
  });

  renderList();

  // Row-level actions delegated from the list container. Each event kind
  // gets the most relevant subset:
  //   - finish-task: edit score, unfinish (back to Matrix), delete item
  //   - finish-step: unfinish step (clears the tick), delete step, reopen modal
  //   - breakdown:   delete step (also removes its finish if ticked), reopen
  // "Delete" on a step row tweaks the parent item's steps array rather
  // than touching the item itself — we preserve all other steps and the
  // item's own status.
  listEl.addEventListener('click', async (ev) => {
    const target = ev.target as HTMLElement | null;
    if (!target) return;
    const actionBtn = target.closest<HTMLButtonElement>('.wins-row-action');
    if (!actionBtn) return;
    const row = actionBtn.closest<HTMLElement>('.wins-row');
    const eventId = row?.dataset.eventId;
    if (!eventId) return;
    const evt = events.find((e) => e.id === eventId);
    if (!evt) return;
    const action = actionBtn.dataset.act;

    if (isBoardWin(evt)) {
      const card = evt.boardCard;

      if (action === 'open-steps') {
        openChecklistModalForBoardCard({ card, onSaved: onChange });
        return;
      }

      if (evt.kind === 'create-task') {
        if (action === 'edit') {
          openBoardScoreEditor(actionBtn, card, onChange);
          return;
        }
        if (action === 'delete-item') {
          const confirmed = await openConfirm({
            title: 'Delete board card?',
            message: `\u201C${card.title}\u201D will be removed entirely.`,
            confirmLabel: 'Delete card',
          });
          if (!confirmed) return;
          await boardApi.removeCard(card.id);
          await showToast({ message: `Deleted \u201C${card.title}\u201D.` });
          await onChange();
          return;
        }
        return;
      }

      if (evt.kind === 'finish-task') {
        if (action === 'edit') {
          openBoardScoreEditor(actionBtn, card, onChange);
          return;
        }
        if (action === 'unfinish') {
          await boardApi.patchCard(card.id, { completedAt: null });
          await showToast({ message: `Restored \u201C${card.title}\u201D from archive.` });
          await onChange();
          return;
        }
        if (action === 'delete') {
          const confirmed = await openConfirm({
            title: 'Delete this card?',
            message: `\u201C${card.title}\u201D will be removed.`,
            confirmLabel: 'Delete',
          });
          if (!confirmed) return;
          await boardApi.removeCard(card.id);
          await showToast({ message: `Deleted \u201C${card.title}\u201D.` });
          await onChange();
          return;
        }
        return;
      }

      if (!evt.stepId) return;
      const stepId = evt.stepId;

      if (action === 'unfinish') {
        const checklist = (card.checklist ?? []).map((line) =>
          line.id === stepId ? { ...line, done: false, completedAt: undefined } : line,
        );
        await boardApi.patchCard(card.id, { checklist });
        await showToast({ message: 'Un-marked that line.' });
        await onChange();
        return;
      }

      if (action === 'delete') {
        const title =
          evt.kind === 'breakdown' ? 'Delete this checklist line?' : 'Delete this checklist line?';
        const message =
          evt.kind === 'breakdown'
            ? `Removes \u201C${truncate(evt.stepText ?? '', 60)}\u201D from \u201C${card.title}\u201D. Its finish credit (if ticked) goes with it.`
            : `Removes \u201C${truncate(evt.stepText ?? '', 60)}\u201D from \u201C${card.title}\u201D.`;
        const confirmed = await openConfirm({ title, message, confirmLabel: 'Remove line' });
        if (!confirmed) return;
        const checklist = (card.checklist ?? []).filter((line) => line.id !== stepId);
        await boardApi.patchCard(card.id, { checklist: checklist.length ? checklist : null });
        await showToast({ message: 'Line removed.' });
        await onChange();
        return;
      }

      return;
    }

    const item = evt.item;

    if (action === 'open-steps') {
      openStepsModal({ item, onSaved: onChange });
      return;
    }

    if (evt.kind === 'create-task') {
      if (action === 'edit') {
        openScoreEditor(actionBtn, item, onChange);
        return;
      }
      if (action === 'delete-item') {
        const confirmed = await openConfirm({
          title: 'Delete this task?',
          message: `\u201C${item.title}\u201D will be removed entirely. Any breakdown and finish points it earned go with it.`,
          confirmLabel: 'Delete task',
        });
        if (!confirmed) return;
        void itemStore.remove(item.id);
        void showToast({ message: `Deleted \u201C${item.title}\u201D.` });
        void onChange();
        return;
      }
      return;
    }

    if (evt.kind === 'finish-task') {
      if (action === 'edit') {
        openScoreEditor(actionBtn, item, onChange);
        return;
      }
      if (action === 'unfinish') {
        void itemStore.upsert({
          ...item,
          status: 'active',
          completedAt: undefined,
        });
        void showToast({ message: `Un-finished \u201C${item.title}\u201D. Back on the Matrix.` });
        void onChange();
        return;
      }
      if (action === 'delete') {
        const confirmed = await openConfirm({
          title: 'Delete this win?',
          message: `\u201C${item.title}\u201D will be removed from your history. This cannot be undone.`,
          confirmLabel: 'Delete',
        });
        if (!confirmed) return;
        void itemStore.remove(item.id);
        void showToast({ message: `Deleted \u201C${item.title}\u201D.` });
        void onChange();
        return;
      }
      return;
    }

    if (!evt.stepId) return;
    const stepId = evt.stepId;

    if (action === 'unfinish') {
      const nextSteps = (item.steps ?? []).map((s) =>
        s.id === stepId ? { ...s, done: false, completedAt: undefined } : s,
      );
      void itemStore.upsert({ ...item, steps: nextSteps });
      void showToast({ message: 'Un-marked that step.' });
      void onChange();
      return;
    }

    if (action === 'delete') {
      const confirmLabel = 'Delete step';
      const title = evt.kind === 'breakdown' ? 'Delete this breakdown?' : 'Delete this step?';
      const message =
        evt.kind === 'breakdown'
          ? `Removes the step \u201C${truncate(evt.stepText ?? '', 60)}\u201D from \u201C${item.title}\u201D. Its finish credit (if ticked) goes with it.`
          : `Removes the step \u201C${truncate(evt.stepText ?? '', 60)}\u201D from \u201C${item.title}\u201D.`;
      const confirmed = await openConfirm({ title, message, confirmLabel });
      if (!confirmed) return;
      const nextSteps = (item.steps ?? []).filter((s) => s.id !== stepId);
      void itemStore.upsert({ ...item, steps: nextSteps });
      void showToast({ message: 'Step removed.' });
      void onChange();
      return;
    }
  });

  // --- Chart wiring ---------------------------------------------------------
  const chartSlot = root.querySelector<HTMLElement>('#wins-chart-slot')!;
  const totalEl = root.querySelector<HTMLElement>('#wins-chart-total')!;
  const totalUnitEl = root.querySelector<HTMLElement>('#wins-chart-total-unit')!;
  const subChartEl = root.querySelector<HTMLElement>('#wins-chart-sub')!;
  const trendEl = root.querySelector<HTMLElement>('#wins-chart-trend')!;
  const chartCard = root.querySelector<HTMLElement>('.wins-chart-card')!;
  const granTabs = root.querySelectorAll<HTMLButtonElement>(
    '.wins-chart-card .wins-gran-tabs .wins-range-tab',
  );
  const catTabs = root.querySelectorAll<HTMLButtonElement>(
    '.wins-chart-card .wins-cat-tabs .wins-range-tab',
  );
  const modeBtns = root.querySelectorAll<HTMLButtonElement>('.wins-mode-btn');

  let granularity: Granularity = 'weekly';
  let mode: ChartMode = 'period';
  let category: ChartCategory = 'total';
  let displayedTotal = 0;

  const renderChart = () => {
    const buckets = bucketize(events, granularity);
    const best = personalBestIndex(buckets, category);
    const trend = computeTrend(buckets, granularity, events, category);

    // Total shown in the headline: for period mode, sum of visible buckets
    // in the active category; for cumulative mode, the last bucket's
    // cumulative value (same thing by construction, kept explicit so
    // cumulative feels "anchored").
    const total =
      mode === 'cumulative' && buckets.length > 0
        ? pointsFor(buckets[buckets.length - 1], category, 'cumulative')
        : buckets.reduce((n, b) => n + pointsFor(b, category, 'period'), 0);

    chartCard.dataset.category = category;
    totalUnitEl.textContent = CATEGORY_NOUN[category];
    subChartEl.textContent = ` \u00b7 ${GRAN_LABEL[granularity].toLowerCase()} \u00b7 ${mode === 'cumulative' ? 'cumulative' : 'per ' + GRAN_PERIOD_WORD[granularity]}`;

    // Trend badge. Hidden when both windows are empty. Visible with an
    // absolute-only delta when the *previous* window was empty (pct would
    // be meaningless).
    const prevTotal = (() => {
      if (buckets.length === 0) return 0;
      return total - trend.delta;
    })();
    if (total === 0 && prevTotal === 0) {
      trendEl.hidden = true;
    } else {
      trendEl.hidden = false;
      trendEl.dataset.dir = trend.direction;
      const arrow =
        trend.direction === 'up' ? '\u2197' : trend.direction === 'down' ? '\u2198' : '\u2192';
      const deltaStr =
        trend.pct !== null
          ? `${trend.pct > 0 ? '+' : ''}${trend.pct}%`
          : `${trend.delta > 0 ? '+' : ''}${trend.delta} pt${Math.abs(trend.delta) === 1 ? '' : 's'}`;
      trendEl.innerHTML = `<span class="wins-chart-trend-arrow" aria-hidden="true">${arrow}</span><span>${deltaStr} vs prev</span>`;
    }

    chartSlot.innerHTML = '';
    chartSlot.appendChild(
      renderWinsChart({
        buckets,
        mode,
        category,
        bestIndex: best,
        reduceMotion,
      }),
    );

    animateCount(totalEl, displayedTotal, total, reduceMotion ? 0 : 700);
    displayedTotal = total;
  };

  granTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      const g = tab.dataset.gran as Granularity;
      if (g === granularity) return;
      granularity = g;
      granTabs.forEach((t) => t.setAttribute('aria-selected', t === tab ? 'true' : 'false'));
      renderChart();
    });
  });
  catTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      const c = tab.dataset.cat as ChartCategory;
      if (c === category) return;
      category = c;
      catTabs.forEach((t) => t.setAttribute('aria-selected', t === tab ? 'true' : 'false'));
      renderChart();
    });
  });
  modeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const m = btn.dataset.mode as ChartMode;
      if (m === mode) return;
      mode = m;
      modeBtns.forEach((b) => b.setAttribute('aria-pressed', b === btn ? 'true' : 'false'));
      renderChart();
    });
  });

  renderChart();

  return root;
}

function emptyListSubtitle(range: Range, category: ChartCategory): string {
  const r = RANGE_LABEL[range].toLowerCase();
  if (category === 'capture') return `Nothing captured ${r}.`;
  if (category === 'breakdown') return `No breakdowns ${r}.`;
  if (category === 'finish') return `No finishes ${r}.`;
  return `Nothing logged ${r}.`;
}
function emptyListMessage(range: Range, category: ChartCategory): string {
  const r = RANGE_LABEL[range].toLowerCase();
  if (category === 'capture') return `No tasks captured ${r}.`;
  if (category === 'breakdown') return `No tasks broken down ${r}.`;
  if (category === 'finish') return `Nothing finished ${r}.`;
  return `Nothing logged ${r}.`;
}
function emptyListHint(category: ChartCategory): string {
  if (category === 'capture')
    return 'Drop a thought into the Quick add box — every capture is +1; on Boards, add a standalone card.';
  if (category === 'breakdown')
    return 'Use "Break the steps down" on the Matrix or Boards, or checklist lines on board cards.';
  if (category === 'finish')
    return 'Finish a Matrix item, tick a step, or archive a board card / tick a checklist line.';
  return 'Every capture, breakdown, and finish lands here. Start anywhere.';
}

function renderEventRow(ev: WinEvent): string {
  const when = ev.timestamp ? relativeTime(ev.timestamp) : '';
  const whenTitle = ev.timestamp ? new Date(ev.timestamp).toLocaleString() : '';
  const kindLabel = kindLabelFor(ev);
  const kindClass = `wins-row-kind is-${ev.kind}`;
  const actions = renderRowActions(ev);

  let title = escape(ev.itemTitle);
  let sub = '';
  if (ev.kind === 'finish-task') {
    const scored = isBoardWin(ev) ? ev.boardCard : ev.item;
    const importanceBadge =
      typeof scored.importanceScore === 'number'
        ? `<span class="wins-row-score" title="Importance ${scored.importanceScore} of 10">I ${scored.importanceScore}</span>`
        : `<span class="wins-row-score is-unrated" title="No importance rating">I \u2014</span>`;
    const difficultyBadge =
      typeof scored.difficultyScore === 'number'
        ? `<span class="wins-row-score" title="Difficulty ${scored.difficultyScore} of 10">D ${scored.difficultyScore}</span>`
        : `<span class="wins-row-score is-unrated" title="No difficulty rating">D \u2014</span>`;
    sub = `<span class="wins-row-scores">${importanceBadge}${difficultyBadge}</span>`;
  } else if (ev.kind === 'create-task') {
    if (isBoardWin(ev)) {
      sub = `<span class="wins-row-meta muted small">Board card</span>`;
    } else {
      const kindWord = capitalise(ev.item.kind);
      const statusWord = capitalise(ev.item.status);
      sub = `<span class="wins-row-meta muted small">${escape(kindWord)} \u00b7 now ${escape(statusWord)}</span>`;
    }
  } else if (ev.stepText) {
    sub = `<span class="wins-row-steptext muted small">${escape(truncate(ev.stepText, 100))}</span>`;
  }

  return `
    <div class="wins-row is-${ev.kind}" data-event-id="${escapeAttr(ev.id)}" data-item-id="${escapeAttr(ev.itemId)}">
      <span class="wins-row-points" aria-label="${ev.points} point${ev.points === 1 ? '' : 's'}">+${ev.points}</span>
      <span class="${kindClass}">${escape(kindLabel)}</span>
      <div class="wins-row-body">
        <span class="wins-row-title">${title}</span>
        ${sub}
      </div>
      <span class="wins-row-when muted small" title="${escapeAttr(whenTitle)}">${when}</span>
      <div class="wins-row-actions" role="group" aria-label="Row actions">${actions}</div>
    </div>
  `;
}

function kindLabelFor(ev: WinEvent): string {
  if (ev.kind === 'create-task') return 'Captured';
  if (ev.kind === 'breakdown') return 'Broke it down';
  if (ev.kind === 'finish-step') return 'Finished step';
  return 'Finished task';
}

function renderRowActions(ev: WinEvent): string {
  if (ev.kind === 'finish-task') {
    const undoTitle = isBoardWin(ev)
      ? 'Restore card from archive'
      : 'Un-finish (send back to the Matrix)';
    return `
      <button type="button" class="wins-row-action" data-act="edit" title="Adjust points" aria-label="Adjust points">\u270E</button>
      <button type="button" class="wins-row-action" data-act="unfinish" title="${undoTitle}" aria-label="Un-finish">\u21BA</button>
      <button type="button" class="wins-row-action is-danger" data-act="delete" title="Delete from history" aria-label="Delete">\u2715</button>
    `;
  }
  if (ev.kind === 'create-task') {
    const delTitle = isBoardWin(ev) ? 'Delete board card' : 'Delete this task';
    return `
      <button type="button" class="wins-row-action" data-act="edit" title="Adjust importance / difficulty" aria-label="Adjust scores">\u270E</button>
      <button type="button" class="wins-row-action is-danger" data-act="delete-item" title="${delTitle}" aria-label="Delete task">\u2715</button>
    `;
  }
  const breakdownLabel = isBoardWin(ev)
    ? 'Open checklist on this board card'
    : 'Open the breakdown for this task';
  const openBtn = `<button type="button" class="wins-row-action" data-act="open-steps" title="${breakdownLabel}" aria-label="Open breakdown">\u270E</button>`;
  const unfinishBtn =
    ev.kind === 'finish-step'
      ? `<button type="button" class="wins-row-action" data-act="unfinish" title="Un-mark this step" aria-label="Un-mark step">\u21BA</button>`
      : '';
  const deleteBtn = `<button type="button" class="wins-row-action is-danger" data-act="delete" title="Remove this step" aria-label="Delete step">\u2715</button>`;
  return `${openBtn}${unfinishBtn}${deleteBtn}`;
}

// Inline popover with a 1-10 slider anchored to the edit button. Closes on
// save, cancel, outside click, or Escape. Triggers a parent refresh after
// saving so the chart, summary cards, and list all recompute.
function openScoreEditor(
  anchor: HTMLElement,
  item: Item,
  onChange: () => Promise<void>,
): void {
  document.querySelectorAll('.wins-score-popover').forEach((el) => el.remove());

  const pop = document.createElement('div');
  pop.className = 'wins-score-popover';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', 'Adjust points');
  const importanceInitial =
    typeof item.importanceScore === 'number' ? item.importanceScore : 5;
  const difficultyInitial =
    typeof item.difficultyScore === 'number' ? item.difficultyScore : 5;
  const importanceSetInitial = typeof item.importanceScore === 'number';
  const difficultySetInitial = typeof item.difficultyScore === 'number';
  pop.innerHTML = `
    <div class="wins-score-popover-head">
      <span>Points for <strong>${escape(truncate(item.title, 36))}</strong></span>
    </div>
    <div class="wins-score-popover-body">
      <div class="wins-score-row" data-slot="importance">
        <span class="wins-score-label">Importance</span>
        <input type="range" min="1" max="10" step="1" value="${importanceInitial}" class="wins-score-slider" data-score="importance" aria-label="Importance 1 to 10" />
        <div class="wins-score-value"><span class="wins-score-num" data-score-num="importance">${importanceSetInitial ? importanceInitial : '\u2014'}</span><span class="wins-score-unit">/ 10</span></div>
        <button type="button" class="wins-score-clear" data-score-clear="importance" title="Clear importance"${importanceSetInitial ? '' : ' hidden'}>Clear</button>
      </div>
      <div class="wins-score-row" data-slot="difficulty">
        <span class="wins-score-label">Difficulty</span>
        <input type="range" min="1" max="10" step="1" value="${difficultyInitial}" class="wins-score-slider" data-score="difficulty" aria-label="Difficulty 1 to 10" />
        <div class="wins-score-value"><span class="wins-score-num" data-score-num="difficulty">${difficultySetInitial ? difficultyInitial : '\u2014'}</span><span class="wins-score-unit">/ 10</span></div>
        <button type="button" class="wins-score-clear" data-score-clear="difficulty" title="Clear difficulty"${difficultySetInitial ? '' : ' hidden'}>Clear</button>
      </div>
    </div>
    <div class="wins-score-popover-foot">
      <button type="button" class="wins-score-cancel">Cancel</button>
      <button type="button" class="wins-score-save primary">Save</button>
    </div>
  `;

  // Anchor under the edit button. We position in viewport coords (fixed) so
  // the popover doesn't get clipped by the scrolling list card.
  document.body.appendChild(pop);
  positionPopover(pop, anchor);

  type ScoreKey = 'importance' | 'difficulty';
  const wireRow = (key: ScoreKey, initiallySet: boolean) => {
    const slider = pop.querySelector<HTMLInputElement>(`input[data-score="${key}"]`)!;
    const numEl = pop.querySelector<HTMLElement>(`[data-score-num="${key}"]`)!;
    const clearBtn = pop.querySelector<HTMLButtonElement>(`[data-score-clear="${key}"]`)!;
    const state = { set: initiallySet };
    const refresh = () => {
      if (state.set) {
        numEl.textContent = slider.value;
        clearBtn.hidden = false;
      } else {
        numEl.textContent = '\u2014';
        clearBtn.hidden = true;
      }
    };
    slider.addEventListener('input', () => {
      state.set = true;
      refresh();
    });
    clearBtn.addEventListener('click', () => {
      state.set = false;
      refresh();
    });
    return { slider, state };
  };
  const importance = wireRow('importance', importanceSetInitial);
  const difficulty = wireRow('difficulty', difficultySetInitial);

  const saveBtn = pop.querySelector<HTMLButtonElement>('.wins-score-save')!;
  const cancelBtn = pop.querySelector<HTMLButtonElement>('.wins-score-cancel')!;

  const close = () => {
    pop.remove();
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('pointerdown', onDocClick, true);
  };
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') close();
    if (ev.key === 'Enter') {
      ev.preventDefault();
      void commit();
    }
  };
  const onDocClick = (ev: PointerEvent) => {
    const t = ev.target as Node | null;
    if (!t) return;
    if (pop.contains(t) || anchor.contains(t as Node)) return;
    close();
  };
  const readScore = (s: { slider: HTMLInputElement; state: { set: boolean } }) =>
    s.state.set ? Math.max(1, Math.min(10, Number(s.slider.value) || 1)) : undefined;
  const commit = () => {
    close();
    void itemStore.upsert({
      ...item,
      importanceScore: readScore(importance),
      difficultyScore: readScore(difficulty),
    });
    void onChange();
  };

  saveBtn.addEventListener('click', commit);
  cancelBtn.addEventListener('click', close);
  document.addEventListener('keydown', onKey);
  setTimeout(() => document.addEventListener('pointerdown', onDocClick, true), 0);

  importance.slider.focus();
}

function openBoardScoreEditor(
  anchor: HTMLElement,
  card: BoardCard,
  onChange: () => Promise<void>,
): void {
  document.querySelectorAll('.wins-score-popover').forEach((el) => el.remove());

  const pop = document.createElement('div');
  pop.className = 'wins-score-popover';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', 'Adjust points');
  const importanceInitial =
    typeof card.importanceScore === 'number' ? card.importanceScore : 5;
  const difficultyInitial =
    typeof card.difficultyScore === 'number' ? card.difficultyScore : 5;
  const importanceSetInitial = typeof card.importanceScore === 'number';
  const difficultySetInitial = typeof card.difficultyScore === 'number';
  pop.innerHTML = `
    <div class="wins-score-popover-head">
      <span>Points for <strong>${escape(truncate(card.title, 36))}</strong></span>
    </div>
    <div class="wins-score-popover-body">
      <div class="wins-score-row" data-slot="importance">
        <span class="wins-score-label">Importance</span>
        <input type="range" min="1" max="10" step="1" value="${importanceInitial}" class="wins-score-slider" data-score="importance" aria-label="Importance 1 to 10" />
        <div class="wins-score-value"><span class="wins-score-num" data-score-num="importance">${importanceSetInitial ? importanceInitial : '\u2014'}</span><span class="wins-score-unit">/ 10</span></div>
        <button type="button" class="wins-score-clear" data-score-clear="importance" title="Clear importance"${importanceSetInitial ? '' : ' hidden'}>Clear</button>
      </div>
      <div class="wins-score-row" data-slot="difficulty">
        <span class="wins-score-label">Difficulty</span>
        <input type="range" min="1" max="10" step="1" value="${difficultyInitial}" class="wins-score-slider" data-score="difficulty" aria-label="Difficulty 1 to 10" />
        <div class="wins-score-value"><span class="wins-score-num" data-score-num="difficulty">${difficultySetInitial ? difficultyInitial : '\u2014'}</span><span class="wins-score-unit">/ 10</span></div>
        <button type="button" class="wins-score-clear" data-score-clear="difficulty" title="Clear difficulty"${difficultySetInitial ? '' : ' hidden'}>Clear</button>
      </div>
    </div>
    <div class="wins-score-popover-foot">
      <button type="button" class="wins-score-cancel">Cancel</button>
      <button type="button" class="wins-score-save primary">Save</button>
    </div>
  `;

  document.body.appendChild(pop);
  positionPopover(pop, anchor);

  type ScoreKey = 'importance' | 'difficulty';
  const wireRow = (key: ScoreKey, initiallySet: boolean) => {
    const slider = pop.querySelector<HTMLInputElement>(`input[data-score="${key}"]`)!;
    const numEl = pop.querySelector<HTMLElement>(`[data-score-num="${key}"]`)!;
    const clearBtn = pop.querySelector<HTMLButtonElement>(`[data-score-clear="${key}"]`)!;
    const state = { set: initiallySet };
    const refresh = () => {
      if (state.set) {
        numEl.textContent = slider.value;
        clearBtn.hidden = false;
      } else {
        numEl.textContent = '\u2014';
        clearBtn.hidden = true;
      }
    };
    slider.addEventListener('input', () => {
      state.set = true;
      refresh();
    });
    clearBtn.addEventListener('click', () => {
      state.set = false;
      refresh();
    });
    return { slider, state };
  };
  const importance = wireRow('importance', importanceSetInitial);
  const difficulty = wireRow('difficulty', difficultySetInitial);

  const saveBtn = pop.querySelector<HTMLButtonElement>('.wins-score-save')!;
  const cancelBtn = pop.querySelector<HTMLButtonElement>('.wins-score-cancel')!;

  const close = () => {
    pop.remove();
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('pointerdown', onDocClick, true);
  };
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') close();
    if (ev.key === 'Enter') {
      ev.preventDefault();
      void commit();
    }
  };
  const onDocClick = (ev: PointerEvent) => {
    const t = ev.target as Node | null;
    if (!t) return;
    if (pop.contains(t) || anchor.contains(t as Node)) return;
    close();
  };
  const readScore = (s: { slider: HTMLInputElement; state: { set: boolean } }) =>
    s.state.set ? Math.max(1, Math.min(10, Number(s.slider.value) || 1)) : undefined;
  const commit = async () => {
    close();
    await boardApi.patchCard(card.id, {
      importanceScore: readScore(importance) ?? null,
      difficultyScore: readScore(difficulty) ?? null,
    });
    await onChange();
  };

  saveBtn.addEventListener('click', commit);
  cancelBtn.addEventListener('click', close);
  document.addEventListener('keydown', onKey);
  setTimeout(() => document.addEventListener('pointerdown', onDocClick, true), 0);

  importance.slider.focus();
}

function positionPopover(pop: HTMLElement, anchor: HTMLElement): void {
  const rect = anchor.getBoundingClientRect();
  pop.style.position = 'fixed';
  pop.style.visibility = 'hidden';
  requestAnimationFrame(() => {
    const pw = pop.offsetWidth;
    const ph = pop.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let top = rect.bottom + 8;
    if (top + ph > vh - 8) top = Math.max(8, rect.top - ph - 8);
    let left = rect.right - pw;
    if (left < 8) left = 8;
    if (left + pw > vw - 8) left = vw - pw - 8;
    pop.style.top = `${top}px`;
    pop.style.left = `${left}px`;
    pop.style.visibility = 'visible';
  });
}

function filterFocusSince(entries: FocusLogEntry[], since: Date): FocusLogEntry[] {
  const ms = since.getTime();
  return entries.filter((e) => new Date(e.endedAt).getTime() >= ms);
}

function focusTotals(entries: FocusLogEntry[]): { ms: number; points: number; sessions: number } {
  let ms = 0;
  let points = 0;
  for (const entry of entries) {
    ms += entry.durationMs;
    points += entry.points;
  }
  return { ms, points, sessions: entries.length };
}

function formatFocusDuration(ms: number): string {
  if (ms < 60000) {
    if (ms <= 0) return '0m';
    return '<1m';
  }
  const totalMinutes = Math.floor(ms / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}m`;
  if (minutes === 0) return `${hours}h`;
  return `${hours}h ${minutes}m`;
}

function renderFocusRow(entry: FocusLogEntry, items: Item[], cards: BoardCard[]): string {
  const title = focusEntryTitle(entry, items, cards);
  const when = entry.endedAt ? relativeTime(entry.endedAt) : '';
  const whenTitle = entry.endedAt ? new Date(entry.endedAt).toLocaleString() : '';
  return `
    <div class="wins-focus-row" data-focus-id="${escapeAttr(entry.id)}">
      <span class="wins-focus-row-points" aria-label="${entry.points} point${entry.points === 1 ? '' : 's'}">+${entry.points}</span>
      <span class="wins-focus-row-time">${formatFocusDuration(entry.durationMs)}</span>
      <span class="wins-focus-row-title">${escape(title)}</span>
      <span class="wins-focus-row-when muted small" title="${escapeAttr(whenTitle)}">${when}</span>
      <span class="wins-row-actions">
        <button type="button" class="wins-row-action is-danger" data-act="delete-focus" aria-label="Delete focus session" title="Delete">&#x2715;</button>
      </span>
    </div>
  `;
}

function focusEntryTitle(entry: FocusLogEntry, items: Item[], cards: BoardCard[]): string {
  if (entry.currentItemId) {
    const item = items.find((i) => i.id === entry.currentItemId);
    if (item) return item.title;
    const card = cards.find((c) => c.id === entry.currentItemId);
    if (card) return card.title;
  }
  return 'Focus session';
}

function truncate(s: string, n: number): string {
  if (s.length <= n) return s;
  return s.slice(0, n - 1) + '\u2026';
}

function capitalise(s: string): string {
  if (!s) return s;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function escape(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// Tween a number from → to on a text node, using easeOutQuart so the
// animation settles confidently (rather than linearly coasting). 0-duration
// short-circuits to the final value for reduced-motion users.
function animateCount(el: HTMLElement, from: number, to: number, durationMs: number): void {
  if (durationMs <= 0 || from === to) {
    el.textContent = String(to);
    return;
  }
  const start = performance.now();
  const ease = (t: number) => 1 - Math.pow(1 - t, 4);
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / durationMs);
    const v = Math.round(from + (to - from) * ease(t));
    el.textContent = String(v);
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

