package com.pingchat.mobile

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.net.Uri
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.Person

/**
 * Rings an incoming huddle call from native code, the same way BuzzRinger rings a buzz: it works with the
 * screen off, the app closed or the phone on silent, without the JavaScript side having to wake up first.
 * While the app is open, its own incoming-call sheet (IncomingHuddle.tsx) rings instead, so nothing rings twice.
 */
object CallRinger {
  private const val TAG = "CallRinger"
  // v3: the sound URI now names the resource ("raw/ring_pingchat") instead of baking in its numeric id, which
  // a later rebuild can reassign -- a stale numeric id made the channel's sound silently fail to load (same bug
  // fixed in BuzzRinger). A fresh channel id is required for the corrected URI to actually take effect.
  const val CHANNEL_ID = "huddle-call-v3"
  const val ACTION_DECLINE = "com.pingchat.mobile.HUDDLE_DECLINE"
  // Matches the 45 second ring the server and the in-app sheet both use.
  private const val RING_MS = 45_000L

  private fun channel(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return

    val manager = context.getSystemService(NotificationManager::class.java)

    if (manager.getNotificationChannel(CHANNEL_ID) != null) return

    // USAGE_NOTIFICATION_RINGTONE still follows the ringer's own silent/vibrate setting (only Do Not
    // Disturb is bypassed by setBypassDnd below); USAGE_ALARM is the one usage Android never silences
    // for a plain silent/vibrate ringer, the same reason an alarm clock still sounds on a silenced phone.
    val ring = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
    val created = NotificationChannel(CHANNEL_ID, "Huddle calls", NotificationManager.IMPORTANCE_HIGH).apply {
      description = "Someone is calling you into a huddle"
      setSound(Uri.parse("android.resource://${context.packageName}/raw/ring_pingchat"), ring)
      enableVibration(true)
      lockscreenVisibility = Notification.VISIBILITY_PUBLIC
      setBypassDnd(true)
    }

    manager.createNotificationChannel(created)
  }

  /** @param byId Who started the huddle, so Decline can tell them. Null if this phone cannot answer that (an older push). */
  fun ring(context: Context, title: String, body: String, channelId: Int, slug: String?, byId: Int?, byName: String?) {
    val app = context.applicationContext

    // The app is open: its own incoming-call sheet rings (it shares this flag with buzzes).
    if (BuzzRinger.visibleScreens > 0) {
      Log.d(TAG, "app is open, not ringing natively")
      return
    }

    if (slug == null) {
      Log.w(TAG, "no workspace slug on this huddle push, cannot ring natively")
      return
    }

    channel(app)
    RingVolume.ensureAudible(app)
    Log.d(TAG, "ringing huddle $channelId")

    val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    val callScreen = Intent(app, IncomingCallActivity::class.java)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
      .putExtra("huddle_channel_id", channelId)
      .putExtra("huddle_slug", slug)
      .putExtra("huddle_title", title)
      .putExtra("huddle_body", body)
      .putExtra("huddle_by_id", byId ?: -1)
      .putExtra("huddle_by_name", byName)
    val decline = Intent(app, CallDeclineReceiver::class.java).setAction(ACTION_DECLINE)
      .putExtra("huddle_channel_id", channelId).putExtra("huddle_slug", slug).putExtra("huddle_by_id", byId ?: -1)
    val caller = Person.Builder().setName(byName ?: title).build()

    // CallStyle (Android 12+; NotificationCompat quietly falls back to a plain notification below that) is how a
    // real call looks with the screen already on: a rich card with Decline/Answer right in the shade and quick
    // settings, like image #120, instead of jumping over whatever app is open -- that's for the screen being off
    // below, where setFullScreenIntent takes over exactly like a real call.
    val notification = NotificationCompat.Builder(app, CHANNEL_ID)
      .setSmallIcon(app.applicationInfo.icon)
      .setContentTitle(title)
      .setContentText(body)
      .setStyle(
        NotificationCompat.CallStyle.forIncomingCall(
          caller,
          PendingIntent.getBroadcast(app, 11, decline, flags),
          PendingIntent.getActivity(app, 13, callScreen, flags),
        ),
      )
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setOngoing(true)
      .setTimeoutAfter(RING_MS)
      .setContentIntent(PendingIntent.getActivity(app, 10, callScreen, flags))
      .setDeleteIntent(PendingIntent.getBroadcast(app, 11, decline, flags))
      .setFullScreenIntent(PendingIntent.getActivity(app, 12, callScreen, flags), true)
      .build()

    notification.flags = notification.flags or Notification.FLAG_INSISTENT

    app.getSystemService(NotificationManager::class.java).notify("huddle-$channelId", 1, notification)
  }

  /** Silences the ring (answered, declined, the caller hung up, or the app came to the front). */
  fun stop(context: Context, channelId: Int? = null) {
    val app = context.applicationContext

    IncomingCallActivity.closeIfShowing(channelId)

    val manager = app.getSystemService(NotificationManager::class.java)

    try {
      manager.activeNotifications
        .filter { it.tag?.startsWith("huddle-") == true && (channelId == null || it.tag == "huddle-$channelId") }
        .forEach { manager.cancel(it.tag, it.id) }
    } catch (e: Exception) {
      Log.w(TAG, "could not clear the huddle call notification", e)
    }
  }
}

/** The call notification was swiped away: that declines it, same as tapping Decline. */
class CallDeclineReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val channelId = intent.getIntExtra("huddle_channel_id", -1)
    val slug = intent.getStringExtra("huddle_slug")
    val byId = intent.getIntExtra("huddle_by_id", -1)

    CallRinger.stop(context, if (channelId == -1) null else channelId)

    if (channelId != -1 && slug != null && byId != -1) {
      Thread { BuzzApi.declineHuddle(context.applicationContext, slug, channelId, byId) }.start()
    }
  }
}
