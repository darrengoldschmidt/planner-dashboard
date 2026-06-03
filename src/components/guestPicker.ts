import type { GoogleContactSuggestion } from '../contacts';
import { fetchGoogleContacts } from '../contacts';

export type GuestPickerHandle = {
  getEmails: () => string[];
  destroy: () => void;
};

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function paletteColor(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i += 1) h = (h * 31 + seed.charCodeAt(i)) | 0;
  const hue = Math.abs(h) % 360;
  return `hsl(${hue} 42% 42%)`;
}

function boldMatch(text: string, q: string): string {
  const query = q.trim();
  if (!query) return escapeHtml(text);
  const idx = text.toLowerCase().indexOf(query.toLowerCase());
  if (idx === -1) return escapeHtml(text);
  const before = escapeHtml(text.slice(0, idx));
  const mid = escapeHtml(text.slice(idx, idx + query.length));
  const after = escapeHtml(text.slice(idx + query.length));
  return `${before}<strong>${mid}</strong>${after}`;
}

function isValidEmail(s: string): boolean {
  const t = s.trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t);
}

/**
 * Chips + search input with contact suggestions (filtered client-side).
 */
export function mountGuestPicker(
  host: HTMLElement,
  opts: { workspaceId: string; initialEmails: string[] },
): GuestPickerHandle {
  const workspaceId = opts.workspaceId;
  /** lower-case email → display form */
  const guests = new Map<string, string>();
  for (const e of opts.initialEmails) {
    const t = e.trim();
    if (t) guests.set(t.toLowerCase(), t);
  }

  const listId = `guest-suggest-${Math.random().toString(36).slice(2, 11)}`;

  host.className = 'guest-picker';
  host.innerHTML = `
    <div class="guest-chips" data-guest-chips></div>
    <div class="guest-input-wrap">
      <input type="text" class="guest-search-input" autocomplete="off" autocapitalize="none" spellcheck="false"
        placeholder="Search contacts or type an email" aria-label="Add guests" aria-autocomplete="list"
        aria-controls="${listId}" aria-expanded="false" role="combobox" />
      <ul class="guest-suggest-list" id="${listId}" role="listbox" hidden></ul>
    </div>
    <p class="muted small guest-contacts-hint" data-contacts-hint hidden></p>
  `;

  const chipsEl = host.querySelector<HTMLElement>('[data-guest-chips]')!;
  const input = host.querySelector<HTMLInputElement>('.guest-search-input')!;
  const listEl = host.querySelector<HTMLElement>('.guest-suggest-list')!;
  const hintEl = host.querySelector<HTMLElement>('[data-contacts-hint]')!;

  let allContacts: GoogleContactSuggestion[] = [];
  let filtered: GoogleContactSuggestion[] = [];
  let hl = -1;
  let debounce: number | undefined;

  const renderChips = () => {
    chipsEl.innerHTML = '';
    for (const display of guests.values()) {
      const chip = document.createElement('span');
      chip.className = 'guest-chip';
      chip.innerHTML = `
        <span>${escapeHtml(display)}</span>
        <button type="button" class="guest-chip-remove" aria-label="Remove">&times;</button>
      `;
      chip.querySelector('.guest-chip-remove')!.addEventListener('click', () => {
        guests.delete(display.toLowerCase());
        renderChips();
        input.focus();
      });
      chipsEl.appendChild(chip);
    }
  };

  renderChips();

  const closeList = () => {
    listEl.hidden = true;
    listEl.innerHTML = '';
    hl = -1;
    input.setAttribute('aria-expanded', 'false');
  };

  const matchesQuery = (c: GoogleContactSuggestion, q: string): boolean => {
    const qq = q.trim().toLowerCase();
    if (!qq) return false;
    return (
      c.email.toLowerCase().includes(qq) ||
      c.name.toLowerCase().includes(qq)
    );
  };

  const rank = (c: GoogleContactSuggestion, q: string): number => {
    const qq = q.trim().toLowerCase();
    const name = c.name.toLowerCase();
    const mail = c.email.toLowerCase();
    if (mail === qq) return 0;
    if (name.startsWith(qq)) return 1;
    if (mail.startsWith(qq)) return 2;
    if (name.includes(qq)) return 3;
    return 4 + mail.indexOf(qq);
  };

  const avatarMarkup = (c: GoogleContactSuggestion): string => {
    if (c.photoUrl) {
      return `<span class="guest-suggest-avatar"><img src="${escapeHtml(c.photoUrl)}" alt="" referrerpolicy="no-referrer" /></span>`;
    }
    const letter = escapeHtml((c.email[0] ?? '?').toUpperCase());
    const bg = paletteColor(c.email);
    return `<span class="guest-suggest-avatar" style="background:${bg};">${letter}</span>`;
  };

  const renderSuggest = (q: string) => {
    filtered = allContacts
      .filter((c) => !guests.has(c.email.toLowerCase()))
      .filter((c) => matchesQuery(c, q))
      .sort((a, b) => rank(a, q) - rank(b, q))
      .slice(0, 12);
    if (!q.trim() || filtered.length === 0) {
      closeList();
      return;
    }
    listEl.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    listEl.innerHTML = filtered
      .map(
        (c, i) => `
      <li role="option" aria-selected="false" data-idx="${i}">
        ${avatarMarkup(c)}
        <span class="guest-suggest-text">
          <span class="guest-suggest-name">${boldMatch(c.name, q)}</span>
          <span class="guest-suggest-email">${boldMatch(c.email, q)}</span>
        </span>
      </li>`,
      )
      .join('');
    hl = 0;
    highlightHl();
  };

  const highlightHl = () => {
    const items = [...listEl.querySelectorAll<HTMLElement>('[data-idx]')];
    items.forEach((li, i) => {
      const on = i === hl;
      li.classList.toggle('is-active', on);
      li.setAttribute('aria-selected', on ? 'true' : 'false');
    });
  };

  const chooseIdx = (idx: number) => {
    const c = filtered[idx];
    if (!c) return;
    guests.set(c.email.toLowerCase(), c.email);
    renderChips();
    input.value = '';
    closeList();
  };

  const addRawEmail = (raw: string) => {
    const e = raw.trim();
    if (!isValidEmail(e)) return;
    const key = e.toLowerCase();
    if (guests.has(key)) return;
    guests.set(key, e);
    renderChips();
    input.value = '';
    closeList();
  };

  void fetchGoogleContacts(workspaceId).then((result) => {
    allContacts = result.contacts;
    if (!result.error) return;
    hintEl.hidden = false;
    if (result.error === 'people_api_unavailable') {
      hintEl.textContent =
        result.serverMessage ??
        'Turn on Google People API for your OAuth Cloud project (APIs & Services → Library).';
      return;
    }
    if (result.error === 'forbidden') {
      hintEl.textContent =
        result.serverMessage ??
        'Reconnect Google — on the consent screen, allow Contacts access so guest suggestions load.';
      return;
    }
    hintEl.textContent =
      result.serverMessage ?? 'Could not load contact suggestions. You can still type email addresses.';
  });

  input.addEventListener('input', () => {
    window.clearTimeout(debounce);
    debounce = window.setTimeout(() => renderSuggest(input.value), 90);
  });

  input.addEventListener('keydown', (ev) => {
    if (!listEl.hidden && filtered.length) {
      if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        hl = Math.min(hl + 1, filtered.length - 1);
        highlightHl();
        return;
      }
      if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        hl = Math.max(hl - 1, 0);
        highlightHl();
        return;
      }
      if (ev.key === 'Enter' && hl >= 0 && hl < filtered.length) {
        ev.preventDefault();
        chooseIdx(hl);
        return;
      }
      if (ev.key === 'Escape') {
        closeList();
        ev.stopPropagation();
        return;
      }
    }
    if (ev.key === 'Enter') {
      const q = input.value.trim();
      if (q && (listEl.hidden || hl < 0 || !filtered.length)) {
        ev.preventDefault();
        addRawEmail(q.split(/[,;]/)[0] ?? q);
      }
    }
    if (ev.key === ',' || ev.key === ';') {
      const piece = input.value.replace(/[,;]+$/, '').trim();
      const mail = piece.replace(/[,;]+$/, '').trim();
      if (mail && isValidEmail(mail)) {
        ev.preventDefault();
        addRawEmail(mail);
      }
    }
  });

  listEl.addEventListener('mousedown', (e) => {
    const li = (e.target as HTMLElement).closest<HTMLElement>('[data-idx]');
    if (!li) return;
    const idx = Number(li.dataset.idx);
    if (!Number.isFinite(idx)) return;
    e.preventDefault();
    chooseIdx(idx);
    input.focus();
  });

  const onDocMouseDown = (e: MouseEvent) => {
    if (!host.contains(e.target as Node)) closeList();
  };
  document.addEventListener('mousedown', onDocMouseDown, true);

  return {
    getEmails: () => [...guests.values()],
    destroy: () => {
      window.clearTimeout(debounce);
      document.removeEventListener('mousedown', onDocMouseDown, true);
      host.innerHTML = '';
    },
  };
}
