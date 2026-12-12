export const SUPPORTED_TRANSITION_STYLES = [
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
] as const;

export type SupportedTransitionStyle =
  (typeof SUPPORTED_TRANSITION_STYLES)[number];

export const BASS_SWAP_ELIGIBLE_STYLES = [
  "smooth_blend",
  "beat_aligned",
  "harmonic_blend",
] as const;

export type BassSwapEligibleStyle = (typeof BASS_SWAP_ELIGIBLE_STYLES)[number];

const BASS_SWAP_STYLE_SET = new Set<string>(BASS_SWAP_ELIGIBLE_STYLES);

export const MAX_BOUNDED_TEMPO_DELTA = 0.04;
export const MIN_TEMPO_FACTOR = 1 - MAX_BOUNDED_TEMPO_DELTA; // 0.96
export const MAX_TEMPO_FACTOR = 1 + MAX_BOUNDED_TEMPO_DELTA; // 1.04

export type TransitionStyleConfig = {
  curve1: string;
  curve2: string;
  postJoinFilters: string;
};

export type CanonicalAcrossfadeInput = {
  leftLabel: string;
  rightLabel: string;
  outputLabel: string;
  duration: number;
  style: string;
  /** Duration of leftLabel stream in seconds so effects stay strictly scoped to the join seam. */
  leftDurationSec?: number;
  /**
   * Opt-in DJ bass-swap EQ crossfade for smooth_blend / harmonic_blend / beat_aligned
   * blends with duration >= 2s. High-passes incoming sub-bass (< 150 Hz) during the
   * first half of the overlap while outgoing keeps full bass, then swaps at the midpoint.
   */
  bassSwap?: boolean;
  /**
   * Studio DJ blend mode: adds scoped filter sweeps, 2nd-order bass swap, vocal mid-pocket
   * relief, and a warm stereo echo tail strictly inside the transition window so both songs
   * genuinely weave together instead of sounding like an abrupt cut.
   */
  djBlend?: boolean;
};

export type BoundedTempoMatchInput = {
  fromBpm: number | null | undefined;
  toBpm: number | null | undefined;
  maxRatioDelta?: number;
  maxBpmGapRatio?: number;
};

export type BoundedTempoMatchResult = {
  applied: boolean;
  toTempoFactor: number;
  reason: string | null;
};

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

/**
 * Computes a bounded ±4% tempo adjustment factor for the incoming track so it aligns
 * smoothly with the outgoing track's groove (including half-time and double-time matches).
 * Returns `{ applied: false, toTempoFactor: 1, reason: null }` when BPMs are missing,
 * effectively identical, or more than `maxBpmGapRatio` (default 6%) apart.
 */
export function computeBoundedTempoMatch(
  input: BoundedTempoMatchInput,
): BoundedTempoMatchResult {
  const { fromBpm, toBpm } = input;
  if (
    typeof fromBpm !== "number" ||
    typeof toBpm !== "number" ||
    !Number.isFinite(fromBpm) ||
    !Number.isFinite(toBpm) ||
    fromBpm <= 0 ||
    toBpm <= 0
  ) {
    return { applied: false, toTempoFactor: 1, reason: null };
  }

  const maxRatioDelta = Math.min(
    MAX_BOUNDED_TEMPO_DELTA,
    Math.max(
      0,
      typeof input.maxRatioDelta === "number" && Number.isFinite(input.maxRatioDelta)
        ? input.maxRatioDelta
        : MAX_BOUNDED_TEMPO_DELTA,
    ),
  );
  const maxBpmGapRatio = Math.max(
    0,
    typeof input.maxBpmGapRatio === "number" && Number.isFinite(input.maxBpmGapRatio)
      ? input.maxBpmGapRatio
      : 0.06,
  );

  // Check native, half-time (incoming*2), and double-time (incoming*0.5) candidates.
  const candidates = [
    { multiplier: 1, label: "" },
    { multiplier: 2, label: "half-time 2x" },
    { multiplier: 0.5, label: "double-time 0.5x" },
  ].map((entry) => {
    const effectiveToBpm = toBpm * entry.multiplier;
    const gapRatio = Math.abs(effectiveToBpm - fromBpm) / fromBpm;
    const rawFactor = fromBpm / effectiveToBpm;
    return { ...entry, effectiveToBpm, gapRatio, rawFactor };
  });

  candidates.sort((a, b) => a.gapRatio - b.gapRatio);
  const best = candidates[0];

  if (best.gapRatio > maxBpmGapRatio) {
    return { applied: false, toTempoFactor: 1, reason: null };
  }

  // Already aligned within 0.1% — no time-stretching needed.
  if (Math.abs(best.rawFactor - 1) < 0.001 || maxRatioDelta === 0) {
    return { applied: false, toTempoFactor: 1, reason: null };
  }

  const minBound = Math.max(MIN_TEMPO_FACTOR, 1 - maxRatioDelta);
  const maxBound = Math.min(MAX_TEMPO_FACTOR, 1 + maxRatioDelta);
  const clampedFactor = round4(
    Math.max(minBound, Math.min(maxBound, best.rawFactor)),
  );

  if (Math.abs(clampedFactor - 1) < 0.001) {
    return { applied: false, toTempoFactor: 1, reason: null };
  }

  const modeNote = best.label ? ` (${best.label} = ${best.effectiveToBpm.toFixed(1)} BPM)` : "";
  return {
    applied: true,
    toTempoFactor: clampedFactor,
    reason: `Tempo-matched incoming ${toBpm.toFixed(1)} BPM${modeNote} toward ${fromBpm.toFixed(1)} BPM (atempo=${clampedFactor}).`,
  };
}

