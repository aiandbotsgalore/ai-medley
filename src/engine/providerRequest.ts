import {
  MAX_PROVIDER_ESTIMATED_TOKENS,
  MAX_PROVIDER_REQUEST_BYTES,
  OPENROUTER_MAX_OUTPUT_TOKENS,
} from "../types/specialistWorkflow";

export type ProviderMessageCategory =
  | "systemPrompt"
  | "stageData"
  | "messageHistory"
  | "toolResults"
  | "repairErrors";

export type CategorizedProviderMessage = {
  message: Record<string, unknown>;
  category: ProviderMessageCategory;
};

export type ProviderRequestBreakdown = Record<
  | "systemPrompt"
  | "stageData"
  | "toolSchemas"
  | "messageHistory"
  | "toolResults"
  | "repairErrors"
  | "requestEnvelope",
  { utf8Bytes: number; estimatedTokens: number }
>;

export type BuiltProviderRequest = {
  provider: "openrouter" | "cheaper-inference" | "gemini";
  requestBody: Record<string, unknown>;
  serializedBody: string;
  utf8Bytes: number;
  estimatedTokens: number;
  withinHardLimits: boolean;
  breakdown: ProviderRequestBreakdown;
};

export type ProviderErrorCategory =
  | "payload"
  | "authentication"
  | "quota"
  | "model_unavailable"
  | "rate_limit"
  | "timeout"
  | "server"
  | "malformed_response"
  | "network"
  | "aborted"
  | "unknown";

/** OpenRouter's documented opt-in header for safe routing diagnostics. */
export const OPENROUTER_ROUTING_METADATA_HEADER = "X-OpenRouter-Metadata";
export const OPENROUTER_ROUTING_METADATA_VALUE = "enabled";

export type OpenRouterRoutingAudit = {
  requestedModel?: string;
  strategy?: string;
  summary?: string;
  attempt?: number;
  endpoints?: Array<{ provider: string; model: string; selected: boolean }>;
  fallbackAttempts?: Array<{ provider: string; model: string; status: number }>;
  pipelineStages?: Array<{ type: string; name: string }>;
};

export type ManualProviderAction =
  | "retry_same"
  | "switch_model"
  | "reconfigure"
  | "reduce_payload"
  | "stop";

export class ProviderRequestError extends Error {
  readonly category: ProviderErrorCategory;
  readonly status?: number;
  readonly retryAfterMs: number | null;
  readonly payloadMetrics?: BuiltProviderRequest;
  readonly providerErrorType?: string;
  readonly providerCode?: string;
  readonly routing?: OpenRouterRoutingAudit;

  constructor(options: {
    message: string;
    category: ProviderErrorCategory;
    status?: number;
    retryAfterMs?: number | null;
    payloadMetrics?: BuiltProviderRequest;
    providerErrorType?: string;
    providerCode?: string;
    routing?: OpenRouterRoutingAudit;
    cause?: unknown;
  }) {
    super(options.message, { cause: options.cause });
    this.name = "ProviderRequestError";
    this.category = options.category;
    this.status = options.status;
    this.retryAfterMs = options.retryAfterMs ?? null;
    this.payloadMetrics = options.payloadMetrics;
    this.providerErrorType = options.providerErrorType;
    this.providerCode = options.providerCode;
    this.routing = options.routing;
  }
}

export const PROVIDER_COMPONENT_MAX_BYTES: Partial<
  Record<keyof ProviderRequestBreakdown, number>
> = {
  systemPrompt: 48 * 1024,
  stageData: 64 * 1024,
  toolSchemas: 32 * 1024,
  messageHistory: 64 * 1024,
  toolResults: 48 * 1024,
  repairErrors: 32 * 1024,
};

export type ProviderRequestAudit = {
  requestId: string;
  stage: string;
  role: string;
  model: string;
  requestNumber: number;
  tools: string[];
  utf8Bytes: number;
  estimatedTokens: number;
  breakdown: ProviderRequestBreakdown;
  actualPromptTokens?: number;
  errorCategory?: ProviderErrorCategory;
  providerErrorType?: string;
  providerCode?: string;
  routing?: OpenRouterRoutingAudit;
  status: "measured" | "completed" | "failed";
};

