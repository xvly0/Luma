use crate::catalog_service::CatalogService;
use crate::domain_resolver::DomainResolver;
use crate::models::{ErrorResponse, HealthResponse};
use crate::stream_resolver::StreamResolver;
use crate::updater::DesktopUpdater;
use axum::{
    extract::{Path, Query},
    http::{header, HeaderValue, Method, StatusCode, Uri},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use rust_embed::Embed;
use serde::Deserialize;
use std::net::SocketAddr;
use tokio::net::TcpListener;
use tower_http::cors::{Any, CorsLayer};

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
        Ok(res) => Json(res).into_response(),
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
        Ok(res) => Json(res).into_response(),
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

pub fn build_router() -> Router {
    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods([Method::GET, Method::POST, Method::OPTIONS])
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
        .route("/api/update/status", get(update_status_handler))
        .route("/api/update/check", post(update_check_handler))
        .route("/api/update/install", post(update_install_handler))
        .route("/api/update/dismiss", post(update_dismiss_handler))
        .fallback(static_handler)
        .layer(cors)
}

pub async fn bind_listener(preferred_port: u16) -> std::io::Result<(TcpListener, u16)> {
    let preferred_addr = SocketAddr::from(([127, 0, 0, 1], preferred_port));
    match TcpListener::bind(preferred_addr).await {
        Ok(listener) => {
            let port = listener.local_addr()?.port();
            Ok((listener, port))
        }
        Err(_) => {
            let fallback = TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], 0))).await?;
            let port = fallback.local_addr()?.port();
            Ok((fallback, port))
        }
    }
}
