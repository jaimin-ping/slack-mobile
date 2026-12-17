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
          val messageSlug = intent?.getStringExtra("message_slug")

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
            // Tapped a message notification (or its "Reply in thread"): MessageRinger.kt's own
            // notification, built natively, so there is no Firebase push event for the app to catch.
            messageSlug != null -> android.os.Bundle().apply {
              putString("message_slug", messageSlug)
              putInt("message_channel_id", intent?.getIntExtra("message_channel_id", -1) ?: -1)
              val thread = intent?.getIntExtra("message_thread", -1)?.takeIf { it != -1 }
              if (thread != null) putInt("message_thread", thread)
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
    showWhenLockedForHuddleAccept(intent)
    super.onCreate(null)
  }

  /**
   * Already running (singleTop): onCreate does not run again, so neither does getLaunchOptions() above --
   * React Native only reads those initial props once per Activity instance. Recreating runs onCreate again
   * (with this new intent already set) so the huddle extras reach JS and it auto-joins, same as a cold
   * start; the JS/React context itself is unaffected; it is only this Activity being re-created.
   */
  override fun onNewIntent(intent: android.content.Intent) {
    super.onNewIntent(intent)
    setIntent(intent)

    if (intent.hasExtra("huddle_channel_id") || intent.hasExtra("message_slug")) {
      recreate()
    } else {
      showWhenLockedForHuddleAccept(intent)
    }
  }

  /**
   * Opened by accepting a call on the native incoming-call screen, which already confirmed the phone's own
   * unlock before starting this: without showWhenLocked here too, this activity sits behind the keyguard
   * (which the confirm-credential check above didn't actually dismiss) and the lock screen reappears
   * instead of the app.
   */
  private fun showWhenLockedForHuddleAccept(intent: android.content.Intent?) {
    if (intent?.hasExtra("huddle_channel_id") == true) {
      setShowWhenLocked(true)
      setTurnScreenOn(true)
    }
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
