import { coachApi, type CoachChatRequest, type CoachEvent } from '../api';
import type { Item } from '../types';

// -----------------------------------------------------------------------------
// Coach panel
//
// A right-rail chat panel that mounts inside the Break-it-down modal. Streams
// token-by-token from /api/coach/chat, renders propose_steps tool calls as
// suggestion cards with "Add" / "Add all" buttons, and lets the user type
// follow-ups.
//
// Streaming notes:
//   - We do NOT re-render the whole thread on each event. Each turn's DOM is
//     created once and mutated in place. A full re-render per token causes
//     layout thrash, scroll jumps, and a stuttery feel.
//   - Anthropic sends text in multi-word chunks. We feed those chunks into a
//     small rAF-driven buffer (StreamingTextBubble) that reveals characters
//     over ~5 frames so the bubble unfolds smoothly even when chunks arrive
//     in bursts. The buffer always drains within ~80ms so the user never
//     waits on a typewriter effect for already-arrived text.
// -----------------------------------------------------------------------------

export type CoachContext = {
  item: Item;
  /** Live list of steps as currently shown in the modal (text + done). */
  currentSteps: { text: string; done: boolean }[];
  /** Currently-edited "very next move" string. */
  nextAction: string;
};

export type CoachPanelOptions = {
  getContext: () => CoachContext;
  /**
   * Called when the user clicks "Add" or "Add all" on a suggestion card.
   * The modal turns these into real steps in its working list.
   */
  onAddSteps: (steps: string[]) => void;
};

const OPENING_LINE =
  "Hey — what's on your mind about this one? You can tell me what feels stuck, what done looks like, or just paste in what's swimming around in your head.";

// History items we send back up to the model on each turn. Mirrors the
// server-side schema. We keep this separate from DOM state so trimming
// (last 20 turns) is cheap and the rendered DOM is the source of truth for
// what the user *sees*.
type HistoryEntry = { role: 'user' | 'assistant'; content: string };

export function mountCoachPanel(host: HTMLElement, opts: CoachPanelOptions): { dispose: () => void } {
  host.classList.add('coach-panel');
  host.innerHTML = `
    <div class="coach-header">
      <div class="coach-header-text">
        <p class="coach-eyebrow">Coach</p>
        <p class="coach-tagline">Real talk, small moves. Not a therapist or a doctor.</p>
      </div>
    </div>
    <div class="coach-thread" id="coach-thread" role="log" aria-live="polite" aria-label="Coach conversation"></div>
    <form class="coach-composer" id="coach-form">
      <textarea
        id="coach-input"
        rows="2"
        placeholder="What's on your mind about this task?"
        aria-label="Message the coach"
      ></textarea>
      <div class="coach-composer-actions">
        <span class="coach-hint">Enter to send · Shift+Enter for newline</span>
        <button type="submit" class="primary coach-send" id="coach-send">Send</button>
      </div>
    </form>
  `;

  const threadEl = host.querySelector<HTMLElement>('#coach-thread')!;
  const formEl = host.querySelector<HTMLFormElement>('#coach-form')!;
  const inputEl = host.querySelector<HTMLTextAreaElement>('#coach-input')!;
  const sendBtn = host.querySelector<HTMLButtonElement>('#coach-send')!;

  const history: HistoryEntry[] = [];
  let inFlight: AbortController | null = null;

  // Render the opening line once. It never re-renders.
  appendStaticAssistant(threadEl, OPENING_LINE);

  const setBusy = (busy: boolean) => {
    sendBtn.disabled = busy;
    sendBtn.textContent = busy ? 'Thinking…' : 'Send';
    inputEl.disabled = busy;
  };

  const send = async () => {
    const text = inputEl.value.trim();
    if (!text || inFlight) return;
    inputEl.value = '';
    autoSize(inputEl);

    // Append the user bubble immediately so the input feels responsive.
    appendUserTurn(threadEl, text);
    history.push({ role: 'user', content: text });

    // Start the assistant turn with a typing-dots placeholder. The bubble
    // gets handed to a StreamingTextBubble which mutates it in place as
    // chunks arrive.
    const assistant = appendAssistantTurn(threadEl);
    setBusy(true);
    stickToBottom(threadEl);

    const ctx = opts.getContext();
    const req: CoachChatRequest = {
      item: {
        id: ctx.item.id,
        kind: ctx.item.kind,
        title: ctx.item.title,
        notes: ctx.item.notes || undefined,
        nextAction: ctx.nextAction || undefined,
        dueDate: ctx.item.dueDate,
      },
      currentSteps: ctx.currentSteps.slice(0, 50),
      // Send the prior turns; the current user message is sent as
      // userMessage, not duplicated in messages.
      messages: history.slice(0, -1).slice(-20),
      userMessage: text,
    };

    const ctrl = new AbortController();
    inFlight = ctrl;
    let gotError = false;
    try {
      for await (const event of coachApi.chat(req, ctrl.signal)) {
        applyEvent(event, assistant, threadEl, opts.onAddSteps, () => {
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
      inFlight = null;
      setBusy(false);
      // Save what the model actually said into history so follow-ups have
      // context. Skip if it errored — sending a partial/error reply back as
      // "what the assistant said" would confuse the next turn.
      if (!gotError) {
        const finalText = assistant.text().trim();
        if (finalText) history.push({ role: 'assistant', content: finalText });
      }
      inputEl.focus();
    }
  };

  formEl.addEventListener('submit', (event) => {
    event.preventDefault();
    void send();
  });

  inputEl.addEventListener('input', () => autoSize(inputEl));
  inputEl.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void send();
    }
  });

  return {
    dispose: () => {
      inFlight?.abort();
      inFlight = null;
    },
  };
}

