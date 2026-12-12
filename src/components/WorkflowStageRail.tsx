import React from "react";
import { Check, Circle } from "lucide-react";
import {
  WORKFLOW_STAGES,
  type WorkflowPresentation,
} from "../utils/workflowPresentation";

type WorkflowStageRailProps = {
  presentation: WorkflowPresentation;
};

export default function WorkflowStageRail({
  presentation,
}: WorkflowStageRailProps) {
  return (
    <section
      aria-label="Medley session progress"
      className="session-tape shrink-0 border-b border-white/8 bg-[var(--surface-deep)] px-4 py-2.5 sm:px-6"
    >
      <div className="mx-auto max-w-[1600px]">
        <ol className="flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] sm:gap-2 [&::-webkit-scrollbar]:hidden">
          {WORKFLOW_STAGES.map((stage, index) => {
            const isCurrent = index === presentation.stageIndex;
            const isComplete =
              index < presentation.stageIndex ||
              (index === WORKFLOW_STAGES.length - 1 &&
                presentation.isVerifiedFinal);
            const isLast = index === WORKFLOW_STAGES.length - 1;
            return (
              <li
                key={stage.id}
                aria-current={isCurrent ? "step" : undefined}
                className={
                  isLast
                    ? "flex shrink-0 items-center"
                    : "flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2"
                }
              >
                <div className="flex shrink-0 items-center gap-2 whitespace-nowrap">
                  <span
                    aria-hidden="true"
                    className={`grid h-6 w-6 shrink-0 place-items-center rounded-full border ${
                      isComplete
                        ? "border-[var(--signal-verified)] bg-[var(--signal-verified)] text-[var(--surface-deep)]"
                        : isCurrent
                          ? "border-[var(--signal-creative)] bg-[var(--signal-creative)]/12 text-[var(--signal-creative)]"
                          : "border-white/15 text-[var(--text-muted)]"
                    }`}
                  >
                    {isComplete ? (
                      <Check className="h-3.5 w-3.5" strokeWidth={3} />
                    ) : (
                      <Circle
                        className={`h-2 w-2 ${isCurrent ? "fill-current" : ""}`}
                      />
                    )}
                  </span>
                  <span
                    className={`text-xs font-semibold ${
                      isCurrent
                        ? "text-[var(--text-primary)]"
                        : isComplete
                          ? "text-[var(--signal-verified)]"
                          : "text-[var(--text-muted)]"
                    }`}
                  >
                    <span className="md:hidden">{stage.shortLabel}</span>
                    <span className="hidden md:inline">{stage.label}</span>
                  </span>
                </div>
                {!isLast && (
                  <span
                    aria-hidden="true"
                    className={`h-px min-w-3 flex-1 ${
                      index < presentation.stageIndex
                        ? "bg-[var(--signal-verified)]/65"
                        : "bg-white/10"
                    }`}
                  />
                )}
              </li>
            );
          })}
        </ol>
      </div>
      <div className="sr-only" role="status" aria-live="polite">
        Current step: {WORKFLOW_STAGES[presentation.stageIndex]?.label}.{" "}
        {presentation.title}
      </div>
    </section>
  );
}
