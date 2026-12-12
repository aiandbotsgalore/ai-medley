import fs from "node:fs";
import path from "node:path";
import type { Request, Response } from "express";
import {
  HARDCODED_CHEAPER_INFERENCE_API_KEY,
  SERVER_MANAGED_API_KEY,
  cleanCheaperInferenceApiKey,
} from "../../constants/provider";
import {
  persistCheaperInferenceApiKey,
  persistOpenRouterApiKey,
} from "../credentialStore";
import {
  OpenRouterPreflightError,
  runOpenRouterPreflight,
} from "../openRouterPreflight";
import {
  CheaperInferencePreflightError,
  fetchCheaperInferenceModels,
  runCheaperInferencePreflight,
} from "../cheaperInference";
import {
  GeminiDecisionsError,
  preflightGeminiDecisions,
} from "../geminiDecisions";

export function readServerUiConfig(uiConfigPath?: string): Record<string, unknown> | null {
  if (!uiConfigPath) return null;
  try {
    if (!fs.existsSync(uiConfigPath)) return null;
    const raw = fs.readFileSync(uiConfigPath, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const sanitized = { ...(parsed as Record<string, unknown>) };
      delete sanitized.geminiApiKey;
      delete sanitized.openrouterApiKey;
      delete sanitized.cheaperInferenceApiKey;
      return sanitized;
    }
  } catch {
    // ignore malformed UI config file
  }
  return null;
}

export function writeServerUiConfigAtomic(
  uiConfigPath: string,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const existing = readServerUiConfig(uiConfigPath) ?? {};
  const next: Record<string, unknown> = {
    ...existing,
    ...patch,
  };
  delete next.geminiApiKey;
  delete next.openrouterApiKey;
  delete next.cheaperInferenceApiKey;
  const dir = path.dirname(uiConfigPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${uiConfigPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), "utf8");
  fs.renameSync(tmpPath, uiConfigPath);
  return next;
}

export function handleGetConfig(
  getGeminiKey: () => string,
  getOpenRouterKey: () => string,
  _req: Request,
  res: Response,
  getCheaperInferenceKey?: () => string,
  uiConfigPath?: string,
) {
  const uiConfig = readServerUiConfig(uiConfigPath);
  res.json({
    hasGeminiApiKey: Boolean(getGeminiKey()),
    hasOpenrouterApiKey: Boolean(getOpenRouterKey()),
    hasCheaperInferenceApiKey: Boolean(getCheaperInferenceKey?.()),
    ...(uiConfig ? { uiConfig } : {}),
  });
}

