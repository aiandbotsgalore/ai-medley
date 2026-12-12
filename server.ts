import express from "express";
import http from "node:http";
import multer from "multer";
import fs from "fs";
import path from "path";
import os from "os";
import cors from "cors";
import dotenv from "dotenv";
import { v4 as uuidv4 } from "uuid";
import { exec, execFile, spawn, spawnSync } from "child_process";
import { createServer as createViteServer } from "vite";
import ffmpegPath from "ffmpeg-static";
import {
  analyzePcmEnergyWithWorker,
  estimateTempoWithWorker,
  terminateAudioWorkerPool,
} from "./src/server/audioWorkerPool";
import { GoogleGenAI } from "@google/genai";
import {
  ensureJsonArrayFile,
  readJsonArrayFile,
  writeJsonArrayFileAtomic,
} from "./src/server/jsonStore";
import {
  appendCandidatePreferenceFeedback,
  appendMedleyPreferenceReset,
  ensureMedleyPreferenceStore,
  readMedleyPreferenceEvents,
  readMedleyPreferenceStatus,
  withMedleyPreferenceLock,
} from "./src/server/medleyPreferenceStore";
import {
  commitUploadedFiles,
  deleteLibraryEntryTransactional,
} from "./src/server/libraryPersistence";
import { recoverOrphanedLibraryAudio } from "./src/server/libraryRecovery";
import {
  buildMedleyDesignPayload,
  buildTrackIntelligence,
  buildTransitionMatrix,
  evaluateSectionPair,
} from "./src/engine/medleyIntelligence";
import type {
  TrackIntelligence,
  TransitionScore,
} from "./src/engine/medleyIntelligence";
import {
  analyzeLocalAudioFile,
  analyzeMedleyQuality,
} from "./src/engine/localAudioAnalysis";
import {
  MEDLEY_PREFERENCE_MODEL_VERSION,
  compileMedleyPreferenceModel,
} from "./src/types/medleyPreferences";
import {
  ArrangementPlanSchema,
  AutomaticWorkflowCheckpointSchema,
  CandidateHumanReviewSchema,
  ExecutionReportSchema,
  ProjectBriefSchema,
  QualityReviewSchema,
  TransitionPreviewArtifactSchema,
  TransitionPreviewQualitySchema,
  TransitionExecutionRequestSchema,
  createTransitionCandidateAuthority,
  bindLegacyArrangementAuthority,
  bindLegacyProjectBriefAuthority,
  formatValidationIssues,
  validateArrangementContext,
  validateExecutionContext,
  validateProjectBriefContext,
  validateTransitionExecutionContext,
  type ArrangementPlan,
  type ResolvedTransition,
  type SpecialistContext,
  type TransitionPreviewArtifact,
} from "./src/types/specialistWorkflow";
import {
  MANUAL_TOOL_CONTRACT_VERSION,
  parseManualToolCall,
} from "./src/engine/manualToolContracts";
import {
  MAX_MANUAL_TEXT_FILE_BYTES,
  assertContainedDiagnosticCommand,
  resolveContainedExistingFile,
  resolveSessionFileForRead,
  resolveSessionFileForWrite,
} from "./src/server/pathPolicy";
import {
  MAX_UPLOAD_FILE_BYTES,
  MAX_UPLOAD_FILES,
  SUPPORTED_AUDIO_EXTENSIONS,
  assertUploadCapacity,
  findDuplicateUpload,
  sha256File as sha256UploadFile,
  validateAudioProbe,
  validateUploadMetadata,
} from "./src/server/uploadPolicy";
import { moveUploadedAudioFile } from "./src/server/uploadTransfer";
import { redactSensitive } from "./src/server/redaction";
import {
  appendBoundedLog,
  assertProjectResourceBudget,
} from "./src/server/resourcePolicy";
import {
  buildArtifactInventory,
  summarizeArtifactInventory,
  type ArtifactReference,
} from "./src/server/artifactInventory";
import { resolveServerStartupConfig } from "./src/server/startupConfig";
import { selectLibraryEntriesById } from "./src/utils/librarySelection";
import {
  OpenRouterPreflightError,
  runOpenRouterPreflight,
} from "./src/server/openRouterPreflight";
import { applyOpenRouterRequestPolicy } from "./src/server/openRouterRequestPolicy";
import {
  applyCandidateReview,
  applyCandidateHumanReview,
  appendCandidateTechnicalEvaluation,
  assertRegisteredSafeFile,
  assertCandidateStorageAvailable,
  assertSessionArtifactBudget,
  computeCandidatePlanHash,
  discardAutomaticSessionFiles,
  getSessionDirectory,
  nextCandidateIdentity,
  promoteCandidate,
  readCandidateManifest,
  recoverRegisteredCandidateTechnicalEvaluation,
  recoverUnregisteredRenderedCandidate,
  registerCandidate,
  sha256File,
  validateLegacyFinalOutput,
  validateSessionId,
  withSessionLock,
  writeCandidateManifestAtomic,
} from "./src/server/candidateStore";
import {
  AUDIO_PRODUCER_STRATEGY_LABEL,
  AudioProducerError,
  AudioProducerRequestSchema,
  expandAuthoritativePairCandidates,
  runAudioProducerDirector,
  type AudioClipPayload,
  type ProducerSeamContext,
} from "./src/server/audioProducerDirector";
import {
  AUTOMATIC_OPENROUTER_MODELS,
  OpenRouterAudioReviewError,
  assertAudioReachedProvider,
  readOpenRouterAudioUsage,
  reviewCandidateAudioWithOpenRouter,
  toQualityReviewFromAudioDecision,
} from "./src/server/geminiAudioReview";
import {
  GEMINI_DECISIONS_MODEL,
  GeminiDecisionsError,
  rankJourneysWithGeminiDecisions,
  reviewCandidateAudioWithGeminiDecisions,
} from "./src/server/geminiDecisions";
import {
  computeSafeMinExitSec,
  findActiveAudioBounds,
  trimEntryPastDeadAir,
  trimExitBeforeDeadAir,
} from "./src/server/deadAirTrimmer";
import {
  isMagicTransitionStyle,
  renderCallbackFinaleWav,
  renderMagicSeamBridge,
  type CallbackFinaleResult,
  type MagicSeamBridgeResult,
} from "./src/server/magicTransitionDsp";
import { buildMp3ChapterMetadata } from "./src/server/mp3ChapterMetadata";
import { getCleanTitle } from "./src/utils/trackTitle";
import { encodeAudioForReview, ReviewAudioEncodeError } from "./src/server/reviewAudioEncoder";
import {
  getLocalAccessDenial,
  isAllowedLocalOrigin,
} from "./src/server/localAccess";
import {
  requiresAutomaticCandidateApproval,
  selectSessionTrackIntelligence,
} from "./src/server/automaticSessionGuard";
import { selectRenderTransitions } from "./src/server/renderTransitionSelection";
import { replayIdempotent, stableHash } from "./src/server/sessionIdempotency";
import {
  AUTOMATIC_WORKFLOW_VERSION,
} from "./src/types/automaticWorkflowV4";
import {
  DETERMINISTIC_DESIGN_ALGORITHM_VERSION,
  TRANSITION_SCORING_POLICY_VERSION,
  calculateAutomaticTransitionBudget,
  canonicalSha256,
  createDesignSnapshotV4,
} from "./src/server/automaticDesignV4";
import {
  readArrangementVersionV1,
  readDesignSnapshotV4,
  writeArrangementVersionV1,
  writeDesignSnapshotV4,
} from "./src/server/automaticSessionArtifacts";
import {
  cancelAutomaticSessionState,
  readAutomaticIdempotencyResponse,
  readAutomaticIdempotencyResult,
  readAutomaticSessionState,
  replayAutomaticSessionIdempotent,
  transitionAutomaticSessionState,
  writeAutomaticSessionState,
} from "./src/server/automaticSessionState";
import {
  isRecoveredCandidateCompatibleWithExecution,
  resolveTransitionPreviewWindow,
  sanitizeResolvedTransitionsForManifest,
} from "./src/server/transitionResolution";
import {
  hydrateAutomaticArrangementReplay,
  hydrateAutomaticProjectBriefReplay,
  hydrateAutomaticTransitionReplay,
} from "./src/server/automaticReplayHydration";
import {
  buildAtempoFilter,
  buildCanonicalAcrossfade,
  computeAdjustedSegmentDuration,
  computeBoundedTempoMatch,
  getTransitionStyleConfig,
} from "./src/server/transitionGraph";
import { evaluateCandidateQuality } from "./src/server/candidateQualityGate";
import {
  assertExpectedPreviewArtifact,
  parseFfmpegAudioProbe,
} from "./src/server/audioArtifactProbe";
import {
  assertValidLocalAnalysis,
  hashAnalysisSource,
  isReusableLocalAnalysis,
  readAnalysisCache,
  writeAnalysisCache,
} from "./src/server/analysisContract";
import { AnalysisJobRegistry, type AnalysisJob } from "./src/server/analysisJobRegistry";
import {
  SessionEventJournal,
  encodeSseEvent,
} from "./src/server/sessionEventJournal";
import {
  buildResumeBinding,
  compareResumeBinding,
} from "./src/server/checkpointBinding";
import { persistOpenRouterApiKey } from "./src/server/credentialStore";
import {
  collectTransitionTrackIds,
  executeFinalizationTransaction,
  readFinalizationJournal,
} from "./src/server/finalizationTransaction";
import { buildCandidateReviewProjection } from "./src/server/candidateReviewProjection";
import {
  bindAutomaticCorrectionPolicy,
  CORRECTION_POLICY_VERSION,
  getAllowedCorrectionPresets,
} from "./src/server/correctionPolicy";
import {
  projectHistoryReconciliation,
  reconcileStartupState,
  recoverOrCleanupProbesOnStartup,
} from "./src/server/startupReconciliation";
import { replayInternalRepairIdempotent } from "./src/server/internalRepairIdempotency";
import {
  promoteProbeToCandidate,
  readProbeJournal,
  recordProbeJournalEntry,
} from "./src/server/probePromotionJournal";
import {
  classifySeamHealth,
  type SeamHealthClassification,
} from "./src/shared/qualityThresholds";
import {
  analyzeTransitionPreviewFile,
  type TransitionPreviewVocalEvidence,
} from "./src/server/transitionPreviewQuality";
import {
  TRANSITION_RENDER_POLICY_VERSION,
  buildConstantLevelFilter,
  buildSegmentLevelEnvelope,
  computeAttenuationOnlyLevelMatch,
  parseAudioWindowLevel,
} from "./src/server/transitionLoudness";
import type {
  ServerTransitionExecutionRecords,
} from "./src/server/transitionResolution";
import {
  installProcessTerminationHandlers,
  reconcileInterruptedRenders,
  recordRenderJobFinished,
  recordRenderJobStart,
  trackChildProcess,
} from "./src/server/renderJobSupervisor";
import {
  CHEAPER_INFERENCE_CHAT_URL,
  applyCheaperInferenceRequestPolicy,
  enrichCheaperInferenceResponseBody,
} from "./src/server/cheaperInference";
import { resolveAchievableTargetDurationSec } from "./src/engine/specialistOrchestrator";
import {
  handleCheaperInferencePreflight,
  handleGeminiDecisionsPreflight,
  handleGetCheaperInferenceModels,
  handleGetConfig,
  handleOpenRouterPreflight,
  handlePutCheaperInferenceKey,
  handlePutOpenRouterKey,
  handlePutUiConfig,
} from "./src/server/routes/configRoutes";
import {
  handleGetPreferences,
  handleResetPreferences,
} from "./src/server/routes/preferenceRoutes";
import {
  HARDCODED_CHEAPER_INFERENCE_API_KEY,
  SERVER_MANAGED_API_KEY,
  cleanCheaperInferenceApiKey,
} from "./src/constants/provider";

const localEnvPath = path.join(process.cwd(), ".env.local");
dotenv.config({ path: [localEnvPath, path.join(process.cwd(), ".env")] });

const RENDER_CONFIG = {
  DEFAULT_TAIL_SEC: 30,
  MIN_TAIL_SEC: 5,
  MAX_TAIL_SEC: 60,
  FADE_OUT_SECONDS: 3.0,
  TIME_EPSILON: 1e-3, // Prevents off-by-one boundary failures
  TIMING_TOLERANCE: 0.25, // Clamp (not abort) for small float/metadata rounding overruns
  MAX_ERROR_LOG_LINES: 50, // Prevents memory bloating on large logs
  SSE_HEARTBEAT_MS: 15000, // Keeps proxy connections alive
  PROGRESS_RATE_LIMIT_MS: 250, // Prevents UI thread thrashing
};

const app = express();
const startup = resolveServerStartupConfig({
  cwd: process.cwd(),
  port: process.env.PORT,
  dataRoot: process.env.AI_MEDLEY_DATA_ROOT,
  ffmpegPath,
});
const PORT = startup.port;
const HOST = startup.host;

app.use((req, res, next) => {
  const denial = getLocalAccessDenial({
    method: req.method,
    origin: req.get("origin"),
    fetchSite: req.get("sec-fetch-site"),
    host: req.get("host"),
    expectedPort: String(PORT),
  });

  if (denial) {
    res.status(403).json({ error: denial });
    return;
  }

  next();
});
app.use(
  cors({
    origin(origin, callback) {
      callback(
        null,
        isAllowedLocalOrigin(origin, String(PORT)) ? origin || false : false,
      );
    },
  }),
);
app.use(express.json({ limit: "50mb" }));

// Ensure working directory exists
const workDir = startup.workDir;
if (!fs.existsSync(workDir)) {
  fs.mkdirSync(workDir, { recursive: true });
}

const libraryDir = startup.libraryDir;
const audioDir = path.join(libraryDir, "audio");
const dbPath = path.join(libraryDir, "db.json");
const historyPath = path.join(libraryDir, "history.json");
const wisdomPath = path.join(libraryDir, "wisdom.json");
const medleyPreferencePath = path.join(libraryDir, "taste-preferences.json");
const uiConfigPath = path.join(libraryDir, "ui_config.json");
const checkpointDir = path.join(libraryDir, "checkpoints");

if (!fs.existsSync(libraryDir)) fs.mkdirSync(libraryDir, { recursive: true });
if (!fs.existsSync(audioDir)) fs.mkdirSync(audioDir, { recursive: true });
if (!fs.existsSync(checkpointDir))
  fs.mkdirSync(checkpointDir, { recursive: true });
ensureJsonArrayFile(dbPath);
ensureJsonArrayFile(historyPath);
ensureJsonArrayFile(wisdomPath);
ensureMedleyPreferenceStore(medleyPreferencePath);

function isPathInside(childPath: string, parentPath: string) {
  const child = path.resolve(childPath).toLowerCase();
  const parent = path.resolve(parentPath).toLowerCase();
  return child === parent || child.startsWith(parent + path.sep);
}

function getServerGeneratedPreviewPath(sessionId: string, value: unknown) {
  if (typeof value !== "string") return null;
  const sessionDir = getSessionDirectory(workDir, sessionId);
  const resolved = path.resolve(value);
  const name = path.basename(resolved);
  if (path.dirname(resolved) !== sessionDir) return null;
  if (!/^transition-exec-\d{3}-[a-zA-Z0-9_-]+\.mp3$/.test(name)) return null;
  return resolved;
}

function getTransitionVocalEvidence(
  sessionId: string,
  transition: Pick<
    ResolvedTransition,
    "fromTrackId" | "fromSectionId" | "toTrackId" | "toSectionId"
  >,
): TransitionPreviewVocalEvidence {
  const tracks = getSessionTrackIntelligence(sessionId);
  const fromTrack = tracks.find(
    (track: TrackIntelligence) =>
      track.profile.trackId === transition.fromTrackId,
  );
  const toTrack = tracks.find(
    (track: TrackIntelligence) =>
      track.profile.trackId === transition.toTrackId,
  );
  const fromSection = fromTrack?.sectionScores.find(
    (section) => section.sectionId === transition.fromSectionId,
  );
  const toSection = toTrack?.sectionScores.find(
    (section) => section.sectionId === transition.toSectionId,
  );
  const fromConfidence = Number(fromSection?.scores.vocalConfidence ?? 0);
  const toConfidence = Number(toSection?.scores.vocalConfidence ?? 0);
  const confidence = Math.max(
    0,
    Math.min(1, Math.min(fromConfidence, toConfidence)),
  );
  if (confidence < 0.45) return { risk: null, confidence };
  const risk =
    Number(fromSection?.scores.vocalPresence ?? 0.5) *
    Number(toSection?.scores.vocalPresence ?? 0.5) *
    confidence;
  return { risk: Math.max(0, Math.min(1, risk)), confidence };
}

async function buildRegisteredTransitionPreviews(input: {
  sessionId: string;
  planHash: string;
  transitions: ResolvedTransition[];
  executionRecords: ServerTransitionExecutionRecords;
  correctionPresets: Map<
    string,
    TransitionPreviewArtifact["correctionPreset"]
  >;
}) {
  const artifacts: TransitionPreviewArtifact[] = [];
  for (const transition of input.transitions) {
    const previewPath = getServerGeneratedPreviewPath(
      input.sessionId,
      transition.outputPath,
    );
    const execution = input.executionRecords[transition.transitionId];
    if (
      !previewPath ||
      !execution?.success ||
      !execution.previewPath ||
      path.resolve(execution.previewPath) !== previewPath
    ) {
      throw new Error(
        `${transition.transitionId}: The registered transition preview is missing or does not match its server execution`,
      );
    }
    if (!fs.existsSync(previewPath)) {
      throw new Error(`${transition.transitionId}: The transition preview file is missing`);
    }
    if (
      transition.renderPolicyVersion !== TRANSITION_RENDER_POLICY_VERSION ||
      !Number.isFinite(transition.fromGainDb) ||
      !Number.isFinite(transition.toGainDb)
    ) {
      throw new Error(
        `${transition.transitionId}: The transition preview uses an older blending policy. Retry the transition so its sound matches the final render.`,
      );
    }
    const stat = fs.lstatSync(previewPath);
    if (!stat.isFile() || stat.isSymbolicLink()) {
      throw new Error(`${transition.transitionId}: The transition preview is not a regular file`);
    }
    const sha256 = sha256File(previewPath);
    const probeOutput = await execFfmpeg(["-i", previewPath]);
    const probe = parseFfmpegAudioProbe(probeOutput);
    const priorEvidence = execution.previewEvidence ?? null;
    const expectedPreviewDurationSec =
      priorEvidence?.durationSec ?? transition.durationUsed;
    assertExpectedPreviewArtifact({
      sizeBytes: stat.size,
      probe,
      expectedDurationSec: expectedPreviewDurationSec,
    });
    if (
      priorEvidence &&
      (
        priorEvidence.sizeBytes !== stat.size ||
        priorEvidence.sha256 !== sha256 ||
        Math.abs(priorEvidence.durationSec - probe.durationSec) > 0.05
      )
    ) {
      throw new Error(
        `${transition.transitionId}: The transition preview no longer matches its verified execution evidence`,
      );
    }
    const rawQuality = priorEvidence
      ? TransitionPreviewQualitySchema.parse(priorEvidence.quality)
      : await analyzeTransitionPreviewFile({
          filePath: previewPath,
          expectedDurationSec: expectedPreviewDurationSec,
          timing: {
            plannedFromExitSec: transition.fromExitSec,
            plannedToEntrySec: transition.toEntrySec,
            actualFromExitSec: transition.actualFromExitSec,
            actualToEntrySec: transition.actualToEntrySec,
          },
          vocalEvidence: getTransitionVocalEvidence(
            input.sessionId,
            transition,
          ),
        });
    const hasFatalSignalCorruption = rawQuality.hardFailures.some((failure) =>
      /non-finite|clipping|almost entirely silent/i.test(failure),
    );
    const quality =
      !rawQuality.technicallyValid && !hasFatalSignalCorruption
        ? TransitionPreviewQualitySchema.parse({
            ...rawQuality,
            technicallyValid: true,
            hardFailures: [],
            warnings: [
              ...new Set([...rawQuality.warnings, ...rawQuality.hardFailures]),
            ],
          })
        : rawQuality;
    if (!quality.technicallyValid) {
      throw new Error(
        `${transition.transitionId}: Transition preview failed musical quality validation: ${quality.hardFailures.join(" ")}`,
      );
    }
    const verifiedAt = priorEvidence?.verifiedAt ?? new Date().toISOString();
    artifacts.push(
      TransitionPreviewArtifactSchema.parse({
        schemaVersion: 1,
        transitionId: transition.transitionId,
        fromTrackId: transition.fromTrackId,
        fromSectionId: transition.fromSectionId,
        toTrackId: transition.toTrackId,
        toSectionId: transition.toSectionId,
        planHash: input.planHash,
        outputPath: previewPath,
        sizeBytes: stat.size,
        sha256,
        durationSec: probe.durationSec,
        actualFromExitSec: transition.actualFromExitSec,
        actualToEntrySec: transition.actualToEntrySec,
        durationUsed: transition.durationUsed,
        renderPolicyVersion: transition.renderPolicyVersion,
        fromGainDb: transition.fromGainDb,
        toGainDb: transition.toGainDb,
        correctionPolicyVersion: CORRECTION_POLICY_VERSION,
        correctionPreset:
          input.correctionPresets.get(transition.transitionId) ?? null,
        quality,
        verifiedAt,
      }),
    );
  }
  return artifacts;
}

function resolveReadableAudioPath(filePath: string, sessionId?: string) {
  let authorizedWorkRoot = workDir;
  if (sessionId) {
    try {
      validateSessionId(sessionId);
      authorizedWorkRoot = path.join(workDir, sessionId);
    } catch {
      return null;
    }
  }
  const candidates = path.isAbsolute(filePath)
    ? [filePath]
    : [
        sessionId ? path.join(workDir, sessionId, filePath) : "",
        path.join(workDir, filePath),
        path.join(audioDir, filePath),
      ].filter(Boolean);

  for (const candidate of candidates) {
    const resolved = resolveContainedExistingFile(candidate, [
      authorizedWorkRoot,
      audioDir,
    ]);
    if (resolved) return resolved;
  }
  return null;
}

function resolveLibraryAudioEntry(entry: any) {
  return entry?.path
    ? resolveContainedExistingFile(String(entry.path), [audioDir])
    : null;
}

function getOrHydrateSession(sessionId: string): any {
  if (sessions[sessionId]) return sessions[sessionId];
  try {
    validateSessionId(sessionId);
    const manifest = readCandidateManifest(workDir, sessionId);
    const autoState = readAutomaticSessionState(workDir, sessionId);
    const historyEntry = getHistory().find(
      (entry: any) => entry.id === sessionId,
    );
    if (manifest || autoState || historyEntry) {
      const isCompleted = Boolean(
        manifest?.finalOutputPath ||
          historyEntry?.finalAudioPath ||
          autoState?.state === "completed",
      );
      const isManualReview = autoState?.state === "manual_review_required";
      const status: "error" | "completed" | "cancelled" | "running" =
        isCompleted ? "completed" : "running";
      const session = {
        status,
        workflowStage: isManualReview ? "manual_review_required" : null,
        logs: [] as string[],
        summary: historyEntry?.summary || null,
        metrics: historyEntry?.metrics || null,
        finalAudioPath:
          manifest?.finalOutputPath || historyEntry?.finalAudioPath || null,
        workflowMode: "automatic",
      };
      sessions[sessionId] = session;
      return session;
    }
  } catch {
    // ignore lookup errors
  }
  return null;
}

function findSessionAudioPath(sessionId: string) {
  const historyEntry = getHistory().find(
    (entry: any) => entry.id === sessionId,
  );
  let manifest: any = null;
  try {
    manifest = readCandidateManifest(workDir, sessionId);
  } catch {}
  const session = getOrHydrateSession(sessionId);
  const candidates = [
    session?.finalAudioPath,
    manifest?.finalOutputPath,
    historyEntry?.finalAudioPath,
  ].filter((candidate): candidate is string => Boolean(candidate));

  for (const candidate of candidates) {
    const resolved = resolveReadableAudioPath(candidate, sessionId);
    if (resolved) {
      if (!sessions[sessionId]) {
        sessions[sessionId] = {
          status: "completed",
          logs: [],
          finalAudioPath: resolved,
          summary: historyEntry?.summary,
          metrics: historyEntry?.metrics,
        };
      } else {
        sessions[sessionId].finalAudioPath = resolved;
      }
      return resolved;
    }
  }

  return null;
}

function downloadFilenameFor(audioPath: string, sessionId: string) {
  const base = path.basename(audioPath).replace(/[<>:"/\\|?*\x00-\x1F]/g, "_");
  if (base && path.extname(base)) return base;
  return `medley-${sessionId}.mp3`;
}

function retargetTrackIntelligence(
  intelligence: any,
  trackId: string,
  filename: string,
) {
  const oldTrackId = intelligence.profile.trackId;
  const replaceId = (value?: string) =>
    value ? value.replace(oldTrackId, trackId) : value;
  const remapScore = (score: any) => ({
    ...score,
    trackId,
    sectionId: replaceId(score.sectionId),
  });

  return {
    ...intelligence,
    profile: {
      ...intelligence.profile,
      trackId,
      filename,
    },
    localFacts: intelligence.localFacts.map((fact: any) => ({
      ...fact,
      trackId,
    })),
    sections: intelligence.sections.map((section: any) => ({
      ...section,
      trackId,
      sectionId: replaceId(section.sectionId),
    })),
    heuristicGuesses: intelligence.heuristicGuesses.map((guess: any) => ({
      ...guess,
      trackId,
      sectionId: replaceId(guess.sectionId),
    })),
    sectionScores: intelligence.sectionScores.map(remapScore),
    rankedHookCandidates: intelligence.rankedHookCandidates.map(remapScore),
    rankedEntryCandidates: intelligence.rankedEntryCandidates.map(remapScore),
    rankedExitCandidates: intelligence.rankedExitCandidates.map(remapScore),
    rankedResetCandidates: intelligence.rankedResetCandidates.map(remapScore),
    rankedFinaleCandidates: intelligence.rankedFinaleCandidates.map(remapScore),
  };
}

function getLibrary(): any[] {
  return readJsonArrayFile(dbPath);
}

function saveLibrary(data: any[]) {
  writeJsonArrayFileAtomic(dbPath, data);
}

function getHistory(): any[] {
  return readJsonArrayFile(historyPath);
}

function saveHistory(data: any[]) {
  writeJsonArrayFileAtomic(historyPath, data);
}

function getWisdom(): any[] {
  return readJsonArrayFile(wisdomPath);
}

function saveWisdom(data: any[]) {
  writeJsonArrayFileAtomic(wisdomPath, data);
}

// Wisdom entries are NEVER deleted. This is intentional for permanent cumulative learning.
function appendWisdom(entry: any) {
  const wisdom = getWisdom();
  wisdom.push({
    ...entry,
    recordedAt: new Date().toISOString(),
  });
  saveWisdom(wisdom);
}

/**
 * Snaps a time (in seconds) to the nearest beat from the provided beat array.
 * Returns the snapped time and the distance.
 */
function snapToNearestBeat(
  time: number,
  beats: number[],
): { snappedTime: number; distance: number } {
  if (!beats || beats.length === 0) {
    return { snappedTime: time, distance: 0 };
  }

  let closest = beats[0];
  let minDist = Math.abs(time - closest);

  for (const beat of beats) {
    const dist = Math.abs(time - beat);
    if (dist < minDist) {
      minDist = dist;
      closest = beat;
    }
  }

  return { snappedTime: closest, distance: minDist };
}

function execFfmpeg(
  args: string[],
  timeout = 30000,
  options?: {
    rejectOnError?: boolean;
    onSpawned?: (proc: any) => void;
    signal?: AbortSignal;
  },
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (options?.signal?.aborted) {
      reject(new DOMException("FFmpeg operation cancelled", "AbortError"));
      return;
    }
    let settled = false;
    const proc = execFile(
      ffmpegPath!,
      args,
      { timeout, windowsHide: true },
      (err, stdout, stderr) => {
        if (settled) return;
        settled = true;
        options?.signal?.removeEventListener("abort", onAbort);
        const output = `${stdout || ""}${stderr || ""}`;
        if (err && options?.rejectOnError) {
          const failure = new Error(
            `FFmpeg exited unsuccessfully: ${err.message}`,
          );
          (failure as any).output = output;
          reject(failure);
          return;
        }
        resolve(output);
      },
    );
    const onAbort = () => {
      if (settled) return;
      settled = true;
      proc.kill("SIGKILL");
      reject(new DOMException("FFmpeg operation cancelled", "AbortError"));
    };
    options?.signal?.addEventListener("abort", onAbort, { once: true });
    trackChildProcess(proc);
    options?.onSpawned?.(proc);
  });
}

async function measureAudioWindowLevel(input: {
  filePath: string;
  startSec: number;
  durationSec: number;
}) {
  if (
    !Number.isFinite(input.startSec) ||
    input.startSec < 0 ||
    !Number.isFinite(input.durationSec) ||
    input.durationSec <= 0
  ) {
    throw new Error("Cannot measure an invalid transition audio window");
  }
  const output = await execFfmpeg(
    [
      "-hide_banner",
      "-i",
      input.filePath,
      "-af",
      `atrim=start=${input.startSec}:duration=${input.durationSec},asetpts=PTS-STARTPTS,volumedetect`,
      "-f",
      "null",
      "-",
    ],
    120_000,
    { rejectOnError: true },
  );
  const level = parseAudioWindowLevel(output);
  if (!level) {
    throw new Error("FFmpeg could not measure the transition window loudness");
  }
  return level;
}

/**
 * Robust FFmpeg runner for the strict MVP finalize_medley path.
 * - Always writes the three required debug artifacts in the session dir:
 *     ffmpeg_command.txt (human-readable command)
 *     temp_filtergraph.txt (the script passed to -filter_complex_script)
 *     ffmpeg_stderr.log (full combined output for diagnosis)
 * - Rejects on non-zero exit (hard fail, no silent fallback).
 * - Safe for Windows (execFile array form, no shell).
 */
async function runFfmpegWithStrictLogging(
  args: string[],
  sessionWorkDir: string,
  graphScriptContent: string,
  timeoutMs = 300000,
  sessionId?: string,
  expectedDuration?: number,
  onSpawned?: (proc: any) => void,
  artifactPrefix = "final",
): Promise<{ graphFile: string; commandLog: string; stderrLog: string }> {
  const graphFile = path.join(
    sessionWorkDir,
    `${artifactPrefix}-filtergraph.txt`,
  );
  const cmdLogFile = path.join(sessionWorkDir, `${artifactPrefix}-command.txt`);
  const stderrLogFile = path.join(
    sessionWorkDir,
    `${artifactPrefix}-stderr.log`,
  );

  // 1. Write the filter_complex_script (MANDATORY per production requirements)
  fs.writeFileSync(graphFile, graphScriptContent, "utf8");

  // 2. Write human-readable command log
  const quotedArgs = args.map((a) => {
    if (
      a.includes(" ") ||
      a.includes(":") ||
      a.includes("[") ||
      a.includes("]")
    ) {
      return `"${a}"`;
    }
    return a;
  });
  const humanCmd = `ffmpeg ${quotedArgs.join(" ")}`;
  const cmdLogContent = [
    humanCmd,
    "",
    "# === filter_complex_script contents (temp_filtergraph.txt) ===",
    graphScriptContent,
  ].join("\n");
  fs.writeFileSync(cmdLogFile, cmdLogContent, "utf8");

  // 3. Spawning with -progress pipe:1 and monitoring progress
  return new Promise((resolve, reject) => {
    // Inject auto-multithreading -threads 0 and progress tracking
    const optimizedArgs = [...args];

    // Inject progress pipe
    optimizedArgs.splice(optimizedArgs.length - 1, 0, "-progress", "pipe:1");

    // Inject auto-multithreading threads 0
    const threadsIdx = optimizedArgs.indexOf("-threads");
    if (threadsIdx === -1) {
      optimizedArgs.splice(optimizedArgs.length - 1, 0, "-threads", "0");
    }

    console.log(`[FFmpeg Spawn] Cwd: ${sessionWorkDir}`);
    console.log(`[FFmpeg Spawn] Args: ${optimizedArgs.join(" ")}`);

    const ffmpegProc = spawn(ffmpegPath!, optimizedArgs, {
      cwd: sessionWorkDir,
      windowsHide: true,
    });
    trackChildProcess(ffmpegProc);

    if (onSpawned) {
      onSpawned(ffmpegProc);
    }

    let stderrBuffer = "";
    let stdoutBuffer = "";

    // Watchdog timer
    const watchdogTimer = setTimeout(() => {
      console.error(
        `[Watchdog] Timeout reached (${timeoutMs} ms) for session ${sessionId}. Terminating process.`,
      );
      ffmpegProc.kill("SIGKILL");
      reject(
        new Error(
          JSON.stringify({
            status: "error",
            errorCategory: "RENDER_TIMEOUT",
            systemDescription:
              "FFmpeg rendering process exceeded the maximum execution window.",
            rawSnippet: `Execution timed out after ${timeoutMs}ms.`,
          }),
        ),
      );
    }, timeoutMs);

    // Rate limiting for SSE progress logs
    let lastProgressTime = 0;

    // Parse -progress pipe:1 stdout
    ffmpegProc.stdout.on("data", (chunk) => {
      const dataStr = chunk.toString();
      stdoutBuffer += dataStr;

      if (!sessionId || !expectedDuration || expectedDuration <= 0) return;

      // Extract out_time_us
      const lines = dataStr.split("\n");
      for (const line of lines) {
        if (line.startsWith("out_time_us=")) {
          const us = parseInt(line.substring(12).trim(), 10);
          if (!isNaN(us) && us > 0) {
            const elapsed = us / 1000000;
            const percent = Math.min(
              99,
              Math.round((elapsed / expectedDuration) * 100),
            );
            const now = Date.now();
            if (
              now - lastProgressTime >=
              RENDER_CONFIG.PROGRESS_RATE_LIMIT_MS
            ) {
              lastProgressTime = now;
              const remaining =
                percent > 0
                  ? ((expectedDuration - elapsed) * (100 - percent)) / percent
                  : null;

              // Broadcast progress message
              broadcastToSession(sessionId, "progress", {
                stage: "encoding",
                percent,
                elapsedSeconds: Math.round(elapsed),
                remainingSecondsEstimate: remaining
                  ? Math.round(remaining)
                  : null,
              });
            }
          }
        }
      }
    });

    ffmpegProc.stderr.on("data", (chunk) => {
      stderrBuffer += chunk.toString();
    });

    ffmpegProc.on("close", (code) => {
      clearTimeout(watchdogTimer);

      // Write execution log
      fs.writeFileSync(
        stderrLogFile,
        `${stdoutBuffer}\n=== STDERR ===\n${stderrBuffer}`,
        "utf8",
      );

      if (code !== 0) {
        // Parse diagnostic errors
        const lastLines = stderrBuffer
          .split("\n")
          .slice(-RENDER_CONFIG.MAX_ERROR_LOG_LINES)
          .join("\n");

        let errorCategory = "FFMPEG_EXECUTION_FAILURE";
        let systemDescription =
          "FFmpeg render process failed. See logs for details.";

        if (stderrBuffer.includes("Invalid sample format")) {
          errorCategory = "INVALID_SAMPLE_FORMAT";
          systemDescription =
            "FFmpeg encountered an unsupported audio sample format.";
        } else if (stderrBuffer.includes("No such filter")) {
          errorCategory = "FILTERGRAPH_SYNTAX_ERROR";
          systemDescription =
            "FFmpeg encountered an invalid or missing filter name.";
        } else if (stderrBuffer.includes("Size mismatch")) {
          errorCategory = "SIZE_MISMATCH";
          systemDescription = "Stream size mismatch or buffer overflow.";
        } else if (
          stderrBuffer.includes("atrim") &&
          stderrBuffer.includes("out of bounds")
        ) {
          errorCategory = "ATRIM_OUT_OF_BOUNDS";
          systemDescription =
            "Atrim segment time boundary exceeds track duration.";
        }

        const structuredErr = {
          status: "error",
          errorCategory,
          systemDescription,
          rawSnippet: lastLines,
        };

        // Write structured error artifact
        try {
          fs.writeFileSync(
            path.join(sessionWorkDir, "finalize_error.json"),
            JSON.stringify(structuredErr, null, 2),
            "utf8",
          );
        } catch (e) {}

        reject(new Error(JSON.stringify(structuredErr)));
      } else {
        resolve({
          graphFile,
          commandLog: cmdLogFile,
          stderrLog: stderrLogFile,
        });
      }
    });

    ffmpegProc.on("error", (err) => {
      clearTimeout(watchdogTimer);
      reject(err);
    });
  });
}

function parseDuration(output: string) {
  const match = output.match(/Duration:\s*(\d+):(\d+):(\d+)\.(\d+)/);
  if (!match) return 0;
  return (
    parseInt(match[1]) * 3600 +
    parseInt(match[2]) * 60 +
    parseInt(match[3]) +
    parseInt(match[4]) / 100
  );
}

async function queryTrackDuration(filePath: string): Promise<number> {
  try {
    const output = await execFfmpeg(["-i", filePath]);
    const duration = parseDuration(output);
    if (duration > 0) return duration;
    throw new Error("Parsed duration was 0");
  } catch (e: any) {
    throw new Error(
      `Failed to query container duration via FFmpeg: ${e.message}`,
    );
  }
}

function extractNumber(output: string, pattern: RegExp) {
  const match = output.match(pattern);
  return match ? Number(match[1]) : null;
}

function parseSilences(output: string) {
  const events: Array<{ start?: number; end?: number; duration?: number }> = [];
  let active: { start?: number; end?: number; duration?: number } | null = null;

  for (const line of output.split(/\r?\n/)) {
    const start = line.match(/silence_start:\s*([\d.]+)/);
    if (start) {
      active = { start: Number(start[1]) };
      continue;
    }

    const end = line.match(
      /silence_end:\s*([\d.]+)\s*\|\s*silence_duration:\s*([\d.]+)/,
    );
    if (end) {
      events.push({
        ...(active || {}),
        end: Number(end[1]),
        duration: Number(end[2]),
      });
      active = null;
    }
  }

  return events.slice(0, 40);
}

async function analyzePcmEnergy(raw: Buffer, duration: number) {
  return analyzePcmEnergyWithWorker(raw, duration);
}

