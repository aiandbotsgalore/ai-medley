import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ffmpegPath from "ffmpeg-static";
import { DEFAULT_CONFIG } from "../components/ConfigPanel";
import { SERVER_MANAGED_API_KEY } from "../constants/provider";
import {
  runAutomaticSpecialistWorkflow,
  type AutomaticWorkflowCheckpoint,
} from "../engine/specialistOrchestrator";
import { AutomaticWorkflowCheckpointSchema } from "../types/specialistWorkflow";

const workspace = process.cwd();
const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ai-medley-followup-e2e-"));
const port = 39_500 + Math.floor(Math.random() * 400);
const baseUrl = `http://127.0.0.1:${port}`;
let serverOutput = "";
let serverProc: ChildProcess | null = null;

function createToneWav(filename: string, frequency: number, durationSec = 45) {
  assert.ok(ffmpegPath, "ffmpeg-static path is unavailable");
  const output = path.join(dataRoot, filename);
  execFileSync(
    ffmpegPath,
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      `sine=frequency=${frequency}:duration=${durationSec}`,
      "-c:a",
      "pcm_s16le",
      output,
    ],
    { stdio: "pipe" },
  );
  return output;
}

async function startIsolatedServer() {
  serverOutput = "";
  const proc = spawn(
    process.execPath,
    [path.join(workspace, "node_modules", "tsx", "dist", "cli.mjs"), "server.ts"],
    {
      cwd: workspace,
      env: {
        ...process.env,
        AI_MEDLEY_DATA_ROOT: dataRoot,
        NODE_ENV: "test",
        PORT: String(port),
        GEMINI_API_KEY: "",
      },
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  proc.stdout?.on("data", (chunk) => (serverOutput += String(chunk)));
  proc.stderr?.on("data", (chunk) => (serverOutput += String(chunk)));
  serverProc = proc;

  for (let attempt = 0; attempt < 120; attempt++) {
    if (proc.exitCode !== null) {
      throw new Error(`Isolated server exited (${proc.exitCode}):\n${serverOutput}`);
    }
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return proc;
    } catch {
      // Wait for boot
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Isolated server failed to become healthy:\n${serverOutput}`);
}

async function stopIsolatedServer() {
  if (!serverProc) return;
  const proc = serverProc;
  serverProc = null;
  proc.kill();
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, 3000);
    proc.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

const realFetch = globalThis.fetch.bind(globalThis);
const originalWindow = (globalThis as any).window;
(globalThis as any).window = {
  setTimeout: globalThis.setTimeout.bind(globalThis),
  clearTimeout: globalThis.clearTimeout.bind(globalThis),
  location: { origin: baseUrl },
};

function installWorkflowFetchBridge() {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;

    // Mock only the external LLM arrangement & audio-review scoring calls;
    // EVERY local Express route (checkpoints, design-authority, project-brief,
    // prepare-comparison-option, design-plan, apply-transition, execution-report,
    // render-review-candidate, quality-review, manual-review-required, state)
    // hits the REAL running Express server & REAL FFmpeg!
    if (rawUrl.startsWith("/api/provider/")) {
      const body = JSON.parse(String(init?.body || "{}"));
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const userMsg = [...messages].reverse().find((m: any) => m.role === "user");
      const promptText = String(userMsg?.content || "");
      const jsonMatch = promptText.match(/\{[\s\S]*\}/);
      const stagePayload = jsonMatch ? JSON.parse(jsonMatch[0]) : {};
      const firstOption = stagePayload?.validatedArrangementOptions?.[0]?.plan;
      assert.ok(firstOption, "Provider stage payload must include validatedArrangementOptions[0].plan");
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                tool_calls: [
                  {
                    id: "call_live_e2e_1",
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
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (rawUrl === "/api/session/audio-review") {
      const body = JSON.parse(String(init?.body || "{}"));
      return new Response(
        JSON.stringify({
          success: true,
          review: {
            schemaVersion: 1,
            reviewSource: "gemini_decisions_audio",
            candidateId: body.candidateId,
            candidateVersion: body.candidateVersion,
            arrangementVersion: body.arrangementVersion,
            approved: false,
            emotionalArc: 78,
            transitionSmoothness: 62,
            performerIdentity: 80,
            overallScore: 72,
            blockingIssues: [],
            warnings: ["Mock review for isolated server E2E test."],
            corrections: [],
            reviewedAt: new Date().toISOString(),
          },
          audioTokenCount: 1200,
          model: "gemini-decision-1",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    const resolvedUrl = rawUrl.startsWith("/") ? `${baseUrl}${rawUrl}` : rawUrl;
    return realFetch(resolvedUrl, init);
  }) as typeof fetch;
}

try {
  await startIsolatedServer();
  installWorkflowFetchBridge();

  // 1. Upload 5 tracks, but select only 3 for this session (2 unselected tracks stay in library!)
  const tones = [
    createToneWav("song-1.wav", 440, 45),
    createToneWav("song-2.wav", 523, 45),
    createToneWav("song-3.wav", 659, 45),
    createToneWav("unselected-4.wav", 330, 45),
    createToneWav("unselected-5.wav", 392, 45),
  ];
  for (const tonePath of tones) {
    const form = new FormData();
    form.append("files", new Blob([fs.readFileSync(tonePath)], { type: "audio/wav" }), path.basename(tonePath));
    const uploadRes = await realFetch(`${baseUrl}/api/library`, { method: "POST", body: form });
    assert.equal(uploadRes.ok, true, `Upload failed for ${tonePath}: ${await uploadRes.text()}`);
  }

  const libRes = await realFetch(`${baseUrl}/api/library`);
  const fullLibrary = (await libRes.json()) as any[];
  assert.equal(fullLibrary.length, 5, "All 5 tracks must exist in library");

  // Analyze all 5 tracks locally
  for (const track of fullLibrary) {
    const analyzeRes = await realFetch(`${baseUrl}/api/audio-analysis/local`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fileId: track.id,
        saveToLibrary: true,
        analysisGeneration: "followup-e2e",
      }),
    });
    assert.equal(analyzeRes.ok, true, `Local analysis failed for ${track.id}: ${await analyzeRes.text()}`);
  }

  const analyzedLibrary = (await (await realFetch(`${baseUrl}/api/library`)).json()) as any[];
  const selectedLibrary = analyzedLibrary.slice(0, 3);
  const selectedTrackIds = selectedLibrary.map((t) => t.id);

  // 2. Create real Automatic session (3 selected out of 5 library tracks)
  const sessionId = "followup1";
  const designRes = await realFetch(`${baseUrl}/api/medley-intelligence/design`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": `${sessionId}:session-creation`,
    },
    body: JSON.stringify({
      sessionId,
      trackIds: selectedTrackIds,
      userConstraints: {
        style: "smooth-transitions",
        targetDurationMinutes: 1.5,
        crossfadeDurationSeconds: 5,
      },
    }),
  });
  const designPayload = (await designRes.json()) as any;
  assert.equal(designRes.ok, true, `Design creation failed: ${JSON.stringify(designPayload)}`);
  const initialDesign = designPayload.design;

  // 3. Run Draft 1 via real runAutomaticSpecialistWorkflow (persisting checkpoints to real server!)
  const persistCheckpoint = async (cp: AutomaticWorkflowCheckpoint) => {
    const res = await realFetch(`${baseUrl}/api/checkpoint`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(cp),
    });
    assert.equal(res.ok, true, `POST /api/checkpoint failed: ${await res.text()}`);
  };

  const run1 = await runAutomaticSpecialistWorkflow({
    sessionId,
    config: {
      ...DEFAULT_CONFIG,
      style: "smooth-transitions",
      crossfadeDuration: 5,
      targetDuration: 1.5,
      provider: "openrouter",
      openrouterApiKey: SERVER_MANAGED_API_KEY,
    },
    library: selectedLibrary,
    design: initialDesign,
    signal: new AbortController().signal,
    requestSequence: 1,
    onLog: () => {},
    onStage: () => {},
    onMetrics: () => {},
    onCheckpoint: persistCheckpoint,
  });
  assert.equal(run1.manualReviewRequired, true, "Initial run must pause for manual Candidate Review");

  // Verify Draft 1 exists and check GET /api/checkpoint/:sessionId + GET /api/checkpoints
  const cpDirectRes = await realFetch(`${baseUrl}/api/checkpoint/${sessionId}`);
  assert.equal(cpDirectRes.ok, true, "GET /api/checkpoint/:sessionId must return 200");
  const savedCheckpoint = (await cpDirectRes.json()) as AutomaticWorkflowCheckpoint;
  assert.equal(savedCheckpoint.stage, "manual_review_required");
  assert.ok(savedCheckpoint.currentCandidate, "Saved checkpoint must hold currentCandidate");
  assert.ok(savedCheckpoint.arrangementPlan, "Saved checkpoint must hold arrangementPlan");

  const cpListPayload = await (await realFetch(`${baseUrl}/api/checkpoints`)).json();
  assert.equal(Array.isArray(cpListPayload), true, "GET /api/checkpoints returns a raw array");

  const baselineCount = savedCheckpoint.currentCandidate!.candidateVersion;

  // Reproduce wsfm9dca's EXACT on-disk failure state after an earlier failed Draft 2:
  // - checkpoint stage === "review_candidate", currentCandidate === null
  // - checkpoint arrangementPlan at arrangementVersion 2 with mutated fromExitSec + [preset:trim_dead_air]
  // - session-state.json in "recoverable_error" with activeArrangementVersion: 2 and an
  //   already-committed idempotency record for `${sessionId}:arrangement:2`
  const corruptedCheckpoint = structuredClone(savedCheckpoint);
  corruptedCheckpoint.stage = "review_candidate";
  corruptedCheckpoint.currentCandidate = null;
  corruptedCheckpoint.arrangementPlan!.arrangementVersion = 2;
  corruptedCheckpoint.arrangementPlan!.transitions[1].fromExitSec = Math.max(
    5,
    corruptedCheckpoint.arrangementPlan!.transitions[1].fromExitSec - 12,
  );
  corruptedCheckpoint.arrangementPlan!.transitions[1].notes =
    `${corruptedCheckpoint.arrangementPlan!.transitions[1].notes} [preset:trim_dead_air]`.trim();
  await persistCheckpoint(corruptedCheckpoint);

  const sessionStatePath = path.join(dataRoot, "workdir", sessionId, "session-state.json");
  const diskState = JSON.parse(fs.readFileSync(sessionStatePath, "utf8"));
  diskState.state = "recoverable_error";
  diskState.activeArrangementVersion = 2;
  diskState.currentCandidateId = null;
  diskState.idempotencyRecords = [
    ...(Array.isArray(diskState.idempotencyRecords) ? diskState.idempotencyRecords : []),
    {
      operation: "arrangement_submission",
      key: `${sessionId}:arrangement:2`,
      requestHash: "a".repeat(64),
      responseHash: "b".repeat(64),
      response: { success: true },
      completedAt: new Date().toISOString(),
    },
  ];
  fs.writeFileSync(sessionStatePath, JSON.stringify(diskState, null, 2));

  // 4. KILL AND RESTART THE REAL SERVER (wipes 100% of in-memory sessions!)
  await stopIsolatedServer();
  await startIsolatedServer();

  // 5. Execute the EXACT Fix T2 & Render Draft 2 flow against the restarted server!
  const reloadedCpRaw = await (await realFetch(`${baseUrl}/api/checkpoint/${sessionId}`)).json();
  const parsedCp = AutomaticWorkflowCheckpointSchema.safeParse(reloadedCpRaw);
  assert.equal(parsedCp.success, true, "Reloaded checkpoint must parse cleanly");

  const authorityRes = await realFetch(`${baseUrl}/api/session/${sessionId}/design-authority`);
  const authorityData = (await authorityRes.json()) as any;
  assert.equal(authorityRes.ok, true, `design-authority after restart failed: ${JSON.stringify(authorityData)}`);

  const t2Id = parsedCp.data.arrangementPlan!.transitions[1].transitionId;

  // Simulate an interrupted prior follow-up attempt that already committed
  // transition executions at (checkpoint.executionReport.executionVersion + 1)
  // in session-state.json before failing to update the checkpoint (exact 8j12b3mn bug).
  const stateFilePath = path.join(dataRoot, "workdir", sessionId, "session-state.json");
  const rawStateOnDisk = JSON.parse(fs.readFileSync(stateFilePath, "utf8"));
  const staleExecVer = (parsedCp.data.executionReport?.executionVersion ?? 1) + 1;
  rawStateOnDisk.idempotencyRecords = [
    ...(rawStateOnDisk.idempotencyRecords ?? []),
    {
      operation: "transition_execution",
      key: `${sessionId}:transition:${staleExecVer}:validated-transition-1`,
      requestHash: "0".repeat(64),
      responseHash: "0".repeat(64),
      response: { success: true },
      completedAt: new Date().toISOString(),
    },
  ];
  fs.writeFileSync(stateFilePath, JSON.stringify(rawStateOnDisk, null, 2), "utf8");

  const run2 = await runAutomaticSpecialistWorkflow({
    sessionId,
    config: {
      ...DEFAULT_CONFIG,
      style: "smooth-transitions",
      crossfadeDuration: 5,
      targetDuration: 1.5,
      provider: "openrouter",
      openrouterApiKey: SERVER_MANAGED_API_KEY,
    },
    library: selectedLibrary,
    design: authorityData.design,
    signal: new AbortController().signal,
    requestSequence: 2,
    resume: parsedCp.data,
    requestedAction: {
      kind: "fix_transition",
      transitionId: t2Id,
      preset: "trim_dead_air",
    },
    onLog: () => {},
    onStage: () => {},
    onMetrics: () => {},
    onCheckpoint: persistCheckpoint,
  });
  assert.equal(run2.manualReviewRequired, true, "Fix T2 follow-up must return to Candidate Review");

  const stateAfterFix = (await (await realFetch(`${baseUrl}/api/session/${sessionId}/state`)).json()) as any;
  const candidatesAfterFix = stateAfterFix.manifest?.candidates ?? [];
  assert.equal(
    candidatesAfterFix.length,
    baselineCount + 1,
    `Expected ${baselineCount + 1} drafts after Fix T2, got ${candidatesAfterFix.length}`,
  );
  const newDraft = candidatesAfterFix[candidatesAfterFix.length - 1];
  assert.ok(newDraft.outputPath, "New fixed draft must include outputPath");
  assert.equal(fs.existsSync(newDraft.outputPath), true, "New fixed draft MP3 must exist on disk");
  const audioCheckRes = await realFetch(
    `${baseUrl}/api/audio-file?filePath=${encodeURIComponent(newDraft.outputPath)}`,
  );
  assert.equal(audioCheckRes.ok, true, "Fixed draft MP3 must be playable over /api/audio-file");
  assert.notEqual(
    newDraft.planHash,
    candidatesAfterFix[0].planHash,
    "Fixed draft must have a distinct planHash from Draft 1",
  );

  // 6. If under the 3-draft cap, ALSO test Reorder Songs against the restarted server!
  if (candidatesAfterFix.length < 3) {
    const cpAfterFixRaw = await (await realFetch(`${baseUrl}/api/checkpoint/${sessionId}`)).json();
    const parsedCpAfterFix = AutomaticWorkflowCheckpointSchema.parse(cpAfterFixRaw);
    const reversedOrder = [...parsedCpAfterFix.arrangementPlan!.orderedTrackIds].reverse();

    const run3 = await runAutomaticSpecialistWorkflow({
      sessionId,
      config: {
        ...DEFAULT_CONFIG,
        style: "smooth-transitions",
        crossfadeDuration: 5,
        targetDuration: 1.5,
        provider: "openrouter",
      },
      library: selectedLibrary,
      design: authorityData.design,
      signal: new AbortController().signal,
      requestSequence: 3,
      resume: parsedCpAfterFix,
      requestedAction: {
        kind: "reorder_tracks",
        orderedTrackIds: reversedOrder,
      },
      onLog: () => {},
      onStage: () => {},
      onMetrics: () => {},
      onCheckpoint: persistCheckpoint,
    });
    assert.equal(run3.manualReviewRequired, true, "Reorder Songs must return to Candidate Review");

    const stateAfterReorder = (await (await realFetch(`${baseUrl}/api/session/${sessionId}/state`)).json()) as any;
    const candidatesAfterReorder = stateAfterReorder.manifest?.candidates ?? [];
    assert.equal(candidatesAfterReorder.length, candidatesAfterFix.length + 1);
    const reorderedDraft = candidatesAfterReorder[candidatesAfterReorder.length - 1];
    assert.ok(reorderedDraft.outputPath, "Reordered draft must include outputPath");
    assert.equal(fs.existsSync(reorderedDraft.outputPath), true, "Reordered draft MP3 must exist on disk");
  }

  // 7. Promote the latest draft to Final MP3 and verify full audio download!
  const finalStateBefore = (await (await realFetch(`${baseUrl}/api/session/${sessionId}/state`)).json()) as any;
  const chosenCandidate = finalStateBefore.review?.candidates?.at(-1);
  assert.ok(chosenCandidate?.candidateId, "Chosen candidate must exist before finalization");
  assert.equal(
    chosenCandidate.actions.includes("approve_candidate"),
    true,
    "Candidate must expose approve_candidate action",
  );

  const approveRes = await realFetch(`${baseUrl}/api/session/human-review`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": `${sessionId}:human-approve:${chosenCandidate.candidateId}`,
    },
    body: JSON.stringify({
      sessionId,
      expectedRevision: finalStateBefore.review.stateRevision,
      review: {
        candidateId: chosenCandidate.candidateId,
        decision: "approved",
        notes: ["Chosen as the final draft in E2E test."],
        preferenceModelVersion: "medley-taste-v1",
        preferenceTags: [],
        reviewedAt: new Date().toISOString(),
      },
    }),
  });
  assert.equal(approveRes.ok, true, `human-review failed: ${await approveRes.text()}`);

  const finalizeRes = await realFetch(`${baseUrl}/api/finalize-medley`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": `${sessionId}:human-finalize:${chosenCandidate.candidateId}`,
    },
    body: JSON.stringify({
      sessionId,
      candidateId: chosenCandidate.candidateId,
      summary: `Draft ${chosenCandidate.candidateId} chosen in E2E test.`,
    }),
  });
  const finalizeBody = (await finalizeRes.json()) as any;
  assert.equal(finalizeRes.ok, true, `finalize-medley failed: ${JSON.stringify(finalizeBody)}`);
  assert.equal(finalizeBody.success, true);
  assert.equal(fs.existsSync(finalizeBody.outputPath), true, "Final MP3 file must exist on disk");

  const finalStateAfter = (await (await realFetch(`${baseUrl}/api/session/${sessionId}/state`)).json()) as any;
  assert.equal(finalStateAfter.review?.status, "finalized");
  assert.equal(finalStateAfter.review?.final?.integrityVerified, true);

  const streamRes = await realFetch(`${baseUrl}${finalStateAfter.review.final.audioUrl}`);
  assert.equal(streamRes.ok, true, "Final MP3 stream URL must return HTTP 200");
  const downloadRes = await realFetch(`${baseUrl}${finalStateAfter.review.final.downloadUrl}`);
  assert.equal(downloadRes.ok, true, "Final MP3 download URL must return HTTP 200");
  const downloadBytes = Buffer.from(await downloadRes.arrayBuffer());
  assert.equal(
    downloadBytes.length,
    fs.statSync(finalizeBody.outputPath).size,
    "Downloaded Final MP3 byte size must match medley_final.mp3 on disk",
  );
  assert.match(
    String(downloadRes.headers.get("content-disposition") || ""),
    /attachment/i,
    "Download route must send attachment Content-Disposition header",
  );

  console.log("followUpDraftRestart E2E test passed (real server + restart + stale executionVersion recovery + Fix T2 + Reorder Songs + Final MP3 promotion & download)");
} finally {
  globalThis.fetch = realFetch;
  (globalThis as any).window = originalWindow;
  await stopIsolatedServer();
  fs.rmSync(dataRoot, { recursive: true, force: true });
}
