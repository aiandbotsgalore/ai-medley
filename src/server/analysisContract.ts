import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const LOCAL_ANALYSIS_SCHEMA_VERSION = "local_audio_analysis_v2";
export const LOCAL_ANALYZER_VERSION = "local-analysis-v2.4.0";
export const LOCAL_ANALYSIS_HASH_ALGORITHM = "sha256";

export function hashAnalysisSource(filePath: string) {
  const hash = crypto.createHash(LOCAL_ANALYSIS_HASH_ALGORITHM);
  const fd = fs.openSync(filePath, "r");
  const buffer = Buffer.alloc(1024 * 1024);
  try {
    let bytes = 0;
    while ((bytes = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      hash.update(buffer.subarray(0, bytes));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest("hex");
}

export function buildLocalAnalysisCacheKey(fileHash: string) {
  return `${LOCAL_ANALYSIS_SCHEMA_VERSION}|${LOCAL_ANALYZER_VERSION}|${fileHash}`;
}

function allNumbersFinite(value: unknown): boolean {
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(allNumbersFinite);
  if (value && typeof value === "object") {
    return Object.values(value).every(allNumbersFinite);
  }
  return true;
}

export function getLocalAnalysisValidationErrors(
  analysis: any,
  expectedFileHash?: string,
) {
  const errors: string[] = [];
  const v2 = analysis?.localAnalysisV2;
  if (!analysis || typeof analysis !== "object") {
    return ["analysis is not an object"];
  }
  if (v2?.schemaVersion !== LOCAL_ANALYSIS_SCHEMA_VERSION) {
    errors.push("analysis schema version is not current");
  }
  if (v2?.baseAnalyzerVersion !== LOCAL_ANALYZER_VERSION) {
    errors.push("analysis analyzer version is not current");
  }
  if (v2?.fileHashAlgorithm !== LOCAL_ANALYSIS_HASH_ALGORITHM) {
    errors.push("analysis source hash algorithm is not current");
  }
  if (expectedFileHash && v2?.fileHash !== expectedFileHash) {
    errors.push("analysis source hash does not match current bytes");
  }
  if (v2?.cacheKey !== buildLocalAnalysisCacheKey(v2?.fileHash || "")) {
    errors.push("analysis cache key does not match its provenance");
  }
  if (!Number.isFinite(analysis.duration) || analysis.duration <= 0) {
    errors.push("analysis duration is not finite and positive");
  }
  if (!Number.isFinite(analysis.sampleRate) || analysis.sampleRate <= 0) {
    errors.push("analysis sample rate is not finite and positive");
  }
  if (!v2?.advancedAnalysisAvailable || v2?.fallbackUsed) {
    errors.push("analysis has no usable decoded PCM facts");
  }
  if (!Array.isArray(v2?.segments) || v2.segments.length === 0) {
    errors.push("analysis has no usable sections");
  } else if (
    v2.segments.some(
      (segment: any) =>
        !Number.isFinite(segment?.startSec) ||
        !Number.isFinite(segment?.endSec) ||
        segment.startSec < 0 ||
        segment.endSec <= segment.startSec ||
        segment.endSec > analysis.duration + 0.01,
    )
  ) {
    errors.push("analysis contains an invalid section interval");
  } else if (
    v2.segments.some(
      (segment: any) =>
        ![
          "intro",
          "verse_like",
          "chorus_like",
          "breakdown",
          "build",
          "drop",
          "outro",
          "unknown",
        ].includes(segment?.structuralRole) ||
        !Number.isFinite(segment?.structuralRoleConfidence) ||
        segment.structuralRoleConfidence < 0 ||
        segment.structuralRoleConfidence > 1,
    )
  ) {
    errors.push("analysis contains an invalid structural role estimate");
  }
  const tonalWindows = v2?.tonal?.timeline?.windows;
  if (!Array.isArray(tonalWindows)) {
    errors.push("analysis has no time-varying tonal timeline");
  } else if (tonalWindows.length > 240) {
    errors.push("analysis tonal timeline exceeds its bounded window limit");
  } else if (
    tonalWindows.some(
      (window: any) =>
        !Number.isFinite(window?.startSec) ||
        !Number.isFinite(window?.endSec) ||
        window.startSec < 0 ||
        window.endSec <= window.startSec ||
        window.endSec > analysis.duration + 0.01 ||
        !Array.isArray(window.chroma) ||
        window.chroma.length !== 12,
    )
  ) {
    errors.push("analysis contains an invalid tonal window");
  }
  if (!allNumbersFinite(analysis)) {
    errors.push("analysis contains NaN or Infinity");
  }
  return errors;
}

export function assertValidLocalAnalysis(
  analysis: unknown,
  expectedFileHash?: string,
) {
  const errors = getLocalAnalysisValidationErrors(analysis, expectedFileHash);
  if (errors.length) {
    throw new Error(`Invalid local analysis: ${errors.join("; ")}`);
  }
}

export function isReusableLocalAnalysis(
  analysis: unknown,
  expectedFileHash: string,
) {
  return getLocalAnalysisValidationErrors(analysis, expectedFileHash).length === 0;
}

export function getAnalysisCachePath(dataRoot: string, fileHash: string): string {
  return path.join(dataRoot, "library", "analysis-cache", `${fileHash}.json`);
}

export function readAnalysisCache(
  dataRoot: string,
  fileHash: string,
): {
  analysis: any;
  analysisText: string;
  medleyIntelligence: any;
} | null {
  const cachePath = getAnalysisCachePath(dataRoot, fileHash);
  if (!fs.existsSync(cachePath)) return null;
  try {
    const raw = fs.readFileSync(cachePath, "utf8");
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === "object" &&
      typeof parsed.analysisText === "string" &&
      parsed.medleyIntelligence &&
      isReusableLocalAnalysis(parsed.analysis, fileHash)
    ) {
      return parsed;
    }
  } catch {
    // Ignore corrupt cache reads and recompute safely
  }
  return null;
}

export function writeAnalysisCache(
  dataRoot: string,
  fileHash: string,
  data: {
    analysis: any;
    analysisText: string;
    medleyIntelligence: any;
  },
): void {
  const dir = path.join(dataRoot, "library", "analysis-cache");
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const cachePath = getAnalysisCachePath(dataRoot, fileHash);
  const tempPath = `${cachePath}.tmp_${Date.now()}_${crypto.randomUUID()}`;
  fs.writeFileSync(tempPath, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tempPath, cachePath);
}

