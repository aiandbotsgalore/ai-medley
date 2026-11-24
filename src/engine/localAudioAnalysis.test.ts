import assert from "assert";
import fs from "fs";
import os from "os";
import path from "path";
import {
  analyzeLocalAudioFile,
  findNearestVocalRestBoundary,
} from "./localAudioAnalysis";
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

function writeChangingHarmonyWav(filePath: string) {
  const sampleRate = 44100;
  const durationSec = 16;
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

  for (let index = 0; index < sampleCount; index++) {
    const timeSec = index / sampleRate;
    const frequencies =
      timeSec < durationSec / 2
        ? [261.63, 329.63, 392] // C major
        : [369.99, 466.16, 554.37]; // F# major
    const value =
      frequencies.reduce(
        (sum, frequency) =>
          sum + Math.sin(2 * Math.PI * frequency * timeSec) * 0.18,
        0,
      ) +
      (timeSec % 0.5 < 0.018
        ? 0.16 * Math.exp(-(timeSec % 0.5) * 80)
        : 0);
    buffer.writeInt16LE(
      Math.round(Math.max(-0.95, Math.min(0.95, value)) * 32767),
      44 + index * 2,
    );
  }
  fs.writeFileSync(filePath, buffer);
}

const tempDir = fs.mkdtempSync(
  path.join(os.tmpdir(), "ai-medley-local-analysis-"),
);
const wavPath = path.join(tempDir, "analysis-test.wav");
writeTestWav(wavPath);
const changingHarmonyPath = path.join(tempDir, "changing-harmony.wav");
writeChangingHarmonyWav(changingHarmonyPath);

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
        [4, 8, 16].includes(boundary.hierarchyBars) &&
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
  assert.ok(
    result.analysis.localAnalysisV2.tonal.timeline.windows.length > 0,
    "current analysis must expose bounded time-varying tonal windows",
  );
  assert.ok(
    result.analysis.localAnalysisV2.tonal.timeline.windows.length <= 240,
  );
  assert.ok(
    result.analysis.localAnalysisV2.tonal.timeline.windows.every(
      (window) =>
        window.startSec >= 0 &&
        window.endSec > window.startSec &&
        window.endSec <= result.analysis.duration &&
        window.confidence >= 0 &&
        window.confidence <= 1 &&
        window.keyConfidence >= 0 &&
        window.keyConfidence <= 1 &&
        window.chordConfidence >= 0 &&
        window.chordConfidence <= 1 &&
        window.stability >= 0 &&
        window.stability <= 1 &&
        window.changeStrength >= 0 &&
        window.changeStrength <= 1 &&
        window.chroma.length === 12,
    ),
  );
  assert.ok(
    result.analysis.localAnalysisV2.tonal.timeline.warnings.includes(
      "local_keys_and_chords_are_estimates_not_confirmed_facts",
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
        segment.vocalConfidence <= 1 &&
        [
          "intro",
          "verse_like",
          "chorus_like",
          "breakdown",
          "build",
          "drop",
          "outro",
          "unknown",
        ].includes(segment.structuralRole) &&
        segment.structuralRoleConfidence >= 0 &&
        segment.structuralRoleConfidence <= 1 &&
        segment.localKeyConfidence >= 0 &&
        segment.localKeyConfidence <= 1 &&
        segment.localChordConfidence >= 0 &&
        segment.localChordConfidence <= 1 &&
        segment.harmonicStability >= 0 &&
        segment.harmonicStability <= 1,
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
    result.medleyIntelligence.localFacts.some(
      (fact) => fact.name === "tonal_timeline",
    ),
  );
  assert.ok(
    result.medleyIntelligence.localFacts.some(
      (fact) => fact.name === "structural_role_estimate",
    ),
  );
  assert.ok(
    result.medleyIntelligence.sectionScores.every(
      (score) =>
        typeof score.scores.beatAlignment === "number" &&
        typeof score.scores.phraseAlignment === "number" &&
        typeof score.scores.vocalPresence === "number" &&
        typeof score.scores.vocalConfidence === "number" &&
        typeof score.scores.harmonicStability === "number",
    ),
  );
  assert.ok(JSON.stringify(result.analysis.localAnalysisV2).length < 500_000);
  const sourceHash = hashAnalysisSource(wavPath);
  assertValidLocalAnalysis(result.analysis, sourceHash);
  assert.equal(isReusableLocalAnalysis(result.analysis, sourceHash), true);

  const changingHarmony = await analyzeLocalAudioFile({
    filePath: changingHarmonyPath,
    workDir: tempDir,
    trackId: "changing-harmony",
    filename: "changing-harmony.wav",
  });
  const tonalWindows =
    changingHarmony.analysis.localAnalysisV2.tonal.timeline.windows;
  assert.ok(tonalWindows.length >= 3);
  assert.ok(
    Math.max(...tonalWindows.map((window) => window.changeStrength)) >= 0.12,
    "a deliberate C-major to F-sharp-major fixture must expose a tonal change",
  );
  const confidentLocalLabels = new Set(
    tonalWindows.flatMap((window) => [
      ...(window.keyConfidence >= 0.2 && window.keyEstimate
        ? [window.keyEstimate]
        : []),
      ...(window.chordConfidence >= 0.18 && window.chordEstimate
        ? [window.chordEstimate]
        : []),
    ]),
  );
  assert.ok(
    confidentLocalLabels.size >= 2,
    "time-varying harmony must retain more than one confident local label for a deliberate modulation",
  );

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

  // Test vocal rest boundary snapping
  const mockVocalActivity: any = {
    method: "local_voice_band_heuristic_v1",
    confidence: 0.8,
    windows: [
      { startSec: 0, endSec: 4, presenceProbability: 0.1, confidence: 0.8, state: "likely_instrumental" },
      { startSec: 4, endSec: 8, presenceProbability: 0.8, confidence: 0.8, state: "likely_vocal" },
      { startSec: 8, endSec: 12, presenceProbability: 0.85, confidence: 0.8, state: "likely_vocal" },
      { startSec: 12, endSec: 16, presenceProbability: 0.15, confidence: 0.8, state: "likely_instrumental" },
    ],
  };

  // If target is in instrumental window (e.g. 2.5s), it should stay 2.5s
  const cleanResult = findNearestVocalRestBoundary(mockVocalActivity, 2.5, 2.0);
  assert.equal(cleanResult.adjusted, false);
  assert.equal(cleanResult.timeSec, 2.5);

  // If target is at 10.5s (high vocal), but 12.0s is instrumental, it snaps to 12.0s
  const snappedResult = findNearestVocalRestBoundary(mockVocalActivity, 10.5, 2.0);
  assert.equal(snappedResult.adjusted, true);
  assert.equal(snappedResult.timeSec, 12);

  // If vocalActivity has no windows, it gracefully returns target
  assert.equal(findNearestVocalRestBoundary(null as any, 10).timeSec, 10);

  console.log("localAudioAnalysis tests passed");
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}
