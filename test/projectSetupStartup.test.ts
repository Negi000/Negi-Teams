import assert from "node:assert/strict";
import { test } from "node:test";
import { CodexAppServerBrain } from "../src/server/master/codexAppServerBrain.ts";
import { MasterSession } from "../src/server/master/session.ts";
import type { MasterBrain } from "../src/server/master/brain.ts";
import { ResidentMasterToolIsolationHeldError, RESIDENT_MASTER_TOOL_POLICY_HOLD_MESSAGE } from "../src/server/master/residentMasterToolPolicy.ts";
import { officialApprovalAvailable, residentToolIsolationHeld, ProjectSetupMasterStartupError, projectSetupMasterStartupMessage, startConfirmedSetupMaster } from "../src/server/orchestration/projectSetupStartup.ts";

test("confirmed setup preserves the real tool-policy hold without provider launch or restart", async () => {
  let launches = 0, brains = 0;
  const session = new MasterSession({ id: "policy-held", brainId: "codex", cwd: process.cwd(), model: "synthetic-planner",
    permissionMode: "plan", systemPrompt: null, mcpConfigPath: null, extraArgs: [], logPath: null,
    restartPolicy: { baseDelayMs: 20, maxDelayMs: 20, maxConsecutiveFailures: 5, minHealthyMs: 1000 },
    handlers: { onEvent: () => {}, onUsage: () => {}, onState: () => {}, onNotice: () => {}, onRateLimits: () => {}, onRegistryChange: () => {} },
    createBrain: () => { brains++; return new CodexAppServerBrain({ executable: process.execPath, args: [], effort: "medium",
      turnTimeoutMs: 1000, toolPolicy: "registered-tools-only", launch: () => { launches++; throw Error("must not launch"); } }); },
  });
  try {
    await assert.rejects(startConfirmedSetupMaster(session), error => {
      assert.ok(error instanceof ProjectSetupMasterStartupError);
      assert.ok(error.cause instanceof ResidentMasterToolIsolationHeldError);
      assert.equal(projectSetupMasterStartupMessage(error), RESIDENT_MASTER_TOOL_POLICY_HOLD_MESSAGE);
      return true;
    });
    assert.equal(session.state, "stopped"); assert.equal(launches, 0);
    assert.equal((await session.sendUserText("must remain unsent")).accepted, false);
    await new Promise(resolve => setTimeout(resolve, 70)); assert.equal(brains, 1); assert.equal(launches, 0);
    assert.equal(JSON.stringify(session.record()).includes("startupFailure"), false);
    assert.equal(JSON.stringify(session.snapshot()).includes("startupFailure"), false);
  } finally { await session.stop(); }
});

test("setup diagnosis recognizes only the owned error classes and redacts cause text", () => {
  const cause = new ResidentMasterToolIsolationHeldError(); cause.message += " C:/private/vault account secret";
  const known = new ProjectSetupMasterStartupError(cause);
  assert.equal(projectSetupMasterStartupMessage(known), RESIDENT_MASTER_TOOL_POLICY_HOLD_MESSAGE);
  for (const other of [null, cause, known.message, new Error(known.message, { cause }),
    { name: known.name, cause }, new ProjectSetupMasterStartupError(new Error(cause.message)),
    new ProjectSetupMasterStartupError({ name: cause.name, message: cause.message })])
    assert.equal(projectSetupMasterStartupMessage(other), null);
  assert.equal(projectSetupMasterStartupMessage(known)!.includes("private"), false);
});

test("an ordinary successful restart clears the previous startup diagnosis", async () => {
  let brains = 0;
  const held = Error("synthetic first launch failure");
  const session = new MasterSession({ id: "diagnosis-reset", brainId: "claude", cwd: process.cwd(), model: "synthetic-planner",
    permissionMode: "plan", systemPrompt: null, mcpConfigPath: null, extraArgs: [], logPath: null,
    restartPolicy: { baseDelayMs: 50, maxDelayMs: 50, maxConsecutiveFailures: 5, minHealthyMs: 1000 },
    handlers: { onEvent: () => {}, onUsage: () => {}, onState: () => {}, onNotice: () => {}, onRateLimits: () => {}, onRegistryChange: () => {} },
    createBrain: () => { const index = ++brains; return { start: async () => { if (index === 1) throw held; },
      stop: async () => {}, events: async function* () {}, sessionId: () => null } as unknown as MasterBrain; },
  });
  try {
    await session.start(); assert.equal(session.startupFailure, held);
    const deadline = Date.now() + 2000;
    while (session.state !== "idle") { assert.ok(Date.now() < deadline); await new Promise(resolve => setTimeout(resolve, 5)); }
    assert.equal(brains, 2); assert.equal(session.startupFailure, null);
  } finally { await session.stop(); }
});

test("an isolated resident hold allows the same ready T3 host to offer official approval",()=>{
  const cause=new ResidentMasterToolIsolationHeldError();
  const state={sameSetup:true,shuttingDown:false,storageHeld:false,legacyHeld:true,task3Ready:true,
    residentIsolationHeld:residentToolIsolationHeld(new ProjectSetupMasterStartupError(cause))};
  assert.equal(officialApprovalAvailable(state),true);
  for(const override of [{sameSetup:false},{shuttingDown:true},{storageHeld:true},{task3Ready:false},
    {residentIsolationHeld:residentToolIsolationHeld(new ProjectSetupMasterStartupError(new Error(cause.message)))}])
    assert.equal(officialApprovalAvailable({...state,...override}),false);
  assert.equal(officialApprovalAvailable({...state,legacyHeld:false,residentIsolationHeld:false}),true);
});

test("missing historical CLI allows only the same ready T3 host with healthy storage",()=>{
  const state={sameSetup:true,shuttingDown:false,storageHeld:false,legacyHeld:true,task3Ready:true,
    residentIsolationHeld:false,historicalCliOnly:true};
  assert.equal(officialApprovalAvailable(state),true);
  for(const override of [{historicalCliOnly:false},{sameSetup:false},{shuttingDown:true},{storageHeld:true},{task3Ready:false}])
    assert.equal(officialApprovalAvailable({...state,...override}),false);
});
