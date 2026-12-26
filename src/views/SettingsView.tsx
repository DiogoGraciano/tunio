import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  HardDrive,
  Info,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import { errorMessage } from "../lib/api";
import { copyToClipboard } from "../lib/clipboard";
import {
  cx,
  describeFilter,
  filterEquals,
  formatSampleRate,
  matchesFilter,
  MIN_BIT_DEPTH_OPTIONS,
  MIN_BITRATE_OPTIONS,
  MIN_SAMPLE_RATE_OPTIONS,
} from "../lib/format";
import {
  CODEC_OPTIONS,
  DEFAULT_FILTER,
  type AudioQuality,
  type Codec,
  type QualityFilter,
  type Settings,
  type ToastItem,
} from "../lib/types";

type PushToast = (toast: Omit<ToastItem, "id">) => void;

interface SettingsViewProps {
  settings: Settings | null;
  loading: boolean;
  onReload: () => Promise<void>;
  onSaveFilter: (filter: QualityFilter) => Promise<void>;
  onSavePreferences: (seedAfterComplete: boolean) => Promise<void>;
  pushToast: PushToast;
}

interface Preset {
  id: string;
  label: string;
  description: string;
  filter: QualityFilter;
}

const PRESETS: Preset[] = [
  {
    id: "all",
    label: "Tudo",
    description: "Sem restrições: aceita qualquer codec e qualidade.",
    filter: DEFAULT_FILTER,
  },
  {
    id: "lossless",
    label: "Lossless",
    description: "Somente formatos sem perdas (FLAC, ALAC, WAV, AIFF, DSD, APE, WavPack).",
    filter: { ...DEFAULT_FILTER, losslessOnly: true },
  },
  {
    id: "hires",
    label: "Hi-Res",
    description: "Somente lossless em alta resolução (acima de 16-bit/44,1 kHz, ou DSD).",
    filter: { ...DEFAULT_FILTER, hiresOnly: true },
  },
  {
    id: "flac",
    label: "FLAC",
    description: "Somente arquivos FLAC, em qualquer resolução.",
    filter: { ...DEFAULT_FILTER, allowedCodecs: ["flac"] },
  },
  {
    id: "mp3-320",
    label: "MP3 320",
    description: "Somente MP3 com pelo menos 320 kbps.",
    filter: { ...DEFAULT_FILTER, allowedCodecs: ["mp3"], minBitrateKbps: 320 },
  },
  {
    id: "cd",
    label: "CD 16/44.1",
    description: "Lossless com pelo menos 16-bit e 44,1 kHz.",
    filter: {
      ...DEFAULT_FILTER,
      losslessOnly: true,
      minBitDepth: 16,
      minSampleRateHz: 44100,
    },
  },
];

const LOSSLESS_CODECS = CODEC_OPTIONS.filter((option) => option.lossless);
const LOSSY_CODECS = CODEC_OPTIONS.filter((option) => !option.lossless);

const SAMPLE_QUALITIES: { name: string; quality: AudioQuality }[] = [
  {
    name: "MP3 128 kbps",
    quality: {
      codec: "mp3",
      lossless: false,
      hires: false,
      bitrateKbps: 128,
      bitDepth: null,
      sampleRateHz: 44100,
      channels: 2,
      label: "MP3 128 kbps",
    },
  },
  {
    name: "MP3 320 kbps",
    quality: {
      codec: "mp3",
      lossless: false,
      hires: false,
      bitrateKbps: 320,
      bitDepth: null,
      sampleRateHz: 44100,
      channels: 2,
      label: "MP3 320 kbps",
    },
  },
  {
    name: "AAC 256 kbps",
    quality: {
      codec: "aac",
      lossless: false,
      hires: false,
      bitrateKbps: 256,
      bitDepth: null,
      sampleRateHz: 44100,
      channels: 2,
      label: "AAC 256 kbps",
    },
  },
  {
    name: "FLAC 16-bit / 44,1 kHz",
    quality: {
      codec: "flac",
      lossless: true,
      hires: false,
      bitrateKbps: null,
      bitDepth: 16,
      sampleRateHz: 44100,
      channels: 2,
      label: "FLAC 16-bit / 44,1 kHz",
    },
  },
  {
    name: "FLAC 24-bit / 96 kHz",
    quality: {
      codec: "flac",
      lossless: true,
      hires: true,
      bitrateKbps: null,
      bitDepth: 24,
      sampleRateHz: 96000,
      channels: 2,
      label: "FLAC 24-bit / 96 kHz",
    },
  },
  {
    name: "FLAC 24-bit / 192 kHz",
    quality: {
      codec: "flac",
      lossless: true,
      hires: true,
      bitrateKbps: null,
      bitDepth: 24,
      sampleRateHz: 192000,
      channels: 2,
      label: "FLAC 24-bit / 192 kHz",
    },
  },
];

