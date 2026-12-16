package com.vela.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

/**
 * Lightweight Foreground Service that keeps Android from freezing network sockets
 * or putting the CPU/Wi-Fi to sleep while an offline HLS download is active.
 * Automatically stops as soon as all active downloads finish, error, or are cancelled.
 */
class DownloadForegroundService : Service() {
    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        ensureChannel(this)
        acquireLocks()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopSelfCleanly()
            return START_NOT_STICKY
        }
        val title = intent?.getStringExtra(EXTRA_TITLE).orEmpty().ifBlank { "Download in corso" }
        val text = intent?.getStringExtra(EXTRA_TEXT).orEmpty().ifBlank { "Preparazione…" }
        val progress = intent?.getIntExtra(EXTRA_PROGRESS, -1) ?: -1

        val notif = buildNotification(this, title, text, progress)
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    NOTIF_ID,
                    notif,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
                )
            } else {
                startForeground(NOTIF_ID, notif)
            }
            isRunning = true
        } catch (_: Exception) {
            // Android 12+ background FGS start restriction — continue silently without crashing
            stopSelfCleanly()
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        isRunning = false
        releaseLocks()
        super.onDestroy()
    }

    private fun stopSelfCleanly() {
        isRunning = false
        releaseLocks()
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE)
            } else {
                @Suppress("DEPRECATION")
                stopForeground(true)
            }
        }
        stopSelf()
    }

    private fun acquireLocks() {
        runCatching {
            val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
            if (pm != null && wakeLock == null) {
                wakeLock = pm.newWakeLock(
                    PowerManager.PARTIAL_WAKE_LOCK,
                    "Luma::OfflineDownloadWakeLock"
                ).apply {
                    setReferenceCounted(false)
                    // Hard safety timeout (2 hours) in case the process dies unexpectedly
                    acquire(2L * 60L * 60L * 1000L)
                }
            }
        }
        runCatching {
            val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
            if (wm != null && wifiLock == null) {
                val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                } else {
                    @Suppress("DEPRECATION")
                    WifiManager.WIFI_MODE_FULL_HIGH_PERF
                }
                wifiLock = wm.createWifiLock(mode, "Luma::OfflineDownloadWifiLock").apply {
                    setReferenceCounted(false)
                    acquire()
                }
            }
        }
    }

    private fun releaseLocks() {
        runCatching {
            wakeLock?.let { if (it.isHeld) it.release() }
        }
        wakeLock = null
        runCatching {
            wifiLock?.let { if (it.isHeld) it.release() }
        }
        wifiLock = null
    }

    companion object {
        private const val CHANNEL_ID = "luma_offline_downloads"
        private const val NOTIF_ID = 4201
        private const val ACTION_UPDATE = "com.vela.app.DL_UPDATE"
        private const val ACTION_STOP = "com.vela.app.DL_STOP"
        private const val EXTRA_TITLE = "title"
        private const val EXTRA_TEXT = "text"
        private const val EXTRA_PROGRESS = "progress"

        @Volatile
        private var isRunning: Boolean = false

        @Volatile
        private var lastUpdateAtMs: Long = 0L

        private fun ensureChannel(context: Context) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
            val mgr = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            if (mgr.getNotificationChannel(CHANNEL_ID) != null) return
            val ch = NotificationChannel(
                CHANNEL_ID,
                "Download offline",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Avanzamento dei download offline di Luma"
                setShowBadge(false)
                enableVibration(false)
            }
            mgr.createNotificationChannel(ch)
        }

        private fun buildNotification(
            context: Context,
            title: String,
            text: String,
            progress: Int
        ): Notification {
            val launchIntent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            val pendingIntent = PendingIntent.getActivity(
                context,
                NOTIF_ID,
                launchIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val builder = NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(title)
                .setContentText(text)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setSilent(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setCategory(NotificationCompat.CATEGORY_PROGRESS)
                .setContentIntent(pendingIntent)

            if (progress in 1..99) {
                builder.setProgress(100, progress, false)
            } else {
                builder.setProgress(100, 0, true)
            }
            return builder.build()
        }

        private fun formatMb(bytes: Long): String {
            if (bytes <= 0L) return ""
            val mb = bytes / (1024.0 * 1024.0)
            return if (mb >= 1024.0) {
                String.format("%.2f GB", mb / 1024.0)
            } else {
                String.format("%.0f MB", mb.coerceAtLeast(1.0))
            }
        }

        fun sync(context: Context, activeItems: List<DownloadItem>, force: Boolean = false) {
            val appCtx = context.applicationContext
            if (activeItems.isEmpty()) {
                if (!isRunning) return
                lastUpdateAtMs = 0L
                runCatching {
                    val stopIntent = Intent(appCtx, DownloadForegroundService::class.java).apply {
                        action = ACTION_STOP
                    }
                    appCtx.startService(stopIntent)
                }
                return
            }

            val now = System.currentTimeMillis()
            if (isRunning && !force && now - lastUpdateAtMs < 1100L) {
                return
            }
            lastUpdateAtMs = now

            val current = activeItems.firstOrNull { it.status == "downloading" }
                ?: activeItems.firstOrNull { it.status == "resolving" }
                ?: activeItems.first()
            val queuedOthers = (activeItems.size - 1).coerceAtLeast(0)

            val epTag = if (current.type == "tv" && current.seasonNumber != null && current.episodeNumber != null) {
                " · S${current.seasonNumber} E${current.episodeNumber}"
            } else {
                ""
            }
            val title = "${current.titleName}$epTag"
            val sz = formatMb(current.bytesDownloaded)
            val statusPart = when (current.status) {
                "downloading" -> "${current.progress}%${if (sz.isNotEmpty()) " ($sz)" else ""}"
                "resolving" -> "Preparazione…"
                else -> "In coda…"
            }
            val queuePart = if (queuedOthers > 0) " · +$queuedOthers in coda" else ""
            val text = "$statusPart$queuePart"
            val pct = if (current.status == "downloading") current.progress else -1

            if (isRunning) {
                runCatching {
                    ensureChannel(appCtx)
                    val mgr = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
                    mgr?.notify(NOTIF_ID, buildNotification(appCtx, title, text, pct))
                }
                return
            }

            runCatching {
                val intent = Intent(appCtx, DownloadForegroundService::class.java).apply {
                    action = ACTION_UPDATE
                    putExtra(EXTRA_TITLE, title)
                    putExtra(EXTRA_TEXT, text)
                    putExtra(EXTRA_PROGRESS, pct)
                }
                ContextCompat.startForegroundService(appCtx, intent)
            }
        }
    }
}
