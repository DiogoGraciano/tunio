// Types mirroring the Rust DTOs (serialized in camelCase).

export type View = "search" | "downloads" | "library" | "addons" | "settings";

export type Codec =
  | "flac"
  | "alac"
  | "wav"
  | "aiff"
  | "dsd"
  | "ape"
  | "wavpack"
  | "mp3"
  | "aac"
  | "ogg"
  | "opus"
  | "wma"
  | "other";

export interface AudioQuality {
  codec: Codec;
  lossless: boolean;
  hires: boolean;
  bitrateKbps: number | null;
  bitDepth: number | null;
  sampleRateHz: number | null;
  channels: number | null;
  label: string;
}

export interface QualityFilter {
  losslessOnly: boolean;
  hiresOnly: boolean;
  allowedCodecs: Codec[];
  minBitrateKbps: number | null;
  minBitDepth: number | null;
  minSampleRateHz: number | null;
}

export type ResourceDef =
  | string
  | { name: string; types?: string[]; idPrefixes?: string[] };

export interface ExtraDef {
  name: string;
  isRequired: boolean;
  options: unknown[];
}

export interface CatalogDef {
  type: string;
  id: string;
  name?: string | null;
  extra: ExtraDef[];
}

export interface AddonManifest {
  id: string;
  version: string;
  name: string;
  description: string;
  logo?: string | null;
  background?: string | null;
  types: string[];
  resources: ResourceDef[];
  catalogs: CatalogDef[];
  idPrefixes?: string[] | null;
  behaviorHints?: unknown;
}

export interface InstalledAddon {
  id: string;
  url: string;
  enabled: boolean;
  installedAt: number;
  manifest: AddonManifest;
  musicCatalogCount: number;
  canSearch: boolean;
  canStream: boolean;
}

export interface MetaVideo {
  id: string;
  title?: string | null;
  released?: string | null;
  thumbnail?: string | null;
  episode?: number | null;
  season?: number | null;
  [key: string]: unknown;
}

export interface Meta {
  id: string;
  type: string;
  name: string;
  poster?: string | null;
  posterShape?: string | null;
  description?: string | null;
  releaseInfo?: string | null;
  logo?: string | null;
  background?: string | null;
  videos?: MetaVideo[];
  [key: string]: unknown;
}

export interface SearchItem extends Meta {
  addonId: string;
  addonName: string;
  catalogId: string;
  catalogName?: string | null;
}

export interface AddonError {
  addonId: string;
  addonName: string;
  message: string;
}

export interface SearchResponse {
  items: SearchItem[];
  errors: AddonError[];
  scannedAddons: number;
}

export interface StreamItem {
  addonId: string;
  addonName: string;
  name?: string | null;
  title?: string | null;
  description?: string | null;
  filename?: string | null;
  quality: AudioQuality;
  matchesFilter: boolean;
  seeders?: number | null;
  sizeBytes?: number | null;
  infoHash?: string | null;
  fileIdx?: number | null;
  source: string;
}

export interface StreamsResponse {
  streams: StreamItem[];
  total: number;
  matching: number;
  errors: AddonError[];
}

export interface MetaResponse {
  meta: Meta | null;
}

export type DownloadStatus =
  | "initializing"
  | "downloading"
  | "paused"
  | "completed"
  | "error";

export interface Download {
  id: number;
  name: string;
  infoHash?: string | null;
  status: DownloadStatus;
  progressBytes: number;
  totalBytes: number;
  downloadSpeedBps: number;
  uploadSpeedBps: number;
  etaSecs?: number | null;
  peers?: number | null;
  selectedFiles: number;
  totalFiles: number;
  error?: string | null;
  addedAt: number;
  completedAt?: number | null;
  qualityLabel?: string | null;
  sourceTitle?: string | null;
}

export interface StartDownloadResult {
  download: Download;
  created: boolean;
}

export interface DownloadFile {
  fileIndex: number;
  path: string;
  length: number;
  selected: boolean;
  isAudio: boolean;
}

export interface Track {
  id: number;
  downloadId?: number | null;
  fileIndex?: number | null;
  path: string;
  fileName: string;
  title: string;
  artist?: string | null;
  album?: string | null;
  trackNo?: number | null;
  durationMs?: number | null;
  quality: AudioQuality;
  sizeBytes: number;
  ready: boolean;
  favorite: boolean;
  addedAt: number;
  streamUrl?: string | null;
}

export interface Settings {
  qualityFilter: QualityFilter;
  seedAfterComplete: boolean;
  downloadsDir: string;
  dataDir: string;
  version: string;
}

export interface LibraryStats {
  trackCount: number;
  totalBytes: number;
  libraryBytes: number;
  freeSpaceBytes: number | null;
}

export interface StartDownloadRequest {
  source: string;
  title?: string | null;
  fileIdx?: number | null;
  qualityLabel?: string | null;
  addonName?: string | null;
}

export interface ToastItem {
  id: number;
  kind: "success" | "error" | "info";
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

export const DEFAULT_FILTER: QualityFilter = {
  losslessOnly: false,
  hiresOnly: false,
  allowedCodecs: [],
  minBitrateKbps: null,
  minBitDepth: null,
  minSampleRateHz: null,
};

export const CODEC_OPTIONS: { value: Codec; label: string; lossless: boolean }[] = [
  { value: "flac", label: "FLAC", lossless: true },
  { value: "alac", label: "ALAC", lossless: true },
  { value: "wav", label: "WAV", lossless: true },
  { value: "aiff", label: "AIFF", lossless: true },
  { value: "dsd", label: "DSD", lossless: true },
  { value: "ape", label: "APE", lossless: true },
  { value: "wavpack", label: "WavPack", lossless: true },
  { value: "mp3", label: "MP3", lossless: false },
  { value: "aac", label: "AAC", lossless: false },
  { value: "ogg", label: "OGG Vorbis", lossless: false },
  { value: "opus", label: "Opus", lossless: false },
  { value: "wma", label: "WMA", lossless: false },
];
