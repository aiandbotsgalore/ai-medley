import fs from "node:fs";
import path from "node:path";
import { getSessionDirectory } from "./candidateStore";
import { writeJsonAtomic } from "./jsonStore";
import { stableHash } from "./sessionIdempotency";

export const INTERNAL_REPAIR_IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
export const MAX_INTERNAL_REPAIR_IDEMPOTENCY_RECORDS = 400;

export type InternalRepairIdempotencyRecord = {
  operation: string;
  key: string;
  requestHash: string;
  responseHash: string;
  response: unknown;
  completedAt: string;
  expiresAt: string;
};

type InternalRepairIdempotencyStore = {
  schemaVersion: 1;
  sessionId: string;
  records: InternalRepairIdempotencyRecord[];
  updatedAt: string;
};

const storeLocks = new Map<string, Promise<void>>();
const inFlightRequests = new Map<
  string,
  { requestHash: string; promise: Promise<unknown> }
>();

async function withStoreLock<T>(
  storePath: string,
  fn: () => Promise<T>,
): Promise<T> {
  const prior = storeLocks.get(storePath) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const queued = prior.then(() => current);
  storeLocks.set(storePath, queued);
  await prior;
  try {
    return await fn();
  } finally {
    release();
    if (storeLocks.get(storePath) === queued) {
      storeLocks.delete(storePath);
    }
  }
}

function cloneJson<T>(value: T): T {
  const serialized = JSON.stringify(value);
  if (serialized === undefined) {
    throw new Error("Internal repair idempotent responses must be JSON serializable");
  }
  return JSON.parse(serialized) as T;
}

export function internalRepairIdempotencyPath(
  workDir: string,
  sessionId: string,
): string {
  return path.join(
    getSessionDirectory(workDir, sessionId),
    "internal-repair-idempotency.json",
  );
}

function compactRecords(
  records: InternalRepairIdempotencyRecord[],
  nowMs: number,
): InternalRepairIdempotencyRecord[] {
  const active = records.filter((record) => {
    const expiresMs = Date.parse(record.expiresAt);
    if (Number.isFinite(expiresMs)) {
      return expiresMs > nowMs;
    }
    const completedMs = Date.parse(record.completedAt);
    return (
      Number.isFinite(completedMs) &&
      completedMs + INTERNAL_REPAIR_IDEMPOTENCY_TTL_MS > nowMs
    );
  });
  if (active.length <= MAX_INTERNAL_REPAIR_IDEMPOTENCY_RECORDS) {
    return active;
  }
  return active.slice(active.length - MAX_INTERNAL_REPAIR_IDEMPOTENCY_RECORDS);
}

function readStoreSync(
  filePath: string,
  sessionId: string,
): InternalRepairIdempotencyStore {
  if (!fs.existsSync(filePath)) {
    return {
      schemaVersion: 1,
      sessionId,
      records: [],
      updatedAt: new Date().toISOString(),
    };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (
      parsed &&
      parsed.schemaVersion === 1 &&
      Array.isArray(parsed.records)
    ) {
      return {
        schemaVersion: 1,
        sessionId: typeof parsed.sessionId === "string" ? parsed.sessionId : sessionId,
        records: parsed.records.filter(
          (r: any) =>
            r &&
            typeof r.operation === "string" &&
            typeof r.key === "string" &&
            typeof r.requestHash === "string" &&
            typeof r.responseHash === "string" &&
            typeof r.completedAt === "string",
        ),
        updatedAt:
          typeof parsed.updatedAt === "string"
            ? parsed.updatedAt
            : new Date().toISOString(),
      };
    }
  } catch {
    // Recover cleanly if a previous non-atomic crash left unreadable bytes.
  }
  return {
    schemaVersion: 1,
    sessionId,
    records: [],
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Concurrency-safe, disk-persisted idempotency replay dedicated exclusively to
 * internal auto-repair endpoints (`workDir/<sessionId>/internal-repair-idempotency.json`).
 * Retains records for 24 hours (capped to 400 recent entries) and is never
 * wiped immediately upon probe promotion so post-promotion retries remain safe.
 */
export async function replayInternalRepairIdempotent<T>(input: {
  workDir: string;
  sessionId: string;
  operation: string;
  key: string;
  request: unknown;
  execute: () => Promise<T>;
  nowMs?: number;
}): Promise<{ replayed: boolean; result: T }> {
  const key = input.key.trim();
  if (!key) {
    throw new Error("Internal repair idempotency key is required");
  }
  const operation = input.operation.trim();
  if (!operation) {
    throw new Error("Internal repair idempotency operation is required");
  }
  const filePath = internalRepairIdempotencyPath(input.workDir, input.sessionId);
  const requestHash = stableHash(input.request);
  const nowMs = input.nowMs ?? Date.now();

  const existing = await withStoreLock(filePath, async () => {
    const store = readStoreSync(filePath, input.sessionId);
    const compacted = compactRecords(store.records, nowMs);
    const match = compacted.find(
      (record) => record.operation === operation && record.key === key,
    );
    if (match) {
      if (match.requestHash !== requestHash) {
        throw new Error(
          "Internal repair idempotency key was reused with a different request",
        );
      }
      if (match.responseHash !== stableHash(match.response)) {
        throw new Error(
          "Persisted internal repair idempotency response integrity check failed",
        );
      }
      return cloneJson(match.response) as T;
    }
    return undefined;
  });

  if (existing !== undefined) {
    return { replayed: true, result: existing };
  }

  const flightKey = `${filePath}::${operation}::${key}`;
  const activeFlight = inFlightRequests.get(flightKey);
  if (activeFlight) {
    if (activeFlight.requestHash !== requestHash) {
      throw new Error(
        "Internal repair idempotency key was reused with a different request",
      );
    }
    const flightResult = (await activeFlight.promise) as T;
    return { replayed: true, result: cloneJson(flightResult) };
  }

  const executionPromise = (async () => {
    const result = await input.execute();
    const response = cloneJson(result);
    const completedMs = input.nowMs ?? Date.now();
    const record: InternalRepairIdempotencyRecord = {
      operation,
      key,
      requestHash,
      responseHash: stableHash(response),
      response,
      completedAt: new Date(completedMs).toISOString(),
      expiresAt: new Date(
        completedMs + INTERNAL_REPAIR_IDEMPOTENCY_TTL_MS,
      ).toISOString(),
    };
    await withStoreLock(filePath, async () => {
      const store = readStoreSync(filePath, input.sessionId);
      const compacted = compactRecords(store.records, completedMs).filter(
        (item) => !(item.operation === operation && item.key === key),
      );
      compacted.push(record);
      const bounded =
        compacted.length > MAX_INTERNAL_REPAIR_IDEMPOTENCY_RECORDS
          ? compacted.slice(
              compacted.length - MAX_INTERNAL_REPAIR_IDEMPOTENCY_RECORDS,
            )
          : compacted;
      writeJsonAtomic(filePath, {
        schemaVersion: 1,
        sessionId: input.sessionId,
        records: bounded,
        updatedAt: new Date(completedMs).toISOString(),
      } satisfies InternalRepairIdempotencyStore);
    });
    return result;
  })();

  inFlightRequests.set(flightKey, { requestHash, promise: executionPromise });
  try {
    const result = await executionPromise;
    return { replayed: false, result };
  } finally {
    if (inFlightRequests.get(flightKey)?.promise === executionPromise) {
      inFlightRequests.delete(flightKey);
    }
  }
}
