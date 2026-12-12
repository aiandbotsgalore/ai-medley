import assert from "node:assert/strict";
import {
  AUTO_REPAIR_BUDGET,
  MEDLEY_QUALITY_THRESHOLDS,
  classifySeamHealth,
  computeCompiledDurationToleranceSec,
  computeSeamQualityIndex,
  createEmptyBudgetUsage,
  evaluateSeamDelta,
  meetsOverallMedleyGate,
  resolveStyleThresholdPolicy,
  totalAiCallsUsed,
} from "./qualityThresholds";

// 1. Baseline Red / Amber / Green classification & loudness fallback preset
{
  const redLoudness = classifySeamHealth({
    ai: {
      smoothnessPercent: 72,
      deadAirProb: 0.1,
      loudnessJumpProb: 0.65,
      vocalClashProb: 0.1,
      rhythmClashProb: 0.1,
    },
    pcm: { loudnessJumpDb: 7.2, silenceRatio: 0.02, longestSilenceSec: 0.1 },
    style: "smooth_blend",
  });
  assert.equal(redLoudness.tone, "bad");
  assert.equal(redLoudness.primaryDefect, "loudness_jump");
  assert.equal(redLoudness.suggestedPreset, "level_match_seam");

  // Rhythm clash must now flag red even if smoothness >= 70
  const redRhythm = classifySeamHealth({
    ai: {
      smoothnessPercent: 75,
      deadAirProb: 0.05,
      loudnessJumpProb: 0.05,
      vocalClashProb: 0.05,
      rhythmClashProb: 0.78,
    },
    style: "beat_aligned",
  });
  assert.equal(redRhythm.tone, "bad");
  assert.equal(redRhythm.primaryDefect, "rhythm_clash");
  assert.equal(redRhythm.suggestedPreset, "pivot_note");

  // Clean green seam
  const green = classifySeamHealth({
    ai: {
      smoothnessPercent: 86,
      deadAirProb: 0.05,
      loudnessJumpProb: 0.1,
      vocalClashProb: 0.08,
      rhythmClashProb: 0.06,
    },
    pcm: {
      loudnessJumpDb: 1.4,
      silenceRatio: 0.0,
      longestSilenceSec: 0.0,
      seamEnergyDip: 0.15,
      spectralShock: 0.1,
    },
    style: "harmonic_blend",
  });
  assert.equal(green.tone, "good");
  assert.equal(green.primaryDefect, null);
  assert.ok(green.sqi >= 80, `Expected green SQI >= 80, got ${green.sqi}`);
}

// 2. Style-aware threshold precedence (overrides BOTH AI prob AND PCM for ONLY the intended defect)
{
  // dramatic_cut tolerates 0.65 loudnessJumpProb and 7.4 dB jump (not red), still catches vocal clash
  const cutOk = classifySeamHealth({
    ai: {
      smoothnessPercent: 70,
      deadAirProb: 0.05,
      loudnessJumpProb: 0.65,
      vocalClashProb: 0.05,
      rhythmClashProb: 0.8,
    },
    pcm: { loudnessJumpDb: 7.4, spectralShock: 0.85, rhythmDiscontinuity: 0.9 },
    style: "dramatic_cut",
  });
  assert.notEqual(cutOk.tone, "bad", "Intentional dramatic_cut should not be flagged red for moderate impact jump");

  const cutVocalBad = classifySeamHealth({
    ai: {
      smoothnessPercent: 72,
      deadAirProb: 0.05,
      loudnessJumpProb: 0.4,
      vocalClashProb: 0.72,
      rhythmClashProb: 0.7,
    },
    style: "dramatic_cut",
  });
  assert.equal(cutVocalBad.tone, "bad");
  assert.equal(cutVocalBad.primaryDefect, "vocal_clash");

  // energy_ramp relaxes loudness jump ONLY on upward lift (signedLoudnessDeltaDb > 0)
  const rampLiftOk = classifySeamHealth({
    ai: {
      smoothnessPercent: 74,
      deadAirProb: 0.05,
      loudnessJumpProb: 0.64,
      vocalClashProb: 0.05,
      rhythmClashProb: 0.1,
    },
    pcm: { loudnessJumpDb: 6.8, signedLoudnessDeltaDb: +6.8 },
    style: "energy_ramp",
  });
  assert.notEqual(rampLiftOk.tone, "bad");

  const rampDropBad = classifySeamHealth({
    ai: {
      smoothnessPercent: 74,
      deadAirProb: 0.05,
      loudnessJumpProb: 0.64,
      vocalClashProb: 0.05,
      rhythmClashProb: 0.1,
    },
    pcm: { loudnessJumpDb: 6.8, signedLoudnessDeltaDb: -6.8 },
    style: "energy_ramp",
  });
  assert.equal(rampDropBad.tone, "bad");

  // reset_moment allows parameter-driven breath (e.g. 1.0s on 3s transition) but flags excessive 2.2s dead air
  const resetPolicy = resolveStyleThresholdPolicy({
    style: "reset_moment",
    plannedDurationSec: 3.0,
  });
  assert.ok(resetPolicy.longestSilenceRed >= 1.0 && resetPolicy.longestSilenceRed <= 1.4);

  const resetOk = classifySeamHealth({
    ai: {
      smoothnessPercent: 72,
      deadAirProb: 0.62,
      loudnessJumpProb: 0.1,
      vocalClashProb: 0.05,
      rhythmClashProb: 0.85,
    },
    pcm: { longestSilenceSec: 0.95, silenceRatio: 0.3, seamEnergyDip: 0.9 },
    style: "reset_moment",
    plannedDurationSec: 3.0,
  });
  assert.notEqual(resetOk.tone, "bad");

  const resetTooLong = classifySeamHealth({
    ai: {
      smoothnessPercent: 72,
      deadAirProb: 0.5,
      loudnessJumpProb: 0.1,
      vocalClashProb: 0.05,
      rhythmClashProb: 0.2,
    },
    pcm: { longestSilenceSec: 2.2, silenceRatio: 0.4 },
    style: "reset_moment",
    plannedDurationSec: 3.0,
  });
  assert.equal(resetTooLong.tone, "bad");
  assert.equal(resetTooLong.primaryDefect, "dead_air");
}

