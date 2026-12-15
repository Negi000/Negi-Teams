import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { MasterConversationAuthority } from "../src/server/orchestration/masterConversations.ts";
import { MasterConversationInventory } from "../src/server/orchestration/masterConversationInventory.ts";
import { RuntimeJournalInventory } from "../src/server/orchestration/runtimeJournalInventory.ts";
import { scheduledMasterTurns } from "../src/server/orchestration/masterTurnAdmission.ts";
import { FileScheduler } from "../src/server/orchestration/scheduler.ts";
import { IndexedInventoryRead } from "../src/server/orchestration/indexedInventoryRead.ts";

const masterId = "master";
const model = "fixture-model";
const effort = "medium";
const text = "Read this recorded request only";

interface Fixture {
  dir: string;
  cwd: string;
  root: string;
  turnRoot: string;
  schedulerPath: string;
  scheduler: FileScheduler;
  runtime: RuntimeJournalInventory;
  authority: MasterConversationAuthority;
  admission(requestId: string, ownerId?: string): ReturnType<typeof scheduledMasterTurns>;
  expected: { text: string; cwd: string; model: string; effort: string };
}

async function treeBytes(root: string): Promise<Map<string, Buffer>> {
  const files = new Map<string, Buffer>();
  const visit = async (directory: string, prefix = "") => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name), relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await visit(path, relative);
      else {
        assert.ok(entry.isFile(), `fixture unexpectedly contains a non-file entry: ${relative}`);
        files.set(relative, await readFile(path));
      }
    }
  };
  await visit(root);
  return files;
}

async function withIndexedFixture(run: (fixture: Fixture) => Promise<void>): Promise<void> {
  const temporaryRoot = resolve(tmpdir()), dir = await mkdtemp(join(temporaryRoot, "negi-recorded-turn-"));
  try {
    assert.match(dir, /^D:[\\/]/i, "indexed native-storage fixture requires the D-isolated TEMP/TMP wrapper");
    const cwd = join(dir, "checkout"), root = join(dir, "authority"), turnRoot = join(dir, "turns");
    const schedulerPath = join(dir, "scheduler.jsonl");
    await mkdir(cwd); await mkdir(turnRoot);
    await new MasterConversationAuthority({ root, turnRoot, masterId, scheduler: new FileScheduler(schedulerPath) }).assertIdle(cwd);
    const stage = new MasterConversationInventory({ root, masterId,
      recoveryContext: { turnRoot, schedulerPath } });
    await stage.initialize();
    const runtime = new RuntimeJournalInventory({ root, turnRoot, schedulerPath });
    const baseline = await runtime.previewBaseline();
    const adopted = await runtime.adoptBaseline({ decisionId: randomUUID(), expectedProofSha256: baseline.proofSha256 });
    assert.equal(adopted.state, "clean");
    const scheduler = new FileScheduler(schedulerPath, { journal: runtime.schedulerJournal() });
    const authority = new MasterConversationAuthority({ root, turnRoot, masterId, scheduler,
      stageStorage: "indexed", runtimeStorage: "indexed" });
    await authority.assertStorageCompatible();
    await run({ dir, cwd, root, turnRoot, schedulerPath, scheduler, runtime, authority,
      admission: (requestId, ownerId = masterId) => scheduledMasterTurns({ root: turnRoot, masterId: ownerId,
        scheduler, workId: `master-${requestId}`, requestedAt: new Date().toISOString(), journal: runtime.turnJournal() }),
      expected: { text, cwd, model, effort } });
  } finally {
    assert.equal(dirname(resolve(dir)), temporaryRoot); assert.ok(basename(dir).startsWith("negi-recorded-turn-"));
    await rm(dir, { recursive: true, force: true });
  }
}

async function recordTerminal(fixture: Fixture, status: "completed" | "failed" | "interrupted", ownerId = masterId) {
  // Create deterministic local journal evidence through the actual admission API; no provider process is started.
  const requestId = randomUUID(), turnId = `turn-${status}-${requestId}`;
  const lease = await fixture.admission(requestId, ownerId).reserve({ ...fixture.expected, threadId: "fixture-thread" });
  await lease.dispatching();
  await lease.bind(turnId);
  const finalText = status === "interrupted" ? null : `${status} fixture response`;
  await lease.complete({ turnId, status, finalText, contextInputTokens: 1, contextWindow: 32, lastUsage: null });
  return { requestId, finalText };
}

test("indexed recorded turn returns completed, failed, interrupted and not-sent status without writes", {
  skip: process.platform !== "win32", timeout: 120_000,
}, async () => withIndexedFixture(async fixture => {
  for (const status of ["completed", "failed", "interrupted"] as const) {
    const { requestId, finalText } = await recordTerminal(fixture, status);
    const before = await treeBytes(fixture.dir);
    assert.deepEqual(await fixture.authority.recordedTurn(requestId, fixture.expected), {
      phase: status, text: finalText ?? "",
    });
    assert.deepEqual(await treeBytes(fixture.dir), before, `reading ${status} evidence must preserve all indexed bytes`);
  }

  const requestId = randomUUID();
  const lease = await fixture.admission(requestId).reserve({ ...fixture.expected, threadId: "fixture-thread" });
  await lease.cancelBeforeDispatch();
  const before = await treeBytes(fixture.dir);
  assert.deepEqual(await fixture.authority.recordedTurn(requestId, fixture.expected), { phase: "not-sent", text: "" });
  assert.deepEqual(await treeBytes(fixture.dir), before, "reading not-sent evidence must preserve all indexed bytes");
}));

