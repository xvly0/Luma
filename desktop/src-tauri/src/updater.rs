use crate::domain_resolver::DomainResolver;
use reqwest::header::{ACCEPT, USER_AGENT};
use serde::Serialize;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{OnceLock, RwLock};
use std::time::Duration;

pub const CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");
pub const DEFAULT_GITHUB_REPO: &str = "xvly0/Luma";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStatusPayload {
    pub supported: bool,
    pub platform: String,
    pub repo: String,
    pub installed_version: String,
    pub state: String,
    pub manual: bool,
    pub version: Option<String>,
    pub bytes: u64,
    pub notes: String,
    pub progress: Option<f64>,
    pub reason: Option<String>,
}

#[derive(Clone)]
struct ReleaseAsset {
    version: String,
    download_url: String,
    bytes: u64,
    notes: String,
}

struct UpdaterInner {
    state: String,
    manual: bool,
    available: Option<ReleaseAsset>,
    progress: Option<f64>,
    reason: Option<String>,
}

pub struct DesktopUpdater {
    inner: RwLock<UpdaterInner>,
}

static INSTANCE: OnceLock<DesktopUpdater> = OnceLock::new();

impl DesktopUpdater {
    pub fn global() -> &'static DesktopUpdater {
        INSTANCE.get_or_init(|| DesktopUpdater {
            inner: RwLock::new(UpdaterInner {
                state: "idle".to_string(),
                manual: false,
                available: None,
                progress: None,
                reason: None,
            }),
        })
    }

    pub fn status(&self) -> UpdateStatusPayload {
        let g = self.inner.read().unwrap();
        let avail = g.available.as_ref();
        UpdateStatusPayload {
            supported: true,
            platform: "windows".to_string(),
            repo: DEFAULT_GITHUB_REPO.to_string(),
            installed_version: CURRENT_VERSION.to_string(),
            state: g.state.clone(),
            manual: g.manual,
            version: avail.map(|a| a.version.clone()),
            bytes: avail.map(|a| a.bytes).unwrap_or(0),
            notes: avail.map(|a| a.notes.clone()).unwrap_or_default(),
            progress: g.progress,
            reason: g.reason.clone(),
        }
    }

    pub fn check_async(&'static self, manual: bool) {
        {
            let mut g = self.inner.write().unwrap();
            if matches!(
                g.state.as_str(),
                "checking" | "downloading" | "installing" | "restarting"
            ) {
                return;
            }
            g.state = "checking".to_string();
            g.manual = manual;
            g.reason = None;
            g.progress = None;
        }

        tokio::spawn(async move {
            match fetch_latest_release(DEFAULT_GITHUB_REPO).await {
                Ok(Some(release)) => {
                    let newer = is_newer_version(&release.version, CURRENT_VERSION);
                    let same_ver_rebuild = !newer
                        && parse_semver(&release.version).is_some()
                        && parse_semver(&release.version) == parse_semver(CURRENT_VERSION)
                        && release.bytes > 100_000
                        && local_exe_size().is_some_and(|ls| ls != release.bytes);

                    let mut g = self.inner.write().unwrap();
                    if newer || same_ver_rebuild {
                        g.available = Some(release);
                        g.state = "available".to_string();
                        g.reason = None;
                    } else {
                        g.state = "up_to_date".to_string();
                        g.reason = None;
                    }
                }
                Ok(None) => {
                    let mut g = self.inner.write().unwrap();
                    g.state = "up_to_date".to_string();
                    g.reason = None;
                }
                Err(err) => {
                    let mut g = self.inner.write().unwrap();
                    g.state = "failed".to_string();
                    g.reason = Some(err);
                }
            }
        });
    }

    pub fn install_async(&'static self) -> bool {
        let asset = {
            let mut g = self.inner.write().unwrap();
            if matches!(g.state.as_str(), "downloading" | "installing" | "restarting") {
                return true;
            }
            let Some(avail) = g.available.clone() else {
                return false;
            };
            g.state = "downloading".to_string();
            g.progress = Some(0.0);
            g.reason = None;
            avail
        };

        tokio::spawn(async move {
            match download_and_replace_self(self, &asset).await {
                Ok(()) => {
                    {
                        let mut g = self.inner.write().unwrap();
                        g.state = "restarting".to_string();
                        g.progress = Some(1.0);
                    }
                    tokio::time::sleep(Duration::from_millis(450)).await;
                    std::process::exit(0);
                }
                Err(err) => {
                    let mut g = self.inner.write().unwrap();
                    g.state = "failed".to_string();
                    g.progress = None;
                    g.reason = Some(err);
                }
            }
        });

        true
    }

    pub fn dismiss(&self) {
        let mut g = self.inner.write().unwrap();
        if matches!(g.state.as_str(), "downloading" | "installing" | "restarting") {
            return;
        }
        g.state = "idle".to_string();
        g.manual = false;
        g.reason = None;
    }
}

