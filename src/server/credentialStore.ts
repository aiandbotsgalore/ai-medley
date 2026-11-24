import fs from "node:fs";
import path from "node:path";
import { cleanCheaperInferenceApiKey } from "../constants/provider";

const OPENROUTER_KEY_NAME = "OPENROUTER_API_KEY";
const CHEAPER_INFERENCE_KEY_NAME = "CHEAPER_INFERENCE_API_KEY";

export function normalizeOpenRouterApiKey(value: unknown) {
  if (typeof value !== "string") throw new Error("OpenRouter API key is required");
  const apiKey = value.trim();
  if (
    apiKey.length < 20 ||
    apiKey.length > 512 ||
    !apiKey.startsWith("sk-or-") ||
    /[\r\n\0]/.test(apiKey)
  ) {
    throw new Error("OpenRouter API key format is invalid");
  }
  return apiKey;
}

export function normalizeCheaperInferenceApiKey(value: unknown) {
  if (typeof value !== "string") {
    throw new Error("CheaperInference API key is required");
  }
  const apiKey = cleanCheaperInferenceApiKey(value);
  if (
    apiKey.length < 14 ||
    apiKey.length > 512 ||
    !/^(ci_live_|ir_live_|ci_test_)/.test(apiKey) ||
    /[\r\n\0]/.test(apiKey)
  ) {
    throw new Error(
      "CheaperInference API key format is invalid (expected ci_live_... or ir_live_...)",
    );
  }
  return apiKey;
}

function persistEnvKey(filePath: string, keyName: string, apiKey: string) {
  const existing = fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8") : "";
  const lines = existing.split(/\r?\n/);
  const assignment = `${keyName}=${JSON.stringify(apiKey)}`;
  const keyPattern = new RegExp(`^\\s*${keyName}\\s*=`);
  let replaced = false;
  const updated = lines.map((line) => {
    if (keyPattern.test(line)) {
      replaced = true;
      return assignment;
    }
    return line;
  });
  if (!replaced) updated.push(assignment);
  const serialized = `${updated.filter((line, index, all) => line || index < all.length - 1).join("\n")}\n`;

  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, serialized, { encoding: "utf8", mode: 0o600 });
  return apiKey;
}

export function persistOpenRouterApiKey(filePath: string, value: unknown) {
  const apiKey = normalizeOpenRouterApiKey(value);
  return persistEnvKey(filePath, OPENROUTER_KEY_NAME, apiKey);
}

export function persistCheaperInferenceApiKey(filePath: string, value: unknown) {
  const apiKey = normalizeCheaperInferenceApiKey(value);
  return persistEnvKey(filePath, CHEAPER_INFERENCE_KEY_NAME, apiKey);
}

