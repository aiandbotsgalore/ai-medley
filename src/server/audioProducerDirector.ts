import { z } from "zod";
import {
  buildTransitionMatrix,
  type MedleyDesignPayload,
  type TrackIntelligence,
  type TransitionScore,
} from "../engine/medleyIntelligence";
import {
  ArrangementPlanSchema,
  createTransitionCandidateAuthority,
  type ArrangementPlan,
  type RenderCandidate,
} from "../types/specialistWorkflow";

type TransitionStyle = ArrangementPlan["transitions"][number]["style"];
import { bindAutomaticCorrectionPolicy } from "./correctionPolicy";
import { redactSensitive } from "./redaction";

export const AUDIO_PRODUCER_AGY_MODELS = [
  "gemini-4-neon-medium",
  "gemini-4-neon-high",
] as const;

export const AUDIO_PRODUCER_GEMINI_MODELS = [
  "gemini-4-neon",
  "gemini-3.5-flash",
  "gemini-3.8-flash",
  "gemini-3.1-pro-preview",
] as const;

export const AUDIO_PRODUCER_OPENROUTER_MODEL =
  "google/gemini-4-neon" as const;

export const AUDIO_PRODUCER_OPENROUTER_FALLBACK_MODEL =
  "google/gemini-3.1-pro-preview" as const;

export const AUDIO_PRODUCER_STRATEGY_LABEL =
  "Audio-Aware AI Producer revision" as const;

export const SeamFeedbackRatingSchema = z.enum(["keep", "redo", "neutral"]);
export type SeamFeedbackRating = z.infer<typeof SeamFeedbackRatingSchema>;

export const AudioProducerRequestSchema = z.strictObject({
  sessionId: z.string().trim().min(1).max(120),
  candidateId: z.string().trim().min(1).max(120),
  feedback: z.string().trim().min(1).max(3_000),
  seamRatings: z.record(z.string(), SeamFeedbackRatingSchema).optional(),
  provider: z.enum(["agy", "gemini", "openrouter"]).optional(),
});

export type AudioProducerRequest = z.infer<typeof AudioProducerRequestSchema>;

const ProducerStyleSchema = z.enum([
  "smooth_blend",
  "harmonic_blend",
  "beat_aligned",
  "energy_ramp",
  "reset_moment",
  "dramatic_cut",
  "baton_pass",
  "pivot_note",
  "ghost_room",
  "tape_brake",
  "mashup_layer",
]);

export const ProducerModelTransitionDecisionSchema = z.strictObject({
  transitionId: z.string().trim().min(1).max(200),
  action: z.enum(["keep", "revise"]),
  candidateId: z.string().trim().min(1).max(200),
  style: ProducerStyleSchema,
  duration: z.number().min(0.5).max(12),
  beatAlign: z.boolean(),
  trimDeadAir: z.boolean().optional(),
  heardIssue: z.string().trim().min(1).max(600),
  plannedFix: z.string().trim().min(1).max(600),
});

export const ProducerModelResponseSchema = z.strictObject({
  overallDiagnosis: z.string().trim().min(1).max(1_600),
  referenceLesson: z.string().trim().max(800).optional(),
  transitionDecisions: z
    .array(ProducerModelTransitionDecisionSchema)
    .min(1)
    .max(24),
});

export type ProducerModelResponse = z.infer<typeof ProducerModelResponseSchema>;

export type AnnotatedPairCandidate = {
  candidateId: string;
  candidate: TransitionScore;
  fromDurationSec: number;
  toDurationSec: number;
  exitPct: number;
  entryPct: number;
  isOutroExit: boolean;
  isColdStart: boolean;
  isCurrent: boolean;
};

export type ProducerSeamContext = {
  transitionIndex: number;
  transitionNumber: number;
  transitionId: string;
  fromTrackId: string;
  fromTrackName: string;
  fromDurationSec: number;
  fromBpm: number | null;
  fromKey: string | null;
  toTrackId: string;
  toTrackName: string;
  toDurationSec: number;
  toBpm: number | null;
  toKey: string | null;
  currentCandidateId: string;
  currentFromExitSec: number;
  currentToEntrySec: number;
  currentDuration: number;
  currentStyle: TransitionStyle;
  currentBeatAlign: boolean;
  rating: SeamFeedbackRating;
  measuredQuality: {
    loudnessJumpDb?: number;
    seamEnergyDip?: number;
    spectralShock?: number;
    rhythmDiscontinuity?: number;
    vocalCollisionRisk?: number;
    silenceRatio?: number;
    warnings?: string[];
  } | null;
  clipAvailable: boolean;
  alternatives: AnnotatedPairCandidate[];
};

