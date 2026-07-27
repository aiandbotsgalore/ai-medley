import React, { useRef, useState, useEffect } from "react";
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
  TriangleAlert,
  Wifi,
  X,
} from "lucide-react";
import type { AutomaticStrategy, ProviderId } from "./ConfigPanel";
import { moveItem } from "../utils/accessibility";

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
  const [peaks, setPeaks] = useState<number[]>([]);
  const [duration, setDuration] = useState<number | null>(null);
  const [metadataUnavailable, setMetadataUnavailable] = useState(false);

  useEffect(() => {
    fetch(`/api/waveform/${file.id}`)
      .then((r) => {
        if (!r.ok) throw new Error("Waveform unavailable");
        return r.json();
      })
      .then((d) => setPeaks(d.peaks || []))
      .catch(() => setMetadataUnavailable(true));
    fetch(`/api/audio-probe/${file.id}`)
      .then((r) => {
        if (!r.ok) throw new Error("Audio details unavailable");
        return r.json();
      })
      .then((d) => setDuration(d.duration || null))
      .catch(() => setMetadataUnavailable(true));
  }, [file.id]);

  const formatDur = (s: number) => {
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${m}:${sec.toString().padStart(2, "0")}`;
  };

  return (
    <div className={`group relative rounded-xl border p-3 transition ${
      selected
        ? "border-[var(--signal-creative)]/35 bg-[var(--signal-creative)]/[0.055]"
        : "border-white/8 bg-white/[0.025] hover:border-white/15"
    }`}>
      <div className="flex items-center gap-2">
        <label className="grid h-11 w-11 shrink-0 place-items-center rounded-lg hover:bg-white/[0.04]">
          <input
            type="checkbox"
            checked={selected}
            onChange={onToggleSelected}
            aria-label={`Use ${file.originalName} in this mix`}
            className="!min-h-0 h-5 w-5 accent-[var(--signal-creative)]"
          />
        </label>
        <div aria-hidden="true" className="cursor-grab text-[#777] transition-colors">
          <GripVertical className="w-3.5 h-3.5" />
        </div>
        <button
          type="button"
          aria-label={`${isPlaying ? "Pause" : "Play"} ${file.originalName}`}
          onClick={(e) => {
            e.stopPropagation();
            onTogglePlay();
          }}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/12 bg-white/[0.04] transition hover:border-[var(--signal-creative)]/60 hover:bg-[var(--signal-creative)]/10"
        >
          {isPlaying ? (
            <Pause className="w-3 h-3 text-[var(--signal-creative)]" />
          ) : (
            <Play className="w-3 h-3 text-[#888] ml-0.5" />
          )}
        </button>
        <div className="flex-1 min-w-0">
          <div className="truncate text-sm font-semibold text-[var(--text-primary)]">
            {file.originalName}
          </div>
          <div className="flex items-center gap-2 mt-0.5">
            <span className="font-mono text-[10px] text-[var(--text-muted)]">
              {(file.size / 1024 / 1024).toFixed(1)}MB
            </span>
            {duration && (
              <span className="font-mono text-[10px] text-[var(--text-muted)]">
                {formatDur(duration)}
              </span>
            )}
            <span className="font-mono text-[10px] uppercase text-[var(--text-muted)]">
              {file.originalName.split(".").pop()}
            </span>
          </div>
        </div>
        {canRemove && (
          <div role="group" className="flex items-center gap-1" aria-label={`Reorder and remove ${file.originalName}`}>
            <button
              type="button"
              onClick={onMove.bind(null, -1)}
              disabled={position === 0}
              aria-label={`Move ${file.originalName} up`}
              className="w-11 h-11 flex items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-white/[0.04] hover:text-[var(--signal-creative)] disabled:opacity-30 transition-all"
            >
              <ArrowUp aria-hidden="true" className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onMove.bind(null, 1)}
              disabled={position === total - 1}
              aria-label={`Move ${file.originalName} down`}
              className="w-11 h-11 flex items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-white/[0.04] hover:text-[var(--signal-creative)] disabled:opacity-30 transition-all"
            >
              <ArrowDown aria-hidden="true" className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onRemove(file.id)}
              aria-label={`Remove ${file.originalName}`}
              className="w-11 h-11 flex items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-white/[0.04] hover:text-[var(--signal-danger)] transition-all"
            >
              <X aria-hidden="true" className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
      <Waveform peaks={peaks} isPlaying={isPlaying} />
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
        {file.analysis || file.localAnalysis || file.medleyIntelligence ? (
          <span
            className="inline-flex items-center gap-1.5 text-[var(--signal-verified)]"
            title={file.analysis || "Local analysis available"}
          >
            <CircleCheck aria-hidden="true" className="h-3.5 w-3.5" />
            Analyzed
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 text-[var(--text-muted)]">
            <Clock3 aria-hidden="true" className="h-3.5 w-3.5" />
            Analysis runs when you create drafts
          </span>
        )}
        {metadataUnavailable && (
          <span className="inline-flex items-center gap-1.5 text-[var(--text-muted)]">
            <TriangleAlert aria-hidden="true" className="h-3.5 w-3.5" />
            Preview details unavailable
          </span>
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
}: LibrarySidebarProps) {
  const canModify = status === "idle" || status === "error";
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const audioRef = useRef(new Audio());

  useEffect(() => {
    const audio = audioRef.current;
    const onEnded = () => setPlayingId(null);
    audio.addEventListener("ended", onEnded);
    return () => audio.removeEventListener("ended", onEnded);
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

  return (
    <aside className="flex max-h-[55vh] w-full shrink-0 flex-col border-b border-white/8 bg-[var(--surface-base)] lg:max-h-none lg:w-[360px] lg:border-b-0 lg:border-r">
      <div className="p-4 flex-1 overflow-y-auto custom-scrollbar">
        <div className="flex items-center justify-between mb-4">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
              <FileAudio className="h-4 w-4 text-[var(--signal-creative)]" />
              Tracks for this medley
            </div>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Choose what the producer may use.
            </p>
          </div>
          <span className="rounded-full border border-[var(--signal-creative)]/25 bg-[var(--signal-creative)]/8 px-2.5 py-1 text-xs font-semibold text-[var(--signal-creative)]">
            {selectedTrackIds.length}/{library.length} {automaticStrategy === "ai-best-mix" ? "in pool" : "selected"}
          </span>
        </div>
        {library.length > 0 ? (
          <>
            <button
              type="button"
              onClick={onSelectAll}
              className="mb-3 min-h-11 text-xs font-semibold text-[var(--signal-creative)] hover:text-white"
            >
              {selectedTrackIds.length === library.length ? "Clear selection" : "Select all tracks"}
            </button>
            <ol className="space-y-2" aria-label="Source track order">
            {library.map((file, i) => (
              <li
                key={file.id}
                draggable={canModify}
                onDragStart={() => handleDragStart(i)}
                onDragOver={(e) => handleDragOver(e, i)}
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
                  position={i}
                  total={library.length}
                  onMove={(delta) => moveTrack(i, delta)}
                  selected={selectedTrackIds.includes(file.id)}
                  onToggleSelected={() => onToggleSelected(file.id)}
                />
              </li>
            ))}
            </ol>
          </>
        ) : (
          <div className="rounded-lg border border-dashed border-white/12 p-6 text-center text-xs text-[var(--text-muted)]">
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
      <div className="shrink-0 border-t border-white/8 bg-[var(--surface-panel)] p-4">
        <div className="mb-3 text-xs font-semibold text-[var(--text-secondary)]">
          Readiness
        </div>
        <div className="space-y-2 text-xs">
          <div className="flex items-center justify-between gap-3">
            <span className="inline-flex items-center gap-2 text-[var(--text-secondary)]">
              <Wifi aria-hidden="true" className="h-3.5 w-3.5" />
              Local engine
            </span>
            <span className={engineStatus === "online" ? "text-[var(--signal-verified)]" : engineStatus === "offline" ? "text-[var(--signal-danger)]" : "text-[var(--text-muted)]"}>
              {engineStatus === "online" ? "Online" : engineStatus === "offline" ? "Unavailable" : "Checking…"}
            </span>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="inline-flex items-center gap-2 text-[var(--text-secondary)]">
              <KeyRound aria-hidden="true" className="h-3.5 w-3.5" />
              {provider === "gemini" ? "Gemini" : "OpenRouter"}
            </span>
            <span className={credentialConfigured ? "text-[var(--signal-verified)]" : "text-[var(--signal-creative)]"}>
              {credentialConfigured ? "Credential configured" : "Setup needed"}
            </span>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-[var(--text-secondary)]">Library</span>
            <span className="text-[var(--text-primary)]">{library.length} track{library.length === 1 ? "" : "s"}</span>
          </div>
        </div>
      </div>
    </aside>
  );
}
