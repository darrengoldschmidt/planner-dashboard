// Row-based reminder picker, modeled on Google / Apple / Cron Calendar.
//
// Each reminder is one row: [number] [unit ▾] before [×]. "Add reminder"
// appends a new row pre-filled with "10 minutes before" — the user edits
// inline. There are no modes or preset chips: the picker shows exactly what
// will fire, and the caller decides whether to save the result as a per-event
// override or as the global default.

export type ReminderPickerHandle = {
  /** Current selection in minutes-before-event, sorted descending, deduped. */
  getOffsets: () => number[];
  /** Replace the rows wholesale (used to populate defaults on open). */
  setOffsets: (offsets: number[]) => void;
  destroy: () => void;
};

export type ReminderPickerOptions = {
  initial: number[];
  /** Fired after every change. Sorted desc, deduped. */
  onChange?: (offsets: number[]) => void;
};

type Unit = 'min' | 'hour' | 'day';
type Row = { value: number; unit: Unit };

const UNIT_MULT: Record<Unit, number> = { min: 1, hour: 60, day: 1440 };
const MAX_TOTAL_MINUTES = 60 * 24 * 14; // matches schema cap (14 days)

function rowToMinutes(row: Row): number {
  const raw = Math.round(row.value * UNIT_MULT[row.unit]);
  return Math.max(0, Math.min(MAX_TOTAL_MINUTES, raw));
}

// Picks the largest unit that divides cleanly so a saved "1440" displays as
// "1 day" not "1440 minutes". Anything not divisible falls back to minutes.
function minutesToRow(minutes: number): Row {
  const m = Math.max(0, Math.round(minutes));
  if (m >= 1440 && m % 1440 === 0) return { value: m / 1440, unit: 'day' };
  if (m >= 60 && m % 60 === 0) return { value: m / 60, unit: 'hour' };
  return { value: m, unit: 'min' };
}

function defaultRow(): Row {
  return { value: 10, unit: 'min' };
}

/** Human label for a single offset — used by callers that show a summary. */
export function formatOffset(minutes: number): string {
  if (minutes === 0) return 'At start';
  const r = minutesToRow(minutes);
  const noun = r.unit === 'min' ? 'minute' : r.unit === 'hour' ? 'hour' : 'day';
  return `${r.value} ${noun}${r.value === 1 ? '' : 's'} before`;
}

export function mountReminderPicker(
  host: HTMLElement,
  opts: ReminderPickerOptions,
): ReminderPickerHandle {
  let rows: Row[] = opts.initial
    .filter((n) => Number.isFinite(n) && n > 0)
    .map(minutesToRow);

  host.className = 'reminder-picker';
  host.innerHTML = `
    <div class="reminder-rows" data-reminder-rows></div>
    <p class="reminder-empty muted small" data-reminder-empty hidden>
      No reminders — you won’t get a popup or sound for this.
    </p>
    <button type="button" class="reminder-add" data-reminder-add>
      <span class="reminder-add-icon" aria-hidden="true">+</span>
      <span>Add reminder</span>
    </button>
  `;

  const rowsHost = host.querySelector<HTMLElement>('[data-reminder-rows]')!;
  const emptyMsg = host.querySelector<HTMLElement>('[data-reminder-empty]')!;
  const addBtn = host.querySelector<HTMLButtonElement>('[data-reminder-add]')!;

  const dedupeSorted = (offsets: number[]): number[] =>
    [...new Set(offsets.filter((m) => m > 0))].sort((a, b) => b - a);

  const fire = () => {
    if (!opts.onChange) return;
    opts.onChange(dedupeSorted(rows.map(rowToMinutes)));
  };

  const render = () => {
    if (rows.length === 0) {
      rowsHost.innerHTML = '';
      emptyMsg.hidden = false;
      return;
    }
    emptyMsg.hidden = true;
    rowsHost.innerHTML = rows
      .map(
        (row, idx) => `
        <div class="reminder-row" data-row="${idx}">
          <input
            type="number"
            class="reminder-row-num"
            min="1"
            max="999"
            step="1"
            inputmode="numeric"
            value="${row.value}"
            aria-label="Reminder amount"
          />
          <select class="reminder-row-unit" aria-label="Reminder unit">
            <option value="min" ${row.unit === 'min' ? 'selected' : ''}>minutes</option>
            <option value="hour" ${row.unit === 'hour' ? 'selected' : ''}>hours</option>
            <option value="day" ${row.unit === 'day' ? 'selected' : ''}>days</option>
          </select>
          <span class="reminder-row-suffix">before</span>
          <button
            type="button"
            class="reminder-row-remove"
            data-remove="${idx}"
            aria-label="Remove reminder"
            title="Remove"
          >&times;</button>
        </div>
      `,
      )
      .join('');
  };

  // Inputs (number + select) use event delegation. We dispatch on input for
  // the number so the user gets snappy feedback while typing, and on change
  // for the select.
  rowsHost.addEventListener('input', (e) => {
    const target = e.target as HTMLElement;
    const rowEl = target.closest<HTMLElement>('[data-row]');
    if (!rowEl) return;
    const idx = Number(rowEl.dataset.row);
    if (!Number.isFinite(idx) || !rows[idx]) return;
    if (target.matches('.reminder-row-num')) {
      const raw = Number((target as HTMLInputElement).value);
      // Allow transient empty input while user is editing — we don't write
      // back to the input so the user can clear and retype freely.
      if (Number.isFinite(raw) && raw > 0) {
        rows[idx].value = Math.min(999, Math.floor(raw));
        fire();
      }
    }
  });

  rowsHost.addEventListener('change', (e) => {
    const target = e.target as HTMLElement;
    const rowEl = target.closest<HTMLElement>('[data-row]');
    if (!rowEl) return;
    const idx = Number(rowEl.dataset.row);
    if (!Number.isFinite(idx) || !rows[idx]) return;
    if (target.matches('.reminder-row-unit')) {
      rows[idx].unit = (target as HTMLSelectElement).value as Unit;
      fire();
    } else if (target.matches('.reminder-row-num')) {
      // On blur / commit, snap empty / invalid back to 1 so we never persist
      // a 0-minute reminder.
      const input = target as HTMLInputElement;
      const raw = Number(input.value);
      const v = Number.isFinite(raw) && raw > 0 ? Math.min(999, Math.floor(raw)) : 1;
      rows[idx].value = v;
      input.value = String(v);
      fire();
    }
  });

  rowsHost.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const removeBtn = target.closest<HTMLButtonElement>('[data-remove]');
    if (!removeBtn) return;
    const idx = Number(removeBtn.dataset.remove);
    if (!Number.isFinite(idx) || !rows[idx]) return;
    rows.splice(idx, 1);
    render();
    fire();
  });

  addBtn.addEventListener('click', () => {
    rows.push(defaultRow());
    render();
    fire();
    // Focus + select the new row's number input so the user can type the
    // value they actually want without an extra click.
    const inputs = rowsHost.querySelectorAll<HTMLInputElement>('.reminder-row-num');
    const last = inputs[inputs.length - 1];
    last?.focus();
    last?.select();
  });

  render();

  return {
    getOffsets: () => dedupeSorted(rows.map(rowToMinutes)),
    setOffsets: (offsets) => {
      rows = offsets
        .filter((n) => Number.isFinite(n) && n > 0)
        .map(minutesToRow);
      render();
    },
    destroy: () => {
      host.innerHTML = '';
    },
  };
}
