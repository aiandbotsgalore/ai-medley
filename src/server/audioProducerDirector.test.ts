import assert from "node:assert/strict";
import {
  buildMedleyDesignPayload,
  buildTrackIntelligence,
} from "../engine/medleyIntelligence";
import {
  createTransitionCandidateAuthority,
  type ArrangementPlan,
} from "../types/specialistWorkflow";
import {
  AUDIO_PRODUCER_AGY_MODELS,
  AUDIO_PRODUCER_GEMINI_MODELS,
  AUDIO_PRODUCER_STRATEGY_LABEL,
  AudioProducerError,
  compileValidatedProducerPlan,
  expandAuthoritativePairCandidates,
  runAudioProducerDirector,
  type ProducerSeamContext,
} from "./audioProducerDirector";

const tracks = [
  buildTrackIntelligence({
    trackId: "track-1",
    filename: "FadeLIV3.wav",
    analysis: {
      source: "local-ffmpeg",
      duration: 210,
      meanVolumeDb: -14,
      maxVolumeDb: -1,
      estimatedBpm: 150,
      silence: [{ start: 0, end: 0.5, duration: 0.5 }],
      energyCurve: [25, 45, 72, 85, 82, 76, 68, 55, 42, 20],
      candidateSections: [
        { start: 30, end: 85, energy: 78 },
        { start: 105, end: 165, energy: 84 },
      ],
    },
  }),
  buildTrackIntelligence({
    trackId: "track-2",
    filename: "bush online.wav",
    analysis: {
      source: "local-ffmpeg",
      duration: 180,
      meanVolumeDb: -14,
      maxVolumeDb: -1,
      estimatedBpm: 152,
      silence: [{ start: 0, end: 0.5, duration: 0.5 }],
      energyCurve: [22, 48, 76, 84, 80, 74, 65, 50, 35, 18],
      candidateSections: [
        { start: 25, end: 75, energy: 80 },
        { start: 95, end: 145, energy: 82 },
      ],
    },
  }),
  buildTrackIntelligence({
    trackId: "track-3",
    filename: "SAVMIRROR.mp3",
    analysis: {
      source: "local-ffmpeg",
      duration: 195,
      meanVolumeDb: -14,
      maxVolumeDb: -1,
      estimatedBpm: 154,
      silence: [{ start: 0, end: 0.5, duration: 0.5 }],
      energyCurve: [20, 50, 78, 88, 86, 78, 66, 52, 34, 15],
      candidateSections: [
        { start: 28, end: 82, energy: 82 },
        { start: 100, end: 155, energy: 85 },
      ],
    },
  }),
];

const design = buildMedleyDesignPayload({
  tracks,
  userConstraints: {
    style: "smooth-transitions",
    targetDurationMinutes: 4,
    crossfadeDurationSeconds: 5,
  },
  maxTransitions: 24,
});

// 1. expandAuthoritativePairCandidates must find mid-song options & keep current candidate
const pair1Alts = expandAuthoritativePairCandidates({
  design,
  trackIntelligence: tracks,
  fromTrackId: "track-1",
  toTrackId: "track-2",
  limit: 8,
});
assert.ok(pair1Alts.length >= 2, "must expand multiple locally measured candidates for track-1 -> track-2");

const pair2Alts = expandAuthoritativePairCandidates({
  design,
  trackIntelligence: tracks,
  fromTrackId: "track-2",
  toTrackId: "track-3",
  limit: 8,
});
assert.ok(pair2Alts.length >= 2, "must expand multiple locally measured candidates for track-2 -> track-3");

const baseT1Alt = pair1Alts[pair1Alts.length - 1];
const betterT1Alt = pair1Alts[0];
const baseT2Alt = pair2Alts[0];

