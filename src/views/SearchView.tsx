import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Download,
  HardDrive,
  Loader2,
  Magnet,
  Music2,
  Puzzle,
  Search,
  SlidersHorizontal,
  Users,
  X,
} from "lucide-react";
import { errorMessage, getMeta, getStreams, searchMusic, startDownload } from "../lib/api";
import {
  cx,
  describeFilter,
  formatBytes,
  isFilterActive,
  plural,
  splitDisplayName,
} from "../lib/format";
import type {
  AddonError,
  Download as DownloadDto,
  DownloadStatus,
  InstalledAddon,
  Meta,
  MetaVideo,
  QualityFilter,
  SearchItem,
  StreamItem,
  StreamsResponse,
  ToastItem,
} from "../lib/types";
import { CoverArt } from "../components/CoverArt";
import { QualityBadge } from "../components/QualityBadge";

type PushToast = (toast: Omit<ToastItem, "id">) => void;

interface SearchViewProps {
  addons: InstalledAddon[];
  filter: QualityFilter;
  downloads: DownloadDto[];
  onOpenSettings: () => void;
  onOpenAddons: () => void;
  onOpenMagnet: () => void;
  onGoDownloads: () => void;
  onGoLibrary: () => void;
  pushToast: PushToast;
}

const STATUS_LABELS: Record<DownloadStatus, string> = {
  initializing: "Inicializando",
  downloading: "Baixando",
  paused: "Pausado",
  completed: "Concluído",
  error: "Erro",
};

