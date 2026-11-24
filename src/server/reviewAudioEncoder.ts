import { execFile } from "node:child_process";

/**
 * Builds the small, in-memory "listening copy" that is sent to the AI audio
 * reviewer. Finished candidates are often 18-26 MB, which grows by about a
 * third when base64-encoded and would not fit in a single audio request.
 * Gemini only hears a 16 kbps mono version of any audio it receives, so a
 * 64 kbps mono copy loses nothing the reviewer can use.
 *
 * Safety: the registered candidate/preview is only read, never rewritten or
 * deleted, and the copy is piped back in memory, so no new file is created.
 */
export const REVIEW_AUDIO_BITRATE = "64k";
export const REVIEW_AUDIO_SAMPLE_RATE = 24_000;
// Base64 adds ~33%. 14,000,000 bytes becomes ~18.7 MB, safely under the
// 20 MB single-request limit Google documents for inline audio.
export const REVIEW_AUDIO_MAX_BYTES = 14_000_000;

export class ReviewAudioEncodeError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ReviewAudioEncodeError";
  }
}

export function encodeAudioForReview(
  filePath: string,
  ffmpegPath: string,
  options: { timeoutMs?: number; maxBytes?: number } = {},
): Promise<Buffer> {
  const maxBytes = options.maxBytes ?? REVIEW_AUDIO_MAX_BYTES;
  return new Promise((resolve, reject) => {
    execFile(
      ffmpegPath,
      [
        "-nostdin",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        filePath,
        "-vn",
        "-ac",
        "1",
        "-ar",
        String(REVIEW_AUDIO_SAMPLE_RATE),
        "-c:a",
        "libmp3lame",
        "-b:a",
        REVIEW_AUDIO_BITRATE,
        "-f",
        "mp3",
        "pipe:1",
      ],
      {
        encoding: "buffer",
        maxBuffer: 64 * 1024 * 1024,
        timeout: options.timeoutMs ?? 120_000,
        windowsHide: true,
      },
      (error, stdout) => {
        if (error) {
          reject(
            new ReviewAudioEncodeError(
              "The listening copy for AI review could not be created. The draft was kept for your own review.",
              { cause: error },
            ),
          );
          return;
        }
        const bytes = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout);
        if (bytes.length === 0) {
          reject(
            new ReviewAudioEncodeError(
              "The listening copy for AI review came out empty. The draft was kept for your own review.",
            ),
          );
          return;
        }
        if (bytes.length > maxBytes) {
          reject(
            new ReviewAudioEncodeError(
              `This audio is too long for AI listening review (the listening copy would be ${(bytes.length / 1_000_000).toFixed(1)} MB; the limit is ${(maxBytes / 1_000_000).toFixed(1)} MB). The draft was kept for your own review.`,
            ),
          );
          return;
        }
        resolve(bytes);
      },
    );
  });
}
