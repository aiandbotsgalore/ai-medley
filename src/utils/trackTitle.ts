/**
 * Utilities for formatting and resolving human-friendly track titles and
 * translating internal transition/style tokens into plain English.
 */

export function getCleanTitle(name: string): string {
  if (!name) return "Unknown Track";
  const withoutExt = name.replace(/\.[a-zA-Z0-9]+$/, "");
  const recoveredMatch = withoutExt.match(/^Recovered\s+([0-9a-f]{8})-[0-9a-f-]+$/i);
  if (recoveredMatch) {
    return `Restored Track (${recoveredMatch[1]})`;
  }
  const uuidMatch = withoutExt.match(/^([0-9a-f]{8})-[0-9a-f]{4}-[0-9a-f-]+$/i);
  if (uuidMatch) {
    return `Audio Track (${uuidMatch[1]})`;
  }
  const spaced = withoutExt.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  const stripped = spaced
    .replace(/\((?:master(?:ed)?|final\s*mix|online\s*master|landr[^)]*)\)/gi, " ")
    .replace(/\[(?:master(?:ed)?|final\s*mix|online\s*master|landr[^\]]*)\]/gi, " ")
    .replace(/\b(?:LANDR|MASTERCHANNEL|MASTERED|ONLINE\s+MASTER|FINAL\s+MASTER)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  return stripped || spaced || name;
}

export interface TrackLookupItem {
  id?: string;
  fileId?: string;
  filename?: string;
  originalName?: string;
  localAnalysis?: unknown;
}

export function resolveTrackTitle(
  trackId: string,
  libraryFiles?: TrackLookupItem[]
): string {
  if (!trackId) return "Unknown Track";
  if (libraryFiles && libraryFiles.length > 0) {
    const match = libraryFiles.find(
      (f) =>
        f.id === trackId ||
        f.fileId === trackId ||
        f.filename === trackId ||
        f.originalName === trackId
    );
    if (match) {
      return getCleanTitle(match.originalName || match.filename || trackId);
    }
  }
  return getCleanTitle(trackId);
}

const TRANSITION_STYLE_LABELS: Record<string, string> = {
  smooth_blend: "Smooth blend",
  beat_aligned: "Beat-matched blend",
  harmonic_blend: "Key-matched blend",
  energy_ramp: "Energy build",
  dramatic_cut: "Hard cut",
  reset_moment: "Clean break",
  baton_pass: "Baton Pass (4-stem)",
  pivot_note: "Pivot Note portal",
  ghost_room: "Ghost Room morph",
  tape_brake: "Tape Brake warp",
};

export function humanizeTransitionStyle(style: string): string {
  return (
    TRANSITION_STYLE_LABELS[style] ??
    style.replaceAll("_", " ").replace(/^\w/, (c) => c.toUpperCase())
  );
}

export function humanizeInternalText(text: string): string {
  if (!text) return text;
  if (text.includes('"code": "invalid_value"') && text.includes("allowedStyles")) {
    const draftMatch = text.match(/Draft\s+(\d+)\s+could not be completed/i);
    const draftLabel = draftMatch ? `Draft ${draftMatch[1]}` : "The next draft";
    return `${draftLabel} stopped because the app updated mid-run. Click Generate Draft or Fix Transition below to try again, or export Draft 1 as Final.`;
  }
  return text
    .replace(/\bvalidated-transition-(\d+)\b/gi, "Transition $1")
    .replace(/\btransition-(\d+)\b/gi, "Transition $1");
}
