import {
  AUTO_REPAIR_BUDGET,
  SEAM_ESCALATION_LADDERS,
  classifySeamHealth,
  evaluateSeamDelta,
  repairAiSeamCallsUsed,
  totalAiCallsUsed,
  type AutoRepairBudgetUsage,
  type CorrectionPreset,
  type SeamClassificationInput,
  type SeamDefectKind,
  type SeamDeltaDecision,
  type SeamHealthClassification,
  type TransitionStyle,
} from "../shared/qualityThresholds";
import {
  ArrangementPlanSchema,
  createTransitionCandidateAuthority,
  validateArrangementContext,
  type ArrangementPlan,
  type SpecialistContext,
} from "../types/specialistWorkflow";
import type {
  MedleyDesignPayload,
  TransitionScore,
} from "./medleyIntelligence";

export const DSP_IMPLEMENTATION_VERSION = "dsp-v2" as const;
export const RENDER_POLICY_VERSION = 2 as const;

export const MAGIC_BRIDGE_STYLES = [
  "baton_pass",
  "pivot_note",
  "ghost_room",
  "tape_brake",
] as const;

export type MagicBridgeStyle = (typeof MAGIC_BRIDGE_STYLES)[number];

export const MAGIC_BRIDGE_SAFETY_MARGIN_SEC = 0.35;

export type ArrangementTransition = ArrangementPlan["transitions"][number];

export function isMagicBridgeStyle(
  style: string | null | undefined,
): style is MagicBridgeStyle {
  return (
    typeof style === "string" &&
    (MAGIC_BRIDGE_STYLES as readonly string[]).includes(style)
  );
}

// ============================================================================
// Pure-TypeScript FIPS 180-4 SHA-256 (browser-safe & Node-identical)
// ============================================================================

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr32(x: number, n: number): number {
  return ((x >>> n) | (x << (32 - n))) >>> 0;
}

/**
 * Pure-TS deterministic SHA-256 returning a 64-character lowercase hex digest.
 * Identical across browser (Vite) and Node (`tsx`) without Node-only imports.
 */
export function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLenHi = Math.floor((bytes.length * 8) / 0x100000000) >>> 0;
  const bitLenLo = (bytes.length * 8) >>> 0;

  // Pad to multiple of 64 bytes: 0x80 + zeros + 8-byte big-endian bit length
  const totalLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(totalLen);
  padded.set(bytes, 0);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(totalLen - 8, bitLenHi, false);
  view.setUint32(totalLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < totalLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr32(w[i - 15], 7) ^ rotr32(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr32(w[i - 2], 17) ^ rotr32(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((word) => word.toString(16).padStart(8, "0"))
    .join("");
}

// ============================================================================
// Source-Content & Neighbor Dependency Fingerprinting
// ============================================================================

function round3(value: number): number {
  return Number.isFinite(value) ? Number(value.toFixed(3)) : 0;
}

function round3OrNull(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value)
    ? Number(value.toFixed(3))
    : null;
}

function normalizeSectionBounds(
  bounds:
    | readonly [number, number]
    | { startSec: number; endSec: number }
    | null
    | undefined,
): [number, number] | null {
  if (!bounds) return null;
  if (Array.isArray(bounds)) {
    return [round3(bounds[0]), round3(bounds[1])];
  }
  const obj = bounds as { startSec: number; endSec: number };
  return [round3(obj.startSec), round3(obj.endSec)];
}

export function extractPresetTagsFromNotes(notes?: string | null): string[] {
  if (!notes) return [];
  const tags = new Set<string>();
  const re = /\[preset:([a-z0-9_]+)\]/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(notes)) !== null) {
    tags.add(match[1].toLowerCase());
  }
  return [...tags].sort();
}

export type SeamNeighborLeftDependency = {
  transitionId: string;
  toEntrySec: number;
  actualToEntrySec?: number | null;
  duration: number;
  style: TransitionStyle | string;
  beatAlign: boolean;
};

export type SeamNeighborRightDependency = {
  transitionId: string;
  fromExitSec: number;
  actualFromExitSec?: number | null;
  duration: number;
};

export type SeamDependencyFingerprintInput = {
  fromTrackId: string;
  toTrackId: string;
  /** Source audio file content hash (sha256 or `size:mtimeMs` fallback). */
  fromAudioHash?: string | null;
  toAudioHash?: string | null;
  /** Source track analysis/version fingerprint. */
  fromAnalysisFingerprint?: string | null;
  toAnalysisFingerprint?: string | null;
  fromSectionId: string;
  toSectionId: string;
  fromSection?:
    | readonly [number, number]
    | { startSec: number; endSec: number }
    | null;
  toSection?:
    | readonly [number, number]
    | { startSec: number; endSec: number }
    | null;
  fromExitSec: number;
  toEntrySec: number;
  duration: number;
  style: TransitionStyle | string;
  beatAlign: boolean;
  notes?: string | null;
  presetTags?: readonly string[];
  prev?: SeamNeighborLeftDependency | null;
  next?: SeamNeighborRightDependency | null;
  renderPolicyVersion?: number;
  dspImplementationVersion?: string;
};

/**
 * Computes a deterministic 64-char SHA-256 hex fingerprint incorporating every
 * input that can change a seam's rendered preview audio: source content hashes,
 * analysis fingerprints, section bounds, seam timing/style/presets, immediate
 * left/right neighbor boundaries (including upstream `beat_aligned` tempo
 * stretch), and render/DSP versions. Unrelated distant seams do not affect it.
 */
export function computeSeamDependencyFingerprint(
  input: SeamDependencyFingerprintInput,
): string {
  const parsedFromNotes = extractPresetTagsFromNotes(input.notes);
  const presetTags = [
    ...new Set([
      ...parsedFromNotes,
      ...(input.presetTags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean),
    ]),
  ].sort();

  const canonical = {
    v: 1,
    renderPolicyVersion: input.renderPolicyVersion ?? RENDER_POLICY_VERSION,
    dspImplementationVersion:
      input.dspImplementationVersion ?? DSP_IMPLEMENTATION_VERSION,
    fromTrackId: input.fromTrackId,
    toTrackId: input.toTrackId,
    fromAudioHash: input.fromAudioHash ?? null,
    toAudioHash: input.toAudioHash ?? null,
    fromAnalysisFingerprint: input.fromAnalysisFingerprint ?? null,
    toAnalysisFingerprint: input.toAnalysisFingerprint ?? null,
    fromSectionId: input.fromSectionId,
    toSectionId: input.toSectionId,
    fromSection: normalizeSectionBounds(input.fromSection),
    toSection: normalizeSectionBounds(input.toSection),
    fromExitSec: round3(input.fromExitSec),
    toEntrySec: round3(input.toEntrySec),
    duration: round3(input.duration),
    style: input.style,
    beatAlign: Boolean(input.beatAlign),
    presetTags,
    prev: input.prev
      ? {
          transitionId: input.prev.transitionId,
          toEntrySec: round3(input.prev.toEntrySec),
          actualToEntrySec: round3OrNull(input.prev.actualToEntrySec),
          duration: round3(input.prev.duration),
          style:
            input.prev.style === "beat_aligned" ||
            isMagicBridgeStyle(input.prev.style)
              ? input.prev.style
              : "standard",
          beatAlign: Boolean(input.prev.beatAlign),
        }
      : null,
    next: input.next
      ? {
          transitionId: input.next.transitionId,
          fromExitSec: round3(input.next.fromExitSec),
          actualFromExitSec: round3OrNull(input.next.actualFromExitSec),
          duration: round3(input.next.duration),
        }
      : null,
  };

  return sha256Hex(JSON.stringify(canonical));
}

export type TrackDependencyMetadata = {
  audioHash?: string | null;
  analysisFingerprint?: string | null;
};

