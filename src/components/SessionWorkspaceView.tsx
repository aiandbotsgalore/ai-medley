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

const STYLE_LABELS: Record<MedleyStyle, string> = {
  "smooth-transitions": "Smooth",
  "dj-set": "DJ Set",
  mashup: "Mashup",
  acoustic: "Acoustic",
  custom: "Custom",
};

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
  onUpdateConfig,
}: SessionWorkspaceViewProps) {
  const [showInterrupted, setShowInterrupted] = useState(false);

  const durationOptions = [5, 8, 10, 15];
  const blendOptions = [3, 5, 8];
  const styleOptions: Array<{
    id: MedleyStyle;
    label: string;
    desc: string;
  }> = [
    {
      id: "smooth-transitions",
      label: "Smooth",
      desc: "Gradual, key-matched crossfades",
    },
    {
      id: "dj-set",
      label: "DJ Set",
      desc: "High-energy beatmatched transitions",
    },
    {
      id: "acoustic",
      label: "Acoustic",
      desc: "Natural flow for acoustic, vocal, or live tracks",
    },
  ];

  const modeSummary =
    config.modelMode === "automatic"
      ? config.automaticStrategy === "ai-best-mix"
        ? "Best Subset"
        : "All Selected Tracks"
      : "Manual DJ";

  const describeCheckpointStage = (cp: any) => {
    if (!("workflowMode" in cp)) {
      return cp.currentPhase || `Step ${cp.iterations ?? 1}`;
    }
    if (cp.stage === "manual_review" || cp.stage === "manual_review_required") {
      return "Draft ready to review";
    }
    return stageLabels[cp.stage] || "Saved in progress";
  };

  return (
    <div className="custom-scrollbar flex-1 overflow-y-auto p-4 md:p-8">
      <div className="mx-auto w-full max-w-4xl space-y-5">
        {/* Hero Header + Primary Call-To-Action */}
        <section className="relative overflow-hidden rounded-2xl border border-[var(--signal-creative)]/25 bg-gradient-to-br from-[var(--signal-creative)]/[0.08] via-[var(--surface-panel)] to-[var(--surface-panel)] p-5 sm:p-7 shadow-xl shadow-black/20">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-semibold uppercase tracking-[0.16em] text-[var(--signal-creative)]">
                  Prepare your session
                </span>
                <span className="text-white/20">·</span>
                <span className="inline-flex items-center gap-1 text-[var(--text-secondary)]">
                  <Sparkles className="w-3 h-3 text-[var(--signal-creative)]" />
                  {modeSummary}
                </span>
                <span className="text-white/20">·</span>
                <span className="text-[var(--text-muted)]">
                  {selectedLibrary.length} track{selectedLibrary.length === 1 ? "" : "s"}
                </span>
              </div>

              <h2 className="mt-2 text-2xl font-bold tracking-[-0.025em] text-[var(--text-primary)] sm:text-3xl">
                {workflowPresentation.title}
              </h2>
              <p className="mt-1.5 max-w-xl text-xs leading-5 text-[var(--text-secondary)] sm:text-sm">
                {canStart && engineStatus === "online"
                  ? `Creates up to 3 distinct ${STYLE_LABELS[config.style].toLowerCase()} drafts (${config.targetDuration} min, ${config.crossfadeDuration}s blends) for you to compare and choose.`
                  : !hasProviderKey
                    ? "Connect an API key in Settings to arrange and review transitions."
                    : selectedLibrary.length < 2
                      ? "Check at least 2 tracks on the left to build a medley."
                      : workflowPresentation.message}
              </p>
            </div>

            <div className="shrink-0 flex flex-col items-stretch sm:items-end gap-2">
              {canStart && engineStatus === "online" ? (
                <button
                  type="button"
                  onClick={startMedley}
                  disabled={!canStart || isUploading}
                  className="inline-flex min-h-12 items-center justify-center gap-2.5 rounded-xl bg-gradient-to-r from-[var(--signal-creative)] to-[#ffc278] px-7 py-3 text-sm font-bold text-[#140e08] shadow-[0_4px_24px_rgba(230,164,90,0.32)] transition-all hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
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
                  Connect API key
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
        </section>

        {/* Quick Mix Settings */}
        {library.length > 0 && onUpdateConfig && (
          <section
            aria-label="Quick mix settings"
            className="rounded-2xl border border-white/8 bg-[var(--surface-panel)] p-4 sm:p-5"
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[var(--text-secondary)]">
                Quick mix settings
              </span>
              <button
                type="button"
                onClick={() => setShowConfig(true)}
                className="compact-control inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-[var(--signal-creative)] hover:underline"
              >
                <Sliders className="w-3.5 h-3.5" />
                <span>More options</span>
              </button>
            </div>

            <div className="grid gap-3 md:grid-cols-3">
              {/* Target Duration */}
              <div className="rounded-xl border border-white/[0.06] bg-black/20 p-3">
                <span className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)] mb-2">
                  <Clock className="w-3.5 h-3.5 text-[var(--signal-creative)]" />
                  Target length
                </span>
                <div className="grid grid-cols-4 gap-1.5">
                  {durationOptions.map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      onClick={() => onUpdateConfig({ targetDuration: mins })}
                      className={`compact-control h-9 rounded-lg border text-xs font-semibold transition ${
                        config.targetDuration === mins
                          ? "border-[var(--signal-creative)] bg-[var(--signal-creative)]/15 text-[var(--signal-creative)]"
                          : "border-white/10 bg-white/[0.02] text-[var(--text-muted)] hover:border-white/25 hover:text-white"
                      }`}
                    >
                      {mins}m
                    </button>
                  ))}
                </div>
              </div>

              {/* Blend Duration */}
              <div className="rounded-xl border border-white/[0.06] bg-black/20 p-3">
                <span className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)] mb-2">
                  <Waves className="w-3.5 h-3.5 text-[var(--signal-creative)]" />
                  Blend length
                </span>
                <div className="grid grid-cols-3 gap-1.5">
                  {blendOptions.map((secs) => (
                    <button
                      key={secs}
                      type="button"
                      onClick={() => onUpdateConfig({ crossfadeDuration: secs })}
                      className={`compact-control h-9 rounded-lg border text-xs font-semibold transition ${
                        config.crossfadeDuration === secs
                          ? "border-[var(--signal-creative)] bg-[var(--signal-creative)]/15 text-[var(--signal-creative)]"
                          : "border-white/10 bg-white/[0.02] text-[var(--text-muted)] hover:border-white/25 hover:text-white"
                      }`}
                    >
                      {secs}s
                    </button>
                  ))}
                </div>
              </div>

              {/* Mix Style */}
              <div className="rounded-xl border border-white/[0.06] bg-black/20 p-3">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
                    <Music2 className="w-3.5 h-3.5 text-[var(--signal-creative)]" />
                    Mix style
                  </span>
                  {(config.style === "mashup" || config.style === "custom") && (
                    <button
                      type="button"
                      onClick={() => setShowConfig(true)}
                      className="compact-control text-[11px] font-semibold text-[var(--signal-creative)] hover:underline"
                    >
                      {STYLE_LABELS[config.style]} active
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {styleOptions.map((style) => (
                    <button
                      key={style.id}
                      type="button"
                      title={style.desc}
                      onClick={() => onUpdateConfig({ style: style.id })}
                      className={`compact-control h-9 rounded-lg border px-1.5 text-xs font-semibold truncate transition ${
                        config.style === style.id
                          ? "border-[var(--signal-creative)] bg-[var(--signal-creative)]/15 text-[var(--signal-creative)]"
                          : "border-white/10 bg-white/[0.02] text-[var(--text-muted)] hover:border-white/25 hover:text-white"
                      }`}
                    >
                      {style.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Studio Magic Toggles */}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  onUpdateConfig({
                    magicTransitions: config.magicTransitions === false,
                  })
                }
                title="Automatically use Baton Pass (Demucs 4-stem relay), Pivot Note, Ghost Room, and Tape Brake transitions"
                className={`compact-control inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                  config.magicTransitions !== false
                    ? "border-[var(--signal-creative)]/50 bg-[var(--signal-creative)]/12 text-[var(--signal-creative)]"
                    : "border-white/10 bg-white/[0.02] text-[var(--text-muted)] hover:border-white/25 hover:text-white"
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                Magic Transitions: {config.magicTransitions !== false ? "On" : "Off"}
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateConfig({
                    callbackFinale: config.callbackFinale === false,
                  })
                }
                title="Weave an isolated vocal/lead callback from your opening track into the closing song's finale"
                className={`compact-control inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                  config.callbackFinale !== false
                    ? "border-amber-400/50 bg-amber-400/12 text-amber-200"
                    : "border-white/10 bg-white/[0.02] text-[var(--text-muted)] hover:border-white/25 hover:text-white"
                }`}
              >
                Callback Finale: {config.callbackFinale !== false ? "On" : "Off"}
              </button>
            </div>
          </section>
        )}

        {/* Compact Upload Bar (or Full Dropzone if empty) */}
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
              <span className="rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] group-hover:text-white transition">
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
                  Your source tracks and any saved drafts remain preserved.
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

        {/* Prior Unfinished Sessions */}
        {checkpoints.length > 0 && (
          <section
            aria-labelledby="interrupted-sessions-title"
            className="w-full rounded-xl border border-white/10 bg-white/[0.02] p-4 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--signal-creative)]" />
                  <h3
                    id="interrupted-sessions-title"
                    className="font-semibold text-white"
                  >
                    {checkpoints.length === 1
                      ? "1 unfinished medley draft session"
                      : `${checkpoints.length} unfinished medley sessions`}
                  </h3>
                </div>
                {checkpoints.length === 1 && (
                  <p className="mt-1 pl-4 text-[11px] text-[var(--text-muted)]">
                    {describeCheckpointStage(checkpoints[0])} ·{" "}
                    {new Date(checkpoints[0].savedAt).toLocaleString()}
                  </p>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => resumeFromCheckpoint(checkpoints[0])}
                  className="compact-control min-h-9 rounded-lg bg-[var(--signal-creative)]/20 border border-[var(--signal-creative)]/40 px-3 py-1.5 text-xs font-semibold text-[var(--signal-creative)] transition hover:bg-[var(--signal-creative)]/30"
                >
                  {checkpoints.length === 1 ? "Resume" : "Resume latest"}
                </button>
                {checkpoints.length === 1 ? (
                  <button
                    type="button"
                    onClick={() => discardCheckpoint(checkpoints[0].sessionId)}
                    className="compact-control min-h-9 rounded-lg border border-red-500/30 px-3 py-1.5 text-xs font-semibold text-red-300 transition hover:bg-red-500/10"
                  >
                    Discard
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowInterrupted((prev) => !prev)}
                      className="compact-control min-h-9 rounded-lg border border-white/10 px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:text-white transition flex items-center gap-1"
                    >
                      <span>{showInterrupted ? "Hide" : "Show all"}</span>
                      {showInterrupted ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                    </button>
                    {discardAllCheckpoints && (
                      <button
                        type="button"
                        onClick={discardAllCheckpoints}
                        className="compact-control min-h-9 rounded-lg border border-red-500/30 px-2.5 py-1.5 text-xs font-semibold text-red-300 transition hover:bg-red-500/10"
                      >
                        Discard all
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>

            {checkpoints.length > 1 && showInterrupted && (
              <div className="mt-3 pt-3 border-t border-white/5 space-y-2">
                {checkpoints.map((cp, index) => (
                  <div
                    key={cp.sessionId}
                    className="flex flex-wrap items-center justify-between gap-3 py-2 border-b border-white/5 last:border-b-0"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-white">
                        Saved draft session #{index + 1}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                        {describeCheckpointStage(cp)} ·{" "}
                        {new Date(cp.savedAt).toLocaleString()}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => resumeFromCheckpoint(cp)}
                        className="compact-control rounded-lg border border-[var(--signal-creative)]/40 px-2.5 py-1 text-xs font-semibold text-[var(--signal-creative)] hover:bg-[var(--signal-creative)]/10"
                      >
                        Resume
                      </button>
                      <button
                        type="button"
                        onClick={() => discardCheckpoint(cp.sessionId)}
                        className="compact-control rounded-lg border border-red-500/30 px-2.5 py-1 text-xs font-semibold text-red-300 hover:bg-red-500/10"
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
