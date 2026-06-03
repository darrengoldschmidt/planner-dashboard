import { connection, supportApi, type SupportChatRequest, type SupportEvent } from '../api';

// -----------------------------------------------------------------------------
// Pace — in-app support drawer
//
// Right-side slide-out triggered from the account chip's "Get help" item.
//
//   ┌────────────────────────────────────────┐  ← 400px wide
//   │ Pace [AI]                          ×   │  ← 56px header
//   ├────────────────────────────────────────┤
//   │ ◉  Hey {name} — what's on your mind?   │  ← greeting + avatar
//   │    I can help with anything about how  │     (avatar appears once per
//   │    Planner works — sign-in, billing,   │      consecutive bot run)
//   │    integrations, MCP, all of it.       │
//   │                                        │
//   ├────────────────────────────────────────┤
//   │  Ask anything…                    [→]  │  ← composer, anchored bottom
//   │  AI replies can be wrong.              │
//   └────────────────────────────────────────┘
//
// Empty state is intentionally minimal: just greeting + composer. The
// previous version had four "starter" rows below the greeting — they were
// pulled per product call to keep the UI clean and let the user lead.
// The bot avatar attaches only to the FIRST bubble of each consecutive
// assistant run.
// -----------------------------------------------------------------------------

type HistoryEntry = { role: 'user' | 'assistant'; content: string };

type DrawerState = {
  rootEl: HTMLElement;
  scrimEl: HTMLElement;
  threadEl: HTMLElement;
  formEl: HTMLFormElement;
  inputEl: HTMLTextAreaElement;
  sendBtn: HTMLButtonElement;
  /** Whether the bot avatar should attach to the next assistant bubble. */
  avatarOwedToNextAssistant: boolean;
  history: HistoryEntry[];
  inFlight: AbortController | null;
  hasGreeted: boolean;
  identity: { email?: string; name?: string };
};

let state: DrawerState | null = null;

export function openSupportDrawer(identity: { email?: string; name?: string }): void {
  if (!state) state = mount();
  state.identity = { ...state.identity, ...identity };

  if (!state.hasGreeted) {
    renderGreeting(state);
    state.hasGreeted = true;
  }

  state.rootEl.classList.add('is-open');
  state.scrimEl.classList.add('is-open');
  document.body.classList.add('support-drawer-open');
  requestAnimationFrame(() => state?.inputEl.focus());
}

function closeSupportDrawer(): void {
  if (!state) return;
  state.rootEl.classList.remove('is-open');
  state.scrimEl.classList.remove('is-open');
  document.body.classList.remove('support-drawer-open');
  state.inFlight?.abort();
  state.inFlight = null;
}

// ---------------------------------------------------------------------------
// Mount: build DOM once, reuse on every open.
// ---------------------------------------------------------------------------

