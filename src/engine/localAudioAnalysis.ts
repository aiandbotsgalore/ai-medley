import fs from "fs";
import path from "path";
import crypto from "crypto";
import { assertAnalysisDuration } from "../server/resourcePolicy";
import { execFile, spawn } from "child_process";
import { createRequire } from "module";
import ffmpegPath from "ffmpeg-static";
import MusicTempo from "music-tempo";
import { detectMixDeadAirZones, type DeadAirZone } from "../server/deadAirTrimmer";
import { buildTrackIntelligence } from "./medleyIntelligence";
import {
  LOCAL_ANALYZER_VERSION,
  LOCAL_ANALYSIS_HASH_ALGORITHM,
  assertValidLocalAnalysis,
  buildLocalAnalysisCacheKey,
  hashAnalysisSource,
} from "../server/analysisContract";

const require = createRequire(import.meta.url);
const TARGET_SAMPLE_RATE = 44100;
const FRAME_SIZE = 2048;
const SPECTRAL_HOP_SEC = 0.5;
const MAX_TONAL_WINDOWS = 240;

type StructuralRole =
  | "intro"
  | "verse_like"
  | "chorus_like"
  | "breakdown"
  | "build"
  | "drop"
  | "outro"
  | "unknown";

export interface LocalAnalysisV2 {
  schemaVersion: "local_audio_analysis_v2";
  analyzerVersion: string;
  baseAnalyzerVersion: string;
  createdAt: string;
  fileHash: string;
  fileHashAlgorithm: string;
  cacheKey: string;
  advancedAnalysisAvailable: boolean;
  fallbackUsed: boolean;
  engines: {
    ffmpeg: boolean;
    musicTempo: boolean;
    essentiaJs: boolean;
    internalDsp: boolean;
  };
  beatGrid: {
    bpm: number | null;
    confidence: number;
    beats: number[];
    downbeats: number[];
    tempoSegments: Array<{
      startSec: number;
      endSec: number;
      bpm: number;
      confidence: number;
    }>;
    warnings: string[];
  };
  phraseGrid: {
    meterBeats: 4;
    phraseBars: 4;
    confidence: number;
    boundaries: Array<{
      timeSec: number;
      barIndex: number;
      phraseIndex: number;
      hierarchyBars: 4 | 8 | 16;
      confidence: number;
    }>;
    warnings: string[];
  };
  onsets: {
    times: number[];
    strongTimes: number[];
    densityPerMinute: number;
    densityWindows: Array<{
      startSec: number;
      endSec: number;
      density: number;
      strongCount: number;
    }>;
    confidence: number;
    warnings: string[];
  };
  vocalActivity: {
    method: "local_voice_band_heuristic_v1";
    confidence: number;
    windows: Array<{
      startSec: number;
      endSec: number;
      presenceProbability: number;
      confidence: number;
      state: "likely_vocal" | "likely_instrumental" | "unknown";
    }>;
    warnings: string[];
  };
  spectral: {
    centroidHz: {
      average: number;
      min: number;
      max: number;
      confidence: number;
    };
    rolloffHz: {
      average: number;
      min: number;
      max: number;
      confidence: number;
    };
    flatness: { average: number; confidence: number };
    flux: { average: number; peak: number; confidence: number };
    brightness: { average: number; confidence: number };
    density: { average: number; confidence: number };
  };
  tonal: {
    chroma: number[];
    keyEstimate: string | null;
    scale: "major" | "minor" | null;
    confidence: number;
    source: "internal_chroma" | "essentia" | "unavailable";
    timeline: {
      method: "bounded_local_chroma_v1";
      confidence: number;
      windows: Array<{
        startSec: number;
        endSec: number;
        chroma: number[];
        keyEstimate: string | null;
        scale: "major" | "minor" | null;
        keyConfidence: number;
        chordEstimate: string | null;
        chordConfidence: number;
        stability: number;
        changeStrength: number;
        confidence: number;
      }>;
      warnings: string[];
    };
    warnings: string[];
  };
  loudness: {
    rmsWindows: Array<{
      startSec: number;
      endSec: number;
      rms: number;
      peak: number;
    }>;
    integratedRms: number;
    peak: number;
    dynamicRange: number;
    confidence: number;
  };
  segments: Array<{
    startSec: number;
    endSec: number;
    labels: Array<
      | "intro_candidate"
      | "first_strong_entrance"
      | "chorus_like_candidate"
      | "verse_like_candidate"
      | "breakdown_or_reset_candidate"
      | "pre_finale_build_candidate"
      | "drop_candidate"
      | "structural_unknown_candidate"
      | "finale_candidate"
      | "clean_exit_candidate"
      | "beat_aligned_candidate"
      | "phrase_aligned_candidate"
      | "instrumental_transition_candidate"
    >;
    confidence: number;
    reason: string;
    beatAligned: boolean;
    nearestBeatSec: number | null;
    phraseAligned: boolean;
    nearestPhraseBoundarySec: number | null;
    phraseBoundaryConfidence: number;
    vocalPresenceProbability: number;
    vocalConfidence: number;
    vocalState: "likely_vocal" | "likely_instrumental" | "unknown";
    structuralRole: StructuralRole;
    structuralRoleConfidence: number;
    structuralRoleScores: Record<StructuralRole, number>;
    localKeyEstimate: string | null;
    localScale: "major" | "minor" | null;
    localKeyConfidence: number;
    localChordEstimate: string | null;
    localChordConfidence: number;
    harmonicStability: number;
    harmonicChangeStrength: number;
    energy: number;
    spectralBrightness: number;
    onsetDensity: number;
    warnings: string[];
  }>;
  quality: {
    clippingRisk: number;
    lowSignalRisk: number;
    warnings: string[];
  };
}

interface BasicAnalysis {
  source: string;
  duration: number;
  bitrate: number | null;
  sampleRate: number | null;
  meanVolumeDb: number | null;
  maxVolumeDb: number | null;
  silence: Array<{ start?: number; end?: number; duration?: number }>;
  estimatedBpm: number | null;
  energyCurve: number[];
  candidateSections: Array<{ start: number; end: number; energy: number }>;
  localAnalysisV2: LocalAnalysisV2;
}

function round(value: number, places = 3) {
  const scale = 10 ** places;
  return Math.round(value * scale) / scale;
}

function clamp01(value: number) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function average(values: number[]) {
  return values.length
    ? values.reduce((sum, value) => sum + value, 0) / values.length
    : 0;
}

function standardDeviation(values: number[]) {
  if (values.length < 2) return 0;
  const avg = average(values);
  return Math.sqrt(average(values.map((value) => (value - avg) ** 2)));
}

function minMaxAverage(values: number[]) {
  const finite = values.filter(Number.isFinite);
  if (!finite.length) return { average: 0, min: 0, max: 0 };
  return {
    average: round(average(finite)),
    min: round(Math.min(...finite)),
    max: round(Math.max(...finite)),
  };
}

export class AnalysisProcessError extends Error {
  constructor(
    message: string,
    readonly operation: string,
    readonly code: string | number | null,
  ) {
    super(message);
    this.name = "AnalysisProcessError";
  }
}

function abortError() {
  return new DOMException("Audio analysis cancelled", "AbortError");
}

function execFfmpeg(
  args: string[],
  timeout = 30000,
  signal?: AbortSignal,
  operation = "ffmpeg",
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    let settled = false;
    const proc = execFile(
      ffmpegPath!,
      args,
      { timeout, windowsHide: true },
      (err, stdout, stderr) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener("abort", onAbort);
        const output = `${stdout || ""}${stderr || ""}`;
        if (err) {
          reject(
            new AnalysisProcessError(
              `${operation} failed${err.killed ? " or timed out" : ""}`,
              operation,
              (err as any).code ?? null,
            ),
          );
          return;
        }
        resolve(output);
      },
    );
    const onAbort = () => {
      if (settled) return;
      settled = true;
      proc.kill("SIGKILL");
      reject(abortError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function parseDuration(output: string) {
  const match = output.match(/Duration:\s*(\d+):(\d+):(\d+)\.(\d+)/);
  if (!match) return 0;
  return (
    parseInt(match[1]) * 3600 +
    parseInt(match[2]) * 60 +
    parseInt(match[3]) +
    parseInt(match[4]) / 100
  );
}

function extractNumber(output: string, pattern: RegExp) {
  const match = output.match(pattern);
  return match ? Number(match[1]) : null;
}

function parseSilences(output: string) {
  const events: Array<{ start?: number; end?: number; duration?: number }> = [];
  let active: { start?: number; end?: number; duration?: number } | null = null;

  for (const line of output.split(/\r?\n/)) {
    const start = line.match(/silence_start:\s*([\d.]+)/);
    if (start) {
      active = { start: Number(start[1]) };
      continue;
    }

    const end = line.match(
      /silence_end:\s*([\d.]+)\s*\|\s*silence_duration:\s*([\d.]+)/,
    );
    if (end) {
      events.push({
        ...(active || {}),
        end: Number(end[1]),
        duration: Number(end[2]),
      });
      active = null;
    }
  }

  return events.slice(0, 40);
}

function readFloat32File(filePath: string) {
  const raw = fs.readFileSync(filePath);
  return new Float32Array(
    raw.buffer,
    raw.byteOffset,
    Math.floor(raw.byteLength / 4),
  );
}

function decodeMonoFloatToBuffer(
  args: string[],
  timeout = 90000,
  signal?: AbortSignal,
  operation = "decode PCM",
): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    let settled = false;
    const proc = spawn(ffmpegPath!, args, {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const stdoutChunks: Buffer[] = [];
    let stderr = "";
    let totalBytes = 0;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      proc.kill("SIGKILL");
      reject(new AnalysisProcessError(`${operation} timed out`, operation, null));
    }, timeout);

    proc.stdout.on("data", (chunk: Buffer) => {
      stdoutChunks.push(chunk);
      totalBytes += chunk.length;
    });

    proc.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });

    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      proc.kill("SIGKILL");
      reject(abortError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    proc.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      if (code !== 0) {
        reject(
          new AnalysisProcessError(
            `${operation} failed with exit code ${code}: ${stderr}`,
            operation,
            code,
          ),
        );
        return;
      }
      const combined = Buffer.concat(stdoutChunks, totalBytes);
      if (combined.byteLength === 0) {
        reject(
          new AnalysisProcessError(`${operation} produced no frames`, operation, null),
        );
        return;
      }
      const floatCount = Math.floor(combined.byteLength / 4);
      // Copy into aligned Float32Array
      const aligned = new Float32Array(floatCount);
      const sourceView = new Float32Array(
        combined.buffer,
        combined.byteOffset,
        floatCount,
      );
      aligned.set(sourceView);
      resolve(aligned);
    });

    proc.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      reject(
        new AnalysisProcessError(
          `${operation} spawn error: ${err.message}`,
          operation,
          null,
        ),
      );
    });
  });
}

