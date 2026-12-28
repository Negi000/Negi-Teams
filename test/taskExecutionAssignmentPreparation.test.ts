import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { link, mkdir, readFile, readdir, writeFile, lstat } from "node:fs/promises";
import { join } from "node:path";
import { setup, git } from "./helpers/taskAuthoringFixture.ts";
import { sourcedAssignmentFixture } from "./helpers/sourcedExecutionAssignmentFixture.ts";
import { LocalProjectSetup } from "../src/server/orchestration/projectSetup.ts";
import { LocalProjectConfiguration } from "../src/server/orchestration/projectConfiguration.ts";
import { configurationPreviewSha256 } from "../src/server/orchestration/savedProjectConfigurationEvidence.ts";
import { TaskExecutionAssignmentPreparation, type Task3PreparationRequest } from "../src/server/orchestration/taskExecutionAssignmentPreparation.ts";
import { task3InputNames, type Task3PreparationArtifacts } from "../src/server/orchestration/taskExecutionAssignmentEvidence.ts";
import { createExecutionSettings } from "../src/server/orchestration/executionSettings.ts";
const hash = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");

async function fixture() {
  const f = await setup(); await f.tasks.close(); const typed = sourcedAssignmentFixture();
  const project = await LocalProjectSetup.open(join(f.root, "settings"), [f.repo]);
  const first = await project.preview({ id: "docs-project", title: "Task3準備の隔離fixture", project: "fixture", repository: f.repo,
    vault: f.vault, executable: process.execPath, allowedPaths: ["docs"], astra: f.config.astra, sol: f.config.sol,
    verification: f.config.verification, maxAttempts: 1, timeLimitMinutes: 5 });
  await project.save(first.settings, first.hash, randomUUID()); const configuration = await LocalProjectConfiguration.open(project);
  const initial = (await configuration.current())!, settingsPreview = await configuration.preview({ kind: "prepare_execution_settings", settings: typed.settings }, initial.hash, [], [typed.catalog]);
  await configuration.save(settingsPreview.change, initial.hash, settingsPreview.configuration.hash, randomUUID(), [], undefined,
    { previewSha256: configurationPreviewSha256(settingsPreview), settingsHash: typed.settings.hash, catalogs: [typed.catalog] });
  const saved = (await configuration.executionSettingsHistory())[0], current = (await configuration.current())!;
  let plannerCalls = 0, inputCalls = 0;
  const verifier = { verifyPlanner: async () => { plannerCalls++; }, verifyInputs: async () => { inputCalls++; } };
  // Verifiers are trusted fixture stand-ins. The production Task3 planner and
  // compiler participants are not installed by this test or current startup.
  const service = await TaskExecutionAssignmentPreparation.open(configuration, verifier), id = randomUUID(), root = join(service.inputRoot, id);
  await mkdir(join(root, "compiler"), { recursive: true });
  const contents: Record<keyof Task3PreparationArtifacts, string> = { taskRef: "# fixture Task\nEdit the approved document.\n", sourceRef: "{\"source\":\"synthetic-compiler\"}\n",
    contextRef: "Fixed context for the fixture.\n", planRef: "Update the document and run its fixed check.\n", proposalRef: "{\"fixture\":\"synthetic-planner\"}\n",
    plannerEvidenceRef: "", compilerManifestRef: "{\"fixture\":\"retained-compiler\"}\n", knowledgeSelectionRef: "{\"fixture\":\"knowledge\"}\n",
    dependencyInventoryRef: "{\"fixture\":\"dependencies\"}\n", stagingRef: "{\"fixture\":\"staging\"}\n" };
  const { evidenceRef: ignored, ...origin } = typed.input.planner;
  const planner = { schema: "negi-task3-planner-evidence/1", runId: "task-" + id, projectId: "docs-project",
    configuration: { version: current.version, hash: current.hash }, settingsSource: saved.source, planner: origin,
    baseSha: git(f.repo, ["rev-parse", "HEAD"]),
    contractSha256: hash(contents.taskRef), contextSha256: hash(contents.contextRef), planSha256: hash(contents.planRef), proposalSha256: hash(contents.proposalRef) };
  contents.plannerEvidenceRef = JSON.stringify(planner) + "\n";
  const artifacts = {} as Task3PreparationArtifacts;
  for (const key of Object.keys(task3InputNames) as (keyof Task3PreparationArtifacts)[]) {
    const path = join(root, task3InputNames[key]); await writeFile(path, contents[key]); artifacts[key] = `${path}#sha256=${hash(contents[key])}`;
  }
  const request: Task3PreparationRequest = { requestId: id, configurationHash: current.hash, source: saved.source, taskOverrides: [], artifacts,
    assignment: { ...typed.input, runId: "task-" + id, projectId: "docs-project", contractSha256: hash(contents.taskRef), contextSha256: hash(contents.contextRef),
      baseSha: planner.baseSha,
      planner: { ...typed.input.planner, evidenceRef: artifacts.plannerEvidenceRef } } } as Task3PreparationRequest;
  delete (request.assignment as Partial<typeof typed.input>).configuration;
  return { ...f, typed, configuration, service, verifier, request, saved, contents, planner, root, modelCalls: f.calls,
    calls: () => ({ planner: plannerCalls, inputs: inputCalls }) };
}

