import assert from "node:assert/strict";
import {
  ArrangementPlanSchema,
  ProjectBriefSchema,
  TransitionPreviewArtifactSchema,
  TransitionExecutionRequestSchema,
  chooseBestCandidate,
  computeTargetDurationToleranceSec,
  estimateArrangementDurationSec,
  formatValidationIssues,
  measureProviderRequest,
  validateArrangementContext,
  validateProjectBriefContext,
  validateTransitionExecutionContext,
  type RenderCandidate,
  createTrackFactAuthority,
  createTransitionCandidateAuthority,
  bindLegacyArrangementAuthority,
  bindLegacyProjectBriefAuthority,
} from "./specialistWorkflow";

const brief = ProjectBriefSchema.parse({
  schemaVersion: 1,
  projectId: "session-1",
  targetDurationSec: 300,
  trackSummaries: [
    {
      trackId: "a",
      factId: createTrackFactAuthority({ trackId: "a", filename: "a.mp3", durationSec: 120, tempoEstimate: 120, keyEstimate: null, confidence: 0.8 }),
      filename: "a.mp3",
      durationSec: 120,
      tempoEstimate: 120,
      keyEstimate: null,
      confidence: 0.8,
      recommendedSectionIds: ["a-1"],
      warnings: [],
    },
    {
      trackId: "b",
      factId: createTrackFactAuthority({ trackId: "b", filename: "b.mp3", durationSec: 140, tempoEstimate: 124, keyEstimate: null, confidence: 0.8 }),
      filename: "b.mp3",
      durationSec: 140,
      tempoEstimate: 124,
      keyEstimate: null,
      confidence: 0.8,
      recommendedSectionIds: ["b-1"],
      warnings: [],
    },
  ],
  recommendedOrderIds: ["a", "b"],
  constraints: [],
  warnings: [],
  summary: "Two-track brief",
});
const authoritativeFacts = new Map([
  ["a", { trackId: "a", filename: "a.mp3", durationSec: 120, tempoEstimate: 120, keyEstimate: null, confidence: 0.8 }],
  ["b", { trackId: "b", filename: "b.mp3", durationSec: 140, tempoEstimate: 124, keyEstimate: null, confidence: 0.8 }],
]);
assert.equal(brief.projectId, "session-1");
assert.deepEqual(
  validateProjectBriefContext(brief, {
    trackIds: new Set(["a", "b"]),
    sectionsById: new Map([
      ["a-1", { trackId: "a", startSec: 0, endSec: 90 }],
      ["b-1", { trackId: "b", startSec: 10, endSec: 60 }],
    ]),
    durationsByTrackId: new Map([
      ["a", 120],
      ["b", 140],
    ]),
    targetDurationSec: 300,
    factsByTrackId: authoritativeFacts,
  }),
  [],
);

const unknownField = ProjectBriefSchema.safeParse({ ...brief, extra: true });
assert.equal(unknownField.success, false);
if (!unknownField.success) {
  assert.match(
    formatValidationIssues(unknownField.error)[0],
    /Unrecognized key/,
  );
}

