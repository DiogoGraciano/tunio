import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Copy,
  Download,
  Info,
  ListMusic,
  Loader2,
  Plus,
  Puzzle,
  Search,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { errorMessage } from "../lib/api";
import { copyToClipboard } from "../lib/clipboard";
import { cx, formatDateTime } from "../lib/format";
import type { InstalledAddon, ToastItem } from "../lib/types";
import { Modal } from "../components/Modal";

type PushToast = (toast: Omit<ToastItem, "id">) => void;

interface AddonsViewProps {
  addons: InstalledAddon[];
  loading: boolean;
  onOpenInstall: () => void;
  onToggle: (addon: InstalledAddon, enabled: boolean) => Promise<void>;
  onRemove: (addon: InstalledAddon) => Promise<void>;
  pushToast: PushToast;
}

export function AddonsView({
  addons,
  loading,
  onOpenInstall,
  onToggle,
  onRemove,
  pushToast,
}: AddonsViewProps) {
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [pendingRemove, setPendingRemove] = useState<InstalledAddon | null>(null);
  const [removing, setRemoving] = useState(false);

  const handleToggle = async (addon: InstalledAddon, enabled: boolean) => {
    if (togglingId) return;
    setTogglingId(addon.id);
    try {
      await onToggle(addon, enabled);
    } catch (error) {
      pushToast({ kind: "error", message: errorMessage(error) });
    } finally {
      setTogglingId(null);
    }
  };

  const handleCopy = async (addon: InstalledAddon) => {
    const copied = await copyToClipboard(addon.url);
    if (copied) {
      pushToast({ kind: "success", message: "URL do addon copiada." });
    } else {
      pushToast({ kind: "error", message: "Não foi possível copiar a URL." });
    }
  };

  const closeRemove = () => {
    if (removing) return;
    setPendingRemove(null);
  };

  const confirmRemove = async () => {
    if (!pendingRemove || removing) return;
    setRemoving(true);
    try {
      await onRemove(pendingRemove);
      setPendingRemove(null);
    } catch (error) {
      pushToast({ kind: "error", message: errorMessage(error) });
    } finally {
      setRemoving(false);
    }
  };

  return (
    <section className="view addons-view">
      <header className="view-header">
        <div>
          <span className="eyebrow">Extensões</span>
          <h1 className="view-title">Addons</h1>
          <p className="view-subtitle">
            O Tunio não inclui fontes de conteúdo. Instale addons de música no formato Stremio para
            buscar catálogos e encontrar torrents.
          </p>
        </div>
        <div className="view-header__actions">
          <button type="button" className="btn btn--primary" onClick={onOpenInstall}>
            <Plus size={17} aria-hidden /> Instalar addon
          </button>
        </div>
      </header>

      <div className="banner banner--info">
        <ShieldCheck size={18} aria-hidden />
        <div>
          <p>
            Um addon é um servidor externo que você escolhe contatar. Instale apenas addons de
            fontes confiáveis e baixe somente conteúdo que você tem direito de acessar.
          </p>
        </div>
      </div>

      {loading && addons.length === 0 ? (
        <div className="addon-grid" aria-hidden>
          {Array.from({ length: 2 }).map((_, index) => (
            <div key={index} className="addon-card addon-card--skeleton">
              <div className="addon-card__head">
                <div className="skeleton skeleton--avatar" />
                <div className="addon-card__title-wrap">
                  <div className="skeleton skeleton--line" style={{ width: "55%" }} />
                  <div className="skeleton skeleton--line skeleton--short" style={{ width: "35%" }} />
                </div>
              </div>
              <div className="skeleton skeleton--line" style={{ width: "100%" }} />
              <div className="skeleton skeleton--line" style={{ width: "88%" }} />
              <div className="skeleton skeleton--line" style={{ width: "62%" }} />
              <div className="skeleton skeleton--button" style={{ width: "100%" }} />
            </div>
          ))}
        </div>
      ) : addons.length === 0 ? (
        <div className="empty-card">
          <div className="empty-card__icon">
            <Puzzle size={30} />
          </div>
          <h2>Nenhum addon instalado</h2>
          <p>
            Sem addons não há catálogo para explorar. Instale um addon de música informando a URL do{" "}
            <code>manifest.json</code>, ou use um link magnético diretamente na Busca.
          </p>
          <div className="empty-card__actions">
            <button type="button" className="btn btn--primary" onClick={onOpenInstall}>
              <Plus size={17} aria-hidden /> Instalar addon
            </button>
          </div>
        </div>
      ) : (
        <div className="addon-grid">
          {addons.map((addon) => (
            <AddonCard
              key={addon.id}
              addon={addon}
              busy={togglingId === addon.id}
              onToggle={(enabled) => void handleToggle(addon, enabled)}
              onCopy={() => void handleCopy(addon)}
              onRemove={() => setPendingRemove(addon)}
            />
          ))}
        </div>
      )}

      {pendingRemove && (
        <Modal
          title="Remover addon"
          subtitle={pendingRemove.manifest.name}
          onClose={closeRemove}
          size="sm"
          footer={
            <>
              <button type="button" className="btn btn--ghost" onClick={closeRemove} disabled={removing}>
                Cancelar
              </button>
              <button
                type="button"
                className="btn btn--danger"
                onClick={() => void confirmRemove()}
                disabled={removing}
              >
                {removing ? <Loader2 size={16} className="spin" aria-hidden /> : <Trash2 size={16} aria-hidden />}
                {removing ? "Removendo…" : "Remover addon"}
              </button>
            </>
          }
        >
          <p>
            O addon <strong>{pendingRemove.manifest.name}</strong> será removido da sua lista. Você
            pode instalá-lo novamente pela URL quando quiser.
          </p>
          <p className="modal__hint">
            Os downloads já iniciados e as faixas da Biblioteca não são afetados.
          </p>
        </Modal>
      )}
    </section>
  );
}

