import React, { useState } from "react";
import {
  Upload,
  Play,
  Loader2,
  AlertCircle,
  KeyRound,
  Sliders,
  ChevronDown,
  ChevronUp,
  Music2,
  Sparkles,
  Layers,
  Clock,
  Waves,
} from "lucide-react";
import type { LibraryFile } from "./LibrarySidebar";
import type { MedleyConfig, MedleyStyle } from "./ConfigPanel";
import type { WorkflowPresentation } from "../utils/workflowPresentation";

export interface SessionWorkspaceViewProps {
  workflowPresentation: WorkflowPresentation;
  library: LibraryFile[];
  selectedLibrary: LibraryFile[];
  config: MedleyConfig;
  canStart: boolean;
  engineStatus: "checking" | "online" | "offline";
  hasProviderKey: boolean;
  isUploading: boolean;
  uploadProgress: { current: number; total: number } | null;
  handleFileDrop: (e: React.DragEvent) => void;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  uploadToLibrary: (files: File[]) => void;
  status: string;
  errorMessage: string | null;
  startMedley: () => void;
  setShowConfig: (show: boolean) => void;
  handleNewSession: () => void;
  renderDiagnostics: (defaultOpen?: boolean) => React.ReactNode;
  checkpoints: any[];
  resumeFromCheckpoint: (cp: any) => void;
  discardCheckpoint: (sessionId: string) => void;
  discardAllCheckpoints?: () => void;
  stageLabels: Record<string, string>;
  maxCorrectionRetries: number;
  onUpdateConfig?: (partial: Partial<MedleyConfig>) => void;
}

