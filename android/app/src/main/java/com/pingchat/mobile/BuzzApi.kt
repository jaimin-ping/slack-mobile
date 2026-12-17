package com.pingchat.mobile

import android.content.Context
import android.util.Log
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * Answers a buzz from native code, so the buzz screen can reply without loading the React Native app.
 * It uses the sign-in the app saved (react-native-encrypted-storage keeps it in "RN_ENCRYPTED_STORAGE_SHARED_PREF"
 * under the key "ping-chat-session") and the same endpoints the app uses.
 */
object BuzzApi {
  private const val TAG = "BuzzApi"
  private const val PREFS = "RN_ENCRYPTED_STORAGE_SHARED_PREF"
  private const val SESSION_KEY = "ping-chat-session"

  sealed class Result {
    object Sent : Result()
    /** Someone else (another phone, the web app) already answered it, or the sender stopped it. */
    object AlreadyDone : Result()
    class Failed(val reason: String) : Result()
  }

  private class Login(val server: String, val token: String)

  private fun login(context: Context): Login? {
    return try {
      val key = MasterKey.Builder(context).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build()
      val prefs = EncryptedSharedPreferences.create(
        context,
        PREFS,
        key,
        EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
        EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
      )
      val json = JSONObject(prefs.getString(SESSION_KEY, null) ?: return null)

      Login(json.getString("server").trimEnd('/'), json.getString("token"))
    } catch (e: Exception) {
      Log.w(TAG, "could not read the saved sign-in", e)
      null
    }
  }

  private fun call(login: Login, method: String, path: String, body: String? = null): Pair<Int, String> {
    val connection = URL("${login.server}/api/v1$path").openConnection() as HttpURLConnection

    try {
      connection.requestMethod = method
      connection.connectTimeout = 10_000
      connection.readTimeout = 15_000
      connection.setRequestProperty("Accept", "application/json")
      connection.setRequestProperty("Authorization", "Bearer ${login.token}")

      if (body != null) {
        connection.doOutput = true
        connection.setRequestProperty("Content-Type", "application/json")
        connection.outputStream.use { it.write(body.toByteArray()) }
      }

      val code = connection.responseCode
      val stream = if (code in 200..299) connection.inputStream else connection.errorStream

      return code to (stream?.bufferedReader()?.use { it.readText() } ?: "")
    } finally {
      connection.disconnect()
    }
  }

  /** Finds this person's buzz in the batch (the push only knows the batch) and sends the reply. Call it off the main thread. */
  fun answer(context: Context, slug: String?, batch: String, reply: String): Result {
    val login = login(context.applicationContext) ?: return Result.Failed("Open Ping Chat and sign in first")

    return try {
      val slugs = if (!slug.isNullOrBlank()) {
        listOf(slug)
      } else {
        val (code, text) = call(login, "GET", "/workspaces")

        if (code !in 200..299) return Result.Failed("Could not load your workspaces ($code)")

        val array = org.json.JSONArray(text)

        (0 until array.length()).map { array.getJSONObject(it).getString("slug") }
      }

      for (workspace in slugs) {
        val (code, text) = call(login, "GET", "/w/$workspace/buzzes")

        if (code == 401) return Result.Failed("Please sign in again in Ping Chat")
        if (code !in 200..299) continue

        val lists = JSONObject(text)

        // Ringing now, or rung out and still answerable.
        for (name in listOf("incoming", "missed")) {
          val list = lists.optJSONArray(name) ?: continue

          for (i in 0 until list.length()) {
            val item = list.getJSONObject(i)

            if (item.optString("batch") != batch) continue

            val (answered, _) = call(login, "POST", "/w/$workspace/buzzes/${item.getInt("id")}/answer", JSONObject().put("reply", reply).toString())

            return when {
              answered in 200..299 -> Result.Sent
              answered == 422 -> Result.AlreadyDone
              else -> Result.Failed("The server said $answered")
            }
          }
        }
      }

      // No longer ringing for this person: answered elsewhere, stopped by the sender, or too old.
      Result.AlreadyDone
    } catch (e: Exception) {
      Log.w(TAG, "answering failed", e)
      Result.Failed("No connection. Try again")
    }
  }

  /** Declines (or replies "soon" to) an incoming huddle call from native code. Call it off the main thread. */
  fun declineHuddle(context: Context, slug: String, channelId: Int, to: Int, status: String = "declined"): Boolean {
    val login = login(context.applicationContext) ?: return false

    return try {
      val (code, _) = call(
        login,
        "POST",
        "/w/$slug/c/$channelId/huddle/reply",
        JSONObject().put("to", to).put("status", status).toString(),
      )

      code in 200..299
    } catch (e: Exception) {
      Log.w(TAG, "declining the huddle failed", e)
      false
    }
  }

  /** This phone's own server, to fetch an image (the sender's photo) with the same sign-in. Null if never signed in. */
  fun serverUrl(context: Context): String? = login(context.applicationContext)?.server

  /** The bearer token to read alongside [serverUrl], for a request this class does not already make. */
  fun authToken(context: Context): String? = login(context.applicationContext)?.token

  /** Marks a channel (or, inside a thread, just that thread) read from the notification's own Mark as Read. */
  fun markRead(context: Context, slug: String, channelId: Int, thread: Int?): Boolean {
    val login = login(context.applicationContext) ?: return false

    return try {
      val path = if (thread != null) "/w/$slug/c/$channelId/messages/$thread/thread/read" else "/w/$slug/c/$channelId/read"
      val (code, _) = call(login, "POST", path)

      code in 200..299
    } catch (e: Exception) {
      Log.w(TAG, "marking the message read failed", e)
      false
    }
  }

  /** Posts a reply from the notification's own Reply action. Call it off the main thread. */
  fun sendMessage(context: Context, slug: String, channelId: Int, parentId: Int?, body: String): Boolean {
    val login = login(context.applicationContext) ?: return false

    return try {
      val json = JSONObject().put("body", body)
      if (parentId != null) json.put("parent_id", parentId)

      val (code, _) = call(login, "POST", "/w/$slug/c/$channelId/messages", json.toString())

      code in 200..299
    } catch (e: Exception) {
      Log.w(TAG, "sending the reply failed", e)
      false
    }
  }
}