pub fn cleanup_old_binary() {
    if let Ok(exe) = std::env::current_exe() {
        let old = old_backup_path(&exe);
        if old.exists() {
            for _ in 0..6 {
                if fs::remove_file(&old).is_ok() || !old.exists() {
                    return;
                }
                std::thread::sleep(Duration::from_millis(60));
            }
        }
    }
}

fn local_exe_size() -> Option<u64> {
    let exe = std::env::current_exe().ok()?;
    fs::metadata(exe).ok().map(|m| m.len())
}

fn old_backup_path(exe: &Path) -> PathBuf {
    let mut s = exe.as_os_str().to_os_string();
    s.push(".old");
    PathBuf::from(s)
}

fn new_staging_path(exe: &Path) -> PathBuf {
    let mut s = exe.as_os_str().to_os_string();
    s.push(".new");
    PathBuf::from(s)
}

async fn download_and_replace_self(
    updater: &DesktopUpdater,
    asset: &ReleaseAsset,
) -> Result<(), String> {
    let exe_path =
        std::env::current_exe().map_err(|_| "Impossibile trovare eseguibile corrente".to_string())?;

    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::limited(10))
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|e| format!("Client HTTP non disponibile: {e}"))?;

    let mut resp = client
        .get(&asset.download_url)
        .header(USER_AGENT, format!("Luma-Desktop/{CURRENT_VERSION}"))
        .send()
        .await
        .map_err(|_| "Download aggiornamento fallito".to_string())?;

    if !resp.status().is_success() {
        return Err(format!("Download fallito (HTTP {})", resp.status().as_u16()));
    }

    let total = resp.content_length().unwrap_or(asset.bytes);
    let mut bytes = Vec::with_capacity(total.min(64 * 1024 * 1024) as usize);
    let mut last_pct: i32 = -1;

    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|_| "Errore lettura pacchetto aggiornamento".to_string())?
    {
        bytes.extend_from_slice(&chunk);
        if total > 0 {
            let progress = (bytes.len() as f64 / total as f64).clamp(0.0, 1.0);
            let pct = (progress * 100.0) as i32;
            if pct != last_pct {
                last_pct = pct;
                updater.inner.write().unwrap().progress = Some(progress);
            }
        }
    }

    if bytes.len() < 100_000 || &bytes[..2] != b"MZ" {
        return Err("File scaricato non valido (eseguibile Windows corrotto)".to_string());
    }

    {
        let mut g = updater.inner.write().unwrap();
        g.state = "installing".to_string();
        g.progress = Some(1.0);
    }

    let new_path = new_staging_path(&exe_path);
    let old_path = old_backup_path(&exe_path);
    fs::write(&new_path, &bytes)
        .map_err(|_| "Impossibile scrivere l'aggiornamento nella cartella dell'app".to_string())?;

    if old_path.exists() {
        let _ = fs::remove_file(&old_path);
    }

    // Windows allows renaming a running executable even though in-place unlinking is locked.
    if fs::rename(&exe_path, &old_path).is_err() {
        let _ = fs::remove_file(&new_path);
        return Err("Permessi insufficienti per sostituire Luma.exe".to_string());
    }
    if fs::rename(&new_path, &exe_path).is_err() {
        let _ = fs::rename(&old_path, &exe_path);
        let _ = fs::remove_file(&new_path);
        return Err("Impossibile finalizzare l'aggiornamento".to_string());
    }

    Command::new(&exe_path)
        .spawn()
        .map_err(|_| "Aggiornamento salvato: riavvia manualmente Luma".to_string())?;

    Ok(())
}

