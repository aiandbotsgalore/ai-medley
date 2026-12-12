import assert from "node:assert/strict";
import { buildTargetedCorrectionPlan } from "./specialistOrchestrator";
import type { MedleyDesignPayload } from "./medleyIntelligence";
import {
  createTransitionCandidateAuthority,
  validateArrangementContext,
  type ArrangementPlan,
  type QualityReview,
  type SpecialistContext,
} from "../types/specialistWorkflow";

const plan: ArrangementPlan = {
  schemaVersion: 1, arrangementVersion: 1, projectId: "correction-test",
  strategy: "test", orderedTrackIds: ["track-a", "track-b", "track-c"], confidence: 0.9, warnings: [],
  transitions: [
    { transitionId: "transition-a", fromTrackId: "track-a", fromSectionId: "section-a", toTrackId: "track-b", toSectionId: "section-b", fromExitSec: 20, toEntrySec: 2, duration: 2, style: "smooth_blend", beatAlign: true, executionPermissions: { styleMutable: true, allowedStyles: ["smooth_blend", "beat_aligned"], durationMutable: true, minDuration: 1, maxDuration: 4 }, notes: "first" },
    { transitionId: "transition-b", fromTrackId: "track-b", fromSectionId: "section-b", toTrackId: "track-c", toSectionId: "section-c", fromExitSec: 20, toEntrySec: 2, duration: 2, style: "smooth_blend", beatAlign: true, notes: "unaffected" },
  ],
};
const review: QualityReview = {
  schemaVersion: 1, candidateId: "candidate-001", candidateVersion: 1, arrangementVersion: 1,
  approved: false, emotionalArc: 60, transitionSmoothness: 50, performerIdentity: 60, overallScore: 55,
  blockingIssues: ["transition needs a beat-aligned 3s blend"],
  corrections: [{ transitionId: "transition-a", issue: "timing", requestedChange: "Use a beat-aligned 3s transition." }],
  warnings: [], reviewedAt: "2026-07-13T00:00:00.000Z",
};
const corrected = buildTargetedCorrectionPlan(plan, review);
assert.equal(corrected, null, "free-form correction text must never mutate a plan");
assert.equal(buildTargetedCorrectionPlan(plan, { ...review, corrections: [{ ...review.corrections[0], requestedChange: "Make it nicer." }] }), null);
const boundedPreset = buildTargetedCorrectionPlan(plan, {
  ...review,
  corrections: [{
    transitionId: "transition-a",
    issue: "The vocal handoff needs more room.",
    requestedChange: "Apply bounded preset longer_crossfade.",
    correctionPreset: "longer_crossfade",
  }],
});
assert.equal(boundedPreset?.transitions[0].duration, 2.5);
assert.deepEqual(boundedPreset?.transitions[1], plan.transitions[1]);
assert.equal(
  buildTargetedCorrectionPlan(plan, {
    ...review,
    corrections: [
      {
        transitionId: "transition-a",
        issue: "first",
        requestedChange: "Apply bounded preset longer_crossfade.",
        correctionPreset: "longer_crossfade",
      },
      {
        transitionId: "transition-b",
        issue: "second",
        requestedChange: "Apply bounded preset shorter_crossfade.",
        correctionPreset: "shorter_crossfade",
      },
    ],
  }),
  null,
  "One correction cycle must never mutate multiple transitions",
);
const trimmedPlan = buildTargetedCorrectionPlan(plan, {
  ...review,
  corrections: [{
    transitionId: "transition-a",
    issue: "Detected 15s of near-silent tail before transition.",
    requestedChange: "Apply bounded preset trim_dead_air.",
    correctionPreset: "trim_dead_air",
  }],
});
assert.ok(trimmedPlan, "trim_dead_air must produce a valid bounded correction plan");
assert.equal(
  trimmedPlan.transitions[0].fromExitSec,
  plan.transitions[0].fromExitSec,
  "trim_dead_air must keep fromExitSec locked to the authoritative candidate",
);
assert.ok(
  trimmedPlan.transitions[0].duration !== plan.transitions[0].duration,
  "trim_dead_air must apply a permitted bounded duration tweak for planHash distinction",
);
assert.match(trimmedPlan.transitions[0].notes, /\[preset:trim_dead_air\]/);
assert.deepEqual(trimmedPlan.transitions[1], plan.transitions[1]);

// Regression: level_match_seam tags [preset:level_match_seam], adjusts duration
// within locked bounds so the server applies expanded loudness leveling and planHash changes.
const levelMatchedPlan = buildTargetedCorrectionPlan(plan, {
  ...review,
  corrections: [{
    transitionId: "transition-a",
    issue: "Detected sudden loudness jump (81%).",
    requestedChange: "Apply bounded preset level_match_seam.",
    correctionPreset: "level_match_seam",
  }],
});
assert.ok(levelMatchedPlan, "level_match_seam must produce a valid bounded correction plan");
assert.match(levelMatchedPlan.transitions[0].notes, /\[preset:level_match_seam\]/);
assert.notEqual(
  levelMatchedPlan.transitions[0].duration,
  plan.transitions[0].duration,
  "level_match_seam must apply a bounded duration tweak for distinct planHash",
);
assert.equal(levelMatchedPlan.transitions[0].fromExitSec, plan.transitions[0].fromExitSec);
assert.equal(levelMatchedPlan.transitions[0].toEntrySec, plan.transitions[0].toEntrySec);
assert.deepEqual(levelMatchedPlan.transitions[1], plan.transitions[1]);

