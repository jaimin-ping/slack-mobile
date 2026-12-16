import notifee, { AndroidCategory, AndroidImportance, AndroidVisibility, EventType } from '@notifee/react-native';
import {
  AuthorizationStatus,
  getInitialNotification,
  getMessaging,
  getToken,
  onMessage,
  onNotificationOpenedApp,
  onTokenRefresh,
  RemoteMessage,
  requestPermission,
} from '@react-native-firebase/messaging';
import { PermissionsAndroid, Platform } from 'react-native';
import { isViewingChat } from './activeChat';
import { api } from './api';
import { checkForUpdate } from './appUpdate';
import { refreshBuzzes } from './buzz';
import { logBuzz } from './buzzLog';
import { huddleAction } from './huddleRing';
import { channelIdFor, ChannelKind, currentSound, legacyChannelIds, loadSoundChoices, optionFor, optionsFor } from './notificationSounds';

/**
 * Push goes through Firebase Cloud Messaging (FCM) on both platforms, and notifee
 * draws the banner while the app is open. It needs google-services.json (Android)
 * and GoogleService-Info.plist (iOS); without them every call below quietly does
 * nothing and the rest of the app works as usual.
 *
 * On Android each sound has its own notification channel (a channel's sound cannot change once it exists):
 * "messages-<sound>" for messages and "huddle-<sound>" for calls. The server learns which one this phone chose
 * when the phone registers, and sends every push to that channel.
 */
export interface NotificationTarget {
  slug: string;
  /** 0 = the person's Ping Team conversation (leave, late coming, tasks and time fixes: those pushes name only the workspace). */
  channel_id: number;
  thread: number | null;
}

/** Remote message data always arrives as strings, so turn it back into a target. */
function toTarget(data: RemoteMessage['data'] | undefined): NotificationTarget | null {
  // A push with a workspace but no conversation, and which is not a buzz, a call or an update: it came from Ping Team.
  if (data?.slug && !data.channel_id && !data.buzz_batch && !['buzz', 'buzz_stop', 'huddle', 'update'].includes(String(data.kind))) {
    return { slug: String(data.slug), channel_id: 0, thread: null };
  }

  if (!data?.slug || !data.channel_id) return null;

  return {
    slug: String(data.slug),
    channel_id: Number(data.channel_id),
    thread: data.thread ? Number(data.thread) : null,
  };
}

async function askPermission(): Promise<boolean> {
  if (Platform.OS === 'android') {
    if (Number(Platform.Version) < 33) return true;

    const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);

    return result === PermissionsAndroid.RESULTS.GRANTED;
  }

  const status = await requestPermission(getMessaging());

  return (
    status === AuthorizationStatus.AUTHORIZED || status === AuthorizationStatus.PROVISIONAL
  );
}

/** Creates the Android channel for one sound (safe to call again) and returns its id. */
export async function ensureChannel(kind: ChannelKind, soundId: string): Promise<string> {
  const option = optionFor(kind, soundId);
  const id = channelIdFor(kind, option.id);

  if (Platform.OS !== 'android') return id;

  await notifee.createChannel({
    id,
    name: `${kind === 'message' ? 'Messages' : 'Huddle calls'} - ${option.label}`,
    importance: AndroidImportance.HIGH,
    // "silent" keeps only the vibration; the phone default uses the system notification sound.
    sound: option.id === 'silent' ? undefined : (option.raw ?? 'default'),
    vibration: true,
    // notifee wants an even number of positive values: vibrate, pause, vibrate, pause...
    vibrationPattern: kind === 'message' ? [250, 250, 250, 250] : [300, 700, 300, 700, 300, 700],
    visibility: AndroidVisibility.PUBLIC,
  });

  return id;
}

/**
 * Removes the channels of sounds this person is not using, so the phone's own notification settings do not fill
 * up with one entry for every sound they ever tried. The default channel always stays: it is where a push goes
 * when the phone has not told the server about a sound yet.
 */
async function pruneChannels(kind: ChannelKind, keep: string): Promise<void> {
  if (Platform.OS !== 'android') return;

  for (const option of optionsFor(kind)) {
    if (option.id !== 'default' && option.id !== keep) {
      await notifee.deleteChannel(channelIdFor(kind, option.id)).catch(() => {});
    }
  }
}