async function decodeMonoFloat(
  filePath: string,
  _workDir: string,
  signal?: AbortSignal,
) {
  return decodeMonoFloatToBuffer(
    [
      "-hide_banner",
      "-i",
      filePath,
      "-ac",
      "1",
      "-ar",
      String(TARGET_SAMPLE_RATE),
      "-f",
      "f32le",
      "-acodec",
      "pcm_f32le",
      "pipe:1",
    ],
    90000,
    signal,
    "decode PCM",
  );
}

function computeEnergy(raw: Float32Array, duration: number) {
  if (raw.length < 2 || duration <= 0) {
    return {
      energyCurve: [] as number[],
      candidateSections: [] as Array<{
        start: number;
        end: number;
        energy: number;
      }>,
    };
  }

  const frameCount = 120;
  const frameSize = Math.max(1, Math.floor(raw.length / frameCount));
  const energies: number[] = [];

  for (let i = 0; i < frameCount && i * frameSize < raw.length; i++) {
    let sumSquares = 0;
    let peak = 0;
    const start = i * frameSize;
    const end = Math.min(raw.length, start + frameSize);
    for (let j = start; j < end; j++) {
      const abs = Math.abs(raw[j]);
      peak = Math.max(peak, abs);
      sumSquares += abs * abs;
    }
    const rms = Math.sqrt(sumSquares / Math.max(1, end - start));
    energies.push(Math.max(rms, peak * 0.65));
  }

  const maxEnergy = Math.max(...energies, 0.0001);
  const normalized = energies.map((value) =>
    Math.round((value / maxEnergy) * 100),
  );
  const frameSeconds = duration / normalized.length;
  const sections = normalized
    .map((energy, index) => ({
      start: Math.max(0, Number((index * frameSeconds).toFixed(1))),
      end: Number(((index + 1) * frameSeconds).toFixed(1)),
      energy,
    }))
    .filter((section) => section.energy >= 75)
    .sort((a, b) => b.energy - a.energy)
    .slice(0, 8)
    .sort((a, b) => a.start - b.start);

  return { energyCurve: normalized, candidateSections: sections };
}

function hanning(size: number) {
  return Array.from(
    { length: size },
    (_, index) => 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / (size - 1)),
  );
}

function fftMagnitude(samples: number[]) {
  const n = samples.length;
  const real = samples.slice();
  const imag = new Array(n).fill(0);

  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [real[i], real[j]] = [real[j], real[i]];
      [imag[i], imag[j]] = [imag[j], imag[i]];
    }
  }

  for (let len = 2; len <= n; len <<= 1) {
    const angle = (-2 * Math.PI) / len;
    const wlenReal = Math.cos(angle);
    const wlenImag = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let wReal = 1;
      let wImag = 0;
      for (let j = 0; j < len / 2; j++) {
        const uReal = real[i + j];
        const uImag = imag[i + j];
        const vReal =
          real[i + j + len / 2] * wReal - imag[i + j + len / 2] * wImag;
        const vImag =
          real[i + j + len / 2] * wImag + imag[i + j + len / 2] * wReal;
        real[i + j] = uReal + vReal;
        imag[i + j] = uImag + vImag;
        real[i + j + len / 2] = uReal - vReal;
        imag[i + j + len / 2] = uImag - vImag;
        const nextReal = wReal * wlenReal - wImag * wlenImag;
        wImag = wReal * wlenImag + wImag * wlenReal;
        wReal = nextReal;
      }
    }
  }

  return real
    .slice(0, n / 2)
    .map((value, index) =>
      Math.sqrt(value * value + imag[index] * imag[index]),
    );
}

function spectralStats(magnitudes: number[], sampleRate: number) {
  const nyquist = sampleRate / 2;
  const binHz = nyquist / Math.max(1, magnitudes.length);
  const total = magnitudes.reduce((sum, value) => sum + value, 0) || 1e-12;
  const centroid =
    magnitudes.reduce((sum, value, index) => sum + value * index * binHz, 0) /
    total;
  let cumulative = 0;
  let rolloff = 0;
  for (let i = 0; i < magnitudes.length; i++) {
    cumulative += magnitudes[i];
    if (cumulative >= total * 0.85) {
      rolloff = i * binHz;
      break;
    }
  }
  const nonzero = magnitudes.map((value) => Math.max(value, 1e-12));
  const flatness = Math.exp(average(nonzero.map(Math.log))) / average(nonzero);
  return { centroid, rolloff, flatness };
}

function bandEnergyRatio(
  magnitudes: number[],
  sampleRate: number,
  minimumHz: number,
  maximumHz: number,
) {
  const binHz = sampleRate / 2 / Math.max(1, magnitudes.length);
  const total = magnitudes.reduce((sum, value) => sum + value, 0) || 1e-12;
  const band = magnitudes.reduce((sum, value, index) => {
    const frequency = index * binHz;
    return frequency >= minimumHz && frequency <= maximumHz
      ? sum + value
      : sum;
  }, 0);
  return clamp01(band / total);
}

function harmonicRichness(magnitudes: number[], sampleRate: number) {
  const binHz = sampleRate / 2 / Math.max(1, magnitudes.length);
  const peak = Math.max(...magnitudes, 1e-12);
  let localPeaks = 0;
  for (let index = 2; index < magnitudes.length - 2; index++) {
    const frequency = index * binHz;
    if (frequency < 180 || frequency > 4200) continue;
    if (
      magnitudes[index] >= peak * 0.055 &&
      magnitudes[index] > magnitudes[index - 1] &&
      magnitudes[index] >= magnitudes[index + 1]
    ) {
      localPeaks += 1;
    }
  }
  return clamp01((localPeaks - 2) / 12);
}

function pitchClassForFrequency(freq: number) {
  if (freq < 80 || freq > 5000) return null;
  const midi = Math.round(69 + 12 * Math.log2(freq / 440));
  return ((midi % 12) + 12) % 12;
}

function analyzeSpectral(raw: Float32Array, duration: number) {
  const hop = Math.max(1, Math.floor(TARGET_SAMPLE_RATE * SPECTRAL_HOP_SEC));
  const window = hanning(FRAME_SIZE);
  const centroids: number[] = [];
  const rolloffs: number[] = [];
  const flatnesses: number[] = [];
  const fluxes: number[] = [];
  const frames: Array<{
    startSec: number;
    endSec: number;
    rms: number;
    centroidHz: number;
    flatness: number;
    voiceBandRatio: number;
    harmonicRichness: number;
    chroma: number[];
  }> = [];
  const chroma = new Array(12).fill(0);
  let previous: number[] | null = null;

  for (let offset = 0; offset + FRAME_SIZE < raw.length; offset += hop) {
    const frame = new Array(FRAME_SIZE);
    for (let i = 0; i < FRAME_SIZE; i++) frame[i] = raw[offset + i] * window[i];
    const magnitudes = fftMagnitude(frame);
    const stats = spectralStats(magnitudes, TARGET_SAMPLE_RATE);
    const frameChroma = new Array(12).fill(0);
    const binHz = TARGET_SAMPLE_RATE / 2 / Math.max(1, magnitudes.length);
    for (let i = 1; i < magnitudes.length; i++) {
      const pitchClass = pitchClassForFrequency(i * binHz);
      if (pitchClass === null) continue;
      frameChroma[pitchClass] += magnitudes[i];
      chroma[pitchClass] += magnitudes[i];
    }
    const frameChromaMax = Math.max(...frameChroma, 1e-12);
    const normalizedFrameChroma = frameChroma.map((value) =>
      round(value / frameChromaMax),
    );
    centroids.push(stats.centroid);
    rolloffs.push(stats.rolloff);
    flatnesses.push(stats.flatness);
    frames.push({
      startSec: round(offset / TARGET_SAMPLE_RATE, 3),
      endSec: round(
        Math.min(duration, (offset + hop) / TARGET_SAMPLE_RATE),
        3,
      ),
      rms: round(
        Math.sqrt(average(frame.map((sample) => sample * sample))),
        5,
      ),
      centroidHz: round(stats.centroid, 1),
      flatness: round(stats.flatness, 5),
      voiceBandRatio: round(
        bandEnergyRatio(magnitudes, TARGET_SAMPLE_RATE, 250, 4_000),
      ),
      harmonicRichness: round(
        harmonicRichness(magnitudes, TARGET_SAMPLE_RATE),
      ),
      chroma: normalizedFrameChroma,
    });

    const norm = magnitudes.map(
      (value) => value / (Math.max(...magnitudes) || 1),
    );
    if (previous) {
      fluxes.push(
        Math.sqrt(
          average(
            norm.map(
              (value, index) => Math.max(0, value - previous![index]) ** 2,
            ),
          ),
        ),
      );
    }
    previous = norm;

  }

  const centroidStats = minMaxAverage(centroids);
  const rolloffStats = minMaxAverage(rolloffs);
  const fluxAverage = average(fluxes);
  const fluxPeak = Math.max(...fluxes, 0);
  const brightness = clamp01(
    (centroidStats.average / 4500) * 0.7 + (rolloffStats.average / 11000) * 0.3,
  );
  const density = clamp01(fluxAverage * 3 + average(flatnesses) * 0.4);
  const chromaMax = Math.max(...chroma, 1e-12);
  const normalizedChroma = chroma.map((value) => round(value / chromaMax));

  return {
    centroidStats,
    rolloffStats,
    flatnessAverage: round(average(flatnesses)),
    fluxAverage: round(fluxAverage),
    fluxPeak: round(fluxPeak),
    brightness: round(brightness),
    density: round(density),
    chroma: normalizedChroma,
    frameCount: centroids.length,
    confidence: duration > 0 && centroids.length >= 8 ? 0.72 : 0.25,
    fluxes,
    frames,
  };
}

