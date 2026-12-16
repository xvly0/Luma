use dashmap::DashMap;
use reqwest::dns::{Addrs, Name, Resolve, Resolving};
use reqwest::header::{ACCEPT, ACCEPT_LANGUAGE, REFERER, USER_AGENT as HEADER_USER_AGENT};
use reqwest::Client;
use serde_json::Value;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::{Arc, OnceLock, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::sync::Mutex;
use url::Url;

pub const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const DOMAIN_TTL_MS: u64 = 10 * 60_000;
const DOH_TTL_MS: u64 = 15 * 60_000;

const DOH_ENDPOINTS: [&str; 3] = [
    "https://1.1.1.1/dns-query",
    "https://1.0.0.1/dns-query",
    "https://8.8.8.8/resolve",
];

pub struct DohResolver {
    bootstrap: Client,
    cache: DashMap<String, (Vec<IpAddr>, u64)>,
}

impl DohResolver {
    pub fn new() -> Self {
        let bootstrap = Client::builder()
            .connect_timeout(Duration::from_secs(4))
            .timeout(Duration::from_secs(5))
            .build()
            .expect("Failed to construct DoH bootstrap client");
        Self {
            bootstrap,
            cache: DashMap::new(),
        }
    }

    pub async fn resolve_host(&self, host: &str) -> Result<Vec<IpAddr>, String> {
        let clean = host.trim().to_ascii_lowercase();
        if clean.is_empty() {
            return Err("Empty hostname".to_string());
        }
        if let Ok(ip) = clean.parse::<IpAddr>() {
            return Ok(vec![ip]);
        }
        if clean == "localhost" {
            return Ok(vec![IpAddr::V4(Ipv4Addr::LOCALHOST)]);
        }

        let now = now_ms();
        if let Some(entry) = self.cache.get(&clean) {
            let (ips, expires_at) = entry.value();
            if *expires_at > now && !ips.is_empty() {
                return Ok(ips.clone());
            }
        }

        for endpoint in DOH_ENDPOINTS {
            let query_url = format!("{endpoint}?name={}&type=A", urlencoding_minimal(&clean));
            if let Ok(resp) = self
                .bootstrap
                .get(&query_url)
                .header(ACCEPT, "application/dns-json")
                .send()
                .await
            {
                if resp.status().is_success() {
                    if let Ok(text) = resp.text().await {
                        let ips = parse_doh_a_records(&text);
                        if !ips.is_empty() {
                            self.cache.insert(clean.clone(), (ips.clone(), now + DOH_TTL_MS));
                            return Ok(ips);
                        }
                    }
                }
            }
        }

        let sys_addrs: Vec<IpAddr> = tokio::net::lookup_host((clean.as_str(), 443))
            .await
            .map_err(|e| format!("DNS lookup failed for {clean}: {e}"))?
            .map(|sa| sa.ip())
            .collect();
        if sys_addrs.is_empty() {
            return Err(format!("No IP addresses found for {clean}"));
        }
        self.cache.insert(clean, (sys_addrs.clone(), now + 60_000));
        Ok(sys_addrs)
    }
}

impl Resolve for DohResolver {
    fn resolve(&self, name: Name) -> Resolving {
        let host = name.as_str().to_string();
        let bootstrap = self.bootstrap.clone();
        let cache = self.cache.clone();
        Box::pin(async move {
            let temp = DohResolver { bootstrap, cache };
            let ips = temp
                .resolve_host(&host)
                .await
                .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))?;
            let addrs: Addrs = Box::new(ips.into_iter().map(|ip| SocketAddr::new(ip, 0)));
            Ok(addrs)
        })
    }
}

fn parse_doh_a_records(raw: &str) -> Vec<IpAddr> {
    let Ok(val) = serde_json::from_str::<Value>(raw) else {
        return Vec::new();
    };
    let Some(answers) = val.get("Answer").and_then(|v| v.as_array()) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for ans in answers {
        if ans.get("type").and_then(|v| v.as_u64()) != Some(1) {
            continue;
        }
        if let Some(ip_str) = ans.get("data").and_then(|v| v.as_str()) {
            if let Ok(ip) = ip_str.trim().parse::<Ipv4Addr>() {
                out.push(IpAddr::V4(ip));
            }
        }
    }
    out
}

