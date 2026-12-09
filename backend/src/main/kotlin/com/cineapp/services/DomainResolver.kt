package com.cineapp.services

import io.ktor.client.*
import io.ktor.client.engine.cio.*
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.net.URI

object DomainResolver {
    const val USER_AGENT =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"

    private val seedDomains = listOfNotNull(
        System.getenv("SC_BASE_URL")?.trimEnd('/'),
        "https://streamingcommunityz.place",
        "https://streamingcommunityz.nexus",
        "https://streamingcommunityz.org",
        "https://streamingcommunityz.mov",
        "https://streamingcommunityz.dad",
        "https://streamingcommunityz.boo"
    ).distinct()

    val httpClient = HttpClient(CIO) {
        followRedirects = true
        expectSuccess = false
        engine {
            requestTimeout = 15_000
            endpoint {
                connectTimeout = 8_000
                socketTimeout = 15_000
                maxConnectionsPerRoute = 32
                pipelineMaxSize = 16
            }
        }
    }

    private val mutex = Mutex()
    @Volatile
    private var activeDomain: String = seedDomains.first()
    @Volatile
    private var activeCdnUrl: String = activeDomain.replace("://", "://cdn.")
    @Volatile
    private var lastVerifiedAt: Long = 0L

    fun currentDomain(): String = activeDomain
    fun currentCdnUrl(): String = activeCdnUrl

    fun updateCdnUrl(cdn: String?) {
        if (!cdn.isNullOrBlank()) {
            activeCdnUrl = cdn.trimEnd('/')
        }
    }

    suspend fun ensureActiveDomain(forceRefresh: Boolean = false): String {
        val now = System.currentTimeMillis()
        if (!forceRefresh && now - lastVerifiedAt < 10 * 60_000L && lastVerifiedAt > 0L) {
            return activeDomain
        }
        return mutex.withLock {
            val now2 = System.currentTimeMillis()
            if (!forceRefresh && now2 - lastVerifiedAt < 10 * 60_000L && lastVerifiedAt > 0L) {
                return@withLock activeDomain
            }
            val candidates = listOf(activeDomain) + seedDomains.filter { it != activeDomain }
            for (candidate in candidates) {
                try {
                    val resp = httpClient.get(candidate) {
                        header(HttpHeaders.UserAgent, USER_AGENT)
                        header(HttpHeaders.AcceptLanguage, "it-IT,it;q=0.9,en-US;q=0.8")
                    }
                    if (resp.status.value in 200..399) {
                        val finalUri = URI(resp.request.url.toString())
                        val resolved = "${finalUri.scheme}://${finalUri.host}"
                        activeDomain = resolved
                        activeCdnUrl = resolved.replace("://", "://cdn.")
                        lastVerifiedAt = System.currentTimeMillis()
                        return@withLock resolved
                    }
                } catch (_: Exception) {
                }
            }
            activeDomain
        }
    }

    suspend fun fetchText(path: String, acceptJson: Boolean = false): Pair<String, String> {
        val base = ensureActiveDomain()
        val url = if (path.startsWith("http")) path else base + path
        try {
            val resp = httpClient.get(url) {
                header(HttpHeaders.UserAgent, USER_AGENT)
                header(HttpHeaders.AcceptLanguage, "it-IT,it;q=0.9,en-US;q=0.8")
                header(HttpHeaders.Referrer, "$base/")
                if (acceptJson) {
                    header(HttpHeaders.Accept, "application/json")
                }
            }
            if (resp.status.value == 200) {
                val finalUri = URI(resp.request.url.toString())
                val resolvedHost = "${finalUri.scheme}://${finalUri.host}"
                if (resolvedHost.contains("streamingcommunity")) {
                    activeDomain = resolvedHost
                    activeCdnUrl = resolvedHost.replace("://", "://cdn.")
                }
                return resolvedHost to resp.bodyAsText()
            }
        } catch (_: Exception) {
        }
        val refreshed = ensureActiveDomain(forceRefresh = true)
        val retryUrl = if (path.startsWith("http")) path else refreshed + path
        val retryResp = httpClient.get(retryUrl) {
            header(HttpHeaders.UserAgent, USER_AGENT)
            header(HttpHeaders.AcceptLanguage, "it-IT,it;q=0.9,en-US;q=0.8")
            header(HttpHeaders.Referrer, "$refreshed/")
            if (acceptJson) {
                header(HttpHeaders.Accept, "application/json")
            }
        }
        if (retryResp.status.value != 200) {
            throw IllegalStateException("Catalogo non raggiungibile (HTTP ${retryResp.status.value})")
        }
        return refreshed to retryResp.bodyAsText()
    }
}