export type SeamActualBounds = {
  actualFromExitSec?: number | null;
  actualToEntrySec?: number | null;
};

export type ComputeAllSeamFingerprintsOptions = {
  audioHashesByTrackId?: Map<string, string> | Record<string, string>;
  analysisFingerprintsByTrackId?: Map<string, string> | Record<string, string>;
  trackMetaByTrackId?:
    | Map<string, TrackDependencyMetadata>
    | Record<string, TrackDependencyMetadata>;
  sectionsById?:
    | Map<string, { startSec: number; endSec: number }>
    | Record<string, { startSec: number; endSec: number }>;
  design?: MedleyDesignPayload;
  actualBoundsByTransitionId?:
    | Map<string, SeamActualBounds>
    | Record<string, SeamActualBounds>;
  renderPolicyVersion?: number;
  dspImplementationVersion?: string;
};

function lookupMapOrRecord<T>(
  source: Map<string, T> | Record<string, T> | undefined,
  key: string,
): T | undefined {
  if (!source) return undefined;
  if (source instanceof Map) return source.get(key);
  return Object.prototype.hasOwnProperty.call(source, key)
    ? source[key]
    : undefined;
}

export function computeAllSeamDependencyFingerprints(
  plan: ArrangementPlan,
  options?: ComputeAllSeamFingerprintsOptions,
): Record<string, string> {
  const designSections = new Map<string, { startSec: number; endSec: number }>();
  if (options?.design?.sections) {
    for (const s of options.design.sections) {
      designSections.set(s.sectionId, {
        startSec: s.startSec,
        endSec: s.endSec,
      });
    }
  }

  const resolveSection = (sectionId: string) =>
    lookupMapOrRecord(options?.sectionsById, sectionId) ??
    designSections.get(sectionId) ??
    null;

  const resolveAudioHash = (trackId: string): string | null =>
    lookupMapOrRecord(options?.audioHashesByTrackId, trackId) ??
    lookupMapOrRecord(options?.trackMetaByTrackId, trackId)?.audioHash ??
    null;

  const resolveAnalysisFingerprint = (trackId: string): string | null =>
    lookupMapOrRecord(options?.analysisFingerprintsByTrackId, trackId) ??
    lookupMapOrRecord(options?.trackMetaByTrackId, trackId)
      ?.analysisFingerprint ??
    null;

  const result: Record<string, string> = {};
  for (let i = 0; i < plan.transitions.length; i++) {
    const t = plan.transitions[i];
    const prevT = i > 0 ? plan.transitions[i - 1] : null;
    const nextT = i < plan.transitions.length - 1 ? plan.transitions[i + 1] : null;
    const prevActual = prevT
      ? lookupMapOrRecord(options?.actualBoundsByTransitionId, prevT.transitionId)
      : undefined;
    const nextActual = nextT
      ? lookupMapOrRecord(options?.actualBoundsByTransitionId, nextT.transitionId)
      : undefined;

    result[t.transitionId] = computeSeamDependencyFingerprint({
      fromTrackId: t.fromTrackId,
      toTrackId: t.toTrackId,
      fromAudioHash: resolveAudioHash(t.fromTrackId),
      toAudioHash: resolveAudioHash(t.toTrackId),
      fromAnalysisFingerprint: resolveAnalysisFingerprint(t.fromTrackId),
      toAnalysisFingerprint: resolveAnalysisFingerprint(t.toTrackId),
      fromSectionId: t.fromSectionId,
      toSectionId: t.toSectionId,
      fromSection: resolveSection(t.fromSectionId),
      toSection: resolveSection(t.toSectionId),
      fromExitSec: t.fromExitSec,
      toEntrySec: t.toEntrySec,
      duration: t.duration,
      style: t.style,
      beatAlign: t.beatAlign,
      notes: t.notes,
      prev: prevT
        ? {
            transitionId: prevT.transitionId,
            toEntrySec: prevT.toEntrySec,
            actualToEntrySec: prevActual?.actualToEntrySec ?? null,
            duration: prevT.duration,
            style: prevT.style,
            beatAlign: prevT.beatAlign,
          }
        : null,
      next: nextT
        ? {
            transitionId: nextT.transitionId,
            fromExitSec: nextT.fromExitSec,
            actualFromExitSec: nextActual?.actualFromExitSec ?? null,
            duration: nextT.duration,
          }
        : null,
      renderPolicyVersion: options?.renderPolicyVersion,
      dspImplementationVersion: options?.dspImplementationVersion,
    });
  }
  return result;
}

// ============================================================================
// Magic-Bridge Availability Guard (Full-Render Parity)
// ============================================================================

/**
 * Mirrors `scripts/magic_transition_dsp.py` consumption lengths so the planner
 * knows ahead of time whether `finalize_medley` will accept a magic bridge or
 * silently downgrade it to canonical acrossfade.
 */
export function estimateMagicBridgeConsumeSec(
  style: TransitionStyle | string | undefined,
  durationSec: number,
): { preConsumeSec: number; postConsumeSec: number } {
  const rawDur = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 4.0;
  switch (style) {
    case "baton_pass": {
      const dur = Math.max(3.0, Math.min(14.0, rawDur));
      return { preConsumeSec: dur, postConsumeSec: dur };
    }
    case "pivot_note": {
      const dur = Math.max(2.0, Math.min(10.0, rawDur));
      return {
        preConsumeSec: Math.min(2.4, Math.max(1.4, dur * 0.4)),
        postConsumeSec: Math.min(2.0, Math.max(1.0, dur * 0.35)),
      };
    }
    case "ghost_room": {
      const dur = Math.max(2.5, Math.min(10.0, rawDur));
      const c = Math.min(4.5, Math.max(dur, 3.0));
      return { preConsumeSec: c, postConsumeSec: c };
    }
    case "tape_brake": {
      const dur = Math.max(1.0, Math.min(6.0, rawDur));
      const brakeSec = Math.min(1.5, Math.max(0.85, dur * 0.35));
      return {
        preConsumeSec: Math.max(1.5, brakeSec * 1.15),
        postConsumeSec: 0.65,
      };
    }
    default: {
      const dur = Math.max(3.0, Math.min(14.0, rawDur));
      return { preConsumeSec: dur, postConsumeSec: dur };
    }
  }
}

/**
 * Enforces the full-render magic-bridge availability guard
 * (`preConsumeSec + 0.35 < prevAvail && postConsumeSec + 0.35 < nextAvail`,
 * plus accounting for adjacent neighbor consumption on shared middle segments)
 * for `baton_pass`, `pivot_note`, `ghost_room`, and `tape_brake`.
 */
