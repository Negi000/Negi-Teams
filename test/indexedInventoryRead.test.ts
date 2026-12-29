import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { decodeIndexedInventoryRead, IndexedInventoryRead, type IndexedInventoryRegistration,
  type InventoryReadOrder, type InventoryStageRead } from "../src/server/orchestration/indexedInventoryRead.ts";
import { MasterConversationAuthority, MasterConversationHeldError } from "../src/server/orchestration/masterConversations.ts";
import { MasterConversationInventory } from "../src/server/orchestration/masterConversationInventory.ts";
import { masterStorageReadyForShutdown, masterStorageTicket } from "../src/server/orchestration/masterStorageGuard.ts";
import { RuntimeJournalInventory } from "../src/server/orchestration/runtimeJournalInventory.ts";
import { FileScheduler, type SchedulerEvent } from "../src/server/orchestration/scheduler.ts";

const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const windows = { skip: process.platform !== "win32" };
const registration: IndexedInventoryRegistration = { root: "fixture-root", masterId: "master",
  context: { turnRoot: "fixture-turns", schedulerPath: "fixture-scheduler" } };
const requestId = "11111111-1111-4111-8111-111111111111";
function envelope(stageRequest: InventoryStageRead = { action: "audit" }, order: InventoryReadOrder = "runtime-stage") {
  return { schema: "negi-inventory-read-batch-result/1", ...registration, order, stageRequest,
    runtime: { schema: "negi-runtime-result/1", action: "audit", head: { seq: 1, sha256: "a".repeat(64) },
      state: "clean", missing: [], schedulerSha256: "b".repeat(64), schedulerBytes: 0, schedulerPresent: false, artifactCount: 0 },
    stage: { schema: "negi-master-inventory-result/1", action: stageRequest.action, masterId: "master", head: { seq: 0, sha256: "c".repeat(64) },
      state: "clean", artifactCount: 0, missing: [], ...(stageRequest.action === "latestStage" ? { requestId: stageRequest.requestId, latest: null } : {}) } };
}
const encoded = (value: unknown) => JSON.stringify(value) + "\n";

test("paired read decoder rejects wrong registration, order, selector, nested schema and noncanonical bytes", () => {
  const normal = envelope();
  assert.equal(decodeIndexedInventoryRead(encoded(normal), registration, { action: "audit" }, "runtime-stage").runtime.head.seq, 1);
  for (const patch of [
    { root: "another-root" }, { masterId: "another-master" }, { context: { ...registration.context, schedulerPath: "another-scheduler" } },
    { order: "stage-runtime" }, { stageRequest: { action: "latestStage", requestId } }, { unexpected: true },
    { runtime: { ...normal.runtime, action: "adopt" } }, { stage: { ...normal.stage, masterId: "another-master" } },
    { stage: { ...normal.stage, head: { ...normal.stage.head, seq: 1 } } }, { runtime: { ...normal.runtime, state: "pending" } }
  ]) assert.throws(() => decodeIndexedInventoryRead(encoded({ ...normal, ...patch }), registration, { action: "audit" }, "runtime-stage"));
  for (const output of [JSON.stringify(normal), JSON.stringify(normal, null, 2) + "\n", encoded(normal) + "\n", "null\n"])
    assert.throws(() => decodeIndexedInventoryRead(output, registration, { action: "audit" }, "runtime-stage"));
});

test("paired latest decoder keeps signed pending bytes and enforces request, path and artifact digest", () => {
  const selection = { action: "latestStage" as const, requestId }, row = envelope(selection, "stage-runtime");
  const path = requestId + "/00-requested.json", bytes = "署名済みの保存途中\n";
  const stage = { ...row.stage, head: { seq: 1, sha256: "c".repeat(64) }, artifactCount: 1, state: "pending", missing: [path],
    latest: { relativePath: path, bytes, artifactSha256: hash(bytes) } };
  const read = (value: unknown) => decodeIndexedInventoryRead(encoded({ ...row, stage: value }), registration, selection, "stage-runtime");
  assert.equal((read(stage).stage as { latest: { bytes: string } }).latest.bytes, bytes);
  for (const patch of [{ requestId: randomUUID() }, { missing: [path, path] }, { state: "clean" },
    { latest: { ...stage.latest, bytes: "changed" } }, { latest: { ...stage.latest, relativePath: randomUUID() + "/00-requested.json" } },
    { latest: { ...stage.latest, unknown: true } }]) assert.throws(() => read({ ...stage, ...patch }));
});

