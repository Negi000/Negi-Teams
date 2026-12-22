import assert from "node:assert/strict";
import { test } from "node:test";
import { CodexAppServerBrain, ModelCatalogMismatch } from "../src/server/master/codexAppServerBrain.ts";
import type { MasterBrainStartOptions, MasterEvent } from "../src/server/master/brain.ts";
import { MasterSession, type MasterSessionHandlers,
  type MasterUsageSnapshot } from "../src/server/master/session.ts";
import type { MasterChatEnvelope } from "../src/shared/protocol.ts";
import { ChatTranscript } from "../src/client/chatModel.ts";
import type { RegisteredTaskTools } from "../src/server/orchestration/taskDispatchTools.ts";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileScheduler } from "../src/server/orchestration/scheduler.ts";
import { guardMasterAdmission, scheduledMasterTurns, MasterInputNotSentError, type MasterTurnAdmission } from
  "../src/server/orchestration/masterTurnAdmission.ts";
import { MasterConversationAuthority, MasterConversationHeldError } from "../src/server/orchestration/masterConversations.ts";
import { MasterConversationInventory } from "../src/server/orchestration/masterConversationInventory.ts";
import { RuntimeJournalInventory } from "../src/server/orchestration/runtimeJournalInventory.ts";
import { TaskResultStore } from "../src/server/orchestration/taskResults.ts";
import { createHash, randomUUID } from "node:crypto";
import { startConfirmedSetupMaster } from "../src/server/orchestration/projectSetupStartup.ts";
import { RuntimeModelGenerations, type ModelGenerationTurnScope } from "../src/server/orchestration/runtimeModelGenerations.ts";
import { withConfigurationAdmission } from "../src/server/orchestration/configurationAdmission.ts";
import { emptyModelRegistry, savedSetupCodexCatalog } from "../src/server/orchestration/modelRegistry.ts";
import { selectProjectModel } from "../src/server/orchestration/projectModelSettings.ts";
import { configurationRevision } from "../src/server/orchestration/savedProjectConfigurationEvidence.ts";
import type { ProjectConfiguration } from "../src/server/orchestration/projectConfiguration.ts";

// Only Node speaks this synthetic protocol. No Codex binary or model is used.
const fixture = String.raw`
const fail = process.argv[1] === "fail";
const hold = process.argv[1] === "hold";
const safety = process.argv[1] === "safety" || process.argv[1] === "safety-invalid";
const hooks = process.argv[1] === "hooks" || process.argv[1] === "hooks-invalid";
let data = "";
function send(value) { process.stdout.write(JSON.stringify(value) + "\n"); }
process.stdin.on("data", (chunk) => {
  data += chunk.toString("utf8");
  let end;
  while ((end = data.indexOf("\n")) >= 0) {
    const message = JSON.parse(data.slice(0, end));
    data = data.slice(end + 1);
    if (message.method === "turn/start" && process.argv[2]) require("node:fs").appendFileSync(process.argv[2], JSON.stringify(message) + "\n");
    if (message.id === undefined) continue;
    let result;
    if (message.method === "initialize") result = { userAgent: "synthetic-brain-fixture" };
    else if (message.method === "model/list") result = { data: [{ model: "synthetic-astra",
      supportedReasoningEfforts: [{ reasoningEffort: "medium" }],
      inputModalities: ["text"] }], nextCursor: null };
    else if (message.method === "thread/start") result = {
      thread: { id: "synthetic-thread" }, model: "synthetic-astra", modelProvider: "fixture" };
    else if (message.method === "turn/start") result = { turn: { id: "synthetic-turn" } };
    else result = {};
    if (message.method === "turn/start" && safety) {
      send({ jsonrpc: "2.0", method: "model/verification", params: { threadId: "synthetic-thread", turnId: "synthetic-turn",
        verifications: [process.argv[1] === "safety-invalid" ? "unknown-verification" : "trustedAccessForCyber"] } });
      send({ jsonrpc: "2.0", method: "model/safetyBuffering/updated", params: { threadId: "synthetic-thread", turnId: "synthetic-turn",
        model: "synthetic-astra", useCases: ["owned fixture"], reasons: ["policy-check"], showBufferingUi: true, fasterModel: "synthetic-faster" } });
    }
    if (message.method === "turn/start" && hooks) {
      const run = { id: 'sessionStart:0:E:/private-hook-path', eventName: 'sessionStart', handlerType: 'command', executionMode: 'sync', scope: 'thread',
        sourcePath: 'E:/private-hook-path', source: 'project', displayOrder: 0, status: 'running', statusMessage: 'private-hook-output', startedAt: 100,
        completedAt: null, durationMs: null, entries: [] };
      send({jsonrpc:'2.0',method:'hook/started',params:{threadId:'synthetic-thread',turnId:'synthetic-turn',run}});
      send({jsonrpc:'2.0',method:'hook/completed',params:{threadId:'synthetic-thread',turnId:'synthetic-turn',run:{...run,
        status:process.argv[1]==='hooks-invalid'?'invented':'failed',completedAt:101,durationMs:10,entries:[{kind:'context',text:'private-hook-output'}]}}});
    }
    send({ jsonrpc: "2.0", id: message.id, result });
    if (message.method === "turn/interrupt") send({ jsonrpc: "2.0", method: "turn/completed", params: {
      threadId: "synthetic-thread", turn: { id: "synthetic-turn", status: "interrupted" } } });
    if (message.method === "turn/start") {
      if (fail) { setTimeout(() => process.exit(9), 5); continue; }
      send({ jsonrpc: "2.0", method: "turn/started", params: {
        threadId: "synthetic-thread", turn: { id: "synthetic-turn", status: "inProgress" } } });
      send({ jsonrpc: "2.0", method: "item/agentMessage/delta", params: {
        threadId: "synthetic-thread", turnId: "synthetic-turn", itemId: "message-1", delta: "draft" } });
      send({ jsonrpc: "2.0", method: "thread/tokenUsage/updated", params: {
        threadId: "synthetic-thread", turnId: "synthetic-turn",
        tokenUsage: { last: { inputTokens: 12, outputTokens: 3, cachedInputTokens: 4,
          cacheWriteInputTokens: 0 }, modelContextWindow: 120 } } });
      if (hold) continue;
      send({ jsonrpc: "2.0", method: "item/completed", params: {
        threadId: "synthetic-thread", turnId: "synthetic-turn",
        item: { type: "agentMessage", phase: "final_answer", text: "final plan" } } });
      send({ jsonrpc: "2.0", method: "turn/completed", params: {
        threadId: "synthetic-thread", turn: { id: "synthetic-turn", status: "completed" } } });
    }
  }
});
`;

const notice = { id: "a".repeat(64), createdAt: "2026-10-01T00:00:00Z", runId: "result-run",
  title: "Completed delegated task", project: "synthetic", taskId: "TASK", version: 1,
  configSha256: "b".repeat(64), sourceSha256: "c".repeat(64), status: "ready_for_review",
  verificationOutcome: "passed", acceptedBy: null, reviewId: null, reason: null,
  origin: { kind: "master" as const, masterId: "master", threadId: "synthetic-thread", turnId: "delegation", callId: "call" } };

test("startup catalog observer receives copied metadata without a turn, and observer failure cannot abandon the thread",async()=>{
  await scheduledBrainFixture(async({root,options,admission})=>{
    const wire=join(root,"catalog-wire.jsonl");let observed=0;
    const brain=new CodexAppServerBrain({executable:process.execPath,args:["-e",fixture,"ok",wire],effort:"medium",turnTimeoutMs:5000,admission,
      onModelCatalog:catalog=>{observed++;assert.equal(catalog[0].model,"synthetic-astra");catalog[0].efforts.length=0;throw Error("display observer failed");}});
    try{
      await brain.start(options);assert.equal(observed,1);await assert.rejects(readFile(wire));
      await brain.send({text:"explicit user input"});await collectUntil(brain,"turnEnd");
      assert.equal((await readFile(wire,"utf8")).trim().split("\n").length,1);
    }finally{await brain.stop()}
  });
});

const accountMetadataFixture=String.raw`
let data="",reads=0,thread=null;
const fs=require("node:fs");
process.stdin.on("data",chunk=>{
  data+=chunk.toString("utf8");let end;
  while((end=data.indexOf("\n"))>=0){
    const message=JSON.parse(data.slice(0,end));data=data.slice(end+1);
    fs.appendFileSync(process.argv[2],JSON.stringify(message)+"\n");
    if(message.id===undefined)continue;let result={};
    if(message.method==="initialize")result={userAgent:"account-metadata-fixture"};
    else if(message.method==="account/read")result={account:{type:"chatgpt",email:"private@example.invalid"},requiresOpenaiAuth:true};
    else if(message.method==="account/rateLimits/read"){
      reads++;const changed=process.argv[1]==="changed-before"&&reads>=2||process.argv[1]==="changed-after"&&reads>=3;
      result={accountId:process.argv[1]==="missing"?null:changed?"private-account-b":"private-account-a"};
    }else if(message.method==="model/list")result={data:[{model:"synthetic-astra",supportedReasoningEfforts:[{reasoningEffort:"medium"}],inputModalities:["text"]}],nextCursor:null};
    else if(message.method==="thread/start"){
      const modelProvider=process.argv[1]==="foreign-provider"?"foreign":"openai";
      thread={id:"synthetic-thread",cwd:message.params.cwd,model:"synthetic-astra",modelProvider,reasoningEffort:"medium",ephemeral:false,status:{type:"idle"},turns:[]};
      result={thread,cwd:thread.cwd,model:thread.model,modelProvider,reasoningEffort:"medium",approvalPolicy:"on-request",approvalsReviewer:"user",sandbox:{type:"readOnly",networkAccess:false}};
    }else if(message.method==="thread/read")result={thread};
    else if(message.method==="thread/turns/list")result={data:[],nextCursor:null};
    process.stdout.write(JSON.stringify({jsonrpc:"2.0",id:message.id,result})+"\n");
  }
});`;