function measureSerialized(serialized: string) {
  return {
    utf8Bytes: new TextEncoder().encode(serialized).byteLength,
    estimatedTokens: Math.ceil(serialized.length / 3),
  };
}

function measureValue(value: unknown) {
  return measureSerialized(JSON.stringify(value));
}

/**
 * OpenRouter accepts OpenAI-shaped tool and structured-output envelopes, but
 * the selected upstream still validates schemas against its own supported
 * subset. OpenRouter's Google translation uses Gemini's legacy `Schema`
 * message, whose item/length/property bounds are protobuf int64 strings rather
 * than the JSON numbers required by standard JSON Schema. Forwarding Zod's
 * numeric forms makes Google reject the whole request as INVALID_ARGUMENT.
 *
 * Keep the full Zod schema as the local authority. This projection is only the
 * provider-facing hint, deliberately limited to the common OpenRouter/Gemini
 * subset. Transport-unsafe int64/default hints are omitted, unsupported
 * literals and exclusive integer bounds are translated to equivalent supported
 * numeric constraints, and exact validation still happens locally before
 * rendering.
 */
function toGoogleOpenRouterSchema(
  value: unknown,
  omitProperties: ReadonlySet<string> = new Set(),
): unknown {
  if (typeof value === "boolean" || value === null) return value;
  if (!value || typeof value !== "object") return value;
  if (Array.isArray(value))
    return value.map((item) => toGoogleOpenRouterSchema(item, omitProperties));

  const input = value as Record<string, unknown>;
  const output: Record<string, unknown> = {};
  for (const key of [
    "type",
    "format",
    "title",
    "description",
    "nullable",
    "enum",
    "required",
    "pattern",
    "example",
    "propertyOrdering",
    "minimum",
    "maximum",
  ] as const) {
    if (input[key] !== undefined) output[key] = input[key];
  }
  if (input.properties && typeof input.properties === "object") {
    output.properties = Object.fromEntries(
      Object.entries(input.properties as Record<string, unknown>)
        .filter(([key]) => !omitProperties.has(key))
        .map(([key, child]) => [
          key,
          toGoogleOpenRouterSchema(child, omitProperties),
        ]),
    );
  }
  if (input.items !== undefined)
    output.items = toGoogleOpenRouterSchema(input.items, omitProperties);
  if (Array.isArray(input.anyOf))
    output.anyOf = input.anyOf.map((item) =>
      toGoogleOpenRouterSchema(item, omitProperties),
    );

  if (typeof input.const === "number") {
    output.minimum = input.const;
    output.maximum = input.const;
  } else if (typeof input.const === "string") {
    output.enum = [input.const];
  }

  const integerSchema = input.type === "integer";
  if (typeof input.exclusiveMinimum === "number") {
    const supportedMinimum = integerSchema
      ? Math.floor(input.exclusiveMinimum) + 1
      : input.exclusiveMinimum;
    output.minimum = typeof output.minimum === "number"
      ? Math.max(output.minimum, supportedMinimum)
      : supportedMinimum;
  }
  if (typeof input.exclusiveMaximum === "number") {
    const supportedMaximum = integerSchema
      ? Math.ceil(input.exclusiveMaximum) - 1
      : input.exclusiveMaximum;
    output.maximum = typeof output.maximum === "number"
      ? Math.min(output.maximum, supportedMaximum)
      : supportedMaximum;
  }
  return output;
}

