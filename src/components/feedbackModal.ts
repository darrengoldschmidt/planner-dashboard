import { feedbackApi, PlannerRequestError, type FeedbackCategory } from '../api';
import { showToast } from './toast';

type CategoryDef = {
  id: FeedbackCategory;
  label: string;
  hint: string;
};

const CATEGORIES: CategoryDef[] = [
  { id: 'bug', label: 'Bug', hint: 'Something is broken or behaving wrong' },
  { id: 'idea', label: 'Idea', hint: 'A new feature or capability you’d like' },
  { id: 'improvement', label: 'Improvement', hint: 'A change to something that already exists' },
  { id: 'other', label: 'Other', hint: 'A question, comment, or anything else' },
];

const PLACEHOLDERS: Record<FeedbackCategory, string> = {
  bug: 'What did you do, what did you expect, and what happened instead? Steps to reproduce help.',
  idea: 'What problem would this solve for you? The more specific, the better.',
  improvement: 'What part of the app should change, and how? Be specific so we can act on it.',
  other: 'What’s on your mind? Be specific so we can act on it.',
};

const STORAGE_KEY = 'planner.feedback.draft';

type Draft = {
  category: FeedbackCategory;
  message: string;
  contactEmail: string;
};

function loadDraft(): Draft {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { category: 'idea', message: '', contactEmail: '' };
    const parsed = JSON.parse(raw) as Partial<Draft>;
    const category = (CATEGORIES.find((c) => c.id === parsed.category)?.id ?? 'idea') as FeedbackCategory;
    return {
      category,
      message: typeof parsed.message === 'string' ? parsed.message : '',
      contactEmail: typeof parsed.contactEmail === 'string' ? parsed.contactEmail : '',
    };
  } catch {
    return { category: 'idea', message: '', contactEmail: '' };
  }
}

function saveDraft(draft: Draft): void {
  try {
    if (!draft.message && !draft.contactEmail) {
      localStorage.removeItem(STORAGE_KEY);
      return;
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(draft));
  } catch {
    /* private mode — drop the draft silently */
  }
}

