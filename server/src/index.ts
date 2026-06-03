import { loadConfig } from './config.js';
import { createStore } from './store.js';
import { buildApp } from './buildApp.js';

async function main() {
  const config = loadConfig();
  const store = createStore({ dataDir: config.dataDir });
  const app = await buildApp(store, config);

  try {
    await app.listen({ port: config.port, host: config.host });
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }

  const banner = [
    '',
    '  Planner server ready',
    `  REST:  http://${config.host}:${config.port}/api/*`,
    `  MCP:   http://${config.host}:${config.port}/mcp   (Streamable HTTP)`,
    `  Data:  ${config.dataDir}`,
    `  Token: ${config.token}`,
    `         (source: ${config.tokenSource}; rotate via "npm run rotate-token" in server/)`,
    '',
    '  Register with Claude Code:',
    `    claude mcp add --transport http planner http://${config.host}:${config.port}/mcp \\`,
    `      --header "Authorization: Bearer ${config.token}"`,
    '',
  ].join('\n');
  // eslint-disable-next-line no-console
  console.log(banner);
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('Failed to start planner server:', err);
  process.exit(1);
});
