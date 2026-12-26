//! Application core: wires together the SQLite database, the Stremio addon
//! client, the BitTorrent engine and the local audio streaming server.
//!
//! It is owned by Tauri's managed state (`Arc<AppCore>`) and is independent
//! from the command layer, which keeps the individual pieces easy to test.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use librqbit::{DhtSessionConfig, Session, SessionOptions};
use parking_lot::RwLock;
use tauri::{AppHandle, Emitter, Manager};

use crate::addons::AddonManager;
use crate::db::{Db, TrackRow, TrackUpsert};
use crate::error::{AppError, AppResult};
use crate::metadata::probe_audio_file;
use crate::models::{
    AddonError, Download, DownloadStatus, InstalledAddon, LibraryStats, Meta, MetaResponse,
    SearchResponse, Settings, StartDownloadResult, StreamItem, StreamsResponse, Track,
};
use crate::quality::{AudioQuality, Codec, QualityFilter};
use crate::stream_server::{start_stream_server, StreamServer};
use crate::torrent::{Notifier, TorrentManager};

fn resolve_downloads_dir(app: &AppHandle, db: &Db, data_dir: &Path) -> AppResult<PathBuf> {
    let stored = db
        .get_setting("downloads_dir")?
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());

    match stored {
        Some(path) => {
            let path = PathBuf::from(path);
            std::fs::create_dir_all(&path).map_err(|e| {
                AppError::msg(format!(
                    "não foi possível criar a pasta de downloads {}: {e}",
                    path.display()
                ))
            })?;
            Ok(path)
        }
        None => {
            let preferred = default_downloads_dir(app, data_dir);
            let chosen = match std::fs::create_dir_all(&preferred) {
                Ok(()) => preferred,
                Err(_) => {
                    let fallback = data_dir.join("downloads");
                    std::fs::create_dir_all(&fallback)?;
                    fallback
                }
            };
            db.set_setting("downloads_dir", &chosen.to_string_lossy())?;
            Ok(chosen)
        }
    }
}

fn default_downloads_dir(app: &AppHandle, data_dir: &Path) -> PathBuf {
    #[cfg(target_os = "android")]
    {
        // Scoped storage on Android: use the app-private directory, which
        // needs no runtime permission.
        let _ = app;
        data_dir.join("downloads")
    }
    #[cfg(not(target_os = "android"))]
    {
        app.path()
            .audio_dir()
            .ok()
            .filter(|p| !p.as_os_str().is_empty())
            .map(|p| p.join("Tunio"))
            .unwrap_or_else(|| data_dir.join("downloads"))
    }
}

#[derive(Debug, Clone)]
pub struct Preferences {
    pub quality_filter: QualityFilter,
    pub seed_after_complete: bool,
}

fn normalize_filter(filter: &mut QualityFilter) {
    let mut codecs: Vec<Codec> = Vec::new();
    for codec in filter.allowed_codecs.drain(..) {
        if codec != Codec::Other && !codecs.contains(&codec) {
            codecs.push(codec);
        }
    }
    filter.allowed_codecs = codecs;
    filter.min_bitrate_kbps = filter.min_bitrate_kbps.map(|v| v.clamp(8, 10_000));
    filter.min_bit_depth = filter.min_bit_depth.map(|v| v.clamp(1, 64));
    filter.min_sample_rate_hz = filter.min_sample_rate_hz.map(|v| v.clamp(8_000, 1_536_000));
}

fn load_preferences(db: &Db) -> Preferences {
    let quality_filter = db
        .get_setting("quality_filter")
        .ok()
        .flatten()
        .and_then(|raw| serde_json::from_str::<QualityFilter>(&raw).ok())
        .map(|mut filter| {
            normalize_filter(&mut filter);
            filter
        })
        .unwrap_or_default();
    let seed_after_complete = db
        .get_setting("seed_after_complete")
        .ok()
        .flatten()
        .map(|value| value == "true" || value == "1")
        .unwrap_or(false);
    Preferences {
        quality_filter,
        seed_after_complete,
    }
}

/// Bridges engine notifications to Tauri events consumed by the frontend.
struct TauriNotifier {
    app: AppHandle,
}

impl Notifier for TauriNotifier {
    fn downloads_updated(&self, downloads: Vec<Download>) {
        let _ = self.app.emit("downloads://updated", downloads);
    }

    fn library_changed(&self) {
        let _ = self.app.emit("library://updated", ());
    }
}

