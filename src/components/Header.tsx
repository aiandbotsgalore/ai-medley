import React from "react";
import { FilePlus2, Settings, Square, SlidersHorizontal } from "lucide-react";
import type { ProviderId } from "./ConfigPanel";
import type { SpecialistRole } from "../types/specialistWorkflow";
import type { WorkflowTone } from "../utils/workflowPresentation";

interface HeaderProps {
  status:
    | "idle"
    | "uploading"
    | "running"
    | "manual_review_required"
    | "completed"
    | "error";
  provider: ProviderId;
  currentModel?: string;
  currentRole?: SpecialistRole | null;
  currentTask: string;
  tone: WorkflowTone;
  allowModelSwitch?: boolean;
  onConfigClick: () => void;
  onForceModelSwitch?: () => void;
  onCancel?: () => void;
  onNewSession: () => void;
}

const toneClasses: Record<WorkflowTone, string> = {
  neutral: "border-white/10 bg-white/[0.04] text-[var(--text-secondary)]",
  active:
    "border-[var(--signal-creative)]/35 bg-[var(--signal-creative)]/10 text-[var(--signal-creative)]",
  attention:
    "border-[var(--signal-creative)]/35 bg-[var(--signal-creative)]/10 text-[var(--signal-creative)]",
  danger:
    "border-[var(--signal-danger)]/35 bg-[var(--signal-danger)]/10 text-[var(--signal-danger)]",
  verified:
    "border-[var(--signal-verified)]/35 bg-[var(--signal-verified)]/10 text-[var(--signal-verified)]",
};

export default function Header({
  status,
  provider,
  currentModel,
  currentTask,
  tone,
  allowModelSwitch = false,
  onForceModelSwitch,
  onConfigClick,
  onCancel,
  onNewSession,
}: HeaderProps) {
  const showLiveBadge =
    status === "running" || status === "uploading" || status === "error";

  return (
    <header className="min-h-14 shrink-0 border-b border-white/8 bg-[var(--surface-base)] px-3 py-2 sm:px-6">
      <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-[var(--signal-creative)]/30 bg-[var(--signal-creative)]/12 text-[var(--signal-creative)]">
            <svg
              aria-hidden="true"
              width="17"
              height="17"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
            >
              <path d="M9 18V5l12-2v13" />
              <circle cx="6" cy="18" r="3" />
              <circle cx="18" cy="16" r="3" />
            </svg>
          </div>
          <div className="min-w-0">
            <h1 className="truncate text-sm font-semibold tracking-[-0.01em] text-[var(--text-primary)] sm:text-base">
              AI Medley Architect
            </h1>
            <span className="hidden text-xs text-[var(--text-muted)] sm:block">
              {provider === "gemini" ? "Manual DJ · Gemini" : "Local studio"}
            </span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <div
            role="status"
            aria-live="polite"
            aria-label={currentTask}
            className={
              showLiveBadge
                ? `hidden max-w-[300px] items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium lg:flex ${toneClasses[tone]}`
                : "sr-only"
            }
          >
            <span
              aria-hidden="true"
              className="h-1.5 w-1.5 shrink-0 rounded-full bg-current"
            />
            <span className="truncate">{currentTask}</span>
          </div>

          <button
            type="button"
            onClick={onNewSession}
            aria-label="Start a new session"
            title="Start a new session (keeps library and history)"
            className="flex h-11 min-w-11 items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.035] px-3 text-[var(--text-secondary)] transition hover:border-[var(--signal-creative)]/45 hover:text-[var(--text-primary)]"
          >
            <FilePlus2 aria-hidden="true" className="w-4 h-4" />
            <span className="hidden text-xs font-semibold sm:inline">
              New session
            </span>
          </button>

          <button
            type="button"
            onClick={onConfigClick}
            aria-label="Open configuration"
            title="Mix settings"
            className="grid h-11 w-11 place-items-center rounded-xl border border-white/10 bg-white/[0.035] text-[var(--text-secondary)] transition hover:border-[var(--signal-creative)]/45 hover:text-[var(--text-primary)]"
          >
            <Settings aria-hidden="true" className="w-4 h-4" />
          </button>

          {status === "running" && allowModelSwitch && onForceModelSwitch && (
            <button
              type="button"
              onClick={onForceModelSwitch}
              aria-label="Switch to the next fallback model"
              title={
                currentModel
                  ? `Current manual model: ${currentModel}`
                  : "Switch manual fallback model"
              }
              className="flex h-11 items-center gap-2 rounded-xl border border-white/10 bg-white/[0.035] px-3 text-xs font-semibold text-[var(--text-secondary)] transition hover:border-[var(--signal-creative)]/45 hover:text-[var(--text-primary)]"
            >
              <SlidersHorizontal aria-hidden="true" className="h-4 w-4" />
              <span className="hidden xl:inline">Switch manual model</span>
            </button>
          )}

          {status === "running" && (
            <button
              type="button"
              onClick={() => onCancel?.()}
              aria-label="Cancel session"
              title="Cancel session"
              className="grid h-11 w-11 place-items-center rounded-xl border border-[var(--signal-danger)]/35 bg-[var(--signal-danger)]/10 text-[var(--signal-danger)] transition hover:border-[var(--signal-danger)]/65 hover:bg-[var(--signal-danger)]/15"
            >
              <Square aria-hidden="true" className="w-3.5 h-3.5 fill-current" />
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
