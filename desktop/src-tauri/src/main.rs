#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{webview::Color, WebviewUrl, WebviewWindowBuilder};
use url::Url;
use vela_core::server::{bind_listener, build_router};
use vela_core::updater::cleanup_old_binary;

fn main() {
    cleanup_old_binary();

    let rt = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .expect("Impossibile avviare runtime Tokio");

    let (listener, port) = rt
        .block_on(bind_listener(18080))
        .expect("Impossibile avviare server locale Luma");

    rt.spawn(async move {
        let app = build_router();
        let _ = axum::serve(listener, app).await;
    });

    let app_url = Url::parse(&format!("http://127.0.0.1:{}/", port)).expect("Invalid local URL");

    tauri::Builder::default()
        .setup(move |app| {
            let _win = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(app_url))
                .title("Luma")
                .inner_size(1280.0, 800.0)
                .min_inner_size(960.0, 620.0)
                .center()
                .resizable(true)
                .decorations(true)
                .background_color(Color(9, 10, 13, 255))
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Errore durante l'avvio di Luma Desktop");
}