export type ProducerChangeSummary = {
  transitionId: string;
  transitionNumber: number;
  fromTrackName: string;
  toTrackName: string;
  action: "keep" | "revise";
  heardIssue: string;
  plannedFix: string;
  before: {
    fromExitSec: number;
    toEntrySec: number;
    duration: number;
    style: TransitionStyle;
  };
  after: {
    fromExitSec: number;
    toEntrySec: number;
    duration: number;
    style: TransitionStyle;
    trimDeadAir: boolean;
  };
};

export type AudioProducerListeningReceipt = {
  provider: "agy-cli" | "gemini-direct" | "openrouter";
  model: string;
  clipsSent: number;
  totalAudioBytes: number;
  audioTokens: number | null;
  latencyMs: number;
  fallbackUsed: boolean;
};

export type CompiledAudioProducerPlan = {
  overallDiagnosis: string;
  referenceLesson: string | null;
  changes: ProducerChangeSummary[];
  proposedPlan: ArrangementPlan;
  expandedCandidates: TransitionScore[];
  listeningReceipt: AudioProducerListeningReceipt;
};

export class AudioProducerError extends Error {
  readonly status: number;
  constructor(message: string, status = 502, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "AudioProducerError";
    this.status = status;
  }
}

function roundSec(value: number): number {
  return Math.round(value * 100) / 100;
}

