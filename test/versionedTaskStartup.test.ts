import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { lstat, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { WebSocket } from "ws";
import { indexedStartupFixture } from "./helpers/indexedStartupFixture.ts";
import { savedSetupCodexCatalog } from "../src/server/orchestration/modelRegistry.ts";
import { openVersionedTaskStartup, versionedTaskStartupEnabled } from "../src/server/orchestration/versionedTaskStartup.ts";
import type { LocalProjectConfiguration } from "../src/server/orchestration/projectConfiguration.ts";
import { RESIDENT_MASTER_TOOL_POLICY_HOLD_MESSAGE } from "../src/server/master/residentMasterToolPolicy.ts";

test("saved V2 startup requires an exact host opt-in", () => {
  assert.equal(versionedTaskStartupEnabled(undefined), false); assert.equal(versionedTaskStartupEnabled(""), false);
  assert.equal(versionedTaskStartupEnabled("saved-setup/1"), true);
  for (const flag of ["1", "true", "saved-setup/2"]) assert.throws(() => versionedTaskStartupEnabled(flag));
});
async function register(f: Awaited<ReturnType<typeof indexedStartupFixture>>) {
  const accountRef = await f.project.accountReference("openai", "private-startup-fixture");
  const catalog = savedSetupCodexCatalog([f.config.astra.model, f.config.sol.model].map(model =>
    ({ model, efforts: ["medium"], inputModalities: ["text"] })), new Date().toISOString(), accountRef);
  const apply = async (change: unknown) => {
    const current = (await f.manager.current())!, preview = await f.manager.preview(change, current.hash, [catalog]);
    await f.manager.save(change, current.hash, preview.configuration.hash, randomUUID(), [catalog]);
  };
  for (const [role, model] of [["coordinator", f.config.astra.model], ["implementer", f.config.sol.model]] as const) {
    await apply({ kind: "register_profile", profile: { id: role, version: 1, adapterId: catalog.adapterId,
      adapterVersion: catalog.adapterVersion, providerId: "openai", accountRef, model, effort: "medium", requiredInputModalities: ["text"] } });
    const current = (await f.manager.current())!; if (current.schema !== "negi-project-configuration/2") throw Error("registry missing");
    const profile = current.modelRegistry.profiles.find(p => p.id === role)!;
    await apply({ kind: "set_role_binding", binding: { scope: { kind: "global" }, role,
      profileId: profile.id, profileVersion: profile.version, profileHash: profile.hash } });
  }
  return (await f.manager.current())!;
}
test("normal indexed V2 startup holds the resident provider before any RPC when tool isolation is unavailable", { timeout: 300_000 }, async t => {
  if (process.platform !== "win32") { t.skip("native indexed startup needs Windows"); return; }
  const f = await indexedStartupFixture(); let server: Awaited<ReturnType<typeof f.launch>> | null = null;
  try {
    await register(f); await f.prepare();
    server = await f.launch({ mode: "indexed", env: { NEGI_VERSIONED_TASKS: "saved-setup/1" } });
    const held = await server.until(s => Boolean(s.startupError));
    assert.equal(held.executionHeld, true);
    assert.equal(held.startupError, RESIDENT_MASTER_TOOL_POLICY_HOLD_MESSAGE);
    assert.deepEqual(await server.messages(), []);
  } finally { await server?.stop(); await f.close(); }
});

test("normal indexed V2 unavailable model retains recovery catalog and restores a signed profile without any turn",{timeout:300_000},async t=>{
  if(process.platform!=="win32"){t.skip("native indexed startup needs Windows");return}
  const f=await indexedStartupFixture();let server:Awaited<ReturnType<typeof f.launch>>|null=null,success=false;
  try{
    const original=await register(f);if(original.schema!=="negi-project-configuration/2")throw Error("registry missing");
    const accountRef=await f.project.accountReference("openai","private-startup-fixture"),old=original.modelRegistry.profiles.find(p=>p.id==="implementer")!;
    const catalog=savedSetupCodexCatalog([... [f.config.astra.model,f.config.sol.model].map(model=>({model,efforts:["medium"],inputModalities:["text"]})),{model:"removed-worker",efforts:["medium"],inputModalities:["text"]}],new Date().toISOString(),accountRef);
    const change={kind:"select_model",selection:{scope:{kind:"global"},role:"implementer",choice:{kind:"catalog",catalogHash:catalog.hash,model:"removed-worker",effort:"medium"}}};
    const p=await f.manager.preview(change,original.hash,[catalog]);await f.manager.save(p.change,original.hash,p.configuration.hash,randomUUID(),[catalog]);
    await f.prepare();await writeFile(f.providerState,JSON.stringify({accountId:"private-startup-fixture",threads:{},nextThread:0,nextTurn:0}));
    server=await f.launch({mode:"indexed",env:{NEGI_VERSIONED_TASKS:"saved-setup/1"}});await server.until(s=>Boolean(s.startupError));
    const models=await(await fetch(server.base+"/api/setup/models",{headers:server.headers})).json();assert.equal(models.runtime.status,"unavailable");assert.equal(models.appliedToExecution,false);
    assert.equal(models.catalogs.length,1);assert.equal(models.catalogs[0].accountIdentity,"verified");assert.equal(models.catalogs[0].models.some((m:{model:string})=>m.model==="removed-worker"),false);
    const restored={kind:"select_model",selection:{scope:{kind:"global"},role:"implementer",choice:{kind:"profile",profileId:old.id,profileVersion:old.version,profileHash:old.hash}}};
    const post=(path:string,body:unknown)=>fetch(server!.base+path,{method:"POST",headers:{...server!.headers,Origin:server!.base,"content-type":"application/json"},body:JSON.stringify(body)});
    const response=await post("/api/setup/configuration-preview",{change:restored,expectedCurrentHash:models.configurationHash});assert.equal(response.status,200);const preview=await response.json();
    const save=await post("/api/setup/configuration-save",{change:restored,expectedCurrentHash:models.configurationHash,expectedHash:preview.configuration.hash,requestId:randomUUID()});assert.equal(save.status,200);assert.equal((await save.json()).executionStarted,false);
    assert.equal((await server.messages()).some(q=>["thread/start","thread/resume","turn/start"].includes(q.method)),false);
    const pending=await(await fetch(server.base+"/api/setup/models",{headers:server.headers})).json();assert.equal(pending.runtime.status,"restart-required");
    await server.stop();server=null;server=await f.launch({mode:"indexed",env:{NEGI_VERSIONED_TASKS:"saved-setup/1"}});await server.until(s=>s.executionHeld===false);
    const ready=await(await fetch(server.base+"/api/setup/models",{headers:server.headers})).json();assert.equal(ready.runtime.status,"ready");assert.equal(ready.runtime.selected[0].roles.implementer.profile.hash,old.hash);
    assert.equal((await server.messages()).some(q=>q.method==="turn/start"),false);success=true;
  }finally{await server?.stop();if(!success)t.diagnostic("Retained failed model recovery fixture: "+f.root);await f.close(!success)}
});

test("V2 maintenance and unknown owner holds preserve missing approval and review authorities", { timeout: 300_000 }, async t => {
  if (process.platform !== "win32") { t.skip("native indexed startup needs Windows"); return; }
  const f = await indexedStartupFixture(); let server: Awaited<ReturnType<typeof f.launch>> | null = null;
  try {
    await register(f); await f.prepare();
    const authoring = join(f.project.root, "authoring");
    const keys = [join(authoring, "approvals", "server-signing-key"), join(f.bundle.reviews.storageRoot, "server-signing-key"),
      join(authoring, "task3-planner-proofs", "server-signing-key"),
      join(authoring, "task3-preparations", "approvals", "server-signing-key"),
      join(authoring, "task3-execution", "registration-proofs", "server-signing-key")];
    for (const path of keys) await assert.rejects(lstat(path), { code: "ENOENT" });
    server = await f.launch({ mode: "indexed", maintenance: true, env: { NEGI_VERSIONED_TASKS: "saved-setup/1" } });
    assert.equal((await server.status()).executionHeld, true);
    for (const path of keys) await assert.rejects(lstat(path), { code: "ENOENT" });
    assert.equal((await server.messages()).length, 0); await server.stop(); server = null;
    const owner = join(f.registration.root, "masters", "negi-master", "owner.lock"), bytes = "unknown owner\n";
    await writeFile(owner, bytes);
    server = await f.launch({ mode: "indexed", env: { NEGI_VERSIONED_TASKS: "saved-setup/1" } });
    await server.until(s => Boolean(s.startupError));
    for (const path of keys) await assert.rejects(lstat(path), { code: "ENOENT" });
    assert.equal(await readFile(owner,"utf8"), bytes); assert.equal((await server.messages()).length, 0);
  } finally { await server?.stop(); await f.close(); }
});

test("V2 resident selection admits shared coordinator pins and holds differing project pins before writable opens", { timeout: 300_000 }, async t => {
  if (process.platform !== "win32") { t.skip("native inventory needs Windows"); return; }
  const f = await indexedStartupFixture();
  try {
    const saved = await register(f); await f.prepare();
    if (saved.schema !== "negi-project-configuration/2") throw Error("registry missing");
    // Synthetic selection input over a real isolated inventory; this is not a
    // claim of a signed two-project setup or a provider dispatch acceptance.
    const current = structuredClone(saved);
    current.projects.push({ ...structuredClone(current.projects[0]), id: "second-project", executionId: "second-execution" });
    const configuration = { setup: f.project, current: async () => structuredClone(current) } as LocalProjectConfiguration;
    let gates = 0, writableOpens = 0;
    const options = { configuration, bootHash: current.hash, registration: f.registration, reviewProofDirectory: f.bundle.reviews.storageRoot,
      openReviews: async () => { writableOpens++; throw Error("unexpected writable open"); },
      registerRun: async () => { throw Error("unexpected Task registration"); },
      admitStorage: async () => { gates++; throw Error("read-only gate reached"); } };
    await assert.rejects(openVersionedTaskStartup(options), /read-only gate reached/);
    assert.equal(gates, 1); assert.equal(writableOpens, 0);
    const implementer = current.modelRegistry.profiles.find(profile => profile.id === "implementer")!;
    current.modelRegistry.bindings.push({ scope: { kind: "project", projectId: "second-project" }, role: "coordinator",
      profileId: implementer.id, profileVersion: implementer.version, profileHash: implementer.hash });
    await assert.rejects(openVersionedTaskStartup(options), /same resident coordinator/);
    assert.equal(gates, 1); assert.equal(writableOpens, 0);
    await assert.rejects(lstat(join(f.project.root, "authoring", "approvals", "server-signing-key")), { code: "ENOENT" });
  } finally { await f.close(); }
});
test("normal indexed V2 chat activates saved model choices without restarting and preserves old Tasks", { timeout: 900_000 }, async t => {
  if (process.platform !== "win32") { t.skip("native indexed startup needs Windows"); return; }
  const f = await indexedStartupFixture(); let server: Awaited<ReturnType<typeof f.launch>> | null = null, socket: WebSocket | null = null,success=false;
  const waitReady=async()=>{
    for(;;){
      try{return await server!.until(s=>s.executionHeld===false||Boolean(s.startupError))}
      catch(error){
        if(!String(error).includes("Server state timeout")||server!.child.exitCode!==null||server!.child.signalCode!==null)throw error;
        t.diagnostic("Startup observation expired; polling the same live host, PID "+server!.child.pid);
      }
    }
  };
  try {
    const configuration = await register(f); await f.prepare();
    const proposal = { profile_id: configuration.projects[0].executionId, task: f.fields };
    await writeFile(f.providerState, JSON.stringify({ accountId: "private-startup-fixture", threads: {}, nextThread: 0, nextTurn: 0, proposal }));
    server = await f.launch({ mode: "indexed", env: { NEGI_VERSIONED_TASKS: "saved-setup/1" } });
    const startupStatus = await waitReady();
    assert.equal(startupStatus.executionHeld, false, String(startupStatus.startupError ?? "V2 execution held"));
    const events: Record<string, any>[] = [];
    socket = new WebSocket(server.base.replace("http", "ws") + "/ws", { headers: server.headers });
    socket.on("message", data => events.push(JSON.parse(String(data))));
    await new Promise<void>((accept, reject) => { socket!.once("open", accept); socket!.once("error", reject); });
    socket.send(JSON.stringify({ type: "chatSend", id: "negi-master", text: "承認前の契約案を1件作ってください。", requestId: randomUUID() }));
    const deadline = Date.now() + 180_000;
    while (!events.some(q => q.type === "chatEvent" && q.event.kind === "turnEnd")) {
      assert.ok(Date.now() < deadline, "normal planner turn timeout"); await new Promise(accept => setTimeout(accept, 100));
    }
    const state = JSON.parse(await readFile(f.providerState, "utf8")), reply = state.toolReply;
    assert.equal(reply.result.success, true, JSON.stringify(reply));
    const draft = JSON.parse(reply.result.contentItems[0].text);
    assert.equal(draft.reviewAvailable, true); assert.equal(draft.executionStarted, false);
    assert.equal(draft.url, `/task-plans/v2?id=${draft.draftId}`);
    const page = await fetch(server.base + draft.url, { headers: server.headers }); assert.equal(page.status, 200);
    const post = async (operation: string, body: unknown) => fetch(server!.base + `/api/task-plans/v2/${draft.draftId}/${operation}`,
      { method: "POST", headers: { ...server!.headers, origin: server!.base, "content-type": "application/json" }, body: JSON.stringify(body) });
    const preview = await post("preview", {}); assert.equal(preview.status, 200); const reviewed = await preview.json();
    const confirmed = await post("confirm", { expectedPreviewSha256: reviewed.previewSha256 });
    assert.equal(confirmed.status, 200); const registered = await confirmed.json();
    assert.equal(registered.executionStarted, false); assert.equal(registered.registered, true);
    const recovery=await fetch(server.base+`/api/tasks/${draft.runId}/application-publications`,{headers:server.headers});
    assert.equal(recovery.status,200);const recoveryPage=await recovery.json();
    assert.equal(recoveryPage.schema,"negi-task-application-publication-page/2");
    assert.equal(recoveryPage.nativeRecoveryEnabled,true);assert.deepEqual(recoveryPage.entries,[]);
    const actions=await fetch(server.base+`/api/tasks/${draft.runId}/application-actions`,{headers:server.headers});
    assert.equal(actions.status,200);const actionPage=await actions.json();assert.equal(actionPage.enabled,true);assert.deepEqual(actionPage.entries,[]);
    const status = await fetch(server.base + `/api/task-plans/v2/${draft.draftId}/status`, { headers: server.headers });
    assert.equal(status.status, 200); assert.equal((await status.json()).registered, true);
    const registrationPath = join(f.project.root, "task-state", "versioned-tasks", draft.runId, "registration.json");
    const saved = await readFile(registrationPath), run = JSON.parse(saved.toString("utf8"));
    assert.equal(run.config.binding.roles.coordinator.profile.model, f.config.astra.model);
    assert.equal(run.config.binding.roles.implementer.profile.model, f.config.sol.model);
    assert.equal(run.config.runId, draft.runId);
    assert.equal((await server.messages()).filter(q => q.method === "turn/start").length, 1, "confirmation does not launch a worker");
    const initialModels=await(await fetch(server.base+"/api/setup/models",{headers:server.headers})).json();
    assert.equal(initialModels.runtime.status,"ready");assert.equal(initialModels.appliedToExecution,true);
    const providerState=JSON.parse(await readFile(f.providerState,"utf8"));
    providerState.models=[... [f.config.astra.model,f.config.sol.model].map(model=>({model,efforts:["medium"]})),{model:"future-startup-worker",efforts:["medium","future-strength"]}];
    providerState.proposal={profile_id:configuration.projects[0].executionId,task:{...f.fields,title:"新しいモデル設定の契約案"}};
    await writeFile(f.providerState,JSON.stringify(providerState));
    // The HTTP settings view uses a trusted live startup observation. This
    // fixture catalog update happens only after a fresh provider startup below.
    socket.close();socket=null;await server.stop();server=null;
    server=await f.launch({mode:"indexed",env:{NEGI_VERSIONED_TASKS:"saved-setup/1"}});
    const refreshedStartup=await waitReady();assert.equal(refreshedStartup.executionHeld,false,String(refreshedStartup.startupError??"V2 execution held"));
    const observed=await(await fetch(server.base+"/api/setup/models",{headers:server.headers})).json();
    const catalog=observed.catalogs[0];assert.ok(catalog.models.some((m:{model:string})=>m.model==="future-startup-worker"));
    const change={kind:"select_model",selection:{scope:{kind:"global"},role:"implementer",choice:{kind:"catalog",catalogHash:catalog.hash,model:"future-startup-worker",effort:"future-strength"}}};
    const settingsPost=(path:string,body:unknown)=>fetch(server!.base+path,{method:"POST",headers:{...server!.headers,Origin:server!.base,"content-type":"application/json"},body:JSON.stringify(body)});
    const settingsPreviewResponse=await settingsPost("/api/setup/configuration-preview",{change,expectedCurrentHash:observed.configurationHash});assert.equal(settingsPreviewResponse.status,200);
    const settingsPreview=await settingsPreviewResponse.json();
    const savedSettings=await settingsPost("/api/setup/configuration-save",{change,expectedCurrentHash:observed.configurationHash,expectedHash:settingsPreview.configuration.hash,requestId:randomUUID()});assert.equal(savedSettings.status,200);assert.equal((await savedSettings.json()).executionStarted,false);
    const pending=await(await fetch(server.base+"/api/setup/models",{headers:server.headers})).json();assert.equal(pending.runtime.status,"restart-required");assert.equal(pending.appliedToExecution,false);
    assert.equal(pending.modelGeneration.status,"pending");assert.equal(pending.modelGeneration.canActivate,true);
    assert.equal(pending.modelGeneration.active.hash,observed.configurationHash);
    assert.equal(pending.modelGeneration.saved.hash,settingsPreview.configuration.hash);
    assert.equal((await server.messages()).some(q=>q.method==="turn/start"),false,"settings/reopen never resends a provider turn");
    const activePid=server.child.pid;
    const staleActivation=await settingsPost("/api/setup/model-activation",{configurationHash:observed.configurationHash});assert.equal(staleActivation.status,409);
    const activateResponse=await settingsPost("/api/setup/model-activation",{configurationHash:settingsPreview.configuration.hash});assert.equal(activateResponse.status,200);
    const activated=await activateResponse.json();assert.equal(activated.executionStarted,false);assert.equal(activated.providerTurnStarted,false);
    assert.equal(activated.modelGeneration.active.hash,settingsPreview.configuration.hash);
    assert.equal(server.child.pid,activePid);assert.equal(server.child.exitCode,null,"same native host is still live");
    const retryActivation=await settingsPost("/api/setup/model-activation",{configurationHash:settingsPreview.configuration.hash});assert.equal(retryActivation.status,200);
    const oldDraftModels=await(await fetch(server.base+`/api/task-plans/v2/${draft.draftId}/models`,{headers:server.headers})).json();
    assert.equal(oldDraftModels.mutable,false);
    const response = await fetch(server.base + "/api/tasks", { headers: server.headers }); assert.equal(response.status, 200);
    const tasks = await response.json(); assert.ok(JSON.stringify(tasks).includes(draft.runId));
    assert.ok((await readFile(registrationPath)).equals(saved));
    assert.equal((await server.messages()).some(q => q.method === "turn/start"), false, "activation does not resend a provider turn");
    const applied=await(await fetch(server.base+"/api/setup/models",{headers:server.headers})).json();
    assert.equal(applied.runtime.status,"ready");assert.equal(applied.runtime.selected[0].roles.implementer.profile.model,"future-startup-worker");
    assert.equal(applied.modelGeneration.status,"active");assert.equal(applied.modelGeneration.canActivate,false);
    assert.equal(applied.runtime.loaded[0].roles.implementer.profile.effort,"future-strength");
    const nextEvents:Record<string,any>[]=[];
    socket=new WebSocket(server.base.replace("http","ws")+"/ws",{headers:server.headers});socket.on("message",data=>nextEvents.push(JSON.parse(String(data))));
    await new Promise<void>((accept,reject)=>{socket!.once("open",accept);socket!.once("error",reject)});
    socket.send(JSON.stringify({type:"chatSend",id:"negi-master",text:"変更した担当設定で新しい契約案を1件作ってください。",requestId:randomUUID()}));
    const nextDeadline=Date.now()+180_000;while(!nextEvents.some(q=>q.type==="chatEvent"&&q.event.kind==="turnEnd")){assert.ok(Date.now()<nextDeadline,"new model planner timeout");await new Promise(accept=>setTimeout(accept,100))}
    const nextState=JSON.parse(await readFile(f.providerState,"utf8"));assert.equal(nextState.toolReply.result.success,true,JSON.stringify(nextState.toolReply));
    const nextDraft=JSON.parse(nextState.toolReply.result.contentItems[0].text);assert.notEqual(nextDraft.runId,draft.runId);
    const nextPost=(operation:string,body:unknown)=>fetch(server!.base+`/api/task-plans/v2/${nextDraft.draftId}/${operation}`,{method:"POST",headers:{...server!.headers,Origin:server!.base,"content-type":"application/json"},body:JSON.stringify(body)});
    const nextPreviewResponse=await nextPost("preview",{});assert.equal(nextPreviewResponse.status,200);const nextPreview=await nextPreviewResponse.json();
    const nextConfirmed=await nextPost("confirm",{expectedPreviewSha256:nextPreview.previewSha256});assert.equal(nextConfirmed.status,200);
    const nextRun=JSON.parse(await readFile(join(f.project.root,"task-state","versioned-tasks",nextDraft.runId,"registration.json"),"utf8"));
    assert.equal(nextRun.config.binding.roles.implementer.profile.model,"future-startup-worker");assert.equal(nextRun.config.binding.roles.implementer.profile.effort,"future-strength");
    assert.equal(nextRun.config.binding.configuration.hash,settingsPreview.configuration.hash);
    assert.ok((await readFile(registrationPath)).equals(saved));
    assert.equal((await server.messages()).filter(q=>q.method==="turn/start").length,1,"only the explicitly requested new planner turn runs");
    success=true;
  } finally { socket?.terminate();await server?.stop();if(!success)t.diagnostic("Retained failed settings startup fixture: "+f.root);await f.close(!success); }
});
