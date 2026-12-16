use crate::domain_resolver::{now_ms, DomainResolver, USER_AGENT};
use crate::stream_resolver::StreamResolver;
use dashmap::DashMap;
use regex::Regex;
use reqwest::header::{ACCEPT, REFERER, USER_AGENT as HEADER_USER_AGENT};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::Duration;
use tokio::sync::{Mutex, RwLock, Semaphore};
use tokio::task::JoinHandle;
use url::Url;

const MAX_ATTEMPTS: usize = 6;
const MAX_TOKEN_REFRESHES: usize = 3;
const SEGMENT_WORKERS: usize = 4;
const RETRY_DELAYS_MS: [u64; 6] = [800, 1800, 3500, 6000, 10000, 15000];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadItem {
    pub key: String,
    pub title_id: i32,
    #[serde(default)]
    pub slug: String,
    pub title_name: String,
    #[serde(rename = "type", default = "default_movie")]
    pub media_type: String,
    #[serde(default)]
    pub cover: String,
    #[serde(default)]
    pub year: String,
    pub season_number: Option<i32>,
    pub episode_id: Option<i32>,
    pub episode_number: Option<i32>,
    #[serde(default)]
    pub episode_name: String,
    #[serde(default = "default_queued")]
    pub status: String,
    #[serde(default)]
    pub progress: i32,
    #[serde(default)]
    pub bytes_downloaded: u64,
    #[serde(default)]
    pub total_segments: usize,
    #[serde(default)]
    pub downloaded_segments: usize,
    #[serde(default)]
    pub created_at: u64,
    #[serde(default)]
    pub error: String,
}

fn default_movie() -> String {
    "movie".to_string()
}
fn default_queued() -> String {
    "queued".to_string()
}

#[derive(Debug, Serialize)]
pub struct DownloadListResponse {
    pub items: Vec<DownloadItem>,
}

#[derive(Debug, Serialize)]
pub struct DownloadStartResponse {
    pub ok: bool,
    pub item: DownloadItem,
}

pub struct DownloadStartParams {
    pub title_id: i32,
    pub slug: String,
    pub title_name: String,
    pub media_type: String,
    pub cover: String,
    pub year: String,
    pub season_number: Option<i32>,
    pub episode_id: Option<i32>,
    pub episode_number: Option<i32>,
    pub episode_name: String,
}

enum FetchError {
    HttpStatus(u16, String),
    Network(String),
}

impl FetchError {
    fn into_message(self) -> String {
        match self {
            FetchError::HttpStatus(code, _) => format!("Errore server (HTTP {}) · riprova", code),
            FetchError::Network(msg) => msg,
        }
    }
}

struct DownloadTask {
    local_filename: String,
    remote_url: RwLock<String>,
    target_path: PathBuf,
    optional: bool,
}

struct ResolvedPackage {
    referer: String,
    out_master: Vec<String>,
    rewritten_pls: Vec<(String, String)>,
    tasks: Vec<Arc<DownloadTask>>,
}

pub struct OfflineDownloadManager {
    root_dir: PathBuf,
    download_client: Client,
    items: DashMap<String, DownloadItem>,
    active_tasks: DashMap<String, JoinHandle<()>>,
    // Sequential Netflix-style queue prevents CDN throttling & connection resets
    slots: Arc<Semaphore>,
}

static INSTANCE: OnceLock<Arc<OfflineDownloadManager>> = OnceLock::new();

fn downloads_root_dir() -> PathBuf {
    let base = if let Ok(p) = std::env::var("LOCALAPPDATA") {
        PathBuf::from(p)
    } else if let Ok(p) = std::env::var("XDG_DATA_HOME") {
        PathBuf::from(p)
    } else if let Ok(p) = std::env::var("HOME") {
        PathBuf::from(p).join(".local").join("share")
    } else {
        std::env::temp_dir()
    };
    base.join("Luma").join("downloads")
}

fn is_safe_key(k: &str) -> bool {
    !k.is_empty()
        && k.len() <= 64
        && k.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
}