function buildPhraseGrid(
  beats: number[],
  duration: number,
  tempoConfidence: number,
): LocalAnalysisV2["phraseGrid"] {
  const meterBeats = 4 as const;
  const phraseBars = 4 as const;
  const phraseBeats = meterBeats * phraseBars;
  const confidence = round(
    beats.length >= phraseBeats
      ? clamp01(tempoConfidence * 0.68)
      : clamp01(tempoConfidence * 0.35),
  );
  const boundaries = beats
    .filter((_beat, index) => index % phraseBeats === 0)
    .map((timeSec, phraseIndex) => {
      const barIndex = phraseIndex * phraseBars;
      const hierarchyBars: 4 | 8 | 16 =
        barIndex % 16 === 0 ? 16 : barIndex % 8 === 0 ? 8 : 4;
      return {
        timeSec: round(Math.max(0, Math.min(duration, timeSec)), 3),
        barIndex,
        phraseIndex,
        hierarchyBars,
        confidence: round(
          Math.min(
            0.86,
            confidence +
              (hierarchyBars === 16
                ? 0.1
                : hierarchyBars === 8
                  ? 0.05
                  : 0),
          ),
        ),
      };
    })
    .filter(
      (boundary, index, list) =>
        boundary.timeSec <= duration &&
        (index === 0 || boundary.timeSec > list[index - 1].timeSec),
    )
    .slice(0, 96);
  return {
    meterBeats,
    phraseBars,
    confidence,
    boundaries,
    warnings: [
      "phrase_boundaries_are_inferred_from_tempo_grid",
      "bar_phase_is_not_musicologically_confirmed",
      confidence < 0.4 ? "phrase_grid_confidence_low" : "",
    ].filter(Boolean),
  };
}

function buildVocalActivity(
  frames: ReturnType<typeof analyzeSpectral>["frames"],
  duration: number,
): LocalAnalysisV2["vocalActivity"] {
  const windowSec = 4;
  const windows: LocalAnalysisV2["vocalActivity"]["windows"] = [];
  for (let startSec = 0; startSec < duration; startSec += windowSec) {
    const endSec = Math.min(duration, startSec + windowSec);
    const selected = frames.filter(
      (frame) => frame.startSec < endSec && frame.endSec > startSec,
    );
    if (!selected.length) continue;
    const frameProbabilities = selected.map((frame) => {
      const audible = clamp01((frame.rms - 0.004) / 0.045);
      const voiceBand = clamp01((frame.voiceBandRatio - 0.32) / 0.5);
      const shapedFlatness = clamp01(
        1 - Math.abs(frame.flatness - 0.12) / 0.16,
      );
      const voiceCentroid = clamp01(
        1 - Math.abs(frame.centroidHz - 1_850) / 2_500,
      );
      return clamp01(
        voiceBand * 0.3 +
          frame.harmonicRichness * 0.28 +
          shapedFlatness * 0.2 +
          voiceCentroid * 0.12 +
          audible * 0.1,
      );
    });
    const presenceProbability = round(average(frameProbabilities));
    const evidenceCoverage = clamp01(selected.length / (windowSec / SPECTRAL_HOP_SEC));
    const averageRms = average(selected.map((frame) => frame.rms));
    const confidence = round(
      clamp01(
        Math.min(
          0.68,
          evidenceCoverage * 0.38 +
            clamp01(averageRms / 0.06) * 0.16 +
            Math.abs(presenceProbability - 0.5) * 0.28,
        ),
      ),
    );
    const state =
      confidence < 0.4 || (presenceProbability > 0.35 && presenceProbability < 0.62)
        ? "unknown"
        : presenceProbability >= 0.62
          ? "likely_vocal"
          : "likely_instrumental";
    windows.push({
      startSec: round(startSec, 3),
      endSec: round(endSec, 3),
      presenceProbability,
      confidence,
      state,
    });
  }
  return {
    method: "local_voice_band_heuristic_v1",
    confidence: round(average(windows.map((window) => window.confidence))),
    windows,
    warnings: [
      "vocal_presence_is_local_estimate_not_source_separation",
      "lyrics_and_singer_identity_are_not_detected",
      windows.length ? "" : "vocal_activity_unavailable",
    ].filter(Boolean),
  };
}

export function findNearestVocalRestBoundary(
  vocalActivity: LocalAnalysisV2["vocalActivity"],
  targetSec: number,
  searchWindowSec = 2.0,
): { timeSec: number; adjusted: boolean; presenceProbability: number } {
  if (!vocalActivity?.windows?.length || targetSec <= 0) {
    return { timeSec: targetSec, adjusted: false, presenceProbability: 0 };
  }
  const minTime = Math.max(0, targetSec - searchWindowSec);
  const maxTime = targetSec + searchWindowSec;
  const candidateWindows = vocalActivity.windows.filter(
    (w) => w.endSec >= minTime && w.startSec <= maxTime,
  );
  if (!candidateWindows.length) {
    return { timeSec: targetSec, adjusted: false, presenceProbability: 0 };
  }

  const targetWindow =
    candidateWindows.find(
      (w) => w.startSec <= targetSec && w.endSec >= targetSec,
    ) || candidateWindows[0];

  if (targetWindow.presenceProbability <= 0.35) {
    return {
      timeSec: targetSec,
      adjusted: false,
      presenceProbability: targetWindow.presenceProbability,
    };
  }

  let bestWindow = candidateWindows[0];
  for (const win of candidateWindows) {
    if (win.presenceProbability < bestWindow.presenceProbability) {
      bestWindow = win;
    }
  }

  if (
    bestWindow.presenceProbability <= 0.45 &&
    bestWindow.presenceProbability < targetWindow.presenceProbability - 0.15
  ) {
    const distToStart = Math.abs(bestWindow.startSec - targetSec);
    const distToEnd = Math.abs(bestWindow.endSec - targetSec);
    const snappedTime = distToStart <= distToEnd ? bestWindow.startSec : bestWindow.endSec;
    return {
      timeSec: Math.max(0, Number(snappedTime.toFixed(3))),
      adjusted: true,
      presenceProbability: bestWindow.presenceProbability,
    };
  }

  return {
    timeSec: targetSec,
    adjusted: false,
    presenceProbability: targetWindow.presenceProbability,
  };
}

function isRelativeKeyPair(
  a: { keyIndex: number; scale: "major" | "minor" },
  b: { keyIndex: number; scale: "major" | "minor" },
) {
  if (a.scale === b.scale) return false;
  const minorIdx = a.scale === "minor" ? a.keyIndex : b.keyIndex;
  const majorIdx = a.scale === "major" ? a.keyIndex : b.keyIndex;
  return (minorIdx + 3) % 12 === majorIdx;
}

function estimateKey(chroma: number[]) {
  const keys = [
    "C",
    "C#",
    "D",
    "D#",
    "E",
    "F",
    "F#",
    "G",
    "G#",
    "A",
    "A#",
    "B",
  ];
  const major = [
    6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88,
  ];
  const minor = [
    6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17,
  ];
  const chromaSpread = Math.max(...chroma) - Math.min(...chroma);
  if (chromaSpread <= 1e-6) {
    return { keyEstimate: null, scale: null, confidence: 0.12 };
  }

  const scores: Array<{
    keyIndex: number;
    key: string;
    scale: "major" | "minor";
    score: number;
  }> = [];
  const centeredChroma = chroma.map((value) => value - average(chroma));

  for (let root = 0; root < 12; root++) {
    for (const [scale, profile] of [
      ["major", major],
      ["minor", minor],
    ] as const) {
      const centeredProfile = profile.map((value) => value - average(profile));
      const score = centeredChroma.reduce((sum, value, index) => {
        const profileIndex = (index - root + 12) % 12;
        return sum + value * centeredProfile[profileIndex];
      }, 0);
      scores.push({ keyIndex: root, key: keys[root], scale, score });
    }
  }

  scores.sort((a, b) => b.score - a.score);
  const best = scores[0];
  const second = scores[1];
  if (!best || best.score <= 0) {
    return { keyEstimate: null, scale: null, confidence: 0.12 };
  }
  const secondDistinct =
    scores.find((candidate, index) => index > 0 && !isRelativeKeyPair(best, candidate)) ??
    second;
  const rawSeparation = clamp01(
    (best.score - second.score) / (Math.abs(best.score) + 1e-6),
  );
  const distinctSeparation = clamp01(
    (best.score - secondDistinct.score) / (Math.abs(best.score) + 1e-6),
  );
  if (rawSeparation < 0.015 && distinctSeparation < 0.04) {
    return { keyEstimate: null, scale: null, confidence: 0.12 };
  }
  const confidence = round(
    clamp01(Math.min(0.84, rawSeparation * 0.55 + distinctSeparation * 0.45 + 0.16)),
  );
  return {
    keyEstimate: `${best.key} ${best.scale}`,
    scale: best.scale,
    confidence,
  };
}

function cosineSimilarity(left: number[], right: number[]) {
  const length = Math.min(left.length, right.length);
  let dot = 0;
  let leftMagnitude = 0;
  let rightMagnitude = 0;
  for (let index = 0; index < length; index++) {
    dot += left[index] * right[index];
    leftMagnitude += left[index] ** 2;
    rightMagnitude += right[index] ** 2;
  }
  if (leftMagnitude <= 1e-12 || rightMagnitude <= 1e-12) return 0;
  return clamp01(dot / Math.sqrt(leftMagnitude * rightMagnitude));
}

