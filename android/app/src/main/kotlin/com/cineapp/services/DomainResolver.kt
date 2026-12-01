package com.cineapp.services

import io.ktor.client.*
import io.ktor.client.engine.okhttp.*
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.ConnectionPool
import okhttp3.Dns
import okhttp3.OkHttpClient
import okhttp3.Request
import java.net.InetAddress
import java.net.URI
import java.net.URLEncoder
import java.net.UnknownHostException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

object DohDns : Dns {
    private const val CACHE_TTL_MS = 15 * 60_000L

    private val dohEndpoints = listOf(
        "https://1.1.1.1/dns-query",
        "https://1.0.0.1/dns-query",
        "https://8.8.8.8/resolve"
    )

    private val json = Json { ignoreUnknownKeys = true; isLenient = true }
    private val ipv4Regex = Regex("""^\d{1,3}(\.\d{1,3}){3}$""")

    private data class CacheEntry(val addresses: List<InetAddress>, val expiresAt: Long)

    private val cache = ConcurrentHashMap<String, CacheEntry>()

    private val bootstrapClient: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(4, TimeUnit.SECONDS)
            .readTimeout(4, TimeUnit.SECONDS)
            .callTimeout(5, TimeUnit.SECONDS)
            .connectionPool(ConnectionPool(4, 2, TimeUnit.MINUTES))
            .build()
    }

    override fun lookup(hostname: String): List<InetAddress> {
        val clean = hostname.trim().lowercase()
        if (clean.isEmpty() || clean == "localhost" || ipv4Regex.matches(clean) || clean.contains(':')) {
            return Dns.SYSTEM.lookup(hostname)
        }

        val now = System.currentTimeMillis()
        cache[clean]?.let { entry ->
            if (entry.expiresAt > now && entry.addresses.isNotEmpty()) {
                return entry.addresses
            }
        }

        val resolved = queryDoh(clean)
        if (resolved.isNotEmpty()) {
            cache[clean] = CacheEntry(resolved, now + CACHE_TTL_MS)
            return resolved
        }

        return try {
            val sys = Dns.SYSTEM.lookup(hostname)
            if (sys.isNotEmpty()) {
                cache[clean] = CacheEntry(sys, now + 60_000L)
            }
            sys
        } catch (e: Exception) {
            throw UnknownHostException("Impossibile risolvere $hostname").initCause(e) as UnknownHostException
        }
    }

    private fun queryDoh(hostname: String): List<InetAddress> {
        val encoded = URLEncoder.encode(hostname, "UTF-8")
        for (endpoint in dohEndpoints) {
            try {
                val req = Request.Builder()
                    .url("$endpoint?name=$encoded&type=A")
                    .header("Accept", "application/dns-json")
                    .build()
                bootstrapClient.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) continue
                    val body = resp.body?.string().orEmpty()
                    if (body.isBlank()) continue
                    val obj = json.parseToJsonElement(body).jsonObject
                    val answers = obj["Answer"]?.jsonArray ?: continue
                    val ips = ArrayList<InetAddress>()
                    for (ans in answers) {
                        val aObj = ans.jsonObject
                        val type = aObj["type"]?.jsonPrimitive?.intOrNull ?: continue
                        if (type != 1) continue
                        val data = aObj["data"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
                        if (ipv4Regex.matches(data)) {
                            runCatching { InetAddress.getByName(data) }.getOrNull()?.let(ips::add)
                        }
                    }
                    if (ips.isNotEmpty()) return ips
                }
            } catch (_: Exception) {
            }
        }
        return emptyList()
    }
}

object DomainResolver {
    const val USER_AGENT =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"

    private val seedDomains = listOfNotNull(
        System.getenv("SC_BASE_URL")?.trimEnd('/'),
        "https://streamingcommunityz.mov",
        "https://streamingcommunityz.dad",
        "https://streamingcommunityz.nexus",
        "https://streamingcommunityz.boo"
    ).distinct()

    val okHttpClient: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .dns(DohDns)
            .followRedirects(true)
            .followSslRedirects(true)
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(20, TimeUnit.SECONDS)
            .writeTimeout(15, TimeUnit.SECONDS)
            .connectionPool(ConnectionPool(24, 3, TimeUnit.MINUTES))
            .build()
    }

    val httpClient = HttpClient(OkHttp) {
        followRedirects = true
        expectSuccess = false
        engine {
            preconfigured = okHttpClient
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

    fun shouldProxyViaDoh(rawHost: String): Boolean {
        val h = rawHost.trim().lowercase()
        if (h.isEmpty()) return false
        if (
            h.contains("streamingcommunity") ||
            h.contains("vixcloud") ||
            h.contains("scws-content") ||
            h.contains("vixsrc")
        ) {
            return true
        }
        val activeHost = runCatching { URI(activeDomain).host?.lowercase() }.getOrNull()
        val cdnHost = runCatching { URI(activeCdnUrl).host?.lowercase() }.getOrNull()
        return h == activeHost || h == cdnHost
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
            }
            return resolvedHost to resp.bodyAsText()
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
