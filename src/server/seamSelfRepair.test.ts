import assert from "node:assert/strict";
import {
  runAutomaticSpecialistWorkflow,
  type AutomaticReviewFollowUpAction,
} from "../engine/specialistOrchestrator";
import type { MedleyConfig } from "../components/ConfigPanel";
import type { LibraryFile } from "../components/LibrarySidebar";
import type { MedleyDesignPayload } from "../engine/medleyIntelligence";
import type { ArrangementPlan, AutomaticWorkflowCheckpoint, RenderCandidate } from "../types/specialistWorkflow";

/**
 * End-to-end integration test of the v2 `seamSelfRepair: true` orchestrator
 * flow against realistic stateful mock endpoints:
 *  1. Initial previews render -> `preview-seam-review` flags T1 (loudness jump) & T2 (rough).
 *  2. Pass 1 fixes T1 + T2 in one batch with dependency-fingerprinted carry-forward:
 *     - T1 improves (Red -> Green) -> KEPT
 *     - T2 regresses (SQI drops) -> REVERTED selectively while keeping T1!
 *  3. Pass 2 retries T2 with next non-repeated preset -> T2 improves (Red -> Green) -> KEPT.
 *  4. Scratch full-mix probe renders (`/api/render-internal-probe`) -> actual
 *     post-render MP3 whole-mix + extracted seam review passes ALL gates ->
 *     `/api/promote-internal-probe` promotes directly to `candidate-001` (`verified_clean`, `ai_and_pcm`)
 *     consuming ONLY 1 draft slot!
 *  5. Follow-up `fix_transitions` batch tweak on Draft 1 reuses carried-forward unchanged
 *     seams and renders Draft 2 cleanly.
 */

