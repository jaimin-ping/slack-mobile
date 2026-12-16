import { Platform } from 'react-native';
import type { AttnItem, CardEvent, LeaveChangeItem, LeaveItem, LogChangeItem, NoticeItem, TaskRequestItem } from './activity/cardTypes';
import { DEFAULT_SERVER_URL } from './config';
import { startLoading, stopLoading } from './globalLoader';
import { storage } from './storage';

/**
 * The backend this app talks to. Nobody types an address any more: point a
 * build somewhere else by editing DEFAULT_SERVER_URL in src/config.ts.
 */
export const SERVER_URL = DEFAULT_SERVER_URL.trim().replace(/\/+$/, '');

export interface User {
  id: number;
  name: string;
  email?: string;
  avatar_url?: string | null;
  status_emoji?: string | null;
  status_text?: string | null;
  is_away?: boolean;
  /** Shown instead of `name` wherever a person appears (mentions still use the full name). */
  display_name?: string | null;
  title?: string | null;
  phone?: string | null;
  /** IANA name such as "Asia/Kolkata". */
  timezone?: string | null;
  role?: 'owner' | 'admin' | 'hr' | 'manager' | 'member' | 'guest';
  name_pronunciation?: string | null;
  skype?: string | null;
  start_date?: string | null;
  name_recording_url?: string | null;
  in_dnd?: boolean;
  /** "My Activity" today (working, lunch, tea, away, out_for_work, off), with today's leave or heads-up. Null when unused today. */
  attendance?: { state: 'working' | 'lunch' | 'tea' | 'away' | 'out_for_work' | 'off'; flag?: { icon: string; label: string } | null } | null;
  /** My own preferences, returned by `/me` only. */
  theme?: 'light' | 'dark' | 'system';
  dnd_from?: string | null;
  dnd_to?: string | null;
  dnd_until?: string | null;
  notification_keywords?: string | null;
  email_notifications?: boolean;
}

/** The name to show for a person: their display name when they set one. */
export const personName = (user: Pick<User, 'name' | 'display_name'>): string => user.display_name?.trim() || user.name;

export interface Workspace {
  id: number;
  name: string;
  slug: string;
  is_owner?: boolean;
  /** Path of the workspace picture (authenticated; use fileSource), or null. */
  icon_url?: string | null;
}

export interface Channel {
  id: number;
  name: string | null;
  type: 'public' | 'private' | 'dm';
  dm_user_id: number | null;
  /** Group DM: everyone except me. Null for channels and one-to-one DMs. */
  dm_user_ids?: number[] | null;
  /** WebSocket name ("channel.42", "channel.42.3" after someone was removed). Subscribe to "private-" + stream. */
  stream?: string;
  notify_level?: 'all' | 'mentions' | 'nothing';
  /** A closed DM that stays out of the sidebar until someone writes again. */
  hidden?: boolean;
  unread: number;
  section_id: number | null;
  muted?: boolean;
  starred?: boolean;
  /** An app's conversation ("ping_team"): read-only, listed under Apps. */
  app?: string | null;
  /** When the last message was sent here, for ordering the sidebar by recent activity. */
  last_message_at?: string | null;
  /** When I joined (or this DM/channel was created): the fallback order for one with no messages yet. */
  joined_at?: string | null;
}

/** The title of a group DM: the other people's names, joined with commas. */
export const groupDmName = (channel: Channel, members: User[]): string =>
  (channel.dm_user_ids ?? [])
    .map((id) => {
      const member = members.find((candidate) => candidate.id === id);

      return member ? personName(member) : undefined;
    })
    .filter(Boolean)
    .join(', ') || 'Group message';

export interface Attachment {
  id: number;
  name: string;
  size: number;
  is_image: boolean;
  url: string;
  /** image | pdf | video | audio | file */
  kind?: 'image' | 'pdf' | 'video' | 'audio' | 'file';
  mime?: string;
}

export interface HuddleSummary {
  id: number;
  active: boolean;
  started_at: string;
  ended_at: string | null;
  duration_seconds: number | null;
  /** Everyone who joined, in join order. */
  participant_ids: number[];
  /** People in it right now. */
  active_ids: number[];
}

/** The chat line for a buzz: who was buzzed, why, and each person's answer. */
export interface BuzzSummary {
  batch: string;
  reason: 'client_call' | 'emergency' | 'need_you' | 'custom';
  message: string | null;
  expires_at: string;
  people: {
    id: number;
    name: string;
    status: 'ringing' | 'answered' | 'cancelled' | 'missed';
    reply: 'coming' | 'call_me' | 'five_min' | 'cant' | null;
    quiet: boolean;
    answered_at: string | null;
  }[];
}

