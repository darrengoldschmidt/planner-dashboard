import { itemStore } from '../state/itemStore';
import { createItemCard } from '../components/itemCard';
import { openEditModal } from '../components/editModal';
import { createLogWinChip } from '../components/logWinChip';
import { showToast } from '../components/toast';
import type { Item, ItemKind } from '../types';
import { dateInputToIso } from '../utils/time';

const CONVERT_TARGETS: { kind: ItemKind; label: string; hint: string }[] = [
  { kind: 'task', label: 'Quick task', hint: 'A single, do-it-and-done thing.' },
  { kind: 'project', label: 'Project', hint: 'Bigger, more than one step.' },
  { kind: 'followup', label: 'Follow-up', hint: "You're waiting on a person." },
];

export async function renderInbox(onChange: () => Promise<void>) {
  const root = document.createElement('section');
  root.className = 'stack gap view-inbox';
  const items = (await itemStore.list())
    .filter((it) => it.kind === 'inbox' && it.status !== 'done')
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  root.innerHTML = `
    <header class="view-header view-header-with-action">
      <div class="view-header-text">
        <h1>Raw List</h1>
        <p class="muted">Stuff you dumped in that isn't sorted yet. For each one, pick what it actually is.</p>
      </div>
      <div class="view-header-actions" data-role="log-win-slot"></div>
    </header>
    <div class="card how-strip small muted">
      <strong>How to clear this:</strong> Click one of the <em>File as\u2026</em> buttons under each item to tell the dashboard what it really is. That's it.
    </div>
    <div id="inbox-list" class="stack gap"></div>
  `;
  const logWinSlot = root.querySelector<HTMLElement>('[data-role="log-win-slot"]');
  if (logWinSlot) {
    logWinSlot.appendChild(createLogWinChip({ onLogged: onChange }));
  }
  const list = root.querySelector<HTMLElement>('#inbox-list')!;

  if (!items.length) {
    list.innerHTML = `
      <section class="card empty-state">
        <h2>Nothing here. Raw list is clear.</h2>
        <p class="muted">New stuff lands here when you type it into <strong>Quick add</strong> at the bottom (or press <kbd>Ctrl</kbd>+<kbd>K</kbd> and start typing).</p>
      </section>
    `;
    return root;
  }

  for (const item of items) {
    list.appendChild(renderInboxRow(item, onChange));
  }
  return root;
}

function renderInboxRow(item: Item, onChange: () => Promise<void>): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'stack gap-sm inbox-row';
  const card = createItemCard({ item, onChange, showPin: false });
  wrap.appendChild(card);

  const quick = document.createElement('div');
  quick.className = 'card inbox-quick';
  quick.innerHTML = `
    <div class="row gap-sm wrap">
      <span class="inbox-quick-label">File as</span>
      ${CONVERT_TARGETS.map(
        (t) => `<button type="button" data-convert="${t.kind}" title="${t.hint}">${t.label}</button>`,
      ).join('')}
      <span class="popover-divider inline"></span>
      <label class="inline-field">
        <span class="muted">Or set a due date</span>
        <input type="date" data-quick-due />
      </label>
      <button type="button" data-action="details">More options\u2026</button>
    </div>
  `;
  wrap.appendChild(quick);

  quick.querySelectorAll<HTMLButtonElement>('button[data-convert]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const kind = btn.dataset.convert as ItemKind;
      void itemStore.upsert({
        ...item,
        kind,
        status: item.status === 'waiting' ? 'waiting' : 'active',
      });
      void showToast({ message: `Moved "${item.title}" into ${kindLabel(kind)}.` });
      void onChange();
    });
  });

  const dueInput = quick.querySelector<HTMLInputElement>('input[data-quick-due]')!;
  dueInput.addEventListener('change', () => {
    if (!dueInput.value) return;
    const dueDate = dateInputToIso(dueInput.value);
    void itemStore.upsert({ ...item, dueDate });
    void showToast({ message: 'Due date saved.' });
    void onChange();
  });

  quick.querySelector<HTMLButtonElement>('button[data-action="details"]')!.addEventListener('click', () => {
    openEditModal({ item, onSaved: onChange });
  });

  return wrap;
}

function kindLabel(kind: ItemKind): string {
  if (kind === 'task') return 'Quick tasks';
  if (kind === 'project') return 'Projects';
  if (kind === 'followup') return 'Waiting';
  return 'Raw List';
}
