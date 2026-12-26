//! Audio quality detection and filtering.
//!
//! Streams coming from addons are usually described only by a release name
//! (e.g. `Artist - Album (2024) [FLAC 24bit/96kHz] WEB`). This module extracts
//! codec, bitrate, bit depth and sample rate from those names, and exposes a
//! [`QualityFilter`] that decides whether a stream or a library track matches
//! the user's quality requirements (FLAC, lossless only, Hi-Res, 320 kbps...).

use std::sync::LazyLock;

use regex::Regex;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Codec {
    Flac,
    Alac,
    Wav,
    Aiff,
    Dsd,
    Ape,
    WavPack,
    Mp3,
    Aac,
    Ogg,
    Opus,
    Wma,
    Other,
}

impl Codec {
    pub fn is_lossless(self) -> bool {
        matches!(
            self,
            Codec::Flac
                | Codec::Alac
                | Codec::Wav
                | Codec::Aiff
                | Codec::Dsd
                | Codec::Ape
                | Codec::WavPack
        )
    }

    pub fn label(self) -> &'static str {
        match self {
            Codec::Flac => "FLAC",
            Codec::Alac => "ALAC",
            Codec::Wav => "WAV",
            Codec::Aiff => "AIFF",
            Codec::Dsd => "DSD",
            Codec::Ape => "APE",
            Codec::WavPack => "WavPack",
            Codec::Mp3 => "MP3",
            Codec::Aac => "AAC",
            Codec::Ogg => "OGG Vorbis",
            Codec::Opus => "Opus",
            Codec::Wma => "WMA",
            Codec::Other => "Áudio",
        }
    }

    /// Codecs shown in the settings UI, in a stable order.
    pub const ALL: [Codec; 12] = [
        Codec::Flac,
        Codec::Alac,
        Codec::Wav,
        Codec::Aiff,
        Codec::Dsd,
        Codec::Ape,
        Codec::WavPack,
        Codec::Mp3,
        Codec::Aac,
        Codec::Ogg,
        Codec::Opus,
        Codec::Wma,
    ];

    pub fn from_storage(s: &str) -> Codec {
        match s {
            "flac" => Codec::Flac,
            "alac" => Codec::Alac,
            "wav" => Codec::Wav,
            "aiff" => Codec::Aiff,
            "dsd" => Codec::Dsd,
            "ape" => Codec::Ape,
            "wavpack" => Codec::WavPack,
            "mp3" => Codec::Mp3,
            "aac" => Codec::Aac,
            "ogg" => Codec::Ogg,
            "opus" => Codec::Opus,
            "wma" => Codec::Wma,
            _ => Codec::Other,
        }
    }
}

/// Extensions that are considered music when scanning torrents and folders.
pub const AUDIO_EXTENSIONS: &[&str] = &[
    "flac", "mp3", "m4a", "m4b", "aac", "ogg", "oga", "opus", "wav", "wave", "aiff", "aif",
    "dsf", "dff", "wv", "ape", "wma", "alac", "mpc",
];

pub fn extension_of(file_name: &str) -> Option<String> {
    let name = file_name.rsplit(['/', '\\']).next().unwrap_or(file_name);
    let (_, ext) = name.rsplit_once('.')?;
    if ext.is_empty() || ext.len() > 8 {
        return None;
    }
    Some(ext.to_ascii_lowercase())
}

pub fn is_audio_file_name(file_name: &str) -> bool {
    extension_of(file_name)
        .map(|ext| AUDIO_EXTENSIONS.contains(&ext.as_str()))
        .unwrap_or(false)
}

/// Quality information of an audio stream or file.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioQuality {
    pub codec: Codec,
    pub lossless: bool,
    pub hires: bool,
    pub bitrate_kbps: Option<u32>,
    pub bit_depth: Option<u8>,
    pub sample_rate_hz: Option<u32>,
    pub channels: Option<u8>,
    /// Human readable label, e.g. `FLAC 24-bit/96 kHz` or `MP3 320 kbps`.
    pub label: String,
}

impl Default for AudioQuality {
    fn default() -> Self {
        Self::unknown()
    }
}

impl AudioQuality {
    pub fn unknown() -> Self {
        Self::build(Codec::Other, None, None, None, None)
    }

    pub fn build(
        codec: Codec,
        bitrate_kbps: Option<u32>,
        bit_depth: Option<u8>,
        sample_rate_hz: Option<u32>,
        channels: Option<u8>,
    ) -> Self {
        let lossless = codec.is_lossless();
        let bitrate_kbps = if lossless { None } else { bitrate_kbps };
        // Lossy codecs don't have a meaningful "bit depth" and their sample
        // rate is rarely encoded in a release name, so keep only what makes
        // sense for each family.
        let bit_depth = if lossless { bit_depth } else { None };
        let hires = lossless
            && (codec == Codec::Dsd
                || bit_depth.map(|b| b > 16).unwrap_or(false)
                || sample_rate_hz.map(|r| r > 48_000).unwrap_or(false));
        let mut q = Self {
            codec,
            lossless,
            hires,
            bitrate_kbps,
            bit_depth,
            sample_rate_hz,
            channels,
            label: String::new(),
        };
        q.refresh_label();
        q
    }

