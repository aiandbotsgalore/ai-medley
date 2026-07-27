import assert from "node:assert/strict";
import {
  assertProviderRequestWithinBudget,
  buildGeminiRequest,
  buildOpenRouterRequest,
  classifyProviderFailure,
  getManualProviderFailureDecision,
  extractOpenRouterRoutingAudit,
  parseRetryAfterMs,
} from "./providerRequest";
import { SPECIALIST_TOOLS } from "./specialistPayloads";
import {
  ArrangementPlanSchema,
  OPENROUTER_MAX_OUTPUT_TOKENS,
} from "../types/specialistWorkflow";
import { z } from "zod";

const unicode = "🎵".repeat(100);
const openRouter = buildOpenRouterRequest({
  model: "test/model",
  temperature: 0.1,
  messages: [{ category: "stageData", message: { role: "user", content: unicode } }],
  tools: [],
});
assert.equal(openRouter.utf8Bytes, new TextEncoder().encode(openRouter.serializedBody).byteLength);
assert.doesNotThrow(() => assertProviderRequestWithinBudget(openRouter));

const forcedOpenRouter = buildOpenRouterRequest({
  model: "test/model",
  temperature: 0.1,
  messages: [],
  tools: [],
  requiredToolName: "set_design_plan",
});
assert.equal(forcedOpenRouter.requestBody.tool_choice, "required");
assert.equal(
  forcedOpenRouter.requestBody.max_tokens,
  OPENROUTER_MAX_OUTPUT_TOKENS,
  "OpenRouter requests must not reserve the model's full output window",
);
assert.equal("parallel_tool_calls" in forcedOpenRouter.requestBody, false);
assert.equal("provider" in forcedOpenRouter.requestBody, false);

const structuredOpenRouter = buildOpenRouterRequest({
  model: "test/model",
  temperature: 0.1,
  messages: [],
  tools: [],
  requiredToolName: "set_design_plan",
  structuredOutput: {
    name: "set_design_plan",
    schema: {
      type: "object",
      additionalProperties: false,
      properties: { status: { type: "string" } },
      required: ["status"],
    },
  },
});
assert.deepEqual(structuredOpenRouter.requestBody.response_format, {
  type: "json_schema",
  json_schema: {
    name: "set_design_plan",
    strict: true,
    schema: {
      type: "object",
      additionalProperties: false,
      properties: { status: { type: "string" } },
      required: ["status"],
    },
  },
});
assert.equal(
  structuredOpenRouter.requestBody.max_tokens,
  OPENROUTER_MAX_OUTPUT_TOKENS,
  "structured recovery uses the same bounded output allowance",
);
assert.deepEqual(structuredOpenRouter.requestBody.provider, {
  require_parameters: true,
});
assert.deepEqual(structuredOpenRouter.requestBody.plugins, [
  { id: "response-healing" },
]);
assert.equal("tools" in structuredOpenRouter.requestBody, false);
assert.equal("tool_choice" in structuredOpenRouter.requestBody, false);

const arrangementToolsBeforeProjection = JSON.stringify(SPECIALIST_TOOLS.arrangement);
const arrangementToolRequest = buildOpenRouterRequest({
  model: "google/gemini-3.1-pro-preview",
  temperature: 0.1,
  messages: [],
  tools: [...SPECIALIST_TOOLS.arrangement],
  requiredToolName: "set_design_plan",
});
const arrangementToolSchema = (arrangementToolRequest.requestBody.tools as any[])[0]
  .function.parameters;
const providerForbiddenKeywords = new Set([
  "$schema",
  "const",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "additionalProperties",
  "maxItems",
  "minItems",
  "maxProperties",
  "minProperties",
  "maxLength",
  "minLength",
  "default",
]);
function collectSchemaKeywords(value: unknown, found = new Set<string>()) {
  if (!value || typeof value !== "object") return found;
  if (Array.isArray(value)) {
    for (const item of value) collectSchemaKeywords(item, found);
    return found;
  }
  for (const [key, child] of Object.entries(value)) {
    found.add(key);
    if (key === "properties" && child && typeof child === "object") {
      for (const propertySchema of Object.values(child))
        collectSchemaKeywords(propertySchema, found);
    } else {
      collectSchemaKeywords(child, found);
    }
  }
  return found;
}
const arrangementToolKeywords = collectSchemaKeywords(arrangementToolSchema);
for (const keyword of providerForbiddenKeywords)
  assert.equal(arrangementToolKeywords.has(keyword), false, `tool schema omits ${keyword}`);
