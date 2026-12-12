/**
 * Pure, deterministic dead-air and ultra-quiet tail/intro detection and trimming.
 * Ensures the medley never forces listeners through prolonged silent or whisper-quiet
 * outros, intros, or internal flatlines while keeping all source files read-only.
 */

export type EnergyPoint = {
  timeSec: number;
  energy: number;
};

export type EnergyCurveInput = Array<number | EnergyPoint>;

function normalizeEnergyCurve(
  energyCurve: EnergyCurveInput | null | undefined,
  durationSec: number,
): EnergyPoint[] {
  if (!Array.isArray(energyCurve) || energyCurve.length === 0) return [];
  const len = energyCurve.length;
  const out: EnergyPoint[] = [];
  for (let i = 0; i < len; i++) {
    const item = energyCurve[i];
    if (typeof item === "number") {
      if (Number.isFinite(item)) {
        out.push({
          timeSec: durationSec > 0 ? (i / len) * durationSec : i,
          energy: item,
        });
      }
    } else if (
      item &&
      Number.isFinite(item.timeSec) &&
      Number.isFinite(item.energy)
    ) {
      out.push({ timeSec: item.timeSec, energy: item.energy });
    }
  }
  return out.sort((a, b) => a.timeSec - b.timeSec);
}

export type SilenceSpan = {
  start?: number;
  end?: number;
  duration?: number;
};

export type DeadAirZone = {
  startSec: number;
  endSec: number;
  durationSec: number;
};