function toGoogleOpenRouterTool(
  tool: unknown,
  omitProperties: ReadonlySet<string>,
): unknown {
  if (!tool || typeof tool !== "object" || Array.isArray(tool)) return tool;
  const wrapper = tool as Record<string, any>;
  if (wrapper.function && typeof wrapper.function === "object") {
    return {
      ...wrapper,
      function: {
        ...wrapper.function,
        parameters: toGoogleOpenRouterSchema(
          wrapper.function.parameters ?? { type: "object" },
          omitProperties,
        ),
      },
    };
  }
  if (wrapper.parameters !== undefined) {
    return {
      ...wrapper,
      parameters: toGoogleOpenRouterSchema(
        wrapper.parameters,
        omitProperties,
      ),
    };
  }
  return tool;
}

function isWithinRequestLimits(
  total: { utf8Bytes: number; estimatedTokens: number },
  breakdown: ProviderRequestBreakdown,
) {
  return (
    total.utf8Bytes <= MAX_PROVIDER_REQUEST_BYTES &&
    total.estimatedTokens <= MAX_PROVIDER_ESTIMATED_TOKENS &&
    Object.entries(PROVIDER_COMPONENT_MAX_BYTES).every(
      ([category, limit]) =>
        breakdown[category as keyof ProviderRequestBreakdown].utf8Bytes <=
        limit,
    )
  );
}

export function buildOpenRouterRequest(input: {
  model: string;
  temperature: number;
  messages: CategorizedProviderMessage[];
  tools: unknown[];
  /** Automatic stages require one named structured result, not free text. */
  requiredToolName?: string;
  /**
   * A provider-supported alternative to tool calling for a single durable
   * artifact. It is used only after a forced tool call returned no artifact.
   */
  structuredOutput?: { name: string; schema: unknown };
}): BuiltProviderRequest {
  const needsGoogleSchemaProjection = input.model.startsWith("google/");
  const structuredOutputName = input.structuredOutput?.name;
  const omittedProviderProperties =
    input.requiredToolName === "set_design_plan" ||
    structuredOutputName === "set_design_plan"
      ? new Set(["executionPermissions"])
      : new Set<string>();
  const providerTools = input.requiredToolName && needsGoogleSchemaProjection
    ? input.tools.map((tool) =>
        toGoogleOpenRouterTool(tool, omittedProviderProperties),
      )
    : input.tools;
  const providerStructuredOutput =
    input.structuredOutput && needsGoogleSchemaProjection
    ? {
        ...input.structuredOutput,
        schema: toGoogleOpenRouterSchema(
          input.structuredOutput.schema,
          omittedProviderProperties,
        ),
      }
    : input.structuredOutput;
  const toolChoice = input.structuredOutput
    ? undefined
    : input.requiredToolName
    // Automatic stages expose exactly one tool. OpenRouter documents
    // "required" as the broadly supported way to guarantee a tool call;
    // some upstreams reject the provider-specific named-function form.
    ? "required"
    : "auto";
  const requestBody = {
    model: input.model,
    temperature: input.temperature,
    max_tokens: OPENROUTER_MAX_OUTPUT_TOKENS,
    messages: input.messages.map((item) => item.message),
    ...(input.structuredOutput
      ? {
          response_format: {
            type: "json_schema",
            json_schema: {
              name: input.structuredOutput.name,
              strict: true,
              schema: providerStructuredOutput?.schema,
            },
          },
          // Never route a structured-output request to an endpoint that
          // silently drops the JSON Schema requirement.
          provider: { require_parameters: true },
          // OpenRouter's response-healing plugin repairs common JSON syntax
          // defects before the response reaches our strict local validator.
          // It is supported only for non-streaming structured-output calls.
          plugins: [{ id: "response-healing" }],
        }
      : {
          tools: providerTools,
          tool_choice: toolChoice,
        }),
  };
  const serializedBody = JSON.stringify(requestBody);
  const total = measureSerialized(serializedBody);
  const messagesByCategory = (category: ProviderMessageCategory) =>
    input.messages
      .filter((item) => item.category === category)
      .map((item) => item.message);
  const breakdown: ProviderRequestBreakdown = {
    systemPrompt: measureValue(messagesByCategory("systemPrompt")),
    stageData: measureValue(messagesByCategory("stageData")),
    toolSchemas: measureValue(providerStructuredOutput ?? providerTools),
    messageHistory: measureValue(messagesByCategory("messageHistory")),
    toolResults: measureValue(messagesByCategory("toolResults")),
    repairErrors: measureValue(messagesByCategory("repairErrors")),
    requestEnvelope: measureValue({
      model: input.model,
      temperature: input.temperature,
      max_tokens: OPENROUTER_MAX_OUTPUT_TOKENS,
      ...(input.structuredOutput
        ? {
            response_format: {
              type: "json_schema",
              json_schema: { name: input.structuredOutput.name, strict: true },
            },
            provider: { require_parameters: true },
            plugins: [{ id: "response-healing" }],
          }
        : {
            tool_choice: toolChoice,
          }),
    }),
  };

  return {
    provider: "openrouter",
    requestBody,
    serializedBody,
    utf8Bytes: total.utf8Bytes,
    estimatedTokens: total.estimatedTokens,
    withinHardLimits: isWithinRequestLimits(total, breakdown),
    breakdown,
  };
}