export function hasMagicBridgeSegmentRoom(
  plan: ArrangementPlan,
  transitionIndex: number,
  durationSec: number,
  durationsByTrackId?: Map<string, number> | Record<string, number>,
  targetStyle?: TransitionStyle | string,
): boolean {
  if (
    transitionIndex < 0 ||
    transitionIndex >= plan.transitions.length ||
    !Number.isFinite(durationSec) ||
    durationSec <= 0
  ) {
    return false;
  }

  const t = plan.transitions[transitionIndex];
  const prevT = transitionIndex > 0 ? plan.transitions[transitionIndex - 1] : null;
  const nextT =
    transitionIndex < plan.transitions.length - 1
      ? plan.transitions[transitionIndex + 1]
      : null;

  const prevAvail = prevT ? t.fromExitSec - prevT.toEntrySec : t.fromExitSec;

  let nextAvail: number;
  if (nextT) {
    nextAvail = nextT.fromExitSec - t.toEntrySec;
  } else {
    const toDur = lookupMapOrRecord(durationsByTrackId, t.toTrackId);
    nextAvail =
      typeof toDur === "number" && Number.isFinite(toDur) && toDur > 0
        ? toDur - t.toEntrySec
        : 30;
  }

  if (prevAvail <= 0 || nextAvail <= 0) {
    return false;
  }

  const effectiveStyle = targetStyle ?? t.style;
  const { preConsumeSec, postConsumeSec } = estimateMagicBridgeConsumeSec(
    effectiveStyle,
    durationSec,
  );

  // Direct full-render guard (`server.ts` finalize_medley lines 6834-6835)
  if (
    !(preConsumeSec + MAGIC_BRIDGE_SAFETY_MARGIN_SEC < prevAvail) ||
    !(postConsumeSec + MAGIC_BRIDGE_SAFETY_MARGIN_SEC < nextAvail)
  ) {
    return false;
  }

  // Shared middle-segment guard: a magic bridge trims `preConsumeSec` from the
  // end of `prevSeg` and `postConsumeSec` from the start of `nextSeg`; the
  // remaining trimmed segment must still satisfy the neighbor's crossfade or
  // magic bridge consumption without collapsing.
  const prevNeighborConsume = prevT
    ? isMagicBridgeStyle(prevT.style)
      ? estimateMagicBridgeConsumeSec(prevT.style, prevT.duration).postConsumeSec
      : prevT.duration
    : 0;
  const nextNeighborConsume = nextT
    ? isMagicBridgeStyle(nextT.style)
      ? estimateMagicBridgeConsumeSec(nextT.style, nextT.duration).preConsumeSec
      : nextT.duration
    : 0;

  if (
    prevT &&
    !(preConsumeSec + prevNeighborConsume + MAGIC_BRIDGE_SAFETY_MARGIN_SEC < prevAvail)
  ) {
    return false;
  }
  if (
    nextT &&
    !(postConsumeSec + nextNeighborConsume + MAGIC_BRIDGE_SAFETY_MARGIN_SEC < nextAvail)
  ) {
    return false;
  }

  return true;
}

// ============================================================================
// Sequential Batch Targeted Correction Planner
// ============================================================================

export type BatchCorrectionFix = {
  transitionId: string;
  preset: CorrectionPreset;
  issue?: string;
};

export type BuildBatchTargetedCorrectionOptions = {
  design?: MedleyDesignPayload;
  context?: SpecialistContext;
  triedCandidateIdsByTransitionId?:
    | Map<string, Set<string> | ReadonlySet<string>>
    | Record<string, Iterable<string>>;
  extraPairCandidatesByKey?:
    | Map<string, TransitionScore[]>
    | Record<string, TransitionScore[]>;
};

export type AppliedBatchFix = {
  transitionId: string;
  requestedPreset: CorrectionPreset;
  appliedPreset: CorrectionPreset;
  usedFallback: boolean;
  fallbackReason?: string;
};

export type SkippedBatchFix = {
  transitionId: string;
  preset: CorrectionPreset;
  reason: string;
};

export type BatchTargetedCorrectionResult = {
  plan: ArrangementPlan | null;
  appliedFixes: AppliedBatchFix[];
  fallbackFixes: AppliedBatchFix[];
  skippedFixes: SkippedBatchFix[];
  changedTransitionIds: string[];
};

function appendPresetTag(notes: string, tag: string): string {
  const pattern = new RegExp(`\\[preset:${tag}\\]`, "i");
  if (pattern.test(notes)) return notes;
  return `${notes ? `${notes} ` : ""}[preset:${tag}]`.trim();
}

function getTriedCandidateSet(
  source: BuildBatchTargetedCorrectionOptions["triedCandidateIdsByTransitionId"],
  transitionId: string,
): Set<string> {
  if (!source) return new Set();
  const entry =
    source instanceof Map
      ? source.get(transitionId)
      : Object.prototype.hasOwnProperty.call(source, transitionId)
        ? source[transitionId]
        : undefined;
  return entry ? new Set(entry) : new Set();
}

function collectMergedPairCandidates(
  fromTrackId: string,
  toTrackId: string,
  options?: BuildBatchTargetedCorrectionOptions,
): TransitionScore[] {
  const byId = new Map<string, TransitionScore>();
  const add = (candidate: TransitionScore) => {
    if (
      candidate.fromTrackId !== fromTrackId ||
      candidate.toTrackId !== toTrackId
    ) {
      return;
    }
    const id = createTransitionCandidateAuthority(candidate);
    const existing = byId.get(id);
    if (!existing || candidate.score > existing.score) {
      byId.set(id, candidate);
    }
  };

  for (const c of options?.design?.transitionMatrixSummary ?? []) {
    add(c);
  }

  const keyVariants = [
    `${fromTrackId}->${toTrackId}`,
    `${fromTrackId}::${toTrackId}`,
    `${fromTrackId}|${toTrackId}`,
  ];
  for (const key of keyVariants) {
    const extras = lookupMapOrRecord(options?.extraPairCandidatesByKey, key);
    if (extras) {
      for (const c of extras) add(c);
    }
  }

  return [...byId.values()];
}

function buildDurationsMap(
  options?: BuildBatchTargetedCorrectionOptions,
): Map<string, number> {
  const map = new Map<string, number>();
  for (const track of options?.design?.tracks ?? []) {
    if (Number.isFinite(track.durationSec) && track.durationSec > 0) {
      map.set(track.trackId, track.durationSec);
    }
  }
  if (options?.context?.durationsByTrackId) {
    for (const [trackId, durationSec] of options.context.durationsByTrackId.entries()) {
      map.set(trackId, durationSec);
    }
  }
  return map;
}

function applyNonBoundaryPresetToTransition(
  transition: ArrangementTransition,
  preset: CorrectionPreset,
): { next: ArrangementTransition; changed: boolean; reason?: string } {
  const permissions = transition.executionPermissions;

  if (preset === "level_match_seam") {
    let nextDuration = transition.duration;
    if (permissions?.durationMutable === true) {
      const minDur = permissions.minDuration ?? transition.duration;
      const maxDur = permissions.maxDuration ?? transition.duration;
      if (transition.duration + 0.5 <= maxDur) {
        nextDuration = Number((transition.duration + 0.5).toFixed(3));
      } else if (transition.duration - 0.5 >= minDur) {
        nextDuration = Number((transition.duration - 0.5).toFixed(3));
      }
    }
    const nextStyle =
      transition.style === "energy_ramp" &&
      permissions?.styleMutable === true &&
      permissions.allowedStyles?.includes("harmonic_blend")
        ? "harmonic_blend"
        : transition.style;
    const nextNotes = appendPresetTag(transition.notes, "level_match_seam");
    const changed =
      nextDuration !== transition.duration ||
      nextStyle !== transition.style ||
      nextNotes !== transition.notes;
    return {
      next: changed
        ? {
            ...transition,
            duration: nextDuration,
            style: nextStyle,
            notes: nextNotes,
          }
        : transition,
      changed,
      reason: changed ? undefined : "level_match_seam produced no allowed change",
    };
  }

  if (preset === "trim_dead_air") {
    let nextDuration = transition.duration;
    if (permissions?.durationMutable === true) {
      const minDur = permissions.minDuration ?? transition.duration;
      const maxDur = permissions.maxDuration ?? transition.duration;
      if (transition.duration - 0.5 >= minDur) {
        nextDuration = Number((transition.duration - 0.5).toFixed(3));
      } else if (transition.duration + 0.5 <= maxDur) {
        nextDuration = Number((transition.duration + 0.5).toFixed(3));
      }
    }
    const preferredTrimStyle =
      transition.style !== "smooth_blend" ? "smooth_blend" : "harmonic_blend";
    const nextStyle =
      permissions?.styleMutable === true &&
      permissions.allowedStyles?.includes(preferredTrimStyle)
        ? preferredTrimStyle
        : transition.style;
    const nextNotes = appendPresetTag(transition.notes, "trim_dead_air");
    const changed =
      nextDuration !== transition.duration ||
      nextStyle !== transition.style ||
      nextNotes !== transition.notes;
    return {
      next: changed
        ? {
            ...transition,
            duration: nextDuration,
            style: nextStyle,
            notes: nextNotes,
          }
        : transition,
      changed,
      reason: changed ? undefined : "trim_dead_air produced no allowed change",
    };
  }

  if (preset === "shorter_crossfade" || preset === "longer_crossfade") {
    const delta = preset === "shorter_crossfade" ? -0.5 : 0.5;
    const requestedDuration = Number((transition.duration + delta).toFixed(3));
    const minDuration = permissions?.minDuration ?? transition.duration;
    const maxDuration = permissions?.maxDuration ?? transition.duration;
    if (
      permissions?.durationMutable === true &&
      requestedDuration >= minDuration &&
      requestedDuration <= maxDuration &&
      requestedDuration !== transition.duration
    ) {
      return {
        next: { ...transition, duration: requestedDuration },
        changed: true,
      };
    }
    return {
      next: transition,
      changed: false,
      reason: `${preset} is outside locked duration permissions`,
    };
  }

  if (preset === "switch_section_pair") {
    return {
      next: transition,
      changed: false,
      reason: "switch_section_pair must be resolved via boundary search",
    };
  }

  // Direct TransitionStyle preset
  const requestedStyle = preset as TransitionStyle;
  if (
    permissions?.styleMutable === true &&
    permissions.allowedStyles?.includes(requestedStyle) &&
    requestedStyle !== transition.style
  ) {
    return {
      next: { ...transition, style: requestedStyle },
      changed: true,
    };
  }

  return {
    next: transition,
    changed: false,
    reason:
      requestedStyle === transition.style
        ? `Transition already uses style ${requestedStyle}`
        : `Style ${requestedStyle} is not permitted on transition`,
  };
}

