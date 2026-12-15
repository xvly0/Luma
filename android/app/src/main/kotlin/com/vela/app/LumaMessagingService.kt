package com.vela.app

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

object LumaNotifications {
    const val CHANNEL_ID = "luma_social_invites"
    const val PREFS_NAME = "luma_fcm_prefs"
    const val KEY_FCM_TOKEN = "fcm_token"
    const val EXTRA_KIND = "luma_social_kind"
    const val EXTRA_ROOM_CODE = "luma_social_room_code"

    @Volatile
    var isAppInForeground: Boolean = false

    @Volatile
    var onNewTokenCallback: ((String) -> Unit)? = null

    fun saveToken(context: Context, token: String) {
        if (token.isBlank()) return
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_FCM_TOKEN, token)
            .apply()
        onNewTokenCallback?.invoke(token)
    }

    fun getSavedToken(context: Context): String {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_FCM_TOKEN, "")
            .orEmpty()
    }

    fun hasPermission(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true
        return ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.POST_NOTIFICATIONS
        ) == PackageManager.PERMISSION_GRANTED
    }

    fun ensureChannel(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val mgr = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        if (mgr.getNotificationChannel(CHANNEL_ID) != null) return
        val channel = NotificationChannel(
            CHANNEL_ID,
            "Amici e Watch Party",
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = "Inviti Watch Party e richieste di amicizia su Luma"
            enableVibration(true)
        }
        mgr.createNotificationChannel(channel)
    }

    fun showNotification(
        context: Context,
        title: String,
        body: String,
        kind: String,
        roomCode: String
    ) {
        if (!hasPermission(context)) return
        ensureChannel(context)

        val launchIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_NEW_TASK
            putExtra(EXTRA_KIND, kind)
            if (roomCode.isNotBlank()) {
                putExtra(EXTRA_ROOM_CODE, roomCode)
            }
        }
        val reqCode = ((System.currentTimeMillis() and 0x7FFFFFFF).toInt())
        val pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val pendingIntent = PendingIntent.getActivity(context, reqCode, launchIntent, pendingFlags)

        val builder = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(title.ifBlank { "Luma" })
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)

        val mgr = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        mgr.notify(reqCode, builder.build())
    }
}

class LumaMessagingService : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        super.onNewToken(token)
        LumaNotifications.saveToken(applicationContext, token)
    }

    override fun onMessageReceived(remoteMessage: RemoteMessage) {
        super.onMessageReceived(remoteMessage)
        val data = remoteMessage.data
        val title = data["title"] ?: remoteMessage.notification?.title ?: "Luma"
        val body = data["body"] ?: remoteMessage.notification?.body ?: return
        val kind = data["kind"] ?: "party_invite"
        val roomCode = data["roomCode"] ?: ""

        // When Luma is open in foreground, the live WebSocket toast handles the notification seamlessly.
        if (!LumaNotifications.isAppInForeground) {
            LumaNotifications.showNotification(applicationContext, title, body, kind, roomCode)
        }
    }
}
