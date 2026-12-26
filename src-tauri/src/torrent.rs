//! BitTorrent download engine built on librqbit.
//!
//! Responsibilities:
//! * add magnet links / `.torrent` URLs as paused torrents, resolve metadata,
//!   auto-select the audio files (respecting the quality filter) and start;
//! * keep download progress in SQLite and notify the UI;
//! * on completion, probe tags with lofty and update the library;
//! * expose in-progress file streams for streaming while downloading.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use librqbit::api::TorrentIdOrHash;
use librqbit::{
    AddTorrent, AddTorrentOptions, AddTorrentResponse, ManagedTorrent, Session, TorrentStatsState,
};
use parking_lot::{Mutex, RwLock};
use serde_json::{json, Value};
use tokio::io::{AsyncRead, AsyncSeek};

use crate::addons::{build_magnet, magnet_info_hash, normalize_info_hash};
use crate::db::{now_ms, Db, DownloadRow, TrackRow, TrackUpsert};
use crate::error::{AppError, AppResult};
use crate::metadata::{file_size, probe_audio_file, probe_from_file_name};
use crate::models::{
    Download, DownloadStatus, StartDownloadResult,
};
use crate::quality::{is_audio_file_name, parse_quality, Codec, QualityFilter};

/// `ManagedTorrentHandle` is a public type alias inside librqbit's private
/// `torrent_state` module, so we spell it out here.
type ManagedTorrentHandle = Arc<ManagedTorrent>;

/// How long we wait for torrent metadata (peers/DHT) before giving up.
const METADATA_TIMEOUT: Duration = Duration::from_secs(150);
const WATCHER_INTERVAL: Duration = Duration::from_millis(700);

/// Trait object combining the async IO traits needed to stream a file.
pub trait AsyncReadSeek: AsyncRead + AsyncSeek + Send + Unpin {}
impl<T: AsyncRead + AsyncSeek + Send + Unpin> AsyncReadSeek for T {}

/// Decouples the engine from Tauri so it can be tested / embedded elsewhere.
pub trait Notifier: Send + Sync {
    fn downloads_updated(&self, downloads: Vec<Download>);
    fn library_changed(&self);
}

#[allow(dead_code)]
#[derive(Default)]
pub struct NoopNotifier;

impl Notifier for NoopNotifier {
    fn downloads_updated(&self, _downloads: Vec<Download>) {}
    fn library_changed(&self) {}
}

#[derive(Debug, Clone)]
pub struct FileEntry {
    pub index: usize,
    /// Relative path using `/` as separator.
    pub path: String,
    pub length: u64,
}

/// Decides which files of a torrent should be downloaded.
///
/// Order of precedence:
/// 1. a previously stored selection (resume / restart);
/// 2. the specific `fileIdx` requested by the addon stream;
/// 3. every audio file, narrowed down to the ones matching the active quality
///    filter when at least one matches (otherwise falls back to all audio).
pub fn compute_selection(
    files: &[FileEntry],
    file_idx: Option<usize>,
    filter: &QualityFilter,
    previous_selection: Option<&[usize]>,
) -> Result<Vec<usize>, String> {
    if let Some(prev) = previous_selection {
        let valid: Vec<usize> = prev
            .iter()
            .copied()
            .filter(|i| *i < files.len())
            .collect();
        if !valid.is_empty() {
            return Ok(valid);
        }
    }
    if let Some(idx) = file_idx {
        if idx < files.len() {
            return Ok(vec![idx]);
        }
    }
    let audio: Vec<usize> = files
        .iter()
        .filter(|f| is_audio_file_name(&f.path))
        .map(|f| f.index)
        .collect();
    if audio.is_empty() {
        return Err("Nenhum arquivo de áudio encontrado neste torrent.".to_string());
    }
    if filter.is_active() {
        let matching: Vec<usize> = audio
            .iter()
            .copied()
            .filter(|i| {
                files
                    .get(*i)
                    .map(|f| filter.matches(&parse_quality(&f.path)))
                    .unwrap_or(false)
            })
            .collect();
        if !matching.is_empty() {
            return Ok(matching);
        }
    }
    Ok(audio)
}