function mount(): DrawerState {
  const scrim = document.createElement('div');
  scrim.className = 'support-scrim';
  scrim.setAttribute('aria-hidden', 'true');
  scrim.addEventListener('click', closeSupportDrawer);

  const root = document.createElement('aside');
  root.className = 'support-drawer';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'false');
  root.setAttribute('aria-labelledby', 'support-title');
  root.innerHTML = `
    <header class="support-drawer-header">
      <div class="support-drawer-titlebar">
        <h2 class="support-drawer-title" id="support-title">Pace</h2>
        <span class="support-drawer-ai-pill">AI</span>
      </div>
      <button type="button" class="support-drawer-close" aria-label="Close support">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>
      </button>
    </header>
    <div class="support-drawer-thread" id="support-thread" role="log" aria-live="polite" aria-label="Support conversation"></div>
    <form class="support-drawer-composer" id="support-form">
      <div class="support-drawer-input-row">
        <textarea
          id="support-input"
          rows="1"
          placeholder="Ask anything…"
          aria-label="Message support"
        ></textarea>
        <button type="submit" class="support-drawer-send" id="support-send" aria-label="Send">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>
        </button>
      </div>
      <p class="support-drawer-disclosure">AI replies can be wrong.</p>
    </form>
  `;

  document.body.appendChild(scrim);
  document.body.appendChild(root);

  const threadEl = root.querySelector<HTMLElement>('#support-thread')!;
  const formEl = root.querySelector<HTMLFormElement>('#support-form')!;
  const inputEl = root.querySelector<HTMLTextAreaElement>('#support-input')!;
  const sendBtn = root.querySelector<HTMLButtonElement>('#support-send')!;

  root
    .querySelector<HTMLButtonElement>('.support-drawer-close')!
    .addEventListener('click', closeSupportDrawer);

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (!root.classList.contains('is-open')) return;
    closeSupportDrawer();
  });

  const draft: DrawerState = {
    rootEl: root,
    scrimEl: scrim,
    threadEl,
    formEl,
    inputEl,
    sendBtn,
    avatarOwedToNextAssistant: true,
    history: [],
    inFlight: null,
    hasGreeted: false,
    identity: {},
  };

  formEl.addEventListener('submit', (event) => {
    event.preventDefault();
    void send(draft, inputEl.value.trim());
  });

  inputEl.addEventListener('input', () => autoSize(inputEl));
  inputEl.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void send(draft, inputEl.value.trim());
    }
  });

  return draft;
}

// ---------------------------------------------------------------------------
// Greeting — turn 1 of the thread. Avatar + bubble with headline & subline.
// ---------------------------------------------------------------------------

function renderGreeting(s: DrawerState): void {
  const turn = document.createElement('div');
  turn.className = 'support-turn support-turn-assistant support-turn-with-avatar';

  const avatar = document.createElement('div');
  avatar.className = 'support-avatar';
  avatar.setAttribute('aria-hidden', 'true');
  avatar.innerHTML = paceMonogram();
  turn.appendChild(avatar);

  const stack = document.createElement('div');
  stack.className = 'support-turn-stack';

  const bubble = document.createElement('div');
  bubble.className = 'support-bubble support-bubble-assistant support-bubble-greeting';
  const headline = document.createElement('p');
  headline.className = 'support-greeting-headline';
  const name = nicePersonalName(s.identity.name);
  headline.textContent = name
    ? `Hey ${name} — what's on your mind?`
    : "Hey — what's on your mind?";
  const subline = document.createElement('p');
  subline.className = 'support-greeting-subline';
  subline.textContent =
    'I can help with anything about how Planner works — sign-in, integrations, billing, MCP, all of it.';
  bubble.appendChild(headline);
  bubble.appendChild(subline);
  stack.appendChild(bubble);

  turn.appendChild(stack);
  s.threadEl.appendChild(turn);

  // The greeting just took the avatar slot; the next assistant turn (the
  // first reply) doesn't get one.
  s.avatarOwedToNextAssistant = false;
}

// ---------------------------------------------------------------------------
// send: single user turn → streaming assistant turn.
// ---------------------------------------------------------------------------

async function send(s: DrawerState, text: string): Promise<void> {
  if (!text || s.inFlight) return;
  s.inputEl.value = '';
  autoSize(s.inputEl);

  appendUserTurn(s.threadEl, text);
  s.history.push({ role: 'user', content: text });
  // After a user turn, the next assistant bubble starts a new consecutive
  // assistant run — give it an avatar.
  s.avatarOwedToNextAssistant = true;

  const assistant = appendAssistantTurn(s);
  setBusy(s, true);
  stickToBottom(s.threadEl);

  const req: SupportChatRequest = {
    messages: s.history.slice(0, -1).slice(-20),
    userMessage: text,
    userEmail: s.identity.email,
    userName: s.identity.name,
    pageUrl: window.location.href,
  };

  const ctrl = new AbortController();
  s.inFlight = ctrl;
  let gotError = false;
  try {
    for await (const event of supportApi.chat(req, ctrl.signal)) {
      applyEvent(event, assistant, () => {
        gotError = true;
      });
    }
  } catch (err) {
    if (!ctrl.signal.aborted) {
      assistant.error(errorMessage(err));
      gotError = true;
    }
  } finally {
    assistant.finalize();
    s.inFlight = null;
    setBusy(s, false);
    if (!gotError) {
      const finalText = assistant.text().trim();
      if (finalText) s.history.push({ role: 'assistant', content: finalText });
    }
    s.inputEl.focus();
  }
}

