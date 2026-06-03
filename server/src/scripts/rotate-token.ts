import { loadConfig, rotateToken } from '../config.js';

const config = loadConfig();
const fresh = rotateToken(config.dataDir);
console.log('New planner token generated.');
console.log('Saved to:', `${config.dataDir}/token`);
console.log('Token:', fresh);
console.log('Restart the server and update any MCP clients with the new token.');
