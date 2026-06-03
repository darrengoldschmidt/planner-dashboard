// Client-side store for planner Items. This is the source of truth that
// views read from once it's hydrated — itemApi (the HTTP layer) is only
// called *through* the store from now on.
//
// Why this exists:
//
// Before this, every view called itemApi.list() on render and every action
// awaited a full re-render (which re-fetched every item from the server).
// As the list grew, every click started to feel laggy. The store solves
// that by holding a local snapshot and applying mutations optimistically:
// the cache is updated synchronously, subscribers are notified, then the
// HTTP call fires in the background. On failure the store reverts and
// notifies again so the UI snaps back. The user sees their click land
// immediately and only notices the network if it fails.
//
// Design notes for future maintainers:
//
// 1. *Never* call itemApi.list / create / upsert / remove / setStatus /
//    setPinned / setQuadrant / setColor / reorderFocus / appendNote
//    directly from a view or component. Always go through the store.
//    If you bypass the store, the cache silently goes stale and the next
//    re-render will look wrong (or right, but only by accident).
//
// 2. Server-derived endpoints (todayBuckets, staleForReview, completedSince)
//    don't go through the store yet — those rules live on the server.
//    focusList() *is* derived locally now because it's just a filter +
//    sort over the cache.
//
// 3. The store doesn't know about workspaces. main.ts and settings.ts call
//    `itemStore.reset()` when the active workspace changes — that's the
//    only point the cache gets blown away. If you add another way to
//    switch workspaces, you must call reset() from there too.
//
// 4. Optimistic create uses a client-side temp id (uuid). The temp item is
//    in the cache the instant create() is called, so subscribers re-render
//    with it visible. When the server responds, the temp item is replaced
//    in-place with the server's version (which has the canonical id and
//    any server-defaulted fields). If the user takes an action on the
//    temp item before the server responds, the store waits for the
//    pending create to resolve before applying the dependent mutation.

import { itemApi, PlannerAuthRequiredError } from '../api';
import type { Item, ItemStatus, Quadrant } from '../types';

type Subscriber = () => void;

type PendingCreate = {
  tempId: string;
  promise: Promise<Item>;
};

let items: Item[] = [];
let loaded = false;
let loadingPromise: Promise<Item[]> | null = null;
const subscribers = new Set<Subscriber>();
// Tracks in-flight optimistic creates so dependent mutations (a user
// clicking the freshly added card before the POST resolves) can wait
// for the real id before firing.
const pendingCreates = new Map<string, PendingCreate>();

// ---------------------------------------------------------------------------
// Subscribe
// ---------------------------------------------------------------------------

export function subscribe(fn: Subscriber): () => void {
  subscribers.add(fn);
  return () => {
    subscribers.delete(fn);
  };
}

