import assert from "node:assert/strict";
import {
  buildMedleyDesignPayload,
  buildTrackIntelligence,
  buildTransitionMatrix,
  detectChordCadence,
  evaluateSectionPair,
  scoreTempoCompatibility,
  validateAiMedleyPlan,
} from "./medleyIntelligence";

const trackA = buildTrackIntelligence({
  trackId: "track_01",
  filename: "soft-open.wav",
  analysis: {
    source: "local-ffmpeg",
    duration: 180,
    meanVolumeDb: -22,
    maxVolumeDb: -3,
    estimatedBpm: 92,
    silence: [
      { start: 0, end: 1.5, duration: 1.5 },
      { start: 170, end: 180, duration: 10 },
    ],
    energyCurve: [12, 14, 18, 25, 35, 42, 48, 52, 45, 40, 30, 20],
    candidateSections: [{ start: 65, end: 95, energy: 76 }],
  },
});

const trackB = buildTrackIntelligence({
  trackId: "track_02",
  filename: "big-hook.wav",
  analysis: {
    source: "local-ffmpeg",
    duration: 210,
    meanVolumeDb: -18,
    maxVolumeDb: -1,
    estimatedBpm: 104,
    silence: [{ start: 100, end: 103, duration: 3 }],
    energyCurve: [20, 28, 44, 65, 84, 92, 88, 76, 64, 50, 42, 35],
    candidateSections: [
      { start: 70, end: 112, energy: 92 },
      { start: 150, end: 188, energy: 86 },
    ],
  },
});

const trackC = buildTrackIntelligence({
  trackId: "track_03",
  filename: "reset-finale.wav",
  analysis: {
    source: "local-ffmpeg",
    duration: 160,
    meanVolumeDb: -20,
    maxVolumeDb: -2,
    estimatedBpm: null,
    silence: [{ start: 42, end: 48, duration: 6 }],
    energyCurve: [8, 12, 18, 24, 30, 26, 22, 45, 68, 86, 94, 88],
    candidateSections: [{ start: 110, end: 155, energy: 94 }],
  },
});

assert.equal(trackA.profile.trackId, "track_01");
assert.equal(
  trackA.localFacts.every((fact) => fact.kind === "local_fact"),
  true,
);
assert.equal(
  trackA.heuristicGuesses.every((guess) => guess.kind === "heuristic_guess"),
  true,
);
assert.ok(
  trackB.rankedHookCandidates[0].scores.hookStrength >
    trackA.rankedHookCandidates[0].scores.hookStrength,
);
assert.ok(trackC.warnings.includes("tempo_estimate_missing_or_uncertain"));

for (const score of trackB.sectionScores) {
  assert.equal(typeof score.reason, "string");
  assert.ok(score.confidence >= 0 && score.confidence <= 1);
  assert.ok(Array.isArray(score.factsUsed));
  assert.ok(Array.isArray(score.warnings));
}

const matrix = buildTransitionMatrix([trackA, trackB, trackC]);
assert.ok(matrix.length >= 6);
assert.ok(matrix[0].score >= matrix[matrix.length - 1].score);
assert.ok(matrix.every((item) => item.fromTrackId !== item.toTrackId));
assert.ok(matrix.every((item) => item.confidence >= 0 && item.confidence <= 1));
assert.ok(
  matrix.every(
    (item) =>
      typeof item.scores.phraseAlignment === "number" &&
      typeof item.scores.vocalCollisionRisk === "number",
  ),
);

