import { getMessaging, RemoteMessage, setBackgroundMessageHandler } from '@react-native-firebase/messaging';
import { Platform } from 'react-native';
import { logBuzz } from './buzzLog';

/**
 * A buzz that arrives while the app is in the background or closed is rung by the phone's native code
 * (android/.../BuzzReceiver.kt + BuzzRinger.kt): an alarm notification on the ALARM sound stream, the full-screen screen
 * (BuzzActivity) and vibration, which work with the screen off and the app asleep. Nothing here rings, so it never doubles;
 * this only writes to the buzz log, and answers Firebase's request for a background handler.
 */
export function registerBuzzBackground(): void {
  if (Platform.OS !== 'android') return;

  try {
    setBackgroundMessageHandler(getMessaging(), async (message: RemoteMessage) => {
      const kind = message.data?.kind;

      if (kind === 'buzz' || kind === 'buzz_stop') logBuzz(`push reached the app in the background: ${kind}`, message.data?.buzz_batch);
    });
  } catch {
    // Firebase is not configured in this build.
  }
}
