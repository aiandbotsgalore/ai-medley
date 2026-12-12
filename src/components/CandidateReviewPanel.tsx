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
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronDown,
  Clipboard,
  Download,
  FastForward,
  GripVertical,
  Headphones,
  ListMusic,
  Music2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SkipBack,
  SkipForward,
  Sparkles,
  Square,
  Star,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  TrendingUp,
  Volume2,
  VolumeX,
  Wrench,
  X,
} from "lucide-react";
import type { z } from "zod";
import type { CorrectionPresetSchema } from "../types/specialistWorkflow";
import {
  classifySeamHealth,
  MEDLEY_QUALITY_THRESHOLDS,
} from "../shared/qualityThresholds";
import type {
  CandidateReviewItem,
  CandidateReviewProjection,
} from "../server/candidateReviewProjection";
import {
  MEDLEY_PREFERENCE_TAGS,
  MEDLEY_PREFERENCE_TAG_LABELS,
  type MedleyPreferenceTag,
} from "../types/medleyPreferences";
import {
  getCleanTitle,
  humanizeInternalText,
  humanizeTransitionStyle,
  resolveTrackTitle,
  type TrackLookupItem,
} from "../utils/trackTitle";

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

type CamelotCode = { num: number; letter: "A" | "B" };

const CAMELOT_MAJOR: Record<string, number> = {
  B: 1,
  CB: 1,
  "F#": 2,
  GB: 2,
  "C#": 3,
  DB: 3,
  "G#": 4,
  AB: 4,
  "D#": 5,
  EB: 5,
  "A#": 6,
  BB: 6,
  F: 7,
  C: 8,
  G: 9,
  D: 10,
  A: 11,
  E: 12,
};

const CAMELOT_MINOR: Record<string, number> = {
  "G#": 1,
  AB: 1,
  "D#": 2,
  EB: 2,
  "A#": 3,
  BB: 3,
  F: 4,
  C: 5,
  G: 6,
  D: 7,
  A: 8,
  E: 9,
  B: 10,
  CB: 10,
  "F#": 11,
  GB: 11,
  "C#": 12,
  DB: 12,
};

