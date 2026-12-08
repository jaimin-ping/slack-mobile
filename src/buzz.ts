import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { api, ApiError, getSession, Workspace } from './api';
import { dismissBuzzNotification } from './buzzNotifications';
import { logBuzz } from './buzzLog';
import { joinPresence, leavePresence, listenUser, onConnected } from './realtime';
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
  /** Made up from the notification, to show the alert at once, until the server's own copy replaces it. */
  provisional?: boolean;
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

/** A buzz rings for 30 seconds. */
export const RING_SECONDS = 30;

/** Seconds until an ISO time, never more than one ring (so a phone clock that runs behind cannot make a buzz ring longer). */
export const secondsLeft = (iso: string) => Math.min(RING_SECONDS, Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 1000)));

/** When each buzz stops ringing on this phone. */
const deadlines = new Map<number, number>();

/**
 * Remembers when a buzz that is ringing for me first showed up. Normally it ends at the server's time. A phone whose clock
 * disagrees with the server (the server's time is already past, or more than one ring away) rings a full 30 seconds from
 * the moment it was first seen, and a refresh never restarts that countdown.
 */
function track(buzz: BuzzItem): void {
  if (deadlines.has(buzz.id)) return;

  const ahead = new Date(buzz.expires_at).getTime() - Date.now();

  deadlines.set(buzz.id, ahead > 0 && ahead <= (RING_SECONDS + 5) * 1000 ? Date.now() + ahead : Date.now() + RING_SECONDS * 1000);

  if (ahead <= 0 || ahead > (RING_SECONDS + 5) * 1000) logBuzz('clock differs from the server', { id: buzz.id, aheadMs: ahead });
}

/** Seconds a buzz still rings for me. */
export const ringLeft = (buzz: BuzzItem) =>
  Math.min(RING_SECONDS, Math.max(0, Math.ceil(((deadlines.get(buzz.id) ?? new Date(buzz.expires_at).getTime()) - Date.now()) / 1000)));

interface BuzzState {
  /** Ringing for me right now. */
  incoming: BuzzItem[];
  /** Rang out while I was away: still shown, and still answerable. */
  missed: BuzzItem[];
  /** Buzzes I sent in the last few minutes, with the answers. */
  sent: BuzzItem[];
  /** A short problem to show on the alert or the missed cards (an answer that could not be sent); it goes away by itself. */
  notice: string | null;
}

let state: BuzzState = { incoming: [], missed: [], sent: [], notice: null };

let noticeTimer: ReturnType<typeof setTimeout> | null = null;

function setNotice(text: string): void {
  publish({ notice: text });

  if (noticeTimer) clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => publish({ notice: null }), 6000);
}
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

    incoming.forEach(track);
    logBuzz('refreshed', { ringing: incoming.length });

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

  logBuzz('event', { id: buzz.id, status: buzz.status, reply: buzz.reply, quiet: buzz.quiet });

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

  track(buzz);
  publish({ incoming: upsert(state.incoming, buzz) });
}

/**
 * The app was opened by a buzz notification (BuzzActivity, over the lock screen). The alert shows at once, made from the
 * notification's own title ("⚡ Name is buzzing you") and text ("Client call: message"), instead of waiting for the
 * server; the server's copy replaces it a moment later (refreshBuzzes), and answering waits for that copy.
 */
export function showIncomingBuzz(info: { batch?: string | null; title?: string | null; body?: string | null }): void {
  const batch = info.batch;

  if (!batch || state.incoming.some((item) => item.batch === batch)) return;

  const name = (info.title ?? '').replace(/^⚡\s*/, '').replace(/\s+is buzzing you$/i, '').trim() || 'Someone';
  const text = (info.body ?? '').trim();
  const reason = REASONS.find((item) => text === item.label || text.startsWith(`${item.label}: `)) ?? REASONS[0];
  const message = text.startsWith(`${reason.label}: `) ? text.slice(reason.label.length + 2) : text === reason.label ? null : text || null;
  const me = getSession()?.user;
  const now = Date.now();
  const item: BuzzItem = {
    id: -(Math.abs([...batch].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) | 0, 7)) + 1),
    batch,
    workspace_id: 0,
    sender: { id: -1, name },
    recipient: me ? { id: me.id, name: me.name } : null,
    reason: reason.key,
    message,
    reply: null,
    quiet: false,
    status: 'ringing',
    expires_at: new Date(now + RING_SECONDS * 1000).toISOString(),
    created_at: new Date(now).toISOString(),
    provisional: true,
  };

  logBuzz('alert from the notification', { batch, reason: reason.key });
  track(item);
  publish({ incoming: upsert(state.incoming, item) });
}

