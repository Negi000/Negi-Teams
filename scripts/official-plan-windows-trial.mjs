// Windows integration trial only. The caller provides a new disposable root,
// a verified official executable and the existing subscription registration.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { inspectOfficialPlanningRequest } from "../src/server/orchestration/task3OfficialPlanning.ts";
import { Task3OfficialIssuer } from "../src/server/orchestration/task3OfficialIssuer.ts";
import { Task3PlanningRequests } from "../src/server/orchestration/task3PlanningRequests.ts";
import { HumanReviewProofStore } from "../src/server/orchestration/humanReviewProof.ts";
import { LocalProjectSetup } from "../src/server/orchestration/projectSetup.ts";
import { LocalProjectConfiguration } from "../src/server/orchestration/projectConfiguration.ts";
import { composeExecutionSettingsEdit, initialExecutionSettingsDraft } from "../src/server/orchestration/executionSettingsEditing.ts";
import { configurationPreviewSha256 } from "../src/server/orchestration/savedProjectConfigurationEvidence.ts";
import { mkdir, readFile, writeFile, open, realpath } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";

import { AppServerTransport } from "../src/server/master/appServerTransport.ts";
import { WindowsProcessTree, readProcessTreeExitSnapshot } from "../src/server/master/windowsProcessTree.ts";
import { cliEnvironment, codexConnectionArgs, codexInitialize, matchesCodexVersion, probeOfficialCli } from "../src/server/backends/officialCli.ts";
import { CodexSubscriptionConnection, locateSubscriptionCodex, readManagedSubscriptionTaskAccount } from "../src/server/orchestration/codexSubscription.ts";
import { readManagedAccountEnrollment, inspectManagedAccountEnrollment, readSavedManagedSubscriptionSelection, assertSavedManagedSubscriptionSelection } from "../src/server/orchestration/codexAccountEnrollment.ts";
import { observationAccountBinding } from "../src/server/orchestration/officialPlanEvidence.ts";
import { OfficialTask3Plan } from "../src/server/orchestration/officialTask3Plan.ts";


const [flag,base,connectionRoot,cli,...extra] = process.argv.slice(2);
assert(process.platform==="win32" && flag==="--send-once" && !extra.length &&
  [base,connectionRoot,cli].every(p=>p && isAbsolute(p)));
assert(!process.env.OPENAI_API_KEY && !process.env.CODEX_API_KEY);
await mkdir(base);
assert.equal(await realpath(base),resolve(base));
const executable=await locateSubscriptionCodex(cli);
const probe=await probeOfficialCli("codex",executable);
if (!probe.ok) throw Error("Codex preflight failed: "+probe.reason+" / "+(probe.detail??"unknown"));
const saved=await readSavedManagedSubscriptionSelection(connectionRoot);
assert(saved);
const subscription=new CodexSubscriptionConnection({executable,dataRoot:connectionRoot});
async function save(name,bytes){
  const path=join(base,name);
  const handle=await open(path,"wx",0o600);
  try {await handle.writeFile(bytes);await handle.sync();} finally {await handle.close();}
  assert(Buffer.from(bytes).equals(await readFile(path)));
}
const repository=join(base,'repo'),vault=join(base,'vault'),root=join(base,'s'),model='gpt-6.3-astra',effort='medium';
await mkdir(join(vault,'10_Projects'),{recursive:true});
await mkdir(join(vault,'80_Tasks'));
await writeFile(join(vault,'10_Projects','spec.md'),`---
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
Implement only mood.mjs, preserve verify.mjs. Fixed verification: node verify.mjs
`);
await mkdir(repository);
for(const [name,text] of Object.entries({"mood.mjs": "export function mood(steps) { throw Error('Not implemented'); }\n", "verify.mjs": "import assert from 'node:assert/strict';\nimport { mood } from './mood.mjs';\nconst cases = [[0,'rest'], [999,'rest'], [1000,'walk'], [1001,'walk'],\n               [4999,'walk'], [5000,'run'], [5001,'run'], [10000,'run']];\nfor (const [steps, expected] of cases) assert.equal(mood(steps), expected, String(steps));\nconsole.log('PASS', cases.length);\n"}))await writeFile(join(repository,name),text);
const git=(...args)=>execFileSync('git',['-c','core.hooksPath=NUL','-c','commit.gpgsign=false','-c','core.autocrlf=false','-c','user.name=Trial','-c','user.email=trial@example.invalid',...args],{cwd:repository,stdio:'pipe'});
git('init','-b','main');git('add','.');git('commit','-m','walk baseline');
assert.throws(()=>execFileSync(process.execPath,['verify.mjs'],{cwd:repository,stdio:'pipe'}),e=>e.stderr.toString().includes('Not implemented'));
const local=await LocalProjectSetup.open(root,[repository]);
const preview=await local.preview({id:'walk',title:'Walk',project:'walk',repository,vault,executable:await realpath(process.execPath),allowedPaths:['mood.mjs'],astra:{model,effort},sol:{model:'gpt-6.1-sol',effort},verification:[{requirement:'node verify.mjs',program:await realpath(process.execPath),args:['verify.mjs'],timeoutMs:15000}],maxAttempts:1,timeLimitMinutes:30});
await local.save(preview.settings,preview.hash,randomUUID());
const configuration=await LocalProjectConfiguration.open(local),current=await configuration.current();
console.log('baseline OK');

