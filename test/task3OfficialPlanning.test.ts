import {HumanReviewProofStore} from "../src/server/orchestration/humanReviewProof.ts";
import {Task3OfficialIssuer} from "../src/server/orchestration/task3OfficialIssuer.ts";
import {OfficialTask3Plan} from "../src/server/orchestration/officialTask3Plan.ts";
import {signedPlanJob} from "./helpers/signedPlanJob.ts";
import {observationAccountBinding, createOfficialObservationSigner, verifyOfficialObservation} from "../src/server/orchestration/officialPlanEvidence.ts";
import {task3PlannerBaseline} from "../src/server/orchestration/task3PlannerBaseline.ts";
import {execFileSync} from "node:child_process";
import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash,randomBytes,randomUUID} from "node:crypto";
import {typedInvocationFixture} from "./helpers/providerInvocationFixture.ts";
import {task3NativePolicyFixture} from "./helpers/task3NativePolicyFixture.ts";
import {createExecutionSettings} from "../src/server/orchestration/executionSettings.ts";
import {createRoleDefinition,createExecutionRoleBinding} from "../src/server/orchestration/executionAssignment.ts";
import {createTypedExecutionProfile} from "../src/server/orchestration/providerExecutionContract.ts";
import {officialPlanPayload} from "../src/server/orchestration/officialTask3Plan.ts";
import {prepareOfficialProposalCandidate,inspectOfficialRequestDispatch,inspectOfficialPlanningRequest,prepareOfficialPlanInput,compareOfficialRequestDraft} from "../src/server/orchestration/task3OfficialPlanning.ts";
import type {ProjectConfiguration} from "../src/server/orchestration/projectConfiguration.ts";
import {mkdir,mkdtemp,rm,writeFile,unlink,realpath} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {Task3PlanningRequests,type Task3PlanningIntent} from "../src/server/orchestration/task3PlanningRequests.ts";

function fixture(root="") {
  const worker=task3NativePolicyFixture(), {workflow,policy}=worker.assignment;
  const {catalog}=typedInvocationFixture();
  const profile=createTypedExecutionProfile({id:"planning",version:1,adapterId:catalog.adapterId,
    adapterVersion:catalog.adapterVersion,providerId:catalog.providerId,accountRef:catalog.accountRef,
    model:catalog.models[0]!.model,parameters:{effort:"high"},requiredInputModalities:["text"],requiredCapabilities:["interrupt"]},catalog);
  const planner=createRoleDefinition({id:"planner",version:1,title:"Plan",instructions:"Plan only",
    inputs:["request"],outputs:["plan"],requiredInputModalities:["text"],requiredCapabilities:["interrupt"],access:"read-only"});
  const ref=({id,version,hash}:{id:string;version:number;hash:string})=>({id,version,hash});
  const bindings=[worker.assignment.roles[0]!.binding,createExecutionRoleBinding({id:"planner-binding",version:1,
    scope:{kind:"global"},role:ref(planner),profile})];
  const settings=createExecutionSettings({version:1,previousSettingsHash:null,roles:[planner,worker.role],workflows:[workflow],
    profiles:[worker.profile,profile],bindings,policies:[policy],catalogs:[catalog,worker.catalog],selectedBindings:bindings.map(ref),
    selections:[{scope:{kind:"global"},planner:ref(planner),workflow:ref(workflow),policy:ref(policy)}]});
  const hash="1".repeat(64), projectId="walk",requestId=randomUUID();
  const source={requestId:randomUUID(),configuration:{version:1,hash},previewSha256:"3".repeat(64),settingsHash:settings.hash};
  const intent:Task3PlanningIntent={schema:"negi-task3-planning-intent/2",requestId,previousRequestId:null,
    choice:{configurationHash:hash,projectId,source},text:"private request"};
  const observed={intent:structuredClone(intent),receiptSha256:"5".repeat(64)};
  const scope={repository:join(root,"repo"),vault:join(root,"vault"),project:"walk",allowedPaths:["walk.mjs"],maxAttempts:1,timeLimitMinutes:10};
  const current={version:1,hash,projects:[{id:projectId,executionId:"cfg-walk",preview:{settings:scope}}]} as ProjectConfiguration;
  const calls:string[]=[];
  const configuration:Parameters<typeof inspectOfficialPlanningRequest>[0]={
    async withSavedExecutionSettings(choice,operation){
      assert.deepEqual(choice,intent.choice);calls.push("configuration");
      return operation({settings,source},current);
    }
  };
  const requests:Parameters<typeof inspectOfficialPlanningRequest>[1]={
    async read(){calls.push("read");return intent;},
    async withStorage(operation,reuseHelper){calls.push(reuseHelper?"single-helper":"storage");return operation();},
    async observeIntentForRead(){calls.push("verify");return observed;},
  };
  const run=(project=projectId)=>inspectOfficialPlanningRequest(configuration,requests,project,requestId);
  return {run,observed,scope,current,calls,configuration:{...configuration,setup:{root}},intent,settings,requests};
}

