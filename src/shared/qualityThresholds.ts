import type { z } from "zod";
import type {
  CorrectionPresetSchema,
  TransitionStyleSchema,
} from "../types/specialistWorkflow";

export type CorrectionPreset = z.infer<typeof CorrectionPresetSchema>;
export type TransitionStyle = z.infer<typeof TransitionStyleSchema>;

export type SeamTier = "good" | "warn" | "bad";
export type SeamDefectKind =
  | "fatal_pcm"
  | "dead_air"
  | "loudness_jump"
  | "vocal_clash"
  | "rhythm_clash"
  | "rough";

export type DraftQualityOutcome = "verified_clean" | "best_available";
export type DraftVerificationCoverage = "ai_and_pcm" | "pcm_only";

export const TIER_RANK: Record<SeamTier, number> = {
  good: 0,
  warn: 1,
  bad: 2,
};

/**
 * Single source of truth for per-seam Red / Amber / Green cutoffs across
 * geminiDecisions.ts, transitionPreviewQuality.ts, specialistOrchestrator.ts,
 * batchTargetedCorrection.ts, and CandidateReviewPanel.tsx.
 */
export const SEAM_THRESHOLDS = {
  red: {
    deadAirProb: 0.55,
    loudnessJumpProb: 0.55,
    vocalClashProb: 0.55,
    rhythmClashProb: 0.6,
    smoothnessPercentBelow: 50,
    loudnessJumpDb: 6.0,
    silenceRatio: 0.35,
    longestSilenceSec: 0.75,
    clippingRatio: 0.005,
    nearTotalSilenceRatio: 0.9,
  },
  amber: {
    deadAirProb: 0.35,
    loudnessJumpProb: 0.35,
    vocalClashProb: 0.35,
    rhythmClashProb: 0.4,
    smoothnessPercentBelow: 70,
    loudnessJumpDb: 3.0,
    seamEnergyDip: 0.65,
    spectralShock: 0.7,
    rhythmDiscontinuity: 0.7,
    vocalCollisionRisk: 0.55,
    vocalCollisionConfidence: 0.45,
    plannedTimingDeltaSec: 0.25,
    clippingRatio: 0.0001,
  },
} as const;

/**
 * Single source of truth for overall medley technical + musical approval gates.
 */
export const MEDLEY_QUALITY_THRESHOLDS = {
  minOverallScore: 72,
  minTransitionSmoothness: 68,
  minWorstSeamSmoothness: 50,
  minReadyToApproveProb: 0.6,
  blockingDeadAirSec: 3.0,
  warnDeadAirSec: 2.5,
  maxTruePeakDbtp: -1.0,
  masterTargetTruePeakDbtp: -1.2,
  masterLimiterLinear: 0.871, // -1.2 dBFS
  minTimelineDurationToleranceSec: 1.5,
  maxTimelineDurationToleranceSec: 5.0,
  perTransitionDurationToleranceSec: 0.15,
  encoderPaddingDurationToleranceSec: 1.0,
  uiStrongScoreMin: 80,
} as const;

export function computeCompiledDurationToleranceSec(transitionCount: number): number {
  const safeCount = Math.max(0, Math.floor(transitionCount));
  return Number(
    Math.min(
      MEDLEY_QUALITY_THRESHOLDS.maxTimelineDurationToleranceSec,
      Math.max(
        MEDLEY_QUALITY_THRESHOLDS.minTimelineDurationToleranceSec,
        safeCount * MEDLEY_QUALITY_THRESHOLDS.perTransitionDurationToleranceSec +
          MEDLEY_QUALITY_THRESHOLDS.encoderPaddingDurationToleranceSec,
      ),
    ).toFixed(3),
  );
}

/**
 * Explicit global repair budgets enforced across ALL passes and journeys
 * (initial + optional macro retry) by AutoRepairLedger.
 */
export const AUTO_REPAIR_BUDGET = {
  maxSeamPassesPerJourney: 3,
  maxSeamPassesGlobal: 4,
  maxMacroEscalations: 1,
  maxRepairSeamRendersGlobal: 18,
  maxFullMedleyProbeRendersGlobal: 2,
  maxAiSeamScoringCallsGlobal: 24,
  maxAiCallsTotalGlobal: 48,
  maxDemucsRunsGlobal: 2,
  /** Repair-loop-only wall-clock cap (excludes initial previews, final render, final verification). */
  maxRepairWallClockMsGlobal: 120_000,
  /** Overall safety ceiling for the entire pre-draft cycle including renders & verification. */
  maxTotalCycleWallClockMsGlobal: 360_000,
} as const;

