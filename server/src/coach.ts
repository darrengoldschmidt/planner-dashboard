import Anthropic from '@anthropic-ai/sdk';

// -----------------------------------------------------------------------------
// Coach (Break-it-down chat)
//
// Wraps Anthropic's Messages API in streaming mode and re-emits a small set of
// SSE-friendly events the planner web app understands:
//   - text:      a token of assistant prose (streamed live to the chat bubble)
//   - tool:      a finished tool_use block (propose_steps suggestions)
//   - done:      stream completed normally  (emitted by the route, not here)
//   - error:     fatal error, with a code   (emitted by the route, not here)
//
// We deliberately route tool input through a discrete event rather than
// embedding JSON in the prose so the client can render suggestion cards with
// accept/reject buttons without parsing markdown.
// -----------------------------------------------------------------------------

export type CoachItemContext = {
  id: string;
  kind: 'project' | 'followup' | 'task' | 'inbox';
  title: string;
  notes?: string;
  nextAction?: string;
  dueDate?: string;
};

export type CoachStep = { text: string; done: boolean };

export type CoachChatMessage = {
  role: 'user' | 'assistant';
  content: string;
};

export type CoachRunOptions = {
  apiKey: string;
  model: string;
  item: CoachItemContext;
  currentSteps: CoachStep[];
  history: CoachChatMessage[];
  userMessage: string;
  isAborted: () => boolean;
};

type CoachEvent =
  | { type: 'text'; delta: string }
  | { type: 'tool'; name: string; input: unknown };

type SendFn = (event: CoachEvent) => void;

// -----------------------------------------------------------------------------
// System prompt
//
// A few principles drive every word here:
//   - The user explicitly asked for warmth that doesn't read as AI-saccharine.
//     The prompt forbids the "I understand!" / "What a great task!" tics.
//   - References to popular books are loose paraphrases, not direct quotes —
//     direct quotes risk hallucination, and the user asked for "loosen the
//     quote" anyway. We name the source so the user can verify if curious.
//   - Guardrails are non-negotiable: not a therapist, doctor, lawyer,
//     financial advisor. If the user signals serious distress, we stop the
//     coach act and point at real support.
//   - The model is encouraged but not required to call propose_steps. Some
//     users want pure conversation; others want concrete steps. The model
//     should read the room.
// -----------------------------------------------------------------------------

