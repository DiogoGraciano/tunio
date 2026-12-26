use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::addons::AddonManifest;
use crate::quality::{AudioQuality, QualityFilter};

/// Addon installed by the user, together with its parsed manifest.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledAddon {
    pub id: String,
    pub url: String,
    pub enabled: bool,
    pub installed_at: i64,
    pub manifest: AddonManifest,
    pub music_catalog_count: usize,
    pub can_search: bool,
    pub can_stream: bool,
}

// ---------------------------------------------------------------------------
// Addon protocol payloads (Stremio compatible subset)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct MetaVideo {
    pub id: String,
    pub title: Option<String>,
    pub released: Option<String>,
    pub thumbnail: Option<String>,
    pub episode: Option<u32>,
    pub season: Option<u32>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Meta {
    pub id: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub name: String,
    pub poster: Option<String>,
    pub poster_shape: Option<String>,
    pub description: Option<String>,
    pub release_info: Option<String>,
    pub logo: Option<String>,
    pub background: Option<String>,
    pub videos: Vec<MetaVideo>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

/// A catalog/meta item enriched with the addon it came from.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchItem {
    #[serde(flatten)]
    pub meta: Meta,
    pub addon_id: String,
    pub addon_name: String,
    pub catalog_id: String,
    pub catalog_name: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AddonError {
    pub addon_id: String,
    pub addon_name: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResponse {
    pub items: Vec<SearchItem>,
    pub errors: Vec<AddonError>,
    pub scanned_addons: usize,
}

/// A torrent stream returned by an addon, parsed and classified by quality.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamItem {
    pub addon_id: String,
    pub addon_name: String,
    pub name: Option<String>,
    pub title: Option<String>,
    pub description: Option<String>,
    pub filename: Option<String>,
    pub quality: AudioQuality,
    pub matches_filter: bool,
    pub seeders: Option<u32>,
    pub size_bytes: Option<u64>,
    pub info_hash: Option<String>,
    pub file_idx: Option<usize>,
    /// Magnet link or `.torrent` URL that can be sent straight to the engine.
    pub source: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamsResponse {
    pub streams: Vec<StreamItem>,
    pub total: usize,
    pub matching: usize,
    pub errors: Vec<AddonError>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MetaResponse {
    pub meta: Option<Meta>,
}

// ---------------------------------------------------------------------------
// Downloads
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DownloadStatus {
    Initializing,
    Downloading,
    Paused,
    Completed,
    Error,
}

impl DownloadStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            DownloadStatus::Initializing => "initializing",
            DownloadStatus::Downloading => "downloading",
            DownloadStatus::Paused => "paused",
            DownloadStatus::Completed => "completed",
            DownloadStatus::Error => "error",
        }
    }

    pub fn from_str(s: &str) -> Self {
        match s {
            "initializing" => DownloadStatus::Initializing,
            "downloading" => DownloadStatus::Downloading,
            "paused" => DownloadStatus::Paused,
            "completed" => DownloadStatus::Completed,
            _ => DownloadStatus::Error,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Download {
    pub id: i64,
    pub name: String,
    pub info_hash: Option<String>,
    pub status: DownloadStatus,
    pub progress_bytes: u64,
    pub total_bytes: u64,
    pub download_speed_bps: u64,
    pub upload_speed_bps: u64,
    pub eta_secs: Option<u64>,
    pub peers: Option<u32>,
    pub selected_files: u32,
    pub total_files: u32,
    pub error: Option<String>,
    pub added_at: i64,
    pub completed_at: Option<i64>,
    pub quality_label: Option<String>,
    pub source_title: Option<String>,
}

/// Returned when a download is started (or when an identical info hash is
/// already managed, in which case `created` is `false`).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StartDownloadResult {
    pub download: Download,
    pub created: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadFile {
    pub file_index: usize,
    pub path: String,
    pub length: u64,
    pub selected: bool,
    pub is_audio: bool,
}

// ---------------------------------------------------------------------------
// Library
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    pub id: i64,
    pub download_id: Option<i64>,
    pub file_index: Option<usize>,
    pub path: String,
    pub file_name: String,
    pub title: String,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub track_no: Option<u32>,
    pub duration_ms: Option<u64>,
    pub quality: AudioQuality,
    pub size_bytes: u64,
    /// `false` while the file is still being downloaded (playable via
    /// BitTorrent streaming, but tags might not be readable yet).
    pub ready: bool,
    pub favorite: bool,
    pub added_at: i64,
    /// Local HTTP URL usable by the `<audio>` element.
    pub stream_url: Option<String>,
}

// ---------------------------------------------------------------------------
// Settings / info
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub quality_filter: QualityFilter,
    pub seed_after_complete: bool,
    pub downloads_dir: String,
    pub data_dir: String,
    pub version: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryStats {
    pub track_count: usize,
    pub total_bytes: u64,
    pub library_bytes: u64,
    pub free_space_bytes: Option<u64>,
}
