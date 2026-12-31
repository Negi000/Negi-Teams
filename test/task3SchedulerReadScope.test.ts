import assert from "node:assert/strict";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { test } from "node:test";
import {
  FileScheduler, startupInspections,
  type SchedulerEvent,
  type SchedulerJournal,
  type Task3SchedulerReadScope,
  type Task3SchedulerVerifier,
} from "../src/server/orchestration/scheduler.ts";
import { task3SchedulerEvent, type Task3ScheduledWork } from "../src/server/orchestration/task3SchedulerWork.ts";

const at = "2026-10-23T00:00:00.000Z";
const sha = (char: string) => char.repeat(64);

interface JournalCalls {
  storage: number;
  audits: number;
  appendIntents: number;
  repairs: number;
  trace: string[];
}

function calls(): JournalCalls {
  return { storage: 0, audits: 0, appendIntents: 0, repairs: 0, trace: [] };
}

function journal(counts: JournalCalls): SchedulerJournal {
  return {
    withStorage: async run => { counts.storage++; return run(); },
    audit: async () => { counts.audits++; counts.trace.push("audit"); },
    appendIntent: async () => { counts.appendIntents++; },
    repairPrefix: async () => { counts.repairs++; },
  };
}

async function fixture(run: (root: string) => Promise<void>) {
  const temp = resolve(tmpdir()), root = resolve(await mkdtemp(join(temp, "negi-task3-read-scope-")));
  const relativeRoot = relative(temp, root);
  assert.ok(relativeRoot && !relativeRoot.startsWith("..") && !isAbsolute(relativeRoot), "fixture must stay inside os.tmpdir()");
  try { await run(root); }
  finally {
    const target = resolve(root), relativeTarget = relative(temp, target);
    assert.equal(target, root); assert.ok(relativeTarget && !relativeTarget.startsWith("..") && !isAbsolute(relativeTarget));
    assert.notEqual(target, temp); await rm(target, { recursive: true, force: true });
  }
}

function task3Work(checkout: string): Task3ScheduledWork {
  const accountRef = `account-${sha("d")}`;
  return {
    schema: "negi-scheduled-task/3",
    id: "task3-00000000-0000-5000-8000-000000000001",
    parentId: null,
    dependencies: [],
    checkout,
    resources: [{ name: `account:${accountRef}`, mode: "write" }],
    reserveUsd: 0,
    logicalRole: "reader",
    slotClass: "worker",
    permissionPolicy: { id: "policy-read-scope", sha256: sha("e"), checkoutMode: "read" },
    configSha256: sha("a"),
    bindingHash: sha("b"),
    accountRef,
    providerId: "provider-read-scope",
    requestId: "11111111-1111-4111-8111-111111111111",
    stepId: "read-step",
  };
}

function configureEvent(key = "configure") {
  return { key, at, action: { type: "configure" as const, maxConcurrent: 2, budgetUsd: 0,
    roleLimits: { planners: 0, workers: 2 } } };
}

function setCapacityEvent(key = "outside-capacity") {
  return { key, at, action: { type: "set_capacity" as const,
    capacity: { maxConcurrent: 2, planners: 0, workers: 2 }, sourceRef: "fixture:read-scope" } };
}

async function seedTask3Log(root: string) {
  const path = join(root, "scheduler.jsonl"), work = task3Work(join(root, "checkout"));
  const events = [configureEvent(), task3SchedulerEvent(work, "task3-submit", at, { type: "submit", work })];
  const bytes = events.map(event => JSON.stringify(event)).join("\n") + "\n";
  await writeFile(path, bytes, "utf8");
  return { path, work, bytes };
}

test("Task3 read scope surrounds one checked read and follows existing and chained journal readers", async () => fixture(async root => {
  const { path } = await seedTask3Log(root), counts = calls();
  const native = journal(counts), trace = counts.trace, scopes = { value: 0 }, verified: string[] = [];
  const verifier: Task3SchedulerVerifier = async ({ event }) => {
    verified.push(event.key); trace.push(`verify:${event.key}`); return true;
  };
  const readScope: Task3SchedulerReadScope = async <T>(read: () => Promise<T>) => {
    const id = ++scopes.value;
    trace.push(`scope-open:${id}`);
    try { return await read(); }
    finally { trace.push(`scope-close:${id}`); }
  };

  const scheduler = new FileScheduler(path, { journal: native });
  const olderJournalReader = scheduler.usingJournal(native);
  const chainedJournalReader = olderJournalReader.usingJournal(native);
  scheduler.usingTask3(verifier, readScope);
  const differentScope: Task3SchedulerReadScope = async read => read();
  assert.throws(() => scheduler.usingTask3(verifier, differentScope), /Task3|scope|registered/i,
    "re-registering a different read hook must be rejected");

  await scheduler.read();
  assert.deepEqual(trace, ["scope-open:1", "verify:task3-submit", "audit", "verify:task3-submit", "scope-close:1"],
    "scope stays open through replay and the native journal audit");
  await olderJournalReader.read();
  await chainedJournalReader.read();
  assert.equal(scopes.value, 3, "pre-existing usingJournal readers share the registered scope");
  assert.deepEqual(verified, Array(6).fill("task3-submit"),
    "Task3 verifier still runs for every historical event in both captures of each read");
  assert.equal(counts.audits, 3);
}));

test("mixed history gives Task3 verification the isolated state before each event", async () => fixture(async root => {
  const path = join(root, "scheduler.jsonl"), checkout = join(root, "checkout"), work = task3Work(checkout);
  const events: SchedulerEvent[] = [configureEvent(),
    { key: "legacy-submit", at, action: { type: "submit", work: { id: "legacy", parentId: null, dependencies: [],
      role: "sol", checkout, checkoutMode: "write", resources: [], reserveUsd: 0, execution: "direct" } } },
    { key: "legacy-claim", at, action: { type: "claim", workId: "legacy" } },
    { key: "legacy-settle", at, action: { type: "settle", workId: "legacy", outcome: "verified", evidenceRef: "fixture", actualCostUsd: null } },
    task3SchedulerEvent(work, "task3-submit", at, { type: "submit", work }),
    task3SchedulerEvent(work, "task3-claim", at, { type: "claim", workId: work.id })];
  const bytes = events.map(event => JSON.stringify(event)).join("\n") + "\n";
  await writeFile(path, bytes);
  const observed: string[][] = [];
  const scheduler = new FileScheduler(path, { journal: journal(calls()), task3: async ({ state, event }) => {
    assert.ok(state);
    observed.push([event.key, ...state.entries.map(entry => entry.status)]);
    state.entries.splice(0);
    return true;
  } });
  const snapshot = await scheduler.read();
  assert.deepEqual(observed, [["task3-submit", "verified"], ["task3-claim", "verified", "queued"],
    ["task3-submit", "verified"], ["task3-claim", "verified", "queued"]]);
  assert.deepEqual(snapshot.state?.entries.map(entry => entry.status), ["verified", "running"]);
  assert.deepEqual(snapshot.events, events);
  assert.equal(await readFile(path, "utf8"), bytes);
}));

test("step verification sees only the exact prior claim and cannot change replay or be replaced", async () => fixture(async root => {
  const path = join(root, "scheduler.jsonl"), work = task3Work(join(root, "checkout"));
  const events = [configureEvent(), task3SchedulerEvent(work, "submit", at, { type: "submit", work }),
    task3SchedulerEvent(work, "claim", at, { type: "claim", workId: work.id }),
    task3SchedulerEvent(work, "unknown", at, { type: "unknown", workId: work.id, reason: "fixture" }),
    task3SchedulerEvent(work, "reconcile", at, { type: "reconcile", workId: work.id, outcome: "verified", evidenceRef: "fixture", actualCostUsd: null })];
  await writeFile(path, events.map(event => JSON.stringify(event)).join("\n") + "\n");
  const native = journal(calls()), scheduler = new FileScheduler(path, { journal: native });
  const derived = scheduler.usingJournal(native), observed: unknown[] = [];
  scheduler.usingTask3Step(async review => {
    assert.deepEqual(Object.keys(review).sort(), ["event", "path", "previous", "work"]);
    observed.push([review.event.key, structuredClone(review.previous)]);
    if (review.previous) review.previous.claimKey = "different";
    review.work.providerId = "different";
    return true;
  });
  assert.throws(() => derived.usingTask3(async () => true), /verifier already registered/);
  assert.throws(() => derived.usingTask3Step(async () => true), /verifier already registered/);
  const snapshot = await derived.read();
  const once = [["submit", null], ["claim", { status: "queued", claimKey: null }],
    ["unknown", { status: "running", claimKey: "claim" }], ["reconcile", { status: "needs_reconciliation", claimKey: "claim" }]];
  assert.deepEqual(observed, [...once, ...once]);
  assert.deepEqual(snapshot.events, events);
  assert.deepEqual(snapshot.state?.entries.map(entry => [entry.status, entry.claimKey, entry.work]), [["verified", "claim", work]]);
}));

