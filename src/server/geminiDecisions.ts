import { z } from "zod";
import {
  CorrectionPresetSchema,
  type RenderCandidate,
} from "../types/specialistWorkflow";
type CorrectionPreset = z.infer<typeof CorrectionPresetSchema>;
import {
  validateAudioReviewDecision,
  type AudioReviewTransition,
  type GeminiAudioReviewDecision,
} from "./geminiAudioReview";
import {
  formatTimestampMmSs,
  type DeadAirZone,
} from "./deadAirTrimmer";
import { redactSensitive } from "./redaction";
import {
  SEAM_THRESHOLDS,
  MEDLEY_QUALITY_THRESHOLDS,
  classifySeamHealth,
  resolveStyleThresholdPolicy,
  type EffectiveStylePolicy,
} from "../shared/qualityThresholds";

export const GEMINI_DECISIONS_MODEL = "gemini-decision-1" as const;
export const GEMINI_DECISIONS_ENDPOINT =
  "https://generativelanguage.googleapis.com/v1beta/decisions" as const;
/** Published Gemini Decision 1 pricing: $0.10 / 1M input tokens, $0 output tokens. */
const GEMINI_DECISIONS_USD_PER_INPUT_TOKEN = 0.1 / 1_000_000;

export class GeminiDecisionsError extends Error {
  readonly status?: number;
  constructor(message: string, options?: { cause?: unknown; status?: number }) {
    super(message, options);
    this.name = "GeminiDecisionsError";
    this.status = options?.status;
  }
}

export type DecisionInputPart =
  | { type: "text"; text: string }
  | {
      type: "audio";
      mime_type: "audio/mp3" | "audio/wav" | "audio/mpeg";
      data: string;
      processing?: {
        type: "static";
        start_offset?: string;
        end_offset?: string;
      };
    };

export type DecisionQuestion =
  | { type: "noul"; instructions: string }
  | { type: "score"; instructions: string; criteria: string[] }
  | { type: "choice"; instructions: string; criteria: Record<string, string> };

const NoulAnswerSchema = z.object({
  type: z.literal("noul"),
  noul: z.number().min(0).max(1),
  confidence: z.number().min(0).max(1),
});

const ScoreAnswerSchema = z.object({
  type: z.literal("score"),
  score: z.number().min(0),
  confidence: z.number().min(0).max(1),
  probabilities: z.record(z.string(), z.number()).optional(),
  legend: z.record(z.string(), z.string()).optional(),
});

const ChoiceAnswerSchema = z.object({
  type: z.literal("choice"),
  choice: z.string(),
  confidence: z.number().min(0).max(1),
  probabilities: z.record(z.string(), z.number()).optional(),
});

const DecisionAnswerSchema = z.discriminatedUnion("type", [
  NoulAnswerSchema,
  ScoreAnswerSchema,
  ChoiceAnswerSchema,
]);

const DecisionUsageSchema = z.object({
  total_tokens: z.number().nonnegative().optional(),
  total_input_tokens: z.number().nonnegative().optional(),
  total_output_tokens: z.number().nonnegative().optional(),
  input_tokens_by_modality: z
    .array(
      z.object({
        modality: z.string(),
        tokens: z.number().nonnegative(),
      }),
    )
    .optional(),
});

export const GeminiDecisionsResponseSchema = z.object({
  answers: z.record(z.string(), DecisionAnswerSchema),
  usage: DecisionUsageSchema.optional(),
});

export type GeminiDecisionsResponse = z.infer<
  typeof GeminiDecisionsResponseSchema
>;

export type DecisionUsageSummary = {
  inputTokens: number;
  outputTokens: number;
  audioTokens: number | null;
  costUsd: number;
};

export function summarizeDecisionUsage(
  usage?: z.infer<typeof DecisionUsageSchema>,
): DecisionUsageSummary {
  const inputTokens = usage?.total_input_tokens ?? usage?.total_tokens ?? 0;
  const outputTokens = usage?.total_output_tokens ?? 0;
  const audioModality = usage?.input_tokens_by_modality?.find(
    (item) => item.modality.toLowerCase() === "audio",
  );
  const audioTokens =
    audioModality !== undefined
      ? audioModality.tokens
      : usage?.input_tokens_by_modality
        ? 0
        : null;
  return {
    inputTokens,
    outputTokens,
    audioTokens,
    costUsd: Number((inputTokens * GEMINI_DECISIONS_USD_PER_INPUT_TOKEN).toFixed(6)),
  };
}

export type DecisionFetch = (
  url: string,
  init: RequestInit,
) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }>;