test("read-only catalog observation remains available when a required model disappears without admitting a thread",async()=>{
  await scheduledBrainFixture(async({root,options,admission})=>{
    await mkdir(root,{recursive:true});const wire=join(root,"unavailable-model-observation.jsonl");let read=0,admitted=0,completed=0;
    const brain=new CodexAppServerBrain({executable:process.execPath,args:["-e",accountMetadataFixture,"stable",wire],effort:"medium",turnTimeoutMs:5000,admission,
      subscriptionOnly:true,accountReference:async()=>"account-"+"a".repeat(64),requiredModels:[{model:"removed-worker",effort:"medium"}],
      onCatalogObservation:(models,account)=>{read++;assert.equal(account,"account-"+"a".repeat(64));assert.equal(models[0].model,"synthetic-astra");models.length=0;throw Error("read-only display observer failed")},
      admitModelCatalog:()=>{admitted++},onModelCatalog:()=>{completed++}});
    try{await assert.rejects(brain.start(options), (e: unknown) => e instanceof ModelCatalogMismatch && e.reason === "model");assert.equal(read,1);assert.equal(admitted,0);assert.equal(completed,0);
      const messages=(await readFile(wire,"utf8")).trim().split("\n").map(row=>JSON.parse(row));assert.equal(messages.some(q=>["thread/start","thread/resume","turn/start"].includes(q.method)),false);
    }finally{await brain.stop()}
  });
});
for (const reason of ["effort", "text"] as const) {
  test("catalog observation rejects unavailable " + reason + " before opening a thread", async () => {
    await scheduledBrainFixture(async ({ root, options, admission }) => {
      await mkdir(root, { recursive: true });
      const wire = join(root, "catalog-" + reason + ".jsonl");
      const script = reason === "text" ? accountMetadataFixture.replace('inputModalities:["text"]', 'inputModalities:["image"]') : accountMetadataFixture;
      const brain = new CodexAppServerBrain({ executable: process.execPath, args: ["-e", script, "stable", wire],
        effort: reason === "effort" ? "high" : "medium", turnTimeoutMs: 5000, admission });
      try {
        await assert.rejects(brain.start(options), (e: unknown) => e instanceof ModelCatalogMismatch && e.reason === reason);
        assert.doesNotMatch(await readFile(wire, "utf8"), /thread\/start|thread\/resume|turn\/start/);
      } finally { await brain.stop(); }
    });
  });
}
test("read-only catalog observation requires a stable account before publishing verified candidates",async()=>{
  await scheduledBrainFixture(async({root,options,admission})=>{
    await mkdir(root,{recursive:true});const wire=join(root,"changed-observation-account.jsonl");let observed=0;
    const brain=new CodexAppServerBrain({executable:process.execPath,args:["-e",accountMetadataFixture,"changed-before",wire],effort:"medium",turnTimeoutMs:5000,admission,
      subscriptionOnly:true,accountReference:async id=>"account-"+(id==="private-account-a"?"a":"b").repeat(64),onCatalogObservation:()=>{observed++}});
    try{await assert.rejects(brain.start(options),/account changed during catalog observation/);assert.equal(observed,0);
      const messages=(await readFile(wire,"utf8")).trim().split("\n").map(row=>JSON.parse(row));assert.equal(messages.some(q=>["thread/start","turn/start"].includes(q.method)),false);
    }finally{await brain.stop()}
  });
});

test("trusted startup catalog rejection stops before provider thread creation", async () => {
  await scheduledBrainFixture(async ({ root, options, admission }) => {
    await mkdir(root, { recursive: true });
    const wire = join(root, "catalog-authority-wire.jsonl"); let observed = 0;
    const brain = new CodexAppServerBrain({ executable: process.execPath, args: ["-e", accountMetadataFixture, "stable", wire],
      effort: "medium", turnTimeoutMs: 5000, admission, subscriptionOnly: true,
      accountReference: async () => "account-" + "a".repeat(64), onModelCatalog: () => { observed++; },
      admitModelCatalog: (catalog, accountRef) => {
        assert.equal(catalog[0].model, "synthetic-astra"); assert.equal(accountRef, "account-" + "a".repeat(64));
        throw Error("registered account/profile mismatch");
      } });
    try {
      await assert.rejects(brain.start(options), /registered account\/profile mismatch/);
      const messages = (await readFile(wire, "utf8")).trim().split("\n").map(line => JSON.parse(line));
      assert.equal(messages.some(q => ["thread/start", "thread/resume", "turn/start"].includes(q.method)), false);
      assert.equal(observed, 0);
    } finally { await brain.stop(); }
  });
});
test("startup binds catalog metadata to a stable private account reference without a model turn",async()=>{
  for(const mode of ["stable","missing"]){
    await scheduledBrainFixture(async({root,options,admission})=>{
      await mkdir(root,{recursive:true});
      const wire=join(root,"account-wire.jsonl"),expected="account-"+"a".repeat(64);let observed=0,hashed=0;
      const brain=new CodexAppServerBrain({executable:process.execPath,args:["-e",accountMetadataFixture,mode,wire],effort:"medium",turnTimeoutMs:5000,admission,
        subscriptionOnly:true,accountReference:async id=>{assert.equal(id,"private-account-a");hashed++;return expected},
        onModelCatalog:(catalog,accountRef)=>{assert.equal(catalog[0].model,"synthetic-astra");assert.equal(accountRef,mode==="stable"?expected:null);observed++}});
      try{
        await brain.start(options);assert.equal(observed,1);assert.equal(hashed,mode==="stable"?3:0);
        const messages=(await readFile(wire,"utf8")).trim().split("\n").map(row=>JSON.parse(row));
        assert.equal(messages.filter(m=>m.method==="thread/start").length,1);assert.equal(messages.some(m=>m.method==="turn/start"),false);
        assert.equal(JSON.stringify(messages).includes("private-account"),false);
      }finally{await brain.stop()}
    });
  }
});

test("account change around catalog or thread startup and foreign provider prevent verified readiness",async()=>{
  for(const mode of ["changed-before","changed-after","foreign-provider"]){
    await scheduledBrainFixture(async({root,options,admission})=>{
      await mkdir(root,{recursive:true});
      const wire=join(root,"changed-account-wire.jsonl");let observed=0;
      const brain=new CodexAppServerBrain({executable:process.execPath,args:["-e",accountMetadataFixture,mode,wire],effort:"medium",turnTimeoutMs:5000,admission,
        subscriptionOnly:true,accountReference:async id=>"account-"+(id==="private-account-a"?"a":"b").repeat(64),onModelCatalog:()=>{observed++}});
      try{
        await assert.rejects(brain.start(options),mode==="foreign-provider"?/OpenAI provider route/:/account changed/);assert.equal(observed,0);
        const messages=(await readFile(wire,"utf8")).trim().split("\n").map(row=>JSON.parse(row));
        assert.equal(messages.filter(m=>m.method==="thread/start").length,mode==="changed-before"?0:1);
        assert.equal(messages.some(m=>m.method==="turn/start"),false);
      }finally{await brain.stop()}
    });
  }
});

const resultReaderResidentFixture = String.raw`
const fs=require('node:fs');let data='';
const load=()=>fs.existsSync(process.argv[2])?JSON.parse(fs.readFileSync(process.argv[2],'utf8')):{next:0,threads:{}};
const save=s=>fs.writeFileSync(process.argv[2],JSON.stringify(s));
const reply=t=>({thread:t,cwd:t.cwd,model:t.model,modelProvider:t.modelProvider,reasoningEffort:t.reasoningEffort,
 approvalPolicy:'on-request',approvalsReviewer:'user',sandbox:{type:'readOnly',networkAccess:false}});
process.stdin.on('data',chunk=>{data+=chunk;let end;while((end=data.indexOf('\n'))>=0){
 const q=JSON.parse(data.slice(0,end));data=data.slice(end+1);fs.appendFileSync(process.argv[1],JSON.stringify(q)+'\n');
 if(q.id===undefined)continue;let result={},state=load();
 if(q.method==='initialize')result={userAgent:'result-reader-resident-fixture'};
 if(q.method==='model/list')result={data:[{model:'synthetic-astra',supportedReasoningEfforts:[{reasoningEffort:'medium'}],inputModalities:['text']}],nextCursor:null};
 if(q.method==='thread/start'){const t={id:'reader-thread-'+(++state.next),cwd:q.params.cwd,model:q.params.model,modelProvider:'openai',reasoningEffort:'medium',status:{type:'idle'},ephemeral:false,turns:[]};state.threads[t.id]=t;save(state);result=reply(t);}
 if(q.method==='thread/inject_items'){state.threads[q.params.threadId].bootstrap=q.params.items;save(state);}
 if(q.method==='thread/resume')result=reply(state.threads[q.params.threadId]);
 if(q.method==='thread/read')result={thread:state.threads[q.params.threadId]};
 if(q.method==='thread/turns/list')result={data:[],nextCursor:null};
 if(q.method==='turn/start')throw Error('This compatibility check must not start a turn');
 process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:q.id,result})+'\n');
}});
`;

