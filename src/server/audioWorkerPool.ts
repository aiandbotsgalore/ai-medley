import { Worker } from "node:worker_threads";
import MusicTempo from "music-tempo";

export interface PcmEnergyAnalysisResult {
  energyCurve: number[];
  candidateSections: Array<{ start: number; end: number; energy: number }>;
  estimatedBpm: number | null;
}

export function estimateTempoInline(audioData: Float32Array): number | null {
  if (audioData.length < 44100 * 5) return null;
  try {
    const detector = new MusicTempo(audioData, {
      minBeatInterval: 0.3,
      maxBeatInterval: 1.2,
      expiryTime: 20,
      maxTempos: 12,
    });
    const tempo = Number(detector.tempo);
    if (!Number.isFinite(tempo) || tempo <= 0) return null;
    return Math.round(tempo);
  } catch {
    return null;
  }
}

export function analyzePcmEnergyInline(
  raw: Buffer | Uint8Array,
  duration: number,
): PcmEnergyAnalysisResult {
  if (raw.length < 2 || duration <= 0) {
    return { energyCurve: [], candidateSections: [], estimatedBpm: null };
  }

  const samples = new Int16Array(
    raw.buffer,
    raw.byteOffset,
    Math.floor(raw.byteLength / 2),
  );
  const frameCount = 120;
  const frameSize = Math.max(1, Math.floor(samples.length / frameCount));
  const energies: number[] = [];

  for (let i = 0; i < frameCount && i * frameSize < samples.length; i++) {
    let sumSquares = 0;
    let peak = 0;
    const start = i * frameSize;
    const end = Math.min(samples.length, start + frameSize);
    for (let j = start; j < end; j++) {
      const abs = Math.abs(samples[j]) / 32768;
      peak = Math.max(peak, abs);
      sumSquares += abs * abs;
    }
    const rms = Math.sqrt(sumSquares / Math.max(1, end - start));
    energies.push(Math.max(rms, peak * 0.65));
  }

  const maxEnergy = Math.max(...energies, 0.0001);
  const normalized = energies.map((value) =>
    Math.round((value / maxEnergy) * 100),
  );
  const frameSeconds = duration / normalized.length;
  const sections = normalized
    .map((energy, index) => ({
      start: Math.max(0, Number((index * frameSeconds).toFixed(1))),
      end: Number(((index + 1) * frameSeconds).toFixed(1)),
      energy,
    }))
    .filter((section) => section.energy >= 75)
    .sort((a, b) => b.energy - a.energy)
    .slice(0, 8)
    .sort((a, b) => a.start - b.start);

  const peaks = normalized
    .map((energy, index) => ({ energy, index }))
    .filter(
      (point, index, arr) =>
        index > 0 &&
        index < arr.length - 1 &&
        point.energy > arr[index - 1].energy &&
        point.energy >= arr[index + 1].energy &&
        point.energy > 55,
    );
  const intervals = peaks
    .slice(1)
    .map((point, index) => (point.index - peaks[index].index) * frameSeconds)
    .filter((seconds) => seconds > 0.25 && seconds < 2.5);
  const avgInterval = intervals.length
    ? intervals.reduce((sum, value) => sum + value, 0) / intervals.length
    : 0;
  const estimatedBpm = avgInterval ? Math.round(60 / avgInterval) : null;

  return {
    energyCurve: normalized,
    candidateSections: sections,
    estimatedBpm,
  };
}

const WORKER_BOOTSTRAP_CODE = `
const { parentPort } = require("node:worker_threads");
const MusicTempo = require("music-tempo");

if (parentPort) {
  parentPort.on("message", (msg) => {
    const { id, type, buffer, duration } = msg;
    try {
      if (type === "estimateTempo") {
        const audioData = new Float32Array(buffer);
        if (audioData.length < 44100 * 5) {
          parentPort.postMessage({ id, success: true, result: null });
          return;
        }
        const detector = new MusicTempo(audioData, {
          minBeatInterval: 0.3,
          maxBeatInterval: 1.2,
          expiryTime: 20,
          maxTempos: 12,
        });
        const tempo = Number(detector.tempo);
        const result = Number.isFinite(tempo) && tempo > 0 ? Math.round(tempo) : null;
        parentPort.postMessage({ id, success: true, result });
      } else if (type === "analyzePcmEnergy") {
        const raw = Buffer.from(buffer);
        if (raw.length < 2 || duration <= 0) {
          parentPort.postMessage({
            id,
            success: true,
            result: { energyCurve: [], candidateSections: [], estimatedBpm: null },
          });
          return;
        }
        const samples = new Int16Array(raw.buffer, raw.byteOffset, Math.floor(raw.byteLength / 2));
        const frameCount = 120;
        const frameSize = Math.max(1, Math.floor(samples.length / frameCount));
        const energies = [];
        for (let i = 0; i < frameCount && i * frameSize < samples.length; i++) {
          let sumSquares = 0;
          let peak = 0;
          const start = i * frameSize;
          const end = Math.min(samples.length, start + frameSize);
          for (let j = start; j < end; j++) {
            const abs = Math.abs(samples[j]) / 32768;
            peak = Math.max(peak, abs);
            sumSquares += abs * abs;
          }
          const rms = Math.sqrt(sumSquares / Math.max(1, end - start));
          energies.push(Math.max(rms, peak * 0.65));
        }
        const maxEnergy = Math.max(...energies, 0.0001);
        const normalized = energies.map((v) => Math.round((v / maxEnergy) * 100));
        const frameSeconds = duration / normalized.length;
        const sections = normalized
          .map((energy, index) => ({
            start: Math.max(0, Number((index * frameSeconds).toFixed(1))),
            end: Number(((index + 1) * frameSeconds).toFixed(1)),
            energy,
          }))
          .filter((section) => section.energy >= 75)
          .sort((a, b) => b.energy - a.energy)
          .slice(0, 8)
          .sort((a, b) => a.start - b.start);
        const peaks = normalized
          .map((energy, index) => ({ energy, index }))
          .filter(
            (point, index, arr) =>
              index > 0 &&
              index < arr.length - 1 &&
              point.energy > arr[index - 1].energy &&
              point.energy >= arr[index + 1].energy &&
              point.energy > 55,
          );
        const intervals = peaks
          .slice(1)
          .map((point, index) => (point.index - peaks[index].index) * frameSeconds)
          .filter((seconds) => seconds > 0.25 && seconds < 2.5);
        const avgInterval = intervals.length
          ? intervals.reduce((sum, value) => sum + value, 0) / intervals.length
          : 0;
        const estimatedBpm = avgInterval ? Math.round(60 / avgInterval) : null;
        parentPort.postMessage({
          id,
          success: true,
          result: { energyCurve: normalized, candidateSections: sections, estimatedBpm },
        });
      } else {
        parentPort.postMessage({ id, success: false, error: "Unknown task type: " + type });
      }
    } catch (err) {
      parentPort.postMessage({ id, success: false, error: String(err) });
    }
  });
}
`;

