import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { resolveStreamUrl } from "./api";
import type { Track } from "./types";

export type RepeatMode = "off" | "all" | "one";

interface PlayerContextValue {
  current: Track | null;
  queue: Track[];
  index: number;
  isPlaying: boolean;
  isLoading: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  error: string | null;
  playTrack: (track: Track, queue?: Track[]) => void;
  playQueue: (queue: Track[], index: number) => void;
  togglePlay: () => void;
  next: () => void;
  previous: () => void;
  seek: (time: number) => void;
  setVolume: (value: number) => void;
  toggleMute: () => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  updateTrack: (track: Track) => void;
}

const PlayerContext = createContext<PlayerContextValue | null>(null);

export function PlayerProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<Track | null>(null);
  const [queue, setQueue] = useState<Track[]>([]);
  const [index, setIndex] = useState(-1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolumeState] = useState(1);
  const [muted, setMuted] = useState(false);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState<RepeatMode>("off");
  const [error, setError] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const loadedUrlRef = useRef<string | null>(null);
  const stateRef = useRef({ current, queue, index, shuffle, repeat });
  stateRef.current = { current, queue, index, shuffle, repeat };

  const reportError = useCallback((message: string) => {
    setError(message);
    setIsLoading(false);
    setIsPlaying(false);
  }, []);

  const playAt = useCallback(
    (nextQueue: Track[], nextIndex: number) => {
      const audio = audioRef.current;
      const track = nextQueue[nextIndex];
      if (!audio || !track) return;
      const url = resolveStreamUrl(track);
      setCurrent(track);
      setQueue(nextQueue);
      setIndex(nextIndex);
      setError(null);
      setCurrentTime(0);
      setDuration(track.durationMs ? track.durationMs / 1000 : 0);
      if (!url) {
        reportError("Esta faixa ainda não tem um endereço de reprodução.");
        return;
      }
      if (loadedUrlRef.current !== url) {
        loadedUrlRef.current = url;
        audio.src = url;
        audio.load();
      } else {
        try {
          audio.currentTime = 0;
        } catch {
          // Ignore: metadata might not be loaded yet.
        }
      }
      setIsLoading(true);
      const promise = audio.play();
      if (promise) {
        promise
          .then(() => {
            setIsLoading(false);
          })
          .catch((reason: unknown) => {
            // AbortError happens when the user switches tracks quickly; that
            // is not a real playback failure.
            if (reason instanceof DOMException && reason.name === "AbortError") return;
            reportError("Não foi possível reproduzir esta faixa.");
          });
      }
    },
    [reportError],
  );

  const playTrack = useCallback(
    (track: Track, nextQueue?: Track[]) => {
      const list = nextQueue && nextQueue.length > 0 ? nextQueue : [track];
      let nextIndex = list.findIndex((item) => item.id === track.id);
      if (nextIndex < 0) {
        nextIndex = 0;
      }
      playAt(list, nextIndex);
    },
    [playAt],
  );

  const playQueue = useCallback(
    (nextQueue: Track[], nextIndex: number) => {
      if (nextQueue.length === 0) return;
      const safeIndex = Math.max(0, Math.min(nextQueue.length - 1, nextIndex));
      playAt(nextQueue, safeIndex);
    },
    [playAt],
  );

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    const { current: track } = stateRef.current;
    if (!audio || !track) return;
    if (audio.paused) {
      setError(null);
      const url = resolveStreamUrl(track);
      if (url && loadedUrlRef.current !== url) {
        loadedUrlRef.current = url;
        audio.src = url;
        audio.load();
      }
      setIsLoading(true);
      audio.play().catch((reason: unknown) => {
        if (reason instanceof DOMException && reason.name === "AbortError") return;
        reportError("Não foi possível reproduzir esta faixa.");
      });
    } else {
      audio.pause();
    }
  }, [reportError]);

  const next = useCallback(() => {
    const { queue: list, index: currentIndex, shuffle: shuffled, repeat: repeatMode } = stateRef.current;
    if (list.length === 0) return;
    if (shuffled && list.length > 1) {
      let candidate = currentIndex;
      for (let attempt = 0; attempt < 8 && candidate === currentIndex; attempt++) {
        candidate = Math.floor(Math.random() * list.length);
      }
      playAt(list, candidate === currentIndex ? (currentIndex + 1) % list.length : candidate);
      return;
    }
    const nextIndex = currentIndex + 1;
    if (nextIndex < list.length) {
      playAt(list, nextIndex);
    } else if (repeatMode === "all" || repeatMode === "off") {
      playAt(list, 0);
    }
  }, [playAt]);

  const previous = useCallback(() => {
    const { queue: list, index: currentIndex, shuffle: shuffled } = stateRef.current;
    const audio = audioRef.current;
    if (list.length === 0) return;
    // Like most players: restart the current track if we are past 3 seconds.
    if (audio && audio.currentTime > 3 && !audio.paused) {
      audio.currentTime = 0;
      return;
    }
    if (shuffled && list.length > 1) {
      let candidate = currentIndex;
      for (let attempt = 0; attempt < 8 && candidate === currentIndex; attempt++) {
        candidate = Math.floor(Math.random() * list.length);
      }
      playAt(list, candidate === currentIndex ? (currentIndex - 1 + list.length) % list.length : candidate);
      return;
    }
    const prevIndex = currentIndex > 0 ? currentIndex - 1 : list.length - 1;
    playAt(list, prevIndex);
  }, [playAt]);

  const seek = useCallback((time: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    const target = Math.max(0, time);
    try {
      audio.currentTime = target;
      setCurrentTime(target);
    } catch {
      // Seeking before metadata is available throws; ignore.
    }
  }, []);

  const setVolume = useCallback((value: number) => {
    const clamped = Math.max(0, Math.min(1, value));
    setVolumeState(clamped);
    if (clamped > 0) setMuted(false);
  }, []);

  const toggleMute = useCallback(() => {
    setMuted((value) => !value);
  }, []);

  const toggleShuffle = useCallback(() => {
    setShuffle((value) => !value);
  }, []);

  const cycleRepeat = useCallback(() => {
    setRepeat((value) => (value === "off" ? "all" : value === "all" ? "one" : "off"));
  }, []);

  const updateTrack = useCallback((track: Track) => {
    setCurrent((value) => (value && value.id === track.id ? { ...value, ...track } : value));
    setQueue((list) => list.map((item) => (item.id === track.id ? { ...item, ...track } : item)));
  }, []);

  // The ended handler needs the latest state; keep it in a ref so the audio
  // element listeners are attached only once.
  const endedRef = useRef<() => void>(() => {});
  endedRef.current = () => {
    const audio = audioRef.current;
    const { queue: list, index: currentIndex, shuffle: shuffled, repeat: repeatMode, current: track } =
      stateRef.current;
    if (!audio || !track) return;
    if (repeatMode === "one") {
      try {
        audio.currentTime = 0;
      } catch {
        // ignore
      }
      audio.play().catch(() => reportError("Não foi possível reproduzir esta faixa."));
      return;
    }
    if (shuffled && list.length > 1) {
      let candidate = currentIndex;
      for (let attempt = 0; attempt < 8 && candidate === currentIndex; attempt++) {
        candidate = Math.floor(Math.random() * list.length);
      }
      if (candidate === currentIndex) candidate = (currentIndex + 1) % list.length;
      playAt(list, candidate);
      return;
    }
    if (currentIndex + 1 < list.length) {
      playAt(list, currentIndex + 1);
    } else if (repeatMode === "all") {
      playAt(list, 0);
    } else {
      setIsPlaying(false);
    }
  };

  useEffect(() => {
    const audio = new Audio();
    audio.preload = "metadata";
    audioRef.current = audio;

    const onPlay = () => {
      setIsPlaying(true);
      setIsLoading(false);
    };
    const onPause = () => setIsPlaying(false);
    const onWaiting = () => setIsLoading(true);
    const onPlaying = () => {
      setIsLoading(false);
      setIsPlaying(true);
    };
    const onCanPlay = () => setIsLoading(false);
    const onTimeUpdate = () => setCurrentTime(audio.currentTime || 0);
    const onDurationChange = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
      }
    };
    const onEnded = () => endedRef.current();
    const onError = () => reportError("Não foi possível reproduzir esta faixa.");

    audio.addEventListener("play", onPlay);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("waiting", onWaiting);
    audio.addEventListener("playing", onPlaying);
    audio.addEventListener("canplay", onCanPlay);
    audio.addEventListener("timeupdate", onTimeUpdate);
    audio.addEventListener("durationchange", onDurationChange);
    audio.addEventListener("loadedmetadata", onDurationChange);
    audio.addEventListener("ended", onEnded);
    audio.addEventListener("error", onError);

    return () => {
      audio.pause();
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("waiting", onWaiting);
      audio.removeEventListener("playing", onPlaying);
      audio.removeEventListener("canplay", onCanPlay);
      audio.removeEventListener("timeupdate", onTimeUpdate);
      audio.removeEventListener("durationchange", onDurationChange);
      audio.removeEventListener("loadedmetadata", onDurationChange);
      audio.removeEventListener("ended", onEnded);
      audio.removeEventListener("error", onError);
      audioRef.current = null;
      loadedUrlRef.current = null;
    };
  }, [reportError]);

  useEffect(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.volume = volume;
      audio.muted = muted;
    }
  }, [volume, muted]);

  // Media Session metadata (supported by some webviews/browsers).
  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    if (!current) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: current.title,
        artist: current.artist ?? "Artista desconhecido",
        album: current.album ?? "Tunio",
      });
    } catch {
      // MediaMetadata may be unavailable in some webviews.
    }
  }, [current]);

  const value = useMemo<PlayerContextValue>(
    () => ({
      current,
      queue,
      index,
      isPlaying,
      isLoading,
      currentTime,
      duration,
      volume,
      muted,
      shuffle,
      repeat,
      error,
      playTrack,
      playQueue,
      togglePlay,
      next,
      previous,
      seek,
      setVolume,
      toggleMute,
      toggleShuffle,
      cycleRepeat,
      updateTrack,
    }),
    [
      current,
      queue,
      index,
      isPlaying,
      isLoading,
      currentTime,
      duration,
      volume,
      muted,
      shuffle,
      repeat,
      error,
      playTrack,
      playQueue,
      togglePlay,
      next,
      previous,
      seek,
      setVolume,
      toggleMute,
      toggleShuffle,
      cycleRepeat,
      updateTrack,
    ],
  );

  return <PlayerContext.Provider value={value}>{children}</PlayerContext.Provider>;
}

export function usePlayer(): PlayerContextValue {
  const context = useContext(PlayerContext);
  if (!context) {
    throw new Error("usePlayer deve ser usado dentro de PlayerProvider");
  }
  return context;
}