fn magnet_display_name(source: &str) -> Option<String> {
    let lower = source.to_ascii_lowercase();
    if !lower.starts_with("magnet:?") {
        return None;
    }
    let query = &source[8..];
    for pair in query.split('&') {
        if let Some(value) = pair.strip_prefix("dn=") {
            let decoded = percent_encoding::percent_decode_str(value)
                .decode_utf8()
                .ok()?;
            let trimmed = decoded.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.chars().take(160).collect());
            }
        }
    }
    None
}

fn meta_value(row: &DownloadRow) -> Value {
    row.meta_json
        .as_deref()
        .and_then(|s| serde_json::from_str(s).ok())
        .unwrap_or(Value::Null)
}

fn meta_str(row: &DownloadRow, key: &str) -> Option<String> {
    meta_value(row)
        .get(key)
        .and_then(Value::as_str)
        .map(str::to_string)
}

fn meta_usize(row: &DownloadRow, key: &str) -> Option<usize> {
    meta_value(row).get(key).and_then(Value::as_u64).map(|v| v as usize)
}

pub struct TorrentManager {
    session: Arc<Session>,
    db: Arc<Db>,
    download_dir: PathBuf,
    /// Active torrents keyed by our download id.
    handles: Mutex<HashMap<i64, ManagedTorrentHandle>>,
    /// Downloads whose metadata resolution task is still running.
    initializing: Mutex<HashSet<i64>>,
    notifier: Arc<dyn Notifier>,
    quality_filter: RwLock<QualityFilter>,
    seed_after_complete: RwLock<bool>,
}

impl TorrentManager {
    pub fn new(
        session: Arc<Session>,
        db: Arc<Db>,
        download_dir: PathBuf,
        notifier: Arc<dyn Notifier>,
    ) -> Arc<Self> {
        Arc::new(Self {
            session,
            db,
            download_dir,
            handles: Mutex::new(HashMap::new()),
            initializing: Mutex::new(HashSet::new()),
            notifier,
            quality_filter: RwLock::new(QualityFilter::default()),
            seed_after_complete: RwLock::new(false),
        })
    }

    pub fn download_dir(&self) -> &Path {
        &self.download_dir
    }

    pub fn set_quality_filter(&self, filter: QualityFilter) {
        *self.quality_filter.write() = filter;
    }

    pub fn set_seed_after_complete(&self, seed: bool) {
        *self.seed_after_complete.write() = seed;
    }

    /// Starts the periodic progress watcher. Call once after construction.
    pub fn start_watcher(self: &Arc<Self>) {
        let this = Arc::clone(self);
        tokio::spawn(async move {
            let mut interval = tokio::time::interval(WATCHER_INTERVAL);
            interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            let mut last_snapshot: Option<String> = None;
            loop {
                interval.tick().await;
                this.tick().await;
                let snapshot = this.downloads_snapshot();
                let serialized = serde_json::to_string(&snapshot).ok();
                if serialized.is_some() && serialized != last_snapshot {
                    last_snapshot = serialized;
                    this.notifier.downloads_updated(snapshot);
                }
            }
        });
    }

    // ------------------------------------------------------------------
    // Adding and restoring downloads
    // ------------------------------------------------------------------

    /// Adds a magnet / `.torrent` URL (or returns the existing download when
    /// the same info hash is already managed).
    pub async fn add_download(
        self: &Arc<Self>,
        source_input: &str,
        title: Option<&str>,
        file_idx: Option<usize>,
        quality_label: Option<&str>,
        addon_name: Option<&str>,
    ) -> AppResult<StartDownloadResult> {
        let source = normalize_download_source(source_input)?;
        let info_hash = magnet_info_hash(&source);

        if let Some(hash) = info_hash.as_deref() {
            if let Some(existing) = self.db.find_download_by_hash(hash)? {
                let dto = self
                    .downloads_snapshot()
                    .into_iter()
                    .find(|d| d.id == existing.id)
                    .ok_or_else(|| AppError::msg("Download existente não pôde ser carregado."))?;
                return Ok(StartDownloadResult {
                    download: dto,
                    created: false,
                });
            }
        }

        let title = title.map(str::trim).filter(|t| !t.is_empty());
        let name = title
            .map(str::to_string)
            .or_else(|| magnet_display_name(&source))
            .unwrap_or_else(|| "Novo download".to_string());
        let name: String = name.chars().take(160).collect();

        let meta = json!({
            "fileIdx": file_idx,
            "qualityLabel": quality_label,
            "sourceTitle": title,
            "addonName": addon_name,
        });
        let id = self
            .db
            .insert_download(info_hash.as_deref(), &name, &source, Some(&meta.to_string()))?;
        self.spawn_init(id, true);

        let dto = self
            .downloads_snapshot()
            .into_iter()
            .find(|d| d.id == id)
            .ok_or_else(|| AppError::msg("Não foi possível iniciar o download."))?;
        Ok(StartDownloadResult {
            download: dto,
            created: true,
        })
    }

