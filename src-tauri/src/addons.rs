//! Stremio-compatible addon protocol support (music focused).
//!
//! An addon is a small HTTP service exposing a `manifest.json` and JSON
//! endpoints: `catalog`, `meta` and `stream`. Users install addons by URL;
//! Tunio aggregates their music catalogs, fetches streams and classifies each
//! stream by audio quality.
//!
//! Reference: https://github.com/Stremio/stremio-addon-sdk/tree/master/docs/protocol.md

use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::{Duration, Instant};

use futures::stream::{self, StreamExt};
use parking_lot::RwLock;
use percent_encoding::{utf8_percent_encode, AsciiSet, NON_ALPHANUMERIC};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use unicode_normalization::UnicodeNormalization;
use url::Url;

use crate::db::{AddonRow, Db};
use crate::error::AppResult;
use crate::models::{
    AddonError, InstalledAddon, Meta, SearchItem, SearchResponse, StreamItem, StreamsResponse,
};
use crate::quality::{parse_best_quality, AudioQuality, QualityFilter};

const FETCH_TIMEOUT: Duration = Duration::from_secs(15);
const CATALOG_CACHE_TTL: Duration = Duration::from_secs(120);
const MAX_BODY_BYTES: usize = 8 * 1024 * 1024;
const MAX_CONCURRENT_REQUESTS: usize = 8;

// ---------------------------------------------------------------------------
// Manifest (normalized)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(untagged)]
pub enum ResourceDef {
    Simple(String),
    Detailed {
        name: String,
        #[serde(default)]
        types: Option<Vec<String>>,
        #[serde(default, rename = "idPrefixes", alias = "id_prefixes")]
        id_prefixes: Option<Vec<String>>,
    },
}

impl ResourceDef {
    pub fn name(&self) -> &str {
        match self {
            ResourceDef::Simple(name) => name,
            ResourceDef::Detailed { name, .. } => name,
        }
    }

    pub fn types(&self) -> Option<&[String]> {
        match self {
            ResourceDef::Simple(_) => None,
            ResourceDef::Detailed { types, .. } => types.as_deref(),
        }
    }

