//! Tiny localhost HTTP server used by the webview's `<audio>` element to play
//! library tracks with byte-range support.
//!
//! Fully downloaded files are served straight from disk. Files that are still
//! downloading are served through librqbit's piece-aware `FileStream`, so a
//! track can start playing before the whole torrent finishes.

use std::sync::Arc;

use axum::body::Body;
use axum::extract::{Path, State};
use axum::http::{header, HeaderMap, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio_util::io::ReaderStream;

use crate::db::Db;
use crate::torrent::TorrentManager;

#[derive(Clone)]
pub struct StreamServerState {
    pub token: String,
    pub db: Arc<Db>,
    pub torrents: Arc<TorrentManager>,
}

pub struct StreamServer {
    pub base_url: String,
    pub token: String,
    pub port: u16,
}

#[derive(Debug, PartialEq, Eq)]
pub enum RangeResult {
    /// No (usable) Range header: serve the whole resource.
    Full,
    Partial { start: u64, end: u64 },
    Unsatisfiable,
}

pub fn parse_range(header_value: &str, total: u64) -> RangeResult {
    let value = header_value.trim();
    let Some(spec) = value.strip_prefix("bytes=") else {
        return RangeResult::Full;
    };
    if spec.contains(',') {
        // Multi-range requests are not needed for audio playback; ignoring the
        // header and returning the full body is allowed by RFC 9110.
        return RangeResult::Full;
    }
    let Some((start_s, end_s)) = spec.split_once('-') else {
        return RangeResult::Unsatisfiable;
    };
    let start_s = start_s.trim();
    let end_s = end_s.trim();
    if total == 0 {
        return RangeResult::Unsatisfiable;
    }

    if start_s.is_empty() {
        // Suffix range: last N bytes.
        let Ok(suffix) = end_s.parse::<u64>() else {
            return RangeResult::Unsatisfiable;
        };
        if suffix == 0 {
            return RangeResult::Unsatisfiable;
        }
        let start = total.saturating_sub(suffix);
        return RangeResult::Partial {
            start,
            end: total - 1,
        };
    }

    let Ok(start) = start_s.parse::<u64>() else {
        return RangeResult::Unsatisfiable;
    };
    if start >= total {
        return RangeResult::Unsatisfiable;
    }
    let end = if end_s.is_empty() {
        total - 1
    } else {
        match end_s.parse::<u64>() {
            Ok(end) if end >= start => end.min(total - 1),
            _ => return RangeResult::Unsatisfiable,
        }
    };
    RangeResult::Partial { start, end }
}

pub fn content_type_for_path(path: &str) -> &'static str {
    let ext = path
        .rsplit('.')
        .next()
        .unwrap_or_default()
        .to_ascii_lowercase();
    match ext.as_str() {
        "flac" => "audio/flac",
        "mp3" => "audio/mpeg",
        "m4a" | "m4b" | "mp4" => "audio/mp4",
        "aac" => "audio/aac",
        "ogg" | "oga" | "opus" => "audio/ogg",
        "wav" | "wave" => "audio/wav",
        "aiff" | "aif" => "audio/aiff",
        "wv" => "audio/wavpack",
        "ape" => "audio/ape",
        "wma" => "audio/x-ms-wma",
        "dsf" | "dff" => "audio/dsd",
        _ => "application/octet-stream",
    }
}

fn cors_headers(builder: axum::http::response::Builder) -> axum::http::response::Builder {
    builder
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::ACCESS_CONTROL_ALLOW_METHODS, "GET, HEAD, OPTIONS")
        .header(header::ACCESS_CONTROL_ALLOW_HEADERS, "Range, Content-Type")
        .header(
            header::ACCESS_CONTROL_EXPOSE_HEADERS,
            "Content-Range, Content-Length, Accept-Ranges",
        )
}

fn simple_response(status: StatusCode, message: &str) -> Response {
    cors_headers(Response::builder().status(status))
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .body(Body::from(message.to_string()))
        .unwrap_or_else(|_| status.into_response())
}

async fn options_handler() -> Response {
    cors_headers(Response::builder().status(StatusCode::NO_CONTENT))
        .body(Body::empty())
        .unwrap_or_else(|_| StatusCode::NO_CONTENT.into_response())
}

