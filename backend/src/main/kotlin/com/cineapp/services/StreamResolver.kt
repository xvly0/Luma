package com.cineapp.services

import com.cineapp.models.StreamResponse
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.util.concurrent.ConcurrentHashMap

object StreamResolver {
    private val vixIframeRegex = Regex("""src="(https://vixcloud\.cc/embed/[^"]+)"""")
    private val masterUrlRegex = Regex("""masterPlaylist\s*=\s*\{[\s\S]*?url:\s*['"]([^'"]+)['"]""")
    private val paramsBlockRegex = Regex("""masterPlaylist\s*=\s*\{[\s\S]*?params:\s*\{([\s\S]*?)\}""")
    private val kvRegex = Regex("""['"]([^'"]+)['"]\s*:\s*['"]([^'"]*)['"]""")
    private val fhdRegex = Regex("""canPlayFHD\s*=\s*(true|false)""")

    private data class CachedStream(val timestamp: Long, val hlsUrl: String)
    private val streamCache = ConcurrentHashMap<String, CachedStream>()
    private const val STREAM_TTL = 20 * 60_000L

    private fun htmlUnescape(input: String): String =
        input.replace("&amp;", "&").replace("&quot;", "\"")

    private suspend fun resolveVixcloudEmbed(
        vixUrl: String,
        activeBase: String,
        cacheKey: String,
        forceRefresh: Boolean = false
    ): String {
        val now = System.currentTimeMillis()
        if (!forceRefresh) {
            streamCache[cacheKey]?.let {
                if (now - it.timestamp < STREAM_TTL) {
                    return it.hlsUrl
                }
            }
        }

        val vixResp = DomainResolver.httpClient.get(vixUrl) {
            header(HttpHeaders.UserAgent, DomainResolver.USER_AGENT)
            header(HttpHeaders.Referrer, "$activeBase/")
            header(HttpHeaders.AcceptLanguage, "it-IT,it;q=0.9,en-US;q=0.8")
        }
        if (vixResp.status.value != 200) {
            throw IllegalStateException("Errore embed Vixcloud (HTTP ${vixResp.status.value})")
        }
        val vixHtml = vixResp.bodyAsText()

        val plBase = masterUrlRegex.find(vixHtml)?.groupValues?.get(1)
            ?: throw IllegalStateException("masterPlaylist non trovata nell'embed")

        val parsed = URI(plBase)
        val queryMap = linkedMapOf<String, String>()
        parsed.rawQuery?.split("&")?.forEach { pair ->
            val parts = pair.split("=", limit = 2)
            if (parts.isNotEmpty() && parts[0].isNotBlank()) {
                val k = URLDecoder.decode(parts[0], StandardCharsets.UTF_8)
                val v = if (parts.size > 1) URLDecoder.decode(parts[1], StandardCharsets.UTF_8) else ""
                queryMap[k] = v
            }
        }

        paramsBlockRegex.find(vixHtml)?.groupValues?.get(1)?.let { block ->
            kvRegex.findAll(block).forEach { m ->
                val pk = m.groupValues[1]
                val pv = m.groupValues[2]
                if (pv.isNotEmpty()) {
                    queryMap[pk] = pv
                }
            }
        }

        if (fhdRegex.find(vixHtml)?.groupValues?.get(1) == "true") {
            queryMap["h"] = "1"
        }
        queryMap.putIfAbsent("cf", "1")
        queryMap.putIfAbsent("lang", "it")
        queryMap.putIfAbsent("scz", "1")

        val encodedQuery = queryMap.entries.joinToString("&") { (k, v) ->
            "${URLEncoder.encode(k, StandardCharsets.UTF_8)}=${URLEncoder.encode(v, StandardCharsets.UTF_8)}"
        }
        val baseWithoutQuery = "${parsed.scheme}://${parsed.authority}${parsed.rawPath}"
        val finalUrl = "$baseWithoutQuery?$encodedQuery"

        streamCache[cacheKey] = CachedStream(now, finalUrl)
        return finalUrl
    }

    suspend fun resolveHls(titleId: Int, episodeId: Int? = null, forceRefresh: Boolean = false): StreamResponse {
        val cacheKey = "$titleId:${episodeId ?: 0}"
        val now = System.currentTimeMillis()
        if (!forceRefresh) {
            streamCache[cacheKey]?.let {
                if (now - it.timestamp < STREAM_TTL) {
                    return StreamResponse(titleId = titleId, episodeId = episodeId, hlsUrl = it.hlsUrl)
                }
            }
        }

        val iframePath = if (episodeId != null) {
            "/it/iframe/$titleId?episode_id=$episodeId"
        } else {
            "/it/iframe/$titleId"
        }

        val (activeBase, iframeHtml) = DomainResolver.fetchText(iframePath)
        val vixMatch = vixIframeRegex.find(iframeHtml)
            ?: throw IllegalStateException("Player Vixcloud non trovato per questo titolo")
        val vixUrl = htmlUnescape(vixMatch.groupValues[1])

        val finalUrl = resolveVixcloudEmbed(vixUrl, activeBase, cacheKey, forceRefresh)
        return StreamResponse(titleId = titleId, episodeId = episodeId, hlsUrl = finalUrl)
    }

    suspend fun resolvePreviewHls(
        titleId: Int,
        previewEmbedUrl: String,
        forceRefresh: Boolean = false
    ): StreamResponse {
        val cleanUrl = htmlUnescape(previewEmbedUrl).trim()
        val parsed = runCatching { URI(cleanUrl) }.getOrNull()
        val host = parsed?.host?.lowercase() ?: ""
        if (parsed?.scheme != "https" || (!host.endsWith("vixcloud.cc") && !host.contains("vixcloud."))) {
            throw IllegalArgumentException("URL anteprima non valido")
        }
        val activeBase = DomainResolver.ensureActiveDomain()
        val finalUrl = resolveVixcloudEmbed(cleanUrl, activeBase, "preview:$titleId", forceRefresh)
        return StreamResponse(titleId = titleId, episodeId = null, hlsUrl = finalUrl)
    }
}
