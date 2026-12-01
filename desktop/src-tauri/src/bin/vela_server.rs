use vela_core::server::{bind_listener, build_router};

#[tokio::main]
async fn main() {
    let port: u16 = std::env::args()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .or_else(|| std::env::var("PORT").ok().and_then(|s| s.parse().ok()))
        .unwrap_or(18081);

    let (listener, actual_port) = bind_listener(port)
        .await
        .expect("Impossibile avviare vela-server");

    println!(
        "Luma Rust Backend in ascolto su http://127.0.0.1:{}",
        actual_port
    );

    let app = build_router();
    axum::serve(listener, app)
        .await
        .expect("Errore server HTTP");
}
