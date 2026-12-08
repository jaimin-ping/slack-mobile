package com.pingslack.mobile

import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

open class MainActivity : ReactActivity() {

  /**
   * Returns the name of the main component registered from JavaScript. This is used to schedule
   * rendering of the component.
   */
  override fun getMainComponentName(): String = "PingChat"

  /**
   * Returns the instance of the [ReactActivityDelegate]. We use [DefaultReactActivityDelegate]
   * which allows you to enable New Architecture with a single boolean flags [fabricEnabled]
   */
  override fun createReactActivityDelegate(): ReactActivityDelegate =
      object : DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled) {
        /** Opened by a buzz notification: the app gets the buzz's title and text, to show the alert at once. */
        override fun getLaunchOptions(): android.os.Bundle? {
          val batch = this@MainActivity.intent?.getStringExtra("buzz_batch") ?: return null

          return android.os.Bundle().apply {
            putString("buzz_batch", batch)
            putString("buzz_title", this@MainActivity.intent?.getStringExtra("buzz_title"))
            putString("buzz_body", this@MainActivity.intent?.getStringExtra("buzz_body"))
          }
        }
      }

  /**
   * Android may stop the app while it is in the background and later bring it back with the old screen
   * fragments in a saved state. react-native-screens refuses to restore them and the app crashed on
   * opening. Starting without that saved state makes it open normally (the navigation state is rebuilt
   * by React Navigation).
   */
  override fun onCreate(savedInstanceState: android.os.Bundle?) {
    super.onCreate(null)
  }

  /** With the app in front, the buzz alert inside it rings; the native alarm steps aside. */
  override fun onResume() {
    super.onResume()
    BuzzRinger.visibleScreens++

    // Opened by a buzz: the app's own alert (made from the notification, so it is up within a second) rings from here on.
    // The native alarm steps aside a moment later, so the two never sound together.
    if (intent?.hasExtra("buzz_batch") == true) {
      android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({ BuzzRinger.stop(applicationContext) }, 1000)
    } else {
      BuzzRinger.stop(this)
    }
  }

  override fun onPause() {
    BuzzRinger.visibleScreens = maxOf(0, BuzzRinger.visibleScreens - 1)
    super.onPause()
  }
}