// 3. Strict 5-step conflict-free SQI rollback hierarchy
{
  // Case A: Red -> Amber tier improvement BUT introduced clipping regression -> MUST REVERT (Rule 1 > Rule 2)
  const clipRegression = evaluateSeamDelta({
    before: {
      ai: {
        smoothnessPercent: 44,
        deadAirProb: 0.1,
        loudnessJumpProb: 0.7,
        vocalClashProb: 0.1,
        rhythmClashProb: 0.1,
      },
      pcm: { loudnessJumpDb: 7.0, clippingRatio: 0 },
      style: "smooth_blend",
    },
    after: {
      ai: {
        smoothnessPercent: 62,
        deadAirProb: 0.1,
        loudnessJumpProb: 0.4,
        vocalClashProb: 0.1,
        rhythmClashProb: 0.1,
      },
      pcm: { loudnessJumpDb: 3.5, clippingRatio: 0.002 },
      style: "smooth_blend",
    },
    targetedDefect: "loudness_jump",
  });
  assert.equal(clipRegression.decision, "revert");
  assert.equal(clipRegression.reason, "hard_technical_regression");

  // Case B: Red -> Amber tier flip where SQI actually tanked by > 4 pts due to secondary PCM issues -> REVERT
  const tierFlipSqiTanked = evaluateSeamDelta({
    before: {
      ai: {
        smoothnessPercent: 49,
        deadAirProb: 0.1,
        loudnessJumpProb: 0.56,
        vocalClashProb: 0.1,
        rhythmClashProb: 0.1,
      },
      pcm: { loudnessJumpDb: 4.0, spectralShock: 0.1, seamEnergyDip: 0.1, plannedTimingDeltaSec: 0 },
      style: "smooth_blend",
    },
    after: {
      ai: {
        smoothnessPercent: 51,
        deadAirProb: 0.34,
        loudnessJumpProb: 0.52,
        vocalClashProb: 0.34,
        rhythmClashProb: 0.38,
      },
      pcm: { loudnessJumpDb: 5.9, spectralShock: 0.9, seamEnergyDip: 0.9, plannedTimingDeltaSec: 2.0 },
      style: "smooth_blend",
    },
    targetedDefect: "loudness_jump",
  });
  assert.equal(tierFlipSqiTanked.decision, "revert");

  // Case C: Neutral noise band (-2 < delta < +3, same tier) -> REVERT with no_material_improvement
  const neutral = evaluateSeamDelta({
    before: {
      ai: {
        smoothnessPercent: 42,
        deadAirProb: 0.1,
        loudnessJumpProb: 0.65,
        vocalClashProb: 0.1,
        rhythmClashProb: 0.1,
      },
      pcm: { loudnessJumpDb: 6.5 },
      style: "smooth_blend",
    },
    after: {
      ai: {
        smoothnessPercent: 43,
        deadAirProb: 0.1,
        loudnessJumpProb: 0.64,
        vocalClashProb: 0.1,
        rhythmClashProb: 0.1,
      },
      pcm: { loudnessJumpDb: 6.3 },
      style: "smooth_blend",
    },
    targetedDefect: "loudness_jump",
  });
  assert.equal(neutral.decision, "revert");
  assert.equal(neutral.reason, "no_material_improvement");

  // Case D: Clean Red -> Green improvement -> KEEP
  const cleanFix = evaluateSeamDelta({
    before: {
      ai: {
        smoothnessPercent: 42,
        deadAirProb: 0.1,
        loudnessJumpProb: 0.85,
        vocalClashProb: 0.1,
        rhythmClashProb: 0.1,
      },
      pcm: { loudnessJumpDb: 8.5 },
      style: "smooth_blend",
    },
    after: {
      ai: {
        smoothnessPercent: 78,
        deadAirProb: 0.08,
        loudnessJumpProb: 0.15,
        vocalClashProb: 0.08,
        rhythmClashProb: 0.08,
      },
      pcm: { loudnessJumpDb: 1.8 },
      style: "harmonic_blend",
    },
    targetedDefect: "loudness_jump",
  });
  assert.equal(cleanFix.decision, "keep");
  assert.equal(cleanFix.reason, "tier_improved");
  assert.ok(cleanFix.sqiDelta > 20);
}

