# AI Medley Architect Comprehensive Enhancement Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement a 10-point architectural upgrade across intelligence, creativity, performance, and UI elegance for the AI Medley Producer app without violating any runtime invariants from `AGENTS.md` and `docs/current-operations.md`.

**Architecture:** 
1. **Intelligence & Analysis Layer:** Add in-memory PCM decoding via FFmpeg pipes, global SHA-256 analysis caching, vocal-rest interval boundary snapping, seam chordal cadence detection, and metric modulation tempo matching.
2. **Arrangement & Telemetry Layer:** Prune the `MedleyDesignPayload` token footprint, compile human feedback into a prompt-injected Taste Profile Summary, and stream live SSE telemetry/heartbeats during AI provider waits.
3. **Audio Rendering & Transition Layer:** Implement true "Breath" reverb-tail drops and beat-matched hard cuts in `transitionGraph.ts`, and refine master EBU R128 two-pass loudnorm parameters.
4. **Candidate Review UI:** Surface an interactive Visual Journey Map in `CandidateReviewPanel.tsx` with energy contours, key modulation paths, and one-click 10-second seam preview jumping.

**Tech Stack:** TypeScript, Node.js (>=20), Express, React 18, Tailwind CSS, FFmpeg (via `ffmpeg-static`), Zod, Lucide React.

**Spec:** User request specifying 10 architectural enhancements across intelligence, creativity, efficiency, simplicity, and elegance.

## Global Constraints
- Preserve all non-negotiable invariants from `AGENTS.md`: Never lie about completion, never delete or overwrite candidates/finals, human approval remains mandatory before final promotion.
- Production is bundled ESM (`dist/server.js`); all code must pass `npm test` and `npm run lint` (`tsc --noEmit`).
- Audio reviews remain strictly via OpenRouter Gemini 3.1 Pro; text arrangement steps use the configured provider.
- All file operations in `library/` and `workdir/` must remain atomic with checksum validation.

## Review Focus
1. **In-Memory PCM Buffer:** Ensure FFmpeg pipe streaming handles large audio files (>10 minutes) without buffer overflow or deadlocking child process pipes.
2. **Vocal Boundary Snapping:** Verify boundary adjustments do not shrink sections below minimum allowable duration (8s) or exceed track bounds.
3. **Cadence Resolution Bonus:** Ensure cadence scoring degrades gracefully when local chord estimates have low confidence (<0.2).
4. **Transition Style Audio Rendering:** Verify `reset_moment` ("Breath") and `dramatic_cut` render valid, non-clipping filtergraphs in FFmpeg.
5. **SSE Heartbeat Safety:** Ensure SSE connection closures by client do not leak interval timers or unhandled write errors on the server.

---

### Task 1: In-Memory PCM Decoding & True SHA-256 Analysis Disk Cache

**Files:**
- Modify: `src/engine/localAudioAnalysis.ts`
- Modify: `server.ts`
- Test: `src/engine/localAudioAnalysis.test.ts`
- Test: `src/server/analysisContract.test.ts`

**Interfaces:**
- `decodeMonoFloat(filePath: string, signal?: AbortSignal): Promise<Float32Array>` (pipes FFmpeg stdout directly to in-memory Buffer/Float32Array, removing temp `.f32` disk file)
- `getOrComputeSha256Analysis(input: { filePath: string; sourceHash: string; workDir: string }): Promise<LocalAnalysisResult>` (persists and retrieves from `library/analysis-cache/<sha256>.json`)

- [ ] **Step 1: Write failing unit test for in-memory PCM decoding and SHA-256 cache**
  - Add test in `src/engine/localAudioAnalysis.test.ts` confirming `decodeMonoFloat` returns valid `Float32Array` without creating `.f32` files on disk.
  - Add test in `src/server/analysisContract.test.ts` confirming a second analysis call with the same SHA-256 reuses the cached JSON file directly without invoking FFmpeg.
