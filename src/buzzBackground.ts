import notifee, { AndroidCategory, AndroidImportance, AndroidVisibility, EventType } from '@notifee/react-native';
import { getMessaging, RemoteMessage, setBackgroundMessageHandler } from '@react-native-firebase/messaging';
import { Platform } from 'react-native';
import { startBuzzAlarm, stopBuzzAlarm } from './buzzAlarm';
import { BUZZ_RING_CHANNEL, ensureBuzzChannels } from './notifications';

/**
 * A buzz that arrives while the app is in the background or closed. The server sends it as data only, so the phone
 * wakes this code instead of just posting a notification. It then:
 *  - draws a high-priority alarm notification with a full-screen action (the screen turns on and the alert shows
 *    over the lock screen), and
 *  - plays the buzz alarm on the phone's ALARM volume with vibration, so it is heard even on silent.
 * A hang-up from the sender ("buzz_stop") or the person tapping the notification ends it; otherwise it rings for
 * the 30 seconds a buzz lasts.
 */
const RING_MS = 30000;
const FULL_SCREEN_ACTIVITY = 'com.pingslack.mobile.BuzzActivity';

let stopRinging: (() => void) | null = null;

function buzzNotificationId(batch: string | undefined): string {
  return `buzz-${batch ?? 'now'}`;
}

async function onBuzz(data: NonNullable<RemoteMessage['data']>): Promise<void> {
  console.log('[buzz] ringing in the background', data.buzz_batch);
  await ensureBuzzChannels();

  await notifee.displayNotification({
    id: buzzNotificationId(data.buzz_batch as string | undefined),
    title: (data.title as string) || '⚡ Buzz',
    body: (data.body as string) || 'Someone needs you right now.',
    data,
    android: {
      channelId: BUZZ_RING_CHANNEL,
      category: AndroidCategory.ALARM,
      importance: AndroidImportance.HIGH,
      visibility: AndroidVisibility.PUBLIC,
      autoCancel: true,
      ongoing: false,
      timeoutAfter: RING_MS,
      pressAction: { id: 'default', launchActivity: 'default' },
      fullScreenAction: { id: 'buzz', launchActivity: FULL_SCREEN_ACTIVITY },
    },
  });

  console.log('[buzz] notification shown, starting the alarm');

  // Ring until it is hung up, answered or 30 seconds have passed. The promise keeps this background task alive.
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, RING_MS);
    stopRinging = () => {
      clearTimeout(timer);
      resolve();
    };
    startBuzzAlarm();
  });

  stopRinging = null;
  stopBuzzAlarm();
}

async function onBuzzStop(data: NonNullable<RemoteMessage['data']>): Promise<void> {
  await notifee.cancelNotification(buzzNotificationId(data.buzz_batch as string | undefined)).catch(() => {});
  stopRinging?.();
  stopBuzzAlarm();
}

/**
 * For checking this phone: the buzz alarm notification (same channel, full-screen action and ring) fires in 10 seconds,
 * scheduled with the phone's alarm clock, so the screen can be switched off in between. Nothing is sent to anyone.
 */
export async function scheduleTestBuzz(): Promise<void> {
  await ensureBuzzChannels();

  // The very same code a real buzz runs (notification, full-screen action, alarm sound), just started by a timer.
  console.log('[buzz] test buzz scheduled for 10 seconds from now');
  setTimeout(() => {
    onBuzz({ kind: 'buzz', buzz_batch: 'test', title: '⚡ Test buzz', body: 'This is how a buzz looks and sounds on this phone.' }).catch((e) =>
      console.warn('Test buzz failed', e),
    );
  }, 10000);
}

/** Call once, at startup (index.js), before the app is rendered. */
export function registerBuzzBackground(): void {
  if (Platform.OS !== 'android') return;

  try {
    setBackgroundMessageHandler(getMessaging(), async (message: RemoteMessage) => {
      const data = message.data;

      if (data?.kind === 'buzz') await onBuzz(data);
      else if (data?.kind === 'buzz_stop') await onBuzzStop(data);
    });

    // Tapping or swiping away the buzz notification while the app is in the background silences the alarm.
    notifee.onBackgroundEvent(async ({ type }) => {
      if (type === EventType.PRESS || type === EventType.DISMISSED || type === EventType.ACTION_PRESS) {
        stopRinging?.();
        stopBuzzAlarm();
      }
    });
  } catch {
    // Firebase is not configured in this build.
  }
}
