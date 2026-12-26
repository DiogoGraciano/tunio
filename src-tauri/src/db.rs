use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use parking_lot::Mutex;
use rusqlite::{params, Connection, OptionalExtension};

use crate::error::{AppError, AppResult};
use crate::models::DownloadStatus;
use crate::quality::{AudioQuality, Codec};

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[derive(Debug, Clone)]
pub struct AddonRow {
    pub id: String,
    pub url: String,
    pub manifest_json: String,
    pub enabled: bool,
    pub installed_at: i64,
}

#[derive(Debug, Clone)]
pub struct DownloadRow {
    pub id: i64,
    pub info_hash: Option<String>,
    pub name: String,
    pub source_url: Option<String>,
    pub torrent_id: Option<i64>,
    pub save_path: Option<String>,
    pub status: DownloadStatus,
    pub total_bytes: u64,
    pub progress_bytes: u64,
    pub selected_count: u32,
    pub file_count: u32,
    pub error: Option<String>,
    pub added_at: i64,
    pub completed_at: Option<i64>,
    pub meta_json: Option<String>,
}

#[derive(Debug, Clone)]
pub struct DownloadFileRow {
    pub download_id: i64,
    pub file_index: usize,
    pub path: String,
    pub length: u64,
    pub selected: bool,
}

#[derive(Debug, Clone)]
pub struct TrackRow {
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
    pub ready: bool,
    pub favorite: bool,
    pub added_at: i64,
}

#[derive(Debug, Clone)]
pub struct TrackUpsert {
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
    pub ready: bool,
}

pub struct Db {
    conn: Mutex<Connection>,
}

