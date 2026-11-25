import { z } from "zod";
import type { MedleyConfig } from "../components/ConfigPanel";
import type { LibraryFile } from "../components/LibrarySidebar";
import type { MedleyDesignPayload } from "./medleyIntelligence";
import { createProviderSession } from "./providers";
import type { ProviderRequestAudit } from "./providerRequest";
import {
  getRequestedOpeningTrackId,
  isArrangementDistinctFromHistory,
  measureArrangementDistance,
  minimumArrangementDistanceFromHistory,
  minimumMaterialArrangementDistance,
  planGlobalTrackJourneys,
  scoreGlobalTrackJourney,
  type GlobalJourneyScore,
  type GlobalTrackJourney,
} from "./medleyJourneyPlanner";
import {
  AiBestMixCurationChoiceSchema,
  buildAiBestMixCurationOptions,
  type AiBestMixCurationOption,
  type AiBestMixTrackPriority,
} from "./aiBestMix";
import {
  SPECIALIST_SYSTEM_PROMPTS,
  SPECIALIST_TOOLS,
  buildArrangementStageData,
  buildContextStageData,
  buildProductionStageData,
  buildQualityReviewStageData,
  buildSpecialistRepairPrompt,
  compactSpecialistRepairIssues,
  compactTransitionToolResult,
} from "./specialistPayloads";
import {
  ArrangementPlanSchema,
  ExecutionReportSchema,
  MAX_COMPLETE_CANDIDATES,
  MAX_CORRECTION_RETRIES,
  ProjectBriefSchema,
  PROVIDER_REQUEST_TIMEOUT_MS,
  QualityReviewSchema,
  RenderCandidateSchema,
  SPECIALIST_FALLBACKS,
  SPECIALIST_MODELS,
  TransitionExecutionRequestSchema,
  createTransitionCandidateAuthority,
  bindLegacyArrangementAuthority,
  createTrackFactAuthority,
  estimateArrangementDurationSec,
  formatValidationIssues,
  validateArrangementContext,
  validateExecutionContext,
  validateProjectBriefContext,
  validateTransitionExecutionContext,
  type ArrangementPlan,
  type AutomaticWorkflowCheckpoint,
  type ExecutionReport,
  type ProjectBrief,
  type QualityReview,
  type RenderCandidate,
  type ResolvedTransition,
  type SpecialistContext,
  type SpecialistRole,
  type SpecialistStage,
} from "../types/specialistWorkflow";

type ToolResponse = { name: string; id: string; response: unknown };

export const PRODUCTION_MAX_TURNS = 48;

export type { AutomaticWorkflowCheckpoint } from "../types/specialistWorkflow";

export function selectRegisteredResumeCandidate(
  manifest: unknown,
  arrangementVersion: number,
): RenderCandidate | null {
  const candidates = Array.isArray((manifest as any)?.candidates)
    ? (manifest as any).candidates
        .map((candidate: unknown) => RenderCandidateSchema.safeParse(candidate))
        .filter((result: any) => result.success)
        .map((result: any) => result.data as RenderCandidate)
        .filter(
          (candidate: RenderCandidate) =>
            candidate.technicallyValid &&
            candidate.arrangementVersion === arrangementVersion,
        )
        .sort(
          (left: RenderCandidate, right: RenderCandidate) =>
            left.candidateVersion - right.candidateVersion,
        )
    : [];
  return candidates.at(-1) ?? null;
}

type WorkflowOptions = {
  sessionId: string;
  config: MedleyConfig;
  library: LibraryFile[];
  design: MedleyDesignPayload;
  signal: AbortSignal;
  requestSequence: number;
  resume?: AutomaticWorkflowCheckpoint | null;
  onLog: (message: string) => void;
  onStage: (
    stage: SpecialistStage,
    role: SpecialistRole | null,
    model: string | null,
  ) => void;
  onCheckpoint: (
    checkpoint: AutomaticWorkflowCheckpoint,
  ) => void | Promise<void>;
  onMetrics: (metrics: QualityReview) => void;
  onProviderRequestAudit?: (audit: ProviderRequestAudit) => void;
};

type StructuredRequestOptions<T> = {
  role: SpecialistRole;
  stage: SpecialistStage;
  config: MedleyConfig;
  sessionId: string;
  signal: AbortSignal;
  schema: z.ZodType<T>;
  toolName: string;
  systemInstruction: string;
  tools: unknown[];
  prompt: string;
  contextualValidate?: (value: T) => string[];
  canonicalize?: (value: T) => T;
  onLog: (message: string) => void;
  onModel: (model: string) => void;
  onRepair?: () => void;
  onRequestAudit?: (audit: ProviderRequestAudit) => void;
};

type AutomaticProviderAttempt = {
  provider: "openrouter" | "cheaper-inference";
  model: string;
};

/**
 * Automatic v4 routes its musical decisions through OpenRouter or
 * CheaperInference (`https://api.cheaperinference.com/v1`). Local audio
 * analysis remains local; no Automatic request reaches Gemini Direct.
 */
export function getAutomaticProviderAttempts(
  role: SpecialistRole,
  config: MedleyConfig,
  stage?: SpecialistStage,
  toolName?: string,
): AutomaticProviderAttempt[] {
  void role;
  const useCheaperInference = config.provider === "cheaper-inference";
  if (useCheaperInference) {
    const taskModels = config.cheaperInferenceTaskModels;
    let taskSpecificModel: string | undefined;
    if (
      toolName === "select_ai_best_mix" ||
      (stage === "context_brief" && config.automaticStrategy === "ai-best-mix")
    ) {
      taskSpecificModel = taskModels?.aiBestMix;
    } else if (stage === "candidate_options") {
      taskSpecificModel = taskModels?.comparison;
    } else if (stage === "quality_review") {
      taskSpecificModel = taskModels?.qualityReview;
    } else if (stage === "arrangement") {
      taskSpecificModel = taskModels?.arrangement;
    }
    const primaryModel =
      taskSpecificModel ||
      config.automaticCheaperInferenceModel ||
      (config.provider === "cheaper-inference" && config.model
        ? config.model
        : "gpt-5.4");
    const fallbackModel =
      config.automaticCheaperInferenceModel ||
      taskModels?.arrangement ||
      "gpt-5.4";
    const attempts: AutomaticProviderAttempt[] = [
      { provider: "cheaper-inference", model: primaryModel },
    ];
    if (fallbackModel && fallbackModel !== primaryModel) {
      attempts.push({ provider: "cheaper-inference", model: fallbackModel });
    }
    return attempts;
  }
  return [{
    provider: "openrouter",
    model:
      config.automaticOpenRouterFallbackModel ?? "google/gemini-3.1-pro-preview",
  }];
}

function assertActive(signal: AbortSignal) {
  if (signal.aborted)
    throw signal.reason ?? new DOMException("Aborted", "AbortError");
}

function isAbortLike(error: unknown) {
  return (
    (error as any)?.name === "AbortError" ||
    (error instanceof DOMException && error.name === "AbortError")
  );
}

function renderDiagnosticValue(value: unknown) {
  if (value === undefined || value === null || value === "") return null;
  const text =
    typeof value === "string"
      ? value
      : (() => {
          try {
            return JSON.stringify(value);
          } catch {
            return String(value);
          }
        })();
  return text.slice(0, 1_000);
}

export function normalizeRenderFailureFeedback(
  payload: unknown,
  error?: unknown,
): string[] {
  const data =
    payload && typeof payload === "object"
      ? (payload as Record<string, any>)
      : {};
  const logFiles =
    data.logFiles && typeof data.logFiles === "object" ? data.logFiles : {};
  const fallbackError =
    error instanceof Error ? error.message : error ? String(error) : null;
  const diagnostics: Array<[string, unknown]> = [
    ["error", data.error ?? fallbackError],
    ["note", data.note],
    ["details", data.details],
    ["logFiles.error", logFiles.error],
    ["logFiles.graph", logFiles.graph],
    ["logFiles.command", logFiles.command],
    ["logFiles.stderr", logFiles.stderr],
    ["renderPath", data.renderPath],
  ];
  const feedback = diagnostics.flatMap(([label, value]) => {
    const normalized = renderDiagnosticValue(value);
    return normalized ? [`${label}: ${normalized}`] : [];
  });
  return feedback.length
    ? feedback
    : ["error: Render candidate failed without diagnostics"];
}

async function readJsonResponse(response: Response) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.success === false) {
    const error = new Error(
      data?.error || `Request failed (${response.status})`,
    );
    (error as any).status = response.status;
    throw error;
  }
  return data;
}

/**
 * A few OpenRouter-compatible models occasionally return the requested JSON
 * artifact as message content even when `tool_choice` requires a function
 * call.  We can safely accept that narrow compatibility form because it is
 * still passed through the same strict schema and local authority checks as a
 * real tool call.  Prose, partial JSON, and a wrapper for another tool remain
 * invalid and continue through the normal fallback/error path.
 */
function extractStructuredArtifactFromText(
  text: string,
  expectedToolName: string,
): unknown | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)?.[1];
  const jsonCandidates = [fenced, trimmed].filter(
    (candidate): candidate is string => Boolean(candidate),
  );
  for (const candidate of jsonCandidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (
        parsed &&
        typeof parsed === "object" &&
        "name" in parsed &&
        "arguments" in parsed
      ) {
        const wrapper = parsed as { name?: unknown; arguments?: unknown };
        if (wrapper.name !== expectedToolName) continue;
        return wrapper.arguments ?? null;
      }
      return parsed;
    } catch {
      // A valid structured artifact must be a complete JSON document. Do not
      // attempt to recover JSON embedded in explanatory prose.
    }
  }
  return null;
}

function buildContext(design: MedleyDesignPayload): SpecialistContext {
  const openingTrackId = getRequestedOpeningTrackId(design) ?? undefined;
  return {
    trackIds: new Set(design.tracks.map((track) => track.trackId)),
    ...(openingTrackId ? { openingTrackId } : {}),
    durationsByTrackId: new Map(
      design.tracks.map((track) => [track.trackId, track.durationSec]),
    ),
    sectionsById: new Map(
      design.sections.map((section) => [
        section.sectionId,
        {
          trackId: section.trackId,
          startSec: section.startSec,
          endSec: section.endSec,
        },
      ]),
    ),
    targetDurationSec: Number(design.userConstraints.targetDurationMinutes) * 60,
    factsByTrackId: new Map(
      design.tracks.map((track) => [
        track.trackId,
        {
          trackId: track.trackId,
          filename: track.filename,
          durationSec: track.durationSec,
          tempoEstimate: track.tempoEstimate,
          keyEstimate: track.keyEstimate ?? null,
          confidence: track.confidence,
        },
      ]),
    ),
    transitionCandidatesById: new Map(
      design.transitionMatrixSummary.map((candidate) => [
        createTransitionCandidateAuthority(candidate),
        candidate,
      ]),
    ),
  };
}

function validateArrangementForWorkflow(
  plan: ArrangementPlan,
  context: SpecialistContext,
  projectBrief: ProjectBrief,
  sessionId: string,
) {
  const errors = validateArrangementContext(plan, context);
  if (plan.projectId !== sessionId)
    errors.push("projectId: Must match the session ID");
  const expected = new Set(projectBrief.recommendedOrderIds);
  const actual = new Set(plan.orderedTrackIds);
  if (
    expected.size !== actual.size ||
    [...expected].some((trackId) => !actual.has(trackId))
  ) {
    errors.push(
      "orderedTrackIds: Must include every track from the project brief",
    );
  }
  return errors;
}

