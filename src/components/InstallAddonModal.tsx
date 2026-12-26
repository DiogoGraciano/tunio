import { useState, type FormEvent } from "react";
import { AlertTriangle, Loader2, Puzzle } from "lucide-react";
import { errorMessage, installAddon } from "../lib/api";
import type { InstalledAddon } from "../lib/types";
import { Modal } from "./Modal";

interface InstallAddonModalProps {
  onClose: () => void;
  onInstalled: (addon: InstalledAddon) => void;
}

export function InstallAddonModal({ onClose, onInstalled }: InstallAddonModalProps) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const trimmed = url.trim();
    if (!trimmed) {
      setError("Informe a URL do manifest.json do addon.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const installed = await installAddon(trimmed);
      onInstalled(installed);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Instalar addon"
      subtitle="Adicione um addon de música no formato Stremio a partir da URL do manifest.json."
      onClose={() => {
        if (!busy) onClose();
      }}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>
            Cancelar
          </button>
          <button
            type="submit"
            form="install-addon-form"
            className="btn btn--primary"
            disabled={busy || url.trim().length === 0}
          >
            {busy ? <Loader2 size={16} className="spin" aria-hidden /> : <Puzzle size={16} aria-hidden />}
            {busy ? "Instalando…" : "Instalar addon"}
          </button>
        </>
      }
    >
      <form id="install-addon-form" className="modal-form" onSubmit={handleSubmit}>
        <label className="field">
          <span className="field__label">URL do manifest.json</span>
          <input
            type="text"
            inputMode="url"
            className="input"
            value={url}
            onChange={(event) => {
              setUrl(event.target.value);
              if (error) setError(null);
            }}
            placeholder="https://exemplo.com/addon/manifest.json"
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="off"
            autoFocus
            disabled={busy}
            aria-invalid={error ? true : undefined}
          />
        </label>

        {error && (
          <div className="modal-error" role="alert">
            <AlertTriangle size={16} aria-hidden />
            <span>{error}</span>
          </div>
        )}

        <p className="modal__hint">
          O Tunio baixa o manifesto e verifica se o addon oferece recursos de música (catálogos,
          busca e streams). Instale apenas addons de fontes confiáveis — eles são servidores
          externos que você escolhe contatar.
        </p>
      </form>
    </Modal>
  );
}
