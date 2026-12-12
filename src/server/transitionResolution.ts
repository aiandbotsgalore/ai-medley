import {
  ResolvedTransitionSchema,
  TransitionExecutionRequestSchema,
  validateTransitionExecutionContext,
  type ArrangementPlan,
  type ExecutionReport,
  type RenderCandidate,
  type ResolvedTransition,
  type SpecialistContext,
  type TransitionPreviewQuality,
  type TransitionExecutionRequest,
} from "../types/specialistWorkflow";
import { TRANSITION_RENDER_POLICY_VERSION } from "./transitionLoudness";

export type ServerTransitionPreviewEvidence = {
  sizeBytes: number;
  sha256: string;
  durationSec: number;
  quality: TransitionPreviewQuality;
  verifiedAt: string;
};

export type ServerTransitionExecutionRecord = {
  request: TransitionExecutionRequest | unknown;
  success: boolean;
  actualFromExitSec: number | null;
  actualToEntrySec: number | null;
  postTrimFromExitSec?: number | null;
  postTrimToEntrySec?: number | null;
  dependencyFingerprint?: string | null;
  previewPath: string | null;
  // Optional for restart compatibility with transition executions completed
  // before registered preview evidence was introduced.
  previewEvidence?: ServerTransitionPreviewEvidence | null;
  renderPolicyVersion?: number;
  fromGainDb?: number;
  toGainDb?: number;
  error: string | null;
};

export type ServerTransitionExecutionRecords = Record<
  string,
  ServerTransitionExecutionRecord | undefined
>;

// Compressed containers can report a duration that includes encoder delay or
// padding. FFmpeg's atrim/acrossfade needs the complete requested window, so a
// small decoded-audio margin is required at the source tail.
export const TRANSITION_SOURCE_END_HEADROOM_SEC = 0.125;

export function resolveTransitionPreviewWindow(input: {
  fromExitSec: number;
  toEntrySec: number;
  durationSec: number;
  fromSourceDurationSec: number;
  toSourceDurationSec: number;
}) {
  if (
    !Number.isFinite(input.durationSec) ||
    input.durationSec <= 0 ||
    input.fromSourceDurationSec <
      input.durationSec + TRANSITION_SOURCE_END_HEADROOM_SEC ||
    input.toSourceDurationSec <
      input.durationSec + TRANSITION_SOURCE_END_HEADROOM_SEC
  ) {
    throw new Error("Source audio is shorter than the requested transition preview");
  }
  const maxSafeFromExitSec =
    input.fromSourceDurationSec - TRANSITION_SOURCE_END_HEADROOM_SEC;
  const maxSafeToStartSec =
    input.toSourceDurationSec -
    input.durationSec -
    TRANSITION_SOURCE_END_HEADROOM_SEC;
  const actualFromExitSec = Math.min(
    maxSafeFromExitSec,
    Math.max(input.durationSec, input.fromExitSec),
  );
  const actualToEntrySec = Math.min(
    Math.max(0, input.toEntrySec),
    maxSafeToStartSec,
  );
  return {
    fromStartSec: actualFromExitSec - input.durationSec,
    toStartSec: actualToEntrySec,
    actualFromExitSec,
    actualToEntrySec,
    maxSafeFromExitSec,
    maxSafeToStartSec,
  };
}

/** Keeps render-only scratch timings out of strict persisted manifests. */
export function sanitizeResolvedTransitionsForManifest(
  transitions: unknown[],
): ResolvedTransition[] {
  return transitions.map((transition) => {
    const record = transition as Record<string, unknown>;
    const {
      _resolvedFromExitSec: _ignoredFromExitSec,
      _resolvedToEntrySec: _ignoredToEntrySec,
      ...persistedTransition
    } = record;
    return ResolvedTransitionSchema.parse(persistedTransition);
  });
}

/**
 * A resumed automatic workflow may have a newer execution attempt even though
 * its already-rendered candidate represents the same approved transition plan.
 * Preview file paths and execution-version numbers are not part of candidate
 * audio, but the current render policy and its measured gains are required so
 * an older, worse blend cannot be recovered as though it were current.
 */