/**
 * Provider-free context fallback. It keeps every locally analyzed track and
 * chooses the best locally ranked order without inventing audio facts.
 */
export function buildDeterministicProjectBrief(
  design: MedleyDesignPayload,
  projectId: string,
  targetDurationSec: number,
  context: SpecialistContext,
): ProjectBrief | null {
  if (design.tracks.length < 2 || !Number.isFinite(targetDurationSec)) return null;
  const trackIds = design.tracks.map((track) => track.trackId);
  const trackIdSet = new Set(trackIds);
  const openingTrackId = getRequestedOpeningTrackId(design);
  const suggestedOrderIds = [...design.recommendedStrategies]
    .sort((a, b) => b.score - a.score)
    .map((strategy) => strategy.orderedTracks.map((track) => track.trackId))
    .find(
      (order) =>
        order.length === trackIds.length &&
        new Set(order).size === trackIds.length &&
        order.every((trackId) => trackIdSet.has(trackId)),
    ) ?? trackIds;
  // Keep the brief's suggested order consistent with the user's choice.
  const recommendedOrderIds = openingTrackId
    ? [openingTrackId, ...suggestedOrderIds.filter((trackId) => trackId !== openingTrackId)]
    : suggestedOrderIds;
  const brief = ProjectBriefSchema.parse({
    schemaVersion: 1,
    projectId,
    targetDurationSec,
    trackSummaries: design.tracks.map((track) => {
      const authority = context.factsByTrackId?.get(track.trackId);
      return {
        trackId: track.trackId,
        factId: authority ? createTrackFactAuthority(authority) : undefined,
        filename: track.filename,
        durationSec: track.durationSec,
        tempoEstimate: track.tempoEstimate,
        keyEstimate: track.keyEstimate ?? null,
        confidence: track.confidence,
        recommendedSectionIds: design.sections
          .filter((section) => section.trackId === track.trackId)
          .sort((a, b) => b.confidence - a.confidence)
          .slice(0, 12)
          .map((section) => section.sectionId),
        warnings: track.warnings.slice(0, 12),
      };
    }),
    recommendedOrderIds,
    constraints: ["Local fallback used because the AI context response was unavailable."],
    warnings: ["AI context brief was unavailable; local audio analysis was used."],
    summary: "Locally generated project brief from analyzed selected tracks.",
  });
  return validateProjectBriefContext(brief, context).length ? null : brief;
}

function selectValidatedTransitionParams(
  transition: MedleyDesignPayload["transitionMatrixSummary"][number],
  maxSegmentBoundSec?: number,
): {
  style: ArrangementPlan["transitions"][number]["style"];
  duration: number;
} {
  const scores = transition.scores;
  let style: ArrangementPlan["transitions"][number]["style"] = "smooth_blend";
  let desiredDuration = 4;

  if (
    transition.transitionType === "hard_cut" ||
    transition.transitionType === "surprise_contrast" ||
    transition.transitionType === "finale_launch"
  ) {
    style = "dramatic_cut";
    desiredDuration = 0.6;
  } else if (
    transition.transitionType === "energy_drop" ||
    transition.transitionType === "reset_moment" ||
    (scores?.tempoCompatibility ?? 1) < 0.62
  ) {
    style = "reset_moment";
    desiredDuration = 2;
  } else if (
    transition.transitionType === "energy_lift" ||
    transition.transitionType === "build_transition"
  ) {
    style = "energy_ramp";
    desiredDuration = 3.5;
  } else if (
    (scores?.harmonicCompatibility ?? 0) >= 0.74 &&
    (scores?.tempoCompatibility ?? 0) >= 0.72
  ) {
    style = "harmonic_blend";
    desiredDuration = 5;
  } else if (
    (scores?.beatAlignment ?? 0) >= 0.65 &&
    (scores?.tempoCompatibility ?? 0) >= 0.75
  ) {
    style = "beat_aligned";
    desiredDuration = 4.5;
  }

  const maxAllowed =
    typeof maxSegmentBoundSec === "number" && Number.isFinite(maxSegmentBoundSec)
      ? Math.max(0.5, Math.min(desiredDuration, Math.floor(maxSegmentBoundSec * 2) / 2))
      : desiredDuration;

  return {
    style,
    duration: Math.min(desiredDuration, maxAllowed, Math.max(0.5, transition.fromExitSec)),
  };
}

function computePlanPacingBalanceQuality(
  plan: ArrangementPlan,
  context: SpecialistContext,
): number {
  if (!plan.transitions.length) return 0.5;
  const segments: number[] = [plan.transitions[0].fromExitSec];
  for (let i = 1; i < plan.transitions.length; i++) {
    segments.push(
      Math.max(0, plan.transitions[i].fromExitSec - plan.transitions[i - 1].toEntrySec),
    );
  }
  const last = plan.transitions[plan.transitions.length - 1];
  const lastTrackDur = context.durationsByTrackId.get(last.toTrackId);
  const lastEnd =
    lastTrackDur === undefined
      ? last.toEntrySec + 30
      : Math.min(lastTrackDur, last.toEntrySec + 30);
  segments.push(Math.max(0, lastEnd - last.toEntrySec));

  const nonFinale = segments.slice(0, -1);
  const meanNonFinale =
    nonFinale.reduce((sum, v) => sum + v, 0) / Math.max(1, nonFinale.length);
  const maxNonFinale = Math.max(...nonFinale);
  const minNonFinale = Math.min(...nonFinale);
  const spreadRatio = maxNonFinale / Math.max(1, minNonFinale);
  const balance = Math.max(0, Math.min(1, 1 - Math.max(0, spreadRatio - 1.6) * 0.22));
  const hogPenalty =
    nonFinale.filter((seg) => seg > Math.max(130, meanNonFinale * 1.65)).length * 0.18;

  let entryQuality = 1;
  for (const [idx, t] of plan.transitions.entries()) {
    const dur = context.durationsByTrackId.get(t.toTrackId) ?? 0;
    if (t.toEntrySec <= 1 && dur > 45) {
      entryQuality -= idx === plan.transitions.length - 1 ? 0.45 : 0.16;
    }
  }
  return Math.max(0, Math.min(1, balance * 0.55 + Math.max(0, entryQuality) * 0.45 - hogPenalty));
}

function compileVariantTransitions(
  transitions: MedleyDesignPayload["transitionMatrixSummary"],
  durationsByTrackId: ReadonlyMap<string, number>,
): ArrangementPlan["transitions"] {
  return transitions.map((transition, index) => {
    const previous = index > 0 ? transitions[index - 1] : null;
    const next = index < transitions.length - 1 ? transitions[index + 1] : null;
    const leftAvail = previous
      ? transition.fromExitSec - previous.toEntrySec
      : transition.fromExitSec;
    const toDuration = durationsByTrackId.get(transition.toTrackId);
    const rightAvail = next
      ? next.fromExitSec - transition.toEntrySec
      : toDuration !== undefined
        ? toDuration - transition.toEntrySec - 0.125
        : 30;
    const { style, duration } = selectValidatedTransitionParams(
      transition,
      Math.max(0.5, Math.min(leftAvail, rightAvail)),
    );
    return {
      transitionId: `validated-transition-${index + 1}`,
      transitionCandidateId: createTransitionCandidateAuthority(transition),
      fromTrackId: transition.fromTrackId,
      fromSectionId: transition.fromSectionId,
      toTrackId: transition.toTrackId,
      toSectionId: transition.toSectionId,
      fromExitSec: transition.fromExitSec,
      toEntrySec: transition.toEntrySec,
      duration,
      style,
      beatAlign: transition.transitionType !== "hard_cut",
      notes: "Locally measured transition candidate",
    };
  });
}

/**
 * Apply only an explicitly permitted, review-requested transition change.
 * Natural-language criticism without a safe executable mutation is deliberately
 * not retried: rerendering an identical plan cannot correct it.
 */
export function buildTargetedCorrectionPlan(
  plan: ArrangementPlan,
  review: QualityReview,
): ArrangementPlan | null {
  const corrections = new Map(
    review.corrections.map((item) => [item.transitionId, item]),
  );
  if (!corrections.size || corrections.size !== 1 || review.corrections.length !== 1)
    return null;
  let changed = false;
  const transitions = plan.transitions.map((transition) => {
    const correction = corrections.get(transition.transitionId);
    if (!correction) return transition;
    const permissions = transition.executionPermissions;
    let next = transition;
    const requestedPreset = correction.correctionPreset;
    if (requestedPreset === "shorter_crossfade" || requestedPreset === "longer_crossfade") {
      // The reviewer names a preset only. This deterministic half-second step
      // is resolved locally and must remain inside the plan's locked bounds.
      const delta = requestedPreset === "shorter_crossfade" ? -0.5 : 0.5;
      const requestedDuration = Number((transition.duration + delta).toFixed(3));
      const minDuration = permissions?.minDuration ?? transition.duration;
      const maxDuration = permissions?.maxDuration ?? transition.duration;
      if (
        permissions?.durationMutable === true &&
        requestedDuration >= minDuration &&
        requestedDuration <= maxDuration &&
        requestedDuration !== transition.duration
      ) {
        next = { ...next, duration: requestedDuration };
        changed = true;
      }
      return next;
    }
    const requestedStyle = requestedPreset;
    if (
      requestedStyle &&
      permissions?.styleMutable === true &&
      permissions.allowedStyles?.includes(requestedStyle) &&
      requestedStyle !== transition.style
    ) {
      next = { ...next, style: requestedStyle };
      changed = true;
    }
    return next;
  });
  return changed
    ? ArrangementPlanSchema.parse({
        ...plan,
        arrangementVersion: plan.arrangementVersion + 1,
        transitions,
        warnings: [
          ...plan.warnings,
          `Targeted correction applied from musical review ${review.reviewedAt}.`,
        ],
      })
    : null;
}

function comparisonPlanIdentity(plan: ArrangementPlan) {
  return JSON.stringify({
    orderedTrackIds: plan.orderedTrackIds,
    transitions: plan.transitions.map((transition) => ({
      transitionCandidateId: transition.transitionCandidateId,
      style: transition.style,
      duration: transition.duration,
      beatAlign: transition.beatAlign,
    })),
  });
}

/**
 * A comparison draft needs to feel like a real alternative to a listener,
 * rather than merely passing the duplicate-plan check with a cosmetic tweak.
 */
