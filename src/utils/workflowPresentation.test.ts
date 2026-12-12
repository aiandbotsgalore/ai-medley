import assert from "node:assert/strict";
import type { CandidateReviewProjection } from "../server/candidateReviewProjection";
import { deriveWorkflowPresentation } from "./workflowPresentation";

const base = {
  status: "idle" as const,
  selectedTrackCount: 3,
  libraryTrackCount: 4,
  configLoaded: true,
  hasProviderCredential: true,
  providerLabel: "OpenRouter",
};

assert.equal(deriveWorkflowPresentation(base).title, "Ready to create medley drafts");
assert.equal(deriveWorkflowPresentation({ ...base, selectedTrackCount: 1 }).stageId, "prepare");
assert.equal(
  deriveWorkflowPresentation({ ...base, hasProviderCredential: false }).title,
  "OpenRouter setup needed",
);

const review = {
  status: "review_required",
  title: "Choose the draft you want to make final",
  message: "Only your choice can create the final MP3.",
  candidateCount: 2,
  actions: ["approve_candidate"],
  final: null,
} as unknown as CandidateReviewProjection;
const choosing = deriveWorkflowPresentation({
  ...base,
  status: "manual_review_required",
  review,
});
assert.equal(choosing.stageId, "review");
assert.equal(choosing.preservedWork, "2 drafts preserved and visible.");
assert.equal(choosing.isVerifiedFinal, false);

const unverifiedCompleted = deriveWorkflowPresentation({
  ...base,
  status: "completed",
});
assert.equal(unverifiedCompleted.title, "Final verification required");
assert.equal(unverifiedCompleted.isVerifiedFinal, false);
assert.notEqual(unverifiedCompleted.tone, "verified");

const falselyFinalized = deriveWorkflowPresentation({
  ...base,
  status: "completed",
  review: {
    ...review,
    status: "finalized",
    title: "Final MP3 created successfully",
    final: { integrityVerified: false },
  } as CandidateReviewProjection,
});
assert.equal(falselyFinalized.isVerifiedFinal, false);
assert.notEqual(falselyFinalized.title, "Final MP3 created successfully");

const verified = deriveWorkflowPresentation({
  ...base,
  status: "completed",
  review: {
    ...review,
    status: "finalized",
    title: "Final MP3 created successfully",
    message: "The selected draft was verified.",
    final: { integrityVerified: true },
  } as CandidateReviewProjection,
});
assert.equal(verified.stageId, "verify");
assert.equal(verified.isVerifiedFinal, true);
assert.equal(verified.tone, "verified");

const rendering = deriveWorkflowPresentation({
  ...base,
  status: "running",
  currentPhase: "BUILD — Constructing Medley",
  renderProgress: { percent: 42 },
});
assert.equal(rendering.stageId, "render");

const reconnecting = deriveWorkflowPresentation({
  ...base,
  status: "running",
  streamStatus: "reconnecting",
});
assert.match(reconnecting.connectionNotice ?? "", /preserved drafts are unaffected/i);

const runningOverStaleReview = deriveWorkflowPresentation({
  ...base,
  status: "running",
  review,
  currentPhase: "APPLYING BATCH TWEAKS",
});
assert.equal(runningOverStaleReview.stageId, "render");
assert.equal(runningOverStaleReview.tone, "active");
assert.notEqual(runningOverStaleReview.title, review.title);

const runningOverFinalizedReview = deriveWorkflowPresentation({
  ...base,
  status: "running",
  review: {
    ...review,
    status: "finalized",
    title: "Final MP3 created successfully",
    final: { integrityVerified: true },
  } as CandidateReviewProjection,
  currentPhase: "POLISHING TRANSITIONS (PASS 1/4)",
});
assert.equal(runningOverFinalizedReview.stageId, "render");
assert.equal(runningOverFinalizedReview.isVerifiedFinal, false);
assert.match(runningOverFinalizedReview.title, /Polishing rough transitions.*Pass 1\/4/i);
assert.match(
  runningOverFinalizedReview.preservedWork ?? "",
  /none of your 3 draft slots are used/i,
);

const seamRepairPhase = deriveWorkflowPresentation({
  ...base,
  status: "running",
  currentPhase: "seam_repair",
});
assert.equal(seamRepairPhase.stageId, "render");
assert.equal(seamRepairPhase.title, "Polishing rough transitions");
assert.match(
  seamRepairPhase.message,
  /Testing cleaner seam strategies locally/i,
);
assert.match(
  seamRepairPhase.preservedWork ?? "",
  /none of your 3 draft slots are used/i,
);

const polishingTransitions = deriveWorkflowPresentation({
  ...base,
  status: "running",
  currentPhase: "POLISHING TRANSITIONS",
});
assert.equal(polishingTransitions.stageId, "render");
assert.match(
  polishingTransitions.preservedWork ?? "",
  /none of your 3 draft slots are used/i,
);

console.log("workflowPresentation tests passed");
