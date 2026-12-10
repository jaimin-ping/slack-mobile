/**
 * What every screen's last load() returned, kept across mounting and unmounting it (opening a screen,
 * going back, and opening it again did not use to reuse anything -- each one fetched from zero every
 * time). A screen reads this on mount to show what was last there at once, while its own load() still
 * runs underneath to bring it current -- the same "show the stale copy, then quietly refresh" shape
 * src/messageCache.ts already uses for chat messages, just generic enough for any screen's own data.
 */
const store = new Map<string, unknown>();

export function getCached<T>(key: string): T | undefined {
  return store.get(key) as T | undefined;
}

export function setCached<T>(key: string, value: T): void {
  store.set(key, value);
}

/** Clears every screen's cached data. Call this wherever resetWorkspaceData() is called (account switch, sign-out). */
export function resetDataCache(): void {
  store.clear();
}