const plan = ArrangementPlanSchema.parse({
  schemaVersion: 1,
  arrangementVersion: 1,
  projectId: "session-1",
  strategy: "Smooth",
  orderedTrackIds: ["a", "b"],
  transitions: [
    {
      transitionId: "t1",
      transitionCandidateId: createTransitionCandidateAuthority({
        fromTrackId: "a", fromSectionId: "a-1", toTrackId: "b", toSectionId: "b-1",
        fromExitSec: 80, toEntrySec: 10,
      }),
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
    },
  ],
  confidence: 0.8,
  warnings: [],
});
assert.deepEqual(
  validateArrangementContext(plan, {
    trackIds: new Set(["a", "b"]),
    sectionsById: new Map([
      ["a-1", { trackId: "a", startSec: 0, endSec: 90 }],
      ["b-1", { trackId: "b", startSec: 10, endSec: 60 }],
    ]),
    durationsByTrackId: new Map([
      ["a", 120],
      ["b", 140],
    ]),
    transitionCandidatesById: new Map([
      [plan.transitions[0].transitionCandidateId!, {
        fromTrackId: "a", fromSectionId: "a-1", toTrackId: "b", toSectionId: "b-1",
        fromExitSec: 80, toEntrySec: 10,
        transitionType: "smooth_blend",
        score: 0.9,
        confidence: 0.8,
        scores: { smoothBlend: 0.9 },
        reason: "Local analysis",
        warnings: ["diagnostic only"],
      }],
    ]),
  }),
  [],
);
const invalidIntermediateTimeline = ArrangementPlanSchema.parse({
  ...plan,
  orderedTrackIds: ["a", "b", "c"],
  transitions: [
    {
      ...plan.transitions[0],
      transitionCandidateId: createTransitionCandidateAuthority({
        fromTrackId: "a", fromSectionId: "a-1", toTrackId: "b", toSectionId: "b-in",
        fromExitSec: 80, toEntrySec: 62,
      }),
      toSectionId: "b-in",
      toEntrySec: 62,
    },
    {
      ...plan.transitions[0],
      transitionId: "t2",
      transitionCandidateId: createTransitionCandidateAuthority({
        fromTrackId: "b", fromSectionId: "b-out", toTrackId: "c", toSectionId: "c-1",
        fromExitSec: 60, toEntrySec: 10,
      }),
      fromTrackId: "b",
      fromSectionId: "b-out",
      toTrackId: "c",
      toSectionId: "c-1",
      fromExitSec: 60,
      toEntrySec: 10,
      duration: 4,
    },
  ],
});
assert.match(
  validateArrangementContext(invalidIntermediateTimeline, {
    trackIds: new Set(["a", "b", "c"]),
    sectionsById: new Map([
      ["a-1", { trackId: "a", startSec: 0, endSec: 90 }],
      ["b-in", { trackId: "b", startSec: 50, endSec: 70 }],
      ["b-out", { trackId: "b", startSec: 50, endSec: 70 }],
      ["c-1", { trackId: "c", startSec: 10, endSec: 60 }],
    ]),
    durationsByTrackId: new Map([
      ["a", 120],
      ["b", 140],
      ["c", 100],
    ]),
    transitionCandidatesById: new Map(
      invalidIntermediateTimeline.transitions.map((transition) => [
        transition.transitionCandidateId!,
        transition,
      ]),
    ),
  }).join("; "),
  /intermediate segment.*available/i,
);
const durationContext = {
  trackIds: new Set(["a", "b"]),
  sectionsById: new Map([
    ["a-1", { trackId: "a", startSec: 0, endSec: 90 }],
    ["b-1", { trackId: "b", startSec: 10, endSec: 60 }],
  ]),
  durationsByTrackId: new Map([
    ["a", 120],
    ["b", 140],
  ]),
  targetDurationSec: 60,
  transitionCandidatesById: new Map([
    [plan.transitions[0].transitionCandidateId!, {
      fromTrackId: "a", fromSectionId: "a-1", toTrackId: "b", toSectionId: "b-1",
      fromExitSec: 80, toEntrySec: 10,
    }],
  ]),
};
assert.equal(estimateArrangementDurationSec(plan, durationContext), 105);
assert.match(
  validateArrangementContext(plan, durationContext).join("; "),
  /planned timeline.*target/i,
);
const imbalancedThreeTrackPlan = ArrangementPlanSchema.parse({
  ...plan,
  orderedTrackIds: ["a", "b", "c"],
  transitions: [
    {
      ...plan.transitions[0],
      transitionCandidateId: createTransitionCandidateAuthority({
        fromTrackId: "a", fromSectionId: "a-1", toTrackId: "b", toSectionId: "b-1",
        fromExitSec: 213, toEntrySec: 0,
      }),
      fromExitSec: 213,
      toEntrySec: 0,
    },
    {
      ...plan.transitions[0],
      transitionId: "t2",
      transitionCandidateId: createTransitionCandidateAuthority({
        fromTrackId: "b", fromSectionId: "b-1", toTrackId: "c", toSectionId: "c-1",
        fromExitSec: 20, toEntrySec: 0,
      }),
      fromTrackId: "b",
      fromSectionId: "b-1",
      toTrackId: "c",
      toSectionId: "c-1",
      fromExitSec: 20,
      toEntrySec: 0,
    },
  ],
});
assert.match(
  validateArrangementContext(imbalancedThreeTrackPlan, {
    trackIds: new Set(["a", "b", "c"]),
    sectionsById: new Map([
      ["a-1", { trackId: "a", startSec: 0, endSec: 220 }],
      ["b-1", { trackId: "b", startSec: 0, endSec: 30 }],
      ["c-1", { trackId: "c", startSec: 0, endSec: 40 }],
    ]),
    durationsByTrackId: new Map([["a", 220], ["b", 30], ["c", 40]]),
    targetDurationSec: 240,
    transitionCandidatesById: new Map(
      imbalancedThreeTrackPlan.transitions.map((transition) => [
        transition.transitionCandidateId!, transition,
      ]),
    ),
  }).join("; "),
  /trackBalance: a is planned for 213\.0s/i,
);

