import assert from "node:assert/strict";
import { test } from "node:test";
import { CodexAppServerBrain, type CodexAppServerBrainOptions } from "../src/server/master/codexAppServerBrain.ts";
import type { MasterBrainStartOptions } from "../src/server/master/brain.ts";
import { codexMasterLaunchOptions } from "../src/server/master/codexMasterLaunch.ts";

const input: MasterBrainStartOptions = { cwd: process.cwd(), model: "model-from-host", extraArgs: [],
  permissionMode: null, systemPrompt: null, resumeSessionId: null, controlMcp: null, mcpConfigPath: null };

test("production launch requires registered tools even when unrelated host env asks to disable the policy", () => {
  const options = codexMasterLaunchOptions({ model: input.model, extraArgs: [] }, {
    EBI_CODEX_READ_ONLY_MASTER: "1", EBI_CODEX_APP_SERVER_EXE: process.execPath,
    EBI_CODEX_MASTER_EFFORT: "high", EBI_CODEX_DISABLE_TOOL_ISOLATION: "1" });
  assert.equal(options.toolPolicy, "registered-tools-only");
});

test("unverified production policy holds before storage admission or any injected provider launch", async () => {
  let launched = 0, storage = 0;
  const brain = new CodexAppServerBrain({ executable: process.execPath, args: [], effort: "high", turnTimeoutMs: 1000,
    toolPolicy: "registered-tools-only", launch: () => { launched++; throw Error("unexpected provider launch"); },
    admission: { reserve: async () => { throw Error("unexpected reservation"); },
      assertIdle: async () => { storage++; }, withStorage: async run => { storage++; return run(); } } });
  try {
    await assert.rejects(brain.start(input), /ツール制限を強制できない/);
    assert.equal(launched, 0); assert.equal(storage, 0); assert.equal(brain.pid, null); assert.equal(brain.sessionId(), null);
    await assert.rejects(brain.start(input), /ツール制限を強制できない/);
    assert.equal(launched, 0); assert.equal(storage, 0);
  } finally { await brain.stop(); }
});

test("unknown policy strings cannot bypass the hold by acting as a host opt-out", async () => {
  let launched = 0;
  const options = { executable: process.execPath, args: [], effort: "high", turnTimeoutMs: 1000,
    toolPolicy: "off", launch: () => { launched++; throw Error("unexpected provider launch"); } };
  const brain = new CodexAppServerBrain(options as unknown as CodexAppServerBrainOptions);
  try { await assert.rejects(brain.start(input), /tool policy invalid/); assert.equal(launched, 0); }
  finally { await brain.stop(); }
});
