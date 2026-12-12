import { formatTimestampMmSs, type DeadAirZone } from "./deadAirTrimmer";
import {
  MEDLEY_QUALITY_THRESHOLDS,
  computeCompiledDurationToleranceSec,
} from "../shared/qualityThresholds";

export type CandidateQualityInput = {
  actualDurationSec: number;
  expectedDurationSec: number;
  targetDurationSec: number | null;
  transitionCount?: number;
  quality: {
    integratedLUFS: number | null;
    loudnessRange: number | null;
    truePeak: number | null;
    deadAirZones?: DeadAirZone[];
    longestDeadAirSec?: number;
  };
};

export function evaluateCandidateQuality(input: CandidateQualityInput) {
  const blockingIssues: string[] = [];
  const warnings: string[] = [];
  if (!Number.isFinite(input.actualDurationSec) || input.actualDurationSec <= 0) {
    blockingIssues.push("Candidate duration is not finite and positive");
  }
  if (
    Number.isFinite(input.actualDurationSec) &&
    Number.isFinite(input.expectedDurationSec) &&
    input.expectedDurationSec > 0
  ) {
    const effectiveTransitionCount =
      typeof input.transitionCount === "number" &&
      Number.isFinite(input.transitionCount)
        ? input.transitionCount
        : Math.max(1, Math.round(input.expectedDurationSec / 90));
    const tolerance = computeCompiledDurationToleranceSec(
      effectiveTransitionCount,
    );
    if (Math.abs(input.actualDurationSec - input.expectedDurationSec) > tolerance) {
      blockingIssues.push(
        `Rendered duration differs from the compiled timeline by more than ${tolerance.toFixed(2)}s`,
      );
    }
  }
  if (input.targetDurationSec && input.targetDurationSec > 0) {
    const tolerance = Math.max(5, input.targetDurationSec * 0.1);
    if (Math.abs(input.actualDurationSec - input.targetDurationSec) > tolerance) {
      blockingIssues.push(
        `Rendered duration differs from the requested target by more than ${tolerance.toFixed(2)}s`,
      );
    }
  }
  if (!Number.isFinite(input.quality.integratedLUFS)) {
    blockingIssues.push("Integrated loudness could not be measured");
  }
  if (!Number.isFinite(input.quality.truePeak)) {
    blockingIssues.push("True peak could not be measured");
  } else if (
    (input.quality.truePeak as number) > MEDLEY_QUALITY_THRESHOLDS.maxTruePeakDbtp
  ) {
    blockingIssues.push(
      `True peak exceeds the ${MEDLEY_QUALITY_THRESHOLDS.maxTruePeakDbtp.toFixed(1)} dBTP safety ceiling`,
    );
  }
  if (!Number.isFinite(input.quality.loudnessRange)) {
    warnings.push("Loudness range could not be measured");
  }
  const deadAirZones = input.quality.deadAirZones ?? [];
  for (const zone of deadAirZones) {
    if (zone.durationSec >= MEDLEY_QUALITY_THRESHOLDS.blockingDeadAirSec) {
      warnings.push(
        `Detected ${zone.durationSec.toFixed(1)}s of near-silent dead audio at ${formatTimestampMmSs(zone.startSec)}–${formatTimestampMmSs(zone.endSec)}.`,
      );
    }
  }
  return {
    contractVersion: 1 as const,
    technicallyValid: blockingIssues.length === 0,
    blockingIssues,
    warnings,
    deadAirZones,
    longestDeadAirSec: input.quality.longestDeadAirSec ?? 0,
    actualDurationSec: input.actualDurationSec,
    expectedDurationSec: input.expectedDurationSec,
    targetDurationSec: input.targetDurationSec,
  };
}
