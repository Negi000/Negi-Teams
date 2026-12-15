import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { access, appendFile, mkdir, mkdtemp, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { FileReviewChain } from "../src/server/orchestration/reviewChain.ts";
import { createReviewHttp } from "../src/server/orchestration/reviewHttp.ts";
import { LocalReviewService, ReviewDecisionBusyError, MAX_REVIEW_FEEDBACK, MAX_ARTIFACT_CORRECTIONS, TASK_FEEDBACK_PAGE_BYTES } from "../src/server/orchestration/reviewService.ts";
import { registeredTaskTools } from "../src/server/orchestration/taskDispatchTools.ts";
import type { LocalTaskService } from "../src/server/orchestration/taskService.ts";
import { TaskResultStore } from "../src/server/orchestration/taskResults.ts";
import { appServerChildEnv } from "../src/server/master/appServerProcess.ts";
import { HumanReviewProofStore } from "../src/server/orchestration/humanReviewProof.ts";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
test("pinned result registration installs its current-check before publishing a dynamic review case", async () => {
  await fixture(async ({ dir, service }) => {
    const out = join(dir, "dynamic"); await mkdir(out);
    const artifact = join(out, "result.md"), evidence = join(out, "verification.json");
    await writeFile(artifact, "dynamic result"); await writeFile(evidence, "{}");
    const item = { id: "dynamic", title: "Dynamic result", ledgerPath: join(out, "review.jsonl"), artifactRoot: out,
      verifiedArtifactSha256: sha("dynamic result"), evidencePath: evidence, evidenceSha256: sha("{}"),
      verificationSummary: "Fixture", limits: "Fixture only" };
    let checks = 0;
    const registration = service.registerPinnedResult(item, "dynamic-run", artifact, { currentCheck: async () => { checks++; throw Error("Task evidence unavailable"); } });
    while (!service.list().some(value => value.id === item.id)) await new Promise<void>(resolve => setImmediate(resolve));
    await assert.rejects(service.accept(item.id, item.verifiedArtifactSha256, randomUUID()), /evidence unavailable/);
    await registration; assert.ok(checks > 0); assert.equal((await service.snapshot(item.id)).canAccept, false);
  });
});
async function fixture(run: (data: {
  dir: string; artifact: string; evidence: string; ledger: string;
  artifactSha256: string; config: unknown; service: LocalReviewService;
}) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "negi-human-review-"));
  try {
    const checkout = join(dir, "checkout");
    const artifacts = join(checkout, "docs");
    const out = join(dir, "run");
    await mkdir(artifacts, { recursive: true });
    await mkdir(out);
    const artifact = join(artifacts, "result.md");
    const evidence = join(out, "verification.json");
    const ledger = join(out, "review.jsonl");
    const content = "# Synthetic result\nLocal test artifact.\n";
    const check = '{"syntheticCheck":true}\n';
    await writeFile(artifact, content);
    await writeFile(evidence, check);
    const artifactSha256 = sha(content);
    const chain = new FileReviewChain(ledger);
    await chain.append({ key: "create", at: new Date().toISOString(), action: {
      type: "create", caseId: "synthetic", runId: "synthetic-run", artifact: {
        ref: artifact, sha256: artifactSha256, objectiveId: "synthetic-objective" } } });
    await chain.append({ key: "verify", at: new Date().toISOString(), action: {
      type: "verify", artifactSha256, evidenceRef: evidence, outcome: "passed" } });
    const config = { storageRoot: join(dir, "human-review"), writableRoots: [checkout],
      cases: [{ id: "synthetic", title: "Synthetic review", ledgerPath: ledger,
        artifactRoot: artifacts, verifiedArtifactSha256: artifactSha256,
        evidencePath: evidence, evidenceSha256: sha(check),
        verificationSummary: "Synthetic test only", limits: "No real user acceptance" }] };
    const service = await LocalReviewService.open(config);
    await run({ dir, artifact, evidence, ledger, artifactSha256, config, service });
  } finally { await rm(dir, { recursive: true, force: true }); }
}