export function isMaterialComparisonPlan(
  baseline: ArrangementPlan,
  comparison: ArrangementPlan,
) {
  if (
    measureArrangementDistance(baseline, comparison).total <
    minimumMaterialArrangementDistance(baseline)
  ) {
    return false;
  }
  if (baseline.orderedTrackIds.join("\u0000") !== comparison.orderedTrackIds.join("\u0000")) {
    return true;
  }
  if (baseline.transitions.length !== comparison.transitions.length) return true;

  let changedTransitions = 0;
  let changedSections = 0;
  let changedCharacter = 0;
  let timelineShiftSec = 0;
  for (let index = 0; index < baseline.transitions.length; index++) {
    const before = baseline.transitions[index];
    const after = comparison.transitions[index];
    if (
      before.transitionCandidateId !== after.transitionCandidateId ||
      before.fromSectionId !== after.fromSectionId ||
      before.toSectionId !== after.toSectionId ||
      before.fromExitSec !== after.fromExitSec ||
      before.toEntrySec !== after.toEntrySec
    ) {
      changedTransitions++;
    }
    if (
      before.fromSectionId !== after.fromSectionId ||
      before.toSectionId !== after.toSectionId
    ) changedSections++;
    if (
      before.style !== after.style ||
      before.duration !== after.duration ||
      before.beatAlign !== after.beatAlign
    ) changedCharacter++;
    timelineShiftSec +=
      Math.abs(before.fromExitSec - after.fromExitSec) +
      Math.abs(before.toEntrySec - after.toEntrySec);
  }

  // With several handoffs, a real second journey changes at least two of
  // them. A two-track medley has only one handoff, so require a new section,
  // a noticeably different timeline, or a different transition character.
  if (baseline.transitions.length <= 1) {
    return changedSections > 0 || timelineShiftSec >= 12 || changedCharacter > 0;
  }
  return changedTransitions >= 2 ||
    (changedTransitions > 0 && (changedSections > 0 || timelineShiftSec >= 20 || changedCharacter >= 2));
}

function comparisonNoveltyScore(
  baseline: ArrangementPlan,
  comparison: ArrangementPlan,
) {
  return measureArrangementDistance(baseline, comparison).total * 10;
}

function validatedOptionChoiceIdentity(plan: ArrangementPlan) {
  return JSON.stringify({
    orderedTrackIds: plan.orderedTrackIds,
    transitionCandidateIds: plan.transitions.map(
      (transition) => transition.transitionCandidateId,
    ),
  });
}

function comparisonOptionStageData(
  projectBrief: ProjectBrief,
  design: MedleyDesignPayload,
  baseline: ArrangementPlan,
  validatedAlternatives: ValidatedArrangementOption[],
) {
  const hasPrevalidatedAlternative = validatedAlternatives.length > 0;
  return {
    task: hasPrevalidatedAlternative
      ? "Choose the strongest complete prevalidated arrangement option that gives a person a genuinely contrasting musical journey from every earlier draft. Use the supplied whole-journey score and minimumDistanceFromHistory, favoring a purposeful opening, energy arc, finale, safety, and measurable originality. Return one supplied option without changing any field."
      : "Create one contrasting, safe arrangement option for a person to compare with the baseline. " +
        "Use only the supplied transition candidates. Keep every selected track. It must pass the local measurable originality threshold against every earlier draft: use a new order, two different handoffs, or one substantially new section/timeline/transition character. " +
        "Do not invent timestamps, section IDs, track IDs, or FFmpeg instructions.",
    stageData: buildArrangementStageData(
      projectBrief,
      design,
      hasPrevalidatedAlternative ? validatedAlternatives : undefined,
    ),
    baseline: {
      orderedTrackIds: baseline.orderedTrackIds,
      transitions: baseline.transitions.map((transition) => ({
        transitionId: transition.transitionId,
        transitionCandidateId: transition.transitionCandidateId,
        style: transition.style,
        duration: transition.duration,
        beatAlign: transition.beatAlign,
      })),
    },
  };
}

/**
 * Provider-free fallback used only when the arrangement specialist cannot
 * produce a valid target-length plan. It uses authoritative local candidates
 * verbatim and never invents section IDs or timestamps.
 */
function fallbackTransitionOptions(
  design: MedleyDesignPayload,
  fromTrackId: string,
  toTrackId: string,
) {
  const pairCandidates = design.transitionMatrixSummary.filter(
    (item) => item.fromTrackId === fromTrackId && item.toTrackId === toTrackId,
  );
  // Preserve both the best-sounding and earliest-exit choices. Retaining only
  // the highest-scoring candidates can make every local fallback too long or
  // give a single track most of the medley.
  return [
    ...pairCandidates.slice().sort((a, b) => b.score - a.score).slice(0, 12),
    ...pairCandidates.slice().sort((a, b) => a.fromExitSec - b.fromExitSec).slice(0, 12),
  ].filter(
    (candidate, candidateIndex, allCandidates) =>
      allCandidates.findIndex(
        (other) =>
          other.fromTrackId === candidate.fromTrackId &&
          other.fromSectionId === candidate.fromSectionId &&
          other.toTrackId === candidate.toTrackId &&
          other.toSectionId === candidate.toSectionId &&
          other.fromExitSec === candidate.fromExitSec &&
          other.toEntrySec === candidate.toEntrySec,
      ) === candidateIndex,
  );
}

function findConnectedFallbackJourneys(
  design: MedleyDesignPayload,
  projectBrief: ProjectBrief,
): GlobalTrackJourney[] {
  const requiredTrackIds = [...new Set(projectBrief.recommendedOrderIds)];
  if (requiredTrackIds.length < 2) return [];
  return planGlobalTrackJourneys(design, {
    trackIds: requiredTrackIds,
    minimumTracks: requiredTrackIds.length,
    maximumTracks: requiredTrackIds.length,
    targetDurationSec: projectBrief.targetDurationSec,
    trackPriorities: Object.fromEntries(
      requiredTrackIds.map((trackId) => [trackId, "must"] as const),
    ),
    preferenceModel: design.preferenceModel,
    maximumJourneys: 32,
    beamWidth: 1_024,
  });
}

export function buildDeterministicArrangementFallback(
  design: MedleyDesignPayload,
  projectBrief: ProjectBrief,
  context: SpecialistContext,
): ArrangementPlan | null {
  const option = buildValidatedArrangementOptions(
    design,
    projectBrief,
    context,
    1,
  )[0];
  if (!option) return null;
  return ArrangementPlanSchema.parse({
    ...option.plan,
    strategy: "Local target-matched fallback",
    warnings: ["AI arrangement was unavailable; local transition candidates were used."],
  });
}

export type ValidatedArrangementOption = {
  optionId: string;
  estimatedDurationSec: number;
  score: number;
  journeyScore: GlobalJourneyScore;
  minimumDistanceFromHistory?: number;
  plan: ArrangementPlan;
};

const MAX_VARIANTS_PER_TERMINAL = 1_024;
const MAX_ARRANGEMENT_VARIANTS = 8_192;

export function scoreTransitionStyleFit(
  requestedStyle: unknown,
  transitionType: MedleyDesignPayload["transitionMatrixSummary"][number]["transitionType"],
) {
  const style = String(requestedStyle ?? "smooth-transitions");
  if (style === "smooth-transitions" || style === "acoustic") {
    switch (transitionType) {
      case "smooth_blend":
        return 1;
      case "energy_lift":
      case "energy_drop":
      case "build_transition":
      case "reset_moment":
        return 0.62;
      case "finale_launch":
        return 0.42;
      case "hard_cut":
      case "surprise_contrast":
        return 0.08;
      default:
        return 0.5;
    }
  }
  if (style === "dj-set") {
    switch (transitionType) {
      case "smooth_blend":
        return 0.86;
      case "hard_cut":
        return 0.78;
      case "energy_lift":
      case "build_transition":
      case "finale_launch":
        return 0.9;
      default:
        return 0.68;
    }
  }
  if (style === "mashup") {
    return transitionType === "hard_cut" ||
      transitionType === "surprise_contrast"
      ? 0.84
      : 0.72;
  }
  return transitionType === "hard_cut" ? 0.55 : 0.72;
}

type ArrangementVariant = {
  transitions: MedleyDesignPayload["transitionMatrixSummary"];
  score: number;
  partialDurationSec: number;
};

function retainTargetDurationVariants(
  variants: ArrangementVariant[],
  targetPartialDurationSec: number,
  maximumPartialDurationSec: number,
) {
  // Future timeline contributions cannot be negative after adjacency checks,
  // so a partial plan already beyond the accepted final ceiling can never be
  // repaired by adding more tracks.
  const byTerminalAndDuration = new Map<string, ArrangementVariant>();
  for (const variant of variants) {
    if (
      variant.partialDurationSec < 0 ||
      variant.partialDurationSec > maximumPartialDurationSec + 0.001
    ) {
      continue;
    }
    const terminal = variant.transitions.at(-1);
    if (!terminal) continue;
    const key = [
      createTransitionCandidateAuthority(terminal),
      Math.round(variant.partialDurationSec * 1_000),
    ].join("\u0000");
    const current = byTerminalAndDuration.get(key);
    if (!current || variant.score > current.score) {
      byTerminalAndDuration.set(key, variant);
    }
  }

  const byTerminal = new Map<string, ArrangementVariant[]>();
  for (const variant of byTerminalAndDuration.values()) {
    const terminalId = createTransitionCandidateAuthority(
      variant.transitions.at(-1)!,
    );
    byTerminal.set(terminalId, [
      ...(byTerminal.get(terminalId) ?? []),
      variant,
    ]);
  }
  const retainDiverse = (group: ArrangementVariant[], limit: number) => {
    if (group.length <= limit) return group;
    const byTarget = [...group].sort(
      (a, b) =>
        Math.abs(a.partialDurationSec - targetPartialDurationSec) -
          Math.abs(b.partialDurationSec - targetPartialDurationSec) ||
        b.score - a.score,
    );
    const byScore = [...group].sort((a, b) => b.score - a.score);
    const byDuration = [...group].sort(
      (a, b) => a.partialDurationSec - b.partialDurationSec,
    );
    const retained = [
      ...byTarget.slice(0, Math.max(1, limit - 192)),
      ...byScore.slice(0, 96),
      ...byDuration.slice(0, 48),
      ...byDuration.slice(-48),
    ];
    const seen = new Set<string>();
    return retained.filter((variant) => {
      const identity = variant.transitions
        .map((transition) => createTransitionCandidateAuthority(transition))
        .join("\u0000");
      if (seen.has(identity)) return false;
      seen.add(identity);
      return true;
    }).slice(0, limit);
  };

  const retained = [...byTerminal.values()].flatMap((group) =>
    retainDiverse(group, MAX_VARIANTS_PER_TERMINAL),
  );
  return retainDiverse(retained, MAX_ARRANGEMENT_VARIANTS);
}

/**
 * Enumerate complete, locally validated arrangements for the provider to
 * choose between. These are not a silent fallback: OpenRouter must still
 * return one exact option, and any provider failure still stops the workflow.
 */