const basePlan: ArrangementPlan = {
  schemaVersion: 1,
  arrangementVersion: 1,
  projectId: "producer-unit",
  strategy: "Locally validated arrangement option",
  orderedTrackIds: ["track-1", "track-2", "track-3"],
  transitions: [
    {
      transitionId: "validated-transition-1",
      transitionCandidateId: baseT1Alt.candidateId,
      fromTrackId: baseT1Alt.candidate.fromTrackId,
      fromSectionId: baseT1Alt.candidate.fromSectionId,
      toTrackId: baseT1Alt.candidate.toTrackId,
      toSectionId: baseT1Alt.candidate.toSectionId,
      fromExitSec: baseT1Alt.candidate.fromExitSec,
      toEntrySec: baseT1Alt.candidate.toEntrySec,
      duration: 0.6,
      style: "dramatic_cut",
      beatAlign: false,
      notes: "initial cut",
    },
    {
      transitionId: "validated-transition-2",
      transitionCandidateId: baseT2Alt.candidateId,
      fromTrackId: baseT2Alt.candidate.fromTrackId,
      fromSectionId: baseT2Alt.candidate.fromSectionId,
      toTrackId: baseT2Alt.candidate.toTrackId,
      toSectionId: baseT2Alt.candidate.toSectionId,
      fromExitSec: baseT2Alt.candidate.fromExitSec,
      toEntrySec: baseT2Alt.candidate.toEntrySec,
      duration: 5,
      style: "harmonic_blend",
      beatAlign: true,
      notes: "good reference",
    },
  ],
  confidence: 0.85,
  warnings: [],
};

const seams: ProducerSeamContext[] = [
  {
    transitionIndex: 0,
    transitionNumber: 1,
    transitionId: "validated-transition-1",
    fromTrackId: "track-1",
    fromTrackName: "FadeLIV3.wav",
    fromDurationSec: 210,
    fromBpm: 150,
    fromKey: "F major",
    toTrackId: "track-2",
    toTrackName: "bush online.wav",
    toDurationSec: 180,
    toBpm: 152,
    toKey: "F major",
    currentCandidateId: baseT1Alt.candidateId,
    currentFromExitSec: baseT1Alt.candidate.fromExitSec,
    currentToEntrySec: baseT1Alt.candidate.toEntrySec,
    currentDuration: 0.6,
    currentStyle: "dramatic_cut",
    currentBeatAlign: false,
    rating: "redo",
    measuredQuality: { loudnessJumpDb: 6.4, seamEnergyDip: 0.48, spectralShock: 0.21 },
    clipAvailable: true,
    alternatives: pair1Alts,
  },
  {
    transitionIndex: 1,
    transitionNumber: 2,
    transitionId: "validated-transition-2",
    fromTrackId: "track-2",
    fromTrackName: "bush online.wav",
    fromDurationSec: 180,
    fromBpm: 152,
    fromKey: "F major",
    toTrackId: "track-3",
    toTrackName: "SAVMIRROR.mp3",
    toDurationSec: 195,
    toBpm: 154,
    toKey: "F major",
    currentCandidateId: baseT2Alt.candidateId,
    currentFromExitSec: baseT2Alt.candidate.fromExitSec,
    currentToEntrySec: baseT2Alt.candidate.toEntrySec,
    currentDuration: 5,
    currentStyle: "harmonic_blend",
    currentBeatAlign: true,
    rating: "keep",
    measuredQuality: { loudnessJumpDb: 0.1, seamEnergyDip: 0.12, spectralShock: 0.009 },
    clipAvailable: true,
    alternatives: pair2Alts,
  },
];

// 2. compileValidatedProducerPlan locks user-rated "keep" (T2) even if model tries to touch it,
//    revises T1 to a real locally measured candidate + smooth DJ blend, and enforces non-overlap!
const compiled = compileValidatedProducerPlan({
  sessionId: "producer-unit",
  basePlan,
  nextArrangementVersion: 2,
  seams,
  modelResponse: {
    overallDiagnosis: "T1 was a harsh 0.6s cut, while T2 blended smoothly mid-groove.",
    referenceLesson: "T2 succeeded with a 5s harmonic blend between active sections.",
    transitionDecisions: [
      {
        transitionId: "validated-transition-1",
        action: "revise",
        candidateId: betterT1Alt.candidateId,
        style: "harmonic_blend",
        duration: 5.5,
        beatAlign: true,
        trimDeadAir: true,
        heardIssue: "Abrupt 0.6s cut right before the snare hit.",
        plannedFix: "Switch to mid-song 5.5s harmonic blend matching T2.",
      },
      {
        transitionId: "validated-transition-2",
        action: "revise", // User marked "keep" — must be overridden to locked keep!
        candidateId: "invented-fake-candidate-id",
        style: "dramatic_cut",
        duration: 1.0,
        beatAlign: false,
        heardIssue: "Ignored because user locked T2.",
        plannedFix: "Ignored.",
      },
    ],
  },
});

