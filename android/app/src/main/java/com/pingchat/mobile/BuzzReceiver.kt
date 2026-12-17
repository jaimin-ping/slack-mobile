package com.pingchat.mobile

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.util.Log

/**
 * Hears every push the phone gets (next to Firebase's own receiver) and rings a buzz natively.
 *
 * A buzz reaches the phone in one of two shapes:
 *  - the current one: data only, kind = "buzz" with the title, body and batch (the sender hanging up is kind = "buzz_stop");
 *  - the older one: a plain notification whose tag is "buzz-<batch>" (a server that has not been updated yet). Firebase shows
 *    that notification itself, which only makes a sound, so it is replaced here (same tag) by the real alarm a moment later.
 * Everything else is ignored.
 */
class BuzzReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val extras = intent.extras ?: return
    val type = extras.getString("message_type")

    // What a push carries (the keys only, never the values), so a buzz that does not ring can be explained from the log.
    Log.d(TAG, "push received, type=$type keys=${extras.keySet().sorted()}")

    // The same broadcast also carries control messages that are not pushes.
    if (type != null && type != "gcm") return

    val kind = extras.getString("kind")
    val slug = extras.getString("slug")
    val tag = extras.getString("gcm.notification.tag") ?: extras.getString("gcm.n.tag")
    val title = extras.getString("title") ?: extras.getString("gcm.notification.title") ?: extras.getString("gcm.n.title")
    val body = extras.getString("body") ?: extras.getString("gcm.notification.body") ?: extras.getString("gcm.n.body")

    when {
      kind == "buzz" -> {
        val batch = extras.getString("buzz_batch") ?: return

        BuzzRinger.ring(context, title ?: "⚡ Buzz", body ?: "Someone needs you right now.", batch, slug)
      }

      kind == "buzz_stop" -> {
        val batch = extras.getString("buzz_batch") ?: return

        Log.d(TAG, "buzz $batch was stopped by the sender")
        BuzzRinger.stop(context, batch)
      }

      // The current shape of a huddle ring: data only (see PhonePushSender), so this draws the call
      // screen and rings it itself, the same way a buzz does.
      kind == "huddle" -> {
        val channelId = extras.getString("channel_id")?.toIntOrNull() ?: return

        CallRinger.ring(
          context,
          title ?: "🎧 Incoming huddle",
          body ?: "Huddle · tap to join",
          channelId,
          slug,
          extras.getString("by_id")?.toIntOrNull(),
          extras.getString("by_name"),
        )
      }

      // The caller hung up (or the huddle otherwise ended) before this phone answered: silence the
      // ring and close the call screen if it is still showing (Huddle::announceEnded on the server).
      kind == "huddle_end" -> {
        val channelId = extras.getString("channel_id")?.toIntOrNull()

        Log.d(TAG, "huddle $channelId ended before this phone answered: stopping the ring")
        CallRinger.stop(context, channelId)
      }

      // A chat message: data only (see PhonePushSender), the same reason a huddle ring is, so this can
      // draw its own notification -- the sender's photo, folded with the rest of the thread (or channel,
      // outside one), with Mark as Read / Reply right in the shade.
      kind == "message" -> {
        val channelId = extras.getString("channel_id")?.toIntOrNull() ?: return
        val tag = extras.getString("tag")
        val slugValue = slug

        if (tag == null || slugValue == null) return

        val thread = extras.getString("thread")?.toIntOrNull()
        val messageId = extras.getString("message_id")?.toIntOrNull()
        val byName = extras.getString("by_name")
        val avatarPath = extras.getString("avatar")
        val androidChannel = extras.getString("channel") ?: "messages-default"
        val pending = goAsync()

        Thread {
          try {
            MessageRinger.ring(
              context,
              tag,
              title ?: byName ?: "Ping Chat",
              body ?: "New message",
              slugValue,
              channelId,
              thread,
              messageId,
              byName,
              avatarPath,
              androidChannel,
            )
          } finally {
            pending.finish()
          }
        }.start()
      }

      // The older shape: Firebase shows this notification itself. A server that has not been updated sends a buzz as a call
      // (kind = "huddle") or with no kind at all, both with the tag "buzz-<batch>". The current server's notification-only
      // buzz for someone with notifications paused has a batch in its data and must not ring, so it is left out here.
      tag != null && tag.startsWith("buzz-") && title != null && !title.contains("stopped buzzing", ignoreCase = true) &&
        (kind == "huddle" || (kind == null && !extras.containsKey("buzz_batch"))) -> {
        val batch = tag.removePrefix("buzz-")
        val pending = goAsync()

        Log.d(TAG, "older buzz notification $batch: ringing over it")

        // Firebase posts its notification at about the same time; the alarm goes in after it so it replaces it.
        Handler(Looper.getMainLooper()).postDelayed({
          try {
            BuzzRinger.ring(context, title, body ?: "Someone needs you right now.", batch, slug)
          } finally {
            pending.finish()
          }
        }, 1500)
      }
    }
  }

  companion object {
    private const val TAG = "BuzzReceiver"
  }
}

/** The notification was swiped away: stop vibrating. */
class BuzzStopReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    BuzzRinger.stop(context, intent.getStringExtra("buzz_batch"))
  }
}