test("result reader upgrade resumes exact saved tool settings and adopts new tools only on explicit conversation rotation", { timeout: 120_000 }, async () => {
  await scheduledBrainFixture(async ({ root, options, admission, scheduler }) => {
    await mkdir(root, { recursive: true });
    const wire = root + "-reader-resident-wire.jsonl", state = root + "-reader-resident-provider.json";
    const conversationRoot = root + "-conversations";
    const authority = new MasterConversationAuthority({ root: conversationRoot, turnRoot: root, masterId: "master", scheduler });
    const readTool = { type: "function" as const, name: "negi_read_task", description: "Read fixed Task",
      inputSchema: { type: "object", properties: {} } };
    const resultTool = { ...readTool, name: "negi_read_task_result", description: "Read fixed result" };
    const oldTools: RegisteredTaskTools = { definitions: [readTool], limits: { negi_read_task: { argumentBytes: 1000, resultBytes: 24_000 } },
      invoke: async () => { throw Error("No tool call expected"); } };
    const nextTools = { ...oldTools, definitions: [readTool, resultTool], limits: { ...oldTools.limits,
      negi_read_task_result: { argumentBytes: 1000, resultBytes: 24_000 } } };
    const create = (taskTools: RegisteredTaskTools) => new CodexAppServerBrain({ executable: process.execPath,
      args: ["-e", resultReaderResidentFixture, wire, state], effort: "medium", turnTimeoutMs: 5000,
      admission, conversations: authority, masterId: "master", taskTools });
    const first = create(oldTools);
    await first.start(options); const thread = first.sessionId()!, saved = (await authority.resident(options.cwd)).current!;
    await first.stop();
    const operation = join(conversationRoot, "masters", "master", saved.request.requestId);
    const records = await readdir(operation), before = await Promise.all(records.map(name => readFile(join(operation, name))));
    const resumed = create(nextTools); let rotatedThread = "";
    try {
      await resumed.start(options); assert.equal(resumed.sessionId(), thread);
      assert.deepEqual((await authority.resident(options.cwd)).current, saved);
      await resumed.newConversation({ requestId: randomUUID(), oldThreadId: thread });
      assert.notEqual(resumed.sessionId(), thread);
      rotatedThread = resumed.sessionId()!;
      assert.notEqual((await authority.resident(options.cwd)).current!.request.settingsSha256, saved.request.settingsSha256);
    } finally { await resumed.stop(); }
    assert.deepEqual(await readdir(operation), records);
    assert.deepEqual(await Promise.all(records.map(name => readFile(join(operation, name)))), before);
    const messages = (await readFile(wire, "utf8")).trim().split("\n").map(row => JSON.parse(row));
    const starts = messages.filter(row => row.method === "thread/start"); assert.equal(starts.length, 2);
    assert.deepEqual(starts[0].params.dynamicTools.map((tool: { name: string }) => tool.name), ["negi_read_task"]);
    assert.deepEqual(starts[1].params.dynamicTools.map((tool: { name: string }) => tool.name), ["negi_read_task", "negi_read_task_result"]);
    assert.equal(messages.filter(row => row.method === "thread/resume").length, 1);
    assert.equal(messages.some(row => row.method === "turn/start"), false);
    const restarted = create(nextTools);
    try { await restarted.start(options); assert.equal(restarted.sessionId(), rotatedThread); }
    finally { await restarted.stop(); }
  });
});

test("indexed resident validates account and provider before committing the completed conversation",async()=>{
  for(const mode of ["stable","changed-after","foreign-provider"]){
    await scheduledBrainFixture(async({root,options,scheduler})=>{
      const conversationRoot=root+"-conversations",wire=root+"-account-resident.jsonl";
      await mkdir(root,{recursive:true});
      const legacy=new MasterConversationAuthority({root:conversationRoot,turnRoot:root,masterId:"master",scheduler});
      await legacy.assertIdle(options.cwd);
      const inventory=new MasterConversationInventory({root:conversationRoot,masterId:"master"});await inventory.initialize();
      const runtime=new RuntimeJournalInventory({root:conversationRoot,turnRoot:root,schedulerPath:scheduler.path});
      const preview=await runtime.previewBaseline();
      await runtime.adoptBaseline({decisionId:randomUUID(),expectedProofSha256:preview.proofSha256});
      const authority=new MasterConversationAuthority({root:conversationRoot,turnRoot:root,masterId:"master",scheduler,stageStorage:"indexed",runtimeStorage:"indexed"});
      let observed=0;
      const brain=new CodexAppServerBrain({executable:process.execPath,args:["-e",accountMetadataFixture,mode,wire],effort:"medium",turnTimeoutMs:5000,
        conversations:authority,masterId:"master",subscriptionOnly:true,
        accountReference:async id=>"account-"+(id==="private-account-a"?"a":"b").repeat(64),onModelCatalog:()=>{observed++}});
      try{
        if(mode==="stable")await brain.start(options);else await assert.rejects(brain.start(options),MasterConversationHeldError);
        const operations=join(conversationRoot,"masters","master"),ids=(await readdir(operations)).filter(name=>/^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(name));assert.equal(ids.length,1);
        const status=await authority.status(ids[0]);assert.equal(status!.stage,mode==="stable"?"completed":"needs_reconciliation");
        assert.equal(status!.request.provider,"openai");assert.equal(observed,mode==="stable"?1:0);
        const stages=await readdir(join(operations,ids[0]));
        assert.equal(stages.some(name=>name.endsWith("-completed.json")),mode==="stable");
        if(mode!=="stable")await assert.rejects(authority.resident(options.cwd),MasterConversationHeldError);
        assert.equal((await readFile(wire,"utf8")).includes('"method":"turn/start"'),false);
      }finally{await brain.stop()}
    });
  }
});

test("next user turn sends V2 Task execution pins once and binds the same provider input to scheduler and terminal receipts", async () => {
  await scheduledBrainFixture(async ({ root, scheduler, options, admission }) => {
    const role = { providerId: "original-provider", model: "original-task-model", effort: "original-task-effort",
      profileId: "original-task-profile", profileVersion: 1, profileHash: "e".repeat(64) };
    const execution = { schema: "negi-task-result-execution/2" as const, bindingHash: "f".repeat(64),
      roles: { coordinator: role, implementer: role } };
    const results = await TaskResultStore.open(join(root, "results")); await results.publish({ ...notice, execution });
    const wire = join(root, "provider-input.jsonl"); let preparedText = "";
    const tools: RegisteredTaskTools = { definitions: [], invoke: async () => { throw Error("unexpected tool"); },
      prepareResultContext: async (thread, input) => {
        const context = await results.prepareContext("master", thread, input, async () => true);
        preparedText = context?.text ?? input; return context;
      } };
    const brain = new CodexAppServerBrain({ executable: process.execPath, args: ["-e", fixture, "ok", wire],
      effort: "medium", turnTimeoutMs: 5000, admission, taskTools: tools });
    try {
      await brain.start(options);
      assert.equal((await results.list())[0].delivery.state, "pending");
      await brain.send({ text: "Review my delegated result" });
      const events = await collectUntil(brain, "turnEnd");
      assert.equal(events.at(-1)?.kind, "turnEnd");
      const requests = (await readFile(wire, "utf8")).trim().split("\n").map(JSON.parse);
      assert.equal(requests.length, 1); assert.equal(requests[0].params.input[0].text, preparedText);
      assert.match(preparedText, /Completed delegated task/);
      assert.deepEqual(JSON.parse(preparedText.split("\n").at(-1)!)[0].execution, execution);
      const entry = (await scheduler.read()).state!.entries[0];
      assert.equal(entry.status, "verified");
      const intent = JSON.parse(await readFile(join(root, entry.work.id, "request.json"), "utf8"));
      assert.equal(intent.inputSha256, createHash("sha256").update(preparedText).digest("hex"));
      const result = (await results.list())[0]; assert.equal(result.delivery.state, "completed");
      assert.equal(result.delivery.turnId, "synthetic-turn"); assert.equal(result.acceptedBy, null);
      assert.equal(await (await TaskResultStore.open(results.root)).prepareContext("master", "synthetic-thread", "later", async () => true), null);
    } finally { await brain.stop(); }
  });
});

test("capacity rejection keeps result known unsent until a later authorized send", async () => {
  await scheduledBrainFixture(async ({ root, scheduler, options, admission }) => {
    const results = await TaskResultStore.open(join(root, "results")); await results.publish(notice);
    const held = await admission.reserve({ cwd: options.cwd, model: options.model!, effort: "medium", threadId: "held", text: "occupied" });
    const wire = join(root, "provider-input.jsonl");
    const tools: RegisteredTaskTools = { definitions: [], invoke: async () => { throw Error("unexpected tool"); },
      prepareResultContext: (thread, input) => results.prepareContext("master", thread, input, async () => true) };
    const brain = new CodexAppServerBrain({ executable: process.execPath, args: ["-e", fixture, "ok", wire],
      effort: "medium", turnTimeoutMs: 5000, admission, taskTools: tools });
    try {
      await brain.start(options);
      await assert.rejects(brain.send({ text: "read result" }), MasterInputNotSentError);
      assert.equal((await results.list())[0].delivery.state, "not_sent");
      await assert.rejects(readFile(wire), /ENOENT/);
      await held.cancelBeforeDispatch(); await brain.send({ text: "read result now" });
      await collectUntil(brain, "turnEnd");
      assert.equal((await results.list())[0].delivery.state, "completed");
      assert.equal((await readFile(wire, "utf8")).trim().split("\n").length, 1);
      assert.equal((await scheduler.read()).state!.entries.at(-1)?.status, "verified");
    } finally { await brain.stop(); }
  });
});

test("lost acknowledgement, provider loss and result persistence failure hold the claim and never replay the result", async () => {
  for (const fault of ["before_ack", "after_ack", "binding", "terminal"] as const) {
    await scheduledBrainFixture(async ({ root, scheduler, options, admission }) => {
      const results = await TaskResultStore.open(join(root, "results")); await results.publish(notice);
      const wire = join(root, "provider-input.jsonl");
      const tools: RegisteredTaskTools = { definitions: [], invoke: async () => { throw Error("unexpected tool"); },
        prepareResultContext: async (thread, input) => {
          const context = (await results.prepareContext("master", thread, input, async () => true))!;
          return { ...context,
            bind: async turn => { if (fault === "binding") throw Error("injected bind failure"); await context.bind(turn); },
            terminal: async observation => { if (fault === "terminal") throw Error("injected artifact failure"); await context.terminal(observation); } };
        } };
      const script = fault === "before_ack" ? fixture.replace('else if (message.method === "turn/start") result = { turn: { id: "synthetic-turn" } };',
        'else if (message.method === "turn/start") { process.exit(8); }') : fixture;
      const brain = new CodexAppServerBrain({ executable: process.execPath, args: ["-e", script, fault === "after_ack" ? "fail" : "ok", wire],
        effort: "medium", turnTimeoutMs: 5000, admission, taskTools: tools });
      try {
        await brain.start(options);
        if (fault === "before_ack" || fault === "binding") await assert.rejects(brain.send({ text: "read result" }));
        else await brain.send({ text: "read result" });
        const events = await collectUntil(brain, "exit"); await brain.stop();
        assert.equal(events.some(e => e.kind === "turnEnd"), false, fault);
        assert.equal((await scheduler.read()).state!.entries[0].status, "needs_reconciliation", fault);
        const restored = await TaskResultStore.open(results.root);
        assert.equal((await restored.list())[0].delivery.state, "unknown", fault);
        assert.equal(await restored.prepareContext("master", "synthetic-thread", "later", async () => true), null, fault);
        assert.equal((await readFile(wire, "utf8")).trim().split("\n").length, 1, fault);
      } finally { await brain.stop(); }
    });
  }
});

