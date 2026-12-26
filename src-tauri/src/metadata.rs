//! Audio metadata probing (tags, duration, real codec properties) with lofty.

use std::path::Path;
use std::sync::LazyLock;

use lofty::file::{AudioFile, FileType, TaggedFileExt};
use lofty::prelude::Accessor;
use regex::Regex;

use crate::quality::{parse_quality, AudioQuality, Codec};

#[derive(Debug, Clone)]
pub struct TrackProbe {
    pub title: String,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub track_no: Option<u32>,
    pub duration_ms: Option<u64>,
    pub quality: AudioQuality,
    pub size_bytes: u64,
    /// True when the file could be read by the tag parser (needed for
    /// accurate metadata and quality).
    pub probed: bool,
}

fn non_empty(value: Option<std::borrow::Cow<'_, str>>) -> Option<String> {
    value
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

fn codec_from_file_type(file_type: FileType) -> Codec {
    match file_type {
        FileType::Flac => Codec::Flac,
        FileType::Mpeg => Codec::Mp3,
        FileType::Aac => Codec::Aac,
        FileType::Mp4 => Codec::Aac,
        FileType::Vorbis => Codec::Ogg,
        FileType::Opus => Codec::Opus,
        FileType::Wav => Codec::Wav,
        FileType::Aiff => Codec::Aiff,
        FileType::Ape => Codec::Ape,
        FileType::WavPack => Codec::WavPack,
        FileType::Dsf | FileType::Dff => Codec::Dsd,
        _ => Codec::Other,
    }
}

/// Turns a file name into something presentable when there are no tags.
pub fn pretty_file_stem(file_name: &str) -> String {
    let name = file_name.rsplit(['/', '\\']).next().unwrap_or(file_name);
    let stem = match name.rsplit_once('.') {
        Some((stem, ext)) if ext.len() <= 5 && !ext.contains(' ') => stem,
        _ => name,
    };
    let replaced = stem.replace('_', " ");
    let collapsed = replaced.split_whitespace().collect::<Vec<_>>().join(" ");
    static LEADING_TRACK_RE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^\d{1,3}\s*[-.)]\s*").unwrap());
    let cleaned = LEADING_TRACK_RE.replace(&collapsed, "");
    let cleaned = cleaned.trim();
    if cleaned.is_empty() {
        "Faixa sem título".to_string()
    } else {
        cleaned.to_string()
    }
}

/// Splits a display title into `(artist, title)` when it looks like
/// `Artist - Title`. Used only as a fallback when tags are missing.
pub fn split_artist_and_title(display: &str) -> (Option<String>, String) {
    let parts: Vec<&str> = display.split(" - ").collect();
    if parts.len() == 2 {
        let artist = parts[0].trim();
        let title = parts[1].trim();
        if !artist.is_empty()
            && !title.is_empty()
            && artist.chars().count() <= 80
            && !artist.chars().all(|c| c.is_ascii_digit())
        {
            return (Some(artist.to_string()), title.to_string());
        }
    }
    (None, display.trim().to_string())
}

/// Builds a probe result from the file name only (before the file is on disk
/// or when tag reading fails).
pub fn probe_from_file_name(file_name: &str, size_bytes: u64) -> TrackProbe {
    let display = pretty_file_stem(file_name);
    let (artist, title) = split_artist_and_title(&display);
    TrackProbe {
        title,
        artist,
        album: None,
        track_no: None,
        duration_ms: None,
        quality: parse_quality(file_name),
        size_bytes,
        probed: false,
    }
}

/// Reads tags and audio properties from `path`. Falls back to the file name
/// when the file cannot be parsed (e.g. partial download).
pub fn probe_audio_file(path: &Path) -> TrackProbe {
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("audio");
    let size_bytes = std::fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    let mut fallback = probe_from_file_name(file_name, size_bytes);

    let Ok(tagged) = lofty::read_from_path(path) else {
        return fallback;
    };

    let mut quality = AudioQuality::build(
        codec_from_file_type(tagged.file_type()),
        tagged.properties().audio_bitrate(),
        tagged.properties().bit_depth(),
        tagged.properties().sample_rate(),
        tagged.properties().channels(),
    );

    // MP4 containers can hold either AAC or ALAC; lofty reports both as
    // `Mp4`. Use the file name hint (e.g. "[ALAC]" or ".alac") to tell them
    // apart.
    if tagged.file_type() == FileType::Mp4 && fallback.quality.codec == Codec::Alac {
        quality = AudioQuality::build(
            Codec::Alac,
            tagged.properties().audio_bitrate(),
            tagged.properties().bit_depth(),
            tagged.properties().sample_rate(),
            tagged.properties().channels(),
        );
    }
    if quality.codec == Codec::Other && fallback.quality.codec != Codec::Other {
        quality = fallback.quality.clone();
    }

    let tag = tagged.primary_tag().or_else(|| tagged.first_tag());
    if let Some(tag) = tag {
        if let Some(title) = non_empty(tag.title()) {
            fallback.title = title;
        }
        if let Some(artist) = non_empty(tag.artist()) {
            fallback.artist = Some(artist);
        }
        if let Some(album) = non_empty(tag.album()) {
            fallback.album = Some(album);
        }
        fallback.track_no = tag.track();
    } else {
        // No tags: try to derive artist/title from the file name.
        let (artist, title) = split_artist_and_title(&fallback.title);
        if fallback.artist.is_none() {
            fallback.artist = artist;
        }
        fallback.title = title;
    }

    fallback.quality = quality;
    fallback.duration_ms = Some(tagged.properties().duration().as_millis() as u64);
    fallback.probed = true;
    fallback
}

/// Re-reads the actual size on disk (useful after completion).
pub fn file_size(path: &Path) -> u64 {
    std::fs::metadata(path).map(|m| m.len()).unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pretty_names() {
        assert_eq!(pretty_file_stem("01 - Minha Cancao.flac"), "Minha Cancao");
        assert_eq!(pretty_file_stem("02. Artista - Titulo.mp3"), "Artista - Titulo");
        assert_eq!(pretty_file_stem("03)_track.ogg"), "track");
        assert_eq!(pretty_file_stem("1999 - Song.flac"), "1999 - Song");
        assert_eq!(pretty_file_stem("sem_extensao"), "sem extensao");
    }

    #[test]
    fn artist_title_split() {
        assert_eq!(
            split_artist_and_title("Artist - Title"),
            (Some("Artist".to_string()), "Title".to_string())
        );
        assert_eq!(
            split_artist_and_title("Artist - Album - 01 - Track"),
            (None, "Artist - Album - 01 - Track".to_string())
        );
        assert_eq!(
            split_artist_and_title("123 - Title"),
            (None, "123 - Title".to_string())
        );
    }

    #[test]
    fn probe_from_name_uses_quality_parser() {
        let p = probe_from_file_name("Artist - Song [FLAC 24bit-96kHz].flac", 1234);
        assert_eq!(p.artist.as_deref(), Some("Artist"));
        assert_eq!(p.title, "Song [FLAC 24bit-96kHz]");
        assert!(p.quality.lossless);
        assert!(p.quality.hires);
        assert_eq!(p.size_bytes, 1234);
        assert!(!p.probed);
    }

    #[test]
    fn probe_missing_file_falls_back_to_name() {
        let p = probe_audio_file(Path::new("/caminho/que/nao/existe/01 - Musica [MP3 320].mp3"));
        assert_eq!(p.quality.codec, Codec::Mp3);
        assert_eq!(p.quality.bitrate_kbps, Some(320));
        assert_eq!(p.size_bytes, 0);
        assert!(!p.probed);
    }
}
