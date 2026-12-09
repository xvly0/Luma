package com.cineapp.services

import com.cineapp.models.*
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.*
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.util.concurrent.ConcurrentHashMap

object CatalogService {
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }
    private val dataPageRegex = Regex("""data-page="([^"]+)"""")

    private data class CacheEntry<T>(val timestamp: Long, val value: T)

    private val homeCache = ConcurrentHashMap<String, CacheEntry<HomeResponse>>()
    private val searchCache = ConcurrentHashMap<String, CacheEntry<SearchResponse>>()
    private val detailCache = ConcurrentHashMap<String, CacheEntry<TitleDetail>>()
    private val previewEmbedCache = ConcurrentHashMap<Int, CacheEntry<String>>()
    private val seasonCache = ConcurrentHashMap<String, CacheEntry<SeasonEpisodesResponse>>()
    private var genresCache: CacheEntry<List<GenreItem>>? = null

    private const val HOME_TTL = 10 * 60_000L
    private const val SEARCH_TTL = 5 * 60_000L
    private const val DETAIL_TTL = 15 * 60_000L

    private fun htmlUnescape(input: String): String {
        return input
            .replace("&quot;", "\"")
            .replace("&#039;", "'")
            .replace("&#39;", "'")
            .replace("&apos;", "'")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&amp;", "&")
    }

    private fun extractInertiaProps(html: String): JsonObject {
        val m = dataPageRegex.find(html)
            ?: throw IllegalStateException("Formato pagina catalogo non riconosciuto")
        val decoded = htmlUnescape(m.groupValues[1])
        val root = json.parseToJsonElement(decoded).jsonObject
        val props = root["props"]?.jsonObject
            ?: throw IllegalStateException("Proprietà Inertia mancanti")
        props["cdn_url"]?.jsonPrimitive?.contentOrNull?.let { DomainResolver.updateCdnUrl(it) }
        return props
    }

    private fun JsonElement?.str(): String =
        (this as? JsonPrimitive)?.contentOrNull?.trim() ?: ""

    private fun JsonElement?.intVal(): Int =
        (this as? JsonPrimitive)?.intOrNull ?: 0

    private fun pickImage(images: JsonArray?, cdnUrl: String, priorities: List<Pair<String, String?>>): String {
        if (images == null || images.isEmpty()) return ""
        val cdn = cdnUrl.trimEnd('/')
        for ((targetType, targetLang) in priorities) {
            for (el in images) {
                val obj = el as? JsonObject ?: continue
                val t = obj["type"].str()
                val l = obj["lang"].str()
                val fn = obj["filename"].str()
                if (fn.isNotEmpty() && t == targetType && (targetLang == null || l == targetLang)) {
                    return "$cdn/images/$fn"
                }
            }
        }
        return ""
    }

    private fun parseMediaItem(obj: JsonObject, cdnUrl: String): MediaItem? {
        val id = obj["id"].intVal()
        val name = obj["name"].str()
        if (id == 0 || name.isEmpty()) return null
        val slug = obj["slug"].str()
        val type = obj["type"].str().ifEmpty { "movie" }
        val air = obj["last_air_date"].str().ifEmpty { obj["release_date"].str() }
        val year = if (air.length >= 4) air.substring(0, 4) else ""
        val rawScore = obj["score"].str()
        val score = if (rawScore == "0" || rawScore == "0.0") "" else rawScore
        val quality = obj["quality"].str()
        val seasonsCount = obj["seasons_count"].intVal()
        val plot = obj["plot"].str()
        val images = obj["images"] as? JsonArray

        val cover = pickImage(
            images, cdnUrl,
            listOf("cover" to "it", "cover" to null, "cover_mobile" to "it", "cover_mobile" to null, "background" to null, "poster" to null)
        )
        val backdrop = pickImage(
            images, cdnUrl,
            listOf("background" to null, "cover" to "it", "cover" to null, "cover_mobile" to null)
        )
        val poster = pickImage(
            images, cdnUrl,
            listOf("poster" to "it", "poster" to null, "cover_mobile" to null, "cover" to null)
        )
        val genres = (obj["genres"] as? JsonArray)?.mapNotNull {
            (it as? JsonObject)?.get("name").str().ifEmpty { null }
        } ?: emptyList()

        return MediaItem(
            id = id,
            slug = slug,
            name = name,
            type = type,
            year = year,
            score = score,
            quality = quality,
            seasonsCount = seasonsCount,
            cover = cover,
            backdrop = backdrop,
            poster = poster,
            plot = plot,
            genres = genres
        )
    }

    private suspend fun fetchArchiveJson(
        type: String? = null,
        sort: String = "views",
        genreId: Int? = null,
        page: Int = 1
    ): Triple<List<MediaItem>, Int, Int> {
        val params = mutableListOf("sort=$sort", "page=$page")
        if (!type.isNullOrBlank() && type != "all") {
            params.add("type=$type")
        }
        if (genreId != null) {
            params.add("genre[]=$genreId")
        }
        val (_, body) = DomainResolver.fetchText("/it/archive?${params.joinToString("&")}", acceptJson = true)
        val root = json.parseToJsonElement(body).jsonObject
        val cdn = DomainResolver.currentCdnUrl()
        val data = root["data"] as? JsonArray ?: JsonArray(emptyList())
        val items = data.mapNotNull { (it as? JsonObject)?.let { o -> parseMediaItem(o, cdn) } }
        val total = root["total"].intVal()
        val lastPage = root["last_page"].intVal().coerceAtLeast(1)
        return Triple(items, total, lastPage)
    }

    suspend fun getGenres(): List<GenreItem> {
        val now = System.currentTimeMillis()
        genresCache?.let { if (now - it.timestamp < 60 * 60_000L) return it.value }
        val (_, html) = DomainResolver.fetchText("/it/archive")
        val props = extractInertiaProps(html)
        val arr = props["genres"] as? JsonArray ?: JsonArray(emptyList())
        val list = arr.mapNotNull { el ->
            val o = el as? JsonObject ?: return@mapNotNull null
            val id = o["id"].intVal()
            val name = o["name"].str()
            if (id > 0 && name.isNotEmpty()) GenreItem(id, name) else null
        }
        genresCache = CacheEntry(now, list)
        return list
    }

    suspend fun getHome(filter: String = "all"): HomeResponse {
        val normFilter = when (filter.lowercase()) {
            "movie", "tv" -> filter.lowercase()
            else -> "all"
        }
        val now = System.currentTimeMillis()
        homeCache[normFilter]?.let { if (now - it.timestamp < HOME_TTL) return it.value }

        val response = coroutineScope {
            val genresDef = async {
                runCatching { withTimeoutOrNull(2200L) { getGenres() } }.getOrNull().orEmpty()
            }
            val trendingDef = async { fetchArchiveJson(type = normFilter, sort = "views", page = 1).first }
            val latestDef = async { fetchArchiveJson(type = normFilter, sort = "release_date", page = 1).first }
            val recentDef = async { fetchArchiveJson(type = normFilter, sort = "created_at", page = 1).first }
            val topMoviesDef = async {
                if (normFilter == "all") fetchArchiveJson(type = "movie", sort = "views", page = 1).first
                else emptyList()
            }
            val topTvDef = async {
                if (normFilter == "all") fetchArchiveJson(type = "tv", sort = "views", page = 1).first
                else emptyList()
            }
            val actionDef = async { fetchArchiveJson(type = normFilter, sort = "views", genreId = 4, page = 1).first }
            val sciFiDef = async { fetchArchiveJson(type = normFilter, sort = "views", genreId = 8, page = 1).first }
            val comedyDef = async { fetchArchiveJson(type = normFilter, sort = "views", genreId = 12, page = 1).first }
            val animDef = async { fetchArchiveJson(type = normFilter, sort = "views", genreId = 19, page = 1).first }

            val genres = genresDef.await()
            val trending = trendingDef.await()
            val latest = latestDef.await()
            val recent = recentDef.await()
            val topMovies = topMoviesDef.await()
            val topTv = topTvDef.await()
            val action = actionDef.await()
            val sciFi = sciFiDef.await()
            val comedy = comedyDef.await()
            val anim = animDef.await()

            val heroPool = (trending.take(5) + topMovies.take(4) + topTv.take(3) + latest.take(4))
                .distinctBy { it.id }
                .filter { it.backdrop.isNotEmpty() || it.cover.isNotEmpty() }
                .take(8)

            val heroItems = heroPool.map { candidate ->
                async {
                    runCatching {
                        withTimeoutOrNull(1800L) {
                            val det = getTitleDetail(candidate.id, candidate.slug)
                            candidate.copy(
                                plot = det.plot,
                                backdrop = det.backdrop.ifEmpty { candidate.backdrop },
                                genres = det.genres.map { it.name }
                            )
                        }
                    }.getOrNull() ?: candidate
                }
            }.awaitAll()

            val enrichedHero = heroItems.firstOrNull()

            val rows = mutableListOf<HomeRow>()
            if (trending.isNotEmpty()) rows.add(HomeRow("trending", "Di tendenza ora", trending.take(20)))
            if (latest.isNotEmpty()) rows.add(HomeRow("latest", "Ultime uscite", latest.take(20)))
            if (normFilter == "all" && topMovies.isNotEmpty()) rows.add(HomeRow("top-movies", "Film più visti", topMovies.take(20)))
            if (normFilter == "all" && topTv.isNotEmpty()) rows.add(HomeRow("top-tv", "Serie TV popolari", topTv.take(20)))
            if (recent.isNotEmpty()) rows.add(HomeRow("recent", "Aggiunti di recente", recent.take(20)))
            if (action.isNotEmpty()) rows.add(HomeRow("genre-action", "Azione ad alta tensione", action.take(18)))
            if (sciFi.isNotEmpty()) rows.add(HomeRow("genre-fantasy", "Fantasy & Mondi straordinari", sciFi.take(18)))
            if (comedy.isNotEmpty()) rows.add(HomeRow("genre-comedy", "Commedie da vedere", comedy.take(18)))
            if (anim.isNotEmpty()) rows.add(HomeRow("genre-animation", "Animazione", anim.take(18)))

            HomeResponse(
                hero = enrichedHero,
                heroItems = heroItems,
                rows = rows,
                genres = genres
            )
        }

        homeCache[normFilter] = CacheEntry(now, response)
        return response
    }

    suspend fun search(
        query: String,
        type: String = "all",
        genreId: Int? = null,
        page: Int = 1,
        sort: String = "views"
    ): SearchResponse {
        val q = query.trim()
        val normType = when (type.lowercase()) {
            "movie", "tv" -> type.lowercase()
            else -> "all"
        }
        val normSort = when (sort.lowercase()) {
            "release_date", "created_at", "score", "views" -> sort.lowercase()
            else -> "views"
        }
        val cacheKey = "${q.lowercase()}|$normType|${genreId ?: ""}|$page|$normSort"
        val now = System.currentTimeMillis()
        searchCache[cacheKey]?.let { if (now - it.timestamp < SEARCH_TTL) return it.value }

        val res = if (q.length >= 2) {
            val encoded = URLEncoder.encode(q, StandardCharsets.UTF_8)
            val (_, html) = DomainResolver.fetchText("/it/search?q=$encoded")
            val props = extractInertiaProps(html)
            val cdn = DomainResolver.currentCdnUrl()
            val arr = props["titles"] as? JsonArray ?: JsonArray(emptyList())
            val items = arr.mapNotNull { (it as? JsonObject)?.let { o -> parseMediaItem(o, cdn) } }
                .filter { normType == "all" || it.type == normType }
            SearchResponse(items = items, total = items.size, page = 1, lastPage = 1)
        } else {
            val (items, total, lastPage) = fetchArchiveJson(
                type = normType,
                sort = normSort,
                genreId = genreId,
                page = page.coerceAtLeast(1)
            )
            SearchResponse(items = items, total = total, page = page, lastPage = lastPage)
        }

        searchCache[cacheKey] = CacheEntry(now, res)
        if (searchCache.size > 150) {
            searchCache.clear()
        }
        return res
    }

    private fun parseEpisodes(loadedSeason: JsonObject?, cdnUrl: String): List<EpisodeItem> {
        val eps = loadedSeason?.get("episodes") as? JsonArray ?: return emptyList()
        return eps.mapNotNull { el ->
            val o = el as? JsonObject ?: return@mapNotNull null
            val id = o["id"].intVal()
            if (id == 0) return@mapNotNull null
            val number = o["number"].intVal()
            val name = o["name"].str().ifEmpty { "Episodio $number" }
            val plot = o["plot"].str()
            val duration = o["duration"].intVal()
            val images = o["images"] as? JsonArray
            val cover = pickImage(images, cdnUrl, listOf("cover" to null, "background" to null, "poster" to null))
            EpisodeItem(
                id = id,
                number = number,
                name = name,
                plot = plot,
                duration = duration,
                cover = cover
            )
        }.sortedBy { it.number }
    }

    suspend fun getTitleDetail(id: Int, slug: String, forceRefresh: Boolean = false): TitleDetail {
        val cacheKey = "$id-$slug"
        val now = System.currentTimeMillis()
        if (!forceRefresh) {
            detailCache[cacheKey]?.let { if (now - it.timestamp < DETAIL_TTL) return it.value }
        }

        val path = if (slug.isNotBlank()) "/it/titles/$id-$slug" else "/it/titles/$id"
        val (_, html) = DomainResolver.fetchText(path)
        val props = extractInertiaProps(html)
        val cdn = DomainResolver.currentCdnUrl()
        val titleObj = props["title"] as? JsonObject
            ?: throw IllegalStateException("Dettaglio titolo non trovato")

        val base = parseMediaItem(titleObj, cdn)
            ?: throw IllegalStateException("Impossibile leggere i dati del titolo")

        val genres = (titleObj["genres"] as? JsonArray)?.mapNotNull { el ->
            val o = el as? JsonObject ?: return@mapNotNull null
            val gid = o["id"].intVal()
            val gname = o["name"].str()
            if (gname.isNotEmpty()) GenreItem(gid, gname) else null
        } ?: emptyList()

        val cast = (titleObj["main_actors"] as? JsonArray)?.mapNotNull { el ->
            (el as? JsonObject)?.get("name").str().ifEmpty { null }
        }?.take(8) ?: emptyList()

        val directors = (titleObj["main_directors"] as? JsonArray)?.mapNotNull { el ->
            (el as? JsonObject)?.get("name").str().ifEmpty { null }
        }?.take(4) ?: emptyList()

        val seasons = (titleObj["seasons"] as? JsonArray)?.mapNotNull { el ->
            val o = el as? JsonObject ?: return@mapNotNull null
            val sid = o["id"].intVal()
            val num = o["number"].intVal()
            SeasonInfo(
                id = sid,
                number = num,
                name = o["name"].str().ifEmpty { "Stagione $num" },
                episodesCount = o["episodes_count"].intVal()
            )
        }?.sortedBy { it.number } ?: emptyList()

        val loadedSeason = props["loadedSeason"] as? JsonObject
        val loadedSeasonNumber = loadedSeason?.get("number")?.intVal()?.takeIf { it > 0 } ?: 1
        val episodes = parseEpisodes(loadedSeason, cdn)

        val relatedArr = props["related"] as? JsonArray
            ?: (props["sliders"] as? JsonArray)?.firstOrNull()?.let { (it as? JsonObject)?.get("titles") as? JsonArray }
        val related = relatedArr?.mapNotNull { (it as? JsonObject)?.let { o -> parseMediaItem(o, cdn) } }
            ?.filter { it.id != id }
            ?.take(12)
            ?: emptyList()

        val previewObj = titleObj["preview"] as? JsonObject
        val previewViewable = previewObj?.get("is_viewable")?.let {
            (it as? JsonPrimitive)?.intOrNull == 1 || (it as? JsonPrimitive)?.booleanOrNull == true
        } ?: false
        val previewEmbedUrl = if (previewViewable) {
            previewObj?.get("embed_url").str()
        } else ""
        val hasPreview = previewEmbedUrl.startsWith("https://vixcloud.")
        val previewZoom = previewObj?.get("zoom_factor").intVal()
        if (hasPreview) {
            previewEmbedCache[id] = CacheEntry(now, previewEmbedUrl)
        } else {
            previewEmbedCache.remove(id)
        }

        val detail = TitleDetail(
            id = base.id,
            slug = base.slug,
            name = base.name,
            type = base.type,
            plot = titleObj["plot"].str(),
            year = base.year,
            score = base.score,
            runtime = titleObj["runtime"].intVal(),
            quality = base.quality,
            age = titleObj["age"]?.let { (it as? JsonPrimitive)?.intOrNull },
            cover = base.cover,
            backdrop = base.backdrop,
            poster = base.poster,
            genres = genres,
            cast = cast,
            directors = directors,
            seasons = seasons,
            loadedSeasonNumber = loadedSeasonNumber,
            episodes = episodes,
            related = related,
            hasPreview = hasPreview,
            previewZoom = previewZoom
        )

        detailCache[cacheKey] = CacheEntry(now, detail)
        return detail
    }

    suspend fun getPreviewEmbedUrl(id: Int, slug: String, forceRefresh: Boolean = false): String? {
        val now = System.currentTimeMillis()
        if (!forceRefresh) {
            previewEmbedCache[id]?.let {
                if (now - it.timestamp < DETAIL_TTL) return it.value
            }
        }
        val detail = getTitleDetail(id, slug, forceRefresh = forceRefresh)
        if (!detail.hasPreview) return null
        return previewEmbedCache[id]?.value ?: run {
            getTitleDetail(id, slug, forceRefresh = true)
            previewEmbedCache[id]?.value
        }
    }

    suspend fun getSeasonEpisodes(id: Int, slug: String, seasonNumber: Int): SeasonEpisodesResponse {
        val cacheKey = "$id-$slug-s$seasonNumber"
        val now = System.currentTimeMillis()
        seasonCache[cacheKey]?.let { if (now - it.timestamp < DETAIL_TTL) return it.value }

        val path = "/it/titles/$id-$slug/season-$seasonNumber"
        val (_, html) = DomainResolver.fetchText(path)
        val props = extractInertiaProps(html)
        val cdn = DomainResolver.currentCdnUrl()
        val episodes = parseEpisodes(props["loadedSeason"] as? JsonObject, cdn)

        val res = SeasonEpisodesResponse(
            titleId = id,
            seasonNumber = seasonNumber,
            episodes = episodes
        )
        seasonCache[cacheKey] = CacheEntry(now, res)
        return res
    }
}
