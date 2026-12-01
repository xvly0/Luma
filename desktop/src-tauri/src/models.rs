use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GenreItem {
    pub id: i32,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MediaItem {
    pub id: i32,
    pub slug: String,
    pub name: String,
    #[serde(rename = "type")]
    pub media_type: String,
    pub year: String,
    pub score: String,
    pub quality: String,
    pub seasons_count: i32,
    pub cover: String,
    pub backdrop: String,
    pub poster: String,
    pub plot: String,
    pub genres: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HomeRow {
    pub id: String,
    pub title: String,
    pub items: Vec<MediaItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HomeResponse {
    pub hero: Option<MediaItem>,
    pub hero_items: Vec<MediaItem>,
    pub rows: Vec<HomeRow>,
    pub genres: Vec<GenreItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SearchResponse {
    pub items: Vec<MediaItem>,
    pub total: i32,
    pub page: i32,
    pub last_page: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SeasonInfo {
    pub id: i32,
    pub number: i32,
    pub name: String,
    pub episodes_count: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EpisodeItem {
    pub id: i32,
    pub number: i32,
    pub name: String,
    pub plot: String,
    pub duration: i32,
    pub cover: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TitleDetail {
    pub id: i32,
    pub slug: String,
    pub name: String,
    #[serde(rename = "type")]
    pub media_type: String,
    pub plot: String,
    pub year: String,
    pub score: String,
    pub runtime: i32,
    pub quality: String,
    pub age: Option<i32>,
    pub cover: String,
    pub backdrop: String,
    pub poster: String,
    pub genres: Vec<GenreItem>,
    pub cast: Vec<String>,
    pub directors: Vec<String>,
    pub seasons: Vec<SeasonInfo>,
    pub loaded_season_number: i32,
    pub episodes: Vec<EpisodeItem>,
    pub related: Vec<MediaItem>,
    pub has_preview: bool,
    pub preview_zoom: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SeasonEpisodesResponse {
    pub title_id: i32,
    pub season_number: i32,
    pub episodes: Vec<EpisodeItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StreamResponse {
    pub title_id: i32,
    pub episode_id: Option<i32>,
    pub hls_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HealthResponse {
    pub status: String,
    pub active_domain: String,
    pub cdn_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ErrorResponse {
    pub error: String,
}
