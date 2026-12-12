import fs from "node:fs";
import path from "node:path";
import {
  CandidateAutoRepairSummarySchema,
  DraftQualityOutcomeSchema,
  DraftVerificationCoverageSchema,
  QualityReviewSchema,
  RenderCandidateSchema,
  type CandidateAutoRepairSummary,
  type CandidateManifest,
  type QualityReview,
  type RenderCandidate,
} from "../types/specialistWorkflow";
import type {
  DraftQualityOutcome,
  DraftVerificationCoverage,
} from "../shared/qualityThresholds";
import {
  appendCandidateTechnicalEvaluation,
  applyCandidateReview,
  getSessionDirectory,
  readCandidateManifest,
  registerCandidate,
  sha256File,
  validateSessionId,
  withSessionLock,
} from "./candidateStore";
import { writeJsonAtomic } from "./jsonStore";

export type ProbeJournalStatus =
  | "rendering"
  | "verified"
  | "promoting"
  | "promoted"
  | "discarded";

export type ProbeJournalEntry = {
  probeId: string;
  promotionIdempotencyKey?: string | null;
  status: ProbeJournalStatus;
  probePath: string;
  targetCandidateId: string;
  targetCandidatePath: string;
  sha256: string;
  sizeBytes: number;
  planHash: string | null;
  arrangementVersion: number;
  executionVersion: number;
  parentCandidateId: string | null;
  candidatePayload: RenderCandidate;
  technicalEvaluation?: {
    blockingIssues: string[];
    warnings: string[];
    evaluatedAt?: string;
  } | null;
  qualityReview: QualityReview | null;
  autoRepairSummary: CandidateAutoRepairSummary | null;
  qualityOutcome: DraftQualityOutcome | null;
  verificationCoverage: DraftVerificationCoverage | null;
  seamSlicePaths?: string[];
  updatedAt: string;
};

export type ProbeJournalFile = {
  schemaVersion: 1;
  sessionId: string;
  probes: ProbeJournalEntry[];
  updatedAt: string;
};

export function probeJournalPath(workDir: string, sessionId: string): string {
  return path.join(getSessionDirectory(workDir, sessionId), "probe-journal.json");
}

export function readProbeJournal(
  workDir: string,
  sessionId: string,
): ProbeJournalFile {
  const filePath = probeJournalPath(workDir, sessionId);
  if (!fs.existsSync(filePath)) {
    return {
      schemaVersion: 1,
      sessionId,
      probes: [],
      updatedAt: new Date().toISOString(),
    };
  }
  const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
  if (!parsed || parsed.schemaVersion !== 1 || !Array.isArray(parsed.probes)) {
    throw new Error(`Probe journal is corrupt for session ${sessionId}`);
  }
  return parsed as ProbeJournalFile;
}

function writeProbeJournalAtomic(
  workDir: string,
  sessionId: string,
  journal: ProbeJournalFile,
) {
  const filePath = probeJournalPath(workDir, sessionId);
  writeJsonAtomic(filePath, {
    ...journal,
    schemaVersion: 1,
    sessionId,
    updatedAt: new Date().toISOString(),
  } satisfies ProbeJournalFile);
}

