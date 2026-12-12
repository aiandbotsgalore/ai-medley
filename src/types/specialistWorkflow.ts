import { z } from "zod";
import {
  MEDLEY_PREFERENCE_MODEL_VERSION,
  MedleyPreferenceTagSchema,
} from "./medleyPreferences";

export const SPECIALIST_MODELS = {
  // Legacy role roster. Automatic v4 text decisions go through the configured
  // text provider; its audio listening review always goes through OpenRouter
  // (see AUTOMATIC_OPENROUTER_MODELS). v4 has no provider-backed production role.
  context: "gemini-3.1-pro-preview",
  arrangement: "gemini-3.1-pro-preview",
  production: "gemini-3.8-flash",
} as const;

export type SpecialistRole = keyof typeof SPECIALIST_MODELS;

export const SPECIALIST_FALLBACKS: Record<SpecialistRole, string[]> = {
  context: [SPECIALIST_MODELS.context],
  // Do not silently substitute Flash for an arrangement decision. If Pro is
  // unavailable, v4 records the failed attempt and falls back to the local
  // deterministic arrangement compiler instead.
  arrangement: [SPECIALIST_MODELS.arrangement],
  // v4 has no provider-backed production role.
  production: [],
};

export const WORKFLOW_STAGES = [
  "local_analysis",
  "context_brief",
  "arrangement",
  "production",
  "seam_repair",
  "review_candidate",
  "quality_review",
  "candidate_options",
  "correction",
  "manual_review_required",
  "final_render",
  "completed",
] as const;

export type SpecialistStage = (typeof WORKFLOW_STAGES)[number];

export const MAX_CORRECTION_RETRIES = 2;
export const MAX_COMPLETE_CANDIDATES = 3;
export const PROVIDER_REQUEST_TIMEOUT_MS = 120_000;
export const MAX_PROVIDER_REQUEST_BYTES = 100 * 1024;
export const MAX_PROVIDER_ESTIMATED_TOKENS = 24_000;
export const PROVIDER_REGRESSION_TARGET_TOKENS = 16_000;
// OpenRouter otherwise treats an omitted output limit as the model maximum.
// Gemini 3.1 Pro exposes a 65,536-token maximum, which can make OpenRouter
// reject a small arrangement before inference when the key cannot reserve the
// full theoretical response. Structured medley artifacts fit comfortably
// within this explicit ceiling.
export const OPENROUTER_MAX_OUTPUT_TOKENS = 8_192;

const Id = z.string().trim().min(1).max(200);
const ShortText = z.string().trim().max(2_000);
const WarningList = z.array(z.string().trim().min(1).max(1_000)).max(50);
const Score100 = z.number().min(0).max(100);
const Confidence = z.number().min(0).max(1);

export const TransitionStyleSchema = z.enum([
  "smooth_blend",
  "beat_aligned",
  "energy_ramp",
  "harmonic_blend",
  "dramatic_cut",
  "reset_moment",
  "baton_pass",
  "pivot_note",
  "ghost_room",
  "tape_brake",
  "mashup_layer",
]);

// Reviewers select a bounded local preset, never an arbitrary millisecond
// offset. The execution compiler resolves these names against the locked
// transition's explicit permissions.
export const CorrectionPresetSchema = z.enum([
  "shorter_crossfade",
  "longer_crossfade",
  "trim_dead_air",
  "level_match_seam",
  "switch_section_pair",
  "smooth_blend",
  "beat_aligned",
  "energy_ramp",
  "harmonic_blend",
  "dramatic_cut",
  "reset_moment",
  "baton_pass",
  "pivot_note",
  "ghost_room",
  "tape_brake",
  "mashup_layer",
]);

export const DeadAirZoneSchema = z.strictObject({
  startSec: z.number().nonnegative(),
  endSec: z.number().nonnegative(),
  durationSec: z.number().nonnegative(),
});

export const SeamDecisionScoreSchema = z.strictObject({
  transitionId: Id,
  transitionNumber: z.number().int().positive(),
  smoothnessPercent: Score100,
  vocalClashProb: Confidence,
  deadAirProb: Confidence,
  loudnessJumpProb: Confidence,
  rhythmClashProb: Confidence,
  chosenPreset: z.string().trim().min(1).max(100).nullable(),
  chosenPresetConfidence: Confidence.nullable(),
});

export const ArrangementTransitionSchema = z.strictObject({
  transitionId: Id,
  transitionCandidateId: Id.optional(),
  fromTrackId: Id,
  fromSectionId: Id,
  toTrackId: Id,
  toSectionId: Id,
  fromExitSec: z.number().nonnegative(),
  toEntrySec: z.number().nonnegative(),
  duration: z.number().positive().max(30),
  style: TransitionStyleSchema,
  beatAlign: z.boolean(),
  executionPermissions: z
    .strictObject({
      styleMutable: z.boolean().optional(),
      allowedStyles: z.array(TransitionStyleSchema).max(12).optional(),
      durationMutable: z.boolean().optional(),
      minDuration: z.number().positive().max(30).optional(),
      maxDuration: z.number().positive().max(30).optional(),
      beatAlignMutable: z.boolean().optional(),
    })
    .optional(),
  notes: ShortText.default(""),
});

export const TransitionExecutionRequestSchema = z.strictObject({
  transitionId: Id,
  fromTrackId: Id,
  fromSectionId: Id,
  toTrackId: Id,
  toSectionId: Id,
  style: TransitionStyleSchema,
  duration: z.number().positive().max(30),
  beatAlign: z.boolean(),
  notes: ShortText.optional(),
});

