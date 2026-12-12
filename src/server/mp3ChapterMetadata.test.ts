import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ffmpegPath from "ffmpeg-static";
import {
  buildMp3ChapterMetadata,
  escapeFfmetadataValue,
} from "./mp3ChapterMetadata";

// 1. Escaping unit tests per FFmpeg ffmetadata spec (=, ;, #, \, newlines)
assert.equal(
  escapeFfmetadataValue("A = B; C #1 \\ Path\nLine2\r\nLine3"),
  "A \\= B\\; C \\#1 \\\\ Path\\\nLine2\\\nLine3",
);

// 2. Generator structure & chapter formatting tests
const ffmeta = buildMp3ChapterMetadata({
  title: "Summer Medley #1 = Live; Mix",
  artist: "DJ Sol",
  album: "AI Medley Sessions",
  comment: "Rendered with chapter markers\\notes",
  segments: [
    { title: "Track One (Intro = Warmup)", startSec: 0, endSec: 1.0 },
    { title: "Track Two; Finale #2", startSec: 1.0, endSec: 2.0 },
  ],
});

assert.ok(ffmeta.startsWith(";FFMETADATA1\n"));
assert.match(ffmeta, /^title=Summer Medley \\#1 \\= Live\\; Mix$/m);
assert.match(ffmeta, /^artist=DJ Sol$/m);
assert.match(ffmeta, /^album=AI Medley Sessions$/m);
assert.match(ffmeta, /^comment=Rendered with chapter markers\\\\notes$/m);
assert.match(
  ffmeta,
  /\[CHAPTER\]\nTIMEBASE=1\/1000\nSTART=0\nEND=1000\ntitle=Track One \(Intro \\= Warmup\)/,
);
assert.match(
  ffmeta,
  /\[CHAPTER\]\nTIMEBASE=1\/1000\nSTART=1000\nEND=2000\ntitle=Track Two\\; Finale \\#2/,
);

// 3. Real ffmpeg-static smoke test muxing a 2s synthetic sine MP3 with ffmeta
assert.ok(ffmpegPath, "Bundled FFmpeg must be available");
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ai-medley-chapters-"));
try {
  const metaPath = path.join(tmpDir, "ffmeta.txt");
  const outPath = path.join(tmpDir, "out.mp3");
  fs.writeFileSync(metaPath, ffmeta, "utf8");

  const mux = spawnSync(
    ffmpegPath,
    [
      "-y",
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=2:sample_rate=48000",
      "-i",
      metaPath,
      "-map",
      "0:a:0",
      "-map_metadata",
      "1",
      "-map_chapters",
      "1",
      "-c:a",
      "libmp3lame",
      "-b:a",
      "128k",
      "-id3v2_version",
      "3",
      outPath,
    ],
    { encoding: "utf8" },
  );
  assert.equal(mux.status, 0, `FFmpeg chapter mux failed: ${mux.stderr}`);
  assert.ok(fs.existsSync(outPath), "Output MP3 must exist");

  // Inspect produced MP3 metadata and chapters via ffmpeg -i out.mp3
  const inspect = spawnSync(ffmpegPath, ["-i", outPath], { encoding: "utf8" });
  const stderr = inspect.stderr;
  assert.match(stderr, /Chapter #0:0/, `Missing Chapter #0:0 in:\n${stderr}`);
  assert.match(stderr, /Chapter #0:1/, `Missing Chapter #0:1 in:\n${stderr}`);
  assert.match(
    stderr,
    /title\s*:\s*Summer Medley #1 = Live; Mix/,
    `Missing global ID3 title in:\n${stderr}`,
  );
  assert.match(
    stderr,
    /title\s*:\s*Track One \(Intro = Warmup\)/,
    `Missing Chapter 0 title in:\n${stderr}`,
  );
  assert.match(
    stderr,
    /title\s*:\s*Track Two; Finale #2/,
    `Missing Chapter 1 title in:\n${stderr}`,
  );
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

console.log("mp3ChapterMetadata tests passed");
