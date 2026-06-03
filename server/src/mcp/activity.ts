// Tiny in-memory ring buffer of recent MCP tool calls. The web UI polls this
// so users can see, live, whether their agent is actually connected and what
// it's doing. Intentionally process-local and unpersisted — the point is
// "what just happened", not audit history. Crashes reset it, which is fine.

export type McpActivityEntry = {
  // Millisecond timestamp so the client can sort / format / diff easily.
  at: number;
  tool: string;
  // Call duration in ms. Useful as a tiny perf heuristic in the UI.
  durationMs: number;
  ok: boolean;
  // Short error message when !ok. Never the full stack — this is surface UI.
  error?: string;
};

const MAX_ENTRIES = 50;

class McpActivity {
  private buffer: McpActivityEntry[] = [];

  record(entry: McpActivityEntry): void {
    this.buffer.push(entry);
    if (this.buffer.length > MAX_ENTRIES) {
      this.buffer.splice(0, this.buffer.length - MAX_ENTRIES);
    }
  }

  list(): McpActivityEntry[] {
    // Newest first so the UI can `.slice(0, N)` without re-sorting.
    return [...this.buffer].reverse();
  }

  // Number of entries in the last `windowMs` milliseconds. Powers the "live"
  // pulse on the sidebar chip.
  recentCount(windowMs: number): number {
    const cutoff = Date.now() - windowMs;
    let n = 0;
    for (const e of this.buffer) if (e.at >= cutoff) n += 1;
    return n;
  }
}

// Module-level singleton. Every request handler gets the same instance.
export const mcpActivity = new McpActivity();
