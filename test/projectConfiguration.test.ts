import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { copyFile, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { LocalProjectSetup } from "../src/server/orchestration/projectSetup.ts";
import { LocalProjectConfiguration, withRegistrationHistory, type RegistrationReader } from "../src/server/orchestration/projectConfiguration.ts";
import { createProjectSetupHttp } from "../src/server/orchestration/projectSetupHttp.ts";
import { savedSetupCodexCatalog } from "../src/server/orchestration/modelRegistry.ts";
import { LocalTaskService } from "../src/server/orchestration/taskService.ts";
import { LocalTaskAuthoringService } from "../src/server/orchestration/taskAuthoring.ts";
import { startConfirmedSetupMaster } from "../src/server/orchestration/projectSetupStartup.ts";
import type { MasterSession } from "../src/server/master/session.ts";
import { setup, origin, requestOrigin, git } from "./helpers/taskAuthoringFixture.ts";

async function fixture(verification?:Parameters<typeof setup>[0]){const f=await setup(verification);await f.tasks.close();
  const first=await LocalProjectSetup.open(join(f.root,"settings"),[f.repo]);
  const settings={id:"docs-project",title:"プロジェクトA",project:"fixture",repository:f.repo,vault:f.vault,executable:process.execPath,
    allowedPaths:["docs"],astra:f.config.astra,sol:f.config.sol,verification:f.config.verification,maxAttempts:1,timeLimitMinutes:5};
  const p=await first.preview(settings);await first.save(p.settings,p.hash,randomUUID());
  return {...f,settings,manager:await LocalProjectConfiguration.open(first)};
}
async function publish(f:Awaited<ReturnType<typeof fixture>>,change:unknown){const current=(await f.manager.current())!;
  const p=await f.manager.preview(change,current.hash);return f.manager.save(p.change,current.hash,p.configuration.hash,randomUUID());}

const modelCatalog=()=>savedSetupCodexCatalog([{model:"synthetic-next-model",efforts:["medium","future-effort"],inputModalities:["text","image"]}],"2026-10-09T00:00:00.000Z");
const modelProfile=(version=1,effort="future-effort")=>({id:"configurable-worker",version,adapterId:"codex-app-server",adapterVersion:"negi-codex-adapter.1",
  providerId:"openai",accountRef:"saved-setup-chatgpt",model:"synthetic-next-model",effort,requiredInputModalities:["text"]});
async function publishModels(f:Awaited<ReturnType<typeof fixture>>,change:unknown){const current=(await f.manager.current())!;
  const p=await f.manager.preview(change,current.hash,[modelCatalog()]);return f.manager.save(p.change,current.hash,p.configuration.hash,randomUUID(),[modelCatalog()]);}

test("signed setup derives a stable account reference without changing settings, Vault or model state",async()=>{
  const f=await fixture();try{
    const before=(await f.manager.current())!,setupBytes=await readFile(join(f.manager.setup.root,"setup.json")),specBytes=await readFile(f.spec);
    const accountRef=await f.manager.setup.accountReference("openai","private-backend-id");
    assert.match(accountRef,/^account-[0-9a-f]{64}$/);
    const reopened=await LocalProjectSetup.open(f.manager.setup.root,[f.repo]);
    assert.equal(await reopened.accountReference("openai","private-backend-id"),accountRef);
    const native=savedSetupCodexCatalog(modelCatalog().models,modelCatalog().observedAt,accountRef);
    const current=(await f.manager.current())!,p=await f.manager.preview({kind:"register_profile",profile:{...modelProfile(),accountRef}},current.hash,[native]);
    assert.equal(p.modelChanges!.appliedToExecution,false);assert.equal((await f.manager.current())!.hash,before.hash);
    assert.deepEqual(await readFile(join(f.manager.setup.root,"setup.json")),setupBytes);
    assert.deepEqual(await readFile(f.spec),specBytes);assert.deepEqual(f.calls(),{astra:0,sol:0});
  }finally{await f.close()}
});

test("a signed initial approval without its publication still holds new admission", async () => {
  const f = await fixture();
  try {
    const current = (await f.manager.current())!;
    const publication = join(f.manager.setup.root, "setup.json"), retained = publication + ".fixture-retained";
    const original = await readFile(publication);
    let admitted = false;
    const operation = async () => { admitted = true; };
    await rename(publication, retained);
    try {
      await assert.rejects(f.manager.admit(current.hash, operation), /Initial setup approval requires completion/);
      assert.equal(admitted, false);
      assert.deepEqual(await readFile(retained), original);
    } finally { await rename(retained, publication); }
    await f.manager.admit(current.hash, operation);
    assert.equal(admitted, true);
  } finally { await f.close(); }
});

test("new Task role pins resolve from the exact signed settings revision without changing prior pins",async()=>{
  const f=await fixture();try{
    const accountRef=await f.manager.setup.accountReference("openai","private-task-account");
    const catalog=savedSetupCodexCatalog(modelCatalog().models,modelCatalog().observedAt,accountRef);
    const apply=async(change:unknown)=>{const current=(await f.manager.current())!;
      const p=await f.manager.preview(change,current.hash,[catalog]);
      return f.manager.save(p.change,current.hash,p.configuration.hash,randomUUID(),[catalog]);};
    await apply({kind:"register_profile",profile:{...modelProfile(),accountRef}});
    await apply({kind:"register_profile",profile:{...modelProfile(2,"medium"),accountRef}});
    let current=(await f.manager.current())!;
    if(current.schema!=="negi-project-configuration/2")throw Error("fixture registry missing");
    const [first,second]=current.modelRegistry.profiles;
    const binding=(role:"coordinator"|"implementer",profile=first)=>({scope:{kind:"global"},role,
      profileId:profile.id,profileVersion:profile.version,profileHash:profile.hash});
    await apply({kind:"set_role_binding",binding:binding("coordinator")});
    await apply({kind:"set_role_binding",binding:binding("implementer")});
    current=(await f.manager.current())!;
    const request={configurationHash:current.hash,projectId:"docs-project"};
    const setupBytes=await readFile(join(f.manager.setup.root,"setup.json")),specBytes=await readFile(f.spec);
    const pinned=await f.manager.resolveTaskModelSettings(request,[catalog]),bytes=JSON.stringify(pinned);
    assert.deepEqual(pinned.configuration,{version:current.version,hash:current.hash});
    assert.equal(pinned.roles.coordinator.profile.hash,first.hash);assert.equal(pinned.roles.implementer.profile.hash,first.hash);
    assert.equal(pinned.roles.implementer.selectionSource,"global");assert.equal((await f.manager.current())!.hash,current.hash);
    await apply({kind:"set_role_binding",binding:binding("implementer",second)});
    await assert.rejects(f.manager.resolveTaskModelSettings(request,[catalog]),/設定を保存済み/);
    const nextRequest={...request,configurationHash:(await f.manager.current())!.hash};
    const next=await f.manager.resolveTaskModelSettings(nextRequest,[catalog]);
    assert.equal(next.roles.implementer.profile.hash,second.hash);assert.equal(next.roles.coordinator.profile.hash,first.hash);
    assert.equal(JSON.stringify(pinned),bytes);
    const override={profileId:first.id,profileVersion:first.version,profileHash:first.hash};
    const selected=await f.manager.resolveTaskModelSettings({...nextRequest,overrides:{implementer:override}},[catalog]);
    assert.equal(selected.roles.implementer.profile.hash,first.hash);assert.equal(selected.roles.implementer.selectionSource,"task");
    await assert.rejects(f.manager.resolveTaskModelSettings({...nextRequest,projectId:"missing"},[catalog]),/not active/);
    await assert.rejects(f.manager.resolveTaskModelSettings(nextRequest,[modelCatalog()]),/catalog/);
    await assert.rejects(f.manager.resolveTaskModelSettings({...nextRequest,overrides:{implementer:{...override,profileHash:"0".repeat(64)}}},[catalog]),/exact profile/);
    await assert.rejects(f.manager.resolveTaskModelSettings({...nextRequest,overrides:{reviewer:override}} as never,[catalog]),/selection invalid/);
    assert.deepEqual(await readFile(join(f.manager.setup.root,"setup.json")),setupBytes);assert.deepEqual(await readFile(f.spec),specBytes);
    assert.deepEqual(f.calls(),{astra:0,sol:0});
  }finally{await f.close()}
});

test("signed model registry revisions keep initial V1 setup, execution IDs and Task configuration unchanged",async()=>{
  const f=await fixture();try{
    const before=(await f.manager.current())!,runtime=await f.manager.startup(before),path=join(f.manager.setup.root,"setup.json"),original=await readFile(path);
    const p=await publishModels(f,{kind:"register_profile",profile:modelProfile()});
    assert.equal(p.configuration.schema,"negi-project-configuration/2");assert.deepEqual(p.affected,[]);
    assert.equal(p.modelChanges!.appliedToExecution,false);
    assert.equal(p.configuration.projects[0].executionId,before.projects[0].executionId);
    const profile=p.configuration.schema==="negi-project-configuration/2"?p.configuration.modelRegistry.profiles[0]:null;
    const next=await publishModels(f,{kind:"set_role_binding",binding:{scope:{kind:"project",projectId:f.settings.id},role:"implementer",
      profileId:profile!.id,profileVersion:profile!.version,profileHash:profile!.hash}});
    const restarted=await f.manager.startup(next.configuration);
    assert.deepEqual(restarted.config,runtime.config);assert.deepEqual(restarted.requiredModels,runtime.requiredModels);
    assert.equal(restarted.registeredModelSettings.appliedToExecution,false);
    assert.equal(restarted.registeredModelSettings.registry.bindings[0].profileHash,profile!.hash);
    assert.deepEqual(await readFile(path),original);assert.equal((await f.manager.history())[0].hash,before.hash);
    assert.deepEqual(f.calls(),{astra:0,sol:0});
  }finally{await f.close()}
});

test("profile addition and binding rollback retain immutable versions; restoring project settings retains the registry",async()=>{
  const f=await fixture();try{
    const first=await publishModels(f,{kind:"register_profile",profile:modelProfile()});
    const second=await publishModels(f,{kind:"register_profile",profile:modelProfile(2,"medium")});
    assert.equal(second.configuration.schema,"negi-project-configuration/2");
    if(second.configuration.schema!=="negi-project-configuration/2")throw Error("expected registry");
    const bind=(index:number)=>({kind:"set_role_binding",binding:{scope:{kind:"global"},role:"implementer",
      profileId:second.configuration.modelRegistry.profiles[index].id,profileVersion:second.configuration.modelRegistry.profiles[index].version,
      profileHash:second.configuration.modelRegistry.profiles[index].hash}});
    await publishModels(f,bind(1));await publishModels(f,bind(0));
    await assert.rejects(publishModels(f,{kind:"register_profile",profile:modelProfile(1,"medium")}));
    const restored=await publish(f,{kind:"upsert",settings:{...f.settings,title:"Changed title"}});
    const old=await publish(f,{kind:"restore",version:1});
    assert.equal(old.configuration.schema,"negi-project-configuration/2");
    if(old.configuration.schema!=="negi-project-configuration/2"||restored.configuration.schema!=="negi-project-configuration/2")throw Error("expected registry");
    assert.deepEqual(old.configuration.modelRegistry,restored.configuration.modelRegistry);
    assert.equal(old.configuration.modelRegistry.profiles.length,2);assert.equal(old.configuration.modelRegistry.bindings[0].profileVersion,1);
    assert.equal(first.configuration.projects[0].id,old.configuration.projects[0].id);
    // A restored project setting receives a new immutable execution version;
    // registered model versions themselves remain unchanged.
    assert.notEqual(restored.configuration.projects[0].executionId,old.configuration.projects[0].executionId);
  }finally{await f.close()}
});

test("model registry preview uses canonical fields, rejects stale CAS and does not accept a browser catalog",async()=>{
  const f=await fixture();try{
    const current=(await f.manager.current())!,profile=modelProfile(),reordered=Object.fromEntries(Object.entries(profile).reverse());
    const one=await f.manager.preview({kind:"register_profile",profile},current.hash,[modelCatalog()]);
    const two=await f.manager.preview({kind:"register_profile",profile:reordered},current.hash,[modelCatalog()]);
    assert.equal(one.configuration.hash,two.configuration.hash);
    await assert.rejects(f.manager.preview({kind:"register_profile",profile},current.hash));
    await assert.rejects(f.manager.preview({kind:"register_profile",profile,catalog:[modelCatalog()]},current.hash,[modelCatalog()]));
    await f.manager.save(one.change,current.hash,one.configuration.hash,randomUUID(),[modelCatalog()]);
    await assert.rejects(f.manager.preview({kind:"register_profile",profile:modelProfile(2)},current.hash,[modelCatalog()]));
    assert.deepEqual(f.calls(),{astra:0,sol:0});
  }finally{await f.close()}
});

test("V2 pending publication can be completed exactly; tampered profile or binding cannot be read or recovered",async()=>{
  const f=await fixture();try{
    const saved=await publishModels(f,{kind:"register_profile",profile:modelProfile()}),root=join(f.manager.setup.root,"configuration-revisions");
    const final=join(root,"00002.json"),pending=join(root,"00002.pending.json"),original=await readFile(final,"utf8"),publication=JSON.parse(original);
    await rename(final,pending);await assert.rejects(f.manager.current());
    const partial=await f.manager.recovery();assert.equal(partial!.preview.configuration.hash,saved.configuration.hash);
    assert.deepEqual(await f.manager.recover(publication.requestId,saved.configuration.hash),saved.configuration);
    const tampered=JSON.parse(original);tampered.preview.configuration.modelRegistry.profiles[0].effort="medium";
    await writeFile(final,JSON.stringify(tampered));await assert.rejects(f.manager.current());await assert.rejects(f.manager.startup(saved.configuration));
    await writeFile(final,original);await rename(final,pending);await writeFile(pending,JSON.stringify(tampered));
    await assert.rejects(f.manager.recovery());await assert.rejects(f.manager.recover(publication.requestId,saved.configuration.hash));
    await writeFile(pending,original);await f.manager.recover(publication.requestId,saved.configuration.hash);
    assert.equal((await f.manager.current())!.hash,saved.configuration.hash);
  }finally{await f.close()}
});

test("model settings HTTP is authenticated and metadata-only; registration cannot spoof catalog or start a model",async()=>{
  const f=await fixture();const current=(await f.manager.current())!,auth={token:"model-registry-http"};let legacy=false,catalogReads=0;
  const taskDirectory=join(f.vault,"80_Tasks"),beforeTasks=await readdir(taskDirectory);
  const beforeTemplate=await readFile(join(taskDirectory,"template.md"));
  const handler=createProjectSetupHttp(f.manager.setup,auth,()=>({legacyConfigured:legacy,active:false,bootHash:current.hash}),f.manager,
    ()=>{catalogReads++;return [modelCatalog()]});
  const server=createServer((req,res)=>{void handler(req,res,new URL(req.url!,"http://127.0.0.1")).then(done=>{if(!done){res.statusCode=404;res.end()}})});
  await new Promise<void>(r=>server.listen(0,"127.0.0.1",r));const base=`http://127.0.0.1:${(server.address() as {port:number}).port}`;
  const headers={cookie:"ebi_auth="+auth.token,Origin:base,"Content-Type":"application/json"};
  const post=(path:string,value:unknown,h=headers)=>fetch(base+path,{method:"POST",headers:h,body:JSON.stringify(value)});
  try{
    assert.equal((await fetch(base+"/api/setup/models")).status,401);assert.equal(catalogReads,0);
    const result=await(await fetch(base+"/api/setup/models",{headers})).json();assert.equal(result.appliedToExecution,false);
    assert.equal(result.catalogs[0].models[0].model,"synthetic-next-model");
    const change={kind:"register_profile",profile:modelProfile()},body={change,expectedCurrentHash:current.hash};
    assert.equal((await post("/api/setup/configuration-preview",body,{...headers,Origin:"https://untrusted.invalid"})).status,403);
    assert.equal((await post("/api/setup/configuration-preview",{...body,catalogs:[modelCatalog()]})).status,409);
    const preview=await(await post("/api/setup/configuration-preview",body)).json();assert.equal(preview.modelChanges.appliedToExecution,false);
    const saved=await(await post("/api/setup/configuration-save",{...body,expectedHash:preview.configuration.hash,requestId:randomUUID()})).json();
    assert.equal(saved.executionStarted,false);assert.equal(saved.preview.configuration.schema,"negi-project-configuration/2");
    legacy=true;assert.equal((await fetch(base+"/api/setup/models",{headers})).status,409);
    assert.deepEqual(f.calls(),{astra:0,sol:0});assert.deepEqual(await readdir(taskDirectory),beforeTasks);
    assert.deepEqual(await readFile(join(taskDirectory,"template.md")),beforeTemplate);
  }finally{await new Promise<void>(r=>server.close(()=>r()));await f.close()}
});

test("atomic human model choices publish one signed revision, preserve old pins and expose restart admission",async()=>{
  const f=await fixture();const auth={token:"atomic-model-http"};let bootHash=(await f.manager.current())!.hash,versionedModels=false;
  const accountRef=await f.manager.setup.accountReference("openai","private-model-choice-fixture");
  const catalog=savedSetupCodexCatalog(modelCatalog().models,modelCatalog().observedAt,accountRef);
  const originalSetup=await readFile(join(f.manager.setup.root,"setup.json")),originalSpec=await readFile(f.spec),originalTasks=await readdir(join(f.vault,"80_Tasks"));
  const handler=createProjectSetupHttp(f.manager.setup,auth,()=>({legacyConfigured:false,active:true,bootHash,versionedModels}),f.manager,()=>[catalog]);
  const server=createServer((req,res)=>{void handler(req,res,new URL(req.url!,"http://127.0.0.1")).then(done=>{if(!done){res.statusCode=404;res.end()}})});
  await new Promise<void>(r=>server.listen(0,"127.0.0.1",r));const base=`http://127.0.0.1:${(server.address() as {port:number}).port}`;
  const headers={cookie:"ebi_auth="+auth.token,Origin:base,"Content-Type":"application/json"};
  const post=(path:string,body:unknown,h=headers)=>fetch(base+path,{method:"POST",headers:h,body:JSON.stringify(body)});
  const models=async()=>{const r=await fetch(base+"/api/setup/models",{headers});assert.equal(r.status,200);return r.json()};
  const choose=async(role:string,effort:string,scope={kind:"global"})=>{
    const before=(await f.manager.current())!,change={kind:"select_model",selection:{scope,role,choice:{kind:"catalog",catalogHash:catalog.hash,model:catalog.models[0].model,effort}}};
    const body={change,expectedCurrentHash:before.hash},response=await post("/api/setup/configuration-preview",body);assert.equal(response.status,200);
    const p=await response.json();assert.equal(p.configuration.version,before.version+1);assert.equal(p.modelChanges.registered.length,1);assert.equal(p.modelChanges.bindings,true);assert.equal(p.modelChanges.appliedToExecution,false);
    assert.equal((await post("/api/setup/configuration-save",{...body,expectedHash:p.configuration.hash,requestId:randomUUID()},{...headers,Origin:"https://untrusted.invalid"})).status,403);
    const saved=await post("/api/setup/configuration-save",{...body,expectedHash:p.configuration.hash,requestId:randomUUID()});assert.equal(saved.status,200);assert.equal((await saved.json()).executionStarted,false);
    assert.equal((await post("/api/setup/configuration-preview",body)).status,409);return p;
  };
  try{
    assert.equal((await fetch(base+"/api/setup/models")).status,401);
    assert.equal((await models()).runtime.status,"unavailable");
    await choose("coordinator","future-effort");await choose("implementer","future-effort");
    assert.equal((await models()).runtime.status,"restart-required");
    bootHash=(await f.manager.current())!.hash;versionedModels=true;
    const ready=await models();assert.equal(ready.runtime.status,"ready");assert.equal(ready.appliedToExecution,true);
    const old=await f.manager.resolveTaskModelSettings({configurationHash:bootHash,projectId:f.settings.id},[catalog]),bytes=JSON.stringify(old);
    await choose("implementer","medium");const pending=await models();assert.equal(pending.appliedToExecution,false);assert.equal(pending.runtime.status,"restart-required");
    assert.equal(pending.runtime.loaded[0].roles.implementer.profile.effort,"future-effort");assert.equal(pending.runtime.selected[0].roles.implementer.profile.effort,"medium");
    assert.equal(JSON.stringify(old),bytes);await assert.rejects(f.manager.resolveTaskModelSettings({configurationHash:bootHash,projectId:f.settings.id},[catalog]),/設定を保存済み/);
    const reopened=await LocalProjectConfiguration.open(f.manager.setup);bootHash=(await reopened.current())!.hash;
    const pin=old.roles.implementer.profile,change={kind:"select_model",selection:{scope:{kind:"global"},role:"implementer",choice:{kind:"profile",profileId:pin.id,profileVersion:pin.version,profileHash:pin.hash}}};
    const p=await reopened.preview(change,bootHash,[catalog]);assert.deepEqual(p.modelChanges!.registered,[]);
    await reopened.save(p.change,bootHash,p.configuration.hash,randomUUID(),[catalog]);
    bootHash=(await reopened.current())!.hash;assert.equal((await models()).runtime.selected[0].roles.implementer.profile.hash,pin.hash);
    assert.deepEqual(await readFile(join(f.manager.setup.root,"setup.json")),originalSetup);assert.deepEqual(await readFile(f.spec),originalSpec);
    assert.deepEqual(await readdir(join(f.vault,"80_Tasks")),originalTasks);assert.deepEqual(f.calls(),{astra:0,sol:0});
  }finally{await new Promise<void>(r=>server.close(()=>r()));await f.close()}
});

test("resident coordinator constraints reject initial migration, alternate saved roles and a changed publication preview",async()=>{
  const f=await fixture(),auth={token:"resident-model-http"},initial=(await f.manager.current())!;
  const accountRef=await f.manager.setup.accountReference("openai","private-resident-guard-fixture"),catalog=savedSetupCodexCatalog([
    {model:f.settings.astra.model,efforts:[f.settings.astra.effort,"future-effort"],inputModalities:["text"]},
    {model:"alternate-worker",efforts:["medium"],inputModalities:["text"]}
  ],modelCatalog().observedAt,accountRef);
  let constraint:{state:"none"}|{state:"held"}|{state:"registered";model:string;effort:string;providerId:string}={state:"registered",model:f.settings.astra.model,effort:f.settings.astra.effort,providerId:"openai"};
  const handler=createProjectSetupHttp(f.manager.setup,auth,()=>({legacyConfigured:false,active:true,bootHash:initial.hash}),f.manager,()=>[catalog],async()=>constraint);
  const server=createServer((req,res)=>{void handler(req,res,new URL(req.url!,"http://127.0.0.1")).then(done=>{if(!done){res.statusCode=404;res.end()}})});
  await new Promise<void>(r=>server.listen(0,"127.0.0.1",r));const base=`http://127.0.0.1:${(server.address() as {port:number}).port}`;
  const headers={cookie:"ebi_auth="+auth.token,Origin:base,"Content-Type":"application/json"},post=(path:string,body:unknown)=>fetch(base+path,{method:"POST",headers,body:JSON.stringify(body)});
  const selection=(role:string,model:string,effort:string)=>({kind:"select_model",selection:{scope:{kind:"global"},role,choice:{kind:"catalog",catalogHash:catalog.hash,model,effort}}});
  try{
    assert.equal((await post("/api/setup/configuration-preview",{change:selection("coordinator","alternate-worker","medium"),expectedCurrentHash:initial.hash})).status,409);
    assert.equal((await f.manager.current())!.hash,initial.hash,"V1 resident exists before any registry binding");
    for(const [role,model,effort] of [["coordinator",f.settings.astra.model,f.settings.astra.effort],["implementer","alternate-worker","medium"]]){
      const before=(await f.manager.current())!,body={change:selection(role,model,effort),expectedCurrentHash:before.hash},r=await post("/api/setup/configuration-preview",body);assert.equal(r.status,200);const p=await r.json();
      assert.equal((await post("/api/setup/configuration-save",{...body,expectedHash:p.configuration.hash,requestId:randomUUID()})).status,200);
    }
    const current=(await f.manager.current())!;if(current.schema!=="negi-project-configuration/2")throw Error("registry missing");
    const worker=current.modelRegistry.profiles.find(p=>p.model==="alternate-worker")!,pin={profileId:worker.id,profileVersion:worker.version,profileHash:worker.hash};
    for(const change of [{kind:"select_model",selection:{scope:{kind:"global"},role:"coordinator",choice:{kind:"profile",...pin}}},{kind:"set_role_binding",binding:{scope:{kind:"project",projectId:f.settings.id},role:"coordinator",...pin}}])
      assert.equal((await post("/api/setup/configuration-preview",{change,expectedCurrentHash:current.hash})).status,409);
    constraint={state:"none"};const change=selection("coordinator","alternate-worker","medium"),body={change,expectedCurrentHash:current.hash};
    const p=await(await post("/api/setup/configuration-preview",body)).json();constraint={state:"registered",model:f.settings.astra.model,effort:f.settings.astra.effort,providerId:"openai"};
    const requestId=randomUUID(),before=await readdir(join(f.manager.setup.root,"configuration-revisions"));
    assert.equal((await post("/api/setup/configuration-save",{...body,expectedHash:p.configuration.hash,requestId})).status,409);
    assert.deepEqual(await readdir(join(f.manager.setup.root,"configuration-revisions")),before);
    await assert.rejects(readFile(join(f.manager.setup.root,"configuration-approvals",requestId+".json")),{code:"ENOENT"});
    assert.equal((await f.manager.current())!.hash,current.hash);assert.deepEqual(f.calls(),{astra:0,sol:0});
    const visible=await(await fetch(base+"/api/setup/models",{headers})).json();assert.deepEqual(visible.coordinatorConstraint,constraint);
  }finally{await new Promise<void>(r=>server.close(()=>r()));await f.close()}
});

test("settings revisions preserve approved Task configuration; retire old drafts and never replay on restart",async()=>{
  const f=await fixture();let tasks:LocalTaskService|undefined;try{
    const first=(await f.manager.current())!,b=await f.manager.startup(first);tasks=await LocalTaskService.open(b.tasks,f.runtime);
    const authoring=await LocalTaskAuthoringService.open(b.authoring,tasks),admit=<T>(op:()=>Promise<T>)=>f.manager.admit(first.hash,op);
    tasks.bindConfigurationAdmission(admit);authoring.bindConfigurationAdmission(admit);
    const approved=await authoring.propose(f.settings.id,f.fields,origin),registered=await authoring.finalize(approved.id,approved.hash,randomUUID());
    const stale=await authoring.propose(f.settings.id,{...f.fields,title:"旧設定の未承認案"},{...origin,callId:"second"});
    const pinned=await tasks.snapshot(registered.runId!),configBytes=await readFile(join(f.manager.setup.root,"authoring","approvals",JSON.parse(await readFile(join(f.manager.setup.root,"authoring","runs",registered.runId!,"approval.json"),"utf8")).requestId+".json"));
    const saved=await publish(f,{kind:"upsert",settings:{...f.settings,title:"新しい表示名",sol:{...f.settings.sol,effort:"high"}}});
    assert.equal(saved.configuration.version,2);assert.notEqual(saved.configuration.projects[0].executionId,f.settings.id);
    await assert.rejects(authoring.finalize(stale.id,stale.hash,randomUUID()),/再起動/);
    await assert.rejects(tasks.start(pinned.id,pinned.configSha256,randomUUID(),requestOrigin),/再起動/);
    await assert.rejects(tasks.masterTurnAdmission("master").reserve({cwd:f.repo,model:f.config.astra.model,effort:f.config.astra.effort,threadId:"master",text:"new request"}),/再起動/);
    assert.equal((await tasks.snapshot(pinned.id)).status,pinned.status);assert.equal((await authoring.list()).length,2);
    await tasks.close();const next=await f.manager.startup(saved.configuration);tasks=await LocalTaskService.open(next.tasks,f.runtime);
    const restored=await LocalTaskAuthoringService.open(next.authoring,tasks);
    assert.equal(restored.listProfiles().length,1);assert.equal((await tasks.snapshot(pinned.id)).configSha256,pinned.configSha256);
    assert.equal((await restored.list()).find(d=>d.id===approved.id)!.status,"registered");
    const retired=(await restored.list()).find(d=>d.id===stale.id)!;assert.equal(retired.status,"attention");assert.equal(retired.canFinalize,false);
    await assert.rejects(restored.finalize(stale.id,stale.hash,randomUUID()),/retired/);
    await assert.rejects(restored.propose(f.settings.id,f.fields,{...origin,callId:"retired"}),/retired/);
    await tasks.close();tasks=await LocalTaskService.open(next.tasks,f.runtime);
    const missing=structuredClone(next.authoring);missing.profiles=missing.profiles.filter(p=>p.id!==f.settings.id);
    await assert.rejects(LocalTaskAuthoringService.open(missing,tasks),/missing/);
    assert.deepEqual(await readFile(join(f.manager.setup.root,"authoring","approvals",JSON.parse(await readFile(join(f.manager.setup.root,"authoring","runs",registered.runId!,"approval.json"),"utf8")).requestId+".json")),configBytes);
    assert.deepEqual(f.calls(),{astra:0,sol:0});assert.equal(git(f.repo,["status","--porcelain"]),"");
  }finally{await tasks?.close();await f.close()}
});

test("multiple projects share one scheduler, planner changes are explicit, archive and restore publish new versions",async()=>{
  const f=await fixture(),second=await setup();await second.tasks.close();let tasks:LocalTaskService|undefined;
  try{
    const s={...f.settings,id:"project-b",title:"プロジェクトB",repository:second.repo,vault:second.vault};
    const added=await publish(f,{kind:"upsert",settings:s});assert.equal(added.configuration.projects.length,2);
    const changed=await publish(f,{kind:"upsert",settings:{...s,astra:{...s.astra,effort:"high"}}});
    assert.deepEqual(changed.affected,["docs-project","project-b"]);
    assert.ok(changed.configuration.projects.every(p=>p.preview.settings.astra.effort==="high"));
    const b=await f.manager.startup(changed.configuration);tasks=await LocalTaskService.open(b.tasks,f.runtime);
    const authoring=await LocalTaskAuthoringService.open(b.authoring,tasks);assert.equal(authoring.listProfiles().length,2);
    assert.equal(new Set(b.authoring.profiles.map(p=>p.config.schedulerPath)).size,1);
    const archived=await publish(f,{kind:"archive",id:s.id});assert.equal(archived.configuration.projects.length,1);
    await assert.rejects(publish(f,{kind:"upsert",settings:{...s,id:"project-b-alias"}}),/reserved/);
    await assert.rejects(publish(f,{kind:"archive",id:f.settings.id}));
    const restored=await publish(f,{kind:"restore",version:2});assert.equal(restored.configuration.version,5);assert.equal(restored.configuration.projects.length,2);
    assert.ok(restored.configuration.projects.every(p=>p.preview.settings.astra.effort==="medium"));
    assert.ok(restored.configuration.projects.every(p=>!added.configuration.projects.some(old=>old.executionId===p.executionId)));
    assert.equal((await f.manager.history()).length,5);assert.deepEqual(f.calls(),{astra:0,sol:0});
  }finally{await tasks?.close();await second.close();await f.close()}
});

test("partial or missing publication holds admission; only exact signed complete pending bytes can be recovered",async()=>{
  const f=await fixture();try{
    const first=(await f.manager.current())!,saved=await publish(f,{kind:"upsert",settings:{...f.settings,title:"保存途中の版"}});
    const final=join(f.manager.setup.root,"configuration-revisions","00002.json"),pending=join(f.manager.setup.root,"configuration-revisions","00002.pending.json"),bytes=await readFile(final,"utf8");
    const request=JSON.parse(bytes).requestId;
    await rename(final,pending);await assert.rejects(f.manager.current());await assert.rejects(f.manager.admit(first.hash,async()=>true));
    assert.equal((await f.manager.recovery())!.preview.configuration.hash,saved.configuration.hash);
    await assert.rejects(f.manager.recover(request,"f".repeat(64)));
    const writerPath=join(f.manager.setup.root,"configuration-writer.lock"),writer={schema:"negi-configuration-writer/1",pid:process.pid,owner:randomUUID(),createdAt:new Date().toISOString(),
      operation:{domain:"project-configuration",requestId:request,hash:saved.configuration.hash}};
    await writeFile(writerPath,JSON.stringify(writer));await assert.rejects(f.manager.recover(request,saved.configuration.hash),/still live/);
    assert.deepEqual(JSON.parse(await readFile(writerPath,"utf8")),writer);
    const child=spawn(process.execPath,["-e","process.exit(0)"],{windowsHide:true,stdio:"ignore"});await new Promise<void>((resolve,reject)=>{child.once("exit",()=>resolve());child.once("error",reject)});
    assert.throws(()=>process.kill(child.pid!,0));
    for(const held of [{...writer,pid:child.pid,operation:{...writer.operation,domain:"vault-initialization"}},
      {...writer,pid:child.pid,operation:{...writer.operation,requestId:randomUUID()}},
      {schema:writer.schema,pid:child.pid,owner:writer.owner,createdAt:writer.createdAt}]){
      const bytes=JSON.stringify(held);await writeFile(writerPath,bytes);await assert.rejects(f.manager.recover(request,saved.configuration.hash));
      assert.equal(await readFile(writerPath,"utf8"),bytes);
    }
    await writeFile(writerPath,JSON.stringify({...writer,pid:child.pid}));
    assert.equal((await f.manager.recover(request,saved.configuration.hash)).hash,saved.configuration.hash);
    assert.equal((await f.manager.recover(request,saved.configuration.hash)).hash,saved.configuration.hash);
    // Crash after removing pending, before final writer cleanup: signed final
    // still authorizes only its own exact dead operation writer.
    const finalizedWriter=JSON.stringify({...writer,pid:child.pid});await writeFile(writerPath,finalizedWriter);
    await assert.rejects(f.manager.recover(randomUUID(),saved.configuration.hash));assert.equal(await readFile(writerPath,"utf8"),finalizedWriter);
    assert.equal((await f.manager.recover(request,saved.configuration.hash)).hash,saved.configuration.hash);await assert.rejects(readFile(writerPath));
    // Crash after the final hardlink, before removing the pending name.
    await copyFile(final,pending);assert.equal((await f.manager.recovery())!.published,true);
    await f.manager.recover(request,saved.configuration.hash);
    // A lost tail cannot silently reactivate the previous settings or reuse version 2.
    await unlink(final);await assert.rejects(f.manager.current());await assert.rejects(f.manager.admit(first.hash,async()=>true));
    await assert.rejects(f.manager.preview({kind:"upsert",settings:{...f.settings,title:"別の版"}},first.hash));await writeFile(final,bytes);
    await rename(final,pending);await writeFile(pending,"{");await assert.rejects(f.manager.recovery());await assert.rejects(f.manager.recover(request,saved.configuration.hash));
    await writeFile(pending,bytes);await f.manager.recover(request,saved.configuration.hash);
    await writeFile(writerPath,"unknown owner\n");assert.equal(await f.manager.writerHeld(),true);
    await assert.rejects(f.manager.startup(saved.configuration),/writer requires reconciliation/);
    assert.equal(await readFile(writerPath,"utf8"),"unknown owner\n");await unlink(writerPath);
  }finally{await f.close()}
});

test("historical execution versions do not count against the twenty active project limit",async()=>{
  const f=await fixture();let tasks:LocalTaskService|undefined;try{
    const c=(await f.manager.current())!,old=c.projects[0].preview;
    const entries=Array.from({length:22},(_,i)=>({id:i===0?f.settings.id:'historical-'+i,preview:old,active:i===21}));
    const bundle=await f.manager.setup.runtimeProfiles(entries);tasks=await LocalTaskService.open(bundle.tasks,f.runtime);
    const service=await LocalTaskAuthoringService.open(bundle.authoring,tasks);
    assert.equal(service.integrationConfiguration().profiles.length,22);assert.deepEqual(service.listProfiles().map(p=>p.id),['historical-21']);
    await assert.rejects(LocalTaskAuthoringService.open({...bundle.authoring,profiles:bundle.authoring.profiles.map(p=>({...p,active:true}))},tasks),/Active project limit/);
  }finally{await tasks?.close();await f.close()}
});

test("settings save holds future starts while an existing Task remains visible and stoppable",async()=>{
  const f=await fixture(()=>[{requirement:"runtime available",program:process.execPath,args:["-e","setTimeout(()=>{},5000)"],timeoutMs:10000}]);
  let tasks:LocalTaskService|undefined;try{
    const c=(await f.manager.current())!,b=await f.manager.startup(c);tasks=await LocalTaskService.open(b.tasks,f.runtime);
    const authoring=await LocalTaskAuthoringService.open(b.authoring,tasks),admit=<T>(op:()=>Promise<T>)=>f.manager.admit(c.hash,op);
    tasks.bindConfigurationAdmission(admit);authoring.bindConfigurationAdmission(admit);
    const draft=await authoring.propose(f.settings.id,f.fields,origin),ready=await authoring.finalize(draft.id,draft.hash,randomUUID());
    const first=await tasks.snapshot(ready.runId!);await tasks.start(first.id,first.configSha256,randomUUID(),requestOrigin);
    const deadline=Date.now()+30000;while((await tasks.snapshot(first.id)).status==="queued"){assert.ok(Date.now()<deadline);await new Promise(r=>setTimeout(r,20));}
    await publish(f,{kind:"upsert",settings:{...f.settings,title:"次の条件"}});
    const running=await tasks.snapshot(first.id);assert.equal(running.live,true);assert.equal(running.canStop,true);
    const stopped=await tasks.stop(first.id,first.configSha256);assert.equal(stopped.stopRequested,true);
    assert.equal((await authoring.list()).find(d=>d.id===draft.id)!.status,"registered");assert.deepEqual(f.calls(),{astra:0,sol:1});
  }finally{await tasks?.close();await f.close()}
});

test("CAS, changed references, identity retargeting, reused approvals and tampering cannot publish settings",async()=>{
  const f=await fixture();try{
    const current=(await f.manager.current())!,change={kind:"upsert" as const,settings:{...f.settings,title:"改訂"}},p=await f.manager.preview(change,current.hash),request=randomUUID();
    const spec=await readFile(f.spec,"utf8");await writeFile(f.spec,spec+"Changed\n");await assert.rejects(f.manager.save(p.change,current.hash,p.configuration.hash,request));await writeFile(f.spec,spec);
    const saved=await f.manager.save(p.change,current.hash,p.configuration.hash,request);
    assert.deepEqual(await f.manager.save(p.change,current.hash,p.configuration.hash,request),saved);
    await assert.rejects(f.manager.save({...p.change,settings:f.settings},current.hash,p.configuration.hash,request));
    await assert.rejects(f.manager.preview({kind:"upsert",settings:{...f.settings,title:"stale"}},current.hash));
    await assert.rejects(publish(f,{kind:"upsert",settings:{...f.settings,project:"retarget"}}));
    await assert.rejects(publish(f,{kind:"upsert",settings:{...f.settings,id:"duplicate"}}));
    const path=join(f.manager.setup.root,"configuration-revisions","00002.json"),bytes=await readFile(path,"utf8"),raw=JSON.parse(bytes);raw.preview.configuration.projects[0].preview.settings.title="forged";
    await writeFile(path,JSON.stringify(raw));await assert.rejects(f.manager.current());await assert.rejects(f.manager.startup(saved.configuration));await writeFile(path,bytes);
    assert.equal((await f.manager.current())!.hash,saved.configuration.hash);
  }finally{await f.close()}
});

test("settings publication cannot race confirmed Master startup or new-intent admission",async()=>{
  const f=await fixture();try{
    const current=(await f.manager.current())!,p=await f.manager.preview({kind:"upsert",settings:{...f.settings,title:"次版"}},current.hash);
    let release!:()=>void,entered!:()=>void;const waiting=new Promise<void>(r=>release=r),inside=new Promise<void>(r=>entered=r);
    let state="stopped",launches=0;
    const session={get state(){return state},async start(){launches++;state="starting";entered();await waiting;state="idle"},async stop(){state="stopped"}} as unknown as MasterSession;
    const startup=f.manager.admit(current.hash,()=>startConfirmedSetupMaster(session));await inside;
    await assert.rejects(f.manager.save(p.change,current.hash,p.configuration.hash,randomUUID()),/EEXIST/);
    assert.equal((await f.manager.current())!.hash,current.hash);assert.equal(state,"starting");release();await startup;assert.equal(state,"idle");
    await f.manager.save(p.change,current.hash,p.configuration.hash,randomUUID());let dispatched=false;
    await assert.rejects(f.manager.admit(current.hash,()=>startConfirmedSetupMaster(session)));assert.equal(launches,1);
    await assert.rejects(f.manager.admit(current.hash,async()=>{dispatched=true}));assert.equal(dispatched,false);
  }finally{await f.close()}
});

test("holding dirty projects keeps clean execution IDs and rejects a changed selection before publication",async()=>{
  const f=await fixture(),second=await setup(),third=await setup();
  await second.tasks.close();await third.tasks.close();
  try{
    for(const [id,project] of [["project-b",second],["project-c",third]] as const)
      await publish(f,{kind:"upsert",settings:{...f.settings,id,title:id,repository:project.repo,vault:project.vault}});
    const original=(await f.manager.current())!,change={kind:"hold_dirty",scope:"active"};
    const preview=()=>f.manager.preview(change,original.hash);
    await assert.rejects(preview,/変更はありません/);
    const untracked=join(second.repo,"draft.txt"),tracked=join(third.repo,"docs","base.txt"),late=join(f.repo,"late.txt");
    git(second.repo,["config","status.showUntrackedFiles","no"]);
    await writeFile(untracked,"keep");
    const stale=await preview();
    await writeFile(tracked,"edited");
    await assert.rejects(f.manager.save(change,original.hash,stale.configuration.hash,randomUUID()),/changed before approval/);
    await writeFile(late,"late");
    await assert.rejects(preview,/全案件/);
    await unlink(late);
    assert.deepEqual(await f.manager.current(),original);
    const result=await publish(f,change);
    assert.deepEqual(result.affected,["project-b","project-c"]);
    assert.deepEqual(result.configuration.projects,original.projects.filter(p=>p.id===f.settings.id));
    const runtime=await f.manager.startup(result.configuration);
    assert.equal(runtime.executionRuntimeAvailable,true);
    assert.deepEqual(runtime.authoring.profiles.filter(p=>p.active).map(p=>p.repository),[f.repo]);
    assert.equal(await readFile(untracked,"utf8"),"keep");
    assert.equal(await readFile(tracked,"utf8"),"edited");
    await assert.rejects(publish(f,{kind:"restore",version:original.version}),/clean committed baseline/);
    await writeFile(late,"later change");
    assert.equal((await f.manager.startup(result.configuration,{allowDirtyHistory:true})).executionRuntimeAvailable,false);
    await unlink(late);await unlink(untracked);await writeFile(tracked,"base\n");
    const restored=await publish(f,{kind:"restore",version:original.version});
    assert.equal(restored.configuration.projects.length,3);
    assert.deepEqual(f.calls(),{astra:0,sol:0});
  }finally{await third.close();await second.close();await f.close()}
});

test("dirty selection remains informational when coordinator history is held, including a hold after preview",async()=>{
  const f=await fixture(),second=await setup();await second.tasks.close();
  const auth={token:"project-selection-http"};
  let held=true;
  const handler=createProjectSetupHttp(f.manager.setup,auth,()=>({legacyConfigured:false,active:false}),
    f.manager,()=>[],async()=>held?{state:"held"}:{state:"none"});
  const server=createServer((req,res)=>{void handler(req,res,new URL(req.url!,"http://127.0.0.1"))});
  try{
    const {configuration}=await publish(f,{kind:"upsert",settings:{...f.settings,id:"project-b",repository:second.repo,vault:second.vault}});
    await writeFile(join(second.repo,"private.txt"),"untouched");
    await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
    const base="http://127.0.0.1:"+(server.address() as {port:number}).port;
    const post=(action:string,options={})=>fetch(base+"/api/setup/configuration-"+action,{method:"POST",
      headers:{cookie:"ebi_auth="+auth.token,Origin:base,"Content-Type":"application/json"},
      body:JSON.stringify({change:{kind:"hold_dirty",scope:"active"},expectedCurrentHash:configuration.hash,...options})});
    const blocked=await post("preview");
    assert.equal(blocked.status,409);
    const info=await blocked.json();
    assert.deepEqual(Object.keys(info),["error"]);
    assert.match(info.error,/継続候補（1件） docs-project。保留候補（1件） project-b。統括/);
    assert.ok(!info.error.includes(second.repo)&&!info.error.includes("private.txt"));
    held=false;
    const preview=await post("preview");assert.equal(preview.status,200);
    const expectedHash=(await preview.json()).configuration.hash;
    held=true;
    const rejected=await post("save",{expectedHash,requestId:randomUUID()});
    assert.equal(rejected.status,409);assert.match((await rejected.json()).error,/保存できません/);
    assert.deepEqual(await f.manager.current(),configuration);
    assert.equal(await readFile(join(second.repo,"private.txt"),"utf8"),"untouched");
  }finally{server.close();await second.close();await f.close()}
});

test("scheduler replay shares only authenticated historical reads per pass and closes independently",async t=>{
  const f=await fixture();
  try{
    const current=(await f.manager.current())!;
    const lookup=()=>f.manager.historicalProjectRevision(current);
    const reads=t.mock.method(f.manager.setup,"current");
    let stale!:RegistrationReader;
    for(let pass=0;pass<2;pass++){
      await withRegistrationHistory(async observe=>{
        stale=observe;
        await Promise.all(Array.from({length:33},()=>observe(async()=>{
          for(let i=0;i<8;i++){
            const revision=(await lookup())!;
            assert.equal(revision.hash,current.hash);
            Object.assign(revision,{hash:"changed"});
          }
        })));
      });
      assert.throws(()=>stale(lookup),/expired/);
    }
    assert.equal(reads.mock.callCount(),4);
    assert.deepEqual(await lookup(),current);
    assert.equal(reads.mock.callCount(),5);
    await assert.rejects(withRegistrationHistory(async observe=>{
      await observe(lookup);
      await publish(f,{kind:"upsert",settings:{...f.settings,title:"Changed title"}});
      assert.notEqual((await observe(()=>f.manager.current()))!.hash,current.hash);
    }),/configuration changed/);
  }finally{await f.close()}
});

test("scheduler replay rejects a damaged signed setup on closing read",async()=>{
  const f=await fixture();
  try{
    const current=(await f.manager.current())!;
    const file=join(f.manager.setup.root,"setup.json"),bytes=await readFile(file);
    try{
      await assert.rejects(withRegistrationHistory(async observe=>{
        await observe(()=>f.manager.historicalProjectRevision(current));
        await writeFile(file,"{}");
      }));
    }finally{await writeFile(file,bytes)}
  }finally{await f.close()}
});