export type AutoRepairBudgetUsage = {
  seamPassesCurrentJourney: number;
  seamPassesGlobal: number;
  macroEscalationsUsed: number;
  initialPreviewRenders: number;
  repairSeamRendersGlobal: number;
  fullMedleyProbeRendersGlobal: number;
  aiInitialSeamCalls: number;
  aiRepairSeamCalls: number;
  aiMacroSeamCalls: number;
  aiPostRenderSeamCalls: number;
  aiWholeMixCalls: number;
  aiProviderRetries: number;
  demucsRunsGlobal: number;
  repairWallClockMs: number;
  totalCycleWallClockMs: number;
};

export function createEmptyBudgetUsage(): AutoRepairBudgetUsage {
  return {
    seamPassesCurrentJourney: 0,
    seamPassesGlobal: 0,
    macroEscalationsUsed: 0,
    initialPreviewRenders: 0,
    repairSeamRendersGlobal: 0,
    fullMedleyProbeRendersGlobal: 0,
    aiInitialSeamCalls: 0,
    aiRepairSeamCalls: 0,
    aiMacroSeamCalls: 0,
    aiPostRenderSeamCalls: 0,
    aiWholeMixCalls: 0,
    aiProviderRetries: 0,
    demucsRunsGlobal: 0,
    repairWallClockMs: 0,
    totalCycleWallClockMs: 0,
  };
}

export function totalAiCallsUsed(usage: AutoRepairBudgetUsage): number {
  return (
    usage.aiInitialSeamCalls +
    usage.aiRepairSeamCalls +
    usage.aiMacroSeamCalls +
    usage.aiPostRenderSeamCalls +
    usage.aiWholeMixCalls +
    usage.aiProviderRetries
  );
}

export function repairAiSeamCallsUsed(usage: AutoRepairBudgetUsage): number {
  return usage.aiRepairSeamCalls + usage.aiMacroSeamCalls;
}

export const SEAM_ESCALATION_LADDERS: Record<SeamDefectKind, readonly CorrectionPreset[]> = {
  fatal_pcm: ["level_match_seam", "trim_dead_air", "switch_section_pair", "reset_moment"],
  dead_air: ["trim_dead_air", "shorter_crossfade", "switch_section_pair", "reset_moment"],
  loudness_jump: [
    "level_match_seam",
    "longer_crossfade",
    "switch_section_pair",
    "smooth_blend",
  ],
  vocal_clash: [
    "shorter_crossfade",
    "baton_pass",
    "switch_section_pair",
    "reset_moment",
  ],
  rhythm_clash: [
    "pivot_note",
    "beat_aligned",
    "tape_brake",
    "switch_section_pair",
    "reset_moment",
  ],
  rough: [
    "ghost_room",
    "longer_crossfade",
    "switch_section_pair",
    "harmonic_blend",
    "baton_pass",
    "reset_moment",
  ],
};

export type SeamAiInput = {
  smoothnessPercent: number;
  deadAirProb: number;
  loudnessJumpProb: number;
  vocalClashProb: number;
  rhythmClashProb: number;
  chosenPreset?: string | null;
};

export type SeamPcmInput = {
  hardFailures?: readonly string[];
  warnings?: readonly string[];
  clippingRatio?: number;
  silenceRatio?: number;
  longestSilenceSec?: number;
  seamEnergyDip?: number;
  loudnessJumpDb?: number | null;
  /** Signed incoming RMS dB minus outgoing RMS dB (>0 = lift into incoming track). */
  signedLoudnessDeltaDb?: number | null;
  spectralShock?: number;
  rhythmDiscontinuity?: number | null;
  vocalCollisionRisk?: number | null;
  vocalCollisionConfidence?: number;
  plannedTimingDeltaSec?: number;
};

export type SeamClassificationInput = {
  ai?: SeamAiInput | null;
  pcm?: SeamPcmInput | null;
  concern?: {
    issue?: string | null;
    correctionPreset?: CorrectionPreset | null;
  } | null;
  /** Intended transition style & planned duration for style-aware threshold precedence. */
  style?: TransitionStyle | string | null;
  plannedDurationSec?: number | null;
};

export type EffectiveStylePolicy = {
  deadAirProbRed: number;
  deadAirProbAmber: number;
  longestSilenceRed: number;
  silenceRatioRed: number;
  loudnessJumpProbRed: number;
  loudnessJumpProbAmber: number;
  loudnessJumpDbRed: number;
  loudnessJumpDbAmber: number;
  exemptRhythm: boolean;
  exemptSpectralShock: boolean;
  exemptSeamEnergyDip: boolean;
};

