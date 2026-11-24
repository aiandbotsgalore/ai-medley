import { OPENROUTER_MAX_OUTPUT_TOKENS } from "../types/specialistWorkflow";

export const CHEAPER_INFERENCE_BASE_URL = "https://api.cheaperinference.com/v1";
export const CHEAPER_INFERENCE_CHAT_URL = `${CHEAPER_INFERENCE_BASE_URL}/chat/completions`;
export const CHEAPER_INFERENCE_MODELS_URL = `${CHEAPER_INFERENCE_BASE_URL}/models`;
export const CHEAPER_INFERENCE_BALANCE_URL = `${CHEAPER_INFERENCE_BASE_URL}/billing/balance`;
export const CHEAPER_INFERENCE_PREFLIGHT_MODEL = "gpt-5-mini";
export const CHEAPER_INFERENCE_PREFLIGHT_MAX_TOKENS = 16;

export type CheaperInferenceFailureCode =
  | "credential_missing"
  | "authentication"
  | "quota"
  | "rate_limit"
  | "model_unavailable"
  | "provider_unavailable"
  | "timeout";

export class CheaperInferencePreflightError extends Error {
  readonly status: number;
  readonly code: CheaperInferenceFailureCode;

  constructor(
    status: number,
    code: CheaperInferenceFailureCode,
    message: string,
  ) {
    super(message);
    this.name = "CheaperInferencePreflightError";
    this.status = status;
    this.code = code;
  }
}

export interface CheaperInferenceCatalogModel {
  id: string;
  type: string;
  isFree: boolean;
  inputPerMillion: number | null;
  outputPerMillion: number | null;
  discountPercent: number | null;
  capabilities: string[];
}

export function isCheaperInferenceKeyFormat(value: unknown): boolean {
  return (
    typeof value === "string" &&
    /^(ci_live_|ir_live_|ci_test_)/.test(value.trim())
  );
}

function clampTokenLimit(value: unknown): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return OPENROUTER_MAX_OUTPUT_TOKENS;
  }
  return Math.min(Math.floor(numeric), OPENROUTER_MAX_OUTPUT_TOKENS);
}

/**
 * Sanitizes and bounds a chat completion request body before sending it to
 * `https://api.cheaperinference.com/v1/chat/completions`.
 * Strips OpenRouter-proprietary `plugins` and `provider` properties while
 * preserving standard OpenAI-compatible fields (`model`, `messages`, `tools`,
 * `tool_choice`, `response_format`, `temperature`, `max_tokens`) and
 * CheaperInference extensions (`ranking`, `min_discount_percent`, `zdr`).
 */
export function applyCheaperInferenceRequestPolicy(rawBody: unknown): string {
  let parsed: unknown;
  try {
    parsed =
      typeof rawBody === "string"
        ? JSON.parse(rawBody || "{}")
        : rawBody && typeof rawBody === "object"
          ? structuredClone(rawBody)
          : JSON.parse(String(rawBody ?? "{}"));
  } catch {
    throw new Error("Invalid CheaperInference proxy request JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Invalid CheaperInference proxy request body");
  }

  const body = parsed as Record<string, unknown>;
  // Strip OpenRouter-specific extensions not part of CheaperInference's schema
  delete body.plugins;
  delete body.provider;

  if ("max_completion_tokens" in body) {
    body.max_completion_tokens = clampTokenLimit(body.max_completion_tokens);
    delete body.max_tokens;
  } else {
    body.max_tokens = clampTokenLimit(body.max_tokens);
  }

  return JSON.stringify(body);
}

export function extractCheaperInferenceHeaders(headers: Headers) {
  const get = (name: string) => headers.get(name) ?? undefined;
  return {
    requestId: get("x-ci-request-id"),
    tokensSaved: get("x-ci-tokens-saved"),
    savedUsd: get("x-ci-saved-usd"),
    techniques: get("x-ci-techniques"),
    discountPercent: get("x-ci-discount-percent"),
    cacheStatus: get("x-ci-cache"),
    cacheReadTokens: get("x-ci-cache-read-tokens"),
    cacheWriteTokens: get("x-ci-cache-write-tokens"),
    cacheSavedUsd: get("x-ci-cache-saved-usd"),
  };
}

/**
 * Enriches a CheaperInference JSON response with `openrouter_metadata`-compatible
 * routing attribution so the UI's existing audit log displays discount %, prompt
 * cache status, and token savings.
 */
export function enrichCheaperInferenceResponseBody(
  rawText: string,
  headers: Headers,
): string {
  const ciHeaders = extractCheaperInferenceHeaders(headers);
  const hasAnyHeader = Object.values(ciHeaders).some(Boolean);
  try {
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return rawText;
    }
    const record = parsed as Record<string, any>;
    if (hasAnyHeader) {
      record.cheaper_inference_headers = ciHeaders;
    }
    const billing = record.cheaper_inference?.billing;
    const summaryParts: string[] = [];
    const discount =
      ciHeaders.discountPercent ??
      (billing?.effective_discount_percent !== undefined
        ? String(billing.effective_discount_percent)
        : undefined);
    if (discount) summaryParts.push(`discount=${discount}%`);
    if (ciHeaders.cacheStatus) summaryParts.push(`cache=${ciHeaders.cacheStatus}`);
    if (ciHeaders.tokensSaved) summaryParts.push(`tokens_saved=${ciHeaders.tokensSaved}`);
    if (ciHeaders.savedUsd) summaryParts.push(`saved_usd=$${ciHeaders.savedUsd}`);
    if (billing?.billed_cost_usd !== undefined) {
      summaryParts.push(`cost=$${billing.billed_cost_usd}`);
    }
    if (!record.openrouter_metadata && summaryParts.length > 0) {
      record.openrouter_metadata = {
        strategy: "cheaper-inference",
        summary: summaryParts.join(", "),
        attempt: 1,
      };
    }
    return JSON.stringify(record);
  } catch {
    return rawText;
  }
}

