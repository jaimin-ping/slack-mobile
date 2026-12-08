package com.pingslack.mobile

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
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.lang.ref.WeakReference

/**
 * The buzz screen: shown at once, over the lock screen, without loading the React Native app. It shows who is buzzing, why
 * and a 30 second countdown, and answers with one tap (BuzzApi sends the reply). The alarm and vibration come from BuzzRinger
 * and stop as soon as it is answered, closed or timed out.
 */
class BuzzAlertActivity : Activity() {
  private data class Reason(val label: String, val icon: String, val from: Int, val to: Int)

  private val reasons = listOf(
    Reason("Client call", "📞", Color.parseColor("#0ea5e9"), Color.parseColor("#2563eb")),
    Reason("Emergency", "🚨", Color.parseColor("#f43f5e"), Color.parseColor("#dc2626")),
    Reason("Need you now", "🙋", Color.parseColor("#8b5cf6"), Color.parseColor("#9333ea")),
    Reason("Buzz", "✏️", Color.parseColor("#475569"), Color.parseColor("#1e293b")),
  )

  private val replies = listOf(
    Triple("coming", "✅", "Coming"),
    Triple("call_me", "📞", "Call me"),
    Triple("five_min", "⏰", "In 5 min"),
    Triple("cant", "❌", "Can’t now"),
  )

  private val handler = Handler(Looper.getMainLooper())
  private var batch = ""
  private var slug: String? = null
  private var endsAt = 0L
  private var sending = false
  private var done = false

  private lateinit var clock: TextView
  private lateinit var bar: View
  private lateinit var track: FrameLayout
  private lateinit var status: TextView
  private val buttons = mutableListOf<TextView>()

  private val tick = object : Runnable {
    override fun run() {
      val left = ((endsAt - System.currentTimeMillis() + 999) / 1000).toInt().coerceAtLeast(0)

      clock.text = "0:%02d".format(left)
      bar.layoutParams = bar.layoutParams.apply { width = (track.width * (left / 30f)).toInt() }
      bar.requestLayout()

      if (left <= 0 && !done) {
        // Nobody answered: it moves to "You missed a buzz" in the app.
        finishBuzz(stopAlarm = true)
      } else if (!done) {
        handler.postDelayed(this, 250)
      }
    }
  }

