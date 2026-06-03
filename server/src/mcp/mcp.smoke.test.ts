import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { buildApp } from '../buildApp.js';
import { loadConfig } from '../config.js';
import { createStore } from '../store.js';
import { __resetCloudStoreCacheForTests, getCachedAsyncCloudStore } from './cloudStoreCache.js';

function parseFirstSseData(body: string): unknown {
  for (const line of body.split('\n')) {
    if (line.startsWith('data: ')) return JSON.parse(line.slice(6));
  }
  throw new Error('No SSE data line in MCP response');
}

describe('MCP HTTP smoke', () => {
  let tmpDir: string;
  let prevEnv: Record<string, string | undefined>;
  const token = 'mcp-smoke-test-token-' + Math.random().toString(36).slice(2);
  let store: ReturnType<typeof createStore>;

  before(() => {
    __resetCloudStoreCacheForTests();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'planner-mcp-smoke-'));
    prevEnv = {
      DATA_DIR: process.env.DATA_DIR,
      PLANNER_TOKEN: process.env.PLANNER_TOKEN,
      SUPABASE_URL: process.env.SUPABASE_URL,
      SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    };
    process.env.DATA_DIR = tmpDir;
    process.env.PLANNER_TOKEN = token;
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    const config = loadConfig();
    assert.equal(config.token, token);
    store = createStore({ dataDir: config.dataDir });
  });

  after(() => {
    store.db.close();
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      /* best-effort cleanup */
    }
    __resetCloudStoreCacheForTests();
  });

  test('tools/list exposes full tool surface', async () => {
    const config = loadConfig();
    const app = await buildApp(store, config, { enableRequestLogger: false });

    const res = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/json, text/event-stream',
      },
      payload: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/list',
        params: {},
      },
    });

    assert.equal(res.statusCode, 200);
    const msg = parseFirstSseData(res.body) as { result?: { tools?: { name: string }[] } };
    const names = msg.result?.tools?.map((t) => t.name) ?? [];
    assert.ok(names.includes('export_snapshot'));
    assert.ok(names.includes('bulk_tag'));
    assert.ok(names.length >= 50, `expected >= 50 tools, got ${names.length}`);
    await app.close();
  });

  test('tools/call returns structured error for missing item', async () => {
    const config = loadConfig();
    const app = await buildApp(store, config, { enableRequestLogger: false });

    const res = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/json, text/event-stream',
      },
      payload: {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'get_item',
          arguments: { id: '00000000-0000-0000-0000-000000000000' },
        },
      },
    });

    assert.equal(res.statusCode, 200);
    const msg = parseFirstSseData(res.body) as {
      result?: { isError?: boolean; content?: { text: string }[] };
    };
    assert.equal(msg.result?.isError, true);
    const text = msg.result?.content?.[0]?.text ?? '';
    const parsed = JSON.parse(text) as { ok?: boolean; error?: { code?: string } };
    assert.equal(parsed.ok, false);
    assert.equal(parsed.error?.code, 'not_found');
    await app.close();
  });

  test('cloud store cache returns same object for same user', async () => {
    __resetCloudStoreCacheForTests();
    const a = getCachedAsyncCloudStore({
      url: 'https://example.supabase.co',
      serviceRoleKey: 'test-key',
      userId: 'user-1',
    });
    const b = getCachedAsyncCloudStore({
      url: 'https://example.supabase.co',
      serviceRoleKey: 'test-key',
      userId: 'user-1',
    });
    assert.equal(a, b);
    const c = getCachedAsyncCloudStore({
      url: 'https://example.supabase.co',
      serviceRoleKey: 'test-key',
      userId: 'user-2',
    });
    assert.notEqual(a, c);
  });
});