export default function SessionWorkspaceView({
  workflowPresentation,
  library,
  selectedLibrary,
  config,
  canStart,
  engineStatus,
  hasProviderKey,
  isUploading,
  uploadProgress,
  handleFileDrop,
  fileInputRef,
  uploadToLibrary,
  status,
  errorMessage,
  startMedley,
  setShowConfig,
  handleNewSession,
  renderDiagnostics,
  checkpoints,
  resumeFromCheckpoint,
  discardCheckpoint,
  discardAllCheckpoints,
  stageLabels,
  maxCorrectionRetries,
  onUpdateConfig,
}: SessionWorkspaceViewProps) {
  const [showInterrupted, setShowInterrupted] = useState(false);

  const durationOptions = [5, 8, 10, 15];
  const blendOptions = [3, 5, 8];
  const styleOptions: Array<{
    id: MedleyStyle;
    label: string;
    desc: string;
    icon: typeof Music2;
  }> = [
    {
      id: "smooth-transitions",
      label: "Smooth Blends",
      desc: "Key-matched harmonic crossfades",
      icon: Waves,
    },
    {
      id: "dj-set",
      label: "DJ Club Set",
      desc: "High-energy beatmatched sync",
      icon: Music2,
    },
    {
      id: "mashup",
      label: "Mashup Layer",
      desc: "Multi-song simultaneous elements",
      icon: Layers,
    },
  ];

  return (
    <div className="custom-scrollbar flex-1 overflow-y-auto p-4 md:p-8">
      <div className="mx-auto w-full max-w-4xl space-y-6">
        {/* Top Header */}
        <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-[0.16em] text-[var(--signal-creative)]">
                Prepare your session
              </span>
              <span className="inline-block h-1 w-1 rounded-full bg-white/20" />
              <span className="text-xs text-[var(--text-muted)]">
                {selectedLibrary.length} tracks chosen
              </span>
            </div>
            <h2 className="mt-1 text-2xl font-bold tracking-[-0.025em] text-[var(--text-primary)] sm:text-3xl">
              {workflowPresentation.title}
            </h2>
            <p className="mt-1 text-xs text-[var(--text-secondary)] sm:text-sm">
              {workflowPresentation.message}
            </p>
          </div>

          {/* Quick Settings Shortcut */}
          <button
            type="button"
            onClick={() => setShowConfig(true)}
            className="inline-flex self-start sm:self-auto items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--signal-creative)]/40 hover:text-white transition"
          >
            <Sliders className="w-3.5 h-3.5 text-[var(--signal-creative)]" />
            <span>Full Mix Settings</span>
          </button>
        </header>

        {/* PRIMARY CALL-TO-ACTION DECK (Always visible above the fold!) */}
        <div className="relative overflow-hidden rounded-2xl border border-[var(--signal-creative)]/30 bg-gradient-to-r from-[var(--signal-creative)]/[0.08] via-white/[0.02] to-transparent p-5 sm:p-6 shadow-xl shadow-black/20">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--signal-creative)]/30 bg-[var(--signal-creative)]/10 px-2.5 py-0.5 text-[11px] font-semibold text-[var(--signal-creative)]">
                  <Sparkles className="w-3 h-3" />
                  {config.modelMode === "automatic"
                    ? config.automaticStrategy === "ai-best-mix"
                      ? "AI Best Mix Mode"
                      : "Automatic All-Selected"
                    : "Manual DJ Mode"}
                </span>
                <span className="text-xs text-[var(--text-muted)]">
                  {config.targetDuration} min target · {config.crossfadeDuration}s blends
                </span>
              </div>
              <h3 className="mt-2 text-lg font-semibold text-white">
                {canStart && engineStatus === "online"
                  ? "Ready to produce your medley drafts"
                  : !hasProviderKey
                    ? "Connect an API Key to start generating"
                    : selectedLibrary.length < 2
                      ? "Select at least 2 tracks from the library"
                      : engineStatus === "offline"
                        ? "Local audio engine is offline"
                        : "Preparing engine & workspace..."}
              </h3>
              <p className="mt-1 text-xs text-[var(--text-secondary)] max-w-xl">
                {canStart && engineStatus === "online"
                  ? "Renders up to 3 distinct transitions and arrangements deterministically for you to compare and choose."
                  : !hasProviderKey
                    ? `An API key is required to review and arrange transitions. Click below to add your ${config.provider === "gemini" ? "Gemini" : "OpenRouter"} key.`
                    : selectedLibrary.length < 2
                      ? "Use the checkboxes on the left sidebar to pick which songs the producer should blend."
                      : "Verifying local audio analysis workers and server availability."}
              </p>
            </div>

            <div className="shrink-0 flex items-center gap-2">
              {canStart && engineStatus === "online" ? (
                <button
                  type="button"
                  onClick={startMedley}
                  disabled={!canStart || isUploading}
                  className="inline-flex min-h-12 items-center justify-center gap-2.5 rounded-xl bg-gradient-to-r from-[var(--signal-creative)] to-[#ffc278] px-7 py-3 text-sm font-bold text-[#140e08] shadow-[0_4px_24px_rgba(230,164,90,0.35)] transition-all hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Play className="w-4 h-4 fill-current" />
                  Create medley drafts
                </button>
              ) : !hasProviderKey ? (
                <button
                  type="button"
                  onClick={() => setShowConfig(true)}
                  className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-[var(--signal-creative)]/50 bg-[var(--signal-creative)]/15 px-6 py-3 text-sm font-semibold text-[var(--signal-creative)] transition hover:bg-[var(--signal-creative)]/25 hover:border-[var(--signal-creative)]"
                >
                  <KeyRound className="w-4 h-4" />
                  Connect API Key in Settings
                </button>
              ) : (
                <button
                  type="button"
                  disabled
                  className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-6 py-3 text-sm font-semibold text-[var(--text-muted)] cursor-not-allowed opacity-50"
                >
                  <Play className="w-4 h-4" />
                  Create medley drafts
                </button>
              )}
            </div>
          </div>
        </div>

        {/* QUICK CREATIVE CONTROLS (Length, Style, Blends) */}
        {library.length > 0 && onUpdateConfig && (
          <div className="grid gap-4 rounded-2xl border border-white/8 bg-[var(--surface-panel)] p-5 sm:grid-cols-3">
            {/* Target Duration Selector */}
            <div>
              <label className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)] mb-2">
                <Clock className="w-3.5 h-3.5 text-[var(--signal-creative)]" />
                Target Length
              </label>
              <div className="flex items-center gap-1.5">
                {durationOptions.map((mins) => (
                  <button
                    key={mins}
                    type="button"
                    onClick={() => onUpdateConfig({ targetDuration: mins })}
                    className={`flex-1 min-h-9 rounded-lg border text-xs font-semibold transition ${
                      config.targetDuration === mins
                        ? "border-[var(--signal-creative)] bg-[var(--signal-creative)]/15 text-[var(--signal-creative)]"
                        : "border-white/10 bg-black/20 text-[var(--text-muted)] hover:border-white/20 hover:text-white"
                    }`}
                  >
                    {mins}m
                  </button>
                ))}
              </div>
            </div>

            {/* Transition Blend Duration */}
            <div>
              <label className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)] mb-2">
                <Waves className="w-3.5 h-3.5 text-[var(--signal-creative)]" />
                Blend Duration
              </label>
              <div className="flex items-center gap-1.5">
                {blendOptions.map((secs) => (
                  <button
                    key={secs}
                    type="button"
                    onClick={() => onUpdateConfig({ crossfadeDuration: secs })}
                    className={`flex-1 min-h-9 rounded-lg border text-xs font-semibold transition ${
                      config.crossfadeDuration === secs
                        ? "border-[var(--signal-creative)] bg-[var(--signal-creative)]/15 text-[var(--signal-creative)]"
                        : "border-white/10 bg-black/20 text-[var(--text-muted)] hover:border-white/20 hover:text-white"
                    }`}
                  >
                    {secs}s
                  </button>
                ))}
              </div>
            </div>

            {/* Mix Style Selector */}
            <div>
              <label className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)] mb-2">
                <Music2 className="w-3.5 h-3.5 text-[var(--signal-creative)]" />
                Medley Style
              </label>
              <div className="flex items-center gap-1.5">
                {styleOptions.map((style) => (
                  <button
                    key={style.id}
                    type="button"
                    title={style.desc}
                    onClick={() => onUpdateConfig({ style: style.id })}
                    className={`flex-1 min-h-9 rounded-lg border px-1.5 text-[11px] font-semibold truncate transition ${
                      config.style === style.id
                        ? "border-[var(--signal-creative)] bg-[var(--signal-creative)]/15 text-[var(--signal-creative)]"
                        : "border-white/10 bg-black/20 text-[var(--text-muted)] hover:border-white/20 hover:text-white"
                    }`}
                  >
                    {style.label.split(" ")[0]}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* COMPACT UPLOAD BAR (or Full Dropzone if empty) */}
        <div>
          {library.length > 0 ? (
            <label
              htmlFor="audio-file-upload"
              aria-disabled={isUploading}
              onDragOver={(e) => e.preventDefault()}
              onDrop={handleFileDrop}
              className="group flex cursor-pointer items-center justify-between rounded-xl border border-dashed border-white/15 bg-white/[0.02] px-4 py-3 transition hover:border-[var(--signal-creative)]/50 hover:bg-white/[0.04]"
            >
              <div className="flex items-center gap-3">
                <div className="grid h-8 w-8 place-items-center rounded-lg bg-white/[0.04] text-[var(--text-muted)] group-hover:text-[var(--signal-creative)] transition">
                  <Upload className="w-4 h-4" />
                </div>
                <div>
                  <span className="text-xs font-semibold text-[var(--text-primary)]">
                    Add more audio tracks
                  </span>
                  <span className="hidden sm:inline text-xs text-[var(--text-muted)] ml-2">
                    MP3, WAV, FLAC, AAC, or OGG · Drag & drop or browse
                  </span>
                </div>
              </div>
              <span className="rounded-lg border border-white/10 px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] group-hover:text-white transition">
                Browse files
              </span>
              <input
                id="audio-file-upload"
                type="file"
                multiple
                accept="audio/*"
                disabled={isUploading}
                aria-describedby="audio-upload-help"
                className="sr-only"
                ref={fileInputRef}
                onChange={(e) =>
                  e.target.files && uploadToLibrary(Array.from(e.target.files))
                }
              />
            </label>
          ) : (
            <label
              htmlFor="audio-file-upload"
              aria-disabled={isUploading}
              onDragOver={(e) => e.preventDefault()}
              onDrop={handleFileDrop}
              className="group block w-full cursor-pointer rounded-2xl border border-dashed border-white/15 bg-[var(--surface-panel)] p-8 sm:p-12 text-center transition hover:border-[var(--signal-creative)]/50 hover:bg-white/[0.03]"
            >
              <Upload
                aria-hidden="true"
                className="mx-auto mb-4 h-10 w-10 text-[var(--text-muted)] transition-colors group-hover:text-[var(--signal-creative)]"
              />
              <div className="text-base font-semibold text-[var(--text-primary)]">
                Add your songs to start creating
              </div>
              <p id="audio-upload-help" className="mt-1 text-xs text-[var(--text-muted)]">
                Drop MP3, WAV, FLAC, AAC, or OGG tracks here, or click to browse
              </p>
              <input
                id="audio-file-upload"
                type="file"
                multiple
                accept="audio/*"
                disabled={isUploading}
                aria-describedby="audio-upload-help"
                className="sr-only"
                ref={fileInputRef}
                onChange={(e) =>
                  e.target.files && uploadToLibrary(Array.from(e.target.files))
                }
              />
            </label>
          )}
        </div>

        {/* Upload progress */}
        {isUploading && uploadProgress && (
          <div className="w-full rounded-xl border border-[var(--signal-creative)]/25 bg-[var(--signal-creative)]/[0.05] p-4">
            <div className="mb-2 flex items-center justify-between text-xs font-semibold text-[var(--signal-creative)]">
              <span className="flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" /> Adding and indexing tracks…
              </span>
              <span className="font-mono">
                {uploadProgress.current}/{uploadProgress.total}
              </span>
            </div>
            <div
              role="progressbar"
              aria-label="Upload progress"
              aria-valuemin={0}
              aria-valuemax={uploadProgress.total}
              aria-valuenow={uploadProgress.current}
              className="w-full bg-[#111] h-1.5 rounded-full overflow-hidden"
            >
              <div
                className="h-full rounded-full bg-[var(--signal-creative)] transition-all duration-300"
                style={{
                  width: `${(uploadProgress.current / uploadProgress.total) * 100}%`,
                }}
              />
            </div>
          </div>
        )}

        {/* Error display */}
        {status === "error" && errorMessage && (
          <div className="w-full rounded-xl border border-[var(--signal-danger)]/30 bg-[var(--signal-danger)]/[0.055] p-4 text-[var(--signal-danger)]">
            <div role="alert" aria-live="assertive" className="flex items-start gap-3 text-sm">
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">No final MP3 was created</div>
                <div className="mt-1 text-xs leading-5 opacity-90">{errorMessage}</div>
                <div className="mt-2 text-xs text-[var(--text-secondary)]">
                  Your source tracks and any registered drafts remain preserved.
                </div>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={startMedley}
                disabled={!canStart || isUploading}
                className="min-h-11 rounded-lg bg-red-300 px-4 text-xs font-bold text-black disabled:opacity-40"
              >
                Retry AI
              </button>
              <button
                type="button"
                onClick={() => setShowConfig(true)}
                className="min-h-11 rounded-lg border border-white/20 px-4 text-xs font-bold text-white"
              >
                Change model
              </button>
              <button
                type="button"
                onClick={handleNewSession}
                className="min-h-11 rounded-lg border border-white/20 px-4 text-xs font-bold text-[var(--text-secondary)]"
              >
                Cancel
              </button>
            </div>
            <div className="mt-4 text-[var(--text-primary)]">
              {renderDiagnostics(false)}
            </div>
          </div>
        )}

        {/* Checkpoint Resume Notice (Compact & Collapsible) */}
        {checkpoints.length > 0 && (
          <section
            aria-labelledby="interrupted-sessions-title"
            className="w-full rounded-xl border border-white/10 bg-white/[0.02] p-4 text-xs"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-[var(--signal-creative)] animate-pulse" />
                <h3
                  id="interrupted-sessions-title"
                  className="font-semibold text-white"
                >
                  {checkpoints.length} Prior Unfinished Draft Session{checkpoints.length === 1 ? "" : "s"} Available
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => resumeFromCheckpoint(checkpoints[0])}
                  className="min-h-8 rounded-lg bg-[var(--signal-creative)]/20 border border-[var(--signal-creative)]/40 px-3 py-1 text-xs font-semibold text-[var(--signal-creative)] transition hover:bg-[var(--signal-creative)]/30"
                >
                  Resume Latest
                </button>
                <button
                  type="button"
                  onClick={() => setShowInterrupted((prev) => !prev)}
                  className="min-h-8 rounded-lg border border-white/10 px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:text-white transition flex items-center gap-1"
                >
                  <span>{showInterrupted ? "Hide" : "Details"}</span>
                  {showInterrupted ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                </button>
                {checkpoints.length > 1 && discardAllCheckpoints && (
                  <button
                    type="button"
                    onClick={discardAllCheckpoints}
                    className="min-h-8 rounded-lg border border-red-500/30 px-2.5 py-1 text-xs font-semibold text-red-300 transition hover:bg-red-500/10"
                  >
                    Discard All
                  </button>
                )}
              </div>
            </div>

            {showInterrupted && (
              <div className="mt-3 pt-3 border-t border-white/5 space-y-2">
                {checkpoints.map((cp) => (
                  <div
                    key={cp.sessionId}
                    className="flex flex-wrap items-center justify-between gap-3 py-2 border-b border-white/5 last:border-b-0"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-white">
                        {"workflowMode" in cp
                          ? cp.activeModel || "Automatic Specialist Team"
                          : cp.model}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                        {"workflowMode" in cp
                          ? `${stageLabels[cp.stage] || cp.stage} · correction ${cp.correctionCount}/${maxCorrectionRetries}`
                          : `Iteration ${cp.iterations} · ${cp.currentPhase || "Unknown phase"}`}
                        {" · "}
                        {new Date(cp.savedAt).toLocaleString()}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => resumeFromCheckpoint(cp)}
                        className="rounded-lg border border-[var(--signal-creative)]/40 px-2.5 py-1 text-xs font-semibold text-[var(--signal-creative)] hover:bg-[var(--signal-creative)]/10"
                      >
                        Resume
                      </button>
                      <button
                        type="button"
                        onClick={() => discardCheckpoint(cp.sessionId)}
                        className="rounded-lg border border-red-500/30 px-2.5 py-1 text-xs font-semibold text-red-300 hover:bg-red-500/10"
                      >
                        Discard
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