impl Db {
    pub fn open(path: &Path) -> AppResult<Self> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(path)?;
        let db = Self {
            conn: Mutex::new(conn),
        };
        db.migrate()?;
        Ok(db)
    }

    pub fn open_in_memory() -> AppResult<Self> {
        let conn = Connection::open_in_memory()?;
        let db = Self {
            conn: Mutex::new(conn),
        };
        db.migrate()?;
        Ok(db)
    }

    fn migrate(&self) -> AppResult<()> {
        let conn = self.conn.lock();
        conn.execute_batch(
            r#"
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;

            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS addons (
                id TEXT PRIMARY KEY,
                url TEXT NOT NULL,
                manifest_json TEXT NOT NULL,
                enabled INTEGER NOT NULL DEFAULT 1,
                installed_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS downloads (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                info_hash TEXT,
                name TEXT NOT NULL,
                source_url TEXT,
                torrent_id INTEGER,
                save_path TEXT,
                status TEXT NOT NULL DEFAULT 'initializing',
                total_bytes INTEGER NOT NULL DEFAULT 0,
                progress_bytes INTEGER NOT NULL DEFAULT 0,
                selected_count INTEGER NOT NULL DEFAULT 0,
                file_count INTEGER NOT NULL DEFAULT 0,
                error TEXT,
                added_at INTEGER NOT NULL,
                completed_at INTEGER,
                meta_json TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_downloads_hash ON downloads(info_hash);

            CREATE TABLE IF NOT EXISTS download_files (
                download_id INTEGER NOT NULL,
                file_index INTEGER NOT NULL,
                path TEXT NOT NULL,
                length INTEGER NOT NULL,
                selected INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (download_id, file_index)
            );

            CREATE TABLE IF NOT EXISTS tracks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                download_id INTEGER,
                file_index INTEGER,
                path TEXT NOT NULL UNIQUE,
                file_name TEXT NOT NULL,
                title TEXT NOT NULL,
                artist TEXT,
                album TEXT,
                track_no INTEGER,
                duration_ms INTEGER,
                codec TEXT NOT NULL DEFAULT 'other',
                lossless INTEGER NOT NULL DEFAULT 0,
                bitrate_kbps INTEGER,
                bit_depth INTEGER,
                sample_rate_hz INTEGER,
                channels INTEGER,
                hires INTEGER NOT NULL DEFAULT 0,
                size_bytes INTEGER NOT NULL DEFAULT 0,
                ready INTEGER NOT NULL DEFAULT 0,
                favorite INTEGER NOT NULL DEFAULT 0,
                added_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_tracks_download ON tracks(download_id);
            "#,
        )?;
        Ok(())
    }

    // ------------------------------------------------------------------
    // Settings
    // ------------------------------------------------------------------

    pub fn get_setting(&self, key: &str) -> AppResult<Option<String>> {
        let conn = self.conn.lock();
        let value = conn
            .query_row(
                "SELECT value FROM settings WHERE key = ?1",
                params![key],
                |row| row.get::<_, String>(0),
            )
            .optional()?;
        Ok(value)
    }

    pub fn set_setting(&self, key: &str, value: &str) -> AppResult<()> {
        let conn = self.conn.lock();
        conn.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )?;
        Ok(())
    }

    // ------------------------------------------------------------------
    // Addons
    // ------------------------------------------------------------------

    pub fn list_addons(&self) -> AppResult<Vec<AddonRow>> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT id, url, manifest_json, enabled, installed_at FROM addons
             ORDER BY installed_at ASC, id ASC",
        )?;
        let rows = stmt
            .query_map([], |row| {
                Ok(AddonRow {
                    id: row.get(0)?,
                    url: row.get(1)?,
                    manifest_json: row.get(2)?,
                    enabled: row.get::<_, i64>(3)? != 0,
                    installed_at: row.get(4)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn get_addon(&self, id: &str) -> AppResult<Option<AddonRow>> {
        let conn = self.conn.lock();
        let row = conn
            .query_row(
                "SELECT id, url, manifest_json, enabled, installed_at FROM addons WHERE id = ?1",
                params![id],
                |row| {
                    Ok(AddonRow {
                        id: row.get(0)?,
                        url: row.get(1)?,
                        manifest_json: row.get(2)?,
                        enabled: row.get::<_, i64>(3)? != 0,
                        installed_at: row.get(4)?,
                    })
                },
            )
            .optional()?;
        Ok(row)
    }

    /// Inserts or updates an addon. Updating keeps the previous `enabled`
    /// flag and installation date.
    pub fn upsert_addon(&self, id: &str, url: &str, manifest_json: &str) -> AppResult<()> {
        let conn = self.conn.lock();
        conn.execute(
            "INSERT INTO addons (id, url, manifest_json, enabled, installed_at)
             VALUES (?1, ?2, ?3, 1, ?4)
             ON CONFLICT(id) DO UPDATE SET url = excluded.url, manifest_json = excluded.manifest_json",
            params![id, url, manifest_json, now_ms()],
        )?;
        Ok(())
    }

    pub fn set_addon_enabled(&self, id: &str, enabled: bool) -> AppResult<bool> {
        let conn = self.conn.lock();
        let changed = conn.execute(
            "UPDATE addons SET enabled = ?2 WHERE id = ?1",
            params![id, enabled as i64],
        )?;
        Ok(changed > 0)
    }

    pub fn delete_addon(&self, id: &str) -> AppResult<bool> {
        let conn = self.conn.lock();
        let changed = conn.execute("DELETE FROM addons WHERE id = ?1", params![id])?;
        Ok(changed > 0)
    }

    // ------------------------------------------------------------------
    // Downloads
    // ------------------------------------------------------------------

    fn map_download(row: &rusqlite::Row<'_>) -> rusqlite::Result<DownloadRow> {
        let status: String = row.get(6)?;
        Ok(DownloadRow {
            id: row.get(0)?,
            info_hash: row.get(1)?,
            name: row.get(2)?,
            source_url: row.get(3)?,
            torrent_id: row.get(4)?,
            save_path: row.get(5)?,
            status: DownloadStatus::from_str(&status),
            total_bytes: row.get::<_, i64>(7)? as u64,
            progress_bytes: row.get::<_, i64>(8)? as u64,
            selected_count: row.get::<_, i64>(9)? as u32,
            file_count: row.get::<_, i64>(10)? as u32,
            error: row.get(11)?,
            added_at: row.get(12)?,
            completed_at: row.get(13)?,
            meta_json: row.get(14)?,
        })
    }

    const DOWNLOAD_COLUMNS: &'static str = "id, info_hash, name, source_url, torrent_id, save_path, status, \
         total_bytes, progress_bytes, selected_count, file_count, error, added_at, completed_at, meta_json";

    pub fn insert_download(
        &self,
        info_hash: Option<&str>,
        name: &str,
        source_url: &str,
        meta_json: Option<&str>,
    ) -> AppResult<i64> {
        let conn = self.conn.lock();
        conn.execute(
            "INSERT INTO downloads (info_hash, name, source_url, status, added_at, meta_json)
             VALUES (?1, ?2, ?3, 'initializing', ?4, ?5)",
            params![info_hash, name, source_url, now_ms(), meta_json],
        )?;
        Ok(conn.last_insert_rowid())
    }

    pub fn get_download(&self, id: i64) -> AppResult<Option<DownloadRow>> {
        let conn = self.conn.lock();
        let sql = format!("SELECT {} FROM downloads WHERE id = ?1", Self::DOWNLOAD_COLUMNS);
        let row = conn
            .query_row(&sql, params![id], Self::map_download)
            .optional()?;
        Ok(row)
    }

    pub fn list_downloads(&self) -> AppResult<Vec<DownloadRow>> {
        let conn = self.conn.lock();
        let sql = format!(
            "SELECT {} FROM downloads ORDER BY added_at DESC, id DESC",
            Self::DOWNLOAD_COLUMNS
        );
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt
            .query_map([], Self::map_download)?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    /// Finds a download with the given info hash. Rows in error state are
    /// ignored so the user can try a broken torrent again.
    pub fn find_download_by_hash(&self, hash: &str) -> AppResult<Option<DownloadRow>> {
        let conn = self.conn.lock();
        let sql = format!(
            "SELECT {} FROM downloads WHERE info_hash = ?1 AND status != 'error' ORDER BY id DESC LIMIT 1",
            Self::DOWNLOAD_COLUMNS
        );
        let row = conn
            .query_row(&sql, params![hash], Self::map_download)
            .optional()?;
        Ok(row)
    }

    pub fn set_download_torrent_id(&self, id: i64, torrent_id: i64) -> AppResult<()> {
        let conn = self.conn.lock();
        conn.execute(
            "UPDATE downloads SET torrent_id = ?2 WHERE id = ?1",
            params![id, torrent_id],
        )?;
        Ok(())
    }

    pub fn set_download_status(&self, id: i64, status: DownloadStatus, error: Option<&str>) -> AppResult<()> {
        let conn = self.conn.lock();
        conn.execute(
            "UPDATE downloads SET status = ?2, error = ?3 WHERE id = ?1",
            params![id, status.as_str(), error],
        )?;
        Ok(())
    }

    pub fn update_download_progress(&self, id: i64, progress_bytes: u64, total_bytes: u64) -> AppResult<()> {
        let conn = self.conn.lock();
        conn.execute(
            "UPDATE downloads SET progress_bytes = ?2, total_bytes = ?3 WHERE id = ?1",
            params![id, progress_bytes as i64, total_bytes as i64],
        )?;
        Ok(())
    }

    pub fn update_download_after_init(
        &self,
        id: i64,
        name: Option<&str>,
        save_path: &str,
        total_bytes: u64,
        selected_count: u32,
        file_count: u32,
    ) -> AppResult<()> {
        let conn = self.conn.lock();
        conn.execute(
            "UPDATE downloads SET
                name = COALESCE(?2, name),
                save_path = ?3,
                total_bytes = ?4,
                selected_count = ?5,
                file_count = ?6,
                error = NULL
             WHERE id = ?1",
            params![
                id,
                name,
                save_path,
                total_bytes as i64,
                selected_count as i64,
                file_count as i64
            ],
        )?;
        Ok(())
    }

    pub fn set_download_completed(&self, id: i64, completed_at: i64) -> AppResult<()> {
        let conn = self.conn.lock();
        conn.execute(
            "UPDATE downloads SET status = 'completed', completed_at = ?2, error = NULL WHERE id = ?1",
            params![id, completed_at],
        )?;
        Ok(())
    }

    pub fn update_download_source(&self, id: i64, info_hash: Option<&str>, name: &str, source_url: &str, meta_json: Option<&str>) -> AppResult<()> {
        let conn = self.conn.lock();
        conn.execute(
            "UPDATE downloads SET info_hash = ?2, name = ?3, source_url = ?4, meta_json = ?5, status = 'initializing', error = NULL, progress_bytes = 0, total_bytes = 0, torrent_id = NULL, completed_at = NULL WHERE id = ?1",
            params![id, info_hash, name, source_url, meta_json],
        )?;
        Ok(())
    }

    pub fn replace_download_files(&self, download_id: i64, files: &[DownloadFileRow]) -> AppResult<()> {
        let mut conn = self.conn.lock();
        let tx = conn.transaction()?;
        tx.execute("DELETE FROM download_files WHERE download_id = ?1", params![download_id])?;
        {
            let mut stmt = tx.prepare(
                "INSERT INTO download_files (download_id, file_index, path, length, selected)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
            )?;
            for f in files {
                stmt.execute(params![
                    download_id,
                    f.file_index as i64,
                    f.path,
                    f.length as i64,
                    f.selected as i64
                ])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    pub fn list_download_files(&self, download_id: i64) -> AppResult<Vec<DownloadFileRow>> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT download_id, file_index, path, length, selected FROM download_files
             WHERE download_id = ?1 ORDER BY file_index ASC",
        )?;
        let rows = stmt
            .query_map(params![download_id], |row| {
                Ok(DownloadFileRow {
                    download_id: row.get(0)?,
                    file_index: row.get::<_, i64>(1)? as usize,
                    path: row.get(2)?,
                    length: row.get::<_, i64>(3)? as u64,
                    selected: row.get::<_, i64>(4)? != 0,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    /// Deletes a download row together with its files list and library tracks.
    /// Returns the paths of the tracks that were removed.
    pub fn delete_download_rows(&self, id: i64) -> AppResult<Vec<String>> {
        let mut conn = self.conn.lock();
        let tx = conn.transaction()?;
        let paths = {
            let mut stmt = tx.prepare("SELECT path FROM tracks WHERE download_id = ?1")?;
            let rows = stmt
                .query_map(params![id], |row| row.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()?;
            rows
        };
        tx.execute("DELETE FROM tracks WHERE download_id = ?1", params![id])?;
        tx.execute("DELETE FROM download_files WHERE download_id = ?1", params![id])?;
        tx.execute("DELETE FROM downloads WHERE id = ?1", params![id])?;
        tx.commit()?;
        Ok(paths)
    }

    // ------------------------------------------------------------------
    // Library tracks
    // ------------------------------------------------------------------

    pub fn upsert_track(&self, t: &TrackUpsert) -> AppResult<i64> {
        let conn = self.conn.lock();
        let q = &t.quality;
        conn.execute(
            "INSERT INTO tracks (
                download_id, file_index, path, file_name, title, artist, album, track_no, duration_ms,
                codec, lossless, bitrate_kbps, bit_depth, sample_rate_hz, channels, hires, size_bytes, ready, added_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)
             ON CONFLICT(path) DO UPDATE SET
                download_id = excluded.download_id,
                file_index = excluded.file_index,
                file_name = excluded.file_name,
                title = excluded.title,
                artist = excluded.artist,
                album = excluded.album,
                track_no = excluded.track_no,
                duration_ms = excluded.duration_ms,
                codec = excluded.codec,
                lossless = excluded.lossless,
                bitrate_kbps = excluded.bitrate_kbps,
                bit_depth = excluded.bit_depth,
                sample_rate_hz = excluded.sample_rate_hz,
                channels = excluded.channels,
                hires = excluded.hires,
                size_bytes = excluded.size_bytes,
                ready = excluded.ready",
            params![
                t.download_id,
                t.file_index.map(|v| v as i64),
                t.path,
                t.file_name,
                t.title,
                t.artist,
                t.album,
                t.track_no.map(|v| v as i64),
                t.duration_ms.map(|v| v as i64),
                q.codec_storage(),
                q.lossless as i64,
                q.bitrate_kbps.map(|v| v as i64),
                q.bit_depth.map(|v| v as i64),
                q.sample_rate_hz.map(|v| v as i64),
                q.channels.map(|v| v as i64),
                q.hires as i64,
                t.size_bytes as i64,
                t.ready as i64,
                now_ms(),
            ],
        )?;
        let id: i64 = conn.query_row(
            "SELECT id FROM tracks WHERE path = ?1",
            params![t.path],
            |row| row.get(0),
        )?;
        Ok(id)
    }

    fn map_track(row: &rusqlite::Row<'_>) -> rusqlite::Result<TrackRow> {
        let codec: String = row.get(10)?;
        let _lossless: i64 = row.get(11)?;
        let bitrate: Option<i64> = row.get(12)?;
        let bit_depth: Option<i64> = row.get(13)?;
        let sample_rate: Option<i64> = row.get(14)?;
        let channels: Option<i64> = row.get(15)?;
        let hires: i64 = row.get(16)?;
        let mut quality = AudioQuality::build(
            Codec::from_storage(&codec),
            bitrate.map(|v| v as u32),
            bit_depth.map(|v| v as u8),
            sample_rate.map(|v| v as u32),
            channels.map(|v| v as u8),
        );
        // Keep the stored hires flag (it can come from an explicit "Hi-Res"
        // hint that the numeric fields alone don't express).
        if hires != 0 && quality.lossless {
            quality.hires = true;
        }
        quality.refresh_label();
        Ok(TrackRow {
            id: row.get(0)?,
            download_id: row.get(1)?,
            file_index: row.get::<_, Option<i64>>(2)?.map(|v| v as usize),
            path: row.get(3)?,
            file_name: row.get(4)?,
            title: row.get(5)?,
            artist: row.get(6)?,
            album: row.get(7)?,
            track_no: row.get::<_, Option<i64>>(8)?.map(|v| v as u32),
            duration_ms: row.get::<_, Option<i64>>(9)?.map(|v| v as u64),
            quality,
            size_bytes: row.get::<_, i64>(17)? as u64,
            ready: row.get::<_, i64>(18)? != 0,
            favorite: row.get::<_, i64>(19)? != 0,
            added_at: row.get(20)?,
        })
    }

    pub fn list_tracks(&self) -> AppResult<Vec<TrackRow>> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT id, download_id, file_index, path, file_name, title, artist, album, track_no, duration_ms,
                    codec, lossless, bitrate_kbps, bit_depth, sample_rate_hz, channels, hires, size_bytes, ready, favorite, added_at
             FROM tracks
             ORDER BY (artist IS NULL), artist COLLATE NOCASE, (album IS NULL), album COLLATE NOCASE, track_no, title COLLATE NOCASE",
        )?;
        let rows = stmt
            .query_map([], Self::map_track)?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn get_track(&self, id: i64) -> AppResult<Option<TrackRow>> {
        let conn = self.conn.lock();
        let row = conn
            .query_row(
                "SELECT id, download_id, file_index, path, file_name, title, artist, album, track_no, duration_ms,
                        codec, lossless, bitrate_kbps, bit_depth, sample_rate_hz, channels, hires, size_bytes, ready, favorite, added_at
                 FROM tracks WHERE id = ?1",
                params![id],
                Self::map_track,
            )
            .optional()?;
        Ok(row)
    }

    pub fn list_tracks_for_download(&self, download_id: i64) -> AppResult<Vec<TrackRow>> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT id, download_id, file_index, path, file_name, title, artist, album, track_no, duration_ms,
                    codec, lossless, bitrate_kbps, bit_depth, sample_rate_hz, channels, hires, size_bytes, ready, favorite, added_at
             FROM tracks WHERE download_id = ?1 ORDER BY file_index ASC, title COLLATE NOCASE",
        )?;
        let rows = stmt
            .query_map(params![download_id], Self::map_track)?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn set_track_favorite(&self, id: i64, favorite: bool) -> AppResult<bool> {
        let conn = self.conn.lock();
        let changed = conn.execute(
            "UPDATE tracks SET favorite = ?2 WHERE id = ?1",
            params![id, favorite as i64],
        )?;
        Ok(changed > 0)
    }
}

impl AudioQuality {
    fn codec_storage(&self) -> &'static str {
        match self.codec {
            Codec::Flac => "flac",
            Codec::Alac => "alac",
            Codec::Wav => "wav",
            Codec::Aiff => "aiff",
            Codec::Dsd => "dsd",
            Codec::Ape => "ape",
            Codec::WavPack => "wavpack",
            Codec::Mp3 => "mp3",
            Codec::Aac => "aac",
            Codec::Ogg => "ogg",
            Codec::Opus => "opus",
            Codec::Wma => "wma",
            Codec::Other => "other",
        }
    }
}

/// Helper used to check whether an error is a SQLite uniqueness violation.
#[allow(dead_code)]
pub fn is_unique_violation(err: &rusqlite::Error) -> bool {
    matches!(err, rusqlite::Error::SqliteFailure(e, _) if e.code == rusqlite::ErrorCode::ConstraintViolation)
}

#[allow(dead_code)]
pub fn to_app_err(e: impl std::fmt::Display) -> AppError {
    AppError::msg(e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_quality() -> AudioQuality {
        crate::quality::parse_quality("Album [FLAC 24bit/96kHz]")
    }

    #[test]
    fn settings_roundtrip() {
        let db = Db::open_in_memory().unwrap();
        assert_eq!(db.get_setting("quality_filter").unwrap(), None);
        db.set_setting("quality_filter", "{\"losslessOnly\":true}").unwrap();
        db.set_setting("quality_filter", "{\"losslessOnly\":false}").unwrap();
        assert_eq!(
            db.get_setting("quality_filter").unwrap().as_deref(),
            Some("{\"losslessOnly\":false}")
        );
    }

    #[test]
    fn addons_crud() {
        let db = Db::open_in_memory().unwrap();
        db.upsert_addon("a", "https://a.example", "{}").unwrap();
        db.upsert_addon("b", "https://b.example", "{}").unwrap();
        assert_eq!(db.list_addons().unwrap().len(), 2);
        assert!(db.set_addon_enabled("a", false).unwrap());
        assert!(!db.get_addon("a").unwrap().unwrap().enabled);
        // Upserting keeps enabled = false.
        db.upsert_addon("a", "https://a2.example", "{\"x\":1}").unwrap();
        let a = db.get_addon("a").unwrap().unwrap();
        assert!(!a.enabled);
        assert_eq!(a.url, "https://a2.example");
        assert!(db.delete_addon("b").unwrap());
        assert!(db.get_addon("b").unwrap().is_none());
    }

    #[test]
    fn downloads_and_files_crud() {
        let db = Db::open_in_memory().unwrap();
        let id = db
            .insert_download(Some("abc"), "Album", "magnet:?xt=urn:btih:abc", Some("{\"qualityLabel\":\"FLAC\"}"))
            .unwrap();
        let row = db.get_download(id).unwrap().unwrap();
        assert_eq!(row.status, DownloadStatus::Initializing);
        assert_eq!(row.name, "Album");
        assert!(db.find_download_by_hash("abc").unwrap().is_some());

        db.set_download_torrent_id(id, 7).unwrap();
        db.update_download_after_init(id, Some("Album (Deluxe)"), "/tmp/x", 1000, 2, 3)
            .unwrap();
        let row = db.get_download(id).unwrap().unwrap();
        assert_eq!(row.name, "Album (Deluxe)");
        assert_eq!(row.torrent_id, Some(7));
        assert_eq!(row.selected_count, 2);
        assert_eq!(row.file_count, 3);

        db.replace_download_files(
            id,
            &[
                DownloadFileRow { download_id: id, file_index: 0, path: "a.flac".into(), length: 500, selected: true },
                DownloadFileRow { download_id: id, file_index: 1, path: "b.flac".into(), length: 500, selected: true },
                DownloadFileRow { download_id: id, file_index: 2, path: "cover.jpg".into(), length: 10, selected: false },
            ],
        )
        .unwrap();
        let files = db.list_download_files(id).unwrap();
        assert_eq!(files.len(), 3);
        assert!(files[0].selected);
        assert!(!files[2].selected);

        // Error rows are ignored when deduplicating.
        db.set_download_status(id, DownloadStatus::Error, Some("sem peers")).unwrap();
        assert!(db.find_download_by_hash("abc").unwrap().is_none());
        db.set_download_status(id, DownloadStatus::Downloading, None).unwrap();
        assert!(db.find_download_by_hash("abc").unwrap().is_some());

        db.set_download_completed(id, 123).unwrap();
        let row = db.get_download(id).unwrap().unwrap();
        assert_eq!(row.status, DownloadStatus::Completed);
        assert_eq!(row.completed_at, Some(123));
    }

    #[test]
    fn tracks_upsert_preserves_favorite_and_updates_quality() {
        let db = Db::open_in_memory().unwrap();
        let dl = db.insert_download(None, "Album", "magnet:?x", None).unwrap();
        let q = sample_quality();
        let id = db
            .upsert_track(&TrackUpsert {
                download_id: Some(dl),
                file_index: Some(0),
                path: "/music/01.flac".into(),
                file_name: "01.flac".into(),
                title: "01".into(),
                artist: None,
                album: None,
                track_no: None,
                duration_ms: None,
                quality: q.clone(),
                size_bytes: 10,
                ready: false,
            })
            .unwrap();
        assert!(db.set_track_favorite(id, true).unwrap());

        // Second upsert (after tag scan) updates metadata, keeps favorite & id.
        let id2 = db
            .upsert_track(&TrackUpsert {
                download_id: Some(dl),
                file_index: Some(0),
                path: "/music/01.flac".into(),
                file_name: "01.flac".into(),
                title: "Abertura".into(),
                artist: Some("Artista".into()),
                album: Some("Álbum".into()),
                track_no: Some(1),
                duration_ms: Some(123_000),
                quality: crate::quality::parse_quality("x [MP3 320]"),
                size_bytes: 99,
                ready: true,
            })
            .unwrap();
        assert_eq!(id, id2);
        let tracks = db.list_tracks().unwrap();
        assert_eq!(tracks.len(), 1);
        let t = &tracks[0];
        assert_eq!(t.title, "Abertura");
        assert_eq!(t.artist.as_deref(), Some("Artista"));
        assert!(t.favorite);
        assert!(t.ready);
        assert_eq!(t.quality.codec, Codec::Mp3);
        assert_eq!(t.quality.label, "MP3 320 kbps");

        // Saving again with fresh favorite=false keeps favorite=true (not in update list).
        assert_eq!(db.list_tracks_for_download(dl).unwrap().len(), 1);

        let removed_paths = db.delete_download_rows(dl).unwrap();
        assert_eq!(removed_paths, vec!["/music/01.flac".to_string()]);
        assert!(db.list_tracks().unwrap().is_empty());
        assert!(db.list_download_files(dl).unwrap().is_empty());
        assert!(db.get_download(dl).unwrap().is_none());
    }
}
