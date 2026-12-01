package com.vela.app

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

@Serializable
data class UpdateStatusPayload(
    val supported: Boolean = true,
    val platform: String = "android",
    val repo: String = VelaUpdater.REPO,
    val installedVersion: String = "",
    val state: String = "idle",
    val manual: Boolean = false,
    val version: String? = null,
    val bytes: Long = 0L,
    val notes: String = "",
    val progress: Double? = null,
    val reason: String? = null
)

class VelaUpdater private constructor(context: Context) {

    private val app = context.applicationContext
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    private data class ReleaseAsset(
        val version: String,
        val url: String,
        val bytes: Long,
        val notes: String
    )

    @Volatile private var stateName: String = "idle"
    @Volatile private var lastManual: Boolean = false
    @Volatile private var available: ReleaseAsset? = null
    @Volatile private var progressVal: Double? = null
    @Volatile private var failReason: String? = null

    private val installedVer: String by lazy {
        try {
            val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                app.packageManager.getPackageInfo(
                    app.packageName,
                    PackageManager.PackageInfoFlags.of(0)
                )
            } else {
                @Suppress("DEPRECATION")
                app.packageManager.getPackageInfo(app.packageName, 0)
            }
            info.versionName.orEmpty()
        } catch (_: Exception) {
            ""
        }
    }

    fun status(): UpdateStatusPayload {
        val avail = available
        return UpdateStatusPayload(
            supported = true,
            platform = "android",
            repo = REPO,
            installedVersion = installedVer,
            state = stateName,
            manual = lastManual,
            version = avail?.version,
            bytes = avail?.bytes ?: 0L,
            notes = avail?.notes.orEmpty(),
            progress = progressVal,
            reason = failReason
        )
    }

    fun canInstall(): Boolean {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.O ||
            app.packageManager.canRequestPackageInstalls()
    }

    fun permissionIntent(): Intent {
        return Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES)
            .setData(Uri.parse("package:${app.packageName}"))
    }

    fun checkAsync(manual: Boolean = false) {
        if (stateName in setOf("checking", "downloading", "installing")) return
        stateName = "checking"
        lastManual = manual
        failReason = null
        progressVal = null

        scope.launch {
            val release = runCatching { fetchLatestRelease() }.getOrElse { err ->
                stateName = "failed"
                failReason = err.message ?: "Errore di rete"
                return@launch
            }
            if (release == null || !isNewer(release.version, installedVer)) {
                stateName = "up_to_date"
                failReason = null
                return@launch
            }
            available = release
            stateName = "available"
            failReason = null
        }
    }

    fun installAsync(): Boolean {
        if (stateName in setOf("downloading", "installing")) return true
        val target = available ?: return false
        if (!canInstall()) {
            stateName = "failed"
            failReason = REASON_PERMISSION
            return false
        }

        stateName = "downloading"
        progressVal = 0.0
        failReason = null

        scope.launch {
            val apk = runCatching { downloadApk(target) }.getOrElse { err ->
                stateName = "failed"
                progressVal = null
                failReason = err.message ?: "Download fallito"
                return@launch
            }
            runCatching { commitPackageInstaller(apk) }
                .onSuccess {
                    stateName = "installing"
                    progressVal = 1.0
                }
                .onFailure { err ->
                    apk.delete()
                    stateName = "failed"
                    progressVal = null
                    failReason = err.message ?: "Installazione fallita"
                }
        }
        return true
    }

    fun dismiss() {
        if (stateName in setOf("downloading", "installing")) return
        stateName = "idle"
        lastManual = false
        failReason = null
    }

    fun installAbandoned() {
        if (stateName != "installing") return
        stateName = if (available != null) "available" else "idle"
        progressVal = null
    }

    private fun openFollowingRedirects(rawUrl: String, acceptJson: Boolean): HttpURLConnection {
        var current = rawUrl
        repeat(6) {
            val conn = (URL(current).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = 15_000
                readTimeout = 60_000
                setRequestProperty("User-Agent", "Luma-Android/$installedVer")
                if (acceptJson) {
                    setRequestProperty("Accept", "application/vnd.github+json")
                }
            }
            val code = conn.responseCode
            if (code in setOf(301, 302, 303, 307, 308)) {
                val loc = conn.getHeaderField("Location")
                conn.disconnect()
                if (loc.isNullOrBlank()) error("Redirect senza Location")
                current = URL(URL(current), loc).toString()
            } else {
                return conn
            }
        }
        error("Troppi redirect")
    }

    private fun fetchLatestRelease(): ReleaseAsset? {
        val latestConn = openFollowingRedirects(
            "https://api.github.com/repos/$REPO/releases/latest",
            acceptJson = true
        )
        try {
            val code = latestConn.responseCode
            if (code in 200..299) {
                val raw = latestConn.inputStream.bufferedReader().use { it.readText() }
                val obj = runCatching { json.parseToJsonElement(raw).jsonObject }.getOrNull()
                if (obj != null) {
                    parseRelease(obj)?.let { return it }
                }
            } else if (code != 404) {
                error("GitHub HTTP $code")
            }
        } finally {
            latestConn.disconnect()
        }

        val listConn = openFollowingRedirects(
            "https://api.github.com/repos/$REPO/releases?per_page=8",
            acceptJson = true
        )
        try {
            val code = listConn.responseCode
            if (code == 404) return null
            if (code !in 200..299) error("GitHub HTTP $code")
            val raw = listConn.inputStream.bufferedReader().use { it.readText() }
            val arr = runCatching { json.parseToJsonElement(raw).jsonArray }.getOrNull() ?: return null
            for (el in arr) {
                val obj = el as? JsonObject ?: continue
                if (obj["draft"]?.jsonPrimitive?.booleanOrNull == true) continue
                parseRelease(obj)?.let { return it }
            }
        } finally {
            listConn.disconnect()
        }
        return null
    }

    private fun parseRelease(obj: JsonObject): ReleaseAsset? {
        val tag = obj["tag_name"]?.jsonPrimitive?.contentOrNull
            ?.trim()
            ?.removePrefix("v")
            ?.removePrefix("V")
            .orEmpty()
        if (tag.isEmpty()) return null

        val assets = obj["assets"] as? JsonArray ?: return null
        val apks = assets.mapNotNull { it as? JsonObject }
            .filter { it["name"]?.jsonPrimitive?.contentOrNull?.endsWith(".apk", ignoreCase = true) == true }
        if (apks.isEmpty()) return null

        val picked = Build.SUPPORTED_ABIS.firstNotNullOfOrNull { abi ->
            apks.firstOrNull { it["name"]?.jsonPrimitive?.contentOrNull?.contains(abi, ignoreCase = true) == true }
        }
            ?: apks.firstOrNull { it["name"]?.jsonPrimitive?.contentOrNull.equals("Luma.apk", ignoreCase = true) }
            ?: apks.firstOrNull { it["name"]?.jsonPrimitive?.contentOrNull?.contains("android", ignoreCase = true) == true }
            ?: apks.firstOrNull()
            ?: return null

        val url = picked["browser_download_url"]?.jsonPrimitive?.contentOrNull.orEmpty()
        if (url.isEmpty()) return null
        val size = picked["size"]?.jsonPrimitive?.longOrNull ?: 0L
        val notes = obj["body"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
        return ReleaseAsset(tag, url, size, notes)
    }

    private fun downloadApk(asset: ReleaseAsset): File {
        val target = File(app.cacheDir, "vela-update.apk")
        target.delete()

        val conn = openFollowingRedirects(asset.url, acceptJson = false)
        try {
            val code = conn.responseCode
            if (code !in 200..299) error("Download fallito (HTTP $code)")
            val total = conn.contentLengthLong.takeIf { it > 0 } ?: asset.bytes
            var written = 0L
            var lastPct = -1

            conn.inputStream.use { input ->
                target.outputStream().use { output ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        output.write(buf, 0, n)
                        written += n
                        if (total > 0) {
                            val p = (written.toDouble() / total.toDouble()).coerceIn(0.0, 1.0)
                            val pct = (p * 100.0).toInt()
                            if (pct != lastPct) {
                                lastPct = pct
                                progressVal = p
                            }
                        }
                    }
                }
            }
        } finally {
            conn.disconnect()
        }
        return target
    }

    private fun commitPackageInstaller(apk: File) {
        val installer = app.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
        val sessionId = installer.createSession(params)
        installer.openSession(sessionId).use { session ->
            session.openWrite("vela-update", 0, apk.length()).use { out ->
                apk.inputStream().use { it.copyTo(out) }
                session.fsync(out)
            }
            val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
            } else {
                PendingIntent.FLAG_UPDATE_CURRENT
            }
            val callback = PendingIntent.getBroadcast(
                app,
                0,
                Intent(app, VelaInstallReceiver::class.java).setPackage(app.packageName),
                flags
            )
            session.commit(callback.intentSender)
        }
        apk.delete()
    }

    companion object {
        const val REPO = "xvly0/Luma"
        const val REASON_PERMISSION = "permission"

        @Volatile
        private var instance: VelaUpdater? = null

        fun getInstance(context: Context): VelaUpdater {
            return instance ?: synchronized(this) {
                instance ?: VelaUpdater(context).also { instance = it }
            }
        }

        fun isNewer(candidate: String, installed: String): Boolean {
            val cleanCand = candidate.trim().removePrefix("v").removePrefix("V")
            val cleanInst = installed.trim().removePrefix("v").removePrefix("V")
            if (cleanCand.isEmpty()) return false
            if (cleanInst.isEmpty()) return true

            val cBase = cleanCand.split('-', limit = 2)[0]
            val iBase = cleanInst.split('-', limit = 2)[0]
            val left = cBase.split('.').map { it.takeWhile(Char::isDigit).toIntOrNull() ?: 0 }
            val right = iBase.split('.').map { it.takeWhile(Char::isDigit).toIntOrNull() ?: 0 }
            for (idx in 0 until maxOf(left.size, right.size)) {
                val l = left.getOrElse(idx) { 0 }
                val r = right.getOrElse(idx) { 0 }
                if (l != r) return l > r
            }
            return false
        }
    }
}
