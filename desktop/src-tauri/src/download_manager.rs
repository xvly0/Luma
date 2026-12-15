use crate::domain_resolver::{now_ms, DomainResolver, USER_AGENT};
use crate::stream_resolver::StreamResolver;
use dashmap::DashMap;
use futures::future::join_all;
use regex::Regex;
use reqwest::header::{ACCEPT, REFERER, USER_AGENT as HEADER_USER_AGENT};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, OnceLock};
use tokio::sync::Semaphore;
use tokio::task::JoinHandle;
use url::Url;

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

pub struct OfflineDownloadManager {
    root_dir: PathBuf,
    items: DashMap<String, DownloadItem>,
    active_tasks: DashMap<String, JoinHandle<()>>,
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
                        let meta = path.join("meta.json");
                        let master = path.join("master.m3u8");
                        if meta.is_file() && master.is_file() {
                            if let Ok(raw) = fs::read_to_string(&meta) {
                                if let Ok(parsed) = serde_json::from_str::<DownloadItem>(&raw) {
                                    if parsed.status == "completed" {
                                        items.insert(parsed.key.clone(), parsed);
                                        continue;
                                    }
                                }
                            }
                        }
                        let _ = fs::remove_dir_all(&path);
                    }
                }
                Arc::new(Self {
                    root_dir: root,
                    items,
                    active_tasks: DashMap::new(),
                    slots: Arc::new(Semaphore::new(2)),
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
        if let Some(existing) = self.items.get(&key) {
            let st = existing.status.as_str();
            if matches!(st, "completed" | "downloading" | "resolving" | "queued") {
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
            progress: 0,
            bytes_downloaded: 0,
            total_segments: 0,
            downloaded_segments: 0,
            created_at: now_ms(),
            error: String::new(),
        };

        self.items.insert(key.clone(), initial.clone());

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

    fn update_item<F>(&self, key: &str, f: F)
    where
        F: FnOnce(&mut DownloadItem),
    {
        if let Some(mut entry) = self.items.get_mut(key) {
            f(entry.value_mut());
            if entry.status == "completed" {
                let dir = self.root_dir.join(key);
                let _ = fs::create_dir_all(&dir);
                if let Ok(serialized) = serde_json::to_string(entry.value()) {
                    let _ = fs::write(dir.join("meta.json"), serialized);
                }
            }
        }
    }

    async fn http_get_bytes(url: &str) -> Result<Vec<u8>, String> {
        let client = DomainResolver::global().client();
        let resp = client
            .get(url)
            .header(HEADER_USER_AGENT, USER_AGENT)
            .header(REFERER, "https://vixcloud.co/")
            .header(ACCEPT, "*/*")
            .send()
            .await
            .map_err(|e| format!("Errore rete: {}", e))?;
        if !resp.status().is_success() {
            return Err(format!("HTTP {} scaricando risorsa", resp.status().as_u16()));
        }
        let bytes = resp
            .bytes()
            .await
            .map_err(|e| format!("Errore lettura dati: {}", e))?;
        Ok(bytes.to_vec())
    }

    async fn http_get_text(url: &str) -> Result<String, String> {
        let b = Self::http_get_bytes(url).await?;
        Ok(String::from_utf8_lossy(&b).into_owned())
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

    async fn run_download_job(&self, key: &str, initial: &DownloadItem) {
        let item_dir = self.root_dir.join(key);
        let res = self.run_download_inner(key, initial, &item_dir).await;
        if let Err(err) = res {
            let _ = fs::remove_dir_all(&item_dir);
            self.update_item(key, |it| {
                it.status = "error".to_string();
                it.error = err.chars().take(140).collect();
            });
        }
    }

    async fn run_download_inner(
        &self,
        key: &str,
        initial: &DownloadItem,
        item_dir: &Path,
    ) -> Result<(), String> {
        let _ = fs::remove_dir_all(item_dir);
        fs::create_dir_all(item_dir).map_err(|e| format!("Impossibile creare cartella: {}", e))?;

        self.update_item(key, |it| {
            it.status = "resolving".to_string();
            it.progress = 1;
            it.error.clear();
        });

        let stream = StreamResolver::global()
            .resolve_hls(initial.title_id, initial.episode_id, true)
            .await?;
        let master_url = stream.hls_url;
        let master_text = Self::http_get_text(&master_url).await?;
        let master_lines: Vec<&str> = master_text.lines().collect();

        let uri_re = Regex::new(r#"URI="([^"]+)""#).unwrap();
        let bw_re = Regex::new(r"BANDWIDTH=(\d+)").unwrap();
        let audio_grp_re = Regex::new(r#"AUDIO="([^"]+)""#).unwrap();
        let subs_grp_re = Regex::new(r#"SUBTITLES="([^"]+)""#).unwrap();
        let mtype_re = Regex::new(r"TYPE=([A-Z-]+)").unwrap();
        let grpid_re = Regex::new(r#"GROUP-ID="([^"]+)""#).unwrap();
        let lang_re = Regex::new(r#"LANGUAGE="([^"]+)""#).unwrap();
        let name_re = Regex::new(r#"NAME="([^"]+)""#).unwrap();
        let def_re = Regex::new(r"DEFAULT=(YES|NO)").unwrap();

        struct PreparedPlaylist {
            local_name: String,
            base_url: String,
            lines: Vec<String>,
            prefix: String,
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

            for (idx, tr) in audio_tracks.iter().enumerate() {
                let local_pl = format!("audio_{}.m3u8", idx);
                let text = Self::http_get_text(&tr.uri).await?;
                playlists.push(PreparedPlaylist {
                    local_name: local_pl.clone(),
                    base_url: tr.uri.clone(),
                    lines: text.lines().map(|s| s.to_string()).collect(),
                    prefix: format!("a{}", idx),
                });
                let rewritten = uri_re
                    .replace(&tr.raw_line, format!(r#"URI="{}""#, local_pl))
                    .into_owned();
                out_master.push(rewritten);
            }

            for (idx, tr) in sub_tracks.iter().enumerate() {
                let local_pl = format!("sub_{}.m3u8", idx);
                let text = Self::http_get_text(&tr.uri).await?;
                playlists.push(PreparedPlaylist {
                    local_name: local_pl.clone(),
                    base_url: tr.uri.clone(),
                    lines: text.lines().map(|s| s.to_string()).collect(),
                    prefix: format!("s{}", idx),
                });
                let rewritten = uri_re
                    .replace(&tr.raw_line, format!(r#"URI="{}""#, local_pl))
                    .into_owned();
                out_master.push(rewritten);
            }

            let video_text = Self::http_get_text(&best_url).await?;
            playlists.push(PreparedPlaylist {
                local_name: "video.m3u8".to_string(),
                base_url: best_url,
                lines: video_text.lines().map(|s| s.to_string()).collect(),
                prefix: "v".to_string(),
            });

            let mut final_inf = best_inf;
            if audio_tracks.is_empty() {
                final_inf = Regex::new(r#",?AUDIO="[^"]+""#)
                    .unwrap()
                    .replace_all(&final_inf, "")
                    .into_owned();
            }
            if sub_tracks.is_empty() {
                final_inf = Regex::new(r#",?SUBTITLES="[^"]+""#)
                    .unwrap()
                    .replace_all(&final_inf, "")
                    .into_owned();
            }
            out_master.push(final_inf);
            out_master.push("video.m3u8".to_string());
        }

        let mut tasks: Vec<(String, PathBuf)> = Vec::new();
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
                                tasks.push((abs, item_dir.join(&fname)));
                                fname
                            }
                        } else {
                            let fname = format!("{}_init_{}.mp4", pl.prefix, map_idx);
                            map_idx += 1;
                            tasks.push((abs, item_dir.join(&fname)));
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
                tasks.push((abs, item_dir.join(&fname)));
                out_lines.push(fname);
            }
            rewritten_pls.push((pl.local_name.clone(), out_lines.join("\n")));
        }

        let total = tasks.len().max(1);
        self.update_item(key, |it| {
            it.status = "downloading".to_string();
            it.progress = 2;
            it.total_segments = total;
            it.downloaded_segments = 0;
        });

        let done_count = Arc::new(AtomicUsize::new(0));
        let total_bytes = Arc::new(AtomicU64::new(0));
        let seg_sem = Arc::new(Semaphore::new(6));

        let futs = tasks.into_iter().map(|(remote_url, target_path)| {
            let sem = seg_sem.clone();
            let done_c = done_count.clone();
            let bytes_c = total_bytes.clone();
            let key_s = key.to_string();
            async move {
                let _permit = sem
                    .acquire_owned()
                    .await
                    .map_err(|_| "Download annullato".to_string())?;
                let mut data: Option<Vec<u8>> = None;
                let mut last_err = String::new();
                for _ in 0..3 {
                    match Self::http_get_bytes(&remote_url).await {
                        Ok(b) => {
                            data = Some(b);
                            break;
                        }
                        Err(e) => last_err = e,
                    }
                }
                let bytes = data.ok_or_else(|| {
                    if last_err.is_empty() {
                        "Errore scaricamento segmento".to_string()
                    } else {
                        last_err
                    }
                })?;
                fs::write(&target_path, &bytes)
                    .map_err(|e| format!("Errore scrittura disco: {}", e))?;
                let n = done_c.fetch_add(1, Ordering::Relaxed) + 1;
                let b = bytes_c.fetch_add(bytes.len() as u64, Ordering::Relaxed) + bytes.len() as u64;
                if n == total || n % 2 == 0 {
                    let pct = (((n * 98) / total) as i32 + 1).clamp(2, 99);
                    OfflineDownloadManager::global().update_item(&key_s, |it| {
                        it.progress = pct;
                        it.downloaded_segments = n;
                        it.bytes_downloaded = b;
                    });
                }
                Ok::<(), String>(())
            }
        });

        let results = join_all(futs).await;
        for r in results {
            r?;
        }

        for (name, content) in rewritten_pls {
            fs::write(item_dir.join(name), content)
                .map_err(|e| format!("Errore scrittura playlist: {}", e))?;
        }
        fs::write(item_dir.join("master.m3u8"), out_master.join("\n"))
            .map_err(|e| format!("Errore scrittura master playlist: {}", e))?;

        let final_bytes = total_bytes.load(Ordering::Relaxed);
        self.update_item(key, |it| {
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
