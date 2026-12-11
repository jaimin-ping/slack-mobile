import { NativeModules, Platform } from 'react-native';

/**
 * Matches the floor the native ring (CallRinger.kt, BuzzRinger.kt) applies: if the phone's alarm stream has been
 * turned down very low, the ring plays but is barely audible even though it correctly bypasses silent/vibrate.
 * No-op on iOS, where there is no separate, independently-adjustable alarm volume to nudge.
 */
export function ensureAudibleRingVolume(): void {
  if (Platform.OS !== 'android') return;

  try {
    NativeModules.RingVolume?.ensureAudible();
  } catch {
    // Best effort: a missed volume nudge should never stop a ring from playing.
  }
}