// ---------------------------------------------------------------------------
// DOM construction helpers
// ---------------------------------------------------------------------------

function appendStaticAssistant(thread: HTMLElement, text: string): void {
  const turn = document.createElement('div');
  turn.className = 'coach-turn coach-turn-assistant';
  const bubble = document.createElement('div');
  bubble.className = 'coach-bubble coach-bubble-assistant';
  bubble.textContent = text;
  turn.appendChild(bubble);
  thread.appendChild(turn);
}

function appendUserTurn(thread: HTMLElement, text: string): void {
  const turn = document.createElement('div');
  turn.className = 'coach-turn coach-turn-user';
  const bubble = document.createElement('div');
  bubble.className = 'coach-bubble';
  bubble.textContent = text;
  turn.appendChild(bubble);
  thread.appendChild(turn);
}

type AssistantHandle = {
  /** Appends raw delta to the streaming bubble's buffer. */
  append: (delta: string) => void;
  /** Appends a propose_steps suggestion card after the bubble. */
  addSuggestion: (steps: string[], celebration: string | undefined, onAddSteps: (steps: string[]) => void) => void;
  /** Replaces the bubble contents with an error message and styles it as such. */
  error: (message: string) => void;
  /** Stops the typing animation and locks in any remaining buffered text. */
  finalize: () => void;
  /** Returns the fully-revealed prose so far (for history). */
  text: () => string;
};

function appendAssistantTurn(thread: HTMLElement): AssistantHandle {
  const turn = document.createElement('div');
  turn.className = 'coach-turn coach-turn-assistant';
  const bubble = document.createElement('div');
  bubble.className = 'coach-bubble coach-bubble-assistant is-streaming';
  // Initial typing-dots placeholder. Gets cleared on the first delta.
  bubble.innerHTML =
    '<span class="coach-typing"><span></span><span></span><span></span></span>';
  turn.appendChild(bubble);
  thread.appendChild(turn);

  const stream = new StreamingTextBubble(bubble, () => stickToBottom(thread));

  return {
    append: (delta) => stream.append(delta),
    addSuggestion: (steps, celebration, onAddSteps) => {
      const card = renderSuggestion(steps, celebration, onAddSteps);
      turn.appendChild(card);
      stickToBottom(thread);
    },
    error: (message) => {
      stream.replace(message);
      bubble.classList.add('coach-bubble-error');
    },
    finalize: () => stream.finalize(),
    text: () => stream.fullText(),
  };
}

