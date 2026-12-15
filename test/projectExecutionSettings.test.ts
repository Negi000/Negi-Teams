import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { readFile, readdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { LocalProjectSetup } from "../src/server/orchestration/projectSetup.ts";
import { LocalProjectConfiguration } from "../src/server/orchestration/projectConfiguration.ts";
import { createProjectSetupHttp } from "../src/server/orchestration/projectSetupHttp.ts";
import { configurationPreviewSha256 } from "../src/server/orchestration/savedProjectConfigurationEvidence.ts";
import { createExecutionSettings, type ExecutionSettings } from "../src/server/orchestration/executionSettings.ts";
import { createTypedExecutionProfile } from "../src/server/orchestration/providerExecutionContract.ts";
import { createExecutionRoleBinding } from "../src/server/orchestration/executionAssignment.ts";
import { typedInvocationFixture } from "./helpers/providerInvocationFixture.ts";
import { setup } from "./helpers/taskAuthoringFixture.ts";
import { indexedStartupFixture } from "./helpers/indexedStartupFixture.ts";
import { savedSetupCodexCatalog } from "../src/server/orchestration/modelRegistry.ts";
import { backupSavedStorage, restoreBackupArchive } from "../src/server/orchestration/storageBackupArchive.ts";
import { withReadOnlyArchive } from "../src/server/orchestration/storageArchiveSession.ts";
import { readArchivedProjectConfigurationEvidence } from "../src/server/orchestration/archivedProjectConfiguration.ts";

const ref=(v:{id:string;version:number;hash:string})=>({id:v.id,version:v.version,hash:v.hash});
function settings(parameters:Record<string,string>={}){
  const f=typedInvocationFixture({parameters}),binding=f.assignment.roles[0].binding;
  return {catalog:f.catalog,settings:createExecutionSettings({version:1,previousSettingsHash:null,roles:[f.role],profiles:[f.profile],bindings:[binding],
    workflows:[f.assignment.workflow],policies:[f.assignment.policy],catalogs:[f.catalog],selectedBindings:[ref(binding)],
    selections:[{scope:{kind:"global"},planner:ref(f.role),workflow:ref(f.assignment.workflow),policy:ref(f.assignment.policy)}]})};
}
async function fixture(){const f=await setup();await f.tasks.close();
  const project=await LocalProjectSetup.open(join(f.root,"settings"),[f.repo]);
  const input={id:"docs-project",title:"設定公開の隔離fixture",project:"fixture",repository:f.repo,vault:f.vault,executable:process.execPath,
    allowedPaths:["docs"],astra:f.config.astra,sol:f.config.sol,verification:f.config.verification,maxAttempts:1,timeLimitMinutes:5};
  const preview=await project.preview(input);await project.save(preview.settings,preview.hash,randomUUID());
  return {...f,manager:await LocalProjectConfiguration.open(project)};
}
async function prepare(manager:LocalProjectConfiguration,value:ExecutionSettings){
  const current=(await manager.current())!,catalogs=value.catalogs;
  const preview=await manager.preview({kind:"prepare_execution_settings",settings:value},current.hash,[],catalogs);
  return {current,preview,approval:{previewSha256:configurationPreviewSha256(preview),settingsHash:value.hash,catalogs}};
}
async function anchors(manager:LocalProjectConfiguration){
  const rows:{name:string;bytes:string}[]=[];
  for(const folder of ["configuration-revisions","configuration-approvals"])for(const name of (await readdir(join(manager.setup.root,folder))).sort())
    rows.push({name:folder+"/"+name,bytes:(await readFile(join(manager.setup.root,folder,name))).toString("base64")});
  return rows;
}

test("signed five-setting publication binds the reviewed preview, retains V2 registry and resolves exact staged source",async()=>{
  const f=await fixture();try{
    const typed=settings(),catalog=savedSetupCodexCatalog([f.config.astra,f.config.sol].map(p=>({model:p.model,efforts:[p.effort],inputModalities:["text"]})),typed.catalog.observedAt,typed.catalog.accountRef);
    for(const role of ["coordinator","implementer"] as const){
      const current=(await f.manager.current())!,model=role==="coordinator"?f.config.astra:f.config.sol;
      const p=await f.manager.preview({kind:"select_model",selection:{scope:{kind:"global"},role,choice:{kind:"catalog",catalogHash:catalog.hash,model:model.model,effort:model.effort}}},current.hash,[catalog]);
      await f.manager.save(p.change,current.hash,p.configuration.hash,randomUUID(),[catalog]);
    }
    const original=(await f.manager.current())!,initialBytes=await readFile(join(f.manager.setup.root,"setup.json")),before=await anchors(f.manager);
    const a=await prepare(f.manager,typed.settings),b=await prepare(f.manager,settings({effort:"low"}).settings);
    assert.equal(a.preview.configuration.hash,b.preview.configuration.hash);assert.notEqual(a.approval.previewSha256,b.approval.previewSha256);
    await assert.rejects(f.manager.save(b.preview.change,b.current.hash,b.preview.configuration.hash,randomUUID(),[],undefined,a.approval),/preview changed/);
    assert.deepEqual(await anchors(f.manager),before);
    await assert.rejects(f.manager.save(a.preview.change,a.current.hash,a.preview.configuration.hash,randomUUID()),/preview approval required/);
    const requestId=randomUUID(),saved=await f.manager.save(a.preview.change,a.current.hash,a.preview.configuration.hash,requestId,[],undefined,a.approval);
    assert.equal(saved.configuration.schema,"negi-project-configuration/2");assert.equal(saved.executionSettingsChanges!.appliedToExecution,false);
    assert.deepEqual(saved.configuration.projects,original.projects);
    if(original.schema!=="negi-project-configuration/2"||saved.configuration.schema!=="negi-project-configuration/2")throw Error("V2 fixture required");
    assert.deepEqual(saved.configuration.modelRegistry,original.modelRegistry);
    const savedAnchors=await anchors(f.manager),raw=structuredClone(typed.settings);raw.catalogs.reverse();raw.roles.reverse();
    assert.deepEqual(await f.manager.save({kind:"prepare_execution_settings",settings:raw},a.current.hash,saved.configuration.hash,requestId,[],undefined,{...a.approval,catalogs:[]}),saved);
    assert.deepEqual(await anchors(f.manager),savedAnchors);
    const view=await f.manager.executionSettingsView(),source=view.current!.source;
    assert.equal(source.requestId,requestId);assert.equal(source.settingsHash,typed.settings.hash);assert.equal(source.previewSha256,a.approval.previewSha256);
    const resolved=await f.manager.resolveSavedExecutionSettings({configurationHash:saved.configuration.hash,projectId:"docs-project",source});
    assert.equal(resolved.settingsHash,typed.settings.hash);assert.equal(resolved.appliedToExecution,false);assert.deepEqual(resolved.catalogs,[typed.catalog]);
    await assert.rejects(f.manager.resolveSavedExecutionSettings({configurationHash:saved.configuration.hash,projectId:"docs-project",source:{...source,previewSha256:"9".repeat(64)}}),/signed source differs/);
    const oldPins=await f.manager.resolveTaskModelSettings({configurationHash:saved.configuration.hash,projectId:"docs-project"},[catalog]);
    assert.equal(oldPins.roles.implementer.profile.model,f.config.sol.model);assert.notEqual(oldPins.roles.implementer.profile.model,typed.settings.profiles[0].model);
    assert.deepEqual(await readFile(join(f.manager.setup.root,"setup.json")),initialBytes);assert.deepEqual(f.calls(),{astra:0,sol:0});
    for(const old of before)assert.deepEqual(savedAnchors.find(row=>row.name===old.name),old);
  }finally{await f.close();}
});

test("staged history survives unrelated restore, completed reply loss and signed pending recovery without reinterpretation",async()=>{
  const f=await fixture();try{
    const value=settings(),a=await prepare(f.manager,value.settings),id=randomUUID();
    await f.manager.save(a.preview.change,a.current.hash,a.preview.configuration.hash,id,[],undefined,a.approval);
    const path=join(f.manager.setup.root,"configuration-revisions","00002.json"),pending=join(f.manager.setup.root,"configuration-revisions","00002.pending.json");
    await rename(path,pending);await assert.rejects(f.manager.current(),/reconciliation/);
    assert.equal((await f.manager.recovery())!.published,false);
    await assert.rejects(f.manager.save(a.preview.change,a.current.hash,a.preview.configuration.hash,id,[],undefined,a.approval),/reconciliation/);
    assert.equal((await f.manager.recover(id,a.preview.configuration.hash)).hash,a.preview.configuration.hash);
    assert.equal((await f.manager.executionSettingsView()).current!.settings.hash,value.settings.hash);
    const prior=(await f.manager.current())!,upsert=await f.manager.preview({kind:"upsert",settings:{...prior.projects[0].preview.settings,title:"別のプロジェクト表示名"}},prior.hash);
    await f.manager.save(upsert.change,prior.hash,upsert.configuration.hash,randomUUID());
    const old=(await f.manager.current())!,restore=await f.manager.preview({kind:"restore",version:1},old.hash);
    await f.manager.save(restore.change,old.hash,restore.configuration.hash,randomUUID());
    const view=await f.manager.executionSettingsView();assert.equal(view.current!.source.requestId,id);assert.equal(view.current!.settings.hash,value.settings.hash);
    const result=await f.manager.resolveSavedExecutionSettings({configurationHash:view.configurationHash!,projectId:"docs-project",source:view.current!.source});
    assert.equal(result.state,"staged");
    const publication=JSON.parse((await readFile(path)).toString());publication.preview.change.settings.profiles[0].model="tampered-model";
    await writeFile(path,JSON.stringify(publication)+"\n");await assert.rejects(f.manager.executionSettingsView(),/Signed configuration differs/);
    assert.deepEqual(f.calls(),{astra:0,sol:0});
  }finally{await f.close();}
});

test("authenticated HTTP preview/save requires exact review hash and server catalog, and GET reads create no writer",async()=>{
  const f=await fixture(),value=settings();let observations=[value.catalog];
  const api=createProjectSetupHttp(f.manager.setup,{token:"fixture-secret"},()=>({legacyConfigured:false,active:false}),f.manager,()=>[],undefined,null,()=>observations);
  const server=createServer((req,res)=>{void api(req,res,new URL(req.url!,"http://"+req.headers.host));});
  await new Promise<void>(accept=>server.listen(0,"127.0.0.1",accept));const base="http://127.0.0.1:"+(server.address() as {port:number}).port;
  const post=(path:string,body:unknown,authenticated=true,origin=base)=>fetch(base+path,{method:"POST",headers:{"Content-Type":"application/json",Origin:origin,
    ...(authenticated?{Cookie:"ebi_auth=fixture-secret"}:{})},body:JSON.stringify(body)});
  try{
    const current=(await f.manager.current())!,request={settings:value.settings,expectedCurrentHash:current.hash},before=await anchors(f.manager);
    assert.equal((await post("/api/setup/execution-settings-preview",request,false)).status,401);
    assert.equal((await post("/api/setup/execution-settings-preview",request,true,"http://foreign.invalid")).status,403);
    observations=[];assert.equal((await post("/api/setup/execution-settings-preview",request)).status,409);observations=[value.catalog];
    const response=await post("/api/setup/execution-settings-preview",request);assert.equal(response.status,200);const p=await response.json() as {preview:{configuration:{hash:string}};previewSha256:string;settingsHash:string};
    const save={...request,expectedHash:p.preview.configuration.hash,expectedPreviewSha256:p.previewSha256,settingsHash:p.settingsHash,requestId:randomUUID()};
    assert.equal((await post("/api/setup/execution-settings-save",{...save,expectedPreviewSha256:"8".repeat(64)})).status,409);
    assert.deepEqual(await anchors(f.manager),before);
    assert.equal((await post("/api/setup/execution-settings-save",{...save,catalog:value.catalog})).status,409);
    const saved=await post("/api/setup/execution-settings-save",save);assert.equal(saved.status,200);
    const result=await saved.json() as {appliedToExecution:boolean;executionStarted:boolean;providerTurnStarted:boolean};
    assert.deepEqual([result.appliedToExecution,result.executionStarted,result.providerTurnStarted],[false,false,false]);
    const after=await anchors(f.manager);
    for(let i=0;i<2;i++){const state=await fetch(base+"/api/setup/execution-settings",{headers:{Cookie:"ebi_auth=fixture-secret"}});assert.equal(state.status,200);
      assert.equal((await state.json() as {runtime:string}).runtime,"staged");}
    assert.deepEqual(await anchors(f.manager),after);assert.equal(await f.manager.writerHeld(),false);assert.deepEqual(f.calls(),{astra:0,sol:0});
    assert.equal((await post("/api/setup/execution-settings-save",{...save,padding:"x".repeat(400_001)})).status,409);
    assert.deepEqual(await anchors(f.manager),after);
  }finally{await new Promise<void>(accept=>server.close(()=>accept()));await f.close();}
});

test("signed model-only update and offline selection rollback append snapshots while retaining every original source",async()=>{
  const f=await fixture();try{
    const value=settings(),a=await prepare(f.manager,value.settings),id=randomUUID();
    await f.manager.save(a.preview.change,a.current.hash,a.preview.configuration.hash,id,[],undefined,a.approval);
    const old=(await f.manager.executionSettingsView()).current!,original=value.settings,
      {schema:ignoredSchema,state:ignoredState,hash:ignoredHash,...input}=original;
    const prior=original.profiles[0],profile=createTypedExecutionProfile({id:prior.id,version:2,adapterId:prior.adapterId,adapterVersion:prior.adapterVersion,
      providerId:prior.providerId,accountRef:prior.accountRef,model:prior.model,parameters:{effort:"low"},
      requiredInputModalities:prior.requiredInputModalities,requiredCapabilities:prior.requiredCapabilities},value.catalog);
    const firstBinding=original.bindings[0],binding=createExecutionRoleBinding({id:firstBinding.id,version:2,scope:firstBinding.scope,role:firstBinding.role,profile});
    const changed=createExecutionSettings({...input,version:2,previousSettingsHash:original.hash,profiles:[prior,profile],bindings:[firstBinding,binding],selectedBindings:[ref(binding)]});
    const b=await prepare(f.manager,changed);await f.manager.save(b.preview.change,b.current.hash,b.preview.configuration.hash,randomUUID(),[],undefined,b.approval);
    const {schema:ignoredNextSchema,state:ignoredNextState,hash:ignoredNextHash,...next}=changed;
    const restored=createExecutionSettings({...next,version:3,previousSettingsHash:changed.hash,selectedBindings:original.selectedBindings,selections:original.selections});
    const current=(await f.manager.current())!,preview=await f.manager.preview({kind:"prepare_execution_settings",settings:restored},current.hash,[],[]);
    await f.manager.save(preview.change,current.hash,preview.configuration.hash,randomUUID(),[],undefined,
      {previewSha256:configurationPreviewSha256(preview),settingsHash:restored.hash,catalogs:[]});
    const view=await f.manager.executionSettingsView();assert.equal(view.history.length,3);assert.deepEqual(view.history[0],old.source);
    const result=await f.manager.resolveSavedExecutionSettings({configurationHash:view.configurationHash!,projectId:"docs-project",source:view.current!.source});
    assert.equal(result.sources.global[0].profile.hash,prior.hash);assert.equal(view.current!.settings.profiles.length,2);
    assert.deepEqual(view.current!.settings.roles,original.roles);assert.deepEqual(view.current!.settings.workflows,original.workflows);
    assert.deepEqual(f.calls(),{astra:0,sol:0});
  }finally{await f.close();}
});

test("stopped native backup and relocated archive authenticate the exact five-setting source while originals are absent",{skip:process.platform!=="win32"},async()=>{
  const f=await indexedStartupFixture();try{
    const value=settings(),a=await prepare(f.manager,value.settings),id=randomUUID();
    await f.manager.save(a.preview.change,a.current.hash,a.preview.configuration.hash,id,[],undefined,a.approval);
    await f.prepare();const evidence=await f.manager.executionSettingsView(),history=await f.manager.history(),before=await anchors(f.manager);
    const backup=await backupSavedStorage(f.project.root,join(f.root,"typed-settings-backup"));
    const restored=await restoreBackupArchive(backup.path,backup.sha256,join(f.root,"typed-settings-relocated"));
    const moved=f.project.root+"-retained";await rename(f.project.root,moved);
    try{await withReadOnlyArchive(restored.path,backup.sha256,async archive=>{
      const read=await readArchivedProjectConfigurationEvidence(archive);assert.deepEqual(read.history,history);
      assert.deepEqual(read.executionSettings,[evidence.current]);assert.equal(archive.canExecute,false);assert.equal(archive.canRollback,false);
    });}finally{await rename(moved,f.project.root);}
    assert.deepEqual(await anchors(f.manager),before);assert.deepEqual(f.calls(),{astra:0,sol:0});
  }finally{await f.close();}
});
