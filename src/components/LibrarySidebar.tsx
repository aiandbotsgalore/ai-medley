import React, { useRef, useState, useEffect, useMemo } from "react";
import {
  ArrowDown,
  ArrowUp,
  CircleCheck,
  Clock3,
  FileAudio,
  GripVertical,
  KeyRound,
  Play,
  Pause,
  Search,
  TriangleAlert,
  Wifi,
  X,
  SlidersHorizontal,
} from "lucide-react";
import type { AutomaticStrategy, ProviderId } from "./ConfigPanel";
import { findActiveAudioBounds, type SilenceSpan } from "../server/deadAirTrimmer";
import { moveItem } from "../utils/accessibility";
import { getCleanTitle } from "../utils/trackTitle";

export interface LibraryFile {
  id: string;
  originalName: string;
  filename: string;
  path: string;
  size: number;
  mimeType: string;
  analysis?: string;
  localAnalysis?: unknown;
  medleyIntelligence?: any;
  geminiFileUri?: string;
  geminiFileExpires?: number;
}

interface LibrarySidebarProps {
  library: LibraryFile[];
  selectedTrackIds: string[];
  status: string;
  provider: ProviderId;
  credentialConfigured: boolean;
  engineStatus: "checking" | "online" | "offline";
  automaticStrategy?: AutomaticStrategy;
  onRemove: (id: string) => Promise<void>;
  onReorder: (ids: string[]) => Promise<void>;
  onToggleSelected: (id: string) => void;
  onSelectAll: () => void;
  onRecover: () => void;
  onOpenConfig?: () => void;
}

function Waveform({
  peaks,
  isPlaying,
}: {
  peaks: number[];
  isPlaying: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || peaks.length === 0) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const W = canvas.offsetWidth;
    const H = canvas.offsetHeight;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, W, H);
    const BAR_W = 2;
    const GAP = 1;
    const stride = BAR_W + GAP;
    const count = Math.floor(W / stride);
    ctx.fillStyle = isPlaying ? "#e6a45a" : "#394143";
    for (let i = 0; i < count; i++) {
      const idx = Math.floor((i / count) * peaks.length);
      const barH = Math.max(2, peaks[idx] * H);
      ctx.fillRect(i * stride, (H - barH) / 2, BAR_W, barH);
    }
  }, [peaks, isPlaying]);

  if (peaks.length === 0) return null;
  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="mt-2 w-full h-6 opacity-50 group-hover:opacity-80 transition-opacity"
    />
  );
}

