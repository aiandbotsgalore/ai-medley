import assert from "node:assert/strict";
import { buildAiBestMixCurationOptions } from "./aiBestMix";

const trackIds = ["a", "b", "c", "d", "e"];
const tracks = trackIds.map((trackId, index) => ({
  trackId,
  filename: `${trackId}.mp3`,
  durationSec: 240,
  tempoEstimate: 100 + index * 5,
  tempoConfidence: 0.9,
  keyEstimate: null,
  keyConfidence: 0,
  averageEnergy: 0.25 + index * 0.14,
  peakEnergy: 0.5 + index * 0.1,
  brightnessProxy: 0.5,
  sonicDensityProxy: 0.5,
  dynamicRangeProxy: 0.5,
  confidence: 0.9,
  warnings: [],
}));
const transitions = trackIds.flatMap((fromTrackId, fromIndex) =>
  trackIds
    .filter((toTrackId) => toTrackId !== fromTrackId)
    .map((toTrackId, toIndex) => ({
      fromTrackId,
      toTrackId,
      fromSectionId: `${fromTrackId}-section`,
      toSectionId: `${toTrackId}-section`,
      fromExitSec: 120,
      toEntrySec: 20,
      transitionType: "smooth_blend",
      score: 0.65 + ((fromIndex + toIndex) % 4) * 0.05,
      confidence: 0.9,
      scores: {
        smoothBlend: 0.8,
        hardCut: 0.3,
        energyLift: toIndex > fromIndex ? 0.8 : 0.25,
        energyDrop: toIndex < fromIndex ? 0.75 : 0.2,
        resetMoment: 0.3,
        buildTransition: toIndex > fromIndex ? 0.75 : 0.25,
        finaleLaunch: toTrackId === "e" ? 0.9 : 0.3,
        surpriseContrast: Math.abs(toIndex - fromIndex) / 5,
        riskLevel: 0.2,
        energyContinuity: 0.75,
        energyContrast: Math.abs(toIndex - fromIndex) / 5,
        tempoCompatibility: 0.85,
        brightnessCompatibility: 0.8,
        sonicDensityCompatibility: 0.8,
        sectionBoundaryQuality: 0.85,
        exitStrength: 0.8,
        entryStrength: 0.8,
      },
      reason: "Synthetic compatibility fixture",
      warnings: [],
    })),
);

const options = buildAiBestMixCurationOptions({
  schemaVersion: "medley_design_v1",
  source: "local_medley_intelligence",
  userConstraints: {},
  tracks,
  sections: [],
  localFacts: [],
  heuristicGuesses: [],
  sectionScores: [],
  transitionMatrixSummary: transitions,
  recommendedStrategies: [],
  recommendedGlobalIntros: [],
  recommendedGlobalFinales: [],
  warnings: [],
  aiRules: {
    mustUseProvidedTimestamps: true,
    mustDistinguishFactsFromGuesses: true,
    mustNotInventLyrics: true,
    mustNotInventKey: true,
    mustNotInventSongMeaning: true,
  },
} as any, {
  targetDurationMinutes: 4,
  minimumTracks: 3,
  maximumTracks: 4,
  trackPriorities: { a: "must", b: "prefer" },
});

assert.ok(options.length >= 3, "the curator should expose several safe pool choices");
assert.ok(options.every((option) => option.selectedTrackIds.includes("a")));
assert.ok(options.every((option) => option.selectedTrackIds.length >= 3));
assert.ok(options.every((option) => option.selectedTrackIds.length <= 4));
assert.ok(options.some((option) => !option.selectedTrackIds.includes("e")));
assert.ok(new Set(options.map((option) => option.selectedTrackIds.join(","))).size > 1);
assert.ok(options.every((option) => option.compatibilityScore > 0));

const tenMinuteOptions = buildAiBestMixCurationOptions({
  schemaVersion: "medley_design_v1",
  source: "local_medley_intelligence",
  userConstraints: {},
  tracks,
  sections: [],
  localFacts: [],
  heuristicGuesses: [],
  sectionScores: [],
  transitionMatrixSummary: transitions,
  recommendedStrategies: [],
  recommendedGlobalIntros: [],
  recommendedGlobalFinales: [],
  warnings: [],
  aiRules: {
    mustUseProvidedTimestamps: true,
    mustDistinguishFactsFromGuesses: true,
    mustNotInventLyrics: true,
    mustNotInventKey: true,
    mustNotInventSongMeaning: true,
  },
} as any, {
  targetDurationMinutes: 10,
  minimumTracks: 3,
  maximumTracks: 5,
});
assert.ok(tenMinuteOptions.length > 0);
assert.ok(
  tenMinuteOptions.every((option) => option.selectedTrackIds.length >= 4),
  "10-minute target duration must not offer 3-track subsets of 240s tracks whose 30s final tail caps them at ~502s (< 540s)",
);

// ---- Opening-song edge cases ----
const openerDesign = (openingTrackId: string | undefined, transitionList = transitions, trackList = tracks) => ({
  schemaVersion: "medley_design_v1",
  source: "local_medley_intelligence",
  userConstraints: openingTrackId ? { openingTrackId } : {},
  tracks: trackList,
  sections: [],
  localFacts: [],
  heuristicGuesses: [],
  sectionScores: [],
  transitionMatrixSummary: transitionList,
  recommendedStrategies: [],
  recommendedGlobalIntros: [],
  recommendedGlobalFinales: [],
  warnings: [],
  aiRules: {
    mustUseProvidedTimestamps: true,
    mustDistinguishFactsFromGuesses: true,
    mustNotInventLyrics: true,
    mustNotInventKey: true,
    mustNotInventSongMeaning: true,
  },
}) as any;
const openerInput = { targetDurationMinutes: 4, minimumTracks: 3, maximumTracks: 4 };

// 1. A chosen opener leads every option, even when the user did not mark it "must".
const openerOptions = buildAiBestMixCurationOptions(openerDesign("c"), openerInput);
assert.ok(openerOptions.length > 0, "an opener that can start a medley still yields options");
assert.ok(openerOptions.every((option) => option.selectedTrackIds[0] === "c"), "every option starts with the chosen song");

// 2. A chosen opener that cannot go anywhere (no outgoing joins) yields no options instead of a wrong order.
const noExitTransitions = transitions.filter((transition) => transition.fromTrackId !== "c");
const stuckOptions = buildAiBestMixCurationOptions(openerDesign("c", noExitTransitions), openerInput);
assert.equal(stuckOptions.length, 0, "no valid medley starts with a song that has no joins out of it");

// 3. An opener that is not in the selected pool is ignored, not obeyed.
const ghostOptions = buildAiBestMixCurationOptions(openerDesign("zzz"), openerInput);
assert.ok(ghostOptions.length > 0, "an unknown opener must not break planning");
assert.ok(ghostOptions.some((option) => option.selectedTrackIds[0] !== "zzz"));

// 4. The opener is never dropped from the pool, even when a must-track exists too.
const mixed = buildAiBestMixCurationOptions(openerDesign("d"), {
  ...openerInput,
  trackPriorities: { a: "must" },
});
assert.ok(mixed.length > 0);
assert.ok(mixed.every((option) => option.selectedTrackIds[0] === "d" && option.selectedTrackIds.includes("a")));

console.log("aiBestMix tests passed");