    /// Adds a Hi-Res flag coming from descriptive text (`[Hi-Res]`, `[Hires]`).
    pub fn with_hires_hint(mut self, hint: bool) -> Self {
        if hint && self.lossless && !self.hires {
            self.hires = true;
        }
        self
    }

    pub fn refresh_label(&mut self) {
        self.label = self.compute_label();
    }

    fn compute_label(&self) -> String {
        if self.codec == Codec::Other {
            return match self.bitrate_kbps {
                Some(kbps) => format!("Áudio {kbps} kbps"),
                None => "Qualidade não identificada".to_string(),
            };
        }
        let mut out = self.codec.label().to_string();
        if self.lossless {
            let bd = self.bit_depth.map(|b| format!("{b}-bit"));
            let sr = self.sample_rate_hz.map(format_sample_rate);
            match (bd, sr) {
                (Some(bd), Some(sr)) => out.push_str(&format!(" {bd}/{sr}")),
                (Some(bd), None) => out.push_str(&format!(" {bd}")),
                (None, Some(sr)) => out.push_str(&format!(" {sr}")),
                (None, None) => {}
            }
        } else if let Some(kbps) = self.bitrate_kbps {
            out.push_str(&format!(" {kbps} kbps"));
        }
        out
    }

    /// Fills gaps from a lower-priority source, keeping already known fields.
    fn fill_from(&mut self, other: &AudioQuality) {
        if self.codec == Codec::Other {
            self.codec = other.codec;
            self.lossless = other.lossless;
        }
        self.bitrate_kbps = self.bitrate_kbps.or(other.bitrate_kbps);
        self.bit_depth = self.bit_depth.or(other.bit_depth);
        self.sample_rate_hz = self.sample_rate_hz.or(other.sample_rate_hz);
        self.channels = self.channels.or(other.channels);
        if self.lossless {
            self.hires = self.codec == Codec::Dsd
                || self.hires
                || other.hires && self.codec == other.codec
                || self.bit_depth.map(|b| b > 16).unwrap_or(false)
                || self.sample_rate_hz.map(|r| r > 48_000).unwrap_or(false);
        } else {
            self.hires = false;
            self.bit_depth = None;
        }
        self.refresh_label();
    }
}

pub fn format_sample_rate(hz: u32) -> String {
    if hz % 1000 == 0 {
        format!("{} kHz", hz / 1000)
    } else {
        let value = hz as f64 / 1000.0;
        // 44100 -> 44.1, 88200 -> 88.2, 176400 -> 176.4
        let formatted = format!("{value:.1}");
        let trimmed = formatted.trim_end_matches('0').trim_end_matches('.');
        format!("{trimmed} kHz")
    }
}

// ---------------------------------------------------------------------------
// Regexes (compiled once)
// ---------------------------------------------------------------------------

fn re(pattern: &str) -> Regex {
    Regex::new(pattern).expect("invalid quality regex")
}

static EXT_RE: LazyLock<Regex> =
    LazyLock::new(|| re(r"(?i)\.(flac|alac|wav|wave|aiff|aif|dsf|dff|ape|wv|mp3|aac|m4a|m4b|ogg|oga|opus|wma|mpc)\b"));

static FLAC_RE: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)\bflac\b"));
static ALAC_RE: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)\balac\b"));
static WAV_RE: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)\bwav\b|\bpcm\b"));
static AIFF_RE: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)\baiff?\b"));
static DSD_RE: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)\bdsd\d*\b|\bdsf\b|\bdff\b"));
static APE_RE: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)\bmonkey'?s audio\b"));
static WAVPACK_RE: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)\bwavpack\b"));
static MP3_RE: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)\bmp3\b"));
static AAC_RE: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)\baac\b"));
static M4A_RE: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)\bm4a\b|\bm4b\b"));
static OGG_RE: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)\bogg\b|\bvorbis\b"));
static OPUS_RE: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)\bopus\b"));
static WMA_RE: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)\bwma\b"));

static KBPS_RE: LazyLock<Regex> =
    LazyLock::new(|| re(r"(?i)(?:^|[^a-z0-9])(\d{2,4})\s*kbps\b"));
static VBR_RE: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)\bv([0-9])\b"));
static NUM_K_RE: LazyLock<Regex> =
    LazyLock::new(|| re(r"(?i)(?:^|[^a-z0-9.])(\d{2,3}(?:[.,]\d)?)\s*k\b"));