function estimateChord(chroma: number[]) {
  const names = [
    "C",
    "C#",
    "D",
    "D#",
    "E",
    "F",
    "F#",
    "G",
    "G#",
    "A",
    "A#",
    "B",
  ];
  const normalizedTotal = chroma.reduce((sum, value) => sum + value, 0);
  if (normalizedTotal <= 1e-6) {
    return { chordEstimate: null, confidence: 0 };
  }
  const normalized = chroma.map((value) => value / normalizedTotal);
  const candidates: Array<{
    chordEstimate: string;
    score: number;
  }> = [];
  for (let root = 0; root < 12; root++) {
    for (const [suffix, third] of [
      ["", 4],
      ["m", 3],
    ] as const) {
      const triad = new Set([root, (root + third) % 12, (root + 7) % 12]);
      const triadEnergy = normalized.reduce(
        (sum, value, index) => sum + (triad.has(index) ? value : 0),
        0,
      );
      const rootEnergy = normalized[root];
      const thirdEnergy = normalized[(root + third) % 12];
      const fifthEnergy = normalized[(root + 7) % 12];
      const balance =
        Math.min(rootEnergy, thirdEnergy, fifthEnergy) /
        Math.max(rootEnergy, thirdEnergy, fifthEnergy, 1e-6);
      candidates.push({
        chordEstimate: `${names[root]}${suffix}`,
        score: triadEnergy * 0.82 + balance * 0.18,
      });
    }
  }
  candidates.sort((left, right) => right.score - left.score);
  const best = candidates[0];
  const second = candidates[1];
  const margin = Math.max(0, best.score - second.score);
  const confidence = clamp01(
    (best.score - 0.42) * 1.25 + margin * 2.5,
  );
  return {
    chordEstimate: confidence >= 0.16 ? best.chordEstimate : null,
    confidence: round(Math.min(0.76, confidence)),
  };
}

function buildTonalTimeline(
  frames: ReturnType<typeof analyzeSpectral>["frames"],
  duration: number,
): LocalAnalysisV2["tonal"]["timeline"] {
  const windowSec = duration <= 30 ? 4 : 8;
  const minimumHopSec = Math.max(windowSec, duration / MAX_TONAL_WINDOWS);
  const hopSec = Math.max(windowSec, Math.ceil(minimumHopSec * 10) / 10);
  const windows: LocalAnalysisV2["tonal"]["timeline"]["windows"] = [];
  let previousChroma: number[] | null = null;

  for (
    let startSec = 0;
    startSec < duration && windows.length < MAX_TONAL_WINDOWS;
    startSec += hopSec
  ) {
    const endSec = Math.min(duration, startSec + windowSec);
    const selected = frames.filter(
      (frame) =>
        frame.startSec < endSec &&
        frame.endSec > startSec &&
        frame.rms >= 0.001,
    );
    const totalWeight = selected.reduce(
      (sum, frame) => sum + Math.max(0.001, frame.rms),
      0,
    );
    const chroma = Array.from({ length: 12 }, (_, pitchClass) =>
      round(
        selected.reduce(
          (sum, frame) =>
            sum +
            frame.chroma[pitchClass] * Math.max(0.001, frame.rms),
          0,
        ) / Math.max(1e-6, totalWeight),
      ),
    );
    const chromaMax = Math.max(...chroma, 1e-12);
    const normalizedChroma = chroma.map((value) =>
      round(value / chromaMax),
    );
    const key = estimateKey(normalizedChroma);
    const chord = estimateChord(normalizedChroma);
    const stability = selected.length
      ? round(
          average(
            selected.map((frame) =>
              cosineSimilarity(frame.chroma, normalizedChroma),
            ),
          ),
        )
      : 0;
    const changeStrength = previousChroma
      ? round(1 - cosineSimilarity(previousChroma, normalizedChroma))
      : 0;
    const coverage = clamp01(
      selected.length / Math.max(1, windowSec / SPECTRAL_HOP_SEC),
    );
    const averageRms = average(selected.map((frame) => frame.rms));
    const evidenceConfidence = clamp01(
      coverage * 0.45 +
        clamp01(averageRms / 0.06) * 0.2 +
        stability * 0.2 +
        Math.max(key.confidence, chord.confidence) * 0.15,
    );
    const confidence = round(Math.min(0.82, evidenceConfidence));
    const keyConfidence = round(
      Math.min(confidence, key.keyEstimate ? key.confidence : 0),
    );
    const chordConfidence = round(
      Math.min(confidence, chord.chordEstimate ? chord.confidence : 0),
    );
    windows.push({
      startSec: round(startSec, 3),
      endSec: round(endSec, 3),
      chroma: normalizedChroma,
      keyEstimate: keyConfidence >= 0.2 ? key.keyEstimate : null,
      scale: keyConfidence >= 0.2 ? key.scale : null,
      keyConfidence,
      chordEstimate:
        chordConfidence >= 0.18 ? chord.chordEstimate : null,
      chordConfidence,
      stability,
      changeStrength,
      confidence,
    });
    previousChroma = normalizedChroma;
  }

  return {
    method: "bounded_local_chroma_v1",
    confidence: round(average(windows.map((window) => window.confidence))),
    windows,
    warnings: [
      "local_keys_and_chords_are_estimates_not_confirmed_facts",
      "tonal_windows_are_bounded_and_may_smooth_fast_changes",
      windows.length ? "" : "tonal_timeline_unavailable",
    ].filter(Boolean),
  };
}

function estimateTempo(raw: Float32Array) {
  try {
    if (raw.length < TARGET_SAMPLE_RATE * 5)
      return {
        bpm: null,
        beats: [] as number[],
        confidence: 0,
        source: "unavailable",
      };
    const limit =
      raw.length > TARGET_SAMPLE_RATE * 360
        ? raw.slice(0, TARGET_SAMPLE_RATE * 360)
        : raw;
    const detector = new MusicTempo(limit, {
      minBeatInterval: 0.3,
      maxBeatInterval: 1.2,
      expiryTime: 20,
      maxTempos: 12,
    });
    const tempo = Number(detector.tempo);
    const beats = Array.isArray(detector.beats)
      ? detector.beats.filter(
          (beat: number) => Number.isFinite(beat) && beat >= 0,
        )
      : [];
    if (!Number.isFinite(tempo) || tempo <= 0)
      return { bpm: null, beats: [], confidence: 0.1, source: "music-tempo" };
    const intervalStd =
      beats.length > 3
        ? standardDeviation(
            beats.slice(1).map((beat, index) => beat - beats[index]),
          )
        : 1;
    const confidence = clamp01(
      0.35 +
        Math.min(beats.length, 80) / 160 +
        Math.max(0, 0.3 - intervalStd) * 0.6,
    );
    return {
      bpm: Math.round(tempo),
      beats: beats.slice(0, 600).map((beat) => round(beat, 3)),
      confidence: round(confidence),
      source: "music-tempo",
    };
  } catch (_e) {
    return {
      bpm: null,
      beats: [] as number[],
      confidence: 0,
      source: "music-tempo_failed",
    };
  }
}

function findOnsets(fluxes: number[], duration: number) {
  if (!fluxes.length || duration <= 0)
    return {
      times: [] as number[],
      strongTimes: [] as number[],
      confidence: 0,
    };
  const mean = average(fluxes);
  const std = standardDeviation(fluxes);
  const threshold = mean + std * 0.85;
  const strongThreshold = mean + std * 1.45;
  const frameSec = duration / Math.max(1, fluxes.length);
  const times: number[] = [];
  const strongTimes: number[] = [];
  let lastTime = -1;

  for (let i = 1; i < fluxes.length - 1; i++) {
    const isPeak =
      fluxes[i] >= fluxes[i - 1] &&
      fluxes[i] >= fluxes[i + 1] &&
      fluxes[i] >= threshold;
    const time = i * frameSec;
    if (isPeak && time - lastTime >= 0.12) {
      times.push(round(time, 3));
      lastTime = time;
      if (fluxes[i] >= strongThreshold) strongTimes.push(round(time, 3));
    }
  }

  return {
    times: times.slice(0, 500),
    strongTimes: strongTimes.slice(0, 250),
    confidence: round(clamp01(0.35 + Math.min(times.length, 120) / 240)),
  };
}

function buildDensityWindows(onsetTimes: number[], duration: number) {
  const windowSec = 15;
  const windows: Array<{
    startSec: number;
    endSec: number;
    density: number;
    strongCount: number;
  }> = [];
  for (let start = 0; start < duration; start += windowSec) {
    const end = Math.min(duration, start + windowSec);
    const count = onsetTimes.filter(
      (time) => time >= start && time < end,
    ).length;
    windows.push({
      startSec: round(start, 1),
      endSec: round(end, 1),
      density: round(count / Math.max(1, (end - start) / 60)),
      strongCount: count,
    });
  }
  return windows;
}

function buildRmsWindows(raw: Float32Array, duration: number) {
  const windowSec = 5;
  const samplesPerWindow = Math.max(
    1,
    Math.floor(TARGET_SAMPLE_RATE * windowSec),
  );
  const windows: Array<{
    startSec: number;
    endSec: number;
    rms: number;
    peak: number;
  }> = [];
  let globalPeak = 0;
  let sumSquares = 0;

  for (let start = 0; start < raw.length; start += samplesPerWindow) {
    const end = Math.min(raw.length, start + samplesPerWindow);
    let localSquares = 0;
    let localPeak = 0;
    for (let i = start; i < end; i++) {
      const abs = Math.abs(raw[i]);
      localPeak = Math.max(localPeak, abs);
      globalPeak = Math.max(globalPeak, abs);
      localSquares += abs * abs;
      sumSquares += abs * abs;
    }
    windows.push({
      startSec: round(start / TARGET_SAMPLE_RATE, 1),
      endSec: round(Math.min(duration, end / TARGET_SAMPLE_RATE), 1),
      rms: round(Math.sqrt(localSquares / Math.max(1, end - start))),
      peak: round(localPeak),
    });
  }

  const integratedRms = Math.sqrt(sumSquares / Math.max(1, raw.length));
  const rmsValues = windows.map((window) => window.rms);
  return {
    windows,
    integratedRms: round(integratedRms),
    peak: round(globalPeak),
    dynamicRange: round(Math.max(...rmsValues, 0) - Math.min(...rmsValues, 0)),
  };
}

