import { z } from "zod";
import type { MedleyDesignPayload } from "./medleyIntelligence";
import {
  planGlobalTrackJourneys,
  type GlobalJourneyScore,
} from "./medleyJourneyPlanner";

export const AI_BEST_MIX_DIRECTIONS = [
  "smooth_journey",
  "dynamic_arc",
  "tasteful_contrast",
] as const;

export type AiBestMixDirection = (typeof AI_BEST_MIX_DIRECTIONS)[number];
export type AiBestMixTrackPriority = "must" | "prefer" | "optional";

export type AiBestMixCurationOption = {
  optionId: string;
  direction: AiBestMixDirection;
  selectedTrackIds: string[];
  compatibilityScore: number;
  journeyScore: GlobalJourneyScore;
  rationale: string[];
};

export const AiBestMixCurationChoiceSchema = z.strictObject({
  schemaVersion: z.literal(1),
  optionId: z.string().trim().min(1).max(100),
  reason: z.string().trim().min(1).max(1_000),
});

export type AiBestMixCurationChoice = z.infer<
  typeof AiBestMixCurationChoiceSchema
>;

export function maxPossibleSubsetMedleyDurationSec(
  design: MedleyDesignPayload,
  trackIds: string[],
  targetDurationSec: number,
  finalTailSec = 30,
  crossfadeSec = 4,
): number {
  const byId = new Map(
    design.tracks.map((track) => [track.trackId, Math.max(0, track.durationSec || 0)]),
  );
  const durations = trackIds
    .map((trackId) => byId.get(trackId) ?? 0)
    .filter((duration) => duration > 0)
    .sort((a, b) => b - a);
  if (durations.length < 2) return 0;
  const maxSegmentSec =
    durations.length >= 3 && targetDurationSec > 0
      ? targetDurationSec * (targetDurationSec >= 180 ? 0.6 : 0.8)
      : Infinity;
  let total = 0;
  for (let index = 0; index < durations.length - 1; index++) {
    total += Math.min(durations[index], maxSegmentSec);
  }
  total += Math.min(durations.at(-1)!, finalTailSec);
  total -= (durations.length - 1) * crossfadeSec;
  return Math.max(0, total);
}

export function buildAiBestMixCurationOptions(
  design: MedleyDesignPayload,
  input: {
    targetDurationMinutes: number;
    minimumTracks: number;
    maximumTracks: number;
    trackPriorities?: Record<string, AiBestMixTrackPriority>;
  },
): AiBestMixCurationOption[] {
  const poolIds = design.tracks.map((track) => track.trackId);
  if (poolIds.length < 2) return [];
  const priorities = input.trackPriorities ?? {};
  const mustIds = poolIds.filter((trackId) => priorities[trackId] === "must");
  const minimum = Math.max(
    2,
    Math.min(poolIds.length, Math.round(input.minimumTracks || 2)),
  );
  const maximum = Math.min(
    poolIds.length,
    Math.max(
      minimum,
      mustIds.length,
      Math.round(input.maximumTracks || poolIds.length),
    ),
  );
  const targetDurationSec = Math.max(0, (input.targetDurationMinutes || 0) * 60);
  const toleranceSec = Math.max(5, targetDurationSec * 0.1);
  const minRequiredDurationSec = Math.max(0, targetDurationSec - toleranceSec);
  const trackIdsByDurationDesc = [...design.tracks]
    .sort((a, b) => (b.durationSec || 0) - (a.durationSec || 0))
    .map((track) => track.trackId);
  let effectiveMinimum = minimum;
  if (targetDurationSec > 0) {
    for (let count = minimum; count <= maximum; count++) {
      const longestSubset = trackIdsByDurationDesc.slice(0, count);
      if (
        maxPossibleSubsetMedleyDurationSec(
          design,
          longestSubset,
          targetDurationSec,
        ) >= minRequiredDurationSec
      ) {
        effectiveMinimum = count;
        break;
      }
    }
  }
  let rawJourneys = planGlobalTrackJourneys(design, {
    trackIds: poolIds,
    minimumTracks: effectiveMinimum,
    maximumTracks: maximum,
    targetDurationSec,
    trackPriorities: priorities,
    objectives: [...AI_BEST_MIX_DIRECTIONS],
    preferenceModel: design.preferenceModel,
    maximumJourneys: 12,
  });
  if (!rawJourneys.length && effectiveMinimum > minimum) {
    rawJourneys = planGlobalTrackJourneys(design, {
      trackIds: poolIds,
      minimumTracks: minimum,
      maximumTracks: maximum,
      targetDurationSec,
      trackPriorities: priorities,
      objectives: [...AI_BEST_MIX_DIRECTIONS],
      preferenceModel: design.preferenceModel,
      maximumJourneys: 12,
    });
  }
  const durationCompatibleJourneys =
    targetDurationSec > 0
      ? rawJourneys.filter(
          (journey) =>
            maxPossibleSubsetMedleyDurationSec(
              design,
              journey.orderedTrackIds,
              targetDurationSec,
            ) >= minRequiredDurationSec,
        )
      : rawJourneys;
  const journeys = durationCompatibleJourneys.length
    ? durationCompatibleJourneys
    : rawJourneys;
  return journeys.map((journey, index) => {
    const preferredIncluded = journey.orderedTrackIds.filter(
      (trackId) => priorities[trackId] === "prefer",
    ).length;
    return {
      optionId: `ai-best-mix-option-${index + 1}`,
      direction: journey.objective as AiBestMixDirection,
      selectedTrackIds: journey.orderedTrackIds,
      compatibilityScore: journey.score.overall,
      journeyScore: journey.score,
      rationale: [
        `${journey.orderedTrackIds.length} of ${poolIds.length} pool tracks selected.`,
        `${mustIds.length} must-include and ${preferredIncluded} preferred track(s) retained.`,
        `Complete-route scores: compatibility ${Math.round(journey.score.compatibility * 100)}, arc ${Math.round(journey.score.arc * 100)}, finale ${Math.round(journey.score.finale * 100)}, safety ${Math.round(journey.score.safety * 100)}.`,
        ...(design.preferenceModel?.activeEventCount
          ? [
              `Your explicit taste feedback contributed a bounded preference score of ${Math.round(journey.score.preference * 100)}; it never overrides safety or compatibility.`,
            ]
          : []),
        journey.objective === "smooth_journey"
          ? "Prioritizes a complete low-shock, tempo-compatible journey."
          : journey.objective === "dynamic_arc"
            ? "Prioritizes an intentional whole-medley energy build and strong finish."
            : "Prioritizes safe contrast across the complete route while penalizing risky joins.",
      ],
    };
  });
}
