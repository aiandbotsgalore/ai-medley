import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import ffmpegPath from "ffmpeg-static";
import {
  BASS_SWAP_ELIGIBLE_STYLES,
  SUPPORTED_TRANSITION_STYLES,
  buildAtempoFilter,
  buildBassSwapAcrossfade,
  buildCanonicalAcrossfade,
  computeAdjustedSegmentDuration,
  computeBoundedTempoMatch,
  getTransitionStyleConfig,
} from "./transitionGraph";

for (const style of SUPPORTED_TRANSITION_STYLES) {
  const styleConfig = getTransitionStyleConfig(style);
  assert.notDeepEqual(
    [styleConfig.curve1, styleConfig.curve2],
    ["exp", "exp"],
    `${style} must not fade both songs nearly to silence at the center`,
  );
  for (const leftDurationSec of [undefined, 2.5]) {
    const filter = buildCanonicalAcrossfade({
      leftLabel: "left",
      rightLabel: "right",
      outputLabel: "joined",
      duration: 1.5,
      style,
      leftDurationSec,
    });
    assert.match(filter, /acrossfade=d=1\.5:/);
    assert.match(filter, /\[joined\]$/);
    assert.equal(filter, buildCanonicalAcrossfade({
      leftLabel: "left",
      rightLabel: "right",
      outputLabel: "joined",
      duration: 1.5,
      style,
      leftDurationSec,
    }));
    assert.ok(ffmpegPath, "Bundled FFmpeg must be available");
    const execution = spawnSync(
      ffmpegPath,
      [
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:duration=3:sample_rate=48000",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=660:duration=3:sample_rate=48000",
        "-filter_complex",
        `[0:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,asetpts=PTS-STARTPTS[left];` +
          `[1:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,asetpts=PTS-STARTPTS[right];` +
          filter,
        "-map",
        "[joined]",
        "-f",
        "null",
        "-",
      ],
      { encoding: "utf8" },
    );
    assert.equal(
      execution.status,
      0,
      `${style} (leftDurationSec=${leftDurationSec}): ${execution.stderr}`,
    );
  }
}

assert.deepEqual(
  getTransitionStyleConfig("dramatic_cut"),
  { curve1: "hsin", curve2: "nofade", postJoinFilters: "" },
  "A dramatic cut should make a punchy Beat-1 entrance without fading incoming audio",
);
assert.deepEqual(
  getTransitionStyleConfig("smooth_blend"),
  { curve1: "qsin", curve2: "qsin", postJoinFilters: "" },
  "A smooth blend should use an equal-power curve",
);
assert.deepEqual(
  getTransitionStyleConfig("reset_moment"),
  {
    curve1: "log",
    curve2: "qsin",
    postJoinFilters: "",
  },
  "A reset moment should isolate room echo to the outgoing seam tail",
);

assert.match(
  buildCanonicalAcrossfade({
    leftLabel: "left",
    rightLabel: "right",
    outputLabel: "joined",
    duration: 4,
    style: "energy_ramp",
    leftDurationSec: 24,
  }),
  /highpass=f=240:enable='between\(t,20\.000,24\.000\)'/,
  "Energy ramp highpass must be strictly scoped to the transition seam",
);
assert.match(
  buildCanonicalAcrossfade({
    leftLabel: "left",
    rightLabel: "right",
    outputLabel: "joined",
    duration: 4,
    style: "beat_aligned",
    leftDurationSec: 24,
  }),
  /equalizer=f=110.*between\(t,22\.000,24\.000\).*equalizer=f=110.*between\(t,0\.000,2\.000\)/s,
  "Beat aligned must perform a DJ low-end swap during the overlap",
);
assert.match(
  buildCanonicalAcrossfade({
    leftLabel: "left",
    rightLabel: "right",
    outputLabel: "joined",
    duration: 4,
    style: "reset_moment",
    leftDurationSec: 24,
  }),
  /atrim=20\.000.*aecho=/s,
  "Reset moment echo must be isolated to the outgoing seam tail via atrim/concat",
);
assert.throws(
  () => getTransitionStyleConfig("mashup_layer"),
  /disabled until canonical timeline parity is implemented/,
);
assert.throws(() => getTransitionStyleConfig("invented"), /Unsupported/);

