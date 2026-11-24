import assert from "node:assert/strict";
import {
  estimateTempoInline,
  analyzePcmEnergyInline,
  estimateTempoWithWorker,
  analyzePcmEnergyWithWorker,
  terminateAudioWorkerPool,
} from "./audioWorkerPool";

async function runTests() {
  // Test 1: estimateTempoInline on short buffer
  const shortBuffer = new Float32Array(44100 * 2);
  assert.equal(estimateTempoInline(shortBuffer), null);

  // Test 2: analyzePcmEnergyInline on empty buffer
  const emptyResult = analyzePcmEnergyInline(Buffer.alloc(0), 0);
  assert.deepEqual(emptyResult.energyCurve, []);
  assert.deepEqual(emptyResult.candidateSections, []);
  assert.equal(emptyResult.estimatedBpm, null);

  // Test 3: analyzePcmEnergyInline with audio data
  const sampleCount = 44100 * 4;
  const pcmBuf = Buffer.alloc(sampleCount * 2);
  for (let i = 0; i < sampleCount; i++) {
    // Generate simple impulse train
    const val = (i % 22050 === 0) ? 30000 : 100;
    pcmBuf.writeInt16LE(val, i * 2);
  }
  const energyResult = analyzePcmEnergyInline(pcmBuf, 4);
  assert.equal(energyResult.energyCurve.length, 120);
  assert.equal(Array.isArray(energyResult.candidateSections), true);

  // Test 4: analyzePcmEnergyWithWorker
  const workerEnergyResult = await analyzePcmEnergyWithWorker(pcmBuf, 4);
  assert.equal(workerEnergyResult.energyCurve.length, 120);
  assert.equal(Array.isArray(workerEnergyResult.candidateSections), true);

  // Test 5: estimateTempoWithWorker on short buffer returns null
  const workerTempoShort = await estimateTempoWithWorker(shortBuffer);
  assert.equal(workerTempoShort, null);

  // Clean up
  terminateAudioWorkerPool();

  console.log("audioWorkerPool tests passed");
}

runTests().catch((err) => {
  console.error("Test failed:", err);
  process.exit(1);
});