// Track Share Fairness Rule: never squeeze a closing song into a 14s sliver
// while letting another song hog 5+ minutes of a 10-minute 4-track medley.
const squeezedFinalePlan = ArrangementPlanSchema.parse({
  ...plan,
  orderedTrackIds: ["t1", "t2", "t3", "t4"],
  transitions: [
    {
      ...plan.transitions[0],
      transitionId: "tr-1",
      transitionCandidateId: createTransitionCandidateAuthority({
        fromTrackId: "t1", fromSectionId: "t1-1", toTrackId: "t2", toSectionId: "t2-1",
        fromExitSec: 176, toEntrySec: 0,
      }),
      fromTrackId: "t1", fromSectionId: "t1-1", toTrackId: "t2", toSectionId: "t2-1",
      fromExitSec: 176, toEntrySec: 0, duration: 5,
    },
    {
      ...plan.transitions[0],
      transitionId: "tr-2",
      transitionCandidateId: createTransitionCandidateAuthority({
        fromTrackId: "t2", fromSectionId: "t2-1", toTrackId: "t3", toSectionId: "t3-1",
        fromExitSec: 336, toEntrySec: 0,
      }),
      fromTrackId: "t2", fromSectionId: "t2-1", toTrackId: "t3", toSectionId: "t3-1",
      fromExitSec: 336, toEntrySec: 0, duration: 5,
    },
    {
      ...plan.transitions[0],
      transitionId: "tr-3",
      transitionCandidateId: createTransitionCandidateAuthority({
        fromTrackId: "t3", fromSectionId: "t3-1", toTrackId: "t4", toSectionId: "t4-1",
        fromExitSec: 97, toEntrySec: 114,
      }),
      fromTrackId: "t3", fromSectionId: "t3-1", toTrackId: "t4", toSectionId: "t4-1",
      fromExitSec: 97, toEntrySec: 114, duration: 5,
    },
  ],
});
const squeezedErrors = validateArrangementContext(squeezedFinalePlan, {
  trackIds: new Set(["t1", "t2", "t3", "t4"]),
  sectionsById: new Map([
    ["t1-1", { trackId: "t1", startSec: 0, endSec: 235 }],
    ["t2-1", { trackId: "t2", startSec: 0, endSec: 351 }],
    ["t3-1", { trackId: "t3", startSec: 0, endSec: 137 }],
    ["t4-1", { trackId: "t4", startSec: 0, endSec: 128 }],
  ]),
  durationsByTrackId: new Map([["t1", 235], ["t2", 351], ["t3", 137], ["t4", 128]]),
  targetDurationSec: 600,
  transitionCandidatesById: new Map(
    squeezedFinalePlan.transitions.map((t) => [t.transitionCandidateId!, t]),
  ),
}).join("; ");
assert.match(squeezedErrors, /t4 is squeezed into only 14\.0s/i);
assert.match(squeezedErrors, /t2 is planned for 336\.0s.*exceeds the 46% per-track limit/i);
assert.match(squeezedErrors, /Song lengths are too lopsided/i);
assert.match(
  validateProjectBriefContext(
    { ...brief, trackSummaries: [{ ...brief.trackSummaries[0], durationSec: 121 }, brief.trackSummaries[1]] },
    {
      trackIds: new Set(["a", "b"]),
      sectionsById: new Map([
        ["a-1", { trackId: "a", startSec: 0, endSec: 90 }],
        ["b-1", { trackId: "b", startSec: 10, endSec: 60 }],
      ]),
      durationsByTrackId: new Map([["a", 120], ["b", 140]]),
      targetDurationSec: 300,
      factsByTrackId: authoritativeFacts,
    },
  ).join("; "),
  /durationSec.*authoritative/i,
);
const legacyBrief = {
  ...brief,
  trackSummaries: brief.trackSummaries.map(({ factId: _factId, ...track }) => track),
};
assert.equal(
  bindLegacyProjectBriefAuthority(legacyBrief, {
    trackIds: new Set(["a", "b"]),
    sectionsById: new Map(),
    durationsByTrackId: new Map(),
    factsByTrackId: authoritativeFacts,
  }).trackSummaries.every((track) => Boolean(track.factId)),
  true,
);
const legacyPlan = {
  ...plan,
  transitions: plan.transitions.map(
    ({ transitionCandidateId: _candidateId, ...transition }) => transition,
  ),
};
assert.equal(
  bindLegacyArrangementAuthority(legacyPlan, {
    trackIds: new Set(["a", "b"]),
    sectionsById: new Map(),
    durationsByTrackId: new Map(),
    transitionCandidatesById: new Map([
      [plan.transitions[0].transitionCandidateId!, {
        fromTrackId: "a", fromSectionId: "a-1", toTrackId: "b", toSectionId: "b-1",
        fromExitSec: 80, toEntrySec: 10,
      }],
    ]),
  }).transitions[0].transitionCandidateId,
  plan.transitions[0].transitionCandidateId,
);
const mutatedAuthoritativePlan = bindLegacyArrangementAuthority(
  {
    ...plan,
    transitions: [{
      ...plan.transitions[0],
      fromTrackId: "b",
      fromSectionId: "b-1",
      toTrackId: "a",
      toSectionId: "a-1",
      fromExitSec: 1,
      toEntrySec: 2,
    }],
  },
  {
    trackIds: new Set(["a", "b"]),
    sectionsById: new Map(),
    durationsByTrackId: new Map(),
    transitionCandidatesById: new Map([
      [plan.transitions[0].transitionCandidateId!, {
        fromTrackId: "a", fromSectionId: "a-1", toTrackId: "b", toSectionId: "b-1",
        fromExitSec: 80, toEntrySec: 10,
      }],
    ]),
  },
);
assert.deepEqual(
  mutatedAuthoritativePlan.transitions[0],
  plan.transitions[0],
  "a valid candidate ID must restore its measured transition fields",
);
assert.equal(
  ArrangementPlanSchema.safeParse(mutatedAuthoritativePlan).success,
  true,
  "binding an analysis candidate must not copy analysis-only keys into the strict plan",
);
assert.match(
  validateArrangementContext(
    { ...plan, transitions: [{ ...plan.transitions[0], transitionCandidateId: "invented" }] },
    {
      trackIds: new Set(["a", "b"]),
      sectionsById: new Map([
        ["a-1", { trackId: "a", startSec: 0, endSec: 90 }],
        ["b-1", { trackId: "b", startSec: 10, endSec: 60 }],
      ]),
      durationsByTrackId: new Map([["a", 120], ["b", 140]]),
      transitionCandidatesById: new Map(),
    },
  ).join("; "),
  /candidate.*authoritative/i,
);
const executionRequest = TransitionExecutionRequestSchema.parse({
  transitionId: "t1",
  fromTrackId: "a",
  fromSectionId: "a-1",
  toTrackId: "b",
  toSectionId: "b-1",
  style: "smooth_blend",
  duration: 5,
  beatAlign: true,
});
assert.deepEqual(
  validateTransitionExecutionContext(executionRequest, plan),
  [],
);
assert.match(
  validateTransitionExecutionContext(
    { ...executionRequest, toTrackId: "a" },
    plan,
  )[0],
  /Does not match locked transition/,
);
assert.match(
  validateTransitionExecutionContext(
    { ...executionRequest, style: "beat_aligned" },
    plan,
  )[0],
  /style: Does not match locked transition/,
);
assert.match(
  validateTransitionExecutionContext(
    { ...executionRequest, duration: 3 },
    plan,
  )[0],
  /duration: Does not match locked transition/,
);
assert.match(
  validateTransitionExecutionContext(
    { ...executionRequest, beatAlign: false },
    plan,
  )[0],
  /beatAlign: Does not match locked transition/,
);

