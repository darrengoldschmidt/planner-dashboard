// One-shot Supabase cloud bootstrap for the Planner Dashboard.
//
// What it does (idempotent):
//   1. Connects to your Supabase Postgres via SUPABASE_DB_URL and applies
//      the SQL migration in supabase/migrations/.
//   2. Uses SUPABASE_SERVICE_ROLE_KEY to find or create your admin user
//      (PLANNER_EMAIL / PLANNER_PASSWORD), with email already confirmed.
//   3. Imports the contents of your local SQLite planner (server/data/planner.db)
//      into that user's cloud account, in merge mode (does not delete anything
//      already in the cloud).
//   4. Mints a per-user MCP key and prints it (copy-once).
//   5. Runs a parity check between local and cloud and prints the diff.
//
// Required env (paste into server/.env or export before running):
//   SUPABASE_URL                  https://<ref>.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY     service role key (NEVER ship to browser)
//   SUPABASE_DB_URL               postgres connection URI from
//                                 Supabase Dashboard -> Project Settings ->
//                                 Database -> Connection string -> URI
//                                 (use the "Session pooler" or "Direct" URI
//                                  with your DB password substituted in)
//   PLANNER_EMAIL                 your sign-in email
//   PLANNER_PASSWORD              your sign-in password (min 6 chars)
//
// Run:
//   npm run cloud:bootstrap

import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { createClient } from '@supabase/supabase-js';
import { loadConfig } from '../config.js';
import { createStore } from '../store.js';
import { createCloudStore } from '../cloudStore.js';

type Required = 'SUPABASE_URL' | 'SUPABASE_SERVICE_ROLE_KEY' | 'SUPABASE_DB_URL' | 'PLANNER_EMAIL' | 'PLANNER_PASSWORD';

