# Tunio

[![Release](https://github.com/DiogoGraciano/tunio/actions/workflows/release.yml/badge.svg)](https://github.com/DiogoGraciano/tunio/actions/workflows/release.yml)
[![CI](https://github.com/DiogoGraciano/tunio/actions/workflows/ci.yml/badge.svg)](https://github.com/DiogoGraciano/tunio/actions/workflows/ci.yml)

**Sua música, do seu jeito.** O Tunio é um aplicativo de música no estilo Stremio, feito em
Rust + Tauri v2, que instala addons de torrents, pesquisa álbuns, destaca a qualidade das fontes
(FLAC/lossless, Hi-Res, MP3 etc.), baixa via BitTorrent e toca as faixas em um player integrado.

Roda em **Android**, **Linux**, **Windows** e **macOS** (build universal) a partir do mesmo código.
Cada push na `main` gera automaticamente uma tag `vX.Y.Z` e uma GitHub Release com os instaladores
de todas as plataformas — veja [Releases](https://github.com/DiogoGraciano/tunio/releases).

> **Aviso legal:** o Tunio é um cliente genérico. Ele **não inclui** catálogo, addons, torrents
> nem conteúdo de nenhuma espécie. Você instala os addons que quiser e informa os links magnéticos
> ou arquivos `.torrent` que quiser baixar. Use apenas fontes e arquivos que você tem o direito
> de acessar, respeitando as leis de direitos autorais do seu país. Os addons são servidores
> externos que você escolhe contatar — instale apenas fontes confiáveis.

---

## Recursos

- **Buscar música** — agrega catálogos e busca por texto em todos os addons ativos, com
  deduplicação de resultados e tolerância a acentos.
- **Detalhe do álbum** — capa, descrição, faixas e todas as fontes torrent encontradas, com
  filtro "Só compatíveis", badge de qualidade, tamanho, seeders e ordenação (compatíveis primeiro,
  depois qualidade e seeders).
- **Filtro de qualidade** — presets (Tudo, Lossless, Hi-Res, FLAC, MP3 320, CD 16/44.1) e
  controles finos: somente lossless, somente Hi-Res, codecs permitidos, bitrate mínimo, bit depth
  mínimo e taxa de amostragem mínima. O filtro **destaca e ordena**, não bloqueia: qualquer fonte
  continua podendo ser baixada manualmente.
- **Downloads** — progresso, velocidade, ETA, peers, abas (Todos / Em andamento / Concluídos),
  pausar, retomar, cancelar e remover (com opção de apagar os arquivos do disco). Também lista os
  arquivos internos de cada torrent.
- **Magnet / .torrent direto** — cole um link magnético, um info hash de 40 caracteres ou a URL
  de um `.torrent` sem passar por addon.
- **Biblioteca** — faixas prontas (inclusive as que ainda estão baixando), busca local, filtros
  Todas / Favoritas / Lossless / Hi-Res, favoritar, atualizar/reencontrar arquivos na pasta de
  downloads e tocar tudo.
- **Player** — fila, tocar/pausar, anterior/próxima, aleatório, repetir (desligado / tudo / uma),
  barra de progresso, volume, favorito e destaque da faixa em reprodução. Streaming com suporte a
  `Range` enquanto o torrent ainda baixa e barras de progresso das faixas em andamento.
- **Addons** — instalar pela URL do `manifest.json`, ativar/desativar, copiar URL, remover com
  confirmação e aviso quando o addon não declara fontes torrent.
- **Ajustes** — filtro de qualidade com pré-visualização em tempo real de exemplos, "semear após
  concluir" e caminhos das pastas de downloads e de dados do aplicativo.
- **Interface** — tema escuro violeta/fúcsia, layout responsivo (sidebar no desktop, barra
  inferior no celular), toasts, modais e estados vazios/carregamento em pt-BR.

No **navegador** (`bun run dev` sem Tauri) a interface usa uma camada simulada com um addon de
demonstração fictício, downloads que duram ~5 segundos e um tom de áudio gerado em memória. Essa
camada existe só para pré-visualizar a UI; **nada dela vai para o aplicativo real**, que começa sem
nenhum addon instalado.

---

## Stack

| Camada | Tecnologia |
| --- | --- |
| App desktop/mobile | Tauri v2 |
| Backend | Rust, `librqbit` (BitTorrent), `rusqlite` (SQLite embutido), `reqwest` (rustls), `axum` (servidor local de streaming), `lofty` (tags/metadados), `fs2` |
| Frontend | React 19, TypeScript, Vite 8, `lucide-react`, Bun |
| Dados | SQLite em `app_data_dir/tunio.db`; áudio na pasta de downloads |

## Estrutura do projeto

```
.
├── .github/
│   ├── workflows/              # ci.yml (testes) e release.yml (tag + builds + GitHub Release)
│   └── scripts/release-version.mjs  # próxima versão semver a partir dos commits
├── src/                        # Frontend React
│   ├── App.tsx                 # Estado global, navegação, eventos, modais
│   ├── views/                  # SearchView, DownloadsView, LibraryView, AddonsView, SettingsView
│   ├── components/             # PlayerBar, CoverArt, Modal, Toasts, Sidebar, MobileNav, ...
│   ├── lib/
│   │   ├── api.ts              # Ponte única: comandos Tauri ou mock do navegador
│   │   ├── mock.ts             # Backend simulado usado só fora do Tauri
│   │   ├── player.tsx          # Contexto do player (fila, shuffle, repeat, áudio)
│   │   ├── format.ts           # Formatação, filtro de qualidade, qualidade → tier
│   │   └── types.ts            # Contratos espelhando o backend
│   └── styles.css              # Tema e responsividade
├── src-tauri/                  # Backend Rust + configuração Tauri
│   ├── src/
│   │   ├── lib.rs / main.rs    # Entrada e registro dos comandos Tauri
│   │   ├── core.rs             # AppCore: estado compartilhado, preferências, biblioteca
│   │   ├── commands.rs         # Comandos expostos ao frontend
│   │   ├── addons.rs           # Protocolo Stremio (manifest/catalog/meta/stream)
│   │   ├── quality.rs          # Parser e filtro de qualidade de áudio
│   │   ├── torrent.rs          # Motor BitTorrent (librqbit), watcher e eventos
│   │   ├── stream_server.rs    # Servidor HTTP local com Range para o player
│   │   ├── metadata.rs         # Leitura de tags (lofty) e metadados
│   │   ├── db.rs               # Persistência SQLite
│   │   ├── models.rs / error.rs
│   │   └── ...
│   ├── capabilities/           # Permissões Tauri
│   ├── icons/                  # Ícones gerados (desktop, Android, iOS)
│   └── tauri.conf.json         # Janela, CSP, bundle
├── examples/demo-addon/        # Addon de demonstração (Bun, conteúdo fictício) + export-static.ts
├── examples/test-seeder/       # Seeder local (libtorrent) para testar downloads BitTorrent
├── docs/                       # Addon de demonstração estático (servido pelo GitHub Pages)
├── src-tauri/gen/android/      # Projeto Android (customizado: ver notas na seção Android)
├── public/                     # Logo SVG
└── package.json
```

## Como rodar

### Pré-requisitos

- **Bun** (1.1+) e dependências instaladas com `bun install`.
- **Rust** estável (1.80+).
- **Linux (desktop):** bibliotecas de desenvolvimento do Tauri v2 — `webkit2gtk-4.1`,
  `libayatana-appindicator3` (opcional), `librsvg2`, compilador C e `pkg-config`. Para **tocar
  áudio**, o WebKitGTK usa GStreamer: instale também os plugins — no Arch, `gst-plugins-good` e
  `gst-libav`; no Debian/Ubuntu, `gstreamer1.0-plugins-good` e `gstreamer1.0-libav` (o `.deb`
  gerado já os lista em `Recommends`). Sem `gst-plugins-good` (que fornece o `autoaudiosink`) a
  reprodução falha com "GStreamer element autoaudiosink not found".
- **Windows (desktop):** Visual Studio Build Tools (MSVC) e WebView2 (já vem no Windows 11).
- **Android:** Android Studio/SDK (platform + build-tools), NDK, Java 17+ e os alvos Rust
  instalados por `bun run tauri android init` (`aarch64-linux-android`, `armv7-linux-androideabi`,
  `i686-linux-android`, `x86_64-linux-android`).

### Desenvolvimento

```bash
bun install

bun run dev          # só o frontend, em http://localhost:1420 (usa o backend simulado)
bun run tauri dev    # aplicativo real com o backend Rust
bun run build        # type-check (tsc) + build de produção do frontend em dist/
```

> O `tauri dev` sobe o Vite em `127.0.0.1:1420` (porta fixa). Encerre um `bun run dev` que já
> esteja usando a porta antes de rodá-lo.

### Build desktop

```bash
bun run tauri build                     # gera os pacotes da plataforma atual
bun run tauri build --bundles deb       # Linux: só .deb (também há rpm, appimage…)
bun run tauri build --bundles nsis      # Windows: instalador NSIS (no Windows)
```

Os artefatos ficam em `src-tauri/target/release/bundle/`.

### Android

```bash
export ANDROID_HOME="$HOME/Android/Sdk"
export NDK_HOME="$ANDROID_HOME/ndk/27.1.12297006"   # ajuste para a versão instalada
export JAVA_HOME=/usr/lib/jvm/java-21-openjdk       # Java 17+ (ajuste ao seu sistema)

bun run tauri android init      # uma única vez: cria src-tauri/gen/android
bun run tauri android dev       # roda em emulador/dispositivo conectado
bun run tauri android build --apk --debug            # APK de debug
bun run tauri android build --apk                    # APK de release (precisa de assinatura)
# Para um ABI específico: bun run tauri android build --apk --target aarch64
```

O APK fica em `src-tauri/gen/android/app/build/outputs/apk/`. O app usa a pasta privada do
aplicativo para os downloads no Android (não exige permissão de armazenamento). O servidor local
de streaming escuta em `http://127.0.0.1:<porta aleatória>` e o projeto gerado em
`src-tauri/gen/android/app/build.gradle.kts` deixa `usesCleartextTraffic = "true"` também em
release, porque tanto esse servidor local quanto addons em `http://` usam tráfego sem TLS.

> **Nota sobre o SDK e o projeto gerado:** o template criado pelo `tauri android init` é
> ajustado neste repositório em três arquivos:
>
> - `src-tauri/gen/android/app/build.gradle.kts` — `compileSdk = 36` e `targetSdk = 36` (o
>   template usa 37, mas o platform estável disponível no SDK Manager é o 36; se o seu SDK já
>   tiver o 37, pode voltar para 37) e `usesCleartextTraffic = "true"` também em release.
> - `src-tauri/gen/android/app/src/main/java/app/tunio/desktop/MainActivity.kt` — ícones claros
>   nas barras do sistema (o app é sempre escuro) e tratamento do teclado virtual (IME): em modo
>   edge-to-edge o teclado não redimensiona a WebView sozinho, então a área do IME vira padding
>   inferior do contêiner para que os modais fiquem visíveis acima do teclado.
> - `src-tauri/gen/android/app/src/main/AndroidManifest.xml` — `windowSoftInputMode="adjustResize"`
>   na `MainActivity`.
>
> Se você rodar `tauri android init` de novo (ou apagar `gen/android`), reaplique esses ajustes.

### Addon de demonstração

```bash
bun run examples/demo-addon/server.ts      # http://127.0.0.1:7010 (porta via PORT=...)
```

Depois, no Tunio: **Addons → Instalar addon → `http://127.0.0.1:7010/manifest.json`**
(no emulador Android, use `http://10.0.2.2:7010/manifest.json`).

**Addon público de teste (sem rodar nada):** a versão estática do addon fica em `docs/`, publicada
pelo GitHub Pages — dá para instalar em qualquer dispositivo, inclusive no APK do Android:

```text
https://diogograciano.github.io/tunio/manifest.json
```

Ela serve os mesmos 6 álbuns fictícios (catálogo, metadados, streams, capas e logo). Como o Pages
é estático, o catálogo não anuncia o extra `search`: o Tunio baixa o catálogo inteiro e filtra
localmente por nome, descrição, ano e id — a busca funciona para artista/álbum/descrição/ano, mas
não por nome de faixa. Para regenerar `docs/` depois de mudar o addon:

```bash
bun run examples/demo-addon/server.ts &        # servidor local em outra aba/processo
bun run examples/demo-addon/export-static.ts   # reescreve docs/ com a URL pública
```

O addon serve manifesto, catálogo com busca, metadados, fontes, capas SVG e logo, tudo com álbuns
e torrents **fictícios** (veja [examples/demo-addon](examples/demo-addon/server.ts)). Ele é útil
para testar instalação, busca, classificação de qualidade e filtros; os info hashes gerados não
existem na rede BitTorrent, então os downloads não vão encontrar pares. Para baixar de verdade,
aponte os streams para magnets de conteúdo que você tem direito de baixar.

---

## Releases automáticas e CI (GitHub Actions)

O repositório tem dois workflows em [`.github/workflows`](.github/workflows):

| Workflow | Quando roda | O que faz |
| --- | --- | --- |
| `release.yml` | push na `main` ou manual (`workflow_dispatch`) | calcula a próxima versão, commita o bump, cria a tag `vX.Y.Z`, builda Linux, Windows, macOS e Android e publica os artefatos em uma GitHub Release |
| `ci.yml` | pull requests e manual | `bun run build` (tsc + vite) e `cargo test` (65 testes) |

### Versionamento e tags automáticas

O job `prepare` roda [`.github/scripts/release-version.mjs`](.github/scripts/release-version.mjs),
que lê os commits desde a última tag `v*` seguindo Conventional Commits:

| Commits desde a última tag | Incremento | Exemplo |
| --- | --- | --- |
| `feat:` ou `feat(escopo):` | minor | `0.1.0` → `0.2.0` |
| qualquer outro (`fix:`, `docs:`, `chore:`…) | patch | `0.1.0` → `0.1.1` |
| `!:` no título ou `BREAKING CHANGE` no corpo | major | `0.1.0` → `1.0.0` |
| primeiro push, sem nenhuma tag | usa a versão atual do `package.json` | `v0.1.0` |
| nenhum commit novo | não cria release | — |

O script atualiza `package.json`, `src-tauri/tauri.conf.json` e `src-tauri/Cargo.toml`; em seguida
o workflow commita `chore(release): vX.Y.Z [skip ci]`, cria a tag anotada `vX.Y.Z` e empurra o
commit e a tag para a `main`. Os jobs de build fazem checkout dessa tag, então o nome dos
artefatos e a versão dentro do app batem com a tag. Reexecutar o workflow para o mesmo push
reutiliza a tag existente e republica os artefatos.

Para forçar um incremento maior, rode o workflow **Release** manualmente
(`Actions → Release → Run workflow`) escolhendo `auto`, `patch`, `minor` ou `major`. O push feito
pelo `GITHUB_TOKEN` não dispara o workflow de novo, então não há loop.

### O que é publicado em cada release

| Plataforma | Runner | Artefatos |
| --- | --- | --- |
| Linux | `ubuntu-24.04` | `.deb`, `.rpm`, `.AppImage` |
| Windows | `windows-latest` | instalador NSIS `.exe`, `.msi` |
| macOS | `macos-latest` | `.dmg` universal (Apple Silicon + Intel) |
| Android | `ubuntu-24.04` | APK debug universal (`arm64-v8a` + `x86_64`), assinado com a chave de debug |

Detalhes e limitações dos builds:

- **AppImage**: o runner monta o AppImage com `APPIMAGE_EXTRACT_AND_RUN=1` (funciona sem FUSE).
  Para o usuário final: `chmod +x Tunio_*.AppImage && ./Tunio_*.AppImage`; em Ubuntu 24.04+ pode
  ser necessário instalar `libfuse2t64` (ou rodar com `--appimage-extract-and-run`).
- **Assinatura**: os builds de macOS e Windows não são assinados (não há certificado configurado).
  O macOS pode pedir para liberar o app em "Privacidade e Segurança" e o Windows pode exibir o
  aviso do SmartScreen. Para assinar, adicione os certificados como secrets e passe-os ao
  `tauri build` (`APPLE_CERTIFICATE`, `APPLE_SIGNING_IDENTITY`, `TAURI_SIGNING_PRIVATE_KEY` etc.).
- **Android**: o APK publicado é de debug (instalável, assinado com a chave de debug) porque um
  APK/AAB de release assinado exige um keystore próprio. Para gerar um release assinado, crie
  `src-tauri/gen/android/keystore.properties` (fora do git) ou configure os secrets e rode
  `bun run tauri android build --apk --target aarch64`.
- Os workflows fixam `ubuntu-24.04` (e não `ubuntu-latest`) para manter o build reproduzível
  enquanto o runner padrão muda de versão.

---

## Fontes para testar downloads BitTorrent

O Tunio só baixa o que você manda baixar: cole um link magnético, um info hash ou a URL de um
`.torrent` em **Novo magnet** (telas Buscar ou Downloads). Para testar o fluxo completo
(metadados → seleção de áudio → download → Biblioteca → player), estas são opções lícitas:

### 1. Seeder local (rápido, offline e determinístico)

[`examples/test-seeder/seed.py`](examples/test-seeder/seed.py) gera dois tons WAV, cria um
`.torrent`, sobe um tracker HTTP mínimo e semeia tudo em `127.0.0.1`:

```bash
python3 examples/test-seeder/seed.py     # requer libtorrent: pip install libtorrent
```

Em outra aba/terminal, no Tunio: **Novo magnet → `http://127.0.0.1:7021/test.torrent`**. O
download (~1,8 MB) conclui em segundos; as faixas *01 Tom 440 Hz* e *02 Tom 660 Hz* aparecem na
Biblioteca como `WAV 16-bit/44.1 kHz` e podem ser tocadas na hora. `Ctrl+C` encerra o seeder.

### 2. Open License Music 2008-2013 (Jamendo) — catálogo real, licenças abertas

Pacote do [Academic Torrents](https://academictorrents.com/details/3dc75c809c528b32b77d3081af3542892c85529b)
com 2.733 MP3 + 438 OGG (12,94 GB) de artistas da Jamendo sob licenças Creative Commons, com
seeders ativos (testado no Tunio: metadados resolvidos, ~9 MB/s com 4 pares):

```text
magnet:?xt=urn:btih:3dc75c809c528b32b77d3081af3542892c85529b&tr=https%3A%2F%2Facademictorrents.com%2Fannounce.php&tr=udp%3A%2F%2Ftracker.coppersurfer.tk%3A6969&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce
```

> É grande: o Tunio seleciona os 3.171 arquivos de áudio (12,9 GB). Use para observar progresso,
> velocidade e peers e cancele quando quiser — não precisa baixar tudo.

### 3. Por que não recomendamos os torrents do Archive.org

Itens de domínio público/Creative Commons do [archive.org](https://archive.org) (por exemplo
*The Open Goldberg Variations*, de Kimiko Ishizaka, CC0, ou gravações 78 rpm de domínio público)
têm `.torrent` em `https://archive.org/download/<id>/<id>_archive.torrent`. O Tunio lê o
`.torrent` e seleciona os arquivos de áudio corretamente, **mas** os enxames do archive.org hoje
não têm seeders: o download é servido por *web seeds* (BEP 19, `url-list`), recurso que o
`librqbit` ainda não implementa. Na prática, o download fica em 0 peers. Use as opções 1 e 2 para
testar.

### Dica: outros torrents

Qualquer `.torrent`/magnet de conteúdo que você tenha direito de baixar funciona: torrents com
arquivos de áudio soltos (`.flac`, `.mp3`, `.wav`, `.ogg`, `.m4a`, `.opus`…) são selecionados
automaticamente (e filtrados pelo filtro de qualidade quando ativo). Torrents só com vídeo ou
arquivos compactados são recusados com "Nenhum arquivo de áudio encontrado neste torrent.".

---

## Como funciona

### Fluxo

1. **Addon** — você informa a URL do `manifest.json`. O backend baixa, valida (precisa declarar
   música) e guarda o manifesto normalizado no SQLite.
2. **Busca** — o backend consulta os catálogos de todos os addons ativos em paralelo (limite de 8
   requisições simultâneas, timeout de 15 s). Catálogos com extra `search` recebem a consulta na
   URL; os demais são filtrados localmente. Erros de um addon não impedem os outros.
3. **Fontes** — `GET /stream/music/{id}.json` de cada addon. Cada stream vira um link magnético
   (ou URL `.torrent`) e é classificado pelo parser de qualidade. Fontes são ordenadas por:
   compatível com o filtro → tier de qualidade (Hi-Res > Lossless > bitrate) → seeders.
4. **Download** — o magnet/`.torrent` é adicionado ao `librqbit`; ao resolver os metadados, o
   Tunio seleciona os arquivos de áudio (respeitando o filtro de qualidade quando ativo, ou todos
   os arquivos de áudio), começa o download e passa a acompanhar progresso a cada ~700 ms.
   Metadados de áudio são lidos com `lofty` para atualizar a qualidade real e a biblioteca.
5. **Reprodução** — o player pede `GET http://127.0.0.1:<porta>/stream/{token}/{track_id}` a um
   servidor Axum local (porta aleatória, token secreto por sessão), que serve o arquivo do disco
   com suporte a `Range`. Enquanto o torrent não termina, o áudio é servido pelo `FileStream` do
   librqbit, que busca apenas as peças necessárias.
6. **Eventos** — o backend emite `downloads://updated` (lista completa de downloads) e
   `library://updated` para o frontend, que mantém o estado reativo sem polling.

### Backend (módulos em `src-tauri/src`)

| Módulo | Responsabilidade |
| --- | --- |
| `core.rs` (`AppCore`) | Estado compartilhado (`Arc<Db>`, `AddonManager`, `TorrentManager`, `StreamServer`, preferências). Inicializado no `setup` do Tauri. |
| `commands.rs` | Comandos `#[tauri::command]` usados pelo frontend (`search_music`, `get_streams`, `start_download`, `add_magnet`, `list_tracks`, `set_track_favorite`, `scan_library`…). |
| `addons.rs` | Normalização de URL/manifesto, cliente HTTP, catálogo com cache curto, meta, streams, montagem de magnet e classificação de qualidade dos streams. |
| `quality.rs` | Parser de codec/bitrate/bit depth/sample rate a partir de nomes e títulos + `QualityFilter`. |
| `torrent.rs` | Sessão librqbit, adição de torrents, seleção de arquivos, watcher de progresso, pausa/retomada/remoção, eventos e finalização de faixas. |
| `stream_server.rs` | Servidor Axum local tokenizado, `Range` (inclusive sufixo), arquivos completos ou em andamento. |
| `metadata.rs` | Sondagem de tags com `lofty` (codec, bit depth, sample rate, duração, título, artista, álbum) e fallback pelo nome do arquivo. |
| `db.rs` | SQLite: addons, downloads, arquivos, faixas, configurações. |

### Armazenamento e eventos

- **Banco:** `tunio.db` em `app_data_dir` (ex.: `~/.local/share/app.tunio.desktop/` no Linux).
- **Downloads:** por padrão `~/Música/Tunio` (Linux), pasta de músicas do usuário (Windows) ou
  `app_data_dir/downloads` (Android). Se a pasta preferida não puder ser criada, usa
  `app_data_dir/downloads`.
- **Preferências:** filtro de qualidade e `seedAfterComplete` ("Semear após concluir").
- **DHT:** o estado do DHT do BitTorrent é persistido em `app_data_dir/dht.json` (em vez do
  diretório de configuração do sistema, que não existe no Android).
- **Remoção:** remover um download sem marcar "Excluir também os arquivos do disco" mantém os
  arquivos e as faixas já prontas na Biblioteca (o botão "Atualizar" reencontra arquivos de áudio
  colocados manualmente na pasta de downloads). Marcando a opção, arquivos e faixas são apagados.
- **Eventos Tauri:** `downloads://updated` (payload `Download[]`) e `library://updated`.

### Player

O estado do player vive em `src/lib/player.tsx` (`PlayerProvider` + hook `usePlayer`): fila,
índice atual, aleatório, repetição (`off` / `all` / `one`), volume, tempo e estado de reprodução
com um `<audio>` criado fora do DOM. A reprodução usa a URL retornada por `list_tracks`
(`streamUrl`). No modo simulado do navegador, `mock://tone/<id>` é resolvido para um WAV gerado em
memória, o que permite testar play, progresso e fila sem backend.

---

## Formato de addon (Stremio, música)

O Tunio fala o protocolo de addons do Stremio para o tipo `music`. A URL base é a URL do
`manifest.json` sem o sufixo `/manifest.json` (aceita também `stremio://…`, convertido para
`https://`).

### Endpoints

| Recurso | Requisição |
| --- | --- |
| Manifesto | `GET {base}/manifest.json` |
| Catálogo | `GET {base}/catalog/music/{catalogId}.json` |
| Busca | `GET {base}/catalog/music/{catalogId}/search={termo}.json` (e `skip={n}` opcional) |
| Metadados | `GET {base}/meta/music/{id}.json` → `{ "meta": { … } }` |
| Streams | `GET {base}/stream/music/{id}.json` → `{ "streams": [ … ] }` |

O termo de busca chega percent-encoded (ex.: `search=Aurora%20de%20Vidro`) e os extras são unidos
com `&` na ordem `search`, `skip`. Catálogos sem extra `search` são filtrados localmente pelo
nome/descrição/ano/id, sem acentos e sem diferenciar maiúsculas.

### Manifesto (exemplo)

```json
{
  "id": "org.exemplo.musica",
  "version": "1.0.0",
  "name": "Meu Addon de Música",
  "description": "Catálogo de exemplo.",
  "logo": "https://addon.exemplo.com/logo.svg",
  "types": ["music"],
  "resources": [
    "catalog",
    { "name": "meta", "types": ["music"] },
    { "name": "stream", "types": ["music"] }
  ],
  "catalogs": [
    {
      "type": "music",
      "id": "destaques",
      "name": "Destaques",
      "extra": [{ "name": "search", "isRequired": false, "options": [] }]
    }
  ],
  "idPrefixes": ["album:"]
}
```

Regras de validação aplicadas pelo Tunio:

- `id` e `name` são obrigatórios; `version` pode ser string ou número.
- O addon precisa declarar suporte a música: `types` contendo `"music"` ou ao menos um catálogo do
  tipo `music`. Caso contrário a instalação é recusada.
- `resources` aceita strings (`"catalog"`) ou objetos (`{ "name", "types", "idPrefixes" }`).
- `catalogs[].extra` pode conter `search` e `skip` (opcionais ou não). Catálogos que exigem outros
  extras obrigatórios são ignorados na busca.
- `idPrefixes`, quando presentes, filtram quais ids o addon atende em `meta` e `stream`.
- O manifesto é baixado com timeout de 15 s e limite de 8 MB.

### Catálogo e metadados

O catálogo retorna `{ "metas": [ … ] }`. Cada item segue o formato de metadados do Stremio:

```json
{
  "id": "aurora-de-vidro-sessoes-do-farol",
  "type": "music",
  "name": "Aurora de Vidro - Sessões do Farol",
  "poster": "https://addon.exemplo.com/posters/aurora-de-vidro.svg",
  "description": "Álbum fictício de jazz de câmara…",
  "releaseInfo": "2024"
}
```

O detalhe (`/meta/music/{id}.json`) devolve `{ "meta": { …mesmos campos, "videos": [ … ] } }`, onde
cada item de `videos` é uma faixa do álbum (`id`, `title`, `episode`, `released`, `thumbnail`).
O Tunio usa `name` no formato `Artista - Álbum` para separar artista e título na interface.

### Streams

```json
{
  "streams": [
    {
      "name": "Addon Exemplo\nFLAC 24-bit/96 kHz",
      "title": "Aurora de Vidro - Sessões do Farol [FLAC 24bit/96kHz]",
      "description": "Álbum completo · .flac",
      "infoHash": "0123456789abcdef0123456789abcdef01234567",
      "seeders": 148,
      "behaviorHints": {
        "filename": "Aurora de Vidro - Sessões do Farol [FLAC 24bit-96kHz].flac",
        "videoSize": 432013312
      },
      "sources": ["tracker:udp://tracker.exemplo.org:1337/announce"]
    }
  ]
}
```

Campos reconhecidos pelo Tunio:

- **Fonte do torrent:** `url` com `magnet:?xt=urn:btih:…` ou URL `http(s)://…/arquivo.torrent`;
  ou `infoHash` (v1, 40 hex ou 32 caracteres base32) + `sources` (`tracker:udp://…`,
  `tracker:http://…`, `tracker:ws://…`), a partir dos quais o Tunio monta o magnet com
  `xt=urn:btih:`, `dn` e `tr`. Streams que não apontam para um torrent são ignorados.
- **Qualidade:** o parser lê `behaviorHints.filename`, `title`, `name` e `description` (nessa
  ordem de preferência para o primeiro codec identificado; bit depth, sample rate, bitrate e dica
  de Hi-Res podem ser combinados entre as fontes).
- **Seeders:** campo `seeders`/`seeds`; se ausente, o Tunio tenta extrair de `title`/`name`/
  `description` (ex.: "148 seeders").
- **Tamanho:** `behaviorHints.videoSize` (bytes) ou um indício textual como `412 MB` / `1.2 GB`.
- `fileIdx` (opcional) seleciona um arquivo específico do torrent; sem ele, o Tunio baixa os
  arquivos de áudio do torrent.

O addon de demonstração em `examples/demo-addon/server.ts` é uma implementação completa e
comentada desse protocolo, sem dependências além do Bun.

---

## Filtro de qualidade

O filtro é salvo nas preferências e usado de duas formas: **classificação/ordenação na busca** e
**seleção de arquivos ao baixar** (quando ativo, só arquivos de áudio compatíveis são escolhidos).
Ele nunca impede você de iniciar manualmente um download de uma fonte fora do filtro.

| Critério | Comportamento |
| --- | --- |
| `losslessOnly` | Aceita apenas codecs sem perdas: FLAC, ALAC, WAV, AIFF, DSD, APE, WavPack. |
| `hiresOnly` | Aceita apenas Hi-Res: lossless com bit depth > 16, sample rate > 44,1 kHz ou DSD (lossless com sample rate ≥ 88,2 kHz, ou dicas como "24-bit", "96kHz", "Hi-Res"). Implica lossless. |
| `allowedCodecs` | Lista de codecs permitidos; **vazia = todos**. Com a lista preenchida, streams de outros codecs ou sem codec identificado (`Other`) ficam fora. |
| `minBitrateKbps` | Aplicado apenas a formatos com perdas (MP3, AAC, OGG, Opus, WMA): o bitrate precisa ser conhecido e ≥ mínimo. Lossless passa sem precisar de bitrate. |
| `minBitDepth` | Exige bit depth conhecido e ≥ mínimo (qualquer codec). |
| `minSampleRateHz` | Exige sample rate conhecido e ≥ mínimo (qualquer codec). |

Valores são normalizados ao salvar: codecs `Other` removidos, duplicatas descartadas, bitrate
entre 8 e 10 000 kbps, bit depth entre 1 e 64 bits e sample rate entre 8 000 e 1 536 000 Hz.
Codecs reconhecidos: `flac`, `alac`, `wav`, `aiff`, `dsd`, `ape`, `wavpack`, `mp3`, `aac`,
`ogg vorbis`, `opus`, `wma`.

Presets da tela de Ajustes: **Tudo** (padrão, sem restrições), **Lossless**, **Hi-Res**, **FLAC**,
**MP3 320** (somente MP3, ≥ 320 kbps) e **CD 16/44.1** (lossless, ≥ 16-bit e ≥ 44,1 kHz).

## Limitações conhecidas

- O addon de demonstração usa torrents fictícios (sem pares reais); downloads só funcionam com
  magnets/`.torrent` reais e disponíveis na rede.
- Não há busca integrada em fontes externas: o catálogo vem exclusivamente dos addons que você
  instalar ou de links magnéticos colados manualmente.
- Addons que retornam apenas URLs diretas de áudio/vídeo (sem torrent) não são suportados: o
  Tunio é um cliente BitTorrent.
- A assinatura de APK/AAB de release para Android e de instaladores para Windows exigem as
  credenciais/certificados da sua máquina ou conta de desenvolvedor; os comandos de build geram
  os pacotes, mas a distribuição em lojas é responsabilidade sua.
- O modo de navegador (`bun run dev` sem Tauri) é apenas uma prévia da interface; downloads,
  addons e reprodução são simulados.

## Aviso legal

O Tunio não hospeda, indexa, fornece nem distribui conteúdo protegido. Todo o conteúdo baixado
vem de addons ou links escolhidos por você, por meio da rede BitTorrent. Verifique a legalidade
de qualquer download na sua jurisdição e prefira conteúdo de domínio público ou licenciado. O
software é fornecido "como está", sem garantias.
