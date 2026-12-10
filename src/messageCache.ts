import { Message } from './api';

interface CachedThread {
  messages: Message[];
  hasMore: boolean;
}

/**
 * The last messages shown for a channel or a thread, kept across screen mounts (opening a conversation,
 * going back, and opening it again does not currently reuse anything -- ChatScreen fetches from zero
 * every time). Reading this on mount lets it show what was last there at once, while `load()` still runs
 * underneath to bring it current -- the same "show the stale copy, then quietly refresh" shape as the rest
 * of the app's realtime updates.
 */
const cache = new Map<string, CachedThread>();

const keyFor = (channelId: number, parentId?: number | null) => (parentId ? `thread-${parentId}` : `channel-${channelId}`);

export function getCachedMessages(channelId: number, parentId?: number | null): CachedThread | undefined {
  return cache.get(keyFor(channelId, parentId));
}

export function setCachedMessages(channelId: number, parentId: number | null | undefined, messages: Message[], hasMore: boolean) {
  // An empty page (still loading, or a transient error cleared it) must never overwrite a good cache entry.
  if (messages.length === 0) return;

  cache.set(keyFor(channelId, parentId), { messages, hasMore });
}

/** Clears every cached conversation. Call this wherever resetWorkspaceData() is called (account switch, sign-out). */
export function resetMessageCache() {
  cache.clear();
}