export function buildValidatedArrangementOptions(
  design: MedleyDesignPayload,
  projectBrief: ProjectBrief,
  context: SpecialistContext,
  limit = 8,
): ValidatedArrangementOption[] {
  const requestedStyle = design.userConstraints.style;
  const targetDurationSec = projectBrief.targetDurationSec;
  const toleranceSec = Math.max(5, targetDurationSec * 0.1);
  const targetPartialDurationSec = Math.max(0, targetDurationSec - 30);
  const maximumPartialDurationSec = targetDurationSec + toleranceSec;
  const candidates = findConnectedFallbackJourneys(design, projectBrief)
    .slice(0, 32)
    .flatMap(
    (journey) => {
      const orderedTrackIds = journey.orderedTrackIds;
      const maximumTrackSegmentSec = orderedTrackIds.length >= 3
        ? targetDurationSec * (targetDurationSec >= 180 ? 0.6 : 0.8)
        : null;
      let variants: ArrangementVariant[] = [{
        transitions: [],
        score: 0,
        partialDurationSec: 0,
      }];
      for (let index = 0; index < orderedTrackIds.length - 1; index++) {
        const options = fallbackTransitionOptions(
          design,
          orderedTrackIds[index],
          orderedTrackIds[index + 1],
        );
        if (!options.length) return [];
        variants = variants.flatMap((variant) => {
          const previous = variant.transitions.at(-1);
          return options.flatMap((transition) => {
            const segmentDurationSec = previous
              ? transition.fromExitSec - previous.toEntrySec
              : transition.fromExitSec;
            const { duration: estDuration } = selectValidatedTransitionParams(transition);
            if (
              (previous &&
                segmentDurationSec < Math.max(estDuration, 0.5)) ||
              (maximumTrackSegmentSec !== null &&
                segmentDurationSec > maximumTrackSegmentSec)
            ) {
              return [];
            }
            const segDurationBonus =
              segmentDurationSec > 135
                ? -0.18
                : segmentDurationSec >= 24 && segmentDurationSec <= 105
                  ? 0.08
                  : 0;
            const toTrackDur = context.durationsByTrackId.get(transition.toTrackId) ?? 0;
            const entryHookBonus =
              transition.toEntrySec <= 1 && toTrackDur > 45
                ? -0.18
                : transition.toEntrySec >= 12
                  ? 0.06
                  : 0;
            return [{
            transitions: [...variant.transitions, transition],
            score:
              variant.score +
              transition.score * 0.72 +
              scoreTransitionStyleFit(
                requestedStyle,
                transition.transitionType,
              ) *
                0.22 +
              segDurationBonus +
              entryHookBonus,
              partialDurationSec:
                variant.partialDurationSec +
                segmentDurationSec -
                estDuration,
            }];
          });
        });
        variants = retainTargetDurationVariants(
          variants,
          targetPartialDurationSec,
          maximumPartialDurationSec,
        );
        if (!variants.length) return [];
      }
      const topVariants = variants.length > 32
        ? [...variants]
            .sort((a, b) => {
              const aDist = Math.abs(a.partialDurationSec - targetPartialDurationSec);
              const bDist = Math.abs(b.partialDurationSec - targetPartialDurationSec);
              return b.score - a.score || aDist - bDist;
            })
            .slice(0, 32)
        : variants;
      return topVariants.map((variant) => {
      const plan = ArrangementPlanSchema.parse({
        schemaVersion: 1,
        arrangementVersion: 1,
        projectId: projectBrief.projectId,
        strategy: "Locally validated arrangement option",
        orderedTrackIds,
        transitions: compileVariantTransitions(
          variant.transitions,
          context.durationsByTrackId,
        ),
        confidence: Math.min(1, variant.score / Math.max(1, orderedTrackIds.length - 1)),
        warnings: ["Every transition is copied from locally measured candidate data."],
      });
      const edgeQuality = variant.score /
        Math.max(1, orderedTrackIds.length - 1);
      const styleQuality =
        variant.transitions.reduce(
          (sum, transition) =>
            sum +
            scoreTransitionStyleFit(
              requestedStyle,
              transition.transitionType,
            ),
          0,
        ) / Math.max(1, variant.transitions.length);
      const durationSec = estimateArrangementDurationSec(plan, context);
      const durationQuality = durationSec === null
        ? 0
        : Math.max(
            0,
            1 - Math.abs(durationSec - targetDurationSec) / toleranceSec,
          );
      const scoredJourney = scoreGlobalTrackJourney(design, {
        objective: journey.objective,
        orderedTrackIds,
        transitions: variant.transitions,
        targetDurationSec,
        trackPriorities: Object.fromEntries(
          orderedTrackIds.map((trackId) => [trackId, "must"] as const),
        ),
        preferenceModel: design.preferenceModel,
      });
      const pacingBalanceQuality = computePlanPacingBalanceQuality(plan, context);
      return {
        plan,
        score:
          scoredJourney.score.overall * 0.44 +
          edgeQuality * 0.14 +
          durationQuality * 0.1 +
          styleQuality * 0.12 +
          pacingBalanceQuality * 0.2,
        journeyScore: scoredJourney.score,
        durationSec,
        errors: validateArrangementContext(plan, context),
      };
      });
    },
  )
    .filter((candidate) => candidate.errors.length === 0)
    .sort((a, b) => {
      const aDistance = Math.abs((a.durationSec ?? Infinity) - targetDurationSec);
      const bDistance = Math.abs((b.durationSec ?? Infinity) - targetDurationSec);
      return b.score - a.score || aDistance - bDistance;
    });
  const seen = new Set<string>();
  const uniqueCandidates = candidates
    .filter((candidate) => {
      const identity = candidate.plan.transitions
        .map((transition) => transition.transitionCandidateId)
        .join("\u0000");
      if (seen.has(identity)) return false;
      seen.add(identity);
      return candidate.durationSec !== null;
    })
    .slice(0, Math.max(64, limit * 16));
  if (!uniqueCandidates.length || limit <= 0) return [];

  // Keep the strongest option first, but deliberately make the rest of the
  // provider's menu musically different. Without this, near-duplicate
  // highest-ranked timelines crowd out compelling alternate journeys.
  const selected = [uniqueCandidates[0]];
  while (selected.length < limit && selected.length < uniqueCandidates.length) {
    const remaining = uniqueCandidates.filter((candidate) => !selected.includes(candidate));
    const next = remaining
      .map((candidate) => {
        const novelty = Math.min(
          ...selected.map((chosen) => comparisonNoveltyScore(chosen.plan, candidate.plan)),
        );
        const durationQuality = Math.max(
          0,
          1 - Math.abs(candidate.durationSec! - targetDurationSec) / toleranceSec,
        );
        const scoreQuality = Math.max(0, Math.min(1, candidate.score / Math.max(1, uniqueCandidates[0].score)));
        return { candidate, value: novelty * 0.7 + durationQuality * 0.2 + scoreQuality * 0.1 };
      })
      .sort((a, b) => b.value - a.value || b.candidate.score - a.candidate.score)[0];
    if (!next) break;
    selected.push(next.candidate);
  }
  return selected
    .map((candidate, index) => ({
      optionId: `validated-option-${index + 1}`,
      estimatedDurationSec: candidate.durationSec!,
      score: candidate.score,
      journeyScore: candidate.journeyScore,
      plan: candidate.plan,
    }));
}

/**
 * If the requested target duration cannot be satisfied by any valid local
 * arrangement of the selected tracks (for example, a 3-track subset whose
 * maximum medley duration is ~485s when the user's target slider is set to
 * 600s), find the closest target duration that produces at least one locally
 * validated arrangement option.
 */
export function resolveAchievableTargetDurationSec(
  design: MedleyDesignPayload,
  requestedTargetDurationSec: number,
  projectId = "target-duration-probe",
  contextOverride?: SpecialistContext,
): number {
  if (!Number.isFinite(requestedTargetDurationSec) || requestedTargetDurationSec <= 0) {
    return requestedTargetDurationSec;
  }
  const baseContext = contextOverride ?? buildContext(design);
  const initialContext: SpecialistContext = {
    ...baseContext,
    targetDurationSec: requestedTargetDurationSec,
  };
  const initialBrief = buildDeterministicProjectBrief(
    design,
    projectId,
    requestedTargetDurationSec,
    initialContext,
  );
  if (!initialBrief) return requestedTargetDurationSec;
  if (buildValidatedArrangementOptions(design, initialBrief, initialContext, 1).length > 0) {
    return requestedTargetDurationSec;
  }

  const requestedStyle = design.userConstraints.style;
  const targetPartialDurationSec = Math.max(0, requestedTargetDurationSec - 30);
  const unboundedMaximumPartialSec =
    Math.max(
      requestedTargetDurationSec,
      design.tracks.reduce(
        (sum, track) => sum + Math.max(0, track.durationSec || 0),
        0,
      ),
    ) + 60;

  const achievableCandidates = findConnectedFallbackJourneys(design, initialBrief)
    .slice(0, 16)
    .flatMap((journey) => {
      const orderedTrackIds = journey.orderedTrackIds;
      let variants: ArrangementVariant[] = [{
        transitions: [],
        score: 0,
        partialDurationSec: 0,
      }];
      for (let index = 0; index < orderedTrackIds.length - 1; index++) {
        const options = fallbackTransitionOptions(
          design,
          orderedTrackIds[index],
          orderedTrackIds[index + 1],
        );
        if (!options.length) return [];
        variants = variants.flatMap((variant) => {
          const previous = variant.transitions.at(-1);
          return options.flatMap((transition) => {
            const segmentDurationSec = previous
              ? transition.fromExitSec - previous.toEntrySec
              : transition.fromExitSec;
            const { duration: estDuration } = selectValidatedTransitionParams(transition);
            if (
              previous
                ? segmentDurationSec < Math.max(estDuration, 0.5)
                : segmentDurationSec <= 0
            ) {
              return [];
            }
            return [{
              transitions: [...variant.transitions, transition],
              score:
                variant.score +
                transition.score * 0.75 +
                scoreTransitionStyleFit(
                  requestedStyle,
                  transition.transitionType,
                ) *
                  0.25,
              partialDurationSec:
                variant.partialDurationSec +
                segmentDurationSec -
                estDuration,
            }];
          });
        });
        variants = retainTargetDurationVariants(
          variants,
          targetPartialDurationSec,
          unboundedMaximumPartialSec,
        );
        if (!variants.length) return [];
      }
      const topVariants = variants.length > 64
        ? [...variants]
            .sort((a, b) => {
              const aDist = Math.abs(a.partialDurationSec - targetPartialDurationSec);
              const bDist = Math.abs(b.partialDurationSec - targetPartialDurationSec);
              return aDist - bDist || b.score - a.score;
            })
            .slice(0, 64)
        : variants;
      return topVariants.flatMap((variant) => {
        const plan = ArrangementPlanSchema.parse({
          schemaVersion: 1,
          arrangementVersion: 1,
          projectId: initialBrief.projectId,
          strategy: "Locally validated arrangement option",
          orderedTrackIds,
          transitions: compileVariantTransitions(
            variant.transitions,
            initialContext.durationsByTrackId,
          ),
          confidence: Math.min(1, variant.score / Math.max(1, orderedTrackIds.length - 1)),
          warnings: ["Every transition is copied from locally measured candidate data."],
        });
        const durationSec = estimateArrangementDurationSec(plan, initialContext);
        if (durationSec === null || durationSec <= 0) return [];
        const candidateTargetSec = Math.max(10, Math.round(durationSec));
        const errors = validateArrangementContext(plan, {
          ...baseContext,
          targetDurationSec: candidateTargetSec,
        });
        if (errors.length > 0) return [];
        return [{
          candidateTargetSec,
          durationSec,
          score: variant.score,
        }];
      });
    })
    .sort(
      (a, b) =>
        Math.abs(a.durationSec - requestedTargetDurationSec) -
          Math.abs(b.durationSec - requestedTargetDurationSec) ||
        b.score - a.score,
    );

  const triedTargets = new Set<number>();
  for (const candidate of achievableCandidates) {
    if (triedTargets.has(candidate.candidateTargetSec)) continue;
    triedTargets.add(candidate.candidateTargetSec);
    const probeContext: SpecialistContext = {
      ...baseContext,
      targetDurationSec: candidate.candidateTargetSec,
    };
    const probeBrief: ProjectBrief = {
      ...initialBrief,
      targetDurationSec: candidate.candidateTargetSec,
    };
    if (buildValidatedArrangementOptions(design, probeBrief, probeContext, 1).length > 0) {
      return candidate.candidateTargetSec;
    }
  }
  return requestedTargetDurationSec;
}