static BARE_BITRATE_RE: LazyLock<Regex> = LazyLock::new(|| {
    re(r"(?i)(?:\[|\(|\||\bmp3[-_ ]|\baac[-_ ]|\bm4a[-_ ]|\bogg[-_ ]|\bopus[-_ ]|\bwma[-_ ])(\d{2,3})(?:\]|\)|\||\b)")
});

// Note: Rust's `regex` crate has no look-around, so "not preceded by X"
// is expressed by consuming one boundary character (`(?:^|[^...])`).
static BIT_RE: LazyLock<Regex> =
    LazyLock::new(|| re(r"(?i)(?:^|[^a-z0-9])(\d{1,2})\s*[-_ ]?bits?\b"));
static COMBINED_RE: LazyLock<Regex> = LazyLock::new(|| {
    re(r"(?i)(?:^|[^0-9.])(16|24|32)\s*[/\-_]\s*(44[.,]1|48|88[.,]2|96|176[.,]4|192|352[.,]8|384)(?:[^0-9]|$)")
});
static KHZ_RE: LazyLock<Regex> =
    LazyLock::new(|| re(r"(?i)(?:^|[^a-z0-9.])(\d{2,3}(?:[.,]\d)?)\s*khz\b"));
static HZ_RE: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)(?:^|[^a-z0-9.])(\d{5,6})\s*hz\b"));
static BARE_SR_K_RE: LazyLock<Regex> = LazyLock::new(|| {
    re(r"(?i)(?:^|[^a-z0-9.])(44[.,]1|48|88[.,]2|96|176[.,]4|192|352[.,]8|384)\s*k\b")
});
static HIRES_HINT_RE: LazyLock<Regex> =
    LazyLock::new(|| re(r"(?i)\bhi[-_ ]?res\b|\bhi[-_ ]?resolution\b"));

static MONO_RE: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)\bmono\b"));
static STEREO_RE: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)\bstereo\b"));
static SURROUND_RE: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)\b5\.1\b"));

fn first_match_position(re: &Regex, text: &str) -> Option<usize> {
    re.find(text).map(|m| m.start())
}

fn codec_from_extension(ext: &str, lower: &str) -> Codec {
    match ext {
        "flac" => Codec::Flac,
        "alac" => Codec::Alac,
        "wav" | "wave" => Codec::Wav,
        "aiff" | "aif" => Codec::Aiff,
        "dsf" | "dff" | "dsd" => Codec::Dsd,
        "ape" => Codec::Ape,
        "wv" => Codec::WavPack,
        "mp3" => Codec::Mp3,
        "aac" => Codec::Aac,
        "m4a" | "m4b" => {
            if ALAC_RE.is_match(lower) {
                Codec::Alac
            } else {
                Codec::Aac
            }
        }
        "ogg" | "oga" => Codec::Ogg,
        "opus" => Codec::Opus,
        "wma" => Codec::Wma,
        "mpc" => Codec::Other,
        _ => Codec::Other,
    }
}

fn find_codec(lower: &str) -> Codec {
    // (position, tie-break priority, codec)
    let mut best: Option<(usize, u8, Codec)> = None;
    let mut consider = |pos: Option<usize>, priority: u8, codec: Codec| {
        if let Some(pos) = pos {
            match best {
                Some((best_pos, best_prio, _)) if (best_pos, best_prio) <= (pos, priority) => {}
                _ => best = Some((pos, priority, codec)),
            }
        }
    };

    consider(first_match_position(&FLAC_RE, lower), 0, Codec::Flac);
    consider(first_match_position(&ALAC_RE, lower), 1, Codec::Alac);
    consider(first_match_position(&DSD_RE, lower), 2, Codec::Dsd);
    consider(first_match_position(&WAVPACK_RE, lower), 3, Codec::WavPack);
    consider(first_match_position(&AIFF_RE, lower), 4, Codec::Aiff);
    consider(first_match_position(&WAV_RE, lower), 5, Codec::Wav);
    consider(first_match_position(&APE_RE, lower), 6, Codec::Ape);
    consider(first_match_position(&OPUS_RE, lower), 7, Codec::Opus);
    consider(first_match_position(&OGG_RE, lower), 8, Codec::Ogg);
    consider(first_match_position(&MP3_RE, lower), 9, Codec::Mp3);
    consider(first_match_position(&AAC_RE, lower), 10, Codec::Aac);
    consider(first_match_position(&M4A_RE, lower), 11, Codec::Aac);
    consider(first_match_position(&WMA_RE, lower), 12, Codec::Wma);

    // An extension at the end of a file name is a strong signal, but explicit
    // format tags earlier in the text take precedence via earliest position.
    if let Some(m) = EXT_RE.find_iter(lower).last() {
        let ext = m.as_str().trim_start_matches('.').to_ascii_lowercase();
        let codec = codec_from_extension(&ext, lower);
        consider(Some(m.start()), 6, codec);
    }

    best.map(|(_, _, c)| c).unwrap_or(Codec::Other)
}