/**
 * Resolves explicit style-aware threshold overrides (with parameter-driven bounds
 * from plannedDurationSec and signedLoudnessDeltaDb). Style rules override BOTH
 * the AI probability cutoff and the local PCM cutoff ONLY for the specific defect
 * they are designed to accommodate, eliminating baseline/override contradictions.
 */
export function resolveStyleThresholdPolicy(input: {
  style?: TransitionStyle | string | null;
  plannedDurationSec?: number | null;
  signedLoudnessDeltaDb?: number | null;
}): EffectiveStylePolicy {
  const base: EffectiveStylePolicy = {
    deadAirProbRed: SEAM_THRESHOLDS.red.deadAirProb,
    deadAirProbAmber: SEAM_THRESHOLDS.amber.deadAirProb,
    longestSilenceRed: SEAM_THRESHOLDS.red.longestSilenceSec,
    silenceRatioRed: SEAM_THRESHOLDS.red.silenceRatio,
    loudnessJumpProbRed: SEAM_THRESHOLDS.red.loudnessJumpProb,
    loudnessJumpProbAmber: SEAM_THRESHOLDS.amber.loudnessJumpProb,
    loudnessJumpDbRed: SEAM_THRESHOLDS.red.loudnessJumpDb,
    loudnessJumpDbAmber: SEAM_THRESHOLDS.amber.loudnessJumpDb,
    exemptRhythm: false,
    exemptSpectralShock: false,
    exemptSeamEnergyDip: false,
  };

  const style = input.style ?? null;
  const dur =
    typeof input.plannedDurationSec === "number" &&
    Number.isFinite(input.plannedDurationSec) &&
    input.plannedDurationSec > 0
      ? input.plannedDurationSec
      : 3.0;

  if (style === "reset_moment" || style === "tape_brake") {
    // Parameter-driven breath allowance: derived from planned transition duration,
    // never blindly excusing arbitrarily long silence.
    const plannedBreathSec = Math.min(1.4, Math.max(0.4, dur * 0.35));
    return {
      ...base,
      deadAirProbRed: 0.72,
      deadAirProbAmber: 0.55,
      longestSilenceRed: Number(
        Math.max(SEAM_THRESHOLDS.red.longestSilenceSec, plannedBreathSec).toFixed(3),
      ),
      silenceRatioRed: 0.45,
      exemptRhythm: true,
      exemptSeamEnergyDip: true,
    };
  }

  if (style === "dramatic_cut") {
    return {
      ...base,
      loudnessJumpProbRed: 0.72,
      loudnessJumpProbAmber: 0.52,
      loudnessJumpDbRed: 8.0,
      loudnessJumpDbAmber: 5.0,
      exemptRhythm: true,
      exemptSpectralShock: true,
    };
  }

  if (style === "energy_ramp") {
    const isUpwardLift =
      typeof input.signedLoudnessDeltaDb === "number" &&
      Number.isFinite(input.signedLoudnessDeltaDb) &&
      input.signedLoudnessDeltaDb > 0;
    if (isUpwardLift) {
      return {
        ...base,
        loudnessJumpProbRed: 0.72,
        loudnessJumpProbAmber: 0.52,
        loudnessJumpDbRed: 7.5,
        loudnessJumpDbAmber: 4.5,
      };
    }
    return base;
  }

  if (style === "pivot_note") {
    return {
      ...base,
      exemptRhythm: true,
    };
  }

  return base;
}

function isFatalPcmFailureMessage(msg: string): boolean {
  return /non-finite|clipping|almost entirely silent/i.test(msg);
}

export function hasFatalPcmFailure(pcm?: SeamPcmInput | null): boolean {
  if (!pcm) return false;
  if ((pcm.hardFailures ?? []).some(isFatalPcmFailureMessage)) return true;
  if ((pcm.clippingRatio ?? 0) >= SEAM_THRESHOLDS.red.clippingRatio) return true;
  if ((pcm.silenceRatio ?? 0) >= SEAM_THRESHOLDS.red.nearTotalSilenceRatio) return true;
  return false;
}

function clamp(min: number, max: number, value: number): number {
  return Math.max(min, Math.min(max, value));
}

