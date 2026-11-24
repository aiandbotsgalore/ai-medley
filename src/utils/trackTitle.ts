/**
 * Utilities for formatting and resolving human-friendly track titles from raw filenames or file objects.
 */

export function getCleanTitle(name: string): string {
  if (!name) return "Unknown Track";
  let cleaned = name.replace(/\.(mp3|wav|flac|aac|ogg|m4a)$/i, ""); // strip extension
  cleaned = cleaned.replace(/^Recovered\s+[0-9a-f-]{36}/i, "Mix Track");
  cleaned = cleaned.replace(/^[0-9a-f-]{36}/i, "Mix Track");
  cleaned = cleaned.replace(/[-_]+/g, " ");
  return cleaned.trim() || name;
}

export interface TrackLookupItem {
  id?: string;
  fileId?: string;
  filename?: string;
  originalName?: string;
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
