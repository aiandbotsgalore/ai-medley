import assert from "node:assert/strict";
import type {
  MedleyDesignPayload,
  TransitionScore,
} from "./medleyIntelligence";
import {
  isArrangementDistinctFromHistory,
  measureArrangementDistance,
  measureTrackOrderDistance,
  minimumArrangementDistanceFromHistory,
  minimumMaterialArrangementDistance,
  getRequestedOpeningTrackId,
  planGlobalTrackJourneys,
  scoreGlobalTrackJourney,
} from "./medleyJourneyPlanner";
import type { ArrangementPlan } from "../types/specialistWorkflow";

const trackIds = ["a", "b", "c", "d"];
const tracks = trackIds.map((trackId, index) => ({
  trackId,
  filename: `${trackId}.mp3`,
  durationSec: 240,
  tempoEstimate: 112 + index * 2,
  tempoConfidence: 0.9,
  averageEnergy: [0.2, 0.58, 0.42, 0.86][index],
  peakEnergy: 0.9,
  brightnessProxy: 0.5,
  sonicDensityProxy: 0.5,
  dynamicRangeProxy: 0.5,
  beatConfidence: 0.9,
  keyEstimate: null,
  keyConfidence: 0,
  confidence: 0.9,
  warnings: [],
}));

function transition(
  fromTrackId: string,
  toTrackId: string,
  score: number,
  riskLevel = 0.1,
): TransitionScore {
  return {
    fromTrackId,
    toTrackId,
    fromSectionId: `${fromTrackId}-section`,
    toSectionId: `${toTrackId}-section`,
    fromExitSec: 50,
    toEntrySec: 5,
    transitionType: "smooth_blend",
    score,
    confidence: 0.9,
    scores: {
      smoothBlend: score,
      hardCut: 0.3,
      energyLift: score,
      energyDrop: 0.2,
      resetMoment: 0.2,
      buildTransition: score,
      finaleLaunch: toTrackId === "d" ? 0.9 : 0.3,
      surpriseContrast: 0.4,
      riskLevel,
      energyContinuity: score,
      energyContrast: 0.4,
      tempoCompatibility: score,
      brightnessCompatibility: 0.8,
      sonicDensityCompatibility: 0.8,
      sectionBoundaryQuality: 0.85,
      exitStrength: 0.8,
      entryStrength: 0.8,
      harmonicCompatibility: score,
      phraseAlignment: 0.85,
      vocalCollisionRisk: riskLevel,
      grooveContinuity: score,
      transitionShockRisk: riskLevel,
    },
    reason: "Synthetic global-planning fixture",
    warnings: [],
  };
}

const transitions = trackIds.flatMap((fromTrackId) =>
  trackIds
    .filter((toTrackId) => toTrackId !== fromTrackId)
    .map((toTrackId) => transition(fromTrackId, toTrackId, 0.12)),
);
const replaceEdge = (
  fromTrackId: string,
  toTrackId: string,
  score: number,
  risk = 0.1,
) => {
  const index = transitions.findIndex(
    (item) =>
      item.fromTrackId === fromTrackId && item.toTrackId === toTrackId,
  );
  transitions[index] = transition(fromTrackId, toTrackId, score, risk);
};

// Greedy chooses a → b because it is the strongest immediate edge, but that
// route has a weak continuation. The complete route a → c → b → d wins.
replaceEdge("a", "b", 0.96);
replaceEdge("a", "c", 0.82);
replaceEdge("c", "b", 0.82);
replaceEdge("b", "d", 0.82);
replaceEdge("d", "c", 0.08);
replaceEdge("b", "c", 0.08);
replaceEdge("c", "d", 0.08);

const sectionScores = trackIds.map((trackId) => ({
  sectionId: `${trackId}-section`,
  trackId,
  scores: {
    hookStrength: 0.7,
    entryQuality: trackId === "a" ? 1 : 0.2,
    exitQuality: 0.8,
    transitionUsability: 0.8,
    tempoCompatibilityPotential: 0.8,
    energyRole: 0.7,
    contrastValue: 0.5,
    resetUsefulness: 0.4,
    buildUsefulness: 0.7,
    finalePotential: trackId === "d" ? 1 : 0.2,
  },
  confidence: 0.9,
  reason: "Fixture",
  factsUsed: ["energy_curve" as const],
  warnings: [],
}));

