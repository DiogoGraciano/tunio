import { Download, Library, Puzzle, Search, Settings } from "lucide-react";
import { cx } from "../lib/format";
import type { View } from "../lib/types";

interface MobileNavProps {
  view: View;
  onNavigate: (view: View) => void;
  activeDownloads: number;
}

const ITEMS: { view: View; label: string; icon: typeof Search }[] = [
  { view: "search", label: "Buscar", icon: Search },
  { view: "downloads", label: "Downloads", icon: Download },
  { view: "library", label: "Biblioteca", icon: Library },
  { view: "addons", label: "Addons", icon: Puzzle },
  { view: "settings", label: "Ajustes", icon: Settings },
];

export function MobileNav({ view, onNavigate, activeDownloads }: MobileNavProps) {
  return (
    <nav className="mobile-nav" aria-label="Navegação principal">
      {ITEMS.map(({ view: target, label, icon: Icon }) => {
        const active = view === target;
        return (
          <button
            key={target}
            type="button"
            className={cx("mobile-nav__item", active && "mobile-nav__item--active")}
            onClick={() => onNavigate(target)}
            aria-current={active ? "page" : undefined}
          >
            <span className="mobile-nav__icon">
              <Icon size={20} aria-hidden />
              {target === "downloads" && activeDownloads > 0 && (
                <span className="mobile-nav__badge">{activeDownloads}</span>
              )}
            </span>
            <span>{label}</span>
          </button>
        );
      })}
    </nav>
  );
}