async fn fetch_latest_release(repo: &str) -> Result<Option<ReleaseAsset>, String> {
    let client = DomainResolver::global().client();
    let latest_url = format!("https://api.github.com/repos/{repo}/releases/latest");
    let resp = client
        .get(&latest_url)
        .header(USER_AGENT, format!("Luma-Desktop/{CURRENT_VERSION}"))
        .header(ACCEPT, "application/vnd.github+json")
        .send()
        .await
        .map_err(|_| "Impossibile contattare GitHub".to_string())?;

    let status = resp.status().as_u16();
    if (200..300).contains(&status) {
        let body = resp.text().await.unwrap_or_default();
        if let Ok(val) = serde_json::from_str::<Value>(&body) {
            if let Some(asset) = parse_release_json(&val) {
                return Ok(Some(asset));
            }
        }
    } else if status != 404 {
        return Err(format!("GitHub HTTP {status}"));
    }

    let list_url = format!("https://api.github.com/repos/{repo}/releases?per_page=8");
    let list_resp = client
        .get(&list_url)
        .header(USER_AGENT, format!("Luma-Desktop/{CURRENT_VERSION}"))
        .header(ACCEPT, "application/vnd.github+json")
        .send()
        .await
        .map_err(|_| "Impossibile contattare GitHub".to_string())?;

    let list_status = list_resp.status().as_u16();
    if list_status == 404 {
        return Ok(None);
    }
    if !(200..300).contains(&list_status) {
        return Err(format!("GitHub HTTP {list_status}"));
    }
    let body = list_resp.text().await.unwrap_or_default();
    if let Ok(Value::Array(arr)) = serde_json::from_str::<Value>(&body) {
        for item in arr {
            if item.get("draft").and_then(|v| v.as_bool()) == Some(true) {
                continue;
            }
            if let Some(asset) = parse_release_json(&item) {
                return Ok(Some(asset));
            }
        }
    }
    Ok(None)
}

fn parse_release_json(obj: &Value) -> Option<ReleaseAsset> {
    let tag = obj
        .get("tag_name")?
        .as_str()?
        .trim()
        .trim_start_matches(['v', 'V'])
        .to_string();
    if tag.is_empty() {
        return None;
    }

    let assets = obj.get("assets")?.as_array()?;
    let exe_assets: Vec<&Value> = assets
        .iter()
        .filter(|a| {
            a.get("name").and_then(|n| n.as_str()).is_some_and(|n| {
                let lower = n.to_ascii_lowercase();
                lower.ends_with(".exe")
                    && !lower.contains("setup")
                    && !lower.contains("installer")
            })
        })
        .collect();
    if exe_assets.is_empty() {
        return None;
    }

    let picked = exe_assets
        .iter()
        .find(|a| {
            a.get("name")
                .and_then(|n| n.as_str())
                .is_some_and(|n| n.eq_ignore_ascii_case("Luma.exe"))
        })
        .or_else(|| {
            exe_assets.iter().find(|a| {
                a.get("name")
                    .and_then(|n| n.as_str())
                    .is_some_and(|n| n.to_ascii_lowercase().contains("portable"))
            })
        })
        .or_else(|| {
            exe_assets.iter().find(|a| {
                a.get("name")
                    .and_then(|n| n.as_str())
                    .is_some_and(|n| n.to_ascii_lowercase().contains("windows"))
            })
        })
        .or_else(|| exe_assets.first())?;

    let download_url = picked.get("browser_download_url")?.as_str()?.to_string();
    if download_url.is_empty() {
        return None;
    }
    let bytes = picked.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
    let notes = obj
        .get("body")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();

    Some(ReleaseAsset {
        version: tag,
        download_url,
        bytes,
        notes,
    })
}

pub fn parse_semver(raw: &str) -> Option<(u32, u32, u32)> {
    let cleaned = raw
        .trim()
        .trim_start_matches(['v', 'V'])
        .split(['-', '+'])
        .next()?;
    let mut parts = cleaned.split('.');
    let major: u32 = parts.next()?.parse().ok()?;
    let minor: u32 = parts.next().unwrap_or("0").parse().ok()?;
    let patch: u32 = parts.next().unwrap_or("0").parse().ok()?;
    Some((major, minor, patch))
}

pub fn is_newer_version(remote: &str, local: &str) -> bool {
    match (parse_semver(remote), parse_semver(local)) {
        (Some(r), Some(l)) => r > l,
        _ => false,
    }
}