- [ ] **Step 2: Run tests to verify failure**
  - Run: `npx vitest run src/engine/localAudioAnalysis.test.ts`
  - Expected: FAIL
- [ ] **Step 3: Implement in-memory PCM streaming in `src/engine/localAudioAnalysis.ts`**
  - Replace `pcmPath` file output in `decodeMonoFloat` with `pipe:1` output and collect stdout chunks into a `Buffer.concat()`, constructing `new Float32Array(buffer.buffer, buffer.byteOffset, buffer.byteLength / 4)`.
- [ ] **Step 4: Implement global SHA-256 analysis caching in `server.ts`**
  - Ensure `library/analysis-cache` directory exists.
  - In `/api/analyze-audio`, check `library/analysis-cache/${sourceHash}.json` before running analysis. If valid, return cached intelligence immediately. Write atomic copy on fresh analysis.
- [ ] **Step 5: Run tests and verify they pass**
  - Run: `npx vitest run src/engine/localAudioAnalysis.test.ts src/server/analysisContract.test.ts`
  - Expected: PASS
- [ ] **Step 6: Commit changes**
  - `git commit -m "perf(analysis): in-memory pcm decoding and sha256 analysis disk cache"`

---

### Task 2: Vocal Boundary Snapping (Lyrical Rest Intervals)

**Files:**
- Modify: `src/engine/localAudioAnalysis.ts`
- Test: `src/engine/localAudioAnalysis.test.ts`

**Interfaces:**
- `findNearestVocalRestBoundary(vocalActivity: LocalAnalysisV2["vocalActivity"], targetSec: number, searchWindowSec?: number): number`
- Consumes: `vocalActivity.windows` with `presenceProbability`, `state`, `startSec`, `endSec`.
- Produces: Adjusted timestamp snapped to the local minimum of vocal presence.

- [ ] **Step 1: Write unit test for `findNearestVocalRestBoundary`**
  - Test case: Target cut at 30.0s where 28-32s is `likely_vocal` (0.8 probability) but 27.0-28.0s is `likely_instrumental` (0.1 probability). Expected result snaps to ~27.8s.
  - Test case: Low confidence vocal activity preserves original target boundary.
- [ ] **Step 2: Run test to verify failure**
  - Run: `npx vitest run src/engine/localAudioAnalysis.test.ts`
  - Expected: FAIL (`findNearestVocalRestBoundary` is not defined).
- [ ] **Step 3: Implement `findNearestVocalRestBoundary` in `src/engine/localAudioAnalysis.ts`**
  - Scan `vocalActivity.windows` within `[targetSec - searchWindowSec, targetSec + searchWindowSec]`.
  - Identify window with lowest `presenceProbability` where confidence $\ge 0.35$. Snap cut point to boundary.
  - Wire into `buildCandidateSections` exit/entry point boundary definitions.
- [ ] **Step 4: Run tests and verify they pass**
  - Run: `npx vitest run src/engine/localAudioAnalysis.test.ts`
  - Expected: PASS
- [ ] **Step 5: Commit changes**
  - `git commit -m "feat(analysis): snap section boundaries to vocal rest intervals"`

---

### Task 3: Harmonic Cadence Resolution & Metric Modulation Scoring

**Files:**
- Modify: `src/engine/medleyIntelligence.ts`
- Test: `src/engine/medleyIntelligence.test.ts`

**Interfaces:**
- `detectChordCadence(fromChord: ParsedChord, toChord: ParsedChord): { cadenceType: "perfect" | "plagal" | "deceptive" | "relative" | "modal" | "none"; scoreBonus: number; label: string }`
- Enhanced `scoreTempoCompatibility` recognizing $1:1$, $2:1$, $1:2$, $3:2$ (1.5x), and $2:3$ (0.667x) metric modulation relationships.