export function handlePutOpenRouterKey(
  localEnvPath: string,
  onKeyUpdated: (newKey: string) => void,
  req: Request,
  res: Response,
) {
  try {
    const key = persistOpenRouterApiKey(localEnvPath, req.body?.apiKey);
    onKeyUpdated(key);
    res.json({ success: true, hasOpenrouterApiKey: true });
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
}

export function handlePutCheaperInferenceKey(
  localEnvPath: string,
  onKeyUpdated: (newKey: string) => void,
  req: Request,
  res: Response,
  uiConfigPath?: string,
) {
  try {
    const key = persistCheaperInferenceApiKey(localEnvPath, req.body?.apiKey);
    onKeyUpdated(key);
    if (uiConfigPath) {
      try {
        writeServerUiConfigAtomic(uiConfigPath, {
          provider: "cheaper-inference",
        });
      } catch {
        // non-fatal
      }
    }
    res.json({ success: true, hasCheaperInferenceApiKey: true });
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
}

export function handlePutUiConfig(
  uiConfigPath: string,
  req: Request,
  res: Response,
) {
  try {
    const body = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      res.status(400).json({ error: "Invalid UI configuration payload" });
      return;
    }
    const saved = writeServerUiConfigAtomic(
      uiConfigPath,
      body as Record<string, unknown>,
    );
    res.json({ success: true, uiConfig: saved });
  } catch (error: any) {
    res.status(400).json({ error: error?.message || "Could not save UI config" });
  }
}

export async function handleOpenRouterPreflight(
  getOpenRouterKey: () => string,
  host: string,
  port: number,
  _req: Request,
  res: Response,
) {
  try {
    const result = await runOpenRouterPreflight({
      apiKey: getOpenRouterKey(),
      referer: `http://${host}:${port}`,
    });
    res.json({ status: "available", ...result });
  } catch (error) {
    if (error instanceof OpenRouterPreflightError)
      return res.status(error.status).json({ status: error.code, error: error.message });
    res.status(502).json({
      status: "unavailable",
      error: "OpenRouter could not complete the connection check.",
    });
  }
}

export async function handleCheaperInferencePreflight(
  getCheaperInferenceKey: () => string,
  req: Request,
  res: Response,
) {
  try {
    const rawBodyKey =
      typeof req.body?.apiKey === "string" ? req.body.apiKey.trim() : "";
    const overrideKey =
      (rawBodyKey && rawBodyKey !== SERVER_MANAGED_API_KEY
        ? cleanCheaperInferenceApiKey(rawBodyKey)
        : "") ||
      cleanCheaperInferenceApiKey(getCheaperInferenceKey()) ||
      HARDCODED_CHEAPER_INFERENCE_API_KEY;
    const model =
      typeof req.body?.model === "string" && req.body.model.trim()
        ? req.body.model.trim()
        : undefined;
    const result = await runCheaperInferencePreflight({
      apiKey: overrideKey,
      model,
    });
    res.json({ status: "available", ...result });
  } catch (error) {
    if (error instanceof CheaperInferencePreflightError) {
      return res
        .status(error.status)
        .json({ status: error.code, error: error.message });
    }
    res.status(502).json({
      status: "unavailable",
      error: "CheaperInference could not complete the connection check.",
    });
  }
}

export async function handleGeminiDecisionsPreflight(
  getGeminiKey: () => string,
  req: Request,
  res: Response,
) {
  const rawBodyKey =
    typeof req.body?.apiKey === "string" ? req.body.apiKey.trim() : "";
  const apiKey =
    (rawBodyKey && rawBodyKey !== SERVER_MANAGED_API_KEY ? rawBodyKey : "") ||
    getGeminiKey().trim();
  if (!apiKey) {
    return res.status(503).json({
      status: "unconfigured",
      error: "GEMINI_API_KEY is not configured on this server.",
    });
  }
  try {
    const result = await preflightGeminiDecisions({ apiKey });
    res.json({ status: "available", ...result });
  } catch (error) {
    if (error instanceof GeminiDecisionsError) {
      return res.status(error.status || 502).json({
        status: "unavailable",
        error: error.message,
      });
    }
    res.status(502).json({
      status: "unavailable",
      error: "Gemini Decisions could not complete the connection check.",
    });
  }
}

export async function handleGetCheaperInferenceModels(
  getCheaperInferenceKey: () => string,
  req: Request,
  res: Response,
) {
  try {
    const rawHeaderKey = req.header("x-cheaper-inference-key")?.trim() || "";
    const headerKey =
      rawHeaderKey && rawHeaderKey !== SERVER_MANAGED_API_KEY
        ? cleanCheaperInferenceApiKey(rawHeaderKey)
        : "";
    const apiKey =
      headerKey ||
      cleanCheaperInferenceApiKey(getCheaperInferenceKey()) ||
      HARDCODED_CHEAPER_INFERENCE_API_KEY;
    const models = await fetchCheaperInferenceModels({ apiKey });
    res.json({ success: true, models });
  } catch (error: any) {
    const status =
      error instanceof CheaperInferencePreflightError ? error.status : 502;
    res.status(status).json({
      success: false,
      error: error?.message || "Could not fetch CheaperInference model catalog.",
      models: [],
    });
  }
}