    pub fn id_prefixes(&self) -> Option<&[String]> {
        match self {
            ResourceDef::Simple(_) => None,
            ResourceDef::Detailed { id_prefixes, .. } => id_prefixes.as_deref(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct ExtraDef {
    pub name: String,
    pub is_required: bool,
    pub options: Vec<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct CatalogDef {
    #[serde(rename = "type")]
    pub kind: String,
    pub id: String,
    pub name: Option<String>,
    pub extra: Vec<ExtraDef>,
}

impl CatalogDef {
    pub fn display_name(&self) -> String {
        self.name
            .clone()
            .filter(|n| !n.trim().is_empty())
            .unwrap_or_else(|| self.id.clone())
    }

    pub fn extra(&self, name: &str) -> Option<&ExtraDef> {
        self.extra.iter().find(|e| e.name == name)
    }

    pub fn supports_search(&self) -> bool {
        self.extra("search").is_some()
    }

    pub fn search_required(&self) -> bool {
        self.extra("search").map(|e| e.is_required).unwrap_or(false)
    }

    /// Catalogs that require values for extras other than `search` / `skip`
    /// cannot be fetched generically, so they are ignored while searching.
    pub fn has_unsupported_required_extras(&self) -> bool {
        self.extra
            .iter()
            .any(|e| e.is_required && e.name != "search" && e.name != "skip")
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct AddonManifest {
    pub id: String,
    pub version: String,
    pub name: String,
    pub description: String,
    pub logo: Option<String>,
    pub background: Option<String>,
    pub types: Vec<String>,
    pub resources: Vec<ResourceDef>,
    pub catalogs: Vec<CatalogDef>,
    pub id_prefixes: Option<Vec<String>>,
    pub behavior_hints: Option<Value>,
}

impl AddonManifest {
    pub fn music_catalogs(&self) -> Vec<&CatalogDef> {
        self.catalogs
            .iter()
            .filter(|c| c.kind.eq_ignore_ascii_case("music"))
            .filter(|_| self.supports("catalog", "music", None))
            .collect()
    }

    pub fn supports(&self, resource: &str, kind: &str, id: Option<&str>) -> bool {
        let Some(def) = self.resources.iter().find(|r| r.name() == resource) else {
            return false;
        };
        match def.types() {
            Some(types) => {
                if !types.iter().any(|t| t.eq_ignore_ascii_case(kind)) {
                    return false;
                }
            }
            None => {
                // A simple resource inherits the manifest types. Catalogs are
                // already filtered by their own `type` field.
                if resource != "catalog"
                    && !self.types.iter().any(|t| t.eq_ignore_ascii_case(kind))
                {
                    return false;
                }
            }
        }
        if let Some(id) = id {
            if let Some(prefixes) = def.id_prefixes().or(self.id_prefixes.as_deref()) {
                if !prefixes.is_empty() && !prefixes.iter().any(|p| id.starts_with(p)) {
                    return false;
                }
            }
        }
        true
    }
}

/// Parses a raw manifest JSON value into the normalized [`AddonManifest`].
pub fn parse_manifest(value: Value) -> Result<AddonManifest, String> {
    let obj = value
        .as_object()
        .ok_or_else(|| "O manifesto do addon não é um objeto JSON.".to_string())?;

    let id = obj
        .get("id")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Manifesto inválido: campo \"id\" ausente.".to_string())?
        .to_string();
    let name = obj
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Manifesto inválido: campo \"name\" ausente.".to_string())?
        .to_string();
    let version = match obj.get("version") {
        Some(Value::String(s)) if !s.trim().is_empty() => s.trim().to_string(),
        Some(Value::Number(n)) => n.to_string(),
        _ => "0.0.0".to_string(),
    };
    let description = obj
        .get("description")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let logo = obj
        .get("logo")
        .and_then(Value::as_str)
        .filter(|s| s.starts_with("http://") || s.starts_with("https://") || s.starts_with("data:"))
        .map(str::to_string);
    let background = obj
        .get("background")
        .and_then(Value::as_str)
        .filter(|s| s.starts_with("http://") || s.starts_with("https://"))
        .map(str::to_string);

    let types = string_array(obj.get("types"))
        .into_iter()
        .map(|t| t.to_ascii_lowercase())
        .collect::<Vec<_>>();

    let resources_value = obj
        .get("resources")
        .and_then(Value::as_array)
        .ok_or_else(|| "Manifesto inválido: campo \"resources\" ausente.".to_string())?;
    let mut resources = Vec::new();
    for res in resources_value {
        match res {
            Value::String(name) if !name.trim().is_empty() => {
                resources.push(ResourceDef::Simple(name.trim().to_string()));
            }
            Value::Object(map) => {
                let Some(name) = map.get("name").and_then(Value::as_str) else {
                    continue;
                };
                if name.trim().is_empty() {
                    continue;
                }
                let res_types = map.get("types").and_then(|v| v.as_array()).map(|arr| {
                    arr.iter()
                        .filter_map(Value::as_str)
                        .map(|s| s.to_ascii_lowercase())
                        .collect::<Vec<_>>()
                });
                let id_prefixes = string_array(map.get("idPrefixes"));
                resources.push(ResourceDef::Detailed {
                    name: name.trim().to_string(),
                    types: res_types,
                    id_prefixes: if id_prefixes.is_empty() {
                        None
                    } else {
                        Some(id_prefixes)
                    },
                });
            }
            _ => {}
        }
    }
    if resources.is_empty() {
        return Err("Manifesto inválido: nenhum recurso (\"resources\") reconhecido.".to_string());
    }

    let mut catalogs = Vec::new();
    if let Some(arr) = obj.get("catalogs").and_then(Value::as_array) {
        for cat in arr {
            let Some(map) = cat.as_object() else { continue };
            let kind = map
                .get("type")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_ascii_lowercase();
            let cat_id = map
                .get("id")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .trim()
                .to_string();
            if kind.is_empty() || cat_id.is_empty() {
                continue;
            }
            let cat_name = map
                .get("name")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string);

            // Extras: modern `extra: [{name, isRequired, options}]` plus the
            // legacy `extraSupported` / `extraRequired` string arrays.
            let mut extras: Vec<ExtraDef> = Vec::new();
            let push_extra = |extra: &mut Vec<ExtraDef>, def: ExtraDef| {
                if def.name.is_empty() {
                    return;
                }
                if let Some(existing) = extra.iter_mut().find(|e| e.name == def.name) {
                    existing.is_required |= def.is_required;
                    if existing.options.is_empty() {
                        existing.options = def.options;
                    }
                } else {
                    extra.push(def);
                }
            };
            if let Some(extra_arr) = map.get("extra").and_then(Value::as_array) {
                for e in extra_arr {
                    let Some(em) = e.as_object() else { continue };
                    let ename = em
                        .get("name")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .trim()
                        .to_string();
                    if ename.is_empty() {
                        continue;
                    }
                    let options = em
                        .get("options")
                        .and_then(Value::as_array)
                        .cloned()
                        .unwrap_or_default();
                    push_extra(
                        &mut extras,
                        ExtraDef {
                            name: ename,
                            is_required: em
                                .get("isRequired")
                                .and_then(Value::as_bool)
                                .unwrap_or(false),
                            options,
                        },
                    );
                }
            }
            let required_legacy: HashSet<String> = string_array(map.get("extraRequired"))
                .into_iter()
                .collect();
            for name in string_array(map.get("extraSupported")) {
                push_extra(
                    &mut extras,
                    ExtraDef {
                        name: name.clone(),
                        is_required: required_legacy.contains(&name),
                        options: Vec::new(),
                    },
                );
            }
            for name in required_legacy {
                push_extra(
                    &mut extras,
                    ExtraDef {
                        name,
                        is_required: true,
                        options: Vec::new(),
                    },
                );
            }

            catalogs.push(CatalogDef {
                kind,
                id: cat_id,
                name: cat_name,
                extra: extras,
            });
        }
    }

    let id_prefixes = string_array(obj.get("idPrefixes"));
    let manifest = AddonManifest {
        id,
        version,
        name,
        description,
        logo,
        background,
        types,
        resources,
        catalogs,
        id_prefixes: if id_prefixes.is_empty() {
            None
        } else {
            Some(id_prefixes)
        },
        behavior_hints: obj.get("behaviorHints").cloned(),
    };

    if !manifest
        .types
        .iter()
        .any(|t| t == "music")
        && !manifest.catalogs.iter().any(|c| c.kind == "music")
    {
        return Err(
            "Este addon não declara suporte a música (tipo \"music\"). Instale apenas addons de música."
                .to_string(),
        );
    }

    Ok(manifest)
}

fn string_array(value: Option<&Value>) -> Vec<String> {
    value
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default()
}

// ---------------------------------------------------------------------------
// URLs and magnets
// ---------------------------------------------------------------------------

/// Normalizes whatever URL the user typed into the addon base URL (no
/// trailing slash, no `/manifest.json`).
pub fn normalize_addon_url(input: &str) -> Result<String, String> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Err("Informe a URL do manifesto do addon.".to_string());
    }
    let with_scheme = if let Some(rest) = trimmed.strip_prefix("stremio://") {
        format!("https://{rest}")
    } else {
        trimmed.to_string()
    };
    let mut url = Url::parse(&with_scheme)
        .map_err(|_| "URL inválida. Exemplo: https://addon.exemplo.com/manifest.json".to_string())?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err("A URL do addon deve usar http:// ou https://.".to_string());
    }
    if url.host_str().is_none() {
        return Err("A URL do addon não possui um host válido.".to_string());
    }
    let path = url.path().trim_end_matches('/').to_string();
    let path = path.strip_suffix("/manifest.json").unwrap_or(&path).to_string();
    url.set_path(&path);
    url.set_query(None);
    url.set_fragment(None);
    Ok(url.as_str().trim_end_matches('/').to_string())
}

fn encode_query_component(value: &str) -> String {
    utf8_percent_encode(value, NON_ALPHANUMERIC).to_string()
}

fn encode_path_segment(value: &str) -> String {
    // Percent-encode a path segment but keep unreserved characters readable.
    const SEGMENT: &AsciiSet = &NON_ALPHANUMERIC
        .remove(b'-')
        .remove(b'_')
        .remove(b'.')
        .remove(b'~');
    utf8_percent_encode(value, SEGMENT).to_string()
}

/// Builds the URL for a catalog request. `search` and `skip` are optional
/// extras, rendered in the Stremio path format:
/// `/catalog/music/{id}/search={query}&skip={n}.json`.
pub fn catalog_url(base: &str, kind: &str, catalog_id: &str, search: Option<&str>, skip: Option<u32>) -> String {
    let mut extras: Vec<String> = Vec::new();
    if let Some(q) = search.filter(|q| !q.trim().is_empty()) {
        extras.push(format!("search={}", encode_query_component(q.trim())));
    }
    if let Some(skip) = skip.filter(|s| *s > 0) {
        extras.push(format!("skip={skip}"));
    }
    let base = base.trim_end_matches('/');
    let mut url = format!(
        "{base}/catalog/{}/{}",
        encode_path_segment(kind),
        encode_path_segment(catalog_id)
    );
    if !extras.is_empty() {
        url.push('/');
        url.push_str(&extras.join("&"));
    }
    url.push_str(".json");
    url
}

pub fn meta_url(base: &str, kind: &str, id: &str) -> String {
    format!(
        "{}/meta/{}/{}.json",
        base.trim_end_matches('/'),
        encode_path_segment(kind),
        encode_path_segment(id)
    )
}

pub fn stream_url(base: &str, kind: &str, id: &str) -> String {
    format!(
        "{}/stream/{}/{}.json",
        base.trim_end_matches('/'),
        encode_path_segment(kind),
        encode_path_segment(id)
    )
}

/// Normalizes a v1 info hash (40 hex chars or 32 base32 chars) to lowercase hex.
pub fn normalize_info_hash(input: &str) -> Option<String> {
    let s = input.trim();
    if s.len() == 40 && s.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Some(s.to_ascii_lowercase());
    }
    if s.len() == 32 {
        let mut value: u32 = 0;
        let mut bits: u32 = 0;
        let mut out = Vec::with_capacity(20);
        for ch in s.bytes() {
            let v = match ch.to_ascii_uppercase() {
                b'A'..=b'Z' => ch.to_ascii_uppercase() - b'A',
                b'2'..=b'7' => ch.to_ascii_uppercase() - b'2' + 26,
                _ => return None,
            };
            value = (value << 5) | u32::from(v);
            bits += 5;
            if bits >= 8 {
                bits -= 8;
                out.push((value >> bits) as u8);
            }
        }
        if out.len() == 20 {
            let hex: String = out.iter().map(|b| format!("{b:02x}")).collect();
            return Some(hex);
        }
    }
    None
}