const start: MasterBrainStartOptions = {
  cwd: process.cwd(), model: "synthetic-astra", permissionMode: "plan",
  systemPrompt: "synthetic planning only", controlMcp: null, mcpConfigPath: null,
  resumeSessionId: null, extraArgs: [],
};

async function collectUntil(brain: CodexAppServerBrain, kind: MasterEvent["kind"]): Promise<MasterEvent[]> {
  const events: MasterEvent[] = [];
  for await (const event of brain.events()) {
    events.push(event);
    if (event.kind === kind) return events;
  }
  return events;
}

test("explicit synthetic App Server process maps a read-only turn into master events", async () => {
  const brain = new CodexAppServerBrain({ executable: process.execPath,
    args: ["-e", fixture, "ok"], effort: "medium", turnTimeoutMs: 1000 });
  try {
    await brain.start(start);
    assert.equal(brain.sessionId(), "synthetic-thread");
    assert.equal(brain.pid !== null, true);
    assert.deepEqual(await brain.send({ text: "plan" }), { acked: true });
    const events = await collectUntil(brain, "turnEnd");
    assert.equal(events[0]?.kind, "session");
    assert.equal(events.some((event) => event.kind === "text" && event.partial && event.text === "draft"), true);
    assert.equal(events.some((event) => event.kind === "text" && !event.partial && event.text === "final plan"), true);
    const ended = events.at(-1);
    assert.equal(ended?.kind, "turnEnd");
    if (ended?.kind === "turnEnd") {
      assert.equal(ended.ok, true);
      assert.equal(ended.costUsd, null);
      assert.equal(ended.usage?.input, 12);
      assert.equal(ended.usage?.cacheRead, 4);
      assert.equal(ended.usage?.contextUsedPct, 10);
    }
  } finally { await brain.stop(); }
});

test("synthetic process loss emits exit without treating the turn as complete", async () => {
  const brain = new CodexAppServerBrain({ executable: process.execPath,
    args: ["-e", fixture, "fail"], effort: "medium", turnTimeoutMs: 1000 });
  try {
    await brain.start(start);
    await brain.send({ text: "plan" });
    const events = await collectUntil(brain, "exit");
    assert.equal(events.some((event) => event.kind === "turnEnd"), false);
    assert.equal(events.some((event) => event.kind === "notice" && event.level === "error"), true);
    assert.equal(events.at(-1)?.kind, "exit");
  } finally { await brain.stop(); }
});

test("resume, write mode and image input stay unavailable in the read-only bridge", async () => {
  const brain = new CodexAppServerBrain({ executable: process.execPath,
    args: ["-e", fixture, "ok"], effort: "medium", turnTimeoutMs: 1000 });
  await assert.rejects(brain.start({ ...start, resumeSessionId: "old-thread" }), /does not support/);
  await assert.rejects(brain.start({ ...start, permissionMode: "auto" }), /does not support/);
  assert.equal(brain.pid, null);
  try {
    await brain.start(start);
    await assert.rejects(brain.send({ text: "plan", images: [{ mediaType: "image/png", base64: "AAAA" }] }),
      /image input is unsupported/);
  } finally { await brain.stop(); }
});

test("startup requirements validate worker model/effort before creating a provider thread",async()=>{
  const root=await mkdtemp(join(tmpdir(),"negi-startup-models-"));try{
    for(const role of [{model:"synthetic-sol-unavailable",effort:"medium"},{model:"synthetic-astra",effort:"high"}]){
      const wire=join(root,role.effort+".jsonl"),instrumented=fixture.replace("let result;","if(process.argv[2])require('node:fs').appendFileSync(process.argv[2],JSON.stringify(message)+'\\n');let result;");
      const brain=new CodexAppServerBrain({executable:process.execPath,args:["-e",instrumented,"ok",wire],effort:"medium",turnTimeoutMs:5000,requiredModels:[role]});
      try{await assert.rejects(brain.start(start),/unavailable/);const messages=(await readFile(wire,"utf8")).trim().split("\n").map(v=>JSON.parse(v));assert.ok(messages.some(m=>m.method==="model/list"));assert.ok(!messages.some(m=>["thread/start","turn/start"].includes(m.method)))}finally{await brain.stop()}
    }
    const valid=new CodexAppServerBrain({executable:process.execPath,args:["-e",fixture,"ok"],effort:"medium",turnTimeoutMs:5000,requiredModels:[{model:"synthetic-astra",effort:"medium"}]});
    try{await valid.start(start);assert.ok(valid.pid)}finally{await valid.stop()}
  }finally{await rm(root,{recursive:true,force:true})}
});