test("real signed settings become a confirmed Task3 preparation and exact reply-loss replay does not reverify, resign or register Task2", async () => {
  const f = await fixture(); try {
    const anchors = await readdir(join(f.configuration.setup.root, "configuration-approvals"));
    const preview = await f.service.preview(f.request); assert.equal(preview.assignment.schema, "negi-execution-assignment/2");
    assert.deepEqual(preview.assignment.settingsSource, f.saved.source);
    const result = await f.service.confirm(f.request, preview.hash), calls = f.calls();
    assert.equal(result.humanConfirmed, true); assert.equal(result.registered, false); assert.equal(result.executionStarted, false);
    const before = await readFile(join(f.service.root, f.request.requestId + ".json")), proofs = await readdir(f.service.proofs.root);
    assert.deepEqual(await f.service.confirm(f.request, preview.hash), result); assert.deepEqual(f.calls(), calls);
    assert.deepEqual(await readdir(f.service.proofs.root), proofs); assert.deepEqual(await readFile(join(f.service.root, f.request.requestId + ".json")), before);
    const reopened = await TaskExecutionAssignmentPreparation.open(f.configuration, f.verifier); assert.deepEqual(await reopened.read(f.request.requestId), result);
    assert.deepEqual(await readdir(join(f.configuration.setup.root, "configuration-approvals")), anchors);
    assert.equal((await f.service.proofs.read(f.request.requestId))!.data.domain, "task3-preparation/1");
    await assert.rejects(f.service.confirm({ ...f.request, assignment: { ...f.request.assignment, baseSha: "9".repeat(40) } }, preview.hash), /request reused/);
    await assert.rejects(f.service.confirm({ ...f.request, unknown: true } as Task3PreparationRequest, preview.hash), /request fields invalid/);
    await assert.rejects(f.service.confirm({ ...f.request, assignment: { ...f.request.assignment, configuration: preview.assignment.configuration } } as Task3PreparationRequest, preview.hash), /assignment input fields invalid/);
    assert.deepEqual(f.calls(), calls); assert.deepEqual(f.modelCalls(), { astra: 0, sol: 0 });
  } finally { await f.close(); }
});

