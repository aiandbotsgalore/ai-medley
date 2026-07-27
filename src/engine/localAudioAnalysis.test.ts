import assert from "assert";
import fs from "fs";
import os from "os";
import path from "path";
import { analyzeLocalAudioFile } from "./localAudioAnalysis";
import {
  LOCAL_ANALYZER_VERSION,
  assertValidLocalAnalysis,
  hashAnalysisSource,
  isReusableLocalAnalysis,
} from "../server/analysisContract";

function writeTestWav(filePath: string) {
  const sampleRate = 44100;
  // A duration that rounds upward to one decimal reproduces the production
  // boundary bug (227.45 -> 227.5) on a small fixture.
  const durationSec = 12.05;
  const sampleCount = sampleRate * durationSec;
  const dataSize = sampleCount * 2;
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < sampleCount; i++) {
    const t = i / sampleRate;
    const beatPulse = t % 0.5 < 0.035 ? 0.75 * Math.exp(-(t % 0.5) * 38) : 0;
    const tone =
      Math.sin(2 * Math.PI * 220 * t) * 0.28 +
      Math.sin(2 * Math.PI * 440 * t) * 0.12;
    const lift = t > 6 ? 0.18 * Math.sin(2 * Math.PI * 880 * t) : 0;
    const value = Math.max(-0.95, Math.min(0.95, beatPulse + tone + lift));
    buffer.writeInt16LE(Math.round(value * 32767), 44 + i * 2);
  }

  fs.writeFileSync(filePath, buffer);
}

const tempDir = fs.mkdtempSync(
  path.join(os.tmpdir(), "ai-medley-local-analysis-"),
);
const wavPath = path.join(tempDir, "analysis-test.wav");
writeTestWav(wavPath);

try {
  const result = await analyzeLocalAudioFile({
    filePath: wavPath,
    workDir: tempDir,
    trackId: "test-track",
    filename: "analysis-test.wav",
  });

  assert.equal(
    result.analysis.localAnalysisV2.schemaVersion,
    "local_audio_analysis_v2",
  );
  assert.equal(result.analysis.localAnalysisV2.engines.ffmpeg, true);
  assert.equal(result.analysis.localAnalysisV2.engines.internalDsp, true);
  assert.equal(
    result.analysis.localAnalysisV2.baseAnalyzerVersion,
    LOCAL_ANALYZER_VERSION,
  );
  assert.ok(
    result.analysis.duration >= 11.9 && result.analysis.duration <= 12.1,
  );
  assert.ok(result.analysis.energyCurve.length > 0);
  assert.ok(result.analysis.localAnalysisV2.spectral.centroidHz.average > 0);
  assert.ok(result.analysis.localAnalysisV2.spectral.rolloffHz.average > 0);
  assert.ok(result.analysis.localAnalysisV2.spectral.brightness.confidence > 0);
  assert.ok(result.analysis.localAnalysisV2.onsets.densityPerMinute >= 0);
  assert.ok(
    Array.isArray(result.analysis.localAnalysisV2.phraseGrid.boundaries),
  );
  assert.ok(
    result.analysis.localAnalysisV2.phraseGrid.boundaries.every(
      (boundary) =>
        Number.isFinite(boundary.timeSec) &&
        boundary.timeSec >= 0 &&
        boundary.timeSec <= result.analysis.duration &&
        boundary.confidence >= 0 &&
        boundary.confidence <= 1,
    ),
  );
  assert.ok(result.analysis.localAnalysisV2.vocalActivity.windows.length > 0);
  assert.ok(
    result.analysis.localAnalysisV2.vocalActivity.windows.every(
      (window) =>
        window.startSec >= 0 &&
        window.endSec > window.startSec &&
        window.endSec <= result.analysis.duration &&
        window.presenceProbability >= 0 &&
        window.presenceProbability <= 1 &&
        window.confidence >= 0 &&
        window.confidence <= 1 &&
        ["likely_vocal", "likely_instrumental", "unknown"].includes(
          window.state,
        ),
    ),
  );
  assert.ok(result.analysis.localAnalysisV2.segments.length > 0);
  assert.ok(
    result.analysis.localAnalysisV2.segments.every(
      (segment) =>
        segment.startSec >= 0 &&
        segment.endSec > segment.startSec &&
        segment.endSec <= result.analysis.duration &&
        typeof segment.phraseAligned === "boolean" &&
        segment.phraseBoundaryConfidence >= 0 &&
        segment.phraseBoundaryConfidence <= 1 &&
        segment.vocalPresenceProbability >= 0 &&
        segment.vocalPresenceProbability <= 1 &&
        segment.vocalConfidence >= 0 &&
        segment.vocalConfidence <= 1,
    ),
  );
  assert.ok(
    result.analysisText.includes("No audio was sent to an AI provider"),
  );
  assert.ok(
    result.medleyIntelligence.localFacts.some(
      (fact) => fact.name === "spectral_centroid",
    ),
  );
  assert.ok(
    result.medleyIntelligence.localFacts.some(
      (fact) => fact.name === "beat_grid",
    ),
  );
  assert.ok(
    result.medleyIntelligence.localFacts.some(
      (fact) => fact.name === "phrase_grid",
    ),
  );
  assert.ok(
    result.medleyIntelligence.localFacts.some(
      (fact) => fact.name === "vocal_presence_estimate",
    ),
  );
  assert.ok(
    result.medleyIntelligence.sectionScores.every(
      (score) =>
        typeof score.scores.beatAlignment === "number" &&
        typeof score.scores.phraseAlignment === "number" &&
        typeof score.scores.vocalPresence === "number" &&
        typeof score.scores.vocalConfidence === "number",
    ),
  );
  assert.ok(JSON.stringify(result.analysis.localAnalysisV2).length < 500_000);
  const sourceHash = hashAnalysisSource(wavPath);
  assertValidLocalAnalysis(result.analysis, sourceHash);
  assert.equal(isReusableLocalAnalysis(result.analysis, sourceHash), true);

  const invalidPath = path.join(tempDir, "invalid.mp3");
  fs.writeFileSync(invalidPath, "not an audio file");
  await assert.rejects(
    analyzeLocalAudioFile({
      filePath: invalidPath,
      workDir: tempDir,
    }),
    (error: any) => error?.name === "AnalysisProcessError",
  );

  const controller = new AbortController();
  const cancelled = analyzeLocalAudioFile({
    filePath: wavPath,
    workDir: tempDir,
    signal: controller.signal,
  });
  controller.abort();
  await assert.rejects(
    cancelled,
    (error: any) => error?.name === "AbortError",
  );

  console.log("localAudioAnalysis tests passed");
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}
