export const TRANSITION_RENDER_POLICY_VERSION = 2;
export const DEFAULT_MAX_TRANSITION_ATTENUATION_DB = 12;

export type AudioWindowLevel = {
  meanDb: number;
  maxDb: number;
};

export type TransitionLevelMatch = {
  fromGainDb: number;
  toGainDb: number;
  originalDifferenceDb: number;
  remainingDifferenceDb: number;
  limited: boolean;
};

function round(value: number, digits = 3) {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value));
}

function dbToAmplitude(db: number) {
  return 10 ** (db / 20);
}

function formatNumber(value: number) {
  const rounded = Number(value.toFixed(8));
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

export function parseAudioWindowLevel(
  output: string,
): AudioWindowLevel | null {
  const mean = output.match(/mean_volume:\s*(-?[\d.]+)\s*dB/i);
  const max = output.match(/max_volume:\s*(-?[\d.]+)\s*dB/i);
  if (!mean || !max) return null;
  const meanDb = Number(mean[1]);
  const maxDb = Number(max[1]);
  return Number.isFinite(meanDb) && Number.isFinite(maxDb)
    ? { meanDb, maxDb }
    : null;
}

/**
 * Matches the two exact handoff windows by turning down only the louder side.
 * A quiet source is never boosted, which avoids raising noise or clipping.
 */
export function computeAttenuationOnlyLevelMatch(input: {
  fromMeanDb: number;
  toMeanDb: number;
  maxAttenuationDb?: number;
}): TransitionLevelMatch {
  if (
    !Number.isFinite(input.fromMeanDb) ||
    !Number.isFinite(input.toMeanDb)
  ) {
    throw new Error("Transition window loudness must be finite");
  }
  const maximum = clamp(
    input.maxAttenuationDb ?? DEFAULT_MAX_TRANSITION_ATTENUATION_DB,
    0,
    24,
  );
  const signedDifference = input.fromMeanDb - input.toMeanDb;
  const originalDifferenceDb = round(Math.abs(signedDifference));
  const attenuation = Math.min(originalDifferenceDb, maximum);
  const fromGainDb = signedDifference > 0 ? -attenuation : 0;
  const toGainDb = signedDifference < 0 ? -attenuation : 0;
  const remainingDifferenceDb = round(
    Math.max(0, originalDifferenceDb - attenuation),
  );
  return {
    fromGainDb: round(fromGainDb),
    toGainDb: round(toGainDb),
    originalDifferenceDb,
    remainingDifferenceDb,
    limited: remainingDifferenceDb > 0,
  };
}

export function buildConstantLevelFilter(gainDb: number) {
  if (!Number.isFinite(gainDb) || gainDb > 0 || gainDb < -24) {
    throw new Error("Transition gain must be between -24 dB and 0 dB");
  }
  return `volume=${formatNumber(dbToAmplitude(gainDb))}`;
}

type EnvelopePoint = { timeSec: number; amplitude: number };

function deduplicatePoints(points: EnvelopePoint[]) {
  const sorted = [...points].sort((left, right) => left.timeSec - right.timeSec);
  const deduped: EnvelopePoint[] = [];
  for (const point of sorted) {
    const last = deduped.at(-1);
    if (last && Math.abs(last.timeSec - point.timeSec) < 0.000_001) {
      last.amplitude = point.amplitude;
    } else {
      deduped.push({ ...point });
    }
  }
  return deduped;
}

function linearExpression(
  start: EnvelopePoint,
  end: EnvelopePoint,
) {
  if (Math.abs(end.timeSec - start.timeSec) < 0.000_001) {
    return formatNumber(end.amplitude);
  }
  const delta = end.amplitude - start.amplitude;
  if (Math.abs(delta) < 0.000_001) return formatNumber(start.amplitude);
  return (
    `${formatNumber(start.amplitude)}+` +
    `(${formatNumber(delta)})*(t-${formatNumber(start.timeSec)})/` +
    `${formatNumber(end.timeSec - start.timeSec)}`
  );
}

/**
 * Keeps the measured correction steady during each crossfade, then returns
 * gently to normal level in the body of the song. This prevents a sudden
 * volume step while avoiding a whole-song gain change.
 */
export function buildSegmentLevelEnvelope(input: {
  durationSec: number;
  incomingHoldSec?: number;
  incomingGainDb?: number;
  outgoingHoldSec?: number;
  outgoingGainDb?: number;
  rampSec?: number;
}) {
  if (!Number.isFinite(input.durationSec) || input.durationSec <= 0) {
    throw new Error("Segment duration must be greater than zero");
  }
  const durationSec = input.durationSec;
  const incomingGainDb = clamp(input.incomingGainDb ?? 0, -24, 0);
  const outgoingGainDb = clamp(input.outgoingGainDb ?? 0, -24, 0);
  const incomingHoldSec = clamp(input.incomingHoldSec ?? 0, 0, durationSec);
  const outgoingHoldSec = clamp(input.outgoingHoldSec ?? 0, 0, durationSec);
  const requestedRampSec = clamp(input.rampSec ?? 4, 0.1, 30);
  const incomingAmplitude = dbToAmplitude(incomingGainDb);
  const outgoingAmplitude = dbToAmplitude(outgoingGainDb);
  const neutralAmplitude = 1;
  const hasIncomingCorrection = Math.abs(incomingGainDb) >= 0.001;
  const hasOutgoingCorrection = Math.abs(outgoingGainDb) >= 0.001;

  if (!hasIncomingCorrection && !hasOutgoingCorrection) {
    return "volume=1";
  }

  const points: EnvelopePoint[] = [
    {
      timeSec: 0,
      amplitude: hasIncomingCorrection
        ? incomingAmplitude
        : neutralAmplitude,
    },
  ];
  const availableBetweenHolds = Math.max(
    0,
    durationSec - incomingHoldSec - outgoingHoldSec,
  );
  const correctionCount =
    Number(hasIncomingCorrection) + Number(hasOutgoingCorrection);
  const allocatedRampSec =
    correctionCount > 1
      ? Math.min(requestedRampSec, availableBetweenHolds / 2)
      : Math.min(requestedRampSec, availableBetweenHolds);

  if (hasIncomingCorrection) {
    points.push({ timeSec: incomingHoldSec, amplitude: incomingAmplitude });
    points.push({
      timeSec: incomingHoldSec + allocatedRampSec,
      amplitude: neutralAmplitude,
    });
  }

  const outgoingHoldStart = Math.max(0, durationSec - outgoingHoldSec);
  if (hasOutgoingCorrection) {
    points.push({
      timeSec: Math.max(
        incomingHoldSec + (hasIncomingCorrection ? allocatedRampSec : 0),
        outgoingHoldStart - allocatedRampSec,
      ),
      amplitude: neutralAmplitude,
    });
    points.push({
      timeSec: outgoingHoldStart,
      amplitude: outgoingAmplitude,
    });
  }
  points.push({
    timeSec: durationSec,
    amplitude: hasOutgoingCorrection
      ? outgoingAmplitude
      : neutralAmplitude,
  });

  const normalized = deduplicatePoints(points);
  let expression = formatNumber(normalized.at(-1)!.amplitude);
  for (let index = normalized.length - 2; index >= 0; index--) {
    const start = normalized[index];
    const end = normalized[index + 1];
    expression =
      `if(lt(t\\,${formatNumber(end.timeSec)})\\,` +
      `${linearExpression(start, end)}\\,${expression})`;
  }
  return `volume='${expression}':eval=frame`;
}