fn parse_decimal(raw: &str) -> Option<f64> {
    raw.replace(',', ".").parse::<f64>().ok()
}

fn parse_bitrate(lower: &str, codec: Codec) -> Option<u32> {
    if codec.is_lossless() {
        return None;
    }

    // 1. Explicit "320 kbps" / "1411 kbps".
    for c in KBPS_RE.captures_iter(lower) {
        if let Ok(v) = c[1].parse::<u32>() {
            if (8..=1024).contains(&v) {
                return Some(v);
            }
        }
    }

    // 2. LAME VBR presets: V0 (~245 kbps) ... V9 (~65 kbps).
    if let Some(c) = VBR_RE.captures(lower) {
        const VBR: [u32; 10] = [245, 225, 190, 175, 165, 130, 115, 100, 85, 65];
        if let Some(kbps) = c[1].parse::<usize>().ok().and_then(|i| VBR.get(i)) {
            return Some(*kbps);
        }
    }

    // 3. Short form "320k". For lossless codecs this is a sample rate
    //    ("FLAC 96k"), so it is only considered for lossy/unknown codecs.
    if !codec.is_lossless() {
        static LOSSY_BITRATES: &[u32] = &[
            32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384, 448, 512,
        ];
        for c in NUM_K_RE.captures_iter(lower) {
            if let Ok(v) = c[1].replace(',', ".").parse::<f64>() {
                let v = v.round() as u32;
                if LOSSY_BITRATES.contains(&v) {
                    return Some(v);
                }
            }
        }
    }

    // 4. Bare bracketed bitrate: "[320]", "(256)", "MP3 320".
    if let Some(c) = BARE_BITRATE_RE.captures(lower) {
        if let Ok(v) = c[1].parse::<u32>() {
            if matches!(v, 96 | 128 | 160 | 192 | 224 | 256 | 320) {
                return Some(v);
            }
        }
    }

    None
}

fn parse_bit_depth(lower: &str) -> Option<u8> {
    for c in BIT_RE.captures_iter(lower) {
        if let Ok(v) = c[1].parse::<u8>() {
            if matches!(v, 8 | 16 | 24 | 32) {
                return Some(v);
            }
        }
    }
    if let Some(c) = COMBINED_RE.captures(lower) {
        if let Ok(v) = c[1].parse::<u8>() {
            return Some(v);
        }
    }
    None
}

fn parse_combined_sample_rate(lower: &str) -> Option<u32> {
    let c = COMBINED_RE.captures(lower)?;
    let khz = parse_decimal(&c[2])?;
    Some((khz * 1000.0).round() as u32)
}

fn parse_sample_rate(lower: &str, codec: Codec) -> Option<u32> {
    // Explicit "96 kHz" / "44.1 kHz".
    for c in KHZ_RE.captures_iter(lower) {
        if let Some(khz) = parse_decimal(&c[1]) {
            let hz = (khz * 1000.0).round() as u32;
            if (8_000..=384_000).contains(&hz) {
                return Some(hz);
            }
        }
    }
    // Explicit "96000 Hz".
    for c in HZ_RE.captures_iter(lower) {
        if let Ok(hz) = c[1].parse::<u32>() {
            if (8_000..=384_000).contains(&hz) {
                return Some(hz);
            }
        }
    }
    // Combined "24/96" / "24-96" / "16/44.1".
    if let Some(hz) = parse_combined_sample_rate(lower) {
        return Some(hz);
    }
    // Bare short form "96k" only for lossless codecs (for lossy it means kbps).
    if codec.is_lossless() {
        for c in BARE_SR_K_RE.captures_iter(lower) {
            if let Some(khz) = parse_decimal(&c[1]) {
                let hz = (khz * 1000.0).round() as u32;
                if (8_000..=384_000).contains(&hz) {
                    return Some(hz);
                }
            }
        }
    }
    None
}

fn parse_channels(lower: &str) -> Option<u8> {
    if SURROUND_RE.is_match(lower) {
        Some(6)
    } else if MONO_RE.is_match(lower) {
        Some(1)
    } else if STEREO_RE.is_match(lower) {
        Some(2)
    } else {
        None
    }
}

/// Extracts audio quality from a release name, stream title or file name.
pub fn parse_quality(text: &str) -> AudioQuality {
    let lower = text.to_ascii_lowercase();
    let codec = find_codec(&lower);
    let bitrate = parse_bitrate(&lower, codec);
    let bit_depth = parse_bit_depth(&lower);
    let sample_rate = parse_sample_rate(&lower, codec);
    let channels = parse_channels(&lower);
    let hires_hint = HIRES_HINT_RE.is_match(&lower);

    let mut quality = AudioQuality::build(codec, bitrate, bit_depth, sample_rate, channels);
    if hires_hint && codec.is_lossless() {
        quality = quality.with_hires_hint(true);
        quality.refresh_label();
    }
    quality
}