const design: MedleyDesignPayload = {
  schemaVersion: "medley_design_v1",
  source: "local_medley_intelligence",
  userConstraints: {},
  tracks: [
    {
      trackId: "a",
      filename: "song-a.mp3",
      durationSec: 180,
      tempoEstimate: 120,
      tempoConfidence: 0.9,
      keyEstimate: "C major",
      keyConfidence: 0.85,
      averageEnergy: 0.65,
      peakEnergy: 0.9,
      brightnessProxy: 0.5,
      sonicDensityProxy: 0.5,
      dynamicRangeProxy: 0.5,
      confidence: 0.9,
      warnings: [],
    },
    {
      trackId: "b",
      filename: "song-b.mp3",
      durationSec: 180,
      tempoEstimate: 121,
      tempoConfidence: 0.9,
      keyEstimate: "G major",
      keyConfidence: 0.85,
      averageEnergy: 0.7,
      peakEnergy: 0.92,
      brightnessProxy: 0.5,
      sonicDensityProxy: 0.5,
      dynamicRangeProxy: 0.5,
      confidence: 0.9,
      warnings: [],
    },
    {
      trackId: "c",
      filename: "song-c.mp3",
      durationSec: 180,
      tempoEstimate: 122,
      tempoConfidence: 0.9,
      keyEstimate: "D major",
      keyConfidence: 0.85,
      averageEnergy: 0.72,
      peakEnergy: 0.94,
      brightnessProxy: 0.5,
      sonicDensityProxy: 0.5,
      dynamicRangeProxy: 0.5,
      confidence: 0.9,
      warnings: [],
    },
  ],
  sections: [
    {
      sectionId: "a-s1",
      trackId: "a",
      startSec: 0,
      endSec: 60,
      durationSec: 60,
      labels: ["transition_safe_zone"],
      confidence: 0.9,
      factsUsed: [],
      warnings: [],
    },
    {
      sectionId: "a-s2",
      trackId: "a",
      startSec: 60,
      endSec: 150,
      durationSec: 90,
      labels: ["transition_safe_zone"],
      confidence: 0.9,
      factsUsed: [],
      warnings: [],
    },
    {
      sectionId: "b-s1",
      trackId: "b",
      startSec: 15,
      endSec: 75,
      durationSec: 60,
      labels: ["transition_safe_zone"],
      confidence: 0.9,
      factsUsed: [],
      warnings: [],
    },
    {
      sectionId: "b-s2",
      trackId: "b",
      startSec: 80,
      endSec: 150,
      durationSec: 70,
      labels: ["transition_safe_zone"],
      confidence: 0.9,
      factsUsed: [],
      warnings: [],
    },
    {
      sectionId: "c-s1",
      trackId: "c",
      startSec: 20,
      endSec: 85,
      durationSec: 65,
      labels: ["transition_safe_zone"],
      confidence: 0.9,
      factsUsed: [],
      warnings: [],
    },
    {
      sectionId: "c-s2",
      trackId: "c",
      startSec: 85,
      endSec: 170,
      durationSec: 85,
      labels: ["transition_safe_zone"],
      confidence: 0.9,
      factsUsed: [],
      warnings: [],
    },
  ],
  localFacts: [],
  heuristicGuesses: [],
  sectionScores: [],
  transitionMatrixSummary: [
    {
      fromTrackId: "a",
      fromSectionId: "a-s2",
      toTrackId: "b",
      toSectionId: "b-s1",
      fromExitSec: 95,
      toEntrySec: 20,
      transitionType: "smooth_blend",
      score: 0.86,
      confidence: 0.9,
      scores: {
        smoothBlend: 0.9,
        hardCut: 0.2,
        energyLift: 0.4,
        energyDrop: 0.3,
        resetMoment: 0.2,
        buildTransition: 0.4,
        finaleLaunch: 0.2,
        surpriseContrast: 0.2,
        riskLevel: 0.1,
        energyContinuity: 0.85,
        energyContrast: 0.2,
        tempoCompatibility: 0.95,
        brightnessCompatibility: 0.8,
        sonicDensityCompatibility: 0.8,
        sectionBoundaryQuality: 0.85,
        exitStrength: 0.85,
        entryStrength: 0.85,
      },
      reason: "Fixture a->b",
      warnings: [],
    },
    {
      fromTrackId: "b",
      fromSectionId: "b-s2",
      toTrackId: "c",
      toSectionId: "c-s1",
      fromExitSec: 100,
      toEntrySec: 24,
      transitionType: "smooth_blend",
      score: 0.84,
      confidence: 0.9,
      scores: {
        smoothBlend: 0.88,
        hardCut: 0.2,
        energyLift: 0.4,
        energyDrop: 0.3,
        resetMoment: 0.2,
        buildTransition: 0.4,
        finaleLaunch: 0.2,
        surpriseContrast: 0.2,
        riskLevel: 0.1,
        energyContinuity: 0.85,
        energyContrast: 0.2,
        tempoCompatibility: 0.94,
        brightnessCompatibility: 0.8,
        sonicDensityCompatibility: 0.8,
        sectionBoundaryQuality: 0.85,
        exitStrength: 0.85,
        entryStrength: 0.85,
      },
      reason: "Fixture b->c",
      warnings: [],
    },
    {
      fromTrackId: "b",
      fromSectionId: "b-s2",
      toTrackId: "c",
      toSectionId: "c-s1",
      fromExitSec: 112,
      toEntrySec: 36,
      transitionType: "harmonic_blend",
      score: 0.82,
      confidence: 0.9,
      scores: {
        smoothBlend: 0.86,
        hardCut: 0.2,
        energyLift: 0.4,
        energyDrop: 0.3,
        resetMoment: 0.2,
        buildTransition: 0.4,
        finaleLaunch: 0.2,
        surpriseContrast: 0.2,
        riskLevel: 0.1,
        energyContinuity: 0.85,
        energyContrast: 0.2,
        tempoCompatibility: 0.95,
        brightnessCompatibility: 0.8,
        sonicDensityCompatibility: 0.8,
        sectionBoundaryQuality: 0.85,
        exitStrength: 0.85,
        entryStrength: 0.85,
      },
      reason: "Fixture b->c alt",
      warnings: [],
    },
  ],
  recommendedStrategies: [],
  recommendedGlobalIntros: [],
  recommendedGlobalFinales: [],
  warnings: [],
  aiRules: {
    mustUseProvidedTimestamps: true,
    mustDistinguishFactsFromGuesses: true,
    mustNotInventLyrics: true,
    mustNotInventKey: true,
    mustNotInventSongMeaning: true,
  },
} as unknown as MedleyDesignPayload;

