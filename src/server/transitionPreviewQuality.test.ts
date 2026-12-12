import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ffmpegPath from "ffmpeg-static";
import {
  analyzeTransitionPreviewFile,
  analyzeTransitionPreviewSamples,
} from "./transitionPreviewQuality";

const sampleRateHz = 48_000;
const channels = 2;

function stereoSignal(
  durationSec: number,
  sampleAt: (timeSec: number) => number,
) {
  const frames = Math.round(durationSec * sampleRateHz);
  const samples = new Float32Array(frames * channels);
  for (let frame = 0; frame < frames; frame++) {
    const value = sampleAt(frame / sampleRateHz);
    samples[frame * channels] = value;
    samples[frame * channels + 1] = value;
  }
  return samples;
}

const smooth = analyzeTransitionPreviewSamples({
  samples: stereoSignal(4, (time) => Math.sin(time * Math.PI * 2 * 440) * 0.25),
  expectedDurationSec: 4,
  timing: {
    plannedFromExitSec: 40,
    plannedToEntrySec: 8,
    actualFromExitSec: 40,
    actualToEntrySec: 8,
  },
  vocalEvidence: { risk: null, confidence: 0 },
  measuredAt: "2026-07-26T00:00:00.000Z",
});
assert.equal(smooth.technicallyValid, true);
assert.deepEqual(smooth.hardFailures, []);
assert.equal(smooth.silenceRatio, 0);
assert.ok((smooth.peakDbfs ?? 0) < -11);
assert.ok(smooth.spectralShock < 0.05);
assert.equal(smooth.vocalCollisionRisk, null);

const concerning = analyzeTransitionPreviewSamples({
  samples: stereoSignal(4, (time) => {
    if (time >= 1.5 && time < 2.5) return 0;
    if (time < 2) return Math.sin(time * Math.PI * 2 * 180) * 0.45;
    return Math.sin(time * Math.PI * 2 * 4_500) * 0.04;
  }),
  expectedDurationSec: 4,
  timing: {
    plannedFromExitSec: 40,
    plannedToEntrySec: 8,
    actualFromExitSec: 40.4,
    actualToEntrySec: 8.2,
  },
  vocalEvidence: { risk: 0.8, confidence: 0.7 },
  measuredAt: "2026-07-26T00:00:00.000Z",
});
assert.equal(concerning.technicallyValid, false);
assert.ok(concerning.longestSilenceSec > 0.9);
assert.ok((concerning.loudnessJumpDb ?? 0) > 8);
assert.ok(
  typeof concerning.signedLoudnessDeltaDb === "number" &&
    concerning.signedLoudnessDeltaDb < -8,
  "Dropping from louder outgoing to quieter incoming must report negative signedLoudnessDeltaDb",
);
assert.ok(concerning.spectralShock > 0.5);
assert.equal(concerning.vocalCollisionRisk, 0.8);
assert.equal(concerning.plannedTimingDeltaSec, 0.6);
assert.ok(
  concerning.hardFailures.some((failure) => /audible gap/i.test(failure)),
);
assert.ok(
  concerning.hardFailures.some((failure) => /loudness/i.test(failure)),
);
assert.ok(concerning.warnings.some((warning) => /vocal passages/i.test(warning)));
assert.ok(concerning.warnings.some((warning) => /planned timing/i.test(warning)));

const clipped = analyzeTransitionPreviewSamples({
  samples: stereoSignal(2, () => 1),
  expectedDurationSec: 2,
  timing: {
    plannedFromExitSec: 10,
    plannedToEntrySec: 0,
    actualFromExitSec: 10,
    actualToEntrySec: 0,
  },
  measuredAt: "2026-07-26T00:00:00.000Z",
});
assert.equal(clipped.technicallyValid, false);
assert.ok(clipped.hardFailures.some((failure) => /clipping/i.test(failure)));

// --- #3 Post-Trim Timing Delta ---
// Large intentional dead-air trim (> 120s from planned) must measure delta against postTrim*,
// avoiding both the fake "planned timing" warning and Zod .max(120) validation crashes.
const postTrimClean = analyzeTransitionPreviewSamples({
  samples: stereoSignal(4, (time) => Math.sin(time * Math.PI * 2 * 440) * 0.25),
  expectedDurationSec: 4,
  timing: {
    plannedFromExitSec: 215,
    plannedToEntrySec: 0,
    postTrimFromExitSec: 70,
    postTrimToEntrySec: 6,
    actualFromExitSec: 70.1,
    actualToEntrySec: 6.05,
  },
  measuredAt: "2026-07-26T00:00:00.000Z",
});
assert.equal(postTrimClean.technicallyValid, true);
assert.equal(postTrimClean.plannedTimingDeltaSec, 0.15);
assert.equal(
  postTrimClean.warnings.some((warning) => /planned timing/i.test(warning)),
  false,
  "Intentional dead-air trimming must not trigger a fake planned timing warning",
);

// Even without postTrim*, huge deltas (> 120s) must clamp safely to 120 without Zod crash
const hugeDeltaClamped = analyzeTransitionPreviewSamples({
  samples: stereoSignal(4, (time) => Math.sin(time * Math.PI * 2 * 440) * 0.25),
  expectedDurationSec: 4,
  timing: {
    plannedFromExitSec: 220,
    plannedToEntrySec: 0,
    actualFromExitSec: 60,
    actualToEntrySec: 10,
  },
  measuredAt: "2026-07-26T00:00:00.000Z",
});
assert.equal(hugeDeltaClamped.plannedTimingDeltaSec, 120);
assert.ok(
  hugeDeltaClamped.warnings.some((warning) => /planned timing/i.test(warning)),
);

assert.throws(
  () =>
    analyzeTransitionPreviewSamples({
      samples: stereoSignal(1, () => 0.1),
      expectedDurationSec: 4,
      timing: {
        plannedFromExitSec: 10,
        plannedToEntrySec: 0,
        actualFromExitSec: 10,
        actualToEntrySec: 0,
      },
    }),
  /duration is outside/i,
);

assert.ok(ffmpegPath, "Bundled FFmpeg must be available");
const fixtureRoot = fs.mkdtempSync(
  path.join(os.tmpdir(), "ai-medley-transition-quality-"),
);
try {
  const previewPath = path.join(fixtureRoot, "preview.mp3");
  const render = spawnSync(
    ffmpegPath,
    [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=2:sample_rate=48000",
      "-ac",
      "2",
      "-c:a",
      "libmp3lame",
      previewPath,
    ],
    { encoding: "utf8" },
  );
  assert.equal(render.status, 0, render.stderr);
  const decoded = await analyzeTransitionPreviewFile({
    filePath: previewPath,
    expectedDurationSec: 2,
    timing: {
      plannedFromExitSec: 10,
      plannedToEntrySec: 0,
      actualFromExitSec: 10,
      actualToEntrySec: 0,
    },
    measuredAt: "2026-07-26T00:00:00.000Z",
  });
  assert.equal(decoded.technicallyValid, true);
  assert.equal(decoded.sampleRateHz, 48_000);
  assert.ok((decoded.peakDbfs ?? 0) < -10);
} finally {
  fs.rmSync(fixtureRoot, { recursive: true, force: true });
}

console.log("transition preview quality tests passed");