test("historical preparation pairs original settings and project at both proof boundaries and rejects changes during verification", async () => {
  const f = await fixture();
  try {
    const preview = await f.service.preview(f.request), id = f.request.requestId;
    const saved = await f.service.confirm(f.request, preview.hash);
    const reader = f.service as unknown as { inputs(...args: unknown[]): Promise<unknown> }, inputs = reader.inputs;
    const history = f.configuration.readHistoricalExecutionSources.bind(f.configuration);
    let reads = 0, historyReads = 0;
    reader.inputs = async (...args) => { reads++; return inputs.apply(reader, args); };
    f.configuration.readHistoricalExecutionSources = async (...args) => { historyReads++; return history(...args); };
    const original = await f.service.readHistoricalApprovalSource(id);
    assert.deepEqual(original.prepared, saved.preview);
    assert.deepEqual(original.saved, f.saved);
    assert.equal(original.project.id, preview.assignment.projectId);
    assert.equal(reads, 2);
    assert.equal(historyReads, 2);

    const contextPath = join(f.root, "context.txt"), verifyPlanner = f.verifier.verifyPlanner;
    f.verifier.verifyPlanner = async () => { await writeFile(contextPath, "changed after opening proof\n"); };
    try { await assert.rejects(f.service.readWithPlannerEvidence(id), /hash|digest|changed|differs/); }
    finally { await writeFile(contextPath, f.contents.contextRef); f.verifier.verifyPlanner = verifyPlanner; }
    const version = String(preview.assignment.configuration.version).padStart(5, "0");
    const revisionPath = join(f.configuration.setup.root, "configuration-revisions", version + ".json"), revision = await readFile(revisionPath);
    f.verifier.verifyPlanner = async () => { await writeFile(revisionPath, "{}\n"); };
    try { await assert.rejects(f.service.readHistoricalApprovalSource(id), /configuration|publication|revision/i); }
    finally { await writeFile(revisionPath, revision); f.verifier.verifyPlanner = verifyPlanner; }
    assert.deepEqual(await f.service.readWithPlannerEvidence(id), saved);
    let observations = 0, plannerChecks = 0, alterAtClose = false;
    const scoped = await TaskExecutionAssignmentPreparation.open(f.configuration, {
      ...f.verifier, withPlannerObservation: async (_preview, _bytes, inspect) => {
        observations++;
        const result = await inspect(async () => { plannerChecks++; });
        if (alterAtClose) await writeFile(contextPath, "changed at conversation closing audit\n");
        return result;
      },
    }, "existing");
    try {
      await assert.rejects(scoped.withHistoricalApprovalSource(id, async (opening, reread) => {
        assert.deepEqual(opening, original);
        await writeFile(contextPath, "changed between authenticated preparations\n");
        return reread();
      }), /hash|digest|changed|differs/);
    } finally { await writeFile(contextPath, f.contents.contextRef); }
    assert.equal(observations, 1);
    assert.equal(plannerChecks, 1, "a corrupt closing input must fail before planner verification");
    assert.deepEqual(await scoped.withHistoricalApprovalSource(id, async (opening, reread) => {
      assert.deepEqual(opening, original);
      return reread();
    }), original);
    assert.equal(observations, 2);
    assert.equal(plannerChecks, 3, "both sides reverify planner evidence within one observation");
    alterAtClose = true;
    try { await assert.rejects(scoped.withHistoricalApprovalSource(id, async (_opening, reread) => reread()), /hash|digest|changed|differs/); }
    finally { await writeFile(contextPath, f.contents.contextRef); }
    assert.equal(observations, 3);
    assert.equal(plannerChecks, 5, "fixed inputs are still checked after the conversation closes");
    assert.deepEqual(f.modelCalls(), { astra: 0, sol: 0 });
  } finally { await f.close(); }
});

test("execution input verification closes planner and compiler reads before using either side of the callback", async () => {
  const f = await fixture();
  try {
    const id = f.request.requestId, preview = await f.service.preview(f.request);
    await f.service.confirm(f.request, preview.hash);
    const publication = join(f.service.root, id + ".json"), original = await readFile(publication);
    const readHistory = f.configuration.readHistoricalExecutionSources.bind(f.configuration);
    let sourceReads = 0, compilerCalls = 0, corruptAt = 0;
    const events: string[] = [];
    f.configuration.readHistoricalExecutionSources = async (...args) => { sourceReads++; return readHistory(...args); };
    f.verifier.verifyPlanner = async () => { events.push("planner"); };
    f.verifier.verifyInputs = async () => {
      events.push("compiler");
      if (++compilerCalls === corruptAt) await writeFile(publication, "{}\n");
    };
    const operate = async () => { events.push("operation"); return "verified"; };
    assert.equal(await f.service.withVerifiedExecutionInputs(id, operate), "verified");
    assert.deepEqual(events, ["planner", "compiler", "operation", "planner", "compiler"]);
    assert.equal(sourceReads, 4);
    for (const boundary of [1, 2]) {
      compilerCalls = 0; corruptAt = boundary; events.length = 0;
      try { await assert.rejects(f.service.withVerifiedExecutionInputs(id, operate), /publication|preparation/i); }
      finally { await writeFile(publication, original); }
      assert.equal(events.includes("operation"), boundary === 2);
    }
  } finally { await f.close(); }
});

