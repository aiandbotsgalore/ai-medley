import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import {
  MAGIC_TRANSITION_STYLES,
  isMagicTransitionStyle,
  renderMagicSeamBridge,
} from "./magicTransitionDsp";
import { buildValidatedArrangementOptions } from "../engine/specialistOrchestrator";
import type { MedleyDesignPayload } from "../engine/medleyIntelligence";
import {
  createTransitionCandidateAuthority,
  type ProjectBrief,
} from "../types/specialistWorkflow";

const require = createRequire(import.meta.url);
const ffmpegPath: string = require("ffmpeg-static");

// 1. Style predicates
for (const style of MAGIC_TRANSITION_STYLES) {
  assert.equal(isMagicTransitionStyle(style), true);
}
assert.equal(isMagicTransitionStyle("smooth_blend"), false);
assert.equal(isMagicTransitionStyle(null), false);

// 2. Real Python DSP worker verification on synthetic stereo WAVs (zero library mutation)
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "magic-dsp-test-"));
try {
  const trackA = path.join(tmpDir, "track-a.wav");
  const trackB = path.join(tmpDir, "track-b.wav");
  execFileSync(
    ffmpegPath,
    [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=196:duration=12:sample_rate=48000",
      "-ac",
      "2",
      trackA,
    ],
    { stdio: "ignore" },
  );
  execFileSync(
    ffmpegPath,
    [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=392:duration=12:sample_rate=48000",
      "-ac",
      "2",
      trackB,
    ],
    { stdio: "ignore" },
  );

  for (const mode of ["pivot_note", "ghost_room", "tape_brake"] as const) {
    const first = await renderMagicSeamBridge({
      mode,
      fromPath: trackA,
      toPath: trackB,
      fromExitSec: 8.0,
      toEntrySec: 1.0,
      durationSec: 4.0,
      fromGainDb: -1.5,
      toGainDb: 0,
      ffmpegPath,
      cacheDir: tmpDir,
      allowInTest: true,
    });
    assert.ok(first, `${mode} must render a verified WAV bridge`);
    assert.equal(first.cached, false);
    assert.ok(fs.existsSync(first.bridgePath));
    assert.ok(first.durationSec > 1.0, `${mode} bridge duration must be > 1s`);
    assert.ok(first.preConsumeSec > 0.5 && first.postConsumeSec > 0.4);

    // Calling again with identical parameters must hit the deterministic cache
    // (guarantees exact preview/final parity without re-running Python/Demucs).
    const second = await renderMagicSeamBridge({
      mode,
      fromPath: trackA,
      toPath: trackB,
      fromExitSec: 8.0,
      toEntrySec: 1.0,
      durationSec: 4.0,
      fromGainDb: -1.5,
      toGainDb: 0,
      ffmpegPath,
      cacheDir: tmpDir,
      allowInTest: true,
    });
    assert.ok(second);
    assert.equal(second.cached, true, `${mode} second call must hit cache for preview/final parity`);
    assert.equal(second.bridgePath, first.bridgePath);
  }

  // 3. Orchestrator auto-selection of magic styles + callbackFinale propagation
  const baseScores = {
    smoothBlend: 0.85,
    hardCut: 0.2,
    energyLift: 0.4,
    energyDrop: 0.3,
    resetMoment: 0.2,
    buildTransition: 0.4,
    finaleLaunch: 0.2,
    surpriseContrast: 0.2,
    riskLevel: 0.15,
    energyContinuity: 0.85,
    energyContrast: 0.2,
    tempoCompatibility: 0.9,
    harmonicCompatibility: 0.88,
    brightnessCompatibility: 0.8,
    sonicDensityCompatibility: 0.8,
    sectionBoundaryQuality: 0.85,
    exitStrength: 0.85,
    entryStrength: 0.85,
  };
  const closeCand = {
    fromTrackId: "a",
    toTrackId: "b",
    fromSectionId: "a-1",
    toSectionId: "b-1",
    fromExitSec: 70,
    toEntrySec: 10,
    transitionType: "smooth_blend" as const,
    score: 0.88,
    confidence: 0.9,
    scores: baseScores,
    reason: "Tight tempo & key match",
    warnings: [],
  };
  const tempoClashCand = {
    ...closeCand,
    scores: { ...baseScores, tempoCompatibility: 0.42 },
  };
  const makeDesign = (cand: typeof closeCand): MedleyDesignPayload => ({
    schemaVersion: "medley_design_v1",
    source: "local_medley_intelligence",
    userConstraints: {
      style: "smooth-transitions",
      crossfadeDurationSeconds: 7,
      magicTransitions: true,
      callbackFinale: true,
    },
    tracks: [
      { trackId: "a", filename: "a.wav", durationSec: 120, tempoEstimate: 150, tempoConfidence: 0.9, keyEstimate: "D minor", keyConfidence: 0.8, averageEnergy: 0.6, peakEnergy: 0.9, brightnessProxy: 0.5, sonicDensityProxy: 0.5, dynamicRangeProxy: 0.5, confidence: 0.9, warnings: [] },
      { trackId: "b", filename: "b.wav", durationSec: 120, tempoEstimate: 150, tempoConfidence: 0.9, keyEstimate: "D minor", keyConfidence: 0.8, averageEnergy: 0.6, peakEnergy: 0.9, brightnessProxy: 0.5, sonicDensityProxy: 0.5, dynamicRangeProxy: 0.5, confidence: 0.9, warnings: [] },
    ],
    sections: [
      { sectionId: "a-1", trackId: "a", startSec: 0, endSec: 90, durationSec: 90, labels: ["transition_safe_zone"], confidence: 0.9, factsUsed: [], warnings: [] },
      { sectionId: "b-1", trackId: "b", startSec: 10, endSec: 90, durationSec: 80, labels: ["transition_safe_zone"], confidence: 0.9, factsUsed: [], warnings: [] },
    ],
    localFacts: [],
    heuristicGuesses: [],
    sectionScores: [],
    transitionMatrixSummary: [cand],
    recommendedStrategies: [],
    recommendedGlobalIntros: [],
    recommendedGlobalFinales: [],
    warnings: [],
    aiRules: {
      mustUseProvidedTimestamps: true,
      mustDistinguishFactsFromGuesses: true,
      mustNotInventLyrics: true,
      mustNotInventKey: true,
      mustNotInventSongMeaning: true,
    },
  });
  const brief: ProjectBrief = {
    schemaVersion: 1,
    projectId: "magic-select-test",
    targetDurationSec: 100,
    trackSummaries: [
      { trackId: "a", filename: "a.wav", durationSec: 120, tempoEstimate: 150, keyEstimate: "D minor", confidence: 0.9, recommendedSectionIds: ["a-1"], warnings: [] },
      { trackId: "b", filename: "b.wav", durationSec: 120, tempoEstimate: 150, keyEstimate: "D minor", confidence: 0.9, recommendedSectionIds: ["b-1"], warnings: [] },
    ],
    recommendedOrderIds: ["a", "b"],
    constraints: [],
    warnings: [],
    summary: "Magic test",
  };
  const makeCtx = (cand: typeof closeCand) => ({
    trackIds: new Set(["a", "b"]),
    sectionsById: new Map([
      ["a-1", { trackId: "a", startSec: 0, endSec: 90 }],
      ["b-1", { trackId: "b", startSec: 10, endSec: 90 }],
    ]),
    durationsByTrackId: new Map([["a", 120], ["b", 120]]),
    targetDurationSec: 100,
    transitionCandidatesById: new Map([
      [createTransitionCandidateAuthority(cand), cand],
    ]),
  });

  const batonOpts = buildValidatedArrangementOptions(
    makeDesign(closeCand),
    brief,
    makeCtx(closeCand),
  );
  assert.equal(batonOpts.length, 1);
  assert.equal(batonOpts[0].plan.transitions[0].style, "baton_pass");
  assert.equal(batonOpts[0].plan.callbackFinale, true);

  const pivotOpts = buildValidatedArrangementOptions(
    makeDesign(tempoClashCand),
    brief,
    makeCtx(tempoClashCand),
  );
  assert.equal(pivotOpts.length, 1);
  assert.equal(pivotOpts[0].plan.transitions[0].style, "pivot_note");

  console.log("magicTransitionDsp tests passed (real Python DSP + cache parity + orchestrator auto-selection)");
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
