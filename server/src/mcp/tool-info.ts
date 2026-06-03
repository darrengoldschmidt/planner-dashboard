// Lightweight, serializable metadata about the MCP tools exposed by this
// server. Kept in sync with tools.ts. Served via `/api/mcp/info` so the web
// UI can render a live "what agents can do" list without speaking MCP.

export type ToolInfo = {
  name: string;
  title: string;
  description: string;
  category:
    | 'workspace'
    | 'capture'
    | 'triage'
    | 'views'
    | 'meta'
    | 'boards'
    | 'settings'
    | 'emails'
    | 'data';
};

export const PLANNER_TOOL_INFO: ToolInfo[] = [
  // ---- Workspace ----
  {
    name: 'list_workspaces',
    title: 'List planners',
    description:
      'Return every planner/workspace plus the active one. Most other tools default to the active workspace unless workspaceId is passed.',
    category: 'workspace',
  },
  {
    name: 'set_active_workspace',
    title: 'Set active planner',
    description: 'Switch which planner subsequent tools operate on by default.',
    category: 'workspace',
  },
  {
    name: 'create_workspace',
    title: 'Create planner',
    description: 'Create a new planner. Optionally set it active in the same call.',
    category: 'workspace',
  },
  {
    name: 'update_workspace',
    title: 'Update planner',
    description: 'Rename a planner or update its Gmail tracking settings.',
    category: 'workspace',
  },
  {
    name: 'delete_workspace',
    title: 'Delete planner',
    description:
      'Permanently delete a planner and its items, emails, boards, and cards. Requires confirm: true.',
    category: 'workspace',
  },

  // ---- Capture ----
  {
    name: 'add_task',
    title: 'Add task',
    description:
      'Add a new item to a planner. Supports kind, notes, next action, due date, tags, people, status, and pin-to-today.',
    category: 'capture',
  },

  // ---- Read / search ----
  {
    name: 'list_items',
    title: 'List items',
    description:
      'List items in the active or specified workspace with optional filters (status, kind, tag, person, search).',
    category: 'views',
  },
  {
    name: 'get_item',
    title: 'Get item',
    description: 'Return the full record for a single item by id (notes, roadblocks, steps).',
    category: 'views',
  },
  {
    name: 'list_today',
    title: "What's on today",
    description: 'Pinned focus items plus overdue, stale, and long-waiting items — the Today dashboard.',
    category: 'views',
  },
  {
    name: 'list_this_week',
    title: 'This week recap',
    description: 'Everything completed since Monday plus still-open pinned items. Great for weekly reviews.',
    category: 'views',
  },
  {
    name: 'search',
    title: 'Search items',
    description: 'Case-insensitive substring search over title, notes, and next action.',
    category: 'views',
  },
  {
    name: 'list_stale',
    title: 'List stale items',
    description: 'Active items not touched in longer than staleDays — candidates for cleanup.',
    category: 'views',
  },

  // ---- Triage ----
  {
    name: 'update_item',
    title: 'Update item',
    description:
      'Patch fields on an existing item. Pass null to clear nullable fields like dueDate / projectId / scores / color.',
    category: 'triage',
  },
  {
    name: 'delete_item',
    title: 'Delete item',
    description: 'Permanently delete an item.',
    category: 'triage',
  },
  {
    name: 'set_status',
    title: 'Set item status',
    description: 'Change status to active/waiting/snoozed/parked/done. Marking done unpins from Today.',
    category: 'triage',
  },
  {
    name: 'append_note',
    title: 'Append timestamped note',
    description: 'Append a dated bullet to the item notes. Useful for logging updates.',
    category: 'triage',
  },
  {
    name: 'pin_to_today',
    title: 'Pin to Today',
    description:
      'Add the item to the pinned Today list (max 3). Returns reason="focus_full" if Today is already at 3.',
    category: 'triage',
  },
  {
    name: 'unpin_from_today',
    title: 'Unpin from Today',
    description: 'Remove an item from the Today pinned list.',
    category: 'triage',
  },
  {
    name: 'reorder_focus',
    title: 'Reorder Today list',
    description: 'Move a pinned item earlier (-1) or later (1) in the Today list.',
    category: 'triage',
  },
  {
    name: 'set_quadrant',
    title: 'Set Eisenhower quadrant',
    description: 'Assign item to q1/q2/q3/q4, or null to clear.',
    category: 'triage',
  },
  {
    name: 'set_color',
    title: 'Set item color',
    description: 'Set or clear the matrix-view hex color for an item.',
    category: 'triage',
  },
  {
    name: 'add_roadblock',
    title: 'Add roadblock',
    description: 'Append a roadblock (problem + solution plan) to an item.',
    category: 'triage',
  },
  {
    name: 'resolve_roadblock',
    title: 'Resolve roadblock',
    description: 'Mark a roadblock resolved (sets resolvedAt). Optionally update the solution.',
    category: 'triage',
  },
  {
    name: 'add_step',
    title: 'Add step',
    description: 'Append a subtask/step to an item.',
    category: 'triage',
  },
  {
    name: 'toggle_step',
    title: 'Toggle step done',
    description: 'Flip or set a step\'s done flag.',
    category: 'triage',
  },
  {
    name: 'remove_step',
    title: 'Remove step',
    description: 'Delete a step from an item.',
    category: 'triage',
  },
  {
    name: 'bulk_set_status',
    title: 'Bulk set status',
    description: 'Apply a single status to many items in one call. Returns per-id results.',
    category: 'triage',
  },
  {
    name: 'bulk_delete',
    title: 'Bulk delete',
    description: 'Delete many items in one call. Requires confirm: true.',
    category: 'triage',
  },
  {
    name: 'bulk_tag',
    title: 'Bulk tag',
    description: 'Add / remove / replace tags across many items in one call.',
    category: 'triage',
  },

  // ---- Boards ----
  {
    name: 'list_boards',
    title: 'List boards',
    description: 'List Trello-style boards in the active or specified workspace.',
    category: 'boards',
  },
  {
    name: 'create_board',
    title: 'Create board',
    description: 'Create a new kanban board in the active workspace.',
    category: 'boards',
  },
  {
    name: 'update_board',
    title: 'Update board',
    description: 'Rename, edit description, toggle position numbers, or archive a board.',
    category: 'boards',
  },
  {
    name: 'delete_board',
    title: 'Delete board',
    description: 'Permanently delete a board and its lists/cards. Requires confirm: true.',
    category: 'boards',
  },
  {
    name: 'reorder_board',
    title: 'Reorder board',
    description: 'Move a board earlier or later in the workspace board picker.',
    category: 'boards',
  },
  {
    name: 'list_board_cards',
    title: 'List board cards',
    description: 'List all lists and cards on a board.',
    category: 'boards',
  },
  {
    name: 'list_workspace_cards',
    title: 'List all cards in a workspace',
    description: 'Every board card across the active or specified workspace.',
    category: 'boards',
  },
  {
    name: 'create_board_list',
    title: 'Create board list',
    description: 'Add a new list (column) to a board.',
    category: 'boards',
  },
  {
    name: 'update_board_list',
    title: 'Update board list',
    description: 'Rename a list or set/clear its custom width.',
    category: 'boards',
  },
  {
    name: 'delete_board_list',
    title: 'Delete board list',
    description: 'Permanently delete a list and its cards. Requires confirm: true.',
    category: 'boards',
  },
  {
    name: 'move_board_list',
    title: 'Move board list',
    description: 'Set a numeric position for a list (lower = earlier).',
    category: 'boards',
  },
  {
    name: 'create_board_card',
    title: 'Create board card',
    description: 'Add a card to a list. Optionally link to a planner item via linkedItemId.',
    category: 'boards',
  },
  {
    name: 'update_board_card',
    title: 'Update board card',
    description:
      'Patch a card: title, notes, dueDate, completedAt, linked item, importance/difficulty, checklist.',
    category: 'boards',
  },
  {
    name: 'delete_board_card',
    title: 'Delete board card',
    description: 'Permanently delete a card.',
    category: 'boards',
  },
  {
    name: 'move_board_card',
    title: 'Move board card',
    description: 'Move a card to a different list and/or position.',
    category: 'boards',
  },
  {
    name: 'link_card_to_item',
    title: 'Link card to item',
    description: 'Attach (or detach with null) a planner item to a board card via linkedItemId.',
    category: 'boards',
  },
  {
    name: 'create_card_from_item',
    title: 'Create card from planner item',
    description:
      "Create a board card seeded from an existing planner item, with linkedItemId pre-set.",
    category: 'boards',
  },

  // ---- Settings ----
  {
    name: 'get_settings',
    title: 'Get settings',
    description: 'Return current planner settings (staleDays, theme, reminders, active workspace).',
    category: 'settings',
  },
  {
    name: 'update_settings',
    title: 'Update settings',
    description: 'Patch planner settings. Affects today/stale classification and theme.',
    category: 'settings',
  },

  // ---- Emails ----
  {
    name: 'list_emails',
    title: 'List tracked emails',
    description: 'Read-only list of Gmail threads tracked in the active workspace.',
    category: 'emails',
  },

  // ---- Data ----
  {
    name: 'export_snapshot',
    title: 'Export full snapshot',
    description: 'Full JSON snapshot of items, emails, settings, and workspaces. Same shape as the UI download.',
    category: 'data',
  },
];