function magicFallbackChain(preset: MagicBridgeStyle): CorrectionPreset[] {
  switch (preset) {
    case "baton_pass":
      return ["shorter_crossfade", "smooth_blend", "harmonic_blend"];
    case "pivot_note":
    case "tape_brake":
      return ["beat_aligned", "shorter_crossfade", "smooth_blend"];
    case "ghost_room":
      return ["harmonic_blend", "longer_crossfade", "smooth_blend"];
  }
}

function buildValidationContextWithExtraCandidates(
  context: SpecialistContext,
  extraCandidate?: { candidateId: string; candidate: TransitionScore },
): SpecialistContext {
  if (!context.transitionCandidatesById || !extraCandidate) {
    return context;
  }
  if (context.transitionCandidatesById.has(extraCandidate.candidateId)) {
    return context;
  }
  const expandedMap = new Map(context.transitionCandidatesById);
  expandedMap.set(extraCandidate.candidateId, {
    fromTrackId: extraCandidate.candidate.fromTrackId,
    fromSectionId: extraCandidate.candidate.fromSectionId,
    toTrackId: extraCandidate.candidate.toTrackId,
    toSectionId: extraCandidate.candidate.toSectionId,
    fromExitSec: extraCandidate.candidate.fromExitSec,
    toEntrySec: extraCandidate.candidate.toEntrySec,
  });
  return {
    ...context,
    transitionCandidatesById: expandedMap,
  };
}

function findTransitionIndicesInValidationErrors(
  errors: readonly string[],
  plan: ArrangementPlan,
): number[] {
  const indices = new Set<number>();
  for (const err of errors) {
    const match = /transitions\[(\d+)\]/.exec(err);
    if (match) {
      const idx = Number(match[1]);
      if (idx >= 0 && idx < plan.transitions.length) {
        indices.add(idx);
      }
    }
    const trackBalanceMatch = /^trackBalance:\s+([^\s]+)\s/.exec(err);
    if (trackBalanceMatch) {
      const trackId = trackBalanceMatch[1];
      for (let i = 0; i < plan.transitions.length; i++) {
        if (
          plan.transitions[i].fromTrackId === trackId ||
          plan.transitions[i].toTrackId === trackId
        ) {
          indices.add(i);
        }
      }
    }
  }
  return [...indices];
}

/**
 * Applies a batch of per-seam correction fixes sequentially in timeline order
 * (`i = 0 .. plan.transitions.length - 1`), maintaining shared-track neighbor
 * safety, magic-bridge segment room, clean fallbacks, and final authoritative
 * `validateArrangementContext` compliance.
 */