class AudioWorkerPool {
  private worker: Worker | null = null;
  private pendingTasks = new Map<
    number,
    {
      resolve: (value: any) => void;
      reject: (err: any) => void;
      timeoutTimer: NodeJS.Timeout;
    }
  >();
  private nextTaskId = 1;
  private workerDisabled = false;
  private isTerminating = false;

  private getOrCreateWorker(): Worker | null {
    if (this.workerDisabled) return null;
    if (this.worker) return this.worker;

    try {
      this.worker = new Worker(WORKER_BOOTSTRAP_CODE, { eval: true });
      this.worker.on("message", (msg) => {
        const task = this.pendingTasks.get(msg.id);
        if (!task) return;
        this.pendingTasks.delete(msg.id);
        clearTimeout(task.timeoutTimer);

        if (msg.success) {
          task.resolve(msg.result);
        } else {
          task.reject(new Error(msg.error || "Worker task failed"));
        }
      });

      this.worker.on("error", (err) => {
        console.warn("[audioWorkerPool] Worker encountered error:", err.message);
        this.disposeWorker();
      });

      this.worker.on("exit", (code) => {
        if (!this.isTerminating && code !== 0 && code !== null) {
          console.warn(`[audioWorkerPool] Worker exited unexpectedly with code ${code}`);
        }
        this.disposeWorker();
      });

      return this.worker;
    } catch (err) {
      console.warn("[audioWorkerPool] Failed to spawn worker, using inline execution:", err);
      this.workerDisabled = true;
      return null;
    }
  }

  private disposeWorker(): void {
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {}
      this.worker = null;
    }
    // Reject any pending tasks so they can be retried or fallback
    for (const [id, task] of this.pendingTasks) {
      clearTimeout(task.timeoutTimer);
      task.reject(new Error("Worker terminated while processing task"));
    }
    this.pendingTasks.clear();
  }

  public async runTask<T>(
    type: string,
    buffer: ArrayBufferLike,
    extra: Record<string, any> = {},
    timeoutMs = 30000,
  ): Promise<T> {
    const worker = this.getOrCreateWorker();
    if (!worker) {
      throw new Error("Worker unavailable");
    }

    const taskId = this.nextTaskId++;
    return new Promise<T>((resolve, reject) => {
      const timeoutTimer = setTimeout(() => {
        this.pendingTasks.delete(taskId);
        reject(new Error(`Worker task timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      this.pendingTasks.set(taskId, { resolve, reject, timeoutTimer });

      try {
        worker.postMessage({ id: taskId, type, buffer, ...extra });
      } catch (err) {
        clearTimeout(timeoutTimer);
        this.pendingTasks.delete(taskId);
        reject(err);
      }
    });
  }

  public terminate(): void {
    this.isTerminating = true;
    this.disposeWorker();
  }
}

let poolInstance: AudioWorkerPool | null = null;

export function getAudioWorkerPool(): AudioWorkerPool {
  if (!poolInstance) {
    poolInstance = new AudioWorkerPool();
  }
  return poolInstance;
}

export async function estimateTempoWithWorker(
  audioData: Float32Array,
): Promise<number | null> {
  try {
    const pool = getAudioWorkerPool();
    // Copy buffer slice so original array isn't detached or mutated
    const buffer = audioData.buffer.slice(
      audioData.byteOffset,
      audioData.byteOffset + audioData.byteLength,
    );
    return await pool.runTask<number | null>("estimateTempo", buffer);
  } catch (err) {
    // Seamless fallback to main-thread execution on any worker failure
    return estimateTempoInline(audioData);
  }
}

export async function analyzePcmEnergyWithWorker(
  raw: Buffer | Uint8Array,
  duration: number,
): Promise<PcmEnergyAnalysisResult> {
  try {
    const pool = getAudioWorkerPool();
    const buffer = raw.buffer.slice(
      raw.byteOffset,
      raw.byteOffset + raw.byteLength,
    );
    return await pool.runTask<PcmEnergyAnalysisResult>(
      "analyzePcmEnergy",
      buffer,
      { duration },
    );
  } catch (err) {
    // Seamless fallback to main-thread execution on any worker failure
    return analyzePcmEnergyInline(raw, duration);
  }
}

export function terminateAudioWorkerPool(): void {
  if (poolInstance) {
    poolInstance.terminate();
    poolInstance = null;
  }
}
