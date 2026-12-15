import assert from "node:assert/strict";
import { test } from "node:test";
import { task3PlannerSourceFixture } from "./helpers/task3PlannerSourceFixture.ts";
import { Task3PlannerGeneration } from "../src/server/orchestration/task3PlannerGeneration.ts";
import type { ModelGenerationTurnScope } from "../src/server/orchestration/runtimeModelGenerations.ts";

test("selected Task3 generation holds the original native lease through accepted callbacks and rejects independent borrowing", async () => {
  const f = await task3PlannerSourceFixture();
  try {
    await f.brain.stop(); const choice = f.getChoice(), generation = await Task3PlannerGeneration.capture(f.configuration, choice);
    const detached = generation.pin(); detached.choice.projectId = "mutated"; detached.binding.profile.model = "mutated";
    assert.equal(generation.pin().choice.projectId, choice.projectId); assert.equal(generation.pin().binding.profile.model, f.profile.model);
    await assert.rejects(generation.admit(choice, async () => {}), /not admitted/);
    let scope!: ModelGenerationTurnScope, release!: () => void, accepted!: Promise<void>, callback = false, returned = false;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const run = generation.run(async admitted => {
      scope = admitted;
      await generation.admit(choice, async (saved, current) => { assert.deepEqual(saved, f.saved); assert.equal(current.hash, choice.configurationHash); });
      await assert.rejects(generation.admit({ ...choice, projectId: "other-project" }, async () => {}), /not admitted/);
      await assert.rejects(generation.run(async () => {}), /busy/);
      accepted = admitted.run(async () => { await gate; await generation.admit(choice, async () => { callback = true; }); });
      return "held";
    }).then(value => { returned = true; return value; });
    while (!accepted) await new Promise(resolve => setImmediate(resolve));
    await assert.rejects(generation.admit(choice, async () => {}), /not admitted/);
    await assert.rejects(f.configuration.withSavedExecutionSettings(choice, async () => {}), /admission|active|held|busy/i);
    assert.equal(returned, false); assert.throws(() => scope.run(async () => {}), /no longer accepted/);
    release(); assert.equal(await run, "held"); await accepted; assert.equal(callback, true);
    await assert.rejects(generation.admit(choice, async () => {}), /not admitted/);
    assert.throws(() => scope.run(async () => {}), /no longer accepted/);
    await f.configuration.withSavedExecutionSettings(choice, async () => {});
    await generation.run(async () => {});
  } finally { await f.close(); }
});

test("Task3 generation never reports successful release when the native source release fails", async () => {
  const f = await task3PlannerSourceFixture();
  try {
    await f.brain.stop(); const choice = f.getChoice(), original = f.configuration.withSavedExecutionSettings.bind(f.configuration);
    const generation = await Task3PlannerGeneration.capture(f.configuration, choice);
    f.configuration.withSavedExecutionSettings = async (input, operation) => { await original(input, operation); throw Error("fixture release unconfirmed"); };
    await assert.rejects(generation.run(async () => "operation returned"), /release unconfirmed/);
    assert.throws(() => generation.assertReleased(), /release unconfirmed/);
    f.configuration.withSavedExecutionSettings = original;
    await assert.rejects(generation.run(async () => {}), /release unconfirmed/);
  } finally { await f.close(); }
});
