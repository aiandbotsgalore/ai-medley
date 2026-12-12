import assert from "node:assert/strict";
import { evaluateCandidateQuality } from "./candidateQualityGate";

const valid = evaluateCandidateQuality({
  actualDurationSec: 100,
  expectedDurationSec: 101,
  targetDurationSec: 100,
  quality: { integratedLUFS: -14, loudnessRange: 8, truePeak: -1.2 },
});
assert.equal(valid.technicallyValid, true);
assert.deepEqual(valid.blockingIssues, []);

const invalid = evaluateCandidateQuality({
  actualDurationSec: 80,
  expectedDurationSec: 100,
  targetDurationSec: 100,
  quality: { integratedLUFS: null, loudnessRange: null, truePeak: 0.5 },
});
assert.equal(invalid.technicallyValid, false);
assert.match(invalid.blockingIssues.join(" "), /duration/i);
assert.match(invalid.blockingIssues.join(" "), /loudness/i);
assert.match(invalid.blockingIssues.join(" "), /peak/i);

assert.equal(
  evaluateCandidateQuality({
    actualDurationSec: Number.NaN,
    expectedDurationSec: 10,
    targetDurationSec: null,
    quality: { integratedLUFS: -14, loudnessRange: 2, truePeak: -1 },
  }).technicallyValid,
  false,
);

// True-peak -1.0 dBTP ceiling enforcement: -0.5 dBTP fails, -1.2 dBTP passes
const hotPeak = evaluateCandidateQuality({
  actualDurationSec: 180,
  expectedDurationSec: 180,
  targetDurationSec: 180,
  transitionCount: 3,
  quality: { integratedLUFS: -14, loudnessRange: 7, truePeak: -0.5 },
});
assert.equal(hotPeak.technicallyValid, false);
assert.match(hotPeak.blockingIssues.join(" "), /-1\.0 dBTP/i);

const safePeak = evaluateCandidateQuality({
  actualDurationSec: 180,
  expectedDurationSec: 180,
  targetDurationSec: 180,
  transitionCount: 3,
  quality: { integratedLUFS: -14, loudnessRange: 7, truePeak: -1.2 },
});
assert.equal(safePeak.technicallyValid, true);
assert.deepEqual(safePeak.blockingIssues, []);

// Bounded duration tolerance [1.5s, 5.0s]: 10s truncation on an 1800s (30-min) medley must fail
const longMedleyTruncated = evaluateCandidateQuality({
  actualDurationSec: 1790,
  expectedDurationSec: 1800,
  targetDurationSec: 1800,
  transitionCount: 15,
  quality: { integratedLUFS: -14, loudnessRange: 8, truePeak: -1.2 },
});
assert.equal(longMedleyTruncated.technicallyValid, false);
assert.match(longMedleyTruncated.blockingIssues.join(" "), /compiled timeline/i);

console.log("candidateQualityGate tests passed");
