import type { Tone } from './PingTeamCards';

/** The kinds of leave a person can ask for (the same as the web app's). */
export const LEAVE_TYPES: { key: string; label: string; icon: string; tone: Tone }[] = [
  { key: 'sick', label: 'Sick leave', icon: '🤒', tone: 'slate' },
  { key: 'casual', label: 'Casual leave', icon: '🌤️', tone: 'slate' },
  { key: 'personal', label: 'Personal leave', icon: '🧳', tone: 'slate' },
  { key: 'festival', label: 'Festival leave', icon: '🪔', tone: 'slate' },
  { key: 'other', label: 'Other leave', icon: '📝', tone: 'slate' },
];

/** Not offered any more, but older requests still show as these: work from home, and the app's "no check-in" day. */
const OLD_TYPES: { key: string; label: string; icon: string; tone: Tone }[] = [
  { key: 'wfh', label: 'Work from home', icon: '🏠', tone: 'slate' },
  { key: 'absent', label: 'No check-in', icon: '🚫', tone: 'red' },
];

export const typeOf = (key: string) => LEAVE_TYPES.find((type) => type.key === key) ?? OLD_TYPES.find((type) => type.key === key) ?? LEAVE_TYPES[0];

/** The usual times of each half, filled in for a half day (the person can change them). */
export const HALF_TIMES = { first: { from: '09:00', to: '13:00' }, second: { from: '14:00', to: '18:00' } } as const;

export const daysLabel = (days: number) => (days === 0.5 ? 'Half day' : `${days} ${days === 1 ? 'day' : 'days'}`);

/** "3h 30m", "45m". */
export const duration = (minutes: number) => {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;

  return h > 0 ? (m > 0 ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
};
