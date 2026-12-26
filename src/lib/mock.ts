// Browser-only mock backend used when the UI runs outside Tauri (plain
// `bun run dev`). It simulates the demo addon, downloads and library so the
// whole interface can be exercised without the native app.
// Nothing here is bundled into any real content source: all albums, artists
// and torrents are fictional.

import { formatSampleRate, matchesFilter, qualityTier } from "./format";
import {
  DEFAULT_FILTER,
  type AddonError,
  type AudioQuality,
  type Codec,
  type Download,
  type DownloadFile,
  type InstalledAddon,
  type LibraryStats,
  type Meta,
  type MetaResponse,
  type QualityFilter,
  type SearchItem,
  type SearchResponse,
  type Settings,
  type StartDownloadRequest,
  type StartDownloadResult,
  type StreamItem,
  type StreamsResponse,
  type Track,
} from "./types";

const STORAGE_KEY = "tunio.mock.v1";
const DEMO_ADDON_ID = "org.tunio.demo";

const LOSSLESS_CODECS: Codec[] = ["flac", "alac", "wav", "aiff", "dsd", "ape", "wavpack"];

const CODEC_LABELS: Record<Codec, string> = {
  flac: "FLAC",
  alac: "ALAC",
  wav: "WAV",
  aiff: "AIFF",
  dsd: "DSD",
  ape: "APE",
  wavpack: "WavPack",
  mp3: "MP3",
  aac: "AAC",
  ogg: "OGG Vorbis",
  opus: "Opus",
  wma: "WMA",
  other: "Áudio",
};

function buildQuality(
  codec: Codec,
  opts: { bitrateKbps?: number; bitDepth?: number; sampleRateHz?: number; channels?: number } = {},
): AudioQuality {
  const lossless = LOSSLESS_CODECS.includes(codec);
  const bitrateKbps = lossless ? null : (opts.bitrateKbps ?? null);
  const bitDepth = lossless ? (opts.bitDepth ?? null) : null;
  const sampleRateHz = opts.sampleRateHz ?? null;
  const hires =
    lossless &&
    (codec === "dsd" ||
      (bitDepth !== null && bitDepth > 16) ||
      (sampleRateHz !== null && sampleRateHz > 48_000));
  let label: string;
  if (codec === "other") {
    label = bitrateKbps ? `Áudio ${bitrateKbps} kbps` : "Qualidade não identificada";
  } else {
    label = CODEC_LABELS[codec];
    if (lossless) {
      const parts: string[] = [];
      if (bitDepth !== null) parts.push(`${bitDepth}-bit`);
      if (sampleRateHz !== null) parts.push(formatSampleRate(sampleRateHz));
      if (parts.length) label += ` ${parts.join("/")}`;
    } else if (bitrateKbps !== null) {
      label += ` ${bitrateKbps} kbps`;
    }
  }
  return {
    codec,
    lossless,
    hires,
    bitrateKbps,
    bitDepth,
    sampleRateHz,
    channels: opts.channels ?? null,
    label,
  };
}

// ---------------------------------------------------------------------------
// Demo catalog (fictional)
// ---------------------------------------------------------------------------

interface DemoStreamSpec {
  tag: string;
  codec: Codec;
  bitrateKbps?: number;
  bitDepth?: number;
  sampleRateHz?: number;
  sizeMb: number;
  seeders: number;
}

interface DemoAlbum {
  meta: Meta;
  tracks: { title: string; durationMs: number }[];
  streams: DemoStreamSpec[];
}

