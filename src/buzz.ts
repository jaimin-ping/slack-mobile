import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { api, ApiError, getSession, Workspace } from './api';
import { dismissBuzzNotification } from './buzzNotifications';
import { listenUser } from './realtime';
import { storage } from './storage';

/**
 * Buzz: an urgent full-screen alert ("Client call", "Emergency") to one person or a team. It rings for 30 seconds;
 * the person answers with one tap and the sender sees the answer live. The same rules as the web app: the server
 * (BuzzController) decides who can buzz whom, and a person with notifications paused only gets a notification.
 */
export type BuzzReason = 'client_call' | 'emergency' | 'need_you' | 'custom';
export type BuzzReply = 'coming' | 'call_me' | 'five_min' | 'cant';
export type BuzzStatus = 'ringing' | 'answered' | 'cancelled' | 'missed';

export interface BuzzPerson {
  id: number;
  name: string;
  avatar_url?: string | null;
}

export interface BuzzItem {
  id: number;
  batch: string;
  workspace_id: number;
  sender: BuzzPerson | null;
  recipient: BuzzPerson | null;
  reason: BuzzReason;
  message: string | null;
  reply: BuzzReply | null;
  quiet: boolean;
  status: BuzzStatus;
  expires_at: string;
  created_at?: string | null;
}

export const REASONS: { key: BuzzReason; icon: string; label: string; from: string; to: string }[] = [
  { key: 'client_call', icon: '📞', label: 'Client call', from: '#0ea5e9', to: '#2563eb' },
  { key: 'emergency', icon: '🚨', label: 'Emergency', from: '#f43f5e', to: '#dc2626' },
  { key: 'need_you', icon: '🙋', label: 'Need you now', from: '#8b5cf6', to: '#9333ea' },
  { key: 'custom', icon: '✏️', label: 'Custom', from: '#475569', to: '#1e293b' },
];

export const REPLIES: { key: BuzzReply; icon: string; label: string; done: string }[] = [
  { key: 'coming', icon: '✅', label: 'Coming', done: 'Coming!' },
  { key: 'call_me', icon: '📞', label: 'Call me', done: 'Call me' },
  { key: 'five_min', icon: '⏰', label: 'In 5 min', done: 'In 5 min' },
  { key: 'cant', icon: '❌', label: 'Can’t now', done: 'Can’t now' },
];

export const reasonOf = (key: BuzzReason) => REASONS.find((reason) => reason.key === key) ?? REASONS[0];
export const secondsLeft = (iso: string) => Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 1000));

interface BuzzState {
  /** Ringing for me right now. */
  incoming: BuzzItem[];
  /** Rang out while I was away: still shown, and still answerable. */
  missed: BuzzItem[];
  /** Buzzes I sent in the last few minutes, with the answers. */
  sent: BuzzItem[];
}

let state: BuzzState = { incoming: [], missed: [], sent: [] };
const subscribers = new Set<(next: BuzzState) => void>();

const publish = (changes: Partial<BuzzState>) => {
  state = { ...state, ...changes };
  subscribers.forEach((subscriber) => subscriber(state));
};

const upsert = (list: BuzzItem[], item: BuzzItem) => [...list.filter((existing) => existing.id !== item.id), item];

/** The buzzes, kept up to date. */
export function useBuzz(): BuzzState {
  const [current, setCurrent] = useState(state);

  useEffect(() => {
    subscribers.add(setCurrent);
    setCurrent(state);

    return () => {
      subscribers.delete(setCurrent);
    };
  }, []);

  return current;
}

// Buzzes this phone has dealt with (answered, rung out, stopped): a slow refresh must not bring them back.
const finished = new Set<number>();

const DISMISSED_KEY = 'ping-buzz-dismissed';
let dismissed: Set<number> | null = null;

async function dismissedIds(): Promise<Set<number>> {
  if (!dismissed) {
    try {
      dismissed = new Set<number>(JSON.parse((await storage.get(DISMISSED_KEY)) ?? '[]'));
    } catch {
      dismissed = new Set<number>();
    }
  }

  return dismissed;
}

/** The workspace (slug) a buzz belongs to: its answers go to that workspace's address. */
const slugs = new Map<number, string>();

async function slugOf(workspaceId: number): Promise<string | undefined> {
  if (!slugs.has(workspaceId)) {
    const list = await api<Workspace[]>('/workspaces');
    list.forEach((workspace) => slugs.set(workspace.id, workspace.slug));
  }

  return slugs.get(workspaceId);
}

/** The conversation with the person who buzzed (opened from "Open chat with ..."). */
export async function openBuzzChat(buzz: BuzzItem): Promise<{ slug: string; channelId: number } | null> {
  if (!buzz.sender) return null;

  const slug = await slugOf(buzz.workspace_id);

  if (!slug) return null;

  const { channel_id } = await api<{ channel_id: number }>(`/w/${slug}/dm/${buzz.sender.id}`, 'POST');

  return { slug, channelId: channel_id };
}

