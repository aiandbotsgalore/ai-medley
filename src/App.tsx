import React, { useState, useRef, useEffect, useCallback } from "react";
import { Upload, Play, Loader2, AlertCircle, CircleCheck } from "lucide-react";
import Header from "./components/Header";
import LibrarySidebar, { type LibraryFile } from "./components/LibrarySidebar";
import { logStore } from "./utils/logStore";
import { reconcileSelectedTrackIds, toggleSelectedTrackId } from "./utils/librarySelection";
import {
  shouldResetManualToolFailure,
  shouldSendManualToolResponses,
} from "./utils/manualRunState";
import CandidateReviewPanel from "./components/CandidateReviewPanel";
import SessionWorkspaceView from "./components/SessionWorkspaceView";
import type { CandidateReviewProjection } from "./server/candidateReviewProjection";
import ConfigPanel, {
  type MedleyConfig,
  DEFAULT_CONFIG,
} from "./components/ConfigPanel";
import ExecutionContextPanel, {
  type ExecutionContextSummary,
} from "./components/ExecutionContextPanel";
import {
  buildSystemPrompt,
  getOpenRouterTools,
  getToolDeclarations,
} from "./engine/prompts";
import { useSSEStream } from "./hooks/useSSEStream";
import { useMetricsManager } from "./hooks/useMetricsManager";
import { useSessionState } from "./hooks/useSessionState";
import { useModelFallback } from "./hooks/useModelFallback";
import { updateSemanticMemoryOnToolResult } from "./types/semanticMemory";
import {
  validateCheckpoint,
  upgradeCheckpoint,
  enrichCheckpointPayload,
} from "./utils/checkpointManager";
import { postAutomaticCheckpoint } from "./utils/automaticCheckpoint";
import { logIterationTelemetry } from "./utils/telemetry";
import {
  EARLY_TERMINATION_SCORE,
  MAX_EVALUATE_CALLS_PER_RUN,
  MAX_LLM_CALLS_PER_RUN,
  MAX_TOOL_FAILURE_STREAK,
  LOCAL_REJECTION_THRESHOLD,
  LOCAL_AUTO_ACCEPT_THRESHOLD,
} from "./constants/thresholds";
import {
  analyzeAudioWithProvider,
  createProviderSession,
} from "./engine/providers";
import HistoryBrowser, { type HistoryEntry } from "./components/HistoryBrowser";
import ProductionWorkspace from "./components/ProductionWorkspace";
import DiagnosticsDrawer from "./components/DiagnosticsDrawer";
import type { MedleyDesignPayload } from "./engine/medleyIntelligence";
import {
  runAutomaticSpecialistWorkflow,
  selectAiBestMixPool,
  type AutomaticReviewFollowUpAction,
  type AutomaticWorkflowCheckpoint,
} from "./engine/specialistOrchestrator";
import {
  AutomaticWorkflowCheckpointSchema,
  MAX_CORRECTION_RETRIES,
  type SpecialistRole,
  type SpecialistStage,
} from "./types/specialistWorkflow";
import type { CorrectionPreset } from "./shared/qualityThresholds";
import {
  MEDLEY_PREFERENCE_MODEL_VERSION,
  type MedleyPreferenceTag,
} from "./types/medleyPreferences";
import {
  getProviderKey,
  getStartConfigurationError,
  migrateMedleyConfigWithNotices,
  classifyManualCheckpointConfiguration,
  createManualConfigBinding,
  type ManualConfigBinding,
} from "./utils/configMigration";
import {
  beginRunGeneration,
  cancelRunGeneration,
  isRunGenerationActive,
  supersededRunError,
} from "./utils/runGeneration";
import { runPreAnalysisPipeline } from "./utils/preAnalysisPipeline";
import { runStartMedleyPipeline } from "./utils/startMedleyPipeline";
import {
  classifyProviderFailure,
  getManualProviderFailureDecision,
  type ProviderRequestAudit,
} from "./engine/providerRequest";
import { parseManualToolCall } from "./engine/manualToolContracts";
import { redactSensitive } from "./server/redaction";
import { getAdjacentTab } from "./utils/accessibility";
import WorkflowStageRail from "./components/WorkflowStageRail";
import { deriveWorkflowPresentation } from "./utils/workflowPresentation";

type AppStatus = "idle" | "uploading" | "running" | "manual_review_required" | "completed" | "error";

type AutomaticSessionViewResponse = {
  success: boolean;
  state: { stateRevision: number; state: string };
  manifest: unknown;
  review: CandidateReviewProjection;
};

type CheckpointData = {
  schemaVersion?: 2;
  sessionId: string;
  savedAt: string;
  provider: string;
  model: string;
  iterations: number;
  currentModelIndex: number;
  llmCallCount: number;
  refinementPassCount: number;
  evaluateCallCount: number;
  expensiveLLMCalls: number;
  cheapLLMCalls: number;
  autoAcceptedCount: number;
  autoRejectedCount: number;
  currentPhase: string;
  design: any | null;
  chatHistory: unknown[];
  sectionPairCacheEntries: [string, unknown][];
  evaluationsPerFromSectionEntries: [string, number][];
  manualConfigBinding?: ManualConfigBinding;
  providerRequestAudits?: ProviderRequestAudit[];
};
type StoredCheckpoint = CheckpointData | AutomaticWorkflowCheckpoint;
const CONFIG_STORAGE_KEY = "ai-medley-config-v1";
const AUDIO_ANALYSIS_PROMPT =
  "Analyze this audio file and provide BPM if discernible, musical key, genre or mood, energy level from 1 to 10, and a concise 2 to 3 sentence structural summary. If this is a medley output, also mention any obvious transition or loudness issues.";

/**
 * Pure function. Translates the last observed tool + phase + reasoning into
 * a human-friendly 4-question summary. Called after every meaningful step
 * in the orchestration loop. Never mutates state or calls tools.
 * (Interface is defined in ExecutionContextPanel.tsx and re-exported for consumers.)
 */
function deriveExecutionContext(
  phase: string,
  lastTool: string | null,
  lastReasoning: string | null,
  _iteration: number,
): ExecutionContextSummary {
  const p = (phase || "Initializing").trim();
  const tool = (lastTool || "").toLowerCase();
  const reasoningSnippet = lastReasoning
    ? lastReasoning.replace(/\s+/g, " ").trim().slice(0, 160)
    : "";

  // Strong defaults
  let ctx: ExecutionContextSummary = {
    phase: p || "AGENT LOOP",
    currentAction: "Advancing the autonomous medley generation process",
    rationale:
      "The agent follows a structured multi-phase loop (analyze → design → build → evaluate → refine → finish) to produce a musically coherent result.",
    impact:
      "Each step contributes data or decisions that improve the quality and seamlessness of the final medley.",
    nextStep:
      "The model will decide the next tool call or conclude the process.",
  };

  if (tool.includes("listen_to_audio") || p.toUpperCase().includes("ANALYZE")) {
    ctx = {
      phase: p || "ANALYZE",
      currentAction:
        "Performing deep analysis of a track’s waveform, energy, tempo, silence map, and timbral character",
      rationale:
        "No creative decisions can be trustworthy without objective sonic facts about every piece of source material.",
      impact:
        "This data powers the transition scoring matrix, recommended section candidates, and every later timing decision.",
      nextStep:
        "The agent will evaluate promising section pairs or load more cached analyses.",
    };
  } else if (tool.includes("evaluate_section_pair")) {
    ctx = {
      phase: p || "DESIGN",
      currentAction:
        "Scoring how musically compatible two specific sections are for a direct join",
      rationale:
        "Raw energy or key data is not enough — only direct compatibility testing reveals which pairs will actually feel seamless.",
      impact:
        "Only high-scoring pairs are allowed into the final locked design plan, dramatically reducing the chance of weak transitions.",
      nextStep:
        "Once enough pairs are scored the agent will call set_design_plan to lock the authoritative structure.",
    };
  } else if (tool.includes("set_design_plan")) {
    ctx = {
      phase: "DESIGN — STRUCTURE LOCKED",
      currentAction:
        "Committing to a final ordered sequence of sections and exact transition points",
      rationale:
        "After objective evaluation the agent now has enough confidence to freeze one concrete architecture for the rest of the run.",
      impact:
        "All future preview renders and the final single-pass render will use these exact timings and this exact ordering.",
      nextStep:
        "The agent will render real musical preview crossfades (apply_musical_transition) for the locked joins so you can audition them.",
    };
  } else if (tool.includes("apply_musical_transition")) {
    ctx = {
      phase: p || "BUILD",
      currentAction:
        "Rendering a high-quality preview crossfade for one locked transition using style-aware DSP and beat alignment",
      rationale:
        "The only reliable way to know whether a paper plan actually sounds good is to hear the real audio join.",
      impact:
        "The precise actual exit/entry timestamps returned (post beat-snap) become the authoritative values used in the final clean render.",
      nextStep:
        "After auditioning transitions the agent will either refine or call finalize_medley for the production master.",
    };
  } else if (
    tool.includes("analyze_medley_quality") ||
    tool.includes("report_progress")
  ) {
    ctx = {
      phase: p || "EVALUATE / REFINE",
      currentAction:
        "Measuring the current draft against hard quality metrics (loudness, smoothness, emotional arc, identity)",
      rationale:
        "Human ears are biased. Objective numbers tell the agent exactly which dimensions are still weak.",
      impact:
        "Low scores directly drive the next targeted refinement actions instead of random guessing.",
      nextStep:
        "The agent will either perform a focused refinement or decide the current version is ready for final rendering.",
    };
  } else if (tool.includes("finalize_medley")) {
    ctx = {
      phase: "FINISH — PRODUCTION RENDER",
      currentAction:
        "Executing the single deterministic final render from original sources only (sequential atrim + acrossfade chain + one master loudnorm + limiter)",
      rationale:
        "This is the authoritative, gap-free, timing-accurate production file. It never uses any pre-rendered preview assets.",
      impact:
        "This is the finished downloadable medley that represents the complete artistic vision.",
      nextStep:
        "Process complete. The final file is ready for playback and export.",
    };
  } else if (tool.includes("finish_medley")) {
    ctx.currentAction =
      "Persisting the completed medley and surfacing the final summary";
    ctx.nextStep = "You can now listen and download the result.";
  } else if (tool.includes("execute_shell")) {
    ctx = {
      phase: p,
      currentAction:
        "Executing a direct low-level command (usually FFmpeg or file I/O) in the session work directory",
      rationale:
        "Some operations still require direct shell access when no specialized tool exists for that exact step.",
      impact:
        "These commands are in service of the current phase (analysis, preview, or final export).",
      nextStep:
        "The command result is returned to the model so it can continue reasoning.",
    };
  }

  if (reasoningSnippet.length > 25) {
    ctx.rationale = `${ctx.rationale} Recent model note: “${reasoningSnippet}${lastReasoning && lastReasoning.length > 160 ? "…”" : "”"}`;
  }

  if (p) ctx.phase = p;
  return ctx;
}