function awareTrack(
  trackId: string,
  vocalPresenceProbability: number,
  vocalConfidence: number,
  tonal: {
    globalKeyEstimate?: string;
    localKeyEstimate?: string;
    localScale?: "major" | "minor";
    localChordEstimate?: string;
  } = {},
) {
  const globalKeyEstimate = tonal.globalKeyEstimate ?? "C major";
  const localKeyEstimate = tonal.localKeyEstimate ?? globalKeyEstimate;
  const localScale =
    tonal.localScale ??
    (localKeyEstimate.endsWith(" minor") ? "minor" : "major");
  return buildTrackIntelligence({
    trackId,
    filename: `${trackId}.wav`,
    analysis: {
      duration: 90,
      estimatedBpm: 120,
      energyCurve: [35, 40, 45, 50, 55, 60, 58, 52, 45],
      candidateSections: [],
      silence: [],
      localAnalysisV2: {
        advancedAnalysisAvailable: true,
        beatGrid: {
          bpm: 120,
          confidence: 0.9,
          beats: Array.from({ length: 180 }, (_, index) => index * 0.5),
          downbeats: Array.from({ length: 45 }, (_, index) => index * 2),
          warnings: [],
        },
        phraseGrid: {
          meterBeats: 4,
          phraseBars: 4,
          confidence: 0.7,
          boundaries: [
            { timeSec: 0, barIndex: 0, phraseIndex: 0, hierarchyBars: 16, confidence: 0.7 },
            { timeSec: 8, barIndex: 4, phraseIndex: 1, hierarchyBars: 4, confidence: 0.7 },
            { timeSec: 16, barIndex: 8, phraseIndex: 2, hierarchyBars: 8, confidence: 0.7 },
          ],
          warnings: ["phrase_phase_is_inferred"],
        },
        vocalActivity: {
          method: "local_voice_band_heuristic_v1",
          confidence: vocalConfidence,
          windows: [
            {
              startSec: 0,
              endSec: 90,
              presenceProbability: vocalPresenceProbability,
              confidence: vocalConfidence,
              state:
                vocalConfidence < 0.45
                  ? "unknown"
                  : vocalPresenceProbability >= 0.62
                    ? "likely_vocal"
                    : "likely_instrumental",
            },
          ],
          warnings: ["vocal_presence_is_local_estimate_not_source_separation"],
        },
        tonal: {
          keyEstimate: globalKeyEstimate,
          scale: globalKeyEstimate.endsWith(" minor") ? "minor" : "major",
          confidence: 0.72,
          timeline: {
            method: "bounded_local_chroma_v1",
            confidence: 0.76,
            windows: [
              {
                startSec: 0,
                endSec: 90,
                chroma: Array.from({ length: 12 }, (_value, index) =>
                  index === 0 ? 1 : 0.1,
                ),
                keyEstimate: localKeyEstimate,
                scale: localScale,
                keyConfidence: 0.74,
                chordEstimate: tonal.localChordEstimate ?? "C",
                chordConfidence: 0.68,
                stability: 0.82,
                changeStrength: 0.08,
                confidence: 0.76,
              },
            ],
            warnings: [
              "local_keys_and_chords_are_estimates_not_confirmed_facts",
            ],
          },
          warnings: ["key_is_local_chroma_estimate_not_confirmed_fact"],
        },
        segments: [
          {
            startSec: 16,
            endSec: 48,
            labels: [
              "chorus_like_candidate",
              "beat_aligned_candidate",
              "phrase_aligned_candidate",
            ],
            confidence: 0.82,
            reason: "Synthetic phrase-aware section.",
            beatAligned: true,
            nearestBeatSec: 16,
            phraseAligned: true,
            nearestPhraseBoundarySec: 16,
            phraseBoundaryConfidence: 0.7,
            vocalPresenceProbability,
            vocalConfidence,
            vocalState:
              vocalConfidence < 0.45
                ? "unknown"
                : vocalPresenceProbability >= 0.62
                  ? "likely_vocal"
                  : "likely_instrumental",
            structuralRole: "chorus_like",
            structuralRoleConfidence: 0.78,
            localKeyEstimate,
            localScale,
            localKeyConfidence: 0.74,
            localChordEstimate: tonal.localChordEstimate ?? "C",
            localChordConfidence: 0.68,
            harmonicStability: 0.82,
            harmonicChangeStrength: 0.08,
            energy: 75,
            spectralBrightness: 0.5,
            onsetDensity: 0.5,
            warnings: [],
          },
        ],
      },
    },
  });
}

const awareVocalA = awareTrack("aware-vocal-a", 0.88, 0.78);
const awareVocalB = awareTrack("aware-vocal-b", 0.84, 0.76);
const awareInstrumental = awareTrack("aware-instrumental", 0.12, 0.75);
const awareExit = awareVocalA.sections.find((section) =>
  section.labels.includes("likely_hook_candidate"),
)!;
const awareVocalEntry = awareVocalB.sections.find((section) =>
  section.labels.includes("likely_hook_candidate"),
)!;
const awareInstrumentalEntry = awareInstrumental.sections.find((section) =>
  section.labels.includes("likely_hook_candidate"),
)!;
const vocalCollision = evaluateSectionPair(
  awareVocalA,
  awareVocalB,
  awareExit.sectionId,
  awareVocalEntry.sectionId,
)!;
const vocalToInstrumental = evaluateSectionPair(
  awareVocalA,
  awareInstrumental,
  awareExit.sectionId,
  awareInstrumentalEntry.sectionId,
)!;
assert.ok(
  vocalCollision.scores.vocalCollisionRisk! >
    vocalToInstrumental.scores.vocalCollisionRisk!,
);
assert.ok(vocalCollision.score < vocalToInstrumental.score);

