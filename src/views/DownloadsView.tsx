import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  File,
  FileAudio,
  HardDrive,
  Loader2,
  Magnet,
  Pause,
  Play,
  Trash2,
  Users,
} from "lucide-react";
import {
  errorMessage,
  getDownloadFiles,
  pauseDownload,
  removeDownload,
  resumeDownload,
} from "../lib/api";
import {
  cx,
  formatBytes,
  formatDateTime,
  formatEta,
  formatPercent,
  formatSpeed,
  plural,
  splitDisplayName,
} from "../lib/format";
import type {
  Download as DownloadDto,
  DownloadFile,
  DownloadStatus,
  ToastItem,
} from "../lib/types";
import { CoverArt } from "../components/CoverArt";
import { Modal } from "../components/Modal";

type PushToast = (toast: Omit<ToastItem, "id">) => void;

interface DownloadsViewProps {
  downloads: DownloadDto[];
  onOpenMagnet: () => void;
  onGoLibrary: () => void;
  onGoSearch: () => void;
  pushToast: PushToast;
}

const STATUS_LABELS: Record<DownloadStatus, string> = {
  initializing: "Inicializando",
  downloading: "Baixando",
  paused: "Pausado",
  completed: "Concluído",
  error: "Erro",
};

type DownloadTab = "all" | "active" | "done";

const TABS: { value: DownloadTab; label: string }[] = [
  { value: "all", label: "Todos" },
  { value: "active", label: "Em andamento" },
  { value: "done", label: "Concluídos" },
];

function isOngoing(download: DownloadDto): boolean {
  return download.status === "initializing" || download.status === "downloading" || download.status === "paused";
}

