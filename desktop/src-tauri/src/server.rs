use crate::catalog_service::CatalogService;
use crate::domain_resolver::{DomainResolver, USER_AGENT};
use crate::download_manager::{
    DownloadListResponse, DownloadStartParams, DownloadStartResponse, OfflineDownloadManager,
};
use crate::models::{ErrorResponse, HealthResponse};
use crate::stream_resolver::StreamResolver;
use crate::updater::DesktopUpdater;
use axum::{
    body::Body,
    extract::{Path, Query},
    http::{header, HeaderMap, HeaderValue, Method, StatusCode, Uri},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use regex::Regex;
use rust_embed::Embed;
use serde::{Deserialize, Serialize};
use std::fs;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::OnceLock;
use std::time::Duration;
use tokio::net::TcpListener;
use tower_http::cors::{AllowOrigin, CorsLayer};
use url::Url;

#[derive(Embed)]
#[folder = "../../frontend/dist"]
#[exclude = "*.apk"]
struct WebAssets;

#[derive(Deserialize)]
struct HomeQuery {
    filter: Option<String>,
}

#[derive(Deserialize)]
struct SearchQuery {
    q: Option<String>,
    #[serde(rename = "type")]
    media_type: Option<String>,
    genre: Option<String>,
    page: Option<String>,
    sort: Option<String>,
}

#[derive(Deserialize)]
struct StreamQuery {
    #[serde(rename = "episodeId")]
    episode_id: Option<String>,
    refresh: Option<String>,
}

#[derive(Deserialize)]
struct PreviewQuery {
    refresh: Option<String>,
}

#[derive(Deserialize)]
struct UpdateCheckQuery {
    manual: Option<String>,
}

async fn update_status_handler() -> Response {
    Json(DesktopUpdater::global().status()).into_response()
}

async fn update_check_handler(Query(q): Query<UpdateCheckQuery>) -> Response {
    let manual = matches!(q.manual.as_deref(), Some("1") | Some("true"));
    DesktopUpdater::global().check_async(manual);
    Json(DesktopUpdater::global().status()).into_response()
}

async fn update_install_handler() -> Response {
    if !DesktopUpdater::global().install_async() {
        return err_response(StatusCode::BAD_REQUEST, "Nessun aggiornamento pronto");
    }
    Json(DesktopUpdater::global().status()).into_response()
}

async fn update_dismiss_handler() -> Response {
    DesktopUpdater::global().dismiss();
    Json(DesktopUpdater::global().status()).into_response()
}

fn err_response(status: StatusCode, msg: impl Into<String>) -> Response {
    (status, Json(ErrorResponse { error: msg.into() })).into_response()
}

async fn health_handler() -> Response {
    let domain = DomainResolver::global().ensure_active_domain(false).await;
    let cdn = DomainResolver::global().current_cdn_url();
    Json(HealthResponse {
        status: "ok".to_string(),
        active_domain: domain,
        cdn_url: cdn,
    })
    .into_response()
}

async fn home_handler(Query(q): Query<HomeQuery>) -> Response {
    let filter = q.filter.as_deref().unwrap_or("all");
    match CatalogService::global().get_home(filter).await {
        Ok(res) => Json(res).into_response(),
        Err(e) => err_response(StatusCode::BAD_GATEWAY, e),
    }
}

async fn genres_handler() -> Response {
    match CatalogService::global().get_genres().await {
        Ok(res) => Json(res).into_response(),
        Err(e) => err_response(StatusCode::BAD_GATEWAY, e),
    }
}

async fn search_handler(Query(q): Query<SearchQuery>) -> Response {
    let query_str = q.q.as_deref().unwrap_or("");
    let media_type = q.media_type.as_deref().unwrap_or("all");
    let genre_id = q.genre.as_deref().and_then(|s| s.parse::<i32>().ok());
    let page = q
        .page
        .as_deref()
        .and_then(|s| s.parse::<i32>().ok())
        .unwrap_or(1);
    let sort = q.sort.as_deref().unwrap_or("views");
    match CatalogService::global()
        .search(query_str, media_type, genre_id, page, sort)
        .await
    {
        Ok(res) => Json(res).into_response(),
        Err(e) => err_response(StatusCode::BAD_GATEWAY, e),
    }
}

async fn title_no_slug_handler(Path(id_str): Path<String>) -> Response {
    let Ok(id) = id_str.parse::<i32>() else {
        return err_response(StatusCode::BAD_REQUEST, "ID titolo non valido");
    };
    match CatalogService::global().get_title_detail(id, "", false).await {
        Ok(res) => Json(res).into_response(),
        Err(e) => err_response(StatusCode::BAD_GATEWAY, e),
    }
}

async fn title_with_slug_handler(Path((id_str, slug)): Path<(String, String)>) -> Response {
    let Ok(id) = id_str.parse::<i32>() else {
        return err_response(StatusCode::BAD_REQUEST, "ID titolo non valido");
    };
    match CatalogService::global()
        .get_title_detail(id, &slug, false)
        .await
    {
        Ok(res) => Json(res).into_response(),
        Err(e) => err_response(StatusCode::BAD_GATEWAY, e),
    }
}

async fn season_handler(
    Path((id_str, slug, season_str)): Path<(String, String, String)>,
) -> Response {
    let (Ok(id), Ok(season_num)) = (id_str.parse::<i32>(), season_str.parse::<i32>()) else {
        return err_response(StatusCode::BAD_REQUEST, "Parametri stagione non validi");
    };
    match CatalogService::global()
        .get_season_episodes(id, &slug, season_num)
        .await
    {
        Ok(res) => Json(res).into_response(),
        Err(e) => err_response(StatusCode::BAD_GATEWAY, e),
    }
}

#[derive(Deserialize)]
struct DohProxyQuery {
    url: String,
}

fn encode_query_component(s: &str) -> String {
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

fn proxy_url_for(raw: &str) -> String {
    format!("/api/doh-proxy?url={}", encode_query_component(raw))
}

fn rewrite_m3u8(body: &str, base_url: &Url) -> String {
    static URI_ATTR_RE: OnceLock<Regex> = OnceLock::new();
    let uri_attr_re = URI_ATTR_RE.get_or_init(|| Regex::new(r#"URI="([^"]+)""#).unwrap());
    let mut lines = Vec::new();
    for line in body.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            lines.push(String::new());
            continue;
        }
        if trimmed.starts_with('#') {
            let rewritten = uri_attr_re.replace_all(line, |caps: &regex::Captures| {
                let raw_uri = &caps[1];
                match base_url.join(raw_uri) {
                    Ok(abs) => format!(r#"URI="{}""#, proxy_url_for(abs.as_str())),
                    Err(_) => caps[0].to_string(),
                }
            });
            lines.push(rewritten.into_owned());
        } else {
            match base_url.join(trimmed) {
                Ok(abs) => lines.push(proxy_url_for(abs.as_str())),
                Err(_) => lines.push(line.to_string()),
            }
        }
    }
    lines.join("\n")
}

async fn doh_proxy_handler(Query(q): Query<DohProxyQuery>, req_headers: HeaderMap) -> Response {
    let Ok(parsed) = Url::parse(&q.url) else {
        return err_response(StatusCode::BAD_REQUEST, "URL non valido");
    };
    if parsed.scheme() != "https" {
        return err_response(StatusCode::BAD_REQUEST, "Schema non supportato");
    }
    let host = parsed.host_str().unwrap_or("");
    let resolver = DomainResolver::global();
    if !resolver.should_proxy_host(host) {
        return err_response(StatusCode::FORBIDDEN, "Host non consentito");
    }

    let mut req = resolver
        .client()
        .get(parsed.as_str())
        .header(header::USER_AGENT, USER_AGENT);
    if host.to_ascii_lowercase().contains("vixcloud")
        || host.to_ascii_lowercase().contains("scws-content")
    {
        req = req.header(header::REFERER, "https://vixcloud.co/");
    } else {
        req = req.header(header::REFERER, format!("{}/", resolver.current_domain()));
    }
    if let Some(range) = req_headers.get(header::RANGE) {
        req = req.header(header::RANGE, range);
    }
    if let Some(accept) = req_headers.get(header::ACCEPT) {
        req = req.header(header::ACCEPT, accept);
    }

    let Ok(resp) = req.send().await else {
        return err_response(StatusCode::BAD_GATEWAY, "Risorsa non raggiungibile");
    };

    let status = StatusCode::from_u16(resp.status().as_u16()).unwrap_or(StatusCode::OK);
    let final_url = resp.url().clone();
    let ct = resp
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/octet-stream")
        .to_string();

    let is_m3u8 = ct.to_ascii_lowercase().contains("mpegurl")
        || final_url.path().to_ascii_lowercase().ends_with(".m3u8")
        || final_url.path().to_ascii_lowercase().contains("/playlist/");

    let mut builder = Response::builder()
        .status(status)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*");

    if is_m3u8 {
        let Ok(text) = resp.text().await else {
            return err_response(StatusCode::BAD_GATEWAY, "Errore lettura playlist");
        };
        let rewritten = rewrite_m3u8(&text, &final_url);
        return builder
            .header(header::CONTENT_TYPE, "application/vnd.apple.mpegurl; charset=utf-8")
            .header(header::CACHE_CONTROL, "no-store")
            .body(Body::from(rewritten))
            .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response());
    }

    builder = builder.header(header::CONTENT_TYPE, ct);
    for h in [
        header::ACCEPT_RANGES,
        header::CONTENT_RANGE,
        header::CONTENT_LENGTH,
        header::CACHE_CONTROL,
    ] {
        if let Some(v) = resp.headers().get(&h) {
            builder = builder.header(h, v);
        }
    }
    builder
        .body(Body::from_stream(resp.bytes_stream()))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

async fn maybe_wrap_hls_url(mut res: crate::models::StreamResponse) -> crate::models::StreamResponse {
    if let Ok(parsed) = Url::parse(&res.hls_url) {
        if let Some(host) = parsed.host_str() {
            if DomainResolver::global().is_host_blocked_by_os_dns(host).await {
                res.hls_url = proxy_url_for(&res.hls_url);
            }
        }
    }
    res
}

async fn stream_handler(Path(id_str): Path<String>, Query(q): Query<StreamQuery>) -> Response {
    let Ok(id) = id_str.parse::<i32>() else {
        return err_response(StatusCode::BAD_REQUEST, "ID titolo non valido");
    };
    let episode_id = q.episode_id.as_deref().and_then(|s| s.parse::<i32>().ok());
    let refresh = q.refresh.as_deref() == Some("1");
    match StreamResolver::global()
        .resolve_hls(id, episode_id, refresh)
        .await
    {
        Ok(res) => Json(maybe_wrap_hls_url(res).await).into_response(),
        Err(e) => err_response(StatusCode::BAD_GATEWAY, e),
    }
}

async fn preview_impl(id_str: String, slug: String, q: PreviewQuery) -> Response {
    let Ok(id) = id_str.parse::<i32>() else {
        return err_response(StatusCode::BAD_REQUEST, "ID titolo non valido");
    };
    let refresh = q.refresh.as_deref() == Some("1");
    let embed_url = match CatalogService::global()
        .get_preview_embed_url(id, &slug, refresh)
        .await
    {
        Ok(Some(url)) if !url.trim().is_empty() => url,
        Ok(_) => return err_response(StatusCode::NOT_FOUND, "Anteprima non disponibile"),
        Err(e) => return err_response(StatusCode::BAD_GATEWAY, e),
    };
    match StreamResolver::global()
        .resolve_preview_hls(id, &embed_url, refresh)
        .await
    {
        Ok(res) => Json(maybe_wrap_hls_url(res).await).into_response(),
        Err(e) => err_response(StatusCode::BAD_GATEWAY, e),
    }
}

async fn preview_no_slug_handler(
    Path(id_str): Path<String>,
    Query(q): Query<PreviewQuery>,
) -> Response {
    preview_impl(id_str, String::new(), q).await
}

async fn preview_with_slug_handler(
    Path((id_str, slug)): Path<(String, String)>,
    Query(q): Query<PreviewQuery>,
) -> Response {
    preview_impl(id_str, slug, q).await
}

async fn static_handler(uri: Uri) -> Response {
    let raw_path = uri.path().trim_start_matches('/');
    let path = if raw_path.is_empty() {
        "index.html"
    } else {
        raw_path
    };

    if let Some(content) = WebAssets::get(path) {
        let mime = mime_guess::from_path(path).first_or_octet_stream();
        let cache = if path.starts_with("assets/") {
            "public, max-age=31536000, immutable"
        } else {
            "no-cache"
        };
        return (
            [
                (header::CONTENT_TYPE, HeaderValue::from_str(mime.as_ref()).unwrap()),
                (header::CACHE_CONTROL, HeaderValue::from_static(cache)),
            ],
            content.data.into_owned(),
        )
            .into_response();
    }

    if !path.starts_with("api/") {
        if let Some(index) = WebAssets::get("index.html") {
            return (
                [
                    (header::CONTENT_TYPE, HeaderValue::from_static("text/html; charset=utf-8")),
                    (header::CACHE_CONTROL, HeaderValue::from_static("no-cache")),
                ],
                index.data.into_owned(),
            )
                .into_response();
        }
    }

    (StatusCode::NOT_FOUND, "Not Found").into_response()
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct SyncKeyPayload {
    sync_key: String,
}

fn luma_data_dir() -> PathBuf {
    let base = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    base.join("Luma")
}

fn sync_key_file_path() -> PathBuf {
    luma_data_dir().join("sync-key.txt")
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopThemePayload {
    pub theme: String,
    pub bg: String,
    #[serde(default)]
    pub surface: String,
    #[serde(default)]
    pub accent: String,
}

impl Default for DesktopThemePayload {
    fn default() -> Self {
        Self {
            theme: "obsidian".to_string(),
            bg: "#090A0D".to_string(),
            surface: "#161922".to_string(),
            accent: "#E50914".to_string(),
        }
    }
}

static DESKTOP_THEME_CALLBACK: OnceLock<Box<dyn Fn(DesktopThemePayload) + Send + Sync>> =
    OnceLock::new();

static DESKTOP_WINDOW_ACTION_CALLBACK: OnceLock<Box<dyn Fn(String) + Send + Sync>> =
    OnceLock::new();

pub fn set_desktop_theme_callback<F>(cb: F)
where
    F: Fn(DesktopThemePayload) + Send + Sync + 'static,
{
    let _ = DESKTOP_THEME_CALLBACK.set(Box::new(cb));
}

pub fn set_desktop_window_action_callback<F>(cb: F)
where
    F: Fn(String) + Send + Sync + 'static,
{
    let _ = DESKTOP_WINDOW_ACTION_CALLBACK.set(Box::new(cb));
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DownloadStartQuery {
    title_id: i32,
    slug: Option<String>,
    title_name: Option<String>,
    #[serde(rename = "type")]
    media_type: Option<String>,
    cover: Option<String>,
    year: Option<String>,
    season_number: Option<i32>,
    episode_id: Option<i32>,
    episode_number: Option<i32>,
    episode_name: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DownloadKeyQuery {
    key: Option<String>,
    title_id: Option<i32>,
}

async fn downloads_list_handler() -> impl IntoResponse {
    let items = OfflineDownloadManager::global().list();
    (StatusCode::OK, Json(DownloadListResponse { items })).into_response()
}

async fn downloads_start_handler(
    headers: HeaderMap,
    Query(q): Query<DownloadStartQuery>,
) -> impl IntoResponse {
    if !check_local_origin(&headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let item = OfflineDownloadManager::global().start(DownloadStartParams {
        title_id: q.title_id,
        slug: q.slug.unwrap_or_default(),
        title_name: q.title_name.unwrap_or_default(),
        media_type: q.media_type.unwrap_or_else(|| "movie".to_string()),
        cover: q.cover.unwrap_or_default(),
        year: q.year.unwrap_or_default(),
        season_number: q.season_number,
        episode_id: q.episode_id,
        episode_number: q.episode_number,
        episode_name: q.episode_name.unwrap_or_default(),
    });
    (StatusCode::OK, Json(DownloadStartResponse { ok: true, item })).into_response()
}

async fn downloads_cancel_handler(
    headers: HeaderMap,
    Query(q): Query<DownloadKeyQuery>,
) -> impl IntoResponse {
    if !check_local_origin(&headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    if let Some(k) = q.key.as_deref() {
        OfflineDownloadManager::global().cancel(k);
    }
    let items = OfflineDownloadManager::global().list();
    (StatusCode::OK, Json(DownloadListResponse { items })).into_response()
}

async fn downloads_delete_handler(
    headers: HeaderMap,
    Query(q): Query<DownloadKeyQuery>,
) -> impl IntoResponse {
    if !check_local_origin(&headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    OfflineDownloadManager::global().delete(q.key.as_deref(), q.title_id);
    let items = OfflineDownloadManager::global().list();
    (StatusCode::OK, Json(DownloadListResponse { items })).into_response()
}

async fn downloads_media_handler(
    Path((key, filename)): Path<(String, String)>,
    req_headers: HeaderMap,
) -> impl IntoResponse {
    let Some(path) = OfflineDownloadManager::global().get_media_file(&key, &filename) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Ok(bytes) = tokio::fs::read(&path).await else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let total_len = bytes.len();
    let lower = filename.to_ascii_lowercase();
    let mime = if lower.ends_with(".m3u8") {
        "application/vnd.apple.mpegurl"
    } else if lower.ends_with(".ts") {
        "video/mp2t"
    } else if lower.ends_with(".mp4") || lower.ends_with(".m4s") {
        "video/mp4"
    } else if lower.ends_with(".vtt") {
        "text/vtt; charset=utf-8"
    } else {
        "application/octet-stream"
    };

    if let Some(range_val) = req_headers.get(header::RANGE).and_then(|v| v.to_str().ok()) {
        if let Some(spec) = range_val.strip_prefix("bytes=") {
            let mut parts = spec.splitn(2, '-');
            let start_s = parts.next().unwrap_or("").trim();
            let end_s = parts.next().unwrap_or("").trim();
            if let Ok(start) = start_s.parse::<usize>() {
                if start < total_len {
                    let end = end_s
                        .parse::<usize>()
                        .ok()
                        .map(|e| e.min(total_len.saturating_sub(1)))
                        .unwrap_or_else(|| total_len.saturating_sub(1));
                    if end >= start {
                        let slice = bytes[start..=end].to_vec();
                        return Response::builder()
                            .status(StatusCode::PARTIAL_CONTENT)
                            .header(header::CONTENT_TYPE, mime)
                            .header(header::CACHE_CONTROL, "no-store")
                            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                            .header(header::ACCEPT_RANGES, "bytes")
                            .header(
                                header::CONTENT_RANGE,
                                format!("bytes {}-{}/{}", start, end, total_len),
                            )
                            .header(header::CONTENT_LENGTH, slice.len().to_string())
                            .body(Body::from(slice))
                            .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response());
                    }
                }
            }
        }
    }

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime)
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_LENGTH, total_len.to_string())
        .body(Body::from(bytes))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

async fn post_desktop_focus_handler(headers: HeaderMap) -> StatusCode {
    if !check_local_origin(&headers) {
        return StatusCode::FORBIDDEN;
    }
    if let Some(cb) = DESKTOP_WINDOW_ACTION_CALLBACK.get() {
        cb("focus".to_string());
    }
    StatusCode::NO_CONTENT
}

async fn post_desktop_attention_handler(headers: HeaderMap) -> StatusCode {
    if !check_local_origin(&headers) {
        return StatusCode::FORBIDDEN;
    }
    if let Some(cb) = DESKTOP_WINDOW_ACTION_CALLBACK.get() {
        cb("attention".to_string());
    }
    StatusCode::NO_CONTENT
}

fn desktop_theme_file_path() -> PathBuf {
    luma_data_dir().join("window-theme.json")
}

fn is_valid_hex_color(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 7 && b[0] == b'#' && b[1..].iter().all(|c| c.is_ascii_hexdigit())
}

pub fn load_saved_desktop_theme() -> DesktopThemePayload {
    let Ok(raw) = fs::read_to_string(desktop_theme_file_path()) else {
        return DesktopThemePayload::default();
    };
    match serde_json::from_str::<DesktopThemePayload>(&raw) {
        Ok(p) if is_valid_hex_color(p.bg.trim()) => p,
        _ => DesktopThemePayload::default(),
    }
}

async fn post_desktop_theme_handler(
    headers: HeaderMap,
    Json(mut payload): Json<DesktopThemePayload>,
) -> StatusCode {
    if !check_local_origin(&headers) {
        return StatusCode::FORBIDDEN;
    }
    payload.bg = payload.bg.trim().to_string();
    payload.surface = payload.surface.trim().to_string();
    payload.accent = payload.accent.trim().to_string();
    if !is_valid_hex_color(&payload.bg) {
        return StatusCode::BAD_REQUEST;
    }
    if !payload.surface.is_empty() && !is_valid_hex_color(&payload.surface) {
        payload.surface.clear();
    }
    if !payload.accent.is_empty() && !is_valid_hex_color(&payload.accent) {
        payload.accent.clear();
    }
    let path = desktop_theme_file_path();
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(serialized) = serde_json::to_string(&payload) {
        let _ = fs::write(&path, serialized);
    }
    if let Some(cb) = DESKTOP_THEME_CALLBACK.get() {
        cb(payload);
    }
    StatusCode::OK
}

fn is_local_origin(origin: &str) -> bool {
    if let Ok(parsed) = Url::parse(origin) {
        if parsed.scheme() == "http" || parsed.scheme() == "https" {
            if let Some(host) = parsed.host_str() {
                return host == "127.0.0.1" || host == "localhost" || host == "[::1]";
            }
        }
    }
    false
}

fn check_local_origin(headers: &HeaderMap) -> bool {
    match headers.get(header::ORIGIN).and_then(|v| v.to_str().ok()) {
        Some(origin) => is_local_origin(origin),
        None => true,
    }
}

async fn get_sync_key_handler(headers: HeaderMap) -> Response {
    if !check_local_origin(&headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let key = fs::read_to_string(sync_key_file_path())
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| s.len() >= 24 && s.len() <= 128)
        .unwrap_or_default();
    Json(SyncKeyPayload { sync_key: key }).into_response()
}

async fn put_sync_key_handler(headers: HeaderMap, Json(payload): Json<SyncKeyPayload>) -> StatusCode {
    if !check_local_origin(&headers) {
        return StatusCode::FORBIDDEN;
    }
    let trimmed = payload.sync_key.trim();
    if trimmed.len() < 24 || trimmed.len() > 128 {
        return StatusCode::BAD_REQUEST;
    }
    let path = sync_key_file_path();
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if fs::write(&path, trimmed).is_ok() {
        StatusCode::OK
    } else {
        StatusCode::INTERNAL_SERVER_ERROR
    }
}

async fn delete_sync_key_handler(headers: HeaderMap) -> StatusCode {
    if !check_local_origin(&headers) {
        return StatusCode::FORBIDDEN;
    }
    let path = sync_key_file_path();
    if path.exists() {
        let _ = fs::remove_file(path);
    }
    StatusCode::OK
}

pub fn build_router() -> Router {
    let cors = CorsLayer::new()
        .allow_origin(AllowOrigin::predicate(|origin, _| {
            origin.to_str().map(is_local_origin).unwrap_or(false)
        }))
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers([header::CONTENT_TYPE, header::AUTHORIZATION]);

    Router::new()
        .route("/api/health", get(health_handler))
        .route("/api/home", get(home_handler))
        .route("/api/genres", get(genres_handler))
        .route("/api/search", get(search_handler))
        .route("/api/title/{id}", get(title_no_slug_handler))
        .route("/api/title/{id}/{slug}", get(title_with_slug_handler))
        .route(
            "/api/title/{id}/{slug}/season/{seasonNumber}",
            get(season_handler),
        )
        .route("/api/stream/{id}", get(stream_handler))
        .route("/api/preview/{id}", get(preview_no_slug_handler))
        .route("/api/preview/{id}/{slug}", get(preview_with_slug_handler))
        .route("/api/doh-proxy", get(doh_proxy_handler))
        .route("/api/update/status", get(update_status_handler))
        .route("/api/update/check", post(update_check_handler))
        .route("/api/update/install", post(update_install_handler))
        .route("/api/update/dismiss", post(update_dismiss_handler))
        .route(
            "/api/sync-key",
            get(get_sync_key_handler)
                .put(put_sync_key_handler)
                .delete(delete_sync_key_handler),
        )
        .route("/api/desktop/theme", post(post_desktop_theme_handler))
        .route("/api/desktop/focus", post(post_desktop_focus_handler))
        .route("/api/desktop/attention", post(post_desktop_attention_handler))
        .route("/api/downloads", get(downloads_list_handler))
        .route("/api/downloads/start", post(downloads_start_handler))
        .route("/api/downloads/cancel", post(downloads_cancel_handler))
        .route("/api/downloads/delete", post(downloads_delete_handler))
        .route(
            "/api/downloads/media/{key}/{filename}",
            get(downloads_media_handler),
        )
        .fallback(static_handler)
        .layer(cors)
}

pub async fn bind_listener(preferred_port: u16) -> std::io::Result<(TcpListener, u16)> {
    let preferred_addr = SocketAddr::from(([127, 0, 0, 1], preferred_port));
    // Wait briefly for a previous/updating instance to release preferred_port so WebView2 keeps a stable origin.
    for attempt in 0..25 {
        if let Ok(listener) = TcpListener::bind(preferred_addr).await {
            let port = listener.local_addr()?.port();
            return Ok((listener, port));
        }
        if attempt < 24 {
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    }
    let fallback = TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], 0))).await?;
    let port = fallback.local_addr()?.port();
    Ok((fallback, port))
}
