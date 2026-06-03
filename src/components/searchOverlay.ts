import { itemStore } from '../state/itemStore';
import type { Item } from '../types';
import { relativeTime } from '../utils/time';
import { openEditModal } from './editModal';

const MAX_RESULTS = 25;

export async function openSearchOverlay(onChange: () => Promise<void>): Promise<void> {
  if (document.querySelector('#search-overlay')) return;
  const overlay = document.createElement('div');
  overlay.id = 'search-overlay';
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal modal-sm search-modal" role="dialog" aria-modal="true" aria-labelledby="search-title">
      <header class="search-header">
        <h2 id="search-title" class="sr-only">Search</h2>
        <input id="search-input" type="search" placeholder="Search your titles, notes, tags, or people\u2026" autocomplete="off" />
      </header>
      <div id="search-results" class="search-results"></div>
      <footer class="search-footer muted small">
        <span><kbd>\u2191</kbd><kbd>\u2193</kbd> move</span>
        <span><kbd>Enter</kbd> open</span>
        <span><kbd>Esc</kbd> close</span>
      </footer>
    </div>
  `;
  document.body.appendChild(overlay);

  const input = overlay.querySelector<HTMLInputElement>('#search-input')!;
  const results = overlay.querySelector<HTMLElement>('#search-results')!;
  const items = await itemStore.list();
  let selected = 0;

  const close = () => {
    overlay.remove();
    document.removeEventListener('keydown', keyHandler);
  };

  const render = (query: string) => {
    const q = query.trim().toLowerCase();
    const matches = q ? filterItems(items, q).slice(0, MAX_RESULTS) : recent(items).slice(0, MAX_RESULTS);
    if (!matches.length) {
      results.innerHTML = `<div class="search-empty muted">Nothing matches. Try a shorter word.</div>`;
      return;
    }
    results.innerHTML = matches
      .map(
        (item, index) => `
          <button class="search-result${index === selected ? ' is-selected' : ''}" data-id="${item.id}" data-index="${index}" type="button">
            <span class="search-result-title">${highlight(item.title, q)}</span>
            <span class="search-result-meta muted">
              <span class="chip chip-soft">${kindLabel(item.kind)}</span>
              <span class="chip chip-soft">${statusLabel(item.status)}</span>
              ${item.dueDate ? `<span>due ${relativeTime(item.dueDate)}</span>` : ''}
              <span>last touched ${relativeTime(item.lastTouchedAt)}</span>
            </span>
          </button>
        `,
      )
      .join('');
    results.querySelectorAll<HTMLButtonElement>('.search-result').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.id!;
        const item = items.find((it) => it.id === id);
        if (!item) return;
        close();
        openEditModal({ item, onSaved: onChange });
      });
      btn.addEventListener('mouseenter', () => {
        selected = Number(btn.dataset.index);
        updateSelection();
      });
    });
  };

  const updateSelection = () => {
    results.querySelectorAll<HTMLButtonElement>('.search-result').forEach((btn, index) => {
      btn.classList.toggle('is-selected', index === selected);
      if (index === selected) btn.scrollIntoView({ block: 'nearest' });
    });
  };

  const keyHandler = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
    const buttons = results.querySelectorAll<HTMLButtonElement>('.search-result');
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!buttons.length) return;
      selected = (selected + 1) % buttons.length;
      updateSelection();
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!buttons.length) return;
      selected = (selected - 1 + buttons.length) % buttons.length;
      updateSelection();
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      buttons[selected]?.click();
    }
  };
  document.addEventListener('keydown', keyHandler);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
  });

  input.addEventListener('input', () => {
    selected = 0;
    render(input.value);
  });

  render('');
  requestAnimationFrame(() => input.focus());
}

function recent(items: Item[]): Item[] {
  return [...items]
    .filter((it) => it.status !== 'done')
    .sort((a, b) => new Date(b.lastTouchedAt).getTime() - new Date(a.lastTouchedAt).getTime());
}

function filterItems(items: Item[], q: string): Item[] {
  const tokens = q.split(/\s+/).filter(Boolean);
  return items
    .map((item) => ({ item, score: score(item, tokens) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.item);
}

function score(item: Item, tokens: string[]): number {
  const haystack = [
    item.title,
    item.notes,
    item.nextAction ?? '',
    item.tags.map((t) => `#${t}`).join(' '),
    item.people.map((p) => `@${p}`).join(' '),
    item.kind,
    item.status,
  ]
    .join(' ')
    .toLowerCase();
  let total = 0;
  for (const token of tokens) {
    if (!haystack.includes(token)) return 0;
    if (item.title.toLowerCase().includes(token)) total += 3;
    if (item.tags.some((t) => t.toLowerCase().includes(token))) total += 2;
    if (item.people.some((p) => p.toLowerCase().includes(token))) total += 2;
    total += 1;
  }
  if (item.status !== 'done') total += 0.5;
  return total;
}

function highlight(text: string, q: string): string {
  const escaped = escape(text);
  if (!q) return escaped;
  const tokens = q.split(/\s+/).filter((t) => t.length > 1);
  if (!tokens.length) return escaped;
  const pattern = new RegExp(`(${tokens.map(escapeRegex).join('|')})`, 'gi');
  return escaped.replace(pattern, '<mark>$1</mark>');
}

function escape(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function kindLabel(kind: string): string {
  if (kind === 'task') return 'Task';
  if (kind === 'project') return 'Project';
  if (kind === 'followup') return 'Follow-up';
  if (kind === 'inbox') return 'Unsorted';
  return kind;
}

function statusLabel(status: string): string {
  if (status === 'active') return 'In progress';
  if (status === 'waiting') return 'Waiting';
  if (status === 'snoozed') return 'Hidden';
  if (status === 'parked') return 'On hold';
  if (status === 'done') return 'Done';
  return status;
}