// 4. Overall medley gate: orthogonal qualityOutcome + verificationCoverage + hard technical block
{
  const hardFail = meetsOverallMedleyGate({
    technicallyValid: false,
    postRenderSeamHealth: [{ transitionId: "t1", tone: "good", smoothnessPercent: 90 }],
    aiReviewAvailable: true,
    overallScore: 90,
    transitionSmoothness: 90,
    worstSeamSmoothness: 90,
    readyToApproveProb: 0.9,
  });
  assert.equal(hardFail.passed, false);
  assert.equal(hardFail.canPromote, false);

  // Fails when worstSeamSmoothness < 50 or readyToApproveProb < 0.60 even if overall >= 72
  const lowReady = meetsOverallMedleyGate({
    technicallyValid: true,
    postRenderSeamHealth: [{ transitionId: "t1", tone: "warn", smoothnessPercent: 60 }],
    aiReviewAvailable: true,
    overallScore: 76,
    transitionSmoothness: 72,
    worstSeamSmoothness: 60,
    readyToApproveProb: 0.52,
  });
  assert.equal(lowReady.passed, false);
  assert.equal(lowReady.canPromote, true);
  assert.equal(lowReady.qualityOutcome, "best_available");
  assert.equal(lowReady.verificationCoverage, "ai_and_pcm");

  // PCM-only with unresolved red seam -> best_available + pcm_only (orthogonal!)
  const pcmOnlyRough = meetsOverallMedleyGate({
    technicallyValid: true,
    postRenderSeamHealth: [{ transitionId: "t1", tone: "bad" }],
    aiReviewAvailable: false,
  });
  assert.equal(pcmOnlyRough.passed, false);
  assert.equal(pcmOnlyRough.canPromote, true);
  assert.equal(pcmOnlyRough.qualityOutcome, "best_available");
  assert.equal(pcmOnlyRough.verificationCoverage, "pcm_only");

  // Clean AI-verified pass
  const verified = meetsOverallMedleyGate({
    technicallyValid: true,
    deadAirZones: [{ durationSec: 2.7 }], // < 3.0s warn only
    postRenderSeamHealth: [{ transitionId: "t1", tone: "good", smoothnessPercent: 84 }],
    aiReviewAvailable: true,
    overallScore: 82,
    transitionSmoothness: 80,
    worstSeamSmoothness: 84,
    readyToApproveProb: 0.82,
  });
  assert.equal(verified.passed, true);
  assert.equal(verified.qualityOutcome, "verified_clean");
  assert.equal(verified.verificationCoverage, "ai_and_pcm");
}

// 5. Bounded duration tolerance & budget ledger helpers
{
  assert.equal(computeCompiledDurationToleranceSec(1), 1.5);
  assert.equal(computeCompiledDurationToleranceSec(6), 1.9);
  assert.equal(computeCompiledDurationToleranceSec(40), 5.0);
  const usage = createEmptyBudgetUsage();
  assert.equal(totalAiCallsUsed(usage), 0);
  assert.equal(AUTO_REPAIR_BUDGET.maxSeamPassesGlobal, 4);
  assert.equal(MEDLEY_QUALITY_THRESHOLDS.maxTruePeakDbtp, -1.0);
  assert.ok(computeSeamQualityIndex({ pcm: { clippingRatio: 0.01 } }) < 60);
}

console.log("qualityThresholds tests passed");