// Regression: a cosmetic harmonic_blend -> smooth_blend swap requested on a loudness-jump
// seam must auto-upgrade to level_match_seam rather than making an inaudible label change.
const harmonicPlan: ArrangementPlan = {
  ...plan,
  transitions: [
    {
      ...plan.transitions[0],
      style: "harmonic_blend",
      executionPermissions: {
        styleMutable: true,
        allowedStyles: ["harmonic_blend", "smooth_blend", "beat_aligned"],
        durationMutable: true,
        minDuration: 1,
        maxDuration: 4,
      },
    },
    plan.transitions[1],
  ],
};
const autoUpgradedPlan = buildTargetedCorrectionPlan(harmonicPlan, {
  ...review,
  corrections: [{
    transitionId: "transition-a",
    issue: "Transition 1: detected sudden loudness jump (74%).",
    requestedChange: "Apply bounded preset smooth_blend.",
    correctionPreset: "smooth_blend",
  }],
});
assert.ok(autoUpgradedPlan, "cosmetic loudness-jump swap must auto-upgrade to level_match_seam");
assert.match(autoUpgradedPlan.transitions[0].notes, /\[preset:level_match_seam\]/);
assert.deepEqual(autoUpgradedPlan.transitions[1], harmonicPlan.transitions[1]);

// Regression: switch_section_pair switches ONLY the named transition to a better
// locally measured mid-song candidate (escaping a 0:00 cold intro) while leaving
// all other transitions verbatim and passing full local authority validation.
const baseScores = {
  smoothBlend: 0.72,
  hardCut: 0.2,
  energyLift: 0.4,
  energyDrop: 0.3,
  resetMoment: 0.2,
  buildTransition: 0.4,
  finaleLaunch: 0.2,
  surpriseContrast: 0.2,
  riskLevel: 0.15,
  energyContinuity: 0.75,
  energyContrast: 0.25,
  tempoCompatibility: 0.85,
  brightnessCompatibility: 0.75,
  sonicDensityCompatibility: 0.75,
  sectionBoundaryQuality: 0.8,
  exitStrength: 0.8,
  entryStrength: 0.8,
};
const coldStartCandidate = {
  fromTrackId: "track-a",
  toTrackId: "track-b",
  fromSectionId: "a-outro",
  toSectionId: "b-intro",
  fromExitSec: 175,
  toEntrySec: 0,
  transitionType: "smooth_blend" as const,
  score: 0.76,
  confidence: 0.85,
  scores: baseScores,
  reason: "Cold start intro",
  warnings: [],
};
const midSongBetterCandidate = {
  fromTrackId: "track-a",
  toTrackId: "track-b",
  fromSectionId: "a-chorus",
  toSectionId: "b-verse",
  fromExitSec: 92,
  toEntrySec: 28,
  transitionType: "smooth_blend" as const,
  score: 0.82,
  confidence: 0.9,
  scores: { ...baseScores, smoothBlend: 0.88, energyContinuity: 0.86 },
  reason: "Mid-song chorus into verse",
  warnings: [],
};
const untouchedSecondCandidate = {
  fromTrackId: "track-b",
  toTrackId: "track-c",
  fromSectionId: "b-chorus",
  toSectionId: "c-verse",
  fromExitSec: 120,
  toEntrySec: 18,
  transitionType: "smooth_blend" as const,
  score: 0.8,
  confidence: 0.9,
  scores: baseScores,
  reason: "Second seam",
  warnings: [],
};
const coldStartId = createTransitionCandidateAuthority(coldStartCandidate);
const midSongId = createTransitionCandidateAuthority(midSongBetterCandidate);
const secondId = createTransitionCandidateAuthority(untouchedSecondCandidate);