function formatMmSs(sec: number): string {
  const clamped = Math.max(0, Math.round(sec));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/**
 * Collects all locally measured transition candidates between `fromTrackId` and
 * `toTrackId` — combining the session's existing `design.transitionMatrixSummary`
 * with full pairwise `buildTransitionMatrix([fromTrack, toTrack])` so the Audio
 * Producer can always escape outro-to-0:00 traps by choosing real mid-song
 * beat-safe section pairs without ever inventing timestamps.
 */
export function expandAuthoritativePairCandidates(input: {
  design: MedleyDesignPayload;
  trackIntelligence: TrackIntelligence[];
  fromTrackId: string;
  toTrackId: string;
  currentCandidateId?: string | null;
  currentFromExitSec?: number;
  currentToEntrySec?: number;
  limit?: number;
}): AnnotatedPairCandidate[] {
  const limit = Math.max(4, Math.min(16, input.limit ?? 10));
  const fromTrack = input.trackIntelligence.find(
    (t) => t.profile.trackId === input.fromTrackId,
  );
  const toTrack = input.trackIntelligence.find(
    (t) => t.profile.trackId === input.toTrackId,
  );
  const fromDurationSec =
    fromTrack?.profile.durationSec ??
    input.design.tracks.find((t) => t.trackId === input.fromTrackId)?.durationSec ??
    180;
  const toDurationSec =
    toTrack?.profile.durationSec ??
    input.design.tracks.find((t) => t.trackId === input.toTrackId)?.durationSec ??
    180;

  const byId = new Map<string, TransitionScore>();
  const addCandidate = (c: TransitionScore) => {
    if (c.fromTrackId !== input.fromTrackId || c.toTrackId !== input.toTrackId) {
      return;
    }
    const id = createTransitionCandidateAuthority(c);
    const existing = byId.get(id);
    if (!existing || c.score > existing.score) {
      byId.set(id, c);
    }
  };

  for (const c of input.design.transitionMatrixSummary ?? []) {
    addCandidate(c);
  }

  if (fromTrack && toTrack) {
    const expanded = buildTransitionMatrix([fromTrack, toTrack]);
    for (const c of expanded) {
      addCandidate(c);
    }
  }

  const annotated: AnnotatedPairCandidate[] = [...byId.entries()].map(
    ([candidateId, candidate]) => {
      const exitPct =
        fromDurationSec > 0
          ? roundSec((candidate.fromExitSec / fromDurationSec) * 100)
          : 50;
      const entryPct =
        toDurationSec > 0
          ? roundSec((candidate.toEntrySec / toDurationSec) * 100)
          : 0;
      const isOutroExit =
        fromDurationSec > 35 &&
        (exitPct >= 92 || fromDurationSec - candidate.fromExitSec <= 10);
      const isColdStart = toDurationSec > 40 && candidate.toEntrySec <= 4;
      const isCurrent =
        Boolean(input.currentCandidateId && candidateId === input.currentCandidateId) ||
        (input.currentFromExitSec !== undefined &&
          input.currentToEntrySec !== undefined &&
          Math.abs(candidate.fromExitSec - input.currentFromExitSec) <= 0.05 &&
          Math.abs(candidate.toEntrySec - input.currentToEntrySec) <= 0.05);
      return {
        candidateId,
        candidate,
        fromDurationSec,
        toDurationSec,
        exitPct,
        entryPct,
        isOutroExit,
        isColdStart,
        isCurrent,
      };
    },
  );

  // Rank mid-song-to-mid-song groove candidates ahead of outro/cold-start traps,
  // while ALWAYS keeping the current candidate in the menu so "keep" is valid.
  const rankScore = (item: AnnotatedPairCandidate) => {
    let value = item.candidate.score;
    if (!item.isOutroExit && !item.isColdStart) value += 0.25;
    if (item.isOutroExit) value -= 0.18;
    if (item.isColdStart) value -= 0.16;
    return value;
  };

  const sorted = annotated.sort((a, b) => rankScore(b) - rankScore(a));
  const picked: AnnotatedPairCandidate[] = [];
  const seen = new Set<string>();
  const push = (item: AnnotatedPairCandidate | undefined) => {
    if (!item || seen.has(item.candidateId) || picked.length >= limit) return;
    seen.add(item.candidateId);
    picked.push(item);
  };

  // Always include current candidate + best mid-song candidates + earliest exit
  // (helps prevent intermediate segment collisions on adjacent tracks).
  push(sorted.find((item) => item.isCurrent));
  for (const item of sorted.filter((x) => !x.isOutroExit && !x.isColdStart)) {
    push(item);
    if (picked.length >= Math.max(4, limit - 3)) break;
  }
  const byEarlyExit = [...sorted].sort(
    (a, b) => a.candidate.fromExitSec - b.candidate.fromExitSec,
  );
  push(byEarlyExit.find((x) => x.candidate.fromExitSec >= 20) ?? byEarlyExit[0]);
  const byLateEntry = [...sorted].sort(
    (a, b) => b.candidate.toEntrySec - a.candidate.toEntrySec,
  );
  push(byLateEntry[0]);
  for (const item of sorted) {
    push(item);
  }

  return picked;
}

export function buildAudioProducerPrompt(input: {
  feedback: string;
  candidateVersion: number;
  seams: ProducerSeamContext[];
}): string {
  const seamDescriptions = input.seams.map((seam) => ({
    transitionId: seam.transitionId,
    label: `T${seam.transitionNumber}`,
    fromSong: `${seam.fromTrackName} (${formatMmSs(seam.fromDurationSec)}, ${seam.fromBpm ? `${Math.round(seam.fromBpm)} BPM` : "BPM n/a"}, ${seam.fromKey ?? "key n/a"})`,
    toSong: `${seam.toTrackName} (${formatMmSs(seam.toDurationSec)}, ${seam.toBpm ? `${Math.round(seam.toBpm)} BPM` : "BPM n/a"}, ${seam.toKey ?? "key n/a"})`,
    userRating: seam.rating,
    audioClipAttached: seam.clipAvailable,
    current: {
      candidateId: seam.currentCandidateId,
      fromExitSec: roundSec(seam.currentFromExitSec),
      fromExitLabel: `${formatMmSs(seam.currentFromExitSec)} (${seam.fromDurationSec > 0 ? Math.round((seam.currentFromExitSec / seam.fromDurationSec) * 100) : 50}% of song)`,
      toEntrySec: roundSec(seam.currentToEntrySec),
      toEntryLabel: formatMmSs(seam.currentToEntrySec),
      durationSec: seam.currentDuration,
      style: seam.currentStyle,
      beatAlign: seam.currentBeatAlign,
    },
    measuredAudioFacts: seam.measuredQuality,
    availableLocalCandidates: seam.alternatives.map((alt) => ({
      candidateId: alt.candidateId,
      isCurrent: alt.isCurrent,
      fromExitSec: roundSec(alt.candidate.fromExitSec),
      fromExitLabel: `${formatMmSs(alt.candidate.fromExitSec)} (${Math.round(alt.exitPct)}%)`,
      toEntrySec: roundSec(alt.candidate.toEntrySec),
      toEntryLabel: formatMmSs(alt.candidate.toEntrySec),
      isOutroExit: alt.isOutroExit,
      isColdStart: alt.isColdStart,
      score: roundSec(alt.candidate.score),
      tempoFit: roundSec(alt.candidate.scores?.tempoCompatibility ?? 0.5),
      harmonicFit: roundSec(alt.candidate.scores?.harmonicCompatibility ?? 0.5),
    })),
  }));

  return [
    "You are an elite, practical music medley producer listening directly to the rendered transition preview audio clips from Draft " +
      `${input.candidateVersion} alongside the human listener's exact feedback.`,
    "",
    "LISTENER FEEDBACK:",
    `"""${input.feedback}"""`,
    "",
    "CRITICAL RULES:",
    "1. You are listening to the actual rendered audio clips attached in this request (each clip is labeled T1, T2, etc.). Ground your diagnosis in what you ACTUALLY HEAR in those clips (abrupt cuts, dead air, outro fadeouts glued to 0:00 cold intros, vocal clashes, loudness jumps, groove mismatches, AND what made praised transitions sound seamless).",
    "2. If the listener praised a transition OR rated it 'keep' (e.g. 'T4 was good'), set action='keep' and preserve its exact current candidateId, style, duration, and beatAlign so you never ruin what already worked. Use that praised seam as your sonic reference for fixing the weaker seams!",
    "3. For transitions the listener criticized OR rated 'redo', set action='revise' and pick a genuinely better replacement from `availableLocalCandidates`.",
    "   - Prefer mid-song energized exit -> mid-song energized entry candidates (`isOutroExit: false`, `isColdStart: false`) instead of song outros (>92%) or cold 0:00 starts unless the listener asked for them.",
    "   - Avoid abrupt 0.6s-1.5s cuts unless the listener specifically requested a hard cut. Prefer 4.5s-7.5s `harmonic_blend`, `smooth_blend`, `beat_aligned`, or `energy_ramp`, OR use studio magic transitions when they fit best: `baton_pass` (Demucs 4-stem instrument-by-instrument relay for close-BPM pairs), `pivot_note` (2s frozen shared-pitch portal for big tempo clashes), `ghost_room` (spectral brightness + stereo room halo morph for clashing studio tones), or `tape_brake` (analog reel-to-reel slowdown into beat-1 snap).",
    "   - Set `trimDeadAir: true` if you hear lingering silence or a dying fadeout before the handoff.",
    "4. You MUST ONLY return `candidateId` values copied verbatim from each transition's `availableLocalCandidates`. NEVER invent timestamps or IDs.",
    "5. TRACK SHARE FAIRNESS RULE: Keep song durations roughly balanced across the medley — NEVER squeeze any song (opening, middle, or closing!) into a tiny sliver (< 30s) while letting another song hog half the mix. Ensure intermediate segments have `nextTransition.fromExitSec - prevTransition.toEntrySec >= 30s` AND the closing track leaves at least `35s` remaining after `toEntrySec` whenever candidates allow.",
    "6. Return ONLY valid JSON matching the exact schema:",
    JSON.stringify({
      overallDiagnosis: "2-3 concise sentences explaining what you heard across the good and bad transitions.",
      referenceLesson: "1 sentence summarizing what made the best seam work (if any).",
      transitionDecisions: [
        {
          transitionId: "validated-transition-1",
          action: "keep | revise",
          candidateId: "exact-candidateId-from-availableLocalCandidates",
          style: "smooth_blend | harmonic_blend | beat_aligned | energy_ramp | reset_moment | dramatic_cut | baton_pass | pivot_note | ghost_room | tape_brake",
          duration: 5.0,
          beatAlign: true,
          trimDeadAir: false,
          heardIssue: "Specific thing heard in this transition's audio clip",
          plannedFix: "Exact change (or 'Kept unchanged as your reference blend')",
        },
      ],
    }),
    "",
    "TRANSITIONS & AVAILABLE LOCAL CANDIDATES:",
    JSON.stringify(seamDescriptions, null, 2),
  ].join("\n");
}

function parseProducerModelJson(rawText: string | null | undefined): ProducerModelResponse {
  const cleaned = String(rawText ?? "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  if (!cleaned) {
    throw new AudioProducerError("AI Producer returned an empty response.", 502);
  }
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(cleaned);
  } catch (cause) {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        parsedJson = JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        throw new AudioProducerError(
          "AI Producer returned malformed JSON.",
          502,
          { cause },
        );
      }
    } else {
      throw new AudioProducerError(
        "AI Producer returned non-JSON text.",
        502,
        { cause },
      );
    }
  }
  const validated = ProducerModelResponseSchema.safeParse(parsedJson);
  if (!validated.success) {
    throw new AudioProducerError(
      `AI Producer returned an invalid plan structure: ${validated.error.issues
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; ")}`,
      502,
    );
  }
  return validated.data;
}

