import assert from "node:assert/strict";
import {
  ArrangementPlanSchema,
  type SpecialistContext,
} from "../types/specialistWorkflow";
import {
  isRecoveredCandidateCompatibleWithExecution,
  resolveTransitionPreviewWindow,
  resolveAutomaticRenderTransitions,
  sanitizeResolvedTransitionsForManifest,
} from "./transitionResolution";

const clampedPreviewWindow = resolveTransitionPreviewWindow({
  fromExitSec: 267.1,
  toEntrySec: 141.3,
  durationSec: 4,
  fromSourceDurationSec: 267.08,
  toSourceDurationSec: 256.9,
});
assert.equal(clampedPreviewWindow.fromStartSec, 262.955);
assert.equal(clampedPreviewWindow.actualFromExitSec, 266.955);
assert.equal(clampedPreviewWindow.toStartSec, 141.3);
assert.equal(clampedPreviewWindow.maxSafeFromExitSec, 266.955);
assert.throws(
  () =>
    resolveTransitionPreviewWindow({
      fromExitSec: 2,
      toEntrySec: 0,
      durationSec: 4,
      fromSourceDurationSec: 4.124,
      toSourceDurationSec: 10,
    }),
  /shorter than the requested transition preview/,
);

const plan = ArrangementPlanSchema.parse({
  schemaVersion: 1,
  arrangementVersion: 1,
  projectId: "session-1",
  strategy: "Fixture",
  orderedTrackIds: ["a", "b"],
  transitions: [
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
      executionPermissions: {
        styleMutable: true,
        allowedStyles: ["smooth_blend", "beat_aligned"],
        durationMutable: true,
        minDuration: 3,
        maxDuration: 6,
      },
    },
  ],
  confidence: 0.8,
  warnings: [],
});

const context: SpecialistContext = {
  trackIds: new Set(["a", "b"]),
  sectionsById: new Map([
    ["a-1", { trackId: "a", startSec: 0, endSec: 90 }],
    ["b-1", { trackId: "b", startSec: 10, endSec: 60 }],
  ]),
  durationsByTrackId: new Map([
    ["a", 120],
    ["b", 140],
  ]),
};

const resolved = resolveAutomaticRenderTransitions({
  plan,
  executionVersion: 2,
  executionRecords: {
    t1: {
      request: {
        transitionId: "t1",
        fromTrackId: "a",
        fromSectionId: "a-1",
        toTrackId: "b",
        toSectionId: "b-1",
        style: "beat_aligned",
        duration: 4,
        beatAlign: true,
      },
      success: true,
      actualFromExitSec: 79,
      actualToEntrySec: 12,
      previewPath: "workdir/session-1/transition.mp3",
      renderPolicyVersion: 2,
      fromGainDb: -3.5,
      toGainDb: 0,
      error: null,
    },
  },
  context,
});
assert.deepEqual(resolved.errors, []);
assert.equal(resolved.transitions[0].style, "beat_aligned");
assert.equal(resolved.transitions[0].durationUsed, 4);
assert.equal(
  resolved.transitions[0].outputPath,
  "workdir/session-1/transition.mp3",
);
assert.equal(resolved.transitions[0].renderPolicyVersion, 2);
assert.equal(resolved.transitions[0].fromGainDb, -3.5);
assert.equal(resolved.transitions[0].toGainDb, 0);
const renderTimeTransition = {
  ...resolved.transitions[0],
  _resolvedFromExitSec: 79,
  _resolvedToEntrySec: 12,
};
const persisted = sanitizeResolvedTransitionsForManifest([renderTimeTransition]);
assert.equal(persisted.length, 1);
assert.equal(persisted[0].actualFromExitSec, 79);
assert.equal(persisted[0].actualToEntrySec, 12);
assert.equal("_resolvedFromExitSec" in persisted[0], false);
assert.equal("_resolvedToEntrySec" in persisted[0], false);