const DEMO_ALBUMS: DemoAlbum[] = [
  {
    meta: {
      id: "tunio-demo:noite-de-ensaios",
      type: "music",
      name: "Quarteto Aurora - Noite de Ensaios",
      description:
        "Um registro imaginário de jazz de câmara gravado ao vivo em um estúdio pequeno, com piano, contrabaixo e sopros quentes. Álbum fictício usado para demonstrar o Tunio.",
      releaseInfo: "2024",
      videos: [],
    },
    tracks: [
      { title: "Primeira Luz", durationMs: 284_000 },
      { title: "Café das Seis", durationMs: 312_000 },
      { title: "Valsa para o Elevador", durationMs: 246_000 },
      { title: "Noite de Ensaios", durationMs: 401_000 },
      { title: "Último Trem", durationMs: 338_000 },
    ],
    streams: [
      { tag: "FLAC 24bit/96kHz", codec: "flac", bitDepth: 24, sampleRateHz: 96_000, sizeMb: 412, seeders: 148 },
      { tag: "FLAC 16bit/44.1kHz", codec: "flac", bitDepth: 16, sampleRateHz: 44_100, sizeMb: 236, seeders: 92 },
      { tag: "MP3 320kbps", codec: "mp3", bitrateKbps: 320, sizeMb: 58, seeders: 57 },
    ],
  },
  {
    meta: {
      id: "tunio-demo:mare-baixa",
      type: "music",
      name: "Luna Prado - Maré Baixa",
      description:
        "Canções de MPB com violão de nylon, coros suaves e letras sobre o litoral. Obra fictícia para demonstração.",
      releaseInfo: "2023",
      videos: [],
    },
    tracks: [
      { title: "Salinas", durationMs: 228_000 },
      { title: "Maré Baixa", durationMs: 255_000 },
      { title: "Barco de Papel", durationMs: 199_000 },
      { title: "Vento Sul", durationMs: 271_000 },
    ],
    streams: [
      { tag: "FLAC 16bit/44.1kHz", codec: "flac", bitDepth: 16, sampleRateHz: 44_100, sizeMb: 188, seeders: 64 },
      { tag: "AAC 256kbps", codec: "aac", bitrateKbps: 256, sizeMb: 47, seeders: 31 },
      { tag: "OGG 192kbps", codec: "ogg", bitrateKbps: 192, sizeMb: 36, seeders: 12 },
    ],
  },
  {
    meta: {
      id: "tunio-demo:lofi-nebulosa",
      type: "music",
      name: "Estúdio Nebulosa - Lo-Fi para Estudar, Vol. 3",
      description:
        "Batidas lentas, ruído de fita e acordes de Rhodes para acompanhar horas de leitura. Conteúdo fictício de demonstração.",
      releaseInfo: "2025",
      videos: [],
    },
    tracks: [
      { title: "Lápis e Borracha", durationMs: 162_000 },
      { title: "Chuva na Janela", durationMs: 175_000 },
      { title: "Biblioteca Vazia", durationMs: 184_000 },
      { title: "3 da Manhã", durationMs: 158_000 },
      { title: "Café Requentado", durationMs: 171_000 },
      { title: "Fim do Caderno", durationMs: 190_000 },
    ],
    streams: [
      { tag: "MP3 320kbps", codec: "mp3", bitrateKbps: 320, sizeMb: 74, seeders: 203 },
      { tag: "MP3 128kbps", codec: "mp3", bitrateKbps: 128, sizeMb: 31, seeders: 88 },
      { tag: "Opus 160kbps", codec: "opus", bitrateKbps: 160, sizeMb: 28, seeders: 19 },
    ],
  },
  {
    meta: {
      id: "tunio-demo:cordas-do-vento",
      type: "music",
      name: "Coral do Vento - Cantos do Sertão",
      description:
        "Um coral imaginário interpreta cantigas tradicionais com arranjos contemporâneos. Obra fictícia para testar filtros de qualidade.",
      releaseInfo: "2022",
      videos: [],
    },
    tracks: [
      { title: "Abertura", durationMs: 204_000 },
      { title: "Cantiga da Seca", durationMs: 247_000 },
      { title: "Rio São Francisco", durationMs: 296_000 },
      { title: "Baião de Viola", durationMs: 218_000 },
    ],
    streams: [
      { tag: "FLAC 24bit/48kHz", codec: "flac", bitDepth: 24, sampleRateHz: 48_000, sizeMb: 298, seeders: 41 },
      { tag: "FLAC 16bit/44.1kHz", codec: "flac", bitDepth: 16, sampleRateHz: 44_100, sizeMb: 172, seeders: 73 },
    ],
  },
  {
    meta: {
      id: "tunio-demo:sintetizadores",
      type: "music",
      name: "Rádio Violeta - Sintetizadores Analógicos",
      description:
        "Paisagens eletrônicas em camadas, gravadas em fita cassete. Álbum fictício para a demonstração do reprodutor.",
      releaseInfo: "2025",
      videos: [],
    },
    tracks: [
      { title: "Ondas de Rádio", durationMs: 322_000 },
      { title: "Néon", durationMs: 288_000 },
      { title: "Violeta", durationMs: 364_000 },
      { title: "Sinal Perdido", durationMs: 251_000 },
    ],
    streams: [
      { tag: "FLAC 24bit/96kHz", codec: "flac", bitDepth: 24, sampleRateHz: 96_000, sizeMb: 468, seeders: 117 },
      { tag: "MP3 320kbps", codec: "mp3", bitrateKbps: 320, sizeMb: 66, seeders: 84 },
      { tag: "AAC 256kbps", codec: "aac", bitrateKbps: 256, sizeMb: 52, seeders: 27 },
    ],
  },
  {
    meta: {
      id: "tunio-demo:piano-a-quatro-maos",
      type: "music",
      name: "Duo Horizonte - Piano a Quatro Mãos",
      description:
        "Suítes para piano em quatro mãos, com gravação de sala íntima. Repertório fictício de demonstração.",
      releaseInfo: "2021",
      videos: [],
    },
    tracks: [
      { title: "Suíte nº 1 — Allegro", durationMs: 265_000 },
      { title: "Suíte nº 1 — Andante", durationMs: 331_000 },
      { title: "Suíte nº 1 — Scherzo", durationMs: 214_000 },
      { title: "Suíte nº 2 — Final", durationMs: 386_000 },
    ],
    streams: [
      { tag: "FLAC 24bit/192kHz", codec: "flac", bitDepth: 24, sampleRateHz: 192_000, sizeMb: 936, seeders: 36 },
      { tag: "FLAC 16bit/44.1kHz", codec: "flac", bitDepth: 16, sampleRateHz: 44_100, sizeMb: 184, seeders: 58 },
    ],
  },
  {
    meta: {
      id: "tunio-demo:orbita",
      type: "music",
      name: "Ana e os Satélites - Órbita",
      description:
        "Pessoas, luzes e distância em canções de synth-pop. Álbum fictício usado para demonstrar o Tunio.",
      releaseInfo: "2024",
      videos: [],
    },
    tracks: [
      { title: "Decolagem", durationMs: 192_000 },
      { title: "Órbita", durationMs: 238_000 },
      { title: "Peso Zero", durationMs: 207_000 },
      { title: "Reentrada", durationMs: 274_000 },
    ],
    streams: [
      { tag: "FLAC 24bit/96kHz", codec: "flac", bitDepth: 24, sampleRateHz: 96_000, sizeMb: 356, seeders: 96 },
      { tag: "MP3 256kbps", codec: "mp3", bitrateKbps: 256, sizeMb: 51, seeders: 39 },
    ],
  },
  {
    meta: {
      id: "tunio-demo:no-porto",
      type: "music",
      name: "Banda Maré - Ao Vivo no Porto",
      description:
        "Show fictício gravado em um armazém reformado, misturando rock, reggae e metais. Conteúdo de demonstração.",
      releaseInfo: "2020",
      videos: [],
    },
    tracks: [
      { title: "Chegada", durationMs: 243_000 },
      { title: "Cais", durationMs: 279_000 },
      { title: "Armazém 4", durationMs: 312_000 },
      { title: "Encore", durationMs: 355_000 },
    ],
    streams: [
      { tag: "FLAC 16bit/44.1kHz", codec: "flac", bitDepth: 16, sampleRateHz: 44_100, sizeMb: 274, seeders: 22 },
      { tag: "MP3 320kbps", codec: "mp3", bitrateKbps: 320, sizeMb: 88, seeders: 61 },
    ],
  },
];

