import type {
  MedleyDesignPayload,
  SectionScore,
  TransitionScore,
} from "./medleyIntelligence";
import type { ArrangementPlan } from "../types/specialistWorkflow";
import {
  scoreLearnedJourneyPreference,
  type MedleyPreferenceModel,
} from "../types/medleyPreferences";

export const JOURNEY_OBJECTIVES = [
  "balanced_journey",
  "smooth_journey",
  "dynamic_arc",
  "tasteful_contrast",
] as const;

export type JourneyObjective = (typeof JOURNEY_OBJECTIVES)[number];

export type GlobalJourneyScore = {
  compatibility: number;
  opening: number;
  arc: number;
  pacing: number;
  finale: number;
  durationFit: number;
  safety: number;
  preference: number;
  originality: number;
  overall: number;
};

export type GlobalTrackJourney = {
  objective: JourneyObjective;
  orderedTrackIds: string[];
  transitions: TransitionScore[];
  estimatedDurationSec: number;
  score: GlobalJourneyScore;
};

export type ArrangementDistance = {
  order: number;
  transition: number;
  section: number;
  timing: number;
  character: number;
  total: number;
};

export type TrackPriority = "must" | "prefer" | "optional";

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

function round(value: number, digits = 4) {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

function average(values: number[]) {
  return values.length
    ? values.reduce((sum, value) => sum + value, 0) / values.length
    : 0;
}

function setDistance<T>(left: Set<T>, right: Set<T>) {
  const union = new Set([...left, ...right]);
  if (!union.size) return 0;
  const intersection = [...left].filter((value) => right.has(value)).length;
  return 1 - intersection / union.size;
}

function directedEdges(order: string[]) {
  return new Set(
    order.slice(0, -1).map((trackId, index) =>
      `${trackId}\u0000${order[index + 1]}`,
    ),
  );
}

export function measureTrackOrderDistance(left: string[], right: string[]) {
  if (!left.length && !right.length) return 0;
  const setDifference = setDistance(new Set(left), new Set(right));
  const maximumLength = Math.max(left.length, right.length, 1);
  const samePositions = Array.from(
    { length: maximumLength },
    (_, index) => left[index] === right[index],
  ).filter(Boolean).length;
  const positionDifference = 1 - samePositions / maximumLength;
  const adjacencyDifference = setDistance(
    directedEdges(left),
    directedEdges(right),
  );
  return round(
    clamp01(
      setDifference * 0.3 +
        positionDifference * 0.35 +
        adjacencyDifference * 0.35,
    ),
  );
}

function ratioDifference(left: unknown[], right: unknown[]) {
  const maximum = Math.max(left.length, right.length, 1);
  let different = 0;
  for (let index = 0; index < maximum; index++) {
    if (left[index] !== right[index]) different++;
  }
  return different / maximum;
}

export function measureArrangementDistance(
  left: ArrangementPlan,
  right: ArrangementPlan,
): ArrangementDistance {
  const leftTransitions = left.transitions;
  const rightTransitions = right.transitions;
  const transition = ratioDifference(
    leftTransitions.map((item) => item.transitionCandidateId ?? item.transitionId),
    rightTransitions.map((item) => item.transitionCandidateId ?? item.transitionId),
  );
  const section = average([
    ratioDifference(
      leftTransitions.map((item) => item.fromSectionId),
      rightTransitions.map((item) => item.fromSectionId),
    ),
    ratioDifference(
      leftTransitions.map((item) => item.toSectionId),
      rightTransitions.map((item) => item.toSectionId),
    ),
  ]);
  const maximumTransitions = Math.max(
    leftTransitions.length,
    rightTransitions.length,
    1,
  );
  let timingDifference = 0;
  let characterDifference = 0;
  for (let index = 0; index < maximumTransitions; index++) {
    const before = leftTransitions[index];
    const after = rightTransitions[index];
    if (!before || !after) {
      timingDifference += 1;
      characterDifference += 1;
      continue;
    }
    timingDifference += clamp01(
      (
        Math.abs(before.fromExitSec - after.fromExitSec) +
        Math.abs(before.toEntrySec - after.toEntrySec)
      ) / 12,
    );
    characterDifference += (
      before.style !== after.style ||
      before.duration !== after.duration ||
      before.beatAlign !== after.beatAlign
    ) ? 1 : 0;
  }
  const order = measureTrackOrderDistance(
    left.orderedTrackIds,
    right.orderedTrackIds,
  );
  const timing = timingDifference / maximumTransitions;
  const character = characterDifference / maximumTransitions;
  return {
    order,
    transition: round(transition),
    section: round(section),
    timing: round(timing),
    character: round(character),
    total: round(
      clamp01(
        order * 0.3 +
          transition * 0.25 +
          section * 0.15 +
          timing * 0.15 +
          character * 0.15,
      ),
    ),
  };
}

export function minimumMaterialArrangementDistance(plan: ArrangementPlan) {
  return plan.transitions.length <= 1 ? 0.12 : 0.24;
}

export function minimumArrangementDistanceFromHistory(
  plan: ArrangementPlan,
  history: ReadonlyArray<ArrangementPlan>,
) {
  return history.length
    ? Math.min(
        ...history.map(
          (previous) => measureArrangementDistance(previous, plan).total,
        ),
      )
    : 1;
}

export function isArrangementDistinctFromHistory(
  plan: ArrangementPlan,
  history: ReadonlyArray<ArrangementPlan>,
) {
  return history.every(
    (previous) =>
      measureArrangementDistance(previous, plan).total >=
      minimumMaterialArrangementDistance(previous),
  );
}

function edgeSafety(transition: TransitionScore) {
  return clamp01(
    average([
      1 - transition.scores.riskLevel,
      1 - (transition.scores.vocalCollisionRisk ?? 0),
      1 - (transition.scores.transitionShockRisk ?? 0),
    ]),
  );
}

function edgeObjectiveScore(
  transition: TransitionScore,
  objective: JourneyObjective,
) {
  const scores = transition.scores;
  const harmonic = scores.harmonicCompatibility ?? transition.score;
  const phrase = scores.phraseAlignment ?? scores.sectionBoundaryQuality;
  const safety = edgeSafety(transition);
  if (objective === "smooth_journey") {
    return clamp01(
      transition.score * 0.25 +
        scores.smoothBlend * 0.22 +
        harmonic * 0.14 +
        scores.tempoCompatibility * 0.1 +
        scores.energyContinuity * 0.09 +
        phrase * 0.08 +
        safety * 0.12,
    );
  }
  if (objective === "dynamic_arc") {
    return clamp01(
      transition.score * 0.25 +
        scores.energyLift * 0.15 +
        scores.buildTransition * 0.13 +
        scores.finaleLaunch * 0.1 +
        scores.sectionBoundaryQuality * 0.1 +
        harmonic * 0.08 +
        safety * 0.19,
    );
  }
  if (objective === "tasteful_contrast") {
    return clamp01(
      transition.score * 0.22 +
        scores.surpriseContrast * 0.18 +
        scores.energyContrast * 0.12 +
        scores.hardCut * 0.08 +
        scores.sectionBoundaryQuality * 0.1 +
        harmonic * 0.08 +
        safety * 0.22,
    );
  }
  return clamp01(
    transition.score * 0.32 +
      scores.smoothBlend * 0.1 +
      harmonic * 0.12 +
      scores.tempoCompatibility * 0.08 +
      scores.sectionBoundaryQuality * 0.1 +
      (scores.grooveContinuity ?? scores.energyContinuity) * 0.08 +
      safety * 0.2,
  );
}

function strongestSectionScore(
  scores: SectionScore[],
  trackId: string,
  field: keyof SectionScore["scores"],
) {
  return Math.max(
    ...scores
      .filter((score) => score.trackId === trackId)
      .map((score) => Number(score.scores[field] ?? 0)),
    0,
  );
}

function openingAndFinaleMaps(design: MedleyDesignPayload) {
  const opening = new Map<string, number>();
  const finale = new Map<string, number>();
  for (const track of design.tracks) {
    const trackId = track.trackId;
    const recommendedOpening = strongestSectionScore(
      design.recommendedGlobalIntros,
      trackId,
      "entryQuality",
    );
    const recommendedFinale = strongestSectionScore(
      design.recommendedGlobalFinales,
      trackId,
      "finalePotential",
    );
    const generalOpening = strongestSectionScore(
      design.sectionScores,
      trackId,
      "entryQuality",
    );
    const generalFinale = strongestSectionScore(
      design.sectionScores,
      trackId,
      "finalePotential",
    );
    const introRole = design.sections.some(
      (section) =>
        section.trackId === trackId &&
        section.structuralRole === "intro" &&
        (section.structuralRoleConfidence ?? 0) >= 0.4,
    ) ? 0.1 : 0;
    const outroRole = design.sections.some(
      (section) =>
        section.trackId === trackId &&
        section.structuralRole === "outro" &&
        (section.structuralRoleConfidence ?? 0) >= 0.4,
    ) ? 0.1 : 0;
    opening.set(
      trackId,
      clamp01(Math.max(recommendedOpening, generalOpening) + introRole),
    );
    finale.set(
      trackId,
      clamp01(Math.max(recommendedFinale, generalFinale) + outroRole),
    );
  }
  return { opening, finale };
}

function energyArcScore(
  energies: number[],
  objective: JourneyObjective,
) {
  if (energies.length <= 1) return 0.5;
  const adjacentChanges = energies
    .slice(1)
    .map((energy, index) => energy - energies[index]);
  const continuity = 1 - average(adjacentChanges.map(Math.abs));
  const upward = clamp01(0.5 + (energies.at(-1)! - energies[0]) / 2);
  const peakIndex = energies.indexOf(Math.max(...energies));
  const latePeak = peakIndex / Math.max(1, energies.length - 1);
  const movement = clamp01(
    average(adjacentChanges.map((change) => Math.abs(change))) / 0.35,
  );
  if (objective === "smooth_journey") {
    return clamp01(continuity * 0.72 + upward * 0.18 + latePeak * 0.1);
  }
  if (objective === "dynamic_arc") {
    return clamp01(upward * 0.42 + latePeak * 0.3 + movement * 0.18 + continuity * 0.1);
  }
  if (objective === "tasteful_contrast") {
    const controlledContrast = 1 - Math.abs(movement - 0.7);
    return clamp01(controlledContrast * 0.55 + latePeak * 0.2 + upward * 0.15 + continuity * 0.1);
  }
  return clamp01(upward * 0.32 + latePeak * 0.24 + continuity * 0.22 + movement * 0.22);
}

function scoreJourney(input: {
  design: MedleyDesignPayload;
  objective: JourneyObjective;
  orderedTrackIds: string[];
  transitions: TransitionScore[];
  estimatedDurationSec: number;
  targetDurationSec: number;
  priorities: Record<string, TrackPriority>;
  previousOrders: string[][];
  preferenceModel?: MedleyPreferenceModel;
  opening: Map<string, number>;
  finale: Map<string, number>;
}): GlobalJourneyScore {
  const byTrack = new Map(
    input.design.tracks.map((track) => [track.trackId, track]),
  );
  const energies = input.orderedTrackIds.map(
    (trackId) => byTrack.get(trackId)?.averageEnergy ?? 0.5,
  );
  const compatibility = clamp01(
    average(
      input.transitions.map((transition) =>
        average([
          transition.score,
          transition.scores.harmonicCompatibility ?? transition.score,
          transition.scores.tempoCompatibility,
          transition.scores.sectionBoundaryQuality,
        ]),
      ),
    ),
  );
  const safety = clamp01(average(input.transitions.map(edgeSafety)));
  const pacing = clamp01(
    average(
      input.transitions.map((transition) =>
        average([
          transition.scores.sectionBoundaryQuality,
          transition.scores.phraseAlignment ?? 0.5,
          transition.scores.grooveContinuity ??
            transition.scores.energyContinuity,
        ]),
      ),
    ),
  );
  const durationFit = clamp01(
    1 -
      Math.abs(input.estimatedDurationSec - input.targetDurationSec) /
        Math.max(input.targetDurationSec, 52),
  );
  const preferred = input.orderedTrackIds.filter(
    (trackId) => input.priorities[trackId] === "prefer",
  ).length;
  const explicitPreference = clamp01(
    0.7 +
      preferred / Math.max(1, input.orderedTrackIds.length) * 0.3,
  );
  const learnedPreference = scoreLearnedJourneyPreference(
    input.preferenceModel,
    {
      objective: input.objective,
      orderedTrackIds: input.orderedTrackIds,
      transitions: input.transitions,
    },
  );
  // Current-session Must/Prefer choices remain the stronger signal. Learned
  // taste can gently reorder otherwise safe choices but cannot overrule local
  // compatibility, safety, authority, or explicit track constraints.
  const preference = input.preferenceModel?.activeEventCount
    ? clamp01(explicitPreference * 0.6 + learnedPreference.score * 0.4)
    : explicitPreference;
  const originality = input.previousOrders.length
    ? Math.min(
        ...input.previousOrders.map((order) =>
          measureTrackOrderDistance(order, input.orderedTrackIds),
        ),
      )
    : 1;
  const opening = input.opening.get(input.orderedTrackIds[0]) ?? 0.5;
  const finale =
    input.finale.get(input.orderedTrackIds.at(-1) ?? "") ?? 0.5;
  const arc = energyArcScore(energies, input.objective);
  return {
    compatibility: round(compatibility),
    opening: round(opening),
    arc: round(arc),
    pacing: round(pacing),
    finale: round(finale),
    durationFit: round(durationFit),
    safety: round(safety),
    preference: round(preference),
    originality: round(originality),
    overall: round(
      compatibility * 0.2 +
        opening * 0.1 +
        arc * 0.16 +
        pacing * 0.1 +
        finale * 0.12 +
        durationFit * 0.08 +
        safety * 0.18 +
        preference * 0.03 +
        originality * 0.03,
    ),
  };
}

function estimateJourneyDurationSec(
  design: MedleyDesignPayload,
  orderedTrackIds: string[],
  transitions: TransitionScore[],
) {
  if (!orderedTrackIds.length) return 0;
  if (!transitions.length) {
    return design.tracks.find((track) => track.trackId === orderedTrackIds[0])
      ?.durationSec ?? 0;
  }
  let durationSec = transitions[0].fromExitSec;
  for (let index = 1; index < transitions.length; index++) {
    durationSec += Math.max(
      0,
      transitions[index].fromExitSec - transitions[index - 1].toEntrySec,
    );
  }
  const finalTrack = design.tracks.find(
    (track) => track.trackId === orderedTrackIds.at(-1),
  );
  durationSec += Math.max(
    0,
    (finalTrack?.durationSec ?? transitions.at(-1)!.toEntrySec) -
      transitions.at(-1)!.toEntrySec,
  );
  // A four-second overlap is the locally validated default used by the
  // arrangement compiler. This estimate only ranks complete routes; the
  // authoritative target-duration validator still decides renderability.
  return Math.max(0, durationSec - transitions.length * 4);
}

export function scoreGlobalTrackJourney(
  design: MedleyDesignPayload,
  input: {
    objective: JourneyObjective;
    orderedTrackIds: string[];
    transitions: TransitionScore[];
    targetDurationSec: number;
    trackPriorities?: Record<string, TrackPriority>;
    previousOrders?: string[][];
    preferenceModel?: MedleyPreferenceModel;
  },
): GlobalTrackJourney {
  const estimatedDurationSec = estimateJourneyDurationSec(
    design,
    input.orderedTrackIds,
    input.transitions,
  );
  const endpoints = openingAndFinaleMaps(design);
  return {
    objective: input.objective,
    orderedTrackIds: input.orderedTrackIds,
    transitions: input.transitions,
    estimatedDurationSec,
    score: scoreJourney({
      design,
      objective: input.objective,
      orderedTrackIds: input.orderedTrackIds,
      transitions: input.transitions,
      estimatedDurationSec,
      targetDurationSec: input.targetDurationSec,
      priorities: input.trackPriorities ?? {},
      previousOrders: input.previousOrders ?? [],
      preferenceModel: input.preferenceModel ?? design.preferenceModel,
      opening: endpoints.opening,
      finale: endpoints.finale,
    }),
  };
}

type BeamState = {
  orderedTrackIds: string[];
  transitions: TransitionScore[];
  partialScore: number;
};

/**
 * The song the user asked the medley to start with, if it is one of the
 * design's tracks. The server only keeps this value when it names a selected
 * track, but it is re-checked here so a stale value can never hide the pool.
 */
export function getRequestedOpeningTrackId(
  design: Pick<MedleyDesignPayload, "tracks" | "userConstraints">,
  allowedTrackIds?: readonly string[],
): string | null {
  const requested = design.userConstraints?.openingTrackId;
  if (typeof requested !== "string" || !requested) return null;
  if (!design.tracks.some((track) => track.trackId === requested)) return null;
  if (allowedTrackIds && !allowedTrackIds.includes(requested)) return null;
  return requested;
}

export function planGlobalTrackJourneys(
  design: MedleyDesignPayload,
  input: {
    trackIds?: string[];
    minimumTracks: number;
    maximumTracks: number;
    targetDurationSec: number;
    trackPriorities?: Record<string, TrackPriority>;
    objectives?: JourneyObjective[];
    previousOrders?: string[][];
    preferenceModel?: MedleyPreferenceModel;
    maximumJourneys?: number;
    beamWidth?: number;
  },
): GlobalTrackJourney[] {
  const available = new Set(design.tracks.map((track) => track.trackId));
  const trackIds = [...new Set(input.trackIds ?? [...available])].filter(
    (trackId) => available.has(trackId),
  );
  if (trackIds.length < 2) return [];
  const priorities = input.trackPriorities ?? {};
  const preferenceModel = input.preferenceModel ?? design.preferenceModel;
  // A user-chosen opening song is a hard rule: every journey starts with it,
  // and it can never be left out of a curated pool.
  const openingTrackId = getRequestedOpeningTrackId(design, trackIds);
  const mustIds = new Set(
    trackIds.filter((trackId) => priorities[trackId] === "must"),
  );
  if (openingTrackId) mustIds.add(openingTrackId);
  const minimumTracks = Math.max(
    2,
    Math.min(trackIds.length, Math.round(input.minimumTracks)),
    mustIds.size,
  );
  const maximumTracks = Math.max(
    minimumTracks,
    Math.min(trackIds.length, Math.round(input.maximumTracks)),
  );
  const beamWidth = Math.max(32, Math.min(2_048, input.beamWidth ?? 512));
  const maximumJourneys = Math.max(
    1,
    Math.min(64, input.maximumJourneys ?? 16),
  );
  const objectives = input.objectives?.length
    ? [...new Set(input.objectives)]
    : [...JOURNEY_OBJECTIVES];
  const previousOrders = input.previousOrders ?? [];
  const endpoints = openingAndFinaleMaps(design);
  const byObjective = new Map<
    JourneyObjective,
    Map<string, TransitionScore>
  >();
  for (const objective of objectives) {
    const bestEdges = new Map<string, TransitionScore>();
    for (const transition of design.transitionMatrixSummary) {
      if (
        !trackIds.includes(transition.fromTrackId) ||
        !trackIds.includes(transition.toTrackId) ||
        transition.fromTrackId === transition.toTrackId
      ) continue;
      const key = `${transition.fromTrackId}\u0000${transition.toTrackId}`;
      const current = bestEdges.get(key);
      if (
        !current ||
        edgeObjectiveScore(transition, objective) >
          edgeObjectiveScore(current, objective)
      ) {
        bestEdges.set(key, transition);
      }
    }
    byObjective.set(objective, bestEdges);
  }

  const completed: GlobalTrackJourney[] = [];
  for (const objective of objectives) {
    const edges = byObjective.get(objective)!;
    let beam: BeamState[] = (openingTrackId ? [openingTrackId] : trackIds).map((trackId) => ({
      orderedTrackIds: [trackId],
      transitions: [],
      partialScore:
        (endpoints.opening.get(trackId) ?? 0.5) +
        (priorities[trackId] === "prefer" ? 0.08 : 0),
    }));
    for (let length = 1; length <= maximumTracks && beam.length; length++) {
      for (const state of beam) {
        if (
          state.orderedTrackIds.length >= minimumTracks &&
          [...mustIds].every((trackId) =>
            state.orderedTrackIds.includes(trackId),
          )
        ) {
          completed.push(scoreGlobalTrackJourney(
            design,
            {
            objective,
            orderedTrackIds: state.orderedTrackIds,
            transitions: state.transitions,
            targetDurationSec: input.targetDurationSec,
            trackPriorities: priorities,
            previousOrders,
            preferenceModel,
            },
          ));
        }
      }
      if (length === maximumTracks) break;
      const expanded: BeamState[] = [];
      for (const state of beam) {
        const current = state.orderedTrackIds.at(-1)!;
        const remainingSlots = maximumTracks - state.orderedTrackIds.length;
        const missingMust = [...mustIds].filter(
          (trackId) => !state.orderedTrackIds.includes(trackId),
        );
        for (const nextTrackId of trackIds) {
          if (state.orderedTrackIds.includes(nextTrackId)) continue;
          if (
            missingMust.length >= remainingSlots &&
            !missingMust.includes(nextTrackId)
          ) continue;
          const transition = edges.get(
            `${current}\u0000${nextTrackId}`,
          );
          if (!transition) continue;
          expanded.push({
            orderedTrackIds: [...state.orderedTrackIds, nextTrackId],
            transitions: [...state.transitions, transition],
            partialScore:
              state.partialScore +
              edgeObjectiveScore(transition, objective) +
              (priorities[nextTrackId] === "prefer" ? 0.08 : 0) +
              (priorities[nextTrackId] === "must" ? 0.04 : 0),
          });
        }
      }
      const beamSeen = new Set<string>();
      beam = expanded
        .sort((left, right) => right.partialScore - left.partialScore)
        .filter((state) => {
          const sig = state.orderedTrackIds.join("\u0000");
          if (beamSeen.has(sig)) return false;
          beamSeen.add(sig);
          return true;
        })
        .slice(0, beamWidth);
    }
  }

  const uniqueSeen = new Set<string>();
  const unique = completed
    .sort((left, right) => right.score.overall - left.score.overall)
    .filter((journey) => {
      const sig = journey.orderedTrackIds.join("\u0000");
      if (uniqueSeen.has(sig)) return false;
      uniqueSeen.add(sig);
      return true;
    });
  if (!unique.length) return [];

  const selected: GlobalTrackJourney[] = [];
  for (const objective of objectives) {
    const strongest = unique.find(
      (journey) =>
        journey.objective === objective && !selected.includes(journey),
    );
    if (strongest && selected.length < maximumJourneys) selected.push(strongest);
  }
  while (selected.length < maximumJourneys) {
    const remaining = unique.filter((journey) => !selected.includes(journey));
    const next = remaining
      .map((journey) => {
        const distance = selected.length
          ? Math.min(
              ...selected.map((chosen) =>
                measureTrackOrderDistance(
                  chosen.orderedTrackIds,
                  journey.orderedTrackIds,
                ),
              ),
            )
          : 1;
        return {
          journey,
          value: journey.score.overall * 0.72 + distance * 0.28,
        };
      })
      .sort(
        (left, right) =>
          right.value - left.value ||
          right.journey.score.overall - left.journey.score.overall,
      )[0];
    if (!next) break;
    selected.push(next.journey);
  }
  return selected.slice(0, maximumJourneys);
}