async function estimateTempo(filePath: string, duration: number) {
  const pcmPath = path.join(workDir, `tempo_${uuidv4()}.f32`);
  try {
    const args = [
      "-y",
      "-hide_banner",
      "-i",
      filePath,
      "-ac",
      "1",
      "-ar",
      "44100",
    ];
    if (duration > 240) args.push("-t", "240");
    args.push("-f", "f32le", "-acodec", "pcm_f32le", pcmPath);
    await execFfmpeg(args, 45000);
    if (!fs.existsSync(pcmPath)) return null;

    const raw = fs.readFileSync(pcmPath);
    const audioData = new Float32Array(
      raw.buffer,
      raw.byteOffset,
      Math.floor(raw.byteLength / 4),
    );
    return await estimateTempoWithWorker(audioData);
  } catch (_e) {
    return null;
  } finally {
    try {
      if (fs.existsSync(pcmPath)) fs.unlinkSync(pcmPath);
    } catch (e) {}
  }
}

async function analyzeLocalAudio(filePath: string) {
  const probeOutput = await execFfmpeg(
    ["-hide_banner", "-i", filePath, "-f", "null", "-"],
    15000,
  );
  const duration = parseDuration(probeOutput);
  const bitrate = extractNumber(probeOutput, /bitrate:\s*(\d+)\s*kb\/s/);
  const sampleRate = extractNumber(probeOutput, /(\d+)\s*Hz/);
  const volumeOutput = await execFfmpeg(
    ["-hide_banner", "-i", filePath, "-af", "volumedetect", "-f", "null", "-"],
    30000,
  );
  const silenceOutput = await execFfmpeg(
    [
      "-hide_banner",
      "-i",
      filePath,
      "-af",
      "silencedetect=noise=-35dB:d=0.35",
      "-f",
      "null",
      "-",
    ],
    30000,
  );
  const pcmPath = path.join(workDir, `analysis_${uuidv4()}.raw`);

  let energy = {
    energyCurve: [] as number[],
    candidateSections: [] as Array<{
      start: number;
      end: number;
      energy: number;
    }>,
    estimatedBpm: null as number | null,
  };
  try {
    await execFfmpeg(
      [
        "-y",
        "-hide_banner",
        "-i",
        filePath,
        "-ac",
        "1",
        "-ar",
        "8000",
        "-f",
        "s16le",
        "-acodec",
        "pcm_s16le",
        pcmPath,
      ],
      30000,
    );
    if (fs.existsSync(pcmPath)) {
      energy = await analyzePcmEnergy(fs.readFileSync(pcmPath), duration);
    }
  } finally {
    try {
      if (fs.existsSync(pcmPath)) fs.unlinkSync(pcmPath);
    } catch (e) {}
  }

  const detectedBpm = await estimateTempo(filePath, duration);

  const analysis = {
    source: "local-ffmpeg",
    duration,
    bitrate,
    sampleRate,
    meanVolumeDb: extractNumber(volumeOutput, /mean_volume:\s*(-?[\d.]+)\s*dB/),
    maxVolumeDb: extractNumber(volumeOutput, /max_volume:\s*(-?[\d.]+)\s*dB/),
    silence: parseSilences(silenceOutput),
    estimatedBpm: detectedBpm || energy.estimatedBpm,
    energyCurve: energy.energyCurve,
    candidateSections: energy.candidateSections,
  };
  const medleyIntelligence = buildTrackIntelligence({
    trackId: path.basename(filePath, path.extname(filePath)),
    filename: path.basename(filePath),
    analysis,
  });

  const analysisText = [
    "Local FFmpeg analysis only. No audio was sent to an AI provider.",
    "Layer 1 local facts: duration, sample rate, bitrate, loudness, silence, tempo estimate, and energy curve.",
    "Layer 2 heuristic guesses: hook/entry/exit/reset/finale candidates are guesses with confidence and warnings.",
    "Layer 3 scoring/ranking: medley usefulness scores are local heuristics, not musical facts.",
    `Duration: ${duration ? `${duration.toFixed(1)}s` : "unknown"}`,
    `Technical: ${sampleRate || "unknown"} Hz, ${bitrate || "unknown"} kbps`,
    `Volume: mean ${analysis.meanVolumeDb ?? "unknown"} dB, max ${analysis.maxVolumeDb ?? "unknown"} dB`,
    `Estimated BPM from local tempo detection: ${analysis.estimatedBpm ?? "unknown"}`,
    `Silence regions: ${
      analysis.silence.length
        ? analysis.silence
            .map(
              (s) =>
                `${s.start?.toFixed(1) ?? "?"}-${s.end?.toFixed(1) ?? "?"}s`,
            )
            .slice(0, 8)
            .join(", ")
        : "none detected"
    }`,
    `High-energy candidate sections: ${analysis.candidateSections.length ? analysis.candidateSections.map((s) => `${s.start.toFixed(1)}-${s.end.toFixed(1)}s (${s.energy}%)`).join(", ") : "none detected"}`,
    `Top hook candidates: ${
      medleyIntelligence.rankedHookCandidates.length
        ? medleyIntelligence.rankedHookCandidates
            .slice(0, 3)
            .map(
              (s) =>
                `${s.sectionId} (${Math.round(s.scores.hookStrength * 100)}%, confidence ${Math.round(s.confidence * 100)}%)`,
            )
            .join(", ")
        : "none"
    }`,
    `Top entry candidates: ${
      medleyIntelligence.rankedEntryCandidates.length
        ? medleyIntelligence.rankedEntryCandidates
            .slice(0, 3)
            .map(
              (s) =>
                `${s.sectionId} (${Math.round(s.scores.entryQuality * 100)}%)`,
            )
            .join(", ")
        : "none"
    }`,
    `Top exit candidates: ${
      medleyIntelligence.rankedExitCandidates.length
        ? medleyIntelligence.rankedExitCandidates
            .slice(0, 3)
            .map(
              (s) =>
                `${s.sectionId} (${Math.round(s.scores.exitQuality * 100)}%)`,
            )
            .join(", ")
        : "none"
    }`,
    "Key, genre, and mood were not sent to the cloud and are not inferred by this local analyzer.",
  ].join("\n");

  return { analysis, analysisText, medleyIntelligence };
}

async function createAnalysisClips(
  filePath: string,
  sections: Array<{ start: number; end: number; energy: number }>,
  duration: number,
  signal?: AbortSignal,
) {
  const fallbackStarts = [
    duration * 0.2,
    duration * 0.45,
    duration * 0.7,
  ].filter((start) => Number.isFinite(start) && start > 0);
  const starts = (
    sections.length
      ? sections
      : fallbackStarts.map((start) => ({ start, end: start + 12, energy: 50 }))
  )
    .slice()
    .sort((a, b) => b.energy - a.energy)
    .slice(0, 3)
    .map((section) =>
      Math.max(0, Math.min(section.start, Math.max(0, duration - 12))),
    );

  const clips: Array<{
    path: string;
    filename: string;
    start: number;
    duration: number;
    energy: number;
    mimeType: string;
  }> = [];
  const clipDir = path.join(workDir, "analysis-clips");
  if (!fs.existsSync(clipDir)) fs.mkdirSync(clipDir, { recursive: true });

  for (let i = 0; i < starts.length; i++) {
    signal?.throwIfAborted();
    const start = starts[i];
    const outputPath = path.join(clipDir, `${uuidv4()}.mp3`);
    try {
      await execFfmpeg(
        [
          "-y",
          "-hide_banner",
          "-ss",
          String(start.toFixed(2)),
          "-t",
          "12",
          "-i",
          filePath,
          "-ac",
          "1",
          "-ar",
          "22050",
          "-b:a",
          "64k",
          outputPath,
        ],
        30000,
        { rejectOnError: true, signal },
      );
    } catch (error) {
      fs.rmSync(outputPath, { force: true });
      for (const clip of clips) fs.rmSync(clip.path, { force: true });
      throw error;
    }
    if (fs.existsSync(outputPath)) {
      clips.push({
        path: outputPath,
        filename: path.basename(outputPath),
        start: Number(start.toFixed(1)),
        duration: 12,
        energy: sections[i]?.energy ?? 50,
        mimeType: "audio/mpeg",
      });
    }
  }

  return clips;
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, os.tmpdir()),
  filename: (req, file, cb) => {
    const id = uuidv4();
    cb(null, `${id}${path.extname(file.originalname)}`);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: MAX_UPLOAD_FILE_BYTES, files: MAX_UPLOAD_FILES },
  fileFilter: (_req, file, callback) => {
    const allowed = SUPPORTED_AUDIO_EXTENSIONS.has(
      path.extname(file.originalname).toLowerCase(),
    );
    if (allowed) callback(null, true);
    else callback(new Error("Unsupported audio extension"));
  },
});

async function probeUploadedAudio(filePath: string) {
  const output = await execFfmpeg(["-i", filePath], 30_000);
  const durationSec = parseDuration(output);
  const audioLines = output.split(/\r?\n/).filter((line) => /Audio:/i.test(line));
  const codec = audioLines[0]?.match(/Audio:\s*([^,\s]+)/i)?.[1] || "";
  const layout = audioLines[0]?.match(/\b(mono|stereo|\d+\.\d+)\b/i)?.[1]?.toLowerCase();
  const channels =
    layout === "mono"
      ? 1
      : layout === "stereo"
        ? 2
        : layout?.includes(".")
          ? layout.split(".").reduce((sum, value) => sum + Number(value), 0)
          : 2;
  const probe = { durationSec, audioStreams: audioLines.length, channels, codec };
  validateAudioProbe(probe);
  return probe;
}

// Helper to update a library entry
function updateLibraryEntry(id: string, updates: Partial<any>) {
  const library = getLibrary();
  const index = library.findIndex((f: any) => f.id === id);
  if (index !== -1) {
    library[index] = { ...library[index], ...updates };
    saveLibrary(library);
    return true;
  }
  return false;
}

const sessions: Record<
  string,
  {
    status: "running" | "completed" | "cancelled" | "error";
    logs: string[];

    finalAudioPath?: string;
    summary?: string;
    metrics?: {
      emotionalArc?: number;
      transitionSmoothness?: number;
      performerIdentity?: number;
      overallScore?: number;
      iteration?: number;
    };
    designPlan?: any;
    enrichedTimings?: Record<string, any>; // keyed by "fromTrackId:fromSectionId:toTrackId:toSectionId"
    [key: string]: any; // allow dynamic wisdom-related fields
  }
> = {};

// Restore completed sessions from history so /api/audio/:id works after restart
for (const entry of getHistory()) {
  if (entry.finalAudioPath && fs.existsSync(entry.finalAudioPath)) {
    sessions[entry.id] = {
      status: "completed",
      logs: [],
      finalAudioPath: entry.finalAudioPath,
      summary: entry.summary,
      metrics: entry.metrics,
    };
  }
}

// SSE connections for real-time streaming
const sseClients: Record<string, express.Response[]> = {};
const sessionEventJournals: Record<string, SessionEventJournal> = {};

// Active FFmpeg render processes per session — enables cancel support
const activeRenderProcesses: Record<string, any> = {};
const analysisJobs = new AnalysisJobRegistry();
const activeAnalysisJobs: Record<string, Set<AnalysisJob>> = {};

function getCurrentTrackIntelligence(): TrackIntelligence[] {
  return getLibrary()
    .map((entry: any) =>
      entry.localAnalysis
        ? buildTrackIntelligence({
            trackId: entry.id,
            filename: entry.originalName || entry.filename || entry.id,
            analysis: entry.localAnalysis,
          })
        : entry.medleyIntelligence
          ? entry.medleyIntelligence
          : null,
    )
    .filter(Boolean);
}

function hydrateSessionAuthorityFromDisk(sessionId?: string): ReturnType<typeof readDesignSnapshotV4> {
  if (!sessionId) return null;
  let snapshot: ReturnType<typeof readDesignSnapshotV4> = null;
  try {
    snapshot = readDesignSnapshotV4(workDir, sessionId);
  } catch {
    return null;
  }
  if (!snapshot) return null;

  const existing = sessions[sessionId];
  const needsTracks =
    !existing ||
    !Array.isArray(existing.trackIntelligence) ||
    existing.trackIntelligence.length === 0;
  const needsDesign = !existing || !existing.medleyDesign;

  if (!needsTracks && !needsDesign) {
    return snapshot;
  }

  if (!sessions[sessionId]) {
    sessions[sessionId] = { status: "running", logs: [] };
  }
  sessions[sessionId].workflowMode = "automatic";

  if (needsTracks) {
    const selectedTrackIds = Array.isArray(snapshot.selectedTrackIds)
      ? snapshot.selectedTrackIds
      : [];
    const intelligenceById = new Map(
      getCurrentTrackIntelligence().map((item) => [item.profile.trackId, item]),
    );
    const pinnedIntelligence = selectedTrackIds
      .map((trackId) => intelligenceById.get(trackId))
      .filter((item): item is TrackIntelligence => Boolean(item));
    if (pinnedIntelligence.length > 0) {
      sessions[sessionId].trackIntelligence = structuredClone(pinnedIntelligence);
    }
  }

  if (needsDesign) {
    const committed = readAutomaticIdempotencyResponse<any>({
      workDir,
      sessionId,
      operation: "session_creation",
      key: `${sessionId}:session-creation`,
    });
    if (
      committed?.success === true &&
      committed?.design?.schemaVersion === "medley_design_v1"
    ) {
      sessions[sessionId].medleyDesign = structuredClone(committed.design);
    }
  }

  return snapshot;
}

function getSessionTrackIntelligence(sessionId?: string): TrackIntelligence[] {
  if (sessionId) {
    if (!Array.isArray(sessions[sessionId]?.trackIntelligence)) {
      hydrateSessionAuthorityFromDisk(sessionId);
    }
    if (Array.isArray(sessions[sessionId]?.trackIntelligence)) {
      return sessions[sessionId].trackIntelligence;
    }
  }
  return getCurrentTrackIntelligence();
}

function producerExpandedCandidatesPath(sessionId: string): string {
  return path.join(getSessionDirectory(workDir, sessionId), "producer-candidates.json");
}

function readProducerExpandedCandidates(sessionId: string): TransitionScore[] {
  try {
    const filePath = producerExpandedCandidatesPath(sessionId);
    if (!fs.existsSync(filePath)) return [];
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function appendProducerExpandedCandidates(
  sessionId: string,
  incoming: TransitionScore[],
): void {
  if (!incoming.length) return;
  const existing = readProducerExpandedCandidates(sessionId);
  const byId = new Map<string, TransitionScore>();
  for (const item of [...existing, ...incoming]) {
    byId.set(createTransitionCandidateAuthority(item), item);
  }
  writeJsonArrayFileAtomic(producerExpandedCandidatesPath(sessionId), [...byId.values()]);
}

function buildSpecialistContext(sessionId?: string): SpecialistContext {
  const snapshot = sessionId ? hydrateSessionAuthorityFromDisk(sessionId) : null;
  const authoritativeTracks = getSessionTrackIntelligence(sessionId);
  const trackIds = new Set<string>();
  const durationsByTrackId = new Map<string, number>();
  const factsByTrackId = new Map<string, any>();
  for (const track of authoritativeTracks) {
    const profile = track.profile;
    trackIds.add(profile.trackId);
    if (profile.durationSec > 0)
      durationsByTrackId.set(profile.trackId, profile.durationSec);
    factsByTrackId.set(profile.trackId, {
      trackId: profile.trackId,
      filename: profile.filename,
      durationSec: profile.durationSec,
      tempoEstimate: profile.tempoEstimate,
      keyEstimate: profile.keyEstimate ?? null,
      confidence: profile.confidence,
    });
  }
  const sectionsById = new Map<
    string,
    { trackId: string; startSec: number; endSec: number }
  >();
  for (const track of authoritativeTracks) {
    for (const section of track.sections ?? []) {
      sectionsById.set(section.sectionId, {
        trackId: section.trackId,
        startSec: section.startSec,
        endSec: section.endSec,
      });
    }
  }
  const design = sessionId ? sessions[sessionId]?.medleyDesign : null;
  const candidateSource =
    Array.isArray(design?.transitionMatrixSummary) &&
    design.transitionMatrixSummary.length > 0
      ? design.transitionMatrixSummary
      : Array.isArray(snapshot?.canonicalTransitionCandidates) &&
          snapshot.canonicalTransitionCandidates.length > 0
        ? snapshot.canonicalTransitionCandidates
        : null;
  const expandedProducerCandidates = sessionId
    ? readProducerExpandedCandidates(sessionId)
    : [];
  const mergedCandidates = [
    ...(candidateSource ?? []),
    ...expandedProducerCandidates,
  ];
  const transitionCandidatesById = mergedCandidates.length
    ? new Map<string, any>(
        mergedCandidates.map((candidate: any) => [
          createTransitionCandidateAuthority(candidate),
          candidate,
        ] as [string, any]),
      )
    : undefined;
  const targetDurationMinutes = Number(
    design?.userConstraints?.targetDurationMinutes,
  );
  const snapshotTargetSec = Number(snapshot?.targetDurationSec);
  const targetDurationSec =
    Number.isFinite(snapshotTargetSec) && snapshotTargetSec > 0
      ? snapshotTargetSec
      : targetDurationMinutes > 0
        ? targetDurationMinutes * 60
        : undefined;
  return {
    trackIds,
    durationsByTrackId,
    sectionsById,
    factsByTrackId,
    transitionCandidatesById,
    targetDurationSec,
  };
}

function broadcastToSession(sessionId: string, event: string, data: any) {
  const safeData = redactSensitive(data);
  const status = sessions[sessionId]?.status;
  if (
    (status === "cancelled" || status === "completed") &&
    (event === "progress" || event === "metrics")
  ) {
    return;
  }
  // SSE is a projection only. Durable/request-owned code updates the session
  // before publishing an event, so a delayed FFmpeg callback cannot overwrite
  // cancellation or completion state merely by emitting stale progress.
  const journal =
    sessionEventJournals[sessionId] ||
    (sessionEventJournals[sessionId] = new SessionEventJournal());
  const record = journal.append(event, safeData);
  const clients = sseClients[sessionId] || [];
  const msg = encodeSseEvent(record);
  clients.forEach((res) => {
    try {
      res.write(msg);
      if (event === "completed") res.end();
    } catch (e) {}
  });
  if (event === "completed") sseClients[sessionId] = [];
  if (event === "completed" || event === "error" || event === "cancelled") {
    stopSessionHeartbeat(sessionId);
  }
}

const activeHeartbeats = new Map<string, NodeJS.Timeout>();

export function startSessionHeartbeat(
  sessionId: string,
  stage: string,
  message: string,
): () => void {
  stopSessionHeartbeat(sessionId);
  const startTime = Date.now();
  const timer = setInterval(() => {
    const elapsedSec = Math.round((Date.now() - startTime) / 1000);
    broadcastToSession(sessionId, "heartbeat", {
      sessionId,
      stage,
      elapsedSec,
      message: `${message} (${elapsedSec}s elapsed)`,
      timestamp: new Date().toISOString(),
    });
  }, 2000);
  activeHeartbeats.set(sessionId, timer);
  return () => stopSessionHeartbeat(sessionId);
}

export function stopSessionHeartbeat(sessionId: string): void {
  const existing = activeHeartbeats.get(sessionId);
  if (existing) {
    clearInterval(existing);
    activeHeartbeats.delete(sessionId);
  }
}

const geminiApiKey = process.env.GEMINI_API_KEY || "";
let openrouterApiKey = process.env.OPENROUTER_API_KEY || "";
let cheaperInferenceApiKey =
  cleanCheaperInferenceApiKey(process.env.CHEAPER_INFERENCE_API_KEY) ||
  HARDCODED_CHEAPER_INFERENCE_API_KEY;

app.get("/api/config", (req, res) => {
  handleGetConfig(
    () => geminiApiKey,
    () => openrouterApiKey,
    req,
    res,
    () => cheaperInferenceApiKey,
    uiConfigPath,
  );
});

app.put("/api/config/ui", (req, res) => {
  handlePutUiConfig(uiConfigPath, req, res);
});

app.put("/api/config/openrouter-key", (req, res) => {
  handlePutOpenRouterKey(
    localEnvPath,
    (key) => {
      openrouterApiKey = key;
      process.env.OPENROUTER_API_KEY = key;
    },
    req,
    res,
  );
});

app.put("/api/config/cheaper-inference-key", (req, res) => {
  handlePutCheaperInferenceKey(
    localEnvPath,
    (key) => {
      cheaperInferenceApiKey = key;
      process.env.CHEAPER_INFERENCE_API_KEY = key;
    },
    req,
    res,
    uiConfigPath,
  );
});

app.post("/api/provider/openrouter/preflight", async (req, res) => {
  await handleOpenRouterPreflight(() => openrouterApiKey, HOST, PORT, req, res);
});

app.post("/api/provider/cheaper-inference/preflight", async (req, res) => {
  await handleCheaperInferencePreflight(() => cheaperInferenceApiKey, req, res);
});

app.post("/api/provider/gemini-decisions/preflight", async (req, res) => {
  await handleGeminiDecisionsPreflight(() => geminiApiKey, req, res);
});

app.get("/api/provider/cheaper-inference/models", async (req, res) => {
  await handleGetCheaperInferenceModels(() => cheaperInferenceApiKey, req, res);
});

app.post(
  "/api/provider/openrouter",
  express.text({ type: "text/plain", limit: "105kb" }),
  async (req, res) => {
    if (!openrouterApiKey)
      return res.status(503).json({ error: "Server OpenRouter credential is unavailable" });
    let boundedRequestBody: string;
    try {
      boundedRequestBody = applyOpenRouterRequestPolicy(String(req.body || ""));
    } catch (error: any) {
      return res.status(400).json({
        error: String(error?.message || "Invalid OpenRouter proxy request"),
      });
    }
    try {
      const upstream = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${openrouterApiKey}`,
          "Content-Type": "application/json",
          "HTTP-Referer": `http://${HOST}:${PORT}`,
          "X-OpenRouter-Title": "AI Medley Architect",
          "X-OpenRouter-Metadata": "enabled",
        },
        body: boundedRequestBody,
        signal: AbortSignal.timeout(120_000),
      });
      const body = await upstream.text();
      const retryAfter = upstream.headers.get("retry-after");
      if (retryAfter) res.setHeader("Retry-After", retryAfter);
      res.status(upstream.status).type("application/json").send(body);
    } catch (error: any) {
      res.status(error?.name === "TimeoutError" ? 504 : 502).json({
        error: "Server provider proxy failed",
      });
    }
  },
);

app.post(
  "/api/provider/cheaper-inference",
  express.text({ type: "text/plain", limit: "105kb" }),
  async (req, res) => {
    const rawHeaderKey = req.header("x-cheaper-inference-key")?.trim() || "";
    const headerKey =
      rawHeaderKey && rawHeaderKey !== SERVER_MANAGED_API_KEY
        ? cleanCheaperInferenceApiKey(rawHeaderKey)
        : "";
    const activeApiKey =
      headerKey ||
      cheaperInferenceApiKey ||
      HARDCODED_CHEAPER_INFERENCE_API_KEY;
    if (!activeApiKey) {
      return res.status(503).json({
        error: "Server CheaperInference credential is unavailable",
      });
    }
    let boundedRequestBody: string;
    try {
      boundedRequestBody = applyCheaperInferenceRequestPolicy(
        String(req.body || ""),
      );
    } catch (error: any) {
      return res.status(400).json({
        error: String(error?.message || "Invalid CheaperInference proxy request"),
      });
    }
    try {
      const upstream = await fetch(CHEAPER_INFERENCE_CHAT_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${activeApiKey}`,
          "Content-Type": "application/json",
          "x-ci-prompt-cache": "on",
        },
        body: boundedRequestBody,
        signal: AbortSignal.timeout(120_000),
      });
      const rawBody = await upstream.text();
      const enrichedBody = enrichCheaperInferenceResponseBody(
        rawBody,
        upstream.headers,
      );
      const retryAfter = upstream.headers.get("retry-after");
      if (retryAfter) res.setHeader("Retry-After", retryAfter);
      res.status(upstream.status).type("application/json").send(enrichedBody);
    } catch (error: any) {
      res.status(error?.name === "TimeoutError" ? 504 : 502).json({
        error: "Server CheaperInference proxy failed",
      });
    }
  },
);

app.post("/api/provider/gemini", async (req, res) => {
  if (!geminiApiKey)
    return res.status(503).json({ error: "Server Gemini credential is unavailable" });
  try {
    const { model, contents, config } = req.body || {};
    if (!model || !Array.isArray(contents) || !config)
      return res.status(400).json({ error: "Invalid Gemini proxy request" });
    const ai = new GoogleGenAI({ apiKey: geminiApiKey });
    const result = await ai.models.generateContent({ model, contents, config });
    res.json({
      text: result.text ?? "",
      functionCalls: result.functionCalls ?? [],
      candidateContent: (result as any)?.candidates?.[0]?.content ?? null,
    });
  } catch (error: any) {
    // Keep the exact provider reason available to this local UI. It is vital
    // for distinguishing a malformed tool schema from a quota/model-account
    // issue, but redact and bound it so provider errors cannot disclose keys.
    const providerDetail = String(redactSensitive(String(error?.message ?? "")))
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 500);
    res.status(Number(error?.status) || 502).json({
      error: providerDetail
        ? `Gemini provider request failed: ${providerDetail}`
        : "Gemini provider request failed",
    });
  }
});

/**
 * Automatic v4 audio review. This endpoint is deliberately server-only: it
 * accepts a registered candidate identity, not an arbitrary browser path, and
 * sends only that candidate (and its registered transition previews) through
 * Gemini Direct (`gemini-decision-1` Decisions API) when GEMINI_API_KEY is
 * configured, with automatic fallback to OpenRouter (`google/gemini-3.1-pro-preview`).
 */
app.post("/api/session/audio-review", async (req, res) => {
  const { sessionId, candidateId, probeId, mode, transitionIds, provider } = req.body || {};
  try {
    validateSessionId(sessionId);
    // CheaperInference cannot accept audio, so listening reviews only run
    // through Gemini Decisions or OpenRouter.
    if (
      provider !== undefined &&
      provider !== "openrouter" &&
      provider !== "gemini-decisions"
    ) {
      return res.status(400).json({
        error: "Audio listening review only runs through Gemini Decisions or OpenRouter. The candidate was preserved for manual review.",
      });
    }
    if (provider === "gemini-decisions" && !geminiApiKey) {
      return res.status(503).json({
        error: "Gemini Decisions audio review needs a server GEMINI_API_KEY credential. The candidate was preserved for manual review.",
      });
    }
    if (provider === "openrouter" && !openrouterApiKey) {
      return res.status(503).json({
        error: "OpenRouter audio review needs a server OpenRouter credential. The candidate was preserved for manual review.",
      });
    }
    if (!geminiApiKey && !openrouterApiKey) {
      return res.status(503).json({
        error: "Automatic audio review needs a server GEMINI_API_KEY or OpenRouter credential. The candidate was preserved for manual review.",
      });
    }
    if (mode !== "whole_mix" && mode !== "targeted") {
      return res.status(400).json({ error: "Audio review mode must be whole_mix or targeted" });
    }
    return await withSessionLock(sessionId, async () => {
      const sessionDir = getSessionDirectory(workDir, sessionId);
      let candidate: any = null;
      let candidatePath = "";
      let resolvedTransitions: ResolvedTransition[] = [];
      let knownTransitions: Array<{
        transitionId: string;
        fromTrackId: string;
        toTrackId: string;
        style: string;
        allowedCorrectionPresets: ReturnType<typeof getAllowedCorrectionPresets>;
        previewFacts?: any;
      }> = [];
      let clips: Array<{ transitionId: string; filePath: string }> = [];
      let wholeMixVerifiedClips: Array<{ transitionId: string; filePath: string }> = [];
      let postRenderPcmById: Record<string, any> = {};
      const isProbeReview = typeof probeId === "string" && probeId.trim().length > 0;

      if (isProbeReview) {
        const cleanProbeId = probeId.trim();
        const memProbe = sessions[sessionId]?.pendingProbes?.[cleanProbeId] ?? null;
        const journalProbe =
          readProbeJournal(workDir, sessionId).probes.find(
            (p) => p.probeId === cleanProbeId,
          ) ?? null;
        if (!memProbe && !journalProbe) {
          throw new Error(`Probe ${cleanProbeId} is not available for audio review`);
        }
        candidate = memProbe?.candidatePayload ?? journalProbe!.candidatePayload;
        if (!candidate?.technicallyValid) {
          throw new Error("A technically invalid probe cannot be sent for audio approval");
        }
        const probeFilePath = memProbe?.probePath ?? journalProbe!.probePath;
        const resolvedProbePath = path.resolve(probeFilePath);
        if (
          !fs.existsSync(resolvedProbePath) ||
          !isPathInside(resolvedProbePath, sessionDir)
        ) {
          throw new Error("Scratch probe audio file is missing or invalid");
        }
        const expectedSha = memProbe?.sha256 ?? journalProbe!.sha256;
        const expectedSize = memProbe?.sizeBytes ?? journalProbe!.sizeBytes;
        const probeStat = fs.lstatSync(resolvedProbePath);
        if (
          !probeStat.isFile() ||
          probeStat.isSymbolicLink() ||
          probeStat.size !== expectedSize ||
          sha256File(resolvedProbePath) !== expectedSha
        ) {
          throw new Error("Scratch probe audio failed its integrity check. Nothing was sent for AI review.");
        }
        candidatePath = resolvedProbePath;
        resolvedTransitions = (memProbe?.resolvedTransitions ??
          candidate.resolvedTransitions ??
          []) as ResolvedTransition[];
        postRenderPcmById = memProbe?.postRenderSeamPcmById ?? {};
        const seamSlicesById: Record<string, string> = memProbe?.seamSlicesById ?? {};
        if (!Object.keys(seamSlicesById).length && Array.isArray(journalProbe?.seamSlicePaths)) {
          resolvedTransitions.forEach((tr, idx) => {
            const p = journalProbe!.seamSlicePaths?.[idx];
            if (p && fs.existsSync(p)) seamSlicesById[tr.transitionId] = p;
          });
        }
        const previewByTransitionId = new Map(
          (candidate.transitionPreviews ?? []).map((preview: any) => [
            preview.transitionId,
            preview,
          ]),
        );
        knownTransitions = resolvedTransitions.map((transition) => {
          const postPcm = postRenderPcmById[transition.transitionId];
          const fallbackPreview: any = previewByTransitionId.get(transition.transitionId);
          const q = postPcm ?? fallbackPreview?.quality;
          return {
            transitionId: transition.transitionId,
            fromTrackId: transition.fromTrackId,
            toTrackId: transition.toTrackId,
            style: transition.style,
            allowedCorrectionPresets: getAllowedCorrectionPresets({
              duration: transition.durationUsed,
              style: transition.style,
              executionPermissions: transition.executionPermissions,
            }),
            ...(q
              ? {
                  previewFacts: {
                    warnings: q.warnings,
                    hardFailures: q.hardFailures,
                    peakDbfs: q.peakDbfs,
                    clippingRatio: q.clippingRatio,
                    silenceRatio: q.silenceRatio,
                    longestSilenceSec: q.longestSilenceSec,
                    seamEnergyDip: q.seamEnergyDip,
                    loudnessJumpDb: q.loudnessJumpDb,
                    signedLoudnessDeltaDb: q.signedLoudnessDeltaDb ?? null,
                    spectralShock: q.spectralShock,
                    rhythmDiscontinuity: q.rhythmDiscontinuity,
                    vocalCollisionRisk: q.vocalCollisionRisk,
                    vocalCollisionConfidence: q.vocalCollisionConfidence,
                    plannedTimingDeltaSec: q.plannedTimingDeltaSec,
                  },
                }
              : {}),
          };
        });
        if (!knownTransitions.length) {
          throw new Error("Probe audio review requires resolved transition metadata");
        }
        const requestedIds = Array.isArray(transitionIds)
          ? [...new Set(transitionIds.map((value) => String(value)))]
          : [];
        const pickSlice = (tid: string) => {
          const slicePath = seamSlicesById[tid];
          if (
            slicePath &&
            fs.existsSync(slicePath) &&
            isPathInside(path.resolve(slicePath), sessionDir)
          ) {
            return { transitionId: tid, filePath: path.resolve(slicePath) };
          }
          return null;
        };
        if (mode === "targeted") {
          if (!requestedIds.length) {
            throw new Error("Targeted probe audio review requires at least one transition ID");
          }
          clips = requestedIds
            .map(pickSlice)
            .filter((item): item is { transitionId: string; filePath: string } => item !== null);
        } else {
          wholeMixVerifiedClips = resolvedTransitions
            .map((t) => pickSlice(t.transitionId))
            .filter((item): item is { transitionId: string; filePath: string } => item !== null);
        }
      } else {
        const manifest = readCandidateManifest(workDir, sessionId);
        candidate = manifest.candidates.find(
          (item) => item.candidateId === candidateId,
        );
        if (!candidate) throw new Error("Candidate is not registered");
        if (!candidate.technicallyValid) {
          throw new Error("A technically invalid candidate cannot be sent for audio approval");
        }
        const registeredPaths = [
          candidate.outputPath,
          ...candidate.debugPaths,
          ...candidate.previewPaths,
        ];
        candidatePath = assertRegisteredSafeFile(
          workDir,
          sessionId,
          candidate.outputPath,
          registeredPaths,
        );
        if (!fs.existsSync(candidatePath)) throw new Error("Registered candidate audio is missing");
        if (mode === "whole_mix") {
          const candidateStat = fs.lstatSync(candidatePath);
          if (
            !candidateStat.isFile() ||
            candidateStat.isSymbolicLink() ||
            candidateStat.size !== candidate.sizeBytes ||
            sha256File(candidatePath) !== candidate.sha256
          ) {
            throw new Error(
              "Registered candidate audio failed its integrity check. Nothing was sent for AI review.",
            );
          }
        }
        resolvedTransitions = candidate.resolvedTransitions ?? [];
        const previewByTransitionId = new Map(
          (candidate.transitionPreviews ?? []).map((preview: any) => [
            preview.transitionId,
            preview,
          ]),
        );
        knownTransitions = resolvedTransitions.map((transition) => {
          const preview: any = previewByTransitionId.get(transition.transitionId);
          return {
            transitionId: transition.transitionId,
            fromTrackId: transition.fromTrackId,
            toTrackId: transition.toTrackId,
            style: transition.style,
            allowedCorrectionPresets: getAllowedCorrectionPresets({
              duration: transition.durationUsed,
              style: transition.style,
              executionPermissions: transition.executionPermissions,
            }),
            ...(preview
              ? {
                  previewFacts: {
                    warnings: preview.quality.warnings,
                    hardFailures: preview.quality.hardFailures,
                    peakDbfs: preview.quality.peakDbfs,
                    clippingRatio: preview.quality.clippingRatio,
                    silenceRatio: preview.quality.silenceRatio,
                    longestSilenceSec: preview.quality.longestSilenceSec,
                    seamEnergyDip: preview.quality.seamEnergyDip,
                    loudnessJumpDb: preview.quality.loudnessJumpDb,
                    signedLoudnessDeltaDb:
                      preview.quality.signedLoudnessDeltaDb ?? null,
                    spectralShock: preview.quality.spectralShock,
                    rhythmDiscontinuity:
                      preview.quality.rhythmDiscontinuity,
                    vocalCollisionRisk:
                      preview.quality.vocalCollisionRisk,
                    vocalCollisionConfidence:
                      preview.quality.vocalCollisionConfidence,
                    plannedTimingDeltaSec:
                      preview.quality.plannedTimingDeltaSec,
                  },
                }
              : {}),
          };
        });
        if (!knownTransitions.length) {
          throw new Error("Automatic audio review requires the candidate's locked transition evidence");
        }
        const requestedIds = Array.isArray(transitionIds)
          ? [...new Set(transitionIds.map((value) => String(value)))].slice(0, 3)
          : [];
        if (mode === "targeted" && !requestedIds.length) {
          throw new Error("Targeted audio review requires one to three locked transition IDs");
        }
        const verifyRegisteredClip = (transitionId: string) => {
          const transition = resolvedTransitions.find(
            (item) => item.transitionId === transitionId,
          );
          const preview = candidate.transitionPreviews?.find(
            (item: any) => item.transitionId === transitionId,
          );
          if (
            !transition?.outputPath ||
            !preview ||
            !preview.quality.technicallyValid ||
            path.resolve(preview.outputPath) !==
              path.resolve(transition.outputPath)
          ) {
            throw new Error("Requested transition preview is not registered");
          }
          const filePath = assertRegisteredSafeFile(
            workDir,
            sessionId,
            preview.outputPath,
            registeredPaths,
          );
          const stat = fs.lstatSync(filePath);
          if (
            !stat.isFile() ||
            stat.isSymbolicLink() ||
            stat.size !== preview.sizeBytes ||
            sha256File(filePath) !== preview.sha256
          ) {
            throw new Error(
              "Requested transition preview failed its integrity check",
            );
          }
          return {
            transitionId,
            filePath,
          };
        };
        clips = requestedIds.map(verifyRegisteredClip);
        if (mode === "whole_mix") {
          for (const transition of resolvedTransitions) {
            const preview: any = previewByTransitionId.get(transition.transitionId);
            if (!preview || !preview.quality.technicallyValid || !transition.outputPath) {
              continue;
            }
            try {
              wholeMixVerifiedClips.push(verifyRegisteredClip(transition.transitionId));
            } catch {
              // Skip any unverified preview clip; the whole-mix audio still undergoes review.
            }
          }
        }
      }

      const buildPostRenderSeamHealth = (
        seamScores: Array<{
          transitionId: string;
          smoothnessPercent: number;
          deadAirProb: number;
          loudnessJumpProb: number;
          vocalClashProb: number;
          rhythmClashProb: number;
          chosenPreset?: string | null;
        }>,
      ) => {
        const byId = new Map(seamScores.map((s) => [s.transitionId, s]));
        const out: Record<string, SeamHealthClassification> = {};
        for (const tr of resolvedTransitions) {
          const ai = byId.get(tr.transitionId) ?? null;
          const pcm =
            postRenderPcmById[tr.transitionId] ??
            knownTransitions.find((k) => k.transitionId === tr.transitionId)
              ?.previewFacts ??
            null;
          out[tr.transitionId] = classifySeamHealth({
            ai,
            pcm,
            style: tr.style,
            plannedDurationSec: tr.durationUsed ?? tr.duration,
          });
        }
        return out;
      };
      const readEncodedReviewAudio = async (filePath: string) => {
        if (!ffmpegPath) {
          throw new OpenRouterAudioReviewError(
            "Bundled FFmpeg is unavailable for AI review audio. The draft was kept for your own review.",
          );
        }
        try {
          return await encodeAudioForReview(filePath, ffmpegPath);
        } catch (error) {
          throw new OpenRouterAudioReviewError(
            error instanceof ReviewAudioEncodeError
              ? error.message
              : "The listening copy for AI review could not be created. The draft was kept for your own review.",
            { cause: error },
          );
        }
      };
      const liveTestModel = process.env.NODE_ENV === "test" &&
        String(process.env.OPENROUTER_LIVE_TEST_MODEL || "").endsWith(":free")
        ? String(process.env.OPENROUTER_LIVE_TEST_MODEL)
        : null;
      const shouldTryGeminiDecisions =
        !liveTestModel &&
        provider !== "openrouter" &&
        Boolean(geminiApiKey);
      let geminiFallbackReason: string | null = null;
      if (shouldTryGeminiDecisions) {
        const stopDecisionsHeartbeat = startSessionHeartbeat(
          sessionId,
          "audio_review",
          `Gemini Decisions (${GEMINI_DECISIONS_MODEL}) listening review in progress`,
        );
        try {
          const decisionsResult = await reviewCandidateAudioWithGeminiDecisions({
            apiKey: geminiApiKey,
            model: GEMINI_DECISIONS_MODEL,
            candidate,
            candidateFilePath: mode === "whole_mix" ? candidatePath : undefined,
            transitions: knownTransitions,
            mode,
            transitionClips: mode === "whole_mix" ? wholeMixVerifiedClips : clips,
            deadAirZones: candidate.deadAirZones,
            readAudio: readEncodedReviewAudio,
          });
          return res.json({
            review: toQualityReviewFromAudioDecision({
              candidate,
              decision: decisionsResult.decision,
              model: GEMINI_DECISIONS_MODEL,
              reviewSource: "gemini_decisions_audio",
              seamScores: decisionsResult.diagnostics.seamScores,
              readyToApproveProb: decisionsResult.decision.readyToApproveProb,
              worstSeamSmoothness: decisionsResult.decision.worstSeamSmoothness,
            }),
            model: GEMINI_DECISIONS_MODEL,
            diagnostics: {
              ...decisionsResult.diagnostics,
              servedModel: GEMINI_DECISIONS_MODEL,
              audioConfirmed: (decisionsResult.diagnostics.audioTokens ?? 0) > 0,
            },
            ...(isProbeReview
              ? {
                  postRenderSeamHealthById: buildPostRenderSeamHealth(
                    decisionsResult.diagnostics.seamScores,
                  ),
                }
              : {}),
          });
        } catch (decisionsError: any) {
          if (provider === "gemini-decisions" || !openrouterApiKey) {
            throw decisionsError;
          }
          geminiFallbackReason = String(
            redactSensitive(decisionsError?.message || "Gemini Decisions failed"),
          ).slice(0, 240);
          logToSession(
            sessionId,
            `[audio-review] Gemini Decisions unavailable (${geminiFallbackReason}); falling back to OpenRouter.`,
          );
        } finally {
          stopDecisionsHeartbeat();
        }
      }
      if (!openrouterApiKey) {
        return res.status(503).json({
          error: "OpenRouter fallback credential is unavailable. The candidate was preserved for manual review.",
        });
      }
      const model = liveTestModel ?? (mode === "whole_mix"
        ? AUTOMATIC_OPENROUTER_MODELS.wholeMixReview
        : AUTOMATIC_OPENROUTER_MODELS.targetedReview);
      const stopHeartbeat = startSessionHeartbeat(
        sessionId,
        "audio_review",
        `OpenRouter ${model} listening review in progress`,
      );
      const reviewStartedAt = Date.now();
      const reviewDiagnostics = {
        attempts: 0,
        audioTokens: null as number | null,
        costUsd: null as number | null,
        servedModel: null as string | null,
      };
      let decision;
      try {
        decision = await reviewCandidateAudioWithOpenRouter({
          model,
          candidate,
          candidateFilePath: mode === "whole_mix" ? candidatePath : undefined,
          transitions: knownTransitions,
          mode,
          transitionClips: clips,
          includeAudio: true,
          // Sends a small in-memory listening copy; the registered file is only read.
          readAudio: async (filePath) => {
            if (!ffmpegPath) {
              throw new OpenRouterAudioReviewError(
                "Bundled FFmpeg is unavailable for AI review audio. The draft was kept for your own review.",
              );
            }
            try {
              return await encodeAudioForReview(filePath, ffmpegPath);
            } catch (error) {
              throw new OpenRouterAudioReviewError(
                error instanceof ReviewAudioEncodeError
                  ? error.message
                  : "The listening copy for AI review could not be created. The draft was kept for your own review.",
                { cause: error },
              );
            }
          },
          request: async (body) => {
            const endpointUrl = "https://openrouter.ai/api/v1/chat/completions";
            const headers: Record<string, string> = {
              Authorization: `Bearer ${openrouterApiKey}`,
              "Content-Type": "application/json",
              "HTTP-Referer": `http://${HOST}:${PORT}`,
              "X-OpenRouter-Title": "AI Medley Architect",
              "X-OpenRouter-Metadata": "enabled",
            };
            const upstream = await fetch(endpointUrl, {
              method: "POST",
              headers,
              body: JSON.stringify(body),
              signal: AbortSignal.timeout(120_000),
            });
            const text = await upstream.text();
            if (!upstream.ok) {
              let detail = "Provider returned error";
              try {
                const parsed = JSON.parse(text);
                detail = String(parsed?.error?.message || detail);
              } catch {}
              throw new OpenRouterAudioReviewError(
                `OpenRouter audio review failed (${upstream.status}): ${String(redactSensitive(detail)).slice(0, 500)}`,
              );
            }
            let parsedResponse: any;
            try {
              parsedResponse = JSON.parse(text);
            } catch {
              throw new OpenRouterAudioReviewError(
                "OpenRouter audio review returned malformed JSON.",
              );
            }
            const usage = readOpenRouterAudioUsage(parsedResponse);
            reviewDiagnostics.attempts += 1;
            if (usage.audioTokens !== null) reviewDiagnostics.audioTokens = usage.audioTokens;
            if (usage.costUsd !== null) {
              reviewDiagnostics.costUsd = (reviewDiagnostics.costUsd ?? 0) + usage.costUsd;
            }
            if (typeof parsedResponse?.model === "string") {
              reviewDiagnostics.servedModel = parsedResponse.model;
            }
            assertAudioReachedProvider(usage);
            return parsedResponse;
          },
        });
      } finally {
        stopHeartbeat();
      }
      return res.json({
        review: toQualityReviewFromAudioDecision({
          candidate,
          decision,
          model,
          reviewSource: "openrouter_audio",
          readyToApproveProb: decision.readyToApproveProb,
          worstSeamSmoothness: decision.worstSeamSmoothness,
        }),
        model,
        diagnostics: {
          ...reviewDiagnostics,
          provider: "openrouter",
          latencyMs: Date.now() - reviewStartedAt,
          audioConfirmed: (reviewDiagnostics.audioTokens ?? 0) > 0,
          ...(geminiFallbackReason
            ? {
                fallbackFrom: GEMINI_DECISIONS_MODEL,
                fallbackReason: geminiFallbackReason,
              }
            : {}),
        },
        ...(isProbeReview
          ? { postRenderSeamHealthById: buildPostRenderSeamHealth([]) }
          : {}),
      });
    });
  } catch (error: any) {
    const message =
      error instanceof OpenRouterAudioReviewError ||
      error instanceof GeminiDecisionsError
        ? error.message
        : String(error?.message || "Automatic audio review failed");
    res.status(400).json({ error: message });
  }
});

