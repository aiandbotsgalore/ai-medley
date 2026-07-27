import {
  MEDLEY_PREFERENCE_MODEL_VERSION,
  MedleyPreferenceEventLogSchema,
  MedleyPreferenceEventSchema,
  compileMedleyPreferenceModel,
  type MedleyPreferenceEvent,
} from "../types/medleyPreferences";
import type {
  CandidateHumanReview,
  CandidateManifest,
} from "../types/specialistWorkflow";
import {
  ensureJsonArrayFile,
  readJsonArrayFile,
  writeJsonArrayFileAtomic,
} from "./jsonStore";
import { stableHash } from "./sessionIdempotency";
import { withSessionTransaction } from "./sessionTransaction";

const MEDLEY_PREFERENCE_LOCK = "__medley_preference_store__";

export function withMedleyPreferenceLock<T>(operation: () => Promise<T>) {
  return withSessionTransaction(MEDLEY_PREFERENCE_LOCK, operation);
}

export function ensureMedleyPreferenceStore(filePath: string) {
  ensureJsonArrayFile(filePath);
  readMedleyPreferenceEvents(filePath);
}

export function readMedleyPreferenceEvents(filePath: string) {
  return MedleyPreferenceEventLogSchema.parse(readJsonArrayFile(filePath));
}

function appendEvent(filePath: string, event: MedleyPreferenceEvent) {
  const events = readMedleyPreferenceEvents(filePath);
  if (events.some((existing) => existing.eventId === event.eventId)) {
    return {
      appended: false,
      events,
      model: compileMedleyPreferenceModel(events),
    };
  }
  const next = MedleyPreferenceEventLogSchema.parse([...events, event]);
  writeJsonArrayFileAtomic(filePath, next);
  return {
    appended: true,
    events: next,
    model: compileMedleyPreferenceModel(next),
  };
}

export function appendCandidatePreferenceFeedback(input: {
  filePath: string;
  sessionId: string;
  manifest: CandidateManifest;
  review: CandidateHumanReview;
  recordedAt?: string;
}) {
  const candidate = input.manifest.candidates.find(
    (item) => item.candidateId === input.review.candidateId,
  );
  if (!candidate) {
    throw new Error("Preference feedback candidate is not registered");
  }
  const transitions = candidate.resolvedTransitions ?? [];
  if (!transitions.length) {
    throw new Error(
      "Preference feedback requires a registered candidate transition plan",
    );
  }
  const orderedTrackIds = [
    transitions[0].fromTrackId,
    ...transitions.map((transition) => transition.toTrackId),
  ];
  if (
    orderedTrackIds.length < 2 ||
    new Set(orderedTrackIds).size !== orderedTrackIds.length
  ) {
    throw new Error("Preference feedback candidate order is invalid");
  }
  const recordedAt = input.recordedAt ?? new Date().toISOString();
  const event = MedleyPreferenceEventSchema.parse({
    schemaVersion: 1,
    modelVersion: MEDLEY_PREFERENCE_MODEL_VERSION,
    kind: "candidate_feedback",
    eventId: stableHash({
      kind: "candidate_feedback",
      sessionId: input.sessionId,
      candidateId: candidate.candidateId,
      decision: input.review.decision,
      reviewedAt: input.review.reviewedAt,
    }),
    sessionId: input.sessionId,
    candidateId: candidate.candidateId,
    decision:
      input.review.decision === "approved" ? "selected" : "rejected",
    tags: input.review.preferenceTags ?? [],
    facts: {
      orderedTrackIds,
      transitions: transitions.map((transition) => ({
        fromTrackId: transition.fromTrackId,
        fromSectionId: transition.fromSectionId,
        toTrackId: transition.toTrackId,
        toSectionId: transition.toSectionId,
        style: transition.style,
        durationSec: transition.durationUsed,
        beatAligned: transition.beatAlign,
      })),
    },
    humanReviewAt: input.review.reviewedAt,
    recordedAt,
  });
  return appendEvent(input.filePath, event);
}

export function appendMedleyPreferenceReset(input: {
  filePath: string;
  recordedAt?: string;
}) {
  const recordedAt = input.recordedAt ?? new Date().toISOString();
  const event = MedleyPreferenceEventSchema.parse({
    schemaVersion: 1,
    modelVersion: MEDLEY_PREFERENCE_MODEL_VERSION,
    kind: "reset",
    eventId: stableHash({
      kind: "reset",
      reason: "explicit_user_reset",
      recordedAt,
    }),
    reason: "explicit_user_reset",
    recordedAt,
  });
  return appendEvent(input.filePath, event);
}

export function readMedleyPreferenceStatus(filePath: string) {
  const events = readMedleyPreferenceEvents(filePath);
  return {
    model: compileMedleyPreferenceModel(events),
    totalEventCount: events.length,
    resetCount: events.filter((event) => event.kind === "reset").length,
  };
}