test("indexed recorded turn distinguishes absent requests from retained running claims", {
  skip: process.platform !== "win32", timeout: 120_000,
}, async () => withIndexedFixture(async fixture => {
  const absentId = randomUUID(), beforeAbsent = await treeBytes(fixture.dir);
  assert.equal(await fixture.authority.recordedTurn(absentId, fixture.expected), null);
  assert.deepEqual(await treeBytes(fixture.dir), beforeAbsent);

  const requestId = randomUUID(), lease = await fixture.admission(requestId).reserve({ ...fixture.expected, threadId: "fixture-thread" });
  await lease.dispatching(); await lease.bind(`turn-running-${requestId}`);
  assert.equal((await fixture.scheduler.read()).state?.entries.find(row => row.work.id === `master-${requestId}`)?.status, "running");
  const beforeRunning = await treeBytes(fixture.dir);
  assert.deepEqual(await fixture.authority.recordedTurn(requestId, fixture.expected), { phase: "needs-reconciliation", text: "" });
  assert.deepEqual(await treeBytes(fixture.dir), beforeRunning, "a retained running claim must remain unresolved and byte-identical");
}));

test("indexed recorded turn shares one scoped replay and rejects changes during its closing check", {
  skip: process.platform !== "win32", timeout: 120_000,
}, async () => withIndexedFixture(async fixture => {
  const { requestId, finalText } = await recordTerminal(fixture, "completed");
  const saved = await readFile(fixture.schedulerPath);
  const registration = await readFile(fixture.runtime.registrationPath);
  const sidecar = fixture.root + ".inventory.sqlite3-journal";
  let observations = 0, pairedAudits = 0, change: "ledger" | "registration" | "stage" | undefined;
  const scheduler = fixture.scheduler.usingTask3Step(async () => false, async read => {
    observations++;
    const result = await read();
    if (change === "ledger") await writeFile(fixture.schedulerPath, Buffer.concat([saved, Buffer.from("{}\n")]));
    if (change === "registration") {
      const value = JSON.parse(registration.toString("utf8"));
      value.signature = "0".repeat(64);
      await writeFile(fixture.runtime.registrationPath, JSON.stringify(value) + "\n");
    }
    if (change === "stage") await writeFile(sidecar, "unresolved sidecar");
    return result;
  });
  const authority = new MasterConversationAuthority({ root: fixture.root, turnRoot: fixture.turnRoot, masterId, scheduler,
    stageStorage: "indexed", runtimeStorage: "indexed" });
  const before = await treeBytes(fixture.dir);
  const audit = IndexedInventoryRead.prototype.audit;
  IndexedInventoryRead.prototype.audit = function () { pairedAudits++; return audit.call(this); };
  try {
    assert.deepEqual(await authority.recordedTurn(requestId, fixture.expected), { phase: "completed", text: finalText });
    assert.equal(observations, 1);
    assert.equal(pairedAudits, 0);
    assert.deepEqual(await treeBytes(fixture.dir), before);
    change = "ledger";
    await assert.rejects(authority.recordedTurn(requestId, fixture.expected), /scheduler changed during Task3 read closing authentication/);
    await writeFile(fixture.schedulerPath, saved);
    assert.equal(observations, 2);
    change = "registration";
    // The protected-session helper redacts its native failure; the changed
    // marker must still withhold the entire recorded turn.
    await assert.rejects(authority.recordedTurn(requestId, fixture.expected), /runtime registration marker changed|Runtime stable read held/);
    await writeFile(fixture.runtime.registrationPath, registration);
    change = "stage";
    await assert.rejects(authority.recordedTurn(requestId, fixture.expected), /会話の保存記録を照合してください/);
    assert.equal(observations, 4);
    assert.equal(pairedAudits, 0);
  } finally {
    IndexedInventoryRead.prototype.audit = audit;
    await writeFile(fixture.schedulerPath, saved);
    await writeFile(fixture.runtime.registrationPath, registration);
    await unlink(sidecar).catch(error => { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; });
  }
  assert.deepEqual(await treeBytes(fixture.dir), before);
}));