test("step-only closing checks reject changed journal bytes before and during the second verification", async () => fixture(async root => {
  const { path, bytes } = await seedTask3Log(root);
  const changed = bytes + JSON.stringify(setCapacityEvent()) + "\n";
  for (const phase of ["audit", "closing"] as const) {
    let checks = 0;
    const native = journal(calls());
    const scheduler = new FileScheduler(path, { journal: { ...native, audit: async () => {
      if (phase === "audit") await writeFile(path, changed);
    } } }).usingTask3Step(async () => {
      if (++checks === 2) await writeFile(path, changed);
      return true;
    });
    try {
      await assert.rejects(scheduler.read(), /scheduler changed during journal audit/);
      assert.equal(checks, phase === "audit" ? 1 : 2);
    } finally { await writeFile(path, bytes); }
  }
}));

function indexedJournal(counts: JournalCalls): SchedulerJournal {
  const hooks = journal(counts);
  return { ...hooks, stableRead: async (_opening, run) => {
    counts.trace.push("pin");
    try { return await run({ audit: hooks.audit }); } finally { counts.trace.push("unpin"); }
  } };
}

test("project status and recorded turn share only the owner's scoped replay and close both journals", async () => fixture(async root => {
  const { path, work, bytes } = await seedTask3Log(root), status = calls(), turn = calls();
  const owner = new FileScheduler(path, { journal: journal(status) });
  const source = owner.usingJournal(indexedJournal(turn));
  let openings = 0;
  owner.usingTask3Step(async () => true, async read => { openings++; return read(); });
  const inspect = async () => source.inspectStableState(async snapshot => {
    assert.deepEqual(snapshot?.entries.map(row => row.work), [work]);
    snapshot!.entries.length = 0;
    await assert.rejects(owner.read(), /recursive read/);
    turn.trace.push("turn");
  }, { auditAfterAuthority: true, projectTask: { id: work.requestId, read: async () => {
    const result = await owner.readTask3Status(work.requestId);
    assert.deepEqual(result?.entries.map(row => row.work), [work]);
    result!.entries.length = 0;
    await assert.rejects(owner.readTask3Status(work.requestId), /repeated or expired/);
    turn.trace.push("status");
    return true;
  } } });
  await inspect();
  assert.equal(openings, 1);
  assert.equal(status.audits, 1);
  assert.deepEqual(turn.trace, ["pin", "audit", "turn", "status", "audit", "unpin"]);
  await inspect();
  assert.equal(openings, 2, "a later project request needs its own opening");
  assert.equal(status.audits, 2);
  assert.equal(turn.audits, 4);
  assert.equal(await readFile(path, "utf8"), bytes);
}));

test("the project read is unavailable to another Task, scheduler or detached continuation", async () => fixture(async root => {
  const { path, work } = await seedTask3Log(root), status = calls(), turn = calls();
  const owner = new FileScheduler(path, { journal: journal(status) }).usingTask3Step(async () => true, read => read());
  const other = owner.usingJournal(journal(status));
  const source = owner.usingJournal(indexedJournal(turn));
  let inspections = 0, release!: () => void, late!: Promise<unknown>;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await source.inspectStableState(async () => { inspections++; }, { auditAfterAuthority: true,
    projectTask: { id: work.requestId, read: async () => {
      await other.readTask3Status(work.requestId);
      await owner.readTask3Status("different");
      await owner.read();
      assert.equal(inspections, 0);
      late = gate.then(() => owner.readTask3Status(work.requestId));
      return false;
    } } });
  assert.equal(inspections, 1, "a worker without a matching read must still audit its turn");
  assert.equal(status.audits, 3);
  assert.equal(turn.audits, 2);
  release();
  await assert.rejects(late, /expired/);
}));

test("a failed Task observation, changed ledger or either failed journal prevents project publication", async () => fixture(async root => {
  const { path, bytes, work } = await seedTask3Log(root);
  for (const failure of ["task", "registration", "ledger", "opening", "closing", "verifier"] as const) {
    const status = calls(), turn = calls();
    const owner = new FileScheduler(path, { journal: { ...journal(status), audit: async () => {
      if (failure === "task") throw Error("failed Task audit");
    } } }).usingTask3Step(async () => failure !== "verifier", read => read());
    const native = indexedJournal(turn);
    const source = owner.usingJournal({ ...native, stableRead: async (_opening, run) => run({ audit: async data => {
      await native.audit(data);
      if (failure === "opening" && turn.audits === 1 || failure === "closing" && turn.audits === 2) throw Error("failed turn audit");
    } }) });
    let inspected = false;
    try {
      await assert.rejects(source.inspectStableState(async () => { inspected = true; }, { auditAfterAuthority: true,
        projectTask: { id: work.requestId, read: async () => {
          // The historical detail renderer can downgrade a failed status read.
          // The enclosing turn must still reject the failed shared audit.
          await owner.readTask3Status(work.requestId).catch(() => null);
          if (failure === "ledger") await writeFile(path, bytes + JSON.stringify(setCapacityEvent()) + "\n");
          return failure !== "registration";
        } } }), /failed|changed|did not close|rejected/);
      if (failure === "opening" || failure === "verifier") assert.equal(inspected, false);
    } finally { if (failure === "ledger") await writeFile(path, bytes); }
  }
}));

