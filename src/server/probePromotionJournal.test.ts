import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  readCandidateManifest,
  sha256File,
} from "./candidateStore";
import {
  promoteProbeToCandidate,
  readProbeJournal,
  recordProbeJournalEntry,
  recoverOrCleanupProbesOnStartup,
} from "./probePromotionJournal";
import type { QualityReview, RenderCandidate } from "../types/specialistWorkflow";

function makeCandidatePayload(
  sessionDir: string,
  candidateId: string,
  candidateVersion: number,
  filePath: string,
  technicallyValid = true,
): RenderCandidate {
  const bytes = fs.readFileSync(filePath);
  return {
    candidateId,
    candidateVersion,
    parentCandidateId: null,
    arrangementVersion: 1,
    executionVersion: 1,
    outputPath: path.join(sessionDir, `${candidateId}.mp3`),
    debugPaths: [],
    previewPaths: [],
    sizeBytes: bytes.length,
    sha256: sha256File(filePath),
    durationSec: 120,
    technicallyValid,
    metrics: {},
    reviewStatus: "pending",
    warnings: [],
    createdAt: "2026-07-26T00:00:00.000Z",
  };
}

function makeQualityReview(candidateId: string): QualityReview {
  return {
    schemaVersion: 1,
    reviewSource: "gemini_decisions_audio",
    reviewModel: "gemini-decision-1",
    candidateId,
    candidateVersion: 1,
    arrangementVersion: 1,
    approved: true,
    emotionalArc: 86,
    transitionSmoothness: 84,
    performerIdentity: 85,
    overallScore: 85,
    blockingIssues: [],
    corrections: [],
    warnings: [],
    readyToApproveProb: 0.82,
    worstSeamSmoothness: 78,
    reviewedAt: "2026-07-26T00:01:00.000Z",
  };
}

