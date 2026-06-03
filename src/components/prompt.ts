export type PromptOptions = {
  title: string;
  /** Optional helper text shown under the title. */
  message?: string;
  /** Visible label above the input. */
  label?: string;
  /** Placeholder text for the input. */
  placeholder?: string;
  /** Initial value of the input. */
  initialValue?: string;
  /** Label for the confirm button. Defaults to "Save". */
  confirmLabel?: string;
  /** Label for the cancel button. Defaults to "Cancel". */
  cancelLabel?: string;
  /** Whether the input is required (empty value disables submit). Defaults to true. */
  required?: boolean;
  /** Render a multi-line textarea instead of a single-line input. */
  multiline?: boolean;
};

/**
 * Styled replacement for `window.prompt`. Returns the trimmed string the user
 * entered, or `null` if they cancelled / pressed Escape / clicked the backdrop.
 */
export function openPrompt(options: PromptOptions): Promise<string | null> {
  const {
    title,
    message,
    label,
    placeholder = '',
    initialValue = '',
    confirmLabel = 'Save',
    cancelLabel = 'Cancel',
    required = true,
    multiline = false,
  } = options;

  return new Promise<string | null>((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay confirm-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.innerHTML = `
      <div class="modal modal-sm confirm-modal prompt-modal" role="document">
        <header class="modal-header">
          <h2 class="confirm-title">${escapeHtml(title)}</h2>
        </header>
        <form class="modal-body stack gap-sm" data-role="prompt-form">
          ${message ? `<p class="confirm-message">${escapeHtml(message)}</p>` : ''}
          <label class="prompt-field stack gap-xs">
            ${label ? `<span class="prompt-field-label">${escapeHtml(label)}</span>` : ''}
            ${
              multiline
                ? `<textarea class="prompt-input" data-role="input" rows="4" placeholder="${escapeAttr(placeholder)}">${escapeHtml(initialValue)}</textarea>`
                : `<input class="prompt-input" data-role="input" type="text" placeholder="${escapeAttr(placeholder)}" value="${escapeAttr(initialValue)}" />`
            }
          </label>
        </form>
        <footer class="modal-footer row gap-sm justify-end">
          <button type="button" class="confirm-cancel" data-role="cancel">${escapeHtml(cancelLabel)}</button>
          <button type="button" class="primary confirm-ok" data-role="confirm">${escapeHtml(confirmLabel)}</button>
        </footer>
      </div>
    `;

    const previouslyFocused = document.activeElement as HTMLElement | null;
    const form = overlay.querySelector<HTMLFormElement>('[data-role="prompt-form"]')!;
    const input = overlay.querySelector<HTMLInputElement | HTMLTextAreaElement>(
      '[data-role="input"]',
    )!;
    const confirmBtn = overlay.querySelector<HTMLButtonElement>('[data-role="confirm"]')!;
    const cancelBtn = overlay.querySelector<HTMLButtonElement>('[data-role="cancel"]')!;

    const finish = (result: string | null) => {
      document.removeEventListener('keydown', onKeyDown, true);
      overlay.remove();
      previouslyFocused?.focus?.();
      resolve(result);
    };

    const submit = () => {
      const value = input.value.trim();
      if (required && !value) {
        input.focus();
        input.classList.add('prompt-input-error');
        return;
      }
      finish(value);
    };

    const updateConfirmDisabled = () => {
      const empty = !input.value.trim();
      confirmBtn.disabled = required && empty;
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        event.preventDefault();
        finish(null);
      } else if (event.key === 'Enter' && !event.isComposing) {
        // Enter submits; Shift+Enter inserts a newline in multiline mode.
        if (event.shiftKey) return;
        event.preventDefault();
        submit();
      }
    };

    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) finish(null);
    });
    cancelBtn.addEventListener('click', () => finish(null));
    confirmBtn.addEventListener('click', submit);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      submit();
    });
    input.addEventListener('input', () => {
      input.classList.remove('prompt-input-error');
      updateConfirmDisabled();
    });
    document.addEventListener('keydown', onKeyDown, true);

    document.body.appendChild(overlay);
    updateConfirmDisabled();
    input.focus();
    if (initialValue && !multiline) {
      (input as HTMLInputElement).select();
    }
  });
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeAttr(value: string): string {
  return escapeHtml(value);
}