try {
  const state=await subscription.restoreSavedAccount();
  assert(state.selectedAccount?.ready && state.account==="chatgpt" && state.models.some(m=>m.model===model && m.efforts.includes(effort)));
  await assertSavedManagedSubscriptionSelection(saved,connectionRoot);
  console.log("subscription ready",probe.version);
  const catalogs=[await subscription.taskPlanningCatalog(),await subscription.taskExecutionCatalog()];
  assert(catalogs.every(Boolean));
  const {draft,task3Ready}=initialExecutionSettingsDraft(catalogs);assert(task3Ready);
  for(const [i,p] of draft.profiles.entries()) Object.assign(p.value,{model:i===0?model:'gpt-6.1-sol',parameters:{effort}});
  draft.roles[0].value.instructions='Use exactly two ordered steps: [inspect] read-only requirements review without tools before [edit] implementation of mood.mjs only. No post-edit reviewer. Only the host runs node verify.mjs. No implementation in planning.';
  draft.roles[1].value.inputs=['review'];
  draft.roles.push({kind:'edit',value:{id:'inspect',title:'Inspect',instructions:'Review requirements without tools. Summarize boundaries for the editor.',inputs:['request'],outputs:['review'],requiredInputModalities:['text'],requiredCapabilities:['read-only-tool-isolation'],access:'read-only'}});
  draft.profiles.push({kind:'edit',value:{...draft.profiles[1].value,id:'inspect-model',requiredCapabilities:['read-only-tool-isolation']}});
  draft.assignments.push({roleId:'inspect',profileId:'inspect-model'});
  draft.workflow.value.steps=[{id:'inspect',roleId:'inspect',dependsOn:[],contextFrom:[]},{id:'edit',roleId:'editor',dependsOn:['inspect'],contextFrom:['inspect']}];
  const settings=composeExecutionSettingsEdit(null,draft,catalogs);
  const view=await configuration.preview({kind:'prepare_execution_settings',settings},current.hash,[],catalogs);
  await configuration.save(view.change,current.hash,view.configuration.hash,randomUUID(),[],undefined,{previewSha256:configurationPreviewSha256(view),settingsHash:settings.hash,catalogs});
  await HumanReviewProofStore.open(join(root,"knowledge"));
  const requestsPath=join(base,"requests"), plansPath=join(base,"plans");
  const requests=await Task3PlanningRequests.open(requestsPath);
  const proofs=await HumanReviewProofStore.open(plansPath,100_000);
  const issuer=new Task3OfficialIssuer(configuration,requests,proofs);
  const projectId="walk", requestId=randomUUID();
  const choice={projectId,configurationHash:(await configuration.current()).hash,
    source:(await configuration.executionSettingsHistory())[0].source};
  const intent={schema:"negi-task3-planning-intent/2",requestId,previousRequestId:null,choice,
    text:"Plan only. Inspect then edit mood.mjs. For integer steps return rest below 1000, walk below 5000, otherwise run."};
  const facts={title:"Walk",objective:"Implement exported mood(steps) for integer steps",inScope:["mood.mjs"],
    outOfScope:["All other changes"],invariants:["Preserve verify.mjs"],acceptance:["node verify.mjs passes"],
    escalation:["Stop on conflicting requirements"],references:[{id:"NT-SPEC-WALK",version:1,
      sha256:createHash("sha256").update(await readFile(join(vault,"10_Projects","spec.md"))).digest("hex")}]};
  const sender=await issuer.admit(intent,facts);
  const inspection=await inspectOfficialPlanningRequest(configuration,requests,projectId,requestId);
  assert.equal(inspection.model,model);
  assert.equal(inspection.effort,effort);
  assert.deepEqual(inspection.steps,["inspect","edit"]);
  console.log("signed request",requestId,"fingerprint",sender.fingerprint);
  await assert.rejects(issuer.admit(intent,facts));
  const cwd=join(base,"empty"),trustedRoot=join(base,"job");
  await mkdir(cwd);
  const {finish,proof}=await subscription.withSelectedAccount(async(selected,signal)=>{
    const lease=readManagedSubscriptionTaskAccount(selected);
    const {source}=await readManagedAccountEnrollment(lease.enrollment);
    const enrollment=inspectManagedAccountEnrollment(lease.enrollment);
    const assertActive=()=>{lease.assertActive();signal.throwIfAborted();};
    assertActive();
    const job=await WindowsProcessTree.launch({executable,args:codexConnectionArgs(),
      env:cliEnvironment(executable,join(connectionRoot,"home"),base),cwd,trustedRoot,signal});
    let finish;
    const child = job.child;
    child.stderr.resume();
    const plan = new OfficialTask3Plan();
    const rpc = new AppServerTransport(child.stdout,child.stdin,{
      onNotification:plan.observe, onClose:plan.reject,
      onServerRequest(id) {plan.reject();rpc.rejectServerRequest(id,-32601,"Unexpected planner request");},
    });
    try {
      const init = codexInitialize();
      init.capabilities.experimentalApi = true; // isolatedDynamicTools and environments
      const hello = await rpc.request("initialize",init);
      if (!matchesCodexVersion(hello?.userAgent,probe.version)) throw Error("CLI changed");
      rpc.notify("initialized",{});

      finish=await sender.run({cwd,version:probe.version,rpc,plan,identity:job.identity,assertActive,
        account:digest=>({binding:observationAccountBinding(source.accountRef,digest),enrollmentExitSha256:enrollment.exitEvidenceSha256}),
        async persistDispatch(marker,publicKey){
          await assertSavedManagedSubscriptionSelection(saved,connectionRoot);
          await save("dispatch-public-key.txt",publicKey);
          await save("dispatch.json",marker);
          await assertSavedManagedSubscriptionSelection(saved,connectionRoot);
          console.log("dispatch reserved");
        }});
    } finally {
      rpc.close();
      child.stdin.end();
      const timer = setTimeout(()=>job.stop().catch(()=>{}),8000);
      try {await job.exited;} finally {clearTimeout(timer);}

    }
    const snapshot=await readProcessTreeExitSnapshot(trustedRoot,job.identity);
    assert(snapshot && snapshot.receipt.activeProcesses===0 && snapshot.receipt.rootCode===0);
    assertActive();
    await assertSavedManagedSubscriptionSelection(saved,connectionRoot);
    console.log("job zero");
    return {finish,proof:{exit:{identity:job.identity,sha256:snapshot.sha256},jobProof:snapshot.bytes.toString("base64")}};
  });
  const issued=await finish(proof,bytes=>save("observation.json",bytes));
  assert.equal(issued.executionAuthorized,false);
  const reopened=new Task3OfficialIssuer(configuration,await Task3PlanningRequests.open(requestsPath),
    await HumanReviewProofStore.openExisting(plansPath,100_000));
  assert.deepEqual(await reopened.read(projectId,requestId),issued);
  const review=await reopened.reviewForPreparation(projectId,requestId,issued.receiptSha256);
  assert.equal(review.executionAuthorized,false);
  assert.deepEqual(review.implementationPlan,issued.proposal.task.implementationPlan);
  assert.equal(review.baseSha,git("rev-parse","HEAD").toString().trim());
  await save("preparation-review.json",JSON.stringify(review));
  await assert.rejects(reopened.admit(intent,facts));
  assert.equal(git("status","--porcelain").toString().trim(),"");
  await save("result.json",JSON.stringify(issued));
  console.log("signed plan reopened, duplicate refused",issued.receiptSha256);
} finally {await subscription.stop();}