export async function runCheaperInferencePreflight(options: {
  apiKey: string;
  model?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}) {
  const apiKey = options.apiKey.trim();
  if (!apiKey) {
    throw new CheaperInferencePreflightError(
      401,
      "credential_missing",
      "CheaperInference API key is not configured on the server. Add CHEAPER_INFERENCE_API_KEY in Configuration or .env.local before starting.",
    );
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const model = options.model?.trim() || CHEAPER_INFERENCE_PREFLIGHT_MODEL;
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? 20_000,
  );
  try {
    const response = await fetchImpl(CHEAPER_INFERENCE_CHAT_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "x-ci-prompt-cache": "on",
      },
      body: JSON.stringify({
        model,
        max_tokens: CHEAPER_INFERENCE_PREFLIGHT_MAX_TOKENS,
        messages: [{ role: "user", content: "Reply with OK." }],
      }),
      signal: controller.signal,
    });
    if (response.ok) {
      const ciHeaders = extractCheaperInferenceHeaders(response.headers);
      return {
        available: true as const,
        model,
        discountPercent: ciHeaders.discountPercent ?? null,
      };
    }
    if (response.status === 401 || response.status === 403) {
      throw new CheaperInferencePreflightError(
        response.status,
        "authentication",
        "CheaperInference rejected the configured API key. Replace CHEAPER_INFERENCE_API_KEY in Configuration before starting.",
      );
    }
    if (response.status === 402) {
      throw new CheaperInferencePreflightError(
        402,
        "quota",
        "CheaperInference reported insufficient credits or balance for this API key. Top up your CheaperInference account or replace the key before starting.",
      );
    }
    if (response.status === 429) {
      throw new CheaperInferencePreflightError(
        429,
        "rate_limit",
        "CheaperInference rate-limited the preflight check. Wait a moment and retry.",
      );
    }
    if (response.status === 404) {
      throw new CheaperInferencePreflightError(
        404,
        "model_unavailable",
        `CheaperInference model "${model}" is currently unavailable. Choose another model in Configuration.`,
      );
    }
    throw new CheaperInferencePreflightError(
      response.status || 502,
      "provider_unavailable",
      `CheaperInference preflight failed with HTTP ${response.status}. Retry in a moment.`,
    );
  } catch (error: any) {
    if (error instanceof CheaperInferencePreflightError) throw error;
    if (error?.name === "AbortError") {
      throw new CheaperInferencePreflightError(
        504,
        "timeout",
        "CheaperInference preflight timed out before the model responded.",
      );
    }
    throw new CheaperInferencePreflightError(
      502,
      "provider_unavailable",
      "CheaperInference could not be reached from the local server.",
    );
  } finally {
    clearTimeout(timeout);
  }
}

export async function fetchCheaperInferenceModels(options: {
  apiKey: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<CheaperInferenceCatalogModel[]> {
  const apiKey = options.apiKey.trim();
  if (!apiKey) {
    throw new CheaperInferencePreflightError(
      401,
      "credential_missing",
      "CheaperInference API key is required to query the live model catalog.",
    );
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? 15_000,
  );
  try {
    const response = await fetchImpl(CHEAPER_INFERENCE_MODELS_URL, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`CheaperInference catalog returned HTTP ${response.status}`);
    }
    const payload = (await response.json()) as {
      data?: Array<Record<string, any>>;
    };
    const rows = Array.isArray(payload?.data) ? payload.data : [];
    return rows
      .filter((row) => {
        if (!row || typeof row.id !== "string") return false;
        const supported = Array.isArray(row.supported_endpoints)
          ? row.supported_endpoints
          : [];
        return (
          row.type === "text" ||
          row.endpoint === "/v1/chat/completions" ||
          supported.includes("/v1/chat/completions")
        );
      })
      .map((row) => ({
        id: String(row.id),
        type: String(row.type ?? "text"),
        isFree: Boolean(row.is_free),
        inputPerMillion:
          typeof row.pricing?.cheaper_inference?.input_per_million === "number"
            ? row.pricing.cheaper_inference.input_per_million
            : null,
        outputPerMillion:
          typeof row.pricing?.cheaper_inference?.output_per_million === "number"
            ? row.pricing.cheaper_inference.output_per_million
            : null,
        discountPercent:
          typeof row.pricing?.discount_percent === "number"
            ? row.pricing.discount_percent
            : null,
        capabilities: Array.isArray(row.capabilities)
          ? row.capabilities.map(String)
          : [],
      }));
  } finally {
    clearTimeout(timeout);
  }
}