const mutablePlan = ArrangementPlanSchema.parse({
  ...plan,
  transitions: [
    {
      ...plan.transitions[0],
      executionPermissions: {
        styleMutable: true,
        allowedStyles: ["smooth_blend", "beat_aligned"],
        durationMutable: true,
        minDuration: 3,
        maxDuration: 6,
        beatAlignMutable: true,
      },
    },
  ],
});
assert.deepEqual(
  validateTransitionExecutionContext(
    {
      ...executionRequest,
      style: "beat_aligned",
      duration: 3,
      beatAlign: false,
    },
    mutablePlan,
  ),
  [],
);
assert.match(
  validateTransitionExecutionContext(
    { ...executionRequest, style: "dramatic_cut" },
    mutablePlan,
  )[0],
  /style: Not allowed/,
);
assert.match(
  validateTransitionExecutionContext(
    { ...executionRequest, duration: 8 },
    mutablePlan,
  )[0],
  /duration: Outside allowed bounds/,
);

const tooLarge = measureProviderRequest({ text: "x".repeat(110 * 1024) });
assert.equal(tooLarge.withinLimits, false);

const candidate = (
  version: number,
  score: number | undefined,
  approved = false,
): RenderCandidate => ({
  candidateId: `candidate-${version}`,
  candidateVersion: version,
  parentCandidateId: null,
  arrangementVersion: 1,
  executionVersion: version,
  outputPath: `candidate-${version}.mp3`,
  debugPaths: [],
  previewPaths: [],
  sizeBytes: 10,
  sha256: "a".repeat(64),
  durationSec: 10,
  technicallyValid: true,
  metrics: score === undefined ? {} : { overallScore: score },
  reviewStatus: approved ? "approved" : "changes_requested",
  warnings: [],
  createdAt: new Date(version * 1000).toISOString(),
});

