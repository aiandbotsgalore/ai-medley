import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEFAULT_CONFIG } from "../components/ConfigPanel";
import type { MedleyDesignPayload } from "./medleyIntelligence";
import {
  activeArrangementProviderName,
  buildCustomOrderArrangementPlan,
  buildDeterministicArrangementFallback,
  buildDeterministicProjectBrief,
  buildValidatedArrangementOptions,
  getAutomaticProviderAttempts,
  isMaterialComparisonPlan,
  normalizeRenderFailureFeedback,
  resolveAchievableTargetDurationSec,
  runAutomaticSpecialistWorkflow,
  scoreTransitionStyleFit,
  selectRegisteredResumeCandidate,
  type AutomaticWorkflowCheckpoint,
} from "./specialistOrchestrator";
import { buildArrangementStageData } from "./specialistPayloads";
import { SERVER_MANAGED_API_KEY } from "../constants/provider";
import {
  ArrangementPlanSchema,
  createTransitionCandidateAuthority,
  validateArrangementContext,
  type ArrangementPlan,
  type ProjectBrief,
} from "../types/specialistWorkflow";

const sessionId = "checkpoint-stop";

assert.ok(
  scoreTransitionStyleFit("smooth-transitions", "smooth_blend") >
    scoreTransitionStyleFit("smooth-transitions", "hard_cut"),
  "Smooth mode must strongly prefer a real blend over a harsh cut",
);
assert.ok(
  scoreTransitionStyleFit("dj-set", "hard_cut") >
    scoreTransitionStyleFit("smooth-transitions", "hard_cut"),
  "A deliberate DJ set may use a clean cut more freely than smooth mode",
);
const projectBrief: ProjectBrief = {
  schemaVersion: 1,
  projectId: sessionId,
  targetDurationSec: 106,
  trackSummaries: [
    {
      trackId: "a",
      filename: "a.mp3",
      durationSec: 120,
      tempoEstimate: 120,
      keyEstimate: null,
      confidence: 0.9,
      recommendedSectionIds: ["a-1"],
      warnings: [],
    },
    {
      trackId: "b",
      filename: "b.mp3",
      durationSec: 140,
      tempoEstimate: 124,
      keyEstimate: null,
      confidence: 0.9,
      recommendedSectionIds: ["b-1"],
      warnings: [],
    },
  ],
  recommendedOrderIds: ["a", "b"],
  constraints: [],
  warnings: [],
  summary: "Fixture brief",
};

const arrangementPlan: ArrangementPlan = {
  schemaVersion: 1,
  arrangementVersion: 1,
  projectId: sessionId,
  strategy: "Fixture plan",
  orderedTrackIds: ["a", "b"],
  transitions: [
    {
      transitionId: "t1",
      fromTrackId: "a",
      fromSectionId: "a-1",
      toTrackId: "b",
      toSectionId: "b-1",
      fromExitSec: 80,
      toEntrySec: 10,
      duration: 5,
      style: "smooth_blend",
      beatAlign: true,
      notes: "",
    },
  ],
  confidence: 0.9,
  warnings: [],
};

const design: MedleyDesignPayload = {
  schemaVersion: "medley_design_v1",
  source: "local_medley_intelligence",
  userConstraints: {},
  tracks: [
    {
      trackId: "a",
      filename: "a.mp3",
      durationSec: 120,
      tempoEstimate: 120,
      tempoConfidence: 0.9,
      keyEstimate: null,
      keyConfidence: 0,
      averageEnergy: 0.5,
      peakEnergy: 0.8,
      brightnessProxy: 0.5,
      sonicDensityProxy: 0.5,
      dynamicRangeProxy: 0.5,
      confidence: 0.9,
      warnings: [],
    },
    {
      trackId: "b",
      filename: "b.mp3",
      durationSec: 140,
      tempoEstimate: 124,
      tempoConfidence: 0.9,
      keyEstimate: null,
      keyConfidence: 0,
      averageEnergy: 0.5,
      peakEnergy: 0.8,
      brightnessProxy: 0.5,
      sonicDensityProxy: 0.5,
      dynamicRangeProxy: 0.5,
      confidence: 0.9,
      warnings: [],
    },
  ],
  sections: [
    {
      sectionId: "a-1",
      trackId: "a",
      startSec: 0,
      endSec: 90,
      durationSec: 90,
      labels: ["transition_safe_zone"],
      confidence: 0.9,
      factsUsed: [],
      warnings: [],
    },
    {
      sectionId: "b-1",
      trackId: "b",
      startSec: 10,
      endSec: 60,
      durationSec: 50,
      labels: ["transition_safe_zone"],
      confidence: 0.9,
      factsUsed: [],
      warnings: [],
    },
  ],
  localFacts: [],
  heuristicGuesses: [],
  sectionScores: [],
  transitionMatrixSummary: [
    {
      fromTrackId: "a",
      toTrackId: "b",
      fromSectionId: "a-1",
      toSectionId: "b-1",
      fromExitSec: 80,
      toEntrySec: 10,
      transitionType: "smooth_blend",
      score: 0.9,
      confidence: 0.9,
      scores: {
        smoothBlend: 0.9,
        hardCut: 0.2,
        energyLift: 0.4,
        energyDrop: 0.3,
        resetMoment: 0.2,
        buildTransition: 0.4,
        finaleLaunch: 0.2,
        surpriseContrast: 0.2,
        riskLevel: 0.1,
        energyContinuity: 0.8,
        energyContrast: 0.2,
        tempoCompatibility: 0.9,
        brightnessCompatibility: 0.7,
        sonicDensityCompatibility: 0.7,
        sectionBoundaryQuality: 0.8,
        exitStrength: 0.8,
        entryStrength: 0.8,
      },
      reason: "Fixture",
      warnings: [],
    },
  ],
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
};

arrangementPlan.transitions[0].transitionCandidateId =
  createTransitionCandidateAuthority(design.transitionMatrixSummary[0]);

assert.equal(
  isMaterialComparisonPlan(arrangementPlan, {
    ...arrangementPlan,
    arrangementVersion: 2,
    transitions: [{ ...arrangementPlan.transitions[0], notes: "Cosmetic wording only" }],
  }),
  false,
  "a label or notes-only edit must not masquerade as a comparison mix",
);
assert.equal(
  isMaterialComparisonPlan(arrangementPlan, {
    ...arrangementPlan,
    arrangementVersion: 2,
    transitions: [{
      ...arrangementPlan.transitions[0],
      fromExitSec: 62,
      transitionCandidateId: "transition-candidate-v1-materially-different",
    }],
  }),
  true,
  "a one-handoff medley needs a clearly different section timeline to be a real comparison",
);

const localFallback = buildDeterministicArrangementFallback(
  design,
  { ...projectBrief, targetDurationSec: 106 },
  {
    trackIds: new Set(["a", "b"]),
    sectionsById: new Map([
      ["a-1", { trackId: "a", startSec: 0, endSec: 90 }],
      ["b-1", { trackId: "b", startSec: 10, endSec: 60 }],
    ]),
    durationsByTrackId: new Map([
      ["a", 120],
      ["b", 140],
    ]),
    targetDurationSec: 106,
    transitionCandidatesById: new Map([
      [createTransitionCandidateAuthority(design.transitionMatrixSummary[0]), design.transitionMatrixSummary[0]],
    ]),
  },
);
assert.equal(localFallback?.transitions[0].fromSectionId, "a-1");
assert.equal(localFallback?.transitions[0].toSectionId, "b-1");
const validatedOptions = buildValidatedArrangementOptions(
  design,
  { ...projectBrief, targetDurationSec: 106 },
  {
    trackIds: new Set(["a", "b"]),
    sectionsById: new Map([
      ["a-1", { trackId: "a", startSec: 0, endSec: 90 }],
      ["b-1", { trackId: "b", startSec: 10, endSec: 60 }],
    ]),
    durationsByTrackId: new Map([
      ["a", 120],
      ["b", 140],
    ]),
    targetDurationSec: 106,
    transitionCandidatesById: new Map([
      [createTransitionCandidateAuthority(design.transitionMatrixSummary[0]), design.transitionMatrixSummary[0]],
    ]),
  },
);
assert.equal(validatedOptions.length, 1);
assert.equal(validatedOptions[0].estimatedDurationSec, 106);
assert.ok(validatedOptions[0].journeyScore.overall > 0);
assert.ok(validatedOptions[0].journeyScore.safety > 0);
assert.match(validatedOptions[0].plan.strategy, /validated arrangement option/i);
const constrainedArrangementPayload = buildArrangementStageData(
  { ...projectBrief, targetDurationSec: 106 },
  design,
  validatedOptions,
);
assert.equal(constrainedArrangementPayload.validatedArrangementOptions.length, 1);
assert.equal(constrainedArrangementPayload.transitionCandidates.length, 0);
assert.match(constrainedArrangementPayload.task, /musically intentional complete/i);
assert.match(
  constrainedArrangementPayload.selectionRules.join(" "),
  /without changing any field/i,
);
assert.match(
  constrainedArrangementPayload.selectionRules.join(" "),
  /opening, arc, pacing, finale/i,
);
assert.deepEqual(
  getAutomaticProviderAttempts("arrangement", {
    ...DEFAULT_CONFIG,
    geminiApiKey: SERVER_MANAGED_API_KEY,
    openrouterApiKey: SERVER_MANAGED_API_KEY,
    automaticOpenRouterFallbackModel: "test/openrouter-fallback",
  }),
  [{ provider: "openrouter", model: "test/openrouter-fallback" }],
);
assert.deepEqual(
  getAutomaticProviderAttempts("arrangement", DEFAULT_CONFIG),
  [{ provider: "openrouter", model: "google/gemini-3.1-pro-preview" }],
);