export function buildCheaperInferenceRequest(input: {
  model: string;
  temperature: number;
  messages: CategorizedProviderMessage[];
  tools: unknown[];
  requiredToolName?: string;
  ranking?: "balance" | "discount" | "speed";
  structuredOutput?: {
    name: string;
    schema: Record<string, unknown>;
  };
}): BuiltProviderRequest {
  const needsGoogleSchemaProjection =
    input.model.startsWith("google/") || input.model.startsWith("gemini-");
  const structuredOutputName = input.structuredOutput?.name;
  const omittedProviderProperties =
    input.requiredToolName === "set_design_plan" ||
    structuredOutputName === "set_design_plan"
      ? new Set(["executionPermissions"])
      : new Set<string>();
  const providerTools =
    input.requiredToolName && needsGoogleSchemaProjection
      ? input.tools.map((tool) =>
          toGoogleOpenRouterTool(tool, omittedProviderProperties),
        )
      : input.tools;
  const providerStructuredOutput =
    input.structuredOutput && needsGoogleSchemaProjection
      ? {
          ...input.structuredOutput,
          schema: toGoogleOpenRouterSchema(
            input.structuredOutput.schema,
            omittedProviderProperties,
          ),
        }
      : input.structuredOutput;
  const toolChoice = input.structuredOutput
    ? undefined
    : input.requiredToolName
      ? "required"
      : "auto";
  const ranking = input.ranking ?? "balance";
  const requestBody = {
    model: input.model,
    temperature: input.temperature,
    max_tokens: OPENROUTER_MAX_OUTPUT_TOKENS,
    ranking,
    messages: input.messages.map((item) => item.message),
    ...(input.structuredOutput
      ? {
          response_format: {
            type: "json_schema",
            json_schema: {
              name: input.structuredOutput.name,
              strict: true,
              schema: providerStructuredOutput?.schema,
            },
          },
        }
      : {
          tools: providerTools,
          tool_choice: toolChoice,
        }),
  };
  const serializedBody = JSON.stringify(requestBody);
  const total = measureSerialized(serializedBody);
  const messagesByCategory = (category: ProviderMessageCategory) =>
    input.messages
      .filter((item) => item.category === category)
      .map((item) => item.message);
  const breakdown: ProviderRequestBreakdown = {
    systemPrompt: measureValue(messagesByCategory("systemPrompt")),
    stageData: measureValue(messagesByCategory("stageData")),
    toolSchemas: measureValue(providerStructuredOutput ?? providerTools),
    messageHistory: measureValue(messagesByCategory("messageHistory")),
    toolResults: measureValue(messagesByCategory("toolResults")),
    repairErrors: measureValue(messagesByCategory("repairErrors")),
    requestEnvelope: measureValue({
      model: input.model,
      temperature: input.temperature,
      max_tokens: OPENROUTER_MAX_OUTPUT_TOKENS,
      ranking,
      ...(input.structuredOutput
        ? {
            response_format: {
              type: "json_schema",
              json_schema: { name: input.structuredOutput.name, strict: true },
            },
          }
        : {
            tool_choice: toolChoice,
          }),
    }),
  };

  return {
    provider: "cheaper-inference",
    requestBody,
    serializedBody,
    utf8Bytes: total.utf8Bytes,
    estimatedTokens: total.estimatedTokens,
    withinHardLimits: isWithinRequestLimits(total, breakdown),
    breakdown,
  };
}