const library: LibraryFile[] = [
  { id: "a", filename: "song-a.mp3", originalName: "song-a.mp3", size: 1024, mimeType: "audio/mpeg", duration: 180, path: "a.mp3" } as LibraryFile,
  { id: "b", filename: "song-b.mp3", originalName: "song-b.mp3", size: 1024, mimeType: "audio/mpeg", duration: 180, path: "b.mp3" } as LibraryFile,
  { id: "c", filename: "song-c.mp3", originalName: "song-c.mp3", size: 1024, mimeType: "audio/mpeg", duration: 180, path: "c.mp3" } as LibraryFile,
];

const config = {
  provider: "openrouter",
  openRouterApiKey: "sk-test",
  model: "google/gemini-3.1-pro-preview",
  targetDuration: 4,
  transitionStyle: "smooth_blend",
  workflowMode: "automatic",
  automaticStrategy: "all-selected",
} as unknown as MedleyConfig;

const originalFetch = globalThis.fetch;
const originalWindow = (globalThis as any).window;
(globalThis as any).window = {
  location: { origin: "http://127.0.0.1:3000" },
  setTimeout: globalThis.setTimeout.bind(globalThis),
  clearTimeout: globalThis.clearTimeout.bind(globalThis),
};

try {
  let activePlan: ArrangementPlan | null = null;
  let lastExecVer = 1;
  const execRecords = new Map<number, Map<string, { fp?: string; transition: any }>>();
  let previewReviewCalls = 0;
  let internalProbeRenders = 0;
  let promoteCalls = 0;
  let applyTransitionCalls = 0;
  let carryForwardHitCount = 0;
  let promotedCandidate: RenderCandidate | null = null;
  let lastSavedCheckpoint: AutomaticWorkflowCheckpoint | null = null;
  const stagesSeen: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const body = init?.body ? JSON.parse(String(init.body)) : {};

    const json = (payload: unknown, status = 200) =>
      new Response(JSON.stringify(payload), {
        status,
        headers: { "Content-Type": "application/json" },
      });

    if (url.endsWith("/api/session/project-brief")) {
      return json({ success: true });
    }

    if (
      url.includes("openrouter.ai") ||
      url.includes("/api/openrouter/chat") ||
      url.includes("/api/provider/")
    ) {
      // Return first validated arrangement option
      const msgText = JSON.stringify(body);
      const optionMatch = msgText.match(/"optionId"\s*:\s*"([^"]+)"/);
      // Extract the first supplied plan directly from stageData
      const parsedPrompt = (() => {
        const userMsg = (body.messages ?? []).find((m: any) => m.role === "user");
        return userMsg ? JSON.parse(userMsg.content) : null;
      })();
      const firstOption =
        parsedPrompt?.validatedArrangementOptions?.[0]?.plan ??
        parsedPrompt?.stageData?.validatedArrangementOptions?.[0]?.plan;
      assert.ok(firstOption, `Expected validatedArrangementOptions in arrangement prompt (${optionMatch?.[1] ?? ""})`);
      return json({
        choices: [
          {
            message: {
              role: "assistant",
              tool_calls: [
                {
                  id: "call-1",
                  type: "function",
                  function: {
                    name: "set_design_plan",
                    arguments: JSON.stringify(firstOption),
                  },
                },
              ],
            },
          },
        ],
      });
    }

    if (url.endsWith("/api/session/design-plan")) {
      activePlan = body.plan;
      const fromExec = Number(body.carryForwardFromExecutionVersion || 0);
      const toExec = Number(body.targetExecutionVersion || 0);
      const fps: Record<string, string> = body.dependencyFingerprints ?? {};
      const carriedForwardIds: string[] = [];
      const dirtyTransitionIds: string[] = [];

      if (fromExec > 0 && toExec > 0 && execRecords.has(fromExec)) {
        const prevMap = execRecords.get(fromExec)!;
        const nextMap = new Map<string, { fp?: string; transition: any }>();
        for (const t of activePlan!.transitions) {
          const prev = prevMap.get(t.transitionId);
          if (prev && prev.fp && fps[t.transitionId] && prev.fp === fps[t.transitionId]) {
            nextMap.set(t.transitionId, prev);
            carriedForwardIds.push(t.transitionId);
            carryForwardHitCount += 1;
          } else {
            dirtyTransitionIds.push(t.transitionId);
          }
        }
        execRecords.set(toExec, nextMap);
      } else {
        for (const t of activePlan!.transitions) {
          dirtyTransitionIds.push(t.transitionId);
        }
      }
      return json({
        success: true,
        plan: activePlan,
        carriedForwardIds,
        dirtyTransitionIds,
      });
    }

    if (url.endsWith("/api/apply-transition")) {
      applyTransitionCalls += 1;
      const ev = Number(body.executionVersion || 1);
      lastExecVer = Math.max(lastExecVer, ev);
      if (!execRecords.has(ev)) execRecords.set(ev, new Map());
      const planT = activePlan!.transitions.find((t) => t.transitionId === body.transitionId)!;
      execRecords.get(ev)!.set(body.transitionId, {
        fp: body.dependencyFingerprint,
        transition: planT,
      });
      return json({
        success: true,
        actualFromExitSec: planT.fromExitSec,
        actualToEntrySec: planT.toEntrySec,
        outputPath: `/tmp/transition-exec-${String(ev).padStart(3, "0")}-${body.transitionId}.mp3`,
      });
    }

    if (url.endsWith("/api/session/preview-seam-review")) {
      previewReviewCalls += 1;
      const requested: string[] = Array.isArray(body.transitionIds)
        ? body.transitionIds
        : activePlan!.transitions.map((t) => t.transitionId);
      const seamScores = requested.map((tid, idx) => {
        const t = activePlan!.transitions.find((tr) => tr.transitionId === tid)!;
        // T1 starts with Loudness Jump 82%, fixed cleanly once level_match_seam is applied
        if (tid === activePlan!.transitions[0].transitionId) {
          const hasLevelMatch = /level_match_seam/i.test(t.notes || "");
          return {
            transitionId: tid,
            transitionNumber: 1,
            smoothnessPercent: hasLevelMatch ? 84 : 52,
            deadAirProb: 0.05,
            loudnessJumpProb: hasLevelMatch ? 0.12 : 0.82,
            vocalClashProb: 0.05,
            rhythmClashProb: 0.05,
            chosenPreset: hasLevelMatch ? null : "level_match_seam",
            chosenPresetConfidence: 0.9,
          };
        }
        // T2 starts Rough (38%); ghost_room REGRESSES it (30%), longer_crossfade FIXES it (80%)
        const isGhost = t.style === "ghost_room";
        const isLonger = t.duration > 4.05;
        return {
          transitionId: tid,
          transitionNumber: idx + 1,
          smoothnessPercent: isLonger ? 80 : isGhost ? 30 : 38,
          deadAirProb: 0.05,
          loudnessJumpProb: 0.08,
          vocalClashProb: 0.05,
          rhythmClashProb: 0.08,
          chosenPreset: isLonger ? null : "longer_crossfade",
          chosenPresetConfidence: 0.85,
        };
      });
      return json({
        aiAvailable: true,
        seamScores,
        diagnostics: { provider: "gemini-decisions", seamScores },
      });
    }

    if (url.endsWith("/api/session/execution-report")) {
      return json({ success: true });
    }

    if (url.endsWith("/api/render-internal-probe")) {
      internalProbeRenders += 1;
      const probeId = `probe-v${body.executionVersion}`;
      return json({
        success: true,
        probeId,
        technicallyValid: true,
        blockingIssues: [],
        warnings: [],
        durationSec: 238,
        quality: { integratedLUFS: -14, loudnessRange: 7, truePeak: -1.3 },
        deadAirZones: [],
        postRenderSeamPcmById: Object.fromEntries(
          activePlan!.transitions.map((t) => [
            t.transitionId,
            { loudnessJumpDb: 1.4, silenceRatio: 0, longestSilenceSec: 0, clippingRatio: 0 },
          ]),
        ),
        planHash: "a".repeat(64),
        resolvedTransitions: activePlan!.transitions.map((t) => ({
          ...t,
          actualFromExitSec: t.fromExitSec,
          actualToEntrySec: t.toEntrySec,
          durationUsed: t.duration,
          outputPath: `/tmp/${t.transitionId}.mp3`,
          executionVersion: body.executionVersion,
        })),
      });
    }

    if (url.endsWith("/api/session/audio-review")) {
      const seamScores = activePlan!.transitions.map((t, idx) => ({
        transitionId: t.transitionId,
        transitionNumber: idx + 1,
        smoothnessPercent: 84,
        deadAirProb: 0.04,
        loudnessJumpProb: 0.08,
        vocalClashProb: 0.04,
        rhythmClashProb: 0.05,
        chosenPreset: null,
        chosenPresetConfidence: 0.92,
      }));
      return json({
        model: "gemini-decision-1",
        review: {
          schemaVersion: 1,
          reviewSource: "gemini_decisions_audio",
          reviewModel: "gemini-decision-1",
          candidateId: body.probeId ?? body.candidateId ?? "candidate-001",
          candidateVersion: promotedCandidate ? 2 : 1,
          arrangementVersion: activePlan!.arrangementVersion,
          approved: true,
          emotionalArc: 84,
          transitionSmoothness: 84,
          performerIdentity: 82,
          overallScore: 84,
          blockingIssues: [],
          corrections: [],
          warnings: [],
          seamScores,
          readyToApproveProb: 0.88,
          worstSeamSmoothness: 84,
          reviewedAt: new Date().toISOString(),
        },
        diagnostics: { provider: "gemini-decisions", seamScores },
      });
    }

    if (url.endsWith("/api/promote-internal-probe")) {
      promoteCalls += 1;
      assert.equal(body.qualityOutcome, "verified_clean");
      assert.equal(body.verificationCoverage, "ai_and_pcm");
      assert.equal(body.autoRepairSummary.repairedCount, 2);
      assert.equal(body.autoRepairSummary.unresolvedSeams.length, 0);
      assert.equal(body.autoRepairSummary.postRenderVerified, true);
      promotedCandidate = {
        candidateId: "candidate-001",
        candidateVersion: 1,
        parentCandidateId: null,
        arrangementVersion: activePlan!.arrangementVersion,
        executionVersion: lastExecVer,
        planHash: "a".repeat(64),
        resolvedTransitions: activePlan!.transitions.map((t) => ({
          ...t,
          actualFromExitSec: t.fromExitSec,
          actualToEntrySec: t.toEntrySec,
          durationUsed: t.duration,
          outputPath: `/tmp/${t.transitionId}.mp3`,
          executionVersion: lastExecVer,
        })),
        outputPath: "/tmp/candidate-001.mp3",
        debugPaths: [],
        previewPaths: [],
        sizeBytes: 1024 * 1024,
        sha256: "b".repeat(64),
        durationSec: 238,
        technicallyValid: true,
        metrics: { overallScore: 84, transitionSmoothness: 84, emotionalArc: 84, performerIdentity: 82 },
        reviewStatus: "approved",
        warnings: [],
        qualityOutcome: body.qualityOutcome,
        verificationCoverage: body.verificationCoverage,
        autoRepairSummary: body.autoRepairSummary,
        createdAt: new Date().toISOString(),
      };
      return json({
        success: true,
        candidate: promotedCandidate,
        manifest: { candidates: [promotedCandidate] },
      });
    }

    if (url.endsWith("/api/session/manual-review-required")) {
      return json({ success: true });
    }

    if (url.endsWith("/api/session/prepare-comparison-option")) {
      return json({ success: true });
    }

    if (url.endsWith("/api/session/quality-review")) {
      return json({ success: true });
    }

    if (url.includes("/api/session/") && url.endsWith("/state")) {
      return json({
        state: {
          activeArrangementVersion: activePlan?.arrangementVersion ?? 1,
          activeExecutionGeneration: lastExecVer,
          idempotencyRecords: [],
        },
        manifest: { candidates: promotedCandidate ? [promotedCandidate] : [] },
      });
    }

    if (url.endsWith("/api/render-review-candidate")) {
      return json({
        success: true,
        candidate: {
          ...promotedCandidate!,
          candidateId: "candidate-002",
          candidateVersion: 2,
          parentCandidateId: "candidate-001",
          arrangementVersion: body.arrangementVersion,
          executionVersion: body.executionVersion,
          planHash: "c".repeat(64),
        },
        quality: { integratedLUFS: -14, loudnessRange: 7, truePeak: -1.3 },
      });
    }

    throw new Error(`Unexpected fetch in seamSelfRepair.test.ts: ${url}`);
  }) as typeof fetch;

  // --- Phase 1: Initial run with seamSelfRepair: true ---
  const controller = new AbortController();
  const res1 = await runAutomaticSpecialistWorkflow({
    sessionId: "self-repair-e2e",
    config,
    library,
    design,
    signal: controller.signal,
    requestSequence: 1,
    seamSelfRepair: true,
    onLog: () => {},
    onStage: (stage) => stagesSeen.push(stage),
    onCheckpoint: (cp) => {
      lastSavedCheckpoint = cp;
    },
    onMetrics: () => {},
  });

  assert.equal(res1.manualReviewRequired, true);
  assert.equal(internalProbeRenders, 1, "Should render full medley ONLY ONCE on happy path");
  assert.equal(promoteCalls, 1, "Should atomically promote the single verified scratch probe to Draft 1");
  assert.ok(previewReviewCalls >= 3, `Expected initial + Pass 1 + Pass 2 preview reviews, got ${previewReviewCalls}`);
  assert.ok(stagesSeen.includes("seam_repair"), "Should emit seam_repair stage during polishing");
  assert.ok(carryForwardHitCount > 0, "Should reuse unchanged seam previews via dependency fingerprints");
  assert.equal(promotedCandidate?.candidateVersion, 1, "Auto-repairs must consume 0 extra draft slots");
  assert.equal(promotedCandidate?.qualityOutcome, "verified_clean");
  assert.equal(promotedCandidate?.verificationCoverage, "ai_and_pcm");
  assert.ok(
    /level_match_seam/i.test(activePlan!.transitions[0].notes),
    "T1 level_match_seam fix from Pass 1 must be KEPT despite T2 rolling back",
  );
  assert.ok(
    activePlan!.transitions[1].duration > 4.05,
    "T2 must escalate past regressed ghost_room to longer_crossfade in Pass 2",
  );

  // --- Phase 2: Manual batch follow-up `fix_transitions` on Draft 1 -> Draft 2 ---
  const applyBeforeFollowUp = applyTransitionCalls;
  const carryBeforeFollowUp = carryForwardHitCount;
  const action: AutomaticReviewFollowUpAction = {
    kind: "fix_transitions",
    baseCandidateId: "candidate-001",
    tweaks: [
      { transitionId: activePlan!.transitions[0].transitionId, preset: "harmonic_blend" },
    ],
  };
  const res2 = await runAutomaticSpecialistWorkflow({
    sessionId: "self-repair-e2e",
    config,
    library,
    design,
    signal: controller.signal,
    requestSequence: 2,
    resume: lastSavedCheckpoint,
    requestedAction: action,
    seamSelfRepair: true,
    onLog: () => {},
    onStage: () => {},
    onCheckpoint: () => {},
    onMetrics: () => {},
  });

  assert.equal(res2.manualReviewRequired, true);
  assert.equal(
    applyTransitionCalls - applyBeforeFollowUp,
    1,
    "Follow-up tweak on T1 only should re-render ONLY 1 seam (not unchanged T2)",
  );
  assert.ok(
    carryForwardHitCount > carryBeforeFollowUp,
    "Follow-up batch tweak should carry forward unchanged T2 preview",
  );

  console.log("seamSelfRepair end-to-end integration tests passed");
} finally {
  globalThis.fetch = originalFetch;
  (globalThis as any).window = originalWindow;
}
