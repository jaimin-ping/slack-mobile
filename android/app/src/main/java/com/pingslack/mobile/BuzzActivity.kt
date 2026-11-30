package com.pingslack.mobile

/**
 * The same app, opened by a buzz's full-screen notification: it turns the screen on and shows over the lock screen
 * so the buzz alert (and its Coming / Call me / 5 min / Can't now answers) can be seen and answered right away.
 * Only this entry does that. The normal app (MainActivity) never shows over the lock screen.
 */
class BuzzActivity : MainActivity() {

  override fun onCreate(savedInstanceState: android.os.Bundle?) {
    setShowWhenLocked(true)
    setTurnScreenOn(true)
    super.onCreate(null)
  }

  /** Once the person leaves the buzz, the app is an ordinary app again and no longer shows over the lock screen. */
  override fun onStop() {
    setShowWhenLocked(false)
    setTurnScreenOn(false)
    super.onStop()
  }
}