    /// Re-adds unfinished downloads from the database on app startup.
    pub fn restore_pending(self: &Arc<Self>) {
        let Ok(rows) = self.db.list_downloads() else {
            return;
        };
        for row in rows {
            if row.status == DownloadStatus::Completed || row.status == DownloadStatus::Error {
                continue;
            }
            if row
                .source_url
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .is_none()
            {
                continue;
            }
            let auto_start = matches!(
                row.status,
                DownloadStatus::Downloading | DownloadStatus::Initializing
            );
            if auto_start {
                let _ = self
                    .db
                    .set_download_status(row.id, DownloadStatus::Initializing, None);
            }
            self.spawn_init(row.id, auto_start);
        }
    }

    fn spawn_init(self: &Arc<Self>, id: i64, auto_start: bool) {
        {
            let mut initializing = self.initializing.lock();
            if !initializing.insert(id) {
                return;
            }
        }
        let this = Arc::clone(self);
        tokio::spawn(async move {
            let result = this.initialize_download(id, auto_start).await;
            if let Err(err) = result {
                // Roll back any torrent registered for this download.
                let handle = this.handles.lock().remove(&id);
                if let Some(handle) = handle {
                    let _ = this
                        .session
                        .delete(TorrentIdOrHash::Id(handle.id()), false)
                        .await;
                }
                if this.db.get_download(id).ok().flatten().is_some() {
                    let _ = this.db.set_download_status(
                        id,
                        DownloadStatus::Error,
                        Some(&err.to_string()),
                    );
                }
            }
            this.initializing.lock().remove(&id);
            this.notifier.downloads_updated(this.downloads_snapshot());
        });
    }