fn urlencoding_minimal(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub struct DomainResolver {
    client: Client,
    doh: Arc<DohResolver>,
    os_dns_blocked_cache: DashMap<String, bool>,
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
                "https://streamingcommunityz.place",
                "https://streamingcommunityz.nexus",
                "https://streamingcommunityz.org",
                "https://streamingcommunityz.mov",
                "https://streamingcommunityz.dad",
                "https://streamingcommunityz.boo",
            ] {
                let s = d.to_string();
                if !seeds.contains(&s) {
                    seeds.push(s);
                }
            }

            let initial = seeds[0].clone();
            let initial_cdn = initial.replace("://", "://cdn.");

            let doh = Arc::new(DohResolver::new());
            let client = Client::builder()
                .dns_resolver(doh.clone())
                .redirect(reqwest::redirect::Policy::limited(10))
                .connect_timeout(Duration::from_secs(8))
                .timeout(Duration::from_secs(15))
                .pool_max_idle_per_host(32)
                .build()
                .expect("Failed to construct HTTP client");

            DomainResolver {
                client,
                doh,
                os_dns_blocked_cache: DashMap::new(),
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

    pub fn doh(&self) -> Arc<DohResolver> {
        self.doh.clone()
    }

    pub fn should_proxy_host(&self, raw_host: &str) -> bool {
        let h = raw_host.trim().to_ascii_lowercase();
        if h.is_empty() {
            return false;
        }
        if h.contains("streamingcommunity")
            || h.contains("vixcloud")
            || h.contains("scws-content")
            || h.contains("vixsrc")
        {
            return true;
        }
        let guard = self.state.read().unwrap();
        let active_host = Url::parse(&guard.active_domain)
            .ok()
            .and_then(|u| u.host_str().map(|s| s.to_ascii_lowercase()));
        let cdn_host = Url::parse(&guard.active_cdn_url)
            .ok()
            .and_then(|u| u.host_str().map(|s| s.to_ascii_lowercase()));
        active_host.as_deref() == Some(h.as_str()) || cdn_host.as_deref() == Some(h.as_str())
    }

    pub async fn is_host_blocked_by_os_dns(&self, host: &str) -> bool {
        let clean = host.trim().to_ascii_lowercase();
        if clean.is_empty() {
            return false;
        }
        if let Some(cached) = self.os_dns_blocked_cache.get(&clean) {
            return *cached.value();
        }
        let doh_ips = match self.doh.resolve_host(&clean).await {
            Ok(ips) if !ips.is_empty() => ips,
            _ => return false,
        };
        let os_ips: Vec<IpAddr> = match tokio::time::timeout(
            Duration::from_secs(2),
            tokio::net::lookup_host((clean.as_str(), 443)),
        )
        .await
        {
            Ok(Ok(iter)) => iter.map(|sa| sa.ip()).collect(),
            _ => Vec::new(),
        };
        let blocked = if os_ips.is_empty() {
            true
        } else {
            let os_v4: Vec<IpAddr> = os_ips.into_iter().filter(|ip| ip.is_ipv4()).collect();
            !os_v4.is_empty()
                && !os_v4.iter().any(|ip| {
                    doh_ips.iter().any(|dip| match (ip, dip) {
                        (IpAddr::V4(a), IpAddr::V4(b)) => a.octets()[0..2] == b.octets()[0..2],
                        _ => ip == dip,
                    })
                })
        };
        self.os_dns_blocked_cache.insert(clean, blocked);
        blocked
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

        let probe_timeout = Duration::from_secs(6);
        for candidate in candidates {
            let req = self
                .client
                .head(&candidate)
                .timeout(probe_timeout)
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