function setBusy(s: DrawerState, busy: boolean): void {
  s.sendBtn.disabled = busy;
  s.inputEl.disabled = busy;
  s.sendBtn.classList.toggle('is-busy', busy);
}

// ---------------------------------------------------------------------------
// DOM building blocks.
// ---------------------------------------------------------------------------

function appendUserTurn(thread: HTMLElement, text: string): void {
  const turn = document.createElement('div');
  turn.className = 'support-turn support-turn-user';
  const bubble = document.createElement('div');
  bubble.className = 'support-bubble support-bubble-user';
  bubble.textContent = text;
  turn.appendChild(bubble);
  thread.appendChild(turn);
}

type AssistantHandle = {
  append: (delta: string) => void;
  noteEscalation: (kind: 'sent' | 'failed', detail?: string) => void;
  error: (message: string) => void;
  finalize: () => void;
  text: () => string;
};

function appendAssistantTurn(s: DrawerState): AssistantHandle {
  const turn = document.createElement('div');
  turn.className = 'support-turn support-turn-assistant';
  if (s.avatarOwedToNextAssistant) {
    turn.classList.add('support-turn-with-avatar');
    const avatar = document.createElement('div');
    avatar.className = 'support-avatar';
    avatar.setAttribute('aria-hidden', 'true');
    avatar.innerHTML = paceMonogram();
    turn.appendChild(avatar);
    s.avatarOwedToNextAssistant = false;
  }

  const stack = document.createElement('div');
  stack.className = 'support-turn-stack';

  const bubble = document.createElement('div');
  bubble.className = 'support-bubble support-bubble-assistant is-streaming';
  bubble.innerHTML =
    '<span class="support-typing"><span></span><span></span><span></span></span>';
  stack.appendChild(bubble);
  turn.appendChild(stack);
  s.threadEl.appendChild(turn);

  const stream = new StreamingTextBubble(bubble, () => stickToBottom(s.threadEl));

  return {
    append: (delta) => stream.append(delta),
    noteEscalation: (kind, detail) => {
      const note = document.createElement('div');
      note.className =
        kind === 'sent'
          ? 'support-escalation-note support-escalation-note-sent'
          : 'support-escalation-note support-escalation-note-failed';
      note.textContent =
        kind === 'sent'
          ? `Sent to the team${detail ? ` · ref ${detail}` : ''}`
          : `Couldn't deliver that one${detail ? ` (${detail})` : ''}`;
      stack.appendChild(note);
      stickToBottom(s.threadEl);
    },
    error: (message) => {
      stream.replace(message);
      bubble.classList.add('support-bubble-error');
    },
    finalize: () => stream.finalize(),
    text: () => stream.fullText(),
  };
}

class StreamingTextBubble {
  private bubble: HTMLElement;
  private revealed = '';
  private buffer = '';
  private rafId: number | null = null;
  private finalized = false;
  private clearedPlaceholder = false;
  private onPaint: () => void;

  constructor(bubble: HTMLElement, onPaint: () => void) {
    this.bubble = bubble;
    this.onPaint = onPaint;
  }

  append(delta: string): void {
    if (!delta) return;
    this.buffer += delta;
    this.schedule();
  }

  replace(text: string): void {
    this.buffer = '';
    this.revealed = text;
    this.bubble.textContent = text;
    this.bubble.classList.remove('is-streaming');
    this.clearedPlaceholder = true;
  }

  finalize(): void {
    this.finalized = true;
    this.schedule();
  }