- [ ] **Step 1: Write unit tests for cadence detection and metric modulation**
  - Test: G major exiting into C major returns `perfect` cadence with $+0.15$ score bonus.
  - Test: F major exiting into C major returns `plagal` cadence.
  - Test: 80 BPM to 120 BPM ($3:2$ metric modulation) returns `metric_modulation_3_2` with high compatibility score rather than tempo penalty.
- [ ] **Step 2: Run tests to verify failure**
  - Run: `npx vitest run src/engine/medleyIntelligence.test.ts`
  - Expected: FAIL
- [ ] **Step 3: Implement `detectChordCadence` and metric modulation in `src/engine/medleyIntelligence.ts`**
  - Integrate cadence detection into `scoreSectionHarmonicCompatibility`.
  - Add metric modulation checks in `scoreTempoCompatibility`.
- [ ] **Step 4: Run tests and verify they pass**
  - Run: `npx vitest run src/engine/medleyIntelligence.test.ts`
  - Expected: PASS
- [ ] **Step 5: Commit changes**
  - `git commit -m "feat(intelligence): add seam chordal cadence detection and metric modulation"`

---

### Task 4: Expanded Transition Styles ("The Breath" & Beat-Matched Hard Drop)

**Files:**
- Modify: `src/server/transitionGraph.ts`
- Modify: `src/types/specialistWorkflow.ts`
- Modify: `server.ts`
- Test: `src/server/transitionGraph.test.ts`

**Interfaces:**
- `getTransitionStyleConfig(style: string): TransitionStyleConfig`
  - `dramatic_cut`: 0-duration crossfade, beat-snapped cut, sharp gate.
  - `reset_moment`: Room delay/reverb ring-out tail on outgoing segment with a 0.5s pause before incoming segment enters.

- [ ] **Step 1: Write unit tests for new transition style configs**
  - Test: `getTransitionStyleConfig("reset_moment")` produces reverb/delay tail filter configuration.
  - Test: `getTransitionStyleConfig("dramatic_cut")` produces zero-overlap hard drop curve configuration.
- [ ] **Step 2: Run test to verify failure**
  - Run: `npx vitest run src/server/transitionGraph.test.ts`
  - Expected: FAIL
- [ ] **Step 3: Implement filter chains in `src/server/transitionGraph.ts` and `server.ts`**
  - Update `buildCanonicalAcrossfade` and `getTransitionStyleConfig` to support `reset_moment` (using `adelay` + `aecho` tail on Track A before pause) and `dramatic_cut` (immediate join without crossfade overlap).
- [ ] **Step 4: Run tests and verify they pass**
  - Run: `npx vitest run src/server/transitionGraph.test.ts`
  - Expected: PASS
- [ ] **Step 5: Commit changes**
  - `git commit -m "feat(audio): implement breath reverb tail and hard drop transition styles"`

---

### Task 5: Prune `MedleyDesignPayload` for Token Efficiency

**Files:**
- Modify: `src/engine/medleyIntelligence.ts`
- Modify: `src/engine/specialistPayloads.ts`
- Test: `src/engine/providerPayloadAudit.test.ts`

**Interfaces:**
- `buildCompactArrangementPayload(design: MedleyDesignPayload, options: any[]): CompactArrangementPayload`
- Reduces token footprint from ~11.5k tokens (<46k chars) to <3.5k tokens (<14k chars) by omitting raw spectral frame arrays, excessive heuristic guessing logs, and internal debug tables while retaining critical musical attributes.

- [ ] **Step 1: Add regression test checking payload character count**
  - Test in `src/engine/providerPayloadAudit.test.ts` asserting serialized payload for 4 tracks stays strictly under 16,000 characters (approx. 4,000 tokens).
- [ ] **Step 2: Run test to verify failure**
  - Run: `npx vitest run src/engine/providerPayloadAudit.test.ts`
  - Expected: FAIL (current payload ~46k characters).
