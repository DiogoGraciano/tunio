// Single entry point for backend calls. When running inside Tauri it talks to
// the Rust commands over IPC; in a plain browser it falls back to the mock
// backend in `mock.ts` so the UI can be developed and previewed.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import * as mock from "./mock";
import type {
  Download,
  DownloadFile,
  InstalledAddon,
  LibraryStats,
  MetaResponse,
  QualityFilter,
  SearchResponse,
  Settings,
  StartDownloadRequest,
  StartDownloadResult,
  StreamsResponse,
  Track,
} from "./types";

export const isTauri: boolean =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export function errorMessage(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string") return message;
  }
  return "Ocorreu um erro inesperado.";
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export function getSettings(): Promise<Settings> {
  return isTauri ? invoke<Settings>("get_settings") : mock.getSettings();
}

export function saveQualityFilter(filter: QualityFilter): Promise<Settings> {
  return isTauri
    ? invoke<Settings>("save_quality_filter", { filter })
    : mock.saveQualityFilter(filter);
}

export function savePreferences(seedAfterComplete: boolean): Promise<Settings> {
  return isTauri
    ? invoke<Settings>("save_preferences", { seedAfterComplete })
    : mock.savePreferences(seedAfterComplete);
}

// ---------------------------------------------------------------------------
// Addons / discovery
// ---------------------------------------------------------------------------

export function listAddons(): Promise<InstalledAddon[]> {
  return isTauri ? invoke<InstalledAddon[]>("list_addons") : mock.listAddons();
}

export function installAddon(url: string): Promise<InstalledAddon> {
  return isTauri
    ? invoke<InstalledAddon>("install_addon", { url })
    : mock.installAddon(url);
}

export function removeAddon(id: string): Promise<boolean> {
  return isTauri ? invoke<boolean>("remove_addon", { id }) : mock.removeAddon(id);
}

export function setAddonEnabled(id: string, enabled: boolean): Promise<boolean> {
  return isTauri
    ? invoke<boolean>("set_addon_enabled", { id, enabled })
    : mock.setAddonEnabled(id, enabled);
}

export function searchMusic(query: string): Promise<SearchResponse> {
  return isTauri
    ? invoke<SearchResponse>("search_music", { query })
    : mock.searchMusic(query);
}

export function getMeta(addonId: string, kind: string, id: string): Promise<MetaResponse> {
  return isTauri
    ? invoke<MetaResponse>("get_meta", { addonId, kind, id })
    : mock.getMeta(addonId, kind, id);
}

export function getStreams(
  addonId: string | null,
  kind: string,
  id: string,
  fallbackTitle?: string | null,
): Promise<StreamsResponse> {
  return isTauri
    ? invoke<StreamsResponse>("get_streams", {
        addonId,
        kind,
        id,
        fallbackTitle: fallbackTitle ?? null,
      })
    : mock.getStreams(addonId, kind, id, fallbackTitle);
}

// ---------------------------------------------------------------------------
// Downloads
// ---------------------------------------------------------------------------

export function startDownload(request: StartDownloadRequest): Promise<StartDownloadResult> {
  return isTauri
    ? invoke<StartDownloadResult>("start_download", {
        source: request.source,
        title: request.title ?? null,
        fileIdx: request.fileIdx ?? null,
        qualityLabel: request.qualityLabel ?? null,
        addonName: request.addonName ?? null,
      })
    : mock.startDownload(request);
}

export function addMagnet(source: string): Promise<StartDownloadResult> {
  return isTauri ? invoke<StartDownloadResult>("add_magnet", { source }) : mock.addMagnet(source);
}

export function listDownloads(): Promise<Download[]> {
  return isTauri ? invoke<Download[]>("list_downloads") : mock.listDownloads();
}

export function getDownloadFiles(id: number): Promise<DownloadFile[]> {
  return isTauri ? invoke<DownloadFile[]>("get_download_files", { id }) : mock.getDownloadFiles(id);
}

export function pauseDownload(id: number): Promise<void> {
  return isTauri ? invoke<void>("pause_download", { id }) : mock.pauseDownload(id);
}

export function resumeDownload(id: number): Promise<void> {
  return isTauri ? invoke<void>("resume_download", { id }) : mock.resumeDownload(id);
}

export function removeDownload(id: number, deleteFiles: boolean): Promise<void> {
  return isTauri
    ? invoke<void>("remove_download", { id, deleteFiles })
    : mock.removeDownload(id, deleteFiles);
}

// ---------------------------------------------------------------------------
// Library
// ---------------------------------------------------------------------------

export function listTracks(): Promise<Track[]> {
  return isTauri ? invoke<Track[]>("list_tracks") : mock.listTracks();
}

export function setTrackFavorite(id: number, favorite: boolean): Promise<boolean> {
  return isTauri
    ? invoke<boolean>("set_track_favorite", { id, favorite })
    : mock.setTrackFavorite(id, favorite);
}

export function getLibraryStats(): Promise<LibraryStats> {
  return isTauri ? invoke<LibraryStats>("get_library_stats") : mock.getLibraryStats();
}

export function scanLibrary(): Promise<Track[]> {
  return isTauri ? invoke<Track[]>("scan_library") : mock.scanLibrary();
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

export function subscribeDownloads(listener: (downloads: Download[]) => void): Promise<() => void> {
  if (!isTauri) return mock.subscribeDownloads(listener);
  return listen<Download[]>("downloads://updated", (event) => listener(event.payload));
}

export function subscribeLibrary(listener: () => void): Promise<() => void> {
  if (!isTauri) return mock.subscribeLibrary(listener);
  return listen("library://updated", () => listener());
}

/** Resolves the URL the <audio> element should load for a track. */
export function resolveStreamUrl(track: Track): string | null {
  if (!isTauri) return mock.resolveMockStreamUrl(track.streamUrl);
  return track.streamUrl ?? null;
}