/** The default channels (so a push always has somewhere to go) and the ones for the sounds this person chose. */
async function ensureSoundChannels(): Promise<void> {
  const choices = await loadSoundChoices();

  for (const kind of ['message', 'call'] as const) {
    await ensureChannel(kind, 'default');
    if (choices[kind] !== 'default') await ensureChannel(kind, choices[kind]);
    await pruneChannels(kind, choices[kind]);
  }

  // Channels of sounds that were removed in this version.
  if (Platform.OS === 'android') {
    for (const id of legacyChannelIds()) await notifee.deleteChannel(id).catch(() => {});
  }

  await ensureBuzzChannels();
}

/**
 * A buzz rings on its own channel, with the web app's buzz alarm (its sound is fixed, not a choice), and a hang-up
 * ("stopped buzzing") replaces it with a quiet one. The server names these channels (PhonePushSender).
 */
export const BUZZ_RING_CHANNEL = 'buzz-ring';

export async function ensureBuzzChannels(): Promise<void> {
  if (Platform.OS !== 'android') return;

  // The channel the app draws a buzz on itself (it may ring through Do Not Disturb, if the person allowed that for it).
  await notifee.createChannel({
    id: BUZZ_RING_CHANNEL,
    name: 'Buzz alarm',
    importance: AndroidImportance.HIGH,
    sound: 'buzz_alarm',
    vibration: true,
    vibrationPattern: [400, 200, 400, 200, 400, 200],
    visibility: AndroidVisibility.PUBLIC,
    bypassDnd: true,
  });
  await notifee.createChannel({
    id: 'buzz-alarm',
    name: 'Buzz alerts',
    importance: AndroidImportance.HIGH,
    sound: 'buzz_alarm',
    vibration: true,
    vibrationPattern: [400, 200, 400, 200, 400, 200],
    visibility: AndroidVisibility.PUBLIC,
  });
  await notifee.createChannel({
    id: 'buzz-info',
    name: 'Buzz stopped',
    importance: AndroidImportance.LOW,
    vibration: false,
  });
}

/** Tells the server this phone's push address and the sounds it chose, so pushes go to the right channels. */
async function sendToken(token: string): Promise<void> {
  const choices = await loadSoundChoices();

  await api('/device', 'POST', {
    token,
    provider: 'fcm',
    platform: Platform.OS,
    // Only Android has per-sound channels; iOS keeps the system sound.
    ...(Platform.OS === 'android' ? { message_sound: choices.message, call_sound: choices.call } : {}),
  });
}

export interface RegisterResult {
  ok: boolean;
  message: string;
}

/**
 * Needs a real phone or emulator with Google Play services, plus the Firebase
 * config files above. The result says what happened, so a screen can tell the person.
 */
export async function registerForNotifications(): Promise<RegisterResult> {
  try {
    if (!(await askPermission())) {
      return { ok: false, message: 'Notifications are turned off for this app. Allow them in the phone settings.' };
    }

    await ensureSoundChannels();
    await sendToken(await getToken(getMessaging()));

    return { ok: true, message: 'This phone is registered for push notifications.' };
  } catch (e) {
    // The app still works without phone notifications, but leave a trace for debugging.
    console.warn('Push registration failed:', (e as Error)?.message);

    return { ok: false, message: `Could not register this phone: ${(e as Error)?.message || 'unknown error'}` };
  }
}

/** After a new sound is picked: make its channel, then tell the server which channel to use. */
export async function applySoundChoice(kind: ChannelKind, soundId: string): Promise<void> {
  await ensureChannel(kind, soundId);

  try {
    await sendToken(await getToken(getMessaging()));
  } catch (e) {
    console.warn('Could not tell the server about the new sound:', (e as Error)?.message);
  }

  // Only after the server knows the new channel: a push already on its way never lands on a deleted one.
  await pruneChannels(kind, soundId);
}

/** A real notification on this phone's own channel, to hear (and see) what a message or call will be like. */
export async function showTestNotification(kind: ChannelKind): Promise<void> {
  await loadSoundChoices();
  const channelId = await ensureChannel(kind, currentSound(kind).id);

  await notifee.displayNotification({
    title: kind === 'message' ? 'Test message' : 'Test call',
    body: kind === 'message' ? 'This is how a message notification sounds.' : 'This is how a call notification sounds.',
    android: { channelId, pressAction: { id: 'default' } },
  });
}

/** Visual-only (no sound, LOW importance): IncomingHuddle's own ringtone already covers the audio side. */
const HUDDLE_CALL_CHANNEL = 'huddle-visual';
const HUDDLE_NOTIFICATION_ID = 'huddle-call';

async function ensureHuddleCallChannel(): Promise<string> {
  if (Platform.OS !== 'android') return HUDDLE_CALL_CHANNEL;

  await notifee.createChannel({
    id: HUDDLE_CALL_CHANNEL,
    name: 'Huddle call (visual)',
    importance: AndroidImportance.LOW,
    vibration: false,
  });

  return HUDDLE_CALL_CHANNEL;
}