export function SearchView({
  addons,
  filter,
  downloads,
  onOpenSettings,
  onOpenAddons,
  onOpenMagnet,
  onGoDownloads,
  onGoLibrary,
  pushToast,
}: SearchViewProps) {
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState("");
  const [results, setResults] = useState<SearchItem[]>([]);
  const [errors, setErrors] = useState<AddonError[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [selected, setSelected] = useState<SearchItem | null>(null);
  const [hasLoaded, setHasLoaded] = useState(false);
  const requestRef = useRef(0);

  const addonSignature = addons.map((addon) => `${addon.id}:${addon.enabled}`).join("|");
  const hasAddons = addons.length > 0;
  const enabledCount = addons.filter((addon) => addon.enabled).length;
  const filterActive = isFilterActive(filter);

  const runSearch = useCallback(async (term: string) => {
    const requestId = ++requestRef.current;
    setLoading(true);
    setSearchError(null);
    try {
      const response = await searchMusic(term);
      if (requestRef.current !== requestId) return;
      setResults(response.items);
      setErrors(response.errors);
    } catch (error) {
      if (requestRef.current !== requestId) return;
      setSearchError(errorMessage(error));
      setResults([]);
      setErrors([]);
    } finally {
      if (requestRef.current === requestId) {
        setLoading(false);
        setHasLoaded(true);
      }
    }
  }, []);

  // Browse mode on first load and whenever the addon set changes.
  useEffect(() => {
    if (!hasAddons || enabledCount === 0) {
      setResults([]);
      setErrors([]);
      setLoading(false);
      return;
    }
    void runSearch(submitted);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addonSignature, runSearch]);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const term = query.trim();
    setSubmitted(term);
    void runSearch(term);
  };

  if (selected) {
    return (
      <AlbumDetail
        item={selected}
        filter={filter}
        downloads={downloads}
        onBack={() => setSelected(null)}
        onOpenSettings={onOpenSettings}
        onOpenAddons={onOpenAddons}
        onGoDownloads={onGoDownloads}
        onGoLibrary={onGoLibrary}
        pushToast={pushToast}
      />
    );
  }

  return (
    <section className="view search-view">
      <header className="view-header">
        <div>
          <span className="eyebrow">Descobrir</span>
          <h1 className="view-title">Buscar música</h1>
          <p className="view-subtitle">
            Pesquise nos addons instalados ou explore os catálogos disponíveis.
          </p>
        </div>
        <button type="button" className="btn btn--ghost" onClick={onOpenMagnet}>
          <Magnet size={17} aria-hidden /> Novo magnet
        </button>
      </header>

      {!hasAddons ? (
        <div className="empty-card">
          <div className="empty-card__icon">
            <Puzzle size={30} />
          </div>
          <h2>Nenhum addon instalado</h2>
          <p>
            O Tunio não inclui nenhuma fonte de conteúdo. Instale um addon de música no formato Stremio
            (pela URL do <code>manifest.json</code>) ou cole um link magnético para começar.
          </p>
          <div className="empty-card__actions">
            <button type="button" className="btn btn--primary" onClick={onOpenAddons}>
              <Puzzle size={17} aria-hidden /> Instalar addon
            </button>
            <button type="button" className="btn btn--ghost" onClick={onOpenMagnet}>
              <Magnet size={17} aria-hidden /> Adicionar magnet
            </button>
          </div>
          <p className="empty-card__note">
            Instale apenas addons e baixe apenas conteúdo que você tem direito de acessar.
          </p>
        </div>
      ) : (
        <>
          <form className="search-bar" onSubmit={handleSubmit} role="search">
            <Search size={20} className="search-bar__icon" aria-hidden />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Artista, álbum ou música…"
              aria-label="Buscar artista, álbum ou música"
              autoComplete="off"
              spellCheck={false}
            />
            {query && (
              <button
                type="button"
                className="search-bar__clear"
                onClick={() => {
                  setQuery("");
                }}
                aria-label="Limpar busca"
              >
                <X size={16} />
              </button>
            )}
            <button type="submit" className="btn btn--primary search-bar__submit" disabled={loading}>
              {loading ? <Loader2 size={17} className="spin" aria-hidden /> : <Search size={17} aria-hidden />}
              Buscar
            </button>
          </form>

          <div className="search-meta">
            <button
              type="button"
              className={cx("filter-chip", filterActive && "filter-chip--active")}
              onClick={onOpenSettings}
              title="Ajustar filtro de qualidade"
            >
              <SlidersHorizontal size={14} aria-hidden />
              <span className="filter-chip__label">Qualidade:</span>
              <span className="filter-chip__value">{describeFilter(filter)}</span>
              <span className="filter-chip__edit">Ajustar</span>
            </button>
            <div className="search-meta__count">
              {loading ? (
                <span className="inline-loading">
                  <Loader2 size={14} className="spin" aria-hidden /> Buscando…
                </span>
              ) : (
                <>
                  {submitted ? (
                    <span>
                      {plural(results.length, "resultado", "resultados")} para “{submitted}”
                    </span>
                  ) : (
                    <span>{plural(results.length, "título no catálogo", "títulos no catálogo")}</span>
                  )}
                  <span className="dot-sep" aria-hidden>
                    ·
                  </span>
                  <span>
                    {plural(enabledCount, "addon ativo", "addons ativos")}
                  </span>
                </>
              )}
            </div>
          </div>

          {errors.length > 0 && (
            <div className="banner banner--warning" role="alert">
              <AlertTriangle size={18} aria-hidden />
              <div>
                {errors.map((error, index) => (
                  <p key={`${error.addonId}-${index}`}>
                    <strong>{error.addonName || "Addon"}:</strong> {error.message}
                  </p>
                ))}
              </div>
            </div>
          )}
          {searchError && (
            <div className="banner banner--danger" role="alert">
              <AlertTriangle size={18} aria-hidden />
              <div>
                <p>{searchError}</p>
              </div>
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => void runSearch(submitted)}>
                Tentar novamente
              </button>
            </div>
          )}

          {loading && results.length === 0 && <SearchSkeleton />}

          {!loading && enabledCount === 0 && results.length === 0 && (
            <div className="empty-card empty-card--compact">
              <div className="empty-card__icon">
                <Puzzle size={28} />
              </div>
              <h2>Todos os addons estão desativados</h2>
              <p>Ative pelo menos um addon na aba Addons para buscar e explorar catálogos.</p>
              <div className="empty-card__actions">
                <button type="button" className="btn btn--primary" onClick={onOpenAddons}>
                  <Puzzle size={17} aria-hidden /> Gerenciar addons
                </button>
              </div>
            </div>
          )}

          {!loading && hasLoaded && enabledCount > 0 && results.length === 0 && !searchError && (
            <div className="empty-card empty-card--compact">
              <div className="empty-card__icon">
                <Search size={28} />
              </div>
              <h2>Nada encontrado{submitted ? ` para “${submitted}”` : ""}</h2>
              <p>
                Tente outro termo, confira se o addon certo está ativo ou cole um link magnético
                diretamente.
              </p>
              <div className="empty-card__actions">
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => {
                    setQuery("");
                    setSubmitted("");
                    void runSearch("");
                  }}
                >
                  Limpar busca
                </button>
                <button type="button" className="btn btn--ghost" onClick={onOpenMagnet}>
                  <Magnet size={17} aria-hidden /> Adicionar magnet
                </button>
              </div>
            </div>
          )}

          {results.length > 0 && (
            <div className={cx("album-grid", loading && "is-refreshing")}>
              {results.map((item) => {
                const name = splitDisplayName(item.name || item.id);
                return (
                  <button
                    key={`${item.addonId}:${item.id}`}
                    type="button"
                    className="album-card"
                    onClick={() => setSelected(item)}
                  >
                    <div className="album-card__art">
                      <CoverArt
                        seed={item.name || `${item.addonId}:${item.id}`}
                        title={name.primary}
                        src={item.poster}
                        size="lg"
                        rounded="lg"
                      />
                      <span className="album-card__cta">Ver fontes</span>
                    </div>
                    <div className="album-card__body">
                      <div className="album-card__title" title={name.primary}>
                        {name.primary}
                      </div>
                      {name.secondary && <div className="album-card__artist">{name.secondary}</div>}
                      <div className="album-card__foot">
                        {item.releaseInfo && <span>{item.releaseInfo}</span>}
                        <span className="chip chip--addon" title={`Addon: ${item.addonName}`}>
                          {item.addonName}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function SearchSkeleton() {
  return (
    <div className="album-grid" aria-hidden>
      {Array.from({ length: 8 }).map((_, index) => (
        <div key={index} className="album-card album-card--skeleton">
          <div className="skeleton skeleton--cover" />
          <div className="album-card__body">
            <div className="skeleton skeleton--line" style={{ width: "80%" }} />
            <div className="skeleton skeleton--line skeleton--short" style={{ width: "55%" }} />
          </div>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Album / meta detail with available torrent streams
// ---------------------------------------------------------------------------

interface AlbumDetailProps {
  item: SearchItem;
  filter: QualityFilter;
  downloads: DownloadDto[];
  onBack: () => void;
  onOpenSettings: () => void;
  onOpenAddons: () => void;
  onGoDownloads: () => void;
  onGoLibrary: () => void;
  pushToast: PushToast;
}

function AlbumDetail({
  item,
  filter,
  downloads,
  onBack,
  onOpenSettings,
  onOpenAddons,
  onGoDownloads,
  onGoLibrary,
  pushToast,
}: AlbumDetailProps) {
  const [meta, setMeta] = useState<Meta>(item);
  const [streams, setStreams] = useState<StreamsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [onlyMatching, setOnlyMatching] = useState(false);
  const [busySource, setBusySource] = useState<string | null>(null);
  const requestRef = useRef(0);
  const filterActive = isFilterActive(filter);
  const filterKey = JSON.stringify(filter);

  const load = useCallback(async () => {
    const requestId = ++requestRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const [metaResponse, streamsResponse] = await Promise.all([
        getMeta(item.addonId, item.type || "music", item.id).catch(() => ({ meta: null })),
        getStreams(item.addonId, item.type || "music", item.id, item.name || null),
      ]);
      if (requestRef.current !== requestId) return;
      if (metaResponse.meta) {
        setMeta({ ...item, ...metaResponse.meta });
      } else {
        setMeta(item);
      }
      setStreams(streamsResponse);
    } catch (error) {
      if (requestRef.current !== requestId) return;
      setLoadError(errorMessage(error));
      setStreams(null);
    } finally {
      if (requestRef.current === requestId) setLoading(false);
    }
    // item fields and filterKey fully describe the request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.addonId, item.id, item.type, item.name, filterKey]);

  useEffect(() => {
    setMeta(item);
    setOnlyMatching(false);
    setStreams(null);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  const displayName = splitDisplayName(meta.name || meta.id);
  const videos: MetaVideo[] = meta.videos ?? [];

  const downloadsByHash = useMemo(() => {
    const map = new Map<string, DownloadDto>();
    for (const download of downloads) {
      if (download.infoHash && download.status !== "error") {
        map.set(download.infoHash.toLowerCase(), download);
      }
    }
    return map;
  }, [downloads]);

  const startStream = async (stream: StreamItem, index: number) => {
    const key = `${stream.source}:${index}`;
    setBusySource(key);
    try {
      const result = await startDownload({
        source: stream.source,
        title: meta.name || item.name || null,
        fileIdx: stream.fileIdx ?? null,
        qualityLabel: stream.quality.label,
        addonName: stream.addonName,
      });
      if (result.created) {
        pushToast({
          kind: "success",
          message: `Download adicionado: ${result.download.name}`,
          actionLabel: "Ver downloads",
          onAction: onGoDownloads,
        });
      } else {
        pushToast({
          kind: "info",
          message: "Este torrent já está nos seus downloads.",
          actionLabel: "Ver downloads",
          onAction: onGoDownloads,
        });
      }
    } catch (error) {
      pushToast({ kind: "error", message: errorMessage(error) });
    } finally {
      setBusySource(null);
    }
  };

  const allStreams = streams?.streams ?? [];
  const visibleStreams = onlyMatching && filterActive
    ? allStreams.filter((stream) => stream.matchesFilter)
    : allStreams;
  const matchingCount = streams?.matching ?? 0;
  const totalCount = streams?.total ?? 0;

  return (
    <section className="view detail-view">
      <button type="button" className="back-btn" onClick={onBack}>
        <ArrowLeft size={17} aria-hidden /> Voltar para a busca
      </button>

      <div className="detail-hero">
        <CoverArt
          seed={item.name || `${item.addonId}:${item.id}`}
          title={displayName.primary}
          src={meta.poster || item.poster}
          size="xl"
          rounded="lg"
          className="detail-hero__cover"
        />
        <div className="detail-hero__info">
          <div className="detail-hero__chips">
            <span className="chip chip--addon">{item.addonName}</span>
            {meta.releaseInfo && <span className="chip">{meta.releaseInfo}</span>}
            <span className="chip">Música</span>
            {meta.posterShape && meta.posterShape !== "poster" && (
              <span className="chip">{meta.posterShape}</span>
            )}
          </div>
          {displayName.secondary && <div className="detail-hero__artist">{displayName.secondary}</div>}
          <h1 className="detail-hero__title">{displayName.primary}</h1>
          {meta.description && <p className="detail-hero__description">{meta.description}</p>}
          <div className="detail-hero__meta">
            <span>
              <strong>{totalCount || "—"}</strong> {totalCount === 1 ? "fonte" : "fontes"} encontradas
            </span>
            {videos.length > 0 && (
              <>
                <span className="dot-sep" aria-hidden>
                  ·
                </span>
                <span>
                  <strong>{videos.length}</strong> {videos.length === 1 ? "faixa" : "faixas"}
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      {loadError && (
        <div className="banner banner--danger" role="alert">
          <AlertTriangle size={18} aria-hidden />
          <div>
            <p>{loadError}</p>
          </div>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => void load()}>
            Tentar novamente
          </button>
        </div>
      )}

      <div className={cx("detail-layout", videos.length === 0 && "detail-layout--single")}>
        <div className="detail-streams">
          <div className="section-head">
            <div>
              <h2 className="section-title">Fontes disponíveis</h2>
              <p className="section-subtitle">
                {loading
                  ? "Consultando addons…"
                  : filterActive
                    ? `${matchingCount} de ${totalCount} ${totalCount === 1 ? "fonte compatível" : "fontes compatíveis"} com o seu filtro de qualidade`
                    : `${totalCount} ${totalCount === 1 ? "torrent encontrado" : "torrents encontrados"} neste addon`}
              </p>
            </div>
            {filterActive && !loading && totalCount > 0 && (
              <button
                type="button"
                className={cx("toggle-chip", onlyMatching && "toggle-chip--on")}
                onClick={() => setOnlyMatching((value) => !value)}
                aria-pressed={onlyMatching}
              >
                <span className="toggle-chip__box">{onlyMatching && <Check size={13} />}</span>
                Só compatíveis
              </button>
            )}
          </div>

          {filterActive && !loading && totalCount > 0 && matchingCount === 0 && (
            <div className="banner banner--warning">
              <AlertTriangle size={18} aria-hidden />
              <div>
                <p>
                  Nenhuma fonte atende ao filtro atual (<strong>{describeFilter(filter)}</strong>). Você
                  ainda pode baixar uma fonte fora do filtro ou ajustá-lo.
                </p>
              </div>
              <button type="button" className="btn btn--ghost btn--sm" onClick={onOpenSettings}>
                <SlidersHorizontal size={15} aria-hidden /> Ajustar filtro
              </button>
            </div>
          )}

          {loading && (
            <div className="stream-list" aria-hidden>
              {Array.from({ length: 3 }).map((_, index) => (
                <div key={index} className="stream-row stream-row--skeleton">
                  <div className="skeleton skeleton--pill" />
                  <div className="stream-row__main">
                    <div className="skeleton skeleton--line" style={{ width: "68%" }} />
                    <div className="skeleton skeleton--line skeleton--short" style={{ width: "42%" }} />
                  </div>
                  <div className="skeleton skeleton--button" />
                </div>
              ))}
            </div>
          )}

          {!loading && streams && streams.errors.length > 0 && (
            <div className="banner banner--warning" role="alert">
              <AlertTriangle size={18} aria-hidden />
              <div>
                {streams.errors.map((error, index) => (
                  <p key={index}>
                    <strong>{error.addonName || "Addon"}:</strong> {error.message}
                  </p>
                ))}
              </div>
            </div>
          )}

          {!loading && streams && visibleStreams.length === 0 && !loadError && (
            <div className="empty-card empty-card--compact">
              <div className="empty-card__icon">
                <Download size={26} />
              </div>
              <h2>
                {allStreams.length > 0
                  ? "Nenhuma fonte compatível com o filtro"
                  : "Nenhuma fonte encontrada"}
              </h2>
              <p>
                {allStreams.length > 0
                  ? "Desmarque “Só compatíveis” para ver todas as fontes ou ajuste o filtro de qualidade."
                  : "Este addon não retornou torrents para este título. Verifique se o addon de streams está ativo ou tente outro addon."}
              </p>
              <div className="empty-card__actions">
                {allStreams.length > 0 ? (
                  <button type="button" className="btn btn--ghost" onClick={() => setOnlyMatching(false)}>
                    Mostrar todas as fontes
                  </button>
                ) : (
                  <button type="button" className="btn btn--ghost" onClick={onOpenAddons}>
                    <Puzzle size={17} aria-hidden /> Gerenciar addons
                  </button>
                )}
              </div>
            </div>
          )}

          {!loading && visibleStreams.length > 0 && (
            <div className="stream-list">
              {visibleStreams.map((stream, index) => {
                const hash = stream.infoHash?.toLowerCase() ?? "";
                const existing = hash ? downloadsByHash.get(hash) : undefined;
                const key = `${stream.source}:${index}`;
                const busy = busySource === key;
                const label = stream.filename || stream.title || stream.name || "Torrent sem nome";
                const subtitle = stream.title && stream.title !== label ? stream.title : stream.description;
                return (
                  <article
                    key={key}
                    className={cx(
                      "stream-row",
                      filterActive && !stream.matchesFilter && "stream-row--outside",
                    )}
                  >
                    <div className="stream-row__quality">
                      <QualityBadge quality={stream.quality} />
                      {filterActive && (
                        <span
                          className={cx(
                            "match-pill",
                            stream.matchesFilter ? "match-pill--ok" : "match-pill--outside",
                          )}
                        >
                          {stream.matchesFilter ? (
                            <>
                              <Check size={12} aria-hidden /> Compatível
                            </>
                          ) : (
                            "Fora do filtro"
                          )}
                        </span>
                      )}
                    </div>
                    <div className="stream-row__main">
                      <div className="stream-row__name" title={label}>
                        {label}
                      </div>
                      <div className="stream-row__details">
                        <span className="stream-row__addon">{stream.addonName}</span>
                        {stream.sizeBytes != null && (
                          <span>
                            <HardDrive size={13} aria-hidden /> {formatBytes(stream.sizeBytes)}
                          </span>
                        )}
                        {stream.seeders != null && (
                          <span>
                            <Users size={13} aria-hidden /> {stream.seeders}{" "}
                            {stream.seeders === 1 ? "fonte" : "fontes"}
                          </span>
                        )}
                        {stream.fileIdx != null && <span>arquivo #{stream.fileIdx + 1}</span>}
                      </div>
                      {subtitle && <div className="stream-row__subtitle">{subtitle}</div>}
                    </div>
                    <div className="stream-row__action">
                      {existing ? (
                        <div className="stream-row__existing">
                          <span className={cx("status-pill", `status-pill--${existing.status}`)}>
                            {STATUS_LABELS[existing.status]}
                          </span>
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm"
                            onClick={existing.status === "completed" ? onGoLibrary : onGoDownloads}
                          >
                            {existing.status === "completed" ? "Ouvir" : "Ver"}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="btn btn--primary btn--sm"
                          onClick={() => void startStream(stream, index)}
                          disabled={busy}
                        >
                          {busy ? (
                            <Loader2 size={16} className="spin" aria-hidden />
                          ) : (
                            <Download size={16} aria-hidden />
                          )}
                          {busy ? "Adicionando…" : "Baixar"}
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>

        {videos.length > 0 && (
          <aside className="detail-tracklist card">
            <div className="card__head">
              <h2 className="section-title">Faixas</h2>
              <span className="chip">{videos.length}</span>
            </div>
            <ol className="track-mini-list">
              {videos.map((video, index) => (
                <li key={video.id || index} className="track-mini">
                  <span className="track-mini__num">{index + 1}</span>
                  <Music2 size={15} className="track-mini__icon" aria-hidden />
                  <span className="track-mini__title" title={video.title ?? video.id}>
                    {video.title || video.id}
                  </span>
                </li>
              ))}
            </ol>
            <p className="card__note">
              O download inclui todas as faixas de áudio do torrent. Você poderá ouvir e favoritar
              cada uma na Biblioteca.
            </p>
          </aside>
        )}
      </div>
    </section>
  );
}
