import assert from "node:assert/strict";
import { confirmedExecutionModel } from "../src/server/master/appServerClient.ts";
import { test } from "node:test";
import { readSetupTask3Catalogs } from "../src/server/orchestration/setupTask3Catalogs.ts";
import { nativeTask3ExecutionCatalog, residentTask3PlanningCatalog } from "../src/server/orchestration/codexExecutionCatalog.ts";
import { initialExecutionSettingsDraft } from "../src/server/orchestration/executionSettingsEditing.ts";

const models = [{ model: "fixture-model", efforts: ["low"], inputModalities: ["text" as const] }];
const account = "account-" + "a".repeat(64), at = "2026-11-07T00:00:00.000Z";
const worker = nativeTask3ExecutionCatalog(models, account, at)!;
const planner = residentTask3PlanningCatalog(models, account, at)!;

test("setup offers a Task3 starter before any execution host or storage is registered", async () => {
  let verified = 0, plannerReads = 0;
  const result = await readSetupTask3Catalogs({ taskExecutionCatalog: async () => worker,
    taskPlanningCatalog: async () => { plannerReads++; return planner; } }, async () => { verified++; });
  assert.deepEqual(result, [worker, planner]); assert.equal(initialExecutionSettingsDraft(result).task3Ready, true);
  assert.equal(verified, 1); assert.equal(plannerReads, 2);
});

test("missing enrollment or planner binary never synthesizes planner capabilities", async () => {
  let verified = 0;
  assert.deepEqual(await readSetupTask3Catalogs(null, async () => { verified++; }), []);
  assert.deepEqual(await readSetupTask3Catalogs({ taskExecutionCatalog: async () => null, taskPlanningCatalog: async () => null },
    async () => { verified++; }), []);
  assert.equal(verified, 0);
  const result = await readSetupTask3Catalogs({ taskExecutionCatalog: async () => worker, taskPlanningCatalog: async () => planner },
    async () => { throw Error("planner binary unavailable"); });
  assert.deepEqual(result, [worker]); assert.equal(initialExecutionSettingsDraft(result).task3Ready, false);
});

test("connection closure or a changed account during planner verification discards the observation", async () => {
  const different = residentTask3PlanningCatalog(models, "account-" + "b".repeat(64), at)!;
  for (const changed of [null, different]) {
    let reads = 0;
    const result = await readSetupTask3Catalogs({ taskExecutionCatalog: async () => worker,
      taskPlanningCatalog: async () => ++reads === 1 ? planner : changed }, async () => {});
    assert.deepEqual(result, []); assert.equal(reads, 2);
  }
});

test("metadata failures drain the other reader before returning an error", async () => {
  let release!: () => void, entered!: () => void, settled = false, reads = 0;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const started = new Promise<void>(resolve => { entered = resolve; });
  const result = readSetupTask3Catalogs({ taskExecutionCatalog: async () => { entered(); await waiting; return worker; },
    taskPlanningCatalog: async () => { if (++reads === 2) throw Error("fresh enrollment unavailable"); return planner; } }, async () => {});
  void result.then(() => { settled = true; }, () => { settled = true; });
  await started; await new Promise(resolve => setImmediate(resolve)); assert.equal(settled, false);
  release(); await assert.rejects(result, /fresh enrollment unavailable/); assert.equal(settled, true);
});

test("0.179 Astra metadata preserves all seven advertised efforts without granting audio or execution rights", () => {
  const efforts = ["low", "medium", "high", "xhigh", "max", "ultra", "persistent"];
  const astra = confirmedExecutionModel({ model: "gpt-6.3-astra", inputModalities: ["text", "image", "audio"],
    supportedReasoningEfforts: efforts.map(reasoningEffort => ({ reasoningEffort })) });
  assert.ok(astra);
  const entry = residentTask3PlanningCatalog([astra], account, at)!.models[0]!;
  assert.equal(entry.model, astra.model);
  assert.deepEqual(entry.inputModalities, ["text"]);
  assert.ok(!entry.executionCapabilities.includes("workspace-write"));
  const definition = entry.parameterSchema.definitions.find(item => item.name === "effort");
  assert.ok(definition?.kind === "enum");
  assert.deepEqual(definition.choices, [...efforts].sort());
  assert.equal(residentTask3PlanningCatalog([], account, at), null);
});