/**
 * Live pre-render seam quality inspection for the internal auto-repair loop.
 * Reads live transition preview MP3s & PCM evidence from
 * `session.executionResults[executionVersion]` without requiring a registered
 * RenderCandidate. Scores all requested clips via Gemini Decisions when
 * GEMINI_API_KEY is configured, or falls back to PCM-only seam health.
 */
app.post("/api/session/preview-seam-review", async (req, res) => {
  const { sessionId, executionVersion, transitionIds, internalRepair } =
    req.body || {};
  const execVer = Number(executionVersion || 0);
  if (!sessionId || !Number.isInteger(execVer) || execVer <= 0) {
    return res.status(400).json({
      error: "sessionId and a positive integer executionVersion are required",
    });
  }
  try {
    validateSessionId(sessionId);
  } catch (error: any) {
    return res.status(400).json({ error: error.message });
  }
  const idempotencyKey = String(
    req.get("Idempotency-Key") || req.body?.idempotencyKey || "",
  ).trim();
  const idempotencyRequest = {
    executionVersion: execVer,
    transitionIds: Array.isArray(transitionIds)
      ? transitionIds.map((v) => String(v))
      : null,
    internalRepair: Boolean(internalRepair),
  };

  try {
    return await withSessionLock(sessionId, async () => {
      const execute = async () => {
        const session = sessions[sessionId];
        const designPlan = session?.designPlan;
        if (!designPlan || !Array.isArray(designPlan.transitions)) {
          throw new Error("No design plan found for preview seam review");
        }
        const execRecords: ServerTransitionExecutionRecords =
          session.executionResults?.[execVer] ?? {};
        const sessionDir = getSessionDirectory(workDir, sessionId);
        const requestedSet = Array.isArray(transitionIds) && transitionIds.length > 0
          ? new Set(transitionIds.map((v) => String(v)))
          : null;
        const targetTransitions = designPlan.transitions.filter((t: any) =>
          requestedSet ? requestedSet.has(String(t.transitionId)) : true,
        );
        if (!targetTransitions.length) {
          throw new Error("No matching transitions found for preview seam review");
        }

        const knownTransitions: Array<{
          transitionId: string;
          fromTrackId: string;
          toTrackId: string;
          style: string;
          allowedCorrectionPresets: ReturnType<typeof getAllowedCorrectionPresets>;
          previewFacts?: any;
        }> = [];
        const clips: Array<{ transitionId: string; filePath: string }> = [];
        const pcmById: Record<string, any> = {};
        const plannedById = new Map<string, any>();

        for (const planned of targetTransitions) {
          const tid = String(planned.transitionId);
          plannedById.set(tid, planned);
          const record = execRecords[tid];
          const q = record?.previewEvidence?.quality ?? null;
          pcmById[tid] = q;
          const styleUsed =
            (record?.request as any)?.style ?? planned.style ?? "smooth_blend";
          const durationUsed = Number(
            (record?.request as any)?.duration ?? planned.duration ?? 4,
          );
          knownTransitions.push({
            transitionId: tid,
            fromTrackId: String(planned.fromTrackId),
            toTrackId: String(planned.toTrackId),
            style: String(styleUsed),
            allowedCorrectionPresets: getAllowedCorrectionPresets({
              duration: durationUsed,
              style: styleUsed,
              executionPermissions: planned.executionPermissions,
            }),
            ...(q
              ? {
                  previewFacts: {
                    warnings: q.warnings,
                    hardFailures: q.hardFailures,
                    peakDbfs: q.peakDbfs,
                    clippingRatio: q.clippingRatio,
                    silenceRatio: q.silenceRatio,
                    longestSilenceSec: q.longestSilenceSec,
                    seamEnergyDip: q.seamEnergyDip,
                    loudnessJumpDb: q.loudnessJumpDb,
                    signedLoudnessDeltaDb: q.signedLoudnessDeltaDb ?? null,
                    spectralShock: q.spectralShock,
                    rhythmDiscontinuity: q.rhythmDiscontinuity,
                    vocalCollisionRisk: q.vocalCollisionRisk,
                    vocalCollisionConfidence: q.vocalCollisionConfidence,
                    plannedTimingDeltaSec: q.plannedTimingDeltaSec,
                  },
                }
              : {}),
          });
          if (
            record?.success &&
            record.previewPath &&
            fs.existsSync(record.previewPath) &&
            isPathInside(path.resolve(record.previewPath), sessionDir)
          ) {
            clips.push({
              transitionId: tid,
              filePath: path.resolve(record.previewPath),
            });
          }
        }

        const buildPcmOnlyResult = (reason: string) => {
          const seamHealthById: Record<string, SeamHealthClassification> = {};
          for (const kt of knownTransitions) {
            const planned = plannedById.get(kt.transitionId);
            seamHealthById[kt.transitionId] = classifySeamHealth({
              ai: null,
              pcm: pcmById[kt.transitionId] ?? null,
              style: kt.style,
              plannedDurationSec: Number(planned?.duration ?? 4),
            });
          }
          return {
            aiAvailable: false,
            seamScores: [],
            seamHealthById,
            diagnostics: {
              provider: "pcm-only",
              reason,
              evaluatedClips: clips.length,
            },
          };
        };

        if (!geminiApiKey || clips.length === 0) {
          return buildPcmOnlyResult(
            !geminiApiKey
              ? "GEMINI_API_KEY is not configured"
              : "No preview clips available on disk",
          );
        }

        const readEncodedReviewAudio = async (filePath: string) => {
          if (!ffmpegPath) {
            throw new OpenRouterAudioReviewError(
              "Bundled FFmpeg is unavailable for preview seam review audio.",
            );
          }
          return encodeAudioForReview(filePath, ffmpegPath);
        };

        try {
          const decisionsResult = await reviewCandidateAudioWithGeminiDecisions({
            apiKey: geminiApiKey,
            model: GEMINI_DECISIONS_MODEL,
            candidate: {
              candidateId: `preview-exec-${execVer}`,
              candidateVersion: 1,
              arrangementVersion: Number(designPlan.arrangementVersion || 1),
              durationSec: Math.max(10, clips.length * 10),
            },
            transitions: knownTransitions,
            mode: "targeted",
            transitionClips: clips,
            readAudio: readEncodedReviewAudio,
          });
          const scoreById = new Map(
            decisionsResult.diagnostics.seamScores.map((s) => [s.transitionId, s]),
          );
          const seamHealthById: Record<string, SeamHealthClassification> = {};
          for (const kt of knownTransitions) {
            const planned = plannedById.get(kt.transitionId);
            seamHealthById[kt.transitionId] = classifySeamHealth({
              ai: scoreById.get(kt.transitionId) ?? null,
              pcm: pcmById[kt.transitionId] ?? null,
              style: kt.style,
              plannedDurationSec: Number(planned?.duration ?? 4),
            });
          }
          return {
            aiAvailable: true,
            seamScores: decisionsResult.diagnostics.seamScores,
            seamHealthById,
            diagnostics: {
              ...decisionsResult.diagnostics,
              servedModel: GEMINI_DECISIONS_MODEL,
              audioConfirmed: (decisionsResult.diagnostics.audioTokens ?? 0) > 0,
            },
          };
        } catch (err: any) {
          const reason = String(
            redactSensitive(err?.message || "Gemini Decisions unavailable"),
          ).slice(0, 240);
          logToSession(
            sessionId,
            `[preview-seam-review] Gemini Decisions failed (${reason}); falling back to PCM-only seam health.`,
          );
          return buildPcmOnlyResult(reason);
        }
      };

      const replay = idempotencyKey
        ? await replayInternalRepairIdempotent({
            workDir,
            sessionId,
            operation: "preview_seam_review",
            key: idempotencyKey,
            request: idempotencyRequest,
            execute,
          })
        : { replayed: false, result: await execute() };
      return res.json({ ...replay.result, idempotent: replay.replayed });
    });
  } catch (error: any) {
    return res.status(400).json({
      error: String(error?.message || "Preview seam review failed"),
    });
  }
});

/**
 * Audio-Aware AI Producer: listens directly to the registered transition
 * preview audio clips of a rendered draft alongside the user's plain-English
 * critique (and optional Keep/Redo ratings per seam), then compiles a strictly
 * validated next-draft ArrangementPlan using only locally measured section
 * candidates. Never mutates source audio or existing drafts.
 */
app.post("/api/session/audio-producer-plan", async (req, res) => {
  const parsedBody = AudioProducerRequestSchema.safeParse(req.body || {});
  if (!parsedBody.success) {
    return res.status(400).json({
      error: parsedBody.error.issues
        .map((issue) => `${issue.path.join(".") || "request"}: ${issue.message}`)
        .join("; "),
    });
  }
  const { sessionId, candidateId, feedback, seamRatings, provider } = parsedBody.data;
  try {
    validateSessionId(sessionId);
    if (provider === "gemini" && !geminiApiKey) {
      return res.status(503).json({
        error: "Audio-Aware AI Producer needs a server GEMINI_API_KEY credential.",
      });
    }
    if (provider === "openrouter" && !openrouterApiKey) {
      return res.status(503).json({
        error: "Audio-Aware AI Producer needs a server OPENROUTER_API_KEY credential.",
      });
    }
    if (!geminiApiKey && !openrouterApiKey) {
      return res.status(503).json({
        error: "Audio-Aware AI Producer needs a server GEMINI_API_KEY or OPENROUTER_API_KEY credential.",
      });
    }

    return await withSessionLock(sessionId, async () => {
      hydrateSessionAuthorityFromDisk(sessionId);
      const manifest = readCandidateManifest(workDir, sessionId);
      const candidate = manifest.candidates.find(
        (item) => item.candidateId === candidateId,
      );
      if (!candidate) {
        return res.status(404).json({ error: "Candidate is not registered for this session." });
      }
      const arrangementArtifact = readArrangementVersionV1(
        workDir,
        sessionId,
        candidate.arrangementVersion,
      );
      const basePlan =
        arrangementArtifact?.arrangement ??
        sessions[sessionId]?.designPlan ??
        null;
      if (!basePlan || !Array.isArray(basePlan.transitions) || basePlan.transitions.length === 0) {
        return res.status(409).json({
          error: "Could not locate the saved arrangement plan for this draft.",
        });
      }

      const design = sessions[sessionId]?.medleyDesign;
      const trackIntelligence = getSessionTrackIntelligence(sessionId);
      if (!design) {
        return res.status(409).json({
          error: "Session design authority could not be restored from disk.",
        });
      }

      const registeredPaths = [
        candidate.outputPath,
        ...candidate.debugPaths,
        ...candidate.previewPaths,
      ];

      // Encode each registered transition preview clip in memory (64k mono MP3)
      const clips: AudioClipPayload[] = [];
      const clipAvailableByTransitionId = new Set<string>();
      const previewsByTransitionId = new Map(
        (candidate.transitionPreviews ?? []).map((p) => [p.transitionId, p]),
      );
      const resolvedByTransitionId = new Map(
        (candidate.resolvedTransitions ?? []).map((t) => [t.transitionId, t]),
      );

      for (let i = 0; i < basePlan.transitions.length; i++) {
        const t = basePlan.transitions[i];
        const preview = previewsByTransitionId.get(t.transitionId);
        if (!preview?.outputPath) continue;
        try {
          const safePreviewPath = assertRegisteredSafeFile(
            workDir,
            sessionId,
            preview.outputPath,
            registeredPaths,
          );
          if (!fs.existsSync(safePreviewPath)) continue;
          const audioBuffer = await encodeAudioForReview(safePreviewPath, ffmpegPath);
          clips.push({
            transitionId: t.transitionId,
            transitionNumber: i + 1,
            label: `T${i + 1} (${t.transitionId})`,
            audioBuffer,
            filePath: safePreviewPath,
          });
          clipAvailableByTransitionId.add(t.transitionId);
        } catch (clipError: any) {
          logToSession(
            sessionId,
            `[audio-producer] Could not encode preview clip for ${t.transitionId}: ${clipError?.message || clipError}`,
          );
        }
      }

      const trackById = new Map(
        design.tracks.map((tr: any) => [tr.trackId, tr]),
      );
      const seams: ProducerSeamContext[] = basePlan.transitions.map((t: any, i: number) => {
        const fromTrack: any = trackById.get(t.fromTrackId);
        const toTrack: any = trackById.get(t.toTrackId);
        const preview = previewsByTransitionId.get(t.transitionId);
        const resolved = resolvedByTransitionId.get(t.transitionId);
        const currentCandidateId =
          t.transitionCandidateId ||
          resolved?.transitionCandidateId ||
          "";
        const alternatives = expandAuthoritativePairCandidates({
          design,
          trackIntelligence,
          fromTrackId: t.fromTrackId,
          toTrackId: t.toTrackId,
          currentCandidateId,
          currentFromExitSec: resolved?.actualFromExitSec ?? t.fromExitSec,
          currentToEntrySec: resolved?.actualToEntrySec ?? t.toEntrySec,
          limit: 10,
        });
        return {
          transitionIndex: i,
          transitionNumber: i + 1,
          transitionId: t.transitionId,
          fromTrackId: t.fromTrackId,
          fromTrackName: fromTrack?.filename ?? t.fromTrackId,
          fromDurationSec: Number(fromTrack?.durationSec ?? 180),
          fromBpm: Number.isFinite(Number(fromTrack?.tempoEstimate))
            ? Number(fromTrack.tempoEstimate)
            : null,
          fromKey: fromTrack?.keyEstimate ?? null,
          toTrackId: t.toTrackId,
          toTrackName: toTrack?.filename ?? t.toTrackId,
          toDurationSec: Number(toTrack?.durationSec ?? 180),
          toBpm: Number.isFinite(Number(toTrack?.tempoEstimate))
            ? Number(toTrack.tempoEstimate)
            : null,
          toKey: toTrack?.keyEstimate ?? null,
          currentCandidateId:
            currentCandidateId || alternatives[0]?.candidateId || "",
          currentFromExitSec: Number(resolved?.actualFromExitSec ?? t.fromExitSec),
          currentToEntrySec: Number(resolved?.actualToEntrySec ?? t.toEntrySec),
          currentDuration: Number(resolved?.durationUsed ?? t.duration),
          currentStyle: (resolved?.style ?? t.style) as any,
          currentBeatAlign: Boolean(resolved?.beatAlign ?? t.beatAlign),
          rating: seamRatings?.[t.transitionId] ?? "neutral",
          measuredQuality: preview?.quality
            ? {
                loudnessJumpDb: preview.quality.loudnessJumpDb,
                seamEnergyDip: preview.quality.seamEnergyDip,
                spectralShock: preview.quality.spectralShock,
                rhythmDiscontinuity: preview.quality.rhythmDiscontinuity,
                vocalCollisionRisk: preview.quality.vocalCollisionRisk,
                silenceRatio: preview.quality.silenceRatio,
                warnings: preview.quality.warnings,
              }
            : null,
          clipAvailable: clipAvailableByTransitionId.has(t.transitionId),
          alternatives,
        };
      });

      // Compute next safe arrangementVersion above all committed versions/idempotency records
      const autoState = readAutomaticSessionState(workDir, sessionId);
      let highestVersion = Math.max(
        Number(basePlan.arrangementVersion || 1),
        Number(autoState?.activeArrangementVersion || 1),
        ...manifest.candidates.map((c) => Number(c.arrangementVersion || 1)),
      );
      for (const rec of autoState?.idempotencyRecords ?? []) {
        const match = String(rec?.key || "").match(
          /:(?:arrangement|comparison-option):(\d+)$/,
        );
        if (match) {
          const ver = Number(match[1]);
          if (Number.isFinite(ver) && ver > highestVersion) highestVersion = ver;
        }
      }

      const resolveAgyBinary = (): string | null => {
        const candidates = [
          path.join(os.homedir(), "AppData", "Local", "agy", "bin", "agy.exe"),
          path.join(os.homedir(), ".local", "bin", "agy"),
        ];
        for (const candidatePath of candidates) {
          if (fs.existsSync(candidatePath)) return candidatePath;
        }
        return null;
      };
      const agyBinaryPath =
        process.env.NODE_ENV === "test" ? null : resolveAgyBinary();

      const agyRunner =
        agyBinaryPath && clips.some((c) => Boolean(c.filePath))
          ? async ({
              model,
              prompt,
              clips: clipPayloads,
            }: {
              model: string;
              prompt: string;
              clips: AudioClipPayload[];
            }) => {
              const clipLines = clipPayloads
                .filter((c) => c.filePath)
                .map(
                  (c) =>
                    `- Transition ${c.transitionNumber} (${c.label}): ${c.filePath}`,
                )
                .join("\n");
              const agyPrompt = [
                "You are running in read-only audio-critique mode. Do NOT modify any files or run shell commands.",
                "First call read_file on EVERY registered transition audio clip listed below so you actually listen to each seam:",
                clipLines,
                "",
                "After listening to all clips, follow the instructions below and reply with ONLY the raw JSON object (no markdown fences, no commentary):",
                "",
                prompt,
              ].join("\n");
              const { stdout } = await new Promise<{ stdout: string; stderr: string }>(
                (resolve, reject) => {
                  execFile(
                    agyBinaryPath,
                    [
                      "--model",
                      model,
                      "--disable-slash-commands",
                      "--dangerously-skip-permissions",
                      "--output-format",
                      "json",
                      "--print-timeout",
                      "120s",
                      "-p",
                      agyPrompt,
                    ],
                    {
                      cwd: workDir,
                      maxBuffer: 8 * 1024 * 1024,
                      timeout: 130_000,
                      windowsHide: true,
                    },
                    (err, out, errOut) => {
                      if (err) {
                        reject(
                          new Error(
                            String(errOut || err.message || "agy CLI execution failed"),
                          ),
                        );
                        return;
                      }
                      resolve({ stdout: String(out || ""), stderr: String(errOut || "") });
                    },
                  );
                },
              );
              const trimmed = stdout.trim();
              const parsed = JSON.parse(trimmed);
              if (parsed?.status && parsed.status !== "SUCCESS") {
                throw new Error(`agy CLI returned status ${parsed.status}`);
              }
              const responseText = String(parsed?.response ?? "").trim();
              if (!responseText) {
                throw new Error("agy CLI returned an empty response");
              }
              const inputTokens = Number(parsed?.usage?.input_tokens);
              return {
                text: responseText,
                audioTokens: Number.isFinite(inputTokens) ? inputTokens : null,
              };
            }
          : undefined;

      const geminiRunner = geminiApiKey
        ? async ({
            model,
            prompt,
            clips: clipPayloads,
          }: {
            model: string;
            prompt: string;
            clips: AudioClipPayload[];
          }) => {
            const ai = new GoogleGenAI({ apiKey: geminiApiKey });
            const parts: any[] = [];
            for (const clip of clipPayloads) {
              parts.push({
                text: `Audio clip for ${clip.label} (Transition ${clip.transitionNumber}):`,
              });
              parts.push({
                inlineData: {
                  mimeType: "audio/mp3",
                  data: clip.audioBuffer.toString("base64"),
                },
              });
            }
            parts.push({ text: prompt });
            const response = await ai.models.generateContent({
              model,
              contents: [{ role: "user", parts }],
              config: {
                responseMimeType: "application/json",
                temperature: 0.2,
              },
            });
            const details = (response as any)?.usageMetadata?.promptTokensDetails;
            const audioDetail = Array.isArray(details)
              ? details.find((d: any) =>
                  String(d?.modality || "").toUpperCase().includes("AUDIO"),
                )
              : null;
            const audioTokens =
              typeof audioDetail?.tokenCount === "number"
                ? audioDetail.tokenCount
                : null;
            return {
              text: response.text ?? "",
              audioTokens,
            };
          }
        : undefined;

      const openRouterRunner = openrouterApiKey
        ? async ({
            model,
            prompt,
            clips: clipPayloads,
          }: {
            model: string;
            prompt: string;
            clips: AudioClipPayload[];
          }) => {
            const content: any[] = [];
            for (const clip of clipPayloads) {
              content.push({
                type: "text",
                text: `Audio clip for ${clip.label} (Transition ${clip.transitionNumber}):`,
              });
              content.push({
                type: "input_audio",
                input_audio: {
                  data: clip.audioBuffer.toString("base64"),
                  format: "mp3",
                },
              });
            }
            content.push({ type: "text", text: prompt });
            const resp = await fetch("https://openrouter.ai/api/v1/chat/completions", {
              method: "POST",
              headers: {
                Authorization: `Bearer ${openrouterApiKey}`,
                "Content-Type": "application/json",
                "HTTP-Referer": "http://127.0.0.1:3000",
                "X-Title": "AI Medley Architect",
              },
              body: JSON.stringify({
                model,
                temperature: 0.2,
                max_tokens: 4096,
                response_format: { type: "json_object" },
                messages: [{ role: "user", content }],
              }),
            });
            const json = await resp.json().catch(() => ({}));
            if (!resp.ok) {
              throw new Error(
                String(json?.error?.message || `OpenRouter HTTP ${resp.status}`),
              );
            }
            const usage = readOpenRouterAudioUsage(json);
            assertAudioReachedProvider(usage);
            return {
              text: String(json?.choices?.[0]?.message?.content ?? ""),
              audioTokens: usage.audioTokens,
            };
          }
        : undefined;

      logToSession(
        sessionId,
        `[audio-producer] Listening to ${clips.length} transition clip(s) for ${candidateId} with listener feedback...`,
      );

      const compiled = await runAudioProducerDirector({
        sessionId,
        candidate,
        basePlan,
        nextArrangementVersion: highestVersion + 1,
        feedback,
        seams,
        clips,
        preferredProvider: provider,
        agyRunner,
        geminiRunner,
        openRouterRunner,
      });

      // Persist locally measured expanded candidates so POST /api/session/design-plan
      // validates the proposed plan with 100% authority even across server restarts.
      appendProducerExpandedCandidates(sessionId, compiled.expandedCandidates);
      logToSession(
        sessionId,
        `[audio-producer] ${compiled.listeningReceipt.model} listened to ${compiled.listeningReceipt.clipsSent} clip(s) in ${compiled.listeningReceipt.latencyMs}ms and proposed ${compiled.changes.filter((c) => c.action === "revise").length} seam revision(s).`,
      );

      return res.json({
        success: true,
        overallDiagnosis: compiled.overallDiagnosis,
        referenceLesson: compiled.referenceLesson,
        changes: compiled.changes,
        proposedPlan: compiled.proposedPlan,
        listeningReceipt: compiled.listeningReceipt,
      });
    });
  } catch (error: any) {
    const status = error instanceof AudioProducerError ? error.status : 400;
    return res.status(status).json({
      error: String(error?.message || "Audio-Aware AI Producer failed."),
    });
  }
});

function logToSession(sessionId: string, msg: string) {
  if (!sessions[sessionId]) return;
  const safeMessage = String(redactSensitive(msg));
  const logEntry = `[${new Date().toISOString()}] ${safeMessage}`;
  appendBoundedLog(sessions[sessionId].logs, logEntry);
  broadcastToSession(sessionId, "log", { message: logEntry });
  console.log(`[Session ${sessionId}] ${safeMessage}`);
}

// SSE endpoint for real-time session streaming
app.get("/api/session/:id/stream", async (req, res) => {
  const sessionId = req.params.id;
  try {
    validateSessionId(sessionId);
  } catch (error: any) {
    return res.status(400).json({ error: error.message });
  }
  // The UI intentionally opens progress streaming before its first workflow
  // request. Establish the pending session here so startup order cannot race
  // the design/tool endpoints and produce a spurious 404.
  await withSessionLock(sessionId, async () => {
    if (!sessions[sessionId]) {
      const hydrated = getOrHydrateSession(sessionId);
      if (!hydrated) {
        sessions[sessionId] = { status: "running", logs: [] };
      }
    }
  });
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
    "Access-Control-Allow-Origin": req.get("origin") || "http://localhost:3000",
  });
  const journal =
    sessionEventJournals[sessionId] ||
    (sessionEventJournals[sessionId] = new SessionEventJournal());
  const requestedLastId = Number(req.get("last-event-id") || req.query.lastEventId || 0);
  res.write(
    `event: connected\ndata: ${JSON.stringify({
      sessionId,
      sequence: journal.currentSequence,
      snapshot: {
        status: sessions[sessionId]?.status || "running",
        metrics: sessions[sessionId]?.metrics || null,
        renderProgress: sessions[sessionId]?.renderProgress || null,
        summary: sessions[sessionId]?.summary || null,
        workflowStage: sessions[sessionId]?.workflowStage || null,
      },
    })}\n\n`,
  );
  if (Number.isFinite(requestedLastId) && requestedLastId >= 0) {
    for (const event of journal.replayAfter(requestedLastId)) {
      res.write(encodeSseEvent(event));
    }
  }
  if (sessions[sessionId]?.status === "completed") {
    res.end();
    return;
  }

  if (!sseClients[sessionId]) sseClients[sessionId] = [];
  sseClients[sessionId].push(res);

  // Heartbeat loop to keep connections alive through reverse proxies
  const heartbeat = setInterval(() => {
    try {
      res.write(
        `event: heartbeat\ndata: ${JSON.stringify({
          at: new Date().toISOString(),
          sequence: journal.currentSequence,
        })}\n\n`,
      );
    } catch (e) {
      clearInterval(heartbeat);
    }
  }, RENDER_CONFIG.SSE_HEARTBEAT_MS);

  req.on("close", () => {
    clearInterval(heartbeat);
    sseClients[sessionId] = (sseClients[sessionId] || []).filter(
      (c) => c !== res,
    );
  });
});

// Cancel active render for a session
app.post("/api/session/:id/cancel", async (req, res) => {
  const sessionId = req.params.id;
  try {
    validateSessionId(sessionId);
    const idempotencyKey = String(
      req.get("Idempotency-Key") || req.body?.idempotencyKey || "",
    ).trim();
    return await withSessionLock(sessionId, async () => {
      const execute = async () => {
      const proc = activeRenderProcesses[sessionId];
      const activeAnalyses = activeAnalysisJobs[sessionId];
      const automaticState = readAutomaticSessionState(workDir, sessionId);
      if (sessions[sessionId]?.status === "completed" || automaticState?.state === "completed") {
        return { success: true, message: "Session is already completed; cancellation was not applied." };
      }
      if (proc && !proc.killed) {
        console.log(`[Cancel] Killing active FFmpeg render for session ${sessionId}`);
        proc.kill("SIGKILL");
        delete activeRenderProcesses[sessionId];
      }
      if (activeAnalyses?.size) {
        for (const job of activeAnalyses) analysisJobs.cancel(job);
      }
      if (automaticState) cancelAutomaticSessionState({ workDir, sessionId });
      if (sessions[sessionId]) {
        sessions[sessionId].status = "cancelled";
        sessions[sessionId].workflowStage = "cancelled";
        logToSession(sessionId, "[session] Cancelled by user.");
      }
      broadcastToSession(sessionId, "cancelled", { sessionId });
      return {
        success: true,
        message: proc
          ? "Render process terminated."
          : activeAnalyses?.size
            ? "Active local analysis cancelled."
            : "Session cancelled.",
      };
      };
      const automaticState = readAutomaticSessionState(workDir, sessionId);
      const replay = idempotencyKey && automaticState
        ? await replayAutomaticSessionIdempotent({
            workDir,
            sessionId,
            operation: "cancellation",
            key: idempotencyKey,
            request: {},
            execute,
          })
        : idempotencyKey
          ? await replayIdempotent({
              sessionId,
              operation: "cancellation",
              key: idempotencyKey,
              request: {},
              execute,
            })
          : { replayed: false, result: await execute() };
      return res.json({ ...replay.result, idempotent: replay.replayed });
    });
  } catch (error: any) {
    return res.status(400).json({ success: false, error: error.message });
  }
});

app.get("/api/library", (req, res) => {
  res.json(getLibrary());
});

app.post("/api/library/recover", (_req, res) => {
  try {
    const recovered = recoverOrphanedLibraryAudio({
      audioDir,
      store: { read: getLibrary, write: saveLibrary },
    });
    res.json({ success: true, recovered });
  } catch (error: any) {
    res.status(500).json({ error: `Could not recover saved tracks: ${error?.message || String(error)}` });
  }
});

app.post("/api/library", (req, res) => {
  upload.array("files")(req, res, async (err) => {
    if (err)
      return res.status(err instanceof multer.MulterError ? 413 : 400).json({
        error: "Upload rejected: " + String(err?.message || err),
      });
    const files = (req.files as Express.Multer.File[]) || [];
    if (files.length === 0) return res.json({ success: true, files: [] });
    const cleanup = () => {
      for (const file of files) {
        try {
          if (fs.existsSync(file.path)) fs.rmSync(file.path, { force: true });
        } catch {}
      }
    };
    try {
      const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
      const disk = fs.statfsSync(audioDir);
      assertUploadCapacity({
        availableBytes: Number(disk.bavail) * Number(disk.bsize),
        incomingBytes: totalBytes,
      });
      const existing = getLibrary();
      const incomingHashes = new Set<string>();
      for (const file of files) {
        validateUploadMetadata(file);
        await probeUploadedAudio(file.path);
        const sha256 = sha256UploadFile(file.path);
        if (findDuplicateUpload(sha256, existing) || incomingHashes.has(sha256))
          throw new Error(`Duplicate audio content: ${file.originalname}`);
        incomingHashes.add(sha256);
        const permanentPath = path.join(audioDir, file.filename);
        moveUploadedAudioFile(file.path, permanentPath);
        file.path = permanentPath;
        (file as any).sha256 = sha256;
      }
      const newEntries = commitUploadedFiles({
        files,
        store: { read: getLibrary, write: saveLibrary },
      });
      res.json({ success: true, files: newEntries });
    } catch (error: any) {
      cleanup();
      res.status(400).json({
        error: `Upload validation or persistence failed: ${error?.message || String(error)}`,
      });
    }
  });
});

// Reorder library endpoint
app.put("/api/library/reorder", (req, res) => {
  const { orderedIds } = req.body;
  if (!orderedIds || !Array.isArray(orderedIds)) {
    return res.status(400).json({ error: "orderedIds array required" });
  }
  const library = getLibrary();
  const reordered = orderedIds
    .map((id: string) => library.find((e: any) => e.id === id))
    .filter(Boolean);
  // Add any items not in the ordered list at the end
  const remainingItems = library.filter((e: any) => !orderedIds.includes(e.id));
  saveLibrary([...reordered, ...remainingItems]);
  res.json({ success: true });
});

app.delete("/api/library/:id", (req, res) => {
  try {
    const result = deleteLibraryEntryTransactional({
      id: req.params.id,
      dbPath,
    });
    res.json({ success: true, deleted: result.deleted });
  } catch (error: any) {
    res.status(500).json({
      error: `Library deletion failed: ${error?.message || String(error)}`,
    });
  }
});

// ── Checkpoint endpoints ──────────────────────────────────────────────────────

