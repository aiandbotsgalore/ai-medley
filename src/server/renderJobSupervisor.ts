import fs from "node:fs";
import path from "node:path";
import { type ChildProcess } from "node:child_process";
import { getSessionDirectory, validateSessionId } from "./candidateStore";
import { writeBytesAtomic } from "./jsonStore";

export type RenderJobState = "rendering" | "completed" | "failed" | "interrupted";

export type RenderJobJournal = {
  sessionId: string;
  state: RenderJobState;
  targetPath: string;
  pid?: number;
  startedAt: string;
  updatedAt: string;
};

const activeProcesses = new Set<ChildProcess>();
let terminationHandlersInstalled = false;

export function trackChildProcess(proc: ChildProcess): () => void {
  activeProcesses.add(proc);
  const untrack = () => {
    activeProcesses.delete(proc);
  };
  proc.once("exit", untrack);
  proc.once("error", untrack);
  return untrack;
}

export function terminateAllTrackedProcesses(): number {
  let count = 0;
  for (const proc of activeProcesses) {
    try {
      if (!proc.killed) {
        proc.kill("SIGKILL");
        count++;
      }
    } catch {
      // ignore kill errors on exit
    }
  }
  activeProcesses.clear();
  return count;
}

export function installProcessTerminationHandlers(): void {
  if (terminationHandlersInstalled) return;
  terminationHandlersInstalled = true;

  const handleExit = () => {
    terminateAllTrackedProcesses();
  };

  process.once("SIGINT", () => {
    handleExit();
    process.exit(130);
  });
  process.once("SIGTERM", () => {
    handleExit();
    process.exit(143);
  });
  process.once("exit", handleExit);
}

function jobJournalPath(workDir: string, sessionId: string): string {
  validateSessionId(sessionId);
  return path.join(getSessionDirectory(workDir, sessionId), "render-job.json");
}

export function recordRenderJobStart(
  workDir: string,
  sessionId: string,
  meta: { targetPath: string; pid?: number },
): RenderJobJournal {
  const file = jobJournalPath(workDir, sessionId);
  const now = new Date().toISOString();
  const journal: RenderJobJournal = {
    sessionId,
    state: "rendering",
    targetPath: meta.targetPath,
    pid: meta.pid,
    startedAt: now,
    updatedAt: now,
  };
  writeBytesAtomic(file, `${JSON.stringify(journal, null, 2)}\n`);
  return journal;
}

export function recordRenderJobFinished(
  workDir: string,
  sessionId: string,
  success: boolean,
): void {
  const file = jobJournalPath(workDir, sessionId);
  if (!fs.existsSync(file)) return;
  try {
    const raw = fs.readFileSync(file, "utf8");
    const journal: RenderJobJournal = JSON.parse(raw);
    journal.state = success ? "completed" : "failed";
    journal.updatedAt = new Date().toISOString();
    writeBytesAtomic(file, `${JSON.stringify(journal, null, 2)}\n`);
  } catch {
    // preserve write safety
  }
}

export function readRenderJobJournal(
  workDir: string,
  sessionId: string,
): RenderJobJournal | null {
  try {
    const file = jobJournalPath(workDir, sessionId);
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

export function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    // Signal 0 tests for process existence without killing it
    process.kill(pid, 0);
    return true;
  } catch (error: any) {
    return error?.code === "EPERM";
  }
}

export function reconcileInterruptedRenders(workDir: string): string[] {
  if (!fs.existsSync(workDir)) return [];
  const entries = fs.readdirSync(workDir, { withFileTypes: true });
  const reconciled: string[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const sessionId = entry.name;
    const journal = readRenderJobJournal(workDir, sessionId);
    if (!journal || journal.state !== "rendering") continue;

    const pidAlive = journal.pid ? isPidAlive(journal.pid) : false;
    if (!pidAlive) {
      // Clean up orphaned .tmp files in the session directory if they exist
      const sessionDir = path.join(workDir, sessionId);
      try {
        const files = fs.readdirSync(sessionDir);
        for (const file of files) {
          if (file.includes(".tmp") || file.endsWith(".part")) {
            try {
              fs.rmSync(path.join(sessionDir, file), { force: true });
            } catch {}
          }
        }
      } catch {}

      journal.state = "interrupted";
      journal.updatedAt = new Date().toISOString();
      try {
        writeBytesAtomic(
          path.join(sessionDir, "render-job.json"),
          `${JSON.stringify(journal, null, 2)}\n`,
        );
        reconciled.push(sessionId);
      } catch {}
    }
  }
  return reconciled;
}
