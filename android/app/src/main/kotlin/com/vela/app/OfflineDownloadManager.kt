package com.vela.app

import android.content.Context
import com.cineapp.services.DomainResolver
import com.cineapp.services.StreamResolver
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.Request
import java.io.File
import java.net.URI
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong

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
    private val downloadSlots = Semaphore(2) // Up to 2 episodes/movies downloading concurrently

    @Volatile
    private var initialized = false
    @Volatile
    private var rootDir: File? = null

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

    fun makeKey(titleId: Int, episodeId: Int?): String =
        if (episodeId != null && episodeId > 0) "e_${titleId}_${episodeId}" else "m_${titleId}"

    @Synchronized
    fun ensureInit(context: Context) {
        if (initialized) return
        val dir = File(context.applicationContext.filesDir, "luma_downloads")
        if (!dir.exists()) dir.mkdirs()
        rootDir = dir
        dir.listFiles()?.forEach { sub ->
            if (!sub.isDirectory) return@forEach
            val metaFile = File(sub, "meta.json")
            if (!metaFile.isFile) return@forEach
            runCatching {
                val parsed = json.decodeFromString<DownloadItem>(metaFile.readText(Charsets.UTF_8))
                if (parsed.status == "completed" && File(sub, "master.m3u8").isFile) {
                    items[parsed.key] = parsed
                } else {
                    // Clean up interrupted partial download from previous session
                    sub.deleteRecursively()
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
            progress = 0,
            bytesDownloaded = 0L,
            totalSegments = 0,
            downloadedSegments = 0,
            createdAt = System.currentTimeMillis(),
            error = ""
        )
        items[key] = initial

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

    private fun updateItem(key: String, transform: (DownloadItem) -> DownloadItem) {
        val current = items[key] ?: return
        val next = transform(current)
        items[key] = next
        if (next.status == "completed") {
            persistMeta(next)
        }
    }

    private fun persistMeta(item: DownloadItem) {
        val base = rootDir ?: return
        val dir = File(base, item.key)
        if (!dir.exists()) dir.mkdirs()
        runCatching {
            File(dir, "meta.json").writeText(json.encodeToString(item), Charsets.UTF_8)
        }
    }

    private fun resolveUrl(baseUrl: String, relative: String): String {
        val trimmed = relative.trim()
        if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) return trimmed
        return URI(baseUrl).resolve(trimmed).toString()
    }

    private fun httpGetBytes(url: String, referer: String = "https://vixcloud.co/"): ByteArray {
        val req = Request.Builder()
            .url(url)
            .header("User-Agent", DomainResolver.USER_AGENT)
            .header("Referer", referer)
            .header("Accept", "*/*")
            .build()
        DomainResolver.okHttpClient.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) {
                throw IllegalStateException("HTTP ${resp.code} scaricando risorsa")
            }
            return resp.body?.bytes() ?: ByteArray(0)
        }
    }

    private fun httpGetText(url: String, referer: String = "https://vixcloud.co/"): String =
        httpGetBytes(url, referer).toString(Charsets.UTF_8)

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
        val prefix: String
    )

    private data class DownloadTask(
        val remoteUrl: String,
        val targetFile: File
    )

    private suspend fun runDownloadJob(key: String, initial: DownloadItem) {
        val baseDir = rootDir ?: return
        val itemDir = File(baseDir, key)
        try {
            if (itemDir.exists()) itemDir.deleteRecursively()
            itemDir.mkdirs()

            updateItem(key) { it.copy(status = "resolving", progress = 1, error = "") }

            val stream = StreamResolver.resolveHls(
                titleId = initial.titleId,
                episodeId = initial.episodeId,
                forceRefresh = true
            )
            val masterUrl = stream.hlsUrl
            val masterText = httpGetText(masterUrl)
            val masterLines = masterText.lines()

            val playlists = mutableListOf<PreparedPlaylist>()
            val outMasterLines = mutableListOf<String>()

            val isMaster = masterLines.any { it.startsWith("#EXT-X-STREAM-INF") }
            if (!isMaster) {
                // Single media playlist directly
                playlists.add(PreparedPlaylist("video.m3u8", masterUrl, masterLines, "v"))
                outMasterLines.add("#EXTM3U")
                outMasterLines.add("#EXT-X-VERSION:3")
                outMasterLines.add("#EXT-X-STREAM-INF:BANDWIDTH=4000000")
                outMasterLines.add("video.m3u8")
            } else {
                // Pick highest bandwidth video variant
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

                // Prioritize Italian + English/default audio (keep up to 2 tracks to save phone storage)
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

                chosenAudio.forEachIndexed { idx, tr ->
                    val localPl = "audio_${idx}.m3u8"
                    val text = httpGetText(tr.uri)
                    playlists.add(PreparedPlaylist(localPl, tr.uri, text.lines(), "a${idx}"))
                    val rewritten = uriAttrRegex.replace(tr.rawLine, """URI="$localPl"""")
                    outMasterLines.add(rewritten)
                }

                chosenSubs.forEachIndexed { idx, tr ->
                    val localPl = "sub_${idx}.m3u8"
                    val text = httpGetText(tr.uri)
                    playlists.add(PreparedPlaylist(localPl, tr.uri, text.lines(), "s${idx}"))
                    val rewritten = uriAttrRegex.replace(tr.rawLine, """URI="$localPl"""")
                    outMasterLines.add(rewritten)
                }

                val videoText = httpGetText(bestStreamUrl)
                playlists.add(PreparedPlaylist("video.m3u8", bestStreamUrl, videoText.lines(), "v"))

                var finalInf = bestStreamInf
                if (chosenAudio.isEmpty()) {
                    finalInf = finalInf.replace(Regex(""",?AUDIO="[^"]+""""), "")
                }
                if (chosenSubs.isEmpty()) {
                    finalInf = finalInf.replace(Regex(""",?SUBTITLES="[^"]+""""), "")
                }
                outMasterLines.add(finalInf)
                outMasterLines.add("video.m3u8")
            }

            // Build all segment / key / map download tasks and rewritten local playlists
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
                                    tasks.add(DownloadTask(absUri, File(itemDir, fname)))
                                    fname
                                }
                            } else {
                                val fname = "${pl.prefix}_init_${mapIdx++}.mp4"
                                tasks.add(DownloadTask(absUri, File(itemDir, fname)))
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
                    tasks.add(DownloadTask(absSeg, File(itemDir, fname)))
                    outLines.add(fname)
                }
                rewrittenPlaylists.add(pl.localFilename to outLines.joinToString("\n"))
            }

            val total = tasks.size.coerceAtLeast(1)
            updateItem(key) {
                it.copy(
                    status = "downloading",
                    progress = 2,
                    totalSegments = total,
                    downloadedSegments = 0
                )
            }

            val doneCount = AtomicInteger(0)
            val totalBytes = AtomicLong(0L)
            val segSem = Semaphore(6)

            coroutineScope {
                tasks.map { task ->
                    async {
                        segSem.withPermit {
                            ensureActive()
                            var bytes: ByteArray? = null
                            var lastErr: Exception? = null
                            for (attempt in 0 until 3) {
                                ensureActive()
                                try {
                                    bytes = httpGetBytes(task.remoteUrl)
                                    break
                                } catch (e: CancellationException) {
                                    throw e
                                } catch (e: Exception) {
                                    lastErr = e
                                }
                            }
                            val data = bytes ?: throw (lastErr ?: IllegalStateException("Errore segmento"))
                            task.targetFile.writeBytes(data)
                            val n = doneCount.incrementAndGet()
                            val b = totalBytes.addAndGet(data.size.toLong())
                            val pct = ((n * 98) / total + 1).coerceIn(2, 99)
                            if (n == total || n % 2 == 0) {
                                updateItem(key) {
                                    it.copy(
                                        progress = pct,
                                        downloadedSegments = n,
                                        bytesDownloaded = b
                                    )
                                }
                            }
                        }
                    }
                }.awaitAll()
            }

            // Write local media playlists & master.m3u8 last so completion is atomic
            for ((name, content) in rewrittenPlaylists) {
                File(itemDir, name).writeText(content, Charsets.UTF_8)
            }
            File(itemDir, "master.m3u8").writeText(outMasterLines.joinToString("\n"), Charsets.UTF_8)

            updateItem(key) {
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
            itemDir.deleteRecursively()
            updateItem(key) {
                it.copy(
                    status = "error",
                    error = err.message?.take(140) ?: "Download non riuscito"
                )
            }
        } finally {
            activeJobs.remove(key)
        }
    }
}
