import { AttendanceState, Day, Entry, Place, STATE_ICON, STATE_LABEL } from './attendance';
import { PersonRef } from './cardTypes';
import { isoDay, prettyDay } from './time';

/** Someone's state right now, as Team activity shows it (leave and heads-ups come first). */
export interface TeamNow {
  state: AttendanceState;
  since: string | null;
  note: string | null;
  /** Where they work while working (picked at check-in). */
  location?: Place | null;
  /** Today's leave or heads-up, shown instead: 🌴 on leave, ⏰ arriving late, 🚪 leaving early. */
  flag?: { icon: string; label: string } | null;
  /** On a break with a planned length: when they are expected back. */
  until?: string | null;
  returned?: { type: AttendanceState; at: string } | null;
}

/** One person in Team activity → Time: one day's times, or totals over a range with the days below. */
export interface TeamPerson extends PersonRef {
  now: TeamNow;
  first_in: string | null;
  last_out: string | null;
  worked_minutes: number;
  break_minutes: number;
  overs: number;
  auto: boolean;
  entries?: Entry[];
  days_worked?: number;
  days?: Day[];
  location?: Place | null;
  office_days?: number;
  home_days?: number;
}

/** The icon and words for someone's state: leave / heads-up first, then where they work. */
export function nowDisplay(now: TeamNow): { icon: string; label: string } {
  if (now.flag) return now.flag;
  if (now.state === 'working' && now.location === 'home') return { icon: '🏠', label: 'Working from home' };
  if (now.state === 'working' && now.location === 'office') return { icon: STATE_ICON.working, label: 'Working from office' };

  return { icon: STATE_ICON[now.state], label: STATE_LABEL[now.state] };
}

/** "Today", "Yesterday", "Mon, 30 Nov" for one day; "30 Nov – 2 Dec" for a range. */
export function rangeLabel(from: string, to: string): string {
  if (from === to) return prettyDay(from);

  const short = (value: string) => {
    const [y, m, d] = value.split('-').map(Number);

    return new Date(y, m - 1, d).toLocaleDateString([], { day: 'numeric', month: 'short' });
  };

  return `${short(from)} – ${short(to)}`;
}

export const todayKey = () => isoDay(new Date());
