package com.pingchat.mobile

import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

/** Lets the foreground JS ring (ringtone.ts, buzzAlarm.ts) use the same volume floor as the native one. */
class RingVolumeModule(reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {
  override fun getName() = "RingVolume"

  @ReactMethod
  fun ensureAudible() {
    RingVolume.ensureAudible(reactApplicationContext)
  }
}