test("read-only execution inspection shares only the planner observation and closes compiler inputs after it", async () => {
  const f = await fixture();
  try {
    const id = f.request.requestId, preview = await f.service.preview(f.request);
    await f.service.confirm(f.request, preview.hash);
    const contextPath = join(f.root, "context.txt"), events: string[] = [];
    let active = false, observations = 0, compilerCalls = 0, operations = 0;
    let mode: "normal" | "opening-failure" | "closing-failure" | "closing-change" | "operation-change" = "normal";
    let compilerFailure = 0;
    const scoped = await TaskExecutionAssignmentPreparation.open(f.configuration, {
      verifyPlanner: async () => { assert.fail("the scoped read must use its independent observation verifier"); },
      verifyInputs: async (_preview, _bytes, _original, kind) => {
        assert.equal(kind, "execution"); events.push("compiler"); compilerCalls++;
        assert.equal(active, compilerCalls === 1, "the final compiler check must run after the planner closes");
        if (compilerCalls === compilerFailure) throw Error("compiler held");
      },
      withPlannerObservation: async (_preview, _bytes, inspect) => {
        observations++; events.push("opening");
        if (mode === "opening-failure") throw Error("opening held");
        active = true;
        try {
          const result = await inspect(async () => { assert.equal(active, true); events.push("planner"); });
          events.push("closing");
          if (mode === "closing-failure") throw Error("closing held");
          if (mode === "closing-change") await writeFile(contextPath, "changed during planner closing\n");
          return result;
        } finally { active = false; }
      },
    }, "existing");
    const operate = async () => {
      assert.equal(active, true); events.push("inspection"); operations++;
      if (mode === "operation-change") await writeFile(contextPath, "changed during read-only inspection\n");
      return "checked";
    };
    for (let call = 0; call < 2; call++) {
      compilerCalls = 0; events.length = 0;
      assert.equal(await scoped.withVerifiedExecutionInputRead(id, operate), "checked");
      assert.deepEqual(events, ["opening", "planner", "compiler", "inspection", "planner", "closing", "compiler"]);
    }
    assert.equal(observations, 2, "a later read opens a new observation");
    for (const failure of ["opening-failure", "closing-failure", "closing-change", "operation-change"] as const) {
      mode = failure; compilerCalls = 0; events.length = 0; const prior = operations;
      try { await assert.rejects(scoped.withVerifiedExecutionInputRead(id, operate), /held|hash|digest|changed|differs/); }
      finally { await writeFile(contextPath, f.contents.contextRef); }
      assert.equal(operations - prior, failure === "opening-failure" ? 0 : 1);
    }
    mode = "normal";
    for (const boundary of [1, 2]) {
      compilerCalls = 0; compilerFailure = boundary; const prior = operations;
      await assert.rejects(scoped.withVerifiedExecutionInputRead(id, operate), /compiler held/);
      assert.equal(operations - prior, boundary === 1 ? 0 : 1);
    }
    assert.equal(await f.service.withVerifiedExecutionInputRead(id, async () => "legacy read"), "legacy read");
    assert.deepEqual(f.modelCalls(), { astra: 0, sol: 0 });
  } finally { await f.close(); }
});

