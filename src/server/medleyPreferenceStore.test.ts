import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  appendCandidatePreferenceFeedback,
  appendMedleyPreferenceReset,
  ensureMedleyPreferenceStore,
  readMedleyPreferenceEvents,
  readMedleyPreferenceStatus,
} from "./medleyPreferenceStore";
import type {
  CandidateHumanReview,
  CandidateManifest,
} from "../types/specialistWorkflow";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "medley-preferences-"));
const filePath = path.join(root, "taste-preferences.json");
ensureMedleyPreferenceStore(filePath);

const manifest: CandidateManifest = {
  schemaVersion: 1,
  sessionId: "taste-session",
  workflowMode: "automatic",
  selectedCandidateId: null,
  finalizedCandidateId: null,
  finalOutputPath: null,
  candidates: [{
    candidateId: "candidate-001",
    candidateVersion: 1,
    parentCandidateId: null,
    arrangementVersion: 1,
    executionVersion: 1,
    planHash: "a".repeat(64),
    resolvedTransitions: [{
      transitionId: "transition-1",
      fromTrackId: "track-a",
      fromSectionId: "track-a-chorus",
      toTrackId: "track-b",
      toSectionId: "track-b-intro",
      fromExitSec: 40,
      toEntrySec: 4,
      duration: 4,
      durationUsed: 4,
      style: "smooth_blend",
      beatAlign: true,
      actualFromExitSec: 40,
      actualToEntrySec: 4,
      executionVersion: 1,
      outputPath: null,
      notes: "",
    }],
    outputPath: path.join(root, "candidate.mp3"),
    debugPaths: [],
    previewPaths: [],
    sizeBytes: 100,
    sha256: "b".repeat(64),
    durationSec: 80,
    technicallyValid: true,
    metrics: {},
    reviewStatus: "pending",
    warnings: [],
    createdAt: "2026-07-26T12:00:00.000Z",
  }],
  technicalEvaluations: [],
  musicalReviews: [],
  humanReviews: [],
  updatedAt: "2026-07-26T12:00:00.000Z",
};
const review: CandidateHumanReview = {
  candidateId: "candidate-001",
  decision: "approved",
  notes: ["Explicit choice"],
  preferenceModelVersion: "medley-taste-v1",
  preferenceTags: ["transition_smoothness"],
  reviewedAt: "2026-07-26T12:01:00.000Z",
};

const first = appendCandidatePreferenceFeedback({
  filePath,
  sessionId: manifest.sessionId,
  manifest,
  review,
  recordedAt: "2026-07-26T12:01:01.000Z",
});
assert.equal(first.appended, true);
assert.equal(first.model.selectedCount, 1);
const replay = appendCandidatePreferenceFeedback({
  filePath,
  sessionId: manifest.sessionId,
  manifest,
  review,
  recordedAt: "2026-07-26T12:01:02.000Z",
});
assert.equal(replay.appended, false);
assert.equal(readMedleyPreferenceEvents(filePath).length, 1);

appendMedleyPreferenceReset({
  filePath,
  recordedAt: "2026-07-26T12:02:00.000Z",
});
const status = readMedleyPreferenceStatus(filePath);
assert.equal(status.totalEventCount, 2);
assert.equal(status.model.activeEventCount, 0);
assert.equal(status.resetCount, 1);
assert.equal(fs.existsSync(`${filePath}.bak`), true);

fs.rmSync(root, { recursive: true, force: true });
console.log("medley preference store tests passed");
