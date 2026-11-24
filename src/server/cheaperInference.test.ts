import assert from "node:assert/strict";
import { OPENROUTER_MAX_OUTPUT_TOKENS } from "../types/specialistWorkflow";
import {
  CHEAPER_INFERENCE_PREFLIGHT_MAX_TOKENS,
  CHEAPER_INFERENCE_PREFLIGHT_MODEL,
  CheaperInferencePreflightError,
  applyCheaperInferenceRequestPolicy,
  enrichCheaperInferenceResponseBody,
  fetchCheaperInferenceModels,
  isCheaperInferenceKeyFormat,
  runCheaperInferencePreflight,
} from "./cheaperInference";

// 1. Key format detection
assert.equal(isCheaperInferenceKeyFormat("ci_live_1234567890abcdef"), true);
assert.equal(isCheaperInferenceKeyFormat("ir_live_1234567890abcdef"), true);
assert.equal(isCheaperInferenceKeyFormat("sk-or-v1-1234567890abcdef"), false);

// 2. Request policy bounds tokens and strips OpenRouter-only properties
const sanitized = JSON.parse(
  applyCheaperInferenceRequestPolicy(
    JSON.stringify({
      model: "gpt-5.4",
      max_tokens: 65_536,
      plugins: [{ id: "response-healing" }],
      provider: { require_parameters: true },
      ranking: "balance",
      messages: [{ role: "user", content: "hello" }],
    }),
  ),
);
assert.equal(sanitized.model, "gpt-5.4");
assert.equal(sanitized.max_tokens, OPENROUTER_MAX_OUTPUT_TOKENS);
assert.equal(sanitized.ranking, "balance");
assert.equal("plugins" in sanitized, false);
assert.equal("provider" in sanitized, false);

// 3. Response enrichment extracts x-ci-* headers and billing metadata
const enriched = JSON.parse(
  enrichCheaperInferenceResponseBody(
    JSON.stringify({
      choices: [{ message: { role: "assistant", content: "OK" } }],
      cheaper_inference: {
        request_id: "req_123",
        billing: {
          status: "charged",
          billed_cost_usd: 0.0015,
          effective_discount_percent: 52,
        },
      },
    }),
    new Headers({
      "x-ci-request-id": "req_123",
      "x-ci-discount-percent": "52",
      "x-ci-cache": "hit",
      "x-ci-tokens-saved": "420",
      "x-ci-saved-usd": "0.0021",
    }),
  ),
);
assert.equal(enriched.cheaper_inference_headers.cacheStatus, "hit");
assert.equal(enriched.openrouter_metadata.strategy, "cheaper-inference");
assert.match(enriched.openrouter_metadata.summary, /discount=52%/);
assert.match(enriched.openrouter_metadata.summary, /cache=hit/);

// 4. Preflight check
let capturedInit: RequestInit | undefined;
const preflightOk = await runCheaperInferencePreflight({
  apiKey: "ci_live_test_key_1234567890",
  fetchImpl: async (_url, init) => {
    capturedInit = init;
    return new Response("{}", {
      status: 200,
      headers: { "x-ci-discount-percent": "50" },
    });
  },
});
assert.equal(preflightOk.available, true);
assert.equal(preflightOk.model, CHEAPER_INFERENCE_PREFLIGHT_MODEL);
assert.equal(preflightOk.discountPercent, "50");
const preflightBody = JSON.parse(String(capturedInit?.body));
assert.equal(preflightBody.model, CHEAPER_INFERENCE_PREFLIGHT_MODEL);
assert.equal(preflightBody.max_tokens, CHEAPER_INFERENCE_PREFLIGHT_MAX_TOKENS);
assert.equal(
  new Headers(capturedInit?.headers).get("Authorization"),
  "Bearer ci_live_test_key_1234567890",
);
assert.equal(
  new Headers(capturedInit?.headers).get("x-ci-prompt-cache"),
  "on",
);

for (const [status, code] of [
  [401, "authentication"],
  [402, "quota"],
  [429, "rate_limit"],
  [404, "model_unavailable"],
] as const) {
  await assert.rejects(
    runCheaperInferencePreflight({
      apiKey: "ci_live_test_key_1234567890",
      fetchImpl: async () => new Response("{}", { status }),
    }),
    (err: unknown) =>
      err instanceof CheaperInferencePreflightError && err.code === code,
  );
}

// 5. Catalog discovery filters to chat-capable models
const models = await fetchCheaperInferenceModels({
  apiKey: "ci_live_test_key_1234567890",
  fetchImpl: async () =>
    new Response(
      JSON.stringify({
        object: "list",
        data: [
          {
            id: "gpt-5.4",
            type: "text",
            endpoint: "/v1/chat/completions",
            supported_endpoints: ["/v1/chat/completions"],
            is_free: false,
            capabilities: ["tools", "json_mode"],
            pricing: {
              discount_percent: 50,
              cheaper_inference: {
                input_per_million: 1.25,
                output_per_million: 5.0,
              },
            },
          },
          {
            id: "flux-image-gen",
            type: "image",
            endpoint: "/v1/images/generations",
            supported_endpoints: ["/v1/images/generations"],
            is_free: false,
          },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    ),
});
assert.equal(models.length, 1);
assert.equal(models[0].id, "gpt-5.4");
assert.equal(models[0].discountPercent, 50);
assert.equal(models[0].inputPerMillion, 1.25);

console.log("cheaperInference tests passed");