test("foreign same-base source, stale admission and changed inputs are held without confirmation publication", async () => {
  const f = await fixture(); try {
    const preview = await f.service.preview(f.request), before = await readdir(f.service.proofs.root), calls = f.calls();
    await assert.rejects(f.service.confirm({ ...f.request, source: { ...f.request.source, previewSha256: "9".repeat(64) } }, preview.hash), /signed source differs/);
    assert.deepEqual(f.calls(), calls); assert.deepEqual(await readdir(f.service.proofs.root), before);
    await writeFile(join(f.root, "context.txt"), "unexpected bytes\n");
    await assert.rejects(f.service.confirm(f.request, preview.hash), /hash differs|hash mismatch|digest|changed|differs/);
    assert.deepEqual(await readdir(f.service.proofs.root), before);
    await writeFile(join(f.root, "context.txt"), f.contents.contextRef);
    const verifyInputs = f.verifier.verifyInputs;
    f.verifier.verifyInputs = async () => { await writeFile(join(f.root, "context.txt"), "mutated during trusted verification\n"); };
    await assert.rejects(f.service.confirm(f.request, preview.hash), /hash differs|hash mismatch|digest|changed|differs/);
    assert.deepEqual(await readdir(f.service.proofs.root), before);
    await writeFile(join(f.root, "context.txt"), f.contents.contextRef); f.verifier.verifyInputs = verifyInputs;
    const current = (await f.configuration.current())!, p = await f.configuration.preview({ kind: "upsert", settings: { ...current.projects[0].preview.settings, title: "改訂表示名" } }, current.hash);
    await f.configuration.save(p.change, current.hash, p.configuration.hash, randomUUID());
    await assert.rejects(f.service.confirm(f.request, preview.hash), /再起動|Configuration|設定/);
    assert.deepEqual(await readdir(f.service.proofs.root), before);
  } finally { await f.close(); }
});

test("signed pending confirmation is not resent and explicit recovery completes its exact original bytes", async () => {
  const f = await fixture(); try {
    const preview = await f.service.preview(f.request), original = f.service.proofs.createCommitted.bind(f.service.proofs);
    f.service.proofs.createCommitted = async input => { await original(input); throw Error("fixture lost confirmation reply before publication"); };
    await assert.rejects(f.service.confirm(f.request, preview.hash), /lost confirmation/);
    const pending = join(f.service.root, f.request.requestId + ".pending.json"), bytes = await readFile(pending), calls = f.calls();
    await assert.rejects(f.service.read(f.request.requestId), /reconciliation/);
    await assert.rejects(f.service.confirm(f.request, preview.hash), /reconciliation/);
    await assert.rejects(f.service.recover(f.request.requestId, "9".repeat(64)), /target differs/);
    assert.deepEqual(await readFile(pending), bytes); assert.deepEqual(f.calls(), calls);
    const history = f.configuration.readHistoricalExecutionSources.bind(f.configuration);
    f.configuration.readHistoricalExecutionSources = async (...args) => ({ ...await history(...args), revision: undefined });
    try { await assert.rejects(f.service.recover(f.request.requestId, preview.hash), /original project revision missing/); }
    finally { f.configuration.readHistoricalExecutionSources = history; }
    assert.deepEqual(await readFile(pending), bytes);
    await assert.rejects(lstat(join(f.service.root, f.request.requestId + ".json")), { code: "ENOENT" });
    const result = await f.service.recover(f.request.requestId, preview.hash); assert.equal(result.registered, false);
    assert.deepEqual(await readFile(join(f.service.root, f.request.requestId + ".json")), bytes); assert.deepEqual(f.calls(), calls);
    const final = join(f.service.root, f.request.requestId + ".json"); await link(final, pending);
    assert.equal((await lstat(final)).nlink, 2); await assert.rejects(f.service.read(f.request.requestId), /reconciliation/);
    assert.deepEqual(await f.service.recover(f.request.requestId, preview.hash), result); assert.equal((await lstat(final)).nlink, 1);
  } finally { await f.close(); }
});