pub struct AppCore {
    pub db: Arc<Db>,
    pub addons: AddonManager,
    pub torrents: Arc<TorrentManager>,
    pub stream: StreamServer,
    pub data_dir: PathBuf,
    pub downloads_dir: PathBuf,
    prefs: RwLock<Preferences>,
    app: AppHandle,
}

impl AppCore {
    /// Builds the whole stack. Must be called from inside a Tokio runtime
    /// context (Tauri's setup hook runs it through `async_runtime::block_on`).
    pub fn init(app: AppHandle) -> AppResult<Arc<Self>> {
        let data_dir = app
            .path()
            .app_data_dir()
            .map_err(|e| AppError::msg(format!("não foi possível resolver o diretório de dados: {e}")))?;
        std::fs::create_dir_all(&data_dir)?;
        let db_path = data_dir.join("tunio.db");
        let db = Arc::new(Db::open(&db_path)?);
        let downloads_dir = resolve_downloads_dir(&app, &db, &data_dir)?;

        let notifier: Arc<dyn Notifier> = Arc::new(TauriNotifier { app: app.clone() });

        // The default librqbit DHT persistence resolves an OS config directory
        // that does not exist on Android, which made session startup fail
        // there. Point it at our own app data directory instead.
        let session_opts = SessionOptions {
            dht: Some(DhtSessionConfig {
                persistence: Some(librqbit::dht::DhtPersistenceConfig {
                    config_filename: Some(data_dir.join("dht.json")),
                    ..Default::default()
                }),
                ..Default::default()
            }),
            ..Default::default()
        };
        let session = tauri::async_runtime::block_on(Session::new_with_opts(
            downloads_dir.clone(),
            session_opts,
        ))
        .map_err(|e| AppError::context("não foi possível iniciar o motor BitTorrent", e))?;

        let torrents = TorrentManager::new(
            session,
            Arc::clone(&db),
            downloads_dir.clone(),
            notifier,
        );
        let prefs = load_preferences(&db);
        torrents.set_quality_filter(prefs.quality_filter.clone());
        torrents.set_seed_after_complete(prefs.seed_after_complete);

        let addons = AddonManager::new(Arc::clone(&db));
        let stream = tauri::async_runtime::block_on(start_stream_server(
            Arc::clone(&db),
            Arc::clone(&torrents),
        ))
        .map_err(AppError::msg)?;

        let core = Arc::new(Self {
            db,
            addons,
            torrents,
            stream,
            data_dir,
            downloads_dir,
            prefs: RwLock::new(prefs),
            app,
        });

        // Both calls spawn Tokio tasks, so they must run inside the runtime
        // context (Tauri's synchronous `setup` hook is not one by itself).
        tauri::async_runtime::block_on(async {
            core.torrents.start_watcher();
            core.torrents.restore_pending();
        });
        Ok(core)
    }

    // ------------------------------------------------------------------
    // Settings
    // ------------------------------------------------------------------

    pub fn settings(&self) -> Settings {
        let prefs = self.prefs.read().clone();
        Settings {
            quality_filter: prefs.quality_filter,
            seed_after_complete: prefs.seed_after_complete,
            downloads_dir: self.downloads_dir.to_string_lossy().to_string(),
            data_dir: self.data_dir.to_string_lossy().to_string(),
            version: env!("CARGO_PKG_VERSION").to_string(),
        }
    }

    pub fn save_quality_filter(&self, mut filter: QualityFilter) -> AppResult<Settings> {
        normalize_filter(&mut filter);
        let encoded = serde_json::to_string(&filter)
            .map_err(|e| AppError::Internal(format!("filtro inválido: {e}")))?;
        self.db.set_setting("quality_filter", &encoded)?;
        self.prefs.write().quality_filter = filter.clone();
        self.torrents.set_quality_filter(filter);
        Ok(self.settings())
    }

    pub fn save_preferences(&self, seed_after_complete: bool) -> AppResult<Settings> {
        self.db.set_setting(
            "seed_after_complete",
            if seed_after_complete { "true" } else { "false" },
        )?;
        self.prefs.write().seed_after_complete = seed_after_complete;
        self.torrents.set_seed_after_complete(seed_after_complete);
        Ok(self.settings())
    }

    pub fn current_filter(&self) -> QualityFilter {
        self.prefs.read().quality_filter.clone()
    }

    // ------------------------------------------------------------------
    // Addons / discovery
    // ------------------------------------------------------------------

    pub async fn search(&self, query: &str) -> SearchResponse {
        self.addons.search(query).await
    }

    pub async fn get_meta(
        &self,
        addon_id: &str,
        kind: &str,
        id: &str,
    ) -> Result<MetaResponse, String> {
        let meta: Option<Meta> = self.addons.get_meta(addon_id, kind, id).await?;
        Ok(MetaResponse { meta })
    }