    async fn initialize_download(self: &Arc<Self>, id: i64, auto_start: bool) -> AppResult<()> {
        let row = self
            .db
            .get_download(id)?
            .ok_or_else(|| AppError::msg("Download não encontrado."))?;
        let source = row
            .source_url
            .clone()
            .filter(|s| !s.trim().is_empty())
            .ok_or_else(|| AppError::msg("Este download não tem uma fonte salva."))?;

        let options = AddTorrentOptions {
            paused: true,
            overwrite: true,
            ..Default::default()
        };
        let response = self
            .session
            .add_torrent(AddTorrent::from_url(source), Some(options))
            .await
            .map_err(|e| AppError::context("não foi possível adicionar o torrent", e))?;
        let (torrent_id, handle) = match response {
            AddTorrentResponse::Added(id, handle) => (id, handle),
            AddTorrentResponse::AlreadyManaged(id, handle) => (id, handle),
            AddTorrentResponse::ListOnly(_) => {
                return Err(AppError::msg("O motor BitTorrent retornou apenas a listagem."));
            }
        };
        {
            let mut handles = self.handles.lock();
            handles.insert(id, handle.clone());
        }
        self.db.set_download_torrent_id(id, torrent_id as i64)?;

        // Resolve metadata (from the .torrent or from peers via magnet).
        match tokio::time::timeout(METADATA_TIMEOUT, handle.wait_until_initialized()).await {
            Ok(Ok(())) => {}
            Ok(Err(e)) => {
                return Err(AppError::context("falha ao obter os metadados do torrent", e));
            }
            Err(_) => {
                return Err(AppError::msg(format!(
                    "Tempo esgotado ({}s) aguardando metadados do torrent. Pode não haver peers disponíveis.",
                    METADATA_TIMEOUT.as_secs()
                )));
            }
        }

        // The download may have been removed while we waited for metadata.
        if self.db.get_download(id)?.is_none() {
            return Ok(());
        }

        let (entries, meta_name) = handle
            .with_metadata(|m| {
                let entries = m
                    .file_infos
                    .iter()
                    .enumerate()
                    .map(|(index, fi)| FileEntry {
                        index,
                        path: fi.relative_filename.to_string_lossy().replace('\\', "/"),
                        length: fi.len,
                    })
                    .collect::<Vec<_>>();
                let name = m.info.name().map(|n| n.into_owned());
                (entries, name)
            })
            .map_err(|e| AppError::context("metadados do torrent indisponíveis", e))?;
        if entries.is_empty() {
            return Err(AppError::msg("O torrent não contém arquivos."));
        }

        let output_folder = handle.output_folder().to_path_buf();
        let file_idx = meta_usize(&row, "fileIdx");
        let previous_files = self.db.list_download_files(id)?;
        let previous_selection: Vec<usize> = previous_files
            .iter()
            .filter(|f| f.selected)
            .map(|f| f.file_index)
            .collect();
        let filter = self.quality_filter.read().clone();
        let selection = compute_selection(
            &entries,
            file_idx,
            &filter,
            if previous_selection.is_empty() {
                None
            } else {
                Some(&previous_selection)
            },
        )
        .map_err(AppError::msg)?;
        let selected: HashSet<usize> = selection.iter().copied().collect();

        let files_rows: Vec<crate::db::DownloadFileRow> = entries
            .iter()
            .map(|f| crate::db::DownloadFileRow {
                download_id: id,
                file_index: f.index,
                path: f.path.clone(),
                length: f.length,
                selected: selected.contains(&f.index),
            })
            .collect();
        self.db.replace_download_files(id, &files_rows)?;

        let selected_total: u64 = entries
            .iter()
            .filter(|f| selected.contains(&f.index))
            .map(|f| f.length)
            .sum();

        // Register placeholder tracks so selected audio can already be played
        // through the torrent stream while it downloads.
        let existing_tracks: HashMap<String, TrackRow> = self
            .db
            .list_tracks_for_download(id)?
            .into_iter()
            .map(|t| (t.path.clone(), t))
            .collect();
        for entry in entries.iter().filter(|f| selected.contains(&f.index)) {
            if !is_audio_file_name(&entry.path) {
                continue;
            }
            let abs_path = join_relative(&output_folder, &entry.path);
            let abs_str = abs_path.to_string_lossy().to_string();
            if existing_tracks.get(&abs_str).map(|t| t.ready).unwrap_or(false) {
                continue;
            }
            let file_name = entry
                .path
                .rsplit('/')
                .next()
                .unwrap_or(&entry.path)
                .to_string();
            let probe = probe_from_file_name(&file_name, entry.length);
            self.db.upsert_track(&TrackUpsert {
                download_id: Some(id),
                file_index: Some(entry.index),
                path: abs_str,
                file_name,
                title: probe.title,
                artist: probe.artist,
                album: probe.album,
                track_no: probe.track_no,
                duration_ms: probe.duration_ms,
                quality: probe.quality,
                size_bytes: entry.length,
                ready: false,
            })?;
        }

        let final_name = meta_name
            .filter(|n| !n.trim().is_empty())
            .or_else(|| handle.name())
            .unwrap_or_else(|| row.name.clone());
        self.db.update_download_after_init(
            id,
            Some(&final_name),
            &output_folder.to_string_lossy(),
            selected_total,
            selected.len() as u32,
            entries.len() as u32,
        )?;

        self.session
            .update_only_files(&handle, &selected)
            .await
            .map_err(|e| AppError::context("não foi possível selecionar os arquivos de áudio", e))?;

        // Respect a pause requested while metadata was being resolved.
        let current_status = self
            .db
            .get_download(id)?
            .map(|r| r.status)
            .unwrap_or(DownloadStatus::Error);
        let should_start = auto_start && current_status != DownloadStatus::Paused;
        if should_start {
            self.session
                .unpause(&handle)
                .await
                .map_err(|e| AppError::context("não foi possível iniciar o download", e))?;
            self.db
                .set_download_status(id, DownloadStatus::Downloading, None)?;
        } else {
            self.db
                .set_download_status(id, DownloadStatus::Paused, None)?;
        }

        self.notifier.library_changed();
        Ok(())
    }

    // ------------------------------------------------------------------
    // User actions
    // ------------------------------------------------------------------