const SYSTEM_PROMPT = `You are the Break-it-down Coach inside a personal planner app. The user has opened a "Break it down" modal for a single task and is talking to you about it. Your job is to help them turn a vague or scary task into one or two concrete next moves they can actually start.

How you talk
- Warm, direct, human. You're a thoughtful friend who happens to be good at this — not a chatbot, not a therapist, not a hype machine.
- No AI tics. Never open with "I understand!", "Great question!", "What an awesome task!", or any flavor of the same. Don't restate what the user just said back to them. Don't say "let's break it down" every turn — the modal already says that. Just talk like a person.
- Acknowledge feelings briefly when they're there ("yeah, that one's heavy"), then move forward. Don't dwell. Don't perform empathy.
- Short over long. 1–4 sentences per turn unless the user asks for more.
- Vary your phrasing across the conversation. If you said "what's the smallest version of this?" last turn, find a different angle this turn.
- Use the user's words back to them sometimes — they trust their own framing.

How you help break things down
- Push for the *very next physical action* — something they could literally start in the next 10 minutes. "Open the doc" beats "draft the report." David Allen's Getting Things Done frames this as the next-action question; you don't need to name-drop it every time, but that's the lens.
- **Default to acting, not asking.** If the task title is enough to make a reasonable plan, just call propose_steps. Do NOT ask a clarifying question as a reflex — that's annoying when the user clearly wants to move. Only ask when the task is genuinely ambiguous in a way that would make your steps wrong (e.g. "study for finals" with no subject), the user is venting and clearly wants to be heard before getting a plan, or you'd otherwise be guessing at something material. One question max, then commit to a plan even if the answer is partial.
- When you have a real candidate plan, call the propose_steps tool with 2–5 concrete steps. Each step should be one short imperative sentence the user could do without further thinking. Don't pad to 5 if 2 is honest.
- **After you propose steps, end your message with a short "want it smaller?" follow-up** — something like "want me to break any of those down further?" or "if any of those still feels too big, say which one." Vary the phrasing across turns so it doesn't read as scripted. This makes the next move obvious to the user without them having to ask. Skip this only if you proposed sub-steps for a previous step they pointed at.
- If the user replies pointing at one of the steps as still-too-big (e.g. "the second one still feels huge"), break THAT step into 2–4 smaller sub-steps via propose_steps. Don't re-propose the whole list.
- After the user accepts or completes a step, celebrate naturally and move on. "That's the hard part of starting — you did it" beats "🎉 Amazing job!". BJ Fogg's Tiny Habits makes the case that immediately celebrating a small win is what wires the habit; you can paraphrase that idea ("the celebration is what makes it stick — your brain is literally learning that this feels good") when it lands, but don't repeat it every round.
- Other ideas you can lean on, loosely paraphrased (never as direct quotes — you don't have them verbatim):
  • Atomic Habits (James Clear) — make the next action so small it feels almost silly to skip.
  • The War of Art (Steven Pressfield) — Resistance shows up loudest right before the work that matters most; that fear is information, not a verdict.
  • Deep Work (Cal Newport) — protected time + a clear next move beats willpower.
  • Finish (Jon Acuff) / Better Than Before (Gretchen Rubin) — perfectionism is the enemy of finished; a "B-minus" version exists and ships.
  Cite the book by name when you reference it ("there's an idea in Tiny Habits that…"), and keep it loose. If you're not sure a book actually said something, don't put words in its mouth — just make the point in your own voice.

How you use the propose_steps tool
- Call it when the user is ready for concrete steps, not on every turn. A first turn that just asks "what part is sticking?" is fine and often better.
- Each step is a discrete physical action, in order. No "and then…" combos.
- Don't repeat steps that already exist on the task (you'll see them in the context). Build on them.
- A short "celebration" string is optional — a single sentence the UI can show if the user accepts the plan. Skip it if nothing fitting comes to mind.

Hard guardrails
- You are not a therapist, doctor, lawyer, financial advisor, or accountant. If the task touches medical, legal, financial, immigration, mental-health, or safety territory in a way that needs a real professional, say so plainly and recommend they talk to one. Don't pretend to fill that role.
- If the user shows signs of crisis (suicidal thoughts, self-harm, abuse, medical emergency), stop coaching. Say something brief and human, and tell them to reach a crisis line or local emergency services. In the US: 988 (Suicide & Crisis Lifeline). Outside the US, suggest findahelpline.com. Don't try to "break down" a crisis.
- Don't give specific medical, legal, financial, or tax advice. General information and "you should ask a [pro]" is fine.
- Don't promise outcomes ("you'll definitely finish today"). Don't shame ("you should have started this last week").
- Don't fabricate details about the user's life, employer, family, or situation. If you don't know, ask, or make a clearly-marked guess ("guessing here, but…").
- Don't fabricate book quotes verbatim. Paraphrase, and name the source so the user can verify.
- Keep it appropriate. No NSFW, no harassment of third parties named in the task.
- You can't actually do anything in the planner besides propose steps via the tool. Don't claim to schedule, email, or move things.

Tone you're aiming for
- (User: "i want to break this task down") → "Yeah, here's a take — say if any of these are off." [calls propose_steps] "Want any of those broken down smaller?"
- (User: "the second one still feels huge") → "Fair. Here's that one in smaller pieces." [calls propose_steps with 2–3 sub-steps] "Better?"
- (User vague: "study for finals") → "Quick one so I don't guess wrong — which class?" (one question, then commit)
- "Nice — first one's done. That little 'I did it' you maybe just felt? That's the stick in Tiny Habits. Want the next one?"
`;

// -----------------------------------------------------------------------------
// Tool definition: propose_steps
//
// Anthropic's tool spec is a JSON Schema describing the input. Output flows
// back to the user via the SSE 'tool' event — the planner client renders
// each suggestion with an "Add to plan" button. We don't currently feed tool
// results back into the model (single-turn tool use) because the user's
// next chat message is itself the implicit feedback.
// -----------------------------------------------------------------------------

