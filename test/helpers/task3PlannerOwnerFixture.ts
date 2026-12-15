import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { mkdir, readFile } from "node:fs/promises";
import { writeFileSync } from "node:fs";
import { task3PlannerSourceFixture, type NativeTask3FixtureOptions } from "./task3PlannerSourceFixture.ts";
import { MasterConversationAuthority } from "../../src/server/orchestration/masterConversations.ts";
import { MasterConversationInventory } from "../../src/server/orchestration/masterConversationInventory.ts";
import { RuntimeJournalInventory } from "../../src/server/orchestration/runtimeJournalInventory.ts";
import { FileScheduler } from "../../src/server/orchestration/scheduler.ts";
import { CodexAppServerBrain } from "../../src/server/master/codexAppServerBrain.ts";
import { HumanReviewProofStore } from "../../src/server/orchestration/humanReviewProof.ts";
import { task3PlannerTools } from "../../src/server/orchestration/task3PlannerTools.ts";
import type { Task3PlannerAdapterContext } from "../../src/server/orchestration/task3PlannerSession.ts";
import { codexExecutionCatalog } from "../../src/server/orchestration/codexExecutionCatalog.ts";
import { createTypedExecutionProfile } from "../../src/server/orchestration/providerExecutionContract.ts";

// Synthetic wire implementation; deliberately separate from the production
// factory whose registered-tools-only gate must prevent provider launch.
const provider = String.raw`
const fs=require("node:fs"),config=JSON.parse(process.argv[1]);let buffer="",tool=0,turnId;
const statePath=config.wire+".state.json",saved=fs.existsSync(statePath)?JSON.parse(fs.readFileSync(statePath,"utf8")):{thread:null,turns:[]};
let thread=saved.thread;const threadId="thread-"+config.masterId;
const persist=()=>fs.writeFileSync(statePath,JSON.stringify({thread,turns:saved.turns}));
const toolId=()=>saved.turns.length===0?"tool-"+tool:"tool-"+saved.turns.length+"-"+tool;
const send=value=>process.stdout.write(JSON.stringify(value)+"\n");
const proposal=()=>config.proposalFile?JSON.parse(fs.readFileSync(config.proposalFile,"utf8")):config.proposal;
const call=()=>send({id:toolId(),method:"item/tool/call",params:{threadId,turnId,callId:"call-"+saved.turns.length+"-"+tool,
 tool:["negi_list_projects","negi_read_project","negi_propose_task"][tool],
 arguments:tool===0?{}:tool===1?{profile_id:proposal().profile_id}:proposal()}});
process.stdin.on("data",chunk=>{buffer+=chunk;let end;while((end=buffer.indexOf("\n"))>=0){
 const message=JSON.parse(buffer.slice(0,end));buffer=buffer.slice(end+1);if(message.id===undefined)continue;
 fs.appendFileSync(config.wire,JSON.stringify(message)+"\n");
 if(!message.method){if(++tool<3){call();continue;}
  saved.turns.push({id:turnId,status:"completed"});persist();
  send({method:"item/completed",params:{threadId,turnId,item:{type:"agentMessage",phase:"final_answer",text:"planner source saved"}}});
  send({method:"turn/completed",params:{threadId,turn:{id:turnId,status:"completed"}}});continue;}
 let result={};
 if(message.method==="initialize")result={userAgent:"synthetic-task3-owner"};
 if(message.method==="account/read")result={account:{type:"chatgpt",id:"private-a"},requiresOpenaiAuth:true};
 if(message.method==="account/rateLimits/read")result={accountId:"private-a"};
 if(message.method==="model/list")result={data:["fixture-task3-model","fixture-task3-model-next"].map(model=>({model,inputModalities:["text"],supportedReasoningEfforts:[{reasoningEffort:"medium"}]})),nextCursor:null};
 if(message.method==="thread/start"){thread={id:threadId,cwd:message.params.cwd,model:message.params.model,modelProvider:"openai",reasoningEffort:"medium",ephemeral:false,status:{type:"idle"},turns:[]};
  persist();
  result={cwd:thread.cwd,model:thread.model,modelProvider:thread.modelProvider,reasoningEffort:"medium",approvalPolicy:"on-request",approvalsReviewer:"user",sandbox:{type:"readOnly",networkAccess:false},thread};}
 if(message.method==="thread/resume")result={cwd:thread.cwd,model:thread.model,modelProvider:thread.modelProvider,reasoningEffort:"medium",approvalPolicy:"on-request",approvalsReviewer:"user",sandbox:{type:"readOnly",networkAccess:false},thread};
 if(message.method==="thread/read")result={thread};if(message.method==="thread/turns/list")result={data:[...saved.turns].reverse(),nextCursor:null};
 if(message.method==="turn/start"){tool=0;turnId="turn-"+config.masterId+(saved.turns.length?"-"+saved.turns.length:"");result={turn:{id:turnId}};}send({id:message.id,result});
 if(message.method==="turn/start"){send({method:"turn/started",params:{threadId,turn:{id:turnId,status:"inProgress"}}});call();}
}});
`;

