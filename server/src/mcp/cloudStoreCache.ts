import { createCloudStore, type CloudPlannerStore } from '../cloudStore.js';
import { asyncFromCloud, type AsyncPlannerStore } from './storeAdapter.js';

// One CloudPlannerStore (and its AsyncPlannerStore adapter) per Supabase user
// per deployment URL. Creating a fresh Supabase client on every request worked
// but wasted CPU and connection churn under agent bursts.

const MAX_ENTRIES = 500;
type Entry = { cloud: CloudPlannerStore; async: AsyncPlannerStore };
const cache = new Map<string, Entry>();

/** LRU-ish: on hit, move key to the Map's end (delete + set). */
function touch(key: string, value: Entry): Entry {
  cache.delete(key);
  cache.set(key, value);
  return value;
}

function evictIfNeeded(): void {
  while (cache.size > MAX_ENTRIES) {
    const first = cache.keys().next().value;
    if (first === undefined) return;
    cache.delete(first);
  }
}

function getOrCreate(options: {
  url: string;
  serviceRoleKey: string;
  userId: string;
}): Entry {
  const key = `${options.url}::${options.userId}`;
  const hit = cache.get(key);
  if (hit) return touch(key, hit);
  const cloud = createCloudStore({
    url: options.url,
    serviceRoleKey: options.serviceRoleKey,
    userId: options.userId,
  });
  const entry: Entry = { cloud, async: asyncFromCloud(cloud) };
  cache.set(key, entry);
  evictIfNeeded();
  return entry;
}

export function getCachedAsyncCloudStore(options: {
  url: string;
  serviceRoleKey: string;
  userId: string;
}): AsyncPlannerStore {
  return getOrCreate(options).async;
}

export function getCachedCloudStore(options: {
  url: string;
  serviceRoleKey: string;
  userId: string;
}): CloudPlannerStore {
  return getOrCreate(options).cloud;
}

/** Test hook — clears the singleton cache between runs. */
export function __resetCloudStoreCacheForTests(): void {
  cache.clear();
}