async function requestStructuredArtifact<T>(
  options: StructuredRequestOptions<T>,
): Promise<T> {
  const {
    role,
    config,
    signal,
    schema,
    toolName,
    systemInstruction,
    tools,
    prompt,
    contextualValidate,
    onLog,
    onModel,
  } = options;
  let lastError: unknown = null;
  for (const attempt of getAutomaticProviderAttempts(
    role,
    config,
    options.stage,
    toolName,
  )) {
    const { provider, model } = attempt;
    assertActive(signal);
    onModel(model);
    onLog(`Specialist ${role}: ${provider}/${model}`);
    let repairAttempt = 0;
    let usedStructuredOutputFallback = false;
    let message = prompt;
    const sendStructuredOutput = async (currentMessage: string, currentRepairAttempt: number) => {
      usedStructuredOutputFallback = true;
      const structuredSession = createProviderSession(
        { ...config, provider, model },
        systemInstruction,
        tools,
        0.1,
        [],
        {
          stage: options.stage,
          role,
          structuredOutput: {
            name: toolName,
            schema: z.toJSONSchema(schema),
          },
          onRequestAudit: options.onRequestAudit,
        },
      );
      return structuredSession.send(currentMessage, {
        signal,
        requestId: `${options.sessionId}:${options.stage}:${model}:${currentRepairAttempt}:json-schema`,
        timeoutMs: PROVIDER_REQUEST_TIMEOUT_MS,
        messageCategory: currentRepairAttempt ? "repairErrors" : "stageData",
      });
    };
    while (repairAttempt <= 1) {
      try {
        let result;
        if (usedStructuredOutputFallback) {
          result = await sendStructuredOutput(message, repairAttempt);
        } else {
          const session = createProviderSession(
            // The browser carries only server-managed sentinels when configured;
            // each provider route resolves its real credential locally.
            { ...config, provider, model },
            systemInstruction,
            tools,
            0.1,
            [],
            {
              stage: options.stage,
              role,
              requiredToolName: toolName,
              onRequestAudit: options.onRequestAudit,
            },
          );
          try {
            result = await session.send(message, {
              signal,
              requestId: `${options.sessionId}:${options.stage}:${model}:${repairAttempt}`,
              timeoutMs: PROVIDER_REQUEST_TIMEOUT_MS,
              messageCategory: repairAttempt ? "repairErrors" : "stageData",
            });
          } catch (error: any) {
            const isToolCallParseError = Boolean(
              error?.rawArguments ||
                /Failed to parse tool call arguments/i.test(error?.message || ""),
            );
            if (
              (error?.status !== 400 && !isToolCallParseError) ||
              usedStructuredOutputFallback
            ) {
              throw error;
            }
            onLog(
              `Specialist ${role}: ${model} ${isToolCallParseError ? "returned malformed tool-call JSON" : "rejected the tool-call request"}. Retrying once with OpenRouter strict JSON Schema output.`,
            );
            result = await sendStructuredOutput(message, repairAttempt);
          }
        }
        assertActive(signal);
        let call = result.functionCalls?.find(
          (item) => item.name === toolName,
        );
        let textArtifact = call
          ? null
          : extractStructuredArtifactFromText(result.text ?? "", toolName);
        if (!call && textArtifact === null && !usedStructuredOutputFallback) {
          onLog(
            `Specialist ${role}: ${model} returned no ${toolName} tool call. Retrying once with OpenRouter strict JSON Schema output.`,
          );
          const structuredResult = await sendStructuredOutput(message, repairAttempt);
          call = structuredResult.functionCalls?.find(
            (item) => item.name === toolName,
          );
          textArtifact = call
            ? null
            : extractStructuredArtifactFromText(structuredResult.text ?? "", toolName);
        }
        if (!call && textArtifact === null) {
          throw new Error(
            `Expected tool call ${toolName}, but the model returned neither a matching call nor a valid JSON artifact`,
          );
        }
        if (!call) {
          onLog(
            `Specialist ${role}: ${model} returned a validated JSON artifact instead of the ${toolName} tool wrapper.`,
          );
        }
        const parsed = schema.safeParse(call ? call.args : textArtifact);
        const canonical = parsed.success
          ? (options.canonicalize?.(parsed.data) ?? parsed.data)
          : null;
        const issues = parsed.success
          ? (contextualValidate?.(canonical as T) ?? [])
          : formatValidationIssues(parsed.error);
        if (parsed.success && issues.length === 0) return canonical as T;
        const boundedIssues = compactSpecialistRepairIssues(issues);
        if (repairAttempt === 0) {
          repairAttempt++;
          message = buildSpecialistRepairPrompt({
            toolName,
            originalPrompt: prompt,
            issues: boundedIssues,
          });
          onLog(
            `Validation repair requested from ${model}: ${boundedIssues.join("; ")}`,
          );
          options.onRepair?.();
          continue;
        }
        throw new Error(
          `Validation failed after repair: ${boundedIssues.join("; ")}`,
        );
      } catch (error: any) {
        lastError = error;
        if (signal.aborted) throw error;
        onLog(
          `Specialist fallback from ${provider}/${model}: ${error?.message || error}`,
        );
        // A provider rejection cannot be repaired by repeating the same
        // request. Move straight to the next configured provider.
        break;
      }
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error(`All ${role} specialist models failed`);
}

export async function selectAiBestMixPool(options: {
  sessionId: string;
  config: MedleyConfig;
  design: MedleyDesignPayload;
  signal: AbortSignal;
  onLog: (message: string) => void;
  onModel?: (model: string) => void;
  onRequestAudit?: (audit: ProviderRequestAudit) => void;
}): Promise<AiBestMixCurationOption> {
  const curationOptions = buildAiBestMixCurationOptions(options.design, {
    targetDurationMinutes: options.config.targetDuration,
    minimumTracks: options.config.aiBestMixMinimumTracks,
    maximumTracks: options.config.aiBestMixMaximumTracks,
    trackPriorities: options.config.aiBestMixTrackPriorities as Record<
      string,
      AiBestMixTrackPriority
    >,
  });
  if (!curationOptions.length) {
    throw new Error(
      "AI Best Mix could not find a connected, locally measured subset that satisfies the track limits and must-include choices.",
    );
  }
  options.onLog(
    `AI Best Mix prepared ${curationOptions.length} locally measured pool option(s) for constrained OpenRouter selection.`,
  );
  const choice = await requestStructuredArtifact({
    role: "arrangement",
    stage: "context_brief",
    config: options.config,
    sessionId: options.sessionId,
    signal: options.signal,
    schema: AiBestMixCurationChoiceSchema,
    toolName: "select_ai_best_mix",
    systemInstruction:
      "You are the music curator for AI Best Mix. Choose exactly one supplied curation option. Judge the complete musical journey using only supplied local BPM, key, energy, compatibility, and priority facts. Never invent tracks or alter an option.",
    tools: [{
      type: "function",
      function: {
        name: "select_ai_best_mix",
        description: "Select one complete, locally prevalidated AI Best Mix pool option.",
        parameters: z.toJSONSchema(AiBestMixCurationChoiceSchema),
      },
    }],
    prompt: JSON.stringify({
      task:
        "Choose the most musically coherent and creatively purposeful pool option. Retain must-include tracks, reward preferred tracks when musical quality remains strong, and choose a subset rather than keeping weak fits.",
      targetDurationMinutes: options.config.targetDuration,
      tracks: options.design.tracks.map((track) => ({
        trackId: track.trackId,
        filename: track.filename,
        tempoEstimate: track.tempoEstimate,
        tempoConfidence: track.tempoConfidence,
        keyEstimate: track.keyEstimate,
        keyConfidence: track.keyConfidence,
        averageEnergy: track.averageEnergy,
        peakEnergy: track.peakEnergy,
        priority: options.config.aiBestMixTrackPriorities[track.trackId] ?? "optional",
      })),
      curationOptions,
      rules: [
        "Return one supplied optionId exactly.",
        "Do not add, remove, or reorder track IDs.",
        "Explain the musical reason briefly without claiming unsupported lyrical or emotional facts.",
      ],
    }),
    contextualValidate: (candidate) =>
      curationOptions.some((option) => option.optionId === candidate.optionId)
        ? []
        : ["optionId: Must identify one supplied curation option"],
    onLog: options.onLog,
    onModel: (model) => options.onModel?.(model),
    onRequestAudit: options.onRequestAudit,
  });
  const selected = curationOptions.find((option) => option.optionId === choice.optionId);
  if (!selected) throw new Error("AI Best Mix returned an unknown pool option");
  options.onLog(
    `AI Best Mix selected ${selected.selectedTrackIds.length} track(s) for a ${selected.direction.replaceAll("_", " ")} direction: ${choice.reason}`,
  );
  return selected;
}

async function runProductionRole(options: {
  workflow: WorkflowOptions;
  plan: ArrangementPlan;
  correctionCount: number;
  review: QualityReview | null;
  repairErrors?: string[];
  executionVersion: number;
  onRepair: () => void;
  onModel: (model: string) => void;
}): Promise<ExecutionReport> {
  const { workflow, plan, correctionCount, executionVersion } = options;
  assertActive(workflow.signal);
  // v4 deliberately has no production specialist. The locked arrangement is
  // compiled directly into authoritative transition requests, which prevents a
  // model from mutating IDs, timestamps, or retrying an invalid tool payload.
  workflow.onStage(correctionCount ? "correction" : "production", null, null);
  workflow.onLog("Deterministic execution compiler: applying locked transitions.");
  const attemptedTransitions = [];
  for (const transition of plan.transitions) {
    assertActive(workflow.signal);
    const request = {
      transitionId: transition.transitionId,
      fromTrackId: transition.fromTrackId,
      fromSectionId: transition.fromSectionId,
      toTrackId: transition.toTrackId,
      toSectionId: transition.toSectionId,
      style: transition.style,
      duration: transition.duration,
      beatAlign: transition.beatAlign,
      notes: transition.notes,
    };
    const response = await fetch("/api/apply-transition", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": `${workflow.sessionId}:transition:${executionVersion}:${transition.transitionId}`,
      },
      body: JSON.stringify({
        ...request,
        sessionId: workflow.sessionId,
        executionVersion,
      }),
      signal: workflow.signal,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data?.success === false) {
      throw new Error(
        data?.error || `Transition ${transition.transitionId} failed (${response.status})`,
      );
    }
    attemptedTransitions.push({
      ...transition,
      success: true,
      actualFromExitSec: data.actualFromExitSec,
      actualToEntrySec: data.actualToEntrySec,
      previewPath: data.outputPath ?? null,
      error: null,
    });
  }
  const report = ExecutionReportSchema.parse({
    schemaVersion: 1,
    executionVersion,
    arrangementVersion: plan.arrangementVersion,
    attemptedTransitions,
    technicalWarnings: [],
    unresolvedFailures: [],
    completedAt: new Date().toISOString(),
  });
  await readJsonResponse(
    await fetch("/api/session/execution-report", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": `${workflow.sessionId}:execution-report:${executionVersion}`,
      },
      body: JSON.stringify({ sessionId: workflow.sessionId, report }),
      signal: workflow.signal,
    }),
  );
  return report;
}

