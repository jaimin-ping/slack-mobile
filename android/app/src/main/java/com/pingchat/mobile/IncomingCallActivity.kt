package com.pingchat.mobile

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.TypedValue
import android.view.Gravity
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import java.lang.ref.WeakReference

/**
 * The incoming-huddle-call screen: shown at once, over the lock screen, without loading the React Native
 * app, the same way BuzzAlertActivity shows a buzz. Accept opens the app into that huddle; Decline tells
 * the caller (CallRinger/BuzzApi) and closes. The ringtone comes from CallRinger and stops either way.
 */
class IncomingCallActivity : Activity() {
  private var channelId = -1
  private var slug: String? = null
  private var byId = -1
  private var done = false

  private fun dp(value: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), resources.displayMetrics).toInt()

  override fun onCreate(savedInstanceState: Bundle?) {
    setShowWhenLocked(true)
    setTurnScreenOn(true)
    super.onCreate(null)
    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    current = WeakReference(this)
    show(intent)
  }

  /** A second call while this one is up (or the same one retried): show the newest. */
  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    show(intent)
  }

  private fun show(intent: Intent) {
    channelId = intent.getIntExtra("huddle_channel_id", -1)
    slug = intent.getStringExtra("huddle_slug")
    byId = intent.getIntExtra("huddle_by_id", -1)
    done = false

    val byName = intent.getStringExtra("huddle_by_name")
    val title = intent.getStringExtra("huddle_title") ?: "🎧 Incoming huddle"
    val name = byName?.trim().takeUnless { it.isNullOrEmpty() }
      ?: title.replace(Regex("^🎧\\s*"), "").replace(Regex("\\s+is calling you$", RegexOption.IGNORE_CASE), "").trim().ifEmpty { "Someone" }

    val root = FrameLayout(this).apply {
      background = GradientDrawable(GradientDrawable.Orientation.TL_BR, intArrayOf(Color.parseColor("#0f766e"), Color.parseColor("#134e4a")))
    }

    val column = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER_HORIZONTAL
      setPadding(dp(24), dp(64), dp(24), dp(40))
    }

    column.addView(
      TextView(this).apply {
        text = name.first().uppercase()
        gravity = Gravity.CENTER
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 48f)
        setTextColor(Color.WHITE)
        setTypeface(typeface, Typeface.BOLD)
        background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(Color.argb(70, 255, 255, 255)); setStroke(dp(4), Color.WHITE) }
      },
      LinearLayout.LayoutParams(dp(128), dp(128)),
    )

    column.addView(label("🎧 INCOMING HUDDLE", 14f, Color.argb(190, 255, 255, 255), bold = true).apply { letterSpacing = 0.2f; setPadding(0, dp(24), 0, 0) })
    column.addView(label("$name is calling you", 28f, Color.WHITE, bold = true).apply { gravity = Gravity.CENTER; setPadding(0, dp(8), 0, 0) })

    val spacer = android.view.View(this)
    column.addView(spacer, LinearLayout.LayoutParams(0, 0, 1f))

    val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER }

    row.addView(
      callButton("✕", "Decline", Color.parseColor("#dc2626")) { decline() },
      LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { setMargins(dp(16), 0, dp(16), 0) },
    )
    row.addView(
      callButton("✓", "Join", Color.parseColor("#10b981")) { accept() },
      LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { setMargins(dp(16), 0, dp(16), 0) },
    )

    column.addView(row, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))

    root.addView(column, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
    setContentView(root)
  }

  private fun callButton(icon: String, caption: String, color: Int, onTap: () -> Unit) =
    LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER
      isClickable = true
      setOnClickListener { onTap() }
      addView(
        TextView(this@IncomingCallActivity).apply {
          text = icon
          gravity = Gravity.CENTER
          setTextSize(TypedValue.COMPLEX_UNIT_SP, 30f)
          setTextColor(Color.WHITE)
          background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(color) }
        },
        LinearLayout.LayoutParams(dp(72), dp(72)),
      )
      addView(
        label(caption, 15f, Color.WHITE, bold = true).apply { setPadding(0, dp(10), 0, 0) },
      )
    }

  private fun label(text: String, size: Float, color: Int, bold: Boolean = false) = TextView(this).apply {
    this.text = text
    gravity = Gravity.CENTER
    setTextSize(TypedValue.COMPLEX_UNIT_SP, size)
    setTextColor(color)
    if (bold) setTypeface(typeface, Typeface.BOLD)
  }

  /** Opens the app into this huddle (the existing in-app Join sheet takes it from here). */
  private fun accept() {
    if (done) return

    done = true
    CallRinger.stop(this, channelId)
    startActivity(
      Intent(this, MainActivity::class.java)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        .putExtra("huddle_channel_id", channelId)
        .putExtra("huddle_slug", slug),
    )
    finish()
  }

  private fun decline() {
    if (done) return

    done = true
    tellCallerDeclined()
    finish()
  }

  private fun tellCallerDeclined() {
    CallRinger.stop(this, channelId)

    val id = channelId
    val workspace = slug
    val to = byId

    if (id != -1 && workspace != null && to != -1) {
      Thread { BuzzApi.declineHuddle(applicationContext, workspace, id, to) }.start()
    }
  }

  /** The person left the screen (home, lock, back): it must not stay open over the lock screen. */
  override fun onStop() {
    setShowWhenLocked(false)
    setTurnScreenOn(false)
    super.onStop()
  }

  override fun onDestroy() {
    if (!done && isFinishing) {
      // Closed with the back button without answering: that is a decline, same as tapping it.
      done = true
      tellCallerDeclined()
    }

    if (current?.get() === this) current = null

    super.onDestroy()
  }

  companion object {
    private var current: WeakReference<IncomingCallActivity>? = null

    /** The caller hung up, or it was answered/declined elsewhere: close the screen if it is showing this call. */
    fun closeIfShowing(channelId: Int?) {
      val screen = current?.get() ?: return

      if (screen.done) return
      if (channelId == null || screen.channelId == channelId) {
        screen.done = true
        Handler(Looper.getMainLooper()).post { if (!screen.isFinishing) screen.finish() }
      }
    }
  }
}
