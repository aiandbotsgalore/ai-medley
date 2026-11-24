import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Archive,
  CircleCheck,
  Clock3,
  Download,
  FileQuestion,
  RotateCcw,
  Trash2,
} from "lucide-react";
import type { CandidateReviewProjection } from "../server/candidateReviewProjection";
import type { HistoryReconciliationStatus } from "../server/startupReconciliation";

export interface HistoryEntry {
  id: string;
  completedAt: string;
  summary: string;
  finalAudioPath: string;
  reconciliationStatus: HistoryReconciliationStatus;
  reconciliationDetail: string;
  metrics?: {
    emotionalArc?: number;
    transitionSmoothness?: number;
    performerIdentity?: number;
    overallScore?: number;
    iteration?: number;
  };
}

interface HistoryBrowserProps {
  onLoadSession: (entry: HistoryEntry) => void;
  onOpenReviewable: (review: CandidateReviewProjection) => void;
}

function formatDate(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Date unavailable";
  return `${date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  })} · ${date.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  })}`;
}

function historyStatus(
  entry: HistoryEntry,
  review: CandidateReviewProjection | undefined,
) {
  if (review?.status === "finalized" && review.final?.integrityVerified) {
    return {
      label: "Verified final",
      detail: "Final integrity and session evidence are verified.",
      tone: "verified" as const,
      Icon: CircleCheck,
    };
  }
  switch (entry.reconciliationStatus) {
    case "available":
      return {
        label: "Output available",
        detail: entry.reconciliationDetail,
        tone: "available" as const,
        Icon: Archive,
      };
    case "candidate_recoverable":
      return {
        label: "Drafts preserved",
        detail: entry.reconciliationDetail,
        tone: "attention" as const,
        Icon: RotateCcw,
      };
    case "finalization_incomplete":
      return {
        label: "Finalization interrupted",
        detail: entry.reconciliationDetail,
        tone: "attention" as const,
        Icon: Clock3,
      };
    case "output_missing":
      return {
        label: "Output missing",
        detail: entry.reconciliationDetail,
        tone: "danger" as const,
        Icon: AlertTriangle,
      };
    default:
      return {
        label: "Legacy record · verification unavailable",
        detail: entry.reconciliationDetail,
        tone: "attention" as const,
        Icon: FileQuestion,
      };
  }
}

const toneClasses = {
  verified:
    "border-[var(--signal-verified)]/25 bg-[var(--signal-verified)]/[0.045] text-[var(--signal-verified)]",
  available:
    "border-white/10 bg-white/[0.025] text-[var(--text-secondary)]",
  attention:
    "border-[var(--signal-creative)]/25 bg-[var(--signal-creative)]/[0.045] text-[var(--signal-creative)]",
  danger:
    "border-[var(--signal-danger)]/25 bg-[var(--signal-danger)]/[0.045] text-[var(--signal-danger)]",
};