export function DownloadsView({
  downloads,
  onOpenMagnet,
  onGoLibrary,
  onGoSearch,
  pushToast,
}: DownloadsViewProps) {
  const [tab, setTab] = useState<DownloadTab>("all");
  const [filesById, setFilesById] = useState<Record<number, DownloadFile[]>>({});
  const [filesBusy, setFilesBusy] = useState<Record<number, boolean>>({});
  const [openFiles, setOpenFiles] = useState<Record<number, boolean>>({});
  const [busyAction, setBusyAction] = useState<number | null>(null);
  const [pendingRemove, setPendingRemove] = useState<DownloadDto | null>(null);
  const [deleteFiles, setDeleteFiles] = useState(false);
  const [removing, setRemoving] = useState(false);

  const counts = useMemo(
    () => ({
      all: downloads.length,
      active: downloads.filter(isOngoing).length,
      done: downloads.filter((item) => item.status === "completed" || item.status === "error").length,
    }),
    [downloads],
  );

  const totalSpeed = useMemo(
    () =>
      downloads.reduce(
        (sum, item) => sum + (item.status === "downloading" ? item.downloadSpeedBps : 0),
        0,
      ),
    [downloads],
  );

  const visible = useMemo(() => {
    if (tab === "active") return downloads.filter(isOngoing);
    if (tab === "done") return downloads.filter((item) => item.status === "completed" || item.status === "error");
    return downloads;
  }, [downloads, tab]);

  const toggleFiles = async (download: DownloadDto) => {
    const id = download.id;
    const willOpen = !openFiles[id];
    setOpenFiles((previous) => ({ ...previous, [id]: willOpen }));
    if (!willOpen) return;
    if (!filesById[id]) {
      setFilesBusy((previous) => ({ ...previous, [id]: true }));
    }
    try {
      const files = await getDownloadFiles(id);
      setFilesById((previous) => ({ ...previous, [id]: files }));
    } catch (error) {
      setOpenFiles((previous) => ({ ...previous, [id]: false }));
      pushToast({ kind: "error", message: errorMessage(error) });
    } finally {
      setFilesBusy((previous) => ({ ...previous, [id]: false }));
    }
  };

  const handlePauseResume = async (download: DownloadDto) => {
    setBusyAction(download.id);
    try {
      if (download.status === "paused") {
        await resumeDownload(download.id);
      } else {
        await pauseDownload(download.id);
      }
    } catch (error) {
      pushToast({ kind: "error", message: errorMessage(error) });
    } finally {
      setBusyAction(null);
    }
  };

  const openRemove = (download: DownloadDto) => {
    setPendingRemove(download);
    setDeleteFiles(false);
  };

  const closeRemove = () => {
    if (removing) return;
    setPendingRemove(null);
    setDeleteFiles(false);
  };

  const confirmRemove = async () => {
    if (!pendingRemove || removing) return;
    setRemoving(true);
    try {
      await removeDownload(pendingRemove.id, deleteFiles);
      setPendingRemove(null);
      setDeleteFiles(false);
      pushToast({
        kind: "success",
        message: deleteFiles
          ? "Download removido e arquivos apagados do disco."
          : "Download removido. Os arquivos existentes continuam no disco.",
      });
    } catch (error) {
      pushToast({ kind: "error", message: errorMessage(error) });
    } finally {
      setRemoving(false);
    }
  };

  return (
    <section className="view downloads-view">
      <header className="view-header">
        <div>
          <span className="eyebrow">Transferências</span>
          <h1 className="view-title">Downloads</h1>
          <p className="view-subtitle">
            Acompanhe o progresso dos torrents, pause ou retome quando quiser e veja os arquivos de
            cada álbum.
          </p>
        </div>
        <div className="view-header__actions">
          <button type="button" className="btn btn--primary" onClick={onOpenMagnet}>
            <Magnet size={17} aria-hidden /> Novo magnet
          </button>
        </div>
      </header>

      {downloads.length === 0 ? (
        <div className="empty-card">
          <div className="empty-card__icon">
            <Download size={30} />
          </div>
          <h2>Nenhum download ainda</h2>
          <p>
            Escolha um álbum na Busca e clique em <strong>Baixar</strong> em uma das fontes
            disponíveis, ou cole um link magnético ou arquivo .torrent.
          </p>
          <div className="empty-card__actions">
            <button type="button" className="btn btn--primary" onClick={onGoSearch}>
              Buscar música
            </button>
            <button type="button" className="btn btn--ghost" onClick={onOpenMagnet}>
              <Magnet size={17} aria-hidden /> Adicionar magnet
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="downloads-toolbar">
            <div className="segmented" role="tablist" aria-label="Filtrar downloads">
              {TABS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  role="tab"
                  aria-selected={tab === item.value}
                  className={cx("segmented__btn", tab === item.value && "is-active")}
                  onClick={() => setTab(item.value)}
                >
                  {item.label}
                  <span className="segmented__count">{counts[item.value]}</span>
                </button>
              ))}
            </div>
            <div className="downloads-summary">
              <span>{plural(counts.active, "download em andamento", "downloads em andamento")}</span>
              {totalSpeed > 0 && (
                <>
                  <span className="dot-sep" aria-hidden>
                    ·
                  </span>
                  <span className="downloads-summary__speed">
                    <ArrowDown size={13} aria-hidden /> {formatSpeed(totalSpeed)}
                  </span>
                </>
              )}
            </div>
          </div>

          {visible.length === 0 ? (
            <div className="empty-card empty-card--compact">
              <div className="empty-card__icon">
                <Download size={26} />
              </div>
              <h2>Nada nesta aba</h2>
              <p>
                {tab === "active"
                  ? "Nenhum download em andamento ou pausado no momento."
                  : "Nenhum download concluído ou com erro por aqui."}
              </p>
              <div className="empty-card__actions">
                <button type="button" className="btn btn--ghost" onClick={() => setTab("all")}>
                  Ver todos os downloads
                </button>
              </div>
            </div>
          ) : (
            <div className="download-list">
              {visible.map((download) => {
                const percent = formatPercent(download.progressBytes, download.totalBytes);
                const ongoing = download.status === "initializing" || download.status === "downloading";
                const paused = download.status === "paused";
                const completed = download.status === "completed";
                const failed = download.status === "error";
                const filesOpen = Boolean(openFiles[download.id]);
                const files = filesById[download.id];
                const loadingFiles = Boolean(filesBusy[download.id]);
                const actionBusy = busyAction === download.id;
                const eta = formatEta(download.etaSecs);
                const title = download.sourceTitle || download.name;

                return (
                  <article key={download.id} className={cx("download-card", `download-card--${download.status}`)}>
                    <div className="download-card__top">
                      <CoverArt
                        seed={title}
                        title={splitDisplayName(title).primary}
                        size="md"
                        rounded="md"
                        className="download-card__art"
                      />
                      <div className="download-card__info">
                        <div className="download-card__nameline">
                          <h2 className="download-card__name" title={download.name}>
                            {download.name}
                          </h2>
                          {download.qualityLabel && (
                            <span className="chip chip--quality">{download.qualityLabel}</span>
                          )}
                          <span className={cx("status-pill", `status-pill--${download.status}`)}>
                            {STATUS_LABELS[download.status]}
                          </span>
                        </div>
                        <p className="download-card__sub">
                          {download.sourceTitle && download.sourceTitle !== download.name && (
                            <span title={download.sourceTitle}>{download.sourceTitle}</span>
                          )}
                          <span>
                            <Clock size={13} aria-hidden /> Adicionado em {formatDateTime(download.addedAt)}
                          </span>
                          {download.completedAt != null && completed && (
                            <span>Concluído em {formatDateTime(download.completedAt)}</span>
                          )}
                        </p>
                      </div>
                      <div className="download-card__actions">
                        {ongoing && (
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm"
                            onClick={() => void handlePauseResume(download)}
                            disabled={actionBusy}
                          >
                            {actionBusy ? (
                              <Loader2 size={15} className="spin" aria-hidden />
                            ) : (
                              <Pause size={15} aria-hidden />
                            )}
                            Pausar
                          </button>
                        )}
                        {paused && (
                          <button
                            type="button"
                            className="btn btn--primary btn--sm"
                            onClick={() => void handlePauseResume(download)}
                            disabled={actionBusy}
                          >
                            {actionBusy ? (
                              <Loader2 size={15} className="spin" aria-hidden />
                            ) : (
                              <Play size={15} aria-hidden />
                            )}
                            Retomar
                          </button>
                        )}
                        {completed && (
                          <button type="button" className="btn btn--primary btn--sm" onClick={onGoLibrary}>
                            <Play size={15} aria-hidden /> Ouvir
                          </button>
                        )}
                        {!failed && (
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm btn--danger-ghost"
                            onClick={() => openRemove(download)}
                            title="Remover download"
                          >
                            <Trash2 size={15} aria-hidden />
                            {completed ? "Remover" : "Cancelar"}
                          </button>
                        )}
                        {failed && (
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm btn--danger-ghost"
                            onClick={() => openRemove(download)}
                            title="Remover download com erro"
                          >
                            <Trash2 size={15} aria-hidden /> Remover
                          </button>
                        )}
                      </div>
                    </div>

                    {failed && (
                      <div className="download-card__error" role="alert">
                        <AlertTriangle size={16} aria-hidden />
                        <span>{download.error || "O download falhou. Remova e tente novamente com outra fonte."}</span>
                      </div>
                    )}

                    {!failed && (
                      <div className="download-progress">
                        <div
                          className={cx(
                            "progress",
                            paused && "progress--paused",
                            completed && "progress--done",
                            download.status === "initializing" && "progress--indeterminate",
                          )}
                          role="progressbar"
                          aria-label={`Progresso de ${download.name}`}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={download.status === "initializing" ? undefined : Math.round(percent)}
                        >
                          <div className="progress__bar" style={{ width: `${percent}%` }} />
                        </div>
                        <div className="download-card__stats">
                          <span className="download-card__stat">
                            <HardDrive size={13} aria-hidden />
                            {download.totalBytes > 0 ? (
                              <>
                                <strong>{formatBytes(download.progressBytes)}</strong> de{" "}
                                {formatBytes(download.totalBytes)}
                              </>
                            ) : (
                              "Obtendo tamanho…"
                            )}
                          </span>
                          <span className="download-card__stat">
                            {download.status === "downloading" && (
                              <>
                                <span>
                                  <ArrowDown size={13} aria-hidden /> {formatSpeed(download.downloadSpeedBps)}
                                </span>
                                <span>
                                  <ArrowUp size={13} aria-hidden /> {formatSpeed(download.uploadSpeedBps)}
                                </span>
                                {eta && <span>resta {eta}</span>}
                                {download.peers != null && (
                                  <span>
                                    <Users size={13} aria-hidden /> {plural(download.peers, "peer", "peers")}
                                  </span>
                                )}
                              </>
                            )}
                            {paused && <span>Download pausado</span>}
                            {completed && (
                              <span>
                                {plural(download.selectedFiles, "arquivo selecionado", "arquivos selecionados")}
                              </span>
                            )}
                          </span>
                          {download.totalBytes > 0 && (
                            <span className="download-card__percent">{Math.round(percent)}%</span>
                          )}
                        </div>
                      </div>
                    )}

                    <div className="download-card__files">
                      <button
                        type="button"
                        className="download-card__files-toggle"
                        onClick={() => void toggleFiles(download)}
                        aria-expanded={filesOpen}
                        aria-controls={`download-files-${download.id}`}
                      >
                        {filesOpen ? <ChevronUp size={15} aria-hidden /> : <ChevronDown size={15} aria-hidden />}
                        {filesOpen ? "Ocultar arquivos" : "Ver arquivos"}
                        {download.totalFiles > 0 && <span className="chip">{download.totalFiles}</span>}
                      </button>

                      {filesOpen && (
                        <div id={`download-files-${download.id}`} className="download-card__files-body">
                          {loadingFiles && !files && (
                            <div className="files-loading">
                              <Loader2 size={15} className="spin" aria-hidden /> Carregando arquivos…
                            </div>
                          )}
                          {files && files.length === 0 && (
                            <div className="files-loading">
                              Os metadados ainda não foram recebidos. Os arquivos aparecem aqui assim que o
                              torrent for inicializado.
                            </div>
                          )}
                          {files && files.length > 0 && (
                            <ul className="file-list">
                              {files.map((file) => {
                                const name = file.path.split(/[/\\]/).pop() || file.path;
                                return (
                                  <li
                                    key={file.fileIndex}
                                    className={cx("file-row", !file.selected && "file-row--ignored")}
                                    title={file.path}
                                  >
                                    {file.isAudio ? (
                                      <FileAudio size={15} className="file-row__icon" aria-hidden />
                                    ) : (
                                      <File size={15} className="file-row__icon" aria-hidden />
                                    )}
                                    <span className="file-row__name">{name}</span>
                                    {!file.selected && <span className="file-row__tag">Ignorado</span>}
                                    {file.selected && file.isAudio && (
                                      <span className="file-row__tag file-row__tag--audio">Áudio</span>
                                    )}
                                    <span className="file-row__size">{formatBytes(file.length)}</span>
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}

      {pendingRemove && (
        <Modal
          title={
            pendingRemove.status === "completed"
              ? "Remover download"
              : pendingRemove.status === "error"
                ? "Remover download com erro"
                : "Cancelar download"
          }
          subtitle={pendingRemove.name}
          onClose={closeRemove}
          size="sm"
          footer={
            <>
              <button type="button" className="btn btn--ghost" onClick={closeRemove} disabled={removing}>
                Manter
              </button>
              <button
                type="button"
                className="btn btn--danger"
                onClick={() => void confirmRemove()}
                disabled={removing}
              >
                {removing ? <Loader2 size={16} className="spin" aria-hidden /> : <Trash2 size={16} aria-hidden />}
                {removing ? "Removendo…" : "Remover"}
              </button>
            </>
          }
        >
          <p>
            O torrent será removido da lista de downloads.{" "}
            {pendingRemove.status === "completed"
              ? "As faixas já baixadas podem continuar disponíveis na Biblioteca se você não marcar a opção abaixo."
              : "O progresso atual deste download será descartado."}
          </p>
          <label className="checkbox-row checkbox-row--danger">
            <input
              type="checkbox"
              checked={deleteFiles}
              onChange={(event) => setDeleteFiles(event.target.checked)}
              disabled={removing}
            />
            <span>
              <strong>Excluir também os arquivos do disco</strong>
              <br />
              {deleteFiles
                ? "Os arquivos baixados serão apagados e as faixas sairão da Biblioteca."
                : "Os arquivos já baixados permanecem no disco e podem ser reencontrados pela Biblioteca."}
            </span>
          </label>
        </Modal>
      )}
    </section>
  );
}
