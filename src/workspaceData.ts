import { Channel, groupDmName, personName, User } from './api';

export interface CustomEmoji {
  id: number;
  name: string;
  url: string;
}

export interface Extras {
  groups: { id: number; handle: string; member_ids: number[] }[];
  emojis: CustomEmoji[];
  sections: { id: number; name: string }[];
}

let members: User[] = [];
let extras: Extras = { groups: [], emojis: [], sections: [] };

/** The Home screen keeps this current, so chat screens can offer mentions and emoji. */
export function setWorkspaceData(nextMembers: User[], nextExtras: Extras) {
  members = nextMembers;
  extras = nextExtras;
}

export const getExtras = () => extras;

export const getMembers = () => members;

/**
 * Clears every cached workspace/channel fact. Call this when switching to a different signed-in
 * account -- channel IDs are only unique within one workspace, so a stale entry here could otherwise
 * show one account's channel title (e.g. a DM partner's name) under a different account's channel ID.
 */
export function resetWorkspaceData() {
  members = [];
  extras = { groups: [], emojis: [], sections: [] };
  channelMeta.clear();
}

export function mentionNames(meId?: number): string[] {
  return [
    ...members.filter((member) => member.id !== meId).map((member) => member.name),
    'channel',
    'here',
    ...extras.groups.map((group) => group.handle),
  ];
}

// ---------------------------------------------------------------------------
// Conversations: what the real-time layer and the huddle ring need to know.
// ---------------------------------------------------------------------------

export interface ChannelMeta {
  slug: string;
  stream: string;
  title: string;
  type: Channel['type'];
  muted: boolean;
  notifyLevel: NonNullable<Channel['notify_level']>;
  /** The other people in a direct message or group message (empty for a channel). */
  dmUserIds: number[];
  /** An app's conversation ("ping_team"): read-only. */
  app: string | null;
}

const channelMeta = new Map<number, ChannelMeta>();
const streamListeners = new Set<(changed: number[]) => void>();

const titleOf = (channel: Channel, people: User[]): string => {
  if (channel.type !== 'dm') return `#${channel.name ?? ''}`;
  if (channel.app === 'ping_team') return 'Ping Team';
  if (channel.dm_user_id === null && channel.dm_user_ids?.length) return groupDmName(channel, people);

  const partner = people.find((person) => person.id === channel.dm_user_id);

  return partner ? personName(partner) : 'Direct message';
};

/**
 * Remembers every conversation's current stream name and title. When a stream changes (someone was
 * removed from it) the listeners hear about it, so they can leave the old name and join the new one.
 */
export function setChannelRegistry(slug: string, channels: Channel[], people: User[]) {
  const changed: number[] = [];

  for (const channel of channels) {
    const stream = channel.stream ?? `channel.${channel.id}`;
    const before = channelMeta.get(channel.id);

    if (before && before.stream !== stream) changed.push(channel.id);

    channelMeta.set(channel.id, {
      slug,
      stream,
      title: titleOf(channel, people),
      type: channel.type,
      muted: !!channel.muted,
      notifyLevel: channel.notify_level ?? 'mentions',
      dmUserIds: channel.dm_user_id !== null && channel.dm_user_id !== undefined ? [channel.dm_user_id] : (channel.dm_user_ids ?? []),
      app: channel.app ?? null,
    });
  }

  if (changed.length > 0) streamListeners.forEach((listener) => listener(changed));
}

/** "channel.42" until the server hands out a rotated name. */
export const streamFor = (channelId: number): string => channelMeta.get(channelId)?.stream ?? `channel.${channelId}`;

export const getChannelMeta = (channelId: number): ChannelMeta | undefined => channelMeta.get(channelId);

/** The workspace the app is showing right now (every conversation in the registry belongs to it). */
export const currentSlug = (): string | undefined => channelMeta.values().next().value?.slug;

/** Channels (not DMs) this person can see, for the "#" suggestions in the composer. */
export function listChannels(): { id: number; name: string; type: Channel['type'] }[] {
  return [...channelMeta]
    .filter(([, meta]) => meta.type !== 'dm')
    .map(([id, meta]) => ({ id, name: meta.title.replace(/^#/, ''), type: meta.type }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** A conversation by its channel name ("ops" for #ops), so "#ops" in a message can become a link. */
export function findChannelByName(name: string): { id: number; meta: ChannelMeta } | undefined {
  const wanted = `#${name.toLowerCase()}`;

  for (const [id, meta] of channelMeta) {
    if (meta.type !== 'dm' && meta.title.toLowerCase() === wanted) return { id, meta };
  }

  return undefined;
}

export function onStreamsChanged(listener: (changed: number[]) => void): () => void {
  streamListeners.add(listener);

  return () => {
    streamListeners.delete(listener);
  };
}
