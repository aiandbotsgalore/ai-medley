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
      className="session-tape border-b border-white/8 bg-[var(--surface-deep)] px-4 py-3 sm:px-6"
    >
      <div className="mx-auto flex max-w-[1600px] items-center gap-4">
        <div className="hidden min-w-0 flex-1 lg:block">
          <p className="text-sm font-semibold text-[var(--text-primary)]">
            {presentation.title}
          </p>
          <p className="mt-0.5 truncate text-xs text-[var(--text-secondary)]">
            {presentation.message}
          </p>
        </div>
        <ol className="flex min-w-0 flex-1 items-center overflow-x-auto [scrollbar-width:none] lg:max-w-3xl [&::-webkit-scrollbar]:hidden">
          {WORKFLOW_STAGES.map((stage, index) => {
            const isCurrent = index === presentation.stageIndex;
            const isComplete =
              index < presentation.stageIndex ||
              (index === WORKFLOW_STAGES.length - 1 &&
                presentation.isVerifiedFinal);
            return (
              <li
                key={stage.id}
                aria-current={isCurrent ? "step" : undefined}
                className="flex min-w-0 flex-1 items-center"
              >
                <div className="flex min-w-max items-center gap-2">
                  <span
                    aria-hidden="true"
                    className={`grid h-6 w-6 place-items-center rounded-full border ${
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
                    <span className="sm:hidden">{stage.shortLabel}</span>
                    <span className="hidden sm:inline">{stage.label}</span>
                  </span>
                </div>
                {index < WORKFLOW_STAGES.length - 1 && (
                  <span
                    aria-hidden="true"
                    className={`mx-2 h-px min-w-4 flex-1 ${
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
