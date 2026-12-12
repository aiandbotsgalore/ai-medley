import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  DSP_IMPLEMENTATION_VERSION,
  RENDER_POLICY_VERSION,
  buildBatchTargetedCorrectionPlan,
  computeAllSeamDependencyFingerprints,
  computeSeamDependencyFingerprint,
  hasMagicBridgeSegmentRoom,
  reconcileSelectiveRollback,
  selectNextEscalationFixes,
  sha256Hex,
} from "./batchTargetedCorrection";
import type { MedleyDesignPayload, TransitionScore } from "./medleyIntelligence";
import {
  AUTO_REPAIR_BUDGET,
  classifySeamHealth,
  createEmptyBudgetUsage,
  type CorrectionPreset,
  type SeamClassificationInput,
} from "../shared/qualityThresholds";
import {
  createTransitionCandidateAuthority,
  validateArrangementContext,
  type ArrangementPlan,
  type SpecialistContext,
} from "../types/specialistWorkflow";

const BASE_SCORES: TransitionScore["scores"] = {
  smoothBlend: 0.78,
  hardCut: 0.2,
  energyLift: 0.45,
  energyDrop: 0.3,
  resetMoment: 0.25,
  buildTransition: 0.4,
  finaleLaunch: 0.2,
  surpriseContrast: 0.2,
  riskLevel: 0.15,
  energyContinuity: 0.8,
  energyContrast: 0.2,
  tempoCompatibility: 0.85,
  brightnessCompatibility: 0.78,
  sonicDensityCompatibility: 0.78,
  sectionBoundaryQuality: 0.82,
  exitStrength: 0.8,
  entryStrength: 0.8,
};

function makeCandidate(input: {
  fromTrackId: string;
  toTrackId: string;
  fromSectionId: string;
  toSectionId: string;
  fromExitSec: number;
  toEntrySec: number;
  score?: number;
}): TransitionScore {
  return {
    fromTrackId: input.fromTrackId,
    toTrackId: input.toTrackId,
    fromSectionId: input.fromSectionId,
    toSectionId: input.toSectionId,
    fromExitSec: input.fromExitSec,
    toEntrySec: input.toEntrySec,
    transitionType: "smooth_blend",
    score: input.score ?? 0.8,
    confidence: 0.9,
    scores: BASE_SCORES,
    reason: "test candidate",
    warnings: [],
  };
}

function makeTrackProfile(trackId: string, durationSec = 180) {
  return {
    trackId,
    filename: `${trackId}.mp3`,
    durationSec,
    tempoEstimate: 120,
    tempoConfidence: 0.9,
    keyEstimate: null,
    keyConfidence: 0,
    averageEnergy: 0.55,
    peakEnergy: 0.85,
    brightnessProxy: 0.5,
    sonicDensityProxy: 0.5,
    dynamicRangeProxy: 0.5,
    confidence: 0.9,
    warnings: [],
  };
}

function makeSection(
  sectionId: string,
  trackId: string,
  startSec: number,
  endSec: number,
) {
  return {
    sectionId,
    trackId,
    startSec,
    endSec,
    durationSec: endSec - startSec,
    labels: ["transition_safe_zone" as const],
    confidence: 0.9,
    factsUsed: [],
    warnings: [],
  };
}

