import crypto from "node:crypto";

export type IdempotencyReplay<T> =
  | { replayed: true; result: T }
  | { replayed: false; result: T };

export const MAX_IDEMPOTENCY_ENTRIES = 1_000;

type Entry = { requestHash: string; result: unknown };
const entries = new Map<string, Entry>();

export function clearIdempotencyEntries() {
  entries.clear();
}

export function stableHash(value: unknown) {
  const canonicalize = (input: any): any => {
    if (Array.isArray(input)) return input.map(canonicalize);
    if (input && typeof input === "object")
      return Object.fromEntries(Object.keys(input).sort().map((key) => [key, canonicalize(input[key])]));
    return input;
  };
  return crypto.createHash("sha256").update(JSON.stringify(canonicalize(value)), "utf8").digest("hex");
}

export async function replayIdempotent<T>(input: {
  sessionId: string;
  operation: string;
  key: string;
  request: unknown;
  execute: () => Promise<T>;
}): Promise<IdempotencyReplay<T>> {
  const mapKey = `${input.sessionId}:${input.operation}:${input.key}`;
  const requestHash = stableHash(input.request);
  const existing = entries.get(mapKey);
  if (existing) {
    if (existing.requestHash !== requestHash) throw new Error("Idempotency key was reused with a different request");
    // Re-insert to maintain LRU order
    entries.delete(mapKey);
    entries.set(mapKey, existing);
    return { replayed: true, result: structuredClone(existing.result) as T };
  }
  const result = await input.execute();
  if (entries.size >= MAX_IDEMPOTENCY_ENTRIES) {
    const oldestKey = entries.keys().next().value;
    if (oldestKey) entries.delete(oldestKey);
  }
  entries.set(mapKey, { requestHash, result: structuredClone(result) });
  return { replayed: false, result };
}