function fakeHash(seed: string, length = 40): string {
  const hex = "0123456789abcdef";
  let out = "";
  let h1 = 2166136261;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < seed.length; i++) {
    h1 ^= seed.charCodeAt(i);
    h1 = Math.imul(h1, 16777619) >>> 0;
    h2 = (Math.imul(h2 ^ seed.charCodeAt(i), 2246822519) + i) >>> 0;
  }
  for (let i = 0; out.length < length; i++) {
    h1 = (Math.imul(h1, 1664525) + 1013904223) >>> 0;
    h2 = (Math.imul(h2, 22695477) + 1) >>> 0;
    out += hex[(h1 >>> (i % 24)) & 15] + hex[(h2 >>> (i % 20)) & 15];
  }
  return out.slice(0, length);
}

function albumArtistTitle(album: DemoAlbum): { artist: string; title: string; year: string } {
  const [artist, ...rest] = album.meta.name.split(" - ");
  return {
    artist: rest.length ? artist.trim() : "Artista de demonstração",
    title: rest.length ? rest.join(" - ").trim() : album.meta.name,
    year: album.meta.releaseInfo ?? "",
  };
}

function demoAddon(): InstalledAddon {
  return {
    id: DEMO_ADDON_ID,
    url: "demonstração local (somente no navegador)",
    enabled: true,
    installedAt: Date.now(),
    manifest: {
      id: DEMO_ADDON_ID,
      version: "1.0.0",
      name: "Addon de Demonstração",
      description:
        "Catálogo fictício embutido apenas na pré-visualização pelo navegador. No aplicativo real nenhum addon vem instalado.",
      types: ["music"],
      resources: [
        "catalog",
        { name: "meta", types: ["music"] },
        { name: "stream", types: ["music"] },
      ],
      catalogs: [
        {
          type: "music",
          id: "destaques",
          name: "Destaques",
          extra: [{ name: "search", isRequired: false, options: [] }],
        },
      ],
      idPrefixes: ["tunio-demo:"],
      behaviorHints: { mock: true },
    },
    musicCatalogCount: 1,
    canSearch: true,
    canStream: true,
  };
}

function demoAlbumByMetaId(id: string): DemoAlbum | undefined {
  return DEMO_ALBUMS.find((album) => id === album.meta.id || id.startsWith(`${album.meta.id}:`));
}

function demoStreamsFor(album: DemoAlbum, filter: QualityFilter): StreamItem[] {
  return album.streams.map((spec, index) => {
    const quality = buildQuality(spec.codec, spec);
    const streams: StreamItem[] = [];
    const hash = fakeHash(`${album.meta.id}:${spec.tag}:${index}`);
    const dn = encodeURIComponent(album.meta.name);
    const ext = spec.codec === "mp3" ? "mp3" : spec.codec === "ogg" ? "ogg" : spec.codec === "aac" ? "m4a" : "flac";
    const name = album.meta.name;
    void streams;
    return {
      addonId: DEMO_ADDON_ID,
      addonName: "Addon de Demonstração",
      name: `[${spec.tag}]`,
      title: `${name} [${spec.tag}]`,
      description: `Demonstração fictícia · ${album.tracks.length} faixas · .${ext}`,
      filename: `${name} [${spec.tag}]`,
      quality,
      matchesFilter: matchesFilter(quality, filter),
      seeders: spec.seeders,
      sizeBytes: Math.round(spec.sizeMb * 1024 * 1024),
      infoHash: hash,
      fileIdx: null,
      source: `magnet:?xt=urn:btih:${hash}&dn=${dn}&tr=${encodeURIComponent("udp://tracker.exemplo.invalid:6969/announce")}`,
    };
  });
}

