use crate::domain_resolver::{now_ms, DomainResolver};
use crate::models::{
    EpisodeItem, GenreItem, HomeResponse, HomeRow, MediaItem, SearchResponse,
    SeasonEpisodesResponse, SeasonInfo, TitleDetail,
};
use dashmap::DashMap;
use futures::future::join_all;
use regex::Regex;
use serde_json::{Map, Value};
use std::collections::HashSet;
use std::sync::{OnceLock, RwLock};
use url::form_urlencoded;

const HOME_TTL_MS: u64 = 10 * 60_000;
const SEARCH_TTL_MS: u64 = 5 * 60_000;
const DETAIL_TTL_MS: u64 = 15 * 60_000;
const GENRES_TTL_MS: u64 = 60 * 60_000;

#[derive(Clone)]
struct CacheEntry<T> {
    timestamp: u64,
    value: T,
}

pub struct CatalogService {
    data_page_regex: Regex,
    home_cache: DashMap<String, CacheEntry<HomeResponse>>,
    search_cache: DashMap<String, CacheEntry<SearchResponse>>,
    detail_cache: DashMap<String, CacheEntry<TitleDetail>>,
    preview_embed_cache: DashMap<i32, CacheEntry<String>>,
    season_cache: DashMap<String, CacheEntry<SeasonEpisodesResponse>>,
    genres_cache: RwLock<Option<CacheEntry<Vec<GenreItem>>>>,
}

static INSTANCE: OnceLock<CatalogService> = OnceLock::new();

impl CatalogService {
    pub fn global() -> &'static CatalogService {
        INSTANCE.get_or_init(|| CatalogService {
            data_page_regex: Regex::new(r#"data-page="([^"]+)""#).unwrap(),
            home_cache: DashMap::new(),
            search_cache: DashMap::new(),
            detail_cache: DashMap::new(),
            preview_embed_cache: DashMap::new(),
            season_cache: DashMap::new(),
            genres_cache: RwLock::new(None),
        })
    }

    fn html_unescape(input: &str) -> String {
        input
            .replace("&quot;", "\"")
            .replace("&#039;", "'")
            .replace("&#39;", "'")
            .replace("&apos;", "'")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&amp;", "&")
    }

    fn extract_inertia_props(&self, html: &str) -> Result<Map<String, Value>, String> {
        let caps = self
            .data_page_regex
            .captures(html)
            .ok_or_else(|| "Formato pagina catalogo non riconosciuto".to_string())?;
        let raw = caps.get(1).map(|m| m.as_str()).unwrap_or("");
        let decoded = Self::html_unescape(raw);
        let root: Value = serde_json::from_str(&decoded)
            .map_err(|e| format!("Errore parsing JSON Inertia: {}", e))?;
        let props = root
            .get("props")
            .and_then(|v| v.as_object())
            .cloned()
            .ok_or_else(|| "Proprietà Inertia mancanti".to_string())?;
        if let Some(cdn) = props.get("cdn_url").and_then(|v| v.as_str()) {
            DomainResolver::global().update_cdn_url(Some(cdn));
        }
        Ok(props)
    }

    fn json_str(v: Option<&Value>) -> String {
        match v {
            Some(Value::String(s)) => s.trim().to_string(),
            Some(Value::Number(n)) => n.to_string(),
            Some(Value::Bool(b)) => b.to_string(),
            _ => String::new(),
        }
    }

    fn json_opt_int(v: Option<&Value>) -> Option<i32> {
        match v {
            Some(Value::Number(n)) => n.as_i64().map(|x| x as i32),
            Some(Value::String(s)) => s.trim().parse::<i32>().ok(),
            _ => None,
        }
    }

    fn json_int(v: Option<&Value>) -> i32 {
        Self::json_opt_int(v).unwrap_or(0)
    }

    fn pick_image(
        images: Option<&Vec<Value>>,
        cdn_url: &str,
        priorities: &[(&str, Option<&str>)],
    ) -> String {
        let Some(arr) = images else {
            return String::new();
        };
        if arr.is_empty() {
            return String::new();
        }
        let cdn = cdn_url.trim_end_matches('/');
        for (target_type, target_lang) in priorities {
            for el in arr {
                let Some(obj) = el.as_object() else {
                    continue;
                };
                let t = Self::json_str(obj.get("type"));
                let l = Self::json_str(obj.get("lang"));
                let fn_name = Self::json_str(obj.get("filename"));
                if !fn_name.is_empty()
                    && t == *target_type
                    && target_lang.map_or(true, |tl| l == tl)
                {
                    return format!("{}/images/{}", cdn, fn_name);
                }
            }
        }
        String::new()
    }