const design: MedleyDesignPayload = {
  schemaVersion: "medley_design_v1",
  source: "local_medley_intelligence",
  userConstraints: {},
  tracks,
  sections: trackIds.map((trackId) => ({
    sectionId: `${trackId}-section`,
    trackId,
    startSec: 0,
    endSec: 60,
    durationSec: 60,
    labels: ["transition_safe_zone"],
    confidence: 0.9,
    factsUsed: ["energy_curve"],
    warnings: [],
    structuralRole: trackId === "a" ? "intro" : trackId === "d" ? "outro" : "unknown",
    structuralRoleConfidence: 0.8,
  })),
  localFacts: [],
  heuristicGuesses: [],
  sectionScores,
  transitionMatrixSummary: transitions,
  recommendedStrategies: [],
  recommendedGlobalIntros: [sectionScores[0]],
  recommendedGlobalFinales: [sectionScores[3]],
  warnings: [],
  aiRules: {
    mustUseProvidedTimestamps: true,
    mustDistinguishFactsFromGuesses: true,
    mustNotInventLyrics: true,
    mustNotInventKey: true,
    mustNotInventSongMeaning: true,
  },
};

const journeys = planGlobalTrackJourneys(design, {
  trackIds,
  minimumTracks: 4,
  maximumTracks: 4,
  targetDurationSec: 208,
  trackPriorities: Object.fromEntries(trackIds.map((trackId) => [trackId, "must"])),
  objectives: ["balanced_journey"],
  maximumJourneys: 6,
});
assert.ok(journeys.length > 0);
assert.deepEqual(
  journeys[0].orderedTrackIds,
  ["a", "c", "b", "d"],
  "the global planner must avoid the locally attractive greedy trap",
);
assert.ok(journeys[0].score.opening > 0.9);
assert.ok(journeys[0].score.finale > 0.9);
assert.ok(journeys[0].score.safety > 0.7);

assert.equal(measureTrackOrderDistance(["a", "b"], ["a", "b"]), 0);
assert.ok(measureTrackOrderDistance(["a", "b", "c"], ["c", "b", "a"]) > 0.55);

const baseline: ArrangementPlan = {
  schemaVersion: 1,
  arrangementVersion: 1,
  projectId: "journey-test",
  strategy: "baseline",
  orderedTrackIds: ["a", "b"],
  transitions: [{
    transitionId: "transition-1",
    transitionCandidateId: "candidate-edge-1",
    fromTrackId: "a",
    fromSectionId: "a-section",
    toTrackId: "b",
    toSectionId: "b-section",
    fromExitSec: 50,
    toEntrySec: 5,
    duration: 4,
    style: "smooth_blend",
    beatAlign: true,
    notes: "",
  }],
  confidence: 0.9,
  warnings: [],
};
const cosmetic = {
  ...baseline,
  arrangementVersion: 2,
  transitions: [{ ...baseline.transitions[0], notes: "Different words only" }],
};
assert.equal(measureArrangementDistance(baseline, cosmetic).total, 0);
const shifted = {
  ...baseline,
  arrangementVersion: 2,
  transitions: [{
    ...baseline.transitions[0],
    transitionCandidateId: "candidate-edge-2",
    fromSectionId: "a-alternate",
    fromExitSec: 32,
  }],
};
const distance = measureArrangementDistance(baseline, shifted);
assert.ok(distance.total >= minimumMaterialArrangementDistance(baseline));
assert.ok(distance.transition > 0);
assert.ok(distance.section > 0);
assert.ok(distance.timing > 0);
assert.equal(minimumArrangementDistanceFromHistory(cosmetic, [baseline]), 0);
assert.equal(isArrangementDistinctFromHistory(cosmetic, [baseline]), false);
assert.equal(isArrangementDistinctFromHistory(shifted, [baseline]), true);
assert.equal(
  isArrangementDistinctFromHistory(
    {
      ...shifted,
      arrangementVersion: 3,
      warnings: ["Different label, same listening journey"],
    },
    [baseline, shifted],
  ),
  false,
  "Draft 3 must be measurably different from Draft 1 and Draft 2",
);