interface AddonCardProps {
  addon: InstalledAddon;
  busy: boolean;
  onToggle: (enabled: boolean) => void;
  onCopy: () => void;
  onRemove: () => void;
}

function AddonCard({ addon, busy, onToggle, onCopy, onRemove }: AddonCardProps) {
  const [logoFailed, setLogoFailed] = useState(false);
  const logo = addon.manifest.logo;

  useEffect(() => {
    setLogoFailed(false);
  }, [logo]);

  const showLogo = Boolean(logo) && !logoFailed;
  const catalogCount = addon.musicCatalogCount;
  const name = addon.manifest.name || addon.id;

  return (
    <article className={cx("addon-card", !addon.enabled && "addon-card--disabled")}>
      <div className="addon-card__head">
        <div className="addon-card__logo" aria-hidden>
          {showLogo ? (
            <img src={logo ?? undefined} alt="" onError={() => setLogoFailed(true)} />
          ) : (
            <Puzzle size={22} />
          )}
        </div>
        <div className="addon-card__title-wrap">
          <div className="addon-card__name-line">
            <h2 className="addon-card__name">{name}</h2>
            <span className="addon-card__version" title="Versão do addon">
              v{addon.manifest.version || "?"}
            </span>
          </div>
          <div className="addon-card__id" title={addon.id}>
            {addon.id}
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={addon.enabled}
          aria-label={addon.enabled ? `Desativar ${name}` : `Ativar ${name}`}
          className={cx("switch addon-card__toggle", addon.enabled && "switch--on")}
          onClick={() => onToggle(!addon.enabled)}
          disabled={busy}
          title={addon.enabled ? "Desativar addon" : "Ativar addon"}
        >
          <span className="switch__thumb" />
        </button>
      </div>

      <p className="addon-card__desc">{addon.manifest.description || "Sem descrição."}</p>

      <div className="addon-card__caps">
        <span className={cx("cap-chip", catalogCount > 0 && "cap-chip--on")}>
          <ListMusic size={13} aria-hidden />
          {catalogCount > 0
            ? `${catalogCount} ${catalogCount === 1 ? "catálogo" : "catálogos"}`
            : "Sem catálogo"}
        </span>
        <span className={cx("cap-chip", addon.canSearch && "cap-chip--on")}>
          <Search size={13} aria-hidden />
          {addon.canSearch ? "Busca" : "Sem busca"}
        </span>
        <span className={cx("cap-chip", addon.canStream && "cap-chip--on")}>
          <Download size={13} aria-hidden />
          {addon.canStream ? "Fontes torrent" : "Sem fontes"}
        </span>
      </div>

      {!addon.canStream && addon.enabled && (
        <div className="addon-warning">
          <AlertTriangle size={14} aria-hidden />
          <span>
            Este addon não declara o recurso de streams; a busca pode listar títulos sem fontes
            para baixar.
          </span>
        </div>
      )}

      <div className="addon-card__url">
        <span className="addon-card__url-text" title={addon.url}>
          {addon.url}
        </span>
        <button
          type="button"
          className="icon-btn icon-btn--sm"
          onClick={onCopy}
          aria-label="Copiar URL do addon"
          title="Copiar URL"
        >
          <Copy size={15} />
        </button>
      </div>

      <div className="addon-card__foot">
        <span className={cx("addon-card__status", addon.enabled && "addon-card__status--on")}>
          <span className="dot" aria-hidden /> {addon.enabled ? "Ativo" : "Desativado"}
        </span>
        <div className="addon-card__foot-right">
          <span className="addon-card__installed" title="Data de instalação">
            <Info size={13} aria-hidden /> {formatDateTime(addon.installedAt)}
          </span>
          <button
            type="button"
            className="btn btn--ghost btn--sm btn--danger-ghost"
            onClick={onRemove}
            disabled={busy}
          >
            <Trash2 size={15} aria-hidden /> Remover
          </button>
        </div>
      </div>
    </article>
  );
}