export function computeSeamQualityIndex(input: SeamClassificationInput): number {
  const ai = input.ai ?? null;
  const pcm = input.pcm ?? null;
  const policy = resolveStyleThresholdPolicy({
    style: input.style,
    plannedDurationSec: input.plannedDurationSec,
    signedLoudnessDeltaDb: pcm?.signedLoudnessDeltaDb,
  });

  // Base smoothness: AI smoothness if present, otherwise PCM-derived proxy (85 baseline).
  const smoothness = ai ? clamp(0, 100, ai.smoothnessPercent) : 85;

  const effDeadAir = ai
    ? Math.max(0, ai.deadAirProb - (policy.deadAirProbRed - SEAM_THRESHOLDS.red.deadAirProb))
    : 0;
  const effLoudnessProb = ai
    ? Math.max(
        0,
        ai.loudnessJumpProb -
          (policy.loudnessJumpProbRed - SEAM_THRESHOLDS.red.loudnessJumpProb),
      )
    : 0;
  const effVocalProb = ai ? ai.vocalClashProb : 0;
  const effRhythmProb = ai && !policy.exemptRhythm ? ai.rhythmClashProb : 0;

  const aiDefectPenalty =
    Math.max(effDeadAir, effLoudnessProb, effVocalProb, effRhythmProb) * 42 +
    (effDeadAir + effLoudnessProb + effVocalProb + effRhythmProb) * 8;

  const loudnessJumpDb = pcm?.loudnessJumpDb ?? 0;
  const effLoudnessFloor = policy.loudnessJumpDbAmber - 0.5;
  const loudnessDbPenalty = Math.min(
    18,
    Math.max(0, loudnessJumpDb - effLoudnessFloor) * 3.0,
  );

  const longestSilenceSec = pcm?.longestSilenceSec ?? 0;
  const silenceFloor = Math.max(0.35, policy.longestSilenceRed - 0.4);
  const longestSilencePenalty = Math.min(
    18,
    Math.max(0, longestSilenceSec - silenceFloor) * 24.0,
  );

  const silenceRatio = pcm?.silenceRatio ?? 0;
  const silenceRatioFloor = Math.max(0.15, policy.silenceRatioRed - 0.2);
  const silenceRatioPenalty = Math.min(
    12,
    Math.max(0, silenceRatio - silenceRatioFloor) * 40.0,
  );

  const seamEnergyDipPenalty = policy.exemptSeamEnergyDip
    ? 0
    : Math.min(10, Math.max(0, (pcm?.seamEnergyDip ?? 0) - 0.45) * 20.0);

  const spectralShockPenalty = policy.exemptSpectralShock
    ? 0
    : Math.min(8, Math.max(0, (pcm?.spectralShock ?? 0) - 0.5) * 20.0);

  const rhythmDiscPenalty = policy.exemptRhythm
    ? 0
    : Math.min(8, Math.max(0, (pcm?.rhythmDiscontinuity ?? 0) - 0.5) * 20.0);

  const vocalRiskPenalty =
    (pcm?.vocalCollisionConfidence ?? 0) >= SEAM_THRESHOLDS.amber.vocalCollisionConfidence &&
    pcm?.vocalCollisionRisk != null
      ? Math.min(10, Math.max(0, pcm.vocalCollisionRisk - 0.4) * 25.0)
      : 0;

  const clippingRatio = pcm?.clippingRatio ?? 0;
  const clippingPenalty =
    clippingRatio > SEAM_THRESHOLDS.amber.clippingRatio
      ? Math.min(15, clippingRatio * 3000)
      : 0;

  const timingPenalty = Math.min(
    6,
    Math.max(0, (pcm?.plannedTimingDeltaSec ?? 0) - SEAM_THRESHOLDS.amber.plannedTimingDeltaSec) *
      4.0,
  );

  const fatalPenalty = hasFatalPcmFailure(pcm) ? 45 : 0;

  const pcmPenalty = Math.min(
    65,
    loudnessDbPenalty +
      longestSilencePenalty +
      silenceRatioPenalty +
      seamEnergyDipPenalty +
      spectralShockPenalty +
      rhythmDiscPenalty +
      vocalRiskPenalty +
      clippingPenalty +
      timingPenalty +
      fatalPenalty,
  );

  const score = ai
    ? smoothness * 0.65 + (100 - Math.min(100, aiDefectPenalty)) * 0.35 - pcmPenalty * 0.45
    : 100 - pcmPenalty * 1.1;

  return Number(clamp(0, 100, score).toFixed(2));
}

export type SeamHealthClassification = {
  tone: SeamTier;
  primaryDefect: SeamDefectKind | null;
  badgeText: string | null;
  detailText: string | null;
  suggestedPreset: CorrectionPreset | null;
  sqi: number;
};

