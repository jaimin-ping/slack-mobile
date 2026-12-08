import notifee from '@notifee/react-native';
import { Alert, AppState, Linking, Platform } from 'react-native';
import { storage } from './storage';

/**
 * Some phones (OPPO, Xiaomi, Samsung, ...) put an app to sleep when the screen turns off, and a sleeping app cannot ring
 * a buzz or call. Every app has this problem, so the app explains it once, and opens the exact phone settings page where
 * the person can switch it off for Ping Slack. It is also available any time from Notifications.
 */
const PROMPTED_KEY = 'background_setup_prompted';

export interface BuzzSetup {
  /** The phone limits this app's battery use (Android's own setting). */
  batteryRestricted: boolean;
  /** The maker has its own app-sleep page (OPPO, Xiaomi, ...) that this app can open. */
  makerSettings: boolean;
}

export async function getBuzzSetup(): Promise<BuzzSetup> {
  if (Platform.OS !== 'android') return { batteryRestricted: false, makerSettings: false };

  const [batteryRestricted, info] = await Promise.all([
    notifee.isBatteryOptimizationEnabled().catch(() => false),
    notifee.getPowerManagerInfo().catch(() => ({ activity: null })),
  ]);

  return { batteryRestricted, makerSettings: Boolean(info.activity) };
}

/** Resolves when the person comes back to the app from a phone settings page. */
function cameBack(): Promise<void> {
  return new Promise((resolve) => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        subscription.remove();
        resolve();
      }
    });
  });
}

function ask(title: string, message: string, action: string): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      title,
      message,
      [
        { text: 'Not now', style: 'cancel', onPress: () => resolve(false) },
        { text: action, onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

/** Walks the person through the phone settings that keep buzzes and calls working with the screen off. */
export async function runBuzzSetup(): Promise<void> {
  if (Platform.OS !== 'android') return;

  const setup = await getBuzzSetup();

  if (setup.batteryRestricted) {
    const go = await ask(
      'Let Ping Slack run in the background',
      'To ring a buzz or a call while your screen is off, Ping Slack must not be limited by battery saving. Tap Allow on the next screen.',
      'Open settings',
    );

    if (go) {
      const back = cameBack();
      await notifee.openBatteryOptimizationSettings().catch(() => {});
      await back;
    }
  }

  if (setup.makerSettings) {
    const go = await ask(
      'One more phone setting',
      'Your phone also puts apps to sleep when the screen turns off. On the next screen, allow Ping Slack to run in the background (auto-start / no restrictions).',
      'Open settings',
    );

    if (go) {
      const back = cameBack();
      await notifee.openPowerManagerSettings().catch(() => {});
      await back;
    }
  }

  // With the phone in use, a buzz can only open full screen over other apps if this is allowed.
  const overlay = await ask(
    'Show buzzes over other apps',
    'To open a buzz full screen even while you are using another app, find Ping Slack in the next list and allow "Display over other apps".',
    'Open settings',
  );

  if (overlay) await Linking.sendIntent('android.settings.action.MANAGE_OVERLAY_PERMISSION').catch(() => {});
}

/** After sign-in, once only: explain it when this phone needs the setting. */
export async function promptBuzzSetupOnce(): Promise<void> {
  if (Platform.OS !== 'android') return;
  if ((await storage.get(PROMPTED_KEY)) === 'yes') return;

  const setup = await getBuzzSetup();

  // Nothing to fix on this phone: no need to ask now (and the person can still open it from Notifications).
  if (!setup.batteryRestricted && !setup.makerSettings) return;

  await storage.set(PROMPTED_KEY, 'yes').catch(() => {});
  await runBuzzSetup();
}