// ---------------------------------------------------------------------------
// Mock audio (a short synthesized arpeggio used by the <audio> element)
// ---------------------------------------------------------------------------

let toneUrl: string | null = null;

function getToneUrl(): string {
  if (toneUrl) return toneUrl;
  const sampleRate = 11025;
  const seconds = 24;
  const total = sampleRate * seconds;
  const buffer = new ArrayBuffer(44 + total * 2);
  const view = new DataView(buffer);
  const writeStr = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + total * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, total * 2, true);

  const chords = [
    [220, 261.63, 329.63],
    [174.61, 220, 261.63],
    [196, 246.94, 293.66],
    [164.81, 207.65, 246.94],
  ];
  const stepLen = sampleRate * 0.36;
  for (let i = 0; i < total; i++) {
    const t = i / sampleRate;
    const step = Math.floor(i / stepLen);
    const stepPos = (i % stepLen) / stepLen;
    const chord = chords[Math.floor(step / 6) % chords.length];
    const note = chord[step % 3] * (step % 6 >= 3 ? 2 : 1);
    const envelope = Math.min(1, stepPos * 16) * Math.exp(-stepPos * 3.4);
    const base = Math.sin(2 * Math.PI * note * t) * 0.55 + Math.sin(2 * Math.PI * note * 2 * t) * 0.1;
    const pad = Math.sin(2 * Math.PI * chord[0] * t) * 0.1 + Math.sin(2 * Math.PI * chord[2] * 0.5 * t) * 0.06;
    const fade = Math.min(1, i / (sampleRate * 0.4), (total - i) / (sampleRate * 0.6));
    const sample = Math.max(-1, Math.min(1, (base * envelope + pad) * 0.38)) * fade;
    view.setInt16(44 + i * 2, Math.round(sample * 32767), true);
  }
  toneUrl = URL.createObjectURL(new Blob([buffer], { type: "audio/wav" }));
  return toneUrl;
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

interface MockState {
  settings: Settings;
  addons: InstalledAddon[];
  downloads: Download[];
  downloadFiles: Record<string, DownloadFile[]>;
  tracks: Track[];
  nextDownloadId: number;
  nextTrackId: number;
}

type DownloadListener = (downloads: Download[]) => void;
type LibraryListener = () => void;

const downloadListeners = new Set<DownloadListener>();
const libraryListeners = new Set<LibraryListener>();

function defaultSettings(): Settings {
  return {
    qualityFilter: { ...DEFAULT_FILTER, allowedCodecs: [] },
    seedAfterComplete: false,
    downloadsDir: "~/Música/Tunio",
    dataDir: "~/.local/share/app.tunio.desktop",
    version: "0.1.0",
  };
}

function freshState(): MockState {
  return {
    settings: defaultSettings(),
    addons: [demoAddon()],
    downloads: [],
    downloadFiles: {},
    tracks: [],
    nextDownloadId: 1,
    nextTrackId: 1,
  };
}

function loadState(): MockState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return freshState();
    const parsed = JSON.parse(raw) as Partial<MockState>;
    const base = freshState();
    const state: MockState = {
      ...base,
      ...parsed,
      settings: { ...base.settings, ...(parsed.settings ?? {}) },
      addons: Array.isArray(parsed.addons) ? parsed.addons : base.addons,
      downloads: Array.isArray(parsed.downloads) ? parsed.downloads : [],
      downloadFiles: parsed.downloadFiles ?? {},
      tracks: Array.isArray(parsed.tracks) ? parsed.tracks : [],
    };
    // Revive downloads that were "initializing" when the page was closed.
    for (const download of state.downloads) {
      if (download.status === "initializing") download.status = "downloading";
      if (download.status === "downloading" && download.downloadSpeedBps <= 0) {
        download.downloadSpeedBps = 3_200_000;
      }
    }
    return state;
  } catch {
    return freshState();
  }
}

let state: MockState = loadState();

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage might be full or unavailable; mock keeps working in memory.
  }
}

function emitDownloads() {
  const snapshot = state.downloads.map((download) => ({ ...download }));
  for (const listener of downloadListeners) listener(snapshot);
}