test("synthetic read-only brain feeds the existing MasterSession without a cost estimate", async () => {
  const events: MasterChatEnvelope[] = [];
  const usages: MasterUsageSnapshot[] = [];
  const handlers: MasterSessionHandlers = {
    onEvent: (_id, envelope) => { events.push(envelope); },
    onUsage: (_id, usage) => { usages.push(usage); },
    onState: () => {}, onNotice: () => {}, onRateLimits: () => {}, onRegistryChange: () => {},
  };
  const session = new MasterSession({ id: "synthetic-master", brainId: "codex",
    cwd: process.cwd(), model: "synthetic-astra", permissionMode: "plan",
    systemPrompt: "synthetic planning only",
    mcpConfigPath: null, extraArgs: [], logPath: null, handlers,
    createBrain: () => new CodexAppServerBrain({ executable: process.execPath,
      args: ["-e", fixture, "ok"], effort: "medium", turnTimeoutMs: 1000 }),
  });
  try {
    await session.start();
    assert.equal((await session.sendUserText("plan")).accepted, true);
    const deadline = Date.now() + 2000;
    while (!events.some((envelope) => envelope.event.kind === "turnEnd") && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.equal(events.some((envelope) => envelope.event.kind === "turnEnd"), true);
    assert.equal(session.state, "idle");
    assert.equal(usages.at(-1)?.tokens.input, 12);
    assert.equal(usages.at(-1)?.costUsd, null);
    const ended = events.findLast((envelope) => envelope.event.kind === "turnEnd")?.event;
    assert.equal(ended?.kind, "turnEnd");
    if (ended?.kind === "turnEnd") assert.equal(ended.totalCostUsd, null);
  } finally { await session.stop(); }
});

const nativeFixture = String.raw`
const api = process.argv[1] === "api";
let data = "";
function send(value) { process.stdout.write(JSON.stringify(value) + "\n"); }
function finish() {
  send({ jsonrpc: "2.0", method: "item/completed", params: { threadId: "synthetic-thread", turnId: "synthetic-turn",
    item: { type: "agentMessage", phase: "final_answer", text: "fixed Task inspected" } } });
  send({ jsonrpc: "2.0", method: "turn/completed", params: { threadId: "synthetic-thread",
    turn: { id: "synthetic-turn", status: "completed" } } });
}
process.stdin.on("data", chunk => {
  data += chunk.toString("utf8"); let end;
  while ((end = data.indexOf("\n")) >= 0) {
    const message = JSON.parse(data.slice(0,end)); data = data.slice(end+1);
    if (message.id === undefined) continue;
    if (!message.method) {
      if (message.id !== "native-rpc" || !message.result?.success || message.result.contentItems[0].text !== "fixed contract") process.exit(10);
      finish(); continue;
    }
    let result;
    if (message.method === "initialize") {
      if (!message.params.capabilities?.experimentalApi) process.exit(11);
      result = { userAgent: "native-fixture" };
    } else if (message.method === "account/read") result = { account: { type: api ? "apiKey" : "chatgpt" }, requiresOpenaiAuth: true };
    else if (message.method === "model/list") result = { data: [{ model: "synthetic-astra", supportedReasoningEfforts: [{ reasoningEffort:"medium" }], inputModalities:["text"] }], nextCursor:null };
    else if (message.method === "thread/start") {
      if (message.params.dynamicTools.length !== 1 || message.params.dynamicTools[0].name !== "negi_read_task" ||
        message.params.sandbox !== "read-only" || !message.params.baseInstructions.includes("固定契約")) process.exit(12);
      result = { thread: { id:"synthetic-thread" }, model:"synthetic-astra", modelProvider:"fixture" };
    } else if (message.method === "turn/start") result = { turn: { id:"synthetic-turn" } };
    else result = {};
    send({jsonrpc:"2.0", id:message.id, result});
    if (message.method === "turn/start") {
      send({jsonrpc:"2.0",method:"turn/started",params:{threadId:"synthetic-thread",turn:{id:"synthetic-turn",status:"inProgress"}}});
      send({jsonrpc:"2.0",id:"native-rpc",method:"item/tool/call",params:{threadId:"synthetic-thread",turnId:"synthetic-turn",callId:"native-call",namespace:null,tool:"negi_read_task",arguments:{run_id:"fixed"}}});
    }
  }
});
`;

// A provider may report completion while an already accepted host tool is still saving.
const earlyNativeCompletion = nativeFixture.replace("finish(); continue;", "continue;")
  .replace('let data = "";', 'let data = ""; let turnSequence = 0; let turnId;')
  .replaceAll('"synthetic-turn"', 'turnId')
  .replace('function finish() {', 'function finish() {\n  if (process.argv[2]) require("node:fs").appendFileSync(process.argv[2], "completed\\n");')
  .replace('result = { turn: { id:turnId } };', 'result = { turn: { id: (turnId = "synthetic-turn-" + (++turnSequence)) } };')
  .replace('tool:"negi_read_task",arguments:{run_id:"fixed"}}});',
    'tool:"negi_read_task",arguments:{run_id:"fixed"}}}); setTimeout(finish, 50);');

test("a delayed Master tool keeps its native model generation until settlement and rejects activation in flight", {skip:process.platform!=="win32"}, async () => {
  await scheduledBrainFixture(async ({ admission, options, root, scheduler }) => {
    const catalog = savedSetupCodexCatalog([
      { model: "synthetic-astra", efforts: ["medium"], inputModalities: ["text"] },
      { model: "synthetic-worker-b", efforts: ["medium"], inputModalities: ["text"] },
    ], "2026-10-11T00:00:00.000Z", "account-" + "a".repeat(64));
    const choice = (role: "coordinator" | "implementer", model: string) => ({ scope: { kind: "global" as const }, role,
      choice: { kind: "catalog" as const, catalogHash: catalog.hash, model, effort: "medium" } });
    let registry = emptyModelRegistry();
    for (const role of ["coordinator", "implementer"] as const)
      registry = selectProjectModel(registry, choice(role, "synthetic-astra"), [catalog], ["project"]).registry;
    // Signed-history authentication is supplied by the normal-host test. This
    // fixture isolates the real native exclusion and asynchronous Brain boundary.
    const projects = [{ id: "project", executionId: "execution", preview: {} }] as never;
    const a = configurationRevision(1, "0".repeat(64), projects, registry) as Extract<ProjectConfiguration,{schema:"negi-project-configuration/2"}>;
    const b = configurationRevision(2, a.hash, projects,
      selectProjectModel(registry, choice("implementer", "synthetic-worker-b"), [catalog], ["project"]).registry) as typeof a;
    const settingsRoot = join(root, "settings"); await mkdir(settingsRoot, { recursive: true });
    let current: ProjectConfiguration = a, historyReads = 0;
    const generations = new RuntimeModelGenerations({ boot: a,
      coordinatorHash: a.modelRegistry.profiles.find(profile => profile.id.startsWith("coordinator"))!.hash, catalogs: () => [catalog],
      configuration: { admitWithHistory: (hash, run) => withConfigurationAdmission(settingsRoot, hash, async () => {
        historyReads++; assert.equal(hash, current.hash); return run(structuredClone(current), structuredClone([a,b]));
      }) } });
    let finishQueue!:()=>void,failQueue!:(error:unknown)=>void,queuedOperations=0;
    const queued=new Promise<void>((accept,reject)=>{finishQueue=accept;failQueue=reject;});
    const deferredAdmission=scheduledMasterTurns({root,masterId:"master",scheduler,onReleased:async()=>{generations.deferAfterTurn(()=>{
      void generations.admitTask({version:a.version,hash:a.hash},"project",async()=>{
        queuedOperations++;assert.equal(historyReads,2,"queued Task acquired a fresh native settings lease");
        assert.equal(JSON.parse(await readFile(join(settingsRoot,"configuration-writer.lock"),"utf8")).configurationHash,a.hash);
      }).then(finishQueue,failQueue);
    });}});
    const go = join(root,"allow-tool.txt");
    const delayed = nativeFixture.replace('send({jsonrpc:"2.0",id:"native-rpc",method:"item/tool/call",params:{threadId:"synthetic-thread",turnId:"synthetic-turn",callId:"native-call",namespace:null,tool:"negi_read_task",arguments:{run_id:"fixed"}}});',
      'const timer=setInterval(()=>{if(require("node:fs").existsSync(process.argv[2])){clearInterval(timer);send({jsonrpc:"2.0",id:"native-rpc",method:"item/tool/call",params:{threadId:"synthetic-thread",turnId:"synthetic-turn",callId:"native-call",namespace:null,tool:"negi_read_task",arguments:{run_id:"fixed"}}});}},5);');
    assert.notEqual(delayed, nativeFixture);
    let finish!: () => void, entered!: () => void, invokes = 0;
    const gate = new Promise<void>(resolve => { finish = resolve; }), inside = new Promise<void>(resolve => { entered = resolve; });
    let capturedScope!: ModelGenerationTurnScope;
    const brain = new CodexAppServerBrain({ executable: process.execPath, args: ["-e", delayed, "ok", go], effort: "medium", turnTimeoutMs: 10000,
      admission: { ...deferredAdmission, reserve: request => generations.admitCurrent(() => deferredAdmission.reserve(request)) },
      withModelGeneration: run => generations.withCurrentTurn(scope => { capturedScope = scope; return run(scope); }),
      taskTools: { definitions: [{ type: "function", name: "negi_read_task", description: "Read", inputSchema: {} }],
        invoke: () => generations.admitCurrent(async () => {
          invokes++; entered(); await gate;
          assert.equal(generations.activeHash, a.hash);
          await generations.admitTask({ version: a.version, hash: a.hash }, "project", async () => {});
          return { success: true, text: "fixed contract" };
        }) } });
    try {
      await brain.start(options); assert.equal((await brain.send({text:"explicit input under generation A"})).acked,true);
      assert.equal(invokes,0); assert.equal(historyReads,1);
      await assert.rejects(generations.activate(b.hash)); assert.equal(historyReads,1); assert.equal(generations.activeHash,a.hash);
      await writeFile(go,"explicit test trigger"); await inside;
      await assert.rejects(generations.activate(b.hash)); assert.equal(historyReads,1);
      assert.equal(JSON.parse(await readFile(join(settingsRoot,"configuration-writer.lock"),"utf8")).configurationHash,a.hash);
      finish(); const events=await collectUntil(brain,"turnEnd"); assert.equal(events.at(-1)?.kind,"turnEnd");
      await queued;assert.equal(queuedOperations,1);assert.equal(invokes,1);
      await assert.rejects(readFile(join(settingsRoot,"configuration-writer.lock")),{code:"ENOENT"});
      await assert.rejects(async()=>capturedScope.run(async()=>{}),/no longer admitted/);
      current=b; assert.equal((await generations.activate(b.hash)).active.hash,b.hash); assert.equal(historyReads,3);
    } finally { finish(); await brain.stop(); }
  });
});

test("unadvertised legacy writers are rejected before any host invoke", async () => {
  for (const name of ["negi_propose_task_decomposition", "negi_propose_resolution_task"]) {
    await scheduledBrainFixture(async ({ options, admission }) => {
      const provider = nativeFixture.replace('tool:"negi_read_task",arguments:', `tool:${JSON.stringify(name)},arguments:`)
        .replace('if (message.id !== "native-rpc" || !message.result?.success || message.result.contentItems[0].text !== "fixed contract") process.exit(10);',
          'if (message.id !== "native-rpc" || !(message.error || message.result?.success === false)) process.exit(10);');
      let invokes = 0;
      const brain = new CodexAppServerBrain({ executable: process.execPath, args: ["-e", provider, "ok"],
        effort: "medium", turnTimeoutMs: 5000, admission,
        taskTools: { definitions: [{ type: "function", name: "negi_read_task", description: "Read", inputSchema: {} }],
          invoke: async () => { invokes++; return { success: true, text: "unexpected write" }; } } });
      try {
        await brain.start(options); assert.equal((await brain.send({ text: "inspect" })).acked, true);
        let completed = false;
        for await (const event of brain.events()) {
          if (event.kind === "toolResult") assert.equal(event.ok, false);
          if (event.kind === "turnEnd") { assert.equal(event.ok, true); completed = true; break; }
        }
        // The protocol fixture exits unless its RPC result is a rejection.
        // The client may reject an unadvertised name before the Brain callback.
        assert.equal(completed, true); assert.equal(invokes, 0);
      } finally { await brain.stop(); }
    });
  }
});

test("Master stays busy with its scheduler claim until an early-completed turn's host tool saves", async () => {
  await scheduledBrainFixture(async ({ admission, options, scheduler, root }) => {
    let release!: () => void, entered!: () => void;
    const enteredTool = new Promise<void>(resolve => { entered = resolve; });
    const pendingTool = new Promise<void>(resolve => { release = resolve; });
    const providerTerminal = join(root, "provider-terminal.txt");
    await mkdir(root, { recursive: true });
    const events: MasterChatEnvelope[] = [];
    let sentAfterEnd: Promise<{ accepted: boolean; reason?: string }> | undefined;
    const session = new MasterSession({ id: "master", brainId: "codex", cwd: options.cwd,
      model: options.model, permissionMode: "plan", systemPrompt: null, mcpConfigPath: null,
      extraArgs: [], logPath: null, handlers: { onEvent: (_id, event) => {
        events.push(event);
        if (event.event.kind === "turnEnd" && !sentAfterEnd) sentAfterEnd = session.sendUserText("next explicit input");
      }, onState: () => {}, onNotice: () => {}, onUsage: () => {}, onRateLimits: () => {}, onRegistryChange: () => {} },
      createBrain: () => new CodexAppServerBrain({ executable: process.execPath, args: ["-e", earlyNativeCompletion, "ok", providerTerminal],
        effort: "medium", turnTimeoutMs: 5000, admission, taskTools: {
          definitions: [{ type: "function", name: "negi_read_task", description: "Read", inputSchema: {} }],
          invoke: async () => { entered(); await pendingTool; return { success: true, text: "fixed contract" }; },
        } }) });
    try {
      await session.start(); await session.sendUserText("inspect fixed task"); await enteredTool;
      const terminalDeadline = Date.now() + 5000;
      while (Date.now() < terminalDeadline) {
        try { await readFile(providerTerminal); break; } catch { await new Promise(resolve => setTimeout(resolve, 5)); }
      }
      assert.match(await readFile(providerTerminal, "utf8"), /completed/);
      assert.equal(session.state, "busy"); assert.equal(events.some(event => event.event.kind === "turnEnd"), false);
      assert.equal((await scheduler.read()).state!.entries[0].status, "running");
      await assert.rejects(readFile(join(root, (await scheduler.read()).state!.entries[0].work.id, "outcome.json")), /ENOENT/);
      assert.equal((await session.sendUserText("too early")).accepted, false);
      release();
      const deadline = Date.now() + 5000;
      while (!sentAfterEnd && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5));
      assert.equal((await sentAfterEnd)?.accepted, true);
      assert.equal(events.findIndex(event => event.event.kind === "toolResult") < events.findIndex(event => event.event.kind === "turnEnd"), true);
      assert.equal((await scheduler.read()).state!.entries[0].status, "verified");
    } finally { release(); await session.stop(); }
  });
});

