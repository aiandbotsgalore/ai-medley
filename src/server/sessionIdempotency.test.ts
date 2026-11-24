import assert from "node:assert/strict";
import { clearIdempotencyEntries, replayIdempotent, stableHash } from "./sessionIdempotency";

assert.equal(stableHash({ b: 2, a: 1 }), stableHash({ a: 1, b: 2 }));
let calls = 0;
const first = await replayIdempotent({ sessionId: "s1", operation: "render", key: "k1", request: { b: 2, a: 1 }, execute: async () => ({ value: ++calls }) });
const second = await replayIdempotent({ sessionId: "s1", operation: "render", key: "k1", request: { a: 1, b: 2 }, execute: async () => ({ value: ++calls }) });
assert.equal(first.replayed, false);
assert.equal(second.replayed, true);
assert.equal(calls, 1);
await assert.rejects(() => replayIdempotent({ sessionId: "s1", operation: "render", key: "k1", request: { a: 2 }, execute: async () => ({}) }), /different request/);

clearIdempotencyEntries();
for (let i = 0; i < 1005; i++) {
  await replayIdempotent({ sessionId: "s1", operation: "test", key: `k${i}`, request: { i }, execute: async () => i });
}
// Oldest entry (k0) should have been evicted
const replayedK0 = await replayIdempotent({ sessionId: "s1", operation: "test", key: "k0", request: { i: 0 }, execute: async () => 9999 });
assert.equal(replayedK0.replayed, false);
assert.equal(replayedK0.result, 9999);

console.log("sessionIdempotency tests passed");