export const ProjectBriefSchema = z.strictObject({
  schemaVersion: z.literal(1),
  projectId: Id,
  targetDurationSec: z.number().positive(),
  trackSummaries: z
    .array(
      z.strictObject({
        trackId: Id,
        factId: Id.optional(),
        filename: z.string().trim().min(1).max(500),
        durationSec: z.number().positive(),
        tempoEstimate: z.number().positive().nullable(),
        keyEstimate: z.string().trim().max(80).nullable(),
        confidence: Confidence,
        recommendedSectionIds: z.array(Id).max(12),
        warnings: WarningList,
      }),
    )
    .min(2)
    .max(100),
  recommendedOrderIds: z.array(Id).min(2).max(100),
  constraints: z.array(ShortText).max(30),
  warnings: WarningList,
  summary: ShortText,
});

export const ArrangementPlanSchema = z.strictObject({
  schemaVersion: z.literal(1),
  arrangementVersion: z.number().int().positive(),
  projectId: Id,
  strategy: ShortText,
  orderedTrackIds: z.array(Id).min(2).max(100),
  transitions: z.array(ArrangementTransitionSchema).min(1).max(99),
  confidence: Confidence,
  warnings: WarningList,
  callbackFinale: z.boolean().optional(),
});

export const AttemptedTransitionSchema = ArrangementTransitionSchema.extend({
  success: z.boolean(),
  actualFromExitSec: z.number().nonnegative().nullable(),
  actualToEntrySec: z.number().nonnegative().nullable(),
  previewPath: z.string().trim().max(1_000).nullable(),
  error: z.string().trim().max(2_000).nullable(),
});

export const ResolvedTransitionSchema = ArrangementTransitionSchema.extend({
  actualFromExitSec: z.number().nonnegative(),
  actualToEntrySec: z.number().nonnegative(),
  durationUsed: z.number().positive().max(30),
  outputPath: z.string().trim().max(1_000).nullable(),
  executionVersion: z.number().int().positive(),
  // Optional so candidates rendered before level matching remain readable.
  renderPolicyVersion: z.number().int().positive().optional(),
  fromGainDb: z.number().min(-24).max(0).optional(),
  toGainDb: z.number().min(-24).max(0).optional(),
});

export const TransitionPreviewQualitySchema = z.strictObject({
  policyVersion: z.literal(1),
  analysisVersion: z.literal("transition-preview-quality-v1"),
  technicallyValid: z.boolean(),
  hardFailures: WarningList,
  warnings: WarningList,
  sampleRateHz: z.literal(48_000),
  channels: z.literal(2),
  peakDbfs: z.number().min(-240).max(24).nullable(),
  clippingRatio: z.number().min(0).max(1),
  silenceRatio: z.number().min(0).max(1),
  longestSilenceSec: z.number().nonnegative().max(30),
  seamEnergyDip: z.number().min(0).max(1),
  loudnessJumpDb: z.number().nonnegative().max(120).nullable(),
  signedLoudnessDeltaDb: z.number().min(-120).max(120).nullable().optional(),
  spectralShock: z.number().min(0).max(1),
  rhythmDiscontinuity: z.number().min(0).max(1).nullable(),
  vocalCollisionRisk: z.number().min(0).max(1).nullable(),
  vocalCollisionConfidence: z.number().min(0).max(1),
  plannedTimingDeltaSec: z.number().nonnegative().max(120),
  measuredAt: z.string().datetime(),
});

