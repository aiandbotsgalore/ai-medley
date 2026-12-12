import assert from "node:assert/strict";
import {
  GEMINI_DECISIONS_MODEL,
  GeminiDecisionsError,
  callGeminiDecisions,
  preflightGeminiDecisions,
  rankJourneysWithGeminiDecisions,
  reviewCandidateAudioWithGeminiDecisions,
  summarizeDecisionUsage,
  type DecisionFetch,
} from "./geminiDecisions";
import type { AudioReviewTransition } from "./geminiAudioReview";
import { toQualityReviewFromAudioDecision } from "./geminiAudioReview";

function makeResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
  };
}

async function runTests() {
  // 1. summarizeDecisionUsage accurately reports audio tokens, zero output tokens, and $0.10/1M pricing
  const usage = summarizeDecisionUsage({
    total_tokens: 1_000_000,
    total_input_tokens: 1_000_000,
    total_output_tokens: 0,
    input_tokens_by_modality: [
      { modality: "text", tokens: 200_000 },
      { modality: "audio", tokens: 800_000 },
    ],
  });
  assert.equal(usage.inputTokens, 1_000_000);
  assert.equal(usage.outputTokens, 0);
  assert.equal(usage.audioTokens, 800_000);
  assert.equal(usage.costUsd, 0.1);

  const textOnlyUsage = summarizeDecisionUsage({
    total_input_tokens: 400,
    total_output_tokens: 0,
    input_tokens_by_modality: [{ modality: "text", tokens: 400 }],
  });
  assert.equal(textOnlyUsage.audioTokens, 0);

  // 2. callGeminiDecisions rejects zero audio tokens when expectAudio is true
  const zeroAudioFetch: DecisionFetch = async () =>
    makeResponse({
      answers: { ok: { type: "noul", noul: 0.9, confidence: 0.9 } },
      usage: {
        total_input_tokens: 300,
        total_output_tokens: 0,
        input_tokens_by_modality: [{ modality: "text", tokens: 300 }],
      },
    });
  await assert.rejects(
    () =>
      callGeminiDecisions({
        apiKey: "AIza-test-key",
        expectAudio: true,
        fetchImpl: zeroAudioFetch,
        input: [{ type: "audio", mime_type: "audio/mp3", data: "AAAA" }],
        questions: { ok: { type: "noul", instructions: "ok?" } },
      }),
    (err: any) =>
      err instanceof GeminiDecisionsError && /zero audio tokens/i.test(err.message),
  );

  // 3. callGeminiDecisions redacts sensitive error text and forwards HTTP status
  const errorFetch: DecisionFetch = async () =>
    makeResponse(
      { error: { message: "Bad key AIzaSySecretKeyValue123456789012345" } },
      403,
    );
  await assert.rejects(
    () =>
      callGeminiDecisions({
        apiKey: "AIzaSySecretKeyValue123456789012345",
        fetchImpl: errorFetch,
        input: "test",
        questions: { ok: { type: "noul", instructions: "ok?" } },
      }),
    (err: any) =>
      err instanceof GeminiDecisionsError &&
      err.status === 403 &&
      !err.message.includes("AIzaSySecretKeyValue"),
  );

  const sampleCandidate = {
    candidateId: "cand-001",
    candidateVersion: 1,
    arrangementVersion: 1,
    durationSec: 185,
  };
  const sampleTransitions: AudioReviewTransition[] = [
    {
      transitionId: "t-1",
      fromTrackId: "track-a",
      toTrackId: "track-b",
      style: "smooth_blend",
      allowedCorrectionPresets: ["shorter_crossfade", "longer_crossfade", "dramatic_cut"],
    },
    {
      transitionId: "t-2",
      fromTrackId: "track-b",
      toTrackId: "track-c",
      style: "beat_aligned",
      allowedCorrectionPresets: ["smooth_blend", "reset_moment"],
    },
  ];
  const fakeReadAudio = async () => new Uint8Array([0x49, 0x44, 0x33, 0x03]);

  // 4. Whole-mix + parallel seam clip review APPROVES a clean medley
  let approvedCallCount = 0;
  const approvedFetch: DecisionFetch = async (_url, init) => {
    approvedCallCount += 1;
    const body = JSON.parse(String(init.body));
    assert.equal(body.model, GEMINI_DECISIONS_MODEL);
    if ("ready_to_approve" in body.questions) {
      return makeResponse({
        answers: {
          emotional_arc: { type: "score", score: 3.6, confidence: 0.88 },
          transition_smoothness: { type: "score", score: 3.5, confidence: 0.85 },
          performer_identity: { type: "score", score: 3.4, confidence: 0.84 },
          overall_quality: { type: "score", score: 3.5, confidence: 0.86 },
          ready_to_approve: { type: "noul", noul: 0.84, confidence: 0.84 },
          pacing_balanced: { type: "noul", noul: 0.82, confidence: 0.82 },
          energy_arc_coherent: { type: "noul", noul: 0.88, confidence: 0.88 },
        },
        usage: {
          total_input_tokens: 4_500,
          total_output_tokens: 0,
          input_tokens_by_modality: [
            { modality: "text", tokens: 300 },
            { modality: "audio", tokens: 4_200 },
          ],
        },
      });
    }
    return makeResponse({
      answers: {
        vocal_clash: { type: "noul", noul: 0.08, confidence: 0.92 },
        dead_air: { type: "noul", noul: 0.05, confidence: 0.95 },
        loudness_jump: { type: "noul", noul: 0.1, confidence: 0.9 },
        rhythm_clash: { type: "noul", noul: 0.12, confidence: 0.88 },
        smoothness: { type: "score", score: 3.6, confidence: 0.89 },
        correction_preset: {
          type: "choice",
          choice: "keep_as_is",
          confidence: 0.87,
          probabilities: { keep_as_is: 0.87, shorter_crossfade: 0.08 },
        },
      },
      usage: {
        total_input_tokens: 550,
        total_output_tokens: 0,
        input_tokens_by_modality: [
          { modality: "text", tokens: 350 },
          { modality: "audio", tokens: 200 },
        ],
      },
    });
  };

  const approvedRes = await reviewCandidateAudioWithGeminiDecisions({
    apiKey: "AIza-test",
    candidate: sampleCandidate,
    candidateFilePath: "mix.mp3",
    transitions: sampleTransitions,
    mode: "whole_mix",
    transitionClips: [
      { transitionId: "t-1", filePath: "clip-1.mp3" },
      { transitionId: "t-2", filePath: "clip-2.mp3" },
    ],
    readAudio: fakeReadAudio,
    fetchImpl: approvedFetch,
  });

  assert.equal(approvedCallCount, 3, "Should run whole mix + 2 seam clips");
  assert.equal(approvedRes.decision.approved, true);
  assert.equal(approvedRes.decision.corrections.length, 0);
  assert.equal(approvedRes.diagnostics.audioTokens, 4_600);
  assert.equal(approvedRes.diagnostics.outputTokens, 0);
  assert.equal(approvedRes.diagnostics.seamScores.length, 2);

  const qualityReview = toQualityReviewFromAudioDecision({
    candidate: sampleCandidate,
    decision: approvedRes.decision,
    model: GEMINI_DECISIONS_MODEL,
    reviewSource: "gemini_decisions_audio",
  });
  assert.equal(qualityReview.reviewSource, "gemini_decisions_audio");
  assert.equal(qualityReview.approved, true);

  // 5. Severe vocal clash on Transition 1 triggers bounded permitted preset (and never invents unpermitted presets)
  const defectFetch: DecisionFetch = async (_url, init) => {
    const body = JSON.parse(String(init.body));
    if ("ready_to_approve" in body.questions) {
      return makeResponse({
        answers: {
          emotional_arc: { type: "score", score: 2.8, confidence: 0.8 },
          transition_smoothness: { type: "score", score: 1.5, confidence: 0.85 },
          performer_identity: { type: "score", score: 3.0, confidence: 0.8 },
          overall_quality: { type: "score", score: 2.2, confidence: 0.8 },
          ready_to_approve: { type: "noul", noul: 0.35, confidence: 0.65 },
          pacing_balanced: { type: "noul", noul: 0.7, confidence: 0.7 },
          energy_arc_coherent: { type: "noul", noul: 0.75, confidence: 0.75 },
        },
        usage: {
          total_input_tokens: 4_000,
          total_output_tokens: 0,
          input_tokens_by_modality: [
            { modality: "text", tokens: 300 },
            { modality: "audio", tokens: 3_700 },
          ],
        },
      });
    }
    const textPart = body.input.find((p: any) => p.type === "text")?.text || "{}";
    const meta = JSON.parse(textPart);
    if (meta.transitionNumber === 1) {
      return makeResponse({
        answers: {
          vocal_clash: { type: "noul", noul: 0.86, confidence: 0.86 },
          dead_air: { type: "noul", noul: 0.04, confidence: 0.96 },
          loudness_jump: { type: "noul", noul: 0.12, confidence: 0.88 },
          rhythm_clash: { type: "noul", noul: 0.2, confidence: 0.8 },
          smoothness: { type: "score", score: 1.1, confidence: 0.89 },
          correction_preset: {
            type: "choice",
            // Even if keep_as_is barely edges out, severe vocal clash falls back to highest-prob permitted preset
            choice: "keep_as_is",
            confidence: 0.44,
            probabilities: {
              keep_as_is: 0.44,
              shorter_crossfade: 0.41,
              longer_crossfade: 0.08,
              dramatic_cut: 0.07,
            },
          },
        },
        usage: {
          total_input_tokens: 500,
          total_output_tokens: 0,
          input_tokens_by_modality: [
            { modality: "text", tokens: 320 },
            { modality: "audio", tokens: 180 },
          ],
        },
      });
    }
    return makeResponse({
      answers: {
        vocal_clash: { type: "noul", noul: 0.05, confidence: 0.95 },
        dead_air: { type: "noul", noul: 0.05, confidence: 0.95 },
        loudness_jump: { type: "noul", noul: 0.05, confidence: 0.95 },
        rhythm_clash: { type: "noul", noul: 0.05, confidence: 0.95 },
        smoothness: { type: "score", score: 3.7, confidence: 0.9 },
        correction_preset: { type: "choice", choice: "keep_as_is", confidence: 0.92 },
      },
      usage: {
        total_input_tokens: 500,
        total_output_tokens: 0,
        input_tokens_by_modality: [
          { modality: "text", tokens: 320 },
          { modality: "audio", tokens: 180 },
        ],
      },
    });
  };

  const defectRes = await reviewCandidateAudioWithGeminiDecisions({
    apiKey: "AIza-test",
    candidate: sampleCandidate,
    candidateFilePath: "mix.mp3",
    transitions: sampleTransitions,
    mode: "whole_mix",
    transitionClips: [
      { transitionId: "t-1", filePath: "clip-1.mp3" },
      { transitionId: "t-2", filePath: "clip-2.mp3" },
    ],
    readAudio: fakeReadAudio,
    fetchImpl: defectFetch,
  });

  assert.equal(defectRes.decision.approved, false);
  assert.equal(defectRes.decision.corrections.length, 1);
  assert.equal(defectRes.decision.corrections[0].transitionId, "t-1");
  assert.equal(defectRes.decision.corrections[0].correctionPreset, "shorter_crossfade");
  assert.match(defectRes.decision.corrections[0].issue, /vocal clash/i);

  // 6. Targeted clip-only mode never approves the whole mix by itself
  const targetedRes = await reviewCandidateAudioWithGeminiDecisions({
    apiKey: "AIza-test",
    candidate: sampleCandidate,
    transitions: sampleTransitions,
    mode: "targeted",
    transitionClips: [{ transitionId: "t-1", filePath: "clip-1.mp3" }],
    readAudio: fakeReadAudio,
    fetchImpl: defectFetch,
  });
  assert.equal(targetedRes.decision.approved, false);
  assert.equal(targetedRes.decision.corrections[0].correctionPreset, "shorter_crossfade");

  // 7. rankJourneysWithGeminiDecisions picks from closed set
  const rankRes = await rankJourneysWithGeminiDecisions({
    apiKey: "AIza-test",
    style: "dj-set",
    targetDurationMinutes: 8,
    journeys: [
      { id: "j1", summary: "120 -> 124 BPM smooth harmonic build" },
      { id: "j2", summary: "120 -> 90 BPM jarring energy drop" },
    ],
    fetchImpl: async () =>
      makeResponse({
        answers: {
          best_journey: {
            type: "choice",
            choice: "j1",
            confidence: 0.91,
            probabilities: { j1: 0.91, j2: 0.09 },
          },
        },
        usage: { total_input_tokens: 180, total_output_tokens: 0 },
      }),
  });
  assert.equal(rankRes.bestJourneyId, "j1");
  assert.equal(rankRes.confidence, 0.91);

  // 8. preflightGeminiDecisions returns model + token stats
  const preflightRes = await preflightGeminiDecisions({
    apiKey: "AIza-test",
    fetchImpl: async () =>
      makeResponse({
        answers: { ok: { type: "noul", noul: 0.95, confidence: 0.95 } },
        usage: { total_input_tokens: 92, total_output_tokens: 0 },
      }),
  });
  assert.equal(preflightRes.model, GEMINI_DECISIONS_MODEL);
  assert.equal(preflightRes.inputTokens, 92);
  assert.equal(preflightRes.outputTokens, 0);

  // 9. Loudness jump on a harmonic_blend seam must pick level_match_seam,
  // never a cosmetic harmonic_blend -> smooth_blend swap even if the model picked smooth_blend.
  const loudnessTransitions: AudioReviewTransition[] = [
    {
      transitionId: "t-loud",
      fromTrackId: "track-a",
      toTrackId: "track-b",
      style: "harmonic_blend",
      allowedCorrectionPresets: [
        "shorter_crossfade",
        "longer_crossfade",
        "trim_dead_air",
        "level_match_seam",
        "switch_section_pair",
        "smooth_blend",
        "beat_aligned",
      ],
    },
  ];
  const loudnessFetch: DecisionFetch = async (_url, init) => {
    const body = JSON.parse(String(init.body));
    if ("ready_to_approve" in body.questions) {
      return makeResponse({
        answers: {
          emotional_arc: { type: "score", score: 2.6, confidence: 0.8 },
          transition_smoothness: { type: "score", score: 2.0, confidence: 0.8 },
          performer_identity: { type: "score", score: 2.7, confidence: 0.8 },
          overall_quality: { type: "score", score: 2.2, confidence: 0.8 },
          ready_to_approve: { type: "noul", noul: 0.35, confidence: 0.65 },
          pacing_balanced: { type: "noul", noul: 0.72, confidence: 0.72 },
          energy_arc_coherent: { type: "noul", noul: 0.7, confidence: 0.7 },
        },
        usage: {
          total_input_tokens: 3_900,
          total_output_tokens: 0,
          input_tokens_by_modality: [
            { modality: "text", tokens: 300 },
            { modality: "audio", tokens: 3_600 },
          ],
        },
      });
    }
    return makeResponse({
      answers: {
        vocal_clash: { type: "noul", noul: 0.09, confidence: 0.91 },
        dead_air: { type: "noul", noul: 0.12, confidence: 0.88 },
        loudness_jump: { type: "noul", noul: 0.81, confidence: 0.81 },
        rhythm_clash: { type: "noul", noul: 0.18, confidence: 0.82 },
        smoothness: { type: "score", score: 1.9, confidence: 0.85 },
        correction_preset: {
          type: "choice",
          choice: "smooth_blend",
          confidence: 0.62,
          probabilities: {
            smooth_blend: 0.62,
            level_match_seam: 0.22,
            switch_section_pair: 0.1,
            keep_as_is: 0.06,
          },
        },
      },
      usage: {
        total_input_tokens: 520,
        total_output_tokens: 0,
        input_tokens_by_modality: [
          { modality: "text", tokens: 320 },
          { modality: "audio", tokens: 200 },
        ],
      },
    });
  };
  const loudnessRes = await reviewCandidateAudioWithGeminiDecisions({
    apiKey: "AIza-test",
    candidate: sampleCandidate,
    candidateFilePath: "mix.mp3",
    transitions: loudnessTransitions,
    mode: "whole_mix",
    transitionClips: [{ transitionId: "t-loud", filePath: "clip-loud.mp3" }],
    readAudio: fakeReadAudio,
    fetchImpl: loudnessFetch,
  });
  assert.equal(loudnessRes.decision.approved, false);
  assert.equal(loudnessRes.decision.corrections.length, 1);
  assert.equal(loudnessRes.decision.corrections[0].transitionId, "t-loud");
  assert.equal(
    loudnessRes.decision.corrections[0].correctionPreset,
    "level_match_seam",
    "loudness jump must override a cosmetic harmonic_blend -> smooth_blend swap with level_match_seam",
  );

  // 10. Chunked batch scoring scores ALL 10 clips (not capped at 8) and propagates readyToApproveProb + worstSeamSmoothness
  const tenTransitions: AudioReviewTransition[] = Array.from({ length: 10 }, (_, idx) => ({
    transitionId: `t-batch-${idx + 1}`,
    fromTrackId: `tr-${idx}`,
    toTrackId: `tr-${idx + 1}`,
    style: idx === 9 ? "dramatic_cut" : "smooth_blend",
    allowedCorrectionPresets: ["shorter_crossfade", "level_match_seam"],
  }));
  const tenClips = tenTransitions.map((t) => ({
    transitionId: t.transitionId,
    filePath: `${t.transitionId}.mp3`,
  }));
  let tenBatchCalls = 0;
  const tenBatchRes = await reviewCandidateAudioWithGeminiDecisions({
    apiKey: "AIza-test",
    candidate: sampleCandidate,
    candidateFilePath: "mix.mp3",
    transitions: tenTransitions,
    mode: "whole_mix",
    transitionClips: tenClips,
    readAudio: fakeReadAudio,
    fetchImpl: async (_url, init) => {
      tenBatchCalls += 1;
      const body = JSON.parse(String(init.body));
      if ("ready_to_approve" in body.questions) {
        return makeResponse({
          answers: {
            emotional_arc: { type: "score", score: 3.5, confidence: 0.85 },
            transition_smoothness: { type: "score", score: 3.4, confidence: 0.85 },
            performer_identity: { type: "score", score: 3.5, confidence: 0.85 },
            overall_quality: { type: "score", score: 3.4, confidence: 0.85 },
            ready_to_approve: { type: "noul", noul: 0.78, confidence: 0.8 },
            pacing_balanced: { type: "noul", noul: 0.8, confidence: 0.8 },
            energy_arc_coherent: { type: "noul", noul: 0.8, confidence: 0.8 },
          },
          usage: {
            total_input_tokens: 1_000,
            total_output_tokens: 0,
            input_tokens_by_modality: [{ modality: "audio", tokens: 800 }],
          },
        });
      }
      const textPart = body.input.find((p: any) => p.type === "text")?.text || "{}";
      const meta = JSON.parse(textPart);
      // Clip #10 is dramatic_cut with 0.65 loudnessJumpProb & 0.70 rhythmClashProb — style-aware policy allows it!
      return makeResponse({
        answers: {
          vocal_clash: { type: "noul", noul: 0.1, confidence: 0.9 },
          dead_air: { type: "noul", noul: 0.1, confidence: 0.9 },
          loudness_jump: { type: "noul", noul: meta.transitionNumber === 10 ? 0.65 : 0.1, confidence: 0.85 },
          rhythm_clash: { type: "noul", noul: meta.transitionNumber === 10 ? 0.7 : 0.1, confidence: 0.85 },
          smoothness: { type: "score", score: 3.2, confidence: 0.85 },
          correction_preset: { type: "choice", choice: "keep_as_is", confidence: 0.85 },
        },
        usage: {
          total_input_tokens: 300,
          total_output_tokens: 0,
          input_tokens_by_modality: [{ modality: "audio", tokens: 150 }],
        },
      });
    },
  });
  assert.equal(tenBatchCalls, 11, "Should score whole mix + all 10 clips across chunked batches");
  assert.equal(tenBatchRes.diagnostics.seamScores.length, 10);
  assert.equal(tenBatchRes.decision.approved, true, "dramatic_cut style policy must allow 0.65 loudness jump and exempt rhythm clash");
  assert.equal(tenBatchRes.decision.readyToApproveProb, 0.78);
  assert.equal(tenBatchRes.decision.worstSeamSmoothness, 80);

  const qrWithFields = toQualityReviewFromAudioDecision({
    candidate: sampleCandidate,
    decision: tenBatchRes.decision,
    model: GEMINI_DECISIONS_MODEL,
    reviewSource: "gemini_decisions_audio",
    seamScores: tenBatchRes.diagnostics.seamScores,
  });
  assert.equal(qrWithFields.readyToApproveProb, 0.78);
  assert.equal(qrWithFields.worstSeamSmoothness, 80);

  console.log("geminiDecisions unit tests passed");
}

runTests().catch((error) => {
  console.error(error);
  process.exit(1);
});