export function classifySeamHealth(
  input: SeamClassificationInput,
): SeamHealthClassification {
  const ai = input.ai ?? null;
  const pcm = input.pcm ?? null;
  const concern = input.concern ?? null;
  const policy = resolveStyleThresholdPolicy({
    style: input.style,
    plannedDurationSec: input.plannedDurationSec,
    signedLoudnessDeltaDb: pcm?.signedLoudnessDeltaDb,
  });

  const sqi = computeSeamQualityIndex(input);
  const presetFromConcern = (concern?.correctionPreset ??
    (ai?.chosenPreset as CorrectionPreset | null | undefined) ??
    null) as CorrectionPreset | null;

  const loudnessJumpDb = pcm?.loudnessJumpDb ?? 0;
  const silenceRatio = pcm?.silenceRatio ?? 0;
  const longestSilenceSec = pcm?.longestSilenceSec ?? 0;

  // 1. Fatal PCM corruption always RED regardless of style
  if (hasFatalPcmFailure(pcm)) {
    return {
      tone: "bad",
      primaryDefect: "fatal_pcm",
      badgeText:
        (pcm?.clippingRatio ?? 0) >= SEAM_THRESHOLDS.red.clippingRatio
          ? "Audio clipping"
          : "Audio defect",
      detailText: pcm?.hardFailures?.[0] ?? "Decoded seam failed technical integrity",
      suggestedPreset: presetFromConcern ?? "level_match_seam",
      sqi,
    };
  }

  // 2. RED checks (style-aware precedence: style policy controls BOTH AI and PCM cutoffs)
  const deadAirRed =
    (ai !== null && ai.deadAirProb >= policy.deadAirProbRed) ||
    silenceRatio > policy.silenceRatioRed ||
    longestSilenceSec > policy.longestSilenceRed;
  if (deadAirRed) {
    return {
      tone: "bad",
      primaryDefect: "dead_air",
      badgeText:
        ai && ai.deadAirProb >= policy.deadAirProbRed
          ? `Dead air ${Math.round(ai.deadAirProb * 100)}%`
          : longestSilenceSec > policy.longestSilenceRed
            ? `Silence ${longestSilenceSec.toFixed(1)}s`
            : "Silence gap",
      detailText: ai ? `Smoothness ${Math.round(ai.smoothnessPercent)}%` : null,
      suggestedPreset: presetFromConcern ?? "trim_dead_air",
      sqi,
    };
  }

  const loudnessRed =
    (ai !== null && ai.loudnessJumpProb >= policy.loudnessJumpProbRed) ||
    loudnessJumpDb > policy.loudnessJumpDbRed;
  if (loudnessRed) {
    return {
      tone: "bad",
      primaryDefect: "loudness_jump",
      badgeText:
        ai && ai.loudnessJumpProb >= policy.loudnessJumpProbRed
          ? `Loudness jump ${Math.round(ai.loudnessJumpProb * 100)}%`
          : `${loudnessJumpDb.toFixed(0)} dB jump`,
      detailText: ai ? `Smoothness ${Math.round(ai.smoothnessPercent)}%` : null,
      suggestedPreset: presetFromConcern ?? "level_match_seam",
      sqi,
    };
  }

  if (ai !== null && ai.vocalClashProb >= SEAM_THRESHOLDS.red.vocalClashProb) {
    return {
      tone: "bad",
      primaryDefect: "vocal_clash",
      badgeText: `Vocal clash ${Math.round(ai.vocalClashProb * 100)}%`,
      detailText: `Smoothness ${Math.round(ai.smoothnessPercent)}%`,
      suggestedPreset: presetFromConcern ?? "shorter_crossfade",
      sqi,
    };
  }

  if (
    ai !== null &&
    !policy.exemptRhythm &&
    ai.rhythmClashProb >= SEAM_THRESHOLDS.red.rhythmClashProb
  ) {
    return {
      tone: "bad",
      primaryDefect: "rhythm_clash",
      badgeText: `Rhythm clash ${Math.round(ai.rhythmClashProb * 100)}%`,
      detailText: `Smoothness ${Math.round(ai.smoothnessPercent)}%`,
      suggestedPreset: presetFromConcern ?? "pivot_note",
      sqi,
    };
  }

  if (ai !== null && ai.smoothnessPercent < SEAM_THRESHOLDS.red.smoothnessPercentBelow) {
    return {
      tone: "bad",
      primaryDefect: "rough",
      badgeText: `Rough · ${Math.round(ai.smoothnessPercent)}%`,
      detailText: null,
      suggestedPreset: presetFromConcern ?? "ghost_room",
      sqi,
    };
  }

  if (!ai && concern) {
    return {
      tone: "bad",
      primaryDefect: "rough",
      badgeText: "Needs fix",
      detailText: concern.issue ?? null,
      suggestedPreset: presetFromConcern ?? "smooth_blend",
      sqi,
    };
  }

  // 3. AMBER checks (style-aware)
  const pcmAmber =
    loudnessJumpDb > policy.loudnessJumpDbAmber ||
    (!policy.exemptSeamEnergyDip &&
      (pcm?.seamEnergyDip ?? 0) > SEAM_THRESHOLDS.amber.seamEnergyDip) ||
    (!policy.exemptSpectralShock &&
      (pcm?.spectralShock ?? 0) > SEAM_THRESHOLDS.amber.spectralShock) ||
    (!policy.exemptRhythm &&
      (pcm?.rhythmDiscontinuity ?? 0) > SEAM_THRESHOLDS.amber.rhythmDiscontinuity) ||
    ((pcm?.vocalCollisionConfidence ?? 0) >=
      SEAM_THRESHOLDS.amber.vocalCollisionConfidence &&
      (pcm?.vocalCollisionRisk ?? 0) > SEAM_THRESHOLDS.amber.vocalCollisionRisk) ||
    (pcm?.plannedTimingDeltaSec ?? 0) > SEAM_THRESHOLDS.amber.plannedTimingDeltaSec ||
    (pcm?.clippingRatio ?? 0) > SEAM_THRESHOLDS.amber.clippingRatio;

  const aiAmber =
    ai !== null &&
    (ai.smoothnessPercent < SEAM_THRESHOLDS.amber.smoothnessPercentBelow ||
      ai.deadAirProb >= policy.deadAirProbAmber ||
      ai.loudnessJumpProb >= policy.loudnessJumpProbAmber ||
      ai.vocalClashProb >= SEAM_THRESHOLDS.amber.vocalClashProb ||
      (!policy.exemptRhythm &&
        ai.rhythmClashProb >= SEAM_THRESHOLDS.amber.rhythmClashProb));

  if (aiAmber || pcmAmber) {
    return {
      tone: "warn",
      primaryDefect: null,
      badgeText: ai
        ? `${Math.round(ai.smoothnessPercent)}% smooth`
        : loudnessJumpDb > policy.loudnessJumpDbAmber
          ? `${loudnessJumpDb.toFixed(0)} dB shift`
          : "Check seam",
      detailText: null,
      suggestedPreset: presetFromConcern,
      sqi,
    };
  }

  // 4. GREEN
  return {
    tone: "good",
    primaryDefect: null,
    badgeText: ai ? `${Math.round(ai.smoothnessPercent)}% smooth` : null,
    detailText: null,
    suggestedPreset: null,
    sqi,
  };
}