async function fixture(run: (f: Awaited<ReturnType<typeof setup>>) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "negi-inventory-read-"));
  try { await run(await setup(dir)); } finally { await rm(dir, { recursive: true, force: true }); }
}
async function setup(dir: string) {
  const cwd = join(dir, "checkout"), root = join(dir, "authority"), turnRoot = join(dir, "turns"), schedulerPath = join(dir, "scheduler.jsonl");
  await mkdir(cwd); await mkdir(turnRoot);
  const scheduler = new FileScheduler(schedulerPath), defaults = { root, turnRoot, masterId: "master", scheduler };
  await new MasterConversationAuthority(defaults).assertIdle(cwd); await scheduler.ensureSubscriptionConfiguration();
  const stage = new MasterConversationInventory({ root, masterId: "master", recoveryContext: { turnRoot, schedulerPath } }); await stage.initialize();
  const runtime = new RuntimeJournalInventory({ root, turnRoot, schedulerPath }), preview = await runtime.previewBaseline();
  await runtime.adoptBaseline({ decisionId: randomUUID(), expectedProofSha256: preview.proofSha256 });
  return { dir, cwd, root, turnRoot, schedulerPath, stage, runtime,
    reader: new IndexedInventoryRead({ ...defaults, schedulerPath }),
    authority: new MasterConversationAuthority({ ...defaults, stageStorage: "indexed", runtimeStorage: "indexed" }) };
}

test("startup holds one native guard through independent audits and releases it on rejection", windows, async () => fixture(async f => {
  const original = await readFile(f.schedulerPath);
  await f.runtime.withStartupInspection(async () => {
    const ticket = masterStorageTicket(f.root);
    assert.ok(ticket);
    assert.equal((await f.runtime.audit()).state, "clean");
    let inspected = false;
    await f.authority.assertStartupSafe(f.cwd, state => {
      assert.ok(state);
      assert.deepEqual(masterStorageTicket(f.root), ticket);
      inspected = true;
    });
    assert.ok(inspected);
  });
  assert.ok(masterStorageReadyForShutdown());
  await assert.rejects(f.runtime.withStartupInspection(async () => {
    assert.equal((await f.runtime.audit()).state, "clean");
    await writeFile(f.schedulerPath, Buffer.concat([original, Buffer.from("partial")]));
    await f.authority.assertStartupSafe(f.cwd);
  }), MasterConversationHeldError);
  assert.ok(masterStorageReadyForShutdown());
  assert.deepEqual(await readFile(f.schedulerPath), Buffer.concat([original, Buffer.from("partial")]));
}));