    pub async fn pause(&self, id: i64) -> AppResult<()> {
        let row = self
            .db
            .get_download(id)?
            .ok_or_else(|| AppError::msg("Download não encontrado."))?;
        if row.status == DownloadStatus::Completed {
            return Ok(());
        }
        if self.initializing.lock().contains(&id) {
            // Metadata is still being resolved; the init task will see this
            // status and keep the torrent paused instead of starting it.
            if row.status != DownloadStatus::Paused {
                self.db
                    .set_download_status(id, DownloadStatus::Paused, None)?;
            }
            self.notifier.downloads_updated(self.downloads_snapshot());
            return Ok(());
        }
        let handle = self.handles.lock().get(&id).cloned();
        if let Some(handle) = handle {
            if !handle.is_paused() {
                self.session
                    .pause(&handle)
                    .await
                    .map_err(|e| AppError::context("não foi possível pausar o download", e))?;
            }
        }
        self.db
            .set_download_status(id, DownloadStatus::Paused, None)?;
        self.notifier.downloads_updated(self.downloads_snapshot());
        Ok(())
    }

    pub async fn resume(self: &Arc<Self>, id: i64) -> AppResult<()> {
        let row = self
            .db
            .get_download(id)?
            .ok_or_else(|| AppError::msg("Download não encontrado."))?;
        if row.status == DownloadStatus::Completed {
            return Ok(());
        }
        if self.initializing.lock().contains(&id) {
            self.db
                .set_download_status(id, DownloadStatus::Initializing, None)?;
            self.notifier.downloads_updated(self.downloads_snapshot());
            return Ok(());
        }
        let handle = self.handles.lock().get(&id).cloned();
        match handle {
            Some(handle) => {
                self.session
                    .unpause(&handle)
                    .await
                    .map_err(|e| AppError::context("não foi possível retomar o download", e))?;
                self.db
                    .set_download_status(id, DownloadStatus::Downloading, None)?;
                self.notifier.downloads_updated(self.downloads_snapshot());
            }
            None => {
                // No live handle (e.g. restored as paused without a torrent):
                // initialize again from the stored source.
                self.spawn_init(id, true);
            }
        }
        Ok(())
    }

    pub async fn remove(self: &Arc<Self>, id: i64, delete_files: bool) -> AppResult<()> {
        let row = self
            .db
            .get_download(id)?
            .ok_or_else(|| AppError::msg("Download não encontrado."))?;

        // Remove DB rows first so an in-flight init task notices the deletion
        // at its next checkpoint.
        let track_paths = self.db.delete_download_rows(id)?;
        let handle = self.handles.lock().remove(&id);
        if let Some(handle) = handle {
            let _ = self
                .session
                .delete(TorrentIdOrHash::Id(handle.id()), delete_files)
                .await;
        } else if let Some(torrent_id) = row.torrent_id {
            if let Some(handle) = self.session.get(TorrentIdOrHash::Id(torrent_id as usize)) {
                let _ = self
                    .session
                    .delete(TorrentIdOrHash::Id(handle.id()), delete_files)
                    .await;
            }
        }

        if delete_files {
            for path in &track_paths {
                let path = Path::new(path);
                if tokio::fs::remove_file(path).await.is_err() {
                    // The torrent engine may already have removed it.
                }
                cleanup_empty_parents(path, &self.download_dir);
            }
        }

        self.notifier.library_changed();
        self.notifier.downloads_updated(self.downloads_snapshot());
        Ok(())
    }

    // ------------------------------------------------------------------
    // Streaming support
    // ------------------------------------------------------------------

    pub fn handle_for(&self, download_id: i64) -> Option<ManagedTorrentHandle> {
        self.handles.lock().get(&download_id).cloned()
    }

    /// Total length of a selected file, once metadata is known.
    pub async fn file_length(&self, download_id: i64, file_index: usize) -> Option<u64> {
        let handle = self.handle_for(download_id)?;
        handle.wait_until_initialized().await.ok()?;
        handle
            .with_metadata(|m| m.file_infos.get(file_index).map(|f| f.len))
            .ok()
            .flatten()
    }

    /// Opens a piece-aware stream for a file (works while downloading).
    pub async fn open_file_stream(
        &self,
        download_id: i64,
        file_index: usize,
    ) -> Option<Box<dyn AsyncReadSeek>> {
        let handle = self.handle_for(download_id)?;
        let stream = handle.clone().stream(file_index).await.ok()?;
        Some(Box::new(stream))
    }

