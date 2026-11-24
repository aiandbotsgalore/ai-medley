import assert from "node:assert/strict";
import {
  MEDLEY_PREFERENCE_MODEL_VERSION,
  compileMedleyPreferenceModel,
  formatTasteProfileForPrompt,
  scoreLearnedJourneyPreference,
  type MedleyPreferenceEvent,
  type MedleyPreferenceFeedbackEvent,
} from "./medleyPreferences";

function feedback(
  input: Partial<MedleyPreferenceFeedbackEvent> & {
    eventId: string;
    sessionId: string;
    candidateId: string;
    decision: "selected" | "rejected";
  },
): MedleyPreferenceFeedbackEvent {
  return {
    schemaVersion: 1,
    modelVersion: MEDLEY_PREFERENCE_MODEL_VERSION,
    kind: "candidate_feedback",
    tags: ["transition_smoothness"],
    facts: {
      orderedTrackIds: ["a", "b"],
      transitions: [{
        fromTrackId: "a",
        fromSectionId: "a-section",
        toTrackId: "b",
        toSectionId: "b-section",
        style: "smooth_blend",
        durationSec: 4,
        beatAligned: true,
      }],
    },
    humanReviewAt: "2026-07-26T12:00:00.000Z",
    recordedAt: "2026-07-26T12:00:01.000Z",
    ...input,
  };
}

const selected = feedback({
  eventId: "a".repeat(64),
  sessionId: "session-one",
  candidateId: "candidate-one",
  decision: "selected",
});
const selectedModel = compileMedleyPreferenceModel([selected]);
assert.equal(selectedModel.activeEventCount, 1);
assert.equal(selectedModel.selectedCount, 1);
assert.ok(selectedModel.transitionStyleWeights.smooth_blend > 0);
assert.ok(selectedModel.tagWeights.transition_smoothness! > 0);
assert.ok(
  scoreLearnedJourneyPreference(selectedModel, {
    objective: "smooth_journey",
    orderedTrackIds: ["a", "b"],
    transitions: [{ style: "smooth_blend" }],
  }).score > 0.5,
);

const rejectedLater = feedback({
  eventId: "b".repeat(64),
  sessionId: "session-one",
  candidateId: "candidate-one",
  decision: "rejected",
  recordedAt: "2026-07-26T12:01:00.000Z",
});
const superseded = compileMedleyPreferenceModel([selected, rejectedLater]);
assert.equal(superseded.activeEventCount, 1);
assert.equal(superseded.rejectedCount, 1);
assert.equal(superseded.ignoredSupersededCount, 1);
assert.ok(superseded.transitionStyleWeights.smooth_blend < 0);

const reset: MedleyPreferenceEvent = {
  schemaVersion: 1,
  modelVersion: MEDLEY_PREFERENCE_MODEL_VERSION,
  kind: "reset",
  eventId: "c".repeat(64),
  reason: "explicit_user_reset",
  recordedAt: "2026-07-26T12:02:00.000Z",
};
const resetModel = compileMedleyPreferenceModel([
  selected,
  rejectedLater,
  reset,
]);
assert.equal(resetModel.activeEventCount, 0);
assert.equal(resetModel.lastResetAt, reset.recordedAt);
assert.equal(
  scoreLearnedJourneyPreference(resetModel, {
    objective: "smooth_journey",
    orderedTrackIds: ["a", "b"],
    transitions: [{ style: "smooth_blend" }],
  }).score,
  0.5,
);

// Test formatTasteProfileForPrompt
assert.equal(
  formatTasteProfileForPrompt(null),
  "No learned user preferences recorded yet. Follow standard musical coherence and smooth flow.",
);
assert.equal(
  formatTasteProfileForPrompt(resetModel),
  "No learned user preferences recorded yet. Follow standard musical coherence and smooth flow.",
);
const activeTasteSummary = formatTasteProfileForPrompt(selectedModel);
assert.ok(activeTasteSummary.includes("favors") || activeTasteSummary.includes("influential"));

console.log("medley preference model tests passed");