export function buildBatchTargetedCorrectionPlan(
  plan: ArrangementPlan,
  fixes: ReadonlyArray<BatchCorrectionFix>,
  options?: BuildBatchTargetedCorrectionOptions,
): BatchTargetedCorrectionResult {
  const appliedFixes: AppliedBatchFix[] = [];
  const skippedFixes: SkippedBatchFix[] = [];

  if (!fixes.length) {
    return {
      plan: null,
      appliedFixes,
      fallbackFixes: [],
      skippedFixes,
      changedTransitionIds: [],
    };
  }

  const transitionIdSet = new Set(plan.transitions.map((t) => t.transitionId));
  const fixByTransitionId = new Map<string, BatchCorrectionFix>();
  for (const fix of fixes) {
    if (!transitionIdSet.has(fix.transitionId)) {
      skippedFixes.push({
        transitionId: fix.transitionId,
        preset: fix.preset,
        reason: "Transition ID not found in arrangement plan",
      });
      continue;
    }
    if (fixByTransitionId.has(fix.transitionId)) {
      skippedFixes.push({
        transitionId: fix.transitionId,
        preset: fix.preset,
        reason: "Duplicate fix for transition in same batch",
      });
      continue;
    }
    fixByTransitionId.set(fix.transitionId, fix);
  }

  const durationsByTrackId = buildDurationsMap(options);
  const compiled: ArrangementTransition[] = [];
  const changedIndices: number[] = [];
  const acceptedExtraCandidates: Array<{
    candidateId: string;
    candidate: TransitionScore;
  }> = [];

  for (let i = 0; i < plan.transitions.length; i++) {
    const transition = plan.transitions[i];
    const fix = fixByTransitionId.get(transition.transitionId);
    if (!fix) {
      compiled.push(transition);
      continue;
    }

    const prevCompiled = i > 0 ? compiled[i - 1] : null;
    const nextPlanned =
      i < plan.transitions.length - 1 ? plan.transitions[i + 1] : null;
    const nextFix = nextPlanned
      ? fixByTransitionId.get(nextPlanned.transitionId)
      : undefined;
    const permissions = transition.executionPermissions;
    const mentionsLoudness = /loudness/i.test(fix.issue ?? "");

    let requestedPreset = fix.preset;
    let effectivePreset = fix.preset;
    let usedFallback = false;
    let fallbackReason: string | undefined;

    // Upgrade cosmetic smooth_blend <-> harmonic_blend swaps on loudness jumps
    const isCosmeticBlendSwap =
      (transition.style === "harmonic_blend" &&
        effectivePreset === "smooth_blend") ||
      (transition.style === "smooth_blend" &&
        effectivePreset === "harmonic_blend");
    if (
      mentionsLoudness &&
      (isCosmeticBlendSwap ||
        effectivePreset === "smooth_blend" ||
        effectivePreset === "harmonic_blend")
    ) {
      effectivePreset = "level_match_seam";
      usedFallback = true;
      fallbackReason =
        "Upgraded cosmetic blend swap to level_match_seam for loudness jump";
    }

    const currentSnapshotPlan: ArrangementPlan = {
      ...plan,
      transitions: [...compiled, ...plan.transitions.slice(i)],
    };

    // --- 1. Boundary-moving preset: switch_section_pair ---
    if (effectivePreset === "switch_section_pair") {
      const fromDur = durationsByTrackId.get(transition.fromTrackId) ?? 180;
      const toDur = durationsByTrackId.get(transition.toTrackId) ?? 180;
      const triedSet = getTriedCandidateSet(
        options?.triedCandidateIdsByTransitionId,
        transition.transitionId,
      );
      const nextAlsoSwitches = nextFix?.preset === "switch_section_pair";
      const mergedCandidates = collectMergedPairCandidates(
        transition.fromTrackId,
        transition.toTrackId,
        options,
      );

      const eligibleCandidates = mergedCandidates.filter((candidate) => {
        const candId = createTransitionCandidateAuthority(candidate);
        if (candId === transition.transitionCandidateId) return false;
        if (triedSet.has(candId)) return false;
        if (
          Math.abs(candidate.fromExitSec - transition.fromExitSec) < 3 &&
          Math.abs(candidate.toEntrySec - transition.toEntrySec) < 3
        ) {
          return false;
        }

        // Left gap strictly against already-compiled predecessor
        const minLeftGap = Math.max(
          transition.duration,
          prevCompiled?.duration ?? 0,
          18,
        );
        const leftSeg = prevCompiled
          ? candidate.fromExitSec - prevCompiled.toEntrySec
          : candidate.fromExitSec;
        if (leftSeg < minLeftGap) return false;

        // Right gap against planned successor (+ extra room reservation if i+1
        // ALSO has a queued switch_section_pair so seam i cannot starve seam i+1)
        if (nextPlanned) {
          const minRightGap = nextAlsoSwitches
            ? Math.max(transition.duration, nextPlanned.duration, 24)
            : Math.max(transition.duration, nextPlanned.duration, 18);
          if (nextPlanned.fromExitSec - candidate.toEntrySec < minRightGap) {
            return false;
          }
          if (
            nextAlsoSwitches &&
            toDur - candidate.toEntrySec < Math.max(nextPlanned.duration, 24)
          ) {
            return false;
          }
        } else {
          // Closing-track fairness on the last seam
          if (toDur - candidate.toEntrySec <= transition.duration + 0.5) {
            return false;
          }
          if (toDur > 45 && toDur - candidate.toEntrySec < 25) {
            return false;
          }
        }

        return true;
      });

      const scoreAlternate = (candidate: TransitionScore): number => {
        const exitPct = fromDur > 0 ? (candidate.fromExitSec / fromDur) * 100 : 50;
        const isOutro =
          fromDur > 35 &&
          (exitPct >= 92 || fromDur - candidate.fromExitSec <= 10);
        const isColdStart = toDur > 40 && candidate.toEntrySec <= 4;
        return (
          candidate.score +
          (!isOutro && !isColdStart ? 0.3 : 0) -
          (isOutro ? 0.2 : 0) -
          (isColdStart ? 0.22 : 0)
        );
      };

      const sortedAlts = [...eligibleCandidates].sort(
        (a, b) => scoreAlternate(b) - scoreAlternate(a),
      );

      let chosenAlt: TransitionScore | null = null;
      let chosenAltId: string | null = null;
      for (const alt of sortedAlts) {
        const candId = createTransitionCandidateAuthority(alt);
        const preferredStyle =
          transition.style === "dramatic_cut" ||
          transition.style === "reset_moment"
            ? permissions?.styleMutable === true &&
              permissions.allowedStyles?.includes("harmonic_blend")
              ? "harmonic_blend"
              : transition.style
            : transition.style;
        const trialTransition: ArrangementTransition = {
          ...transition,
          transitionCandidateId: candId,
          fromSectionId: alt.fromSectionId,
          toSectionId: alt.toSectionId,
          fromExitSec: alt.fromExitSec,
          toEntrySec: alt.toEntrySec,
          style: preferredStyle,
          notes: appendPresetTag(transition.notes, "switch_section_pair"),
        };

        if (options?.context) {
          const trialPlan: ArrangementPlan = {
            ...plan,
            arrangementVersion: plan.arrangementVersion + 1,
            transitions: [
              ...compiled,
              trialTransition,
              ...plan.transitions.slice(i + 1),
            ],
          };
          const validationCtx = buildValidationContextWithExtraCandidates(
            options.context,
            { candidateId: candId, candidate: alt },
          );
          if (validateArrangementContext(trialPlan, validationCtx).length === 0) {
            chosenAlt = alt;
            chosenAltId = candId;
            break;
          }
        } else {
          chosenAlt = alt;
          chosenAltId = candId;
          break;
        }
      }

      if (chosenAlt && chosenAltId) {
        const preferredStyle =
          transition.style === "dramatic_cut" ||
          transition.style === "reset_moment"
            ? permissions?.styleMutable === true &&
              permissions.allowedStyles?.includes("harmonic_blend")
              ? "harmonic_blend"
              : transition.style
            : transition.style;
        const nextTransition: ArrangementTransition = {
          ...transition,
          transitionCandidateId: chosenAltId,
          fromSectionId: chosenAlt.fromSectionId,
          toSectionId: chosenAlt.toSectionId,
          fromExitSec: chosenAlt.fromExitSec,
          toEntrySec: chosenAlt.toEntrySec,
          style: preferredStyle,
          notes: appendPresetTag(transition.notes, "switch_section_pair"),
        };
        if (
          options?.context?.transitionCandidatesById &&
          !options.context.transitionCandidatesById.has(chosenAltId)
        ) {
          acceptedExtraCandidates.push({
            candidateId: chosenAltId,
            candidate: chosenAlt,
          });
        }
        compiled.push(nextTransition);
        changedIndices.push(i);
        appliedFixes.push({
          transitionId: transition.transitionId,
          requestedPreset,
          appliedPreset: "switch_section_pair",
          usedFallback: false,
        });
        continue;
      }

      // No collision-free alternate candidate exists: fall back cleanly to a
      // non-boundary preset (`level_match_seam` if loudness-related, else
      // `ghost_room` if magic room permits, else `longer_crossfade`/`smooth_blend`).
      const switchFallbacks: CorrectionPreset[] = mentionsLoudness
        ? ["level_match_seam", "longer_crossfade", "smooth_blend"]
        : [
            ...(hasMagicBridgeSegmentRoom(
              currentSnapshotPlan,
              i,
              transition.duration,
              durationsByTrackId,
              "ghost_room",
            )
              ? (["ghost_room"] as const)
              : []),
            "longer_crossfade",
            "smooth_blend",
            "harmonic_blend",
            "shorter_crossfade",
          ];

      let appliedFallback = false;
      for (const fb of switchFallbacks) {
        const res = applyNonBoundaryPresetToTransition(transition, fb);
        if (res.changed) {
          compiled.push(res.next);
          changedIndices.push(i);
          appliedFixes.push({
            transitionId: transition.transitionId,
            requestedPreset,
            appliedPreset: fb,
            usedFallback: true,
            fallbackReason:
              "No collision-free alternate section pair candidate available",
          });
          appliedFallback = true;
          break;
        }
      }
      if (!appliedFallback) {
        compiled.push(transition);
        skippedFixes.push({
          transitionId: transition.transitionId,
          preset: requestedPreset,
          reason:
            "No collision-free alternate section pair and no permitted non-boundary fallback",
        });
      }
      continue;
    }

    // --- 2. Magic bridge presets: verify segment room before applying ---
    if (isMagicBridgeStyle(effectivePreset)) {
      const hasRoom = hasMagicBridgeSegmentRoom(
        currentSnapshotPlan,
        i,
        transition.duration,
        durationsByTrackId,
        effectivePreset,
      );
      if (hasRoom) {
        const res = applyNonBoundaryPresetToTransition(
          transition,
          effectivePreset,
        );
        if (res.changed) {
          compiled.push(res.next);
          changedIndices.push(i);
          appliedFixes.push({
            transitionId: transition.transitionId,
            requestedPreset,
            appliedPreset: effectivePreset,
            usedFallback,
            fallbackReason,
          });
          continue;
        }
      }

      // Insufficient magic segment room (or style not permitted/already active)
      const roomReason = hasRoom
        ? `Magic style ${effectivePreset} is not permitted or already applied`
        : `Insufficient segment room for magic bridge ${effectivePreset}`;
      let appliedMagicFallback = false;
      for (const fb of magicFallbackChain(effectivePreset)) {
        const res = applyNonBoundaryPresetToTransition(transition, fb);
        if (res.changed) {
          compiled.push(res.next);
          changedIndices.push(i);
          appliedFixes.push({
            transitionId: transition.transitionId,
            requestedPreset,
            appliedPreset: fb,
            usedFallback: true,
            fallbackReason: roomReason,
          });
          appliedMagicFallback = true;
          break;
        }
      }
      if (!appliedMagicFallback) {
        compiled.push(transition);
        skippedFixes.push({
          transitionId: transition.transitionId,
          preset: requestedPreset,
          reason: `${roomReason}; no permitted fallback available`,
        });
      }
      continue;
    }

    // --- 3. Standard non-boundary presets (level_match_seam, trim_dead_air,
    //        shorter_crossfade, longer_crossfade, direct style presets) ---
    const res = applyNonBoundaryPresetToTransition(transition, effectivePreset);
    if (res.changed) {
      compiled.push(res.next);
      changedIndices.push(i);
      appliedFixes.push({
        transitionId: transition.transitionId,
        requestedPreset,
        appliedPreset: effectivePreset,
        usedFallback,
        fallbackReason,
      });
    } else {
      compiled.push(transition);
      skippedFixes.push({
        transitionId: transition.transitionId,
        preset: requestedPreset,
        reason: res.reason ?? "Preset produced no permitted change",
      });
    }
  }

  if (changedIndices.length === 0) {
    return {
      plan: null,
      appliedFixes: [],
      fallbackFixes: [],
      skippedFixes,
      changedTransitionIds: [],
    };
  }

  // Register any chosen extra authoritative candidates into context so the
  // final authoritative validation (and caller's subsequent checks) pass.
  if (options?.context?.transitionCandidatesById) {
    for (const extra of acceptedExtraCandidates) {
      options.context.transitionCandidatesById.set(extra.candidateId, {
        fromTrackId: extra.candidate.fromTrackId,
        fromSectionId: extra.candidate.fromSectionId,
        toTrackId: extra.candidate.toTrackId,
        toSectionId: extra.candidate.toSectionId,
        fromExitSec: extra.candidate.fromExitSec,
        toEntrySec: extra.candidate.toEntrySec,
      });
    }
  }

  // Final authoritative validateArrangementContext guard: if any combination of
  // mutations produced a context error, revert offending seam(s) so the
  // returned plan is ALWAYS context-valid.
  const finalTransitions = [...compiled];
  const mutatedIndexSet = new Set(changedIndices);

  if (options?.context) {
    let candidatePlan: ArrangementPlan = {
      ...plan,
      arrangementVersion: plan.arrangementVersion + 1,
      transitions: finalTransitions,
    };
    let errors = validateArrangementContext(candidatePlan, options.context);

    while (errors.length > 0 && mutatedIndexSet.size > 0) {
      const errorIndices = findTransitionIndicesInValidationErrors(
        errors,
        candidatePlan,
      ).filter((idx) => mutatedIndexSet.has(idx));

      // Prefer reverting the highest-index offending mutated seam, or the last
      // mutated seam if the error is global (e.g. estimatedDurationSec).
      const idxToRevert =
        errorIndices.length > 0
          ? errorIndices[errorIndices.length - 1]
          : [...mutatedIndexSet][mutatedIndexSet.size - 1];

      const revertedId = plan.transitions[idxToRevert].transitionId;
      finalTransitions[idxToRevert] = plan.transitions[idxToRevert];
      mutatedIndexSet.delete(idxToRevert);

      const appliedIdx = appliedFixes.findIndex(
        (f) => f.transitionId === revertedId,
      );
      if (appliedIdx >= 0) {
        const [removed] = appliedFixes.splice(appliedIdx, 1);
        skippedFixes.push({
          transitionId: removed.transitionId,
          preset: removed.requestedPreset,
          reason: `Reverted during final arrangement validation: ${errors[0]}`,
        });
      }

      candidatePlan = {
        ...plan,
        arrangementVersion: plan.arrangementVersion + 1,
        transitions: finalTransitions,
      };
      errors = validateArrangementContext(candidatePlan, options.context);
    }

    if (mutatedIndexSet.size === 0 || errors.length > 0) {
      return {
        plan: null,
        appliedFixes: [],
        fallbackFixes: [],
        skippedFixes,
        changedTransitionIds: [],
      };
    }
  }

  const parsedPlan = ArrangementPlanSchema.parse({
    ...plan,
    arrangementVersion: plan.arrangementVersion + 1,
    transitions: finalTransitions,
  });

  const changedTransitionIds = [...mutatedIndexSet]
    .sort((a, b) => a - b)
    .map((idx) => parsedPlan.transitions[idx].transitionId);

  return {
    plan: parsedPlan,
    appliedFixes,
    fallbackFixes: appliedFixes.filter((f) => f.usedFallback),
    skippedFixes,
    changedTransitionIds,
  };
}