export default function HistoryBrowser({
  onLoadSession,
  onOpenReviewable,
}: HistoryBrowserProps) {
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [reviewable, setReviewable] = useState<CandidateReviewProjection[]>([]);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const [message, setMessage] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadHistory = useCallback(async (signal?: AbortSignal) => {
    setLoadState("loading");
    setMessage("");
    try {
      const [historyResponse, reviewResponse] = await Promise.all([
        fetch("/api/history", { signal }),
        fetch("/api/sessions/reviewable", { signal }),
      ]);
      const [historyPayload, reviewPayload] = await Promise.all([
        historyResponse.json().catch(() => []),
        reviewResponse.json().catch(() => ({})),
      ]);
      if (!historyResponse.ok || !Array.isArray(historyPayload)) {
        throw new Error("History could not be loaded.");
      }
      if (!reviewResponse.ok || !Array.isArray(reviewPayload.sessions)) {
        throw new Error("Recoverable sessions could not be loaded.");
      }
      setEntries(historyPayload);
      setReviewable(reviewPayload.sessions);
      setLoadState("ready");
    } catch (error: any) {
      if (error?.name === "AbortError") return;
      setLoadState("error");
      setMessage(error?.message || "History could not be loaded.");
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadHistory(controller.signal);
    return () => controller.abort();
  }, [loadHistory]);

  const reviewBySession = useMemo(
    () => new Map(reviewable.map((review) => [review.sessionId, review])),
    [reviewable],
  );
  const needsAttention = reviewable.filter(
    (review) =>
      review.status !== "finalized" || review.final?.integrityVerified !== true,
  );

  const discardReviewableSession = async (sessionId: string) => {
    setReviewable((current) =>
      current.filter((item) => item.sessionId !== sessionId),
    );
    await Promise.allSettled([
      fetch(`/api/session/${encodeURIComponent(sessionId)}/discard`, {
        method: "DELETE",
      }),
      fetch(`/api/checkpoint/${encodeURIComponent(sessionId)}`, {
        method: "DELETE",
      }),
    ]);
  };

  const deleteEntry = async (entry: HistoryEntry) => {
    if (
      !window.confirm(
        `Remove the history record from ${formatDate(entry.completedAt)}? Audio files, drafts, and finals will be preserved.`,
      )
    ) {
      return;
    }
    setDeletingId(entry.id);
    setMessage("");
    try {
      const response = await fetch(
        `/api/history/${encodeURIComponent(entry.id)}`,
        { method: "DELETE" },
      );
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.success !== true) {
        throw new Error(payload.error || "The history record was not removed.");
      }
      setEntries((current) =>
        current.filter((historyEntry) => historyEntry.id !== entry.id),
      );
    } catch (error: any) {
      setMessage(
        error?.message ||
          "The history record was not removed. It remains visible.",
      );
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="custom-scrollbar flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
      <div className="mx-auto max-w-5xl">
        <header>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[var(--signal-creative)]">
            Saved sessions
          </p>
          <h2 className="mt-2 text-3xl font-semibold tracking-[-0.03em] text-[var(--text-primary)]">
            History
          </h2>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-[var(--text-secondary)]">
            Return to preserved drafts, interrupted work, and completed medleys.
            Status is read from current server evidence.
          </p>
        </header>

        {loadState === "loading" && (
          <div role="status" className="mt-8 text-sm text-[var(--text-muted)]">
            Reading saved sessions…
          </div>
        )}
        {message && (
          <div
            role="alert"
            className="mt-6 rounded-xl border border-[var(--signal-danger)]/30 bg-[var(--signal-danger)]/[0.055] p-4 text-sm text-[var(--signal-danger)]"
          >
            {message}
            {loadState === "error" && (
              <button
                type="button"
                onClick={() => void loadHistory()}
                className="ml-3 rounded-lg border border-current px-3 text-xs font-semibold"
              >
                Retry
              </button>
            )}
          </div>
        )}

        {needsAttention.length > 0 && (
          <section aria-labelledby="history-attention-title" className="mt-8">
            <h3
              id="history-attention-title"
              className="text-sm font-semibold text-[var(--text-primary)]"
            >
              Needs your attention
            </h3>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {needsAttention.map((review) => (
                <article
                  key={review.sessionId}
                  className="rounded-2xl border border-[var(--signal-creative)]/25 bg-[var(--signal-creative)]/[0.04] p-4"
                >
                  <div className="flex items-start gap-3">
                    <RotateCcw
                      aria-hidden="true"
                      className="mt-0.5 h-5 w-5 shrink-0 text-[var(--signal-creative)]"
                    />
                    <div className="min-w-0">
                      <h4 className="font-semibold text-[var(--text-primary)]">
                        {review.title}
                      </h4>
                      <p className="mt-1 text-xs leading-5 text-[var(--text-secondary)]">
                        {review.message}
                      </p>
                      <p className="mt-2 text-xs text-[var(--text-muted)]">
                        {review.candidateCount} preserved draft
                        {review.candidateCount === 1 ? "" : "s"} ·{" "}
                        {formatDate(review.updatedAt)}
                      </p>
                    </div>
                  </div>
                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenReviewable(review)}
                      className="min-h-11 rounded-xl bg-[var(--signal-creative)] px-4 text-sm font-bold text-[#17100a] hover:brightness-110"
                    >
                      {review.status === "finalizing"
                        ? "Resume verification"
                        : "Review preserved drafts"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void discardReviewableSession(review.sessionId)}
                      className="min-h-11 rounded-xl border border-red-500/40 px-3 text-xs font-semibold text-red-300 transition hover:bg-red-500/10"
                    >
                      Discard
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}

        <section aria-labelledby="finished-history-title" className="mt-8">
          <div className="flex items-center justify-between gap-3">
            <h3
              id="finished-history-title"
              className="text-sm font-semibold text-[var(--text-primary)]"
            >
              Session records
            </h3>
            <span className="font-mono text-xs text-[var(--text-muted)]">
              {entries.length}
            </span>
          </div>

          {loadState === "ready" && entries.length === 0 ? (
            <div className="mt-3 rounded-2xl border border-dashed border-white/12 p-8 text-center text-sm text-[var(--text-muted)]">
              No completed session records yet.
            </div>
          ) : (
            <div className="mt-3 space-y-3">
              {entries.map((entry) => {
                const review = reviewBySession.get(entry.id);
                const status = historyStatus(entry, review);
                const canDownload =
                  entry.reconciliationStatus === "available" ||
                  (review?.status === "finalized" &&
                    review.final?.integrityVerified === true);
                const StatusIcon = status.Icon;
                return (
                  <article
                    key={entry.id}
                    className="rounded-2xl border border-white/8 bg-[var(--surface-panel)] p-4 sm:p-5"
                  >
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                      <button
                        type="button"
                        onClick={() => onLoadSession(entry)}
                        aria-label={`Load session from ${formatDate(entry.completedAt)}`}
                        className="min-w-0 flex-1 rounded-xl text-left"
                      >
                        <div
                          className={`inline-flex items-center gap-2 rounded-full border px-2.5 py-1 text-xs font-semibold ${toneClasses[status.tone]}`}
                        >
                          <StatusIcon aria-hidden="true" className="h-3.5 w-3.5" />
                          {status.label}
                        </div>
                        <time
                          dateTime={entry.completedAt}
                          className="mt-3 block font-mono text-xs text-[var(--text-muted)]"
                        >
                          {formatDate(entry.completedAt)}
                        </time>
                        <p className="mt-2 text-sm leading-6 text-[var(--text-primary)]">
                          {entry.summary || "No session summary was recorded."}
                        </p>
                        <p className="mt-1 text-xs leading-5 text-[var(--text-muted)]">
                          {status.detail}
                        </p>
                      </button>
                      <div className="flex shrink-0 items-center gap-2">
                        {canDownload && (
                          <a
                            href={`/api/audio/${encodeURIComponent(entry.id)}/download`}
                            aria-label={`Download MP3 from ${formatDate(entry.completedAt)}`}
                            className="grid h-11 w-11 place-items-center rounded-xl border border-white/12 text-[var(--text-secondary)] hover:border-[var(--signal-verified)]/45 hover:text-[var(--signal-verified)]"
                            title="Download available MP3"
                          >
                            <Download aria-hidden="true" className="h-4 w-4" />
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => void deleteEntry(entry)}
                          disabled={deletingId === entry.id}
                          aria-label={`Delete session from ${formatDate(entry.completedAt)}`}
                          className="grid h-11 w-11 place-items-center rounded-xl border border-white/12 text-[var(--text-secondary)] hover:border-[var(--signal-danger)]/45 hover:text-[var(--signal-danger)] disabled:opacity-50"
                          title="Remove history record; preserve audio"
                        >
                          <Trash2 aria-hidden="true" className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