const switchDesign: MedleyDesignPayload = {
  schemaVersion: "medley_design_v1",
  source: "local_medley_intelligence",
  userConstraints: {},
  tracks: [
    { trackId: "track-a", filename: "a.mp3", durationSec: 180, tempoEstimate: 120, tempoConfidence: 0.9, keyEstimate: null, keyConfidence: 0, averageEnergy: 0.5, peakEnergy: 0.8, brightnessProxy: 0.5, sonicDensityProxy: 0.5, dynamicRangeProxy: 0.5, confidence: 0.9, warnings: [] },
    { trackId: "track-b", filename: "b.mp3", durationSec: 180, tempoEstimate: 120, tempoConfidence: 0.9, keyEstimate: null, keyConfidence: 0, averageEnergy: 0.5, peakEnergy: 0.8, brightnessProxy: 0.5, sonicDensityProxy: 0.5, dynamicRangeProxy: 0.5, confidence: 0.9, warnings: [] },
    { trackId: "track-c", filename: "c.mp3", durationSec: 180, tempoEstimate: 120, tempoConfidence: 0.9, keyEstimate: null, keyConfidence: 0, averageEnergy: 0.5, peakEnergy: 0.8, brightnessProxy: 0.5, sonicDensityProxy: 0.5, dynamicRangeProxy: 0.5, confidence: 0.9, warnings: [] },
  ],
  sections: [
    { sectionId: "a-chorus", trackId: "track-a", startSec: 60, endSec: 110, durationSec: 50, labels: ["transition_safe_zone"], confidence: 0.9, factsUsed: [], warnings: [] },
    { sectionId: "a-outro", trackId: "track-a", startSec: 140, endSec: 180, durationSec: 40, labels: ["transition_safe_zone"], confidence: 0.9, factsUsed: [], warnings: [] },
    { sectionId: "b-intro", trackId: "track-b", startSec: 0, endSec: 25, durationSec: 25, labels: ["transition_safe_zone"], confidence: 0.9, factsUsed: [], warnings: [] },
    { sectionId: "b-verse", trackId: "track-b", startSec: 24, endSec: 75, durationSec: 51, labels: ["transition_safe_zone"], confidence: 0.9, factsUsed: [], warnings: [] },
    { sectionId: "b-chorus", trackId: "track-b", startSec: 90, endSec: 145, durationSec: 55, labels: ["transition_safe_zone"], confidence: 0.9, factsUsed: [], warnings: [] },
    { sectionId: "c-verse", trackId: "track-c", startSec: 15, endSec: 80, durationSec: 65, labels: ["transition_safe_zone"], confidence: 0.9, factsUsed: [], warnings: [] },
  ],
  localFacts: [],
  heuristicGuesses: [],
  sectionScores: [],
  transitionMatrixSummary: [coldStartCandidate, midSongBetterCandidate, untouchedSecondCandidate],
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
};
const switchContext: SpecialistContext = {
  trackIds: new Set(["track-a", "track-b", "track-c"]),
  sectionsById: new Map(
    switchDesign.sections.map((s) => [s.sectionId, { trackId: s.trackId, startSec: s.startSec, endSec: s.endSec }]),
  ),
  durationsByTrackId: new Map([
    ["track-a", 180],
    ["track-b", 180],
    ["track-c", 180],
  ]),
  transitionCandidatesById: new Map([
    [coldStartId, coldStartCandidate],
    [midSongId, midSongBetterCandidate],
    [secondId, untouchedSecondCandidate],
  ]),
};
const coldStartPlan: ArrangementPlan = {
  schemaVersion: 1,
  arrangementVersion: 1,
  projectId: "switch-section-test",
  strategy: "test",
  orderedTrackIds: ["track-a", "track-b", "track-c"],
  confidence: 0.9,
  warnings: [],
  transitions: [
    {
      transitionId: "transition-a",
      transitionCandidateId: coldStartId,
      fromTrackId: "track-a",
      fromSectionId: "a-outro",
      toTrackId: "track-b",
      toSectionId: "b-intro",
      fromExitSec: 175,
      toEntrySec: 0,
      duration: 6,
      style: "harmonic_blend",
      beatAlign: true,
      executionPermissions: { styleMutable: true, durationMutable: true, minDuration: 4, maxDuration: 8 },
      notes: "cold start",
    },
    {
      transitionId: "transition-b",
      transitionCandidateId: secondId,
      fromTrackId: "track-b",
      fromSectionId: "b-chorus",
      toTrackId: "track-c",
      toSectionId: "c-verse",
      fromExitSec: 120,
      toEntrySec: 18,
      duration: 6,
      style: "smooth_blend",
      beatAlign: true,
      notes: "untouched",
    },
  ],
};
const switchedPlan = buildTargetedCorrectionPlan(
  coldStartPlan,
  {
    ...review,
    corrections: [{
      transitionId: "transition-a",
      issue: "Cold intro entry creates loudness drop.",
      requestedChange: "Apply bounded preset switch_section_pair.",
      correctionPreset: "switch_section_pair",
    }],
  },
  { design: switchDesign, context: switchContext },
);
assert.ok(switchedPlan, "switch_section_pair must replace the weak seam with a locally measured alternate");
assert.equal(switchedPlan.transitions[0].transitionCandidateId, midSongId);
assert.equal(switchedPlan.transitions[0].fromSectionId, "a-chorus");
assert.equal(switchedPlan.transitions[0].toSectionId, "b-verse");
assert.equal(switchedPlan.transitions[0].fromExitSec, 92);
assert.equal(switchedPlan.transitions[0].toEntrySec, 28);
assert.match(switchedPlan.transitions[0].notes, /\[preset:switch_section_pair\]/);
assert.deepEqual(
  switchedPlan.transitions[1],
  coldStartPlan.transitions[1],
  "switch_section_pair must leave every other transition untouched",
);
assert.deepEqual(
  validateArrangementContext(switchedPlan, switchContext),
  [],
  "switched arrangement must pass strict local authority validation",
);

console.log("targetedCorrection tests passed");