test("inspection binds both guarded reads, original input, planner, scope and workflow without exposing text",async()=>{
  const f=fixture(), a=await f.run();
  assert.deepEqual(f.calls,["read","configuration","storage","verify"]);
  assert.equal(a.inspectionOnly,true);
  assert.equal(a.effort,"high");
  assert.deepEqual(a.steps,["edit-document"]);
  assert.doesNotMatch(JSON.stringify(a),/private request|account-|walk.mjs|Plan only/);
  assert.deepEqual(await f.run(),a);
  f.scope.maxAttempts++;
  assert.notEqual((await f.run()).digest,a.digest);
  f.scope.maxAttempts--;
  f.observed.receiptSha256="6".repeat(64);
  assert.notEqual((await f.run()).digest,a.digest);
});
test("inspection refuses foreign projects, stale settings and a changed request",async()=>{
  const f=fixture();
  await assert.rejects(f.run("foreign"),/request mismatch/);
  f.current.hash="7".repeat(64);
  await assert.rejects(f.run(),/configuration changed/);
  f.observed.intent.text="different";
  await assert.rejects(f.run(),/request changed/);
});

test("Windows signed request can be inspected twice without another claim",{skip:process.platform!=="win32"},async()=>{
  const root=await mkdtemp(join(tmpdir(),"negi-official-request-"));
  try {
    const {configuration,intent}=fixture();
    const requests=await Task3PlanningRequests.open(join(root,"requests"));
    assert.equal(await requests.claim(intent),true);
    const inspect=()=>inspectOfficialPlanningRequest(configuration,requests,intent.choice.projectId,intent.requestId);
    const first=await inspect();
    assert.deepEqual(await inspect(),first);
    assert.equal(await requests.claim(intent),false);
  } finally {await rm(root,{force:true,recursive:true});}
});

