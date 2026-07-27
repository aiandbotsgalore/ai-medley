import { z } from "zod";
import type { MedleyDesignPayload } from "./medleyIntelligence";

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

const clamp = (value: number, minimum: number, maximum: number) =>
  Math.min(maximum, Math.max(minimum, value));

function round(value: number) {
  return Math.round(value * 1_000) / 1_000;
}

function edgeScore(
  transition: MedleyDesignPayload["transitionMatrixSummary"][number],
  direction: AiBestMixDirection,
) {
  const scores = transition.scores;
  if (direction === "dynamic_arc") {
    return transition.score * 0.35 +
      scores.energyLift * 0.2 +
      scores.buildTransition * 0.15 +
      scores.finaleLaunch * 0.15 +
      scores.energyContinuity * 0.15;
  }
  if (direction === "tasteful_contrast") {
    return transition.score * 0.35 +
      scores.surpriseContrast * 0.25 +
      scores.energyContrast * 0.15 +
      scores.hardCut * 0.1 +
      (1 - scores.riskLevel) * 0.15;
  }
  return transition.score * 0.45 +
    scores.smoothBlend * 0.25 +
    scores.energyContinuity * 0.15 +
    scores.tempoCompatibility * 0.15;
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
  const poolSet = new Set(poolIds);
  const priorities = input.trackPriorities ?? {};
  const mustIds = poolIds.filter((trackId) => priorities[trackId] === "must");
  const minimum = clamp(Math.round(input.minimumTracks || 2), 2, poolIds.length);
  const maximum = clamp(
    Math.round(input.maximumTracks || poolIds.length),
    Math.max(minimum, mustIds.length),
    poolIds.length,
  );
  // Roughly 45–60 seconds per chosen song is a useful medley starting point;
  // the later arrangement validator still enforces the exact target timeline.
  const targetCount = clamp(
    Math.round((input.targetDurationMinutes * 60) / 52),
    minimum,
    maximum,
  );
  const candidateCounts = [...new Set([
    targetCount,
    clamp(targetCount - 1, minimum, maximum),
    clamp(targetCount + 1, minimum, maximum),
  ])];
  const bestEdge = new Map<
    string,
    MedleyDesignPayload["transitionMatrixSummary"][number]
  >();
  for (const transition of design.transitionMatrixSummary) {
    if (!poolSet.has(transition.fromTrackId) || !poolSet.has(transition.toTrackId)) continue;
    const key = `${transition.fromTrackId}\u0000${transition.toTrackId}`;
    const current = bestEdge.get(key);
    if (!current || transition.score > current.score) bestEdge.set(key, transition);
  }
  const averageEnergy = new Map(
    design.tracks.map((track) => [track.trackId, track.averageEnergy]),
  );
  const seedOrders: Record<AiBestMixDirection, string[]> = {
    smooth_journey: [...poolIds].sort(
      (a, b) => (averageEnergy.get(a) ?? 0) - (averageEnergy.get(b) ?? 0),
    ),
    dynamic_arc: [...poolIds].sort(
      (a, b) => (averageEnergy.get(a) ?? 0) - (averageEnergy.get(b) ?? 0),
    ),
    tasteful_contrast: [...poolIds].sort(
      (a, b) => (averageEnergy.get(b) ?? 0) - (averageEnergy.get(a) ?? 0),
    ),
  };

  const generated: AiBestMixCurationOption[] = [];
  for (const direction of AI_BEST_MIX_DIRECTIONS) {
    for (const count of candidateCounts) {
      for (const seed of seedOrders[direction]) {
        const ordered = [seed];
        let totalScore = 0;
        while (ordered.length < count) {
          const remaining = poolIds.filter((trackId) => !ordered.includes(trackId));
          const missingMust = mustIds.filter((trackId) => !ordered.includes(trackId));
          const availableSlots = count - ordered.length;
          const eligible = missingMust.length >= availableSlots ? missingMust : remaining;
          const previous = ordered.at(-1)!;
          const ranked = eligible
            .map((trackId) => {
              const transition = bestEdge.get(`${previous}\u0000${trackId}`);
              if (!transition) return null;
              const priorityBonus = priorities[trackId] === "prefer" ? 0.08 :
                priorities[trackId] === "must" ? 0.12 : 0;
              let directionBonus = 0;
              if (direction === "dynamic_arc") {
                directionBonus = Math.max(
                  0,
                  (averageEnergy.get(trackId) ?? 0) - (averageEnergy.get(previous) ?? 0),
                ) * 0.08;
              }
              return {
                trackId,
                score: edgeScore(transition, direction) + priorityBonus + directionBonus,
              };
            })
            .filter((entry): entry is { trackId: string; score: number } => Boolean(entry))
            .sort((a, b) => b.score - a.score);
          if (!ranked.length) break;
          ordered.push(ranked[0].trackId);
          totalScore += ranked[0].score;
        }
        if (
          ordered.length !== count ||
          mustIds.some((trackId) => !ordered.includes(trackId))
        ) continue;
        const preferredIncluded = ordered.filter(
          (trackId) => priorities[trackId] === "prefer",
        ).length;
        const compatibilityScore = round(
          totalScore / Math.max(1, ordered.length - 1) + preferredIncluded * 0.01,
        );
        generated.push({
          optionId: "pending",
          direction,
          selectedTrackIds: ordered,
          compatibilityScore,
          rationale: [
            `${ordered.length} of ${poolIds.length} pool tracks selected.`,
            `${mustIds.length} must-include and ${preferredIncluded} preferred track(s) retained.`,
            direction === "smooth_journey"
              ? "Prioritizes smooth, tempo-compatible, low-shock handoffs."
              : direction === "dynamic_arc"
                ? "Prioritizes an intentional energy build and strong finish."
                : "Prioritizes safe contrast and surprise while penalizing risky joins.",
          ],
        });
      }
    }
  }

  const seen = new Set<string>();
  return generated
    .sort((a, b) => b.compatibilityScore - a.compatibilityScore)
    .filter((option) => {
      const identity = option.selectedTrackIds.join("\u0000");
      if (seen.has(identity)) return false;
      seen.add(identity);
      return true;
    })
    .slice(0, 12)
    .map((option, index) => ({
      ...option,
      optionId: `ai-best-mix-option-${index + 1}`,
    }));
}

