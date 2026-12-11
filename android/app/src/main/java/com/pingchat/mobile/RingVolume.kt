package com.pingchat.mobile

import android.content.Context
import android.media.AudioManager
import android.util.Log

/**
 * An alarm-channel notification (CallRinger, BuzzRinger) bypasses the ringer's silent/vibrate switch, but the
 * alarm stream's own volume is a separate setting -- if it has been turned down very low (by the person, or by
 * some other app), the ring is technically playing but barely audible. Phone dialers guarantee their ringtone is
 * actually heard the same way: nudge the stream up to a sane floor right before ringing.
 */
object RingVolume {
  private const val TAG = "RingVolume"
  private const val FLOOR_RATIO = 0.5f

  fun ensureAudible(context: Context) {
    try {
      val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
      val max = audio.getStreamMaxVolume(AudioManager.STREAM_ALARM)
      val current = audio.getStreamVolume(AudioManager.STREAM_ALARM)
      val floor = (max * FLOOR_RATIO).toInt().coerceAtLeast(1)

      if (current < floor) {
        audio.setStreamVolume(AudioManager.STREAM_ALARM, floor, 0)
        Log.d(TAG, "alarm stream was $current/$max, raised to $floor/$max")
      }
    } catch (e: Exception) {
      Log.w(TAG, "could not check/raise the alarm volume", e)
    }
  }
}
