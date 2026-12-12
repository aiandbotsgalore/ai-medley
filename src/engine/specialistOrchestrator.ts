import { z } from "zod";
import type { MedleyConfig } from "../components/ConfigPanel";
import type { LibraryFile } from "../components/LibrarySidebar";
import {
  scoreTempoCompatibility,
  type MedleyDesignPayload,
  type TransitionScore,
} from "./medleyIntelligence";
import { bindAutomaticCorrectionPolicy, getAllowedCorrectionPresets } from "../server/correctionPolicy";
import {
  AUTO_REPAIR_BUDGET,
  classifySeamHealth,
  createEmptyBudgetUsage,
  meetsOverallMedleyGate,
  type AutoRepairBudgetUsage,
  type CorrectionPreset,
  type DraftQualityOutcome,
  type DraftVerificationCoverage,
  type SeamAiInput,
  type SeamClassificationInput,
  type SeamHealthClassification,
  type SeamPcmInput,
} from "../shared/qualityThresholds";
import {
  buildBatchTargetedCorrectionPlan,
  computeAllSeamDependencyFingerprints,
  reconcileSelectiveRollback,
  selectNextEscalationFixes,
  type SeamRollbackComparison,
} from "./batchTargetedCorrection";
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
  CorrectionPresetSchema,
  ExecutionReportSchema,
  MAX_COMPLETE_CANDIDATES,
  MAX_CORRECTION_RETRIES,
  computeProportionalFinalTailSec,
  computeTargetDurationToleranceSec,
  computeTrackShareBounds,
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
  type CandidateAutoRepairSummary,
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

export type AutomaticReviewFollowUpAction =
  | { kind: "generate_alternate" }
  | {
      kind: "fix_transition";
      transitionId: string;
      preset: z.infer<typeof CorrectionPresetSchema>;
    }
  | {
      kind: "fix_transitions";
      tweaks: Array<{
        transitionId: string;
        preset: z.infer<typeof CorrectionPresetSchema>;
      }>;
      baseCandidateId?: string;
    }
  | {
      kind: "reorder_tracks";
      orderedTrackIds: string[];
    }
  | {
      kind: "apply_producer_plan";
      plan: ArrangementPlan;
      diagnosis?: string;
    };

