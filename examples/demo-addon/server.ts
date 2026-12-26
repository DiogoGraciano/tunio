// Tunio — addon de demonstração (servidor local)
// =============================================================================
// Servidor Bun sem dependências externas que implementa o protocolo de addons
// do Stremio (manifest + catalog + meta + stream) para o tipo "music".
//
// Uso:
//   bun run examples/demo-addon/server.ts          (porta 7010)
//   PORT=8080 bun run examples/demo-addon/server.ts
//
// Depois, no Tunio: Addons → Instalar addon → cole
//   http://127.0.0.1:7010/manifest.json
//
// IMPORTANTE: todos os álbuns, artistas e torrents abaixo são FICTÍCIOS. Os
// info hashes são gerados a partir do nome do álbum e não existem na rede
// BitTorrent — portanto os downloads não vão encontrar pares. O objetivo é
// demonstrar o formato do addon, a classificação de qualidade e a interface do
// Tunio. Para testar downloads de verdade, troque os streams por Magnet links
// de conteúdo que você tem direito de baixar (por exemplo, gravações em domínio
// público).
// =============================================================================

const PORT = Number(process.env.PORT ?? 7010);
const HOST = process.env.HOST ?? "127.0.0.1";

/** Trackers públicos incluídos nos magnets apenas para ilustrar o formato. */
const TRACKERS = [
  "tracker:udp://tracker.opentrackr.org:1337/announce",
  "tracker:udp://open.tracker.cl:1337/announce",
];

// ---------------------------------------------------------------------------
// Catálogo fictício
// ---------------------------------------------------------------------------

type DemoStreamKind = "hires" | "flac" | "mp3-320" | "mp3-128";

interface DemoStreamSpec {
  kind: DemoStreamKind;
  label: string;
  seeders: number;
  sizeMb: number;
  extension: "flac" | "mp3";
}

interface DemoAlbum {
  id: string;
  slug: string;
  artist: string;
  title: string;
  year: number;
  description: string;
  tracks: string[];
  streams: DemoStreamKind[];
}

const STREAM_SPECS: Record<DemoStreamKind, DemoStreamSpec> = {
  hires: {
    kind: "hires",
    label: "FLAC 24-bit/96 kHz",
    seeders: 148,
    sizeMb: 412,
    extension: "flac",
  },
  flac: {
    kind: "flac",
    label: "FLAC 16-bit/44.1 kHz",
    seeders: 92,
    sizeMb: 236,
    extension: "flac",
  },
  "mp3-320": {
    kind: "mp3-320",
    label: "MP3 320 kbps",
    seeders: 57,
    sizeMb: 58,
    extension: "mp3",
  },
  "mp3-128": {
    kind: "mp3-128",
    label: "MP3 128 kbps",
    seeders: 21,
    sizeMb: 24,
    extension: "mp3",
  },
};

const ALBUMS: DemoAlbum[] = [
  {
    id: "aurora-de-vidro-sessoes-do-farol",
    slug: "aurora-de-vidro",
    artist: "Aurora de Vidro",
    title: "Sessões do Farol",
    year: 2024,
    description:
      "Álbum fictício de jazz de câmara gravado ao vivo em um estúdio pequeno, com piano, contrabaixo e sopros quentes.",
    tracks: ["Farol Aceso", "Vidro e Mar", "Sessão das Três", "Aurora Baixa", "Último Navio"],
    streams: ["hires", "flac", "mp3-320", "mp3-128"],
  },
  {
    id: "triangulo-eletrico-circuitos-noturnos",
    slug: "triangulo-eletrico",
    artist: "Triângulo Elétrico",
    title: "Circuitos Noturnos",
    year: 2023,
    description:
      "Álbum fictício de synthwave com batidas analógicas, arpejos cintilantes e clima de estrada à noite.",
    tracks: ["Neon de Abril", "Circuito Aberto", "Rodovia 101", "Pulso Analógico", "Depois da Meia-Noite"],
    streams: ["flac", "mp3-320", "mp3-128"],
  },
  {
    id: "helena-duarte-caderno-de-chuva",
    slug: "helena-duarte",
    artist: "Helena Duarte",
    title: "Caderno de Chuva",
    year: 2022,
    description:
      "Álbum fictício de MPB intimista: voz e violão em canções curtas sobre quintais, janelas e tardes cinzentas.",
    tracks: ["Caderno de Chuva", "Janela do Cortiço", "Tarde Cinzenta", "Rua sem Saída", "Quintais"],
    streams: ["hires", "flac", "mp3-320"],
  },
  {
    id: "banda-horizonte-mare-alta",
    slug: "banda-horizonte",
    artist: "Banda Horizonte",
    title: "Maré Alta",
    year: 2021,
    description:
      "Álbum fictício de rock costeiro com guitarras abertas, refrões de estádio e letras sobre cais e vento sul.",
    tracks: ["Maré Alta", "Cais Velho", "Vento Sul", "Sal e Ferrugem"],
    streams: ["flac", "mp3-320"],
  },
  {
    id: "duo-neblina-noturno-em-do",
    slug: "duo-neblina",
    artist: "Duo Neblina",
    title: "Noturno em Dó",
    year: 2025,
    description:
      "Álbum fictício de piano e violoncelo em três noturnos minimalistas, gravado em alta resolução.",
    tracks: ["Noturno I — Andante", "Noturno II — Calmo", "Noturno III — Sereno"],
    streams: ["hires", "flac", "mp3-320", "mp3-128"],
  },
  {
    id: "coletivo-ipe-raizes",
    slug: "coletivo-ipe",
    artist: "Coletivo Ipê",
    title: "Raízes",
    year: 2020,
    description:
      "Álbum fictício instrumental que mistura viola caipira, flautas e percussão de mão em quatro movimentos.",
    tracks: ["Raiz", "Folha", "Tronco", "Copa"],
    streams: ["flac", "mp3-320", "mp3-128"],
  },
];