async function runTests() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ai-medley-probe-journal-"));
  try {
    // (a) Crash simulated right after file rename before manifest write -> recoverOrCleanupProbesOnStartup completes registration
    {
      const sessionId = "session-crash-recovery";
      const sessionDir = path.join(root, sessionId);
      fs.mkdirSync(sessionDir, { recursive: true });
      const targetPath = path.join(sessionDir, "candidate-001.mp3");
      fs.writeFileSync(targetPath, Buffer.from("rendered-medley-audio-bytes-a"));
      const probePath = path.join(sessionDir, "internal-probe-v1.mp3");
      const payload = makeCandidatePayload(sessionDir, "candidate-001", 1, targetPath, true);
      const review = makeQualityReview("candidate-001");

      await recordProbeJournalEntry(root, sessionId, {
        probeId: "probe-v1",
        promotionIdempotencyKey: "promo-key-1",
        status: "promoting",
        probePath,
        targetCandidateId: "candidate-001",
        targetCandidatePath: targetPath,
        sha256: payload.sha256,
        sizeBytes: payload.sizeBytes,
        planHash: null,
        arrangementVersion: 1,
        executionVersion: 1,
        parentCandidateId: null,
        candidatePayload: payload,
        qualityReview: review,
        autoRepairSummary: {
          qualityOutcome: "verified_clean",
          verificationCoverage: "ai_and_pcm",
          passesRun: 1,
          maxPasses: 3,
          repairedCount: 1,
          repairedSeams: [{ transitionId: "t1", strategyApplied: "level_match_seam" }],
          unresolvedSeams: [],
          macroEscalated: false,
          postRenderVerified: true,
        },
        qualityOutcome: "verified_clean",
        verificationCoverage: "ai_and_pcm",
      });

      const beforeManifest = readCandidateManifest(root, sessionId);
      assert.equal(beforeManifest.candidates.length, 0, "Manifest should be empty prior to recovery");

      const recovery = recoverOrCleanupProbesOnStartup(root);
      assert.equal(recovery.recovered.length, 1);
      assert.equal(recovery.recovered[0].candidateId, "candidate-001");

      const afterManifest = readCandidateManifest(root, sessionId);
      assert.equal(afterManifest.candidates.length, 1);
      assert.equal(afterManifest.candidates[0].candidateId, "candidate-001");
      assert.equal(afterManifest.candidates[0].qualityOutcome, "verified_clean");
      assert.equal(afterManifest.musicalReviews.length, 1);
      assert.equal(afterManifest.technicalEvaluations.length, 1);

      const journal = readProbeJournal(root, sessionId);
      assert.equal(journal.probes[0].status, "promoted");
    }

    // (b) Promotion retry with same promotionIdempotencyKey returns already-promoted candidate cleanly
    {
      const sessionId = "session-idempotent-promo";
      const sessionDir = path.join(root, sessionId);
      fs.mkdirSync(sessionDir, { recursive: true });
      const probePath = path.join(sessionDir, "internal-probe-v2.mp3");
      const targetPath = path.join(sessionDir, "candidate-001.mp3");
      const seamSlice = path.join(sessionDir, "probe-seam-v2-T1.mp3");
      const siblingDiscarded = path.join(sessionDir, "internal-probe-v1.mp3");
      fs.writeFileSync(probePath, Buffer.from("verified-probe-v2-audio"));
      fs.writeFileSync(seamSlice, Buffer.from("seam-slice-audio"));
      fs.writeFileSync(siblingDiscarded, Buffer.from("older-probe-v1-audio"));

      const payload = makeCandidatePayload(sessionDir, "candidate-001", 1, probePath, true);
      await recordProbeJournalEntry(root, sessionId, {
        probeId: "probe-v1",
        status: "discarded",
        probePath: siblingDiscarded,
        targetCandidateId: "candidate-001",
        targetCandidatePath: targetPath,
        sha256: sha256File(siblingDiscarded),
        sizeBytes: fs.statSync(siblingDiscarded).size,
        planHash: null,
        arrangementVersion: 1,
        executionVersion: 1,
        parentCandidateId: null,
        candidatePayload: makeCandidatePayload(sessionDir, "candidate-001", 1, siblingDiscarded, true),
        qualityReview: null,
        autoRepairSummary: null,
        qualityOutcome: null,
        verificationCoverage: null,
      });
      await recordProbeJournalEntry(root, sessionId, {
        probeId: "probe-v2",
        status: "verified",
        probePath,
        targetCandidateId: "candidate-001",
        targetCandidatePath: targetPath,
        sha256: payload.sha256,
        sizeBytes: payload.sizeBytes,
        planHash: null,
        arrangementVersion: 1,
        executionVersion: 2,
        parentCandidateId: null,
        candidatePayload: payload,
        qualityReview: null,
        autoRepairSummary: null,
        qualityOutcome: null,
        verificationCoverage: null,
      });

      const first = await promoteProbeToCandidate({
        workDir: root,
        sessionId,
        probeId: "probe-v2",
        promotionIdempotencyKey: "promo-retry-key",
        qualityOutcome: "verified_clean",
        verificationCoverage: "ai_and_pcm",
        qualityReview: makeQualityReview("candidate-001"),
      });
      assert.equal(first.replayed, false);
      assert.equal(first.candidate.candidateId, "candidate-001");
      assert.equal(fs.existsSync(targetPath), true);
      assert.equal(fs.existsSync(probePath), false);
      assert.equal(fs.existsSync(seamSlice), false, "Temporary probe-seam slice should be unlinked on promotion");
      assert.equal(fs.existsSync(siblingDiscarded), false, "Sibling discarded probe should be unlinked on promotion");

      const retry = await promoteProbeToCandidate({
        workDir: root,
        sessionId,
        probeId: "probe-v2",
        promotionIdempotencyKey: "promo-retry-key",
        qualityOutcome: "verified_clean",
        verificationCoverage: "ai_and_pcm",
      });
      assert.equal(retry.replayed, true);
      assert.equal(retry.candidate.candidateId, "candidate-001");
      assert.equal(retry.manifest.candidates.length, 1);
    }

    // (c) Orphan cleanup removes discarded/rendering probes & stray probe-seam files on startup
    {
      const sessionId = "session-orphan-cleanup";
      const sessionDir = path.join(root, sessionId);
      fs.mkdirSync(sessionDir, { recursive: true });
      const renderingProbe = path.join(sessionDir, "internal-probe-v3.mp3");
      const straySeam = path.join(sessionDir, "probe-seam-v3-T2.mp3");
      const legitCandidate = path.join(sessionDir, "candidate-001.mp3");
      fs.writeFileSync(renderingProbe, Buffer.from("incomplete-probe"));
      fs.writeFileSync(straySeam, Buffer.from("stray-seam"));
      fs.writeFileSync(legitCandidate, Buffer.from("keep-me"));

      const payload = makeCandidatePayload(sessionDir, "candidate-002", 2, renderingProbe, true);
      await recordProbeJournalEntry(root, sessionId, {
        probeId: "probe-v3",
        status: "rendering",
        probePath: renderingProbe,
        targetCandidateId: "candidate-002",
        targetCandidatePath: path.join(sessionDir, "candidate-002.mp3"),
        sha256: payload.sha256,
        sizeBytes: payload.sizeBytes,
        planHash: null,
        arrangementVersion: 1,
        executionVersion: 3,
        parentCandidateId: null,
        candidatePayload: payload,
        qualityReview: null,
        autoRepairSummary: null,
        qualityOutcome: null,
        verificationCoverage: null,
      });

      const cleanup = recoverOrCleanupProbesOnStartup(root);
      assert.equal(fs.existsSync(renderingProbe), false, "Crashed rendering probe must be removed");
      assert.equal(fs.existsSync(straySeam), false, "Orphan probe-seam slice must be removed");
      assert.equal(fs.existsSync(legitCandidate), true, "Registered candidate MP3 must never be touched");
      assert.ok(cleanup.cleanedFiles.length >= 2);
    }

    // (d) technicallyValid: false is hard-rejected even as best_available
    {
      const sessionId = "session-invalid-reject";
      const sessionDir = path.join(root, sessionId);
      fs.mkdirSync(sessionDir, { recursive: true });
      const badProbe = path.join(sessionDir, "internal-probe-v4.mp3");
      const targetPath = path.join(sessionDir, "candidate-001.mp3");
      fs.writeFileSync(badProbe, Buffer.from("clipping-broken-audio"));

      const badPayload = makeCandidatePayload(sessionDir, "candidate-001", 1, badProbe, false);
      await recordProbeJournalEntry(root, sessionId, {
        probeId: "probe-bad",
        status: "verified",
        probePath: badProbe,
        targetCandidateId: "candidate-001",
        targetCandidatePath: targetPath,
        sha256: badPayload.sha256,
        sizeBytes: badPayload.sizeBytes,
        planHash: null,
        arrangementVersion: 1,
        executionVersion: 4,
        parentCandidateId: null,
        candidatePayload: badPayload,
        qualityReview: null,
        autoRepairSummary: null,
        qualityOutcome: "best_available",
        verificationCoverage: "pcm_only",
      });

      await assert.rejects(
        () =>
          promoteProbeToCandidate({
            workDir: root,
            sessionId,
            probeId: "probe-bad",
            promotionIdempotencyKey: "promo-bad",
            qualityOutcome: "best_available",
            verificationCoverage: "pcm_only",
          }),
        /technicallyValid !== true/i,
      );
      assert.equal(fs.existsSync(targetPath), false, "Invalid probe must never be renamed to candidate");
      assert.equal(readCandidateManifest(root, sessionId).candidates.length, 0);
    }

    console.log("probePromotionJournal tests passed");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

runTests().catch((error) => {
  console.error(error);
  process.exit(1);
});
