import {
  CHEAPER_INFERENCE_TIER_PRESETS,
  DEFAULT_CONFIG,
  detectCheaperInferenceTier,
  getDefaultModelForProvider as getProviderDefault,
  type CheaperInferenceTaskModels,
  type MedleyConfig,
  type ProviderId,
} from "../components/ConfigPanel";
export {
  HARDCODED_CHEAPER_INFERENCE_API_KEY,
  SERVER_MANAGED_API_KEY,
} from "../constants/provider";
import {
  HARDCODED_CHEAPER_INFERENCE_API_KEY,
  SERVER_MANAGED_API_KEY,
  cleanCheaperInferenceApiKey,
} from "../constants/provider";

export function getDefaultModelForProvider(provider: ProviderId) {
  return getProviderDefault(provider);
}

export function normalizeProviderModel(provider: ProviderId, model: unknown) {
  const candidate = typeof model === "string" ? model.trim() : "";
  const compatible =
    provider === "gemini"
      ? /^gemini-[a-z0-9._-]+$/i.test(candidate)
      : provider === "cheaper-inference"
        ? /^[a-z0-9][a-z0-9._:/-]*$/i.test(candidate)
        : /^[^\s/]+\/[^\s/]+$/.test(candidate);
  if (compatible) return { model: candidate, notice: null as string | null };
  const fallback = getDefaultModelForProvider(provider);
  return {
    model: fallback,
    notice: candidate
      ? `Saved model "${candidate}" was incompatible with ${provider} and was migrated to "${fallback}".`
      : `Saved ${provider} model was missing and was migrated to "${fallback}".`,
  };
}

export function migrateMedleyConfigWithNotices(
  stored: Partial<MedleyConfig> | null | undefined,
  serverConfig: {
    geminiApiKey?: string;
    openrouterApiKey?: string;
    cheaperInferenceApiKey?: string;
    hasGeminiApiKey?: boolean;
    hasOpenrouterApiKey?: boolean;
    hasCheaperInferenceApiKey?: boolean;
  } = {},
): { config: MedleyConfig; notices: string[] } {
  const source = stored ?? {};
  const hasStoredConfig = Object.keys(source).length > 0;
  const storedProvider: ProviderId =
    source.provider === "gemini" ||
    source.provider === "openrouter" ||
    source.provider === "cheaper-inference"
      ? source.provider
      : DEFAULT_CONFIG.provider;
  const modelMode =
    source.modelMode === "automatic" || source.modelMode === "manual"
      ? source.modelMode
      : hasStoredConfig
        ? "manual"
        : DEFAULT_CONFIG.modelMode;
  const automaticStrategy = source.automaticStrategy === "ai-best-mix"
    ? "ai-best-mix"
    : "all-selected";
  const aiBestMixTrackPriorities = Object.fromEntries(
    Object.entries(source.aiBestMixTrackPriorities ?? {}).filter(
      (entry): entry is [string, "must" | "prefer" | "optional"] =>
        ["must", "prefer", "optional"].includes(String(entry[1])),
    ),
  );
  const defaultCiTaskModels =
    source.cheaperInferenceTierPreset &&
    source.cheaperInferenceTierPreset !== "custom" &&
    CHEAPER_INFERENCE_TIER_PRESETS[source.cheaperInferenceTierPreset]
      ? CHEAPER_INFERENCE_TIER_PRESETS[source.cheaperInferenceTierPreset].models
      : CHEAPER_INFERENCE_TIER_PRESETS["best-overall"].models;
  const rawTaskModels: Partial<CheaperInferenceTaskModels> =
    source.cheaperInferenceTaskModels ?? {};
  const cheaperInferenceTaskModels: CheaperInferenceTaskModels = {
    arrangement: normalizeProviderModel(
      "cheaper-inference",
      rawTaskModels.arrangement ||
        source.automaticCheaperInferenceModel ||
        defaultCiTaskModels.arrangement,
    ).model,
    aiBestMix: normalizeProviderModel(
      "cheaper-inference",
      rawTaskModels.aiBestMix || defaultCiTaskModels.aiBestMix,
    ).model,
    comparison: normalizeProviderModel(
      "cheaper-inference",
      rawTaskModels.comparison || defaultCiTaskModels.comparison,
    ).model,
    qualityReview: normalizeProviderModel(
      "cheaper-inference",
      rawTaskModels.qualityReview || defaultCiTaskModels.qualityReview,
    ).model,
    manual: normalizeProviderModel(
      "cheaper-inference",
      rawTaskModels.manual ||
        (storedProvider === "cheaper-inference" ? source.model : "") ||
        defaultCiTaskModels.manual,
    ).model,
  };
  const cheaperInferenceTierPreset = detectCheaperInferenceTier(
    cheaperInferenceTaskModels,
  );
  // Automatic v4 routes AI requests through OpenRouter or CheaperInference.
  // Manual mode retains its explicit provider choice for backwards compatibility.
  const automaticUsesCheaperInference =
    storedProvider === "cheaper-inference" ||
    (!hasStoredConfig &&
      Boolean(
        serverConfig.cheaperInferenceApiKey ||
          serverConfig.hasCheaperInferenceApiKey,
      ));
  const provider: ProviderId =
    modelMode === "automatic"
      ? automaticUsesCheaperInference
        ? "cheaper-inference"
        : "openrouter"
      : storedProvider;
  const automaticMigration =
    modelMode === "automatic" &&
    provider === "openrouter" &&
    (storedProvider !== "openrouter" ||
      source.model !== "google/gemini-3.1-pro-preview");
  const normalized =
    modelMode === "automatic"
      ? provider === "cheaper-inference"
        ? normalizeProviderModel(
            "cheaper-inference",
            source.automaticCheaperInferenceModel ||
              cheaperInferenceTaskModels.arrangement ||
              source.model ||
              getDefaultModelForProvider("cheaper-inference"),
          )
        : {
            model: "google/gemini-3.1-pro-preview",
            notice: automaticMigration
              ? "Automatic workflow was upgraded to OpenRouter-routed Gemini 3.1 Pro; Manual provider settings were preserved."
              : null,
          }
      : normalizeProviderModel(provider, source.model);
  return {
    config: {
      ...DEFAULT_CONFIG,
      ...source,
      configVersion: 5,
      modelMode,
      automaticStrategy,
      openingTrackId:
        typeof source.openingTrackId === "string" && source.openingTrackId.trim()
          ? source.openingTrackId.trim()
          : null,
      aiBestMixMinimumTracks: Math.max(
        2,
        Math.round(Number(source.aiBestMixMinimumTracks) || DEFAULT_CONFIG.aiBestMixMinimumTracks),
      ),
      aiBestMixMaximumTracks: Math.max(
        2,
        Math.round(Number(source.aiBestMixMaximumTracks) || DEFAULT_CONFIG.aiBestMixMaximumTracks),
      ),
      aiBestMixTrackPriorities,
      provider,
      model: normalized.model,
      geminiApiKey:
        source.geminiApiKey ||
        serverConfig.geminiApiKey ||
        (serverConfig.hasGeminiApiKey ? SERVER_MANAGED_API_KEY : ""),
      openrouterApiKey:
        source.openrouterApiKey ||
        serverConfig.openrouterApiKey ||
        (serverConfig.hasOpenrouterApiKey ? SERVER_MANAGED_API_KEY : ""),
      cheaperInferenceApiKey:
        (source.cheaperInferenceApiKey === SERVER_MANAGED_API_KEY
          ? SERVER_MANAGED_API_KEY
          : cleanCheaperInferenceApiKey(source.cheaperInferenceApiKey)) ||
        cleanCheaperInferenceApiKey(serverConfig.cheaperInferenceApiKey) ||
        (serverConfig.hasCheaperInferenceApiKey
          ? SERVER_MANAGED_API_KEY
          : HARDCODED_CHEAPER_INFERENCE_API_KEY),
      automaticOpenRouterFallbackModel: normalizeProviderModel(
        "openrouter",
        source.automaticOpenRouterFallbackModel === "google/gemini-2.5-pro"
          ? "google/gemini-3.1-pro-preview"
          : source.automaticOpenRouterFallbackModel,
      ).model,
      automaticCheaperInferenceModel: normalizeProviderModel(
        "cheaper-inference",
        source.automaticCheaperInferenceModel ||
          cheaperInferenceTaskModels.arrangement ||
          getDefaultModelForProvider("cheaper-inference"),
      ).model,
      cheaperInferenceTierPreset,
      cheaperInferenceTaskModels,
    },
    notices: normalized.notice ? [normalized.notice] : [],
  };
}

