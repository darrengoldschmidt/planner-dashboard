export type ConfirmOptions = {
  title: string;
  message: string;
  /** Optional bullet list shown under the message (e.g. item titles). */
  details?: string[];
  /** Label for the confirm button. Defaults to "Delete". */
  confirmLabel?: string;
  /** Label for the cancel button. Defaults to "Cancel". */
  cancelLabel?: string;
  /** Visual tone of the confirm button. Defaults to "danger". */
  tone?: 'danger' | 'primary';
};

/**
 * Styled replacement for `window.confirm`. Returns a promise that resolves
 * to `true` when the user confirms, or `false` on cancel / backdrop click / Escape.
 */
export function openConfirm(options: ConfirmOptions): Promise<boolean> {
  const {
    title,
    message,
    details = [],
    confirmLabel = 'Delete',
    cancelLabel = 'Cancel',
    tone = 'danger',
  } = options;

  return new Promise<boolean>((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay confirm-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.innerHTML = `
      <div class="modal modal-sm confirm-modal" role="document">
        <header class="modal-header">
          <h2 class="confirm-title">${escapeHtml(title)}</h2>
        </header>
        <div class="modal-body stack gap-sm">
          <p class="confirm-message">${escapeHtml(message)}</p>
          ${
            details.length
              ? `<ul class="confirm-details">${details
                  .map((d) => `<li>${escapeHtml(d)}</li>`)
                  .join('')}</ul>`
              : ''
          }
        </div>
        <footer class="modal-footer row gap-sm justify-end">
          <button type="button" class="confirm-cancel" data-role="cancel">${escapeHtml(cancelLabel)}</button>
          <button type="button" class="${tone === 'danger' ? 'danger' : 'primary'} confirm-ok" data-role="confirm">${escapeHtml(confirmLabel)}</button>
        </footer>
      </div>
    `;

    const previouslyFocused = document.activeElement as HTMLElement | null;
    const confirmBtn = overlay.querySelector<HTMLButtonElement>('[data-role="confirm"]')!;
    const cancelBtn = overlay.querySelector<HTMLButtonElement>('[data-role="cancel"]')!;

    const finish = (result: boolean) => {
      document.removeEventListener('keydown', onKeyDown, true);
      overlay.remove();
      previouslyFocused?.focus?.();
      resolve(result);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        event.preventDefault();
        finish(false);
      } else if (event.key === 'Enter') {
        const target = event.target as HTMLElement | null;
        if (target && target.tagName === 'TEXTAREA') return;
        event.preventDefault();
        finish(true);
      } else if (event.key === 'Tab') {
        // Keep focus inside the dialog.
        const focusables = [cancelBtn, confirmBtn];
        const current = document.activeElement as HTMLElement | null;
        const idx = current ? focusables.indexOf(current as HTMLButtonElement) : -1;
        const nextIdx = event.shiftKey
          ? (idx <= 0 ? focusables.length - 1 : idx - 1)
          : (idx === focusables.length - 1 ? 0 : idx + 1);
        event.preventDefault();
        focusables[nextIdx].focus();
      }
    };

    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) finish(false);
    });
    cancelBtn.addEventListener('click', () => finish(false));
    confirmBtn.addEventListener('click', () => finish(true));
    document.addEventListener('keydown', onKeyDown, true);

    document.body.appendChild(overlay);
    // Focus the cancel button by default so accidental Enter doesn't destroy data
    // when the modal pops open. Enter still confirms (handled above).
    cancelBtn.focus();
  });
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