test("frozen result artifact reader permits correction holds and rejects changed content or verification without decisions", async () => {
  await fixture(async ({ service, artifactSha256, artifact, evidence, ledger }) => {
    const first = await service.artifactPage("synthetic"), prefix = await readFile(ledger);
    assert.equal(first.artifactSha256, artifactSha256); assert.match(first.content, /Local test artifact/);
    assert.equal(first.reviewStatus, "awaiting_review"); assert.deepEqual(await readFile(ledger), prefix);
    await service.feedback("synthetic", { artifactSha256, requestId: randomUUID(), text: "Shorten the explanation",
      kind: "correction", scope: "current_task" });
    const afterFeedback = await readFile(ledger), correction = await service.artifactPage("synthetic", 0, first.sourceSha256);
    assert.equal(correction.qualityIssue, true); assert.equal(correction.content, first.content);
    assert.deepEqual(await readFile(ledger), afterFeedback);
    await writeFile(artifact, "changed checkout result");
    await assert.rejects(service.artifactPage("synthetic"), /requires reconciliation/);
    await writeFile(artifact, first.content); await writeFile(evidence, "changed evidence");
    await assert.rejects(service.artifactPage("synthetic"), /requires reconciliation/);
    assert.deepEqual(await readFile(ledger), afterFeedback);
  });
});

test("natural feedback is pinned to a version and never implies acceptance", async () => {
  await fixture(async ({ service, artifactSha256, dir }) => {
    const requestId = randomUUID();
    const input = { artifactSha256, requestId, text: "いいですね。ただ最後の説明は短くしたいです。",
      kind: "unclear" as const, scope: "current_task" as const };
    const view = await service.feedback("synthetic", input);
    assert.equal(view.status, "awaiting_review");
    assert.equal(view.feedback[0].text, input.text);
    assert.equal(view.feedback[0].authenticated, true);
    assert.equal(view.feedback[0].targetSha256, artifactSha256);
    assert.equal((await service.feedback("synthetic", input)).feedback.length, 1);
    await assert.rejects(service.feedback("synthetic", { ...input, text: "different" }), /reused/);
    const receipt = JSON.parse(await readFile(join(dir, "human-review", `${requestId}.json`), "utf8"));
    assert.equal(receipt.receipt.source, "authenticated-browser");
  });
});

test("saved escaped human comments and 12KB agent notes round-trip through bounded planner text cursors", async () => {
  await fixture(async ({ service, dir }) => {
    const out = join(dir, "paged-result"); await mkdir(out);
    const artifact = join(out, "result.md"), evidence = join(out, "verification.json");
    await writeFile(artifact, "Pinned result"); await writeFile(evidence, "{}");
    const item = { id: "c".repeat(64), title: "Cursor boundary", ledgerPath: join(out, "review.jsonl"), artifactRoot: out,
      verifiedArtifactSha256: sha("Pinned result"), evidencePath: evidence, evidenceSha256: sha("{}"),
      verificationSummary: "Fixture", limits: "Fixture" }, runId = "r".repeat(100);
    await service.registerPinnedResult(item, runId, artifact);
    const requestId = randomUUID(), human = "\u0001".repeat(3898);
    await service.feedback(item.id, { artifactSha256: item.verifiedArtifactSha256, requestId,
      text: human, kind: "correction", scope: "current_task" });
    assert.ok((await readFile(join(dir, "human-review", `${requestId}.json`))).length <= TASK_FEEDBACK_PAGE_BYTES);
    const agent = "\u0001".repeat(11996) + "😀", note = join(out, "agent-note.txt");
    await writeFile(note, agent);
    await new FileReviewChain(item.ledgerPath).append({ key: "pinned-agent-note", at: new Date().toISOString(), action: {
      type: "feedback", feedback: { id: "agent-note", source: "agent", kind: "correction", scope: "current_task",
        targetSha256: item.verifiedArtifactSha256, textRef: `local-agent:${note}#sha256=${sha(agent)}` } } });
    // Use the real signed review reader through the actual tool serializer. Task
    // recipient authentication is covered separately in legacy and V2 service tests.
    const adapter = { readTaskFeedback: (_id: string, _origin: unknown, offset?: number, digest?: string, textOffset?: number) =>
      service.feedbackPage(item.id, offset, digest, textOffset) } as unknown as LocalTaskService;
    const tools = registeredTaskTools(adapter, "master"), call = { threadId: "thread", turnId: "turn", callId: "read",
      tool: "negi_read_task_feedback", arguments: { run_id: runId } };
    let cursor: Record<string, unknown> = call.arguments, count = 0;
    const assembled = ["", ""], first = JSON.parse((await tools.invoke(call)).text);
    assert.equal(first.nextOffset, 0); assert.ok(first.nextTextOffset > 0);
    while (true) {
      const result = await tools.invoke({ ...call, arguments: cursor });
      assert.equal(result.success, true); assert.ok(Buffer.byteLength(result.text) <= tools.limits!.negi_read_task_feedback.resultBytes!);
      const page = JSON.parse(result.text); assert.equal(page.feedbackSha256, first.feedbackSha256);
      assert.equal(page.feedback[0].authenticated, page.offset === 0);
      assert.equal(page.feedback[0].targetSha256, item.verifiedArtifactSha256);
      assert.equal(result.text.includes(out), false);
      assert.equal(/[\uD800-\uDBFF]$/.test(page.feedback[0].text), false);
      assert.equal(/^[\uDC00-\uDFFF]/.test(page.feedback[0].text), false);
      assembled[page.offset] += page.feedback[0].text; assert.ok(++count < 10);
      if (page.nextOffset === null) break;
      cursor = { run_id: runId, offset: page.nextOffset, text_offset: page.nextTextOffset ?? 0, feedback_sha256: page.feedbackSha256 };
    }
    assert.ok(count >= 5); assert.deepEqual(assembled, [human, agent]);
    assert.equal((await tools.invoke({ ...call, arguments: { run_id: runId, text_offset: first.nextTextOffset } })).success, false);
    await assert.rejects(service.feedbackPage(item.id, 1, first.feedbackSha256, 11997), /cursor invalid/);
    await assert.rejects(service.feedbackPage(item.id, 1, first.feedbackSha256, agent.length), /cursor invalid/);
    await service.feedback(item.id, { artifactSha256: item.verifiedArtifactSha256, requestId: randomUUID(),
      text: "A later comment changes the source", kind: "praise", scope: "future_preference" });
    assert.equal((await tools.invoke({ ...call, arguments: { run_id: runId, offset: 0,
      text_offset: first.nextTextOffset, feedback_sha256: first.feedbackSha256 } })).success, false);
  });
});