export type SeamDeltaDecision = {
  decision: "keep" | "revert";
  reason:
    | "hard_technical_regression"
    | "secondary_defect_regression"
    | "tier_regressed"
    | "tier_improved"
    | "sqi_improved"
    | "targeted_defect_improved"
    | "sqi_regressed"
    | "no_material_improvement";
  sqiBefore: number;
  sqiAfter: number;
  sqiDelta: number;
  tierBefore: SeamTier;
  tierAfter: SeamTier;
};

/**
 * Strict, mutually exclusive 5-step decision hierarchy for selective per-seam
 * keep vs. revert. Evaluated top-to-bottom; first matching rule wins.
 */
export function evaluateSeamDelta(input: {
  before: SeamClassificationInput;
  after: SeamClassificationInput;
  targetedDefect: SeamDefectKind | null;
}): SeamDeltaDecision {
  const beforeHealth = classifySeamHealth(input.before);
  const afterHealth = classifySeamHealth(input.after);
  const sqiBefore = beforeHealth.sqi;
  const sqiAfter = afterHealth.sqi;
  const sqiDelta = Number((sqiAfter - sqiBefore).toFixed(2));
  const tierBefore = beforeHealth.tone;
  const tierAfter = afterHealth.tone;

  const afterPolicy = resolveStyleThresholdPolicy({
    style: input.after.style,
    plannedDurationSec: input.after.plannedDurationSec,
    signedLoudnessDeltaDb: input.after.pcm?.signedLoudnessDeltaDb,
  });

  const base = { sqiBefore, sqiAfter, sqiDelta, tierBefore, tierAfter };

  // RULE 1: Hard technical / PCM / secondary defect regression ALWAYS reverts
  // (outranks any apparent tier improvement).
  if (hasFatalPcmFailure(input.after.pcm)) {
    return { ...base, decision: "revert", reason: "hard_technical_regression" };
  }

  const clipBefore = input.before.pcm?.clippingRatio ?? 0;
  const clipAfter = input.after.pcm?.clippingRatio ?? 0;
  if (clipAfter - clipBefore >= 0.0005) {
    return { ...base, decision: "revert", reason: "hard_technical_regression" };
  }

  // Non-targeted PCM metric newly crossing RED
  const target = input.targetedDefect;
  const beforePcm = input.before.pcm;
  const afterPcm = input.after.pcm;
  if (
    target !== "loudness_jump" &&
    (afterPcm?.loudnessJumpDb ?? 0) > afterPolicy.loudnessJumpDbRed &&
    (beforePcm?.loudnessJumpDb ?? 0) <= afterPolicy.loudnessJumpDbRed
  ) {
    return { ...base, decision: "revert", reason: "hard_technical_regression" };
  }
  if (
    target !== "dead_air" &&
    (((afterPcm?.silenceRatio ?? 0) > afterPolicy.silenceRatioRed &&
      (beforePcm?.silenceRatio ?? 0) <= afterPolicy.silenceRatioRed) ||
      ((afterPcm?.longestSilenceSec ?? 0) > afterPolicy.longestSilenceRed &&
        (beforePcm?.longestSilenceSec ?? 0) <= afterPolicy.longestSilenceRed))
  ) {
    return { ...base, decision: "revert", reason: "hard_technical_regression" };
  }

  // Non-targeted AI defect jumping >= +0.20 AND crossing amber/red (>= 0.35)
  const beforeAi = input.before.ai;
  const afterAi = input.after.ai;
  if (beforeAi && afterAi) {
    const aiChecks: Array<{
      kind: SeamDefectKind;
      b: number;
      a: number;
      exempt?: boolean;
    }> = [
      { kind: "dead_air", b: beforeAi.deadAirProb, a: afterAi.deadAirProb },
      {
        kind: "loudness_jump",
        b: beforeAi.loudnessJumpProb,
        a: afterAi.loudnessJumpProb,
      },
      { kind: "vocal_clash", b: beforeAi.vocalClashProb, a: afterAi.vocalClashProb },
      {
        kind: "rhythm_clash",
        b: beforeAi.rhythmClashProb,
        a: afterAi.rhythmClashProb,
        exempt: afterPolicy.exemptRhythm,
      },
    ];
    for (const check of aiChecks) {
      if (check.exempt || check.kind === target) continue;
      if (check.a - check.b >= 0.2 && check.a >= 0.35) {
        return { ...base, decision: "revert", reason: "secondary_defect_regression" };
      }
    }
  }

  // Tier regression (e.g., amber -> red, green -> amber)
  if (TIER_RANK[tierAfter] > TIER_RANK[tierBefore]) {
    return { ...base, decision: "revert", reason: "tier_regressed" };
  }

  // RULE 2: Verified tier improvement (guarded against severe SQI drop)
  if (TIER_RANK[tierAfter] < TIER_RANK[tierBefore]) {
    if (sqiDelta >= -4.0) {
      return { ...base, decision: "keep", reason: "tier_improved" };
    }
    return { ...base, decision: "revert", reason: "sqi_regressed" };
  }

  // RULE 3: Clear same-tier improvement
  if (sqiDelta >= 3.0) {
    return { ...base, decision: "keep", reason: "sqi_improved" };
  }
  if (beforeAi && afterAi && target && sqiDelta >= 0) {
    const getProb = (ai: SeamAiInput, kind: SeamDefectKind): number | null => {
      if (kind === "dead_air") return ai.deadAirProb;
      if (kind === "loudness_jump") return ai.loudnessJumpProb;
      if (kind === "vocal_clash") return ai.vocalClashProb;
      if (kind === "rhythm_clash") return ai.rhythmClashProb;
      return null;
    };
    const bProb = getProb(beforeAi, target);
    const aProb = getProb(afterAi, target);
    const noOtherRose =
      (target === "dead_air" || afterAi.deadAirProb - beforeAi.deadAirProb < 0.1) &&
      (target === "loudness_jump" ||
        afterAi.loudnessJumpProb - beforeAi.loudnessJumpProb < 0.1) &&
      (target === "vocal_clash" ||
        afterAi.vocalClashProb - beforeAi.vocalClashProb < 0.1) &&
      (target === "rhythm_clash" ||
        afterPolicy.exemptRhythm ||
        afterAi.rhythmClashProb - beforeAi.rhythmClashProb < 0.1);
    if (bProb !== null && aProb !== null && bProb - aProb >= 0.15 && noOtherRose) {
      return { ...base, decision: "keep", reason: "targeted_defect_improved" };
    }
  }

  // RULE 4: Clear SQI regression
  if (sqiDelta <= -2.0) {
    return { ...base, decision: "revert", reason: "sqi_regressed" };
  }

  // RULE 5: Neutral / noise band (-2.0 < delta < +3.0, same tier) -> revert
  return { ...base, decision: "revert", reason: "no_material_improvement" };
}