// ============================================================================
// Selective Per-Seam Rollback Engine (with Coupled-Neighbor Safety)
// ============================================================================

export type SeamRollbackComparison = {
  transitionId: string;
  before: SeamClassificationInput;
  after: SeamClassificationInput;
  targetedDefect?: SeamDefectKind | null;
};

export type ReconcileSelectiveRollbackInput = {
  beforePlan: ArrangementPlan;
  afterPlan: ArrangementPlan;
  editedTransitionIds?: readonly string[];
  comparisons:
    | ReadonlyArray<SeamRollbackComparison>
    | Record<string, Omit<SeamRollbackComparison, "transitionId">>;
  context?: SpecialistContext;
};

export type ReconcileSelectiveRollbackResult = {
  plan: ArrangementPlan;
  keptTransitionIds: string[];
  revertedTransitionIds: string[];
  coupledRevertIds: string[];
  decisionsById: Record<string, SeamDeltaDecision>;
};

function checkDirectAdjacentSegmentCollisions(plan: ArrangementPlan): string[] {
  const errors: string[] = [];
  for (let i = 0; i < plan.transitions.length - 1; i++) {
    const curr = plan.transitions[i];
    const next = plan.transitions[i + 1];
    if (curr.toTrackId !== next.fromTrackId) continue;
    const avail = next.fromExitSec - curr.toEntrySec;
    const required = Math.max(curr.duration, next.duration);
    if (avail < required) {
      errors.push(
        `transitions[${i + 1}].fromExitSec: Intermediate segment for track ${curr.toTrackId} has ${avail.toFixed(3)}s available after transitions[${i}].toEntrySec but requires at least ${required.toFixed(3)}s`,
      );
    }
  }
  return errors;
}

/**
 * Reconciles a batch repair pass seam-by-seam using `evaluateSeamDelta`:
 * keeps seams that materially improved, reverts seams that regressed or fell in
 * the noise band, and atomically reverts any kept neighbor coupled to a
 * reverted seam via a shared-track collision until `validateArrangementContext`
 * passes with 0 errors.
 */
