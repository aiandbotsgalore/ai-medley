import React, { useEffect, useRef, useState } from "react";
import { ListMusic, Sparkles, X } from "lucide-react";
import {
  HARDCODED_CHEAPER_INFERENCE_API_KEY,
  SERVER_MANAGED_API_KEY,
} from "../constants/provider";
import type { LibraryFile } from "./LibrarySidebar";
import type { MedleyPreferenceModel } from "../types/medleyPreferences";
import { getCleanTitle } from "../utils/trackTitle";

interface ConfigPanelProps {
  config: MedleyConfig;
  library?: LibraryFile[];
  selectedTrackIds?: string[];
  onUpdate: (c: MedleyConfig) => void;
  onClose: () => void;
}

export type ProviderId = "gemini" | "openrouter" | "cheaper-inference";
export type AudioAnalysisMode = "local" | "clips" | "ask" | "cloud";
export type ModelMode = "automatic" | "manual";
export type MedleyStyle = MedleyConfig["style"];
export type AutomaticStrategy = "all-selected" | "ai-best-mix";
export type AiBestMixTrackPriority = "must" | "prefer" | "optional";
export type CheaperInferenceTierPreset =
  | "best-overall"
  | "fast-budget"
  | "heavy-frontier"
  | "custom";

export interface CheaperInferenceTaskModels {
  arrangement: string;
  aiBestMix: string;
  comparison: string;
  qualityReview: string;
  manual: string;
}

export const CHEAPER_INFERENCE_TIER_PRESETS: Record<
  Exclude<CheaperInferenceTierPreset, "custom">,
  {
    id: Exclude<CheaperInferenceTierPreset, "custom">;
    label: string;
    badge: string;
    desc: string;
    models: CheaperInferenceTaskModels;
  }
> = {
  "best-overall": {
    id: "best-overall",
    label: "Balanced",
    badge: "Recommended",
    desc: "Best mix of arrangement reliability, musical taste, and speed",
    models: {
      arrangement: "gpt-5.4",
      aiBestMix: "claude-sonnet-5.5",
      comparison: "gpt-5.6-terra",
      qualityReview: "gemini-3.1-pro",
      manual: "gpt-5.4",
    },
  },
  "fast-budget": {
    id: "fast-budget",
    label: "Fast / Budget",
    badge: "Lower cost",
    desc: "Fastest responses and lowest API cost across tasks",
    models: {
      arrangement: "gpt-5.6-luna",
      aiBestMix: "deepseek-v4-pro-0813",
      comparison: "gpt-6-luna",
      qualityReview: "gemini-3.5-flash-lite",
      manual: "gpt-5.4-mini",
    },
  },
  "heavy-frontier": {
    id: "heavy-frontier",
    label: "Frontier",
    badge: "Max detail",
    desc: "Highest-capacity models for large libraries and complex transitions",
    models: {
      arrangement: "gpt-6.1-sol",
      aiBestMix: "claude-opus-5.5",
      comparison: "claude-sonnet-4.5",
      qualityReview: "gpt-5.4",
      manual: "gpt-6.1-sol",
    },
  },
};

export const CHEAPER_INFERENCE_TASK_DEFINITIONS: ReadonlyArray<{
  key: keyof CheaperInferenceTaskModels;
  label: string;
  desc: string;
}> = [
  {
    key: "arrangement",
    label: "1. Track ordering & transitions",
    desc: "Chooses track order and transition points for all selected songs",
  },
  {
    key: "aiBestMix",
    label: "2. Best-mix song picker",
    desc: "Selects the strongest matching subset when using AI Best Mix",
  },
  {
    key: "comparison",
    label: "3. Alternate draft builder",
    desc: "Creates distinct alternate versions for Draft 2 and Draft 3",
  },
  {
    key: "qualityReview",
    label: "4. Audio review (Gemini Decisions / OpenRouter)",
    desc: "Uses Gemini Decisions (gemini-decision-1) when GEMINI_API_KEY is set, with OpenRouter fallback",
  },
  {
    key: "manual",
    label: "5. Manual DJ mode",
    desc: "Interactive tool-assisted mixing in Manual mode",
  },
];

export function detectCheaperInferenceTier(
  taskModels: CheaperInferenceTaskModels,
): CheaperInferenceTierPreset {
  for (const preset of Object.values(CHEAPER_INFERENCE_TIER_PRESETS)) {
    if (
      preset.models.arrangement === taskModels.arrangement &&
      preset.models.aiBestMix === taskModels.aiBestMix &&
      preset.models.comparison === taskModels.comparison &&
      preset.models.qualityReview === taskModels.qualityReview &&
      preset.models.manual === taskModels.manual
    ) {
      return preset.id;
    }
  }
  return "custom";
}

export interface MedleyConfig {
  configVersion: 5;
  modelMode: ModelMode;
  automaticStrategy: AutomaticStrategy;
  /** Library track the medley must start with; null lets the app decide. */
  openingTrackId?: string | null;
  aiBestMixMinimumTracks: number;
  aiBestMixMaximumTracks: number;
  aiBestMixTrackPriorities: Record<string, AiBestMixTrackPriority>;
  provider: ProviderId;
  model: string;
  geminiApiKey: string;
  openrouterApiKey: string;
  cheaperInferenceApiKey?: string;
  // Automatic v4 routes AI arrangement requests through OpenRouter or CheaperInference.
  automaticOpenRouterFallbackModel?: string;
  automaticCheaperInferenceModel?: string;
  cheaperInferenceTierPreset?: CheaperInferenceTierPreset;
  cheaperInferenceTaskModels?: CheaperInferenceTaskModels;
  audioAnalysisMode: AudioAnalysisMode;
  style: "dj-set" | "smooth-transitions" | "mashup" | "acoustic" | "custom";
  temperature: number;
  targetDuration: number; // minutes
  crossfadeDuration: number; // seconds
  magicTransitions?: boolean;
  callbackFinale?: boolean;
  customInstructions: string;
  manualCapabilityMode: "contained" | "expert";
}

export const DEFAULT_CONFIG: MedleyConfig = {
  configVersion: 5,
  modelMode: "automatic",
  automaticStrategy: "all-selected",
  openingTrackId: null,
  aiBestMixMinimumTracks: 3,
  aiBestMixMaximumTracks: 10,
  aiBestMixTrackPriorities: {},
  provider: "openrouter",
  model: "google/gemini-3.1-pro-preview",
  geminiApiKey: "",
  openrouterApiKey: "",
  cheaperInferenceApiKey: HARDCODED_CHEAPER_INFERENCE_API_KEY,
  automaticOpenRouterFallbackModel: "google/gemini-3.1-pro-preview",
  automaticCheaperInferenceModel: "gpt-5.4",
  cheaperInferenceTierPreset: "best-overall",
  cheaperInferenceTaskModels: {
    ...CHEAPER_INFERENCE_TIER_PRESETS["best-overall"].models,
  },
  audioAnalysisMode: "local",
  style: "smooth-transitions",
  temperature: 0.1,
  targetDuration: 10,
  crossfadeDuration: 5,
  magicTransitions: true,
  callbackFinale: true,
  customInstructions: "",
  manualCapabilityMode: "contained",
};

const STYLES = [
  {
    id: "dj-set",
    label: "DJ Set",
    desc: "High-energy with beat matching and tempo sync",
  },
  {
    id: "smooth-transitions",
    label: "Smooth Transitions",
    desc: "Gradual crossfades with key-matched blending",
  },
  {
    id: "mashup",
    label: "Mashup",
    desc: "Fast energy cuts and high-tempo transitions",
  },
  {
    id: "acoustic",
    label: "Acoustic Mix",
    desc: "Natural-sounding flow for acoustic/live tracks",
  },
  { id: "custom", label: "Custom", desc: "Describe your own approach" },
] as const;

const PRIMARY_STYLES = STYLES.filter(
  (style) => style.id !== "acoustic" && style.id !== "custom",
);