/** Shows alongside the in-app incoming-huddle sheet, so the call is also visible from the notification shade. */
export async function showCallNotification(ring: { by: string; title: string; invited: boolean }): Promise<void> {
  const channelId = await ensureHuddleCallChannel();

  await notifee.displayNotification({
    id: HUDDLE_NOTIFICATION_ID,
    title: ring.by,
    body: `${ring.invited ? 'is inviting you to a huddle' : 'started a huddle'} — ${ring.title}`,
    android: {
      channelId,
      category: AndroidCategory.CALL,
      ongoing: true,
      autoCancel: false,
      color: '#2BAC76',
      pressAction: { id: 'default' },
      actions: [
        { title: 'Decline', pressAction: { id: 'decline' } },
        { title: 'Join huddle', pressAction: { id: 'accept' } },
      ],
    },
  });
}

export async function hideCallNotification(): Promise<void> {
  await notifee.cancelNotification(HUDDLE_NOTIFICATION_ID).catch(() => {});
}

/** Show a banner for pushes that arrive while the app is open (FCM only does this in the background). */
function showForeground(): () => void {
  try {
    return onMessage(getMessaging(), async (message: RemoteMessage) => {
      // With the app open, the incoming-huddle sheet (and its own call-style notification) already covers this.
      if (message.data?.kind === 'huddle') return;

      // Silences the native ring in the background (BuzzReceiver.kt); with the app open there is nothing to show --
      // IncomingHuddle's own realtime 'huddle.ended' listener already closes the sheet. Falling through here used
      // to show a blank "Ping Chat" notification, since this push carries no title/body (it's data only).
      if (message.data?.kind === 'huddle_end') return;

      // A buzz (or the sender hanging up): the full-screen alert is shown by the app itself, from the live event and
      // this refresh, so a banner on top of it would be a second alarm.
      if (message.data?.kind === 'buzz' || message.data?.kind === 'buzz_stop') {
        logBuzz('push arrived while the app is open', message.data?.kind);
        refreshBuzzes();

        return;
      }

      // A new build is out: the header banner appears right away, besides the notification.
      if (message.data?.kind === 'update') checkForUpdate();

      // Not on top of the conversation the person is already reading.
      if (isViewingChat(message.data)) return;

      await loadSoundChoices();
      const channelId = await ensureChannel('message', currentSound('message').id);

      await notifee.displayNotification({
        title: message.notification?.title,
        body: message.notification?.body,
        data: message.data,
        android: { channelId, pressAction: { id: 'default' } },
      });
    });
  } catch {
    return () => {};
  }
}

export function onNotificationOpened(open: (target: NotificationTarget) => void): () => void {
  const cleanups: Array<() => void> = [showForeground()];

  const openFrom = (data: RemoteMessage['data'] | undefined) => {
    // Tapping a buzz opens the app; whatever is still ringing (or missed) shows right away.
    if (data?.kind === 'buzz') refreshBuzzes();

    const target = toTarget(data);

    if (target) open(target);
  };

  try {
    // Tapped while the app was in the background.
    cleanups.push(onNotificationOpenedApp(getMessaging(), (message: RemoteMessage) => openFrom(message.data)));

    // Tapped while the app was closed.
    getInitialNotification(getMessaging())
      .then((message: RemoteMessage | null) => message && openFrom(message.data))
      .catch(() => {});

    // Tapped on a banner notifee drew while the app was open.
    cleanups.push(
      notifee.onForegroundEvent(({ type, detail }) => {
        if (detail.notification?.id === HUDDLE_NOTIFICATION_ID) {
          if (type === EventType.ACTION_PRESS && detail.pressAction?.id === 'accept') huddleAction('accept');
          if (type === EventType.ACTION_PRESS && detail.pressAction?.id === 'decline') huddleAction('decline');
          if (type === EventType.ACTION_PRESS || type === EventType.PRESS) hideCallNotification();

          return;
        }

        if (type === EventType.PRESS) openFrom(detail.notification?.data as RemoteMessage['data']);
      }),
    );

    // Firebase can hand the phone a new token at any time; the server must hear about it.
    cleanups.push(
      onTokenRefresh(getMessaging(), (token: string) => {
        sendToken(token).catch(() => {});
      }),
    );
  } catch {
    // Firebase is not configured in this build.
  }

  return () => cleanups.forEach((cleanup) => cleanup());
}