test("explicit signed acceptance survives reload and can be revoked with a reason", async () => {
  await fixture(async ({ service, artifactSha256, config }) => {
    assert.equal((await service.snapshot("synthetic")).status, "awaiting_review");
    const id = randomUUID();
    assert.equal((await service.accept("synthetic", artifactSha256, id)).status, "accepted");
    assert.equal((await service.accept("synthetic", artifactSha256, id)).status, "accepted");
    const reloaded = await LocalReviewService.open(config);
    assert.equal((await reloaded.snapshot("synthetic")).status, "accepted");
    assert.equal((await reloaded.revoke("synthetic", artifactSha256, randomUUID(),
      "Synthetic withdrawal")).status, "revoked");
  });
});

test("a current-task human correction holds new acceptance but future and unspecified feedback do not", async () => {
  await fixture(async ({ service, artifactSha256, config }) => {
    for (const scope of ["future_preference", "unspecified"] as const) {
      await service.feedback("synthetic", { artifactSha256, requestId: randomUUID(), text: "A later preference", kind: "correction", scope });
      assert.equal((await service.snapshot("synthetic")).canAccept, true);
    }
    const input = { artifactSha256, requestId: randomUUID(), text: "Correct the current explanation", kind: "correction" as const, scope: "current_task" as const };
    const view = await service.feedback("synthetic", input);
    assert.equal(view.qualityIssue, true); assert.equal(view.artifactChanged, false); assert.equal(view.canAccept, false);
    assert.equal(view.feedback.at(-1)!.authenticated, true);
    const projection = await service.snapshot("synthetic", { includeRelations: false, includeFeedback: false });
    assert.equal(projection.qualityIssue, true); assert.deepEqual(projection.feedback, []);
    await assert.rejects(service.accept("synthetic", artifactSha256, randomUUID()), /訂正指摘/);
    const reopened = await LocalReviewService.open(config);
    assert.equal((await reopened.snapshot("synthetic")).qualityIssue, true);
  });
});

test("new correction holds preserve both older signed acceptance and acceptance recorded before feedback", async () => {
  for (const correctionFirst of [true, false]) await fixture(async ({ service, artifactSha256, config, ledger, dir, evidence }) => {
    const input = { artifactSha256, requestId: randomUUID(), text: "Current version needs correction", kind: "correction" as const, scope: "current_task" as const };
    const acceptanceId = randomUUID();
    if (correctionFirst) {
      await service.feedback("synthetic", input);
      // Emulate a signed decision created by the older release, which allowed
      // human correction -> acceptance. A new reader must retain that history.
      const proofs = await HumanReviewProofStore.open(join(dir, "human-review"));
      const receipt = await proofs.create({ id: acceptanceId, action: "accept", caseId: "synthetic", runId: "synthetic-run",
        artifactSha256, verificationRef: evidence, data: { evidenceSha256: sha(await readFile(evidence, "utf8")) } });
      await new FileReviewChain(ledger, async () => true).append({ key: `http-review:${receipt.id}:accept`, at: receipt.at,
        action: { type: "accept", artifactSha256, approvalRef: `user:http-review:${receipt.id}` } });
    } else {
      await service.accept("synthetic", artifactSha256, acceptanceId);
      await service.feedback("synthetic", input);
    }
    const reopened = await LocalReviewService.open(config), view = await reopened.snapshot("synthetic");
    assert.equal(view.status, "accepted"); assert.equal(view.qualityIssue, true); assert.equal(view.canAccept, false);
    assert.equal((await reopened.readState("synthetic")).acceptance!.approvalRef, `user:http-review:${acceptanceId}`);
    assert.equal((await reopened.revoke("synthetic", artifactSha256, randomUUID(), "Preserve the decision history")).status, "revoked");
  });
});