async fn stream_handler(
    State(state): State<StreamServerState>,
    Path((token, track_id)): Path<(String, String)>,
    method: Method,
    headers: HeaderMap,
) -> Response {
    if token != state.token {
        return simple_response(StatusCode::FORBIDDEN, "token inválido");
    }
    let Ok(track_id) = track_id.parse::<i64>() else {
        return simple_response(StatusCode::NOT_FOUND, "faixa não encontrada");
    };
    let Ok(Some(track)) = state.db.get_track(track_id) else {
        return simple_response(StatusCode::NOT_FOUND, "faixa não encontrada");
    };

    let range_header = headers
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    let is_head = method == Method::HEAD;

    // 1. Prefer the local file when it is complete.
    let path = std::path::Path::new(&track.path);
    if track.ready && tokio::fs::metadata(path).await.is_ok() {
        return serve_local_file(path, range_header.as_deref(), is_head).await;
    }

    // 2. While downloading, read through the torrent engine (sequential,
    //    piece-aware stream).
    if let (Some(download_id), Some(file_index)) = (track.download_id, track.file_index) {
        if let Some(total) = state
            .torrents
            .file_length(download_id, file_index)
            .await
        {
            let range = match range_header.as_deref() {
                Some(h) => parse_range(h, total),
                None => RangeResult::Full,
            };
            if range == RangeResult::Unsatisfiable {
                return range_not_satisfiable(total);
            }
            let (start, end) = match range {
                RangeResult::Full => (0, total.saturating_sub(1)),
                RangeResult::Partial { start, end } => (start, end),
                RangeResult::Unsatisfiable => unreachable!(),
            };
            if let Some(mut stream) = state
                .torrents
                .open_file_stream(download_id, file_index)
                .await
            {
                if start > 0 && stream.seek(std::io::SeekFrom::Start(start)).await.is_err() {
                    return simple_response(StatusCode::INTERNAL_SERVER_ERROR, "erro ao posicionar stream");
                }
                let len = if total == 0 { 0 } else { end - start + 1 };
                let body = if is_head {
                    Body::empty()
                } else {
                    Body::from_stream(ReaderStream::new(stream.take(len)))
                };
                let status = if matches!(range_header.as_deref(), Some(_)) && total > 0 {
                    StatusCode::PARTIAL_CONTENT
                } else {
                    StatusCode::OK
                };
                let mut builder = cors_headers(Response::builder().status(status))
                    .header(header::CONTENT_TYPE, content_type_for_path(&track.file_name))
                    .header(header::ACCEPT_RANGES, "bytes")
                    .header(header::CACHE_CONTROL, "no-store")
                    .header(header::CONTENT_LENGTH, len.to_string());
                if status == StatusCode::PARTIAL_CONTENT {
                    builder = builder.header(
                        header::CONTENT_RANGE,
                        format!("bytes {start}-{end}/{total}"),
                    );
                }
                return builder.body(body).unwrap_or_else(|_| {
                    simple_response(StatusCode::INTERNAL_SERVER_ERROR, "erro montando resposta")
                });
            }
        }
    }

    // 3. Last resort: file exists on disk but wasn't flagged ready yet.
    if tokio::fs::metadata(path).await.is_ok() {
        return serve_local_file(path, range_header.as_deref(), is_head).await;
    }

    simple_response(StatusCode::NOT_FOUND, "arquivo indisponível")
}

fn range_not_satisfiable(total: u64) -> Response {
    cors_headers(Response::builder().status(StatusCode::RANGE_NOT_SATISFIABLE))
        .header(header::CONTENT_RANGE, format!("bytes */{total}"))
        .body(Body::empty())
        .unwrap_or_else(|_| StatusCode::RANGE_NOT_SATISFIABLE.into_response())
}