test("legacy planner receipt and unsigned pending bytes cannot become new Task3 preparation authority", async () => {
  const f = await fixture(); try {
    const path = join(f.root, "planner.json"), bytes = JSON.stringify({ ...f.planner, schema: "negi-task-planner-receipt/2" }) + "\n";
    await writeFile(path, bytes); const reference = `${path}#sha256=${hash(bytes)}`;
    const request = { ...f.request, artifacts: { ...f.request.artifacts, plannerEvidenceRef: reference }, assignment: { ...f.request.assignment, planner: { ...f.request.assignment.planner, evidenceRef: reference } } };
    await assert.rejects(f.service.preview(request), /legacy receipts/); assert.deepEqual(f.calls(), { planner: 0, inputs: 0 });
    await writeFile(path, f.contents.plannerEvidenceRef); const preview = await f.service.preview(f.request);
    const pending = join(f.service.root, f.request.requestId + ".pending.json"), unsigned = JSON.stringify({ requestId: f.request.requestId, preview }) + "\n";
    await writeFile(pending, unsigned); await assert.rejects(f.service.recover(f.request.requestId, preview.hash), /signed preparation/);
    assert.equal((await readFile(pending)).toString(), unsigned); assert.equal(await f.service.proofs.read(f.request.requestId), null);
  } finally { await f.close(); }
});

test("configured source preparation closes Task overrides under current admission without adopting executable settings", async () => {
  const f = await fixture(); try {
    const value = await f.configuration.prepareSavedExecutionAssignment({ configurationHash: f.request.configurationHash, source: f.saved.source,
      assignment: f.request.assignment, taskOverrides: [] });
    assert.equal(value.state, "prepared"); assert.equal(value.appliedToExecution, false); assert.deepEqual(value.assignment.settingsSource, f.saved.source);
    const { schema: ignoredSchema, state: ignoredState, hash: ignoredHash, ...settings } = f.typed.settings;
    const next = createExecutionSettings({ ...settings, version: 2, previousSettingsHash: f.typed.settings.hash });
    const current = (await f.configuration.current())!, preview = await f.configuration.preview({ kind: "prepare_execution_settings", settings: next }, current.hash, [], []);
    await f.configuration.save(preview.change, current.hash, preview.configuration.hash, randomUUID(), [], undefined,
      { previewSha256: configurationPreviewSha256(preview), settingsHash: next.hash, catalogs: [] });
    const currentSource = (await f.configuration.executionSettingsHistory()).at(-1)!.source;
    const newer = await f.configuration.prepareSavedExecutionAssignment({ configurationHash: preview.configuration.hash, source: currentSource,
      assignment: f.request.assignment, taskOverrides: [] });
    assert.notEqual(newer.assignment.hash, value.assignment.hash); assert.deepEqual(value.assignment.settingsSource, f.saved.source);
    assert.equal(newer.appliedToExecution, false);
  } finally { await f.close(); }
});

