import { api } from './api';

/** The phone's own IANA time zone name, such as "Asia/Kolkata" (null when the runtime cannot tell). */
export function deviceTimezone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/** The zone's offset from UTC right now, in minutes. Null for a name the runtime does not know. */
function offsetMinutes(timezone: string, now: Date): number | null {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    }).formatToParts(now);

    const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
    const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));

    if (Number.isNaN(asUtc)) return null;

    return Math.round((asUtc - Math.floor(now.getTime() / 1000) * 1000) / 60000);
  } catch {
    return null;
  }
}

/**
 * True when the two zones are on different clocks right now. It compares the real UTC offsets, so
 * "Asia/Calcutta" and "Asia/Kolkata" count as the same, and so do two zones that agree today.
 */
export function timezonesDiffer(a?: string | null, b?: string | null, now: Date = new Date()): boolean {
  if (!a || !b) return false;
  if (a === b) return false;

  const first = offsetMinutes(a, now);
  const second = offsetMinutes(b, now);

  if (first === null || second === null) return a !== b;

  return first !== second;
}

/** The time on a person's clock ("4:54 PM"), or null when their time zone is unknown. */
export function localTimeFor(timezone?: string | null, now: Date = new Date()): string | null {
  if (!timezone) return null;

  try {
    return now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: timezone });
  } catch {
    return null;
  }
}

/**
 * Keeps the saved time zone current. When the phone's zone differs from the one on the account, send the
 * new one. It uses PATCH /me/profile (fields that are not sent stay as they are) and never touches the
 * theme or any other preference. Every failure is swallowed: the app works the same without it.
 */
export async function syncTimezone(): Promise<void> {
  try {
    const device = deviceTimezone();

    if (!device) return;

    const me = await api<{ timezone?: string | null }>('/me');

    if (me.timezone === device) return;
    // Another name for the same clock (Asia/Calcutta and Asia/Kolkata) is not worth a save.
    if (me.timezone && !timezonesDiffer(me.timezone, device)) return;

    await api('/me/profile', 'PATCH', { timezone: device });
  } catch {
    // Nothing to do; it tries again next time the app starts.
  }
}