test("feedback notification remains inside its source gate and a failed listener never loses the signed comment", async () => {
  await fixture(async ({ service, artifactSha256, config }) => {
    const other = await LocalReviewService.open(config);
    let entered!: () => void, release!: () => void;
    const ready = new Promise<void>(resolve => { entered = resolve; }), hold = new Promise<void>(resolve => { release = resolve; });
    service.subscribeResultChanges(async () => { entered(); await hold; throw Error("notification fixture failure"); });
    const requestId = randomUUID(), work = service.feedback("synthetic", { artifactSha256, requestId,
      text: "Keep the persisted feedback", kind: "correction", scope: "current_task" });
    await ready;
    try { await assert.rejects(other.accept("synthetic", artifactSha256, randomUUID()), ReviewDecisionBusyError); }
    finally { release(); }
    const view = await work;
    assert.ok(view.resultNotificationError); assert.equal(view.feedback[0].id, `http-feedback:${requestId}`);
    assert.equal((await other.snapshot("synthetic")).feedback[0].authenticated, true);
    await assert.rejects(other.accept("synthetic", artifactSha256, randomUUID()), /訂正指摘/);
  });
});

test("feedback pages bind decisions and never treat forged user or unavailable local notes as authenticated text", async () => {
  await fixture(async ({ service, artifactSha256, ledger, dir }) => {
    const input = { artifactSha256, requestId: randomUUID(), text: "Signed human preference", kind: "praise" as const, scope: "future_preference" as const };
    await service.feedback("synthetic", input);
    const initial = await service.feedbackPage("synthetic");
    await service.accept("synthetic", artifactSha256, randomUUID());
    await assert.rejects(service.feedbackPage("synthetic", 0, initial.feedbackSha256), /changed/);
    const outside = join(dir, "private-note.txt"); await writeFile(outside, "Private fixture note");
    const chain = new FileReviewChain(ledger, async () => true);
    for (const [id, source, textRef] of [
      ["forged-user", "user", `user:http-review:${randomUUID()}`],
      ["outside-agent", "agent", `local-agent:${outside}#sha256=${sha("Private fixture note")}`],
    ] as const) await chain.append({ key: id, at: new Date().toISOString(), action: { type: "feedback", feedback: {
      id, source, textRef, kind: "correction", scope: "current_task", targetSha256: artifactSha256 } } });
    const first = await service.feedbackPage("synthetic");
    for (let offset = 1; offset < first.total; offset++) {
      const page = await service.feedbackPage("synthetic", offset, first.feedbackSha256);
      assert.equal(page.feedback[0].authenticated, false); assert.equal(page.feedback[0].text, null);
      assert.equal(JSON.stringify(page).includes(outside), false);
    }
    assert.equal((await service.snapshot("synthetic")).qualityIssue, true);
  });
});

test("missing or replaced feedback receipts cannot rewrite an existing comment under the same ID", async () => {
  await fixture(async ({ service, artifactSha256, dir }) => {
    const requestId = randomUUID(), input = { artifactSha256, requestId, text: "Original immutable comment", kind: "praise" as const, scope: "current_task" as const };
    await service.feedback("synthetic", input);
    const path = join(dir, "human-review", `${requestId}.json`), original = await readFile(path);
    await unlink(path);
    await assert.rejects(service.feedback("synthetic", { ...input, text: "Rewritten later" }), /署名記録/);
    await assert.rejects(access(path));
    assert.equal((await service.feedbackPage("synthetic")).feedback[0].authenticated, false);
    const proofs = await HumanReviewProofStore.open(join(dir, "human-review"));
    await new Promise(resolve => setTimeout(resolve, 2));
    await proofs.create({ id: requestId, action: "feedback", caseId: "synthetic", runId: "synthetic-run",
      artifactSha256, verificationRef: null, data: { text: "Rewritten later", kind: "praise", scope: "current_task" } });
    const changed = await service.feedbackPage("synthetic");
    assert.equal(changed.feedback[0].authenticated, false); assert.equal(changed.feedback[0].text, null);
    await assert.rejects(service.feedback("synthetic", { ...input, text: "Rewritten later" }), /署名記録/);
    await writeFile(path, original);
    assert.equal((await service.feedback("synthetic", input)).feedback[0].text, input.text);
    assert.equal((await service.feedbackPage("synthetic")).feedback[0].authenticated, true);
  });
});