test("official plan preview, separate approval and registration survive replay without dispatch", {timeout:180_000}, async t=>{
  const f=await fixture();
  try{
    const {Task3PreparationInputs}=await import("../src/server/orchestration/task3PreparationInputs.ts");
    const {HumanReviewProofStore}=await import("../src/server/orchestration/humanReviewProof.ts");
    const {canonicalTaskBindingJson}=await import("../src/server/orchestration/taskModelBinding.ts");
    const {assertTask3PlannerEvidence,assertTask3PlannerPreparedSource}=await import("../src/server/orchestration/taskExecutionAssignmentEvidence.ts");
    const current=(await f.configuration.current())!,project=current.projects[0],id=randomUUID();
    const {role,profileHash}=f.typed.input.planner;
    const receiptSha256=hash("signed plan"),ref="official-plan:"+id+"#sha256="+receiptSha256;
    const task={...f.fields,implementationPlan:["Read the source","Update one document","Run its fixed check"]};
    const data={projectId:project.id,projectExecutionId:project.executionId,baseSha:f.planner.baseSha,
      runId:"task-"+id,settingsSource:f.saved.source,argumentsJson:canonicalTaskBindingJson({profile_id:project.executionId,task}),
      planSha256:hash(task.implementationPlan.join("\n")),planner:{kind:"official-plan" as const,requestId:id,receiptSha256,
      role,profileHash,inputDigest:hash("input")}};
    const at=new Date().toISOString();
    const {renderTaskContractMarkdown}=await import("../src/server/orchestration/taskAuthoring.ts");
    const origin={kind:"master",masterId:"master",threadId:"thread",turnId:"turn",callId:"call"};
    const legacy=renderTaskContractMarkdown({id,createdAt:at,fields:task,baseSha:data.baseSha,sources:[],origin},
      {project:"fixture",config:f.config},id);
    assert.match(legacy,/master:master:thread:turn:call/);
    const inputs=new Task3PreparationInputs({configuration:f.configuration,planner:{async savedSource(){
      return {project,inputSchema:"negi-official-plan/1",receipt:{id,at,data}};
    }}});
    const store=await TaskExecutionAssignmentPreparation.open(f.configuration,{
      verifyInputs:inputs.verifyInputs,async verifyPlanner(preview,bytes){
        assertTask3PlannerEvidence(preview,bytes);
        assertTask3PlannerPreparedSource(preview.assignment,data,bytes);
      }
    });
    await HumanReviewProofStore.open(join(f.configuration.setup.root,"knowledge"));
    await assert.rejects(inputs.stage("task3-planner:"+id+"#sha256="+receiptSha256,current.hash),/project-bound/);
    const request=await inputs.stage(ref,current.hash);
    const preview=await store.preview(request);
    assert.equal(preview.requestId,id);
    assert.ok("kind" in preview.assignment.planner);
    assert.equal(preview.assignment.planner.receiptSha256,receiptSha256);
    await assert.rejects(store.confirm(request,"0".repeat(64)),/preview changed/);
    assert.ok(!(await readdir(store.root)).includes(id+".json"));
    const stagedAgain=await inputs.stage(ref,current.hash);
    assert.equal((await store.preview(stagedAgain)).hash,preview.hash);
    const saved=await store.confirm(request,preview.hash);
    assert.deepEqual(await store.confirm(request,preview.hash),saved);
    const {Task3ExecutionAuthority}=await import("../src/server/orchestration/task3ExecutionAuthority.ts");
    const authority=await Task3ExecutionAuthority.open(f.configuration,store);
    const conditions=await authority.preview(id);
    assert.equal(conditions.subject.preparation.hash,preview.hash);
    assert.equal(conditions.registered,false);
    assert.equal(conditions.executionStarted,false);
    assert.equal(await authority.approvals.read(id),null);
    assert.equal(await authority.registrations.read(id),null);
    await assert.rejects(authority.confirm(id,"0".repeat(64)),/review changed/);
    const approved=await authority.confirm(id,conditions.hash);
    assert.equal(approved.executionStarted,false);
    assert.equal(await authority.registrations.read(id),null);
    await assert.rejects(authority.register(id,"0".repeat(64)),/config differs/);
    const registered=await authority.register(id,approved.config.configSha256);
    assert.ok(registered.registered && registered.dispatchHeld && !registered.executionStarted);
    const reopened=await Task3ExecutionAuthority.open(f.configuration,store,"existing");
    assert.deepEqual(await reopened.confirm(id,conditions.hash),approved);
    assert.deepEqual(await reopened.register(id,approved.config.configSha256),registered);
    assert.deepEqual(await reopened.readRegistration(id),registered);
    const {Task3Authoring}=await import("../src/server/orchestration/task3Authoring.ts");
    const source={project,inputSchema:"negi-official-plan/1" as const,receipt:{id,at,data}};
    let reads=0;
    const history=f.configuration.readHistoricalExecutionSources.bind(f.configuration);
    f.configuration.readHistoricalExecutionSources=async(...args)=>{reads++;return history(...args);};
    const observed:number[]=[];
    const runtime=await Task3Authoring.open({configuration:f.configuration,assertWritable:()=>{},
      planner:new Proxy({} as import("../src/server/orchestration/task3PlannerSourceProvenance.ts").Task3PlannerSourceProvenance,
        {get(){throw Error("unexpected resident planner read");}}),
      official:async(prepared,existing)=>{
        const record=existing??await f.configuration.readHistoricalExecutionSources(prepared.assignment.configuration,prepared.assignment.settingsSource);
        assert.equal(record.revision?.hash,prepared.assignment.configuration.hash);
        assert.deepEqual(record.saved?.source,prepared.assignment.settingsSource);
        observed.push(reads);
        return source;
      },withPlannerRead:read=>read()});
    reads=0;observed.length=0;
    assert.deepEqual(await runtime.authority.readRegistration(id),registered);
    assert.deepEqual(observed,[1,3],"both planner checks use their own authenticated opening");
    assert.equal(reads,4,"each observation independently closes the signed settings read");
    reads=0;observed.length=0;
    const setupReads=t.mock.method(f.configuration.setup,"current");
    const worktree=await runtime.authority.withRegisteredWorktreeRead(id,async w=>w.config.configSha256);
    assert.equal(worktree,registered.config.configSha256);
    assert.deepEqual(observed,[1,1,4,7,7],"planner and compiler share only the same side of each worktree check");
    assert.equal(reads,8);
    const {Task3WorktreeAuthority}=await import("../src/server/orchestration/task3WorktreeAuthority.ts");
    const inspector=new Task3WorktreeAuthority(runtime.authority);
    assert.equal(setupReads.mock.callCount(),9,"unscoped worktree reads still authenticate each lookup");
    setupReads.mock.resetCalls();
    try {
      reads=0; observed.length=0;
      assert.equal(await inspector.inspect(id),null);
      assert.equal(reads,8,"keep all individual history lookups");
      assert.equal(setupReads.mock.callCount(),3,"stable project history plus opening and closing historical settings");
      const originalSnapshot=f.configuration.executionSettingsSnapshot.bind(f.configuration);
      const changed=t.mock.method(f.configuration,"executionSettingsSnapshot",async()=>{
        const snapshot=await originalSnapshot();
        return {...snapshot,history:[]};
      });
      await assert.rejects(inspector.inspect(id),/configuration changed/);
      changed.mock.restore();
      assert.equal(await inspector.inspect(id),null);
    } finally { setupReads.mock.restore(); await inspector.close(); }
    const {Task3StepScheduler}=await import("../src/server/orchestration/task3StepScheduling.ts");
    const {FileScheduler}=await import("../src/server/orchestration/scheduler.ts");
    const {task3ScheduledWork}=await import("../src/server/orchestration/task3SchedulerWork.ts");
    const scheduler=new Task3StepScheduler(runtime.authority,new FileScheduler(join(f.configuration.setup.root,"scheduler.jsonl")));
    const work=task3ScheduledWork(registered.config,registered.config.assignment.workflow.steps[0]!.id);
    const diskReads=t.mock.method(f.configuration.setup,"current");
    const registrations=t.mock.method(runtime.authority,"readRegistration");
    await scheduler["readScope"](async()=>{
      for(const config of await Promise.all([scheduler["original"](work),scheduler["original"](work)]))
        assert.deepEqual(config,registered.config);
    });
    assert.equal(registrations.mock.callCount(),2,"opening and closing each authenticate the registration");
    assert.equal(diskReads.mock.callCount(),4,"each pass independently opens and closes its settings history");
    registrations.mock.restore();
    diskReads.mock.restore();
    await assert.rejects(runtime.confirm(id,conditions.hash),/registered approval route/);
    await assert.rejects(runtime.register(id,registered.config.configSha256),/registered approval route/);
    const status=await runtime.status(id);
    assert.equal(status.phase,"registered");
    assert.equal(status.configSha256,registered.config.configSha256);
    assert.equal(status.planningReceipt?.requestId,id);
    const detail=await runtime.detail(id,async(taskId,display)=>{
      const result=await runtime.authority.withStatusRegistration(taskId,async registration=>({
        value:{id:taskId,configSha256:registration.config.configSha256,phase:"ready" as const,
          schema:"negi-task3-execution-view/1" as const,canStart:false},recheck:true}),display);
      return result.value;
    });
    assert.equal(detail.execution?.configSha256,status.configSha256);
    source.receipt.data.planner.receiptSha256="0".repeat(64);
    await assert.rejects(runtime.status(id));
  }finally{await f.close();}
});
