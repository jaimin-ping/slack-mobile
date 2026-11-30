import { useSyncExternalStore } from 'react';
import emojiData from 'unicode-emoji-json/data-by-emoji.json';
import { storage } from './storage';

/**
 * Two preferences the web app also keeps per device (not on the server): how messages are laid out, and
 * the skin tone used for hands and people in emoji.
 */
export type Density = 'clean' | 'compact';

interface DisplayState {
  density: Density;
  /** 0 is the default yellow; 1 to 5 are the five skin tone modifiers. */
  tone: number;
}

const KEY = 'display-settings';
const FITZPATRICK_BASE = 0x1f3fa; // tone 1 is U+1F3FB
const VARIATION_SELECTOR = 0xfe0f;

let state: DisplayState = { density: 'clean', tone: 0 };
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((listener) => listener());

const persist = () => {
  storage.set(KEY, JSON.stringify(state)).catch(() => {});
};

/** Reads what this device saved last time. Call once when the app starts. */
export async function loadDisplaySettings(): Promise<void> {
  const saved = await storage.get(KEY);

  if (!saved) return;

  try {
    const parsed = JSON.parse(saved) as Partial<DisplayState>;

    state = {
      density: parsed.density === 'compact' ? 'compact' : 'clean',
      tone: Number.isInteger(parsed.tone) && (parsed.tone as number) >= 0 && (parsed.tone as number) <= 5 ? (parsed.tone as number) : 0,
    };
    emit();
  } catch {
    // A damaged value just means the defaults.
  }
}

export function setDensity(density: Density) {
  state = { ...state, density };
  persist();
  emit();
}

export function setSkinTone(tone: number) {
  state = { ...state, tone };
  persist();
  emit();
}

export function useDisplay(): DisplayState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
    () => state,
  );
}

/** Applies a skin tone to an emoji that supports one (👍 becomes 👍🏽); anything else comes back unchanged. */
export function withTone(emoji: string, tone: number = state.tone): string {
  const entry = (emojiData as Record<string, { skin_tone_support?: boolean }>)[emoji];

  if (!tone || !entry?.skin_tone_support) return emoji;

  const [first, ...rest] = Array.from(emoji);
  const tail = rest[0]?.codePointAt(0) === VARIATION_SELECTOR ? rest.slice(1) : rest;

  return first + String.fromCodePoint(FITZPATRICK_BASE + tone) + tail.join('');
}
