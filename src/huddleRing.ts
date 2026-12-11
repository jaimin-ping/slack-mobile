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
  /** Already accepted on the native lock-screen call screen: join at once instead of ringing again in-app. */
  autoJoin?: boolean;
  /** Speaker on/off, pre-selected on the native call screen before accepting. */
  speaker?: boolean;
}

const subscribers = new Set<(ring: HuddleRing) => void>();

/** A ring that arrived before the in-app sheet had mounted yet (app just opened from the native call screen). */
let pending: HuddleRing | null = null;

/** The huddle this person is in right now; it never rings for that one. */
let activeChannelId: number | null = null;

export const setActiveHuddle = (channelId: number | null) => {
  activeChannelId = channelId;
};

export const getActiveHuddle = () => activeChannelId;

export function ringHuddle(ring: HuddleRing) {
  if (subscribers.size === 0) {
    pending = ring;
    return;
  }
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

  if (pending) {
    const ring = pending;
    pending = null;
    subscriber(ring);
  }

  return () => {
    subscribers.delete(subscriber);
  };
}

/** Lets the call-style notification's own Accept/Decline buttons act on the ring IncomingHuddle is showing. */
const actionSubscribers = new Set<(action: 'accept' | 'decline' | 'soon') => void>();

export function huddleAction(action: 'accept' | 'decline' | 'soon') {
  actionSubscribers.forEach((subscriber) => subscriber(action));
}

export function onHuddleAction(subscriber: (action: 'accept' | 'decline' | 'soon') => void): () => void {
  actionSubscribers.add(subscriber);

  return () => {
    actionSubscribers.delete(subscriber);
  };
}
