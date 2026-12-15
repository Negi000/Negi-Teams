import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { link, readFile, readdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { task3PlannerSourceFixture } from "./helpers/task3PlannerSourceFixture.ts";
import { HumanReviewProofStore } from "../src/server/orchestration/humanReviewProof.ts";
import { Task3PreparationInputs } from "../src/server/orchestration/task3PreparationInputs.ts";
import { TaskExecutionAssignmentPreparation } from "../src/server/orchestration/taskExecutionAssignmentPreparation.ts";
import { Task3ExecutionAuthority } from "../src/server/orchestration/task3ExecutionAuthority.ts";
import { parseTypedTaskExecutionConfig } from "../src/server/orchestration/typedTaskExecutionConfig.ts";
import { canonicalTaskBindingJson } from "../src/server/orchestration/taskModelBinding.ts";
import { createTypedExecutionProfile } from "../src/server/orchestration/providerExecutionContract.ts";
import { createExecutionRoleBinding } from "../src/server/orchestration/executionAssignment.ts";
import { createExecutionSettings } from "../src/server/orchestration/executionSettings.ts";
import { configurationPreviewSha256 } from "../src/server/orchestration/savedProjectConfigurationEvidence.ts";
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

async function ready(mode = "stable") {
  const f = await task3PlannerSourceFixture(mode);
  try {
    const reply = await f.finish(); assert.equal(reply.result.success, true, f.failures.join("\n"));
    const sourceProofRef = JSON.parse(reply.result.contentItems[0].text).plannerEvidenceRef as string;
    await HumanReviewProofStore.open(join(f.configuration.setup.root, "knowledge"));
    const inputs = new Task3PreparationInputs({ configuration: f.configuration, planner: f.provenance });
    let checks = 0, gate: (() => Promise<void>) | undefined;
    const preparation = await TaskExecutionAssignmentPreparation.open(f.configuration, {
      verifyPlanner: f.provenance.verifyPreparation,
      verifyInputs: async (...args) => { checks++; await inputs.verifyInputs(...args); await gate?.(); },
    });
    const request = await inputs.stage(sourceProofRef, (await f.configuration.current())!.hash), preview = await preparation.preview(request);
    await preparation.confirm(request, preview.hash);
    const authority = await Task3ExecutionAuthority.open(f.configuration, preparation);
    return { ...f, inputs, preparation, authority, id: request.requestId, prepared: preview,
      checks: () => checks, gate: (value?: () => Promise<void>) => { gate = value; } };
  } catch (error) { await f.close(); throw error; }
}

test("three-role sourced preparation becomes a dedicated approved /3 config and held registry without /2 dispatch", { timeout: 300_000 }, async t => {
  const f = await ready("three-roles"); try {
    const beforeVault = await readdir(join(f.vault, "80_Tasks")), checks = f.checks(), review = await f.authority.preview(f.id);
    assert.equal(f.checks(), checks + 2); assert.equal(review.registered, false); assert.equal(review.executionStarted, false);
    assert.deepEqual((await readdir(f.authority.approvals.root)).filter(name => name.endsWith(".json")), []);
    await assert.rejects(f.authority.confirm(f.id, "0".repeat(64)), /review changed/);
    const concurrent = await Promise.allSettled([f.authority.confirm(f.id, review.hash), f.authority.confirm(f.id, review.hash)]);
    assert.equal(concurrent.filter(result => result.status === "fulfilled").length, 1);
    const busy = concurrent.find(result => result.status === "rejected"); assert.ok(busy && busy.status === "rejected"); assert.match(String(busy.reason), /EEXIST/);
    const approved = await f.authority.confirm(f.id, review.hash), config = parseTypedTaskExecutionConfig(approved.config);
    assert.equal(approved.registered, false); assert.equal(config.assignment.roles.length, 3); assert.equal(config.assignment.workflow.steps.length, 3);
    assert.deepEqual(config.assignment, f.prepared.assignment); assert.deepEqual(config.assignment.settingsSource, f.saved.source);
    assert.equal(config.assignment.roles.find(role => role.definition.id === "document-reviewer")!.binding.profile.model, "fixture-task3-model-next");
    const receipt = await f.authority.approvals.readTaskAuthorityReceipt(f.id); assert.ok(receipt);
    assert.equal(config.approvedPlan.sha256, sha(receipt.bytes)); assert.equal(receipt.receipt.data.domain, "task3-execution-approval/1");
    assert.equal(sha(await readFile(config.catalog.reference.path)), config.catalog.reference.sha256);
    assert.equal("sha256" in JSON.parse(await readFile(config.catalog.reference.path, "utf8")), false);
    assert.equal("approvedPlan" in review.subject.config, false); assert.equal("configSha256" in review.subject.config, false);
    const signedBefore = await readFile(config.approvedPlan.path), replayChecks = f.checks();
    assert.deepEqual(await f.authority.confirm(f.id, review.hash), approved); assert.equal(f.checks(), replayChecks);
    const registered = await f.authority.register(f.id, config.configSha256);
    assert.equal(registered.registered, true); assert.equal(registered.dispatchHeld, true); assert.equal(registered.executionStarted, false);
    assert.deepEqual(await f.authority.register(f.id, config.configSha256), registered);
    assert.deepEqual(await readFile(config.approvedPlan.path), signedBefore);
    assert.deepEqual(await readdir(join(f.vault, "80_Tasks")), beforeVault); assert.equal(f.calls.length, 1); assert.equal(f.fallbacks(), 0);
    await assert.rejects(readFile(config.schedulerPath), /ENOENT/); await assert.rejects(readdir(config.checkout), /ENOENT/);
    // Historical reads authenticate the original planner's signed source, too.
    const publicationPath = join(f.authority.root, "approved", f.id + ".json"), publicationBytes = await readFile(publicationPath);
    for (const modify of [
      (subject: typeof review.subject) => { subject.config.outputDir = join(f.root, "unapproved"); },
      (subject: typeof review.subject) => { subject.approvalIdentity.path = join(f.root, "foreign-proof.json"); },
      (subject: typeof review.subject) => { subject.snapshotSha256 = "0".repeat(64); },
      (subject: typeof review.subject) => { subject.verification[0].args = ["unapproved"]; },
      (subject: typeof review.subject) => { subject.preparation.hash = "0".repeat(64); },
    ]) {
      const changed = structuredClone(review.subject); modify(changed);
      await writeFile(publicationPath, canonicalTaskBindingJson(changed)); await assert.rejects(f.authority.read(f.id));
      await writeFile(publicationPath, publicationBytes);
    }
    const alias = config.approvedPlan.path + ".hardlink"; await link(config.approvedPlan.path, alias);
    await assert.rejects(f.authority.read(f.id), /file identity invalid/); await unlink(alias);
    const plannerPath = join(f.proofs.root, "task-planner-" + f.id + ".json"), plannerBytes = await readFile(plannerPath);
    let scopes = 0, historicalReads = 0, inScope = false, removeClosingProof = false;
    const scoped = await Task3ExecutionAuthority.open(f.configuration, f.preparation, "existing", async (read, reuseHelper) => {
      assert.equal(reuseHelper, false);
      assert.equal(inScope, false); scopes++; inScope = true;
      try { return await read(); } finally { inScope = false; }
    });
    const readHistory = f.preparation.readHistoricalApprovalSource.bind(f.preparation);
    const observe = t.mock.method(f.preparation, "readHistoricalApprovalSource", async (id: string) => {
      assert.equal(inScope, true); historicalReads++;
      if (removeClosingProof && historicalReads === 4) await unlink(plannerPath);
      return readHistory(id);
    });
    try {
      assert.deepEqual(await scoped.readRegistration(f.id), registered);
      assert.equal(scopes, 1); assert.equal(historicalReads, 2);
      removeClosingProof = true;
      await assert.rejects(scoped.readRegistration(f.id));
      assert.equal(scopes, 2); assert.equal(historicalReads, 4); assert.equal(inScope, false);
      await writeFile(plannerPath, plannerBytes, { flag: "wx" });
    } finally { observe.mock.restore(); }
    await unlink(plannerPath); await assert.rejects(f.authority.readRegistration(f.id)); await writeFile(plannerPath, plannerBytes);

    let observations = 0, afterObservation: (() => Promise<void>) | undefined;
    const observedPreparation = await TaskExecutionAssignmentPreparation.open(f.configuration, {
      verifyPlanner: f.provenance.verifyPreparation, verifyInputs: f.inputs.verifyInputs,
      withPlannerObservation: async (...args) => {
        observations++;
        const result = await f.provenance.withPreparationObservation(...args);
        await afterObservation?.();
        return result;
      },
    }, "existing");
    const observed = await Task3ExecutionAuthority.open(f.configuration, observedPreparation, "existing", (read, reuseHelper) => {
      assert.equal(reuseHelper, true);
      return read();
    });
    const status = (recheck: boolean) => observed.withStatusRegistration(f.id, async opening => ({ value: opening.config.configSha256, recheck }));
    assert.deepEqual(await status(true), { value: config.configSha256, closing: registered });
    assert.equal(observations, 1);
    assert.deepEqual(await status(false), { value: config.configSha256, closing: undefined });
    assert.equal(observations, 2);
    const registrationPath = join(f.authority.root, "registered", f.id + ".json"), registrationBytes = await readFile(registrationPath);
    const fixedInput = f.prepared.artifacts.sourceRef.split("#sha256=")[0]!, inputBytes = await readFile(fixedInput);
    try {
      afterObservation = () => writeFile(registrationPath, "{}");
      await assert.rejects(status(true), /registration differs/);
      await writeFile(registrationPath, registrationBytes);
      await assert.rejects(status(false), /registration differs/);
      await writeFile(registrationPath, registrationBytes);
      afterObservation = () => writeFile(fixedInput, "{}");
      await assert.rejects(status(true));
      assert.equal(observations, 5);
    } finally {
      afterObservation = undefined;
      await writeFile(registrationPath, registrationBytes);
      await writeFile(fixedInput, inputBytes);
    }
    const displayed = await observed.readAuthoringStatus(f.id, true);
    assert.deepEqual(displayed.saved, registered);
    assert.equal(displayed.planner.receipt.id, f.id);
    assert.equal(observations, 6);
    // A genuine successor settings source changes the worker's model/binding,
    // while the old approved Task retains every original pin and catalog.
    const nextProfile = createTypedExecutionProfile({ id: f.profile.id, version: 2, adapterId: f.profile.adapterId,
      adapterVersion: f.profile.adapterVersion, providerId: f.profile.providerId, accountRef: f.profile.accountRef,
      model: "fixture-task3-model-next", parameters: { effort: "medium" }, requiredInputModalities: ["text"], requiredCapabilities: ["interrupt"] }, f.catalog);
    const workerBinding = f.settings.bindings.find(binding => binding.role.id === "document-author")!;
    const nextBinding = createExecutionRoleBinding({ id: workerBinding.id, version: 2, scope: workerBinding.scope, role: workerBinding.role, profile: nextProfile });
    const ref = (value: { id: string; version: number; hash: string }) => ({ id: value.id, version: value.version, hash: value.hash });
    const nextSettings = createExecutionSettings({ version: 2, previousSettingsHash: f.settings.hash, roles: f.settings.roles,
      workflows: f.settings.workflows, profiles: [...f.settings.profiles, nextProfile], bindings: [...f.settings.bindings, nextBinding],
      policies: f.settings.policies, catalogs: f.settings.catalogs,
      selectedBindings: f.settings.selectedBindings.map(binding => binding.id === workerBinding.id ? ref(nextBinding) : binding), selections: f.settings.selections });
    const current = (await f.configuration.current())!, next = await f.configuration.preview({ kind: "prepare_execution_settings", settings: nextSettings }, current.hash, [], [f.catalog]);
    await f.configuration.save(next.change, current.hash, next.configuration.hash, randomUUID(), [], undefined,
      { previewSha256: configurationPreviewSha256(next), settingsHash: nextSettings.hash, catalogs: [f.catalog] });
    const successor = (await f.configuration.executionSettingsHistory()).at(-1)!;
    assert.notDeepEqual(successor.source, f.saved.source); assert.equal(successor.settings.hash, nextSettings.hash);
    await writeFile(join(f.repo, "unapproved.txt"), "later unrelated work\n");
    const reopened = await Task3ExecutionAuthority.open(f.configuration, f.preparation);
    assert.deepEqual((await reopened.readRegistration(f.id)).config, config);
    assert.deepEqual((await reopened.confirm(f.id, review.hash)).config, config);
    assert.equal(config.assignment.roles.find(role => role.definition.id === "document-author")!.binding.profile.model, "fixture-task3-model");
  } finally { await f.close(); }
});

test("fresh approval holds changed source, Knowledge authority and changed configuration; preparation receipt is not execution authority", { timeout: 300_000 }, async () => {
  const f = await ready(); try {
    const review = await f.authority.preview(f.id), originalSpec = await readFile(f.spec);
    await writeFile(f.spec, Buffer.concat([originalSpec, Buffer.from("New mandatory condition\n")]));
    await assert.rejects(f.authority.confirm(f.id, review.hash)); await writeFile(f.spec, originalSpec);
    const key = join(f.configuration.setup.root, "knowledge", "server-signing-key"), originalKey = await readFile(key);
    await writeFile(key, randomBytes(32)); await assert.rejects(f.authority.confirm(f.id, review.hash)); await writeFile(key, originalKey);
    const approvalProof = join(f.authority.approvals.root, f.id + ".json"); await assert.rejects(readFile(approvalProof), /ENOENT/);
    const approved = await f.authority.confirm(f.id, review.hash), signed = await readFile(approvalProof);
    await unlink(approvalProof);
    const preparedReceipt = (await f.preparation.proofs.read(f.id))!;
    const { schema, at, source, ...wrongDomain } = preparedReceipt; void schema; void at; void source;
    await f.authority.approvals.createCommitted(wrongDomain);
    await assert.rejects(f.authority.read(f.id), /dedicated approval receipt differs/); await writeFile(approvalProof, signed);
    const current = (await f.configuration.current())!, next = await f.configuration.preview({ kind: "upsert",
      settings: { ...current.projects[0].preview.settings, title: "Later project title" } }, current.hash);
    await f.configuration.save(next.change, current.hash, next.configuration.hash, randomUUID());
    assert.deepEqual((await f.authority.read(f.id)).config, approved.config);
    await assert.rejects(f.authority.register(f.id, approved.config.configSha256));
    assert.deepEqual((await readdir(f.authority.registrations.root)).filter(name => name.endsWith(".json")), []);
  } finally { await f.close(); }
});

test("closing semantic failure retains signed approval pending; exact recovery replays bytes without re-signing or new defaults", { timeout: 300_000 }, async () => {
  const f = await ready(); try {
    const review = await f.authority.preview(f.id), before = f.checks();
    f.gate(async () => { if (f.checks() === before + 2) throw Error("synthetic closing failure"); });
    await assert.rejects(f.authority.confirm(f.id, review.hash), /synthetic closing failure/); f.gate();
    const pending = join(f.authority.root, "approved", f.id + ".pending.json"), proofPath = join(f.authority.approvals.root, f.id + ".json");
    const pendingBytes = await readFile(pending), proofBytes = await readFile(proofPath), checks = f.checks();
    await assert.rejects(f.authority.read(f.id), /partial publication/);
    await assert.rejects(f.authority.recoverApproval(f.id, "0".repeat(64)), /recovery target differs/);
    const recovered = await f.authority.recoverApproval(f.id, review.hash);
    assert.equal(f.checks(), checks); assert.deepEqual(await readFile(proofPath), proofBytes);
    assert.deepEqual(await readFile(join(f.authority.root, "approved", f.id + ".json")), pendingBytes);
    await assert.rejects(readFile(pending), /ENOENT/); assert.equal(recovered.executionStarted, false);
    // Registration has its own signed partial and fresh-admission recovery.
    const regBefore = f.checks(); f.gate(async () => { if (f.checks() === regBefore + 2) throw Error("registration closing failure"); });
    await assert.rejects(f.authority.register(f.id, recovered.config.configSha256), /registration closing failure/); f.gate();
    const regProof = join(f.authority.registrations.root, f.id + ".json"), regBytes = await readFile(regProof);
    const dirty = join(f.repo, "unapproved.txt"); await writeFile(dirty, "changed after partial registration\n");
    await assert.rejects(f.authority.recoverRegistration(f.id, recovered.config.configSha256), /dirty|base changed/); await unlink(dirty);
    const registered = await f.authority.recoverRegistration(f.id, recovered.config.configSha256);
    assert.equal(registered.registered, true); assert.equal(registered.executionStarted, false); assert.deepEqual(await readFile(regProof), regBytes);
  } finally { await f.close(); }
});

test("unsigned pending, key replacement, hardlinks and altered saved config remain held without authority regeneration", { timeout: 300_000 }, async () => {
  const f = await ready(); try {
    const review = await f.authority.preview(f.id), pending = join(f.authority.root, "approved", f.id + ".pending.json");
    await writeFile(pending, canonicalTaskBindingJson(review.subject));
    await assert.rejects(f.authority.recoverApproval(f.id, review.hash), /execution approval missing/);
    await unlink(pending);
    const key = join(f.authority.approvals.root, "server-signing-key"), keyBytes = await readFile(key);
    const before = f.checks(); f.gate(async () => { if (f.checks() === before + 1) await writeFile(key, randomBytes(32)); });
    await assert.rejects(f.authority.confirm(f.id, review.hash), /key changed/); f.gate();
    // The signed-partial fence may leave an unsigned original intent; no retry
    // signs it implicitly. Restore only this fixture's original key and intent.
    await writeFile(key, keyBytes);
    try { await unlink(pending); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    const approved = await f.authority.confirm(f.id, review.hash), configPath = join(f.authority.root, "runs", f.id, "execution.json"), configBytes = await readFile(configPath);
    const extra = configPath + ".hardlink"; await link(configPath, extra);
    await assert.rejects(f.authority.read(f.id), /unsafe file/); await unlink(extra);
    const changed = JSON.parse(configBytes.toString("utf8")); changed.outputDir = join(f.root, "unapproved-output");
    await writeFile(configPath, JSON.stringify(changed)); await assert.rejects(f.authority.read(f.id), /config digest differs/); await writeFile(configPath, configBytes);
    assert.deepEqual((await f.authority.read(f.id)).config, approved.config);
    await unlink(key); await assert.rejects(Task3ExecutionAuthority.open(f.configuration, f.preparation)); await assert.rejects(readFile(key), /ENOENT/);
  } finally { await f.close(); }
});
