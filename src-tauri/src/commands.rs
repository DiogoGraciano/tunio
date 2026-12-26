//! Tauri commands exposed to the frontend. They are thin wrappers around
//! [`AppCore`] that translate arguments and errors for the webview.

use std::sync::Arc;

use tauri::State;

use crate::core::AppCore;
use crate::error::{AppError, AppResult};
use crate::models::{
    Download, DownloadFile, InstalledAddon, LibraryStats, MetaResponse, SearchResponse, Settings,
    StartDownloadResult, StreamsResponse, Track,
};
use crate::quality::{is_audio_file_name, QualityFilter};

type Core<'a> = State<'a, Arc<AppCore>>;

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn get_settings(core: Core<'_>) -> Settings {
    core.settings()
}

#[tauri::command]
pub fn save_quality_filter(core: Core<'_>, filter: QualityFilter) -> AppResult<Settings> {
    core.save_quality_filter(filter)
}

#[tauri::command]
pub fn save_preferences(core: Core<'_>, seed_after_complete: bool) -> AppResult<Settings> {
    core.save_preferences(seed_after_complete)
}

// ---------------------------------------------------------------------------
// Addons / discovery
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn list_addons(core: Core<'_>) -> AppResult<Vec<InstalledAddon>> {
    core.addons.list()
}

#[tauri::command]
pub async fn install_addon(core: Core<'_>, url: String) -> Result<InstalledAddon, String> {
    core.addons.install(&url).await
}

#[tauri::command]
pub fn remove_addon(core: Core<'_>, id: String) -> AppResult<bool> {
    core.addons.remove(&id)
}

#[tauri::command]
pub fn set_addon_enabled(core: Core<'_>, id: String, enabled: bool) -> AppResult<bool> {
    core.addons.set_enabled(&id, enabled)
}

#[tauri::command]
pub async fn search_music(core: Core<'_>, query: String) -> AppResult<SearchResponse> {
    Ok(core.search(&query).await)
}

#[tauri::command]
pub async fn get_meta(
    core: Core<'_>,
    addon_id: String,
    kind: String,
    id: String,
) -> Result<MetaResponse, String> {
    core.get_meta(&addon_id, &kind, &id).await
}

#[tauri::command]
pub async fn get_streams(
    core: Core<'_>,
    addon_id: Option<String>,
    kind: String,
    id: String,
    fallback_title: Option<String>,
) -> AppResult<StreamsResponse> {
    core.get_streams(
        addon_id.as_deref(),
        &kind,
        &id,
        fallback_title.as_deref(),
    )
    .await
}

// ---------------------------------------------------------------------------
// Downloads
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn start_download(
    core: Core<'_>,
    source: String,
    title: Option<String>,
    file_idx: Option<usize>,
    quality_label: Option<String>,
    addon_name: Option<String>,
) -> AppResult<StartDownloadResult> {
    core.start_download(
        &source,
        title.as_deref(),
        file_idx,
        quality_label.as_deref(),
        addon_name.as_deref(),
    )
    .await
}

#[tauri::command]
pub async fn add_magnet(core: Core<'_>, source: String) -> AppResult<StartDownloadResult> {
    core.start_download(&source, None, None, None, None).await
}

#[tauri::command]
pub fn list_downloads(core: Core<'_>) -> Vec<Download> {
    core.list_downloads()
}

#[tauri::command]
pub fn get_download_files(core: Core<'_>, id: i64) -> AppResult<Vec<DownloadFile>> {
    let files = core.db.list_download_files(id)?;
    Ok(files
        .into_iter()
        .map(|file| DownloadFile {
            is_audio: is_audio_file_name(&file.path),
            file_index: file.file_index,
            path: file.path,
            length: file.length,
            selected: file.selected,
        })
        .collect())
}

#[tauri::command]
pub async fn pause_download(core: Core<'_>, id: i64) -> AppResult<()> {
    core.torrents.pause(id).await
}

#[tauri::command]
pub async fn resume_download(core: Core<'_>, id: i64) -> AppResult<()> {
    core.torrents.resume(id).await
}

#[tauri::command]
pub async fn remove_download(
    core: Core<'_>,
    id: i64,
    delete_files: Option<bool>,
) -> AppResult<()> {
    core.torrents.remove(id, delete_files.unwrap_or(false)).await
}

// ---------------------------------------------------------------------------
// Library
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn list_tracks(core: Core<'_>) -> AppResult<Vec<Track>> {
    core.list_tracks()
}

#[tauri::command]
pub fn set_track_favorite(core: Core<'_>, id: i64, favorite: bool) -> AppResult<bool> {
    core.set_track_favorite(id, favorite)
}

#[tauri::command]
pub fn get_library_stats(core: Core<'_>) -> AppResult<LibraryStats> {
    core.library_stats()
}

#[tauri::command]
pub async fn scan_library(core: Core<'_>) -> AppResult<Vec<Track>> {
    let core_for_scan = Arc::clone(core.inner());
    let _added = tokio::task::spawn_blocking(move || core_for_scan.scan_library_blocking()).await??;
    core.list_tracks()
}

// Keep `AppError` referenced for documentation links in this module.
#[allow(dead_code)]
fn _assert_error_is_send_sync() {
    fn assert<T: Send + Sync>() {}
    assert::<AppError>();
}
