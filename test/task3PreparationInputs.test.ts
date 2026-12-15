import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { promisify } from "node:util";
import { readFile, readdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { task3PlannerSourceFixture } from "./helpers/task3PlannerSourceFixture.ts";
import { note } from "./helpers/taskAuthoringFixture.ts";
import { Task3PreparationInputs } from "../src/server/orchestration/task3PreparationInputs.ts";
import { TaskExecutionAssignmentPreparation } from "../src/server/orchestration/taskExecutionAssignmentPreparation.ts";
import { HumanReviewProofStore } from "../src/server/orchestration/humanReviewProof.ts";
import { task3InputNames } from "../src/server/orchestration/taskExecutionAssignmentEvidence.ts";
const sha = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

async function ready() {
  const f = await task3PlannerSourceFixture();
  try {
    const reply = await f.finish(); assert.equal(reply.result.success, true, f.failures.join("\n"));
    const view = JSON.parse(reply.result.contentItems[0].text);
    const inputs = new Task3PreparationInputs({ configuration: f.configuration, planner: f.provenance });
    const preparation = await TaskExecutionAssignmentPreparation.open(f.configuration, {
      verifyPlanner: f.provenance.verifyPreparation, verifyInputs: inputs.verifyInputs });
    return { ...f, sourceProofRef: view.plannerEvidenceRef as string, inputs, preparation, configurationHash: (await f.configuration.current())!.hash };
  } catch (error) { await f.close(); throw error; }
}

test("actual retained compiler and Knowledge/dependency closure compose new sourced preparation without Task publication", { timeout: 300_000 }, async () => {
  const f = await ready(); try {
    const beforeVault = await readdir(join(f.vault, "80_Tasks")), beforeSourceProof = await f.proofNames();
    // The participant never generates missing Knowledge authority on a read or
    // assumes an empty selection. Only this fixture explicitly creates its key.
    await assert.rejects(f.inputs.stage(f.sourceProofRef, f.configurationHash), /ENOENT|Knowledge original key unavailable/);
    assert.deepEqual(await readdir(f.inputs.root), []);
    await HumanReviewProofStore.open(join(f.configuration.setup.root, "knowledge"));
    const request = await f.inputs.stage(f.sourceProofRef, f.configurationHash), preview = await f.preparation.preview(request);
    assert.equal(preview.state, "prepared"); assert.equal(preview.assignment.schema, "negi-execution-assignment/2");
    assert.deepEqual(preview.assignment.settingsSource, f.saved.source);
    const root = join(f.inputs.root, request.requestId), source = JSON.parse(await readFile(join(root, task3InputNames.sourceRef), "utf8"));
    const knowledge = JSON.parse(await readFile(join(root, task3InputNames.knowledgeSelectionRef), "utf8"));
    const inventory = JSON.parse(await readFile(join(root, task3InputNames.dependencyInventoryRef), "utf8"));
    const compiler = JSON.parse(await readFile(join(root, task3InputNames.compilerManifestRef), "utf8"));
    assert.equal(source.vaultId, "NT-TASK-" + request.requestId); assert.equal(source.baseSha, request.assignment.baseSha);
    assert.equal(knowledge.schema, "negi-task-knowledge-selection/1"); assert.ok(knowledge.contextIds.includes("NT-SPEC-FIXTURE"));
    assert.equal(inventory.schema, "negi-task-dependency-inventory/1");
    const selectionBytes = await readFile(join(root, task3InputNames.knowledgeSelectionRef));
    assert.equal(inventory.bindings.knowledgeSelectionRef, join(root, "knowledge.json") + "#sha256=" + sha(selectionBytes));
    assert.deepEqual(await readFile(join(root, "knowledge.json")), selectionBytes);
    assert.equal(compiler.files.length, 6); assert.equal(f.fallbacks(), 0);
    assert.deepEqual(await f.inputs.stage(f.sourceProofRef, f.configurationHash), request);
    // Fixture caller simulates the authenticated human route. This is not a
    // real user's approval or a new Task registration/execution acceptance.
    const confirmed = await f.preparation.confirm(request, preview.hash);
    assert.equal(confirmed.registered, false); assert.equal(confirmed.executionStarted, false);
    const proofNames = await readdir(f.preparation.proofs.root), publication = await readFile(join(f.preparation.root, request.requestId + ".json"));
    f.inputs.verifyInputs = async () => { throw Error("must not recompile exact reply replay"); };
    assert.deepEqual(await f.preparation.confirm(request, preview.hash), confirmed);
    assert.deepEqual(await readFile(join(f.preparation.root, request.requestId + ".json")), publication);
    assert.deepEqual(await readdir(f.preparation.proofs.root), proofNames);
    assert.deepEqual(await readdir(join(f.vault, "80_Tasks")), beforeVault);
    assert.deepEqual(await f.proofNames(), beforeSourceProof); assert.equal(f.calls.length, 1);
  } finally { await f.close(); }
});

test("checkout changing between HEAD and clean status cannot admit the original planner base", { timeout: 120_000 }, async () => {
  const f = await ready(), childProcess = createRequire(import.meta.url)("node:child_process") as typeof import("node:child_process");
  const originalExec = childProcess.execFile; let switched = false, headReads = 0;
  try {
    await HumanReviewProofStore.open(join(f.configuration.setup.root, "knowledge"));
    // Gate only a newly imported participant's real Git observation. Commit B
    // completes after HEAD(A) returns and before status(clean B) is delivered.
    // This exercises the review race without adding any production injection.
    childProcess.execFile = ((program: string, args: string[], options: import("node:child_process").ExecFileOptions,
      callback: (error: unknown, stdout: string, stderr: string) => void) => {
      if (program !== "git" || options.cwd !== f.repo || args.join(" ") !== "rev-parse HEAD")
        return originalExec(program, args, options, callback);
      headReads++;
      return originalExec(program, args, options, (error, stdout, stderr) => {
        if (error || switched) { callback(error, String(stdout), String(stderr)); return; }
        switched = true;
        originalExec("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "--allow-empty", "-m", "concurrent fixture checkout"], options,
          commitError => callback(commitError, String(stdout), String(stderr)));
      });
    }) as typeof originalExec;
    // execFile's native promisify implementation returns both streams. Retain
    // that contract in the gate, instead of generic callback promisification.
    Object.defineProperty(childProcess.execFile, promisify.custom, { value: (program: string, args: string[], options: import("node:child_process").ExecFileOptions) =>
      new Promise((resolve, reject) => childProcess.execFile(program, args, options, (error, stdout, stderr) => error ? reject(error) : resolve({ stdout, stderr }))) });
    syncBuiltinESMExports();
    const RaceInputs = (await import(new URL("../src/server/orchestration/task3PreparationInputs.ts?baseline-race", import.meta.url).href)).Task3PreparationInputs as typeof Task3PreparationInputs;
    const inputs = new RaceInputs({ configuration: f.configuration, planner: f.provenance });
    await assert.rejects(inputs.stage(f.sourceProofRef, f.configurationHash), /base changed or dirty/);
    assert.equal(switched, true); assert.equal(headReads, 2); assert.deepEqual(await readdir(f.inputs.root), []);
    assert.equal((await readdir(f.preparation.proofs.root)).filter(name => name.endsWith(".json")).length, 0);
  } finally { childProcess.execFile = originalExec; syncBuiltinESMExports(); await f.close(); }
});

test("rehashed source/context, mandatory Vault changes and dirty base hold before preparation proof publication", { timeout: 300_000 }, async () => {
  const f = await ready(); try {
    await HumanReviewProofStore.open(join(f.configuration.setup.root, "knowledge"));
    const request = await f.inputs.stage(f.sourceProofRef, f.configurationHash), root = join(f.inputs.root, request.requestId);
    await f.preparation.preview(request);
    const beforeProof = await readdir(f.preparation.proofs.root), sourcePath = join(root, task3InputNames.sourceRef), originalSource = await readFile(sourcePath);
    const changedSource = JSON.parse(originalSource.toString("utf8")); changedSource.acceptance = ["Different unapproved acceptance"];
    const changedSourceBytes = Buffer.from(JSON.stringify(changedSource)); await writeFile(sourcePath, changedSourceBytes);
    await assert.rejects(f.preparation.preview({ ...request, artifacts: { ...request.artifacts, sourceRef: sourcePath + "#sha256=" + sha(changedSourceBytes) } }), /semantic compiler/);
    await writeFile(sourcePath, originalSource);

    const contextPath = join(root, task3InputNames.contextRef), plannerPath = join(root, task3InputNames.plannerEvidenceRef);
    const originalContext = await readFile(contextPath), originalPlanner = await readFile(plannerPath), changedContext = Buffer.concat([originalContext, Buffer.from("\nUnapproved context instruction\n")]);
    const planner = JSON.parse(originalPlanner.toString("utf8")); planner.contextSha256 = sha(changedContext);
    const changedPlanner = Buffer.from(JSON.stringify(planner)); await writeFile(contextPath, changedContext); await writeFile(plannerPath, changedPlanner);
    const changedRequest = { ...request, assignment: { ...request.assignment, contextSha256: sha(changedContext),
      planner: { ...request.assignment.planner, evidenceRef: plannerPath + "#sha256=" + sha(changedPlanner) } },
      artifacts: { ...request.artifacts, contextRef: contextPath + "#sha256=" + sha(changedContext), plannerEvidenceRef: plannerPath + "#sha256=" + sha(changedPlanner) } };
    await assert.rejects(f.preparation.preview(changedRequest), /semantic compiler/);
    await writeFile(contextPath, originalContext); await writeFile(plannerPath, originalPlanner);

    const siblingPath = join(root, "knowledge.json"), originalSibling = await readFile(siblingPath);
    await writeFile(siblingPath, Buffer.concat([originalSibling, Buffer.from(" ")]));
    await assert.rejects(f.preparation.preview(request), /Task artifact changed/); await writeFile(siblingPath, originalSibling);

    const originalSpec = await readFile(f.spec); await writeFile(f.spec, Buffer.concat([originalSpec, Buffer.from("New mandatory condition\n")]));
    await assert.rejects(f.preparation.preview(request)); await writeFile(f.spec, originalSpec);
    const requiredPath = join(f.vault, "10_Projects", "new-required.md");
    await writeFile(requiredPath, note("NT-SPEC-NEW", "Spec", "New required constraint", "required: true\n"));
    await assert.rejects(f.preparation.preview(request)); await unlink(requiredPath);
    const dirtyPath = join(f.repo, "docs", "dirty.txt"); await writeFile(dirtyPath, "unrelated local work\n");
    await assert.rejects(f.preparation.preview(request), /base changed or dirty/); await unlink(dirtyPath);
    assert.deepEqual(await readdir(f.preparation.proofs.root), beforeProof);
    assert.equal((await readdir(f.preparation.root)).filter(name => name.endsWith(".json")).length, 0);
    await f.preparation.preview(request); assert.equal(f.calls.length, 1); assert.equal(f.fallbacks(), 0);
  } finally { await f.close(); }
});
