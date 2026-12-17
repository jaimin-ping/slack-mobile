import { Platform } from 'react-native';
import ReactNativeBlobUtil from 'react-native-blob-util';
import Sound from 'react-native-sound';
import { currentSound, fileOf } from './notificationSounds';
import { ensureAudibleRingVolume } from './ringVolume';

// Hermes provides btoa at runtime; the DOM typings that declare it are not part of this project.
declare const btoa: (data: string) => string;

// A classic phone ring: 440 Hz + 480 Hz for 2 seconds, then 4 seconds of quiet, repeated.
const RATE = 8000;
const SECONDS = 6;
const TONE_SECONDS = 2;

/** The six second ring as a WAV file (16-bit mono), base64 encoded so it can be written without a bundled asset. */
function ringWavBase64(): string {
  const samples = RATE * SECONDS;
  const bytes = new Uint8Array(44 + samples * 2);
  const view = new DataView(bytes.buffer);
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i += 1) view.setUint8(offset + i, value.charCodeAt(i));
  };

  text(0, 'RIFF');
  view.setUint32(4, 36 + samples * 2, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, samples * 2, true);

  const toneSamples = RATE * TONE_SECONDS;
  const fade = RATE * 0.02;

  for (let i = 0; i < samples; i += 1) {
    let value = 0;

    if (i < toneSamples) {
      const t = i / RATE;
      const edge = Math.min(1, i / fade, (toneSamples - i) / fade);

      value = (Math.sin(2 * Math.PI * 440 * t) + Math.sin(2 * Math.PI * 480 * t)) * 0.2 * edge;
    }

    view.setInt16(44 + i * 2, Math.round(value * 32767), true);
  }

  let binary = '';

  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }

  return btoa(binary);
}

let sound: Sound | null = null;
let loading: Promise<Sound | null> | null = null;
/** Which ring the loaded sound is: the one this person picked in Notifications, or the built-in "default". */
let loadedFor = '';
let wanted = false;
/** A huddle is using the audio session, so the ring must not change it (iOS would lose the microphone). */
let inCall = false;

export function holdAudioSession(held: boolean): void {
  inCall = held;
}

/**
 * Android: the alarm stream, which Silent/Vibrate does not mute. iOS: "Playback" ignores the silent switch; it has to
 * be set without mixWithOthers, which adds a Bluetooth option iOS rejects, leaving the category unchanged.
 */
function setRingAudio(): void {
  if (Platform.OS === 'android') Sound.setCategory('Alarm', true);
  else if (!inCall) Sound.setCategory('Playback');
}

function loopable(next: Sound): Sound {
  next.setNumberOfLoops(-1);

  return next;
}

async function load(file: string | undefined): Promise<Sound | null> {
  // A sound the person picked ships inside the app (res/raw); the "default" ring is made in code, as before.
  if (file) {
    const bundled = await new Promise<Sound | null>((resolve) => {
      const next = new Sound(file, Sound.MAIN_BUNDLE, (error) => resolve(error ? null : loopable(next)));
    });

    if (bundled) return bundled;

    console.warn(`Ring sound ${file} could not be loaded; using the default ring.`);
  }

  const path = `${ReactNativeBlobUtil.fs.dirs.CacheDir}/ring-tone.wav`;

  if (!(await ReactNativeBlobUtil.fs.exists(path))) {
    await ReactNativeBlobUtil.fs.writeFile(path, ringWavBase64(), 'base64');
  }

  return new Promise((resolve) => {
    const next = new Sound(path, '', (error) => {
      if (error) {
        console.warn('Ring tone could not be loaded', error);
        resolve(null);

        return;
      }

      resolve(loopable(next));
    });
  });
}

/**
 * Plays the ring until stopRing(): the call ring for someone being called (the default), or the ringback the
 * person who started the huddle hears while waiting. Safe to call twice; failing to play never breaks a call.
 */
export async function startRing(volume = 0.6, kind: 'call' | 'ringback' = 'call'): Promise<void> {
  wanted = true;

  try {
    const choice = currentSound(kind);

    // "Off" is a choice for the ringback: the caller hears nothing while waiting.
    if (kind === 'ringback' && choice.id === 'off') return;

    // A different ring was picked since the last time: let go of the old one and load the new one.
    const key = `${kind}:${choice.id}`;

    if (loadedFor !== key) {
      sound?.release();
      sound = null;
      loading = null;
      loadedFor = key;
    }

    loading = loading ?? load(fileOf(choice));
    sound = sound ?? (await loading);

    // stopRing() may have been called while the file was loading.
    if (!sound || !wanted) return;

    setRingAudio();
    ensureAudibleRingVolume();
    sound.setVolume(volume);
    sound.play();
  } catch (e) {
    console.warn('Ring tone failed', e);
  }
}

export function stopRing(): void {
  wanted = false;

  try {
    sound?.stop();
  } catch {
    // Nothing was playing.
  }
}