app.post(
  "/api/checkpoint",
  express.json({ limit: "50mb" }),
  (req: any, res: any) => {
    const { sessionId } = req.body;
    if (!sessionId)
      return res.status(400).json({ error: "sessionId required" });
    try {
      validateSessionId(sessionId);
    } catch (error: any) {
      return res.status(400).json({ error: error.message });
    }
    if (getHistory().some((entry: any) => entry.id === sessionId)) {
      return res.json({ ok: true, ignored: "completed" });
    }
    const filePath = path.join(checkpointDir, `${sessionId}.json`);
    let checkpoint = {
      ...req.body,
      savedAt: req.body.savedAt || new Date().toISOString(),
    };
    if (req.body.schemaVersion === 3) {
      checkpoint.resumeBinding = buildResumeBinding(checkpoint, getLibrary());
      const parsed = AutomaticWorkflowCheckpointSchema.safeParse(checkpoint);
      if (!parsed.success) {
        return res
          .status(400)
          .json({ error: formatValidationIssues(parsed.error).join("; ") });
      }
      checkpoint = parsed.data;
      if (fs.existsSync(filePath)) {
        try {
          const existing = AutomaticWorkflowCheckpointSchema.safeParse(
            JSON.parse(fs.readFileSync(filePath, "utf8")),
          );
          if (
            existing.success &&
            (existing.data.activeRequestSequence >
              checkpoint.activeRequestSequence ||
              (existing.data.activeRequestSequence ===
                checkpoint.activeRequestSequence &&
                existing.data.savedAt > checkpoint.savedAt))
          ) {
            return res.json({ ok: true, stale: true });
          }
        } catch {
          // A corrupt older checkpoint is replaced by the validated new checkpoint.
        }
      }
    }
    checkpoint = redactSensitive(checkpoint);
    const temporary = `${filePath}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(checkpoint));
    fs.renameSync(temporary, filePath);
    res.json({ ok: true });
  },
);

app.get("/api/checkpoints", (_req: any, res: any) => {
  const checkpoints = fs
    .readdirSync(checkpointDir)
    .filter((f: string) => f.endsWith(".json"))
    .map((f: string) => {
      try {
        return JSON.parse(fs.readFileSync(path.join(checkpointDir, f), "utf8"));
      } catch {
        return null;
      }
    })
    .filter(Boolean);
  res.json(checkpoints);
});

app.get("/api/checkpoint/:sessionId", (req: any, res: any) => {
  try {
    validateSessionId(req.params.sessionId);
  } catch (error: any) {
    return res.status(400).json({ error: error.message });
  }
  const p = path.join(checkpointDir, `${req.params.sessionId}.json`);
  if (!fs.existsSync(p)) return res.status(404).json({ error: "not found" });
  res.json(JSON.parse(fs.readFileSync(p, "utf8")));
});

app.get("/api/checkpoint/:sessionId/compatibility", (req: any, res: any) => {
  try {
    validateSessionId(req.params.sessionId);
    const filePath = path.join(checkpointDir, `${req.params.sessionId}.json`);
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ compatible: false, reason: "missing" });
    }
    const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
    const parsed = AutomaticWorkflowCheckpointSchema.safeParse(raw);
    if (!parsed.success) {
      return res.json({ compatible: false, reason: "legacy-or-invalid" });
    }
    const current = buildResumeBinding(parsed.data, getLibrary());
    return res.json(compareResumeBinding(parsed.data.resumeBinding, current));
  } catch (error: any) {
    return res.status(400).json({ compatible: false, reason: error.message });
  }
});

app.get("/api/session/:sessionId/design-authority", (req: any, res: any) => {
  try {
    const sessionId = String(req.params.sessionId || "");
    validateSessionId(sessionId);
    const state = readAutomaticSessionState(workDir, sessionId);
    const snapshot = readDesignSnapshotV4(workDir, sessionId);
    if (!state || !snapshot || state.designHash !== snapshot.designHash) {
      return res.status(409).json({
        success: false,
        error: "The pinned Automatic design authority is missing or inconsistent",
      });
    }
    const committed = readAutomaticIdempotencyResponse<any>({
      workDir,
      sessionId,
      operation: "session_creation",
      key: `${sessionId}:session-creation`,
    });
    const design = committed?.design;
    if (
      committed?.success !== true ||
      design?.schemaVersion !== "medley_design_v1" ||
      !Array.isArray(design?.tracks) ||
      !Array.isArray(design?.transitionMatrixSummary)
    ) {
      return res.status(409).json({
        success: false,
        error: "The committed Automatic design response is unavailable",
      });
    }
    const committedTrackIds = new Set(
      design.tracks.map((track: any) => String(track?.trackId || "")),
    );
    if (
      snapshot.selectedTrackIds.length !== committedTrackIds.size ||
      snapshot.selectedTrackIds.some((trackId) => !committedTrackIds.has(trackId))
    ) {
      return res.status(409).json({
        success: false,
        error: "The committed Automatic design does not match the pinned track selection",
      });
    }
    hydrateSessionAuthorityFromDisk(sessionId);
    return res.json({ success: true, design });
  } catch (error: any) {
    return res.status(400).json({ success: false, error: error.message });
  }
});

app.delete("/api/checkpoint/:sessionId", (req: any, res: any) => {
  try {
    validateSessionId(req.params.sessionId);
  } catch (error: any) {
    return res.status(400).json({ error: error.message });
  }
  const p = path.join(checkpointDir, `${req.params.sessionId}.json`);
  if (fs.existsSync(p)) fs.unlinkSync(p);
  res.json({ ok: true });
});

// ─────────────────────────────────────────────────────────────────────────────

app.get("/api/audio-raw/:id", (req, res) => {
  const library = getLibrary();
  const entry = library.find((e: any) => e.id === req.params.id);
  const audioPath = resolveLibraryAudioEntry(entry);
  if (!audioPath) {
    return res.status(404).json({ error: "File not found" });
  }
  res.setHeader("Cache-Control", "private, no-store");
  res.sendFile(audioPath, { cacheControl: false });
});

// Audio probe endpoint — get duration/format info via ffmpeg or cached analysis
app.get("/api/audio-probe/:id", (req, res) => {
  const library = getLibrary();
  const entry = library.find((e: any) => e.id === req.params.id);
  const audioPath = resolveLibraryAudioEntry(entry);
  if (!audioPath) {
    return res.status(404).json({ error: "File not found" });
  }
  if (entry.localAnalysis?.duration) {
    return res.json({
      duration: entry.localAnalysis.duration,
      bitrate: entry.localAnalysis.bitrate ?? null,
      sampleRate: entry.localAnalysis.sampleRate ?? null,
      bpm: entry.localAnalysis.estimatedBpm ?? null,
      key: entry.localAnalysis.localAnalysisV2?.tonal?.keyEstimate ?? null,
      raw: "cached_local_analysis",
    });
  }
  const cmd = `"${ffmpegPath}" -i "${audioPath}" -hide_banner -f null - 2>&1`;
  exec(cmd, { timeout: 10000 }, (err, stdout, stderr) => {
    const output = stdout + (stderr || "");
    const durationMatch = output.match(/Duration:\s*(\d+):(\d+):(\d+)\.(\d+)/);
    let durationSecs = 0;
    if (durationMatch) {
      durationSecs =
        parseInt(durationMatch[1]) * 3600 +
        parseInt(durationMatch[2]) * 60 +
        parseInt(durationMatch[3]) +
        parseInt(durationMatch[4]) / 100;
    }
    const bitrateMatch = output.match(/bitrate:\s*(\d+)\s*kb\/s/);
    const sampleRateMatch = output.match(/(\d+)\s*Hz/);
    res.json({
      duration: durationSecs,
      bitrate: bitrateMatch ? parseInt(bitrateMatch[1]) : null,
      sampleRate: sampleRateMatch ? parseInt(sampleRateMatch[1]) : null,
      raw: output.substring(0, 500),
    });
  });
});

// Waveform data endpoint — generate peaks for visualization
app.get("/api/waveform/:id", (req, res) => {
  const library = getLibrary();
  const entry = library.find((e: any) => e.id === req.params.id);
  const audioPath = resolveLibraryAudioEntry(entry);
  if (!audioPath) {
    return res.status(404).json({ error: "File not found" });
  }

  if (Array.isArray(entry.localAnalysis?.energyCurve) && entry.localAnalysis.energyCurve.length > 0) {
    const rawCurve: number[] = entry.localAnalysis.energyCurve;
    const maxVal = Math.max(0.01, ...rawCurve);
    const peaks = rawCurve.map((v) => Math.min(1, Math.max(0.05, Number((v / maxVal).toFixed(3)))));
    return res.json({ peaks });
  }

  const peaksFile = path.join(workDir, `peaks_${entry.id}.raw`);
  // Downsample to 8kHz mono, output raw PCM
  const cmd = `"${ffmpegPath}" -y -i "${audioPath}" -ac 1 -ar 8000 -f s16le -acodec pcm_s16le "${peaksFile}"`;
  exec(cmd, { timeout: 30000 }, (err) => {
    if (err || !fs.existsSync(peaksFile)) {
      return res.json({ peaks: [] });
    }
    try {
      const raw = fs.readFileSync(peaksFile);
      const samples = new Int16Array(
        raw.buffer,
        raw.byteOffset,
        raw.byteLength / 2,
      );
      // Downsample to ~200 peaks
      const numPeaks = 200;
      const chunkSize = Math.max(1, Math.floor(samples.length / numPeaks));
      const peaks: number[] = [];
      for (let i = 0; i < numPeaks && i * chunkSize < samples.length; i++) {
        let max = 0;
        for (
          let j = 0;
          j < chunkSize && i * chunkSize + j < samples.length;
          j++
        ) {
          const val = Math.abs(samples[i * chunkSize + j]);
          if (val > max) max = val;
        }
        peaks.push(max / 32768);
      }
      // Clean up temp file
      try {
        fs.unlinkSync(peaksFile);
      } catch (e) {}
      res.json({ peaks });
    } catch (e) {
      res.json({ peaks: [] });
    }
  });
});

app.post("/api/session/finish", async (req, res) => {
  const { sessionId, finalAudioPath, summary } = req.body;
  if (!sessionId || !finalAudioPath) {
    return res
      .status(400)
      .json({ error: "sessionId and finalAudioPath are required" });
  }
  try {
    validateSessionId(sessionId);
    return await withSessionLock(sessionId, async () => {
      const manifest = readCandidateManifest(workDir, sessionId);
      if (
        requiresAutomaticCandidateApproval({
          sessionId,
          session: sessions[sessionId],
          manifest,
          checkpointDir,
        })
      ) {
        return res.status(409).json({
          error:
            "Automatic sessions must finalize through an approved selected candidate.",
        });
      }
      const validated = validateLegacyFinalOutput(
        workDir,
        sessionId,
        finalAudioPath,
      );
      const normalizedSummary = typeof summary === "string" ? summary : "";
      const sessionData = sessions[sessionId] || ({} as any);
      let finalQuality: any = null;
      try {
        finalQuality = await analyzeMedleyQuality(validated.finalPath, workDir);
      } catch {
        // The contained regular file is authoritative; quality remains optional here.
      }
      const transaction = executeFinalizationTransaction({
        workDir,
        sessionId,
        candidateId: "legacy-output",
        summary: normalizedSummary,
        promote: () => ({
          finalPath: validated.finalPath,
          manifestVersion: null,
          sha256: validated.sha256,
        }),
        verifyFinalAudio: verifyFinalAudioWithFfmpeg,
        readHistory: getHistory,
        writeHistory: saveHistory,
        readWisdom: getWisdom,
        writeWisdom: saveWisdom,
        createHistoryEntry: (resolvedPath) => ({
          id: sessionId,
          completedAt: new Date().toISOString(),
          summary: normalizedSummary,
          finalAudioPath: resolvedPath,
          metrics: sessionData.metrics,
          designPlan: sessionData.designPlan || null,
          candidateId: "legacy-output",
        }),
        createWisdomEntry: (resolvedPath) => ({
          type: "completed_medley",
          sessionId,
          summary: normalizedSummary,
          metrics: sessionData.metrics || null,
          designPlan: sessionData.designPlan || null,
          finalAudioPath: resolvedPath,
          candidateId: "legacy-output",
          tracksInvolved: collectTransitionTrackIds(
            sessionData.designPlan?.transitions,
          ),
          ...(finalQuality ? { finalQuality } : {}),
        }),
        deleteCheckpoint: () =>
          fs.rmSync(path.join(checkpointDir, `${sessionId}.json`), {
            force: true,
          }),
      });
      sessions[sessionId] = {
        ...(sessions[sessionId] || { logs: [] }),
        status: "completed",
        finalAudioPath: transaction.finalPath,
        summary: normalizedSummary,
        workflowStage: "completed",
      };
      broadcastToSession(sessionId, "completed", {
        summary: normalizedSummary,
      });
      return res.json({ success: true, idempotent: transaction.idempotent });
    });
  } catch (error: any) {
    return res.status(400).json({ error: error.message });
  }
});

// Update metrics endpoint
app.post("/api/session/metrics", async (req, res) => {
  const { sessionId, metrics } = req.body;
  try {
    validateSessionId(sessionId);
    return await withSessionLock(sessionId, async () => {
  if (sessions[sessionId]) {
    sessions[sessionId].metrics = {
      ...sessions[sessionId].metrics,
      ...metrics,
    };
    broadcastToSession(sessionId, "metrics", sessions[sessionId].metrics);

    // Accumulate evaluation wisdom permanently without failing the primary update.
    try {
      appendWisdom({
        type: "evaluation",
        sessionId,
        metrics,
        designPlan: sessions[sessionId].designPlan || null,
      });
    } catch (wisdomError) {
      console.warn("[session-metrics] Wisdom logging failed:", wisdomError);
    }
  }
  return res.json({ success: true });
    });
  } catch (error: any) {
    return res.status(400).json({ success: false, error: error.message });
  }
});

app.get("/api/session/:id", (req, res) => {
  const sessionId = req.params.id;
  try {
    validateSessionId(sessionId);
  } catch (error: any) {
    return res.status(400).json({ error: error.message });
  }
  const session = getOrHydrateSession(sessionId);
  if (!session) {
    res.status(404).json({ error: "Session not found" });
    return;
  }
  res.json({
    status: session.status,
    logs: session.logs || [],
    summary: session.summary,
    metrics: session.metrics,
  });
});

app.get("/api/audio/:id", (req, res) => {
  const audioPath = findSessionAudioPath(req.params.id);
  if (!audioPath) {
    res.status(404).json({ error: "Audio not found" });
    return;
  }
  res.setHeader("Cache-Control", "private, no-store");
  res.type(path.extname(audioPath) || "mp3");
  res.sendFile(audioPath, { cacheControl: false });
});

app.get("/api/audio/:id/download", (req, res) => {
  const audioPath = findSessionAudioPath(req.params.id);
  if (!audioPath) {
    res.status(404).json({ error: "Audio not found" });
    return;
  }

  res.download(
    audioPath,
    downloadFilenameFor(audioPath, req.params.id),
    (err) => {
      if (err && !res.headersSent) {
        res.status(500).json({ error: "Audio download failed" });
      }
    },
  );
});

app.get("/api/audio-file", (req, res) => {
  const { filePath, sessionId } = req.query;
  if (!filePath || typeof filePath !== "string") {
    return res.status(400).json({ error: "filePath is required" });
  }

  const resolvedPath = resolveReadableAudioPath(
    filePath,
    typeof sessionId === "string" ? sessionId : undefined,
  );
  if (!resolvedPath) {
    return res
      .status(404)
      .json({ error: "Audio file not found or not allowed" });
  }

  res.setHeader("Cache-Control", "private, no-store");
  res.sendFile(resolvedPath, { cacheControl: false });
});

app.post("/api/audio-analysis/local", async (req, res) => {
  const {
    fileId,
    filePath,
    sessionId,
    saveToLibrary,
    includeClips,
    analysisGeneration,
  } = req.body;
  const library = getLibrary();
  const entry = fileId ? library.find((item: any) => item.id === fileId) : null;
  const resolvedPath =
    resolveLibraryAudioEntry(entry) ||
    (filePath ? resolveReadableAudioPath(filePath, sessionId) : null);

  if (!resolvedPath || !fs.existsSync(resolvedPath)) {
    return res
      .status(404)
      .json({ error: "Audio file not found or not allowed" });
  }

  let job;
  try {
    job = analysisJobs.begin(
      entry?.id || resolvedPath,
      String(analysisGeneration || uuidv4()),
    );
  } catch (error: any) {
    return res.status(429).json({ error: error.message });
  }
  if (typeof sessionId === "string") {
    try {
      validateSessionId(sessionId);
      (activeAnalysisJobs[sessionId] ||= new Set()).add(job);
    } catch (error: any) {
      analysisJobs.finish(job);
      return res.status(400).json({ error: error.message });
    }
  }
  const cancelDisconnectedRequest = () => {
    if (!res.writableEnded) analysisJobs.cancel(job);
  };
  req.once("aborted", cancelDisconnectedRequest);
  res.once("close", cancelDisconnectedRequest);

  try {
    const sourceHash = hashAnalysisSource(resolvedPath);
    if (
      entry &&
      typeof entry.analysis === "string" &&
      entry.medleyIntelligence &&
      isReusableLocalAnalysis(entry.localAnalysis, sourceHash)
    ) {
      if (!analysisJobs.isCurrent(job)) {
        throw new DOMException("Analysis superseded", "AbortError");
      }
      return res.json({
        analysis: entry.localAnalysis,
        analysisText: entry.analysis,
        medleyIntelligence: entry.medleyIntelligence,
        clips: entry.analysisClips || [],
        cacheStatus: "current",
      });
    }
    const cachedAnalysis = readAnalysisCache(libraryDir, sourceHash);
    if (cachedAnalysis) {
      if (!analysisJobs.isCurrent(job)) {
        throw new DOMException("Analysis superseded", "AbortError");
      }
      const medleyIntelligence = entry
        ? retargetTrackIntelligence(
            cachedAnalysis.medleyIntelligence,
            entry.id,
            entry.originalName,
          )
        : cachedAnalysis.medleyIntelligence;
      if (
        entry &&
        saveToLibrary &&
        (!entry.localAnalysis ||
          !entry.medleyIntelligence ||
          !isReusableLocalAnalysis(entry.localAnalysis, sourceHash))
      ) {
        updateLibraryEntry(entry.id, {
          analysis: cachedAnalysis.analysisText,
          localAnalysis: cachedAnalysis.analysis,
          medleyIntelligence,
          localAnalysisUpdatedAt: new Date().toISOString(),
          localAnalysisStatus: {
            state: "valid",
            cacheKey: cachedAnalysis.analysis.localAnalysisV2.cacheKey,
            schemaVersion: cachedAnalysis.analysis.localAnalysisV2.schemaVersion,
            analyzerVersion: cachedAnalysis.analysis.localAnalysisV2.analyzerVersion,
            fileHash: sourceHash,
            updatedAt: new Date().toISOString(),
          },
        });
      }
      return res.json({
        analysis: cachedAnalysis.analysis,
        analysisText: cachedAnalysis.analysisText,
        medleyIntelligence,
        clips: entry?.analysisClips || [],
        cacheStatus: "global_cache",
      });
    }
    const result = await analyzeLocalAudioFile({
      filePath: resolvedPath,
      workDir,
      trackId: entry?.id,
      filename: entry?.originalName,
      signal: job.controller.signal,
      sourceHash,
    });
    assertValidLocalAnalysis(result.analysis, sourceHash);
    writeAnalysisCache(libraryDir, sourceHash, {
      analysis: result.analysis,
      analysisText: result.analysisText,
      medleyIntelligence: result.medleyIntelligence,
    });
    const clips = includeClips
      ? await createAnalysisClips(
          resolvedPath,
          result.analysis.candidateSections || [],
          result.analysis.duration || 0,
          job.controller.signal,
        )
      : [];
    const medleyIntelligence = entry
      ? retargetTrackIntelligence(
          result.medleyIntelligence,
          entry.id,
          entry.originalName,
        )
      : result.medleyIntelligence;
    if (!analysisJobs.isCurrent(job)) {
      for (const clip of clips) fs.rmSync(clip.path, { force: true });
      throw new DOMException("Analysis superseded", "AbortError");
    }
    if (entry && saveToLibrary) {
      updateLibraryEntry(entry.id, {
        analysis: result.analysisText,
        localAnalysis: result.analysis,
        medleyIntelligence,
        analysisClips: clips.map((clip) => ({
          path: clip.path,
          start: clip.start,
          duration: clip.duration,
          energy: clip.energy,
          mimeType: clip.mimeType,
        })),
        localAnalysisUpdatedAt: new Date().toISOString(),
        localAnalysisStatus: {
          state: "valid",
          cacheKey: result.analysis.localAnalysisV2.cacheKey,
          updatedAt: new Date().toISOString(),
        },
      });
    }
    res.json({ ...result, medleyIntelligence, clips, cacheStatus: "refreshed" });
  } catch (e: any) {
    if (e?.name === "AbortError" || !analysisJobs.isCurrent(job)) {
      if (!res.headersSent) res.status(499).json({ error: "Analysis cancelled" });
      return;
    }
    if (entry && saveToLibrary) {
      updateLibraryEntry(entry.id, {
        localAnalysisStatus: {
          state: "failed",
          error: e?.name || "AnalysisError",
          updatedAt: new Date().toISOString(),
        },
      });
    }
    res.status(422).json({ error: e.message });
  } finally {
    req.removeListener("aborted", cancelDisconnectedRequest);
    res.removeListener("close", cancelDisconnectedRequest);
    analysisJobs.finish(job);
    if (typeof sessionId === "string") {
      const active = activeAnalysisJobs[sessionId];
      active?.delete(job);
      if (active?.size === 0) delete activeAnalysisJobs[sessionId];
    }
  }
});

app.post("/api/medley-intelligence/design", async (req, res) => {
  const {
    library: requestLibrary,
    trackIds: requestedTrackIds,
    userConstraints,
    sessionId,
  } = req.body || {};
  const persistedLibrary = getLibrary();
  let source =
    sessionId || !Array.isArray(requestLibrary)
      ? persistedLibrary
      : requestLibrary;
  if (sessionId && !Array.isArray(requestedTrackIds)) {
    return res.status(400).json({
      error: "Automatic design requires explicit selected track IDs.",
    });
  }
  if (sessionId) {
    const trackIds: string[] = (requestedTrackIds as unknown[]).filter(
      (value: unknown): value is string => typeof value === "string",
    );
    const uniqueIds = [...new Set(trackIds)];
    if (
      uniqueIds.length !== requestedTrackIds.length ||
      uniqueIds.length < 2 ||
      uniqueIds.length > 25
    ) {
      return res.status(400).json({
        error: "Automatic design requires 2 to 25 unique selected track IDs.",
      });
    }
    source = selectLibraryEntriesById(persistedLibrary, uniqueIds);
    if (source.length !== uniqueIds.length) {
      return res.status(400).json({
        error: "One or more selected tracks are no longer in the library.",
      });
    }
  }
  const tracks = source
    .map((entry: any) => {
      if (entry.localAnalysis) {
        return buildTrackIntelligence({
          trackId: entry.id,
          filename: entry.originalName || entry.filename || entry.id,
          analysis: entry.localAnalysis,
        });
      }
      if (entry.medleyIntelligence) return entry.medleyIntelligence;
      return null;
    })
    .filter(Boolean);

  if (tracks.length === 0) {
    return res.status(400).json({
      error:
        "No local medley intelligence is available. Run local analysis first.",
    });
  }
  try {
    assertProjectResourceBudget(
      tracks.map((track: any) => ({ durationSec: track.profile?.durationSec })),
    );
  } catch (error: any) {
    return res.status(413).json({ error: error.message });
  }

  const maximumTransitions = calculateAutomaticTransitionBudget(tracks.length);
  const preferenceEvents = readMedleyPreferenceEvents(medleyPreferencePath);
  const preferenceModel = compileMedleyPreferenceModel(preferenceEvents);
  // A chosen opening song is kept only when it names one of the selected
  // tracks; anything else is dropped so a stale value can never block planning.
  const designConstraints: Record<string, unknown> = { ...(userConstraints || {}) };
  const requestedOpeningTrackId = designConstraints.openingTrackId;
  if (
    typeof requestedOpeningTrackId !== "string" ||
    !tracks.some((track: any) => track.profile?.trackId === requestedOpeningTrackId)
  ) {
    delete designConstraints.openingTrackId;
  }
  const design = buildMedleyDesignPayload({
    tracks,
    userConstraints: designConstraints,
    maxTransitions: maximumTransitions,
    wisdom: getWisdom(),
    preferenceModel,
  });
  // Sub-second Gemini Decisions journey reranking over the locally measured order strategies.
  if (
    geminiApiKey &&
    process.env.NODE_ENV !== "test" &&
    Array.isArray(design.recommendedStrategies) &&
    design.recommendedStrategies.length >= 2
  ) {
    try {
      const trackNameById = new Map(
        tracks.map((t: any) => [
          String(t.profile?.trackId || ""),
          String(t.profile?.filename || t.profile?.trackId || ""),
        ]),
      );
      const journeySummaries = design.recommendedStrategies.map((strategy: any) => ({
        id: String(strategy.strategyId),
        summary: `${strategy.title} (${Math.round(Number(strategy.estimatedDurationSec || 0))}s, local score ${Math.round(Number(strategy.score || 0) * 100)}%): ${(strategy.orderedTracks || []).map((t: any) => trackNameById.get(t.trackId) || t.trackId).join(" -> ")}. ${(strategy.tradeoffs || []).slice(0, 2).join(" ")}`.slice(0, 420),
      }));
      const ranked = await rankJourneysWithGeminiDecisions({
        apiKey: geminiApiKey,
        style: String(userConstraints?.style || "smooth-transitions"),
        targetDurationMinutes: Number(userConstraints?.targetDurationMinutes || 8),
        journeys: journeySummaries,
      });
      design.recommendedStrategies.sort((a: any, b: any) => {
        const probA = ranked.probabilities[String(a.strategyId)] ?? 0;
        const probB = ranked.probabilities[String(b.strategyId)] ?? 0;
        if (Math.abs(probB - probA) > 0.005) return probB - probA;
        return Number(b.score || 0) - Number(a.score || 0);
      });
      if (sessionId) {
        logToSession(
          sessionId,
          `[design] Gemini Decisions reranked ${journeySummaries.length} journey candidates in ${ranked.latencyMs}ms (top: ${ranked.bestJourneyId} at ${Math.round(ranked.confidence * 100)}% confidence, ~$${ranked.costUsd.toFixed(5)}).`,
        );
      }
    } catch {
      // Fall back silently to local deterministic strategy order.
    }
  }
  const requestedTargetDurationSec = Math.max(
    1,
    Number(userConstraints?.targetDurationMinutes || 3) * 60,
  );
  const achievableTargetDurationSec =
    tracks.length >= 2 && Number(userConstraints?.targetDurationMinutes) > 0
      ? resolveAchievableTargetDurationSec(
          design,
          requestedTargetDurationSec,
          sessionId || "design-preview",
        )
      : requestedTargetDurationSec;
  if (
    Number(userConstraints?.targetDurationMinutes) > 0 &&
    Math.abs(achievableTargetDurationSec - requestedTargetDurationSec) > 0.5
  ) {
    design.userConstraints = {
      ...design.userConstraints,
      targetDurationMinutes: Number(
        (achievableTargetDurationSec / 60).toFixed(4),
      ),
    };
  }

  if (sessionId) {
    validateSessionId(sessionId);
    try {
      await withSessionLock(sessionId, async () => {
        const existingState = readAutomaticSessionState(workDir, sessionId);
        const selectedTrackIds = source.map((entry: any) => String(entry.id));
        const selectionHash = stableHash(selectedTrackIds);
        if (existingState && existingState.selectionHash !== selectionHash) {
          throw new Error("Session is already pinned to a different selected-track set.");
        }
      const sourceAudioSha256 = Object.fromEntries(
        source.map((entry: any) => [
          entry.id,
          typeof entry.sha256 === "string" && /^[a-f0-9]{64}$/.test(entry.sha256)
            ? entry.sha256
            : sha256UploadFile(String(entry.path)),
        ]),
      );
      const now = new Date().toISOString();
        const existingSnapshot = readDesignSnapshotV4(workDir, sessionId);
        const snapshot = existingSnapshot || createDesignSnapshotV4({
          schemaVersion: 1,
          workflowVersion: AUTOMATIC_WORKFLOW_VERSION,
          deterministicAlgorithmVersion: DETERMINISTIC_DESIGN_ALGORITHM_VERSION,
          sessionId,
          selectedTrackIds,
          selectionHash,
          sourceAudioSha256,
          analysisSchemaVersions: Object.fromEntries(source.map((entry: any) => [
            entry.id,
            String(entry.localAnalysis?.schemaVersion || "local_audio_analysis_v2"),
          ])),
          analyzerVersions: Object.fromEntries(source.map((entry: any) => [
            entry.id,
            String(entry.localAnalysis?.analyzerVersion || "local-audio-analysis-v2"),
          ])),
          targetDurationSec: achievableTargetDurationSec,
          maximumTransitions,
          workflowConstraints: {
            selectedTracksOnly: true,
            crossfadeDurationSeconds: Number(userConstraints?.crossfadeDurationSeconds || 0),
          },
          transitionScoringPolicyVersion: TRANSITION_SCORING_POLICY_VERSION,
          wisdomSnapshotHash: canonicalSha256({
            wisdom: getWisdom(),
            preferenceModel,
          }),
          canonicalBrief: {
            selectedTrackIds,
            userConstraints: design.userConstraints || userConstraints || {},
            designSchemaVersion: design.schemaVersion,
          },
          canonicalTransitionCandidates: Array.isArray(design.transitionMatrixSummary)
            ? design.transitionMatrixSummary.map((candidate: any) => ({ ...candidate }))
            : [],
          createdAt: now,
        });
        writeDesignSnapshotV4(workDir, snapshot);
        if (!existingState) {
          writeAutomaticSessionState(workDir, {
            schemaVersion: 1,
            workflowVersion: AUTOMATIC_WORKFLOW_VERSION,
            sessionId,
            state: "created",
            stateRevision: 0,
            selectedTrackIds,
            selectionHash,
            designHash: snapshot.designHash,
            activeArrangementVersion: null,
            activeExecutionGeneration: 0,
            currentCandidateId: null,
            idempotencyRecords: [],
            recoverableError: null,
            createdAt: now,
            updatedAt: now,
          }, -1);
          // The local analysis is already complete when this route is called,
          // but preserve the state-machine boundaries rather than jumping from
          // creation directly into planning.
          transitionAutomaticSessionState({ workDir, sessionId, to: "analyzing" });
          transitionAutomaticSessionState({ workDir, sessionId, to: "planning" });
        } else if (existingState.designHash !== snapshot.designHash) {
          writeAutomaticSessionState(workDir, {
            ...existingState,
            designHash: snapshot.designHash,
          }, existingState.stateRevision);
        }
      });
    } catch (error: any) {
      return res.status(409).json({ error: error.message });
    }
    if (!sessions[sessionId]) sessions[sessionId] = { status: "running", logs: [] };
    // v4 is automatic even though it deliberately has no legacy,
    // model-authored project brief. Preserve that authority boundary for the
    // in-memory portion of the workflow until server restart reconciliation.
    sessions[sessionId].workflowMode = "automatic";
    sessions[sessionId].trackIntelligence = structuredClone(tracks);
    sessions[sessionId].medleyDesign = structuredClone(design);
  }

  const responsePayload = {
    success: true,
    design,
  };
  const idempotencyKey = String(
    req.get("Idempotency-Key") || req.body?.idempotencyKey || "",
  ).trim();
  if (sessionId && idempotencyKey) {
    try {
      const replay = await replayAutomaticSessionIdempotent({
        workDir,
        sessionId,
        operation: "session_creation",
        key: idempotencyKey,
        request: {
          selectedTrackIds: source.map((entry: any) => entry.id),
          userConstraints: userConstraints || {},
        },
        execute: async () => responsePayload,
      });
      return res.json({ ...replay.result, idempotent: replay.replayed });
    } catch (error: any) {
      return res.status(409).json({ success: false, error: error.message });
    }
  }
  return res.json(responsePayload);
});

// Section pair evaluation (uses the cache populated by the design route)
app.post("/api/section-pair-evaluate", (req, res) => {
  const { fromTrackId, fromSectionId, toTrackId, toSectionId, sessionId } = req.body || {};
  if (!fromTrackId || !fromSectionId || !toTrackId || !toSectionId) {
    return res.status(400).json({
      error:
        "fromTrackId, fromSectionId, toTrackId, toSectionId are all required.",
    });
  }
  const authoritativeTracks = getSessionTrackIntelligence(sessionId);
  if (!authoritativeTracks.length) {
    return res.status(400).json({
      error:
        "No track intelligence available. Run /api/medley-intelligence/design first.",
    });
  }
  const fromTrack = authoritativeTracks.find(
    (t: TrackIntelligence) => t.profile.trackId === fromTrackId,
  );
  const toTrack = authoritativeTracks.find(
    (t: TrackIntelligence) => t.profile.trackId === toTrackId,
  );
  if (!fromTrack)
    return res.status(404).json({ error: `Track not found: ${fromTrackId}` });
  if (!toTrack)
    return res.status(404).json({ error: `Track not found: ${toTrackId}` });
  const result = evaluateSectionPair(
    fromTrack,
    toTrack,
    fromSectionId,
    toSectionId,
  );
  if (!result) {
    return res.status(404).json({
      error: `One or both section IDs not found (fromSectionId=${fromSectionId}, toSectionId=${toSectionId}).`,
    });
  }
  res.json({ success: true, transition: result });
});

app.post("/api/medley-quality", async (req, res) => {
  const { filePath, sessionId } = req.body || {};
  if (!filePath) {
    return res.status(400).json({ error: "filePath is required" });
  }
  try {
    const result = await analyzeMedleyQuality(
      filePath,
      sessionId ? path.join(workDir, sessionId) : workDir,
    );
    res.json({ success: true, quality: result });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

app.post("/api/session/project-brief", async (req, res) => {
  const { sessionId, brief } = req.body || {};
  try {
    validateSessionId(sessionId);
    const idempotencyKey = String(
      req.get("Idempotency-Key") || req.body?.idempotencyKey || "",
    ).trim();
    return await withSessionLock(sessionId, async () => {
      const hydrateProjectBrief = () => {
        let parsed = ProjectBriefSchema.parse(brief);
        if (parsed.projectId !== sessionId) {
          throw new Error("projectId must match sessionId");
        }
        const specialistContext = buildSpecialistContext(sessionId);
        if (
          specialistContext.targetDurationSec !== undefined &&
          Math.abs(parsed.targetDurationSec - specialistContext.targetDurationSec) > 0.001 &&
          sessions[sessionId]?.medleyDesign
        ) {
          const achievableTargetSec = resolveAchievableTargetDurationSec(
            sessions[sessionId].medleyDesign,
            specialistContext.targetDurationSec,
            sessionId,
            specialistContext,
          );
          if (Math.abs(parsed.targetDurationSec - achievableTargetSec) <= 0.5) {
            specialistContext.targetDurationSec = parsed.targetDurationSec;
            sessions[sessionId].medleyDesign.userConstraints = {
              ...sessions[sessionId].medleyDesign.userConstraints,
              targetDurationMinutes: Number(
                (parsed.targetDurationSec / 60).toFixed(4),
              ),
            };
          }
        }
        parsed = bindLegacyProjectBriefAuthority(parsed, specialistContext);
        const contextualErrors = validateProjectBriefContext(
          parsed,
          specialistContext,
        );
        if (contextualErrors.length) {
          throw new Error(contextualErrors.join("; "));
        }
        if (!sessions[sessionId]) {
          sessions[sessionId] = { status: "running", logs: [] };
        }
        const existingSessionTracks = getSessionTrackIntelligence(sessionId);
        const trackIntelligence = selectSessionTrackIntelligence(
          existingSessionTracks,
          getCurrentTrackIntelligence(),
          parsed.recommendedOrderIds,
        );
        hydrateAutomaticProjectBriefReplay({
          session: sessions[sessionId],
          brief: parsed,
          trackIntelligence,
        });
        return parsed;
      };
      const execute = async () => {
        const parsed = hydrateProjectBrief();
        return { success: true, brief: parsed };
      };
      const automaticState = readAutomaticSessionState(workDir, sessionId);
      const replay = idempotencyKey && automaticState
        ? await replayAutomaticSessionIdempotent({
            workDir,
            sessionId,
            operation: "project_brief",
            key: idempotencyKey,
            request: brief,
            execute,
          })
        : idempotencyKey
          ? await replayIdempotent({
              sessionId,
              operation: "project_brief",
              key: idempotencyKey,
              request: brief,
              execute,
            })
          : { replayed: false, result: await execute() };
      if (replay.replayed && !sessions[sessionId]?.projectBrief) {
        hydrateProjectBrief();
      }
      return res.json({ ...replay.result, idempotent: replay.replayed });
    });
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

app.post("/api/session/execution-report", async (req, res) => {
  const { sessionId, report } = req.body || {};
  try {
    validateSessionId(sessionId);
    const idempotencyKey = String(
      req.get("Idempotency-Key") || req.body?.idempotencyKey || "",
    ).trim();
    return await withSessionLock(sessionId, async () => {
    const execute = async () => {
    const parsed = ExecutionReportSchema.parse(report);
    const planResult = ArrangementPlanSchema.safeParse(
      sessions[sessionId]?.designPlan,
    );
    if (!planResult.success) {
      throw new Error("No valid locked arrangement exists for this session");
    }
    const contextualErrors = validateExecutionContext(parsed, planResult.data);
    if (contextualErrors.length)
      throw new Error(contextualErrors.join("; "));
    if (sessions[sessionId]?.projectBrief) {
      const authoritative =
        sessions[sessionId]?.executionResults?.[parsed.executionVersion] || {};
      const authorityErrors: string[] = [];
      for (const [index, attempt] of parsed.attemptedTransitions.entries()) {
        const actual = authoritative[attempt.transitionId];
        if (!actual) {
          authorityErrors.push(
            `attemptedTransitions[${index}]: No server execution exists for ${attempt.transitionId}`,
          );
          continue;
        }
        if (attempt.success !== actual.success) {
          authorityErrors.push(
            `attemptedTransitions[${index}].success: Does not match server execution`,
          );
        }
        if (attempt.previewPath !== actual.previewPath) {
          authorityErrors.push(
            `attemptedTransitions[${index}].previewPath: Does not match server execution`,
          );
        }
        for (const field of [
          "fromTrackId",
          "fromSectionId",
          "toTrackId",
          "toSectionId",
          "style",
          "duration",
          "beatAlign",
        ] as const) {
          if (attempt[field] !== actual.request[field]) {
            authorityErrors.push(
              `attemptedTransitions[${index}].${field}: Does not match server execution`,
            );
          }
        }
        for (const field of [
          "actualFromExitSec",
          "actualToEntrySec",
        ] as const) {
          const reported = attempt[field];
          const recorded = actual[field];
          if (
            reported !== recorded &&
            !(
              typeof reported === "number" &&
              typeof recorded === "number" &&
              Math.abs(reported - recorded) < 0.001
            )
          ) {
            authorityErrors.push(
              `attemptedTransitions[${index}].${field}: Does not match server execution`,
            );
          }
        }
      }
      if (authorityErrors.length)
        throw new Error(authorityErrors.join("; "));
    }
    sessions[sessionId].executionReport = parsed;
    sessions[sessionId].workflowStage = "review_candidate";
    return { success: true, report: parsed };
    };
    const automaticState = readAutomaticSessionState(workDir, sessionId);
    const replay = idempotencyKey && automaticState
      ? await replayAutomaticSessionIdempotent({
          workDir,
          sessionId,
          operation: "execution_compilation",
          key: idempotencyKey,
          request: report,
          execute,
        })
      : idempotencyKey
        ? await replayIdempotent({
            sessionId,
            operation: "execution_compilation",
            key: idempotencyKey,
            request: report,
            execute,
          })
        : { replayed: false, result: await execute() };
    return res.json({ ...replay.result, idempotent: replay.replayed });
    });
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

app.post("/api/session/quality-review", async (req, res) => {
  const { sessionId, review } = req.body || {};
  try {
    validateSessionId(sessionId);
    const idempotencyKey = String(
      req.get("Idempotency-Key") || req.body?.idempotencyKey || "",
    ).trim();
    return await withSessionLock(sessionId, async () => {
      const execute = async () => {
      const parsed = QualityReviewSchema.parse(review);
      const existingManifest = readCandidateManifest(workDir, sessionId);
      const reviewedCandidate = existingManifest.candidates.find(
        (item) => item.candidateId === parsed.candidateId,
      );
      if (!reviewedCandidate) {
        throw new Error("Reviewed candidate is not registered");
      }
      if (
        reviewedCandidate.candidateVersion !== parsed.candidateVersion ||
        reviewedCandidate.arrangementVersion !== parsed.arrangementVersion
      ) {
        throw new Error("Review version does not match the registered candidate");
      }
      if (parsed.approved && parsed.blockingIssues.length) {
        throw new Error("An approved review cannot contain blocking issues");
      }
      const plan = ArrangementPlanSchema.safeParse(
        sessions[sessionId]?.designPlan,
      );
      if (plan.success) {
        const transitionIds = new Set(
          plan.data.transitions.map((item) => item.transitionId),
        );
        const unknownCorrection = parsed.corrections.find(
          (item) => !transitionIds.has(item.transitionId),
        );
        if (unknownCorrection) {
          throw new Error(
            `Unknown correction transition: ${unknownCorrection.transitionId}`,
          );
        }
        if (existingManifest.workflowMode === "automatic") {
          if (new Set(parsed.corrections.map((item) => item.transitionId)).size > 1) {
            throw new Error("Automatic correction may change only one transition per draft");
          }
          const disallowedCorrection = parsed.corrections.find((correction) => {
            const transition = plan.data.transitions.find(
              (item) => item.transitionId === correction.transitionId,
            );
            return !transition || !correction.correctionPreset ||
              !getAllowedCorrectionPresets(transition).includes(correction.correctionPreset);
          });
          if (disallowedCorrection) {
            throw new Error(
              `Correction preset is not allowed for ${disallowedCorrection.transitionId}`,
            );
          }
        }
      }
      const automaticState = existingManifest.workflowMode === "automatic"
        ? readAutomaticSessionState(workDir, sessionId)
        : null;
      if (automaticState) {
        if (automaticState.state === "technical_review") {
          transitionAutomaticSessionState({ workDir, sessionId, to: "musical_review" });
        }
        const musicalState = readAutomaticSessionState(workDir, sessionId)!;
        if (musicalState.state !== "musical_review") {
          throw new Error(`Musical review is not valid while session state is ${musicalState.state}`);
        }
      }
      const manifest = applyCandidateReview(workDir, sessionId, parsed);
      sessions[sessionId].qualityReview = parsed;
      sessions[sessionId].workflowStage = parsed.approved
        ? "candidate_options"
        : "correction";
      const postReviewState = existingManifest.workflowMode === "automatic"
        ? readAutomaticSessionState(workDir, sessionId)
        : null;
      if (postReviewState && !parsed.approved) {
        transitionAutomaticSessionState({
          workDir,
          sessionId,
          to: "correcting",
        });
      }
      return { success: true, review: parsed, manifest };
      };
      const automaticState = readAutomaticSessionState(workDir, sessionId);
      const replay = idempotencyKey && automaticState
        ? await replayAutomaticSessionIdempotent({
            workDir,
            sessionId,
            operation: "musical_review",
            key: idempotencyKey,
            request: review,
            execute,
          })
        : idempotencyKey
          ? await replayIdempotent({
              sessionId,
              operation: "musical_review",
              key: idempotencyKey,
              request: review,
              execute,
            })
          : { replayed: false, result: await execute() };
      return res.json({ ...replay.result, idempotent: replay.replayed });
    });
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

app.get("/api/session/:sessionId/candidates", (req, res) => {
  try {
    const manifest = readCandidateManifest(workDir, req.params.sessionId);
    res.json({ success: true, manifest });
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

function sendRegisteredCandidateAudio(
  req: express.Request,
  res: express.Response,
  filePath: string,
  sizeBytes: number,
) {
  const range = req.headers.range;
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Content-Type", "audio/mpeg");
  res.setHeader("Content-Disposition", `inline; filename="${path.basename(filePath).replaceAll('"', "")}"`);
  if (!range) {
    res.setHeader("Content-Length", sizeBytes);
    fs.createReadStream(filePath).pipe(res);
    return;
  }
  const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  if (!match) {
    res.status(416).setHeader("Content-Range", `bytes */${sizeBytes}`);
    res.end();
    return;
  }
  const requestedStart = match[1] ? Number(match[1]) : null;
  const requestedEnd = match[2] ? Number(match[2]) : null;
  let start: number;
  let end: number;
  if (requestedStart === null) {
    const suffixLength = requestedEnd ?? 0;
    if (!Number.isInteger(suffixLength) || suffixLength <= 0) {
      res.status(416).setHeader("Content-Range", `bytes */${sizeBytes}`);
      res.end();
      return;
    }
    start = Math.max(0, sizeBytes - suffixLength);
    end = sizeBytes - 1;
  } else {
    start = requestedStart;
    end = requestedEnd ?? sizeBytes - 1;
  }
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end < start ||
    start >= sizeBytes
  ) {
    res.status(416).setHeader("Content-Range", `bytes */${sizeBytes}`);
    res.end();
    return;
  }
  end = Math.min(end, sizeBytes - 1);
  res.status(206);
  res.setHeader("Content-Range", `bytes ${start}-${end}/${sizeBytes}`);
  res.setHeader("Content-Length", end - start + 1);
  fs.createReadStream(filePath, { start, end }).pipe(res);
}

