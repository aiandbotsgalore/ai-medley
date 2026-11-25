import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import {
  AlertCircle,
  Check,
  ChevronDown,
  Clipboard,
  Download,
  Headphones,
  ListMusic,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
  SkipBack,
  SkipForward,
  Sparkles,
  Star,
  ThumbsDown,
  Trash2,
  Volume2,
  VolumeX,
} from "lucide-react";
import type {
  CandidateReviewItem,
  CandidateReviewProjection,
} from "../server/candidateReviewProjection";
import {
  MEDLEY_PREFERENCE_TAGS,
  MEDLEY_PREFERENCE_TAG_LABELS,
  type MedleyPreferenceTag,
} from "../types/medleyPreferences";
import { resolveTrackTitle, type TrackLookupItem } from "../utils/trackTitle";

function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDuration(seconds: number) {
  const rounded = Math.max(0, Math.round(seconds));
  return `${Math.floor(rounded / 60)}:${String(rounded % 60).padStart(2, "0")}`;
}

function formatDraftTimestamp(iso?: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })} · ${date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
}

function CandidateTab({
  candidate,
  active,
  onSelect,
  onKeyDown,
}: {
  key?: string;
  candidate: CandidateReviewItem;
  active: boolean;
  onSelect: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      id={`candidate-tab-${candidate.candidateId}`}
      type="button"
      role="tab"
      aria-selected={active}
      aria-controls="candidate-listening-panel"
      tabIndex={active ? 0 : -1}
      onClick={onSelect}
      onKeyDown={onKeyDown}
      className={`group relative min-h-[72px] flex-1 overflow-hidden border px-4 py-3 text-left transition-all duration-200 focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#52E7F2] focus-visible:ring-offset-2 focus-visible:ring-offset-[#06090B] sm:min-w-[190px] sm:px-5 ${
        active
          ? "border-[#52E7F2]/70 bg-[#0C2025] text-white"
          : "border-white/10 bg-[#0A0E11] text-[#9DA8AC] hover:border-white/25 hover:bg-[#10161A]"
      }`}
    >
      {active && <span className="absolute inset-x-0 top-0 h-0.5 bg-[#52E7F2]" />}
      <span className="flex items-center justify-between gap-3">
        <span>
          <span className="block text-base font-semibold tracking-tight">
            Draft {candidate.draftNumber}
          </span>
          <span className="mt-1 block text-xs text-[#7F8A8E]">
            {formatDuration(candidate.durationSec)}
          </span>
          {candidate.createdAt && (
            <span className="mt-0.5 block text-[11px] text-[#6E797D]">
              {formatDraftTimestamp(candidate.createdAt)}
            </span>
          )}
        </span>
        {candidate.finalized ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300/30 bg-emerald-300/10 px-2.5 py-1 text-[10px] font-semibold text-emerald-200">
            <Check className="h-3 w-3" /> Final
          </span>
        ) : candidate.humanPreferenceDecision === "rejected" ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-rose-300/30 bg-rose-300/10 px-2.5 py-1 text-[10px] font-semibold text-rose-200">
            <ThumbsDown className="h-3 w-3" /> Not my taste
          </span>
        ) : candidate.recommended ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-[#F7B955]/40 bg-[#F7B955]/10 px-2.5 py-1 text-[10px] font-semibold text-[#FFD182]">
            <Star className="h-3 w-3 fill-current" /> Recommended
          </span>
        ) : null}
      </span>
      {!candidate.audioIntegrityVerified && (
        <span className="mt-2 block text-xs text-red-300">Audio unavailable</span>
      )}
    </button>
  );
}

