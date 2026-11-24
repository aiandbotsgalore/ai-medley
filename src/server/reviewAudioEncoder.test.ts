import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ffmpegPath from "ffmpeg-static";
import {
  REVIEW_AUDIO_BITRATE,
  REVIEW_AUDIO_MAX_BYTES,
  ReviewAudioEncodeError,
  encodeAudioForReview,
} from "./reviewAudioEncoder";

assert.ok(ffmpegPath, "bundled FFmpeg is required for this test");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "ai-medley-review-audio-"));
try {
  // A synthetic, high-bitrate stereo file stands in for a finished candidate.
  const source = path.join(root, "candidate.mp3");
  execFileSync(ffmpegPath!, [
    "-hide_banner", "-loglevel", "error", "-y",
    "-f", "lavfi", "-i", "sine=frequency=440:duration=20",
    "-ar", "44100", "-ac", "2", "-c:a", "libmp3lame", "-b:a", "320k",
    source,
  ]);
  const sourceBefore = fs.readFileSync(source);

  const encoded = await encodeAudioForReview(source, ffmpegPath!);
  assert.ok(encoded.length > 0, "listening copy must not be empty");
  assert.ok(
    encoded.length < sourceBefore.length / 3,
    "listening copy must be much smaller than the original",
  );
  assert.ok(encoded.length < REVIEW_AUDIO_MAX_BYTES);
  assert.ok(
    (encoded[0] === 0xff && (encoded[1] & 0xe0) === 0xe0) ||
      encoded.subarray(0, 3).toString("latin1") === "ID3",
    "listening copy must be an MP3 stream",
  );

  // The copy is mono at the review sample rate.
  const probe = path.join(root, "probe.mp3");
  fs.writeFileSync(probe, encoded);
  const probed = spawnSync(
    ffmpegPath!, ["-hide_banner", "-i", probe, "-f", "null", "-"],
    { encoding: "utf8" },
  );
  assert.match(
    `${probed.stderr}`,
    /Audio: mp3.*24000 Hz, mono/,
    "listening copy must be 24 kHz mono MP3",
  );
  assert.match(String(REVIEW_AUDIO_BITRATE), /^\d+k$/);

  // The original file is never modified.
  assert.ok(fs.readFileSync(source).equals(sourceBefore), "source must be untouched");
  // No extra files appear next to the source.
  assert.deepEqual(fs.readdirSync(root).sort(), ["candidate.mp3", "probe.mp3"]);

  // A listening copy over the limit fails with a plain, honest message.
  await assert.rejects(
    () => encodeAudioForReview(source, ffmpegPath!, { maxBytes: 1_000 }),
    (error: unknown) =>
      error instanceof ReviewAudioEncodeError &&
      /too long for AI listening review/.test(error.message) &&
      /kept for your own review/.test(error.message),
  );

  // A missing file fails without producing output.
  await assert.rejects(
    () => encodeAudioForReview(path.join(root, "missing.mp3"), ffmpegPath!),
    (error: unknown) => error instanceof ReviewAudioEncodeError,
  );
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

console.log("reviewAudioEncoder tests passed");
