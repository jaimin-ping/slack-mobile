import Sound from 'react-native-sound';
import { storage } from './storage';

/**
 * The sounds a person can pick. They are the web app's own sounds (public/sounds/message.mp3 and the tones and ring
 * made in resources/js/sound.ts), so the phone and the browser sound the same. The files live in
 * android/app/src/main/res/raw and ship inside the app. "default" is the phone's own notification sound and
 * "silent" keeps only the vibration. The message and call ids are the ones the server accepts (PhonePushSender).
 */
export interface SoundOption {
  id: string;
  label: string;
  /** The file in res/raw without its extension; none for the phone's default, silent and off. */
  raw?: string;
  /** The file's extension (wav unless it says otherwise). */
  ext?: 'wav' | 'mp3';
}

/**
 * message  = a new message (also a push notification on its own Android channel);
 * call     = the ring when someone starts a huddle (also the call push);
 * ringback = what the person who started the huddle hears while waiting (only on this phone, never a push).
 */
export type SoundKind = 'message' | 'call' | 'ringback';

/** The kinds that are an Android notification channel (a push can use them). */
export type ChannelKind = 'message' | 'call';

export const MESSAGE_SOUNDS: SoundOption[] = [
  { id: 'pingchat', label: 'Ping Chat', raw: 'msg_pingchat', ext: 'mp3' },
  { id: 'knock', label: 'Knock', raw: 'msg_knock' },
  { id: 'ding', label: 'Ding', raw: 'msg_ding' },
  { id: 'plink', label: 'Plink', raw: 'msg_plink' },
  { id: 'pop', label: 'Pop', raw: 'msg_pop' },
  { id: 'default', label: 'Phone default' },
  { id: 'silent', label: 'Silent (vibrate only)' },
];

export const CALL_SOUNDS: SoundOption[] = [
  { id: 'pingchat', label: 'Ping Chat ring', raw: 'ring_pingchat' },
  { id: 'default', label: 'Phone default' },
];

export const RINGBACK_SOUNDS: SoundOption[] = [
  { id: 'pingchat', label: 'Ping Chat ringback', raw: 'ringback_pingchat' },
  { id: 'off', label: 'Off' },
];

/** The name of each kind of sound, for screens. */
export const SOUND_TITLES: Record<SoundKind, string> = {
  message: 'Message sound',
  call: 'Call sound',
  ringback: 'Outgoing ringback',
};

/** What a person hears until they pick something else (and for a choice that no longer exists). */
const FALLBACK = 'pingchat';

const STORAGE_KEYS: Record<SoundKind, string> = {
  message: 'ping-message-sound',
  call: 'ping-call-sound',
  ringback: 'ping-ringback-sound',
};

/**
 * Notification channels from earlier versions of the app (sounds that were removed, and the first silent
 * "default" and "huddle" channels). They are deleted so the phone's own notification settings stay tidy, and a push
 * that still names one lands on the app's default channel instead.
 */
const LEGACY_CHANNELS = [
  'default',
  'huddle',
  ...['ping', 'chime', 'glass', 'crystal', 'marimba', 'harp', 'droplet', 'bell', 'wood'].map((id) => `messages-${id}`),
  ...['classic', 'digital', 'melody', 'ripple', 'skyline', 'pulse', 'groove'].map((id) => `huddle-${id}`),
];

export const legacyChannelIds = (): string[] => LEGACY_CHANNELS;

const choices: Record<SoundKind, string> = { message: FALLBACK, call: FALLBACK, ringback: FALLBACK };
let loaded = false;

export const optionsFor = (kind: SoundKind): SoundOption[] =>
  kind === 'message' ? MESSAGE_SOUNDS : kind === 'call' ? CALL_SOUNDS : RINGBACK_SOUNDS;

/** An unknown or removed id falls back to the Ping Chat sound. */
export const optionFor = (kind: SoundKind, id: string | null | undefined): SoundOption =>
  optionsFor(kind).find((option) => option.id === id) ?? (optionsFor(kind).find((option) => option.id === FALLBACK) as SoundOption);

/** Reads the saved choices once; later calls return the same values without touching storage. */
export async function loadSoundChoices(): Promise<Record<SoundKind, string>> {
  if (!loaded) {
    const kinds: SoundKind[] = ['message', 'call', 'ringback'];
    const saved = await Promise.all(kinds.map((kind) => storage.get(STORAGE_KEYS[kind])));

    kinds.forEach((kind, index) => {
      choices[kind] = optionFor(kind, saved[index]).id;
    });
    loaded = true;
  }

  return { ...choices };
}

/** The choice that is already loaded (Ping Chat until loadSoundChoices() has run). */
export const currentSound = (kind: SoundKind): SoundOption => optionFor(kind, choices[kind]);

export async function saveSoundChoice(kind: SoundKind, id: string): Promise<void> {
  choices[kind] = optionFor(kind, id).id;
  loaded = true;
  await storage.set(STORAGE_KEYS[kind], choices[kind]);
}

/** The Android notification channel for a sound. A channel's sound cannot change, so each sound has its own. */
export const channelIdFor = (kind: ChannelKind, id: string): string => `${kind === 'message' ? 'messages' : 'huddle'}-${optionFor(kind, id).id}`;

/** The file name to load from the app's resources. */
export const fileOf = (option: SoundOption): string | undefined => (option.raw ? `${option.raw}.${option.ext ?? 'wav'}` : undefined);

let preview: Sound | null = null;

export function stopPreview(): void {
  try {
    preview?.stop();
    preview?.release();
  } catch {
    // Nothing was playing.
  }
  preview = null;
}

/** Plays a bundled sound once so a person can hear it before choosing. The phone default, silent and off have no file. */
export function playPreview(option: SoundOption, volume = 0.8): void {
  stopPreview();

  const file = fileOf(option);

  if (!file) return;

  Sound.setCategory('Playback', true);
  const sound = new Sound(file, Sound.MAIN_BUNDLE, (error) => {
    if (error || preview !== sound) {
      if (preview === sound) preview = null;

      return;
    }

    sound.setVolume(volume);
    sound.play(() => {
      if (preview === sound) stopPreview();
    });
  });
  preview = sound;
}
