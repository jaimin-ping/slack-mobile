/** Small time helpers shared by the My Activity screens (the same wording as the web app). */

/** "8h 05m". */
export const hm = (minutes: number) => `${Math.floor(minutes / 60)}h ${String(Math.round(minutes) % 60).padStart(2, '0')}m`;

/** "45 min", "1h 05m", "<1 min". */
export const mins = (minutes: number) => (minutes >= 60 ? hm(minutes) : minutes < 1 ? '<1 min' : `${minutes} min`);

/** "3:05 PM" in the phone's own way of writing time. */
export const clock = (value: string | number | Date | null | undefined) =>
  value
    ? new Date(value)
        .toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
        // One way of writing it everywhere ("3:05 PM"): some phones write a thin space and "pm" in small letters.
        .replace(/[  ]/g, ' ')
        .replace(/\b([ap])\.?m\.?\b/i, (_, letter: string) => `${letter.toUpperCase()}M`)
    : '—';

/** "2026-11-30" for a date, in the phone's local time (the server wants dates, not moments). */
export const isoDay = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/** "Today", "Yesterday" or "Mon, 24 Nov" for a "YYYY-MM-DD" date. */
export function prettyDay(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const day = new Date(y, m - 1, d);

  if (day.toDateString() === new Date().toDateString()) return 'Today';
  if (day.toDateString() === new Date(Date.now() - 86_400_000).toDateString()) return 'Yesterday';

  return day.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
}

/** The phone's time zone ("Asia/Kolkata"): check-ins and time fixes tell the server, so "today" is the person's own. */
export const deviceZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
};

export interface ClockTime {
  /** 1-12 */
  hour: number;
  /** 0-59 */
  minute: number;
  pm: boolean;
}

export const toClockTime = (date: Date): ClockTime => ({ hour: date.getHours() % 12 || 12, minute: date.getMinutes(), pm: date.getHours() >= 12 });

/** "HH:mm" (24 hours), the way the server writes a time of day. */
export const toServerTime = ({ hour, minute, pm }: ClockTime) => `${String(((hour % 12) + (pm ? 12 : 0)) % 24).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;

export const fromServerTime = (value: string): ClockTime => {
  const [h, m] = value.split(':').map(Number);

  return { hour: h % 12 || 12, minute: m, pm: h >= 12 };
};

/** "3:05 PM" for a picked time. */
export const clockText = ({ hour, minute, pm }: ClockTime) => `${hour}:${String(minute).padStart(2, '0')} ${pm ? 'PM' : 'AM'}`;

/**
 * Minutes from now until that time of day. A time that has already passed today means tomorrow (so "back at 12:30 AM"
 * works after a late start), the same as the web app.
 */
export function minutesUntil(time: ClockTime): number {
  const target = new Date();

  target.setHours(((time.hour % 12) + (time.pm ? 12 : 0)) % 24, time.minute, 0, 0);

  let diff = Math.round((target.getTime() - Date.now()) / 60000);

  if (diff <= 0) diff += 24 * 60;

  return diff;
}
