import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import ffmpegPath from "ffmpeg-static";
import {
  SUPPORTED_TRANSITION_STYLES,
  buildCanonicalAcrossfade,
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

console.log("transitionGraph tests passed");