for (const kind of ["praise", "correction"] as const) test(`feedback ${kind} limit rejects a new receipt before persistence and permits an exact replay`, async () => {
  await fixture(async ({ service, artifactSha256, ledger, dir }) => {
    const limit = kind === "correction" ? MAX_ARTIFACT_CORRECTIONS : MAX_REVIEW_FEEDBACK;
    const chain = new FileReviewChain(ledger);
    for (let index = 0; index < limit - 1; index++) await chain.append({ key: `historical-${index}`, at: new Date().toISOString(), action: {
      type: "feedback", feedback: { id: `historical-${index}`, source: "user", textRef: `user:http-review:${randomUUID()}`,
        kind, scope: "current_task", targetSha256: artifactSha256 } } });
    const input = { artifactSha256, requestId: randomUUID(), text: "The final bounded comment", kind, scope: "current_task" as const };
    const pendingId = randomUUID(), proofs = await HumanReviewProofStore.open(join(dir, "human-review"));
    await proofs.create({ id: pendingId, action: "feedback", caseId: "synthetic", runId: "synthetic-run",
      artifactSha256, verificationRef: null, data: { text: "Persisted before a crash", kind, scope: "current_task" } });
    await service.feedback("synthetic", input);
    assert.equal((await service.feedback("synthetic", input)).feedback.length, limit);
    const rejectedId = randomUUID();
    await assert.rejects(service.feedback("synthetic", { ...input, requestId: rejectedId }), /達しています/);
    await assert.rejects(access(join(dir, "human-review", `${rejectedId}.json`)));
    assert.equal((await service.readState("synthetic")).feedback.length, limit);
    await assert.rejects(service.feedback("synthetic", { ...input, requestId: pendingId }), /reused/);
    const recovered = await service.feedback("synthetic", { ...input, requestId: pendingId, text: "Persisted before a crash" });
    assert.equal(recovered.feedback.length, limit + 1);
    assert.equal(recovered.feedback.at(-1)!.authenticated, true);
    await assert.rejects(service.feedback("synthetic", { ...input, requestId: rejectedId }), /達しています/);
  });
});

test("notification claim and concurrent acceptance use the same stable source lock across service instances",async()=>{
  await fixture(async({service,artifactSha256,config,dir})=>{
    const other=await LocalReviewService.open(config),store=await TaskResultStore.open(join(dir,"results"));
    await store.publish({id:sha("notice"),sourceSha256:sha("source"),configSha256:sha("config"),createdAt:new Date().toISOString(),
      runId:"synthetic-run",title:"Synthetic notice",project:"Synthetic",taskId:"TASK",version:1,status:"awaiting_review",
      verificationOutcome:"passed",acceptedBy:null,reviewId:"synthetic",reason:null,
      origin:{kind:"master",masterId:"master",threadId:"thread",turnId:"origin",callId:"call"}});
    let checks=0,acceptance:Promise<unknown>|undefined;
    const context=(await store.prepareContext("master","thread","input",async()=>{
      const current=(await service.snapshot("synthetic")).status==="awaiting_review";
      if(++checks===2)queueMicrotask(()=>{acceptance=other.accept("synthetic",artifactSha256,randomUUID())});
      return current;
    },operation=>service.withResultSource(operation)))!;
    await context.dispatching();
    assert.equal((await store.list())[0].delivery.state,"dispatching");
    await acceptance;assert.equal((await other.snapshot("synthetic")).status,"accepted");
    // The claimed input is immutable; a subsequent decision is a separate result.
    assert.equal((await store.list())[0].acceptedBy,null);
    await context.unknown();assert.equal(await store.prepareContext("master","thread","repeat",async()=>true),null);
  });
});