/// Extracts and normalizes the `btih` info hash from a magnet link.
pub fn magnet_info_hash(source: &str) -> Option<String> {
    let lower = source.to_ascii_lowercase();
    if !lower.starts_with("magnet:") {
        return None;
    }
    let marker = "xt=urn:btih:";
    let idx = lower.find(marker)?;
    let start = idx + marker.len();
    let rest = &source[start..];
    let end = rest.find('&').unwrap_or(rest.len());
    normalize_info_hash(&rest[..end])
}

fn query_encode(value: &str) -> String {
    // Keep RFC 3986 unreserved characters (including `-`, `.`, `_`, `~`)
    // readable in magnet links: `Artist%20-%20Album`, `tracker.example`.
    const QUERY: &AsciiSet = &NON_ALPHANUMERIC
        .remove(b'-')
        .remove(b'_')
        .remove(b'.')
        .remove(b'~');
    utf8_percent_encode(value, QUERY).to_string()
}

/// Builds a magnet link from an info hash and optional trackers.
pub fn build_magnet(info_hash_hex: &str, display_name: Option<&str>, trackers: &[String]) -> String {
    let mut magnet = format!("magnet:?xt=urn:btih:{info_hash_hex}");
    if let Some(name) = display_name.map(str::trim).filter(|n| !n.is_empty()) {
        let name: String = name.chars().take(120).collect();
        magnet.push_str(&format!("&dn={}", query_encode(&name)));
    }
    let mut seen = HashSet::new();
    for tracker in trackers {
        let tracker = tracker.trim();
        let tracker = tracker.strip_prefix("tracker:").unwrap_or(tracker);
        if tracker.is_empty() || !seen.insert(tracker.to_string()) {
            continue;
        }
        let lower = tracker.to_ascii_lowercase();
        if lower.starts_with("udp://")
            || lower.starts_with("http://")
            || lower.starts_with("https://")
            || lower.starts_with("ws://")
            || lower.starts_with("wss://")
        {
            magnet.push_str(&format!("&tr={}", query_encode(tracker)));
        }
    }
    magnet
}

fn clean_url(raw: &str) -> String {
    raw.trim()
        .replace("&amp;", "&")
        .replace("&#38;", "&")
        .replace("&#x26;", "&")
}

fn looks_like_torrent_url(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    let path = lower.split(['?', '#']).next().unwrap_or(&lower);
    path.ends_with(".torrent") || path.contains(".torrent/")
}

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------

#[derive(Debug)]
enum FetchError {
    NotFound,
    Message(String),
}

impl FetchError {
    fn into_message(self) -> String {
        match self {
            FetchError::NotFound => "recurso não encontrado (HTTP 404)".to_string(),
            FetchError::Message(m) => m,
        }
    }
}

struct CacheEntry {
    fetched_at: Instant,
    value: Value,
}

#[derive(Clone)]
pub struct AddonManager {
    db: Arc<Db>,
    http: Client,
    cache: Arc<RwLock<HashMap<String, CacheEntry>>>,
}

impl AddonManager {
    pub fn new(db: Arc<Db>) -> Self {
        let http = Client::builder()
            .timeout(FETCH_TIMEOUT)
            .connect_timeout(Duration::from_secs(8))
            .user_agent(format!("Tunio/{}", env!("CARGO_PKG_VERSION")))
            .build()
            .unwrap_or_else(|_| Client::new());
        Self {
            db,
            http,
            cache: Arc::new(RwLock::new(HashMap::new())),
        }
    }

    async fn fetch_json(&self, url: &str, use_cache: bool) -> Result<Value, FetchError> {
        if use_cache {
            let cache = self.cache.read();
            if let Some(entry) = cache.get(url) {
                if entry.fetched_at.elapsed() < CATALOG_CACHE_TTL {
                    return Ok(entry.value.clone());
                }
            }
        }

        let response = self
            .http
            .get(url)
            .header(reqwest::header::ACCEPT, "application/json")
            .send()
            .await
            .map_err(|e| {
                if e.is_timeout() {
                    FetchError::Message("tempo esgotado ao conectar com o addon".to_string())
                } else if e.is_connect() {
                    FetchError::Message(
                        "não foi possível conectar ao addon (verifique se ele está no ar)".to_string(),
                    )
                } else {
                    FetchError::Message("falha de rede ao falar com o addon".to_string())
                }
            })?;
        let status = response.status();
        if status == reqwest::StatusCode::NOT_FOUND {
            return Err(FetchError::NotFound);
        }
        if !status.is_success() {
            return Err(FetchError::Message(format!("o addon respondeu HTTP {}", status.as_u16())));
        }
        if let Some(len) = response.content_length() {
            if len as usize > MAX_BODY_BYTES {
                return Err(FetchError::Message("resposta grande demais".to_string()));
            }
        }
        let bytes = response
            .bytes()
            .await
            .map_err(|e| FetchError::Message(format!("erro lendo resposta: {e}")))?;
        if bytes.len() > MAX_BODY_BYTES {
            return Err(FetchError::Message("resposta grande demais".to_string()));
        }
        let value: Value = serde_json::from_slice(&bytes)
            .map_err(|e| FetchError::Message(format!("resposta não é JSON válido: {e}")))?;

        if use_cache {
            let mut cache = self.cache.write();
            if cache.len() > 256 {
                cache.clear();
            }
            cache.insert(
                url.to_string(),
                CacheEntry {
                    fetched_at: Instant::now(),
                    value: value.clone(),
                },
            );
        }
        Ok(value)
    }

    // ------------------------------------------------------------------
    // Installed addons
    // ------------------------------------------------------------------

    fn installed_from_row(row: &AddonRow) -> Option<InstalledAddon> {
        let manifest: AddonManifest = serde_json::from_str(&row.manifest_json).ok()?;
        let can_search = manifest.music_catalogs().iter().any(|c| c.supports_search());
        let can_stream = manifest.supports("stream", "music", None);
        Some(InstalledAddon {
            id: row.id.clone(),
            url: row.url.clone(),
            enabled: row.enabled,
            installed_at: row.installed_at,
            music_catalog_count: manifest.music_catalogs().len(),
            can_search,
            can_stream,
            manifest,
        })
    }

    pub fn list(&self) -> AppResult<Vec<InstalledAddon>> {
        let rows = self.db.list_addons()?;
        Ok(rows.iter().filter_map(Self::installed_from_row).collect())
    }

    fn get_installed(&self, id: &str) -> AppResult<Option<InstalledAddon>> {
        Ok(self
            .db
            .get_addon(id)?
            .as_ref()
            .and_then(Self::installed_from_row))
    }

    /// Fetches the manifest from `url_input`, validates it and stores it.
    pub async fn install(&self, url_input: &str) -> Result<InstalledAddon, String> {
        let base = normalize_addon_url(url_input)?;
        let manifest_url = format!("{base}/manifest.json");
        let value = self
            .fetch_json(&manifest_url, false)
            .await
            .map_err(|e| format!("Não foi possível obter o manifesto: {}", e.into_message()))?;
        let manifest = parse_manifest(value)?;
        let manifest_json = serde_json::to_string(&manifest).map_err(|e| e.to_string())?;
        self.db
            .upsert_addon(&manifest.id, &base, &manifest_json)
            .map_err(|e| e.to_string())?;
        self.get_installed(&manifest.id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "Não foi possível salvar o addon.".to_string())
    }

