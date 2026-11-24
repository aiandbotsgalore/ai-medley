import React from "react";
import { Activity, ChevronDown, Cpu, Music2 } from "lucide-react";
import type { MedleyDesignPayload } from "../engine/medleyIntelligence";
import type { SpecialistRole } from "../types/specialistWorkflow";
import type { ExecutionContextSummary } from "./ExecutionContextPanel";
import LogPanel from "./LogPanel";
import MedleyMatchPanel from "./MedleyMatchPanel";
import MetricsSidebar from "./MetricsSidebar";
import { useLogs } from "../utils/logStore";

type DiagnosticsDrawerProps = {
  status: string;
  logs?: string[];
  currentPhase?: string | null;
  iteration?: { current: number; max: number } | null;
  activeModel?: string | null;
  activeRole?: SpecialistRole | null;
  metrics?: {
    emotionalArc?: number;
    transitionSmoothness?: number;
    performerIdentity?: number;
    overallScore?: number;
    iteration?: number;
  } | null;
  summary?: string | null;
  design?: MedleyDesignPayload | null;
  executionContext?: ExecutionContextSummary | null;
  defaultOpen?: boolean;
};

export default function DiagnosticsDrawer({
  status,
  logs,
  currentPhase,
  iteration,
  activeModel,
  activeRole,
  metrics,
  summary,
  design,
  executionContext,
  defaultOpen = false,
}: DiagnosticsDrawerProps) {
  const effectiveLogs = useLogs(logs);
  return (
    <details
      className="group rounded-xl border border-white/10 bg-black/15"
      open={defaultOpen}
    >
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-4 py-2 text-sm font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] [&::-webkit-details-marker]:hidden">
        <span className="inline-flex items-center gap-2">
          <Activity aria-hidden="true" className="h-4 w-4" />
          Technical details and activity
          {effectiveLogs.length > 0 && (
            <span className="font-mono text-[10px] font-normal text-[var(--text-muted)]">
              {effectiveLogs.length} events
            </span>
          )}
        </span>
        <ChevronDown
          aria-hidden="true"
          className="h-4 w-4 transition-transform group-open:rotate-180"
        />
      </summary>
      <div className="max-h-[55vh] overflow-y-auto border-t border-white/8 p-4 custom-scrollbar">
        <section aria-labelledby="diagnostic-run-heading">
          <h3
            id="diagnostic-run-heading"
            className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]"
          >
            <Cpu aria-hidden="true" className="h-4 w-4 text-[var(--signal-creative)]" />
            Run evidence
          </h3>
          <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
            <div className="rounded-lg border border-white/8 bg-white/[0.025] p-3">
              <dt className="text-[var(--text-muted)]">Observed phase</dt>
              <dd className="mt-1 break-words font-mono text-[var(--text-secondary)]">
                {currentPhase || "No phase reported"}
              </dd>
            </div>
            <div className="rounded-lg border border-white/8 bg-white/[0.025] p-3">
              <dt className="text-[var(--text-muted)]">Iteration</dt>
              <dd className="mt-1 font-mono text-[var(--text-secondary)]">
                {iteration
                  ? `${iteration.current} of ${iteration.max}`
                  : "Not reported"}
              </dd>
            </div>
            {(activeModel || activeRole) && (
              <div className="rounded-lg border border-white/8 bg-white/[0.025] p-3 sm:col-span-2">
                <dt className="text-[var(--text-muted)]">Provider decision route</dt>
                <dd className="mt-1 break-all font-mono text-[var(--text-secondary)]">
                  {[activeRole, activeModel].filter(Boolean).join(" · ")}
                </dd>
              </div>
            )}
          </dl>
          {executionContext && (
            <div className="mt-3 rounded-lg border border-white/8 bg-white/[0.025] p-3 text-xs leading-5 text-[var(--text-secondary)]">
              <strong className="text-[var(--text-primary)]">
                {executionContext.currentAction}
              </strong>
              <p className="mt-1">{executionContext.rationale}</p>
            </div>
          )}
        </section>

        <div className="mt-5">
          <LogPanel status={status} logs={effectiveLogs} />
        </div>

        {(metrics || summary) && (
          <div className="mt-5">
            <MetricsSidebar metrics={metrics ?? null} summary={summary ?? null} />
          </div>
        )}

        {design && (
          <div className="mt-5">
            <h3 className="mb-3 flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
              <Music2 aria-hidden="true" className="h-4 w-4 text-[var(--signal-creative)]" />
              How this mix was planned
            </h3>
            <MedleyMatchPanel design={design} embedded />
          </div>
        )}
      </div>
    </details>
  );
}