function emitLibrary() {
  for (const listener of libraryListeners) listener();
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---------------------------------------------------------------------------
// Download simulation
// ---------------------------------------------------------------------------

function extForCodec(codec: Codec): string {
  switch (codec) {
    case "flac":
      return "flac";
    case "mp3":
      return "mp3";
    case "aac":
      return "m4a";
    case "ogg":
      return "ogg";
    case "opus":
      return "opus";
    case "wav":
      return "wav";
    case "alac":
      return "m4a";
    case "wma":
      return "wma";
    default:
      return "flac";
  }
}

function qualityFromLabel(label?: string | null): AudioQuality {
  if (label) {
    const lower = label.toLowerCase();
    const codec: Codec = lower.includes("flac")
      ? "flac"
      : lower.includes("alac")
        ? "alac"
        : lower.includes("mp3")
          ? "mp3"
          : lower.includes("aac")
            ? "aac"
            : lower.includes("ogg") || lower.includes("vorbis")
              ? "ogg"
              : lower.includes("opus")
                ? "opus"
                : lower.includes("wav")
                  ? "wav"
                  : "other";
    const bitDepthMatch = lower.match(/(\d+)-bit/);
    const rateMatch = lower.match(/([\d.,]+)\s*khz/);
    const bitrateMatch = lower.match(/(\d+)\s*kbps/);
    return buildQuality(codec, {
      bitDepth: bitDepthMatch ? Number(bitDepthMatch[1]) : undefined,
      sampleRateHz: rateMatch ? Math.round(Number(rateMatch[1].replace(",", ".")) * 1000) : undefined,
      bitrateKbps: bitrateMatch ? Number(bitrateMatch[1]) : undefined,
    });
  }
  return buildQuality("other");
}

interface MockTrackSeed {
  title: string;
  durationMs: number;
}

function buildPendingTracks(
  download: Download,
  files: DownloadFile[],
  quality: AudioQuality,
  album: DemoAlbum | undefined,
): Track[] {
  const selected = files.filter((file) => file.selected && file.isAudio);
  const now = Date.now();
  const { artist, title: albumTitle } = album
    ? albumArtistTitle(album)
    : { artist: undefined as unknown as string, title: undefined as unknown as string };
  const tracks: Track[] = [];
  selected.forEach((file, index) => {
    const seed: MockTrackSeed | undefined = album?.tracks[file.fileIndex];
    const fileName = file.path.split("/").pop() ?? file.path;
    const title = seed?.title ?? `Faixa ${index + 1}`;
    tracks.push({
      id: 0,
      downloadId: download.id,
      fileIndex: file.fileIndex,
      path: `/mock/${download.id}/${file.path}`,
      fileName,
      title,
      artist: album ? artist : null,
      album: album ? albumTitle : null,
      trackNo: index + 1,
      durationMs: seed?.durationMs ?? 210_000,
      quality,
      sizeBytes: file.length,
      ready: false,
      favorite: false,
      addedAt: now,
      streamUrl: null,
    });
  });
  return tracks;
}

function startDownloadInternal(request: StartDownloadRequest, album: DemoAlbum | undefined, spec: DemoStreamSpec | undefined): StartDownloadResult {
  const source = request.source.trim();
  const hashMatch = source.match(/btih:([0-9a-fA-F]{40})/);
  const hash = hashMatch ? hashMatch[1].toLowerCase() : null;

  if (hash) {
    const existing = state.downloads.find((d) => d.infoHash === hash && d.status !== "error");
    if (existing) return { download: { ...existing }, created: false };
  }

  let quality: AudioQuality;
  if (spec) {
    quality = buildQuality(spec.codec, spec);
  } else {
    quality = qualityFromLabel(request.qualityLabel);
    if (quality.codec === "other") quality = buildQuality("flac", { bitDepth: 16, sampleRateHz: 44_100 });
  }

  const label = request.qualityLabel ?? quality.label;
  let name = request.title?.trim() || album?.meta.name || "Novo download";
  if (!request.title && !album) {
    const dn = source.match(/[?&]dn=([^&]+)/);
    if (dn) {
      try {
        name = decodeURIComponent(dn[1].replace(/\+/g, " "));
      } catch {
        name = "Novo download";
      }
    }
  }

  let tracksSeed: MockTrackSeed[];
  let artist: string | undefined;
  let albumTitle: string | undefined;
  let seedName: string;
  if (album) {
    const info = albumArtistTitle(album);
    tracksSeed = album.tracks;
    artist = info.artist;
    albumTitle = info.title;
    seedName = album.meta.name;
  } else {
    // Synthetic album for manually added magnets and for catalogs installed
    // from the mock addon (which have no real catalog data).
    const count = 4;
    tracksSeed = Array.from({ length: count }, (_, index) => ({
      title: `Faixa ${index + 1}`,
      durationMs: 180_000 + index * 17_000,
    }));
    seedName = name;
  }
  void artist;
  void albumTitle;

  const ext = extForCodec(quality.codec);
  const explicitIdx = request.fileIdx;
  const totalBytes = spec
    ? Math.round(spec.sizeMb * 1024 * 1024)
    : Math.round(28 * 1024 * 1024 + tracksSeed.length * 9 * 1024 * 1024);
  const perFile = Math.max(1, Math.floor(totalBytes / tracksSeed.length));

  const id = state.nextDownloadId++;
  const files: DownloadFile[] = tracksSeed.map((_, index) => ({
    fileIndex: index,
    path: `${seedName.replace(/[/\\]/g, "_")}/${String(index + 1).padStart(2, "0")} - ${tracksSeed[index].title}.${ext}`,
    length: index === tracksSeed.length - 1 ? totalBytes - perFile * (tracksSeed.length - 1) : perFile,
    selected: explicitIdx == null ? true : explicitIdx === index,
    isAudio: true,
  }));
  // Add a non-audio extra file to mimic real album torrents (cover art).
  files.push({
    fileIndex: tracksSeed.length,
    path: `${seedName.replace(/[/\\]/g, "_")}/capa.jpg`,
    length: 480_000,
    selected: false,
    isAudio: false,
  });

  const selectedFiles = files.filter((file) => file.selected);
  const selectedBytes = selectedFiles.reduce((sum, file) => sum + file.length, 0);
  const now = Date.now();
  const download: Download = {
    id,
    name,
    infoHash: hash ?? fakeHash(`${source}:${id}`),
    status: "initializing",
    progressBytes: 0,
    totalBytes: selectedBytes,
    downloadSpeedBps: 0,
    uploadSpeedBps: 0,
    etaSecs: null,
    peers: 0,
    selectedFiles: selectedFiles.length,
    totalFiles: files.length,
    error: null,
    addedAt: now,
    completedAt: null,
    qualityLabel: label,
    sourceTitle: request.title ?? null,
  };

  state.downloads.unshift(download);
  state.downloadFiles[String(id)] = files;
  // Pending tracks are added to the library right away, mirroring the real
  // backend (streamable while downloading).
  const pending = buildPendingTracks(download, files, quality, album);
  pending.forEach((track) => {
    track.id = state.nextTrackId++;
    state.tracks.push(track);
  });
  persist();
  emitDownloads();
  emitLibrary();

  // Move from initializing to downloading shortly after.
  setTimeout(() => {
    const current = state.downloads.find((d) => d.id === id);
    if (current && current.status === "initializing") {
      current.status = "downloading";
    }
  }, 900);

  return { download: { ...download }, created: true };
}

function completeDownload(download: Download) {
  const now = Date.now();
  download.status = "completed";
  download.progressBytes = download.totalBytes;
  download.completedAt = now;
  download.downloadSpeedBps = 0;
  download.uploadSpeedBps = 0;
  download.etaSecs = null;
  download.peers = 0;
  for (const track of state.tracks) {
    if (track.downloadId === download.id) {
      track.ready = true;
      track.addedAt = now;
    }
  }
  persist();
  emitDownloads();
  emitLibrary();
}

function tick() {
  let active = false;
  let changed = false;
  for (const download of state.downloads) {
    if (download.status === "initializing") {
      active = true;
      continue;
    }
    if (download.status !== "downloading") continue;
    active = true;
    changed = true;
    const total = Math.max(1, download.totalBytes);
    // Finish in roughly 5 seconds, with a little jitter.
    const baseSpeed = total / 9;
    const jitter = 0.75 + (download.id % 5) * 0.11 + Math.random() * 0.2;
    const speed = Math.round(baseSpeed * jitter);
    download.downloadSpeedBps = speed;
    download.uploadSpeedBps = Math.round(speed * 0.06);
    download.peers = 6 + ((download.id + Math.floor(Date.now() / 1000)) % 18);
    const step = (speed * 450) / 1000;
    download.progressBytes = Math.min(total, download.progressBytes + step);
    if (download.progressBytes >= total) {
      completeDownload(download);
    } else {
      download.etaSecs = Math.max(1, Math.round((total - download.progressBytes) / speed));
    }
  }
  if (changed) {
    persist();
    emitDownloads();
  }
  return active;
}

let tickTimer: ReturnType<typeof setInterval> | null = null;

function ensureTicker() {
  if (tickTimer !== null) return;
  tickTimer = setInterval(() => {
    tick();
  }, 450);
}

// ---------------------------------------------------------------------------
// Public API used by api.ts
// ---------------------------------------------------------------------------

export async function getSettings(): Promise<Settings> {
  return {
    ...state.settings,
    qualityFilter: { ...state.settings.qualityFilter, allowedCodecs: [...state.settings.qualityFilter.allowedCodecs] },
  };
}

export async function saveQualityFilter(filter: QualityFilter): Promise<Settings> {
  await delay(120);
  state.settings.qualityFilter = {
    ...filter,
    allowedCodecs: [...filter.allowedCodecs],
  };
  persist();
  emitDownloads();
  return getSettings();
}

export async function savePreferences(seedAfterComplete: boolean): Promise<Settings> {
  await delay(120);
  state.settings.seedAfterComplete = seedAfterComplete;
  persist();
  return getSettings();
}

export async function listAddons(): Promise<InstalledAddon[]> {
  return state.addons.map((addon) => ({ ...addon, manifest: { ...addon.manifest } }));
}

export async function installAddon(urlInput: string): Promise<InstalledAddon> {
  await delay(500);
  const trimmed = urlInput.trim().replace(/^stremio:\/\//i, "https://");
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("URL inválida. Exemplo: https://addon.exemplo.com/manifest.json");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("A URL do addon deve usar http:// ou https://.");
  }
  const id = `mock.${parsed.hostname}`;
  if (state.addons.some((addon) => addon.id === id)) {
    throw new Error("Este addon já está instalado.");
  }
  const addon: InstalledAddon = {
    id,
    url: `${parsed.origin}${parsed.pathname.replace(/\/manifest\.json$/i, "").replace(/\/$/, "")}`,
    enabled: true,
    installedAt: Date.now(),
    manifest: {
      id,
      version: "0.1.0",
      name: parsed.hostname.replace(/^www\./, ""),
      description:
        "Addon adicionado na pré-visualização do navegador. Ele não é contatado de verdade: a busca e os streams reais só funcionam no aplicativo instalado.",
      types: ["music"],
      resources: ["catalog", { name: "meta", types: ["music"] }, { name: "stream", types: ["music"] }],
      catalogs: [
        {
          type: "music",
          id: "catalogo",
          name: "Catálogo",
          extra: [{ name: "search", isRequired: false, options: [] }],
        },
      ],
    },
    musicCatalogCount: 1,
    canSearch: true,
    canStream: true,
  };
  state.addons.push(addon);
  persist();
  return { ...addon, manifest: { ...addon.manifest } };
}

export async function removeAddon(id: string): Promise<boolean> {
  await delay(150);
  const before = state.addons.length;
  state.addons = state.addons.filter((addon) => addon.id !== id);
  persist();
  return state.addons.length !== before;
}

export async function setAddonEnabled(id: string, enabled: boolean): Promise<boolean> {
  const addon = state.addons.find((item) => item.id === id);
  if (!addon) return false;
  addon.enabled = enabled;
  persist();
  return true;
}

export async function searchMusic(query: string): Promise<SearchResponse> {
  await delay(320);
  const demo = state.addons.find((addon) => addon.id === DEMO_ADDON_ID);
  const errors: AddonError[] = [];
  if (!demo || !demo.enabled) {
    return { items: [], errors, scannedAddons: 0 };
  }
  const folded = query
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  const items: SearchItem[] = DEMO_ALBUMS.filter((album) => {
    if (!folded) return true;
    const haystack = [
      album.meta.name,
      album.meta.description ?? "",
      album.meta.releaseInfo ?? "",
      ...album.tracks.map((track) => track.title),
    ]
      .join(" ")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
    return folded.split(/\s+/).every((token) => haystack.includes(token));
  }).map((album) => ({
    ...album.meta,
    videos: [],
    poster: undefined,
    // Make sure the mock covers always pick the same gradient.
    addonId: DEMO_ADDON_ID,
    addonName: demo.manifest.name,
    catalogId: "destaques",
    catalogName: "Destaques",
  }));
  return { items, errors, scannedAddons: 1 };
}

export async function getMeta(addonId: string, _kind: string, id: string): Promise<MetaResponse> {
  await delay(160);
  const addon = state.addons.find((item) => item.id === addonId);
  if (!addon || !addon.enabled || addonId !== DEMO_ADDON_ID) {
    const album = demoAlbumByMetaId(id);
    if (!album) return { meta: null };
    return { meta: { ...album.meta, videos: album.tracks.map((track, index) => ({ id: `${album.meta.id}:${index}`, title: track.title, episode: index + 1 })) } };
  }
  const album = demoAlbumByMetaId(id);
  if (!album) return { meta: null };
  return {
    meta: {
      ...album.meta,
      videos: album.tracks.map((track, index) => ({
        id: `${album.meta.id}:${index}`,
        title: track.title,
        episode: index + 1,
        thumbnail: undefined,
      })),
    },
  };
}

export async function getStreams(
  addonId: string | null,
  _kind: string,
  id: string,
  _fallbackTitle?: string | null,
): Promise<StreamsResponse> {
  await delay(380);
  const filter = state.settings.qualityFilter;
  const errors: AddonError[] = [];
  const demo = state.addons.find((addon) => addon.id === DEMO_ADDON_ID);
  if (addonId && addonId !== DEMO_ADDON_ID) {
    const addon = state.addons.find((item) => item.id === addonId);
    if (!addon) {
      throw new Error("Addon não instalado.");
    }
    return { streams: [], total: 0, matching: 0, errors };
  }
  if (!demo || !demo.enabled) {
    return { streams: [], total: 0, matching: 0, errors };
  }
  const album = demoAlbumByMetaId(id);
  if (!album) {
    return { streams: [], total: 0, matching: 0, errors };
  }
  const streams = demoStreamsFor(album, filter);
  const rank = (stream: StreamItem) => {
    const tier = qualityTier(stream.quality);
    return tier === "hires" ? 4 : tier === "lossless" ? 3 : (stream.quality.bitrateKbps ?? 0) >= 256 ? 2 : 1;
  };
  streams.sort((a, b) => {
    if (a.matchesFilter !== b.matchesFilter) return a.matchesFilter ? -1 : 1;
    if (rank(b) !== rank(a)) return rank(b) - rank(a);
    return (b.seeders ?? 0) - (a.seeders ?? 0);
  });
  return {
    streams,
    total: streams.length,
    matching: streams.filter((stream) => stream.matchesFilter).length,
    errors,
  };
}

function findAlbumForRequest(request: StartDownloadRequest): { album?: DemoAlbum; spec?: DemoStreamSpec } {
  const title = request.title?.trim();
  let album = title ? DEMO_ALBUMS.find((item) => item.meta.name === title) : undefined;
  if (!album) {
    const hashMatch = request.source.match(/btih:([0-9a-fA-F]{40})/);
    if (hashMatch) {
      for (const item of DEMO_ALBUMS) {
        for (let index = 0; index < item.streams.length; index++) {
          const stream = demoStreamsFor(item, DEFAULT_FILTER)[index];
          if (stream.infoHash?.toLowerCase() === hashMatch[1].toLowerCase()) {
            album = item;
            break;
          }
        }
        if (album) break;
      }
    }
  }
  if (!album) return {};
  const albumRef = album;
  let spec: DemoStreamSpec | undefined;
  const byLabel = request.qualityLabel
    ? albumRef.streams.find((item) => buildQuality(item.codec, item).label === request.qualityLabel)
    : undefined;
  spec = byLabel ?? albumRef.streams[0];
  return { album: albumRef, spec };
}

export async function startDownload(request: StartDownloadRequest): Promise<StartDownloadResult> {
  await delay(180);
  const source = request.source.trim();
  if (!source) throw new Error("Informe um link magnético ou uma URL .torrent.");
  const lower = source.toLowerCase();
  if (!lower.startsWith("magnet:") && !lower.startsWith("http://") && !lower.startsWith("https://")) {
    if (!/^[0-9a-fA-F]{40}$/.test(source)) {
      throw new Error("Fonte inválida. Use um link magnético (magnet:?xt=urn:btih:...) ou uma URL de arquivo .torrent.");
    }
  }
  if (lower.startsWith("magnet:") && !/btih:[0-9a-zA-Z]{32,40}/.test(source)) {
    throw new Error("Link magnético inválido: não foi encontrado um info hash BitTorrent v1 (btih).");
  }
  const { album, spec } = findAlbumForRequest(request);
  const result = startDownloadInternal(request, album, spec);
  ensureTicker();
  return result;
}

export async function addMagnet(source: string): Promise<StartDownloadResult> {
  const trimmed = source.trim();
  let normalized = trimmed;
  if (/^[0-9a-fA-F]{40}$/.test(trimmed)) {
    normalized = `magnet:?xt=urn:btih:${trimmed}`;
  }
  if (!/^https?:\/\//i.test(normalized) && !/^magnet:/i.test(normalized)) {
    throw new Error("Fonte inválida. Use um link magnético (magnet:?xt=urn:btih:...) ou uma URL de arquivo .torrent.");
  }
  return startDownload({ source: normalized });
}

export async function listDownloads(): Promise<Download[]> {
  ensureTicker();
  return state.downloads.map((download) => ({ ...download }));
}

export async function getDownloadFiles(id: number): Promise<DownloadFile[]> {
  await delay(80);
  return (state.downloadFiles[String(id)] ?? []).map((file) => ({ ...file }));
}

export async function pauseDownload(id: number): Promise<void> {
  const download = state.downloads.find((item) => item.id === id);
  if (!download || download.status === "completed" || download.status === "error") return;
  download.status = "paused";
  download.downloadSpeedBps = 0;
  download.etaSecs = null;
  persist();
  emitDownloads();
}

export async function resumeDownload(id: number): Promise<void> {
  const download = state.downloads.find((item) => item.id === id);
  if (!download || download.status === "completed" || download.status === "error") return;
  download.status = "downloading";
  ensureTicker();
  persist();
  emitDownloads();
}

export async function removeDownload(id: number, deleteFiles: boolean): Promise<void> {
  await delay(140);
  state.downloads = state.downloads.filter((item) => item.id !== id);
  delete state.downloadFiles[String(id)];
  state.tracks = state.tracks.filter((track) => {
    if (track.downloadId !== id) return true;
    return !deleteFiles && track.ready;
  });
  persist();
  emitDownloads();
  emitLibrary();
}

function withStreamUrl(track: Track): Track {
  return { ...track, streamUrl: `mock://tone/${track.id}` };
}

export async function listTracks(): Promise<Track[]> {
  return state.tracks
    .filter((track) => track.ready || track.downloadId != null)
    .map((track) => withStreamUrl(track));
}

/** Mock-only helper used by api.ts to resolve `mock://tone/...` URLs. */
export function resolveMockStreamUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  if (url.startsWith("mock://tone/")) return getToneUrl();
  return url;
}