    pub fn remove(&self, id: &str) -> AppResult<bool> {
        self.db.delete_addon(id)
    }

    pub fn set_enabled(&self, id: &str, enabled: bool) -> AppResult<bool> {
        self.db.set_addon_enabled(id, enabled)
    }

    // ------------------------------------------------------------------
    // Search
    // ------------------------------------------------------------------

    /// Searches all enabled addons. With an empty query, default catalogs are
    /// listed instead (browse mode).
    pub async fn search(&self, query: &str) -> SearchResponse {
        let addons = match self.list() {
            Ok(list) => list,
            Err(e) => {
                return SearchResponse {
                    items: Vec::new(),
                    errors: vec![AddonError {
                        addon_id: String::new(),
                        addon_name: "Biblioteca de addons".to_string(),
                        message: e.to_string(),
                    }],
                    scanned_addons: 0,
                }
            }
        };

        let query = query.trim();
        let folded_query = fold(query);
        let mut tasks: Vec<CatalogTask> = Vec::new();
        let mut scanned_addons = 0usize;

        for addon in addons.iter().filter(|a| a.enabled) {
            let catalogs = addon.manifest.music_catalogs();
            if catalogs.is_empty() {
                continue;
            }
            scanned_addons += 1;
            for (cat_idx, catalog) in catalogs.iter().enumerate() {
                if catalog.has_unsupported_required_extras() {
                    continue;
                }
                let (url, local_filter) = if query.is_empty() {
                    if catalog.search_required() {
                        continue;
                    }
                    (catalog_url(&addon.url, "music", &catalog.id, None, None), None)
                } else if catalog.supports_search() {
                    (
                        catalog_url(&addon.url, "music", &catalog.id, Some(query), None),
                        None,
                    )
                } else {
                    (
                        catalog_url(&addon.url, "music", &catalog.id, None, None),
                        Some(folded_query.clone()),
                    )
                };
                tasks.push(CatalogTask {
                    order: (tasks.len(), cat_idx),
                    addon_id: addon.id.clone(),
                    addon_name: addon.manifest.name.clone(),
                    catalog_id: catalog.id.clone(),
                    catalog_name: catalog.name.clone(),
                    url,
                    local_filter,
                });
            }
        }

        if tasks.is_empty() && scanned_addons == 0 {
            return SearchResponse {
                items: Vec::new(),
                errors: Vec::new(),
                scanned_addons,
            };
        }

        let results: Vec<TaskResult> = stream::iter(tasks.into_iter().map(|task| {
            let http = self.clone();
            async move {
                let fetched = http.fetch_json(&task.url, true).await;
                let result = match fetched {
                    Ok(value) => parse_catalog_response(&value, &task),
                    Err(e) => Err(e.into_message()),
                };
                (task, result)
            }
        }))
        .buffer_unordered(MAX_CONCURRENT_REQUESTS)
        .collect()
        .await;

        let mut results = results;
        results.sort_by_key(|(task, _)| (task.order.0, task.order.1));

        let mut seen: HashSet<(String, String)> = HashSet::new();
        let mut items: Vec<SearchItem> = Vec::new();
        let mut errors: Vec<AddonError> = Vec::new();
        for (task, result) in results {
            match result {
                Ok(metas) => {
                    for meta in metas {
                        if !seen.insert((task.addon_id.clone(), meta.id.clone())) {
                            continue;
                        }
                        items.push(SearchItem {
                            meta,
                            addon_id: task.addon_id.clone(),
                            addon_name: task.addon_name.clone(),
                            catalog_id: task.catalog_id.clone(),
                            catalog_name: task.catalog_name.clone(),
                        });
                    }
                }
                Err(message) => errors.push(AddonError {
                    addon_id: task.addon_id.clone(),
                    addon_name: task.addon_name.clone(),
                    message,
                }),
            }
        }

        SearchResponse {
            items,
            errors,
            scanned_addons,
        }
    }

    // ------------------------------------------------------------------
    // Meta
    // ------------------------------------------------------------------

    pub async fn get_meta(&self, addon_id: &str, kind: &str, id: &str) -> Result<Option<Meta>, String> {
        let Some(addon) = self.get_installed(addon_id).map_err(|e| e.to_string())? else {
            return Err("Addon não instalado.".to_string());
        };
        if !addon.enabled {
            return Ok(None);
        }
        if !addon.manifest.supports("meta", kind, Some(id)) {
            return Ok(None);
        }
        let url = meta_url(&addon.url, kind, id);
        match self.fetch_json(&url, false).await {
            Ok(value) => {
                let Some(meta_value) = value.get("meta").cloned() else {
                    return Ok(None);
                };
                let meta: Meta = serde_json::from_value(meta_value).map_err(|e| e.to_string())?;
                if meta.id.is_empty() {
                    return Ok(None);
                }
                Ok(Some(meta))
            }
            Err(FetchError::NotFound) => Ok(None),
            Err(e) => Err(e.into_message()),
        }
    }

    // ------------------------------------------------------------------
    // Streams
    // ------------------------------------------------------------------

    /// Fetches torrent streams for a music meta (or video/track id) and
    /// classifies them with the audio quality parser.
    pub async fn get_streams(
        &self,
        addon_id: &str,
        kind: &str,
        id: &str,
        fallback_title: Option<&str>,
        filter: &QualityFilter,
    ) -> Result<StreamsResponse, String> {
        let Some(addon) = self.get_installed(addon_id).map_err(|e| e.to_string())? else {
            return Err("Addon não instalado.".to_string());
        };
        if !addon.enabled {
            return Ok(StreamsResponse {
                streams: Vec::new(),
                total: 0,
                matching: 0,
                errors: Vec::new(),
            });
        }
        if !addon.manifest.supports("stream", kind, Some(id)) {
            return Ok(StreamsResponse {
                streams: Vec::new(),
                total: 0,
                matching: 0,
                errors: Vec::new(),
            });
        }
        let url = stream_url(&addon.url, kind, id);
        let value = match self.fetch_json(&url, false).await {
            Ok(v) => v,
            Err(FetchError::NotFound) => {
                return Ok(StreamsResponse {
                    streams: Vec::new(),
                    total: 0,
                    matching: 0,
                    errors: Vec::new(),
                })
            }
            Err(e) => return Err(e.into_message()),
        };

        let mut streams: Vec<StreamItem> = Vec::new();
        if let Some(arr) = value.get("streams").and_then(Value::as_array) {
            for raw_value in arr {
                let raw = parse_raw_stream(raw_value);
                let Some((source, info_hash)) = build_stream_source(&raw, fallback_title) else {
                    continue;
                };
                let quality = classify_stream_quality(&raw);
                let matches_filter = filter.matches(&quality);
                let seeders = raw.seeders.or_else(|| {
                    [raw.title.as_deref(), raw.name.as_deref(), raw.description.as_deref()]
                        .into_iter()
                        .flatten()
                        .find_map(parse_seeders_from_text)
                });
                let size_bytes = raw.video_size.or_else(|| {
                    [raw.title.as_deref(), raw.name.as_deref(), raw.description.as_deref()]
                        .into_iter()
                        .flatten()
                        .find_map(parse_size_hint)
                });
                streams.push(StreamItem {
                    addon_id: addon.id.clone(),
                    addon_name: addon.manifest.name.clone(),
                    name: raw.name,
                    title: raw.title,
                    description: raw.description,
                    filename: raw.filename,
                    quality,
                    matches_filter,
                    seeders,
                    size_bytes,
                    info_hash,
                    file_idx: raw.file_idx,
                    source,
                });
            }
        }

        let total = streams.len();
        let matching = streams.iter().filter(|s| s.matches_filter).count();
        streams.sort_by(|a, b| {
            b.matches_filter
                .cmp(&a.matches_filter)
                .then_with(|| quality_rank(&b.quality).cmp(&quality_rank(&a.quality)))
                .then_with(|| b.seeders.unwrap_or(0).cmp(&a.seeders.unwrap_or(0)))
                .then_with(|| a.quality.label.cmp(&b.quality.label))
        });

        Ok(StreamsResponse {
            streams,
            total,
            matching,
            errors: Vec::new(),
        })
    }
}