export interface Poll {
  id: number;
  question: string;
  multiple: boolean;
  closed: boolean;
  voters: number;
  options: { text: string; voter_ids: number[] }[];
}

export interface Card {
  color: string;
  title: string;
  text: string;
  fields: { title: string; value: string }[];
}

export interface Message {
  id: number;
  channel_id: number;
  parent_id: number | null;
  body: string;
  created_at: string;
  edited_at: string | null;
  removed: boolean;
  pinned: boolean;
  is_bot: boolean;
  user: User;
  cards: Card[];
  reactions: { emoji: string; user_ids: number[] }[];
  attachments: Attachment[];
  reply_count: number;
  parent_reply_count: number | null;
  /** A thread reply that was also sent to the channel. */
  also_in_channel?: boolean;
  thread_parent?: { id: number; user_name: string; excerpt: string } | null;
  /** Set on a huddle's message; show it instead of the body. */
  huddle?: HuddleSummary | null;
  /** A grey line such as "Name joined #ops." (user is who it is about). Never unread, never notifies. */
  event?: 'joined' | 'left' | 'removed' | 'buzz' | CardEvent | null;
  /** On a buzz line (event "buzz"): who was buzzed and each answer, kept live by the server. */
  buzz?: BuzzSummary | null;
  /** Ping Team cards: only the one that matches event is filled. */
  leave?: LeaveItem | null;
  notice?: NoticeItem | null;
  taskreq?: TaskRequestItem | null;
  leavechange?: LeaveChangeItem | null;
  logchange?: LogChangeItem | null;
  attn?: AttnItem | null;
  /** Up to 5 people who replied in the thread, newest first. */
  reply_user_ids?: number[];
  pinned_by?: number | null;
  pinned_at?: string | null;
  poll?: Poll | null;
}

export interface Session {
  server: string;
  token: string;
  user: User;
}

const KEY = 'ping-chat-session';

let session: Session | null = null;

export const getSession = () => session;

const store = {
  get: (): Promise<string | null> => storage.get(KEY),
  set: (value: string) => storage.set(KEY, value),
  clear: () => storage.remove(KEY),
};

export async function loadSession(): Promise<Session | null> {
  const saved = await store.get();
  const parsed: Session | null = saved ? JSON.parse(saved) : null;

  // Older builds stored whatever address was typed, so pin it to this one.
  session = parsed ? { ...parsed, server: SERVER_URL } : null;

  // The phone's own buzz screen (native code) reads the stored session to answer a buzz, so the stored address must be right too.
  if (parsed && session && parsed.server !== SERVER_URL) await store.set(JSON.stringify(session)).catch(() => {});

  return session;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public twoFactorRequired = false,
    /** Laravel's per-field validation messages (`errors.start_time[0]`), when the server sent them. */
    public errors: Record<string, string[]> | undefined = undefined,
  ) {
    super(message);
  }

  /** The first message for a field, or the general one. */
  field(name: string): string | undefined {
    return this.errors?.[name]?.[0];
  }
}

let endedHandler: ((message: string | null) => void) | null = null;

/** The app registers one handler: it clears the stored token and shows the sign-in screen (with the message, if any). */
export function onSessionEnded(handler: ((message: string | null) => void) | null) {
  endedHandler = handler;
}