function notify(): void {
  // Snapshot the set before iterating: a subscriber might unsubscribe
  // itself mid-loop (common for view teardown) and that would mutate the
  // set while we iterate it.
  for (const fn of [...subscribers]) {
    try {
      fn();
    } catch (err) {
      console.error('itemStore subscriber threw', err);
    }
  }
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/**
 * Returns the cached items, fetching from the server on first call.
 * Subsequent calls return the cache instantly — they do not refetch.
 * Use `revalidate()` if you want to force a refetch.
 */
export async function list(): Promise<Item[]> {
  if (loaded) return items;
  if (loadingPromise) return loadingPromise;
  loadingPromise = (async () => {
    try {
      const fetched = await itemApi.list();
      items = fetched;
      loaded = true;
      notify();
      return items;
    } catch (err) {
      // Don't trap the cache in a "loading forever" state on transient
      // errors. Surface the error so the caller can show the connect
      // screen or a retry button; the next list() call will try again.
      loadingPromise = null;
      if (!(err instanceof PlannerAuthRequiredError)) {
        console.error('itemStore.list failed', err);
      }
      throw err;
    }
  })();
  return loadingPromise;
}

/** Synchronous read from the cache. Returns `[]` if not yet hydrated. */
export function getCached(): Item[] {
  return items;
}

export function get(id: string): Item | undefined {
  return items.find((it) => it.id === id);
}

export function isLoaded(): boolean {
  return loaded;
}

/** Await this before calling the synchronous read helpers (get, focusList). */
export async function ensureLoaded(): Promise<void> {
  if (!loaded) await list();
}

/**
 * Look up a single item by id, hydrating the cache first if needed. The
 * cache covers every item in the active workspace, so this is one fetch
 * total — not one per call.
 */
export async function getAsync(id: string): Promise<Item | undefined> {
  if (!loaded) await list();
  return get(id);
}

/**
 * Items pinned to today, sorted by focusOrder. Derived from the cache —
 * this is the client-side equivalent of `itemApi.focusList()` and avoids
 * the extra round-trip the Today view used to make on every render.
 */
export function focusList(): Item[] {
  return items
    .filter((it) => it.pinned && it.status !== 'done')
    .sort((a, b) => (a.focusOrder ?? Number.MAX_SAFE_INTEGER) - (b.focusOrder ?? Number.MAX_SAFE_INTEGER));
}

// ---------------------------------------------------------------------------
// Cache mutations (synchronous, internal)
// ---------------------------------------------------------------------------

function replaceAll(next: Item[]): void {
  items = next;
}

function upsertCache(item: Item): void {
  const idx = items.findIndex((it) => it.id === item.id);
  if (idx === -1) items = [...items, item];
  else {
    const copy = items.slice();
    copy[idx] = item;
    items = copy;
  }
}

function removeFromCache(id: string): Item | undefined {
  const idx = items.findIndex((it) => it.id === id);
  if (idx === -1) return undefined;
  const prev = items[idx];
  items = items.filter((it) => it.id !== id);
  return prev;
}

function patchCacheField(id: string, patch: Partial<Item>): Item | undefined {
  const idx = items.findIndex((it) => it.id === id);
  if (idx === -1) return undefined;
  const next = { ...items[idx], ...patch, lastTouchedAt: new Date().toISOString() };
  const copy = items.slice();
  copy[idx] = next;
  items = copy;
  return items[idx];
}

// ---------------------------------------------------------------------------
// Writes — all optimistic, revert on failure.
//
// Each write does this:
//   1. Snapshot the prior state (so we can revert).
//   2. Mutate the cache synchronously.
//   3. notify() so subscribers re-render with the new state immediately.
//   4. Fire the HTTP call in the background.
//   5. On failure: restore from snapshot, notify(), re-throw so the caller
//      can surface a toast / retry / etc.
//
// Callers can either await the returned promise (to know when the server
// has confirmed) or fire-and-forget — the cache is already updated.
// ---------------------------------------------------------------------------

function newTempId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return `tmp_${crypto.randomUUID()}`;
  }
  return `tmp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function isTempId(id: string): boolean {
  return id.startsWith('tmp_');
}

/**
 * Create an item. Adds a temporary entry to the cache instantly so the UI
 * sees the new item before the server responds; once the POST resolves,
 * the temp entry is replaced with the server's authoritative version.
 *
 * If you await this, you get the server's item (with the real id and any
 * server-defaulted fields). If you don't await, the optimistic item is
 * already in the cache.
 */
export async function create(partial: Pick<Item, 'title' | 'kind'> & Partial<Item>): Promise<Item> {
  const tempId = newTempId();
  const now = new Date().toISOString();
  // Build the defaults first, then layer the caller's partial on top so any
  // explicit fields they passed (notes, tags, dueDate, etc.) win — except
  // the id, which we always force to the temp value so revert-on-fail can
  // find the row reliably.
  const optimistic: Item = {
    notes: '',
    status: 'active',
    people: [],
    tags: [],
    createdAt: now,
    lastTouchedAt: now,
    ...partial,
    id: tempId,
  };
  items = [optimistic, ...items];
  notify();

  const promise = itemApi
    .create(partial)
    .then((created) => {
      // Replace the temp item with the server's authoritative copy.
      const idx = items.findIndex((it) => it.id === tempId);
      if (idx === -1) {
        // The temp was already removed (user undid before server responded).
        // Don't resurrect it.
        return created;
      }
      const copy = items.slice();
      copy[idx] = created;
      items = copy;
      pendingCreates.delete(tempId);
      notify();
      return created;
    })
    .catch((err) => {
      // Roll back the optimistic insert.
      items = items.filter((it) => it.id !== tempId);
      pendingCreates.delete(tempId);
      notify();
      throw err;
    });
  pendingCreates.set(tempId, { tempId, promise });
  return promise;
}

/**
 * If the caller might pass us a temp id (because they're acting on a
 * just-created item), wait for the corresponding create() to resolve so
 * we can route the mutation to the real id. Returns the resolved id.
 */
async function resolveRealId(id: string): Promise<string> {
  if (!isTempId(id)) return id;
  const pending = pendingCreates.get(id);
  if (!pending) return id;
  try {
    const created = await pending.promise;
    return created.id;
  } catch {
    // The create failed; mutations on a non-existent id would 404 anyway.
    return id;
  }
}

export async function upsert(item: Item, touch = true): Promise<Item> {
  const realId = await resolveRealId(item.id);
  const target = { ...item, id: realId };
  const prev = get(realId);
  upsertCache(target);
  notify();
  try {
    const saved = await itemApi.upsert(target, touch);
    upsertCache(saved);
    notify();
    return saved;
  } catch (err) {
    if (prev) {
      upsertCache(prev);
    } else {
      removeFromCache(realId);
    }
    notify();
    throw err;
  }
}

export async function remove(id: string): Promise<void> {
  const realId = await resolveRealId(id);
  const prev = removeFromCache(realId);
  notify();
  try {
    await itemApi.remove(realId);
  } catch (err) {
    if (prev) {
      items = [prev, ...items];
      notify();
    }
    throw err;
  }
}

export async function setStatus(id: string, status: ItemStatus): Promise<void> {
  const realId = await resolveRealId(id);
  const prev = get(realId);
  if (!prev) return itemApi.setStatus(realId, status);
  const completedAt = status === 'done' ? new Date().toISOString() : undefined;
  patchCacheField(realId, { status, completedAt });
  notify();
  try {
    await itemApi.setStatus(realId, status);
  } catch (err) {
    upsertCache(prev);
    notify();
    throw err;
  }
}

export async function setPinned(id: string, pinned: boolean): Promise<void> {
  const realId = await resolveRealId(id);
  const prev = get(realId);
  if (!prev) return itemApi.setPinned(realId, pinned);
  patchCacheField(realId, { pinned });
  notify();
  try {
    await itemApi.setPinned(realId, pinned);
  } catch (err) {
    upsertCache(prev);
    notify();
    throw err;
  }
}

export async function setQuadrant(id: string, quadrant: Quadrant | null): Promise<void> {
  const realId = await resolveRealId(id);
  const prev = get(realId);
  if (!prev) return itemApi.setQuadrant(realId, quadrant);
  patchCacheField(realId, { quadrant: quadrant ?? undefined });
  notify();
  try {
    await itemApi.setQuadrant(realId, quadrant);
  } catch (err) {
    upsertCache(prev);
    notify();
    throw err;
  }
}

export async function setColor(id: string, color: string | null): Promise<void> {
  const realId = await resolveRealId(id);
  const prev = get(realId);
  if (!prev) return itemApi.setColor(realId, color);
  patchCacheField(realId, { color: color ?? undefined });
  notify();
  try {
    await itemApi.setColor(realId, color);
  } catch (err) {
    upsertCache(prev);
    notify();
    throw err;
  }
}

export async function appendNote(id: string, note: string): Promise<void> {
  const realId = await resolveRealId(id);
  const prev = get(realId);
  if (!prev) return itemApi.appendNote(realId, note);
  const trimmed = note.trim();
  if (!trimmed) return;
  const nextNotes = prev.notes
    ? `${prev.notes}\n\n${trimmed}`
    : trimmed;
  patchCacheField(realId, { notes: nextNotes });
  notify();
  try {
    await itemApi.appendNote(realId, note);
  } catch (err) {
    upsertCache(prev);
    notify();
    throw err;
  }
}

/**
 * Reorder focus — the server resolves the canonical positions, so after
 * firing the request we revalidate the cache against the server response.
 * (Doing this fully locally would mean re-implementing the server's
 * neighbour-swap logic in two places; not worth the divergence risk.)
 */
export async function reorderFocus(id: string, direction: -1 | 1): Promise<void> {
  const realId = await resolveRealId(id);
  await itemApi.reorderFocus(realId, direction);
  await revalidate();
}

// ---------------------------------------------------------------------------
// Server-derived endpoints that we deliberately don't cache yet — the
// rules live on the server. Views call these like before; the data they
// return doesn't drive subscribers because the store doesn't hold it.
// ---------------------------------------------------------------------------

export const passthrough = {
  todayBuckets: itemApi.todayBuckets,
  staleForReview: itemApi.staleForReview,
  completedSince: itemApi.completedSince,
};

// ---------------------------------------------------------------------------
// Cache lifecycle
// ---------------------------------------------------------------------------

/**
 * Force a refetch of the full item list. Call this after a workspace
 * switch or any other change that invalidates the entire cache.
 */
export async function revalidate(): Promise<void> {
  try {
    const fresh = await itemApi.list();
    replaceAll(fresh);
    loaded = true;
    notify();
  } catch (err) {
    if (!(err instanceof PlannerAuthRequiredError)) {
      console.error('itemStore.revalidate failed', err);
    }
    throw err;
  }
}

/**
 * Drop the cache entirely. Call this when the user signs out or switches
 * to a different planner workspace — subsequent reads will refetch.
 */
export function reset(): void {
  items = [];
  loaded = false;
  loadingPromise = null;
  pendingCreates.clear();
  notify();
}

// ---------------------------------------------------------------------------
// Convenient grouped export so call sites can do `itemStore.X()` like
// they used to do `itemApi.X()`. Matches the surface of itemApi as closely
// as makes sense.
// ---------------------------------------------------------------------------

export const itemStore = {
  list,
  get,
  getAsync,
  getCached,
  isLoaded,
  ensureLoaded,
  focusList,
  todayBuckets: passthrough.todayBuckets,
  staleForReview: passthrough.staleForReview,
  completedSince: passthrough.completedSince,
  create,
  upsert,
  remove,
  setStatus,
  setPinned,
  setQuadrant,
  setColor,
  appendNote,
  reorderFocus,
  subscribe,
  revalidate,
  reset,
};
