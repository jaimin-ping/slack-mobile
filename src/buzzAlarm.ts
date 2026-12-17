import { Platform, Vibration } from 'react-native';
import Sound from 'react-native-sound';
import { getSnapshot as getHuddle } from './huddleEngine';
import { ensureAudibleRingVolume } from './ringVolume';

/**
 * The buzz alarm while the full-screen alert is up: the web app's own buzz alarm (four short beeps, 988 and 784 Hz,
 * every 1.4 seconds; android/app/src/main/res/raw/buzz_alarm.wav) in a loop, with the same vibration pattern.
 */
let sound: Sound | null = null;
let loading: Promise<Sound | null> | null = null;
let wanted = false;

// Vibrate 400 ms, pause 200 ms (three times), then a longer pause, and start over.
const VIBRATION = [0, 400, 200, 400, 200, 400, 600];

function load(): Promise<Sound | null> {
  // The phone's ALARM volume: it still sounds when the ringer is on silent or vibrate.
  Sound.setCategory('Alarm', true);

  return new Promise((resolve) => {
    const next = new Sound('buzz_alarm.wav', Sound.MAIN_BUNDLE, (error) => {
      if (error) {
        console.warn('Buzz alarm could not be loaded', error);
        resolve(null);

        return;
      }

      next.setNumberOfLoops(-1);
      resolve(next);
    });
  });
}

/** Rings until stopBuzzAlarm(). Safe to call twice; failing to play never stops a buzz from showing. */
export async function startBuzzAlarm(): Promise<void> {
  wanted = true;
  Vibration.vibrate(VIBRATION, true);

  try {
    loading = loading ?? load();
    sound = sound ?? (await loading);

    // stopBuzzAlarm() may have been called while the file was loading.
    if (!sound || !wanted) return;

    // iOS has no "Alarm" category; "Playback" is the one that ignores the silent switch. Not during a huddle:
    // it would take the microphone away from the call. No mixWithOthers: with it react-native-sound also asks
    // for a Bluetooth option that iOS rejects for "Playback", and the category silently stays unchanged.
    if (Platform.OS === 'ios' && !getHuddle().open) Sound.setCategory('Playback');

    ensureAudibleRingVolume();
    sound.setVolume(1);
    sound.play();
  } catch (e) {
    console.warn('Buzz alarm failed', e);
  }
}

export function stopBuzzAlarm(): void {
  wanted = false;
  Vibration.cancel();

  try {
    sound?.stop();
  } catch {
    // Nothing was playing.
  }
}