const tasteModel = {
  schemaVersion: 1 as const,
  modelVersion: "medley-taste-v1" as const,
  activeSince: "2026-07-26T12:00:00.000Z",
  lastResetAt: null,
  activeEventCount: 2,
  selectedCount: 1,
  rejectedCount: 1,
  ignoredSupersededCount: 0,
  transitionStyleWeights: {
    smooth_blend: 0.5,
    hard_cut: -0.5,
  },
  adjacencyWeights: {},
  sectionPairWeights: {},
  tagWeights: {},
  explanations: ["Explicit transition-style preference fixture."],
};
const smoothTasteJourney = scoreGlobalTrackJourney(design, {
  objective: "smooth_journey",
  orderedTrackIds: ["a", "b"],
  transitions: [transition("a", "b", 0.8)],
  targetDurationSec: 280,
  preferenceModel: tasteModel,
});
const rejectedTasteJourney = scoreGlobalTrackJourney(design, {
  objective: "smooth_journey",
  orderedTrackIds: ["a", "b"],
  transitions: [{
    ...transition("a", "b", 0.8),
    transitionType: "hard_cut",
  }],
  targetDurationSec: 280,
  preferenceModel: tasteModel,
});
assert.equal(
  smoothTasteJourney.score.compatibility,
  rejectedTasteJourney.score.compatibility,
  "taste must not rewrite measured compatibility",
);
assert.ok(
  smoothTasteJourney.score.preference >
    rejectedTasteJourney.score.preference,
  "explicit selected/rejected styles should have a bounded explainable influence",
);
assert.ok(
  smoothTasteJourney.score.overall - rejectedTasteJourney.score.overall < 0.04,
  "learned taste must remain subordinate to safety and measured quality",
);

// A user-chosen opening song is a hard rule for every journey.
for (const opener of ["b", "c"]) {
  const pinned = planGlobalTrackJourneys(
    { ...design, userConstraints: { openingTrackId: opener } },
    {
      trackIds,
      minimumTracks: 4,
      maximumTracks: 4,
      targetDurationSec: 208,
      trackPriorities: Object.fromEntries(trackIds.map((trackId) => [trackId, "must"])),
      maximumJourneys: 6,
    },
  );
  assert.ok(pinned.length > 0, `journeys should exist when starting with ${opener}`);
  assert.ok(
    pinned.every((journey) => journey.orderedTrackIds[0] === opener),
    `every journey must start with ${opener}`,
  );
}
// An optional pool must never drop the chosen opener.
const pinnedPool = planGlobalTrackJourneys(
  { ...design, userConstraints: { openingTrackId: "c" } },
  { trackIds, minimumTracks: 2, maximumTracks: 3, targetDurationSec: 150, maximumJourneys: 6 },
);
assert.ok(pinnedPool.every((journey) => journey.orderedTrackIds[0] === "c"));
// A value that is not one of the tracks is ignored, not obeyed.
assert.equal(getRequestedOpeningTrackId({ ...design, userConstraints: { openingTrackId: "zzz" } }), null);
assert.equal(getRequestedOpeningTrackId({ ...design, userConstraints: {} }), null);
assert.equal(getRequestedOpeningTrackId({ ...design, userConstraints: { openingTrackId: "b" } }), "b");
const ignored = planGlobalTrackJourneys(
  { ...design, userConstraints: { openingTrackId: "zzz" } },
  {
    trackIds,
    minimumTracks: 4,
    maximumTracks: 4,
    targetDurationSec: 208,
    trackPriorities: Object.fromEntries(trackIds.map((trackId) => [trackId, "must"])),
    objectives: ["balanced_journey"],
    maximumJourneys: 6,
  },
);
assert.deepEqual(ignored[0].orderedTrackIds, ["a", "c", "b", "d"]);

console.log("medley journey planner tests passed");