export function reconcileSelectiveRollback(
  input: ReconcileSelectiveRollbackInput,
): ReconcileSelectiveRollbackResult {
  const { beforePlan, afterPlan, context } = input;
  const comparisonMap = new Map<string, SeamRollbackComparison>();

  if (Array.isArray(input.comparisons)) {
    for (const item of input.comparisons) {
      comparisonMap.set(item.transitionId, item);
    }
  } else {
    for (const [transitionId, item] of Object.entries(input.comparisons)) {
      comparisonMap.set(transitionId, { transitionId, ...item });
    }
  }

  const indexById = new Map<string, number>();
  beforePlan.transitions.forEach((t, idx) => indexById.set(t.transitionId, idx));

  const editedIds = new Set<string>();
  if (input.editedTransitionIds) {
    for (const id of input.editedTransitionIds) {
      if (indexById.has(id)) editedIds.add(id);
    }
  } else {
    for (const id of comparisonMap.keys()) {
      if (indexById.has(id)) editedIds.add(id);
    }
    for (let i = 0; i < beforePlan.transitions.length; i++) {
      const b = beforePlan.transitions[i];
      const a = afterPlan.transitions[i];
      if (a && JSON.stringify(b) !== JSON.stringify(a)) {
        editedIds.add(b.transitionId);
      }
    }
  }

  const decisionsById: Record<string, SeamDeltaDecision> = {};
  const keptSet = new Set<string>();
  const revertedSet = new Set<string>();
  const coupledRevertIds: string[] = [];

  for (const transitionId of editedIds) {
    const comp = comparisonMap.get(transitionId);
    if (!comp) {
      revertedSet.add(transitionId);
      continue;
    }
    const targetedDefect =
      comp.targetedDefect !== undefined
        ? comp.targetedDefect
        : classifySeamHealth(comp.before).primaryDefect;
    const decision = evaluateSeamDelta({
      before: comp.before,
      after: comp.after,
      targetedDefect,
    });
    decisionsById[transitionId] = decision;
    if (decision.decision === "keep") {
      keptSet.add(transitionId);
    } else {
      revertedSet.add(transitionId);
    }
  }

  const assembleMerged = (): ArrangementPlan => {
    const mergedTransitions = beforePlan.transitions.map((beforeT, idx) => {
      const afterT = afterPlan.transitions[idx];
      if (afterT && keptSet.has(beforeT.transitionId)) {
        return afterT;
      }
      return beforeT;
    });
    return ArrangementPlanSchema.parse({
      ...beforePlan,
      arrangementVersion:
        keptSet.size > 0
          ? Math.max(beforePlan.arrangementVersion, afterPlan.arrangementVersion)
          : beforePlan.arrangementVersion,
      transitions: mergedTransitions,
    });
  };

  const validateMerged = (plan: ArrangementPlan): string[] => {
    const direct = checkDirectAdjacentSegmentCollisions(plan);
    if (!context) return direct;
    const ctxErrors = validateArrangementContext(plan, context);
    return ctxErrors.length > 0 ? ctxErrors : direct;
  };

  let mergedPlan = assembleMerged();
  let errors = validateMerged(mergedPlan);

  while (errors.length > 0 && keptSet.size > 0) {
    let revertedAnyInIteration = false;

    // 1. Find any direct adjacent collision (k, k+1) where one side was
    //    reverted and the neighbor is still kept -> atomically revert neighbor.
    for (let k = 0; k < mergedPlan.transitions.length - 1; k++) {
      const curr = mergedPlan.transitions[k];
      const next = mergedPlan.transitions[k + 1];
      if (curr.toTrackId !== next.fromTrackId) continue;
      const avail = next.fromExitSec - curr.toEntrySec;
      const required = Math.max(curr.duration, next.duration);
      if (avail < required) {
        const currKept = keptSet.has(curr.transitionId);
        const nextKept = keptSet.has(next.transitionId);
        if (currKept && revertedSet.has(next.transitionId)) {
          keptSet.delete(curr.transitionId);
          revertedSet.add(curr.transitionId);
          coupledRevertIds.push(curr.transitionId);
          revertedAnyInIteration = true;
        } else if (nextKept && revertedSet.has(curr.transitionId)) {
          keptSet.delete(next.transitionId);
          revertedSet.add(next.transitionId);
          coupledRevertIds.push(next.transitionId);
          revertedAnyInIteration = true;
        } else if (currKept || nextKept) {
          // Both kept or one unedited: revert whichever is kept (lowest SQI delta first)
          const candidates = [curr, next].filter((t) => keptSet.has(t.transitionId));
          candidates.sort(
            (a, b) =>
              (decisionsById[a.transitionId]?.sqiDelta ?? 0) -
              (decisionsById[b.transitionId]?.sqiDelta ?? 0),
          );
          const victim = candidates[0];
          if (victim) {
            keptSet.delete(victim.transitionId);
            revertedSet.add(victim.transitionId);
            coupledRevertIds.push(victim.transitionId);
            revertedAnyInIteration = true;
          }
        }
      }
    }

    // 2. If errors remain (e.g. trackBalance or estimatedDurationSec caused by
    //    reverting one seam while keeping a coupled neighbor), revert a kept
    //    seam referenced in the errors (preferring neighbors of reverted seams,
    //    otherwise lowest sqiDelta).
    if (!revertedAnyInIteration) {
      const referencedKeptIds = findTransitionIndicesInValidationErrors(
        errors,
        mergedPlan,
      )
        .map((idx) => mergedPlan.transitions[idx].transitionId)
        .filter((id) => keptSet.has(id));

      const pool =
        referencedKeptIds.length > 0 ? referencedKeptIds : [...keptSet];

      pool.sort((aId, bId) => {
        const aIdx = indexById.get(aId) ?? 0;
        const bIdx = indexById.get(bId) ?? 0;
        const aAdjToReverted =
          (aIdx > 0 &&
            revertedSet.has(beforePlan.transitions[aIdx - 1].transitionId)) ||
          (aIdx < beforePlan.transitions.length - 1 &&
            revertedSet.has(beforePlan.transitions[aIdx + 1].transitionId));
        const bAdjToReverted =
          (bIdx > 0 &&
            revertedSet.has(beforePlan.transitions[bIdx - 1].transitionId)) ||
          (bIdx < beforePlan.transitions.length - 1 &&
            revertedSet.has(beforePlan.transitions[bIdx + 1].transitionId));
        if (aAdjToReverted !== bAdjToReverted) {
          return aAdjToReverted ? -1 : 1;
        }
        return (
          (decisionsById[aId]?.sqiDelta ?? 0) -
          (decisionsById[bId]?.sqiDelta ?? 0)
        );
      });

      const victimId = pool[0];
      if (!victimId) break;
      keptSet.delete(victimId);
      revertedSet.add(victimId);
      coupledRevertIds.push(victimId);
    }

    mergedPlan = assembleMerged();
    errors = validateMerged(mergedPlan);
  }

  const orderedIds = beforePlan.transitions.map((t) => t.transitionId);
  return {
    plan: mergedPlan,
    keptTransitionIds: orderedIds.filter((id) => keptSet.has(id)),
    revertedTransitionIds: orderedIds.filter((id) => revertedSet.has(id)),
    coupledRevertIds,
    decisionsById,
  };
}

// ============================================================================
// Escalation Selector (Ladders, Even/Odd Adjacency, Global Budget Caps)
// ============================================================================

export type SeamHealthEntry = {
  transitionId: string;
  transitionIndex: number;
  health: SeamHealthClassification;
  issue?: string;
  allowedPresets?: readonly CorrectionPreset[];
};

