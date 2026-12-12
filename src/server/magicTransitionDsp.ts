import crypto from "node:crypto";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export const MAGIC_TRANSITION_STYLES = [
  "baton_pass",
  "pivot_note",
  "ghost_room",
  "tape_brake",
] as const;

export type MagicTransitionStyle = (typeof MAGIC_TRANSITION_STYLES)[number];

export function isMagicTransitionStyle(
  style: string | undefined | null,
): style is MagicTransitionStyle {
  return (
    typeof style === "string" &&
    (MAGIC_TRANSITION_STYLES as readonly string[]).includes(style)
  );
}

export type MagicSeamBridgeResult = {
  mode: MagicTransitionStyle;
  bridgePath: string;
  durationSec: number;
  preConsumeSec: number;
  postConsumeSec: number;
  detail: string;
  cached: boolean;
};

export type CallbackFinaleResult = {
  finaleWavPath: string;
  durationSec: number;
  windowStartSec: number;
  windowDurationSec: number;
  detail: string;
  cached: boolean;
};

const MAGIC_DSP_SCHEMA_VERSION = "magic-dsp-v1";

function getMagicScriptPath(): string {
  return path.resolve(process.cwd(), "scripts", "magic_transition_dsp.py");
}

function stableFileKey(parts: unknown[]): string {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify([MAGIC_DSP_SCHEMA_VERSION, ...parts]))
    .digest("hex")
    .slice(0, 20);
}

function runPythonWorker(
  args: string[],
  timeoutMs: number,
): Promise<{
  ok: boolean;
  mode: string;
  outputPath: string;
  durationSec: number;
  preConsumeSec: number;
  postConsumeSec: number;
  detail: string;
}> {
  const scriptPath = getMagicScriptPath();
  if (!fs.existsSync(scriptPath)) {
    throw new Error(`Magic transition DSP script not found at ${scriptPath}`);
  }
  const pythonBin =
    process.env.AI_MEDLEY_PYTHON?.trim() ||
    (process.platform === "win32" ? "python" : "python3");
  return new Promise((resolve, reject) => {
    execFile(
      pythonBin,
      [scriptPath, ...args],
      {
        cwd: process.cwd(),
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
      },
      (err, stdout, stderr) => {
        if (err) {
          const msg = String(stderr || err.message || "Python magic DSP failed").trim();
          reject(new Error(msg.slice(0, 500)));
          return;
        }
        try {
          const lines = String(stdout || "")
            .trim()
            .split(/\r?\n/)
            .filter(Boolean);
          const lastLine = lines[lines.length - 1] || "{}";
          const parsed = JSON.parse(lastLine);
          if (!parsed?.ok) {
            reject(new Error(String(parsed?.error || "Magic DSP returned ok=false")));
            return;
          }
          resolve(parsed);
        } catch (parseError: any) {
          reject(
            new Error(
              `Invalid JSON from magic_transition_dsp.py: ${parseError?.message || parseError}`,
            ),
          );
        }
      },
    );
  });
}

/**
 * Renders (or returns hash-cached) a verified 48 kHz stereo WAV bridge for a
 * magic seam transition (`baton_pass`, `pivot_note`, `ghost_room`, `tape_brake`).
 * Both `apply_musical_transition` (preview) and `finalize_medley` (full medley)
 * call this exact function with the same resolved parameters, guaranteeing
 * 100% bit-for-bit preview/final parity without re-running Demucs.
 */
