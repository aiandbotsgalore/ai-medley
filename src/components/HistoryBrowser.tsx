import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Archive,
  CircleCheck,
  Clock3,
  Download,
  Eye,
  EyeOff,
  FileQuestion,
  Pause,
  Play,
  RotateCcw,
  Trash2,
} from "lucide-react";
import type { CandidateReviewProjection } from "../server/candidateReviewProjection";
import type { HistoryReconciliationStatus } from "../server/startupReconciliation";
import { resolveTrackTitle, type TrackLookupItem } from "../utils/trackTitle";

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
  libraryFiles?: TrackLookupItem[];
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

function formatDuration(seconds: number) {
  const rounded = Math.max(0, Math.round(seconds));
  return `${Math.floor(rounded / 60)}:${String(rounded % 60).padStart(2, "0")}`;
}

function describeReviewTracks(
  review: CandidateReviewProjection | undefined,
  libraryFiles?: TrackLookupItem[],
): { trackSummary: string; durationLabel: string | null } | null {
  if (!review?.candidates.length) return null;
  const candidate =
    review.candidates.find((c) => c.candidateId === review.finalizedCandidateId) ??
    review.candidates.find((c) => c.candidateId === review.selectedCandidateId) ??
    review.candidates[0];
  const transitions = candidate.resolvedTransitions ?? candidate.transitionPreviews ?? [];
  if (transitions.length === 0) {
    return {
      trackSummary: "",
      durationLabel: candidate.durationSec ? formatDuration(candidate.durationSec) : null,
    };
  }
  const trackNames = [
    resolveTrackTitle(transitions[0].fromTrackId, libraryFiles),
    ...transitions.map((t) => resolveTrackTitle(t.toTrackId, libraryFiles)),
  ];
  return {
    trackSummary: trackNames.join(" → "),
    durationLabel: candidate.durationSec ? formatDuration(candidate.durationSec) : null,
  };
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
        label: "Legacy record",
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
  libraryFiles,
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
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [hideMissing, setHideMissing] = useState(false);
  const [cleaningMissing, setCleaningMissing] = useState(false);
  const [playingEntryId, setPlayingEntryId] = useState<string | null>(null);
  const [isAudioPlaying, setIsAudioPlaying] = useState(false);
  const [audioCurrentTime, setAudioCurrentTime] = useState(0);
  const [audioDuration, setAudioDuration] = useState(0);
  const [audioErrorId, setAudioErrorId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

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

  const missingEntries = useMemo(
    () =>
      entries.filter((entry) => entry.reconciliationStatus === "output_missing"),
    [entries],
  );
  const visibleEntries = useMemo(
    () =>
      hideMissing
        ? entries.filter(
            (entry) => entry.reconciliationStatus !== "output_missing",
          )
        : entries,
    [entries, hideMissing],
  );

  const togglePlayEntry = (entry: HistoryEntry) => {
    const audio = audioRef.current;
    if (!audio) return;
    setAudioErrorId(null);

    if (playingEntryId === entry.id) {
      if (isAudioPlaying) {
        audio.pause();
        setIsAudioPlaying(false);
      } else {
        audio
          .play()
          .then(() => setIsAudioPlaying(true))
          .catch(() => {
            setIsAudioPlaying(false);
            setAudioErrorId(entry.id);
          });
      }
      return;
    }

    audio.pause();
    audio.src = `/api/audio/${encodeURIComponent(entry.id)}`;
    audio.currentTime = 0;
    setPlayingEntryId(entry.id);
    setAudioCurrentTime(0);
    setAudioDuration(0);
    audio
      .play()
      .then(() => setIsAudioPlaying(true))
      .catch(() => {
        setIsAudioPlaying(false);
        setAudioErrorId(entry.id);
      });
  };

  const handleSeekAudio = (seconds: number) => {
    const audio = audioRef.current;
    if (!audio || !Number.isFinite(seconds)) return;
    const clamped = Math.max(0, Math.min(seconds, audioDuration || seconds));
    audio.currentTime = clamped;
    setAudioCurrentTime(clamped);
  };

  const cleanupMissingEntries = async () => {
    if (missingEntries.length === 0 || cleaningMissing) return;
    if (
      !window.confirm(
        `Remove ${missingEntries.length} stale history record${missingEntries.length === 1 ? "" : "s"} with missing audio files? Existing valid sessions and audio files will not be touched.`,
      )
    ) {
      return;
    }
    setCleaningMissing(true);
    setMessage("");
    const removedIds = new Set<string>();
    let failedCount = 0;
    try {
      for (const entry of missingEntries) {
        try {
          const response = await fetch(
            `/api/history/${encodeURIComponent(entry.id)}`,
            { method: "DELETE" },
          );
          const payload = await response.json().catch(() => ({}));
          if (response.ok && payload.success === true) {
            removedIds.add(entry.id);
          } else {
            failedCount += 1;
          }
        } catch {
          failedCount += 1;
        }
      }
      if (removedIds.size > 0) {
        setEntries((current) =>
          current.filter((item) => !removedIds.has(item.id)),
        );
        if (playingEntryId && removedIds.has(playingEntryId)) {
          audioRef.current?.pause();
          setPlayingEntryId(null);
          setIsAudioPlaying(false);
        }
      }
      if (failedCount > 0) {
        setMessage(
          `Cleaned up ${removedIds.size} missing record${removedIds.size === 1 ? "" : "s"}, but ${failedCount} could not be removed.`,
        );
      }
    } finally {
      setCleaningMissing(false);
    }
  };

  const discardReviewableSession = async (sessionId: string) => {
    if (
      !window.confirm(
        "Discard all drafts in this unfinished session? The rendered draft audio files will be removed.",
      )
    ) {
      return;
    }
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
      if (playingEntryId === entry.id) {
        audioRef.current?.pause();
        setPlayingEntryId(null);
        setIsAudioPlaying(false);
      }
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
            Return to unfinished drafts or play and download completed medleys.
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
              {needsAttention.map((review) => {
                const trackInfo = describeReviewTracks(review, libraryFiles);
                const rawMessage = String(review.message ?? "").trim();
                const displayMessage = rawMessage.includes(
                  "permitted transition change",
                )
                  ? "1 rendered draft is ready to audition and finalize."
                  : rawMessage.includes('"code":') ||
                      (rawMessage.includes("{") && rawMessage.includes("}"))
                    ? `${review.candidateCount} preserved draft${review.candidateCount === 1 ? "" : "s"} available for review (a follow-up step encountered a validation error).`
                    : rawMessage;
                return (
                  <article
                    key={review.sessionId}
                    className="min-w-0 overflow-hidden rounded-2xl border border-[var(--signal-creative)]/25 bg-[var(--signal-creative)]/[0.04] p-4"
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      <RotateCcw
                        aria-hidden="true"
                        className="mt-0.5 h-5 w-5 shrink-0 text-[var(--signal-creative)]"
                      />
                      <div className="min-w-0 flex-1">
                        <h4 className="break-words font-semibold text-[var(--text-primary)]">
                          {trackInfo?.trackSummary || review.title}
                        </h4>
                        <p
                          title={rawMessage}
                          className="mt-1 line-clamp-3 break-words text-xs leading-5 text-[var(--text-secondary)]"
                        >
                          {displayMessage}
                        </p>
                        <p className="mt-2 text-xs text-[var(--text-muted)]">
                          {review.candidateCount} preserved draft
                          {review.candidateCount === 1 ? "" : "s"}
                          {trackInfo?.durationLabel ? ` · ${trackInfo.durationLabel}` : ""} ·{" "}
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
                );
              })}
            </div>
          </section>
        )}

        <section aria-labelledby="finished-history-title" className="mt-8">
          <audio
            ref={audioRef}
            preload="metadata"
            className="hidden"
            onTimeUpdate={() => {
              if (audioRef.current) {
                setAudioCurrentTime(audioRef.current.currentTime);
              }
            }}
            onLoadedMetadata={() => {
              if (audioRef.current && Number.isFinite(audioRef.current.duration)) {
                setAudioDuration(audioRef.current.duration);
              }
            }}
            onEnded={() => {
              setIsAudioPlaying(false);
            }}
            onPause={() => {
              setIsAudioPlaying(false);
            }}
            onPlay={() => {
              setIsAudioPlaying(true);
            }}
            onError={() => {
              setIsAudioPlaying(false);
              if (playingEntryId) setAudioErrorId(playingEntryId);
            }}
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <h3
                id="finished-history-title"
                className="text-sm font-semibold text-[var(--text-primary)]"
              >
                Session records
              </h3>
              <span className="font-mono text-xs text-[var(--text-muted)]">
                {visibleEntries.length === entries.length
                  ? entries.length
                  : `${visibleEntries.length}/${entries.length}`}
              </span>
            </div>
            {missingEntries.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  aria-pressed={hideMissing}
                  onClick={() => setHideMissing((prev) => !prev)}
                  className={`compact-control inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition ${
                    hideMissing
                      ? "border-[var(--signal-creative)]/50 bg-[var(--signal-creative)]/12 text-[var(--signal-creative)]"
                      : "border-white/12 bg-white/[0.03] text-[var(--text-secondary)] hover:border-white/25 hover:text-white"
                  }`}
                >
                  {hideMissing ? (
                    <Eye aria-hidden="true" className="h-3.5 w-3.5" />
                  ) : (
                    <EyeOff aria-hidden="true" className="h-3.5 w-3.5" />
                  )}
                  {hideMissing
                    ? `Show missing (${missingEntries.length})`
                    : `Hide missing (${missingEntries.length})`}
                </button>
                <button
                  type="button"
                  disabled={cleaningMissing}
                  onClick={() => void cleanupMissingEntries()}
                  className="compact-control inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--signal-danger)]/35 bg-[var(--signal-danger)]/8 px-3 text-xs font-semibold text-[var(--signal-danger)] transition hover:border-[var(--signal-danger)]/60 hover:bg-[var(--signal-danger)]/15 disabled:opacity-50"
                >
                  <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
                  {cleaningMissing ? "Cleaning up…" : "Clean up missing"}
                </button>
              </div>
            )}
          </div>

          {loadState === "ready" && entries.length === 0 ? (
            <div className="mt-3 rounded-2xl border border-dashed border-white/12 p-8 text-center text-sm text-[var(--text-muted)]">
              No completed session records yet.
            </div>
          ) : loadState === "ready" && visibleEntries.length === 0 ? (
            <div className="mt-3 rounded-2xl border border-dashed border-white/12 p-8 text-center text-sm text-[var(--text-muted)]">
              All {entries.length} history record{entries.length === 1 ? "" : "s"} are hidden because their output files are missing.
              <button
                type="button"
                onClick={() => setHideMissing(false)}
                className="mx-auto mt-3 block text-xs font-semibold text-[var(--signal-creative)] hover:underline"
              >
                Show missing records
              </button>
            </div>
          ) : (
            <div className="mt-3 space-y-3">
              {visibleEntries.map((entry) => {
                const review = reviewBySession.get(entry.id);
                const status = historyStatus(entry, review);
                const trackInfo = describeReviewTracks(review, libraryFiles);
                const canDownload =
                  entry.reconciliationStatus === "available" ||
                  (review?.status === "finalized" &&
                    review.final?.integrityVerified === true);
                const StatusIcon = status.Icon;
                const rawSummary = entry.summary || "No session summary was recorded.";
                const isGenericSummary =
                  /^Draft candidate-\d+ was chosen in Candidate Review\.?$/i.test(rawSummary.trim());
                const primaryTitle = trackInfo?.trackSummary
                  ? `${trackInfo.trackSummary}${trackInfo.durationLabel ? ` · ${trackInfo.durationLabel}` : ""}`
                  : isGenericSummary
                    ? `Completed medley${trackInfo?.durationLabel ? ` · ${trackInfo.durationLabel}` : ""}`
                    : rawSummary;
                const isLongSummary = !trackInfo?.trackSummary && primaryTitle.length > 180;
                const isExpanded = Boolean(expandedIds[entry.id]);
                const isActivePlayer = playingEntryId === entry.id;
                const isThisPlaying = isActivePlayer && isAudioPlaying;

                return (
                  <article
                    key={entry.id}
                    className={`rounded-2xl border bg-[var(--surface-panel)] p-4 transition sm:p-5 ${
                      isActivePlayer
                        ? "border-[var(--signal-creative)]/45"
                        : "border-white/8"
                    }`}
                  >
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                      <button
                        type="button"
                        onClick={() => onLoadSession(entry)}
                        aria-label={`Load session from ${formatDate(entry.completedAt)}`}
                        className="min-w-0 flex-1 rounded-xl text-left"
                      >
                        <div className="flex flex-wrap items-center gap-2.5">
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${toneClasses[status.tone]}`}
                          >
                            <StatusIcon aria-hidden="true" className="h-3.5 w-3.5" />
                            {status.label}
                          </span>
                          <time
                            dateTime={entry.completedAt}
                            className="font-mono text-xs text-[var(--text-muted)]"
                          >
                            {formatDate(entry.completedAt)}
                          </time>
                        </div>
                        <p
                          className={`mt-2.5 text-sm font-medium leading-6 text-[var(--text-primary)] ${
                            isLongSummary && !isExpanded ? "line-clamp-2" : ""
                          }`}
                        >
                          {primaryTitle}
                        </p>
                        <p className="mt-1 text-xs leading-5 text-[var(--text-muted)]">
                          {status.detail}
                        </p>
                      </button>
                      <div className="flex shrink-0 items-center gap-2">
                        {isLongSummary && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedIds((prev) => ({
                                ...prev,
                                [entry.id]: !prev[entry.id],
                              }))
                            }
                            className="compact-control rounded-lg border border-white/10 px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:text-white"
                          >
                            {isExpanded ? "Less" : "More"}
                          </button>
                        )}
                        {canDownload && (
                          <button
                            type="button"
                            onClick={() => togglePlayEntry(entry)}
                            aria-label={`${isThisPlaying ? "Pause" : "Play"} medley from ${formatDate(entry.completedAt)}`}
                            title={isThisPlaying ? "Pause medley" : "Play medley inline"}
                            className={`grid h-11 w-11 place-items-center rounded-xl border transition ${
                              isActivePlayer
                                ? "border-[var(--signal-creative)]/60 bg-[var(--signal-creative)]/15 text-[var(--signal-creative)]"
                                : "border-white/12 text-[var(--text-secondary)] hover:border-[var(--signal-creative)]/50 hover:text-[var(--signal-creative)]"
                            }`}
                          >
                            {isThisPlaying ? (
                              <Pause aria-hidden="true" className="h-4 w-4" />
                            ) : (
                              <Play aria-hidden="true" className="ml-0.5 h-4 w-4" />
                            )}
                          </button>
                        )}
                        {canDownload && (
                          <a
                            href={`/api/audio/${encodeURIComponent(entry.id)}/download`}
                            aria-label={`Download MP3 from ${formatDate(entry.completedAt)}`}
                            className="grid h-11 w-11 place-items-center rounded-xl border border-white/12 text-[var(--text-secondary)] hover:border-[var(--signal-verified)]/45 hover:text-[var(--signal-verified)]"
                            title="Download final MP3"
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
                          title="Remove from history list (keeps audio file)"
                        >
                          <Trash2 aria-hidden="true" className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    {isActivePlayer && (
                      <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-white/8 bg-black/30 px-3 py-2">
                        <span className="font-mono text-xs text-[var(--text-secondary)]">
                          {formatDuration(audioCurrentTime)}
                        </span>
                        <input
                          type="range"
                          min={0}
                          max={audioDuration || 1}
                          step={0.5}
                          value={Math.min(audioCurrentTime, audioDuration || 1)}
                          onChange={(event) =>
                            handleSeekAudio(Number.parseFloat(event.target.value))
                          }
                          aria-label={`Seek playback for medley from ${formatDate(entry.completedAt)}`}
                          className="h-1.5 min-w-[140px] flex-1 cursor-pointer accent-[var(--signal-creative)]"
                        />
                        <span className="font-mono text-xs text-[var(--text-muted)]">
                          {audioDuration > 0 ? formatDuration(audioDuration) : "--:--"}
                        </span>
                        {audioErrorId === entry.id && (
                          <span role="alert" className="w-full text-xs text-[var(--signal-danger)]">
                            Audio preview could not be played.
                          </span>
                        )}
                      </div>
                    )}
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
