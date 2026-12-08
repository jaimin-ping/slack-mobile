import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { api, ApiError, Workspace } from '../api';
import { listen } from '../realtime';
import { syncBreakReminder } from './breakReminder';
import { deviceZone } from './time';

/** "My Activity" attendance: the types of what the server sends, and the hook the screens use. */
export type AttendanceState = 'working' | 'lunch' | 'tea' | 'away' | 'out_for_work' | 'off';
export type BreakType = 'lunch' | 'tea' | 'away' | 'out_for_work';
export type Place = 'office' | 'home';

export interface LogChange {
  id: number;
  log_id: number;
  type: string;
  what: string;
  lines: string[];
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  note: string | null;
  user: { id: number; name: string; avatar_url?: string | null };
  by: { id: number; name: string; avatar_url?: string | null } | null;
  decided_by: { id: number; name: string } | null;
  decision_note: string | null;
  created_at: string;
}

export interface Entry {
  id: number;
  type: 'day' | BreakType;
  started_at: string;
  ended_at: string | null;
  planned_minutes: number | null;
  note: string | null;
  auto: boolean;
  minutes: number;
  over: boolean;
  location?: Place | null;
  change?: LogChange | null;
}

export interface Day {
  date: string;
  first_in: string | null;
  last_out: string | null;
  worked_minutes: number;
  break_minutes: number;
  overs: number;
  auto: boolean;
  entries: Entry[];
}

export interface Attendance {
  state: AttendanceState;
  since: string | null;
  note?: string | null;
  planned_minutes?: number | null;
  day_started_at?: string;
  location?: Place | null;
  /** "Are you still working?" waiting for an answer. */
  prompt?: { reason: 'midnight' | 'long'; until: string } | null;
  today: Day | null;
  settings: { lunch_minutes: number; tea_minutes: number; checkin_alert_at: string };
  is_admin: boolean;
  can_see_team: boolean;
  fixes_waiting: number;
}

export const STATE_ICON: Record<AttendanceState, string> = {
  working: '💻',
  lunch: '🍴',
  tea: '☕',
  away: '🙋',
  out_for_work: '💼',
  off: '💤',
};

export const STATE_LABEL: Record<AttendanceState, string> = {
  working: 'Working',
  lunch: 'At lunch',
  tea: 'Tea break',
  away: 'Away',
  out_for_work: 'Out for work',
  off: 'Not working',
};

/** The names of the entry types in the time log. */
export const ENTRY_LABEL: Record<Entry['type'], string> = {
  day: 'Working',
  lunch: 'Lunch',
  tea: 'Tea',
  away: 'Away',
  out_for_work: 'Out for work',
};

export const ENTRY_ICON: Record<Entry['type'], string> = { day: '💻', lunch: '🍴', tea: '☕', away: '🙋', out_for_work: '💼' };

/** The colour of each kind of time, the same as the web app's. */
export const ENTRY_COLOR: Record<Entry['type'], string> = {
  day: '#14b8a6',
  lunch: '#f97316',
  tea: '#f59e0b',
  away: '#64748b',
  out_for_work: '#3b82f6',
};

const message = (e: unknown) => (e as ApiError)?.message || 'That did not work. Try again.';

/** The workspace's id (the live "member updated" event is on its presence channel). */
export async function workspaceId(slug: string): Promise<number | undefined> {
  const list = await api<Workspace[]>('/workspaces');

  return list.find((workspace) => workspace.slug === slug)?.id;
}

/**
 * Your attendance in one workspace, kept up to date: it reloads every 2 minutes, when the app comes back to the front and
 * when the server says someone's state changed. The actions return the new state, which replaces the old one at once.
 */
export function useAttendance(slug: string) {
  const [data, setData] = useState<Attendance | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [, setTick] = useState(0);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const next = await api<Attendance>(`/w/${slug}/attendance`);

      if (alive.current) {
        setData(next);
        setError(null);
      }
    } catch (e) {
      if (alive.current) setError(message(e));
    }
  }, [slug]);

  useEffect(() => {
    alive.current = true;
    load();

    const poll = setInterval(load, 120_000);
    // The clock on screen ("3h 20m worked", "5 min left") moves every 30 seconds.
    const clockTick = setInterval(() => setTick((n) => n + 1), 30_000);
    const appState = AppState.addEventListener('change', (next) => {
      if (next === 'active') load();
    });

    let stopLive = () => {};

    workspaceId(slug)
      .then((id) => {
        if (id && alive.current) stopLive = listen<unknown>(`presence-workspace.${id}`, 'member.updated', load);
      })
      .catch(() => {});

    return () => {
      alive.current = false;
      clearInterval(poll);
      clearInterval(clockTick);
      appState.remove();
      stopLive();
    };
  }, [slug, load]);

  // A reminder on the phone when a break's planned time is up (cancelled when the break ends).
  useEffect(() => {
    syncBreakReminder(data);
  }, [data]);

  const run = useCallback(
    async (path: string, body?: unknown): Promise<boolean> => {
      setBusy(true);
      setError(null);

      try {
        setData(await api<Attendance>(`/w/${slug}/attendance/${path}`, 'POST', body ?? {}));

        return true;
      } catch (e) {
        setError(message(e));
        // The state often changed on another device: show what is true now.
        await load();

        return false;
      } finally {
        if (alive.current) setBusy(false);
      }
    },
    [slug, load],
  );

  return {
    data,
    error,
    busy,
    refresh: load,
    dismissError: () => setError(null),
    checkIn: (location: Place) => run('check-in', { location, timezone: deviceZone() }),
    startBreak: (type: BreakType, minutes: number, note: string | null) => run('break', { type, minutes, note }),
    back: (location?: Place) => run('back', location ? { location } : {}),
    setPlace: (location: Place) => run('place', { location }),
    checkOut: () => run('check-out'),
    stillWorking: () => run('still-working'),
  };
}

export type AttendanceApi = ReturnType<typeof useAttendance>;
