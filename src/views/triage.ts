import { itemStore } from '../state/itemStore';
import { showToast } from '../components/toast';
import { daysFromNowIso, relativeTime } from '../utils/time';

export async function renderTriage(onChange: () => Promise<void>) {
  const root = document.createElement('section');
  root.className = 'stack gap view-triage';
  const queue = await itemStore.staleForReview();
  let index = 0;

  const paint = async () => {
    if (!queue.length || index >= queue.length) {
      root.innerHTML = `
        <header class="view-header">
          <h1>Cleanup</h1>
          <p class="muted">Go through ignored items one at a time and decide what to do.</p>
        </header>
        <section class="card empty-state">
          <h2>All clear.</h2>
          <p class="muted">Nothing old left to deal with. Come back in a week or two.</p>
        </section>
      `;
      return;
    }
    const item = queue[index];
    root.innerHTML = `
      <header class="view-header">
        <h1>Cleanup</h1>
        <p class="muted">Item ${index + 1} of ${queue.length}. For each one, pick the action that fits \u2014 don\u2019t overthink it.</p>
      </header>
      <div class="card how-strip small muted">
        <strong>What the buttons mean:</strong>
        <span><strong>Keep going</strong> = still relevant, refresh it.</span>
        <span><strong>Hide 1 week</strong> = out of sight, comes back in 7 days.</span>
        <span><strong>Put on hold</strong> = not now, maybe later.</span>
        <span><strong>Done</strong> = finished or no longer needed.</span>
        <span><strong>Skip</strong> = deal with it another day.</span>
      </div>
      <article class="card triage-card">
        <div class="row between wrap gap-sm">
          <h2>${escape(item.title)}</h2>
          <span class="chip chip-soft">${kindLabel(item.kind)}</span>
        </div>
        <p class="muted small">You last opened or edited this ${relativeTime(item.lastTouchedAt)}.</p>
        <p><strong>Next step:</strong> ${escape(item.nextAction || '\u2014 you didn\u2019t write one \u2014')}</p>
        ${item.notes ? `<pre class="triage-notes">${escape(item.notes)}</pre>` : ''}
        <div class="row gap-sm wrap">
          <button data-action="keep" class="primary">Keep going</button>
          <button data-action="snooze">Hide 1 week</button>
          <button data-action="park">Put on hold</button>
          <button data-action="done">Done</button>
          <button data-action="skip">Skip</button>
        </div>
      </article>
    `;
    root.querySelectorAll<HTMLButtonElement>('button[data-action]').forEach((button) => {
      button.addEventListener('click', async () => {
        const action = button.dataset.action;
        // Cache is updated synchronously inside each call; the network fires
        // in the background. Triage is rapid-fire, so we don't wait.
        if (action === 'keep') void itemStore.setStatus(item.id, 'active');
        if (action === 'park') void itemStore.setStatus(item.id, 'parked');
        if (action === 'done') void itemStore.setStatus(item.id, 'done');
        if (action === 'snooze') {
          void itemStore.upsert({
            ...item,
            status: 'snoozed',
            snoozeUntil: daysFromNowIso(7),
          });
        }
        if (action !== 'skip') {
          void showToast({ message: `Cleaned up "${item.title}".` });
          void onChange();
        }
        index += 1;
        await paint();
      });
    });
  };

  await paint();
  return root;
}

function kindLabel(kind: string): string {
  if (kind === 'task') return 'Quick task';
  if (kind === 'project') return 'Project';
  if (kind === 'followup') return 'Follow-up';
  if (kind === 'inbox') return 'Unsorted';
  return kind;
}

function escape(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