export async function setTrackFavorite(id: number, favorite: boolean): Promise<boolean> {
  const track = state.tracks.find((item) => item.id === id);
  if (!track) return false;
  track.favorite = favorite;
  persist();
  emitLibrary();
  return true;
}

export async function getLibraryStats(): Promise<LibraryStats> {
  const tracks = state.tracks.filter((track) => track.ready || track.downloadId != null);
  return {
    trackCount: tracks.length,
    totalBytes: tracks.reduce((sum, track) => sum + track.sizeBytes, 0),
    libraryBytes: tracks.filter((track) => track.ready).reduce((sum, track) => sum + track.sizeBytes, 0),
    freeSpaceBytes: 128 * 1024 * 1024 * 1024,
  };
}

export async function scanLibrary(): Promise<Track[]> {
  await delay(700);
  return listTracks();
}

export async function subscribeDownloads(listener: DownloadListener): Promise<() => void> {
  ensureTicker();
  downloadListeners.add(listener);
  listener(state.downloads.map((download) => ({ ...download })));
  return () => {
    downloadListeners.delete(listener);
  };
}

export async function subscribeLibrary(listener: LibraryListener): Promise<() => void> {
  libraryListeners.add(listener);
  return () => {
    libraryListeners.delete(listener);
  };
}
