import { OPENROUTER_MAX_OUTPUT_TOKENS } from "../types/specialistWorkflow";

function boundedPositiveInteger(value: unknown): number | null {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value > 0
    ? Math.min(value, OPENROUTER_MAX_OUTPUT_TOKENS)
    : null;
}

/**
 * Apply the server's cost and quota guard to browser-originated OpenRouter
 * requests. This protects older open tabs as well as the current client.
 */
export function applyOpenRouterRequestPolicy(serializedBody: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(serializedBody);
  } catch {
    throw new Error("Invalid OpenRouter proxy request JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    throw new Error("Invalid OpenRouter proxy request body");

  const request = { ...(parsed as Record<string, unknown>) };
  const maxCompletionTokens = boundedPositiveInteger(
    request.max_completion_tokens,
  );
  if (maxCompletionTokens !== null) {
    request.max_completion_tokens = maxCompletionTokens;
    delete request.max_tokens;
  } else {
    request.max_tokens =
      boundedPositiveInteger(request.max_tokens) ??
      OPENROUTER_MAX_OUTPUT_TOKENS;
    delete request.max_completion_tokens;
  }
  return JSON.stringify(request);
}