app.get("/api/session/:sessionId/candidates/:candidateId/audio", (req, res) => {
  try {
    const { sessionId, candidateId } = req.params;
    validateSessionId(sessionId);
    const manifest = readCandidateManifest(workDir, sessionId);
    const candidate = manifest.candidates.find((item) => item.candidateId === candidateId);
    if (!candidate) return res.status(404).json({ error: "Candidate is not registered" });
    const registered = manifest.candidates.flatMap((item) => [
      item.outputPath,
      ...item.debugPaths,
      ...item.previewPaths,
    ]);
    const audioPath = assertRegisteredSafeFile(
      workDir,
      sessionId,
      candidate.outputPath,
      registered,
    );
    if (!fs.existsSync(audioPath)) {
      return res.status(404).json({ error: "Candidate audio is missing" });
    }
    const stat = fs.lstatSync(audioPath);
    if (
      !stat.isFile() ||
      stat.isSymbolicLink() ||
      stat.size !== candidate.sizeBytes ||
      sha256File(audioPath) !== candidate.sha256
    ) {
      return res.status(409).json({ error: "Candidate audio failed its integrity check" });
    }
    return sendRegisteredCandidateAudio(req, res, audioPath, stat.size);
  } catch (error: any) {
    return res.status(400).json({ error: error.message });
  }
});

app.get(
  "/api/session/:sessionId/candidates/:candidateId/previews/:transitionId/audio",
  (req, res) => {
    try {
      const { sessionId, candidateId, transitionId } = req.params;
      validateSessionId(sessionId);
      const manifest = readCandidateManifest(workDir, sessionId);
      const candidate = manifest.candidates.find(
        (item) => item.candidateId === candidateId,
      );
      if (!candidate) {
        return res.status(404).json({ error: "Candidate is not registered" });
      }
      const preview = candidate.transitionPreviews?.find(
        (item) => item.transitionId === transitionId,
      );
      if (!preview) {
        return res.status(404).json({
          error: "Transition preview is not registered for this candidate",
        });
      }
      const audioPath = assertRegisteredSafeFile(
        workDir,
        sessionId,
        preview.outputPath,
        candidate.previewPaths,
      );
      if (!fs.existsSync(audioPath)) {
        return res.status(404).json({ error: "Transition preview audio is missing" });
      }
      const stat = fs.lstatSync(audioPath);
      if (
        !stat.isFile() ||
        stat.isSymbolicLink() ||
        stat.size !== preview.sizeBytes ||
        sha256File(audioPath) !== preview.sha256
      ) {
        return res.status(409).json({
          error: "Transition preview audio failed its integrity check",
        });
      }
      return sendRegisteredCandidateAudio(req, res, audioPath, stat.size);
    } catch (error: any) {
      return res.status(400).json({ error: error.message });
    }
  },
);

app.get("/api/session/:sessionId/state", (req, res) => {
  try {
    validateSessionId(req.params.sessionId);
    const state = readAutomaticSessionState(workDir, req.params.sessionId);
    if (!state) return res.status(404).json({ error: "Automatic v4 session state not found" });
    const manifest = readCandidateManifest(workDir, req.params.sessionId);
    let journal = null;
    try {
      journal = readFinalizationJournal(workDir, req.params.sessionId);
    } catch {
      // The projection reports an unverified final instead of hiding candidates.
    }
    return res.json({
      success: true,
      state,
      manifest,
      review: buildCandidateReviewProjection({ workDir, state, manifest, journal }),
    });
  } catch (error: any) {
    return res.status(400).json({ error: error.message });
  }
});