test("result source owner evidence is durable and an orphaned lock fails closed without deletion",async()=>{
  await fixture(async({service,artifactSha256,dir})=>{
    const path=join(dir,"human-review","result-source.lock");
    await service.withResultSource(async()=>{
      const owner=JSON.parse(await readFile(path,"utf8"));
      assert.equal(owner.schema,"negi-result-source-owner/1");assert.equal(owner.pid,process.pid);
      assert.equal(Number.isFinite(Date.parse(owner.acquiredAt)),true);
      await service.withResultSource(async()=>assert.equal(JSON.parse(await readFile(path,"utf8")).id,owner.id));
    });
    const orphan=JSON.stringify({schema:"negi-result-source-owner/1",pid:0,id:randomUUID(),acquiredAt:new Date().toISOString()})+"\n";
    await writeFile(path,orphan,{flag:"wx"});
    try{
      await assert.rejects(service.accept("synthetic",artifactSha256,randomUUID()),ReviewDecisionBusyError);
      assert.equal(await readFile(path,"utf8"),orphan);assert.equal((await service.snapshot("synthetic")).status,"awaiting_review");
    }finally{await unlink(path)} // This fixture owns the synthetic orphan file.
    assert.equal((await service.accept("synthetic",artifactSha256,randomUUID())).status,"accepted");
  });
});

test("long accepted-baseline work preserves its case while leaving the shared result source available",async()=>{
  await fixture(async({service,config,artifactSha256})=>{
    await service.accept("synthetic",artifactSha256,randomUUID());
    const other=await LocalReviewService.open(config);
    let release!:()=>void,entered!:()=>void;
    const ready=new Promise<void>(resolve=>{entered=resolve}),held=new Promise<void>(resolve=>{release=resolve});
    const work=service.withCurrentAcceptance("synthetic",artifactSha256,async()=>{entered();await held;return "saved"});
    await ready;
    try{
      assert.equal(await other.withResultSource(async()=>"available"),"available");
      await assert.rejects(other.revoke("synthetic",artifactSha256,randomUUID(),"Concurrent withdrawal"),ReviewDecisionBusyError);
      assert.equal((await other.snapshot("synthetic")).status,"accepted");
    }finally{release();await work}
    assert.equal((await other.revoke("synthetic",artifactSha256,randomUUID(),"After completion")).status,"revoked");
  });
});

for(const action of ["accept","feedback"] as const)
test(`slow Knowledge ${action} details run after releasing result locks and preserve normalized receipts`,async()=>{
  await fixture(async({service,config,artifactSha256})=>{
    const other=await LocalReviewService.open(config),requestId=randomUUID().toUpperCase();
    let release!:()=>void,entered!:()=>void,captured:string|null=null;
    const ready=new Promise<void>(r=>{entered=r}),hold=new Promise<void>(r=>{release=r});
    service.connectKnowledge({links:async()=>{if(action==="accept"){entered();await hold}return{candidates:[],error:null}},
      capture:async(view,id)=>{captured=id;assert.equal(id,`http-feedback:${requestId.toLowerCase()}`);
        assert.equal(view.feedback.some(f=>f.id===id),true);entered();await hold}});
    const work=action==="accept"?service.accept("synthetic",artifactSha256,requestId):service.feedback("synthetic",{
      artifactSha256,requestId,text:"Preserve uppercase request identity",kind:"praise",scope:"current_task"});
    await ready;
    try{
      assert.equal(await other.withResultSource(async()=>"available"),"available");
      const view=await service.snapshot("synthetic",{includeRelations:false});
      assert.equal(view.status,action==="accept"?"accepted":"awaiting_review");
    }finally{release();await work}
    if(action==="feedback")assert.equal(captured,`http-feedback:${requestId.toLowerCase()}`);
  });
});

test("concurrent services preserve acceptance and revocation notices before releasing each decision's source gate",async()=>{
  await fixture(async({service,config,artifactSha256,dir})=>{
    const other=await LocalReviewService.open(config),store=await TaskResultStore.open(join(dir,"results"));
    const notice={id:sha("notice"),sourceSha256:sha("initial"),configSha256:sha("config"),createdAt:new Date().toISOString(),
      runId:"synthetic-run",title:"Synthetic notice",project:"Synthetic",taskId:"TASK",version:1,status:"awaiting_review",
      verificationOutcome:"passed",acceptedBy:null,reviewId:"synthetic",reason:null,origin:{kind:"browser" as const}};
    await store.publish(notice,{resultRevision:0,artifactSha256});
    let entered!:()=>void,release!:()=>void;
    const ready=new Promise<void>(r=>{entered=r}),hold=new Promise<void>(r=>{release=r});
    const publish=async(reader:LocalReviewService)=>{
      const state=await reader.readState("synthetic");
      if(state.acceptance&&!state.revoked){entered();await hold}
      await store.publish({...notice,sourceSha256:sha(JSON.stringify(state)),status:state.revoked?"review_revoked":"accepted",
        acceptedBy:state.revoked?null:state.acceptance!.approvalRef},{resultRevision:0,artifactSha256});
    };
    service.subscribeResultChanges(()=>publish(service));other.subscribeResultChanges(()=>publish(other));
    const accepted=service.accept("synthetic",artifactSha256,randomUUID());await ready;
    const revoked=other.revoke("synthetic",artifactSha256,randomUUID(),"Concurrent withdrawal");release();
    await Promise.all([accepted,revoked]);
    assert.deepEqual((await store.list()).map(n=>n.update?.kind),["initial","accepted","revoked"]);
    assert.equal((await store.list())[1].acceptedBy!==null,true);assert.equal((await store.list())[2].acceptedBy,null);
  });
});

