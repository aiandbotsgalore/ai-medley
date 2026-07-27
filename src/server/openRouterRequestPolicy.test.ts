import assert from "node:assert/strict";
import { OPENROUTER_MAX_OUTPUT_TOKENS } from "../types/specialistWorkflow";
import { applyOpenRouterRequestPolicy } from "./openRouterRequestPolicy";

const uncapped = JSON.parse(
  applyOpenRouterRequestPolicy(JSON.stringify({ model: "test/model" })),
);
assert.equal(uncapped.max_tokens, OPENROUTER_MAX_OUTPUT_TOKENS);

const oversized = JSON.parse(
  applyOpenRouterRequestPolicy(
    JSON.stringify({ model: "test/model", max_tokens: 65_536 }),
  ),
);
assert.equal(oversized.max_tokens, OPENROUTER_MAX_OUTPUT_TOKENS);

const smaller = JSON.parse(
  applyOpenRouterRequestPolicy(
    JSON.stringify({ model: "test/model", max_tokens: 2_000 }),
  ),
);
assert.equal(smaller.max_tokens, 2_000);

const completionStyle = JSON.parse(
  applyOpenRouterRequestPolicy(
    JSON.stringify({
      model: "test/model",
      max_completion_tokens: 65_536,
      max_tokens: 65_536,
    }),
  ),
);
assert.equal(
  completionStyle.max_completion_tokens,
  OPENROUTER_MAX_OUTPUT_TOKENS,
);
assert.equal("max_tokens" in completionStyle, false);

assert.throws(
  () => applyOpenRouterRequestPolicy("not json"),
  /Invalid OpenRouter proxy request JSON/,
);
assert.throws(
  () => applyOpenRouterRequestPolicy("[]"),
  /Invalid OpenRouter proxy request body/,
);

console.log("OpenRouter request policy tests passed");