export const GEMINI_MODELS = [
  {
    id: "gemini-3.1-pro-preview",
    label: "Gemini 3.1 Pro (Preview)",
    desc: "Best automatic arrangement and whole-mix audio review",
  },
  {
    id: "gemini-3.5-flash",
    label: "Gemini 3.5 Flash",
    desc: "Fast targeted audio-review follow-ups",
  },
  {
    id: "gemini-2.5-flash",
    label: "Gemini 2.5 Flash",
    desc: "Fast, cost-effective",
  },
  {
    id: "gemini-2.5-pro",
    label: "Gemini 2.5 Pro",
    desc: "Best quality, slower",
  },
];

export const OPENROUTER_MODELS = [
  {
    id: "google/gemini-3.1-pro-preview",
    label: "Gemini 3.1 Pro (via OpenRouter)",
    desc: "Automatic arrangement and whole-mix listening",
  },
  {
    id: "google/gemini-3.5-flash",
    label: "Gemini 3.5 Flash (via OpenRouter)",
    desc: "Fast targeted audio-review follow-ups",
  },
  // Recommended paid defaults
  {
    id: "google/gemini-2.5-pro",
    label: "Gemini 2.5 Pro",
    desc: "Recommended for arrangement planning and quality review",
  },
  {
    id: "google/gemini-2.5-flash",
    label: "Gemini 2.5 Flash",
    desc: "Recommended for fast routine work and retries",
  },
  // Automatic specialist team legacy options
  {
    id: "nvidia/nemotron-3-ultra-550b-a55b:free",
    label: "Nemotron 3 Ultra 550B (free)",
    desc: "Arrangement, music theory, and quality review specialist",
  },
  {
    id: "nex-agi/nex-n2-pro:free",
    label: "Nex-N2-Pro (free)",
    desc: "Tool execution, correction, and production specialist",
  },
  // Free high-capability models (recommended for testing)
  {
    id: "nousresearch/hermes-3-llama-3.1-405b:free",
    label: "Hermes 3 405B (free)",
    desc: "Massive 405B — strong reasoning & instruction following",
  },
  {
    id: "qwen/qwen3-coder:free",
    label: "Qwen3 Coder 480B (free)",
    desc: "Very large Qwen — excellent structured output & logic",
  },
  {
    id: "deepseek/deepseek-v4-flash:free",
    label: "DeepSeek V4 Flash (free)",
    desc: "High benchmark performance, 1M context",
  },
  {
    id: "nvidia/nemotron-3-super-120b-a12b:free",
    label: "Nemotron 3 Super 120B (free)",
    desc: "NVIDIA model with massive 1M context",
  },
  {
    id: "meta-llama/llama-3.3-70b-instruct:free",
    label: "Llama 3.3 70B (free)",
    desc: "Efficient 70B that often outperforms larger models",
  },

  // Agentic / Experimental models
  {
    id: "openrouter/owl-alpha",
    label: "Owl Alpha",
    desc: "High-performance model built for agentic workloads & tool use. Strong at complex workflows. (Prompts & completions may be logged by provider to improve the model)",
  },

  // Other paid / higher quality options
  {
    id: "openai/gpt-4o-mini",
    label: "GPT-4o Mini",
    desc: "Low-cost OpenRouter option",
  },
  {
    id: "openai/gpt-4o",
    label: "GPT-4o",
    desc: "General-purpose multimodal model",
  },
] as const;

export const CHEAPER_INFERENCE_MODELS = [
  {
    id: "gpt-5.4",
    label: "GPT-5.4 ($1.63/M in · 35% off)",
    desc: "#1 Best Overall for Arrangement & Manual DJ Loop",
  },
  {
    id: "claude-sonnet-5.5",
    label: "Claude Sonnet 5.5 ($1.33/M in · 34% off)",
    desc: "#1 Best Overall for AI Best Mix Pool Curation",
  },
  {
    id: "gpt-5.6-terra",
    label: "GPT-5.6 Terra ($0.82/M in · 59% off)",
    desc: "#1 Best Overall for Distinct Draft 2 & 3 Comparison Builder",
  },
  {
    id: "gemini-3.1-pro",
    label: "Gemini 3.1 Pro ($1.61/M in · 19% off)",
    desc: "#1 Best Overall for Draft Quality & Transition Review",
  },
  {
    id: "gpt-5.6-luna",
    label: "GPT-5.6 Luna ($0.08/M in · 60% off)",
    desc: "Best Fast/Budget for Arrangement (All Selected)",
  },
  {
    id: "deepseek-v4-pro-0813",
    label: "DeepSeek V4 Pro 0813 ($0.33/M in · 50% off)",
    desc: "Best Fast/Budget for AI Best Mix Pool Curation",
  },
  {
    id: "gpt-6-luna",
    label: "GPT-6 Luna ($0.065/M in · 35% off)",
    desc: "Best Fast/Budget for Distinct Draft 2 & 3 Comparison Builder",
  },
  {
    id: "gemini-3.5-flash-lite",
    label: "Gemini 3.5 Flash Lite ($0.20/M in · 35% off)",
    desc: "Best Fast/Budget for Draft Quality & Transition Review",
  },
  {
    id: "gpt-5.4-mini",
    label: "GPT-5.4 Mini ($0.49/M in · 35% off)",
    desc: "Best Fast/Budget for Manual Mode Multi-Turn DJ Loop",
  },
  {
    id: "gpt-6.1-sol",
    label: "GPT-6.1 Sol ($1.30/M in · 35% off)",
    desc: "Best Heavy-Duty/Frontier for Arrangement & Manual DJ Loop",
  },
  {
    id: "claude-opus-5.5",
    label: "Claude Opus 5.5 ($2.60/M in · 35% off)",
    desc: "Best Heavy-Duty/Frontier for AI Best Mix Pool Curation",
  },
  {
    id: "claude-sonnet-4.5",
    label: "Claude Sonnet 4.5 ($1.95/M in · 35% off)",
    desc: "Best Heavy-Duty/Frontier for Distinct Draft 2 & 3 Comparison Builder",
  },
  {
    id: "gpt-5-mini",
    label: "GPT-5 Mini ($0.16/M in · 35% off)",
    desc: "High-speed, low-cost structured output & tool calls",
  },
  {
    id: "claude-opus-4.6",
    label: "Claude Opus 4.6 ($3.25/M in · 35% off)",
    desc: "Deep musical arrangement & complex reasoning",
  },
  {
    id: "claude-sonnet-5",
    label: "Claude Sonnet 5 ($1.14/M in · 35% off)",
    desc: "Fast frontier reasoning & curation",
  },
  {
    id: "claude-opus-5",
    label: "Claude Opus 5 ($2.28/M in · 35% off)",
    desc: "Frontier literary & musical curation",
  },
  {
    id: "claude-fable-5",
    label: "Claude Fable 5 ($0.65/M in · 35% off)",
    desc: "Fast creative arrangement specialist",
  },
  {
    id: "deepseek-v4.1-flash",
    label: "DeepSeek V4.1 Flash ($0.14/M in · 50% off)",
    desc: "Ultra-low-cost, high-throughput reasoning",
  },
  {
    id: "gemini-3.8-flash",
    label: "Gemini 3.8 Flash ($0.33/M in · 35% off)",
    desc: "Fast multimodal & structured output",
  },
  {
    id: "gemini-2.5-flash",
    label: "Gemini 2.5 Flash ($0.195/M in · 35% off)",
    desc: "Reliable low-cost workhorse",
  },
  {
    id: "gpt-6-sol",
    label: "GPT-6 Sol ($0.98/M in · 35% off)",
    desc: "Next-generation frontier reasoning",
  },
  {
    id: "gpt-6-astra",
    label: "GPT-6 Astra ($1.63/M in · 35% off)",
    desc: "Next-generation high-throughput specialist",
  },
  {
    id: "gpt-5.6-sol",
    label: "GPT-5.6 Sol ($0.40/M in · 60% off)",
    desc: "Balanced creative & technical planning (60% off)",
  },
  {
    id: "glm-5.3",
    label: "GLM 5.3 ($0.36/M in · 50% off)",
    desc: "Strong structured output at 50% discount",
  },
  {
    id: "qwen3.8-max",
    label: "Qwen 3.8 Max ($0.78/M in · 35% off)",
    desc: "Large-scale reasoning & tool calling",
  },
  {
    id: "qwen3-coder-next",
    label: "Qwen3 Coder Next ($0.07/M in · 42% off)",
    desc: "Ultra-fast structured JSON & tool execution",
  },
  {
    id: "grok-4.6",
    label: "Grok 4.6 ($1.95/M in · 35% off)",
    desc: "High-capability frontier reasoning",
  },
  {
    id: "kimi-k3",
    label: "Kimi K3 ($0.45/M in · 36% off)",
    desc: "Long-context planning & synthesis",
  },
] as const;