export const TransitionPreviewArtifactSchema = z.strictObject({
  schemaVersion: z.literal(1),
  transitionId: Id,
  fromTrackId: Id,
  fromSectionId: Id,
  toTrackId: Id,
  toSectionId: Id,
  planHash: z.string().regex(/^[a-f0-9]{64}$/),
  outputPath: z.string().trim().min(1).max(1_000),
  sizeBytes: z.number().int().positive(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  durationSec: z.number().positive().max(30.5),
  actualFromExitSec: z.number().nonnegative(),
  actualToEntrySec: z.number().nonnegative(),
  durationUsed: z.number().positive().max(30),
  renderPolicyVersion: z.number().int().positive().optional(),
  fromGainDb: z.number().min(-24).max(0).optional(),
  toGainDb: z.number().min(-24).max(0).optional(),
  correctionPolicyVersion: z.number().int().positive(),
  correctionPreset: CorrectionPresetSchema.nullable(),
  quality: TransitionPreviewQualitySchema,
  verifiedAt: z.string().datetime(),
});

export const ExecutionReportSchema = z.strictObject({
  schemaVersion: z.literal(1),
  executionVersion: z.number().int().positive(),
  arrangementVersion: z.number().int().positive(),
  attemptedTransitions: z.array(AttemptedTransitionSchema).min(1).max(99),
  technicalWarnings: WarningList,
  unresolvedFailures: WarningList,
  completedAt: z.string().datetime(),
});

export const QualityReviewSchema = z.strictObject({
  schemaVersion: z.literal(1),
  // Historical text/metric-only reviews remain readable. Automatic v4 only
  // treats an actual audio review as eligible to approve a new candidate.
  reviewSource: z
    .enum([
      "legacy_metadata",
      "gemini_audio",
      "openrouter_audio",
      "gemini_decisions_audio",
    ])
    .optional(),
  reviewModel: z.string().trim().min(1).max(300).optional(),
  candidateId: Id,
  candidateVersion: z.number().int().positive(),
  arrangementVersion: z.number().int().positive(),
  approved: z.boolean(),
  emotionalArc: Score100,
  transitionSmoothness: Score100,
  performerIdentity: Score100,
  overallScore: Score100,
  blockingIssues: WarningList,
  corrections: z
    .array(
      z.strictObject({
        transitionId: Id,
        issue: ShortText,
        requestedChange: ShortText,
        correctionPreset: CorrectionPresetSchema.optional(),
      }),
    )
    .max(20),
  warnings: WarningList,
  seamScores: z.array(SeamDecisionScoreSchema).max(32).optional(),
  readyToApproveProb: Confidence.optional(),
  worstSeamSmoothness: Score100.optional(),
  reviewedAt: z.string().datetime(),
});

export const DraftQualityOutcomeSchema = z.enum([
  "verified_clean",
  "best_available",
]);

export const DraftVerificationCoverageSchema = z.enum([
  "ai_and_pcm",
  "pcm_only",
]);

export const CandidateAutoRepairSummarySchema = z.strictObject({
  qualityOutcome: DraftQualityOutcomeSchema,
  verificationCoverage: DraftVerificationCoverageSchema,
  passesRun: z.number().int().min(0).max(20),
  maxPasses: z.number().int().min(1).max(20),
  repairedCount: z.number().int().min(0).max(99),
  repairedSeams: z
    .array(
      z.strictObject({
        transitionId: Id,
        strategyApplied: ShortText,
        sqiBefore: z.number().min(0).max(100).optional(),
        sqiAfter: z.number().min(0).max(100).optional(),
      }),
    )
    .max(99),
  unresolvedSeams: z
    .array(
      z.strictObject({
        transitionId: Id,
        reason: ShortText,
      }),
    )
    .max(99),
  macroEscalated: z.boolean(),
  postRenderVerified: z.boolean(),
});

export type CandidateAutoRepairSummary = z.infer<
  typeof CandidateAutoRepairSummarySchema
>;

export const RenderCandidateSchema = z.strictObject({
  candidateId: Id,
  candidateVersion: z.number().int().positive(),
  parentCandidateId: Id.nullable(),
  arrangementVersion: z.number().int().positive(),
  executionVersion: z.number().int().positive(),
  // Optional only for backward-compatible reads of historical manifests.
  // Newly rendered Automatic candidates always record this hash.
  planHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  resolvedTransitions: z.array(ResolvedTransitionSchema).max(99).optional(),
  outputPath: z.string().trim().min(1).max(1_000),
  debugPaths: z.array(z.string().trim().min(1).max(1_000)).max(10),
  previewPaths: z.array(z.string().trim().min(1).max(1_000)).max(100),
  // Historical candidates remain readable without rich preview evidence.
  // Newly rendered Automatic candidates register one immutable artifact per
  // resolved transition.
  transitionPreviews: z.array(TransitionPreviewArtifactSchema).max(99).optional(),
  sizeBytes: z.number().int().positive(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  durationSec: z.number().positive(),
  technicallyValid: z.boolean(),
  metrics: z.strictObject({
    emotionalArc: Score100.optional(),
    transitionSmoothness: Score100.optional(),
    performerIdentity: Score100.optional(),
    overallScore: Score100.optional(),
  }),
  reviewStatus: z.enum(["pending", "approved", "changes_requested"]),
  warnings: WarningList,
  deadAirZones: z.array(DeadAirZoneSchema).max(20).optional(),
  qualityOutcome: DraftQualityOutcomeSchema.optional(),
  verificationCoverage: DraftVerificationCoverageSchema.optional(),
  autoRepairSummary: CandidateAutoRepairSummarySchema.optional(),
  createdAt: z.string().datetime(),
});

export const CandidateTechnicalEvaluationSchema = z.strictObject({
  candidateId: Id,
  candidateVersion: z.number().int().positive(),
  technicallyValid: z.boolean(),
  blockingIssues: WarningList,
  warnings: WarningList,
  policyVersion: z.literal(1),
  evaluatedAt: z.string().datetime(),
});

export const CandidateHumanReviewSchema = z.strictObject({
  candidateId: Id,
  decision: z.enum(["approved", "changes_requested"]),
  notes: WarningList,
  preferenceModelVersion: z
    .literal(MEDLEY_PREFERENCE_MODEL_VERSION)
    .optional(),
  preferenceTags: z.array(MedleyPreferenceTagSchema).max(9).optional(),
  reviewedAt: z.string().datetime(),
});

export const CandidateManifestSchema = z.strictObject({
  schemaVersion: z.literal(1),
  sessionId: Id,
  workflowMode: z.enum(["automatic", "legacy"]).optional(),
  selectedCandidateId: Id.nullable(),
  finalizedCandidateId: Id.nullable(),
  finalOutputPath: z.string().trim().max(1_000).nullable(),
  candidates: z.array(RenderCandidateSchema).max(MAX_COMPLETE_CANDIDATES),
  // Evidence is append-only. The derived candidate fields are kept for fast
  // UI display, but never replace an earlier technical or musical decision.
  technicalEvaluations: z.array(CandidateTechnicalEvaluationSchema).max(500).default([]),
  musicalReviews: z.array(QualityReviewSchema).max(500).default([]),
  humanReviews: z.array(CandidateHumanReviewSchema).max(500).default([]),
  updatedAt: z.string().datetime(),
});

export const SpecialistHandoffSchema = z.strictObject({
  schemaVersion: z.literal(1),
  sessionId: Id,
  stage: z.enum(WORKFLOW_STAGES),
  sourceRole: z.enum(["context", "arrangement", "production"]).nullable(),
  targetRole: z.enum(["context", "arrangement", "production"]),
  payloadType: z.enum([
    "project_brief",
    "arrangement_plan",
    "execution_report",
    "render_candidate",
    "quality_review",
  ]),
  repairAttempt: z.number().int().min(0).max(1),
  correctionCount: z.number().int().min(0).max(MAX_CORRECTION_RETRIES),
  warnings: WarningList,
});

export const AutomaticWorkflowCheckpointSchema = z.strictObject({
  schemaVersion: z.literal(3),
  // Checkpoint schema versions and workflow versions are intentionally
  // independent. Missing means historical v3 behavior, never an implicit v4.
  workflowVersion: z.union([z.literal(3), z.literal(4)]).optional(),
  sessionId: Id,
  workflowMode: z.literal("automatic"),
  automaticStrategy: z.enum(["all-selected", "ai-best-mix"]).optional(),
  stage: z.enum(WORKFLOW_STAGES),
  activeRole: z.enum(["context", "arrangement", "production"]).nullable(),
  activeModel: z.string().trim().min(1).max(300).nullable(),
  activeRequestSequence: z.number().int().nonnegative(),
  attemptedModels: z.array(z.string().trim().min(1).max(300)).max(20),
  repairCount: z.number().int().nonnegative(),
  correctionCount: z.number().int().min(0).max(MAX_CORRECTION_RETRIES),
  selectedTrackIds: z.array(Id).min(2).max(25).optional(),
  projectBrief: ProjectBriefSchema.nullable(),
  arrangementPlan: ArrangementPlanSchema.nullable(),
  arrangementHistory: z.array(ArrangementPlanSchema).max(MAX_COMPLETE_CANDIDATES).optional(),
  executionReport: ExecutionReportSchema.nullable(),
  currentCandidate: RenderCandidateSchema.nullable(),
  qualityReview: QualityReviewSchema.nullable(),
  resumeBinding: z
    .strictObject({
      version: z.literal(1),
      sourceFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
      designFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .optional(),
  savedAt: z.string().datetime(),
});

export type ProjectBrief = z.infer<typeof ProjectBriefSchema>;
export type ArrangementPlan = z.infer<typeof ArrangementPlanSchema>;
export type ExecutionReport = z.infer<typeof ExecutionReportSchema>;
export type QualityReview = z.infer<typeof QualityReviewSchema>;
export type RenderCandidate = z.infer<typeof RenderCandidateSchema>;
export type ResolvedTransition = z.infer<typeof ResolvedTransitionSchema>;
export type TransitionPreviewQuality = z.infer<
  typeof TransitionPreviewQualitySchema
>;
export type TransitionPreviewArtifact = z.infer<
  typeof TransitionPreviewArtifactSchema
>;
export type TransitionExecutionRequest = z.infer<
  typeof TransitionExecutionRequestSchema
>;
export type CandidateHumanReview = z.infer<
  typeof CandidateHumanReviewSchema
>;
export type CandidateManifest = z.infer<typeof CandidateManifestSchema>;
export type SpecialistHandoff = z.infer<typeof SpecialistHandoffSchema>;
export type AutomaticWorkflowCheckpoint = z.infer<
  typeof AutomaticWorkflowCheckpointSchema
>;

export type SpecialistContext = {
  trackIds: Set<string>;
  /** Song the user chose to start the medley with, when they chose one. */
  openingTrackId?: string;
  sectionsById: Map<
    string,
    { trackId: string; startSec: number; endSec: number }
  >;
  durationsByTrackId: Map<string, number>;
  targetDurationSec?: number;
  factsByTrackId?: Map<
    string,
    {
      trackId: string;
      filename: string;
      durationSec: number;
      tempoEstimate: number | null;
      keyEstimate: string | null;
      confidence: number;
    }
  >;
  transitionCandidatesById?: Map<
    string,
    {
      fromTrackId: string;
      fromSectionId: string;
      toTrackId: string;
      toSectionId: string;
      fromExitSec: number;
      toEntrySec: number;
    }
  >;
};

function authorityHash(parts: Array<string | number | null>) {
  const input = JSON.stringify(parts);
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(input)) {
    hash ^= BigInt(byte);
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return hash.toString(16).padStart(16, "0");
}

export function createTrackFactAuthority(input: {
  trackId: string;
  filename: string;
  durationSec: number;
  tempoEstimate: number | null;
  keyEstimate: string | null;
  confidence: number;
}) {
  return `track-fact-v1-${authorityHash([
    input.trackId,
    input.filename,
    input.durationSec,
    input.tempoEstimate,
    input.keyEstimate,
    input.confidence,
  ])}`;
}

export function createTransitionCandidateAuthority(input: {
  fromTrackId: string;
  fromSectionId: string;
  toTrackId: string;
  toSectionId: string;
  fromExitSec: number;
  toEntrySec: number;
}) {
  return `transition-candidate-v1-${authorityHash([
    input.fromTrackId,
    input.fromSectionId,
    input.toTrackId,
    input.toSectionId,
    input.fromExitSec,
    input.toEntrySec,
  ])}`;
}

export function bindLegacyProjectBriefAuthority(
  brief: ProjectBrief,
  context: SpecialistContext,
): ProjectBrief {
  return {
    ...brief,
    trackSummaries: brief.trackSummaries.map((track) => {
      if (track.factId) return track;
      const authority = context.factsByTrackId?.get(track.trackId);
      return authority
        ? { ...track, factId: createTrackFactAuthority(authority) }
        : track;
    }),
  };
}

function authoritativeTransitionFields(candidate: {
  fromTrackId: string;
  fromSectionId: string;
  toTrackId: string;
  toSectionId: string;
  fromExitSec: number;
  toEntrySec: number;
}) {
  return {
    fromTrackId: candidate.fromTrackId,
    fromSectionId: candidate.fromSectionId,
    toTrackId: candidate.toTrackId,
    toSectionId: candidate.toSectionId,
    fromExitSec: candidate.fromExitSec,
    toEntrySec: candidate.toEntrySec,
  };
}

export function bindLegacyArrangementAuthority(
  plan: ArrangementPlan,
  context: SpecialistContext,
): ArrangementPlan {
  if (!context.transitionCandidatesById) return plan;
  return {
    ...plan,
    transitions: plan.transitions.map((transition) => {
      // A current candidate ID is the model's only authority over timing. The
      // locally measured candidate owns every identity and timestamp field so
      // an otherwise good choice cannot be rejected just because the model
      // echoed one number imprecisely or mutated an internally locked field.
      if (transition.transitionCandidateId) {
        const candidate = context.transitionCandidatesById.get(
          transition.transitionCandidateId,
        );
        return candidate
          ? {
              ...transition,
              ...authoritativeTransitionFields(candidate),
              transitionCandidateId: transition.transitionCandidateId,
            }
          : transition;
      }
      const matches = [...context.transitionCandidatesById.entries()].filter(
        ([, candidate]) =>
          candidate.fromTrackId === transition.fromTrackId &&
          candidate.fromSectionId === transition.fromSectionId &&
          candidate.toTrackId === transition.toTrackId &&
          candidate.toSectionId === transition.toSectionId &&
          Math.abs(candidate.fromExitSec - transition.fromExitSec) <= 0.001 &&
          Math.abs(candidate.toEntrySec - transition.toEntrySec) <= 0.001,
      );
      return matches.length === 1
        ? {
            ...transition,
            ...authoritativeTransitionFields(matches[0][1]),
            transitionCandidateId: matches[0][0],
          }
        : transition;
    }),
  };
}

export function validateProjectBriefContext(
  brief: ProjectBrief,
  context: SpecialistContext,
): string[] {
  const errors: string[] = [];
  const summaryIds = new Set(
    brief.trackSummaries.map((track) => track.trackId),
  );
  if (summaryIds.size !== brief.trackSummaries.length) {
    errors.push("trackSummaries: Duplicate tracks are not allowed");
  }
  if (
    context.targetDurationSec !== undefined &&
    Math.abs(brief.targetDurationSec - context.targetDurationSec) > 0.001
  ) {
    errors.push("targetDurationSec: Does not match authoritative session facts");
  }
  for (const [index, track] of brief.trackSummaries.entries()) {
    if (!context.trackIds.has(track.trackId)) {
      errors.push(`trackSummaries[${index}].trackId: Unknown track`);
    }
    const authority = context.factsByTrackId?.get(track.trackId);
    if (authority) {
      const expectedFactId = createTrackFactAuthority(authority);
      if (track.factId !== expectedFactId) {
        errors.push(
          `trackSummaries[${index}].factId: Does not match authoritative facts`,
        );
      }
      for (const field of [
        "filename",
        "durationSec",
        "tempoEstimate",
        "keyEstimate",
        "confidence",
      ] as const) {
        const reported = track[field];
        const expected = authority[field];
        const equal =
          typeof reported === "number" && typeof expected === "number"
            ? Math.abs(reported - expected) <= 0.001
            : reported === expected;
        if (!equal) {
          errors.push(
            `trackSummaries[${index}].${field}: Does not match authoritative facts`,
          );
        }
      }
    }
    for (const sectionId of track.recommendedSectionIds) {
      const section = context.sectionsById.get(sectionId);
      if (!section || section.trackId !== track.trackId) {
        errors.push(
          `trackSummaries[${index}].recommendedSectionIds: Unknown section ${sectionId}`,
        );
      }
    }
  }
  for (const [index, trackId] of brief.recommendedOrderIds.entries()) {
    if (!summaryIds.has(trackId)) {
      errors.push(
        `recommendedOrderIds[${index}]: Track is missing from trackSummaries`,
      );
    }
  }
  const orderedIds = new Set(brief.recommendedOrderIds);
  if (orderedIds.size !== brief.recommendedOrderIds.length) {
    errors.push("recommendedOrderIds: Duplicate tracks are not allowed");
  }
  for (const trackId of summaryIds) {
    if (!orderedIds.has(trackId)) {
      errors.push(`recommendedOrderIds: Missing summarized track ${trackId}`);
    }
  }
  for (const trackId of context.trackIds) {
    if (!summaryIds.has(trackId)) {
      errors.push(`trackSummaries: Missing authoritative track ${trackId}`);
    }
  }
  return errors;
}

export function formatValidationIssues(error: z.ZodError): string[] {
  return error.issues.map((issue) => {
    const path = issue.path.length ? issue.path.join(".") : "root";
    return `${path}: ${issue.message}`;
  });
}

/**
 * Computes a fair closing-track tail budget so the last song isn't artificially
 * chopped to 30s in an 8–12 minute multi-track medley where earlier songs get
 * 2+ minutes. Preserves the classic 30s tail for 2-track or short (<3 min) mixes.
 */
export function computeProportionalFinalTailSec(
  trackCount: number,
  referenceDurationSec?: number,
): number {
  if (
    trackCount < 3 ||
    referenceDurationSec === undefined ||
    !Number.isFinite(referenceDurationSec) ||
    referenceDurationSec < 180
  ) {
    return 30;
  }
  const fairShare = referenceDurationSec / trackCount;
  if (fairShare < 90) {
    return 30;
  }
  return Math.max(30, Math.min(115, Math.round(fairShare * 0.75)));
}

/**
 * Track Share Fairness Rule for 3+ song medleys (>= 3 min):
 * - Prevents any single song from hogging half the medley while starving others.
 * - Prevents any song (opening, middle, OR closing) from getting squeezed into
 *   a tiny sliver (e.g., 14s while another song gets 5:36).
 */
export function computeTrackShareBounds(
  trackCount: number,
  targetDurationSec: number,
): {
  maxTrackShare: number;
  maxSegmentSec: number;
  minSegmentSec: number;
  maxSpreadRatio: number;
} | null {
  if (
    trackCount < 3 ||
    !Number.isFinite(targetDurationSec) ||
    targetDurationSec <= 0
  ) {
    return null;
  }
  if (targetDurationSec < 180) {
    return {
      maxTrackShare: 0.8,
      maxSegmentSec: targetDurationSec * 0.8,
      minSegmentSec: 0,
      maxSpreadRatio: Infinity,
    };
  }
  const fairShare = targetDurationSec / trackCount;
  const maxTrackShare =
    trackCount === 3
      ? 0.52
      : trackCount <= 6
        ? Math.max(0.42, Math.min(0.48, Number((1.85 / trackCount).toFixed(2))))
        : 0.6;
  const minSegmentSec = Math.round(
    Math.min(35, Math.max(16, fairShare * 0.32)),
  );
  return {
    maxTrackShare,
    maxSegmentSec: targetDurationSec * maxTrackShare,
    minSegmentSec,
    maxSpreadRatio: trackCount <= 6 ? 4.0 : Infinity,
  };
}

/**
 * Flexible target-duration window (±20%, minimum 10s, capped at ±3 min) so
 * musical flow and smooth transitions win over hitting an exact stopwatch mark.
 */
export function computeTargetDurationToleranceSec(targetDurationSec: number): number {
  if (!Number.isFinite(targetDurationSec) || targetDurationSec <= 0) return 10;
  return Math.max(10, Math.min(180, targetDurationSec * 0.2));
}

/** Mirrors the deterministic render timeline: selected sections plus a proportional closing tail. */
export function estimateArrangementDurationSec(
  plan: ArrangementPlan,
  context: SpecialistContext,
  finalTailSec?: number,
): number | null {
  if (!plan.transitions.length) return null;
  const effectiveFinalTailSec =
    finalTailSec ??
    computeProportionalFinalTailSec(
      plan.orderedTrackIds.length,
      context.targetDurationSec,
    );
  let duration = 0;
  for (const [index, transition] of plan.transitions.entries()) {
    if (index === 0) duration += transition.fromExitSec;
    const nextTransition = plan.transitions[index + 1];
    if (nextTransition) {
      duration += nextTransition.fromExitSec - transition.toEntrySec;
    } else {
      const trackDuration = context.durationsByTrackId.get(transition.toTrackId);
      const finalEnd =
        trackDuration === undefined
          ? transition.toEntrySec + effectiveFinalTailSec
          : Math.min(trackDuration, transition.toEntrySec + effectiveFinalTailSec);
      duration += finalEnd - transition.toEntrySec;
    }
    duration -= transition.duration;
  }
  return Number.isFinite(duration) && duration > 0 ? duration : null;
}

export function validateArrangementContext(
  plan: ArrangementPlan,
  context: SpecialistContext,
): string[] {
  const errors: string[] = [];
  const ordered = new Set(plan.orderedTrackIds);
  const transitionIds = new Set(
    plan.transitions.map((transition) => transition.transitionId),
  );
  if (transitionIds.size !== plan.transitions.length) {
    errors.push("transitions: Duplicate transition IDs are not allowed");
  }
  for (const [index, trackId] of plan.orderedTrackIds.entries()) {
    if (!context.trackIds.has(trackId))
      errors.push(`orderedTrackIds[${index}]: Unknown track`);
  }
  if (ordered.size !== plan.orderedTrackIds.length) {
    errors.push("orderedTrackIds: Duplicate tracks are not allowed");
  }
  if (
    context.openingTrackId &&
    plan.orderedTrackIds[0] !== context.openingTrackId
  ) {
    errors.push(
      "orderedTrackIds[0]: The medley must start with the song the user chose",
    );
  }
  if (plan.transitions.length !== plan.orderedTrackIds.length - 1) {
    errors.push(
      "transitions: Must contain exactly one transition between each ordered track",
    );
  }
  for (const [index, transition] of plan.transitions.entries()) {
    const prefix = `transitions[${index}]`;
    if (context.transitionCandidatesById) {
      const candidate = transition.transitionCandidateId
        ? context.transitionCandidatesById.get(transition.transitionCandidateId)
        : undefined;
      if (!candidate) {
        errors.push(
          `${prefix}.transitionCandidateId: Candidate is not current authoritative data`,
        );
      } else {
        for (const field of [
          "fromTrackId",
          "fromSectionId",
          "toTrackId",
          "toSectionId",
          "fromExitSec",
          "toEntrySec",
        ] as const) {
          const reported = transition[field];
          const expected = candidate[field];
          const equal =
            typeof reported === "number" && typeof expected === "number"
              ? Math.abs(reported - expected) <= 0.001
              : reported === expected;
          if (!equal) {
            errors.push(
              `${prefix}.${field}: Does not match authoritative transition candidate`,
            );
          }
        }
      }
    }
    if (!context.trackIds.has(transition.fromTrackId)) {
      errors.push(`${prefix}.fromTrackId: Unknown track`);
    }
    if (!context.trackIds.has(transition.toTrackId)) {
      errors.push(`${prefix}.toTrackId: Unknown track`);
    }
    const fromSection = context.sectionsById.get(transition.fromSectionId);
    const toSection = context.sectionsById.get(transition.toSectionId);
    if (!fromSection || fromSection.trackId !== transition.fromTrackId) {
      errors.push(
        `${prefix}.fromSectionId: Section does not belong to fromTrackId`,
      );
    } else if (
      transition.fromExitSec < fromSection.startSec ||
      transition.fromExitSec > fromSection.endSec
    ) {
      errors.push(`${prefix}.fromExitSec: Must fall inside fromSectionId`);
    }
    if (!toSection || toSection.trackId !== transition.toTrackId) {
      errors.push(
        `${prefix}.toSectionId: Section does not belong to toTrackId`,
      );
    } else if (
      transition.toEntrySec < toSection.startSec ||
      transition.toEntrySec > toSection.endSec
    ) {
      errors.push(`${prefix}.toEntrySec: Must fall inside toSectionId`);
    }
    if (
      plan.orderedTrackIds[index] !== transition.fromTrackId ||
      plan.orderedTrackIds[index + 1] !== transition.toTrackId
    ) {
      errors.push(`${prefix}: Does not match orderedTrackIds`);
    }
    const fromDuration = context.durationsByTrackId.get(transition.fromTrackId);
    const toDuration = context.durationsByTrackId.get(transition.toTrackId);
    if (fromDuration !== undefined && transition.fromExitSec > fromDuration) {
      errors.push(`${prefix}.fromExitSec: Exceeds source duration`);
    }
    if (toDuration !== undefined && transition.toEntrySec > toDuration) {
      errors.push(`${prefix}.toEntrySec: Exceeds source duration`);
    }
  }
  for (let index = 0; index < plan.transitions.length - 1; index++) {
    const current = plan.transitions[index];
    const next = plan.transitions[index + 1];
    if (current.toTrackId !== next.fromTrackId) continue;
    const availableSec = next.fromExitSec - current.toEntrySec;
    const requiredSec = Math.max(current.duration, next.duration);
    if (availableSec < requiredSec) {
      errors.push(
        `transitions[${index + 1}].fromExitSec: Intermediate segment for track ${current.toTrackId} has ${availableSec.toFixed(3)}s available after transitions[${index}].toEntrySec but requires at least ${requiredSec.toFixed(3)}s for adjacent crossfades`,
      );
    }
  }
  if (context.targetDurationSec && context.targetDurationSec > 0) {
    const estimatedDurationSec = estimateArrangementDurationSec(plan, context);
    const toleranceSec = computeTargetDurationToleranceSec(context.targetDurationSec);
    if (
      estimatedDurationSec !== null &&
      Math.abs(estimatedDurationSec - context.targetDurationSec) > toleranceSec
    ) {
      errors.push(
        `estimatedDurationSec: Planned timeline is ${estimatedDurationSec.toFixed(1)}s but the target is ${context.targetDurationSec.toFixed(1)}s; choose shorter or longer sections before rendering`,
      );
    }

    // Track Share Fairness Rule: prevent one song from hogging half the medley
    // AND prevent any song (opening, middle, or closing) from getting squeezed
    // into a tiny token sliver.
    const shareBounds = computeTrackShareBounds(
      plan.orderedTrackIds.length,
      context.targetDurationSec,
    );
    const effectiveFinalTailSec = computeProportionalFinalTailSec(
      plan.orderedTrackIds.length,
      context.targetDurationSec,
    );
    const plannedSegments = [
      {
        trackId: plan.transitions[0].fromTrackId,
        durationSec: plan.transitions[0].fromExitSec,
      },
      ...plan.transitions.map((transition, index) => ({
        trackId: transition.toTrackId,
        durationSec:
          index === plan.transitions.length - 1
            ? Math.min(
                context.durationsByTrackId.get(transition.toTrackId) ?? Infinity,
                transition.toEntrySec + effectiveFinalTailSec,
              ) - transition.toEntrySec
            : plan.transitions[index + 1].fromExitSec - transition.toEntrySec,
      })),
    ];
    if (shareBounds !== null) {
      for (const segment of plannedSegments) {
        const segmentTrackId = segment.trackId;
        const segmentDuration = segment.durationSec;
        if (
          Number.isFinite(segmentDuration) &&
          segmentDuration > shareBounds.maxSegmentSec
        ) {
          errors.push(
            `trackBalance: ${segmentTrackId} is planned for ${segmentDuration.toFixed(1)}s, ` +
              `which exceeds the ${(shareBounds.maxTrackShare * 100).toFixed(0)}% per-track limit for a ${context.targetDurationSec.toFixed(1)}s medley; choose shorter sections.`,
          );
        }
        const sourceDur = context.durationsByTrackId.get(segmentTrackId);
        const effectiveMinSec =
          sourceDur !== undefined && sourceDur > 0
            ? Math.min(shareBounds.minSegmentSec, Math.max(12, sourceDur * 0.45))
            : shareBounds.minSegmentSec;
        if (
          effectiveMinSec > 0 &&
          Number.isFinite(segmentDuration) &&
          segmentDuration < effectiveMinSec
        ) {
          errors.push(
            `trackBalance: ${segmentTrackId} is squeezed into only ${segmentDuration.toFixed(1)}s ` +
              `(minimum ${effectiveMinSec.toFixed(0)}s for a balanced medley); choose an earlier entry or longer section.`,
          );
        }
      }
      const finiteDurs = plannedSegments
        .map((s) => s.durationSec)
        .filter((d) => Number.isFinite(d) && d > 0);
      if (
        finiteDurs.length >= 3 &&
        Number.isFinite(shareBounds.maxSpreadRatio)
      ) {
        const maxSeg = Math.max(...finiteDurs);
        const minSeg = Math.min(...finiteDurs);
        const ratio = maxSeg / Math.max(1, minSeg);
        if (ratio > shareBounds.maxSpreadRatio) {
          errors.push(
            `trackBalance: Song lengths are too lopsided (${maxSeg.toFixed(0)}s vs ${minSeg.toFixed(0)}s, ${ratio.toFixed(1)}x spread; max ${shareBounds.maxSpreadRatio.toFixed(1)}x); balance track durations more evenly.`,
          );
        }
      }
    }
  }
  return errors;
}

export function validateExecutionContext(
  report: ExecutionReport,
  plan: ArrangementPlan,
): string[] {
  const errors: string[] = [];
  if (report.arrangementVersion !== plan.arrangementVersion) {
    errors.push("arrangementVersion: Does not match the locked arrangement");
  }
  const expected = new Set(plan.transitions.map((item) => item.transitionId));
  const attempted = new Set(
    report.attemptedTransitions.map((item) => item.transitionId),
  );
  if (attempted.size !== report.attemptedTransitions.length) {
    errors.push(
      "attemptedTransitions: Duplicate transition IDs are not allowed",
    );
  }
  for (const id of expected) {
    if (!attempted.has(id))
      errors.push(`attemptedTransitions: Missing transition ${id}`);
  }
  for (const item of report.attemptedTransitions) {
    if (!expected.has(item.transitionId)) {
      errors.push(
        `attemptedTransitions.${item.transitionId}: Not present in locked arrangement`,
      );
    }
  }
  return errors;
}

export function validateTransitionExecutionContext(
  request: z.infer<typeof TransitionExecutionRequestSchema>,
  plan: ArrangementPlan,
): string[] {
  const locked = plan.transitions.find(
    (item) => item.transitionId === request.transitionId,
  );
  if (!locked) return [`transitionId: Not present in locked arrangement`];
  const errors: string[] = [];
  for (const field of [
    "fromTrackId",
    "fromSectionId",
    "toTrackId",
    "toSectionId",
  ] as const) {
    if (request[field] !== locked[field]) {
      errors.push(
        `${field}: Does not match locked transition ${request.transitionId}`,
      );
    }
  }
  const permissions = locked.executionPermissions;
  if (!permissions?.styleMutable && request.style !== locked.style) {
    errors.push(
      `style: Does not match locked transition ${request.transitionId}`,
    );
  }
  if (
    permissions?.styleMutable &&
    permissions.allowedStyles?.length &&
    !permissions.allowedStyles.includes(request.style)
  ) {
    errors.push(
      `style: Not allowed for locked transition ${request.transitionId}`,
    );
  }
  if (
    !permissions?.beatAlignMutable &&
    request.beatAlign !== locked.beatAlign
  ) {
    errors.push(
      `beatAlign: Does not match locked transition ${request.transitionId}`,
    );
  }
  if (permissions?.durationMutable) {
    const minDuration = permissions.minDuration ?? locked.duration;
    const maxDuration = permissions.maxDuration ?? locked.duration;
    if (minDuration > maxDuration) {
      errors.push(
        `duration: Invalid mutable duration bounds for ${request.transitionId}`,
      );
    } else if (
      request.duration < minDuration - 0.001 ||
      request.duration > maxDuration + 0.001
    ) {
      errors.push(
        `duration: Outside allowed bounds for locked transition ${request.transitionId}`,
      );
    }
  } else if (Math.abs(request.duration - locked.duration) > 0.001) {
    errors.push(
      `duration: Does not match locked transition ${request.transitionId}`,
    );
  }
  return errors;
}

export function measureProviderRequest(payload: unknown) {
  const serialized = JSON.stringify(payload);
  const bytes = new TextEncoder().encode(serialized).byteLength;
  const estimatedTokens = Math.ceil(serialized.length / 3);
  return {
    bytes,
    estimatedTokens,
    withinLimits:
      bytes <= MAX_PROVIDER_REQUEST_BYTES &&
      estimatedTokens <= MAX_PROVIDER_ESTIMATED_TOKENS,
  };
}

export function chooseBestCandidate(
  candidates: RenderCandidate[],
): RenderCandidate | null {
  const valid = candidates.filter((candidate) => candidate.technicallyValid);
  if (!valid.length) return null;
  const approved = valid
    .filter((candidate) => candidate.reviewStatus === "approved")
    .sort((a, b) => b.candidateVersion - a.candidateVersion);
  if (approved.length) return approved[0];
  return valid.sort((a, b) => {
    const aScore = a.metrics.overallScore;
    const bScore = b.metrics.overallScore;
    if (aScore === undefined && bScore !== undefined) return 1;
    if (aScore !== undefined && bScore === undefined) return -1;
    if (aScore !== bScore) return (bScore ?? -1) - (aScore ?? -1);
    return b.candidateVersion - a.candidateVersion;
  })[0];
}

const currentProjectBriefJsonSchema: any = z.toJSONSchema(ProjectBriefSchema);
const briefItem = currentProjectBriefJsonSchema.properties?.trackSummaries?.items;
if (briefItem) briefItem.required = [...new Set([...(briefItem.required ?? []), "factId"])];
const currentArrangementJsonSchema: any = z.toJSONSchema(ArrangementPlanSchema);
const transitionItem = currentArrangementJsonSchema.properties?.transitions?.items;
if (transitionItem)
  transitionItem.required = [
    ...new Set([...(transitionItem.required ?? []), "transitionCandidateId"]),
  ];

export const specialistJsonSchemas = {
  projectBrief: currentProjectBriefJsonSchema,
  arrangementPlan: currentArrangementJsonSchema,
  executionReport: z.toJSONSchema(ExecutionReportSchema),
  qualityReview: z.toJSONSchema(QualityReviewSchema),
};