assert.equal(
  arrangementToolKeywords.has("additionalProperties"),
  false,
  "Gemini tool declarations use the portable function-call subset",
);
assert.deepEqual(arrangementToolSchema.properties.schemaVersion, {
  type: "number",
  minimum: 1,
  maximum: 1,
});
assert.equal(arrangementToolSchema.properties.arrangementVersion.minimum, 1);
assert.equal(
  arrangementToolSchema.properties.arrangementVersion.maximum,
  Number.MAX_SAFE_INTEGER,
);
assert.equal(
  arrangementToolSchema.properties.transitions.items.properties.duration.minimum,
  0,
  "floating exclusive bounds are conservatively represented as inclusive",
);
assert.equal(
  "executionPermissions" in
    arrangementToolSchema.properties.transitions.items.properties,
  false,
  "local correction permissions are not model-authored",
);
assert.equal(
  JSON.stringify(SPECIALIST_TOOLS.arrangement),
  arrangementToolsBeforeProjection,
  "provider projection must not weaken or mutate the authoritative schema",
);

const arrangementStructuredRequest = buildOpenRouterRequest({
  model: "google/gemini-3.1-pro-preview",
  temperature: 0.1,
  messages: [],
  tools: [],
  structuredOutput: {
    name: "set_design_plan",
    schema: z.toJSONSchema(ArrangementPlanSchema),
  },
});
const arrangementStructuredSchema = (arrangementStructuredRequest.requestBody.response_format as any)
  .json_schema.schema;
const arrangementStructuredKeywords = collectSchemaKeywords(arrangementStructuredSchema);
for (const keyword of providerForbiddenKeywords)
  assert.equal(
    arrangementStructuredKeywords.has(keyword),
    false,
    `structured schema omits ${keyword}`,
  );
assert.equal(
  arrangementStructuredKeywords.has("additionalProperties"),
  false,
  "Gemini structured output uses the same portable provider subset",
);
assert.deepEqual(arrangementStructuredSchema.properties.schemaVersion, {
  type: "number",
  minimum: 1,
  maximum: 1,
});
assert.equal(
  "executionPermissions" in
    arrangementStructuredSchema.properties.transitions.items.properties,
  false,
  "structured recovery also excludes local correction permissions",
);
assert.equal(
  ArrangementPlanSchema.safeParse({ schemaVersion: 2 }).success,
  false,
  "the unchanged local schema remains authoritative after provider projection",
);

const googleLiteralProjection = buildOpenRouterRequest({
  model: "google/test-model",
  temperature: 0,
  messages: [],
  tools: [],
  structuredOutput: {
    name: "literal_projection",
    schema: {
      type: "object",
      properties: {
        kind: { type: "string", const: "arrangement" },
        index: {
          type: "integer",
          exclusiveMinimum: 1.5,
          exclusiveMaximum: 3.5,
        },
      },
      required: ["kind", "index"],
      additionalProperties: false,
    },
  },
});
const googleLiteralSchema = (googleLiteralProjection.requestBody.response_format as any)
  .json_schema.schema;
assert.deepEqual(googleLiteralSchema.properties.kind.enum, ["arrangement"]);
assert.equal(googleLiteralSchema.properties.index.minimum, 2);
assert.equal(googleLiteralSchema.properties.index.maximum, 3);

const nonGoogleSchema = z.toJSONSchema(ArrangementPlanSchema);
const nonGoogleProjection = buildOpenRouterRequest({
  model: "test/non-google-model",
  temperature: 0,
  messages: [],
  tools: [],
  structuredOutput: { name: "set_design_plan", schema: nonGoogleSchema },
});
assert.equal(
  (nonGoogleProjection.requestBody.response_format as any).json_schema.schema,
  nonGoogleSchema,
  "non-Google OpenRouter schemas retain their existing model-specific contract",
);

const gemini = buildGeminiRequest({
  model: "gemini-test",
  temperature: 0.1,
  systemInstruction: "system",
  messages: [{ category: "stageData", message: { role: "user", parts: [{ text: "hello" }] } }],
  tools: [],
});
assert.equal(gemini.withinHardLimits, true);
assert.doesNotThrow(() => assertProviderRequestWithinBudget(gemini));

const oversizedGemini = buildGeminiRequest({
  model: "gemini-test",
  temperature: 0.1,
  systemInstruction: "x".repeat(110 * 1024),
  messages: [],
  tools: [],
});
assert.throws(
  () => assertProviderRequestWithinBudget(oversizedGemini),
  /systemPrompt|request exceeds/i,
);

