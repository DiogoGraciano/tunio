//! Tunio — player e gerenciador de downloads de música via addons no estilo
//! Stremio e BitTorrent.

mod addons;
mod commands;
mod core;
mod db;
mod error;
mod metadata;
mod models;
mod quality;
mod stream_server;
mod torrent;

use tauri::Manager;

use crate::core::AppCore;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "info,librqbit=warn,tunio_lib=info".into()),
        )
        .try_init();

    tauri::Builder::default()
        .setup(|app| {
            let handle = app.handle().clone();
            let core = AppCore::init(handle)?;
            app.manage(core);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_settings,
            commands::save_quality_filter,
            commands::save_preferences,
            commands::list_addons,
            commands::install_addon,
            commands::remove_addon,
            commands::set_addon_enabled,
            commands::search_music,
            commands::get_meta,
            commands::get_streams,
            commands::start_download,
            commands::add_magnet,
            commands::list_downloads,
            commands::get_download_files,
            commands::pause_download,
            commands::resume_download,
            commands::remove_download,
            commands::list_tracks,
            commands::set_track_favorite,
            commands::get_library_stats,
            commands::scan_library,
        ])
        .run(tauri::generate_context!())
        .expect("erro ao iniciar o Tunio");
}

/// Re-exported so integration tests (and the mobile entry point) can reach the
/// core without depending on private modules.
pub use crate::core::AppCore as TunioCore;
