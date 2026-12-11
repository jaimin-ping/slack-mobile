package com.pingchat.mobile

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings
import android.util.Log
import android.view.View
import android.view.WindowManager
import android.graphics.PixelFormat
import androidx.core.app.NotificationCompat

/**
 * Rings a buzz from native code, so it works with the screen off, the app closed or the phone on silent, without the
 * JavaScript side having to wake up first:
 *  - an alarm notification on a channel that uses the ALARM sound stream (so it is heard on silent and plays the web
 *    app's buzz alarm over and over until the 30 seconds are up),
 *  - a full-screen intent that turns the screen on and shows the buzz over the lock screen (BuzzActivity),
 *  - vibration, and a short wake lock for phones that need it.
 * When the app is open its own alert does all of this, so nothing rings twice.
 */
object BuzzRinger {
  private const val TAG = "BuzzRinger"
  // v4: the sound URI now names the resource ("raw/buzz_alarm") instead of baking in its numeric id, which a
  // later rebuild can reassign -- a stale numeric id made the channel's sound silently fail to load (the ring
  // never played even though the vibration pattern, set separately, still did). A fresh channel id is required
  // for the corrected URI to actually take effect; the numbering itself carries no other meaning.
  const val CHANNEL_ID = "buzz-alarm-v4"
  /** The quiet channel the server's "stopped buzzing" notice uses. */
  const val INFO_CHANNEL_ID = "buzz-info"
  const val ACTION_STOP = "com.pingchat.mobile.BUZZ_STOP"
  private const val RING_MS = 30_000L
  private val VIBRATION = longArrayOf(0, 400, 200, 400, 200, 400, 600)

  /** How many of the app's screens are in front right now (0 = the app is in the background or closed). */
  @Volatile var visibleScreens = 0

  private val handler = Handler(Looper.getMainLooper())
  private var stopVibration: Runnable? = null

  private fun channel(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return

    val manager = context.getSystemService(NotificationManager::class.java)

    if (manager.getNotificationChannel(CHANNEL_ID) != null) return

    val alarm = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
    val channel = NotificationChannel(CHANNEL_ID, "Buzz alarm", NotificationManager.IMPORTANCE_HIGH).apply {
      description = "Urgent buzzes: rings like an alarm, even on silent"
      setSound(Uri.parse("android.resource://${context.packageName}/raw/buzz_alarm"), alarm)
      // The system vibrates with the alarm (and repeats it with the sound), which also works while the app is in the background.
      enableVibration(true)
      vibrationPattern = VIBRATION
      lockscreenVisibility = Notification.VISIBILITY_PUBLIC
      setBypassDnd(true)
    }

    manager.createNotificationChannel(channel)
  }