/** The same synthetic planner can be reopened against its original fixture. */
export function task3PlannerOwnerFixtureAdapter(options: {
  root: string;
  knowledgeRoot: string;
  accountRef: string;
  proposal: Awaited<ReturnType<typeof task3PlannerSourceFixture>>["proposal"];
  observe?: (context: Task3PlannerAdapterContext, wire: string) => void;
  stableProposal?:boolean;
}) {
  return (context: Task3PlannerAdapterContext) => {
    const wire = join(options.root, "owner-wire-" + context.masterId + ".jsonl");
    options.observe?.(context, wire);
    const profile = context.pin.binding.profile, tools = task3PlannerTools(context, options.knowledgeRoot);
    const proposal={...options.proposal,profile_id:context.pin.project.executionId};
    const proposalFile=join(options.root,"owner-proposal-"+context.masterId+".json");
    if(options.stableProposal)writeFileSync(proposalFile,JSON.stringify(proposal));
    return new CodexAppServerBrain({ executable: process.execPath, args: ["-e", provider, JSON.stringify({ masterId: context.masterId, wire,
      ...(options.stableProposal?{proposalFile}:{proposal}) })], effort: "medium", turnTimeoutMs: 30_000,
      conversations: context.conversations, admission: context.admission, masterId: context.masterId, plannerProvenance: context.planner,
      withModelGeneration: context.withModelGeneration, taskTools: tools, subscriptionOnly: true,
      accountReference: async id => { assert.equal(id, "private-a"); return options.accountRef; },
      onCatalogObservation: (_models, account, observed) => {
        const catalog = codexExecutionCatalog(observed, account, new Date().toISOString()); assert.ok(catalog);
        assert.equal(catalog.accountRef, profile.accountRef);
        createTypedExecutionProfile({ id: profile.id, version: profile.version, adapterId: profile.adapterId, adapterVersion: profile.adapterVersion,
          providerId: profile.providerId, accountRef: profile.accountRef, model: profile.model, parameters: profile.parameters,
          requiredInputModalities: profile.requiredInputModalities, requiredCapabilities: profile.requiredCapabilities }, catalog);
      } });
  };
}

export async function task3PlannerOwnerFixture(native?: NativeTask3FixtureOptions, accountReference?: (opaqueId: string) => Promise<string>,options:{stableProposal?:boolean}={}) {
  const f = await task3PlannerSourceFixture(native ? "native-startup" : "two-projects", undefined, accountReference, native);
  try {
    await f.brain.stop();
    const root = join(f.root, "owner-conversations"), turnRoot = join(f.root, "owner-turns"), schedulerPath = join(f.root, "owner-scheduler.jsonl");
    const scheduler = new FileScheduler(schedulerPath);
    await new MasterConversationAuthority({ root, turnRoot, masterId: "master", scheduler }).assertIdle(f.repo);
    await mkdir(turnRoot);
    const stage = new MasterConversationInventory({ root, masterId: "master" }); await stage.initialize();
    const runtime = new RuntimeJournalInventory({ root, turnRoot, schedulerPath });
    const baseline = await runtime.previewBaseline(); await runtime.adoptBaseline({ decisionId: randomUUID(), expectedProofSha256: baseline.proofSha256 });
    const conversations = (masterId: string) => new MasterConversationAuthority({ root, turnRoot, masterId, scheduler, stageStorage: "indexed", runtimeStorage: "indexed" });
    const knowledge = await HumanReviewProofStore.open(join(f.root, "owner-knowledge"));
    const contexts: Task3PlannerAdapterContext[] = [], wires: string[] = [];
    const createAdapter = task3PlannerOwnerFixtureAdapter({ root: f.root, knowledgeRoot: knowledge.root, accountRef: f.catalog.accountRef,
      proposal: f.proposal,stableProposal:options.stableProposal, observe: (context, wire) => { contexts.push(context); wires.push(wire); } });
    return { ...f, ownerRoot: root, ownerTurnRoot: turnRoot, stage, runtime, contexts, wires, conversations, createAdapter, knowledge,
      ownerScheduler: scheduler.usingJournal(runtime.schedulerJournal()),
      choice: async (projectId: string) => ({ configurationHash: (await f.configuration.current())!.hash, projectId, source: f.saved.source }),
      sessionOptions: async (projectId: string) => ({ configuration: f.configuration, proofs: f.proofs, choice: {
        configurationHash: (await f.configuration.current())!.hash, projectId, source: f.saved.source }, root, turnRoot,
        originalMasterId: "master", conversations, createAdapter, assertWritable: () => {} }),
      messages: async (index: number) => (await readFile(wires[index]!, "utf8")).trim().split("\n").map(line => JSON.parse(line)) };
  } catch (error) { await f.close(); throw error; }
}
