import { useCallback, useEffect, useRef, useState } from "react";
import {
  errorMessage,
  getLibraryStats,
  getSettings,
  listAddons,
  listDownloads,
  listTracks,
  removeAddon,
  savePreferences,
  saveQualityFilter,
  scanLibrary,
  setAddonEnabled,
  setTrackFavorite,
  subscribeDownloads,
  subscribeLibrary,
} from "./lib/api";
import { cx } from "./lib/format";
import { PlayerProvider, usePlayer } from "./lib/player";
import {
  DEFAULT_FILTER,
  type Download,
  type InstalledAddon,
  type LibraryStats,
  type QualityFilter,
  type Settings,
  type StartDownloadResult,
  type ToastItem,
  type Track,
  type View,
} from "./lib/types";
import { MobileNav } from "./components/MobileNav";
import { PlayerBar } from "./components/PlayerBar";
import { Sidebar } from "./components/Sidebar";
import { Toasts } from "./components/Toasts";
import { MagnetModal } from "./components/MagnetModal";
import { InstallAddonModal } from "./components/InstallAddonModal";
import { SearchView } from "./views/SearchView";
import { DownloadsView } from "./views/DownloadsView";
import { LibraryView } from "./views/LibraryView";
import { AddonsView } from "./views/AddonsView";
import { SettingsView } from "./views/SettingsView";

export default function App() {
  return (
    <PlayerProvider>
      <AppShell />
    </PlayerProvider>
  );
}

