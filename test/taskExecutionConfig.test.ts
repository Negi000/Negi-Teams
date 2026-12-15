import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { emptyModelRegistry, registerExecutionProfile, savedSetupCodexCatalog, setRoleBinding } from "../src/server/orchestration/modelRegistry.ts";
import { createFinalizedRunBinding, resolveTaskRolePin } from "../src/server/orchestration/taskModelBinding.ts";
import { parseTaskExecutionConfig, parseVersionedTaskExecutionConfig, taskExecutionConfigSha256 } from "../src/server/orchestration/taskExecutionConfig.ts";
import { assertTaskWorkerProfileRegistration, assertVaultWorkerContract, canonicalVaultRunRegistration, parseVaultRunConfig, vaultWorker, type VaultRunConfig } from "../src/server/orchestration/vaultRunConfig.ts";
import { loadApprovedTaskOrigin, loadApprovedTaskPlan } from "../src/server/orchestration/approvedTaskPlan.ts";
import { prepareVaultRun, submitVaultRun, executeVaultRun, verifyVaultRun } from "../src/server/orchestration/vaultTaskExecution.ts";
import { FileScheduler } from "../src/server/orchestration/scheduler.ts";

const root=process.platform==="win32"?"E:\\Negi-Teams\\":"/tmp/";
const legacy={executable:root+"codex",checkout:root+"checkout",vault:root+"vault",snapshot:root+"task.json",outputDir:root+"output",
  schedulerPath:root+"scheduler.jsonl",runId:"task-1",astra:{model:"old-planner",effort:"low"},sol:{model:"old-worker",effort:"low"},
  verification:[{requirement:"fixed check",program:"node",args:["--version"],timeoutMs:5000}],resources:["source-map"]};
function fixture(){
  const catalog=savedSetupCodexCatalog([{model:"model-tomorrow",efforts:["new-effort"],inputModalities:["text"]}],
    "2026-10-09T00:00:00.000Z","account-"+"a".repeat(64));
  let registry=registerExecutionProfile(emptyModelRegistry(),{id:"shared",version:1,adapterId:catalog.adapterId,adapterVersion:catalog.adapterVersion,
    providerId:catalog.providerId,accountRef:catalog.accountRef,model:"model-tomorrow",effort:"new-effort",requiredInputModalities:["text"]},[catalog]);
  const profile=registry.profiles[0];
  for(const role of ["coordinator","implementer"] as const)registry=setRoleBinding(registry,{scope:{kind:"global"},role,
    profileId:profile.id,profileVersion:profile.version,profileHash:profile.hash},["project"]);
  const roles={coordinator:resolveTaskRolePin(registry,[catalog],{role:"coordinator",projectId:"project"}),
    implementer:resolveTaskRolePin(registry,[catalog],{role:"implementer",projectId:"project"})};
  const binding=createFinalizedRunBinding({runId:legacy.runId,projectId:"project",taskClass:"code",permissionPolicy:{id:"approved-code-scope",sha256:"b".repeat(64)},
    configuration:{version:3,hash:"c".repeat(64)},roles,contractSha256:"d".repeat(64),contextSha256:"e".repeat(64),baseSha:"f".repeat(40),
    planner:{masterId:"master",threadId:"thread",turnId:"turn",callId:"call",workId:"master-00000000-0000-4000-8000-000000000001",
      settingsSha256:"1".repeat(64),turnRequestSha256:"2".repeat(64),profileHash:profile.hash}});
  const {executable,astra,sol,...common}=legacy;
  return {schema:"negi-task-execution/2" as const,...common,adapterLaunch:{adapterId:catalog.adapterId,adapterVersion:catalog.adapterVersion,executable},
    contextPack:{path:root+"context.txt",sha256:binding.contextSha256},binding,
    approvedPlan:{proofDirectory:root+"approvals",requestId:"00000000-0000-4000-8000-000000000002"}};
}

