use reqwest::header::{ACCEPT, ACCEPT_LANGUAGE, REFERER, USER_AGENT as HEADER_USER_AGENT};
use reqwest::Client;
use std::sync::{OnceLock, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::sync::Mutex;
use url::Url;

pub const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const DOMAIN_TTL_MS: u64 = 10 * 60_000;

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub struct DomainResolver {
    client: Client,
    seed_domains: Vec<String>,
    mutex: Mutex<()>,
    state: RwLock<DomainState>,
}

struct DomainState {
    active_domain: String,
    active_cdn_url: String,
    last_verified_at: u64,
}

static INSTANCE: OnceLock<DomainResolver> = OnceLock::new();

impl DomainResolver {
    pub fn global() -> &'static DomainResolver {
        INSTANCE.get_or_init(|| {
            let mut seeds: Vec<String> = Vec::new();
            if let Ok(env_base) = std::env::var("SC_BASE_URL") {
                let cleaned = env_base.trim().trim_end_matches('/').to_string();
                if !cleaned.is_empty() {
                    seeds.push(cleaned);
                }
            }
            for d in [
                "https://streamingcommunityz.mov",
                "https://streamingcommunityz.dad",
                "https://streamingcommunityz.nexus",
                "https://streamingcommunityz.boo",
            ] {
                let s = d.to_string();
                if !seeds.contains(&s) {
                    seeds.push(s);
                }
            }

            let initial = seeds[0].clone();
            let initial_cdn = initial.replace("://", "://cdn.");

            let client = Client::builder()
                .redirect(reqwest::redirect::Policy::limited(10))
                .connect_timeout(Duration::from_secs(8))
                .timeout(Duration::from_secs(15))
                .pool_max_idle_per_host(32)
                .build()
                .expect("Failed to construct HTTP client");

            DomainResolver {
                client,
                seed_domains: seeds,
                mutex: Mutex::new(()),
                state: RwLock::new(DomainState {
                    active_domain: initial,
                    active_cdn_url: initial_cdn,
                    last_verified_at: 0,
                }),
            }
        })
    }

    pub fn client(&self) -> &Client {
        &self.client
    }

    pub fn current_domain(&self) -> String {
        self.state.read().unwrap().active_domain.clone()
    }

    pub fn current_cdn_url(&self) -> String {
        self.state.read().unwrap().active_cdn_url.clone()
    }

    pub fn update_cdn_url(&self, cdn: Option<&str>) {
        if let Some(c) = cdn {
            let trimmed = c.trim().trim_end_matches('/');
            if !trimmed.is_empty() {
                self.state.write().unwrap().active_cdn_url = trimmed.to_string();
            }
        }
    }

    pub async fn ensure_active_domain(&self, force_refresh: bool) -> String {
        let now = now_ms();
        {
            let guard = self.state.read().unwrap();
            if !force_refresh
                && guard.last_verified_at > 0
                && now.saturating_sub(guard.last_verified_at) < DOMAIN_TTL_MS
            {
                return guard.active_domain.clone();
            }
        }

        let _lock = self.mutex.lock().await;
        let now2 = now_ms();
        let current = {
            let guard = self.state.read().unwrap();
            if !force_refresh
                && guard.last_verified_at > 0
                && now2.saturating_sub(guard.last_verified_at) < DOMAIN_TTL_MS
            {
                return guard.active_domain.clone();
            }
            guard.active_domain.clone()
        };

        let mut candidates = vec![current.clone()];
        for seed in &self.seed_domains {
            if seed != &current {
                candidates.push(seed.clone());
            }
        }

        for candidate in candidates {
            let req = self
                .client
                .get(&candidate)
                .header(HEADER_USER_AGENT, USER_AGENT)
                .header(ACCEPT_LANGUAGE, "it-IT,it;q=0.9,en-US;q=0.8");
            if let Ok(resp) = req.send().await {
                let status = resp.status().as_u16();
                if (200..=399).contains(&status) {
                    let final_url = resp.url().clone();
                    if let Some(host) = final_url.host_str() {
                        let resolved = format!("{}://{}", final_url.scheme(), host);
                        let resolved_cdn = resolved.replace("://", "://cdn.");
                        let mut guard = self.state.write().unwrap();
                        guard.active_domain = resolved.clone();
                        guard.active_cdn_url = resolved_cdn;
                        guard.last_verified_at = now_ms();
                        return resolved;
                    }
                }
            }
        }

        self.current_domain()
    }

    pub async fn fetch_text(&self, path: &str, accept_json: bool) -> Result<(String, String), String> {
        let base = self.ensure_active_domain(false).await;
        let url = if path.starts_with("http") {
            path.to_string()
        } else {
            format!("{}{}", base, path)
        };

        let mut req = self
            .client
            .get(&url)
            .header(HEADER_USER_AGENT, USER_AGENT)
            .header(ACCEPT_LANGUAGE, "it-IT,it;q=0.9,en-US;q=0.8")
            .header(REFERER, format!("{}/", base));
        if accept_json {
            req = req.header(ACCEPT, "application/json");
        }

        if let Ok(resp) = req.send().await {
            if resp.status().as_u16() == 200 {
                let final_url = resp.url().clone();
                let resolved_host = extract_origin(&final_url).unwrap_or_else(|| base.clone());
                if resolved_host.contains("streamingcommunity") {
                    self.state.write().unwrap().active_domain = resolved_host.clone();
                }
                let body = resp
                    .text()
                    .await
                    .map_err(|e| format!("Errore lettura risposta catalogo: {}", e))?;
                return Ok((resolved_host, body));
            }
        }

        let refreshed = self.ensure_active_domain(true).await;
        let retry_url = if path.starts_with("http") {
            path.to_string()
        } else {
            format!("{}{}", refreshed, path)
        };

        let mut retry_req = self
            .client
            .get(&retry_url)
            .header(HEADER_USER_AGENT, USER_AGENT)
            .header(ACCEPT_LANGUAGE, "it-IT,it;q=0.9,en-US;q=0.8")
            .header(REFERER, format!("{}/", refreshed));
        if accept_json {
            retry_req = retry_req.header(ACCEPT, "application/json");
        }

        let retry_resp = retry_req
            .send()
            .await
            .map_err(|e| format!("Catalogo non raggiungibile ({})", e))?;
        let status = retry_resp.status().as_u16();
        if status != 200 {
            return Err(format!("Catalogo non raggiungibile (HTTP {})", status));
        }
        let body = retry_resp
            .text()
            .await
            .map_err(|e| format!("Errore lettura risposta catalogo: {}", e))?;
        Ok((refreshed, body))
    }
}

fn extract_origin(url: &Url) -> Option<String> {
    url.host_str()
        .map(|h| format!("{}://{}", url.scheme(), h))
}
