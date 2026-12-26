import type { AudioQuality, Codec, QualityFilter } from "./types";
import { CODEC_OPTIONS } from "./types";

const numberFormatters = new Map<number, Intl.NumberFormat>();

function formatNumber(value: number, maxDigits: number): string {
  let formatter = numberFormatters.get(maxDigits);
  if (!formatter) {
    formatter = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: maxDigits });
    numberFormatters.set(maxDigits, formatter);
  }
  return formatter.format(value);
}

export function formatBytes(bytes: number | null | undefined, decimals = 1): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes <= 0) {
    return "0 B";
  }
  const units = ["B", "KB", "MB", "GB", "TB"];
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** exponent;
  if (exponent === 0) return `${Math.round(value)} B`;
  const digits = value >= 100 ? 0 : decimals;
  return `${formatNumber(value, digits)} ${units[exponent]}`;
}

export function formatSpeed(bytesPerSecond: number | null | undefined): string {
  if (!bytesPerSecond || bytesPerSecond <= 0) return "0 B/s";
  return `${formatBytes(bytesPerSecond)}/s`;
}

export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms <= 0) return "--:--";
  return formatSeconds(Math.round(ms / 1000));
}

export function formatSeconds(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return "0:00";
  const seconds = Math.floor(totalSeconds % 60);
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);
  const two = (n: number) => String(n).padStart(2, "0");
  if (hours > 0) return `${hours}:${two(minutes)}:${two(seconds)}`;
  return `${minutes}:${two(seconds)}`;
}

export function formatEta(secs: number | null | undefined): string {
  if (secs === null || secs === undefined || !Number.isFinite(secs) || secs < 0) return "";
  if (secs < 2) return "quase lá";
  if (secs < 60) return `${Math.round(secs)} s`;
  const minutes = Math.floor(secs / 60);
  const seconds = Math.round(secs % 60);
  if (minutes < 60) return seconds > 0 ? `${minutes} min ${seconds} s` : `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest > 0 ? `${hours} h ${rest} min` : `${hours} h`;
}

export function formatDateTime(ms: number | null | undefined): string {
  if (!ms) return "—";
  try {
    return new Intl.DateTimeFormat("pt-BR", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(ms));
  } catch {
    return "—";
  }
}

export function formatSampleRate(hz: number): string {
  if (hz % 1000 === 0) return `${hz / 1000} kHz`;
  return `${(hz / 1000).toFixed(1)} kHz`;
}

export function formatPercent(done: number, total: number): number {
  if (!total || total <= 0) return 0;
  return Math.max(0, Math.min(100, (done / total) * 100));
}

export function codecLabel(codec: Codec): string {
  return CODEC_OPTIONS.find((option) => option.value === codec)?.label ?? "Áudio";
}

export type QualityTier = "hires" | "lossless" | "lossy" | "unknown";

export function qualityTier(quality: AudioQuality): QualityTier {
  if (quality.codec === "other" && quality.bitrateKbps == null) return "unknown";
  if (quality.hires) return "hires";
  if (quality.lossless) return "lossless";
  return "lossy";
}

export function isFilterActive(filter: QualityFilter): boolean {
  return (
    filter.losslessOnly ||
    filter.hiresOnly ||
    filter.allowedCodecs.length > 0 ||
    filter.minBitrateKbps != null ||
    filter.minBitDepth != null ||
    filter.minSampleRateHz != null
  );
}

/** Mirrors `QualityFilter::matches` from the Rust backend. */
export function matchesFilter(quality: AudioQuality, filter: QualityFilter): boolean {
  if (!isFilterActive(filter)) return true;
  if (filter.losslessOnly && !quality.lossless) return false;
  if (filter.hiresOnly && !quality.hires) return false;
  if (filter.allowedCodecs.length > 0) {
    if (quality.codec === "other" || !filter.allowedCodecs.includes(quality.codec)) return false;
  }
  if (filter.minBitrateKbps != null) {
    if (!quality.lossless && (quality.bitrateKbps == null || quality.bitrateKbps < filter.minBitrateKbps)) {
      return false;
    }
  }
  if (filter.minBitDepth != null) {
    if (quality.bitDepth == null || quality.bitDepth < filter.minBitDepth) return false;
  }
  if (filter.minSampleRateHz != null) {
    if (quality.sampleRateHz == null || quality.sampleRateHz < filter.minSampleRateHz) return false;
  }
  return true;
}

/** Mirrors `QualityFilter::describe`. */
export function describeFilter(filter: QualityFilter): string {
  if (!isFilterActive(filter)) return "Qualquer qualidade";
  const parts: string[] = [];
  if (filter.hiresOnly) parts.push("Hi-Res");
  if (filter.losslessOnly) parts.push("Lossless");
  if (filter.allowedCodecs.length > 0) {
    parts.push(filter.allowedCodecs.map(codecLabel).join("/"));
  }
  if (filter.minBitrateKbps != null) parts.push(`≥ ${filter.minBitrateKbps} kbps`);
  if (filter.minBitDepth != null) parts.push(`≥ ${filter.minBitDepth}-bit`);
  if (filter.minSampleRateHz != null) parts.push(`≥ ${formatSampleRate(filter.minSampleRateHz)}`);
  return parts.join(" · ");
}

export function filterEquals(a: QualityFilter, b: QualityFilter): boolean {
  return (
    a.losslessOnly === b.losslessOnly &&
    a.hiresOnly === b.hiresOnly &&
    a.allowedCodecs.length === b.allowedCodecs.length &&
    a.allowedCodecs.every((codec) => b.allowedCodecs.includes(codec)) &&
    a.minBitrateKbps === b.minBitrateKbps &&
    a.minBitDepth === b.minBitDepth &&
    a.minSampleRateHz === b.minSampleRateHz
  );
}

export function splitDisplayName(name: string): { primary: string; secondary?: string } {
  const trimmed = name.trim();
  const parts = trimmed.split(" - ");
  if (parts.length >= 2) {
    const artist = parts[0].trim();
    const rest = parts.slice(1).join(" - ").trim();
    if (artist && rest && artist.length <= 70) {
      return { primary: rest, secondary: artist };
    }
  }
  return { primary: trimmed };
}

export function initialsOf(text: string): string {
  const words = text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[\s\-_/()[\].,]+/)
    .filter((word) => word.length > 0 && !/^\d+$/.test(word));
  if (words.length === 0) return "♪";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

/** Stable 0..5 bucket for cover gradients. */
export function coverVariant(seed: string): number {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return hash % 6;
}

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

export function plural(count: number, singular: string, pluralForm: string): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

export const MIN_BITRATE_OPTIONS = [128, 192, 256, 320];
export const MIN_BIT_DEPTH_OPTIONS = [16, 24, 32];
export const MIN_SAMPLE_RATE_OPTIONS = [44100, 48000, 88200, 96000, 176400, 192000, 352800];