assert.equal(compiled.proposedPlan.strategy, AUDIO_PRODUCER_STRATEGY_LABEL);
assert.equal(compiled.proposedPlan.arrangementVersion, 2);
assert.equal(compiled.proposedPlan.transitions[0].style, "harmonic_blend");
assert.equal(compiled.proposedPlan.transitions[0].duration, 5.5);
assert.equal(compiled.proposedPlan.transitions[0].transitionCandidateId, betterT1Alt.candidateId);
assert.match(compiled.proposedPlan.transitions[0].notes, /\[preset:trim_dead_air\]/);
assert.equal(compiled.changes[1].action, "keep", "explicit user keep rating must lock T2");
assert.equal(
  compiled.proposedPlan.transitions[1].style,
  "harmonic_blend",
  "locked T2 style must stay untouched",
);
assert.equal(
  compiled.proposedPlan.transitions[1].duration,
  5,
  "locked T2 duration must stay untouched",
);
assert.ok(
  compiled.proposedPlan.transitions[1].fromExitSec -
    compiled.proposedPlan.transitions[0].toEntrySec >=
    5.5,
  "intermediate track-2 segment must never collapse below crossfade duration",
);
assert.ok(
  compiled.expandedCandidates.some(
    (c) => createTransitionCandidateAuthority(c) === betterT1Alt.candidateId,
  ),
  "expandedCandidates must include every locally measured candidate used in the proposed plan",
);

// 3. Rejects no-op feedback cleanly with HTTP 400 AudioProducerError
assert.throws(
  () =>
    compileValidatedProducerPlan({
      sessionId: "producer-unit",
      basePlan,
      nextArrangementVersion: 2,
      seams: seams.map((s) => ({ ...s, rating: "keep" as const })),
      modelResponse: {
        overallDiagnosis: "Both looked fine.",
        transitionDecisions: seams.map((s) => ({
          transitionId: s.transitionId,
          action: "keep" as const,
          candidateId: s.currentCandidateId,
          style: s.currentStyle,
          duration: s.currentDuration,
          beatAlign: s.currentBeatAlign,
          heardIssue: "No issue.",
          plannedFix: "Keep.",
        })),
      },
    }),
  (err: unknown) => err instanceof AudioProducerError && err.status === 400,
);

// 4. runAudioProducerDirector sends audio clips to Gemini Direct and falls back to OpenRouter on failure
let geminiAttempts = 0;
let openRouterClipsReceived = 0;
const fallbackResult = await runAudioProducerDirector({
  sessionId: "producer-unit",
  candidate: { candidateId: "candidate-001", candidateVersion: 1 },
  basePlan,
  nextArrangementVersion: 2,
  feedback: "T1 was harsh, T2 was great — make T1 sound like T2.",
  seams,
  clips: [
    {
      transitionId: "validated-transition-1",
      transitionNumber: 1,
      label: "T1",
      audioBuffer: Buffer.from("fake-mp3-t1"),
    },
    {
      transitionId: "validated-transition-2",
      transitionNumber: 2,
      label: "T2",
      audioBuffer: Buffer.from("fake-mp3-t2"),
    },
  ],
  geminiRunner: async () => {
    geminiAttempts++;
    throw new Error("Transient Gemini 503");
  },
  openRouterRunner: async ({ clips }) => {
    openRouterClipsReceived = clips.length;
    return {
      text: JSON.stringify({
        overallDiagnosis: "Heard harsh cut on T1; T2 is smooth.",
        referenceLesson: "Match T2's 5s harmonic blend.",
        transitionDecisions: [
          {
            transitionId: "validated-transition-1",
            action: "revise",
            candidateId: betterT1Alt.candidateId,
            style: "harmonic_blend",
            duration: 5.0,
            beatAlign: true,
            heardIssue: "Hard cut on T1.",
            plannedFix: "Replace with 5s harmonic blend.",
          },
          {
            transitionId: "validated-transition-2",
            action: "keep",
            candidateId: baseT2Alt.candidateId,
            style: "harmonic_blend",
            duration: 5.0,
            beatAlign: true,
            heardIssue: "Smooth groove.",
            plannedFix: "Keep locked.",
          },
        ],
      }),
      audioTokens: 1450,
    };
  },
});

