import type { Tone } from './PingTeamCards';

export type NoticeKind = 'late' | 'early';

/** Everything that differs between "Late coming" and "Early going" (the same wording as the web app). */
export const NOTICE_CONFIG: Record<
  NoticeKind,
  {
    icon: string;
    title: string;
    lower: string;
    tagline: string;
    timeTitle: string;
    timeChip: string;
    /** Quick times ("HH:mm"). */
    times: string[];
    /** Where the exact-time wheels start when nothing is chosen yet. */
    defaultTime: string;
    reasons: string[];
    placeholder: string;
    tone: Tone;
    statLabel: string;
    statIcon: string;
    empty: [string, string, string];
  }
> = {
  late: {
    icon: '⏰',
    title: 'Late coming',
    lower: 'late coming',
    tagline: 'Running late? Tell HR and your team before your day starts.',
    timeTitle: 'Expected arrival time',
    timeChip: 'Arriving by',
    times: ['09:30', '10:00', '10:30', '11:00', '11:30', '12:00'],
    defaultTime: '10:00',
    reasons: ['🚗 Traffic', '🩺 Doctor visit', '🏦 Bank work', '🏠 Personal work', '🚌 Transport delay'],
    placeholder: 'Please explain the reason for late coming…',
    tone: 'amber',
    statLabel: 'Arrived later than said',
    statIcon: '🐢',
    empty: ['🕘', 'No late coming records', 'You’re always on time. Keep it up!'],
  },
  early: {
    icon: '🚪',
    title: 'Early going',
    lower: 'early going',
    tagline: 'Leaving early today? Let HR and your team know in advance.',
    timeTitle: 'Leaving at',
    timeChip: 'Leaving at',
    times: ['15:00', '15:30', '16:00', '16:30', '17:00', '17:30', '18:00'],
    defaultTime: '17:00',
    reasons: ['🩺 Doctor visit', '👨‍👩‍👧 Family function', '🏦 Bank work', '🏠 Personal work', '✈️ Travel'],
    placeholder: 'Please explain the reason for leaving early…',
    tone: 'emerald',
    statLabel: 'Left earlier than said',
    statIcon: '🏃',
    empty: ['🌇', 'No early going records', 'You stay till the end of your day. Nice!'],
  },
};