function round(value: number, digits = 2): number {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Computes the active musical energy baseline for a track (median of the top 75%
 * energy frames, ignoring pure silence so quiet intros/outros don't skew the baseline).
 */
export function computeActiveEnergyBaseline(energyCurve: EnergyPoint[]): number {
  const valid = energyCurve
    .map((pt) => pt.energy)
    .filter((v) => Number.isFinite(v) && v > 0.01);
  if (!valid.length) return 0;
  const sorted = [...valid].sort((a, b) => a - b);
  const topSlice = sorted.slice(Math.floor(sorted.length * 0.25));
  return median(topSlice.length ? topSlice : sorted);
}

/**
 * Finds low-energy / near-silent spans from a track's energy curve + FFmpeg silence events.
 * Any continuous span >= minDurationSec where energy stays below `quietRatio` of the
 * track's active musical median is treated as a dead-air / ultra-quiet zone.
 */
export function detectTrackQuietZones(input: {
  energyCurve?: EnergyCurveInput | null;
  silences?: SilenceSpan[] | null;
  durationSec: number;
  quietRatio?: number;
  minDurationSec?: number;
}): DeadAirZone[] {
  const durationSec = Math.max(0, Number(input.durationSec) || 0);
  if (durationSec <= 0) return [];
  const quietRatio = input.quietRatio ?? 0.18;
  const minDurationSec = input.minDurationSec ?? 3.0;
  const rawZones: DeadAirZone[] = [];

  for (const s of input.silences ?? []) {
    const start = Number(s.start);
    const end = Number(s.end);
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    const dur = Math.max(0, Math.min(durationSec, end) - Math.max(0, start));
    if (dur >= Math.min(2.0, minDurationSec)) {
      rawZones.push({
        startSec: round(Math.max(0, start)),
        endSec: round(Math.min(durationSec, end)),
        durationSec: round(dur),
      });
    }
  }

  const curve = normalizeEnergyCurve(input.energyCurve, durationSec);

  if (curve.length >= 4) {
    const baseline = computeActiveEnergyBaseline(curve);
    const threshold = Math.max(0.035, baseline * quietRatio);
    let spanStart: number | null = null;
    for (let i = 0; i < curve.length; i++) {
      const pt = curve[i];
      const nextTime =
        i + 1 < curve.length ? curve[i + 1].timeSec : durationSec;
      const isQuiet = pt.energy < threshold;
      if (isQuiet && spanStart === null) {
        spanStart = pt.timeSec;
      } else if (!isQuiet && spanStart !== null) {
        const dur = pt.timeSec - spanStart;
        if (dur >= minDurationSec) {
          rawZones.push({
            startSec: round(spanStart),
            endSec: round(pt.timeSec),
            durationSec: round(dur),
          });
        }
        spanStart = null;
      }
      if (isQuiet && i === curve.length - 1 && spanStart !== null) {
        const endT = Math.max(pt.timeSec, nextTime);
        const dur = endT - spanStart;
        if (dur >= minDurationSec) {
          rawZones.push({
            startSec: round(spanStart),
            endSec: round(endT),
            durationSec: round(dur),
          });
        }
      }
    }
  }

  if (!rawZones.length) return [];
  rawZones.sort((a, b) => a.startSec - b.startSec);
  const merged: DeadAirZone[] = [rawZones[0]];
  for (let i = 1; i < rawZones.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = rawZones[i];
    if (curr.startSec <= prev.endSec + 1.0) {
      prev.endSec = Math.max(prev.endSec, curr.endSec);
      prev.durationSec = round(prev.endSec - prev.startSec);
    } else {
      merged.push({ ...curr });
    }
  }
  return merged;
}

/**
 * Computes active musical start and end timestamps for a track, skipping any
 * leading dead intro (> 2s) and trimming any trailing dead/whisper-quiet outro (> 3s).
 */
export function findActiveAudioBounds(input: {
  energyCurve?: EnergyCurveInput | null;
  silences?: SilenceSpan[] | null;
  durationSec: number;
  quietRatio?: number;
}): {
  activeStartSec: number;
  activeEndSec: number;
  trimmedIntroSec: number;
  trimmedOutroSec: number;
  quietZones: DeadAirZone[];
} {
  const durationSec = Math.max(0, Number(input.durationSec) || 0);
  if (durationSec <= 6) {
    return {
      activeStartSec: 0,
      activeEndSec: durationSec,
      trimmedIntroSec: 0,
      trimmedOutroSec: 0,
      quietZones: [],
    };
  }
  const quietZones = detectTrackQuietZones({
    energyCurve: input.energyCurve,
    silences: input.silences,
    durationSec,
    quietRatio: input.quietRatio ?? 0.18,
    minDurationSec: 2.5,
  });

  let activeStartSec = 0;
  let activeEndSec = durationSec;

  const leading = quietZones.find((z) => z.startSec <= 1.5 && z.durationSec >= 2.0);
  if (leading && leading.endSec < durationSec - 10) {
    activeStartSec = Math.max(0, round(leading.endSec - 0.35));
  }

  const trailing = [...quietZones]
    .reverse()
    .find((z) => z.endSec >= durationSec - 2.5 && z.durationSec >= 3.0);
  if (trailing && trailing.startSec > activeStartSec + 10) {
    activeEndSec = Math.min(durationSec, round(trailing.startSec + 0.75));
  }

  return {
    activeStartSec,
    activeEndSec,
    trimmedIntroSec: round(activeStartSec),
    trimmedOutroSec: round(Math.max(0, durationSec - activeEndSec)),
    quietZones,
  };
}

/**
 * Computes a safe minimum outgoing exit timestamp so dead-air trimming on a middle
 * track can never pull `actualFromExitSec` earlier than the previous transition's
 * `actualToEntrySec` (plus the transition overlap and a 4-second playable margin).
 */
export function computeSafeMinExitSec(input: {
  previousToEntrySec?: number | null;
  transitionDurationSec: number;
  minSegmentSec?: number;
}): number {
  const transitionDurationSec = Number.isFinite(input.transitionDurationSec)
    ? Math.max(0, input.transitionDurationSec)
    : 0;
  const minSegmentSec =
    typeof input.minSegmentSec === "number" && Number.isFinite(input.minSegmentSec)
      ? Math.max(0, input.minSegmentSec)
      : 12;
  const hasPreviousEntry =
    typeof input.previousToEntrySec === "number" &&
    Number.isFinite(input.previousToEntrySec);
  return round(
    Math.max(
      transitionDurationSec + 2,
      hasPreviousEntry
        ? Math.max(0, input.previousToEntrySec!) + transitionDurationSec + 4
        : minSegmentSec,
    ),
  );
}

/**
 * Pulls a planned outgoing exit timestamp earlier if it lands inside or right after
 * a dead-air / ultra-quiet valley so the listener never sits through dead audio before a transition.
 */
export function trimExitBeforeDeadAir(input: {
  plannedExitSec: number;
  minExitSec: number;
  energyCurve?: EnergyCurveInput | null;
  silences?: SilenceSpan[] | null;
  durationSec: number;
  aggressive?: boolean;
}): {
  exitSec: number;
  trimmedSec: number;
  reason: string | null;
} {
  const { plannedExitSec, minExitSec, durationSec } = input;
  const quietZones = detectTrackQuietZones({
    energyCurve: input.energyCurve,
    silences: input.silences,
    durationSec,
    quietRatio: input.aggressive ? 0.25 : 0.18,
    minDurationSec: input.aggressive ? 2.5 : 3.5,
  });

  // Check if plannedExitSec falls inside or within 4s after a sustained quiet zone.
  const offending = [...quietZones]
    .reverse()
    .find(
      (z) =>
        z.startSec < plannedExitSec - 1.5 &&
        z.endSec >= plannedExitSec - 4.0 &&
        z.durationSec >= (input.aggressive ? 2.5 : 3.5),
    );

  if (!offending) {
    return { exitSec: plannedExitSec, trimmedSec: 0, reason: null };
  }

  // Pull exit back to just past the last active audio before the quiet zone starts.
  const candidateExit = round(Math.max(minExitSec, offending.startSec + 0.75));
  if (candidateExit >= plannedExitSec - 1.0) {
    return { exitSec: plannedExitSec, trimmedSec: 0, reason: null };
  }

  const trimmedSec = round(plannedExitSec - candidateExit);
  return {
    exitSec: candidateExit,
    trimmedSec,
    reason: `Trimmed ${trimmedSec.toFixed(1)}s of near-silent tail before transition (exit ${plannedExitSec.toFixed(1)}s → ${candidateExit.toFixed(1)}s).`,
  };
}

/**
 * Nudges a planned incoming entry timestamp forward if it starts inside a dead-air intro or valley.
 */
export function trimEntryPastDeadAir(input: {
  plannedEntrySec: number;
  maxEntrySec: number;
  energyCurve?: EnergyCurveInput | null;
  silences?: SilenceSpan[] | null;
  durationSec: number;
  aggressive?: boolean;
}): {
  entrySec: number;
  trimmedSec: number;
  reason: string | null;
} {
  const { plannedEntrySec, maxEntrySec, durationSec } = input;
  const quietZones = detectTrackQuietZones({
    energyCurve: input.energyCurve,
    silences: input.silences,
    durationSec,
    quietRatio: input.aggressive ? 0.25 : 0.18,
    minDurationSec: input.aggressive ? 2.0 : 3.0,
  });

  const offending = quietZones.find(
    (z) =>
      z.startSec <= plannedEntrySec + 1.5 &&
      z.endSec > plannedEntrySec + 2.0,
  );
  if (!offending) {
    return { entrySec: plannedEntrySec, trimmedSec: 0, reason: null };
  }

  const candidateEntry = round(Math.min(maxEntrySec, Math.max(0, offending.endSec - 0.35)));
  if (candidateEntry <= plannedEntrySec + 1.0) {
    return { entrySec: plannedEntrySec, trimmedSec: 0, reason: null };
  }

  const trimmedSec = round(candidateEntry - plannedEntrySec);
  return {
    entrySec: candidateEntry,
    trimmedSec,
    reason: `Skipped ${trimmedSec.toFixed(1)}s of near-silent intro at entry (${plannedEntrySec.toFixed(1)}s → ${candidateEntry.toFixed(1)}s).`,
  };
}

/**
 * Parses FFmpeg `silencedetect` stderr lines from a rendered medley into
 * internal dead-air zones (ignoring normal <= 1.5s fade-in/fade-out edges).
 */
export function detectMixDeadAirZones(
  ffmpegOutput: string,
  totalDurationSec: number,
  minInternalDurationSec = 2.5,
): {
  deadAirZones: DeadAirZone[];
  longestDeadAirSec: number;
} {
  const zones: DeadAirZone[] = [];
  let activeStart: number | null = null;

  for (const line of String(ffmpegOutput || "").split(/\r?\n/)) {
    const startMatch = line.match(/silence_start:\s*([\d.]+)/);
    if (startMatch) {
      activeStart = Number(startMatch[1]);
      continue;
    }
    const endMatch = line.match(
      /silence_end:\s*([\d.]+)\s*\|\s*silence_duration:\s*([\d.]+)/,
    );
    if (endMatch) {
      const endSec = Number(endMatch[1]);
      const durationSec = Number(endMatch[2]);
      const startSec =
        activeStart !== null && Number.isFinite(activeStart)
          ? activeStart
          : Math.max(0, endSec - durationSec);
      activeStart = null;
      if (Number.isFinite(durationSec) && durationSec >= minInternalDurationSec) {
        // Ignore tiny lead-in or fade-out edges (< 2.5s at very start/end)
        const isEdgeFade =
          (startSec < 0.5 && endSec <= 2.0) ||
          (totalDurationSec > 0 &&
            startSec >= totalDurationSec - 2.0 &&
            durationSec <= 2.5);
        if (!isEdgeFade) {
          zones.push({
            startSec: round(startSec),
            endSec: round(endSec),
            durationSec: round(durationSec),
          });
        }
      }
    }
  }

  // Handle unclosed silence_start running all the way to EOF
  if (
    activeStart !== null &&
    Number.isFinite(activeStart) &&
    totalDurationSec > activeStart
  ) {
    const tailDur = totalDurationSec - activeStart;
    if (tailDur >= minInternalDurationSec) {
      zones.push({
        startSec: round(activeStart),
        endSec: round(totalDurationSec),
        durationSec: round(tailDur),
      });
    }
  }

  const longestDeadAirSec = zones.length
    ? round(Math.max(...zones.map((z) => z.durationSec)))
    : 0;
  return { deadAirZones: zones.slice(0, 20), longestDeadAirSec };
}

export function formatTimestampMmSs(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}