function clearDraft(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

export function openFeedbackModal(): void {
  if (document.querySelector('#feedback-modal')) return;

  const draft = loadDraft();
  let category: FeedbackCategory = draft.category;
  let submitting = false;

  const overlay = document.createElement('div');
  overlay.id = 'feedback-modal';
  overlay.className = 'modal-overlay feedback-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', 'feedback-modal-title');
  overlay.innerHTML = `
    <div class="modal modal-sm feedback-modal" role="document">
      <header class="modal-header">
        <div class="feedback-heading">
          <h2 id="feedback-modal-title">Send feedback</h2>
          <p class="feedback-subtitle">It goes straight to the team. We read every message.</p>
        </div>
        <button type="button" class="modal-close" data-role="close" aria-label="Close">&times;</button>
      </header>
      <form class="modal-body stack gap" id="feedback-form" novalidate>
        <fieldset class="feedback-types" role="radiogroup" aria-label="Type of feedback">
          ${CATEGORIES.map(
            (c) => `
            <button
              type="button"
              class="feedback-chip${c.id === category ? ' is-selected' : ''}"
              data-category="${c.id}"
              role="radio"
              aria-checked="${c.id === category ? 'true' : 'false'}"
              title="${escapeAttr(c.hint)}"
            >${escapeText(c.label)}</button>
          `,
          ).join('')}
        </fieldset>
        <label class="field feedback-message-field">
          <span>What’s on your mind?</span>
          <textarea
            name="message"
            rows="6"
            maxlength="4000"
            required
            placeholder="${escapeAttr(PLACEHOLDERS[category])}"
          >${escapeText(draft.message)}</textarea>
          <span class="feedback-counter" data-counter>0 / 4000</span>
        </label>
        <label class="field feedback-email-field">
          <span>Email for follow-up <span class="muted small">(optional)</span></span>
          <input
            name="contactEmail"
            type="email"
            inputmode="email"
            autocomplete="email"
            placeholder="you@example.com"
            value="${escapeAttr(draft.contactEmail)}"
          />
        </label>
        <p class="feedback-error" data-error hidden role="alert"></p>
      </form>
      <footer class="modal-footer row between gap-sm">
        <span class="muted small feedback-foot-note">Press <kbd>Esc</kbd> to close · <kbd>Ctrl</kbd>+<kbd>Enter</kbd> to send</span>
        <div class="row gap-sm">
          <button type="button" class="ghost" data-role="cancel">Cancel</button>
          <button type="submit" form="feedback-form" class="primary" data-role="submit">Send feedback</button>
        </div>
      </footer>
    </div>
  `;

  document.body.appendChild(overlay);

  const form = overlay.querySelector<HTMLFormElement>('#feedback-form')!;
  const messageEl = form.querySelector<HTMLTextAreaElement>('textarea[name="message"]')!;
  const emailEl = form.querySelector<HTMLInputElement>('input[name="contactEmail"]')!;
  const counterEl = form.querySelector<HTMLElement>('[data-counter]')!;
  const errorEl = form.querySelector<HTMLElement>('[data-error]')!;
  const submitBtn = overlay.querySelector<HTMLButtonElement>('[data-role="submit"]')!;
  const closeBtn = overlay.querySelector<HTMLButtonElement>('[data-role="close"]')!;
  const cancelBtn = overlay.querySelector<HTMLButtonElement>('[data-role="cancel"]')!;
  const chipButtons = Array.from(
    overlay.querySelectorAll<HTMLButtonElement>('[data-category]'),
  );

  const previouslyFocused = document.activeElement as HTMLElement | null;

  const updateCounter = () => {
    const len = messageEl.value.length;
    counterEl.textContent = `${len.toLocaleString()} / 4000`;
    counterEl.classList.toggle('is-near-limit', len >= 3600);
  };

  const persistDraft = () => {
    saveDraft({
      category,
      message: messageEl.value,
      contactEmail: emailEl.value,
    });
  };

  const setError = (msg: string | null) => {
    if (!msg) {
      errorEl.hidden = true;
      errorEl.textContent = '';
    } else {
      errorEl.hidden = false;
      errorEl.textContent = msg;
    }
  };

  const setCategory = (next: FeedbackCategory) => {
    if (next === category) return;
    category = next;
    chipButtons.forEach((btn) => {
      const isSelected = btn.dataset.category === next;
      btn.classList.toggle('is-selected', isSelected);
      btn.setAttribute('aria-checked', isSelected ? 'true' : 'false');
    });
    messageEl.setAttribute('placeholder', PLACEHOLDERS[next]);
    persistDraft();
  };

  chipButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.category as FeedbackCategory | undefined;
      if (!next) return;
      setCategory(next);
    });
  });

  messageEl.addEventListener('input', () => {
    updateCounter();
    if (errorEl.hidden === false) setError(null);
    persistDraft();
  });
  emailEl.addEventListener('input', () => {
    if (errorEl.hidden === false) setError(null);
    persistDraft();
  });

  const close = () => {
    overlay.remove();
    document.removeEventListener('keydown', onKeyDown, true);
    previouslyFocused?.focus?.();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      event.preventDefault();
      close();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      // Trigger native form submit so all the same validation runs.
      form.requestSubmit();
    }
  };

  document.addEventListener('keydown', onKeyDown, true);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
  });
  closeBtn.addEventListener('click', close);
  cancelBtn.addEventListener('click', close);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submitting) return;
    const message = messageEl.value.trim();
    const contactEmail = emailEl.value.trim();
    if (!message) {
      setError('Please add a message before sending.');
      messageEl.focus();
      return;
    }
    if (contactEmail && !isLikelyEmail(contactEmail)) {
      setError('That email address doesn’t look right. You can also leave it blank.');
      emailEl.focus();
      return;
    }
    setError(null);
    submitting = true;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Sending…';
    try {
      await feedbackApi.submit({
        category,
        message,
        contactEmail: contactEmail || undefined,
        pageUrl: typeof window !== 'undefined' ? window.location.href : undefined,
      });
      clearDraft();
      close();
      void showToast({ message: 'Thanks — your feedback was sent.' });
    } catch (err) {
      const fallback = 'Couldn’t send your feedback. Please try again in a moment.';
      const message =
        err instanceof PlannerRequestError ? err.message || fallback : fallback;
      setError(message);
    } finally {
      submitting = false;
      submitBtn.disabled = false;
      submitBtn.textContent = 'Send feedback';
    }
  });

  // Focus management: jump straight to the textarea so the user can type.
  // requestAnimationFrame so the browser has finished laying out the modal.
  requestAnimationFrame(() => {
    messageEl.focus();
    if (messageEl.value) {
      messageEl.setSelectionRange(messageEl.value.length, messageEl.value.length);
    }
  });

  updateCounter();
}

function isLikelyEmail(value: string): boolean {
  // Permissive client-side check; the server runs the real validator. We just
  // catch obviously-broken input early so users get an inline message instead
  // of a server round-trip.
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function escapeText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttr(value: string): string {
  return escapeText(value).replace(/"/g, '&quot;');
}
