export type AutomaticReplaySession = Record<string, any>;

/**
 * Durable idempotency records intentionally do not repeat side effects. After a
 * server restart, however, the automatic workflow still needs its validated
 * authority mirrored back into the process-local session cache.
 */
export function hydrateAutomaticProjectBriefReplay(input: {
  session: AutomaticReplaySession;
  brief: unknown;
  trackIntelligence: unknown[];
}) {
  input.session.projectBrief = input.brief;
  input.session.trackIntelligence = input.trackIntelligence;
  input.session.workflowMode = "automatic";
  input.session.workflowStage = "arrangement";
}

export function hydrateAutomaticArrangementReplay(input: {
  session: AutomaticReplaySession;
  arrangement: unknown;
}) {
  input.session.designPlan = input.arrangement;
  input.session.workflowMode = "automatic";
  input.session.workflowStage = "production";
}

export function hydrateAutomaticTransitionReplay(input: {
  session: AutomaticReplaySession;
  executionVersion: number;
  transitionId: string;
  request: unknown;
  result: Record<string, any>;
}) {
  if (input.result.success !== true) return;
  if (!input.session.executionResults) input.session.executionResults = {};
  if (!input.session.executionResults[input.executionVersion]) {
    input.session.executionResults[input.executionVersion] = {};
  }
  input.session.executionResults[input.executionVersion][input.transitionId] = {
    request: input.request,
    success: true,
    actualFromExitSec: input.result.actualFromExitSec,
    actualToEntrySec: input.result.actualToEntrySec,
    previewPath: input.result.outputPath,
    previewEvidence: input.result.previewEvidence ?? null,
    ...(Number.isFinite(input.result.renderPolicyVersion)
      ? { renderPolicyVersion: input.result.renderPolicyVersion }
      : {}),
    ...(Number.isFinite(input.result.fromGainDb)
      ? { fromGainDb: input.result.fromGainDb }
      : {}),
    ...(Number.isFinite(input.result.toGainDb)
      ? { toGainDb: input.result.toGainDb }
      : {}),
    error: null,
  };
  if (!Array.isArray(input.session.registeredFiles)) {
    input.session.registeredFiles = [];
  }
  if (
    typeof input.result.outputPath === "string" &&
    !input.session.registeredFiles.includes(input.result.outputPath)
  ) {
    input.session.registeredFiles.push(input.result.outputPath);
  }
}
