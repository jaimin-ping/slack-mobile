package com.pingchat.mobile

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Debug builds only: `adb shell am broadcast -a com.pingchat.mobile.TEST_BUZZ -n com.pingchat.mobile/.BuzzDebugReceiver` */
class BuzzDebugReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val batch = intent.getStringExtra("buzz_batch") ?: "debug"

    if (intent.getBooleanExtra("stop", false)) {
      BuzzRinger.stop(context, batch)
    } else {
      BuzzRinger.ring(context, intent.getStringExtra("title") ?: "⚡ Dev Test4 is buzzing you", intent.getStringExtra("body") ?: "Client call: Screen-off check", batch, intent.getStringExtra("slug"))
    }
  }
}
