import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { setup } from "./helpers/taskAuthoringFixture.ts";
import { HumanReviewProofStore } from "../src/server/orchestration/humanReviewProof.ts";
import { LocalProjectSetup } from "../src/server/orchestration/projectSetup.ts";
import { LocalProjectConfiguration } from "../src/server/orchestration/projectConfiguration.ts";
import { MasterConversationAuthority } from "../src/server/orchestration/masterConversations.ts";
import { FileScheduler } from "../src/server/orchestration/scheduler.ts";
import { openTask3AuthoringStartup } from "../src/server/orchestration/task3AuthoringStartup.ts";
import { initializeTask3Store, withTask3StartupStores } from "../src/server/orchestration/task3StoreOpening.ts";

async function fixture(t: TestContext) {
  const f = await setup();
  t.after(() => f.close());
  await f.tasks.close();
  const project = await LocalProjectSetup.open(join(f.root, "settings"), [f.repo]);
  const p = await project.preview({ id: "docs-project", title: "Docs", project: "fixture",
    repository: f.repo, vault: f.vault, executable: process.execPath, allowedPaths: ["docs"],
    astra: f.config.astra, sol: f.config.sol, verification: f.config.verification, maxAttempts: 1, timeLimitMinutes: 5 });
  await project.save(p.settings, p.hash, randomUUID());
  return LocalProjectConfiguration.open(project);
}

test("Task3 opens four stores under one settings writer and keeps missing keys on hold", async t => {
  const configuration = await fixture(t);
  const { root } = configuration.setup, authoring = join(root, "authoring");
  // Reopen an existing planning store without needing the Windows first-use guard.
  await HumanReviewProofStore.open(join(authoring, "task3-planning-requests"), 100_000);
  const turnRoot = join(root, "turns"), masterId = "master";
  const conversations = new MasterConversationAuthority({ root: join(root, "conversations"), turnRoot, masterId,
    scheduler: new FileScheduler(join(root, "scheduler.jsonl")) });
  const open = () => openTask3AuthoringStartup({ configuration, conversations, masterId, turnRoot,
    assertWritable: () => {}, legacyPlanner: { record: async () => assert.fail(), savedDraftView: async () => assert.fail() },
    planning: { root, conversations: () => conversations, createAdapter: () => assert.fail("no provider during startup") } });
  const history = t.mock.method(configuration, "history");
  const idle = t.mock.method(configuration.setup, "assertIdle");
  const startup = await open();
  assert.ok(startup.planningService);
  await startup.close();
  assert.equal(history.mock.callCount(), 1);
  assert.equal(idle.mock.callCount(), 1);
  assert.equal(await configuration.writerHeld(), false);
  const key = join(authoring, "task3-execution", "registration-proofs", "server-signing-key");
  await unlink(key);
  await assert.rejects(open(), { code: "ENOENT" });
  await assert.rejects(readFile(key), { code: "ENOENT" });
  assert.equal(await configuration.writerHeld(), false);
  assert.equal(history.mock.callCount(), 2);
});

test("the startup writer cannot admit other settings operations, other instances or delayed opens", async t => {
  const configuration = await fixture(t);
  const other = await LocalProjectConfiguration.openExisting(configuration.setup);
  const lock = join(configuration.setup.root, "configuration-writer.lock");
  const gate = Promise.withResolvers<void>();
  let later!: Promise<unknown>;
  const denied = async () => assert.fail("must not reuse a different or expired settings writer");
  await withTask3StartupStores(configuration, async () => {
    assert.equal(await configuration.writerHeld(), true);
    await assert.rejects(configuration.withStableHistory(denied), { code: "EEXIST" });
    await assert.rejects(initializeTask3Store(other, denied), { code: "EEXIST" });
    later = gate.promise.then(() => initializeTask3Store(configuration, denied));
  });
  await writeFile(lock, "unrelated writer", { flag: "wx" });
  gate.resolve();
  await assert.rejects(later, { code: "EEXIST" });
  await assert.rejects(withTask3StartupStores(configuration, denied), { code: "EEXIST" });
  assert.equal(await readFile(lock, "utf8"), "unrelated writer");
});
