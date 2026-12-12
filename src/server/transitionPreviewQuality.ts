import { spawn } from "node:child_process";
import ffmpegPath from "ffmpeg-static";
import {
  TransitionPreviewQualitySchema,
  type TransitionPreviewQuality,
} from "../types/specialistWorkflow";

const SAMPLE_RATE_HZ = 48_000 as const;
const CHANNELS = 2 as const;
const MAX_DECODED_BYTES = 32 * 1024 * 1024;

export type TransitionPreviewTiming = {
  plannedFromExitSec: number;
  plannedToEntrySec: number;
  postTrimFromExitSec?: number;
  postTrimToEntrySec?: number;
  actualFromExitSec: number;
  actualToEntrySec: number;
};

export type TransitionPreviewVocalEvidence = {
  risk: number | null;
  confidence: number;
};

function clamp01(value: number) {
  return Math.max(0, Math.min(1, value));
}

function round(value: number, digits = 4) {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

function average(values: number[]) {
  return values.length
    ? values.reduce((sum, value) => sum + value, 0) / values.length
    : 0;
}

function median(values: number[]) {
  if (!values.length) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

function amplitudeToDb(value: number) {
  return value > 0 ? 20 * Math.log10(value) : -240;
}

function segmentRms(
  frameRms: number[],
  startRatio: number,
  endRatio: number,
) {
  const start = Math.floor(frameRms.length * startRatio);
  const end = Math.max(start + 1, Math.ceil(frameRms.length * endRatio));
  return Math.sqrt(
    average(frameRms.slice(start, end).map((value) => value * value)),
  );
}

function highFrequencyProxy(
  samples: Float32Array,
  channels: number,
  startFrame: number,
  endFrame: number,
) {
  let signalEnergy = 0;
  let differenceEnergy = 0;
  let count = 0;
  for (let frame = Math.max(1, startFrame); frame < endFrame; frame++) {
    for (let channel = 0; channel < channels; channel++) {
      const value = samples[frame * channels + channel];
      const previous = samples[(frame - 1) * channels + channel];
      signalEnergy += value * value;
      const difference = value - previous;
      differenceEnergy += difference * difference;
      count++;
    }
  }
  if (!count || signalEnergy <= 1e-12) return 0;
  return clamp01((differenceEnergy / signalEnergy) / 4);
}

function rhythmDiscontinuity(frameRms: number[], frameDurationSec: number) {
  if (frameRms.length < 20) return null;
  const deltas = frameRms.map((value, index) =>
    index === 0 ? 0 : Math.max(0, value - frameRms[index - 1]),
  );
  const baseline = median(deltas);
  const variance = average(
    deltas.map((value) => (value - baseline) ** 2),
  );
  const threshold = baseline + Math.sqrt(variance) * 0.7;
  const peaks = deltas
    .map((value, index) => ({ value, index }))
    .filter(
      ({ value, index }) =>
        index > 0 &&
        index < deltas.length - 1 &&
        value > threshold &&
        value >= deltas[index - 1] &&
        value >= deltas[index + 1],
    );
  const midpoint = frameRms.length / 2;
  const intervals = (selected: typeof peaks) =>
    selected
      .slice(1)
      .map(
        (point, index) =>
          (point.index - selected[index].index) * frameDurationSec,
      )
      .filter((value) => value >= 0.08 && value <= 2);
  const leftPeaks = peaks.filter((point) => point.index < midpoint);
  const rightPeaks = peaks.filter((point) => point.index >= midpoint);
  const leftIntervals = intervals(leftPeaks);
  const rightIntervals = intervals(rightPeaks);
  if (!leftIntervals.length || !rightIntervals.length) return null;
  const left = median(leftIntervals);
  const right = median(rightIntervals);
  const intervalChange = clamp01(Math.abs(Math.log2((right + 1e-4) / (left + 1e-4))) / 2);
  const densityChange = clamp01(
    Math.abs(leftPeaks.length - rightPeaks.length) /
      Math.max(leftPeaks.length, rightPeaks.length, 1),
  );
  return round(intervalChange * 0.7 + densityChange * 0.3);
}

export function analyzeTransitionPreviewSamples(input: {
  samples: Float32Array;
  sampleRateHz?: number;
  channels?: number;
  expectedDurationSec: number;
  timing: TransitionPreviewTiming;
  vocalEvidence?: TransitionPreviewVocalEvidence;
  measuredAt?: string;
}): TransitionPreviewQuality {
  const sampleRateHz = input.sampleRateHz ?? SAMPLE_RATE_HZ;
  const channels = input.channels ?? CHANNELS;
  if (sampleRateHz !== SAMPLE_RATE_HZ || channels !== CHANNELS) {
    throw new Error("Transition preview quality analysis requires 48000 Hz stereo PCM");
  }
  const frameCount = Math.floor(input.samples.length / channels);
  const durationSec = frameCount / sampleRateHz;
  if (
    frameCount < sampleRateHz / 4 ||
    Math.abs(durationSec - input.expectedDurationSec) >
      Math.max(0.25, input.expectedDurationSec * 0.05)
  ) {
    throw new Error("Transition preview PCM duration is outside the expected tolerance");
  }

  let peak = 0;
  let clippedSamples = 0;
  let invalidSamples = 0;
  for (const sample of input.samples) {
    if (!Number.isFinite(sample)) {
      invalidSamples++;
      continue;
    }
    const absolute = Math.abs(sample);
    peak = Math.max(peak, absolute);
    if (absolute >= 0.999) clippedSamples++;
  }

  const analysisFrameCount = Math.max(1, Math.round(sampleRateHz * 0.02));
  const frameRms: number[] = [];
  for (let startFrame = 0; startFrame < frameCount; startFrame += analysisFrameCount) {
    const endFrame = Math.min(frameCount, startFrame + analysisFrameCount);
    let sumSquares = 0;
    let count = 0;
    for (let frame = startFrame; frame < endFrame; frame++) {
      for (let channel = 0; channel < channels; channel++) {
        const sample = input.samples[frame * channels + channel];
        if (!Number.isFinite(sample)) continue;
        sumSquares += sample * sample;
        count++;
      }
    }
    frameRms.push(Math.sqrt(sumSquares / Math.max(1, count)));
  }

  const silenceThreshold = 10 ** (-55 / 20);
  const silentFrames = frameRms.map((value) => value < silenceThreshold);
  let longestSilentRun = 0;
  let currentSilentRun = 0;
  for (const silent of silentFrames) {
    currentSilentRun = silent ? currentSilentRun + 1 : 0;
    longestSilentRun = Math.max(longestSilentRun, currentSilentRun);
  }
  const silenceRatio = average(silentFrames.map((value) => value ? 1 : 0));
  const outerRms = Math.max(
    1e-9,
    (segmentRms(frameRms, 0, 0.25) + segmentRms(frameRms, 0.75, 1)) / 2,
  );
  const centerRms = segmentRms(frameRms, 0.4, 0.6);
  const seamEnergyDip = clamp01(1 - centerRms / outerRms);
  const leftRms = segmentRms(frameRms, 0.05, 0.3);
  const rightRms = segmentRms(frameRms, 0.7, 0.95);
  const signedLoudnessDeltaDb =
    leftRms > 1e-8 && rightRms > 1e-8
      ? round(amplitudeToDb(rightRms) - amplitudeToDb(leftRms), 3)
      : null;
  const loudnessJumpDb =
    signedLoudnessDeltaDb !== null ? Math.abs(signedLoudnessDeltaDb) : null;

  const leftBrightness = highFrequencyProxy(
    input.samples,
    channels,
    0,
    Math.floor(frameCount * 0.35),
  );
  const rightBrightness = highFrequencyProxy(
    input.samples,
    channels,
    Math.floor(frameCount * 0.65),
    frameCount,
  );
  const spectralShock = clamp01(
    Math.abs(Math.log2((rightBrightness + 0.01) / (leftBrightness + 0.01))) / 4,
  );
  const rhythm = rhythmDiscontinuity(
    frameRms,
    analysisFrameCount / sampleRateHz,
  );
  const vocalRisk =
    input.vocalEvidence?.risk === null ||
    input.vocalEvidence?.risk === undefined
      ? null
      : clamp01(input.vocalEvidence.risk);
  const vocalConfidence = clamp01(input.vocalEvidence?.confidence ?? 0);
  const referenceFromExitSec =
    typeof input.timing.postTrimFromExitSec === "number" &&
    Number.isFinite(input.timing.postTrimFromExitSec)
      ? input.timing.postTrimFromExitSec
      : input.timing.plannedFromExitSec;
  const referenceToEntrySec =
    typeof input.timing.postTrimToEntrySec === "number" &&
    Number.isFinite(input.timing.postTrimToEntrySec)
      ? input.timing.postTrimToEntrySec
      : input.timing.plannedToEntrySec;
  const rawPlannedTimingDeltaSec =
    Math.abs(input.timing.actualFromExitSec - referenceFromExitSec) +
    Math.abs(input.timing.actualToEntrySec - referenceToEntrySec);
  const plannedTimingDeltaSec = Math.min(
    120,
    Math.max(
      0,
      Number.isFinite(rawPlannedTimingDeltaSec) ? rawPlannedTimingDeltaSec : 0,
    ),
  );
  const clippingRatio =
    input.samples.length > 0 ? clippedSamples / input.samples.length : 1;
  const longestSilenceSec =
    longestSilentRun * (analysisFrameCount / sampleRateHz);
  const hardFailures: string[] = [];
  const warnings: string[] = [];

  if (invalidSamples > 0) {
    hardFailures.push("The decoded transition contains non-finite audio samples.");
  }
  if (clippingRatio >= 0.005) {
    hardFailures.push("The transition contains sustained digital clipping.");
  } else if (clippingRatio > 0.0001) {
    warnings.push("The transition contains a small number of near-clipping samples.");
  }
  if (silenceRatio >= 0.9) {
    hardFailures.push("The transition is almost entirely silent.");
  } else {
    if (silenceRatio > 0.35 || longestSilenceSec > 0.75) {
      hardFailures.push("The rendered transition contains an audible gap.");
    }
    if (seamEnergyDip > 0.65) {
      warnings.push(
        "Energy drops sharply near the middle of the transition.",
      );
    }
  }
  if (loudnessJumpDb !== null && loudnessJumpDb > 6) {
    hardFailures.push(
      "The two sides of the transition differ too much in loudness.",
    );
  } else if (loudnessJumpDb !== null && loudnessJumpDb > 3) {
    warnings.push("The two sides of the transition differ noticeably in loudness.");
  }
  if (spectralShock > 0.7) {
    warnings.push("The rendered tone changes abruptly across the transition.");
  }
  if (rhythm !== null && rhythm > 0.7) {
    warnings.push("The rhythmic pulse changes abruptly across the transition.");
  }
  if (vocalRisk !== null && vocalConfidence >= 0.45 && vocalRisk > 0.55) {
    warnings.push("Local source analysis suggests that two vocal passages may overlap.");
  }
  if (plannedTimingDeltaSec > 0.25) {
    warnings.push("Beat snapping moved the rendered transition away from its planned timing.");
  }

  return TransitionPreviewQualitySchema.parse({
    policyVersion: 1,
    analysisVersion: "transition-preview-quality-v1",
    technicallyValid: hardFailures.length === 0,
    hardFailures,
    warnings,
    sampleRateHz: SAMPLE_RATE_HZ,
    channels: CHANNELS,
    peakDbfs: peak > 0 ? round(amplitudeToDb(peak), 3) : null,
    clippingRatio: round(clippingRatio, 6),
    silenceRatio: round(silenceRatio),
    longestSilenceSec: round(longestSilenceSec, 3),
    seamEnergyDip: round(seamEnergyDip),
    loudnessJumpDb:
      loudnessJumpDb === null ? null : round(loudnessJumpDb, 3),
    signedLoudnessDeltaDb,
    spectralShock: round(spectralShock),
    rhythmDiscontinuity: rhythm,
    vocalCollisionRisk: vocalRisk === null ? null : round(vocalRisk),
    vocalCollisionConfidence: round(vocalConfidence),
    plannedTimingDeltaSec: round(plannedTimingDeltaSec, 3),
    measuredAt: input.measuredAt ?? new Date().toISOString(),
  });
}

function decodeTransitionPreview(filePath: string) {
  if (!ffmpegPath) throw new Error("Bundled FFmpeg is unavailable");
  return new Promise<Float32Array>((resolve, reject) => {
    const child = spawn(
      ffmpegPath,
      [
        "-v",
        "error",
        "-i",
        filePath,
        "-map",
        "0:a:0",
        "-ac",
        String(CHANNELS),
        "-ar",
        String(SAMPLE_RATE_HZ),
        "-f",
        "f32le",
        "-acodec",
        "pcm_f32le",
        "pipe:1",
      ],
      { stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
    );
    const output: Buffer[] = [];
    const errors: Buffer[] = [];
    let outputBytes = 0;
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("Transition preview decode timed out"));
    }, 120_000);
    child.stdout.on("data", (chunk: Buffer) => {
      outputBytes += chunk.length;
      if (outputBytes > MAX_DECODED_BYTES) {
        child.kill();
        reject(new Error("Transition preview decode exceeded the bounded memory limit"));
        return;
      }
      output.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (errors.reduce((sum, item) => sum + item.length, 0) < 64 * 1024) {
        errors.push(chunk);
      }
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(
          new Error(
            `Transition preview is not fully decodable: ${Buffer.concat(errors).toString("utf8").trim()}`,
          ),
        );
        return;
      }
      const raw = Buffer.concat(output);
      if (!raw.length || raw.length % 4 !== 0) {
        reject(new Error("Transition preview decoded to invalid PCM"));
        return;
      }
      const arrayBuffer = raw.buffer.slice(
        raw.byteOffset,
        raw.byteOffset + raw.byteLength,
      );
      resolve(new Float32Array(arrayBuffer));
    });
  });
}

export async function analyzeTransitionPreviewFile(input: {
  filePath: string;
  expectedDurationSec: number;
  timing: TransitionPreviewTiming;
  vocalEvidence?: TransitionPreviewVocalEvidence;
  measuredAt?: string;
}) {
  const samples = await decodeTransitionPreview(input.filePath);
  return analyzeTransitionPreviewSamples({
    samples,
    expectedDurationSec: input.expectedDurationSec,
    timing: input.timing,
    vocalEvidence: input.vocalEvidence,
    measuredAt: input.measuredAt,
  });
}
