import React from "react";
import { Gauge } from "lucide-react";

interface MetricsSidebarProps {
  metrics: {
    emotionalArc?: number;
    transitionSmoothness?: number;
    performerIdentity?: number;
    overallScore?: number;
    iteration?: number;
  } | null;
  summary: string | null;
}

const METRICS = [
  ["Energy journey", "emotionalArc"],
  ["Transition smoothness", "transitionSmoothness"],
  ["Performer identity", "performerIdentity"],
] as const;

export default function MetricsSidebar({
  metrics,
  summary,
}: MetricsSidebarProps) {
  return (
    <section
      aria-labelledby="diagnostic-metrics-heading"
      className="rounded-xl border border-white/8 bg-[var(--surface-deep)] p-4"
    >
      <h3
        id="diagnostic-metrics-heading"
        className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]"
      >
        <Gauge aria-hidden="true" className="h-4 w-4" />
        Advisory measurements
      </h3>
      <p className="mt-2 text-[11px] leading-5 text-[var(--text-muted)]">
        These scores help diagnose a draft. They are not proof of musical
        quality, human approval, or final completion.
      </p>
      <dl className="mt-3 grid gap-2 sm:grid-cols-2">
        {METRICS.map(([label, key]) => (
          <div
            key={key}
            className="rounded-lg border border-white/8 bg-white/[0.025] p-3"
          >
            <dt className="text-[11px] text-[var(--text-muted)]">{label}</dt>
            <dd className="mt-1 font-mono text-sm text-[var(--text-secondary)]">
              {metrics?.[key] === undefined ? "Not reported" : `${metrics[key]}%`}
            </dd>
          </div>
        ))}
        <div className="rounded-lg border border-white/8 bg-white/[0.025] p-3">
          <dt className="text-[11px] text-[var(--text-muted)]">
            Aggregate diagnostic score
          </dt>
          <dd className="mt-1 font-mono text-sm text-[var(--text-secondary)]">
            {metrics?.overallScore === undefined
              ? "Not reported"
              : `${metrics.overallScore}%`}
          </dd>
        </div>
      </dl>
      {summary && (
        <div className="mt-3 rounded-lg border border-white/8 bg-white/[0.025] p-3 text-xs leading-5 text-[var(--text-secondary)]">
          {summary}
        </div>
      )}
    </section>
  );
}