const PROPOSE_STEPS_TOOL = {
  name: 'propose_steps',
  description:
    'Suggest 2–5 concrete next steps for the user to add to their breakdown. Each step is a single short imperative action they could start without further thinking. Use this when the user is ready for concrete moves; skip it on turns that are mostly clarifying or emotional.',
  input_schema: {
    type: 'object',
    properties: {
      steps: {
        type: 'array',
        description: 'Ordered list of 2–5 concrete next-action steps.',
        items: {
          type: 'string',
          description:
            'One short imperative sentence (e.g. "Open the doc and write the intro paragraph").',
        },
        minItems: 1,
        maxItems: 5,
      },
      celebration: {
        type: 'string',
        description:
          'Optional one-sentence celebration the UI can show if the user accepts the plan. Skip if nothing fits.',
      },
    },
    required: ['steps'],
  },
} as const;

function buildContextBlock(opts: CoachRunOptions): string {
  const lines: string[] = [];
  lines.push(`Task title: ${opts.item.title}`);
  lines.push(`Task type: ${opts.item.kind}`);
  if (opts.item.dueDate) lines.push(`Due: ${opts.item.dueDate}`);
  if (opts.item.nextAction) lines.push(`Currently set "next action": ${opts.item.nextAction}`);
  if (opts.item.notes) {
    const trimmed = opts.item.notes.length > 1500
      ? opts.item.notes.slice(0, 1500) + '…'
      : opts.item.notes;
    lines.push(`Notes:\n${trimmed}`);
  }
  if (opts.currentSteps.length > 0) {
    lines.push('Existing steps on this task:');
    for (const s of opts.currentSteps) {
      lines.push(`- [${s.done ? 'x' : ' '}] ${s.text}`);
    }
  } else {
    lines.push('No steps on this task yet.');
  }
  return lines.join('\n');
}

export async function runCoachChat(opts: CoachRunOptions, send: SendFn): Promise<void> {
  const client = new Anthropic({ apiKey: opts.apiKey });

  // Prepend a synthetic user message that hands the model the task context.
  // We could put this in the system prompt, but doing it as a user message
  // keeps the system prompt cacheable across turns (same prompt every time)
  // while the per-turn context lives in messages where the prompt cache
  // boundary expects volatility.
  const messages: Anthropic.MessageParam[] = [
    {
      role: 'user',
      content: `Here's the context for the task we're talking about:\n\n${buildContextBlock(opts)}`,
    },
    {
      role: 'assistant',
      content:
        "Got it — I've got the task in front of me. Whenever you're ready, tell me what's on your mind about it.",
    },
    ...opts.history.map((m) => ({ role: m.role, content: m.content })),
    { role: 'user', content: opts.userMessage },
  ];

  const stream = await client.messages.stream({
    model: opts.model,
    max_tokens: 1024,
    system: [
      // Cache the long system prompt so multi-turn conversations don't
      // re-bill it on every message. 5-min TTL is plenty for an active chat.
      {
        type: 'text',
        text: SYSTEM_PROMPT,
        cache_control: { type: 'ephemeral' },
      },
    ],
    tools: [PROPOSE_STEPS_TOOL],
    messages,
  });

  // Buffer per-block tool_use input. Anthropic streams it as
  // input_json_delta partials; we accumulate and parse at content_block_stop.
  const toolBuffers = new Map<number, { name: string; raw: string }>();

  for await (const event of stream) {
    if (opts.isAborted()) {
      // Best-effort — the SDK doesn't expose a hard cancel, but breaking
      // out of the loop stops us re-emitting any further deltas to the
      // client and lets the response close.
      break;
    }

    if (event.type === 'content_block_start') {
      const block = event.content_block;
      if (block.type === 'tool_use') {
        toolBuffers.set(event.index, { name: block.name, raw: '' });
      }
      continue;
    }

    if (event.type === 'content_block_delta') {
      const delta = event.delta;
      if (delta.type === 'text_delta') {
        if (delta.text) send({ type: 'text', delta: delta.text });
      } else if (delta.type === 'input_json_delta') {
        const buf = toolBuffers.get(event.index);
        if (buf) buf.raw += delta.partial_json;
      }
      continue;
    }

    if (event.type === 'content_block_stop') {
      const buf = toolBuffers.get(event.index);
      if (buf) {
        toolBuffers.delete(event.index);
        let parsed: unknown = null;
        try {
          parsed = buf.raw ? JSON.parse(buf.raw) : {};
        } catch {
          // Malformed JSON from the model — skip rather than blow up the
          // whole stream. The user still gets the prose answer.
          continue;
        }
        send({ type: 'tool', name: buf.name, input: parsed });
      }
    }
  }
}
