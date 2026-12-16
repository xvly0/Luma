package com.vela.app

import android.content.Context
import android.net.Uri
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import com.cineapp.models.ErrorResponse
import com.cineapp.models.HealthResponse
import com.cineapp.services.CatalogService
import com.cineapp.services.DomainResolver
import com.cineapp.services.StreamResolver
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.Request
import java.io.ByteArrayInputStream

object LumaApiInterceptor {
    const val APP_HOST = "appassets.androidplatform.net"
    const val APP_ORIGIN = "https://$APP_HOST"

    private val json = Json {
        prettyPrint = false
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    fun handle(appContext: Context, request: WebResourceRequest): WebResourceResponse {
        val url = request.url
        val path = url.path.orEmpty().trimEnd('/')
        val method = request.method.uppercase()

        if (method == "OPTIONS") {
            return response(204, "No Content", "")
        }

        return try {
            runBlocking(Dispatchers.IO) {
                dispatch(appContext, path, url, method)
            }
        } catch (err: Exception) {
            val detail = err.message?.takeIf { it.isNotBlank() }
                ?: err.cause?.message?.takeIf { it.isNotBlank() }
                ?: "Connessione al catalogo non riuscita (${err.javaClass.simpleName})"
            jsonResponse(
                502,
                "Bad Gateway",
                json.encodeToString(ErrorResponse(detail))
            )
        }
    }

    fun proxyMediaViaDoh(request: WebResourceRequest): WebResourceResponse? {
        val urlStr = request.url?.toString() ?: return null
        val method = request.method.uppercase()
        if (method == "OPTIONS") {
            return WebResourceResponse(
                "text/plain",
                "utf-8",
                204,
                "No Content",
                mapOf(
                    "Access-Control-Allow-Origin" to "*",
                    "Access-Control-Allow-Methods" to "GET, HEAD, OPTIONS",
                    "Access-Control-Allow-Headers" to "Range, Content-Type, Accept, Origin"
                ),
                ByteArrayInputStream(ByteArray(0))
            )
        }
        if (method != "GET" && method != "HEAD") return null

        return try {
            val reqBuilder = Request.Builder()
                .url(urlStr)
                .header("User-Agent", DomainResolver.USER_AGENT)

            val headers = request.requestHeaders ?: emptyMap()
            headers.entries.forEach { (k, v) ->
                if (k.equals("Range", ignoreCase = true) || k.equals("Accept", ignoreCase = true)) {
                    reqBuilder.header(k, v)
                }
            }
            val host = request.url.host.orEmpty().lowercase()
            if (host.contains("vixcloud") || host.contains("scws-content")) {
                reqBuilder.header("Referer", "https://vixcloud.co/")
            } else {
                reqBuilder.header("Referer", "${DomainResolver.currentDomain()}/")
            }

            if (method == "HEAD") reqBuilder.head() else reqBuilder.get()

            val resp = DomainResolver.okHttpClient.newCall(reqBuilder.build()).execute()
            val body = resp.body
            val rawCt = resp.header("Content-Type") ?: "application/octet-stream"
            val mime = rawCt.substringBefore(';').trim().ifEmpty { "application/octet-stream" }
            val charset = rawCt.substringAfter("charset=", "").substringBefore(';').trim().ifEmpty { null }
            val respHeaders = LinkedHashMap<String, String>()
            respHeaders["Access-Control-Allow-Origin"] = "*"
            respHeaders["Access-Control-Expose-Headers"] = "Content-Length, Content-Range, Accept-Ranges"
            resp.header("Accept-Ranges")?.let { respHeaders["Accept-Ranges"] = it }
            resp.header("Content-Range")?.let { respHeaders["Content-Range"] = it }
            resp.header("Content-Length")?.let { respHeaders["Content-Length"] = it }
            resp.header("Cache-Control")?.let { respHeaders["Cache-Control"] = it }

            val reason = resp.message.ifBlank { if (resp.code in 200..299) "OK" else "Error" }
            WebResourceResponse(
                mime,
                charset,
                resp.code,
                reason,
                respHeaders,
                body?.byteStream() ?: ByteArrayInputStream(ByteArray(0))
            )
        } catch (_: Exception) {
            null
        }
    }

    private suspend fun dispatch(
        appContext: Context,
        path: String,
        url: Uri,
        method: String
    ): WebResourceResponse {
        if (path == "/api/health") {
            val domain = DomainResolver.ensureActiveDomain()
            return okJson(
                json.encodeToString(
                    HealthResponse(
                        status = "ok",
                        activeDomain = domain,
                        cdnUrl = DomainResolver.currentCdnUrl()
                    )
                )
            )
        }

        if (path == "/api/home") {
            val filter = url.getQueryParameter("filter") ?: "all"
            return okJson(json.encodeToString(CatalogService.getHome(filter)))
        }

        if (path == "/api/genres") {
            return okJson(json.encodeToString(CatalogService.getGenres()))
        }

        if (path == "/api/search") {
            val q = url.getQueryParameter("q") ?: ""
            val type = url.getQueryParameter("type") ?: "all"
            val genreId = url.getQueryParameter("genre")?.toIntOrNull()
            val page = url.getQueryParameter("page")?.toIntOrNull() ?: 1
            val sort = url.getQueryParameter("sort") ?: "views"
            return okJson(json.encodeToString(CatalogService.search(q, type, genreId, page, sort)))
        }

        if (path == "/api/update/status") {
            return okJson(json.encodeToString(VelaUpdater.getInstance(appContext).status()))
        }
        if (path == "/api/update/check" && method == "POST") {
            val manual = url.getQueryParameter("manual").let { it == "1" || it == "true" }
            val updater = VelaUpdater.getInstance(appContext)
            updater.checkAsync(manual)
            return okJson(json.encodeToString(updater.status()))
        }
        if (path == "/api/update/install" && method == "POST") {
            val updater = VelaUpdater.getInstance(appContext)
            updater.installAsync()
            return okJson(json.encodeToString(updater.status()))
        }
        if (path == "/api/update/dismiss" && method == "POST") {
            val updater = VelaUpdater.getInstance(appContext)
            updater.dismiss()
            return okJson(json.encodeToString(updater.status()))
        }

        // ==================== OFFLINE DOWNLOADS API ====================
        if (path == "/api/downloads" && method == "GET") {
            return okJson(json.encodeToString(DownloadListResponse(OfflineDownloadManager.list(appContext))))
        }
        if (path == "/api/downloads/start" && method == "POST") {
            val titleId = url.getQueryParameter("titleId")?.toIntOrNull()
                ?: return jsonResponse(400, "Bad Request", json.encodeToString(ErrorResponse("titleId non valido")))
            val item = OfflineDownloadManager.start(
                context = appContext,
                titleId = titleId,
                slug = url.getQueryParameter("slug").orEmpty(),
                titleName = url.getQueryParameter("titleName").orEmpty(),
                type = url.getQueryParameter("type") ?: "movie",
                cover = url.getQueryParameter("cover").orEmpty(),
                year = url.getQueryParameter("year").orEmpty(),
                seasonNumber = url.getQueryParameter("seasonNumber")?.toIntOrNull(),
                episodeId = url.getQueryParameter("episodeId")?.toIntOrNull(),
                episodeNumber = url.getQueryParameter("episodeNumber")?.toIntOrNull(),
                episodeName = url.getQueryParameter("episodeName").orEmpty()
            )
            return okJson(json.encodeToString(DownloadStartResponse(ok = true, item = item)))
        }
        if (path == "/api/downloads/cancel" && method == "POST") {
            val key = url.getQueryParameter("key").orEmpty()
            OfflineDownloadManager.cancel(appContext, key)
            return okJson(json.encodeToString(DownloadListResponse(OfflineDownloadManager.list(appContext))))
        }
        if (path == "/api/downloads/delete" && method == "POST") {
            val key = url.getQueryParameter("key")
            val titleId = url.getQueryParameter("titleId")?.toIntOrNull()
            OfflineDownloadManager.delete(appContext, key, titleId)
            return okJson(json.encodeToString(DownloadListResponse(OfflineDownloadManager.list(appContext))))
        }

        val segments = path.trimStart('/').split('/')
        // /api/downloads/media/{key}/{filename}
        if (segments.size == 5 && segments[0] == "api" && segments[1] == "downloads" && segments[2] == "media") {
            val f = OfflineDownloadManager.getMediaFile(appContext, segments[3], segments[4])
                ?: return jsonResponse(404, "Not Found", json.encodeToString(ErrorResponse("File offline non trovato")))
            val lower = f.name.lowercase()
            val mime = when {
                lower.endsWith(".m3u8") -> "application/vnd.apple.mpegurl"
                lower.endsWith(".ts") -> "video/mp2t"
                lower.endsWith(".mp4") || lower.endsWith(".m4s") -> "video/mp4"
                lower.endsWith(".vtt") -> "text/vtt"
                else -> "application/octet-stream"
            }
            val totalLen = f.length()
            val charset = if (mime.startsWith("text/") || mime.contains("mpegurl")) "utf-8" else null
            val headers = LinkedHashMap<String, String>()
            headers["Cache-Control"] = "no-store"
            headers["Access-Control-Allow-Origin"] = "*"
            headers["Access-Control-Expose-Headers"] = "Content-Length, Content-Range, Accept-Ranges"
            headers["Accept-Ranges"] = "bytes"
            headers["Content-Length"] = totalLen.toString()
            return WebResourceResponse(
                mime,
                charset,
                200,
                "OK",
                headers,
                f.inputStream()
            )
        }
        // ["api", "title", "{id}", ... ]
        if (segments.size >= 3 && segments[0] == "api" && segments[1] == "title") {
            val id = segments[2].toIntOrNull()
                ?: return jsonResponse(400, "Bad Request", json.encodeToString(ErrorResponse("ID titolo non valido")))

            // /api/title/{id}/{slug}/season/{seasonNumber}
            if (segments.size == 6 && segments[4] == "season") {
                val slug = Uri.decode(segments[3])
                val seasonNumber = segments[5].toIntOrNull()
                    ?: return jsonResponse(400, "Bad Request", json.encodeToString(ErrorResponse("Parametri stagione non validi")))
                return okJson(json.encodeToString(CatalogService.getSeasonEpisodes(id, slug, seasonNumber)))
            }

            // /api/title/{id} or /api/title/{id}/{slug}
            val slug = if (segments.size >= 4) Uri.decode(segments[3]) else ""
            return okJson(json.encodeToString(CatalogService.getTitleDetail(id, slug)))
        }

        // /api/stream/{id}
        if (segments.size == 3 && segments[0] == "api" && segments[1] == "stream") {
            val id = segments[2].toIntOrNull()
                ?: return jsonResponse(400, "Bad Request", json.encodeToString(ErrorResponse("ID titolo non valido")))
            val episodeId = url.getQueryParameter("episodeId")?.toIntOrNull()
            val refresh = url.getQueryParameter("refresh") == "1"
            return okJson(json.encodeToString(StreamResolver.resolveHls(id, episodeId, forceRefresh = refresh)))
        }

        // /api/preview/{id} or /api/preview/{id}/{slug}
        if (segments.size in 3..4 && segments[0] == "api" && segments[1] == "preview") {
            val id = segments[2].toIntOrNull()
                ?: return jsonResponse(400, "Bad Request", json.encodeToString(ErrorResponse("ID titolo non valido")))
            val slug = if (segments.size == 4) Uri.decode(segments[3]) else ""
            val refresh = url.getQueryParameter("refresh") == "1"
            val embedUrl = CatalogService.getPreviewEmbedUrl(id, slug, forceRefresh = refresh)
            if (embedUrl.isNullOrBlank()) {
                return jsonResponse(404, "Not Found", json.encodeToString(ErrorResponse("Anteprima non disponibile")))
            }
            return okJson(json.encodeToString(StreamResolver.resolvePreviewHls(id, embedUrl, forceRefresh = refresh)))
        }

        return jsonResponse(404, "Not Found", json.encodeToString(ErrorResponse("Endpoint non trovato")))
    }

    private fun okJson(body: String): WebResourceResponse = jsonResponse(200, "OK", body)

    private fun jsonResponse(status: Int, reason: String, body: String): WebResourceResponse {
        return response(status, reason, body, "application/json")
    }

    private fun response(
        status: Int,
        reason: String,
        body: String,
        mime: String = "text/plain"
    ): WebResourceResponse {
        val bytes = body.toByteArray(Charsets.UTF_8)
        val headers = mapOf(
            "Cache-Control" to "no-store",
            "Access-Control-Allow-Origin" to APP_ORIGIN,
            "Access-Control-Allow-Methods" to "GET, POST, OPTIONS",
            "Access-Control-Allow-Headers" to "Content-Type"
        )
        return WebResourceResponse(
            mime,
            "utf-8",
            status,
            reason,
            headers,
            ByteArrayInputStream(bytes)
        )
    }
}
