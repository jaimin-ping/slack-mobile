import notifee, { AndroidImportance, EventType } from '@notifee/react-native';
import {
  AuthorizationStatus,
  getInitialNotification,
  getMessaging,
  getToken,
  onMessage,
  onNotificationOpenedApp,
  RemoteMessage,
  requestPermission,
} from '@react-native-firebase/messaging';
import { PermissionsAndroid, Platform } from 'react-native';
import { api } from './api';

/**
 * Push goes through Firebase Cloud Messaging (FCM) on both platforms, and notifee
 * draws the banner while the app is open. It needs google-services.json (Android)
 * and GoogleService-Info.plist (iOS); without them every call below quietly does
 * nothing and the rest of the app works as usual.
 */
const CHANNEL_ID = 'default';

export interface NotificationTarget {
  slug: string;
  channel_id: number;
  thread: number | null;
}

/** Remote message data always arrives as strings, so turn it back into a target. */
function toTarget(data: RemoteMessage['data'] | undefined): NotificationTarget | null {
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

/**
 * Needs a real phone or emulator with Google Play services, plus the Firebase
 * config files above. Without those it does nothing.
 */
export async function registerForNotifications(): Promise<void> {
  try {
    if (!(await askPermission())) return;

    await notifee.createChannel({ id: CHANNEL_ID, name: 'Messages', importance: AndroidImportance.HIGH });

    const token = await getToken(getMessaging());

    await api('/device', 'POST', { token, provider: 'fcm', platform: Platform.OS });
  } catch {
    // The app still works without phone notifications.
  }
}

/** Show a banner for pushes that arrive while the app is open (FCM only does this in the background). */
function showForeground(): () => void {
  try {
    return onMessage(getMessaging(), async (message: RemoteMessage) => {
      await notifee.displayNotification({
        title: message.notification?.title,
        body: message.notification?.body,
        data: message.data,
        android: { channelId: CHANNEL_ID, pressAction: { id: 'default' } },
      });
    });
  } catch {
    return () => {};
  }
}

export function onNotificationOpened(open: (target: NotificationTarget) => void): () => void {
  const cleanups: Array<() => void> = [showForeground()];

  const openFrom = (data: RemoteMessage['data'] | undefined) => {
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
        if (type === EventType.PRESS) openFrom(detail.notification?.data as RemoteMessage['data']);
      }),
    );
  } catch {
    // Firebase is not configured in this build.
  }

  return () => cleanups.forEach((cleanup) => cleanup());
}