// --- #7 DJ Bass-Swap EQ Crossfade ---
for (const style of BASS_SWAP_ELIGIBLE_STYLES) {
  const swapFilter = buildCanonicalAcrossfade({
    leftLabel: "left",
    rightLabel: "right",
    outputLabel: "joined",
    duration: 4,
    style,
    leftDurationSec: 20,
    bassSwap: true,
  });
  assert.equal(
    swapFilter,
    buildBassSwapAcrossfade({
      leftLabel: "left",
      rightLabel: "right",
      outputLabel: "joined",
      duration: 4,
      style,
      leftDurationSec: 20,
    }),
  );
  assert.match(
    swapFilter,
    /\[left\]highpass=f=150:p=1:enable='between\(t,18\.000,20\.000\)'\[joined_lpre\]/,
    `${style} bassSwap must high-pass outgoing sub-bass during 2nd half of overlap`,
  );
  assert.match(
    swapFilter,
    /\[right\]highpass=f=150:p=1:enable='between\(t,0\.000,2\.000\)'\[joined_rpre\]/,
    `${style} bassSwap must high-pass incoming sub-bass during 1st half of overlap`,
  );
  assert.match(swapFilter, /acrossfade=d=4:/);

  assert.ok(ffmpegPath, "Bundled FFmpeg must be available");
  const swapExec = spawnSync(
    ffmpegPath,
    [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=90:duration=6:sample_rate=48000",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=110:duration=6:sample_rate=48000",
      "-filter_complex",
      `[0:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,asetpts=PTS-STARTPTS[left];` +
        `[1:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,asetpts=PTS-STARTPTS[right];` +
        buildCanonicalAcrossfade({
          leftLabel: "left",
          rightLabel: "right",
          outputLabel: "joined",
          duration: 3,
          style,
          leftDurationSec: 6,
          bassSwap: true,
        }),
      "-map",
      "[joined]",
      "-f",
      "null",
      "-",
    ],
    { encoding: "utf8" },
  );
  assert.equal(
    swapExec.status,
    0,
    `${style} bassSwap FFmpeg execution failed: ${swapExec.stderr}`,
  );
}

// Short duration (< 2s) or non-eligible style falls back cleanly to standard style filter
assert.equal(
  buildCanonicalAcrossfade({
    leftLabel: "left",
    rightLabel: "right",
    outputLabel: "joined",
    duration: 1.5,
    style: "smooth_blend",
    leftDurationSec: 10,
    bassSwap: true,
  }),
  buildCanonicalAcrossfade({
    leftLabel: "left",
    rightLabel: "right",
    outputLabel: "joined",
    duration: 1.5,
    style: "smooth_blend",
    leftDurationSec: 10,
  }),
  "bassSwap must not activate when transition duration < 2s",
);
assert.equal(
  buildCanonicalAcrossfade({
    leftLabel: "left",
    rightLabel: "right",
    outputLabel: "joined",
    duration: 4,
    style: "dramatic_cut",
    leftDurationSec: 10,
    bassSwap: true,
  }),
  buildCanonicalAcrossfade({
    leftLabel: "left",
    rightLabel: "right",
    outputLabel: "joined",
    duration: 4,
    style: "dramatic_cut",
    leftDurationSec: 10,
  }),
  "bassSwap must not alter non-eligible styles like dramatic_cut",
);

// --- #8 Bounded ±4% Tempo Sync ---
assert.deepEqual(
  computeBoundedTempoMatch({ fromBpm: null, toBpm: 120 }),
  { applied: false, toTempoFactor: 1, reason: null },
);
assert.deepEqual(
  computeBoundedTempoMatch({ fromBpm: 120, toBpm: undefined }),
  { applied: false, toTempoFactor: 1, reason: null },
);
assert.deepEqual(
  computeBoundedTempoMatch({ fromBpm: 120, toBpm: 120 }),
  { applied: false, toTempoFactor: 1, reason: null },
);
assert.deepEqual(
  computeBoundedTempoMatch({ fromBpm: 120, toBpm: 60 }),
  { applied: false, toTempoFactor: 1, reason: null },
  "Exact half-time requires no tempo stretch",
);
assert.deepEqual(
  computeBoundedTempoMatch({ fromBpm: 120, toBpm: 128 }),
  { applied: false, toTempoFactor: 1, reason: null },
  "BPM gap > 6% must not apply tempo match",
);
assert.deepEqual(
  computeBoundedTempoMatch({ fromBpm: 120, toBpm: 112 }),
  { applied: false, toTempoFactor: 1, reason: null },
  "BPM gap > 6% slower must not apply tempo match",
);

const exactWithin4 = computeBoundedTempoMatch({ fromBpm: 120, toBpm: 123 });
assert.equal(exactWithin4.applied, true);
assert.equal(exactWithin4.toTempoFactor, 0.9756);
assert.ok(exactWithin4.reason);

// 5% gap (<= 6%) must clamp strictly to [0.96, 1.04]
const clampedSlow = computeBoundedTempoMatch({ fromBpm: 120, toBpm: 126 });
assert.equal(clampedSlow.applied, true);
assert.equal(clampedSlow.toTempoFactor, 0.96);