  fullText(): string {
    return this.revealed + this.buffer;
  }

  private schedule(): void {
    if (this.rafId !== null) return;
    this.rafId = requestAnimationFrame(() => this.drain());
  }

  private drain(): void {
    this.rafId = null;
    if (!this.clearedPlaceholder && this.buffer.length > 0) {
      this.bubble.textContent = '';
      this.clearedPlaceholder = true;
    }
    if (this.buffer.length > 0) {
      const step = Math.max(2, Math.ceil(this.buffer.length / 5));
      const chunk = this.buffer.slice(0, step);
      this.buffer = this.buffer.slice(step);
      this.revealed += chunk;
      this.bubble.textContent = this.revealed;
      this.onPaint();
    }
    if (this.buffer.length > 0) {
      this.schedule();
    } else if (this.finalized) {
      this.bubble.classList.remove('is-streaming');
      if (this.revealed.length === 0 && !this.clearedPlaceholder) {
        this.bubble.remove();
      }
    }
  }
}

function applyEvent(
  event: SupportEvent,
  assistant: AssistantHandle,
  markErrored: () => void,
): void {
  if (event.type === 'text') {
    assistant.append(event.delta);
    return;
  }
  if (event.type === 'escalated') {
    assistant.noteEscalation('sent', event.ticketRef);
    return;
  }
  if (event.type === 'escalate_failed') {
    assistant.noteEscalation('failed', event.reason);
    return;
  }
  if (event.type === 'error') {
    assistant.error(event.message);
    markErrored();
    return;
  }
}

function stickToBottom(thread: HTMLElement): void {
  const distance = thread.scrollHeight - thread.scrollTop - thread.clientHeight;
  if (distance < 80) {
    thread.scrollTop = thread.scrollHeight;
  }
}

function autoSize(textarea: HTMLTextAreaElement): void {
  textarea.style.height = 'auto';
  // 4 rows × ~22px = ~88px. Cap there so the composer doesn't take over the
  // whole drawer when someone pastes a wall of text.
  textarea.style.height = `${Math.min(textarea.scrollHeight, 132)}px`;
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) {
    if (err.message.includes('Planner server token')) {
      return "Couldn't reach the planner server. Check Settings → Planner server.";
    }
    return err.message;
  }
  return 'Something went wrong reaching support.';
}

// ---------------------------------------------------------------------------
// Identity helpers.
//
// `nicePersonalName` exists because we've seen junk display names in the wild
// (single-character strings, all-punctuation, leading hyphen). The previous
// version greeted "Hey - — what's up?" because firstName('-') returned '-'.
// We require the name to start with a letter and have at least 2 letters
// before personalizing — otherwise fall back to no-name greeting.
// ---------------------------------------------------------------------------

function nicePersonalName(full: string | undefined): string | null {
  if (!full) return null;
  const first = full.trim().split(/\s+/)[0] ?? '';
  if (!/^[\p{L}][\p{L}'’\-]*$/u.test(first)) return null;
  if (first.length < 2) return null;
  // Capitalize first letter for consistency — handles "darren" → "Darren".
  return first.charAt(0).toUpperCase() + first.slice(1);
}

// Pace's "monogram" — a P inside a soft gradient circle. Inline SVG rather
// than an emoji or image so it renders identically across platforms and
// inherits theme colors via CSS custom properties.
function paceMonogram(): string {
  return `<svg viewBox="0 0 32 32" width="32" height="32" aria-hidden="true">
    <defs>
      <linearGradient id="paceGrad" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="var(--pace-grad-from, #6366f1)"/>
        <stop offset="100%" stop-color="var(--pace-grad-to, #8b5cf6)"/>
      </linearGradient>
    </defs>
    <circle cx="16" cy="16" r="16" fill="url(#paceGrad)"/>
    <text x="16" y="21" text-anchor="middle" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" font-size="15" font-weight="600" fill="#fff">P</text>
  </svg>`;
}

export { closeSupportDrawer };
void connection;
