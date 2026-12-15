import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { registeredTask3WorkflowFixture } from "./helpers/task3WorkflowFixture.ts";
import { RuntimeJournalInventory } from "../src/server/orchestration/runtimeJournalInventory.ts";
import { FileScheduler, type SchedulerJournal } from "../src/server/orchestration/scheduler.ts";
import { Task3StepScheduler, takeTask3ClosedStatusConfig } from "../src/server/orchestration/task3StepScheduling.ts";
import { Task3WorkflowService } from "../src/server/orchestration/task3WorkflowService.ts";
import { Task3WorkflowJournal } from "../src/server/orchestration/task3WorkflowJournal.ts";
import { Task3ExecutionAuthority } from "../src/server/orchestration/task3ExecutionAuthority.ts";
import { canonicalTaskBindingHash as hash } from "../src/server/orchestration/taskModelBinding.ts";
import { masterStorageTicket, withMasterStorageGuard } from "../src/server/orchestration/masterStorageGuard.ts";

test("registration closing drains the current batch before returning an error or starting more reads", async () => {
  const ids = ["a", "b", "c", "d", "e", "f"];
  const opening = { registered: true } as Awaited<ReturnType<Task3ExecutionAuthority["readRegistration"]>>;
  for (const mismatch of [false, true]) {
    const started: string[] = [], finished: string[] = [];
    let release!: () => void;
    const blocked = new Promise<void>(resolve => { release = resolve; });
    const authority = {
      async readRegistration(id: string) {
        started.push(id);
        if (id === "b") await blocked;
        finished.push(id);
        return id === "a" && mismatch ? { registered: false } : opening;
      },
    };
    const participant = new Task3StepScheduler(authority as unknown as Task3ExecutionAuthority, new FileScheduler("scheduler.jsonl"));
    let settled = false;
    const closing = participant["readScope"](async () => {
      const scope = participant["currentRead"]()!;
      for (const id of ids) scope.registrations.set(id, Promise.resolve(opening));
    }).finally(() => { settled = true; });
    const outcome = mismatch ? assert.rejects(closing, /signed Task changed/) : closing;
    try {
      await new Promise<void>(resolve => setImmediate(resolve));
      assert.deepEqual(started, ids.slice(0, 4));
      assert.equal(settled, false);
    } finally { release(); await outcome; }
    assert.deepEqual(finished.sort(), mismatch ? ids.slice(0, 4) : ids);
  }
});