- [ ] **Step 3: Implement payload pruning in `src/engine/specialistPayloads.ts`**
  - Prune redundant sections, limit strategy warnings/tradeoffs, and exclude raw internal DSP dumps in `buildArrangementStageData`.
- [ ] **Step 4: Run tests and verify they pass**
  - Run: `npx vitest run src/engine/providerPayloadAudit.test.ts`
  - Expected: PASS
- [ ] **Step 5: Commit changes**
  - `git commit -m "perf(payload): prune arrangement design payload token overhead"`

---

### Task 6: Closed-Loop Taste Profile Prompt Injection

**Files:**
- Modify: `src/types/medleyPreferences.ts`
- Modify: `src/server/medleyPreferenceStore.ts`
- Modify: `src/engine/specialistPayloads.ts`
- Modify: `src/engine/prompts.ts`
- Test: `src/types/medleyPreferences.test.ts`

**Interfaces:**
- `formatTasteProfileForPrompt(model: MedleyPreferenceModel): string`
  - Converts preference weights (transition styles, adjacency pairs, user tags like `transition_smoothness`) into a concise natural language directive for the Arrangement Specialist.

- [ ] **Step 1: Write unit test for `formatTasteProfileForPrompt`**
  - Test: Positive weights for `smooth_blend` and negative for `dramatic_cut` produces string indicating user preference for smooth blends over dramatic cuts.
  - Test: Neutral/empty model returns concise default baseline.
- [ ] **Step 2: Run test to verify failure**
  - Run: `npx vitest run src/types/medleyPreferences.test.ts`
  - Expected: FAIL
- [ ] **Step 3: Implement `formatTasteProfileForPrompt` and wire into `buildArrangementStageData`**
  - Add formatting function in `src/types/medleyPreferences.ts`.
  - Pass the compiled taste profile string into the arrangement specialist prompt payload.
- [ ] **Step 4: Run tests and verify they pass**
  - Run: `npx vitest run src/types/medleyPreferences.test.ts`
  - Expected: PASS
- [ ] **Step 5: Commit changes**
  - `git commit -m "feat(taste): inject compiled taste profile summary into arrangement prompt"`

---

### Task 7: Two-Pass Master EBU R128 `loudnorm` Optimization

**Files:**
- Modify: `server.ts`
- Test: `src/server/transitionLoudness.test.ts`

**Interfaces:**
- Refined master filter in `/api/render-review-candidate`:
  - When rendering the final stitched audio, measure integrated loudness (`input_i`, `input_tp`, `input_lra`, `input_thresh`) or set linear true-peak limiter parameters (`loudnorm=I=-14:TP=-1.0:LRA=11:dual_mono=true:linear=true`) to eliminate gain pumping across varied dynamic ranges.

- [ ] **Step 1: Write test verifying loudnorm filter parameters in generated filtergraph**
  - Test in `src/server/transitionLoudness.test.ts` ensuring final master filter uses standard `-14 LUFS` and `-1.0 dBFS` linear configuration without conflicting volume adjustments.
- [ ] **Step 2: Run test to verify failure**
  - Run: `npx vitest run src/server/transitionLoudness.test.ts`
  - Expected: FAIL
- [ ] **Step 3: Update master filter line in `server.ts`**
  - Update `loudnorm=I=-14:TP=-1.0:LRA=11:linear=true,alimiter=limit=0.891:level=off`.
- [ ] **Step 4: Run tests and verify they pass**
  - Run: `npx vitest run src/server/transitionLoudness.test.ts`
  - Expected: PASS
- [ ] **Step 5: Commit changes**
  - `git commit -m "fix(audio): optimize master loudnorm linear parameters to eliminate pumping"`

---

### Task 8: Real-Time SSE Telemetry & Provider Heartbeat

**Files:**
- Modify: `server.ts`
- Modify: `src/engine/specialistOrchestrator.ts`
- Modify: `src/hooks/useSSEStream.ts`
- Test: `src/utils/sseStreamController.test.ts`