function TrackItem({
  file,
  canRemove,
  isPlaying,
  onTogglePlay,
  onRemove,
  position,
  total,
  onMove,
  selected,
  onToggleSelected,
}: {
  file: LibraryFile;
  canRemove: boolean;
  isPlaying: boolean;
  onTogglePlay: () => void;
  onRemove: (id: string) => void;
  position: number;
  total: number;
  onMove: (delta: -1 | 1) => void;
  selected: boolean;
  onToggleSelected: () => void;
}) {
  const localAnalysis = file.localAnalysis as
    | {
        duration?: number;
        estimatedBpm?: number | null;
        energyCurve?: number[];
        silence?: SilenceSpan[];
        silences?: SilenceSpan[];
        localAnalysisV2?: { tonal?: { keyEstimate?: string | null } };
      }
    | undefined;
  const initialDuration = localAnalysis?.duration || null;
  const bpm =
    localAnalysis?.estimatedBpm ||
    (file.medleyIntelligence as any)?.localFacts?.bpm;
  const keyEstimate =
    localAnalysis?.localAnalysisV2?.tonal?.keyEstimate ||
    (file.medleyIntelligence as any)?.localFacts?.key;

  const cachedPeaks = useMemo(() => {
    const curve = localAnalysis?.energyCurve;
    if (!Array.isArray(curve) || curve.length === 0) return [];
    const values = curve.filter(
      (value): value is number =>
        typeof value === "number" && Number.isFinite(value),
    );
    if (values.length === 0) return [];
    const maxVal = Math.max(0.01, ...values);
    return values.map((v) => Math.max(0.05, Math.min(1, v / maxVal)));
  }, [localAnalysis]);

  const [fetchedPeaks, setFetchedPeaks] = useState<number[]>([]);
  const [duration, setDuration] = useState<number | null>(initialDuration);
  const [metadataUnavailable, setMetadataUnavailable] = useState(false);

  const peaks = cachedPeaks.length > 0 ? cachedPeaks : fetchedPeaks;

  const trimBadgeLabel = useMemo(() => {
    const effectiveDuration = duration ?? localAnalysis?.duration ?? 0;
    if (!localAnalysis || effectiveDuration <= 6) return null;
    const hasCurve =
      Array.isArray(localAnalysis.energyCurve) &&
      localAnalysis.energyCurve.length > 0;
    const silences = localAnalysis.silence ?? localAnalysis.silences ?? null;
    const hasSilences = Array.isArray(silences) && silences.length > 0;
    if (!hasCurve && !hasSilences) return null;

    const bounds = findActiveAudioBounds({
      energyCurve: hasCurve ? localAnalysis.energyCurve : null,
      silences,
      durationSec: effectiveDuration,
    });
    const hasOutro = bounds.trimmedOutroSec >= 4;
    const hasIntro = bounds.trimmedIntroSec >= 3;
    if (hasIntro && hasOutro) {
      return `${Math.round(bounds.trimmedIntroSec)}s intro · ${Math.round(bounds.trimmedOutroSec)}s tail trimmed`;
    }
    if (hasOutro) {
      return `${Math.round(bounds.trimmedOutroSec)}s tail trimmed`;
    }
    if (hasIntro) {
      return `${Math.round(bounds.trimmedIntroSec)}s intro trimmed`;
    }
    return null;
  }, [localAnalysis, duration]);

  useEffect(() => {
    let active = true;
    if (cachedPeaks.length === 0) {
      fetch(`/api/waveform/${file.id}`)
        .then((r) => {
          if (!r.ok) throw new Error("Waveform unavailable");
          return r.json();
        })
        .then((d) => {
          if (active) setFetchedPeaks(d.peaks || []);
        })
        .catch(() => {
          if (active) setMetadataUnavailable(true);
        });
    }

    if (!initialDuration) {
      fetch(`/api/audio-probe/${file.id}`)
        .then((r) => {
          if (!r.ok) throw new Error("Audio details unavailable");
          return r.json();
        })
        .then((d) => {
          if (active) setDuration(d.duration || null);
        })
        .catch(() => {
          if (active) setMetadataUnavailable(true);
        });
    }
    return () => {
      active = false;
    };
  }, [file.id, initialDuration, cachedPeaks.length]);

  const formatDur = (s: number) => {
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${m}:${sec.toString().padStart(2, "0")}`;
  };

  const cleanTitle = getCleanTitle(file.originalName);

  return (
    <div className={`group relative rounded-xl border p-3 transition ${
      selected
        ? "border-[var(--signal-creative)]/40 bg-[var(--signal-creative)]/[0.06]"
        : "border-white/8 bg-white/[0.025] hover:border-white/15"
    }`}>
      {/* Top Section: Checkbox, Drag Handle, Play Button, and Full Track Title */}
      <div className="flex items-start gap-2.5">
        <label className="grid h-11 w-11 shrink-0 place-items-center rounded-lg hover:bg-white/[0.04] cursor-pointer">
          <input
            type="checkbox"
            checked={selected}
            onChange={onToggleSelected}
            aria-label={`Use ${cleanTitle} in this mix`}
            className="!min-h-0 h-4 w-4 rounded accent-[var(--signal-creative)] cursor-pointer"
          />
        </label>
        <div aria-hidden="true" className="cursor-grab text-[#666] hover:text-[#999] transition-colors mt-2.5">
          <GripVertical className="w-3.5 h-3.5" />
        </div>
        <button
          type="button"
          aria-label={`${isPlaying ? "Pause" : "Play"} ${cleanTitle}`}
          onClick={(e) => {
            e.stopPropagation();
            onTogglePlay();
          }}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/12 bg-white/[0.04] transition hover:border-[var(--signal-creative)]/60 hover:bg-[var(--signal-creative)]/10"
        >
          {isPlaying ? (
            <Pause className="w-4 h-4 text-[var(--signal-creative)]" />
          ) : (
            <Play className="w-4 h-4 text-[#999] ml-0.5" />
          )}
        </button>
        <div className="flex-1 min-w-0 pt-0.5">
          <div
            className="text-sm font-semibold text-[var(--text-primary)] break-words line-clamp-2 leading-snug"
            title={file.originalName}
          >
            {cleanTitle}
          </div>
          
          {/* Musical Metadata Badges */}
          <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
            {bpm && (
              <span className="rounded bg-sky-500/15 border border-sky-500/30 px-1.5 py-0.2 text-[10px] font-mono font-semibold text-sky-300">
                {Math.round(bpm)} BPM
              </span>
            )}
            {keyEstimate && (
              <span className="rounded bg-amber-500/15 border border-amber-500/30 px-1.5 py-0.2 text-[10px] font-mono font-semibold text-amber-300">
                {keyEstimate}
              </span>
            )}
            {duration && (
              <span className="font-mono text-[10px] text-[var(--text-muted)]">
                {formatDur(duration)}
              </span>
            )}
            <span className="font-mono text-[10px] text-[var(--text-muted)]">
              {(file.size / 1024 / 1024).toFixed(1)}MB
            </span>
            {trimBadgeLabel && (
              <span
                className="rounded border border-amber-400/25 bg-amber-400/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-amber-200/90"
                title="Quiet intro or outro automatically trimmed when rendering your medley (original file is untouched)"
              >
                {trimBadgeLabel}
              </span>
            )}
          </div>
        </div>
      </div>

      <Waveform peaks={peaks} isPlaying={isPlaying} />

      {/* Bottom Section: Analysis Status and Reorder/Remove Actions */}
      <div className="mt-2.5 flex items-center justify-between gap-2 pt-1.5 border-t border-white/5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] min-w-0">
          {file.analysis || file.localAnalysis || file.medleyIntelligence ? (
            <span
              className="inline-flex items-center gap-1.5 text-[var(--signal-verified)] text-[11px] font-medium"
              title={file.analysis || "Local musical analysis cached"}
            >
              <CircleCheck aria-hidden="true" className="h-3 w-3" />
              Analyzed
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-[var(--text-muted)] text-[11px]">
              <Clock3 aria-hidden="true" className="h-3 w-3" />
              Pending mix
            </span>
          )}
          {metadataUnavailable && (
            <span
              className="inline-flex items-center gap-1 text-[var(--signal-warning)] text-[11px]"
              title="Detailed audio metadata could not be probed"
            >
              <TriangleAlert aria-hidden="true" className="h-3 w-3" />
              Metadata limited
            </span>
          )}
        </div>
        {canRemove && (
          <div role="group" className="flex items-center gap-0.5 shrink-0" aria-label={`Reorder and remove ${file.originalName}`}>
            <button
              type="button"
              onClick={onMove.bind(null, -1)}
              disabled={position === 0}
              aria-label={`Move ${file.originalName} up`}
              className="w-11 h-11 flex items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-white/[0.06] hover:text-[var(--signal-creative)] disabled:opacity-20 transition-all"
            >
              <ArrowUp aria-hidden="true" className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onMove.bind(null, 1)}
              disabled={position === total - 1}
              aria-label={`Move ${file.originalName} down`}
              className="w-11 h-11 flex items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-white/[0.06] hover:text-[var(--signal-creative)] disabled:opacity-20 transition-all"
            >
              <ArrowDown aria-hidden="true" className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onRemove(file.id)}
              aria-label={`Remove ${file.originalName}`}
              className="w-11 h-11 flex items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-white/[0.06] hover:text-[var(--signal-danger)] transition-all"
            >
              <X aria-hidden="true" className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export default function LibrarySidebar({
  library,
  selectedTrackIds,
  status,
  provider,
  credentialConfigured,
  engineStatus,
  automaticStrategy = "all-selected",
  onRemove,
  onReorder,
  onToggleSelected,
  onSelectAll,
  onRecover,
  onOpenConfig,
}: LibrarySidebarProps) {
  const canModify = status === "idle" || status === "error";
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);
  const audioRef = useRef(new Audio());

  useEffect(() => {
    const audio = audioRef.current;
    const onEnded = () => setPlayingId(null);
    audio.addEventListener("ended", onEnded);
    return () => {
      audio.removeEventListener("ended", onEnded);
      audio.pause();
      audio.src = "";
    };
  }, []);

  const togglePlay = (file: LibraryFile) => {
    const audio = audioRef.current;
    if (playingId === file.id) {
      audio.pause();
      setPlayingId(null);
    } else {
      audio.pause();
      audio.src = `/api/audio-raw/${file.id}`;
      setPlayingId(file.id);
      audio.play().catch(() => {
        setPlayingId(null);
      });
    }
  };

  const handleDragStart = (idx: number) => setDragIdx(idx);
  const handleDragOver = (e: React.DragEvent, idx: number) => {
    e.preventDefault();
    if (dragIdx === null || dragIdx === idx) return;
    const newLib = [...library];
    const [moved] = newLib.splice(dragIdx, 1);
    newLib.splice(idx, 0, moved);
    void onReorder(newLib.map((f) => f.id)).catch((error) => {
      setActionError(error?.message || "Track order could not be saved.");
    });
    setDragIdx(idx);
  };

  const moveTrack = (idx: number, delta: -1 | 1) => {
    const reordered = moveItem(library, idx, delta);
    void onReorder(reordered.map((file) => file.id)).catch((error) => {
      setActionError(error?.message || "Track order could not be saved.");
    });
  };

  const filteredLibrary = useMemo(() => {
    if (!searchTerm.trim()) return library;
    const lower = searchTerm.toLowerCase();
    return library.filter(
      (file) =>
        file.originalName.toLowerCase().includes(lower) ||
        getCleanTitle(file.originalName).toLowerCase().includes(lower),
    );
  }, [library, searchTerm]);

  const providerLabel =
    provider === "cheaper-inference"
      ? "CheaperInference"
      : provider === "gemini"
        ? "Gemini"
        : "OpenRouter";

  return (
    <aside className="relative flex max-h-[52vh] w-full shrink-0 flex-col border-b border-white/8 bg-[var(--surface-base)] lg:max-h-none lg:w-[390px] xl:w-[420px] lg:border-b-0 lg:border-r">
      <div className="p-4 flex-1 min-h-0 overflow-y-auto custom-scrollbar">
        <div className="flex items-center justify-between mb-3 gap-2">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
              <FileAudio className="h-4 w-4 text-[var(--signal-creative)]" />
              Tracks for this medley
            </div>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Pick the songs to include in your mix.
            </p>
          </div>
          <span className="shrink-0 rounded-full border border-[var(--signal-creative)]/25 bg-[var(--signal-creative)]/8 px-2.5 py-1 text-xs font-semibold text-[var(--signal-creative)]">
            {selectedTrackIds.length}/{library.length} {automaticStrategy === "ai-best-mix" ? "in pool" : "selected"}
          </span>
        </div>

        {library.length > 0 && (
          <div className="space-y-2 mb-3">
            {/* Search Filter */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder={`Search ${library.length} tracks...`}
                className="w-full bg-white/[0.035] border border-white/10 rounded-xl pl-9 pr-9 py-1.5 text-xs text-white placeholder-[var(--text-muted)] focus:outline-none focus:border-[var(--signal-creative)]/50 transition"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm("")}
                  aria-label="Clear track search"
                  className="compact-control absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[var(--text-muted)] hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={onSelectAll}
                className="compact-control py-1 text-xs font-semibold text-[var(--signal-creative)] hover:text-white transition"
              >
                {selectedTrackIds.length === library.length ? "Clear selection" : "Select all tracks"}
              </button>
              {searchTerm && (
                <span className="text-[11px] text-[var(--text-muted)]">
                  Showing {filteredLibrary.length} of {library.length}
                </span>
              )}
            </div>
          </div>
        )}

        {filteredLibrary.length > 0 ? (
          <ol className="space-y-2" aria-label="Source track order">
            {filteredLibrary.map((file, i) => {
              const originalIndex = library.findIndex((f) => f.id === file.id);
              return (
                <li
                  key={file.id}
                  draggable={canModify && !searchTerm}
                  onDragStart={() => handleDragStart(originalIndex)}
                  onDragOver={(e) => handleDragOver(e, originalIndex)}
                  onDragEnd={() => setDragIdx(null)}
                >
                  <TrackItem
                    file={file}
                    canRemove={canModify}
                    isPlaying={playingId === file.id}
                    onTogglePlay={() => togglePlay(file)}
                    onRemove={(id) => {
                      setActionError(null);
                      void onRemove(id).catch((error) => {
                        setActionError(
                          error?.message || "This track could not be removed.",
                        );
                      });
                    }}
                    position={originalIndex}
                    total={library.length}
                    onMove={(delta) => moveTrack(originalIndex, delta)}
                    selected={selectedTrackIds.includes(file.id)}
                    onToggleSelected={() => onToggleSelected(file.id)}
                  />
                </li>
              );
            })}
          </ol>
        ) : library.length > 0 ? (
          <div className="rounded-xl border border-dashed border-white/10 p-6 text-center text-xs text-[var(--text-muted)]">
            No tracks match "{searchTerm}"
            <button
              type="button"
              onClick={() => setSearchTerm("")}
              className="block mx-auto mt-2 text-xs font-semibold text-[var(--signal-creative)] hover:underline"
            >
              Clear filter
            </button>
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-white/12 p-6 text-center text-xs text-[var(--text-muted)]">
            <FileAudio className="w-6 h-6 mx-auto mb-2 text-[var(--text-muted)]" />
            No tracks are loaded.
            <button
              type="button"
              onClick={onRecover}
              className="mt-3 min-h-11 px-3 border border-[var(--signal-creative)]/35 rounded-lg text-[var(--signal-creative)] hover:text-white"
            >
              Recover saved tracks
            </button>
          </div>
        )}

        {actionError && (
          <div
            role="alert"
            className="mt-3 rounded-lg border border-[var(--signal-danger)]/30 bg-[var(--signal-danger)]/8 p-3 text-xs text-[var(--signal-danger)]"
          >
            {actionError}
          </div>
        )}
      </div>

      {/* Compact Readiness Footer (non-overlapping flex footer) */}
      <div className="shrink-0 border-t border-white/8 bg-[var(--surface-panel)] px-4 py-2.5">
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
            <span className={`inline-flex items-center gap-1.5 font-medium ${engineStatus === "online" ? "text-[var(--signal-verified)]" : engineStatus === "offline" ? "text-[var(--signal-danger)]" : "text-[var(--text-muted)]"}`}>
              <Wifi className="h-3 w-3 shrink-0" />
              <span>Local engine: {engineStatus === "online" ? "Online" : engineStatus === "offline" ? "Offline" : "Checking…"}</span>
            </span>
            <button
              type="button"
              onClick={onOpenConfig}
              className={`compact-control inline-flex items-center gap-1.5 font-medium hover:underline ${credentialConfigured ? "text-[var(--signal-verified)]" : "text-[var(--signal-creative)]"}`}
              title={`Configure ${providerLabel} credentials`}
            >
              <KeyRound className="h-3 w-3 shrink-0" />
              <span>{credentialConfigured ? "Credential configured" : `${providerLabel}: Setup needed`}</span>
            </button>
          </div>
          {onOpenConfig && (
            <button
              type="button"
              onClick={onOpenConfig}
              className="compact-control shrink-0 text-[11px] text-[var(--text-secondary)] hover:text-white flex items-center gap-1"
            >
              <SlidersHorizontal className="w-3 h-3" />
              Settings
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}
