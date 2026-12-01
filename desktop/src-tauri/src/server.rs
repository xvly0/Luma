use crate::catalog_service::CatalogService;
use crate::domain_resolver::{DomainResolver, USER_AGENT};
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
use std::time::Duration;
use tokio::net::TcpListener;
use tower_http::cors::{Any, CorsLayer};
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
    match CatalogService::global()
        .search(query_str, media_type, genre_id, page)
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
    let uri_attr_re = Regex::new(r#"URI="([^"]+)""#).unwrap();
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

fn sync_key_file_path() -> PathBuf {
    let base = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    base.join("Luma").join("sync-key.txt")
}

async fn get_sync_key_handler() -> Json<SyncKeyPayload> {
    let key = fs::read_to_string(sync_key_file_path())
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| s.len() >= 24 && s.len() <= 128)
        .unwrap_or_default();
    Json(SyncKeyPayload { sync_key: key })
}

async fn put_sync_key_handler(Json(payload): Json<SyncKeyPayload>) -> StatusCode {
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

async fn delete_sync_key_handler() -> StatusCode {
    let path = sync_key_file_path();
    if path.exists() {
        let _ = fs::remove_file(path);
    }
    StatusCode::OK
}

pub fn build_router() -> Router {
    let cors = CorsLayer::new()
        .allow_origin(Any)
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