const fallbackTransitionBase = design.transitionMatrixSummary[0];
const invalidEntryCandidate = {
  ...fallbackTransitionBase,
  toSectionId: "b-in",
  toEntrySec: 62,
  score: 0.95,
};
const validEntryCandidate = {
  ...fallbackTransitionBase,
  toSectionId: "b-in",
  toEntrySec: 56,
  score: 0.8,
};
const exitCandidate = {
  ...fallbackTransitionBase,
  fromTrackId: "b",
  fromSectionId: "b-out",
  toTrackId: "c",
  toSectionId: "c-1",
  fromExitSec: 60,
  toEntrySec: 10,
  score: 0.9,
};
const threeTrackDesign: MedleyDesignPayload = {
  ...design,
  tracks: [
    ...design.tracks,
    { ...design.tracks[1], trackId: "c", filename: "c.mp3", durationSec: 100 },
  ],
  sections: [
    design.sections[0],
    { ...design.sections[1], sectionId: "b-in", startSec: 50, endSec: 70 },
    { ...design.sections[1], sectionId: "b-out", startSec: 50, endSec: 70 },
    { ...design.sections[1], sectionId: "c-1", trackId: "c" },
  ],
  transitionMatrixSummary: [
    invalidEntryCandidate,
    validEntryCandidate,
    exitCandidate,
  ],
};
const threeTrackBrief: ProjectBrief = {
  ...projectBrief,
  targetDurationSec: 100,
  trackSummaries: [
    ...projectBrief.trackSummaries,
    {
      ...projectBrief.trackSummaries[1],
      trackId: "c",
      filename: "c.mp3",
      durationSec: 100,
      recommendedSectionIds: ["c-1"],
    },
  ],
  recommendedOrderIds: ["a", "b", "c"],
};
const threeTrackCandidates = threeTrackDesign.transitionMatrixSummary.map(
  (transition) => [
    createTransitionCandidateAuthority(transition),
    transition,
  ] as const,
);
const renderableFallback = buildDeterministicArrangementFallback(
  threeTrackDesign,
  threeTrackBrief,
  {
    trackIds: new Set(["a", "b", "c"]),
    sectionsById: new Map([
      ["a-1", { trackId: "a", startSec: 0, endSec: 90 }],
      ["b-in", { trackId: "b", startSec: 50, endSec: 70 }],
      ["b-out", { trackId: "b", startSec: 50, endSec: 70 }],
      ["c-1", { trackId: "c", startSec: 10, endSec: 60 }],
    ]),
    durationsByTrackId: new Map([
      ["a", 120],
      ["b", 140],
      ["c", 100],
    ]),
    targetDurationSec: 100,
    transitionCandidatesById: new Map(threeTrackCandidates),
  },
);
assert.equal(renderableFallback?.transitions[0].toEntrySec, 56);
assert.equal(renderableFallback?.transitions[1].fromExitSec, 60);
const reroutedFallback = buildDeterministicArrangementFallback(
  threeTrackDesign,
  { ...threeTrackBrief, recommendedOrderIds: ["b", "a", "c"] },
  {
    trackIds: new Set(["a", "b", "c"]),
    sectionsById: new Map([
      ["a-1", { trackId: "a", startSec: 0, endSec: 90 }],
      ["b-in", { trackId: "b", startSec: 50, endSec: 70 }],
      ["b-out", { trackId: "b", startSec: 50, endSec: 70 }],
      ["c-1", { trackId: "c", startSec: 10, endSec: 60 }],
    ]),
    durationsByTrackId: new Map([["a", 120], ["b", 140], ["c", 100]]),
    targetDurationSec: 100,
    transitionCandidatesById: new Map(threeTrackCandidates),
  },
);
assert.deepEqual(
  reroutedFallback?.orderedTrackIds,
  ["a", "b", "c"],
  "fallback must find a connected order containing every selected track",
);

const longExitCandidates = Array.from({ length: 13 }, (_, index) => ({
  ...design.transitionMatrixSummary[0],
  fromTrackId: "a",
  fromSectionId: "a-long",
  toTrackId: "b",
  toSectionId: "b-long",
  fromExitSec: 157 - index,
  toEntrySec: 0,
  score: 1 - index / 100,
}));
const shortBalancedCandidate = {
  ...longExitCandidates[0],
  fromExitSec: 120,
  score: 0.1,
};
const balancedExitCandidate = {
  ...design.transitionMatrixSummary[0],
  fromTrackId: "b",
  fromSectionId: "b-long",
  toTrackId: "c",
  toSectionId: "c-long",
  fromExitSec: 100,
  toEntrySec: 0,
  score: 0.9,
};
const balanceFallbackDesign: MedleyDesignPayload = {
  ...design,
  tracks: [
    { ...design.tracks[0], trackId: "a", durationSec: 200 },
    { ...design.tracks[1], trackId: "b", durationSec: 140 },
    { ...design.tracks[1], trackId: "c", durationSec: 60 },
  ],
  sections: [
    { ...design.sections[0], sectionId: "a-long", trackId: "a", startSec: 0, endSec: 200 },
    { ...design.sections[1], sectionId: "b-long", trackId: "b", startSec: 0, endSec: 140 },
    { ...design.sections[1], sectionId: "c-long", trackId: "c", startSec: 0, endSec: 60 },
  ],
  transitionMatrixSummary: [
    ...longExitCandidates,
    shortBalancedCandidate,
    balancedExitCandidate,
  ],
};
const balanceFallback = buildDeterministicArrangementFallback(
  balanceFallbackDesign,
  {
    ...projectBrief,
    targetDurationSec: 240,
    recommendedOrderIds: ["a", "b", "c"],
  },
  {
    trackIds: new Set(["a", "b", "c"]),
    sectionsById: new Map([
      ["a-long", { trackId: "a", startSec: 0, endSec: 200 }],
      ["b-long", { trackId: "b", startSec: 0, endSec: 140 }],
      ["c-long", { trackId: "c", startSec: 0, endSec: 60 }],
    ]),
    durationsByTrackId: new Map([["a", 200], ["b", 140], ["c", 60]]),
    targetDurationSec: 240,
    transitionCandidatesById: new Map(
      balanceFallbackDesign.transitionMatrixSummary.map((candidate) => [
        createTransitionCandidateAuthority(candidate),
        candidate,
      ] as const),
    ),
  },
);
assert.equal(
  balanceFallback?.transitions[0].fromExitSec,
  120,
  "fallback must consider the shorter valid candidate even when it ranks below the top 12",
);

// Regression for an eight-track, seven-minute arrangement where the valid
// timeline depends on lower-ranked choices on several different edges. The
// former proportional beam pruning discarded this combination after the
// Cartesian product crossed 512 variants.
const durationSearchTrackIds = Array.from(
  { length: 8 },
  (_, index) => `duration-track-${index + 1}`,
);
const durationSearchTimings = [
  [[432.5, 66.2, 0.832], [108.1, 66.2, 0.831], [147.7, 66.2, 0.825], [147.7, 108.6, 0.824], [432.5, 235.1, 0.79]],
  [[267.1, 0, 0.84], [267.1, 226.1, 0.831], [267.1, 141.3, 0.828], [267.1, 87.8, 0.827], [267.1, 66.4, 0.822]],
  [[256.9, 0, 0.766], [256.9, 283.7, 0.764], [30.8, 0, 0.741], [256.9, 163.9, 0.741], [256.9, 83.3, 0.733]],
  [[322.3, 0, 0.756], [322.3, 83.1, 0.71], [38.7, 0, 0.692], [38.7, 83.1, 0.685], [128.1, 0, 0.684]],
  [[216.7, 0, 0.786], [216.7, 47.4, 0.758], [216.7, 200.2, 0.754], [26, 0, 0.735], [26, 200.2, 0.713]],
  [[227.5, 0, 0.723], [27.3, 161.2, 0.664], [227.5, 161.2, 0.652], [227.5, 127.6, 0.645], [227.5, 95.7, 0.642]],
  [[201.5, 0, 0.828], [201.5, 135.2, 0.802], [122.6, 0, 0.777], [152.8, 0, 0.774], [55.4, 0, 0.772]],
] as const;
const durationSearchDesign: MedleyDesignPayload = {
  ...design,
  tracks: durationSearchTrackIds.map((trackId, index) => ({
    ...design.tracks[0],
    trackId,
    filename: `${trackId}.mp3`,
    durationSec: 500,
    confidence: 0.9 - index / 100,
  })),
  sections: durationSearchTrackIds.map((trackId) => ({
    ...design.sections[0],
    sectionId: `${trackId}-section`,
    trackId,
    startSec: 0,
    endSec: 500,
    durationSec: 500,
  })),
  transitionMatrixSummary: durationSearchTimings.flatMap((timings, edgeIndex) =>
    timings.map(([fromExitSec, toEntrySec, score]) => ({
      ...design.transitionMatrixSummary[0],
      fromTrackId: durationSearchTrackIds[edgeIndex],
      fromSectionId: `${durationSearchTrackIds[edgeIndex]}-section`,
      toTrackId: durationSearchTrackIds[edgeIndex + 1],
      toSectionId: `${durationSearchTrackIds[edgeIndex + 1]}-section`,
      fromExitSec,
      toEntrySec,
      score,
    })),
  ),
  recommendedStrategies: [],
};
const durationSearchBrief: ProjectBrief = {
  ...projectBrief,
  projectId: "duration-search",
  targetDurationSec: 420,
  recommendedOrderIds: durationSearchTrackIds,
  trackSummaries: durationSearchTrackIds.map((trackId) => ({
    ...projectBrief.trackSummaries[0],
    trackId,
    filename: `${trackId}.mp3`,
    durationSec: 500,
    recommendedSectionIds: [`${trackId}-section`],
  })),
};
const durationSearchOptions = buildValidatedArrangementOptions(
  durationSearchDesign,
  durationSearchBrief,
  {
    trackIds: new Set(durationSearchTrackIds),
    sectionsById: new Map(
      durationSearchTrackIds.map((trackId) => [
        `${trackId}-section`,
        { trackId, startSec: 0, endSec: 500 },
      ]),
    ),
    durationsByTrackId: new Map(
      durationSearchTrackIds.map((trackId) => [trackId, 500]),
    ),
    targetDurationSec: 420,
    transitionCandidatesById: new Map(
      durationSearchDesign.transitionMatrixSummary.map((candidate) => [
        createTransitionCandidateAuthority(candidate),
        candidate,
      ]),
    ),
  },
);
assert.ok(durationSearchOptions.length > 0);
assert.ok(
  Math.abs(durationSearchOptions[0].estimatedDurationSec - 420) <= 42,
  "target-aware search must retain a complete timeline inside the ten-percent duration tolerance",
);
const adaptedTargetSec = resolveAchievableTargetDurationSec(design, 600, sessionId);
assert.equal(
  adaptedTargetSec,
  106,
  "when requested target duration (600s) exceeds the physical ceiling of the selected tracks, resolveAchievableTargetDurationSec must clamp to the closest valid arrangement duration",
);