/** Loads every workspace's buzzes. Runs at start, when the app comes back to the front, and when a push arrives. */
export async function refreshBuzzes(): Promise<void> {
  if (!getSession()) return;

  try {
    const workspaces = await api<Workspace[]>('/workspaces');
    workspaces.forEach((workspace) => slugs.set(workspace.id, workspace.slug));

    const loaded = await Promise.all(
      workspaces.map((workspace) =>
        api<{ incoming: BuzzItem[]; missed?: BuzzItem[]; sent: BuzzItem[] }>(`/w/${workspace.slug}/buzzes`).catch(() => null),
      ),
    );
    const hidden = await dismissedIds();
    const incoming = loaded.flatMap((result) => result?.incoming ?? []).filter((buzz) => !finished.has(buzz.id));
    const ringing = new Set(incoming.map((buzz) => buzz.id));

    publish({
      incoming,
      missed: loaded
        .flatMap((result) => result?.missed ?? [])
        .filter((buzz) => !finished.has(buzz.id) && !hidden.has(buzz.id) && !ringing.has(buzz.id)),
      sent: loaded.flatMap((result) => result?.sent ?? []),
    });
  } catch {
    // Offline or signed out: keep what is shown.
  }
}

function onBuzzEvent(buzz: BuzzItem) {
  const me = getSession()?.user.id;

  if (buzz.sender?.id === me) publish({ sent: upsert(state.sent, buzz) });

  if (buzz.recipient?.id !== me) return;

  if (buzz.status === 'cancelled') {
    // The sender hung up: stop ringing, and do not list it as missed.
    finished.add(buzz.id);
    publish({ incoming: state.incoming.filter((item) => item.id !== buzz.id), missed: state.missed.filter((item) => item.id !== buzz.id) });
    dismissBuzzNotification(buzz.batch);

    return;
  }

  if (buzz.reply) {
    // Answered on another device.
    publish({ incoming: state.incoming.filter((item) => item.id !== buzz.id) });
    dismissBuzzNotification(buzz.batch);

    return;
  }

  // Notifications paused: the push is a notification only, no full-screen alert.
  if (buzz.quiet || finished.has(buzz.id)) return;

  publish({ incoming: upsert(state.incoming, buzz) });
}

let stopWatching: () => void = () => {};

/** Starts listening: now, whenever the app comes back to the front, and the moment the server announces a buzz. */
export function startBuzzWatch(): void {
  stopWatching();
  refreshBuzzes();

  const appState = AppState.addEventListener('change', (next) => {
    if (next === 'active') refreshBuzzes();
  });
  const live = listenUser<BuzzItem>('buzz.updated', onBuzzEvent);

  stopWatching = () => {
    appState.remove();
    live();
  };
}

/** Signing out (or the server ending the session): stop listening and forget every buzz, so none rings for the next sign-in. */
export function stopBuzzWatch(): void {
  stopWatching();
  stopWatching = () => {};
  finished.clear();
  slugs.clear();
  dismissed = null;
  publish({ incoming: [], missed: [], sent: [] });
}

/** The person buzzed answers. It leaves the screen at once; a failure that is not "already answered" brings it back. */
export async function answerBuzz(buzz: BuzzItem, reply: BuzzReply): Promise<void> {
  finished.add(buzz.id);
  publish({ incoming: state.incoming.filter((item) => item.id !== buzz.id), missed: state.missed.filter((item) => item.id !== buzz.id) });
  dismissBuzzNotification(buzz.batch);

  try {
    const slug = await slugOf(buzz.workspace_id);

    if (!slug) throw new Error('Unknown workspace');

    await api(`/w/${slug}/buzzes/${buzz.id}/answer`, 'POST', { reply });
  } catch (e) {
    // "Already answered" (another device) is fine; anything else keeps the buzz so it can be answered again.
    if ((e as ApiError).status === 422) return;

    finished.delete(buzz.id);
    publish({ missed: upsert(state.missed, { ...buzz, status: 'missed' }) });
  }
}

/** It rang for its 30 seconds with no answer: it moves to "You missed a buzz", where it can still be answered. */
export async function ringOut(buzz: BuzzItem): Promise<void> {
  const hidden = await dismissedIds();

  publish({
    incoming: state.incoming.filter((item) => item.id !== buzz.id),
    missed: hidden.has(buzz.id) ? state.missed : upsert(state.missed, { ...buzz, status: 'missed' }),
  });
}

/** Hides a missed buzz for good (kept on this phone). */
export async function dismissMissed(id: number): Promise<void> {
  const hidden = await dismissedIds();

  hidden.add(id);
  publish({ missed: state.missed.filter((item) => item.id !== id) });

  try {
    await storage.set(DISMISSED_KEY, JSON.stringify([...hidden].slice(-50)));
  } catch {
    // Hidden until the app restarts.
  }
}

export interface SendResult {
  batch: string;
  buzzes: BuzzItem[];
  skipped: string[];
}

/** Buzzes people. The server's own message is the error (a guest cannot buzz, buzzed a moment ago, ...). */
export async function sendBuzz(
  slug: string,
  input: { recipientIds: number[]; reason: BuzzReason; message: string; channelId: number | null },
): Promise<SendResult> {
  const result = await api<SendResult>(`/w/${slug}/buzzes`, 'POST', {
    recipient_ids: input.recipientIds,
    reason: input.reason,
    channel_id: input.channelId,
    message: input.message.trim() || null,
  });

  result.buzzes.forEach((buzz) => publish({ sent: upsert(state.sent, buzz) }));

  return result;
}

/** The sender hangs up: everyone in the batch who has not answered stops ringing. */
export async function stopBuzz(slug: string, batch: string): Promise<void> {
  const { buzzes } = await api<{ buzzes: BuzzItem[] }>(`/w/${slug}/buzzes/batch/${batch}/cancel`, 'POST');

  buzzes.forEach((buzz) => publish({ sent: upsert(state.sent, buzz) }));
}
