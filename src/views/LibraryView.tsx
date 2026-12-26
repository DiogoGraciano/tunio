import { useMemo, useState } from "react";
import {
  Heart,
  Library as LibraryIcon,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { errorMessage } from "../lib/api";
import { cx, formatDuration, plural } from "../lib/format";
import { usePlayer } from "../lib/player";
import type { ToastItem, Track } from "../lib/types";
import { QualityBadge } from "../components/QualityBadge";

type PushToast = (toast: Omit<ToastItem, "id">) => void;

interface LibraryViewProps {
  tracks: Track[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onToggleFavorite: (track: Track) => void;
  onGoSearch: () => void;
  pushToast: PushToast;
}

type LibraryFilter = "all" | "favorites" | "lossless" | "hires";

const FILTERS: { value: LibraryFilter; label: string }[] = [
  { value: "all", label: "Todas" },
  { value: "favorites", label: "Favoritas" },
  { value: "lossless", label: "Lossless" },
  { value: "hires", label: "Hi-Res" },
];

function fold(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

export function LibraryView({
  tracks,
  loading,
  onRefresh,
  onToggleFavorite,
  onGoSearch,
  pushToast,
}: LibraryViewProps) {
  const player = usePlayer();
  const { current, isPlaying, playTrack, playQueue, togglePlay } = player;

  const [text, setText] = useState("");
  const [filter, setFilter] = useState<LibraryFilter>("all");
  const [scanning, setScanning] = useState(false);

  const textFiltered = useMemo(() => {
    const needle = fold(text.trim());
    if (!needle) return tracks;
    const tokens = needle.split(/\s+/);
    return tracks.filter((track) => {
      const haystack = fold(
        `${track.title} ${track.artist ?? ""} ${track.album ?? ""} ${track.fileName}`,
      );
      return tokens.every((token) => haystack.includes(token));
    });
  }, [tracks, text]);

  const counts = useMemo(
    () => ({
      all: textFiltered.length,
      favorites: textFiltered.filter((track) => track.favorite).length,
      lossless: textFiltered.filter((track) => track.quality.lossless).length,
      hires: textFiltered.filter((track) => track.quality.hires).length,
    }),
    [textFiltered],
  );

  const filtered = useMemo(() => {
    if (filter === "favorites") return textFiltered.filter((track) => track.favorite);
    if (filter === "lossless") return textFiltered.filter((track) => track.quality.lossless);
    if (filter === "hires") return textFiltered.filter((track) => track.quality.hires);
    return textFiltered;
  }, [textFiltered, filter]);

  const playable = useMemo(() => filtered.filter((track) => track.ready), [filtered]);
  const readyCount = useMemo(() => tracks.filter((track) => track.ready).length, [tracks]);

  const currentInList = Boolean(current && playable.some((track) => track.id === current.id));
  const playAllShowsPause = Boolean(currentInList && isPlaying);

  const handlePlay = (track: Track) => {
    if (!track.ready) return;
    if (current?.id === track.id) {
      togglePlay();
      return;
    }
    if (playable.length === 0) {
      playQueue([track], 0);
      return;
    }
    playTrack(track, playable);
  };

  const handlePlayAll = () => {
    if (playable.length === 0) return;
    if (currentInList) {
      togglePlay();
      return;
    }
    playQueue(playable, 0);
  };

  const handleRefresh = async () => {
    if (scanning) return;
    setScanning(true);
    try {
      await onRefresh();
      pushToast({ kind: "success", message: "Biblioteca atualizada." });
    } catch (error) {
      pushToast({ kind: "error", message: errorMessage(error) });
    } finally {
      setScanning(false);
    }
  };

  const clearFilters = () => {
    setText("");
    setFilter("all");
  };

  const filtering = text.trim().length > 0 || filter !== "all";

  return (
    <section className="view library-view">
      <header className="view-header">
        <div>
          <span className="eyebrow">Sua coleção</span>
          <h1 className="view-title">Biblioteca</h1>
          <p className="view-subtitle">
            {tracks.length === 0
              ? "As faixas dos seus downloads aparecem aqui, prontas para tocar offline."
              : `${plural(tracks.length, "faixa", "faixas")} na biblioteca · ${readyCount === 1 ? "1 pronta para tocar" : `${readyCount} prontas para tocar`}`}
          </p>
        </div>
        <div className="view-header__actions">
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => void handleRefresh()}
            disabled={scanning}
          >
            {scanning ? <Loader2 size={16} className="spin" aria-hidden /> : <RefreshCw size={16} aria-hidden />}
            {scanning ? "Procurando…" : "Atualizar"}
          </button>
          {playable.length > 0 && (
            <button type="button" className="btn btn--primary" onClick={handlePlayAll}>
              {playAllShowsPause ? (
                <Pause size={16} fill="currentColor" aria-hidden />
              ) : (
                <Play size={16} fill="currentColor" aria-hidden />
              )}
              {playAllShowsPause ? "Pausar" : "Tocar"}
            </button>
          )}
        </div>
      </header>

      {loading && tracks.length === 0 ? (
        <div className="library-skeleton" aria-hidden>
          {Array.from({ length: 6 }).map((_, index) => (
            <div key={index} className="skeleton skeleton--track" />
          ))}
        </div>
      ) : tracks.length === 0 ? (
        <div className="empty-card">
          <div className="empty-card__icon">
            <LibraryIcon size={30} />
          </div>
          <h2>Sua biblioteca está vazia</h2>
          <p>
            Baixe um álbum pela Busca para ouvir offline aqui. Você também pode colocar arquivos de
            áudio na pasta de downloads e tocar em <strong>Atualizar</strong>.
          </p>
          <div className="empty-card__actions">
            <button type="button" className="btn btn--primary" onClick={onGoSearch}>
              <Search size={17} aria-hidden /> Buscar música
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="library-toolbar">
            <div className="library-search">
              <Search size={16} aria-hidden />
              <input
                type="text"
                value={text}
                onChange={(event) => setText(event.target.value)}
                placeholder="Filtrar por título, artista ou álbum…"
                aria-label="Filtrar faixas da biblioteca"
                autoComplete="off"
                spellCheck={false}
              />
              {text && (
                <button
                  type="button"
                  className="library-search__clear"
                  onClick={() => setText("")}
                  aria-label="Limpar filtro de texto"
                >
                  <X size={15} />
                </button>
              )}
            </div>
            <div className="chip-filters" role="group" aria-label="Filtrar biblioteca">
              {FILTERS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  className={cx("filter-pill", filter === item.value && "filter-pill--active")}
                  aria-pressed={filter === item.value}
                  onClick={() => setFilter(item.value)}
                >
                  {item.label}
                  <span className="filter-pill__count">{counts[item.value]}</span>
                </button>
              ))}
            </div>
          </div>

          {filtered.length === 0 ? (
            <div className="empty-card empty-card--compact">
              <div className="empty-card__icon">
                <Search size={26} />
              </div>
              <h2>Nada encontrado na biblioteca</h2>
              <p>
                {text.trim()
                  ? `Nenhuma faixa combina com “${text.trim()}”${filter !== "all" ? " nesse filtro" : ""}.`
                  : filter === "favorites"
                    ? "Você ainda não favoritou nenhuma faixa."
                    : filter === "hires"
                      ? "Nenhuma faixa em alta resolução na biblioteca."
                      : "Nenhuma faixa lossless na biblioteca."}
              </p>
              <div className="empty-card__actions">
                <button type="button" className="btn btn--ghost" onClick={clearFilters}>
                  Limpar filtros
                </button>
              </div>
            </div>
          ) : (
            <>
              {filtering && (
                <div className="library-result-line">
                  {plural(filtered.length, "faixa encontrada", "faixas encontradas")}
                  <button type="button" className="link-btn" onClick={clearFilters}>
                    Limpar filtros
                  </button>
                </div>
              )}
              <div className="track-table">
                <div className="track-table__head" aria-hidden>
                  <span />
                  <span>Título</span>
                  <span className="track-table__album">Álbum</span>
                  <span className="track-table__quality">Qualidade</span>
                  <span className="track-table__duration">Tempo</span>
                  <span />
                </div>
                {filtered.map((track, index) => {
                  const isCurrent = current?.id === track.id;
                  const artist = track.artist?.trim() || "Artista desconhecido";
                  return (
                    <div
                      key={track.id}
                      className={cx(
                        "track-row",
                        isCurrent && "is-current",
                        !track.ready && "track-row--pending",
                      )}
                    >
                      <button
                        type="button"
                        className={cx("track-row__index", isCurrent && "is-current")}
                        onClick={() => handlePlay(track)}
                        disabled={!track.ready}
                        aria-label={
                          isCurrent && isPlaying
                            ? `Pausar ${track.title}`
                            : `Tocar ${track.title}`
                        }
                        title={track.ready ? undefined : "Aguardando o download terminar"}
                      >
                        {isCurrent ? (
                          isPlaying ? (
                            <span className="eq" aria-hidden>
                              <span />
                              <span />
                              <span />
                            </span>
                          ) : (
                            <Pause size={15} aria-hidden />
                          )
                        ) : !track.ready ? (
                          <Loader2 size={15} className="spin" aria-hidden />
                        ) : (
                          <>
                            <span className="track-row__num">{index + 1}</span>
                            <Play
                              size={15}
                              className="track-row__play-icon"
                              fill="currentColor"
                              aria-hidden
                            />
                          </>
                        )}
                      </button>

                      <div className="track-row__main">
                        <div className="track-row__meta">
                          <button
                            type="button"
                            className="track-row__title-btn"
                            onClick={() => handlePlay(track)}
                            disabled={!track.ready}
                            title={track.title}
                          >
                            {track.title}
                          </button>
                          <span className="track-row__artist" title={artist}>
                            {artist}
                          </span>
                          <span className="track-row__mobile-sub">
                            <span className="track-row__mobile-artist">{artist}</span>
                            <QualityBadge quality={track.quality} size="sm" />
                            <span>
                              {track.ready ? formatDuration(track.durationMs) : "Aguardando download"}
                            </span>
                          </span>
                        </div>
                      </div>

                      <span className="track-row__album" title={track.album ?? undefined}>
                        {track.album ?? "—"}
                      </span>
                      <span className="track-row__quality">
                        <QualityBadge quality={track.quality} />
                      </span>
                      <span className="track-row__duration">
                        {track.ready ? formatDuration(track.durationMs) : "—"}
                      </span>
                      <button
                        type="button"
                        className={cx("icon-btn track-row__fav", track.favorite && "is-favorite")}
                        onClick={() => onToggleFavorite(track)}
                        aria-label={
                          track.favorite
                            ? `Remover ${track.title} dos favoritos`
                            : `Adicionar ${track.title} aos favoritos`
                        }
                        aria-pressed={track.favorite}
                        title={track.favorite ? "Remover dos favoritos" : "Adicionar aos favoritos"}
                      >
                        <Heart size={17} fill={track.favorite ? "currentColor" : "none"} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