const clampedFast = computeBoundedTempoMatch({ fromBpm: 120, toBpm: 114 });
assert.equal(clampedFast.applied, true);
assert.equal(clampedFast.toTempoFactor, 1.04);

// Half-time & double-time safe matching
const halfTime = computeBoundedTempoMatch({ fromBpm: 128, toBpm: 65 });
assert.equal(halfTime.applied, true);
assert.equal(halfTime.toTempoFactor, 0.9846);
assert.match(halfTime.reason ?? "", /half-time/i);

const doubleTime = computeBoundedTempoMatch({ fromBpm: 70, toBpm: 144 });
assert.equal(doubleTime.applied, true);
assert.equal(doubleTime.toTempoFactor, 0.9722);
assert.match(doubleTime.reason ?? "", /double-time/i);

// Even if caller asks for a larger maxRatioDelta, hard clamp to [0.96, 1.04] holds
const hardClamped = computeBoundedTempoMatch({
  fromBpm: 120,
  toBpm: 126,
  maxRatioDelta: 0.2,
});
assert.equal(hardClamped.toTempoFactor, 0.96);

// Duration math & atempo filter helper
assert.ok(
  Math.abs(computeAdjustedSegmentDuration(30, 1.04) - 30 / 1.04) < 1e-9,
);
assert.ok(
  Math.abs(computeAdjustedSegmentDuration(30, 0.96) - 30 / 0.96) < 1e-9,
);
assert.equal(computeAdjustedSegmentDuration(0, 1.02), 0);
assert.equal(buildAtempoFilter(1), null);
assert.equal(buildAtempoFilter(1.0001), null);
assert.equal(buildAtempoFilter(1.03), "atempo=1.03");
assert.equal(buildAtempoFilter(0.9756), "atempo=0.9756");
assert.equal(buildAtempoFilter(1.25), "atempo=1.04");
assert.equal(buildAtempoFilter(0.75), "atempo=0.96");

// Real ffmpeg-static verification of buildAtempoFilter + adjusted duration
const atempoExpr = buildAtempoFilter(1.04);
assert.equal(atempoExpr, "atempo=1.04");
const expectedAdjusted = computeAdjustedSegmentDuration(4, 1.04);
const tempoExec = spawnSync(
  ffmpegPath!,
  [
    "-v",
    "info",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:duration=4:sample_rate=48000",
    "-af",
    atempoExpr!,
    "-f",
    "null",
    "-",
  ],
  { encoding: "utf8" },
);
assert.equal(tempoExec.status, 0, `atempo FFmpeg failed: ${tempoExec.stderr}`);
const timeMatch = tempoExec.stderr.match(/time=(\d+):(\d+):([\d.]+)/g);
assert.ok(timeMatch && timeMatch.length > 0, "Expected FFmpeg duration progress");
const lastTime = timeMatch[timeMatch.length - 1].match(
  /time=(\d+):(\d+):([\d.]+)/,
)!;
const renderedSec =
  Number(lastTime[1]) * 3600 + Number(lastTime[2]) * 60 + Number(lastTime[3]);
assert.ok(
  Math.abs(renderedSec - expectedAdjusted) < 0.12,
  `Expected rendered atempo duration ~${expectedAdjusted.toFixed(3)}s, got ${renderedSec.toFixed(3)}s`,
);

// Real ffmpeg-static verification of djBlend: true across all musical blend styles
for (const style of [
  "smooth_blend",
  "harmonic_blend",
  "beat_aligned",
  "energy_ramp",
  "reset_moment",
] as const) {
  const djFilter = buildCanonicalAcrossfade({
    leftLabel: "left",
    rightLabel: "right",
    outputLabel: "joined",
    duration: 5,
    style,
    leftDurationSec: 10,
    bassSwap: true,
    djBlend: true,
  });
  assert.match(djFilter, /aecho=/, `${style} djBlend should add scoped stereo echo glue`);
  assert.match(djFilter, /acrossfade=d=5:/);
  const djExec = spawnSync(
    ffmpegPath!,
    [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=120:duration=10:sample_rate=48000",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=8:sample_rate=48000",
      "-filter_complex",
      `[0:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,asetpts=PTS-STARTPTS[left];` +
        `[1:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,asetpts=PTS-STARTPTS[right];` +
        djFilter,
      "-map",
      "[joined]",
      "-f",
      "null",
      "-",
    ],
    { encoding: "utf8" },
  );
  assert.equal(djExec.status, 0, `${style} djBlend FFmpeg failed: ${djExec.stderr}`);
}

console.log("transitionGraph tests passed");