export async function callGeminiDecisions(input: {
  apiKey: string;
  model?: string;
  input: string | DecisionInputPart[];
  questions: Record<string, DecisionQuestion>;
  expectAudio?: boolean;
  timeoutMs?: number;
  fetchImpl?: DecisionFetch;
}): Promise<{
  response: GeminiDecisionsResponse;
  usage: DecisionUsageSummary;
  latencyMs: number;
}> {
  const apiKey = input.apiKey.trim();
  if (!apiKey) {
    throw new GeminiDecisionsError("GEMINI_API_KEY is required for Gemini Decisions.");
  }
  const fetchFn: DecisionFetch = input.fetchImpl ?? ((url, init) => fetch(url, init));
  const model = input.model ?? GEMINI_DECISIONS_MODEL;
  const startedAt = Date.now();
  const payload = {
    model,
    input: input.input,
    questions: input.questions,
  };

  let upstream: { ok: boolean; status: number; text: () => Promise<string> };
  try {
    upstream = await fetchFn(GEMINI_DECISIONS_ENDPOINT, {
      method: "POST",
      headers: {
        "x-goog-api-key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(input.timeoutMs ?? 60_000),
    });
  } catch (error: any) {
    throw new GeminiDecisionsError(
      `Gemini Decisions request failed: ${String(redactSensitive(error?.message || "Network error")).slice(0, 300)}`,
      { cause: error },
    );
  }

  const rawText = await upstream.text();
  if (!upstream.ok) {
    let detail = "Provider returned error";
    try {
      const parsed = JSON.parse(rawText);
      detail = String(parsed?.error?.message || detail);
    } catch {}
    throw new GeminiDecisionsError(
      `Gemini Decisions failed (${upstream.status}): ${String(redactSensitive(detail)).slice(0, 400)}`,
      { status: upstream.status },
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch (cause) {
    throw new GeminiDecisionsError("Gemini Decisions returned malformed JSON.", {
      cause,
    });
  }

  const response = GeminiDecisionsResponseSchema.parse(parsedJson);
  const usage = summarizeDecisionUsage(response.usage);
  if (input.expectAudio && usage.audioTokens === 0) {
    throw new GeminiDecisionsError(
      "Gemini Decisions reported zero audio tokens, so the audio did not reach the model. The draft was preserved for manual review.",
    );
  }
  return {
    response,
    usage,
    latencyMs: Date.now() - startedAt,
  };
}

const PRESET_CRITERIA: Record<CorrectionPreset, string> = {
  shorter_crossfade:
    "Shorten the crossfade overlap slightly to stop vocals, drums, or chords from clashing.",
  longer_crossfade:
    "Extend the crossfade overlap to smooth out an abrupt or sudden switch between songs.",
  trim_dead_air:
    "Trim away dead silence or a whisper-quiet outro/intro tail so active music flows directly into the next track.",
  level_match_seam:
    "Apply stronger smooth loudness leveling across this seam to eliminate a sudden volume jump between a loud track and a quieter track.",
  switch_section_pair:
    "Replace this transition's exit/entry timestamps with a better locally measured mid-song section boundary (escaping cold 0:00 intros, dying outros, or mismatched energy/rhythm).",
  smooth_blend:
    "Use a gentle equal-power crossfade for an even, gradual handoff.",
  beat_aligned:
    "Snap and lock the transition to a tighter rhythmic beat-aligned blend.",
  harmonic_blend:
    "Blend harmonically to smooth out tonal/key differences across the seam.",
  energy_ramp:
    "Build momentum smoothly into the incoming track rather than stalling.",
  dramatic_cut:
    "Replace the muddy overlap with a crisp, intentional hard cut on impact.",
  reset_moment:
    "Create a clean, intentional brief reset break between contrasting tracks or tempos.",
  baton_pass:
    "Use Demucs 4-stem Baton Pass relay (vocals out -> drums swap -> bass swap -> guitars swap -> vocals in) to eliminate vocal or instrumental mud.",
  pivot_note:
    "Freeze a shared pitch into a 2-second harmonic swell portal to erase mismatched tempos and launch the next song cleanly.",
  ghost_room:
    "Morph Song A's tonal brightness and stereo room halo into Song B's acoustic space so two different recordings sound like one studio.",
  tape_brake:
    "Apply an analog reel-to-reel pitch-down slowdown into a crisp breath before launching Song B on beat one.",
  mashup_layer:
    "Layer rhythmic and vocal elements tightly as a mashup.",
};

function scoreToPercent(score: number, maxIndex = 4): number {
  return Math.max(0, Math.min(100, Math.round((score / maxIndex) * 100)));
}

function pctLabel(prob: number): string {
  return `${Math.round(prob * 100)}%`;
}

export type TransitionSeamDecisionSummary = {
  transitionId: string;
  transitionNumber: number;
  smoothnessPercent: number;
  vocalClashProb: number;
  deadAirProb: number;
  loudnessJumpProb: number;
  rhythmClashProb: number;
  chosenPreset: string | null;
  chosenPresetConfidence: number | null;
};

export type GeminiDecisionsAudioReviewDiagnostics = {
  provider: "gemini-decisions";
  model: string;
  attempts: number;
  audioTokens: number | null;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  latencyMs: number;
  seamScores: TransitionSeamDecisionSummary[];
};

export type GeminiDecisionsAudioReviewInput = {
  apiKey: string;
  model?: string;
  candidate: Pick<
    RenderCandidate,
    "candidateId" | "candidateVersion" | "arrangementVersion" | "durationSec"
  >;
  candidateFilePath?: string;
  transitions: AudioReviewTransition[];
  mode: "whole_mix" | "targeted";
  transitionClips: Array<{ transitionId: string; filePath: string }>;
  deadAirZones?: DeadAirZone[];
  readAudio: (filePath: string) => Promise<Uint8Array>;
  fetchImpl?: DecisionFetch;
};

function buildPresetCriteria(
  allowedPresets: CorrectionPreset[],
): Record<string, string> {
  const criteria: Record<string, string> = {
    keep_as_is:
      "The transition already sounds smooth and musical; no correction preset is needed.",
  };
  for (const preset of allowedPresets) {
    criteria[preset] = PRESET_CRITERIA[preset];
  }
  return criteria;
}

function isCosmeticBlendSwap(
  currentStyle: string | undefined,
  candidatePreset: string,
): boolean {
  return (
    (currentStyle === "harmonic_blend" && candidatePreset === "smooth_blend") ||
    (currentStyle === "smooth_blend" && candidatePreset === "harmonic_blend")
  );
}

function pickBestPermittedPreset(
  choiceAnswer: z.infer<typeof ChoiceAnswerSchema> | undefined,
  allowedPresets: CorrectionPreset[],
  forceCorrection: boolean,
  defects?: {
    deadAir: number;
    loudnessJump: number;
    vocalClash: number;
    rhythmClash: number;
    currentStyle?: string;
    smoothnessPercent?: number;
    policy?: EffectiveStylePolicy;
  },
): { preset: CorrectionPreset | null; confidence: number | null } {
  if (allowedPresets.length === 0) {
    return { preset: null, confidence: null };
  }
  const allowedSet = new Set<string>(allowedPresets);
  const policy = defects?.policy ?? resolveStyleThresholdPolicy({ style: defects?.currentStyle });
  const hasLoudnessJump = (defects?.loudnessJump ?? 0) >= policy.loudnessJumpProbRed;
  const hasDeadAir = (defects?.deadAir ?? 0) >= policy.deadAirProbRed;
  const hasVocalClash = (defects?.vocalClash ?? 0) >= SEAM_THRESHOLDS.red.vocalClashProb;
  const hasRhythmClash =
    !policy.exemptRhythm && (defects?.rhythmClash ?? 0) >= SEAM_THRESHOLDS.red.rhythmClashProb;
  const hasAcousticDefect =
    hasLoudnessJump || hasDeadAir || hasVocalClash || hasRhythmClash;

  const isIneffectiveChoice = (preset: string): boolean => {
    if (hasAcousticDefect && isCosmeticBlendSwap(defects?.currentStyle, preset)) {
      return true;
    }
    // Style swaps alone cannot cure a large loudness jump (e.g. 5–6 dB cap).
    if (
      hasLoudnessJump &&
      (preset === "smooth_blend" ||
        preset === "harmonic_blend" ||
        preset === "energy_ramp")
    ) {
      return (
        allowedSet.has("level_match_seam") ||
        allowedSet.has("switch_section_pair")
      );
    }
    return false;
  };

  if (
    choiceAnswer &&
    choiceAnswer.choice !== "keep_as_is" &&
    allowedSet.has(choiceAnswer.choice) &&
    !isIneffectiveChoice(choiceAnswer.choice)
  ) {
    return {
      preset: choiceAnswer.choice as CorrectionPreset,
      confidence: choiceAnswer.confidence,
    };
  }
  // When acoustic defects are confirmed, pick an audibly effective preset rather
  // than letting keep_as_is or a cosmetic smooth_blend<->harmonic_blend swap win.
  if (forceCorrection) {
    const preferredOrder: CorrectionPreset[] = [];
    if (hasDeadAir) {
      preferredOrder.push("trim_dead_air", "switch_section_pair", "shorter_crossfade");
    }
    if (hasLoudnessJump) {
      preferredOrder.push("level_match_seam", "switch_section_pair", "trim_dead_air", "longer_crossfade");
    }
    if (hasVocalClash) {
      preferredOrder.push("baton_pass", "switch_section_pair", "shorter_crossfade", "reset_moment");
    }
    if (hasRhythmClash) {
      preferredOrder.push("pivot_note", "tape_brake", "switch_section_pair", "beat_aligned", "shorter_crossfade");
    }
    if ((defects?.smoothnessPercent ?? 100) < 55) {
      preferredOrder.push("ghost_room", "baton_pass", "switch_section_pair", "longer_crossfade", "harmonic_blend", "beat_aligned");
    }

    if (choiceAnswer?.probabilities) {
      let bestPreset: CorrectionPreset | null = null;
      let bestProb = 0;
      for (const preset of allowedPresets) {
        if (isIneffectiveChoice(preset)) continue;
        const prob = choiceAnswer.probabilities[preset] ?? 0;
        // Favor presets that directly target the measured acoustic defect
        const defectBoost = preferredOrder.includes(preset) ? 0.12 : 0;
        const weighted = prob + defectBoost;
        if (prob >= 0.08 && weighted > bestProb) {
          bestProb = weighted;
          bestPreset = preset;
        }
      }
      if (bestPreset) {
        return {
          preset: bestPreset,
          confidence: choiceAnswer.probabilities[bestPreset] ?? bestProb,
        };
      }
    }

    preferredOrder.push("switch_section_pair", "level_match_seam", "longer_crossfade", "shorter_crossfade", "smooth_blend");
    for (const fallback of preferredOrder) {
      if (allowedSet.has(fallback) && !isIneffectiveChoice(fallback)) {
        return { preset: fallback, confidence: choiceAnswer?.probabilities?.[fallback] ?? 0.35 };
      }
    }
    for (const fallback of preferredOrder) {
      if (allowedSet.has(fallback)) {
        return { preset: fallback, confidence: choiceAnswer?.probabilities?.[fallback] ?? 0.35 };
      }
    }
  }
  return { preset: null, confidence: choiceAnswer?.confidence ?? null };
}

/**
 * Evaluates a rendered medley and its registered transition clips in parallel
 * using Gemini Decision 1 (zero output tokens, calibrated probabilities, and
 * closed-set correction preset selection bound strictly to server policy).
 */
export async function reviewCandidateAudioWithGeminiDecisions(
  input: GeminiDecisionsAudioReviewInput,
): Promise<{
  decision: GeminiAudioReviewDecision;
  diagnostics: GeminiDecisionsAudioReviewDiagnostics;
}> {
  const model = input.model ?? GEMINI_DECISIONS_MODEL;
  const startedAt = Date.now();
  let attempts = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalAudioTokens = 0;
  let sawAudioTokenCount = false;
  let totalCostUsd = 0;

  const recordUsage = (usage: DecisionUsageSummary) => {
    attempts += 1;
    totalInputTokens += usage.inputTokens;
    totalOutputTokens += usage.outputTokens;
    totalCostUsd += usage.costUsd;
    if (usage.audioTokens !== null) {
      sawAudioTokenCount = true;
      totalAudioTokens += usage.audioTokens;
    }
  };

  if (input.mode === "whole_mix" && !input.candidateFilePath) {
    throw new GeminiDecisionsError(
      "Whole-mix review requires the registered candidate audio.",
    );
  }
  if (input.mode === "targeted" && input.transitionClips.length === 0) {
    throw new GeminiDecisionsError(
      "Targeted review requires at least one registered transition clip.",
    );
  }

  const transitionIndexById = new Map(
    input.transitions.map((t, index) => [t.transitionId, index + 1]),
  );
  const transitionById = new Map(
    input.transitions.map((t) => [t.transitionId, t]),
  );

  // 1. Whole-mix listening call (only in whole_mix mode)
  const wholeMixPromise =
    input.mode === "whole_mix" && input.candidateFilePath
      ? (async () => {
          const bytes = await input.readAudio(input.candidateFilePath!);
          const contextText = JSON.stringify({
            task: "Whole-mix medley listening review",
            durationSec: Math.round(input.candidate.durationSec),
            transitionCount: input.transitions.length,
          });
          const res = await callGeminiDecisions({
            apiKey: input.apiKey,
            model,
            expectAudio: true,
            fetchImpl: input.fetchImpl,
            input: [
              {
                type: "audio",
                mime_type: "audio/mp3",
                data: Buffer.from(bytes).toString("base64"),
              },
              { type: "text", text: contextText },
            ],
            questions: {
              emotional_arc: {
                type: "score",
                instructions:
                  "Rate the musical momentum and emotional arc across the entire medley.",
                criteria: [
                  "Flat, disjointed, or jarring flow",
                  "Weak pacing with noticeable stalls",
                  "Acceptable overall flow",
                  "Engaging arc with cohesive energy progression",
                  "Compelling, seamless pro DJ journey",
                ],
              },
              transition_smoothness: {
                type: "score",
                instructions:
                  "Rate the overall smoothness and musicality of the song-to-song transitions heard across the medley.",
                criteria: [
                  "Jarring cuts, dead air, or clashes",
                  "Rough or uneven blends",
                  "Serviceable transitions",
                  "Smooth, musical handoffs",
                  "Effortless pro-grade transitions",
                ],
              },
              performer_identity: {
                type: "score",
                instructions:
                  "Rate how cleanly each song keeps its recognizable character and fair showcase time without feeling butchered.",
                criteria: [
                  "Songs feel mangled or cut off abruptly",
                  "Uneven or awkward song showcases",
                  "Acceptable song representation",
                  "Clear, respectful song showcases",
                  "Every track shines seamlessly in the mix",
                ],
              },
              overall_quality: {
                type: "score",
                instructions:
                  "Rate the overall listenability and polish of this medley draft.",
                criteria: [
                  "Unusable / broken mix",
                  "Needs major fixes before sharing",
                  "Decent draft with rough spots",
                  "Strong, enjoyable medley",
                  "Release-ready standout medley",
                ],
              },
              ready_to_approve: {
                type: "noul",
                instructions:
                  "Does this medley sound musically coherent and polished enough to recommend to the user without needing a transition correction?",
              },
              pacing_balanced: {
                type: "noul",
                instructions:
                  "Are song durations and pacing well balanced across the medley?",
              },
              energy_arc_coherent: {
                type: "noul",
                instructions:
                  "Does the energy flow naturally without sudden dead drops or awkward stalls?",
              },
            },
          });
          recordUsage(res.usage);
          return res.response.answers;
        })()
      : Promise.resolve(null);

  // 2. Parallel per-transition clip listening calls in chunked batches of 8 (so ALL clips 9+ are scored)
  const scoreSingleClip = async (clip: { transitionId: string; filePath: string }) => {
    const transition = transitionById.get(clip.transitionId);
    if (!transition) return null;
    const transitionNumber = transitionIndexById.get(clip.transitionId) ?? 1;
    const bytes = await input.readAudio(clip.filePath);
    const clipContext = JSON.stringify({
      transitionNumber,
      style: transition.style,
      localFacts: transition.previewFacts ?? null,
    });
    const questions: Record<string, DecisionQuestion> = {
      vocal_clash: {
        type: "noul",
        instructions:
          "Do two lead vocals awkwardly clash or sing over each other during this song transition?",
      },
      dead_air: {
        type: "noul",
        instructions:
          "Is there an awkward gap of silence, dead air, or sudden energy collapse during this transition?",
      },
      loudness_jump: {
        type: "noul",
        instructions:
          "Is there a jarring sudden jump or drop in loudness between the outgoing and incoming songs?",
      },
      rhythm_clash: {
        type: "noul",
        instructions:
          "Do the beats, drums, or tempos clash awkwardly or stumble off-beat during this transition?",
      },
      smoothness: {
        type: "score",
        instructions:
          "Rate how seamless and musical this song-to-song transition sounds.",
        criteria: [
          "Jarring clash, silence gap, or broken cut",
          "Noticeably rough or distracting handoff",
          "Acceptable transition with minor rough edge",
          "Smooth and musical handoff",
          "Seamless pro DJ transition",
        ],
      },
    };
    if (transition.allowedCorrectionPresets.length > 0) {
      questions.correction_preset = {
        type: "choice",
        instructions:
          "Choose whether to keep this transition as-is or apply the single best permitted local correction preset.",
        criteria: buildPresetCriteria(transition.allowedCorrectionPresets),
      };
    }

    const res = await callGeminiDecisions({
      apiKey: input.apiKey,
      model,
      expectAudio: true,
      fetchImpl: input.fetchImpl,
      input: [
        {
          type: "audio",
          mime_type: "audio/mp3",
          data: Buffer.from(bytes).toString("base64"),
        },
        { type: "text", text: clipContext },
      ],
      questions,
    });
    recordUsage(res.usage);
    return {
      transition,
      transitionNumber,
      answers: res.response.answers,
    };
  };

  const CLIP_BATCH_SIZE = 8;
  const runClipBatches = async () => {
    const collected: Array<Awaited<ReturnType<typeof scoreSingleClip>>> = [];
    for (let offset = 0; offset < input.transitionClips.length; offset += CLIP_BATCH_SIZE) {
      const batch = input.transitionClips.slice(offset, offset + CLIP_BATCH_SIZE);
      const batchResults = await Promise.all(batch.map((clip) => scoreSingleClip(clip)));
      collected.push(...batchResults);
    }
    return collected;
  };

  const [wholeMixAnswers, rawClipResults] = await Promise.all([
    wholeMixPromise,
    runClipBatches(),
  ]);
  const clipResults = rawClipResults.filter(
    (item): item is NonNullable<typeof item> => item !== null,
  );

  // 3. Synthesize calibrated scores, issues, warnings, and bounded corrections
  const seamScores: TransitionSeamDecisionSummary[] = [];
  const blockingIssues: string[] = [];
  const warnings: string[] = [];
  const candidateCorrections: Array<{
    severity: number;
    correction: GeminiAudioReviewDecision["corrections"][number];
  }> = [];

  for (const { transition, transitionNumber, answers } of clipResults) {
    const vocalClash = answers.vocal_clash?.type === "noul" ? answers.vocal_clash.noul : 0;
    const deadAir = answers.dead_air?.type === "noul" ? answers.dead_air.noul : 0;
    const loudnessJump =
      answers.loudness_jump?.type === "noul" ? answers.loudness_jump.noul : 0;
    const rhythmClash =
      answers.rhythm_clash?.type === "noul" ? answers.rhythm_clash.noul : 0;
    const smoothnessRaw =
      answers.smoothness?.type === "score" ? answers.smoothness.score : 2.5;
    const smoothnessPercent = scoreToPercent(smoothnessRaw, 4);
    const choiceAnswer =
      answers.correction_preset?.type === "choice"
        ? answers.correction_preset
        : undefined;

    const policy = resolveStyleThresholdPolicy({
      style: transition.style,
      signedLoudnessDeltaDb: transition.previewFacts?.signedLoudnessDeltaDb,
    });
    const defects: string[] = [];
    if (deadAir >= policy.deadAirProbRed) {
      defects.push(`awkward silence or energy drop (${pctLabel(deadAir)})`);
    }
    if (vocalClash >= SEAM_THRESHOLDS.red.vocalClashProb) {
      defects.push(`vocal clash (${pctLabel(vocalClash)})`);
    }
    if (loudnessJump >= policy.loudnessJumpProbRed) {
      defects.push(`sudden loudness jump (${pctLabel(loudnessJump)})`);
    }
    if (!policy.exemptRhythm && rhythmClash >= SEAM_THRESHOLDS.red.rhythmClashProb) {
      defects.push(`beat/rhythm clash (${pctLabel(rhythmClash)})`);
    }

    const seamHealth = classifySeamHealth({
      ai: {
        smoothnessPercent,
        deadAirProb: deadAir,
        loudnessJumpProb: loudnessJump,
        vocalClashProb: vocalClash,
        rhythmClashProb: rhythmClash,
      },
      pcm: transition.previewFacts ?? null,
      style: transition.style,
    });

    const severeSeamDefect =
      deadAir >= Math.max(0.6, policy.deadAirProbRed) ||
      vocalClash >= 0.62 ||
      loudnessJump >= Math.max(0.62, policy.loudnessJumpProbRed) ||
      (!policy.exemptRhythm && rhythmClash >= 0.68) ||
      smoothnessPercent < SEAM_THRESHOLDS.red.smoothnessPercentBelow;

    const needsCorrection =
      severeSeamDefect ||
      defects.length > 0 ||
      smoothnessPercent < SEAM_THRESHOLDS.red.smoothnessPercentBelow ||
      seamHealth.tone === "bad";

    const picked = pickBestPermittedPreset(
      choiceAnswer,
      transition.allowedCorrectionPresets,
      needsCorrection,
      {
        deadAir,
        loudnessJump,
        vocalClash,
        rhythmClash,
        currentStyle: transition.style,
        smoothnessPercent,
        policy,
      },
    );

    seamScores.push({
      transitionId: transition.transitionId,
      transitionNumber,
      smoothnessPercent,
      vocalClashProb: Number(vocalClash.toFixed(3)),
      deadAirProb: Number(deadAir.toFixed(3)),
      loudnessJumpProb: Number(loudnessJump.toFixed(3)),
      rhythmClashProb: Number(rhythmClash.toFixed(3)),
      chosenPreset: picked.preset,
      chosenPresetConfidence:
        picked.confidence !== null ? Number(picked.confidence.toFixed(3)) : null,
    });

    if (needsCorrection) {
      const defectSummary =
        defects.length > 0
          ? `Transition ${transitionNumber}: detected ${defects.join(" and ")}.`
          : `Transition ${transitionNumber}: rough handoff (smoothness ${smoothnessPercent}%).`;

      if (picked.preset) {
        const severity =
          Math.max(deadAir, loudnessJump, vocalClash, rhythmClash) +
          (100 - smoothnessPercent) / 100;
        candidateCorrections.push({
          severity,
          correction: {
            transitionId: transition.transitionId,
            issue: defectSummary,
            correctionPreset: picked.preset,
          },
        });
      } else if (severeSeamDefect) {
        blockingIssues.push(defectSummary);
      } else {
        warnings.push(defectSummary);
      }
    } else if (smoothnessPercent < 68) {
      warnings.push(
        `Transition ${transitionNumber} has moderate contrast (smoothness ${smoothnessPercent}%).`,
      );
    }
  }

  // Enforce the single-transition-per-correction-cycle invariant: pick the #1
  // highest-severity transition to fix cleanly, and record any secondary seams as warnings.
  candidateCorrections.sort((a, b) => b.severity - a.severity);
  const corrections: GeminiAudioReviewDecision["corrections"] = [];
  if (candidateCorrections.length > 0) {
    corrections.push(candidateCorrections[0].correction);
    for (const secondary of candidateCorrections.slice(1)) {
      warnings.push(secondary.correction.issue);
    }
  }

  // Surface any FFmpeg-detected whole-mix dead air zones and prevent silent approval.
  const measuredDeadAirZones = (input.deadAirZones ?? []).filter(
    (z) => z.durationSec >= MEDLEY_QUALITY_THRESHOLDS.blockingDeadAirSec,
  );
  if (measuredDeadAirZones.length > 0) {
    for (const zone of measuredDeadAirZones) {
      warnings.push(
        `Measured ${zone.durationSec.toFixed(1)}s of near-silent dead air at ${formatTimestampMmSs(zone.startSec)}–${formatTimestampMmSs(zone.endSec)}.`,
      );
    }
    if (corrections.length === 0 && input.transitions.length > 0) {
      const worstSeam =
        [...seamScores].sort((a, b) => a.smoothnessPercent - b.smoothnessPercent)[0] ??
        null;
      const targetTransition =
        input.transitions.find((t) => t.transitionId === worstSeam?.transitionId) ??
        input.transitions[0];
      const trimPreset = targetTransition.allowedCorrectionPresets.includes("trim_dead_air")
        ? ("trim_dead_air" as const)
        : targetTransition.allowedCorrectionPresets[0];
      if (trimPreset) {
        corrections.push({
          transitionId: targetTransition.transitionId,
          issue: `Detected ${measuredDeadAirZones[0].durationSec.toFixed(1)}s of near-silent dead audio at ${formatTimestampMmSs(measuredDeadAirZones[0].startSec)}–${formatTimestampMmSs(measuredDeadAirZones[0].endSec)}.`,
          correctionPreset: trimPreset,
        });
      }
    }
  }

  const avgSeamSmoothness =
    seamScores.length > 0
      ? Math.round(
          seamScores.reduce((sum, s) => sum + s.smoothnessPercent, 0) /
            seamScores.length,
        )
      : 72;
  const worstSeamSmoothness =
    seamScores.length > 0
      ? Math.min(...seamScores.map((s) => s.smoothnessPercent))
      : avgSeamSmoothness;

  const wholeEmotionalArc =
    wholeMixAnswers?.emotional_arc?.type === "score"
      ? scoreToPercent(wholeMixAnswers.emotional_arc.score, 4)
      : avgSeamSmoothness;
  const wholeTransitionSmoothness =
    wholeMixAnswers?.transition_smoothness?.type === "score"
      ? scoreToPercent(wholeMixAnswers.transition_smoothness.score, 4)
      : avgSeamSmoothness;
  const wholePerformerIdentity =
    wholeMixAnswers?.performer_identity?.type === "score"
      ? scoreToPercent(wholeMixAnswers.performer_identity.score, 4)
      : Math.round((wholeEmotionalArc + avgSeamSmoothness) / 2);
  const wholeOverall =
    wholeMixAnswers?.overall_quality?.type === "score"
      ? scoreToPercent(wholeMixAnswers.overall_quality.score, 4)
      : avgSeamSmoothness;
  const readyToApproveProb =
    wholeMixAnswers?.ready_to_approve?.type === "noul"
      ? wholeMixAnswers.ready_to_approve.noul
      : 0;
  const pacingBalancedProb =
    wholeMixAnswers?.pacing_balanced?.type === "noul"
      ? wholeMixAnswers.pacing_balanced.noul
      : 1;
  const energyArcCoherentProb =
    wholeMixAnswers?.energy_arc_coherent?.type === "noul"
      ? wholeMixAnswers.energy_arc_coherent.noul
      : 1;

  // Blend holistic transition impression with measured clip smoothness so a broken seam is never hidden
  const transitionSmoothness =
    seamScores.length > 0
      ? Math.round(
          wholeTransitionSmoothness * 0.45 +
            avgSeamSmoothness * 0.35 +
            worstSeamSmoothness * 0.2,
        )
      : wholeTransitionSmoothness;

  const overallScore =
    seamScores.length > 0
      ? Math.round(wholeOverall * 0.6 + transitionSmoothness * 0.4)
      : wholeOverall;

  if (input.mode === "whole_mix") {
    if (pacingBalancedProb < 0.4) {
      warnings.push(
        `Overall pacing felt uneven across tracks (balance confidence ${pctLabel(pacingBalancedProb)}).`,
      );
    }
    if (energyArcCoherentProb < 0.4) {
      warnings.push(
        `Energy flow dipped noticeably across sections (coherence ${pctLabel(energyArcCoherentProb)}).`,
      );
    }
  }

  const approved =
    input.mode === "whole_mix" &&
    measuredDeadAirZones.length === 0 &&
    corrections.length === 0 &&
    blockingIssues.length === 0 &&
    readyToApproveProb >= MEDLEY_QUALITY_THRESHOLDS.minReadyToApproveProb &&
    overallScore >= MEDLEY_QUALITY_THRESHOLDS.minOverallScore &&
    transitionSmoothness >= MEDLEY_QUALITY_THRESHOLDS.minTransitionSmoothness &&
    worstSeamSmoothness >= MEDLEY_QUALITY_THRESHOLDS.minWorstSeamSmoothness;

  if (!approved && blockingIssues.length === 0 && corrections.length === 0) {
    blockingIssues.push(
      input.mode === "targeted"
        ? "Flagged transition clips did not reach approval quality after clip-level inspection."
        : `Overall medley quality (${overallScore}%), smoothness (${transitionSmoothness}%, worst seam ${worstSeamSmoothness}%), or approval confidence (${pctLabel(readyToApproveProb)}) did not meet automatic recommendation threshold.`,
    );
  }

  const decision = validateAudioReviewDecision(
    {
      approved,
      emotionalArc: wholeEmotionalArc,
      transitionSmoothness,
      performerIdentity: wholePerformerIdentity,
      overallScore,
      blockingIssues,
      warnings,
      corrections,
      ...(input.mode === "whole_mix"
        ? { readyToApproveProb: Number(readyToApproveProb.toFixed(3)) }
        : {}),
      worstSeamSmoothness,
    },
    input.transitions,
  );

  return {
    decision,
    diagnostics: {
      provider: "gemini-decisions",
      model,
      attempts,
      audioTokens: sawAudioTokenCount ? totalAudioTokens : null,
      inputTokens: totalInputTokens,
      outputTokens: totalOutputTokens,
      costUsd: Number(totalCostUsd.toFixed(6)),
      latencyMs: Date.now() - startedAt,
      seamScores,
    },
  };
}

/**
 * Ranks locally measured candidate medley journeys in a single fast
 * zero-output-token Decisions call (2 to 255 journeys).
 */
export async function rankJourneysWithGeminiDecisions(input: {
  apiKey: string;
  style: string;
  targetDurationMinutes: number;
  journeys: Array<{ id: string; summary: string }>;
  fetchImpl?: DecisionFetch;
}): Promise<{
  bestJourneyId: string;
  probabilities: Record<string, number>;
  confidence: number;
  latencyMs: number;
  costUsd: number;
}> {
  if (input.journeys.length < 2) {
    throw new GeminiDecisionsError(
      "Journey ranking requires at least two candidate journeys.",
    );
  }
  const bounded = input.journeys.slice(0, 255);
  const criteria: Record<string, string> = {};
  for (const journey of bounded) {
    criteria[journey.id] = journey.summary;
  }
  const { response, usage, latencyMs } = await callGeminiDecisions({
    apiKey: input.apiKey,
    fetchImpl: input.fetchImpl,
    input: JSON.stringify({
      style: input.style,
      targetDurationMinutes: input.targetDurationMinutes,
      candidateCount: bounded.length,
    }),
    questions: {
      best_journey: {
        type: "choice",
        instructions: `Pick the single strongest medley journey for a ${input.style} mix targeting ${input.targetDurationMinutes} minutes.`,
        criteria,
      },
    },
  });
  const ans = response.answers.best_journey;
  if (!ans || ans.type !== "choice") {
    throw new GeminiDecisionsError(
      "Gemini Decisions did not return a valid choice for journey ranking.",
    );
  }
  return {
    bestJourneyId: ans.choice,
    probabilities: ans.probabilities ?? { [ans.choice]: ans.confidence },
    confidence: ans.confidence,
    latencyMs,
    costUsd: usage.costUsd,
  };
}

export async function preflightGeminiDecisions(input: {
  apiKey: string;
  fetchImpl?: DecisionFetch;
}): Promise<{
  model: string;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
}> {
  const { usage, latencyMs } = await callGeminiDecisions({
    apiKey: input.apiKey,
    fetchImpl: input.fetchImpl,
    timeoutMs: 15_000,
    input: "Smooth 120 BPM harmonic transition in C minor.",
    questions: {
      ok: {
        type: "noul",
        instructions: "Does this describe a smooth musical transition?",
      },
    },
  });
  return {
    model: GEMINI_DECISIONS_MODEL,
    latencyMs,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
  };
}