async function requireAutomaticManualReview(
  workflow: WorkflowOptions,
  reason: string,
) {
  await readJsonResponse(
    await fetch("/api/session/manual-review-required", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": `${workflow.sessionId}:manual-review:${workflow.requestSequence}`,
      },
      body: JSON.stringify({ sessionId: workflow.sessionId, reason }),
      signal: workflow.signal,
    }),
  );
}

function makeCheckpoint(
  base: Omit<
    AutomaticWorkflowCheckpoint,
    "schemaVersion" | "workflowMode" | "savedAt"
  >,
): AutomaticWorkflowCheckpoint {
  return {
    ...base,
    schemaVersion: 3,
    workflowVersion: base.workflowVersion ?? 4,
    workflowMode: "automatic",
    savedAt: new Date().toISOString(),
  };
}

function describeAudioReviewDiagnostics(diagnostics: any): string {
  if (!diagnostics || typeof diagnostics !== "object") return "";
  const parts: string[] = [];
  if (diagnostics.audioConfirmed) {
    parts.push(`audio received (${Number(diagnostics.audioTokens).toLocaleString("en-US")} audio tokens)`);
  } else {
    parts.push("audio receipt unconfirmed by the provider");
  }
  const attempts = Number(diagnostics.attempts);
  if (Number.isFinite(attempts) && attempts > 0) {
    parts.push(`${attempts} attempt${attempts === 1 ? "" : "s"}`);
  }
  if (typeof diagnostics.costUsd === "number") {
    parts.push(`about $${diagnostics.costUsd.toFixed(4)}`);
  }
  if (typeof diagnostics.latencyMs === "number") {
    parts.push(`${(diagnostics.latencyMs / 1000).toFixed(1)}s`);
  }
  return ` (${parts.join(" · ")})`;
}