/** A buzz that is ringing right now, made up on this phone, to see the alert (the "Test buzz" button). */
export function showTestBuzz(): void {
  const me = getSession()?.user;
  const now = Date.now();

  publish({
    incoming: [
      {
        id: -now,
        batch: 'test',
        workspace_id: 0,
        sender: { id: -1, name: 'Test buzz' },
        recipient: me ? { id: me.id, name: me.name } : null,
        reason: 'client_call',
        message: 'This is how a buzz looks and sounds.',
        reply: null,
        quiet: false,
        status: 'ringing',
        expires_at: new Date(now + RING_SECONDS * 1000).toISOString(),
        created_at: new Date(now).toISOString(),
      },
    ],
  });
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
  // After the connection drops (network lost, phone asleep) and comes back, a buzz may have been missed in between.
  const reconnected = onConnected(refreshBuzzes);

  stopWatching = () => {
    appState.remove();
    live();
    reconnected();
  };
}

/**
 * Who is online in this workspace, for the "Offline: gets a push notification" warning. Calls back with the people
 * online now (and every time that changes); the returned function stops it.
 */
export function watchOnline(slug: string, changed: (online: Set<number>) => void): () => void {
  let stop = () => {};
  let stopped = false;

  slugOfName(slug)
    .then((workspaceId) => {
      if (stopped || !workspaceId) return;

      const room = `presence-workspace.${workspaceId}`;
      const channel = joinPresence(room);
      const online = new Set<number>();
      const emit = () => changed(new Set(online));

      if (!channel) return;

      const here = (members: { each: (callback: (member: { id: string }) => void) => void }) => {
        online.clear();
        members.each((member) => online.add(Number(member.id)));
        emit();
      };
      const added = (member: { id: string }) => {
        online.add(Number(member.id));
        emit();
      };
      const removed = (member: { id: string }) => {
        online.delete(Number(member.id));
        emit();
      };

      channel.bind('pusher:subscription_succeeded', here);
      channel.bind('pusher:member_added', added);
      channel.bind('pusher:member_removed', removed);

      stop = () => {
        channel.unbind('pusher:subscription_succeeded', here);
        channel.unbind('pusher:member_added', added);
        channel.unbind('pusher:member_removed', removed);
        leavePresence(room);
      };
    })
    .catch(() => {});

  return () => {
    stopped = true;
    stop();
  };
}

async function slugOfName(slug: string): Promise<number | undefined> {
  const list = await api<Workspace[]>('/workspaces');

  return list.find((workspace) => workspace.slug === slug)?.id;
}

/** Signing out (or the server ending the session): stop listening and forget every buzz, so none rings for the next sign-in. */
export function stopBuzzWatch(): void {
  stopWatching();
  stopWatching = () => {};
  finished.clear();
  deadlines.clear();
  slugs.clear();
  dismissed = null;
  publish({ incoming: [], missed: [], sent: [], notice: null });
}

/** The person buzzed answers. It leaves the screen at once; a failure that is not "already answered" brings it back. */
export async function answerBuzz(shown: BuzzItem, reply: BuzzReply): Promise<void> {
  let buzz = shown;

  // An alert made from the notification has no server id yet: load the server's copy first (it replaces the alert).
  if (shown.provisional) {
    await refreshBuzzes();

    const real = state.incoming.find((item) => item.batch === shown.batch) ?? state.missed.find((item) => item.batch === shown.batch);

    if (!real) {
      // The server no longer has it ringing (answered elsewhere, stopped, or over): just close the alert.
      publish({ incoming: state.incoming.filter((item) => item.id !== shown.id) });

      return;
    }

    buzz = real;
  }

  finished.add(buzz.id);
  publish({ incoming: state.incoming.filter((item) => item.id !== buzz.id), missed: state.missed.filter((item) => item.id !== buzz.id) });
  dismissBuzzNotification(buzz.batch);
  logBuzz('answering', { id: buzz.id, reply });

  // A buzz made up by the "Test buzz" button has nothing on the server to answer.
  if (buzz.batch === 'test') return;

  try {
    const slug = await slugOf(buzz.workspace_id);

    if (!slug) throw new Error('Unknown workspace');

    await api(`/w/${slug}/buzzes/${buzz.id}/answer`, 'POST', { reply });
  } catch (e) {
    // "Already answered" (another device) is fine; anything else keeps the buzz so it can be answered again.
    if ((e as ApiError).status === 422) return;

    logBuzz('answer failed', (e as Error).message);
    finished.delete(buzz.id);
    publish({ missed: upsert(state.missed, { ...buzz, status: 'missed' }) });
    setNotice('Could not send your answer. Try again.');
  }
}

/** It rang for its 30 seconds with no answer: it moves to "You missed a buzz", where it can still be answered. */
export async function ringOut(buzz: BuzzItem): Promise<void> {
  const hidden = await dismissedIds();

  logBuzz('moved to missed', buzz.id);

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