const previewArtifact = TransitionPreviewArtifactSchema.parse({
  schemaVersion: 1,
  transitionId: "transition-1",
  fromTrackId: "a",
  fromSectionId: "a-1",
  toTrackId: "b",
  toSectionId: "b-1",
  planHash: "b".repeat(64),
  outputPath: "transition-exec-001-a_to_b.mp3",
  sizeBytes: 4096,
  sha256: "c".repeat(64),
  durationSec: 4,
  actualFromExitSec: 40,
  actualToEntrySec: 8,
  durationUsed: 4,
  correctionPolicyVersion: 1,
  correctionPreset: null,
  quality: {
    policyVersion: 1,
    analysisVersion: "transition-preview-quality-v1",
    technicallyValid: true,
    hardFailures: [],
    warnings: [],
    sampleRateHz: 48_000,
    channels: 2,
    peakDbfs: -2,
    clippingRatio: 0,
    silenceRatio: 0,
    longestSilenceSec: 0,
    seamEnergyDip: 0.1,
    loudnessJumpDb: 1,
    spectralShock: 0.1,
    rhythmDiscontinuity: null,
    vocalCollisionRisk: null,
    vocalCollisionConfidence: 0,
    plannedTimingDeltaSec: 0,
    measuredAt: "2026-07-26T00:00:00.000Z",
  },
  verifiedAt: "2026-07-26T00:00:00.000Z",
});
assert.equal(previewArtifact.transitionId, "transition-1");
assert.throws(
  () =>
    TransitionPreviewArtifactSchema.parse({
      ...previewArtifact,
      sha256: "not-a-hash",
    }),
  /invalid/i,
);
assert.equal(
  chooseBestCandidate([candidate(1, 90), candidate(2, 80, true)])
    ?.candidateVersion,
  2,
);
assert.equal(
  chooseBestCandidate([candidate(1, 90), candidate(2, 90)])?.candidateVersion,
  2,
);

// A plan that does not start with the user's chosen song is rejected.
{
  const openingContext = {
    trackIds: new Set(["a", "b"]),
    sectionsById: new Map([
      ["a-1", { trackId: "a", startSec: 0, endSec: 90 }],
      ["b-1", { trackId: "b", startSec: 10, endSec: 60 }],
    ]),
    durationsByTrackId: new Map([["a", 120], ["b", 140]]),
  };
  const mustStart = "must start with the song the user chose";
  assert.ok(
    validateArrangementContext(plan, { ...openingContext, openingTrackId: "b" })
      .some((error) => error.includes(mustStart)),
    "a plan starting with a must be rejected when the user chose b",
  );
  assert.ok(
    !validateArrangementContext(plan, { ...openingContext, openingTrackId: "a" })
      .some((error) => error.includes(mustStart)),
    "a plan starting with the chosen song passes this check",
  );
  assert.ok(
    !validateArrangementContext(plan, openingContext)
      .some((error) => error.includes(mustStart)),
    "no choice means no opening rule",
  );
}

// Flexible duration tolerance: ±20% (min 10s, capped at ±180s / ±3 min)
assert.equal(computeTargetDurationToleranceSec(60), 12);
assert.equal(computeTargetDurationToleranceSec(300), 60);
assert.equal(computeTargetDurationToleranceSec(600), 120);
assert.equal(computeTargetDurationToleranceSec(900), 180);
assert.equal(computeTargetDurationToleranceSec(1500), 180);
// A 105s arrangement against a 125s target (-16%) is accepted inside ±20%
assert.equal(
  validateArrangementContext(plan, { ...durationContext, targetDurationSec: 125 })
    .some((error) => /planned timeline.*target/i.test(error)),
  false,
  "an arrangement within ±20% of the target duration must be accepted",
);

console.log("specialistWorkflow tests passed");
