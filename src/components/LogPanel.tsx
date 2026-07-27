import React, { useEffect, useRef } from "react";
import { Terminal } from "lucide-react";

interface LogPanelProps {
  status: string;
  logs: string[];
}

function extractTimestamp(log: string) {
  return log.match(/^\[([^\]]+)\]/)?.[1] ?? "";
}

function logTone(log: string) {
  const normalized = log.toLowerCase();
  if (normalized.includes("error") || normalized.includes("failed")) {
    return "text-[var(--signal-danger)]";
  }
  if (normalized.includes("completed") || normalized.includes("finished")) {
    return "text-[var(--signal-verified)]";
  }
  if (normalized.includes("provider") || normalized.includes("tool:")) {
    return "text-[var(--signal-creative)]";
  }
  return "text-[var(--text-secondary)]";
}

export default function LogPanel({ status, logs }: LogPanelProps) {
  const logsEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    logsEndRef.current?.scrollIntoView({ behavior: "auto", block: "nearest" });
  }, [logs]);

  return (
    <section
      aria-labelledby="activity-log-heading"
      className="overflow-hidden rounded-xl border border-white/8 bg-[var(--surface-deep)]"
    >
      <div className="flex items-center justify-between gap-3 border-b border-white/8 px-3 py-2">
        <h3
          id="activity-log-heading"
          className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]"
        >
          <Terminal aria-hidden="true" className="h-4 w-4" />
          Activity log
        </h3>
        <span className="text-[10px] text-[var(--text-muted)]">
          Diagnostic evidence
        </span>
      </div>
      <div
        role="log"
        aria-live="polite"
        aria-relevant="additions"
        aria-label="Activity log"
        className="custom-scrollbar max-h-72 space-y-1 overflow-y-auto p-3 font-mono text-[11px] leading-5"
      >
        {logs.length === 0 ? (
          <p className="text-[var(--text-muted)]">
            {status === "running"
              ? "Waiting for the first activity event…"
              : "No activity was recorded for this view."}
          </p>
        ) : (
          logs.map((log, index) => {
            const timestamp = extractTimestamp(log);
            return (
              <p key={`${index}-${log}`} className={`flex gap-2 ${logTone(log)}`}>
                <span
                  aria-hidden="true"
                  className="shrink-0 select-none text-[var(--text-muted)]"
                >
                  {String(index + 1).padStart(3, "0")}
                </span>
                {timestamp && (
                  <span className="shrink-0 select-none tabular-nums text-[var(--text-muted)]">
                    {timestamp}
                  </span>
                )}
                <span className="min-w-0 break-words">
                  {log.replace(/^\[.*?\]\s*/, "")}
                </span>
              </p>
            );
          })
        )}
        <div ref={logsEndRef} />
      </div>
    </section>
  );
}
