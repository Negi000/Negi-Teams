import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Script } from "node:vm";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { projectSetupPageHtml } from "../src/server/orchestration/projectSetupPage.ts";
import { executionSettingsEditorFixture } from "./helpers/executionSettingsEditorFixture.ts";
import { resolveExecutionSettings } from "../src/server/orchestration/executionSettings.ts";
import { codexExecutionCatalog, nativeTask3ExecutionCatalog, residentTask3PlanningCatalog } from "../src/server/orchestration/codexExecutionCatalog.ts";

test("setup includes independent five-setting editor without executing saved text",()=>{
  const html=projectSetupPageHtml();
  assert.match(html,/id="execution-settings"/);
  for(const match of html.matchAll(/<script>([\s\S]*?)<\/script>/g))new Script(match[1]);
  assert.ok(html.includes('role="tablist"'));
  assert.ok(html.includes('prefers-reduced-motion:reduce'));
  assert.ok(html.includes('execution-settings-edit-preview'));
});

test("browser ID patterns accept hyphenated identifiers and reject path or namespace separators", () => {
  const patterns = [...projectSetupPageHtml().matchAll(/pattern:('(?:\\.|[^'\\])*')/g)];
  assert.ok(patterns.length > 0);
  for (const [, literal] of patterns) {
    const pattern = new Script(literal!).runInNewContext() as string;
    const valid = new RegExp("^(?:" + pattern + ")$", "v");
    for (const id of ["planner-model", "role_2", "future.model-3"]) assert.equal(valid.test(id), true);
    for (const id of ["", "../escape", "role:other", "a/b", "a\\b"]) assert.equal(valid.test(id), false);
  }
});

test("first Task3 setup drafts and saves separate planner and worker profiles from the same confirmed account",async()=>{
  const f=await executionSettingsEditorFixture();
  try {
    const account="account-"+"1".repeat(64),otherAccount="account-"+"2".repeat(64),observedAt="2026-11-06T01:00:00.000Z";
    const models=[{model:"first-model",efforts:["low"],inputModalities:["text"]},
      {model:"shared-model",efforts:["low","medium"],inputModalities:["text"]}];
    const legacy=codexExecutionCatalog({models,held:[]},account,observedAt)!;
    const planner=residentTask3PlanningCatalog(models,account,observedAt)!;
    const worker=nativeTask3ExecutionCatalog(models,account,observedAt)!;
    const otherWorker=nativeTask3ExecutionCatalog(models,otherAccount,observedAt)!;
    const load=async()=>{
      const response=await f.request("/api/setup/execution-settings");
      assert.equal(response.status,200);
      return response.json();
    };
    f.setCatalogs([legacy,worker]);
    assert.equal((await load()).starter.task3Ready,false);
    f.setCatalogs([legacy,otherWorker,planner]);
    assert.equal((await load()).starter.task3Ready,false);

    f.setCatalogs([legacy,otherWorker,planner,worker]);
    const initial=await load();
    assert.equal(initial.current,null);
    assert.equal(initial.starter.task3Ready,true);
    const request={draft:initial.starter.draft,expectedCurrentHash:initial.configurationHash,expectedSettingsHash:null};
    const response=await f.request("/api/setup/execution-settings-edit-preview",request);
    assert.equal(response.status,200);
    const preview=await response.json(),settings=preview.preview.change.settings;
    assert.equal((await load()).current,null);
    const resolved=resolveExecutionSettings(settings,"docs-project");
    const planned=resolved.sources.global.find(row=>row.role.id==="planner")!.profile;
    const executed=resolved.sources.global.find(row=>row.role.id==="editor")!.profile;
    assert.equal(planned.catalogHash,planner.hash);
    assert.equal(executed.catalogHash,worker.hash);
    assert.deepEqual([planned,executed].map(profile=>[profile.accountRef,profile.model,profile.parameters.effort]),
      [[account,"shared-model","medium"],[account,"shared-model","medium"]]);
    assert.deepEqual(resolved.workflow.steps.map(step=>step.role.id),["editor"]);
    assert.equal(resolved.policy.network,"denied");

    const saved=await f.request("/api/setup/execution-settings-save",{expectedCurrentHash:initial.configurationHash,
      expectedHash:preview.preview.configuration.hash,expectedPreviewSha256:preview.previewSha256,requestId:randomUUID(),settings,settingsHash:preview.settingsHash});
    assert.equal(saved.status,200);
    assert.equal((await saved.json()).providerTurnStarted,false);
    const final=await load();
    assert.equal(final.current.settings.hash,settings.hash);
    assert.equal(final.starter,undefined);
  } finally { await f.close(); }
});

test("semantic editor HTTP previews and signs the complete reviewed snapshot; rejects stale base and unsafe requests",async()=>{
  const f=await executionSettingsEditorFixture();try{
    assert.equal((await f.request("/api/setup/execution-settings",undefined,{authenticated:false})).status,401);
    const view=await (await f.request("/api/setup/execution-settings")).json();
    const body={expectedCurrentHash:view.configurationHash,expectedSettingsHash:null,draft:f.draft};
    assert.equal((await f.request("/api/setup/execution-settings-edit-preview",body,{origin:"http://wrong.invalid"})).status,403);
    assert.equal((await f.request("/api/setup/execution-settings-edit-preview",{...body,expectedSettingsHash:"a".repeat(64)})).status,409);
    assert.equal((await f.request("/api/setup/execution-settings-edit-preview",{...body,catalog:f.catalog})).status,409);
    const response=await f.request("/api/setup/execution-settings-edit-preview",body);assert.equal(response.status,200);const preview=await response.json();
    assert.equal(preview.appliedToExecution,false);assert.equal(preview.executionStarted,false);
    const before=await f.manager.current();assert.equal(before!.hash,view.configurationHash);
    const save={expectedCurrentHash:view.configurationHash,expectedHash:preview.preview.configuration.hash,expectedPreviewSha256:preview.previewSha256,
      requestId:randomUUID(),settings:preview.preview.change.settings,settingsHash:preview.settingsHash};
    assert.equal((await f.request("/api/setup/execution-settings-save",{...save,expectedPreviewSha256:"a".repeat(64)})).status,409);
    assert.equal((await f.request("/api/setup/execution-settings-save",save)).status,200);
    const saved=await (await f.request("/api/setup/execution-settings")).json();assert.equal(saved.current.source.requestId,save.requestId);
    assert.deepEqual(saved.current.settings,save.settings);assert.equal(saved.appliedToExecution,false);
    const configuration=await f.manager.current();assert.deepEqual(configuration!.projects,before!.projects);
    assert.equal(resolveExecutionSettings(saved.current.settings,"docs-project").sources.global[0].profile.parameters.cache,false);
    assert.equal((await f.request("/api/setup/execution-settings-edit-preview",body)).status,409);
    assert.equal((await f.request("/api/setup/execution-settings-save",save)).status,200);
    // Historical project definitions survive archiving, but a new draft may
    // target only an authenticated current active project at the exact base.
    const secondRepository=join(f.root,"repo-b");
    execFileSync("git",["clone","--quiet",f.repo,secondRepository],{windowsHide:true});
    let active=(await f.manager.current())!;
    const second={...active.projects[0].preview.settings,id:"archived-project",title:"過去のプロジェクト",repository:secondRepository};
    const added=await f.manager.preview({kind:"upsert",settings:second},active.hash);
    await f.manager.save(added.change,active.hash,added.configuration.hash,randomUUID());
    active=(await f.manager.current())!;
    const archived=await f.manager.preview({kind:"archive",id:"archived-project"},active.hash);
    await f.manager.save(archived.change,active.hash,archived.configuration.hash,randomUUID());
    const afterArchive=await (await f.request("/api/setup/execution-settings")).json();
    const editBase={expectedCurrentHash:afterArchive.configurationHash,expectedSettingsHash:afterArchive.current.settings.hash};
    assert.equal((await f.request("/api/setup/execution-settings-edit-preview",{...editBase,draft:{...f.draft,scope:{kind:"project",projectId:"archived-project"}}})).status,409);
    assert.equal((await f.request("/api/setup/execution-settings-edit-preview",{...editBase,draft:{...f.draft,scope:{kind:"project",projectId:"docs-project"}}})).status,200);
    assert.equal((await f.request("/api/setup/execution-settings-edit-preview",{...editBase,draft:f.draft})).status,200);
    // Offline old pins remain selectable, while a changed model needs a live catalog.
    f.setCatalogs([]);const s=saved.current.settings;
    const next={...f.draft,roles:s.roles.slice(-1).map((r:any)=>({kind:"saved",ref:{id:r.id,version:r.version,hash:r.hash}})),
      profiles:s.profiles.slice(-1).map((p:any)=>({kind:"saved",ref:{id:p.id,version:p.version,hash:p.hash}})),
      workflow:{kind:"saved",ref:{id:s.workflows[0].id,version:s.workflows[0].version,hash:s.workflows[0].hash}},
      policy:{kind:"saved",ref:{id:s.policies[0].id,version:s.policies[0].version,hash:s.policies[0].hash}}};
    const offline=await f.request("/api/setup/execution-settings-edit-preview",{...editBase,draft:next});assert.equal(offline.status,200);
    const changed=structuredClone(f.draft);changed.profiles[0]={kind:"edit",value:{...(f.draft.profiles[0] as any).value,model:"future-model-beta"}};
    assert.equal((await f.request("/api/setup/execution-settings-edit-preview",{...editBase,draft:changed})).status,409);
    const page=await (await f.request("/setup")).text();assert.match(page,/id="execution-settings"/);
  }finally{await f.close()}
});