export function buildGeminiRequest(input: {
  model: string;
  temperature: number;
  systemInstruction: string;
  messages: CategorizedProviderMessage[];
  tools: unknown[];
}): BuiltProviderRequest {
  const requestBody = {
    model: input.model,
    system_instruction: { parts: [{ text: input.systemInstruction }] },
    contents: input.messages.map((item) => item.message),
    tools: [{ function_declarations: input.tools }],
    generation_config: { temperature: input.temperature },
  };
  const serializedBody = JSON.stringify(requestBody);
  const total = measureSerialized(serializedBody);
  const messagesByCategory = (category: ProviderMessageCategory) =>
    input.messages
      .filter((item) => item.category === category)
      .map((item) => item.message);
  const breakdown: ProviderRequestBreakdown = {
    systemPrompt: measureValue(input.systemInstruction),
    stageData: measureValue(messagesByCategory("stageData")),
    toolSchemas: measureValue(input.tools),
    messageHistory: measureValue(messagesByCategory("messageHistory")),
    toolResults: measureValue(messagesByCategory("toolResults")),
    repairErrors: measureValue(messagesByCategory("repairErrors")),
    requestEnvelope: measureValue({
      model: input.model,
      temperature: input.temperature,
    }),
  };
  return {
    provider: "gemini",
    requestBody,
    serializedBody,
    utf8Bytes: total.utf8Bytes,
    estimatedTokens: total.estimatedTokens,
    withinHardLimits: isWithinRequestLimits(total, breakdown),
    breakdown,
  };
}

export function largestRequestComponent(breakdown: ProviderRequestBreakdown) {
  return Object.entries(breakdown).sort(
    (a, b) => b[1].utf8Bytes - a[1].utf8Bytes,
  )[0];
}

export function assertProviderRequestWithinBudget(
  request: BuiltProviderRequest,
): void {
  if (request.withinHardLimits) return;
  const [component, measurement] = largestRequestComponent(request.breakdown);
  throw new ProviderRequestError({
    category: "payload",
    status: 413,
    payloadMetrics: request,
    message:
      `Provider request exceeds the shared pre-network budget ` +
      `(${request.utf8Bytes}/${MAX_PROVIDER_REQUEST_BYTES} bytes, ` +
      `${request.estimatedTokens}/${MAX_PROVIDER_ESTIMATED_TOKENS} estimated tokens). ` +
      `Largest component: ${component} (${measurement.utf8Bytes} bytes).`,
  });
}

export function parseRetryAfterMs(
  value: string | null | undefined,
  now = Date.now(),
): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0)
    return Math.min(seconds * 1_000, 60_000);
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return null;
  return Math.min(Math.max(0, timestamp - now), 60_000);
}

function redactProviderSecrets(value: string): string {
  return value
    // Redact the credential itself even when it appears after an
    // Authorization label or inside a quoted JSON error string.
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]")
    .replace(
      /\b(?:sk-or-v1-|ci_live_|ir_live_|ci_test_)[A-Za-z0-9_-]+\b/gi,
      "[REDACTED]",
    )
    .replace(
      /(["']?(?:api[_ -]?key|authorization|access[_ -]?token|token|secret)["']?\s*[:=]\s*["']?)[^"'\s,;}]+/gi,
      "$1[REDACTED]",
    );
}