function resumeCheckpoint(): AutomaticWorkflowCheckpoint {
  return {
    schemaVersion: 3,
    workflowVersion: 4,
    sessionId,
    workflowMode: "automatic",
    stage: "production",
    activeRole: null,
    activeModel: null,
    activeRequestSequence: 1,
    attemptedModels: [],
    repairCount: 0,
    correctionCount: 0,
    projectBrief,
    arrangementPlan,
    executionReport: null,
    currentCandidate: null,
    qualityReview: null,
    savedAt: new Date(0).toISOString(),
  };
}

const originalFetch = globalThis.fetch;
const fetchCalls: string[] = [];
globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
  fetchCalls.push(String(url));
  const signal = init?.signal;
  if (signal?.aborted)
    throw signal.reason ?? new DOMException("Aborted", "AbortError");
  if (
    String(url) === "/api/session/project-brief" ||
    String(url) === "/api/session/design-plan"
  ) {
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  }
  throw new Error(`Unexpected fetch: ${String(url)}`);
}) as typeof fetch;

const artifactDir = fs.mkdtempSync(
  path.join(os.tmpdir(), "ai-medley-artifact-"),
);
const completedArtifact = path.join(artifactDir, "completed.mp3");
fs.writeFileSync(completedArtifact, "completed");

const stages: string[] = [];
await assert.rejects(
  runAutomaticSpecialistWorkflow({
    sessionId,
    config: DEFAULT_CONFIG,
    library: [],
    design,
    signal: new AbortController().signal,
    requestSequence: 11,
    resume: resumeCheckpoint(),
    onLog: () => {},
    onStage: (stage) => stages.push(stage),
    onCheckpoint: async (checkpoint) => {
      if (checkpoint.stage === "production") {
        throw new Error("disk unavailable");
      }
    },
    onMetrics: () => {},
  }),
  /Checkpoint persistence failure: disk unavailable/,
);
assert.equal(stages.includes("production"), false);
assert.equal(fetchCalls.includes("/api/apply-transition"), false);
assert.equal(fs.existsSync(completedArtifact), true);

await assert.rejects(
  runAutomaticSpecialistWorkflow({
    sessionId,
    config: DEFAULT_CONFIG,
    library: [],
    design,
    signal: new AbortController().signal,
    requestSequence: 12,
    resume: resumeCheckpoint(),
    onLog: () => {},
    onStage: () => {},
    onCheckpoint: async (checkpoint) => {
      if (checkpoint.stage === "production") {
        throw new DOMException("Canceled", "AbortError");
      }
    },
    onMetrics: () => {},
  }),
  (error: any) =>
    error?.name === "AbortError" &&
    !/Checkpoint persistence/.test(error.message),
);

assert.deepEqual(
  normalizeRenderFailureFeedback(
    {
      error: "render failed",
      note: "candidate was not created",
      details: "ffmpeg exited 1",
      logFiles: {
        error: "render-error.json",
        graph: "filtergraph.txt",
        command: "command.txt",
        stderr: "stderr.log",
      },
      renderPath: "pure-clean-mvp-failed",
    },
    new Error("request failed"),
  ),
  [
    "error: render failed",
    "note: candidate was not created",
    "details: ffmpeg exited 1",
    "logFiles.error: render-error.json",
    "logFiles.graph: filtergraph.txt",
    "logFiles.command: command.txt",
    "logFiles.stderr: stderr.log",
    "renderPath: pure-clean-mvp-failed",
  ],
);

const originalWindow = (globalThis as any).window;
(globalThis as any).window = {
  setTimeout,
  clearTimeout,
  location: { origin: "http://localhost" },
};

const directLocalBrief = buildDeterministicProjectBrief(design, sessionId, 106, {
  trackIds: new Set(["a", "b"]),
  sectionsById: new Map([
    ["a-1", { trackId: "a", startSec: 0, endSec: 90 }],
    ["b-1", { trackId: "b", startSec: 10, endSec: 60 }],
  ]),
  durationsByTrackId: new Map([
    ["a", 120],
    ["b", 140],
  ]),
  targetDurationSec: 106,
  factsByTrackId: new Map([
    ["a", { trackId: "a", filename: "a.mp3", durationSec: 120, tempoEstimate: 120, keyEstimate: null, confidence: 0.9 }],
    ["b", { trackId: "b", filename: "b.mp3", durationSec: 140, tempoEstimate: 124, keyEstimate: null, confidence: 0.9 }],
  ]),
});
assert.equal(directLocalBrief?.recommendedOrderIds.join(","), "a,b");
assert.equal(directLocalBrief?.trackSummaries.length, 2);

let contextBriefBody = "";
let contextProviderCalls = 0;
globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
  const target = String(url);
  if (target === "/api/provider/openrouter") {
    contextProviderCalls++;
    return new Response(
      JSON.stringify({ choices: [{ message: { role: "assistant", content: "plain text" } }] }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }
  if (target === "/api/session/project-brief") {
    contextBriefBody = String(init?.body ?? "");
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  }
  throw new Error(`Unexpected context fallback fetch: ${target}`);
}) as typeof fetch;

await assert.rejects(
  runAutomaticSpecialistWorkflow({
    sessionId,
    config: { ...DEFAULT_CONFIG, geminiApiKey: SERVER_MANAGED_API_KEY },
    library: [],
    design,
    signal: new AbortController().signal,
    requestSequence: 16,
    onLog: () => {},
    onStage: () => {},
    onCheckpoint: async (checkpoint) => {
      if (checkpoint.stage === "arrangement")
        throw new DOMException("Test complete", "AbortError");
    },
    onMetrics: () => {},
  }),
  (error: any) => error?.name === "AbortError",
);
assert.equal(
  contextProviderCalls,
  0,
  "automatic v4 must not make a context-brief provider request",
);
const postedLocalBrief = JSON.parse(contextBriefBody).brief as ProjectBrief;
assert.equal(postedLocalBrief.summary, "Locally generated project brief from analyzed selected tracks.");
assert.equal(postedLocalBrief.trackSummaries.length, 2);

const fallbackCheckpoint: AutomaticWorkflowCheckpoint = {
  ...resumeCheckpoint(),
  stage: "arrangement",
  arrangementPlan: null,
};
let fallbackPlanBody = "";
let fallbackProviderCalls = 0;
globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
  const target = String(url);
  if (target === "/api/session/project-brief")
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  if (target === "/api/provider/openrouter") {
    fallbackProviderCalls++;
    return new Response(JSON.stringify({ error: "gateway timed out" }), {
      status: 504,
      headers: { "Content-Type": "application/json" },
    });
  }
  if (target === "/api/session/design-plan") {
    fallbackPlanBody = String(init?.body ?? "");
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  }
  throw new Error(`Unexpected fallback fetch: ${target}`);
}) as typeof fetch;

await assert.rejects(
  runAutomaticSpecialistWorkflow({
    sessionId,
    config: {
      ...DEFAULT_CONFIG,
      openrouterApiKey: SERVER_MANAGED_API_KEY,
    },
    library: [],
    design,
    signal: new AbortController().signal,
    requestSequence: 13,
    resume: fallbackCheckpoint,
    onLog: () => {},
    onStage: () => {},
    onCheckpoint: async (checkpoint) => {
      if (checkpoint.stage === "production")
        throw new DOMException("Test complete", "AbortError");
    },
    onMetrics: () => {},
  }),
  (error: any) =>
    /OpenRouter could not produce a valid arrangement/.test(error?.message || ""),
);
assert.ok(fallbackProviderCalls > 0);
assert.equal(
  fallbackPlanBody,
  "",
  "provider failure must stop before posting or rendering a local fallback arrangement",
);

