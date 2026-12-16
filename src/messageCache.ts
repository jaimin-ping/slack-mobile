import { Message } from './api';
import { storage } from './storage';

interface CachedThread {
  messages: Message[];
  hasMore: boolean;
}

/**
 * The last messages shown for a channel or a thread, kept both in memory (for an instant read on mount --
 * `getCachedMessages` must stay synchronous) and on disk, so the same instant "show what was here last
 * time" survives the app being killed and relaunched, not just a screen remount within one running
 * session. `load()` in ChatScreen still runs underneath every time to bring this current, the same
 * "show the stale copy, then quietly refresh" shape as the rest of the app's realtime updates.
 */
const cache = new Map<string, CachedThread>();

const keyFor = (slug: string, channelId: number, parentId?: number | null) =>
  `${slug}/${parentId ? `thread-${parentId}` : `channel-${channelId}`}`;

// Conversations already fetched since the app started. An empty one has no messages to cache, but it is not new either.
const loaded = new Set<string>();

export function markLoaded(slug: string, channelId: number, parentId?: number | null) {
  loaded.add(keyFor(slug, channelId, parentId));
}

export function wasLoaded(slug: string, channelId: number, parentId?: number | null): boolean {
  return loaded.has(keyFor(slug, channelId, parentId));
}

export function getCachedMessages(slug: string, channelId: number, parentId?: number | null): CachedThread | undefined {
  return cache.get(keyFor(slug, channelId, parentId));
}

// Keeps the persisted copy small and the read at app start fast: only the most recently shown
// conversations, and only enough of each to fill the screen instantly -- load() brings in the rest.
const MAX_CACHED_THREADS = 15;
const MAX_PERSISTED_MESSAGES = 20;
const STORAGE_KEY = 'msgcache:v1';
const DEBOUNCE_MS = 1500;

// Which account the in-memory cache (and whatever's on disk) belongs to -- null until hydrateMessageCache()
// has run, so nothing gets persisted (or read back) before it's known whose data this is.
let owner: number | null = null;
let order: string[] = []; // least- to most-recently-set, for trimming to MAX_CACHED_THREADS.
let saveTimer: ReturnType<typeof setTimeout> | null = null;

export function setCachedMessages(slug: string, channelId: number, parentId: number | null | undefined, messages: Message[], hasMore: boolean) {
  // An empty page (still loading, or a transient error cleared it) must never overwrite a good cache entry.
  if (messages.length === 0) return;

  const key = keyFor(slug, channelId, parentId);
  cache.set(key, { messages, hasMore });
  order = [...order.filter((k) => k !== key), key];

  if (owner === null) return; // hydrateMessageCache() hasn't run yet -- nowhere safe to persist this under.
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(persistNow, DEBOUNCE_MS);
}

async function persistNow(): Promise<void> {
  saveTimer = null;
  if (owner === null) return;

  order = order.slice(-MAX_CACHED_THREADS);
  const entries: Record<string, CachedThread> = {};
  for (const key of order) {
    const cached = cache.get(key);
    if (cached) entries[key] = { hasMore: cached.hasMore, messages: cached.messages.slice(-MAX_PERSISTED_MESSAGES) };
  }

  try {
    await storage.set(STORAGE_KEY, JSON.stringify({ owner, order, entries }));
  } catch {
    // Best effort: the in-memory cache, and the next load(), still work without this.
  }
}

/**
 * Loads whatever was persisted for this account, if any, into memory, so the first ChatScreen of this
 * session can already show it. Must run (and finish) before the first screen mounts -- App.tsx's own
 * one-time startup work is the only loading this should ever cause. A previous account's in-memory
 * entries (from switching accounts without restarting the app) are always cleared first, whether or
 * not this account has anything of its own on disk.
 */
export async function hydrateMessageCache(userId: number): Promise<void> {
  cache.clear();
  loaded.clear();
  order = [];
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  owner = userId;

  try {
    const raw = await storage.get(STORAGE_KEY);
    if (!raw) return;

    const saved = JSON.parse(raw) as { owner: number; order: string[]; entries: Record<string, CachedThread> };
    if (saved.owner !== userId) return; // Another account's cache -- never shown under this one.

    order = Array.isArray(saved.order) ? saved.order : [];
    for (const key of order) {
      const entry = saved.entries?.[key];
      if (entry) cache.set(key, entry);
    }
  } catch {
    // A corrupt or unreadable entry just means a normal first load, not a crash.
  }
}

/** Clears every cached conversation, in memory and on disk. Call wherever resetWorkspaceData() is called
 * (signing out with no other account to fall back on) -- a different account's messages must never show
 * up under this one. */
export function resetMessageCache() {
  cache.clear();
  loaded.clear();
  order = [];
  owner = null;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  storage.remove(STORAGE_KEY).catch(() => {});
}
