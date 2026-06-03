import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerPlannerTools } from './tools.js';
import type { AsyncPlannerStore } from './storeAdapter.js';

export function createPlannerMcpServer(store: AsyncPlannerStore): McpServer {
  const server = new McpServer(
    {
      name: 'planner-dashboard',
      version: '0.2.1',
    },
    {
      capabilities: {
        tools: {},
      },
      instructions: [
        'Task, project, follow-up, and email planner with Today / Matrix / Waiting / Boards views.',
        '',
        'Recipes:',
        '- "What\'s on my plate today?" → list_today',
        '- "Capture this todo" → add_task (defaults to inbox; pass kind to skip triage)',
        '- "Triage my inbox" → list_items({ kind: "inbox" }) then update_item per row',
        '- "Weekly review" → list_this_week, then list_stale to flag cleanup candidates',
        '- "Move a card on a board" → list_boards → list_board_cards → move_board_card',
        '',
        'Most tools default to the active workspace. Call list_workspaces first if the',
        'user names a specific planner, then either pass workspaceId on each call or',
        'set_active_workspace once at the start of the session. Destructive tools',
        '(delete_workspace / delete_board / delete_board_list / bulk_delete) require',
        'an explicit `confirm: true`.',
      ].join('\n'),
    },
  );
  registerPlannerTools(server, store);
  return server;
}