/**
 * Compiles the model's structured decisions into a strictly valid,
 * non-overlapping, locally authoritative `ArrangementPlan`.
 * Guarantees:
 * - Every transition uses a real locally measured candidate (zero invented timestamps).
 * - User-marked `keep` seams remain byte-for-byte faithful to the current draft.
 * - Intermediate track segments never collapse/invert (auto-selects the best
 *   non-overlapping local candidate if two adjacent revisions conflict).
 * - At least one transition meaningfully changes so the next draft has a distinct planHash.
 */
export function compileValidatedProducerPlan(input: {
  sessionId: string;
  basePlan: ArrangementPlan;
  nextArrangementVersion: number;
  seams: ProducerSeamContext[];
  modelResponse: ProducerModelResponse;
}): {
  proposedPlan: ArrangementPlan;
  changes: ProducerChangeSummary[];
  expandedCandidates: TransitionScore[];
} {
  const decisionById = new Map(
    input.modelResponse.transitionDecisions.map((d) => [d.transitionId, d]),
  );

  const compiledTransitions: ArrangementPlan["transitions"] = [];
  const changes: ProducerChangeSummary[] = [];
  const expandedCandidates: TransitionScore[] = [];

  for (let i = 0; i < input.seams.length; i++) {
    const seam = input.seams[i];
    const baseTransition = input.basePlan.transitions[i];
    const modelDecision = decisionById.get(seam.transitionId);
    const prevCompiled = i > 0 ? compiledTransitions[i - 1] : null;

    // Respect explicit user "keep" rating as a hard lock
    const effectiveAction: "keep" | "revise" =
      seam.rating === "keep"
        ? "keep"
        : seam.rating === "redo"
          ? "revise"
          : modelDecision?.action ?? "keep";

    const altById = new Map(
      seam.alternatives.map((alt) => [alt.candidateId, alt]),
    );
    const currentAlt =
      altById.get(seam.currentCandidateId) ??
      seam.alternatives.find((a) => a.isCurrent) ??
      seam.alternatives[0];

    let chosenAlt =
      effectiveAction === "keep"
        ? currentAlt
        : (modelDecision && altById.get(modelDecision.candidateId)) ?? currentAlt;

    let style: TransitionStyle =
      effectiveAction === "keep"
        ? seam.currentStyle
        : (modelDecision?.style ?? seam.currentStyle);

    let duration =
      effectiveAction === "keep"
        ? seam.currentDuration
        : roundSec(
            Math.max(
              style === "dramatic_cut" ? 0.5 : 2.5,
              Math.min(10, modelDecision?.duration ?? 5),
            ),
          );

    const beatAlign =
      effectiveAction === "keep"
        ? seam.currentBeatAlign
        : (modelDecision?.beatAlign ?? style !== "dramatic_cut");

    const trimDeadAir =
      effectiveAction === "revise" && Boolean(modelDecision?.trimDeadAir);

    // Enforce intermediate segment safety: ensure `fromExitSec - prev.toEntrySec >= max(duration, prev.duration, 10)`
    if (prevCompiled) {
      const minRequiredGap = Math.max(duration, prevCompiled.duration, 10);
      const currentGap = chosenAlt.candidate.fromExitSec - prevCompiled.toEntrySec;
      if (currentGap < minRequiredGap) {
        const safeAlts = seam.alternatives.filter(
          (alt) => alt.candidate.fromExitSec - prevCompiled.toEntrySec >= minRequiredGap,
        );
        if (safeAlts.length > 0) {
          chosenAlt = safeAlts[0];
        } else {
          // Relax duration if needed to keep segment strictly positive & valid
          const positiveAlts = seam.alternatives
            .filter(
              (alt) => alt.candidate.fromExitSec - prevCompiled.toEntrySec >= 2,
            )
            .sort(
              (a, b) =>
                b.candidate.fromExitSec - a.candidate.fromExitSec,
            );
          if (positiveAlts.length > 0) {
            chosenAlt = positiveAlts[0];
          }
          const available = Math.max(
            0.5,
            chosenAlt.candidate.fromExitSec - prevCompiled.toEntrySec,
          );
          duration = Math.min(duration, Math.floor(available * 2) / 2);
        }
      }
    }

    // Enforce Track Share Fairness on the closing track: never squeeze the last
    // song into a tiny sliver when a candidate with more remaining song exists.
    const isLastSeam = i === input.seams.length - 1;
    if (isLastSeam && effectiveAction === "revise" && seam.toDurationSec > 50) {
      const remaining = seam.toDurationSec - chosenAlt.candidate.toEntrySec;
      const minClosingRoom = Math.min(35, seam.toDurationSec * 0.45);
      if (remaining < minClosingRoom) {
        const roomier = seam.alternatives.find(
          (alt) =>
            seam.toDurationSec - alt.candidate.toEntrySec >= minClosingRoom &&
            (!prevCompiled ||
              alt.candidate.fromExitSec - prevCompiled.toEntrySec >=
                Math.max(duration, prevCompiled.duration, 10)),
        );
        if (roomier) {
          chosenAlt = roomier;
        }
      }
    }

    // Clamp duration against outgoing exit and incoming track remainder
    const maxSafeFrom = Math.max(0.5, chosenAlt.candidate.fromExitSec - 0.25);
    const maxSafeTo = Math.max(
      0.5,
      seam.toDurationSec - chosenAlt.candidate.toEntrySec - 0.25,
    );
    duration = roundSec(Math.max(0.5, Math.min(duration, maxSafeFrom, maxSafeTo)));

    // If user explicitly marked "redo" or model chose "revise" but ended up
    // identical to current, enforce a meaningful musical upgrade (longer smooth
    // blend or best mid-song alternate) so the next draft truly differs!
    const isIdenticalToCurrent =
      chosenAlt.candidateId === seam.currentCandidateId &&
      style === seam.currentStyle &&
      Math.abs(duration - seam.currentDuration) < 0.05 &&
      !trimDeadAir;

    let finalAction: "keep" | "revise" = effectiveAction;
    if (finalAction === "revise" && isIdenticalToCurrent) {
      const betterMidSong = seam.alternatives.find(
        (alt) =>
          alt.candidateId !== seam.currentCandidateId &&
          !alt.isOutroExit &&
          !alt.isColdStart &&
          (!prevCompiled ||
            alt.candidate.fromExitSec - prevCompiled.toEntrySec >=
              Math.max(duration, prevCompiled.duration, 10)),
      );
      if (betterMidSong) {
        chosenAlt = betterMidSong;
      }
      if (style === "dramatic_cut" || style === "reset_moment") {
        style = "harmonic_blend";
      } else if (chosenAlt.candidateId === seam.currentCandidateId) {
        style = style === "harmonic_blend" ? "smooth_blend" : "harmonic_blend";
      }
      if (duration < 4.5 && maxSafeFrom >= 5 && maxSafeTo >= 5) {
        duration = 5;
      } else if (
        chosenAlt.candidateId === seam.currentCandidateId &&
        Math.abs(duration - seam.currentDuration) < 0.05
      ) {
        duration = roundSec(
          duration + 1 <= Math.min(10, maxSafeFrom, maxSafeTo)
            ? duration + 1
            : Math.max(2, duration - 1),
        );
      }
    }

    expandedCandidates.push(chosenAlt.candidate);

    const baseCleanNotes = (baseTransition?.notes || "Audio-Aware AI Producer transition")
      .replace(/\s*\[preset:trim_dead_air\]/gi, "")
      .trim();
    const notes = trimDeadAir
      ? `${baseCleanNotes} [preset:trim_dead_air]`.trim()
      : baseCleanNotes;

    const compiledTransition: ArrangementPlan["transitions"][number] = {
      transitionId: seam.transitionId,
      transitionCandidateId: chosenAlt.candidateId,
      fromTrackId: chosenAlt.candidate.fromTrackId,
      fromSectionId: chosenAlt.candidate.fromSectionId,
      toTrackId: chosenAlt.candidate.toTrackId,
      toSectionId: chosenAlt.candidate.toSectionId,
      fromExitSec: chosenAlt.candidate.fromExitSec,
      toEntrySec: chosenAlt.candidate.toEntrySec,
      duration,
      style,
      beatAlign,
      notes,
    };
    compiledTransitions.push(compiledTransition);

    changes.push({
      transitionId: seam.transitionId,
      transitionNumber: seam.transitionNumber,
      fromTrackName: seam.fromTrackName,
      toTrackName: seam.toTrackName,
      action: finalAction,
      heardIssue:
        modelDecision?.heardIssue ||
        (finalAction === "keep"
          ? "Sounded smooth and well-balanced."
          : "Selected for revision based on your listening feedback."),
      plannedFix:
        finalAction === "keep"
          ? "Locked unchanged as your reference transition."
          : modelDecision?.plannedFix ||
            `Updated to ${duration}s ${style.replaceAll("_", " ")} (${formatMmSs(chosenAlt.candidate.fromExitSec)} → ${formatMmSs(chosenAlt.candidate.toEntrySec)}).`,
      before: {
        fromExitSec: seam.currentFromExitSec,
        toEntrySec: seam.currentToEntrySec,
        duration: seam.currentDuration,
        style: seam.currentStyle,
      },
      after: {
        fromExitSec: chosenAlt.candidate.fromExitSec,
        toEntrySec: chosenAlt.candidate.toEntrySec,
        duration,
        style,
        trimDeadAir,
      },
    });
  }

  // Verify at least one transition actually changed compared to basePlan
  const anyChanged = changes.some(
    (c) =>
      Math.abs(c.before.fromExitSec - c.after.fromExitSec) > 0.05 ||
      Math.abs(c.before.toEntrySec - c.after.toEntrySec) > 0.05 ||
      Math.abs(c.before.duration - c.after.duration) > 0.05 ||
      c.before.style !== c.after.style ||
      c.after.trimDeadAir,
  );
  if (!anyChanged) {
    throw new AudioProducerError(
      "Your feedback kept every transition identical to the current draft. Tell the AI which seam(s) to change or mark at least one seam as Redo.",
      400,
    );
  }

  const parsedPlan = ArrangementPlanSchema.parse({
    schemaVersion: 1,
    arrangementVersion: input.nextArrangementVersion,
    projectId: input.sessionId,
    strategy: AUDIO_PRODUCER_STRATEGY_LABEL,
    orderedTrackIds: [...input.basePlan.orderedTrackIds],
    transitions: compiledTransitions,
    confidence: Math.max(0.75, input.basePlan.confidence ?? 0.8),
    warnings: [
      `Audio-Aware AI Producer revision: ${input.modelResponse.overallDiagnosis.slice(0, 220)}`,
    ],
    ...(input.basePlan.callbackFinale ? { callbackFinale: true } : {}),
  });

  return {
    proposedPlan: bindAutomaticCorrectionPolicy(parsedPlan),
    changes,
    expandedCandidates,
  };
}

