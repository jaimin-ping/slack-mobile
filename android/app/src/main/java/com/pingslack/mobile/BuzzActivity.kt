package com.pingslack.mobile

/**
 * The same app, opened by a buzz's full-screen notification: it turns the screen on and shows over the lock screen
 * so the buzz alert (and its Coming / Call me / 5 min / Can't now answers) can be seen and answered right away.
 * Only this entry does that. The normal app (MainActivity) never shows over the lock screen.
 */
class BuzzActivity : MainActivity() {

  private val handler = android.os.Handler(android.os.Looper.getMainLooper())
  private val relockTask = Runnable { relock() }

  override fun onCreate(savedInstanceState: android.os.Bundle?) {
    setShowWhenLocked(true)
    setTurnScreenOn(true)
    super.onCreate(null)

    // A buzz rings 30 seconds. After that the app must not stay open over the lock screen (it would show the person's
    // messages to anyone who picks up the phone), so the lock screen comes back even if the app was left open.
    handler.postDelayed(relockTask, 35_000)
  }

  /** Back to an ordinary app: it no longer shows over the lock screen, so the phone's lock comes back. */
  private fun relock() {
    setShowWhenLocked(false)
    setTurnScreenOn(false)
  }

  /** Once the person leaves the buzz, the app is an ordinary app again and no longer shows over the lock screen. */
  override fun onStop() {
    handler.removeCallbacks(relockTask)
    relock()
    super.onStop()
  }
}
