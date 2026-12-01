package com.cineapp.models

import kotlinx.serialization.Serializable

@Serializable
data class GenreItem(
    val id: Int,
    val name: String
)

@Serializable
data class MediaItem(
    val id: Int,
    val slug: String,
    val name: String,
    val type: String, // "movie" | "tv"
    val year: String = "",
    val score: String = "",
    val quality: String = "",
    val seasonsCount: Int = 0,
    val cover: String = "",       // 16:9 horizontal cover
    val backdrop: String = "",    // HD background for hero / detail
    val poster: String = "",      // 2:3 vertical poster
    val plot: String = "",
    val genres: List<String> = emptyList()
)

@Serializable
data class HomeRow(
    val id: String,
    val title: String,
    val items: List<MediaItem>
)

@Serializable
data class HomeResponse(
    val hero: MediaItem?,
    val heroItems: List<MediaItem>,
    val rows: List<HomeRow>,
    val genres: List<GenreItem>
)

@Serializable
data class SearchResponse(
    val items: List<MediaItem>,
    val total: Int,
    val page: Int = 1,
    val lastPage: Int = 1
)

@Serializable
data class SeasonInfo(
    val id: Int,
    val number: Int,
    val name: String = "",
    val episodesCount: Int = 0
)

@Serializable
data class EpisodeItem(
    val id: Int,
    val number: Int,
    val name: String,
    val plot: String = "",
    val duration: Int = 0,
    val cover: String = ""
)

@Serializable
data class TitleDetail(
    val id: Int,
    val slug: String,
    val name: String,
    val type: String,
    val plot: String = "",
    val year: String = "",
    val score: String = "",
    val runtime: Int = 0,
    val quality: String = "",
    val age: Int? = null,
    val cover: String = "",
    val backdrop: String = "",
    val poster: String = "",
    val genres: List<GenreItem> = emptyList(),
    val cast: List<String> = emptyList(),
    val directors: List<String> = emptyList(),
    val seasons: List<SeasonInfo> = emptyList(),
    val loadedSeasonNumber: Int = 1,
    val episodes: List<EpisodeItem> = emptyList(),
    val related: List<MediaItem> = emptyList(),
    val hasPreview: Boolean = false,
    val previewZoom: Int = 0
)

@Serializable
data class SeasonEpisodesResponse(
    val titleId: Int,
    val seasonNumber: Int,
    val episodes: List<EpisodeItem>
)

@Serializable
data class StreamResponse(
    val titleId: Int,
    val episodeId: Int? = null,
    val hlsUrl: String
)

@Serializable
data class HealthResponse(
    val status: String,
    val activeDomain: String,
    val cdnUrl: String
)

@Serializable
data class ErrorResponse(
    val error: String
)
