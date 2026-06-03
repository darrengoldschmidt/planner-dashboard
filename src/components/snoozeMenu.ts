import { itemStore } from '../state/itemStore';
import type { Item } from '../types';
import { daysFromNowIso } from '../utils/time';

type Options = {
  anchor: HTMLElement;
  item: Item;
  onChange: () => Promise<void>;
};

const PRESETS: { label: string; days: number }[] = [
  { label: 'Tomorrow', days: 1 },
  { label: 'In 3 days', days: 3 },
  { label: 'Next week', days: 7 },
  { label: 'In 2 weeks', days: 14 },
];

export function openSnoozeMenu({ anchor, item, onChange }: Options): void {
  closeExisting();
  const menu = document.createElement('div');
  menu.className = 'popover snooze-menu';
  menu.setAttribute('role', 'menu');
  menu.innerHTML = `
    <div class="popover-title">Hide this until\u2026</div>
    ${PRESETS.map(
      (p) => `<button type="button" role="menuitem" data-days="${p.days}">${p.label}</button>`,
    ).join('')}
    <div class="popover-divider"></div>
    <label class="popover-custom">
      <span>Pick a specific date</span>
      <input type="date" data-custom />
    </label>
  `;
  document.body.appendChild(menu);
  position(menu, anchor);

  const close = () => {
    menu.remove();
    document.removeEventListener('click', outsideHandler, true);
    document.removeEventListener('keydown', keyHandler);
    window.removeEventListener('resize', close);
  };
  const outsideHandler = (e: MouseEvent) => {
    if (!menu.contains(e.target as Node) && e.target !== anchor) close();
  };
  const keyHandler = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };
  document.addEventListener('click', outsideHandler, true);
  document.addEventListener('keydown', keyHandler);
  window.addEventListener('resize', close);

  menu.querySelectorAll<HTMLButtonElement>('button[data-days]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const days = Number(btn.dataset.days);
      void itemStore.upsert({
        ...item,
        snoozeUntil: daysFromNowIso(days),
        status: 'snoozed',
      });
      close();
      void onChange();
    });
  });

  const custom = menu.querySelector<HTMLInputElement>('input[data-custom]')!;
  custom.addEventListener('change', () => {
    if (!custom.value) return;
    const iso = new Date(`${custom.value}T00:00:00`).toISOString();
    void itemStore.upsert({
      ...item,
      snoozeUntil: iso,
      status: 'snoozed',
    });
    close();
    void onChange();
  });
}

function position(menu: HTMLElement, anchor: HTMLElement) {
  const rect = anchor.getBoundingClientRect();
  menu.style.position = 'fixed';
  menu.style.top = `${rect.bottom + 6}px`;
  menu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - 240))}px`;
  menu.style.zIndex = '90';
}

function closeExisting() {
  document.querySelectorAll('.snooze-menu').forEach((el) => el.remove());
}
