import notifee from '@notifee/react-native';

/**
 * Takes a buzz's notification off the screen (after it was answered, or the sender stopped buzzing). A push that
 * Firebase showed by itself is found by its buzz batch (in its data) or its tag ("buzz-<batch>"). Best effort: the
 * phone may not let an app remove a notification it did not post.
 */
export async function dismissBuzzNotification(batch: string): Promise<void> {
  try {
    const shown = await notifee.getDisplayedNotifications();

    for (const item of shown) {
      const data = item.notification?.data as { buzz_batch?: string } | undefined;
      const tag = item.notification?.android?.tag;

      if ((data?.buzz_batch === batch || tag === `buzz-${batch}`) && item.id) {
        await notifee.cancelDisplayedNotification(item.id, tag);
      }
    }
  } catch {
    // Nothing to take away, or not allowed: the notification goes when it is swiped.
  }
}