test("registered request and host fields are fixed before dispatch and compared again after readback",async t=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),"negi-vault-")));
  t.after(()=>rm(root,{force:true,recursive:true}));
  const f=fixture(root);
  await mkdir(f.scope.repository);
  const git=(...args:string[])=>execFileSync("git",["-c","user.name=Test","-c","user.email=test@example.invalid",
    "-c","commit.gpgsign=false","-c","core.hooksPath="+join(root,"no-hooks"),...args],
    {cwd:f.scope.repository,encoding:"utf8"}).trim();
  git("init","-q","-b","main");
  const file=join(f.scope.repository,"walk.mjs");
  await writeFile(file,"export const walk=1;\n");
  git("add","walk.mjs");
  git("commit","-qm","first");
  const base=git("rev-parse","HEAD");
  const nested=join(f.scope.repository,"nested");
  await mkdir(nested);
  await assert.rejects(task3PlannerBaseline(nested),/repository is dirty/);
  const envKey="GIT_DIR", originalEnv=process.env[envKey];
  try {
    process.env[envKey]=join(root,"missing-git-dir");
    assert.equal(await task3PlannerBaseline(f.scope.repository),base);
  } finally {
    if(originalEnv===undefined) delete process.env[envKey]; else process.env[envKey]=originalEnv;
  }
  const folder=join(f.scope.vault,"10_Projects"), spec=join(folder,"spec.md");
  await mkdir(folder,{recursive:true});
  await mkdir(join(f.scope.vault,"80_Tasks"));
  await mkdir(join(root,"knowledge"));
  const key=join(root,"knowledge","server-signing-key");
  await writeFile(key,randomBytes(32));
  const source=`---
id: NT-SPEC-WALK
kind: Spec
project: walk
scope: project
status: active
version: 1
updated: 2026-12-22
sensitivity: local
source_refs:
  - user:walk
required: true
---
Private vault body
`;
  await writeFile(spec,source);
  const {requestId,choice:{projectId}}=f.intent;
  const facts={title:"Walk",objective:"Implement mood",inScope:["mood"],outOfScope:["dependencies"],
    invariants:["keep verification"],acceptance:["boundaries"],escalation:["conflict"],
    references:[{id:"NT-SPEC-WALK",version:1,sha256:createHash("sha256").update(source).digest("hex")}]};
  const {prepareDevelopmentPlan,planningPolicy}=await import("../src/server/orchestration/task3OfficialDispatch.ts");
  const config={...f.configuration,async executionSettingsSnapshot(){
    return {history:[f.current],executionSettings:[{settings:f.settings,source:f.intent.choice.source}]};
  }};
  const policy=planningPolicy.parse({project:projectId,references:["NT-SPEC-WALK"],
    invariants:facts.invariants,escalation:facts.escalation});
  const pin=createHash("sha256").update(JSON.stringify(f.intent.choice)).digest("hex");
  const row={state:"pending",project:projectId,goal:facts.objective,later:"dependencies",success:"boundaries"};
  Object.assign(f.scope,{title:"Walk"});
  const prepared=await prepareDevelopmentPlan(config as any,policy,pin,row);
  assert.deepEqual(prepared.choice,f.intent.choice);
  assert.deepEqual(prepared.facts,{...facts,inScope:f.scope.allowedPaths});
  assert.doesNotMatch(JSON.stringify(prepared.facts),/Private vault body/);
  await assert.rejects(prepareDevelopmentPlan(config as any,policy,"0".repeat(64),row));
  await assert.rejects(prepareDevelopmentPlan(config as any,policy,pin,{...row,state:"closed"}));
  const args=[f.configuration,f.requests,projectId,requestId] as const;
  const input=await prepareOfficialPlanInput(...args,facts,"temporary");
  const {text,digest,fixed,execution}=officialPlanPayload(input);
  assert.equal(JSON.parse(text).request.text,f.intent.text);
  assert.ok(!text.includes(base) && !text.includes(f.scope.repository));
  assert.doesNotMatch(text,/account-|catalogHash|temporary|Private vault body|10_Projects|server-signing-key/);
  assert.equal(input.profile_id,"cfg-walk");
  assert.deepEqual(input.task.allowedPaths,["walk.mjs"]);
  const preview={schema:"negi-official-plan-preview/1",diagnosticOnly:true,model:input.model,effort:input.effort,
    workflowSource:{projectId,settingsHash:execution!.settingsHash},digest,threadId:"thread",turnId:"turn",
    proposal:{...fixed,task:{...fixed.task,implementationPlan:["[edit-document] implement"]}}};
  const observation={preview,dispatch:{digest,version:"0.179.0"},...signedPlanJob(),
    account:{binding:observationAccountBinding("account-"+"a".repeat(64),digest),enrollmentExitSha256:"1".repeat(64)}};
  await t.test("fresh claim publishes once and reopens without a CLI or execution permission",async()=>{
    let claimed=false, turns=0, persisted=false;
    const requests={...f.requests,async claim(){if(claimed)return false; claimed=true;return true;},
      async authorityId(){return "a".repeat(64);},async wasNotSent(){return false;}};
    const path=join(root,"plans");
    const issuer=new Task3OfficialIssuer(f.configuration,requests,await HumanReviewProofStore.open(path,100_000));
    const admission=await issuer.admit(f.intent,facts);
    await assert.rejects(issuer.admit(f.intent,facts));
    await assert.rejects(issuer.read(projectId,requestId));
    const plan=new OfficialTask3Plan(), job=signedPlanJob();
    const rpc={async request(method:string,params:any):Promise<any>{
      if(method==="account/read")return {account:{type:"chatgpt"},requiresOpenaiAuth:true};
      if(method==="model/list")return {data:[{model:input.model,inputModalities:["text"],
        supportedReasoningEfforts:[{reasoningEffort:input.effort}]}],nextCursor:null};
      if(method==="thread/start")return {...params,thread:{id:"thread"},reasoningEffort:input.effort,instructionSources:[],
        sandbox:{type:"readOnly",networkAccess:false}};
      assert.equal(method,"turn/start");assert.ok(persisted);turns++;
      plan.observe("item/completed",{threadId:"thread",turnId:"turn",item:{type:"agentMessage",text:'{"edit-document":"implement"}'}});
      plan.observe("turn/completed",{threadId:"thread",turn:{id:"turn",status:"completed"}});
      return {turn:{id:"turn"}};
    }};
    const session={cwd:root,version:"0.179.0",rpc,plan,identity:job.exit.identity,
      account:(digest:string)=>({binding:observationAccountBinding("account-"+"a".repeat(64),digest),enrollmentExitSha256:"1".repeat(64)}),
      assertActive(){},async persistDispatch(){persisted=true;}};
    const finish=await admission.run(session);
    await assert.rejects(admission.run(session));
    const result=await finish(job,async()=>{});
    await assert.rejects(finish(job,async()=>{}));
    assert.equal(turns,1);
    assert.equal(result.executionAuthorized,false);
    assert.deepEqual(result.proposal,preview.proposal);
    const reopened=new Task3OfficialIssuer(f.configuration,requests,await HumanReviewProofStore.openExisting(path,100_000));
    assert.deepEqual(await reopened.read(projectId,requestId),result);
    // A signed plan by itself cannot advance the chain. The host must
    // authenticate the matching, applied, non-reverted execution first.
    assert.equal(await reopened.canFollow(projectId,requestId),false);
    let applied=false;
    const following=new Task3OfficialIssuer(f.configuration,requests,await HumanReviewProofStore.openExisting(path,100_000),
      async(project,id,receipt)=>{
        assert.deepEqual([project,id,receipt],[projectId,requestId,result.receiptSha256]);
        return applied;
      });
    assert.equal(await following.canFollow(projectId,requestId),false);
    applied=true;
    assert.equal(await following.canFollow(projectId,requestId),true);
    await assert.rejects(following.canFollow("different",requestId));
    applied=false;
    assert.equal(await following.canFollow(projectId,requestId),false);
    const {listOfficialPlans}=await import("../src/server/orchestration/task3OfficialReview.ts");
    const heads=new Map([["unpublished",{requestId:randomUUID()}],[projectId,{requestId}]]);
    let missing=0;
    await assert.rejects(listOfficialPlans(heads,reopened));
    const listed=await listOfficialPlans(heads,reopened,()=>{missing++;});
    assert.equal(missing,1);
    assert.deepEqual(listed,[{projectId,requestId,receiptSha256:result.receiptSha256,title:result.proposal.task.title}]);
    const review=()=>reopened.reviewForPreparation(projectId,requestId,result.receiptSha256);
    const origin=await reopened.executionOrigin(projectId,requestId,result.receiptSha256);
    assert.equal(origin.text,f.intent.text);
    await assert.rejects(reopened.executionOrigin(projectId,requestId,"0".repeat(64)));
    const ready=await review();
    const prepare=()=>reopened.preparationSource(projectId,requestId,result.receiptSha256);
    const {original}=await prepare();
    assert.equal(original.receipt.data.planner.receiptSha256,result.receiptSha256);
    assert.equal(original.receipt.data.planner.kind,"official-plan");
    assert.deepEqual(JSON.parse(original.receipt.data.argumentsJson),result.proposal);
    assert.equal(ready.executionAuthorized,false);
    assert.deepEqual(ready.implementationPlan,preview.proposal.task.implementationPlan);
    assert.equal(ready.baseSha,base);
    await assert.rejects(reopened.reviewForPreparation(projectId,requestId,"0".repeat(64)));
    await writeFile(spec,source+"changed");
    await assert.rejects(review());
    await assert.rejects(prepare());
    await writeFile(spec,source);
    git("commit","--allow-empty","-qm","changed baseline");
    await assert.rejects(review());
    assert.deepEqual(await reopened.read(projectId,requestId),result);
    let historyReads=0;
    const historical=(receiptSha256:string, history?:import("../src/server/orchestration/taskExecutionAssignmentPreparation.ts").PreparationHistory)=>reopened.historicalSource({
      async readHistoricalExecutionSources(){
        historyReads++;
        return {revision:f.current,saved:{settings:f.settings,source:f.intent.choice.source}};
      }
    },{requestId,assignment:{projectId,planner:{...original.receipt.data.planner,receiptSha256},
      settingsSource:f.intent.choice.source,configuration:f.intent.choice.source.configuration}} as import("../src/server/orchestration/taskExecutionAssignmentEvidence.ts").Task3AssignmentPreparation,history);
    assert.deepEqual(await historical(result.receiptSha256),original);
    const helperCount=f.calls.filter(call=>call==="single-helper").length;
    const history={revision:f.current,saved:{settings:f.settings,source:f.intent.choice.source}};
    assert.deepEqual(await historical(result.receiptSha256,history),original);
    assert.equal(historyReads,1);
    assert.equal(f.calls.filter(call=>call==="single-helper").length,helperCount+1,"reopen the request under its own lease");
    await assert.rejects(historical(result.receiptSha256,{...history,revision:{...f.current,version:2}}));
    await assert.rejects(historical(result.receiptSha256,{...history,saved:{...history.saved,source:{...history.saved.source,requestId:randomUUID()}}}));
    await assert.rejects(historical("0".repeat(64),history));
    await assert.rejects(historical("0".repeat(64)));
    git("checkout","-q","--detach",base);
    assert.deepEqual(await review(),ready);
    assert.equal(turns,1);
    await assert.rejects(reopened.read("other",requestId));
    const wrongAuthority=new Task3OfficialIssuer(f.configuration,{...requests,async authorityId(){return "b".repeat(64);}},
      await HumanReviewProofStore.openExisting(path,100_000));
    await assert.rejects(wrongAuthority.read(projectId,requestId));
    const unsent=new Task3OfficialIssuer(f.configuration,{...requests,async wasNotSent(){return true;}},
      await HumanReviewProofStore.openExisting(path,100_000));
    await assert.rejects(unsent.read(projectId,requestId));
    await writeFile(join(path,requestId+".json"),"{}");
    await assert.rejects(reopened.read(projectId,requestId));

    // A second, independent store simulates a change after persisting the
    // marker. An interrupted reservation must never be replayed on reopen.
    let taken=false;
    const freshRequests={...requests,async claim(){if(taken)return false; taken=true;return true;}};
    const second=join(root,"interrupted");
    const interrupted=new Task3OfficialIssuer(f.configuration,freshRequests,await HumanReviewProofStore.open(second,100_000));
    const pending=await interrupted.admit(f.intent,facts);
    let evidence!:{marker:Buffer;publicKey:string;exit:Buffer};
    const interruptedSession={...session,plan:new OfficialTask3Plan(),async persistDispatch(marker:Buffer,publicKey:string){
      evidence={marker,publicKey,exit:Buffer.from(job.jobProof,"base64")};
      f.observed.receiptSha256="6".repeat(64);
    }};
    try {
      await assert.rejects(pending.run(interruptedSession),/publication unconfirmed/);
    } finally {f.observed.receiptSha256="5".repeat(64);}
    assert.equal(turns,1);
    await assert.rejects(pending.run({...session,plan:new OfficialTask3Plan()}));
    const afterRestart=new Task3OfficialIssuer(f.configuration,freshRequests,await HumanReviewProofStore.openExisting(second,100_000));
    await assert.rejects(afterRestart.read(projectId,requestId));
    await assert.rejects(afterRestart.admit(f.intent,facts));
    const next={...f.intent,previousRequestId:requestId,requestId:randomUUID()};
    assert.equal(await afterRestart.discontinued(projectId,requestId),false);
    await assert.rejects(afterRestart.admit(next,facts));
    await assert.rejects(afterRestart.discontinue(projectId,requestId,facts,{...evidence,exit:Buffer.from(signedPlanJob().jobProof,"base64")}));
    await assert.rejects(afterRestart.discontinue(projectId,requestId,facts,{...evidence,marker:Buffer.from("{}")}));
    await afterRestart.discontinue(projectId,requestId,facts,evidence);
    assert.equal(await afterRestart.discontinued(projectId,requestId),true);
    await assert.rejects(afterRestart.discontinue(projectId,requestId,facts,evidence));
    await assert.rejects(afterRestart.read(projectId,requestId));
    await assert.rejects(afterRestart.discontinued("foreign",requestId));
    const successor=new Task3OfficialIssuer(f.configuration,{...requests,
      async claim(value){assert.deepEqual(value,next);return true;},
      async read(){return next;},async observeIntentForRead(){return {...f.observed,intent:next};}
    },await HumanReviewProofStore.openExisting(second,100_000));
    assert.ok(await successor.admit(next,facts));
    assert.equal(turns,1);
  });
  const signer=createOfficialObservationSigner();
  const reservation={dispatch:observation.dispatch,account:observation.account,threadId:preview.threadId,identity:observation.exit.identity};
  const marker=signer.reserve(input,reservation);
  const inspect=(buffer=marker)=>inspectOfficialRequestDispatch(...args,facts,buffer,signer.fingerprint,signer.publicKey);
  const copy=Buffer.from(marker);
  const pending=inspect(copy);
  copy.fill(0);
  assert.deepEqual(await pending,{inspectionOnly:true,diagnosticOnly:true,dispatchVerified:true,digest,state:"needs-reconciliation"});
  await assert.rejects(inspect(copy));
  await assert.rejects(inspect(Buffer.alloc(16_385)),/invalid dispatch record/);
  const bytes=signer.seal(input,observation);
  assert.equal(verifyOfficialObservation(input,bytes,signer.fingerprint,marker).digest,digest);
  const candidate=(data=bytes,pin=signer.fingerprint,reserved=marker)=>
    prepareOfficialProposalCandidate(...args,facts,data,pin,reserved);
  const snapshot=Buffer.from(bytes), before=candidate(snapshot);
  snapshot.fill(0);
  const draft=await before;
  assert.deepEqual(draft,await candidate());
  assert.equal(draft.source.diagnosticOnly,true);
  assert.equal(draft.source.requestId,requestId);
  assert.equal(draft.source.baseSha,base);
  assert.deepEqual(JSON.parse(draft.argumentsJson),preview.proposal);
  assert.equal(draft.source.planSha256,createHash("sha256").update("[edit-document] implement").digest("hex"));
  assert.doesNotMatch(JSON.stringify(draft),/account-|private request|Private vault body|callId|server-task3-planner/);
  await assert.rejects(candidate(bytes,createOfficialObservationSigner().fingerprint));
  await assert.rejects(candidate(bytes,signer.fingerprint,Buffer.alloc(0)));
  const editedEvidence=JSON.parse(bytes.toString());
  editedEvidence.record.preview.proposal.task.implementationPlan=["[edit-document] replaced"];
  await assert.rejects(candidate(Buffer.from(JSON.stringify(editedEvidence))));
  observation.account.binding=observationAccountBinding("account-"+"b".repeat(64),digest);
  assert.throws(()=>createOfficialObservationSigner().reserve(input,reservation));
  const compare=(raw:unknown=preview)=>compareOfficialRequestDraft(...args,facts,{digest},raw);
  assert.equal((await compare()).inspectionOnly,true);
  await assert.rejects(compare({...preview,diagnosticOnly:false}),/preview differs/);
  await assert.rejects(compare({...preview,model:"other"}),/preview differs/);
  const changed=structuredClone(preview);
  changed.proposal.task.allowedPaths=["*"];
  await assert.rejects(compare(changed),/preview differs/);
  changed.proposal.task.implementationPlan=["[unknown] read"];
  await assert.rejects(compare(changed),/workflow differs/);
  const forged={...facts,maxAttempts:3};
  await assert.rejects(prepareOfficialPlanInput(...args,forged,""),/host fields/);
  f.observed.receiptSha256="6".repeat(64);
  await assert.rejects(inspect(),/dispatch differs/);
  await assert.rejects(candidate(),/dispatch differs/);
  await assert.rejects(compare(),/dispatch differs/);
  f.observed.receiptSha256="5".repeat(64);
  const stray=join(f.scope.repository,"new.txt");
  await writeFile(stray,"untracked");
  await assert.rejects(compare(),/repository is dirty/);
  await unlink(stray);
  await writeFile(file,"modified");
  await assert.rejects(compare(),/repository is dirty/);
  git("add","walk.mjs");
  await assert.rejects(compare(),/repository is dirty/);
  git("commit","-qm","second");
  await assert.rejects(compare(),/dispatch differs/);
  await assert.rejects(inspect(),/dispatch differs/);
  await assert.rejects(candidate(),/dispatch differs/);
  const nextInput=await prepareOfficialPlanInput(...args,facts,"temporary");
  assert.throws(()=>verifyOfficialObservation(nextInput,bytes,signer.fingerprint,marker),/dispatch differs/);
  git("switch","--detach","-q","HEAD^");
  assert.equal((await compare()).inspectionOnly,true);
  facts.references[0]!.version++;
  await assert.rejects(inspect(),/specification references changed/);
  await assert.rejects(candidate(),/specification references changed/);
  await assert.rejects(compare(),/specification references changed/);
  facts.references[0]!.version--;
  await writeFile(spec,source+"changed");
  await assert.rejects(compare(),/specification references changed/);
  await writeFile(spec,source);
  const other=join(folder,"required.md");
  await writeFile(other,source.replace("NT-SPEC-WALK","NT-SPEC-OTHER"));
  await assert.rejects(compare(),/specification references changed/);
  const dependency=source.replace("NT-SPEC-WALK","NT-SPEC-OTHER").replace("required: true","required: false");
  const linked=source.replace("required: true","required: true\ndepends_on:\n  - NT-SPEC-OTHER");
  await writeFile(other,dependency);
  await writeFile(spec,linked);
  facts.references[0]!.sha256=createHash("sha256").update(linked).digest("hex");
  await assert.rejects(prepareOfficialPlanInput(...args,facts,""),/specification references changed/);
  facts.references.push({id:"NT-SPEC-OTHER",version:1,sha256:createHash("sha256").update(dependency).digest("hex")});
  assert.equal((await prepareOfficialPlanInput(...args,facts,"")).task.references.length,2);
  await unlink(other);
  await assert.rejects(compare(),/specification inspection unavailable/);
  await writeFile(other,dependency);
  await unlink(key);
  await assert.rejects(compare(),/specification inspection unavailable/);
});