test("a changed artifact or verification evidence blocks acceptance and preserves the displayed version", async () => {
  await fixture(async ({ service, artifactSha256, artifact, evidence }) => {
    await writeFile(artifact, "# Changed after review\n");
    const view = await service.snapshot("synthetic");
    assert.equal(view.canAccept, false);
    assert.match(view.content, /Local test artifact/);
    assert.ok(view.integrityError);
    await assert.rejects(service.accept("synthetic", artifactSha256, randomUUID()), /更新/);
    await writeFile(artifact, view.content);
    await writeFile(evidence, '{"modified":true}\n');
    assert.equal((await service.snapshot("synthetic")).canAccept, false);
  });
});

test("acceptance cannot be invented by editing the review ledger or its signed receipt", async () => {
  await fixture(async ({ service, artifactSha256, dir }) => {
    const id = randomUUID();
    await service.accept("synthetic", artifactSha256, id);
    const path = join(dir, "human-review", `${id}.json`);
    const data = JSON.parse(await readFile(path, "utf8"));
    data.receipt.runId = "forged-run";
    await writeFile(path, JSON.stringify(data) + "\n");
    await assert.rejects(service.snapshot("synthetic"), /signature/);
  });
  await fixture(async ({ service, artifactSha256, ledger }) => {
    const id = randomUUID();
    await appendFile(ledger, JSON.stringify({ key: `http-review:${id}:accept`,
      at: new Date().toISOString(), action: { type: "accept", artifactSha256,
        approvalRef: `user:http-review:${id}` } }) + "\n");
    await assert.rejects(service.snapshot("synthetic"), /trusted approval rejected/);
  });
});

test("review signing storage is rejected inside a model writable checkout before creating a key", async () => {
  await fixture(async ({ config, dir }) => {
    const storageRoot = join(dir, "checkout", "human-review");
    await assert.rejects(LocalReviewService.open({ ...(config as object), storageRoot }), /outside/);
    await assert.rejects(access(join(storageRoot, "server-signing-key")));
  });
});

