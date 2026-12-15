import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { MasterConversationAuthority, MasterConversationHeldError } from "../src/server/orchestration/masterConversations.ts";
import { MasterConversationInventory } from "../src/server/orchestration/masterConversationInventory.ts";
import { RuntimeJournalInventory } from "../src/server/orchestration/runtimeJournalInventory.ts";
import { FileScheduler } from "../src/server/orchestration/scheduler.ts";
import { masterStorageTicket } from "../src/server/orchestration/masterStorageGuard.ts";

const native = { skip: process.platform !== "win32", timeout: 240_000 };
async function fixture(t: { diagnostic(message: string): void }, run: (f: Awaited<ReturnType<typeof setup>>) => Promise<void>) {
  const base = await realpath(tmpdir()), dir = await mkdtemp(join(base, "negi-stage-append-"));
  let success = false;
  try { await run(await setup(dir)); success = true; }
  finally {
    if (success) {
      assert.equal(await realpath(dir), resolve(dir));
      assert.equal((await lstat(dir)).isSymbolicLink(), false);
      assert.ok(dir.startsWith(base + "\\") || dir.startsWith(base + "/"));
      await rm(dir, { recursive: true, force: true });
    } else t.diagnostic("Retained stage append fixture: " + dir);
  }
}
async function setup(dir: string) {
  const cwd = join(dir, "checkout"), root = join(dir, "authority"), turnRoot = join(dir, "turns"), schedulerPath = join(dir, "scheduler.jsonl");
  await mkdir(cwd); await mkdir(turnRoot);
  const scheduler = new FileScheduler(schedulerPath), defaults = { root, turnRoot, masterId: "master", scheduler };
  await new MasterConversationAuthority(defaults).assertIdle(cwd);
  await scheduler.ensureSubscriptionConfiguration();
  const stage = new MasterConversationInventory({ root, masterId: "master", recoveryContext: { turnRoot, schedulerPath } });
  await stage.initialize();
  const runtime = new RuntimeJournalInventory({ root, turnRoot, schedulerPath }), preview = await runtime.previewBaseline();
  await runtime.adoptBaseline({ decisionId: randomUUID(), expectedProofSha256: preview.proofSha256 });
  const reopen = () => new MasterConversationAuthority({ ...defaults, stageStorage: "indexed", runtimeStorage: "indexed" });
  const request = { requestId: randomUUID(), masterId: "master", mode: "start" as const, oldThreadId: null,
    cwd, model: "fixture-model", effort: "medium", provider: "openai", settingsSha256: "a".repeat(64) };
  const identity = { threadId: "fixture-thread", requestedModel: request.model, resolvedModel: request.model, modelProvider: "openai", rerouted: false };
  return { cwd, root, turnRoot, schedulerPath, stage, runtime, reopen, authority: reopen(), request, identity };
}

test("indexed five-stage start reuses only local audited heads and preserves exact replay across provider I/O", native, async t => fixture(t, async f => {
  const inventory = (f.authority as unknown as { stageInventory: MasterConversationInventory }).stageInventory;
  const audit = inventory.audit.bind(inventory), baseline = inventory.ownerBaseline.bind(inventory), append = inventory.appendStageIntent.bind(inventory);
  let standaloneAudits = 0, standaloneBaselines = 0, providerCalls = 0;
  const heads: number[] = [];
  inventory.audit = async () => { standaloneAudits++; return audit(); };
  inventory.ownerBaseline = async owner => { standaloneBaselines++; return baseline(owner); };
  inventory.appendStageIntent = async input => {
    assert.ok(masterStorageTicket(f.root));
    heads.push(input.expectedHead.seq); return append(input);
  };
  const result = await f.authority.start(f.request, async mark => {
    providerCalls++;
    assert.equal(masterStorageTicket(f.root), undefined);
    await mark();
    assert.equal(masterStorageTicket(f.root), undefined);
    // A real independent indexed write is allowed while the provider's response
    // is pending. Later stages must admit the fresh runtime state, not reuse it.
    const scheduler = new FileScheduler(f.schedulerPath, { journal: f.runtime.schedulerJournal() });
    await scheduler.append({ key: "provider-io-capacity", at: new Date().toISOString(), action: { type: "set_capacity",
      capacity: { maxConcurrent: 3, planners: 1, workers: 2 }, sourceRef: "user:fixture" } });
    return f.identity;
  }, { resident: true });
  assert.equal(result.stage, "completed"); assert.equal(providerCalls, 1);
  assert.deepEqual(heads, [0, 1, 2, 3, 4]);
  // The acquisition and release baselines remain; the native append validates
  // its own exact owner/baseline before every commit without duplicate helpers.
  assert.equal(standaloneAudits, 1); assert.equal(standaloneBaselines, 2);
  const checked = await f.stage.audit();
  assert.equal(checked.state, "clean"); assert.equal(checked.artifactCount, 5); assert.equal(checked.head.seq, 5);
  assert.equal((await f.runtime.audit()).state, "clean");
  const path = join(f.root, "masters", "master", f.request.requestId);
  assert.deepEqual((await readdir(path)).sort(), ["00-requested.json", "01-old_idle.json", "02-start_dispatched.json", "03-bound.json", "04-completed.json"]);
  const files = [f.stage.databasePath, f.runtime.databasePath, ...["00-requested.json", "01-old_idle.json", "02-start_dispatched.json", "03-bound.json", "04-completed.json"].map(name => join(path, name))];
  const bytes = await Promise.all(files.map(file => readFile(file)));
  assert.deepEqual(await f.reopen().start(f.request, async () => { providerCalls++; throw Error("replayed provider"); }, { resident: true }), result);
  assert.equal(providerCalls, 1);
  assert.deepEqual(await Promise.all(files.map(file => readFile(file))), bytes);
  await assert.rejects(readFile(join(f.root, "masters", "master", "owner.lock")), { code: "ENOENT" });
}));

test("indexed post-provider stage drift is held without binding, cancellation materialization or resend", native, async t => fixture(t, async f => {
  let providerCalls = 0;
  const path = join(f.root, "masters", "master", f.request.requestId), dispatched = join(path, "02-start_dispatched.json");
  const changed = "external post-provider stage edit\n";
  let databaseBytes: Buffer;
  await assert.rejects(f.authority.start(f.request, async mark => {
    providerCalls++; await mark();
    assert.equal(masterStorageTicket(f.root), undefined);
    databaseBytes = await readFile(f.stage.databasePath);
    await writeFile(dispatched, changed);
    return f.identity;
  }, { resident: true }), MasterConversationHeldError);
  assert.equal(providerCalls, 1);
  assert.deepEqual((await readdir(path)).sort(), ["00-requested.json", "01-old_idle.json", "02-start_dispatched.json"]);
  assert.equal(await readFile(dispatched, "utf8"), changed);
  assert.deepEqual(await readFile(f.stage.databasePath), databaseBytes!);
  await assert.rejects(f.stage.audit());
  const owner = await readFile(join(f.root, "masters", "master", "owner.lock"));
  await assert.rejects(f.reopen().start(f.request, async () => { providerCalls++; return f.identity; }, { resident: true }), MasterConversationHeldError);
  assert.equal(providerCalls, 1);
  assert.deepEqual(await readFile(f.stage.databasePath), databaseBytes!);
  assert.deepEqual(await readFile(join(f.root, "masters", "master", "owner.lock")), owner);
  assert.equal(await readFile(dispatched, "utf8"), changed);
}));