async fn serve_local_file(
    path: &std::path::Path,
    range_header: Option<&str>,
    is_head: bool,
) -> Response {
    let Ok(mut file) = tokio::fs::File::open(path).await else {
        return simple_response(StatusCode::NOT_FOUND, "arquivo indisponível");
    };
    let Ok(meta) = file.metadata().await else {
        return simple_response(StatusCode::INTERNAL_SERVER_ERROR, "erro lendo arquivo");
    };
    let total = meta.len();
    let range = match range_header {
        Some(h) => parse_range(h, total),
        None => RangeResult::Full,
    };
    if range == RangeResult::Unsatisfiable {
        return range_not_satisfiable(total);
    }
    let (start, end) = match range {
        RangeResult::Full => (0, total.saturating_sub(1)),
        RangeResult::Partial { start, end } => (start, end),
        RangeResult::Unsatisfiable => unreachable!(),
    };
    if start > 0 && file.seek(std::io::SeekFrom::Start(start)).await.is_err() {
        return simple_response(StatusCode::INTERNAL_SERVER_ERROR, "erro posicionando arquivo");
    }
    let len = if total == 0 { 0 } else { end - start + 1 };
    let body = if is_head {
        Body::empty()
    } else {
        Body::from_stream(ReaderStream::new(file.take(len)))
    };
    let partial = matches!(range_header, Some(_)) && total > 0;
    let status = if partial && range_header.is_some() {
        StatusCode::PARTIAL_CONTENT
    } else {
        StatusCode::OK
    };
    let mut builder = cors_headers(Response::builder().status(status))
        .header(
            header::CONTENT_TYPE,
            content_type_for_path(&path.to_string_lossy()),
        )
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::CONTENT_LENGTH, len.to_string());
    if status == StatusCode::PARTIAL_CONTENT {
        builder = builder.header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{total}"));
    }
    builder
        .body(body)
        .unwrap_or_else(|_| simple_response(StatusCode::INTERNAL_SERVER_ERROR, "erro montando resposta"))
}

/// Starts the local streaming server on an ephemeral port bound to loopback.
pub async fn start_stream_server(
    db: Arc<Db>,
    torrents: Arc<TorrentManager>,
) -> Result<StreamServer, String> {
    let token: String = rand::random::<[u8; 24]>()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    let state = StreamServerState {
        token: token.clone(),
        db,
        torrents,
    };
    let app = Router::new()
        .route("/stream/{token}/{track_id}", get(stream_handler).options(options_handler))
        .route("/health", get(|| async { "ok" }))
        .with_state(state);
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
        .await
        .map_err(|e| format!("não foi possível iniciar o servidor de áudio local: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("não foi possível obter a porta do servidor de áudio: {e}"))?
        .port();
    tokio::spawn(async move {
        if let Err(e) = axum::serve(listener, app).await {
            tracing::error!("servidor de streaming local encerrou: {e}");
        }
    });
    Ok(StreamServer {
        base_url: format!("http://127.0.0.1:{port}"),
        token,
        port,
    })
}

impl StreamServer {
    pub fn track_url(&self, track_id: i64) -> String {
        format!("{}/stream/{}/{}", self.base_url, self.token, track_id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn range_parsing() {
        assert_eq!(parse_range("bytes=0-", 1000), RangeResult::Partial { start: 0, end: 999 });
        assert_eq!(parse_range("bytes=0-99", 1000), RangeResult::Partial { start: 0, end: 99 });
        assert_eq!(parse_range("bytes=500-", 1000), RangeResult::Partial { start: 500, end: 999 });
        assert_eq!(parse_range("bytes=900-5000", 1000), RangeResult::Partial { start: 900, end: 999 });
        assert_eq!(parse_range("bytes=-200", 1000), RangeResult::Partial { start: 800, end: 999 });
        assert_eq!(parse_range("bytes=-5000", 1000), RangeResult::Partial { start: 0, end: 999 });
        assert_eq!(parse_range("bytes=1000-", 1000), RangeResult::Unsatisfiable);
        assert_eq!(parse_range("bytes=500-100", 1000), RangeResult::Unsatisfiable);
        assert_eq!(parse_range("bytes=-0", 1000), RangeResult::Unsatisfiable);
        assert_eq!(parse_range("bytes=0-", 0), RangeResult::Unsatisfiable);
        assert_eq!(parse_range("bytes=abc-def", 1000), RangeResult::Unsatisfiable);
        assert_eq!(parse_range("bytes=0-1,5-9", 1000), RangeResult::Full);
        assert_eq!(parse_range("items=0-5", 1000), RangeResult::Full);
    }

    #[test]
    fn content_types() {
        assert_eq!(content_type_for_path("/a/b/track.FLAC"), "audio/flac");
        assert_eq!(content_type_for_path("x.mp3"), "audio/mpeg");
        assert_eq!(content_type_for_path("x.m4a"), "audio/mp4");
        assert_eq!(content_type_for_path("x.opus"), "audio/ogg");
        assert_eq!(content_type_for_path("x.unknown"), "application/octet-stream");
    }
}
