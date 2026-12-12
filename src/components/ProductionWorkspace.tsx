import React, { useEffect, useRef, useState } from "react";
import { Check, Clock3, ShieldCheck, Square } from "lucide-react";
import type { WorkflowPresentation } from "../utils/workflowPresentation";

type ProductionWorkspaceProps = {
  presentation: WorkflowPresentation;
  preAnalysisProgress?: { current: number; total: number } | null;
  renderProgress?: {
    percent: number;
    remainingSecondsEstimate?: number | null;
  } | null;
  runStartedAt?: number | null;
  onCancel: () => void;
  diagnostics: React.ReactNode;
};

const PRODUCTION_MILESTONES = [
  {
    id: "analyze",
    label: "Analyze",
    detail: "Measuring tempo, key, vocals & energy",
  },
  {
    id: "plan",
    label: "Plan & Rerank",
    detail: "Selecting track order & transition seams",
  },
  {
    id: "seams",
    label: "Render Seams",
    detail: "Preparing transition previews",
  },
  {
    id: "mix",
    label: "Mix Draft",
    detail: "Rendering & verifying audio locally",
  },
  {
    id: "listen",
    label: "AI Listening",
    detail: "Auditioning seams & whole mix",
  },
] as const;

function deriveActiveMilestoneIndex(
  presentation: WorkflowPresentation,
  preAnalysisProgress?: { current: number; total: number } | null,
  renderProgress?: {
    percent: number;
    remainingSecondsEstimate?: number | null;
  } | null,
): number {
  const combined = `${presentation.title} ${presentation.message}`.toLowerCase();

  if (preAnalysisProgress) {
    return 0;
  }

  if (renderProgress) {
    const pct = Math.max(0, Math.min(100, renderProgress.percent));
    if (
      combined.includes("polish") ||
      combined.includes("repair") ||
      combined.includes("correction")
    ) {
      return 2;
    }
    if (
      pct >= 100 ||
      (pct >= 98 &&
        (combined.includes("listen") ||
          combined.includes("audition") ||
          combined.includes("quality review")))
    ) {
      return 4;
    }
    if (combined.includes("seam") || combined.includes("preview") || pct < 20) {
      return 2;
    }
    return 3;
  }

  if (
    combined.includes("polish") ||
    combined.includes("repair") ||
    combined.includes("correction") ||
    combined.includes("seam") ||
    combined.includes("preview") ||
    combined.includes("transition clip")
  ) {
    return 2;
  }
  if (
    combined.includes("listen") ||
    combined.includes("audition") ||
    combined.includes("ai review") ||
    combined.includes("scoring") ||
    combined.includes("finaliz") ||
    combined.includes("final verification")
  ) {
    return 4;
  }
  if (
    combined.includes("render") ||
    combined.includes("mix draft") ||
    combined.includes("mixing") ||
    combined.includes("ffmpeg")
  ) {
    return 3;
  }
  if (
    combined.includes("plan") ||
    combined.includes("rerank") ||
    combined.includes("arrang") ||
    combined.includes("choosing")
  ) {
    return 1;
  }
  if (combined.includes("analyz") || combined.includes("measur")) {
    return 0;
  }

  if (presentation.stageId === "verify" || presentation.stageId === "review") {
    return 4;
  }
  if (presentation.stageId === "render") {
    return 3;
  }
  if (presentation.stageId === "analyze") {
    return 1;
  }
  return 0;
}

function formatElapsed(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
}

