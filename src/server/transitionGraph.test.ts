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
  const filter = buildCanonicalAcrossfade({
    leftLabel: "left",
    rightLabel: "right",
    outputLabel: "joined",
    duration: 5,
    style,
  });
  assert.match(filter, /^\[left\]\[right\]acrossfade=d=5:/);
  assert.match(filter, /\[joined\]$/);
  assert.equal(filter, buildCanonicalAcrossfade({
    leftLabel: "left",
    rightLabel: "right",
    outputLabel: "joined",
    duration: 5,
    style,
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
  assert.equal(execution.status, 0, `${style}: ${execution.stderr}`);
}

assert.deepEqual(
  getTransitionStyleConfig("dramatic_cut"),
  { curve1: "dese", curve2: "dese", postJoinFilters: "" },
  "A dramatic cut should make a focused handoff without a silent hole",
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
    postJoinFilters: ",aecho=0.8:0.88:60:0.25",
  },
  "A reset moment should produce a natural ambient room echo tail before entry",
);

assert.match(
  buildCanonicalAcrossfade({
    leftLabel: "left",
    rightLabel: "right",
    outputLabel: "joined",
    duration: 4,
    style: "energy_ramp",
  }),
  /acrossfade=.*?,highpass=f=80\[joined\]$/,
  "Style processing must occur after the shared acrossfade in preview and final",
);
assert.throws(
  () => getTransitionStyleConfig("mashup_layer"),
  /disabled until canonical timeline parity is implemented/,
);
assert.throws(() => getTransitionStyleConfig("invented"), /Unsupported/);

console.log("transitionGraph tests passed");