app.get("/api/sessions/reviewable", (_req, res) => {
  const reviews = fs.existsSync(workDir)
    ? fs.readdirSync(workDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .flatMap((entry) => {
          try {
            validateSessionId(entry.name);
            const state = readAutomaticSessionState(workDir, entry.name);
            if (!state) return [];
            const manifest = readCandidateManifest(workDir, entry.name);
            if (!manifest.candidates.length) return [];
            let journal = null;
            try {
              journal = readFinalizationJournal(workDir, entry.name);
            } catch {}
            return [buildCandidateReviewProjection({ workDir, state, manifest, journal })];
          } catch {
            return [];
          }
        })
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    : [];
  return res.json({ success: true, sessions: reviews });
});

app.post("/api/session/manual-review-required", async (req, res) => {
  const { sessionId, reason } = req.body || {};
  try {
    validateSessionId(sessionId);
    const normalizedReason = String(reason || "Manual review is required")
      .trim()
      .slice(0, 2_000);
    if (!normalizedReason) throw new Error("Manual review reason is required");
    const idempotencyKey = String(
      req.get("Idempotency-Key") || req.body?.idempotencyKey || "",
    ).trim();
    return await withSessionLock(sessionId, async () => {
      const execute = async () => {
        const state = readAutomaticSessionState(workDir, sessionId);
        if (!state) throw new Error("Automatic v4 session state is missing");
        if (state.state === "manual_review_required") {
          return { success: true, state, alreadyRequired: true };
        }
        const next = transitionAutomaticSessionState({
          workDir,
          sessionId,
          to: "manual_review_required",
          recoverableError: normalizedReason,
        });
        if (!next.currentCandidateId) {
          const manifest = readCandidateManifest(workDir, sessionId);
          const latestValid = [...manifest.candidates]
            .reverse()
            .find((c) => c.technicallyValid);
          if (latestValid) {
            const restored = writeAutomaticSessionState(
              workDir,
              {
                ...next,
                currentCandidateId: latestValid.candidateId,
                activeArrangementVersion: latestValid.arrangementVersion,
              },
              next.stateRevision,
            );
            return { success: true, state: restored, alreadyRequired: false };
          }
        }
        return { success: true, state: next, alreadyRequired: false };
      };
      const replay = idempotencyKey
        ? await replayAutomaticSessionIdempotent({
            workDir,
            sessionId,
            operation: "correction_submission",
            key: idempotencyKey,
            request: { reason: normalizedReason },
            execute,
          })
        : { replayed: false, result: await execute() };
      return res.json({ ...replay.result, idempotent: replay.replayed });
    });
  } catch (error: any) {
    return res.status(409).json({ success: false, error: error.message });
  }
});

app.post("/api/session/prepare-comparison-option", async (req, res) => {
  const { sessionId } = req.body || {};
  try {
    validateSessionId(sessionId);
    const idempotencyKey = String(
      req.get("Idempotency-Key") || req.body?.idempotencyKey || "",
    ).trim();
    return await withSessionLock(sessionId, async () => {
      const execute = async () => {
        const state = readAutomaticSessionState(workDir, sessionId);
        if (!state) throw new Error("Automatic v4 session state is missing");
        if (state.state === "generating_options") {
          return { success: true, state, alreadyPreparing: true };
        }
        if (
          state.state !== "musical_review" &&
          state.state !== "technical_review" &&
          state.state !== "manual_review_required" &&
          state.state !== "recoverable_error"
        ) {
          throw new Error(
            `A comparison option cannot be prepared while session state is ${state.state}`,
          );
        }
        const next = transitionAutomaticSessionState({
          workDir,
          sessionId,
          to: "generating_options",
        });
        return { success: true, state: next, alreadyPreparing: false };
      };
      const replay = idempotencyKey
        ? await replayAutomaticSessionIdempotent({
            workDir,
            sessionId,
            operation: "correction_submission",
            key: idempotencyKey,
            request: { prepareComparisonOption: true },
            execute,
          })
        : { replayed: false, result: await execute() };
      return res.json({ ...replay.result, idempotent: replay.replayed });
    });
  } catch (error: any) {
    return res.status(409).json({ success: false, error: error.message });
  }
});

app.post("/api/session/human-review", async (req, res) => {
  const { sessionId, review, expectedRevision } = req.body || {};
  try {
    validateSessionId(sessionId);
    const parsedReview = CandidateHumanReviewSchema.parse(review);
    if (!Number.isInteger(expectedRevision) || expectedRevision < 0) {
      throw new Error("expectedRevision is required for human review");
    }
    const idempotencyKey = String(
      req.get("Idempotency-Key") || req.body?.idempotencyKey || "",
    ).trim();
    return await withSessionLock(sessionId, async () => {
      const execute = async () => {
        const state = readAutomaticSessionState(workDir, sessionId);
        if (!state) throw new Error("Automatic v4 session state is missing");
        if (state.stateRevision !== expectedRevision) {
          throw new Error(
            `State revision conflict: expected ${expectedRevision}, found ${state.stateRevision}`,
          );
        }
        if (state.state !== "manual_review_required") {
          throw new Error("Human review is allowed only while manual review is required");
        }
        const manifest = applyCandidateHumanReview(workDir, sessionId, parsedReview);
        const reviewedCandidate = manifest.candidates.find(
          (candidate) => candidate.candidateId === parsedReview.candidateId,
        );
        const preference =
          parsedReview.preferenceModelVersion ===
            MEDLEY_PREFERENCE_MODEL_VERSION &&
          Boolean(reviewedCandidate?.resolvedTransitions?.length)
            ? await withMedleyPreferenceLock(async () =>
                appendCandidatePreferenceFeedback({
                  filePath: medleyPreferencePath,
                  sessionId,
                  manifest,
                  review: parsedReview,
                }),
              )
            : null;
        if (parsedReview.decision === "approved") {
          transitionAutomaticSessionState({
            workDir,
            sessionId,
            to: "finalizing",
          });
        }
        return {
          success: true,
          manifest,
          preferenceModel: preference?.model ?? null,
          state: readAutomaticSessionState(workDir, sessionId),
        };
      };
      const replay = idempotencyKey
        ? await replayAutomaticSessionIdempotent({
            workDir,
            sessionId,
            operation: "human_approval",
            key: idempotencyKey,
            request: { review: parsedReview, expectedRevision },
            execute,
          })
        : { replayed: false, result: await execute() };
      return res.json({ ...replay.result, idempotent: replay.replayed });
    });
  } catch (error: any) {
    return res.status(409).json({ success: false, error: error.message });
  }
});

app.get("/api/preferences", (req, res) => {
  handleGetPreferences(medleyPreferencePath, req, res);
});

app.post("/api/preferences/reset", async (req, res) => {
  await handleResetPreferences(medleyPreferencePath, req, res);
});

app.post("/api/session/design-plan", async (req, res) => {
  const {
    sessionId,
    plan,
    contractVersion,
    internalRepair = false,
    carryForwardFromExecutionVersion,
    targetExecutionVersion,
    dependencyFingerprints,
  } = req.body || {};
  if (!sessionId) return res.status(400).json({ error: "sessionId required" });
  if (!plan || !Array.isArray(plan.transitions)) {
    return res.status(400).json({ error: "plan.transitions must be an array" });
  }
  try {
    validateSessionId(sessionId);
  } catch (error: any) {
    return res.status(400).json({ error: error.message });
  }
  const idempotencyKey = String(
    req.get("Idempotency-Key") || req.body?.idempotencyKey || "",
  ).trim();
  const isInternalRepair = internalRepair === true;
  const fromExecVer = Number(carryForwardFromExecutionVersion || 0);
  const toExecVer = Number(targetExecutionVersion || 0);
  const hasCarryForward =
    Number.isInteger(fromExecVer) &&
    fromExecVer > 0 &&
    Number.isInteger(toExecVer) &&
    toExecVer > 0 &&
    dependencyFingerprints &&
    typeof dependencyFingerprints === "object";
  try {
  return await withSessionLock(sessionId, async () => {
  const execute = async () => {
  if (!sessions[sessionId]) {
    sessions[sessionId] = { status: "running", logs: [] };
  }
  if (
    !sessions[sessionId].projectBrief &&
    sessions[sessionId].workflowMode !== "automatic"
  ) {
    try {
      parseManualToolCall(
        "set_design_plan",
        { contractVersion, transitions: plan.transitions },
        { allowLegacy: contractVersion === undefined },
      );
    } catch (error: any) {
      throw error;
    }
  }

  // Merge enriched timing fields from the previous design plan (if any) and from
  // session.enrichedTimings (populated by apply_musical_transition even before set_design_plan).
  // This prevents set_design_plan from destroying actualFromExitSec / actualToEntrySec.
  const existingPlan = sessions[sessionId].designPlan;
  const enrichedTimings = sessions[sessionId].enrichedTimings || {};
  const ENRICHED_FIELDS = [
    "actualFromExitSec",
    "actualToEntrySec",
    "actualOverlapSec",
    "durationUsed",
    "beatSnapApplied",
    "outputPath",
  ];

  if (
    !sessions[sessionId].projectBrief &&
    sessions[sessionId].workflowMode !== "automatic"
  ) {
    for (const incoming of plan.transitions) {
      const key = `${incoming.fromTrackId}:${incoming.fromSectionId}:${incoming.toTrackId}:${incoming.toSectionId}`;

      // 1. Merge from session.enrichedTimings (populated by apply_musical_transition)
      const cached = enrichedTimings[key];
      if (cached) {
        for (const f of ENRICHED_FIELDS) {
          if (cached[f] !== undefined && incoming[f] === undefined) {
            incoming[f] = cached[f];
          }
        }
      }

      // 2. Merge from old designPlan if transition identity matches
      if (existingPlan && Array.isArray(existingPlan.transitions)) {
        const old = existingPlan.transitions.find(
          (t: any) =>
            t.fromTrackId === incoming.fromTrackId &&
            t.fromSectionId === incoming.fromSectionId &&
            t.toTrackId === incoming.toTrackId &&
            t.toSectionId === incoming.toSectionId,
        );
        if (old) {
          for (const f of ENRICHED_FIELDS) {
            if (old[f] !== undefined && incoming[f] === undefined) {
              incoming[f] = old[f];
            }
          }
        }
      }
    }
  }

  const specialistPlan = ArrangementPlanSchema.safeParse(plan);
  let carriedForwardIds: string[] = [];
  let dirtyTransitionIds: string[] = [];
  if (specialistPlan.success) {
    const specialistContext = buildSpecialistContext(sessionId);
    if (specialistContext.transitionCandidatesById) {
      const sessionTracks = getSessionTrackIntelligence(sessionId);
      const trackMap = new Map(
        sessionTracks.map((tr) => [tr.profile.trackId, tr]),
      );
      const newlyVerified: TransitionScore[] = [];
      for (const transition of specialistPlan.data.transitions) {
        if (
          transition.transitionCandidateId &&
          !specialistContext.transitionCandidatesById.has(
            transition.transitionCandidateId,
          )
        ) {
          const fromTr = trackMap.get(transition.fromTrackId);
          const toTr = trackMap.get(transition.toTrackId);
          if (fromTr && toTr) {
            const pairCands = buildTransitionMatrix([fromTr, toTr]);
            const matched = pairCands.find(
              (c) =>
                createTransitionCandidateAuthority(c) ===
                transition.transitionCandidateId,
            );
            if (matched) {
              specialistContext.transitionCandidatesById.set(
                transition.transitionCandidateId,
                matched,
              );
              newlyVerified.push(matched);
            }
          }
        }
      }
      if (newlyVerified.length > 0) {
        appendProducerExpandedCandidates(sessionId, newlyVerified);
      }
    }
    let authoritativePlan = bindLegacyArrangementAuthority(
      specialistPlan.data,
      specialistContext,
    );
    if (authoritativePlan.projectId !== sessionId) {
      throw new Error("projectId must match sessionId");
    }
    const validationContext =
      authoritativePlan.strategy === "User custom song order" ||
      authoritativePlan.strategy === AUDIO_PRODUCER_STRATEGY_LABEL ||
      isInternalRepair
        ? { ...specialistContext, targetDurationSec: undefined }
        : specialistContext;
    const contextualErrors = validateArrangementContext(
      authoritativePlan,
      validationContext,
    );
    const expectedTrackIds = new Set<string>(
      (sessions[sessionId].projectBrief?.recommendedOrderIds ||
        authoritativePlan.orderedTrackIds) as string[],
    );
    const actualTrackIds = new Set(authoritativePlan.orderedTrackIds);
    if (
      expectedTrackIds.size !== actualTrackIds.size ||
      [...expectedTrackIds].some((trackId) => !actualTrackIds.has(trackId))
    ) {
      contextualErrors.push(
        "orderedTrackIds: Must include every track from the project brief",
      );
    }
    if (contextualErrors.length) {
      throw new Error(contextualErrors.join("; "));
    }
    const automaticState = readAutomaticSessionState(workDir, sessionId);
    if (automaticState) {
      authoritativePlan = bindAutomaticCorrectionPolicy(authoritativePlan);
      const snapshot = readDesignSnapshotV4(workDir, sessionId);
      if (!snapshot || snapshot.designHash !== automaticState.designHash) {
        throw new Error("Automatic v4 design snapshot is missing or does not match session state");
      }
      if (isInternalRepair && automaticState.state === "executing_transitions") {
        transitionAutomaticSessionState({ workDir, sessionId, to: "correcting" });
        transitionAutomaticSessionState({ workDir, sessionId, to: "planning" });
      } else if (automaticState.state === "correcting") {
        transitionAutomaticSessionState({ workDir, sessionId, to: "planning" });
      }
      transitionAutomaticSessionState({
        workDir,
        sessionId,
        to: "validating_arrangement",
      });
      writeArrangementVersionV1(workDir, {
        schemaVersion: 1,
        workflowVersion: AUTOMATIC_WORKFLOW_VERSION,
        sessionId,
        arrangementVersion: authoritativePlan.arrangementVersion,
        designHash: snapshot.designHash,
        arrangement: authoritativePlan,
        submittedAt: new Date().toISOString(),
      });
      const validatingState = readAutomaticSessionState(workDir, sessionId)!;
      writeAutomaticSessionState(workDir, {
        ...validatingState,
        activeArrangementVersion: authoritativePlan.arrangementVersion,
      }, validatingState.stateRevision);
      transitionAutomaticSessionState({
        workDir,
        sessionId,
        to: "executing_transitions",
      });
    }
    sessions[sessionId].designPlan = authoritativePlan;
    sessions[sessionId].workflowStage = "production";

    if (hasCarryForward) {
      if (!sessions[sessionId].executionResults) {
        sessions[sessionId].executionResults = {};
      }
      const sourceRecords: ServerTransitionExecutionRecords =
        sessions[sessionId].executionResults[fromExecVer] ?? {};
      if (!sessions[sessionId].executionResults[toExecVer]) {
        sessions[sessionId].executionResults[toExecVer] = {};
      }
      const targetRecords = sessions[sessionId].executionResults[toExecVer];
      if (!sessions[sessionId].enrichedTimings) {
        sessions[sessionId].enrichedTimings = {};
      }
      const fpMap = dependencyFingerprints as Record<string, string>;
      const sessionDir = getSessionDirectory(workDir, sessionId);

      // Iterate in ascending timeline order to keep enrichedTimings consistent
      for (const transition of authoritativePlan.transitions) {
        const tid = transition.transitionId;
        const expectedFp =
          typeof fpMap[tid] === "string" && fpMap[tid].trim().length > 0
            ? fpMap[tid].trim()
            : null;
        const prior = sourceRecords[tid];
        const previewPath = prior?.previewPath ? path.resolve(prior.previewPath) : null;
        const expectedSha = prior?.previewEvidence?.sha256 ?? null;
        const canCarry = Boolean(
          expectedFp &&
            prior?.success === true &&
            prior.dependencyFingerprint === expectedFp &&
            previewPath &&
            isPathInside(previewPath, sessionDir) &&
            fs.existsSync(previewPath) &&
            expectedSha &&
            sha256File(previewPath) === expectedSha,
        );
        if (canCarry && prior) {
          targetRecords[tid] = { ...prior };
          const timingKey = `${transition.fromTrackId}:${transition.fromSectionId}:${transition.toTrackId}:${transition.toSectionId}`;
          sessions[sessionId].enrichedTimings[timingKey] = {
            actualFromExitSec: prior.actualFromExitSec,
            actualToEntrySec: prior.actualToEntrySec,
            durationUsed:
              Number((prior.request as any)?.duration ?? transition.duration),
            beatSnapApplied: Boolean((prior.request as any)?.beatAlign ?? transition.beatAlign),
            style: (prior.request as any)?.style ?? transition.style,
            renderPolicyVersion:
              prior.renderPolicyVersion ?? TRANSITION_RENDER_POLICY_VERSION,
            fromGainDb: prior.fromGainDb ?? 0,
            toGainDb: prior.toGainDb ?? 0,
            outputPath: prior.previewPath,
          };
          carriedForwardIds.push(tid);
        } else {
          dirtyTransitionIds.push(tid);
        }
      }
    }
  } else if (sessions[sessionId].projectBrief) {
    throw new Error(formatValidationIssues(specialistPlan.error).join("; "));
  } else {
    // Legacy/manual sessions retain their existing loose plan format.
    sessions[sessionId].designPlan = plan;
  }

  // Soft validation: warn about any low-score pairs
  const warnings: string[] = [];
  const authoritativeTracks = getSessionTrackIntelligence(sessionId);
  if (authoritativeTracks.length) {
    for (const t of plan.transitions) {
      const fromTrack = authoritativeTracks.find(
        (tr: TrackIntelligence) => tr.profile.trackId === t.fromTrackId,
      );
      const toTrack = authoritativeTracks.find(
        (tr: TrackIntelligence) => tr.profile.trackId === t.toTrackId,
      );
      if (fromTrack && toTrack && t.fromSectionId && t.toSectionId) {
        const score = evaluateSectionPair(
          fromTrack,
          toTrack,
          t.fromSectionId,
          t.toSectionId,
        );
        if (score && score.score < 0.35) {
          warnings.push(
            `Low-score transition (${score.score.toFixed(2)}): ${t.fromSectionId} → ${t.toSectionId}. Consider reviewing.`,
          );
        }
      }
    }
  }
  return {
    success: true,
    storedTransitions: plan.transitions.length,
    plan: sessions[sessionId].designPlan,
    warnings,
    ...(hasCarryForward ? { carriedForwardIds, dirtyTransitionIds } : {}),
  };
  };
  const automaticState = readAutomaticSessionState(workDir, sessionId);
  const designPlanRequest = {
    plan,
    contractVersion,
    ...(isInternalRepair ? { internalRepair: true } : {}),
    ...(hasCarryForward
      ? {
          carryForwardFromExecutionVersion: fromExecVer,
          targetExecutionVersion: toExecVer,
          dependencyFingerprints,
        }
      : {}),
  };
  const replay =
    idempotencyKey && isInternalRepair
      ? await replayInternalRepairIdempotent({
          workDir,
          sessionId,
          operation: "internal_arrangement_submission",
          key: idempotencyKey,
          request: designPlanRequest,
          execute,
        })
      : idempotencyKey && automaticState
        ? await replayAutomaticSessionIdempotent({
            workDir,
            sessionId,
            operation: "arrangement_submission",
            key: idempotencyKey,
            request: { plan, contractVersion },
            execute,
          })
        : idempotencyKey
          ? await replayIdempotent({
              sessionId,
              operation: "arrangement_submission",
              key: idempotencyKey,
              request: { plan, contractVersion },
              execute,
            })
          : { replayed: false, result: await execute() };
  if (replay.replayed && automaticState) {
    if (!sessions[sessionId]) {
      sessions[sessionId] = { status: "running", logs: [] };
    }
    if (!ArrangementPlanSchema.safeParse(sessions[sessionId].designPlan).success) {
      const arrangementArtifact = readArrangementVersionV1(
        workDir,
        sessionId,
        Number(plan.arrangementVersion),
      );
      if (
        !arrangementArtifact ||
        arrangementArtifact.designHash !== automaticState.designHash
      ) {
        throw new Error(
          "The immutable arrangement artifact required for resume is missing or does not match the pinned design",
        );
      }
      hydrateAutomaticArrangementReplay({
        session: sessions[sessionId],
        arrangement: arrangementArtifact.arrangement,
      });
    }
  }
  return res.json({ ...replay.result, idempotent: replay.replayed });
  });
  } catch (error: any) {
    return res.status(400).json({ success: false, error: error.message });
  }
});

// Musical transition endpoint (high-quality blending tool for the agent)
app.post("/api/apply-transition", async (req, res) => {
  const {
    transitionId,
    fromTrackId,
    fromSectionId,
    toTrackId,
    toSectionId,
    style,
    duration,
    intensity,
    beatAlign,
    notes,
    sessionId,
    executionVersion = 1,
    contractVersion,
    dependencyFingerprint,
    internalRepair = false,
  } = req.body || {};

  if (!fromTrackId || !fromSectionId || !toTrackId || !toSectionId || !style) {
    return res.status(400).json({
      error:
        "fromTrackId, fromSectionId, toTrackId, toSectionId, and style are required.",
    });
  }

  if (sessionId) {
    try {
      validateSessionId(sessionId);
    } catch (error: any) {
      return res.status(400).json({ error: error.message });
    }
  }
  const idempotencyKey = String(
    req.get("Idempotency-Key") || req.body?.idempotencyKey || "",
  ).trim();
  const isInternalRepair = internalRepair === true;
  const cleanDependencyFingerprint =
    typeof dependencyFingerprint === "string" && dependencyFingerprint.trim().length > 0
      ? dependencyFingerprint.trim()
      : null;
  const idempotencyRequest = {
    transitionId: transitionId || null,
    fromTrackId,
    fromSectionId,
    toTrackId,
    toSectionId,
    style,
    duration: duration ?? null,
    intensity: intensity ?? null,
    beatAlign: beatAlign ?? null,
    notes: notes ?? null,
    executionVersion: Number(executionVersion) || 1,
    contractVersion: contractVersion ?? null,
    ...(cleanDependencyFingerprint
      ? { dependencyFingerprint: cleanDependencyFingerprint }
      : {}),
    ...(isInternalRepair ? { internalRepair: true } : {}),
  };
  const fail = (statusCode: number, message: string): never => {
    const error: any = new Error(message);
    error.statusCode = statusCode;
    throw error;
  };
  const runTransition = async () => {

  // --- Basic implementation of musical transition ---
  console.log(
    `[apply-transition] Processing: ${fromTrackId}:${fromSectionId} → ${toTrackId}:${toSectionId} [${style}]`,
  );

  const session = sessionId ? sessions[sessionId] : null;
  const designPlan = session?.designPlan;
  let validatedExecutionRequest: any = null;
  const automaticExecution = Boolean(
    session?.projectBrief ||
      session?.workflowMode === "automatic" ||
      (sessionId && readAutomaticSessionState(workDir, sessionId)),
  );
  if (automaticExecution) {
    const parsedRequest = TransitionExecutionRequestSchema.safeParse({
      transitionId,
      fromTrackId,
      fromSectionId,
      toTrackId,
      toSectionId,
      style,
      duration,
      beatAlign,
      notes,
    });
    if (!parsedRequest.success) {
      fail(400, formatValidationIssues(parsedRequest.error).join("; "));
    }
    const lockedPlan = ArrangementPlanSchema.safeParse(designPlan);
    if (!lockedPlan.success) {
      fail(400, "No valid locked arrangement exists for this session");
    }
    const contextualErrors = validateTransitionExecutionContext(
      parsedRequest.data,
      lockedPlan.data,
    );
    if (contextualErrors.length) {
      fail(400, contextualErrors.join("; "));
    }
    validatedExecutionRequest = parsedRequest.data;
  } else {
    try {
      parseManualToolCall(
        "apply_musical_transition",
        {
          contractVersion,
          fromTrackId,
          fromSectionId,
          toTrackId,
          toSectionId,
          style,
          duration,
          intensity,
          beatAlign,
          notes,
        },
        { allowLegacy: contractVersion === undefined },
      );
    } catch (error: any) {
      fail(400, error.message);
    }
  }

  // Try to find the planned transition details
  let plannedTransition = null;
  if (designPlan && designPlan.transitions) {
    plannedTransition = designPlan.transitions.find(
      (t: any) =>
        t.fromTrackId === fromTrackId &&
        t.fromSectionId === fromSectionId &&
        t.toTrackId === toTrackId &&
        t.toSectionId === toSectionId,
    );
  }

  const transitionDuration = duration || plannedTransition?.duration || 5;
  const useBeatAlign = beatAlign ?? true;

  const fromEntry = getLibrary().find((e: any) => e.id === fromTrackId);
  const toEntry = getLibrary().find((e: any) => e.id === toTrackId);

    if (!fromEntry || !toEntry) {
    fail(404, "One or both tracks not found in library");
  }

  const sessionWorkDir = path.join(workDir, sessionId || "default");
  if (!fs.existsSync(sessionWorkDir))
    fs.mkdirSync(sessionWorkDir, { recursive: true });

  const safeTransitionKey = `${fromSectionId}_to_${toSectionId}`
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .slice(0, 140);
  const outputTransitionPath = path.join(
    sessionWorkDir,
    `transition-exec-${String(Number(executionVersion) || 1).padStart(3, "0")}-${safeTransitionKey}.mp3`,
  );
  const stagedTransitionPath = `${outputTransitionPath}.${uuidv4()}.part.mp3`;

  try {
    // Load rich intelligence data if available (for beats, energy, etc.)
    let fromIntelligence: TrackIntelligence | null = null;
    let toIntelligence: TrackIntelligence | null = null;

    const authoritativeTracks = getSessionTrackIntelligence(sessionId);
    if (authoritativeTracks.length) {
      fromIntelligence =
        authoritativeTracks.find(
          (t: TrackIntelligence) => t.profile.trackId === fromTrackId,
        ) || null;
      toIntelligence =
        authoritativeTracks.find(
          (t: TrackIntelligence) => t.profile.trackId === toTrackId,
        ) || null;
    }

    const fromPath = fromEntry.path;
    const toPath = toEntry.path;
    const [fromSourceDurationSec, toSourceDurationSec] = await Promise.all([
      queryTrackDuration(fromPath),
      queryTrackDuration(toPath),
    ]);
    const previewWindow = resolveTransitionPreviewWindow({
      fromExitSec: plannedTransition?.fromExitSec ?? transitionDuration,
      toEntrySec: plannedTransition?.toEntrySec ?? 0,
      durationSec: transitionDuration,
      fromSourceDurationSec,
      toSourceDurationSec,
    });
    let fromStart = previewWindow.fromStartSec;
    let toStart = previewWindow.toStartSec;

    // === Automatic Dead-Air Trimming (never force listeners through silent tails/intros) ===
    let deadAirTrimNotes = "";
    const fromAnalysis = (fromEntry as any).localAnalysis;
    const toAnalysis = (toEntry as any).localAnalysis;
    const isTrimDeadAirRequested =
      typeof plannedTransition?.notes === "string" &&
      /trim_dead_air/i.test(plannedTransition.notes);
    // #2 Safe Min-Exit Floor: never trim a middle track's exit earlier than where it entered.
    const plannedTransitionsList: any[] = Array.isArray(designPlan?.transitions)
      ? designPlan.transitions
      : [];
    const plannedIndex = plannedTransitionsList.findIndex(
      (t: any) =>
        (transitionId && t.transitionId === transitionId) ||
        (t.fromTrackId === fromTrackId &&
          t.fromSectionId === fromSectionId &&
          t.toTrackId === toTrackId &&
          t.toSectionId === toSectionId),
    );
    const prevPlannedTransition =
      plannedIndex > 0
        ? plannedTransitionsList[plannedIndex - 1]
        : plannedTransitionsList.find((t: any) => t.toTrackId === fromTrackId) ??
          null;
    const nextPlannedTransition =
      plannedIndex >= 0 && plannedIndex + 1 < plannedTransitionsList.length
        ? plannedTransitionsList[plannedIndex + 1]
        : plannedTransitionsList.find(
            (t: any) =>
              t.fromTrackId === toTrackId &&
              t.transitionId !== (transitionId ?? plannedTransition?.transitionId),
          ) ?? null;
    const prevTimingKey = prevPlannedTransition
      ? `${prevPlannedTransition.fromTrackId}:${prevPlannedTransition.fromSectionId}:${prevPlannedTransition.toTrackId}:${prevPlannedTransition.toSectionId}`
      : null;
    const previousToEntrySec =
      prevTimingKey &&
      session?.enrichedTimings?.[prevTimingKey]?.actualToEntrySec !== undefined
        ? Number(session.enrichedTimings[prevTimingKey].actualToEntrySec)
        : prevPlannedTransition?.toEntrySec !== undefined
          ? Number(prevPlannedTransition.toEntrySec)
          : null;
    const safeMinExitSec = computeSafeMinExitSec({
      previousToEntrySec,
      transitionDurationSec: transitionDuration,
      minSegmentSec: 12,
    });
    if (fromAnalysis?.energyCurve?.length || fromAnalysis?.silence?.length) {
      const exitTrim = trimExitBeforeDeadAir({
        plannedExitSec: fromStart + transitionDuration,
        minExitSec: safeMinExitSec,
        energyCurve: fromAnalysis.energyCurve,
        silences: fromAnalysis.silence,
        durationSec: fromSourceDurationSec,
        aggressive: isTrimDeadAirRequested,
      });
      if (exitTrim.trimmedSec > 0 && exitTrim.exitSec > transitionDuration) {
        fromStart = Math.max(0, exitTrim.exitSec - transitionDuration);
        deadAirTrimNotes += ` ${exitTrim.reason}`;
        if (sessionId) {
          logToSession(sessionId, `[transition] ${exitTrim.reason}`);
        }
      } else if (isTrimDeadAirRequested) {
        const currentExitSec = fromStart + transitionDuration;
        const pulledExitSec = Math.max(safeMinExitSec, currentExitSec - 8);
        if (pulledExitSec < currentExitSec - 0.5 && pulledExitSec > transitionDuration) {
          fromStart = Math.max(0, pulledExitSec - transitionDuration);
          const pulledDelta = Number((currentExitSec - pulledExitSec).toFixed(2));
          const msg = `Trimmed ${pulledDelta}s off outgoing fadeout for trim_dead_air preset.`;
          deadAirTrimNotes += ` ${msg}`;
          if (sessionId) {
            logToSession(sessionId, `[transition] ${msg}`);
          }
        }
      }
    }
    if (toAnalysis?.energyCurve?.length || toAnalysis?.silence?.length) {
      const entryTrim = trimEntryPastDeadAir({
        plannedEntrySec: toStart,
        maxEntrySec: Math.max(0, toSourceDurationSec - transitionDuration - 8),
        energyCurve: toAnalysis.energyCurve,
        silences: toAnalysis.silence,
        durationSec: toSourceDurationSec,
        aggressive: isTrimDeadAirRequested,
      });
      if (entryTrim.trimmedSec > 0) {
        toStart = entryTrim.entrySec;
        deadAirTrimNotes += ` ${entryTrim.reason}`;
        if (sessionId) {
          logToSession(sessionId, `[transition] ${entryTrim.reason}`);
        }
      }
    }
    // #3 Capture post-trim targets so beat-snap timing delta never falsely blames dead-air trimming.
    const postTrimFromExitSec = fromStart + transitionDuration;
    const postTrimToEntrySec = toStart;

    // === Beat & Downbeat Snapping (if requested and we have beat data) ===
    let beatSnapNotes = "";
    if (useBeatAlign) {
      const fromSection = fromIntelligence?.sections?.find(
        (s: any) => s.sectionId === fromSectionId,
      );
      const toSection = toIntelligence?.sections?.find(
        (s: any) => s.sectionId === toSectionId,
      );
      const fromMinExit = Math.max(
        transitionDuration,
        fromSection ? fromSection.startSec : transitionDuration,
      );
      const fromMaxExit = Math.min(
        previewWindow.maxSafeFromExitSec,
        fromSection ? fromSection.endSec : previewWindow.maxSafeFromExitSec,
      );
      const toMinEntry = Math.max(0, toSection ? toSection.startSec : 0);
      const toMaxEntry = Math.min(
        previewWindow.maxSafeToStartSec,
        toSection ? toSection.endSec : previewWindow.maxSafeToStartSec,
      );

      const snapBoundedDownbeat = (
        targetSec: number,
        beatsList: unknown,
        minBound: number,
        maxBound: number,
      ) => {
        if (!Array.isArray(beatsList) || !beatsList.length || minBound > maxBound) {
          return null;
        }
        const boundedBeats = beatsList
          .map((value, idx) => ({ time: Number(value), isDownbeat: idx % 4 === 0 }))
          .filter(
            (b) =>
              Number.isFinite(b.time) &&
              b.time >= minBound - 0.0005 &&
              b.time <= maxBound + 0.0005,
          );
        const downbeats = boundedBeats.filter((b) => b.isDownbeat).map((b) => b.time);
        if (downbeats.length > 0) {
          const dbSnap = snapToNearestBeat(targetSec, downbeats);
          if (dbSnap.distance < 0.85) {
            return { snappedTime: dbSnap.snappedTime, distance: dbSnap.distance, kind: "downbeat" as const };
          }
        }
        const allBeats = boundedBeats.map((b) => b.time);
        if (allBeats.length > 0) {
          const bSnap = snapToNearestBeat(targetSec, allBeats);
          if (bSnap.distance < 0.45) {
            return { snappedTime: bSnap.snappedTime, distance: bSnap.distance, kind: "beat" as const };
          }
        }
        return null;
      };

      const fromBeats =
        fromIntelligence?.localFacts?.find((f: any) => f.name === "beat_grid")
          ?.value || [];
      const fromSnap = snapBoundedDownbeat(
        fromStart + transitionDuration,
        fromBeats,
        fromMinExit,
        fromMaxExit,
      );
      if (fromSnap) {
        fromStart = fromSnap.snappedTime - transitionDuration;
        beatSnapNotes += ` Snapped exit to nearest ${fromSnap.kind} (offset ${fromSnap.distance.toFixed(3)}s).`;
      }

      const toBeats =
        toIntelligence?.localFacts?.find((f: any) => f.name === "beat_grid")
          ?.value || [];
      const toSnap = snapBoundedDownbeat(
        toStart,
        toBeats,
        toMinEntry,
        toMaxEntry,
      );
      if (toSnap) {
        toStart = toSnap.snappedTime;
        beatSnapNotes += ` Snapped entry to nearest ${toSnap.kind} (offset ${toSnap.distance.toFixed(3)}s).`;
      }
    }

    // === Style-aware processing (now uses the pluggable config) ===
    const styleConfig = getTransitionStyleConfig(style);
    const curve1 = styleConfig.curve1;
    const curve2 = styleConfig.curve2;
    const extraFilters = styleConfig.postJoinFilters;

    const actualFromExit = fromStart + transitionDuration;
    const actualToEntry = toStart;
    const [fromWindowLevel, toWindowLevel] = await Promise.all([
      measureAudioWindowLevel({
        filePath: fromPath,
        startSec: fromStart,
        durationSec: transitionDuration,
      }),
      measureAudioWindowLevel({
        filePath: toPath,
        startSec: toStart,
        durationSec: transitionDuration,
      }),
    ]);
    const isLevelMatchRequested =
      typeof plannedTransition?.notes === "string" &&
      /level_match_seam/i.test(plannedTransition.notes);
    const levelMatch = computeAttenuationOnlyLevelMatch({
      fromMeanDb: fromWindowLevel.meanDb,
      toMeanDb: toWindowLevel.meanDb,
      maxAttenuationDb: isLevelMatchRequested ? 11 : 6,
    });

    // === SEPARATED: Enrichment (for finalize_medley pure-clean path) happens independently of preview render ===
    // This decouples the "preview concern" (temporary audition file) from the enrichment needed by the final renderer.
    // Always store enriched timings in session.enrichedTimings keyed by transition identity,
    // so they survive even if apply_musical_transition runs before set_design_plan.
    if (session) {
      if (!session.enrichedTimings) session.enrichedTimings = {};
      const timingKey = `${fromTrackId}:${fromSectionId}:${toTrackId}:${toSectionId}`;
      session.enrichedTimings[timingKey] = {
        actualFromExitSec: actualFromExit,
        actualToEntrySec: actualToEntry,
        durationUsed: transitionDuration,
        beatSnapApplied: useBeatAlign && beatSnapNotes.length > 0,
        style,
        renderPolicyVersion: TRANSITION_RENDER_POLICY_VERSION,
        fromGainDb: levelMatch.fromGainDb,
        toGainDb: levelMatch.toGainDb,
        measuredFromMeanDb: fromWindowLevel.meanDb,
        measuredToMeanDb: toWindowLevel.meanDb,
      };
      // Legacy manual sessions still expect execution details on the loose plan.
      if (
        !automaticExecution &&
        session.designPlan &&
        Array.isArray(session.designPlan.transitions)
      ) {
        const matchingTransition = session.designPlan.transitions.find(
          (t: any) =>
            t.fromTrackId === fromTrackId &&
            t.fromSectionId === fromSectionId &&
            t.toTrackId === toTrackId &&
            t.toSectionId === toSectionId,
        );
        if (matchingTransition) {
          matchingTransition.actualFromExitSec = actualFromExit;
          matchingTransition.actualToEntrySec = actualToEntry;
          matchingTransition.durationUsed = transitionDuration;
          matchingTransition.beatSnapApplied =
            useBeatAlign && beatSnapNotes.length > 0;
          matchingTransition.style = style;
        }
      }
    }

    // Build improved filter chain for PREVIEW with symmetric context padding (~12-13s total)
    // so both human listeners and Gemini Decisions hear the musical lead-in and lead-out.
    const maxLeftPad = Math.max(0, fromStart);
    const maxRightPad = Math.max(
      0,
      toSourceDurationSec - (toStart + transitionDuration),
    );
    const contextPadSec = Number(
      Math.min(4, maxLeftPad, maxRightPad).toFixed(3),
    );
    const previewLeftStart = Math.max(0, Number((fromStart - contextPadSec).toFixed(3)));
    const previewLeftDur = Number((transitionDuration + contextPadSec).toFixed(3));
    const previewRightDur = Number((transitionDuration + contextPadSec).toFixed(3));
    let previewExpectedDurationSec = Number(
      (transitionDuration + contextPadSec * 2).toFixed(3),
    );
    let magicPreviewBridge: MagicSeamBridgeResult | null = null;
    if (isMagicTransitionStyle(style)) {
      try {
        magicPreviewBridge = await renderMagicSeamBridge({
          mode: style,
          fromPath,
          toPath,
          fromExitSec: actualFromExit,
          toEntrySec: actualToEntry,
          durationSec: transitionDuration,
          fromGainDb: levelMatch.fromGainDb,
          toGainDb: levelMatch.toGainDb,
          ffmpegPath,
          cacheDir: sessionWorkDir,
        });
        if (magicPreviewBridge) {
          const prevAvail = Math.max(
            0,
            actualFromExit - (previousToEntrySec ?? 0),
          );
          const nextTimingKey = nextPlannedTransition
            ? `${nextPlannedTransition.fromTrackId}:${nextPlannedTransition.fromSectionId}:${nextPlannedTransition.toTrackId}:${nextPlannedTransition.toSectionId}`
            : null;
          const nextExitSec =
            nextTimingKey &&
            session?.enrichedTimings?.[nextTimingKey]?.actualFromExitSec !==
              undefined
              ? Number(session.enrichedTimings[nextTimingKey].actualFromExitSec)
              : nextPlannedTransition?.fromExitSec !== undefined
                ? Number(nextPlannedTransition.fromExitSec)
                : toSourceDurationSec;
          const nextAvail = Math.max(0, nextExitSec - actualToEntry);
          if (
            !(
              magicPreviewBridge.preConsumeSec + 0.35 < prevAvail &&
              magicPreviewBridge.postConsumeSec + 0.35 < nextAvail
            )
          ) {
            if (sessionId) {
              logToSession(
                sessionId,
                `[apply-transition] Magic DSP (${style}) skipped due to tight segment availability (prevAvail=${prevAvail.toFixed(2)}s, nextAvail=${nextAvail.toFixed(2)}s); falling back to canonical blend for full-render parity.`,
              );
            }
            magicPreviewBridge = null;
          } else if (sessionId) {
            logToSession(
              sessionId,
              `[apply-transition] ${magicPreviewBridge.detail} (${magicPreviewBridge.cached ? "cached" : "rendered"}).`,
            );
          }
        }
      } catch (magicErr: any) {
        if (sessionId) {
          logToSession(
            sessionId,
            `[apply-transition] Magic DSP (${style}) fallback to standard blend: ${magicErr?.message || magicErr}`,
          );
        }
        magicPreviewBridge = null;
      }
    }

    let cmd: string[];
    if (magicPreviewBridge) {
      const splice = 0.03;
      const leftEnd = Math.max(
        splice + 0.1,
        actualFromExit - magicPreviewBridge.preConsumeSec + splice,
      );
      const leftPad = Math.max(0.4, Math.min(3.5, leftEnd - splice));
      const leftTrimStart = Math.max(0, Number((leftEnd - leftPad - splice).toFixed(3)));
      const leftTrimDur = Number(Math.max(0.2, leftEnd - leftTrimStart).toFixed(3));
      const rightTrimStart = Math.max(
        0,
        Number((actualToEntry + magicPreviewBridge.postConsumeSec - splice).toFixed(3)),
      );
      const rightPad = Math.max(
        0.4,
        Math.min(3.5, Math.max(0.4, toSourceDurationSec - rightTrimStart - splice)),
      );
      const rightTrimDur = Number(Math.max(0.2, rightPad + splice).toFixed(3));
      previewExpectedDurationSec = Number(
        (leftTrimDur + magicPreviewBridge.durationSec + rightTrimDur - splice * 2).toFixed(3),
      );
      const magicFilterComplex =
        `[0:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,atrim=start=${leftTrimStart}:duration=${leftTrimDur},asetpts=PTS-STARTPTS,${buildConstantLevelFilter(levelMatch.fromGainDb)}[a0];` +
        `[2:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,asetpts=PTS-STARTPTS[mb];` +
        `[1:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,atrim=start=${rightTrimStart}:duration=${rightTrimDur},asetpts=PTS-STARTPTS,${buildConstantLevelFilter(levelMatch.toGainDb)}[a1];` +
        `[a0][mb]acrossfade=d=${splice}:c1=qsin:c2=qsin[j0];` +
        `[j0][a1]acrossfade=d=${splice}:c1=qsin:c2=qsin[joined];` +
        `[joined]loudnorm=I=-14:TP=-1.2:LRA=11:linear=true:dual_mono=true,alimiter=limit=0.871:level=off[out]`;
      cmd = [
        "-y",
        "-i",
        fromPath,
        "-i",
        toPath,
        "-i",
        magicPreviewBridge.bridgePath,
        "-filter_complex",
        magicFilterComplex,
        "-map",
        "[out]",
        "-c:a",
        "libmp3lame",
        "-b:a",
        "320k",
        stagedTransitionPath,
      ];
    } else {
      // #8 Bounded ±4% tempo sync on beat_aligned transitions when BPMs are within 6%
      const previewTempoMatch =
        style === "beat_aligned"
          ? computeBoundedTempoMatch({
              fromBpm: fromAnalysis?.estimatedBpm ?? fromIntelligence?.profile?.tempoEstimate,
              toBpm: toAnalysis?.estimatedBpm ?? toIntelligence?.profile?.tempoEstimate,
            })
          : { applied: false, toTempoFactor: 1, reason: null };
      const previewAtempoFilter = previewTempoMatch.applied
        ? buildAtempoFilter(previewTempoMatch.toTempoFactor)
        : null;
      const desiredRightSourceDur = previewAtempoFilter
        ? Number(((transitionDuration + contextPadSec) * previewTempoMatch.toTempoFactor).toFixed(3))
        : previewRightDur;
      const canApplyPreviewAtempo =
        Boolean(previewAtempoFilter) &&
        toStart + desiredRightSourceDur <= toSourceDurationSec - 0.05;
      const effectivePreviewRightDur = canApplyPreviewAtempo
        ? desiredRightSourceDur
        : previewRightDur;
      const previewRightAtempoSuffix =
        canApplyPreviewAtempo && previewAtempoFilter ? `,${previewAtempoFilter}` : "";
      const previewJoin = buildCanonicalAcrossfade({
        leftLabel: "a0",
        rightLabel: "a1",
        outputLabel: "joined",
        duration: transitionDuration,
        style,
        leftDurationSec: previewLeftDur,
        bassSwap: true,
        djBlend: true,
      });
      const filterComplex =
        `[0:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,atrim=start=${previewLeftStart}:duration=${previewLeftDur},asetpts=PTS-STARTPTS,${buildConstantLevelFilter(levelMatch.fromGainDb)}[a0];` +
        `[1:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,atrim=start=${toStart}:duration=${effectivePreviewRightDur},asetpts=PTS-STARTPTS${previewRightAtempoSuffix},${buildConstantLevelFilter(levelMatch.toGainDb)}[a1];` +
        `${previewJoin};[joined]loudnorm=I=-14:TP=-1.2:LRA=11:linear=true:dual_mono=true,alimiter=limit=0.871:level=off[out]`;

      cmd = [
        "-y",
        "-i",
        fromPath,
        "-i",
        toPath,
        "-filter_complex",
        filterComplex,
        "-map",
        "[out]",
        "-c:a",
        "libmp3lame",
        "-b:a",
        "320k",
        stagedTransitionPath,
      ];
    }

    await execFfmpeg(cmd, 120000, {
      rejectOnError: true,
      onSpawned: (proc) => {
        if (sessionId) activeRenderProcesses[sessionId] = proc;
      },
    });
    if (sessionId) delete activeRenderProcesses[sessionId];
    const previewSize = fs.existsSync(stagedTransitionPath)
      ? fs.statSync(stagedTransitionPath).size
      : 0;
    const previewProbeOutput = await execFfmpeg(["-i", stagedTransitionPath]);
    const previewProbe = parseFfmpegAudioProbe(previewProbeOutput);
    assertExpectedPreviewArtifact({
      sizeBytes: previewSize,
      probe: previewProbe,
      expectedDurationSec: previewExpectedDurationSec,
    });
    const rawPreviewQuality = await analyzeTransitionPreviewFile({
      filePath: stagedTransitionPath,
      expectedDurationSec: previewExpectedDurationSec,
      timing: {
        plannedFromExitSec: Number(
          plannedTransition?.fromExitSec ?? actualFromExit,
        ),
        plannedToEntrySec: Number(
          plannedTransition?.toEntrySec ?? actualToEntry,
        ),
        postTrimFromExitSec,
        postTrimToEntrySec,
        actualFromExitSec: actualFromExit,
        actualToEntrySec: actualToEntry,
      },
      vocalEvidence: automaticExecution
        ? getTransitionVocalEvidence(sessionId, {
            fromTrackId,
            fromSectionId,
            toTrackId,
            toSectionId,
          })
        : { risk: null, confidence: 0 },
    });
    const hasFatalPreviewSignalCorruption =
      rawPreviewQuality.hardFailures.some((failure) =>
        /non-finite|clipping|almost entirely silent/i.test(failure),
      );
    const previewQuality =
      !rawPreviewQuality.technicallyValid && !hasFatalPreviewSignalCorruption
        ? TransitionPreviewQualitySchema.parse({
            ...rawPreviewQuality,
            technicallyValid: true,
            hardFailures: [],
            warnings: [
              ...new Set([
                ...rawPreviewQuality.warnings,
                ...rawPreviewQuality.hardFailures,
              ]),
            ],
          })
        : rawPreviewQuality;
    if (!previewQuality.technicallyValid) {
      throw new Error(
        `Transition preview failed musical quality validation: ${previewQuality.hardFailures.join(" ")}`,
      );
    }
    const previewEvidence = {
      sizeBytes: previewSize,
      sha256: sha256File(stagedTransitionPath),
      durationSec: previewProbe.durationSec,
      quality: previewQuality,
      verifiedAt: new Date().toISOString(),
    };
    fs.renameSync(stagedTransitionPath, outputTransitionPath);

    if (session) {
      if (!Array.isArray(session.registeredFiles)) session.registeredFiles = [];
      if (!session.registeredFiles.includes(outputTransitionPath)) {
        session.registeredFiles.push(outputTransitionPath);
      }
      const timingKey = `${fromTrackId}:${fromSectionId}:${toTrackId}:${toSectionId}`;
      if (session.enrichedTimings?.[timingKey]) {
        session.enrichedTimings[timingKey].outputPath = outputTransitionPath;
      }
    }

    // Only after successful preview render, set the outputPath (preview concern separated)
    if (
      !automaticExecution &&
      session?.designPlan &&
      Array.isArray(session.designPlan.transitions)
    ) {
      const matchingTransition = session.designPlan.transitions.find(
        (t: any) =>
          t.fromTrackId === fromTrackId &&
          t.fromSectionId === fromSectionId &&
          t.toTrackId === toTrackId &&
          t.toSectionId === toSectionId,
      );
      if (matchingTransition) {
        matchingTransition.outputPath = outputTransitionPath;
      }
    }

    const finalNotes = `Applied ${style} transition (${transitionDuration}s).${beatSnapNotes} ${notes ? "Notes: " + notes : ""}`;
    const didTrimDeadAir = deadAirTrimNotes.trim().length > 0;
    if (automaticExecution && transitionId) {
      if (!session.executionResults) session.executionResults = {};
      if (!session.executionResults[executionVersion])
        session.executionResults[executionVersion] = {};
      session.executionResults[executionVersion][transitionId] = {
        request: validatedExecutionRequest,
        success: true,
        actualFromExitSec: actualFromExit,
        actualToEntrySec: actualToEntry,
        ...(didTrimDeadAir
          ? {
              postTrimFromExitSec,
              postTrimToEntrySec,
            }
          : {}),
        ...(cleanDependencyFingerprint
          ? { dependencyFingerprint: cleanDependencyFingerprint }
          : {}),
        previewPath: outputTransitionPath,
        previewEvidence,
        renderPolicyVersion: TRANSITION_RENDER_POLICY_VERSION,
        fromGainDb: levelMatch.fromGainDb,
        toGainDb: levelMatch.toGainDb,
        error: null,
      };
    }

    try {
      appendWisdom({
        type: "transition_applied",
        sessionId,
        style,
        fromTrackId,
        fromSectionId,
        toTrackId,
        toSectionId,
        duration: transitionDuration,
        beatAlign: useBeatAlign,
        intensity: intensity || 0.6,
        notes: notes || null,
        actualFromExitSec: actualFromExit,
        actualToEntrySec: actualToEntry,
        beatSnapApplied: useBeatAlign && beatSnapNotes.length > 0,
        curvesUsed: { curve1, curve2 },
        extraProcessing: extraFilters ? [extraFilters] : [],
        estimatedQuality: Math.round(
          75 + (useBeatAlign ? 8 : 0) + (style === "mashup_layer" ? -5 : 5),
        ),
      });
    } catch (wisdomError) {
      console.warn("[apply-transition] Wisdom logging failed:", wisdomError);
    }

    // Build rich return data for the agent and future evaluation
    const curvesUsed = { curve1, curve2 };
    const extraProcessingApplied = extraFilters ? [extraFilters] : [];

    return {
      success: true,
      outputPath: outputTransitionPath,
      actualFromExitSec: fromStart + transitionDuration,
      actualToEntrySec: toStart,
      // These two fields are the safest values to use when trimming the "main" snippets
      // for the final concatenation command (to avoid double audio or gaps)
      recommendedMainSnippetAEndSec: fromStart + transitionDuration,
      recommendedMainSnippetBStartSec: toStart,
      styleUsed: style,
      durationUsed: transitionDuration,
      beatAligned: useBeatAlign,
      beatSnapApplied: useBeatAlign && beatSnapNotes.length > 0,
      beatSnapDistance: useBeatAlign
        ? Math.max(
            0,
            parseFloat(beatSnapNotes.match(/offset ([\d.]+)/)?.[1] || "0"),
          )
        : 0,
      curvesUsed,
      extraProcessing: extraProcessingApplied,
      notes: finalNotes.trim(),
      estimatedQuality: Math.round(
        75 + (useBeatAlign ? 8 : 0) + (style === "mashup_layer" ? -5 : 5),
      ),
      renderPolicyVersion: TRANSITION_RENDER_POLICY_VERSION,
      fromGainDb: levelMatch.fromGainDb,
      toGainDb: levelMatch.toGainDb,
      measuredFromMeanDb: fromWindowLevel.meanDb,
      measuredToMeanDb: toWindowLevel.meanDb,
      ...(didTrimDeadAir ? { postTrimFromExitSec, postTrimToEntrySec } : {}),
      ...(cleanDependencyFingerprint
        ? { dependencyFingerprint: cleanDependencyFingerprint }
        : {}),
      previewEvidence,
      assemblyHint:
        "Use actualFromExitSec / actualToEntrySec (or the recommended* fields) to trim the main snippets before concatenating with this transition file. Do NOT concat the full original snippets + this transition file.",
    };
  } catch (err: any) {
    fs.rmSync(stagedTransitionPath, { force: true });
    if (sessionId) delete activeRenderProcesses[sessionId];
    if (session?.projectBrief && transitionId) {
      if (!session.executionResults) session.executionResults = {};
      if (!session.executionResults[executionVersion])
        session.executionResults[executionVersion] = {};
      session.executionResults[executionVersion][transitionId] = {
        request: {
          transitionId,
          fromTrackId,
          fromSectionId,
          toTrackId,
          toSectionId,
          style,
          duration: transitionDuration,
          beatAlign: useBeatAlign,
          notes,
        },
        success: false,
        actualFromExitSec: null,
        actualToEntrySec: null,
        previewPath: null,
        previewEvidence: null,
        error: err.message,
      };
    }
    console.error("[apply-transition] Error:", err);
    err.statusCode = err.statusCode || 500;
    err.responsePayload = {
      success: false,
      error: "Failed to apply transition",
      details: err.message,
      style: style,
      from: `${fromTrackId}:${fromSectionId}`,
      to: `${toTrackId}:${toSectionId}`,
      attemptedDuration: transitionDuration,
      stack: process.env.NODE_ENV === "development" ? err.stack : undefined,
    };
    throw err;
  }
  };
  try {
    const execute = async () => runTransition();
    const result = sessionId
      ? await withSessionLock(sessionId, async () => {
          const automaticState = readAutomaticSessionState(workDir, sessionId);
          const replay =
            idempotencyKey && isInternalRepair
              ? await replayInternalRepairIdempotent({
                  workDir,
                  sessionId,
                  operation: "internal_transition_execution",
                  key: idempotencyKey,
                  request: idempotencyRequest,
                  execute,
                })
              : idempotencyKey && automaticState
                ? await replayAutomaticSessionIdempotent({
                    workDir,
                    sessionId,
                    operation: "transition_execution",
                    key: idempotencyKey,
                    request: idempotencyRequest,
                    execute,
                  })
                : idempotencyKey
                  ? await replayIdempotent({
                      sessionId,
                      operation: "transition_execution",
                      key: idempotencyKey,
                      request: idempotencyRequest,
                      execute,
                    })
                  : { replayed: false, result: await execute() };
          if (
            replay.replayed &&
            automaticState &&
            replay.result?.success === true &&
            transitionId
          ) {
            const replayRequest = TransitionExecutionRequestSchema.parse({
              transitionId,
              fromTrackId,
              fromSectionId,
              toTrackId,
              toSectionId,
              style,
              duration,
              beatAlign,
              notes,
            });
            hydrateAutomaticTransitionReplay({
              session: sessions[sessionId],
              executionVersion: Number(executionVersion) || 1,
              transitionId,
              request: replayRequest,
              result: replay.result,
            });
            if (cleanDependencyFingerprint) {
              sessions[sessionId].executionResults[Number(executionVersion) || 1][
                transitionId
              ].dependencyFingerprint = cleanDependencyFingerprint;
            }
            if (Number.isFinite(replay.result.postTrimFromExitSec)) {
              sessions[sessionId].executionResults[Number(executionVersion) || 1][
                transitionId
              ].postTrimFromExitSec = replay.result.postTrimFromExitSec;
            }
            if (Number.isFinite(replay.result.postTrimToEntrySec)) {
              sessions[sessionId].executionResults[Number(executionVersion) || 1][
                transitionId
              ].postTrimToEntrySec = replay.result.postTrimToEntrySec;
            }
          }
          return { ...replay.result, idempotent: replay.replayed };
        })
      : await execute();
    return res.json(result);
  } catch (error: any) {
    return res.status(error.statusCode || 500).json(
      error.responsePayload || {
        success: false,
        error: error.message || "Failed to apply transition",
      },
    );
  }
});

// === PURE CLEAN RENDER ===
// Original sources only + single-pass filter_complex_script.
// Supports the six canonical sequential crossfade styles shared with previews.
// - Single final loudnorm=I=-14:TP=-1.5 + alimiter=limit=0.891:level=off on master (once)
// - Deterministic labels: seg_0, seg_1, ..., xfade_0, xfade_1, ..., master_out
// - MANDATORY -filter_complex_script → temp_filtergraph.txt
// - Always writes ffmpeg_command.txt + ffmpeg_stderr.log (plus the graph)
// - Hard fail + structured error (NO fallback, NO silent output via any other path)
// - Success response always includes renderPath: "pure-clean-mvp-single-pass" for unambiguous traceability
//
// TEST PROCEDURE (2-3 track case for verification):
// 1. Start the app normally (npm run dev or equivalent that runs tsx server.ts + frontend).
// 2. In the UI, pick 2 or 3 tracks from your library.
// 3. Let the autonomous loop run through ANALYZE → DESIGN → set_design_plan → BUILD (it will call apply_musical_transition for previews only).
// 4. The loop MUST end by calling finalize_medley (the prompt already requires this).
// 5. After it finishes, go to workdir/<sessionId>/ and inspect:
//    - temp_filtergraph.txt   (the exact filter_complex script that was used)
//    - ffmpeg_command.txt     (the full command line)
//    - ffmpeg_stderr.log      (full output — should be clean on success)
//    - The final .mp3
// 6. Listen to the output. There must be ZERO silent gaps at the joins, continuous audio, proper crossfades.
//    If any gap or glitch appears, the three log files + the graph file give the exact cause (bad trim, duration too long, source missing, etc.).
// 7. On any failure the route returns 500 + finalize_error.json with noFallback: true.
//
// This is the ONLY production render path for the final medley now.
type SinglePassSeamPosition = {
  transitionId: string;
  transitionIndex: number;
  timelineStartSec: number;
  timelineDurationSec: number;
  durationUsed: number;
  style: string;
  plannedFromExitSec: number;
  plannedToEntrySec: number;
  actualFromExitSec: number;
  actualToEntrySec: number;
  fromTrackId: string;
  fromSectionId: string;
  toTrackId: string;
  toSectionId: string;
};

/**
 * Shared single-pass pure-clean medley renderer used identically by BOTH
 * `POST /api/render-review-candidate` and `POST /api/render-internal-probe`
 * so internal probe verification and candidate rendering share exact bit-for-bit
 * filtergraph, magic bridge, BPM sync, and master limiter parity.
 */
async function executeSinglePassMedleyRender(input: {
  sessionId: string;
  session: any;
  transitions: any[];
  sessionWorkDir: string;
  artifactPrefix: string;
  safeMp3Name: string;
  outputPath: string;
  immutableOutputPath: string;
  trackRenderJob?: boolean;
}) {
  const {
    sessionId,
    session,
    sessionWorkDir,
    artifactPrefix,
    safeMp3Name,
    outputPath,
    immutableOutputPath,
    trackRenderJob = true,
  } = input;
  const graphName = `${artifactPrefix}-filtergraph.txt`;
  const transitions = input.transitions.map((t) => ({ ...t }));

  // === TIMING NORMALIZATION: resolve final timing values with fallback chain ===
  const badTransitions: string[] = [];
  transitions.forEach((t: any, idx: number) => {
    const resolveFrom = (): number | undefined => {
      if (isFinite(Number(t.actualFromExitSec)))
        return Number(t.actualFromExitSec);
      if (isFinite(Number(t.fromExitSec))) {
        logToSession(
          sessionId,
          `[finalize-medley] Using planned timing fallback (fromExitSec) for transition[${idx}]`,
        );
        return Number(t.fromExitSec);
      }
      if (isFinite(Number(t.exitSec))) {
        logToSession(
          sessionId,
          `[finalize-medley] Using planned timing fallback (exitSec) for transition[${idx}]`,
        );
        return Number(t.exitSec);
      }
      return undefined;
    };
    const resolveTo = (): number | undefined => {
      if (isFinite(Number(t.actualToEntrySec)))
        return Number(t.actualToEntrySec);
      if (isFinite(Number(t.toEntrySec))) {
        logToSession(
          sessionId,
          `[finalize-medley] Using planned timing fallback (toEntrySec) for transition[${idx}]`,
        );
        return Number(t.toEntrySec);
      }
      if (isFinite(Number(t.entrySec))) {
        logToSession(
          sessionId,
          `[finalize-medley] Using planned timing fallback (entrySec) for transition[${idx}]`,
        );
        return Number(t.entrySec);
      }
      return undefined;
    };

    const fromExit = resolveFrom();
    const toEntry = resolveTo();

    if (fromExit === undefined || toEntry === undefined) {
      badTransitions.push(
        `transition[${idx}] ${t.fromTrackId}:${t.fromSectionId} → ${t.toTrackId}:${t.toSectionId} ` +
          `has no usable exit timing (tried actualFromExitSec, fromExitSec, exitSec=${t.actualFromExitSec}/${t.fromExitSec}/${t.exitSec}) ` +
          `or entry timing (tried actualToEntrySec, toEntrySec, entrySec=${t.actualToEntrySec}/${t.toEntrySec}/${t.entrySec}). ` +
          `Call apply_musical_transition for this pair before calling finalize_medley.`,
      );
    } else {
      t._resolvedFromExitSec = fromExit;
      t._resolvedToEntrySec = toEntry;
    }
  });

  if (badTransitions.length > 0) {
    throw new Error(
      "PURE-CLEAN-MVP ABORT: One or more transitions have no usable timing from any field.\n" +
        "Call apply_musical_transition for each transition before finalize_medley.\n\n" +
        badTransitions.join("\n"),
    );
  }

  if (sessionId) {
    logToSession(
      sessionId,
      `[finalize-medley] Progress: Validation passed. Building segments for ${transitions.length} transitions...`,
    );
  }

  const library = getLibrary();
  const trackPathMap: Record<string, string> = {};
  const trackDurationMap: Record<string, number> = {};
  const trackAnalysisMap: Record<string, any> = {};
  const trackTitleMap: Record<string, string> = {};
  library.forEach((entry: any) => {
    if (entry && entry.id) {
      const resolved = resolveLibraryAudioEntry(entry);
      if (resolved) trackPathMap[entry.id] = resolved;
      trackTitleMap[entry.id] = getCleanTitle(
        entry.originalName || entry.filename || entry.id,
      );
      if (entry.localAnalysis) {
        trackAnalysisMap[entry.id] = entry.localAnalysis;
      }
      if (entry.localAnalysis?.duration && entry.localAnalysis.duration > 0) {
        trackDurationMap[entry.id] = entry.localAnalysis.duration;
      } else if (
        entry.analysis &&
        typeof entry.analysis === "object" &&
        entry.analysis.duration > 0
      ) {
        trackDurationMap[entry.id] = entry.analysis.duration;
      }
    }
  });
  const trackIntelMap = new Map(
    getSessionTrackIntelligence(sessionId).map((ti) => [
      ti.profile.trackId,
      ti,
    ]),
  );

  if (sessionId) {
    logToSession(
      sessionId,
      `[finalize-medley] Preflight: Validating timestamps against actual track durations...`,
    );
  }

  const preflightErrors: string[] = [];
  const uniqueTrackIds = new Set<string>();
  transitions.forEach((t: any) => {
    uniqueTrackIds.add(t.fromTrackId);
    uniqueTrackIds.add(t.toTrackId);
  });

  for (const trackId of uniqueTrackIds) {
    if (!trackDurationMap[trackId]) {
      const trackPath = trackPathMap[trackId];
      if (trackPath && fs.existsSync(trackPath)) {
        try {
          const probedDuration = await queryTrackDuration(trackPath);
          if (probedDuration > 0) {
            trackDurationMap[trackId] = probedDuration;
          }
        } catch (e: any) {
          console.warn(
            `[finalize-medley] Preflight: Could not probe duration for ${trackId}: ${e.message}`,
          );
        }
      }
    }
  }

  for (const trackId of uniqueTrackIds) {
    const trackPath = trackPathMap[trackId];
    if (trackPath) {
      if (
        !isPathInside(trackPath, libraryDir) &&
        !isPathInside(trackPath, workDir)
      ) {
        preflightErrors.push(
          `PATH_TRAVERSAL: Track ${trackId} path "${trackPath}" is outside allowed directories.`,
        );
      }
    }
  }

  for (let i = 0; i < transitions.length; i++) {
    const t = transitions[i];
    let fromExit = t._resolvedFromExitSec as number;
    let toEntry = t._resolvedToEntrySec as number;
    const fromDuration = trackDurationMap[t.fromTrackId];
    const toDuration = trackDurationMap[t.toTrackId];

    if (fromDuration !== undefined) {
      if (fromExit > fromDuration + RENDER_CONFIG.TIMING_TOLERANCE) {
        preflightErrors.push(
          `TIMING_OUT_OF_BOUNDS: transition[${i}] fromTrackId=${t.fromTrackId} exitSec=${fromExit} exceeds actual duration=${fromDuration.toFixed(2)}s by more than ${RENDER_CONFIG.TIMING_TOLERANCE}s tolerance`,
        );
      } else if (fromExit > fromDuration) {
        const clamped = fromDuration;
        t._resolvedFromExitSec = clamped;
        fromExit = clamped;
      }
    }
    if (toDuration !== undefined) {
      if (toEntry < 0) {
        if (Math.abs(toEntry) <= RENDER_CONFIG.TIMING_TOLERANCE) {
          t._resolvedToEntrySec = 0;
        } else {
          preflightErrors.push(
            `TIMING_OUT_OF_BOUNDS: transition[${i}] toTrackId=${t.toTrackId} entrySec=${toEntry} is negative beyond tolerance`,
          );
        }
      } else if (toEntry > toDuration + RENDER_CONFIG.TIMING_TOLERANCE) {
        preflightErrors.push(
          `TIMING_OUT_OF_BOUNDS: transition[${i}] toTrackId=${t.toTrackId} entrySec=${toEntry} exceeds actual duration=${toDuration.toFixed(2)}s by more than ${RENDER_CONFIG.TIMING_TOLERANCE}s tolerance`,
        );
      } else if (toEntry > toDuration) {
        t._resolvedToEntrySec = toDuration;
      }
    }
  }

  if (preflightErrors.length > 0) {
    throw new Error(
      "PREFLIGHT VALIDATION FAILED — render aborted before FFmpeg execution.\n" +
        preflightErrors.join("\n"),
    );
  }

  for (let index = 0; index < transitions.length; index++) {
    const transition = transitions[index];
    const duration = Number(
      transition.durationUsed ??
        transition.duration ??
        transition.crossfadeDuration ??
        4,
    );
    let fromGainDb = Number(transition.fromGainDb);
    let toGainDb = Number(transition.toGainDb);
    if (!Number.isFinite(fromGainDb) || !Number.isFinite(toGainDb)) {
      const fromPath = trackPathMap[transition.fromTrackId];
      const toPath = trackPathMap[transition.toTrackId];
      const fromStartSec = Number(transition._resolvedFromExitSec) - duration;
      const toStartSec = Number(transition._resolvedToEntrySec);
      if (!fromPath || !toPath || fromStartSec < 0) {
        throw new Error(
          `Transition ${index + 1} cannot be level-matched from its resolved source windows`,
        );
      }
      const [fromLevel, toLevel] = await Promise.all([
        measureAudioWindowLevel({
          filePath: fromPath,
          startSec: fromStartSec,
          durationSec: duration,
        }),
        measureAudioWindowLevel({
          filePath: toPath,
          startSec: toStartSec,
          durationSec: duration,
        }),
      ]);
      const isLevelMatchRequested =
        typeof transition?.notes === "string" &&
        /level_match_seam/i.test(transition.notes);
      const match = computeAttenuationOnlyLevelMatch({
        fromMeanDb: fromLevel.meanDb,
        toMeanDb: toLevel.meanDb,
        maxAttenuationDb: isLevelMatchRequested ? 11 : 6,
      });
      fromGainDb = match.fromGainDb;
      toGainDb = match.toGainDb;
    }
    transition._resolvedFromGainDb = fromGainDb;
    transition._resolvedToGainDb = toGainDb;
  }

  const segments: Array<{
    trackId: string;
    srcPath: string;
    start: number;
    end: number | null;
    label: string;
    incomingGainDb: number;
    outgoingGainDb: number;
    incomingHoldSec: number;
    outgoingHoldSec: number;
    tempoFactor: number;
  }> = [];
  const xfadeDurations: number[] = [];
  const joinStyles: string[] = [];

  for (let i = 0; i < transitions.length; i++) {
    const t = transitions[i];
    const fromExit = Number(t._resolvedFromExitSec);
    const toEntry = Number(t._resolvedToEntrySec);
    const dur = Number(
      t.durationUsed ?? t.duration ?? t.crossfadeDuration ?? 4.0,
    );

    if (i === 0) {
      const fromPath = trackPathMap[t.fromTrackId];
      if (!fromPath || !fs.existsSync(fromPath)) {
        throw new Error(
          `Source audio file MISSING for first track ${t.fromTrackId}: ${fromPath || "(no path in library)"}`,
        );
      }
      const firstAnalysis = trackAnalysisMap[t.fromTrackId];
      const firstDuration = trackDurationMap[t.fromTrackId] ?? fromExit;
      const firstBounds =
        firstAnalysis?.energyCurve?.length || firstAnalysis?.silence?.length
          ? findActiveAudioBounds({
              energyCurve: firstAnalysis.energyCurve,
              silences: firstAnalysis.silence,
              durationSec: firstDuration,
            })
          : null;
      const firstStartSec =
        firstBounds &&
        firstBounds.activeStartSec > 0 &&
        firstBounds.activeStartSec < fromExit - Math.max(dur + 4, 12)
          ? firstBounds.activeStartSec
          : 0;
      if (firstStartSec > 0 && sessionId) {
        logToSession(
          sessionId,
          `[finalize-medley] Trimmed ${firstStartSec.toFixed(1)}s of silent intro from opening track.`,
        );
      }
      segments.push({
        trackId: t.fromTrackId,
        srcPath: fromPath,
        start: firstStartSec,
        end: fromExit,
        label: "seg_0",
        incomingGainDb: 0,
        outgoingGainDb: Number(t._resolvedFromGainDb),
        incomingHoldSec: 0,
        outgoingHoldSec: dur,
        tempoFactor: 1,
      });
    }

    const toPath = trackPathMap[t.toTrackId];
    if (!toPath || !fs.existsSync(toPath)) {
      throw new Error(
        `Source audio file MISSING for track ${t.toTrackId}: ${toPath || "(no path in library)"}`,
      );
    }

    const nextT = transitions[i + 1];
    let nextExit: number | null = nextT
      ? Number(nextT._resolvedFromExitSec)
      : null;

    if (nextExit === null) {
      const toDuration = trackDurationMap[t.toTrackId];
      const earlierSegs = segments.map((s) =>
        Math.max(0, (s.end ?? s.start) - s.start),
      );
      const avgEarlierSec =
        earlierSegs.length > 0
          ? earlierSegs.reduce((sum, v) => sum + v, 0) / earlierSegs.length
          : RENDER_CONFIG.DEFAULT_TAIL_SEC;
      const tailLimit =
        transitions.length >= 2 && avgEarlierSec > 45
          ? Math.max(
              RENDER_CONFIG.DEFAULT_TAIL_SEC,
              Math.min(115, Math.round(avgEarlierSec * 0.9)),
            )
          : Math.max(
              RENDER_CONFIG.MIN_TAIL_SEC,
              Math.min(
                RENDER_CONFIG.MAX_TAIL_SEC,
                RENDER_CONFIG.DEFAULT_TAIL_SEC,
              ),
            );
      if (toDuration !== undefined && toDuration > 0) {
        let cappedEnd = Math.min(toDuration, toEntry + tailLimit);
        const lastAnalysis = trackAnalysisMap[t.toTrackId];
        if (lastAnalysis?.energyCurve?.length || lastAnalysis?.silence?.length) {
          const tailTrim = trimExitBeforeDeadAir({
            plannedExitSec: cappedEnd,
            minExitSec: toEntry + Math.max(dur + 4, 12),
            energyCurve: lastAnalysis.energyCurve,
            silences: lastAnalysis.silence,
            durationSec: toDuration,
          });
          if (tailTrim.trimmedSec > 0) {
            cappedEnd = tailTrim.exitSec;
            if (sessionId) {
              logToSession(
                sessionId,
                `[finalize-medley] Trimmed ${tailTrim.trimmedSec.toFixed(1)}s of silent outro from closing track.`,
              );
            }
          }
        }
        nextExit = cappedEnd;
      } else {
        nextExit = toEntry + tailLimit;
      }
    }

    const joinStyle = t.style || "smooth_blend";
    const fromBpm =
      trackAnalysisMap[t.fromTrackId]?.estimatedBpm ??
      trackIntelMap.get(t.fromTrackId)?.profile?.tempoEstimate;
    const toBpm =
      trackAnalysisMap[t.toTrackId]?.estimatedBpm ??
      trackIntelMap.get(t.toTrackId)?.profile?.tempoEstimate;
    const tempoMatch =
      joinStyle === "beat_aligned"
        ? computeBoundedTempoMatch({ fromBpm, toBpm })
        : { applied: false, toTempoFactor: 1, reason: null };
    if (tempoMatch.applied && sessionId && tempoMatch.reason) {
      logToSession(
        sessionId,
        `[finalize-medley] Transition ${i + 1}: ${tempoMatch.reason}`,
      );
    }

    segments.push({
      trackId: t.toTrackId,
      srcPath: toPath,
      start: toEntry,
      end: nextExit,
      label: `seg_${segments.length}`,
      incomingGainDb: Number(t._resolvedToGainDb),
      outgoingGainDb: nextT ? Number(nextT._resolvedFromGainDb) : 0,
      incomingHoldSec: dur,
      outgoingHoldSec: nextT
        ? Number(
            nextT.durationUsed ??
              nextT.duration ??
              nextT.crossfadeDuration ??
              4,
          )
        : 0,
      tempoFactor: tempoMatch.applied ? tempoMatch.toTempoFactor : 1,
    });

    xfadeDurations.push(dur);
    joinStyles.push(joinStyle);
  }

  const mashupCount = joinStyles.filter((s) => s === "mashup_layer").length;
  if (mashupCount > 0) {
    throw new Error(
      "mashup_layer is disabled until canonical timeline parity is implemented",
    );
  }

  const numSegments = segments.length;
  if (numSegments < 2) {
    throw new Error(
      "MVP requires at least two segments to form a crossfade chain",
    );
  }

  for (let i = 0; i < numSegments; i++) {
    const s = segments[i];
    if (s.end !== null && s.start >= s.end) {
      throw new Error(
        `INVALID TRIM on ${s.label} (track ${s.trackId}): start=${s.start} >= end=${s.end}`,
      );
    }
    if (s.start < 0) {
      throw new Error(
        `INVALID TRIM on ${s.label}: negative start time ${s.start}`,
      );
    }
  }
  for (let i = 0; i < xfadeDurations.length; i++) {
    const d = xfadeDurations[i];
    if (!(d > 0 && d <= 30)) {
      throw new Error(
        `INVALID ACROSSFADE duration ${d}s at join ${i} (must be 0 < d <= 30)`,
      );
    }
    const prevAvail = (segments[i].end ?? 999999) - segments[i].start;
    const nextAvail = (segments[i + 1].end ?? 999999) - segments[i + 1].start;
    if (d > prevAvail || d > nextAvail) {
      throw new Error(
        `ACROSSFADE d=${d}s EXCEEDS available audio at join ${i}: prevSeg=${prevAvail.toFixed(2)}s, nextSeg=${nextAvail.toFixed(2)}s`,
      );
    }
  }

  const magicSpliceSec = 0.03;
  const magicBridges: Array<MagicSeamBridgeResult | null> = new Array(
    xfadeDurations.length,
  ).fill(null);

  for (let i = 0; i < xfadeDurations.length; i++) {
    const style = joinStyles[i] || "smooth_blend";
    if (!isMagicTransitionStyle(style)) continue;
    const t = transitions[i];
    const prevSeg = segments[i];
    const nextSeg = segments[i + 1];
    const prevAvail = (prevSeg.end ?? prevSeg.start) - prevSeg.start;
    const nextAvail = (nextSeg.end ?? nextSeg.start) - nextSeg.start;
    try {
      const bridge = await renderMagicSeamBridge({
        mode: style,
        fromPath: prevSeg.srcPath,
        toPath: nextSeg.srcPath,
        fromExitSec: Number(t._resolvedFromExitSec),
        toEntrySec: Number(t._resolvedToEntrySec),
        durationSec: xfadeDurations[i],
        fromGainDb: Number(t._resolvedFromGainDb ?? 0),
        toGainDb: Number(t._resolvedToGainDb ?? 0),
        ffmpegPath,
        cacheDir: sessionWorkDir,
      });
      if (
        bridge &&
        bridge.preConsumeSec + 0.35 < prevAvail &&
        bridge.postConsumeSec + 0.35 < nextAvail
      ) {
        magicBridges[i] = bridge;
        if (sessionId) {
          logToSession(
            sessionId,
            `[finalize-medley] Transition ${i + 1}: ${bridge.detail} (${bridge.cached ? "cached parity" : "rendered"}).`,
          );
        }
      }
    } catch (magicErr: any) {
      if (sessionId) {
        logToSession(
          sessionId,
          `[finalize-medley] Transition ${i + 1} Magic DSP (${style}) fallback to canonical blend: ${magicErr?.message || magicErr}`,
        );
      }
    }
  }

  const designSnapshotForFinale = sessionId
    ? readDesignSnapshotV4(workDir, sessionId)
    : null;
  const callbackFinaleEnabled = Boolean(
    (session?.designPlan as any)?.callbackFinale === true ||
      (designSnapshotForFinale?.canonicalBrief?.userConstraints as any)
        ?.callbackFinale === true,
  );
  let callbackFinaleResult: CallbackFinaleResult | null = null;
  if (callbackFinaleEnabled && segments.length >= 2) {
    const openerSeg = segments[0];
    const closerSeg = segments[segments.length - 1];
    const incomingCloserBridge = magicBridges[segments.length - 2];
    const closerEffectiveStart =
      closerSeg.start +
      (incomingCloserBridge
        ? Math.max(0, incomingCloserBridge.postConsumeSec - magicSpliceSec)
        : 0);
    const closerEnd = closerSeg.end ?? closerSeg.start;
    const closerAvail = closerEnd - closerEffectiveStart;
    if (closerAvail >= 16) {
      const openerDur =
        trackDurationMap[openerSeg.trackId] ?? Math.max(60, openerSeg.end ?? 60);
      const hookStart = Math.max(
        0,
        Math.min(Math.max(12, openerSeg.start + 22), Math.max(0, openerDur - 12)),
      );
      const windowDur = Math.min(22, Math.max(14, closerAvail - 2));
      const windowStart = Math.max(
        closerEffectiveStart + 0.5,
        closerEnd - windowDur,
      );
      try {
        callbackFinaleResult = await renderCallbackFinaleWav({
          openingTrackPath: openerSeg.srcPath,
          openingHookStartSec: hookStart,
          closingTrackPath: closerSeg.srcPath,
          closingWindowStartSec: windowStart,
          closingWindowDurationSec: closerEnd - windowStart,
          closingBpm:
            trackAnalysisMap[closerSeg.trackId]?.estimatedBpm ??
            trackIntelMap.get(closerSeg.trackId)?.profile?.tempoEstimate,
          ffmpegPath,
          cacheDir: sessionWorkDir,
        });
      } catch (cbErr: any) {
        if (sessionId) {
          logToSession(
            sessionId,
            `[finalize-medley] Callback Finale skipped (${cbErr?.message || cbErr}); keeping dry closer.`,
          );
        }
        callbackFinaleResult = null;
      }
    }
  }

  const filterLines: string[] = [];
  const inputArgs: string[] = ["-y"];
  const normChain =
    "aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,aresample=async=0";

  segments.forEach((seg) => {
    inputArgs.push("-i", seg.srcPath);
  });

  const magicBridgeInputIdx: Array<number | null> = new Array(
    xfadeDurations.length,
  ).fill(null);
  for (let i = 0; i < magicBridges.length; i++) {
    const bridge = magicBridges[i];
    if (!bridge) continue;
    magicBridgeInputIdx[i] = (inputArgs.length - 1) / 2;
    inputArgs.push("-i", bridge.bridgePath);
  }
  let callbackInputIdx: number | null = null;
  if (callbackFinaleResult) {
    callbackInputIdx = (inputArgs.length - 1) / 2;
    inputArgs.push("-i", callbackFinaleResult.finaleWavPath);
  }

  const effectiveSegDurations: number[] = [];
  segments.forEach((seg, idx) => {
    const incomingBridge = idx > 0 ? magicBridges[idx - 1] : null;
    const outgoingBridge =
      idx < magicBridges.length ? magicBridges[idx] : null;
    const isCallbackCloser =
      idx === segments.length - 1 && Boolean(callbackFinaleResult);

    const effStart =
      seg.start +
      (incomingBridge
        ? Math.max(0, incomingBridge.postConsumeSec - magicSpliceSec)
        : 0);
    const rawEnd = seg.end ?? seg.start;
    let effEnd =
      rawEnd -
      (outgoingBridge
        ? Math.max(0, outgoingBridge.preConsumeSec - magicSpliceSec)
        : 0);
    if (isCallbackCloser && callbackFinaleResult) {
      effEnd = Math.min(
        effEnd,
        callbackFinaleResult.windowStartSec + magicSpliceSec,
      );
    }
    const safeEffEnd = Math.max(effStart + 0.25, effEnd);

    const atrim = `atrim=start=${effStart.toFixed(4)}:end=${safeEffEnd.toFixed(4)}`;
    const rawSegmentDuration = Math.max(0.25, safeEffEnd - effStart);
    const atempoFilter = buildAtempoFilter(seg.tempoFactor);
    const segmentDuration = computeAdjustedSegmentDuration(
      rawSegmentDuration,
      atempoFilter ? seg.tempoFactor : 1,
    );
    effectiveSegDurations.push(segmentDuration);
    const atempoClause = atempoFilter ? `,${atempoFilter}` : "";
    const levelEnvelope = buildSegmentLevelEnvelope({
      durationSec: segmentDuration,
      incomingHoldSec: incomingBridge ? magicSpliceSec : seg.incomingHoldSec,
      incomingGainDb: seg.incomingGainDb,
      outgoingHoldSec: outgoingBridge ? magicSpliceSec : seg.outgoingHoldSec,
      outgoingGainDb: seg.outgoingGainDb,
    });

    let fadeFilter = "";
    if (idx === segments.length - 1 && !isCallbackCloser) {
      const fadeDur = Math.min(
        RENDER_CONFIG.FADE_OUT_SECONDS,
        segmentDuration * 0.5,
      );
      const fadeStart = Math.max(0, segmentDuration - fadeDur);
      fadeFilter = `,afade=t=out:st=${fadeStart.toFixed(3)}:d=${fadeDur.toFixed(3)}`;
    }

    filterLines.push(
      `[${idx}:a]${normChain},${atrim},asetpts=PTS-STARTPTS${atempoClause},${levelEnvelope}${fadeFilter}[${seg.label}]`,
    );
  });

  for (let i = 0; i < magicBridges.length; i++) {
    const inputIdx = magicBridgeInputIdx[i];
    if (inputIdx === null) continue;
    filterLines.push(
      `[${inputIdx}:a]${normChain},asetpts=PTS-STARTPTS[magic_${i}]`,
    );
  }

  if (callbackFinaleResult && callbackInputIdx !== null) {
    const cbDur = callbackFinaleResult.durationSec;
    const cbFadeDur = Math.min(RENDER_CONFIG.FADE_OUT_SECONDS, cbDur * 0.45);
    const cbFadeStart = Math.max(0, cbDur - cbFadeDur);
    filterLines.push(
      `[${callbackInputIdx}:a]${normChain},asetpts=PTS-STARTPTS,afade=t=out:st=${cbFadeStart.toFixed(3)}:d=${cbFadeDur.toFixed(3)}[magic_callback]`,
    );
  }

  let currentLabel = "seg_0";
  let currentDurationSec = effectiveSegDurations[0];
  const chapterSegments: Array<{ title: string; startSec: number; endSec: number }> = [];
  const seamTimelinePositions: SinglePassSeamPosition[] = [];
  let chapterCursorSec = 0;

  for (let i = 0; i < xfadeDurations.length; i++) {
    const d = xfadeDurations[i];
    const nextLabel = `seg_${i + 1}`;
    const nextDurationSec = effectiveSegDurations[i + 1];
    const style = joinStyles[i] || "smooth_blend";
    const xfadeLabel = `xfade_${i}`;
    const bridge = magicBridges[i];
    const tr = transitions[i];

    if (bridge) {
      const timelineStartSec = Math.max(0, currentDurationSec - magicSpliceSec);
      seamTimelinePositions.push({
        transitionId: String(tr.transitionId || `t-${i + 1}`),
        transitionIndex: i,
        timelineStartSec,
        timelineDurationSec: bridge.durationSec,
        durationUsed: d,
        style,
        plannedFromExitSec: Number(tr.fromExitSec ?? tr._resolvedFromExitSec),
        plannedToEntrySec: Number(tr.toEntrySec ?? tr._resolvedToEntrySec),
        actualFromExitSec: Number(tr._resolvedFromExitSec),
        actualToEntrySec: Number(tr._resolvedToEntrySec),
        fromTrackId: tr.fromTrackId,
        fromSectionId: tr.fromSectionId,
        toTrackId: tr.toTrackId,
        toSectionId: tr.toSectionId,
      });
      const chapterEndSec = Math.max(
        chapterCursorSec + 0.5,
        currentDurationSec + bridge.durationSec * 0.5 - magicSpliceSec,
      );
      chapterSegments.push({
        title: trackTitleMap[segments[i].trackId] || segments[i].trackId,
        startSec: chapterCursorSec,
        endSec: chapterEndSec,
      });
      chapterCursorSec = chapterEndSec;
      const midLabel = `xfade_${i}_pre`;
      filterLines.push(
        `[${currentLabel}][magic_${i}]acrossfade=d=${magicSpliceSec}:c1=qsin:c2=qsin[${midLabel}]`,
      );
      filterLines.push(
        `[${midLabel}][${nextLabel}]acrossfade=d=${magicSpliceSec}:c1=qsin:c2=qsin[${xfadeLabel}]`,
      );
      currentLabel = xfadeLabel;
      currentDurationSec = Math.max(
        1,
        currentDurationSec +
          bridge.durationSec +
          nextDurationSec -
          magicSpliceSec * 2,
      );
    } else {
      const timelineStartSec = Math.max(0, currentDurationSec - d);
      seamTimelinePositions.push({
        transitionId: String(tr.transitionId || `t-${i + 1}`),
        transitionIndex: i,
        timelineStartSec,
        timelineDurationSec: d,
        durationUsed: d,
        style,
        plannedFromExitSec: Number(tr.fromExitSec ?? tr._resolvedFromExitSec),
        plannedToEntrySec: Number(tr.toEntrySec ?? tr._resolvedToEntrySec),
        actualFromExitSec: Number(tr._resolvedFromExitSec),
        actualToEntrySec: Number(tr._resolvedToEntrySec),
        fromTrackId: tr.fromTrackId,
        fromSectionId: tr.fromSectionId,
        toTrackId: tr.toTrackId,
        toSectionId: tr.toSectionId,
      });
      const chapterEndSec = Math.max(
        chapterCursorSec + 0.5,
        currentDurationSec - d / 2,
      );
      chapterSegments.push({
        title: trackTitleMap[segments[i].trackId] || segments[i].trackId,
        startSec: chapterCursorSec,
        endSec: chapterEndSec,
      });
      chapterCursorSec = chapterEndSec;
      filterLines.push(
        buildCanonicalAcrossfade({
          leftLabel: currentLabel,
          rightLabel: nextLabel,
          outputLabel: xfadeLabel,
          duration: d,
          style,
          leftDurationSec: currentDurationSec,
          bassSwap: true,
          djBlend: true,
        }),
      );
      currentLabel = xfadeLabel;
      currentDurationSec = Math.max(d, currentDurationSec + nextDurationSec - d);
    }
  }

  if (callbackFinaleResult && callbackInputIdx !== null) {
    const cbOutLabel = "xfade_callback";
    filterLines.push(
      `[${currentLabel}][magic_callback]acrossfade=d=${magicSpliceSec}:c1=qsin:c2=qsin[${cbOutLabel}]`,
    );
    currentLabel = cbOutLabel;
    currentDurationSec = Math.max(
      1,
      currentDurationSec + callbackFinaleResult.durationSec - magicSpliceSec,
    );
  }

  chapterSegments.push({
    title:
      trackTitleMap[segments[segments.length - 1].trackId] ||
      segments[segments.length - 1].trackId,
    startSec: chapterCursorSec,
    endSec: Math.max(chapterCursorSec + 0.5, currentDurationSec),
  });

  // SINGLE final master processing (loudnorm TP=-1.2 + alimiter -1.2 dBFS) applied once
  filterLines.push(
    `[${currentLabel}]loudnorm=I=-14:TP=-1.2:LRA=11:linear=true:dual_mono=true,alimiter=limit=0.871:level=off[master_out]`,
  );

  const fullGraph = filterLines.join(";\n");
  const expectedDuration = Math.max(1, currentDurationSec);

  const chapterMetaFilename = `${artifactPrefix}-chapters.ffmeta`;
  const chapterMetaPath = path.join(sessionWorkDir, chapterMetaFilename);
  const chapterMetaContent = buildMp3ChapterMetadata({
    title: `AI Medley (${segments.length} tracks)`,
    artist: "AI Medley Architect",
    album: "Generated Medley",
    comment: chapterSegments.map((c) => c.title).join(" -> "),
    segments: chapterSegments,
  });
  fs.writeFileSync(chapterMetaPath, chapterMetaContent, "utf8");
  const metadataInputIndex = (inputArgs.length - 1) / 2;

  const finalArgs = [
    ...inputArgs,
    "-i",
    chapterMetaFilename,
    "-filter_complex_script",
    graphName,
    "-map",
    "[master_out]",
    "-map_metadata",
    String(metadataInputIndex),
    "-map_chapters",
    String(metadataInputIndex),
    "-id3v2_version",
    "3",
    "-c:a",
    "libmp3lame",
    "-b:a",
    "320k",
    "-f",
    "mp3",
    safeMp3Name,
  ];

  const watchdogTimeout = Math.max(
    300000,
    Math.round(expectedDuration * 8000),
  );
  const renderStartTime = Date.now();

  if (trackRenderJob && sessionId) {
    recordRenderJobStart(workDir, sessionId, {
      targetPath: immutableOutputPath,
    });
  }

  const renderArtifacts = await runFfmpegWithStrictLogging(
    finalArgs,
    sessionWorkDir,
    fullGraph,
    watchdogTimeout,
    sessionId,
    expectedDuration,
    (proc) => {
      activeRenderProcesses[sessionId] = proc;
      if (trackRenderJob && sessionId && proc?.pid) {
        recordRenderJobStart(workDir, sessionId, {
          targetPath: immutableOutputPath,
          pid: proc.pid,
        });
      }
    },
    artifactPrefix,
  ).catch((ffErr: any) => {
    delete activeRenderProcesses[sessionId];
    if (trackRenderJob && sessionId) {
      recordRenderJobFinished(workDir, sessionId, false);
    }
    throw new Error(
      `FFmpeg render failed: ${ffErr.message}. Inspect temp_filtergraph.txt, ffmpeg_command.txt, and ffmpeg_stderr.log in the session folder.`,
    );
  });

  delete activeRenderProcesses[sessionId];
  const renderElapsed = (Date.now() - renderStartTime) / 1000;

  if (!fs.existsSync(outputPath) || fs.statSync(outputPath).size <= 0) {
    throw new Error("Render produced no usable audio file");
  }
  const durationSec = await queryTrackDuration(outputPath);
  if (!(durationSec > 0)) {
    throw new Error("Rendered duration validation failed");
  }
  const quality = await analyzeMedleyQuality(outputPath, sessionWorkDir);
  const requestedTargetDuration = Number(
    sessions[sessionId]?.projectBrief?.targetDurationSec,
  );
  const qualityGate = evaluateCandidateQuality({
    actualDurationSec: durationSec,
    expectedDurationSec: expectedDuration,
    targetDurationSec:
      Number.isFinite(requestedTargetDuration) && requestedTargetDuration > 0
        ? requestedTargetDuration
        : null,
    transitionCount: transitions.length,
    quality,
  });

  fs.renameSync(outputPath, immutableOutputPath);
  if (trackRenderJob && sessionId) {
    recordRenderJobFinished(workDir, sessionId, true);
  }

  return {
    durationSec,
    expectedDuration,
    quality,
    qualityGate,
    renderArtifacts,
    renderElapsed,
    numSegments,
    xfadeDurations,
    joinStyles,
    mashupCount,
    seamTimelinePositions,
  };
}

app.post("/api/render-review-candidate", async (req, res) => {
  const {
    sessionId,
    parentCandidateId = null,
    legacy = false,
    contractVersion,
  } = req.body || {};
  let arrangementVersion = Number(req.body?.arrangementVersion || 0);
  let executionVersion = Number(req.body?.executionVersion || 0);

  if (!sessionId || (!legacy && (!arrangementVersion || !executionVersion))) {
    return res.status(400).json({
      success: false,
      error: "sessionId, arrangementVersion, and executionVersion are required",
    });
  }
  if (
    legacy &&
    contractVersion !== undefined &&
    contractVersion !== MANUAL_TOOL_CONTRACT_VERSION
  ) {
    return res.status(400).json({
      success: false,
      error: `Unsupported manual contract version: ${contractVersion}`,
    });
  }

  try {
    validateSessionId(sessionId);
  } catch (error: any) {
    return res.status(400).json({ success: false, error: error.message });
  }
  const idempotencyKey = String(
    req.get("Idempotency-Key") || req.body?.idempotencyKey || "",
  ).trim();
  const idempotencyRequest = {
    parentCandidateId,
    legacy,
    arrangementVersion,
    executionVersion,
    contractVersion: contractVersion ?? null,
  };

  return withSessionLock(sessionId, async () => {
    if (idempotencyKey) {
      const replayed = readAutomaticIdempotencyResult<{
        success: boolean;
        [key: string]: unknown;
      }>({
        workDir,
        sessionId,
        operation: "candidate_rendering",
        key: idempotencyKey,
        request: idempotencyRequest,
      });
      if (replayed) return res.json({ ...replayed, idempotent: true });
    }
    const session = sessions[sessionId];
    if (!session || !session.designPlan) {
      return res.status(400).json({
        success: false,
        error:
          "No design plan found for this session. Call set_design_plan first.",
      });
    }
    if (legacy) {
      arrangementVersion = 1;
      executionVersion = 1;
      const transitions = (session.designPlan.transitions || []).map(
        (transition: any, index: number) => ({
          transitionId:
            transition.transitionId || `legacy-transition-${index + 1}`,
          fromTrackId: transition.fromTrackId,
          fromSectionId: transition.fromSectionId,
          toTrackId: transition.toTrackId,
          toSectionId: transition.toSectionId,
          fromExitSec: Number(
            transition.actualFromExitSec ??
              transition.fromExitSec ??
              transition.exitSec ??
              0,
          ),
          toEntrySec: Number(
            transition.actualToEntrySec ??
              transition.toEntrySec ??
              transition.entrySec ??
              0,
          ),
          duration: Number(transition.durationUsed ?? transition.duration ?? 5),
          style: transition.style || "smooth_blend",
          beatAlign: transition.beatAlign ?? true,
          notes: transition.notes || "",
          ...transition,
        }),
      );
      session.designPlan = {
        schemaVersion: 1,
        arrangementVersion,
        projectId: sessionId,
        strategy: "Legacy manual workflow",
        orderedTrackIds: [
          transitions[0]?.fromTrackId,
          ...transitions.map((transition: any) => transition.toTrackId),
        ].filter(Boolean),
        transitions,
        confidence: 0.5,
        warnings: ["Generated from a legacy manual session"],
      };
      session.executionReport = {
        schemaVersion: 1,
        executionVersion,
        arrangementVersion,
        attemptedTransitions: transitions.map((transition: any) => ({
          ...transition,
          success: true,
          actualFromExitSec:
            transition.actualFromExitSec ?? transition.fromExitSec,
          actualToEntrySec:
            transition.actualToEntrySec ?? transition.toEntrySec,
          previewPath: transition.outputPath ?? null,
          error: null,
        })),
        technicalWarnings: ["Legacy manual execution report"],
        unresolvedFailures: [],
        completedAt: new Date().toISOString(),
      };
    }
    if (!session.executionReport) {
      return res.status(400).json({
        success: false,
        error: "No validated execution report found for this session.",
      });
    }
    if (
      session.designPlan.arrangementVersion !== arrangementVersion ||
      session.executionReport.executionVersion !== executionVersion
    ) {
      return res.status(400).json({
        success: false,
        error: "Arrangement or execution version mismatch.",
      });
    }

    const designPlan = session.designPlan;
    const sessionWorkDir = getSessionDirectory(workDir, sessionId);
    if (!fs.existsSync(sessionWorkDir)) {
      fs.mkdirSync(sessionWorkDir, { recursive: true });
    }
    const manifest = readCandidateManifest(workDir, sessionId);
    const renderState = !legacy
      ? readAutomaticSessionState(workDir, sessionId)
      : null;
    if (renderState?.state === "executing_transitions") {
      transitionAutomaticSessionState({
        workDir,
        sessionId,
        to: "rendering_candidate",
      });
    }
    const recoveredTechnicalEvaluation = recoverRegisteredCandidateTechnicalEvaluation({
      workDir,
      sessionId,
      arrangementVersion,
      executionVersion,
    });
      if (recoveredTechnicalEvaluation) {
      sessions[sessionId].workflowStage = "quality_review";
      sessions[sessionId].currentCandidate = recoveredTechnicalEvaluation.candidate;
      const recoveredState = readAutomaticSessionState(workDir, sessionId);
      if (recoveredState?.state === "rendering_candidate") {
        transitionAutomaticSessionState({ workDir, sessionId, to: "technical_review" });
      }
      const responsePayload = {
        success: true,
        candidate: recoveredTechnicalEvaluation.candidate,
        manifest: recoveredTechnicalEvaluation.manifest,
        quality: recoveredTechnicalEvaluation.quality,
        outputPath: recoveredTechnicalEvaluation.candidate.outputPath,
        renderPath: "recovered-technical-evaluation",
        recoveredAfterRegistrationFailure: true,
        message: "Recovered the registered candidate's missing technical evaluation without rerendering audio.",
      };
      if (idempotencyKey && readAutomaticSessionState(workDir, sessionId)) {
        const replay = await replayAutomaticSessionIdempotent({
          workDir,
          sessionId,
          operation: "candidate_rendering",
          key: idempotencyKey,
          request: idempotencyRequest,
          execute: async () => responsePayload,
        });
        return res.json({ ...replay.result, idempotent: replay.replayed });
      }
      return res.json(responsePayload);
    }
    const { candidateId, candidateVersion } = nextCandidateIdentity(manifest);
    const immutableOutputPath = path.join(
      sessionWorkDir,
      `${candidateId}.mp3`,
    );
    const validationPath = path.join(
      sessionWorkDir,
      `${candidateId}-validation.json`,
    );
    assertCandidateStorageAvailable(workDir, sessionId, 150 * 1024 * 1024);
    assertSessionArtifactBudget(workDir, sessionId, 150 * 1024 * 1024);
    const safeMp3Name = `${candidateId}.mp3.part`;
    const outputPath = path.join(sessionWorkDir, safeMp3Name);
    const artifactPrefix = candidateId;
    const graphName = `${artifactPrefix}-filtergraph.txt`;

    console.log(
      `[finalize-medley] >>> ENTERING PURE-CLEAN-MVP ONLY PATH (no fallbacks) for session ${sessionId}`,
    );
    console.log(
      `[finalize-medley] This handler will ONLY produce output via the single-pass filter_complex_script route. Any other output is from outside this path.`,
    );

    if (sessionId) {
      logToSession(
        sessionId,
        `[candidate-render] Starting review render for ${candidateId}`,
      );
    }

    try {
      const recovered = recoverUnregisteredRenderedCandidate({
        workDir,
        sessionId,
        candidateId,
        candidateVersion,
        arrangementVersion,
        executionVersion,
        parentCandidateId,
        workflowMode: legacy ? "legacy" : "automatic",
        isExecutionVersionCompatible: legacy
          ? undefined
          : (candidate) =>
              candidate.executionVersion < executionVersion &&
              isRecoveredCandidateCompatibleWithExecution(
                candidate,
                session.executionReport,
              ),
      });
      if (recovered) {
        const recoveredManifest = recovered.qualityGate
          ? appendCandidateTechnicalEvaluation(workDir, sessionId, {
              candidateId: recovered.candidate.candidateId,
              candidateVersion: recovered.candidate.candidateVersion,
              technicallyValid: Boolean(recovered.qualityGate.technicallyValid),
              blockingIssues: Array.isArray(recovered.qualityGate.blockingIssues)
                ? recovered.qualityGate.blockingIssues
                : [],
              warnings: Array.isArray(recovered.qualityGate.warnings)
                ? recovered.qualityGate.warnings
                : [],
              policyVersion: 1,
              evaluatedAt: new Date().toISOString(),
            })
          : recovered.manifest;
        const recoveredState = !legacy
          ? readAutomaticSessionState(workDir, sessionId)
          : null;
        if (recoveredState?.state === "rendering_candidate") {
          transitionAutomaticSessionState({ workDir, sessionId, to: "technical_review" });
        }
        sessions[sessionId].workflowStage = "quality_review";
        sessions[sessionId].currentCandidate = recovered.candidate;
        logToSession(
          sessionId,
          `[candidate-render] Recovered completed ${candidateId} after interrupted manifest registration.`,
        );
        const responsePayload = {
          success: true,
          candidate: recovered.candidate,
          manifest: recoveredManifest,
          quality: recovered.quality,
          resolvedTransitions: recovered.candidate.resolvedTransitions,
          outputPath: recovered.candidate.outputPath,
          renderPath: "recovered-candidate-registration",
          recoveredAfterRegistrationFailure: true,
          message:
            "Recovered the existing rendered candidate without rerendering audio.",
        };
        if (idempotencyKey && readAutomaticSessionState(workDir, sessionId)) {
          const replay = await replayAutomaticSessionIdempotent({
            workDir,
            sessionId,
            operation: "candidate_rendering",
            key: idempotencyKey,
            request: idempotencyRequest,
            execute: async () => responsePayload,
          });
          return res.json({ ...replay.result, idempotent: replay.replayed });
        }
        return res.json(responsePayload);
      }
      const selectedTransitions = selectRenderTransitions({
        sessionId,
        session,
        legacy,
        arrangementVersion,
        executionVersion,
        manifest,
        checkpointDir,
        context: buildSpecialistContext(sessionId),
      });
      const { automaticSession } = selectedTransitions;
      const transitions: any[] = selectedTransitions.transitions;
      if (transitions.length === 0) {
        throw new Error(
          "MVP finalize_medley requires at least one transition to establish deterministic track ordering and crossfade points. Single-track support is out of current strict scope.",
        );
      }
      if (
        parentCandidateId &&
        !manifest.candidates.some((item) => item.candidateId === parentCandidateId)
      ) {
        throw new Error("Parent candidate is not registered in this session");
      }
      const persistedResolvedTransitions = automaticSession
        ? sanitizeResolvedTransitionsForManifest(transitions)
        : undefined;
      const planHash = computeCandidatePlanHash(persistedResolvedTransitions);
      if (
        planHash &&
        manifest.candidates.some(
          (item) =>
            (item.planHash ?? computeCandidatePlanHash(item.resolvedTransitions)) ===
            planHash,
        )
      ) {
        throw new Error(
          "Duplicate candidate plan rejected before rendering; the existing draft is already available for review",
        );
      }
      if (automaticSession && (!planHash || !persistedResolvedTransitions)) {
        throw new Error(
          "Automatic candidate rendering requires a complete hashed transition plan",
        );
      }
      const correctionPresets = new Map<
        string,
        TransitionPreviewArtifact["correctionPreset"]
      >();
      const priorReview = QualityReviewSchema.safeParse(session.qualityReview);
      if (
        priorReview.success &&
        priorReview.data.arrangementVersion + 1 === arrangementVersion
      ) {
        for (const correction of priorReview.data.corrections) {
          if (correction.correctionPreset) {
            correctionPresets.set(
              correction.transitionId,
              correction.correctionPreset,
            );
          }
        }
      }
      const transitionPreviews = automaticSession
        ? await buildRegisteredTransitionPreviews({
            sessionId,
            planHash: planHash!,
            transitions: persistedResolvedTransitions!,
            executionRecords:
              session.executionResults?.[executionVersion] ?? {},
            correctionPresets,
          })
        : undefined;

      const rendered = await executeSinglePassMedleyRender({
        sessionId,
        session,
        transitions,
        sessionWorkDir,
        artifactPrefix,
        safeMp3Name,
        outputPath,
        immutableOutputPath,
        trackRenderJob: true,
      });
      const {
        durationSec,
        expectedDuration,
        quality,
        qualityGate,
        renderArtifacts,
        renderElapsed,
        numSegments,
        xfadeDurations,
        joinStyles,
        mashupCount,
      } = rendered;
      const sizeBytes = fs.statSync(immutableOutputPath).size;
      const sha256 = sha256File(immutableOutputPath);
      const previewPaths = transitionPreviews
        ? transitionPreviews.map((item) => item.outputPath)
        : transitions
            .map((item: any) => item.outputPath)
            .map((item: unknown) =>
              getServerGeneratedPreviewPath(sessionId, item),
            )
            .filter((item: string | null): item is string => item !== null);
      const candidate = {
        candidateId,
        candidateVersion,
        parentCandidateId,
        arrangementVersion,
        executionVersion,
        planHash: planHash ?? undefined,
        resolvedTransitions: persistedResolvedTransitions,
        outputPath: immutableOutputPath,
        debugPaths: [
          renderArtifacts.graphFile,
          renderArtifacts.commandLog,
          renderArtifacts.stderrLog,
          validationPath,
        ],
        previewPaths,
        transitionPreviews,
        sizeBytes,
        sha256,
        durationSec,
        technicallyValid: qualityGate.technicallyValid,
        metrics: {},
        reviewStatus: "pending" as const,
        warnings: [
          quality.overallQualityNote,
          ...qualityGate.warnings,
          ...qualityGate.blockingIssues,
        ],
        ...(quality.deadAirZones?.length
          ? { deadAirZones: quality.deadAirZones }
          : {}),
        createdAt: new Date().toISOString(),
      };
      fs.writeFileSync(
        validationPath,
        JSON.stringify({ candidate, quality, qualityGate }, null, 2),
        "utf8",
      );
      registerCandidate(
        workDir,
        sessionId,
        candidate,
        automaticSession ? "automatic" : "legacy",
      );
      const updatedManifest = appendCandidateTechnicalEvaluation(
        workDir,
        sessionId,
        {
          candidateId,
          candidateVersion,
          technicallyValid: qualityGate.technicallyValid,
          blockingIssues: qualityGate.blockingIssues,
          warnings: qualityGate.warnings,
          policyVersion: 1,
          evaluatedAt: new Date().toISOString(),
        },
      );
      const technicalState = !legacy
        ? readAutomaticSessionState(workDir, sessionId)
        : null;
      if (technicalState?.state === "rendering_candidate") {
        transitionAutomaticSessionState({ workDir, sessionId, to: "technical_review" });
      }
      sessions[sessionId].workflowStage = "quality_review";
      sessions[sessionId].currentCandidate = candidate;

      console.log(
        `[candidate-render] SUCCESS. Output: ${immutableOutputPath} (render took ${renderElapsed.toFixed(1)}s)`,
      );

      // === Wisdom logging: Record successful render metrics ===
      try {
        appendWisdom({
          type: "candidate_render_success",
          sessionId,
          renderDurationSec: Math.round(renderElapsed),
          expectedMedleyDurationSec: Math.round(expectedDuration),
          segmentCount: numSegments,
          crossfadeCount: xfadeDurations.length,
          mashupBranches: mashupCount,
          styleMix: joinStyles.reduce((acc: Record<string, number>, s) => {
            acc[s] = (acc[s] || 0) + 1;
            return acc;
          }, {}),
          outputFile: path.basename(immutableOutputPath),
        });
      } catch (e) {
        console.warn("[finalize-medley] Could not log wisdom:", e);
      }

      if (sessionId) {
        logToSession(
          sessionId,
          `[candidate-render] Draft ${candidate.candidateVersion} (${candidateId}) generated on ${new Date(candidate.createdAt).toLocaleString()} (render took ${renderElapsed.toFixed(1)}s).`,
        );
        broadcastToSession(sessionId, "progress", {
          stage: "quality_review",
          percent: 100,
        });
      }

      const responsePayload = {
        success: true,
        candidate,
        manifest: updatedManifest,
        quality,
        resolvedTransitions: automaticSession ? transitions : undefined,
        outputPath: immutableOutputPath,
        renderPath: "pure-clean-mvp-single-pass", // unambiguous marker
        mashupBranches: mashupCount,
        renderDurationSec: Math.round(renderElapsed),
        expectedMedleyDurationSec: Math.round(expectedDuration),
        message:
          "Review candidate rendered through the deterministic pure-clean single-pass path.",
        usedPureCleanMVP: true,
        graphFile: renderArtifacts.graphFile,
        commandLog: renderArtifacts.commandLog,
        stderrLog: renderArtifacts.stderrLog,
        segments: numSegments,
        crossfades: xfadeDurations.length,
      };
      if (idempotencyKey && readAutomaticSessionState(workDir, sessionId)) {
        const replay = await replayAutomaticSessionIdempotent({
          workDir,
          sessionId,
          operation: "candidate_rendering",
          key: idempotencyKey,
          request: idempotencyRequest,
          execute: async () => responsePayload,
        });
        return res.json({ ...replay.result, idempotent: replay.replayed });
      }
      return res.json(responsePayload);
    } catch (err: any) {
      fs.rmSync(outputPath, { force: true });
      const registrationPending =
        fs.existsSync(immutableOutputPath) && fs.existsSync(validationPath);
      const requiresManualReview =
        /Candidate limit reached|INSUFFICIENT_STORAGE|SESSION_ARTIFACT_LIMIT/.test(String(err?.message || ""));
      const failedRenderState = !legacy
        ? readAutomaticSessionState(workDir, sessionId)
        : null;
      if (!registrationPending && failedRenderState?.state === "rendering_candidate") {
        transitionAutomaticSessionState({
          workDir,
          sessionId,
          to: "recoverable_error",
          recoverableError: String(err?.message || "Candidate rendering failed").slice(0, 2_000),
        });
      }
      if (requiresManualReview && sessions[sessionId]) {
        sessions[sessionId].workflowStage = "manual_review_required";
        sessions[sessionId].manualReviewReason = String(err.message);
        broadcastToSession(sessionId, "manual_review_required", {
          sessionId,
          reason: String(err.message),
        });
      }
      console.error(
        "[candidate-render] HARD FAIL (no fallback, no silent concat):",
        err.message,
      );

      // Always attempt to leave a structured error artifact for the user/agent
      try {
        const errJsonPath = path.join(
          sessionWorkDir,
          `${artifactPrefix}-error.json`,
        );
        fs.writeFileSync(
          errJsonPath,
          JSON.stringify(
            {
              timestamp: new Date().toISOString(),
              sessionId,
              error: err.message,
              stack: err.stack,
              note: "This was a hard failure while rendering a review candidate. Existing valid candidates were preserved.",
            },
            null,
            2,
          ),
          "utf8",
        );
      } catch (logErr) {
        console.error(
          "[finalize-medley] Could not write finalize_error.json:",
          logErr,
        );
      }

      res.status(requiresManualReview ? 409 : 500).json({
        success: false,
        error: err.message || "Failed to render review candidate",
        manualReviewRequired: requiresManualReview,
        renderSucceeded: registrationPending,
        registrationPending,
        noFallback: true,
        renderPath: "pure-clean-mvp-failed",
        note: registrationPending
          ? "The rendered candidate was preserved and can be recovered by retrying this same registration request."
          : "No new candidate MP3 was completed by this request.",
        logFiles: {
          error: path.join(sessionWorkDir, `${artifactPrefix}-error.json`),
          graph: path.join(sessionWorkDir, `${artifactPrefix}-filtergraph.txt`),
          command: path.join(sessionWorkDir, `${artifactPrefix}-command.txt`),
          stderr: path.join(sessionWorkDir, `${artifactPrefix}-stderr.log`),
        },
        details: process.env.NODE_ENV === "development" ? err.stack : undefined,
      });
    }
  });
});

/**
 * Renders a complete single-pass medley probe to `internal-probe-v<execVer>.mp3`
 * using the exact same filtergraph/master pipeline as `/api/render-review-candidate`,
 * measures true peak & dead-air on the decoded final MP3, extracts actual post-render
 * seam slices (`probe-seam-v<execVer>-T#.mp3`), analyzes each slice's PCM, and
 * journals the probe without consuming a candidate slot until promotion.
 */
app.post("/api/render-internal-probe", async (req, res) => {
  const {
    sessionId,
    parentCandidateId = null,
    probeId: requestedProbeId,
  } = req.body || {};
  const arrangementVersion = Number(req.body?.arrangementVersion || 0);
  const executionVersion = Number(req.body?.executionVersion || 0);
  if (!sessionId || !arrangementVersion || !executionVersion) {
    return res.status(400).json({
      success: false,
      error: "sessionId, arrangementVersion, and executionVersion are required",
    });
  }
  try {
    validateSessionId(sessionId);
  } catch (error: any) {
    return res.status(400).json({ success: false, error: error.message });
  }
  const idempotencyKey = String(
    req.get("Idempotency-Key") || req.body?.idempotencyKey || "",
  ).trim();
  const idempotencyRequest = {
    arrangementVersion,
    executionVersion,
    parentCandidateId,
    probeId: requestedProbeId ?? null,
  };

  try {
    return await withSessionLock(sessionId, async () => {
      const execute = async () => {
        const session = sessions[sessionId];
        if (!session || !session.designPlan) {
          throw new Error(
            "No design plan found for this session. Submit design-plan first.",
          );
        }
        if (session.designPlan.arrangementVersion !== arrangementVersion) {
          throw new Error("Arrangement version mismatch for internal probe render.");
        }
        const sessionWorkDir = getSessionDirectory(workDir, sessionId);
        fs.mkdirSync(sessionWorkDir, { recursive: true });
        const manifest = readCandidateManifest(workDir, sessionId);
        const { candidateId: targetCandidateId, candidateVersion } =
          nextCandidateIdentity(manifest);
        const targetCandidatePath = path.join(
          sessionWorkDir,
          `${targetCandidateId}.mp3`,
        );

        assertCandidateStorageAvailable(workDir, sessionId, 150 * 1024 * 1024);
        assertSessionArtifactBudget(workDir, sessionId, 150 * 1024 * 1024);

        const probeId =
          typeof requestedProbeId === "string" && requestedProbeId.trim()
            ? requestedProbeId.trim()
            : `probe-v${executionVersion}-${Date.now()}`;
        const artifactPrefix = `internal-probe-v${executionVersion}`;
        const safeMp3Name = `${artifactPrefix}.mp3.part`;
        const outputPath = path.join(sessionWorkDir, safeMp3Name);
        const probePath = path.join(sessionWorkDir, `${artifactPrefix}.mp3`);

        const probeSessionView = {
          ...session,
          executionReport:
            session.executionReport?.executionVersion === executionVersion
              ? session.executionReport
              : null,
        };
        const selectedTransitions = selectRenderTransitions({
          sessionId,
          session: probeSessionView,
          legacy: false,
          arrangementVersion,
          executionVersion,
          manifest,
          checkpointDir,
          context: buildSpecialistContext(sessionId),
        });
        const transitions = selectedTransitions.transitions;
        if (!transitions.length) {
          throw new Error("Internal probe render requires at least one resolved transition");
        }
        const persistedResolvedTransitions =
          sanitizeResolvedTransitionsForManifest(transitions);
        const planHash = computeCandidatePlanHash(persistedResolvedTransitions);
        if (!planHash) {
          throw new Error("Internal probe render requires a complete hashed transition plan");
        }
        const transitionPreviews = await buildRegisteredTransitionPreviews({
          sessionId,
          planHash,
          transitions: persistedResolvedTransitions,
          executionRecords: session.executionResults?.[executionVersion] ?? {},
          correctionPresets: new Map(),
        });

        let rendered;
        try {
          rendered = await executeSinglePassMedleyRender({
            sessionId,
            session,
            transitions,
            sessionWorkDir,
            artifactPrefix,
            safeMp3Name,
            outputPath,
            immutableOutputPath: probePath,
            trackRenderJob: false,
          });
        } catch (err) {
          fs.rmSync(outputPath, { force: true });
          throw err;
        }

        const {
          durationSec,
          quality,
          qualityGate,
          renderArtifacts,
          seamTimelinePositions,
        } = rendered;

        // Extract actual post-render seam slices from the decoded final probe MP3
        const seamSlicesById: Record<string, string> = {};
        const seamSlicePaths: string[] = [];
        const postRenderSeamPcmById: Record<string, any> = {};
        for (const seam of seamTimelinePositions) {
          const sliceStart = Math.max(
            0,
            Number((seam.timelineStartSec - 3.5).toFixed(3)),
          );
          const sliceEnd = Math.min(
            durationSec,
            Number(
              (seam.timelineStartSec + seam.timelineDurationSec + 3.5).toFixed(3),
            ),
          );
          const sliceDur = Math.max(
            0.5,
            Number((sliceEnd - sliceStart).toFixed(3)),
          );
          const slicePath = path.join(
            sessionWorkDir,
            `probe-seam-v${executionVersion}-T${seam.transitionIndex + 1}.mp3`,
          );
          try {
            await execFfmpeg(
              [
                "-y",
                "-ss",
                String(sliceStart),
                "-t",
                String(sliceDur),
                "-i",
                probePath,
                "-c:a",
                "libmp3lame",
                "-b:a",
                "320k",
                slicePath,
              ],
              60_000,
              { rejectOnError: true },
            );
            seamSlicesById[seam.transitionId] = slicePath;
            seamSlicePaths.push(slicePath);
            const slicePcm = await analyzeTransitionPreviewFile({
              filePath: slicePath,
              expectedDurationSec: sliceDur,
              timing: {
                plannedFromExitSec: seam.actualFromExitSec,
                plannedToEntrySec: seam.actualToEntrySec,
                actualFromExitSec: seam.actualFromExitSec,
                actualToEntrySec: seam.actualToEntrySec,
              },
              vocalEvidence: getTransitionVocalEvidence(sessionId, {
                fromTrackId: seam.fromTrackId,
                fromSectionId: seam.fromSectionId,
                toTrackId: seam.toTrackId,
                toSectionId: seam.toSectionId,
              }),
            });
            postRenderSeamPcmById[seam.transitionId] = slicePcm;
          } catch (sliceErr: any) {
            logToSession(
              sessionId,
              `[internal-probe] Post-render seam slice extraction/analysis failed for ${seam.transitionId}: ${sliceErr?.message || sliceErr}`,
            );
          }
        }

        const sizeBytes = fs.statSync(probePath).size;
        const sha256 = sha256File(probePath);
        const previewPaths = transitionPreviews.map((item) => item.outputPath);
        const candidatePayload = {
          candidateId: targetCandidateId,
          candidateVersion,
          parentCandidateId,
          arrangementVersion,
          executionVersion,
          planHash,
          resolvedTransitions: persistedResolvedTransitions,
          outputPath: targetCandidatePath,
          debugPaths: [
            renderArtifacts.graphFile,
            renderArtifacts.commandLog,
            renderArtifacts.stderrLog,
          ],
          previewPaths,
          transitionPreviews,
          sizeBytes,
          sha256,
          durationSec,
          technicallyValid: qualityGate.technicallyValid,
          metrics: {},
          reviewStatus: "pending" as const,
          warnings: [
            quality.overallQualityNote,
            ...qualityGate.warnings,
            ...qualityGate.blockingIssues,
          ],
          ...(quality.deadAirZones?.length
            ? { deadAirZones: quality.deadAirZones }
            : {}),
          createdAt: new Date().toISOString(),
        };

        await recordProbeJournalEntry(workDir, sessionId, {
          probeId,
          status: qualityGate.technicallyValid ? "verified" : "rendering",
          probePath,
          targetCandidateId,
          targetCandidatePath,
          sha256,
          sizeBytes,
          planHash,
          arrangementVersion,
          executionVersion,
          parentCandidateId,
          candidatePayload,
          technicalEvaluation: {
            blockingIssues: qualityGate.blockingIssues,
            warnings: qualityGate.warnings,
            evaluatedAt: new Date().toISOString(),
          },
          qualityReview: null,
          autoRepairSummary: null,
          qualityOutcome: null,
          verificationCoverage: null,
          seamSlicePaths,
        });

        if (!session.pendingProbes) session.pendingProbes = {};
        session.pendingProbes[probeId] = {
          probeId,
          probePath,
          targetCandidateId,
          targetCandidatePath,
          sha256,
          sizeBytes,
          planHash,
          arrangementVersion,
          executionVersion,
          candidatePayload,
          resolvedTransitions: persistedResolvedTransitions,
          seamSlicesById,
          postRenderSeamPcmById,
          quality,
          qualityGate,
        };

        return {
          success: true,
          probeId,
          technicallyValid: qualityGate.technicallyValid,
          blockingIssues: qualityGate.blockingIssues,
          warnings: qualityGate.warnings,
          durationSec,
          quality,
          deadAirZones: quality.deadAirZones ?? [],
          postRenderSeamPcmById,
          planHash,
          resolvedTransitions: persistedResolvedTransitions,
        };
      };

      const replay = idempotencyKey
        ? await replayInternalRepairIdempotent({
            workDir,
            sessionId,
            operation: "render_internal_probe",
            key: idempotencyKey,
            request: idempotencyRequest,
            execute,
          })
        : { replayed: false, result: await execute() };
      return res.json({ ...replay.result, idempotent: replay.replayed });
    });
  } catch (error: any) {
    return res.status(400).json({
      success: false,
      error: String(error?.message || "Internal probe render failed"),
    });
  }
});

/**
 * Atomically promotes a verified internal probe MP3 to an official
 * `candidate-NNN.mp3` in `candidate-manifest.json` using the crash-safe
 * probe promotion journal. Hard-rejects `technicallyValid !== true`.
 */
app.post("/api/promote-internal-probe", async (req, res) => {
  const {
    sessionId,
    probeId,
    promotionIdempotencyKey,
    qualityOutcome,
    verificationCoverage,
    autoRepairSummary,
    qualityReview,
  } = req.body || {};
  if (!sessionId || !probeId) {
    return res.status(400).json({
      success: false,
      error: "sessionId and probeId are required",
    });
  }
  try {
    validateSessionId(sessionId);
  } catch (error: any) {
    return res.status(400).json({ success: false, error: error.message });
  }
  const promoKey =
    String(
      req.get("Idempotency-Key") || promotionIdempotencyKey || "",
    ).trim() || null;

  try {
    return await withSessionLock(sessionId, async () => {
      const promoted = await promoteProbeToCandidate({
        workDir,
        sessionId,
        probeId: String(probeId),
        promotionIdempotencyKey: promoKey,
        qualityOutcome: qualityOutcome ?? null,
        verificationCoverage: verificationCoverage ?? null,
        autoRepairSummary: autoRepairSummary ?? null,
        qualityReview: qualityReview ?? null,
      });

      const autoState = readAutomaticSessionState(workDir, sessionId);
      if (autoState) {
        if (autoState.state === "executing_transitions") {
          transitionAutomaticSessionState({
            workDir,
            sessionId,
            to: "rendering_candidate",
          });
          transitionAutomaticSessionState({
            workDir,
            sessionId,
            to: "technical_review",
          });
        } else if (autoState.state === "rendering_candidate") {
          transitionAutomaticSessionState({
            workDir,
            sessionId,
            to: "technical_review",
          });
        }
        const postTechState = readAutomaticSessionState(workDir, sessionId);
        if (postTechState && qualityReview && postTechState.state === "technical_review") {
          transitionAutomaticSessionState({
            workDir,
            sessionId,
            to: "musical_review",
          });
        }
        const latestState = readAutomaticSessionState(workDir, sessionId);
        if (
          latestState &&
          latestState.currentCandidateId !== promoted.candidate.candidateId
        ) {
          writeAutomaticSessionState(
            workDir,
            {
              ...latestState,
              currentCandidateId: promoted.candidate.candidateId,
            },
            latestState.stateRevision,
          );
        }
      }

      if (sessions[sessionId]) {
        sessions[sessionId].currentCandidate = promoted.candidate;
        sessions[sessionId].workflowStage = "quality_review";
        if (qualityReview) {
          sessions[sessionId].qualityReview = qualityReview;
        }
        sessions[sessionId].pendingProbes = {};
      }

      return res.json({
        success: true,
        candidate: promoted.candidate,
        manifest: promoted.manifest,
        replayed: promoted.replayed,
      });
    });
  } catch (error: any) {
    return res.status(400).json({
      success: false,
      error: String(error?.message || "Failed to promote internal probe"),
    });
  }
});

function verifyFinalAudioWithFfmpeg(finalPath: string) {
  if (!ffmpegPath) throw new Error("Bundled FFmpeg is unavailable for final audio verification");
  const result = spawnSync(
    ffmpegPath,
    ["-v", "error", "-i", finalPath, "-map", "0:a:0", "-f", "null", "-"],
    {
      encoding: "utf8",
      windowsHide: true,
      timeout: 120_000,
      maxBuffer: 2 * 1024 * 1024,
    },
  );
  if (result.error || result.status !== 0) {
    const detail = String(result.error?.message || result.stderr || "decode failed")
      .replace(/\s+/g, " ")
      .slice(0, 500);
    throw new Error(`Final MP3 audio verification failed: ${detail}`);
  }
}

function finalizeRegisteredCandidate(
  sessionId: string,
  candidateId: string,
  summary: string,
) {
  const manifest = readCandidateManifest(workDir, sessionId);
  const requireApproval = requiresAutomaticCandidateApproval({
    sessionId,
    manifest,
    session: sessions[sessionId],
    checkpointDir,
  });
  const session = sessions[sessionId] ?? { status: "running", logs: [] };
  const transaction = executeFinalizationTransaction({
    workDir,
    sessionId,
    candidateId,
    summary,
    promote: () => {
      const promoted = promoteCandidate(workDir, sessionId, candidateId, {
        requireHumanApproval: requireApproval,
        requireSelected: requireApproval,
      });
      const candidate = promoted.manifest.candidates.find(
        (item) => item.candidateId === candidateId,
      )!;
      return {
        finalPath: promoted.finalPath,
        manifestVersion: promoted.manifest.schemaVersion,
        sha256: candidate.sha256,
      };
    },
    verifyFinalAudio: verifyFinalAudioWithFfmpeg,
    readHistory: getHistory,
    writeHistory: saveHistory,
    readWisdom: getWisdom,
    writeWisdom: saveWisdom,
    createHistoryEntry: (finalAudioPath) => ({
      id: sessionId,
      completedAt: new Date().toISOString(),
      summary,
      finalAudioPath,
      metrics: session.metrics,
      designPlan: session.designPlan || null,
      candidateId,
      candidateManifestVersion: manifest.schemaVersion,
    }),
    createWisdomEntry: (finalAudioPath) => ({
      type: "completed_medley",
      sessionId,
      summary,
      metrics: session.metrics || null,
      designPlan: session.designPlan || null,
      finalAudioPath,
      candidateId,
      tracksInvolved: collectTransitionTrackIds(
        session.designPlan?.transitions,
      ),
    }),
    deleteCheckpoint: () =>
      fs.rmSync(path.join(checkpointDir, `${sessionId}.json`), { force: true }),
  });
  sessions[sessionId] = session;
  session.status = "completed";
  session.finalAudioPath = transaction.finalPath;
  session.summary = summary;
  session.workflowStage = "completed";
  return transaction;
}

app.post("/api/finalize-medley", async (req, res) => {
  const { sessionId, candidateId, summary } = req.body || {};
  const idempotencyKey = req.get("Idempotency-Key") || req.body?.idempotencyKey;
  if (!sessionId || !candidateId || typeof summary !== "string") {
    return res.status(400).json({
      success: false,
      error: "sessionId, candidateId, and summary are required",
    });
  }
  try {
    validateSessionId(sessionId);
    const performFinalization = async () => {
      const transaction = finalizeRegisteredCandidate(
        sessionId,
        candidateId,
        summary,
      );
      const finalizingState = readAutomaticSessionState(workDir, sessionId);
      if (finalizingState?.state === "finalizing") {
        transitionAutomaticSessionState({
          workDir,
          sessionId,
          to: "completed",
        });
      }
      broadcastToSession(sessionId, "completed", { summary });
      return {
        success: true,
        outputPath: transaction.finalPath,
        candidateId,
        sha256: transaction.journal.sha256,
        idempotent: transaction.idempotent,
        cleanupWarning: null,
      };
    };
    const execute = () => withSessionLock(sessionId, performFinalization);
    const automaticState = readAutomaticSessionState(workDir, sessionId);
    const replay = idempotencyKey && automaticState
      ? await replayAutomaticSessionIdempotent({
          workDir,
          sessionId,
          operation: "finalization",
          key: idempotencyKey,
          request: { candidateId, summary },
          execute: performFinalization,
        })
      : idempotencyKey
        ? await replayIdempotent({
            sessionId,
            operation: "finalization",
            key: idempotencyKey,
            request: { candidateId, summary },
            execute,
          })
        : { replayed: false, result: await execute() };
    return res.json({ ...replay.result, idempotent: replay.replayed || replay.result.idempotent });
  } catch (error: any) {
    return res.status(400).json({ success: false, error: error.message });
  }
});

app.delete("/api/session/:sessionId/discard", async (req, res) => {
  const sessionId = req.params.sessionId;
  try {
    validateSessionId(sessionId);
    return await withSessionLock(sessionId, async () => {
      const proc = activeRenderProcesses[sessionId];
      if (proc && !proc.killed) proc.kill("SIGKILL");
      delete activeRenderProcesses[sessionId];
      const activeAnalyses = activeAnalysisJobs[sessionId];
      if (activeAnalyses?.size) {
        for (const job of activeAnalyses) analysisJobs.cancel(job);
      }
      const completedEntry = getHistory().find(
        (entry: any) => entry.id === sessionId,
      );
      if (!completedEntry) {
        const registeredPreviews = new Set<string>(
          (sessions[sessionId]?.registeredFiles || [])
            .map((item: unknown) =>
              getServerGeneratedPreviewPath(sessionId, item),
            )
            .filter((item: string | null): item is string => item !== null),
        );
        const checkpointPath = path.join(checkpointDir, `${sessionId}.json`);
        if (fs.existsSync(checkpointPath)) {
          try {
            const checkpoint = JSON.parse(
              fs.readFileSync(checkpointPath, "utf8"),
            );
            for (const attempt of checkpoint.executionReport
              ?.attemptedTransitions || []) {
              const preview = getServerGeneratedPreviewPath(
                sessionId,
                attempt.previewPath,
              );
              if (preview) registeredPreviews.add(preview);
            }
          } catch {
            // A corrupt checkpoint must not broaden the set of files eligible for deletion.
          }
        }
        try {
          discardAutomaticSessionFiles(
            workDir,
            sessionId,
            [...registeredPreviews],
            { allowRenderedDrafts: true },
          );
        } catch (error: any) {
          console.warn(`[discard] Non-fatal cleanup warning for ${sessionId}:`, error?.message || error);
        }
        try {
          const sessionDir = getSessionDirectory(workDir, sessionId);
          if (fs.existsSync(sessionDir)) {
            fs.rmSync(sessionDir, { recursive: true, force: true });
          }
        } catch {}
      }
      fs.rmSync(path.join(checkpointDir, `${sessionId}.json`), { force: true });
      delete sessions[sessionId];
      return res.json({ success: true });
    });
  } catch (error: any) {
    return res.status(400).json({ success: false, error: error.message });
  }
});

// History endpoints
app.get("/api/history", (req, res) => {
  const history = getHistory();
  res.json(projectHistoryReconciliation({ workDir, history }));
});

app.delete("/api/history/:id", (req, res) => {
  const history = getHistory();
  const filtered = history.filter((h: any) => h.id !== req.params.id);
  saveHistory(filtered);
  res.json({ success: true });
});

// Health check
app.get("/api/health", (req, res) => {
  res.json({ status: "ok", uptime: process.uptime() });
});

app.get("/api/storage/inventory", (_req, res) => {
  const references: ArtifactReference[] = [];
  for (const entry of getLibrary()) {
    if (entry?.path)
      references.push({ filePath: entry.path, reason: "source" });
  }
  for (const entry of getHistory()) {
    if (entry?.finalAudioPath)
      references.push({
        filePath: entry.finalAudioPath,
        reason: "completed-output",
      });
  }
  if (fs.existsSync(checkpointDir)) {
    for (const name of fs.readdirSync(checkpointDir)) {
      references.push({
        filePath: path.join(checkpointDir, name),
        reason: "checkpoint",
      });
    }
  }
  if (fs.existsSync(workDir)) {
    for (const name of fs.readdirSync(workDir, { withFileTypes: true })) {
      if (!name.isDirectory()) continue;
      const manifestPath = path.join(workDir, name.name, "candidate-manifest.json");
      if (!fs.existsSync(manifestPath)) continue;
      references.push({ filePath: manifestPath, reason: "manifest" });
      try {
        const manifest = readCandidateManifest(workDir, name.name);
        for (const candidate of manifest.candidates) {
          references.push({ filePath: candidate.outputPath, reason: "candidate" });
          for (const candidatePath of [
            ...candidate.previewPaths,
            ...candidate.debugPaths,
          ]) {
            references.push({ filePath: candidatePath, reason: "candidate" });
          }
        }
        if (manifest.finalOutputPath)
          references.push({
            filePath: manifest.finalOutputPath,
            reason: "completed-output",
          });
      } catch {
        // Corrupt/unknown manifests remain unclassified and therefore preserved.
      }
    }
  }
  const items = buildArtifactInventory({
    roots: [workDir, audioDir, checkpointDir],
    references,
    activeSessionIds: Object.entries(sessions)
      .filter(([, session]) => session.status === "running")
      .map(([sessionId]) => sessionId),
  });
  res.json({
    ...summarizeArtifactInventory(items),
    items,
    note: "Inventory only. No artifact is selected for deletion or quarantine.",
  });
});

app.post("/api/exec", (req, res) => {
  const { command, sessionId, capabilityMode = "contained" } = req.body;
  if (!command) return res.status(400).json({ error: "Command is required" });
  try {
    validateSessionId(sessionId);
    if (capabilityMode !== "expert") assertContainedDiagnosticCommand(command);
    if (capabilityMode !== "contained" && capabilityMode !== "expert")
      throw new Error("Unknown manual capability mode");
  } catch (error: any) {
    return res.status(400).json({ error: error.message });
  }
  const sessionDir = getSessionDirectory(workDir, sessionId);
  if (!fs.existsSync(sessionDir)) fs.mkdirSync(sessionDir, { recursive: true });

  const session = sessionId ? sessions[sessionId] : null;
  const designPlan = session?.designPlan;

  // Lightweight plan awareness (personal project style — advisory, not hard blocking)
  let planNote = "";
  if (
    designPlan &&
    designPlan.transitions &&
    Array.isArray(designPlan.transitions)
  ) {
    // Very simple heuristic: look for -ss and -t / -to in the command
    const ssMatch = command.match(/-ss\s+([\d.]+)/);
    const tMatch =
      command.match(/-t\s+([\d.]+)/) || command.match(/-to\s+([\d.]+)/);

    if (ssMatch) {
      const ss = parseFloat(ssMatch[1]);
      // Find if this looks like it's cutting one of the planned transitions
      const relevant = designPlan.transitions.find(
        (t: any) =>
          Math.abs((t.fromExitSec || 0) - ss) < 3 ||
          Math.abs((t.toEntrySec || 0) - ss) < 3,
      );
      if (relevant) {
        planNote = ` [Plan reference: ${relevant.fromSectionId || ""} → ${relevant.toSectionId || ""}]`;
      }
    }
  }

  // Replace ffmpeg references with the bundled binary path
  const sanitizedCmd = command.replace(/\bffmpeg\b/g, `"${ffmpegPath}"`);

  exec(
    sanitizedCmd,
    { cwd: sessionDir, timeout: 120000, maxBuffer: 10 * 1024 * 1024 },
    (err, stdout, stderr) => {
      const exitCode = err?.code ?? (err ? 1 : 0);
      const success = !err;

      const structuredResponse = {
        success,
        command: command,
        exitCode,
        stdout: stdout || "",
        stderr: stderr || "",
        error: err ? err.message || String(err) : null,
        planNote: planNote ? planNote.trim() : undefined,
        // Helpful for debugging weak models
        wasSuccessful: success,
        hasOutput: !!(stdout || stderr),
      };

      if (sessionId && sessions[sessionId]) {
        const shortLog = `CMD: ${command.substring(0, 70)}... ${success ? "OK" : "FAILED"}${planNote}`;
        logToSession(sessionId, shortLog);
      }

      // Always return rich structured data so the agent (and logs) can see exactly what happened
      res.json(structuredResponse);
    },
  );
});

app.get("/api/file-read", (req, res) => {
  const { filePath, sessionId } = req.query;
  if (!filePath || !sessionId)
    return res.status(400).json({ error: "filePath and sessionId are required" });
  try {
    const resolved = resolveSessionFileForRead({
      workRoot: workDir,
      sessionId: String(sessionId),
      filePath: String(filePath),
    });
    const content = fs.readFileSync(resolved, "utf-8");
    res.json({ content });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

app.post("/api/file-write", (req, res) => {
  const { filePath, content, sessionId } = req.body;
  if (!filePath || content === undefined || !sessionId)
    return res.status(400).json({ error: "filePath, content, and sessionId are required" });
  try {
    if (Buffer.byteLength(String(content), "utf8") > MAX_MANUAL_TEXT_FILE_BYTES)
      throw new Error("Content exceeds the manual write limit");
    const resolved = resolveSessionFileForWrite({
      workRoot: workDir,
      sessionId: String(sessionId),
      filePath: String(filePath),
    });
    fs.writeFileSync(resolved, String(content), "utf-8");
    res.json({ success: true });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

app.post("/api/library/analysis", (req, res) => {
  const { fileId, analysisText, sessionId } = req.body;
  if (!fileId || !analysisText)
    return res
      .status(400)
      .json({ error: "fileId and analysisText are required" });

  const library = getLibrary();
  const index = library.findIndex((f: any) => f.id === fileId);
  if (index !== -1) {
    library[index].analysis = analysisText;
    // Also keep a history of text analyses for this track (permanent)
    if (!library[index].analysisHistory) library[index].analysisHistory = [];
    library[index].analysisHistory.push({
      text: analysisText,
      at: new Date().toISOString(),
      sessionId: sessionId || null,
    });
    saveLibrary(library);

    // Contribute to cross-session wisdom if we have context
    if (sessionId && sessions[sessionId]?.designPlan) {
      appendWisdom({
        type: "file_analysis",
        fileId,
        analysisText: analysisText.substring(0, 800), // keep it reasonable size
        sessionId,
        designPlan: sessions[sessionId].designPlan,
      });
    }

    res.json({ success: true });
  } else {
    res.status(404).json({ error: "File not found" });
  }
});

app.post("/api/library/cache", (req, res) => {
  const { fileId, geminiFileUri, geminiFileExpires } = req.body;
  if (!fileId || !geminiFileUri || !geminiFileExpires)
    return res.status(400).json({ error: "Missing fields" });

  if (updateLibraryEntry(fileId, { geminiFileUri, geminiFileExpires })) {
    res.json({ success: true });
  } else {
    res.status(404).json({ error: "File not found" });
  }
});

// Explicitly handle 404 for any other /api routes to avoid returning HTML
// This MUST be the last API route defined
app.all("/api/*", (req, res) => {
  res
    .status(404)
    .json({ error: `API route ${req.method} ${req.path} not found` });
});

installProcessTerminationHandlers();
process.once("exit", terminateAudioWorkerPool);

for (const record of reconcileStartupState({ workDir, history: getHistory() })) {
  console.warn(`[startup-reconcile] ${record.sessionId}: ${record.status} — ${record.detail}`);
}
const probeStartup = recoverOrCleanupProbesOnStartup(workDir);
if (probeStartup.recovered.length > 0) {
  console.warn(
    `[startup-reconcile] Completed ${probeStartup.recovered.length} interrupted probe promotion(s): ${probeStartup.recovered.map((r) => `${r.sessionId}/${r.candidateId}`).join(", ")}`,
  );
}
if (probeStartup.cleanedFiles.length > 0) {
  console.warn(
    `[startup-reconcile] Cleaned up ${probeStartup.cleanedFiles.length} orphaned probe scratch file(s).`,
  );
}
const interruptedRenders = reconcileInterruptedRenders(workDir);
if (interruptedRenders.length > 0) {
  console.warn(`[startup-reconcile] Cleaned up ${interruptedRenders.length} interrupted render jobs: ${interruptedRenders.join(", ")}`);
}

async function startServer() {
  const httpServer = http.createServer(app);
  // Vite integration
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      envDir: false,
      server: {
        middlewareMode: true,
        hmr: { server: httpServer },
        watch: {
          ignored: ["**/.env", "**/.env.*", "**/workdir/**", "**/library/**"],
        },
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.join(process.cwd(), "dist")));
    app.get("*", (req, res) => {
      res.sendFile(path.join(process.cwd(), "dist", "index.html"));
    });
  }

  httpServer.listen(PORT, HOST, () => {
    console.log(`Server running on http://${HOST}:${PORT}`);
  });
}

startServer();
