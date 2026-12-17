import { storage } from './storage';

/**
 * What every screen's last load() returned, kept across mounting and unmounting it (opening a screen,
 * going back, and opening it again did not use to reuse anything -- each one fetched from zero every
 * time). A screen reads this on mount to show what was last there at once, while its own load() still
 * runs underneath to bring it current -- the same "show the stale copy, then quietly refresh" shape
 * src/messageCache.ts already uses for chat messages, just generic enough for any screen's own data.
 *
 * Also persisted to disk (encrypted, debounced, account-scoped) the same way messageCache.ts is --
 * without this, every screen's cache was wiped on every cold start, so the loading bar came back once
 * for each screen after the app was killed and reopened, even for a section already visited before.
 */
const store = new Map<string, unknown>();

export function getCached<T>(key: string): T | undefined {
  return store.get(key) as T | undefined;
}

const STORAGE_KEY = 'datacache:v1';
const DEBOUNCE_MS = 1500;
// A single runaway entry (a long saved-items list, say) must not stop every other screen's cache from
// persisting -- EncryptedStorage is meant for small values, not a database.
const MAX_SERIALIZED_LENGTH = 3 * 1024 * 1024;

// Which account this cache (in memory, and whatever's on disk) belongs to -- null until hydrateDataCache()
// has run, so nothing gets persisted (or read back) before it's known whose data this is.
let owner: number | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

export function setCached<T>(key: string, value: T): void {
  store.set(key, value);

  if (owner === null) return; // hydrateDataCache() hasn't run yet -- nowhere safe to persist this under.
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(persistNow, DEBOUNCE_MS);
}

async function persistNow(): Promise<void> {
  saveTimer = null;
  if (owner === null) return;

  try {
    const entries: Record<string, unknown> = {};
    for (const [key, value] of store) entries[key] = value;

    const serialized = JSON.stringify({ owner, entries });
    if (serialized.length > MAX_SERIALIZED_LENGTH) return; // Too big to be worth persisting this time around.

    await storage.set(STORAGE_KEY, serialized);
  } catch {
    // Best effort: the in-memory cache still works without this.
  }
}

/**
 * Loads whatever was persisted for this account, if any, into memory, so the first screen of this
 * session can already show it. A previous account's in-memory entries are always cleared first, whether
 * or not this account has anything of its own on disk.
 */
export async function hydrateDataCache(userId: number): Promise<void> {
  store.clear();
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  owner = userId;

  try {
    const raw = await storage.get(STORAGE_KEY);
    if (!raw) return;

    const saved = JSON.parse(raw) as { owner: number; entries: Record<string, unknown> };
    if (saved.owner !== userId) return; // Another account's cache -- never shown under this one.

    for (const [key, value] of Object.entries(saved.entries ?? {})) store.set(key, value);
  } catch {
    // A corrupt or unreadable entry just means a normal first load, not a crash.
  }
}

/** Clears every screen's cached data, in memory and on disk. Call this wherever resetWorkspaceData() is
 * called (signing out with no other account to fall back on) -- a different account's data must never
 * show up under this one. */
export function resetDataCache(): void {
  store.clear();
  owner = null;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  storage.remove(STORAGE_KEY).catch(() => {});
}
