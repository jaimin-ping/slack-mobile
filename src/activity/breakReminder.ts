import notifee, { AlarmType, AndroidImportance, AndroidNotificationSetting, TriggerType } from '@notifee/react-native';
import { Platform } from 'react-native';
import type { Attendance } from './attendance';

/**
 * "Lunch time is up": a notification on the phone when a break's planned time has passed (the web app does the same with
 * a browser notification). It is scheduled when a break starts and cancelled when it ends, so it never rings for a break
 * that is over. Failing to schedule it never stops the break from starting.
 */
const ID = 'break-over';
const CHANNEL = 'break-reminders';
const LABEL: Record<string, string> = { lunch: 'Lunch', tea: 'Tea break', away: 'Away', out_for_work: 'Out for work' };

let scheduledFor: string | null = null;

export async function syncBreakReminder(data: Attendance | null): Promise<void> {
  if (Platform.OS !== 'android' || !data) return;

  try {
    const planned = data.planned_minutes;
    const onBreak = data.state !== 'working' && data.state !== 'off';
    const dueAt = onBreak && data.since && planned ? new Date(data.since).getTime() + planned * 60_000 : 0;

    // Still on the break and its time has just passed: leave a waiting alarm alone. The inexact alarm can come a little late, and
    // cancelling it here (a refresh right after the due time) would mean the reminder never rings.
    if (dueAt && dueAt <= Date.now()) return;

    // Nothing to remind about: not on a break, or no planned time.
    if (!dueAt) {
      if (scheduledFor) {
        scheduledFor = null;
        await notifee.cancelTriggerNotification(ID);
      }

      return;
    }

    const key = `${data.state}-${dueAt}`;

    if (scheduledFor === key) return;

    await notifee.createChannel({ id: CHANNEL, name: 'Break reminders', importance: AndroidImportance.HIGH });

    // Android 12+ keeps the exact alarm behind a special permission (this app does not ask for it): without it the exact trigger is
    // silently not scheduled. A break reminder is fine a little late, so then use the inexact alarm, which needs no permission.
    const settings = await notifee.getNotificationSettings();
    const exact = settings.android.alarm === AndroidNotificationSetting.ENABLED;

    await notifee.createTriggerNotification(
      {
        id: ID,
        title: `${LABEL[data.state] ?? 'Break'} time is up`,
        body: 'Tap "Back to work" in Ping Slack when you are back.',
        android: { channelId: CHANNEL, pressAction: { id: 'default' } },
      },
      // The phone's alarm clock, so it still comes with the screen off.
      {
        type: TriggerType.TIMESTAMP,
        timestamp: dueAt,
        alarmManager: exact ? { allowWhileIdle: true } : { type: AlarmType.SET_AND_ALLOW_WHILE_IDLE },
      },
    );
    scheduledFor = key;
  } catch (e) {
    console.warn('Could not schedule the break reminder', (e as Error)?.message);
  }
}