let directGeminiAttempts = 0;
let openRouterFallbackAttempts = 0;
let openRouterFallbackPlanBody = "";
globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
  const target = String(url);
  if (target === "/api/session/project-brief")
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  if (target === "/api/provider/openrouter") {
    openRouterFallbackAttempts++;
    return new Response(
      JSON.stringify({
        choices: [{
          message: {
            role: "assistant",
            content: "",
            tool_calls: [{
              id: "openrouter-arrangement",
              type: "function",
              function: {
                name: "set_design_plan",
                arguments: JSON.stringify(localFallback),
              },
            }],
          },
        }],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }
  if (target === "/api/session/design-plan") {
    openRouterFallbackPlanBody = String(init?.body ?? "");
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  }
  throw new Error(`Unexpected OpenRouter fallback fetch: ${target}`);
}) as typeof fetch;

await assert.rejects(
  runAutomaticSpecialistWorkflow({
    sessionId,
    config: {
      ...DEFAULT_CONFIG,
      openrouterApiKey: SERVER_MANAGED_API_KEY,
      automaticOpenRouterFallbackModel: "test/openrouter-fallback",
    },
    library: [],
    design,
    signal: new AbortController().signal,
    requestSequence: 131,
    resume: fallbackCheckpoint,
    onLog: () => {},
    onStage: () => {},
    onCheckpoint: async (checkpoint) => {
      if (checkpoint.stage === "production")
        throw new DOMException("Test complete", "AbortError");
    },
    onMetrics: () => {},
  }),
  (error: any) => error?.name === "AbortError",
);
assert.equal(directGeminiAttempts, 0, "Automatic mode must never call Gemini Direct");
assert.equal(
  openRouterFallbackAttempts,
  1,
  "Automatic mode must use the configured OpenRouter model directly",
);
assert.equal(
  (JSON.parse(openRouterFallbackPlanBody).plan as ArrangementPlan).strategy,
  "Local target-matched fallback",
);

const invalidResumedCheckpoint: AutomaticWorkflowCheckpoint = {
  ...resumeCheckpoint(),
  arrangementPlan: {
    ...arrangementPlan,
    transitions: [
      { ...arrangementPlan.transitions[0], fromExitSec: 20 },
    ],
  },
};
const providerCallsBeforeResumeRecovery = openRouterFallbackAttempts;
await assert.rejects(
  runAutomaticSpecialistWorkflow({
    sessionId,
    config: {
      ...DEFAULT_CONFIG,
      geminiApiKey: SERVER_MANAGED_API_KEY,
    },
    library: [],
    design,
    signal: new AbortController().signal,
    requestSequence: 14,
    resume: invalidResumedCheckpoint,
    onLog: () => {},
    onStage: () => {},
    onCheckpoint: async (checkpoint) => {
      if (checkpoint.stage === "production")
        throw new DOMException("Test complete", "AbortError");
    },
    onMetrics: () => {},
  }),
  (error: any) => /saved arrangement is no longer valid/i.test(error?.message || ""),
);
assert.equal(
  openRouterFallbackAttempts,
  providerCallsBeforeResumeRecovery,
  "an invalid saved arrangement must stop before calling a provider or rendering",
);

const abortedArrangementController = new AbortController();
let abortFallbackPlanPosted = false;
globalThis.fetch = (async (url: RequestInfo | URL) => {
  const target = String(url);
  if (target === "/api/session/project-brief")
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  if (target === "/api/provider/openrouter") {
    abortedArrangementController.abort(new DOMException("Canceled", "AbortError"));
    throw abortedArrangementController.signal.reason;
  }
  if (target === "/api/session/design-plan") abortFallbackPlanPosted = true;
  throw new Error(`Unexpected abort fetch: ${target}`);
}) as typeof fetch;

await assert.rejects(
  runAutomaticSpecialistWorkflow({
    sessionId,
    config: {
      ...DEFAULT_CONFIG,
      openrouterApiKey: SERVER_MANAGED_API_KEY,
    },
    library: [],
    design,
    signal: abortedArrangementController.signal,
    requestSequence: 15,
    resume: fallbackCheckpoint,
    onLog: () => {},
    onStage: () => {},
    onCheckpoint: async () => {},
    onMetrics: () => {},
  }),
  (error: any) => error?.name === "AbortError",
);
assert.equal(abortFallbackPlanPosted, false);

const recoveryController = new AbortController();
const recoveryLogs: string[] = [];
const recoveryCheckpoints: AutomaticWorkflowCheckpoint[] = [];
let providerCall = 0;
let renderCallCount = 0;
let correctionRequestBody = "";

function openRouterToolCall(id: string, name: string, args: unknown) {
  return new Response(
    JSON.stringify({
      choices: [
        {
          message: {
            role: "assistant",
            content: "",
            tool_calls: [
              {
                id,
                type: "function",
                function: { name, arguments: JSON.stringify(args) },
              },
            ],
          },
        },
      ],
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

function openRouterJsonArtifact(args: unknown) {
  return new Response(
    JSON.stringify({
      choices: [{
        message: {
          role: "assistant",
          // Some OpenRouter models return a complete JSON artifact in content
          // despite a forced tool choice. The Automatic workflow must accept
          // it only after its normal strict schema and authority checks.
          content: JSON.stringify(args),
        },
      }],
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
  const target = String(url);
  if (target === "/api/session/project-brief" || target === "/api/session/design-plan") {
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  }
  if (target === "/api/provider/gemini") {
    providerCall++;
    if (providerCall === 1) {
      return openRouterToolCall("transition-call", "apply_musical_transition", {
        transitionId: "t1",
        fromTrackId: "a",
        fromSectionId: "a-1",
        toTrackId: "b",
        toSectionId: "b-1",
        style: "smooth_blend",
        duration: 5,
        beatAlign: true,
        notes: "",
      });
    }
    if (providerCall === 2) {
      return openRouterToolCall("report-call", "submit_execution_report", {
        schemaVersion: 1,
        executionVersion: 1,
        arrangementVersion: 1,
        attemptedTransitions: [
          {
            ...arrangementPlan.transitions[0],
            success: true,
            actualFromExitSec: 80,
            actualToEntrySec: 10,
            previewPath: "transition.mp3",
            error: null,
          },
        ],
        technicalWarnings: [],
        unresolvedFailures: [],
        completedAt: new Date().toISOString(),
      });
    }
    correctionRequestBody = String(init?.body ?? "");
    recoveryController.abort(new DOMException("Test complete", "AbortError"));
    throw recoveryController.signal.reason;
  }
  if (target === "/api/apply-transition") {
    return new Response(
      JSON.stringify({
        success: true,
        previewPath: "transition.mp3",
        actualFromExitSec: 80,
        actualToEntrySec: 10,
        styleUsed: "smooth_blend",
        durationUsed: 5,
      }),
      { status: 200 },
    );
  }
  if (target === "/api/session/execution-report") {
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  }
  if (target === "/api/render-review-candidate") {
    renderCallCount++;
    return new Response(
      JSON.stringify({
        success: false,
        error: "FFmpeg render exploded",
        note: "Existing candidates were preserved",
        details: "filter graph rejected",
        logFiles: {
          error: "render-error.json",
          graph: "filtergraph.txt",
          command: "command.txt",
          stderr: "stderr.log",
        },
        renderPath: "pure-clean-mvp-failed",
      }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }
  throw new Error(`Unexpected recovery fetch: ${target}`);
}) as typeof fetch;

await assert.rejects(
  runAutomaticSpecialistWorkflow({
    sessionId,
    config: {
      ...DEFAULT_CONFIG,
      geminiApiKey: SERVER_MANAGED_API_KEY,
    },
    library: [],
    design,
    signal: recoveryController.signal,
    requestSequence: 13,
    resume: resumeCheckpoint(),
    onLog: (message) => recoveryLogs.push(message),
    onStage: () => {},
    onCheckpoint: async (checkpoint) => {
      recoveryCheckpoints.push(structuredClone(checkpoint));
    },
    onMetrics: () => {},
  }),
  (error: any) => /Candidate render failed without an automatic rerender/.test(error?.message || ""),
);
assert.equal(renderCallCount, 1);
assert.equal(providerCall, 0, "production corrections must not call a provider");
assert.equal(
  correctionRequestBody,
  "",
  "a failed unchanged render must not generate a production correction request",
);

// This is the complete Automatic-mode contract test. It models the provider
// failure the app has seen in practice (Gemini returns no required tool call),
// exercises the configured OpenRouter fallback, and then carries the exact
// browser workflow through transition execution, candidate registration,
// Gemini audio approval, manifest selection, and final promotion. Any request
// not listed below fails the test, so it cannot accidentally contact a real
// provider while this test runs.
const fullWorkflowSessionId = "automatic-full-workflow";
const fullWorkflowDesign: MedleyDesignPayload = {
  ...design,
  userConstraints: { targetDurationMinutes: 1.75 },
};
const fullWorkflowPlan = ArrangementPlanSchema.parse({
  ...arrangementPlan,
  projectId: fullWorkflowSessionId,
  strategy: "Mocked fallback plan",
});
const fullWorkflowAlternativePlan = ArrangementPlanSchema.parse({
  ...fullWorkflowPlan,
  arrangementVersion: 2,
  strategy: "Mocked comparison option",
  transitions: fullWorkflowPlan.transitions.map((transition) => ({
    ...transition,
    style: "beat_aligned",
    duration: 4.5,
  })),
});
const fullWorkflowCandidate = {
  candidateId: "candidate-full-workflow",
  candidateVersion: 1,
  parentCandidateId: null,
  arrangementVersion: fullWorkflowPlan.arrangementVersion,
  executionVersion: 1,
  resolvedTransitions: fullWorkflowPlan.transitions.map((transition) => ({
    ...transition,
    actualFromExitSec: transition.fromExitSec,
    actualToEntrySec: transition.toEntrySec,
    durationUsed: transition.duration,
    outputPath: "workdir/automatic-full-workflow/transition-t1.mp3",
    executionVersion: 1,
  })),
  outputPath: "workdir/automatic-full-workflow/candidate-1.mp3",
  debugPaths: [],
  previewPaths: ["workdir/automatic-full-workflow/transition-t1.mp3"],
  sizeBytes: 12_345,
  sha256: "a".repeat(64),
  durationSec: 105,
  technicallyValid: true,
  metrics: {
    emotionalArc: 88,
    transitionSmoothness: 91,
    performerIdentity: 87,
    overallScore: 89,
  },
  reviewStatus: "pending" as const,
  warnings: [],
  createdAt: new Date(0).toISOString(),
};
const fullWorkflowReview = {
  schemaVersion: 1,
  reviewSource: "openrouter_audio" as const,
  reviewModel: "google/gemini-3.1-pro-preview",
  candidateId: fullWorkflowCandidate.candidateId,
  candidateVersion: fullWorkflowCandidate.candidateVersion,
  arrangementVersion: fullWorkflowCandidate.arrangementVersion,
  approved: true,
  emotionalArc: 88,
  transitionSmoothness: 91,
  performerIdentity: 87,
  overallScore: 89,
  blockingIssues: [],
  corrections: [],
  warnings: [],
  reviewedAt: new Date(0).toISOString(),
};
const fullWorkflowAlternativeCandidate = {
  ...fullWorkflowCandidate,
  candidateId: "candidate-full-workflow-alternative",
  candidateVersion: 2,
  parentCandidateId: fullWorkflowCandidate.candidateId,
  arrangementVersion: fullWorkflowAlternativePlan.arrangementVersion,
  executionVersion: 2,
  resolvedTransitions: fullWorkflowAlternativePlan.transitions.map((transition) => ({
    ...transition,
    actualFromExitSec: transition.fromExitSec,
    actualToEntrySec: transition.toEntrySec,
    durationUsed: transition.duration,
    outputPath: "workdir/automatic-full-workflow/transition-t1-option-2.mp3",
    executionVersion: 2,
  })),
  outputPath: "workdir/automatic-full-workflow/candidate-2.mp3",
  previewPaths: ["workdir/automatic-full-workflow/transition-t1-option-2.mp3"],
  sha256: "b".repeat(64),
};
const fullWorkflowAlternativeReview = {
  ...fullWorkflowReview,
  candidateId: fullWorkflowAlternativeCandidate.candidateId,
  candidateVersion: fullWorkflowAlternativeCandidate.candidateVersion,
  arrangementVersion: fullWorkflowAlternativeCandidate.arrangementVersion,
};
const fullWorkflowStages: string[] = [];
const fullWorkflowCheckpoints: AutomaticWorkflowCheckpoint[] = [];
const fullWorkflowRequests: string[] = [];
let fullWorkflowGeminiRequests = 0;
let fullWorkflowOpenRouterRequests = 0;
let fullWorkflowTransitionRequests = 0;
let fullWorkflowRenderRequests = 0;
let fullWorkflowAudioReviewRequests = 0;

globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
  const target = String(url);
  fullWorkflowRequests.push(target);
  if (target === "/api/session/project-brief") {
    const body = JSON.parse(String(init?.body ?? ""));
    assert.equal(body.sessionId, fullWorkflowSessionId);
    assert.deepEqual(
      body.brief.trackSummaries.map((track: ProjectBrief["trackSummaries"][number]) => track.trackId),
      ["a", "b"],
      "the automatic plan must contain only the selected tracks",
    );
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  }
  if (target === "/api/provider/gemini") {
    fullWorkflowGeminiRequests++;
    const body = JSON.parse(String(init?.body ?? ""));
    assert.deepEqual(body.config.toolConfig, {
      functionCallingConfig: {
        mode: "ANY",
        allowedFunctionNames: ["set_design_plan"],
      },
    });
    // This is a valid Gemini proxy envelope with the actual failure mode:
    // a response was returned, but it did not contain the required tool call.
    return new Response(JSON.stringify({ functionCalls: [] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }
  if (target === "/api/provider/openrouter") {
    fullWorkflowOpenRouterRequests++;
    const body = JSON.parse(String(init?.body ?? ""));
    if (fullWorkflowOpenRouterRequests === 1) {
      assert.equal(body.tool_choice, "required");
      assert.equal("parallel_tool_calls" in body, false);
      assert.equal("provider" in body, false);
      return new Response(JSON.stringify({
        error: { message: "Provider returned error" },
      }), { status: 400, headers: { "Content-Type": "application/json" } });
    }
    if (fullWorkflowOpenRouterRequests === 2) {
      assert.deepEqual(body.response_format, {
        type: "json_schema",
        json_schema: {
          name: "set_design_plan",
          strict: true,
          schema: body.response_format.json_schema.schema,
        },
      });
      assert.deepEqual(body.provider, { require_parameters: true });
      assert.deepEqual(body.plugins, [{ id: "response-healing" }]);
      assert.equal("tools" in body, false);
      assert.equal("tool_choice" in body, false);
      return openRouterJsonArtifact(fullWorkflowPlan);
    }
    assert.equal(body.tool_choice, "required");
    assert.equal("parallel_tool_calls" in body, false);
    assert.equal("provider" in body, false);
    return openRouterToolCall(
      "openrouter-arrangement-comparison",
      "set_design_plan",
      fullWorkflowAlternativePlan,
    );
  }
  if (target === "/api/session/design-plan") {
    const body = JSON.parse(String(init?.body ?? ""));
    const parsedPlan = ArrangementPlanSchema.parse(body.plan);
    assert.equal(body.sessionId, fullWorkflowSessionId);
    assert.deepEqual(parsedPlan.orderedTrackIds, ["a", "b"]);
    assert.equal(
      parsedPlan.transitions[0].transitionCandidateId,
      createTransitionCandidateAuthority(design.transitionMatrixSummary[0]),
      "the fallback plan must be tied to a locally measured transition candidate",
    );
    if (parsedPlan.arrangementVersion === 2) {
      assert.equal(parsedPlan.transitions[0].style, "beat_aligned");
      assert.equal(parsedPlan.transitions[0].duration, 4.5);
    }
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  }
  if (target === "/api/apply-transition") {
    fullWorkflowTransitionRequests++;
    const body = JSON.parse(String(init?.body ?? ""));
    assert.equal(body.sessionId, fullWorkflowSessionId);
    assert.equal(body.transitionId, "t1");
    assert.equal(init?.headers && new Headers(init.headers).get("Idempotency-Key"),
      `${fullWorkflowSessionId}:transition:${body.executionVersion}:t1`);
    return new Response(JSON.stringify({
      success: true,
      outputPath: fullWorkflowCandidate.previewPaths[0],
      actualFromExitSec: 80,
      actualToEntrySec: 10,
      durationUsed: 5,
    }), { status: 200 });
  }
  if (target === "/api/session/execution-report") {
    const body = JSON.parse(String(init?.body ?? ""));
    assert.equal(body.report.attemptedTransitions.length, 1);
    assert.equal(body.report.attemptedTransitions[0].success, true);
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  }
  if (target === "/api/render-review-candidate") {
    fullWorkflowRenderRequests++;
    const body = JSON.parse(String(init?.body ?? ""));
    assert.equal(body.sessionId, fullWorkflowSessionId);
    if (body.executionVersion === 1 && fullWorkflowRenderRequests === 1) {
      return new Response(JSON.stringify({
        success: false,
        registrationPending: true,
        error: "Candidate MP3 was rendered but manifest registration is temporarily unavailable",
      }), { status: 503 });
    }
    const candidate = body.executionVersion === 1
      ? fullWorkflowCandidate
      : fullWorkflowAlternativeCandidate;
    return new Response(JSON.stringify({
      success: true,
      candidate,
      quality: { note: "Mock technical quality pass" },
      resolvedTransitions: candidate.resolvedTransitions,
    }), { status: 200 });
  }
  if (target === "/api/session/audio-review") {
    fullWorkflowAudioReviewRequests++;
    const body = JSON.parse(String(init?.body ?? ""));
    assert.equal(body.sessionId, fullWorkflowSessionId);
    assert.equal(body.mode, "whole_mix");
    const review = body.candidateId === fullWorkflowCandidate.candidateId
      ? fullWorkflowReview
      : fullWorkflowAlternativeReview;
    return new Response(JSON.stringify({
      success: true,
      model: "google/gemini-3.1-pro-preview",
      review,
    }), { status: 200 });
  }
  if (target === "/api/session/quality-review") {
    const body = JSON.parse(String(init?.body ?? ""));
    assert.ok(
      body.review.candidateId === fullWorkflowCandidate.candidateId ||
        body.review.candidateId === fullWorkflowAlternativeCandidate.candidateId,
    );
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  }
  if (target === "/api/session/prepare-comparison-option") {
    const body = JSON.parse(String(init?.body ?? ""));
    assert.equal(body.sessionId, fullWorkflowSessionId);
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  }
  if (target === "/api/session/manual-review-required") {
    const body = JSON.parse(String(init?.body ?? ""));
    assert.equal(body.sessionId, fullWorkflowSessionId);
    assert.match(body.reason, /no final MP3 was created automatically/i);
    return new Response(JSON.stringify({ success: true, alreadyRequired: true }), { status: 200 });
  }
  throw new Error(`Unexpected full workflow fetch: ${target}`);
}) as typeof fetch;

const fullWorkflowResult = await runAutomaticSpecialistWorkflow({
  sessionId: fullWorkflowSessionId,
  config: {
    ...DEFAULT_CONFIG,
    geminiApiKey: SERVER_MANAGED_API_KEY,
    openrouterApiKey: SERVER_MANAGED_API_KEY,
    automaticOpenRouterFallbackModel: "test/openrouter-fallback",
  },
  library: [
    { id: "a", originalName: "a.mp3", filename: "a.mp3", path: "library/audio/a.mp3", size: 1, mimeType: "audio/mpeg" },
    { id: "b", originalName: "b.mp3", filename: "b.mp3", path: "library/audio/b.mp3", size: 1, mimeType: "audio/mpeg" },
  ],
  design: fullWorkflowDesign,
  signal: new AbortController().signal,
  requestSequence: 99,
  onLog: () => {},
  onStage: (stage) => fullWorkflowStages.push(stage),
  onCheckpoint: async (checkpoint) => {
    fullWorkflowCheckpoints.push(structuredClone(checkpoint));
  },
  onMetrics: () => {},
});

assert.equal(fullWorkflowResult.manualReviewRequired, true);
assert.equal(fullWorkflowResult.candidateId, null);
assert.equal(fullWorkflowResult.outputPath, null);
assert.equal(fullWorkflowGeminiRequests, 0, "Automatic mode must never call Gemini Direct");
assert.equal(fullWorkflowOpenRouterRequests, 3, "a missing tool call must get one strict JSON-schema retry before the comparison arrangement");
assert.equal(fullWorkflowTransitionRequests, 2);
assert.equal(fullWorkflowRenderRequests, 3, "a pending manifest registration must be retried once without rerendering");
assert.equal(fullWorkflowAudioReviewRequests, 2, "each comparison draft receives one whole-mix review");
assert.equal(fullWorkflowRequests.includes("/api/provider/openrouter"), true);
assert.equal(fullWorkflowStages.at(-1), "manual_review_required");
assert.equal(fullWorkflowCheckpoints.at(-1)?.stage, "manual_review_required");

// Regression: a failed AI listening pass must not make a technically valid
// Draft 1 the only choice. The comparison arrangement remains an OpenRouter
// decision, Draft 2 keeps Draft 1 as its parent, and a second listening failure
// stops in Candidate Review only after both candidates have been preserved.
const audioFailureBrief: ProjectBrief = {
  ...projectBrief,
  projectId: fullWorkflowSessionId,
};
const audioFailureExecutionReport = {
  schemaVersion: 1 as const,
  executionVersion: 1,
  arrangementVersion: fullWorkflowPlan.arrangementVersion,
  attemptedTransitions: fullWorkflowPlan.transitions.map((transition) => ({
    ...transition,
    success: true,
    actualFromExitSec: transition.fromExitSec,
    actualToEntrySec: transition.toEntrySec,
    previewPath: fullWorkflowCandidate.previewPaths[0],
    error: null,
  })),
  technicalWarnings: [],
  unresolvedFailures: [],
  completedAt: new Date(0).toISOString(),
};
const audioFailureCheckpoints: AutomaticWorkflowCheckpoint[] = [];
const audioFailureReviewedCandidates: string[] = [];
const audioFailurePreservedCandidates = [fullWorkflowCandidate.candidateId];
let audioFailureComparisonRequests = 0;
let audioFailureRenderRequests = 0;
let audioFailureManualReviewRequests = 0;
let audioFailureManualReviewReason = "";

globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
  const target = String(url);
  if (
    target === "/api/session/project-brief" ||
    target === "/api/session/design-plan"
  ) {
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  }
  if (target === "/api/session/audio-review") {
    const body = JSON.parse(String(init?.body ?? ""));
    audioFailureReviewedCandidates.push(body.candidateId);
    return new Response(
      JSON.stringify({ error: "Mock OpenRouter audio input unavailable" }),
      { status: 400, headers: { "Content-Type": "application/json" } },
    );
  }
  if (target === "/api/provider/openrouter") {
    audioFailureComparisonRequests++;
    return openRouterToolCall(
      "openrouter-arrangement-after-audio-failure",
      "set_design_plan",
      fullWorkflowAlternativePlan,
    );
  }
  if (target === "/api/session/prepare-comparison-option") {
    assert.equal(
      new Headers(init?.headers).get("Idempotency-Key"),
      `${fullWorkflowSessionId}:comparison-option:2`,
    );
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  }
  if (target === "/api/apply-transition") {
    return new Response(JSON.stringify({
      success: true,
      outputPath: fullWorkflowAlternativeCandidate.previewPaths[0],
      actualFromExitSec: 80,
      actualToEntrySec: 10,
      durationUsed: 4.5,
    }), { status: 200 });
  }
  if (target === "/api/session/execution-report") {
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  }
  if (target === "/api/render-review-candidate") {
    audioFailureRenderRequests++;
    const body = JSON.parse(String(init?.body ?? ""));
    assert.equal(body.parentCandidateId, fullWorkflowCandidate.candidateId);
    assert.equal(body.executionVersion, 2);
    assert.equal(
      new Headers(init?.headers).get("Idempotency-Key"),
      `${fullWorkflowSessionId}:candidate:2:2:${fullWorkflowCandidate.candidateId}`,
    );
    audioFailurePreservedCandidates.push(
      fullWorkflowAlternativeCandidate.candidateId,
    );
    return new Response(JSON.stringify({
      success: true,
      candidate: fullWorkflowAlternativeCandidate,
      quality: { note: "Mock technical quality pass" },
      resolvedTransitions: fullWorkflowAlternativeCandidate.resolvedTransitions,
    }), { status: 200 });
  }
  if (target === "/api/session/manual-review-required") {
    audioFailureManualReviewRequests++;
    const body = JSON.parse(String(init?.body ?? ""));
    audioFailureManualReviewReason = body.reason;
    return new Response(
      JSON.stringify({ success: true, alreadyRequired: false }),
      { status: 200 },
    );
  }
  throw new Error(`Unexpected audio-failure comparison fetch: ${target}`);
}) as typeof fetch;

const audioFailureResult = await runAutomaticSpecialistWorkflow({
  sessionId: fullWorkflowSessionId,
  config: {
    ...DEFAULT_CONFIG,
    openrouterApiKey: SERVER_MANAGED_API_KEY,
    automaticOpenRouterFallbackModel: "test/openrouter-fallback",
  },
  library: [],
  design: fullWorkflowDesign,
  signal: new AbortController().signal,
  requestSequence: 2,
  resume: {
    schemaVersion: 3,
    workflowVersion: 4,
    sessionId: fullWorkflowSessionId,
    workflowMode: "automatic",
    stage: "quality_review",
    activeRole: null,
    activeModel: null,
    activeRequestSequence: 99,
    attemptedModels: [],
    repairCount: 0,
    correctionCount: 0,
    selectedTrackIds: ["a", "b"],
    projectBrief: audioFailureBrief,
    arrangementPlan: fullWorkflowPlan,
    executionReport: audioFailureExecutionReport,
    currentCandidate: fullWorkflowCandidate,
    qualityReview: null,
    savedAt: new Date(0).toISOString(),
  },
  onLog: () => {},
  onStage: () => {},
  onCheckpoint: async (checkpoint) => {
    audioFailureCheckpoints.push(structuredClone(checkpoint));
  },
  onMetrics: () => {},
});

assert.equal(audioFailureResult.manualReviewRequired, true);
assert.equal(audioFailureComparisonRequests, 1);
assert.equal(audioFailureRenderRequests, 1, "Draft 1 must not be rerendered");
assert.equal(audioFailureManualReviewRequests, 1);
assert.match(audioFailureManualReviewReason, /both technically valid drafts were preserved/i);
assert.deepEqual(audioFailureReviewedCandidates, [
  fullWorkflowCandidate.candidateId,
  fullWorkflowAlternativeCandidate.candidateId,
]);
assert.deepEqual(audioFailurePreservedCandidates, [
  fullWorkflowCandidate.candidateId,
  fullWorkflowAlternativeCandidate.candidateId,
]);
assert.equal(
  audioFailureCheckpoints.at(-1)?.currentCandidate?.candidateId,
  fullWorkflowAlternativeCandidate.candidateId,
);
assert.equal(audioFailureCheckpoints.at(-1)?.stage, "manual_review_required");
assert.equal(
  selectRegisteredResumeCandidate(
    {
      candidates: [fullWorkflowCandidate, fullWorkflowAlternativeCandidate],
    },
    fullWorkflowAlternativeCandidate.arrangementVersion,
  )?.candidateId,
  fullWorkflowAlternativeCandidate.candidateId,
  "resume selects the already registered candidate for the active arrangement",
);
assert.equal(
  audioFailureCheckpoints.every(
    (checkpoint) => checkpoint.activeRequestSequence === 100,
  ),
  true,
  "resume must claim a checkpoint with a sequence newer than the saved browser owner",
);

assert.equal(
  activeArrangementProviderName({ ...DEFAULT_CONFIG, provider: "cheaper-inference" }),
  "CheaperInference",
);
assert.equal(
  activeArrangementProviderName({ ...DEFAULT_CONFIG, provider: "openrouter" }),
  "OpenRouter",
);

// Custom drag-and-drop order must still succeed when an older cached design
// snapshot omitted the requested directed pair (b -> a) from transitionMatrixSummary.
const reverseOrderContext = {
  trackIds: new Set(["a", "b"]),
  sectionsById: new Map([
    ["a-1", { trackId: "a", startSec: 0, endSec: 90 }],
    ["b-1", { trackId: "b", startSec: 10, endSec: 60 }],
  ]),
  durationsByTrackId: new Map([
    ["a", 120],
    ["b", 140],
  ]),
  transitionCandidatesById: new Map([
    [
      createTransitionCandidateAuthority(design.transitionMatrixSummary[0]),
      design.transitionMatrixSummary[0],
    ],
  ]),
};
const reverseOrderPlan = buildCustomOrderArrangementPlan({
  design,
  context: reverseOrderContext,
  projectBrief,
  orderedTrackIds: ["b", "a"],
  nextArrangementVersion: 2,
});
assert.deepEqual(reverseOrderPlan.orderedTrackIds, ["b", "a"]);
assert.equal(reverseOrderPlan.transitions.length, 1);
assert.equal(reverseOrderPlan.transitions[0].fromTrackId, "b");
assert.equal(reverseOrderPlan.transitions[0].toTrackId, "a");
assert.ok(reverseOrderPlan.transitions[0].transitionCandidateId);
assert.equal(
  reverseOrderContext.transitionCandidatesById.has(
    reverseOrderPlan.transitions[0].transitionCandidateId!,
  ),
  true,
  "synthesized fallback transition must be registered into context.transitionCandidatesById",
);
assert.deepEqual(
  validateArrangementContext(reverseOrderPlan, reverseOrderContext),
  [],
  "synthesized custom-order arrangement must pass full local authority validation",
);

// User Blend duration & Smooth style must be honored (no abrupt 0.6s cuts in smooth mode)
const smoothEightSecDesign: MedleyDesignPayload = {
  ...design,
  userConstraints: {
    style: "smooth-transitions",
    crossfadeDurationSeconds: 8,
  },
  transitionMatrixSummary: [
    {
      ...design.transitionMatrixSummary[0],
      transitionType: "hard_cut",
    },
  ],
};
const smoothHardCutOptions = buildValidatedArrangementOptions(
  smoothEightSecDesign,
  { ...projectBrief, targetDurationSec: 104 },
  {
    trackIds: new Set(["a", "b"]),
    sectionsById: new Map([
      ["a-1", { trackId: "a", startSec: 0, endSec: 90 }],
      ["b-1", { trackId: "b", startSec: 10, endSec: 60 }],
    ]),
    durationsByTrackId: new Map([
      ["a", 120],
      ["b", 140],
    ]),
    targetDurationSec: 104,
    transitionCandidatesById: new Map([
      [
        createTransitionCandidateAuthority(smoothEightSecDesign.transitionMatrixSummary[0]),
        smoothEightSecDesign.transitionMatrixSummary[0],
      ],
    ]),
  },
);
assert.equal(smoothHardCutOptions.length, 1);
assert.equal(
  smoothHardCutOptions[0].plan.transitions[0].style,
  "energy_ramp",
  "smooth mode must never emit a harsh 0.6s dramatic_cut",
);
assert.equal(
  smoothHardCutOptions[0].plan.transitions[0].duration,
  6,
  "energy_ramp in smooth mode honors user crossfade up to 6s",
);

const smoothBlendEightSecDesign: MedleyDesignPayload = {
  ...design,
  userConstraints: {
    style: "smooth-transitions",
    crossfadeDurationSeconds: 8,
  },
};
const smoothEightOptions = buildValidatedArrangementOptions(
  smoothBlendEightSecDesign,
  { ...projectBrief, targetDurationSec: 102 },
  {
    trackIds: new Set(["a", "b"]),
    sectionsById: new Map([
      ["a-1", { trackId: "a", startSec: 0, endSec: 90 }],
      ["b-1", { trackId: "b", startSec: 10, endSec: 60 }],
    ]),
    durationsByTrackId: new Map([
      ["a", 120],
      ["b", 140],
    ]),
    targetDurationSec: 102,
    transitionCandidatesById: new Map([
      [
        createTransitionCandidateAuthority(smoothBlendEightSecDesign.transitionMatrixSummary[0]),
        smoothBlendEightSecDesign.transitionMatrixSummary[0],
      ],
    ]),
  },
);
assert.equal(smoothEightOptions.length, 1);
assert.equal(
  smoothEightOptions[0].plan.transitions[0].duration,
  8,
  "smooth_blend must honor explicit user crossfadeDurationSeconds (8s)",
);

// Regression: 3-draft automatic run where Draft 1 fails with a loudness jump
// (Draft 2 runs targeted level_match_seam) and Draft 2 also fails approval MUST
// reserve Draft 3 for a materially distinct alternative journey that avoids the
// flagged weak transition candidate, rather than burning Draft 3 on a second
// near-identical micro-tweak.
const multiDraftSessionId = "three-draft-distinct-reservation";
const multiBaseScores = {
  smoothBlend: 0.78,
  hardCut: 0.2,
  energyLift: 0.4,
  energyDrop: 0.3,
  resetMoment: 0.2,
  buildTransition: 0.4,
  finaleLaunch: 0.2,
  surpriseContrast: 0.2,
  riskLevel: 0.15,
  energyContinuity: 0.8,
  energyContrast: 0.2,
  tempoCompatibility: 0.88,
  brightnessCompatibility: 0.8,
  sonicDensityCompatibility: 0.8,
  sectionBoundaryQuality: 0.82,
  exitStrength: 0.82,
  entryStrength: 0.82,
};
const weakAB = {
  fromTrackId: "a",
  toTrackId: "b",
  fromSectionId: "a-outro",
  toSectionId: "b-intro",
  fromExitSec: 110,
  toEntrySec: 0,
  transitionType: "smooth_blend" as const,
  score: 0.84,
  confidence: 0.9,
  scores: multiBaseScores,
  reason: "Weak cold start",
  warnings: [],
};
const bcCand = {
  fromTrackId: "b",
  toTrackId: "c",
  fromSectionId: "b-mid",
  toSectionId: "c-mid",
  fromExitSec: 95,
  toEntrySec: 15,
  transitionType: "smooth_blend" as const,
  score: 0.85,
  confidence: 0.9,
  scores: multiBaseScores,
  reason: "B to C",
  warnings: [],
};
const acCand = {
  fromTrackId: "a",
  toTrackId: "c",
  fromSectionId: "a-mid",
  toSectionId: "c-mid",
  fromExitSec: 105,
  toEntrySec: 15,
  transitionType: "smooth_blend" as const,
  score: 0.86,
  confidence: 0.9,
  scores: { ...multiBaseScores, smoothBlend: 0.9 },
  reason: "Distinct A to C",
  warnings: [],
};
const cbCand = {
  fromTrackId: "c",
  toTrackId: "b",
  fromSectionId: "c-outro",
  toSectionId: "b-mid",
  fromExitSec: 112,
  toEntrySec: 20,
  transitionType: "energy_lift" as const,
  score: 0.86,
  confidence: 0.9,
  scores: { ...multiBaseScores, smoothBlend: 0.89 },
  reason: "Distinct C to B",
  warnings: [],
};
const weakABId = createTransitionCandidateAuthority(weakAB);
const bcId = createTransitionCandidateAuthority(bcCand);
const acId = createTransitionCandidateAuthority(acCand);
const cbId = createTransitionCandidateAuthority(cbCand);

const multiDraftDesign: MedleyDesignPayload = {
  schemaVersion: "medley_design_v1",
  source: "local_medley_intelligence",
  userConstraints: {
    targetDurationMinutes: 4,
    style: "smooth-transitions",
  },
  tracks: [
    { trackId: "a", filename: "a.mp3", durationSec: 140, tempoEstimate: 120, tempoConfidence: 0.9, keyEstimate: null, keyConfidence: 0, averageEnergy: 0.5, peakEnergy: 0.8, brightnessProxy: 0.5, sonicDensityProxy: 0.5, dynamicRangeProxy: 0.5, confidence: 0.9, warnings: [] },
    { trackId: "b", filename: "b.mp3", durationSec: 140, tempoEstimate: 122, tempoConfidence: 0.9, keyEstimate: null, keyConfidence: 0, averageEnergy: 0.5, peakEnergy: 0.8, brightnessProxy: 0.5, sonicDensityProxy: 0.5, dynamicRangeProxy: 0.5, confidence: 0.9, warnings: [] },
    { trackId: "c", filename: "c.mp3", durationSec: 140, tempoEstimate: 121, tempoConfidence: 0.9, keyEstimate: null, keyConfidence: 0, averageEnergy: 0.5, peakEnergy: 0.8, brightnessProxy: 0.5, sonicDensityProxy: 0.5, dynamicRangeProxy: 0.5, confidence: 0.9, warnings: [] },
  ],
  sections: [
    { sectionId: "a-mid", trackId: "a", startSec: 20, endSec: 120, durationSec: 100, labels: ["transition_safe_zone"], confidence: 0.9, factsUsed: [], warnings: [] },
    { sectionId: "a-outro", trackId: "a", startSec: 90, endSec: 130, durationSec: 40, labels: ["transition_safe_zone"], confidence: 0.9, factsUsed: [], warnings: [] },
    { sectionId: "b-intro", trackId: "b", startSec: 0, endSec: 30, durationSec: 30, labels: ["transition_safe_zone"], confidence: 0.9, factsUsed: [], warnings: [] },
    { sectionId: "b-mid", trackId: "b", startSec: 20, endSec: 110, durationSec: 90, labels: ["transition_safe_zone"], confidence: 0.9, factsUsed: [], warnings: [] },
    { sectionId: "c-mid", trackId: "c", startSec: 10, endSec: 80, durationSec: 70, labels: ["transition_safe_zone"], confidence: 0.9, factsUsed: [], warnings: [] },
    { sectionId: "c-outro", trackId: "c", startSec: 70, endSec: 120, durationSec: 50, labels: ["transition_safe_zone"], confidence: 0.9, factsUsed: [], warnings: [] },
  ],
  localFacts: [],
  heuristicGuesses: [],
  sectionScores: [],
  transitionMatrixSummary: [weakAB, bcCand, acCand, cbCand],
  recommendedStrategies: [
    {
      strategyId: "smoothest_order",
      title: "A -> B -> C",
      score: 0.84,
      confidence: 0.9,
      estimatedDurationSec: 240,
      orderedTracks: [
        { trackId: "a", selectedSectionIds: ["a-outro"], entrySec: 0, exitSec: 110, role: "opener" },
        { trackId: "b", selectedSectionIds: ["b-intro", "b-mid"], entrySec: 0, exitSec: 95, role: "middle" },
        { trackId: "c", selectedSectionIds: ["c-mid"], entrySec: 15, exitSec: 140, role: "closer" },
      ],
      transitions: [weakAB, bcCand],
      tradeoffs: [],
      warnings: [],
    },
    {
      strategyId: "best_emotional_arc_proxy",
      title: "A -> C -> B",
      score: 0.86,
      confidence: 0.9,
      estimatedDurationSec: 240,
      orderedTracks: [
        { trackId: "a", selectedSectionIds: ["a-mid"], entrySec: 0, exitSec: 105, role: "opener" },
        { trackId: "c", selectedSectionIds: ["c-mid", "c-outro"], entrySec: 15, exitSec: 112, role: "middle" },
        { trackId: "b", selectedSectionIds: ["b-mid"], entrySec: 20, exitSec: 140, role: "closer" },
      ],
      transitions: [acCand, cbCand],
      tradeoffs: [],
      warnings: [],
    },
  ],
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
};

const draft1Plan: ArrangementPlan = ArrangementPlanSchema.parse({
  schemaVersion: 1,
  arrangementVersion: 1,
  projectId: multiDraftSessionId,
  strategy: "Initial ABC journey",
  orderedTrackIds: ["a", "b", "c"],
  transitions: [
    {
      transitionId: "validated-transition-1",
      transitionCandidateId: weakABId,
      fromTrackId: "a",
      fromSectionId: "a-outro",
      toTrackId: "b",
      toSectionId: "b-intro",
      fromExitSec: 110,
      toEntrySec: 0,
      duration: 6,
      style: "harmonic_blend",
      beatAlign: true,
      executionPermissions: { styleMutable: true, durationMutable: true, minDuration: 4, maxDuration: 8 },
      notes: "Initial weak seam",
    },
    {
      transitionId: "validated-transition-2",
      transitionCandidateId: bcId,
      fromTrackId: "b",
      fromSectionId: "b-mid",
      toTrackId: "c",
      toSectionId: "c-mid",
      fromExitSec: 95,
      toEntrySec: 15,
      duration: 6,
      style: "smooth_blend",
      beatAlign: true,
      executionPermissions: { styleMutable: true, durationMutable: true, minDuration: 4, maxDuration: 8 },
      notes: "Second seam",
    },
  ],
  confidence: 0.85,
  warnings: [],
});

const draft3DistinctPlan: ArrangementPlan = ArrangementPlanSchema.parse({
  schemaVersion: 1,
  arrangementVersion: 3,
  projectId: multiDraftSessionId,
  strategy: "Distinct ACB journey",
  orderedTrackIds: ["a", "c", "b"],
  transitions: [
    {
      transitionId: "validated-transition-1",
      transitionCandidateId: acId,
      fromTrackId: "a",
      fromSectionId: "a-mid",
      toTrackId: "c",
      toSectionId: "c-mid",
      fromExitSec: 105,
      toEntrySec: 15,
      duration: 6,
      style: "smooth_blend",
      beatAlign: true,
      executionPermissions: { styleMutable: true, durationMutable: true, minDuration: 4, maxDuration: 8 },
      notes: "Distinct A->C",
    },
    {
      transitionId: "validated-transition-2",
      transitionCandidateId: cbId,
      fromTrackId: "c",
      fromSectionId: "c-outro",
      toTrackId: "b",
      toSectionId: "b-mid",
      fromExitSec: 112,
      toEntrySec: 20,
      duration: 6,
      style: "energy_ramp",
      beatAlign: true,
      executionPermissions: { styleMutable: true, durationMutable: true, minDuration: 4, maxDuration: 8 },
      notes: "Distinct C->B",
    },
  ],
  confidence: 0.88,
  warnings: [],
});

const savedMultiDraftPlans: ArrangementPlan[] = [];
let multiDraftComparisonPrepCalls = 0;
let multiDraftOpenRouterCalls = 0;
let multiDraftRenderCalls = 0;
let multiDraftAudioReviewCalls = 0;

globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
  const target = String(url);
  if (target === "/api/session/project-brief") {
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  }
  if (target === "/api/provider/openrouter") {
    multiDraftOpenRouterCalls++;
    if (multiDraftOpenRouterCalls === 1) {
      return openRouterToolCall("multi-draft-initial", "set_design_plan", draft1Plan);
    }
    return openRouterToolCall("multi-draft-comparison", "set_design_plan", draft3DistinctPlan);
  }
  if (target === "/api/session/design-plan") {
    const body = JSON.parse(String(init?.body ?? ""));
    const parsed = ArrangementPlanSchema.parse(body.plan);
    savedMultiDraftPlans.push(parsed);
    return new Response(JSON.stringify({ success: true, plan: parsed }), { status: 200 });
  }
  if (target === "/api/session/prepare-comparison-option") {
    multiDraftComparisonPrepCalls++;
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  }
  if (target === "/api/apply-transition") {
    const body = JSON.parse(String(init?.body ?? ""));
    const activePlan = savedMultiDraftPlans.at(-1)!;
    const tr = activePlan.transitions.find((t) => t.transitionId === body.transitionId) ?? activePlan.transitions[0];
    return new Response(JSON.stringify({
      success: true,
      outputPath: `workdir/${multiDraftSessionId}/t-${body.executionVersion}-${body.transitionId}.mp3`,
      actualFromExitSec: tr.fromExitSec,
      actualToEntrySec: tr.toEntrySec,
      durationUsed: tr.duration,
    }), { status: 200 });
  }
  if (target === "/api/session/execution-report") {
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  }
  if (target === "/api/render-review-candidate") {
    multiDraftRenderCalls++;
    const body = JSON.parse(String(init?.body ?? ""));
    const activePlan = savedMultiDraftPlans.at(-1)!;
    const candidate = {
      candidateId: `candidate-00${multiDraftRenderCalls}`,
      candidateVersion: multiDraftRenderCalls,
      parentCandidateId: multiDraftRenderCalls > 1 ? `candidate-00${multiDraftRenderCalls - 1}` : null,
      arrangementVersion: activePlan.arrangementVersion,
      executionVersion: body.executionVersion,
      resolvedTransitions: activePlan.transitions.map((transition) => ({
        ...transition,
        actualFromExitSec: transition.fromExitSec,
        actualToEntrySec: transition.toEntrySec,
        durationUsed: transition.duration,
        outputPath: `workdir/${multiDraftSessionId}/t-${body.executionVersion}-${transition.transitionId}.mp3`,
        executionVersion: body.executionVersion,
      })),
      outputPath: `workdir/${multiDraftSessionId}/candidate-00${multiDraftRenderCalls}.mp3`,
      debugPaths: [],
      previewPaths: activePlan.transitions.map(
        (t) => `workdir/${multiDraftSessionId}/t-${body.executionVersion}-${t.transitionId}.mp3`,
      ),
      sizeBytes: 20_000 + multiDraftRenderCalls,
      sha256: String(multiDraftRenderCalls).repeat(64),
      durationSec: 215,
      technicallyValid: true,
      metrics: { emotionalArc: 62, transitionSmoothness: 55, performerIdentity: 64, overallScore: 58 },
      reviewStatus: "pending" as const,
      warnings: [],
      createdAt: new Date(0).toISOString(),
    };
    return new Response(JSON.stringify({
      success: true,
      candidate,
      quality: { note: "Mock render ok" },
      resolvedTransitions: candidate.resolvedTransitions,
    }), { status: 200 });
  }
  if (target === "/api/session/audio-review") {
    multiDraftAudioReviewCalls++;
    const body = JSON.parse(String(init?.body ?? ""));
    const isDraft3 = body.candidateId === "candidate-003";
    return new Response(JSON.stringify({
      success: true,
      model: "gemini-decision-1",
      review: {
        schemaVersion: 1,
        reviewSource: "gemini_decisions_audio",
        reviewModel: "gemini-decision-1",
        candidateId: body.candidateId,
        candidateVersion: multiDraftAudioReviewCalls,
        arrangementVersion: multiDraftAudioReviewCalls,
        approved: isDraft3,
        emotionalArc: isDraft3 ? 82 : 58,
        transitionSmoothness: isDraft3 ? 84 : 46,
        performerIdentity: isDraft3 ? 80 : 60,
        overallScore: isDraft3 ? 82 : 55,
        blockingIssues: isDraft3 ? [] : ["Transition 1: detected sudden loudness jump (80%)."],
        corrections: isDraft3
          ? []
          : [{
              transitionId: "validated-transition-1",
              issue: "Transition 1: detected sudden loudness jump (80%).",
              requestedChange: "Apply bounded preset level_match_seam.",
              correctionPreset: "level_match_seam",
            }],
        warnings: [],
        reviewedAt: new Date(0).toISOString(),
      },
    }), { status: 200 });
  }
  if (target === "/api/session/quality-review" || target === "/api/session/manual-review-required") {
    return new Response(JSON.stringify({ success: true, alreadyRequired: false }), { status: 200 });
  }
  throw new Error(`Unexpected multi-draft fetch: ${target}`);
}) as typeof fetch;

const multiDraftLogs: string[] = [];
const multiDraftResult = await runAutomaticSpecialistWorkflow({
  sessionId: multiDraftSessionId,
  config: {
    ...DEFAULT_CONFIG,
    provider: "openrouter",
    openrouterApiKey: SERVER_MANAGED_API_KEY,
    automaticOpenRouterFallbackModel: "test/openrouter-fallback",
  },
  library: [
    { id: "a", originalName: "a.mp3", filename: "a.mp3", path: "library/audio/a.mp3", size: 1, mimeType: "audio/mpeg" },
    { id: "b", originalName: "b.mp3", filename: "b.mp3", path: "library/audio/b.mp3", size: 1, mimeType: "audio/mpeg" },
    { id: "c", originalName: "c.mp3", filename: "c.mp3", path: "library/audio/c.mp3", size: 1, mimeType: "audio/mpeg" },
  ],
  design: multiDraftDesign,
  signal: new AbortController().signal,
  requestSequence: 1,
  onLog: (msg) => multiDraftLogs.push(msg),
  onStage: () => {},
  onCheckpoint: async () => {},
  onMetrics: () => {},
});

assert.equal(multiDraftResult.manualReviewRequired, true);
assert.equal(multiDraftRenderCalls, 3, `Must render exactly 3 drafts. Logs:\n${multiDraftLogs.join("\n")}`);
assert.equal(
  multiDraftComparisonPrepCalls,
  1,
  `Draft 3 must be reserved for a materially distinct comparison option after Draft 2 ran a targeted correction. Logs:\n${multiDraftLogs.join("\n")}`,
);
assert.equal(savedMultiDraftPlans.length, 3);
assert.deepEqual(savedMultiDraftPlans[0].orderedTrackIds, ["a", "b", "c"]);
assert.deepEqual(savedMultiDraftPlans[1].orderedTrackIds, ["a", "b", "c"]);
assert.match(
  savedMultiDraftPlans[1].transitions[0].notes,
  /\[preset:level_match_seam\]/,
  "Draft 2 must apply level_match_seam to the flagged T1 loudness jump",
);
assert.deepEqual(
  savedMultiDraftPlans[2].orderedTrackIds,
  ["a", "c", "b"],
  "Draft 3 must use a materially distinct journey avoiding the flagged weak A->B seam",
);
assert.equal(
  savedMultiDraftPlans[2].transitions.some((t) => t.transitionCandidateId === weakABId),
  false,
  "Draft 3 must avoid reusing the weak transition candidate flagged on Draft 1",
);

globalThis.fetch = originalFetch;
(globalThis as any).window = originalWindow;
fs.rmSync(artifactDir, { recursive: true, force: true });
console.log("specialistOrchestrator checkpoint tests passed");