  private fun vibrator(context: Context): Vibrator? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      context.getSystemService(VibratorManager::class.java)?.defaultVibrator
    } else {
      @Suppress("DEPRECATION") context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
    }

  fun ring(context: Context, title: String, body: String, batch: String, slug: String? = null) {
    val app = context.applicationContext

    // The app is open: its own full-screen alert rings.
    if (visibleScreens > 0) {
      Log.d(TAG, "app is open, not ringing natively")
      return
    }

    channel(app)
    RingVolume.ensureAudible(app)
    Log.d(TAG, "ringing buzz $batch")

    val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    // The buzz screen is the phone's own (BuzzAlertActivity): it opens at once, without loading the React Native app. The
    // title and text are what it shows; the 30 seconds count from now. Tapping the notification opens the same screen.
    val buzzScreen = Intent(app, BuzzAlertActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
      .putExtra("buzz_batch", batch).putExtra("buzz_title", title).putExtra("buzz_body", body).putExtra("buzz_slug", slug)
      .putExtra("buzz_started", System.currentTimeMillis())
    val open = buzzScreen
    val stop = Intent(app, BuzzStopReceiver::class.java).setAction(ACTION_STOP).putExtra("buzz_batch", batch)

    val notification = NotificationCompat.Builder(app, CHANNEL_ID)
      .setSmallIcon(app.applicationInfo.icon)
      .setContentTitle(title)
      .setContentText(body)
      .setCategory(NotificationCompat.CATEGORY_ALARM)
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setAutoCancel(true)
      .setTimeoutAfter(RING_MS)
      .setContentIntent(PendingIntent.getActivity(app, 1, open, flags))
      .setDeleteIntent(PendingIntent.getBroadcast(app, 2, stop, flags))
      .setFullScreenIntent(PendingIntent.getActivity(app, 3, buzzScreen, flags), true)
      .build()

    // Keep sounding the alarm until the notification is answered, dismissed or times out.
    notification.flags = notification.flags or Notification.FLAG_INSISTENT

    // The same tag as the push's own, so the "stopped buzzing" notice replaces this notification.
    app.getSystemService(NotificationManager::class.java).notify("buzz-$batch", 0, notification)

    // With the screen on (the phone is being used) Android only lets the notification pop up; the buzz screen is opened here.
    showNow(app, buzzScreen)

    // Turn the screen on, in case the phone only shows a banner instead of launching the full-screen screen.
    try {
      @Suppress("DEPRECATION")
      val lock = (app.getSystemService(Context.POWER_SERVICE) as PowerManager)
        .newWakeLock(PowerManager.SCREEN_BRIGHT_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP, "pingchat:buzz")
      lock.acquire(8_000L)
    } catch (e: Exception) {
      Log.w(TAG, "wake lock failed", e)
    }

  }

  /**
   * Opens the buzz screen over whatever the person is doing. With the screen off or locked the notification's full-screen
   * intent does it, so this only acts when the screen is on. Android does not let an app in the background open a screen
   * on its own, except one that has "Display over other apps": it puts up an invisible 1-pixel window first, which counts
   * as being in front, then opens the screen. Without that permission it simply stays a pop-up notification.
   */
  private fun showNow(app: Context, screen: Intent) {
    val power = app.getSystemService(Context.POWER_SERVICE) as PowerManager

    if (!power.isInteractive) return

    val windows = app.getSystemService(Context.WINDOW_SERVICE) as WindowManager
    var anchor: View? = null

    try {
      if (Settings.canDrawOverlays(app)) {
        val view = View(app)
        val params = WindowManager.LayoutParams(
          1,
          1,
          WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
          WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE,
          PixelFormat.TRANSLUCENT,
        )

        windows.addView(view, params)
        anchor = view
      }

      app.startActivity(screen)
      Log.d(TAG, "opened the buzz screen over the current app (overlay=${anchor != null})")
    } catch (e: Exception) {
      Log.w(TAG, "could not open the buzz screen over the current app", e)
    }

    anchor?.let { view ->
      handler.postDelayed({
        try {
          windows.removeView(view)
        } catch (e: Exception) {
          Log.w(TAG, "overlay already gone", e)
        }
      }, 2000)
    }
  }

  private fun startVibration(context: Context) {
    val vibrator = vibrator(context) ?: return

    stopVibration?.let { handler.removeCallbacks(it) }

    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        vibrator.vibrate(VibrationEffect.createWaveform(VIBRATION, 0))
      } else {
        @Suppress("DEPRECATION") vibrator.vibrate(VIBRATION, 0)
      }
    } catch (e: Exception) {
      Log.w(TAG, "vibration failed", e)
    }

    stopVibration = Runnable { vibrator.cancel() }.also { handler.postDelayed(it, RING_MS) }
  }

  /**
   * Silences the buzz (the person answered, the sender hung up, or the app came to the front). The notification is only
   * taken away while it is still this alarm: if the push already replaced it with "stopped buzzing", that stays.
   */
  fun stop(context: Context, batch: String? = null) {
    val app = context.applicationContext

    stopVibration?.let { handler.removeCallbacks(it) }
    stopVibration = null
    vibrator(app)?.cancel()

    // The buzz screen closes with it (the sender hung up, or it was answered).
    BuzzAlertActivity.closeIfShowing(batch ?: "")

    val manager = app.getSystemService(NotificationManager::class.java)

    try {
      // Any notification of this buzz, whichever app part posted it: a push that Firebase shows itself can replace this
      // alarm (same tag), and the alarm sound only stops when the notification it belongs to is cancelled. The quiet
      // "stopped buzzing" notice (its own channel) stays.
      manager.activeNotifications
        .filter { it.tag?.startsWith("buzz-") == true && it.notification.channelId != INFO_CHANNEL_ID && (batch == null || it.tag == "buzz-$batch") }
        .forEach { manager.cancel(it.tag, it.id) }
    } catch (e: Exception) {
      Log.w(TAG, "could not clear the buzz notification", e)
    }
  }
}