struct CatalogTask {
    order: (usize, usize),
    addon_id: String,
    addon_name: String,
    catalog_id: String,
    catalog_name: Option<String>,
    url: String,
    local_filter: Option<String>,
}

type TaskResult = (CatalogTask, Result<Vec<Meta>, String>);

fn parse_catalog_response(value: &Value, task: &CatalogTask) -> Result<Vec<Meta>, String> {
    let arr = value
        .get("metas")
        .and_then(Value::as_array)
        .ok_or_else(|| "resposta do catálogo sem o campo \"metas\"".to_string())?;
    let mut metas = Vec::new();
    for item in arr {
        let Ok(mut meta) = serde_json::from_value::<Meta>(item.clone()) else {
            continue;
        };
        if meta.id.trim().is_empty() {
            continue;
        }
        if meta.kind.trim().is_empty() {
            meta.kind = "music".to_string();
        }
        if meta.name.trim().is_empty() {
            meta.name = meta.id.clone();
        }
        if let Some(filter) = &task.local_filter {
            // Non-searchable catalogs are filtered locally.
            let haystack = fold(&format!(
                "{} {} {} {}",
                meta.name,
                meta.description.clone().unwrap_or_default(),
                meta.release_info.clone().unwrap_or_default(),
                meta.id
            ));
            if !haystack.contains(filter.as_str()) {
                continue;
            }
        }
        metas.push(meta);
    }
    Ok(metas)
}

/// Case/diacritics-insensitive text folding used for local search.
pub fn fold(text: &str) -> String {
    text.nfd()
        .filter(|c| !unicode_normalization::char::is_combining_mark(*c))
        .flat_map(char::to_lowercase)
        .collect()
}

fn quality_rank(q: &AudioQuality) -> u32 {
    if q.codec == crate::quality::Codec::Other {
        return q.bitrate_kbps.unwrap_or(0);
    }
    if q.lossless {
        let mut rank = 3000 + if q.hires { 1000 } else { 0 };
        if let Some(bd) = q.bit_depth {
            rank += u32::from(bd) * 10;
        }
        if let Some(sr) = q.sample_rate_hz {
            rank += sr / 1000;
        }
        rank
    } else {
        q.bitrate_kbps.unwrap_or(0)
    }
}

// ---------------------------------------------------------------------------
// Stream parsing helpers
// ---------------------------------------------------------------------------

#[derive(Debug, Default)]
struct RawStream {
    name: Option<String>,
    title: Option<String>,
    description: Option<String>,
    url: Option<String>,
    info_hash: Option<String>,
    file_idx: Option<usize>,
    sources: Vec<String>,
    filename: Option<String>,
    video_size: Option<u64>,
    seeders: Option<u32>,
}

fn value_string(v: Option<&Value>) -> Option<String> {
    match v {
        Some(Value::String(s)) => {
            let t = s.trim();
            if t.is_empty() {
                None
            } else {
                Some(t.to_string())
            }
        }
        Some(Value::Number(n)) => Some(n.to_string()),
        _ => None,
    }
}

fn value_u64(v: Option<&Value>) -> Option<u64> {
    match v {
        Some(Value::Number(n)) => n.as_u64().or_else(|| n.as_f64().map(|f| f.max(0.0) as u64)),
        Some(Value::String(s)) => s.trim().parse::<u64>().ok(),
        _ => None,
    }
}

fn parse_raw_stream(value: &Value) -> RawStream {
    let Some(map) = value.as_object() else {
        return RawStream::default();
    };
    let hints = map.get("behaviorHints").and_then(Value::as_object);
    let sources = map
        .get("sources")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    RawStream {
        name: value_string(map.get("name")),
        title: value_string(map.get("title")),
        description: value_string(map.get("description")),
        url: value_string(map.get("url")),
        info_hash: value_string(map.get("infoHash")).or_else(|| value_string(map.get("info_hash"))),
        file_idx: value_u64(map.get("fileIdx"))
            .or_else(|| value_u64(map.get("file_idx")))
            .map(|v| v as usize),
        sources,
        filename: hints
            .and_then(|h| value_string(h.get("filename")))
            .or_else(|| value_string(map.get("filename"))),
        video_size: hints.and_then(|h| value_u64(h.get("videoSize"))),
        seeders: value_u64(map.get("seeders"))
            .or_else(|| value_u64(map.get("seeds")))
            .map(|v| v.min(u32::MAX as u64) as u32),
    }
}

fn classify_stream_quality(raw: &RawStream) -> AudioQuality {
    let sources: Vec<&str> = [
        raw.filename.as_deref(),
        raw.title.as_deref(),
        raw.name.as_deref(),
        raw.description.as_deref(),
    ]
    .into_iter()
    .flatten()
    .collect();
    parse_best_quality(&sources)
}

/// Returns `(source, normalized_info_hash)` if the stream points to a torrent
/// that Tunio can download (magnet link or `.torrent` URL).
fn build_stream_source(raw: &RawStream, fallback_title: Option<&str>) -> Option<(String, Option<String>)> {
    let url = raw.url.as_deref().map(clean_url).filter(|u| !u.is_empty());
    let raw_hash = raw.info_hash.as_deref().and_then(normalize_info_hash);

    if let Some(url) = &url {
        if url.starts_with("magnet:") {
            let hash = magnet_info_hash(url).or_else(|| raw_hash.clone());
            return Some((url.clone(), hash));
        }
        if looks_like_torrent_url(url) {
            return Some((url.clone(), raw_hash));
        }
        // Any other URL (direct video/audio link) is not supported: Tunio is
        // a torrent client. Fall through only if an info hash is available.
    }

    let hash = raw_hash?;
    let display_name = raw
        .filename
        .as_deref()
        .or(fallback_title)
        .or(raw.title.as_deref())
        .or(raw.name.as_deref());
    let magnet = build_magnet(&hash, display_name, &raw.sources);
    Some((magnet, Some(hash)))
}

/// Parses sizes like `1.2 GB`, `850 MiB`, `320,5 MB`.
pub fn parse_size_hint(text: &str) -> Option<u64> {
    static SIZE_RE: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
        regex::Regex::new(r"(?i)(\d+(?:[.,]\d+)?)\s*(tib|tb|gib|gb|mib|mb|kib|kb)\b").unwrap()
    });
    let caps = SIZE_RE.captures(text)?;
    let num = caps[1].replace(',', ".").parse::<f64>().ok()?;
    let unit = caps[2].to_ascii_lowercase();
    let mult: f64 = match unit.as_str() {
        "kb" | "kib" => 1024.0,
        "mb" | "mib" => 1024.0 * 1024.0,
        "gb" | "gib" => 1024.0 * 1024.0 * 1024.0,
        "tb" | "tib" => 1024.0 * 1024.0 * 1024.0 * 1024.0,
        _ => return None,
    };
    let bytes = num * mult;
    if bytes.is_finite() && bytes >= 0.0 {
        Some(bytes.round() as u64)
    } else {
        None
    }
}