const localGExitTrack = awareTrack("local-g-exit", 0.1, 0.75, {
  globalKeyEstimate: "C major",
  localKeyEstimate: "G major",
  localScale: "major",
  localChordEstimate: "G",
});
const localGEntryTrack = awareTrack("local-g-entry", 0.1, 0.75, {
  globalKeyEstimate: "C major",
  localKeyEstimate: "G major",
  localScale: "major",
  localChordEstimate: "G",
});
const localSharpEntryTrack = awareTrack("local-sharp-entry", 0.1, 0.75, {
  globalKeyEstimate: "C major",
  localKeyEstimate: "C# major",
  localScale: "major",
  localChordEstimate: "C#",
});
const localExitSection = localGExitTrack.sections.find((section) =>
  section.labels.includes("chorus_like_section"),
)!;
const localGEntrySection = localGEntryTrack.sections.find((section) =>
  section.labels.includes("chorus_like_section"),
)!;
const localSharpEntrySection = localSharpEntryTrack.sections.find((section) =>
  section.labels.includes("chorus_like_section"),
)!;
assert.equal(localExitSection.exitTonal?.keyEstimate, "G major");
assert.equal(localGEntrySection.entryTonal?.keyEstimate, "G major");
const localHarmonicMatch = evaluateSectionPair(
  localGExitTrack,
  localGEntryTrack,
  localExitSection.sectionId,
  localGEntrySection.sectionId,
)!;
const localHarmonicClash = evaluateSectionPair(
  localGExitTrack,
  localSharpEntryTrack,
  localExitSection.sectionId,
  localSharpEntrySection.sectionId,
)!;
assert.ok(
  localHarmonicMatch.scores.harmonicCompatibility! >
    localHarmonicClash.scores.harmonicCompatibility!,
  "section-local harmony must outrank identical whole-track keys that clash at the selected handoff",
);

const design = buildMedleyDesignPayload({
  tracks: [trackA, trackB, trackC],
  userConstraints: { targetDurationMinutes: 6 },
});

assert.equal(design.schemaVersion, "medley_design_v1");
assert.equal(design.source, "local_medley_intelligence");
assert.equal(design.aiRules.mustDistinguishFactsFromGuesses, true);
assert.equal(design.aiRules.mustNotInventLyrics, true);
assert.ok(design.recommendedStrategies.length >= 6);
assert.ok(design.transitionMatrixSummary.length > 0);
assert.ok(design.localFacts.length > 0);
assert.ok(design.heuristicGuesses.length > 0);

const boundedDesign = buildMedleyDesignPayload({
  tracks: [trackA, trackB, trackC],
  userConstraints: { targetDurationMinutes: 6 },
  maxTransitions: 4,
});
const completeBoundedStrategy = boundedDesign.recommendedStrategies.find(
  (strategy) => strategy.orderedTracks.length === 3,
);
assert.ok(completeBoundedStrategy);
assert.equal(boundedDesign.transitionMatrixSummary.length, 4);
const completeBoundedOrder = completeBoundedStrategy!.orderedTracks.map(
  (track) => track.trackId,
);
for (let index = 0; index < completeBoundedOrder.length - 1; index++) {
  assert.ok(
    boundedDesign.transitionMatrixSummary.some(
      (candidate) =>
        candidate.fromTrackId === completeBoundedOrder[index] &&
        candidate.toTrackId === completeBoundedOrder[index + 1],
    ),
    "bounded transition summary must retain every edge in a complete recommended order",
  );
}

const badPlan = validateAiMedleyPlan(
  {
    finalMedleyPlan: [
      {
        sectionId: "track_99_section_01",
        claim: "The lyrics mean this song is about betrayal.",
      },
    ],
  },
  design,
);
assert.equal(badPlan.ok, false);
assert.ok(
  badPlan.errors.some((error) => error.includes("unsupported section id")),
);
assert.ok(badPlan.errors.some((error) => error.includes("lyrics")));

