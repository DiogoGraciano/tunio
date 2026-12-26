import { useState, type FormEvent } from "react";
import { AlertTriangle, Loader2, Magnet } from "lucide-react";
import { addMagnet, errorMessage } from "../lib/api";
import type { StartDownloadResult } from "../lib/types";
import { Modal } from "./Modal";

interface MagnetModalProps {
  onClose: () => void;
  onAdded: (result: StartDownloadResult) => void;
}

export function MagnetModal({ onClose, onAdded }: MagnetModalProps) {
  const [source, setSource] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const trimmed = source.trim();
    if (!trimmed) {
      setError("Cole um link magnético ou a URL de um arquivo .torrent.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await addMagnet(trimmed);
      onAdded(result);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Adicionar por magnet"
      subtitle="Baixe diretamente de um link magnético ou de uma URL .torrent, sem passar por um addon."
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
            form="magnet-form"
            className="btn btn--primary"
            disabled={busy || source.trim().length === 0}
          >
            {busy ? <Loader2 size={16} className="spin" aria-hidden /> : <Magnet size={16} aria-hidden />}
            {busy ? "Adicionando…" : "Adicionar download"}
          </button>
        </>
      }
    >
      <form id="magnet-form" className="modal-form" onSubmit={handleSubmit}>
        <label className="field">
          <span className="field__label">Link magnético ou URL do .torrent</span>
          <textarea
            className="textarea textarea--mono"
            value={source}
            onChange={(event) => {
              setSource(event.target.value);
              if (error) setError(null);
            }}
            placeholder={"magnet:?xt=urn:btih:…\nhttps://exemplo.com/album.torrent"}
            rows={4}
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
          O download aparece em Downloads assim que os metadados forem encontrados. Baixe apenas
          conteúdo que você tem direito de acessar.
        </p>
      </form>
    </Modal>
  );
}