function requireEnv(name: Required): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required env var ${name}.`);
  return value;
}

function findRepoRoot(): string {
  // server/dist/scripts/ in build output, server/src/scripts/ in dev.
  const here = fileURLToPath(import.meta.url);
  let dir = path.dirname(here);
  for (let i = 0; i < 6; i++) {
    if (fs.existsSync(path.join(dir, 'supabase', 'migrations'))) return dir;
    dir = path.dirname(dir);
  }
  throw new Error('Could not locate supabase/migrations relative to this script.');
}

function maskUrl(uri: string): string {
  return uri.replace(/:[^:@]*@/, ':****@');
}

async function applyMigrations(connectionString: string): Promise<void> {
  const root = findRepoRoot();
  const dir = path.join(root, 'supabase', 'migrations');
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  if (!files.length) {
    console.log('No migrations found, skipping schema apply.');
    return;
  }
  // Self-signed cert on Supabase pooler — relax verification but keep TLS.
  const client = new pg.Client({
    connectionString,
    ssl: { rejectUnauthorized: false },
  });
  await client.connect();
  try {
    for (const file of files) {
      const sql = fs.readFileSync(path.join(dir, file), 'utf8');
      console.log(`Applying ${file} ...`);
      await client.query(sql);
    }
  } finally {
    await client.end();
  }
}

async function ensureUser(
  url: string,
  serviceRoleKey: string,
  email: string,
  password: string,
): Promise<{ id: string; created: boolean }> {
  const admin = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  // Look up an existing user. Supabase admin pagination is 50/page by default.
  let page = 1;
  while (true) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(`listUsers failed: ${error.message}`);
    const match = data.users.find((u) => (u.email ?? '').toLowerCase() === email.toLowerCase());
    if (match) {
      // Reset password and confirm email so subsequent sign-in works.
      const { error: updateError } = await admin.auth.admin.updateUserById(match.id, {
        password,
        email_confirm: true,
      });
      if (updateError) throw new Error(`updateUserById failed: ${updateError.message}`);
      return { id: match.id, created: false };
    }
    if (data.users.length < 200) break;
    page += 1;
  }
  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (createError || !created.user) {
    throw new Error(`createUser failed: ${createError?.message ?? 'unknown error'}`);
  }
  return { id: created.user.id, created: true };
}

async function importLocalToCloud(
  url: string,
  serviceRoleKey: string,
  userId: string,
  dataDir: string,
): Promise<{ items: number; workspaces: number; emails: number }> {
  if (!fs.existsSync(path.join(dataDir, 'planner.db'))) {
    console.log(`No local database at ${dataDir}/planner.db, skipping import.`);
    return { items: 0, workspaces: 0, emails: 0 };
  }
  const local = createStore({ dataDir });
  const cloud = createCloudStore({ url, serviceRoleKey, userId });

  const snapshot = local.exportSnapshot();
  const admin = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Workspaces first (FK target).
  if (snapshot.workspaces.length) {
    const rows = snapshot.workspaces.map((w) => ({
      id: w.id,
      user_id: userId,
      name: w.name,
      order_index: w.order,
      created_at: w.createdAt,
      gmail_client_id: w.gmailClientId ?? null,
      gmail_tracking_label: w.gmailTrackingLabel ?? null,
    }));
    const { error } = await admin.from('workspaces').upsert(rows);
    if (error) throw new Error(`upsert workspaces: ${error.message}`);
  }
  const activeWsId = await cloud.getActiveWorkspaceId();
  if (snapshot.items.length) {
    const rows = snapshot.items.map((it) => ({
      id: it.id,
      user_id: userId,
      kind: it.kind,
      title: it.title,
      next_action: it.nextAction ?? null,
      notes: it.notes ?? '',
      status: it.status,
      people: it.people ?? [],
      tags: it.tags ?? [],
      due_date: it.dueDate ?? null,
      snooze_until: it.snoozeUntil ?? null,
      waiting_since: it.waitingSince ?? null,
      gmail_thread_id: it.gmailThreadId ?? null,
      created_at: it.createdAt,
      last_touched_at: it.lastTouchedAt,
      completed_at: it.completedAt ?? null,
      pinned: it.pinned ?? null,
      focus_order: it.focusOrder ?? null,
      project_id: it.projectId ?? null,
      quadrant: it.quadrant ?? null,
      workspace_id: it.workspaceId ?? activeWsId,
      roadblocks: it.roadblocks ?? null,
      steps: it.steps ?? null,
      color: it.color ?? null,
      importance_score: it.importanceScore ?? null,
      difficulty_score: it.difficultyScore ?? null,
    }));
    const { error } = await admin.from('items').upsert(rows);
    if (error) throw new Error(`upsert items: ${error.message}`);
  }
  if (snapshot.emails.length) {
    const rows = snapshot.emails.map((e) => ({
      id: e.id,
      user_id: userId,
      subject: e.subject,
      from_addr: e.from,
      snippet: e.snippet,
      date: e.date,
      label_ids: e.labelIds ?? [],
      workspace_id: e.workspaceId ?? activeWsId,
    }));
    const { error } = await admin.from('email_threads').upsert(rows);
    if (error) throw new Error(`upsert emails: ${error.message}`);
  }
  // Settings — write once, do not overwrite if user already changed them in the cloud.
  const existing = await cloud.settingsApi.get();
  const next = {
    ...existing,
    ...snapshot.settings,
    activeWorkspaceId: existing.activeWorkspaceId ?? snapshot.settings.activeWorkspaceId ?? activeWsId,
  };
  await cloud.settingsApi.update(next);

  // Boards/lists/cards — local-only data, import as-is.
  type LocalRoot = ReturnType<typeof createStore>;
  const localRoot = local as LocalRoot;
  const allBoards = localRoot.boardApi.list();
  if (allBoards.length) {
    const boardRows = allBoards.map((b) => ({
      id: b.id,
      user_id: userId,
      workspace_id: b.workspaceId,
      name: b.name,
      description: b.description ?? null,
      order_index: b.order,
      show_position_numbers: b.showPositionNumbers,
      created_at: b.createdAt,
      archived_at: b.archivedAt ?? null,
    }));
    const { error: boardErr } = await admin.from('boards').upsert(boardRows);
    if (boardErr) throw new Error(`upsert boards: ${boardErr.message}`);
    for (const board of allBoards) {
      const lists = localRoot.boardApi.listLists(board.id);
      if (lists.length) {
        const listRows = lists.map((l) => ({
          id: l.id,
          user_id: userId,
          board_id: l.boardId,
          name: l.name,
          position: l.position,
          width: l.width ?? null,
          created_at: l.createdAt,
        }));
        const { error: listErr } = await admin.from('board_lists').upsert(listRows);
        if (listErr) throw new Error(`upsert board_lists: ${listErr.message}`);
      }
      const cards = localRoot.boardApi.listCards(board.id);
      if (cards.length) {
        const cardRows = cards.map((c) => ({
          id: c.id,
          user_id: userId,
          board_id: c.boardId,
          list_id: c.listId,
          title: c.title,
          notes: c.notes ?? '',
          position: c.position,
          due_date: c.dueDate ?? null,
          checklist: c.checklist ?? null,
          linked_item_id: c.linkedItemId ?? null,
          roadblocks: c.roadblocks ?? null,
          importance_score: c.importanceScore ?? null,
          difficulty_score: c.difficultyScore ?? null,
          created_at: c.createdAt,
          last_touched_at: c.lastTouchedAt,
          completed_at: c.completedAt ?? null,
        }));
        const { error: cardErr } = await admin.from('board_cards').upsert(cardRows);
        if (cardErr) throw new Error(`upsert board_cards: ${cardErr.message}`);
      }
    }
  }

  return {
    items: snapshot.items.length,
    workspaces: snapshot.workspaces.length,
    emails: snapshot.emails.length,
  };
}

async function mintMcpKey(
  url: string,
  serviceRoleKey: string,
  userId: string,
  name: string,
): Promise<string> {
  const admin = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const token = `pln_mcp_${randomBytes(32).toString('hex')}`;
  const hash = createHash('sha256').update(token).digest('hex');
  const { error } = await admin.from('mcp_keys').insert({
    user_id: userId,
    name,
    key_prefix: `${token.slice(0, 14)}...`,
    key_hash: hash,
  });
  if (error) throw new Error(`mint mcp key: ${error.message}`);
  return token;
}

async function main(): Promise<void> {
  const config = loadConfig();
  const supabaseUrl = requireEnv('SUPABASE_URL');
  const serviceRoleKey = requireEnv('SUPABASE_SERVICE_ROLE_KEY');
  const dbUrl = requireEnv('SUPABASE_DB_URL');
  const email = requireEnv('PLANNER_EMAIL');
  const password = requireEnv('PLANNER_PASSWORD');

  console.log('--- Planner cloud bootstrap ---');
  console.log(`Supabase URL : ${supabaseUrl}`);
  console.log(`Postgres URI : ${maskUrl(dbUrl)}`);
  console.log(`Account      : ${email}`);
  console.log(`Local data   : ${config.dataDir}`);

  console.log('\n[1/5] Applying schema migrations...');
  await applyMigrations(dbUrl);
  console.log('  schema OK');

  console.log('\n[2/5] Ensuring admin user exists...');
  const user = await ensureUser(supabaseUrl, serviceRoleKey, email, password);
  console.log(`  user id=${user.id} (${user.created ? 'created' : 'updated'})`);

  console.log('\n[3/5] Importing local planner into cloud...');
  const imported = await importLocalToCloud(
    supabaseUrl,
    serviceRoleKey,
    user.id,
    config.dataDir,
  );
  console.log(
    `  imported workspaces=${imported.workspaces} items=${imported.items} emails=${imported.emails}`,
  );

  console.log('\n[4/5] Minting a cloud MCP key...');
  const mcpKeyName = process.env.PLANNER_MCP_KEY_NAME?.trim() || 'bootstrap';
  const mcpToken = await mintMcpKey(supabaseUrl, serviceRoleKey, user.id, mcpKeyName);
  console.log('  Use this as the bearer token for the deployed MCP shim:');
  console.log(`  ${mcpToken}`);

  console.log('\n[5/5] Verifying parity...');
  const cloud = createCloudStore({ url: supabaseUrl, serviceRoleKey, userId: user.id });
  const local = createStore({ dataDir: config.dataDir });
  const localSnap = local.exportSnapshot();
  const cloudSnap = await cloud.exportSnapshot();
  const summary = {
    local: {
      items: localSnap.items.length,
      workspaces: localSnap.workspaces.length,
      emails: localSnap.emails.length,
    },
    cloud: {
      items: cloudSnap.items.length,
      workspaces: cloudSnap.workspaces.length,
      emails: cloudSnap.emails.length,
    },
  };
  console.log('  ' + JSON.stringify(summary));

  console.log('\nAll done.');
  console.log('  - Web UI: open Settings -> Storage mode -> Cloud account, paste your');
  console.log(`    Supabase URL (${supabaseUrl}) and anon key, then sign in as ${email}.`);
  console.log('  - MCP clients: copy the bearer token above and the deployed /mcp URL.');
}

main().catch((err) => {
  console.error('cloud-bootstrap failed:', err);
  process.exit(1);
});
