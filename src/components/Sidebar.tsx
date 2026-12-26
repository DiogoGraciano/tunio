import { Download, HardDrive, Library, Puzzle, Search, Settings, SlidersHorizontal } from "lucide-react";
import { cx, formatBytes, isFilterActive } from "../lib/format";
import type { LibraryStats, QualityFilter, View } from "../lib/types";

interface SidebarProps {
  view: View;
  onNavigate: (view: View) => void;
  activeDownloads: number;
  libraryCount: number;
  stats: LibraryStats | null;
  version: string;
  filter: QualityFilter;
}

const NAV_ITEMS: { view: View; label: string; icon: typeof Search }[] = [
  { view: "search", label: "Buscar", icon: Search },
  { view: "downloads", label: "Downloads", icon: Download },
  { view: "library", label: "Biblioteca", icon: Library },
  { view: "addons", label: "Addons", icon: Puzzle },
  { view: "settings", label: "Ajustes", icon: Settings },
];

export function Sidebar({
  view,
  onNavigate,
  activeDownloads,
  libraryCount,
  stats,
  version,
  filter,
}: SidebarProps) {
  const used = stats?.libraryBytes ?? 0;
  const free = stats?.freeSpaceBytes ?? null;
  const total = used + (free ?? 0);
  const usedPercent = total > 0 ? Math.min(100, (used / total) * 100) : 0;

  return (
    <aside className="sidebar">
      <div className="brand">
        <img src="/tunio.svg" alt="" className="brand__logo" />
        <div>
          <div className="brand__name">Tunio</div>
          <div className="brand__tagline">Sua música, do seu jeito</div>
        </div>
      </div>

      <nav className="sidebar__nav" aria-label="Navegação principal">
        {NAV_ITEMS.map(({ view: target, label, icon: Icon }) => {
          const active = view === target;
          const badge =
            target === "downloads" && activeDownloads > 0
              ? activeDownloads
              : target === "library" && libraryCount > 0
                ? libraryCount
                : null;
          return (
            <button
              key={target}
              type="button"
              className={cx("nav-item", active && "nav-item--active")}
              onClick={() => onNavigate(target)}
              aria-current={active ? "page" : undefined}
            >
              <Icon size={19} aria-hidden />
              <span className="nav-item__label">{label}</span>
              {badge !== null && (
                <span className={cx("nav-item__badge", target === "downloads" && "nav-item__badge--accent")}>
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="sidebar__spacer" />

      {isFilterActive(filter) && (
        <button
          type="button"
          className="sidebar__filter"
          onClick={() => onNavigate("settings")}
          title="Abrir ajustes de qualidade"
        >
          <SlidersHorizontal size={15} aria-hidden />
          <div>
            <span className="sidebar__filter-label">Filtro ativo</span>
            <span className="sidebar__filter-value">Qualidade restrita</span>
          </div>
        </button>
      )}

      <div className="storage-card">
        <div className="storage-card__head">
          <span className="storage-card__title">
            <HardDrive size={14} aria-hidden /> Armazenamento
          </span>
          <span className="storage-card__percent">{stats ? `${Math.round(usedPercent)}%` : "—"}</span>
        </div>
        <div className="storage-card__bar" aria-hidden>
          <div className="storage-card__fill" style={{ width: `${usedPercent}%` }} />
        </div>
        <div className="storage-card__info">
          <span>{stats ? `${formatBytes(used)} na biblioteca` : "Calculando…"}</span>
          <span>{free !== null ? `${formatBytes(free)} livres` : ""}</span>
        </div>
      </div>

      <div className="sidebar__footer">
        <span>Tunio v{version}</span>
        <span>Sem catálogo embutido</span>
      </div>
    </aside>
  );
}