async function send<T>(token: string | null, path: string, method: string, body?: unknown, quiet = false): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;

  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json';

  let response: Response;

  if (!quiet) startLoading();

  try {
    try {
      response = await fetch(`${SERVER_URL}/api/v1${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body),
      });
    } catch {
      throw new ApiError('Could not reach the server. Check your connection and try again.', 0);
    }

    if (response.status === 204) return undefined as T;

    const data = await response.json().catch(() => null);

    if (!response.ok) {
      // A token that no longer works (unused for 90 days, revoked) or a deactivated account: sign in again.
      if (token && (response.status === 401 || (response.status === 403 && data?.deactivated))) {
        endedHandler?.(response.status === 403 ? (data?.message ?? 'Your account has been deactivated.') : null);
      }

      // Laravel's own top-level message for a validation failure is a generic "The given data was invalid.";
      // the actually useful text ("These credentials do not match our records.", ...) lives in `errors`.
      const fieldMessage = data?.errors ? (Object.values(data.errors as Record<string, string[]>)[0]?.[0] as string | undefined) : undefined;

      throw new ApiError(fieldMessage ?? data?.message ?? 'Something went wrong. Try again.', response.status, Boolean(data?.two_factor_required), data?.errors);
    }

    return data as T;
  } finally {
    if (!quiet) stopLoading();
  }
}

/** `quiet` leaves the top loading bar alone: for refreshing something that is already on screen. */
export function api<T>(path: string, method = 'GET', body?: unknown, quiet = false): Promise<T> {
  if (!session) throw new ApiError('Not signed in.', 401);

  return send<T>(session.token, path, method, body, quiet);
}

export async function login(email: string, password: string, code?: string): Promise<Session> {
  const data = await send<{ token: string; user: User }>(null, '/login', 'POST', {
    email: email.trim().toLowerCase(),
    password,
    code: code || undefined,
    device_name: `Ping Chat ${Platform.OS}`,
  });

  return remember(data);
}

/** Emails a sign in code. The server answers the same way for an address it does not know. */
export async function sendLoginCode(email: string): Promise<void> {
  await send(null, '/login/email', 'POST', { email: email.trim().toLowerCase() });
}

export async function loginWithCode(email: string, code: string, twoFactorCode?: string): Promise<Session> {
  const data = await send<{ token: string; user: User }>(null, '/login/code', 'POST', {
    email: email.trim().toLowerCase(),
    code: code.trim(),
    two_factor_code: twoFactorCode || undefined,
    device_name: `Ping Chat ${Platform.OS}`,
  });

  return remember(data);
}

async function remember(data: { token: string; user: User }): Promise<Session> {
  session = { server: SERVER_URL, token: data.token, user: data.user };
  await store.set(JSON.stringify(session));

  return session;
}

/** The name to show on the single sign-on button, or null when the server has none. */
export async function ssoName(): Promise<string | null> {
  const data = await send<{ name: string | null }>(null, '/sso', 'GET');

  return data.name;
}

export async function ssoExchange(code: string, verifier: string, twoFactorCode?: string): Promise<Session> {
  const data = await send<{ token: string; user: User }>(null, '/sso/exchange', 'POST', {
    code,
    verifier,
    two_factor_code: twoFactorCode || undefined,
    device_name: `Ping Chat ${Platform.OS}`,
  });

  return remember(data);
}

/** Check if Google Sign-In is enabled on the server */
export async function googleEnabled(): Promise<boolean> {
  try {
    const data = await send<{ enabled: boolean }>(null, '/google/enabled', 'GET');
    return data.enabled;
  } catch {
    return false;
  }
}

/** Exchange Google OAuth code for session token */
export async function googleExchange(code: string, verifier: string, twoFactorCode?: string): Promise<Session> {
  const data = await send<{ token: string; user: User }>(null, '/google/exchange', 'POST', {
    code,
    verifier,
    two_factor_code: twoFactorCode || undefined,
    device_name: `Ping Chat ${Platform.OS}`,
  });

  return remember(data);
}

/** Makes an already-signed-in account (one switched to from the parked-accounts list) the active session, without logging in again. */
export async function setSession(next: Session): Promise<void> {
  session = next;
  await store.set(JSON.stringify(session));
}

export async function logout(): Promise<void> {
  await api('/logout', 'POST').catch(() => {});
  session = null;
  await store.clear();
  await clearLastWorkspace();
}

/** Deletes the account itself (Google Play and the App Store both require this, not just a sign-out). */
export async function deleteAccount(): Promise<void> {
  await api('/me', 'DELETE');
  session = null;
  await store.clear();
  await clearLastWorkspace();
}

const LAST_WORKSPACE_KEY = 'ping-chat-last-workspace';

export async function saveLastWorkspace(slug: string): Promise<void> {
  await storage.set(LAST_WORKSPACE_KEY, slug);
}

export async function getLastWorkspace(): Promise<string | null> {
  return storage.get(LAST_WORKSPACE_KEY);
}

export async function clearLastWorkspace(): Promise<void> {
  await storage.remove(LAST_WORKSPACE_KEY);
}

/** Files and photos need the sign-in token; the web app's paths work under the API prefix. */
export function fileSource(path: string) {
  return {
    uri: `${session?.server}/api/v1${path}`,
    headers: { Authorization: `Bearer ${session?.token}` },
  };
}