function nearestBeat(time: number, beats: number[]) {
  if (!beats.length) return { time: null as number | null, distance: Infinity };
  let best = beats[0];
  let distance = Math.abs(time - best);
  for (const beat of beats) {
    const nextDistance = Math.abs(time - beat);
    if (nextDistance < distance) {
      best = beat;
      distance = nextDistance;
    }
  }
  return { time: round(best, 3), distance };
}

function tempoSegments(beats: number[], duration: number) {
  if (beats.length < 8) return [];
  const segments: Array<{
    startSec: number;
    endSec: number;
    bpm: number;
    confidence: number;
  }> = [];
  const windowBeats = 16;
  for (let i = 0; i + windowBeats < beats.length; i += windowBeats) {
    const slice = beats.slice(i, i + windowBeats);
    const intervals = slice
      .slice(1)
      .map((beat, index) => beat - slice[index])
      .filter((value) => value > 0);
    const bpm = Math.round(60 / average(intervals));
    segments.push({
      startSec: round(slice[0], 1),
      endSec: round(Math.min(duration, slice[slice.length - 1]), 1),
      bpm,
      confidence: round(clamp01(0.75 - standardDeviation(intervals))),
    });
  }
  return segments.slice(0, 24);
}

type StructuralEstimate = {
  startSec: number;
  endSec: number;
  role: StructuralRole;
  confidence: number;
  scores: Record<StructuralRole, number>;
  energy: number;
  reason: string;
};

const STRUCTURAL_ROLES: StructuralRole[] = [
  "intro",
  "verse_like",
  "chorus_like",
  "breakdown",
  "build",
  "drop",
  "outro",
  "unknown",
];

function emptyStructuralScores(): Record<StructuralRole, number> {
  return Object.fromEntries(
    STRUCTURAL_ROLES.map((role) => [role, 0]),
  ) as Record<StructuralRole, number>;
}

function buildStructuralEstimates(input: {
  duration: number;
  phraseGrid: LocalAnalysisV2["phraseGrid"];
  rmsWindows: LocalAnalysisV2["loudness"]["rmsWindows"];
  densityWindows: LocalAnalysisV2["onsets"]["densityWindows"];
  vocalActivity: LocalAnalysisV2["vocalActivity"];
  silence: Array<{ start?: number; end?: number; duration?: number }>;
}) {
  const {
    duration,
    phraseGrid,
    rmsWindows,
    densityWindows,
    vocalActivity,
    silence,
  } = input;
  if (duration <= 0) return [] as StructuralEstimate[];

  const phraseBoundaries = phraseGrid.boundaries
    .filter((_boundary, index) => index % 2 === 0)
    .map((boundary) => boundary.timeSec)
    .filter((timeSec) => timeSec > 0 && timeSec < duration);
  const fallbackSpanSec = Math.max(10, Math.min(24, duration / 8));
  const fallbackBoundaries = Array.from(
    { length: Math.max(0, Math.ceil(duration / fallbackSpanSec) - 1) },
    (_value, index) => Math.min(duration, (index + 1) * fallbackSpanSec),
  ).filter((timeSec) => timeSec > 0 && timeSec < duration);
  const boundaries = Array.from(
    new Set([
      0,
      ...(phraseBoundaries.length >= 2
        ? phraseBoundaries
        : fallbackBoundaries),
      duration,
    ]),
  ).sort((left, right) => left - right);
  const maximumRms = Math.max(...rmsWindows.map((window) => window.rms), 1e-6);
  const maximumDensity = Math.max(
    ...densityWindows.map((window) => window.density),
    1,
  );
  const estimates: StructuralEstimate[] = [];

  for (
    let index = 0;
    index < boundaries.length - 1 && estimates.length < 48;
    index++
  ) {
    const startSec = boundaries[index];
    const endSec = boundaries[index + 1];
    if (endSec - startSec < Math.min(6, duration)) continue;
    const selectedRms = rmsWindows.filter(
      (window) => window.startSec < endSec && window.endSec > startSec,
    );
    const selectedDensity = densityWindows.filter(
      (window) => window.startSec < endSec && window.endSec > startSec,
    );
    const selectedVocal = vocalActivity.windows.filter(
      (window) => window.startSec < endSec && window.endSec > startSec,
    );
    const energy = clamp01(
      average(selectedRms.map((window) => window.rms)) / maximumRms,
    );
    const density = clamp01(
      average(selectedDensity.map((window) => window.density)) /
        maximumDensity,
    );
    const vocalPresence = clamp01(
      average(selectedVocal.map((window) => window.presenceProbability)),
    );
    const vocalConfidence = clamp01(
      average(selectedVocal.map((window) => window.confidence)),
    );
    const midpoint = (startSec + endSec) / 2;
    const position = clamp01(midpoint / duration);
    const localMidpoint = (startSec + endSec) / 2;
    const firstEnergy = average(
      selectedRms
        .filter((window) => window.startSec < localMidpoint)
        .map((window) => window.rms),
    );
    const secondEnergy = average(
      selectedRms
        .filter((window) => window.endSec > localMidpoint)
        .map((window) => window.rms),
    );
    const trend = clamp01(
      0.5 + (secondEnergy - firstEnergy) / Math.max(maximumRms, 1e-6),
    );
    const previousEnergy = clamp01(
      average(
        rmsWindows
          .filter(
            (window) =>
              window.endSec <= startSec &&
              window.endSec > Math.max(0, startSec - (endSec - startSec)),
          )
          .map((window) => window.rms),
      ) / maximumRms,
    );
    const upwardJump = Math.max(0, energy - previousEnergy);
    const silenceOverlap = silence.some(
      (region) =>
        region.start !== undefined &&
        region.end !== undefined &&
        region.start < endSec &&
        region.end > startSec,
    )
      ? 1
      : 0;
    const middlePosition = clamp01(1 - Math.abs(position - 0.5) * 2);
    const scores = emptyStructuralScores();
    scores.intro = clamp01(
      clamp01(1 - position / 0.2) * 0.78 + (1 - energy) * 0.12,
    );
    scores.outro = clamp01(
      clamp01((position - 0.8) / 0.2) * 0.78 + (1 - energy) * 0.12,
    );
    scores.breakdown = clamp01(
      (1 - energy) * 0.5 +
        (1 - density) * 0.18 +
        silenceOverlap * 0.25 +
        middlePosition * 0.07,
    );
    scores.build = clamp01(
      Math.max(0, trend - 0.5) * 1.1 +
        density * 0.2 +
        (1 - energy) * 0.08 +
        middlePosition * 0.12,
    );
    scores.drop = clamp01(
      upwardJump * 0.62 + energy * 0.25 + density * 0.13,
    );
    scores.chorus_like = clamp01(
      energy * 0.38 +
        density * 0.18 +
        vocalPresence * vocalConfidence * 0.24 +
        middlePosition * 0.12,
    );
    scores.verse_like = clamp01(
      vocalPresence * vocalConfidence * 0.34 +
        (1 - Math.abs(energy - 0.52)) * 0.3 +
        (1 - density) * 0.12 +
        middlePosition * 0.16,
    );
    const coverage = clamp01(
      selectedRms.length / Math.max(1, (endSec - startSec) / 5),
    );
    scores.unknown = clamp01(0.32 + (1 - coverage) * 0.35);
    const ranked = STRUCTURAL_ROLES.filter((role) => role !== "unknown")
      .map((role) => ({ role, score: scores[role] }))
      .sort((left, right) => right.score - left.score);
    const best = ranked[0];
    const second = ranked[1];
    const margin = Math.max(0, best.score - second.score);
    const evidence = clamp01(
      coverage * 0.5 +
        Math.min(1, selectedDensity.length) * 0.16 +
        Math.min(1, selectedVocal.length) * 0.12 +
        Math.abs(trend - 0.5) * 0.12 +
        margin * 0.1,
    );
    const confidence = round(
      Math.min(0.84, best.score * 0.62 + evidence * 0.38),
    );
    const role: StructuralRole =
      confidence >= 0.43 && best.score >= scores.unknown
        ? best.role
        : "unknown";
    estimates.push({
      startSec: round(startSec, 3),
      endSec: round(endSec, 3),
      role,
      confidence: role === "unknown" ? round(Math.min(0.5, evidence)) : confidence,
      scores: Object.fromEntries(
        STRUCTURAL_ROLES.map((name) => [name, round(scores[name])]),
      ) as Record<StructuralRole, number>,
      energy: round(energy * 100),
      reason:
        `Local structural estimate from position ${round(position)}, energy ${round(energy)}, ` +
        `density ${round(density)}, vocal estimate ${round(vocalPresence)} at confidence ${round(vocalConfidence)}, ` +
        `and energy trend ${round(trend)}.`,
    });
  }
  return estimates;
}

