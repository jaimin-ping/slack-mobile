import { startUpdateWatch } from './appUpdate';
import { startBuzzWatch, stopBuzzWatch } from './buzz';
import { promptBuzzSetupOnce } from './buzzSetup';
import { connect, disconnect } from './realtime';
import { startStillWorkingWatch, stopStillWorkingWatch } from './activity/stillWorking';
import { registerForNotifications } from './notifications';
import { syncTimezone } from './timezone';

/**
 * Everything that needs to run once a session becomes the active one: realtime, push registration,
 * and the background watches (updates, buzz, still-working). Shared by the app's own startup and by
 * switching to a different signed-in account, so both end up in the same state.
 */
export async function startSessionTasks(): Promise<void> {
  await connect().catch((error) => console.warn('Realtime could not connect', error));
  registerForNotifications();
  // Once, a few seconds after the app is up: explain the phone setting that lets buzzes ring with the screen off.
  setTimeout(() => promptBuzzSetupOnce().catch(() => {}), 4000);
  // A newer build on the server shows an "Update available" banner in the header.
  startUpdateWatch();
  // Buzzes (urgent full-screen alerts) arrive live; this also loads the ones still ringing or missed.
  startBuzzWatch();
  // The 'Are you still working?' question: asked at midnight and after 11 hours; it ends the day if nobody answers.
  startStillWorkingWatch();
  // Keeps "It's 4:54 PM for Name" right for the people this person talks to.
  syncTimezone();
}

/** The reverse: run before switching to a different account, or signing out, so nothing from the old session keeps firing. */
export function stopSessionTasks(): void {
  stopBuzzWatch();
  stopStillWorkingWatch();
  disconnect();
}
