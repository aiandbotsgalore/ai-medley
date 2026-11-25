export const SUPPORTED_TRANSITION_STYLES = [
  "smooth_blend",
  "beat_aligned",
  "energy_ramp",
  "harmonic_blend",
  "dramatic_cut",
  "reset_moment",
] as const;

export type SupportedTransitionStyle =
  (typeof SUPPORTED_TRANSITION_STYLES)[number];

export type TransitionStyleConfig = {
  curve1: string;
  curve2: string;
  postJoinFilters: string;
};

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
    case "mashup_layer":
      throw new Error(
        "mashup_layer is disabled until canonical timeline parity is implemented",
      );
    default:
      throw new Error(`Unsupported transition style: ${style}`);
  }
}

export function buildCanonicalAcrossfade(input: {
  leftLabel: string;
  rightLabel: string;
  outputLabel: string;
  duration: number;
  style: string;
  /** Duration of leftLabel stream in seconds so effects stay strictly scoped to the join seam. */
  leftDurationSec?: number;
}) {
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
  const s0 = seamStart.toFixed(3);
  const s1 = seamEnd.toFixed(3);
  const sh = seamHalf.toFixed(3);
  const rh = rightHalf.toFixed(3);

  const lOut = `${input.outputLabel}_lpre`;
  const rOut = `${input.outputLabel}_rpre`;
  const stages: string[] = [];
  let effectiveLeft = input.leftLabel;
  let effectiveRight = input.rightLabel;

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

  const acrossfade =
    `[${effectiveLeft}][${effectiveRight}]` +
    `acrossfade=d=${d}:curve1=${config.curve1}:curve2=${config.curve2}` +
    `${config.postJoinFilters}[${input.outputLabel}]`;
  stages.push(acrossfade);
  return stages.join(";\n");
}
