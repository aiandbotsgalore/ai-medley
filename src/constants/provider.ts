export const SERVER_MANAGED_API_KEY = "__server_managed__";
export const HARDCODED_CHEAPER_INFERENCE_API_KEY =
  "ci_live_d966e81ca82011a4a210059bfdbf10249db0653fff071eea";

export function cleanCheaperInferenceApiKey(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed) return "";
  // Strip accidental copy-paste suffix (e.g. "Do" from "Do not share...") after a 48-hex ci_live_ / ir_live_ key
  return trimmed.replace(
    /^((?:ci_live_|ir_live_)[0-9a-f]{48})[^0-9a-f].*$/i,
    "$1",
  );
}

