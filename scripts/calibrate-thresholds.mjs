#!/usr/bin/env npx tsx
/**
 * Real-world & curated human-reference calibration harness for
 * `src/shared/qualityThresholds.ts`.
 *
 * 1. Evaluates `classifySeamHealth` against the curated human-reviewed reference
 *    examples in `scripts/calibration-reference.json` and reports exact
 *    agreement, false-positive (good flagged bad), and false-negative (bad missed) rates.
 * 2. Scans existing rendered session manifests in `workdir/` to report the
 *    real-world distribution of Red / Amber / Green seams under the unified
 *    style-aware thresholds.
 *
 * Run with: npx tsx scripts/calibrate-thresholds.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { classifySeamHealth } from "../src/shared/qualityThresholds";

const refPath = path.resolve(process.cwd(), "scripts", "calibration-reference.json");
const refData = JSON.parse(fs.readFileSync(refPath, "utf8"));

let exactMatches = 0;
let falsePositivesRed = 0;
let falseNegativesRed = 0;

console.log("=== 1. Curated Human-Reference Calibration ===");
for (const c of refData.cases) {
  const res = classifySeamHealth({
    ai: c.ai,
    pcm: c.pcm,
    style: c.style,
    plannedDurationSec: c.plannedDurationSec,
  });
  const ok = res.tone === c.humanLabel;
  if (ok) exactMatches += 1;
  if (c.humanLabel !== "bad" && res.tone === "bad") falsePositivesRed += 1;
  if (c.humanLabel === "bad" && res.tone !== "bad") falseNegativesRed += 1;
  console.log(
    `[${ok ? "OK  " : "DIFF"}] ${c.id.padEnd(40)} style=${String(c.style).padEnd(14)} human=${c.humanLabel.padEnd(4)} actual=${res.tone.padEnd(4)} sqi=${String(res.sqi).padStart(5)} (${res.badgeText ?? "clean"})`,
  );
}

console.log(
  `\nSummary: ${exactMatches}/${refData.cases.length} exact matches | Red FP=${falsePositivesRed} | Red FN=${falseNegativesRed}\n`,
);

console.log("=== 2. Real-World Local Workdir Distribution ===");
const workDir = path.resolve(process.cwd(), "workdir");
let scannedManifests = 0;
let totalSeams = 0;
const counts = { good: 0, warn: 0, bad: 0 };
const defects = {};

if (fs.existsSync(workDir)) {
  for (const entry of fs.readdirSync(workDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const manifestPath = path.join(workDir, entry.name, "candidate-manifest.json");
    if (!fs.existsSync(manifestPath)) continue;
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      scannedManifests += 1;
      for (const cand of manifest.candidates ?? []) {
        const review = [...(manifest.musicalReviews ?? [])]
          .reverse()
          .find((r) => r.candidateId === cand.candidateId);
        const previewsById = new Map(
          (cand.transitionPreviews ?? []).map((p) => [p.transitionId, p]),
        );
        const aiById = new Map(
          (review?.seamScores ?? []).map((s) => [s.transitionId, s]),
        );
        for (const rt of cand.resolvedTransitions ?? []) {
          const preview = previewsById.get(rt.transitionId);
          const ai = aiById.get(rt.transitionId) ?? null;
          if (!preview && !ai) continue;
          const health = classifySeamHealth({
            ai,
            pcm: preview?.quality ?? null,
            style: rt.style,
            plannedDurationSec: rt.durationUsed ?? rt.duration,
          });
          totalSeams += 1;
          counts[health.tone] += 1;
          if (health.primaryDefect) {
            defects[health.primaryDefect] = (defects[health.primaryDefect] ?? 0) + 1;
          }
        }
      }
    } catch {
      // Skip legacy or partial manifests
    }
  }
}

console.log(
  `Scanned ${scannedManifests} local session manifest(s), ${totalSeams} seam(s): good=${counts.good}, warn=${counts.warn}, bad=${counts.bad}`,
);
if (Object.keys(defects).length > 0) {
  console.log("Primary RED defect breakdown:", defects);
}

if (falsePositivesRed > 0 || falseNegativesRed > 0) {
  process.exitCode = 1;
}
