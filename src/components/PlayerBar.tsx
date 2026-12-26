import type { CSSProperties } from "react";
import {
  Disc3,
  Heart,
  Loader2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume1,
  Volume2,
  VolumeX,
} from "lucide-react";
import { cx, formatSeconds } from "../lib/format";
import { usePlayer } from "../lib/player";
import type { Track } from "../lib/types";
import { CoverArt } from "./CoverArt";

interface PlayerBarProps {
  onToggleFavorite: (track: Track) => void;
}

export function PlayerBar({ onToggleFavorite }: PlayerBarProps) {
  const player = usePlayer();
  const {
    current,
    isPlaying,
    isLoading,
    currentTime,
    duration,
    volume,
    muted,
    shuffle,
    repeat,
    error,
    togglePlay,
    next,
    previous,
    seek,
    setVolume,
    toggleMute,
    toggleShuffle,
    cycleRepeat,
  } = player;

  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const progress = safeDuration > 0 ? Math.min(100, Math.max(0, (currentTime / safeDuration) * 100)) : 0;
  const volumeValue = muted ? 0 : volume;
  const VolumeIcon = muted || volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2;

  const progressStyle = { "--slider-value": `${progress}%` } as CSSProperties;
  const volumeStyle = { "--slider-value": `${volumeValue * 100}%` } as CSSProperties;

  return (
    <footer className="player" aria-label="Reprodutor">
      <div className="player__progress-line" aria-hidden>
        <div style={{ width: `${progress}%` }} />
      </div>

      <div className="player__track">
        {current ? (
          <CoverArt
            className="player__cover"
            seed={[current.artist, current.album].filter(Boolean).join(" - ") || current.title}
            title={current.album || current.title}
            size="sm"
            rounded="md"
          />
        ) : (
          <div className="player__cover player__cover--empty" aria-hidden>
            <Disc3 size={22} />
          </div>
        )}
        <div className="player__meta">
          {current ? (
            <>
              <div className="player__title" title={current.title}>
                {current.title}
              </div>
              <div className={cx("player__artist", error && "player__artist--error")} title={error ?? current.artist ?? undefined}>
                {error ?? current.artist ?? "Artista desconhecido"}
              </div>
            </>
          ) : (
            <>
              <div className="player__title player__title--empty">Nada tocando</div>
              <div className="player__artist">Escolha uma faixa na Biblioteca</div>
            </>
          )}
        </div>
        {current && (
          <button
            type="button"
            className={cx("icon-btn player__favorite", current.favorite && "is-favorite")}
            onClick={() => onToggleFavorite(current)}
            aria-label={current.favorite ? "Remover dos favoritos" : "Adicionar aos favoritos"}
            title={current.favorite ? "Remover dos favoritos" : "Adicionar aos favoritos"}
          >
            <Heart size={18} fill={current.favorite ? "currentColor" : "none"} />
          </button>
        )}
      </div>

      <div className="player__center">
        <div className="player__controls">
          <button
            type="button"
            className={cx("icon-btn player__mode", shuffle && "is-active")}
            onClick={toggleShuffle}
            disabled={!current}
            aria-label="Aleatório"
            aria-pressed={shuffle}
            title="Aleatório"
          >
            <Shuffle size={17} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={previous}
            disabled={!current}
            aria-label="Faixa anterior"
            title="Faixa anterior"
          >
            <SkipBack size={21} fill="currentColor" />
          </button>
          <button
            type="button"
            className="player__play"
            onClick={togglePlay}
            disabled={!current}
            aria-label={isPlaying ? "Pausar" : "Reproduzir"}
            title={isPlaying ? "Pausar" : "Reproduzir"}
          >
            {isLoading ? (
              <Loader2 size={22} className="spin" />
            ) : isPlaying ? (
              <Pause size={22} fill="currentColor" />
            ) : (
              <Play size={22} fill="currentColor" className="player__play-icon" />
            )}
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={next}
            disabled={!current}
            aria-label="Próxima faixa"
            title="Próxima faixa"
          >
            <SkipForward size={21} fill="currentColor" />
          </button>
          <button
            type="button"
            className={cx("icon-btn player__mode", repeat !== "off" && "is-active")}
            onClick={cycleRepeat}
            disabled={!current}
            aria-label={
              repeat === "one" ? "Repetir uma faixa" : repeat === "all" ? "Repetir tudo" : "Repetição desligada"
            }
            title={
              repeat === "one" ? "Repetir uma faixa" : repeat === "all" ? "Repetir tudo" : "Repetir"
            }
          >
            {repeat === "one" ? <Repeat1 size={17} /> : <Repeat size={17} />}
          </button>
        </div>
        <div className="player__timeline">
          <span className="player__time">{current ? formatSeconds(Math.floor(currentTime)) : "0:00"}</span>
          <input
            type="range"
            className="slider"
            min={0}
            max={safeDuration || 1}
            step={0.1}
            value={Math.min(currentTime, safeDuration || 1)}
            onChange={(event) => seek(Number(event.target.value))}
            disabled={!current || safeDuration === 0}
            style={progressStyle}
            aria-label="Posição da faixa"
          />
          <span className="player__time">{current ? (safeDuration > 0 ? formatSeconds(Math.floor(safeDuration)) : "--:--") : "0:00"}</span>
        </div>
      </div>

      <div className="player__right">
        <button
          type="button"
          className="icon-btn"
          onClick={toggleMute}
          aria-label={muted ? "Ativar som" : "Silenciar"}
          title={muted ? "Ativar som" : "Silenciar"}
        >
          <VolumeIcon size={19} />
        </button>
        <input
          type="range"
          className="slider slider--volume"
          min={0}
          max={1}
          step={0.01}
          value={volumeValue}
          onChange={(event) => setVolume(Number(event.target.value))}
          style={volumeStyle}
          aria-label="Volume"
        />
      </div>
    </footer>
  );
}