const ALBUM_BY_ID = new Map(ALBUMS.map((album) => [album.id, album]));

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": "*",
      "cache-control": "no-store",
    },
  });
}

function notFound(message: string): Response {
  return json({ error: message }, 404);
}

/** Remove acentos e converte para minúsculas, como a busca do Tunio. */
function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function albumDisplayName(album: DemoAlbum): string {
  return `${album.artist} - ${album.title}`;
}

/**
 * Gera um info hash v1 (40 hex) determinístico para o álbum + qualidade.
 * É apenas um identificador de exemplo: não corresponde a nenhum torrent real.
 */
function demoInfoHash(album: DemoAlbum, spec: DemoStreamSpec): string {
  const hasher = new Bun.CryptoHasher("sha1");
  hasher.update(`tunio-demo-addon:${album.id}:${spec.kind}`);
  const digest = hasher.digest("hex");
  return digest.slice(0, 40);
}

function streamFileName(album: DemoAlbum, spec: DemoStreamSpec): string {
  const quality = spec.label.replace(/\s+/g, " ").replace(/\//g, "-");
  return `${album.artist} - ${album.title} [${quality}].${spec.extension}`;
}

// ---------------------------------------------------------------------------
// Representações do protocolo Stremio
// ---------------------------------------------------------------------------

function catalogMetas(origin: string, albums: DemoAlbum[]) {
  return albums.map((album) => ({
    id: album.id,
    type: "music",
    name: albumDisplayName(album),
    poster: `${origin}/posters/${album.slug}.svg`,
    description: album.description,
    releaseInfo: String(album.year),
    genres: ["Fictício"],
    addon: "Tunio Demo",
  }));
}

function fullMeta(origin: string, album: DemoAlbum) {
  const poster = `${origin}/posters/${album.slug}.svg`;
  return {
    id: album.id,
    type: "music",
    name: albumDisplayName(album),
    poster,
    background: poster,
    description: album.description,
    releaseInfo: String(album.year),
    genres: ["Fictício"],
    videos: album.tracks.map((title, index) => ({
      id: `${album.id}:${index + 1}`,
      title,
      episode: index + 1,
      released: `${album.year}-01-01T00:00:00.000Z`,
      thumbnail: poster,
    })),
  };
}

function streamEntries(album: DemoAlbum) {
  return album.streams.map((kind) => {
    const spec = STREAM_SPECS[kind];
    const fileName = streamFileName(album, spec);
    return {
      name: `Tunio Demo\n${spec.label}`,
      title: `${albumDisplayName(album)} [${spec.label}]`,
      description: `Álbum fictício · ${album.tracks.length} faixas · .${spec.extension}`,
      // Formato canônico do Stremio para torrents: infoHash + trackers em
      // `sources`. O cliente monta o magnet link sozinho. Um campo `url` com
      // "magnet:?xt=..." também funcionaria.
      infoHash: demoInfoHash(album, spec),
      seeders: spec.seeders,
      behaviorHints: {
        filename: fileName,
        videoSize: spec.sizeMb * 1024 * 1024,
      },
      sources: TRACKERS,
    };
  });
}

// ---------------------------------------------------------------------------
// SVGs (logo e capas geradas na hora, sem arquivos estáticos)
// ---------------------------------------------------------------------------

const COVER_PALETTES: [string, string, string][] = [
  ["#a855f7", "#d946ef", "#fb7185"],
  ["#fb7185", "#f97316", "#fbbf24"],
  ["#38bdf8", "#6366f1", "#a855f7"],
  ["#34d399", "#0ea5e9", "#6366f1"],
  ["#f472b6", "#a855f7", "#312e81"],
  ["#f59e0b", "#ef4444", "#9f1239"],
];

function initialsOf(text: string): string {
  const words = fold(text)
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  if (words.length === 0) return "♪";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function posterSvg(album: DemoAlbum): string {
  const index = ALBUMS.findIndex((item) => item.id === album.id);
  const [a, b, c] = COVER_PALETTES[(index >= 0 ? index : 0) % COVER_PALETTES.length];
  const initials = initialsOf(album.title);
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${a}"/>
      <stop offset="0.55" stop-color="${b}"/>
      <stop offset="1" stop-color="${c}"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.2" cy="0.15" r="0.8">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.38"/>
      <stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="600" height="600" fill="url(#bg)"/>
  <rect width="600" height="600" fill="url(#glow)"/>
  <circle cx="430" cy="430" r="190" fill="none" stroke="#ffffff" stroke-opacity="0.22" stroke-width="3"/>
  <circle cx="430" cy="430" r="120" fill="none" stroke="#ffffff" stroke-opacity="0.16" stroke-width="3"/>
  <circle cx="430" cy="430" r="46" fill="#0d0a1c" fill-opacity="0.35"/>
  <text x="46" y="500" font-family="system-ui, -apple-system, 'Segoe UI', sans-serif" font-size="150" font-weight="800" fill="#ffffff" letter-spacing="-4">${escapeXml(initials)}</text>
  <text x="48" y="548" font-family="system-ui, -apple-system, 'Segoe UI', sans-serif" font-size="24" font-weight="600" fill="#ffffff" fill-opacity="0.86">${escapeXml(album.artist)}</text>
</svg>`;
}

function logoSvg(): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 64 64">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#a855f7"/>
      <stop offset="0.55" stop-color="#d946ef"/>
      <stop offset="1" stop-color="#fb7185"/>
    </linearGradient>
  </defs>
  <rect width="64" height="64" rx="16" fill="#0d0a1c"/>
  <circle cx="32" cy="32" r="21" fill="none" stroke="url(#g)" stroke-width="3.5" opacity="0.55"/>
  <circle cx="32" cy="32" r="13" fill="url(#g)"/>
  <path d="M27 22v20a4 4 0 1 1-2.5-3.7V25l12-2.6V35a4 4 0 1 1-2.5-3.7V18.8z" fill="#ffffff" transform="translate(2 2)"/>
</svg>`;
}

function svgResponse(svg: string): Response {
  return new Response(svg, {
    headers: {
      "content-type": "image/svg+xml; charset=utf-8",
      "access-control-allow-origin": "*",
      "cache-control": "public, max-age=3600",
    },
  });
}

// ---------------------------------------------------------------------------
// Rotas
// ---------------------------------------------------------------------------

function manifest(origin: string) {
  return {
    id: "org.tunio.demo.music",
    version: "1.0.0",
    name: "Tunio Demo (fictício)",
    description:
      "Addon de demonstração com álbuns fictícios para testar catálogo, busca, classificação de qualidade e a interface do Tunio. Os torrents são exemplos e não têm pares reais.",
    logo: `${origin}/logo.svg`,
    background: `${origin}/logo.svg`,
    types: ["music"],
    resources: [
      "catalog",
      { name: "meta", types: ["music"] },
      { name: "stream", types: ["music"] },
    ],
    catalogs: [
      {
        type: "music",
        id: "ficticios",
        name: "Álbuns fictícios",
        extra: [{ name: "search", isRequired: false, options: [] }],
      },
    ],
    idPrefixes: ALBUMS.map((album) => album.id),
    behaviorHints: { adult: false },
  };
}

function handleCatalog(origin: string, catalogId: string, extrasSegment: string | undefined): Response {
  if (catalogId !== "ficticios") {
    return notFound(`Catálogo desconhecido: ${catalogId}`);
  }
  const params = new URLSearchParams(extrasSegment ?? "");
  const query = fold((params.get("search") ?? "").trim());
  const skipRaw = Number(params.get("skip") ?? "0");
  const skip = Number.isFinite(skipRaw) && skipRaw > 0 ? Math.floor(skipRaw) : 0;

  let albums = ALBUMS;
  if (query) {
    const tokens = query.split(/\s+/).filter(Boolean);
    albums = albums.filter((album) => {
      const haystack = fold(
        [
          albumDisplayName(album),
          album.description,
          String(album.year),
          ...album.tracks,
          ...album.streams.map((kind) => STREAM_SPECS[kind].label),
        ].join(" "),
      );
      return tokens.every((token) => haystack.includes(token));
    });
  }

  const page = albums.slice(skip, skip + 24);
  return json({ metas: catalogMetas(origin, page) });
}

function handleMeta(origin: string, id: string): Response {
  const album = ALBUM_BY_ID.get(id);
  if (!album) return notFound(`Álbum não encontrado: ${id}`);
  return json({ meta: fullMeta(origin, album) });
}

function handleStream(id: string): Response {
  // Aceita tanto o id do álbum quanto o id de uma faixa ("album:3").
  const albumId = id.includes(":") ? id.slice(0, id.indexOf(":")) : id;
  const album = ALBUM_BY_ID.get(albumId);
  if (!album) return notFound(`Álbum não encontrado: ${albumId}`);
  return json({ streams: streamEntries(album) });
}

function route(request: Request): Response {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "GET, OPTIONS",
        "access-control-allow-headers": "content-type",
      },
    });
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return json({ error: "Método não permitido. Use GET." }, 405);
  }

  // A origem é derivada da requisição para que o addon funcione em qualquer
  // host/porta (127.0.0.1, localhost, IP da rede local etc.).
  const url = new URL(request.url);
  const origin = url.origin;
  let pathname: string;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return json({ error: "URL inválida." }, 400);
  }

  if (pathname === "/" || pathname === "/health") {
    return json({
      name: "Tunio Demo Addon",
      manifest: `${origin}/manifest.json`,
      install: `Cole ${origin}/manifest.json em Addons → Instalar addon`,
    });
  }
  if (pathname === "/manifest.json") {
    return json(manifest(origin));
  }
  if (pathname === "/logo.svg") {
    return svgResponse(logoSvg());
  }

  const posterMatch = pathname.match(/^\/posters\/([a-z0-9-]+)\.svg$/i);
  if (posterMatch) {
    const album = ALBUMS.find((item) => item.slug === posterMatch[1]);
    if (!album) return notFound("Capa não encontrada.");
    return svgResponse(posterSvg(album));
  }

  // /catalog/{type}/{id}[/{extras}].json
  const catalogMatch = pathname.match(/^\/catalog\/(music)\/([^/]+?)(?:\/(.+?))?\.json$/i);
  if (catalogMatch) {
    return handleCatalog(origin, catalogMatch[2], catalogMatch[3]);
  }

  // /meta/{type}/{id}.json
  const metaMatch = pathname.match(/^\/meta\/(music)\/(.+)\.json$/i);
  if (metaMatch) {
    return handleMeta(origin, metaMatch[2]);
  }

  // /stream/{type}/{id}.json
  const streamMatch = pathname.match(/^\/stream\/(music)\/(.+)\.json$/i);
  if (streamMatch) {
    return handleStream(streamMatch[2]);
  }

  return notFound("Rota não encontrada. Consulte / para ver os endpoints disponíveis.");
}

const server = Bun.serve({
  port: PORT,
  hostname: HOST,
  fetch: route,
  error(error) {
    console.error("[demo-addon] erro inesperado:", error);
    return json({ error: "Erro interno no addon de demonstração." }, 500);
  },
});

console.log("┌──────────────────────────────────────────────────────────────┐");
console.log("│  Tunio Demo Addon (conteúdo fictício)                        │");
console.log("└──────────────────────────────────────────────────────────────┘");
console.log(`  Manifest:  http://${HOST}:${server.port}/manifest.json`);
console.log(`  Catálogos: http://${HOST}:${server.port}/catalog/music/ficticios.json`);
console.log("");
console.log("  No Tunio: Addons → Instalar addon → cole a URL do manifesto.");
console.log("  Lembrete: os torrents deste addon são fictícios e não baixam.");
console.log("  Pressione Ctrl+C para encerrar.");
