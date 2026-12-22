import {signedPlanJob} from "./helpers/signedPlanJob.ts";
import {observationAccountBinding, createOfficialObservationSigner, verifyOfficialObservation} from "../src/server/orchestration/officialPlanEvidence.ts";
import {test} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {typedInvocationFixture} from "./helpers/providerInvocationFixture.ts";
import {task3NativePolicyFixture} from "./helpers/task3NativePolicyFixture.ts";
import {createExecutionSettings} from "../src/server/orchestration/executionSettings.ts";
import {createRoleDefinition,createExecutionRoleBinding} from "../src/server/orchestration/executionAssignment.ts";
import {createTypedExecutionProfile} from "../src/server/orchestration/providerExecutionContract.ts";
import {officialPlanPayload} from "../src/server/orchestration/officialTask3Plan.ts";
import {inspectOfficialPlanningRequest,prepareOfficialPlanInput,compareOfficialRequestDraft} from "../src/server/orchestration/task3OfficialPlanning.ts";
import type {ProjectConfiguration} from "../src/server/orchestration/projectConfiguration.ts";
import {mkdtemp,rm} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {Task3PlanningRequests,type Task3PlanningIntent} from "../src/server/orchestration/task3PlanningRequests.ts";

function fixture() {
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
  const scope={allowedPaths:["walk.mjs"],maxAttempts:1,timeLimitMinutes:10};
  const current={hash,projects:[{id:projectId,executionId:"cfg-walk",preview:{settings:scope}}]} as ProjectConfiguration;
  const calls:string[]=[];
  const configuration:Parameters<typeof inspectOfficialPlanningRequest>[0]={
    async withSavedExecutionSettings(choice,operation){
      assert.deepEqual(choice,intent.choice);calls.push("configuration");
      return operation({settings,source},current);
    }
  };
  const requests:Parameters<typeof inspectOfficialPlanningRequest>[1]={
    async read(){calls.push("read");return intent;},
    async withStorage(operation){calls.push("storage");return operation();},
    async observeIntentForRead(){calls.push("verify");return observed;},
  };
  const run=(project=projectId)=>inspectOfficialPlanningRequest(configuration,requests,project,requestId);
  return {run,observed,scope,current,calls,configuration,intent,settings,requests};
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

test("registered request and host fields are fixed before dispatch and compared again after readback",async()=>{
  const f=fixture();
  const {requestId,choice:{projectId}}=f.intent;
  const facts={title:"Walk",objective:"Implement mood",inScope:["mood"],outOfScope:["dependencies"],
    invariants:["keep verification"],acceptance:["boundaries"],escalation:["conflict"],
    references:[{id:"walk",version:1,sha256:"4".repeat(64)}]};
  const args=[f.configuration,f.requests,projectId,requestId] as const;
  const input=await prepareOfficialPlanInput(...args,facts,"temporary");
  const {text,digest,fixed,execution}=officialPlanPayload(input);
  assert.equal(JSON.parse(text).request.text,f.intent.text);
  assert.doesNotMatch(text,/account-|catalogHash|temporary/);
  assert.equal(input.profile_id,"cfg-walk");
  assert.deepEqual(input.task.allowedPaths,["walk.mjs"]);
  const preview={schema:"negi-official-plan-preview/1",diagnosticOnly:true,model:input.model,effort:input.effort,
    workflowSource:{projectId,settingsHash:execution!.settingsHash},digest,threadId:"thread",turnId:"turn",
    proposal:{...fixed,task:{...fixed.task,implementationPlan:["[edit-document] implement"]}}};
  const observation={preview,dispatch:{digest,version:"0.179.0"},...signedPlanJob(),
    account:{binding:observationAccountBinding("account-"+"a".repeat(64),digest),enrollmentExitSha256:"1".repeat(64)}};
  const signer=createOfficialObservationSigner();
  const bytes=signer.seal(input,observation);
  assert.equal(verifyOfficialObservation(input,bytes,signer.fingerprint).digest,digest);
  observation.account.binding=observationAccountBinding("account-"+"b".repeat(64),digest);
  assert.throws(()=>createOfficialObservationSigner().seal(input,observation));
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
  await assert.rejects(compare(),/dispatch differs/);
  f.observed.receiptSha256="5".repeat(64);
  facts.references[0]!.version++;
  await assert.rejects(compare(),/dispatch differs/);
});