export default function ProductionWorkspace({
  presentation,
  preAnalysisProgress,
  renderProgress,
  runStartedAt,
  onCancel,
  diagnostics,
}: ProductionWorkspaceProps) {
  const [elapsedMs, setElapsedMs] = useState(0);
  const titleRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const activeElement = document.activeElement as HTMLElement | null;
    if (
      activeElement &&
      activeElement !== document.body &&
      activeElement.isConnected
    ) {
      return;
    }
    const frame = window.requestAnimationFrame(() => titleRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (!runStartedAt) {
      setElapsedMs(0);
      return;
    }
    const update = () => setElapsedMs(Date.now() - runStartedAt);
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [runStartedAt]);

  const activeStepIndex = deriveActiveMilestoneIndex(
    presentation,
    preAnalysisProgress,
    renderProgress,
  );
  const activeMilestone = PRODUCTION_MILESTONES[activeStepIndex];

  const progress = preAnalysisProgress
    ? {
        label: "Track analysis",
        value: preAnalysisProgress.current,
        maximum: preAnalysisProgress.total,
        text: `${preAnalysisProgress.current} of ${preAnalysisProgress.total} tracks`,
      }
    : renderProgress
      ? {
          label: "Local audio render",
          value: Math.max(0, Math.min(100, renderProgress.percent)),
          maximum: 100,
          text: `${Math.round(renderProgress.percent)}%`,
        }
      : null;

  return (
    <div className="custom-scrollbar flex-1 overflow-y-auto p-4 sm:p-6 lg:p-10">
      <section
        aria-labelledby="production-title"
        className="mx-auto max-w-4xl overflow-hidden rounded-3xl border border-white/8 bg-[var(--surface-panel)] shadow-[0_28px_90px_rgba(0,0,0,0.28)]"
      >
        <div className="border-b border-white/8 p-5 sm:p-8">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[var(--signal-creative)]">
                Producing your medley
              </p>
              <h2
                ref={titleRef}
                id="production-title"
                tabIndex={-1}
                className="mt-3 text-2xl font-semibold tracking-[-0.03em] text-[var(--text-primary)] sm:text-4xl"
              >
                {presentation.title}
              </h2>
              <p className="mt-3 max-w-2xl text-sm leading-6 text-[var(--text-secondary)] sm:text-base sm:leading-7">
                {presentation.message}
              </p>
            </div>
            {runStartedAt && (
              <div className="inline-flex shrink-0 items-center gap-2 rounded-full border border-white/10 bg-black/15 px-3 py-2 font-mono text-xs text-[var(--text-muted)]">
                <Clock3 aria-hidden="true" className="h-3.5 w-3.5" />
                {formatElapsed(elapsedMs)}
              </div>
            )}
          </div>

          <div className="mt-8 space-y-4">
            {/* Live 5-Step Horizontal Milestone Strip */}
            <div
              role="status"
              aria-live="polite"
              className="rounded-2xl border border-white/8 bg-black/20 p-4"
            >
              <ol
                aria-label="Production milestones"
                className="grid grid-cols-2 gap-3 sm:grid-cols-5 sm:gap-2"
              >
                {PRODUCTION_MILESTONES.map((step, index) => {
                  const isCompleted = index < activeStepIndex;
                  const isActive = index === activeStepIndex;
                  return (
                    <li
                      key={step.id}
                      aria-current={isActive ? "step" : undefined}
                      className="relative flex items-center gap-2.5 sm:flex-col sm:items-start sm:gap-2"
                    >
                      <div className="flex w-full items-center gap-2">
                        <span
                          aria-hidden="true"
                          className={`relative flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-xs font-semibold transition-colors ${
                            isCompleted
                              ? "border-[var(--signal-verified)]/50 bg-[var(--signal-verified)]/15 text-[var(--signal-verified)]"
                              : isActive
                                ? "border-[var(--signal-creative)] bg-[var(--signal-creative)]/20 text-[var(--signal-creative)] shadow-[0_0_16px_rgba(230,164,90,0.28)]"
                                : "border-white/12 bg-white/[0.03] text-[var(--text-muted)]"
                          }`}
                        >
                          {isCompleted ? (
                            <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
                          ) : isActive ? (
                            <span className="h-2 w-2 animate-pulse rounded-full bg-[var(--signal-creative)]" />
                          ) : (
                            <span className="h-1.5 w-1.5 rounded-full bg-white/25" />
                          )}
                        </span>
                        {index < PRODUCTION_MILESTONES.length - 1 && (
                          <span
                            aria-hidden="true"
                            className={`hidden h-px flex-1 sm:block ${
                              isCompleted
                                ? "bg-[var(--signal-verified)]/45"
                                : "bg-white/10"
                            }`}
                          />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div
                          className={`truncate text-xs font-semibold ${
                            isCompleted
                              ? "text-[var(--signal-verified)]"
                              : isActive
                                ? "text-[var(--text-primary)]"
                                : "text-[var(--text-muted)]"
                          }`}
                        >
                          {step.label}
                        </div>
                        <div className="hidden text-[11px] leading-4 text-[var(--text-muted)] sm:block">
                          {isCompleted
                            ? "Done"
                            : isActive
                              ? "In progress"
                              : "Queued"}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>

              {!progress && (
                <p className="mt-3 border-t border-white/[0.06] pt-2.5 text-xs text-[var(--text-secondary)]">
                  <span className="font-semibold text-[var(--signal-creative)]">
                    Step {activeStepIndex + 1} of {PRODUCTION_MILESTONES.length}:
                  </span>{" "}
                  {activeMilestone.detail}
                </p>
              )}
            </div>

            {progress && (
              <div>
                <div className="mb-2 flex items-center justify-between gap-3 text-xs">
                  <span className="font-semibold text-[var(--text-secondary)]">
                    {progress.label}
                  </span>
                  <span className="font-mono text-[var(--text-muted)]">
                    {progress.text}
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-label={progress.label}
                  aria-valuemin={0}
                  aria-valuemax={progress.maximum}
                  aria-valuenow={progress.value}
                  aria-valuetext={progress.text}
                  className="h-2 overflow-hidden rounded-full bg-black/25"
                >
                  <div
                    className="h-full rounded-full bg-[var(--signal-creative)] transition-[width] duration-300"
                    style={{
                      width: `${(progress.value / Math.max(1, progress.maximum)) * 100}%`,
                    }}
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="grid gap-px bg-white/8 sm:grid-cols-2">
          <div className="bg-[var(--surface-panel)] p-5 sm:p-6">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--signal-verified)]">
              <ShieldCheck aria-hidden="true" className="h-4 w-4" />
              Preserved work
            </div>
            <p className="mt-2 text-sm leading-6 text-[var(--text-secondary)]">
              {presentation.preservedWork ??
                "Source tracks and registered session work remain preserved."}
            </p>
          </div>
          <div className="bg-[var(--surface-panel)] p-5 sm:p-6">
            <div className="text-xs font-semibold text-[var(--text-muted)]">
              What happens next
            </div>
            <p className="mt-2 text-sm leading-6 text-[var(--text-secondary)]">
              {presentation.nextStep}
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-3 border-t border-white/8 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[var(--signal-danger)]/35 bg-[var(--signal-danger)]/8 px-4 text-sm font-semibold text-[var(--signal-danger)] hover:border-[var(--signal-danger)]/60"
          >
            <Square aria-hidden="true" className="h-3.5 w-3.5 fill-current" />
            Stop safely
          </button>
          <div className="min-w-0 flex-1 sm:max-w-2xl">{diagnostics}</div>
        </div>
      </section>
    </div>
  );
}