  private fun dp(value: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), resources.displayMetrics).toInt()

  override fun onCreate(savedInstanceState: Bundle?) {
    setShowWhenLocked(true)
    setTurnScreenOn(true)
    super.onCreate(null)
    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    current = WeakReference(this)
    show(intent)
  }

  /** A second buzz while this one is up: show the newest. */
  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    show(intent)
  }

  private fun show(intent: Intent) {
    batch = intent.getStringExtra("buzz_batch") ?: ""
    slug = intent.getStringExtra("buzz_slug")
    sending = false
    done = false

    val title = intent.getStringExtra("buzz_title") ?: "⚡ Buzz"
    val body = (intent.getStringExtra("buzz_body") ?: "").trim()
    val name = title.replace(Regex("^⚡\\s*"), "").replace(Regex("\\s+is buzzing you$", RegexOption.IGNORE_CASE), "").trim().ifEmpty { "Someone" }
    val reason = reasons.firstOrNull { body == it.label || body.startsWith("${it.label}: ") } ?: reasons[0]
    val message = when {
      body.startsWith("${reason.label}: ") -> body.removePrefix("${reason.label}: ")
      body == reason.label -> ""
      else -> body
    }

    // The 30 seconds start when the buzz was sent, not when this screen opened.
    val started = intent.getLongExtra("buzz_started", System.currentTimeMillis())
    endsAt = started + 30_000

    val root = FrameLayout(this).apply {
      background = GradientDrawable(GradientDrawable.Orientation.TL_BR, intArrayOf(reason.from, reason.to))
    }
    root.addView(View(this).apply { setBackgroundColor(Color.argb(150, 2, 6, 23)) }, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)

    val column = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER_HORIZONTAL
      setPadding(dp(24), dp(48), dp(24), dp(32))
    }

    // Avatar: the first letter of the name.
    column.addView(
      TextView(this).apply {
        text = name.first().uppercase()
        gravity = Gravity.CENTER
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 44f)
        setTextColor(Color.WHITE)
        setTypeface(typeface, Typeface.BOLD)
        background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(Color.argb(70, 255, 255, 255)); setStroke(dp(4), Color.WHITE) }
      },
      LinearLayout.LayoutParams(dp(112), dp(112)),
    )

    column.addView(label("⚡ BUZZ", 14f, Color.argb(190, 255, 255, 255), bold = true).apply { letterSpacing = 0.2f; setPadding(0, dp(20), 0, 0) })
    column.addView(label("$name is buzzing you", 28f, Color.WHITE, bold = true).apply { gravity = Gravity.CENTER; setPadding(0, dp(6), 0, 0) })
    column.addView(
      label("${reason.icon} ${reason.label}", 17f, Color.WHITE, bold = true).apply {
        setPadding(dp(18), dp(8), dp(18), dp(8))
        background = GradientDrawable().apply { cornerRadius = dp(20).toFloat(); setColor(Color.argb(55, 255, 255, 255)) }
      },
      LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(16) },
    )

    if (message.isNotEmpty() && message != reason.label) {
      column.addView(label("“$message”", 18f, Color.argb(235, 255, 255, 255)).apply { gravity = Gravity.CENTER; setPadding(0, dp(16), 0, 0) })
    }

    clock = label("0:30", 28f, Color.argb(220, 255, 255, 255)).apply { setPadding(0, dp(22), 0, 0) }
    column.addView(clock)

    track = FrameLayout(this).apply { background = GradientDrawable().apply { cornerRadius = dp(3).toFloat(); setColor(Color.argb(55, 255, 255, 255)) } }
    bar = View(this).apply { background = GradientDrawable().apply { cornerRadius = dp(3).toFloat(); setColor(Color.WHITE) } }
    track.addView(bar, FrameLayout.LayoutParams(dp(220), dp(6)))
    column.addView(track, LinearLayout.LayoutParams(dp(220), dp(6)).apply { topMargin = dp(10) })

    status = label("", 15f, Color.WHITE, bold = true).apply { gravity = Gravity.CENTER; setPadding(0, dp(16), 0, 0) }
    column.addView(status)

    // The four answers, two by two.
    buttons.clear()
    val grid = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }

    replies.chunked(2).forEach { pair ->
      val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }

      pair.forEach { (key, icon, text) ->
        val button = TextView(this).apply {
          this.text = "$icon\n$text"
          gravity = Gravity.CENTER
          setTextSize(TypedValue.COMPLEX_UNIT_SP, 17f)
          setTextColor(Color.WHITE)
          setTypeface(typeface, Typeface.BOLD)
          setPadding(dp(8), dp(18), dp(8), dp(18))
          background = GradientDrawable().apply { cornerRadius = dp(18).toFloat(); setColor(if (key == "coming") Color.parseColor("#10b981") else Color.argb(60, 255, 255, 255)) }
          isClickable = true
          setOnClickListener { answer(key, "$icon $text") }
        }

        buttons.add(button)
        row.addView(button, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { setMargins(dp(6), dp(6), dp(6), dp(6)) })
      }

      grid.addView(row)
    }

    column.addView(grid, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(24) })

    column.addView(
      label("💬 Open Ping Slack", 15f, Color.argb(220, 255, 255, 255)).apply {
        setPadding(dp(8), dp(22), dp(8), dp(8))
        paintFlags = paintFlags or android.graphics.Paint.UNDERLINE_TEXT_FLAG
        isClickable = true
        setOnClickListener { openApp() }
      },
    )

    root.addView(ScrollView(this).apply { isFillViewport = true; addView(column, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT) })
    setContentView(root)

    handler.removeCallbacks(tick)
    handler.post(tick)
  }

  private fun label(text: String, size: Float, color: Int, bold: Boolean = false) = TextView(this).apply {
    this.text = text
    gravity = Gravity.CENTER
    setTextSize(TypedValue.COMPLEX_UNIT_SP, size)
    setTextColor(color)
    if (bold) setTypeface(typeface, Typeface.BOLD)
  }

  private fun enableButtons(on: Boolean) = buttons.forEach { it.isEnabled = on; it.alpha = if (on) 1f else 0.5f }

  private fun answer(reply: String, shown: String) {
    if (sending || done) return

    sending = true
    enableButtons(false)
    status.setTextColor(Color.WHITE)
    status.text = "Sending…"

    Thread {
      val result = BuzzApi.answer(applicationContext, slug, batch, reply)

      handler.post {
        when (result) {
          is BuzzApi.Result.Sent -> {
            status.text = "Sent: $shown"
            finishBuzz(stopAlarm = true, delay = 900)
          }
          is BuzzApi.Result.AlreadyDone -> {
            status.text = "This buzz is already over"
            finishBuzz(stopAlarm = true, delay = 900)
          }
          is BuzzApi.Result.Failed -> {
            sending = false
            enableButtons(true)
            status.setTextColor(Color.parseColor("#fecaca"))
            status.text = "${result.reason}. Tap an answer to try again."
          }
        }
      }
    }.start()
  }

  /** The app opens (the buzz is still ringing there too); this screen steps aside. */
  private fun openApp() {
    BuzzRinger.stop(this, batch)
    startActivity(
      Intent(this, MainActivity::class.java)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        .putExtra("buzz_batch", batch),
    )
    finishBuzz(stopAlarm = false)
  }

  private fun finishBuzz(stopAlarm: Boolean, delay: Long = 0) {
    done = true
    handler.removeCallbacks(tick)

    if (stopAlarm) BuzzRinger.stop(this, batch)

    handler.postDelayed({ if (!isFinishing) finish() }, delay)
  }

  /** The person left the screen (home, lock, back): it must not stay open over the lock screen. */
  override fun onStop() {
    setShowWhenLocked(false)
    setTurnScreenOn(false)
    super.onStop()
  }

  override fun onDestroy() {
    handler.removeCallbacks(tick)

    // Closed with the back button without answering: that is "ignore", so the alarm stops (the buzz is listed as missed).
    if (!done && isFinishing) BuzzRinger.stop(this, batch)

    if (current?.get() === this) current = null

    super.onDestroy()
  }

  companion object {
    private var current: WeakReference<BuzzAlertActivity>? = null

    /** The sender hung up (or the buzz was answered elsewhere): close the screen if it is showing this buzz. */
    fun closeIfShowing(batch: String) {
      val screen = current?.get() ?: return

      // Already closing (answered here): let its "Sent" message show.
      if (screen.done) return

      if (screen.batch == batch || batch.isEmpty()) Handler(Looper.getMainLooper()).post { screen.finishBuzz(stopAlarm = false) }
    }
  }
}
