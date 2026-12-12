import assert from "node:assert/strict";
import {
  computeSafeMinExitSec,
  detectMixDeadAirZones,
  detectTrackQuietZones,
  findActiveAudioBounds,
  trimEntryPastDeadAir,
  trimExitBeforeDeadAir,
  type EnergyPoint,
} from "./deadAirTrimmer";

// Build a synthetic 200s track: 4s silent intro, active music 4..165s, 35s quiet tail 165..200s
const curve: EnergyPoint[] = [];
for (let t = 0; t < 200; t += 2) {
  const energy = t < 4 ? 0.01 : t < 165 ? 0.65 : 0.03;
  curve.push({ timeSec: t, energy });
}

const quietZones = detectTrackQuietZones({
  energyCurve: curve,
  durationSec: 200,
});
assert.equal(quietZones.length, 2, "Should detect both silent intro and 35s quiet tail");
assert.equal(quietZones[1].startSec, 166);
assert.equal(quietZones[1].endSec, 200);

const bounds = findActiveAudioBounds({
  energyCurve: curve,
  durationSec: 200,
});
assert.ok(bounds.activeStartSec >= 3 && bounds.activeStartSec <= 4.5);
assert.ok(bounds.activeEndSec >= 165 && bounds.activeEndSec <= 168);
assert.ok(bounds.trimmedOutroSec >= 32, "Should trim the 35s quiet outro");

// Exiting at 198s (through the 35s dead tail) must pull back to ~166.75s
const trimmedExit = trimExitBeforeDeadAir({
  plannedExitSec: 198,
  minExitSec: 20,
  energyCurve: curve,
  durationSec: 200,
});
assert.ok(trimmedExit.exitSec <= 168, `Expected exit <= 168s, got ${trimmedExit.exitSec}`);
assert.ok(trimmedExit.trimmedSec >= 30);
assert.ok(trimmedExit.reason);

// Exiting at 120s (in the middle of active audio) must stay untouched
const cleanExit = trimExitBeforeDeadAir({
  plannedExitSec: 120,
  minExitSec: 20,
  energyCurve: curve,
  durationSec: 200,
});
assert.equal(cleanExit.exitSec, 120);
assert.equal(cleanExit.trimmedSec, 0);

// Entering at 0s on a track with a 4s silent intro must nudge past the silence
const trimmedEntry = trimEntryPastDeadAir({
  plannedEntrySec: 0,
  maxEntrySec: 150,
  energyCurve: curve,
  durationSec: 200,
});
assert.ok(trimmedEntry.entrySec >= 3.5 && trimmedEntry.entrySec <= 4.5);
assert.ok(trimmedEntry.trimmedSec >= 3);

// detectMixDeadAirZones parses FFmpeg silencedetect output & detects unclosed trailing silence
const mixSilences = detectMixDeadAirZones(
  [
    "[silencedetect @ 0x1] silence_start: 0.0",
    "[silencedetect @ 0x1] silence_end: 0.8 | silence_duration: 0.8",
    "[silencedetect @ 0x1] silence_start: 342.1",
    "[silencedetect @ 0x1] silence_end: 376.8 | silence_duration: 34.7",
    "[silencedetect @ 0x1] silence_start: 540.0",
  ].join("\n"),
  550,
);
assert.equal(mixSilences.deadAirZones.length, 2);
assert.equal(mixSilences.deadAirZones[0].startSec, 342.1);
assert.equal(mixSilences.deadAirZones[0].durationSec, 34.7);
assert.equal(mixSilences.deadAirZones[1].startSec, 540);
assert.equal(mixSilences.deadAirZones[1].durationSec, 10);
assert.equal(mixSilences.longestDeadAirSec, 34.7);

// Also verify numeric array energyCurve (the exact format emitted by localAudioAnalysis)
const numericCurve = curve.map((pt) => pt.energy);
const numericTrim = trimExitBeforeDeadAir({
  plannedExitSec: 198,
  minExitSec: 20,
  energyCurve: numericCurve,
  durationSec: 200,
});
assert.ok(numericTrim.exitSec <= 168 && numericTrim.trimmedSec >= 30);

// --- #2 Safe Min-Exit Floor ---
// First track (no previous entry): uses max(transitionDurationSec + 2, minSegmentSec)
assert.equal(
  computeSafeMinExitSec({ previousToEntrySec: null, transitionDurationSec: 4 }),
  12,
);
assert.equal(
  computeSafeMinExitSec({ previousToEntrySec: undefined, transitionDurationSec: 14 }),
  16,
);
assert.equal(
  computeSafeMinExitSec({
    previousToEntrySec: null,
    transitionDurationSec: 4,
    minSegmentSec: 20,
  }),
  20,
);

// Middle track: floor is previousToEntrySec + transitionDurationSec + 4
assert.equal(
  computeSafeMinExitSec({ previousToEntrySec: 45, transitionDurationSec: 6 }),
  55,
);
assert.equal(
  computeSafeMinExitSec({ previousToEntrySec: 0, transitionDurationSec: 4 }),
  8,
);

// Verify dead-air trimming on a middle track with an early quiet valley never pulls exit earlier than previous entry
const middleTrackCurve: EnergyPoint[] = [];
for (let t = 0; t < 120; t += 2) {
  // Quiet valley spanning 40..120s while previous transition entered at 45s
  const energy = t < 40 ? 0.7 : 0.02;
  middleTrackCurve.push({ timeSec: t, energy });
}
const safeFloor = computeSafeMinExitSec({
  previousToEntrySec: 45,
  transitionDurationSec: 6,
});
const safeTrim = trimExitBeforeDeadAir({
  plannedExitSec: 95,
  minExitSec: safeFloor,
  energyCurve: middleTrackCurve,
  durationSec: 120,
});
assert.equal(safeTrim.exitSec, 55);
assert.ok(
  safeTrim.exitSec > 45,
  "Middle-track exit trimming must never pull exit earlier than previousToEntrySec",
);

console.log("deadAirTrimmer unit tests passed");
