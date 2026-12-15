import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { readFile, writeFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { task3PlannerSourceFixture } from "./helpers/task3PlannerSourceFixture.ts";
import { MasterConversationAuthority } from "../src/server/orchestration/masterConversations.ts";
import { Task3PlannerSourceProvenance } from "../src/server/orchestration/task3PlannerSourceProvenance.ts";
import { LocalProjectConfiguration } from "../src/server/orchestration/projectConfiguration.ts";
import { FileScheduler } from "../src/server/orchestration/scheduler.ts";
import { task3PlannerSourceId, task3PlannerInputPrefix } from "../src/server/orchestration/task3PlannerSourceEvidence.ts";
import { observeActiveDynamicCall } from "../src/server/master/appServerClient.ts";
import { createSourcedExecutionAssignment } from "../src/server/orchestration/sourcedExecutionAssignment.ts";
import { createTask3AssignmentPreparation, task3InputNames, type Task3PreparationArtifacts } from "../src/server/orchestration/taskExecutionAssignmentEvidence.ts";
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");

async function preparation(f: Awaited<ReturnType<typeof task3PlannerSourceFixture>>, reference: string, changedProposal?: string, legacy = false,
  laterRevision?: { version: number; hash: string }) {
  const receipt = await f.proofs.readTask3PlannerSourceReceipt(reference), data = receipt.data;
  const configuration = laterRevision ?? data.configuration;
  // Only planner authentication is under test here. The compiler/Knowledge
  // inputs remain synthetic and cannot pass an actual verifyInputs participant.
  const root = join(f.root, "prepared", receipt.id), proposal = changedProposal ?? data.argumentsJson;
  const contents = { taskRef: Buffer.from("# synthetic content\n"), sourceRef: Buffer.from("{}"), contextRef: Buffer.from("synthetic context"),
    planRef: Buffer.from(JSON.parse(data.argumentsJson).task.implementationPlan.join("\n")), proposalRef: Buffer.from(proposal), plannerEvidenceRef: Buffer.alloc(0),
    compilerManifestRef: Buffer.from("{}"), knowledgeSelectionRef: Buffer.from("{}"), dependencyInventoryRef: Buffer.from("{}"), stagingRef: Buffer.from("{}") };
  contents.plannerEvidenceRef = Buffer.from(JSON.stringify({ schema: legacy ? "negi-task3-planner-evidence/1" : "negi-task3-planner-evidence/2",
    runId: data.runId, projectId: data.projectId, configuration, settingsSource: data.settingsSource, planner: data.planner,
    baseSha: data.baseSha, contractSha256: sha(contents.taskRef), contextSha256: sha(contents.contextRef), planSha256: sha(contents.planRef),
    proposalSha256: sha(contents.proposalRef), ...(legacy ? {} : { sourceProofRef: reference }) }));
  const artifacts = Object.fromEntries(Object.entries(task3InputNames).map(([key, name]) => [key, `${join(root, name)}#sha256=${sha(contents[key as keyof typeof contents])}`])) as Task3PreparationArtifacts;
  const assignment = createSourcedExecutionAssignment({ runId: data.runId, projectId: data.projectId, configuration,
    baseSha: data.baseSha, contractSha256: sha(contents.taskRef), contextSha256: sha(contents.contextRef), planner: { ...data.planner, evidenceRef: artifacts.plannerEvidenceRef } }, f.saved);
  return { preview: createTask3AssignmentPreparation(receipt.id, assignment, artifacts), bytes: contents };
}

test("live Task3 planner records exact discovered settings, signed conversation and role input without legacy authoring", async () => {
  const f = await task3PlannerSourceFixture(); try {
    const reply = await f.finish(), view = JSON.parse(reply.result.contentItems[0].text);
    assert.equal(reply.result.success, true, f.failures.join("\n")); assert.equal(f.fallbacks(), 0);
    assert.equal(view.executionStarted, false); assert.equal(view.reviewAvailable, false); assert.equal(view.url, null);
    const saved = await f.provenance.savedSource(view.plannerEvidenceRef), data = saved.receipt.data;
    assert.equal(saved.receipt.schema, "negi-task3-planner-source/1"); assert.deepEqual(data.settingsSource, f.saved.source);
    assert.equal(data.planner.profileHash, f.profile.hash); assert.equal(data.observation.model, f.profile.model);
    assert.equal(data.planner.role.id, "request-planner"); assert.equal(data.accountRef, f.catalog.accountRef);
    assert.equal(view.runId, data.runId); assert.equal(view.draftId, task3PlannerSourceId(data.planner));
    const names = await f.proofNames(), original = await readFile(join(f.proofs.root, `task-planner-${saved.receipt.id}.json`));
    assert.equal(names.filter(name => name.startsWith("task-planner-")).length, 1);
    assert.equal(await f.proofs.createTask3PlannerSourceReceipt(data), view.plannerEvidenceRef);
    assert.deepEqual(await f.proofNames(), names); assert.deepEqual(await readFile(join(f.proofs.root, `task-planner-${saved.receipt.id}.json`)), original);
    assert.deepEqual(await f.reopen().savedSource(view.plannerEvidenceRef), saved);
    assert.deepEqual(await f.reopen().recoverDraft(saved.receipt.id), saved);
    const prepared = await preparation(f, view.plannerEvidenceRef); await f.provenance.verifyPreparation(prepared.preview, prepared.bytes);
    const altered = JSON.stringify({ ...JSON.parse(data.argumentsJson), task: { ...JSON.parse(data.argumentsJson).task, objective: "Different same-plan objective" } });
    const changed = await preparation(f, view.plannerEvidenceRef, altered); await assert.rejects(f.provenance.verifyPreparation(changed.preview, changed.bytes), /differs from original/);
    const old = await preparation(f, view.plannerEvidenceRef, undefined, true); await assert.rejects(f.provenance.verifyPreparation(old.preview, old.bytes), /independent source proof required/);
    await assert.rejects(f.proofs.readTaskPlannerReceipt(view.plannerEvidenceRef), /reference invalid/);
    await assert.rejects(f.proofs.readTaskPlannerReceipt(view.plannerEvidenceRef.replace("task3-planner:", "task-planner:")), /metadata invalid/);
    assert.equal(await f.proofs.read(saved.receipt.id), null);
    const [call, authority, context, account] = f.calls[0]!;
    assert.throws(() => observeActiveDynamicCall(authority, call), /no longer active|no matching live/);
    await assert.rejects(f.provenance.record(call, authority, context, account), /no longer active|no matching live/);
    assert.deepEqual(await f.proofNames(), names);
    const envelope = JSON.parse(original.toString("utf8")); envelope.receipt.data.accountRef = "account-" + "9".repeat(64);
    const tampered = Buffer.from(JSON.stringify(envelope) + "\n"); await writeFile(join(f.proofs.root, `task-planner-${saved.receipt.id}.json`), tampered);
    await assert.rejects(f.proofs.readTask3PlannerSourceReceipt(`task3-planner:${saved.receipt.id}#sha256=${sha(tampered)}`), /signature invalid/);
    await writeFile(join(f.proofs.root, `task-planner-${saved.receipt.id}.json`), original);
  } finally { await f.close(); }
});

test("Task3 source history reopens a real signed plan and accepts a distinct 101st proof", { timeout: 180_000 }, async () => {
  const f = await task3PlannerSourceFixture("archive-indexed");
  try {
    const requestId = randomUUID(), reply = await f.finish(undefined, requestId);
    assert.equal(reply.result.success, true, f.failures.join("\n"));
    const { plannerEvidenceRef: reference } = JSON.parse(reply.result.contentItems[0].text);
    const original = await f.proofs.readTask3PlannerSourceReceipt(reference);
    assert.equal(original.data.planner.workId, "master-" + requestId);
    const key = await readFile(join(f.proofs.root, "server-signing-key"));
    function distinct(index: number, workId = "master-" + randomUUID(), turnId = "catalog-turn-" + index) {
      const data = structuredClone(original.data);
      data.planner = { ...data.planner, callId: "catalog-call-" + index, turnId, workId };
      data.context.workId = workId;
      data.observation = { ...data.observation, callId: data.planner.callId, turnId };
      data.runId = "task-" + task3PlannerSourceId(data.planner);
      return data;
    }
    const file = (id: string) => join(f.proofs.root, `task-planner-${id}.json`);
    const originalBytes = await readFile(file(original.id));
    const seed = Array.from({ length: 99 }, (_, index) => distinct(index));
    for (let offset = 0; offset < seed.length; offset += 8) {
      await Promise.all(seed.slice(offset, offset + 8).map(data => {
        const receipt = { ...original, id: data.runId.slice(5), data };
        const signature = createHmac("sha256", key).update(receipt.schema + "\0").update(JSON.stringify(receipt)).digest("hex");
        return writeFile(file(receipt.id), JSON.stringify({ receipt, signature }) + "\n", { flag: "wx" });
      }));
    }
    const next = distinct(99), nextReference = await f.proofs.createTask3PlannerSourceReceipt(next);
    assert.equal((await f.proofs.readTask3PlannerSourceReceipt(nextReference)).data.runId, next.runId);
    assert.equal((await f.proofNames()).filter(name => name.startsWith("task-planner-")).length, 101);
    assert.equal(await f.proofs.createTask3PlannerSourceReceipt(next), nextReference);
    await assert.rejects(f.proofs.createTask3PlannerSourceReceipt(distinct(100, next.planner.workId)), /turn already owns a source/);
    await assert.rejects(f.proofs.createTask3PlannerSourceReceipt(distinct(101, undefined, next.planner.turnId)), /turn already owns a source/);
    const sources = () => f.reopen().sourcesForPlanningRequest(original.data.projectId, requestId);
    assert.deepEqual((await sources()).map(source => source.evidenceRef), [reference]);
    assert.deepEqual(await readFile(file(original.id)), originalBytes);
    const other = file(seed[0]!.runId.slice(5)), bytes = await readFile(other);
    const tampered = JSON.parse(bytes.toString("utf8"));
    tampered.signature = "0".repeat(64);
    await writeFile(other, JSON.stringify(tampered) + "\n");
    try { await assert.rejects(sources(), /Task3 planner signature invalid/); }
    finally { await writeFile(other, bytes); }
  } finally { await f.close(); }
});

test("Task3 replay uses the historical conversation source while live recording keeps the normal status", async () => {
  const status = MasterConversationAuthority.prototype.status, sourceStatus = MasterConversationAuthority.prototype.sourceStatus;
  let live = 0, historical = 0;
  let changeDuringHistory: (() => Promise<void>) | undefined;
  MasterConversationAuthority.prototype.status = async function (this: MasterConversationAuthority, requestId: string) { live++; return status.call(this, requestId); };
  MasterConversationAuthority.prototype.sourceStatus = async function (this: MasterConversationAuthority, requestId: string) {
    historical++;
    const result = await sourceStatus.call(this, requestId);
    await changeDuringHistory?.();
    return result;
  };
  try {
    const f = await task3PlannerSourceFixture(); try {
      const reply = await f.finish(), view = JSON.parse(reply.result.contentItems[0].text);
      assert.equal(reply.result.success, true, f.failures.join("\n")); assert.ok(live > 0, "live record must use public status");
      const lookup = f.configuration.readHistoricalExecutionSources.bind(f.configuration);
      let configurationReads = 0;
      f.configuration.readHistoricalExecutionSources = async (...args) => { configurationReads++; return lookup(...args); };
      const saved = await f.provenance.savedSource(view.plannerEvidenceRef);
      assert.equal(configurationReads, 1, "historical planner selects the original project and settings from one history read");
      assert.ok(historical > 0, "saved replay must use historical source");
      const requestPath = saved.receipt.data.context.requestRef.split("#sha256=")[0]!, request = await readFile(requestPath);
      changeDuringHistory = () => writeFile(requestPath, "changed after opening the historical request\n");
      try { await assert.rejects(f.provenance.savedSource(view.plannerEvidenceRef), /Task artifact changed/); }
      finally { changeDuringHistory = undefined; await writeFile(requestPath, request); }
      const version = String(saved.receipt.data.configuration.version).padStart(5, "0");
      const revisionPath = join(f.configuration.setup.root, "configuration-revisions", version + ".json"), revision = await readFile(revisionPath);
      const prepared = await preparation(f, view.plannerEvidenceRef);
      changeDuringHistory = () => writeFile(revisionPath, "{}\n");
      try { await assert.rejects(f.provenance.verifyPreparation(prepared.preview, prepared.bytes), /configuration|publication|revision/i); }
      finally { changeDuringHistory = undefined; await writeFile(revisionPath, revision); }
      await f.provenance.verifyPreparation(prepared.preview, prepared.bytes);
    } finally { await f.close(); }
  } finally {
    MasterConversationAuthority.prototype.status = status;
    MasterConversationAuthority.prototype.sourceStatus = sourceStatus;
  }
});

test("a planner observation shares only its exact source, expires async readers and retains a caught verification failure", async () => {
  const f = await task3PlannerSourceFixture();
  try {
    const reply = await f.finish(), reference = JSON.parse(reply.result.contentItems[0].text).plannerEvidenceRef as string;
    assert.equal(reply.result.success, true);
    const prepared = await preparation(f, reference), original = await f.provenance.savedSource(reference);
    const sourceStatus = f.conversations.sourceStatus.bind(f.conversations), withStatus = f.conversations.withSourceStatus.bind(f.conversations);
    let fresh = 0, observations = 0, release!: () => void;
    let late: (() => Promise<unknown>) | undefined, delayed: Promise<unknown> | undefined;
    f.conversations.sourceStatus = (...args) => { fresh++; return sourceStatus(...args); };
    f.conversations.withSourceStatus = (...args) => { observations++; return withStatus(...args); };
    await f.provenance.withPreparationObservation(prepared.preview, prepared.bytes, async verify => {
      assert.deepEqual(await verify(prepared.preview, prepared.bytes), original);
      assert.deepEqual(await f.provenance.savedSource(reference), original);
      const foreign = reference.slice(0, -1) + (reference.endsWith("0") ? "1" : "0");
      await assert.rejects(f.provenance.savedSource(foreign));
      assert.deepEqual(await f.provenance.savedSource(reference), original, "another reference must not join or poison this observation");
      late = () => verify(prepared.preview, prepared.bytes);
      delayed = (async () => { await new Promise<void>(done => { release = done; }); return f.provenance.savedSource(reference); })();
    });
    assert.equal(observations, 1); assert.equal(fresh, 0);
    await assert.rejects(late!(), /observation ended or failed/);
    release(); await assert.rejects(delayed!, /observation ended or failed/);
    assert.deepEqual(await f.provenance.savedSource(reference), original);
    assert.equal(fresh, 1, "outside a completed scope the original source is read afresh");
    const path = original.receipt.data.context.requestRef.split("#sha256=")[0]!, bytes = await readFile(path);
    await assert.rejects(f.provenance.withPreparationObservation(prepared.preview, prepared.bytes, async verify => {
      await writeFile(path, "changed in source observation\n");
      try { await assert.rejects(f.provenance.savedSource(reference), /Task artifact/); }
      finally { await writeFile(path, bytes); }
      await assert.rejects(verify(prepared.preview, prepared.bytes), /observation ended or failed/);
      return "a caught read failure must not become a successful result";
    }), /Task artifact|observation ended or failed/);
    assert.deepEqual(await f.provenance.savedSource(reference), original);
    assert.equal(observations, 2);
  } finally { await f.close(); }
});

test("historical planning shares one exact live source with preparation and still closes on failure", { timeout: 180_000 }, async () => {
  const f = await task3PlannerSourceFixture("archive-indexed");
  try {
    const requestId = randomUUID(), reply = await f.finish(undefined, requestId);
    assert.equal(reply.result.success, true, f.failures.join("\n"));
    const { plannerEvidenceRef: reference } = JSON.parse(reply.result.contentItems[0].text);
    const prepared = await preparation(f, reference), original = await f.provenance.savedSource(reference);
    const withStatus = f.conversations.withSourceStatus.bind(f.conversations), peer = f.reopen();
    const otherConfiguration = await LocalProjectConfiguration.open(f.configuration.setup);
    const otherPeer = new Task3PlannerSourceProvenance({ configuration: otherConfiguration, proofs: f.proofs,
      conversations: f.conversations, turnRoot: f.turnRoot, masterId: f.plannerMasterId, choice: async () => assert.fail("no planning choice") });
    const registration = { root: f.conversationRoot, turnRoot: f.turnRoot, masterId: f.plannerMasterId,
      scheduler: new FileScheduler(f.schedulerPath), stageStorage: "indexed" as const, runtimeStorage: "indexed" as const };
    assert.equal(f.conversations.sameSourceRegistration(new MasterConversationAuthority(registration)), true);
    const foreign = new MasterConversationAuthority({ ...registration, scheduler: new FileScheduler(join(f.root, "foreign-scheduler.jsonl")) });
    assert.equal(f.conversations.sameSourceRegistration(foreign), false);
    assert.equal(f.conversations.sameSourceRegistration(new MasterConversationAuthority({ ...registration, root: join(f.root, "foreign-root") })), false);
    let foreignReads = 0;
    foreign.withSourceStatus = async () => { foreignReads++; throw Error("independent foreign scheduler registration"); };
    const foreignPeer = new Task3PlannerSourceProvenance({ configuration: f.configuration, proofs: f.proofs,
      conversations: foreign, turnRoot: f.turnRoot, masterId: f.plannerMasterId, choice: async () => assert.fail("no planning choice") });
    let openings = 0, closings = 0, late: (() => Promise<unknown>) | undefined;
    let delayOpening = false, failOpening = false, reportOpeningFailure = () => {};
    let releaseOpening!: () => void;
    const openingDelay = new Promise<void>(resolve => { releaseOpening = resolve; });
    f.conversations.withSourceStatus = async (...args) => {
      openings++;
      try {
        if (delayOpening) await openingDelay;
        if (failOpening) { reportOpeningFailure(); throw Error("synthetic source opening failed"); }
        return await withStatus(...args);
      } finally { closings++; }
    };
    const inspect = <T>(read: () => Promise<T>) => f.provenance.withPlanningRequestObservation(original.receipt.data.projectId, requestId, read);
    await inspect(async () => {
      await peer.withPreparationObservation(prepared.preview, prepared.bytes, async verify => {
        late = () => verify(prepared.preview, prepared.bytes);
        assert.deepEqual(await verify(prepared.preview, prepared.bytes), original);
        assert.deepEqual(await f.provenance.sourcesForPlanningRequest(original.receipt.data.projectId, requestId), [original]);
      });
      await assert.rejects(late!(), /preparation observation ended or failed/);
      await assert.rejects(foreignPeer.withPreparationObservation(prepared.preview, prepared.bytes,
        async verify => verify(prepared.preview, prepared.bytes)), /independent foreign scheduler registration/);
      assert.equal(foreignReads, 1, "a different scheduler must open its own source observation");
      assert.equal(closings, 0, "nested preparation must retain the live outer observation");
    });
    assert.equal(openings, 1); assert.equal(closings, 1);
    await assert.rejects(late!(), /observation ended or failed/);
    await inspect(async () => {
      await otherPeer.withPreparationObservation(prepared.preview, prepared.bytes,
        async verify => assert.deepEqual(await verify(prepared.preview, prepared.bytes), original));
      assert.equal(openings, 3, "another configuration object must open an independent observation");
      assert.equal(closings, 2);
    });
    assert.equal(closings, 3);
    const path = original.receipt.data.context.requestRef.split("#sha256=")[0]!, bytes = await readFile(path);
    await assert.rejects(inspect(async () => {
      await writeFile(path, "changed during historical source scope\n");
      try { await assert.rejects(f.provenance.savedSource(reference), /Task artifact/); }
      finally { await writeFile(path, bytes); }
      return "caught corruption must not publish a successful history";
    }), /Task artifact|observation ended or failed/);
    assert.equal(openings, 4); assert.equal(closings, 4);
    await inspect(async () => assert.deepEqual(await f.provenance.savedSource(reference), original));
    assert.equal(openings, 5); assert.equal(closings, 5, "a new read must open and close afresh");
    delayOpening = true;
    let entered!: () => void, settled = false;
    const inspectionEntered = new Promise<void>(resolve => { entered = resolve; });
    const pending = inspect(async () => { entered(); return f.provenance.savedSource(reference); }).finally(() => { settled = true; });
    let openingTimedOut = false;
    const deadline = setTimeout(() => { openingTimedOut = true; releaseOpening(); }, 10_000);
    try {
      await inspectionEntered;
      assert.equal(openingTimedOut, false, "inspection must start before the delayed native opening");
      assert.equal(settled, false, "independent inspection starts alongside the opening but cannot use an unverified source");
      releaseOpening(); assert.deepEqual(await pending, original);
    } finally { clearTimeout(deadline); releaseOpening(); await Promise.allSettled([pending]); }
    assert.equal(openings, 6); assert.equal(closings, 6);
    delayOpening = false; failOpening = true; settled = false;
    let finishInspection!: () => void;
    const openingFailure = new Promise<void>(resolve => { reportOpeningFailure = resolve; });
    const inspectionGate = new Promise<void>(resolve => { finishInspection = resolve; });
    const failed = inspect(async () => { await inspectionGate; return "must drain even after opening fails"; }).finally(() => { settled = true; });
    void failed.catch(() => {});
    try { await openingFailure; assert.equal(settled, false); }
    finally { finishInspection(); }
    await assert.rejects(failed, /synthetic source opening failed/);
    assert.equal(openings, 7); assert.equal(closings, 7);
  } finally { await f.close(); }
});

test("Task3 preparation can use a later signed revision only while its original project matches", async () => {
  const f = await task3PlannerSourceFixture("two-projects");
  try {
    const reply = await f.finish();
    assert.equal(reply.result.success, true, f.failures.join("\n"));
    const { plannerEvidenceRef: reference } = JSON.parse(reply.result.contentItems[0].text);
    const updateProject = async (projectId: string) => {
      const current = (await f.configuration.current())!;
      const project = current.projects.find(row => row.id === projectId)!;
      const next = await f.configuration.preview({ kind: "upsert", settings: { ...project.preview.settings, title: "Later " + projectId } }, current.hash);
      const { version, hash } = next.configuration;
      await f.configuration.save(next.change, current.hash, hash, randomUUID());
      return { version, hash };
    };
    const unrelated = await preparation(f, reference, undefined, false, await updateProject("other-project"));
    await f.provenance.verifyPreparation(unrelated.preview, unrelated.bytes);
    const changed = await preparation(f, reference, undefined, false, await updateProject("docs-project"));
    await assert.rejects(f.provenance.verifyPreparation(changed.preview, changed.bytes), /admitted project differs/);
  } finally { await f.close(); }
});

test("matching IDs without opaque live authority and role input cannot produce Task3 planner proof", async () => {
  const f = await task3PlannerSourceFixture(); try {
    const before = await f.proofNames(), reply = await f.finish("plain request without selected role input");
    assert.equal(reply.result.success, false); assert.equal(f.fallbacks(), 0); assert.deepEqual(await f.proofNames(), before);
    const [call, _authority, context, account] = f.calls[0]!;
    await assert.rejects(f.provenance.record(call, { kind: "live-codex-tool-call" }, context, account), /no matching live/);
    assert.deepEqual(await f.proofNames(), before);
  } finally { await f.close(); }
});

test("same-base foreign settings source and changed planner account hold without a new source proof", async () => {
  for (const mode of ["foreign-source", "changed-account", "wrong-profile"]) {
    const f = await task3PlannerSourceFixture(mode); try {
      if (mode === "foreign-source") f.setChoice({ ...f.getChoice(), source: { ...f.saved.source, previewSha256: "9".repeat(64) } });
      const before = await f.proofNames(), reply = await f.finish(); assert.equal(reply.result.success, false);
      assert.equal(f.fallbacks(), 0); assert.deepEqual(await f.proofNames(), before);
      assert.equal((await readdir(f.proofs.root)).filter(name => name.startsWith("task-planner-")).length, 0);
    } finally { await f.close(); }
  }
});

test("lost planner publication reply reopens the exact signed source without model or proof retry", async () => {
  const f = await task3PlannerSourceFixture(); try {
    const create = f.proofs.createTask3PlannerSourceReceipt.bind(f.proofs);
    f.proofs.createTask3PlannerSourceReceipt = async data => { await create(data); throw Error("fixture lost source publication reply"); };
    const reply = await f.finish(), view = JSON.parse(reply.result.contentItems[0].text);
    assert.equal(reply.result.success, false); assert.equal(view.saved, "unknown"); assert.equal(view.noAutomaticRetry, true); assert.equal(f.fallbacks(), 0);
    const names = await f.proofNames(), calls = f.calls.length;
    const saved = await f.reopen().recoverDraft(view.draftId); assert.ok(saved);
    assert.equal(saved.receipt.id, view.draftId); assert.equal(saved.receipt.data.runId, "task-" + view.draftId);
    assert.deepEqual(await f.proofNames(), names); assert.equal(f.calls.length, calls);
  } finally { await f.close(); }
});

test("shared saved defaults cannot bind another project's input or an unrelated checkout", async () => {
  for (const mode of ["foreign-project", "foreign-checkout"]) {
    const f = await task3PlannerSourceFixture(mode); try {
      const first = task3PlannerInputPrefix(f.saved, "docs-project"), other = task3PlannerInputPrefix(f.saved, "other-project");
      assert.notEqual(first, other); assert.equal(JSON.parse(first).projectId, "docs-project");
      // The legacy prefix could not distinguish these real registered projects.
      assert.equal(task3PlannerInputPrefix(f.saved, "docs-project", 1), task3PlannerInputPrefix(f.saved, "other-project", 1));
      const before = await f.proofNames(), reply = await f.finish(); assert.equal(reply.result.success, false);
      assert.equal(f.fallbacks(), 0); assert.deepEqual(await f.proofNames(), before);
      assert.match(f.failures.join("\n"), mode === "foreign-project" ? /selected role instructions not delivered/ : /project repository differs from observed planner checkout/);
    } finally { await f.close(); }
  }
});

test("live Task3 issuer independently refuses historical unbound input even without the host router", async () => {
  const f = await task3PlannerSourceFixture(); try {
    const before = await f.proofNames(), reply = await f.finish(task3PlannerInputPrefix(f.saved, "docs-project", 1) + "旧形式の新規依頼");
    assert.equal(reply.result.success, false); assert.equal(f.fallbacks(), 0); assert.deepEqual(await f.proofNames(), before);
    assert.match(f.failures.join("\n"), /selected role instructions not delivered/);
  } finally { await f.close(); }
});