function AppShell() {
  const { updateTrack } = usePlayer();

  const [view, setView] = useState<View>("search");
  const [settings, setSettings] = useState<Settings | null>(null);
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [addons, setAddons] = useState<InstalledAddon[]>([]);
  const [addonsLoading, setAddonsLoading] = useState(true);
  const [downloads, setDownloads] = useState<Download[]>([]);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [libraryLoading, setLibraryLoading] = useState(true);
  const [stats, setStats] = useState<LibraryStats | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [magnetOpen, setMagnetOpen] = useState(false);
  const [installOpen, setInstallOpen] = useState(false);

  const contentRef = useRef<HTMLElement | null>(null);
  const toastIdRef = useRef(0);

  // -------------------------------------------------------------------------
  // Toasts and navigation
  // -------------------------------------------------------------------------

  const pushToast = useCallback((toast: Omit<ToastItem, "id">) => {
    const id = ++toastIdRef.current;
    setToasts((current) => [...current.slice(-3), { ...toast, id }]);
    window.setTimeout(
      () => {
        setToasts((current) => current.filter((item) => item.id !== id));
      },
      toast.kind === "error" ? 7000 : 5000,
    );
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((current) => current.filter((item) => item.id !== id));
  }, []);

  const navigate = useCallback((next: View) => {
    setView(next);
    contentRef.current?.scrollTo({ top: 0 });
  }, []);

  // -------------------------------------------------------------------------
  // Initial data
  // -------------------------------------------------------------------------

  const loadSettings = useCallback(async () => {
    setSettingsLoading(true);
    try {
      const next = await getSettings();
      setSettings(next);
    } catch (error) {
      pushToast({
        kind: "error",
        message: `Não foi possível carregar os ajustes: ${errorMessage(error)}`,
      });
    } finally {
      setSettingsLoading(false);
    }
  }, [pushToast]);

  const loadAddons = useCallback(async () => {
    try {
      const next = await listAddons();
      setAddons(next);
    } catch (error) {
      pushToast({
        kind: "error",
        message: `Não foi possível carregar os addons: ${errorMessage(error)}`,
      });
    } finally {
      setAddonsLoading(false);
    }
  }, [pushToast]);

  const loadLibrary = useCallback(async () => {
    const [nextTracks, nextStats] = await Promise.all([listTracks(), getLibraryStats()]);
    setTracks(nextTracks);
    setStats(nextStats);
  }, []);

  useEffect(() => {
    void loadSettings();
    void loadAddons();
    void loadLibrary()
      .catch((error) => {
        pushToast({
          kind: "error",
          message: `Não foi possível carregar a biblioteca: ${errorMessage(error)}`,
        });
      })
      .finally(() => setLibraryLoading(false));
  }, [loadSettings, loadAddons, loadLibrary, pushToast]);

  // Backend events: downloads progress and library changes.
  useEffect(() => {
    let disposed = false;
    const unsubscribers: Array<() => void> = [];

    void listDownloads()
      .then((next) => {
        if (!disposed) setDownloads(next);
      })
      .catch(() => {
        // The subscription still delivers updates in both runtimes.
      });

    const keep = (unsubscribe: () => void) => {
      if (disposed) unsubscribe();
      else unsubscribers.push(unsubscribe);
    };

    void subscribeDownloads((next) => {
      if (!disposed) setDownloads(next);
    })
      .then(keep)
      .catch(() => {});

    void subscribeLibrary(() => {
      if (disposed) return;
      void loadLibrary()
        .then(() => setLibraryLoading(false))
        .catch(() => {});
    })
      .then(keep)
      .catch(() => {});

    return () => {
      disposed = true;
      unsubscribers.forEach((unsubscribe) => unsubscribe());
    };
  }, [loadLibrary]);

  // -------------------------------------------------------------------------
  // Library actions
  // -------------------------------------------------------------------------

  const handleToggleFavorite = useCallback(
    async (track: Track) => {
      const nextFavorite = !track.favorite;
      setTracks((current) =>
        current.map((item) => (item.id === track.id ? { ...item, favorite: nextFavorite } : item)),
      );
      updateTrack({ ...track, favorite: nextFavorite });
      try {
        const ok = await setTrackFavorite(track.id, nextFavorite);
        if (!ok) throw new Error("Faixa não encontrada na biblioteca.");
      } catch (error) {
        setTracks((current) =>
          current.map((item) =>
            item.id === track.id ? { ...item, favorite: !nextFavorite } : item,
          ),
        );
        updateTrack({ ...track, favorite: !nextFavorite });
        pushToast({
          kind: "error",
          message: `Não foi possível atualizar o favorito: ${errorMessage(error)}`,
        });
      }
    },
    [updateTrack, pushToast],
  );

  const handleRescanLibrary = useCallback(async () => {
    const scanned = await scanLibrary();
    setTracks(scanned);
    const nextStats = await getLibraryStats();
    setStats(nextStats);
  }, []);

  // -------------------------------------------------------------------------
  // Addon actions
  // -------------------------------------------------------------------------

  const handleToggleAddon = useCallback(
    async (addon: InstalledAddon, enabled: boolean) => {
      const ok = await setAddonEnabled(addon.id, enabled);
      if (!ok) throw new Error("Não foi possível atualizar o addon.");
      setAddons((current) =>
        current.map((item) => (item.id === addon.id ? { ...item, enabled } : item)),
      );
      pushToast({
        kind: "success",
        message: enabled
          ? `Addon “${addon.manifest.name}” ativado.`
          : `Addon “${addon.manifest.name}” desativado.`,
      });
    },
    [pushToast],
  );

  const handleRemoveAddon = useCallback(
    async (addon: InstalledAddon) => {
      const ok = await removeAddon(addon.id);
      if (!ok) throw new Error("Addon não encontrado.");
      setAddons((current) => current.filter((item) => item.id !== addon.id));
      pushToast({ kind: "success", message: `Addon “${addon.manifest.name}” removido.` });
    },
    [pushToast],
  );

  const handleInstalledAddon = useCallback(
    (addon: InstalledAddon) => {
      setInstallOpen(false);
      setAddons((current) => {
        const exists = current.some((item) => item.id === addon.id);
        return exists
          ? current.map((item) => (item.id === addon.id ? addon : item))
          : [...current, addon];
      });
      pushToast({ kind: "success", message: `Addon “${addon.manifest.name}” instalado.` });
    },
    [pushToast],
  );

  // -------------------------------------------------------------------------
  // Settings actions
  // -------------------------------------------------------------------------

  const handleSaveFilter = useCallback(
    async (filter: QualityFilter) => {
      const updated = await saveQualityFilter(filter);
      setSettings(updated);
      pushToast({ kind: "success", message: "Filtro de qualidade salvo." });
    },
    [pushToast],
  );

  const handleSavePreferences = useCallback(
    async (seedAfterComplete: boolean) => {
      const updated = await savePreferences(seedAfterComplete);
      setSettings(updated);
      pushToast({
        kind: "info",
        message: seedAfterComplete
          ? "Semeadura ativada: o Tunio continuará compartilhando após concluir."
          : "Semeadura desativada: o compartilhamento para ao concluir.",
      });
    },
    [pushToast],
  );

  // -------------------------------------------------------------------------
  // Magnet modal
  // -------------------------------------------------------------------------

  const handleMagnetAdded = useCallback(
    (result: StartDownloadResult) => {
      setMagnetOpen(false);
      setDownloads((current) => {
        const exists = current.some((item) => item.id === result.download.id);
        return exists
          ? current.map((item) =>
              item.id === result.download.id ? result.download : item,
            )
          : [result.download, ...current];
      });
      pushToast({
        kind: result.created ? "success" : "info",
        message: result.created
          ? `Download adicionado: ${result.download.name}`
          : "Este torrent já está nos seus downloads.",
        actionLabel: "Ver downloads",
        onAction: () => navigate("downloads"),
      });
    },
    [pushToast, navigate],
  );

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------

  const filter = settings?.qualityFilter ?? DEFAULT_FILTER;
  const version = settings?.version ?? "0.1.0";
  const activeDownloads = downloads.filter(
    (item) => item.status !== "completed" && item.status !== "error",
  ).length;
  const readyLibraryCount = tracks.length;

  return (
    <div className="app-shell">
      <Sidebar
        view={view}
        onNavigate={navigate}
        activeDownloads={activeDownloads}
        libraryCount={readyLibraryCount}
        stats={stats}
        version={version}
        filter={filter}
      />

      <div className="app-main">
        <main className="content" ref={contentRef}>
          <div className={cx("view-slot", view !== "search" && "view-slot--hidden")}>
            <SearchView
              addons={addons}
              filter={filter}
              downloads={downloads}
              onOpenSettings={() => navigate("settings")}
              onOpenAddons={() => navigate("addons")}
              onOpenMagnet={() => setMagnetOpen(true)}
              onGoDownloads={() => navigate("downloads")}
              onGoLibrary={() => navigate("library")}
              pushToast={pushToast}
            />
          </div>

          {view === "downloads" && (
            <DownloadsView
              downloads={downloads}
              onOpenMagnet={() => setMagnetOpen(true)}
              onGoLibrary={() => navigate("library")}
              onGoSearch={() => navigate("search")}
              pushToast={pushToast}
            />
          )}

          {view === "library" && (
            <LibraryView
              tracks={tracks}
              loading={libraryLoading}
              onRefresh={handleRescanLibrary}
              onToggleFavorite={handleToggleFavorite}
              onGoSearch={() => navigate("search")}
              pushToast={pushToast}
            />
          )}

          {view === "addons" && (
            <AddonsView
              addons={addons}
              loading={addonsLoading}
              onOpenInstall={() => setInstallOpen(true)}
              onToggle={handleToggleAddon}
              onRemove={handleRemoveAddon}
              pushToast={pushToast}
            />
          )}

          {view === "settings" && (
            <SettingsView
              settings={settings}
              loading={settingsLoading}
              onReload={loadSettings}
              onSaveFilter={handleSaveFilter}
              onSavePreferences={handleSavePreferences}
              pushToast={pushToast}
            />
          )}
        </main>

        <PlayerBar onToggleFavorite={handleToggleFavorite} />
      </div>

      <MobileNav view={view} onNavigate={navigate} activeDownloads={activeDownloads} />

      <Toasts toasts={toasts} onDismiss={dismissToast} />

      {magnetOpen && (
        <MagnetModal onClose={() => setMagnetOpen(false)} onAdded={handleMagnetAdded} />
      )}
      {installOpen && (
        <InstallAddonModal onClose={() => setInstallOpen(false)} onInstalled={handleInstalledAddon} />
      )}
    </div>
  );
}