    fn parse_media_item(obj: &Map<String, Value>, cdn_url: &str) -> Option<MediaItem> {
        let id = Self::json_int(obj.get("id"));
        let name = Self::json_str(obj.get("name"));
        if id == 0 || name.is_empty() {
            return None;
        }
        let slug = Self::json_str(obj.get("slug"));
        let raw_type = Self::json_str(obj.get("type"));
        let media_type = if raw_type.is_empty() {
            "movie".to_string()
        } else {
            raw_type
        };
        let last_air = Self::json_str(obj.get("last_air_date"));
        let air = if last_air.is_empty() {
            Self::json_str(obj.get("release_date"))
        } else {
            last_air
        };
        let year = if air.chars().count() >= 4 {
            air.chars().take(4).collect()
        } else {
            String::new()
        };
        let raw_score = Self::json_str(obj.get("score"));
        let score = if raw_score == "0" || raw_score == "0.0" {
            String::new()
        } else {
            raw_score
        };
        let quality = Self::json_str(obj.get("quality"));
        let seasons_count = Self::json_int(obj.get("seasons_count"));
        let plot = Self::json_str(obj.get("plot"));
        let images = obj.get("images").and_then(|v| v.as_array());

        let cover = Self::pick_image(
            images,
            cdn_url,
            &[
                ("cover", Some("it")),
                ("cover", None),
                ("cover_mobile", Some("it")),
                ("cover_mobile", None),
                ("background", None),
                ("poster", None),
            ],
        );
        let backdrop = Self::pick_image(
            images,
            cdn_url,
            &[
                ("background", None),
                ("cover", Some("it")),
                ("cover", None),
                ("cover_mobile", None),
            ],
        );
        let poster = Self::pick_image(
            images,
            cdn_url,
            &[
                ("poster", Some("it")),
                ("poster", None),
                ("cover_mobile", None),
                ("cover", None),
            ],
        );
        let genres = obj
            .get("genres")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|el| {
                        let g = Self::json_str(el.as_object().and_then(|o| o.get("name")));
                        if g.is_empty() { None } else { Some(g) }
                    })
                    .collect()
            })
            .unwrap_or_default();

        Some(MediaItem {
            id,
            slug,
            name,
            media_type,
            year,
            score,
            quality,
            seasons_count,
            cover,
            backdrop,
            poster,
            plot,
            genres,
        })
    }

    async fn fetch_archive_json(
        &self,
        media_type: Option<&str>,
        sort: &str,
        genre_id: Option<i32>,
        page: i32,
    ) -> Result<(Vec<MediaItem>, i32, i32), String> {
        let mut params = vec![format!("sort={}", sort), format!("page={}", page)];
        if let Some(t) = media_type {
            if !t.trim().is_empty() && t != "all" {
                params.push(format!("type={}", t));
            }
        }
        if let Some(gid) = genre_id {
            params.push(format!("genre[]={}", gid));
        }
        let path = format!("/it/archive?{}", params.join("&"));
        let (_, body) = DomainResolver::global().fetch_text(&path, true).await?;
        let root: Value = serde_json::from_str(&body)
            .map_err(|e| format!("Errore parsing archivio JSON: {}", e))?;
        let cdn = DomainResolver::global().current_cdn_url();
        let items = root
            .get("data")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|el| el.as_object().and_then(|o| Self::parse_media_item(o, &cdn)))
                    .collect()
            })
            .unwrap_or_default();
        let total = Self::json_int(root.get("total"));
        let last_page = Self::json_int(root.get("last_page")).max(1);
        Ok((items, total, last_page))
    }

    pub async fn get_genres(&self) -> Result<Vec<GenreItem>, String> {
        let now = now_ms();
        if let Some(entry) = self.genres_cache.read().unwrap().as_ref() {
            if now.saturating_sub(entry.timestamp) < GENRES_TTL_MS {
                return Ok(entry.value.clone());
            }
        }

        let (_, html) = DomainResolver::global()
            .fetch_text("/it/archive", false)
            .await?;
        let props = self.extract_inertia_props(&html)?;
        let list: Vec<GenreItem> = props
            .get("genres")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|el| {
                        let o = el.as_object()?;
                        let id = Self::json_int(o.get("id"));
                        let name = Self::json_str(o.get("name"));
                        if id > 0 && !name.is_empty() {
                            Some(GenreItem { id, name })
                        } else {
                            None
                        }
                    })
                    .collect()
            })
            .unwrap_or_default();

        *self.genres_cache.write().unwrap() = Some(CacheEntry {
            timestamp: now,
            value: list.clone(),
        });
        Ok(list)
    }

    pub async fn get_home(&self, filter: &str) -> Result<HomeResponse, String> {
        let norm_filter = match filter.to_lowercase().as_str() {
            "movie" => "movie",
            "tv" => "tv",
            _ => "all",
        };
        let now = now_ms();
        if let Some(entry) = self.home_cache.get(norm_filter) {
            if now.saturating_sub(entry.timestamp) < HOME_TTL_MS {
                return Ok(entry.value.clone());
            }
        }

        let (
            genres_res,
            trending_res,
            latest_res,
            recent_res,
            top_movies_res,
            top_tv_res,
            action_res,
            scifi_res,
            comedy_res,
            anim_res,
        ) = tokio::join!(
            async {
                tokio::time::timeout(
                    std::time::Duration::from_millis(2200),
                    self.get_genres(),
                )
                .await
                .ok()
                .and_then(|r| r.ok())
                .unwrap_or_default()
            },
            self.fetch_archive_json(Some(norm_filter), "views", None, 1),
            self.fetch_archive_json(Some(norm_filter), "release_date", None, 1),
            self.fetch_archive_json(Some(norm_filter), "created_at", None, 1),
            async {
                if norm_filter == "all" {
                    self.fetch_archive_json(Some("movie"), "views", None, 1)
                        .await
                        .map(|t| t.0)
                } else {
                    Ok(Vec::new())
                }
            },
            async {
                if norm_filter == "all" {
                    self.fetch_archive_json(Some("tv"), "views", None, 1)
                        .await
                        .map(|t| t.0)
                } else {
                    Ok(Vec::new())
                }
            },
            self.fetch_archive_json(Some(norm_filter), "views", Some(4), 1),
            self.fetch_archive_json(Some(norm_filter), "views", Some(8), 1),
            self.fetch_archive_json(Some(norm_filter), "views", Some(12), 1),
            self.fetch_archive_json(Some(norm_filter), "views", Some(19), 1),
        );

        let genres = genres_res;
        let trending = trending_res?.0;
        let latest = latest_res?.0;
        let recent = recent_res?.0;
        let top_movies = top_movies_res?;
        let top_tv = top_tv_res?;
        let action = action_res?.0;
        let scifi = scifi_res?.0;
        let comedy = comedy_res?.0;
        let anim = anim_res?.0;

        let mut seen_ids: HashSet<i32> = HashSet::new();
        let mut hero_pool: Vec<MediaItem> = Vec::new();
        for item in trending
            .iter()
            .take(5)
            .chain(top_movies.iter().take(4))
            .chain(top_tv.iter().take(3))
            .chain(latest.iter().take(4))
        {
            if seen_ids.insert(item.id) && (!item.backdrop.is_empty() || !item.cover.is_empty()) {
                hero_pool.push(item.clone());
                if hero_pool.len() == 8 {
                    break;
                }
            }
        }

        let hero_futures = hero_pool.into_iter().map(|candidate| async move {
            let res = tokio::time::timeout(
                std::time::Duration::from_millis(1800),
                self.get_title_detail(candidate.id, &candidate.slug, false),
            )
            .await;
            match res {
                Ok(Ok(det)) => {
                    let mut enriched = candidate.clone();
                    enriched.plot = det.plot;
                    if !det.backdrop.is_empty() {
                        enriched.backdrop = det.backdrop;
                    }
                    enriched.genres = det.genres.into_iter().map(|g| g.name).collect();
                    enriched
                }
                _ => candidate,
            }
        });
        let hero_items: Vec<MediaItem> = join_all(hero_futures).await;
        let enriched_hero = hero_items.first().cloned();

        let mut rows: Vec<HomeRow> = Vec::new();
        if !trending.is_empty() {
            rows.push(HomeRow {
                id: "trending".to_string(),
                title: "Di tendenza ora".to_string(),
                items: trending.into_iter().take(20).collect(),
            });
        }
        if !latest.is_empty() {
            rows.push(HomeRow {
                id: "latest".to_string(),
                title: "Ultime uscite".to_string(),
                items: latest.into_iter().take(20).collect(),
            });
        }
        if norm_filter == "all" && !top_movies.is_empty() {
            rows.push(HomeRow {
                id: "top-movies".to_string(),
                title: "Film più visti".to_string(),
                items: top_movies.into_iter().take(20).collect(),
            });
        }
        if norm_filter == "all" && !top_tv.is_empty() {
            rows.push(HomeRow {
                id: "top-tv".to_string(),
                title: "Serie TV popolari".to_string(),
                items: top_tv.into_iter().take(20).collect(),
            });
        }
        if !recent.is_empty() {
            rows.push(HomeRow {
                id: "recent".to_string(),
                title: "Aggiunti di recente".to_string(),
                items: recent.into_iter().take(20).collect(),
            });
        }
        if !action.is_empty() {
            rows.push(HomeRow {
                id: "genre-action".to_string(),
                title: "Azione ad alta tensione".to_string(),
                items: action.into_iter().take(18).collect(),
            });
        }
        if !scifi.is_empty() {
            rows.push(HomeRow {
                id: "genre-fantasy".to_string(),
                title: "Fantasy & Mondi straordinari".to_string(),
                items: scifi.into_iter().take(18).collect(),
            });
        }
        if !comedy.is_empty() {
            rows.push(HomeRow {
                id: "genre-comedy".to_string(),
                title: "Commedie da vedere".to_string(),
                items: comedy.into_iter().take(18).collect(),
            });
        }
        if !anim.is_empty() {
            rows.push(HomeRow {
                id: "genre-animation".to_string(),
                title: "Animazione".to_string(),
                items: anim.into_iter().take(18).collect(),
            });
        }

        let response = HomeResponse {
            hero: enriched_hero,
            hero_items,
            rows,
            genres,
        };
        self.home_cache.insert(
            norm_filter.to_string(),
            CacheEntry {
                timestamp: now,
                value: response.clone(),
            },
        );
        Ok(response)
    }

    pub async fn search(
        &self,
        query: &str,
        media_type: &str,
        genre_id: Option<i32>,
        page: i32,
        sort: &str,
    ) -> Result<SearchResponse, String> {
        let q = query.trim();
        let norm_type = match media_type.to_lowercase().as_str() {
            "movie" => "movie",
            "tv" => "tv",
            _ => "all",
        };
        let norm_sort = match sort.to_lowercase().as_str() {
            "release_date" => "release_date",
            "created_at" => "created_at",
            "score" => "score",
            _ => "views",
        };
        let genre_str = genre_id.map(|g| g.to_string()).unwrap_or_default();
        let cache_key = format!("{}|{}|{}|{}|{}", q.to_lowercase(), norm_type, genre_str, page, norm_sort);
        let now = now_ms();
        if let Some(entry) = self.search_cache.get(&cache_key) {
            if now.saturating_sub(entry.timestamp) < SEARCH_TTL_MS {
                return Ok(entry.value.clone());
            }
        }

        let res = if q.chars().count() >= 2 {
            let encoded: String = form_urlencoded::byte_serialize(q.as_bytes()).collect();
            let path = format!("/it/search?q={}", encoded);
            let (_, html) = DomainResolver::global().fetch_text(&path, false).await?;
            let props = self.extract_inertia_props(&html)?;
            let cdn = DomainResolver::global().current_cdn_url();
            let items: Vec<MediaItem> = props
                .get("titles")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|el| el.as_object().and_then(|o| Self::parse_media_item(o, &cdn)))
                        .filter(|item| norm_type == "all" || item.media_type == norm_type)
                        .collect()
                })
                .unwrap_or_default();
            let total = items.len() as i32;
            SearchResponse {
                items,
                total,
                page: 1,
                last_page: 1,
            }
        } else {
            let (items, total, last_page) = self
                .fetch_archive_json(Some(norm_type), norm_sort, genre_id, page.max(1))
                .await?;
            SearchResponse {
                items,
                total,
                page,
                last_page,
            }
        };

        self.search_cache.insert(
            cache_key,
            CacheEntry {
                timestamp: now,
                value: res.clone(),
            },
        );
        if self.search_cache.len() > 150 {
            self.search_cache.clear();
        }
        Ok(res)
    }

    fn parse_episodes(loaded_season: Option<&Map<String, Value>>, cdn_url: &str) -> Vec<EpisodeItem> {
        let Some(eps) = loaded_season
            .and_then(|s| s.get("episodes"))
            .and_then(|v| v.as_array())
        else {
            return Vec::new();
        };

        let mut list: Vec<EpisodeItem> = eps
            .iter()
            .filter_map(|el| {
                let o = el.as_object()?;
                let id = Self::json_int(o.get("id"));
                if id == 0 {
                    return None;
                }
                let number = Self::json_int(o.get("number"));
                let raw_name = Self::json_str(o.get("name"));
                let name = if raw_name.is_empty() {
                    format!("Episodio {}", number)
                } else {
                    raw_name
                };
                let plot = Self::json_str(o.get("plot"));
                let duration = Self::json_int(o.get("duration"));
                let images = o.get("images").and_then(|v| v.as_array());
                let cover = Self::pick_image(
                    images,
                    cdn_url,
                    &[("cover", None), ("background", None), ("poster", None)],
                );
                Some(EpisodeItem {
                    id,
                    number,
                    name,
                    plot,
                    duration,
                    cover,
                })
            })
            .collect();

        list.sort_by_key(|e| e.number);
        list
    }

    pub async fn get_title_detail(
        &self,
        id: i32,
        slug: &str,
        force_refresh: bool,
    ) -> Result<TitleDetail, String> {
        let cache_key = format!("{}-{}", id, slug);
        let now = now_ms();
        if !force_refresh {
            if let Some(entry) = self.detail_cache.get(&cache_key) {
                if now.saturating_sub(entry.timestamp) < DETAIL_TTL_MS {
                    return Ok(entry.value.clone());
                }
            }
        }

        let path = if !slug.trim().is_empty() {
            format!("/it/titles/{}-{}", id, slug)
        } else {
            format!("/it/titles/{}", id)
        };
        let (_, html) = DomainResolver::global().fetch_text(&path, false).await?;
        let props = self.extract_inertia_props(&html)?;
        let cdn = DomainResolver::global().current_cdn_url();
        let title_obj = props
            .get("title")
            .and_then(|v| v.as_object())
            .ok_or_else(|| "Dettaglio titolo non trovato".to_string())?;

        let base = Self::parse_media_item(title_obj, &cdn)
            .ok_or_else(|| "Impossibile leggere i dati del titolo".to_string())?;

        let genres: Vec<GenreItem> = title_obj
            .get("genres")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|el| {
                        let o = el.as_object()?;
                        let gid = Self::json_int(o.get("id"));
                        let gname = Self::json_str(o.get("name"));
                        if !gname.is_empty() {
                            Some(GenreItem { id: gid, name: gname })
                        } else {
                            None
                        }
                    })
                    .collect()
            })
            .unwrap_or_default();

        let cast: Vec<String> = title_obj
            .get("main_actors")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|el| {
                        let n = Self::json_str(el.as_object().and_then(|o| o.get("name")));
                        if n.is_empty() { None } else { Some(n) }
                    })
                    .take(8)
                    .collect()
            })
            .unwrap_or_default();

        let directors: Vec<String> = title_obj
            .get("main_directors")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|el| {
                        let n = Self::json_str(el.as_object().and_then(|o| o.get("name")));
                        if n.is_empty() { None } else { Some(n) }
                    })
                    .take(4)
                    .collect()
            })
            .unwrap_or_default();

        let mut seasons: Vec<SeasonInfo> = title_obj
            .get("seasons")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|el| {
                        let o = el.as_object()?;
                        let sid = Self::json_int(o.get("id"));
                        let num = Self::json_int(o.get("number"));
                        let raw_name = Self::json_str(o.get("name"));
                        let name = if raw_name.is_empty() {
                            format!("Stagione {}", num)
                        } else {
                            raw_name
                        };
                        let episodes_count = Self::json_int(o.get("episodes_count"));
                        Some(SeasonInfo {
                            id: sid,
                            number: num,
                            name,
                            episodes_count,
                        })
                    })
                    .collect()
            })
            .unwrap_or_default();
        seasons.sort_by_key(|s| s.number);

        let loaded_season = props.get("loadedSeason").and_then(|v| v.as_object());
        let loaded_season_number = loaded_season
            .and_then(|s| Self::json_opt_int(s.get("number")))
            .filter(|&n| n > 0)
            .unwrap_or(1);
        let episodes = Self::parse_episodes(loaded_season, &cdn);

        let related_arr = props.get("related").and_then(|v| v.as_array()).or_else(|| {
            props
                .get("sliders")
                .and_then(|v| v.as_array())
                .and_then(|arr| arr.first())
                .and_then(|el| el.as_object())
                .and_then(|o| o.get("titles"))
                .and_then(|v| v.as_array())
        });
        let related: Vec<MediaItem> = related_arr
            .map(|arr| {
                arr.iter()
                    .filter_map(|el| el.as_object().and_then(|o| Self::parse_media_item(o, &cdn)))
                    .filter(|item| item.id != id)
                    .take(12)
                    .collect()
            })
            .unwrap_or_default();

        let preview_obj = title_obj.get("preview").and_then(|v| v.as_object());
        let preview_viewable = preview_obj
            .and_then(|p| p.get("is_viewable"))
            .map(|v| match v {
                Value::Bool(b) => *b,
                Value::Number(n) => n.as_i64() == Some(1),
                Value::String(s) => s.trim() == "1" || s.trim().eq_ignore_ascii_case("true"),
                _ => false,
            })
            .unwrap_or(false);
        let preview_embed_url = if preview_viewable {
            Self::json_str(preview_obj.and_then(|p| p.get("embed_url")))
        } else {
            String::new()
        };
        let has_preview = preview_embed_url.starts_with("https://vixcloud.");
        let preview_zoom = Self::json_int(preview_obj.and_then(|p| p.get("zoom_factor")));
        if has_preview {
            self.preview_embed_cache.insert(
                id,
                CacheEntry {
                    timestamp: now,
                    value: preview_embed_url,
                },
            );
        } else {
            self.preview_embed_cache.remove(&id);
        }

        let detail = TitleDetail {
            id: base.id,
            slug: base.slug,
            name: base.name,
            media_type: base.media_type,
            plot: Self::json_str(title_obj.get("plot")),
            year: base.year,
            score: base.score,
            runtime: Self::json_int(title_obj.get("runtime")),
            quality: base.quality,
            age: Self::json_opt_int(title_obj.get("age")),
            cover: base.cover,
            backdrop: base.backdrop,
            poster: base.poster,
            genres,
            cast,
            directors,
            seasons,
            loaded_season_number,
            episodes,
            related,
            has_preview,
            preview_zoom,
        };

        self.detail_cache.insert(
            cache_key,
            CacheEntry {
                timestamp: now,
                value: detail.clone(),
            },
        );
        Ok(detail)
    }

    pub async fn get_preview_embed_url(
        &self,
        id: i32,
        slug: &str,
        force_refresh: bool,
    ) -> Result<Option<String>, String> {
        let now = now_ms();
        if !force_refresh {
            if let Some(entry) = self.preview_embed_cache.get(&id) {
                if now.saturating_sub(entry.timestamp) < DETAIL_TTL_MS {
                    return Ok(Some(entry.value.clone()));
                }
            }
        }

        let detail = self.get_title_detail(id, slug, force_refresh).await?;
        if !detail.has_preview {
            return Ok(None);
        }
        if let Some(entry) = self.preview_embed_cache.get(&id) {
            return Ok(Some(entry.value.clone()));
        }
        let _ = self.get_title_detail(id, slug, true).await?;
        Ok(self.preview_embed_cache.get(&id).map(|e| e.value.clone()))
    }

    pub async fn get_season_episodes(
        &self,
        id: i32,
        slug: &str,
        season_number: i32,
    ) -> Result<SeasonEpisodesResponse, String> {
        let cache_key = format!("{}-{}-s{}", id, slug, season_number);
        let now = now_ms();
        if let Some(entry) = self.season_cache.get(&cache_key) {
            if now.saturating_sub(entry.timestamp) < DETAIL_TTL_MS {
                return Ok(entry.value.clone());
            }
        }

        let path = format!("/it/titles/{}-{}/season-{}", id, slug, season_number);
        let (_, html) = DomainResolver::global().fetch_text(&path, false).await?;
        let props = self.extract_inertia_props(&html)?;
        let cdn = DomainResolver::global().current_cdn_url();
        let loaded_season = props.get("loadedSeason").and_then(|v| v.as_object());
        let episodes = Self::parse_episodes(loaded_season, &cdn);

        let res = SeasonEpisodesResponse {
            title_id: id,
            season_number,
            episodes,
        };
        self.season_cache.insert(
            cache_key,
            CacheEntry {
                timestamp: now,
                value: res.clone(),
            },
        );
        Ok(res)
    }
}
