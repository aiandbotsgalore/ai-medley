import { z } from "zod";

export const MEDLEY_PREFERENCE_MODEL_VERSION = "medley-taste-v1" as const;
export const MAX_ACTIVE_PREFERENCE_EVENTS = 500;

export const MEDLEY_PREFERENCE_TAGS = [
  "transition_smoothness",
  "energy_arc",
  "song_order",
  "section_choices",
  "opening",
  "finale",
  "originality",
  "vocal_separation",
  "pacing",
] as const;

export type MedleyPreferenceTag = (typeof MEDLEY_PREFERENCE_TAGS)[number];

export const MEDLEY_PREFERENCE_TAG_LABELS: Record<
  MedleyPreferenceTag,
  string
> = {
  transition_smoothness: "Transition smoothness",
  energy_arc: "Energy journey",
  song_order: "Song order",
  section_choices: "Chosen song sections",
  opening: "Opening",
  finale: "Ending",
  originality: "Originality",
  vocal_separation: "Vocal separation",
  pacing: "Pacing",
};

export const MedleyPreferenceTagSchema = z.enum(MEDLEY_PREFERENCE_TAGS);

const PreferenceTransitionFactSchema = z.strictObject({
  fromTrackId: z.string().trim().min(1).max(200),
  fromSectionId: z.string().trim().min(1).max(200),
  toTrackId: z.string().trim().min(1).max(200),
  toSectionId: z.string().trim().min(1).max(200),
  style: z.string().trim().min(1).max(100),
  durationSec: z.number().positive().max(30),
  beatAligned: z.boolean(),
});

export const MedleyPreferenceCandidateFactsSchema = z.strictObject({
  orderedTrackIds: z
    .array(z.string().trim().min(1).max(200))
    .min(2)
    .max(25),
  transitions: z.array(PreferenceTransitionFactSchema).min(1).max(24),
});

export const MedleyPreferenceFeedbackEventSchema = z.strictObject({
  schemaVersion: z.literal(1),
  modelVersion: z.literal(MEDLEY_PREFERENCE_MODEL_VERSION),
  kind: z.literal("candidate_feedback"),
  eventId: z.string().regex(/^[a-f0-9]{64}$/),
  sessionId: z.string().trim().min(3).max(80),
  candidateId: z.string().trim().min(1).max(200),
  decision: z.enum(["selected", "rejected"]),
  tags: z.array(MedleyPreferenceTagSchema).max(MEDLEY_PREFERENCE_TAGS.length),
  facts: MedleyPreferenceCandidateFactsSchema,
  humanReviewAt: z.string().datetime(),
  recordedAt: z.string().datetime(),
});

export const MedleyPreferenceResetEventSchema = z.strictObject({
  schemaVersion: z.literal(1),
  modelVersion: z.literal(MEDLEY_PREFERENCE_MODEL_VERSION),
  kind: z.literal("reset"),
  eventId: z.string().regex(/^[a-f0-9]{64}$/),
  reason: z.literal("explicit_user_reset"),
  recordedAt: z.string().datetime(),
});

export const MedleyPreferenceEventSchema = z.discriminatedUnion("kind", [
  MedleyPreferenceFeedbackEventSchema,
  MedleyPreferenceResetEventSchema,
]);

export const MedleyPreferenceEventLogSchema = z
  .array(MedleyPreferenceEventSchema)
  .max(10_000);

export type MedleyPreferenceFeedbackEvent = z.infer<
  typeof MedleyPreferenceFeedbackEventSchema
>;
export type MedleyPreferenceResetEvent = z.infer<
  typeof MedleyPreferenceResetEventSchema
>;
export type MedleyPreferenceEvent = z.infer<
  typeof MedleyPreferenceEventSchema
>;
export type MedleyPreferenceCandidateFacts = z.infer<
  typeof MedleyPreferenceCandidateFactsSchema
>;

export type MedleyPreferenceModel = {
  schemaVersion: 1;
  modelVersion: typeof MEDLEY_PREFERENCE_MODEL_VERSION;
  activeSince: string | null;
  lastResetAt: string | null;
  activeEventCount: number;
  selectedCount: number;
  rejectedCount: number;
  ignoredSupersededCount: number;
  transitionStyleWeights: Record<string, number>;
  adjacencyWeights: Record<string, number>;
  sectionPairWeights: Record<string, number>;
  tagWeights: Partial<Record<MedleyPreferenceTag, number>>;
  explanations: string[];
};

type WeightedSignal = { sum: number; count: number };

const clamp = (value: number, minimum: number, maximum: number) =>
  Math.min(maximum, Math.max(minimum, value));

