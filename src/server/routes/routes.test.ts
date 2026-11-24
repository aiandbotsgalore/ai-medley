import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {
  handleGetPreferences,
  handleResetPreferences,
} from "./preferenceRoutes";
import { ensureMedleyPreferenceStore } from "../medleyPreferenceStore";
import {
  handleGetConfig,
  handlePutCheaperInferenceKey,
  handlePutOpenRouterKey,
  handlePutUiConfig,
} from "./configRoutes";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "medley-routes-test-"));
const prefPath = path.join(tempDir, "preferences.json");
const envPath = path.join(tempDir, ".env.local");
const uiConfigPath = path.join(tempDir, "ui_config.json");

// Mock express response
function createMockResponse() {
  const res: any = {
    statusCode: 200,
    body: null,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(data: any) {
      res.body = data;
      return res;
    },
  };
  return res;
}

try {
  // Test 1: handleGetPreferences returns success and empty stats on empty file
  ensureMedleyPreferenceStore(prefPath);
  const mockRes1 = createMockResponse();
  handleGetPreferences(prefPath, {} as any, mockRes1);
  assert.equal(mockRes1.statusCode, 200);
  assert.equal(mockRes1.body?.success, true);

  // Test 2: handleResetPreferences requires exact confirmation code
  const mockRes2 = createMockResponse();
  handleResetPreferences(
    prefPath,
    { body: { confirmation: "WRONG_CODE" } } as any,
    mockRes2,
  );
  assert.equal(mockRes2.statusCode, 400);
  assert.equal(mockRes2.body?.success, false);

  // Test 3: handleGetConfig returns boolean flags
  const mockRes3 = createMockResponse();
  handleGetConfig(
    () => "gemini-key-123",
    () => "",
    {} as any,
    mockRes3,
    () => "ci_live_key_12345678",
  );
  assert.equal(mockRes3.statusCode, 200);
  assert.equal(mockRes3.body?.hasGeminiApiKey, true);
  assert.equal(mockRes3.body?.hasOpenrouterApiKey, false);
  assert.equal(mockRes3.body?.hasCheaperInferenceApiKey, true);

  // Test 4: handlePutOpenRouterKey validates input
  let updatedKey = "";
  const mockRes4 = createMockResponse();
  handlePutOpenRouterKey(
    envPath,
    (key) => { updatedKey = key; },
    { body: { apiKey: "sk-or-test-key-12345" } } as any,
    mockRes4,
  );
  assert.equal(mockRes4.statusCode, 200);
  assert.equal(mockRes4.body?.success, true);
  assert.equal(updatedKey, "sk-or-test-key-12345");

  // Test 5: handlePutCheaperInferenceKey validates input and persists provider to uiConfig
  let updatedCiKey = "";
  const mockRes5 = createMockResponse();
  handlePutCheaperInferenceKey(
    envPath,
    (key) => { updatedCiKey = key; },
    { body: { apiKey: "ci_live_test_key_12345" } } as any,
    mockRes5,
    uiConfigPath,
  );
  assert.equal(mockRes5.statusCode, 200);
  assert.equal(mockRes5.body?.success, true);
  assert.equal(updatedCiKey, "ci_live_test_key_12345");

  // Test 6: handlePutUiConfig and handleGetConfig persist non-secret UI preferences
  const mockRes6 = createMockResponse();
  handlePutUiConfig(
    uiConfigPath,
    {
      body: {
        provider: "cheaper-inference",
        cheaperInferenceTierPreset: "heavy-frontier",
        cheaperInferenceApiKey: "secret-should-be-stripped",
      },
    } as any,
    mockRes6,
  );
  assert.equal(mockRes6.statusCode, 200);
  assert.equal(mockRes6.body?.uiConfig?.provider, "cheaper-inference");
  assert.equal(mockRes6.body?.uiConfig?.cheaperInferenceTierPreset, "heavy-frontier");
  assert.equal(mockRes6.body?.uiConfig?.cheaperInferenceApiKey, undefined);

  const mockRes7 = createMockResponse();
  handleGetConfig(
    () => "",
    () => "",
    {} as any,
    mockRes7,
    () => "ci_live_test_key_12345",
    uiConfigPath,
  );
  assert.equal(mockRes7.body?.uiConfig?.provider, "cheaper-inference");
  assert.equal(mockRes7.body?.uiConfig?.cheaperInferenceTierPreset, "heavy-frontier");

  console.log("routes unit tests passed");
} finally {
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {}
}

