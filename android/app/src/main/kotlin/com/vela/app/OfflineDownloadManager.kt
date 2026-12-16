package com.vela.app

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import com.cineapp.services.DomainResolver
import com.cineapp.services.StreamResolver
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.sync.withPermit
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.ConnectionPool
import okhttp3.Dispatcher
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.URI
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference
import kotlin.random.Random

@Serializable
data class DownloadItem(
    val key: String,
    val titleId: Int,
    val slug: String = "",
    val titleName: String,
    val type: String = "movie",
    val cover: String = "",
    val year: String = "",
    val seasonNumber: Int? = null,
    val episodeId: Int? = null,
    val episodeNumber: Int? = null,
    val episodeName: String = "",
    val status: String = "queued", // queued | resolving | downloading | completed | error
    val progress: Int = 0, // 0..100
    val bytesDownloaded: Long = 0L,
    val totalSegments: Int = 0,
    val downloadedSegments: Int = 0,
    val createdAt: Long = 0L,
    val error: String = ""
)

@Serializable
data class DownloadListResponse(
    val items: List<DownloadItem>
)

@Serializable
data class DownloadStartResponse(
    val ok: Boolean,
    val item: DownloadItem
)

object OfflineDownloadManager {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true; prettyPrint = false }

    private val items = ConcurrentHashMap<String, DownloadItem>()
    private val activeJobs = ConcurrentHashMap<String, Job>()
    // Sequential Netflix-style queue (1 item at a time) prevents CDN rate-limiting & connection resets
    private val downloadSlots = Semaphore(1)

    // Dedicated OkHttpClient for long-running HLS segment transfers:
    // inherits DoH DNS from DomainResolver, generous readTimeout (60s), NO hard callTimeout cutoff!
    private val downloadClient: OkHttpClient by lazy {
        val disp = Dispatcher().apply {
            maxRequests = 16
            maxRequestsPerHost = 6
        }
        DomainResolver.okHttpClient.newBuilder()
            .dispatcher(disp)
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(60, TimeUnit.SECONDS)
            .writeTimeout(30, TimeUnit.SECONDS)
            .callTimeout(0, TimeUnit.MILLISECONDS)
            .retryOnConnectionFailure(true)
            .connectionPool(ConnectionPool(10, 3, TimeUnit.MINUTES))
            .build()
    }

    @Volatile
    private var initialized = false
    @Volatile
    private var rootDir: File? = null
    @Volatile
    private var appContextRef: Context? = null

    private val keyRegex = Regex("""^[a-z0-9_]+$""")
    private val fileRegex = Regex("""^[a-zA-Z0-9._-]+$""")
    private val uriAttrRegex = Regex("""URI="([^"]+)"""")
    private val bandwidthRegex = Regex("""BANDWIDTH=(\d+)""")
    private val audioGroupRegex = Regex("""AUDIO="([^"]+)"""")
    private val subsGroupRegex = Regex("""SUBTITLES="([^"]+)"""")
    private val mediaTypeRegex = Regex("""TYPE=([A-Z-]+)""")
    private val groupIdRegex = Regex("""GROUP-ID="([^"]+)"""")
    private val langRegex = Regex("""LANGUAGE="([^"]+)"""")
    private val nameRegex = Regex("""NAME="([^"]+)"""")
    private val defaultRegex = Regex("""DEFAULT=(YES|NO)""")

    private const val MAX_ATTEMPTS = 6
    private const val MAX_TOKEN_REFRESHES = 3
    private const val SEGMENT_WORKERS = 4

    private class HttpStatusException(val code: Int, message: String) : IOException(message)

    fun makeKey(titleId: Int, episodeId: Int?): String =
        if (episodeId != null && episodeId > 0) "e_${titleId}_${episodeId}" else "m_${titleId}"

    @Synchronized
    fun ensureInit(context: Context) {
        val appCtx = context.applicationContext
        appContextRef = appCtx
        if (initialized) return
        val dir = File(appCtx.filesDir, "luma_downloads")
        if (!dir.exists()) dir.mkdirs()
        rootDir = dir
        dir.listFiles()?.forEach { sub ->
            if (!sub.isDirectory) return@forEach
            // Remove any stray partial temp files from a prior crash
            sub.listFiles()?.forEach { f ->
                if (f.name.endsWith(".part")) f.delete()
            }
            val metaFile = File(sub, "meta.json")
            if (!metaFile.isFile) {
                sub.deleteRecursively()
                return@forEach
            }
            runCatching {
                val parsed = json.decodeFromString<DownloadItem>(metaFile.readText(Charsets.UTF_8))
                if (parsed.status == "completed" && File(sub, "master.m3u8").isFile) {
                    items[parsed.key] = parsed
                } else if (parsed.status == "error") {
                    // Preserve resumable errored item so user can tap Retry without losing downloaded segments
                    items[parsed.key] = parsed
                } else {
                    // Interrupted mid-flight when process was killed: mark resumable error so user can continue
                    val partialBytes = sub.listFiles()
                        ?.filter { it.isFile && !it.name.endsWith(".json") && !it.name.endsWith(".m3u8") }
                        ?.sumOf { it.length() } ?: 0L
                    if (partialBytes > 0L) {
                        val interrupted = parsed.copy(
                            status = "error",
                            bytesDownloaded = partialBytes,
                            error = "Download interrotto · tocca per riprendere"
                        )
                        items[interrupted.key] = interrupted
                        persistMeta(interrupted)
                    } else {
                        sub.deleteRecursively()
                    }
                }
            }.onFailure {
                sub.deleteRecursively()
            }
        }
        initialized = true
    }

    fun list(context: Context): List<DownloadItem> {
        ensureInit(context)
        return items.values.sortedByDescending { it.createdAt }
    }

    fun getMediaFile(context: Context, key: String, filename: String): File? {
        ensureInit(context)
        if (!keyRegex.matches(key) || !fileRegex.matches(filename) || filename.contains("..")) {
            return null
        }
        val base = rootDir ?: return null
        val f = File(File(base, key), filename)
        return if (f.isFile) f else null
    }

    fun start(
        context: Context,
        titleId: Int,
        slug: String,
        titleName: String,
        type: String,
        cover: String,
        year: String,
        seasonNumber: Int?,
        episodeId: Int?,
        episodeNumber: Int?,
        episodeName: String
    ): DownloadItem {
        ensureInit(context)
        val key = makeKey(titleId, episodeId)
        val existing = items[key]
        if (existing != null && (existing.status == "completed" || existing.status == "downloading" || existing.status == "resolving" || existing.status == "queued")) {
            return existing
        }

        val initial = DownloadItem(
            key = key,
            titleId = titleId,
            slug = slug,
            titleName = titleName.ifBlank { "Titolo #$titleId" },
            type = if (type == "tv") "tv" else "movie",
            cover = cover,
            year = year,
            seasonNumber = seasonNumber,
            episodeId = episodeId,
            episodeNumber = episodeNumber,
            episodeName = episodeName,
            status = "queued",
            progress = existing?.progress?.coerceIn(0, 98) ?: 0,
            bytesDownloaded = existing?.bytesDownloaded ?: 0L,
            totalSegments = existing?.totalSegments ?: 0,
            downloadedSegments = existing?.downloadedSegments ?: 0,
            createdAt = existing?.createdAt?.takeIf { it > 0L } ?: System.currentTimeMillis(),
            error = ""
        )
        items[key] = initial
        persistMeta(initial)
        syncForegroundService(force = true)

        val job = scope.launch {
            downloadSlots.withPermit {
                runDownloadJob(key, initial)
            }
        }
        activeJobs[key] = job
        return initial
    }

    fun cancel(context: Context, key: String): Boolean {
        ensureInit(context)
        if (!keyRegex.matches(key)) return false
        activeJobs.remove(key)?.cancel()
        items.remove(key)
        rootDir?.let { File(it, key).deleteRecursively() }
        syncForegroundService(force = true)
        return true
    }

    fun delete(context: Context, key: String?, titleId: Int?): Boolean {
        ensureInit(context)
        if (!key.isNullOrBlank()) {
            return cancel(context, key)
        }
        if (titleId != null && titleId > 0) {
            val matching = items.values.filter { it.titleId == titleId }.map { it.key }
            matching.forEach { cancel(context, it) }
            return true
        }
        return false
    }

    private fun syncForegroundService(force: Boolean = false) {
        val ctx = appContextRef ?: return
        val active = items.values
            .filter { it.status == "downloading" || it.status == "resolving" || it.status == "queued" }
            .sortedBy { it.createdAt }
        DownloadForegroundService.sync(ctx, active, force = force)
    }

    private fun updateItem(key: String, persist: Boolean = false, transform: (DownloadItem) -> DownloadItem) {
        val current = items[key] ?: return
        val next = transform(current)
        items[key] = next
        if (persist || next.status == "completed" || next.status == "error") {
            persistMeta(next)
        }
        syncForegroundService(force = next.status != "downloading")
    }

    private fun persistMeta(item: DownloadItem) {
        val base = rootDir ?: return
        val dir = File(base, item.key)
        if (!dir.exists()) dir.mkdirs()
        runCatching {
            val tmp = File(dir, "meta.json.part")
            val dst = File(dir, "meta.json")
            tmp.writeText(json.encodeToString(item), Charsets.UTF_8)
            if (!tmp.renameTo(dst)) {
                dst.writeText(json.encodeToString(item), Charsets.UTF_8)
                tmp.delete()
            }
        }
    }

    private fun resolveUrl(baseUrl: String, relative: String): String {
        val trimmed = relative.trim()
        if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) return trimmed
        return URI(baseUrl).resolve(trimmed).toString()
    }

    private fun refererFor(url: String): String {
        return runCatching {
            val u = URI(url)
            val host = u.host?.lowercase().orEmpty()
            if (host.contains("vixcloud")) "${u.scheme}://${u.host}/" else "https://vixcloud.cc/"
        }.getOrDefault("https://vixcloud.cc/")
    }

    private fun isNetworkOnline(): Boolean {
        val ctx = appContextRef ?: return true
        return runCatching {
            val cm = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
                ?: return true
            val net = cm.activeNetwork ?: return false
            val caps = cm.getNetworkCapabilities(net) ?: return false
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        }.getOrDefault(true)
    }

    private suspend fun waitForConnectivity(maxWaitMs: Long = 35_000L) {
        val deadline = System.currentTimeMillis() + maxWaitMs
        while (!isNetworkOnline() && System.currentTimeMillis() < deadline) {
            delay(1_500L)
        }
    }

    private suspend fun httpGetTextWithRetry(url: String, referer: String): String {
        var lastErr: Exception? = null
        val delays = longArrayOf(800L, 1_800L, 3_500L, 6_000L, 10_000L, 15_000L)
        for (attempt in 0 until MAX_ATTEMPTS) {
            try {
                val req = Request.Builder()
                    .url(url)
                    .header("User-Agent", DomainResolver.USER_AGENT)
                    .header("Referer", referer)
                    .header("Accept", "*/*")
                    .build()
                downloadClient.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) {
                        throw HttpStatusException(resp.code, "HTTP ${resp.code} scaricando playlist")
                    }
                    return resp.body?.string() ?: ""
                }
            } catch (ce: CancellationException) {
                throw ce
            } catch (e: HttpStatusException) {
                lastErr = e
                // Don't spin 6 times on auth/expired/not-found errors
                if (e.code == 401 || e.code == 403 || e.code == 404 || e.code == 410) throw e
            } catch (e: Exception) {
                lastErr = e
                if (!isNetworkOnline()) waitForConnectivity()
            }
            if (attempt < MAX_ATTEMPTS - 1) {
                val base = delays[attempt.coerceAtMost(delays.lastIndex)]
                delay(base + Random.nextLong(120L, 450L))
            }
        }
        throw (lastErr ?: IOException("Connessione persa durante il download"))
    }

    private suspend fun downloadFileToDisk(url: String, referer: String, targetFile: File): Long {
        val partFile = File(targetFile.parentFile, "${targetFile.name}.part")
        val req = Request.Builder()
            .url(url)
            .header("User-Agent", DomainResolver.USER_AGENT)
            .header("Referer", referer)
            .header("Accept", "*/*")
            .build()
        val call = downloadClient.newCall(req)
        try {
            call.execute().use { resp ->
                if (!resp.isSuccessful) {
                    throw HttpStatusException(resp.code, "HTTP ${resp.code} scaricando segmento")
                }
                val body = resp.body ?: throw IOException("Risposta vuota dal server")
                var written = 0L
                body.byteStream().use { input ->
                    FileOutputStream(partFile).use { output ->
                        val buf = ByteArray(32 * 1024)
                        while (true) {
                            kotlin.coroutines.coroutineContext.ensureActive()
                            val read = input.read(buf)
                            if (read < 0) break
                            if (read > 0) {
                                output.write(buf, 0, read)
                                written += read
                            }
                        }
                        output.flush()
                    }
                }
                if (written <= 0L) {
                    partFile.delete()
                    throw IOException("Segmento vuoto")
                }
                if (targetFile.exists()) targetFile.delete()
                if (!partFile.renameTo(targetFile)) {
                    partFile.copyTo(targetFile, overwrite = true)
                    partFile.delete()
                }
                return written
            }
        } catch (ce: CancellationException) {
            call.cancel()
            partFile.delete()
            throw ce
        } catch (e: Exception) {
            partFile.delete()
            throw e
        }
    }

    private data class MediaTrackDef(
        val rawLine: String,
        val uri: String,
        val lang: String,
        val name: String,
        val isDefault: Boolean,
        val groupId: String
    )

    private data class PreparedPlaylist(
        val localFilename: String,
        val baseUrl: String,
        val rawLines: List<String>,
        val prefix: String,
        val optional: Boolean = false
    )

    private class DownloadTask(
        val localFilename: String,
        @Volatile var remoteUrl: String,
        val targetFile: File,
        val optional: Boolean
    )

    private data class ResolvedPackage(
        val referer: String,
        val outMasterLines: List<String>,
        val rewrittenPlaylists: List<Pair<String, String>>,
        val tasks: List<DownloadTask>
    )

    private suspend fun resolvePackage(initial: DownloadItem, itemDir: File): ResolvedPackage {
        val stream = StreamResolver.resolveHls(
            titleId = initial.titleId,
            episodeId = initial.episodeId,
            forceRefresh = true
        )
        val masterUrl = stream.hlsUrl
        val referer = refererFor(masterUrl)
        val masterText = httpGetTextWithRetry(masterUrl, referer)
        val masterLines = masterText.lines()

        val playlists = mutableListOf<PreparedPlaylist>()
        val outMasterLines = mutableListOf<String>()

        val isMaster = masterLines.any { it.trim().startsWith("#EXT-X-STREAM-INF") }
        if (!isMaster) {
            playlists.add(PreparedPlaylist("video.m3u8", masterUrl, masterLines, "v"))
            outMasterLines.add("#EXTM3U")
            outMasterLines.add("#EXT-X-VERSION:3")
            outMasterLines.add("#EXT-X-STREAM-INF:BANDWIDTH=4000000")
            outMasterLines.add("video.m3u8")
        } else {
            var bestStreamInf = ""
            var bestStreamUrl = ""
            var bestBw = -1L
            for (i in masterLines.indices) {
                val line = masterLines[i].trim()
                if (line.startsWith("#EXT-X-STREAM-INF")) {
                    val bw = bandwidthRegex.find(line)?.groupValues?.get(1)?.toLongOrNull() ?: 0L
                    var nextUrl = ""
                    for (j in i + 1 until masterLines.size) {
                        val cand = masterLines[j].trim()
                        if (cand.isNotEmpty() && !cand.startsWith("#")) {
                            nextUrl = cand
                            break
                        }
                    }
                    if (nextUrl.isNotEmpty() && bw >= bestBw) {
                        bestBw = bw
                        bestStreamInf = line
                        bestStreamUrl = resolveUrl(masterUrl, nextUrl)
                    }
                }
            }
            if (bestStreamUrl.isEmpty()) {
                throw IllegalStateException("Nessun flusso video trovato nella playlist")
            }

            val targetAudioGroup = audioGroupRegex.find(bestStreamInf)?.groupValues?.get(1) ?: ""
            val targetSubsGroup = subsGroupRegex.find(bestStreamInf)?.groupValues?.get(1) ?: ""

            val audioTracks = mutableListOf<MediaTrackDef>()
            val subTracks = mutableListOf<MediaTrackDef>()
            for (raw in masterLines) {
                val line = raw.trim()
                if (!line.startsWith("#EXT-X-MEDIA:")) continue
                val mType = mediaTypeRegex.find(line)?.groupValues?.get(1) ?: continue
                val uri = uriAttrRegex.find(line)?.groupValues?.get(1) ?: continue
                val groupId = groupIdRegex.find(line)?.groupValues?.get(1) ?: ""
                val lang = (langRegex.find(line)?.groupValues?.get(1) ?: "").lowercase()
                val name = (nameRegex.find(line)?.groupValues?.get(1) ?: "").lowercase()
                val isDef = defaultRegex.find(line)?.groupValues?.get(1) == "YES"
                val def = MediaTrackDef(line, resolveUrl(masterUrl, uri), lang, name, isDef, groupId)
                if (mType == "AUDIO" && (targetAudioGroup.isEmpty() || groupId == targetAudioGroup)) {
                    audioTracks.add(def)
                } else if (mType == "SUBTITLES" && (targetSubsGroup.isEmpty() || groupId == targetSubsGroup)) {
                    subTracks.add(def)
                }
            }

            fun trackScore(t: MediaTrackDef): Int {
                val hay = "${t.lang} ${t.name}"
                return when {
                    hay.contains("it") || hay.contains("ita") -> 0
                    t.isDefault -> 1
                    hay.contains("en") || hay.contains("eng") -> 2
                    else -> 3
                }
            }
            val chosenAudio = audioTracks.sortedBy(::trackScore).take(2)
            val chosenSubs = subTracks.sortedBy(::trackScore).take(3)

            outMasterLines.add("#EXTM3U")
            outMasterLines.add("#EXT-X-VERSION:3")
            outMasterLines.add("#EXT-X-INDEPENDENT-SEGMENTS")

            var keptAudio = 0
            chosenAudio.forEachIndexed { idx, tr ->
                val localPl = "audio_${idx}.m3u8"
                val text = httpGetTextWithRetry(tr.uri, referer)
                playlists.add(PreparedPlaylist(localPl, tr.uri, text.lines(), "a${idx}", optional = false))
                val rewritten = uriAttrRegex.replace(tr.rawLine, """URI="$localPl"""")
                outMasterLines.add(rewritten)
                keptAudio++
            }

            var keptSubs = 0
            chosenSubs.forEachIndexed { idx, tr ->
                runCatching {
                    val localPl = "sub_${idx}.m3u8"
                    val text = httpGetTextWithRetry(tr.uri, referer)
                    playlists.add(PreparedPlaylist(localPl, tr.uri, text.lines(), "s${idx}", optional = true))
                    val rewritten = uriAttrRegex.replace(tr.rawLine, """URI="$localPl"""")
                    outMasterLines.add(rewritten)
                    keptSubs++
                }
            }

            val videoText = httpGetTextWithRetry(bestStreamUrl, referer)
            playlists.add(PreparedPlaylist("video.m3u8", bestStreamUrl, videoText.lines(), "v", optional = false))

            var finalInf = bestStreamInf
            if (keptAudio == 0) {
                finalInf = finalInf.replace(Regex(""",?AUDIO="[^"]+""""), "")
            }
            if (keptSubs == 0) {
                finalInf = finalInf.replace(Regex(""",?SUBTITLES="[^"]+""""), "")
            }
            outMasterLines.add(finalInf)
            outMasterLines.add("video.m3u8")
        }

        val tasks = mutableListOf<DownloadTask>()
        val keyCache = linkedMapOf<String, String>()
        val rewrittenPlaylists = mutableListOf<Pair<String, String>>()

        for (pl in playlists) {
            val outLines = ArrayList<String>(pl.rawLines.size)
            var segIdx = 0
            var mapIdx = 0
            for (raw in pl.rawLines) {
                val line = raw.trim()
                if (line.isEmpty()) continue
                if (line.startsWith("#EXT-X-KEY:") || line.startsWith("#EXT-X-MAP:")) {
                    val match = uriAttrRegex.find(line)
                    if (match != null) {
                        val absUri = resolveUrl(pl.baseUrl, match.groupValues[1])
                        val isKey = line.startsWith("#EXT-X-KEY:")
                        val localName = if (isKey) {
                            keyCache.getOrPut(absUri) {
                                val fname = "key_${keyCache.size}.bin"
                                tasks.add(DownloadTask(fname, absUri, File(itemDir, fname), optional = pl.optional))
                                fname
                            }
                        } else {
                            val fname = "${pl.prefix}_init_${mapIdx++}.mp4"
                            tasks.add(DownloadTask(fname, absUri, File(itemDir, fname), optional = pl.optional))
                            fname
                        }
                        outLines.add(uriAttrRegex.replace(line, """URI="$localName""""))
                    } else {
                        outLines.add(line)
                    }
                    continue
                }
                if (line.startsWith("#")) {
                    outLines.add(line)
                    continue
                }
                val absSeg = resolveUrl(pl.baseUrl, line)
                val ext = when {
                    pl.prefix.startsWith("s") -> "vtt"
                    absSeg.substringBefore('?').endsWith(".m4s", ignoreCase = true) -> "m4s"
                    absSeg.substringBefore('?').endsWith(".mp4", ignoreCase = true) -> "mp4"
                    else -> "ts"
                }
                val fname = "${pl.prefix}_${String.format("%05d", segIdx++)}.$ext"
                tasks.add(DownloadTask(fname, absSeg, File(itemDir, fname), optional = pl.optional))
                outLines.add(fname)
            }
            rewrittenPlaylists.add(pl.localFilename to outLines.joinToString("\n"))
        }

        return ResolvedPackage(referer, outMasterLines, rewrittenPlaylists, tasks)
    }

    private suspend fun runDownloadJob(key: String, initial: DownloadItem) {
        val baseDir = rootDir ?: return
        val itemDir = File(baseDir, key)
        try {
            if (!itemDir.exists()) itemDir.mkdirs()
            // Clean up any leftover .part files while preserving already-completed segments for seamless resume
            itemDir.listFiles()?.forEach { f ->
                if (f.name.endsWith(".part")) f.delete()
            }

            updateItem(key, persist = true) { it.copy(status = "resolving", progress = it.progress.coerceAtLeast(1), error = "") }

            var pkg = resolvePackage(initial, itemDir)
            val tasks = pkg.tasks
            val total = tasks.size.coerceAtLeast(1)

            // Pre-account already-downloaded checkpoint segments on resume
            val doneCount = AtomicInteger(0)
            val totalBytes = AtomicLong(0L)
            val pendingTasks = mutableListOf<DownloadTask>()
            for (t in tasks) {
                if (t.targetFile.isFile && t.targetFile.length() > 0L) {
                    doneCount.incrementAndGet()
                    totalBytes.addAndGet(t.targetFile.length())
                } else {
                    pendingTasks.add(t)
                }
            }

            val startPct = ((doneCount.get() * 98) / total + 1).coerceIn(2, 99)
            updateItem(key, persist = true) {
                it.copy(
                    status = "downloading",
                    progress = startPct,
                    totalSegments = total,
                    downloadedSegments = doneCount.get(),
                    bytesDownloaded = totalBytes.get()
                )
            }

            val cursor = AtomicInteger(0)
            val refreshMutex = Mutex()
            val refreshCount = AtomicInteger(0)
            val currentReferer = AtomicReference(pkg.referer)
            val retryDelays = longArrayOf(800L, 1_800L, 3_500L, 6_000L, 10_000L, 15_000L)

            suspend fun refreshUrlsOnTokenExpiry(expectedRefreshGen: Int) {
                refreshMutex.withLock {
                    if (refreshCount.get() != expectedRefreshGen) return
                    val nextGen = refreshCount.incrementAndGet()
                    if (nextGen > MAX_TOKEN_REFRESHES) {
                        throw IOException("Link video scaduto più volte, riprova")
                    }
                    val fresh = resolvePackage(initial, itemDir)
                    val freshMap = fresh.tasks.associateBy { it.localFilename }
                    for (t in pendingTasks) {
                        freshMap[t.localFilename]?.let { updated ->
                            t.remoteUrl = updated.remoteUrl
                        }
                    }
                    pkg = fresh
                    currentReferer.set(fresh.referer)
                }
            }

            coroutineScope {
                val workerCount = SEGMENT_WORKERS.coerceAtMost(pendingTasks.size.coerceAtLeast(1))
                val workers = List(workerCount) {
                    launch {
                        while (true) {
                            ensureActive()
                            val idx = cursor.getAndIncrement()
                            if (idx >= pendingTasks.size) break
                            val task = pendingTasks[idx]

                            var written = 0L
                            var succeeded = false
                            var lastErr: Exception? = null

                            for (attempt in 0 until MAX_ATTEMPTS) {
                                ensureActive()
                                val genBefore = refreshCount.get()
                                try {
                                    written = downloadFileToDisk(task.remoteUrl, currentReferer.get(), task.targetFile)
                                    succeeded = true
                                    break
                                } catch (ce: CancellationException) {
                                    throw ce
                                } catch (he: HttpStatusException) {
                                    lastErr = he
                                    if (he.code == 401 || he.code == 403 || he.code == 410) {
                                        // Signed Vixcloud token likely expired mid-download -> refresh seamlessly!
                                        if (!task.optional && genBefore < MAX_TOKEN_REFRESHES) {
                                            val refreshed = runCatching { refreshUrlsOnTokenExpiry(genBefore) }.isSuccess
                                            if (!refreshed) {
                                                delay(2_000L)
                                            }
                                            continue
                                        }
                                        if (task.optional) break
                                    } else if (he.code == 404 && task.optional) {
                                        break
                                    } else if (he.code == 429 || he.code == 502 || he.code == 503 || he.code == 504) {
                                        val backoff = (retryDelays[attempt.coerceAtMost(retryDelays.lastIndex)] * 1.4).toLong()
                                        delay(backoff + Random.nextLong(200L, 700L))
                                        continue
                                    }
                                } catch (e: Exception) {
                                    lastErr = e
                                    if (!isNetworkOnline()) {
                                        waitForConnectivity()
                                    }
                                }
                                if (attempt < MAX_ATTEMPTS - 1) {
                                    val base = retryDelays[attempt.coerceAtMost(retryDelays.lastIndex)]
                                    delay(base + Random.nextLong(120L, 500L))
                                }
                            }

                            if (!succeeded) {
                                if (task.optional) {
                                    // Optional subtitle segment missing: write empty WebVTT stub so player never fails
                                    runCatching { task.targetFile.writeText("WEBVTT\n\n", Charsets.UTF_8) }
                                } else {
                                    throw (lastErr ?: IOException("Errore scaricamento segmento"))
                                }
                            }

                            val n = doneCount.incrementAndGet()
                            val b = totalBytes.addAndGet(written)
                            val pct = ((n * 98) / total + 1).coerceIn(2, 99)
                            if (n == total || n % 2 == 0) {
                                updateItem(key, persist = (n % 25 == 0)) {
                                    it.copy(
                                        progress = pct,
                                        downloadedSegments = n,
                                        bytesDownloaded = b
                                    )
                                }
                            }
                        }
                    }
                }
                workers.forEach { it.join() }
            }

            // Write local media playlists & master.m3u8 last so completion is atomic
            for ((name, content) in pkg.rewrittenPlaylists) {
                File(itemDir, name).writeText(content, Charsets.UTF_8)
            }
            File(itemDir, "master.m3u8").writeText(pkg.outMasterLines.joinToString("\n"), Charsets.UTF_8)

            updateItem(key, persist = true) {
                it.copy(
                    status = "completed",
                    progress = 100,
                    downloadedSegments = total,
                    totalSegments = total,
                    bytesDownloaded = totalBytes.get(),
                    error = ""
                )
            }
        } catch (ce: CancellationException) {
            itemDir.deleteRecursively()
            throw ce
        } catch (err: Exception) {
            // Clean up any partial .part temp files, but KEEP completed segments on disk for instant resume!
            itemDir.listFiles()?.forEach { f ->
                if (f.name.endsWith(".part")) f.delete()
            }
            val friendly = when {
                !isNetworkOnline() -> "Connessione assente · tocca per riprendere"
                err is HttpStatusException -> "Errore server (HTTP ${err.code}) · riprova"
                err.message?.contains("timeout", ignoreCase = true) == true -> "Connessione lenta o interrotta · riprova"
                else -> err.message?.take(120) ?: "Download interrotto · riprova"
            }
            updateItem(key, persist = true) {
                it.copy(
                    status = "error",
                    error = friendly
                )
            }
        } finally {
            activeJobs.remove(key)
            syncForegroundService(force = true)
        }
    }
}