export type SelectNextEscalationFixesInput = {
  seams: ReadonlyArray<SeamHealthEntry>;
  triedPresetsByTransitionId:
    | Map<string, Set<CorrectionPreset> | ReadonlySet<CorrectionPreset>>
    | Record<string, Iterable<CorrectionPreset>>;
  budgetUsage: AutoRepairBudgetUsage;
  /** 0-indexed pass number within current journey (Pass 1 = 0, Pass 2 = 1, ...). */
  passIndex: number;
  plan?: ArrangementPlan;
  durationsByTrackId?: Map<string, number> | Record<string, number>;
  budgetLimits?: Partial<typeof AUTO_REPAIR_BUDGET>;
};

export type EscalationFixSelection = {
  transitionId: string;
  transitionIndex: number;
  preset: CorrectionPreset;
  defect: SeamDefectKind;
  sqi: number;
  issue?: string;
};

export type DeferredSeamEscalation = {
  transitionId: string;
  transitionIndex: number;
  reason: string;
};

export type SelectNextEscalationFixesResult = {
  fixes: EscalationFixSelection[];
  deferred: DeferredSeamEscalation[];
  exhaustedTransitionIds: string[];
  budgetStopReason: string | null;
  plannedDemucsRuns: number;
};

function getTriedPresetsSet(
  source: SelectNextEscalationFixesInput["triedPresetsByTransitionId"],
  transitionId: string,
): Set<CorrectionPreset> {
  if (!source) return new Set();
  const entry =
    source instanceof Map
      ? source.get(transitionId)
      : Object.prototype.hasOwnProperty.call(source, transitionId)
        ? source[transitionId]
        : undefined;
  return entry ? new Set(entry) : new Set();
}

/**
 * Selects the next batch of bounded per-seam correction presets for all RED
 * seams, walking `SEAM_ESCALATION_LADDERS[primaryDefect]` without repeating
 * already-tried presets, applying the even/odd adjacency heuristic for
 * `switch_section_pair`, deferring `baton_pass` until Pass 2+ (`passIndex >= 1`),
 * and strictly enforcing every global cap in `AUTO_REPAIR_BUDGET`.
 */
export function selectNextEscalationFixes(
  input: SelectNextEscalationFixesInput,
): SelectNextEscalationFixesResult {
  const limits = {
    ...AUTO_REPAIR_BUDGET,
    ...(input.budgetLimits ?? {}),
  };
  const usage = input.budgetUsage;

  const emptyStop = (budgetStopReason: string): SelectNextEscalationFixesResult => ({
    fixes: [],
    deferred: [],
    exhaustedTransitionIds: [],
    budgetStopReason,
    plannedDemucsRuns: 0,
  });

  if (usage.seamPassesCurrentJourney >= limits.maxSeamPassesPerJourney) {
    return emptyStop("maxSeamPassesPerJourney reached");
  }
  if (usage.seamPassesGlobal >= limits.maxSeamPassesGlobal) {
    return emptyStop("maxSeamPassesGlobal reached");
  }
  if (usage.repairWallClockMs >= limits.maxRepairWallClockMsGlobal) {
    return emptyStop("maxRepairWallClockMsGlobal reached");
  }
  if (usage.totalCycleWallClockMs >= limits.maxTotalCycleWallClockMsGlobal) {
    return emptyStop("maxTotalCycleWallClockMsGlobal reached");
  }

  const remainingSeamRenders =
    limits.maxRepairSeamRendersGlobal - usage.repairSeamRendersGlobal;
  if (remainingSeamRenders <= 0) {
    return emptyStop("maxRepairSeamRendersGlobal reached");
  }

  const remainingAiSeamCalls =
    limits.maxAiSeamScoringCallsGlobal - repairAiSeamCallsUsed(usage);
  if (remainingAiSeamCalls <= 0) {
    return emptyStop("maxAiSeamScoringCallsGlobal reached");
  }

  const remainingAiTotalCalls =
    limits.maxAiCallsTotalGlobal - totalAiCallsUsed(usage);
  if (remainingAiTotalCalls <= 0) {
    return emptyStop("maxAiCallsTotalGlobal reached");
  }

  const maxFixesThisPass = Math.min(
    remainingSeamRenders,
    remainingAiSeamCalls,
    remainingAiTotalCalls,
  );

  // Prioritize RED seams by severity (lowest SQI first, deterministic index tie-break)
  const redSeams = input.seams
    .filter(
      (s): s is SeamHealthEntry & { health: SeamHealthClassification & { primaryDefect: SeamDefectKind } } =>
        s.health.tone === "bad" && s.health.primaryDefect !== null,
    )
    .sort((a, b) => {
      if (a.health.sqi !== b.health.sqi) return a.health.sqi - b.health.sqi;
      return a.transitionIndex - b.transitionIndex;
    });

  const fixes: EscalationFixSelection[] = [];
  const deferred: DeferredSeamEscalation[] = [];
  const exhaustedTransitionIds: string[] = [];
  const chosenSwitchIndices = new Set<number>();
  let plannedDemucsRuns = 0;

  for (const seam of redSeams) {
    if (fixes.length >= maxFixesThisPass) {
      deferred.push({
        transitionId: seam.transitionId,
        transitionIndex: seam.transitionIndex,
        reason: "Deferred by remaining repair render / AI scoring budget cap",
      });
      continue;
    }

    const defect = seam.health.primaryDefect;
    const ladder = SEAM_ESCALATION_LADDERS[defect] ?? [];
    const tried = getTriedPresetsSet(
      input.triedPresetsByTransitionId,
      seam.transitionId,
    );
    const hasAdjacentSwitch =
      chosenSwitchIndices.has(seam.transitionIndex - 1) ||
      chosenSwitchIndices.has(seam.transitionIndex + 1);

    let selectedPreset: CorrectionPreset | null = null;
    let deferredReason: string | null = null;

    for (const preset of ladder) {
      if (tried.has(preset)) continue;
      if (seam.allowedPresets && !seam.allowedPresets.includes(preset)) {
        continue;
      }

      if (preset === "switch_section_pair" && hasAdjacentSwitch) {
        if (!deferredReason) {
          deferredReason =
            "Deferred switch_section_pair due to adjacent higher-severity switch_section_pair";
        }
        continue;
      }

      if (preset === "baton_pass") {
        if (input.passIndex < 1) {
          if (!deferredReason) {
            deferredReason = "Deferred baton_pass (Demucs) until Pass 2+";
          }
          continue;
        }
        if (usage.demucsRunsGlobal + plannedDemucsRuns >= limits.maxDemucsRunsGlobal) {
          continue;
        }
      }

      if (input.plan && isMagicBridgeStyle(preset)) {
        const planTransition = input.plan.transitions[seam.transitionIndex];
        if (
          planTransition &&
          !hasMagicBridgeSegmentRoom(
            input.plan,
            seam.transitionIndex,
            planTransition.duration,
            input.durationsByTrackId,
            preset,
          )
        ) {
          continue;
        }
      }

      selectedPreset = preset;
      break;
    }

    if (selectedPreset) {
      if (selectedPreset === "switch_section_pair") {
        chosenSwitchIndices.add(seam.transitionIndex);
      }
      if (selectedPreset === "baton_pass") {
        plannedDemucsRuns += 1;
      }
      fixes.push({
        transitionId: seam.transitionId,
        transitionIndex: seam.transitionIndex,
        preset: selectedPreset,
        defect,
        sqi: seam.health.sqi,
        issue: seam.issue ?? seam.health.detailText ?? seam.health.badgeText ?? undefined,
      });
    } else if (deferredReason) {
      deferred.push({
        transitionId: seam.transitionId,
        transitionIndex: seam.transitionIndex,
        reason: deferredReason,
      });
    } else {
      exhaustedTransitionIds.push(seam.transitionId);
    }
  }

  return {
    fixes,
    deferred,
    exhaustedTransitionIds,
    budgetStopReason: null,
    plannedDemucsRuns,
  };
}
