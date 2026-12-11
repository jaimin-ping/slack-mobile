package com.pingchat.mobile

import android.app.Activity
import android.app.KeyguardManager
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
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import java.lang.ref.WeakReference

/**
 * The incoming-huddle-call screen, without loading the React Native app, the same way BuzzAlertActivity
 * shows a buzz. showWhenLocked makes it show immediately over the lock screen either way, same as a real
 * phone call -- seeing who's calling and Decline/Reply never require unlocking. Only Accept, which opens
 * the full app, asks for the phone's own unlock (fingerprint/PIN/pattern/password) first if the phone is
 * locked, via KeyguardManager.createConfirmDeviceCredentialIntent; the app opens right after it succeeds.
 * Decline tells the caller (CallRinger/BuzzApi) and closes. The ringtone comes from CallRinger and stops
 * either way.
 */
class IncomingCallActivity : Activity() {
  private var channelId = -1
  private var slug: String? = null
  private var byId = -1
  private var done = false
  // Pre-selected before answering; carried into the app so it joins already on that route.
  private var speakerOn = true

  private fun dp(value: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), resources.displayMetrics).toInt()

  override fun onCreate(savedInstanceState: Bundle?) {
    setTurnScreenOn(true)
    setShowWhenLocked(true)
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

  /** The unlock prompt (started from accept()) came back: proceed into the app, or stay on this screen if cancelled. */
  override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
    super.onActivityResult(requestCode, resultCode, data)
    if (requestCode != REQUEST_CONFIRM_CREDENTIALS) return

    if (resultCode == RESULT_OK) {
      openApp()
    } else {
      // Cancelled: back to the call screen, still ringing, Accept can be tried again.
      done = false
    }
  }

  private fun show(intent: Intent) {
    // True full screen (status bar and nav bar hidden), the same as a real incoming call.
    WindowCompat.setDecorFitsSystemWindows(window, false)
    WindowInsetsControllerCompat(window, window.decorView).apply {
      hide(WindowInsetsCompat.Type.systemBars())
      systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
    }

    channelId = intent.getIntExtra("huddle_channel_id", -1)
    slug = intent.getStringExtra("huddle_slug")
    byId = intent.getIntExtra("huddle_by_id", -1)
    done = false
    speakerOn = true

    val byName = intent.getStringExtra("huddle_by_name")
    val title = intent.getStringExtra("huddle_title") ?: "🎧 Incoming huddle"
    val name = byName?.trim().takeUnless { it.isNullOrEmpty() }
      ?: title.replace(Regex("^🎧\\s*"), "").replace(Regex("\\s+is calling you$", RegexOption.IGNORE_CASE), "").trim().ifEmpty { "Someone" }

    val root = FrameLayout(this).apply { setBackgroundColor(Color.parseColor("#2E2E31")) }

    // Top bar: a small decline on the left, a small quick-reply on the right -- same actions as
    // the big buttons below, just reachable with a thumb at the top like a real incoming call screen.
    val topBar = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      setPadding(dp(20), dp(20), dp(20), 0)
    }
    topBar.addView(smallIconButton("✕") { decline() })
    topBar.addView(android.view.View(this), LinearLayout.LayoutParams(0, 0, 1f))
    topBar.addView(speakerToggle(), LinearLayout.LayoutParams(dp(40), dp(40)).apply { marginEnd = dp(12) })
    topBar.addView(smallIconButton("💬") { reply() })
    root.addView(
      topBar,
      FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP),
    )

    // Center: avatar + name, vertically centered in the space above the actions.
    val center = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER_HORIZONTAL
    }
    center.addView(personAvatar(dp(112)), LinearLayout.LayoutParams(dp(112), dp(112)))
    center.addView(
      label(name, 26f, Color.WHITE, bold = true).apply { setPadding(0, dp(20), 0, 0) },
      LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT),
    )
    root.addView(center, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER))

    // Bottom: a divider, a "Reply" quick-reply pill, the three call actions, and a drag-handle
    // sliver -- matching the shape of a real phone app's incoming-call screen.
    val bottom = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER_HORIZONTAL
      setPadding(dp(24), 0, dp(24), dp(16))
    }

    bottom.addView(android.view.View(this).apply { setBackgroundColor(Color.argb(40, 255, 255, 255)) }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1)).apply { bottomMargin = dp(20) })

    bottom.addView(
      LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER
        isClickable = true
        setOnClickListener { reply() }
        background = GradientDrawable().apply { shape = GradientDrawable.RECTANGLE; cornerRadius = dp(24).toFloat(); setColor(Color.parseColor("#1d7fe0")) }
        setPadding(dp(28), dp(14), dp(28), dp(14))
        addView(label("↩", 18f, Color.WHITE, bold = true))
        addView(label("  Reply", 17f, Color.WHITE, bold = true))
      },
      LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(28) },
    )

    val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER }
    row.addView(callButton("✕", Color.parseColor("#dc2626"), dp(72)) { decline() }, LinearLayout.LayoutParams(dp(72), dp(72)).apply { marginEnd = dp(44) })
    row.addView(callButton("📞", Color.parseColor("#10b981"), dp(72)) { accept() }, LinearLayout.LayoutParams(dp(72), dp(72)).apply { marginEnd = dp(44) })
    row.addView(callButton("💬", Color.parseColor("#6b7280"), dp(72)) { reply() }, LinearLayout.LayoutParams(dp(72), dp(72)))
    bottom.addView(row)

    bottom.addView(
      android.view.View(this).apply { background = GradientDrawable().apply { shape = GradientDrawable.RECTANGLE; cornerRadius = dp(3).toFloat(); setColor(Color.argb(140, 255, 255, 255)) } },
      LinearLayout.LayoutParams(dp(56), dp(4)).apply { topMargin = dp(24) },
    )

    root.addView(bottom, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM))

    setContentView(root)
  }

  /** A generic person silhouette on a light circle -- the same shape phones show for a caller with no photo. */
  private fun personAvatar(size: Int): FrameLayout {
    val circle = FrameLayout(this).apply {
      background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(Color.parseColor("#FBE3D6")) }
      clipToOutline = true
      outlineProvider = android.view.ViewOutlineProvider.BACKGROUND
    }
    val head = android.view.View(this).apply {
      background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(Color.parseColor("#E8794A")) }
    }
    circle.addView(head, FrameLayout.LayoutParams((size * 0.34f).toInt(), (size * 0.34f).toInt(), Gravity.CENTER_HORIZONTAL or Gravity.TOP).apply { topMargin = (size * 0.22f).toInt() })
    val shoulders = android.view.View(this).apply {
      background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(Color.parseColor("#E8794A")) }
    }
    circle.addView(shoulders, FrameLayout.LayoutParams((size * 0.78f).toInt(), (size * 0.6f).toInt(), Gravity.CENTER_HORIZONTAL or Gravity.BOTTOM).apply { bottomMargin = -(size * 0.18f).toInt() })

    return circle
  }

  private fun smallIconButton(icon: String, onTap: () -> Unit) =
    TextView(this).apply {
      text = icon
      gravity = Gravity.CENTER
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
      setTextColor(Color.WHITE)
      background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(Color.argb(60, 255, 255, 255)) }
      isClickable = true
      setOnClickListener { onTap() }
      layoutParams = LinearLayout.LayoutParams(dp(40), dp(40))
    }

  /** Toggles `speakerOn` in place -- answering joins already on whichever route is shown when tapped. */
  private fun speakerToggle(): TextView {
    lateinit var button: TextView

    fun paint() {
      button.text = if (speakerOn) "🔊" else "🔈"
      button.background = GradientDrawable().apply {
        shape = GradientDrawable.OVAL
        setColor(if (speakerOn) Color.parseColor("#1d7fe0") else Color.argb(60, 255, 255, 255))
      }
    }

    button = TextView(this).apply {
      gravity = Gravity.CENTER
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
      setTextColor(Color.WHITE)
      isClickable = true
      contentDescription = "Speaker"
      setOnClickListener {
        speakerOn = !speakerOn
        paint()
      }
    }
    paint()

    return button
  }

  private fun callButton(icon: String, color: Int, size: Int, onTap: () -> Unit) =
    TextView(this).apply {
      text = icon
      gravity = Gravity.CENTER
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 28f)
      setTextColor(Color.WHITE)
      background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(color) }
      isClickable = true
      setOnClickListener { onTap() }
    }

  private fun label(text: String, size: Float, color: Int, bold: Boolean = false) = TextView(this).apply {
    this.text = text
    gravity = Gravity.CENTER
    setTextSize(TypedValue.COMPLEX_UNIT_SP, size)
    setTextColor(color)
    if (bold) setTypeface(typeface, Typeface.BOLD)
  }

  /** On a locked phone, ask for its own unlock first (opening the app needs it unlocked anyway); otherwise straight in. */
  private fun accept() {
    if (done) return

    done = true

    val keyguard = getSystemService(KEYGUARD_SERVICE) as KeyguardManager
    val confirm = if (keyguard.isKeyguardLocked && keyguard.isDeviceSecure) {
      keyguard.createConfirmDeviceCredentialIntent("Incoming huddle call", "Unlock to answer")
    } else {
      null
    }

    if (confirm != null) {
      startActivityForResult(confirm, REQUEST_CONFIRM_CREDENTIALS)
    } else {
      openApp()
    }
  }

  /** Opens the app into this huddle (the existing in-app Join sheet takes it from here). */
  private fun openApp() {
    CallRinger.stop(this, channelId)
    startActivity(
      Intent(this, MainActivity::class.java)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        .putExtra("huddle_channel_id", channelId)
        .putExtra("huddle_slug", slug)
        .putExtra("huddle_speaker", speakerOn),
    )
    finish()
  }

  private fun decline() {
    if (done) return

    done = true
    tellCaller("declined")
    finish()
  }

  /** "I'll join in a bit": tells the caller, same as Decline, but without marking it a hard decline. */
  private fun reply() {
    if (done) return

    done = true
    tellCaller("soon")
    finish()
  }

  private fun tellCaller(status: String) {
    CallRinger.stop(this, channelId)

    val id = channelId
    val workspace = slug
    val to = byId

    if (id != -1 && workspace != null && to != -1) {
      Thread { BuzzApi.declineHuddle(applicationContext, workspace, id, to, status) }.start()
    }
  }

  /** The person left the screen (home, back): stop fighting for the foreground. */
  override fun onStop() {
    setTurnScreenOn(false)
    super.onStop()
  }

  override fun onDestroy() {
    if (!done && isFinishing) {
      // Closed with the back button without answering: that is a decline, same as tapping it.
      done = true
      tellCaller("declined")
    }

    if (current?.get() === this) current = null

    super.onDestroy()
  }

  companion object {
    private const val REQUEST_CONFIRM_CREDENTIALS = 9321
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
