import assert from "node:assert/strict";
import {
  hydrateAutomaticArrangementReplay,
  hydrateAutomaticProjectBriefReplay,
  hydrateAutomaticTransitionReplay,
} from "./automaticReplayHydration";

const session: Record<string, any> = { status: "running", logs: [] };
const brief = { projectId: "resume-session" };
const tracks = [{ profile: { trackId: "track-a" } }];
hydrateAutomaticProjectBriefReplay({ session, brief, trackIntelligence: tracks });
assert.equal(session.projectBrief, brief);
assert.equal(session.trackIntelligence, tracks);
assert.equal(session.workflowMode, "automatic");
assert.equal(session.workflowStage, "arrangement");

const arrangement = { arrangementVersion: 1, transitions: [] };
hydrateAutomaticArrangementReplay({ session, arrangement });
assert.equal(session.designPlan, arrangement);
assert.equal(session.workflowStage, "production");

hydrateAutomaticTransitionReplay({
  session,
  executionVersion: 1,
  transitionId: "transition-1",
  request: { transitionId: "transition-1" },
  result: {
    success: true,
    outputPath: "workdir/resume-session/transition-1.mp3",
    actualFromExitSec: 12,
    actualToEntrySec: 4,
    previewEvidence: {
      sizeBytes: 4096,
      sha256: "a".repeat(64),
      durationSec: 5,
      quality: { technicallyValid: true },
      verifiedAt: "2026-07-26T00:00:00.000Z",
    },
  },
});
assert.deepEqual(session.executionResults[1]["transition-1"], {
  request: { transitionId: "transition-1" },
  success: true,
  actualFromExitSec: 12,
  actualToEntrySec: 4,
  previewPath: "workdir/resume-session/transition-1.mp3",
  previewEvidence: {
    sizeBytes: 4096,
    sha256: "a".repeat(64),
    durationSec: 5,
    quality: { technicallyValid: true },
    verifiedAt: "2026-07-26T00:00:00.000Z",
  },
  error: null,
});

hydrateAutomaticTransitionReplay({
  session,
  executionVersion: 2,
  transitionId: "transition-level-matched",
  request: { transitionId: "transition-level-matched" },
  result: {
    success: true,
    actualFromExitSec: 40,
    actualToEntrySec: 8,
    outputPath: "workdir/resume-session/transition-level-matched.mp3",
    renderPolicyVersion: 2,
    fromGainDb: -5.9,
    toGainDb: 0,
  },
});
assert.equal(
  session.executionResults[2]["transition-level-matched"].renderPolicyVersion,
  2,
);
assert.equal(
  session.executionResults[2]["transition-level-matched"].fromGainDb,
  -5.9,
);
assert.deepEqual(session.registeredFiles, [
  "workdir/resume-session/transition-1.mp3",
  "workdir/resume-session/transition-level-matched.mp3",
]);

hydrateAutomaticTransitionReplay({
  session,
  executionVersion: 1,
  transitionId: "transition-failed",
  request: { transitionId: "transition-failed" },
  result: { success: false },
});
assert.equal(session.executionResults[1]["transition-failed"], undefined);

console.log("automatic replay hydration tests passed");
