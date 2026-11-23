import Constants from 'expo-constants';
import * as Device from 'expo-device';
import { api } from './api';

/**
 * Expo Go does not carry every native module expo-notifications needs, and the
 * import itself throws there before the app can draw anything. So probe for it
 * once, the same way webrtc.tsx probes for WebRTCModule, and let the rest of the
 * app carry on without push when it is missing.
 *
 * This costs nothing in Expo Go: remote push on Android has been unavailable
 * there since SDK 53 regardless, and needs a development build.
 */
type NotificationsModule = typeof import('expo-notifications');

const notifications: NotificationsModule | null = (() => {
  try {
    return require('expo-notifications') as NotificationsModule;
  } catch {
    return null;
  }
})();

/** False in Expo Go, so screens can explain why push settings do nothing. */
export const pushSupported = notifications !== null;

notifications?.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

/**
 * Needs a real phone, a development or store build, and an EAS project id in app.json.
 * Without those it does nothing, and the rest of the app works as usual.
 */
export async function registerForNotifications(): Promise<void> {
  const projectId = Constants.expoConfig?.extra?.eas?.projectId;

  if (!notifications || !Device.isDevice || !projectId) return;

  try {
    const current = await notifications.getPermissionsAsync();
    const { granted } = current.granted ? current : await notifications.requestPermissionsAsync();

    if (!granted) return;

    const { data } = await notifications.getExpoPushTokenAsync({ projectId });
    await api('/device', 'POST', { token: data });
  } catch {
    // The app still works without phone notifications.
  }
}

export interface NotificationTarget {
  slug: string;
  channel_id: number;
  thread: number | null;
}

export function onNotificationOpened(open: (target: NotificationTarget) => void): () => void {
  if (!notifications) return () => {};

  const subscription = notifications.addNotificationResponseReceivedListener((response) => {
    const data = response.notification.request.content.data as unknown as NotificationTarget;

    if (data?.slug && data.channel_id) open(data);
  });

  return () => subscription.remove();
}
