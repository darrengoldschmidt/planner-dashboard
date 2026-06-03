// Compare a local SQLite planner snapshot to a Supabase cloud snapshot for
// a given user. Used during the local + cloud dual-run window so divergence
// is something you can check on demand instead of having to feel out.
//
// Usage:
//   tsx server/src/scripts/parity-check.ts \
//     --local server/data \
//     --user 00000000-0000-0000-0000-000000000000
//
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are read from the environment.

import { loadConfig } from '../config.js';
import { createStore } from '../store.js';
import { createCloudStore } from '../cloudStore.js';
import type { Item, Workspace, EmailThread, Settings } from '../types.js';

type Snapshot = {
  workspaces: Workspace[];
  items: Item[];
  emails: EmailThread[];
  settings: Settings;
};

function parseArgs(argv: string[]): { local?: string; user?: string } {
  const out: { local?: string; user?: string } = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--local') out.local = argv[++i];
    else if (arg === '--user') out.user = argv[++i];
  }
  return out;
}

function indexBy<T extends { id: string }>(rows: T[]): Map<string, T> {
  return new Map(rows.map((r) => [r.id, r]));
}

function diffSets<T extends { id: string }>(
  label: string,
  a: T[],
  b: T[],
  comparator: (left: T, right: T) => string[],
): string[] {
  const diffs: string[] = [];
  const aById = indexBy(a);
  const bById = indexBy(b);
  for (const id of aById.keys()) {
    if (!bById.has(id)) diffs.push(`${label} ${id} only in local`);
  }
  for (const id of bById.keys()) {
    if (!aById.has(id)) diffs.push(`${label} ${id} only in cloud`);
  }
  for (const [id, local] of aById.entries()) {
    const cloud = bById.get(id);
    if (!cloud) continue;
    for (const issue of comparator(local, cloud)) {
      diffs.push(`${label} ${id}: ${issue}`);
    }
  }
  return diffs;
}

function compareItem(local: Item, cloud: Item): string[] {
  const issues: string[] = [];
  const fields: (keyof Item)[] = [
    'kind',
    'title',
    'status',
    'notes',
    'dueDate',
    'workspaceId',
    'pinned',
    'completedAt',
    'importanceScore',
    'difficultyScore',
  ];
  for (const f of fields) {
    if (JSON.stringify(local[f] ?? null) !== JSON.stringify(cloud[f] ?? null)) {
      issues.push(`${String(f)} differs (local=${JSON.stringify(local[f])} cloud=${JSON.stringify(cloud[f])})`);
    }
  }
  if (JSON.stringify((local.tags ?? []).slice().sort()) !== JSON.stringify((cloud.tags ?? []).slice().sort())) {
    issues.push('tags differ');
  }
  return issues;
}

function compareWorkspace(local: Workspace, cloud: Workspace): string[] {
  const issues: string[] = [];
  if (local.name !== cloud.name) issues.push(`name differs (${local.name} vs ${cloud.name})`);
  return issues;
}

function compareEmail(local: EmailThread, cloud: EmailThread): string[] {
  const issues: string[] = [];
  if (local.subject !== cloud.subject) issues.push('subject differs');
  if (local.from !== cloud.from) issues.push('from differs');
  if (local.workspaceId !== cloud.workspaceId) issues.push('workspaceId differs');
  return issues;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const config = loadConfig();
  if (!config.supabase) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in the environment.');
  }
  if (!args.user) {
    throw new Error('Pass --user <auth.users.id> for the cloud account to compare against.');
  }
  const dataDir = args.local ?? config.dataDir;
  const local = createStore({ dataDir });
  const cloud = createCloudStore({
    url: config.supabase.url,
    serviceRoleKey: config.supabase.serviceRoleKey,
    userId: args.user,
  });

  const localSnap = local.exportSnapshot();
  const cloudSnap = await cloud.exportSnapshot();
  const localData: Snapshot = {
    workspaces: localSnap.workspaces,
    items: localSnap.items,
    emails: localSnap.emails,
    settings: localSnap.settings,
  };
  const cloudData: Snapshot = {
    workspaces: cloudSnap.workspaces,
    items: cloudSnap.items,
    emails: cloudSnap.emails,
    settings: cloudSnap.settings,
  };

  const summary = {
    counts: {
      local: {
        workspaces: localData.workspaces.length,
        items: localData.items.length,
        emails: localData.emails.length,
      },
      cloud: {
        workspaces: cloudData.workspaces.length,
        items: cloudData.items.length,
        emails: cloudData.emails.length,
      },
    },
    diffs: [
      ...diffSets('workspace', localData.workspaces, cloudData.workspaces, compareWorkspace),
      ...diffSets('item', localData.items, cloudData.items, compareItem),
      ...diffSets('email', localData.emails, cloudData.emails, compareEmail),
    ],
    settingsMatch:
      JSON.stringify({ ...localData.settings, activeWorkspaceId: undefined }) ===
      JSON.stringify({ ...cloudData.settings, activeWorkspaceId: undefined }),
  };

  const ok = summary.diffs.length === 0 && summary.settingsMatch;
  // eslint-disable-next-line no-console
  console.log(JSON.stringify(summary, null, 2));
  if (!ok) {
    // Non-zero exit so this can run in CI / scheduled checks.
    process.exit(1);
  }
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('parity-check failed:', err);
  process.exit(1);
});