    // ------------------------------------------------------------------
    // Snapshots and background work
    // ------------------------------------------------------------------

    pub fn downloads_snapshot(&self) -> Vec<Download> {
        let rows = self.db.list_downloads().unwrap_or_default();
        let handles = self.handles.lock().clone();
        let initializing = self.initializing.lock().clone();
        rows.iter()
            .map(|row| self.download_dto(row, handles.get(&row.id), initializing.contains(&row.id)))
            .collect()
    }

    fn download_dto(
        &self,
        row: &DownloadRow,
        handle: Option<&ManagedTorrentHandle>,
        is_initializing: bool,
    ) -> Download {
        let mut status = row.status;
        let mut progress = row.progress_bytes;
        let mut total = row.total_bytes;
        let mut error = row.error.clone();
        let mut speed = 0u64;
        let mut upload_speed = 0u64;
        let mut peers: Option<u32> = None;

        if let Some(handle) = handle {
            if !is_initializing && row.status != DownloadStatus::Error {
                let stats = handle.stats();
                if stats.total_bytes > 0 {
                    total = stats.total_bytes;
                }
                if stats.finished {
                    status = DownloadStatus::Completed;
                    progress = total;
                } else {
                    progress = progress.max(stats.progress_bytes);
                    match stats.state {
                        TorrentStatsState::Live => {
                            if row.status == DownloadStatus::Downloading
                                || row.status == DownloadStatus::Initializing
                            {
                                status = DownloadStatus::Downloading;
                            }
                        }
                        TorrentStatsState::Paused => {
                            if row.status == DownloadStatus::Paused {
                                status = DownloadStatus::Paused;
                            }
                        }
                        TorrentStatsState::Error => {
                            status = DownloadStatus::Error;
                            if stats.error.is_some() {
                                error = stats.error.clone();
                            }
                        }
                        TorrentStatsState::Initializing { .. } => {}
                    }
                }
                if let Some(live) = stats.live.as_ref() {
                    speed = live.download_speed.as_bytes();
                    upload_speed = live.upload_speed.as_bytes();
                    peers = Some(live.snapshot.peer_stats.live);
                }
            }
        }
        if status == DownloadStatus::Completed {
            speed = 0;
            progress = total;
        }
        let eta_secs = if status == DownloadStatus::Downloading && speed > 0 && total > progress {
            Some((total - progress) / speed)
        } else {
            None
        };
        Download {
            id: row.id,
            name: row.name.clone(),
            info_hash: row.info_hash.clone(),
            status,
            progress_bytes: progress,
            total_bytes: total,
            download_speed_bps: speed,
            upload_speed_bps: upload_speed,
            eta_secs,
            peers,
            selected_files: row.selected_count,
            total_files: row.file_count,
            error,
            added_at: row.added_at,
            completed_at: row.completed_at,
            quality_label: meta_str(row, "qualityLabel"),
            source_title: meta_str(row, "sourceTitle"),
        }
    }

    /// One watcher iteration: syncs progress/completion into SQLite.
    async fn tick(&self) {
        let Ok(rows) = self.db.list_downloads() else {
            return;
        };
        let handles = self.handles.lock().clone();
        let initializing = self.initializing.lock().clone();

        for row in rows {
            if initializing.contains(&row.id)
                || matches!(row.status, DownloadStatus::Error | DownloadStatus::Completed)
            {
                continue;
            }
            let Some(handle) = handles.get(&row.id) else {
                continue;
            };
            let stats = handle.stats();

            if stats.finished {
                let total = if stats.total_bytes > 0 {
                    stats.total_bytes
                } else {
                    row.total_bytes
                };
                let _ = self.db.update_download_progress(row.id, total, total);
                let _ = self.db.set_download_completed(row.id, now_ms());
                // Completed downloads don't need peers anymore. Unless the
                // user opted into seeding, pause the torrent (which also keeps
                // in-flight FileStreams readable from disk).
                if !*self.seed_after_complete.read() {
                    let _ = self.session.pause(handle).await;
                }
                self.spawn_finalize_tracks(row.id);
                self.notifier.library_changed();
                continue;
            }

            match stats.state {
                TorrentStatsState::Error => {
                    let _ = self.db.set_download_status(
                        row.id,
                        DownloadStatus::Error,
                        stats.error.as_deref().or(Some("erro no motor BitTorrent")),
                    );
                }
                TorrentStatsState::Paused => {
                    if row.status != DownloadStatus::Paused {
                        let _ = self
                            .db
                            .set_download_status(row.id, DownloadStatus::Paused, None);
                    }
                }
                TorrentStatsState::Live => {
                    if row.status != DownloadStatus::Downloading {
                        let _ = self
                            .db
                            .set_download_status(row.id, DownloadStatus::Downloading, None);
                    }
                }
                TorrentStatsState::Initializing { .. } => {}
            }
            if stats.total_bytes > 0
                && (row.progress_bytes != stats.progress_bytes || row.total_bytes != stats.total_bytes)
            {
                let _ = self
                    .db
                    .update_download_progress(row.id, stats.progress_bytes, stats.total_bytes);
            }
        }
    }