test("host tool settlement timeout holds a completed provider turn's claim for reconciliation", async () => {
  await scheduledBrainFixture(async ({ admission, options, scheduler, root }) => {
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const brain = new CodexAppServerBrain({ executable: process.execPath, args: ["-e", earlyNativeCompletion],
      effort: "medium", turnTimeoutMs: 100, admission, taskTools: {
        definitions: [{ type: "function", name: "negi_read_task", description: "Read", inputSchema: {} }],
        invoke: async () => { await pending; return { success: true, text: "fixed contract" }; },
      } });
    try {
      await brain.start(options); await brain.send({ text: "inspect" });
      const events = await collectUntil(brain, "exit");
      assert.equal(events.some(event => event.kind === "turnEnd"), false);
      const entry = (await scheduler.read()).state!.entries[0];
      assert.equal(entry.status, "needs_reconciliation");
      await assert.rejects(readFile(join(root, entry.work.id, "outcome.json")), /ENOENT/);
      release(); await new Promise(resolve => setImmediate(resolve));
      assert.equal((await scheduler.read()).state!.entries[0].status, "needs_reconciliation");
      await assert.rejects(brain.send({ text: "no automatic replay" }));
    } finally { release(); await brain.stop(); }
  });
});

test("confirmed setup stops absorbed Session launch failures without auto-restart or worker exposure",async()=>{
  for(const fault of ["worker","auth"]){let launches=0;
    const session=new MasterSession({id:"setup-master",brainId:"codex",cwd:process.cwd(),model:"synthetic-astra",permissionMode:"plan",systemPrompt:null,
      mcpConfigPath:null,extraArgs:[],logPath:null,restartPolicy:{baseDelayMs:20,maxDelayMs:20,maxConsecutiveFailures:5,minHealthyMs:1000},
      handlers:{onEvent:()=>{},onUsage:()=>{},onState:()=>{},onNotice:()=>{},onRateLimits:()=>{},onRegistryChange:()=>{}},
      createBrain:()=>{launches++;return new CodexAppServerBrain({executable:process.execPath,args:["-e",fault==="auth"?nativeFixture.replace("requiresOpenaiAuth: true","requiresOpenaiAuth: false"):nativeFixture,"ok"],
        effort:"medium",turnTimeoutMs:5000,subscriptionOnly:true,requiredModels:fault==="worker"?[{model:"unsupported-worker",effort:"medium"}]:[]})}});
    try{await assert.rejects(startConfirmedSetupMaster(session),/ready state/);assert.equal(session.state,"stopped");await new Promise(r=>setTimeout(r,70));assert.equal(launches,1);assert.equal((await session.sendUserText("must remain unsent")).accepted,false)}finally{await session.stop()}
  }
});
test("native Task tools flow through MasterSession without a false missing-MCP notice", async () => {
  const events: MasterChatEnvelope[] = [], notices: string[] = [];
  const calls: unknown[] = [];
  const tools: RegisteredTaskTools = { definitions: [{ type: "function", name: "negi_read_task",
    description: "Fixed Task read", inputSchema: { type: "object" } }], invoke: async call => {
    calls.push(call); return { success: true, text: "fixed contract" }; } };
  const session = new MasterSession({ id: "synthetic-native", brainId: "codex", cwd: process.cwd(),
    model: "synthetic-astra", permissionMode: "plan", systemPrompt: "synthetic planning only",
    mcpConfigPath: null, extraArgs: [], logPath: null, handlers: {
      onEvent: (_id, envelope) => { events.push(envelope); }, onUsage: () => {}, onState: () => {},
      onNotice: (_id, message) => { notices.push(message); }, onRateLimits: () => {}, onRegistryChange: () => {},
    }, createBrain: () => new CodexAppServerBrain({ executable: process.execPath, args: ["-e", nativeFixture, "ok"],
      effort: "medium", turnTimeoutMs: 1000, taskTools: tools, subscriptionOnly: true }),
  });
  try {
    await session.start(); assert.equal((await session.sendUserText("read fixed Task")).accepted, true);
    const deadline = Date.now() + 3000;
    while (!events.some(e => e.event.kind === "turnEnd") && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(events.some(e => e.event.kind === "turnEnd"), true);
    assert.deepEqual(calls, [{ threadId: "synthetic-thread", turnId: "synthetic-turn", callId: "native-call",
      tool: "negi_read_task", arguments: { run_id: "fixed" } }]);
    assert.equal(events.some(e => e.event.kind === "toolCall" && e.event.name === "negi_read_task"), true);
    assert.equal(events.some(e => e.event.kind === "toolResult" && e.event.ok), true);
    const event = events.find(e => e.event.kind === "session")!.event;
    if (event.kind === "session") {
      assert.deepEqual(event.mcpServers, []); assert.deepEqual(event.capabilities, ["read-only", "registered-task-tools"]);
    }
    assert.equal(notices.some(message => message.includes("MCP")), false);
    assert.equal(session.state, "idle");
  } finally { await session.stop(); }
});

test("subscription-only Master rejects API authentication before opening a model thread", async () => {
  let calls = 0;
  const brain = new CodexAppServerBrain({ executable: process.execPath, args: ["-e", nativeFixture, "api"],
    effort: "medium", turnTimeoutMs: 1000, subscriptionOnly: true,
    taskTools: { definitions: [{ type: "function", name: "negi_read_task", description: "Read", inputSchema: {} }],
      invoke: async () => { calls++; return { success: true, text: "fixed contract" }; } } });
  await assert.rejects(brain.start(start), /subscription authentication/);
  assert.equal(brain.sessionId(), null); assert.equal(calls, 0); await brain.stop();
});

async function scheduledBrainFixture(run: (data: { scheduler: FileScheduler; root: string;
  admission: MasterTurnAdmission; options: MasterBrainStartOptions }) => Promise<void>, retainEvidence = false) {
  const dir = await mkdtemp(join(tmpdir(), "negi-scheduled-brain-"));
  const cwd = join(dir, "checkout"), root = join(dir, "state");
  await mkdir(cwd);
  const scheduler = new FileScheduler(join(dir, "scheduler.jsonl"));
  try { await run({ scheduler, root, options: { ...start, cwd },
    admission: scheduledMasterTurns({ root, masterId: "master", scheduler }) }); }
  finally { if (!retainEvidence) await rm(dir, { recursive: true, force: true }); }
}

test("same-turn safety metadata reaches developer notices and leaves one completed dispatch", async () => {
  await scheduledBrainFixture(async ({ root, options, admission, scheduler }) => {
    const wire = join(root, "safety-wire.jsonl"); await mkdir(root, { recursive: true });
    const brain = new CodexAppServerBrain({ executable: process.execPath, args: ["-e", fixture, "safety", wire],
      effort: "medium", turnTimeoutMs: 5000, admission });
    try {
      await brain.start(options); await brain.send({ text: "explicit owned safety display fixture" });
      const events = await collectUntil(brain, "turnEnd"), notices = events.filter(event => event.kind === "notice");
      assert(notices.some(event => event.kind === "notice" && event.text.includes("モデルの検証情報")));
      assert(notices.some(event => event.kind === "notice" && event.text.includes("安全確認") && event.text.includes("安全ポリシーの確認") && event.text.includes("モデルからの情報") && event.text.includes("synthetic-faster")));
      assert.equal(events.filter(event => event.kind === "turnEnd").length, 1);
      assert.equal((await scheduler.read()).state?.entries[0].status, "verified");
      assert.equal((await readFile(wire, "utf8")).trim().split("\n").length, 1);
      assert(!events.some(event => event.kind === "permission"));
    } finally { await brain.stop(); }
  }, true);
});

test("invalid same-turn safety metadata holds dispatched work without replay or release", async () => {
  await scheduledBrainFixture(async ({ root, options, admission, scheduler }) => {
    const wire = join(root, "safety-invalid-wire.jsonl"); await mkdir(root, { recursive: true });
    const brain = new CodexAppServerBrain({ executable: process.execPath, args: ["-e", fixture, "safety-invalid", wire],
      effort: "medium", turnTimeoutMs: 5000, admission });
    try {
      await brain.start(options);
      await assert.rejects(brain.send({ text: "explicit invalid owned safety fixture" }), /reconciliation|conflict|invalid/);
      const state = (await scheduler.read()).state!;
      assert.equal(state.entries[0].status, "needs_reconciliation");
      await assert.rejects(brain.send({ text: "must not replay" }));
      assert.equal((await readFile(wire, "utf8")).trim().split("\n").length, 1);
      assert.equal((await scheduler.read()).state?.entries[0].status, "needs_reconciliation");
    } finally { await brain.stop(); }
  }, true);
});

test("same-turn safety developer notices survive MasterSession wire and transcript reconnect without changing the model", async () => {
  await scheduledBrainFixture(async ({ root, options, admission, scheduler }) => {
    await mkdir(root, { recursive: true }); const wire = join(root, "safety-session-wire.jsonl");
    const events: MasterChatEnvelope[] = [], transcript = new ChatTranscript();
    const session = new MasterSession({ id: "safety-master", brainId: "codex", cwd: options.cwd, model: options.model,
      permissionMode: "plan", systemPrompt: null, mcpConfigPath: null, extraArgs: [], logPath: null,
      handlers: { onEvent: (_id, envelope) => { events.push(envelope); transcript.apply(envelope); },
        onState: () => {}, onNotice: () => {}, onUsage: () => {}, onRateLimits: () => {}, onRegistryChange: () => {} },
      createBrain: () => new CodexAppServerBrain({ executable: process.execPath, args: ["-e", fixture, "safety", wire], effort: "medium", turnTimeoutMs: 5000, admission }) });
    try {
      await session.start(); assert.equal((await session.sendUserText("explicit owned safety UI fixture")).accepted, true);
      const deadline = Date.now() + 5000;
      while (!events.some(envelope => envelope.event.kind === "turnEnd") && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5));
      assert(events.some(envelope => envelope.event.kind === "turnEnd")); assert.equal(session.state, "idle");
      const notices = transcript.items.filter(item => item.kind === "notice");
      assert(notices.some(item => item.kind === "notice" && item.text.includes("モデルの検証情報")));
      assert(notices.some(item => item.kind === "notice" && item.text.includes("安全ポリシーの確認") && item.text.includes("モデルからの情報") && item.text.includes("synthetic-faster")));
      assert.equal(transcript.summary.model, "synthetic-astra");
      const restored = new ChatTranscript(); restored.reset(events);
      assert.deepEqual(restored.items, transcript.items); const count = restored.items.length;
      restored.apply(events.at(-1)!); assert.equal(restored.items.length, count);
      assert(!restored.items.some(item => item.kind === "permission"));
      assert.equal((await scheduler.read()).state?.entries[0].status, "verified");
      assert.equal((await readFile(wire, "utf8")).trim().split("\n").length, 1);
    } finally { await session.stop(); }
  }, true);
});