/// Parses several descriptions (most reliable first) and merges them.
///
/// The first source that identifies a codec wins; if none does, the fields
/// found across sources are combined so a bitrate mentioned in the title
/// still shows up.
pub fn parse_best_quality(sources: &[&str]) -> AudioQuality {
    let parsed: Vec<AudioQuality> = sources
        .iter()
        .filter(|s| !s.trim().is_empty())
        .map(|s| parse_quality(s))
        .collect();

    if let Some(known) = parsed.iter().find(|q| q.codec != Codec::Other) {
        return known.clone();
    }

    let mut merged = AudioQuality::unknown();
    for q in &parsed {
        merged.fill_from(q);
    }
    merged
}

// ---------------------------------------------------------------------------
// Filter
// ---------------------------------------------------------------------------

/// User configured quality filter. The default (all fields empty/false)
/// matches everything, including streams with unknown quality. As soon as any
/// constraint is active, a stream needs positive evidence to pass.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct QualityFilter {
    pub lossless_only: bool,
    pub hires_only: bool,
    /// Empty means any codec.
    pub allowed_codecs: Vec<Codec>,
    pub min_bitrate_kbps: Option<u32>,
    pub min_bit_depth: Option<u8>,
    pub min_sample_rate_hz: Option<u32>,
}

impl Default for QualityFilter {
    fn default() -> Self {
        Self {
            lossless_only: false,
            hires_only: false,
            allowed_codecs: Vec::new(),
            min_bitrate_kbps: None,
            min_bit_depth: None,
            min_sample_rate_hz: None,
        }
    }
}

impl QualityFilter {
    pub fn is_active(&self) -> bool {
        self.lossless_only
            || self.hires_only
            || !self.allowed_codecs.is_empty()
            || self.min_bitrate_kbps.is_some()
            || self.min_bit_depth.is_some()
            || self.min_sample_rate_hz.is_some()
    }

    pub fn matches(&self, q: &AudioQuality) -> bool {
        if !self.is_active() {
            return true;
        }
        if self.lossless_only && !q.lossless {
            return false;
        }
        if self.hires_only && !q.hires {
            return false;
        }
        if !self.allowed_codecs.is_empty() {
            if q.codec == Codec::Other || !self.allowed_codecs.contains(&q.codec) {
                return false;
            }
        }
        if let Some(min) = self.min_bitrate_kbps {
            if !q.lossless {
                match q.bitrate_kbps {
                    Some(b) if b >= min => {}
                    _ => return false,
                }
            }
        }
        if let Some(min) = self.min_bit_depth {
            match q.bit_depth {
                Some(v) if v >= min => {}
                _ => return false,
            }
        }
        if let Some(min) = self.min_sample_rate_hz {
            match q.sample_rate_hz {
                Some(v) if v >= min => {}
                _ => return false,
            }
        }
        true
    }