test("native paired reads match standalone signed audits, preserve bytes and report pending without repair", windows, async () => fixture(async f => {
  const files = [f.stage.databasePath, f.runtime.databasePath, f.runtime.registrationPath, f.schedulerPath, join(f.root, "signing-key.json")];
  const original = await Promise.all(files.map(path => readFile(path)));
  assert.deepEqual(await f.reader.audit(), { runtime: await f.runtime.audit(), stage: await f.stage.audit() });
  for (const order of ["runtime-stage", "stage-runtime"] as const)
    assert.deepEqual(await f.reader.latestStage(requestId, order), { runtime: await f.runtime.audit(), stage: await f.stage.latestStage(requestId) });
  assert.deepEqual(await Promise.all(files.map(path => readFile(path))), original);
  const event: SchedulerEvent = { key: "batch-pending-capacity", at: new Date().toISOString(), action: { type: "set_capacity",
    capacity: { maxConcurrent: 2, planners: 1, workers: 1 }, sourceRef: "途中保存の読取" } };
  const previous = await readFile(f.schedulerPath);
  await f.runtime.schedulerJournal().appendIntent({ path: f.schedulerPath, previousBytes: previous.toString(), bytes: encoded(event), event });
  const pending = await Promise.all(files.map(path => readFile(path))), snapshot = await f.reader.audit();
  assert.equal(snapshot.runtime.state, "pending"); assert.deepEqual(snapshot.runtime.missing, ["scheduler"]);
  assert.equal(snapshot.stage.state, "clean"); await assert.rejects(f.authority.assertStorageCompatible(), MasterConversationHeldError);
  assert.deepEqual(await Promise.all(files.map(path => readFile(path))), pending);
  const registrationBytes = await readFile(f.runtime.registrationPath);
  await writeFile(f.runtime.registrationPath, registrationBytes.toString().replace(/"signature":"[0-9a-f]/, '"signature":"z'));
  const tampered = await Promise.all(files.map(path => readFile(path)));
  await assert.rejects(f.reader.audit()); assert.deepEqual(await Promise.all(files.map(path => readFile(path))), tampered);
}));

test("paired reader never creates a missing authority and freezes caller registration", windows, async () => {
  const dir = await mkdtemp(join(tmpdir(), "negi-inventory-missing-"));
  try {
    const options = { root: join(dir, "absent"), turnRoot: join(dir, "turns"), schedulerPath: join(dir, "scheduler.jsonl"), masterId: "master" };
    const reader = new IndexedInventoryRead(options); options.root = join(dir, "other");
    await assert.rejects(reader.audit()); assert.deepEqual(await readdir(dir), []);
    await assert.rejects(lstat(options.root), { code: "ENOENT" });
    assert.throws(() => new IndexedInventoryRead({ ...options, root: "relative" }));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("paired empty status performs fresh reverse closing read and holds on drift or inspection failure", windows, async () => fixture(async f => {
  const original = IndexedInventoryRead.prototype.latestStage, orders: InventoryReadOrder[] = [];
  let mode: "normal" | "drift" | "failure" = "normal";
  IndexedInventoryRead.prototype.latestStage = async function (id, order) {
    orders.push(order); const result = await original.call(this, id, order);
    if (order === "stage-runtime" && mode === "failure") throw Error("fixture closing read failed");
    if (order === "stage-runtime" && mode === "drift") result.runtime.head.sha256 = "d".repeat(64);
    return result;
  };
  const before = await readFile(f.runtime.databasePath);
  try {
    assert.equal(await f.authority.status(requestId), null); assert.deepEqual(orders.splice(0), ["runtime-stage", "stage-runtime"]);
    for (mode of ["drift", "failure"]) {
      await assert.rejects(f.authority.status(requestId), MasterConversationHeldError);
      assert.deepEqual(orders.splice(0), ["runtime-stage", "stage-runtime"]);
    }
    assert.deepEqual(await readFile(f.runtime.databasePath), before);
  } finally { IndexedInventoryRead.prototype.latestStage = original; }
}));

test("startup and resident bracket each local observation with fresh native audits and retain closing drift", windows, async () => fixture(async f => {
  const files = [f.stage.databasePath, f.runtime.databasePath, f.schedulerPath, join(f.root, "signing-key.json")];
  const originalBytes = await Promise.all(files.map(path => readFile(path)));
  const registrationBytes = await readFile(f.runtime.registrationPath, "utf8");
  const registration = JSON.parse(registrationBytes); registration.signature = "0".repeat(64);
  const changed = JSON.stringify(registration) + "\n";
  // Indexed authority creates its own journal-bound scheduler. Instrument that
  // actual reader rather than the unbound scheduler supplied to the fixture.
  const scheduler = (f.authority as unknown as { options: { scheduler: FileScheduler } }).options.scheduler;
  const audit = IndexedInventoryRead.prototype.audit, inspectStableState = scheduler.inspectStableState.bind(scheduler);
  let audits = 0, closingInspections = 0;
  IndexedInventoryRead.prototype.audit = async function () { audits++; return audit.call(this); };
  try {
    await f.authority.assertStartupSafe(f.cwd); assert.equal(audits, 2);
    assert.deepEqual(await f.authority.resident(f.cwd), { current: null, turns: [] }); assert.equal(audits, 4);
    // The raw conversation snapshot is unchanged. Only the fresh closing native
    // audit can reject this external registration edit during the idle scan.
    scheduler.inspectStableState = async (...args: Parameters<FileScheduler["inspectStableState"]>) => {
      await inspectStableState(...args);
      if (++closingInspections === 1) await writeFile(f.runtime.registrationPath, changed);
    };
    await assert.rejects(f.authority.resident(f.cwd), MasterConversationHeldError);
    assert.equal(closingInspections, 1); assert.equal(audits, 6);
    // A later observation must inspect again, rather than reuse a prior result.
    await assert.rejects(f.authority.assertStartupSafe(f.cwd), MasterConversationHeldError);
    assert.equal(audits, 7);
    assert.equal(await readFile(f.runtime.registrationPath, "utf8"), changed);
    assert.deepEqual(await Promise.all(files.map(path => readFile(path))), originalBytes);
  } finally { IndexedInventoryRead.prototype.audit = audit; scheduler.inspectStableState = inspectStableState; }
}));
