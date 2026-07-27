import assert from "node:assert/strict";
import {
  buildQualityReviewStageData,
  buildSpecialistRepairPrompt,
  compactSpecialistRepairIssues,
} from "./specialistPayloads";
import type {
  ExecutionReport,
  RenderCandidate,
  ResolvedTransition,
} from "../types/specialistWorkflow";

const resolvedTransitions: ResolvedTransition[] = [
  {
    transitionId: "t1",
    fromTrackId: "a",
    fromSectionId: "a-1",
    toTrackId: "b",
    toSectionId: "b-1",
    fromExitSec: 80,
    toEntrySec: 10,
    duration: 4,
    style: "beat_aligned",
    beatAlign: true,
    notes: "",
    actualFromExitSec: 79,
    actualToEntrySec: 12,
    durationUsed: 4,
    outputPath: "transition-preview.mp3",
    executionVersion: 2,
  },
];

const candidate: RenderCandidate = {
  candidateId: "candidate-001",
  candidateVersion: 1,
  parentCandidateId: null,
  arrangementVersion: 1,
  executionVersion: 2,
  resolvedTransitions,
  outputPath: "candidate-001.mp3",
  debugPaths: [],
  previewPaths: ["transition-preview.mp3"],
  sizeBytes: 10,
  sha256: "a".repeat(64),
  durationSec: 20,
  technicallyValid: true,
  metrics: {},
  reviewStatus: "pending",
  warnings: [],
  createdAt: new Date(0).toISOString(),
};

const report: ExecutionReport = {
  schemaVersion: 1,
  executionVersion: 2,
  arrangementVersion: 1,
  attemptedTransitions: [
    {
      transitionId: "t1",
      fromTrackId: "a",
      fromSectionId: "a-1",
      toTrackId: "b",
      toSectionId: "b-1",
      fromExitSec: 80,
      toEntrySec: 10,
      duration: 5,
      style: "smooth_blend",
      beatAlign: true,
      notes: "",
      success: true,
      actualFromExitSec: 80,
      actualToEntrySec: 10,
      previewPath: "legacy-report-preview.mp3",
      error: null,
    },
  ],
  technicalWarnings: [],
  unresolvedFailures: [],
  completedAt: new Date(0).toISOString(),
};

const payload = buildQualityReviewStageData({
  candidate,
  localQuality: {},
  executionReport: report,
  resolvedTransitions: candidate.resolvedTransitions,
  correctionCount: 0,
});

assert.equal(
  payload.executionReport.attemptedTransitions[0].style,
  "beat_aligned",
);
assert.equal(payload.executionReport.attemptedTransitions[0].duration, 4);
assert.equal(
  payload.executionReport.attemptedTransitions[0].actualFromExitSec,
  79,
);

const largeValidatedOptions = Array.from({ length: 8 }, (_, optionIndex) => ({
  optionId: `option-${optionIndex + 1}`,
  estimatedDurationSec: 420,
  score: 0.9 - optionIndex * 0.01,
  journeyScore: {
    compatibility: 0.9,
    opening: 0.8,
    arc: 0.8,
    pacing: 0.8,
    finale: 0.8,
    durationFit: 1,
    safety: 0.9,
    preference: 0.7,
    originality: 0.8,
    overall: 0.85,
  },
  plan: {
    schemaVersion: 1,
    arrangementVersion: 1,
    projectId: "large-repair-session",
    strategy: `Option ${optionIndex + 1}`,
    orderedTrackIds: Array.from({ length: 8 }, (_, trackIndex) =>
      `track-${trackIndex + 1}`,
    ),
    transitions: Array.from({ length: 7 }, (_, transitionIndex) => ({
      transitionId: `option-${optionIndex + 1}-transition-${transitionIndex + 1}`,
      transitionCandidateId:
        `candidate-${optionIndex + 1}-${transitionIndex + 1}`,
      fromTrackId: `track-${transitionIndex + 1}`,
      fromSectionId: `track-${transitionIndex + 1}-section`,
      toTrackId: `track-${transitionIndex + 2}`,
      toSectionId: `track-${transitionIndex + 2}-section`,
      fromExitSec: 60,
      toEntrySec: 10,
      duration: 4,
      style: "smooth_blend",
      beatAlign: true,
      notes: "Locally measured transition candidate",
    })),
    confidence: 0.9,
    warnings: ["Every transition is locally validated."],
  },
}));
const originalLargePrompt = JSON.stringify({
  task: "Choose the strongest arrangement.",
  selectionRules: ["Choose exactly one option.", "Copy its plan exactly."],
  validatedArrangementOptions: largeValidatedOptions,
  projectBrief: { redundantContext: "x".repeat(20_000) },
  strategies: Array.from({ length: 8 }, () => "y".repeat(2_000)),
});
const repeatedIssues = Array.from(
  { length: 60 },
  (_, index) =>
    `transitions[${index}]: Does not match orderedTrackIds ${"z".repeat(700)}`,
);
const repairPrompt = buildSpecialistRepairPrompt({
  toolName: "set_design_plan",
  originalPrompt: originalLargePrompt,
  issues: repeatedIssues,
});
const parsedRepairPrompt = JSON.parse(repairPrompt);
const repairBytes = new TextEncoder().encode(repairPrompt).byteLength;
assert.equal(
  parsedRepairPrompt.stageData.validatedArrangementOptions.length,
  3,
  "repair retains a genuine bounded choice instead of repeating all eight plans",
);
assert.equal(
  "projectBrief" in parsedRepairPrompt.stageData,
  false,
  "redundant arrangement context is omitted from a validated-option repair",
);
assert.ok(
  repairBytes < 32 * 1024,
  `repair prompt must stay below the 32 KiB component limit; got ${repairBytes}`,
);
assert.equal(compactSpecialistRepairIssues(repeatedIssues).length, 20);
assert.ok(
  compactSpecialistRepairIssues(repeatedIssues).every(
    (issue) => issue.length <= 500,
  ),
);

console.log("specialistPayloads tests passed");
