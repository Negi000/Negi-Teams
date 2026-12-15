import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { link, lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { RuntimeJournalInventory, decodeRuntimeInventoryAudit } from "../src/server/orchestration/runtimeJournalInventory.ts";
import { FileScheduler, reduceScheduler, schedulerCapacityUsage, versionedTaskRevisionWork, versionedTaskSchedulerEvent,
  type SchedulerEvent, type SchedulerSnapshot, type VersionedScheduledWork } from "../src/server/orchestration/scheduler.ts";
import { observeSchedulerRepair } from "../src/server/orchestration/runtimeSchedulerRepair.ts";
import { scheduledMasterTurns } from "../src/server/orchestration/masterTurnAdmission.ts";
import { masterStorageTicket, withMasterStorageGuard } from "../src/server/orchestration/masterStorageGuard.ts";
import { inspectStableRuntime } from "../src/server/orchestration/runtimeStableRead.ts";

const windows = { skip: process.platform !== "win32" };

test("stable runtime callback publishes only after native closing checks and releases on callback failure", windows, async () => fixture(async f => {
  const { admission } = await f.activate(), lease = await admission.reserve(f.request); await lease.cancelBeforeDispatch();
  const registration = { root: f.root, turnRoot: f.turnRoot, schedulerPath: f.schedulerPath };
  const snapshot = { path: f.schedulerPath, bytes: await readFile(f.schedulerPath, "utf8") };
  const before = await f.inventory.audit(), database = await readFile(f.inventory.databasePath);
  assert.equal(await inspectStableRuntime(registration, snapshot, async () => {
    await assert.rejects(writeFile(f.inventory.databasePath, database)); return "original callback result";
  }), "original callback result");
  await assert.rejects(inspectStableRuntime(registration, snapshot, async () => { throw Error("fixture inspection failure"); }), /fixture inspection failure/);
  assert.deepEqual(await f.inventory.audit(), before); await writeFile(f.inventory.databasePath, database);
}));

test("stable runtime callback cannot publish against changed physical scheduler evidence", windows, async () => fixture(async f => {
  const { admission } = await f.activate(), lease = await admission.reserve(f.request); await lease.cancelBeforeDispatch();
  const bytes = await readFile(f.schedulerPath), before = await f.inventory.audit(); let inspected = false;
  try {
    await assert.rejects(inspectStableRuntime({ root: f.root, turnRoot: f.turnRoot, schedulerPath: f.schedulerPath },
      { path: f.schedulerPath, bytes: bytes.toString("utf8") }, async () => {
        await writeFile(f.schedulerPath, Buffer.concat([bytes, Buffer.from(" ")])); inspected = true; return "must remain private";
      }));
    assert.equal(inspected, true);
  } finally { await writeFile(f.schedulerPath, bytes); }
  assert.deepEqual(await f.inventory.audit(), before);
}));

test("stable journal audits drain owned replay, expire after return and cannot swallow a snapshot mismatch", windows, async () => fixture(async f => {
  const { admission } = await f.activate(), lease = await admission.reserve(f.request); await lease.cancelBeforeDispatch();
  const journal = f.inventory.schedulerJournal(), snapshot = { path: f.schedulerPath, bytes: await readFile(f.schedulerPath, "utf8") };
  let entered!: () => void, release!: () => void, audits: Pick<import("../src/server/orchestration/scheduler.ts").SchedulerJournal, "audit" | "auditReplay"> | undefined;
  const inside = new Promise<void>(resolve => { entered = resolve; }), held = new Promise<void>(resolve => { release = resolve; });
  let finished = false;
  const reading = journal.stableRead!(snapshot, async scoped => {
    audits = scoped;
    void scoped.auditReplay!(snapshot, async () => { entered(); await held; });
    return "owned result";
  }).then(value => { finished = true; return value; });
  try {
    await inside; await new Promise(resolve => setImmediate(resolve)); assert.equal(finished, false);
    release(); assert.equal(await reading, "owned result");
    await assert.rejects(audits!.audit({ ...snapshot, state: null, events: [] }), /expired/);
    await assert.rejects(journal.stableRead!(snapshot, async scoped => {
      await assert.rejects(scoped.audit({ ...snapshot, bytes: snapshot.bytes + " ", state: null, events: [] }), /snapshot changed/);
      return "must not publish a caught mismatch";
    }), /snapshot changed/);
    await assert.rejects(journal.stableRead!(snapshot, async scoped => {
      await assert.rejects(scoped.auditReplay!(snapshot, async () => { throw null; }), error => error === null);
      return "must not publish a caught falsy failure";
    }), /protected replay rejected/);
  } finally { release(); await reading; }
  assert.equal((await f.inventory.audit()).state, "clean");
}));

test("stable journal preparation cannot inspect after native opening rejects the original index", windows, async () => fixture(async f => {
  const { admission } = await f.activate(), lease = await admission.reserve(f.request); await lease.cancelBeforeDispatch();
  const journal = f.inventory.schedulerJournal(), snapshot = { path: f.schedulerPath, bytes: await readFile(f.schedulerPath, "utf8") };
  const database = await readFile(f.inventory.databasePath), before = await f.inventory.audit(); let prepared = false, inspected = false;
  try {
    await sql(f.inventory.databasePath, "UPDATE events SET signature='" + "0".repeat(64) + "' WHERE seq=1;");
    await assert.rejects(journal.stableRead!(snapshot, async audits => {
      await audits.auditReplay!(snapshot, async () => { prepared = true; }); inspected = true;
    }));
    assert.equal(prepared, true); assert.equal(inspected, false);
  } finally { await writeFile(f.inventory.databasePath, database); }
  assert.deepEqual(await f.inventory.audit(), before);
}));

test("stable runtime read rejects foreign registration, unknown fields and malformed request bounds before inspection", windows, async () => fixture(async f => {
  const { admission } = await f.activate(), lease = await admission.reserve(f.request); await lease.cancelBeforeDispatch();
  const before = await f.inventory.audit();
  for (const patch of [{ schema: "other" }, { requestId: "not-an-owned-request" }, { extra: true },
    { schedulerBytes: true }, { schedulerBytes: -1 }, { schedulerSha256: "0".repeat(64) },
    { context: { turnRoot: f.turnRoot, schedulerPath: f.schedulerPath, foreign: true } }, { extra: "x".repeat(100001) }]) {
    let inspected = false;
    await assert.rejects(stableSession(f, async () => { inspected = true; }, "confirm\n", patch));
    assert.equal(inspected, false);
  }
  assert.deepEqual(await f.inventory.audit(), before);
}));

async function stableSession(f: Awaited<ReturnType<typeof setup>>, between: () => Promise<void>,
  frame = "confirm\n", patch: Record<string, unknown> = {}) {
  return withMasterStorageGuard(f.root, async () => {
    const bytes = await readFile(f.schedulerPath), requestId = randomUUID();
    const request = { schema: "negi-runtime-read-session/1", requestId, root: f.root,
      context: { turnRoot: f.turnRoot, schedulerPath: f.schedulerPath }, schedulerSha256: hash(bytes), schedulerBytes: bytes.length,
      storageTicket: masterStorageTicket(f.root), ...patch };
    return new Promise<ReturnType<typeof decodeRuntimeInventoryAudit>[]>((accept, reject) => {
      const child = spawn("python", ["-B", resolve("scripts/negi_runtime_read_session.py")], {
        windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
      const timer = setTimeout(() => { failure ??= Error("session deadline"); child.kill(); }, 20_000);
      let pending = "", size = 0, failure: Error | null = null, continuing: Promise<void> | undefined;
      const phases: string[] = [], audits: ReturnType<typeof decodeRuntimeInventoryAudit>[] = [];
      child.stdout.setEncoding("utf8"); child.stderr.resume();
      child.stdout.on("data", (chunk: string) => {
        size += Buffer.byteLength(chunk); if (size > 16_000) { failure ??= Error("session output bound"); child.kill(); return; }
        pending += chunk;
        let end: number;
        while ((end = pending.indexOf("\n")) >= 0) {
          const line = pending.slice(0, end); pending = pending.slice(end + 1);
          try {
            const row = JSON.parse(line);
            assert.equal(JSON.stringify(row), line); assert.equal(row.schema, request.schema); assert.equal(row.requestId, requestId);
            assert.deepEqual(Object.keys(row).sort(), ["audit", "phase", "requestId", "schema"]);
            assert.equal(row.phase, phases.length ? "closed" : "opened");
            assert.ok(phases.length < 2); phases.push(row.phase); audits.push(decodeRuntimeInventoryAudit(row.audit));
            if (row.phase === "opened") {
              continuing = Promise.resolve().then(between).then(() => { child.stdin.end(frame); }, error => {
                failure ??= error instanceof Error ? error : Error("session inspection rejected"); child.stdin.end();
              });
            }
          } catch (error) { failure ??= error instanceof Error ? error : Error("session output invalid"); child.kill(); }
        }
      });
      child.on("error", error => { failure ??= error; }); child.stdin.on("error", error => { failure ??= error; });
      child.on("close", code => {
        clearTimeout(timer);
        void Promise.resolve(continuing).then(() => {
          if (failure) throw failure;
          assert.equal(code, 0, "session held"); assert.equal(pending, ""); assert.deepEqual(phases, ["opened", "closed"]);
          assert.deepEqual(audits[0], audits[1]); accept(audits);
        }).catch(reject);
      });
      child.stdin.write(JSON.stringify(request) + "\n");
    });
  });
}

test("stable runtime read keeps its original DB protected and releases it after fresh closing evidence", windows, async () => fixture(async f => {
  const { admission } = await f.activate(), lease = await admission.reserve(f.request); await lease.cancelBeforeDispatch();
  const expected = await f.inventory.audit(), database = await readFile(f.inventory.databasePath);
  const audits = await stableSession(f, async () => {
    await assert.rejects(writeFile(f.inventory.databasePath, database), "native read handle must deny another writer");
    assert.deepEqual(await readFile(f.inventory.databasePath), database);
  });
  assert.deepEqual(audits, [expected, expected]); assert.deepEqual(await f.inventory.audit(), expected);
  // The helper must release its native handle, not merely publish its frame.
  await writeFile(f.inventory.databasePath, database); assert.deepEqual(await f.inventory.audit(), expected);
}));

for (const target of ["scheduler", "turn", "registration"] as const) {
  test("stable runtime read freshly rejects changed " + target + " evidence", windows, async () => fixture(async f => {
    const { admission } = await f.activate(), lease = await admission.reserve(f.request); await lease.cancelBeforeDispatch();
    const path = target === "scheduler" ? f.schedulerPath : target === "turn" ? join(f.turnRoot, lease.workId, "request.json") : f.inventory.registrationPath;
    const before = await readFile(path), database = await readFile(f.inventory.databasePath); let changed = false;
    try { await assert.rejects(stableSession(f, async () => { await writeFile(path, Buffer.concat([before, Buffer.from(" ")])); changed = true; })); }
    finally { await writeFile(path, before); }
    assert.equal(changed, true, "opening succeeded and physical evidence changed before confirmation");
    assert.deepEqual(await readFile(f.inventory.databasePath), database); assert.equal((await f.inventory.audit()).state, "clean");
  }));
}

for (const frame of ["", "confirm\nconfirm\n", "confirm\nextra", "abort\n"]) {
  test("stable runtime read rejects missing, duplicate or foreign confirmation " + JSON.stringify(frame), windows, async () => fixture(async f => {
    const { admission } = await f.activate(), lease = await admission.reserve(f.request); await lease.cancelBeforeDispatch();
    const before = await f.inventory.audit(); let opened = false;
    await assert.rejects(stableSession(f, async () => { opened = true; }, frame)); assert.equal(opened, true);
    assert.deepEqual(await f.inventory.audit(), before);
  }));
}

const hash = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const observation = { turnId: "turn", status: "completed", finalText: "Known response", contextInputTokens: 1,
  contextWindow: 100, lastUsage: { inputTokens: 1, outputTokens: 1 } };
async function fixture(run: (f: Awaited<ReturnType<typeof setup>>) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "negi-runtime-index-"));
  try { await run(await setup(dir)); } finally { await rm(dir, { recursive: true, force: true }); }
}
async function setup(dir: string) {
  const root = join(dir, "authority"), turnRoot = join(dir, "turns"), cwd = join(dir, "checkout"), schedulerPath = join(dir, "scheduler.jsonl");
  await mkdir(join(root, "masters", "master"), { recursive: true }); await mkdir(turnRoot); await mkdir(cwd);
  await writeFile(join(root, "signing-key.json"), JSON.stringify({ schemaVersion: "negi-master-conversation-key/1", key: randomBytes(32).toString("hex") }) + "\n");
  await withMasterStorageGuard(root, async () => {});
  const inventory = new RuntimeJournalInventory({ root, turnRoot, schedulerPath });
  const request = { cwd, model: "fixture", effort: "low", threadId: "thread", text: "Read the request" };
  const activate = async () => {
    const preview = await inventory.previewBaseline(), decision = { decisionId: randomUUID(), expectedProofSha256: preview.proofSha256 };
    assert.equal((await inventory.adoptBaseline(decision)).state, "clean");
    const scheduler = new FileScheduler(schedulerPath, { journal: inventory.schedulerJournal() });
    return { preview, decision, scheduler, admission: scheduledMasterTurns({ root: turnRoot, masterId: "master", scheduler, journal: inventory.turnJournal() }) };
  };
  return { dir, root, turnRoot, cwd, schedulerPath, inventory, request, activate };
}
async function sql(path: string, command: string) {
  await new Promise<void>((accept, reject) => {
    const child = spawn("python", ["-B", "-c", "import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); c.executescript(sys.stdin.read()); c.close()", path], { windowsHide: true, stdio: ["pipe", "ignore", "pipe"] });
    let error = ""; child.stderr.on("data", bytes => { error += bytes; }); child.on("error", reject); child.on("close", code => code === 0 ? accept() : reject(Error(error))); child.stdin.end(command);
  });
}
async function rawRequest(f: Awaited<ReturnType<typeof setup>>, extra: Record<string, unknown>, patch?: string, frames = "") {
  return withMasterStorageGuard(f.root, async () => {
    const { masterStorageTicket } = await import("../src/server/orchestration/masterStorageGuard.ts");
    return new Promise<string>((accept, reject) => {
      const args = patch ? ["-B", "-c", "import sys; sys.path.insert(0,sys.argv[1]); import negi_runtime_inventory as m\n" + patch + "\nm.main()", resolve("scripts")]
        : ["-B", resolve("scripts/negi_runtime_inventory.py")];
      const child = spawn("python", args, { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
      let output = "", error = ""; child.stdout.on("data", bytes => { output += bytes; }); child.stderr.on("data", bytes => { error += bytes; });
      child.on("error", reject); child.on("close", code => code === 0 ? accept(output) : reject(Error(error)));
      child.stdin.end(JSON.stringify({ root: f.root, context: { turnRoot: f.turnRoot, schedulerPath: f.schedulerPath }, storageTicket: masterStorageTicket(f.root), ...extra }) + frames);
    });
  }, { createIfMissing: false });
}

const repairAt = "2026-10-10T00:00:00.000Z";
async function pendingCapacity(f: Awaited<ReturnType<typeof setup>>) {
  const { scheduler } = await f.activate(); await scheduler.ensureSubscriptionConfiguration();
  const before = await readFile(f.schedulerPath);
  const event: SchedulerEvent = { key: "repair-capacity", at: repairAt, action: { type: "set_capacity",
    capacity: { maxConcurrent: 2, planners: 1, workers: 1 }, sourceRef: "途中保存の復元" } };
  const bytes = Buffer.from(JSON.stringify(event) + "\n");
  await f.inventory.schedulerJournal().appendIntent({ path: f.schedulerPath, previousBytes: before.toString(), bytes: bytes.toString(), event });
  return { scheduler, before, bytes, full: Buffer.concat([before, bytes]), head: (await f.inventory.audit()).head };
}
function validateExpected(raw: Buffer) {
  let state: SchedulerSnapshot | null = null;
  for (const line of raw.toString().split("\n")) if (line) state = reduceScheduler(state, JSON.parse(line));
}
async function rawRepair(f: Awaited<ReturnType<typeof setup>>, patch: string, validate: (raw: Buffer) => Promise<void> = async raw => validateExpected(raw)) {
  return withMasterStorageGuard(f.root, async () => {
    const { masterStorageTicket } = await import("../src/server/orchestration/masterStorageGuard.ts");
    const args = ["-B", "-c", "import sys;sys.path.insert(0,sys.argv[1]);import negi_runtime_scheduler_repair as m\n" + patch +
      "\ntry:m.main()\nexcept Exception as error:\n sys.stderr.write(str(error)[:300]);sys.exit(2)", resolve("scripts")];
    const child = spawn("python", args, { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    const context = { turnRoot: f.turnRoot, schedulerPath: f.schedulerPath };
    return observeSchedulerRepair(child, JSON.stringify({ root: f.root, context, action: "repairScheduler", storageTicket: masterStorageTicket(f.root) }) + "\n", context, validate);
  }, { createIfMissing: false });
}

test("real signed runtime index stores normal turn and every shared scheduler fact", windows, async () => fixture(async f => {
  const { scheduler, admission, decision } = await f.activate();
  const lease = await admission.reserve(f.request); await lease.dispatching(); await lease.bind("turn"); await lease.complete(observation);
  const audit = await f.inventory.audit(); assert.equal(audit.state, "clean"); assert.equal(audit.artifactCount, 4);
  assert.equal((await scheduler.read()).state?.entries[0]?.status, "verified");
  const head = audit.head; await lease.complete(observation); assert.deepEqual((await f.inventory.audit()).head, head);
  assert.deepEqual((await f.inventory.adoptBaseline(decision)).head, head); // Same decision is a readonly ACK after later progress.
  await assert.rejects(new FileScheduler(f.schedulerPath).read(), /requires its journal writer/);
}));

test("explicit baseline preserves legacy bytes and refuses changed proof or a different decision", windows, async () => fixture(async f => {
  const legacy = new FileScheduler(f.schedulerPath); await legacy.ensureSubscriptionConfiguration();
  const lease = await scheduledMasterTurns({ root: f.turnRoot, masterId: "master", scheduler: legacy }).reserve(f.request); await lease.cancelBeforeDispatch();
  const original = await readFile(f.schedulerPath), requestFile = join(f.turnRoot, lease.workId, "request.json"), request = await readFile(requestFile);
  const preview = await f.inventory.previewBaseline(); await writeFile(requestFile, request.toString().replace("Read the request", "Changed request"));
  await assert.rejects(f.inventory.adoptBaseline({ decisionId: randomUUID(), expectedProofSha256: preview.proofSha256 }), /proof changed/);
  await assert.rejects(lstat(f.inventory.databasePath), { code: "ENOENT" }); await assert.rejects(lstat(f.inventory.registrationPath), { code: "ENOENT" });
  await writeFile(requestFile, request); const active = await f.activate();
  assert.ok((await f.inventory.audit()).artifactCount >= 2); assert.deepEqual(await readFile(f.schedulerPath), original); assert.deepEqual(await readFile(requestFile), request);
  await assert.rejects(f.inventory.adoptBaseline({ ...active.decision, decisionId: randomUUID() }), /decision differs/);
  assert.deepEqual((await active.scheduler.read()).state?.entries.map(entry => entry.status), ["failed"]);
}));

test("missing indexed artifact or scheduler tail holds without recreate, duplicate claim or replay", windows, async () => fixture(async f => {
  const { admission, scheduler } = await f.activate(); const lease = await admission.reserve(f.request); await lease.dispatching();
  const dispatch = join(f.turnRoot, lease.workId, "dispatch.json"), original = await readFile(dispatch), log = await readFile(f.schedulerPath);
  await rm(dispatch); assert.equal((await f.inventory.audit()).state, "pending");
  await assert.rejects(lease.cancelBeforeDispatch(), /pending/); await assert.rejects(admission.reserve(f.request), /pending/);
  await assert.rejects(lstat(dispatch), { code: "ENOENT" }); assert.deepEqual(await readFile(f.schedulerPath), log);
  await writeFile(dispatch, original); const lines = log.toString().split("\n"); lines.splice(-2, 1); await writeFile(f.schedulerPath, lines.join("\n"));
  assert.deepEqual((await f.inventory.audit()).missing, ["scheduler"]); await assert.rejects(scheduler.ensureSubscriptionConfiguration(), /differs|pending/);
  assert.equal(await readFile(f.schedulerPath, "utf8"), lines.join("\n"));
}));

test("committed scheduler and turn intents remain pending after caller acknowledgement loss", windows, async () => fixture(async f => {
  const { scheduler } = await f.activate(); await scheduler.ensureSubscriptionConfiguration();
  const saved = await readFile(f.schedulerPath, "utf8"), journal = f.inventory.schedulerJournal();
  const bytes = JSON.stringify({ key: "capacity", at: "2026-10-03T00:00:00.000Z", action: { type: "set_capacity", capacity: { maxConcurrent: 2, planners: 1, workers: 1 }, sourceRef: "fixture" } }) + "\n";
  await journal.appendIntent({ path: f.schedulerPath, previousBytes: saved, bytes, event: JSON.parse(bytes) });
  const head = (await f.inventory.audit()).head; assert.equal((await f.inventory.audit()).state, "pending");
  await assert.rejects(scheduler.ensureSubscriptionConfiguration(), /differs|pending/); assert.deepEqual((await f.inventory.audit()).head, head);
  assert.equal(await readFile(f.schedulerPath, "utf8"), saved);
  // Materialization below is a deliberate fixture action, not product repair.
  await writeFile(f.schedulerPath, saved + bytes); assert.equal((await f.inventory.audit()).state, "clean");
  const workId = "master-" + randomUUID(), requestBytes = JSON.stringify({ workId }) + "\n";
  await f.inventory.turnJournal().appendIntent({ workId, relativePath: "request.json", bytes: requestBytes });
  assert.deepEqual((await f.inventory.audit()).missing, [workId + "/request.json"]);
  await assert.rejects(f.inventory.turnJournal().appendIntent({ workId, relativePath: "request.json", bytes: requestBytes }), /pending/);
  await assert.rejects(lstat(join(f.turnRoot, workId)), { code: "ENOENT" });
}));

test("persistent fence survives missing DB and partial bootstrap and never creates replacement authority", windows, async () => fixture(async f => {
  const { admission } = await f.activate(); const marker = await readFile(f.inventory.registrationPath); await rm(f.inventory.databasePath);
  await assert.rejects(f.inventory.audit(), /No such|cannot|not found|WinError/); await assert.rejects(new FileScheduler(f.schedulerPath).ensureSubscriptionConfiguration(), /requires its journal writer/);
  await assert.rejects(f.inventory.previewBaseline(), /already\/partially registered/);
  await assert.rejects(f.inventory.adoptBaseline({ decisionId: randomUUID(), expectedProofSha256: "a".repeat(64) }), /partial bootstrap/);
  await assert.rejects(admission.reserve(f.request)); assert.deepEqual(await readFile(f.inventory.registrationPath), marker); await assert.rejects(lstat(f.inventory.databasePath), { code: "ENOENT" });
}));

test("foreign scheduler lock holds adoption before marker creation", windows, async () => fixture(async f => {
  const preview = await f.inventory.previewBaseline(); await writeFile(f.schedulerPath + ".lock", "foreign");
  await assert.rejects(f.inventory.adoptBaseline({ decisionId: randomUUID(), expectedProofSha256: preview.proofSha256 }), /exclusion unavailable/);
  assert.equal(await readFile(f.schedulerPath + ".lock", "utf8"), "foreign"); await assert.rejects(lstat(f.inventory.registrationPath), { code: "ENOENT" });
}));

test("signed event corruption, unexpected schema and registration mutation hold", windows, async () => fixture(async f => {
  const { scheduler } = await f.activate(); await scheduler.ensureSubscriptionConfiguration();
  const original = await readFile(f.inventory.databasePath), marker = await readFile(f.inventory.registrationPath);
  await sql(f.inventory.databasePath, "UPDATE events SET signature='" + "a".repeat(64) + "' WHERE seq=1;"); await assert.rejects(f.inventory.audit(), /authentication/);
  await writeFile(f.inventory.databasePath, original); await sql(f.inventory.databasePath, "CREATE TABLE extra (x TEXT);"); await assert.rejects(f.inventory.audit(), /schema/);
  await writeFile(f.inventory.databasePath, original); await writeFile(f.inventory.registrationPath, marker.toString().replace("proofSha256", "wrongHash")); await assert.rejects(f.inventory.audit(), /marker changed/);
  await writeFile(f.inventory.registrationPath, marker); assert.equal((await f.inventory.audit()).state, "clean");
}));

test("a correctly signed scheduler row still requires the exact preceding JSONL bytes", windows, async () => fixture(async f => {
  const { scheduler } = await f.activate();
  await scheduler.ensureSubscriptionConfiguration();
  const before = await f.inventory.audit(), previous = await readFile(f.schedulerPath);
  const event = JSON.stringify({ key: "wrong-signed-prefix", at: repairAt, action: { type: "set_capacity",
    capacity: { maxConcurrent: 2, planners: 1, workers: 1 }, sourceRef: "fixture" } }) + "\n";
  // The test producer signs the row and head normally, but supplies different
  // predecessor bytes of the exact same length to the signing routine.
  const patch = ["original=m.RuntimeInventory.add",
    "def changed(self, conn, raw, seq, last, kind, path, data, previous=b''):",
    " return original(self, conn, raw, seq, last, kind, path, data, b'x' * len(previous))",
    "m.RuntimeInventory.add=changed"].join("\n");
  await assert.rejects(rawRequest(f, { action: "appendScheduler", expectedHead: before.head, bytes: event,
    previousSha256: hash(previous), previousBytes: previous.length }, patch), /runtime scheduler predecessor/);
  assert.deepEqual(await f.inventory.audit(), before);
  assert.deepEqual(await readFile(f.schedulerPath), previous);
}));

test("overlapping native scheduler audit pins the database and waits for replay before checking physical files", windows, async () => fixture(async f => {
  const { scheduler } = await f.activate(); await scheduler.ensureSubscriptionConfiguration();
  const bytes = await readFile(f.schedulerPath, "utf8");
  const audit = f.inventory.schedulerJournal(), snapshot = { path: f.schedulerPath, bytes };
  const request = { action: "auditScheduler", schedulerSha256: hash(bytes), schedulerBytes: Buffer.byteLength(bytes) };
  const probe = ["sys.argv[1:]=['--observe-scheduler-audit']", "indexed=m.RuntimeInventory.indexed",
    "def check_pin(self,conn):",
    " state=indexed(self,conn)",
    " try: fd=m.os.open(self.db,m.os.O_RDWR)",
    " except PermissionError: return state",
    " m.os.close(fd)",
    " raise ValueError('write handle acquired during pinned index audit')",
    "m.RuntimeInventory.indexed=check_pin"].join("\n");
  const result = JSON.parse(await rawRequest(f, request, probe, "\nconfirm\n"));
  assert.equal(result.state, "clean");
  await assert.rejects(rawRequest(f, request, probe, "\nconfirm\nextra"), /replay confirmation/);
  await assert.rejects(audit.auditReplay!(snapshot, async () => { throw Error("semantic replay rejected"); }), /semantic replay rejected/);
  try {
    await assert.rejects(audit.auditReplay!(snapshot, async () => { await writeFile(f.schedulerPath, bytes + "{}\n", "utf8"); }),
      /runtime scheduler changed outside intent/);
  } finally { await writeFile(f.schedulerPath, bytes, "utf8"); }
  await audit.auditReplay!(snapshot, async () => {});
  assert.equal((await f.inventory.audit()).state, "clean");
}));

test("a correctly signed scheduler row rejects duplicate JSON fields in both the envelope and the event", windows, async () => fixture(async f => {
  const { scheduler } = await f.activate();
  await scheduler.ensureSubscriptionConfiguration();
  const before = await f.inventory.audit(), previous = await readFile(f.schedulerPath);
  const event = JSON.stringify({ key: "signed-noncanonical", at: repairAt, action: { type: "set_capacity",
    capacity: { maxConcurrent: 2, planners: 1, workers: 1 }, sourceRef: "fixture" } }) + "\n";
  const input = { action: "appendScheduler", expectedHead: before.head, bytes: event,
    previousSha256: hash(previous), previousBytes: previous.length };
  const duplicateEnvelope = ["original=m.RuntimeInventory.add", "encode=m.encoded",
    "def duplicate(value):",
    " raw=encode(value)",
    " if value.get('schema')=='negi-runtime-event/1': return raw[:-1]+b',\"seq\":'+str(value['seq']).encode()+b'}'",
    " return raw",
    "def changed(self, *args):",
    " m.encoded=duplicate",
    " try: return original(self, *args)",
    " finally: m.encoded=encode",
    "m.RuntimeInventory.add=changed"].join("\n");
  const duplicateEvent = ["original=m.RuntimeInventory.add",
    "def changed(self, conn, raw, seq, last, kind, path, data, previous=b''):",
    " return original(self, conn, raw, seq, last, kind, path, b'{\"key\":\"extra\",'+data[1:], previous)",
    "m.RuntimeInventory.add=changed"].join("\n");
  await assert.rejects(rawRequest(f, input, duplicateEnvelope), /runtime event authentication/);
  await assert.rejects(rawRequest(f, input, duplicateEvent), /duplicate JSON field/);
  assert.deepEqual(await f.inventory.audit(), before);
  assert.deepEqual(await readFile(f.schedulerPath), previous);
}));

test("hardlinks, unindexed files and partial published turn artifacts are never adopted on read", windows, async () => fixture(async f => {
  const { admission } = await f.activate(); const lease = await admission.reserve(f.request), request = join(f.turnRoot, lease.workId, "request.json");
  await link(request, join(f.dir, "linked")); await assert.rejects(f.inventory.audit(), /hardlink|linked|file type/); await rm(join(f.dir, "linked"));
  await writeFile(join(f.turnRoot, lease.workId, "dispatch.json"), "partial"); await assert.rejects(f.inventory.audit(), /unindexed/);
  await rm(join(f.turnRoot, lease.workId, "dispatch.json")); await lease.dispatching(); await writeFile(join(f.turnRoot, lease.workId, "dispatch.json"), "partial");
  await assert.rejects(f.inventory.audit(), /changed\/partial/); await assert.rejects(lease.cancelBeforeDispatch());
}));

test("direct helper rejects stale head and duplicate scheduler keys without a second signed intent", windows, async () => fixture(async f => {
  const { scheduler } = await f.activate(); await scheduler.ensureSubscriptionConfiguration(); const before = await f.inventory.audit(), bytes = await readFile(f.schedulerPath, "utf8");
  const event = JSON.stringify({ key: "subscription:configure", at: "2026-10-03T00:00:00.000Z", action: { type: "configure" } }) + "\n";
  const input = { action: "appendScheduler", expectedHead: before.head, bytes: event, previousSha256: hash(bytes), previousBytes: Buffer.byteLength(bytes) };
  await assert.rejects(rawRequest(f, { ...input, expectedHead: { ...before.head, seq: before.head.seq - 1 } }), /stale/);
  await assert.rejects(rawRequest(f, input), /key/); assert.deepEqual((await f.inventory.audit()).head, before.head); assert.equal(await readFile(f.schedulerPath, "utf8"), bytes);
}));

test("real signed scheduler supports planning release, worker start, same-key ACK and the last shared slot", windows, async () => fixture(async f => {
  const { scheduler } = await f.activate(); await scheduler.ensureSubscriptionConfiguration({ maxConcurrent: 1, planners: 1, workers: 1 });
  const event = (key: string, action: Parameters<FileScheduler["append"]>[0]["action"]) => ({ key, at: "2026-10-03T00:00:00.000Z", action });
  await scheduler.append(event("pipeline", { type: "submit", work: { id: "pipeline", parentId: null, dependencies: [], role: "sol", checkout: f.cwd,
    checkoutMode: "write", resources: [], reserveUsd: 0, execution: "astra_to_sol" } }));
  await scheduler.startNext("plan-start");
  await scheduler.append(event("plan-done", { type: "finish_planning", workId: "pipeline", planRef: "plan#sha256=" + "a".repeat(64), threadId: "thread", turnId: "turn" }));
  await scheduler.tryStartWorker("pipeline", "worker");
  const settled = event("done", { type: "settle", workId: "pipeline", outcome: "verified", evidenceRef: "result", actualCostUsd: null });
  await scheduler.append(settled); const head = (await f.inventory.audit()).head; await scheduler.append(settled); assert.deepEqual((await f.inventory.audit()).head, head);
  for (const id of ["one", "two"]) await scheduler.append(event("submit-" + id, { type: "submit", work: { id, parentId: null, dependencies: [], role: "sol",
    checkout: join(f.cwd, id), checkoutMode: "write", resources: [], reserveUsd: 0, execution: "direct" } }));
  const peer = new FileScheduler(f.schedulerPath, { journal: f.inventory.schedulerJournal() });
  const claims = await Promise.all([scheduler.tryClaim("one", "claim-one"), peer.tryClaim("two", "claim-two")]);
  assert.equal(claims.filter(Boolean).length, 1); assert.equal((await peer.read()).state?.entries.filter(entry => entry.status === "running").length, 1);
  assert.equal((await f.inventory.audit()).state, "clean");
}));

test("actual bootstrap process exit keeps its marker and SQLite files for inspection", windows, async () => fixture(async f => {
  const preview = await f.inventory.previewBaseline(), decision = { decisionId: randomUUID(), expectedProofSha256: preview.proofSha256 };
  await withMasterStorageGuard(f.root, async () => {
    const { masterStorageTicket } = await import("../src/server/orchestration/masterStorageGuard.ts");
    const code = "import sys,os; sys.path.insert(0,sys.argv[1]); import negi_runtime_inventory as m; original=m.RuntimeInventory.add\ndef crash(self,*args,**kwargs):\n result=original(self,*args,**kwargs); os._exit(83)\nm.RuntimeInventory.add=crash; m.main()";
    const exit = await new Promise<number | null>((accept, reject) => {
      const child = spawn("python", ["-B", "-c", code, resolve("scripts")], { windowsHide: true, stdio: ["pipe", "ignore", "pipe"] });
      child.stderr.resume(); child.on("error", reject); child.on("close", accept);
      child.stdin.end(JSON.stringify({ action: "adopt", root: f.root, context: { turnRoot: f.turnRoot, schedulerPath: f.schedulerPath }, storageTicket: masterStorageTicket(f.root), ...decision }));
    });
    assert.equal(exit, 83);
  });
  const marker = await readFile(f.inventory.registrationPath), database = await readFile(f.inventory.databasePath);
  await assert.rejects(f.inventory.audit()); await assert.rejects(f.inventory.adoptBaseline(decision));
  await assert.rejects(new FileScheduler(f.schedulerPath).ensureSubscriptionConfiguration(), /requires its journal writer/);
  assert.deepEqual(await readFile(f.inventory.registrationPath), marker); assert.deepEqual(await readFile(f.inventory.databasePath), database);
  await assert.rejects(lstat(f.schedulerPath), { code: "ENOENT" }); await assert.rejects(lstat(f.schedulerPath + ".lock"), { code: "ENOENT" });
}));

test("runtime namespaces cannot overlap the signing authority or turn evidence", windows, async () => fixture(async f => {
  for (const context of [{ turnRoot: f.root, schedulerPath: f.schedulerPath },
    { turnRoot: f.turnRoot, schedulerPath: join(f.root, "masters", "master", "scheduler.jsonl") },
    { turnRoot: f.turnRoot, schedulerPath: join(f.turnRoot, "nested.jsonl") }]) {
    const inventory = new RuntimeJournalInventory({ root: f.root, ...context });
    await assert.rejects(inventory.previewBaseline(), /namespaces overlap/);
    await assert.rejects(lstat(inventory.databasePath), { code: "ENOENT" }); await assert.rejects(lstat(inventory.registrationPath), { code: "ENOENT" });
  }
}));

test("default Master refuses a runtime fence before creating its missing turn root", windows, async () => fixture(async f => {
  await f.activate(); const missing = join(f.dir, "must-not-create"), legacy = new FileScheduler(f.schedulerPath);
  await assert.rejects(scheduledMasterTurns({ root: missing, masterId: "master", scheduler: legacy }).reserve(f.request), /requires its journal writer/);
  await assert.rejects(lstat(missing), { code: "ENOENT" }); await assert.rejects(lstat(f.schedulerPath + ".lock"), { code: "ENOENT" });
}));

test("mismatched baseline work identity is refused before irreversible marker or DB publication", windows, async () => fixture(async f => {
  const workId = "master-" + randomUUID(), directory = join(f.turnRoot, workId), file = join(directory, "request.json");
  await mkdir(directory); const valid = JSON.stringify({ workId }) + "\n"; await writeFile(file, valid);
  const preview = await f.inventory.previewBaseline(); await writeFile(file, JSON.stringify({ workId: "master-" + randomUUID() }) + "\n");
  await assert.rejects(f.inventory.previewBaseline(), /work identity/);
  await assert.rejects(f.inventory.adoptBaseline({ decisionId: randomUUID(), expectedProofSha256: preview.proofSha256 }), /work identity/);
  await assert.rejects(lstat(f.inventory.registrationPath), { code: "ENOENT" }); await assert.rejects(lstat(f.inventory.databasePath), { code: "ENOENT" });
  await writeFile(file, valid); assert.equal((await f.activate()).preview.artifactCount, 1);
}));

test("adoption while default reservation is paused cannot publish an unindexed request", windows, async () => fixture(async f => {
  const scheduler = new FileScheduler(f.schedulerPath); await scheduler.ensureSubscriptionConfiguration();
  const configure = scheduler.ensureSubscriptionConfiguration.bind(scheduler); let entered!: () => void, resume!: () => void;
  const ready = new Promise<void>(accept => { entered = accept; }), pause = new Promise<void>(accept => { resume = accept; });
  scheduler.ensureSubscriptionConfiguration = async (...args) => { const state = await configure(...args); entered(); await pause; return state; };
  const pending = scheduledMasterTurns({ root: f.turnRoot, masterId: "master", scheduler }).reserve(f.request);
  const result = assert.rejects(pending, /requires its journal writer/); await ready;
  await f.activate(); const before = await f.inventory.audit(); resume(); await result;
  assert.equal((await f.inventory.audit()).state, "clean"); assert.deepEqual((await f.inventory.audit()).head, before.head);
  assert.equal(before.artifactCount, 0); await assert.rejects(lstat(f.schedulerPath + ".lock"), { code: "ENOENT" });
}));

test("explicit original-index repair restores only the latest exact prefix, including split UTF-8, without head/event progress", windows, async () => fixture(async f => {
  const p = await pendingCapacity(f), database = await readFile(f.inventory.databasePath);
  const split = p.bytes.indexOf(Buffer.from("途")) + 1;
  for (const cut of [0, split, p.bytes.length - 1]) {
    const prefix = Buffer.concat([p.before, p.bytes.subarray(0, cut)]); await writeFile(f.schedulerPath, prefix);
    await assert.rejects(p.scheduler.read(), /incomplete|UTF-8|differs|pending/); assert.deepEqual(await readFile(f.schedulerPath), prefix);
    const state = (await p.scheduler.repairJournalPrefix()).state!;
    assert.equal(state.maxConcurrent, 2); assert.deepEqual(state.roleLimits, { planners: 1, workers: 1 });
    assert.deepEqual(await readFile(f.schedulerPath), p.full); assert.deepEqual((await f.inventory.audit()).head, p.head);
    assert.deepEqual(await readFile(f.inventory.databasePath), database);
    assert.equal((await f.inventory.audit()).state, "clean"); await assert.rejects(lstat(f.schedulerPath + ".lock"), { code: "ENOENT" });
  }
  await p.scheduler.repairJournalPrefix(); assert.deepEqual((await f.inventory.audit()).head, p.head);
}));

test("first indexed scheduler append can be restored from an absent baseline without creating a new authority", windows, async () => fixture(async f => {
  const { scheduler } = await f.activate();
  const event: SchedulerEvent = { key: "first-configure", at: repairAt,
    action: { type: "configure", maxConcurrent: 1, budgetUsd: 0, roleLimits: { planners: 1, workers: 1 } } };
  const bytes = JSON.stringify(event) + "\n";
  await f.inventory.schedulerJournal().appendIntent({ path: f.schedulerPath, previousBytes: "", bytes, event });
  const head = (await f.inventory.audit()).head, marker = await readFile(f.inventory.registrationPath);
  await assert.rejects(lstat(f.schedulerPath), { code: "ENOENT" });
  const inspection = await scheduler.inspectJournalPrefix();
  assert.equal(inspection.status, "repairable"); assert.equal(inspection.observedBytes, 0); assert.equal(inspection.missingBytes, Buffer.byteLength(bytes));
  await assert.rejects(lstat(f.schedulerPath), { code: "ENOENT" });
  await assert.rejects(rawRepair(f, "", async raw => { validateExpected(raw); await writeFile(f.schedulerPath, "foreign appeared leaf"); }), /outside intent|source changed/);
  assert.equal(await readFile(f.schedulerPath, "utf8"), "foreign appeared leaf"); await rm(f.schedulerPath);
  const fresh = await scheduler.inspectJournalPrefix();
  assert.equal((await scheduler.repairJournalPrefix(fresh.previewSha256)).state!.maxConcurrent, 1);
  assert.equal(await readFile(f.schedulerPath, "utf8"), bytes); assert.deepEqual((await f.inventory.audit()).head, head);
  assert.deepEqual(await readFile(f.inventory.registrationPath), marker);
}));

test("read-only scheduler inspection pins physical source and authority; stale confirmation cannot append and fresh saved observation survives ACK loss", windows, async () => fixture(async f => {
  const p = await pendingCapacity(f), database = await readFile(f.inventory.databasePath), key = await readFile(join(f.root, "signing-key.json"));
  const inspection = await p.scheduler.inspectJournalPrefix();
  assert.deepEqual(await p.scheduler.inspectJournalPrefix(), inspection);
  assert.equal(inspection.status, "repairable"); assert.equal(inspection.observedBytes, p.before.length);
  assert.equal(inspection.missingBytes, p.bytes.length); assert.deepEqual(inspection.head, p.head);
  assert.deepEqual(await readFile(f.schedulerPath), p.before); assert.deepEqual(await readFile(f.inventory.databasePath), database);
  assert.doesNotMatch(JSON.stringify(inspection), /authorityIdentity|parentIdentity|fileIdentity|schedulerPath|turnRoot|sourceRef|repair-capacity/);
  for (const path of [f.schedulerPath, f.inventory.databasePath, f.inventory.registrationPath, join(f.root, "signing-key.json")]) {
    const before = await p.scheduler.inspectJournalPrefix(), bytes = await readFile(path);
    const backup = join(f.dir, "preview-original-leaf"); // Keep the authority's strict catalog unchanged.
    await rename(path, backup); await writeFile(path, bytes);
    await assert.rejects(p.scheduler.repairJournalPrefix(before.previewSha256),
      path === join(f.root, "signing-key.json") ? /runtime fixed registration mismatch/ : /observation changed/);
    assert.deepEqual(await readFile(f.schedulerPath), p.before); assert.deepEqual(await readFile(path), bytes);
    await rm(path); await rename(backup, path);
  }
  const split = p.bytes.indexOf(Buffer.from("途")) + 1, prefix = Buffer.concat([p.before, p.bytes.subarray(0, split)]);
  await writeFile(f.schedulerPath, prefix);
  await assert.rejects(p.scheduler.repairJournalPrefix(inspection.previewSha256), /observation changed/);
  assert.deepEqual(await readFile(f.schedulerPath), prefix);
  const fresh = await p.scheduler.inspectJournalPrefix(); assert.equal(fresh.missingBytes, p.full.length - prefix.length);
  await p.scheduler.repairJournalPrefix(fresh.previewSha256);
  await assert.rejects(p.scheduler.repairJournalPrefix(fresh.previewSha256), /observation changed/);
  const saved = await p.scheduler.inspectJournalPrefix(); assert.equal(saved.status, "saved"); assert.equal(saved.missingBytes, 0);
  await p.scheduler.repairJournalPrefix(saved.previewSha256);
  assert.deepEqual(await readFile(f.schedulerPath), p.full); assert.deepEqual((await f.inventory.audit()).head, p.head);
  assert.deepEqual(await readFile(f.inventory.databasePath), database); assert.deepEqual(await readFile(join(f.root, "signing-key.json")), key);
}));

test("repair preserves existing empty and unknown locks and cannot use a default writer", windows, async () => fixture(async f => {
  const p = await pendingCapacity(f);
  await assert.rejects(new FileScheduler(f.schedulerPath).repairJournalPrefix(), /original journal prefix repair unavailable/);
  await assert.rejects(new FileScheduler(f.schedulerPath).inspectJournalPrefix(), /original journal prefix inspection unavailable/);
  for (const bytes of ["", "foreign owner"]) {
    await writeFile(f.schedulerPath + ".lock", bytes);
    await assert.rejects(p.scheduler.repairJournalPrefix(), /exclusion unavailable/);
    await assert.rejects(p.scheduler.inspectJournalPrefix(), /exclusion unavailable/);
    assert.equal(await readFile(f.schedulerPath + ".lock", "utf8"), bytes); assert.deepEqual(await readFile(f.schedulerPath), p.before);
    assert.deepEqual((await f.inventory.audit()).head, p.head); await rm(f.schedulerPath + ".lock");
  }
}));

test("repair holds extra/changed bytes, an older prefix and a missing previously published scheduler", windows, async () => fixture(async f => {
  const p = await pendingCapacity(f);
  for (const bad of [Buffer.concat([p.full, Buffer.from("unknown")]), Buffer.from("changed"), p.before.subarray(0, p.before.length - 1)]) {
    await writeFile(f.schedulerPath, bad);
    await assert.rejects(p.scheduler.repairJournalPrefix(), /outside intent|differ|precedes/); assert.deepEqual(await readFile(f.schedulerPath), bad);
  }
  await rm(f.schedulerPath); await assert.rejects(p.scheduler.repairJournalPrefix(), /previously published|precedes/);
  await assert.rejects(lstat(f.schedulerPath), { code: "ENOENT" }); assert.deepEqual((await f.inventory.audit()).head, p.head);
}));

test("repair holds if the original DB, registration, key or a turn artifact is missing", windows, async () => fixture(async f => {
  const p = await pendingCapacity(f);
  for (const path of [f.inventory.databasePath, f.inventory.registrationPath, join(f.root, "signing-key.json")]) {
    const saved = await readFile(path); await rename(path, path + ".fixture");
    await assert.rejects(p.scheduler.repairJournalPrefix()); await assert.rejects(lstat(path), { code: "ENOENT" });
    assert.deepEqual(await readFile(f.schedulerPath), p.before); await rename(path + ".fixture", path);
  }
  await p.scheduler.repairJournalPrefix();
  const workId = "master-" + randomUUID(); await f.inventory.turnJournal().appendIntent({ workId, relativePath: "request.json", bytes: JSON.stringify({ workId }) + "\n" });
  await assert.rejects(p.scheduler.repairJournalPrefix(), /only an incomplete scheduler intent/);
  await assert.rejects(lstat(join(f.turnRoot, workId)), { code: "ENOENT" }); assert.deepEqual(await readFile(f.schedulerPath), p.full);
}));

test("signed SQLite bytes still require the installed scheduler reducer before native append", windows, async () => fixture(async f => {
  const { scheduler } = await f.activate(); await scheduler.ensureSubscriptionConfiguration(); const before = await readFile(f.schedulerPath, "utf8");
  const event = { key: "invalid-action", at: repairAt, action: { type: "unknown-action" } } as unknown as SchedulerEvent;
  await f.inventory.schedulerJournal().appendIntent({ path: f.schedulerPath, previousBytes: before, bytes: JSON.stringify(event) + "\n", event });
  const head = (await f.inventory.audit()).head;
  await assert.rejects(scheduler.inspectJournalPrefix(), /work not registered/);
  await assert.rejects(scheduler.repairJournalPrefix(), /work not registered/);
  assert.equal(await readFile(f.schedulerPath, "utf8"), before); assert.deepEqual((await f.inventory.audit()).head, head);
  await assert.rejects(lstat(f.schedulerPath + ".lock"), { code: "ENOENT" });
}));

for (const action of ["revalidate", "abandon_revision_candidate"] as const) test(`repair replays the installed V2 ${action} authority before native bytes and restores shared capacity`, windows, async () => fixture(async f => {
  await f.activate(); let allowed = false, proofs = 0;
  const proof = async () => { proofs++; return allowed; };
  const scheduler = new FileScheduler(f.schedulerPath, { versionedTasks: true, journal: f.inventory.schedulerJournal(),
    verifyResultRevision: proof, verifyRevisionCandidateAbandon: proof });
  await scheduler.ensureSubscriptionConfiguration();
  const work: VersionedScheduledWork = { schema: "negi-scheduled-task/2", id: "repair-task", parentId: null, dependencies: [],
    checkout: f.cwd, resources: [], reserveUsd: 0, logicalRole: "implementer", slotClass: "worker",
    permissionPolicy: { id: "fixture-code", sha256: "a".repeat(64), checkoutMode: "write" },
    configSha256: "b".repeat(64), bindingHash: "c".repeat(64), accountRef: "account-" + "d".repeat(64) };
  await scheduler.append(versionedTaskSchedulerEvent(work, "root-submit", repairAt, { type: "submit", work })); await scheduler.claim(work.id, "root-claim");
  await scheduler.append(versionedTaskSchedulerEvent(work, "root-result", repairAt,
    { type: "settle", workId: work.id, outcome: "verified", evidenceRef: "fixture:root", actualCostUsd: null }));
  const validation = versionedTaskRevisionWork(work, 1);
  await scheduler.append(versionedTaskSchedulerEvent(validation, "revision-submit", repairAt, { type: "submit", work: validation }));
  await scheduler.claim(validation.id, "revision-claim");
  const event = action === "revalidate" ? versionedTaskSchedulerEvent(work, "revalidate", repairAt,
    { type: "revalidate", workId: work.id, validationWorkId: validation.id, evidenceRef: "fixture:revised" }) :
    versionedTaskSchedulerEvent(validation, "abandon", repairAt, { type: "abandon_revision_candidate", workId: validation.id, evidenceRef: "fixture:abandon" });
  const before = await readFile(f.schedulerPath), bytes = Buffer.from(JSON.stringify(event) + "\n");
  await f.inventory.schedulerJournal().appendIntent({ path: f.schedulerPath, previousBytes: before.toString(), bytes: bytes.toString(), event });
  const head = (await f.inventory.audit()).head;
  await assert.rejects(scheduler.inspectJournalPrefix(), /authority unavailable/); assert.equal(proofs, 1);
  await assert.rejects(scheduler.repairJournalPrefix(), /authority unavailable/); assert.equal(proofs, 2); assert.deepEqual(await readFile(f.schedulerPath), before);
  allowed = true; const preview = await scheduler.inspectJournalPrefix(); assert.deepEqual(await readFile(f.schedulerPath), before);
  const state = (await scheduler.repairJournalPrefix(preview.previewSha256)).state!; assert.ok(proofs >= 5);
  assert.deepEqual(await readFile(f.schedulerPath), Buffer.concat([before, bytes])); assert.deepEqual((await f.inventory.audit()).head, head);
  assert.equal(state.entries[0].evidenceRef, action === "revalidate" ? "fixture:revised" : "fixture:root");
  assert.equal(schedulerCapacityUsage(state).workers, action === "revalidate" ? 1 : 0);
}));

test("native mid-append exit resumes the same original intent and post-write ACK loss stays idempotent", windows, async () => fixture(async f => {
  const p = await pendingCapacity(f);
  await assert.rejects(rawRepair(f, "import os\noriginal=m.append_bytes\ndef cut(k,h,e,o):\n original(k,h,e[:o+2],o);os._exit(83)\nm.append_bytes=cut"), /incomplete native result/);
  assert.deepEqual(await readFile(f.schedulerPath), Buffer.concat([p.before, p.bytes.subarray(0, 2)])); assert.deepEqual((await f.inventory.audit()).head, p.head);
  await p.scheduler.repairJournalPrefix(); assert.deepEqual(await readFile(f.schedulerPath), p.full);
  await writeFile(f.schedulerPath, p.before);
  await assert.rejects(rawRepair(f, "import os\noriginal=m.restore\ndef lost(r):\n original(r);os._exit(84)\nm.restore=lost"), /incomplete native result/);
  assert.deepEqual(await readFile(f.schedulerPath), p.full); assert.equal((await f.inventory.audit()).state, "clean");
  await p.scheduler.repairJournalPrefix(); assert.deepEqual((await f.inventory.audit()).head, p.head);
}));

test("native pins deny scheduler/file/DB replacement through the semantic replay interval", windows, async () => fixture(async f => {
  const p = await pendingCapacity(f); let checked = 0;
  await rawRepair(f, "", async raw => {
    validateExpected(raw);
    const files = [f.schedulerPath, f.inventory.databasePath, f.inventory.registrationPath, join(f.root, "signing-key.json")];
    for (const path of [...files, f.dir]) await assert.rejects(rename(path, path + ".fixture"));
    for (const path of files) await assert.rejects(writeFile(path, "unknown")); checked++;
  });
  assert.equal(checked, 1); assert.deepEqual(await readFile(f.schedulerPath), p.full); assert.deepEqual((await f.inventory.audit()).head, p.head);
}));

test("repair refuses rollback after later global progress, signed corruption, sidecars and hardlinks", windows, async () => fixture(async f => {
  const p = await pendingCapacity(f), originalDB = await readFile(f.inventory.databasePath);
  await sql(f.inventory.databasePath, "UPDATE events SET signature='" + "e".repeat(64) + "' WHERE seq=1;");
  await assert.rejects(p.scheduler.repairJournalPrefix(), /authentication/); assert.deepEqual(await readFile(f.schedulerPath), p.before);
  await writeFile(f.inventory.databasePath, originalDB);
  await writeFile(f.inventory.databasePath + "-journal", "unknown");
  await assert.rejects(p.scheduler.repairJournalPrefix(), /journal\/WAL\/SHM requires explicit reconciliation/); assert.deepEqual(await readFile(f.schedulerPath), p.before);
  assert.equal(await readFile(f.inventory.databasePath + "-journal", "utf8"), "unknown"); await rm(f.inventory.databasePath + "-journal");
  await link(f.schedulerPath, join(f.dir, "scheduler-alias"));
  await assert.rejects(p.scheduler.repairJournalPrefix(), /hardlink|link count/); assert.deepEqual(await readFile(f.schedulerPath), p.before);
  await rm(join(f.dir, "scheduler-alias")); await p.scheduler.repairJournalPrefix();
  const workId = "master-" + randomUUID(), bytes = JSON.stringify({ workId }) + "\n";
  await f.inventory.turnJournal().appendIntent({ workId, relativePath: "request.json", bytes });
  await mkdir(join(f.turnRoot, workId)); await writeFile(join(f.turnRoot, workId, "request.json"), bytes);
  const head = (await f.inventory.audit()).head; await writeFile(f.schedulerPath, p.before);
  assert.deepEqual((await f.inventory.audit()).missing, ["scheduler"]);
  await assert.rejects(p.scheduler.repairJournalPrefix(), /precedes last committed append/);
  assert.deepEqual(await readFile(f.schedulerPath), p.before); assert.deepEqual((await f.inventory.audit()).head, head);
}));

test("adoption while a default lease publication waits cannot write an unindexed dispatch", windows, async () => fixture(async f => {
  const scheduler = new FileScheduler(f.schedulerPath), lease = await scheduledMasterTurns({ root: f.turnRoot, masterId: "master", scheduler }).reserve(f.request);
  const publish = scheduler.withUnindexedArtifacts.bind(scheduler); let entered!: () => void, resume!: () => void;
  const ready = new Promise<void>(accept => { entered = accept; }), pause = new Promise<void>(accept => { resume = accept; });
  scheduler.withUnindexedArtifacts = async run => { entered(); await pause; return publish(run); };
  const result = assert.rejects(lease.dispatching(), /requires its journal writer/); await ready;
  await f.activate(); const before = await f.inventory.audit(); resume(); await result;
  await assert.rejects(lstat(join(f.turnRoot, lease.workId, "dispatch.json")), { code: "ENOENT" });
  assert.deepEqual((await f.inventory.audit()).head, before.head); assert.equal((await f.inventory.audit()).state, "clean");
}));

test("an empty baseline scheduler retains its signed presence and a missing one stays pending", windows, async () => fixture(async f => {
  await writeFile(f.schedulerPath, ""); const { scheduler } = await f.activate(); await rm(f.schedulerPath);
  assert.equal((await f.inventory.audit()).schedulerPresent, true); assert.deepEqual((await f.inventory.audit()).missing, ["scheduler"]);
  await assert.rejects(scheduler.ensureSubscriptionConfiguration(), /pending/); await assert.rejects(lstat(f.schedulerPath), { code: "ENOENT" });
}));

test("SQLite page capacity rejects a large intent before signed commit or scheduler publication", windows, async () => fixture(async f => {
  const { scheduler } = await f.activate(); await scheduler.ensureSubscriptionConfiguration(); const before = await f.inventory.audit(), bytes = await readFile(f.schedulerPath, "utf8");
  const event = JSON.stringify({ key: "large", at: "2026-10-03T00:00:00.000Z", action: { type: "set_capacity", capacity: { maxConcurrent: 2, planners: 1, workers: 1 }, sourceRef: "x".repeat(100000) } }) + "\n";
  const patch = "original=m.RuntimeInventory.__init__\ndef limited(self,r):\n original(self,r); m.MAX_DATABASE_BYTES=self.db.stat().st_size\nm.RuntimeInventory.__init__=limited";
  await assert.rejects(rawRequest(f, { action: "appendScheduler", expectedHead: before.head, bytes: event, previousSha256: hash(bytes), previousBytes: Buffer.byteLength(bytes) }, patch), /full|capacity/);
  assert.deepEqual((await f.inventory.audit()).head, before.head); assert.equal((await f.inventory.audit()).state, "clean"); assert.equal(await readFile(f.schedulerPath, "utf8"), bytes);
}));

test("turn directory capacity is enforced before saving its new request intent", windows, async () => fixture(async f => {
  const { admission } = await f.activate(); await admission.reserve(f.request); const before = await f.inventory.audit(), workId = "master-" + randomUUID();
  await assert.rejects(rawRequest(f, { action: "appendTurn", expectedHead: before.head, relativePath: workId + "/request.json", bytes: JSON.stringify({ workId }) + "\n" }, "m.MAX_TURNS=1"), /directory capacity before intent/);
  assert.deepEqual((await f.inventory.audit()).head, before.head); assert.equal((await f.inventory.audit()).state, "clean");
  await assert.rejects(lstat(join(f.turnRoot, workId)), { code: "ENOENT" });
}));