assert.equal(
  isRecoveredCandidateCompatibleWithExecution(
    {
      candidateId: "candidate-001",
      candidateVersion: 1,
      parentCandidateId: null,
      arrangementVersion: 1,
      executionVersion: 1,
      resolvedTransitions: resolved.transitions,
      outputPath: "workdir/session-1/candidate-001.mp3",
      debugPaths: [],
      previewPaths: [],
      sizeBytes: 1,
      sha256: "a".repeat(64),
      durationSec: 1,
      technicallyValid: true,
      metrics: {},
      reviewStatus: "pending",
      warnings: [],
      createdAt: new Date().toISOString(),
    },
    {
      schemaVersion: 1,
      executionVersion: 2,
      arrangementVersion: 1,
      attemptedTransitions: [
        {
          ...plan.transitions[0],
          duration: 4,
          style: "beat_aligned",
          success: true,
          actualFromExitSec: 79,
          actualToEntrySec: 12,
          previewPath: "workdir/session-1/new-preview.mp3",
          error: null,
        },
      ],
      technicalWarnings: [],
      unresolvedFailures: [],
      completedAt: new Date().toISOString(),
    },
  ),
  true,
);
assert.equal(
  isRecoveredCandidateCompatibleWithExecution(
    {
      candidateId: "candidate-old-policy",
      candidateVersion: 1,
      parentCandidateId: null,
      arrangementVersion: 1,
      executionVersion: 1,
      resolvedTransitions: resolved.transitions.map(
        ({ renderPolicyVersion: _policy, fromGainDb: _from, toGainDb: _to, ...transition }) =>
          transition,
      ),
      outputPath: "workdir/session-1/candidate-old-policy.mp3",
      debugPaths: [],
      previewPaths: [],
      sizeBytes: 1,
      sha256: "b".repeat(64),
      durationSec: 1,
      technicallyValid: true,
      metrics: {},
      reviewStatus: "pending",
      warnings: [],
      createdAt: new Date().toISOString(),
    },
    {
      schemaVersion: 1,
      executionVersion: 2,
      arrangementVersion: 1,
      attemptedTransitions: [
        {
          ...plan.transitions[0],
          duration: 4,
          style: "beat_aligned",
          success: true,
          actualFromExitSec: 79,
          actualToEntrySec: 12,
          previewPath: "workdir/session-1/new-preview.mp3",
          error: null,
        },
      ],
      technicalWarnings: [],
      unresolvedFailures: [],
      completedAt: new Date().toISOString(),
    },
  ),
  false,
  "A candidate made before level matching must never be recovered as a current render",
);

const forged = resolveAutomaticRenderTransitions({
  plan,
  executionVersion: 2,
  executionRecords: {
    t1: {
      request: {
        transitionId: "t1",
        fromTrackId: "a",
        fromSectionId: "a-1",
        toTrackId: "b",
        toSectionId: "b-1",
        style: "dramatic_cut",
        duration: 4,
        beatAlign: true,
      },
      success: true,
      actualFromExitSec: 79,
      actualToEntrySec: 12,
      previewPath: "workdir/session-1/transition.mp3",
      error: null,
    },
  },
  context,
});
assert.match(forged.errors.join("; "), /style: Not allowed/);

const outOfSection = resolveAutomaticRenderTransitions({
  plan,
  executionVersion: 2,
  executionRecords: {
    t1: {
      request: {
        transitionId: "t1",
        fromTrackId: "a",
        fromSectionId: "a-1",
        toTrackId: "b",
        toSectionId: "b-1",
        style: "smooth_blend",
        duration: 5,
        beatAlign: true,
      },
      success: true,
      actualFromExitSec: 95,
      actualToEntrySec: 12,
      previewPath: "workdir/session-1/transition.mp3",
      error: null,
    },
  },
  context,
});
assert.match(outOfSection.errors.join("; "), /outside the selected section/);

// Server-recorded postTrimFromExitSec / postTrimToEntrySec passes within [0, sourceDurationSec]
// and non-overlapping neighbor bounds, even when dead-air trim moved outside section bounds.
const postTrimValid = resolveAutomaticRenderTransitions({
  plan,
  executionVersion: 2,
  executionRecords: {
    t1: {
      request: {
        transitionId: "t1",
        fromTrackId: "a",
        fromSectionId: "a-1",
        toTrackId: "b",
        toSectionId: "b-1",
        style: "smooth_blend",
        duration: 5,
        beatAlign: true,
      },
      success: true,
      actualFromExitSec: 95.1,
      actualToEntrySec: 65.2,
      postTrimFromExitSec: 95,
      postTrimToEntrySec: 65,
      previewPath: "workdir/session-1/transition.mp3",
      error: null,
    },
  },
  context,
});
assert.deepEqual(postTrimValid.errors, []);

// Post-trim exceeding source duration must still fail
const postTrimPastEnd = resolveAutomaticRenderTransitions({
  plan,
  executionVersion: 2,
  executionRecords: {
    t1: {
      request: {
        transitionId: "t1",
        fromTrackId: "a",
        fromSectionId: "a-1",
        toTrackId: "b",
        toSectionId: "b-1",
        style: "smooth_blend",
        duration: 5,
        beatAlign: true,
      },
      success: true,
      actualFromExitSec: 125,
      actualToEntrySec: 12,
      postTrimFromExitSec: 125,
      previewPath: "workdir/session-1/transition.mp3",
      error: null,
    },
  },
  context,
});
assert.match(postTrimPastEnd.errors.join("; "), /exceeds source duration/i);

console.log("transitionResolution tests passed");