function safeProviderMessage(body: unknown): string | null {
  let candidate = "";
  try {
    const parsed = typeof body === "string" ? JSON.parse(body) : body;
    const providerError = (parsed as any)?.error;
    candidate = String(
      (typeof providerError === "string" ? providerError : providerError?.message) ??
        (parsed as any)?.message ??
        "",
    );
    const rawProviderDetail = providerError?.metadata?.raw;
    if (
      candidate.toLowerCase() === "provider returned error" &&
      typeof rawProviderDetail === "string"
    ) {
      try {
        const nested = JSON.parse(rawProviderDetail);
        const nestedError = nested?.error;
        const nestedMessage = String(
          (typeof nestedError === "string" ? nestedError : nestedError?.message) ??
            nested?.message ??
            "",
        ).trim();
        if (nestedMessage) candidate = `${candidate}: ${nestedMessage}`;
      } catch {
        const boundedRaw = rawProviderDetail.replace(/\s+/g, " ").trim();
        if (boundedRaw) candidate = `${candidate}: ${boundedRaw}`;
      }
    }
  } catch {
    candidate = typeof body === "string" ? body : "";
  }
  if (!candidate) return null;
  return redactProviderSecrets(candidate).slice(0, 500);
}

function parseProviderBody(body: unknown): Record<string, any> | null {
  try {
    const value = typeof body === "string" ? JSON.parse(body) : body;
    return value && typeof value === "object" && !Array.isArray(value)
      ? value as Record<string, any>
      : null;
  } catch {
    return null;
  }
}

function safeRoutingText(value: unknown, maxLength = 200): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = safeProviderMessage({ message: value });
  return text ? text.slice(0, maxLength) : undefined;
}

function safeRoutingNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.floor(value))
    : undefined;
}

/**
 * Keep only documented routing fields. Never retain raw provider responses,
 * prompts, plugin data, authorization values, or arbitrary metadata.
 */
export function extractOpenRouterRoutingAudit(
  body: unknown,
): OpenRouterRoutingAudit | undefined {
  const metadata = parseProviderBody(body)?.openrouter_metadata;
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata))
    return undefined;
  const value = metadata as Record<string, any>;
  const endpoints = Array.isArray(value.endpoints?.available)
    ? value.endpoints.available.slice(0, 12).flatMap((endpoint: any) => {
        const provider = safeRoutingText(endpoint?.provider, 120);
        const model = safeRoutingText(endpoint?.model, 300);
        return provider && model
          ? [{ provider, model, selected: endpoint?.selected === true }]
          : [];
      })
    : [];
  const fallbackAttempts = Array.isArray(value.attempts)
    ? value.attempts.slice(0, 12).flatMap((item: any) => {
        const provider = safeRoutingText(item?.provider, 120);
        const model = safeRoutingText(item?.model, 300);
        const status = safeRoutingNumber(item?.status);
        return provider && model && status !== undefined
          ? [{ provider, model, status }]
          : [];
      })
    : [];
  const pipelineStages = Array.isArray(value.pipeline)
    ? value.pipeline.slice(0, 12).flatMap((item: any) => {
        const type = safeRoutingText(item?.type, 80);
        const name = safeRoutingText(item?.name, 120);
        return type && name ? [{ type, name }] : [];
      })
    : [];
  const requestedModel = safeRoutingText(value.requested, 300);
  const strategy = safeRoutingText(value.strategy, 80);
  const summary = safeRoutingText(value.summary, 240);
  const attempt = safeRoutingNumber(value.attempt);
  const audit: OpenRouterRoutingAudit = {
    ...(requestedModel ? { requestedModel } : {}),
    ...(strategy ? { strategy } : {}),
    ...(summary ? { summary } : {}),
    ...(attempt !== undefined ? { attempt } : {}),
    ...(endpoints.length ? { endpoints } : {}),
    ...(fallbackAttempts.length ? { fallbackAttempts } : {}),
    ...(pipelineStages.length ? { pipelineStages } : {}),
  };
  return Object.values(audit).some((item) => item !== undefined)
    ? audit
    : undefined;
}