**Interfaces:**
- `sendSessionHeartbeat(sessionId: string, message: string, elapsedSec: number): void`
- Server emits periodic SSE telemetry events during AI arrangement and audio listening review calls so the frontend displays continuous, responsive progress.

- [ ] **Step 1: Write test for SSE heartbeat emission and safe timer cleanup**
  - Test in `src/utils/sseStreamController.test.ts` verifying telemetry events with elapsed time are handled and dispatched correctly.
- [ ] **Step 2: Run test to verify failure**
  - Run: `npx vitest run src/utils/sseStreamController.test.ts`
  - Expected: FAIL
- [ ] **Step 3: Implement heartbeat broadcaster in `server.ts` and `specialistOrchestrator.ts`**
  - When entering an AI provider call, start a 2-second heartbeat interval emitting `{ stage: "awaiting_model", elapsedSec, message }`.
  - Clear interval immediately upon response, error, or client disconnect.
- [ ] **Step 4: Run tests and verify they pass**
  - Run: `npx vitest run src/utils/sseStreamController.test.ts`
  - Expected: PASS
- [ ] **Step 5: Commit changes**
  - `git commit -m "feat(telemetry): add live sse progress telemetry and provider heartbeat"`

---

### Task 9: Visual Journey Map & Seam Jump Preview in Candidate Review UI

**Files:**
- Modify: `src/server/candidateReviewProjection.ts`
- Modify: `src/components/CandidateReviewPanel.tsx`
- Test: `src/server/candidateReviewProjection.test.ts`
- Test: `src/utils/accessibility.test.ts`

**Interfaces:**
- `CandidateReviewItem.journeyMap`:
  - `energyCurve: Array<{ timeSec: number; energy: number }>`
  - `seams: Array<{ seamIndex: number; timeSec: number; fromTrack: string; toTrack: string; style: string; cadenceLabel?: string }>`
  - `sections: Array<{ trackId: string; trackName: string; startSec: number; endSec: number; role: string; key: string }>`
- Interactive UI controls in `CandidateReviewPanel.tsx`:
  - Visual canvas/SVG representing the continuous energy curve and colored section blocks.
  - "Jump to Seam" button: sets playback time to `max(0, seam.timeSec - 5)` to immediately audition the handoff.

- [ ] **Step 1: Write tests for `journeyMap` projection in `candidateReviewProjection.test.ts`**
  - Assert that registered candidate projection includes structured `journeyMap` with valid seam positions and energy coordinates.
- [ ] **Step 2: Run test to verify failure**
  - Run: `npx vitest run src/server/candidateReviewProjection.test.ts`
  - Expected: FAIL
- [ ] **Step 3: Implement `journeyMap` calculation in `candidateReviewProjection.ts`**
  - Populate `journeyMap` from candidate's `resolvedTransitions` and library track metadata.
- [ ] **Step 4: Build Visual Journey Map component in `src/components/CandidateReviewPanel.tsx`**
  - Render SVG/canvas energy arc with key modulation pills and section boxes.
  - Add clickable seam markers with audio seek handler.
- [ ] **Step 5: Run tests and verify they pass**
  - Run: `npx vitest run src/server/candidateReviewProjection.test.ts src/utils/accessibility.test.ts`
  - Expected: PASS
- [ ] **Step 6: Commit changes**
  - `git commit -m "feat(ui): add visual journey map and seam jump preview to candidate review"`

---

### Task 10: End-to-End Verification & Health Gate

**Files:**
- Test: Full test suite (`npm test`)
- Test: TypeScript type check (`npm run lint`)

- [ ] **Step 1: Run full test suite**
  - Run: `npm test`
  - Expected: All test suites PASS (exit code 0).
- [ ] **Step 2: Run TypeScript compiler check**
  - Run: `npm run lint`
  - Expected: 0 errors.
- [ ] **Step 3: Verify build**
  - Run: `npm run build`
  - Expected: Clean build of `dist/server.js`.