export default function App() {
  const [library, setLibrary] = useState<LibraryFile[]>([]);
  const [selectedTrackIds, setSelectedTrackIds] = useState<string[]>([]);
  const selectedTrackIdsRef = useRef<string[]>([]);
  const selectionInitializedRef = useRef(false);
  const knownLibraryIdsRef = useRef<string[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [status, setStatus] = useState<AppStatus>("idle");

  // Keep statusRef in sync for use inside async runAutonomousLoop
  const statusRef = useRef<AppStatus>("idle");
  useEffect(() => {
    statusRef.current = status;
  }, [status]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const [manualReviewData, setManualReviewData] = useState<AutomaticSessionViewResponse | null>(null);
  const [legacyHistoryFinalSessionId, setLegacyHistoryFinalSessionId] = useState<string | null>(null);
  const [candidateReviewBusy, setCandidateReviewBusy] = useState(false);
  const [candidateReviewError, setCandidateReviewError] = useState<string | null>(null);
  const [newSessionReady, setNewSessionReady] = useState(false);
  const metricsManager = useMetricsManager();
  const sessionManager = useSessionState();
  const [config, setConfig] = useState<MedleyConfig>(DEFAULT_CONFIG);
  const [engineStatus, setEngineStatus] = useState<
    "checking" | "online" | "offline"
  >("checking");

  const [configLoaded, setConfigLoaded] = useState(false);
  const [showConfig, setShowConfig] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{
    current: number;
    total: number;
  } | null>(null);
  const [runStartedAt, setRunStartedAt] = useState<number | null>(null);
  const [activeTab, setActiveTab] = useState<"workshop" | "history">(
    "workshop",
  );
  const currentPhaseRef = useRef<string>("");
  const setCurrentPhase = useCallback(
    (phase: string) => {
      currentPhaseRef.current = phase;
      sessionManager.updatePhase(phase);
    },
    [sessionManager],
  );
  const modelFallback = useModelFallback(config);
  const [checkpoints, setCheckpoints] = useState<StoredCheckpoint[]>([]);
  const [specialistModel, setSpecialistModel] = useState<string>("");
  const [specialistRole, setSpecialistRole] = useState<SpecialistRole | null>(
    null,
  );
  const activeRequestSequenceRef = useRef(0);
  const runGenerationRef = useRef(0);
  const providerRequestAuditsRef = useRef<ProviderRequestAudit[]>([]);

  // Used for manual "Force Model Switch" button from the header
  const forceModelSwitchRef = useRef<(() => void) | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const {
    connect: connectSSE,
    disconnect: disconnectSSE,
    streamStatus,
  } = useSSEStream();
  const sessionIdRef = useRef<string | null>(null);

  const refreshCandidateReview = useCallback(async (
    requestedSessionId?: string | null,
    signal?: AbortSignal,
  ) => {
    const targetSessionId = requestedSessionId ?? sessionIdRef.current;
    if (!targetSessionId) throw new Error("No medley session is available to review");
    const response = await fetch(
      `/api/session/${encodeURIComponent(targetSessionId)}/state`,
      { signal },
    );
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.review) {
      throw new Error(payload.error || "Could not load the authoritative candidate review");
    }
    const view = payload as AutomaticSessionViewResponse;
    setSessionId(targetSessionId);
    sessionIdRef.current = targetSessionId;
    setManualReviewData(view);
    setCandidateReviewError(null);
    if (view.review.status === "finalized" && view.review.final?.integrityVerified) {
      setSummary(view.review.message);
      setStatus("completed");
    } else if (
      view.review.candidateCount > 0 ||
      ["review_required", "draft_ready", "recoverable_error", "finalizing"].includes(view.review.status)
    ) {
      setStatus("manual_review_required");
    } else if (view.review.status === "failed") {
      setErrorMessage(view.review.message);
      setStatus("error");
    }
    return view;
  }, []);

  const addLog = useCallback((msg: string) => {
    logStore.addLog(msg);
  }, []);

  const commitSelectedTrackIds = useCallback((next: string[]) => {
    selectedTrackIdsRef.current = next;
    setSelectedTrackIds(next);
  }, []);

  // Rich error logger - designed to make debugging failures (especially with free/weak models) much easier
  const logDetailedError = useCallback(
    (context: string, error: any, extra?: any) => {
      const timestamp = new Date().toLocaleTimeString();
      const errMessage = error?.message || String(error);
      const status = error?.status;
      const rawBody = error?.rawBody;
      const rawArguments = error?.rawArguments;
      const safeError = redactSensitive({
        message: errMessage,
        status,
        rawBody,
        rawArguments,
        extra,
      });

      let logMessage = `❌ [${context}] ${safeError.message}`;

      if (status) logMessage += ` | Status: ${status}`;
      if (safeError.rawBody)
        logMessage += `\n   Provider detail: ${typeof safeError.rawBody === "string" ? safeError.rawBody.substring(0, 800) : JSON.stringify(safeError.rawBody)}`;
      if (safeError.rawArguments)
        logMessage += `\n   Tool args: ${safeError.rawArguments}`;
      if (safeError.extra) {
        try {
          const extraStr =
            typeof safeError.extra === "string"
              ? safeError.extra
              : JSON.stringify(safeError.extra, null, 2);
          logMessage += `\n   Extra context: ${extraStr.substring(0, 1200)}`;
        } catch {}
      }

      // Also log full error to browser console for deeper inspection
      console.error(`[DETAILED ERROR - ${context}]`, safeError);

      addLog(logMessage);
    },
    [addLog],
  );

  const fetchLibrary = useCallback(async () => {
    try {
      const res = await fetch("/api/library");
      if (
        res.ok &&
        res.headers.get("content-type")?.includes("application/json")
      ) {
        const nextLibrary = await res.json() as LibraryFile[];
        setLibrary(nextLibrary);
        const nextLibraryIds = nextLibrary.map((file) => file.id);
        const nextSelection = reconcileSelectedTrackIds(
          selectedTrackIdsRef.current,
          knownLibraryIdsRef.current,
          nextLibraryIds,
          selectionInitializedRef.current,
        );
        selectionInitializedRef.current = true;
        knownLibraryIdsRef.current = nextLibraryIds;
        commitSelectedTrackIds(nextSelection);
      }
    } catch (e) {
      console.error("Library fetch error:", e);
    }
  }, [commitSelectedTrackIds]);

  const recoverSavedTracks = useCallback(async () => {
    try {
      const response = await fetch("/api/library/recover", { method: "POST" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not recover saved tracks");
      await fetchLibrary();
      addLog(`✅ Recovered ${data.recovered?.length || 0} saved track(s).`);
    } catch (error: any) {
      setErrorMessage(error.message || "Could not recover saved tracks");
    }
  }, [addLog, fetchLibrary]);

  useEffect(() => {
    fetchLibrary();
  }, [fetchLibrary]);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    void fetch("/api/health", { signal: controller.signal })
      .then((response) => {
        if (!cancelled) setEngineStatus(response.ok ? "online" : "offline");
      })
      .catch(() => {
        if (!cancelled) setEngineStatus("offline");
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, []);

  const fetchCheckpoints = useCallback(async () => {
    try {
      const res = await fetch("/api/checkpoints");
      if (res.ok) setCheckpoints(await res.json());
    } catch {}
  }, []);

  useEffect(() => {
    fetchCheckpoints();
  }, [fetchCheckpoints]);

  useEffect(() => {
    if (statusRef.current !== "idle" || sessionIdRef.current) return;
    let cancelled = false;
    void fetch("/api/sessions/reviewable")
      .then(async (response) => ({ response, payload: await response.json().catch(() => ({})) }))
      .then(({ response, payload }) => {
        if (cancelled || !response.ok || !Array.isArray(payload.sessions)) return;
        const review = (payload.sessions as CandidateReviewProjection[]).find(
          (item) =>
            item.candidateCount > 0 &&
            (item.status !== "finalized" || item.final?.integrityVerified !== true),
        );
        if (review?.candidateCount) {
          setSessionId(review.sessionId);
          sessionIdRef.current = review.sessionId;
          setManualReviewData({ success: true, state: {
            stateRevision: review.stateRevision,
            state: review.state,
          }, manifest: null, review });
          setStatus("manual_review_required");
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    const loadConfig = async () => {
      try {
        let storedConfig: Record<string, unknown> = {};
        try {
          const rawStored = localStorage.getItem(CONFIG_STORAGE_KEY);
          if (rawStored) {
            const parsed = JSON.parse(rawStored);
            if (parsed && typeof parsed === "object") {
              storedConfig = parsed;
            }
          }
        } catch {
          // Ignore browser storage read errors (e.g., Chrome LevelDB FILE_ERROR_NO_SPACE)
        }
        const serverConfig = await fetch("/api/config")
          .then((r) => r.json())
          .catch(() => ({}));
        const mergedStoredConfig = {
          ...storedConfig,
          ...(serverConfig?.uiConfig && typeof serverConfig.uiConfig === "object"
            ? serverConfig.uiConfig
            : {}),
        };
        const migration = migrateMedleyConfigWithNotices(
          mergedStoredConfig,
          serverConfig,
        );

        if (!cancelled) {
          setConfig(migration.config);
          for (const notice of migration.notices) {
            addLog(`⚙️ ${notice}`);
          }
        }
      } catch (e) {
        console.error("Config load error:", e);
      } finally {
        if (!cancelled) {
          setConfigLoaded(true);
        }
      }
    };

    loadConfig();

    return () => {
      cancelled = true;
    };
  }, [addLog]);

  useEffect(() => {
    if (!configLoaded) return;
    const sanitized = {
      ...config,
      geminiApiKey: "",
      openrouterApiKey: "",
      cheaperInferenceApiKey: "",
    };
    try {
      localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(sanitized));
    } catch {
      // Ignore browser localStorage quota / FILE_ERROR_NO_SPACE errors; server UI config persists on G:
    }
    fetch("/api/config/ui", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(sanitized),
    }).catch(() => {});
  }, [config, configLoaded]);

  // Prevent page-level drag/drop
  useEffect(() => {
    const prevent = (e: Event) => e.preventDefault();
    window.addEventListener("dragover", prevent);
    window.addEventListener("drop", prevent);
    return () => {
      window.removeEventListener("dragover", prevent);
      window.removeEventListener("drop", prevent);
    };
  }, []);

  const uploadToLibrary = async (newFiles: File[]) => {
    if (newFiles.length === 0) return;
    setStatus("uploading");
    setErrorMessage(null);
    setUploadProgress({ current: 0, total: newFiles.length });
    try {
      const BATCH_SIZE = 5;
      let uploadedCount = 0;
      for (let i = 0; i < newFiles.length; i += BATCH_SIZE) {
        const batch = newFiles.slice(i, i + BATCH_SIZE);
        const formData = new FormData();
        for (const file of batch) {
          formData.append("files", file);
        }
        const res = await fetch("/api/library", {
          method: "POST",
          body: formData,
        });
        if (!res.ok) throw new Error((await res.text()) || res.statusText);
        uploadedCount += batch.length;
        setUploadProgress({ current: uploadedCount, total: newFiles.length });
      }
      await fetchLibrary();
      setUploadProgress(null);
      setStatus("idle");
    } catch (e: any) {
      setUploadProgress(null);
      setStatus("error");
      let msg = e.message;
      if (
        msg.includes("413") ||
        msg.toLowerCase().includes("payload too large")
      ) {
        msg = "File exceeds the 50MB server limit.";
      }
      setErrorMessage(msg);
    }
  };

  const removeFile = async (id: string) => {
    const response = await fetch(`/api/library/${id}`, { method: "DELETE" });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error || "This track could not be removed.");
    }
    await fetchLibrary();
  };

  const reorderLibrary = async (ids: string[]) => {
    const previousLibrary = library;
    const reordered = ids
      .map((id) => library.find((f) => f.id === id))
      .filter(Boolean) as LibraryFile[];
    setLibrary(reordered);
    try {
      const response = await fetch("/api/library/reorder", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderedIds: ids }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload.error || "Track order could not be saved.");
      }
    } catch (error) {
      setLibrary(previousLibrary);
      throw error;
    }
  };

  const handleFileDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const droppedFiles = Array.from(e.dataTransfer.files as FileList);
    if (droppedFiles.length > 0) {
      uploadToLibrary(
        droppedFiles.filter((file) => file.type.startsWith("audio/")),
      );
    }
  };

  const activeApiKey = getProviderKey(config);
  const hasProviderKey = Boolean(activeApiKey);

  const shouldUploadAudioForAnalysis = (displayName: string) => {
    if (config.audioAnalysisMode === "cloud") return true;
    if (config.audioAnalysisMode === "ask") {
      return window.confirm(
        `Upload "${displayName}" to ${config.provider === "gemini" ? "Gemini" : "OpenRouter"} for deeper audio analysis? Local analysis will be used if you choose Cancel.`,
      );
    }
    return false;
  };

  const getLocalAnalysis = async (
    payload: {
      fileId?: string;
      filePath?: string;
      sessionId?: string;
      saveToLibrary?: boolean;
      analysisGeneration?: number;
    },
    signal: AbortSignal,
  ) => {
    const res = await fetch("/api/audio-analysis/local", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Local audio analysis failed.");
    return data as {
      analysisText: string;
      analysis: unknown;
      medleyIntelligence?: unknown;
    };
  };

  const buildMedleyDesign = async (
    lib: LibraryFile[],
    signal?: AbortSignal,
  ) => {
    const res = await fetch("/api/medley-intelligence/design", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        library: lib,
        userConstraints: {
          style: config.style,
          targetDurationMinutes: config.targetDuration,
          crossfadeDurationSeconds: config.crossfadeDuration,
          magicTransitions: config.magicTransitions !== false,
          callbackFinale: config.callbackFinale !== false,
          customInstructions: config.customInstructions || undefined,
          openingTrackId:
            config.openingTrackId && lib.some((track) => track.id === config.openingTrackId)
              ? config.openingTrackId
              : undefined,
        },
      }),
      signal,
    });
    const data = await res.json();
    if (!res.ok)
      throw new Error(data.error || "Medley intelligence design failed.");
    sessionManager.updateDesign(data.design);
    return data.design as MedleyDesignPayload;
  };

  // ── Autonomous Medley Loop ──
  const runAutonomousLoop = async (
    lib: LibraryFile[],
    signal: AbortSignal,
    design: MedleyDesignPayload | null,
    resumeState?: CheckpointData,
  ) => {
    const requestSequence = ++activeRequestSequenceRef.current;
    const isActiveRequest = () =>
      activeRequestSequenceRef.current === requestSequence && !signal.aborted;
    const assertActiveRequest = () => {
      if (!isActiveRequest()) throw supersededRunError();
    };
    if (!hasProviderKey) {
      setErrorMessage(
        config.provider === "gemini"
          ? "Gemini API key is not set."
          : "OpenRouter API key is not set.",
      );
      setStatus("error");
      return;
    }

    const sid =
      resumeState?.sessionId ?? Math.random().toString(36).substring(7);
    setSessionId(sid);
    providerRequestAuditsRef.current = [];
    modelFallback.setProviderAuditHandler((audit) => {
      if (!isActiveRequest()) return;
      const existingIndex = providerRequestAuditsRef.current.findIndex(
        (item) => item.requestId === audit.requestId,
      );
      if (existingIndex >= 0)
        providerRequestAuditsRef.current[existingIndex] = audit;
      else providerRequestAuditsRef.current.push(audit);
      (window as any).__providerRequestAudits = providerRequestAuditsRef.current;
      if (audit.status === "failed") {
        addLog(
          `Provider attempt failed: ${audit.errorCategory ?? "unknown"} (${audit.model})`,
        );
      }
    });
    sessionIdRef.current = sid;
    if (!resumeState) {
      logStore.clear();
      setSummary(null);
      metricsManager.resetMetrics();
    } else {
      addLog(
        `🔁 Resuming session ${sid} from iteration ${resumeState.iterations}`,
      );
    }

    // === Real-Time Progress Stream (SSE) ===
    connectSSE(sid, {
      onSnapshot: (snapshot) => {
        if (!isActiveRequest() || !snapshot) return;
        if (snapshot.metrics) metricsManager.setMetrics(snapshot.metrics);
        if (snapshot.renderProgress)
          metricsManager.setRenderProgress(snapshot.renderProgress);
        if (snapshot.summary) setSummary(snapshot.summary);
        if (snapshot.status === "completed") {
          void refreshCandidateReview(sid).catch((error) => {
            setCandidateReviewError(error.message || "Could not verify the final MP3");
            setStatus("manual_review_required");
          });
        }
      },
      onLog: (message) => {
        if (isActiveRequest()) addLog(`📡 ${message}`);
      },
      onProgress: (data) => {
        if (isActiveRequest()) metricsManager.setRenderProgress(data);
      },
      onMetrics: (data) => {
        if (isActiveRequest()) metricsManager.setMetrics(data);
      },
      onCompleted: (data) => {
        if (!isActiveRequest()) return;
        if (data.summary) setSummary(data.summary);
        void refreshCandidateReview(sid).catch((error) => {
          setCandidateReviewError(error.message || "Could not verify the final MP3");
          setStatus("manual_review_required");
        });
      },
      onManualReviewRequired: () => {
        if (!isActiveRequest()) return;
        void refreshCandidateReview(sid).catch((error) => {
          setCandidateReviewError(error.message || "Could not load the rendered drafts");
          setStatus("manual_review_required");
        });
      },
    });

    // === Phase 1 Hard Limits (Optimization + Stabilization) ===
    const MAX_LOOP_TURNS = 30; // counts every assistant/tool round-trip, not just refinement turns

    // Stability guards
    const recentToolCallHashes = new Set<string>();
    const MAX_TOOL_HASH_MEMORY = 20;

    let evaluateCallCount = resumeState?.evaluateCallCount ?? 0;
    let llmCallCount = resumeState?.llmCallCount ?? 0;
    let refinementPassCount = resumeState?.refinementPassCount ?? 0;
    let expensiveLLMCalls = resumeState?.expensiveLLMCalls ?? 0; // generation / complex reasoning
    let cheapLLMCalls = resumeState?.cheapLLMCalls ?? 0; // classification / simple scoring

    // Phase 2 stats
    let autoAcceptedCount = resumeState?.autoAcceptedCount ?? 0;
    let autoRejectedCount = resumeState?.autoRejectedCount ?? 0;

    // Simple in-session cache for section pair evaluations (fromSectionId + toSectionId)
    const sectionPairCache = new Map<string, any>(
      resumeState?.sectionPairCacheEntries ?? [],
    );

    // Phase 1: Per-source-section Top-N=5 tracking (in-session)
    const evaluationsPerFromSection = new Map<string, number>(
      resumeState?.evaluationsPerFromSectionEntries ?? [],
    );

    // Hoisted so switchToNextModel can reference it before the try block defines saveCheckpoint.
    let _checkpointFn: (() => void) | undefined;

    modelFallback.prepareForRun(resumeState?.currentModelIndex ?? 0);
    let session = modelFallback.createSessionForModel(
      modelFallback.getCurrentModel(),
      lib,
      design,
      sid,
      resumeState?.chatHistory,
    );
    modelFallback.setActiveModel(modelFallback.getCurrentModel());
    sessionManager.initSession(sid, modelFallback.getCurrentModel());

    // Wire up manual force switch from header
    forceModelSwitchRef.current = () => {
      if (statusRef.current === "running") {
        modelFallback.requestForceModelSwitch();
        addLog("⚡ Manual model switch requested from header");
      }
    };

    // Window helpers for console-driven model navigation
    (window as any).switchModelBack = () =>
      modelFallback.switchToPreviousModel(addLog);
    (window as any).resetModel = () =>
      modelFallback.resetToPrimaryModel(addLog);

    const switchToNextModel = async (reason: string) => {
      const switched = await modelFallback.switchToNextModel(reason, {
        lib,
        design: sessionManager.design,
        sid,
        semanticMemory: sessionManager.sessionState?.semanticMemory,
        currentPhase: currentPhaseRef.current,
        checkpointFn: () => _checkpointFn?.(),
        addLog,
      });
      if (switched) {
        session = modelFallback.getSession();
        logIterationTelemetry({
          sessionId: sid,
          iteration: 0,
          phase: currentPhaseRef.current,
          model: modelFallback.getCurrentModel(),
          fallbackOccurred: true,
        });
      }
      return switched;
    };

    try {
      const sendWithRetry = async (msg: any): Promise<any> => {
        assertActiveRequest();
        try {
          const response = await session.send(msg, { signal });
          assertActiveRequest();
          return response;
        } catch (err: any) {
          assertActiveRequest();
          const providerError = classifyProviderFailure({ cause: err });
          const decision = getManualProviderFailureDecision(providerError);
          if (decision.action === "switch_model") {
            addLog(`⚠️ ${decision.userMessage}`);
            const switched = await switchToNextModel(
              `${providerError.category}${providerError.status ? ` (${providerError.status})` : ""}`,
            );
            if (switched) return sendWithRetry(msg);
            throw providerError;
          }
          if (
            decision.action === "reconfigure" ||
            decision.action === "reduce_payload" ||
            decision.action === "stop"
          ) {
            addLog(`⚠️ ${decision.userMessage}`);
            throw providerError;
          }
          throw providerError;
        }
      };

      const initialMessage = resumeState
        ? `Session resumed from checkpoint at iteration ${resumeState.iterations}. The conversation history above contains all previous work. Please assess the current state and continue immediately from where we left off.`
        : "Begin the medley architect process. Analyze the library first, then design and build the medley.";

      let result = await sendWithRetry(initialMessage);
      llmCallCount++;
      expensiveLLMCalls++;

      if (result.usage?.total_tokens) {
        addLog(
          `   [Tokens] Prompt: ${result.usage.prompt_tokens ?? "?"}, Completion: ${result.usage.completion_tokens ?? "?"}, Total: ${result.usage.total_tokens}`,
        );
      }

      let loopFinished = false;
      let iterations = resumeState?.iterations ?? 0;
      const MAX_ITERATIONS = 50;

      // Fire-and-forget checkpoint save — called after each completed model round-trip.
      // Closes over `iterations`, `session`, and all counters as live bindings.
      const saveCheckpoint = () => {
        const data: CheckpointData = {
          sessionId: sid,
          savedAt: new Date().toISOString(),
          provider: config.provider,
          model: modelFallback.getCurrentModel(),
          iterations,
          currentModelIndex: modelFallback.currentModelIndexRef.current,
          llmCallCount,
          refinementPassCount,
          evaluateCallCount,
          expensiveLLMCalls,
          cheapLLMCalls,
          autoAcceptedCount,
          autoRejectedCount,
          currentPhase: currentPhaseRef.current,
          design: sessionManager.design,
          chatHistory: session.getHistory(),
          sectionPairCacheEntries: [...sectionPairCache.entries()],
          evaluationsPerFromSectionEntries: [
            ...evaluationsPerFromSection.entries(),
          ],
          manualConfigBinding: createManualConfigBinding(config),
          providerRequestAudits: [...providerRequestAuditsRef.current],
        };
        const enriched = enrichCheckpointPayload(
          data,
          sessionManager.sessionState?.semanticMemory,
          metricsManager.metrics,
        );
        fetch("/api/checkpoint", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(enriched),
        }).catch(() => {});
        logIterationTelemetry({
          sessionId: sid,
          iteration: iterations,
          phase: currentPhaseRef.current,
          model: modelFallback.getCurrentModel(),
          checkpointSaved: true,
        });
      };
      _checkpointFn = saveCheckpoint; // wire hoisted ref so switchToNextModel can call it

      while (!loopFinished && iterations < MAX_ITERATIONS) {
        if (signal.aborted) break;

        // === Immediate manual model switch (from SWITCH MODEL button) ===
        if (modelFallback.isForceModelSwitchPending()) {
          await switchToNextModel("Manual switch requested by user");
        }

        // === Phase 1 Hard Limits (checked BEFORE incrementing) ===
        if (refinementPassCount >= MAX_LOOP_TURNS) {
          addLog(
            `⛔ Hard limit: maxLoopTurns (${MAX_LOOP_TURNS}) reached at iteration ${iterations}. Completed: ${evaluateCallCount} evaluations, ${refinementPassCount} turns. Phase at stop: ${currentPhaseRef.current}. Stopping.`,
          );
          break;
        }
        if (llmCallCount >= MAX_LLM_CALLS_PER_RUN) {
          addLog(
            `⛔ Hard limit: MAX_LLM_CALLS_PER_RUN (${MAX_LLM_CALLS_PER_RUN}) reached at iteration ${iterations}. Completed: ${evaluateCallCount} evaluations, ${refinementPassCount} refinements. Phase at stop: ${currentPhaseRef.current}. Stopping.`,
          );
          break;
        }

        iterations++;
        refinementPassCount++;
        logIterationTelemetry({
          sessionId: sid,
          iteration: iterations,
          phase: currentPhaseRef.current,
          model: modelFallback.getCurrentModel(),
        });

        metricsManager.setIteration({
          current: iterations,
          max: MAX_ITERATIONS,
        });
        if (result.text) addLog(`🤖 ${result.text}`);

        // Update the pure derived execution context layer (UI only, after every model turn)
        metricsManager.setExecutionContext(
          deriveExecutionContext(
            currentPhaseRef.current,
            null,
            result.text || null,
            iterations,
          ),
        );

        const functionCalls = result.functionCalls;
        if (!functionCalls || functionCalls.length === 0) {
          if (!result.text) {
            // Completely empty response — count as failure and nudge
            const streak2 = modelFallback.incrementToolFailure();
            addLog(
              `⚠️ Model returned no tool calls and no text (streak: ${streak2}/${MAX_TOOL_FAILURE_STREAK})`,
            );
            if (
              modelFallback.toolFailureStreakRef.current >=
              MAX_TOOL_FAILURE_STREAK
            ) {
              const switched = await switchToNextModel(
                `Model returned empty responses ${streak2} times`,
              );
              if (!switched) break;
            }
            result = await sendWithRetry(
              "Please proceed with the next step. You must call a tool.",
            );
            llmCallCount++;
            cheapLLMCalls++;
            if (result.usage?.total_tokens) {
              addLog(
                `   [Tokens] Prompt: ${result.usage.prompt_tokens ?? "?"}, Completion: ${result.usage.completion_tokens ?? "?"}, Total: ${result.usage.total_tokens}`,
              );
            }
            continue;
          }
          // Text-only response with no tool call — this model may not support function calling.
          // Count toward streak so repeated text-only outputs trigger a model switch.
          const streak3 = modelFallback.incrementToolFailure();
          addLog(
            `⚠️ Model returned text without a tool call (streak: ${streak3}/${MAX_TOOL_FAILURE_STREAK}). May not support function calling.`,
          );
          if (
            modelFallback.toolFailureStreakRef.current >=
            MAX_TOOL_FAILURE_STREAK
          ) {
            const switched = await switchToNextModel(
              `Model returned text-only responses ${streak3} times — likely no tool/function-calling support`,
            );
            if (switched) {
              result = await sendWithRetry(
                "Please continue. You must use tool calls to make progress.",
              );
              llmCallCount++;
              cheapLLMCalls++;
              continue;
            }
          }
          break;
        }

        // Extra visibility when using weaker free models
        if (functionCalls.length > 0) {
          addLog(
            `   → Model requested ${functionCalls.length} tool call(s): ${functionCalls.map((c: any) => c.name).join(", ")}`,
          );
        }

        const toolResponses: any[] = [];
        let toolBatchHadFailure = false;

        for (const call of functionCalls) {
          addLog(`🔧 Tool: ${call.name}`);
          let args: any;
          let toolRes: any = null;

          try {
            args = parseManualToolCall(call.name, call.args, {
              allowLegacy: Boolean(resumeState),
            });
          } catch (error: any) {
            toolBatchHadFailure = true;
            const streak = modelFallback.incrementToolFailure();
            logDetailedError(`Tool Validation: ${call.name}`, error, {
              toolName: call.name,
              toolId: call.id,
              model: modelFallback.getCurrentModel(),
              provider: config.provider,
              toolFailureStreak: streak,
            });
            toolResponses.push(redactSensitive({
              functionResponse: {
                name: call.name,
                id: call.id,
                response: { error: error.message || String(error) },
              },
            }));
            if (
              modelFallback.toolFailureStreakRef.current >=
              MAX_TOOL_FAILURE_STREAK
            ) {
              await switchToNextModel(
                `Repeated invalid arguments for tool "${call.name}" (${streak} times)`,
              );
            }
            continue;
          }

          // Duplicate tool call detection
          const toolHash = `${call.name}:${JSON.stringify(args)}`;
          if (recentToolCallHashes.has(toolHash)) {
            addLog(
              `⚠️ Duplicate tool call detected: ${call.name} — returning early-exit result.`,
            );
            toolRes = {
              functionResponse: {
                name: call.name,
                id: call.id,
                response: {
                  status:
                    "This exact call was already made this session. Do not repeat it — advance to the next step.",
                },
              },
            };
            if (toolRes) toolResponses.push(redactSensitive(toolRes));
            continue;
          }
          recentToolCallHashes.add(toolHash);
          if (recentToolCallHashes.size > MAX_TOOL_HASH_MEMORY) {
            recentToolCallHashes.delete(
              recentToolCallHashes.values().next().value!,
            );
          }

          const toolStartMs = Date.now();
          try {
            if (call.name === "execute_shell_command") {
              const cmd = (args.command || "").toLowerCase();
              const isRenderAttempt =
                /ffmpeg|filter_complex|concat|medley_final|\.mp3|atempo|amerge|amix|aconcat|final\s*render|export|finalize/.test(
                  cmd,
                );
              if (isRenderAttempt) {
                addLog(
                  `  🚫 Blocked manual render shell command — use finalize_medley`,
                );
                toolRes = {
                  functionResponse: {
                    name: call.name,
                    id: call.id,
                    response: {
                      error:
                        "Manual shell rendering is disabled. The final medley MP3 must be produced by calling finalize_medley after set_design_plan, apply_musical_transition, and report_progress. Do not use execute_shell_command for audio rendering.",
                    },
                  },
                };
              } else {
                addLog(`  ➜ ${(args.command || "").substring(0, 100)}...`);
                const res = await fetch("/api/exec", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    command: args.command,
                    sessionId: sid,
                    capabilityMode: config.manualCapabilityMode,
                  }),
                  signal,
                });
                const data = await res.json();
                toolRes = {
                  functionResponse: {
                    name: call.name,
                    id: call.id,
                    response: data,
                  },
                };
              }
            } else if (call.name === "listen_to_audio") {
              setCurrentPhase("EVALUATE — Analyzing Audio");
              const argPath = String(args.filePath || "");
              const argBasename =
                argPath.split(/[\\/]/).pop()?.toLowerCase() || "";
              const entry = lib.find(
                (f) =>
                  f.path === argPath ||
                  f.path.replace(/\\/g, "/") === argPath.replace(/\\/g, "/") ||
                  f.originalName?.toLowerCase() === argBasename ||
                  f.filename?.toLowerCase() === argBasename ||
                  f.id === argBasename.replace(/\.[^.]+$/, ""),
              );
              const displayName =
                entry?.originalName || argBasename || "audio-output";

              addLog(`  🎧 Analyzing: ${displayName}`);

              const local = await getLocalAnalysis(
                entry
                  ? { fileId: entry.id, saveToLibrary: true }
                  : { filePath: args.filePath, sessionId: sid },
                signal,
              );

              if (!shouldUploadAudioForAnalysis(displayName)) {
                toolRes = {
                  functionResponse: {
                    name: call.name,
                    id: call.id,
                    response: {
                      analysisText: local.analysisText,
                      medleyIntelligence: local.medleyIntelligence,
                      source: "local",
                      cloudAudioSent: false,
                    },
                  },
                };
              } else {
                const audioUrl = entry
                  ? `/api/audio-raw/${entry.id}`
                  : `/api/audio-file?filePath=${encodeURIComponent(args.filePath)}&sessionId=${encodeURIComponent(sid)}`;
                const audioResp = await fetch(audioUrl, { signal });
                if (!audioResp.ok) {
                  toolRes = {
                    functionResponse: {
                      name: call.name,
                      id: call.id,
                      response: {
                        error: `Audio file not found or unreadable: ${args.filePath}`,
                      },
                    },
                  };
                } else {
                  addLog(`  ☁️ Cloud audio upload allowed for ${displayName}`);
                  const blob = await audioResp.blob();
                  const mimeType =
                    entry?.mimeType ||
                    audioResp.headers.get("content-type") ||
                    "audio/mpeg";
                  const analysisText = await analyzeAudioWithProvider({
                    config,
                    file: new File([blob], displayName, { type: mimeType }),
                    mimeType,
                    displayName,
                    prompt: AUDIO_ANALYSIS_PROMPT,
                    signal,
                  });
                  toolRes = {
                    functionResponse: {
                      name: call.name,
                      id: call.id,
                      response: {
                        analysisText,
                        localAnalysisText: local.analysisText,
                        medleyIntelligence: local.medleyIntelligence,
                        source: "cloud",
                        cloudAudioSent: true,
                      },
                    },
                  };
                }
              }
            } else if (call.name === "evaluate_section_pair") {
              addLog(
                `  🔬 Evaluating pair: ${args.fromSectionId} → ${args.toSectionId}`,
              );

              // === Phase 1: In-session cache + hard limits + Top-N + local rejection ===
              const cacheKey = `${args.fromSectionId}:${args.toSectionId}`;
              if (sectionPairCache.has(cacheKey)) {
                addLog(
                  `   ♻️ Cache hit for pair ${args.fromSectionId} → ${args.toSectionId}`,
                );
                toolRes = {
                  functionResponse: {
                    name: call.name,
                    id: call.id,
                    response: sectionPairCache.get(cacheKey),
                  },
                };
                continue;
              }

              // Per-fromSection Top-N=5 tracking (Phase 1)
              const fromKey = args.fromSectionId;
              const currentCount = evaluationsPerFromSection.get(fromKey) || 0;
              if (currentCount >= 5) {
                addLog(
                  `   ⛔ Top-N=5 limit reached for ${fromKey}. Rejecting additional candidates locally.`,
                );
                const rejectedResponse = {
                  success: true,
                  locallyRejected: true,
                  localHeuristicScore: 0.0,
                  reason: "Top-N=5 per source section reached",
                };
                sectionPairCache.set(cacheKey, rejectedResponse);
                toolRes = {
                  functionResponse: {
                    name: call.name,
                    id: call.id,
                    response: rejectedResponse,
                  },
                };
                continue;
              }
              evaluationsPerFromSection.set(fromKey, currentCount + 1);

              if (evaluateCallCount >= MAX_EVALUATE_CALLS_PER_RUN) {
                addLog(
                  `⛔ Hard limit: MAX_EVALUATE_CALLS_PER_RUN (${MAX_EVALUATE_CALLS_PER_RUN}) reached at iteration ${iterations}. Completed: ${evaluateCallCount} evaluations, ${refinementPassCount} refinements. Phase at stop: ${currentPhaseRef.current}. Rejecting further evaluations.`,
                );
                toolRes = {
                  functionResponse: {
                    name: call.name,
                    id: call.id,
                    response: {
                      error: "Evaluation limit reached for this run",
                    },
                  },
                };
                continue;
              }

              evaluateCallCount++;
              cheapLLMCalls++;

              const res = await fetch("/api/section-pair-evaluate", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  fromTrackId: args.fromTrackId,
                  fromSectionId: args.fromSectionId,
                  toTrackId: args.toTrackId,
                  toSectionId: args.toSectionId,
                }),
                signal,
              });
              const data = await res.json();

              // Store in in-session cache (even rejections for this run)
              if (!data.error) {
                sectionPairCache.set(cacheKey, data);
              }

              if (data.locallyRejected) {
                autoRejectedCount++;
                addLog(
                  `   🚫 Locally rejected (score ${data.localHeuristicScore?.toFixed(2) ?? "low"}) — no LLM cost.`,
                );
              } else if (data.localHeuristicScore !== undefined) {
                const score = data.localHeuristicScore;
                if (score >= LOCAL_AUTO_ACCEPT_THRESHOLD) {
                  autoAcceptedCount++;
                  addLog(
                    `   ✅ High local confidence (${score.toFixed(2)}) — auto-accepted locally (ambiguous-only routing).`,
                  );
                } else if (score <= LOCAL_REJECTION_THRESHOLD) {
                  autoRejectedCount++;
                  addLog(
                    `   🚫 Low local confidence (${score.toFixed(2)}) — auto-rejected locally.`,
                  );
                } else {
                  addLog(
                    `   ⚖️ Ambiguous local score (${score.toFixed(2)}) — proceeding with full evaluation.`,
                  );
                }
              }

              toolRes = {
                functionResponse: {
                  name: call.name,
                  id: call.id,
                  response: data,
                },
              };
            } else if (call.name === "set_design_plan") {
              addLog(
                `   Locking design plan: ${(args.transitions || []).length} transitions`,
              );
              const res = await fetch("/api/session/design-plan", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  sessionId: sid,
                  contractVersion: args.contractVersion,
                  plan: { transitions: args.transitions },
                }),
                signal,
              });
              const data = await res.json();
              if (data.warnings?.length) {
                for (const w of data.warnings) addLog(`  ⚠️ ${w}`);
              }
              if (data.success !== false) {
                const emptyMemory = {
                  lockedDecisions: [],
                  rejectedApproaches: [],
                  stylisticConstraints: [],
                  unresolvedProblems: [],
                  successfulTransitions: [],
                  failedTransitions: [],
                  timingConstraints: [],
                  recoveryNarrative: "",
                };
                sessionManager.updateSemanticMemory(
                  updateSemanticMemoryOnToolResult(
                    sessionManager.sessionState?.semanticMemory ?? emptyMemory,
                    call.name,
                    args,
                    data,
                  ),
                );
              }
              toolRes = {
                functionResponse: {
                  name: call.name,
                  id: call.id,
                  response: data,
                },
              };
            } else if (call.name === "apply_musical_transition") {
              addLog(
                `   Applying ${args.style} transition: ${args.fromSectionId} → ${args.toSectionId}`,
              );
              const res = await fetch("/api/apply-transition", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  fromTrackId: args.fromTrackId,
                  fromSectionId: args.fromSectionId,
                  toTrackId: args.toTrackId,
                  toSectionId: args.toSectionId,
                  style: args.style,
                  duration: args.duration,
                  intensity: args.intensity,
                  beatAlign: args.beatAlign,
                  notes: args.notes,
                  sessionId: sid,
                  contractVersion: args.contractVersion,
                }),
                signal,
              });
              const data = await res.json();
              if (data.success !== false) {
                const emptyMemory = {
                  lockedDecisions: [],
                  rejectedApproaches: [],
                  stylisticConstraints: [],
                  unresolvedProblems: [],
                  successfulTransitions: [],
                  failedTransitions: [],
                  timingConstraints: [],
                  recoveryNarrative: "",
                };
                sessionManager.updateSemanticMemory(
                  updateSemanticMemoryOnToolResult(
                    sessionManager.sessionState?.semanticMemory ?? emptyMemory,
                    call.name,
                    args,
                    data,
                  ),
                );
              }
              toolRes = {
                functionResponse: {
                  name: call.name,
                  id: call.id,
                  response: data,
                },
              };
            } else if (call.name === "analyze_medley_quality") {
              addLog(`   Analyzing medley quality: ${args.filePath}`);
              const res = await fetch("/api/medley-quality", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  filePath: args.filePath,
                  sessionId: sid,
                }),
                signal,
              });
              const data = await res.json();
              toolRes = {
                functionResponse: {
                  name: call.name,
                  id: call.id,
                  response: data,
                },
              };
            } else if (call.name === "read_file") {
              const res = await fetch(
                `/api/file-read?filePath=${encodeURIComponent(args.filePath)}&sessionId=${encodeURIComponent(sid)}`,
                { signal },
              );
              toolRes = {
                functionResponse: {
                  name: call.name,
                  id: call.id,
                  response: await res.json(),
                },
              };
            } else if (call.name === "write_file") {
              const res = await fetch("/api/file-write", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  filePath: args.filePath,
                  content: args.content,
                  sessionId: sid,
                }),
                signal,
              });
              toolRes = {
                functionResponse: {
                  name: call.name,
                  id: call.id,
                  response: await res.json(),
                },
              };
            } else if (call.name === "save_file_analysis") {
              addLog(`  📊 Saving analysis for ${args.fileId}`);
              const res = await fetch("/api/library/analysis", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  fileId: args.fileId,
                  analysisText: args.analysisText,
                  sessionId: sid, // pass session for wisdom accumulation
                }),
                signal,
              });
              toolRes = {
                functionResponse: {
                  name: call.name,
                  id: call.id,
                  response: await res.json(),
                },
              };
              await fetchLibrary();
            } else if (call.name === "report_progress") {
              if (args.phase) {
                setCurrentPhase(args.phase);
              } else {
                setCurrentPhase("EVALUATE — Scoring Output");
              }
              const normalizedMetrics = metricsManager.ingestMetrics(args);
              const phaseLog = args.phase ? ` [${args.phase}]` : "";
              addLog(
                `  📈 Scores: Arc=${normalizedMetrics.emotionalArc}% Trans=${normalizedMetrics.transitionSmoothness}% Identity=${normalizedMetrics.performerIdentity}% Overall=${normalizedMetrics.overallScore}%${phaseLog}`,
              );

              // === Early Termination — log only; let the agent naturally call finalize_medley next ===
              if (
                metricsManager.shouldTerminateEarly(
                  normalizedMetrics.overallScore,
                )
              ) {
                addLog(
                  `   ✅ Early termination: overallScore ${normalizedMetrics.overallScore} >= ${EARLY_TERMINATION_SCORE}. Stopping refinement.`,
                );
              }

              // Stall detection — embed guidance in function response (same turn, no protocol violation)
              const isStalled =
                metricsManager.isConverged(normalizedMetrics) &&
                iterations > 10;
              if (isStalled) {
                addLog(
                  `⚠️ Stalled progress detected at iteration ${iterations}.`,
                );
              }

              // Also persist to server for SSE
              await fetch("/api/session/metrics", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  sessionId: sid,
                  metrics: normalizedMetrics,
                }),
                signal,
              });
              toolRes = {
                functionResponse: {
                  name: call.name,
                  id: call.id,
                  response: {
                    status: isStalled
                      ? "Metrics updated. NOTE: Scores have not improved for 3+ consecutive iterations. Consider: (1) different section pair combinations, (2) changing transition styles, or (3) calling finalize_medley if current quality is acceptable. Do not repeat the same actions."
                      : "Metrics updated.",
                  },
                },
              };
            } else if (call.name === "finish_medley") {
              // finish_medley does NOT render an MP3. Redirect the model to finalize_medley.
              addLog(
                `  ⚠️ finish_medley called — redirecting to finalize_medley (no render was performed)`,
              );
              toolRes = {
                functionResponse: {
                  name: call.name,
                  id: call.id,
                  response: {
                    error:
                      "finish_medley does not produce an MP3. You must call finalize_medley with useCleanRender: true to render the final output audio file.",
                  },
                },
              };
            } else if (call.name === "finalize_medley") {
              setCurrentPhase("FINISH — Rendering Final Clean Medley");
              addLog(`  🚀 Rendering an immutable final candidate`);

              let candidateData: any = null;
              for (let registrationAttempt = 0; registrationAttempt < 2; registrationAttempt++) {
                const candidateRes = await fetch(
                  "/api/render-review-candidate",
                  {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      sessionId: sid,
                      legacy: true,
                      contractVersion: args.contractVersion,
                    }),
                    signal,
                  },
                );
                candidateData = await candidateRes.json().catch(() => ({}));
                if (candidateRes.ok && candidateData.success) break;
                if (
                  registrationAttempt === 0 &&
                  candidateData.registrationPending === true
                ) {
                  addLog(
                    "  ♻️ Candidate audio is complete; retrying manifest registration without rerendering.",
                  );
                  continue;
                }
                throw new Error(
                  candidateData.error || "Candidate render failed",
                );
              }
              const res = await fetch("/api/finalize-medley", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  sessionId: sid,
                  candidateId: candidateData.candidate.candidateId,
                  summary: args.summary,
                }),
                signal,
              });
              const data = await res.json();
              if (!res.ok || !data.success) {
                throw new Error(data.error || "Candidate promotion failed");
              }
              addLog(
                `  ✅ Reviewed candidate promoted byte-for-byte: ${data.outputPath}`,
              );

              setSummary(args.summary);
              setStatus("completed");
              loopFinished = true;
              toolRes = {
                functionResponse: {
                  name: call.name,
                  id: call.id,
                  response: data,
                },
              };
            }
          } catch (e: any) {
            toolBatchHadFailure = true;
            const streak4 = modelFallback.incrementToolFailure();
            logDetailedError(`Tool Execution: ${call.name}`, e, {
              toolName: call.name,
              toolId: call.id,
              arguments: args,
              model: modelFallback.getCurrentModel(),
              provider: config.provider,
              toolFailureStreak: streak4,
            });

            toolRes = {
              functionResponse: {
                name: call.name,
                id: call.id,
                response: {
                  error: e.message || String(e),
                  details: e.rawBody || e.rawArguments || undefined,
                },
              },
            };

            // Auto model switch on repeated tool failures
            if (
              modelFallback.toolFailureStreakRef.current >=
              MAX_TOOL_FAILURE_STREAK
            ) {
              const switched = await switchToNextModel(
                `Repeated failures calling tool "${call.name}" (${streak4} times)`,
              );
              if (switched) {
                addLog(`   Continuing with new model...`);
              }
            }
          }

          if (toolRes) toolResponses.push(redactSensitive(toolRes));
          logIterationTelemetry({
            sessionId: sid,
            iteration: iterations,
            phase: currentPhaseRef.current,
            model: modelFallback.getCurrentModel(),
            toolName: call.name,
            durationMs: Date.now() - toolStartMs,
          });
        }

        // Update derived Execution Context after every tool batch (pure UI layer, reflects actual activity)
        const lastToolThisTurn =
          functionCalls.length > 0
            ? functionCalls[functionCalls.length - 1].name
            : null;
        metricsManager.setExecutionContext(
          deriveExecutionContext(
            currentPhaseRef.current,
            lastToolThisTurn,
            result.text || null,
            iterations,
          ),
        );

        if (shouldSendManualToolResponses(loopFinished, toolResponses.length)) {
          if (shouldResetManualToolFailure(toolBatchHadFailure))
            modelFallback.resetToolFailure();
          result = await sendWithRetry(
            toolResponses.map((toolResponse: any) => ({
              name: toolResponse.functionResponse.name,
              id: toolResponse.functionResponse.id,
              response: toolResponse.functionResponse.response,
            })),
          );
          if (result.usage?.total_tokens) {
            addLog(
              `   [Tokens] Prompt: ${result.usage.prompt_tokens ?? "?"}, Completion: ${result.usage.completion_tokens ?? "?"}, Total: ${result.usage.total_tokens}`,
            );
          }
          saveCheckpoint();
        }
      }

      if (iterations >= MAX_ITERATIONS && !loopFinished) {
        addLog("⚠️ Max iterations reached. Stopping.");
        setStatus("error");
        setErrorMessage(
          "Max iterations reached without completing the medley.",
        );
      }

      // Phase 1 + Phase 2 stats at end of run
      addLog(
        `   [Phase 1/2 Final Stats] evaluateCalls=${evaluateCallCount}, llmCalls=${llmCallCount} (expensive=${expensiveLLMCalls}, cheap=${cheapLLMCalls}), loopTurns=${refinementPassCount}, cachedPairs=${sectionPairCache.size}, autoAccepted=${autoAcceptedCount}, autoRejected=${autoRejectedCount}`,
      );
      addLog(
        `   Note: Auto-accept threshold = ${LOCAL_AUTO_ACCEPT_THRESHOLD}, auto-reject threshold = ${LOCAL_REJECTION_THRESHOLD}. Recalibrate when using more diverse libraries.`,
      );
    } catch (e: any) {
      if (e.name === "AbortError" || !isActiveRequest()) {
        if (isActiveRequest()) {
          setStatus("idle");
          setRunStartedAt(null);
          logStore.clear();
          metricsManager.resetMetrics();
          sessionManager.resetSession();
          setSummary(null);
          setSessionId(null);
          sessionIdRef.current = null;
          setErrorMessage(null);
        }
        return;
      }

      if (!isActiveRequest()) return;
      logDetailedError("Autonomous Loop Crashed", e, {
        lastKnownPhase: currentPhaseRef.current,
        model: config.model,
        provider: config.provider,
        sessionId: sid,
      });

      setStatus("error");
      setErrorMessage(e.message || "Autonomous loop failed unexpectedly");
    } finally {
      if (isActiveRequest()) {
        disconnectSSE();
        metricsManager.setRenderProgress(null);
      }
    }
  };

  const handleCancel = () => {
    const activeSid = sessionIdRef.current;
    activeRequestSequenceRef.current++;
    cancelRunGeneration(runGenerationRef, abortRef.current);
    if (activeSid) {
      fetch(`/api/session/${activeSid}/cancel`, { method: "POST" })
        .then(() => refreshCandidateReview(activeSid))
        .catch((err) => {
          console.error("Failed to cancel active render process:", err);
        });
    }
    disconnectSSE();
    metricsManager.setRenderProgress(null);
    abortRef.current = null;
    setStatus("idle");
    setRunStartedAt(null);
    setCurrentPhase("");
    setSpecialistRole(null);
    setSpecialistModel("");
    setTimeout(fetchCheckpoints, 600);
  };

  const handleNewSession = () => {
    const isActive = status === "running" || status === "uploading";
    if (
      isActive &&
      !window.confirm(
        "Stop the current run and start a new session? Your library, history, and completed audio will be kept.",
      )
    ) {
      return;
    }

    const activeSid = sessionIdRef.current;
    activeRequestSequenceRef.current++;
    cancelRunGeneration(runGenerationRef, abortRef.current);
    if (isActive && activeSid) {
      fetch(`/api/session/${activeSid}/cancel`, { method: "POST" }).catch(
        (err) => console.error("Failed to cancel active session:", err),
      );
    }
    disconnectSSE();
    abortRef.current = null;
    forceModelSwitchRef.current = null;
    providerRequestAuditsRef.current = [];
    (window as any).__providerRequestAudits = [];

    setStatus("idle");
    setRunStartedAt(null);
    setUploadProgress(null);
    setCurrentPhase("");
    setSpecialistRole(null);
    setSpecialistModel("");
    logStore.clear();
    setSummary(null);
    setErrorMessage(null);
    setManualReviewData(null);
    setCandidateReviewError(null);
    setLegacyHistoryFinalSessionId(null);
    setSessionId(null);
    sessionIdRef.current = null;
    metricsManager.resetMetrics();
    sessionManager.resetSession();
    setActiveTab("workshop");
    setNewSessionReady(true);
    setTimeout(fetchCheckpoints, 600);
  };

  const stageLabels: Record<SpecialistStage, string> = {
    local_analysis: "LOCAL ANALYSIS",
    context_brief: "CONTEXT BRIEF",
    arrangement: "ARRANGEMENT",
    production: "PRODUCTION",
    seam_repair: "POLISHING TRANSITIONS",
    review_candidate: "REVIEW CANDIDATE",
    quality_review: "QUALITY REVIEW",
    candidate_options: "BUILDING OPTIONS",
    correction: "CORRECTIONS",
    manual_review_required: "CHOOSE YOUR DRAFT",
    final_render: "FINAL RENDER",
    completed: "COMPLETED",
  };

  const runAutomaticWorkflow = async (
    lib: LibraryFile[],
    signal: AbortSignal,
    design: MedleyDesignPayload,
    resume?: AutomaticWorkflowCheckpoint | null,
    requestedAction?: AutomaticReviewFollowUpAction,
  ) => {
    const sid =
      resume?.sessionId ?? Math.random().toString(36).substring(2, 10);
    const requestSequence = ++activeRequestSequenceRef.current;
    providerRequestAuditsRef.current = [];
    (window as any).__providerRequestAudits = providerRequestAuditsRef.current;
    setSessionId(sid);
    sessionIdRef.current = sid;
    const isActiveRequest = () =>
      activeRequestSequenceRef.current === requestSequence;
    const recordProviderAudit = (audit: ProviderRequestAudit) => {
      if (!isActiveRequest()) return;
      const existingIndex = providerRequestAuditsRef.current.findIndex(
        (item) => item.requestId === audit.requestId,
      );
      if (existingIndex >= 0) providerRequestAuditsRef.current[existingIndex] = audit;
      else providerRequestAuditsRef.current.push(audit);
      (window as any).__providerRequestAudits = providerRequestAuditsRef.current;
      if (audit.status === "measured") {
        addLog(
          `Provider payload ${audit.stage} #${audit.requestNumber}: ` +
            `${audit.utf8Bytes.toLocaleString()} bytes, ${audit.estimatedTokens.toLocaleString()} estimated tokens`,
        );
      } else if (audit.status === "failed") {
        const routeNote = audit.routing
          ? ` route=${audit.routing.summary ?? audit.routing.strategy ?? "reported"}`
          : "";
        const providerNote = audit.providerErrorType
          ? ` provider=${audit.providerErrorType}`
          : "";
        addLog(
          `Provider attempt failed during ${audit.stage}: ` +
            `${audit.errorCategory ?? "unknown"}${providerNote} (${audit.model}, request ${audit.requestNumber})${routeNote}`,
        );
      } else if (audit.routing?.attempt && audit.routing.attempt > 1) {
        addLog(
          `OpenRouter recovered ${audit.stage} through routing attempt ${audit.routing.attempt}: ` +
            `${audit.routing.summary ?? audit.model}`,
        );
      }
    };
    connectSSE(sid, {
      onSnapshot: (snapshot) => {
        if (!isActiveRequest() || !snapshot) return;
        if (snapshot.metrics) metricsManager.setMetrics(snapshot.metrics);
        if (snapshot.renderProgress)
          metricsManager.setRenderProgress(snapshot.renderProgress);
        if (snapshot.summary) setSummary(snapshot.summary);
        if (snapshot.status === "completed") {
          void refreshCandidateReview(sid).catch((error) => {
            setCandidateReviewError(error.message || "Could not verify the final MP3");
            setStatus("manual_review_required");
          });
        }
      },
      onLog: (message) => {
        if (isActiveRequest()) addLog(`📡 ${message}`);
      },
      onProgress: (data) => {
        if (isActiveRequest()) metricsManager.setRenderProgress(data);
      },
      onMetrics: (data) => {
        if (isActiveRequest()) metricsManager.setMetrics(data);
      },
      onCompleted: (data) => {
        if (!isActiveRequest()) return;
        if (data.summary) setSummary(data.summary);
        void refreshCandidateReview(sid).catch((error) => {
          setCandidateReviewError(error.message || "Could not verify the final MP3");
          setStatus("manual_review_required");
        });
      },
      onManualReviewRequired: () => {
        if (!isActiveRequest()) return;
        void refreshCandidateReview(sid).catch((error) => {
          setCandidateReviewError(error.message || "Could not load the rendered drafts");
          setStatus("manual_review_required");
        });
      },
    });
    try {
      let workflowLibrary = lib;
      if (!resume && config.automaticStrategy === "ai-best-mix") {
        setCurrentPhase("AI BEST MIX · CURATING TRACK POOL");
        setSpecialistRole("arrangement");
        const selectedPool = await selectAiBestMixPool({
          sessionId: sid,
          config,
          design,
          signal,
          onLog: (message) => {
            if (isActiveRequest()) addLog(message);
          },
          onModel: (model) => {
            if (!isActiveRequest()) return;
            setSpecialistModel(model);
          },
          onRequestAudit: recordProviderAudit,
        });
        workflowLibrary = lib.filter((track) =>
          selectedPool.selectedTrackIds.includes(track.id),
        );
        if (workflowLibrary.length !== selectedPool.selectedTrackIds.length) {
          throw new Error("AI Best Mix selected a track that is no longer available in the library.");
        }
        const omittedNames = lib
          .filter((track) => !selectedPool.selectedTrackIds.includes(track.id))
          .map((track) => track.originalName);
        if (omittedNames.length) {
          addLog(`AI Best Mix left out ${omittedNames.length} weaker fit(s): ${omittedNames.join(", ")}`);
        }
      }
      const authorityResponse = resume
        ? await fetch(
            `/api/session/${encodeURIComponent(sid)}/design-authority`,
            { signal },
          )
        : await fetch("/api/medley-intelligence/design", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Idempotency-Key": `${sid}:session-creation`,
            },
            body: JSON.stringify({
              sessionId: sid,
              trackIds: workflowLibrary.map((track) => track.id),
              userConstraints: {
                style: config.style,
                automaticStrategy: config.automaticStrategy,
                targetDurationMinutes: config.targetDuration,
                crossfadeDurationSeconds: config.crossfadeDuration,
                magicTransitions: config.magicTransitions !== false,
                callbackFinale: config.callbackFinale !== false,
                customInstructions: config.customInstructions || undefined,
                openingTrackId:
                  config.openingTrackId &&
                  workflowLibrary.some((track) => track.id === config.openingTrackId)
                    ? config.openingTrackId
                    : undefined,
              },
            }),
            signal,
          });
      const authorityData = await authorityResponse.json().catch(() => ({}));
      if (!authorityResponse.ok || !authorityData.design) {
        throw new Error(
          authorityData.error ||
            (resume
              ? "Could not restore the pinned server design authority"
              : "Could not establish server design authority"),
        );
      }
      const authoritativeDesign = authorityData.design as MedleyDesignPayload;
      sessionManager.updateDesign(authoritativeDesign);
      const result = await runAutomaticSpecialistWorkflow({
        sessionId: sid,
        config,
        library: workflowLibrary,
        design: authoritativeDesign,
        signal,
        requestSequence,
        resume,
        requestedAction,
        seamSelfRepair: true,
        onLog: (message) => {
          if (isActiveRequest()) addLog(message);
        },
        onStage: (stage, role, model) => {
          if (!isActiveRequest()) return;
          setCurrentPhase(stageLabels[stage]);
          setSpecialistRole(role);
          setSpecialistModel(model ?? "");
          addLog(
            `${stageLabels[stage]}${role ? ` · ${role}` : ""}${model ? ` · ${model}` : ""}`,
          );
        },
        onCheckpoint: async (checkpoint) => {
          await postAutomaticCheckpoint(checkpoint, {
            isActive: isActiveRequest,
          });
        },
        onMetrics: (review) => {
          if (!isActiveRequest()) return;
          metricsManager.setMetrics({
            emotionalArc: review.emotionalArc,
            transitionSmoothness: review.transitionSmoothness,
            performerIdentity: review.performerIdentity,
            overallScore: review.overallScore,
            iteration: review.candidateVersion,
            phase: "QUALITY REVIEW",
          });
        },
        onProviderRequestAudit: recordProviderAudit,
      });
      if (!isActiveRequest()) return;
      setSummary(result.summary);
      if (result.manualReviewRequired) {
        await refreshCandidateReview(sid, signal);
        setRunStartedAt(null);
        await fetchCheckpoints();
        return;
      }
      const completedView = await refreshCandidateReview(sid, signal);
      if (
        completedView.review.status !== "finalized" ||
        !completedView.review.final?.integrityVerified
      ) {
        throw new Error(
          "Rendering finished, but the final MP3 has not passed authoritative verification.",
        );
      }
      setRunStartedAt(null);
      await fetchCheckpoints();
    } catch (error: any) {
      if (error?.name === "AbortError" || signal.aborted) {
        if (isActiveRequest()) setStatus("idle");
        return;
      }
      if (!isActiveRequest()) return;
      logDetailedError("Automatic Specialist Workflow", error, {
        sessionId: sid,
      });
      setStatus("error");
      setErrorMessage(error?.message || "Automatic specialist workflow failed");
    } finally {
      if (isActiveRequest()) {
        disconnectSSE();
        metricsManager.setRenderProgress(null);
      }
    }
  };

  const approveAndFinalizeCandidate = async (
    candidateId: string,
    preferenceTags: MedleyPreferenceTag[],
  ) => {
    const sid = sessionIdRef.current;
    const currentView = manualReviewData;
    if (!sid || !currentView) return;
    setCandidateReviewBusy(true);
    setCandidateReviewError(null);
    try {
      const candidate = currentView.review.candidates.find(
        (item) => item.candidateId === candidateId,
      );
      if (!candidate) throw new Error("This draft is no longer registered");
      if (candidate.actions.includes("approve_candidate")) {
        const reviewResponse = await fetch("/api/session/human-review", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": `${sid}:human-approve:${candidateId}`,
          },
          body: JSON.stringify({
            sessionId: sid,
            expectedRevision: currentView.review.stateRevision,
            review: {
              candidateId,
              decision: "approved",
              notes: ["Chosen as the final draft in Candidate Review."],
              preferenceModelVersion: MEDLEY_PREFERENCE_MODEL_VERSION,
              preferenceTags,
              reviewedAt: new Date().toISOString(),
            },
          }),
        });
        const reviewData = await reviewResponse.json().catch(() => ({}));
        if (!reviewResponse.ok) {
          await refreshCandidateReview(sid).catch(() => {});
          throw new Error(reviewData.error || "Could not approve this draft");
        }
      } else if (!candidate.actions.includes("resume_finalization")) {
        throw new Error("This draft is not currently eligible for finalization");
      }
      const finalResponse = await fetch("/api/finalize-medley", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": `${sid}:human-finalize:${candidateId}`,
        },
        body: JSON.stringify({
          sessionId: sid,
          candidateId,
          summary: `Draft ${candidateId} was chosen in Candidate Review.`,
        }),
      });
      const finalData = await finalResponse.json().catch(() => ({}));
      if (!finalResponse.ok) {
        await refreshCandidateReview(sid).catch(() => {});
        throw new Error(finalData.error || "Final promotion did not complete");
      }
      const verified = await refreshCandidateReview(sid);
      if (verified.review.status !== "finalized" || !verified.review.final?.integrityVerified) {
        throw new Error("The final copy was created, but authoritative verification is incomplete");
      }
      setSummary(verified.review.message);
      await fetchCheckpoints();
    } catch (error: any) {
      setCandidateReviewError(error.message || "Could not finalize this draft");
    } finally {
      setCandidateReviewBusy(false);
    }
  };

  const rejectCandidatePreference = async (
    candidateId: string,
    preferenceTags: MedleyPreferenceTag[],
  ) => {
    const sid = sessionIdRef.current;
    const currentView = manualReviewData;
    if (!sid || !currentView) return;
    setCandidateReviewBusy(true);
    setCandidateReviewError(null);
    try {
      const candidate = currentView.review.candidates.find(
        (item) => item.candidateId === candidateId,
      );
      if (!candidate?.actions.includes("reject_candidate")) {
        throw new Error("This draft is not currently eligible for taste feedback");
      }
      const response = await fetch("/api/session/human-review", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": `${sid}:human-reject:${candidateId}`,
        },
        body: JSON.stringify({
          sessionId: sid,
          expectedRevision: currentView.review.stateRevision,
          review: {
            candidateId,
            decision: "changes_requested",
            notes: ["Explicitly marked as not my taste in Candidate Review."],
            preferenceModelVersion: MEDLEY_PREFERENCE_MODEL_VERSION,
            preferenceTags,
            reviewedAt: new Date().toISOString(),
          },
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        await refreshCandidateReview(sid).catch(() => {});
        throw new Error(data.error || "Could not save your taste feedback");
      }
      await refreshCandidateReview(sid);
    } catch (error: any) {
      setCandidateReviewError(
        error.message || "Could not save your taste feedback",
      );
    } finally {
      setCandidateReviewBusy(false);
    }
  };

  const runCandidateFollowUpAction = async (
    targetSessionId: string,
    action: AutomaticReviewFollowUpAction,
  ) => {
    setCandidateReviewBusy(true);
    setCandidateReviewError(null);
    try {
      let matchingRaw: any = null;
      const directCpResponse = await fetch(
        `/api/checkpoint/${encodeURIComponent(targetSessionId)}`,
      );
      if (directCpResponse.ok) {
        matchingRaw = await directCpResponse.json().catch(() => null);
      }
      if (!matchingRaw || matchingRaw?.schemaVersion !== 3) {
        const cpResponse = await fetch("/api/checkpoints");
        const cpPayload = await cpResponse.json().catch(() => null);
        const list = Array.isArray(cpPayload)
          ? cpPayload
          : Array.isArray(cpPayload?.checkpoints)
            ? cpPayload.checkpoints
            : [];
        matchingRaw = list.find(
          (item: any) =>
            item?.sessionId === targetSessionId && item?.schemaVersion === 3,
        );
      }
      const parsed = AutomaticWorkflowCheckpointSchema.safeParse(matchingRaw);
      if (!parsed.success) {
        throw new Error(
          "Could not load the saved checkpoint for this session to build another draft (it may have been cleared). Start a new session or use Reorder songs.",
        );
      }
      const checkpoint = parsed.data;
      const checkpointTrackIds =
        checkpoint.selectedTrackIds ??
        checkpoint.projectBrief?.recommendedOrderIds ??
        checkpoint.arrangementPlan?.orderedTrackIds ??
        [];
      const checkpointLibrary = library.filter((entry) =>
        checkpointTrackIds.includes(entry.id),
      );
      if (checkpointLibrary.length < 2) {
        throw new Error(
          "The original source tracks for this session are no longer all present in the library.",
        );
      }
      cancelRunGeneration(runGenerationRef, abortRef.current);
      activeRequestSequenceRef.current++;
      const generation = beginRunGeneration(runGenerationRef);
      const controller = generation.controller;
      const isActiveRun = () =>
        abortRef.current === controller &&
        isRunGenerationActive(runGenerationRef, generation);
      abortRef.current = controller;
      setStatus("running");
      setRunStartedAt(Date.now());
      setCurrentPhase(
        action.kind === "fix_transitions"
          ? "APPLYING BATCH TWEAKS"
          : action.kind === "fix_transition"
            ? "FIXING TRANSITION"
            : action.kind === "apply_producer_plan"
              ? "RENDERING AI PRODUCER DRAFT"
              : "BUILDING ALTERNATE DRAFT",
      );
      const design = await buildMedleyDesign(
        checkpointLibrary,
        controller.signal,
      );
      if (!isActiveRun()) {
        setStatus("idle");
        setRunStartedAt(null);
        return;
      }
      await runAutomaticWorkflow(
        checkpointLibrary,
        controller.signal,
        design,
        checkpoint,
        action,
      );
    } catch (error: any) {
      if (error?.name === "AbortError") {
        setStatus("idle");
        setRunStartedAt(null);
        return;
      }
      setCandidateReviewError(
        error?.message || "Could not generate an additional draft.",
      );
      setStatus("manual_review_required");
    } finally {
      setCandidateReviewBusy(false);
    }
  };

  const handleReorderSongsFromReview = async (
    targetSessionId: string,
    orderedTrackIds: string[],
    isFinalizedSession: boolean,
    canAddDraftInSession: boolean,
  ) => {
    if (orderedTrackIds.length < 2) return;
    if (!isFinalizedSession && canAddDraftInSession) {
      await runCandidateFollowUpAction(targetSessionId, {
        kind: "reorder_tracks",
        orderedTrackIds,
      });
      return;
    }
    // Session is already finalized or at its 3-draft limit: preserve the completed
    // session & Final MP3 untouched, and start a fresh mix locked to the new song order.
    setCandidateReviewBusy(true);
    setCandidateReviewError(null);
    try {
      const orderedLibrary = orderedTrackIds
        .map((id) => library.find((entry) => entry.id === id))
        .filter((entry): entry is LibraryFile => Boolean(entry));
      if (orderedLibrary.length < 2) {
        throw new Error(
          "The songs from this medley are no longer all present in your library.",
        );
      }
      cancelRunGeneration(runGenerationRef, abortRef.current);
      activeRequestSequenceRef.current++;
      const generation = beginRunGeneration(runGenerationRef);
      const controller = generation.controller;
      const isActiveRun = () =>
        abortRef.current === controller &&
        isRunGenerationActive(runGenerationRef, generation);
      abortRef.current = controller;
      setStatus("running");
      setRunStartedAt(Date.now());
      setCurrentPhase("RENDERING CUSTOM SONG ORDER");
      const design = await buildMedleyDesign(orderedLibrary, controller.signal);
      if (!isActiveRun()) {
        setStatus("idle");
        setRunStartedAt(null);
        return;
      }
      await runAutomaticWorkflow(
        orderedLibrary,
        controller.signal,
        design,
        null,
        { kind: "reorder_tracks", orderedTrackIds },
      );
    } catch (error: any) {
      if (error?.name === "AbortError") {
        setStatus("idle");
        setRunStartedAt(null);
        return;
      }
      setCandidateReviewError(
        error?.message || "Could not start a new medley with that song order.",
      );
      setStatus(isFinalizedSession ? "completed" : "manual_review_required");
    } finally {
      setCandidateReviewBusy(false);
    }
  };

  const handleApplyProducerPlanFromReview = async (
    targetSessionId: string,
    proposedPlan: any,
    diagnosis: string,
    isFinalizedSession: boolean,
    canAddDraftInSession: boolean,
  ) => {
    if (!proposedPlan || !Array.isArray(proposedPlan.orderedTrackIds)) return;
    if (!isFinalizedSession && canAddDraftInSession) {
      await runCandidateFollowUpAction(targetSessionId, {
        kind: "apply_producer_plan",
        plan: proposedPlan,
        diagnosis,
      });
      return;
    }
    // Session is already finalized or at its 3-draft limit: preserve every
    // existing draft and final MP3 untouched, and branch into a fresh session.
    setCandidateReviewBusy(true);
    setCandidateReviewError(null);
    try {
      const orderedLibrary = proposedPlan.orderedTrackIds
        .map((id: string) => library.find((entry) => entry.id === id))
        .filter((entry: LibraryFile | undefined): entry is LibraryFile =>
          Boolean(entry),
        );
      if (orderedLibrary.length < 2) {
        throw new Error(
          "The songs from this medley are no longer all present in your library.",
        );
      }
      cancelRunGeneration(runGenerationRef, abortRef.current);
      activeRequestSequenceRef.current++;
      const generation = beginRunGeneration(runGenerationRef);
      const controller = generation.controller;
      const isActiveRun = () =>
        abortRef.current === controller &&
        isRunGenerationActive(runGenerationRef, generation);
      abortRef.current = controller;
      setStatus("running");
      setRunStartedAt(Date.now());
      setCurrentPhase("RENDERING AI PRODUCER DRAFT");
      const design = await buildMedleyDesign(orderedLibrary, controller.signal);
      if (!isActiveRun()) {
        setStatus("idle");
        setRunStartedAt(null);
        return;
      }
      await runAutomaticWorkflow(
        orderedLibrary,
        controller.signal,
        design,
        null,
        {
          kind: "apply_producer_plan",
          plan: proposedPlan,
          diagnosis,
        },
      );
    } catch (error: any) {
      if (error?.name === "AbortError") {
        setStatus("idle");
        setRunStartedAt(null);
        return;
      }
      setCandidateReviewError(
        error?.message || "Could not render the AI Producer revision.",
      );
      setStatus(isFinalizedSession ? "completed" : "manual_review_required");
    } finally {
      setCandidateReviewBusy(false);
    }
  };

  const handleFixTransitionsFromReview = async (
    targetSessionId: string,
    tweaks: Array<{ transitionId: string; preset: CorrectionPreset }>,
    baseCandidateId: string,
    isFinalizedSession: boolean,
    canAddDraftInSession: boolean,
  ) => {
    if (!tweaks.length) return;
    if (!isFinalizedSession && canAddDraftInSession) {
      await runCandidateFollowUpAction(targetSessionId, {
        kind: "fix_transitions",
        tweaks,
        baseCandidateId,
      });
      return;
    }
    // Session is already finalized or at its 3-draft limit: preserve every
    // existing draft and final MP3 untouched in History, and start a fresh session.
    setCandidateReviewBusy(true);
    setCandidateReviewError(null);
    try {
      let matchingRaw: any = null;
      const directCpResponse = await fetch(
        `/api/checkpoint/${encodeURIComponent(targetSessionId)}`,
      );
      if (directCpResponse.ok) {
        matchingRaw = await directCpResponse.json().catch(() => null);
      }
      if (!matchingRaw || matchingRaw?.schemaVersion !== 3) {
        const cpResponse = await fetch("/api/checkpoints");
        const cpPayload = await cpResponse.json().catch(() => null);
        const list = Array.isArray(cpPayload)
          ? cpPayload
          : Array.isArray(cpPayload?.checkpoints)
            ? cpPayload.checkpoints
            : [];
        matchingRaw = list.find(
          (item: any) =>
            item?.sessionId === targetSessionId && item?.schemaVersion === 3,
        );
      }
      const parsed = AutomaticWorkflowCheckpointSchema.safeParse(matchingRaw);
      let trackIds: string[] = parsed.success
        ? parsed.data.arrangementPlan?.orderedTrackIds ??
          parsed.data.selectedTrackIds ??
          parsed.data.projectBrief?.recommendedOrderIds ??
          []
        : [];
      if (trackIds.length < 2 && manualReviewData?.review) {
        const baseCandidate =
          manualReviewData.review.candidates.find(
            (candidate) => candidate.candidateId === baseCandidateId,
          ) ?? manualReviewData.review.candidates[0];
        const seams =
          baseCandidate?.resolvedTransitions?.length
            ? baseCandidate.resolvedTransitions
            : baseCandidate?.journeyMap?.seams?.length
              ? baseCandidate.journeyMap.seams
              : baseCandidate?.transitionPreviews ?? [];
        const derived: string[] = [];
        for (const seam of seams) {
          if (!derived.includes(seam.fromTrackId)) derived.push(seam.fromTrackId);
          if (!derived.includes(seam.toTrackId)) derived.push(seam.toTrackId);
        }
        if (derived.length >= 2) {
          trackIds = derived;
        }
      }
      const orderedLibrary = trackIds
        .map((id) => library.find((entry) => entry.id === id))
        .filter((entry): entry is LibraryFile => Boolean(entry));
      if (orderedLibrary.length < 2) {
        throw new Error(
          "The songs from this medley are no longer all present in your library.",
        );
      }
      cancelRunGeneration(runGenerationRef, abortRef.current);
      activeRequestSequenceRef.current++;
      const generation = beginRunGeneration(runGenerationRef);
      const controller = generation.controller;
      const isActiveRun = () =>
        abortRef.current === controller &&
        isRunGenerationActive(runGenerationRef, generation);
      abortRef.current = controller;
      setStatus("running");
      setRunStartedAt(Date.now());
      setCurrentPhase("APPLYING BATCH TWEAKS");
      const design = await buildMedleyDesign(orderedLibrary, controller.signal);
      if (!isActiveRun()) {
        setStatus("idle");
        setRunStartedAt(null);
        return;
      }
      await runAutomaticWorkflow(
        orderedLibrary,
        controller.signal,
        design,
        null,
        {
          kind: "fix_transitions",
          tweaks,
          baseCandidateId,
        },
      );
    } catch (error: any) {
      if (error?.name === "AbortError") {
        setStatus("idle");
        setRunStartedAt(null);
        return;
      }
      setCandidateReviewError(
        error?.message || "Could not apply those transition tweaks in a new session.",
      );
      setStatus(isFinalizedSession ? "completed" : "manual_review_required");
    } finally {
      setCandidateReviewBusy(false);
    }
  };

  const resumeFromCheckpoint = async (rawCheckpoint: StoredCheckpoint) => {
    if (status !== "idle") return;
    if ((rawCheckpoint as AutomaticWorkflowCheckpoint).schemaVersion === 3) {
      const parsedCheckpoint =
        AutomaticWorkflowCheckpointSchema.safeParse(rawCheckpoint);
      if (!parsedCheckpoint.success) {
        setStatus("error");
        setErrorMessage(
          "This automatic checkpoint is invalid and cannot be resumed.",
        );
        return;
      }
      const checkpoint = parsedCheckpoint.data;
      const checkpointTrackIds =
        checkpoint.selectedTrackIds ??
        checkpoint.projectBrief?.recommendedOrderIds ??
        checkpoint.arrangementPlan?.orderedTrackIds ??
        [];
      const checkpointLibrary = library.filter((entry) =>
        checkpointTrackIds.includes(entry.id),
      );
      if (
        checkpointTrackIds.length < 2 ||
        checkpointLibrary.length !== new Set(checkpointTrackIds).size
      ) {
        setStatus("error");
        setErrorMessage(
          "This automatic checkpoint is not safely bound to all of its selected tracks. Start a new run or explicitly discard it.",
        );
        return;
      }
      const compatibilityResponse = await fetch(
        `/api/checkpoint/${encodeURIComponent(checkpoint.sessionId)}/compatibility`,
      );
      const compatibility = await compatibilityResponse.json().catch(() => ({}));
      if (!compatibilityResponse.ok || compatibility.compatible !== true) {
        setStatus("error");
        setErrorMessage(
          `This checkpoint cannot be resumed safely (${compatibility.reason || "compatibility unknown"}). Start a new run or explicitly discard the checkpoint.`,
        );
        return;
      }
      cancelRunGeneration(runGenerationRef, abortRef.current);
      activeRequestSequenceRef.current++;
      const generation = beginRunGeneration(runGenerationRef);
      const controller = generation.controller;
      const isActiveRun = () =>
        abortRef.current === controller &&
        isRunGenerationActive(runGenerationRef, generation);
      abortRef.current = controller;
      setStatus("running");
      setRunStartedAt(Date.now());
      setCurrentPhase(stageLabels[checkpoint.stage]);
      try {
        const design = await buildMedleyDesign(
          checkpointLibrary,
          controller.signal,
        );
        if (!isActiveRun()) {
          setStatus("idle");
          setRunStartedAt(null);
          return;
        }
        await runAutomaticWorkflow(
          checkpointLibrary,
          controller.signal,
          design,
          checkpoint,
        );
      } catch (error: any) {
        if (error?.name === "AbortError" || !isActiveRun()) {
          setStatus("idle");
          setRunStartedAt(null);
          return;
        }
        setStatus("error");
        setErrorMessage(
          error?.message || "Could not rebuild medley intelligence for resume",
        );
      }
      return;
    }
    const legacyCheckpoint = rawCheckpoint as CheckpointData;
    if (!validateCheckpoint(legacyCheckpoint)) {
      addLog(
        "❌ Checkpoint failed validation — data may be corrupt. Discarding.",
      );
      setStatus("idle");
      return;
    }
    const checkpoint = upgradeCheckpoint(legacyCheckpoint);
    const configCompatibility = classifyManualCheckpointConfiguration(
      checkpoint.manualConfigBinding,
      config,
    );
    if (!configCompatibility.compatible) {
      setStatus("error");
      setErrorMessage(
        configCompatibility.reason === "legacy-unbound"
          ? "This legacy manual checkpoint is not bound to a provider/model configuration. Start a new run or explicitly discard it."
          : "The saved manual checkpoint uses a different provider/model configuration. Restore that configuration, start a new run, or explicitly discard it.",
      );
      return;
    }
    cancelRunGeneration(runGenerationRef, abortRef.current);
    activeRequestSequenceRef.current++;
    const generation = beginRunGeneration(runGenerationRef);
    const controller = generation.controller;
    abortRef.current = controller;
    setStatus("running");
    setCurrentPhase(checkpoint.currentPhase || "");
    sessionManager.updateDesign(checkpoint.design ?? null);
    metricsManager.setIteration({ current: checkpoint.iterations, max: 50 });
    await runAutonomousLoop(
      library,
      controller.signal,
      checkpoint.design,
      checkpoint,
    );
  };

  const discardCheckpoint = async (targetSessionId: string) => {
    activeRequestSequenceRef.current++;
    cancelRunGeneration(runGenerationRef, abortRef.current);
    setCheckpoints((prev) =>
      prev.filter((cp) => cp.sessionId !== targetSessionId),
    );
    if (
      sessionIdRef.current === targetSessionId ||
      sessionId === targetSessionId ||
      manualReviewData?.review?.sessionId === targetSessionId
    ) {
      handleNewSession();
    }
    await Promise.allSettled([
      fetch(`/api/session/${encodeURIComponent(targetSessionId)}/discard`, {
        method: "DELETE",
      }),
      fetch(`/api/checkpoint/${encodeURIComponent(targetSessionId)}`, {
        method: "DELETE",
      }),
    ]);
    await fetchCheckpoints();
  };

  const discardAllCheckpoints = async () => {
    const ids = checkpoints.map((cp) => cp.sessionId).filter(Boolean);
    setCheckpoints([]);
    await Promise.allSettled(
      ids.flatMap((id) => [
        fetch(`/api/session/${encodeURIComponent(id)}/discard`, {
          method: "DELETE",
        }),
        fetch(`/api/checkpoint/${encodeURIComponent(id)}`, {
          method: "DELETE",
        }),
      ]),
    );
    await fetchCheckpoints();
  };

  const loadFromHistory = (entry: HistoryEntry) => {
    setSessionId(entry.id);
    sessionIdRef.current = entry.id;
    setSummary(entry.summary);
    metricsManager.setMetrics(entry.metrics ?? null);
    setManualReviewData(null);
    setLegacyHistoryFinalSessionId(null);
    void refreshCandidateReview(entry.id).catch(async () => {
      const audio = await fetch(`/api/audio/${encodeURIComponent(entry.id)}`, {
        headers: { Range: "bytes=0-0" },
      }).catch(() => null);
      if (audio?.ok) {
        setLegacyHistoryFinalSessionId(entry.id);
        setStatus("completed");
      } else {
        setErrorMessage("This history record exists, but its final MP3 is missing or unreadable.");
        setStatus("error");
      }
    });
    logStore.clear();
    setActiveTab("workshop");
  };

  const openReviewableFromHistory = (review: CandidateReviewProjection) => {
    setSessionId(review.sessionId);
    sessionIdRef.current = review.sessionId;
    setManualReviewData({
      success: true,
      state: {
        stateRevision: review.stateRevision,
        state: review.state,
      },
      manifest: null,
      review,
    });
    setCandidateReviewError(null);
    setStatus(
      review.status === "finalized" && review.final?.integrityVerified
        ? "completed"
        : "manual_review_required",
    );
    setActiveTab("workshop");
    void refreshCandidateReview(review.sessionId).catch((error) => {
      setCandidateReviewError(
        error?.message || "Could not refresh this preserved session.",
      );
    });
  };

  const preAnalyzeLibrary = async (
    lib: LibraryFile[],
    signal: AbortSignal,
    isActiveRun: () => boolean = () => !signal.aborted,
    analysisGeneration = 0,
  ): Promise<void> => {
    await runPreAnalysisPipeline({
      entries: lib,
      signal,
      isActiveRun,
      concurrency: 3,
      // The server owns the content/version cache decision. A field-presence
      // check here can reuse stale facts after source or analyzer changes.
      isAnalyzed: () => false,
      onStart: (total) => {
        metricsManager.setPreAnalysisProgress({ current: 0, total });
        setCurrentPhase("ANALYZE — Pre-analyzing Library");
        addLog(`🔬 Pre-analyzing ${total} track(s) before session starts...`);
      },
      analyzeEntry: async (entry) => {
        const isStopped = () => signal.aborted || !isActiveRun();
        if (isStopped()) return;
        addLog(`  📡 Analyzing: ${entry.originalName}`);

        try {
          const local = await getLocalAnalysis(
            {
              fileId: entry.id,
              saveToLibrary: true,
              analysisGeneration,
            },
            signal,
          );
          if (isStopped()) return;
          let analysisText = local.analysisText;

          if (
            config.modelMode === "manual" &&
            shouldUploadAudioForAnalysis(entry.originalName)
          ) {
            if (isStopped()) return;
            addLog(`  ☁️ Cloud audio upload allowed for ${entry.originalName}`);
            const audioRes = await fetch(`/api/audio-raw/${entry.id}`, {
              signal,
            });
            if (isStopped()) return;
            const audioBlob = await audioRes.blob();
            if (isStopped()) return;
            const cloudAnalysisText = await analyzeAudioWithProvider({
              config,
              file: new File([audioBlob], entry.originalName, {
                type: entry.mimeType,
              }),
              mimeType: entry.mimeType,
              displayName: entry.originalName,
              prompt:
                "Analyze this audio track and provide BPM if discernible, musical key, mood or genre, energy level from 1 to 10, and a concise 2 to 3 sentence structural summary.",
              signal,
            });
            if (isStopped()) return;
            analysisText = `${local.analysisText}\n\nOptional cloud audio analysis:\n${cloudAnalysisText}`;
          }

          if (analysisText) {
            if (isStopped()) return;
            if (
              config.modelMode === "manual" &&
              config.audioAnalysisMode !== "local"
            ) {
              await fetch("/api/library/analysis", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ fileId: entry.id, analysisText }),
                signal,
              });
            }
            if (isStopped()) return;
            addLog(`  ✅ Analyzed: ${entry.originalName}`);
          }
        } catch (e: any) {
          if (e.name === "AbortError" || isStopped()) return;
          addLog(
            `  ⚠️ Pre-analysis failed for ${entry.originalName}: ${e.message}`,
          );
        }
      },
      onProgress: (current, total) => {
        metricsManager.setPreAnalysisProgress({ current, total });
      },
      refreshLibrary: fetchLibrary,
      onClearProgress: () => metricsManager.setPreAnalysisProgress(null),
      onComplete: () => {
        setCurrentPhase("");
        addLog("✅ Pre-analysis complete. Handing off to Architect...");
      },
    });
  };

  const startMedley = async () => {
    const selectedLibrary = library.filter((file) => selectedTrackIds.includes(file.id));
    if (selectedLibrary.length < 2) return;
    setNewSessionReady(false);
    setManualReviewData(null);
    setCandidateReviewError(null);
    setLegacyHistoryFinalSessionId(null);
    const configurationError = getStartConfigurationError(config);
    if (configurationError) {
      setStatus("error");
      setErrorMessage(configurationError);
      return;
    }
    await runStartMedleyPipeline<LibraryFile, MedleyDesignPayload>({
      library: selectedLibrary,
      modelMode: config.modelMode,
      runGenerationCounter: runGenerationRef,
      getCurrentController: () => abortRef.current,
      setCurrentController: (controller) => {
        abortRef.current = controller;
      },
      invalidateCallbacks: () => {
        activeRequestSequenceRef.current++;
      },
      setStatus,
      setRunStartedAt,
      setErrorMessage,
      setCurrentPhase,
      clearPreAnalysisProgress: () =>
        metricsManager.setPreAnalysisProgress(null),
      addLog,
      checkHealth: async (signal) => {
        const res = await fetch("/api/health", { signal });
        return res.ok;
      },
      preAnalyzeLibrary,
      fetchFreshLibrary: async (signal) =>
        fetch("/api/library", { signal })
          .then((r) => r.json())
          .then((freshLibrary) => freshLibrary.filter((file: LibraryFile) => selectedTrackIds.includes(file.id)))
          .catch(() => selectedLibrary),
      buildDesign: async (freshLib, signal) => {
        const design = await buildMedleyDesign(freshLib, signal);
        addLog(
          `✅ Medley Intelligence ready: ${design.recommendedStrategies.length} strategies, ${design.transitionMatrixSummary.length} transition scores.`,
        );
        return design;
      },
      runAutomaticWorkflow,
      runManualWorkflow: (freshLib, signal, design) => {
        runAutonomousLoop(freshLib, signal, design);
      },
    });
  };

  const isIdle = status === "idle" || status === "error";
  const isUploading = status === "uploading";
  const isInputStage = isIdle || isUploading;
  const selectedLibrary = library.filter((file) => selectedTrackIds.includes(file.id));
  const canStart =
    selectedLibrary.length >= 2 &&
    hasProviderKey &&
    configLoaded &&
    engineStatus === "online";
  const activeUiProvider =
    config.modelMode === "automatic"
      ? config.provider === "cheaper-inference"
        ? "cheaper-inference"
        : "openrouter"
      : config.provider;
  const effectiveCurrentPhase =
    status === "running"
      ? sessionManager.currentPhase || metricsManager.metrics?.phase || null
      : metricsManager.metrics?.phase || sessionManager.currentPhase || null;
  const workflowPresentation = deriveWorkflowPresentation({
    status,
    review: manualReviewData?.review,
    selectedTrackCount: selectedLibrary.length,
    libraryTrackCount: library.length,
    configLoaded,
    hasProviderCredential: hasProviderKey,
    providerLabel:
      activeUiProvider === "cheaper-inference"
        ? "CheaperInference"
        : activeUiProvider === "gemini"
          ? "Gemini"
          : "OpenRouter",
    currentPhase: effectiveCurrentPhase,
    preAnalysisProgress: metricsManager.preAnalysisProgress,
    renderProgress: metricsManager.renderProgress,
    streamStatus,
    errorMessage,
    legacyFinalAvailable:
      Boolean(sessionId) && legacyHistoryFinalSessionId === sessionId,
  });
  const isCandidateReviewView =
    activeTab === "workshop" &&
    (status === "manual_review_required" || status === "completed") &&
    Boolean(manualReviewData?.review);
  const renderDiagnostics = (defaultOpen = false) => (
    <DiagnosticsDrawer
      status={status}
      currentPhase={effectiveCurrentPhase}
      iteration={metricsManager.iteration}
      activeModel={
        config.modelMode === "automatic"
          ? specialistModel
          : modelFallback.activeModel
      }
      activeRole={config.modelMode === "automatic" ? specialistRole : null}
      metrics={metricsManager.metrics}
      summary={summary}
      design={sessionManager.design}
      executionContext={metricsManager.executionContext}
      defaultOpen={defaultOpen}
    />
  );

  return (
    <div className="min-h-[100dvh] bg-[var(--surface-deep)] text-[var(--text-primary)] selection:bg-[var(--signal-creative)]/25 lg:h-[100dvh] overflow-y-auto overflow-x-hidden lg:overflow-hidden flex flex-col">
      <Header
        status={status}
        provider={activeUiProvider}
        currentModel={
          config.modelMode === "automatic"
            ? specialistModel
            : modelFallback.activeModel
        }
        currentRole={config.modelMode === "automatic" ? specialistRole : null}
        currentTask={
          activeTab === "history"
            ? "Browsing saved sessions"
            : workflowPresentation.title
        }
        tone={activeTab === "history" ? "neutral" : workflowPresentation.tone}
        allowModelSwitch={config.modelMode === "manual"}
        onConfigClick={() => setShowConfig(true)}
        onForceModelSwitch={() => forceModelSwitchRef.current?.()}
        onCancel={handleCancel}
        onNewSession={handleNewSession}
      />
      {showConfig && (
        <ConfigPanel
          config={config}
          library={library}
          selectedTrackIds={selectedTrackIds}
          onUpdate={setConfig}
          onClose={() => setShowConfig(false)}
        />
      )}

      {/* Top-level Workspace Views Tab bar */}
      <nav aria-label="Workspace views" className="shrink-0 border-b border-white/8 bg-[#0A0A0A] px-3 sm:px-6">
        <div
          role="tablist"
          aria-label="Workspace views"
          className="mx-auto flex max-w-[1600px] items-center gap-1 py-1.5"
        >
          {(["workshop", "history"] as const).map((tab) => (
            <button
              key={tab}
              id={`workspace-tab-${tab}`}
              type="button"
              role="tab"
              aria-selected={activeTab === tab}
              aria-controls={`workspace-panel-${tab}`}
              tabIndex={activeTab === tab ? 0 : -1}
              onClick={() => setActiveTab(tab)}
              onKeyDown={(event) => {
                if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
                event.preventDefault();
                const next = getAdjacentTab(activeTab, event.key as "ArrowLeft" | "ArrowRight" | "Home" | "End");
                setActiveTab(next);
                requestAnimationFrame(() => document.getElementById(`workspace-tab-${next}`)?.focus());
              }}
              className={`min-h-11 px-4 py-1 text-xs font-semibold rounded-lg transition-all ${
                activeTab === tab
                  ? "text-[var(--signal-creative)] bg-[var(--signal-creative)]/10 border border-[var(--signal-creative)]/20"
                  : "text-[var(--text-secondary)] hover:text-white border border-transparent"
              }`}
            >
              {tab === "workshop" ? "Session" : "History"}
            </button>
          ))}
        </div>
      </nav>

      {activeTab === "workshop" && (
        <WorkflowStageRail presentation={workflowPresentation} />
      )}
      {activeTab === "workshop" && workflowPresentation.connectionNotice && (
        <div
          role="status"
          aria-live="polite"
          className="border-b border-[var(--signal-creative)]/20 bg-[var(--signal-creative)]/8 px-4 py-2 text-center text-xs text-[var(--signal-creative)]"
        >
          {workflowPresentation.connectionNotice}
        </div>
      )}

      <main className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-visible lg:overflow-hidden">
        {!isCandidateReviewView && activeTab === "workshop" && (
          <LibrarySidebar
            library={library}
            selectedTrackIds={selectedTrackIds}
            status={status}
            provider={activeUiProvider}
            automaticStrategy={config.automaticStrategy}
            credentialConfigured={hasProviderKey}
            engineStatus={engineStatus}
            onOpenConfig={() => setShowConfig(true)}
            onRemove={removeFile}
            onReorder={reorderLibrary}
            onToggleSelected={(id) =>
              commitSelectedTrackIds(
                toggleSelectedTrackId(selectedTrackIdsRef.current, id),
              )
            }
            onSelectAll={() =>
              commitSelectedTrackIds(
                selectedTrackIdsRef.current.length === library.length
                  ? []
                  : library.map((file) => file.id),
              )
            }
            onRecover={recoverSavedTracks}
          />
        )}

        <section className="flex-1 min-w-0 min-h-[70vh] lg:min-h-0 flex flex-col bg-[var(--surface-deep)] overflow-hidden">
          {newSessionReady && activeTab === "workshop" && (
            <div
              role="status"
              aria-live="polite"
              data-testid="new-session-ready"
              className="shrink-0 border-b border-[var(--signal-verified)]/20 bg-[var(--signal-verified)]/[0.045] px-4 py-2.5 sm:px-5 flex items-center justify-between gap-3 animate-fade-in"
            >
              <div className="flex items-center gap-3 min-w-0">
                <CircleCheck
                  aria-hidden="true"
                  className="w-4 h-4 text-[var(--signal-verified)] shrink-0"
                />
                <div className="min-w-0">
                  <span className="text-xs font-semibold text-[var(--text-primary)]">
                    Fresh session ready
                  </span>
                  <span className="text-xs text-[var(--text-secondary)] ml-2">
                    Previous run state cleared. Your library and history are still available.
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setNewSessionReady(false)}
                aria-label="Dismiss fresh session notice"
                className="compact-control rounded-md px-2 py-1 text-xs text-[var(--text-secondary)] hover:text-white"
              >
                Dismiss
              </button>
            </div>
          )}

          <div
            id={`workspace-panel-${activeTab}`}
            role="tabpanel"
            aria-labelledby={`workspace-tab-${activeTab}`}
            className="flex-1 min-h-0 flex flex-col overflow-hidden"
          >
          {activeTab === "history" ? (
            <HistoryBrowser
              libraryFiles={library}
              onLoadSession={loadFromHistory}
              onOpenReviewable={openReviewableFromHistory}
            />
          ) : isInputStage ? (
            <SessionWorkspaceView
              workflowPresentation={workflowPresentation}
              library={library}
              selectedLibrary={selectedLibrary}
              config={config}
              onUpdateConfig={(partial) => {
                setConfig((prev) => {
                  const next = { ...prev, ...partial };
                  void fetch("/api/config/ui", {
                    method: "PUT",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      ...next,
                      geminiApiKey: "",
                      openrouterApiKey: "",
                      cheaperInferenceApiKey: "",
                    }),
                  }).catch(() => {});
                  return next;
                });
              }}
              canStart={canStart}
              engineStatus={engineStatus}
              hasProviderKey={hasProviderKey}
              isUploading={isUploading}
              uploadProgress={uploadProgress}
              handleFileDrop={handleFileDrop}
              fileInputRef={fileInputRef}
              uploadToLibrary={uploadToLibrary}
              status={status}
              errorMessage={errorMessage}
              startMedley={startMedley}
              setShowConfig={setShowConfig}
              handleNewSession={handleNewSession}
              renderDiagnostics={renderDiagnostics}
              checkpoints={checkpoints}
              resumeFromCheckpoint={resumeFromCheckpoint}
              discardCheckpoint={discardCheckpoint}
              discardAllCheckpoints={discardAllCheckpoints}
              stageLabels={stageLabels}
              maxCorrectionRetries={MAX_CORRECTION_RETRIES}
            />
          ) : status === "running" ? (
            <ProductionWorkspace
              presentation={workflowPresentation}
              preAnalysisProgress={metricsManager.preAnalysisProgress}
              renderProgress={metricsManager.renderProgress}
              runStartedAt={runStartedAt}
              onCancel={handleCancel}
              diagnostics={renderDiagnostics(false)}
            />
          ) : (status === "manual_review_required" || status === "completed") && manualReviewData?.review ? (
            <CandidateReviewPanel
              projection={manualReviewData.review}
              libraryFiles={library}
              busy={candidateReviewBusy}
              error={candidateReviewError}
              onRefresh={() => {
                setCandidateReviewBusy(true);
                void refreshCandidateReview(sessionIdRef.current)
                  .catch((error) => setCandidateReviewError(error.message || "Could not refresh candidate status"))
                  .finally(() => setCandidateReviewBusy(false));
              }}
              onDiscard={() =>
                void discardCheckpoint(manualReviewData.review.sessionId)
              }
              onApprove={(candidateId, tags) =>
                void approveAndFinalizeCandidate(candidateId, tags)
              }
              onReject={(candidateId, tags) =>
                void rejectCandidatePreference(candidateId, tags)
              }
              onGenerateAlternateDraft={() =>
                void runCandidateFollowUpAction(
                  manualReviewData.review.sessionId,
                  { kind: "generate_alternate" },
                )
              }
              onFixTransition={(transitionId, preset) =>
                void runCandidateFollowUpAction(
                  manualReviewData.review.sessionId,
                  { kind: "fix_transition", transitionId, preset },
                )
              }
              onFixTransitions={(tweaks, baseCandidateId) =>
                void handleFixTransitionsFromReview(
                  manualReviewData.review.sessionId,
                  tweaks,
                  baseCandidateId,
                  Boolean(manualReviewData.review.final?.integrityVerified),
                  manualReviewData.review.candidateCount <
                    manualReviewData.review.maximumCandidates,
                )
              }
              onReorderTracks={(orderedTrackIds) =>
                void handleReorderSongsFromReview(
                  manualReviewData.review.sessionId,
                  orderedTrackIds,
                  Boolean(manualReviewData.review.final?.integrityVerified),
                  manualReviewData.review.candidateCount <
                    manualReviewData.review.maximumCandidates,
                )
              }
              onApplyProducerPlan={(proposedPlan, diagnosis) =>
                void handleApplyProducerPlanFromReview(
                  manualReviewData.review.sessionId,
                  proposedPlan,
                  diagnosis,
                  Boolean(manualReviewData.review.final?.integrityVerified),
                  manualReviewData.review.candidateCount <
                    manualReviewData.review.maximumCandidates,
                )
              }
            />
          ) : (
            <div className="custom-scrollbar flex-1 overflow-y-auto p-4 sm:p-8">
              <div className="mx-auto max-w-4xl">
                {renderDiagnostics(true)}
              </div>
            </div>
          )}
          </div>
        </section>
      </main>

      {!isCandidateReviewView &&
        status === "completed" &&
        sessionId &&
        legacyHistoryFinalSessionId === sessionId && (
        <footer className="min-h-16 shrink-0 border-t border-white/8 bg-[var(--surface-base)] px-3 py-2 sm:px-6">
          <audio
            controls
            src={`/api/audio/${sessionId}`}
            className="w-full max-w-5xl h-10 mx-auto"
            style={{ filter: "invert(1) hue-rotate(180deg)", opacity: 0.8 }}
            aria-label="Play legacy medley output"
          />
        </footer>
      )}
    </div>
  );
}
