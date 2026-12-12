import assert from "node:assert/strict";
import { bindAutomaticCorrectionPolicy, getAllowedCorrectionPresets } from "./correctionPolicy";

const plan = bindAutomaticCorrectionPolicy({
  schemaVersion: 1,
  arrangementVersion: 1,
  projectId: "correction-policy",
  strategy: "fixture",
  orderedTrackIds: ["track-a", "track-b"],
  transitions: [{
    transitionId: "transition-1",
    fromTrackId: "track-a",
    fromSectionId: "section-a",
    toTrackId: "track-b",
    toSectionId: "section-b",
    fromExitSec: 20,
    toEntrySec: 2,
    duration: 2,
    style: "smooth_blend",
    beatAlign: true,
    executionPermissions: { styleMutable: false, durationMutable: false },
    notes: "",
  }],
  confidence: 1,
  warnings: [],
});

const transition = plan.transitions[0];
assert.equal(transition.executionPermissions?.styleMutable, true);
assert.equal(transition.executionPermissions?.minDuration, 1);
assert.equal(transition.executionPermissions?.maxDuration, 3);
assert.deepEqual(getAllowedCorrectionPresets(transition), [
  "shorter_crossfade",
  "longer_crossfade",
  "trim_dead_air",
  "level_match_seam",
  "switch_section_pair",
  "beat_aligned",
  "harmonic_blend",
  "energy_ramp",
  "dramatic_cut",
  "reset_moment",
  "baton_pass",
  "pivot_note",
  "ghost_room",
  "tape_brake",
]);
assert.equal(getAllowedCorrectionPresets(transition).includes("mashup_layer"), false);

// Regression test: short dramatic_cut (0.6s) must never get minDuration > duration
const shortPlan = bindAutomaticCorrectionPolicy({
  schemaVersion: 1,
  arrangementVersion: 1,
  projectId: "short-cut-policy",
  strategy: "fixture",
  orderedTrackIds: ["track-a", "track-b"],
  transitions: [{
    transitionId: "transition-1",
    fromTrackId: "track-a",
    fromSectionId: "section-a",
    toTrackId: "track-b",
    toSectionId: "section-b",
    fromExitSec: 20,
    toEntrySec: 2,
    duration: 0.6,
    style: "dramatic_cut",
    beatAlign: false,
    notes: "",
  }],
  confidence: 1,
  warnings: [],
});
assert.ok(
  (shortPlan.transitions[0].executionPermissions?.minDuration ?? 99) <= 0.6,
  "minDuration must never exceed transition.duration",
);

console.log("correctionPolicy tests passed");