function CopyPathButton({ path, label = "Copy path" }: { path: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const copyPath = async () => {
    try {
      await navigator.clipboard.writeText(path);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1_500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <button
      type="button"
      onClick={copyPath}
      className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-white/15 px-3 text-xs font-medium text-[#B9C1C4] transition hover:border-white/30 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#52E7F2]"
    >
      {copied ? <Check className="h-4 w-4" /> : <Clipboard className="h-4 w-4" />}
      {copied ? "Copied" : label}
    </button>
  );
}

function TransitionPreviewList({
  candidate,
  libraryFiles,
}: {
  candidate: CandidateReviewItem;
  libraryFiles?: TrackLookupItem[];
}) {
  if (!candidate.transitionPreviews.length) return null;
  return (
    <details className="group border-t border-white/10">
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-5 text-sm font-semibold text-[#AAB3B6] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#52E7F2] sm:px-8 [&::-webkit-details-marker]:hidden">
        <span className="flex items-center gap-2">
          <span>
            Transition previews · {candidate.transitionPreviews.length} verified handoff clip{candidate.transitionPreviews.length === 1 ? "" : "s"}
          </span>
        </span>
        <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" />
      </summary>
      <section
        aria-labelledby={`transition-previews-${candidate.candidateId}`}
        className="px-5 pb-6 sm:px-8"
      >
        <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h4
              id={`transition-previews-${candidate.candidateId}`}
              className="text-sm font-semibold text-white"
            >
              Audition Individual Blend Clips
            </h4>
            <p className="mt-1 text-xs leading-5 text-[#7F8A8E]">
              These isolated transition clips were analyzed for seam quality, vocal clashes, and smooth energy progression.
            </p>
          </div>
        </div>
        <div className="mt-4 grid gap-3 lg:grid-cols-2">
          {candidate.transitionPreviews.map((preview) => {
            const fromTitle = resolveTrackTitle(preview.fromTrackId, libraryFiles);
            const toTitle = resolveTrackTitle(preview.toTrackId, libraryFiles);
            const shock = Math.round(preview.quality.spectralShock * 100);
            const shockLabel =
              shock < 15
                ? "Smooth match"
                : shock < 35
                  ? "Moderate contrast"
                  : "Sharp tone shift";
            const vocal =
              preview.quality.vocalCollisionRisk === null
                ? "Unknown"
                : `${Math.round(preview.quality.vocalCollisionRisk * 100)}%`;
            const vocalLabel =
              preview.quality.vocalCollisionRisk === null
                ? ""
                : preview.quality.vocalCollisionRisk === 0
                  ? "Clean handoff"
                  : preview.quality.vocalCollisionRisk < 0.25
                    ? "Low overlap"
                    : "Simultaneous vocals";

            return (
              <article
                key={preview.transitionId}
                className="rounded-xl border border-white/10 bg-black/25 p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-[#52E7F2]/10 px-1.5 py-0.5 text-[11px] font-bold text-[#52E7F2]">
                        Blend {preview.previewNumber}
                      </span>
                      <span className="truncate text-xs font-semibold text-[#E1E8EA]">
                        {fromTitle} ➔ {toTitle}
                      </span>
                    </div>
                    <div className="mt-1 text-xs text-[var(--text-muted)]">
                      {formatDuration(preview.durationSec)} blend
                      {preview.correctionPreset
                        ? ` · ${preview.correctionPreset.replaceAll("_", " ")} correction`
                        : " · original transition"}
                    </div>
                  </div>
                  <span
                    className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                      preview.audioIntegrityVerified
                        ? "border-emerald-300/25 bg-emerald-300/[0.07] text-emerald-200"
                        : "border-red-300/25 bg-red-300/[0.07] text-red-200"
                    }`}
                  >
                    {preview.audioIntegrityVerified ? "Verified clip" : "Unavailable"}
                  </span>
                </div>

                {preview.audioIntegrityVerified ? (
                  <audio
                    controls
                    preload="metadata"
                    src={preview.audioUrl}
                    className="mt-3 h-10 w-full [color-scheme:dark]"
                    aria-label={`Play transition ${preview.previewNumber} from Draft ${candidate.draftNumber}`}
                  />
                ) : (
                  <div role="alert" className="mt-3 text-xs leading-5 text-red-200">
                    {preview.audioProblem}
                  </div>
                )}

                <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg border border-white/[0.06] bg-black/20 p-2.5 text-[11px] sm:grid-cols-4">
                  <div>
                    <span className="block text-[var(--text-muted)]">Tone Shift</span>
                    <span className="font-medium text-[#B4BEC1]">
                      {shock}% <span className="text-[10px] text-[#7F8A8E]">({shockLabel})</span>
                    </span>
                  </div>
                  <div>
                    <span className="block text-[var(--text-muted)]">Vocal Overlap</span>
                    <span className="font-medium text-[#B4BEC1]">
                      {vocal} {vocalLabel && <span className="text-[10px] text-[#7F8A8E]">({vocalLabel})</span>}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[var(--text-muted)]">Peak Level</span>
                    <span className="font-medium text-[#B4BEC1]">
                      {preview.quality.peakDbfs === null
                        ? "Unknown"
                        : `${preview.quality.peakDbfs.toFixed(1)} dBFS`}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[var(--text-muted)]">Silence Gap</span>
                    <span className="font-medium text-[#B4BEC1]">
                      {Math.round(preview.quality.silenceRatio * 100)}%
                    </span>
                  </div>
                </div>

                {preview.quality.warnings.length > 0 ? (
                  <ul className="mt-2.5 space-y-1 border-t border-white/[0.07] pt-2 text-xs leading-5 text-[#D2B986]">
                    {preview.quality.warnings.map((warning) => (
                      <li key={warning}>• {warning}</li>
                    ))}
                  </ul>
                ) : (
                  <div className="mt-2.5 border-t border-white/[0.07] pt-2 text-xs text-emerald-200/80">
                    ✓ Clean seam verified without technical collisions.
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </section>
    </details>
  );
}

function TechnicalDetails({ candidate }: { candidate: CandidateReviewItem }) {
  const notices = [...candidate.technicalIssues, ...candidate.warnings];
  return (
    <details className="group border-t border-white/10">
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 text-sm font-medium text-[#AAB3B6] transition hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#52E7F2] [&::-webkit-details-marker]:hidden">
        <span>Technical & Audit Details</span>
        <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" />
      </summary>
      <div className="space-y-4 pb-5 text-xs text-[#889397]">
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <div className="text-[var(--text-muted)]">File size</div>
            <div className="mt-1 text-[#C8D0D2]">{formatBytes(candidate.sizeBytes)}</div>
          </div>
          <div>
            <div className="text-[var(--text-muted)]">Created</div>
            <div className="mt-1 text-[#C8D0D2]">{formatDraftTimestamp(candidate.createdAt)}</div>
          </div>
          <div>
            <div className="text-[var(--text-muted)]">Review service</div>
            <div className="mt-1 break-words text-[#C8D0D2]">
              {candidate.reviewModel ? `OpenRouter · ${candidate.reviewModel}` : "Not reviewed"}
            </div>
          </div>
        </div>
        {notices.length > 0 && (
          <div>
            <div className="text-[var(--text-muted)]">Notices</div>
            <ul className="mt-2 space-y-1 text-[#C8D0D2]">
              {notices.map((notice) => (
                <li key={notice}>• {notice}</li>
              ))}
            </ul>
          </div>
        )}
        <div className="rounded-lg border border-white/10 bg-black/25 p-3">
          <div className="break-all font-mono text-[11px] leading-relaxed text-[var(--text-muted)]">
            {candidate.outputPath}
          </div>
          <div className="mt-3">
            <CopyPathButton path={candidate.outputPath} />
          </div>
        </div>
      </div>
    </details>
  );
}

// Generate organic waveform heights (64 bars)
const WAVEFORM_HEIGHTS = Array.from({ length: 64 }, (_, i) => {
  const raw =
    32 +
    Math.sin(i * 0.28) * 22 +
    Math.cos(i * 0.55) * 18 +
    Math.sin(i * 1.1) * 12 +
    (i % 3 === 0 ? 8 : -4);
  return Math.min(92, Math.max(18, Math.round(raw)));
});

export default function CandidateReviewPanel({
  projection,
  libraryFiles,
  busy,
  error,
  onRefresh,
  onDiscard,
  onApprove,
  onReject,
}: {
  projection: CandidateReviewProjection;
  libraryFiles?: TrackLookupItem[];
  busy: boolean;
  error: string | null;
  onRefresh: () => void;
  onDiscard?: () => void;
  onApprove: (candidateId: string, tags: MedleyPreferenceTag[]) => void;
  onReject: (candidateId: string, tags: MedleyPreferenceTag[]) => void;
}) {
  const finalizedCandidate = projection.candidates.find((candidate) => candidate.finalized);
  const recommendedCandidate = projection.candidates.find(
    (candidate) => candidate.recommended && candidate.audioIntegrityVerified,
  );
  const selectedCandidate = projection.candidates.find(
    (candidate) => candidate.candidateId === projection.selectedCandidateId,
  );
  const firstPlayableCandidate = projection.candidates.find(
    (candidate) => candidate.audioIntegrityVerified,
  );
  const preferredCandidateId = (
    finalizedCandidate ??
    recommendedCandidate ??
    (selectedCandidate?.audioIntegrityVerified ? selectedCandidate : null) ??
    firstPlayableCandidate ??
    projection.candidates[0]
  )?.candidateId ?? null;

  const [activeCandidateId, setActiveCandidateId] = useState<string | null>(preferredCandidateId);
  const [preferenceTagsByCandidate, setPreferenceTagsByCandidate] = useState<
    Record<string, MedleyPreferenceTag[]>
  >({});
  const titleRef = useRef<HTMLHeadingElement>(null);

  // Custom Audio Player State
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const waveformRef = useRef<HTMLDivElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [copiedTracklist, setCopiedTracklist] = useState(false);
  const [hoverTime, setHoverTime] = useState<number | null>(null);

  useEffect(() => {
    const activeElement = document.activeElement as HTMLElement | null;
    if (activeElement && activeElement !== document.body && activeElement.isConnected) {
      return;
    }
    const frame = window.requestAnimationFrame(() => titleRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [projection.sessionId]);

  useEffect(() => {
    if (!projection.candidates.some((candidate) => candidate.candidateId === activeCandidateId)) {
      setActiveCandidateId(preferredCandidateId);
    }
  }, [activeCandidateId, preferredCandidateId, projection.candidates]);

  const activeCandidate = useMemo(
    () => projection.candidates.find((candidate) => candidate.candidateId === activeCandidateId) ?? null,
    [activeCandidateId, projection.candidates],
  );

  // Reset player when switching candidates
  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(0);
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    if (activeCandidate?.durationSec) {
      setDuration(activeCandidate.durationSec);
    }
  }, [activeCandidateId, activeCandidate?.durationSec]);

  // Sync audio element events
  const handleTimeUpdate = () => {
    if (audioRef.current) {
      setCurrentTime(audioRef.current.currentTime);
    }
  };

  const handleLoadedMetadata = () => {
    if (audioRef.current) {
      setDuration(audioRef.current.duration || activeCandidate?.durationSec || 0);
    }
  };

  const togglePlay = () => {
    if (!audioRef.current) return;
    if (isPlaying) {
      audioRef.current.pause();
      setIsPlaying(false);
    } else {
      audioRef.current.play().catch((err) => console.error("Play error:", err));
      setIsPlaying(true);
    }
  };

  const toggleMute = () => {
    if (!audioRef.current) return;
    const next = !isMuted;
    audioRef.current.muted = next;
    setIsMuted(next);
  };

  const handleVolumeChange = (newVolume: number) => {
    if (!audioRef.current) return;
    audioRef.current.volume = newVolume;
    setVolume(newVolume);
    if (newVolume === 0) setIsMuted(true);
    else if (isMuted) setIsMuted(false);
  };

  const seekTo = (seconds: number) => {
    const maxDur = duration || activeCandidate?.durationSec || 1;
    const clamped = Math.max(0, Math.min(seconds, maxDur));
    if (audioRef.current) {
      audioRef.current.currentTime = clamped;
    }
    setCurrentTime(clamped);
  };

  // Build the transition timeline markers
  const transitionsList = useMemo(() => {
    if (!activeCandidate) return [];
    if (activeCandidate.resolvedTransitions && activeCandidate.resolvedTransitions.length > 0) {
      return activeCandidate.resolvedTransitions.map((t, idx) => ({
        transitionId: t.transitionId,
        previewNumber: idx + 1,
        fromTrackId: t.fromTrackId,
        toTrackId: t.toTrackId,
        durationUsed: t.durationUsed,
        style: t.style,
        timelineStartSec: t.timelineStartSec,
      }));
    }
    const total = activeCandidate.transitionPreviews.length;
    const dur = activeCandidate.durationSec || 600;
    return activeCandidate.transitionPreviews.map((p, idx) => ({
      transitionId: p.transitionId,
      previewNumber: p.previewNumber,
      fromTrackId: p.fromTrackId,
      toTrackId: p.toTrackId,
      durationUsed: p.durationSec || 4,
      style: "smooth_blend",
      timelineStartSec: Math.round(((idx + 1) / (total + 1)) * dur),
    }));
  }, [activeCandidate]);

  const jumpToBlend = (timelineStartSec: number) => {
    // Jump 2 seconds before blend for smooth context
    const target = Math.max(0, timelineStartSec - 2);
    seekTo(target);
    if (!isPlaying && audioRef.current) {
      audioRef.current.play().catch(() => {});
      setIsPlaying(true);
    }
  };

  const jumpToNextBlend = () => {
    const next = transitionsList.find((t) => t.timelineStartSec > currentTime + 1);
    if (next) {
      jumpToBlend(next.timelineStartSec);
    } else {
      seekTo(0);
    }
  };

  const jumpToPrevBlend = () => {
    const prev = [...transitionsList].reverse().find((t) => t.timelineStartSec < currentTime - 3);
    if (prev) {
      jumpToBlend(prev.timelineStartSec);
    } else {
      seekTo(0);
    }
  };

  const jumpToSeam = (timeSec: number) => {
    const target = Math.max(0, timeSec - 5);
    seekTo(target);
    if (!isPlaying && audioRef.current) {
      audioRef.current.play().catch(() => {});
      setIsPlaying(true);
    }
  };

  const handleWaveformClick = (e: MouseEvent<HTMLDivElement>) => {
    if (!waveformRef.current) return;
    const rect = waveformRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const targetTime = ratio * (duration || activeCandidate?.durationSec || 1);
    seekTo(targetTime);
  };

  const handleWaveformMouseMove = (e: MouseEvent<HTMLDivElement>) => {
    if (!waveformRef.current) return;
    const rect = waveformRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    setHoverTime(ratio * (duration || activeCandidate?.durationSec || 1));
  };

  const handleCopyTracklist = async () => {
    if (!activeCandidate) return;
    const lines: string[] = [];
    lines.push(`AI Medley - Draft ${activeCandidate.draftNumber} (${formatDuration(activeCandidate.durationSec)})`);
    lines.push("----------------------------------------");
    if (transitionsList.length > 0) {
      const firstTitle = resolveTrackTitle(transitionsList[0].fromTrackId, libraryFiles);
      lines.push(`00:00 - ${firstTitle}`);
      for (let i = 0; i < transitionsList.length; i++) {
        const t = transitionsList[i];
        const nextTitle = resolveTrackTitle(t.toTrackId, libraryFiles);
        lines.push(`${formatDuration(t.timelineStartSec)} - ${nextTitle}`);
      }
    } else {
      lines.push(`00:00 - Mix Track 1`);
    }
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setCopiedTracklist(true);
      setTimeout(() => setCopiedTracklist(false), 2500);
    } catch (err) {
      console.error("Failed to copy tracklist", err);
    }
  };

  const canApprove = Boolean(
    activeCandidate?.actions.includes("approve_candidate") ||
    activeCandidate?.actions.includes("resume_finalization"),
  );
  const canReject = Boolean(activeCandidate?.actions.includes("reject_candidate"));
  const canSubmitNewPreference = Boolean(
    activeCandidate?.preferenceFeedbackAvailable &&
      (activeCandidate.actions.includes("approve_candidate") || canReject),
  );
  const activePreferenceTags = activeCandidate
    ? preferenceTagsByCandidate[activeCandidate.candidateId] ?? []
    : [];

  const togglePreferenceTag = (tag: MedleyPreferenceTag) => {
    if (!activeCandidate) return;
    setPreferenceTagsByCandidate((current) => {
      const selected = current[activeCandidate.candidateId] ?? [];
      return {
        ...current,
        [activeCandidate.candidateId]: selected.includes(tag)
          ? selected.filter((item) => item !== tag)
          : [...selected, tag],
      };
    });
  };

  const isFinalized = Boolean(projection.final?.integrityVerified);
  const counterLabel = isFinalized
    ? `${projection.candidateCount} draft${projection.candidateCount === 1 ? "" : "s"} preserved`
    : `${projection.candidateCount} draft${projection.candidateCount === 1 ? "" : "s"} ready · Up to ${projection.maximumCandidates} options`;

  const totalEffectiveDuration = duration || activeCandidate?.durationSec || 1;
  const progressRatio = Math.max(0, Math.min(1, currentTime / totalEffectiveDuration));

  return (
    <section
      aria-labelledby="candidate-review-title"
      className="relative h-full overflow-y-auto bg-[#06090B] text-[#EEF3F4] custom-scrollbar"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[420px] opacity-70"
        style={{
          background:
            "radial-gradient(circle at 50% -15%, rgba(30, 151, 166, 0.18), transparent 55%), linear-gradient(180deg, rgba(9, 19, 23, 0.75), transparent)",
        }}
      />

      <div className="relative mx-auto w-full max-w-7xl px-4 pb-16 pt-8 sm:px-6 md:pt-12 lg:px-10">
        <header className="mx-auto max-w-4xl text-center">
          <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-[#52E7F2]/20 bg-[#52E7F2]/[0.06] px-3.5 py-1.5 text-xs font-medium text-[#8DEBF1]">
            <Headphones className="h-3.5 w-3.5" />
            {counterLabel}
          </div>
          <h2
            ref={titleRef}
            id="candidate-review-title"
            tabIndex={-1}
            className="text-balance text-3xl font-semibold tracking-[-0.035em] text-white sm:text-4xl md:text-5xl"
          >
            {projection.title}
          </h2>
          <p className="mx-auto mt-4 max-w-2xl text-base leading-7 text-[#98A4A8] sm:text-lg">
            {projection.message}
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={onRefresh}
              disabled={busy}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-4 text-xs font-medium text-[#98A4A8] transition hover:bg-white/[0.08] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#52E7F2] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
              {projection.status === "finalizing"
                ? "Refresh verification status"
                : "Refresh status"}
            </button>
          </div>
        </header>

        {!isFinalized && recommendedCandidate && (
          <div
            role="note"
            className="mx-auto mt-6 flex max-w-4xl items-start gap-3 rounded-xl border border-[#F7B955]/25 bg-[#F7B955]/[0.055] p-4 text-sm text-[#DCC89F]"
          >
            <Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-[#F7B955]" />
            <div>
              <strong className="text-[#F9DFAB]">
                AI Recommendation: Draft {recommendedCandidate.draftNumber}
              </strong>
              <p className="mt-1 text-xs leading-5">
                This draft scored best for harmonic progression and beat stability. It is listening guidance only—final audio is only rendered when you click <em>Use as Final</em>.
              </p>
            </div>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mx-auto mt-6 flex max-w-4xl gap-3 rounded-xl border border-red-300/25 bg-red-300/[0.07] p-4 text-sm text-red-100"
          >
            <AlertCircle className="h-5 w-5 shrink-0 text-red-300" />
            <span>{error}</span>
          </div>
        )}

        {isFinalized && projection.final && (
          <section
            aria-labelledby="verified-final-title"
            className="mx-auto mt-8 max-w-5xl overflow-hidden rounded-2xl border border-emerald-300/25 bg-[#0A1513] shadow-2xl shadow-black/30"
          >
            <div className="flex flex-col gap-5 p-5 sm:p-6 lg:flex-row lg:items-center">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-emerald-300 text-[#07120F]">
                <Check className="h-6 w-6" strokeWidth={2.5} />
              </div>
              <div className="min-w-0 flex-1">
                <h3 id="verified-final-title" className="text-lg font-semibold text-white">
                  Verified Final Medley MP3
                </h3>
                <p className="mt-1 text-sm text-[#90A19D]">
                  Finalized{" "}
                  {projection.final.finalizedAt
                    ? new Date(projection.final.finalizedAt).toLocaleString()
                    : "successfully"}
                  . The final output matches your chosen draft bit-for-bit.
                </p>
                <audio
                  controls
                  preload="metadata"
                  src={projection.final.audioUrl}
                  className="mt-4 h-11 w-full [color-scheme:dark]"
                  aria-label="Play verified final medley"
                />
              </div>
              <a
                href={projection.final.downloadUrl}
                download
                className="inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl bg-emerald-300 px-6 text-sm font-bold text-[#07120F] transition hover:bg-emerald-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-200"
              >
                <Download className="h-4 w-4" /> Download Final MP3
              </a>
            </div>
            <details className="group border-t border-white/10 px-5 sm:px-6">
              <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between text-sm text-[#83908D] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-300 [&::-webkit-details-marker]:hidden">
                <span>Final file details</span>
                <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" />
              </summary>
              <div className="pb-5">
                <div className="break-all rounded-lg border border-white/10 bg-black/20 p-3 font-mono text-[11px] leading-relaxed text-[#778481]">
                  {projection.final.outputPath}
                </div>
                <div className="mt-3">
                  <CopyPathButton path={projection.final.outputPath} label="Copy final path" />
                </div>
              </div>
            </details>
          </section>
        )}

        {projection.candidates.length > 0 ? (
          <div className="mx-auto mt-8 max-w-6xl">
            {/* Draft Tabs */}
            <div
              role="tablist"
              aria-label="Medley drafts"
              className="flex overflow-x-auto rounded-t-2xl [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
              {projection.candidates.map((candidate, index) => (
                <CandidateTab
                  key={candidate.candidateId}
                  candidate={candidate}
                  active={candidate.candidateId === activeCandidateId}
                  onSelect={() => setActiveCandidateId(candidate.candidateId)}
                  onKeyDown={(event) => {
                    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
                    event.preventDefault();
                    const lastIndex = projection.candidates.length - 1;
                    const nextIndex =
                      event.key === "Home"
                        ? 0
                        : event.key === "End"
                          ? lastIndex
                          : event.key === "ArrowLeft"
                            ? (index - 1 + projection.candidates.length) % projection.candidates.length
                            : (index + 1) % projection.candidates.length;
                    const nextCandidate = projection.candidates[nextIndex];
                    setActiveCandidateId(nextCandidate.candidateId);
                    requestAnimationFrame(() => {
                      document.getElementById(`candidate-tab-${nextCandidate.candidateId}`)?.focus();
                    });
                  }}
                />
              ))}
            </div>

            {activeCandidate && (
              <article
                id="candidate-listening-panel"
                role="tabpanel"
                aria-labelledby={`candidate-tab-${activeCandidate.candidateId}`}
                className="overflow-hidden rounded-b-2xl border border-t-0 border-white/10 bg-[#0A0F12] shadow-[0_30px_80px_rgba(0,0,0,0.35)]"
              >
                {/* Main Player Section */}
                <div className="relative overflow-hidden px-5 py-7 sm:px-8 sm:py-9">
                  <div
                    aria-hidden="true"
                    className="absolute inset-0 opacity-25"
                    style={{
                      background:
                        "linear-gradient(110deg, transparent 10%, rgba(82,231,242,0.13) 52%, rgba(247,185,85,0.08) 75%, transparent 100%)",
                    }}
                  />

                  {/* Header info */}
                  <div className="relative flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-2xl font-bold tracking-tight text-white">
                          Draft {activeCandidate.draftNumber}
                        </h3>
                        {activeCandidate.humanPreferenceDecision === "selected" && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-[var(--signal-verified)]/35 bg-[var(--signal-verified)]/10 px-2.5 py-1 text-xs font-medium text-[var(--signal-verified)]">
                            <Check className="h-3.5 w-3.5" /> Chosen as final
                          </span>
                        )}
                        {activeCandidate.recommended && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-[#F7B955]/35 bg-[#F7B955]/10 px-2.5 py-1 text-xs font-medium text-[#FFD182]">
                            <Star className="h-3.5 w-3.5 fill-current" /> AI Recommended
                          </span>
                        )}
                      </div>
                      <p className="mt-1.5 text-xs text-[#7F8A8E]">
                        Total length: {formatDuration(activeCandidate.durationSec)} ·{" "}
                        {activeCandidate.technicallyValid ? "Technically verified" : "Needs attention"}
                        {activeCandidate.createdAt && (
                          <>
                            {" · Generated "}
                            <span className="text-[#B9C4C7]">
                              {formatDraftTimestamp(activeCandidate.createdAt)}
                            </span>
                          </>
                        )}
                      </p>
                    </div>

                    {/* Transition quick-nav buttons */}
                    {transitionsList.length > 0 && (
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-medium text-[#7F8A8E]">Jump to blend:</span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={jumpToPrevBlend}
                            title="Previous Blend"
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 text-xs font-semibold text-[#8DEBF1] transition hover:bg-white/[0.1] hover:text-white"
                          >
                            <SkipBack className="h-3.5 w-3.5" /> Prev
                          </button>
                          <button
                            type="button"
                            onClick={jumpToNextBlend}
                            title="Next Blend"
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 text-xs font-semibold text-[#8DEBF1] transition hover:bg-white/[0.1] hover:text-white"
                          >
                            Next <SkipForward className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Interactive Waveform / Timeline Player */}
                  <div className="relative mt-6">
                    <div
                      ref={waveformRef}
                      onClick={handleWaveformClick}
                      onMouseMove={handleWaveformMouseMove}
                      onMouseLeave={() => setHoverTime(null)}
                      className="group relative flex h-20 cursor-pointer select-none items-center gap-1 overflow-hidden rounded-xl border border-white/10 bg-black/40 px-3 transition hover:border-white/20"
                    >
                      {/* Waveform bars */}
                      {WAVEFORM_HEIGHTS.map((height, index) => {
                        const barRatio = index / WAVEFORM_HEIGHTS.length;
                        const isPlayed = barRatio <= progressRatio;
                        return (
                          <span
                            key={`${activeCandidate.candidateId}-${index}`}
                            className={`min-w-[2px] flex-1 rounded-full transition-colors duration-150 ${
                              isPlayed
                                ? "bg-[#52E7F2] shadow-[0_0_8px_rgba(82,231,242,0.45)]"
                                : "bg-white/20 group-hover:bg-white/30"
                            }`}
                            style={{ height: `${height}%` }}
                          />
                        );
                      })}

                      {/* Transition Flags pinned to timeline */}
                      {transitionsList.map((t) => {
                        const markerLeft = Math.min(
                          96,
                          Math.max(4, (t.timelineStartSec / totalEffectiveDuration) * 100),
                        );
                        const fromTitle = resolveTrackTitle(t.fromTrackId, libraryFiles);
                        const toTitle = resolveTrackTitle(t.toTrackId, libraryFiles);
                        return (
                          <button
                            key={t.transitionId}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              jumpToBlend(t.timelineStartSec);
                            }}
                            style={{ left: `${markerLeft}%` }}
                            className="group/flag absolute inset-y-0 z-20 flex -translate-x-1/2 flex-col items-center justify-between py-1 focus:outline-none"
                            title={`Blend ${t.previewNumber}: ${fromTitle} ➔ ${toTitle} at ${formatDuration(t.timelineStartSec)}`}
                          >
                            <span className="flex items-center gap-0.5 rounded bg-[#F7B955] px-1.5 py-0.5 text-[10px] font-bold text-black shadow-md transition group-hover/flag:scale-110 group-hover/flag:bg-[#FFD182]">
                              T{t.previewNumber}
                            </span>
                            <span className="h-full w-0.5 bg-[#F7B955]/40 transition group-hover/flag:bg-[#F7B955]" />
                          </button>
                        );
                      })}

                      {/* Playhead Indicator */}
                      <div
                        style={{ left: `${progressRatio * 100}%` }}
                        className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow-[0_0_10px_white]"
                      />

                      {/* Hover Tooltip */}
                      {hoverTime !== null && (
                        <div
                          style={{
                            left: `${(hoverTime / totalEffectiveDuration) * 100}%`,
                          }}
                          className="pointer-events-none absolute top-1 z-30 -translate-x-1/2 rounded bg-[#0A1619] border border-[#52E7F2]/40 px-2 py-0.5 text-[10px] font-semibold text-[#8DEBF1] shadow-lg"
                        >
                          {formatDuration(hoverTime)}
                        </div>
                      )}
                    </div>

                    {/* Timeline Controls Bar */}
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={togglePlay}
                          disabled={!activeCandidate.audioIntegrityVerified}
                          className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#52E7F2] text-[#041215] shadow-[0_4px_16px_rgba(82,231,242,0.3)] transition hover:scale-105 hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#52E7F2] disabled:opacity-40"
                          aria-label={isPlaying ? "Pause" : "Play"}
                        >
                          {isPlaying ? (
                            <Pause className="h-5 w-5 fill-current" />
                          ) : (
                            <Play className="ml-0.5 h-5 w-5 fill-current" />
                          )}
                        </button>

                        <div className="font-mono text-sm font-semibold tracking-wide text-white">
                          <span>{formatDuration(currentTime)}</span>
                          <span className="text-[#677579]"> / </span>
                          <span className="text-[#9BA7AA]">{formatDuration(totalEffectiveDuration)}</span>
                        </div>
                      </div>

                      {/* Volume & Blend scrubbing */}
                      <div className="flex items-center gap-4">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={toggleMute}
                            className="text-[#8B989B] transition hover:text-white"
                            aria-label={isMuted ? "Unmute" : "Mute"}
                          >
                            {isMuted || volume === 0 ? (
                              <VolumeX className="h-4 w-4" />
                            ) : (
                              <Volume2 className="h-4 w-4" />
                            )}
                          </button>
                          <input
                            type="range"
                            min={0}
                            max={1}
                            step={0.05}
                            value={isMuted ? 0 : volume}
                            onChange={(e) => handleVolumeChange(Number.parseFloat(e.target.value))}
                            className="h-1.5 w-20 cursor-pointer accent-[#52E7F2]"
                            aria-label="Volume"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Hidden Native Audio Element powering the player */}
                    {activeCandidate.audioIntegrityVerified ? (
                      <audio
                        ref={audioRef}
                        key={activeCandidate.audioUrl}
                        preload="metadata"
                        src={activeCandidate.audioUrl}
                        onTimeUpdate={handleTimeUpdate}
                        onLoadedMetadata={handleLoadedMetadata}
                        onEnded={() => setIsPlaying(false)}
                        className="hidden"
                      />
                    ) : (
                      <div
                        role="alert"
                        className="mt-4 flex gap-3 rounded-xl border border-red-300/25 bg-red-300/[0.07] p-4 text-sm text-red-100"
                      >
                        <AlertCircle className="h-5 w-5 shrink-0 text-red-300" />
                        <span>This draft cannot be played: {activeCandidate.audioProblem}</span>
                      </div>
                    )}
                  </div>

                  {/* Primary Decision Action Bar on Player Deck */}
                  {!isFinalized && (
                    <div className="mt-7 flex flex-wrap items-center justify-between gap-4 border-t border-white/10 pt-6">
                      <div className="flex flex-wrap items-center gap-3">
                        {canApprove && (
                          <button
                            type="button"
                            disabled={
                              busy ||
                              !activeCandidate.technicallyValid ||
                              !activeCandidate.audioIntegrityVerified
                            }
                            onClick={() => onApprove(activeCandidate.candidateId, activePreferenceTags)}
                            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#29C8D5] to-[#63EAF2] px-6 text-sm font-bold text-[#031012] shadow-[0_12px_32px_rgba(41,200,213,0.22)] transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8DF3F8] disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            <Star className="h-4 w-4 fill-current" />
                            {activeCandidate.actions.includes("resume_finalization")
                              ? "Resume Final Creation"
                              : `★ Use Draft ${activeCandidate.draftNumber} as Final`}
                          </button>
                        )}
                        {canReject && (
                          <button
                            type="button"
                            disabled={busy || !activeCandidate.audioIntegrityVerified}
                            onClick={() => onReject(activeCandidate.candidateId, activePreferenceTags)}
                            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-rose-300/30 bg-rose-300/[0.08] px-4 text-xs font-semibold text-rose-200 transition hover:bg-rose-300/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-200 disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            <ThumbsDown className="h-4 w-4" />
                            Not My Taste
                          </button>
                        )}
                      </div>

                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={handleCopyTracklist}
                          className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/15 bg-white/[0.04] px-4 text-xs font-medium text-[#C8D0D2] transition hover:border-white/30 hover:bg-white/[0.08] hover:text-white"
                        >
                          {copiedTracklist ? (
                            <>
                              <Check className="h-4 w-4 text-emerald-400" />
                              <span className="font-semibold text-emerald-300">Tracklist Copied!</span>
                            </>
                          ) : (
                            <>
                              <ListMusic className="h-4 w-4 text-[#52E7F2]" />
                              <span>Copy Tracklist & Timestamps</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  )}

                  {activeCandidate.journeyMap && activeCandidate.journeyMap.seams.length > 0 && (
                    <div className="mt-5 rounded-xl border border-white/10 bg-[#0A0E11]/80 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold uppercase tracking-wider text-[#52E7F2]">
                          Visual Journey Map · {activeCandidate.journeyMap.seams.length} Seam{activeCandidate.journeyMap.seams.length === 1 ? "" : "s"}
                        </span>
                        <span className="text-xs text-[#7F8A8E]">
                          Audition any seam from 5s before handoff
                        </span>
                      </div>

                      {/* Timeline bar with seam markers */}
                      <div className="relative mt-3 h-2.5 w-full overflow-hidden rounded-full bg-white/10">
                        <div className="absolute inset-0 bg-gradient-to-r from-[#52E7F2]/40 via-[#F7B955]/40 to-emerald-400/40" />
                        {activeCandidate.journeyMap.seams.map((seam) => {
                          const percent = Math.min(
                            100,
                            Math.max(0, (seam.timeSec / (activeCandidate.durationSec || 1)) * 100),
                          );
                          return (
                            <div
                              key={`marker-${seam.transitionId}`}
                              className="absolute top-0 bottom-0 w-1 -translate-x-1/2 bg-[#52E7F2] shadow-[0_0_6px_#52E7F2]"
                              style={{ left: `${percent}%` }}
                              title={`Seam ${seam.seamIndex}: ${formatDuration(seam.timeSec)}`}
                            />
                          );
                        })}
                      </div>

                      {/* Seam Jump Audition Buttons */}
                      <div className="mt-3 flex flex-wrap gap-2">
                        {activeCandidate.journeyMap.seams.map((seam) => (
                          <button
                            key={`jump-${seam.transitionId}`}
                            type="button"
                            onClick={() => jumpToSeam(seam.timeSec)}
                            className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-white/15 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-[#C8D1D4] transition hover:border-[#52E7F2]/60 hover:bg-[#52E7F2]/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#52E7F2]"
                            aria-label={`Audition seam ${seam.seamIndex} between ${seam.fromTrackId} and ${seam.toTrackId} starting at ${formatDuration(Math.max(0, seam.timeSec - 5))}`}
                          >
                            <Headphones className="h-3.5 w-3.5 text-[#52E7F2]" />
                            <span className="font-semibold text-white">
                              Seam {seam.seamIndex}
                            </span>
                            <span className="text-[#7F8A8E]">
                              ({formatDuration(seam.timeSec)})
                            </span>
                            <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-[#AAB4B7]">
                              {seam.style.replaceAll("_", " ")}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Transition Previews Accordion */}
                <TransitionPreviewList candidate={activeCandidate} libraryFiles={libraryFiles} />

                {/* About This Draft & What Changed */}
                <div className="grid border-t border-white/10 lg:grid-cols-[1.25fr_0.75fr]">
                  <section className="border-b border-white/10 p-5 sm:p-7 lg:border-b-0 lg:border-r">
                    <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-[#65DDE6]">
                      {activeCandidate.recommended ? (
                        <Sparkles className="h-4 w-4" />
                      ) : (
                        <ShieldCheck className="h-4 w-4" />
                      )}
                      {activeCandidate.recommended
                        ? `Why Draft ${activeCandidate.draftNumber} is recommended`
                        : "About this draft"}
                    </div>
                    <p className="mt-3 max-w-2xl text-base leading-7 text-[#D4DBDD]">
                      {activeCandidate.reviewSummary}
                    </p>
                    <div className="mt-5">
                      <div className="text-xs font-medium text-[#778287]">What changed</div>
                      <ul className="mt-2 space-y-2 text-sm leading-6 text-[#AAB4B7]">
                        {activeCandidate.planChanges.map((change) => (
                          <li key={`${change.transitionId}-${change.summary}`} className="flex gap-2">
                            <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#52E7F2]" />
                            <span>
                              {change.transitionId === "initial" || change.transitionId === "none"
                                ? ""
                                : `${change.transitionId}: `}
                              {change.summary}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </section>

                  <aside className="p-5 sm:p-7">
                    <div className="text-xs font-semibold uppercase tracking-[0.16em] text-[#F7B955]">
                      Producer Listening Notes
                    </div>
                    {activeCandidate.transitionConcerns.length > 0 ? (
                      <ul className="mt-3 space-y-3">
                        {activeCandidate.transitionConcerns.map((concern) => (
                          <li
                            key={concern.transitionId}
                            className="rounded-xl border border-[#F7B955]/15 bg-[#F7B955]/[0.05] p-3 text-sm leading-6 text-[#D9C7A6]"
                          >
                            {concern.issue}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <div className="mt-3 space-y-3 text-sm text-[#9BA6A9]">
                        <div className="flex items-center gap-3">
                          <Check className="h-4 w-4 text-emerald-300" /> Song balance & level matching
                        </div>
                        <div className="flex items-center gap-3">
                          <Check className="h-4 w-4 text-emerald-300" /> Clean transition handoffs
                        </div>
                        <div className="flex items-center gap-3">
                          <Check className="h-4 w-4 text-emerald-300" /> Consistent energy momentum
                        </div>
                      </div>
                    )}
                  </aside>
                </div>

                {/* Technical Details Accordion */}
                <div className="border-t border-white/10 px-5 sm:px-7">
                  <TechnicalDetails candidate={activeCandidate} />
                </div>
              </article>
            )}

            {/* Bottom Decision & Discard Card */}
            {activeCandidate && !isFinalized && (
              <div className="mt-5 rounded-2xl border border-white/10 bg-[#0A0F12] p-4 sm:p-5">
                {canSubmitNewPreference && (
                  <details className="group border-b border-white/10 pb-4">
                    <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-xs font-semibold text-[#8DEBF1] hover:text-white [&::-webkit-details-marker]:hidden">
                      <span>Tell the app about your taste (optional)</span>
                      <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" />
                    </summary>
                    <p className="mt-2 text-xs leading-5 text-[#7F8A8E]">
                      Choose what influenced your decision. Only your explicit button choice teaches the app;
                      playback and AI recommendations never do.
                    </p>
                    <div
                      className="mt-3 flex flex-wrap gap-2"
                      role="group"
                      aria-label={`Taste reasons for Draft ${activeCandidate.draftNumber}`}
                    >
                      {MEDLEY_PREFERENCE_TAGS.map((tag) => {
                        const pressed = activePreferenceTags.includes(tag);
                        return (
                          <button
                            key={tag}
                            type="button"
                            aria-pressed={pressed}
                            onClick={() => togglePreferenceTag(tag)}
                            className={`min-h-11 rounded-full border px-3 text-xs transition ${
                              pressed
                                ? "border-[#52E7F2]/70 bg-[#52E7F2]/10 text-[#B6F7FA]"
                                : "border-white/10 bg-black/20 text-[#8D989C] hover:border-white/25 hover:text-white"
                            }`}
                          >
                            {MEDLEY_PREFERENCE_TAG_LABELS[tag]}
                          </button>
                        );
                      })}
                    </div>
                  </details>
                )}

                <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-white">
                      Listening to Draft {activeCandidate.draftNumber}
                    </div>
                    <div className="mt-1 text-xs text-[#7F8A8E]">
                      {activeCandidate.humanPreferenceDecision === "rejected"
                        ? "You marked this as not your taste. It remains preserved and you can still choose it."
                        : canApprove
                          ? "Clicking Use Draft creates the final MP3 from this exact version."
                          : "This version is preserved."}
                    </div>
                  </div>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    {canReject && (
                      <button
                        type="button"
                        disabled={busy || !activeCandidate.audioIntegrityVerified}
                        onClick={() => onReject(activeCandidate.candidateId, activePreferenceTags)}
                        className="inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl border border-rose-300/30 bg-rose-300/[0.06] px-5 text-sm font-semibold text-rose-100 transition hover:bg-rose-300/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-200 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        <ThumbsDown className="h-4 w-4" />
                        Not My Taste
                      </button>
                    )}
                    {canApprove && (
                      <button
                        type="button"
                        disabled={
                          busy ||
                          !activeCandidate.technicallyValid ||
                          !activeCandidate.audioIntegrityVerified
                        }
                        onClick={() => onApprove(activeCandidate.candidateId, activePreferenceTags)}
                        className="inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#29C8D5] to-[#63EAF2] px-6 text-sm font-bold text-[#031012] shadow-[0_12px_32px_rgba(41,200,213,0.18)] transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8DF3F8] disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        <Star className="h-4 w-4 fill-current" />
                        {activeCandidate.actions.includes("resume_finalization")
                          ? "Resume Final Creation"
                          : `Use Draft ${activeCandidate.draftNumber} as Final`}
                      </button>
                    )}
                  </div>
                </div>

                {onDiscard && (
                  <div className="mt-4 flex flex-col gap-3 border-t border-white/10 pt-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="text-xs text-[#8D989C]">
                      Want to start completely fresh? Discard all drafts in this session.
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={onDiscard}
                      className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl border border-red-500/40 bg-red-500/10 px-4 text-xs font-semibold text-red-200 transition hover:border-red-400/60 hover:bg-red-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-300 disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <Trash2 className="h-4 w-4" />
                      Discard All Drafts
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <div
            role="status"
            className="mx-auto mt-8 max-w-3xl rounded-2xl border border-white/10 bg-[#0A0F12] p-8 text-center"
          >
            <AlertCircle className="mx-auto h-7 w-7 text-[#F7B955]" />
            <h3 className="mt-4 text-lg font-semibold text-white">No draft is ready yet</h3>
            <p className="mt-2 text-sm leading-6 text-[#8D989C]">
              Nothing has been rendered yet, so there is currently nothing to play or finalize.
            </p>
            {onDiscard && (
              <button
                type="button"
                disabled={busy}
                onClick={onDiscard}
                className="mt-5 inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-red-500/40 bg-red-500/10 px-4 text-xs font-semibold text-red-200 transition hover:border-red-400/60 hover:bg-red-500/20"
              >
                <Trash2 className="h-4 w-4" />
                Discard Trial Run & Start Over
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