/**
 * Returns the rendered playback duration of a segment after applying FFmpeg `atempo`.
 */
export function computeAdjustedSegmentDuration(
  rawDurationSec: number,
  tempoFactor: number,
): number {
  if (!Number.isFinite(rawDurationSec) || rawDurationSec <= 0) {
    return 0;
  }
  if (!Number.isFinite(tempoFactor) || tempoFactor <= 0) {
    return rawDurationSec;
  }
  return rawDurationSec / tempoFactor;
}

/**
 * Builds an FFmpeg `atempo` filter expression for a bounded ±4% tempo factor,
 * or returns `null` when no tempo adjustment is needed.
 */
export function buildAtempoFilter(tempoFactor: number): string | null {
  if (!Number.isFinite(tempoFactor) || tempoFactor <= 0) {
    return null;
  }
  const clamped = round4(
    Math.max(MIN_TEMPO_FACTOR, Math.min(MAX_TEMPO_FACTOR, tempoFactor)),
  );
  if (Math.abs(clamped - 1) < 0.0005) {
    return null;
  }
  return `atempo=${clamped}`;
}

export function getTransitionStyleConfig(
  style: string,
): TransitionStyleConfig {
  switch (style) {
    case "smooth_blend":
      return { curve1: "qsin", curve2: "qsin", postJoinFilters: "" };
    case "beat_aligned":
      return { curve1: "qsin", curve2: "qsin", postJoinFilters: "" };
    case "energy_ramp":
      return {
        curve1: "qsin",
        curve2: "qsin",
        postJoinFilters: "",
      };
    case "harmonic_blend":
      return {
        curve1: "qsin",
        curve2: "qsin",
        postJoinFilters: "",
      };
    case "dramatic_cut":
      return { curve1: "hsin", curve2: "nofade", postJoinFilters: "" };
    case "reset_moment":
      return {
        curve1: "log",
        curve2: "qsin",
        postJoinFilters: "",
      };
    case "baton_pass":
    case "ghost_room":
      return {
        curve1: "qsin",
        curve2: "qsin",
        postJoinFilters: "",
      };
    case "pivot_note":
      return {
        curve1: "log",
        curve2: "qsin",
        postJoinFilters: "",
      };
    case "tape_brake":
      return {
        curve1: "hsin",
        curve2: "nofade",
        postJoinFilters: "",
      };
    case "mashup_layer":
      throw new Error(
        "mashup_layer is disabled until canonical timeline parity is implemented",
      );
    default:
      throw new Error(`Unsupported transition style: ${style}`);
  }
}