export function migrateMedleyConfig(
  stored: Partial<MedleyConfig> | null | undefined,
  serverConfig: {
    geminiApiKey?: string;
    openrouterApiKey?: string;
    cheaperInferenceApiKey?: string;
    hasGeminiApiKey?: boolean;
    hasOpenrouterApiKey?: boolean;
    hasCheaperInferenceApiKey?: boolean;
  } = {},
): MedleyConfig {
  return migrateMedleyConfigWithNotices(stored, serverConfig).config;
}

export function getProviderKey(config: MedleyConfig) {
  if (config.provider === "cheaper-inference") {
    const raw = (config.cheaperInferenceApiKey ?? "").trim();
    if (raw === SERVER_MANAGED_API_KEY) return SERVER_MANAGED_API_KEY;
    return cleanCheaperInferenceApiKey(raw) || HARDCODED_CHEAPER_INFERENCE_API_KEY;
  }
  if (config.modelMode === "automatic") {
    return config.openrouterApiKey.trim();
  }
  return (
    config.provider === "gemini" ? config.geminiApiKey : config.openrouterApiKey
  ).trim();
}

export function getStartConfigurationError(
  config: MedleyConfig,
): string | null {
  if (getProviderKey(config)) return null;
  if (config.modelMode === "automatic") {
    return config.provider === "cheaper-inference"
      ? "Automatic Medley requires a CheaperInference API key. Add CHEAPER_INFERENCE_API_KEY in Configuration."
      : "Automatic Medley requires an OpenRouter API key. Add OPENROUTER_API_KEY to the server configuration.";
  }
  if (config.provider === "cheaper-inference") {
    return "Add a CheaperInference API key in Configuration before starting.";
  }
  return config.provider === "gemini"
    ? "Add a Gemini API key in Configuration before starting."
    : "Add an OpenRouter API key in Configuration before starting.";
}

export type ManualConfigBinding = {
  version: 1;
  provider: ProviderId;
  configuredModel: string;
};

export function createManualConfigBinding(
  config: MedleyConfig,
): ManualConfigBinding {
  return {
    version: 1,
    provider: config.provider,
    configuredModel: config.model,
  };
}

export function classifyManualCheckpointConfiguration(
  binding: ManualConfigBinding | null | undefined,
  config: MedleyConfig,
): { compatible: boolean; reason: "compatible" | "changed" | "legacy-unbound" } {
  if (!binding || binding.version !== 1)
    return { compatible: false, reason: "legacy-unbound" };
  return binding.provider === config.provider &&
    binding.configuredModel === config.model
    ? { compatible: true, reason: "compatible" }
    : { compatible: false, reason: "changed" };
}