    /// Streams from a single addon, or from every enabled addon when
    /// `addon_id` is omitted.
    pub async fn get_streams(
        &self,
        addon_id: Option<&str>,
        kind: &str,
        id: &str,
        fallback_title: Option<&str>,
    ) -> AppResult<StreamsResponse> {
        let filter = self.current_filter();
        let kind = if kind.trim().is_empty() { "music" } else { kind.trim() };

        if let Some(addon_id) = addon_id.map(str::trim).filter(|value| !value.is_empty()) {
            return self
                .addons
                .get_streams(addon_id, kind, id, fallback_title, &filter)
                .await
                .map_err(AppError::msg);
        }

        let addons: Vec<InstalledAddon> = self
            .addons
            .list()?
            .into_iter()
            .filter(|addon| addon.enabled && addon.can_stream)
            .collect();

        let results = futures::future::join_all(addons.into_iter().map(|addon| {
            let filter = filter.clone();
            async move {
                let response = self
                    .addons
                    .get_streams(&addon.id, kind, id, fallback_title, &filter)
                    .await;
                (addon, response)
            }
        }))
        .await;

        let mut streams: Vec<StreamItem> = Vec::new();
        let mut errors: Vec<AddonError> = Vec::new();
        for (addon, response) in results {
            match response {
                Ok(response) => {
                    streams.extend(response.streams);
                    errors.extend(response.errors);
                }
                Err(message) => errors.push(AddonError {
                    addon_id: addon.id,
                    addon_name: addon.manifest.name,
                    message,
                }),
            }
        }

        let mut seen: HashSet<(String, Option<usize>)> = HashSet::new();
        streams.retain(|stream| seen.insert((stream.source.clone(), stream.file_idx)));
        streams.sort_by(|a, b| {
            b.matches_filter
                .cmp(&a.matches_filter)
                .then_with(|| stream_rank(&b.quality).cmp(&stream_rank(&a.quality)))
                .then_with(|| b.seeders.unwrap_or(0).cmp(&a.seeders.unwrap_or(0)))
                .then_with(|| a.quality.label.cmp(&b.quality.label))
        });
        let total = streams.len();
        let matching = streams.iter().filter(|stream| stream.matches_filter).count();
        Ok(StreamsResponse {
            streams,
            total,
            matching,
            errors,
        })
    }

    // ------------------------------------------------------------------
    // Downloads
    // ------------------------------------------------------------------

    pub async fn start_download(
        &self,
        source: &str,
        title: Option<&str>,
        file_idx: Option<usize>,
        quality_label: Option<&str>,
        addon_name: Option<&str>,
    ) -> AppResult<StartDownloadResult> {
        self.torrents
            .add_download(source, title, file_idx, quality_label, addon_name)
            .await
    }

    pub fn list_downloads(&self) -> Vec<Download> {
        self.torrents.downloads_snapshot()
    }

    // ------------------------------------------------------------------
    // Library
    // ------------------------------------------------------------------

    pub fn track_dto(&self, row: TrackRow) -> Track {
        let stream_url = Some(self.stream.track_url(row.id));
        Track {
            id: row.id,
            download_id: row.download_id,
            file_index: row.file_index,
            path: row.path,
            file_name: row.file_name,
            title: row.title,
            artist: row.artist,
            album: row.album,
            track_no: row.track_no,
            duration_ms: row.duration_ms,
            quality: row.quality,
            size_bytes: row.size_bytes,
            ready: row.ready,
            favorite: row.favorite,
            added_at: row.added_at,
            stream_url,
        }
    }

    /// Library tracks that can actually be played right now (file exists) or
    /// streamed from an in-progress download.
    pub fn list_tracks(&self) -> AppResult<Vec<Track>> {
        let rows = self.db.list_tracks()?;
        let downloads: HashMap<i64, DownloadStatus> = self
            .db
            .list_downloads()?
            .into_iter()
            .map(|row| (row.id, row.status))
            .collect();
        let mut tracks = Vec::new();
        for row in rows {
            let exists = Path::new(&row.path).exists();
            let streaming = matches!(
                row.download_id.and_then(|id| downloads.get(&id).copied()),
                Some(DownloadStatus::Initializing)
                    | Some(DownloadStatus::Downloading)
                    | Some(DownloadStatus::Paused)
            ) && row.file_index.is_some();
            if !exists && !streaming {
                continue;
            }
            tracks.push(self.track_dto(row));
        }
        Ok(tracks)
    }

