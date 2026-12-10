package com.pingchat.mobile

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
        /** Opened by a buzz, or by tapping Join on the native incoming-call screen: the app gets enough
         *  to show its own alert or ring sheet at once, instead of waiting to be told again. */
        override fun getLaunchOptions(): android.os.Bundle? {
          val intent = this@MainActivity.intent
          val batch = intent?.getStringExtra("buzz_batch")
          val channelId = intent?.getIntExtra("huddle_channel_id", -1)?.takeIf { it != -1 }

          return when {
            batch != null -> android.os.Bundle().apply {
              putString("buzz_batch", batch)
              putString("buzz_title", intent.getStringExtra("buzz_title"))
              putString("buzz_body", intent.getStringExtra("buzz_body"))
            }
            channelId != null -> android.os.Bundle().apply {
              putInt("huddle_channel_id", channelId)
              putString("huddle_slug", intent?.getStringExtra("huddle_slug"))
              putString("huddle_title", intent?.getStringExtra("huddle_title"))
              putString("huddle_by_name", intent?.getStringExtra("huddle_by_name"))
              val byId = intent?.getIntExtra("huddle_by_id", -1)?.takeIf { it != -1 }
              if (byId != null) putInt("huddle_by_id", byId)
              putBoolean("huddle_speaker", intent?.getBooleanExtra("huddle_speaker", true) ?: true)
            }
            else -> null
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

  /** With the app in front, the buzz alert (or the huddle ring sheet) inside it rings; the native alarm steps aside. */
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

    // Same idea, opened by tapping Join on the native incoming-call screen: the in-app ring sheet takes over.
    if (intent?.hasExtra("huddle_channel_id") == true) {
      val channelId = intent?.getIntExtra("huddle_channel_id", -1)?.takeIf { it != -1 }
      android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({ CallRinger.stop(applicationContext, channelId) }, 1000)
    } else {
      CallRinger.stop(this)
    }
  }

  override fun onPause() {
    BuzzRinger.visibleScreens = maxOf(0, BuzzRinger.visibleScreens - 1)
    super.onPause()
  }
}