function parseCamelotKey(raw: string | null | undefined): CamelotCode | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim().toUpperCase();
  const direct = trimmed.match(/^([1-9]|1[0-2])([AB])$/);
  if (direct) {
    return { num: Number(direct[1]), letter: direct[2] as "A" | "B" };
  }
  const match = trimmed.match(
    /^([A-G][#B]?)\s*(MAJOR|MAJ|MINOR|MIN|M)?$/,
  );
  if (!match) return null;
  const root = match[1];
  const scale = match[2] ?? "MAJOR";
  const isMinor = scale === "MINOR" || scale === "MIN" || scale === "M";
  const num = isMinor ? CAMELOT_MINOR[root] : CAMELOT_MAJOR[root];
  if (!num) return null;
  return { num, letter: isMinor ? "A" : "B" };
}

function camelotDistance(a: CamelotCode, b: CamelotCode): number {
  const diff = Math.abs(a.num - b.num);
  const wheelSteps = Math.min(diff, 12 - diff);
  const modePenalty = a.letter === b.letter ? 0 : 1;
  return wheelSteps + modePenalty;
}

type TrackSortProfile = {
  id: string;
  originalIndex: number;
  bpm: number | null;
  avgEnergy: number | null;
  camelot: CamelotCode | null;
};

function extractTrackSortProfiles(
  trackIds: string[],
  libraryFiles?: TrackLookupItem[],
): TrackSortProfile[] {
  const byId = new Map<string, TrackLookupItem>();
  for (const file of libraryFiles ?? []) {
    if (file.id) byId.set(file.id, file);
    if (file.fileId) byId.set(file.fileId, file);
  }
  return trackIds.map((id, originalIndex) => {
    const file = byId.get(id);
    const analysis = file?.localAnalysis as
      | {
          estimatedBpm?: number | null;
          energyCurve?: number[];
          localAnalysisV2?: {
            tonal?: { keyEstimate?: string | null };
            rhythm?: { bpm?: number | null };
          };
        }
      | undefined;
    const rawBpm =
      analysis?.estimatedBpm ?? analysis?.localAnalysisV2?.rhythm?.bpm ?? null;
    const bpm =
      typeof rawBpm === "number" && Number.isFinite(rawBpm) && rawBpm > 0
        ? rawBpm
        : null;
    const curve = analysis?.energyCurve;
    let avgEnergy: number | null = null;
    if (Array.isArray(curve) && curve.length > 0) {
      const valid = curve.filter(
        (value): value is number =>
          typeof value === "number" && Number.isFinite(value),
      );
      if (valid.length > 0) {
        avgEnergy = valid.reduce((sum, v) => sum + v, 0) / valid.length;
      }
    }
    const keyEstimate =
      analysis?.localAnalysisV2?.tonal?.keyEstimate ??
      (file as { medleyIntelligence?: { localFacts?: { key?: string } } } | undefined)
        ?.medleyIntelligence?.localFacts?.key ??
      null;
    return {
      id,
      originalIndex,
      bpm,
      avgEnergy,
      camelot: parseCamelotKey(keyEstimate),
    };
  });
}

function energyBuildScore(profile: TrackSortProfile): number {
  const bpmNorm =
    profile.bpm !== null
      ? (Math.min(180, Math.max(60, profile.bpm)) - 60) / 120
      : null;
  if (bpmNorm !== null && profile.avgEnergy !== null) {
    return bpmNorm * 0.65 + profile.avgEnergy * 0.35;
  }
  if (bpmNorm !== null) return bpmNorm;
  if (profile.avgEnergy !== null) return profile.avgEnergy;
  return 0.5;
}

function sortOrderByEnergyBuild(
  trackIds: string[],
  libraryFiles?: TrackLookupItem[],
): string[] {
  const profiles = extractTrackSortProfiles(trackIds, libraryFiles);
  return [...profiles]
    .sort((a, b) => {
      const diff = energyBuildScore(a) - energyBuildScore(b);
      return Math.abs(diff) > 1e-6 ? diff : a.originalIndex - b.originalIndex;
    })
    .map((p) => p.id);
}

function sortOrderByHarmonicFlow(
  trackIds: string[],
  libraryFiles?: TrackLookupItem[],
): string[] {
  const profiles = extractTrackSortProfiles(trackIds, libraryFiles);
  if (profiles.length <= 2) return [...trackIds];

  const hasAnyKey = profiles.some((p) => p.camelot !== null);
  if (!hasAnyKey) {
    return [...profiles]
      .sort((a, b) => {
        const aBpm = a.bpm ?? Number.POSITIVE_INFINITY;
        const bBpm = b.bpm ?? Number.POSITIVE_INFINITY;
        if (aBpm !== bBpm) return aBpm - bBpm;
        return a.originalIndex - b.originalIndex;
      })
      .map((p) => p.id);
  }

  const pairCost = (a: TrackSortProfile, b: TrackSortProfile): number => {
    const bpmDiff =
      a.bpm !== null && b.bpm !== null
        ? Math.min(40, Math.abs(a.bpm - b.bpm)) / 40
        : 0.4;
    if (a.camelot && b.camelot) {
      return camelotDistance(a.camelot, b.camelot) * 10 + bpmDiff * 4;
    }
    return 35 + bpmDiff * 6;
  };

  let bestPath: TrackSortProfile[] = profiles;
  let bestTotalCost = Number.POSITIVE_INFINITY;

  for (let startIdx = 0; startIdx < profiles.length; startIdx++) {
    const remaining = new Set<number>(profiles.map((_, idx) => idx));
    const path: TrackSortProfile[] = [profiles[startIdx]];
    remaining.delete(startIdx);
    let totalCost = 0;

    while (remaining.size > 0) {
      const current = path[path.length - 1];
      let bestNextIdx = -1;
      let bestEdge = Number.POSITIVE_INFINITY;
      for (const candidateIdx of remaining) {
        const edge = pairCost(current, profiles[candidateIdx]);
        if (edge < bestEdge) {
          bestEdge = edge;
          bestNextIdx = candidateIdx;
        }
      }
      if (bestNextIdx === -1) break;
      totalCost += bestEdge;
      path.push(profiles[bestNextIdx]);
      remaining.delete(bestNextIdx);
    }

    if (totalCost < bestTotalCost - 1e-6) {
      bestTotalCost = totalCost;
      bestPath = path;
    }
  }

  return bestPath.map((p) => p.id);
}

function buildWaveformFromCandidate(
  candidate: CandidateReviewItem | null,
  libraryFiles?: TrackLookupItem[],
  barCount = 72,
): number[] {
  const fallback = Array.from({ length: barCount }, (_, i) =>
    Math.round(32 + Math.sin(i * 0.45) * 10 + Math.cos(i * 0.9) * 6),
  );
  if (!candidate || !libraryFiles?.length) return fallback;

  const transitions = candidate.resolvedTransitions ?? [];
  if (transitions.length === 0) return fallback;

  const byId = new Map<string, TrackLookupItem>();
  for (const file of libraryFiles) {
    if (file.id) byId.set(file.id, file);
    if (file.fileId) byId.set(file.fileId, file);
  }

  type Segment = {
    trackId: string;
    trackStartSec: number;
    trackEndSec: number;
    mixStartSec: number;
    mixEndSec: number;
  };
  const segments: Segment[] = [];
  let mixCursor = 0;

  for (let i = 0; i < transitions.length; i++) {
    const curr = transitions[i];
    const trackStartSec = i === 0 ? 0 : transitions[i - 1].actualToEntrySec;
    const trackEndSec = curr.actualFromExitSec;
    const segLen = Math.max(1, trackEndSec - trackStartSec);
    segments.push({
      trackId: curr.fromTrackId,
      trackStartSec,
      trackEndSec,
      mixStartSec: mixCursor,
      mixEndSec: mixCursor + segLen,
    });
    mixCursor = Math.max(0, mixCursor + segLen - curr.durationUsed);
  }

  const last = transitions[transitions.length - 1];
  const remaining = Math.max(1, candidate.durationSec - mixCursor);
  segments.push({
    trackId: last.toTrackId,
    trackStartSec: last.actualToEntrySec,
    trackEndSec: last.actualToEntrySec + remaining,
    mixStartSec: mixCursor,
    mixEndSec: candidate.durationSec,
  });

  const totalDur = Math.max(1, candidate.durationSec);
  const bars: number[] = [];
  let hasRealEnergy = false;

  for (let i = 0; i < barCount; i++) {
    const tSec = ((i + 0.5) / barCount) * totalDur;
    const seg =
      segments.find((s) => tSec >= s.mixStartSec && tSec <= s.mixEndSec) ??
      segments[segments.length - 1];
    const file = byId.get(seg.trackId);
    const analysis = file?.localAnalysis as
      | { duration?: number; energyCurve?: number[] }
      | undefined;
    const curve = analysis?.energyCurve;
    if (Array.isArray(curve) && curve.length > 0) {
      hasRealEnergy = true;
      const trackDur = Math.max(1, analysis?.duration ?? seg.trackEndSec);
      const localRatio =
        (seg.trackStartSec +
          ((tSec - seg.mixStartSec) / Math.max(1, seg.mixEndSec - seg.mixStartSec)) *
            (seg.trackEndSec - seg.trackStartSec)) /
        trackDur;
      const idx = Math.min(
        curve.length - 1,
        Math.max(0, Math.floor(localRatio * curve.length)),
      );
      const maxVal = Math.max(0.01, ...curve);
      const normalized = curve[idx] / maxVal;
      bars.push(Math.min(92, Math.max(14, Math.round(normalized * 84 + 10))));
    } else {
      bars.push(36);
    }
  }

  // Reflect measured long silences on transition previews directly on the bars
  for (const preview of candidate.transitionPreviews) {
    const tInfo = transitions.find((t) => t.transitionId === preview.transitionId);
    if (!tInfo || preview.quality.silenceRatio <= 0.15) continue;
    const centerBar = Math.round((tInfo.timelineStartSec / totalDur) * barCount);
    for (let offset = -1; offset <= 1; offset++) {
      const idx = centerBar + offset;
      if (idx >= 0 && idx < bars.length) {
        bars[idx] = Math.max(10, Math.round(bars[idx] * (1 - preview.quality.silenceRatio)));
      }
    }
  }

  return hasRealEnergy ? bars : fallback;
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
  const overallScore =
    candidate.reviewMetrics?.overallScore != null
      ? Math.round(candidate.reviewMetrics.overallScore)
      : null;
  const smoothness =
    candidate.reviewMetrics?.transitionSmoothness != null
      ? Math.round(candidate.reviewMetrics.transitionSmoothness)
      : null;
  const deadAirZones = Array.isArray(candidate.deadAirZones)
    ? candidate.deadAirZones
    : null;
  const blockingDeadAirCount =
    typeof candidate.blockingDeadAirCount === "number"
      ? candidate.blockingDeadAirCount
      : deadAirZones
        ? deadAirZones.filter(
            (zone) =>
              zone.durationSec >= MEDLEY_QUALITY_THRESHOLDS.blockingDeadAirSec,
          ).length
        : null;
  const warningDeadAirCount = deadAirZones
    ? deadAirZones.filter(
        (zone) =>
          zone.durationSec >= MEDLEY_QUALITY_THRESHOLDS.warnDeadAirSec &&
          zone.durationSec < MEDLEY_QUALITY_THRESHOLDS.blockingDeadAirSec,
      ).length
    : 0;
  const hasComparisonPills =
    overallScore !== null || smoothness !== null || blockingDeadAirCount !== null;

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
      className={`group relative min-h-[72px] flex-1 overflow-hidden border px-4 py-3 text-left transition-all duration-200 focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#52E7F2] focus-visible:ring-offset-2 focus-visible:ring-offset-[#06090B] sm:min-w-[200px] sm:px-5 ${
        active
          ? "border-[#52E7F2]/70 bg-[#0C2025] text-white"
          : "border-white/10 bg-[#0A0E11] text-[#9DA8AC] hover:border-white/25 hover:bg-[#10161A]"
      }`}
    >
      {active && <span className="absolute inset-x-0 top-0 h-0.5 bg-[#52E7F2]" />}
      <span className="flex items-start justify-between gap-3">
        <span className="min-w-0">
          <span className="flex items-baseline gap-2">
            <span className="text-base font-semibold tracking-tight">
              Draft {candidate.draftNumber}
            </span>
            <span className="font-mono text-xs text-[#7F8A8E]">
              {formatDuration(candidate.durationSec)}
            </span>
          </span>
          {candidate.createdAt && (
            <span className="mt-0.5 block text-[11px] text-[#6E797D]">
              {formatDraftTimestamp(candidate.createdAt)}
            </span>
          )}
        </span>
        {candidate.finalized ? (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-300/30 bg-emerald-300/10 px-2.5 py-1 text-[10px] font-semibold text-emerald-200">
            <Check className="h-3 w-3" /> Final
          </span>
        ) : candidate.humanPreferenceDecision === "rejected" ? (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-rose-300/30 bg-rose-300/10 px-2.5 py-1 text-[10px] font-semibold text-rose-200">
            <ThumbsDown className="h-3 w-3" /> Not my taste
          </span>
        ) : candidate.recommended ? (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#F7B955]/40 bg-[#F7B955]/10 px-2.5 py-1 text-[10px] font-semibold text-[#FFD182]">
            <Star className="h-3 w-3 fill-current" /> Recommended
          </span>
        ) : null}
      </span>
      {hasComparisonPills && (
        <span className="mt-2 flex flex-wrap items-center gap-1.5">
          {overallScore !== null && (
            <span
              className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                overallScore >= MEDLEY_QUALITY_THRESHOLDS.uiStrongScoreMin
                  ? "border-[#52E7F2]/35 bg-[#52E7F2]/10 text-[#A8F3F8]"
                  : overallScore >= MEDLEY_QUALITY_THRESHOLDS.minOverallScore
                    ? "border-white/12 bg-white/[0.05] text-[#D3DCDF]"
                    : "border-amber-300/35 bg-amber-400/10 text-amber-200"
              }`}
            >
              {overallScore}/100
            </span>
          )}
          {smoothness !== null && (
            <span className="rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] text-[#B7C3C6]">
              {smoothness}% smooth
            </span>
          )}
          {blockingDeadAirCount !== null && (
            <span
              className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${
                blockingDeadAirCount > 0
                  ? "border-rose-400/35 bg-rose-500/15 text-rose-200"
                  : warningDeadAirCount > 0
                    ? "border-amber-300/35 bg-amber-400/10 text-amber-200"
                    : "border-emerald-400/30 bg-emerald-400/10 text-emerald-200"
              }`}
            >
              {blockingDeadAirCount > 0
                ? "Dead air"
                : warningDeadAirCount > 0
                  ? "Brief pause"
                  : "Clean"}
            </span>
          )}
        </span>
      )}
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
        <span>
          Transition previews · {candidate.transitionPreviews.length} clip{candidate.transitionPreviews.length === 1 ? "" : "s"}
        </span>
        <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" />
      </summary>
      <section
        aria-labelledby={`transition-previews-${candidate.candidateId}`}
        className="px-5 pb-6 sm:px-8"
      >
        <div>
          <h4
            id={`transition-previews-${candidate.candidateId}`}
            className="text-sm font-semibold text-white"
          >
            Audition individual transition clips
          </h4>
          <p className="mt-1 text-xs leading-5 text-[#7F8A8E]">
            Short excerpts centered on each song handoff so you can inspect the blend cleanly.
          </p>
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
            const vocalRisk = preview.quality.vocalCollisionRisk;
            const vocal =
              vocalRisk === null ? "Unknown" : `${Math.round(vocalRisk * 100)}%`;
            const vocalLabel =
              vocalRisk === null
                ? ""
                : vocalRisk === 0
                  ? "Clean"
                  : vocalRisk < 0.25
                    ? "Low overlap"
                    : "Simultaneous vocals";
            const hasNoticeableContrast =
              shock >= 35 || (vocalRisk !== null && vocalRisk >= 0.25);

            return (
              <article
                key={preview.transitionId}
                className="rounded-xl border border-white/10 bg-black/25 p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-[#52E7F2]/10 px-1.5 py-0.5 text-[11px] font-bold text-[#52E7F2]">
                        T{preview.previewNumber}
                      </span>
                      <span className="truncate text-xs font-semibold text-[#E1E8EA]">
                        {fromTitle} → {toTitle}
                      </span>
                    </div>
                    <div className="mt-1 text-xs text-[var(--text-muted)]">
                      {formatDuration(preview.durationSec)} clip
                      {preview.correctionPreset
                        ? ` · ${preview.correctionPreset.replaceAll("_", " ")} correction`
                        : ""}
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
                    aria-label={`Play transition ${preview.previewNumber}: ${fromTitle} to ${toTitle}`}
                  />
                ) : (
                  <div role="alert" className="mt-3 text-xs leading-5 text-red-200">
                    {preview.audioProblem}
                  </div>
                )}

                <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg border border-white/[0.06] bg-black/20 p-2.5 text-[11px] sm:grid-cols-4">
                  <div>
                    <span className="block text-[var(--text-muted)]">Tone shift</span>
                    <span className="font-medium text-[#B4BEC1]">
                      {shock}% <span className="text-[10px] text-[#7F8A8E]">({shockLabel})</span>
                    </span>
                  </div>
                  <div>
                    <span className="block text-[var(--text-muted)]">Vocal overlap</span>
                    <span className="font-medium text-[#B4BEC1]">
                      {vocal} {vocalLabel && <span className="text-[10px] text-[#7F8A8E]">({vocalLabel})</span>}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[var(--text-muted)]">Peak level</span>
                    <span className="font-medium text-[#B4BEC1]">
                      {preview.quality.peakDbfs === null
                        ? "Unknown"
                        : `${preview.quality.peakDbfs.toFixed(1)} dBFS`}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[var(--text-muted)]">Silence</span>
                    <span className="font-medium text-[#B4BEC1]">
                      {Math.round(preview.quality.silenceRatio * 100)}%
                    </span>
                  </div>
                </div>

                {preview.quality.warnings.length > 0 ? (
                  <ul className="mt-2.5 space-y-1 border-t border-white/[0.07] pt-2 text-xs leading-5 text-[#D2B986]">
                    {preview.quality.warnings.map((warning) => (
                      <li key={warning}>• {humanizeInternalText(warning)}</li>
                    ))}
                  </ul>
                ) : hasNoticeableContrast ? (
                  <div className="mt-2.5 border-t border-white/[0.07] pt-2 text-xs text-[#D2B986]">
                    Noticeable contrast between tracks — listen to check if it fits your taste.
                  </div>
                ) : (
                  <div className="mt-2.5 border-t border-white/[0.07] pt-2 text-xs text-emerald-200/80">
                    ✓ No clipping, silence, or overlap issue detected.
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
  const seen = new Set<string>();
  const summaryNormalized = candidate.reviewSummary.trim().toLowerCase();
  const notices = [...candidate.technicalIssues, ...candidate.warnings]
    .map((item) => humanizeInternalText(item).trim())
    .filter((item) => {
      const key = item.toLowerCase();
      if (!key || seen.has(key) || summaryNormalized.includes(key)) return false;
      seen.add(key);
      return true;
    });

  return (
    <details className="group border-t border-white/10">
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 text-sm font-medium text-[#AAB3B6] transition hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#52E7F2] [&::-webkit-details-marker]:hidden">
        <span>Technical & audit details</span>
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
            <div className="text-[var(--text-muted)]">Review model</div>
            <div className="mt-1 break-words text-[#C8D0D2]">
              {candidate.reviewSource === "gemini_decisions_audio"
                ? `Gemini Decisions (${candidate.reviewModel || "gemini-decision-1"})`
                : candidate.reviewModel || "Not reviewed"}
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

type SeamCorrectionPreset = z.infer<typeof CorrectionPresetSchema>;

type SeamProducerRating = "neutral" | "keep" | "redo";

type AudioProducerChange = {
  transitionId: string;
  transitionNumber: number;
  fromTrackName: string;
  toTrackName: string;
  action: "keep" | "revise";
  heardIssue: string;
  plannedFix: string;
  before: {
    fromExitSec: number;
    toEntrySec: number;
    duration: number;
    style: string;
  };
  after: {
    fromExitSec: number;
    toEntrySec: number;
    duration: number;
    style: string;
    trimDeadAir: boolean;
  };
};

type AudioProducerPlanResult = {
  overallDiagnosis: string;
  referenceLesson: string | null;
  changes: AudioProducerChange[];
  proposedPlan: any;
  listeningReceipt: {
    provider: string;
    model: string;
    clipsSent: number;
    totalAudioBytes: number;
    audioTokens: number | null;
    latencyMs: number;
    fallbackUsed: boolean;
  };
};

type SeamHealth = {
  tone: "good" | "warn" | "bad";
  badgeText: string | null;
  detailText: string | null;
  suggestedPreset: SeamCorrectionPreset | null;
};

function getSeamHealth(
  transitionId: string,
  candidate: CandidateReviewItem,
): SeamHealth {
  const seam = candidate.seamScores?.find(
    (item) => item.transitionId === transitionId,
  );
  const preview = candidate.transitionPreviews.find(
    (item) => item.transitionId === transitionId,
  );
  const concern = candidate.transitionConcerns.find(
    (item) => item.transitionId === transitionId,
  );
  const resolved = candidate.resolvedTransitions?.find(
    (item) => item.transitionId === transitionId,
  );
  const journeySeam = candidate.journeyMap?.seams.find(
    (item) => item.transitionId === transitionId,
  );

  const classified = classifySeamHealth({
    ai: seam ?? null,
    pcm: preview?.quality ?? null,
    concern: concern
      ? {
          issue: concern.issue,
          correctionPreset: (concern.correctionPreset ??
            null) as SeamCorrectionPreset | null,
        }
      : null,
    style: resolved?.style ?? journeySeam?.style ?? null,
    plannedDurationSec:
      resolved?.durationUsed ?? journeySeam?.durationSec ?? null,
  });

  return {
    tone: classified.tone,
    badgeText: classified.badgeText,
    detailText: classified.detailText,
    suggestedPreset: classified.suggestedPreset,
  };
}

const QUICK_FIX_PRESETS: ReadonlyArray<{
  preset: SeamCorrectionPreset;
  label: string;
}> = [
  { preset: "baton_pass", label: "Baton Pass (4-stem)" },
  { preset: "pivot_note", label: "Pivot Note" },
  { preset: "ghost_room", label: "Ghost Room" },
  { preset: "tape_brake", label: "Tape Brake" },
  { preset: "switch_section_pair", label: "Switch section" },
  { preset: "level_match_seam", label: "Level match" },
  { preset: "trim_dead_air", label: "Trim dead air" },
  { preset: "smooth_blend", label: "Smooth blend" },
  { preset: "beat_aligned", label: "Beat-matched" },
  { preset: "shorter_crossfade", label: "Shorter fade" },
  { preset: "longer_crossfade", label: "Longer fade" },
];

const SEGMENT_ACCENT_STYLES = [
  "bg-[#52E7F2]/20 border-[#52E7F2]/35 text-[#B4F6FA]",
  "bg-[#F7B955]/18 border-[#F7B955]/35 text-[#FDE0A6]",
  "bg-emerald-400/18 border-emerald-400/35 text-emerald-200",
  "bg-violet-400/20 border-violet-400/35 text-violet-200",
  "bg-sky-400/20 border-sky-400/35 text-sky-200",
  "bg-amber-400/18 border-amber-400/35 text-amber-200",
] as const;

export default function CandidateReviewPanel({
  projection,
  libraryFiles,
  busy,
  error,
  onRefresh,
  onDiscard,
  onApprove,
  onReject,
  onGenerateAlternateDraft,
  onFixTransition,
  onFixTransitions,
  onReorderTracks,
  onApplyProducerPlan,
}: {
  projection: CandidateReviewProjection;
  libraryFiles?: TrackLookupItem[];
  busy: boolean;
  error: string | null;
  onRefresh: () => void;
  onDiscard?: () => void;
  onApprove: (candidateId: string, tags: MedleyPreferenceTag[]) => void;
  onReject: (candidateId: string, tags: MedleyPreferenceTag[]) => void;
  onGenerateAlternateDraft?: () => void;
  onFixTransition?: (transitionId: string, preset: SeamCorrectionPreset) => void;
  onFixTransitions?: (
    tweaks: Array<{ transitionId: string; preset: SeamCorrectionPreset }>,
    baseCandidateId: string,
  ) => void;
  onReorderTracks?: (orderedTrackIds: string[]) => void;
  onApplyProducerPlan?: (proposedPlan: any, diagnosis: string) => void;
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
  const finalCardRef = useRef<HTMLElement | null>(null);
  const prevFinalizedRef = useRef<boolean>(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const waveformRef = useRef<HTMLDivElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [copiedTracklist, setCopiedTracklist] = useState(false);
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [seamTourIndex, setSeamTourIndex] = useState<number | null>(null);
  const [openFixTransitionId, setOpenFixTransitionId] = useState<string | null>(null);
  const [queuedTweaks, setQueuedTweaks] = useState<
    Record<string, SeamCorrectionPreset>
  >({});
  const [reorderOpen, setReorderOpen] = useState(false);
  const [customTrackOrder, setCustomTrackOrder] = useState<string[]>([]);
  const [draggedTrackIdx, setDraggedTrackIdx] = useState<number | null>(null);
  const [producerFeedback, setProducerFeedback] = useState("");
  const [producerRatings, setProducerRatings] = useState<Record<string, SeamProducerRating>>({});
  const [producerBusy, setProducerBusy] = useState(false);
  const [producerError, setProducerError] = useState<string | null>(null);
  const [producerPlan, setProducerPlan] = useState<AudioProducerPlanResult | null>(null);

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

  const waveformHeights = useMemo(
    () => buildWaveformFromCandidate(activeCandidate, libraryFiles, 72),
    [activeCandidate, libraryFiles],
  );

  useEffect(() => {
    lastSeekRef.current = null;
    setIsPlaying(false);
    setCurrentTime(0);
    setSeamTourIndex(null);
    setOpenFixTransitionId(null);
    setQueuedTweaks({});
    setReorderOpen(false);
    setCustomTrackOrder([]);
    setDraggedTrackIdx(null);
    setProducerRatings({});
    setProducerPlan(null);
    setProducerError(null);
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    if (activeCandidate?.durationSec) {
      setDuration(activeCandidate.durationSec);
    }
  }, [activeCandidateId, activeCandidate?.durationSec]);

  const handleTimeUpdate = () => {
    if (!audioRef.current) return;
    const now = audioRef.current.currentTime;
    setCurrentTime(now);
    if (seamTourIndex !== null && transitionsList.length > 0) {
      const currentTransition = transitionsList[seamTourIndex];
      if (currentTransition) {
        const segmentEnd = Math.min(
          duration || activeCandidate?.durationSec || now + 10,
          currentTransition.timelineStartSec +
            Math.max(4, currentTransition.durationUsed) +
            4,
        );
        if (now >= segmentEnd) {
          const nextIdx = seamTourIndex + 1;
          if (nextIdx < transitionsList.length) {
            setSeamTourIndex(nextIdx);
            const nextStart = Math.max(
              0,
              transitionsList[nextIdx].timelineStartSec - 5,
            );
            audioRef.current.currentTime = nextStart;
            setCurrentTime(nextStart);
          } else {
            setSeamTourIndex(null);
            audioRef.current.pause();
            setIsPlaying(false);
          }
        }
      }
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
      setSeamTourIndex(null);
    } else {
      audioRef.current.play().catch((err) => console.error("Play error:", err));
      setIsPlaying(true);
    }
  };

  const toggleSeamTour = () => {
    if (!transitionsList.length || !audioRef.current) return;
    if (seamTourIndex !== null) {
      setSeamTourIndex(null);
      audioRef.current.pause();
      setIsPlaying(false);
      return;
    }
    const startSec = Math.max(0, transitionsList[0].timelineStartSec - 5);
    setSeamTourIndex(0);
    seekTo(startSec);
    audioRef.current.play().catch(() => {});
    setIsPlaying(true);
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

  const lastSeekRef = useRef<{ time: number; at: number } | null>(null);

  const seekTo = (seconds: number) => {
    const maxDur = duration || activeCandidate?.durationSec || 1;
    const clamped = Math.max(0, Math.min(seconds, maxDur));
    lastSeekRef.current = { time: clamped, at: Date.now() };
    if (audioRef.current) {
      audioRef.current.currentTime = clamped;
    }
    setCurrentTime(clamped);
  };

  const getPlaybackTimeForJump = () => {
    const recentSeek = lastSeekRef.current;
    if (recentSeek && Date.now() - recentSeek.at < 450) {
      return recentSeek.time;
    }
    if (audioRef.current && audioRef.current.readyState >= 1) {
      return audioRef.current.currentTime;
    }
    return currentTime;
  };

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
    if (activeCandidate.journeyMap && activeCandidate.journeyMap.seams.length > 0) {
      return activeCandidate.journeyMap.seams.map((s) => ({
        transitionId: s.transitionId,
        previewNumber: s.seamIndex,
        fromTrackId: s.fromTrackId,
        toTrackId: s.toTrackId,
        durationUsed: 4,
        style: s.style,
        timelineStartSec: s.timeSec,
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

  const TRANSITION_PREROLL_SEC = 4;

  const getTransitionJumpTarget = (timelineStartSec: number) =>
    Math.max(0, timelineStartSec - TRANSITION_PREROLL_SEC);

  const jumpToTransition = (timelineStartSec: number) => {
    setSeamTourIndex(null);
    const target = getTransitionJumpTarget(timelineStartSec);
    seekTo(target);
    if (audioRef.current && audioRef.current.paused) {
      audioRef.current.play().catch(() => {});
      setIsPlaying(true);
    }
  };

  const jumpToNextTransition = () => {
    if (!transitionsList.length) return;
    const now = getPlaybackTimeForJump();
    const next = transitionsList.find(
      (t) => getTransitionJumpTarget(t.timelineStartSec) > now + 1,
    );
    if (next) {
      jumpToTransition(next.timelineStartSec);
    } else if (transitionsList.length > 1) {
      jumpToTransition(transitionsList[0].timelineStartSec);
    } else {
      seekTo(0);
    }
  };

  const jumpToPrevTransition = () => {
    if (!transitionsList.length) return;
    const now = getPlaybackTimeForJump();
    const prev = [...transitionsList]
      .reverse()
      .find((t) => getTransitionJumpTarget(t.timelineStartSec) < now - 1.5);
    if (prev) {
      jumpToTransition(prev.timelineStartSec);
    } else {
      seekTo(0);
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

  const cycleProducerRating = (transitionId: string) => {
    setProducerPlan(null);
    setProducerError(null);
    setProducerRatings((prev) => {
      const current = prev[transitionId] ?? "neutral";
      const next: SeamProducerRating =
        current === "neutral" ? "keep" : current === "keep" ? "redo" : "neutral";
      return { ...prev, [transitionId]: next };
    });
  };

  const getPresetLabel = (preset: SeamCorrectionPreset): string => {
    const match = QUICK_FIX_PRESETS.find((item) => item.preset === preset);
    if (match) return match.label;
    return humanizeTransitionStyle(preset);
  };

  const toggleQueuedTweak = (
    transitionId: string,
    preset: SeamCorrectionPreset,
  ) => {
    setQueuedTweaks((prev) => {
      if (prev[transitionId] === preset) {
        const next = { ...prev };
        delete next[transitionId];
        return next;
      }
      return { ...prev, [transitionId]: preset };
    });
  };

  const removeQueuedTweak = (transitionId: string) => {
    setQueuedTweaks((prev) => {
      if (!(transitionId in prev)) return prev;
      const next = { ...prev };
      delete next[transitionId];
      return next;
    });
  };

  const queuedEntries = useMemo(() => {
    const ordered: Array<{
      transitionId: string;
      previewNumber: number | null;
      preset: SeamCorrectionPreset;
    }> = [];
    const seen = new Set<string>();
    for (const t of transitionsList) {
      const preset = queuedTweaks[t.transitionId];
      if (preset) {
        ordered.push({
          transitionId: t.transitionId,
          previewNumber: t.previewNumber,
          preset,
        });
        seen.add(t.transitionId);
      }
    }
    for (const [transitionId, preset] of Object.entries(queuedTweaks) as Array<
      [string, SeamCorrectionPreset]
    >) {
      if (!seen.has(transitionId)) {
        ordered.push({ transitionId, previewNumber: null, preset });
      }
    }
    return ordered;
  }, [queuedTweaks, transitionsList]);

  const handleAskAudioProducer = async () => {
    if (!activeCandidate || producerBusy || busy) return;
    const trimmed = producerFeedback.trim();
    const ratedEntries = Object.entries(producerRatings).filter(
      ([, rating]) => rating !== "neutral",
    );
    const effectiveFeedback =
      trimmed ||
      (ratedEntries.length > 0
        ? ratedEntries
            .map(([id, rating]) => {
              const seam = transitionsList.find((t) => t.transitionId === id);
              const label = seam ? `T${seam.previewNumber}` : id;
              return rating === "keep"
                ? `${label} sounded great — keep it locked as a reference`
                : `${label} was bad — revise it into a smooth mid-song DJ blend`;
            })
            .join(". ")
        : "");
    if (!effectiveFeedback) {
      setProducerError(
        "Tell the AI Producer what worked and what didn't (or tap Keep / Redo on any seam).",
      );
      return;
    }
    setProducerBusy(true);
    setProducerError(null);
    setProducerPlan(null);
    try {
      const response = await fetch("/api/session/audio-producer-plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: projection.sessionId,
          candidateId: activeCandidate.candidateId,
          feedback: effectiveFeedback,
          seamRatings: producerRatings,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.success) {
        throw new Error(
          payload?.error || `AI Producer listening request failed (${response.status}).`,
        );
      }
      setProducerPlan({
        overallDiagnosis: payload.overallDiagnosis,
        referenceLesson: payload.referenceLesson ?? null,
        changes: Array.isArray(payload.changes) ? payload.changes : [],
        proposedPlan: payload.proposedPlan,
        listeningReceipt: payload.listeningReceipt,
      });
    } catch (err: any) {
      setProducerError(
        err?.message || "AI Producer could not analyze these transition clips.",
      );
    } finally {
      setProducerBusy(false);
    }
  };

  const handleCopyTracklist = async () => {
    if (!activeCandidate) return;
    const lines: string[] = [];
    lines.push(`AI Medley - Draft ${activeCandidate.draftNumber} (${formatDuration(activeCandidate.durationSec)})`);
    lines.push("----------------------------------------");
    if (transitionsList.length > 0) {
      const firstTitle = resolveTrackTitle(transitionsList[0].fromTrackId, libraryFiles);
      lines.push(`00:00 - ${firstTitle}`);
      for (const t of transitionsList) {
        const nextTitle = resolveTrackTitle(t.toTrackId, libraryFiles);
        lines.push(`${formatDuration(t.timelineStartSec)} - ${nextTitle}`);
      }
    } else {
      lines.push("00:00 - Medley Mix");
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

  useEffect(() => {
    if (isFinalized && !prevFinalizedRef.current) {
      window.requestAnimationFrame(() => {
        finalCardRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    }
    prevFinalizedRef.current = isFinalized;
  }, [isFinalized]);
  const isActivelyGenerating =
    projection.status === "working" || projection.status === "draft_ready";
  const counterLabel = isFinalized
    ? `${projection.candidateCount} draft${projection.candidateCount === 1 ? "" : "s"} preserved`
    : isActivelyGenerating
      ? `${projection.candidateCount} draft${projection.candidateCount === 1 ? "" : "s"} ready · Up to ${projection.maximumCandidates} options`
      : `${projection.candidateCount} draft${projection.candidateCount === 1 ? "" : "s"} ready to review`;

  const totalEffectiveDuration = duration || activeCandidate?.durationSec || 1;
  const progressRatio = Math.max(0, Math.min(1, currentTime / totalEffectiveDuration));

  // Proportional song timeline segments for the live "Now Playing" strip
  const trackSegments = useMemo(() => {
    if (!transitionsList.length) return [];
    const segments: Array<{
      index: number;
      trackId: string;
      title: string;
      startSec: number;
      endSec: number;
      durationSec: number;
    }> = [];
    let cursor = 0;
    for (let i = 0; i < transitionsList.length; i++) {
      const t = transitionsList[i];
      const endSec = Math.max(cursor + 1, t.timelineStartSec);
      segments.push({
        index: i,
        trackId: t.fromTrackId,
        title: resolveTrackTitle(t.fromTrackId, libraryFiles),
        startSec: cursor,
        endSec,
        durationSec: Math.max(1, endSec - cursor),
      });
      cursor = endSec;
    }
    const last = transitionsList[transitionsList.length - 1];
    const finalEnd = Math.max(cursor + 1, totalEffectiveDuration);
    segments.push({
      index: transitionsList.length,
      trackId: last.toTrackId,
      title: resolveTrackTitle(last.toTrackId, libraryFiles),
      startSec: cursor,
      endSec: finalEnd,
      durationSec: Math.max(1, finalEnd - cursor),
    });
    return segments;
  }, [transitionsList, libraryFiles, totalEffectiveDuration]);

  const currentTrackSegment = useMemo(() => {
    if (!trackSegments.length) return null;
    return (
      trackSegments.find(
        (seg) => currentTime >= seg.startSec && currentTime < seg.endSec,
      ) ?? trackSegments[trackSegments.length - 1]
    );
  }, [trackSegments, currentTime]);

  const currentTrackOrderIds = useMemo(
    () => trackSegments.map((seg) => seg.trackId),
    [trackSegments],
  );
  const effectiveCustomOrder =
    customTrackOrder.length === currentTrackOrderIds.length
      ? customTrackOrder
      : currentTrackOrderIds;
  const hasOrderChanged =
    effectiveCustomOrder.length === currentTrackOrderIds.length &&
    effectiveCustomOrder.some((id, idx) => id !== currentTrackOrderIds[idx]);

  const moveCustomTrack = (fromIdx: number, toIdx: number) => {
    if (
      toIdx < 0 ||
      toIdx >= effectiveCustomOrder.length ||
      fromIdx === toIdx
    ) {
      return;
    }
    const next = [...effectiveCustomOrder];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    setCustomTrackOrder(next);
  };

  // Studio keyboard shortcuts (Space play/pause, ←/→ ±5s, [/] transitions, 1-3 switch drafts)
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === " " && target?.tagName !== "BUTTON") {
        event.preventDefault();
        togglePlay();
      } else if (event.key === "ArrowRight" && target?.getAttribute("role") !== "tab") {
        event.preventDefault();
        setSeamTourIndex(null);
        seekTo(currentTime + 5);
      } else if (event.key === "ArrowLeft" && target?.getAttribute("role") !== "tab") {
        event.preventDefault();
        setSeamTourIndex(null);
        seekTo(currentTime - 5);
      } else if (event.key === "]") {
        event.preventDefault();
        jumpToNextTransition();
      } else if (event.key === "[") {
        event.preventDefault();
        jumpToPrevTransition();
      } else if (["1", "2", "3"].includes(event.key)) {
        const draftIdx = Number(event.key) - 1;
        const targetCandidate = projection.candidates[draftIdx];
        if (targetCandidate && targetCandidate.candidateId !== activeCandidateId) {
          event.preventDefault();
          setActiveCandidateId(targetCandidate.candidateId);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const showPlanChanges = Boolean(
    activeCandidate &&
      (activeCandidate.parentCandidateId ||
        activeCandidate.planChanges.some(
          (c) => !c.summary.toLowerCase().includes("original rendered arrangement"),
        )),
  );

  const handleConfirmDiscard = () => {
    if (!onDiscard) return;
    if (
      window.confirm(
        "Discard all drafts in this session and return to Prepare? This cannot be undone.",
      )
    ) {
      onDiscard();
    }
  };

  return (
    <section
      aria-labelledby="candidate-review-title"
      className="relative h-full overflow-y-auto bg-[#06090B] text-[#EEF3F4] custom-scrollbar"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[380px] opacity-70"
        style={{
          background:
            "radial-gradient(circle at 50% -15%, rgba(30, 151, 166, 0.16), transparent 55%), linear-gradient(180deg, rgba(9, 19, 23, 0.7), transparent)",
        }}
      />

      <div className="relative mx-auto w-full max-w-6xl px-4 pb-16 pt-7 sm:px-6 md:pt-10 lg:px-10">
        <header className="mx-auto max-w-3xl text-center">
          <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-[#52E7F2]/20 bg-[#52E7F2]/[0.06] px-3.5 py-1.5 text-xs font-medium text-[#8DEBF1]">
            <Headphones className="h-3.5 w-3.5" />
            {counterLabel}
          </div>
          <h2
            ref={titleRef}
            id="candidate-review-title"
            tabIndex={-1}
            className="text-balance text-3xl font-semibold tracking-[-0.03em] text-white focus:outline-none focus-visible:outline-none sm:text-4xl"
          >
            {projection.title}
          </h2>
          <p className="mx-auto mt-3 max-w-2xl text-sm leading-6 text-[#98A4A8] sm:text-base">
            {projection.message.includes("permitted transition change") ? (
              "This session produced 1 draft. Listen below and decide whether to export it as your final medley."
            ) : projection.message.includes("validated-transition") ||
              projection.message.includes('"code": "invalid_value"') ? (
              humanizeInternalText(projection.message)
            ) : (
              <>{projection.message}</>
            )}
          </p>
          {(isActivelyGenerating || projection.status === "finalizing" || error) && (
            <div className="mt-4 flex justify-center">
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
          )}
        </header>

        {!isFinalized && recommendedCandidate && (
          <div
            role="note"
            className="mx-auto mt-6 flex max-w-4xl items-start gap-3 rounded-xl border border-[#F7B955]/25 bg-[#F7B955]/[0.055] p-4 text-sm text-[#DCC89F]"
          >
            <Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-[#F7B955]" />
            <div>
              <strong className="text-[#F9DFAB]">
                AI recommendation: Draft {recommendedCandidate.draftNumber}
              </strong>
              <p className="mt-1 text-xs leading-5">
                This draft scored highest for harmonic flow and beat stability. It is listening guidance only—final audio is only created when you choose Use Draft as Final.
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
            ref={finalCardRef}
            aria-labelledby="verified-final-title"
            className="mx-auto mt-7 max-w-5xl overflow-hidden rounded-2xl border border-emerald-300/25 bg-[#0A1513] shadow-2xl shadow-black/30"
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
                  . Verified bit-for-bit against your chosen draft.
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
          <div className="mx-auto mt-7">
            {/* Show Draft Comparison Tabs only when multiple drafts exist */}
            {projection.candidates.length > 1 && (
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
            )}

            {activeCandidate && (
              <article
                id="candidate-listening-panel"
                role={projection.candidates.length > 1 ? "tabpanel" : undefined}
                aria-labelledby={
                  projection.candidates.length > 1
                    ? `candidate-tab-${activeCandidate.candidateId}`
                    : undefined
                }
                className={`overflow-hidden border border-white/10 bg-[#0A0F12] shadow-[0_30px_80px_rgba(0,0,0,0.35)] ${
                  projection.candidates.length > 1 ? "rounded-b-2xl border-t-0" : "rounded-2xl"
                }`}
              >
                {/* Main Player Section */}
                <div className="relative overflow-hidden px-5 py-6 sm:px-8 sm:py-8">
                  <div
                    aria-hidden="true"
                    className="absolute inset-0 opacity-20"
                    style={{
                      background:
                        "linear-gradient(110deg, transparent 10%, rgba(82,231,242,0.13) 52%, rgba(247,185,85,0.08) 75%, transparent 100%)",
                    }}
                  />

                  {/* Draft Title & Jump Controls */}
                  <div className="relative flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-xl font-bold tracking-tight text-white sm:text-2xl">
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
                        {(() => {
                          const qualityOutcome =
                            activeCandidate.qualityOutcome ??
                            activeCandidate.autoRepairSummary?.qualityOutcome ??
                            null;
                          const verificationCoverage =
                            activeCandidate.verificationCoverage ??
                            activeCandidate.autoRepairSummary?.verificationCoverage ??
                            null;
                          const repairedCount =
                            activeCandidate.autoRepairSummary?.repairedCount ?? 0;
                          return (
                            <>
                              {qualityOutcome === "verified_clean" && (
                                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/35 bg-emerald-400/12 px-2.5 py-1 text-xs font-semibold text-emerald-200">
                                  <ShieldCheck className="h-3.5 w-3.5" />
                                  Verified clean
                                </span>
                              )}
                              {qualityOutcome === "best_available" && (
                                <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/40 bg-amber-500/15 px-2.5 py-1 text-xs font-semibold text-amber-200">
                                  <AlertCircle className="h-3.5 w-3.5 text-rose-300" />
                                  Best available
                                </span>
                              )}
                              {verificationCoverage === "pcm_only" && (
                                <span className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-[#B7C3C6]">
                                  PCM-checked only (AI review unavailable)
                                </span>
                              )}
                              {repairedCount > 0 && (
                                <span className="inline-flex items-center gap-1 rounded-full border border-[#52E7F2]/30 bg-[#52E7F2]/10 px-2.5 py-1 text-[11px] font-medium text-[#A8F3F8]">
                                  Auto-repaired {repairedCount} seam
                                  {repairedCount === 1 ? "" : "s"} before Draft{" "}
                                  {activeCandidate.draftNumber}
                                </span>
                              )}
                            </>
                          );
                        })()}
                      </div>
                      <p className="mt-1 text-xs text-[#7F8A8E]">
                        Length: {formatDuration(activeCandidate.durationSec)} ·{" "}
                        {activeCandidate.technicallyValid ? "Audio verified" : "Needs attention"}
                        {activeCandidate.createdAt && (
                          <> · {formatDraftTimestamp(activeCandidate.createdAt)}</>
                        )}
                      </p>
                      {showPlanChanges && (
                        <div className="mt-2 inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-[#52E7F2]/25 bg-[#52E7F2]/[0.07] px-2.5 py-1 text-xs text-[#B4F6FA]">
                          <span className="font-semibold">Changed:</span>
                          <span>
                            {activeCandidate.planChanges
                              .map((change) =>
                                change.transitionId === "initial" || change.transitionId === "none"
                                  ? humanizeInternalText(change.summary)
                                  : `${humanizeInternalText(change.transitionId)} (${humanizeInternalText(change.summary)})`,
                              )
                              .join(" · ")}
                          </span>
                        </div>
                      )}
                    </div>

                    {transitionsList.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2">
                        {onReorderTracks && currentTrackOrderIds.length >= 2 && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              if (!reorderOpen) {
                                setCustomTrackOrder(currentTrackOrderIds);
                              }
                              setReorderOpen((open) => !open);
                            }}
                            title="Switch the song order and render a new version"
                            className={`compact-control inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition disabled:opacity-40 ${
                              reorderOpen
                                ? "border-[#52E7F2]/60 bg-[#52E7F2]/15 text-white"
                                : "border-white/15 bg-white/[0.04] text-[#C8D1D4] hover:border-white/30 hover:text-white"
                            }`}
                          >
                            <ArrowUpDown className="h-3.5 w-3.5 text-[#52E7F2]" />
                            Reorder songs
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={toggleSeamTour}
                          disabled={!activeCandidate.audioIntegrityVerified}
                          title="Automatically play 5s before and after every transition in sequence"
                          className={`compact-control inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition disabled:opacity-40 ${
                            seamTourIndex !== null
                              ? "border-[#F7B955]/60 bg-[#F7B955]/15 text-[#FFD182] hover:bg-[#F7B955]/25"
                              : "border-[#52E7F2]/35 bg-[#52E7F2]/10 text-[#8DEBF1] hover:bg-[#52E7F2]/20 hover:text-white"
                          }`}
                        >
                          {seamTourIndex !== null ? (
                            <>
                              <Square className="h-3 w-3 fill-current" />
                              Touring T{seamTourIndex + 1}/{transitionsList.length} · Stop
                            </>
                          ) : (
                            <>
                              <FastForward className="h-3.5 w-3.5" />
                              Tour all seams
                            </>
                          )}
                        </button>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={jumpToPrevTransition}
                            title="Previous transition ([)"
                            className="compact-control inline-flex h-9 items-center gap-1 rounded-lg border border-white/10 bg-white/[0.04] px-3 text-xs font-semibold text-[#8DEBF1] transition hover:bg-white/[0.1] hover:text-white"
                          >
                            <SkipBack className="h-3.5 w-3.5" /> Prev
                          </button>
                          <button
                            type="button"
                            onClick={jumpToNextTransition}
                            title="Next transition (])"
                            className="compact-control inline-flex h-9 items-center gap-1 rounded-lg border border-white/10 bg-white/[0.04] px-3 text-xs font-semibold text-[#8DEBF1] transition hover:bg-white/[0.1] hover:text-white"
                          >
                            Next <SkipForward className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Inline Song Reorder Drawer (works before or after finalizing) */}
                  {reorderOpen && onReorderTracks && effectiveCustomOrder.length >= 2 && (
                    <div className="relative mt-4 rounded-xl border border-[#52E7F2]/30 bg-black/45 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-xs font-semibold text-white">
                            Switch song order
                          </div>
                          <p className="mt-0.5 text-[11px] text-[#8E9CA0]">
                            Drag songs or use the arrows to rearrange, then render your new sequence.
                            {(isFinalized ||
                              projection.candidateCount >= projection.maximumCandidates) &&
                              " Your completed medley stays saved in History."}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              setCustomTrackOrder(
                                sortOrderByEnergyBuild(
                                  effectiveCustomOrder,
                                  libraryFiles,
                                ),
                              )
                            }
                            title="Sort tracks from lowest to highest BPM and average energy"
                            className="compact-control inline-flex h-8 items-center gap-1 rounded-lg border border-[#52E7F2]/30 bg-[#52E7F2]/[0.08] px-2.5 text-[11px] font-semibold text-[#A8F3F8] transition hover:bg-[#52E7F2]/15 hover:text-white disabled:opacity-40"
                          >
                            <TrendingUp className="h-3 w-3" />
                            Energy Build
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              setCustomTrackOrder(
                                sortOrderByHarmonicFlow(
                                  effectiveCustomOrder,
                                  libraryFiles,
                                ),
                              )
                            }
                            title="Order tracks by Camelot-wheel key proximity (falls back to BPM)"
                            className="compact-control inline-flex h-8 items-center gap-1 rounded-lg border border-[#F7B955]/30 bg-[#F7B955]/[0.08] px-2.5 text-[11px] font-semibold text-[#FFD182] transition hover:bg-[#F7B955]/15 hover:text-white disabled:opacity-40"
                          >
                            <Music2 className="h-3 w-3" />
                            Harmonic Flow
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              setCustomTrackOrder([...effectiveCustomOrder].reverse())
                            }
                            title="Reverse the current song order"
                            className="compact-control inline-flex h-8 items-center gap-1 rounded-lg border border-white/15 bg-white/[0.04] px-2.5 text-[11px] font-medium text-[#C8D1D4] transition hover:border-white/30 hover:text-white disabled:opacity-40"
                          >
                            <ArrowUpDown className="h-3 w-3" />
                            Reverse
                          </button>
                          {hasOrderChanged && (
                            <button
                              type="button"
                              onClick={() => setCustomTrackOrder(currentTrackOrderIds)}
                              className="compact-control inline-flex h-8 items-center gap-1 rounded-lg border border-white/12 px-2.5 text-[11px] font-medium text-[#9EB0B5] hover:border-white/25 hover:text-white"
                            >
                              <RotateCcw className="h-3 w-3" />
                              Reset
                            </button>
                          )}
                        </div>
                      </div>

                      <ol className="mt-3 space-y-1.5">
                        {effectiveCustomOrder.map((trackId, idx) => {
                          const title = resolveTrackTitle(trackId, libraryFiles);
                          return (
                            <li
                              key={`reorder-${trackId}-${idx}`}
                              draggable
                              onDragStart={() => setDraggedTrackIdx(idx)}
                              onDragOver={(e) => e.preventDefault()}
                              onDrop={() => {
                                if (draggedTrackIdx !== null) {
                                  moveCustomTrack(draggedTrackIdx, idx);
                                  setDraggedTrackIdx(null);
                                }
                              }}
                              onDragEnd={() => setDraggedTrackIdx(null)}
                              className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs transition ${
                                draggedTrackIdx === idx
                                  ? "border-[#52E7F2]/60 bg-[#52E7F2]/10 opacity-75"
                                  : "border-white/10 bg-white/[0.03] hover:border-white/20"
                              }`}
                            >
                              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                                <GripVertical className="h-3.5 w-3.5 shrink-0 cursor-grab text-[#6E7C80]" />
                                <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-white/10 font-mono text-[11px] font-bold text-[#8DEBF1]">
                                  {idx + 1}
                                </span>
                                <span className="truncate font-medium text-white" title={title}>
                                  {title}
                                </span>
                              </div>
                              <div className="flex shrink-0 items-center gap-1">
                                <button
                                  type="button"
                                  disabled={idx === 0 || busy}
                                  onClick={() => moveCustomTrack(idx, idx - 1)}
                                  aria-label={`Move ${title} up`}
                                  className="compact-control inline-flex h-7 w-7 items-center justify-center rounded-md border border-white/10 bg-black/30 text-[#B4C0C4] hover:border-white/25 hover:text-white disabled:opacity-30"
                                >
                                  <ArrowUp className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === effectiveCustomOrder.length - 1 || busy}
                                  onClick={() => moveCustomTrack(idx, idx + 1)}
                                  aria-label={`Move ${title} down`}
                                  className="compact-control inline-flex h-7 w-7 items-center justify-center rounded-md border border-white/10 bg-black/30 text-[#B4C0C4] hover:border-white/25 hover:text-white disabled:opacity-30"
                                >
                                  <ArrowDown className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </li>
                          );
                        })}
                      </ol>

                      <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setReorderOpen(false)}
                          className="compact-control inline-flex h-9 items-center rounded-lg border border-white/12 px-3 text-xs font-medium text-[#9EB0B5] hover:border-white/25 hover:text-white"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={busy || !hasOrderChanged}
                          onClick={() => {
                            setReorderOpen(false);
                            onReorderTracks(effectiveCustomOrder);
                          }}
                          className="compact-control inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#52E7F2] px-4 text-xs font-bold text-[#041215] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          {!isFinalized &&
                          projection.candidateCount < projection.maximumCandidates
                            ? `Render New Order as Draft ${projection.candidateCount + 1}`
                            : "Render New Mix With This Order"}
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Best-Available Fallback Callout (shown even in PCM-only mode) */}
                  {(() => {
                    const qualityOutcome =
                      activeCandidate.qualityOutcome ??
                      activeCandidate.autoRepairSummary?.qualityOutcome ??
                      null;
                    if (qualityOutcome !== "best_available") return null;
                    const unresolvedSeams =
                      activeCandidate.autoRepairSummary?.unresolvedSeams ?? [];
                    return (
                      <div className="relative mt-4 rounded-xl border border-amber-400/35 bg-gradient-to-r from-amber-500/[0.1] via-rose-500/[0.08] to-black/30 px-4 py-3 text-xs">
                        <div className="flex flex-wrap items-start gap-2.5">
                          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <p className="font-semibold text-amber-100">
                              Best available draft after automatic seam polishing
                            </p>
                            {unresolvedSeams.length > 0 && (
                              <ul className="space-y-1 text-[#D8D3C8]">
                                {unresolvedSeams.map((item) => {
                                  const match = transitionsList.find(
                                    (t) => t.transitionId === item.transitionId,
                                  );
                                  const seamLabel = match
                                    ? `T${match.previewNumber} (${resolveTrackTitle(match.fromTrackId, libraryFiles)} → ${resolveTrackTitle(match.toTrackId, libraryFiles)})`
                                    : humanizeInternalText(item.transitionId);
                                  return (
                                    <li
                                      key={`unresolved-${item.transitionId}`}
                                      className="flex flex-wrap items-baseline gap-1.5"
                                    >
                                      <span className="font-semibold text-rose-200">
                                        {seamLabel}:
                                      </span>
                                      <span>{humanizeInternalText(item.reason)}</span>
                                    </li>
                                  );
                                })}
                              </ul>
                            )}
                            <p className="text-[11px] text-[#C8C3B8]">
                              If a transition still feels rough, try{" "}
                              <span className="font-semibold text-white">Reorder songs</span>{" "}
                              to pair better neighbors, queue targeted seam tweaks below, or use{" "}
                              <span className="font-semibold text-white">
                                AI Producer · Listen &amp; Revise
                              </span>
                              .
                            </p>
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {/* AI Listening Verdict & Quick Fix Strip */}
                  {(activeCandidate.reviewMetrics ||
                    (activeCandidate.deadAirZones?.length ?? 0) > 0) && (() => {
                    const badTransitions = transitionsList
                      .map((t) => ({
                        t,
                        health: getSeamHealth(t.transitionId, activeCandidate),
                      }))
                      .filter((entry) => entry.health.tone === "bad");
                    const deadZones = activeCandidate.deadAirZones ?? [];
                    const blockingDeadZones = deadZones.filter(
                      (z) =>
                        z.durationSec >=
                        MEDLEY_QUALITY_THRESHOLDS.blockingDeadAirSec,
                    );
                    const warningDeadZones = deadZones.filter(
                      (z) =>
                        z.durationSec >= MEDLEY_QUALITY_THRESHOLDS.warnDeadAirSec &&
                        z.durationSec <
                          MEDLEY_QUALITY_THRESHOLDS.blockingDeadAirSec,
                    );
                    const canAddMoreDrafts =
                      !isFinalized &&
                      projection.candidateCount < projection.maximumCandidates;
                    const canTweakSeams =
                      Boolean(onFixTransitions) ||
                      (canAddMoreDrafts && Boolean(onFixTransition));
                    return (
                      <div className="relative mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-black/30 px-4 py-3 text-xs">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <span className="inline-flex items-center gap-1.5 font-semibold text-white">
                            <Sparkles className="h-3.5 w-3.5 text-[#52E7F2]" />
                            {activeCandidate.reviewSource === "gemini_decisions_audio"
                              ? "Gemini Decisions"
                              : "AI Listening"}
                          </span>
                          {activeCandidate.reviewMetrics && (
                            <>
                              <span className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-[#D6E0E2]">
                                Overall {activeCandidate.reviewMetrics.overallScore}/100
                              </span>
                              <span className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-[#B7C3C6]">
                                Transitions {activeCandidate.reviewMetrics.transitionSmoothness}%
                              </span>
                            </>
                          )}
                          {blockingDeadZones.length > 0 && (
                            <span className="rounded-md border border-rose-400/35 bg-rose-500/15 px-2 py-0.5 font-medium text-rose-200">
                              {blockingDeadZones.length} dead-air zone{blockingDeadZones.length === 1 ? "" : "s"} ({blockingDeadZones[0].durationSec.toFixed(1)}s at {formatDuration(blockingDeadZones[0].startSec)})
                            </span>
                          )}
                          {blockingDeadZones.length === 0 &&
                            warningDeadZones.length > 0 && (
                              <span className="rounded-md border border-amber-300/35 bg-amber-400/10 px-2 py-0.5 font-medium text-amber-200">
                                {warningDeadZones.length} brief pause{warningDeadZones.length === 1 ? "" : "s"} ({warningDeadZones[0].durationSec.toFixed(1)}s at {formatDuration(warningDeadZones[0].startSec)})
                              </span>
                            )}
                          {badTransitions.length > 0 && (
                            <span className="text-rose-200">
                              Flagged:{" "}
                              {badTransitions
                                .map(
                                  ({ t, health }) =>
                                    `T${t.previewNumber}${health.badgeText ? ` (${health.badgeText})` : ""}`,
                                )
                                .join(" · ")}
                            </span>
                          )}
                        </div>
                        {canTweakSeams && badTransitions.length > 0 && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setQueuedTweaks((prev) => {
                                const next = { ...prev };
                                for (const { t, health } of badTransitions) {
                                  next[t.transitionId] =
                                    health.suggestedPreset ?? "level_match_seam";
                                }
                                return next;
                              });
                            }}
                            className="compact-control inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-rose-300/40 bg-rose-400/15 px-3 py-1.5 text-xs font-semibold text-rose-100 transition hover:bg-rose-400/25 disabled:opacity-45"
                          >
                            <Wrench className="h-3.5 w-3.5" />
                            Queue All {badTransitions.length} Flagged Fix
                            {badTransitions.length === 1 ? "" : "es"}
                          </button>
                        )}
                      </div>
                    );
                  })()}

                  {/* Interactive Energy Waveform */}
                  <div className="relative mt-5">
                    <div
                      ref={waveformRef}
                      onClick={handleWaveformClick}
                      onMouseMove={handleWaveformMouseMove}
                      onMouseLeave={() => setHoverTime(null)}
                      className="group relative flex h-20 cursor-pointer select-none items-center gap-[3px] overflow-hidden rounded-xl border border-white/10 bg-black/40 px-3 transition hover:border-white/20"
                    >
                      {/* Shaded Dead-Air Warning Zones */}
                      {(activeCandidate.deadAirZones ?? []).map((zone) => {
                        const leftPct = Math.max(
                          0,
                          Math.min(100, (zone.startSec / totalEffectiveDuration) * 100),
                        );
                        const widthPct = Math.max(
                          1.2,
                          Math.min(
                            100 - leftPct,
                            (zone.durationSec / totalEffectiveDuration) * 100,
                          ),
                        );
                        return (
                          <div
                            key={`dead-${zone.startSec}-${zone.endSec}`}
                            style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                            title={`Dead/near-silent audio: ${formatDuration(zone.startSec)}–${formatDuration(zone.endSec)} (${zone.durationSec.toFixed(1)}s)`}
                            className="pointer-events-none absolute inset-y-0 z-10 border-x border-rose-400/50 bg-rose-500/20"
                          />
                        );
                      })}

                      {waveformHeights.map((height, index) => {
                        const barRatio = index / waveformHeights.length;
                        const isPlayed = barRatio <= progressRatio;
                        return (
                          <span
                            key={`${activeCandidate.candidateId}-${index}`}
                            className={`min-w-[2px] flex-1 rounded-full transition-colors duration-150 ${
                              isPlayed
                                ? "bg-[#52E7F2] shadow-[0_0_8px_rgba(82,231,242,0.4)]"
                                : "bg-white/20 group-hover:bg-white/30"
                            }`}
                            style={{ height: `${height}%` }}
                          />
                        );
                      })}

                      {/* Transition Marker Flags (color-coded by real seam health) */}
                      {transitionsList.map((t) => {
                        const markerLeft = Math.min(
                          96,
                          Math.max(4, (t.timelineStartSec / totalEffectiveDuration) * 100),
                        );
                        const fromTitle = resolveTrackTitle(t.fromTrackId, libraryFiles);
                        const toTitle = resolveTrackTitle(t.toTrackId, libraryFiles);
                        const health = getSeamHealth(t.transitionId, activeCandidate);
                        const badgeClass =
                          health.tone === "bad"
                            ? "bg-rose-400 text-black group-hover/flag:bg-rose-300"
                            : health.tone === "good"
                              ? "bg-emerald-300 text-black group-hover/flag:bg-emerald-200"
                              : "bg-[#F7B955] text-black group-hover/flag:bg-[#FFD182]";
                        const stemClass =
                          health.tone === "bad"
                            ? "bg-rose-400/55 group-hover/flag:bg-rose-400"
                            : health.tone === "good"
                              ? "bg-emerald-300/45 group-hover/flag:bg-emerald-300"
                              : "bg-[#F7B955]/45 group-hover/flag:bg-[#F7B955]";
                        return (
                          <button
                            key={t.transitionId}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              jumpToTransition(t.timelineStartSec);
                            }}
                            style={{ left: `${markerLeft}%` }}
                            className="compact-control group/flag absolute inset-y-0 z-20 flex -translate-x-1/2 flex-col items-center justify-between py-1 focus:outline-none"
                            title={`Transition ${t.previewNumber} (${formatDuration(t.timelineStartSec)}): ${fromTitle} → ${toTitle}${health.badgeText ? ` · ${health.badgeText}` : ""}`}
                            aria-label={`Jump to Transition ${t.previewNumber}: ${fromTitle} to ${toTitle} at ${formatDuration(t.timelineStartSec)}`}
                          >
                            <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold shadow-md transition group-hover/flag:scale-110 ${badgeClass}`}>
                              T{t.previewNumber}
                            </span>
                            <span className={`w-0.5 flex-1 transition ${stemClass}`} />
                          </button>
                        );
                      })}

                      {/* Playhead */}
                      <div
                        style={{ left: `${progressRatio * 100}%` }}
                        className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow-[0_0_10px_white]"
                      />

                      {hoverTime !== null && (
                        <div
                          style={{
                            left: `${(hoverTime / totalEffectiveDuration) * 100}%`,
                          }}
                          className="pointer-events-none absolute top-1 z-30 -translate-x-1/2 rounded border border-[#52E7F2]/40 bg-[#0A1619] px-2 py-0.5 text-[10px] font-semibold text-[#8DEBF1] shadow-lg"
                        >
                          {formatDuration(hoverTime)}
                        </div>
                      )}
                    </div>

                    {/* Proportional Song Share Timeline (click any song to jump straight to it) */}
                    {trackSegments.length > 0 && (
                      <div
                        className="mt-2 flex gap-1 overflow-hidden rounded-lg"
                        aria-label="Song timeline segments"
                      >
                        {trackSegments.map((seg) => {
                          const widthPct = Math.max(
                            6,
                            (seg.durationSec / totalEffectiveDuration) * 100,
                          );
                          const isCurrent = currentTrackSegment?.index === seg.index;
                          const styleTone =
                            SEGMENT_ACCENT_STYLES[seg.index % SEGMENT_ACCENT_STYLES.length];
                          return (
                            <button
                              key={`seg-${seg.index}-${seg.trackId}`}
                              type="button"
                              onClick={() => {
                                setSeamTourIndex(null);
                                seekTo(seg.startSec);
                                if (!isPlaying && audioRef.current) {
                                  audioRef.current.play().catch(() => {});
                                  setIsPlaying(true);
                                }
                              }}
                              style={{ width: `${widthPct}%` }}
                              title={`${seg.title} (${formatDuration(seg.startSec)}–${formatDuration(seg.endSec)}, ${formatDuration(seg.durationSec)})`}
                              className={`compact-control flex h-7 min-w-0 items-center justify-between gap-1.5 rounded-md border px-2 text-left text-[11px] transition ${styleTone} ${
                                isCurrent
                                  ? "ring-1 ring-white/70 brightness-125"
                                  : "opacity-75 hover:opacity-100"
                              }`}
                            >
                              <span className="truncate font-medium">{seg.title}</span>
                              <span className="hidden shrink-0 font-mono text-[10px] opacity-80 md:inline">
                                {formatDuration(seg.durationSec)}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* Controls Bar */}
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <button
                          type="button"
                          onClick={togglePlay}
                          disabled={!activeCandidate.audioIntegrityVerified}
                          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#52E7F2] text-[#041215] shadow-[0_4px_16px_rgba(82,231,242,0.3)] transition hover:scale-105 hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#52E7F2] disabled:opacity-40"
                          aria-label={isPlaying ? "Pause" : "Play"}
                        >
                          {isPlaying ? (
                            <Pause className="h-5 w-5 fill-current" />
                          ) : (
                            <Play className="ml-0.5 h-5 w-5 fill-current" />
                          )}
                        </button>

                        <div className="min-w-0">
                          <div className="font-mono text-sm font-semibold tracking-wide text-white">
                            <span>{formatDuration(currentTime)}</span>
                            <span className="text-[#677579]"> / </span>
                            <span className="text-[#9BA7AA]">{formatDuration(totalEffectiveDuration)}</span>
                          </div>
                          {currentTrackSegment && (
                            <div className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-[#9AB0B5]">
                              <Music2 className="h-3 w-3 shrink-0 text-[#52E7F2]" />
                              <span className="truncate font-medium text-[#DCE6E8]">
                                {currentTrackSegment.title}
                              </span>
                              <span className="shrink-0 text-[11px] text-[#758387]">
                                ({currentTrackSegment.index + 1}/{trackSegments.length})
                              </span>
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={handleCopyTracklist}
                          className="compact-control inline-flex h-9 items-center gap-2 rounded-lg border border-white/15 bg-white/[0.04] px-3 text-xs font-medium text-[#C8D0D2] transition hover:border-white/30 hover:bg-white/[0.08] hover:text-white"
                        >
                          {copiedTracklist ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-emerald-400" />
                              <span className="font-semibold text-emerald-300">Copied tracklist</span>
                            </>
                          ) : (
                            <>
                              <ListMusic className="h-3.5 w-3.5 text-[#52E7F2]" />
                              <span>Copy tracklist</span>
                            </>
                          )}
                        </button>

                        <div className="flex items-center gap-2 pl-1">
                          <button
                            type="button"
                            onClick={toggleMute}
                            className="compact-control p-1 text-[#8B989B] transition hover:text-white"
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

                    {/* Unified Transition Jump Cards (readable From → To + health pill + staged batch Tweak) */}
                    {transitionsList.length > 0 && (() => {
                      const canAddMoreDrafts =
                        !isFinalized &&
                        projection.candidateCount < projection.maximumCandidates;
                      const canTweakSeams =
                        Boolean(onFixTransitions) ||
                        (canAddMoreDrafts && Boolean(onFixTransition));
                      const canCommitQueued =
                        queuedEntries.length > 0 &&
                        (Boolean(onFixTransitions) ||
                          (Boolean(onFixTransition) &&
                            queuedEntries.length === 1));
                      return (
                        <>
                          <div className="mt-4 grid items-start gap-2 sm:grid-cols-2">
                            {transitionsList.map((t) => {
                              const fromTitle = resolveTrackTitle(t.fromTrackId, libraryFiles);
                              const toTitle = resolveTrackTitle(t.toTrackId, libraryFiles);
                              const health = getSeamHealth(t.transitionId, activeCandidate);
                              const isFixOpen = openFixTransitionId === t.transitionId;
                              const queuedPreset = queuedTweaks[t.transitionId] ?? null;
                              const borderTone = queuedPreset
                                ? "border-[#52E7F2]/45 bg-[#52E7F2]/[0.06]"
                                : health.tone === "bad"
                                  ? "border-rose-400/35 bg-rose-500/[0.06]"
                                  : health.tone === "warn"
                                    ? "border-[#F7B955]/25 bg-black/30"
                                    : "border-white/12 bg-black/30";
                              const badgeTone =
                                health.tone === "bad"
                                  ? "text-rose-300"
                                  : health.tone === "good"
                                    ? "text-emerald-300"
                                    : "text-[#F7B955]";
                              return (
                                <div
                                  key={`jump-${t.transitionId}`}
                                  className={`rounded-xl border transition ${borderTone}`}
                                >
                                  <div className="flex items-start justify-between gap-2 px-3 py-2">
                                    <div className="min-w-0 flex-1">
                                      <button
                                        type="button"
                                        onClick={() => jumpToTransition(t.timelineStartSec)}
                                        className="compact-control w-full text-left text-xs text-[#C8D1D4] transition hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#52E7F2]"
                                        aria-label={`Jump to Transition ${t.previewNumber} between ${fromTitle} and ${toTitle} at ${formatDuration(t.timelineStartSec)}`}
                                      >
                                        <div className="flex flex-wrap items-center gap-1.5">
                                          <span className={`shrink-0 font-bold ${badgeTone}`}>
                                            T{t.previewNumber}
                                          </span>
                                          <span className="font-mono text-[11px] text-[#7F8A8E]">
                                            {formatDuration(t.timelineStartSec)}
                                          </span>
                                          <span className="rounded bg-white/8 px-1.5 py-0.5 text-[10px] text-[#AAB4B7]">
                                            {humanizeTransitionStyle(t.style)}
                                          </span>
                                          {health.badgeText && (
                                            <span
                                              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                                health.tone === "bad"
                                                  ? "bg-rose-400/20 text-rose-200"
                                                  : health.tone === "good"
                                                    ? "bg-emerald-400/15 text-emerald-200"
                                                    : "bg-amber-400/15 text-amber-200"
                                              }`}
                                            >
                                              {health.badgeText}
                                            </span>
                                          )}
                                        </div>
                                        <div className="mt-1 flex items-center gap-1.5 text-xs text-white">
                                          <span className="truncate font-medium" title={fromTitle}>
                                            {fromTitle}
                                          </span>
                                          <span className="shrink-0 text-[#52E7F2]">→</span>
                                          <span className="truncate font-medium" title={toTitle}>
                                            {toTitle}
                                          </span>
                                        </div>
                                      </button>
                                      {queuedPreset && (
                                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                                          <span className="inline-flex items-center gap-1 rounded-md border border-[#52E7F2]/45 bg-[#52E7F2]/15 px-2 py-0.5 text-[10px] font-semibold text-[#A8F3F8]">
                                            Queued: {getPresetLabel(queuedPreset)}
                                            <button
                                              type="button"
                                              disabled={busy}
                                              onClick={() => removeQueuedTweak(t.transitionId)}
                                              aria-label={`Remove queued tweak for Transition ${t.previewNumber}`}
                                              className="compact-control ml-0.5 inline-flex items-center justify-center rounded hover:text-white disabled:opacity-40"
                                            >
                                              <X className="h-3 w-3" />
                                            </button>
                                          </span>
                                        </div>
                                      )}
                                    </div>
                                    {canTweakSeams && (
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() =>
                                          setOpenFixTransitionId(
                                            isFixOpen ? null : t.transitionId,
                                          )
                                        }
                                        title={`Queue a tweak for Transition ${t.previewNumber}`}
                                        className={`compact-control inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold transition disabled:opacity-40 ${
                                          queuedPreset
                                            ? "border-[#52E7F2]/55 bg-[#52E7F2]/18 text-[#A8F3F8] hover:bg-[#52E7F2]/28"
                                            : isFixOpen || health.tone === "bad"
                                              ? "border-rose-300/40 bg-rose-400/15 text-rose-100 hover:bg-rose-400/25"
                                              : "border-white/12 bg-white/[0.04] text-[#9EB0B5] hover:border-white/25 hover:text-white"
                                        }`}
                                      >
                                        <Wrench className="h-3 w-3" />
                                        Tweak
                                      </button>
                                    )}
                                  </div>
                                  {isFixOpen && canTweakSeams && (
                                    <div className="border-t border-white/10 bg-black/35 px-3 py-2">
                                      <div className="mb-1.5 text-[11px] text-[#8E9CA0]">
                                        Queue a tweak for T{t.previewNumber} (combine multiple seams before rendering):
                                      </div>
                                      <div className="flex flex-wrap gap-1.5">
                                        {QUICK_FIX_PRESETS.map(({ preset, label }) => {
                                          const isQueued = queuedPreset === preset;
                                          return (
                                            <button
                                              key={preset}
                                              type="button"
                                              disabled={busy}
                                              onClick={() =>
                                                toggleQueuedTweak(t.transitionId, preset)
                                              }
                                              className={`compact-control rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                                                isQueued
                                                  ? "border-[#52E7F2] bg-[#52E7F2]/25 text-white ring-1 ring-[#52E7F2]/40"
                                                  : health.suggestedPreset === preset
                                                    ? "border-[#52E7F2]/50 bg-[#52E7F2]/12 text-[#B4F6FA] hover:bg-[#52E7F2]/22"
                                                    : "border-white/12 bg-white/[0.04] text-[#C8D0D2] hover:border-white/30 hover:text-white"
                                              }`}
                                            >
                                              {label}
                                            </button>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>

                          {/* Staged Batch Tweak Commit Bar */}
                          {queuedEntries.length > 0 && canTweakSeams && (
                            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#52E7F2]/35 bg-[#091C21]/90 px-4 py-3 text-xs shadow-[0_12px_32px_rgba(0,0,0,0.28)]">
                              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                                <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide text-[#8DEBF1]">
                                  Queued tweaks:
                                </span>
                                {queuedEntries.map((entry) => (
                                  <span
                                    key={`chip-${entry.transitionId}`}
                                    className="inline-flex items-center gap-1 rounded-md border border-[#52E7F2]/40 bg-[#52E7F2]/15 px-2 py-1 text-[11px] font-medium text-[#C8F7FA]"
                                  >
                                    <span>
                                      {entry.previewNumber != null
                                        ? `T${entry.previewNumber}`
                                        : entry.transitionId}
                                      : {getPresetLabel(entry.preset)}
                                    </span>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() =>
                                        removeQueuedTweak(entry.transitionId)
                                      }
                                      aria-label={`Remove ${
                                        entry.previewNumber != null
                                          ? `T${entry.previewNumber}`
                                          : entry.transitionId
                                      } tweak`}
                                      className="compact-control ml-0.5 inline-flex items-center justify-center rounded hover:text-white disabled:opacity-40"
                                    >
                                      <X className="h-3 w-3" />
                                    </button>
                                  </span>
                                ))}
                              </div>
                              <div className="flex shrink-0 flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => setQueuedTweaks({})}
                                  className="compact-control inline-flex h-9 items-center rounded-lg border border-white/15 px-3 text-xs font-medium text-[#9EB0B5] transition hover:border-white/30 hover:text-white disabled:opacity-40"
                                >
                                  Clear all
                                </button>
                                <button
                                  type="button"
                                  disabled={busy || !canCommitQueued}
                                  onClick={() => {
                                    const tweaksArray = queuedEntries.map(
                                      ({ transitionId, preset }) => ({
                                        transitionId,
                                        preset,
                                      }),
                                    );
                                    setQueuedTweaks({});
                                    setOpenFixTransitionId(null);
                                    if (onFixTransitions) {
                                      onFixTransitions(
                                        tweaksArray,
                                        activeCandidate.candidateId,
                                      );
                                    } else if (
                                      onFixTransition &&
                                      tweaksArray.length === 1
                                    ) {
                                      onFixTransition(
                                        tweaksArray[0].transitionId,
                                        tweaksArray[0].preset,
                                      );
                                    }
                                  }}
                                  className="compact-control inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#52E7F2] px-4 text-xs font-bold text-[#041215] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
                                >
                                  <Wrench className="h-3.5 w-3.5" />
                                  {canAddMoreDrafts
                                    ? `Apply ${queuedEntries.length} Tweak${queuedEntries.length === 1 ? "" : "s"} & Render Draft ${projection.candidateCount + 1}`
                                    : `Apply ${queuedEntries.length} Tweak${queuedEntries.length === 1 ? "" : "s"} (New Session)`}
                                </button>
                              </div>
                            </div>
                          )}
                        </>
                      );
                    })()}

                    {/* Audio-Aware AI Producer: Listen to real transition clips + user critique */}
                    {onApplyProducerPlan && transitionsList.length > 0 && (
                      <div className="mt-5 rounded-xl border border-[#52E7F2]/25 bg-gradient-to-br from-[#0E1E22]/90 via-black/40 to-black/50 p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#52E7F2]/35 bg-[#52E7F2]/15 text-[#7AEFF6]">
                              <Headphones className="h-3.5 w-3.5" />
                            </span>
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="text-xs font-semibold text-white">
                                  AI Producer · Listen &amp; Revise
                                </span>
                                <span className="rounded-full border border-[#52E7F2]/30 bg-[#52E7F2]/10 px-2 py-0.5 text-[10px] font-medium text-[#8DEBF1]">
                                  Listens to your {transitionsList.length} transition clips
                                </span>
                              </div>
                              <p className="text-[11px] text-[#8E9B9F]">
                                Tell the AI what sounded great and what went wrong—it listens to the real audio clips and picks better local transitions for the next draft.
                              </p>
                            </div>
                          </div>
                        </div>

                        {/* Quick per-seam Keep / Redo pills */}
                        <div className="mt-3 flex flex-wrap items-center gap-1.5">
                          <span className="text-[10px] font-semibold uppercase tracking-wider text-[#7A878B] mr-1">
                            Tap seams:
                          </span>
                          {transitionsList.map((t) => {
                            const rating = producerRatings[t.transitionId] ?? "neutral";
                            return (
                              <button
                                key={`producer-rate-${t.transitionId}`}
                                type="button"
                                disabled={producerBusy || busy}
                                onClick={() => cycleProducerRating(t.transitionId)}
                                title={`Click to toggle T${t.previewNumber} between Neutral, Keep, and Redo`}
                                className={`compact-control inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                                  rating === "keep"
                                    ? "border-emerald-400/55 bg-emerald-500/20 text-emerald-200"
                                    : rating === "redo"
                                      ? "border-rose-400/55 bg-rose-500/20 text-rose-200"
                                      : "border-white/12 bg-white/[0.04] text-[#A4B0B4] hover:border-white/25 hover:text-white"
                                }`}
                              >
                                {rating === "keep" ? (
                                  <ThumbsUp className="h-3 w-3" />
                                ) : rating === "redo" ? (
                                  <ThumbsDown className="h-3 w-3" />
                                ) : null}
                                T{t.previewNumber}
                                {rating === "keep"
                                  ? " Keep"
                                  : rating === "redo"
                                    ? " Redo"
                                    : ""}
                              </button>
                            );
                          })}
                        </div>

                        {/* Plain-English critique input */}
                        <div className="mt-3">
                          <textarea
                            rows={2}
                            value={producerFeedback}
                            disabled={producerBusy || busy}
                            onChange={(e) => {
                              setProducerFeedback(e.target.value);
                              setProducerError(null);
                            }}
                            placeholder={
                              transitionsList.length > 1
                                ? `Example: "${transitionsList
                                    .slice(0, -1)
                                    .map((t) => `T${t.previewNumber}`)
                                    .join(", ")} were abrupt or started at 0:00, but T${transitionsList.length} was smooth. Keep T${transitionsList.length} and make the rest blend like it."`
                                : `Example: "T1 felt abrupt — switch to a smoother mid-song 5s blend."`
                            }
                            className="w-full rounded-lg border border-white/12 bg-black/50 px-3 py-2 text-xs leading-relaxed text-white placeholder-[#687579] focus:border-[#52E7F2]/60 focus:outline-none"
                          />
                          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                disabled={producerBusy || busy}
                                onClick={() =>
                                  setProducerFeedback(
                                    "Fix abrupt cuts and avoid song outros or 0:00 cold starts — use smooth mid-song DJ blends.",
                                  )
                                }
                                className="compact-control rounded-md border border-white/10 bg-white/[0.03] px-2 py-1 text-[10px] text-[#9AA8AC] hover:border-white/25 hover:text-white"
                              >
                                + Smooth mid-song blends
                              </button>
                              <button
                                type="button"
                                disabled={producerBusy || busy}
                                onClick={() =>
                                  setProducerFeedback(
                                    "Make transitions longer and smoother (5–7s harmonic blends) with no dead air.",
                                  )
                                }
                                className="compact-control rounded-md border border-white/10 bg-white/[0.03] px-2 py-1 text-[10px] text-[#9AA8AC] hover:border-white/25 hover:text-white"
                              >
                                + Longer blends, no dead air
                              </button>
                            </div>
                            <button
                              type="button"
                              disabled={producerBusy || busy}
                              onClick={() => void handleAskAudioProducer()}
                              className="compact-control inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#52E7F2]/50 bg-[#52E7F2]/15 px-3.5 py-1.5 text-xs font-semibold text-[#B4F6FA] transition hover:bg-[#52E7F2]/25 disabled:opacity-45"
                            >
                              {producerBusy ? (
                                <>
                                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                                  Listening to {transitionsList.length} clips…
                                </>
                              ) : (
                                <>
                                  <Sparkles className="h-3.5 w-3.5" />
                                  Listen &amp; Plan Next Draft
                                </>
                              )}
                            </button>
                          </div>
                        </div>

                        {producerError && (
                          <div
                            role="alert"
                            className="mt-3 flex items-start gap-2 rounded-lg border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
                          >
                            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            <span>{producerError}</span>
                          </div>
                        )}

                        {/* Producer Diagnosis & Proposed Changes Preview */}
                        {producerPlan && (
                          <div className="mt-4 rounded-xl border border-white/12 bg-black/55 p-3.5 space-y-3">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="space-y-1">
                                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#8DEBF1]">
                                  What the AI Producer heard
                                </div>
                                <p className="text-xs leading-relaxed text-[#E3EAEB]">
                                  {producerPlan.overallDiagnosis}
                                </p>
                                {producerPlan.referenceLesson && (
                                  <p className="text-[11px] text-emerald-300/90">
                                    Reference insight: {producerPlan.referenceLesson}
                                  </p>
                                )}
                              </div>
                              <span className="shrink-0 rounded-md border border-white/10 bg-white/[0.04] px-2 py-1 font-mono text-[10px] text-[#8E9B9F]">
                                {producerPlan.listeningReceipt.model} ·{" "}
                                {producerPlan.listeningReceipt.clipsSent} clips ·{" "}
                                {(producerPlan.listeningReceipt.latencyMs / 1000).toFixed(1)}s
                              </span>
                            </div>

                            <div className="space-y-1.5">
                              {producerPlan.changes.map((chg) => (
                                <div
                                  key={`chg-${chg.transitionId}`}
                                  className="rounded-lg border border-white/10 bg-white/[0.025] px-3 py-2 text-[11px]"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex items-center gap-2">
                                      <span className="font-mono font-bold text-white">
                                        T{chg.transitionNumber}
                                      </span>
                                      <span
                                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                          chg.action === "keep"
                                            ? "border border-emerald-400/35 bg-emerald-500/15 text-emerald-200"
                                            : "border border-[#52E7F2]/35 bg-[#52E7F2]/15 text-[#9FF3F8]"
                                        }`}
                                      >
                                        {chg.action === "keep" ? "Locked" : "Revised"}
                                      </span>
                                      <span className="truncate text-[#9BA8AC]">
                                        {getCleanTitle(chg.fromTrackName)} →{" "}
                                        {getCleanTitle(chg.toTrackName)}
                                      </span>
                                    </div>
                                    <span className="font-mono text-[10px] text-[#8DEBF1]">
                                      {chg.action === "keep"
                                        ? `${chg.after.duration}s ${chg.after.style.replaceAll("_", " ")}`
                                        : `${chg.before.duration}s ${chg.before.style.replaceAll("_", " ")} (${formatDuration(chg.before.fromExitSec)}→${formatDuration(chg.before.toEntrySec)}) → ${chg.after.duration}s ${chg.after.style.replaceAll("_", " ")} (${formatDuration(chg.after.fromExitSec)}→${formatDuration(chg.after.toEntrySec)})`}
                                    </span>
                                  </div>
                                  <p className="mt-1 text-[#B6C2C5]">
                                    <span className="text-[#7E8C90]">Heard:</span> {chg.heardIssue}
                                  </p>
                                  <p className="mt-0.5 text-[#D8E2E4]">
                                    <span className="text-[#7E8C90]">Plan:</span> {chg.plannedFix}
                                  </p>
                                </div>
                              ))}
                            </div>

                            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => setProducerPlan(null)}
                                className="compact-control min-h-9 rounded-lg border border-white/12 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-[#C5D0D3] hover:bg-white/[0.1] hover:text-white"
                              >
                                Edit feedback
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  onApplyProducerPlan(
                                    producerPlan.proposedPlan,
                                    producerPlan.overallDiagnosis,
                                  )
                                }
                                className="compact-control inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[#52E7F2] px-4 py-1.5 text-xs font-bold text-[#051214] transition hover:bg-[#74EFF8] disabled:opacity-45"
                              >
                                <Sparkles className="h-3.5 w-3.5" />
                                {!isFinalized &&
                                projection.candidateCount <
                                  projection.maximumCandidates
                                  ? `Render Draft ${projection.candidateCount + 1}`
                                  : "Render Revised Mix (New Session)"}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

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

                  {/* Single Consolidated Decision Bar */}
                  {!isFinalized && (
                    <div className="mt-6 border-t border-white/10 pt-5 space-y-4">
                      {canSubmitNewPreference && (
                        <details className="group">
                          <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-3 text-xs font-semibold text-[#8DEBF1] hover:text-white [&::-webkit-details-marker]:hidden">
                            <span>Tell the app about your taste (optional)</span>
                            <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" />
                          </summary>
                          <p className="mt-1.5 text-xs leading-5 text-[#7F8A8E]">
                            Tag what influenced your decision before clicking a button below. Playback alone never changes your taste profile.
                          </p>
                          <div
                            className="mt-2.5 flex flex-wrap gap-2"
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
                                  className={`compact-control min-h-9 rounded-full border px-3 py-1 text-xs transition ${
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

                      {error && (
                        <div
                          role="alert"
                          className="mb-3 flex items-start gap-2.5 rounded-xl border border-red-300/25 bg-red-300/[0.08] px-3.5 py-2.5 text-xs text-red-100"
                        >
                          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-300" />
                          <span>{error}</span>
                        </div>
                      )}
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-white">
                            Listening to Draft {activeCandidate.draftNumber}
                          </div>
                          <div className="mt-0.5 text-xs text-[#7F8A8E]">
                            {activeCandidate.humanPreferenceDecision === "rejected"
                              ? "Marked as not your taste. Still preserved if you change your mind."
                              : canApprove
                                ? "Use Draft as Final verifies and exports this exact MP3."
                                : "This draft is preserved."}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2.5">
                          {onGenerateAlternateDraft &&
                            projection.candidateCount < projection.maximumCandidates && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={onGenerateAlternateDraft}
                                className="inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl border border-[#52E7F2]/35 bg-[#52E7F2]/[0.08] px-4 text-xs font-semibold text-[#A7F3F8] transition hover:bg-[#52E7F2]/15 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#52E7F2] disabled:cursor-not-allowed disabled:opacity-45"
                              >
                                <Plus className="h-4 w-4" />
                                Generate Draft {projection.candidateCount + 1}
                              </button>
                            )}
                          {canReject && (
                            <button
                              type="button"
                              disabled={busy || !activeCandidate.audioIntegrityVerified}
                              onClick={() => onReject(activeCandidate.candidateId, activePreferenceTags)}
                              className="inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl border border-rose-300/30 bg-rose-300/[0.08] px-4 text-xs font-semibold text-rose-100 transition hover:bg-rose-300/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-200 disabled:cursor-not-allowed disabled:opacity-45"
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
                              className="inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#29C8D5] to-[#63EAF2] px-6 text-sm font-bold text-[#031012] shadow-[0_12px_32px_rgba(41,200,213,0.2)] transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8DF3F8] disabled:cursor-not-allowed disabled:opacity-45"
                            >
                              {busy ? (
                                <RefreshCw className="h-4 w-4 animate-spin" />
                              ) : (
                                <Star className="h-4 w-4 fill-current" />
                              )}
                              {busy
                                ? "Creating Final MP3..."
                                : activeCandidate.actions.includes("resume_finalization")
                                  ? "Resume Final Creation"
                                  : `Use Draft ${activeCandidate.draftNumber} as Final`}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                  {isFinalized && projection.final && (
                    <div className="mt-5 flex flex-col gap-3 border-t border-white/10 pt-4 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-emerald-200">
                          Final Medley MP3 Ready
                        </div>
                        <div className="mt-0.5 text-xs text-[#7F8A8E]">
                          Verified full audio file saved and ready to download.
                        </div>
                      </div>
                      <a
                        href={projection.final.downloadUrl}
                        download
                        className="inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl bg-emerald-300 px-6 text-sm font-bold text-[#07120F] transition hover:bg-emerald-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-200"
                      >
                        <Download className="h-4 w-4" /> Download Final MP3
                      </a>
                    </div>
                  )}
                </div>

                {/* Transition Previews Accordion */}
                <TransitionPreviewList candidate={activeCandidate} libraryFiles={libraryFiles} />

                {/* Quiet Footer: Keyboard Shortcuts + Collapsible Technical Details */}
                <div className="border-t border-white/10 px-5 sm:px-8">
                  <div className="hidden items-center justify-between py-2.5 text-[11px] text-[#6E7B7F] sm:flex">
                    <span>
                      Shortcuts: <kbd className="rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-mono text-[#9AA8AC]">Space</kbd> play/pause ·{" "}
                      <kbd className="rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-mono text-[#9AA8AC]">←/→</kbd> ±5s ·{" "}
                      <kbd className="rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-mono text-[#9AA8AC]">[ / ]</kbd> transitions
                      {projection.candidates.length > 1 && (
                        <>
                          {" "}· <kbd className="rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-mono text-[#9AA8AC]">1–{projection.candidates.length}</kbd> switch drafts
                        </>
                      )}
                    </span>
                  </div>
                  <TechnicalDetails candidate={activeCandidate} />
                </div>
              </article>
            )}

            {/* Start-over Footer Card */}
            {activeCandidate && !isFinalized && onDiscard && (
              <div className="mt-5 flex flex-col gap-3 rounded-2xl border border-white/10 bg-[#0A0F12] p-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                <div className="text-xs text-[#8D989C]">
                  Want to start over with different settings or tracks?
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleConfirmDiscard}
                  className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl border border-red-500/40 bg-red-500/10 px-4 text-xs font-semibold text-red-200 transition hover:border-red-400/60 hover:bg-red-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-300 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Trash2 className="h-4 w-4" />
                  Discard All Drafts
                </button>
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
                onClick={handleConfirmDiscard}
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
