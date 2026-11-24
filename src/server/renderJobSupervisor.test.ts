import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {
  recordRenderJobStart,
  recordRenderJobFinished,
  readRenderJobJournal,
  isPidAlive,
  reconcileInterruptedRenders,
} from "./renderJobSupervisor";

const tempWorkDir = fs.mkdtempSync(path.join(os.tmpdir(), "medley-render-test-"));

try {
  // Test 1: records render job lifecycle accurately
  const sessionId = "sess123456";
  const sessionDir = path.join(tempWorkDir, sessionId);
  fs.mkdirSync(sessionDir, { recursive: true });

  const journal = recordRenderJobStart(tempWorkDir, sessionId, {
    targetPath: path.join(sessionDir, "cand1.mp3"),
    pid: process.pid,
  });

  assert.equal(journal.state, "rendering");
  assert.equal(journal.sessionId, sessionId);

  const read = readRenderJobJournal(tempWorkDir, sessionId);
  assert.notEqual(read, null);
  assert.equal(read?.state, "rendering");
  assert.equal(read?.pid, process.pid);

  recordRenderJobFinished(tempWorkDir, sessionId, true);
  const finished = readRenderJobJournal(tempWorkDir, sessionId);
  assert.equal(finished?.state, "completed");

  // Test 2: checks PID vitality correctly
  assert.equal(isPidAlive(process.pid), true);
  assert.equal(isPidAlive(0), false);
  assert.equal(isPidAlive(-1), false);
  assert.equal(isPidAlive(99999999), false);

  // Test 3: reconciles interrupted renders and cleans partial files when PID is dead
  const deadSessionId = "deadjob123";
  const deadSessionDir = path.join(tempWorkDir, deadSessionId);
  fs.mkdirSync(deadSessionDir, { recursive: true });

  recordRenderJobStart(tempWorkDir, deadSessionId, {
    targetPath: path.join(deadSessionDir, "cand1.mp3"),
    pid: 99999999,
  });

  const tmpFile = path.join(deadSessionDir, "output.tmp-1234-xyz");
  const partFile = path.join(deadSessionDir, "cand1.mp3.part");
  fs.writeFileSync(tmpFile, "corrupt partial");
  fs.writeFileSync(partFile, "corrupt partial 2");

  const reconciled = reconcileInterruptedRenders(tempWorkDir);
  assert.equal(reconciled.includes(deadSessionId), true);

  const deadJournal = readRenderJobJournal(tempWorkDir, deadSessionId);
  assert.equal(deadJournal?.state, "interrupted");

  assert.equal(fs.existsSync(tmpFile), false);
  assert.equal(fs.existsSync(partFile), false);

  console.log("renderJobSupervisor tests passed");
} finally {
  try {
    fs.rmSync(tempWorkDir, { recursive: true, force: true });
  } catch {}
}