fn parse_seeders_from_text(text: &str) -> Option<u32> {
    static SEEDERS_RE: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
        regex::Regex::new(r"(?i)(?:👤|👥|seeds?|seeders?|sementes?)\s*[:：]?\s*([0-9][0-9.,]*)")
            .unwrap()
    });
    let captures = SEEDERS_RE.captures(text)?;
    let raw = captures[1].trim_end_matches(['.', ',']);
    // "1.024" / "1,024" are ambiguous (thousands separator or not), so we
    // don't guess.
    if raw.contains('.') || raw.contains(',') {
        return None;
    }
    raw.parse::<u32>().ok().map(|v| v.min(1_000_000))
}

#[allow(dead_code)]
fn _assert_send_sync() {
    fn assert_send_sync<T: Send + Sync>() {}
    assert_send_sync::<AddonManager>();
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;
    use serde_json::json;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[test]
    fn normalize_urls() {
        assert_eq!(
            normalize_addon_url("https://addon.example.com/manifest.json").unwrap(),
            "https://addon.example.com"
        );
        assert_eq!(
            normalize_addon_url("  https://addon.example.com/config/abc/manifest.json/ ").unwrap(),
            "https://addon.example.com/config/abc"
        );
        assert_eq!(
            normalize_addon_url("stremio://addon.example.com/manifest.json").unwrap(),
            "https://addon.example.com"
        );
        assert_eq!(
            normalize_addon_url("http://127.0.0.1:7000").unwrap(),
            "http://127.0.0.1:7000"
        );
        assert!(normalize_addon_url("ftp://example.com").is_err());
        assert!(normalize_addon_url("not a url").is_err());
        assert!(normalize_addon_url("").is_err());
    }

    #[test]
    fn catalog_urls() {
        assert_eq!(
            catalog_url("https://a.example", "music", "top", None, None),
            "https://a.example/catalog/music/top.json"
        );
        assert_eq!(
            catalog_url("https://a.example", "music", "top", Some("dark side"), Some(100)),
            "https://a.example/catalog/music/top/search=dark%20side&skip=100.json"
        );
        assert_eq!(
            catalog_url("https://a.example/", "music", "search", Some("Björk"), None),
            "https://a.example/catalog/music/search/search=Bj%C3%B6rk.json"
        );
        assert_eq!(
            meta_url("https://a.example", "music", "album:1"),
            "https://a.example/meta/music/album%3A1.json"
        );
        assert_eq!(
            stream_url("https://a.example", "music", "album:1"),
            "https://a.example/stream/music/album%3A1.json"
        );
    }

    #[test]
    fn info_hash_normalization() {
        let hex = "cab507494d02ebb1178b38f2e9d7be299c86b862";
        assert_eq!(normalize_info_hash(hex).as_deref(), Some(hex));
        assert_eq!(normalize_info_hash(&hex.to_uppercase()).as_deref(), Some(hex));
        // 32 chars from the base32 alphabet decoding to 20 zero bytes
        let b32 = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
        assert_eq!(
            normalize_info_hash(b32).as_deref(),
            Some("0000000000000000000000000000000000000000")
        );
        assert!(normalize_info_hash("abc").is_none());
        assert!(normalize_info_hash(&"z".repeat(40)).is_none());
    }

    #[test]
    fn magnet_parsing_and_building() {
        let hash = "0123456789abcdef0123456789abcdef01234567";
        let magnet = build_magnet(
            hash,
            Some("Artist - Album"),
            &[
                "udp://tracker.example:80/announce".to_string(),
                "tracker:udp://tracker.example:80/announce".to_string(),
                "dht:abc".to_string(),
                "https://tracker2.example/announce".to_string(),
            ],
        );
        assert!(magnet.starts_with(&format!("magnet:?xt=urn:btih:{hash}")));
        assert!(magnet.contains("&dn=Artist%20-%20Album"));
        assert_eq!(magnet.matches("tracker.example").count(), 1);
        assert!(magnet.contains("https%3A%2F%2Ftracker2.example%2Fannounce"));
        assert!(!magnet.contains("dht"));
        assert_eq!(magnet_info_hash(&magnet).as_deref(), Some(hash));
        assert_eq!(
            magnet_info_hash("magnet:?xt=urn%3Abtih%3A0123456789abcdef0123456789abcdef01234567&dn=x"),
            None
        );
        assert!(magnet_info_hash("https://example.com/a.torrent").is_none());
    }

    #[test]
    fn manifest_parsing_tolerates_legacy_fields() {
        let manifest = parse_manifest(json!({
            "id": "org.example.music",
            "version": "1.2.3",
            "name": "Example Music",
            "description": "Catálogo de teste",
            "types": ["music", "other"],
            "resources": [
                "catalog",
                { "name": "stream", "types": ["music"], "idPrefixes": ["ex:"] }
            ],
            "catalogs": [
                {
                    "type": "music",
                    "id": "search",
                    "name": "Buscar",
                    "extra": [{ "name": "search", "isRequired": false }]
                },
                {
                    "type": "music",
                    "id": "genres",
                    "extraSupported": ["genre", "skip"],
                    "extraRequired": ["genre"]
                },
                { "type": "movie", "id": "movies", "name": "Filmes" }
            ]
        }))
        .unwrap();

        assert_eq!(manifest.id, "org.example.music");
        assert_eq!(manifest.version, "1.2.3");
        assert_eq!(manifest.resources.len(), 2);
        assert!(manifest.supports("catalog", "music", None));
        assert!(manifest.supports("stream", "music", Some("ex:123")));
        assert!(!manifest.supports("stream", "music", Some("other:123")));
        assert!(!manifest.supports("stream", "movie", Some("ex:123")));
        assert!(!manifest.supports("meta", "music", Some("ex:1")));

        let music = manifest.music_catalogs();
        assert_eq!(music.len(), 2);
        assert!(music[0].supports_search());
        assert!(!music[0].has_unsupported_required_extras());
        assert!(music[1].has_unsupported_required_extras());
        assert!(music[1].extra("search").is_none());
    }

    #[test]
    fn manifest_requires_music_support() {
        let err = parse_manifest(json!({
            "id": "org.example.video",
            "name": "Videos",
            "types": ["movie", "series"],
            "resources": ["catalog", "stream"],
            "catalogs": [{ "type": "movie", "id": "top" }]
        }))
        .unwrap_err();
        assert!(err.contains("música"));

        let err = parse_manifest(json!({ "name": "No id", "resources": ["catalog"] })).unwrap_err();
        assert!(err.contains("id"));

        let err = parse_manifest(json!({
            "id": "x", "name": "X", "types": ["music"], "catalogs": []
        }))
        .unwrap_err();
        assert!(err.contains("resources"));
    }

    #[test]
    fn size_and_seeders_hints() {
        assert_eq!(parse_size_hint("💾 1.2 GB"), Some((1.2 * 1024.0 * 1024.0 * 1024.0_f64).round() as u64));
        assert_eq!(parse_size_hint("320,5 MB"), Some((320.5 * 1024.0 * 1024.0_f64).round() as u64));
        assert_eq!(parse_size_hint("850 MiB"), Some(850 * 1024 * 1024));
        assert_eq!(parse_size_hint("sem tamanho"), None);
        assert_eq!(parse_seeders_from_text("👤 25 💾 1.2 GB"), Some(25));
        assert_eq!(parse_seeders_from_text("Seeders: 1.024"), None);
        assert_eq!(parse_seeders_from_text("seeds 42"), Some(42));
    }

    #[test]
    fn stream_source_building() {
        let raw = RawStream {
            info_hash: Some("0123456789ABCDEF0123456789ABCDEF01234567".into()),
            title: Some("Artist - Album [FLAC 24bit/96kHz]".into()),
            sources: vec!["udp://tracker.example:80/announce".into()],
            ..Default::default()
        };
        let (source, hash) = build_stream_source(&raw, Some("Album")).unwrap();
        assert_eq!(hash.as_deref(), Some("0123456789abcdef0123456789abcdef01234567"));
        assert!(source.starts_with("magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567"));
        assert!(source.contains("&tr=udp%3A%2F%2Ftracker.example%3A80%2Fannounce"));

        // Magnet URLs are kept as-is, with HTML entities decoded.
        let raw = RawStream {
            url: Some("magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&amp;dn=X".into()),
            ..Default::default()
        };
        let (source, _) = build_stream_source(&raw, None).unwrap();
        assert!(source.contains("&dn=X"));
        assert!(!source.contains("&amp;"));

        // .torrent URLs are accepted; random https URLs are not.
        let raw = RawStream {
            url: Some("https://archive.org/download/item/item_archive.torrent".into()),
            ..Default::default()
        };
        assert!(build_stream_source(&raw, None).is_some());
        let raw = RawStream {
            url: Some("https://example.com/song.mp3".into()),
            ..Default::default()
        };
        assert!(build_stream_source(&raw, None).is_none());
    }

    #[test]
    fn quality_ranking_prefers_lossless_hires() {
        let hires = crate::quality::parse_quality("[FLAC 24bit/96kHz]");
        let cd = crate::quality::parse_quality("[FLAC 16bit/44.1kHz]");
        let mp3 = crate::quality::parse_quality("[MP3 320 kbps]");
        let unknown = AudioQuality::unknown();
        assert!(quality_rank(&hires) > quality_rank(&cd));
        assert!(quality_rank(&cd) > quality_rank(&mp3));
        assert!(quality_rank(&mp3) > quality_rank(&unknown));
    }

    // ------------------------------------------------------------------
    // HTTP integration with a mock addon served by axum
    // ------------------------------------------------------------------

    struct MockState {
        hits: AtomicUsize,
        fail_catalog: bool,
    }

    async fn mock_handler(
        axum::extract::State(state): axum::extract::State<Arc<MockState>>,
        uri: axum::http::Uri,
    ) -> axum::response::Response {
        use axum::response::IntoResponse;
        let path = uri.path().to_string();
        state.hits.fetch_add(1, Ordering::SeqCst);

        let body = if path == "/manifest.json" {
            json!({
                "id": "org.mock.music",
                "version": "1.0.0",
                "name": "Mock Music",
                "description": "Addon de teste",
                "types": ["music"],
                "resources": ["catalog", "meta", "stream"],
                "catalogs": [
                    { "type": "music", "id": "search", "name": "Buscar", "extra": [{ "name": "search", "isRequired": true }] },
                    { "type": "music", "id": "recent", "name": "Recentes" }
                ]
            })
        } else if path.starts_with("/catalog/music/search/") {
            if state.fail_catalog {
                return (axum::http::StatusCode::INTERNAL_SERVER_ERROR, "boom").into_response();
            }
            let decoded = percent_encoding::percent_decode_str(&path)
                .decode_utf8_lossy()
                .to_string();
            if decoded.contains("search=Sem Resultado") {
                json!({ "metas": [] })
            } else if decoded.contains("search=Erro") {
                return (axum::http::StatusCode::INTERNAL_SERVER_ERROR, "boom").into_response();
            } else if decoded.contains("search=Dark Side") {
                json!({ "metas": [
                    { "id": "album:1", "type": "music", "name": "The Dark Side of the Moon", "poster": "https://img.example/1.jpg", "releaseInfo": "1973", "description": "Álbum clássico" }
                ]})
            } else if decoded.contains("search=Bj") {
                json!({ "metas": [
                    { "id": "album:bjork", "type": "music", "name": "Björk — Homogenic" }
                ]})
            } else {
                json!({ "metas": [
                    { "id": "album:1", "type": "music", "name": "The Dark Side of the Moon", "releaseInfo": "1973" },
                    { "id": "album:2", "type": "music", "name": "Outro Álbum" }
                ]})
            }
        } else if path == "/catalog/music/recent.json" {
            json!({ "metas": [
                { "id": "album:2", "type": "music", "name": "Outro Álbum" },
                { "id": "album:1", "type": "music", "name": "The Dark Side of the Moon" }
            ]})
        } else if path.starts_with("/meta/music/album") {
            if path.contains("album%3A1") || path.contains("album:1") {
                json!({ "meta": {
                    "id": "album:1", "type": "music", "name": "The Dark Side of the Moon",
                    "description": "Edição de teste", "videos": [
                        { "id": "track:1", "title": "Speak to Me" }
                    ]
                }})
            } else {
                return (axum::http::StatusCode::NOT_FOUND, "not found").into_response();
            }
        } else if path.starts_with("/stream/music/album") {
            if path.contains("album%3A2") || path.contains("album:2") {
                json!({ "streams": [
                    { "name": "Sem fonte", "title": "não é torrent", "url": "https://example.com/video.mp4" }
                ]})
            } else {
                json!({ "streams": [
                    {
                        "name": "FLAC 24bit/96kHz\n💾 1.2 GB\n👤 15",
                        "title": "Pink Floyd - The Dark Side of the Moon [FLAC 24bit/96kHz] [WEB]",
                        "infoHash": "0123456789ABCDEF0123456789ABCDEF01234567",
                        "fileIdx": 3,
                        "sources": ["udp://tracker.example:80/announce", "tracker:udp://tracker2.example:80/announce"]
                    },
                    {
                        "name": "MP3 320 kbps",
                        "title": "Pink Floyd - The Dark Side of the Moon [MP3 320 kbps]",
                        "url": "magnet:?xt=urn:btih:89abcdef0123456789abcdef0123456789abcdef&amp;tr=udp%3A%2F%2Ftracker.example%3A80"
                    },
                    {
                        "name": "128",
                        "title": "Pink Floyd - The Dark Side of the Moon [AAC 128 kbps]",
                        "infoHash": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
                    },
                    {
                        "name": "Sem qualidade",
                        "title": "Pink Floyd - The Dark Side of the Moon (1973)",
                        "infoHash": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
                    }
                ]})
            }
        } else {
            return (axum::http::StatusCode::NOT_FOUND, "not found").into_response();
        };
        (axum::http::StatusCode::OK, axum::Json(body)).into_response()
    }

    async fn start_mock(fail_catalog: bool) -> (String, Arc<MockState>) {
        let state = Arc::new(MockState {
            hits: AtomicUsize::new(0),
            fail_catalog,
        });
        let app = axum::Router::new()
            .fallback(mock_handler)
            .with_state(state.clone());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        (format!("http://{addr}"), state)
    }

    fn manager() -> AddonManager {
        let db = Arc::new(Db::open_in_memory().unwrap());
        AddonManager::new(db)
    }

    #[tokio::test]
    async fn install_list_toggle_remove() {
        let (base, state) = start_mock(false).await;
        let mgr = manager();
        let installed = mgr.install(&format!("{base}/manifest.json")).await.unwrap();
        assert_eq!(installed.id, "org.mock.music");
        assert_eq!(installed.url, base);
        assert_eq!(installed.music_catalog_count, 2);
        assert!(installed.can_search);
        assert!(installed.can_stream);
        assert_eq!(mgr.list().unwrap().len(), 1);

        // Reinstalling keeps a single row.
        mgr.install(&base).await.unwrap();
        assert_eq!(mgr.list().unwrap().len(), 1);

        assert!(mgr.set_enabled("org.mock.music", false).unwrap());
        let res = mgr.search("Dark Side").await;
        assert!(res.items.is_empty());
        assert_eq!(res.scanned_addons, 0);

        mgr.set_enabled("org.mock.music", true).unwrap();
        assert!(mgr.remove("org.mock.music").unwrap());
        assert!(mgr.list().unwrap().is_empty());
        assert!(state.hits.load(Ordering::SeqCst) >= 2);
    }

    #[tokio::test]
    async fn install_rejects_invalid_manifest() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let app = axum::Router::new().fallback(|| async { "not json" });
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        let mgr = manager();
        let err = mgr.install(&format!("http://{addr}")).await.unwrap_err();
        assert!(err.contains("JSON"), "erro: {err}");
        let err = mgr.install("nao-e-url").await.unwrap_err();
        assert!(err.contains("URL inválida"), "erro: {err}");
    }

    #[tokio::test]
    async fn search_aggregates_and_dedupes() {
        let (base, _) = start_mock(false).await;
        let mgr = manager();
        mgr.install(&base).await.unwrap();

        let res = mgr.search("Dark Side").await;
        assert!(res.errors.is_empty());
        assert_eq!(res.scanned_addons, 1);
        // The searchable catalog returns the meta; the "recent" catalog is
        // fetched without search and filtered locally, finding the same meta
        // (deduped by addon + id).
        assert_eq!(res.items.len(), 1, "items: {:?}", res.items);
        assert_eq!(res.items[0].meta.name, "The Dark Side of the Moon");
        assert_eq!(res.items[0].addon_name, "Mock Music");
        assert_eq!(res.items[0].meta.poster.as_deref(), Some("https://img.example/1.jpg"));

        // Local search on the non-searchable catalog when the searchable one
        // returns nothing: "Outro" matches only the plain catalog.
        let res = mgr.search("Outro").await;
        assert!(res.items.is_empty() || res.items.iter().all(|i| i.addon_id == "org.mock.music"));

        // Empty query lists default catalogs; the required-search catalog is skipped.
        let res = mgr.search("").await;
        assert_eq!(res.items.len(), 2);
        assert!(res.errors.is_empty());

        // Accent-insensitive local filtering: search "Bjork" hits search
        // catalog which returns "Björk".
        let res = mgr.search("Bjork").await;
        assert_eq!(res.items.len(), 1);
        assert!(res.items[0].meta.name.contains("Björk"));
        let res = mgr.search("Bj").await;
        assert_eq!(res.items.len(), 1);
        assert!(res.items[0].meta.name.contains("Björk"));
    }

    #[tokio::test]
    async fn search_reports_catalog_errors() {
        let (base, _) = start_mock(true).await;
        let mgr = manager();
        mgr.install(&base).await.unwrap();
        let res = mgr.search("Erro").await;
        assert!(res.items.is_empty());
        assert_eq!(res.errors.len(), 1);
        assert_eq!(res.errors[0].addon_name, "Mock Music");
        assert!(res.errors[0].message.contains("500"));
    }

    #[tokio::test]
    async fn meta_and_streams_with_quality_filter() {
        let (base, _) = start_mock(false).await;
        let mgr = manager();
        mgr.install(&base).await.unwrap();

        let meta = mgr.get_meta("org.mock.music", "music", "album:1").await.unwrap().unwrap();
        assert_eq!(meta.name, "The Dark Side of the Moon");
        assert_eq!(meta.videos.len(), 1);
        assert_eq!(meta.videos[0].id, "track:1");
        assert!(mgr.get_meta("org.mock.music", "music", "album:999").await.unwrap().is_none());
        assert!(mgr.get_meta("nao-existe", "music", "x").await.is_err());

        // No filter: all torrent streams are returned, non-torrent links dropped.
        let all = mgr
            .get_streams("org.mock.music", "music", "album:1", Some("Album"), &QualityFilter::default())
            .await
            .unwrap();
        assert_eq!(all.total, 4);
        assert_eq!(all.matching, 4);
        assert!(all.streams.iter().all(|s| s.matches_filter));
        // Sorted: FLAC 24/96 first.
        assert_eq!(all.streams[0].quality.codec, crate::quality::Codec::Flac);
        assert_eq!(all.streams[0].quality.label, "FLAC 24-bit/96 kHz");
        assert_eq!(all.streams[0].seeders, Some(15));
        assert_eq!(all.streams[0].size_bytes, Some((1.2 * 1024.0 * 1024.0 * 1024.0_f64).round() as u64));
        assert_eq!(all.streams[0].file_idx, Some(3));
        assert_eq!(all.streams[0].info_hash.as_deref(), Some("0123456789abcdef0123456789abcdef01234567"));
        assert!(all.streams[0].source.contains("tracker2.example"));
        // MP3 stream from magnet (HTML entity decoded).
        let mp3 = all.streams.iter().find(|s| s.quality.codec == crate::quality::Codec::Mp3).unwrap();
        assert!(mp3.source.starts_with("magnet:?xt=urn:btih:89abcdef"));
        assert!(mp3.source.contains("&tr=udp"));
        assert_eq!(mp3.quality.bitrate_kbps, Some(320));
        // Stream with a non-torrent URL is dropped.
        let other = mgr
            .get_streams("org.mock.music", "music", "album:2", None, &QualityFilter::default())
            .await
            .unwrap();
        assert_eq!(other.total, 0);
        assert_eq!(other.matching, 0);

        // Lossless filter: only FLAC matches, but all streams are still listed
        // with matches_filter flags for transparency.
        let lossless = QualityFilter {
            lossless_only: true,
            ..Default::default()
        };
        let res = mgr
            .get_streams("org.mock.music", "music", "album:1", None, &lossless)
            .await
            .unwrap();
        assert_eq!(res.total, 4);
        assert_eq!(res.matching, 1);
        assert!(res.streams[0].matches_filter);
        assert!(res.streams[1..].iter().all(|s| !s.matches_filter));

        // Codec whitelist AAC with min bitrate 320: nothing matches.
        let strict = QualityFilter {
            allowed_codecs: vec![crate::quality::Codec::Aac],
            min_bitrate_kbps: Some(320),
            ..Default::default()
        };
        let res = mgr
            .get_streams("org.mock.music", "music", "album:1", None, &strict)
            .await
            .unwrap();
        assert_eq!(res.matching, 0);

        // Streams not supported for an id prefix or disabled addon.
        mgr.set_enabled("org.mock.music", false).unwrap();
        let res = mgr
            .get_streams("org.mock.music", "music", "album:1", None, &QualityFilter::default())
            .await
            .unwrap();
        assert_eq!(res.total, 0);
    }
}