test("hook lifecycle notices survive MasterSession and transcript reconnect without leaking output or changing Task outcome", async () => {
  await scheduledBrainFixture(async ({ root, options, admission, scheduler }) => {
    await mkdir(root, { recursive: true }); const wire = join(root, "hooks-session-wire.jsonl"), events: MasterChatEnvelope[] = [], transcript = new ChatTranscript();
    const session = new MasterSession({ id: "hooks-master", brainId: "codex", cwd: options.cwd, model: options.model,
      permissionMode: "plan", systemPrompt: null, mcpConfigPath: null, extraArgs: [], logPath: null,
      handlers: { onEvent: (_id, envelope) => { events.push(envelope); transcript.apply(envelope); }, onState: () => {}, onNotice: () => {},
        onUsage: () => {}, onRateLimits: () => {}, onRegistryChange: () => {} },
      createBrain: () => new CodexAppServerBrain({ executable: process.execPath, args: ["-e", fixture, "hooks", wire], effort: "medium", turnTimeoutMs: 5000, admission }) });
    try {
      await session.start(); assert.equal((await session.sendUserText("explicit owned hook UI fixture")).accepted, true);
      const deadline = Date.now() + 5000;
      while (!events.some(envelope => envelope.event.kind === "turnEnd") && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5));
      assert(events.some(envelope => envelope.event.kind === "turnEnd")); assert.equal(session.state, "idle");
      const notices = transcript.items.filter(item => item.kind === "notice" && item.text.includes("フック"));
      assert.equal(notices.length, 2); assert(notices.some(item => item.kind === "notice" && item.text.includes("会話開始") && item.text.includes("処理中")));
      assert(notices.some(item => item.kind === "notice" && item.text.includes("失敗")));
      assert(!JSON.stringify(events).includes("private-hook")); assert.equal(transcript.summary.model, "synthetic-astra");
      const restored = new ChatTranscript(); restored.reset(events); assert.deepEqual(restored.items, transcript.items);
      const count = restored.items.length; restored.apply(events.at(-1)!); assert.equal(restored.items.length, count);
      assert(!events.some(envelope => envelope.event.kind === "permission"));
      assert.equal((await scheduler.read()).state?.entries[0].status, "verified");
      assert.equal((await readFile(wire, "utf8")).trim().split("\n").length, 1);
    } finally { await session.stop(); }
  }, true);
});

test("hook invalid metadata preserves the dispatched claim for reconciliation without model replay", async () => {
  await scheduledBrainFixture(async ({ root, options, admission, scheduler }) => {
    await mkdir(root, { recursive: true }); const wire = join(root, "hooks-invalid-wire.jsonl");
    const brain = new CodexAppServerBrain({ executable: process.execPath, args: ["-e", fixture, "hooks-invalid", wire], effort: "medium", turnTimeoutMs: 5000, admission });
    try {
      await brain.start(options); await assert.rejects(brain.send({ text: "explicit owned invalid hook fixture" }), /reconciliation|conflict|invalid/);
      assert.equal((await scheduler.read()).state?.entries[0].status, "needs_reconciliation");
      await assert.rejects(brain.send({ text: "must not replay" }));
      assert.equal((await readFile(wire, "utf8")).trim().split("\n").length, 1);
      assert.equal((await scheduler.read()).state?.entries[0].status, "needs_reconciliation");
    } finally { await brain.stop(); }
  }, true);
});

test("hook absence leaves the normal provider path available without inventing lifecycle records", async () => {
  await scheduledBrainFixture(async ({ root, options, admission, scheduler }) => {
    const brain = new CodexAppServerBrain({ executable: process.execPath, args: ["-e", fixture, "ok"], effort: "medium", turnTimeoutMs: 5000, admission });
    try {
      await brain.start(options); await brain.send({ text: "explicit owned normal fixture" });
      const events = await collectUntil(brain, "turnEnd");
      assert(!events.some(event => event.kind === "notice" && event.text.includes("フック")));
      assert.equal((await scheduler.read()).state?.entries[0].status, "verified");
    } finally { await brain.stop(); }
  }, true);
});

test("startup readiness is emitted only after storage release completes", async () => {
 let release!:()=>void,entered!:()=>void,readySession!:()=>void;
 const pause=new Promise<void>(accept=>{release=accept;}),ready=new Promise<void>(accept=>{entered=accept;}),session=new Promise<void>(accept=>{readySession=accept;});
 const options:MasterBrainStartOptions={cwd:process.cwd(),model:"synthetic-astra",permissionMode:"plan",systemPrompt:null,controlMcp:null,mcpConfigPath:null,resumeSessionId:null,extraArgs:[]};
 const brain=new CodexAppServerBrain({executable:process.execPath,args:["-e",fixture,"ok"],effort:"medium",turnTimeoutMs:5000,
  admission:{reserve:async()=>{throw Error("must not reserve");},withStorage:async run=>{const result=await run();entered();await pause;return result;}}});
 const events:MasterEvent[]=[],draining=(async()=>{for await(const event of brain.events()){events.push(event);if(event.kind==="session")readySession();}})();
 try {const starting=brain.start(options);await ready;assert.equal(events.some(event=>event.kind==="session"),false);release();await starting;await session;
  assert.equal(events.filter(event=>event.kind==="session").length,1);
 }finally{release();await brain.stop();await draining;}
});

test("stop while storage admission waits cannot be revoked by an overlapping start", async () => {
 let release!:()=>void,entered!:()=>void,launches=0;
 const pause=new Promise<void>(accept=>{release=accept;}),ready=new Promise<void>(accept=>{entered=accept;});
 const brain=new CodexAppServerBrain({executable:process.execPath,args:[],effort:"medium",turnTimeoutMs:5000,
  admission:{reserve:async()=>{throw Error("must not reserve");},withStorage:async run=>{entered();await pause;return run();}},
  launch:()=>{launches++;throw Error("must not launch");}});
 const options:MasterBrainStartOptions={cwd:process.cwd(),model:"synthetic-astra",permissionMode:"plan",systemPrompt:null,controlMcp:null,mcpConfigPath:null,resumeSessionId:null,extraArgs:[]};
 const starting=brain.start(options);await ready;await brain.stop();
 await assert.rejects(brain.start(options),/already started/);
 release();await assert.rejects(starting,/stopped.*storage admission/);assert.equal(launches,0);
});

test("an overlapping start rejects before storage admission without stopping the valid startup",async()=>{
 await scheduledBrainFixture(async({options,admission,scheduler})=>{
  let release!:()=>void,entered!:()=>void,calls=0;
  const pause=new Promise<void>(accept=>{release=accept;}),ready=new Promise<void>(accept=>{entered=accept;});
  const brain=new CodexAppServerBrain({executable:process.execPath,args:["-e",fixture,"ok"],effort:"medium",turnTimeoutMs:5000,
   admission:{...admission,withStorage:async run=>{calls++;if(calls===1){entered();await pause;}return run();}}});
  try{const starting=brain.start(options);await ready;await assert.rejects(brain.start(options),/already started/);
   assert.equal(calls,1);release();await starting;assert.equal(brain.sessionId(),"synthetic-thread");
   await brain.send({text:"valid first startup remains usable"});const events=await collectUntil(brain,"turnEnd");
   assert.equal(events.filter(event=>event.kind==="session").length,1);assert.equal((await scheduler.read()).state?.entries[0].status,"verified");
  }finally{release();await brain.stop();}
 });
});

test("production-shaped storage admission releases the root while a provider turn waits", {skip:process.platform!=="win32"}, async()=>{
 await scheduledBrainFixture(async({scheduler,root,options,admission})=>{
  const authority=new MasterConversationAuthority({root:root+"-conversations",turnRoot:root,masterId:"master",scheduler});
  const guarded=guardMasterAdmission({...admission,assertIdle:cwd=>authority.assertStartupSafe(cwd)},()=>authority.assertStorageCompatible(),run=>authority.withStorage(run));
  const brain=new CodexAppServerBrain({executable:process.execPath,args:["-e",fixture,"hold"],effort:"medium",turnTimeoutMs:5000,admission:guarded});
  try {await brain.start(options);assert.equal((await brain.send({text:"wait without holding storage"})).acked,true);
   assert.equal((await scheduler.read()).state?.entries[0].status,"running");let admitted=false;
   await authority.withStorage(async()=>{admitted=true;});assert.equal(admitted,true);
   await brain.interrupt();const events=await collectUntil(brain,"turnEnd"),end=events.at(-1);
   assert.ok(end?.kind==="turnEnd");assert.equal(end.aborted,true);
  }finally{await brain.stop();}
  assert.equal((await scheduler.read()).state?.entries[0].status,"failed");
 });
});

