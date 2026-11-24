import assert from "node:assert/strict";
import {
  CHEAPER_INFERENCE_TIER_PRESETS,
  DEFAULT_CONFIG,
  detectCheaperInferenceTier,
} from "../components/ConfigPanel";
import {
  getDefaultModelForProvider,
  getStartConfigurationError,
  migrateMedleyConfigWithNotices,
  migrateMedleyConfig,
  normalizeProviderModel,
  classifyManualCheckpointConfiguration,
  createManualConfigBinding,
  SERVER_MANAGED_API_KEY,
} from "./configMigration";

const migrated = migrateMedleyConfig({
  provider: "gemini",
  model: "gemini-2.5-flash",
  geminiApiKey: "gemini-key",
  openrouterApiKey: "",
  audioAnalysisMode: "local",
  style: "smooth-transitions",
  temperature: 0.1,
  targetDuration: 10,
  crossfadeDuration: 5,
  customInstructions: "",
} as any);
assert.equal(migrated.modelMode, "manual");
assert.equal(migrated.provider, "gemini");
assert.equal(migrated.model, "gemini-2.5-flash");
assert.equal(migrated.geminiApiKey, "gemini-key");
assert.equal(getStartConfigurationError(migrated), null);

const ready = { ...DEFAULT_CONFIG, openrouterApiKey: "openrouter-key" };
assert.equal(getStartConfigurationError(ready), null);
assert.equal(ready.automaticStrategy, "all-selected");

const aiBestMix = migrateMedleyConfig({
  ...DEFAULT_CONFIG,
  automaticStrategy: "ai-best-mix",
  aiBestMixMinimumTracks: 4,
  aiBestMixMaximumTracks: 8,
  aiBestMixTrackPriorities: { track1: "must", track2: "invalid" as any },
});
assert.equal(aiBestMix.automaticStrategy, "ai-best-mix");
assert.equal(aiBestMix.configVersion, 5);
assert.deepEqual(aiBestMix.aiBestMixTrackPriorities, { track1: "must" });

const automaticUpgrade = migrateMedleyConfigWithNotices({
  ...DEFAULT_CONFIG,
  configVersion: 3,
  modelMode: "automatic",
  provider: "openrouter",
  model: "google/gemini-2.5-pro",
  openrouterApiKey: "openrouter-key",
  geminiApiKey: "gemini-key",
} as any);
assert.equal(automaticUpgrade.config.provider, "openrouter");
assert.equal(automaticUpgrade.config.model, "google/gemini-3.1-pro-preview");
assert.equal(
  automaticUpgrade.config.automaticOpenRouterFallbackModel,
  "google/gemini-3.1-pro-preview",
);
assert.match(automaticUpgrade.notices.join(" "), /OpenRouter/i);

const openRouterOnlyAutomatic = migrateMedleyConfig({
  ...DEFAULT_CONFIG,
  modelMode: "automatic",
  geminiApiKey: "",
  openrouterApiKey: "openrouter-key",
});
assert.equal(getStartConfigurationError(openRouterOnlyAutomatic), null);

const incompatible = migrateMedleyConfigWithNotices({
  ...DEFAULT_CONFIG,
  configVersion: 2,
  modelMode: "manual",
  provider: "gemini",
  model: "openrouter/owl-alpha",
} as any);
assert.equal(incompatible.config.model, getDefaultModelForProvider("gemini"));
assert.match(incompatible.notices.join(" "), /incompatible|migrated/i);
assert.equal(
  normalizeProviderModel("openrouter", "custom/vendor-model").model,
  "custom/vendor-model",
);
const serverManaged = migrateMedleyConfig(null, {
  hasGeminiApiKey: true,
  hasOpenrouterApiKey: true,
});
assert.equal(serverManaged.geminiApiKey, SERVER_MANAGED_API_KEY);
assert.equal(serverManaged.openrouterApiKey, SERVER_MANAGED_API_KEY);
assert.deepEqual(
  classifyManualCheckpointConfiguration(createManualConfigBinding(ready), ready),
  { compatible: true, reason: "compatible" },
);
assert.equal(
  classifyManualCheckpointConfiguration(null, ready).reason,
  "legacy-unbound",
);
assert.equal(
  classifyManualCheckpointConfiguration(
    createManualConfigBinding(ready),
    { ...ready, model: "different/model" },
  ).reason,
  "changed",
);
assert.equal(
  normalizeProviderModel("gemini", "custom/vendor-model").model,
  getDefaultModelForProvider("gemini"),
);
assert.equal(
  normalizeProviderModel("cheaper-inference", "gpt-5.4").model,
  "gpt-5.4",
);
assert.equal(
  normalizeProviderModel("cheaper-inference", "deepseek-v3.2").model,
  "deepseek-v3.2",
);
const ciServerManaged = migrateMedleyConfig(null, {
  hasCheaperInferenceApiKey: true,
});
assert.equal(ciServerManaged.cheaperInferenceApiKey, SERVER_MANAGED_API_KEY);
assert.equal(ciServerManaged.provider, "cheaper-inference");
assert.equal(getStartConfigurationError(ciServerManaged), null);
assert.equal(ciServerManaged.cheaperInferenceTierPreset, "best-overall");
assert.deepEqual(
  ciServerManaged.cheaperInferenceTaskModels,
  CHEAPER_INFERENCE_TIER_PRESETS["best-overall"].models,
);

const fastBudgetConfig = migrateMedleyConfig({
  ...DEFAULT_CONFIG,
  provider: "cheaper-inference",
  cheaperInferenceTierPreset: "fast-budget",
  cheaperInferenceTaskModels:
    CHEAPER_INFERENCE_TIER_PRESETS["fast-budget"].models,
  automaticCheaperInferenceModel:
    CHEAPER_INFERENCE_TIER_PRESETS["fast-budget"].models.arrangement,
});
assert.equal(fastBudgetConfig.cheaperInferenceTierPreset, "fast-budget");
assert.deepEqual(
  fastBudgetConfig.cheaperInferenceTaskModels,
  CHEAPER_INFERENCE_TIER_PRESETS["fast-budget"].models,
);

const customTaskMix = migrateMedleyConfig({
  ...DEFAULT_CONFIG,
  provider: "cheaper-inference",
  cheaperInferenceTaskModels: {
    ...CHEAPER_INFERENCE_TIER_PRESETS["heavy-frontier"].models,
    comparison: "qwen3-coder-next",
  },
  automaticCheaperInferenceModel: "gpt-6.1-sol",
});
assert.equal(customTaskMix.cheaperInferenceTierPreset, "custom");
assert.equal(
  customTaskMix.cheaperInferenceTaskModels?.comparison,
  "qwen3-coder-next",
);
assert.equal(
  detectCheaperInferenceTier(
    CHEAPER_INFERENCE_TIER_PRESETS["heavy-frontier"].models,
  ),
  "heavy-frontier",
);

// The chosen opening song is kept when valid and cleared otherwise.
assert.equal(migrateMedleyConfig({ ...DEFAULT_CONFIG, openingTrackId: " track7 " }).openingTrackId, "track7");
assert.equal(migrateMedleyConfig({ ...DEFAULT_CONFIG, openingTrackId: 42 as any }).openingTrackId, null);
assert.equal(migrateMedleyConfig({ ...DEFAULT_CONFIG }).openingTrackId, null);

console.log("configMigration tests passed");
