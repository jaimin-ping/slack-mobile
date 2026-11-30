/** A huddle someone started (or invited me to) while I am not in it. */
export interface HuddleRing {
  slug: string;
  channelId: number;
  title: string;
  by: string;
  /** Who started it, so a reply (declined / be there soon) can go back to them. */
  byId: number;
  /** Asked to join by name, so it rings even when the conversation is muted. */
  invited: boolean;
}

const subscribers = new Set<(ring: HuddleRing) => void>();

/** The huddle this person is in right now; it never rings for that one. */
let activeChannelId: number | null = null;

export const setActiveHuddle = (channelId: number | null) => {
  activeChannelId = channelId;
};

export const getActiveHuddle = () => activeChannelId;

export function ringHuddle(ring: HuddleRing) {
  subscribers.forEach((subscriber) => subscriber(ring));
}

const noteSubscribers = new Set<(text: string) => void>();

/** A short message for the person who started the huddle, such as "Sam declined the huddle". */
export function showHuddleNote(text: string) {
  noteSubscribers.forEach((subscriber) => subscriber(text));
}

export function onHuddleNote(subscriber: (text: string) => void): () => void {
  noteSubscribers.add(subscriber);

  return () => {
    noteSubscribers.delete(subscriber);
  };
}

export function onHuddleRing(subscriber: (ring: HuddleRing) => void): () => void {
  subscribers.add(subscriber);

  return () => {
    subscribers.delete(subscriber);
  };
}