export function isRecoveredCandidateCompatibleWithExecution(
  candidate: RenderCandidate,
  executionReport: ExecutionReport | null | undefined,
): boolean {
  const resolved = candidate.resolvedTransitions;
  const attempted = executionReport?.attemptedTransitions;
  if (!resolved?.length || !attempted?.length || resolved.length !== attempted.length)
    return false;
  return resolved.every((transition, index) => {
    const attempt = attempted[index];
    return (
      attempt.success &&
      transition.renderPolicyVersion === TRANSITION_RENDER_POLICY_VERSION &&
      Number.isFinite(transition.fromGainDb) &&
      Number.isFinite(transition.toGainDb) &&
      transition.transitionId === attempt.transitionId &&
      transition.fromTrackId === attempt.fromTrackId &&
      transition.fromSectionId === attempt.fromSectionId &&
      transition.toTrackId === attempt.toTrackId &&
      transition.toSectionId === attempt.toSectionId &&
      transition.fromExitSec === attempt.fromExitSec &&
      transition.toEntrySec === attempt.toEntrySec &&
      transition.duration === attempt.duration &&
      transition.style === attempt.style &&
      transition.beatAlign === attempt.beatAlign &&
      transition.actualFromExitSec === attempt.actualFromExitSec &&
      transition.actualToEntrySec === attempt.actualToEntrySec &&
      transition.durationUsed === attempt.duration
    );
  });
}

function assertFiniteSectionTime(
  errors: string[],
  label: string,
  value: unknown,
  section: { startSec: number; endSec: number } | undefined,
  options?: {
    postTrimSec?: number | null;
    sourceDurationSec?: number;
    minBoundSec?: number;
    maxBoundSec?: number;
  },
) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    errors.push(`${label}: Missing finite resolved timing`);
    return;
  }
  if (!section) {
    errors.push(`${label}: Selected section is unavailable for validation`);
    return;
  }
  const hasServerPostTrim =
    typeof options?.postTrimSec === "number" &&
    Number.isFinite(options.postTrimSec);
  if (hasServerPostTrim) {
    const sourceDuration = options?.sourceDurationSec;
    if (
      typeof sourceDuration === "number" &&
      Number.isFinite(sourceDuration) &&
      value > sourceDuration + 0.001
    ) {
      errors.push(`${label}: Post-trim resolved timing exceeds source duration`);
      return;
    }
    if (
      typeof options?.minBoundSec === "number" &&
      Number.isFinite(options.minBoundSec) &&
      value <= options.minBoundSec + 0.001
    ) {
      errors.push(`${label}: Post-trim resolved timing overlaps previous segment`);
      return;
    }
    if (
      typeof options?.maxBoundSec === "number" &&
      Number.isFinite(options.maxBoundSec) &&
      value >= options.maxBoundSec - 0.001
    ) {
      errors.push(`${label}: Post-trim resolved timing overlaps next segment`);
      return;
    }
    // Allow beat snapping around the server-recorded post-trim anchor (up to 1.0s)
    // or anywhere inside the original section bounds.
    const withinSection =
      value >= section.startSec - 0.001 && value <= section.endSec + 0.001;
    const withinPostTrimWindow =
      Math.abs(value - (options!.postTrimSec as number)) <= 1.001;
    if (!withinSection && !withinPostTrimWindow) {
      errors.push(
        `${label}: Resolved timing is outside both the selected section and server post-trim anchor`,
      );
    }
    return;
  }
  if (value < section.startSec - 0.001 || value > section.endSec + 0.001) {
    errors.push(`${label}: Resolved timing is outside the selected section`);
  }
}