function summarizeTonalSpan(
  timeline: LocalAnalysisV2["tonal"]["timeline"],
  startSec: number,
  endSec: number,
) {
  const overlapping = timeline.windows
    .filter(
      (window) => window.startSec < endSec && window.endSec > startSec,
    )
    .sort(
      (left, right) =>
        right.confidence * right.stability -
        left.confidence * left.stability,
    );
  const strongest = overlapping[0];
  if (!strongest) {
    return {
      localKeyEstimate: null,
      localScale: null,
      localKeyConfidence: 0,
      localChordEstimate: null,
      localChordConfidence: 0,
      harmonicStability: 0,
      harmonicChangeStrength: 0,
    } as const;
  }
  return {
    localKeyEstimate: strongest.keyEstimate,
    localScale: strongest.scale,
    localKeyConfidence: strongest.keyConfidence,
    localChordEstimate: strongest.chordEstimate,
    localChordConfidence: strongest.chordConfidence,
    harmonicStability: round(
      average(overlapping.map((window) => window.stability)),
    ),
    harmonicChangeStrength: round(
      Math.max(...overlapping.map((window) => window.changeStrength), 0),
    ),
  };
}

function buildSegments(input: {
  duration: number;
  energySections: Array<{ start: number; end: number; energy: number }>;
  silence: Array<{ start?: number; end?: number; duration?: number }>;
  beats: number[];
  phraseGrid: LocalAnalysisV2["phraseGrid"];
  vocalActivity: LocalAnalysisV2["vocalActivity"];
  tonalTimeline: LocalAnalysisV2["tonal"]["timeline"];
  rmsWindows: LocalAnalysisV2["loudness"]["rmsWindows"];
  densityWindows: Array<{
    startSec: number;
    endSec: number;
    density: number;
    strongCount: number;
  }>;
  spectralBrightness: number;
}) {
  const {
    duration,
    energySections,
    silence,
    beats,
    phraseGrid,
    vocalActivity,
    tonalTimeline,
    rmsWindows,
    densityWindows,
    spectralBrightness,
  } = input;
  const segments: LocalAnalysisV2["segments"] = [];
  const addSegment = (
    startSec: number,
    endSec: number,
    labels: LocalAnalysisV2["segments"][number]["labels"],
    confidence: number,
    reason: string,
    energy: number,
    warnings: string[] = [],
    structural?: StructuralEstimate,
  ) => {
    const startBeat = nearestBeat(startSec, beats);
    const endBeat = nearestBeat(endSec, beats);
    const beatAligned = startBeat.distance <= 0.12 || endBeat.distance <= 0.12;
    const barTimes = beats.filter((_beat, index) => index % 4 === 0);
    const startBar = nearestBeat(startSec, barTimes);
    const endBar = nearestBeat(endSec, barTimes);
    const phraseTimes = phraseGrid.boundaries.map(
      (boundary) => boundary.timeSec,
    );
    const startPhrase = nearestBeat(startSec, phraseTimes);
    const endPhrase = nearestBeat(endSec, phraseTimes);
    const nearestPhrase =
      startPhrase.distance <= endPhrase.distance ? startPhrase : endPhrase;
    const phraseAligned =
      phraseGrid.confidence >= 0.35 && nearestPhrase.distance <= 1.0;
    const vocalWindows = vocalActivity.windows.filter(
      (window) => window.startSec < endSec && window.endSec > startSec,
    );
    const vocalPresenceProbability = round(
      average(vocalWindows.map((window) => window.presenceProbability)),
    );
    const vocalConfidence = round(
      average(vocalWindows.map((window) => window.confidence)),
    );
    const vocalState =
      vocalConfidence < 0.4 ||
      (vocalPresenceProbability > 0.35 && vocalPresenceProbability < 0.62)
        ? "unknown"
        : vocalPresenceProbability >= 0.62
          ? "likely_vocal"
          : "likely_instrumental";
    const density = average(
      densityWindows
        .filter(
          (window) => window.startSec < endSec && window.endSec > startSec,
        )
        .map((window) => window.density),
    );
    const roundedStartSec = round(
      startPhrase.distance <= 1.0 && startPhrase.time !== null
        ? startPhrase.time
        : startBar.distance <= 0.65 && startBar.time !== null
          ? startBar.time
          : startBeat.distance <= 0.25 && startBeat.time !== null
            ? startBeat.time
            : startSec,
      3,
    );
    const roundedEndSec = round(
      endPhrase.distance <= 1.0 && endPhrase.time !== null
        ? endPhrase.time
        : endBar.distance <= 0.65 && endBar.time !== null
          ? endBar.time
          : endBeat.distance <= 0.25 && endBeat.time !== null
            ? endBeat.time
            : endSec,
      3,
    );
    const enrichedLabels = [
      ...labels,
      ...(beatAligned ? (["beat_aligned_candidate"] as const) : []),
      ...(phraseAligned ? (["phrase_aligned_candidate"] as const) : []),
      ...(vocalState === "likely_instrumental" && vocalConfidence >= 0.45
        ? (["instrumental_transition_candidate"] as const)
        : []),
    ];
    const structuralScores =
      structural?.scores ?? emptyStructuralScores();
    const inferredRole: StructuralRole = structural?.role ??
      (labels.includes("intro_candidate")
        ? "intro"
        : labels.includes("clean_exit_candidate")
          ? "outro"
          : labels.includes("chorus_like_candidate")
            ? "chorus_like"
            : labels.includes("breakdown_or_reset_candidate")
              ? "breakdown"
              : labels.includes("pre_finale_build_candidate")
                ? "build"
                : labels.includes("drop_candidate")
                  ? "drop"
                  : labels.includes("verse_like_candidate")
                    ? "verse_like"
                    : "unknown");
    if (!structural) {
      structuralScores[inferredRole] = round(confidence);
      structuralScores.unknown =
        inferredRole === "unknown" ? round(confidence) : 0;
    }
    const tonalSummary = summarizeTonalSpan(
      tonalTimeline,
      startSec,
      endSec,
    );
    segments.push({
      // Rounding to tenths can otherwise move a boundary just beyond the
      // probed duration (for example 227.45 -> 227.5).
      startSec: Math.max(0, Math.min(duration, roundedStartSec)),
      endSec: Math.max(0, Math.min(duration, roundedEndSec)),
      labels: Array.from(new Set(enrichedLabels)),
      confidence: round(
        Math.min(
          1,
          confidence + (beatAligned ? 0.05 : 0) + (phraseAligned ? 0.08 : 0),
        ),
      ),
      reason,
      beatAligned,
      nearestBeatSec: startBeat.time,
      phraseAligned,
      nearestPhraseBoundarySec: nearestPhrase.time,
      phraseBoundaryConfidence: phraseAligned ? phraseGrid.confidence : 0,
      vocalPresenceProbability,
      vocalConfidence,
      vocalState,
      structuralRole: inferredRole,
      structuralRoleConfidence: round(
        structural?.confidence ?? confidence,
      ),
      structuralRoleScores: structuralScores,
      ...tonalSummary,
      energy,
      spectralBrightness,
      onsetDensity: round(density || 0),
      warnings,
    });
  };

  if (duration > 0) {
    addSegment(
      0,
      Math.min(duration, Math.max(12, duration * 0.1)),
      ["intro_candidate"],
      0.68,
      "Opening span from file start; useful as a controlled entry candidate.",
      45,
    );
    addSegment(
      Math.max(0, duration - Math.max(12, duration * 0.1)),
      duration,
      ["clean_exit_candidate"],
      0.68,
      "Ending span from file end; useful as a clean exit/outro candidate.",
      45,
    );
  }

  const strongest = [...energySections].sort((a, b) => b.energy - a.energy);
  for (const [index, section] of strongest.slice(0, 8).entries()) {
    const labels: LocalAnalysisV2["segments"][number]["labels"] = [
      "chorus_like_candidate",
    ];
    if (index === 0 || section.start > duration * 0.58)
      labels.push("finale_candidate");
    if (section.start > duration * 0.45 && section.energy >= 85)
      labels.push("pre_finale_build_candidate");
    if (section.start < duration * 0.25 && section.energy >= 82)
      labels.push("first_strong_entrance");
    const rawEnd = Math.min(
      duration || section.end,
      Math.max(section.end, section.start + 12),
    );
    const vocalSnap = findNearestVocalRestBoundary(vocalActivity, rawEnd, 2.0);
    const adjustedEnd =
      vocalSnap.adjusted && vocalSnap.timeSec >= section.start + 8
        ? vocalSnap.timeSec
        : rawEnd;
    addSegment(
      section.start,
      adjustedEnd,
      labels,
      0.62 + clamp01(section.energy / 100) * 0.22,
      "High local energy plus spectral/onset support; chorus/hook label is heuristic, not lyric-confirmed.",
      section.energy,
      ["section_label_is_heuristic"],
    );
  }

  // Dynamic lift & hook showcase windows: locate energetic drops/chorus lifts
  // past the intro and carve beat/vocal-rest aligned 32-52s highlight spans.
  if (duration >= 50 && rmsWindows.length >= 6) {
    const liftCandidates: Array<{
      startSec: number;
      liftScore: number;
      postEnergy: number;
    }> = [];
    for (let i = 2; i < rmsWindows.length - 3; i++) {
      const w = rmsWindows[i];
      if (w.startSec < Math.max(12, duration * 0.1) || w.startSec > duration - 24) {
        continue;
      }
      const prevRms = average(rmsWindows.slice(Math.max(0, i - 2), i).map((item) => item.rms));
      const postRms = average(rmsWindows.slice(i, Math.min(rmsWindows.length, i + 3)).map((item) => item.rms));
      const liftRatio = (postRms - prevRms) / Math.max(0.005, prevRms);
      if (liftRatio >= 0.14 && postRms >= 0.015) {
        liftCandidates.push({
          startSec: w.startSec,
          liftScore: liftRatio,
          postEnergy: Math.round(clamp01(postRms / 0.22) * 100),
        });
      }
    }
    liftCandidates.sort((a, b) => b.liftScore - a.liftScore);
    const chosenLifts: typeof liftCandidates = [];
    for (const candidate of liftCandidates) {
      if (chosenLifts.every((c) => Math.abs(c.startSec - candidate.startSec) >= 24)) {
        chosenLifts.push(candidate);
      }
      if (chosenLifts.length >= 3) break;
    }
    for (const [index, lift] of chosenLifts.entries()) {
      const showcaseLen = Math.min(48, Math.max(32, duration * 0.2));
      const rawEnd = Math.min(duration - 2, lift.startSec + showcaseLen);
      const vocalSnap = findNearestVocalRestBoundary(vocalActivity, rawEnd, 2.0);
      const adjustedEnd =
        vocalSnap.adjusted && vocalSnap.timeSec >= lift.startSec + 20
          ? vocalSnap.timeSec
          : rawEnd;
      const labels: LocalAnalysisV2["segments"][number]["labels"] = [
        "chorus_like_candidate",
        "drop_candidate",
      ];
      if (lift.startSec <= duration * 0.4) labels.push("first_strong_entrance");
      if (index === 0 || lift.startSec >= duration * 0.5) labels.push("finale_candidate");
      addSegment(
        lift.startSec,
        adjustedEnd,
        labels,
        clamp01(0.76 + Math.min(0.16, lift.liftScore * 0.25)),
        "Dynamic energy lift showcase window anchoring a chorus/drop entrance and phrase-aligned exit.",
        Math.max(68, lift.postEnergy),
        ["section_label_is_heuristic"],
      );
    }
  }

  const structuralEstimates = buildStructuralEstimates({
    duration,
    phraseGrid,
    rmsWindows,
    densityWindows,
    vocalActivity,
    silence,
  });
  const selectedStructural = STRUCTURAL_ROLES.filter(
    (role) => !["intro", "outro", "unknown"].includes(role),
  ).flatMap((role) =>
    structuralEstimates
      .filter((estimate) => estimate.role === role)
      .sort((left, right) => right.confidence - left.confidence)
      .slice(0, 2),
  );
  for (const estimate of selectedStructural) {
    const labels: LocalAnalysisV2["segments"][number]["labels"] =
      estimate.role === "verse_like"
        ? ["verse_like_candidate"]
        : estimate.role === "chorus_like"
          ? ["chorus_like_candidate"]
          : estimate.role === "breakdown"
            ? ["breakdown_or_reset_candidate"]
            : estimate.role === "build"
              ? ["pre_finale_build_candidate"]
              : estimate.role === "drop"
                ? ["drop_candidate"]
                : ["structural_unknown_candidate"];
    addSegment(
      estimate.startSec,
      estimate.endSec,
      labels,
      estimate.confidence,
      estimate.reason,
      estimate.energy,
      [
        "structural_role_is_confidence_rated_local_estimate",
        estimate.role === "unknown"
          ? "structural_role_confidence_low"
          : "",
      ].filter(Boolean),
      estimate,
    );
  }

  for (const silenceRegion of silence) {
    if (
      silenceRegion.start === undefined ||
      silenceRegion.end === undefined ||
      (silenceRegion.duration || 0) < 0.45
    )
      continue;
    addSegment(
      Math.max(0, silenceRegion.start - 4),
      Math.min(duration, silenceRegion.end + 4),
      ["breakdown_or_reset_candidate"],
      0.76,
      "Silence-adjacent span can work as a reset or transition moment.",
      20,
      [],
    );
  }

  const valid = segments.filter(
    (segment) => segment.endSec > segment.startSec,
  );
  if (valid.length <= 24) {
    return valid.sort((left, right) => left.startSec - right.startSec);
  }
  const retained = new Set<LocalAnalysisV2["segments"][number]>();
  const retainBest = (
    predicate: (segment: LocalAnalysisV2["segments"][number]) => boolean,
  ) => {
    const best = valid
      .filter(predicate)
      .sort(
        (left, right) =>
          right.structuralRoleConfidence -
            left.structuralRoleConfidence ||
          right.confidence - left.confidence,
      )[0];
    if (best) retained.add(best);
  };
  retainBest((segment) => segment.labels.includes("intro_candidate"));
  retainBest((segment) => segment.labels.includes("clean_exit_candidate"));
  for (const role of STRUCTURAL_ROLES.filter(
    (item) => item !== "unknown",
  )) {
    retainBest((segment) => segment.structuralRole === role);
  }
  for (const segment of [...valid].sort(
    (left, right) =>
      right.confidence - left.confidence ||
      right.structuralRoleConfidence - left.structuralRoleConfidence,
  )) {
    if (retained.size >= 24) break;
    retained.add(segment);
  }
  return [...retained].sort(
    (left, right) => left.startSec - right.startSec,
  );
}

