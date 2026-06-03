import { itemStore } from '../state/itemStore';
import { createItemCard } from '../components/itemCard';
import { createLogWinChip } from '../components/logWinChip';

export async function renderFollowups(onChange: () => Promise<void>) {
  const root = document.createElement('section');
  root.className = 'stack gap view-followups';

  const all = await itemStore.list();
  const followups = all.filter((item) => item.kind === 'followup' && item.status !== 'done');
  const waitingOnSomeone = followups.filter((item) => item.status === 'waiting');
  const waitingOnMe = followups.filter((item) => item.status !== 'waiting');
  const otherWaiting = all.filter((item) => item.status === 'waiting' && item.kind !== 'followup');

  root.innerHTML = `
    <header class="view-header view-header-with-action">
      <div class="view-header-text">
        <h1>Waiting</h1>
        <p class="muted">Anything blocked on a person. Use this to see who you're chasing \u2014 and who's chasing you.</p>
      </div>
      <div class="view-header-actions" data-role="log-win-slot"></div>
    </header>
    <div class="grid two">
      <section class="card">
        <header class="row between">
          <div>
            <h2>You\u2019re waiting on someone</h2>
            <p class="muted">The ball is in their court. You already sent the ask.</p>
          </div>
          <span class="chip chip-soft">${waitingOnSomeone.length}</span>
        </header>
        <div id="someone" class="stack gap-sm"></div>
      </section>
      <section class="card">
        <header class="row between">
          <div>
            <h2>Someone is waiting on you</h2>
            <p class="muted">You owe these people a reply or a next step.</p>
          </div>
          <span class="chip chip-soft">${waitingOnMe.length}</span>
        </header>
        <div id="me" class="stack gap-sm"></div>
      </section>
    </div>
    ${
      otherWaiting.length
        ? `
      <section class="card">
        <header class="row between">
          <div>
            <h2>Other things marked "waiting"</h2>
            <p class="muted">Tasks and projects you flagged as waiting, even though you didn\u2019t file them as follow-ups.</p>
          </div>
          <span class="chip chip-soft">${otherWaiting.length}</span>
        </header>
        <div id="other" class="stack gap-sm"></div>
      </section>`
        : ''
    }
  `;

  const logWinSlot = root.querySelector<HTMLElement>('[data-role="log-win-slot"]');
  if (logWinSlot) {
    logWinSlot.appendChild(createLogWinChip({ onLogged: onChange }));
  }

  const someone = root.querySelector<HTMLElement>('#someone')!;
  const me = root.querySelector<HTMLElement>('#me')!;
  const other = root.querySelector<HTMLElement>('#other');

  if (!waitingOnSomeone.length) {
    someone.innerHTML = `<p class="muted empty-inline">Nobody owes you a reply right now.</p>`;
  } else {
    waitingOnSomeone.forEach((item) => someone.appendChild(createItemCard({ item, onChange })));
  }

  if (!waitingOnMe.length) {
    me.innerHTML = `<p class="muted empty-inline">Nothing on your plate \u2014 nice.</p>`;
  } else {
    waitingOnMe.forEach((item) => me.appendChild(createItemCard({ item, onChange })));
  }

  if (other) {
    otherWaiting.forEach((item) => other.appendChild(createItemCard({ item, onChange })));
  }

  return root;
}
