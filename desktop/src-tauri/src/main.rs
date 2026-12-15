#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{webview::Color, UserAttentionType, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use url::Url;
use vela_core::server::{
    bind_listener, build_router, load_saved_desktop_theme, set_desktop_theme_callback,
    set_desktop_window_action_callback, DesktopThemePayload,
};
use vela_core::updater::cleanup_old_binary;

fn parse_hex_rgb(hex: &str) -> Option<(u8, u8, u8)> {
    let s = hex.trim().strip_prefix('#')?;
    if s.len() != 6 {
        return None;
    }
    let r = u8::from_str_radix(&s[0..2], 16).ok()?;
    let g = u8::from_str_radix(&s[2..4], 16).ok()?;
    let b = u8::from_str_radix(&s[4..6], 16).ok()?;
    Some((r, g, b))
}

#[cfg(windows)]
fn apply_window_theme(window: &WebviewWindow, payload: &DesktopThemePayload) {
    use core::ffi::c_void;

    const DWMWA_USE_IMMERSIVE_DARK_MODE: u32 = 20;
    const DWMWA_BORDER_COLOR: u32 = 34;
    const DWMWA_CAPTION_COLOR: u32 = 35;
    const DWMWA_TEXT_COLOR: u32 = 36;

    #[link(name = "dwmapi")]
    extern "system" {
        fn DwmSetWindowAttribute(
            hwnd: *mut c_void,
            dw_attribute: u32,
            pv_attribute: *const c_void,
            cb_attribute: u32,
        ) -> i32;
    }

    let (bg_r, bg_g, bg_b) = parse_hex_rgb(&payload.bg).unwrap_or((9, 10, 13));
    let (border_r, border_g, border_b) =
        parse_hex_rgb(&payload.surface).unwrap_or((22, 25, 34));

    let _ = window.set_background_color(Some(Color(bg_r, bg_g, bg_b, 255)));

    let Ok(hwnd) = window.hwnd() else {
        return;
    };
    let raw_hwnd = hwnd.0 as *mut c_void;

    let dark_mode: u32 = 1;
    let caption_colorref: u32 = ((bg_b as u32) << 16) | ((bg_g as u32) << 8) | (bg_r as u32);
    let text_colorref: u32 = (250u32 << 16) | (246u32 << 8) | 245u32; // #F5F6FA
    let border_colorref: u32 =
        ((border_b as u32) << 16) | ((border_g as u32) << 8) | (border_r as u32);

    unsafe {
        let _ = DwmSetWindowAttribute(
            raw_hwnd,
            DWMWA_USE_IMMERSIVE_DARK_MODE,
            &dark_mode as *const u32 as *const c_void,
            std::mem::size_of::<u32>() as u32,
        );
        let _ = DwmSetWindowAttribute(
            raw_hwnd,
            DWMWA_CAPTION_COLOR,
            &caption_colorref as *const u32 as *const c_void,
            std::mem::size_of::<u32>() as u32,
        );
        let _ = DwmSetWindowAttribute(
            raw_hwnd,
            DWMWA_TEXT_COLOR,
            &text_colorref as *const u32 as *const c_void,
            std::mem::size_of::<u32>() as u32,
        );
        let _ = DwmSetWindowAttribute(
            raw_hwnd,
            DWMWA_BORDER_COLOR,
            &border_colorref as *const u32 as *const c_void,
            std::mem::size_of::<u32>() as u32,
        );
    }
}

#[cfg(not(windows))]
fn apply_window_theme(window: &WebviewWindow, payload: &DesktopThemePayload) {
    let (bg_r, bg_g, bg_b) = parse_hex_rgb(&payload.bg).unwrap_or((9, 10, 13));
    let _ = window.set_background_color(Some(Color(bg_r, bg_g, bg_b, 255)));
}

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
    let initial_theme = load_saved_desktop_theme();
    let (init_r, init_g, init_b) = parse_hex_rgb(&initial_theme.bg).unwrap_or((9, 10, 13));

    tauri::Builder::default()
        .setup(move |app| {
            let win = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(app_url))
                .title("Luma")
                .inner_size(1280.0, 800.0)
                .min_inner_size(960.0, 620.0)
                .center()
                .resizable(true)
                .decorations(true)
                .background_color(Color(init_r, init_g, init_b, 255))
                .build()?;

            apply_window_theme(&win, &initial_theme);

            let app_handle = app.handle().clone();
            let win_clone = win.clone();
            set_desktop_theme_callback(move |payload| {
                let target_win = win_clone.clone();
                let _ = app_handle.run_on_main_thread(move || {
                    apply_window_theme(&target_win, &payload);
                });
            });

            let app_handle2 = app.handle().clone();
            let win_clone2 = win.clone();
            set_desktop_window_action_callback(move |action| {
                let target_win = win_clone2.clone();
                let _ = app_handle2.run_on_main_thread(move || {
                    if action == "focus" {
                        let _ = target_win.unminimize();
                        let _ = target_win.show();
                        let _ = target_win.set_focus();
                    } else if action == "attention" {
                        if !target_win.is_focused().unwrap_or(true) {
                            let _ = target_win
                                .request_user_attention(Some(UserAttentionType::Informational));
                        }
                    }
                });
            });

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Errore durante l'avvio di Luma Desktop");
}
