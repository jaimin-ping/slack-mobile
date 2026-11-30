/**
 * The conversation this person is looking at right now (and the thread inside it, if one is open). A push
 * for it is not shown as a banner on top of the conversation they are already reading.
 */
let active: { channelId: number; parentId: number | null } | null = null;

export const setActiveChat = (channelId: number | null, parentId: number | null = null) => {
  active = channelId === null ? null : { channelId, parentId };
};

/** `data` is the push's data (strings): a thread reply only counts as seen when that same thread is open. */
export function isViewingChat(data: { channel_id?: string | number; thread?: string | number | null } | undefined): boolean {
  if (!active || data?.channel_id === undefined || Number(data.channel_id) !== active.channelId) return false;

  const thread = data.thread ? Number(data.thread) : null;

  return thread === active.parentId;
}
