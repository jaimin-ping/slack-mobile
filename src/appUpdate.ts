import { useEffect, useState } from 'react';
import { AppState, Linking, Platform } from 'react-native';
import DeviceInfo from 'react-native-device-info';
import { api, ApiError } from './api';
import { listen } from './realtime';
import { storage } from './storage';

/**
 * "A new version is out". The server keeps the uploaded builds (Releases in the admin panel). The app asks for the
 * latest build of its own platform, compares it with the version installed on the phone, and shows a banner in the
 * header when the server has a newer one. A new build also arrives as a push and as a live event, so the banner
 * does not wait for the next time the app is opened.
 */
export interface UpdateInfo {
  version: string;
  notes: string | null;
  /** Where the new build can be downloaded. */
  url: string;
  size: number;
}

interface LatestRelease {
  version: string;
  notes: string | null;
  url: string;
  size: number;
}

const DISMISSED_KEY = 'ping-update-dismissed';
const platformName = () => (Platform.OS === 'ios' ? 'ios' : 'android');

/** Compares "1.4.0" with "1.10.0" number by number; "1.4.0-beta.1" is older than "1.4.0". Returns -1, 0 or 1. */
export function compareVersions(a: string, b: string): number {
  const parse = (value: string) => {
    const match = /^(\d+(?:\.\d+)*)(?:[-+](.+))?$/.exec(value.trim());

    return match ? { numbers: match[1].split('.').map(Number), pre: match[2] ?? null } : null;
  };
  const left = parse(a);
  const right = parse(b);

  if (!left || !right) return 0;

  for (let i = 0; i < Math.max(left.numbers.length, right.numbers.length); i += 1) {
    const x = left.numbers[i] ?? 0;
    const y = right.numbers[i] ?? 0;

    if (x !== y) return x > y ? 1 : -1;
  }

  if (left.pre === right.pre) return 0;
  if (left.pre === null) return 1;
  if (right.pre === null) return -1;

  return left.pre > right.pre ? 1 : -1;
}

let current: UpdateInfo | null = null;
let checking = false;
const subscribers = new Set<(update: UpdateInfo | null) => void>();

const publish = (next: UpdateInfo | null) => {
  current = next;
  subscribers.forEach((subscriber) => subscriber(next));
};

/** Asks the server for the latest build of this platform and updates the banner. Failing quietly is fine. */
export async function checkForUpdate(): Promise<void> {
  // iOS updates come only from the App Store; offering a download from elsewhere gets the app rejected.
  if (Platform.OS === 'ios' || checking) return;

  checking = true;

  try {
    const latest = await api<LatestRelease>(`/releases/latest?platform=${platformName()}`);
    const dismissed = await storage.get(DISMISSED_KEY);
    const newer = compareVersions(latest.version, DeviceInfo.getVersion()) > 0;

    publish(newer && dismissed !== latest.version ? { version: latest.version, notes: latest.notes, url: latest.url, size: latest.size } : null);
  } catch (e) {
    // No build was uploaded for this platform (yet): nothing to offer. Any other problem keeps what is shown.
    if ((e as ApiError).status === 404) publish(null);
  } finally {
    checking = false;
  }
}

/** "Later": the banner for this version stays away; a newer version brings it back. */
export async function dismissUpdate(): Promise<void> {
  if (current) await storage.set(DISMISSED_KEY, current.version);

  publish(null);
}

export const openUpdate = (update: UpdateInfo) => Linking.openURL(update.url);

let stopWatching: () => void = () => {};

/** Checks now, whenever the app comes back to the front, and the moment the server announces a new build. */
export function startUpdateWatch(): void {
  stopWatching();

  checkForUpdate();

  const appState = AppState.addEventListener('change', (state) => {
    if (state === 'active') checkForUpdate();
  });
  const live = listen<{ platform: string; version: string }>('app-releases', 'release.published', (event) => {
    if (event.platform === platformName()) checkForUpdate();
  });

  stopWatching = () => {
    appState.remove();
    live();
  };
}

/** The update to show, kept up to date. */
export function useUpdate(): UpdateInfo | null {
  const [update, setUpdate] = useState<UpdateInfo | null>(current);

  useEffect(() => {
    subscribers.add(setUpdate);
    setUpdate(current);

    return () => {
      subscribers.delete(setUpdate);
    };
  }, []);

  return update;
}
