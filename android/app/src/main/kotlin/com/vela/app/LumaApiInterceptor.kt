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
            jsonResponse(
                502,
                "Bad Gateway",
                json.encodeToString(ErrorResponse(err.message ?: "Errore interno"))
            )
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
            return okJson(json.encodeToString(CatalogService.search(q, type, genreId, page)))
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

        val segments = path.trimStart('/').split('/')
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