test("recorded turn overlaps independent opening checks and drains a pending stage audit before rejecting", {
  skip: process.platform !== "win32", timeout: 120_000,
}, async () => withIndexedFixture(async fixture => {
  const { requestId, finalText } = await recordTerminal(fixture, "completed");
  const before = await treeBytes(fixture.dir);
  const stage = (fixture.authority as unknown as { stageInventory: MasterConversationInventory }).stageInventory;
  const observe = stage.observeAudit.bind(stage), inspect = FileScheduler.prototype.inspectStableState;
  const deferred = () => {
    let resolve!: () => void;
    const promise = new Promise<void>(done => { resolve = done; });
    return { promise, resolve };
  };
  let entered = deferred(), allowStage = deferred(), failScheduler = false, stageFinished = false, checks = 0;
  stage.observeAudit = async read => {
    if (++checks === 1) {
      await allowStage.promise;
      try { return await observe(read); } finally { stageFinished = true; }
    }
    return observe(read);
  };
  FileScheduler.prototype.inspectStableState = function (read, options) {
    entered.resolve();
    if (failScheduler) return Promise.reject(Error("fixture scheduler opening rejected"));
    return inspect.call(this, read, options);
  };
  let pending: Promise<unknown> | undefined;
  try {
    pending = fixture.authority.recordedTurn(requestId, fixture.expected);
    const overlap = await Promise.race([entered.promise.then(() => true), new Promise<boolean>(done => setTimeout(() => done(false), 2000))]);
    assert.equal(overlap, true, "scheduler opening must begin while the independent stage audit is pending");
    assert.equal(stageFinished, false);
    allowStage.resolve();
    assert.deepEqual(await pending, { phase: "completed", text: finalText });
    assert.equal(stageFinished, true);

    entered = deferred(); allowStage = deferred(); failScheduler = true; stageFinished = false; checks = 0;
    pending = fixture.authority.recordedTurn(requestId, fixture.expected);
    let settled = false;
    const rejection = assert.rejects(pending, /fixture scheduler opening rejected/).finally(() => { settled = true; });
    await entered.promise;
    await new Promise<void>(done => setImmediate(done));
    assert.equal(settled, false, "the storage guard must outlive the pending audit even when scheduler opening fails");
    allowStage.resolve();
    await rejection;
    assert.equal(stageFinished, true);
    failScheduler = false;
    assert.deepEqual(await fixture.authority.recordedTurn(requestId, fixture.expected), { phase: "completed", text: finalText });
  } finally {
    allowStage.resolve();
    await Promise.allSettled(pending ? [pending] : []);
    stage.observeAudit = observe;
    FileScheduler.prototype.inspectStableState = inspect;
  }
  assert.deepEqual(await treeBytes(fixture.dir), before);
}));

test("indexed recorded turn rejects mismatched original input and a different recorded owner without writes", {
  skip: process.platform !== "win32", timeout: 120_000,
}, async () => withIndexedFixture(async fixture => {
  const { requestId } = await recordTerminal(fixture, "completed");
  const otherCwd = join(fixture.dir, "other-checkout");
  await mkdir(otherCwd);
  const mismatches = [
    { ...fixture.expected, text: fixture.expected.text + " changed" },
    { ...fixture.expected, cwd: otherCwd },
    { ...fixture.expected, model: "other-model" },
    { ...fixture.expected, effort: "high" },
  ];
  for (const expected of mismatches) {
    const before = await treeBytes(fixture.dir);
    await assert.rejects(fixture.authority.recordedTurn(requestId, expected));
    assert.deepEqual(await treeBytes(fixture.dir), before, "refusing mismatched input must preserve indexed bytes");
  }

  // The foreign record uses a real indexed admission with a different owner.
  const foreign = await recordTerminal(fixture, "completed", "another-master");
  const beforeForeign = await treeBytes(fixture.dir);
  await assert.rejects(fixture.authority.recordedTurn(foreign.requestId, fixture.expected));
  assert.deepEqual(await treeBytes(fixture.dir), beforeForeign, "refusing a different owner must preserve indexed bytes");
}));

test("indexed recorded turn holds partial, tampered and scheduler-mismatched evidence without repairing it", {
  skip: process.platform !== "win32", timeout: 180_000,
}, async t => {
  for (const kind of ["partial", "tampered", "scheduler"] as const) {
    await t.test(`${kind} evidence`, async () => withIndexedFixture(async fixture => {
      const { requestId } = await recordTerminal(fixture, "completed");
      const workId = `master-${requestId}`, turn = join(fixture.turnRoot, workId);
      if (kind === "partial") await unlink(join(turn, "provider.json"));
      else if (kind === "tampered") {
        const path = join(turn, "outcome.json"), evidence = JSON.parse(await readFile(path, "utf8"));
        evidence.finalText = "tampered response";
        await writeFile(path, JSON.stringify(evidence) + "\n");
      } else {
        const original = await readFile(fixture.schedulerPath, "utf8"), changed = original.replace('"role":"astra"', '"role":"sol"');
        assert.notEqual(changed, original, "fixture must alter a real scheduler submission field");
        await writeFile(fixture.schedulerPath, changed);
      }
      const before = await treeBytes(fixture.dir);
      await assert.rejects(fixture.authority.recordedTurn(requestId, fixture.expected));
      assert.deepEqual(await treeBytes(fixture.dir), before, `${kind} evidence must be preserved byte-for-byte on refusal`);
    }));
  }
});
