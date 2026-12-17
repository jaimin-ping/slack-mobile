package com.pingchat.mobile

import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.graphics.BitmapFactory
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.app.RemoteInput
import androidx.core.graphics.drawable.IconCompat
import java.net.HttpURLConnection
import java.net.URL

/**
 * Draws a chat message's own notification natively (screen off, app closed, silent), the way BuzzRinger and
 * CallRinger already do for a buzz and a huddle call: the sender's photo, every message in the same thread (or
 * channel, outside a thread) folding into one updating notification instead of one per message, and Mark as
 * Read / Reply right in the shade -- the same shape the web app's own notifications already have.
 */
object MessageRinger {
  private const val TAG = "MessageRinger"
  const val ACTION_MARK_READ = "com.pingchat.mobile.MESSAGE_MARK_READ"
  const val ACTION_REPLY = "com.pingchat.mobile.MESSAGE_REPLY"
  const val REPLY_KEY = "message_reply"
  private const val NOTIFICATION_ID = 3

  private class Line(val person: Person, val text: CharSequence, val whenMs: Long)

  /** Everything a conversation's notification needs to be rebuilt, so a Reply can add its own line and
   * re-render without having to re-download the sender's photo or lose the Mark as Read / Reply actions. */
  private class Conversation(
    val slug: String,
    val channelId: Int,
    val thread: Int?,
    val replyParent: Int?,
    val conversationTitle: String,
    val androidChannel: String,
    val sender: Person,
  ) {
    val lines = mutableListOf<Line>()
  }

  private val conversations = HashMap<String, Conversation>()
  private val me by lazy { Person.Builder().setName("You").build() }

  private fun avatar(context: Context, path: String?): IconCompat? {
    if (path.isNullOrBlank()) return null

    val server = BuzzApi.serverUrl(context) ?: return null
    val token = BuzzApi.authToken(context)

    return try {
      val url = if (path.startsWith("http")) path else server.trimEnd('/') + path
      val connection = URL(url).openConnection() as HttpURLConnection

      connection.connectTimeout = 5_000
      connection.readTimeout = 5_000
      if (token != null) connection.setRequestProperty("Authorization", "Bearer $token")

      val bitmap = connection.inputStream.use { BitmapFactory.decodeStream(it) }

      connection.disconnect()
      bitmap?.let { IconCompat.createWithBitmap(it) }
    } catch (e: Exception) {
      Log.w(TAG, "could not load the sender's photo", e)
      null
    }
  }

  private fun render(context: Context, tag: String, conversation: Conversation) {
    val app = context.applicationContext
    val style = NotificationCompat.MessagingStyle(me).setConversationTitle(conversation.conversationTitle)

    conversation.lines.forEach { style.addMessage(it.text, it.whenMs, it.person) }

    val immutable = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    val mutable = PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    val id = tag.hashCode()

    val openApp = Intent(app, MainActivity::class.java)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
      .putExtra("message_slug", conversation.slug)
      .putExtra("message_channel_id", conversation.channelId)
      .putExtra("message_thread", conversation.thread ?: -1)
    val markRead = Intent(app, MessageActionReceiver::class.java).setAction(ACTION_MARK_READ)
      .putExtra("tag", tag).putExtra("message_slug", conversation.slug)
      .putExtra("message_channel_id", conversation.channelId).putExtra("message_thread", conversation.thread ?: -1)
    val reply = Intent(app, MessageActionReceiver::class.java).setAction(ACTION_REPLY)
      .putExtra("tag", tag).putExtra("message_slug", conversation.slug)
      .putExtra("message_channel_id", conversation.channelId).putExtra("reply_parent", conversation.replyParent ?: -1)
    val replyInput = RemoteInput.Builder(REPLY_KEY).setLabel("Reply").build()

    val notification = NotificationCompat.Builder(app, conversation.androidChannel)
      .setSmallIcon(app.applicationInfo.icon)
      .setStyle(style)
      .setCategory(NotificationCompat.CATEGORY_MESSAGE)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setAutoCancel(true)
      .setContentIntent(PendingIntent.getActivity(app, id, openApp, immutable))
      .addAction(
        NotificationCompat.Action.Builder(0, "Mark as Read", PendingIntent.getBroadcast(app, id + 1, markRead, mutable)).build(),
      )
      .addAction(
        NotificationCompat.Action.Builder(0, "Reply", PendingIntent.getBroadcast(app, id + 2, reply, mutable))
          .addRemoteInput(replyInput)
          .setAllowGeneratedReplies(true)
          .build(),
      )
      .apply {
        // Already inside a thread: the in-app thread is one tap away from Reply above, so a third button
        // would just repeat it. Outside one, "Reply in thread" is this message's own first reply.
        if (conversation.thread == null) {
          addAction(
            NotificationCompat.Action.Builder(0, "Reply in thread", PendingIntent.getActivity(app, id + 3, openApp, immutable)).build(),
          )
        }
      }
      .build()

    app.getSystemService(NotificationManager::class.java).notify(tag, NOTIFICATION_ID, notification)
  }

