import { useSyncExternalStore } from 'react';
import AudioRecorderPlayer from 'react-native-audio-recorder-player';

/**
 * One clip plays at a time (the way Slack's inline players behave): starting another stops the first.
 * Each player on screen asks "is this mine?" by key, so a message's player and the composer's preview
 * never fight over the same speaker.
 */
export interface PlaybackState {
  key: string | null;
  playing: boolean;
  /** Milliseconds. */
  position: number;
  duration: number;
  speed: number;
}

const SPEEDS = [1, 1.5, 2];
const IDLE: PlaybackState = { key: null, playing: false, position: 0, duration: 0, speed: 1 };

let state: PlaybackState = IDLE;
const subscribers = new Set<() => void>();

const publish = (next: PlaybackState) => {
  state = next;
  subscribers.forEach((notify) => notify());
};

const subscribe = (notify: () => void) => {
  subscribers.add(notify);

  return () => {
    subscribers.delete(notify);
  };
};

/** Play or pause the clip with this key; a different key stops what was playing and starts this one. */
export async function toggleClip(key: string, uri: string, headers?: Record<string, string>): Promise<void> {
  if (state.key === key) {
    if (state.playing) {
      await AudioRecorderPlayer.pausePlayer();
      publish({ ...state, playing: false });
    } else {
      await AudioRecorderPlayer.resumePlayer();
      publish({ ...state, playing: true });
    }

    return;
  }

  if (state.key) {
    await AudioRecorderPlayer.stopPlayer().catch(() => {});
    AudioRecorderPlayer.removePlayBackListener();
    AudioRecorderPlayer.removePlaybackEndListener();
  }

  publish({ key, playing: true, position: 0, duration: 0, speed: state.speed });

  AudioRecorderPlayer.setSubscriptionDuration(0.1);
  AudioRecorderPlayer.addPlayBackListener((meta) => {
    if (state.key === key) publish({ ...state, position: meta.currentPosition, duration: meta.duration });
  });
  AudioRecorderPlayer.addPlaybackEndListener(() => {
    if (state.key === key) publish({ ...IDLE, speed: state.speed });
    AudioRecorderPlayer.removePlayBackListener();
    AudioRecorderPlayer.removePlaybackEndListener();
  });

  try {
    await AudioRecorderPlayer.startPlayer(uri, headers);

    if (state.speed !== 1) await AudioRecorderPlayer.setPlaybackSpeed(state.speed);
  } catch (error) {
    publish({ ...IDLE, speed: state.speed });
    throw error;
  }
}

/** 1x, then 1.5x, then 2x, then back; it applies to what is playing and to the next clip. */
export async function cycleSpeed(): Promise<void> {
  const next = SPEEDS[(SPEEDS.indexOf(state.speed) + 1) % SPEEDS.length];

  publish({ ...state, speed: next });

  if (state.key) await AudioRecorderPlayer.setPlaybackSpeed(next).catch(() => {});
}

/** Silence everything, for example when the screen is left. */
export async function stopClipPlayback(): Promise<void> {
  if (!state.key) return;

  await AudioRecorderPlayer.stopPlayer().catch(() => {});
  AudioRecorderPlayer.removePlayBackListener();
  AudioRecorderPlayer.removePlaybackEndListener();
  publish({ ...IDLE, speed: state.speed });
}

/** The live state, as seen by the player with this key (idle when something else is playing). */
export function useClipPlayback(key: string): { playing: boolean; position: number; duration: number; speed: number } {
  const current = useSyncExternalStore(subscribe, () => state);

  return current.key === key
    ? { playing: current.playing, position: current.position, duration: current.duration, speed: current.speed }
    : { playing: false, position: 0, duration: 0, speed: current.speed };
}