export type OverallMedleyGateInput = {
  technicallyValid: boolean;
  deadAirZones?: ReadonlyArray<{ durationSec: number }>;
  postRenderSeamHealth: ReadonlyArray<{ transitionId: string; tone: SeamTier; smoothnessPercent?: number | null }>;
  aiReviewAvailable: boolean;
  overallScore?: number | null;
  transitionSmoothness?: number | null;
  worstSeamSmoothness?: number | null;
  readyToApproveProb?: number | null;
  blockingIssues?: readonly string[];
};

export type OverallMedleyGateResult = {
  passed: boolean;
  canPromote: boolean;
  qualityOutcome: DraftQualityOutcome;
  verificationCoverage: DraftVerificationCoverage;
  reasons: string[];
};

/**
 * Authoritative final approval & promotion gate enforcing every threshold
 * in MEDLEY_QUALITY_THRESHOLDS. Never allows promotion if technicallyValid is false.
 */
export function meetsOverallMedleyGate(
  input: OverallMedleyGateInput,
): OverallMedleyGateResult {
  const reasons: string[] = [];
  const verificationCoverage: DraftVerificationCoverage = input.aiReviewAvailable
    ? "ai_and_pcm"
    : "pcm_only";

  if (!input.technicallyValid) {
    reasons.push("Draft failed hard technical integrity checks and cannot be promoted.");
    return {
      passed: false,
      canPromote: false,
      qualityOutcome: "best_available",
      verificationCoverage,
      reasons,
    };
  }

  const blockingDeadAir = (input.deadAirZones ?? []).filter(
    (z) => z.durationSec >= MEDLEY_QUALITY_THRESHOLDS.blockingDeadAirSec,
  );
  if (blockingDeadAir.length > 0) {
    reasons.push(
      `Detected ${blockingDeadAir.length} whole-mix dead-air zone(s) >= ${MEDLEY_QUALITY_THRESHOLDS.blockingDeadAirSec}s.`,
    );
  }

  const redSeams = input.postRenderSeamHealth.filter((s) => s.tone === "bad");
  if (redSeams.length > 0) {
    reasons.push(
      `${redSeams.length} post-render transition(s) remain flagged red (${redSeams.map((s) => s.transitionId).join(", ")}).`,
    );
  }

  if ((input.blockingIssues ?? []).length > 0) {
    reasons.push(...(input.blockingIssues ?? []));
  }

  if (input.aiReviewAvailable) {
    const overall = input.overallScore ?? 0;
    const smooth = input.transitionSmoothness ?? 0;
    const derivedWorst =
      input.worstSeamSmoothness ??
      (input.postRenderSeamHealth.length > 0
        ? Math.min(
            ...input.postRenderSeamHealth.map((s) =>
              typeof s.smoothnessPercent === "number" ? s.smoothnessPercent : 100,
            ),
          )
        : 100);

    if (overall < MEDLEY_QUALITY_THRESHOLDS.minOverallScore) {
      reasons.push(
        `Overall score ${Math.round(overall)} is below the ${MEDLEY_QUALITY_THRESHOLDS.minOverallScore} threshold.`,
      );
    }
    if (smooth < MEDLEY_QUALITY_THRESHOLDS.minTransitionSmoothness) {
      reasons.push(
        `Transition smoothness ${Math.round(smooth)}% is below the ${MEDLEY_QUALITY_THRESHOLDS.minTransitionSmoothness}% threshold.`,
      );
    }
    if (derivedWorst < MEDLEY_QUALITY_THRESHOLDS.minWorstSeamSmoothness) {
      reasons.push(
        `Worst seam smoothness ${Math.round(derivedWorst)}% is below the ${MEDLEY_QUALITY_THRESHOLDS.minWorstSeamSmoothness}% floor.`,
      );
    }
    if (
      typeof input.readyToApproveProb === "number" &&
      input.readyToApproveProb < MEDLEY_QUALITY_THRESHOLDS.minReadyToApproveProb
    ) {
      reasons.push(
        `AI approval readiness ${Math.round(input.readyToApproveProb * 100)}% is below ${Math.round(MEDLEY_QUALITY_THRESHOLDS.minReadyToApproveProb * 100)}%.`,
      );
    }
  }

  const passed = reasons.length === 0;
  return {
    passed,
    canPromote: true,
    qualityOutcome: passed ? "verified_clean" : "best_available",
    verificationCoverage,
    reasons,
  };
}
