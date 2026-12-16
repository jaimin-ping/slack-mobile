import { api, getSession } from './api';
import Pusher from './pusherClient';
import { onStreamsChanged, streamFor } from './workspaceData';

interface RealtimeConfig {
  key: string;
  port: number;
  scheme: string;
}

let client: Pusher | null = null;

export async function connect(): Promise<Pusher | null> {
  const session = getSession();
  if (client || !session) return client;

  const config = await api<RealtimeConfig>('/config');
  // React Native's URL class does not implement `hostname` (it throws), so take the host out of the address by hand.
  const host = /^https?:\/\/([^/:?#]+)/i.exec(session.server)?.[1];

  if (!host) throw new Error(`Cannot read the host from ${session.server}`);

  client = new Pusher(config.key, {
    wsHost: host,
    wsPort: config.port,
    wssPort: config.port,
    forceTLS: config.scheme === 'https',
    enabledTransports: ['ws', 'wss'],
    disableStats: true,
    cluster: '',
    channelAuthorization: {
      endpoint: '',
      transport: 'ajax',
      customHandler: ({ socketId, channelName }, callback) => {
        api<{ auth: string }>('/broadcasting/auth', 'POST', { socket_id: socketId, channel_name: channelName })
          .then((data) => callback(null, data))
          .catch((error) => callback(error, null));
      },
    },
  });

  return client;
}

/** Calls the handler every time the connection to the server is (re)established, e.g. when the network comes back. */
export function onConnected(handler: () => void): () => void {
  const connection = client?.connection;

  connection?.bind('connected', handler);

  return () => connection?.unbind('connected', handler);
}

export function joinPresence(channelName: string) {
  return client ? client.subscribe(channelName) : null;
}

export function leavePresence(channelName: string) {
  client?.unsubscribe(channelName);
}

export function disconnect() {
  client?.disconnect();
  client = null;
}

/** How many listeners each channel has, so a channel is left only when the last one stops. */
const listeners = new Map<string, number>();

/** Listens to one event on a channel and returns a function that stops listening. */
export function listen<T>(channelName: string, event: string, handler: (data: T) => void): () => void {
  if (!client) return () => {};

  const channel = client.channel(channelName) ?? client.subscribe(channelName);
  channel.bind(event, handler);
  listeners.set(channelName, (listeners.get(channelName) ?? 0) + 1);

  return () => {
    channel.unbind(event, handler);

    const left = (listeners.get(channelName) ?? 1) - 1;

    if (left <= 0) {
      listeners.delete(channelName);
      client?.unsubscribe(channelName);
    } else {
      listeners.set(channelName, left);
    }
  };
}

/**
 * Listens to a conversation by its current stream name ("private-" + stream). When the server moves the
 * conversation to a new name (someone was removed), it leaves the old name and joins the new one.
 */
export function listenStream<T>(channelId: number, event: string, handler: (data: T) => void): () => void {
  let stop = () => {};

  const attach = () => {
    stop();
    stop = listen<T>(`private-${streamFor(channelId)}`, event, handler);
  };

  attach();

  const unwatch = onStreamsChanged((changed) => {
    if (changed.includes(channelId)) attach();
  });

  return () => {
    unwatch();
    stop();
  };
}

/** Listens to one event on the signed-in person's own channel (sidebar changes, huddle invites, ...). */
export function listenUser<T>(event: string, handler: (data: T) => void): () => void {
  const me = getSession()?.user.id;

  return me ? listen<T>(`private-App.Models.User.${me}`, event, handler) : () => {};
}

/**
 * Tells everyone else currently subscribed to this conversation something (who's typing, ...), without
 * going through the server at all -- the same "client event" the web app sends via Echo's `.whisper()`.
 * Silently does nothing if nobody (including us) is subscribed to the channel right now.
 */
export function whisperStream(channelId: number, event: string, data: unknown): void {
  const name = `private-${streamFor(channelId)}`;
  const channel = client?.channel(name);
  const sent = channel?.trigger(`client-${event}`, data);
  console.log('[TypingDebug] whisper', { name, subscribed: channel?.subscribed, sent, event });
}