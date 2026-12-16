/**
 * Which channels have a huddle going on right now, for the headset badge shown wherever that channel is listed
 * (chat header, Home, DMs) -- even for someone who hasn't opened the chat and so never loaded the system message
 * that `ChatScreen`'s own in-thread card reads for the same information. Fed by the same `huddle.started` /
 * `huddle.ended` user-channel events IncomingHuddle already listens to for ringing (App.tsx wires that call in).
 */
let active = new Map<number, number>();
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((listener) => listener());
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

/** A stable reference until something actually changes, as useSyncExternalStore expects. */
export function getSnapshot(): ReadonlyMap<number, number> {
  return active;
}

/** @param count People in it right now, when known (the starter alone, to begin with). */
export function markHuddleStarted(channelId: number, count = 1): void {
  active = new Map(active).set(channelId, count);
  notify();
}

export function markHuddleEnded(channelId: number): void {
  if (!active.has(channelId)) return;

  active = new Map(active);
  active.delete(channelId);
  notify();
}