type WorkflowOptions = {
  sessionId: string;
  config: MedleyConfig;
  library: LibraryFile[];
  design: MedleyDesignPayload;
  signal: AbortSignal;
  requestSequence: number;
  resume?: AutomaticWorkflowCheckpoint | null;
  requestedAction?: AutomaticReviewFollowUpAction;
  /**
   * Enable the v2 pre-draft seam-clip-first auto-repair loop, scratch full-mix
   * render, post-render MP3 seam verification, and journaled promotion.
   * Defaults to true in browser runs and false in legacy Node mock-fetch tests
   * unless explicitly enabled.
   */
  seamSelfRepair?: boolean;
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

export function activeArrangementProviderName(config: MedleyConfig): string {
  return config.provider === "cheaper-inference"
    ? "CheaperInference"
    : "OpenRouter";
}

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
  userConstraints?: Record<string, unknown>,
): {
  style: ArrangementPlan["transitions"][number]["style"];
  duration: number;
} {
  const scores = transition.scores;
  const requestedMixStyle = String(
    userConstraints?.style ?? "smooth-transitions",
  ).toLowerCase();
  const rawCrossfade = Number(userConstraints?.crossfadeDurationSeconds);
  const preferredCrossfade =
    Number.isFinite(rawCrossfade) && rawCrossfade > 0
      ? Math.max(3, Math.min(12, rawCrossfade))
      : 4;

  let style: ArrangementPlan["transitions"][number]["style"] = "smooth_blend";
  let desiredDuration = preferredCrossfade;
  const magicEnabled = userConstraints?.magicTransitions === true;
  const tempoCompat = scores?.tempoCompatibility ?? 0.7;
  const harmCompat = scores?.harmonicCompatibility ?? 0.6;
  const brightCompat = scores?.brightnessCompatibility ?? 0.7;

  if (magicEnabled && tempoCompat < 0.58) {
    // Big tempo clash -> Pivot Note shared-pitch portal erases the old BPM cleanly
    style = "pivot_note";
    desiredDuration = Math.max(4, Math.min(preferredCrossfade, 6));
  } else if (
    magicEnabled &&
    (requestedMixStyle === "dj-set" || requestedMixStyle === "mashup") &&
    (transition.transitionType === "hard_cut" ||
      transition.transitionType === "surprise_contrast")
  ) {
    // Dramatic shift -> Tape Brake Warp analog slowdown into razor beat-1 launch
    style = "tape_brake";
    desiredDuration = 3.5;
  } else if (
    magicEnabled &&
    tempoCompat >= 0.76 &&
    harmCompat >= 0.7 &&
    preferredCrossfade >= 5
  ) {
    // Tight tempo + strong harmonic lock -> Demucs 4-stem Baton Pass relay
    style = "baton_pass";
    desiredDuration = Math.max(6, Math.min(preferredCrossfade, 10));
  } else if (magicEnabled && brightCompat < 0.6 && tempoCompat >= 0.58) {
    // Large tonal/studio brightness contrast -> Ghost Room acoustic space morph
    style = "ghost_room";
    desiredDuration = Math.max(4, Math.min(preferredCrossfade, 6));
  } else if (
    requestedMixStyle === "mashup" &&
    (transition.transitionType === "hard_cut" ||
      transition.transitionType === "surprise_contrast")
  ) {
    style = "dramatic_cut";
    desiredDuration = 1.2;
  } else if (
    transition.transitionType === "hard_cut" ||
    transition.transitionType === "surprise_contrast" ||
    transition.transitionType === "finale_launch"
  ) {
    // Keep transitions genuinely blended instead of abrupt 0.6s cuts
    style = "energy_ramp";
    desiredDuration = Math.max(4, Math.min(preferredCrossfade, 6));
  } else if (
    transition.transitionType === "energy_drop" ||
    transition.transitionType === "reset_moment" ||
    (scores?.tempoCompatibility ?? 1) < 0.62
  ) {
    style = "reset_moment";
    desiredDuration = Math.max(3.5, Math.min(preferredCrossfade, 5.5));
  } else if (
    transition.transitionType === "energy_lift" ||
    transition.transitionType === "build_transition"
  ) {
    style = "energy_ramp";
    desiredDuration = Math.max(4, preferredCrossfade);
  } else if (
    requestedMixStyle === "dj-set" &&
    (scores?.tempoCompatibility ?? 0) >= 0.68
  ) {
    style = "beat_aligned";
    desiredDuration = Math.max(4.5, preferredCrossfade);
  } else if (
    (scores?.harmonicCompatibility ?? 0) >= 0.72 &&
    (scores?.tempoCompatibility ?? 0) >= 0.68
  ) {
    style = "harmonic_blend";
    desiredDuration = Math.max(5, preferredCrossfade);
  } else if (
    (scores?.beatAlignment ?? 0) >= 0.65 &&
    (scores?.tempoCompatibility ?? 0) >= 0.72
  ) {
    style = "beat_aligned";
    desiredDuration = Math.max(4.5, preferredCrossfade);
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
  const finalTailSec = computeProportionalFinalTailSec(
    plan.orderedTrackIds.length,
    context.targetDurationSec,
  );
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
      ? last.toEntrySec + finalTailSec
      : Math.min(lastTrackDur, last.toEntrySec + finalTailSec);
  segments.push(Math.max(0, lastEnd - last.toEntrySec));

  // Evaluate ALL tracks including the closing song so the finale never gets
  // squeezed into a tiny 14-second sliver while earlier tracks hog the mix.
  const meanAll =
    segments.reduce((sum, v) => sum + v, 0) / Math.max(1, segments.length);
  const maxSeg = Math.max(...segments);
  const minSeg = Math.min(...segments);
  const spreadRatio = maxSeg / Math.max(1, minSeg);
  const balance = Math.max(
    0,
    Math.min(1, 1 - Math.max(0, spreadRatio - 1.5) * 0.28),
  );
  const hogPenalty =
    segments.filter((seg) => seg > Math.max(140, meanAll * 1.6)).length * 0.2;
  const squeezePenalty =
    segments.filter((seg) => seg < Math.min(32, meanAll * 0.45)).length * 0.28;

  let entryQuality = 1;
  for (const [idx, t] of plan.transitions.entries()) {
    const dur = context.durationsByTrackId.get(t.toTrackId) ?? 0;
    if (t.toEntrySec <= 1 && dur > 45) {
      entryQuality -= idx === plan.transitions.length - 1 ? 0.45 : 0.16;
    }
  }
  return Math.max(
    0,
    Math.min(
      1,
      balance * 0.65 +
        Math.max(0, entryQuality) * 0.35 -
        hogPenalty -
        squeezePenalty,
    ),
  );
}

function compileVariantTransitions(
  transitions: MedleyDesignPayload["transitionMatrixSummary"],
  durationsByTrackId: ReadonlyMap<string, number>,
  userConstraints?: Record<string, unknown>,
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
      userConstraints,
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
 * Synthesizes locally valid fallback transition candidates directly from
 * analyzed section bounds when a directed pair (fromTrackId -> toTrackId) was
 * omitted from an older cached transitionMatrixSummary snapshot. Registers
 * each synthesized candidate into context.transitionCandidatesById so
 * authoritative validation and legacy binding succeed cleanly.
 */
function synthesizeFallbackTransitions(
  design: MedleyDesignPayload,
  context: SpecialistContext,
  fromTrackId: string,
  toTrackId: string,
): TransitionScore[] {
  const fromTrack = design.tracks.find((t) => t.trackId === fromTrackId);
  const toTrack = design.tracks.find((t) => t.trackId === toTrackId);
  const fromSections = design.sections.filter(
    (s) =>
      s.trackId === fromTrackId &&
      (!context.sectionsById.size || context.sectionsById.has(s.sectionId)),
  );
  const toSections = design.sections.filter(
    (s) =>
      s.trackId === toTrackId &&
      (!context.sectionsById.size || context.sectionsById.has(s.sectionId)),
  );
  if (!fromSections.length || !toSections.length) return [];

  const scoreBySectionId = new Map(
    design.sectionScores.map((score) => [score.sectionId, score]),
  );
  const fromRanked = [...fromSections].sort((a, b) => {
    const sa = scoreBySectionId.get(a.sectionId)?.scores.exitQuality ?? a.confidence;
    const sb = scoreBySectionId.get(b.sectionId)?.scores.exitQuality ?? b.confidence;
    return sb - sa;
  });
  const toRanked = [...toSections].sort((a, b) => {
    const sa = scoreBySectionId.get(a.sectionId)?.scores.entryQuality ?? a.confidence;
    const sb = scoreBySectionId.get(b.sectionId)?.scores.entryQuality ?? b.confidence;
    return sb - sa;
  });
  const latestFrom = [...fromSections].sort((a, b) => b.endSec - a.endSec)[0];
  const earliestTo = [...toSections].sort((a, b) => a.startSec - b.startSec)[0];

  const chosenFrom = [...new Set([...fromRanked.slice(0, 2), latestFrom])];
  const chosenTo = [...new Set([...toRanked.slice(0, 2), earliestTo])];

  const fromDuration =
    context.durationsByTrackId.get(fromTrackId) ?? fromTrack?.durationSec;
  const toDuration =
    context.durationsByTrackId.get(toTrackId) ?? toTrack?.durationSec;
  const tempo = scoreTempoCompatibility(
    fromTrack?.tempoEstimate ?? null,
    toTrack?.tempoEstimate ?? null,
  );

  const synthesized: TransitionScore[] = [];
  for (const fromSection of chosenFrom) {
    const fromExitRaw =
      fromDuration !== undefined
        ? Math.min(fromSection.endSec, fromDuration)
        : fromSection.endSec;
    const fromExitSec = Number(
      Math.max(fromSection.startSec, fromExitRaw).toFixed(3),
    );
    const fromScore = scoreBySectionId.get(fromSection.sectionId);
    const exitStrength = fromScore?.scores.exitQuality ?? fromSection.confidence ?? 0.5;

    for (const toSection of chosenTo) {
      const toMax =
        toDuration !== undefined
          ? Math.min(toSection.endSec, toDuration)
          : toSection.endSec;
      const toEntrySec = Number(
        Math.max(toSection.startSec, Math.min(toSection.startSec, toMax)).toFixed(3),
      );
      const toScore = scoreBySectionId.get(toSection.sectionId);
      const entryStrength = toScore?.scores.entryQuality ?? toSection.confidence ?? 0.5;
      const energyContinuity =
        fromScore && toScore
          ? Math.max(
              0,
              Math.min(
                1,
                1 - Math.abs(toScore.scores.energyRole - fromScore.scores.energyRole),
              ),
            )
          : 0.6;
      const score = Number(
        Math.max(
          0.15,
          Math.min(
            0.85,
            tempo.score * 0.4 +
              exitStrength * 0.25 +
              entryStrength * 0.25 +
              energyContinuity * 0.1,
          ),
        ).toFixed(3),
      );
      const transitionType: TransitionScore["transitionType"] =
        tempo.score >= 0.65 ? "smooth_blend" : "reset_moment";
      const candidate: TransitionScore = {
        fromTrackId,
        toTrackId,
        fromSectionId: fromSection.sectionId,
        toSectionId: toSection.sectionId,
        fromExitSec,
        toEntrySec,
        transitionType,
        score,
        confidence: Number(
          Math.max(
            0.25,
            Math.min(
              0.75,
              ((fromSection.confidence ?? 0.5) +
                (toSection.confidence ?? 0.5) +
                tempo.confidence) /
                3,
            ),
          ).toFixed(3),
        ),
        scores: {
          smoothBlend: transitionType === "smooth_blend" ? score : 0.35,
          hardCut: 0.35,
          energyLift: 0.4,
          energyDrop: 0.35,
          resetMoment: transitionType === "reset_moment" ? score : 0.4,
          buildTransition: 0.35,
          finaleLaunch: 0.3,
          surpriseContrast: 0.3,
          riskLevel: Number((1 - score).toFixed(3)),
          energyContinuity,
          energyContrast: Number((1 - energyContinuity).toFixed(3)),
          tempoCompatibility: tempo.score,
          brightnessCompatibility: 0.55,
          sonicDensityCompatibility: 0.55,
          sectionBoundaryQuality: Number(((exitStrength + entryStrength) / 2).toFixed(3)),
          exitStrength,
          entryStrength,
        },
        reason: "Synthesized locally from analyzed section bounds for custom song order",
        warnings: ["synthesized_from_local_sections_for_custom_order"],
      };
      context.transitionCandidatesById?.set(
        createTransitionCandidateAuthority(candidate),
        candidate,
      );
      synthesized.push(candidate);
    }
  }
  return synthesized.sort((a, b) => b.score - a.score);
}

/**
 * Builds a locally verified ArrangementPlan locked to the exact track order
 * chosen by the user, picking the highest-scoring non-overlapping transitions
 * between each adjacent song pair.
 */
export function buildCustomOrderArrangementPlan(input: {
  design: MedleyDesignPayload;
  context: SpecialistContext;
  projectBrief: ProjectBrief;
  orderedTrackIds: string[];
  nextArrangementVersion: number;
}): ArrangementPlan {
  const { design, context, projectBrief, orderedTrackIds, nextArrangementVersion } = input;
  if (orderedTrackIds.length < 2) {
    throw new Error("Reordering requires at least two tracks.");
  }
  const requestedStyle = String(
    design.userConstraints?.style ?? "smooth-transitions",
  );
  let variants: Array<{
    transitions: TransitionScore[];
    score: number;
  }> = [{ transitions: [], score: 0 }];

  for (let index = 0; index < orderedTrackIds.length - 1; index++) {
    const fromId = orderedTrackIds[index];
    const toId = orderedTrackIds[index + 1];
    let options = fallbackTransitionOptions(design, fromId, toId);
    if (!options.length) {
      options = synthesizeFallbackTransitions(design, context, fromId, toId);
    }
    if (!options.length) {
      throw new Error(
        `No locally measured transition was found from ${fromId} to ${toId}.`,
      );
    }
    const nextVariants = variants.flatMap((variant) => {
      const previous = variant.transitions.at(-1);
      return options.flatMap((transition) => {
        const { duration: estDuration } = selectValidatedTransitionParams(
          transition,
          undefined,
          design.userConstraints,
        );
        const segmentDurationSec = previous
          ? transition.fromExitSec - previous.toEntrySec
          : transition.fromExitSec;
        if (previous && segmentDurationSec < Math.max(estDuration, 4)) {
          return [];
        }
        return [
          {
            transitions: [...variant.transitions, transition],
            score:
              variant.score +
              transition.score * 0.78 +
              scoreTransitionStyleFit(requestedStyle, transition.transitionType) * 0.22,
          },
        ];
      });
    });
    if (!nextVariants.length) {
      // Relax minimum gap if strict 4s check filtered everything out
      const bestFallback = options[0];
      variants = variants.slice(0, 4).map((v) => ({
        transitions: [...v.transitions, bestFallback],
        score: v.score + bestFallback.score,
      }));
    } else {
      nextVariants.sort((a, b) => b.score - a.score);
      variants = nextVariants.slice(0, 24);
    }
  }

  const best = variants[0];
  if (!best || best.transitions.length !== orderedTrackIds.length - 1) {
    throw new Error("Could not compile transitions for the requested song order.");
  }
  const rawPlan = ArrangementPlanSchema.parse({
    schemaVersion: 1,
    arrangementVersion: nextArrangementVersion,
    projectId: projectBrief.projectId,
    strategy: "User custom song order",
    orderedTrackIds,
    transitions: compileVariantTransitions(
      best.transitions,
      context.durationsByTrackId,
      design.userConstraints,
    ),
    confidence: Math.min(
      1,
      Math.max(0.5, best.score / Math.max(1, orderedTrackIds.length - 1)),
    ),
    warnings: [
      "Custom song order chosen by the listener; transitions compiled from locally measured candidates.",
    ],
  });
  return bindAutomaticCorrectionPolicy(
    bindLegacyArrangementAuthority(rawPlan, context),
  );
}

/**
 * Apply only an explicitly permitted, review-requested transition change.
 * Natural-language criticism without a safe executable mutation is deliberately
 * not retried: rerendering an identical plan cannot correct it.
 */
export function buildTargetedCorrectionPlan(
  plan: ArrangementPlan,
  review: QualityReview,
  options?: {
    design?: MedleyDesignPayload;
    context?: SpecialistContext;
  },
): ArrangementPlan | null {
  const corrections = new Map(
    review.corrections.map((item) => [item.transitionId, item]),
  );
  if (!corrections.size || corrections.size !== 1 || review.corrections.length !== 1)
    return null;
  let changed = false;
  const transitions = plan.transitions.map((transition, transitionIndex) => {
    const correction = corrections.get(transition.transitionId);
    if (!correction) return transition;
    const permissions = transition.executionPermissions;
    let next = transition;
    let requestedPreset = correction.correctionPreset;

    // Upgrade cosmetic smooth_blend <-> harmonic_blend swaps on loudness jumps
    // into genuine audible fixes (level_match_seam or switch_section_pair).
    const mentionsLoudness = /loudness/i.test(correction.issue || "");
    const isCosmeticBlendSwap =
      (transition.style === "harmonic_blend" && requestedPreset === "smooth_blend") ||
      (transition.style === "smooth_blend" && requestedPreset === "harmonic_blend");
    if (
      mentionsLoudness &&
      (isCosmeticBlendSwap ||
        requestedPreset === "smooth_blend" ||
        requestedPreset === "harmonic_blend")
    ) {
      requestedPreset = "level_match_seam";
    }

    if (requestedPreset === "switch_section_pair") {
      // Pick the best alternate locally measured candidate for this exact
      // (fromTrackId -> toTrackId) pair, escaping 0:00 cold starts & outro exits
      // while strictly keeping adjacent segments non-overlapping and fair.
      const prevT = transitionIndex > 0 ? plan.transitions[transitionIndex - 1] : null;
      const nextT =
        transitionIndex < plan.transitions.length - 1
          ? plan.transitions[transitionIndex + 1]
          : null;
      const fromDur =
        options?.context?.durationsByTrackId.get(transition.fromTrackId) ??
        options?.design?.tracks.find((t) => t.trackId === transition.fromTrackId)
          ?.durationSec ??
        180;
      const toDur =
        options?.context?.durationsByTrackId.get(transition.toTrackId) ??
        options?.design?.tracks.find((t) => t.trackId === transition.toTrackId)
          ?.durationSec ??
        180;

      const pairCandidates = (options?.design?.transitionMatrixSummary ?? []).filter(
        (candidate) => {
          if (
            candidate.fromTrackId !== transition.fromTrackId ||
            candidate.toTrackId !== transition.toTrackId
          ) {
            return false;
          }
          const candId = createTransitionCandidateAuthority(candidate);
          if (candId === transition.transitionCandidateId) return false;
          if (
            Math.abs(candidate.fromExitSec - transition.fromExitSec) < 3 &&
            Math.abs(candidate.toEntrySec - transition.toEntrySec) < 3
          ) {
            return false;
          }
          // Enforce safe intermediate segment gaps on both neighbors
          const minLeftGap = Math.max(
            transition.duration,
            prevT?.duration ?? 0,
            18,
          );
          const leftSeg = prevT
            ? candidate.fromExitSec - prevT.toEntrySec
            : candidate.fromExitSec;
          if (leftSeg < minLeftGap) return false;
          if (nextT) {
            const minRightGap = Math.max(transition.duration, nextT.duration, 18);
            if (nextT.fromExitSec - candidate.toEntrySec < minRightGap) return false;
          } else if (toDur > 45 && toDur - candidate.toEntrySec < 25) {
            return false;
          }
          return true;
        },
      );

      const scoreAlternate = (candidate: TransitionScore) => {
        const exitPct = fromDur > 0 ? (candidate.fromExitSec / fromDur) * 100 : 50;
        const isOutro = fromDur > 35 && (exitPct >= 92 || fromDur - candidate.fromExitSec <= 10);
        const isColdStart = toDur > 40 && candidate.toEntrySec <= 4;
        return (
          candidate.score +
          (!isOutro && !isColdStart ? 0.3 : 0) -
          (isOutro ? 0.2 : 0) -
          (isColdStart ? 0.22 : 0)
        );
      };

      const sortedAlts = [...pairCandidates].sort(
        (a, b) => scoreAlternate(b) - scoreAlternate(a),
      );
      let chosenAlt: TransitionScore | null = null;
      for (const alt of sortedAlts) {
        const candidateId = createTransitionCandidateAuthority(alt);
        const trialTransitions = plan.transitions.map((t, idx) =>
          idx === transitionIndex
            ? {
                ...t,
                transitionCandidateId: candidateId,
                fromSectionId: alt.fromSectionId,
                toSectionId: alt.toSectionId,
                fromExitSec: alt.fromExitSec,
                toEntrySec: alt.toEntrySec,
                notes: `${t.notes ? `${t.notes} ` : ""}[preset:switch_section_pair]`.trim(),
              }
            : t,
        );
        if (options?.context) {
          const trialPlan: ArrangementPlan = {
            ...plan,
            arrangementVersion: plan.arrangementVersion + 1,
            transitions: trialTransitions,
          };
          const errs = validateArrangementContext(trialPlan, options.context);
          if (errs.length === 0) {
            chosenAlt = alt;
            break;
          }
        } else {
          chosenAlt = alt;
          break;
        }
      }

      if (chosenAlt) {
        const candidateId = createTransitionCandidateAuthority(chosenAlt);
        const preferredStyle =
          transition.style === "dramatic_cut" || transition.style === "reset_moment"
            ? permissions?.allowedStyles?.includes("harmonic_blend")
              ? "harmonic_blend"
              : transition.style
            : transition.style;
        const nextNotes = /\[preset:switch_section_pair\]/i.test(transition.notes)
          ? transition.notes
          : `${transition.notes ? `${transition.notes} ` : ""}[preset:switch_section_pair]`.trim();
        next = {
          ...next,
          transitionCandidateId: candidateId,
          fromSectionId: chosenAlt.fromSectionId,
          toSectionId: chosenAlt.toSectionId,
          fromExitSec: chosenAlt.fromExitSec,
          toEntrySec: chosenAlt.toEntrySec,
          style: preferredStyle,
          notes: nextNotes,
        };
        changed = true;
        return next;
      }
      // If no valid alternate section pair exists inside locked bounds, fall
      // through to level_match_seam when loudness is implicated.
      if (mentionsLoudness) {
        requestedPreset = "level_match_seam";
      } else {
        return next;
      }
    }

    if (requestedPreset === "level_match_seam") {
      // Unlock stronger smooth attenuation (up to 11 dB in apply_musical_transition
      // and finalize_medley) + adjust crossfade slightly within locked bounds so
      // loudness jumps genuinely disappear and planHash is distinct.
      let nextDuration = transition.duration;
      if (permissions?.durationMutable === true) {
        const minDur = permissions.minDuration ?? transition.duration;
        const maxDur = permissions.maxDuration ?? transition.duration;
        if (transition.duration + 0.5 <= maxDur) {
          nextDuration = Number((transition.duration + 0.5).toFixed(3));
        } else if (transition.duration - 0.5 >= minDur) {
          nextDuration = Number((transition.duration - 0.5).toFixed(3));
        }
      }
      const nextStyle =
        transition.style === "energy_ramp" &&
        permissions?.styleMutable === true &&
        permissions.allowedStyles?.includes("harmonic_blend")
          ? "harmonic_blend"
          : transition.style;
      const nextNotes = /\[preset:level_match_seam\]/i.test(transition.notes)
        ? transition.notes
        : `${transition.notes ? `${transition.notes} ` : ""}[preset:level_match_seam]`.trim();
      if (
        nextDuration !== transition.duration ||
        nextStyle !== transition.style ||
        nextNotes !== transition.notes
      ) {
        next = {
          ...next,
          duration: nextDuration,
          style: nextStyle,
          notes: nextNotes,
        };
        changed = true;
      }
      return next;
    }

    if (requestedPreset === "trim_dead_air") {
      // Keep fromExitSec/toEntrySec locked to the authoritative candidate so
      // validateArrangementContext and checkpoint resume always stay valid.
      // Actual dead-air trimming runs deterministically on the server during
      // transition execution when notes contain [preset:trim_dead_air], while
      // a permitted bounded duration/style tweak guarantees a distinct planHash.
      let nextDuration = transition.duration;
      if (permissions?.durationMutable === true) {
        const minDur = permissions.minDuration ?? transition.duration;
        const maxDur = permissions.maxDuration ?? transition.duration;
        if (transition.duration - 0.5 >= minDur) {
          nextDuration = Number((transition.duration - 0.5).toFixed(3));
        } else if (transition.duration + 0.5 <= maxDur) {
          nextDuration = Number((transition.duration + 0.5).toFixed(3));
        }
      }
      const preferredTrimStyle =
        transition.style !== "smooth_blend" ? "smooth_blend" : "harmonic_blend";
      const nextStyle =
        permissions?.styleMutable === true &&
        permissions.allowedStyles?.includes(preferredTrimStyle)
          ? preferredTrimStyle
          : transition.style;
      const nextNotes = /\[preset:trim_dead_air\]/i.test(transition.notes)
        ? transition.notes
        : `${transition.notes ? `${transition.notes} ` : ""}[preset:trim_dead_air]`.trim();
      if (
        nextDuration !== transition.duration ||
        nextStyle !== transition.style ||
        nextNotes !== transition.notes
      ) {
        next = {
          ...next,
          duration: nextDuration,
          style: nextStyle,
          notes: nextNotes,
        };
        changed = true;
      }
      return next;
    }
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
  const toleranceSec = computeTargetDurationToleranceSec(targetDurationSec);
  const plannedTrackCount = Math.max(2, projectBrief.recommendedOrderIds.length);
  const proportionalFinalTailSec = computeProportionalFinalTailSec(
    plannedTrackCount,
    targetDurationSec,
  );
  const targetPartialDurationSec = Math.max(
    0,
    targetDurationSec - proportionalFinalTailSec,
  );
  const maximumPartialDurationSec = targetDurationSec + toleranceSec;
  const candidates = findConnectedFallbackJourneys(design, projectBrief)
    .slice(0, 32)
    .flatMap(
    (journey) => {
      const orderedTrackIds = journey.orderedTrackIds;
      const shareBounds = computeTrackShareBounds(
        orderedTrackIds.length,
        targetDurationSec,
      );
      const fairShareSec = targetDurationSec / Math.max(1, orderedTrackIds.length);
      const maximumTrackSegmentSec = shareBounds?.maxSegmentSec ?? null;
      let variants: ArrangementVariant[] = [{
        transitions: [],
        score: 0,
        partialDurationSec: 0,
      }];
      for (let index = 0; index < orderedTrackIds.length - 1; index++) {
        const isLastEdge = index === orderedTrackIds.length - 2;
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
            const { duration: estDuration } = selectValidatedTransitionParams(
              transition,
              undefined,
              design.userConstraints,
            );
            const fromTrackDur = context.durationsByTrackId.get(transition.fromTrackId);
            const effectiveMinSegSec =
              shareBounds && shareBounds.minSegmentSec > 0
                ? fromTrackDur !== undefined && fromTrackDur > 0
                  ? Math.min(
                      shareBounds.minSegmentSec,
                      Math.max(12, fromTrackDur * 0.45),
                    )
                  : shareBounds.minSegmentSec
                : 0;
            const toTrackDur = context.durationsByTrackId.get(transition.toTrackId) ?? 0;
            const closingRemainingSec =
              isLastEdge && toTrackDur > 0
                ? Math.min(
                    toTrackDur - transition.toEntrySec,
                    proportionalFinalTailSec,
                  )
                : null;
            const effectiveMinClosingSec =
              isLastEdge && shareBounds && shareBounds.minSegmentSec > 0
                ? toTrackDur > 0
                  ? Math.min(
                      shareBounds.minSegmentSec,
                      Math.max(12, toTrackDur * 0.45),
                    )
                  : shareBounds.minSegmentSec
                : 0;
            if (
              (previous &&
                segmentDurationSec < Math.max(estDuration, effectiveMinSegSec, 0.5)) ||
              (!previous &&
                effectiveMinSegSec > 0 &&
                segmentDurationSec < effectiveMinSegSec) ||
              (closingRemainingSec !== null &&
                effectiveMinClosingSec > 0 &&
                closingRemainingSec < effectiveMinClosingSec) ||
              (maximumTrackSegmentSec !== null &&
                segmentDurationSec > maximumTrackSegmentSec)
            ) {
              return [];
            }
            const ratioToFair = segmentDurationSec / Math.max(20, fairShareSec);
            const segDurationBonus =
              ratioToFair > 1.75 || ratioToFair < 0.45
                ? -0.24
                : ratioToFair >= 0.7 && ratioToFair <= 1.35
                  ? 0.14
                  : 0;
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
          design.userConstraints,
        ),
        confidence: Math.min(1, variant.score / Math.max(1, orderedTrackIds.length - 1)),
        warnings: ["Every transition is copied from locally measured candidate data."],
        ...(design.userConstraints?.callbackFinale === true
          ? { callbackFinale: true }
          : {}),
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
          scoredJourney.score.overall * 0.36 +
          edgeQuality * 0.12 +
          durationQuality * 0.08 +
          styleQuality * 0.1 +
          pacingBalanceQuality * 0.34,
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
  const probeTailSec = computeProportionalFinalTailSec(
    initialBrief.recommendedOrderIds.length,
    requestedTargetDurationSec,
  );
  const targetPartialDurationSec = Math.max(
    0,
    requestedTargetDurationSec - probeTailSec,
  );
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
            const { duration: estDuration } = selectValidatedTransitionParams(
          transition,
          undefined,
          design.userConstraints,
        );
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
            design.userConstraints,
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
            const providerLabel =
              provider === "cheaper-inference" ? "CheaperInference" : "OpenRouter";
            onLog(
              `Specialist ${role}: ${model} ${isToolCallParseError ? "returned malformed tool-call JSON" : "rejected the tool-call request"}. Retrying once with ${providerLabel} strict JSON Schema output.`,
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
          const providerLabel =
            provider === "cheaper-inference" ? "CheaperInference" : "OpenRouter";
          onLog(
            `Specialist ${role}: ${model} returned no ${toolName} tool call. Retrying once with ${providerLabel} strict JSON Schema output.`,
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
    `AI Best Mix prepared ${curationOptions.length} locally measured pool option(s) for constrained ${activeArrangementProviderName(options.config)} selection.`,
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

function buildSeamFingerprintOptions(
  library: LibraryFile[],
  design: MedleyDesignPayload,
  context: SpecialistContext,
) {
  const audioHashesByTrackId: Record<string, string> = {};
  for (const file of library) {
    const anyFile = file as any;
    const hash =
      anyFile.sha256 ??
      anyFile.contentHash ??
      anyFile.hash ??
      `${file.filename ?? file.id}:${anyFile.size ?? ""}:${anyFile.mtimeMs ?? anyFile.lastModified ?? ""}`;
    audioHashesByTrackId[file.id] = String(hash);
  }
  const analysisFingerprintsByTrackId: Record<string, string> = {};
  for (const track of design.tracks) {
    const sectionCount = design.sections.filter(
      (s) => s.trackId === track.trackId,
    ).length;
    analysisFingerprintsByTrackId[track.trackId] = String(
      `${track.durationSec}:${track.tempoEstimate ?? ""}:${track.keyEstimate ?? ""}:${sectionCount}`,
    );
  }
  return {
    audioHashesByTrackId,
    analysisFingerprintsByTrackId,
    sectionsById: context.sectionsById,
    design,
  };
}

async function runProductionRole(options: {
  workflow: WorkflowOptions;
  plan: ArrangementPlan;
  correctionCount: number;
  review: QualityReview | null;
  repairErrors?: string[];
  executionVersion: number;
  dependencyFingerprints?: Record<string, string>;
  carriedForwardIds?: ReadonlySet<string>;
  previousAttemptedById?: ReadonlyMap<
    string,
    ExecutionReport["attemptedTransitions"][number]
  >;
  internalRepair?: boolean;
  skipExecutionReport?: boolean;
  onRepair: () => void;
  onModel: (model: string) => void;
}): Promise<ExecutionReport> {
  const {
    workflow,
    plan,
    correctionCount,
    executionVersion,
    dependencyFingerprints,
    carriedForwardIds,
    previousAttemptedById,
    internalRepair = false,
    skipExecutionReport = false,
  } = options;
  assertActive(workflow.signal);
  // v4 deliberately has no production specialist. The locked arrangement is
  // compiled directly into authoritative transition requests, which prevents a
  // model from mutating IDs, timestamps, or retrying an invalid tool payload.
  if (!internalRepair) {
    workflow.onStage(correctionCount ? "correction" : "production", null, null);
    workflow.onLog("Deterministic execution compiler: applying locked transitions.");
  }
  const attemptedTransitions: ExecutionReport["attemptedTransitions"] = [];
  for (const transition of plan.transitions) {
    assertActive(workflow.signal);
    const carried = carriedForwardIds?.has(transition.transitionId)
      ? previousAttemptedById?.get(transition.transitionId)
      : undefined;
    if (carried) {
      attemptedTransitions.push({
        ...transition,
        success: true,
        actualFromExitSec: carried.actualFromExitSec,
        actualToEntrySec: carried.actualToEntrySec,
        previewPath: carried.previewPath,
        error: null,
      });
      continue;
    }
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
        ...(dependencyFingerprints?.[transition.transitionId]
          ? { dependencyFingerprint: dependencyFingerprints[transition.transitionId] }
          : {}),
        ...(internalRepair ? { internalRepair: true } : {}),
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
  if (!skipExecutionReport) {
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
  }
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
  if (Array.isArray(diagnostics.seamScores) && diagnostics.seamScores.length > 0) {
    parts.push(`${diagnostics.seamScores.length} transition clip${diagnostics.seamScores.length === 1 ? "" : "s"} scored in parallel`);
  }
  const attempts = Number(diagnostics.attempts);
  if (Number.isFinite(attempts) && attempts > 0) {
    parts.push(`${attempts} call${attempts === 1 ? "" : "s"}`);
  }
  if (typeof diagnostics.costUsd === "number") {
    parts.push(`about $${diagnostics.costUsd.toFixed(4)}`);
  }
  if (typeof diagnostics.latencyMs === "number") {
    parts.push(`${(diagnostics.latencyMs / 1000).toFixed(1)}s`);
  }
  if (typeof diagnostics.fallbackFrom === "string" && diagnostics.fallbackFrom) {
    parts.push(`fallback from ${diagnostics.fallbackFrom}`);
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
  if (checkpoint.stage === "manual_review_required" && !options.requestedAction) {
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
  const arrangementProviderName = activeArrangementProviderName(options.config);
  let arrangementPlan = checkpoint.arrangementPlan;
  if (arrangementPlan) {
    // Re-bind locked candidate timestamps only when resuming an already-rendered
    // Candidate Review session for a follow-up action or when a pre-fix
    // trim_dead_air preset modified fromExitSec before server authority re-binding.
    const shouldRebindResumedPlan =
      Boolean(options.requestedAction) ||
      arrangementPlan.transitions.some((t) =>
        /trim_dead_air/i.test(t.notes || ""),
      );
    if (shouldRebindResumedPlan) {
      arrangementPlan = bindLegacyArrangementAuthority(
        arrangementPlan,
        arrangementContext,
      );
    }
    const resumeValidationContext =
      options.requestedAction
        ? { ...arrangementContext, targetDurationSec: undefined }
        : arrangementContext;
    const resumeErrors = validateArrangementForWorkflow(
      arrangementPlan,
      resumeValidationContext,
      projectBrief,
      options.sessionId,
    );
    if (resumeErrors.length) {
      throw new Error(
        `The saved arrangement is no longer valid: ${resumeErrors.join("; ")}. ` +
        `No draft was rendered. Retry the AI arrangement or change the ${arrangementProviderName} model.`,
      );
    }
  }
  let handledFollowUpAction = false;
  if (!arrangementPlan) {
    if (options.requestedAction?.kind === "apply_producer_plan") {
      options.onLog(
        `Applying Audio-Aware AI Producer plan as Draft 1${options.requestedAction.diagnosis ? `: ${options.requestedAction.diagnosis.slice(0, 140)}` : ""}.`,
      );
      const branchedPlan = ArrangementPlanSchema.parse({
        ...options.requestedAction.plan,
        projectId: options.sessionId,
        arrangementVersion: 1,
      });
      const designPlanResp = await readJsonResponse(
        await fetch("/api/session/design-plan", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": `${options.sessionId}:arrangement:${branchedPlan.arrangementVersion}`,
          },
          body: JSON.stringify({
            sessionId: options.sessionId,
            plan: branchedPlan,
          }),
          signal: options.signal,
        }),
      );
      const serverBoundPlan = ArrangementPlanSchema.safeParse(designPlanResp?.plan);
      arrangementPlan = serverBoundPlan.success
        ? serverBoundPlan.data
        : bindAutomaticCorrectionPolicy(branchedPlan);
      await saveRequired({
        stage: "production",
        arrangementPlan,
        arrangementHistory: [arrangementPlan],
      });
      handledFollowUpAction = true;
    } else if (options.requestedAction?.kind === "reorder_tracks") {
      options.onLog(
        `Locking your custom song order (${options.requestedAction.orderedTrackIds.length} tracks) using locally measured transitions.`,
      );
      arrangementPlan = buildCustomOrderArrangementPlan({
        design: options.design,
        context: arrangementContext,
        projectBrief,
        orderedTrackIds: options.requestedAction.orderedTrackIds,
        nextArrangementVersion: 1,
      });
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
    } else if (options.requestedAction?.kind === "fix_transitions") {
      options.onLog(
        `Starting a fresh session with ${options.requestedAction.tweaks.length} queued seam tweak(s).`,
      );
      const seedPlan =
        validatedArrangementOptions[0]?.plan ??
        buildCustomOrderArrangementPlan({
          design: options.design,
          context: arrangementContext,
          projectBrief,
          orderedTrackIds: options.library.map((t) => t.id),
          nextArrangementVersion: 1,
        });
      const permittedSeed = bindAutomaticCorrectionPolicy(seedPlan);
      const batchRes = buildBatchTargetedCorrectionPlan(
        permittedSeed,
        options.requestedAction.tweaks,
        { design: options.design, context: arrangementContext },
      );
      const initialTweakedPlan = ArrangementPlanSchema.parse({
        ...(batchRes.plan ?? permittedSeed),
        projectId: options.sessionId,
        arrangementVersion: 1,
      });
      const designPlanResp = await readJsonResponse(
        await fetch("/api/session/design-plan", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": `${options.sessionId}:arrangement:${initialTweakedPlan.arrangementVersion}`,
          },
          body: JSON.stringify({
            sessionId: options.sessionId,
            plan: initialTweakedPlan,
          }),
          signal: options.signal,
        }),
      );
      const serverBoundPlan = ArrangementPlanSchema.safeParse(designPlanResp?.plan);
      arrangementPlan = serverBoundPlan.success
        ? serverBoundPlan.data
        : bindAutomaticCorrectionPolicy(initialTweakedPlan);
      await saveRequired({
        stage: "production",
        arrangementPlan,
        arrangementHistory: [arrangementPlan],
      });
      handledFollowUpAction = true;
    } else {
    if (validatedArrangementOptions.length) {
      options.onLog(
        `Local authority checks prepared ${validatedArrangementOptions.length} complete arrangement option(s) for ${arrangementProviderName} selection.` +
          (arrangementContext.openingTrackId
            ? ` Every option starts with your chosen song: ${
                options.design.tracks.find((track) => track.trackId === arrangementContext.openingTrackId)?.filename ?? arrangementContext.openingTrackId
              }.`
            : ""),
      );
    } else {
      options.onLog(
        `No complete prevalidated arrangement option was available. ${arrangementProviderName} was not called because it cannot repair missing or incompatible local transition authority.`,
      );
      throw new Error(
        "No valid arrangement could be built from the saved local transition analysis. " +
        `${arrangementProviderName} was not called and no draft was rendered. The saved transition choices cannot include every selected track within the requested duration and balance limits. ` +
        "Cancel this attempt and start a new arrangement so local analysis can rebuild complete transition coverage." +
        (arrangementContext.openingTrackId
          ? " You also chose a song to start with; if this keeps happening, try a different starting song or leave it on automatic."
          : ""),
      );
    }
    const initialArrangementModel =
      getAutomaticProviderAttempts("arrangement", options.config, "arrangement", "set_design_plan")[0]?.model ??
      options.config.automaticOpenRouterFallbackModel ??
      "google/gemini-3.1-pro-preview";
    options.onStage(
      "arrangement",
      "arrangement",
      initialArrangementModel,
    );
    saveProgress({
      stage: "arrangement",
      activeRole: "arrangement",
      activeModel: initialArrangementModel,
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
        `${arrangementProviderName} could not produce a valid arrangement. No draft was rendered and no local fallback was used. ` +
        `Retry the arrangement or change the ${arrangementProviderName} model. ${error?.message || ""}`.trim(),
        { cause: error },
      );
    }
    arrangementPlan = bindAutomaticCorrectionPolicy(arrangementPlan);
    const designPlanResp = await readJsonResponse(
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
    const serverBoundPlan = ArrangementPlanSchema.safeParse(designPlanResp?.plan);
    if (serverBoundPlan.success) {
      arrangementPlan = serverBoundPlan.data;
    }
    await saveRequired({
      stage: "production",
      arrangementPlan,
      arrangementHistory: [arrangementPlan],
    });
    }
  } else if (!options.requestedAction) {
    const designPlanResp = await readJsonResponse(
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
    const serverBoundPlan = ArrangementPlanSchema.safeParse(designPlanResp?.plan);
    if (serverBoundPlan.success) {
      arrangementPlan = serverBoundPlan.data;
    } else {
      arrangementPlan = bindAutomaticCorrectionPolicy(arrangementPlan);
    }
  } else {
    arrangementPlan = bindAutomaticCorrectionPolicy(arrangementPlan);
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
  const weakCandidateIds = new Set<string>();
  const recordWeakCandidatesFromReview = (
    plan: ArrangementPlan,
    review: QualityReview | null | undefined,
  ) => {
    if (!review) return;
    const byId = new Map(plan.transitions.map((t) => [t.transitionId, t]));
    for (const c of review.corrections ?? []) {
      const candId = byId.get(c.transitionId)?.transitionCandidateId;
      if (candId) weakCandidateIds.add(candId);
    }
    for (const s of review.seamScores ?? []) {
      if (s.smoothnessPercent < 52 || s.loudnessJumpProb >= 0.65 || s.deadAirProb >= 0.55) {
        const candId = byId.get(s.transitionId)?.transitionCandidateId;
        if (candId) weakCandidateIds.add(candId);
      }
    }
  };
  recordWeakCandidatesFromReview(arrangementPlan, qualityReview);

  const requestDistinctComparisonPlan = async (
    baseline: ArrangementPlan,
  ): Promise<ArrangementPlan> => {
    const usedPlanChoices = new Set(
      arrangementHistory.map((plan) => comparisonPlanIdentity(plan)),
    );
    const validatedAlternatives = validatedArrangementOptions
      .map((option) => {
        const sharedWeakCount = option.plan.transitions.filter(
          (t) =>
            t.transitionCandidateId &&
            weakCandidateIds.has(t.transitionCandidateId),
        ).length;
        const changesOrder =
          option.plan.orderedTrackIds.join("\u0000") !==
          baseline.orderedTrackIds.join("\u0000");
        return {
          ...option,
          sharedWeakCount,
          changesOrder,
          minimumDistanceFromHistory: minimumArrangementDistanceFromHistory(
            option.plan,
            arrangementHistory,
          ),
        };
      })
      .filter(
        (option) =>
          !usedPlanChoices.has(comparisonPlanIdentity(option.plan)) &&
          isMaterialComparisonPlan(baseline, option.plan) &&
          isArrangementDistinctFromHistory(option.plan, arrangementHistory),
      )
      .sort(
        (a, b) =>
          a.sharedWeakCount - b.sharedWeakCount ||
          Number(b.changesOrder) - Number(a.changesOrder) ||
          b.minimumDistanceFromHistory - a.minimumDistanceFromHistory ||
          b.score - a.score,
      )
      .map(({ sharedWeakCount: _w, changesOrder: _o, ...option }) => option);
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
    carryForward?: {
      fromExecutionVersion: number;
      targetExecutionVersion: number;
      dependencyFingerprints: Record<string, string>;
    },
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
    const designPlanRes = await readJsonResponse(
      await fetch("/api/session/design-plan", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": `${options.sessionId}:arrangement:${alternativePlan.arrangementVersion}`,
        },
        body: JSON.stringify({
          sessionId: options.sessionId,
          plan: alternativePlan,
          ...(carryForward
            ? {
                carryForwardFromExecutionVersion: carryForward.fromExecutionVersion,
                targetExecutionVersion: carryForward.targetExecutionVersion,
                dependencyFingerprints: carryForward.dependencyFingerprints,
              }
            : {}),
        }),
        signal: options.signal,
      }),
    );
    const boundAlternativePlan: ArrangementPlan =
      designPlanRes?.plan && Array.isArray(designPlanRes.plan.transitions)
        ? designPlanRes.plan
        : alternativePlan;
    const carriedForwardIds: string[] = Array.isArray(designPlanRes?.carriedForwardIds)
      ? designPlanRes.carriedForwardIds
      : [];
    options.onLog(
      `Comparison option locked locally. Rendering Draft ${baselineCandidate.candidateVersion + 1}${carriedForwardIds.length ? ` (reusing ${carriedForwardIds.length} unchanged seam preview(s))` : ""}.`,
    );
    arrangementHistory = [...arrangementHistory, boundAlternativePlan].slice(
      0,
      MAX_COMPLETE_CANDIDATES,
    );
    await saveRequired({
      stage: "production",
      arrangementPlan: boundAlternativePlan,
      arrangementHistory,
      currentCandidate: baselineCandidate,
      qualityReview: null,
      activeRole: null,
      activeModel: null,
    });
    return {
      plan: boundAlternativePlan,
      carriedForwardIds,
    };
  };
  let lastVerifiedCandidate: RenderCandidate | null = currentCandidate ?? null;
  let highestExecutionVersion = checkpoint.executionReport?.executionVersion ?? 0;
  let pendingFollowUpCarryForward: {
    targetExecutionVersion: number;
    carriedForwardIds: Set<string>;
    dependencyFingerprints: Record<string, string>;
    previousAttemptedById: Map<
      string,
      ExecutionReport["attemptedTransitions"][number]
    >;
  } | null = null;
  let manifestCandidatesSnapshot: RenderCandidate[] = [];
  if (options.requestedAction && !handledFollowUpAction) {
    // Reconcile both the latest registered candidate (in case a prior failed
    // Draft 2 left checkpoint.currentCandidate === null / stage === "review_candidate")
    // and the highest committed arrangementVersion & executionVersion so retries
    // never collide with an existing Idempotency-Key.
    let highestArrangementVersion = Math.max(
      arrangementPlan.arrangementVersion,
      ...arrangementHistory.map((item) => item.arrangementVersion),
    );
    try {
      const stateView = await readJsonResponse(
        await fetch(
          `/api/session/${encodeURIComponent(options.sessionId)}/state`,
          { signal: options.signal },
        ),
      );
      const autoState = stateView?.state ?? stateView?.automaticState;
      const activeVer = Number(autoState?.activeArrangementVersion);
      if (Number.isFinite(activeVer) && activeVer > highestArrangementVersion) {
        highestArrangementVersion = activeVer;
      }
      const activeExec = Number(autoState?.activeExecutionGeneration);
      if (Number.isFinite(activeExec) && activeExec > highestExecutionVersion) {
        highestExecutionVersion = activeExec;
      }
      const records = Array.isArray(autoState?.idempotencyRecords)
        ? autoState.idempotencyRecords
        : [];
      for (const rec of records) {
        const key = String(rec?.key || "");
        const match = key.match(/:(?:arrangement|comparison-option):(\d+)$/);
        if (match) {
          const seenVer = Number(match[1]);
          if (Number.isFinite(seenVer) && seenVer > highestArrangementVersion) {
            highestArrangementVersion = seenVer;
          }
        }
        const execMatch =
          key.match(/:transition:(\d+):/) ||
          key.match(/:execution-report:(\d+)$/) ||
          key.match(/:candidate:\d+:(\d+):/);
        if (execMatch) {
          const seenExec = Number(execMatch[1]);
          if (Number.isFinite(seenExec) && seenExec > highestExecutionVersion) {
            highestExecutionVersion = seenExec;
          }
        }
      }
      const manifestCandidates: RenderCandidate[] = Array.isArray(
        stateView?.manifest?.candidates,
      )
        ? stateView.manifest.candidates
        : [];
      manifestCandidatesSnapshot = manifestCandidates;
      for (const cand of manifestCandidates) {
        const candVer = Number(cand?.arrangementVersion);
        if (Number.isFinite(candVer) && candVer > highestArrangementVersion) {
          highestArrangementVersion = candVer;
        }
        const candExec = Number(cand?.executionVersion);
        if (Number.isFinite(candExec) && candExec > highestExecutionVersion) {
          highestExecutionVersion = candExec;
        }
      }
      if (!currentCandidate && manifestCandidates.length > 0) {
        const recoveredCandidate = [...manifestCandidates].sort(
          (a, b) => b.candidateVersion - a.candidateVersion,
        )[0];
        if (recoveredCandidate) {
          currentCandidate = recoveredCandidate;
          lastVerifiedCandidate = recoveredCandidate;
          const matchingHistoryPlan = arrangementHistory.find(
            (item) =>
              item.arrangementVersion === recoveredCandidate.arrangementVersion,
          );
          if (matchingHistoryPlan) {
            arrangementPlan = bindAutomaticCorrectionPolicy(
              bindLegacyArrangementAuthority(
                matchingHistoryPlan,
                arrangementContext,
              ),
            );
          }
        }
      }
    } catch {
      // Non-fatal: fall back to checkpoint's highest known arrangementVersion.
    }
    const nextFollowUpVersion = highestArrangementVersion + 1;

    if (
      currentCandidate &&
      currentCandidate.candidateVersion < MAX_COMPLETE_CANDIDATES
    ) {
      if (options.requestedAction.kind === "generate_alternate") {
        options.onLog(
          `Generating a new distinct Draft ${currentCandidate.candidateVersion + 1} while preserving all earlier drafts.`,
        );
        const alternativePlan = {
          ...(await requestDistinctComparisonPlan(arrangementPlan)),
          arrangementVersion: nextFollowUpVersion,
        };
        arrangementPlan = (
          await activateDistinctComparisonPlan(
            alternativePlan,
            currentCandidate,
          )
        ).plan;
        qualityReview = null;
        productionRepairErrors = [];
        handledFollowUpAction = true;
      } else if (options.requestedAction.kind === "fix_transition") {
        const { transitionId, preset } = options.requestedAction;
        options.onLog(
          `Applying ${preset.replaceAll("_", " ")} to ${transitionId} and rendering Draft ${currentCandidate.candidateVersion + 1}.`,
        );
        const syntheticReview = QualityReviewSchema.parse({
          schemaVersion: 1,
          reviewSource: "gemini_decisions_audio",
          candidateId: currentCandidate.candidateId,
          candidateVersion: currentCandidate.candidateVersion,
          arrangementVersion: arrangementPlan.arrangementVersion,
          approved: false,
          emotionalArc: qualityReview?.emotionalArc ?? 50,
          transitionSmoothness: qualityReview?.transitionSmoothness ?? 40,
          performerIdentity: qualityReview?.performerIdentity ?? 60,
          overallScore: qualityReview?.overallScore ?? 50,
          blockingIssues: [],
          warnings: [],
          corrections: [
            {
              transitionId,
              issue: `User-requested ${preset.replaceAll("_", " ")} fix from Candidate Review.`,
              requestedChange: `Apply bounded preset ${preset}.`,
              correctionPreset: preset,
            },
          ],
          reviewedAt: new Date().toISOString(),
        });
        const permittedPlan = bindAutomaticCorrectionPolicy(arrangementPlan);
        const rawFixedPlan = buildTargetedCorrectionPlan(
          permittedPlan,
          syntheticReview,
          { design: options.design, context: arrangementContext },
        );
        if (!rawFixedPlan) {
          throw new Error(
            `Preset "${preset}" could not be applied within locked bounds on ${transitionId}.`,
          );
        }
        const fixedPlan = {
          ...rawFixedPlan,
          arrangementVersion: nextFollowUpVersion,
        };
        arrangementPlan = (
          await activateDistinctComparisonPlan(
            fixedPlan,
            currentCandidate,
          )
        ).plan;
        qualityReview = null;
        productionRepairErrors = [];
        handledFollowUpAction = true;
      } else if (options.requestedAction.kind === "fix_transitions") {
        const { tweaks, baseCandidateId } = options.requestedAction;
        const baseCandidate =
          (baseCandidateId
            ? manifestCandidatesSnapshot.find(
                (item) => item.candidateId === baseCandidateId,
              )
            : null) ?? currentCandidate;
        const basePlanFromHistory = arrangementHistory.find(
          (item) => item.arrangementVersion === baseCandidate.arrangementVersion,
        );
        const basePlan = bindAutomaticCorrectionPolicy(
          basePlanFromHistory ?? arrangementPlan,
        );
        options.onLog(
          `Applying ${tweaks.length} queued seam tweak(s) and rendering Draft ${currentCandidate.candidateVersion + 1}.`,
        );
        const batchResult = buildBatchTargetedCorrectionPlan(basePlan, tweaks, {
          design: options.design,
          context: arrangementContext,
        });
        if (!batchResult.plan) {
          const reasons = batchResult.skippedFixes
            .map((item) => `${item.transitionId}: ${item.reason}`)
            .join("; ");
          throw new Error(
            `None of the requested tweaks could be applied within locked bounds${reasons ? ` (${reasons})` : ""}.`,
          );
        }
        const fixedPlan: ArrangementPlan = {
          ...batchResult.plan,
          arrangementVersion: nextFollowUpVersion,
        };
        const targetExecVer =
          Math.max(
            checkpoint.executionReport?.executionVersion ?? 0,
            highestExecutionVersion,
          ) + 1;
        const fpOptions = buildSeamFingerprintOptions(
          options.library,
          options.design,
          arrangementContext,
        );
        const nextFingerprints = computeAllSeamDependencyFingerprints(
          fixedPlan,
          fpOptions,
        );
        const prevAttemptedById = new Map<
          string,
          ExecutionReport["attemptedTransitions"][number]
        >();
        if (baseCandidate.resolvedTransitions?.length) {
          for (const rt of baseCandidate.resolvedTransitions) {
            prevAttemptedById.set(rt.transitionId, {
              ...rt,
              success: true,
              actualFromExitSec: rt.actualFromExitSec,
              actualToEntrySec: rt.actualToEntrySec,
              previewPath: rt.outputPath ?? null,
              error: null,
            });
          }
        } else if (checkpoint.executionReport?.attemptedTransitions?.length) {
          for (const at of checkpoint.executionReport.attemptedTransitions) {
            prevAttemptedById.set(at.transitionId, at);
          }
        }
        const activated = await activateDistinctComparisonPlan(
          fixedPlan,
          currentCandidate,
          baseCandidate.executionVersion > 0
            ? {
                fromExecutionVersion: baseCandidate.executionVersion,
                targetExecutionVersion: targetExecVer,
                dependencyFingerprints: nextFingerprints,
              }
            : undefined,
        );
        arrangementPlan = activated.plan;
        pendingFollowUpCarryForward = {
          targetExecutionVersion: targetExecVer,
          carriedForwardIds: new Set(activated.carriedForwardIds),
          dependencyFingerprints: nextFingerprints,
          previousAttemptedById: prevAttemptedById,
        };
        qualityReview = null;
        productionRepairErrors = [];
        handledFollowUpAction = true;
      } else if (options.requestedAction.kind === "reorder_tracks") {
        options.onLog(
          `Applying your custom song order (${options.requestedAction.orderedTrackIds.length} tracks) as Draft ${currentCandidate.candidateVersion + 1}.`,
        );
        const reorderedPlan = buildCustomOrderArrangementPlan({
          design: options.design,
          context: arrangementContext,
          projectBrief,
          orderedTrackIds: options.requestedAction.orderedTrackIds,
          nextArrangementVersion: nextFollowUpVersion,
        });
        arrangementPlan = (
          await activateDistinctComparisonPlan(
            reorderedPlan,
            currentCandidate,
          )
        ).plan;
        qualityReview = null;
        productionRepairErrors = [];
        handledFollowUpAction = true;
      } else if (options.requestedAction.kind === "apply_producer_plan") {
        options.onLog(
          `Applying Audio-Aware AI Producer plan as Draft ${currentCandidate.candidateVersion + 1}${options.requestedAction.diagnosis ? ` — ${options.requestedAction.diagnosis.slice(0, 140)}` : ""}.`,
        );
        const producerPlan = ArrangementPlanSchema.parse({
          ...options.requestedAction.plan,
          projectId: options.sessionId,
          arrangementVersion: nextFollowUpVersion,
        });
        arrangementPlan = (
          await activateDistinctComparisonPlan(
            producerPlan,
            currentCandidate,
          )
        ).plan;
        qualityReview = null;
        productionRepairErrors = [];
        handledFollowUpAction = true;
      }
    }
  }

  // =========================================================================
  // v2 Pre-Draft Seam-Clip-First Auto-Repair + Scratch Full-Mix Promotion
  // =========================================================================
  const useSeamSelfRepair = options.seamSelfRepair === true;
  const shouldRunPreDraftSelfRepair =
    useSeamSelfRepair &&
    !currentCandidate &&
    !handledFollowUpAction &&
    checkpoint.stage !== "quality_review" &&
    checkpoint.stage !== "final_render";

  if (shouldRunPreDraftSelfRepair) {
    const cycleStartMs = Date.now();
    const budgetUsage: AutoRepairBudgetUsage = createEmptyBudgetUsage();
    const fpOptions = buildSeamFingerprintOptions(
      options.library,
      options.design,
      arrangementContext,
    );
    const triedPresetsByTransitionId = new Map<string, Set<CorrectionPreset>>();
    const triedCandidateIdsByTransitionId = new Map<string, Set<string>>();
    const repairedSeamsMap = new Map<
      string,
      {
        transitionId: string;
        strategyApplied: string;
        sqiBefore?: number;
        sqiAfter?: number;
      }
    >();

    let highestInternalArrVer = arrangementPlan.arrangementVersion;
    const nextInternalArrVer = () => {
      highestInternalArrVer += 1;
      return highestInternalArrVer;
    };
    const nextInternalExecVer = () => {
      highestExecutionVersion += 1;
      return highestExecutionVersion;
    };

    type ScoredProbeSnapshot = {
      probeId: string;
      plan: ArrangementPlan;
      executionReport: ExecutionReport;
      qualityReview: QualityReview | null;
      aiReviewAvailable: boolean;
      qualityOutcome: DraftQualityOutcome;
      verificationCoverage: DraftVerificationCoverage;
      gatePassed: boolean;
      redCount: number;
      overallScore: number;
      minSqi: number;
      unresolvedSeams: Array<{ transitionId: string; reason: string }>;
    };

    let bestProbe: ScoredProbeSnapshot | null = null;
    const isBetterProbe = (
      cand: ScoredProbeSnapshot,
      incumbent: ScoredProbeSnapshot | null,
    ) => {
      if (!incumbent) return true;
      if (cand.gatePassed !== incumbent.gatePassed) return cand.gatePassed;
      if (cand.redCount !== incumbent.redCount) return cand.redCount < incumbent.redCount;
      if (cand.overallScore !== incumbent.overallScore) {
        return cand.overallScore > incumbent.overallScore;
      }
      return cand.minSqi > incumbent.minSqi;
    };

    const maxJourneys = 1 + AUTO_REPAIR_BUDGET.maxMacroEscalations;
    for (let journeyIdx = 0; journeyIdx < maxJourneys; journeyIdx++) {
      assertActive(options.signal);
      budgetUsage.seamPassesCurrentJourney = 0;
      budgetUsage.totalCycleWallClockMs = Date.now() - cycleStartMs;

      arrangementPlan = bindAutomaticCorrectionPolicy(arrangementPlan);
      let activeExecVer = nextInternalExecVer();
      let activeFingerprints = computeAllSeamDependencyFingerprints(
        arrangementPlan,
        fpOptions,
      );
      let activeReport = await runProductionRole({
        workflow: options,
        plan: arrangementPlan,
        correctionCount: 0,
        review: null,
        executionVersion: activeExecVer,
        dependencyFingerprints: activeFingerprints,
        internalRepair: true,
        skipExecutionReport: true,
        onRepair: () =>
          saveProgress({ repairCount: checkpoint.repairCount + 1 }),
        onModel: () => {},
      });
      budgetUsage.initialPreviewRenders += arrangementPlan.transitions.length;

      let activeAttemptedById = new Map(
        activeReport.attemptedTransitions.map((item) => [item.transitionId, item]),
      );

      const previewScoreAll = await readJsonResponse(
        await fetch("/api/session/preview-seam-review", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": `${options.sessionId}:preview-seam-review:${activeExecVer}:all`,
          },
          body: JSON.stringify({
            sessionId: options.sessionId,
            executionVersion: activeExecVer,
            internalRepair: true,
          }),
          signal: options.signal,
        }),
      );
      if (previewScoreAll?.aiAvailable) {
        const evaluated = Array.isArray(previewScoreAll?.seamScores)
          ? previewScoreAll.seamScores.length
          : arrangementPlan.transitions.length;
        if (journeyIdx === 0) {
          budgetUsage.aiInitialSeamCalls += evaluated;
        } else {
          budgetUsage.aiMacroSeamCalls += evaluated;
        }
      }

      const seamAiById = new Map<string, SeamAiInput | null>();
      const seamPcmById = new Map<string, SeamPcmInput | null>();
      const seamHealthById = new Map<string, SeamHealthClassification>();
      const ingestPreviewReview = (
        reviewRes: any,
        planForReview: ArrangementPlan,
        subsetIds?: Set<string>,
      ) => {
        const scoresList: any[] = Array.isArray(reviewRes?.seamScores)
          ? reviewRes.seamScores
          : [];
        const scoreMap = new Map(
          scoresList.map((item) => [String(item.transitionId), item]),
        );
        const healthObj = reviewRes?.seamHealthById ?? {};
        for (const t of planForReview.transitions) {
          if (subsetIds && !subsetIds.has(t.transitionId)) continue;
          const aiScore = scoreMap.get(t.transitionId) ?? null;
          seamAiById.set(
            t.transitionId,
            aiScore
              ? {
                  smoothnessPercent: Number(aiScore.smoothnessPercent),
                  deadAirProb: Number(aiScore.deadAirProb),
                  loudnessJumpProb: Number(aiScore.loudnessJumpProb),
                  vocalClashProb: Number(aiScore.vocalClashProb),
                  rhythmClashProb: Number(aiScore.rhythmClashProb),
                  chosenPreset: aiScore.chosenPreset ?? null,
                }
              : null,
          );
          const serverHealth = healthObj[t.transitionId] as
            | SeamHealthClassification
            | undefined;
          seamHealthById.set(
            t.transitionId,
            serverHealth ??
              classifySeamHealth({
                ai: seamAiById.get(t.transitionId) ?? null,
                pcm: seamPcmById.get(t.transitionId) ?? null,
                style: t.style,
                plannedDurationSec: t.duration,
              }),
          );
        }
      };
      ingestPreviewReview(previewScoreAll, arrangementPlan);

      // Inner Seam-Clip-First Repair Loop
      while (true) {
        assertActive(options.signal);
        budgetUsage.totalCycleWallClockMs = Date.now() - cycleStartMs;
        const seamsForSelection = arrangementPlan.transitions.map((t, idx) => ({
          transitionId: t.transitionId,
          transitionIndex: idx,
          health:
            seamHealthById.get(t.transitionId) ??
            classifySeamHealth({
              ai: seamAiById.get(t.transitionId) ?? null,
              pcm: seamPcmById.get(t.transitionId) ?? null,
              style: t.style,
              plannedDurationSec: t.duration,
            }),
          allowedPresets: getAllowedCorrectionPresets(t),
        }));
        const redSeams = seamsForSelection.filter((s) => s.health.tone === "bad");
        if (redSeams.length === 0) break;

        const selection = selectNextEscalationFixes({
          seams: seamsForSelection,
          triedPresetsByTransitionId,
          budgetUsage,
          passIndex: budgetUsage.seamPassesCurrentJourney,
          plan: arrangementPlan,
          durationsByTrackId: arrangementContext.durationsByTrackId,
        });
        if (selection.budgetStopReason || selection.fixes.length === 0) {
          options.onLog(
            `[seam-repair] Stopping inner repair loop (${selection.budgetStopReason ?? "no remaining untried presets"}).`,
          );
          break;
        }

        const passStartMs = Date.now();
        const passNumber = budgetUsage.seamPassesGlobal + 1;
        options.onStage("seam_repair", null, null);
        options.onLog(
          `POLISHING TRANSITIONS (PASS ${passNumber}/${AUTO_REPAIR_BUDGET.maxSeamPassesGlobal}): repairing ${selection.fixes.length} red seam(s) (${selection.fixes.map((f) => `${f.transitionId}:${f.preset}`).join(", ")}).`,
        );

        for (const fix of selection.fixes) {
          if (!triedPresetsByTransitionId.has(fix.transitionId)) {
            triedPresetsByTransitionId.set(fix.transitionId, new Set());
          }
          triedPresetsByTransitionId.get(fix.transitionId)!.add(fix.preset);
          if (fix.preset === "switch_section_pair") {
            const currT = arrangementPlan.transitions.find(
              (tr) => tr.transitionId === fix.transitionId,
            );
            if (currT?.transitionCandidateId) {
              if (!triedCandidateIdsByTransitionId.has(fix.transitionId)) {
                triedCandidateIdsByTransitionId.set(fix.transitionId, new Set());
              }
              triedCandidateIdsByTransitionId
                .get(fix.transitionId)!
                .add(currT.transitionCandidateId);
            }
          }
        }

        const beforePlan = arrangementPlan;
        const beforeExecVer = activeExecVer;
        const beforeReport = activeReport;
        const beforeAttemptedById = new Map(activeAttemptedById);
        const beforeAiById = new Map(seamAiById);
        const beforePcmById = new Map(seamPcmById);
        const beforeHealthById = new Map(seamHealthById);

        const batchRes = buildBatchTargetedCorrectionPlan(
          bindAutomaticCorrectionPolicy(beforePlan),
          selection.fixes.map((f) => ({
            transitionId: f.transitionId,
            preset: f.preset,
            issue: f.issue,
          })),
          {
            design: options.design,
            context: arrangementContext,
            triedCandidateIdsByTransitionId,
          },
        );
        if (!batchRes.plan || batchRes.changedTransitionIds.length === 0) {
          budgetUsage.repairWallClockMs += Date.now() - passStartMs;
          budgetUsage.seamPassesCurrentJourney += 1;
          budgetUsage.seamPassesGlobal += 1;
          break;
        }

        const trialPlan: ArrangementPlan = {
          ...batchRes.plan,
          arrangementVersion: nextInternalArrVer(),
        };
        const trialExecVer = nextInternalExecVer();
        const trialFingerprints = computeAllSeamDependencyFingerprints(
          trialPlan,
          fpOptions,
        );

        const trialDesignRes = await readJsonResponse(
          await fetch("/api/session/design-plan", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Idempotency-Key": `${options.sessionId}:internal-arrangement:${trialPlan.arrangementVersion}`,
            },
            body: JSON.stringify({
              sessionId: options.sessionId,
              plan: trialPlan,
              internalRepair: true,
              carryForwardFromExecutionVersion: beforeExecVer,
              targetExecutionVersion: trialExecVer,
              dependencyFingerprints: trialFingerprints,
            }),
            signal: options.signal,
          }),
        );
        const boundTrialPlan: ArrangementPlan =
          trialDesignRes?.plan && Array.isArray(trialDesignRes.plan.transitions)
            ? trialDesignRes.plan
            : trialPlan;
        const carriedSet = new Set<string>(
          Array.isArray(trialDesignRes?.carriedForwardIds)
            ? trialDesignRes.carriedForwardIds
            : [],
        );
        const dirtyIds: string[] = Array.isArray(trialDesignRes?.dirtyTransitionIds)
          ? trialDesignRes.dirtyTransitionIds
          : boundTrialPlan.transitions
              .map((t) => t.transitionId)
              .filter((id) => !carriedSet.has(id));

        const trialReport = await runProductionRole({
          workflow: options,
          plan: boundTrialPlan,
          correctionCount: 0,
          review: null,
          executionVersion: trialExecVer,
          dependencyFingerprints: trialFingerprints,
          carriedForwardIds: carriedSet,
          previousAttemptedById: beforeAttemptedById,
          internalRepair: true,
          skipExecutionReport: true,
          onRepair: () =>
            saveProgress({ repairCount: checkpoint.repairCount + 1 }),
          onModel: () => {},
        });
        budgetUsage.repairSeamRendersGlobal += dirtyIds.length;
        budgetUsage.demucsRunsGlobal += selection.plannedDemucsRuns;

        const dirtyReviewRes = await readJsonResponse(
          await fetch("/api/session/preview-seam-review", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Idempotency-Key": `${options.sessionId}:preview-seam-review:${trialExecVer}:${dirtyIds.join(",")}`,
            },
            body: JSON.stringify({
              sessionId: options.sessionId,
              executionVersion: trialExecVer,
              transitionIds: dirtyIds,
              internalRepair: true,
            }),
            signal: options.signal,
          }),
        );
        if (dirtyReviewRes?.aiAvailable) {
          const scoredCount = Array.isArray(dirtyReviewRes?.seamScores)
            ? dirtyReviewRes.seamScores.length
            : dirtyIds.length;
          if (journeyIdx === 0) {
            budgetUsage.aiRepairSeamCalls += scoredCount;
          } else {
            budgetUsage.aiMacroSeamCalls += scoredCount;
          }
        }

        const dirtyScoreMap = new Map<string, any>(
          (Array.isArray(dirtyReviewRes?.seamScores)
            ? dirtyReviewRes.seamScores
            : []
          ).map((s: any) => [String(s.transitionId), s]),
        );
        const comparisons: SeamRollbackComparison[] = [];
        for (const tid of dirtyIds) {
          const bT = beforePlan.transitions.find((tr) => tr.transitionId === tid);
          const aT = boundTrialPlan.transitions.find((tr) => tr.transitionId === tid);
          const aAiRaw = dirtyScoreMap.get(tid);
          const aAi: SeamAiInput | null = aAiRaw
            ? {
                smoothnessPercent: Number(aAiRaw.smoothnessPercent),
                deadAirProb: Number(aAiRaw.deadAirProb),
                loudnessJumpProb: Number(aAiRaw.loudnessJumpProb),
                vocalClashProb: Number(aAiRaw.vocalClashProb),
                rhythmClashProb: Number(aAiRaw.rhythmClashProb),
                chosenPreset: aAiRaw.chosenPreset ?? null,
              }
            : null;
          const bHealth = beforeHealthById.get(tid);
          comparisons.push({
            transitionId: tid,
            before: {
              ai: beforeAiById.get(tid) ?? null,
              pcm: beforePcmById.get(tid) ?? null,
              style: bT?.style,
              plannedDurationSec: bT?.duration,
            },
            after: {
              ai: aAi,
              pcm: seamPcmById.get(tid) ?? null,
              style: aT?.style,
              plannedDurationSec: aT?.duration,
            },
            targetedDefect: bHealth?.primaryDefect ?? null,
          });
        }

        const rollbackRes = reconcileSelectiveRollback({
          beforePlan,
          afterPlan: boundTrialPlan,
          editedTransitionIds: dirtyIds,
          comparisons,
          context: arrangementContext,
        });

        const appliedPresetById = new Map(
          batchRes.appliedFixes.map((f) => [f.transitionId, f.appliedPreset]),
        );
        for (const keptId of rollbackRes.keptTransitionIds) {
          const dec = rollbackRes.decisionsById[keptId];
          repairedSeamsMap.set(keptId, {
            transitionId: keptId,
            strategyApplied: appliedPresetById.get(keptId) ?? "preset",
            sqiBefore: dec?.sqiBefore,
            sqiAfter: dec?.sqiAfter,
          });
        }

        if (rollbackRes.keptTransitionIds.length === 0) {
          // Everything reverted: restore beforePlan on server cleanly
          const restorePlan: ArrangementPlan = {
            ...beforePlan,
            arrangementVersion: nextInternalArrVer(),
          };
          const restoreExecVer = nextInternalExecVer();
          const restoreFps = computeAllSeamDependencyFingerprints(
            restorePlan,
            fpOptions,
          );
          const restoreRes = await readJsonResponse(
            await fetch("/api/session/design-plan", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "Idempotency-Key": `${options.sessionId}:internal-arrangement:${restorePlan.arrangementVersion}`,
              },
              body: JSON.stringify({
                sessionId: options.sessionId,
                plan: restorePlan,
                internalRepair: true,
                carryForwardFromExecutionVersion: beforeExecVer,
                targetExecutionVersion: restoreExecVer,
                dependencyFingerprints: restoreFps,
              }),
              signal: options.signal,
            }),
          );
          arrangementPlan =
            restoreRes?.plan && Array.isArray(restoreRes.plan.transitions)
              ? restoreRes.plan
              : restorePlan;
          activeExecVer = restoreExecVer;
          activeFingerprints = restoreFps;
          const restoreCarried = new Set<string>(
            Array.isArray(restoreRes?.carriedForwardIds)
              ? restoreRes.carriedForwardIds
              : [],
          );
          activeReport = await runProductionRole({
            workflow: options,
            plan: arrangementPlan,
            correctionCount: 0,
            review: null,
            executionVersion: activeExecVer,
            dependencyFingerprints: activeFingerprints,
            carriedForwardIds: restoreCarried,
            previousAttemptedById: beforeAttemptedById,
            internalRepair: true,
            skipExecutionReport: true,
            onRepair: () => {},
            onModel: () => {},
          });
          activeAttemptedById = new Map(
            activeReport.attemptedTransitions.map((item) => [item.transitionId, item]),
          );
          options.onLog(
            `[seam-repair] Pass ${passNumber}: reverted ${rollbackRes.revertedTransitionIds.length} seam(s) with no material improvement.`,
          );
        } else if (rollbackRes.revertedTransitionIds.length === 0) {
          // All edited seams kept: commit trial directly!
          arrangementPlan = boundTrialPlan;
          activeExecVer = trialExecVer;
          activeFingerprints = trialFingerprints;
          activeReport = trialReport;
          activeAttemptedById = new Map(
            trialReport.attemptedTransitions.map((item) => [item.transitionId, item]),
          );
          ingestPreviewReview(dirtyReviewRes, boundTrialPlan, new Set(dirtyIds));
          options.onLog(
            `[seam-repair] Pass ${passNumber}: kept ${rollbackRes.keptTransitionIds.length} improved seam(s).`,
          );
        } else {
          // Partial keep + revert: sync merged plan onto server using carry-forward
          const mergedPlan: ArrangementPlan = {
            ...rollbackRes.plan,
            arrangementVersion: nextInternalArrVer(),
          };
          const mergedExecVer = nextInternalExecVer();
          const mergedFps = computeAllSeamDependencyFingerprints(
            mergedPlan,
            fpOptions,
          );
          const mergedDesignRes = await readJsonResponse(
            await fetch("/api/session/design-plan", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "Idempotency-Key": `${options.sessionId}:internal-arrangement:${mergedPlan.arrangementVersion}`,
              },
              body: JSON.stringify({
                sessionId: options.sessionId,
                plan: mergedPlan,
                internalRepair: true,
                carryForwardFromExecutionVersion: trialExecVer,
                targetExecutionVersion: mergedExecVer,
                dependencyFingerprints: mergedFps,
              }),
              signal: options.signal,
            }),
          );
          arrangementPlan =
            mergedDesignRes?.plan && Array.isArray(mergedDesignRes.plan.transitions)
              ? mergedDesignRes.plan
              : mergedPlan;
          activeExecVer = mergedExecVer;
          activeFingerprints = mergedFps;
          const mergedCarried = new Set<string>(
            Array.isArray(mergedDesignRes?.carriedForwardIds)
              ? mergedDesignRes.carriedForwardIds
              : [],
          );
          const trialAttemptedById = new Map(
            trialReport.attemptedTransitions.map((item) => [item.transitionId, item]),
          );
          activeReport = await runProductionRole({
            workflow: options,
            plan: arrangementPlan,
            correctionCount: 0,
            review: null,
            executionVersion: activeExecVer,
            dependencyFingerprints: activeFingerprints,
            carriedForwardIds: mergedCarried,
            previousAttemptedById: trialAttemptedById,
            internalRepair: true,
            skipExecutionReport: true,
            onRepair: () => {},
            onModel: () => {},
          });
          activeAttemptedById = new Map(
            activeReport.attemptedTransitions.map((item) => [item.transitionId, item]),
          );
          ingestPreviewReview(
            dirtyReviewRes,
            arrangementPlan,
            new Set(rollbackRes.keptTransitionIds),
          );
          options.onLog(
            `[seam-repair] Pass ${passNumber}: kept ${rollbackRes.keptTransitionIds.length}, reverted ${rollbackRes.revertedTransitionIds.length} seam(s).`,
          );
        }

        budgetUsage.seamPassesCurrentJourney += 1;
        budgetUsage.seamPassesGlobal += 1;
        budgetUsage.repairWallClockMs += Date.now() - passStartMs;
      }

      // Commit execution report for the final repaired executionVersion of this journey
      const committedReport = ExecutionReportSchema.parse({
        ...activeReport,
        arrangementVersion: arrangementPlan.arrangementVersion,
        executionVersion: activeExecVer,
      });
      await readJsonResponse(
        await fetch("/api/session/execution-report", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": `${options.sessionId}:execution-report:${activeExecVer}`,
          },
          body: JSON.stringify({
            sessionId: options.sessionId,
            report: committedReport,
          }),
          signal: options.signal,
        }),
      );

      // Scratch Full-Medley Render + Actual Post-Render Seam Verification
      if (
        budgetUsage.fullMedleyProbeRendersGlobal >=
        AUTO_REPAIR_BUDGET.maxFullMedleyProbeRendersGlobal
      ) {
        break;
      }
      options.onStage("review_candidate", null, null);
      const probeRes = await readJsonResponse(
        await fetch("/api/render-internal-probe", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": `${options.sessionId}:internal-probe:${arrangementPlan.arrangementVersion}:${activeExecVer}`,
          },
          body: JSON.stringify({
            sessionId: options.sessionId,
            arrangementVersion: arrangementPlan.arrangementVersion,
            executionVersion: activeExecVer,
            parentCandidateId: null,
          }),
          signal: options.signal,
        }),
      );
      budgetUsage.fullMedleyProbeRendersGlobal += 1;

      const probeId = String(probeRes.probeId);
      const probeTechValid = Boolean(probeRes.technicallyValid);
      const probeDeadAirZones = Array.isArray(probeRes.deadAirZones)
        ? probeRes.deadAirZones
        : [];
      const postRenderPcmById: Record<string, SeamPcmInput | null> =
        probeRes.postRenderSeamPcmById ?? {};

      let probeReview: QualityReview | null = null;
      let aiReviewAvailable = false;
      let postRenderHealthMap: Record<string, SeamHealthClassification> = {};

      if (probeTechValid) {
        options.onStage("quality_review", "arrangement", "gemini-decision-1");
        try {
          const audioRes = await readJsonResponse(
            await fetch("/api/session/audio-review", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                sessionId: options.sessionId,
                probeId,
                mode: "whole_mix",
              }),
              signal: options.signal,
            }),
          );
          probeReview = QualityReviewSchema.parse(audioRes.review);
          aiReviewAvailable = true;
          budgetUsage.aiWholeMixCalls += 1;
          budgetUsage.aiPostRenderSeamCalls += Array.isArray(
            probeReview.seamScores,
          )
            ? probeReview.seamScores.length
            : 0;
          postRenderHealthMap = audioRes.postRenderSeamHealthById ?? {};
        } catch (reviewErr: any) {
          if (isAbortLike(reviewErr) || options.signal.aborted) throw reviewErr;
          aiReviewAvailable = false;
          options.onLog(
            `[seam-repair] AI whole-mix review unavailable (${reviewErr?.message || reviewErr}); evaluating PCM-only integrity.`,
          );
        }
      }

      const postRenderSeamHealthList = arrangementPlan.transitions.map((t) => {
        const aiSeam = probeReview?.seamScores?.find(
          (s) => s.transitionId === t.transitionId,
        );
        const h =
          postRenderHealthMap[t.transitionId] ??
          classifySeamHealth({
            ai: aiSeam ?? null,
            pcm: postRenderPcmById[t.transitionId] ?? null,
            style: t.style,
            plannedDurationSec: t.duration,
          });
        return {
          transitionId: t.transitionId,
          tone: h.tone,
          smoothnessPercent: aiSeam?.smoothnessPercent ?? null,
          health: h,
        };
      });

      const gate = meetsOverallMedleyGate({
        technicallyValid: probeTechValid,
        deadAirZones: probeDeadAirZones,
        postRenderSeamHealth: postRenderSeamHealthList,
        aiReviewAvailable,
        overallScore: probeReview?.overallScore ?? null,
        transitionSmoothness: probeReview?.transitionSmoothness ?? null,
        worstSeamSmoothness: probeReview?.worstSeamSmoothness ?? null,
        readyToApproveProb: probeReview?.readyToApproveProb ?? null,
        blockingIssues: probeReview?.blockingIssues ?? probeRes.blockingIssues ?? [],
      });

      const unresolvedSeams = postRenderSeamHealthList
        .filter((item) => item.tone === "bad")
        .map((item) => ({
          transitionId: item.transitionId,
          reason:
            item.health.badgeText ??
            item.health.detailText ??
            "Transition remained flagged red after post-render verification",
        }));

      if (gate.canPromote && probeTechValid) {
        const minSqi = postRenderSeamHealthList.length
          ? Math.min(...postRenderSeamHealthList.map((s) => s.health.sqi))
          : 100;
        const snapshot: ScoredProbeSnapshot = {
          probeId,
          plan: arrangementPlan,
          executionReport: committedReport,
          qualityReview: probeReview,
          aiReviewAvailable,
          qualityOutcome: gate.qualityOutcome,
          verificationCoverage: gate.verificationCoverage,
          gatePassed: gate.passed,
          redCount: unresolvedSeams.length,
          overallScore: probeReview?.overallScore ?? minSqi,
          minSqi,
          unresolvedSeams,
        };
        if (isBetterProbe(snapshot, bestProbe)) {
          bestProbe = snapshot;
        }
      }

      if (gate.passed) {
        options.onLog(
          `[seam-repair] Post-render MP3 verification PASSED (${gate.qualityOutcome} / ${gate.verificationCoverage}). Promoting directly to Draft 1.`,
        );
        break;
      }

      // Macro Escalation (max 1 global): alternate track order/journey avoiding weak seams
      budgetUsage.totalCycleWallClockMs = Date.now() - cycleStartMs;
      const canMacroEscalate =
        budgetUsage.macroEscalationsUsed < AUTO_REPAIR_BUDGET.maxMacroEscalations &&
        budgetUsage.fullMedleyProbeRendersGlobal <
          AUTO_REPAIR_BUDGET.maxFullMedleyProbeRendersGlobal &&
        budgetUsage.totalCycleWallClockMs <
          AUTO_REPAIR_BUDGET.maxTotalCycleWallClockMsGlobal &&
        options.requestedAction?.kind !== "reorder_tracks";

      if (!canMacroEscalate) {
        options.onLog(
          `[seam-repair] Gate reasons: ${gate.reasons.join(" | ")}. Promoting best-scoring verified probe.`,
        );
        break;
      }

      for (const bad of unresolvedSeams) {
        const tr = arrangementPlan.transitions.find(
          (item) => item.transitionId === bad.transitionId,
        );
        if (tr?.transitionCandidateId) {
          weakCandidateIds.add(tr.transitionCandidateId);
        }
      }
      if (probeReview) {
        recordWeakCandidatesFromReview(arrangementPlan, probeReview);
      }

      try {
        options.onLog(
          `[seam-repair] Escalating to an alternate track journey to resolve remaining issues (${gate.reasons.slice(0, 2).join("; ")}).`,
        );
        const macroPlanRaw = await requestDistinctComparisonPlan(arrangementPlan);
        const macroPlan: ArrangementPlan = {
          ...macroPlanRaw,
          arrangementVersion: nextInternalArrVer(),
        };
        const macroDesignRes = await readJsonResponse(
          await fetch("/api/session/design-plan", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Idempotency-Key": `${options.sessionId}:internal-arrangement:${macroPlan.arrangementVersion}`,
            },
            body: JSON.stringify({
              sessionId: options.sessionId,
              plan: macroPlan,
              internalRepair: true,
            }),
            signal: options.signal,
          }),
        );
        arrangementPlan =
          macroDesignRes?.plan && Array.isArray(macroDesignRes.plan.transitions)
            ? macroDesignRes.plan
            : macroPlan;
        budgetUsage.macroEscalationsUsed += 1;
      } catch (macroErr: any) {
        if (isAbortLike(macroErr) || options.signal.aborted) throw macroErr;
        options.onLog(
          `[seam-repair] Macro escalation unavailable (${macroErr?.message || macroErr}); keeping best achieved probe.`,
        );
        break;
      }
    }

    if (!bestProbe) {
      throw new Error(
        "Could not render a technically valid draft meeting audio integrity checks (-1.0 dBTP true peak and duration bounds).",
      );
    }

    const autoRepairSummary: CandidateAutoRepairSummary = {
      qualityOutcome: bestProbe.qualityOutcome,
      verificationCoverage: bestProbe.verificationCoverage,
      passesRun: budgetUsage.seamPassesGlobal,
      maxPasses: AUTO_REPAIR_BUDGET.maxSeamPassesGlobal,
      repairedCount: repairedSeamsMap.size,
      repairedSeams: [...repairedSeamsMap.values()],
      unresolvedSeams: bestProbe.unresolvedSeams,
      macroEscalated: budgetUsage.macroEscalationsUsed > 0,
      postRenderVerified: true,
    };

    const promotedRes = await readJsonResponse(
      await fetch("/api/promote-internal-probe", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": `${options.sessionId}:promote-draft-1:${bestProbe.probeId}`,
        },
        body: JSON.stringify({
          sessionId: options.sessionId,
          probeId: bestProbe.probeId,
          promotionIdempotencyKey: `${options.sessionId}:promote-draft-1:${bestProbe.probeId}`,
          qualityOutcome: bestProbe.qualityOutcome,
          verificationCoverage: bestProbe.verificationCoverage,
          autoRepairSummary,
          qualityReview: bestProbe.qualityReview,
        }),
        signal: options.signal,
      }),
    );

    currentCandidate = promotedRes.candidate as RenderCandidate;
    lastVerifiedCandidate = currentCandidate;
    arrangementPlan = bestProbe.plan;
    arrangementHistory = [bestProbe.plan];
    qualityReview = bestProbe.qualityReview;
    if (qualityReview) {
      options.onMetrics(qualityReview);
    }
    const summary =
      bestProbe.qualityOutcome === "verified_clean" &&
      bestProbe.verificationCoverage === "ai_and_pcm"
        ? `Draft 1 passed post-render verification${repairedSeamsMap.size ? ` after polishing ${repairedSeamsMap.size} seam(s) internally` : ""} with all 3 draft slots preserved for your creative choices.`
        : bestProbe.verificationCoverage === "pcm_only"
          ? "Draft 1 passed technical audio integrity checks (AI review was unavailable). Preserved for Candidate Review."
          : `Draft 1 is ready as the best available arrangement after ${budgetUsage.seamPassesGlobal} internal repair pass(es); ${bestProbe.unresolvedSeams.length} seam(s) may benefit from Reorder songs or AI Producer.`;

    await requireAutomaticManualReview(options, summary);
    options.onStage("manual_review_required", null, null);
    await saveRequired({
      stage: "manual_review_required",
      arrangementPlan,
      arrangementHistory,
      executionReport: bestProbe.executionReport,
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
        pendingFollowUpCarryForward?.targetExecutionVersion ??
        Math.max(
          checkpoint.executionReport?.executionVersion ?? 0,
          highestExecutionVersion,
        ) + 1;
      highestExecutionVersion = Math.max(highestExecutionVersion, executionVersion);
      const activeCarryForward = pendingFollowUpCarryForward;
      pendingFollowUpCarryForward = null;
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
          dependencyFingerprints: activeCarryForward?.dependencyFingerprints,
          carriedForwardIds: activeCarryForward?.carriedForwardIds,
          previousAttemptedById: activeCarryForward?.previousAttemptedById,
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
        const rawErrMsg = String(draftBuildError?.message || draftBuildError || "Unknown error");
        const cleanErrMsg =
          rawErrMsg.includes('"code": "invalid_value"') && rawErrMsg.includes("allowedStyles")
            ? "The app updated mid-run — refresh the page and click Generate Draft to retry."
            : rawErrMsg.trim().startsWith("[") && rawErrMsg.includes('"code":')
              ? "Validation mismatch while compiling the next draft — refresh the page and retry."
              : rawErrMsg;
        const summary =
          `Draft ${lastVerifiedCandidate.candidateVersion + 1} could not be completed (${cleanErrMsg}). ` +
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
      (qualityReview.reviewSource !== "openrouter_audio" &&
        qualityReview.reviewSource !== "gemini_decisions_audio" &&
        qualityReview.reviewSource !== "gemini_audio")
    ) {
      // Listening reviews prefer Gemini Decisions (gemini-decision-1) when
      // GEMINI_API_KEY is configured on the server, falling back transparently
      // to OpenRouter (google/gemini-3.1-pro-preview).
      const configuredReviewModel = "gemini-decision-1";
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
        const wholeMixReviewerLabel =
          qualityReview.reviewSource === "gemini_decisions_audio"
            ? "Gemini Decisions"
            : "OpenRouter";
        options.onLog(
          `${wholeMixReviewerLabel} listened to the complete candidate using ${wholeMixResponse.model}${describeAudioReviewDiagnostics(wholeMixResponse.diagnostics)}.`,
        );
        // Gemini Decisions already scores every registered transition clip in
        // parallel during the whole-mix pass. For OpenRouter (or when no seam
        // clips were scored yet), run one small targeted clip follow-up.
        const alreadyScoredSeamsInParallel =
          qualityReview.reviewSource === "gemini_decisions_audio" &&
          Array.isArray(wholeMixResponse.diagnostics?.seamScores) &&
          wholeMixResponse.diagnostics.seamScores.length > 0;
        if (
          !alreadyScoredSeamsInParallel &&
          !qualityReview.approved &&
          qualityReview.corrections.length
        ) {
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
          const targetedReviewerLabel =
            targetedReview.reviewSource === "gemini_decisions_audio"
              ? "Gemini Decisions"
              : "OpenRouter";
          options.onLog(
            `${targetedReviewerLabel} listened to the flagged transition clip(s) using ${targetedResponse.model}${describeAudioReviewDiagnostics(targetedResponse.diagnostics)}.`,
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
              `Draft ${currentCandidate.candidateVersion} passed local technical verification, but the audio reviewer could not complete its review. Building Draft ${currentCandidate.candidateVersion + 1} so Candidate Review still offers a real comparison.`,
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
            ? "The audio reviewer could not complete the audio review. Both technically valid drafts were preserved for Candidate Review; neither was approved automatically."
            : "The audio reviewer could not complete the audio review. The technically valid candidate was preserved for manual review; it was not approved automatically.";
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
    recordWeakCandidatesFromReview(arrangementPlan, qualityReview);

    if (handledFollowUpAction) {
      const summary =
        `Draft ${currentCandidate.candidateVersion} was rendered from your requested adjustment and added to Candidate Review; no final MP3 was created automatically.`;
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

        arrangementPlan = (
          await activateDistinctComparisonPlan(
            alternativePlan,
            currentCandidate,
          )
        ).plan;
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
    // Reserve the final draft slot (e.g. Draft 3 of 3) for a genuinely distinct
    // alternative musical journey whenever earlier drafts only ran targeted
    // seam corrections on the same arrangement. This guarantees Candidate Review
    // always offers real alternatives (avoiding weak seams heard on Draft 1/2)
    // instead of 3 near-identical micro-tweaks.
    const baselineJourney = arrangementHistory[0] ?? arrangementPlan;
    const hasMateriallyDistinctAlternative = arrangementHistory.some(
      (prev) => isMaterialComparisonPlan(baselineJourney, prev),
    );
    const shouldReserveFinalSlotForDistinctOption =
      !hasMateriallyDistinctAlternative &&
      currentCandidate.candidateVersion >= MAX_COMPLETE_CANDIDATES - 1 &&
      currentCandidate.candidateVersion < MAX_COMPLETE_CANDIDATES;

    if (shouldReserveFinalSlotForDistinctOption) {
      try {
        options.onLog(
          `Draft ${currentCandidate.candidateVersion} already applied a targeted seam fix; reserving Draft ${currentCandidate.candidateVersion + 1} for a materially distinct alternative journey that avoids earlier weak seams.`,
        );
        const alternativePlan = await requestDistinctComparisonPlan(arrangementPlan);
        arrangementPlan = (
          await activateDistinctComparisonPlan(
            alternativePlan,
            currentCandidate,
          )
        ).plan;
        qualityReview = null;
        productionRepairErrors = [];
        continue;
      } catch (comparisonError: any) {
        if (isAbortLike(comparisonError) || options.signal.aborted) {
          throw comparisonError;
        }
        options.onLog(
          `Could not build a distinct alternative journey for Draft ${currentCandidate.candidateVersion + 1} (${comparisonError?.message || comparisonError}); falling back to targeted seam refinement.`,
        );
      }
    }

    if (
      correctionCount >= MAX_CORRECTION_RETRIES ||
      currentCandidate.candidateVersion >= MAX_COMPLETE_CANDIDATES
    ) {
      if (currentCandidate.candidateVersion < targetDraftCount) {
        try {
          options.onLog(
            `Correction limit reached on Draft ${currentCandidate.candidateVersion}. Building distinct Draft ${currentCandidate.candidateVersion + 1} so Candidate Review offers real alternatives.`,
          );
          const alternativePlan = await requestDistinctComparisonPlan(arrangementPlan);
          arrangementPlan = (
            await activateDistinctComparisonPlan(
              alternativePlan,
              currentCandidate,
            )
          ).plan;
          qualityReview = null;
          productionRepairErrors = [];
          continue;
        } catch (comparisonError: any) {
          if (isAbortLike(comparisonError) || options.signal.aborted) {
            throw comparisonError;
          }
          options.onLog(
            `Distinct Draft ${currentCandidate.candidateVersion + 1} could not be prepared: ${comparisonError?.message || comparisonError}`,
          );
        }
      }
      const summary =
        currentCandidate.candidateVersion >= MAX_COMPLETE_CANDIDATES
          ? `Reached the ${MAX_COMPLETE_CANDIDATES}-draft limit. All technically valid drafts were preserved for manual review; nothing was finalized.`
          : `Automatic correction limit reached after ${MAX_CORRECTION_RETRIES} correction cycle(s). ` +
            "All technically valid drafts were preserved for manual review; nothing was finalized.";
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
      { design: options.design, context: arrangementContext },
    );
    if (!correctedPlan) {
      if (currentCandidate.candidateVersion < targetDraftCount) {
        try {
          options.onLog(
            `Draft ${currentCandidate.candidateVersion} had no single preset tweak, so building a materially distinct Draft ${currentCandidate.candidateVersion + 1} for side-by-side comparison.`,
          );
          const alternativePlan = await requestDistinctComparisonPlan(arrangementPlan);
          arrangementPlan = (
            await activateDistinctComparisonPlan(
              alternativePlan,
              currentCandidate,
            )
          ).plan;
          qualityReview = null;
          productionRepairErrors = [];
          continue;
        } catch (comparisonError: any) {
          if (isAbortLike(comparisonError) || options.signal.aborted) {
            throw comparisonError;
          }
          options.onLog(
            `Distinct Draft ${currentCandidate.candidateVersion + 1} could not be prepared: ${comparisonError?.message || comparisonError}`,
          );
        }
      }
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
    const correctedDesignRes = await readJsonResponse(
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
    if (correctedDesignRes?.plan && Array.isArray(correctedDesignRes.plan.transitions)) {
      arrangementPlan = correctedDesignRes.plan;
    }
    correctionCount++;
    arrangementHistory = [...arrangementHistory, arrangementPlan].slice(
      0,
      MAX_COMPLETE_CANDIDATES,
    );
    options.onLog(
      `Correction cycle ${correctionCount}/${MAX_CORRECTION_RETRIES}`,
    );
    await saveRequired({
      stage: "correction",
      correctionCount,
      arrangementPlan,
      arrangementHistory,
      currentCandidate: null,
    });
    currentCandidate = null;
  }

  throw new Error(
    "Automatic workflow reached an invalid state before Candidate Review. No final MP3 was created.",
  );
}
