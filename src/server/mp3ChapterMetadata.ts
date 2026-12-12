/**
 * Pure FFmpeg `;FFMETADATA1` builder for MP3 song chapter markers and global ID3 tags.
 * Produces deterministic ffmetadata text compliant with FFmpeg's ffmetadata escaping spec.
 */

export type MedleyChapterSegment = {
  title: string;
  startSec: number;
  endSec: number;
};

export type Mp3ChapterMetadataInput = {
  title?: string;
  artist?: string;
  album?: string;
  comment?: string;
  segments: MedleyChapterSegment[];
};

/**
 * Escapes special characters per FFmpeg's ffmetadata format specification:
 * `\` -> `\\`, `=` -> `\=`, `;` -> `\;`, `#` -> `\#`, and newline -> `\` + newline.
 */
export function escapeFfmetadataValue(value: string): string {
  return String(value)
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\\/g, "\\\\")
    .replace(/=/g, "\\=")
    .replace(/;/g, "\\;")
    .replace(/#/g, "\\#")
    .replace(/\n/g, "\\\n");
}

/**
 * Builds valid FFmpeg `;FFMETADATA1` content with global ID3 metadata tags
 * (`title`, `artist`, `album`, `comment`) and `[CHAPTER]` blocks (`TIMEBASE=1/1000`).
 */
export function buildMp3ChapterMetadata(input: Mp3ChapterMetadataInput): string {
  const lines: string[] = [";FFMETADATA1"];

  const globalTags: Array<[string, string | undefined]> = [
    ["title", input.title],
    ["artist", input.artist],
    ["album", input.album],
    ["comment", input.comment],
  ];

  for (const [key, rawValue] of globalTags) {
    if (typeof rawValue !== "string") continue;
    const trimmed = rawValue.trim();
    if (!trimmed) continue;
    lines.push(`${key}=${escapeFfmetadataValue(trimmed)}`);
  }

  for (const segment of input.segments) {
    if (
      !Number.isFinite(segment.startSec) ||
      !Number.isFinite(segment.endSec)
    ) {
      continue;
    }
    const startMs = Math.max(0, Math.round(segment.startSec * 1000));
    const endMs = Math.max(startMs + 1, Math.round(segment.endSec * 1000));
    const chapterTitle =
      typeof segment.title === "string" && segment.title.trim()
        ? segment.title.trim()
        : "Untitled Track";

    lines.push(
      "",
      "[CHAPTER]",
      "TIMEBASE=1/1000",
      `START=${startMs}`,
      `END=${endMs}`,
      `title=${escapeFfmetadataValue(chapterTitle)}`,
    );
  }

  return `${lines.join("\n")}\n`;
}