    pub fn library_stats(&self) -> AppResult<LibraryStats> {
        let tracks = self.list_tracks()?;
        let track_count = tracks.len();
        let total_bytes: u64 = tracks.iter().map(|track| track.size_bytes).sum();
        let library_bytes: u64 = tracks
            .iter()
            .filter(|track| track.ready)
            .map(|track| track.size_bytes)
            .sum();
        let free_space_bytes = fs2::available_space(&self.downloads_dir).ok();
        Ok(LibraryStats {
            track_count,
            total_bytes,
            library_bytes,
            free_space_bytes,
        })
    }

    pub fn set_track_favorite(&self, id: i64, favorite: bool) -> AppResult<bool> {
        let changed = self.db.set_track_favorite(id, favorite)?;
        if changed {
            let _ = self.app.emit("library://updated", ());
        }
        Ok(changed)
    }

    /// Adds audio files manually dropped into the downloads folder to the
    /// library (already known paths are left untouched).
    pub fn scan_library_blocking(&self) -> AppResult<usize> {
        let mut files = Vec::new();
        collect_audio_files(&self.downloads_dir, &mut files, 0);
        files.sort();

        let known: HashSet<String> = self
            .db
            .list_tracks()?
            .into_iter()
            .map(|track| track.path)
            .collect();

        let mut added = 0usize;
        for path in files {
            let path_str = path.to_string_lossy().to_string();
            if known.contains(&path_str) {
                continue;
            }
            let probe = probe_audio_file(&path);
            let file_name = path
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("audio")
                .to_string();
            let ready = probe.probed || probe.size_bytes > 0;
            self.db.upsert_track(&TrackUpsert {
                download_id: None,
                file_index: None,
                path: path_str,
                file_name,
                title: probe.title,
                artist: probe.artist,
                album: probe.album,
                track_no: probe.track_no,
                duration_ms: probe.duration_ms,
                quality: probe.quality,
                size_bytes: probe.size_bytes,
                ready,
            })?;
            added += 1;
        }
        if added > 0 {
            let _ = self.app.emit("library://updated", ());
        }
        Ok(added)
    }
}

fn collect_audio_files(dir: &Path, out: &mut Vec<PathBuf>, depth: usize) {
    if depth > 10 {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name.starts_with('.') {
            continue;
        }
        let path = entry.path();
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if file_type.is_dir() {
            collect_audio_files(&path, out, depth + 1);
        } else if file_type.is_file() && crate::quality::is_audio_file_name(&name) {
            out.push(path);
        }
    }
}

/// Rough ordering used to put the most interesting streams first
/// (Hi-Res > lossless > high bitrate > lower bitrate > unknown).
fn stream_rank(quality: &AudioQuality) -> (u8, u32) {
    let tier = if quality.hires {
        4
    } else if quality.lossless {
        3
    } else {
        match quality.bitrate_kbps {
            Some(bitrate) if bitrate >= 256 => 2,
            Some(bitrate) if bitrate >= 128 => 1,
            _ => 0,
        }
    };
    let detail = quality
        .bitrate_kbps
        .or_else(|| quality.sample_rate_hz.map(|hz| hz / 1000))
        .or(quality.bit_depth.map(u32::from))
        .unwrap_or(0);
    (tier, detail)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filter_normalization_removes_unknown_codecs_and_duplicates() {
        let mut filter = QualityFilter {
            allowed_codecs: vec![Codec::Flac, Codec::Other, Codec::Mp3, Codec::Flac],
            min_bit_depth: Some(0),
            min_sample_rate_hz: Some(1),
            min_bitrate_kbps: Some(999_999),
            ..Default::default()
        };
        normalize_filter(&mut filter);
        assert_eq!(filter.allowed_codecs, vec![Codec::Flac, Codec::Mp3]);
        assert_eq!(filter.min_bit_depth, Some(1));
        assert_eq!(filter.min_sample_rate_hz, Some(8_000));
        assert_eq!(filter.min_bitrate_kbps, Some(10_000));
    }

    #[test]
    fn stream_rank_orders_lossless_above_lossy() {
        let hires = AudioQuality::build(Codec::Flac, None, Some(24), Some(96_000), Some(2));
        let cd = AudioQuality::build(Codec::Flac, None, Some(16), Some(44_100), Some(2));
        let mp3 = AudioQuality::build(Codec::Mp3, Some(320), None, Some(44_100), Some(2));
        assert!(stream_rank(&hires) > stream_rank(&cd));
        assert!(stream_rank(&cd) > stream_rank(&mp3));
    }
}