export async function renderMagicSeamBridge(input: {
  mode: MagicTransitionStyle;
  fromPath: string;
  toPath: string;
  fromExitSec: number;
  toEntrySec: number;
  durationSec: number;
  fromGainDb: number;
  toGainDb: number;
  ffmpegPath: string;
  cacheDir: string;
  allowInTest?: boolean;
}): Promise<MagicSeamBridgeResult | null> {
  if (process.env.NODE_ENV === "test" && !input.allowInTest) {
    return null;
  }
  const key = stableFileKey([
    input.mode,
    path.resolve(input.fromPath),
    path.resolve(input.toPath),
    Number(input.fromExitSec.toFixed(3)),
    Number(input.toEntrySec.toFixed(3)),
    Number(input.durationSec.toFixed(3)),
    Number(input.fromGainDb.toFixed(2)),
    Number(input.toGainDb.toFixed(2)),
  ]);
  const bridgePath = path.join(input.cacheDir, `magic-${input.mode}-${key}.wav`);
  const metaPath = `${bridgePath}.json`;

  if (fs.existsSync(bridgePath) && fs.existsSync(metaPath)) {
    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
      if (
        Number.isFinite(meta.durationSec) &&
        meta.durationSec > 0.2 &&
        Number.isFinite(meta.preConsumeSec) &&
        Number.isFinite(meta.postConsumeSec)
      ) {
        return {
          mode: input.mode,
          bridgePath,
          durationSec: Number(meta.durationSec),
          preConsumeSec: Number(meta.preConsumeSec),
          postConsumeSec: Number(meta.postConsumeSec),
          detail: String(meta.detail || `Cached ${input.mode} magic bridge`),
          cached: true,
        };
      }
    } catch {
      // Cache metadata unreadable — regenerate cleanly below.
    }
  }

  fs.mkdirSync(input.cacheDir, { recursive: true });
  const timeoutMs = input.mode === "baton_pass" ? 180_000 : 60_000;
  const res = await runPythonWorker(
    [
      "--mode",
      input.mode,
      "--ffmpeg",
      input.ffmpegPath,
      "--output",
      bridgePath,
      "--from-path",
      input.fromPath,
      "--to-path",
      input.toPath,
      "--from-exit",
      String(input.fromExitSec),
      "--to-entry",
      String(input.toEntrySec),
      "--duration",
      String(input.durationSec),
      "--from-gain-db",
      String(input.fromGainDb),
      "--to-gain-db",
      String(input.toGainDb),
    ],
    timeoutMs,
  );

  const meta = {
    mode: input.mode,
    durationSec: res.durationSec,
    preConsumeSec: res.preConsumeSec,
    postConsumeSec: res.postConsumeSec,
    detail: res.detail,
  };
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), "utf8");

  return {
    mode: input.mode,
    bridgePath,
    durationSec: res.durationSec,
    preConsumeSec: res.preConsumeSec,
    postConsumeSec: res.postConsumeSec,
    detail: res.detail,
    cached: false,
  };
}

/**
 * Renders (or returns hash-cached) the Abbey Road Callback Finale segment:
 * isolates an 8.5s vocal/melodic motif from the opening song via Demucs and
 * weaves it into the final ~22s of the closing song while ducking the closer's vocals.
 */
export async function renderCallbackFinaleWav(input: {
  openingTrackPath: string;
  openingHookStartSec: number;
  closingTrackPath: string;
  closingWindowStartSec: number;
  closingWindowDurationSec: number;
  closingBpm?: number | null;
  ffmpegPath: string;
  cacheDir: string;
  allowInTest?: boolean;
}): Promise<CallbackFinaleResult | null> {
  if (process.env.NODE_ENV === "test" && !input.allowInTest) {
    return null;
  }
  const windowDur = Math.min(24, Math.max(14, input.closingWindowDurationSec));
  const hookDur = 8.5;
  const key = stableFileKey([
    "callback_finale",
    path.resolve(input.openingTrackPath),
    Number(input.openingHookStartSec.toFixed(2)),
    path.resolve(input.closingTrackPath),
    Number(input.closingWindowStartSec.toFixed(2)),
    Number(windowDur.toFixed(2)),
    Math.round(Number(input.closingBpm || 120)),
  ]);
  const finaleWavPath = path.join(input.cacheDir, `magic-callback-${key}.wav`);
  const metaPath = `${finaleWavPath}.json`;

  if (fs.existsSync(finaleWavPath) && fs.existsSync(metaPath)) {
    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
      if (Number.isFinite(meta.durationSec) && meta.durationSec > 5) {
        return {
          finaleWavPath,
          durationSec: Number(meta.durationSec),
          windowStartSec: input.closingWindowStartSec,
          windowDurationSec: windowDur,
          detail: String(meta.detail || "Cached Callback Finale reprise"),
          cached: true,
        };
      }
    } catch {
      // Regenerate cleanly below.
    }
  }

  fs.mkdirSync(input.cacheDir, { recursive: true });
  const res = await runPythonWorker(
    [
      "--mode",
      "callback_finale",
      "--ffmpeg",
      input.ffmpegPath,
      "--output",
      finaleWavPath,
      "--hook-path",
      input.openingTrackPath,
      "--hook-start",
      String(input.openingHookStartSec),
      "--hook-duration",
      String(hookDur),
      "--finale-path",
      input.closingTrackPath,
      "--finale-start",
      String(input.closingWindowStartSec),
      "--finale-duration",
      String(windowDur),
      "--finale-bpm",
      String(input.closingBpm || 120),
    ],
    240_000,
  );

  const meta = {
    durationSec: res.durationSec,
    detail: res.detail,
  };
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), "utf8");

  return {
    finaleWavPath,
    durationSec: res.durationSec,
    windowStartSec: input.closingWindowStartSec,
    windowDurationSec: windowDur,
    detail: res.detail,
    cached: false,
  };
}