export function resolveAutomaticRenderTransitions(input: {
  plan: ArrangementPlan;
  executionVersion: number;
  executionReport?: ExecutionReport | null;
  executionRecords: ServerTransitionExecutionRecords;
  context: SpecialistContext;
}): { transitions: ResolvedTransition[]; errors: string[] } {
  const errors: string[] = [];
  if (
    input.executionReport &&
    input.executionReport.executionVersion !== input.executionVersion
  ) {
    errors.push(
      "executionReport.executionVersion: Does not match render request",
    );
  }
  if (
    input.executionReport &&
    input.executionReport.arrangementVersion !== input.plan.arrangementVersion
  ) {
    errors.push("executionReport.arrangementVersion: Does not match plan");
  }

  const transitions: ResolvedTransition[] = [];
  for (let index = 0; index < input.plan.transitions.length; index++) {
    const planned = input.plan.transitions[index];
    const record = input.executionRecords[planned.transitionId];
    if (!record) {
      errors.push(`${planned.transitionId}: Missing server execution record`);
      continue;
    }
    const parsedRequest = TransitionExecutionRequestSchema.safeParse(
      record.request,
    );
    if (!parsedRequest.success) {
      errors.push(`${planned.transitionId}: Invalid server execution request`);
      continue;
    }
    const requestErrors = validateTransitionExecutionContext(
      parsedRequest.data,
      input.plan,
    );
    errors.push(
      ...requestErrors.map((item) => `${planned.transitionId}.${item}`),
    );
    if (!record.success) {
      errors.push(`${planned.transitionId}: Server execution failed`);
    }
    if (!record.previewPath) {
      errors.push(`${planned.transitionId}: Missing server preview path`);
    }

    const fromSection = input.context.sectionsById.get(planned.fromSectionId);
    const toSection = input.context.sectionsById.get(planned.toSectionId);
    const prevPlanned = index > 0 ? input.plan.transitions[index - 1] : null;
    const prevRecord = prevPlanned
      ? input.executionRecords[prevPlanned.transitionId]
      : undefined;
    const prevEntryBound =
      prevPlanned && prevPlanned.toTrackId === planned.fromTrackId
        ? typeof prevRecord?.actualToEntrySec === "number" &&
          Number.isFinite(prevRecord.actualToEntrySec)
          ? prevRecord.actualToEntrySec
          : prevPlanned.toEntrySec
        : undefined;
    const nextPlanned =
      index + 1 < input.plan.transitions.length
        ? input.plan.transitions[index + 1]
        : null;
    const nextRecord = nextPlanned
      ? input.executionRecords[nextPlanned.transitionId]
      : undefined;
    const nextExitBound =
      nextPlanned && nextPlanned.fromTrackId === planned.toTrackId
        ? typeof nextRecord?.actualFromExitSec === "number" &&
          Number.isFinite(nextRecord.actualFromExitSec)
          ? nextRecord.actualFromExitSec
          : nextPlanned.fromExitSec
        : undefined;

    assertFiniteSectionTime(
      errors,
      `${planned.transitionId}.actualFromExitSec`,
      record.actualFromExitSec,
      fromSection,
      {
        postTrimSec: record.postTrimFromExitSec,
        sourceDurationSec: input.context.durationsByTrackId.get(
          planned.fromTrackId,
        ),
        minBoundSec: prevEntryBound,
      },
    );
    assertFiniteSectionTime(
      errors,
      `${planned.transitionId}.actualToEntrySec`,
      record.actualToEntrySec,
      toSection,
      {
        postTrimSec: record.postTrimToEntrySec,
        sourceDurationSec: input.context.durationsByTrackId.get(
          planned.toTrackId,
        ),
        maxBoundSec: nextExitBound,
      },
    );
    if (
      requestErrors.length ||
      !record.success ||
      !record.previewPath ||
      typeof record.actualFromExitSec !== "number" ||
      typeof record.actualToEntrySec !== "number"
    ) {
      continue;
    }

    transitions.push({
      ...planned,
      style: parsedRequest.data.style,
      duration: parsedRequest.data.duration,
      beatAlign: parsedRequest.data.beatAlign,
      actualFromExitSec: record.actualFromExitSec,
      actualToEntrySec: record.actualToEntrySec,
      durationUsed: parsedRequest.data.duration,
      outputPath: record.previewPath,
      executionVersion: input.executionVersion,
      ...(Number.isFinite(record.renderPolicyVersion)
        ? { renderPolicyVersion: record.renderPolicyVersion }
        : {}),
      ...(Number.isFinite(record.fromGainDb)
        ? { fromGainDb: record.fromGainDb }
        : {}),
      ...(Number.isFinite(record.toGainDb)
        ? { toGainDb: record.toGainDb }
        : {}),
    });
  }

  return { transitions, errors };
}