assert.equal(AUDIO_PRODUCER_GEMINI_MODELS[0], "gemini-4-neon");
assert.equal(
  (AUDIO_PRODUCER_GEMINI_MODELS as readonly string[]).includes("gemini-3.5-flash-lite"),
  false,
  "AI Producer must not use gemini-3.5-flash-lite",
);
assert.equal(
  geminiAttempts,
  1,
  "must try primary gemini-4-neon direct first, then promote OpenRouter google/gemini-4-neon before stepping down to Flash",
);
assert.equal(openRouterClipsReceived, 2, "OpenRouter fallback must receive both audio clips");
assert.equal(fallbackResult.listeningReceipt.provider, "openrouter");
assert.equal(fallbackResult.listeningReceipt.model, "google/gemini-4-neon");
assert.equal(fallbackResult.listeningReceipt.fallbackUsed, true);
assert.equal(fallbackResult.listeningReceipt.audioTokens, 1450);
assert.equal(fallbackResult.proposedPlan.transitions[0].style, "harmonic_blend");

// 5. When agyRunner is available, runAudioProducerDirector uses agy-cli (gemini-4-neon-medium)
//    first via account auth without spending Gemini API or OpenRouter quota.
assert.equal(AUDIO_PRODUCER_AGY_MODELS[0], "gemini-4-neon-medium");
let agyModelUsed = "";
let fallbackShouldNotBeCalled = false;
const agyResult = await runAudioProducerDirector({
  sessionId: "producer-unit",
  candidate: { candidateId: "candidate-001", candidateVersion: 1 },
  basePlan,
  nextArrangementVersion: 2,
  feedback: "T1 was harsh, T2 was great.",
  seams,
  clips: [
    {
      transitionId: "validated-transition-1",
      transitionNumber: 1,
      label: "T1",
      audioBuffer: Buffer.from("fake-mp3-t1"),
      filePath: "workdir/producer-unit/t1.mp3",
    },
  ],
  agyRunner: async ({ model }) => {
    agyModelUsed = model;
    return {
      text: JSON.stringify({
        overallDiagnosis: "T1 cut abruptly; T2 blended smoothly.",
        referenceLesson: "Use a 5s harmonic blend like T2.",
        transitionDecisions: [
          {
            transitionId: "validated-transition-1",
            action: "revise",
            candidateId: betterT1Alt.candidateId,
            style: "harmonic_blend",
            duration: 5.0,
            beatAlign: true,
            heardIssue: "Hard cut on T1.",
            plannedFix: "Switch to 5s harmonic blend.",
          },
          {
            transitionId: "validated-transition-2",
            action: "keep",
            candidateId: baseT2Alt.candidateId,
            style: "harmonic_blend",
            duration: 5.0,
            beatAlign: true,
            heardIssue: "Smooth groove.",
            plannedFix: "Keep locked.",
          },
        ],
      }),
      audioTokens: 1200,
    };
  },
  geminiRunner: async () => {
    fallbackShouldNotBeCalled = true;
    throw new Error("Should not call Gemini API when agy succeeded");
  },
  openRouterRunner: async () => {
    fallbackShouldNotBeCalled = true;
    throw new Error("Should not call OpenRouter when agy succeeded");
  },
});
assert.equal(agyModelUsed, "gemini-4-neon-medium");
assert.equal(agyResult.listeningReceipt.provider, "agy-cli");
assert.equal(agyResult.listeningReceipt.model, "gemini-4-neon-medium");
assert.equal(agyResult.listeningReceipt.fallbackUsed, false);
assert.equal(fallbackShouldNotBeCalled, false);

console.log("audioProducerDirector tests passed");