export async function runAutomaticSpecialistWorkflow(options: WorkflowOptions) {
  if (options.resume && options.resume.workflowVersion !== 4) {
    throw new Error(
      "This is an Automatic workflow v3 checkpoint. It is preserved and cannot resume through workflow v4.",
    );
  }
  const context = buildContext(options.design);
  let checkpoint = options.resume
    ? makeCheckpoint({
        ...options.resume,
        // A page reload resets the browser-local counter. Claim the checkpoint
        // with a sequence strictly newer than the saved owner so the resumed
        // run can advance it while writes from an older tab stay stale.
        activeRequestSequence: Math.max(
          options.requestSequence,
          options.resume.activeRequestSequence + 1,
        ),
        selectedTrackIds: options.library.length
          ? options.library.map((track) => track.id)
          : options.resume.selectedTrackIds,
      })
    : makeCheckpoint({
        sessionId: options.sessionId,
        automaticStrategy: options.config.automaticStrategy,
        stage: "context_brief",
        activeRole: null,
        activeModel: null,
        activeRequestSequence: options.requestSequence,
        attemptedModels: [],
        repairCount: 0,
        correctionCount: 0,
        selectedTrackIds: options.library.map((track) => track.id),
        projectBrief: null,
        arrangementPlan: null,
        arrangementHistory: [],
        executionReport: null,
        currentCandidate: null,
        qualityReview: null,
      });
  if (checkpoint.stage === "manual_review_required") {
    options.onStage("manual_review_required", null, null);
    return {
      summary:
        "Manual review is still required. No provider request or rerender was made while restoring this session.",
      candidateId: null,
      outputPath: null,
      qualityReview: checkpoint.qualityReview,
      manualReviewRequired: true,
    };
  }
  const saveProgress = (patch: Partial<AutomaticWorkflowCheckpoint>) => {
    checkpoint = makeCheckpoint({ ...checkpoint, ...patch });
    Promise.resolve(options.onCheckpoint(checkpoint)).catch((error) => {
      options.onLog(
        `Non-critical checkpoint update failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    });
  };
  const saveRequired = async (patch: Partial<AutomaticWorkflowCheckpoint>) => {
    checkpoint = makeCheckpoint({ ...checkpoint, ...patch });
    try {
      await options.onCheckpoint(checkpoint);
    } catch (error: any) {
      if (isAbortLike(error) || options.signal.aborted) throw error;
      throw new Error(
        `Checkpoint persistence failure: ${error?.message || String(error)}`,
      );
    }
  };

  let projectBrief = checkpoint.projectBrief;
  if (!projectBrief) {
    options.onStage("context_brief", null, null);
    saveProgress({
      stage: "context_brief",
      activeRole: null,
      activeModel: null,
    });
    const rawTargetDurationSec = Number.isFinite(context.targetDurationSec)
      ? context.targetDurationSec!
      : options.config.targetDuration * 60;
    const targetDurationSec = resolveAchievableTargetDurationSec(
      options.design,
      rawTargetDurationSec,
      options.sessionId,
      context,
    );
    if (Math.abs(targetDurationSec - rawTargetDurationSec) > 0.5) {
      options.onLog(
        `Adjusted target duration from ${Math.round(rawTargetDurationSec)}s to ${targetDurationSec}s to fit the achievable timeline of the ${options.design.tracks.length} selected track(s).`,
      );
    }
    context.targetDurationSec = targetDurationSec;
    projectBrief = buildDeterministicProjectBrief(
      options.design,
      options.sessionId,
      targetDurationSec,
      context,
    );
    if (!projectBrief) throw new Error("Could not build a deterministic project brief");
    options.onLog("Deterministic project brief generated locally.");
    await readJsonResponse(
      await fetch("/api/session/project-brief", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": `${options.sessionId}:project-brief`,
        },
        body: JSON.stringify({
          sessionId: options.sessionId,
          brief: projectBrief,
        }),
        signal: options.signal,
      }),
    );
    await saveRequired({ stage: "arrangement", projectBrief });
  } else {
    let targetAdaptedOnResume = false;
    if (!checkpoint.arrangementPlan) {
      const adaptedTargetSec = resolveAchievableTargetDurationSec(
        options.design,
        projectBrief.targetDurationSec,
        options.sessionId,
        context,
      );
      if (Math.abs(adaptedTargetSec - projectBrief.targetDurationSec) > 0.5) {
        options.onLog(
          `Adjusted target duration from ${Math.round(projectBrief.targetDurationSec)}s to ${adaptedTargetSec}s to fit the achievable timeline of the ${options.design.tracks.length} selected track(s).`,
        );
        context.targetDurationSec = adaptedTargetSec;
        projectBrief = {
          ...projectBrief,
          targetDurationSec: adaptedTargetSec,
        };
        targetAdaptedOnResume = true;
      }
    }
    await readJsonResponse(
      await fetch("/api/session/project-brief", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": targetAdaptedOnResume
            ? `${options.sessionId}:project-brief:${Math.round(projectBrief.targetDurationSec)}`
            : `${options.sessionId}:project-brief`,
        },
        body: JSON.stringify({
          sessionId: options.sessionId,
          brief: projectBrief,
        }),
        signal: options.signal,
      }),
    );
  }

  const arrangementContext: SpecialistContext = {
    ...context,
    targetDurationSec: projectBrief.targetDurationSec,
  };
  const validatedArrangementOptions = buildValidatedArrangementOptions(
    options.design,
    projectBrief,
    arrangementContext,
  );
  let arrangementPlan = checkpoint.arrangementPlan;
  if (arrangementPlan) {
    const resumeErrors = validateArrangementForWorkflow(
      arrangementPlan,
      arrangementContext,
      projectBrief,
      options.sessionId,
    );
    if (resumeErrors.length) {
      throw new Error(
        `The saved arrangement is no longer valid: ${resumeErrors.join("; ")}. ` +
        "No draft was rendered. Retry the AI arrangement or change the OpenRouter model.",
      );
    }
  }
  if (!arrangementPlan) {
    if (validatedArrangementOptions.length) {
      options.onLog(
        `Local authority checks prepared ${validatedArrangementOptions.length} complete arrangement option(s) for OpenRouter selection.` +
          (arrangementContext.openingTrackId
            ? ` Every option starts with your chosen song: ${
                options.design.tracks.find((track) => track.trackId === arrangementContext.openingTrackId)?.filename ?? arrangementContext.openingTrackId
              }.`
            : ""),
      );
    } else {
      options.onLog(
        "No complete prevalidated arrangement option was available. OpenRouter was not called because it cannot repair missing or incompatible local transition authority.",
      );
      throw new Error(
        "No valid arrangement could be built from the saved local transition analysis. " +
        "OpenRouter was not called and no draft was rendered. The saved transition choices cannot include every selected track within the requested duration and balance limits. " +
        "Cancel this attempt and start a new arrangement so local analysis can rebuild complete transition coverage." +
        (arrangementContext.openingTrackId
          ? " You also chose a song to start with; if this keeps happening, try a different starting song or leave it on automatic."
          : ""),
      );
    }
    options.onStage(
      "arrangement",
      "arrangement",
      options.config.automaticOpenRouterFallbackModel ?? "google/gemini-3.1-pro-preview",
    );
    saveProgress({
      stage: "arrangement",
      activeRole: "arrangement",
      activeModel: options.config.automaticOpenRouterFallbackModel ?? "google/gemini-3.1-pro-preview",
    });
    try {
      arrangementPlan = await requestStructuredArtifact({
      role: "arrangement",
      stage: "arrangement",
      config: options.config,
      sessionId: options.sessionId,
      signal: options.signal,
      schema: ArrangementPlanSchema,
      toolName: "set_design_plan",
      systemInstruction: SPECIALIST_SYSTEM_PROMPTS.arrangement,
      tools: [...SPECIALIST_TOOLS.arrangement],
      prompt: JSON.stringify(
        buildArrangementStageData(
          projectBrief,
          options.design,
          validatedArrangementOptions,
        ),
      ),
      contextualValidate: (plan) => {
        const errors = validateArrangementForWorkflow(
          plan,
          arrangementContext,
          projectBrief,
          options.sessionId,
        );
        if (
          validatedArrangementOptions.length &&
          !validatedArrangementOptions.some(
            (option) =>
              validatedOptionChoiceIdentity(option.plan) ===
              validatedOptionChoiceIdentity(plan),
          )
        ) {
          errors.push(
            "plan: Must use the orderedTrackIds and transitionCandidateIds from one validatedArrangementOption.plan without combining options",
          );
        }
        return errors;
      },
      canonicalize: (plan) =>
        bindLegacyArrangementAuthority(plan, arrangementContext),
      onLog: options.onLog,
      onModel: (model) => {
        options.onStage("arrangement", "arrangement", model);
        saveProgress({
          activeRole: "arrangement",
          activeModel: model,
          attemptedModels: [...new Set([...checkpoint.attemptedModels, model])],
        });
      },
      onRepair: () => saveProgress({ repairCount: checkpoint.repairCount + 1 }),
      onRequestAudit: options.onProviderRequestAudit,
      });
    } catch (error: any) {
      if (options.signal.aborted || isAbortLike(error)) throw error;
      throw new Error(
        "OpenRouter could not produce a valid arrangement. No draft was rendered and no local fallback was used. " +
        `Retry the arrangement or change the OpenRouter model. ${error?.message || ""}`.trim(),
        { cause: error },
      );
    }
    await readJsonResponse(
      await fetch("/api/session/design-plan", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": `${options.sessionId}:arrangement:${arrangementPlan.arrangementVersion}`,
        },
        body: JSON.stringify({
          sessionId: options.sessionId,
          plan: arrangementPlan,
        }),
        signal: options.signal,
      }),
    );
    await saveRequired({
      stage: "production",
      arrangementPlan,
      arrangementHistory: [arrangementPlan],
    });
  } else {
    await readJsonResponse(
      await fetch("/api/session/design-plan", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": `${options.sessionId}:arrangement:${arrangementPlan.arrangementVersion}`,
        },
        body: JSON.stringify({
          sessionId: options.sessionId,
          plan: arrangementPlan,
        }),
        signal: options.signal,
      }),
    );
  }

  let correctionCount = checkpoint.correctionCount;
  let currentCandidate = checkpoint.currentCandidate;
  let qualityReview = checkpoint.qualityReview;
  let arrangementHistory = checkpoint.arrangementHistory?.length
    ? [...checkpoint.arrangementHistory]
    : arrangementPlan
      ? [arrangementPlan]
      : [];
  let productionRepairErrors: string[] = [];
  if (options.resume && checkpoint.stage === "review_candidate") {
    let stateView: any;
    try {
      stateView = await readJsonResponse(
        await fetch(
          `/api/session/${encodeURIComponent(options.sessionId)}/state`,
          { signal: options.signal },
        ),
      );
    } catch (error: any) {
      if (isAbortLike(error) || options.signal.aborted) throw error;
      throw new Error(
        "Could not reconcile the registered candidate after restart. Existing drafts were preserved and no rerender was attempted. " +
          (error?.message || String(error)),
      );
    }
    const registeredCandidate = selectRegisteredResumeCandidate(
      stateView?.manifest,
      arrangementPlan.arrangementVersion,
    );
    if (registeredCandidate) {
      currentCandidate = registeredCandidate;
      qualityReview = null;
      options.onLog(
        `Recovered registered Draft ${registeredCandidate.candidateVersion} after restart; continuing with review without rerendering.`,
      );
      await saveRequired({
        stage: "quality_review",
        currentCandidate,
        qualityReview,
      });
    }
  }
  const targetDraftCount =
    checkpoint.automaticStrategy === "ai-best-mix" ? MAX_COMPLETE_CANDIDATES : 2;
  const requestDistinctComparisonPlan = async (
    baseline: ArrangementPlan,
  ): Promise<ArrangementPlan> => {
    const usedPlanChoices = new Set(
      arrangementHistory.map((plan) => comparisonPlanIdentity(plan)),
    );
    const validatedAlternatives = validatedArrangementOptions
      .map((option) => ({
        ...option,
        minimumDistanceFromHistory: minimumArrangementDistanceFromHistory(
          option.plan,
          arrangementHistory,
        ),
      }))
      .filter(
        (option) =>
          !usedPlanChoices.has(comparisonPlanIdentity(option.plan)) &&
          isMaterialComparisonPlan(baseline, option.plan) &&
          isArrangementDistinctFromHistory(option.plan, arrangementHistory),
      );
    const requestedDraftNumber = arrangementHistory.length + 1;
    options.onLog(
      validatedAlternatives.length
        ? `Building Draft ${requestedDraftNumber} from ${validatedAlternatives.length} distinct, locally prevalidated whole-journey option(s).`
        : `Building Draft ${requestedDraftNumber} with a distinct, safe execution choice for comparison.`,
    );
    return requestStructuredArtifact({
      role: "arrangement",
      stage: "candidate_options",
      config: options.config,
      sessionId: options.sessionId,
      signal: options.signal,
      schema: ArrangementPlanSchema,
      toolName: "set_design_plan",
      systemInstruction: SPECIALIST_SYSTEM_PROMPTS.arrangement,
      tools: [...SPECIALIST_TOOLS.arrangement],
      prompt: JSON.stringify(
        comparisonOptionStageData(
          projectBrief,
          options.design,
          baseline,
          validatedAlternatives,
        ),
      ),
      contextualValidate: (plan) => {
        const errors = validateArrangementForWorkflow(
          plan,
          arrangementContext,
          projectBrief,
          options.sessionId,
        );
        if (comparisonPlanIdentity(plan) === comparisonPlanIdentity(baseline)) {
          errors.push(
            "The comparison option must differ from the baseline arrangement.",
          );
        }
        if (!isMaterialComparisonPlan(baseline, plan)) {
          errors.push(
            "The comparison option must create a materially different listening journey: change the order, at least two handoffs, or one handoff by a new section, a 12-second timeline shift, or a different transition character.",
          );
        }
        if (usedPlanChoices.has(comparisonPlanIdentity(plan))) {
          errors.push(
            "The comparison option repeats a previously rendered arrangement.",
          );
        }
        if (!isArrangementDistinctFromHistory(plan, arrangementHistory)) {
          const distance = minimumArrangementDistanceFromHistory(
            plan,
            arrangementHistory,
          );
          errors.push(
            `The comparison option is too similar to an earlier draft (minimum arrangement distance ${distance.toFixed(3)}); it must clear the local originality threshold against every previously rendered arrangement.`,
          );
        }
        if (
          validatedAlternatives.length &&
          !validatedAlternatives.some(
            (option) =>
              validatedOptionChoiceIdentity(option.plan) ===
              validatedOptionChoiceIdentity(plan),
          )
        ) {
          errors.push(
            "plan: Must use the orderedTrackIds and transitionCandidateIds from one distinct validatedArrangementOption.plan without combining options",
          );
        }
        return errors;
      },
      canonicalize: (plan) => {
        const canonicalPlan = bindLegacyArrangementAuthority(
          plan,
          arrangementContext,
        );
        const distance = minimumArrangementDistanceFromHistory(
          canonicalPlan,
          arrangementHistory,
        );
        return ArrangementPlanSchema.parse({
          ...canonicalPlan,
          arrangementVersion: baseline.arrangementVersion + 1,
          warnings: [
            ...plan.warnings,
            "Distinct comparison option generated for human review.",
            `Minimum arrangement distance from earlier drafts: ${distance.toFixed(3)}.`,
          ],
        });
      },
      onLog: options.onLog,
      onModel: (model) => {
        options.onStage("candidate_options", "arrangement", model);
        saveProgress({
          activeRole: "arrangement",
          activeModel: model,
          attemptedModels: [
            ...new Set([...checkpoint.attemptedModels, model]),
          ],
        });
      },
      onRepair: () =>
        saveProgress({ repairCount: checkpoint.repairCount + 1 }),
      onRequestAudit: options.onProviderRequestAudit,
    });
  };
  const activateDistinctComparisonPlan = async (
    alternativePlan: ArrangementPlan,
    baselineCandidate: RenderCandidate,
  ) => {
    if (
      baselineCandidate.candidateVersion >= MAX_COMPLETE_CANDIDATES ||
      baselineCandidate.candidateVersion < 1
    ) {
      throw new Error(
        `Draft limit prevents creating a comparison after Draft ${baselineCandidate.candidateVersion}.`,
      );
    }
    await readJsonResponse(
      await fetch("/api/session/prepare-comparison-option", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": `${options.sessionId}:comparison-option:${alternativePlan.arrangementVersion}`,
        },
        body: JSON.stringify({ sessionId: options.sessionId }),
        signal: options.signal,
      }),
    );
    await readJsonResponse(
      await fetch("/api/session/design-plan", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": `${options.sessionId}:arrangement:${alternativePlan.arrangementVersion}`,
        },
        body: JSON.stringify({
          sessionId: options.sessionId,
          plan: alternativePlan,
        }),
        signal: options.signal,
      }),
    );
    options.onLog(
      `Comparison option locked locally. Rendering Draft ${baselineCandidate.candidateVersion + 1}.`,
    );
    arrangementHistory = [...arrangementHistory, alternativePlan].slice(
      0,
      MAX_COMPLETE_CANDIDATES,
    );
    await saveRequired({
      stage: "production",
      arrangementPlan: alternativePlan,
      arrangementHistory,
      currentCandidate: baselineCandidate,
      qualityReview: null,
      activeRole: null,
      activeModel: null,
    });
  };
  let lastVerifiedCandidate: RenderCandidate | null = currentCandidate ?? null;
  while (true) {
    let executionReport = checkpoint.executionReport;
    let candidateData: {
      candidate: RenderCandidate;
      quality: unknown;
      resolvedTransitions?: ResolvedTransition[];
    };
    const canReuseCandidate =
      currentCandidate &&
      (checkpoint.stage === "quality_review" ||
        checkpoint.stage === "final_render");

    if (!canReuseCandidate) {
      const executionVersion =
        (checkpoint.executionReport?.executionVersion ?? 0) + 1;
      await saveRequired({
        stage: correctionCount ? "correction" : "production",
        activeRole: null,
        activeModel: null,
      });
      try {
        executionReport = await runProductionRole({
          workflow: options,
          plan: arrangementPlan,
          correctionCount,
          review: qualityReview,
          repairErrors: productionRepairErrors,
          executionVersion,
          onRepair: () =>
            saveProgress({ repairCount: checkpoint.repairCount + 1 }),
          onModel: (model) =>
            saveProgress({
              activeRole: "production",
              activeModel: model,
              attemptedModels: [
                ...new Set([...checkpoint.attemptedModels, model]),
              ],
            }),
        });
        await saveRequired({ stage: "review_candidate", executionReport });
        options.onStage("review_candidate", null, null);
        let renderPayload: unknown = null;
        try {
          for (let registrationAttempt = 0; registrationAttempt < 2; registrationAttempt++) {
            const response = await fetch("/api/render-review-candidate", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "Idempotency-Key": `${options.sessionId}:candidate:${arrangementPlan.arrangementVersion}:${executionVersion}:${currentCandidate?.candidateId ?? "root"}`,
              },
              body: JSON.stringify({
                sessionId: options.sessionId,
                arrangementVersion: arrangementPlan.arrangementVersion,
                executionVersion,
                parentCandidateId: currentCandidate?.candidateId ?? null,
              }),
              signal: options.signal,
            });
            renderPayload = await response.json().catch(() => ({}));
            if (
              response.ok &&
              (renderPayload as any)?.success !== false &&
              (renderPayload as any)?.candidate
            ) {
              break;
            }
            if (
              registrationAttempt === 0 &&
              (renderPayload as any)?.registrationPending === true
            ) {
              options.onLog(
                "Candidate audio rendered successfully; retrying manifest registration without rerendering.",
              );
              continue;
            }
            const renderError = new Error(
              (renderPayload as any)?.error ||
                `Render candidate request failed (${response.status})`,
            );
            (renderError as any).status = response.status;
            throw renderError;
          }
          candidateData = renderPayload as typeof candidateData;
        } catch (error) {
          if (options.signal.aborted || isAbortLike(error)) throw error;
          if ((renderPayload as any)?.registrationPending === true) {
            throw new Error(
              "Candidate audio rendered successfully but manifest registration could not be recovered. The rendered MP3 was preserved; do not rerender until the manifest write failure is resolved.",
            );
          }
          const repairErrors = normalizeRenderFailureFeedback(
            renderPayload,
            error,
          );
          // Rendering the unchanged authoritative arrangement again cannot repair
          // an FFmpeg/manifest failure. Preserve diagnostics and require a real
          // correction or recovery instead of burning the correction budget on
          // identical rerenders.
          throw new Error(
            `Candidate render failed without an automatic rerender: ${repairErrors.join("; ")}`,
          );
        }
        productionRepairErrors = [];
        currentCandidate = candidateData.candidate;
        if (!currentCandidate.resolvedTransitions?.length) {
          throw new Error(
            "Automatic candidate is missing canonical resolved transitions from render",
          );
        }
        lastVerifiedCandidate = currentCandidate;
      } catch (draftBuildError: any) {
        if (
          options.signal.aborted ||
          isAbortLike(draftBuildError) ||
          /^Checkpoint persistence failure:/i.test(
            String(draftBuildError?.message ?? ""),
          ) ||
          !lastVerifiedCandidate
        ) {
          throw draftBuildError;
        }
        currentCandidate = lastVerifiedCandidate;
        arrangementPlan =
          arrangementHistory.find(
            (plan) =>
              plan.arrangementVersion ===
              lastVerifiedCandidate!.arrangementVersion,
          ) ?? arrangementPlan;
        const summary =
          `Draft ${lastVerifiedCandidate.candidateVersion + 1} could not be completed (${draftBuildError?.message || draftBuildError}). ` +
          (lastVerifiedCandidate.candidateVersion > 1
            ? `All ${lastVerifiedCandidate.candidateVersion} technically valid drafts were preserved for Candidate Review; no final MP3 was created automatically.`
            : "The technically valid draft was preserved for Candidate Review; no final MP3 was created automatically.");
        options.onLog(summary);
        await requireAutomaticManualReview(options, summary);
        options.onStage("manual_review_required", null, null);
        await saveRequired({
          stage: "manual_review_required",
          arrangementPlan,
          currentCandidate,
          qualityReview,
        });
        return {
          summary,
          candidateId: null,
          outputPath: null,
          qualityReview,
          manualReviewRequired: true,
        };
      }
      options.onLog(
        `[candidate-render] Draft ${currentCandidate.candidateVersion} (${currentCandidate.candidateId}) ready at ${new Date(currentCandidate.createdAt).toLocaleString()}.`,
      );
      qualityReview = null;
      await saveRequired({
        stage: "quality_review",
        currentCandidate,
        qualityReview,
      });
    } else {
      candidateData = {
        candidate: currentCandidate,
        quality: {
          note: "Reused validated immutable candidate from checkpoint.",
          metrics: currentCandidate.metrics,
          warnings: currentCandidate.warnings,
        },
        resolvedTransitions: currentCandidate.resolvedTransitions,
      };
      if (!candidateData.resolvedTransitions?.length) {
        throw new Error(
          "Automatic resume requires candidate.resolvedTransitions from the original render",
        );
      }
    }

    if (!executionReport)
      throw new Error("No execution report is available for quality review");
    if (
      !qualityReview ||
      qualityReview.candidateId !== currentCandidate.candidateId ||
      qualityReview.reviewSource !== "openrouter_audio"
    ) {
      // CheaperInference cannot accept audio, so the listening review always
      // runs through OpenRouter (the server picks the Gemini model per mode).
      const configuredReviewModel = "google/gemini-3.1-pro-preview";
      options.onStage(
        "quality_review",
        "arrangement",
        configuredReviewModel,
      );
      saveProgress({
        stage: "quality_review",
        activeRole: "arrangement",
        activeModel: configuredReviewModel,
      });
      try {
        const wholeMixResponse = await readJsonResponse(
          await fetch("/api/session/audio-review", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              sessionId: options.sessionId,
              candidateId: currentCandidate.candidateId,
              mode: "whole_mix",
            }),
            signal: options.signal,
          }),
        );
        qualityReview = QualityReviewSchema.parse(wholeMixResponse.review);
        options.onLog(
          `OpenRouter listened to the complete candidate using ${wholeMixResponse.model}${describeAudioReviewDiagnostics(wholeMixResponse.diagnostics)}.`,
        );
        // A rejected full-mix review gets one small, targeted follow-up. It
        // uploads only the affected registered transition previews, never the
        // source tracks or the full candidate a second time.
        if (!qualityReview.approved && qualityReview.corrections.length) {
          const transitionIds = qualityReview.corrections
            .map((item) => item.transitionId)
            .slice(0, 3);
          const targetedResponse = await readJsonResponse(
            await fetch("/api/session/audio-review", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                sessionId: options.sessionId,
                candidateId: currentCandidate.candidateId,
                mode: "targeted",
                transitionIds,
              }),
              signal: options.signal,
            }),
          );
          const targetedReview = QualityReviewSchema.parse(targetedResponse.review);
          options.onLog(
            `OpenRouter listened to the flagged transition clip(s) using ${targetedResponse.model}${describeAudioReviewDiagnostics(targetedResponse.diagnostics)}.`,
          );
          qualityReview = QualityReviewSchema.parse({
            ...qualityReview,
            // A clip-only response cannot overrule the whole-mix rejection.
            approved: false,
            corrections: targetedReview.corrections.length
              ? targetedReview.corrections
              : qualityReview.corrections,
            warnings: [...new Set([...qualityReview.warnings, ...targetedReview.warnings])],
            blockingIssues: [
              ...new Set([
                ...qualityReview.blockingIssues,
                ...targetedReview.blockingIssues,
              ]),
            ],
          });
          options.onLog(
            `Gemini checked ${transitionIds.length} transition clip(s) using ${targetedResponse.model}.`,
          );
        }
      } catch (error: any) {
        if (isAbortLike(error) || options.signal.aborted) throw error;
        if (
          correctionCount === 0 &&
          currentCandidate.candidateVersion < targetDraftCount
        ) {
          let alternativePlan: ArrangementPlan | null = null;
          try {
            options.onLog(
              `Draft ${currentCandidate.candidateVersion} passed local technical verification, but OpenRouter could not complete its audio review. Building Draft ${currentCandidate.candidateVersion + 1} so Candidate Review still offers a real comparison.`,
            );
            alternativePlan = await requestDistinctComparisonPlan(
              arrangementPlan,
            );
          } catch (comparisonError: any) {
            if (
              isAbortLike(comparisonError) ||
              options.signal.aborted
            ) {
              throw comparisonError;
            }
            options.onLog(
              `Draft ${currentCandidate.candidateVersion + 1} could not be prepared after the audio-review failure. ${comparisonError?.message || comparisonError}`,
            );
          }
          if (alternativePlan) {
            // Once durable state starts advancing toward Draft 2, any server or
            // checkpoint failure must surface for recovery. Do not misclassify
            // it as a harmless provider failure and attempt an illegal state
            // transition into manual review.
            await activateDistinctComparisonPlan(
              alternativePlan,
              currentCandidate,
            );
            arrangementPlan = alternativePlan;
            qualityReview = null;
            productionRepairErrors = [];
            continue;
          }
        }
        const summary =
          currentCandidate.candidateVersion > 1
            ? "OpenRouter could not complete the audio review. Both technically valid drafts were preserved for Candidate Review; neither was approved automatically."
            : "OpenRouter could not complete the audio review. The technically valid candidate was preserved for manual review; it was not approved automatically.";
        options.onLog(`${summary} ${error?.message || ""}`.trim());
        await requireAutomaticManualReview(options, summary);
        options.onStage("manual_review_required", null, null);
        await saveRequired({
          stage: "manual_review_required",
          currentCandidate,
          qualityReview: null,
        });
        return {
          summary,
          candidateId: null,
          outputPath: null,
          qualityReview: null,
          manualReviewRequired: true,
        };
      }
      options.onMetrics(qualityReview);
      await readJsonResponse(
        await fetch("/api/session/quality-review", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": `${options.sessionId}:musical-review:${currentCandidate.candidateId}`,
          },
          body: JSON.stringify({
            sessionId: options.sessionId,
            review: qualityReview,
          }),
          signal: options.signal,
        }),
      );
      await saveRequired({ qualityReview, currentCandidate });
    }

    if (qualityReview.approved) {
      if (
        correctionCount === 0 &&
        currentCandidate.candidateVersion < targetDraftCount
      ) {
        let alternativePlan: ArrangementPlan;
        try {
          options.onLog(
            `Draft ${currentCandidate.candidateVersion} passed review. Building distinct Draft ${currentCandidate.candidateVersion + 1} for comparison.`,
          );
          alternativePlan = await requestDistinctComparisonPlan(arrangementPlan);
        } catch (error: any) {
          const summary =
            `Draft ${currentCandidate.candidateVersion} passed the technical and AI music reviews. Another materially distinct option could not be produced safely, so every existing draft is preserved for your choice; no final MP3 was created automatically.`;
          options.onLog(`${summary} ${error?.message || ""}`.trim());
          await requireAutomaticManualReview(options, summary);
          options.onStage("manual_review_required", null, null);
          await saveRequired({
            stage: "manual_review_required",
            currentCandidate,
            qualityReview,
          });
          return {
            summary,
            candidateId: null,
            outputPath: null,
            qualityReview,
            manualReviewRequired: true,
          };
        }

        await activateDistinctComparisonPlan(alternativePlan, currentCandidate);
        arrangementPlan = alternativePlan;
        qualityReview = null;
        productionRepairErrors = [];
        continue;
      }
      const summary =
        "This draft passed the technical and AI music reviews. It is preserved for you to listen to and choose; no final MP3 was created automatically.";
      // Quality review is a recommendation, never a substitute for the
      // person's explicit choice in Candidate Review.
      await requireAutomaticManualReview(options, summary);
      options.onStage("manual_review_required", null, null);
      await saveRequired({
        stage: "manual_review_required",
        currentCandidate,
        qualityReview,
      });
      return {
        summary,
        candidateId: null,
        outputPath: null,
        qualityReview,
        manualReviewRequired: true,
      };
    }
    if (correctionCount >= MAX_CORRECTION_RETRIES) {
      const summary =
        `Automatic correction limit reached after ${MAX_CORRECTION_RETRIES} correction cycle(s). ` +
        "The latest technically valid candidate was preserved for manual review; nothing was finalized.";
      await requireAutomaticManualReview(options, summary);
      options.onStage("manual_review_required", null, null);
      await saveRequired({
        stage: "manual_review_required",
        currentCandidate,
        qualityReview,
      });
      return {
        summary,
        candidateId: null,
        outputPath: null,
        qualityReview,
        manualReviewRequired: true,
      };
    }
    const correctedPlan = buildTargetedCorrectionPlan(
      arrangementPlan,
      qualityReview,
    );
    if (!correctedPlan) {
      const summary =
        "The musical review did not contain an explicitly permitted transition change. " +
        "The candidate was preserved for manual review instead of rerendering the same plan.";
      await requireAutomaticManualReview(options, summary);
      options.onStage("manual_review_required", null, null);
      await saveRequired({
        stage: "manual_review_required",
        currentCandidate,
        qualityReview,
      });
      return {
        summary,
        candidateId: null,
        outputPath: null,
        qualityReview,
        manualReviewRequired: true,
      };
    }
    arrangementPlan = correctedPlan;
    await readJsonResponse(
      await fetch("/api/session/design-plan", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": `${options.sessionId}:arrangement:${arrangementPlan.arrangementVersion}`,
        },
        body: JSON.stringify({
          sessionId: options.sessionId,
          plan: arrangementPlan,
        }),
        signal: options.signal,
      }),
    );
    correctionCount++;
    options.onLog(
      `Correction cycle ${correctionCount}/${MAX_CORRECTION_RETRIES}`,
    );
    await saveRequired({
      stage: "correction",
      correctionCount,
      arrangementPlan,
      currentCandidate: null,
    });
    currentCandidate = null;
  }

  throw new Error(
    "Automatic workflow reached an invalid state before Candidate Review. No final MP3 was created.",
  );
}
