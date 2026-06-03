import type { EmailThread, Item, Settings, Workspace } from '../types';

// -----------------------------------------------------------------------------
// One-shot migration tool: pulls anything that looks like planner data out of
// the browser's IndexedDB (from the old local-storage-only version of this
// app) so it can be imported into the new server-backed SQLite store.
//
// We don't know the exact database/store names the old build used, so this
// tool enumerates every IndexedDB at the origin, dumps every object store,
// and classifies records by shape. Anything unrecognisable is ignored.
// -----------------------------------------------------------------------------

export type MigrationScanResult = {
  items: Item[];
  emails: EmailThread[];
  workspaces: Workspace[];
  settings?: Partial<Settings>;
  // Non-classified records we still pulled out, keyed by "<dbName>.<storeName>".
  // Useful for debugging if the old schema was weird.
  otherStoreCounts: Record<string, number>;
  databasesScanned: string[];
};

function looksLikeItem(v: unknown): v is Item {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return typeof o.id === 'string' && typeof o.title === 'string' && typeof o.kind === 'string';
}

function looksLikeWorkspace(v: unknown): v is Workspace {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return typeof o.id === 'string' && typeof o.name === 'string' && typeof o.createdAt === 'string';
}

function looksLikeEmail(v: unknown): v is EmailThread {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.id === 'string' &&
    typeof o.subject === 'string' &&
    (typeof o.from === 'string' || typeof o.fromAddr === 'string')
  );
}

function looksLikeSettings(v: unknown): v is Partial<Settings> {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return (
    'theme' in o ||
    'staleDays' in o ||
    'waitingQuietDays' in o ||
    'reviewDay' in o ||
    'activeWorkspaceId' in o
  );
}

async function dumpStore(db: IDBDatabase, storeName: string): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result as unknown[]);
      req.onerror = () => reject(req.error);
    } catch (err) {
      reject(err);
    }
  });
}

async function openDb(name: string, version?: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = version ? indexedDB.open(name, version) : indexedDB.open(name);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    // Never upgrade old data in the scan — if the browser thinks we need an
    // upgrade we'd rather bail out than rewrite the schema and lose records.
    req.onupgradeneeded = () => {
      req.transaction?.abort();
      reject(new Error(`Database ${name} wants an upgrade; refusing to touch it.`));
    };
    req.onblocked = () => reject(new Error(`Database ${name} is blocked by another connection.`));
  });
}

export async function scanIndexedDbForPlannerData(): Promise<MigrationScanResult> {
  const result: MigrationScanResult = {
    items: [],
    emails: [],
    workspaces: [],
    otherStoreCounts: {},
    databasesScanned: [],
  };

  if (typeof indexedDB === 'undefined') return result;
  if (typeof indexedDB.databases !== 'function') {
    throw new Error(
      'This browser does not support indexedDB.databases(). Try Chrome, Edge, or a recent Firefox.',
    );
  }

  const dbs = await indexedDB.databases();
  for (const info of dbs) {
    const name = info.name;
    if (!name) continue;
    result.databasesScanned.push(name);

    let db: IDBDatabase;
    try {
      db = await openDb(name, info.version);
    } catch {
      continue;
    }

    const storeNames = Array.from(db.objectStoreNames);
    for (const storeName of storeNames) {
      let records: unknown[] = [];
      try {
        records = await dumpStore(db, storeName);
      } catch {
        continue;
      }
      let classified = 0;

      // Settings were often stored as a single record under a known key —
      // iterate all records and pick the one that quacks like settings.
      for (const rec of records) {
        if (looksLikeItem(rec)) {
          result.items.push(rec);
          classified++;
          continue;
        }
        if (looksLikeWorkspace(rec)) {
          result.workspaces.push(rec);
          classified++;
          continue;
        }
        if (looksLikeEmail(rec)) {
          const e = rec as EmailThread & { fromAddr?: string };
          if (!e.from && typeof e.fromAddr === 'string') e.from = e.fromAddr;
          result.emails.push(e);
          classified++;
          continue;
        }
        if (looksLikeSettings(rec) && !result.settings) {
          result.settings = rec;
          classified++;
        }
      }

      if (classified === 0 && records.length > 0) {
        result.otherStoreCounts[`${name}.${storeName}`] = records.length;
      }
    }
    db.close();
  }

  // Deduplicate by id just in case the old schema had multiple stores with the
  // same id.
  result.items = dedupeById(result.items);
  result.workspaces = dedupeById(result.workspaces);
  result.emails = dedupeById(result.emails);
  return result;
}

function dedupeById<T extends { id: string }>(arr: T[]): T[] {
  const map = new Map<string, T>();
  for (const row of arr) map.set(row.id, row);
  return [...map.values()];
}