function extractProviderErrorDetails(body: unknown) {
  const metadata = parseProviderBody(body)?.error?.metadata;
  return {
    providerErrorType: safeRoutingText(metadata?.error_type, 120),
    providerCode: safeRoutingText(metadata?.provider_code, 120),
    routing: extractOpenRouterRoutingAudit(body),
  };
}

export function classifyProviderFailure(input: {
  status?: number;
  body?: unknown;
  retryAfter?: string | null;
  cause?: unknown;
}): ProviderRequestError {
  if (input.cause instanceof ProviderRequestError) return input.cause;
  const cause = input.cause as any;
  const status = input.status ?? cause?.status;
  const name = String(cause?.name ?? "");
  let category: ProviderErrorCategory = "unknown";
  if (name === "AbortError") category = "aborted";
  else if (name === "TimeoutError") category = "timeout";
  else if (status === 413) category = "payload";
  else if (status === 401 || status === 403) category = "authentication";
  else if (status === 402) category = "quota";
  else if (status === 404) category = "model_unavailable";
  else if (status === 408) category = "timeout";
  else if (status === 429) category = "rate_limit";
  else if (typeof status === "number" && status >= 500) category = "server";
  else if (cause instanceof TypeError) category = "network";
  const detail = safeProviderMessage(input.body);
  const providerDetails = extractProviderErrorDetails(input.body);
  return new ProviderRequestError({
    category,
    status,
    retryAfterMs: parseRetryAfterMs(input.retryAfter),
    cause: input.cause,
    ...providerDetails,
    message: `Provider request failed${status ? ` (${status})` : ""}${detail ? `: ${detail}` : ""}`,
  });
}

export function getManualProviderFailureDecision(
  error: ProviderRequestError,
): { action: ManualProviderAction; userMessage: string } {
  switch (error.category) {
    case "authentication":
      return {
        action: "reconfigure",
        userMessage: "Provider authentication failed. Check the selected provider API key.",
      };
    case "payload":
      return {
        action: "reduce_payload",
        userMessage: error.message,
      };
    case "quota":
      return {
        action: "switch_model",
        userMessage: "The selected model has no available quota. Trying a fallback model.",
      };
    case "model_unavailable":
      return {
        action: "switch_model",
        userMessage: "The selected model is unavailable or has no compatible endpoint.",
      };
    case "rate_limit":
      return {
        action: "switch_model",
        userMessage: "The bounded rate-limit retry was exhausted. Trying a fallback model.",
      };
    case "timeout":
    case "server":
    case "malformed_response":
    case "network":
      return {
        action: "switch_model",
        userMessage: "The provider request failed after its bounded attempt. Trying a fallback model.",
      };
    case "aborted":
      return { action: "stop", userMessage: "Provider request cancelled." };
    default:
      return { action: "stop", userMessage: "Provider request failed." };
  }
}

export function sanitizeProviderAssistantMessage(
  message: any,
): Record<string, unknown> {
  const content =
    typeof message?.content === "string"
      ? message.content.slice(0, 2_000)
      : null;
  const sanitized: Record<string, unknown> = {
    role: "assistant",
    content: content || null,
  };
  if (!Array.isArray(message?.tool_calls)) return sanitized;
  sanitized.tool_calls = message.tool_calls.map((call: any) => {
    const name = String(call?.function?.name ?? "");
    const raw = call?.function?.arguments;
    let args = typeof raw === "string" ? raw : JSON.stringify(raw ?? {});
    if (name === "submit_execution_report") {
      try {
        const parsed = typeof raw === "string" ? JSON.parse(raw) : (raw ?? {});
        args = JSON.stringify({
          schemaVersion: parsed.schemaVersion,
          executionVersion: parsed.executionVersion,
          arrangementVersion: parsed.arrangementVersion,
          attemptedTransitionCount: Array.isArray(parsed.attemptedTransitions)
            ? parsed.attemptedTransitions.length
            : 0,
        });
      } catch {
        args = "{}";
      }
    }
    return {
      id: String(call?.id ?? ""),
      type: "function",
      function: { name, arguments: args },
    };
  });
  return sanitized;
}
