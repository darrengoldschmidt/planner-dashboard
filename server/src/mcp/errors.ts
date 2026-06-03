// Structured tool error payloads for MCP clients. Prefer this over plain text
// failures so agents can branch on `error.code` instead of parsing English.

export type McpToolErrorBody = {
  ok: false;
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
  };
};

export function mcpErrorResult(
  code: string,
  message: string,
  details?: Record<string, unknown>,
): { content: [{ type: 'text'; text: string }]; isError: true } {
  const body: McpToolErrorBody = {
    ok: false,
    error: { code, message, ...(details ? { details } : {}) },
  };
  return {
    content: [{ type: 'text', text: JSON.stringify(body, null, 2) }],
    isError: true,
  };
}

/** Common codes — mirror in docs if you add new ones. */
export const MCP_ERR = {
  NOT_FOUND: 'not_found',
  PRECONDITION_FAILED: 'precondition_failed',
  BAD_REQUEST: 'bad_request',
} as const;