    /// Short human readable description used in badges and tooltips.
    pub fn describe(&self) -> String {
        if !self.is_active() {
            return "Qualquer qualidade".to_string();
        }
        let mut parts: Vec<String> = Vec::new();
        if self.hires_only {
            parts.push("Hi-Res".to_string());
        }
        if self.lossless_only {
            parts.push("Lossless".to_string());
        }
        if !self.allowed_codecs.is_empty() {
            let names: Vec<&str> = self.allowed_codecs.iter().map(|c| c.label()).collect();
            parts.push(names.join("/"));
        }
        if let Some(min) = self.min_bitrate_kbps {
            parts.push(format!("≥ {min} kbps"));
        }
        if let Some(min) = self.min_bit_depth {
            parts.push(format!("≥ {min}-bit"));
        }
        if let Some(min) = self.min_sample_rate_hz {
            parts.push(format!("≥ {}", format_sample_rate(min)));
        }
        parts.join(" · ")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn flac_hires_from_release_name() {
        let q = parse_quality("Artist - Album (2024) [FLAC 24bit/96kHz] [WEB]");
        assert_eq!(q.codec, Codec::Flac);
        assert!(q.lossless);
        assert!(q.hires);
        assert_eq!(q.bit_depth, Some(24));
        assert_eq!(q.sample_rate_hz, Some(96_000));
        assert_eq!(q.bitrate_kbps, None);
        assert_eq!(q.label, "FLAC 24-bit/96 kHz");
    }

    #[test]
    fn flac_cd_quality_from_combined_notation() {
        let q = parse_quality("Artist - Album [FLAC 16-44.1] [CD]");
        assert_eq!(q.codec, Codec::Flac);
        assert!(!q.hires);
        assert_eq!(q.bit_depth, Some(16));
        assert_eq!(q.sample_rate_hz, Some(44_100));
        assert_eq!(q.label, "FLAC 16-bit/44.1 kHz");
    }

    #[test]
    fn flac_from_extension_only() {
        let q = parse_quality("01 - First Song.flac");
        assert_eq!(q.codec, Codec::Flac);
        assert!(q.lossless);
        assert!(!q.hires);
        assert_eq!(q.bit_depth, None);
        assert_eq!(q.sample_rate_hz, None);
        assert_eq!(q.label, "FLAC");
    }

    #[test]
    fn flac_96k_short_form_is_sample_rate_not_bitrate() {
        let q = parse_quality("Album [FLAC 24bit 96k]");
        assert_eq!(q.codec, Codec::Flac);
        assert_eq!(q.sample_rate_hz, Some(96_000));
        assert_eq!(q.bitrate_kbps, None);
        assert!(q.hires);
    }

    #[test]
    fn flac_24_192_notation() {
        let q = parse_quality("Album [FLAC] [24/192]");
        assert_eq!(q.bit_depth, Some(24));
        assert_eq!(q.sample_rate_hz, Some(192_000));
        assert!(q.hires);
        assert_eq!(q.label, "FLAC 24-bit/192 kHz");
    }

    #[test]
    fn mp3_320_explicit() {
        let q = parse_quality("Artist - Album [MP3 320 kbps]");
        assert_eq!(q.codec, Codec::Mp3);
        assert!(!q.lossless);
        assert!(!q.hires);
        assert_eq!(q.bitrate_kbps, Some(320));
        assert_eq!(q.label, "MP3 320 kbps");
    }

    #[test]
    fn mp3_bare_bracket_bitrate() {
        let q = parse_quality("Artist - Album [320]");
        assert_eq!(q.codec, Codec::Other);
        assert_eq!(q.bitrate_kbps, Some(320));
        let q = parse_quality("Artist - Album [320] MP3");
        assert_eq!(q.codec, Codec::Mp3);
        assert_eq!(q.bitrate_kbps, Some(320));
    }

    #[test]
    fn mp3_vbr_preset() {
        let q = parse_quality("Artist - Album (V0) MP3");
        assert_eq!(q.codec, Codec::Mp3);
        assert_eq!(q.bitrate_kbps, Some(245));
        assert_eq!(q.label, "MP3 245 kbps");
    }

    #[test]
    fn mp3_short_form() {
        let q = parse_quality("Artist - Album [MP3 192k]");
        assert_eq!(q.codec, Codec::Mp3);
        assert_eq!(q.bitrate_kbps, Some(192));
        assert_eq!(q.sample_rate_hz, None);
    }

    #[test]
    fn mp3_does_not_treat_khz_as_bitrate() {
        let q = parse_quality("Artist - Album [MP3 320kbps 44.1kHz]");
        assert_eq!(q.bitrate_kbps, Some(320));
        assert_eq!(q.sample_rate_hz, Some(44_100));
    }

    #[test]
    fn aac_in_m4a_container() {
        let q = parse_quality("Album [M4A 256]");
        assert_eq!(q.codec, Codec::Aac);
        assert_eq!(q.bitrate_kbps, Some(256));
        let q = parse_quality("Artist - Song.m4a");
        assert_eq!(q.codec, Codec::Aac);
    }

    #[test]
    fn alac_token_wins_over_m4a_container() {
        let q = parse_quality("Artist - Album [ALAC] 16bit/44.1kHz");
        assert_eq!(q.codec, Codec::Alac);
        assert!(q.lossless);
        assert_eq!(q.bit_depth, Some(16));
        assert_eq!(q.sample_rate_hz, Some(44_100));
        let q = parse_quality("Album ALAC.m4a");
        assert_eq!(q.codec, Codec::Alac);
    }

    #[test]
    fn wav_and_aiff() {
        let q = parse_quality("Album [WAV 16bit 44.1kHz]");
        assert_eq!(q.codec, Codec::Wav);
        assert!(q.lossless);
        assert_eq!(q.bit_depth, Some(16));
        assert_eq!(q.sample_rate_hz, Some(44_100));
        let q = parse_quality("Album [AIFF 24-96]");
        assert_eq!(q.codec, Codec::Aiff);
        assert!(q.hires);
    }

    #[test]
    fn dsd_is_hires_lossless() {
        let q = parse_quality("Album [DSD128]");
        assert_eq!(q.codec, Codec::Dsd);
        assert!(q.lossless);
        assert!(q.hires);
        assert_eq!(q.label, "DSD");
        let q = parse_quality("Album [DSF]");
        assert_eq!(q.codec, Codec::Dsd);
    }

    #[test]
    fn ogg_and_opus() {
        let q = parse_quality("Album [OGG Vorbis 192kbps]");
        assert_eq!(q.codec, Codec::Ogg);
        assert_eq!(q.bitrate_kbps, Some(192));
        let q = parse_quality("Album [Opus 160 kbps]");
        assert_eq!(q.codec, Codec::Opus);
        assert_eq!(q.bitrate_kbps, Some(160));
    }

    #[test]
    fn hires_hint_requires_lossless() {
        let q = parse_quality("Album [Hi-Res] [FLAC]");
        assert!(q.hires);
        assert_eq!(q.label, "FLAC");
        let q = parse_quality("Album [Hi-Res] [MP3 320]");
        assert!(!q.hires);
    }

    #[test]
    fn unknown_quality() {
        let q = parse_quality("Artist - Album (2024) WEB");
        assert_eq!(q.codec, Codec::Other);
        assert!(!q.lossless);
        assert!(!q.hires);
        assert_eq!(q.label, "Qualidade não identificada");
    }

    #[test]
    fn earliest_codec_token_wins() {
        let q = parse_quality("Album [FLAC] [MP3 320]");
        assert_eq!(q.codec, Codec::Flac);
        assert_eq!(q.bitrate_kbps, None);
        let q = parse_quality("Album MP3 320 + FLAC");
        assert_eq!(q.codec, Codec::Mp3);
        assert_eq!(q.bitrate_kbps, Some(320));
    }

    #[test]
    fn year_is_not_bitrate() {
        let q = parse_quality("Artist - Album (1999) [MP3]");
        assert_eq!(q.codec, Codec::Mp3);
        assert_eq!(q.bitrate_kbps, None);
        let q = parse_quality("Artist - Album (2024) [FLAC 24bit/48kHz]");
        assert_eq!(q.bitrate_kbps, None);
        assert_eq!(q.sample_rate_hz, Some(48_000));
    }

    #[test]
    fn sample_rate_formatting() {
        assert_eq!(format_sample_rate(44_100), "44.1 kHz");
        assert_eq!(format_sample_rate(48_000), "48 kHz");
        assert_eq!(format_sample_rate(88_200), "88.2 kHz");
        assert_eq!(format_sample_rate(176_400), "176.4 kHz");
        assert_eq!(format_sample_rate(96_000), "96 kHz");
    }

    #[test]
    fn parse_best_uses_filename_first() {
        let q = parse_best_quality(&[
            "01 - Song.flac",
            "Artist - Album [FLAC 24bit/96kHz]",
            "",
        ]);
        assert_eq!(q.codec, Codec::Flac);
        assert_eq!(q.label, "FLAC");
    }

    #[test]
    fn parse_best_ignores_codec_less_sources_before_known_codec() {
        // The first source that identifies a codec wins; a codec-less source
        // listed before it does not leak its fields into the result.
        let q = parse_best_quality(&["Artist - Album [320]", "MP3 256 kbps"]);
        assert_eq!(q.codec, Codec::Mp3);
        assert_eq!(q.bitrate_kbps, Some(256));
    }

    #[test]
    fn parse_best_merges_when_no_source_has_codec() {
        let q = parse_best_quality(&["[320 kbps]", "Sem codec"]);
        assert_eq!(q.codec, Codec::Other);
        assert_eq!(q.bitrate_kbps, Some(320));
    }

    #[test]
    fn filter_default_matches_everything() {
        let f = QualityFilter::default();
        assert!(!f.is_active());
        assert!(f.matches(&AudioQuality::unknown()));
        assert!(f.matches(&parse_quality("Album [MP3 128]")));
        assert!(f.matches(&parse_quality("Album [FLAC 24-96]")));
    }

    #[test]
    fn filter_lossless_only() {
        let f = QualityFilter {
            lossless_only: true,
            ..Default::default()
        };
        assert!(f.matches(&parse_quality("Album [FLAC]")));
        assert!(f.matches(&parse_quality("Album [FLAC 24-96]")));
        assert!(f.matches(&parse_quality("Album [WAV]")));
        assert!(f.matches(&parse_quality("Album [ALAC]")));
        assert!(!f.matches(&parse_quality("Album [MP3 320]")));
        assert!(!f.matches(&parse_quality("Album [AAC 256]")));
        assert!(!f.matches(&AudioQuality::unknown()));
        assert_eq!(f.describe(), "Lossless");
    }

    #[test]
    fn filter_hires_only() {
        let f = QualityFilter {
            hires_only: true,
            ..Default::default()
        };
        assert!(f.matches(&parse_quality("Album [FLAC 24bit/96kHz]")));
        assert!(f.matches(&parse_quality("Album [FLAC 24/44.1]")));
        assert!(f.matches(&parse_quality("Album [FLAC 16/96]")));
        assert!(f.matches(&parse_quality("Album [DSD64]")));
        assert!(!f.matches(&parse_quality("Album [FLAC 16bit/44.1kHz]")));
        assert!(!f.matches(&parse_quality("Album [FLAC]")));
        assert!(!f.matches(&parse_quality("Album [MP3 320]")));
    }

    #[test]
    fn filter_min_bitrate_accepts_lossless_without_bitrate() {
        let f = QualityFilter {
            min_bitrate_kbps: Some(256),
            ..Default::default()
        };
        assert!(f.matches(&parse_quality("Album [FLAC]")));
        assert!(f.matches(&parse_quality("Album [FLAC 16-44.1]")));
        assert!(f.matches(&parse_quality("Album [MP3 320]")));
        assert!(f.matches(&parse_quality("Album [AAC 256 kbps]")));
        assert!(!f.matches(&parse_quality("Album [MP3 128]")));
        assert!(!f.matches(&parse_quality("Album [MP3]")));
        assert!(!f.matches(&AudioQuality::unknown()));
        assert_eq!(f.describe(), "≥ 256 kbps");
    }

    #[test]
    fn filter_codecs_whitelist() {
        let f = QualityFilter {
            allowed_codecs: vec![Codec::Flac, Codec::Mp3],
            ..Default::default()
        };
        assert!(f.matches(&parse_quality("Album [FLAC]")));
        assert!(f.matches(&parse_quality("Album [MP3 128]")));
        assert!(!f.matches(&parse_quality("Album [WAV]")));
        assert!(!f.matches(&parse_quality("Album [AAC 256]")));
        assert!(!f.matches(&parse_quality("Album 2024 WEB")));
        assert_eq!(f.describe(), "FLAC/MP3");
    }

    #[test]
    fn filter_bit_depth_and_sample_rate() {
        let f = QualityFilter {
            min_bit_depth: Some(24),
            ..Default::default()
        };
        assert!(f.matches(&parse_quality("Album [FLAC 24bit]")));
        assert!(!f.matches(&parse_quality("Album [FLAC 16bit]")));
        assert!(!f.matches(&parse_quality("Album [FLAC]")));
        assert!(!f.matches(&parse_quality("Album [MP3 320]")));

        let f = QualityFilter {
            min_sample_rate_hz: Some(96_000),
            ..Default::default()
        };
        assert!(f.matches(&parse_quality("Album [FLAC 24bit/96kHz]")));
        assert!(!f.matches(&parse_quality("Album [FLAC 16bit/44.1kHz]")));
        assert!(!f.matches(&parse_quality("Album [MP3 320]")));
        assert!(!f.matches(&parse_quality("Album [FLAC]")));
    }

    #[test]
    fn filter_combined_constraints() {
        let f = QualityFilter {
            lossless_only: true,
            hires_only: true,
            allowed_codecs: vec![Codec::Flac, Codec::Alac],
            min_bit_depth: Some(24),
            min_sample_rate_hz: Some(96_000),
            ..Default::default()
        };
        assert!(f.matches(&parse_quality("Album [FLAC 24bit/96kHz]")));
        assert!(!f.matches(&parse_quality("Album [FLAC 24bit/48kHz]")));
        assert!(!f.matches(&parse_quality("Album [FLAC 16bit/96kHz]")));
        assert!(!f.matches(&parse_quality("Album [WAV 24bit/96kHz]")));
        assert!(!f.matches(&parse_quality("Album [DSD64]")));
        assert_eq!(f.describe(), "Hi-Res · Lossless · FLAC/ALAC · ≥ 24-bit · ≥ 96 kHz");
    }

    #[test]
    fn filter_serde_roundtrip() {
        let f = QualityFilter {
            lossless_only: true,
            min_bitrate_kbps: Some(256),
            allowed_codecs: vec![Codec::Flac],
            ..Default::default()
        };
        let json = serde_json::to_string(&f).unwrap();
        let back: QualityFilter = serde_json::from_str(&json).unwrap();
        assert_eq!(f, back);
        // Unknown fields are ignored and missing fields use defaults.
        let partial: QualityFilter =
            serde_json::from_str(r#"{"losslessOnly":true,"unknown":1}"#).unwrap();
        assert!(partial.lossless_only);
        assert_eq!(partial.min_bitrate_kbps, None);
    }

    #[test]
    fn audio_file_extension_detection() {
        assert!(is_audio_file_name("01 - Track.FLAC"));
        assert!(is_audio_file_name("folder/02. Song.mp3"));
        assert!(is_audio_file_name("disc1/03.ogg"));
        assert!(!is_audio_file_name("cover.jpg"));
        assert!(!is_audio_file_name("README.txt"));
        assert!(!is_audio_file_name("noextension"));
    }
}