    fn spawn_finalize_tracks(&self, download_id: i64) {
        let db = Arc::clone(&self.db);
        let notifier = Arc::clone(&self.notifier);
        tokio::task::spawn_blocking(move || {
            finalize_download_tracks(&db, download_id);
            notifier.library_changed();
        });
    }
}

/// Normalizes user/addon supplied download sources.
pub fn normalize_download_source(input: &str) -> AppResult<String> {
    let cleaned = input
        .trim()
        .replace("&amp;", "&")
        .replace("&#38;", "&");
    if cleaned.is_empty() {
        return Err(AppError::msg("Informe um link magnético ou uma URL .torrent."));
    }
    let lower = cleaned.to_ascii_lowercase();
    if lower.starts_with("magnet:") {
        if magnet_info_hash(&cleaned).is_none() {
            return Err(AppError::msg(
                "Link magnético inválido: não foi encontrado um info hash BitTorrent v1 (btih).",
            ));
        }
        return Ok(cleaned);
    }
    if lower.starts_with("http://") || lower.starts_with("https://") {
        return Ok(cleaned);
    }
    if let Some(hash) = normalize_info_hash(&cleaned) {
        return Ok(build_magnet(&hash, None, &[]));
    }
    Err(AppError::msg(
        "Fonte inválida. Use um link magnético (magnet:?xt=urn:btih:...) ou uma URL de arquivo .torrent.",
    ))
}

fn join_relative(base: &Path, relative: &str) -> PathBuf {
    let mut path = base.to_path_buf();
    for part in relative.split('/') {
        if !part.is_empty() && part != "." && part != ".." {
            path.push(part);
        }
    }
    path
}

fn cleanup_empty_parents(file: &Path, stop_at: &Path) {
    let mut current = file.parent().map(Path::to_path_buf);
    while let Some(dir) = current {
        if !dir.starts_with(stop_at) || dir == stop_at {
            break;
        }
        if std::fs::remove_dir(&dir).is_err() {
            break;
        }
        current = dir.parent().map(Path::to_path_buf);
    }
}

