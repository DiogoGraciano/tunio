// Gera uma versão estática do addon de demonstração em `docs/`, pronta para
// ser servida pelo GitHub Pages — assim dá para instalar o addon de teste em
// qualquer dispositivo (inclusive no APK do Android) sem rodar o servidor local:
//
//   https://diogograciano.github.io/tunio/manifest.json
//
// Uso (com o servidor local rodando em outra aba):
//   bun run examples/demo-addon/server.ts
//   bun run examples/demo-addon/export-static.ts
//
// Variáveis opcionais:
//   SOURCE=http://127.0.0.1:7010
//   PUBLIC_BASE=https://diogograciano.github.io/tunio
//   OUT=docs
//
// Como o GitHub Pages é estático, o catálogo publicado não anuncia o extra
// `search`: assim o Tunio baixa o catálogo inteiro e filtra localmente por
// nome/descrição/ano/id (a busca continua funcionando, sem rotas dinâmicas).

import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

const SOURCE = (process.env.SOURCE ?? "http://127.0.0.1:7010").replace(/\/$/, "");
const PUBLIC_BASE = (process.env.PUBLIC_BASE ?? "https://diogograciano.github.io/tunio").replace(/\/$/, "");
const OUT = process.env.OUT ?? "docs";

async function get(path: string): Promise<Response> {
  const res = await fetch(`${SOURCE}${path}`);
  if (!res.ok) throw new Error(`${path} -> HTTP ${res.status}`);
  return res;
}

async function save(relPath: string, data: string | Uint8Array): Promise<void> {
  const target = join(OUT, relPath);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, data);
  console.log(`  ${relPath}`);
}

/** Troca a origem do servidor local pela URL pública do GitHub Pages. */
function rewrite(text: string): string {
  return text.split(SOURCE).join(PUBLIC_BASE);
}

function pretty(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

console.log(`Exportando ${SOURCE} -> ${OUT}/ (URLs públicas em ${PUBLIC_BASE})`);

// ---------------------------------------------------------------------------
// Manifesto
// ---------------------------------------------------------------------------

const manifest = (await (await get("/manifest.json")).json()) as {
  id: string;
  name: string;
  description: string;
  logo: string;
  background: string;
  catalogs: Array<{ extra?: unknown[] }>;
  [key: string]: unknown;
};

manifest.id = "org.tunio.demo.pages";
manifest.name = "Tunio Demo Público (fictício)";
manifest.description =
  "Versão estática do addon de demonstração do Tunio, servida pelo GitHub Pages. " +
  "Os álbuns e torrents são fictícios (não têm pares reais). A busca é feita pelo " +
  "próprio aplicativo sobre o catálogo.";
manifest.logo = `${PUBLIC_BASE}/logo.svg`;
manifest.background = `${PUBLIC_BASE}/logo.svg`;
for (const catalog of manifest.catalogs ?? []) catalog.extra = [];

await save("manifest.json", pretty(manifest));
await save(".nojekyll", "");
await save("logo.svg", await (await get("/logo.svg")).text());

// ---------------------------------------------------------------------------
// Catálogo, metadados, streams e capas
// ---------------------------------------------------------------------------

const catalog = JSON.parse(await (await get("/catalog/music/ficticios.json")).text()) as {
  metas: Array<{ id: string; poster?: string }>;
};
await save("catalog/music/ficticios.json", rewrite(pretty(catalog)));

for (const summary of catalog.metas) {
  const id = summary.id;

  const meta = JSON.parse(await (await get(`/meta/music/${encodeURIComponent(id)}.json`)).text());
  await save(`meta/music/${id}.json`, rewrite(pretty(meta)));

  const streams = await (await get(`/stream/music/${encodeURIComponent(id)}.json`)).text();
  await save(`stream/music/${id}.json`, rewrite(pretty(JSON.parse(streams))));

  if (summary.poster) {
    const posterPath = new URL(summary.poster).pathname; // ex.: /posters/aurora-de-vidro.svg
    const fileName = posterPath.replace(/^\/+/, "");
    await save(fileName, await (await get(posterPath)).text());
  }
}

console.log(`Pronto: ${catalog.metas.length} álbuns exportados.`);
console.log(`Instale no Tunio: Addons → Instalar addon → ${PUBLIC_BASE}/manifest.json`);