test("versioned config keeps same-model roles and complete pins without legacy model aliases",()=>{
  const raw=fixture(),parsed=parseVersionedTaskExecutionConfig(raw);
  assert.deepEqual(parsed,parseTaskExecutionConfig(raw));
  assert.equal(parsed.binding.roles.coordinator.profile.hash,parsed.binding.roles.implementer.profile.hash);
  for(const name of ["astra","sol","luna","taskMode","executable"])assert.equal(name in parsed,false);
  const reversed=Object.fromEntries(Object.entries(raw).reverse());
  assert.equal(JSON.stringify(parseVersionedTaskExecutionConfig(reversed)),JSON.stringify(parsed));
  assert.equal(taskExecutionConfigSha256(raw,"3".repeat(64)),taskExecutionConfigSha256(parsed,"3".repeat(64)));
  assert.notEqual(taskExecutionConfigSha256(raw,"4".repeat(64)),taskExecutionConfigSha256(parsed,"3".repeat(64)));
  raw.verification[0].args.push("mutated");raw.binding.roles.implementer.profile.model="mutated";
  assert.deepEqual(parsed.verification[0].args,["--version"]);
  assert.equal(parsed.binding.roles.implementer.profile.model,"model-tomorrow");
});

test("versioned config rejects pin, adapter, context, signed-plan and verification mismatches",()=>{
  const base=fixture();
  for(const raw of [
    {...base,runId:"another-run"},{...base,contextPack:{...base.contextPack,sha256:"0".repeat(64)}},
    {...base,contextPack:{...base.contextPack,path:"relative"}},
    {...base,adapterLaunch:{...base.adapterLaunch,adapterVersion:"another"}},
    {...base,approvedPlan:undefined},{...base,verification:[]},
    {...base,verification:[...base.verification,...base.verification]},
    {...base,verification:[{...base.verification[0],permission:"write"}]},
    {...base,resources:["Map","map"]},{...base,permissions:{write:true}},
    {...base,astra:legacy.astra,sol:legacy.sol},
    {...base,binding:{...base.binding,hash:"0".repeat(64)}}
  ])assert.throws(()=>parseVersionedTaskExecutionConfig(raw));
  assert.throws(()=>parseTaskExecutionConfig({...base,schema:"future-task/3"}),/held/);
  assert.throws(()=>taskExecutionConfigSha256(base,"bad"),/snapshot hash/);
});

test("legacy execution rejects versioned and future documents before filesystem and provider work",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"negi-v2-config-gate-"));
  try{
    for (const schema of ["negi-task-execution/2", "negi-task-execution/3", "negi-execution-assignment/1"]) {
    const mixed={...legacy,schema,executable:join(dir,"must-never-launch"),outputDir:join(dir,"must-never-create")};
    const cast=mixed as VaultRunConfig,prepared={config:cast,contract:{}} as Parameters<typeof executeVaultRun>[0],scheduler=new FileScheduler(join(dir,"scheduler.jsonl"));
    const held=/Versioned Task execution.*held/;
    assert.throws(()=>parseVaultRunConfig(mixed),held);assert.throws(()=>parseVaultRunConfig(fixture()),held);
    assert.throws(()=>vaultWorker(cast),held);assert.throws(()=>assertVaultWorkerContract(cast,{}),held);
    assert.throws(()=>assertTaskWorkerProfileRegistration(cast,{}),held);
    await assert.rejects(loadApprovedTaskOrigin(cast),held);await assert.rejects(loadApprovedTaskPlan(cast,prepared.contract),held);
    await assert.rejects(canonicalVaultRunRegistration(cast),held);await assert.rejects(prepareVaultRun(cast),held);
    await assert.rejects(submitVaultRun(prepared,scheduler),held);await assert.rejects(executeVaultRun(prepared,scheduler),held);
    await assert.rejects(verifyVaultRun(prepared),held);
    assert.deepEqual(await readdir(dir),[]);
    }
  }finally{await rm(dir,{recursive:true,force:true})}
});

test("V1 canonical bytes stay frozen after adding versioned readers",()=>{
  const reordered=Object.fromEntries(Object.entries(legacy).reverse()),expected=JSON.stringify(legacy);
  assert.equal(JSON.stringify(parseVaultRunConfig(reordered)),expected);
  assert.equal(JSON.stringify(parseTaskExecutionConfig(reordered)),expected);
  const approvedPlan={proofDirectory:root+"approvals",requestId:"00000000-0000-4000-8000-000000000002"};
  assert.equal(JSON.stringify(parseVaultRunConfig({...reordered,approvedPlan})),JSON.stringify({...legacy,approvedPlan}));
});