fn is_safe_filename(f: &str) -> bool {
    !f.is_empty()
        && f.len() <= 80
        && !f.contains("..")
        && f.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

pub fn make_download_key(title_id: i32, episode_id: Option<i32>) -> String {
    match episode_id {
        Some(eid) if eid > 0 => format!("e_{}_{}", title_id, eid),
        _ => format!("m_{}", title_id),
    }
}

fn referer_for(url: &str) -> String {
    if let Ok(u) = Url::parse(url) {
        if let Some(host) = u.host_str() {
            if host.to_ascii_lowercase().contains("vixcloud") {
                return format!("{}://{}/", u.scheme(), host);
            }
        }
    }
    "https://vixcloud.cc/".to_string()
}

fn jitter_ms(seed: usize) -> u64 {
    ((now_ms().wrapping_add((seed as u64).wrapping_mul(131))) % 380) + 120
}

fn persist_meta_sync(root_dir: &Path, item: &DownloadItem) {
    let dir = root_dir.join(&item.key);
    let _ = fs::create_dir_all(&dir);
    if let Ok(serialized) = serde_json::to_string(item) {
        let part = dir.join("meta.json.part");
        let dst = dir.join("meta.json");
        if fs::write(&part, &serialized).is_ok() {
            if fs::rename(&part, &dst).is_err() {
                let _ = fs::write(&dst, &serialized);
                let _ = fs::remove_file(&part);
            }
        }
    }
}

fn cleanup_part_files(dir: &Path) {
    if let Ok(entries) = fs::read_dir(dir) {
        for e in entries.flatten() {
            let p = e.path();
            if p.file_name()
                .and_then(|n| n.to_str())
                .map(|s| s.ends_with(".part"))
                .unwrap_or(false)
            {
                let _ = fs::remove_file(p);
            }
        }
    }
}

impl OfflineDownloadManager {
    pub fn global() -> Arc<Self> {
        INSTANCE
            .get_or_init(|| {
                let root = downloads_root_dir();
                let _ = fs::create_dir_all(&root);
                let items = DashMap::new();
                if let Ok(entries) = fs::read_dir(&root) {
                    for entry in entries.flatten() {
                        let path = entry.path();
                        if !path.is_dir() {
                            continue;
                        }
                        cleanup_part_files(&path);
                        let meta = path.join("meta.json");
                        if !meta.is_file() {
                            let _ = fs::remove_dir_all(&path);
                            continue;
                        }
                        if let Ok(raw) = fs::read_to_string(&meta) {
                            if let Ok(mut parsed) = serde_json::from_str::<DownloadItem>(&raw) {
                                if parsed.status == "completed" && path.join("master.m3u8").is_file() {
                                    items.insert(parsed.key.clone(), parsed);
                                    continue;
                                }
                                if parsed.status == "error" {
                                    items.insert(parsed.key.clone(), parsed);
                                    continue;
                                }
                                // Interrupted mid-download: keep partial segments so Retry resumes cleanly
                                let partial_bytes: u64 = fs::read_dir(&path)
                                    .ok()
                                    .map(|rd| {
                                        rd.flatten()
                                            .filter(|e| {
                                                let n = e.file_name();
                                                let s = n.to_string_lossy();
                                                !s.ends_with(".json") && !s.ends_with(".m3u8")
                                            })
                                            .filter_map(|e| e.metadata().ok().map(|m| m.len()))
                                            .sum()
                                    })
                                    .unwrap_or(0);
                                if partial_bytes > 0 {
                                    parsed.status = "error".to_string();
                                    parsed.bytes_downloaded = partial_bytes;
                                    parsed.error = "Download interrotto · tocca per riprendere".to_string();
                                    persist_meta_sync(&root, &parsed);
                                    items.insert(parsed.key.clone(), parsed);
                                    continue;
                                }
                            }
                        }
                        let _ = fs::remove_dir_all(&path);
                    }
                }

                // Dedicated reqwest client for large HLS segments:
                // generous connect + read timeout, NO short total call timeout!
                let download_client = Client::builder()
                    .dns_resolver(DomainResolver::global().doh())
                    .redirect(reqwest::redirect::Policy::limited(10))
                    .connect_timeout(Duration::from_secs(15))
                    .read_timeout(Duration::from_secs(60))
                    .pool_max_idle_per_host(10)
                    .build()
                    .unwrap_or_else(|_| DomainResolver::global().client().clone());

                Arc::new(Self {
                    root_dir: root,
                    download_client,
                    items,
                    active_tasks: DashMap::new(),
                    slots: Arc::new(Semaphore::new(1)),
                })
            })
            .clone()
    }

    pub fn list(&self) -> Vec<DownloadItem> {
        let mut out: Vec<DownloadItem> = self.items.iter().map(|e| e.value().clone()).collect();
        out.sort_by(|a, b| b.created_at.cmp(&a.created_at));
        out
    }

    pub fn get_media_file(&self, key: &str, filename: &str) -> Option<PathBuf> {
        if !is_safe_key(key) || !is_safe_filename(filename) {
            return None;
        }
        let path = self.root_dir.join(key).join(filename);
        if path.is_file() {
            Some(path)
        } else {
            None
        }
    }

    pub fn start(self: &Arc<Self>, params: DownloadStartParams) -> DownloadItem {
        let key = make_download_key(params.title_id, params.episode_id);
        let prev = self.items.get(&key).map(|e| e.value().clone());
        if let Some(ref existing) = prev {
            if matches!(
                existing.status.as_str(),
                "completed" | "downloading" | "resolving" | "queued"
            ) {
                return existing.clone();
            }
        }

        let initial = DownloadItem {
            key: key.clone(),
            title_id: params.title_id,
            slug: params.slug,
            title_name: if params.title_name.trim().is_empty() {
                format!("Titolo #{}", params.title_id)
            } else {
                params.title_name
            },
            media_type: if params.media_type == "tv" {
                "tv".to_string()
            } else {
                "movie".to_string()
            },
            cover: params.cover,
            year: params.year,
            season_number: params.season_number,
            episode_id: params.episode_id,
            episode_number: params.episode_number,
            episode_name: params.episode_name,
            status: "queued".to_string(),
            progress: prev.as_ref().map(|p| p.progress.clamp(0, 98)).unwrap_or(0),
            bytes_downloaded: prev.as_ref().map(|p| p.bytes_downloaded).unwrap_or(0),
            total_segments: prev.as_ref().map(|p| p.total_segments).unwrap_or(0),
            downloaded_segments: prev.as_ref().map(|p| p.downloaded_segments).unwrap_or(0),
            created_at: prev
                .as_ref()
                .map(|p| p.created_at)
                .filter(|&ts| ts > 0)
                .unwrap_or_else(now_ms),
            error: String::new(),
        };

        self.items.insert(key.clone(), initial.clone());
        persist_meta_sync(&self.root_dir, &initial);

        let mgr = self.clone();
        let key_clone = key.clone();
        let init_clone = initial.clone();
        let handle = tokio::spawn(async move {
            let permit = match mgr.slots.clone().acquire_owned().await {
                Ok(p) => p,
                Err(_) => return,
            };
            mgr.run_download_job(&key_clone, &init_clone).await;
            drop(permit);
            mgr.active_tasks.remove(&key_clone);
        });
        self.active_tasks.insert(key, handle);
        initial
    }

    pub fn cancel(&self, key: &str) -> bool {
        if !is_safe_key(key) {
            return false;
        }
        if let Some((_, handle)) = self.active_tasks.remove(key) {
            handle.abort();
        }
        self.items.remove(key);
        let dir = self.root_dir.join(key);
        let _ = fs::remove_dir_all(&dir);
        true
    }

    pub fn delete(&self, key: Option<&str>, title_id: Option<i32>) -> bool {
        if let Some(k) = key.filter(|s| !s.is_empty()) {
            return self.cancel(k);
        }
        if let Some(tid) = title_id.filter(|&id| id > 0) {
            let matching: Vec<String> = self
                .items
                .iter()
                .filter(|e| e.value().title_id == tid)
                .map(|e| e.key().clone())
                .collect();
            for k in matching {
                self.cancel(&k);
            }
            return true;
        }
        false
    }

    fn update_item<F>(&self, key: &str, persist: bool, f: F)
    where
        F: FnOnce(&mut DownloadItem),
    {
        if let Some(mut entry) = self.items.get_mut(key) {
            f(entry.value_mut());
            if persist || entry.status == "completed" || entry.status == "error" {
                persist_meta_sync(&self.root_dir, entry.value());
            }
        }
    }

    async fn http_get_bytes_once(&self, url: &str, referer: &str) -> Result<Vec<u8>, FetchError> {
        let resp = self
            .download_client
            .get(url)
            .header(HEADER_USER_AGENT, USER_AGENT)
            .header(REFERER, referer)
            .header(ACCEPT, "*/*")
            .send()
            .await
            .map_err(|e| {
                if e.is_timeout() {
                    FetchError::Network("Connessione lenta o interrotta · riprova".to_string())
                } else {
                    FetchError::Network(format!("Errore rete: {}", e))
                }
            })?;
        let status = resp.status();
        if !status.is_success() {
            return Err(FetchError::HttpStatus(
                status.as_u16(),
                format!("HTTP {}", status.as_u16()),
            ));
        }
        let bytes = resp
            .bytes()
            .await
            .map_err(|e| FetchError::Network(format!("Connessione interrotta: {}", e)))?;
        if bytes.is_empty() {
            return Err(FetchError::Network("Segmento vuoto ricevuto".to_string()));
        }
        Ok(bytes.to_vec())
    }

    async fn http_get_text_with_retry(&self, url: &str, referer: &str) -> Result<String, String> {
        let mut last_err = String::from("Connessione interrotta");
        for attempt in 0..MAX_ATTEMPTS {
            match self.http_get_bytes_once(url, referer).await {
                Ok(b) => return Ok(String::from_utf8_lossy(&b).into_owned()),
                Err(FetchError::HttpStatus(code, msg)) => {
                    if matches!(code, 401 | 403 | 404 | 410) {
                        return Err(format!("Errore server (HTTP {})", code));
                    }
                    last_err = msg;
                }
                Err(FetchError::Network(msg)) => {
                    last_err = msg;
                }
            }
            if attempt + 1 < MAX_ATTEMPTS {
                let d = RETRY_DELAYS_MS[attempt.min(RETRY_DELAYS_MS.len() - 1)] + jitter_ms(attempt);
                tokio::time::sleep(Duration::from_millis(d)).await;
            }
        }
        Err(last_err)
    }

    fn resolve_url(base_url: &str, rel: &str) -> Result<String, String> {
        let trimmed = rel.trim();
        if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
            return Ok(trimmed.to_string());
        }
        let base = Url::parse(base_url).map_err(|e| format!("URL base non valido: {}", e))?;
        base.join(trimmed)
            .map(|u| u.to_string())
            .map_err(|e| format!("URL relativo non valido: {}", e))
    }

    async fn resolve_package(
        &self,
        initial: &DownloadItem,
        item_dir: &Path,
    ) -> Result<ResolvedPackage, String> {
        let stream = StreamResolver::global()
            .resolve_hls(initial.title_id, initial.episode_id, true)
            .await?;
        let master_url = stream.hls_url;
        let referer = referer_for(&master_url);
        let master_text = self.http_get_text_with_retry(&master_url, &referer).await?;
        let master_lines: Vec<&str> = master_text.lines().collect();

        static URI_RE: OnceLock<Regex> = OnceLock::new();
        static BW_RE: OnceLock<Regex> = OnceLock::new();
        static AUDIO_GRP_RE: OnceLock<Regex> = OnceLock::new();
        static SUBS_GRP_RE: OnceLock<Regex> = OnceLock::new();
        static MTYPE_RE: OnceLock<Regex> = OnceLock::new();
        static GRPID_RE: OnceLock<Regex> = OnceLock::new();
        static LANG_RE: OnceLock<Regex> = OnceLock::new();
        static NAME_RE: OnceLock<Regex> = OnceLock::new();
        static DEF_RE: OnceLock<Regex> = OnceLock::new();
        static STRIP_AUDIO_RE: OnceLock<Regex> = OnceLock::new();
        static STRIP_SUBS_RE: OnceLock<Regex> = OnceLock::new();

        let uri_re = URI_RE.get_or_init(|| Regex::new(r#"URI="([^"]+)""#).unwrap());
        let bw_re = BW_RE.get_or_init(|| Regex::new(r"BANDWIDTH=(\d+)").unwrap());
        let audio_grp_re = AUDIO_GRP_RE.get_or_init(|| Regex::new(r#"AUDIO="([^"]+)""#).unwrap());
        let subs_grp_re = SUBS_GRP_RE.get_or_init(|| Regex::new(r#"SUBTITLES="([^"]+)""#).unwrap());
        let mtype_re = MTYPE_RE.get_or_init(|| Regex::new(r"TYPE=([A-Z-]+)").unwrap());
        let grpid_re = GRPID_RE.get_or_init(|| Regex::new(r#"GROUP-ID="([^"]+)""#).unwrap());
        let lang_re = LANG_RE.get_or_init(|| Regex::new(r#"LANGUAGE="([^"]+)""#).unwrap());
        let name_re = NAME_RE.get_or_init(|| Regex::new(r#"NAME="([^"]+)""#).unwrap());
        let def_re = DEF_RE.get_or_init(|| Regex::new(r"DEFAULT=(YES|NO)").unwrap());
        let strip_audio_re = STRIP_AUDIO_RE.get_or_init(|| Regex::new(r#",?AUDIO="[^"]+""#).unwrap());
        let strip_subs_re = STRIP_SUBS_RE.get_or_init(|| Regex::new(r#",?SUBTITLES="[^"]+""#).unwrap());

        struct PreparedPlaylist {
            local_name: String,
            base_url: String,
            lines: Vec<String>,
            prefix: String,
            optional: bool,
        }

        let mut playlists: Vec<PreparedPlaylist> = Vec::new();
        let mut out_master: Vec<String> = Vec::new();

        let is_master = master_lines
            .iter()
            .any(|l| l.trim().starts_with("#EXT-X-STREAM-INF"));

        if !is_master {
            playlists.push(PreparedPlaylist {
                local_name: "video.m3u8".to_string(),
                base_url: master_url.clone(),
                lines: master_lines.iter().map(|s| s.to_string()).collect(),
                prefix: "v".to_string(),
                optional: false,
            });
            out_master.push("#EXTM3U".to_string());
            out_master.push("#EXT-X-VERSION:3".to_string());
            out_master.push("#EXT-X-STREAM-INF:BANDWIDTH=4000000".to_string());
            out_master.push("video.m3u8".to_string());
        } else {
            let mut best_inf = String::new();
            let mut best_url = String::new();
            let mut best_bw: i64 = -1;

            for (i, raw) in master_lines.iter().enumerate() {
                let line = raw.trim();
                if line.starts_with("#EXT-X-STREAM-INF") {
                    let bw = bw_re
                        .captures(line)
                        .and_then(|c| c.get(1))
                        .and_then(|m| m.as_str().parse::<i64>().ok())
                        .unwrap_or(0);
                    let mut next_u = "";
                    for cand in master_lines.iter().skip(i + 1) {
                        let t = cand.trim();
                        if !t.is_empty() && !t.starts_with('#') {
                            next_u = t;
                            break;
                        }
                    }
                    if !next_u.is_empty() && bw >= best_bw {
                        best_bw = bw;
                        best_inf = line.to_string();
                        best_url = Self::resolve_url(&master_url, next_u)?;
                    }
                }
            }
            if best_url.is_empty() {
                return Err("Nessun flusso video trovato".to_string());
            }

            let target_audio = audio_grp_re
                .captures(&best_inf)
                .and_then(|c| c.get(1))
                .map(|m| m.as_str().to_string())
                .unwrap_or_default();
            let target_subs = subs_grp_re
                .captures(&best_inf)
                .and_then(|c| c.get(1))
                .map(|m| m.as_str().to_string())
                .unwrap_or_default();

            struct TrackDef {
                raw_line: String,
                uri: String,
                score: i32,
            }

            let mut audio_tracks: Vec<TrackDef> = Vec::new();
            let mut sub_tracks: Vec<TrackDef> = Vec::new();

            for raw in &master_lines {
                let line = raw.trim();
                if !line.starts_with("#EXT-X-MEDIA:") {
                    continue;
                }
                let mtype = match mtype_re.captures(line).and_then(|c| c.get(1)) {
                    Some(m) => m.as_str(),
                    None => continue,
                };
                let uri_rel = match uri_re.captures(line).and_then(|c| c.get(1)) {
                    Some(m) => m.as_str(),
                    None => continue,
                };
                let grp = grpid_re
                    .captures(line)
                    .and_then(|c| c.get(1))
                    .map(|m| m.as_str())
                    .unwrap_or("");
                let lang = lang_re
                    .captures(line)
                    .and_then(|c| c.get(1))
                    .map(|m| m.as_str().to_ascii_lowercase())
                    .unwrap_or_default();
                let name = name_re
                    .captures(line)
                    .and_then(|c| c.get(1))
                    .map(|m| m.as_str().to_ascii_lowercase())
                    .unwrap_or_default();
                let is_def = def_re
                    .captures(line)
                    .and_then(|c| c.get(1))
                    .map(|m| m.as_str() == "YES")
                    .unwrap_or(false);
                let hay = format!("{} {}", lang, name);
                let score = if hay.contains("it") || hay.contains("ita") {
                    0
                } else if is_def {
                    1
                } else if hay.contains("en") || hay.contains("eng") {
                    2
                } else {
                    3
                };
                let abs_uri = Self::resolve_url(&master_url, uri_rel)?;
                let def = TrackDef {
                    raw_line: line.to_string(),
                    uri: abs_uri,
                    score,
                };
                if mtype == "AUDIO" && (target_audio.is_empty() || grp == target_audio) {
                    audio_tracks.push(def);
                } else if mtype == "SUBTITLES" && (target_subs.is_empty() || grp == target_subs) {
                    sub_tracks.push(def);
                }
            }

            audio_tracks.sort_by_key(|t| t.score);
            sub_tracks.sort_by_key(|t| t.score);
            audio_tracks.truncate(2);
            sub_tracks.truncate(3);

            out_master.push("#EXTM3U".to_string());
            out_master.push("#EXT-X-VERSION:3".to_string());
            out_master.push("#EXT-X-INDEPENDENT-SEGMENTS".to_string());

            let mut kept_audio = 0usize;
            for (idx, tr) in audio_tracks.iter().enumerate() {
                let local_pl = format!("audio_{}.m3u8", idx);
                let text = self.http_get_text_with_retry(&tr.uri, &referer).await?;
                playlists.push(PreparedPlaylist {
                    local_name: local_pl.clone(),
                    base_url: tr.uri.clone(),
                    lines: text.lines().map(|s| s.to_string()).collect(),
                    prefix: format!("a{}", idx),
                    optional: false,
                });
                let rewritten = uri_re
                    .replace(&tr.raw_line, format!(r#"URI="{}""#, local_pl))
                    .into_owned();
                out_master.push(rewritten);
                kept_audio += 1;
            }

            let mut kept_subs = 0usize;
            for (idx, tr) in sub_tracks.iter().enumerate() {
                let local_pl = format!("sub_{}.m3u8", idx);
                if let Ok(text) = self.http_get_text_with_retry(&tr.uri, &referer).await {
                    playlists.push(PreparedPlaylist {
                        local_name: local_pl.clone(),
                        base_url: tr.uri.clone(),
                        lines: text.lines().map(|s| s.to_string()).collect(),
                        prefix: format!("s{}", idx),
                        optional: true,
                    });
                    let rewritten = uri_re
                        .replace(&tr.raw_line, format!(r#"URI="{}""#, local_pl))
                        .into_owned();
                    out_master.push(rewritten);
                    kept_subs += 1;
                }
            }

            let video_text = self.http_get_text_with_retry(&best_url, &referer).await?;
            playlists.push(PreparedPlaylist {
                local_name: "video.m3u8".to_string(),
                base_url: best_url,
                lines: video_text.lines().map(|s| s.to_string()).collect(),
                prefix: "v".to_string(),
                optional: false,
            });

            let mut final_inf = best_inf;
            if kept_audio == 0 {
                final_inf = strip_audio_re.replace_all(&final_inf, "").into_owned();
            }
            if kept_subs == 0 {
                final_inf = strip_subs_re.replace_all(&final_inf, "").into_owned();
            }
            out_master.push(final_inf);
            out_master.push("video.m3u8".to_string());
        }

        let mut tasks: Vec<Arc<DownloadTask>> = Vec::new();
        let mut key_map: HashMap<String, String> = HashMap::new();
        let mut rewritten_pls: Vec<(String, String)> = Vec::new();

        for pl in &playlists {
            let mut out_lines: Vec<String> = Vec::with_capacity(pl.lines.len());
            let mut seg_idx: usize = 0;
            let mut map_idx: usize = 0;
            for raw in &pl.lines {
                let line = raw.trim();
                if line.is_empty() {
                    continue;
                }
                if line.starts_with("#EXT-X-KEY:") || line.starts_with("#EXT-X-MAP:") {
                    if let Some(m) = uri_re.captures(line).and_then(|c| c.get(1)) {
                        let abs = Self::resolve_url(&pl.base_url, m.as_str())?;
                        let local_name = if line.starts_with("#EXT-X-KEY:") {
                            if let Some(existing) = key_map.get(&abs) {
                                existing.clone()
                            } else {
                                let fname = format!("key_{}.bin", key_map.len());
                                key_map.insert(abs.clone(), fname.clone());
                                tasks.push(Arc::new(DownloadTask {
                                    local_filename: fname.clone(),
                                    remote_url: RwLock::new(abs),
                                    target_path: item_dir.join(&fname),
                                    optional: pl.optional,
                                }));
                                fname
                            }
                        } else {
                            let fname = format!("{}_init_{}.mp4", pl.prefix, map_idx);
                            map_idx += 1;
                            tasks.push(Arc::new(DownloadTask {
                                local_filename: fname.clone(),
                                remote_url: RwLock::new(abs),
                                target_path: item_dir.join(&fname),
                                optional: pl.optional,
                            }));
                            fname
                        };
                        let rewritten = uri_re
                            .replace(line, format!(r#"URI="{}""#, local_name))
                            .into_owned();
                        out_lines.push(rewritten);
                    } else {
                        out_lines.push(line.to_string());
                    }
                    continue;
                }
                if line.starts_with('#') {
                    out_lines.push(line.to_string());
                    continue;
                }
                let abs = Self::resolve_url(&pl.base_url, line)?;
                let clean_path = abs.split('?').next().unwrap_or("").to_ascii_lowercase();
                let ext = if pl.prefix.starts_with('s') {
                    "vtt"
                } else if clean_path.ends_with(".m4s") {
                    "m4s"
                } else if clean_path.ends_with(".mp4") {
                    "mp4"
                } else {
                    "ts"
                };
                let fname = format!("{}_{:05}.{}", pl.prefix, seg_idx, ext);
                seg_idx += 1;
                tasks.push(Arc::new(DownloadTask {
                    local_filename: fname.clone(),
                    remote_url: RwLock::new(abs),
                    target_path: item_dir.join(&fname),
                    optional: pl.optional,
                }));
                out_lines.push(fname);
            }
            rewritten_pls.push((pl.local_name.clone(), out_lines.join("\n")));
        }

        Ok(ResolvedPackage {
            referer,
            out_master,
            rewritten_pls,
            tasks,
        })
    }

    async fn run_download_job(self: &Arc<Self>, key: &str, initial: &DownloadItem) {
        let item_dir = self.root_dir.join(key);
        let res = self.run_download_inner(key, initial, &item_dir).await;
        if let Err(err) = res {
            // Preserve completed segment checkpoints on disk so Retry resumes right where it stopped!
            cleanup_part_files(&item_dir);
            self.update_item(key, true, |it| {
                it.status = "error".to_string();
                it.error = err.chars().take(140).collect();
            });
        }
    }

    async fn run_download_inner(
        self: &Arc<Self>,
        key: &str,
        initial: &DownloadItem,
        item_dir: &Path,
    ) -> Result<(), String> {
        tokio::fs::create_dir_all(item_dir)
            .await
            .map_err(|e| format!("Impossibile creare cartella: {}", e))?;
        cleanup_part_files(item_dir);

        self.update_item(key, true, |it| {
            it.status = "resolving".to_string();
            it.progress = it.progress.max(1);
            it.error.clear();
        });

        let pkg = Arc::new(RwLock::new(self.resolve_package(initial, item_dir).await?));
        let all_tasks = pkg.read().await.tasks.clone();
        let total = all_tasks.len().max(1);

        let done_count = Arc::new(AtomicUsize::new(0));
        let total_bytes = Arc::new(AtomicU64::new(0));
        let mut pending: Vec<Arc<DownloadTask>> = Vec::with_capacity(all_tasks.len());

        for t in all_tasks {
            if let Ok(meta) = tokio::fs::metadata(&t.target_path).await {
                if meta.is_file() && meta.len() > 0 {
                    done_count.fetch_add(1, Ordering::Relaxed);
                    total_bytes.fetch_add(meta.len(), Ordering::Relaxed);
                    continue;
                }
            }
            pending.push(t);
        }

        let start_done = done_count.load(Ordering::Relaxed);
        let start_bytes = total_bytes.load(Ordering::Relaxed);
        let start_pct = (((start_done * 98) / total) as i32 + 1).clamp(2, 99);
        self.update_item(key, true, |it| {
            it.status = "downloading".to_string();
            it.progress = start_pct;
            it.total_segments = total;
            it.downloaded_segments = start_done;
            it.bytes_downloaded = start_bytes;
        });

        let pending = Arc::new(pending);
        let cursor = Arc::new(AtomicUsize::new(0));
        let aborted = Arc::new(AtomicBool::new(false));
        let first_error: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));
        let refresh_mutex = Arc::new(Mutex::new(()));
        let refresh_gen = Arc::new(AtomicUsize::new(0));
        let current_referer = Arc::new(RwLock::new(pkg.read().await.referer.clone()));

        let worker_count = SEGMENT_WORKERS.min(pending.len().max(1));
        let mut workers = Vec::with_capacity(worker_count);

        for _ in 0..worker_count {
            let mgr = self.clone();
            let pending_c = pending.clone();
            let cursor_c = cursor.clone();
            let done_c = done_count.clone();
            let bytes_c = total_bytes.clone();
            let aborted_c = aborted.clone();
            let err_c = first_error.clone();
            let refresh_lock = refresh_mutex.clone();
            let refresh_g = refresh_gen.clone();
            let referer_rw = current_referer.clone();
            let pkg_rw = pkg.clone();
            let key_s = key.to_string();
            let init_c = initial.clone();
            let dir_c = item_dir.to_path_buf();

            workers.push(tokio::spawn(async move {
                loop {
                    if aborted_c.load(Ordering::Relaxed) {
                        break;
                    }
                    let idx = cursor_c.fetch_add(1, Ordering::Relaxed);
                    if idx >= pending_c.len() {
                        break;
                    }
                    let task = &pending_c[idx];
                    let mut downloaded: Option<Vec<u8>> = None;
                    let mut last_err: Option<FetchError> = None;

                    for attempt in 0..MAX_ATTEMPTS {
                        if aborted_c.load(Ordering::Relaxed) {
                            return;
                        }
                        let gen_before = refresh_g.load(Ordering::Relaxed);
                        let url_now = task.remote_url.read().await.clone();
                        let ref_now = referer_rw.read().await.clone();

                        match mgr.http_get_bytes_once(&url_now, &ref_now).await {
                            Ok(b) => {
                                downloaded = Some(b);
                                break;
                            }
                            Err(FetchError::HttpStatus(code, msg)) => {
                                if matches!(code, 401 | 403 | 410) {
                                    if !task.optional && gen_before < MAX_TOKEN_REFRESHES {
                                        let _guard = refresh_lock.lock().await;
                                        if refresh_g.load(Ordering::Relaxed) == gen_before {
                                            refresh_g.fetch_add(1, Ordering::Relaxed);
                                            if let Ok(fresh) = mgr.resolve_package(&init_c, &dir_c).await {
                                                let mut fresh_map: HashMap<String, String> =
                                                    HashMap::with_capacity(fresh.tasks.len());
                                                for ft in &fresh.tasks {
                                                    let u = ft.remote_url.read().await.clone();
                                                    fresh_map.insert(ft.local_filename.clone(), u);
                                                }
                                                for pt in pending_c.iter() {
                                                    if let Some(nu) = fresh_map.get(&pt.local_filename) {
                                                        *pt.remote_url.write().await = nu.clone();
                                                    }
                                                }
                                                *referer_rw.write().await = fresh.referer.clone();
                                                *pkg_rw.write().await = fresh;
                                            } else {
                                                tokio::time::sleep(Duration::from_millis(2000)).await;
                                            }
                                        }
                                        continue;
                                    }
                                    last_err = Some(FetchError::HttpStatus(code, msg));
                                    if task.optional {
                                        break;
                                    }
                                } else if code == 404 && task.optional {
                                    last_err = Some(FetchError::HttpStatus(code, msg));
                                    break;
                                } else if matches!(code, 429 | 502 | 503 | 504) {
                                    last_err = Some(FetchError::HttpStatus(code, msg));
                                    let base = RETRY_DELAYS_MS[attempt.min(RETRY_DELAYS_MS.len() - 1)];
                                    tokio::time::sleep(Duration::from_millis(
                                        (base * 7 / 5) + jitter_ms(idx + attempt),
                                    ))
                                    .await;
                                    continue;
                                } else {
                                    last_err = Some(FetchError::HttpStatus(code, msg));
                                }
                            }
                            Err(e @ FetchError::Network(_)) => {
                                last_err = Some(e);
                            }
                        }

                        if attempt + 1 < MAX_ATTEMPTS {
                            let base = RETRY_DELAYS_MS[attempt.min(RETRY_DELAYS_MS.len() - 1)];
                            tokio::time::sleep(Duration::from_millis(base + jitter_ms(idx + attempt)))
                                .await;
                        }
                    }

                    let bytes = match downloaded {
                        Some(b) => b,
                        None => {
                            if task.optional {
                                let _ = tokio::fs::write(&task.target_path, b"WEBVTT\n\n").await;
                                Vec::new()
                            } else {
                                let msg = last_err
                                    .map(|e| e.into_message())
                                    .unwrap_or_else(|| "Errore scaricamento segmento".to_string());
                                let mut lock = err_c.lock().await;
                                if lock.is_none() {
                                    *lock = Some(msg);
                                }
                                aborted_c.store(true, Ordering::Relaxed);
                                return;
                            }
                        }
                    };

                    if !bytes.is_empty() {
                        let mut part_os = task.target_path.as_os_str().to_os_string();
                        part_os.push(".part");
                        let part_path = PathBuf::from(part_os);
                        if let Err(e) = tokio::fs::write(&part_path, &bytes).await {
                            let mut lock = err_c.lock().await;
                            if lock.is_none() {
                                *lock = Some(format!("Errore scrittura disco: {}", e));
                            }
                            aborted_c.store(true, Ordering::Relaxed);
                            return;
                        }
                        if tokio::fs::rename(&part_path, &task.target_path).await.is_err() {
                            if let Err(e) = tokio::fs::write(&task.target_path, &bytes).await {
                                let _ = tokio::fs::remove_file(&part_path).await;
                                let mut lock = err_c.lock().await;
                                if lock.is_none() {
                                    *lock = Some(format!("Errore scrittura disco: {}", e));
                                }
                                aborted_c.store(true, Ordering::Relaxed);
                                return;
                            }
                            let _ = tokio::fs::remove_file(&part_path).await;
                        }
                    }

                    let n = done_c.fetch_add(1, Ordering::Relaxed) + 1;
                    let b = bytes_c.fetch_add(bytes.len() as u64, Ordering::Relaxed)
                        + bytes.len() as u64;
                    if n == total || n % 2 == 0 {
                        let pct = (((n * 98) / total) as i32 + 1).clamp(2, 99);
                        mgr.update_item(&key_s, n % 25 == 0, |it| {
                            it.progress = pct;
                            it.downloaded_segments = n;
                            it.bytes_downloaded = b;
                        });
                    }
                }
            }));
        }

        for w in workers {
            let _ = w.await;
        }

        if let Some(err) = first_error.lock().await.take() {
            return Err(err);
        }

        let final_pkg = pkg.read().await;
        for (name, content) in &final_pkg.rewritten_pls {
            tokio::fs::write(item_dir.join(name), content)
                .await
                .map_err(|e| format!("Errore scrittura playlist: {}", e))?;
        }
        tokio::fs::write(item_dir.join("master.m3u8"), final_pkg.out_master.join("\n"))
            .await
            .map_err(|e| format!("Errore scrittura master playlist: {}", e))?;

        let final_bytes = total_bytes.load(Ordering::Relaxed);
        self.update_item(key, true, |it| {
            it.status = "completed".to_string();
            it.progress = 100;
            it.downloaded_segments = total;
            it.total_segments = total;
            it.bytes_downloaded = final_bytes;
            it.error.clear();
        });

        Ok(())
    }
}