// ---------------------------------------------------------------------------
// StreamingTextBubble: smooth incremental rendering
//
// Anthropic streams text in irregular chunks (sometimes whole sentences at a
// time). Painting each chunk verbatim makes the bubble lurch. We instead
// queue incoming text in a buffer and reveal it at a steady pace via
// requestAnimationFrame. The drain rate scales with backlog size so we never
// fall behind by more than ~5 frames (~80ms at 60fps).
// ---------------------------------------------------------------------------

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

  /** Used for error messages — replaces everything, no animation. */
  replace(text: string): void {
    this.buffer = '';
    this.revealed = text;
    this.bubble.textContent = `_${text}_`;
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
      // First real text — wipe the typing-dots placeholder.
      this.bubble.textContent = '';
      this.clearedPlaceholder = true;
    }
    if (this.buffer.length > 0) {
      // Drain in chunks sized to empty the buffer in ~5 frames. Always at
      // least 2 chars/frame so very short chunks aren't sluggish.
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
      // If the model returned nothing at all (e.g. tool-only reply), drop
      // the empty bubble so we don't leave a dangling streaming-cursor.
      if (this.revealed.length === 0 && !this.clearedPlaceholder) {
        this.bubble.remove();
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Suggestion cards (propose_steps tool result)
// ---------------------------------------------------------------------------

function renderSuggestion(
  steps: string[],
  celebration: string | undefined,
  onAddSteps: (steps: string[]) => void,
): HTMLElement {
  const accepted = steps.map(() => false);
  const card = document.createElement('div');
  card.className = 'coach-suggestion';
  const header = document.createElement('div');
  header.className = 'coach-suggestion-header';
  header.innerHTML = `
    <span class="coach-suggestion-eyebrow">Try these as steps</span>
    <button type="button" class="primary coach-suggestion-add-all">Add all</button>
  `;
  card.appendChild(header);

  const list = document.createElement('ol');
  list.className = 'coach-suggestion-list';
  steps.forEach((step, idx) => {
    const li = document.createElement('li');
    li.className = 'coach-suggestion-item';
    li.innerHTML = `
      <span class="coach-suggestion-text"></span>
      <button type="button" class="ghost coach-suggestion-add">Add</button>
    `;
    li.querySelector<HTMLElement>('.coach-suggestion-text')!.textContent = step;
    const addBtn = li.querySelector<HTMLButtonElement>('.coach-suggestion-add')!;
    addBtn.addEventListener('click', () => {
      if (accepted[idx]) return;
      accepted[idx] = true;
      onAddSteps([step]);
      addBtn.disabled = true;
      addBtn.textContent = 'Added';
      li.classList.add('is-accepted');
    });
    list.appendChild(li);
  });
  card.appendChild(list);

  if (celebration) {
    const cel = document.createElement('p');
    cel.className = 'coach-suggestion-celebration';
    cel.textContent = celebration;
    card.appendChild(cel);
  }

  card.querySelector<HTMLButtonElement>('.coach-suggestion-add-all')!.addEventListener('click', () => {
    const remaining: string[] = [];
    steps.forEach((s, i) => {
      if (!accepted[i]) {
        accepted[i] = true;
        remaining.push(s);
      }
    });
    if (remaining.length === 0) return;
    onAddSteps(remaining);
    card.querySelectorAll<HTMLButtonElement>('.coach-suggestion-add').forEach((btn) => {
      btn.disabled = true;
      btn.textContent = 'Added';
    });
    card.querySelectorAll<HTMLElement>('.coach-suggestion-item').forEach((item) => {
      item.classList.add('is-accepted');
    });
  });

  return card;
}

// ---------------------------------------------------------------------------
// Misc helpers
// ---------------------------------------------------------------------------

function applyEvent(
  event: CoachEvent,
  assistant: AssistantHandle,
  thread: HTMLElement,
  onAddSteps: (steps: string[]) => void,
  markErrored: () => void,
): void {
  if (event.type === 'text') {
    assistant.append(event.delta);
    return;
  }
  if (event.type === 'tool' && event.name === 'propose_steps') {
    const input = event.input as { steps?: unknown; celebration?: unknown };
    const rawSteps = Array.isArray(input.steps) ? input.steps : [];
    const steps = rawSteps
      .map((s) => (typeof s === 'string' ? s.trim() : ''))
      .filter((s) => s.length > 0);
    if (steps.length === 0) return;
    assistant.addSuggestion(
      steps,
      typeof input.celebration === 'string' ? input.celebration : undefined,
      onAddSteps,
    );
    return;
  }
  if (event.type === 'error') {
    assistant.error(`Coach hit an error: ${event.message}`);
    markErrored();
    return;
  }
  if (event.type === 'done') {
    // Handled by finalize() in the finally block.
    return;
  }
  // Unknown event types are ignored — forward-compatible.
  void thread;
}

// Auto-scroll only when the user is already near the bottom. Prevents the
// scroll position from yanking down when they've scrolled up to read.
function stickToBottom(thread: HTMLElement): void {
  const distance = thread.scrollHeight - thread.scrollTop - thread.clientHeight;
  if (distance < 80) {
    thread.scrollTop = thread.scrollHeight;
  }
}

function autoSize(textarea: HTMLTextAreaElement): void {
  textarea.style.height = 'auto';
  textarea.style.height = `${Math.min(textarea.scrollHeight, 200)}px`;
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) {
    if (err.message.includes('Planner server token')) {
      return "I couldn't reach the planner server. Check Settings → Planner server.";
    }
    return err.message;
  }
  return 'Something went wrong reaching the coach.';
}