function round(value: number, digits = 4) {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

function addSignal(
  signals: Map<string, WeightedSignal>,
  key: string,
  value: number,
) {
  const current = signals.get(key) ?? { sum: 0, count: 0 };
  signals.set(key, {
    sum: current.sum + value,
    count: current.count + 1,
  });
}

function normalizeSignals(signals: Map<string, WeightedSignal>) {
  return Object.fromEntries(
    [...signals.entries()]
      .map(([key, signal]) => [
        key,
        round(clamp(signal.sum / (signal.count + 2), -1, 1)),
      ] as const)
      .filter(([, value]) => value !== 0),
  );
}

function readableStyle(style: string) {
  return style.replaceAll("_", " ");
}

function describeWeight(
  label: string,
  value: number,
  selectedWord = "favor",
) {
  return value > 0
    ? `Your explicit choices currently ${selectedWord} ${label}.`
    : `Your explicit rejections currently reduce the influence of ${label}.`;
}

export function compileMedleyPreferenceModel(
  input: ReadonlyArray<MedleyPreferenceEvent>,
): MedleyPreferenceModel {
  const events = MedleyPreferenceEventLogSchema.parse(input);
  let lastResetIndex = -1;
  for (let index = events.length - 1; index >= 0; index--) {
    if (events[index].kind === "reset") {
      lastResetIndex = index;
      break;
    }
  }
  const lastReset =
    lastResetIndex >= 0 && events[lastResetIndex].kind === "reset"
      ? events[lastResetIndex]
      : null;
  const activeFeedback = events
    .slice(lastResetIndex + 1)
    .filter(
      (event): event is MedleyPreferenceFeedbackEvent =>
        event.kind === "candidate_feedback",
    );

  // A person may reject a draft and later choose it. Preserve both events in
  // the log, but let the latest explicit decision for that draft influence the
  // model so one candidate cannot be counted twice in opposite directions.
  const latestByCandidate = new Map<string, MedleyPreferenceFeedbackEvent>();
  for (const event of activeFeedback) {
    latestByCandidate.set(`${event.sessionId}\u0000${event.candidateId}`, event);
  }
  const effective = [...latestByCandidate.values()].slice(
    -MAX_ACTIVE_PREFERENCE_EVENTS,
  );
  const styleSignals = new Map<string, WeightedSignal>();
  const adjacencySignals = new Map<string, WeightedSignal>();
  const sectionPairSignals = new Map<string, WeightedSignal>();
  const tagSignals = new Map<string, WeightedSignal>();
  for (const event of effective) {
    const direction = event.decision === "selected" ? 1 : -1;
    const broadPlanSignal =
      event.decision === "selected" || event.tags.length === 0;
    const styleSignal =
      broadPlanSignal ||
      event.tags.includes("transition_smoothness") ||
      event.tags.includes("vocal_separation");
    const orderSignal =
      broadPlanSignal ||
      event.tags.includes("song_order") ||
      event.tags.includes("energy_arc") ||
      event.tags.includes("originality") ||
      event.tags.includes("pacing");
    const sectionSignal =
      broadPlanSignal || event.tags.includes("section_choices");
    for (const transition of event.facts.transitions) {
      if (styleSignal) {
        addSignal(styleSignals, transition.style, direction);
      }
      if (orderSignal) {
        addSignal(
          adjacencySignals,
          `${transition.fromTrackId}\u0000${transition.toTrackId}`,
          direction,
        );
      }
      if (sectionSignal) {
        addSignal(
          sectionPairSignals,
          `${transition.fromSectionId}\u0000${transition.toSectionId}`,
          direction,
        );
      }
    }
    for (const tag of event.tags) addSignal(tagSignals, tag, direction);
  }

  const transitionStyleWeights = normalizeSignals(styleSignals);
  const adjacencyWeights = normalizeSignals(adjacencySignals);
  const sectionPairWeights = normalizeSignals(sectionPairSignals);
  const tagWeights = normalizeSignals(tagSignals) as Partial<
    Record<MedleyPreferenceTag, number>
  >;
  const explanations = [
    ...Object.entries(transitionStyleWeights)
      .sort((left, right) => Math.abs(right[1]) - Math.abs(left[1]))
      .slice(0, 2)
      .map(([style, value]) =>
        describeWeight(`${readableStyle(style)} handoffs`, value),
      ),
    ...Object.entries(tagWeights)
      .sort((left, right) => Math.abs(right[1]) - Math.abs(left[1]))
      .slice(0, 3)
      .map(([tag, value]) =>
        describeWeight(
          MEDLEY_PREFERENCE_TAG_LABELS[tag as MedleyPreferenceTag].toLowerCase(),
          value,
        ),
      ),
  ].slice(0, 5);

  return {
    schemaVersion: 1,
    modelVersion: MEDLEY_PREFERENCE_MODEL_VERSION,
    activeSince: effective[0]?.recordedAt ?? null,
    lastResetAt: lastReset?.recordedAt ?? null,
    activeEventCount: effective.length,
    selectedCount: effective.filter((event) => event.decision === "selected")
      .length,
    rejectedCount: effective.filter((event) => event.decision === "rejected")
      .length,
    ignoredSupersededCount:
      activeFeedback.length - latestByCandidate.size +
      Math.max(0, latestByCandidate.size - MAX_ACTIVE_PREFERENCE_EVENTS),
    transitionStyleWeights,
    adjacencyWeights,
    sectionPairWeights,
    tagWeights,
    explanations:
      explanations.length > 0
        ? explanations
        : [
            "No active taste feedback is influencing arrangements yet. Playback and AI recommendations are never treated as approval.",
          ],
  };
}

export function formatTasteProfileForPrompt(
  model: MedleyPreferenceModel | undefined | null,
): string {
  if (!model || model.activeEventCount === 0) {
    return "No learned user preferences recorded yet. Follow standard musical coherence and smooth flow.";
  }

  const preferences: string[] = [];
  const rejections: string[] = [];

  for (const [style, weight] of Object.entries(model.transitionStyleWeights)) {
    if (weight > 0.15) {
      preferences.push(`${readableStyle(style)} transitions`);
    } else if (weight < -0.15) {
      rejections.push(`${readableStyle(style)} transitions`);
    }
  }

  for (const [tag, weight] of Object.entries(model.tagWeights)) {
    const label =
      MEDLEY_PREFERENCE_TAG_LABELS[tag as MedleyPreferenceTag] || tag;
    if ((weight ?? 0) > 0.15) {
      preferences.push(label.toLowerCase());
    } else if ((weight ?? 0) < -0.15) {
      rejections.push(label.toLowerCase());
    }
  }

  const parts: string[] = [];
  if (preferences.length) {
    parts.push(`User explicitly favors: ${preferences.join(", ")}.`);
  }
  if (rejections.length) {
    parts.push(`User explicitly penalizes: ${rejections.join(", ")}.`);
  }
  if (!parts.length && model.explanations?.length) {
    return model.explanations.join(" ");
  }

  return parts.join(" ") || "Maintain balanced, smooth musical transitions.";
}

const OBJECTIVE_TAGS: Record<string, MedleyPreferenceTag[]> = {
  balanced_journey: ["pacing", "song_order", "section_choices"],
  smooth_journey: ["transition_smoothness", "vocal_separation", "pacing"],
  dynamic_arc: ["energy_arc", "opening", "finale", "pacing"],
  tasteful_contrast: ["originality", "song_order", "section_choices"],
};

export function scoreLearnedJourneyPreference(
  model: MedleyPreferenceModel | undefined,
  input: {
    objective: string;
    orderedTrackIds: string[];
    transitions: ReadonlyArray<{
      style?: string;
      transitionType?: string;
      fromSectionId?: string;
      toSectionId?: string;
    }>;
  },
) {
  if (!model || model.activeEventCount === 0) {
    return { score: 0.5, signal: 0, reasons: [] as string[] };
  }
  const signals: Array<{ value: number; reason: string }> = [];
  input.transitions.forEach((transition, index) => {
    const style = transition.style ?? transition.transitionType;
    if (style) {
      const value = model.transitionStyleWeights[style];
      if (value) {
        signals.push({
          value,
          reason: `${readableStyle(style)} transition preference`,
        });
      }
    }
    const fromTrackId = input.orderedTrackIds[index];
    const toTrackId = input.orderedTrackIds[index + 1];
    const adjacency = model.adjacencyWeights[
      `${fromTrackId}\u0000${toTrackId}`
    ];
    if (adjacency) {
      signals.push({ value: adjacency, reason: "previously rated song pairing" });
    }
    if (transition.fromSectionId && transition.toSectionId) {
      const sectionPair = model.sectionPairWeights[
        `${transition.fromSectionId}\u0000${transition.toSectionId}`
      ];
      if (sectionPair) {
        signals.push({
          value: sectionPair,
          reason: "previously rated section pairing",
        });
      }
    }
  });
  for (const tag of OBJECTIVE_TAGS[input.objective] ?? []) {
    const value = model.tagWeights[tag];
    if (value) {
      signals.push({
        value,
        reason: MEDLEY_PREFERENCE_TAG_LABELS[tag].toLowerCase(),
      });
    }
  }
  if (!signals.length) {
    return { score: 0.5, signal: 0, reasons: [] as string[] };
  }
  const signal = clamp(
    signals.reduce((sum, item) => sum + item.value, 0) / signals.length,
    -1,
    1,
  );
  return {
    score: round(0.5 + signal * 0.5),
    signal: round(signal),
    reasons: signals
      .sort((left, right) => Math.abs(right.value) - Math.abs(left.value))
      .slice(0, 3)
      .map((item) => item.reason),
  };
}