function tryEssentia(raw: Float32Array) {
  try {
    const { Essentia, EssentiaWASM } = require("essentia.js") as any;
    const essentia = new Essentia(EssentiaWASM);
    const signal = essentia.arrayToVector(
      raw.length > TARGET_SAMPLE_RATE * 180
        ? raw.slice(0, TARGET_SAMPLE_RATE * 180)
        : raw,
    );
    const version = String(essentia.version || "unknown");
    try {
      const tonal = essentia.TonalExtractor(signal, 4096, 2048, 440);
      return { available: true, version, tonal };
    } catch (_e) {
      return { available: true, version, tonal: null };
    }
  } catch (_e) {
    return { available: false, version: null, tonal: null };
  }
}

function buildAnalysisText(
  analysis: BasicAnalysis,
  medleyIntelligence: ReturnType<typeof buildTrackIntelligence>,
) {
  const v2 = analysis.localAnalysisV2;
  return [
    "Local analysis only. No audio was sent to an AI provider.",
    `Analyzer: ${v2.schemaVersion} (${v2.analyzerVersion}); advanced local analysis ${v2.advancedAnalysisAvailable ? "available" : "fell back to basic mode"}.`,
    "Layer 1 local facts: duration, sample rate, bitrate, loudness, silence, tempo estimate, beat/phrase grids, vocal-presence estimate, onset density, spectral descriptors, and key estimate.",
    "Layer 2 heuristic guesses: hook/entry/exit/reset/finale/chorus-like candidates are guesses with confidence and warnings.",
    "Layer 3 scoring/ranking: medley usefulness scores are local heuristics, not musical facts.",
    `Duration: ${analysis.duration ? `${analysis.duration.toFixed(1)}s` : "unknown"}`,
    `Technical: ${analysis.sampleRate || "unknown"} Hz, ${analysis.bitrate || "unknown"} kbps`,
    `Volume: mean ${analysis.meanVolumeDb ?? "unknown"} dB, max ${analysis.maxVolumeDb ?? "unknown"} dB`,
    `Estimated BPM: ${analysis.estimatedBpm ?? "unknown"} (beat confidence ${Math.round(v2.beatGrid.confidence * 100)}%)`,
    `Inferred phrase grid: ${v2.phraseGrid.boundaries.length} four-bar boundaries (confidence ${Math.round(v2.phraseGrid.confidence * 100)}%; bar phase is estimated)`,
    `Vocal-presence estimate: ${v2.vocalActivity.windows.length} local windows (confidence ${Math.round(v2.vocalActivity.confidence * 100)}%; not source separation)`,
    `Estimated key: ${v2.tonal.keyEstimate ?? "unknown"} (confidence ${Math.round(v2.tonal.confidence * 100)}%; estimate only)`,
    `Time-varying harmony: ${v2.tonal.timeline.windows.length} bounded local windows (confidence ${Math.round(v2.tonal.timeline.confidence * 100)}%; local keys and chords are estimates)`,
    `Structural map: ${v2.segments.length} candidate regions; roles are confidence-rated local estimates and may be unknown.`,
    `Spectral: centroid ${Math.round(v2.spectral.centroidHz.average)} Hz, rolloff ${Math.round(v2.spectral.rolloffHz.average)} Hz, brightness ${Math.round(v2.spectral.brightness.average * 100)}%, flux ${Math.round(v2.spectral.flux.average * 100)}%`,
    `Onsets: ${v2.onsets.times.length} detected, ${v2.onsets.strongTimes.length} strong, density ${v2.onsets.densityPerMinute}/min`,
    `Beat-snapped candidate sections: ${
      v2.segments.length
        ? v2.segments
            .slice(0, 8)
            .map(
              (s) =>
                `${s.startSec.toFixed(1)}-${s.endSec.toFixed(1)}s ${s.labels[0]} (${Math.round(s.confidence * 100)}%)`,
            )
            .join(", ")
        : "none detected"
    }`,
    `Silence regions: ${
      analysis.silence.length
        ? analysis.silence
            .map(
              (s) =>
                `${s.start?.toFixed(1) ?? "?"}-${s.end?.toFixed(1) ?? "?"}s`,
            )
            .slice(0, 8)
            .join(", ")
        : "none detected"
    }`,
    `Top hook candidates: ${
      medleyIntelligence.rankedHookCandidates.length
        ? medleyIntelligence.rankedHookCandidates
            .slice(0, 3)
            .map(
              (s) =>
                `${s.sectionId} (${Math.round(s.scores.hookStrength * 100)}%, confidence ${Math.round(s.confidence * 100)}%)`,
            )
            .join(", ")
        : "none"
    }`,
    `Top entry candidates: ${
      medleyIntelligence.rankedEntryCandidates.length
        ? medleyIntelligence.rankedEntryCandidates
            .slice(0, 3)
            .map(
              (s) =>
                `${s.sectionId} (${Math.round(s.scores.entryQuality * 100)}%)`,
            )
            .join(", ")
        : "none"
    }`,
    `Top exit candidates: ${
      medleyIntelligence.rankedExitCandidates.length
        ? medleyIntelligence.rankedExitCandidates
            .slice(0, 3)
            .map(
              (s) =>
                `${s.sectionId} (${Math.round(s.scores.exitQuality * 100)}%)`,
            )
            .join(", ")
        : "none"
    }`,
    "Key, chorus, hook, and mood labels are estimates unless confirmed by user notes or explicitly allowed cloud listening.",
  ].join("\n");
}