export function getDefaultModelForProvider(provider: ProviderId) {
  if (provider === "gemini") return GEMINI_MODELS[0].id;
  if (provider === "cheaper-inference") return CHEAPER_INFERENCE_MODELS[0].id;
  return "google/gemini-3.1-pro-preview";
}

const ANALYSIS_MODES = [
  { id: "local", label: "Local Only", desc: "Never upload audio for analysis" },
  {
    id: "clips",
    label: "Smart Clips",
    desc: "Upload only short local excerpts",
  },
  { id: "ask", label: "Ask First", desc: "Confirm before full audio upload" },
  { id: "cloud", label: "Full Audio", desc: "Allow full provider analysis" },
] as const;

export default function ConfigPanel({
  config,
  library = [],
  selectedTrackIds = [],
  onUpdate,
  onClose,
}: ConfigPanelProps) {
  const [local, setLocal] = useState(config);
  const [keySaveState, setKeySaveState] = useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");
  const [keySaveError, setKeySaveError] = useState("");
  const [preflightState, setPreflightState] = useState<
    "idle" | "checking" | "available" | "error"
  >("idle");
  const [preflightMessage, setPreflightMessage] = useState("");
  const [decisionsPreflightState, setDecisionsPreflightState] = useState<
    "idle" | "checking" | "available" | "error"
  >("idle");
  const [decisionsPreflightMessage, setDecisionsPreflightMessage] = useState("");
  const [liveCiModels, setLiveCiModels] = useState<
    Array<{ id: string; label: string }>
  >([]);
  const [ciCatalogState, setCiCatalogState] = useState<
    "idle" | "loading" | "loaded" | "error"
  >("idle");
  const [tasteStatus, setTasteStatus] = useState<{
    model: MedleyPreferenceModel;
    totalEventCount: number;
    resetCount: number;
  } | null>(null);
  const [tasteState, setTasteState] = useState<
    "loading" | "ready" | "resetting" | "error"
  >("loading");
  const [tasteMessage, setTasteMessage] = useState("");
  const overlayRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const siblings = overlayRef.current?.parentElement
      ? Array.from(overlayRef.current.parentElement.children).filter(
          (element): element is HTMLElement =>
            element instanceof HTMLElement && element !== overlayRef.current,
        )
      : [];
    const siblingStates = siblings.map((element) => ({
      element,
      inert: element.hasAttribute("inert"),
      ariaHidden: element.getAttribute("aria-hidden"),
    }));
    for (const element of siblings) {
      element.setAttribute("inert", "");
      element.setAttribute("aria-hidden", "true");
    }
    closeButtonRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key === "Tab" && dialogRef.current) {
        const candidates = dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
        );
        const focusable: HTMLElement[] = [];
        candidates.forEach((element) => {
          if (element.offsetParent !== null) focusable.push(element);
        });
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (!first || !last) return;
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      for (const { element, inert, ariaHidden } of siblingStates) {
        if (!inert) element.removeAttribute("inert");
        if (ariaHidden === null) element.removeAttribute("aria-hidden");
        else element.setAttribute("aria-hidden", ariaHidden);
      }
      previouslyFocused?.focus();
    };
  }, [onClose]);

  useEffect(() => {
    let active = true;
    void fetch("/api/preferences")
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new Error(data.error || "Could not read learned taste");
        }
        if (active) {
          setTasteStatus(data);
          setTasteState("ready");
        }
      })
      .catch((error: any) => {
        if (active) {
          setTasteState("error");
          setTasteMessage(error.message || "Could not read learned taste");
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const update = (partial: Partial<MedleyConfig>) => {
    const next = { ...local, ...partial };
    setLocal(next);
  };
  const saveChanges = async () => {
    let nextConfig = { ...local };
    const typedCiKey = (local.cheaperInferenceApiKey ?? "").trim();
    if (typedCiKey && typedCiKey !== SERVER_MANAGED_API_KEY) {
      try {
        const response = await fetch("/api/config/cheaper-inference-key", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ apiKey: typedCiKey }),
        });
        if (response.ok) {
          nextConfig = {
            ...nextConfig,
            cheaperInferenceApiKey: SERVER_MANAGED_API_KEY,
          };
        }
      } catch {}
    }
    const typedOrKey = local.openrouterApiKey.trim();
    if (typedOrKey && typedOrKey !== SERVER_MANAGED_API_KEY) {
      try {
        const response = await fetch("/api/config/openrouter-key", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ apiKey: typedOrKey }),
        });
        if (response.ok) {
          nextConfig = {
            ...nextConfig,
            openrouterApiKey: SERVER_MANAGED_API_KEY,
          };
        }
      } catch {}
    }
    try {
      await fetch("/api/config/ui", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...nextConfig,
          geminiApiKey: "",
          openrouterApiKey: "",
          cheaperInferenceApiKey: "",
        }),
      });
    } catch {}
    onUpdate(nextConfig);
    onClose();
  };
  const selectedTracks = library.filter((track) => selectedTrackIds.includes(track.id));

  const activeCloudProvider: ProviderId =
    local.modelMode === "automatic"
      ? local.provider === "cheaper-inference"
        ? "cheaper-inference"
        : "openrouter"
      : local.provider;

  const mergedCheaperInferenceModels = [
    ...CHEAPER_INFERENCE_MODELS,
    ...liveCiModels.filter(
      (liveModel) =>
        !CHEAPER_INFERENCE_MODELS.some((preset) => preset.id === liveModel.id),
    ),
  ];

  const currentCheaperInferenceTaskModels: CheaperInferenceTaskModels = {
    ...CHEAPER_INFERENCE_TIER_PRESETS["best-overall"].models,
    ...(local.cheaperInferenceTaskModels ?? {}),
  };
  const currentCheaperInferenceTier: CheaperInferenceTierPreset =
    local.cheaperInferenceTierPreset ??
    detectCheaperInferenceTier(currentCheaperInferenceTaskModels);

  const applyCheaperInferenceTierPreset = (
    presetId: Exclude<CheaperInferenceTierPreset, "custom">,
  ) => {
    const preset = CHEAPER_INFERENCE_TIER_PRESETS[presetId];
    const nextTaskModels = { ...preset.models };
    update({
      cheaperInferenceTierPreset: presetId,
      cheaperInferenceTaskModels: nextTaskModels,
      automaticCheaperInferenceModel: nextTaskModels.arrangement,
      model:
        local.modelMode === "manual"
          ? nextTaskModels.manual
          : nextTaskModels.arrangement,
    });
  };

  const updateCheaperInferenceTaskModel = (
    taskKey: keyof CheaperInferenceTaskModels,
    rawModelId: string,
  ) => {
    const nextTaskModels: CheaperInferenceTaskModels = {
      ...currentCheaperInferenceTaskModels,
      [taskKey]: rawModelId,
    };
    const detectedTier = detectCheaperInferenceTier(nextTaskModels);
    const nextPartial: Partial<MedleyConfig> = {
      cheaperInferenceTaskModels: nextTaskModels,
      cheaperInferenceTierPreset: detectedTier,
    };
    if (taskKey === "arrangement") {
      nextPartial.automaticCheaperInferenceModel = rawModelId;
      if (local.modelMode === "automatic") {
        nextPartial.model = rawModelId;
      }
    }
    if (taskKey === "manual" && local.modelMode === "manual") {
      nextPartial.model = rawModelId;
    }
    update(nextPartial);
  };

  const loadLiveCheaperInferenceModels = async () => {
    setCiCatalogState("loading");
    try {
      const typedKey = (local.cheaperInferenceApiKey ?? "").trim();
      const headers: Record<string, string> = {};
      if (typedKey && typedKey !== SERVER_MANAGED_API_KEY) {
        headers["x-cheaper-inference-key"] = typedKey;
      }
      const response = await fetch("/api/provider/cheaper-inference/models", {
        headers,
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || "Could not load CheaperInference models");
      }
      const rawList = Array.isArray(data.models)
        ? data.models
        : Array.isArray(data.data)
          ? data.data
          : [];
      const models = rawList
        .map((entry: any) =>
          typeof entry === "string"
            ? entry.trim()
            : typeof entry?.id === "string"
              ? entry.id.trim()
              : "",
        )
        .filter(Boolean)
        .map((id: string) => ({ id, label: `${id} (Live Catalog)` }));
      setLiveCiModels(models);
      setCiCatalogState("loaded");
    } catch {
      setCiCatalogState("error");
    }
  };

  const saveOpenRouterKey = async () => {
    const apiKey = local.openrouterApiKey.trim();
    if (!apiKey || apiKey === SERVER_MANAGED_API_KEY) return;
    setKeySaveState("saving");
    setKeySaveError("");
    try {
      const response = await fetch("/api/config/openrouter-key", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not save API key");
      const credentialConfig: MedleyConfig = {
        ...local,
        openrouterApiKey: SERVER_MANAGED_API_KEY,
      };
      fetch("/api/config/ui", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...credentialConfig,
          geminiApiKey: "",
          openrouterApiKey: "",
          cheaperInferenceApiKey: "",
        }),
      }).catch(() => {});
      onUpdate(credentialConfig);
      setLocal((current) => ({
        ...current,
        openrouterApiKey: SERVER_MANAGED_API_KEY,
      }));
      setKeySaveState("saved");
    } catch (error: any) {
      setKeySaveError(error.message || "Could not save API key");
      setKeySaveState("error");
    }
  };

  const saveCheaperInferenceKey = async () => {
    const apiKey = (local.cheaperInferenceApiKey ?? "").trim();
    if (!apiKey || apiKey === SERVER_MANAGED_API_KEY) return;
    setKeySaveState("saving");
    setKeySaveError("");
    try {
      const response = await fetch("/api/config/cheaper-inference-key", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not save API key");
      const credentialConfig: MedleyConfig = {
        ...local,
        provider: "cheaper-inference",
        cheaperInferenceApiKey: SERVER_MANAGED_API_KEY,
      };
      fetch("/api/config/ui", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...credentialConfig,
          geminiApiKey: "",
          openrouterApiKey: "",
          cheaperInferenceApiKey: "",
        }),
      }).catch(() => {});
      onUpdate(credentialConfig);
      setLocal((current) => ({
        ...current,
        provider: "cheaper-inference",
        cheaperInferenceApiKey: SERVER_MANAGED_API_KEY,
      }));
      setKeySaveState("saved");
    } catch (error: any) {
      setKeySaveError(error.message || "Could not save API key");
      setKeySaveState("error");
    }
  };

  const testOpenRouterConnection = async () => {
    setPreflightState("checking");
    setPreflightMessage("");
    try {
      const response = await fetch("/api/provider/openrouter/preflight", {
        method: "POST",
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Connection check failed");
      setPreflightState("available");
      setPreflightMessage(`Connected to ${data.model} in ${data.latencyMs} ms.`);
    } catch (error: any) {
      setPreflightState("error");
      setPreflightMessage(error.message || "Connection check failed");
    }
  };

  const testCheaperInferenceConnection = async () => {
    setPreflightState("checking");
    setPreflightMessage("");
    try {
      const response = await fetch("/api/provider/cheaper-inference/preflight", {
        method: "POST",
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Connection check failed");
      setPreflightState("available");
      const countSuffix =
        typeof data.availableModelCount === "number"
          ? ` (${data.availableModelCount} models available)`
          : "";
      setPreflightMessage(
        `Connected to ${data.model} in ${data.latencyMs} ms${countSuffix}.`,
      );
      void loadLiveCheaperInferenceModels();
    } catch (error: any) {
      setPreflightState("error");
      setPreflightMessage(error.message || "Connection check failed");
    }
  };

  const testGeminiDecisionsConnection = async () => {
    setDecisionsPreflightState("checking");
    setDecisionsPreflightMessage("");
    try {
      const response = await fetch("/api/provider/gemini-decisions/preflight", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || "Gemini Decisions check failed");
      }
      setDecisionsPreflightState("available");
      setDecisionsPreflightMessage(
        `Ready: ${data.model} responded in ${data.latencyMs} ms (${data.outputTokens ?? 0} output tokens).`,
      );
    } catch (error: any) {
      setDecisionsPreflightState("error");
      setDecisionsPreflightMessage(
        error.message || "Gemini Decisions check failed",
      );
    }
  };

  const resetTasteLearning = async () => {
    if (
      !window.confirm(
        "Reset learned taste for future medleys? Earlier feedback will remain preserved as inactive history.",
      )
    ) return;
    setTasteState("resetting");
    setTasteMessage("");
    try {
      const response = await fetch("/api/preferences/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmation: "RESET_TASTE_LEARNING" }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || "Could not reset learned taste");
      }
      setTasteStatus((current) => ({
        model: data.model,
        totalEventCount:
          data.totalEventCount ?? (current?.totalEventCount ?? 0) + 1,
        resetCount: (current?.resetCount ?? 0) + 1,
      }));
      setTasteState("ready");
      setTasteMessage(data.message || "Learned taste was reset.");
    } catch (error: any) {
      setTasteState("error");
      setTasteMessage(error.message || "Could not reset learned taste");
    }
  };

  return (
    <div
      ref={overlayRef}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="configuration-title"
        className="bg-[var(--surface-panel)] border border-white/12 rounded-2xl w-full max-w-2xl mx-3 shadow-2xl max-h-[calc(100dvh-1rem)] flex flex-col overflow-hidden"
      >
        <div className="flex items-center justify-between px-4 sm:px-6 py-3 border-b border-white/10 shrink-0 bg-[#131313]">
          <div>
            <h2 id="configuration-title" className="text-lg font-semibold text-[var(--text-primary)]">
              Mix settings
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Changes are applied only when you choose Save changes.
            </p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Cancel settings changes"
            className="w-11 h-11 flex items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-white/[0.04] hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar px-4 sm:px-6 py-5">

        {local.modelMode === "manual" ? (
          <div className="mb-5 border border-amber-400/25 bg-amber-400/5 rounded-lg p-3">
            <div className="text-sm font-semibold text-amber-100">
              Manual Model mode
            </div>
            <p className="mt-1 text-xs leading-5 text-[var(--text-secondary)]">
              You choose the provider and model. Optional cloud audio analysis
              follows the permission below.
            </p>
            <button
              type="button"
              onClick={() =>
                update({
                  modelMode: "automatic",
                  provider:
                    local.provider === "cheaper-inference"
                      ? "cheaper-inference"
                      : "openrouter",
                  model:
                    local.provider === "cheaper-inference"
                      ? local.automaticCheaperInferenceModel ||
                        getDefaultModelForProvider("cheaper-inference")
                      : "google/gemini-3.1-pro-preview",
                  audioAnalysisMode: "local",
                  manualCapabilityMode: "contained",
                })
              }
              className="mt-3 min-h-11 rounded-lg border border-[var(--signal-verified)]/35 bg-[var(--signal-verified)]/5 px-3 text-xs font-semibold text-[var(--signal-verified)] hover:border-[var(--signal-verified)]/70 hover:text-white"
            >
              Use recommended Automatic mode
            </button>
          </div>
        ) : (
          <div className="mb-5 border border-[var(--signal-verified)]/20 bg-[var(--signal-verified)]/[0.04] rounded-lg p-3">
            <div className="text-sm font-semibold text-[var(--text-primary)]">
              Automatic Specialist Team
            </div>
            <p className="mt-1 text-xs leading-5 text-[var(--text-secondary)]">
              Audio analysis and rendering stay local.{" "}
              {activeCloudProvider === "cheaper-inference"
                ? "CheaperInference"
                : "OpenRouter"}{" "}
              plans track transitions, while{" "}
              {local.geminiApiKey === SERVER_MANAGED_API_KEY
                ? "Gemini Decisions (gemini-decision-1)"
                : "OpenRouter"}{" "}
              listens to rendered drafts and transition clips.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={testGeminiDecisionsConnection}
                disabled={decisionsPreflightState === "checking"}
                className="min-h-11 rounded-lg border border-[var(--signal-verified)]/35 bg-[var(--signal-verified)]/5 px-3 text-xs font-semibold text-[var(--signal-verified)] hover:border-[var(--signal-verified)]/70 hover:text-white disabled:opacity-50"
              >
                {decisionsPreflightState === "checking"
                  ? "Checking Gemini Decisions…"
                  : "Test Gemini Decisions"}
              </button>
              <button
                type="button"
                onClick={() => update({ modelMode: "manual" })}
                className="min-h-11 rounded-lg border border-white/15 px-3 text-xs font-semibold text-[var(--text-secondary)] hover:border-white/30 hover:text-white"
              >
                Switch to Manual Model mode
              </button>
            </div>
            {decisionsPreflightMessage && (
              <p
                role="status"
                aria-live="polite"
                className={`mt-2 text-xs ${decisionsPreflightState === "error" ? "text-red-300" : "text-emerald-300"}`}
              >
                {decisionsPreflightMessage}
              </p>
            )}
          </div>
        )}

        {local.modelMode === "automatic" && (
          <section className="mb-5" aria-labelledby="automatic-workflow-heading">
            <div id="automatic-workflow-heading" className="mb-2 text-xs font-semibold text-[var(--text-secondary)]">
              Track selection mode
            </div>
            <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Track selection mode">
              <button
                type="button"
                role="radio"
                aria-checked={local.automaticStrategy === "all-selected"}
                onClick={() => update({ automaticStrategy: "all-selected" })}
                className={`min-h-[104px] rounded-xl border p-4 text-left transition ${local.automaticStrategy === "all-selected" ? "border-[var(--signal-verified)]/70 bg-[var(--signal-verified)]/[0.07] text-white" : "border-white/10 bg-[var(--surface-base)] text-[var(--text-secondary)] hover:border-white/25"}`}
              >
                <ListMusic className="h-5 w-5 text-[var(--signal-verified)]" />
                <span className="mt-2.5 block text-sm font-semibold">Use all selected tracks</span>
                <span className="mt-1 block text-xs leading-5 text-[var(--text-muted)]">Includes every checked song in the medley and finds the best order.</span>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={local.automaticStrategy === "ai-best-mix"}
                onClick={() => update({ automaticStrategy: "ai-best-mix" })}
                className={`relative min-h-[104px] overflow-hidden rounded-xl border p-4 text-left transition ${local.automaticStrategy === "ai-best-mix" ? "border-[var(--signal-creative)]/75 bg-[var(--signal-creative)]/[0.08] text-white" : "border-white/10 bg-[var(--surface-base)] text-[var(--text-secondary)] hover:border-white/25"}`}
              >
                <span aria-hidden="true" className="absolute right-0 top-0 h-14 w-24 bg-[radial-gradient(circle_at_top_right,rgba(247,185,85,0.2),transparent_65%)]" />
                <Sparkles className="h-5 w-5 text-[var(--signal-creative)]" />
                <span className="mt-2.5 block text-sm font-semibold">AI Best Mix</span>
                <span className="mt-1 block text-xs leading-5 text-[var(--text-muted)]">Picks the strongest subset from your selected tracks and builds up to 3 distinct drafts.</span>
              </button>
            </div>

            {selectedTracks.length > 1 && (
              <label className="mt-3 block text-xs text-[var(--text-secondary)]">
                Opening track
                <select
                  aria-label="Song to start the medley with"
                  value={
                    selectedTracks.some((track) => track.id === local.openingTrackId)
                      ? (local.openingTrackId as string)
                      : ""
                  }
                  onChange={(event) => update({ openingTrackId: event.target.value || null })}
                  className="mt-1 min-h-11 w-full rounded-lg border border-white/15 bg-[var(--surface-base)] px-3 text-sm text-[var(--text-primary)] focus:border-white/40 focus:outline-none"
                >
                  <option value="">Let the app decide (recommended)</option>
                  {selectedTracks.map((track) => (
                    <option key={track.id} value={track.id}>{getCleanTitle(track.originalName)}</option>
                  ))}
                </select>
                <span className="mt-1 block text-[11px] leading-4 text-[var(--text-muted)]">
                  Optional: lock which song opens the medley.
                </span>
              </label>
            )}

            {local.automaticStrategy === "ai-best-mix" && (
              <div className="mt-3 rounded-xl border border-[var(--signal-creative)]/20 bg-[var(--signal-creative)]/[0.035] p-4">
                <p className="text-xs leading-5 text-[var(--text-secondary)]">
                  Set how many songs to include and mark any tracks you want prioritized.
                </p>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <label className="text-xs text-[var(--text-secondary)]">
                    Minimum tracks
                    <input
                      type="number"
                      min={2}
                      max={Math.max(2, selectedTracks.length)}
                      value={local.aiBestMixMinimumTracks}
                      onChange={(event) => update({ aiBestMixMinimumTracks: Math.max(2, Number(event.target.value) || 2) })}
                      className="mt-1 min-h-11 w-full rounded-lg border border-white/15 bg-black/30 px-3 text-sm text-white focus:border-[var(--signal-creative)]/70 focus:outline-none"
                    />
                  </label>
                  <label className="text-xs text-[var(--text-secondary)]">
                    Maximum tracks
                    <input
                      type="number"
                      min={2}
                      max={Math.max(2, selectedTracks.length)}
                      value={local.aiBestMixMaximumTracks}
                      onChange={(event) => update({ aiBestMixMaximumTracks: Math.max(2, Number(event.target.value) || 2) })}
                      className="mt-1 min-h-11 w-full rounded-lg border border-white/15 bg-black/30 px-3 text-sm text-white focus:border-[var(--signal-creative)]/70 focus:outline-none"
                    />
                  </label>
                </div>
                {selectedTracks.length > 0 && (
                  <div className="mt-4 space-y-2" aria-label="AI Best Mix track priorities">
                    {selectedTracks.map((track) => (
                      <label key={track.id} className="grid min-h-11 grid-cols-[1fr_116px] items-center gap-3 rounded-lg border border-white/[0.07] bg-black/20 px-3">
                        <span className="truncate text-xs text-[var(--text-secondary)]" title={track.originalName}>{getCleanTitle(track.originalName)}</span>
                        <select
                          aria-label={`${track.originalName} priority`}
                          value={local.aiBestMixTrackPriorities[track.id] ?? "optional"}
                          onChange={(event) => update({
                            aiBestMixTrackPriorities: {
                              ...local.aiBestMixTrackPriorities,
                              [track.id]: event.target.value as AiBestMixTrackPriority,
                            },
                          })}
                          className="min-h-11 rounded-md border border-white/15 bg-[var(--surface-base)] px-2 text-xs text-[var(--text-primary)] focus:border-[var(--signal-creative)]/70 focus:outline-none"
                        >
                          <option value="must">Must include</option>
                          <option value="prefer">Prefer</option>
                          <option value="optional">Optional</option>
                        </select>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {local.modelMode === "manual" && (
          <div className="mb-5 border border-[#222] bg-[#0A0A0A] rounded-lg p-3">
            <div className="text-[10px] uppercase tracking-widest text-[#777] font-semibold mb-2">
              Model provider
            </div>
            <div className="grid grid-cols-3 gap-2" role="group" aria-label="Model provider">
              {(["gemini", "openrouter", "cheaper-inference"] as const).map((provider) => (
                <button
                  key={provider}
                  type="button"
                  aria-pressed={local.provider === provider}
                  onClick={() =>
                    update({
                      provider,
                      model:
                        provider === "cheaper-inference"
                          ? currentCheaperInferenceTaskModels.manual ||
                            getDefaultModelForProvider("cheaper-inference")
                          : getDefaultModelForProvider(provider),
                    })
                  }
                  className={`min-h-11 rounded-lg border px-3 text-left text-xs font-semibold transition-colors ${local.provider === provider ? "border-[var(--signal-creative)] bg-[var(--signal-creative)]/5 text-[var(--signal-creative)]" : "border-white/15 text-[var(--text-secondary)] hover:border-white/30"}`}
                >
                  {provider === "gemini"
                    ? "Google Gemini"
                    : provider === "cheaper-inference"
                      ? "CheaperInference"
                      : "OpenRouter"}
                </button>
              ))}
            </div>
            <div className="mt-3 flex items-center justify-between mb-1">
              <label htmlFor="config-model" className="block text-xs text-[var(--text-secondary)]">
                Model
              </label>
              {local.provider === "cheaper-inference" && (
                <button
                  type="button"
                  onClick={loadLiveCheaperInferenceModels}
                  disabled={ciCatalogState === "loading"}
                  className="text-[11px] text-[var(--signal-creative)] hover:underline disabled:opacity-50"
                >
                  {ciCatalogState === "loading"
                    ? "Loading catalog…"
                    : ciCatalogState === "loaded"
                      ? `Live catalog (${liveCiModels.length})`
                      : "Load live /v1/models catalog"}
                </button>
              )}
            </div>
            <select
              id="config-model"
              value={local.model}
              onChange={(event) => {
                if (local.provider === "cheaper-inference") {
                  updateCheaperInferenceTaskModel("manual", event.target.value);
                } else {
                  update({ model: event.target.value });
                }
              }}
              className="w-full min-h-11 bg-[var(--surface-base)] border border-white/20 rounded-lg px-3 text-sm text-[var(--text-primary)] focus:border-[var(--signal-creative)]/60 focus:outline-none"
            >
              {(local.provider === "gemini"
                ? GEMINI_MODELS
                : local.provider === "cheaper-inference"
                  ? mergedCheaperInferenceModels
                  : OPENROUTER_MODELS
              ).map((model) => (
                <option key={model.id} value={model.id}>{model.label}</option>
              ))}
            </select>
            {local.provider === "cheaper-inference" && (
              <div className="mt-2">
                <label htmlFor="config-custom-ci-model" className="block text-[11px] text-[var(--text-muted)] mb-1">
                  Or enter any CheaperInference model ID (e.g., deepseek-v3.2, gpt-5.4, claude-opus-4-6)
                </label>
                <input
                  id="config-custom-ci-model"
                  type="text"
                  value={local.model}
                  onChange={(event) =>
                    updateCheaperInferenceTaskModel("manual", event.target.value)
                  }
                  placeholder="gpt-5.4"
                  className="w-full min-h-11 bg-[var(--surface-base)] border border-white/15 rounded-lg px-3 text-xs text-[var(--text-primary)] focus:border-[var(--signal-creative)]/60 focus:outline-none"
                />
              </div>
            )}
          </div>
        )}

        <div className="mb-5">
          <label htmlFor="config-api-key" className="block text-[11px] uppercase tracking-widest text-[#999] mb-2 font-semibold">
            {activeCloudProvider === "cheaper-inference"
              ? "CheaperInference API Key"
              : activeCloudProvider === "openrouter"
                ? "OpenRouter API Key"
                : "Gemini API Key"}
          </label>
          <input
            id="config-api-key"
            type="password"
            value={
              activeCloudProvider === "cheaper-inference"
                ? local.cheaperInferenceApiKey === SERVER_MANAGED_API_KEY
                  ? ""
                  : local.cheaperInferenceApiKey ?? ""
                : activeCloudProvider === "openrouter"
                  ? local.openrouterApiKey === SERVER_MANAGED_API_KEY
                    ? ""
                    : local.openrouterApiKey
                  : local.geminiApiKey === SERVER_MANAGED_API_KEY
                    ? ""
                    : local.geminiApiKey
            }
            onChange={(e) =>
              update(
                activeCloudProvider === "cheaper-inference"
                  ? { cheaperInferenceApiKey: e.target.value }
                  : activeCloudProvider === "openrouter"
                    ? { openrouterApiKey: e.target.value }
                    : { geminiApiKey: e.target.value },
              )
            }
            placeholder={
              activeCloudProvider === "cheaper-inference"
                ? "ci_live_..."
                : activeCloudProvider === "openrouter"
                  ? "sk-or-v1-..."
                  : "AIza..."
            }
            className="w-full min-h-11 bg-[var(--surface-base)] border border-white/20 rounded-lg px-3 py-2.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--signal-creative)]/60 focus:outline-none"
          />
          <div className="mt-1.5 text-xs text-[var(--text-muted)]">
            {(activeCloudProvider === "cheaper-inference"
              ? local.cheaperInferenceApiKey
              : activeCloudProvider === "openrouter"
                ? local.openrouterApiKey
                : local.geminiApiKey) === SERVER_MANAGED_API_KEY
              ? "A key is saved on this computer. Paste a new one above only if you want to replace it."
              : "Paste your API key and save it on this computer, or leave unsaved for this run only."}
          </div>
          {(activeCloudProvider === "openrouter" ||
            activeCloudProvider === "cheaper-inference") && (
            <>
            <div className="mt-2 flex items-center gap-3">
              <button
                type="button"
                onClick={
                  activeCloudProvider === "cheaper-inference"
                    ? saveCheaperInferenceKey
                    : saveOpenRouterKey
                }
                disabled={
                  keySaveState === "saving" ||
                  (activeCloudProvider === "cheaper-inference"
                    ? !local.cheaperInferenceApiKey ||
                      local.cheaperInferenceApiKey === SERVER_MANAGED_API_KEY
                    : !local.openrouterApiKey ||
                      local.openrouterApiKey === SERVER_MANAGED_API_KEY)
                }
                className="min-h-11 px-3 rounded-lg border border-[var(--signal-creative)]/35 bg-[var(--signal-creative)]/5 text-xs font-semibold text-[var(--signal-creative)] hover:text-white hover:border-[var(--signal-creative)]/70 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                {keySaveState === "saving" ? "Saving…" : "Save on this computer"}
              </button>
              <button
                type="button"
                onClick={
                  activeCloudProvider === "cheaper-inference"
                    ? testCheaperInferenceConnection
                    : testOpenRouterConnection
                }
                disabled={
                  preflightState === "checking" ||
                  (activeCloudProvider === "cheaper-inference"
                    ? local.cheaperInferenceApiKey !== SERVER_MANAGED_API_KEY
                    : local.openrouterApiKey !== SERVER_MANAGED_API_KEY)
                }
                className="min-h-11 px-3 rounded-lg border border-[var(--signal-verified)]/35 bg-[var(--signal-verified)]/5 text-xs font-semibold text-[var(--signal-verified)] hover:text-white hover:border-[var(--signal-verified)]/70 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                {preflightState === "checking" ? "Checking…" : "Test connection"}
              </button>
              <span
                role="status"
                aria-live="polite"
                className={`text-xs ${keySaveState === "error" || preflightState === "error" ? "text-red-300" : "text-emerald-300"}`}
              >
                {keySaveState === "saved"
                  ? "Saved server-side for future sessions."
                  : keySaveError || preflightMessage}
              </span>
            </div>
            {(activeCloudProvider === "cheaper-inference"
              ? local.cheaperInferenceApiKey !== SERVER_MANAGED_API_KEY
              : local.openrouterApiKey !== SERVER_MANAGED_API_KEY) && (
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                Save the key on this computer before running the server-managed connection check.
              </p>
            )}
            </>
          )}
        </div>

        {(local.modelMode === "automatic" || activeCloudProvider === "cheaper-inference") && (
          <div className="mb-5 border border-white/10 bg-[#0A0A0A] rounded-xl p-4">
            <div className="text-sm font-semibold text-[var(--text-primary)]">
              {local.modelMode === "automatic"
                ? "AI Arrangement Service"
                : "CheaperInference Model Presets"}
            </div>
            <p className="mt-1 text-xs leading-5 text-[var(--text-secondary)]">
              Audio analysis and rendering always run locally on your machine.{" "}
              {activeCloudProvider === "cheaper-inference" ? "CheaperInference" : "OpenRouter"}{" "}
              plans track transitions.
            </p>
            {local.modelMode === "automatic" && (
              <div className="mt-3 grid grid-cols-2 gap-2" role="group" aria-label="Automatic cloud gateway">
                <button
                  type="button"
                  aria-pressed={activeCloudProvider === "openrouter"}
                  onClick={() =>
                    update({
                      provider: "openrouter",
                      model:
                        local.automaticOpenRouterFallbackModel ||
                        getDefaultModelForProvider("openrouter"),
                    })
                  }
                  className={`min-h-11 rounded-lg border px-3 text-left text-xs font-semibold transition-colors ${activeCloudProvider === "openrouter" ? "border-[var(--signal-creative)] bg-[var(--signal-creative)]/5 text-[var(--signal-creative)]" : "border-white/15 text-[var(--text-secondary)] hover:border-white/30"}`}
                >
                  OpenRouter
                </button>
                <button
                  type="button"
                  aria-pressed={activeCloudProvider === "cheaper-inference"}
                  onClick={() =>
                    update({
                      provider: "cheaper-inference",
                      model:
                        currentCheaperInferenceTaskModels.arrangement ||
                        local.automaticCheaperInferenceModel ||
                        getDefaultModelForProvider("cheaper-inference"),
                    })
                  }
                  className={`min-h-11 rounded-lg border px-3 text-left text-xs font-semibold transition-colors ${activeCloudProvider === "cheaper-inference" ? "border-[var(--signal-creative)] bg-[var(--signal-creative)]/5 text-[var(--signal-creative)]" : "border-white/15 text-[var(--text-secondary)] hover:border-white/30"}`}
                >
                  CheaperInference
                </button>
              </div>
            )}
            {activeCloudProvider === "cheaper-inference" ? (
              <div className="mt-4 space-y-3">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span className="text-xs font-semibold text-[var(--text-primary)]">
                      Quality & Speed Preset
                    </span>
                    {currentCheaperInferenceTier === "custom" && (
                      <span className="rounded-full border border-amber-400/40 bg-amber-400/10 px-2.5 py-0.5 text-[10px] font-semibold text-amber-200">
                        Custom routing
                      </span>
                    )}
                  </div>
                  <div
                    className="grid grid-cols-1 sm:grid-cols-3 gap-2"
                    role="group"
                    aria-label="CheaperInference tier presets"
                  >
                    {(
                      Object.values(CHEAPER_INFERENCE_TIER_PRESETS) as Array<
                        (typeof CHEAPER_INFERENCE_TIER_PRESETS)[Exclude<
                          CheaperInferenceTierPreset,
                          "custom"
                        >]
                      >
                    ).map((preset) => {
                      const isSelected = currentCheaperInferenceTier === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => applyCheaperInferenceTierPreset(preset.id)}
                          className={`min-h-11 rounded-xl border p-3 text-left transition-all flex flex-col justify-between ${
                            isSelected
                              ? "border-[var(--signal-creative)] bg-[var(--signal-creative)]/10 text-white"
                              : "border-white/12 bg-[var(--surface-base)] text-[var(--text-secondary)] hover:border-white/30"
                          }`}
                        >
                          <div>
                            <div className="flex items-center justify-between gap-1.5">
                              <span
                                className={`text-xs font-bold ${
                                  isSelected
                                    ? "text-[var(--signal-creative)]"
                                    : "text-[var(--text-primary)]"
                                }`}
                              >
                                {preset.label}
                              </span>
                            </div>
                            <span className="mt-1 inline-block rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]">
                              {preset.badge}
                            </span>
                            <p className="mt-1.5 text-[10px] leading-4 text-[var(--text-muted)]">
                              {preset.desc}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <details className="rounded-xl border border-white/10 bg-black/25 p-3">
                  <summary className="flex min-h-10 cursor-pointer items-center justify-between text-xs font-semibold text-[var(--text-secondary)] hover:text-white">
                    <span>Advanced: Customize models per task</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        void loadLiveCheaperInferenceModels();
                      }}
                      disabled={ciCatalogState === "loading"}
                      className="compact-control text-[11px] font-medium text-[var(--signal-creative)] hover:underline disabled:opacity-50"
                    >
                      {ciCatalogState === "loading"
                        ? "Loading list…"
                        : ciCatalogState === "loaded"
                          ? `Live list (${liveCiModels.length})`
                          : "Refresh live model list"}
                    </button>
                  </summary>
                  <div className="mt-3 space-y-2.5">
                    {CHEAPER_INFERENCE_TASK_DEFINITIONS.filter(
                      (task) => task.key !== "qualityReview",
                    ).map((task) => {
                      const selectedTaskModel =
                        currentCheaperInferenceTaskModels[task.key];
                      const hasMatchingOption = mergedCheaperInferenceModels.some(
                        (item) => item.id === selectedTaskModel,
                      );
                      const selectId =
                        task.key === "arrangement"
                          ? "automatic-cheaper-inference-model"
                          : `ci-task-select-${task.key}`;
                      const inputId = `ci-task-input-${task.key}`;
                      return (
                        <div
                          key={task.key}
                          className="rounded-lg border border-white/[0.08] bg-[var(--surface-base)] p-2.5"
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 mb-2">
                            <label
                              htmlFor={selectId}
                              className="text-xs font-semibold text-[var(--text-primary)]"
                            >
                              {task.label}
                            </label>
                            <span className="text-[10px] text-[var(--text-muted)]">
                              {task.desc}
                            </span>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-[1.4fr_1fr] gap-2">
                            <select
                              id={selectId}
                              value={selectedTaskModel}
                              onChange={(event) =>
                                updateCheaperInferenceTaskModel(
                                  task.key,
                                  event.target.value,
                                )
                              }
                              className="w-full min-h-11 bg-black/40 border border-white/15 rounded-lg px-2.5 text-xs text-[var(--text-primary)] focus:border-[var(--signal-creative)]/60 focus:outline-none"
                            >
                              {!hasMatchingOption && selectedTaskModel && (
                                <option value={selectedTaskModel}>
                                  {selectedTaskModel} (Custom)
                                </option>
                              )}
                              {mergedCheaperInferenceModels.map((model) => (
                                <option key={model.id} value={model.id}>
                                  {model.label}
                                </option>
                              ))}
                            </select>
                            <input
                              id={inputId}
                              type="text"
                              aria-label={`${task.label} custom model ID`}
                              value={selectedTaskModel}
                              onChange={(event) =>
                                updateCheaperInferenceTaskModel(
                                  task.key,
                                  event.target.value,
                                )
                              }
                              placeholder="Custom model ID..."
                              className="w-full min-h-11 bg-black/40 border border-white/15 rounded-lg px-2.5 text-xs font-mono text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--signal-creative)]/60 focus:outline-none"
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </details>
              </div>
            ) : (
              <>
                <label htmlFor="automatic-openrouter-fallback-model" className="block mt-3 text-xs text-[var(--text-secondary)] mb-1">
                  OpenRouter model
                </label>
                <select
                  id="automatic-openrouter-fallback-model"
                  value={local.automaticOpenRouterFallbackModel ?? getDefaultModelForProvider("openrouter")}
                  onChange={(event) => update({ automaticOpenRouterFallbackModel: event.target.value })}
                  className="w-full min-h-11 bg-[var(--surface-base)] border border-white/20 rounded-lg px-3 text-sm text-[var(--text-primary)] focus:border-[var(--signal-creative)]/60 focus:outline-none"
                >
                  {OPENROUTER_MODELS.map((model) => (
                    <option key={model.id} value={model.id}>{model.label}</option>
                  ))}
                </select>
              </>
            )}
          </div>
        )}

        {/* Style Presets (all 5 together) */}
        <div className="mb-5">
          <div className="block text-xs text-[var(--text-secondary)] mb-2 font-semibold">
            Medley Style
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2" role="group" aria-label="Medley style">
            {STYLES.map((s) => (
              <button
                key={s.id}
                type="button"
                aria-pressed={local.style === s.id}
                onClick={() => update({ style: s.id as any })}
                className={`w-full min-h-11 p-3 rounded-lg border text-left transition-all flex items-start gap-2 ${local.style === s.id ? "border-[var(--signal-creative)] bg-[var(--signal-creative)]/5" : "border-white/10 bg-[var(--surface-base)] hover:border-white/25"}`}
              >
                <div
                  aria-hidden="true"
                  className={`mt-1 w-2 h-2 shrink-0 rounded-full ${local.style === s.id ? "bg-[var(--signal-creative)]" : "bg-white/20"}`}
                />
                <div>
                  <div
                    className={`text-xs font-bold ${local.style === s.id ? "text-[var(--signal-creative)]" : "text-[var(--text-secondary)]"}`}
                  >
                    {s.label}
                  </div>
                  <div className="text-[10px] text-[var(--text-muted)]">{s.desc}</div>
                </div>
              </button>
            ))}
          </div>

          {local.style === "custom" && (
            <div className="mt-3">
              <label htmlFor="config-custom-instructions" className="block text-xs text-[var(--text-secondary)] mb-1.5 font-semibold">
                Custom Style Instructions
              </label>
              <textarea
                id="config-custom-instructions"
                value={local.customInstructions}
                onChange={(e) => update({ customInstructions: e.target.value })}
                rows={3}
                placeholder="e.g., Start with an upbeat track, build energy toward the middle, end mellow..."
                className="w-full bg-[var(--surface-base)] border border-white/15 rounded-lg p-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--signal-creative)]/60 focus:outline-none resize-none"
              />
            </div>
          )}
        </div>

        {/* Sliders */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-5">
          <div>
            <label htmlFor="config-target-duration" className="block text-[11px] uppercase tracking-widest text-[#999] mb-2 font-semibold">
              Target Duration
            </label>
            <div className="flex items-center gap-2">
              <input
                id="config-target-duration"
                aria-valuetext={`${local.targetDuration} minutes`}
                type="range"
                min="3"
                max="30"
                value={local.targetDuration}
                onChange={(e) =>
                  update({ targetDuration: parseInt(e.target.value) })
                }
                className="flex-1 accent-[var(--signal-creative)]"
              />
              <span className="text-xs font-mono text-[var(--signal-creative)] w-8 text-right">
                {local.targetDuration}m
              </span>
            </div>
          </div>
          <div>
            <label htmlFor="config-crossfade-duration" className="block text-[11px] uppercase tracking-widest text-[#999] mb-2 font-semibold">
              Crossfade
            </label>
            <div className="flex items-center gap-2">
              <input
                id="config-crossfade-duration"
                aria-valuetext={`${local.crossfadeDuration} seconds`}
                type="range"
                min="1"
                max="15"
                value={local.crossfadeDuration}
                onChange={(e) =>
                  update({ crossfadeDuration: parseInt(e.target.value) })
                }
                className="flex-1 accent-[var(--signal-creative)]"
              />
              <span className="text-xs font-mono text-[var(--signal-creative)] w-8 text-right">
                {local.crossfadeDuration}s
              </span>
            </div>
          </div>
        </div>

        {/* Studio Magic Transitions & Callback Finale */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="flex items-start gap-2.5 rounded-xl border border-white/10 bg-white/[0.02] p-3 cursor-pointer hover:border-[var(--signal-creative)]/40 transition">
            <input
              type="checkbox"
              checked={local.magicTransitions !== false}
              onChange={(e) => update({ magicTransitions: e.target.checked })}
              className="mt-0.5 accent-[var(--signal-creative)]"
            />
            <span className="text-xs">
              <span className="block font-semibold text-white">
                Studio Magic Transitions
              </span>
              <span className="text-[11px] text-[var(--text-muted)]">
                Auto-applies Baton Pass (Demucs 4-stem), Pivot Note, Ghost Room, and Tape Brake where they fit best.
              </span>
            </span>
          </label>
          <label className="flex items-start gap-2.5 rounded-xl border border-white/10 bg-white/[0.02] p-3 cursor-pointer hover:border-[var(--signal-creative)]/40 transition">
            <input
              type="checkbox"
              checked={local.callbackFinale !== false}
              onChange={(e) => update({ callbackFinale: e.target.checked })}
              className="mt-0.5 accent-[var(--signal-creative)]"
            />
            <span className="text-xs">
              <span className="block font-semibold text-white">
                Callback Finale
              </span>
              <span className="text-[11px] text-[var(--text-muted)]">
                Weaves an isolated Demucs vocal/lead hook from your opening song back into the closing finale.
              </span>
            </span>
          </label>
        </div>

        {local.modelMode === "manual" && (
          <details
            className="mb-5 border border-[#222] bg-[#0A0A0A] rounded-lg p-3"
            open={local.audioAnalysisMode !== "local"}
          >
            <summary className="flex min-h-11 cursor-pointer items-center text-xs font-semibold text-[var(--text-secondary)]">
              Audio analysis permissions (Manual mode)
            </summary>
            <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2" role="group" aria-label="Audio analysis mode">
              {ANALYSIS_MODES.map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  aria-pressed={local.audioAnalysisMode === mode.id}
                  onClick={() => update({ audioAnalysisMode: mode.id })}
                  className={`min-h-11 p-3 rounded-lg border text-left transition-all ${local.audioAnalysisMode === mode.id ? "border-[var(--signal-creative)] bg-[var(--signal-creative)]/5" : "border-white/15 hover:border-white/30"}`}
                >
                  <div className="text-[10px] font-bold text-[#CCC]">{mode.label}</div>
                  <div className="text-[10px] text-[var(--text-muted)] mt-0.5 leading-snug">{mode.desc}</div>
                </button>
              ))}
            </div>
          </details>
        )}

        <section
          className="mb-2 rounded-lg border border-[#52E7F2]/15 bg-[#081014] p-3"
          aria-labelledby="taste-learning-heading"
        >
          <div
            id="taste-learning-heading"
            className="text-[10px] font-semibold uppercase tracking-widest text-[#8BEAF2]"
          >
            Learned taste
          </div>
          <p className="mt-2 text-xs leading-5 text-[#A0AAAD]">
            Only your explicit “Use Draft as Final” and “Not My Taste” choices update your saved taste preferences.
          </p>
          {tasteState === "loading" ? (
            <p role="status" className="mt-3 text-[10px] text-[#768287]">
              Reading local taste model…
            </p>
          ) : tasteStatus ? (
            <>
              <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                <div className="rounded-md border border-white/10 bg-black/20 p-2">
                  <div className="text-sm font-semibold text-white">
                    {tasteStatus.model.activeEventCount}
                  </div>
                  <div className="mt-1 text-[10px] text-[var(--text-muted)]">Active choices</div>
                </div>
                <div className="rounded-md border border-white/10 bg-black/20 p-2">
                  <div className="text-sm font-semibold text-emerald-200">
                    {tasteStatus.model.selectedCount}
                  </div>
                  <div className="mt-1 text-[10px] text-[var(--text-muted)]">Selected</div>
                </div>
                <div className="rounded-md border border-white/10 bg-black/20 p-2">
                  <div className="text-sm font-semibold text-rose-200">
                    {tasteStatus.model.rejectedCount}
                  </div>
                  <div className="mt-1 text-[10px] text-[var(--text-muted)]">Rejected</div>
                </div>
              </div>
              {tasteStatus.model.explanations.length > 0 && (
                <ul className="mt-2.5 space-y-1 text-[11px] leading-5 text-[#9BA6A9]">
                  {tasteStatus.model.explanations.map((explanation) => (
                    <li key={explanation}>• {explanation}</li>
                  ))}
                </ul>
              )}
              <button
                type="button"
                onClick={resetTasteLearning}
                disabled={
                  tasteState === "resetting" ||
                  tasteStatus.model.activeEventCount === 0
                }
                className="mt-3 min-h-11 rounded-lg border border-rose-300/25 px-3 text-xs font-semibold text-rose-200 transition hover:bg-rose-300/[0.06] disabled:cursor-not-allowed disabled:opacity-40"
              >
                {tasteState === "resetting"
                  ? "Resetting…"
                  : "Reset learned taste"}
              </button>
            </>
          ) : null}
          {tasteMessage && (
            <p
              role="status"
              className={`mt-2 text-xs ${
                tasteState === "error" ? "text-red-300" : "text-emerald-300"
              }`}
            >
              {tasteMessage}
            </p>
          )}
        </section>

        </div>
        <div className="shrink-0 border-t border-white/10 bg-[#131313] px-4 sm:px-6 py-3">
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={onClose}
              className="min-h-11 rounded-lg border border-white/15 px-5 text-sm font-semibold text-[var(--text-secondary)] hover:border-white/30 hover:text-white"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={saveChanges}
              className="min-h-11 rounded-lg bg-[var(--signal-creative)] px-6 text-sm font-bold text-[#17100a] transition hover:brightness-110"
            >
              Save changes
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
