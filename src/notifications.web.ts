import type { SoundKind } from './notificationSounds';

export interface NotificationTarget {
  slug: string;
  channel_id: number;
  thread: number | null;
}

export interface RegisterResult {
  ok: boolean;
  message: string;
}

// Phone notifications do not apply to the web build.
export async function registerForNotifications(): Promise<RegisterResult> {
  return { ok: false, message: 'Push notifications are not available on the web.' };
}

export async function ensureChannel(_kind: SoundKind, soundId: string): Promise<string> {
  return soundId;
}

export async function applySoundChoice(_kind: SoundKind, _soundId: string): Promise<void> {}

export async function showTestNotification(_kind: SoundKind): Promise<void> {}

export function onNotificationOpened(_open: (target: NotificationTarget) => void): () => void {
  return () => {};
}