test("native Task3 replay shares one opening per registration and independently rejects closing original, terminal, key and anchor changes", { timeout: 600_000 }, async () => {
  const f = await registeredTask3WorkflowFixture();
  let service: Task3WorkflowService | undefined;
  try {
    await f.brain.stop(); await f.tasks.close();
    const schedulerPath = join(f.root, "scheduler.jsonl"), root = join(f.root, "task-state", "master-conversations"),
      turnRoot = join(f.root, "task-state", "master-turns");
    await mkdir(join(root, "masters", "master"), { recursive: true }); await mkdir(turnRoot);
    await writeFile(join(root, "signing-key.json"), JSON.stringify({ schemaVersion: "negi-master-conversation-key/1", key: randomBytes(32).toString("hex") }) + "\n");
    await withMasterStorageGuard(root, async () => {});
    const inventory = new RuntimeJournalInventory({ root, turnRoot, schedulerPath }), preview = await inventory.previewBaseline();
    await inventory.adoptBaseline({ decisionId: randomUUID(), expectedProofSha256: preview.proofSha256 });
    const native = inventory.schedulerJournal();
    let afterAudit: (() => Promise<void>) | undefined, intents = 0, schedulerLeaseDepth = 0, outerReads = 0;
    const journal: SchedulerJournal = { withStorage: async read => {
      schedulerLeaseDepth++;
      try { return await native.withStorage(read); }
      finally { schedulerLeaseDepth--; }
    },
      audit: async input => { await native.audit(input); await afterAudit?.(); },
      appendIntent: async input => { intents++; await native.appendIntent(input); } };
    const scheduler = new FileScheduler(schedulerPath, { journal });
    await scheduler.ensureSubscriptionConfiguration({ maxConcurrent: 1, planners: 1, workers: 1 });
    const authority = await Task3ExecutionAuthority.open(f.configuration, f.preparation, "existing", read => {
      if (!masterStorageTicket(root)) outerReads++;
      return native.withStorage(read);
    });
    const existingReader = scheduler.usingJournal(journal), admission = new Task3StepScheduler(authority, scheduler);
    let dispatches = 0;
    service = new Task3WorkflowService(authority, { assertSupported: async () => {}, execute: async request => {
      dispatches++;
      return { schema: "negi-task3-step-outcome/1", claimId: request.claimId, requestSha256: hash(request), profileHash: request.binding.profile.hash,
        status: "completed", threadId: "synthetic-read-scope-thread", turnId: request.stepId,
        outputs: request.role.outputs.map(name => ({ name, text: "fixture" })), usage: null };
    }, close: async () => {} }, () => {}, admission);
    assert.equal((await service.run(f.id)).phase, "awaiting-verification"); assert.equal(dispatches, 1);
    const before = await readFile(schedulerPath), original = authority.readRegistration.bind(authority);
    let registrationReads = 0, anchorReads = 0, terminalReads = 0;
    const registrationDuringSchedulerLease: boolean[] = [];
    const registrationTickets: (string[] | undefined)[] = [];
    const participant = admission as unknown as { anchor(...args: unknown[]): Promise<void>; readReplayTerminal(...args: unknown[]): Promise<unknown> };
    const anchor = participant.anchor, terminal = participant.readReplayTerminal;
    participant.anchor = async (...args) => { anchorReads++; return anchor.apply(participant, args); };
    participant.readReplayTerminal = async (...args) => { terminalReads++; return terminal.apply(participant, args); };
    authority.readRegistration = async id => {
      registrationReads++;
      registrationDuringSchedulerLease.push(schedulerLeaseDepth > 0);
      registrationTickets.push(masterStorageTicket(root)?.handles);
      return original(id);
    };
    const state = (await existingReader.read()).state!, work = state.entries.find(row => row.work.schema === "negi-scheduled-task/3")!;
    assert.equal(registrationReads, 2, "all historical events share opening and independent closing");
    assert.equal(anchorReads, 2, "replayed events share one physical work anchor opening and reread it at closing");
    assert.equal(terminalReads, 2);
    await scheduler.read(); assert.equal(registrationReads, 4, "no authenticated decision survives into another read");
    assert.equal(anchorReads, 4, "physical work observations expire at each read boundary");
    assert.equal(terminalReads, 4);
    const reader = new Task3WorkflowService(authority, null, () => {}, new Task3StepScheduler(authority, scheduler));
    const priorOuterReads = outerReads;
    const { status: journalStatus, completedEvidence } = Task3WorkflowJournal.prototype;
    const workflowLeases: boolean[] = [];
    Task3WorkflowJournal.prototype.status = function () {
      workflowLeases.push(!!masterStorageTicket(this.root));
      return journalStatus.call(this);
    };
    Task3WorkflowJournal.prototype.completedEvidence = function () {
      workflowLeases.push(!!masterStorageTicket(this.root));
      return completedEvidence.call(this);
    };
    let status;
    try { status = await reader.status(f.id); }
    finally {
      Task3WorkflowJournal.prototype.status = journalStatus;
      Task3WorkflowJournal.prototype.completedEvidence = completedEvidence;
      await reader.close();
    }
    assert.deepEqual(workflowLeases, [true, true], "each cold read shares its own journal opening lease");
    assert.equal(status.phase, "awaiting-verification");
    assert.equal(registrationReads, 6, "workflow status shares its authenticated opening with replay and rereads at closing");
    assert.deepEqual(registrationDuringSchedulerLease.slice(-2), [false, false], "status rereads registration after the scheduler's own read scope closes");
    assert.equal(outerReads, priorOuterReads + 1);
    assert.ok(registrationTickets.at(-2));
    assert.deepEqual(registrationTickets.at(-1), registrationTickets.at(-2), "both registrations share the same native read lease");
    assert.equal(masterStorageTicket(root), undefined);
    assert.equal(terminalReads, 5, "workflow status supplies the terminal opening, with a separate fresh terminal read at closing");
    assert.equal(takeTask3ClosedStatusConfig(authority, f.id, structuredClone(status)), undefined);
    assert.equal(takeTask3ClosedStatusConfig(authority, f.id, status)?.configSha256, f.config.configSha256);
    assert.equal(takeTask3ClosedStatusConfig(authority, f.id, status), undefined, "the closing registration is single-use");
    assert.ok(work.evidenceRef?.includes("#sha256="));
    const registrationPath = join(authority.root, "registered", f.id + ".json"), terminalPath = work.evidenceRef!.split("#sha256=")[0]!,
      keyPath = join(authority.registrations.root, "server-signing-key"), originPath = join(authority.root, "shared-scheduler-origin.json"),
      anchorPath = join(authority.root, "runs", f.id, "scheduler3-work-" + work.work.id.slice("task3-".length) + ".json");
    const terminalBytes = await readFile(terminalPath);
    let inspected = false;
    afterAudit = async () => { if (inspected) await writeFile(terminalPath, Buffer.from("{}")); };
    try {
      await assert.rejects(existingReader.inspectStableState(async snapshot => {
        assert.equal(snapshot?.entries.find(row => row.work.id === work.work.id)?.status, "verified");
        inspected = true;
      }));
      assert.equal(inspected, true);
    } finally { afterAudit = undefined; await writeFile(terminalPath, terminalBytes); }
    assert.deepEqual(await readFile(schedulerPath), before);

    for (const [label, path, changed] of [
      ["registration", registrationPath, Buffer.from("{}")],
      ["terminal", terminalPath, Buffer.from("{}")],
      ["protected key", keyPath, randomBytes(32)],
      ["physical scheduler binding", originPath, Buffer.from("{}")],
      ["physical work anchor", anchorPath, Buffer.from("{}")],
    ] as const) {
      const bytes = await readFile(path); let mutated = false;
      afterAudit = async () => { if (!mutated) { mutated = true; await writeFile(path, changed); } };
      const statusReader = label === "terminal" || label === "registration"
        ? new Task3WorkflowService(authority, null, () => {}, new Task3StepScheduler(authority, scheduler)) : null;
      try { await assert.rejects(statusReader ? statusReader.status(f.id) : existingReader.read(), undefined, label + " must be reauthenticated at closing"); }
      finally { afterAudit = undefined; await writeFile(path, bytes); }
      if (statusReader) await assert.rejects(statusReader.close(), /unresolved shared Task3 claim/);
      assert.equal(mutated, true); assert.deepEqual(await readFile(schedulerPath), before);
      assert.equal((await scheduler.read()).state!.entries.find(row => row.work.id === work.work.id)!.status, "verified");
    }
    // A read under the writer lock still closes before incoming admission or
    // appendIntent. No provider or new scheduler event can escape that failure.
    const registrationBytes = await readFile(registrationPath), beforeIntents = intents;
    afterAudit = () => writeFile(registrationPath, Buffer.from("{}"));
    try {
      await assert.rejects(scheduler.append({ key: randomUUID(), at: new Date().toISOString(), action: { type: "submit", work: {
        id: "blocked-by-closing-proof", parentId: null, dependencies: [], role: "astra", checkout: f.repo,
        checkoutMode: "read", resources: [], reserveUsd: 0,
      } } }));
    } finally { afterAudit = undefined; await writeFile(registrationPath, registrationBytes); }
    assert.equal(intents, beforeIntents); assert.deepEqual(await readFile(schedulerPath), before);
    assert.equal(dispatches, 1); assert.deepEqual(f.taskRuntimeCalls(), { astra: 0, sol: 0 });
  } finally { try { await service?.close(); } finally { await f.close(); } }
});