function cloneFilter(filter: QualityFilter): QualityFilter {
  return { ...filter, allowedCodecs: [...filter.allowedCodecs] };
}

function parseOptionalNumber(value: string): number | null {
  if (value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function SettingsView({
  settings,
  loading,
  onReload,
  onSaveFilter,
  onSavePreferences,
  pushToast,
}: SettingsViewProps) {
  const savedFilter = settings?.qualityFilter ?? DEFAULT_FILTER;
  const savedKey = JSON.stringify(savedFilter);

  const [draft, setDraft] = useState<QualityFilter>(() => cloneFilter(savedFilter));
  const [saving, setSaving] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [seedValue, setSeedValue] = useState(settings?.seedAfterComplete ?? false);
  const [seedSaving, setSeedSaving] = useState(false);

  // Re-sync the draft only when the persisted filter actually changes, so
  // saving unrelated preferences never discards unsaved edits.
  useEffect(() => {
    setDraft(cloneFilter(savedFilter));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey]);

  const seedSaved = settings?.seedAfterComplete ?? false;
  useEffect(() => {
    setSeedValue(seedSaved);
  }, [seedSaved]);

  const handleReload = async () => {
    if (reloading) return;
    setReloading(true);
    try {
      await onReload();
    } finally {
      setReloading(false);
    }
  };

  if (!settings) {
    return (
      <section className="view settings-view">
        <header className="view-header">
          <div>
            <span className="eyebrow">Preferências</span>
            <h1 className="view-title">Ajustes</h1>
            <p className="view-subtitle">
              Defina o que conta como qualidade aceitável e como o Tunio baixa e compartilha
              arquivos.
            </p>
          </div>
        </header>

        {loading ? (
          <div className="settings-grid" aria-hidden>
            <div className="skeleton skeleton--card skeleton--card-tall" />
            <div className="skeleton skeleton--card" />
            <div className="skeleton skeleton--card" />
          </div>
        ) : (
          <div className="empty-card empty-card--compact">
            <div className="empty-card__icon">
              <AlertTriangle size={28} />
            </div>
            <h2>Não foi possível carregar os ajustes</h2>
            <p>
              O aplicativo não conseguiu ler as configurações locais. Verifique se o banco de dados
              está acessível e tente novamente.
            </p>
            <div className="empty-card__actions">
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => void handleReload()}
                disabled={reloading}
              >
                {reloading ? (
                  <Loader2 size={16} className="spin" aria-hidden />
                ) : (
                  <RefreshCw size={16} aria-hidden />
                )}
                {reloading ? "Tentando…" : "Tentar novamente"}
              </button>
            </div>
          </div>
        )}
      </section>
    );
  }

  const dirty = !filterEquals(draft, savedFilter);
  const activePreset = PRESETS.find((preset) => filterEquals(draft, preset.filter));

  const toggleCodec = (codec: Codec) => {
    setDraft((current) => {
      const has = current.allowedCodecs.includes(codec);
      const allowedCodecs = CODEC_OPTIONS.filter((option) =>
        option.value === codec ? !has : current.allowedCodecs.includes(option.value),
      ).map((option) => option.value);
      return { ...current, allowedCodecs };
    });
  };

  const applyPreset = (preset: Preset) => {
    setDraft(cloneFilter(preset.filter));
  };

  const handleSave = async () => {
    if (saving || !dirty) return;
    setSaving(true);
    try {
      await onSaveFilter(cloneFilter(draft));
    } catch (error) {
      pushToast({ kind: "error", message: errorMessage(error) });
    } finally {
      setSaving(false);
    }
  };

  const handleSeedToggle = async () => {
    if (seedSaving) return;
    const next = !seedValue;
    setSeedValue(next);
    setSeedSaving(true);
    try {
      await onSavePreferences(next);
    } catch (error) {
      setSeedValue(seedSaved);
      pushToast({ kind: "error", message: errorMessage(error) });
    } finally {
      setSeedSaving(false);
    }
  };

  const handleCopyPath = async (message: string, value: string) => {
    const copied = await copyToClipboard(value);
    pushToast(
      copied
        ? { kind: "success", message }
        : { kind: "error", message: "Não foi possível copiar o caminho." },
    );
  };

  const renderCodecChip = (option: (typeof CODEC_OPTIONS)[number]) => {
    const selected = draft.allowedCodecs.includes(option.value);
    return (
      <button
        key={option.value}
        type="button"
        className={cx("codec-chip", selected && "codec-chip--on")}
        aria-pressed={selected}
        onClick={() => toggleCodec(option.value)}
        title={selected ? `Remover ${option.label} dos codecs permitidos` : `Permitir apenas ${option.label} (além dos outros marcados)`}
      >
        {selected ? <Check size={13} aria-hidden /> : <Plus size={13} aria-hidden />}
        {option.label}
      </button>
    );
  };

  return (
    <section className="view settings-view">
      <header className="view-header">
        <div>
          <span className="eyebrow">Preferências</span>
          <h1 className="view-title">Ajustes</h1>
          <p className="view-subtitle">
            Defina o que conta como qualidade aceitável e como o Tunio baixa e compartilha
            arquivos.
          </p>
        </div>
      </header>

      <div className="settings-grid">
        <section className="settings-card" aria-labelledby="quality-filter-title">
          <div className="settings-card__head">
            <div>
              <h2 className="settings-card__title" id="quality-filter-title">
                <SlidersHorizontal size={18} aria-hidden /> Filtro de qualidade
              </h2>
              <p className="settings-card__desc">
                Escolha quais fontes contam como compatíveis na busca. O filtro não bloqueia nada:
                ele destaca e ordena as fontes que atendem aos critérios, e você ainda pode baixar
                qualquer uma manualmente.
              </p>
            </div>
          </div>

          <div className="settings-group">
            <div className="settings-group__label">
              <span>Presets rápidos</span>
              <span className="settings-group__hint">Clique para preencher o filtro</span>
            </div>
            <div className="preset-row">
              {PRESETS.map((preset) => {
                const active = activePreset?.id === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    className={cx("preset-btn", active && "preset-btn--active")}
                    aria-pressed={active}
                    title={preset.description}
                    onClick={() => applyPreset(preset)}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
            <p className="preset-description">
              {activePreset
                ? activePreset.description
                : "Filtro personalizado: combina os critérios escolhidos abaixo."}
            </p>
          </div>

          <div className="settings-toggles">
            <div className="switch-row">
              <div className="switch-row__text">
                <strong>Somente lossless</strong>
                <p>Aceita apenas formatos sem perdas: FLAC, ALAC, WAV, AIFF, DSD, APE e WavPack.</p>
              </div>
              <div className="switch-row__control">
                <button
                  type="button"
                  role="switch"
                  aria-checked={draft.losslessOnly}
                  aria-label="Somente lossless"
                  className={cx("switch", draft.losslessOnly && "switch--on")}
                  onClick={() => setDraft((current) => ({ ...current, losslessOnly: !current.losslessOnly }))}
                >
                  <span className="switch__thumb" />
                </button>
              </div>
            </div>
            <div className="switch-row">
              <div className="switch-row__text">
                <strong>Somente Hi-Res</strong>
                <p>
                  Aceita apenas lossless em alta resolução (acima de 16-bit/44,1 kHz, ou DSD). Já
                  implica lossless.
                </p>
              </div>
              <div className="switch-row__control">
                <button
                  type="button"
                  role="switch"
                  aria-checked={draft.hiresOnly}
                  aria-label="Somente Hi-Res"
                  className={cx("switch", draft.hiresOnly && "switch--on")}
                  onClick={() => setDraft((current) => ({ ...current, hiresOnly: !current.hiresOnly }))}
                >
                  <span className="switch__thumb" />
                </button>
              </div>
            </div>
          </div>

          <div className="settings-group">
            <div className="settings-group__label">
              <span>Codecs permitidos</span>
              <span className="settings-group__hint">Nenhum marcado = todos os codecs</span>
            </div>
            <div className="codec-groups">
              <div className="codec-group">
                <span className="codec-group__label">Sem perdas</span>
                <div className="codec-group__chips">{LOSSLESS_CODECS.map(renderCodecChip)}</div>
              </div>
              <div className="codec-group">
                <span className="codec-group__label">Com perdas</span>
                <div className="codec-group__chips">{LOSSY_CODECS.map(renderCodecChip)}</div>
              </div>
            </div>
            {draft.allowedCodecs.length > 0 && (
              <p className="settings-group__footnote">
                Com codecs marcados, fontes de outros codecs ou sem codec identificado ficam fora do
                filtro.{" "}
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => setDraft((current) => ({ ...current, allowedCodecs: [] }))}
                >
                  Limpar seleção
                </button>
              </p>
            )}
          </div>

          <div className="settings-group">
            <div className="settings-group__label">
              <span>Mínimos de qualidade</span>
              <span className="settings-group__hint">Deixe em “Sem mínimo” para não restringir</span>
            </div>
            <div className="select-grid">
              <label className="field">
                <span className="field__label">Bitrate mínimo</span>
                <select
                  className="select"
                  value={draft.minBitrateKbps ?? ""}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      minBitrateKbps: parseOptionalNumber(event.target.value),
                    }))
                  }
                >
                  <option value="">Sem mínimo</option>
                  {MIN_BITRATE_OPTIONS.map((value) => (
                    <option key={value} value={value}>
                      {value} kbps
                    </option>
                  ))}
                </select>
                <span className="field__hint">
                  Aplicado só a formatos com perdas (MP3, AAC, OGG, Opus…); lossless passa sem
                  precisar de bitrate.
                </span>
              </label>

              <label className="field">
                <span className="field__label">Profundidade mínima</span>
                <select
                  className="select"
                  value={draft.minBitDepth ?? ""}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      minBitDepth: parseOptionalNumber(event.target.value),
                    }))
                  }
                >
                  <option value="">Sem mínimo</option>
                  {MIN_BIT_DEPTH_OPTIONS.map((value) => (
                    <option key={value} value={value}>
                      {value}-bit
                    </option>
                  ))}
                </select>
                <span className="field__hint">
                  Exige que a fonte informe a profundidade. Fontes sem esse dado ficam fora do
                  filtro.
                </span>
              </label>

              <label className="field">
                <span className="field__label">Taxa de amostragem mínima</span>
                <select
                  className="select"
                  value={draft.minSampleRateHz ?? ""}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      minSampleRateHz: parseOptionalNumber(event.target.value),
                    }))
                  }
                >
                  <option value="">Sem mínimo</option>
                  {MIN_SAMPLE_RATE_OPTIONS.map((value) => (
                    <option key={value} value={value}>
                      {formatSampleRate(value)}
                    </option>
                  ))}
                </select>
                <span className="field__hint">
                  Ex.: 96 kHz ou mais para faixas de alta resolução. Fontes sem esse dado ficam fora
                  do filtro.
                </span>
              </label>
            </div>
          </div>

          <div className="filter-preview">
            <div className="filter-preview__head">
              <span>Como o filtro está agora:</span>
              <span className="filter-preview__summary">
                <Sparkles size={13} aria-hidden /> {describeFilter(draft)}
              </span>
            </div>
            <div className="filter-preview__samples">
              {SAMPLE_QUALITIES.map((sample) => {
                const pass = matchesFilter(sample.quality, draft);
                return (
                  <span
                    key={sample.name}
                    className={cx("sample-result", pass ? "sample-result--pass" : "sample-result--fail")}
                    title={pass ? "Compatível com o filtro" : "Fora do filtro"}
                  >
                    {pass ? <Check size={12} aria-hidden /> : <X size={12} aria-hidden />}
                    {sample.name}
                  </span>
                );
              })}
            </div>
            <p className="filter-preview__hint">
              Exemplos ilustrativos de como as fontes são classificadas. A classificação real usa o
              nome do torrent, o título e os metadados do arquivo baixado.
            </p>
          </div>

          <div className="settings-actions">
            {dirty ? (
              <span className="settings-actions__note">
                <span className="dot dot--warning" aria-hidden /> Alterações não salvas
              </span>
            ) : (
              <span className="settings-actions__note settings-actions__note--saved">
                <Check size={14} aria-hidden /> Filtro salvo
              </span>
            )}
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => setDraft(cloneFilter(DEFAULT_FILTER))}
              disabled={saving || !settings || filterEquals(draft, DEFAULT_FILTER)}
              title="Preencher com o filtro padrão (tudo)"
            >
              <RotateCcw size={15} aria-hidden /> Restaurar padrão
            </button>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => setDraft(cloneFilter(savedFilter))}
              disabled={!dirty || saving}
            >
              Descartar
            </button>
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => void handleSave()}
              disabled={!dirty || saving}
            >
              {saving ? <Loader2 size={15} className="spin" aria-hidden /> : <Save size={15} aria-hidden />}
              {saving ? "Salvando…" : "Salvar filtro"}
            </button>
          </div>
        </section>

        <section className="settings-card" aria-labelledby="storage-title">
          <div className="settings-card__head">
            <div>
              <h2 className="settings-card__title" id="storage-title">
                <HardDrive size={18} aria-hidden /> Downloads e armazenamento
              </h2>
              <p className="settings-card__desc">
                Controle o compartilhamento via BitTorrent e veja onde o Tunio guarda os arquivos.
              </p>
            </div>
          </div>

          <div className="switch-row">
            <div className="switch-row__text">
              <strong>Semear após concluir</strong>
              <p>
                Continua enviando dados do torrent depois que o download termina. Desligue para
                parar de compartilhar assim que o arquivo estiver completo.
              </p>
            </div>
            <div className="switch-row__control">
              {seedSaving && <Loader2 size={15} className="spin" aria-hidden />}
              <button
                type="button"
                role="switch"
                aria-checked={seedValue}
                aria-label="Semear após concluir"
                className={cx("switch", seedValue && "switch--on")}
                onClick={() => void handleSeedToggle()}
                disabled={seedSaving}
              >
                <span className="switch__thumb" />
              </button>
            </div>
          </div>

          <div className="path-row">
            <div className="path-row__text">
              <span className="path-row__label">Pasta de downloads</span>
              <span className="path-row__value">{settings.downloadsDir}</span>
            </div>
            <button
              type="button"
              className="icon-btn path-row__copy"
              onClick={() => void handleCopyPath("Pasta de downloads copiada.", settings.downloadsDir)}
              aria-label="Copiar caminho da pasta de downloads"
              title="Copiar caminho"
            >
              <Copy size={16} />
            </button>
          </div>

          <div className="path-row">
            <div className="path-row__text">
              <span className="path-row__label">Pasta de dados do aplicativo</span>
              <span className="path-row__value">{settings.dataDir}</span>
            </div>
            <button
              type="button"
              className="icon-btn path-row__copy"
              onClick={() => void handleCopyPath("Pasta de dados copiada.", settings.dataDir)}
              aria-label="Copiar caminho da pasta de dados"
              title="Copiar caminho"
            >
              <Copy size={16} aria-hidden />
            </button>
          </div>

          <p className="settings-footnote">
            As pastas são definidas pelo sistema operacional e pelas configurações do aplicativo.
            Arquivos de áudio colocados manualmente na pasta de downloads podem ser encontrados com
            “Atualizar” na Biblioteca.
          </p>
        </section>

        <section className="settings-card" aria-labelledby="about-title">
          <div className="settings-card__head">
            <div>
              <h2 className="settings-card__title" id="about-title">
                <Info size={18} aria-hidden /> Sobre o Tunio
              </h2>
            </div>
          </div>
          <div className="about-meta">
            <span className="chip">Versão {settings.version}</span>
            <span className="chip">Android · Linux · Windows</span>
            <span className="chip">Sem catálogo embutido</span>
          </div>
          <p className="about-text">
            O Tunio é um cliente genérico de addons de música no formato Stremio. Ele busca
            metadados e torrents nos addons que você instala, baixa o conteúdo via BitTorrent e
            organiza as faixas na sua Biblioteca — nada é fornecido pelo próprio aplicativo.
          </p>
          <p className="about-text">
            Você é o único responsável pelos addons que instala e pelo conteúdo que baixa. Use
            apenas fontes e arquivos que você tem direito de acessar.
          </p>
        </section>
      </div>
    </section>
  );
}