const goodPlan = validateAiMedleyPlan(
  {
    finalMedleyPlan: [
      {
        sectionId: design.sections[0].sectionId,
        claim:
          "Emotional arc proxy based on local energy only; lyrics unavailable.",
      },
    ],
  },
  design,
);
assert.equal(goodPlan.ok, true);

// Test detectChordCadence
// G major (root 7, major) -> C major (root 0, major): V -> I authentic cadence
const authentic = detectChordCadence({ root: 7, scale: "major" }, { root: 0, scale: "major" });
assert.equal(authentic.cadenceType, "perfect");
assert.equal(authentic.scoreBonus, 0.15);

// F major (root 5, major) -> C major (root 0, major): IV -> I plagal cadence
const plagal = detectChordCadence({ root: 5, scale: "major" }, { root: 0, scale: "major" });
assert.equal(plagal.cadenceType, "plagal");
assert.equal(plagal.scoreBonus, 0.12);

// G major (root 7, major) -> A minor (root 9, minor): V -> vi deceptive cadence
const deceptive = detectChordCadence({ root: 7, scale: "major" }, { root: 9, scale: "minor" });
assert.equal(deceptive.cadenceType, "deceptive");

// C major (root 0, major) <-> A minor (root 9, minor): relative major/minor
const relative = detectChordCadence({ root: 0, scale: "major" }, { root: 9, scale: "minor" });
assert.equal(relative.cadenceType, "relative");

// Test scoreTempoCompatibility with metric modulation
// 80 BPM to 120 BPM: 3:2 metric modulation
const metric32 = scoreTempoCompatibility(80, 120);
assert.equal(metric32.tempoRelation, "metric_modulation_3_2");
assert.ok(metric32.score >= 0.85);

// 120 BPM to 60 BPM: half_double
const halfDouble = scoreTempoCompatibility(120, 60);
assert.equal(halfDouble.tempoRelation, "half_double");
assert.ok(halfDouble.score >= 0.9);

// 100 BPM to 102 BPM: direct
const direct = scoreTempoCompatibility(100, 102);
assert.equal(direct.tempoRelation, "direct");
assert.ok(direct.score >= 0.9);

// 5-track pairwise coverage guarantee: every directed pair (A -> B) across all
// 20 ordered pairs must have at least one transition in transitionMatrixSummary.
const fiveTrackLibrary = Array.from({ length: 5 }, (_, index) =>
  buildTrackIntelligence({
    trackId: `five_track_${index + 1}`,
    filename: `five-track-${index + 1}.wav`,
    analysis: {
      source: "local-ffmpeg",
      duration: 180 + index * 10,
      meanVolumeDb: -20 + index,
      maxVolumeDb: -2,
      estimatedBpm: 96 + index * 5,
      silence: [{ start: 0, end: 1, duration: 1 }],
      energyCurve: [18, 28, 42, 60, 78, 86, 80, 68, 52, 36, 24, 16],
      candidateSections: [
        { start: 40, end: 80, energy: 78 },
        { start: 105, end: 145, energy: 84 },
      ],
    },
  }),
);
const fiveTrackDesign = buildMedleyDesignPayload({
  tracks: fiveTrackLibrary,
  userConstraints: { targetDurationMinutes: 8 },
  maxTransitions: 32,
});
const fiveTrackIds = fiveTrackLibrary.map((track) => track.profile.trackId);
const coveredDirectedPairs = new Set(
  fiveTrackDesign.transitionMatrixSummary.map(
    (item) => `${item.fromTrackId}->${item.toTrackId}`,
  ),
);
assert.equal(
  coveredDirectedPairs.size,
  20,
  "5-track design must cover all 20 ordered directed pairs",
);
for (const fromTrackId of fiveTrackIds) {
  for (const toTrackId of fiveTrackIds) {
    if (fromTrackId === toTrackId) continue;
    assert.ok(
      coveredDirectedPairs.has(`${fromTrackId}->${toTrackId}`),
      `missing directed pair ${fromTrackId} -> ${toTrackId} in 5-track transitionMatrixSummary`,
    );
  }
}