for (const trackCount of [2, 4, 10, 25, 100]) {
  const stageData = JSON.stringify({
    tracks: Array.from({ length: trackCount }, (_, index) => ({
      trackId: `track-${index}`,
      summary: "s".repeat(800),
    })),
  });
  const messages = [
    { category: "stageData" as const, message: { role: "user", content: stageData } },
  ];
  const measuredOpenRouter = buildOpenRouterRequest({
    model: "test/model",
    temperature: 0.1,
    messages,
    tools: [],
  });
  const measuredGemini = buildGeminiRequest({
    model: "gemini-test",
    temperature: 0.1,
    systemInstruction: "system",
    messages: [
      {
        category: "stageData",
        message: { role: "user", parts: [{ text: stageData }] },
      },
    ],
    tools: [],
  });
  assert.equal(
    measuredOpenRouter.withinHardLimits,
    trackCount <= 25,
    `OpenRouter ${trackCount}-track bound`,
  );
  assert.equal(
    measuredGemini.withinHardLimits,
    trackCount <= 25,
    `Gemini ${trackCount}-track bound`,
  );
}

assert.equal(parseRetryAfterMs("2", 0), 2_000);
assert.equal(parseRetryAfterMs("90", 0), 60_000);
assert.equal(parseRetryAfterMs("invalid", 0), null);

const routingAudit = extractOpenRouterRoutingAudit({
  openrouter_metadata: {
    requested: "test/model",
    strategy: "fallback",
    summary: "available=2, selected=Provider B",
    attempt: 2,
    endpoints: {
      available: [
        { provider: "Provider A", model: "test/model", selected: false },
        { provider: "Provider B", model: "test/model", selected: true },
      ],
    },
    attempts: [
      { provider: "Provider A", model: "test/model", status: 529 },
      { provider: "Provider B", model: "test/model", status: 200 },
    ],
    pipeline: [{ type: "response_healing", name: "response-healing", data: { ignored: true } }],
  },
});
assert.deepEqual(routingAudit, {
  requestedModel: "test/model",
  strategy: "fallback",
  summary: "available=2, selected=Provider B",
  attempt: 2,
  endpoints: [
    { provider: "Provider A", model: "test/model", selected: false },
    { provider: "Provider B", model: "test/model", selected: true },
  ],
  fallbackAttempts: [
    { provider: "Provider A", model: "test/model", status: 529 },
    { provider: "Provider B", model: "test/model", status: 200 },
  ],
  pipelineStages: [{ type: "response_healing", name: "response-healing" }],
});

const cases = [
  [401, "authentication", "reconfigure"],
  [402, "quota", "switch_model"],
  [403, "authentication", "reconfigure"],
  [404, "model_unavailable", "switch_model"],
  [408, "timeout", "switch_model"],
  [429, "rate_limit", "switch_model"],
  [500, "server", "switch_model"],
] as const;
for (const [status, category, action] of cases) {
  const error = classifyProviderFailure({
    status,
    body: JSON.stringify({ error: { message: `status ${status}`, apiKey: "secret" } }),
    retryAfter: status === 429 ? "1" : null,
  });
  assert.equal(error.category, category);
  assert.equal(getManualProviderFailureDecision(error).action, action);
  assert.doesNotMatch(error.message, /secret/);
}

const openRouterFailure = classifyProviderFailure({
  status: 429,
  body: {
    error: {
      message: "retry later",
      metadata: { error_type: "rate_limit_exceeded", provider_code: "upstream_429" },
    },
    openrouter_metadata: { strategy: "fallback", attempt: 2 },
  },
});
assert.equal(openRouterFailure.providerErrorType, "rate_limit_exceeded");
assert.equal(openRouterFailure.providerCode, "upstream_429");
assert.equal(openRouterFailure.routing?.attempt, 2);

const nestedProviderFailure = classifyProviderFailure({
  status: 400,
  body: {
    error: {
      message: "Provider returned error",
      metadata: {
        raw: JSON.stringify({
          error: { message: "Tool calling is unavailable for this route" },
        }),
      },
    },
  },
});
assert.match(
  nestedProviderFailure.message,
  /Tool calling is unavailable for this route/,
);

const fakeOpenRouterKey = ["sk", "or", "v1", "example", "secret"].join("-");
const secretBearingProviderFailure = classifyProviderFailure({
  status: 400,
  body: {
    error: {
      message: "Provider returned error",
      metadata: {
        raw: JSON.stringify({
          error: {
            message:
              `Authorization: Bearer ${fakeOpenRouterKey}; api_key="another-secret"`,
          },
        }),
      },
    },
  },
});
assert.equal(secretBearingProviderFailure.message.includes(fakeOpenRouterKey), false);
assert.doesNotMatch(secretBearingProviderFailure.message, /another-secret/);
assert.match(secretBearingProviderFailure.message, /\[REDACTED\]/);

console.log("providerRequest tests passed");