function isRegularFileInsideSession(
  sessionDir: string,
  filePath: string,
): boolean {
  if (!filePath || !fs.existsSync(filePath)) return false;
  try {
    const resolvedSession = fs.realpathSync.native(sessionDir);
    const resolvedFile = path.resolve(filePath);
    const parent = fs.realpathSync.native(path.dirname(resolvedFile));
    if (
      parent !== resolvedSession &&
      !parent.startsWith(resolvedSession + path.sep)
    ) {
      return false;
    }
    const stat = fs.lstatSync(resolvedFile);
    return stat.isFile() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}

function safeUnlinkScratchFile(
  sessionDir: string,
  filePath: string,
  cleanedFiles: string[],
) {
  if (!filePath) return;
  const base = path.basename(filePath);
  if (
    !base.startsWith("internal-probe-") &&
    !base.startsWith("probe-seam-")
  ) {
    return;
  }
  if (!isRegularFileInsideSession(sessionDir, filePath)) return;
  try {
    fs.rmSync(filePath, { force: true });
    cleanedFiles.push(filePath);
  } catch {
    // Best-effort cleanup of scratch files
  }
}

function cleanupSessionScratchProbes(
  sessionDir: string,
  protectedPaths: Set<string>,
): string[] {
  const cleanedFiles: string[] = [];
  if (!fs.existsSync(sessionDir)) return cleanedFiles;
  for (const entry of fs.readdirSync(sessionDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const name = entry.name;
    const isScratch =
      (name.startsWith("internal-probe-") && name.endsWith(".mp3")) ||
      (name.startsWith("probe-seam-") && name.endsWith(".mp3")) ||
      name.startsWith("internal-probe-") && name.endsWith(".part");
    if (!isScratch) continue;
    const fullPath = path.join(sessionDir, name);
    if (protectedPaths.has(path.resolve(fullPath))) continue;
    safeUnlinkScratchFile(sessionDir, fullPath, cleanedFiles);
  }
  return cleanedFiles;
}

function commitCandidateToManifest(input: {
  workDir: string;
  sessionId: string;
  candidate: RenderCandidate;
  technicalEvaluation?: ProbeJournalEntry["technicalEvaluation"];
  qualityReview?: QualityReview | null;
}): { candidate: RenderCandidate; manifest: CandidateManifest } {
  const { workDir, sessionId, candidate, technicalEvaluation, qualityReview } =
    input;
  let manifest = readCandidateManifest(workDir, sessionId);
  const existing = manifest.candidates.find(
    (item) => item.candidateId === candidate.candidateId,
  );
  if (existing) {
    if (existing.sha256 !== candidate.sha256) {
      throw new Error(
        `Target candidate ${candidate.candidateId} already exists with a different SHA-256`,
      );
    }
  } else {
    manifest = registerCandidate(workDir, sessionId, candidate, "automatic");
  }

  if (
    !manifest.technicalEvaluations.some(
      (item) => item.candidateId === candidate.candidateId,
    )
  ) {
    manifest = appendCandidateTechnicalEvaluation(workDir, sessionId, {
      candidateId: candidate.candidateId,
      candidateVersion: candidate.candidateVersion,
      technicallyValid: candidate.technicallyValid,
      blockingIssues: technicalEvaluation?.blockingIssues ?? [],
      warnings: technicalEvaluation?.warnings ?? candidate.warnings,
      policyVersion: 1,
      evaluatedAt: technicalEvaluation?.evaluatedAt ?? new Date().toISOString(),
    });
  }

  if (qualityReview) {
    const normalizedReview = QualityReviewSchema.parse({
      ...qualityReview,
      candidateId: candidate.candidateId,
      candidateVersion: candidate.candidateVersion,
      arrangementVersion: candidate.arrangementVersion,
    });
    const alreadyRecorded = manifest.musicalReviews.some(
      (item) =>
        item.candidateId === normalizedReview.candidateId &&
        item.reviewedAt === normalizedReview.reviewedAt,
    );
    if (!alreadyRecorded) {
      manifest = applyCandidateReview(workDir, sessionId, normalizedReview);
    }
  }

  const finalCandidate =
    manifest.candidates.find((c) => c.candidateId === candidate.candidateId) ??
    candidate;
  return { candidate: finalCandidate, manifest };
}

export async function recordProbeJournalEntry(
  workDir: string,
  sessionId: string,
  entry: Omit<ProbeJournalEntry, "updatedAt"> & { updatedAt?: string },
): Promise<ProbeJournalEntry> {
  validateSessionId(sessionId);
  return withSessionLock(sessionId, async () => {
    const journal = readProbeJournal(workDir, sessionId);
    const normalized: ProbeJournalEntry = {
      ...entry,
      updatedAt: entry.updatedAt ?? new Date().toISOString(),
    };
    const idx = journal.probes.findIndex((p) => p.probeId === normalized.probeId);
    if (idx >= 0) {
      journal.probes[idx] = normalized;
    } else {
      journal.probes.push(normalized);
    }
    writeProbeJournalAtomic(workDir, sessionId, journal);
    return normalized;
  });
}

export async function promoteProbeToCandidate(input: {
  workDir: string;
  sessionId: string;
  probeId: string;
  promotionIdempotencyKey?: string | null;
  qualityOutcome?: DraftQualityOutcome | null;
  verificationCoverage?: DraftVerificationCoverage | null;
  autoRepairSummary?: CandidateAutoRepairSummary | null;
  qualityReview?: QualityReview | null;
}): Promise<{
  candidate: RenderCandidate;
  manifest: CandidateManifest;
  replayed: boolean;
}> {
  validateSessionId(input.sessionId);
  const promotionKey = input.promotionIdempotencyKey?.trim() || null;

  return withSessionLock(input.sessionId, async () => {
    const sessionDir = getSessionDirectory(input.workDir, input.sessionId);
    const journal = readProbeJournal(input.workDir, input.sessionId);

    // 1. Idempotency replay by promotionIdempotencyKey
    if (promotionKey) {
      const byKey = journal.probes.find(
        (p) => p.promotionIdempotencyKey === promotionKey,
      );
      if (byKey && byKey.status === "promoted") {
        const manifest = readCandidateManifest(input.workDir, input.sessionId);
        const existing = manifest.candidates.find(
          (c) => c.candidateId === byKey.targetCandidateId,
        );
        if (existing) {
          return { candidate: existing, manifest, replayed: true };
        }
      }
    }

    // 2. Locate probe entry by probeId
    const entryIndex = journal.probes.findIndex(
      (p) => p.probeId === input.probeId,
    );
    if (entryIndex < 0) {
      throw new Error(`Probe ${input.probeId} was not found in the probe journal`);
    }
    const entry = journal.probes[entryIndex];

    // Already promoted -> idempotent return
    if (entry.status === "promoted") {
      const manifest = readCandidateManifest(input.workDir, input.sessionId);
      const existing = manifest.candidates.find(
        (c) => c.candidateId === entry.targetCandidateId,
      );
      if (existing) {
        return { candidate: existing, manifest, replayed: true };
      }
    }

    // 3. HARD GUARD: never promote a technically invalid probe, even as best_available
    if (entry.candidatePayload?.technicallyValid !== true) {
      throw new Error(
        `Probe ${entry.probeId} failed hard technical integrity checks (technicallyValid !== true) and cannot be promoted, even as best_available.`,
      );
    }

    const resolvedQualityOutcome =
      input.qualityOutcome !== undefined && input.qualityOutcome !== null
        ? DraftQualityOutcomeSchema.parse(input.qualityOutcome)
        : entry.qualityOutcome;
    const resolvedVerificationCoverage =
      input.verificationCoverage !== undefined &&
      input.verificationCoverage !== null
        ? DraftVerificationCoverageSchema.parse(input.verificationCoverage)
        : entry.verificationCoverage;
    const resolvedAutoRepairSummary =
      input.autoRepairSummary !== undefined && input.autoRepairSummary !== null
        ? CandidateAutoRepairSummarySchema.parse(input.autoRepairSummary)
        : entry.autoRepairSummary;
    const resolvedQualityReview =
      input.qualityReview !== undefined && input.qualityReview !== null
        ? QualityReviewSchema.parse({
            ...input.qualityReview,
            candidateId: entry.targetCandidateId,
            candidateVersion: entry.candidatePayload.candidateVersion,
            arrangementVersion: entry.arrangementVersion,
          })
        : entry.qualityReview;

    const candidateToRegister = RenderCandidateSchema.parse({
      ...entry.candidatePayload,
      candidateId: entry.targetCandidateId,
      outputPath: entry.targetCandidatePath,
      sha256: entry.sha256,
      sizeBytes: entry.sizeBytes,
      technicallyValid: true,
      ...(resolvedQualityOutcome
        ? { qualityOutcome: resolvedQualityOutcome }
        : {}),
      ...(resolvedVerificationCoverage
        ? { verificationCoverage: resolvedVerificationCoverage }
        : {}),
      ...(resolvedAutoRepairSummary
        ? { autoRepairSummary: resolvedAutoRepairSummary }
        : {}),
    });

    // 4. Write journal status = "promoting" BEFORE moving file or touching manifest
    const promotingEntry: ProbeJournalEntry = {
      ...entry,
      promotionIdempotencyKey: promotionKey ?? entry.promotionIdempotencyKey ?? null,
      status: "promoting",
      candidatePayload: candidateToRegister,
      qualityReview: resolvedQualityReview ?? null,
      autoRepairSummary: resolvedAutoRepairSummary ?? null,
      qualityOutcome: resolvedQualityOutcome ?? null,
      verificationCoverage: resolvedVerificationCoverage ?? null,
      updatedAt: new Date().toISOString(),
    };
    journal.probes[entryIndex] = promotingEntry;
    writeProbeJournalAtomic(input.workDir, input.sessionId, journal);

    // 5. Atomic rename probePath -> targetCandidatePath (idempotent if already moved with matching sha256)
    const targetExists = isRegularFileInsideSession(
      sessionDir,
      promotingEntry.targetCandidatePath,
    );
    if (targetExists) {
      const targetHash = sha256File(promotingEntry.targetCandidatePath);
      if (targetHash !== promotingEntry.sha256) {
        throw new Error(
          `Target candidate file ${promotingEntry.targetCandidatePath} already exists with a mismatched SHA-256`,
        );
      }
      if (
        path.resolve(promotingEntry.probePath) !==
          path.resolve(promotingEntry.targetCandidatePath) &&
        isRegularFileInsideSession(sessionDir, promotingEntry.probePath)
      ) {
        fs.rmSync(promotingEntry.probePath, { force: true });
      }
    } else {
      if (!isRegularFileInsideSession(sessionDir, promotingEntry.probePath)) {
        throw new Error(
          `Probe audio file ${promotingEntry.probePath} is missing on disk`,
        );
      }
      const probeStat = fs.statSync(promotingEntry.probePath);
      const probeHash = sha256File(promotingEntry.probePath);
      if (
        probeStat.size !== promotingEntry.sizeBytes ||
        probeHash !== promotingEntry.sha256
      ) {
        throw new Error(
          `Probe audio file ${promotingEntry.probePath} failed integrity verification before promotion`,
        );
      }
      fs.renameSync(
        promotingEntry.probePath,
        promotingEntry.targetCandidatePath,
      );
    }

    // 6. Atomic manifest registration + technical evaluation + optional qualityReview
    const committed = commitCandidateToManifest({
      workDir: input.workDir,
      sessionId: input.sessionId,
      candidate: candidateToRegister,
      technicalEvaluation: promotingEntry.technicalEvaluation,
      qualityReview: resolvedQualityReview,
    });

    // 7. Mark promoted in journal and discard sibling unpromoted probes
    journal.probes = journal.probes.map((p) => {
      if (p.probeId === promotingEntry.probeId) {
        return {
          ...promotingEntry,
          status: "promoted" as const,
          updatedAt: new Date().toISOString(),
        };
      }
      if (p.status !== "promoted") {
        return {
          ...p,
          status: "discarded" as const,
          updatedAt: new Date().toISOString(),
        };
      }
      return p;
    });
    writeProbeJournalAtomic(input.workDir, input.sessionId, journal);

    // 8. Unlink sibling discarded scratch probe MP3s and temporary probe-seam-*.mp3 slices
    const protectedPaths = new Set<string>([
      path.resolve(promotingEntry.targetCandidatePath),
    ]);
    cleanupSessionScratchProbes(sessionDir, protectedPaths);

    return {
      candidate: committed.candidate,
      manifest: committed.manifest,
      replayed: false,
    };
  });
}

export type StartupProbeRecoveryResult = {
  recovered: Array<{ sessionId: string; probeId: string; candidateId: string }>;
  cleanedFiles: string[];
};

/**
 * Crash-recovery & orphan-cleanup pass invoked at server startup.
 * - If any session's `probe-journal.json` has `status === "promoting"` and its
 *   `targetCandidatePath` already exists on disk with matching `sha256` and
 *   `technicallyValid === true`, finishes atomic manifest registration and marks
 *   the journal entry `promoted`.
 * - Safely unlinks orphaned `rendering` / `discarded` scratch `internal-probe-*.mp3`
 *   and `probe-seam-*.mp3` files.
 */
export function recoverOrCleanupProbesOnStartup(
  workDir: string,
): StartupProbeRecoveryResult {
  const recovered: StartupProbeRecoveryResult["recovered"] = [];
  const cleanedFiles: string[] = [];
  if (!fs.existsSync(workDir)) {
    return { recovered, cleanedFiles };
  }

  for (const dirent of fs.readdirSync(workDir, { withFileTypes: true })) {
    if (!dirent.isDirectory()) continue;
    const sessionId = dirent.name;
    try {
      validateSessionId(sessionId);
    } catch {
      continue;
    }
    const sessionDir = getSessionDirectory(workDir, sessionId);
    const journalFile = probeJournalPath(workDir, sessionId);
    const protectedPaths = new Set<string>();

    if (fs.existsSync(journalFile)) {
      let journal: ProbeJournalFile;
      try {
        journal = readProbeJournal(workDir, sessionId);
      } catch (err) {
        console.warn(
          `[probe-recovery] Skipping corrupt probe journal in ${sessionId}:`,
          err,
        );
        continue;
      }

      let modified = false;
      for (let i = 0; i < journal.probes.length; i++) {
        const entry = journal.probes[i];
        if (entry.status === "promoting") {
          const targetValid =
            entry.candidatePayload?.technicallyValid === true &&
            isRegularFileInsideSession(sessionDir, entry.targetCandidatePath) &&
            sha256File(entry.targetCandidatePath) === entry.sha256;
          if (targetValid) {
            try {
              const candidateToRegister = RenderCandidateSchema.parse({
                ...entry.candidatePayload,
                candidateId: entry.targetCandidateId,
                outputPath: entry.targetCandidatePath,
                sha256: entry.sha256,
                sizeBytes: entry.sizeBytes,
                technicallyValid: true,
                ...(entry.qualityOutcome
                  ? { qualityOutcome: entry.qualityOutcome }
                  : {}),
                ...(entry.verificationCoverage
                  ? { verificationCoverage: entry.verificationCoverage }
                  : {}),
                ...(entry.autoRepairSummary
                  ? { autoRepairSummary: entry.autoRepairSummary }
                  : {}),
              });
              commitCandidateToManifest({
                workDir,
                sessionId,
                candidate: candidateToRegister,
                technicalEvaluation: entry.technicalEvaluation,
                qualityReview: entry.qualityReview,
              });
              journal.probes[i] = {
                ...entry,
                status: "promoted",
                updatedAt: new Date().toISOString(),
              };
              protectedPaths.add(path.resolve(entry.targetCandidatePath));
              recovered.push({
                sessionId,
                probeId: entry.probeId,
                candidateId: entry.targetCandidateId,
              });
              modified = true;
            } catch (recoverErr) {
              console.warn(
                `[probe-recovery] Failed completing promoting probe ${entry.probeId} in ${sessionId}:`,
                recoverErr,
              );
            }
          } else {
            journal.probes[i] = {
              ...entry,
              status: "discarded",
              updatedAt: new Date().toISOString(),
            };
            modified = true;
          }
        } else if (entry.status === "rendering") {
          journal.probes[i] = {
            ...entry,
            status: "discarded",
            updatedAt: new Date().toISOString(),
          };
          modified = true;
        } else if (entry.status === "verified") {
          if (isRegularFileInsideSession(sessionDir, entry.probePath)) {
            protectedPaths.add(path.resolve(entry.probePath));
          }
        } else if (entry.status === "promoted") {
          protectedPaths.add(path.resolve(entry.targetCandidatePath));
        }
      }

      if (modified) {
        writeProbeJournalAtomic(workDir, sessionId, journal);
      }
    }

    const removed = cleanupSessionScratchProbes(sessionDir, protectedPaths);
    cleanedFiles.push(...removed);
  }

  return { recovered, cleanedFiles };
}