test("review HTTP requires a browser cookie and same-origin mutation even on loopback", async () => {
  await fixture(async ({ service, artifactSha256 }) => {
    const token = "synthetic-review-login";
    const handler = createReviewHttp(service, { token });
    const server = createServer(async (req, res) => {
      if (!await handler(req, res, new URL(req.url ?? "/", "http://localhost"))) {
        res.writeHead(404); res.end();
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const url = `http://127.0.0.1:${address.port}`;
    const cookie = { Cookie: `ebi_auth=${token}` };
    try {
      assert.equal((await fetch(`${url}/api/reviews`)).status, 401);
      assert.equal((await fetch(`${url}/api/reviews?summary=1`)).status, 401);
      assert.equal((await fetch(`${url}/api/reviews`, { headers: { Authorization: `Bearer ${token}` } })).status, 401);
      assert.equal((await fetch(`${url}/reviews`, { redirect: "manual" })).headers.get("location"), "/login?returnTo=/reviews");
      assert.equal((await fetch(`${url}/reviews`, { headers: cookie })).status, 200);
      const summary = await (await fetch(`${url}/api/reviews?summary=1`, { headers: cookie })).json();
      assert.equal(summary[0].status, "awaiting_review"); assert.equal(summary[0].canAccept, true);
      assert.equal(summary[0].content, undefined); assert.equal(summary[0].artifactSha256, undefined);
      const input = { artifactSha256, requestId: randomUUID() };
      for (const origin of [null, "https://outside.example"]) {
        const headers = { ...cookie, "Content-Type": "application/json", ...(origin ? { Origin: origin } : {}) };
        assert.equal((await fetch(`${url}/api/reviews/synthetic/accept`, { method: "POST",
          headers, body: JSON.stringify(input) })).status, 403);
      }
      const result = await fetch(`${url}/api/reviews/synthetic/accept`, { method: "POST",
        headers: { ...cookie, "Content-Type": "application/json", Origin: url }, body: JSON.stringify(input) });
      assert.equal(result.status, 200);
      assert.equal((await result.json()).status, "accepted");
      const acceptedSummary = await (await fetch(`${url}/api/reviews?summary=1`, { headers: cookie })).json();
      assert.equal(acceptedSummary[0].status, "accepted"); assert.equal(acceptedSummary[0].canAccept, false);
    } finally { await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
  });
});

test("model process environment omits browser login and review configuration", () => {
  assert.deepEqual(appServerChildEnv({ PATH: "synthetic", EBI_AUTH_TOKEN: "do-not-inherit",
    NEGI_REVIEW_CONFIG: "private-config", NEGI_POLICY_CONFIG: "private-policy", negi_policy_config: "case-variant", NeGi_PoLiCy_SiGnInG_SeCrEt: "private-key", OPENAI_API_KEY: "caller-owned" }),
  { PATH: "synthetic", OPENAI_API_KEY: "caller-owned" });
});

test("a targeted agent correction is visible, stays separate from human feedback, and holds acceptance after reload", async () => {
  await fixture(async ({ service, artifactSha256, config, ledger, dir }) => {
    const note = join(dir, "checkout", "docs", "agent-note.md"), text = "Synthetic factual correction.\n";
    await writeFile(note, text);
    const chain = new FileReviewChain(ledger);
    await chain.append({ key: "agent-correction", at: new Date().toISOString(), action: { type: "feedback", feedback: {
      id: "agent-correction", source: "agent", kind: "correction", scope: "current_task", targetSha256: artifactSha256,
      textRef: `local-agent:${note}#sha256=${sha(text)}` } } });
    let view = await service.snapshot("synthetic");
    assert.equal(view.qualityIssue, true); assert.equal(view.canAccept, false);
    assert.match(view.integrityError!, /原文と機械検証は保存/);
    assert.equal(view.feedback[0].source, "agent"); assert.equal(view.feedback[0].authenticated, false);
    assert.equal(view.feedback[0].text, text);
    await assert.rejects(service.accept("synthetic", artifactSha256, randomUUID()), /訂正指摘/);
    const outside = join(dir, "unrelated-private-note.txt"); await writeFile(outside, "synthetic-private-marker");
    await chain.append({ key: "outside-note", at: new Date().toISOString(), action: { type: "feedback", feedback: {
      id: "outside-note", source: "agent", kind: "praise", scope: "current_task", targetSha256: artifactSha256,
      textRef: `local-agent:${outside}#sha256=${sha("synthetic-private-marker")}` } } });
    const reloaded = await LocalReviewService.open(config); view = await reloaded.snapshot("synthetic");
    assert.equal(view.canAccept, false); assert.equal(view.feedback[1].text, null);
  });
});

test("a corrected and reverified new artifact is not held by an agent correction targeting the old version", async () => {
  await fixture(async ({ artifactSha256, config, ledger, dir, evidence }) => {
    const chain = new FileReviewChain(ledger), revised = join(dir, "checkout", "docs", "revised.md");
    const text = "# Synthetic corrected result\n"; await writeFile(revised, text);
    await chain.append({ key: "correction", at: new Date().toISOString(), action: { type: "feedback", feedback: {
      id: "correction", source: "agent", kind: "correction", scope: "current_task", targetSha256: artifactSha256,
      textRef: "synthetic:correction" } } });
    await chain.append({ key: "revise", at: new Date().toISOString(), action: { type: "revise", fromSha256: artifactSha256,
      artifact: { ref: revised, sha256: sha(text), objectiveId: "synthetic-objective" }, feedbackIds: ["correction"], sameObjective: true } });
    await chain.append({ key: "reverify", at: new Date().toISOString(), action: { type: "verify", artifactSha256: sha(text), evidenceRef: evidence, outcome: "passed" } });
    const next = structuredClone(config) as { cases: Array<{ verifiedArtifactSha256: string }> };
    next.cases[0].verifiedArtifactSha256 = sha(text);
    const reloaded = await LocalReviewService.open(next);
    const view = await reloaded.snapshot("synthetic");
    assert.equal(view.qualityIssue, false); assert.equal(view.canAccept, true); assert.equal(view.previousSha256, artifactSha256);
  });
});
