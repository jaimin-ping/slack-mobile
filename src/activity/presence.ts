import { useEffect, useRef } from 'react';
import { api, User } from '../api';
import { listen } from '../realtime';
import { STATE_ICON, STATE_LABEL, workspaceId } from './attendance';

/**
 * The little icon next to a name for their "My Activity" state today: on leave, arriving late or leaving early (shown instead), or
 * working, at lunch, on a tea break, away, out for work, or not working yet.
 */
export function presenceOf(user: Pick<User, 'attendance'>): { icon: string; label: string } | null {
  const now = user.attendance;

  // No attendance record at all today means they haven't checked in -- same as an explicit "off" state.
  if (!now) return { icon: STATE_ICON.off, label: STATE_LABEL.off };
  if (now.flag) return now.flag;

  return { icon: STATE_ICON[now.state], label: STATE_LABEL[now.state] };
}
/**
 * Keeps the little state icons beside names current: when the server says someone's state changed (they checked in, went to lunch,
 * came back...), the member list is fetched again (a moment later, and once for a burst of changes) and handed to `onMembers`.
 * Nothing else on the screen is reloaded, so collapsed sections and scroll positions stay as they are.
 */
export function usePresenceLive(slug: string, onMembers: (members: User[]) => void) {
  const handler = useRef(onMembers);

  handler.current = onMembers;

  useEffect(() => {
    let alive = true;
    let stop = () => {};
    let timer: ReturnType<typeof setTimeout> | undefined;

    const refresh = () => {
      if (timer) clearTimeout(timer);

      timer = setTimeout(() => {
        api<{ members: User[] }>(`/w/${slug}`, 'GET', undefined, true)
          .then((result) => alive && handler.current(result.members))
          .catch(() => {});
      }, 1500);
    };

    workspaceId(slug)
      .then((id) => {
        if (id && alive) stop = listen<unknown>(`presence-workspace.${id}`, 'member.updated', refresh);
      })
      .catch(() => {});

    return () => {
      alive = false;
      stop();

      if (timer) clearTimeout(timer);
    };
  }, [slug]);
}