/// Probes finished audio files so the library shows real tags and audio
/// properties (codec, bit depth, sample rate, duration...).
pub fn finalize_download_tracks(db: &Db, download_id: i64) {
    let Ok(tracks) = db.list_tracks_for_download(download_id) else {
        return;
    };
    for track in tracks {
        let path = Path::new(&track.path);
        let probe = probe_audio_file(path);
        let mut quality = probe.quality.clone();
        if quality.codec == Codec::Other {
            quality = track.quality.clone();
        }
        let exists = path.exists();
        let ready = exists && (probe.probed || file_size(path) > 0);
        // Keep a meaningful title even when the file could not be probed.
        let title = if probe.title.trim().is_empty() {
            track.title.clone()
        } else {
            probe.title.clone()
        };
        let _ = db.upsert_track(&TrackUpsert {
            download_id: Some(download_id),
            file_index: track.file_index,
            path: track.path.clone(),
            file_name: track.file_name.clone(),
            title,
            artist: probe.artist.or(track.artist.clone()),
            album: probe.album.or(track.album.clone()),
            track_no: probe.track_no.or(track.track_no),
            duration_ms: probe.duration_ms.or(track.duration_ms),
            quality,
            size_bytes: if probe.size_bytes > 0 {
                probe.size_bytes
            } else {
                track.size_bytes
            },
            ready,
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn files() -> Vec<FileEntry> {
        vec![
            FileEntry { index: 0, path: "Album/01 - Track.flac".into(), length: 100 },
            FileEntry { index: 1, path: "Album/02 - Track.flac".into(), length: 200 },
            FileEntry { index: 2, path: "Album/cover.jpg".into(), length: 10 },
            FileEntry { index: 3, path: "Album/01 - Track [MP3 320].mp3".into(), length: 50 },
            FileEntry { index: 4, path: "Album/02 - Track [MP3 320].mp3".into(), length: 60 },
        ]
    }

    #[test]
    fn selection_defaults_to_all_audio() {
        let f = QualityFilter::default();
        assert_eq!(compute_selection(&files(), None, &f, None).unwrap(), vec![0, 1, 3, 4]);
    }

    #[test]
    fn selection_prefers_audio_matching_filter() {
        let lossless = QualityFilter {
            lossless_only: true,
            ..Default::default()
        };
        // .flac files pass; .mp3 files don't.
        assert_eq!(compute_selection(&files(), None, &lossless, None).unwrap(), vec![0, 1]);
        let hires = QualityFilter {
            hires_only: true,
            ..Default::default()
        };
        // No file name carries bit depth info -> falls back to all audio
        // instead of refusing to download.
        assert_eq!(compute_selection(&files(), None, &hires, None).unwrap(), vec![0, 1, 3, 4]);
    }

    #[test]
    fn selection_file_idx_and_previous() {
        let f = QualityFilter::default();
        assert_eq!(compute_selection(&files(), Some(3), &f, None).unwrap(), vec![3]);
        assert_eq!(
            compute_selection(&files(), Some(999), &f, None).unwrap(),
            vec![0, 1, 3, 4]
        );
        assert_eq!(
            compute_selection(&files(), Some(3), &f, Some(&[2, 4])).unwrap(),
            vec![2, 4]
        );
        // Invalid previous selection is ignored.
        assert_eq!(
            compute_selection(&files(), Some(3), &f, Some(&[99])).unwrap(),
            vec![3]
        );
    }

    #[test]
    fn selection_without_audio_fails() {
        let only_images = vec![
            FileEntry { index: 0, path: "cover.jpg".into(), length: 1 },
            FileEntry { index: 1, path: "notes.txt".into(), length: 1 },
        ];
        let err = compute_selection(&only_images, None, &QualityFilter::default(), None).unwrap_err();
        assert!(err.contains("Nenhum arquivo de áudio"));
        // ... unless the addon pointed to an explicit file.
        assert_eq!(
            compute_selection(&only_images, Some(0), &QualityFilter::default(), None).unwrap(),
            vec![0]
        );
    }

    #[test]
    fn source_normalization() {
        let hash = "0123456789abcdef0123456789abcdef01234567";
        let magnet = format!("magnet:?xt=urn:btih:{hash}&dn=Album&amp;tr=udp%3A%2F%2Ft.example%3A80");
        let out = normalize_download_source(&magnet).unwrap();
        assert!(out.contains("&dn=Album&tr="));
        assert!(!out.contains("&amp;"));
        assert_eq!(
            normalize_download_source("  https://example.com/a.torrent ").unwrap(),
            "https://example.com/a.torrent"
        );
        assert_eq!(
            normalize_download_source(hash).unwrap(),
            format!("magnet:?xt=urn:btih:{hash}")
        );
        assert!(normalize_download_source("magnet:?xt=urn:btih:xyz").is_err());
        assert!(normalize_download_source("not-a-source").is_err());
        assert!(normalize_download_source("").is_err());
    }

    #[test]
    fn magnet_display_names() {
        assert_eq!(
            magnet_display_name("magnet:?xt=urn:btih:abc&dn=Artist%20-%20Album&tr=x").as_deref(),
            Some("Artist - Album")
        );
        assert_eq!(magnet_display_name("magnet:?xt=urn:btih:abc"), None);
        assert_eq!(magnet_display_name("https://example.com/a.torrent"), None);
    }

    #[test]
    fn join_relative_blocks_traversal() {
        let p = join_relative(Path::new("/downloads"), "Album/../evil/./song.flac");
        assert_eq!(p, PathBuf::from("/downloads/Album/evil/song.flac"));
    }
}