test("an index appearing after model discovery prevents thread/start and stops the synthetic process",async()=>{
 await scheduledBrainFixture(async ({scheduler,root,options})=>{
  const conversations=root+"-conversations",database=conversations+".inventory.sqlite3",log=root+"-provider.jsonl";
  const authority=new MasterConversationAuthority({root:conversations,turnRoot:root,masterId:"master",scheduler});
  const source=fixture.replace('if (message.id === undefined) continue;',String.raw`
if(message.method==='model/list')require('node:fs').writeFileSync(process.argv[3],'late index');
if(message.method==='thread/start')require('node:fs').appendFileSync(process.argv[2],JSON.stringify(message)+'\n');
if (message.id === undefined) continue;`);
  const brain=new CodexAppServerBrain({executable:process.execPath,args:["-e",source,"ok",log,database],effort:"medium",turnTimeoutMs:5000,
   admission:{reserve:async()=>{throw Error("must not reserve");},assertIdle:cwd=>authority.assertStartupSafe(cwd),assertStorageCompatible:()=>authority.assertStorageCompatible()}});
  try{
   await assert.rejects(brain.start(options),MasterConversationHeldError);assert.equal(brain.sessionId(),null);
   await assert.rejects(readFile(log),{code:"ENOENT"});assert.equal(await readFile(database,"utf8"),"late index");
   await assert.rejects(readdir(conversations),{code:"ENOENT"});
  }finally{await brain.stop();}
 });
});

test("late index detection after thread/start refuses readiness and stops without a model turn",async()=>{
 await scheduledBrainFixture(async ({scheduler,root,options})=>{
  const conversations=root+"-conversations",database=conversations+".inventory.sqlite3",log=root+"-provider.jsonl";
  const authority=new MasterConversationAuthority({root:conversations,turnRoot:root,masterId:"master",scheduler});
  const source=fixture.replace('if (message.id === undefined) continue;',String.raw`
if(message.method==='thread/start'){
 require('node:fs').writeFileSync(process.argv[3],'late index');
 require('node:fs').appendFileSync(process.argv[2],JSON.stringify(message)+'\n');
}
if (message.id === undefined) continue;`);
  const brain=new CodexAppServerBrain({executable:process.execPath,args:["-e",source,"ok",log,database],effort:"medium",turnTimeoutMs:5000,
   admission:{reserve:async()=>{throw Error("must not reserve");},assertIdle:cwd=>authority.assertStartupSafe(cwd),assertStorageCompatible:()=>authority.assertStorageCompatible()}});
  const events:MasterEvent[]=[],draining=(async()=>{for await(const event of brain.events())events.push(event);})();
  try{
   await assert.rejects(brain.start(options),MasterConversationHeldError);await draining;
   const requests=(await readFile(log,"utf8")).trim().split("\n").map(line=>JSON.parse(line));
   assert.deepEqual(requests.map(request=>request.method),["thread/start"]);assert.equal(events.some(event=>event.kind==="session"),false);
   await assert.rejects(brain.send({text:"must not send"}));assert.equal(await readFile(database,"utf8"),"late index");
   await assert.rejects(readdir(conversations),{code:"ENOENT"});
  }finally{await brain.stop();await draining;}
 });
});

test("an index appearing after dispatch persistence prevents turn/start and keeps the admitted claim",async()=>{
 await scheduledBrainFixture(async ({admission,scheduler,root,options})=>{
  const conversations=root+"-conversations",database=conversations+".inventory.sqlite3",log=root+"-provider.jsonl";
  const authority=new MasterConversationAuthority({root:conversations,turnRoot:root,masterId:"master",scheduler});
  let workId="";
  const guarded=guardMasterAdmission({assertIdle:cwd=>authority.assertStartupSafe(cwd),reserve:async request=>{
   const lease=await admission.reserve(request);workId=lease.workId;
   return {...lease,dispatching:async()=>{await lease.dispatching();await writeFile(database,"late index");}};
  }},()=>authority.assertStorageCompatible());
  const brain=new CodexAppServerBrain({executable:process.execPath,args:["-e",fixture,"ok",log],effort:"medium",turnTimeoutMs:5000,admission:guarded});
  try{
   await brain.start(options);await assert.rejects(brain.send({text:"known unsent input"}),MasterInputNotSentError);
   await assert.rejects(readFile(log),{code:"ENOENT"});assert.equal(await readFile(database,"utf8"),"late index");
   assert.deepEqual((await readdir(join(root,workId))).sort(),["dispatch.json","request.json"]);
   assert.equal((await scheduler.read()).state?.entries[0].status,"running");
   const before=await readFile(scheduler.path);await assert.rejects(brain.send({text:"do not resend"}),MasterInputNotSentError);
   assert.deepEqual(await readFile(scheduler.path),before);await assert.rejects(readFile(log),{code:"ENOENT"});
  }finally{await brain.stop();}
 });
});

test("Master capacity miss is known unsent and leaves the provider/session ready for a later send", async () => {
  await scheduledBrainFixture(async ({ admission, options, scheduler }) => {
    const held = await admission.reserve({ cwd: options.cwd, model: options.model!, effort: "medium",
      threadId: "held-thread", text: "held plan" });
    const events: MasterChatEnvelope[] = [];
    const session = new MasterSession({ id: "scheduled-master", brainId: "codex", cwd: options.cwd,
      model: options.model, permissionMode: "plan", systemPrompt: null, mcpConfigPath: null,
      extraArgs: [], logPath: null, handlers: { onEvent: (_id, e) => events.push(e), onState: () => {},
        onNotice: () => {}, onUsage: () => {}, onRateLimits: () => {}, onRegistryChange: () => {} },
      createBrain: () => new CodexAppServerBrain({ executable: process.execPath,
        args: ["-e", fixture, "ok"], effort: "medium", turnTimeoutMs: 5000, admission }) });
    try {
      await session.start();
      const denied = await session.sendUserText("waiting plan");
      assert.equal(denied.accepted, false); assert.match(denied.reason!, /未送信/);
      assert.equal(session.state, "idle"); assert.equal(events.some(e => e.event.kind === "user"), false);
      await held.cancelBeforeDispatch();
      const requestId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
      assert.equal((await session.sendUserText("waiting plan", { requestId })).accepted, true);
      const deadline = Date.now() + 10000;
      while (!events.some(e => e.event.kind === "turnEnd") && Date.now() < deadline)
        await new Promise(resolve => setTimeout(resolve, 5));
      assert.equal(session.state, "idle");
      assert.equal(events.filter(e => e.event.kind === "user").length, 1);
      const user = events.find(e => e.event.kind === "user")!.event;
      assert.equal(user.kind === "user" && user.requestId, requestId);
      assert.deepEqual((await scheduler.read()).state?.entries.map(e => e.status), ["failed", "cancelled", "verified"]);
    } finally { await session.stop(); }
  });
});

test("provider loss holds the Master's shared claim durably and cannot look completed", async () => {
  await scheduledBrainFixture(async ({ admission, options, scheduler, root }) => {
    const brain = new CodexAppServerBrain({ executable: process.execPath, args: ["-e", fixture, "fail"],
      effort: "medium", turnTimeoutMs: 5000, admission });
    try {
      await brain.start(options); await brain.send({ text: "plan" });
      const events = await collectUntil(brain, "exit"); await brain.stop();
      assert.equal(events.some(e => e.kind === "turnEnd"), false);
      const entry = (await scheduler.read()).state!.entries[0];
      assert.equal(entry.status, "needs_reconciliation");
      const provider = JSON.parse(await readFile(join(root, entry.work.id, "provider.json"), "utf8"));
      assert.equal(provider.turnId, "synthetic-turn");
      await assert.rejects(admission.reserve({ cwd: options.cwd, model: options.model!, effort: "medium",
        threadId: "later", text: "another plan" }), MasterInputNotSentError);
    } finally { await brain.stop(); }
  });
});

test("concurrent send is rejected before another lease, and a confirmed interrupt releases capacity", async () => {
  await scheduledBrainFixture(async ({ admission, options, scheduler }) => {
    const brain = new CodexAppServerBrain({ executable: process.execPath, args: ["-e", fixture, "hold"],
      effort: "medium", turnTimeoutMs: 10000, admission });
    try {
      await brain.start(options);
      const sent = brain.send({ text: "first" });
      await assert.rejects(brain.send({ text: "second" }), MasterInputNotSentError);
      await sent;
      assert.equal((await scheduler.read()).state?.entries.length, 1);
      await brain.interrupt();
      const events = await collectUntil(brain, "turnEnd");
      const terminal = events.at(-1);
      assert.equal(terminal?.kind === "turnEnd" && terminal.aborted, true);
      assert.equal((await scheduler.read()).state?.entries[0].status, "failed");
    } finally { await brain.stop(); }
  });
});

test("stop while awaiting admission cancels the proven unsent lease without starting a turn", async () => {
  await scheduledBrainFixture(async ({ admission, options, scheduler }) => {
    let release!: () => void;
    let obtained!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const ready = new Promise<void>(resolve => { obtained = resolve; });
    const delayed: MasterTurnAdmission = { reserve: async request => {
      const lease = await admission.reserve(request); obtained(); await gate; return lease; } };
    const brain = new CodexAppServerBrain({ executable: process.execPath, args: ["-e", fixture, "ok"],
      effort: "medium", turnTimeoutMs: 5000, admission: delayed });
    try {
      await brain.start(options);
      const sent = brain.send({ text: "unsent" });
      const rejected = assert.rejects(sent, MasterInputNotSentError);
      await ready; const stopped = brain.stop(); release(); await stopped; await rejected;
      const entries = (await scheduler.read()).state!.entries;
      assert.equal(entries.length, 1); assert.equal(entries[0].status, "failed");
      assert.match(entries[0].evidenceRef!, /not-sent.json/);
    } finally { release?.(); await brain.stop(); }
  });
});