export function buildCanonicalAcrossfade(input: CanonicalAcrossfadeInput) {
  if (!(input.duration > 0 && input.duration <= 30)) {
    throw new Error("Transition duration must be greater than 0 and at most 30");
  }
  const config = getTransitionStyleConfig(input.style);
  const d = input.duration;
  const totalLeft =
    typeof input.leftDurationSec === "number" &&
    Number.isFinite(input.leftDurationSec) &&
    input.leftDurationSec >= d
      ? input.leftDurationSec
      : d;
  const seamStart = Math.max(0, totalLeft - d);
  const seamEnd = totalLeft;
  const seamHalf = seamStart + d * 0.5;
  const rightHalf = d * 0.5;
  const rightThird = d * 0.35;
  const s0 = seamStart.toFixed(3);
  const s1 = seamEnd.toFixed(3);
  const sh = seamHalf.toFixed(3);
  const rh = rightHalf.toFixed(3);
  const r3 = rightThird.toFixed(3);

  const lOut = `${input.outputLabel}_lpre`;
  const rOut = `${input.outputLabel}_rpre`;
  const stages: string[] = [];
  let effectiveLeft = input.leftLabel;
  let effectiveRight = input.rightLabel;
  let curve1 = config.curve1;
  let curve2 = config.curve2;

  const appendScopedLeftTail = (tailFilter: string) => {
    if (seamStart > 0.05) {
      const splitA = `${input.outputLabel}_sa`;
      const splitB = `${input.outputLabel}_sb`;
      const body = `${input.outputLabel}_body`;
      const tail = `${input.outputLabel}_tail`;
      stages.push(
        `[${input.leftLabel}]asplit=2[${splitA}][${splitB}]`,
        `[${splitA}]atrim=0:${s0},asetpts=PTS-STARTPTS[${body}]`,
        `[${splitB}]atrim=${s0},asetpts=PTS-STARTPTS,${tailFilter}[${tail}]`,
        `[${body}][${tail}]concat=n=2:v=0:a=1[${lOut}]`,
      );
    } else {
      stages.push(`[${input.leftLabel}]${tailFilter}[${lOut}]`);
    }
    effectiveLeft = lOut;
  };

  const useDjBlend = input.djBlend === true && d >= 1.5 && input.style !== "dramatic_cut";
  const useBassSwap =
    !useDjBlend &&
    input.bassSwap === true &&
    d >= 2 &&
    BASS_SWAP_STYLE_SET.has(input.style);

  if (useDjBlend) {
    const tailHalf = (d * 0.5).toFixed(3);
    const tailEnd = d.toFixed(3);
    switch (input.style) {
      case "harmonic_blend": {
        // Silky stereo delay wash + vocal mid-pocket carve + 2nd-order bass swap
        appendScopedLeftTail(
          `highpass=f=180:p=2:enable='between(t,${tailHalf},${tailEnd})',equalizer=f=1000:t=o:w=1.5:g=-4,aecho=0.8:0.9:220|440:0.36|0.18`,
        );
        stages.push(
          `[${input.rightLabel}]highpass=f=180:p=2:enable='between(t,0.000,${rh})',lowpass=f=4000:p=1:enable='between(t,0.000,${r3})'[${rOut}]`,
        );
        effectiveRight = rOut;
        break;
      }
      case "beat_aligned": {
        // Club DJ 2nd-order bass-swap + tight rhythmic stereo echo tail
        appendScopedLeftTail(
          `highpass=f=180:p=2:enable='between(t,${tailHalf},${tailEnd})',aecho=0.8:0.84:150|300:0.28|0.14`,
        );
        stages.push(
          `[${input.rightLabel}]highpass=f=180:p=2:enable='between(t,0.000,${rh})'[${rOut}]`,
        );
        effectiveRight = rOut;
        break;
      }
      case "energy_ramp": {
        // High-pass filter riser + tension echo wash dropping straight into full-bass incoming track
        appendScopedLeftTail(
          `highpass=f=280:p=2,aecho=0.8:0.88:140|280:0.38|0.20`,
        );
        stages.push(
          `[${input.rightLabel}]highpass=f=140:p=1:enable='between(t,0.000,${r3})'[${rOut}]`,
        );
        effectiveRight = rOut;
        break;
      }
      case "reset_moment": {
        // Lush atmospheric echo-out bridge carrying Song A's tail gently over Song B's entrance
        appendScopedLeftTail(
          `highpass=f=190:p=2,aecho=0.8:0.9:180|360:0.44|0.24`,
        );
        stages.push(
          `[${input.rightLabel}]lowpass=f=3600:p=1:enable='between(t,0.000,${r3})'[${rOut}]`,
        );
        effectiveRight = rOut;
        curve1 = "qsin";
        curve2 = "qsin";
        break;
      }
      case "smooth_blend":
      default: {
        // Warm DJ filter glide + 2nd-order sub-bass swap + subtle stereo echo glue
        appendScopedLeftTail(
          `highpass=f=170:p=2:enable='between(t,${tailHalf},${tailEnd})',aecho=0.8:0.88:190|380:0.32|0.16`,
        );
        stages.push(
          `[${input.rightLabel}]highpass=f=170:p=2:enable='between(t,0.000,${rh})',lowpass=f=3400:p=1:enable='between(t,0.000,${r3})'[${rOut}]`,
        );
        effectiveRight = rOut;
        break;
      }
    }
  } else if (useBassSwap) {
    // DJ bass-swap EQ crossfade: incoming sub-bass (< 150 Hz) is gently high-passed during
    // the 1st half of the overlap while outgoing holds full bass, then swaps at the midpoint.
    stages.push(
      `[${input.leftLabel}]highpass=f=150:p=1:enable='between(t,${sh},${s1})'[${lOut}]`,
      `[${input.rightLabel}]highpass=f=150:p=1:enable='between(t,0.000,${rh})'[${rOut}]`,
    );
    effectiveLeft = lOut;
    effectiveRight = rOut;
  } else {
    switch (input.style) {
      case "smooth_blend": {
        // Gentle sub-bass relief on the outgoing tail so two songs blend without low-end mud.
        stages.push(
          `[${input.leftLabel}]equalizer=f=100:t=o:w=1.5:g=-4:enable='between(t,${s0},${s1})'[${lOut}]`,
        );
        effectiveLeft = lOut;
        break;
      }
      case "beat_aligned": {
        // DJ bass-swap: outgoing dips bass in the 2nd half while incoming dips bass in the 1st half.
        stages.push(
          `[${input.leftLabel}]equalizer=f=110:t=o:w=1.6:g=-10:enable='between(t,${sh},${s1})'[${lOut}]`,
          `[${input.rightLabel}]equalizer=f=110:t=o:w=1.6:g=-10:enable='between(t,0.000,${rh})'[${rOut}]`,
        );
        effectiveLeft = lOut;
        effectiveRight = rOut;
        break;
      }
      case "energy_ramp": {
        // Scoped high-pass filter riser on the outgoing tail so bass drops out right before Track B hits.
        stages.push(
          `[${input.leftLabel}]highpass=f=240:enable='between(t,${s0},${s1})'[${lOut}]`,
        );
        effectiveLeft = lOut;
        break;
      }
      case "harmonic_blend": {
        // Scoped low-mid pocket cut during the overlap to avoid muddy harmonic clashing.
        stages.push(
          `[${input.leftLabel}]equalizer=f=220:t=o:w=1.6:g=-6:enable='between(t,${s0},${s1})'[${lOut}]`,
        );
        effectiveLeft = lOut;
        break;
      }
      case "reset_moment": {
        // "The Breath" echo-out tail: process ONLY the outgoing seam tail so earlier tracks & entry stay dry.
        if (seamStart > 0.05) {
          const splitA = `${input.outputLabel}_sa`;
          const splitB = `${input.outputLabel}_sb`;
          const body = `${input.outputLabel}_body`;
          const tail = `${input.outputLabel}_tail`;
          stages.push(
            `[${input.leftLabel}]asplit=2[${splitA}][${splitB}]`,
            `[${splitA}]atrim=0:${s0},asetpts=PTS-STARTPTS[${body}]`,
            `[${splitB}]atrim=${s0},asetpts=PTS-STARTPTS,highpass=f=170,aecho=0.8:0.85:160|320:0.34|0.18[${tail}]`,
            `[${body}][${tail}]concat=n=2:v=0:a=1[${lOut}]`,
          );
        } else {
          stages.push(
            `[${input.leftLabel}]highpass=f=170,aecho=0.8:0.85:160|320:0.34|0.18[${lOut}]`,
          );
        }
        effectiveLeft = lOut;
        break;
      }
      case "dramatic_cut":
      default:
        break;
    }
  }

  const acrossfade =
    `[${effectiveLeft}][${effectiveRight}]` +
    `acrossfade=d=${d}:curve1=${curve1}:curve2=${curve2}` +
    `${config.postJoinFilters}[${input.outputLabel}]`;
  stages.push(acrossfade);
  return stages.join(";\n");
}

/**
 * Convenience helper that builds a canonical acrossfade with the DJ bass-swap EQ
 * crossfade enabled for eligible blend styles (duration >= 2s).
 */
export function buildBassSwapAcrossfade(
  input: Omit<CanonicalAcrossfadeInput, "bassSwap">,
) {
  return buildCanonicalAcrossfade({ ...input, bassSwap: true });
}