export async function analyzeLocalAudioFile(input: {
  filePath: string;
  workDir: string;
  trackId?: string;
  filename?: string;
  signal?: AbortSignal;
  sourceHash?: string;
}) {
  const { filePath, workDir } = input;
  input.signal?.throwIfAborted();
  const fileHash = input.sourceHash || hashAnalysisSource(filePath);
  const probeOutput = await execFfmpeg(
    ["-hide_banner", "-i", filePath, "-f", "null", "-"],
    15000,
    input.signal,
    "probe audio",
  );
  const duration = parseDuration(probeOutput);
  assertAnalysisDuration(duration);
  const bitrate = extractNumber(probeOutput, /bitrate:\s*(\d+)\s*kb\/s/);
  const sampleRate = extractNumber(probeOutput, /(\d+)\s*Hz/);
  const volumeOutput = await execFfmpeg(
    ["-hide_banner", "-i", filePath, "-af", "volumedetect", "-f", "null", "-"],
    30000,
    input.signal,
    "measure volume",
  );
  const silenceOutput = await execFfmpeg(
    [
      "-hide_banner",
      "-i",
      filePath,
      "-af",
      "silencedetect=noise=-35dB:d=0.35",
      "-f",
      "null",
      "-",
    ],
    30000,
    input.signal,
    "detect silence",
  );
  const silence = parseSilences(silenceOutput);
  const raw = await decodeMonoFloat(filePath, workDir, input.signal);
  input.signal?.throwIfAborted();
  const energy = computeEnergy(raw, duration);
  const tempo = estimateTempo(raw);
  const spectral = analyzeSpectral(raw, duration);
  const onsets = findOnsets(spectral.fluxes, duration);
  const densityWindows = buildDensityWindows(onsets.times, duration);
  const rms = buildRmsWindows(raw, duration);
  const phraseGrid = buildPhraseGrid(
    tempo.beats,
    duration,
    tempo.confidence,
  );
  const vocalActivity = buildVocalActivity(spectral.frames, duration);
  const key = estimateKey(spectral.chroma);
  const tonalTimeline = buildTonalTimeline(spectral.frames, duration);
  const essentia = tryEssentia(raw);
  const keyEstimate = key.keyEstimate;
  const tonalWarnings = [
    "key_is_local_chroma_estimate_not_confirmed_fact",
    key.confidence < 0.35 ? "key_confidence_low" : "",
  ].filter(Boolean);
  const beatWarnings = [
    tempo.confidence < 0.45 ? "beat_grid_confidence_low" : "",
    tempo.source === "music-tempo_failed" ? "music_tempo_failed" : "",
  ].filter(Boolean);
  const segments = buildSegments({
    duration,
    energySections: energy.candidateSections,
    silence,
    beats: tempo.beats,
    phraseGrid,
    vocalActivity,
    tonalTimeline,
    rmsWindows: rms.windows,
    densityWindows,
    spectralBrightness: spectral.brightness,
  });
  const clippingRisk = clamp01(
    rms.peak > 0.99 ? 0.9 : rms.peak > 0.94 ? 0.55 : 0.1,
  );
  const lowSignalRisk = clamp01(
    rms.integratedRms < 0.015 ? 0.8 : rms.integratedRms < 0.035 ? 0.45 : 0.1,
  );
  const v2: LocalAnalysisV2 = {
    schemaVersion: "local_audio_analysis_v2",
    analyzerVersion: `${LOCAL_ANALYZER_VERSION}${essentia.available ? `+essentia-${essentia.version}` : ""}`,
    baseAnalyzerVersion: LOCAL_ANALYZER_VERSION,
    createdAt: new Date().toISOString(),
    fileHash,
    fileHashAlgorithm: LOCAL_ANALYSIS_HASH_ALGORITHM,
    cacheKey: buildLocalAnalysisCacheKey(fileHash),
    advancedAnalysisAvailable: raw.length > 0 && spectral.frameCount > 0,
    fallbackUsed: raw.length === 0 || spectral.frameCount === 0,
    engines: {
      ffmpeg: true,
      musicTempo: tempo.source === "music-tempo",
      essentiaJs: essentia.available,
      internalDsp: true,
    },
    beatGrid: {
      bpm: tempo.bpm,
      confidence: tempo.confidence,
      beats: tempo.beats,
      downbeats: tempo.beats
        .filter((_beat, index) => index % 4 === 0)
        .slice(0, 160),
      tempoSegments: tempoSegments(tempo.beats, duration),
      warnings: beatWarnings,
    },
    phraseGrid,
    onsets: {
      times: onsets.times,
      strongTimes: onsets.strongTimes,
      densityPerMinute: round(onsets.times.length / Math.max(1, duration / 60)),
      densityWindows,
      confidence: onsets.confidence,
      warnings:
        onsets.confidence < 0.4 ? ["onset_detection_confidence_low"] : [],
    },
    vocalActivity,
    spectral: {
      centroidHz: {
        ...spectral.centroidStats,
        confidence: spectral.confidence,
      },
      rolloffHz: { ...spectral.rolloffStats, confidence: spectral.confidence },
      flatness: {
        average: spectral.flatnessAverage,
        confidence: spectral.confidence,
      },
      flux: {
        average: spectral.fluxAverage,
        peak: spectral.fluxPeak,
        confidence: spectral.confidence,
      },
      brightness: {
        average: spectral.brightness,
        confidence: spectral.confidence,
      },
      density: { average: spectral.density, confidence: spectral.confidence },
    },
    tonal: {
      chroma: spectral.chroma,
      keyEstimate,
      scale: key.scale,
      confidence: key.confidence,
      source: "internal_chroma",
      timeline: tonalTimeline,
      warnings: tonalWarnings,
    },
    loudness: {
      rmsWindows: rms.windows.slice(0, 180),
      integratedRms: rms.integratedRms,
      peak: rms.peak,
      dynamicRange: rms.dynamicRange,
      confidence: raw.length ? 0.78 : 0,
    },
    segments,
    quality: {
      clippingRisk: round(clippingRisk),
      lowSignalRisk: round(lowSignalRisk),
      warnings: [
        clippingRisk > 0.5 ? "possible_clipping_or_limiter_ceiling" : "",
        lowSignalRisk > 0.5 ? "low_signal_level" : "",
        "chorus_hook_and_key_labels_are_estimates",
      ].filter(Boolean),
    },
  };

  const analysis: BasicAnalysis = {
    source: "local-ffmpeg-essentia-v2",
    duration,
    bitrate,
    sampleRate,
    meanVolumeDb: extractNumber(volumeOutput, /mean_volume:\s*(-?[\d.]+)\s*dB/),
    maxVolumeDb: extractNumber(volumeOutput, /max_volume:\s*(-?[\d.]+)\s*dB/),
    silence,
    estimatedBpm: tempo.bpm,
    energyCurve: energy.energyCurve,
    candidateSections: energy.candidateSections,
    localAnalysisV2: v2,
  };
  assertValidLocalAnalysis(analysis, fileHash);
  input.signal?.throwIfAborted();
  const medleyIntelligence = buildTrackIntelligence({
    trackId: input.trackId || path.basename(filePath, path.extname(filePath)),
    filename: input.filename || path.basename(filePath),
    analysis,
  });
  const analysisText = buildAnalysisText(analysis, medleyIntelligence);

  return { analysis, analysisText, medleyIntelligence };
}

/**
 * Analyzes an assembled medley file for professional quality metrics.
 * Focused on what actually matters for a good-sounding medley:
 * - Loudness compliance (EBU R128 style via loudnorm)
 * - True peak safety
 * - Basic dynamic range information
 *
 * Designed for personal project use — pragmatic and informative rather than over-engineered.
 */
export async function analyzeMedleyQuality(
  filePath: string,
  workDir: string,
): Promise<{
  integratedLUFS: number | null;
  loudnessRange: number | null;
  truePeak: number | null;
  deadAirZones: DeadAirZone[];
  longestDeadAirSec: number;
  overallQualityNote: string;
  rawOutput?: string;
}> {
  const absolutePath = path.isAbsolute(filePath)
    ? filePath
    : path.join(workDir, filePath);

  if (!fs.existsSync(absolutePath)) {
    throw new Error(
      `Medley file not found for quality analysis: ${absolutePath}`,
    );
  }

  // Single FFmpeg pass measures both EBU R128 loudness and internal dead-air / near-silent spans.
  const loudnormOutput = await execFfmpeg(
    [
      "-hide_banner",
      "-i",
      absolutePath,
      "-af",
      "loudnorm=print_format=json,silencedetect=noise=-34dB:d=2.5",
      "-f",
      "null",
      "-",
    ],
    180000,
  );

  let stats: any = null;
  try {
    const jsonMatch = loudnormOutput.match(/\{[\s\S]*"input_i"[\s\S]*?\}/);
    if (jsonMatch) stats = JSON.parse(jsonMatch[0]);
  } catch (_) {
    // best effort
  }

  const integrated = stats?.input_i ? Number(stats.input_i) : null;
  const lra = stats?.input_lra ? Number(stats.input_lra) : null;
  const truePeak = stats?.input_tp ? Number(stats.input_tp) : null;
  const totalDurationSec = parseDuration(loudnormOutput);
  const { deadAirZones, longestDeadAirSec } = detectMixDeadAirZones(
    loudnormOutput,
    totalDurationSec,
    2.5,
  );

  let note = "Quality analysis completed.";
  if (integrated !== null) {
    if (integrated > -11) note = "Quite loud — watch for fatigue.";
    else if (integrated < -16) note = "On the quiet side.";
    else note = "Loudness in a comfortable modern range.";
  }
  if (truePeak !== null && truePeak > -0.8) {
    note += " True peak is high — consider limiting.";
  }
  if (longestDeadAirSec >= 3.0) {
    note += ` Warning: ${longestDeadAirSec.toFixed(1)}s stretch of near-silent audio detected.`;
  }

  return {
    integratedLUFS: integrated !== null ? round(integrated, 2) : null,
    loudnessRange: lra !== null ? round(lra, 2) : null,
    truePeak: truePeak !== null ? round(truePeak, 2) : null,
    deadAirZones,
    longestDeadAirSec,
    overallQualityNote: note,
    rawOutput: loudnormOutput,
  };
}