export type AudioClipPayload = {
  transitionId: string;
  transitionNumber: number;
  label: string;
  audioBuffer: Buffer;
  filePath?: string;
};

export type AgyProducerRunner = (input: {
  model: string;
  prompt: string;
  clips: AudioClipPayload[];
}) => Promise<{ text: string; audioTokens: number | null }>;

export type GeminiProducerRunner = (input: {
  model: string;
  prompt: string;
  clips: AudioClipPayload[];
}) => Promise<{ text: string; audioTokens: number | null }>;

export type OpenRouterProducerRunner = (input: {
  model: string;
  prompt: string;
  clips: AudioClipPayload[];
}) => Promise<{ text: string; audioTokens: number | null }>;

/**
 * Executes the Audio-Aware AI Producer pass:
 * Prefers Antigravity CLI (`agy` → `gemini-4-neon-medium`) using account auth
 * when installed, falling back transparently to OpenRouter (`google/gemini-4-neon`)
 * and Gemini Direct (`gemini-4-neon` → `gemini-3.5-flash` → `gemini-3.8-flash` → `gemini-3.1-pro-preview`).
 */
export async function runAudioProducerDirector(input: {
  sessionId: string;
  candidate: Pick<RenderCandidate, "candidateId" | "candidateVersion">;
  basePlan: ArrangementPlan;
  nextArrangementVersion: number;
  feedback: string;
  seams: ProducerSeamContext[];
  clips: AudioClipPayload[];
  preferredProvider?: "agy" | "gemini" | "openrouter";
  agyRunner?: AgyProducerRunner;
  geminiRunner?: GeminiProducerRunner;
  openRouterRunner?: OpenRouterProducerRunner;
}): Promise<CompiledAudioProducerPlan> {
  const prompt = buildAudioProducerPrompt({
    feedback: input.feedback,
    candidateVersion: input.candidate.candidateVersion,
    seams: input.seams,
  });
  const totalAudioBytes = input.clips.reduce(
    (sum, clip) => sum + clip.audioBuffer.length,
    0,
  );

  const startedAt = Date.now();
  const attempts: Array<{
    provider: "agy-cli" | "gemini-direct" | "openrouter";
    model: string;
    run: () => Promise<{ text: string; audioTokens: number | null }>;
  }> = [];

  if (
    (!input.preferredProvider || input.preferredProvider === "agy") &&
    input.agyRunner
  ) {
    for (const model of AUDIO_PRODUCER_AGY_MODELS) {
      attempts.push({
        provider: "agy-cli",
        model,
        run: () =>
          input.agyRunner!({
            model,
            prompt,
            clips: input.clips,
          }),
      });
    }
  }

  const [primaryGeminiModel, ...secondaryGeminiModels] =
    AUDIO_PRODUCER_GEMINI_MODELS;

  if (
    (!input.preferredProvider || input.preferredProvider === "gemini") &&
    input.geminiRunner
  ) {
    attempts.push({
      provider: "gemini-direct",
      model: primaryGeminiModel,
      run: () =>
        input.geminiRunner!({
          model: primaryGeminiModel,
          prompt,
          clips: input.clips,
        }),
    });
  }
  // Prefer OpenRouter's google/gemini-4-neon right after direct gemini-4-neon
  // (before stepping down to smaller Gemini Direct Flash models) so Free Tier
  // Gemini keys still get full Gemini 4 Neon audio critique via OpenRouter.
  if (
    (!input.preferredProvider || input.preferredProvider === "openrouter") &&
    input.openRouterRunner
  ) {
    attempts.push({
      provider: "openrouter",
      model: AUDIO_PRODUCER_OPENROUTER_MODEL,
      run: () =>
        input.openRouterRunner!({
          model: AUDIO_PRODUCER_OPENROUTER_MODEL,
          prompt,
          clips: input.clips,
        }),
    });
  }
  if (
    (!input.preferredProvider || input.preferredProvider === "gemini") &&
    input.geminiRunner
  ) {
    for (const model of secondaryGeminiModels) {
      attempts.push({
        provider: "gemini-direct",
        model,
        run: () =>
          input.geminiRunner!({
            model,
            prompt,
            clips: input.clips,
          }),
      });
    }
  }
  if (
    (!input.preferredProvider || input.preferredProvider === "openrouter") &&
    input.openRouterRunner
  ) {
    attempts.push({
      provider: "openrouter",
      model: AUDIO_PRODUCER_OPENROUTER_FALLBACK_MODEL,
      run: () =>
        input.openRouterRunner!({
          model: AUDIO_PRODUCER_OPENROUTER_FALLBACK_MODEL,
          prompt,
          clips: input.clips,
        }),
    });
  }

  if (attempts.length === 0) {
    throw new AudioProducerError(
      "Audio-Aware AI Producer requires Antigravity CLI (agy), a server GEMINI_API_KEY, or OPENROUTER_API_KEY.",
      503,
    );
  }

  let lastError: unknown = null;
  for (let idx = 0; idx < attempts.length; idx++) {
    const attempt = attempts[idx];
    try {
      const result = await attempt.run();
      const modelResponse = parseProducerModelJson(result.text);
      const compiled = compileValidatedProducerPlan({
        sessionId: input.sessionId,
        basePlan: input.basePlan,
        nextArrangementVersion: input.nextArrangementVersion,
        seams: input.seams,
        modelResponse,
      });
      return {
        overallDiagnosis: modelResponse.overallDiagnosis,
        referenceLesson: modelResponse.referenceLesson ?? null,
        changes: compiled.changes,
        proposedPlan: compiled.proposedPlan,
        expandedCandidates: compiled.expandedCandidates,
        listeningReceipt: {
          provider: attempt.provider,
          model: attempt.model,
          clipsSent: input.clips.length,
          totalAudioBytes,
          audioTokens: result.audioTokens,
          latencyMs: Date.now() - startedAt,
          fallbackUsed: idx > 0,
        },
      };
    } catch (error) {
      if (error instanceof AudioProducerError && error.status === 400) {
        throw error;
      }
      lastError = error;
    }
  }

  const detail = redactSensitive(
    lastError instanceof Error ? lastError.message : String(lastError),
  ).slice(0, 400);
  throw new AudioProducerError(
    `Audio-Aware AI Producer could not complete listening analysis: ${detail}`,
    502,
    { cause: lastError },
  );
}