function makeDesign(
  tracks: Array<{ id: string; durationSec?: number }>,
  sections: Array<{ id: string; trackId: string; startSec: number; endSec: number }>,
  candidates: TransitionScore[],
): MedleyDesignPayload {
  return {
    schemaVersion: "medley_design_v1",
    source: "local_medley_intelligence",
    userConstraints: {},
    tracks: tracks.map((t) => makeTrackProfile(t.id, t.durationSec ?? 180)),
    sections: sections.map((s) =>
      makeSection(s.id, s.trackId, s.startSec, s.endSec),
    ),
    localFacts: [],
    heuristicGuesses: [],
    sectionScores: [],
    transitionMatrixSummary: candidates,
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
}

function makeContext(
  tracks: Array<{ id: string; durationSec?: number }>,
  sections: Array<{ id: string; trackId: string; startSec: number; endSec: number }>,
  candidates: TransitionScore[],
): SpecialistContext {
  return {
    trackIds: new Set(tracks.map((t) => t.id)),
    sectionsById: new Map(
      sections.map((s) => [
        s.id,
        { trackId: s.trackId, startSec: s.startSec, endSec: s.endSec },
      ]),
    ),
    durationsByTrackId: new Map(tracks.map((t) => [t.id, t.durationSec ?? 180])),
    transitionCandidatesById: new Map(
      candidates.map((c) => [createTransitionCandidateAuthority(c), c]),
    ),
  };
}

const FULL_PERMISSIONS = {
  styleMutable: true,
  allowedStyles: [
    "smooth_blend" as const,
    "beat_aligned" as const,
    "harmonic_blend" as const,
    "energy_ramp" as const,
    "dramatic_cut" as const,
    "reset_moment" as const,
    "baton_pass" as const,
    "pivot_note" as const,
    "ghost_room" as const,
    "tape_brake" as const,
  ],
  durationMutable: true,
  minDuration: 2,
  maxDuration: 8,
  beatAlignMutable: false,
};

// ============================================================================
// 1. Pure-TS SHA-256 Parity & Seam Dependency Fingerprints
// ============================================================================
{
  // Verify pure-TS SHA-256 matches Node crypto bit-for-bit
  for (const sample of ["", "abc", "hello world", "audio-seam-v2-🎵-test"]) {
    const expected = crypto.createHash("sha256").update(sample, "utf8").digest("hex");
    assert.equal(
      sha256Hex(sample),
      expected,
      `pure-TS SHA-256 must match Node crypto for "${sample}"`,
    );
  }

  // Build a 6-track (5-seam: T1..T5) plan
  const trackIds = ["tr-1", "tr-2", "tr-3", "tr-4", "tr-5", "tr-6"];
  const sections = trackIds.map((id) => ({
    id: `${id}-main`,
    trackId: id,
    startSec: 0,
    endSec: 180,
  }));
  const transitions = [0, 1, 2, 3, 4].map((idx) => ({
    transitionId: `T${idx + 1}`,
    fromTrackId: trackIds[idx],
    fromSectionId: `${trackIds[idx]}-main`,
    toTrackId: trackIds[idx + 1],
    toSectionId: `${trackIds[idx + 1]}-main`,
    fromExitSec: 90,
    toEntrySec: 20,
    duration: 4,
    style: "smooth_blend" as const,
    beatAlign: true,
    executionPermissions: FULL_PERMISSIONS,
    notes: "",
  }));

  const fiveSeamPlan: ArrangementPlan = {
    schemaVersion: 1,
    arrangementVersion: 1,
    projectId: "fp-test",
    strategy: "test",
    orderedTrackIds: trackIds,
    transitions,
    confidence: 0.9,
    warnings: [],
  };

  const baseAudioHashes: Record<string, string> = {
    "tr-1": "sha-audio-1",
    "tr-2": "sha-audio-2",
    "tr-3": "sha-audio-3",
    "tr-4": "sha-audio-4",
    "tr-5": "sha-audio-5",
    "tr-6": "sha-audio-6",
  };
  const baseAnalysisFps: Record<string, string> = {
    "tr-1": "an-1",
    "tr-2": "an-2",
    "tr-3": "an-3",
    "tr-4": "an-4",
    "tr-5": "an-5",
    "tr-6": "an-6",
  };
  const sectionsMap = new Map(
    sections.map((s) => [s.id, { startSec: s.startSec, endSec: s.endSec }]),
  );

  const baseFps = computeAllSeamDependencyFingerprints(fiveSeamPlan, {
    audioHashesByTrackId: baseAudioHashes,
    analysisFingerprintsByTrackId: baseAnalysisFps,
    sectionsById: sectionsMap,
  });

  assert.match(baseFps.T1, /^[a-f0-9]{64}$/, "fingerprint must be 64-char hex");
  assert.equal(DSP_IMPLEMENTATION_VERSION, "dsp-v2");
  assert.equal(RENDER_POLICY_VERSION, 2);

  // (a) Source audio content hash changes for same trackId -> T1 and T2 (sharing tr-2) change, T4 unchanged
  const changedAudioFps = computeAllSeamDependencyFingerprints(fiveSeamPlan, {
    audioHashesByTrackId: { ...baseAudioHashes, "tr-2": "sha-audio-2-replaced" },
    analysisFingerprintsByTrackId: baseAnalysisFps,
    sectionsById: sectionsMap,
  });
  assert.notEqual(
    changedAudioFps.T1,
    baseFps.T1,
    "changing tr-2 audioHash must invalidate T1 (incoming tr-2)",
  );
  assert.notEqual(
    changedAudioFps.T2,
    baseFps.T2,
    "changing tr-2 audioHash must invalidate T2 (outgoing tr-2)",
  );
  assert.equal(
    changedAudioFps.T4,
    baseFps.T4,
    "changing tr-2 audioHash must not affect unrelated T4",
  );

  // (b) Neighbor prev.toEntrySec shifts -> T2 changes
  const shiftedPrevPlan: ArrangementPlan = {
    ...fiveSeamPlan,
    transitions: fiveSeamPlan.transitions.map((t) =>
      t.transitionId === "T1" ? { ...t, toEntrySec: 26 } : t,
    ),
  };
  const shiftedPrevFps = computeAllSeamDependencyFingerprints(shiftedPrevPlan, {
    audioHashesByTrackId: baseAudioHashes,
    analysisFingerprintsByTrackId: baseAnalysisFps,
    sectionsById: sectionsMap,
  });
  assert.notEqual(
    shiftedPrevFps.T2,
    baseFps.T2,
    "shifting prev.toEntrySec on T1 must invalidate T2",
  );
  assert.equal(
    shiftedPrevFps.T4,
    baseFps.T4,
    "shifting T1 must not invalidate distant T4",
  );

  // (c) Upstream prev.style toggles beat_aligned -> T2 changes (captures tempo stretch)
  const upstreamBeatAlignedPlan: ArrangementPlan = {
    ...fiveSeamPlan,
    transitions: fiveSeamPlan.transitions.map((t) =>
      t.transitionId === "T1" ? { ...t, style: "beat_aligned" as const } : t,
    ),
  };
  const upstreamBeatAlignedFps = computeAllSeamDependencyFingerprints(
    upstreamBeatAlignedPlan,
    {
      audioHashesByTrackId: baseAudioHashes,
      analysisFingerprintsByTrackId: baseAnalysisFps,
      sectionsById: sectionsMap,
    },
  );
  assert.notEqual(
    upstreamBeatAlignedFps.T2,
    baseFps.T2,
    "toggling upstream T1 style to beat_aligned must invalidate T2",
  );

  // (d) dspImplementationVersion changes -> fingerprint changes
  const dspBumpedFp = computeSeamDependencyFingerprint({
    fromTrackId: "tr-1",
    toTrackId: "tr-2",
    fromAudioHash: "sha-audio-1",
    toAudioHash: "sha-audio-2",
    fromAnalysisFingerprint: "an-1",
    toAnalysisFingerprint: "an-2",
    fromSectionId: "tr-1-main",
    toSectionId: "tr-2-main",
    fromSection: [0, 180],
    toSection: [0, 180],
    fromExitSec: 90,
    toEntrySec: 20,
    duration: 4,
    style: "smooth_blend",
    beatAlign: true,
    notes: "",
    prev: null,
    next: { transitionId: "T2", fromExitSec: 90, actualFromExitSec: null, duration: 4 },
    dspImplementationVersion: "dsp-v3",
  });
  assert.notEqual(
    dspBumpedFp,
    baseFps.T1,
    "bumping dspImplementationVersion must invalidate seam fingerprint",
  );

  // (e) Unrelated distant seam T5 changes -> T1 stays IDENTICAL
  const distantChangePlan: ArrangementPlan = {
    ...fiveSeamPlan,
    transitions: fiveSeamPlan.transitions.map((t) =>
      t.transitionId === "T5"
        ? {
            ...t,
            fromExitSec: 120,
            toEntrySec: 35,
            style: "ghost_room" as const,
            notes: "[preset:level_match_seam]",
          }
        : t,
    ),
  };
  const distantFps = computeAllSeamDependencyFingerprints(distantChangePlan, {
    audioHashesByTrackId: baseAudioHashes,
    analysisFingerprintsByTrackId: baseAnalysisFps,
    sectionsById: sectionsMap,
  });
  assert.equal(
    distantFps.T1,
    baseFps.T1,
    "changing unrelated distant seam T5 must leave T1 fingerprint identical",
  );
  assert.equal(
    distantFps.T2,
    baseFps.T2,
    "changing unrelated distant seam T5 must leave T2 fingerprint identical",
  );
  assert.notEqual(
    distantFps.T4,
    baseFps.T4,
    "changing T5.fromExitSec must invalidate adjacent T4 (right neighbor)",
  );
  assert.notEqual(distantFps.T5, baseFps.T5, "T5 itself must change");
}

// ============================================================================
// 2. Sequential Batch switch_section_pair on Adjacent Seams T2 & T3
// ============================================================================
{
  const tracks = [
    { id: "TrackA", durationSec: 180 },
    { id: "TrackB", durationSec: 180 },
    { id: "MixedTrack", durationSec: 180 },
    { id: "TrackC", durationSec: 180 },
  ];
  const sections = [
    { id: "a-s1", trackId: "TrackA", startSec: 0, endSec: 180 },
    { id: "b-s1", trackId: "TrackB", startSec: 0, endSec: 180 },
    { id: "m-s1", trackId: "MixedTrack", startSec: 0, endSec: 180 },
    { id: "c-s1", trackId: "TrackC", startSec: 0, endSec: 180 },
  ];

  // T1: TrackA -> TrackB (untouched)
  const cT1 = makeCandidate({
    fromTrackId: "TrackA",
    toTrackId: "TrackB",
    fromSectionId: "a-s1",
    toSectionId: "b-s1",
    fromExitSec: 80,
    toEntrySec: 20,
    score: 0.85,
  });

  // T2: TrackB -> MixedTrack
  const cT2Current = makeCandidate({
    fromTrackId: "TrackB",
    toTrackId: "MixedTrack",
    fromSectionId: "b-s1",
    toSectionId: "m-s1",
    fromExitSec: 90,
    toEntrySec: 25,
    score: 0.72,
  });
  // Higher-scoring T2 alt that enters MixedTrack at 75s -> leaves only 15s before
  // T3's planned exit (90s), starving T3 (violates 24s reservation for adjacent switch)
  const cT2Starving = makeCandidate({
    fromTrackId: "TrackB",
    toTrackId: "MixedTrack",
    fromSectionId: "b-s1",
    toSectionId: "m-s1",
    fromExitSec: 100,
    toEntrySec: 75,
    score: 0.95,
  });
  // Safe T2 alt entering MixedTrack at 50s -> leaves 40s (>= 24s) before T3's 90s exit
  const cT2Safe = makeCandidate({
    fromTrackId: "TrackB",
    toTrackId: "MixedTrack",
    fromSectionId: "b-s1",
    toSectionId: "m-s1",
    fromExitSec: 95,
    toEntrySec: 50,
    score: 0.84,
  });

  // T3: MixedTrack -> TrackC
  const cT3Current = makeCandidate({
    fromTrackId: "MixedTrack",
    toTrackId: "TrackC",
    fromSectionId: "m-s1",
    toSectionId: "c-s1",
    fromExitSec: 90,
    toEntrySec: 25,
    score: 0.74,
  });
  // Higher-scoring T3 alt that exits MixedTrack at 45s -> would INVERT MixedTrack
  // against updated T2's toEntrySec = 50s!
  const cT3Inverting = makeCandidate({
    fromTrackId: "MixedTrack",
    toTrackId: "TrackC",
    fromSectionId: "m-s1",
    toSectionId: "c-s1",
    fromExitSec: 45,
    toEntrySec: 30,
    score: 0.96,
  });
  // Safe T3 alt exiting MixedTrack at 112s -> 112 - 50 = 62s on MixedTrack!
  const cT3Safe = makeCandidate({
    fromTrackId: "MixedTrack",
    toTrackId: "TrackC",
    fromSectionId: "m-s1",
    toSectionId: "c-s1",
    fromExitSec: 112,
    toEntrySec: 32,
    score: 0.86,
  });

  const allCandidates = [
    cT1,
    cT2Current,
    cT2Starving,
    cT2Safe,
    cT3Current,
    cT3Inverting,
    cT3Safe,
  ];
  const design = makeDesign(tracks, sections, [
    cT1,
    cT2Current,
    cT2Starving,
    cT2Safe,
    cT3Current,
    cT3Inverting,
  ]);
  const context = makeContext(tracks, sections, allCandidates);

  const plan: ArrangementPlan = {
    schemaVersion: 1,
    arrangementVersion: 1,
    projectId: "adj-switch-test",
    strategy: "test",
    orderedTrackIds: tracks.map((t) => t.id),
    confidence: 0.9,
    warnings: [],
    transitions: [
      {
        transitionId: "T1",
        transitionCandidateId: createTransitionCandidateAuthority(cT1),
        fromTrackId: "TrackA",
        fromSectionId: "a-s1",
        toTrackId: "TrackB",
        toSectionId: "b-s1",
        fromExitSec: 80,
        toEntrySec: 20,
        duration: 4,
        style: "smooth_blend",
        beatAlign: true,
        executionPermissions: FULL_PERMISSIONS,
        notes: "",
      },
      {
        transitionId: "T2",
        transitionCandidateId: createTransitionCandidateAuthority(cT2Current),
        fromTrackId: "TrackB",
        fromSectionId: "b-s1",
        toTrackId: "MixedTrack",
        toSectionId: "m-s1",
        fromExitSec: 90,
        toEntrySec: 25,
        duration: 4,
        style: "smooth_blend",
        beatAlign: true,
        executionPermissions: FULL_PERMISSIONS,
        notes: "",
      },
      {
        transitionId: "T3",
        transitionCandidateId: createTransitionCandidateAuthority(cT3Current),
        fromTrackId: "MixedTrack",
        fromSectionId: "m-s1",
        toTrackId: "TrackC",
        toSectionId: "c-s1",
        fromExitSec: 90,
        toEntrySec: 25,
        duration: 4,
        style: "smooth_blend",
        beatAlign: true,
        executionPermissions: FULL_PERMISSIONS,
        notes: "",
      },
    ],
  };

  // Pass cT3Safe via extraPairCandidatesByKey to verify merging too
  const extraPairCandidatesByKey = new Map<string, TransitionScore[]>([
    ["MixedTrack->TrackC", [cT3Safe]],
  ]);

  const batchRes = buildBatchTargetedCorrectionPlan(
    plan,
    [
      { transitionId: "T2", preset: "switch_section_pair" },
      { transitionId: "T3", preset: "switch_section_pair" },
    ],
    { design, context, extraPairCandidatesByKey },
  );

  assert.ok(batchRes.plan, "adjacent switch_section_pair batch must succeed");
  const t2Out = batchRes.plan.transitions[1];
  const t3Out = batchRes.plan.transitions[2];
  assert.equal(t2Out.toEntrySec, 50, "T2 must reject starving alt (75s) and pick safe alt (50s)");
  assert.equal(t3Out.fromExitSec, 112, "T3 must reject inverting alt (45s) and pick safe alt (112s)");
  assert.ok(
    t3Out.fromExitSec - t2Out.toEntrySec >= 24,
    `MixedTrack must not collapse or invert (got ${t3Out.fromExitSec - t2Out.toEntrySec}s)`,
  );
  assert.deepEqual(
    validateArrangementContext(batchRes.plan, context),
    [],
    "resulting batch plan must have 0 validateArrangementContext errors",
  );

  // Fallback test: when NO collision-free alternate exists for T3 (cT3Safe already tried),
  // T3 must cleanly fall back to a non-boundary preset and record it in fallbackFixes.
  const triedCandidateIdsByTransitionId = new Map<string, Set<string>>([
    ["T3", new Set([createTransitionCandidateAuthority(cT3Safe)])],
  ]);
  const fallbackRes = buildBatchTargetedCorrectionPlan(
    plan,
    [
      { transitionId: "T2", preset: "switch_section_pair" },
      {
        transitionId: "T3",
        preset: "switch_section_pair",
        issue: "Loudness jump across MixedTrack exit",
      },
    ],
    {
      design,
      context,
      extraPairCandidatesByKey,
      triedCandidateIdsByTransitionId,
    },
  );

  assert.ok(fallbackRes.plan, "batch with T3 fallback must still return a valid plan");
  const t3Fix = fallbackRes.appliedFixes.find((f) => f.transitionId === "T3");
  assert.ok(t3Fix, "T3 should have an applied fallback fix");
  assert.equal(t3Fix.usedFallback, true);
  assert.equal(
    t3Fix.appliedPreset,
    "level_match_seam",
    "loudness-related switch fallback must choose level_match_seam",
  );
  assert.equal(fallbackRes.fallbackFixes.length, 1);
  assert.equal(
    fallbackRes.plan.transitions[2].fromExitSec,
    90,
    "T3 fallback must keep boundaries unchanged and non-colliding",
  );
  assert.deepEqual(validateArrangementContext(fallbackRes.plan, context), []);

  // Non-loudness fallback when no alternate exists -> ghost_room (when room permits)
  const nonLoudnessFallbackRes = buildBatchTargetedCorrectionPlan(
    plan,
    [{ transitionId: "T3", preset: "switch_section_pair", issue: "Rough seam" }],
    {
      design,
      context,
      extraPairCandidatesByKey,
      triedCandidateIdsByTransitionId: new Map([
        [
          "T3",
          new Set([
            createTransitionCandidateAuthority(cT3Safe),
            createTransitionCandidateAuthority(cT3Inverting),
          ]),
        ],
      ]),
    },
  );
  assert.ok(nonLoudnessFallbackRes.plan);
  const t3NonLoud = nonLoudnessFallbackRes.appliedFixes.find(
    (f) => f.transitionId === "T3",
  );
  assert.equal(t3NonLoud?.usedFallback, true);
  assert.equal(t3NonLoud?.appliedPreset, "ghost_room");
}

// ============================================================================
// 3. Magic-Bridge Availability Guard on a Short 5s Middle Segment
// ============================================================================
{
  const durations = new Map<string, number>([
    ["A", 180],
    ["ShortMid", 180],
    ["C", 180],
  ]);

  const shortMidPlan: ArrangementPlan = {
    schemaVersion: 1,
    arrangementVersion: 1,
    projectId: "magic-room-test",
    strategy: "test",
    orderedTrackIds: ["A", "ShortMid", "C"],
    confidence: 0.9,
    warnings: [],
    transitions: [
      {
        transitionId: "T1",
        fromTrackId: "A",
        fromSectionId: "a-1",
        toTrackId: "ShortMid",
        toSectionId: "m-1",
        fromExitSec: 60,
        toEntrySec: 40,
        duration: 4.5,
        style: "smooth_blend",
        beatAlign: true,
        executionPermissions: FULL_PERMISSIONS,
        notes: "",
      },
      {
        // ShortMid only plays [40..45] = 5.0 seconds!
        transitionId: "T2",
        fromTrackId: "ShortMid",
        fromSectionId: "m-1",
        toTrackId: "C",
        toSectionId: "c-1",
        fromExitSec: 45,
        toEntrySec: 20,
        duration: 4.5,
        style: "smooth_blend",
        beatAlign: true,
        executionPermissions: FULL_PERMISSIONS,
        notes: "",
      },
    ],
  };

  assert.equal(
    hasMagicBridgeSegmentRoom(shortMidPlan, 1, 4.5, durations, "baton_pass"),
    false,
    "baton_pass must be rejected on a 5s middle segment",
  );
  assert.equal(
    hasMagicBridgeSegmentRoom(shortMidPlan, 1, 4.5, durations, "pivot_note"),
    false,
    "pivot_note must be rejected on a 5s middle segment shared with 4.5s neighbor",
  );
  assert.equal(
    hasMagicBridgeSegmentRoom(shortMidPlan, 1, 4.5, durations, "ghost_room"),
    false,
    "ghost_room must be rejected on a 5s middle segment",
  );
  assert.equal(
    hasMagicBridgeSegmentRoom(shortMidPlan, 1, 4.5, durations, "tape_brake"),
    false,
    "tape_brake must be rejected on a 5s middle segment",
  );

  // Roomy middle segment (40s) should pass for all 4 magic styles
  const roomyPlan: ArrangementPlan = {
    ...shortMidPlan,
    transitions: [
      shortMidPlan.transitions[0],
      { ...shortMidPlan.transitions[1], fromExitSec: 80 },
    ],
  };
  for (const magicStyle of ["baton_pass", "pivot_note", "ghost_room", "tape_brake"] as const) {
    assert.equal(
      hasMagicBridgeSegmentRoom(roomyPlan, 1, 4.5, durations, magicStyle),
      true,
      `${magicStyle} should be allowed on a 40s middle segment`,
    );
  }

  // Batch planner fallback on short 5s middle segment:
  // baton_pass -> shorter_crossfade, pivot_note -> beat_aligned
  const batonFallback = buildBatchTargetedCorrectionPlan(
    shortMidPlan,
    [{ transitionId: "T2", preset: "baton_pass" }],
    {
      context: {
        trackIds: new Set(["A", "ShortMid", "C"]),
        sectionsById: new Map([
          ["a-1", { trackId: "A", startSec: 0, endSec: 180 }],
          ["m-1", { trackId: "ShortMid", startSec: 0, endSec: 180 }],
          ["c-1", { trackId: "C", startSec: 0, endSec: 180 }],
        ]),
        durationsByTrackId: durations,
      },
    },
  );
  assert.ok(batonFallback.plan);
  assert.equal(batonFallback.appliedFixes[0].usedFallback, true);
  assert.equal(batonFallback.appliedFixes[0].appliedPreset, "shorter_crossfade");
  assert.equal(batonFallback.plan.transitions[1].style, "smooth_blend");
  assert.equal(batonFallback.plan.transitions[1].duration, 4.0);

  const pivotFallback = buildBatchTargetedCorrectionPlan(
    shortMidPlan,
    [{ transitionId: "T2", preset: "pivot_note" }],
    {
      context: {
        trackIds: new Set(["A", "ShortMid", "C"]),
        sectionsById: new Map([
          ["a-1", { trackId: "A", startSec: 0, endSec: 180 }],
          ["m-1", { trackId: "ShortMid", startSec: 0, endSec: 180 }],
          ["c-1", { trackId: "C", startSec: 0, endSec: 180 }],
        ]),
        durationsByTrackId: durations,
      },
    },
  );
  assert.ok(pivotFallback.plan);
  assert.equal(pivotFallback.appliedFixes[0].usedFallback, true);
  assert.equal(pivotFallback.appliedFixes[0].appliedPreset, "beat_aligned");
  assert.equal(pivotFallback.plan.transitions[1].style, "beat_aligned");
}

// ============================================================================
// 4. reconcileSelectiveRollback (Independent + Coupled Neighbor Atomicity)
// ============================================================================
{
  const redLoudness: SeamClassificationInput = {
    ai: {
      smoothnessPercent: 52,
      deadAirProb: 0.08,
      loudnessJumpProb: 0.72,
      vocalClashProb: 0.08,
      rhythmClashProb: 0.08,
    },
    pcm: { loudnessJumpDb: 7.4, silenceRatio: 0.02, longestSilenceSec: 0.1 },
    style: "smooth_blend",
  };
  const greenFixed: SeamClassificationInput = {
    ai: {
      smoothnessPercent: 86,
      deadAirProb: 0.05,
      loudnessJumpProb: 0.12,
      vocalClashProb: 0.06,
      rhythmClashProb: 0.05,
    },
    pcm: { loudnessJumpDb: 1.5, silenceRatio: 0.01, longestSilenceSec: 0.05 },
    style: "smooth_blend",
  };
  const worseRegressed: SeamClassificationInput = {
    ai: {
      smoothnessPercent: 40,
      deadAirProb: 0.15,
      loudnessJumpProb: 0.85,
      vocalClashProb: 0.1,
      rhythmClashProb: 0.1,
    },
    pcm: { loudnessJumpDb: 9.2, silenceRatio: 0.04, longestSilenceSec: 0.2 },
    style: "smooth_blend",
  };

  // (4a) Independent seams: keep improved T2, revert regressed T5
  const ids6 = ["S1", "S2", "S3", "S4", "S5", "S6"];
  const beforeIndependent: ArrangementPlan = {
    schemaVersion: 1,
    arrangementVersion: 1,
    projectId: "rollback-indep",
    strategy: "test",
    orderedTrackIds: ids6,
    confidence: 0.9,
    warnings: [],
    transitions: [0, 1, 2, 3, 4].map((i) => ({
      transitionId: `T${i + 1}`,
      fromTrackId: ids6[i],
      fromSectionId: `${ids6[i]}-main`,
      toTrackId: ids6[i + 1],
      toSectionId: `${ids6[i + 1]}-main`,
      fromExitSec: 90,
      toEntrySec: 25,
      duration: 4,
      style: "smooth_blend" as const,
      beatAlign: true,
      executionPermissions: FULL_PERMISSIONS,
      notes: "",
    })),
  };

  const afterIndependent: ArrangementPlan = {
    ...beforeIndependent,
    arrangementVersion: 2,
    transitions: beforeIndependent.transitions.map((t) => {
      if (t.transitionId === "T2") {
        return { ...t, duration: 4.5, notes: "[preset:level_match_seam]" };
      }
      if (t.transitionId === "T5") {
        return { ...t, duration: 4.5, notes: "[preset:level_match_seam]" };
      }
      return t;
    }),
  };

  const indepContext: SpecialistContext = {
    trackIds: new Set(ids6),
    sectionsById: new Map(
      ids6.map((id) => [`${id}-main`, { trackId: id, startSec: 0, endSec: 180 }]),
    ),
    durationsByTrackId: new Map(ids6.map((id) => [id, 180])),
  };

  const indepRes = reconcileSelectiveRollback({
    beforePlan: beforeIndependent,
    afterPlan: afterIndependent,
    editedTransitionIds: ["T2", "T5"],
    comparisons: [
      { transitionId: "T2", before: redLoudness, after: greenFixed },
      { transitionId: "T5", before: redLoudness, after: worseRegressed },
    ],
    context: indepContext,
  });

  assert.deepEqual(indepRes.keptTransitionIds, ["T2"]);
  assert.deepEqual(indepRes.revertedTransitionIds, ["T5"]);
  assert.deepEqual(indepRes.coupledRevertIds, []);
  assert.equal(indepRes.decisionsById.T2.decision, "keep");
  assert.equal(indepRes.decisionsById.T5.decision, "revert");
  assert.equal(
    indepRes.plan.transitions[1].notes,
    "[preset:level_match_seam]",
    "improved T2 must be kept from afterPlan",
  );
  assert.equal(
    indepRes.plan.transitions[4].notes,
    "",
    "regressed T5 must be restored from beforePlan",
  );
  assert.deepEqual(validateArrangementContext(indepRes.plan, indepContext), []);

  // (4b) Coupled neighbors: reverting boundary-changed T2 collides with kept T3 ->
  // T3 must be atomically reverted as well so validateArrangementContext has 0 errors!
  const coupledTracks = ["A", "B", "Mixed", "C"];
  const coupledSections = coupledTracks.map((id) => ({
    id: `${id}-main`,
    trackId: id,
    startSec: 0,
    endSec: 180,
  }));
  const beforeCoupled: ArrangementPlan = {
    schemaVersion: 1,
    arrangementVersion: 1,
    projectId: "rollback-coupled",
    strategy: "test",
    orderedTrackIds: coupledTracks,
    confidence: 0.9,
    warnings: [],
    transitions: [
      {
        transitionId: "T1",
        fromTrackId: "A",
        fromSectionId: "A-main",
        toTrackId: "B",
        toSectionId: "B-main",
        fromExitSec: 70,
        toEntrySec: 20,
        duration: 4,
        style: "smooth_blend",
        beatAlign: true,
        notes: "",
      },
      {
        transitionId: "T2",
        fromTrackId: "B",
        fromSectionId: "B-main",
        toTrackId: "Mixed",
        toSectionId: "Mixed-main",
        fromExitSec: 90,
        toEntrySec: 80, // before: enters Mixed at 80s
        duration: 4,
        style: "smooth_blend",
        beatAlign: true,
        notes: "",
      },
      {
        transitionId: "T3",
        fromTrackId: "Mixed",
        fromSectionId: "Mixed-main",
        toTrackId: "C",
        toSectionId: "C-main",
        fromExitSec: 120, // before: exits Mixed at 120s (gap = 40s)
        toEntrySec: 25,
        duration: 4,
        style: "smooth_blend",
        beatAlign: true,
        notes: "",
      },
    ],
  };

  // Both T2 and T3 shifted earlier together in afterPlan (valid together: 65 - 30 = 35s)
  const afterCoupled: ArrangementPlan = {
    ...beforeCoupled,
    arrangementVersion: 2,
    transitions: [
      beforeCoupled.transitions[0],
      { ...beforeCoupled.transitions[1], toEntrySec: 30 },
      { ...beforeCoupled.transitions[2], fromExitSec: 65 },
    ],
  };

  const coupledContext: SpecialistContext = {
    trackIds: new Set(coupledTracks),
    sectionsById: new Map(
      coupledSections.map((s) => [
        s.id,
        { trackId: s.trackId, startSec: s.startSec, endSec: s.endSec },
      ]),
    ),
    durationsByTrackId: new Map(coupledTracks.map((id) => [id, 180])),
  };
  assert.deepEqual(validateArrangementContext(beforeCoupled, coupledContext), []);
  assert.deepEqual(validateArrangementContext(afterCoupled, coupledContext), []);

  // T2 regresses (revert -> toEntrySec=80), T3 improves (keep -> fromExitSec=65):
  // 65 - 80 = -15s collision on Mixed -> T3 must be atomically coupled-reverted!
  const coupledRes = reconcileSelectiveRollback({
    beforePlan: beforeCoupled,
    afterPlan: afterCoupled,
    editedTransitionIds: ["T2", "T3"],
    comparisons: [
      { transitionId: "T2", before: redLoudness, after: worseRegressed },
      { transitionId: "T3", before: redLoudness, after: greenFixed },
    ],
    context: coupledContext,
  });

  assert.equal(coupledRes.decisionsById.T2.decision, "revert");
  assert.equal(coupledRes.decisionsById.T3.decision, "keep");
  assert.deepEqual(coupledRes.keptTransitionIds, []);
  assert.deepEqual(coupledRes.coupledRevertIds, ["T3"]);
  assert.deepEqual(coupledRes.revertedTransitionIds, ["T2", "T3"]);
  assert.equal(coupledRes.plan.transitions[1].toEntrySec, 80);
  assert.equal(coupledRes.plan.transitions[2].fromExitSec, 120);
  assert.deepEqual(
    validateArrangementContext(coupledRes.plan, coupledContext),
    [],
    "coupled rollback must produce 0 validateArrangementContext errors",
  );
}

// ============================================================================
// 5. selectNextEscalationFixes (No Repeats, Even/Odd Adjacency, Demucs & Budgets)
// ============================================================================
{
  const makeRedHealth = (
    defect: "dead_air" | "loudness_jump" | "vocal_clash" | "rhythm_clash" | "rough",
    smoothnessPercent: number,
  ) => {
    const input: SeamClassificationInput = {
      ai: {
        smoothnessPercent,
        deadAirProb: defect === "dead_air" ? 0.75 : 0.05,
        loudnessJumpProb: defect === "loudness_jump" ? 0.75 : 0.05,
        vocalClashProb: defect === "vocal_clash" ? 0.75 : 0.05,
        rhythmClashProb: defect === "rhythm_clash" ? 0.75 : 0.05,
      },
      style: "smooth_blend",
    };
    const health = classifySeamHealth(input);
    assert.equal(health.tone, "bad");
    assert.equal(health.primaryDefect, defect);
    return health;
  };

  // (5a) Never repeats tried presets + Even/Odd adjacency heuristic for switch_section_pair
  // dead_air ladder: ["trim_dead_air", "shorter_crossfade", "switch_section_pair", "reset_moment"]
  // Adjacent seams T1 (index 0, SQI lower), T2 (index 1, SQI higher), T3 (index 2, non-adjacent to T1)
  const triedAlreadyAtSwitch = new Map<string, Set<CorrectionPreset>>([
    ["T1", new Set(["trim_dead_air", "shorter_crossfade"])],
    ["T2", new Set(["trim_dead_air", "shorter_crossfade"])],
    ["T3", new Set(["trim_dead_air", "shorter_crossfade"])],
  ]);

  const adjSelect = selectNextEscalationFixes({
    seams: [
      {
        transitionId: "T1",
        transitionIndex: 0,
        health: makeRedHealth("dead_air", 30), // lowest SQI -> gets switch_section_pair
      },
      {
        transitionId: "T2",
        transitionIndex: 1,
        health: makeRedHealth("dead_air", 48), // neighbor of T1 -> must NOT get switch_section_pair
      },
      {
        transitionId: "T3",
        transitionIndex: 2,
        health: makeRedHealth("dead_air", 36), // non-adjacent to T1 -> CAN get switch_section_pair
      },
    ],
    triedPresetsByTransitionId: triedAlreadyAtSwitch,
    budgetUsage: createEmptyBudgetUsage(),
    passIndex: 1,
  });

  const byId = new Map(adjSelect.fixes.map((f) => [f.transitionId, f.preset]));
  assert.equal(byId.get("T1"), "switch_section_pair");
  assert.equal(byId.get("T3"), "switch_section_pair");
  assert.equal(
    byId.get("T2"),
    "reset_moment",
    "adjacent neighbor T2 must skip switch_section_pair and pick next non-boundary preset",
  );
  // Ensure no tried preset was repeated
  for (const fix of adjSelect.fixes) {
    assert.equal(
      triedAlreadyAtSwitch.get(fix.transitionId)?.has(fix.preset),
      false,
      "must never repeat an already-tried preset",
    );
  }

  // (5b) Deferral when neighbor ONLY has switch_section_pair left
  const onlySwitchLeft = new Map<string, Set<CorrectionPreset>>([
    ["T1", new Set(["trim_dead_air", "shorter_crossfade", "reset_moment"])],
    ["T2", new Set(["trim_dead_air", "shorter_crossfade", "reset_moment"])],
  ]);
  const adjDefer = selectNextEscalationFixes({
    seams: [
      { transitionId: "T1", transitionIndex: 0, health: makeRedHealth("dead_air", 30) },
      { transitionId: "T2", transitionIndex: 1, health: makeRedHealth("dead_air", 46) },
    ],
    triedPresetsByTransitionId: onlySwitchLeft,
    budgetUsage: createEmptyBudgetUsage(),
    passIndex: 1,
  });
  assert.equal(adjDefer.fixes.length, 1);
  assert.equal(adjDefer.fixes[0].transitionId, "T1");
  assert.equal(adjDefer.fixes[0].preset, "switch_section_pair");
  assert.equal(adjDefer.deferred.length, 1);
  assert.equal(adjDefer.deferred[0].transitionId, "T2");

  // (5c) baton_pass deferred out of Pass 1 (passIndex = 0) & capped at maxDemucsRunsGlobal = 2 on Pass 2
  // vocal_clash ladder: ["shorter_crossfade", "baton_pass", "switch_section_pair", "reset_moment"]
  const vocalSeams = [
    { transitionId: "V1", transitionIndex: 0, health: makeRedHealth("vocal_clash", 25) },
    { transitionId: "V2", transitionIndex: 2, health: makeRedHealth("vocal_clash", 32) },
    { transitionId: "V3", transitionIndex: 4, health: makeRedHealth("vocal_clash", 40) },
  ];
  const vocalTried = new Map<string, Set<CorrectionPreset>>([
    ["V1", new Set(["shorter_crossfade"])],
    ["V2", new Set(["shorter_crossfade"])],
    ["V3", new Set(["shorter_crossfade"])],
  ]);

  const pass1Vocal = selectNextEscalationFixes({
    seams: vocalSeams,
    triedPresetsByTransitionId: vocalTried,
    budgetUsage: createEmptyBudgetUsage(),
    passIndex: 0, // Pass 1 -> must defer baton_pass!
  });
  assert.equal(
    pass1Vocal.plannedDemucsRuns,
    0,
    "Pass 1 must never schedule baton_pass (Demucs)",
  );
  assert.ok(
    pass1Vocal.fixes.every((f) => f.preset !== "baton_pass"),
    "baton_pass must be deferred out of Pass 1",
  );

  const pass2Vocal = selectNextEscalationFixes({
    seams: vocalSeams,
    triedPresetsByTransitionId: vocalTried,
    budgetUsage: createEmptyBudgetUsage(),
    passIndex: 1, // Pass 2 -> allows up to maxDemucsRunsGlobal = 2
  });
  assert.equal(pass2Vocal.plannedDemucsRuns, AUTO_REPAIR_BUDGET.maxDemucsRunsGlobal);
  const pass2Map = new Map(pass2Vocal.fixes.map((f) => [f.transitionId, f.preset]));
  assert.equal(pass2Map.get("V1"), "baton_pass");
  assert.equal(pass2Map.get("V2"), "baton_pass");
  assert.equal(
    pass2Map.get("V3"),
    "switch_section_pair",
    "3rd seam must skip baton_pass once maxDemucsRunsGlobal (2) is reached",
  );

  // Also check when demucsRunsGlobal is already 1 -> only 1 more baton_pass allowed
  const pass2OneUsed = selectNextEscalationFixes({
    seams: vocalSeams,
    triedPresetsByTransitionId: vocalTried,
    budgetUsage: { ...createEmptyBudgetUsage(), demucsRunsGlobal: 1 },
    passIndex: 1,
  });
  assert.equal(pass2OneUsed.plannedDemucsRuns, 1);
  assert.equal(
    pass2OneUsed.fixes.filter((f) => f.preset === "baton_pass").length,
    1,
  );

  // (5d) Repair render budget cap prioritizes lowest-SQI RED seams first
  const cappedRenderRes = selectNextEscalationFixes({
    seams: [
      { transitionId: "R1", transitionIndex: 0, health: makeRedHealth("loudness_jump", 48) },
      { transitionId: "R2", transitionIndex: 1, health: makeRedHealth("loudness_jump", 22) },
      { transitionId: "R3", transitionIndex: 2, health: makeRedHealth("loudness_jump", 35) },
    ],
    triedPresetsByTransitionId: new Map(),
    budgetUsage: {
      ...createEmptyBudgetUsage(),
      repairSeamRendersGlobal: AUTO_REPAIR_BUDGET.maxRepairSeamRendersGlobal - 2,
    },
    passIndex: 0,
  });
  assert.equal(cappedRenderRes.fixes.length, 2, "must cap to remaining 2 seam renders");
  assert.deepEqual(
    cappedRenderRes.fixes.map((f) => f.transitionId),
    ["R2", "R3"],
    "must prioritize lowest-SQI RED seams first",
  );
  assert.equal(cappedRenderRes.deferred.length, 1);
  assert.equal(cappedRenderRes.deferred[0].transitionId, "R1");

  // (5e) Hard global budget stops: passes, wall-clock, AI calls
  const stoppedPassesPerJourney = selectNextEscalationFixes({
    seams: vocalSeams,
    triedPresetsByTransitionId: new Map(),
    budgetUsage: {
      ...createEmptyBudgetUsage(),
      seamPassesCurrentJourney: AUTO_REPAIR_BUDGET.maxSeamPassesPerJourney,
    },
    passIndex: 3,
  });
  assert.equal(stoppedPassesPerJourney.fixes.length, 0);
  assert.equal(
    stoppedPassesPerJourney.budgetStopReason,
    "maxSeamPassesPerJourney reached",
  );

  const stoppedPassesGlobal = selectNextEscalationFixes({
    seams: vocalSeams,
    triedPresetsByTransitionId: new Map(),
    budgetUsage: {
      ...createEmptyBudgetUsage(),
      seamPassesGlobal: AUTO_REPAIR_BUDGET.maxSeamPassesGlobal,
    },
    passIndex: 0,
  });
  assert.equal(stoppedPassesGlobal.fixes.length, 0);
  assert.equal(stoppedPassesGlobal.budgetStopReason, "maxSeamPassesGlobal reached");

  const stoppedRepairClock = selectNextEscalationFixes({
    seams: vocalSeams,
    triedPresetsByTransitionId: new Map(),
    budgetUsage: {
      ...createEmptyBudgetUsage(),
      repairWallClockMs: AUTO_REPAIR_BUDGET.maxRepairWallClockMsGlobal,
    },
    passIndex: 0,
  });
  assert.equal(stoppedRepairClock.fixes.length, 0);
  assert.equal(
    stoppedRepairClock.budgetStopReason,
    "maxRepairWallClockMsGlobal reached",
  );

  const stoppedTotalClock = selectNextEscalationFixes({
    seams: vocalSeams,
    triedPresetsByTransitionId: new Map(),
    budgetUsage: {
      ...createEmptyBudgetUsage(),
      totalCycleWallClockMs: AUTO_REPAIR_BUDGET.maxTotalCycleWallClockMsGlobal,
    },
    passIndex: 0,
  });
  assert.equal(stoppedTotalClock.fixes.length, 0);
  assert.equal(
    stoppedTotalClock.budgetStopReason,
    "maxTotalCycleWallClockMsGlobal reached",
  );

  const stoppedAiSeam = selectNextEscalationFixes({
    seams: vocalSeams,
    triedPresetsByTransitionId: new Map(),
    budgetUsage: {
      ...createEmptyBudgetUsage(),
      aiRepairSeamCalls: AUTO_REPAIR_BUDGET.maxAiSeamScoringCallsGlobal,
    },
    passIndex: 0,
  });
  assert.equal(stoppedAiSeam.fixes.length, 0);
  assert.equal(
    stoppedAiSeam.budgetStopReason,
    "maxAiSeamScoringCallsGlobal reached",
  );

  const stoppedAiTotal = selectNextEscalationFixes({
    seams: vocalSeams,
    triedPresetsByTransitionId: new Map(),
    budgetUsage: {
      ...createEmptyBudgetUsage(),
      aiInitialSeamCalls: 20,
      aiWholeMixCalls: 20,
      aiProviderRetries: 8,
    },
    passIndex: 0,
  });
  assert.equal(stoppedAiTotal.fixes.length, 0);
  assert.equal(stoppedAiTotal.budgetStopReason, "maxAiCallsTotalGlobal reached");
}

console.log("batchTargetedCorrection.test.ts: ALL PASS");