  /**
   * Builds (or adds a line to) this conversation's notification. Downloads the sender's photo first, so call
   * this off the main thread.
   */
  fun ring(
    context: Context,
    tag: String,
    conversationTitle: String,
    body: String,
    slug: String,
    channelId: Int,
    thread: Int?,
    messageId: Int?,
    byName: String?,
    avatarPath: String?,
    androidChannel: String,
  ) {
    if (BuzzRinger.visibleScreens > 0) {
      Log.d(TAG, "app is open, not notifying natively")
      return
    }

    val sender = Person.Builder().setName(byName ?: conversationTitle).setIcon(avatar(context, avatarPath)).build()
    // Replying attaches to the thread this message is already in, or starts one from this message itself.
    val conversation = conversations.getOrPut(tag) {
      Conversation(slug, channelId, thread, thread ?: messageId, conversationTitle, androidChannel, sender)
    }

    conversation.lines.add(Line(sender, body, System.currentTimeMillis()))
    while (conversation.lines.size > 20) conversation.lines.removeAt(0)

    render(context, tag, conversation)
  }

  /** Adds the person's own reply to the fold and re-notifies, the same way the web app's notification updates. */
  fun echo(context: Context, tag: String, text: String) {
    val conversation = conversations[tag] ?: return

    conversation.lines.add(Line(me, text, System.currentTimeMillis()))
    while (conversation.lines.size > 20) conversation.lines.removeAt(0)

    render(context, tag, conversation)
  }

  /** The person opened or read the conversation: nothing left to fold the next message onto. */
  fun clear(context: Context, tag: String) {
    conversations.remove(tag)
    context.applicationContext.getSystemService(NotificationManager::class.java).cancel(tag, NOTIFICATION_ID)
  }
}

/** A notification's own Mark as Read or Reply action, answered without opening the app. */
class MessageActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val tag = intent.getStringExtra("tag") ?: return
    val slug = intent.getStringExtra("message_slug") ?: return
    val channelId = intent.getIntExtra("message_channel_id", -1)

    if (channelId == -1) return

    when (intent.action) {
      MessageRinger.ACTION_MARK_READ -> {
        val thread = intent.getIntExtra("message_thread", -1).let { if (it == -1) null else it }

        MessageRinger.clear(context, tag)
        Thread { BuzzApi.markRead(context.applicationContext, slug, channelId, thread) }.start()
      }

      MessageRinger.ACTION_REPLY -> {
        val text = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(MessageRinger.REPLY_KEY)?.toString()

        if (text.isNullOrBlank()) return

        val parent = intent.getIntExtra("reply_parent", -1).let { if (it == -1) null else it }

        Thread {
          if (BuzzApi.sendMessage(context.applicationContext, slug, channelId, parent, text)) {
            MessageRinger.echo(context.applicationContext, tag, text)
          }
        }.start()
      }
    }
  }
}
