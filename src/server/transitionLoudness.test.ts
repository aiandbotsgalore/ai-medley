import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import ffmpegPath from "ffmpeg-static";
import {
  TRANSITION_RENDER_POLICY_VERSION,
  buildSegmentLevelEnvelope,
  computeAttenuationOnlyLevelMatch,
  parseAudioWindowLevel,
} from "./transitionLoudness";

assert.equal(TRANSITION_RENDER_POLICY_VERSION, 2);

assert.deepEqual(
  computeAttenuationOnlyLevelMatch({
    fromMeanDb: -16.5,
    toMeanDb: -20,
  }),
  {
    fromGainDb: -3.5,
    toGainDb: 0,
    originalDifferenceDb: 3.5,
    remainingDifferenceDb: 0,
    limited: false,
  },
);
assert.deepEqual(
  computeAttenuationOnlyLevelMatch({
    fromMeanDb: -8.5,
    toMeanDb: -14.4,
  }),
  {
    fromGainDb: -5.9,
    toGainDb: 0,
    originalDifferenceDb: 5.9,
    remainingDifferenceDb: 0,
    limited: false,
  },
);
assert.deepEqual(
  computeAttenuationOnlyLevelMatch({
    fromMeanDb: -4,
    toMeanDb: -24,
    maxAttenuationDb: 12,
  }),
  {
    fromGainDb: -12,
    toGainDb: 0,
    originalDifferenceDb: 20,
    remainingDifferenceDb: 8,
    limited: true,
  },
  "The matcher may turn down the louder side, but must never boost a quiet source",
);

assert.deepEqual(
  parseAudioWindowLevel(
    "[Parsed_volumedetect_0] mean_volume: -14.4 dB\n" +
      "[Parsed_volumedetect_0] max_volume: -1.2 dB\n",
  ),
  { meanDb: -14.4, maxDb: -1.2 },
);
assert.equal(
  parseAudioWindowLevel("[Parsed_volumedetect_0] mean_volume: -inf dB"),
  null,
);

const envelope = buildSegmentLevelEnvelope({
  durationSec: 30,
  incomingHoldSec: 4,
  incomingGainDb: -3,
  outgoingHoldSec: 4,
  outgoingGainDb: -6,
  rampSec: 4,
});
assert.match(envelope, /^volume=/);
assert.match(envelope, /eval=frame$/);

assert.ok(ffmpegPath, "Bundled FFmpeg must be available");
const execution = spawnSync(
  ffmpegPath,
  [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:duration=30:sample_rate=48000",
    "-af",
    envelope,
    "-f",
    "null",
    "-",
  ],
  { encoding: "utf8" },
);
assert.equal(execution.status, 0, execution.stderr);

console.log("transition loudness tests passed");
