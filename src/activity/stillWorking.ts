import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { api, getSession, Workspace } from '../api';
import { listenUser } from '../realtime';

/**
 * "Are you still working?": at midnight and 11 hours after check-in the server asks, and no answer in 2 minutes ends the day.
 * This keeps the question on the phone: it asks the server when the app opens or comes back (so a question asked while the app
 * was closed still shows), and listens for the live event.
 */
export interface StillWorkingAsk {
  slug: string;
  reason: 'midnight' | 'long';
  /** ISO time the question closes. */
  until: string;
}

let current: StillWorkingAsk | null = null;
const subscribers = new Set<(ask: StillWorkingAsk | null) => void>();
const slugs = new Map<number, string>();

const publish = (ask: StillWorkingAsk | null) => {
  current = ask;
  subscribers.forEach((subscriber) => subscriber(ask));
};

export function useStillWorking(): StillWorkingAsk | null {
  const [ask, setAsk] = useState(current);

  useEffect(() => {
    subscribers.add(setAsk);
    setAsk(current);

    return () => {
      subscribers.delete(setAsk);
    };
  }, []);

  return ask;
}

async function loadWorkspaces(): Promise<Workspace[]> {
  const list = await api<Workspace[]>('/workspaces');

  list.forEach((workspace) => slugs.set(workspace.id, workspace.slug));

  return list;
}

/** Asks every workspace whether a question is waiting for this person. */
async function check(): Promise<void> {
  if (!getSession()) return;

  try {
    for (const workspace of await loadWorkspaces()) {
      const state = await api<{ prompt?: { reason: 'midnight' | 'long'; until: string } | null }>(`/w/${workspace.slug}/attendance`);

      if (state.prompt && new Date(state.prompt.until).getTime() > Date.now()) {
        publish({ slug: workspace.slug, reason: state.prompt.reason, until: state.prompt.until });

        return;
      }
    }
  } catch {
    // Offline or signed out: nothing to ask.
  }
}

let stopWatching: () => void = () => {};

export function startStillWorkingWatch(): void {
  stopWatching();
  check();

  const appState = AppState.addEventListener('change', (next) => {
    if (next === 'active') check();
  });
  const live = listenUser<{ workspace_id: number; reason: 'midnight' | 'long' | null; until: string | null }>('attendance.prompt', async (event) => {
    const slug = slugs.get(event.workspace_id) ?? (await loadWorkspaces().then(() => slugs.get(event.workspace_id)).catch(() => undefined));

    if (!slug) return;

    // A reason opens the question; no reason means it was answered (here or on another device) or the day ended.
    if (event.reason && event.until) publish({ slug, reason: event.reason, until: event.until });
    else if (current?.slug === slug) publish(null);
  });

  stopWatching = () => {
    appState.remove();
    live();
  };
}

export function stopStillWorkingWatch(): void {
  stopWatching();
  stopWatching = () => {};
  slugs.clear();
  publish(null);
}

/** "Yes, still working" keeps the day open; "No, end my day" checks out. The question closes either way. */
export async function answerStillWorking(stillWorking: boolean): Promise<void> {
  const ask = current;

  if (!ask) return;

  publish(null);

  try {
    await api(`/w/${ask.slug}/attendance/${stillWorking ? 'still-working' : 'check-out'}`, 'POST', {});
  } catch {
    // The server settles it either way: the day ends on its next minute if nobody answered.
  }
}

/** The countdown ran out on the phone: close the question (the server ends the day by itself). */
export function expireStillWorking(): void {
  publish(null);
}