// 18-track library with explicit openingTrackId (track #14) must still guarantee
// a complete connected 18-track chain starting at openingTrackId within the budget.
const eighteenTrackLibrary = Array.from({ length: 18 }, (_, index) =>
  buildTrackIntelligence({
    trackId: `big_track_${index + 1}`,
    filename: `big-track-${index + 1}.wav`,
    analysis: {
      source: "local-ffmpeg",
      duration: 150 + (index % 5) * 15,
      meanVolumeDb: -16,
      maxVolumeDb: -1,
      estimatedBpm: 110 + (index % 6) * 4,
      silence: [{ start: 0, end: 0.5, duration: 0.5 }],
      energyCurve: [25, 45, 70, 82, 76, 64, 52, 40, 30, 22],
      candidateSections: [
        { start: 25, end: 65, energy: 75 },
        { start: 85, end: 125, energy: 80 },
      ],
    },
  }),
);
const chosenOpener = "big_track_14";
const eighteenTrackDesign = buildMedleyDesignPayload({
  tracks: eighteenTrackLibrary,
  userConstraints: { targetDurationMinutes: 10, openingTrackId: chosenOpener },
  maxTransitions: 85,
});
// Verify a complete 18-track path starting at chosenOpener exists in transitionMatrixSummary
const adjacency = new Map<string, Set<string>>();
for (const edge of eighteenTrackDesign.transitionMatrixSummary) {
  if (!adjacency.has(edge.fromTrackId)) adjacency.set(edge.fromTrackId, new Set());
  adjacency.get(edge.fromTrackId)!.add(edge.toTrackId);
}
const visited = new Set<string>([chosenOpener]);
let cursor = chosenOpener;
while (visited.size < 18) {
  const next = [...(adjacency.get(cursor) ?? [])].find((id) => !visited.has(id));
  if (!next) break;
  visited.add(next);
  cursor = next;
}
assert.equal(
  visited.size,
  18,
  "18-track design with openingTrackId must preserve a complete 18-track connected path starting at openingTrackId",
);

// 7-track pairwise diversity + late-entry penalty regression:
// When 7 tracks (42 directed pairs) run with maxTransitions = 32, every directed
// pair must be covered AND extra diversity candidates (>42) must still be reserved
// so tracks are never trapped on a single late-outro entry point.
const sevenTrackLibrary = Array.from({ length: 7 }, (_, index) => {
  const dur = 180 + index * 10;
  return buildTrackIntelligence({
    trackId: `seven_track_${index + 1}`,
    filename: `seven-track-${index + 1}.wav`,
    analysis: {
      source: "local-ffmpeg",
      duration: dur,
      meanVolumeDb: -15,
      maxVolumeDb: -1,
      estimatedBpm: 118 + index,
      silence: [{ start: 0, end: 0.4, duration: 0.4 }],
      energyCurve: [58, 64, 68, 66, 62, 60, 64, 68, 72, 70],
      candidateSections: [
        { start: 0, end: 130, energy: 65 },
        { start: 145, end: dur, energy: 72 },
      ],
    },
  });
});
for (const ti of sevenTrackLibrary) {
  const earlyScore = ti.sectionScores.find((s) => {
    const sec = ti.sections.find((x) => x.sectionId === s.sectionId);
    return sec && sec.startSec < ti.profile.durationSec * 0.5;
  });
  const lateScore = ti.sectionScores.find((s) => {
    const sec = ti.sections.find((x) => x.sectionId === s.sectionId);
    return sec && sec.startSec >= ti.profile.durationSec * 0.72;
  });
  if (earlyScore && lateScore) {
    assert.ok(
      earlyScore.scores.entryQuality > lateScore.scores.entryQuality,
      "first-half section must outscore a >=72% late-outro section for entryQuality",
    );
  }
}
const sevenTrackDesign = buildMedleyDesignPayload({
  tracks: sevenTrackLibrary,
  userConstraints: {
    targetDurationMinutes: 15,
    openingTrackId: sevenTrackLibrary[1].profile.trackId,
  },
  maxTransitions: 32,
});
const sevenPairs = new Set(
  sevenTrackDesign.transitionMatrixSummary.map(
    (c) => `${c.fromTrackId}->${c.toTrackId}`,
  ),
);
assert.equal(sevenPairs.size, 42, "all 42 directed pairs must be covered for 7 tracks");
assert.ok(
  sevenTrackDesign.transitionMatrixSummary.length > 42,
  "7-track transitionMatrixSummary must reserve diversity headroom above 42 pairs",
);

console.log("medleyIntelligence tests passed");
