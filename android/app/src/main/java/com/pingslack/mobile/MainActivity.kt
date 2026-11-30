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
      DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)

  /**
   * Android may stop the app while it is in the background and later bring it back with the old screen
   * fragments in a saved state. react-native-screens refuses to restore them and the app crashed on
   * opening. Starting without that saved state makes it open normally (the navigation state is rebuilt
   * by React Navigation).
   */
  override fun onCreate(savedInstanceState: android.os.Bundle?) {
    super.onCreate(null)
  }
}
