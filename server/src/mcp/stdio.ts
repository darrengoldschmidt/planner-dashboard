#!/usr/bin/env node
// Standalone MCP server over stdio. Wire this into Claude Desktop's mcp.json:
//   {
//     "mcpServers": {
//       "planner": {
//         "command": "node",
//         "args": ["<absolute path>/server/dist/mcp/stdio.js"],
//         "env": { "DATA_DIR": "<absolute path>/data" }
//       }
//     }
//   }

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { loadConfig } from '../config.js';
import { createStore } from '../store.js';
import { createPlannerMcpServer } from './server.js';
import { asyncFromLocal } from './storeAdapter.js';

async function main() {
  const config = loadConfig();
  const store = createStore({ dataDir: config.dataDir });
  const server = createPlannerMcpServer(asyncFromLocal(store));
  const transport = new StdioServerTransport();
  await server.connect(transport);
  // The process now lives until stdin closes; SDK handles that.
}

main().catch((err) => {
  // stderr so the MCP client shows it in logs without corrupting stdout JSON-RPC.
  console.error('[planner-mcp-stdio] fatal:', err);
  process.exit(1);
});