test("opted-in historical reads preserve Task order and drain only the failing group", async () => fixture(async root => {
  const path = join(root, "scheduler.jsonl");
  const items = Array.from({ length: 6 }, (_, index) => {
    const original = task3Work(join(root, "checkout-" + index));
    return { ...original, id: original.id.slice(0, -1) + index, requestId: original.requestId.slice(0, -1) + index };
  });
  const events = [configureEvent(), ...items.flatMap((work, index) => [
    task3SchedulerEvent(work, "submit-" + index, at, { type: "submit", work }),
    task3SchedulerEvent(work, "claim-" + index, at, { type: "claim", workId: work.id }),
    task3SchedulerEvent(work, "settle-" + index, at, { type: "settle", workId: work.id, outcome: "verified", evidenceRef: "fixture", actualCostUsd: null }),
  ])];
  await writeFile(path, events.map(event => JSON.stringify(event)).join("\n") + "\n");
  for (const fail of [true, false]) {
    const trace: string[] = [];
    let open!: () => void, release!: () => void;
    const started = new Promise<void>(resolve => { open = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    const scheduler = new FileScheduler(path, { journal: journal(calls()) }).usingTask3Step(async ({ event }) => {
      trace.push(event.key);
      if (event.key === "submit-1") { open(); await gate; }
      return !fail || event.key !== "submit-0";
    }, async read => { try { return await read(); } finally { trace.push("closed"); } }, { independentTasks: true });
    const reading = scheduler.read();
    const outcome = fail ? assert.rejects(reading, /rejected/) : reading;
    try {
      await Promise.race([started, reading.then(() => assert.fail("did not observe a concurrent group"))]);
      await new Promise<void>(done => setImmediate(done));
      assert.ok(trace.includes("submit-3"));
      assert.ok(!trace.includes("claim-1") && !trace.includes("submit-4") && !trace.includes("closed"));
    } finally { release(); await outcome; }
    assert.equal(trace.at(-1), "closed");
    assert.equal(trace.includes("submit-4"), !fail);
    const one = ["submit-1", "claim-1", "settle-1"];
    assert.deepEqual(trace.filter(key => key.endsWith("-1")), fail ? one : [...one, ...one]);
  }
}));

test("a stable inspection shares one Task3 scope between two journal audits", async () => fixture(async root => {
  const { path, bytes, work } = await seedTask3Log(root), counts = calls();
  const scheduler = new FileScheduler(path, { journal: journal(counts) }).usingTask3Step(async () => {
    counts.trace.push("verify"); return true;
  }, async read => {
    counts.trace.push("open");
    try { return await read(); } finally { counts.trace.push("close"); }
  });

  await scheduler.inspectStableState(async state => {
    counts.trace.push("inspect");
    assert.deepEqual(state?.entries.map(entry => entry.work), [work]);
    state!.entries.length = 0;
    await assert.rejects(scheduler.read(), /recursive read/);
  });
  assert.deepEqual(counts.trace, ["open", "verify", "audit", "inspect", "audit", "verify", "close"]);
  assert.equal(counts.storage, 1);
  assert.deepEqual((await scheduler.read()).state?.entries.map(entry => entry.work), [work]);
  assert.equal(await readFile(path, "utf8"), bytes);
}));

test("an overlapping audit gates ordinary reads and keeps the two audits for stable inspection", async () => fixture(async root => {
  const { path, bytes } = await seedTask3Log(root), counts = calls(), trace = counts.trace;
  const base = journal(counts);
  let alterDuringFinalAudit = false;
  const native = { ...base, audit: async (snapshot: Parameters<typeof base.audit>[0]) => {
    await base.audit(snapshot);
    if (alterDuringFinalAudit) await writeFile(path, bytes + JSON.stringify(setCapacityEvent()) + "\n");
  }, auditReplay: async (snapshot: { path: string; bytes: string }, replay: () => Promise<void>) => {
    assert.deepEqual(snapshot, { path, bytes });
    trace.push("audit-open"); await replay(); trace.push("audit-close");
  } };
  const scheduler = new FileScheduler(path, { journal: native }).usingTask3Step(async () => {
    trace.push("verify"); return true;
  }, async read => read());
  assert.equal((await scheduler.read()).state?.entries.length, 1);
  assert.deepEqual(trace, ["audit-open", "verify", "audit-close", "verify"]);
  trace.length = 0;
  await scheduler.inspectStableState(async () => { trace.push("inspect"); });
  assert.deepEqual(trace, ["audit-open", "verify", "audit-close", "inspect", "audit", "verify"]);
  trace.length = 0;
  await scheduler.inspectStableState(async () => { trace.push("inspect"); }, { auditAfterAuthority: true });
  assert.deepEqual(trace, ["audit-open", "verify", "audit-close", "inspect", "verify", "audit"]);
  alterDuringFinalAudit = true;
  await assert.rejects(scheduler.inspectStableState(async () => {}, { auditAfterAuthority: true }),
    /scheduler changed during closing journal audit/);
}));

test("an early audit failure drains the in-flight replay without inspecting or releasing storage early", async () => fixture(async root => {
  const { path } = await seedTask3Log(root), counts = calls();
  let start!: () => void, release!: () => void, returned = false;
  const started = new Promise<void>(resolve => { start = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  const native = { ...journal(counts),
    withStorage: async <T>(run: () => Promise<T>) => { try { return await run(); } finally { returned = true; } },
    auditReplay: async (_snapshot: { path: string; bytes: string }, replay: () => Promise<void>) => {
      void replay();
      await started;
      throw Error("native audit failed");
    },
  };
  const scheduler = new FileScheduler(path, { journal: native }).usingTask3Step(async () => { start(); await gate; return true; }, read => read());
  const reading = scheduler.inspectStableState(async () => assert.fail("inspection started after a failed audit"));
  try { await started; await Promise.resolve(); assert.equal(returned, false); }
  finally { release(); }
  await assert.rejects(reading, /native audit failed/);
  assert.equal(returned, true);
  assert.equal(counts.audits, 0);
}));

test("stable inspection holds if the ledger or original authority changes during it", async () => fixture(async root => {
  const { path, bytes } = await seedTask3Log(root);
  for (const change of ["ledger", "authority"] as const) {
    const counts = calls();
    let changed = false;
    const native = { ...journal(counts), auditReplay: async (_snapshot: { path: string; bytes: string }, replay: () => Promise<void>) => {
      counts.audits++;
      await replay();
    } };
    const scheduler = new FileScheduler(path, { journal: native }).usingTask3Step(async () => true, async read => {
      const result = await read();
      if (changed && change === "authority") throw Error("original authority changed at closing");
      return result;
    });
    try {
      await assert.rejects(scheduler.inspectStableState(async () => {
        changed = true;
        if (change === "ledger") await writeFile(path, bytes + JSON.stringify(setCapacityEvent()) + "\n");
      }), change === "ledger" ? /scheduler changed/ : /original authority changed/);
      assert.equal(counts.audits, change === "ledger" ? 1 : 2);
      assert.equal(counts.appendIntents, 0);
    } finally { await writeFile(path, bytes); }
  }
}));

test("indexed startup matches capacity inside the audited observation and keeps the writer fence", async () => fixture(async root => {
  const { path, bytes } = await seedTask3Log(root), counts = calls();
  const scheduler = new FileScheduler(path, { journal: journal(counts) }).usingTask3Step(async () => true, read => read());
  const lock = path + ".lock";
  const admit: Parameters<FileScheduler["inspectStartupSubscription"]>[1] = inspect => scheduler.inspectStableState(async state => {
    await access(lock);
    inspect(state);
  });

  assert.equal(await scheduler.inspectStartupSubscription(undefined, admit), true);
  assert.equal(await scheduler.inspectStartupSubscription({ maxConcurrent: 2, planners: 0, workers: 2 }, admit), true);
  assert.equal(await scheduler.inspectStartupSubscription({ maxConcurrent: 1, planners: 0, workers: 1 }, admit), false);
  assert.equal(counts.audits, 6);
  assert.equal(counts.appendIntents, 0);
  await assert.rejects(access(lock), { code: "ENOENT" });

  await assert.rejects(scheduler.inspectStartupSubscription(undefined, async () => {}), /observation missing/);
  await assert.rejects(scheduler.inspectStartupSubscription(undefined, async inspect => { inspect(null); inspect(null); }), /observed twice/);
  await writeFile(lock, "retained writer", { flag: "wx" });
  await assert.rejects(scheduler.inspectStartupSubscription(undefined, async () => assert.fail("stale writer must hold")), { code: "EEXIST" });
  assert.equal(await readFile(lock, "utf8"), "retained writer");
  assert.equal(await readFile(path, "utf8"), bytes);
}));

test("a planner append replays Task3 history only when the journal has no unpublished intent", async () => fixture(async root => {
  const { path, bytes } = await seedTask3Log(root);
  let indexedBytes = bytes;
  const verifiedSnapshots: string[] = [];
  const native: SchedulerJournal = {
    withStorage: run => run(),
    audit: async snapshot => assert.equal(snapshot.bytes, indexedBytes),
    appendIntent: async input => {
      assert.equal(input.previousBytes, indexedBytes);
      indexedBytes += input.bytes;
    },
  };
  const scheduler = new FileScheduler(path, { journal: native }).usingTask3(async () => {
    const physicalBytes = await readFile(path, "utf8");
    assert.equal(physicalBytes, indexedBytes, "Task3 registration requires a clean runtime baseline");
    verifiedSnapshots.push(physicalBytes);
    return true;
  });
  const submit = { key: "planner-submit", at, action: { type: "submit" as const, work: {
    id: "planner-work", parentId: null, dependencies: [], role: "astra" as const,
    checkout: join(root, "other-checkout"), checkoutMode: "read" as const, resources: [],
    reserveUsd: 0, execution: "direct" as const,
  } } };

  const state = await scheduler.append(submit);
  const expected = bytes + JSON.stringify(submit) + "\n";
  assert.equal(state.entries.at(-1)?.work.id, "planner-work");
  assert.equal(await readFile(path, "utf8"), expected);
  assert.deepEqual(verifiedSnapshots, [bytes, bytes, expected, expected]);
}));

test("read scope requires exactly one in-scope read and rejects missing, repeated, and escaped callbacks", async () => fixture(async root => {
  const noReadCounts = calls();
  const missing: Task3SchedulerReadScope = async <T>(_read: () => Promise<T>) => undefined as T;
  const missingScheduler = new FileScheduler(join(root, "missing.jsonl"), { journal: journal(noReadCounts) })
    .usingTask3(async () => true, missing);
  await assert.rejects(missingScheduler.read());
  assert.equal(noReadCounts.audits, 0, "a scope that skips its callback performs no checked read");

  const repeatedCounts = calls();
  const repeated: Task3SchedulerReadScope = async <T>(read: () => Promise<T>) => {
    const value = await read();
    await read();
    return value;
  };
  const repeatedScheduler = new FileScheduler(join(root, "repeated.jsonl"), { journal: journal(repeatedCounts) })
    .usingTask3(async () => true, repeated);
  await assert.rejects(repeatedScheduler.read());

  const escapedCounts = calls();
  let escapedRead: (() => Promise<unknown>) | undefined;
  const escaped: Task3SchedulerReadScope = async <T>(read: () => Promise<T>) => {
    escapedRead = read as () => Promise<unknown>;
    return undefined as T;
  };
  const escapedScheduler = new FileScheduler(join(root, "escaped.jsonl"), { journal: journal(escapedCounts) })
    .usingTask3(async () => true, escaped);
  await assert.rejects(escapedScheduler.read());
  assert.ok(escapedRead);
  await assert.rejects(escapedRead!(), /repeated|expired/i);
  assert.equal(escapedCounts.audits, 0);
}));

test("concurrent scheduler reads receive separate one-shot scope invocations", async () => fixture(async root => {
  const counts = calls(), scopeInvocations: number[] = [];
  let release!: () => void;
  const bothScopesEntered = new Promise<void>(resolve => { release = resolve; });
  const readScope: Task3SchedulerReadScope = async <T>(read: () => Promise<T>) => {
    const index = scopeInvocations.length;
    scopeInvocations.push(0);
    if (scopeInvocations.length === 2) release();
    await bothScopesEntered;
    const value = await read();
    scopeInvocations[index]++;
    return value;
  };
  const scheduler = new FileScheduler(join(root, "concurrent.jsonl"), { journal: journal(counts) })
    .usingTask3(async () => true, readScope);

  await Promise.all([scheduler.read(), scheduler.read()]);
  assert.deepEqual(scopeInvocations, [1, 1]);
  assert.equal(counts.audits, 2);
}));

test("a detached continuation cannot read or mutate after its registered scope closes", async () => fixture(async root => {
  const { path, bytes } = await seedTask3Log(root), counts = calls();
  let scheduler!: FileScheduler;
  let detached!: Promise<void>;
  let scheduled = false;
  const readScope: Task3SchedulerReadScope = async <T>(read: () => Promise<T>) => {
    const value = await read();
    if (!scheduled) {
      scheduled = true;
      detached = new Promise<void>((resolve, reject) => setImmediate(() => {
        void (async () => {
          await assert.rejects(scheduler.read(), /fresh boundary outside Task3 read scope/i);
          await assert.rejects(scheduler.append(setCapacityEvent("detached-append")), /fresh boundary outside Task3 read scope/i);
        })().then(resolve, reject);
      }));
    }
    return value;
  };
  scheduler = new FileScheduler(path, { journal: journal(counts) })
    .usingTask3(async () => true, readScope);

  await scheduler.read();
  await detached;
  assert.equal(counts.audits, 1);
  assert.equal(counts.appendIntents, 0);
  assert.equal(await readFile(path, "utf8"), bytes);
}));

test("recursive reads and scheduler mutations are blocked before journal writes, while external append stays outside scope", async () => fixture(async root => {
  const { path, work, bytes } = await seedTask3Log(root), counts = calls();
  const incomingVerifierScopes: boolean[] = [];
  let scopeActive = false;
  const verifier: Task3SchedulerVerifier = async ({ event }) => {
    if (event.key === "task3-submit-incoming") incomingVerifierScopes.push(scopeActive);
    return true;
  };
  let scheduler!: FileScheduler;
  let scopes = 0, checkedReentry = false;
  const readScope: Task3SchedulerReadScope = async <T>(read: () => Promise<T>) => {
    scopes++;
    scopeActive = true;
    try {
      const value = await read();
      if (!checkedReentry) {
        checkedReentry = true;
        await assert.rejects(scheduler.read(), /fresh boundary outside Task3 read scope/i);
        await assert.rejects(scheduler.append(setCapacityEvent("inside-scope")), /fresh boundary outside Task3 read scope/i);
        await assert.rejects(scheduler.claim(work.id, "inside-claim"), /fresh boundary outside Task3 read scope/i);
        await assert.rejects(scheduler.ensureSubscriptionConfiguration({ maxConcurrent: 2, planners: 0, workers: 2 }),
          /fresh boundary outside Task3 read scope/i);
        await assert.rejects(scheduler.repairJournalPrefix(), /fresh boundary outside Task3 read scope/i);
        const changedScope: Task3SchedulerReadScope = async callback => callback();
        assert.throws(() => scheduler.usingTask3(verifier, changedScope), /Task3|scope|registered/i,
          "rebind with a different scope is forbidden");
      }
      return value;
    } finally { scopeActive = false; }
  };
  scheduler = new FileScheduler(path, { journal: journal(counts) }).usingTask3(verifier, readScope);

  await scheduler.read();
  assert.equal(scopes, 1);
  assert.equal(counts.storage, 1, "blocked nested operations do not enter the native storage writer");
  assert.equal(counts.appendIntents, 0);
  assert.equal(counts.repairs, 0);
  assert.equal(await readFile(path, "utf8"), bytes, "rejected nested operations preserve the scheduler bytes");

  const incomingWork: Task3ScheduledWork = { ...work,
    id: "task3-00000000-0000-5000-8000-000000000002", stepId: "write-step" };
  const incoming = task3SchedulerEvent(incomingWork, "task3-submit-incoming", at,
    { type: "submit", work: incomingWork });
  await scheduler.append(incoming);
  assert.equal(scopes, 3, "append's checked snapshots each receive a separate scope");
  assert.deepEqual(incomingVerifierScopes, [false, true, true],
    "incoming Task3 admission runs outside the read scope; the saved event is checked in a later read scope");
  assert.equal(counts.appendIntents, 1);
  assert.notEqual(await readFile(path, "utf8"), bytes);
}));

test("a trusted read hook closing failure rejects the read without publishing or changing bytes", async () => fixture(async root => {
  const { path, bytes } = await seedTask3Log(root), counts = calls();
  let scheduler!: FileScheduler;
  const closingFailure: Task3SchedulerReadScope = async <T>(read: () => Promise<T>) => {
    await read();
    await assert.rejects(scheduler.append(setCapacityEvent("closing-failure-write")), /fresh boundary outside Task3 read scope/i);
    throw new Error("fixture read-scope close failure");
  };
  scheduler = new FileScheduler(path, { journal: journal(counts) })
    .usingTask3(async () => true, closingFailure);

  await assert.rejects(scheduler.read(), /fixture read-scope close failure/);
  assert.equal(counts.audits, 1, "the checked read and native audit completed before close failed");
  assert.equal(counts.appendIntents, 0);
  assert.equal(await readFile(path, "utf8"), bytes);
}));

test("closing authentication rejects a read when scheduler bytes change inside the trusted hook", async () => fixture(async root => {
  const { path, bytes } = await seedTask3Log(root), counts = calls(), tampered = bytes + "fixture-close-tamper\n";
  const mutatingClose: Task3SchedulerReadScope = async <T>(read: () => Promise<T>) => {
    const value = await read();
    await writeFile(path, tampered, "utf8");
    return value;
  };
  const scheduler = new FileScheduler(path, { journal: journal(counts) })
    .usingTask3(async () => true, mutatingClose);

  await assert.rejects(scheduler.read());
  assert.equal(counts.audits, 1);
  assert.equal(counts.appendIntents, 0);
  assert.equal(await readFile(path, "utf8"), tampered, "the read detects but does not overwrite close-hook mutation");
}));

test("first model assignment verifies T3 history without changing the recovery scheduler",async()=>fixture(async root=>{
  const {initialModelSettingsSource}=await import("../src/server/orchestration/versionedTaskStartup.ts");
  const {mkdir}=await import("node:fs/promises");
  const {path,bytes}=await seedTask3Log(root);
  const registration={root:join(root,"task-state","master-conversations"),turnRoot:join(root,"task-state","master-turns"),schedulerPath:path};
  const configuration={setup:{root},current:async()=>({schema:"negi-project-configuration/1",hash:"boot",projects:[{}]})} as never;
  const source=await initialModelSettingsSource(configuration,"boot",registration);
  const recovery=new FileScheduler(path,{journal:journal(calls())});
  const modelReader=new FileScheduler(path,{task3Source:source,journal:journal(calls())});
  const inspect=(s:FileScheduler)=>s.inspectStableState(async state=>{assert.equal(state?.entries.length,1)});
  await assert.rejects(inspect(modelReader),/requires its original verifier and journal/);
  let verified=0;
  source.usingTask3(async()=>{verified++;return true});
  await inspect(modelReader);
  assert.ok(verified>0);
  await assert.rejects(inspect(recovery),/requires its original verifier and journal/);
  await assert.rejects(initialModelSettingsSource(configuration,"changed",registration),/original first/);
  await assert.rejects(initialModelSettingsSource(configuration,"boot",{...registration,schedulerPath:join(root,"other")}),/roots differ/);
  const dir=join(root,"authoring","task3-execution");
  await mkdir(dir,{recursive:true});
  await writeFile(join(dir,"shared-scheduler-intent.json"),"{}");
  await assert.rejects(initialModelSettingsSource(configuration,"boot",registration),/reconciliation/);
  assert.equal(await readFile(path,"utf8"),bytes);
}));

test("Task3 submission and claim reuse only the audited readback under one writer lock",async()=>fixture(async root=>{
  const path=join(root,"scheduler.jsonl"), work=task3Work(join(root,"checkout"));
  await writeFile(path,JSON.stringify(configureEvent())+"\n");
  const counts=calls(), native=journal(counts);
  const scheduler=new FileScheduler(path,{journal:native}).usingTask3Step(async()=>true,read=>read(),{independentTasks:true});
  const prepare=async()=>{await access(path+".lock");assert.equal(counts.audits,1)};
  const claimed=await scheduler.submitAndTryClaimTask3(work,prepare);
  assert.equal(claimed?.claimKey,"task3-claim-"+work.id);
  assert.equal(counts.storage,1);
  assert.equal(counts.appendIntents,2);
  assert.equal(counts.audits,3);
  await assert.rejects(scheduler.submitAndTryClaimTask3(work,async()=>assert.fail()),/status-only/);
  assert.equal(counts.appendIntents,2);
  assert.deepEqual((await scheduler.read()).events.map(e=>e.action.type),["configure","submit","claim"]);
}));

test("Task3 never claims after failed submit readback and resumes the queued work without resubmission",async()=>fixture(async root=>{
  const path=join(root,"scheduler.jsonl"),work=task3Work(join(root,"checkout"));
  await writeFile(path,JSON.stringify(configureEvent())+"\n");
  const counts=calls(),native=journal(counts);
  const scheduler=new FileScheduler(path,{journal:{...native,audit:async snapshot=>{
    await native.audit(snapshot);
    if(counts.audits===2)throw Error("submit audit failed");
  }}}).usingTask3Step(async()=>true,read=>read(),{independentTasks:true});
  await assert.rejects(scheduler.submitAndTryClaimTask3(work,async()=>{}),/submit audit failed/);
  assert.equal(counts.appendIntents,1);
  assert.equal((await scheduler.read()).state?.entries[0].status,"queued");
  await assert.rejects(scheduler.submitAndTryClaimTask3({...work,checkout:join(root,"other")},async()=>{}),/status-only/);
  const before=counts.audits;
  assert.equal((await scheduler.submitAndTryClaimTask3(work,async()=>{}))?.status,"running");
  assert.equal(counts.audits-before,2);
  assert.equal(counts.appendIntents,2);
}));

test("Task3 combined admission queues competing work on the same account until settlement",async()=>fixture(async root=>{
  const {path,work}=await seedTask3Log(root),counts=calls();
  const scheduler=new FileScheduler(path,{journal:journal(counts)}).usingTask3Step(async()=>true,read=>read(),{independentTasks:true});
  await scheduler.tryClaim(work.id,"active");
  const other={...work,id:"task3-00000000-0000-5000-8000-000000000002",checkout:join(root,"other"),
    requestId:"22222222-2222-4222-8222-222222222222"};
  const claim=()=>scheduler.submitAndTryClaimTask3(other,async()=>{});
  assert.equal(await claim(),null);
  const bytes=await readFile(path,"utf8");
  assert.equal(await claim(),null);
  assert.equal(await readFile(path,"utf8"),bytes);
  await scheduler.append(task3SchedulerEvent(work,"settle",at,{type:"settle",workId:work.id,
    outcome:"verified",evidenceRef:"fixture",actualCostUsd:null}));
  assert.equal((await claim())?.status,"running");
  const {events}=await scheduler.read();
  assert.equal(events.filter(e=>e.action.type==="submit"&&e.action.work.id===other.id).length,1);
}));

test("status and admission reuse only settled unrelated evidence on the same audited log",async()=>fixture(async root=>{
  const path=join(root,"scheduler.jsonl"),work=task3Work(join(root,"current"));
  const historical=Array.from({length:32},(_,index)=>({...work,
    id:work.id.slice(0,-3)+String(index+2).padStart(3,"0"),requestId:work.requestId.slice(0,-3)+String(index+2).padStart(3,"0")}));
  const events=[configureEvent(),...historical.flatMap((other,i)=>[
    task3SchedulerEvent(other,"submit-"+i,at,{type:"submit",work:other}),
    task3SchedulerEvent(other,"claim-"+i,at,{type:"claim",workId:other.id}),
    task3SchedulerEvent(other,"done-"+i,at,{type:"settle",workId:other.id,outcome:"verified",evidenceRef:"fixture",actualCostUsd:null})
  ])];
  await writeFile(path,events.map(e=>JSON.stringify(e)).join("\n")+"\n");
  const seen=new Set<string>(),counts=calls();
  let rejectActive=false;
  const scheduler=new FileScheduler(path,{journal:{...journal(counts),auditReplay:async(snapshot,replay)=>{
    assert.equal(snapshot.bytes,await readFile(path,"utf8"));
    counts.audits++;
    await replay();
  }}}).usingTask3Step(async review=>{
    seen.add(review.work.requestId);

    return !rejectActive||review.work.id!==work.id;
  },read=>read(),{independentTasks:true});
  await scheduler.readTask3Status(work.requestId);
  assert.equal(seen.size,32);
  seen.clear();
  const audits=counts.audits;
  await scheduler.readTask3Status(work.requestId);
  assert.equal(counts.audits,audits+1);
  assert.equal(seen.size,0);
  await scheduler.readTask3Status(historical[0].requestId);
  assert.ok(seen.has(historical[0].requestId));
  await scheduler.readTask3Status(work.requestId);
  seen.clear();
  await writeFile(path,await readFile(path,"utf8")+JSON.stringify(setCapacityEvent())+"\n");
  await scheduler.readTask3Status(work.requestId);
  assert.equal(seen.size,32);
  seen.clear();
  assert.equal((await scheduler.submitAndTryClaimTask3(work,async()=>{}))?.status,"running");
  assert.deepEqual([...seen],[work.requestId]);
  seen.clear();
  await scheduler.readTask3Status(work.requestId);
  assert.equal(seen.size,33);
  seen.clear();
  rejectActive=true;
  await assert.rejects(scheduler.readTask3Status(work.requestId));
  assert.deepEqual([...seen],[work.requestId]);
  rejectActive=false;
  await scheduler.readTask3Status(work.requestId);
  assert.equal(seen.size,33);
}));

test("live Task3 renewal checks the journal and active work, reopens all originals on change, and cannot be copied",async()=>fixture(async root=>{
  const path=join(root,"scheduler.jsonl"),work=task3Work(join(root,"current"));
  const historical=Array.from({length:32},(_,index)=>({...work,
    id:work.id.slice(0,-3)+String(index+2).padStart(3,"0"),requestId:work.requestId.slice(0,-3)+String(index+2).padStart(3,"0")}));
  const events=[configureEvent(),...historical.flatMap((other,i)=>[
    task3SchedulerEvent(other,"submit-"+i,at,{type:"submit",work:other}),
    task3SchedulerEvent(other,"claim-"+i,at,{type:"claim",workId:other.id}),
    task3SchedulerEvent(other,"done-"+i,at,{type:"settle",workId:other.id,outcome:"verified",evidenceRef:"fixture",actualCostUsd:null})
  ])];
  await writeFile(path,events.map(e=>JSON.stringify(e)).join("\n")+"\n");
  const seen=new Set<string>(),counts=calls();
  let rejectActive=false, pastReviews=0;
  const scheduler=new FileScheduler(path,{journal:{...journal(counts),auditReplay:async(snapshot,replay)=>{
    assert.equal(snapshot.bytes,await readFile(path,"utf8"));
    counts.audits++;
    await replay();
  }}}).usingTask3Step(async review=>{
    seen.add(review.work.requestId);
    if(review.work.id!==work.id)pastReviews++;
    return !rejectActive||review.work.id!==work.id;
  },read=>read(),{independentTasks:true});
  const claim=(await scheduler.submitAndTryClaimTask3(work,async()=>{}))!;
  assert.equal(seen.size,33);
  assert.equal(pastReviews,32*3*2,"authenticate every historical event twice, only on the initial full replay");
  await assert.rejects(scheduler.readRunningTask3(structuredClone(claim)),/Original running/);
  seen.clear();
  const audits=counts.audits;
  assert.deepEqual((await scheduler.readRunningTask3(claim)).entry,claim);
  assert.equal(counts.audits,audits+1);
  assert.deepEqual([...seen],[work.requestId]);
  await scheduler.read();
  assert.equal(seen.size,33,"ordinary reads still check completed tasks");
  await scheduler.append(setCapacityEvent());
  seen.clear();
  await scheduler.readRunningTask3(claim);
  assert.equal(seen.size,33,"a changed log requires a full replay");
  rejectActive=true;
  await assert.rejects(scheduler.readRunningTask3(claim),/rejected/);
  await assert.rejects(scheduler.readRunningTask3(claim),/Original running/);
}));

test("a live renewal cannot skip the active registration, even when the ledger has not changed",async()=>fixture(async root=>{
  const path=join(root,"scheduler.jsonl"),work=task3Work(join(root,"current"));
  await writeFile(path,JSON.stringify(configureEvent())+"\n");
  let allowed=true;
  const scheduler=new FileScheduler(path,{journal:journal(calls())})
    .usingTask3Step(async()=>allowed,read=>read(),{independentTasks:true});
  const claim=(await scheduler.submitAndTryClaimTask3(work,async()=>{}))!;
  allowed=false;
  await assert.rejects(scheduler.readRunningTask3(claim),/rejected/);
  allowed=true;
  await assert.rejects(scheduler.readRunningTask3(claim),/Original running/);
}));

test("one replay brackets all per-step anchors with fresh shared binding checks", async t => fixture(async root => {
  const { Task3StepScheduler } = await import("../src/server/orchestration/task3StepScheduling.ts");
  const { task3SharedWorkAnchor, task3SharedSchedulerIntent } = await import("../src/server/orchestration/task3SchedulerWork.ts");
  const { canonicalTaskBindingJson: encode, canonicalTaskBindingHash: hash } = await import("../src/server/orchestration/taskModelBinding.ts");
  const { lstat } = await import("node:fs/promises");
  const path = join(root, "scheduler.jsonl");
  await writeFile(path, "");
  const parent = await lstat(root, { bigint: true }), file = await lstat(path, { bigint: true });
  const intent = task3SharedSchedulerIntent(root, path, { parentDev: String(parent.dev), parentIno: String(parent.ino),
    dev: String(file.dev), ino: String(file.ino) });
  const origin = join(root, "shared-scheduler-origin.json");
  await writeFile(join(root, "shared-scheduler-intent.json"), encode(intent));
  await writeFile(origin, encode({ schema: "negi-task3-shared-scheduler-origin/1", intentSha256: hash(intent) }));
  const host = new Task3StepScheduler({ root } as ConstructorParameters<typeof Task3StepScheduler>[0], new FileScheduler(path));
  const work = task3Work(join(root, "worker"));
  const steps = Array.from({length: 8}, (_, i) => ({ ...work, stepId: "read-" + i, requestId: work.requestId.slice(0,-1) + i }));
  for (const step of steps) await writeFile(join(root, step.stepId), encode(task3SharedWorkAnchor(path, step)));
  // Isolate physical checks from the separate registration fixture.
  const hooks = host as any;
  t.mock.method(hooks, "original", async () => ({}));
  t.mock.method(hooks, "anchorPath", (_config: unknown, id: string) => join(root, id));
  const binding = t.mock.method(hooks, "binding");
  const files = t.mock.method(hooks, "verifyAnchorFile");
  const replay = (change?: () => Promise<void>) => host["readScope"](async () => {
    await Promise.all(steps.map(step => host["verify"]({ path, work: step, previous: null,
      event: task3SchedulerEvent(step, step.stepId, at, { type: "submit", work: step }) })));
    await change?.();
  });
  await replay();
  assert.equal(binding.mock.callCount(), 2);
  assert.equal(files.mock.callCount(), 2 * steps.length);
  const last = join(root, steps.at(-1)!.stepId);
  const bytes = await readFile(last);
  await assert.rejects(replay(() => writeFile(last, "{}")), /work anchor differs/);
  await writeFile(last, bytes);
  await assert.rejects(replay(() => writeFile(origin, "{}")), /physical identity differs/);
  await assert.rejects(replay(), /physical identity differs/);
}));

test("only paired startup inspections share settled Task3 evidence on an unchanged indexed journal",async()=>fixture(async root=>{
  const path=join(root,"scheduler.jsonl"), live=task3Work(join(root,"current"));
  const old={...live,id:live.id.slice(0,-3)+"002",requestId:live.requestId.slice(0,-3)+"002"};
  const events=[configureEvent(),
    task3SchedulerEvent(old,"submit-old",at,{type:"submit",work:old}),
    task3SchedulerEvent(old,"claim-old",at,{type:"claim",workId:old.id}),
    task3SchedulerEvent(old,"done-old",at,{type:"settle",workId:old.id,outcome:"verified",evidenceRef:"fixture",actualCostUsd:null}),
    task3SchedulerEvent(live,"submit-live",at,{type:"submit",work:live})];
  await writeFile(path,events.map(e=>JSON.stringify(e)).join("\n")+"\n");
  const seen=new Set<string>(), counts=calls();
  const create=()=>new FileScheduler(path).usingTask3Step(async review=>{
    seen.add(review.work.id); return true;
  },read=>read(),{independentTasks:true});
  const source=create();
  const inspect=(task3Source=source)=>new FileScheduler(path,{task3Source}).usingJournal(journal(counts))
    .inspectStableState(async state=>{assert.equal(state?.entries.length,2)});
  const pair=startupInspections();
  await pair(inspect);
  assert.equal(seen.size,2);
  seen.clear();
  await pair(inspect);
  assert.deepEqual([...seen],[live.id]);
  assert.equal(counts.audits,4);
  await pair(inspect);
  assert.ok(seen.has(old.id));
  for(const mode of ["failed","authority","changed"]){
    const run=startupInspections();
    if(mode==="failed") await assert.rejects(run(async()=>{await inspect(); throw Error("held")}),/held/);
    else await run(inspect);
    seen.clear();
    if(mode==="changed")await writeFile(path,await readFile(path,"utf8")+JSON.stringify(setCapacityEvent())+"\n");
    await run(()=>inspect(mode==="authority"?create():source));
    assert.equal(seen.size,2,mode);
  }
}));

test("restart authenticates the prefix, revisits paused workflows and new events, and never authorizes dispatch",async()=>fixture(async root=>{
  const {Participants}=await import("../src/server/participants/store.ts");
  const {HumanReviewProofStore}=await import("../src/server/orchestration/humanReviewProof.ts");
  const {StartupCheckpoint}=await import("../src/server/orchestration/startupCheckpoint.ts");
  const {currentStartupCheckpoint}=await import("../src/server/orchestration/scheduler.ts");
  const key=await HumanReviewProofStore.open(join(root,"proofs"));
  const path=join(root,"scheduler.jsonl"), db=join(root,"participants.sqlite");
  const first=task3Work(join(root,"checkout"));
  const work=(n:string)=>({...first,id:first.id.slice(0,-1)+n,requestId:first.requestId.slice(0,-1)+n});
  const paused=work("2"), live=work("3");
  const settled=(w:Task3ScheduledWork)=>[
    task3SchedulerEvent(w,"submit-"+w.id,at,{type:"submit",work:w}),
    task3SchedulerEvent(w,"claim-"+w.id,at,{type:"claim",workId:w.id}),
    task3SchedulerEvent(w,"finish-"+w.id,at,{type:"settle",workId:w.id,outcome:"verified",evidenceRef:"fixture",actualCostUsd:null})];
  const encode=(events:unknown[])=>events.map(e=>JSON.stringify(e)).join("\n")+"\n";
  const prefix=encode([configureEvent(),...settled(first),...settled(paused),
    task3SchedulerEvent(live,"submit-live",at,{type:"submit",work:live})]);
  await writeFile(path,prefix);
  const seen=new Set<string>();
  const run=async (context="boot", fail="", plain=false)=>{
    const store=new Participants(db);
    seen.clear();
    try {
      const counts=calls();
      const source=new FileScheduler(path).usingTask3Step(async ({work})=>{
        seen.add(work.id);
        currentStartupCheckpoint()?.workflow(work.requestId,work.id===paused.id?[work.stepId,"edit"]:[work.stepId]);
        return fail!==work.id;
      },read=>read(),{independentTasks:true});
      const guard=journal(counts);
      if (fail==="inventory") guard.audit=async()=>{throw Error("inventory held");};
      let snapshot:unknown;
      const scheduler=new FileScheduler(path,{task3Source:source}).usingJournal(guard);
      const inspect=async()=>{
        await scheduler.inspectStableState(async state=>{snapshot=state;});
        if(fail==="after")throw Error("outer admission failed");
      };
      if(plain)await inspect();
      else {
        const before = store.readStartupCheckpoint();
        const verified = await startupInspections()(inspect,new StartupCheckpoint(store,key,context,path));
        assert.equal(store.readStartupCheckpoint(), before);
        if (fail === "release") throw Error("guard release failed");
        await verified?.publish();
      }
      assert.equal(counts.audits,2);
      assert.equal(counts.appendIntents,0);
      return {snapshot,marker:store.readStartupCheckpoint()};
    } finally {store.close();}
  };
  await assert.rejects(run("boot","after"),/outer admission failed/);
  await assert.rejects(run("boot","release"),/guard release failed/);
  const cold=await run();
  assert.ok(cold.marker);
  assert.equal(seen.size,3);
  assert.deepEqual(await run(),cold);
  assert.deepEqual([...seen].sort(),[paused.id,live.id]);
  await assert.rejects(run("boot",live.id),/authority unavailable/);
  await assert.rejects(run("boot",first.id,true),/authority unavailable/);
  const extra=work("4");
  const extended=prefix+encode([...settled(extra)]);
  await writeFile(path,extended);
  await assert.rejects(run("boot","inventory"),/inventory held/);
  const next=await run();
  assert.deepEqual([...seen].sort(),[paused.id,live.id,extra.id]);
  assert.notEqual(next.marker,cold.marker);
  assert.deepEqual(await run(),next);
  assert.equal(seen.size,2);
  assert.deepEqual((await run("boot","",true)).snapshot,next.snapshot);
  assert.equal(seen.size,4);
  const store=new Participants(db);
  const altered=JSON.parse(next.marker!);
  altered.body=altered.body.replace(paused.requestId,"other");
  store.saveStartupCheckpoint(JSON.stringify(altered));
  store.close();
  await run();
  assert.equal(seen.size,4);
  await run("changed-settings");
  assert.equal(seen.size,4);
  await writeFile(path,prefix);
  await assert.rejects(run("changed-settings",first.id),/authority unavailable/);
  await writeFile(path,extended.replace("fixture","another"));
  await assert.rejects(run("changed-settings",first.id),/authority unavailable/);
  await writeFile(path,extended+encode([configureEvent()]));
  await assert.rejects(run("changed-settings"),/duplicate event key/);
}));

test("startup external reads follow pending and appended work as completed history grows",async t=>fixture(async root=>{
  const {StartupCheckpoint}=await import("../src/server/orchestration/startupCheckpoint.ts");
  const {HumanReviewProofStore}=await import("../src/server/orchestration/humanReviewProof.ts");
  const {currentStartupCheckpoint}=await import("../src/server/orchestration/scheduler.ts");
  const key=await HumanReviewProofStore.open(join(root,"proofs"));
  const path=join(root,"scheduler.jsonl"), live=task3Work(join(root,"current"));
  const done=(n:number)=>{
    const suffix=String(n).padStart(8,"0");
    const work={...live,id:live.id.slice(0,-8)+suffix,requestId:live.requestId.slice(0,-8)+suffix};
    return [task3SchedulerEvent(work,"submit-"+n,at,{type:"submit",work}),
      task3SchedulerEvent(work,"claim-"+n,at,{type:"claim",workId:work.id}),
      task3SchedulerEvent(work,"settle-"+n,at,{type:"settle",workId:work.id,outcome:"verified",evidenceRef:"ok",actualCostUsd:null})];
  };
  for(const count of [10,100,1000]){
    let marker:string|undefined;
    const store={readStartupCheckpoint:()=>marker,saveStartupCheckpoint:(value:string)=>{marker=value;}};
    const run=async()=>{
      const ids=new Set<string>();
      let servedAt = 0;
      const source=new FileScheduler(path).usingTask3Step(async({work})=>{
        if (!ids.size) setImmediate(()=>{servedAt=ids.size;});
        ids.add(work.requestId);
        currentStartupCheckpoint()?.workflow(work.requestId,[work.stepId]);
        return true;
      },read=>read(),{independentTasks:true});
      const scheduler=new FileScheduler(path,{task3Source:source}).usingJournal(journal(calls()));
      const checkpoint=new StartupCheckpoint(store,key,"boot",path);
      const verified = await startupInspections()(()=>scheduler.inspectStableState(async()=>{}),checkpoint);
      await verified?.publish();
      if (count >= 100 && !checkpoint.restoredSteps)
        assert.ok(servedAt > 0 && servedAt < ids.size,"startup must service I/O during the replay");
      return {checked:ids.size,restored:checkpoint.restoredSteps};
    };
    const encode=(events:unknown[])=>events.map(e=>JSON.stringify(e)).join("\n")+"\n";
    const data=encode([configureEvent(),...Array.from({length:count},(_,i)=>done(i+2)).flat(),
      task3SchedulerEvent(live,"pending",at,{type:"submit",work:live})]);
    await writeFile(path,data);
    const cold=await run(),warm=await run();
    await writeFile(path,data+encode(done(count+2)));
    const appended=await run();
    assert.deepEqual([cold.checked,warm.checked,appended.checked],[count+1,1,2]);
    assert.deepEqual([cold.restored,warm.restored,appended.restored],[0,count,count]);
    t.diagnostic(JSON.stringify({count,cold,warm,appended}));
  }
}));

test("verified prefix preserves reservations, reconciliation and capacity across both startup checks",async()=>fixture(async root=>{
  const {StartupCheckpoint}=await import("../src/server/orchestration/startupCheckpoint.ts");
  const {HumanReviewProofStore}=await import("../src/server/orchestration/humanReviewProof.ts");
  const {currentStartupCheckpoint}=await import("../src/server/orchestration/scheduler.ts");
  const key=await HumanReviewProofStore.open(join(root,"proofs"));
  const path=join(root,"scheduler.jsonl"), work=task3Work(join(root,"current"));
  let marker="";
  const store={readStartupCheckpoint:()=>marker,saveStartupCheckpoint:(value:string)=>{marker=value;}};
  const config=configureEvent();
  config.action.budgetUsd=7;
  const events:SchedulerEvent[]=[config,
    task3SchedulerEvent(work,"submit",at,{type:"submit",work}),
    task3SchedulerEvent(work,"claim",at,{type:"claim",workId:work.id}),
    task3SchedulerEvent(work,"unknown",at,{type:"unknown",workId:work.id,reason:"確認待ち"}),
    {key:"legacy",at,action:{type:"submit",work:{id:"legacy",parentId:null,dependencies:[],
      role:"sol",checkout:join(root,"other"),checkoutMode:"write",resources:[],reserveUsd:3,execution:"direct"}}},
    {key:"legacy-start",at,action:{type:"claim",workId:"legacy"}},
    task3SchedulerEvent(work,"reconcile",at,{type:"reconcile",workId:work.id,outcome:"verified",
      evidenceRef:"確認済み",actualCostUsd:null})];
  const write=()=>writeFile(path,events.map(e=>JSON.stringify(e)).join("\n")+"\n");
  await write();
  const source=new FileScheduler(path).usingTask3Step(async({work})=>{
    currentStartupCheckpoint()?.workflow(work.requestId,[work.stepId]);
    return true;
  },read=>read(),{independentTasks:true});
  const scheduler=new FileScheduler(path,{task3Source:source}).usingJournal(journal(calls()));
  const compare=async(expected:number)=>{
    const checkpoint=new StartupCheckpoint(store,key,"boot",path);
    const pair=startupInspections();
    let reference:unknown, visits=0;
    await scheduler.inspectStableState(async state=>{reference=state;});
    const inspect=()=>scheduler.inspectStableState(async state=>{
      visits++;
      assert.deepEqual(state,reference);
    });
    const verified = await pair(inspect,checkpoint);
    await pair(inspect);
    await verified?.publish();
    assert.equal(visits,2);
    assert.equal(checkpoint.restoredSteps,expected);
  };
  await compare(0);
  await compare(1);
  const capacity=setCapacityEvent();
  capacity.action.capacity.maxConcurrent=1;
  events.push(capacity,{key:"legacy-end",at,action:{type:"settle",workId:"legacy",outcome:"verified",
    evidenceRef:"done",actualCostUsd:2}});
  await write();
  await compare(1);
  const previous=marker;
  // A valid tag with the wrong expected state simulates incompatible projection logic.
  const body=JSON.stringify({...JSON.parse(JSON.parse(marker).body),stateHash:"0".repeat(64)});
  marker=JSON.stringify({body,tag:await key.startupCheckpointTag(body)});
  let exposed=false;
  await assert.rejects(startupInspections()(()=>scheduler.inspectStableState(async()=>{exposed=true;}),
    new StartupCheckpoint(store,key,"boot",path)),/restored state differs/);
  assert.equal(exposed,false);
  marker=previous;
  events.push(task3SchedulerEvent(work,"claim-again",at,{type:"claim",workId:work.id}));
  await write();
  await assert.rejects(startupInspections()(()=>scheduler.inspectStableState(async()=>{exposed=true;}),
    new StartupCheckpoint(store,key,"boot",path)),/not eligible/);
  assert.equal(exposed,false);
  assert.equal(marker,previous);
}));

test("startup reuses settled failures without converting them to successes or losing unresolved work", async t => fixture(async root => {
  const { StartupCheckpoint } = await import("../src/server/orchestration/startupCheckpoint.ts");
  const { HumanReviewProofStore } = await import("../src/server/orchestration/humanReviewProof.ts");
  const { currentStartupCheckpoint } = await import("../src/server/orchestration/scheduler.ts");
  const key = await HumanReviewProofStore.open(join(root,"proofs"));
  const path = join(root,"scheduler.jsonl"), base = task3Work(join(root,"checkout"));
  const events: SchedulerEvent[] = [configureEvent()];
  let marker = "", reads = 0;
  let seen = new Set<string>();
  let partial: string | undefined;
  const store = {readStartupCheckpoint:()=>marker, saveStartupCheckpoint:(value:string)=>{ marker=value; }};
  const append = (i:number, status:"verified"|"failed"|"unknown") => {
    const suffix = String(i).padStart(3,"0");
    const work = {...base,id:base.id.slice(0,-3)+suffix,requestId:base.requestId.slice(0,-3)+suffix};
    events.push(task3SchedulerEvent(work,"submit-"+i,at,{type:"submit",work}),
      task3SchedulerEvent(work,"claim-"+i,at,{type:"claim",workId:work.id}));
    const reconcile = i <= 7 || status === "unknown";
    if (reconcile) events.push(task3SchedulerEvent(work,"unknown-"+i,at,{type:"unknown",workId:work.id,reason:"pending"}));
    if (status !== "unknown") events.push(task3SchedulerEvent(work,"end-"+i,at,{type:reconcile?"reconcile":"settle",
      workId:work.id,outcome:status,evidenceRef:"fixture",actualCostUsd:null}));
    return work;
  };
  for(let i=1;i<=35;i++) append(i,i<=9?"failed":"verified");
  const write = () => writeFile(path,events.map(e=>JSON.stringify(e)).join("\n")+"\n");
  await write();
  // Count one opening and one closing per distinct registration in each scope.
  const source = new FileScheduler(path).usingTask3Step(async ({work})=>{
    seen.add(work.requestId);
    currentStartupCheckpoint()?.workflow(work.requestId,work.requestId===partial ? [work.stepId,"edit"] : [work.stepId]);
    return true;
  },async read=>{
    seen=new Set();
    try { return await read(); } finally { reads+=2*seen.size; }
  },{independentTasks:true});
  const scheduler = new FileScheduler(path,{task3Source:source}).usingJournal(journal(calls()));
  const boot = async () => {
    let reference:unknown;
    await scheduler.inspectStableState(async state=>{reference=state;});
    reads=0;
    const pair=startupInspections();
    const inspect=()=>scheduler.inspectStableState(async state=>{
      assert.deepEqual(state,reference);
      assert.equal(state?.entries.filter(e=>e.status==="failed").length,partial ? 10 : 9);
    });
    const checkpoint=await pair(inspect,new StartupCheckpoint(store,key,"boot",path));
    const first=reads;
    await pair(inspect);
    await checkpoint?.publish();
    return [first,reads-first];
  };
  const cold=await boot(), warm=await boot();
  t.diagnostic(JSON.stringify({cold,warm}));
  assert.deepEqual(cold,[70,0]);
  assert.deepEqual(warm,[0,0]);
  partial=append(36,"failed").requestId;
  await write();
  assert.deepEqual(await boot(),[2,2]);
  assert.deepEqual(await boot(),[2,2]);
  append(37,"unknown");
  await write();
  assert.deepEqual(await boot(),[4,4]);
  assert.deepEqual(await boot(),[4,4]);
  marker="corrupt";
  assert.deepEqual(await boot(),[74,4]);
}));
