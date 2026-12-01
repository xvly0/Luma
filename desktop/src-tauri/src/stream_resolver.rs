use crate::domain_resolver::{now_ms, DomainResolver, USER_AGENT};
use crate::models::StreamResponse;
use dashmap::DashMap;
use indexmap::IndexMap;
use regex::Regex;
use reqwest::header::{ACCEPT_LANGUAGE, REFERER, USER_AGENT as HEADER_USER_AGENT};
use std::sync::OnceLock;
use url::{form_urlencoded, Url};

const STREAM_TTL_MS: u64 = 20 * 60_000;

#[derive(Clone)]
struct CachedStream {
    timestamp: u64,
    hls_url: String,
}

pub struct StreamResolver {
    vix_iframe_regex: Regex,
    master_url_regex: Regex,
    params_block_regex: Regex,
    kv_regex: Regex,
    fhd_regex: Regex,
    stream_cache: DashMap<String, CachedStream>,
}

static INSTANCE: OnceLock<StreamResolver> = OnceLock::new();

impl StreamResolver {
    pub fn global() -> &'static StreamResolver {
        INSTANCE.get_or_init(|| StreamResolver {
            vix_iframe_regex: Regex::new(r#"src="(https://vixcloud\.cc/embed/[^"]+)""#).unwrap(),
            master_url_regex: Regex::new(r#"(?s)masterPlaylist\s*=\s*\{.*?url:\s*['"]([^'"]+)['"]"#)
                .unwrap(),
            params_block_regex: Regex::new(r#"(?s)masterPlaylist\s*=\s*\{.*?params:\s*\{(.*?)\}"#)
                .unwrap(),
            kv_regex: Regex::new(r#"['"]([^'"]+)['"]\s*:\s*['"]([^'"]*)['"]"#).unwrap(),
            fhd_regex: Regex::new(r#"canPlayFHD\s*=\s*(true|false)"#).unwrap(),
            stream_cache: DashMap::new(),
        })
    }

    fn html_unescape(input: &str) -> String {
        input.replace("&amp;", "&").replace("&quot;", "\"")
    }

    async fn resolve_vixcloud_embed(
        &self,
        vix_url: &str,
        active_base: &str,
        cache_key: &str,
        force_refresh: bool,
    ) -> Result<String, String> {
        let now = now_ms();
        if !force_refresh {
            if let Some(entry) = self.stream_cache.get(cache_key) {
                if now.saturating_sub(entry.timestamp) < STREAM_TTL_MS {
                    return Ok(entry.hls_url.clone());
                }
            }
        }

        let vix_resp = DomainResolver::global()
            .client()
            .get(vix_url)
            .header(HEADER_USER_AGENT, USER_AGENT)
            .header(REFERER, format!("{}/", active_base))
            .header(ACCEPT_LANGUAGE, "it-IT,it;q=0.9,en-US;q=0.8")
            .send()
            .await
            .map_err(|e| format!("Errore connessione embed Vixcloud ({})", e))?;

        let status = vix_resp.status().as_u16();
        if status != 200 {
            return Err(format!("Errore embed Vixcloud (HTTP {})", status));
        }

        let vix_html = vix_resp
            .text()
            .await
            .map_err(|e| format!("Errore lettura embed Vixcloud: {}", e))?;

        let pl_base = self
            .master_url_regex
            .captures(&vix_html)
            .and_then(|c| c.get(1))
            .map(|m| m.as_str().to_string())
            .ok_or_else(|| "masterPlaylist non trovata nell'embed".to_string())?;

        let parsed = Url::parse(&pl_base)
            .map_err(|e| format!("URL masterPlaylist non valido: {}", e))?;

        let mut query_map: IndexMap<String, String> = IndexMap::new();
        for (k, v) in parsed.query_pairs() {
            if !k.trim().is_empty() {
                query_map.insert(k.into_owned(), v.into_owned());
            }
        }

        if let Some(block) = self
            .params_block_regex
            .captures(&vix_html)
            .and_then(|c| c.get(1))
            .map(|m| m.as_str())
        {
            for m in self.kv_regex.captures_iter(block) {
                let pk = m.get(1).map(|x| x.as_str()).unwrap_or("");
                let pv = m.get(2).map(|x| x.as_str()).unwrap_or("");
                if !pv.is_empty() {
                    query_map.insert(pk.to_string(), pv.to_string());
                }
            }
        }

        if self
            .fhd_regex
            .captures(&vix_html)
            .and_then(|c| c.get(1))
            .map(|m| m.as_str())
            == Some("true")
        {
            query_map.insert("h".to_string(), "1".to_string());
        }
        query_map.entry("cf".to_string()).or_insert_with(|| "1".to_string());
        query_map
            .entry("lang".to_string())
            .or_insert_with(|| "it".to_string());
        query_map.entry("scz".to_string()).or_insert_with(|| "1".to_string());

        let mut serializer = form_urlencoded::Serializer::new(String::new());
        for (k, v) in &query_map {
            serializer.append_pair(k, v);
        }
        let encoded_query = serializer.finish();

        let authority = match parsed.port() {
            Some(port) => format!("{}:{}", parsed.host_str().unwrap_or(""), port),
            None => parsed.host_str().unwrap_or("").to_string(),
        };
        let final_url = format!(
            "{}://{}{}?{}",
            parsed.scheme(),
            authority,
            parsed.path(),
            encoded_query
        );

        self.stream_cache.insert(
            cache_key.to_string(),
            CachedStream {
                timestamp: now,
                hls_url: final_url.clone(),
            },
        );
        Ok(final_url)
    }

    pub async fn resolve_hls(
        &self,
        title_id: i32,
        episode_id: Option<i32>,
        force_refresh: bool,
    ) -> Result<StreamResponse, String> {
        let cache_key = format!("{}:{}", title_id, episode_id.unwrap_or(0));
        let now = now_ms();
        if !force_refresh {
            if let Some(entry) = self.stream_cache.get(&cache_key) {
                if now.saturating_sub(entry.timestamp) < STREAM_TTL_MS {
                    return Ok(StreamResponse {
                        title_id,
                        episode_id,
                        hls_url: entry.hls_url.clone(),
                    });
                }
            }
        }

        let iframe_path = match episode_id {
            Some(ep) => format!("/it/iframe/{}?episode_id={}", title_id, ep),
            None => format!("/it/iframe/{}", title_id),
        };

        let (active_base, iframe_html) = DomainResolver::global()
            .fetch_text(&iframe_path, false)
            .await?;
        let vix_raw = self
            .vix_iframe_regex
            .captures(&iframe_html)
            .and_then(|c| c.get(1))
            .map(|m| m.as_str())
            .ok_or_else(|| "Player Vixcloud non trovato per questo titolo".to_string())?;
        let vix_url = Self::html_unescape(vix_raw);

        let final_url = self
            .resolve_vixcloud_embed(&vix_url, &active_base, &cache_key, force_refresh)
            .await?;
        Ok(StreamResponse {
            title_id,
            episode_id,
            hls_url: final_url,
        })
    }

    pub async fn resolve_preview_hls(
        &self,
        title_id: i32,
        preview_embed_url: &str,
        force_refresh: bool,
    ) -> Result<StreamResponse, String> {
        let clean_url = Self::html_unescape(preview_embed_url).trim().to_string();
        let parsed = Url::parse(&clean_url)
            .map_err(|_| "URL anteprima non valido".to_string())?;
        let host = parsed.host_str().unwrap_or("").to_lowercase();
        if parsed.scheme() != "https"
            || (!host.ends_with("vixcloud.cc") && !host.contains("vixcloud."))
        {
            return Err("URL anteprima non valido".to_string());
        }
        let active_base = DomainResolver::global().ensure_active_domain(false).await;
        let cache_key = format!("preview:{}", title_id);
        let final_url = self
            .resolve_vixcloud_embed(&clean_url, &active_base, &cache_key, force_refresh)
            .await?;
        Ok(StreamResponse {
            title_id,
            episode_id: None,
            hls_url: final_url,
        })
    }
}
