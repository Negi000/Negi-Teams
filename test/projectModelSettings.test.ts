import assert from "node:assert/strict";
import { test } from "node:test";
import { Script } from "node:vm";
import { emptyModelRegistry, savedSetupCodexCatalog } from "../src/server/orchestration/modelRegistry.ts";
import { projectModelRuntime, selectProjectModel } from "../src/server/orchestration/projectModelSettings.ts";
import { projectSetupPageHtml } from "../src/server/orchestration/projectSetupPage.ts";
import type { ProjectConfiguration } from "../src/server/orchestration/projectConfiguration.ts";
import { createServer } from "node:http";
import { createProjectSetupHttp } from "../src/server/orchestration/projectSetupHttp.ts";
const catalog = (efforts = ["medium", "future-strength"]) => savedSetupCodexCatalog([
  { model: "future/provider-model", efforts, inputModalities: ["text"] },
  { model: "other-future-model", efforts, inputModalities: ["text"] }
], "2026-10-10T00:00:00.000Z", "account-" + "1".repeat(64));
const choose = (role: "coordinator" | "implementer", model = "future/provider-model", scope: unknown = { kind: "global" }, c = catalog()) =>
  ({ scope, role, choice: { kind: "catalog", catalogHash: c.hash, model, effort: "future-strength" } });
function registry() { let r = emptyModelRegistry(); for (const role of ["coordinator", "implementer"] as const)
  r = selectProjectModel(r, choose(role), [catalog()], ["project-one", "project-two"]).registry; return r; }
function configuration(r = registry(), hash = "a".repeat(64)) { return { schema: "negi-project-configuration/2", hash,
  modelRegistry: r, projects: ["project-one", "project-two"].map(id => ({ id, preview: { settings: { title: id } } })) } as Extract<ProjectConfiguration, { schema: "negi-project-configuration/2" }>; }

test("atomic model selection appends pins, canonically scopes them and restores global inheritance", () => {
  const before = registry(), original = JSON.stringify(before), scope = { projectId: "project-one", kind: "project" };
  const next = selectProjectModel(before, choose("implementer", "other-future-model", scope), [catalog()], ["project-one", "project-two"]).registry;
  assert.equal(JSON.stringify(before), original); assert.equal(next.profiles.length, 3);
  const again = selectProjectModel(next, choose("implementer", "other-future-model", { kind: "project", projectId: "project-one" }), [catalog()], ["project-one", "project-two"]).registry;
  assert.deepEqual(again, next, "same choice reuses an immutable profile");
  const inherited = selectProjectModel(next, { scope, role: "implementer", choice: { kind: "inherit" } }, [catalog()], ["project-one", "project-two"]).registry;
  assert.deepEqual(inherited.bindings, before.bindings); assert.deepEqual(inherited.profiles, next.profiles);
  const changed = catalog(["medium", "future-strength", "new-strength"]);
  const refreshed = selectProjectModel(next, choose("implementer", "other-future-model", scope, changed), [changed], ["project-one", "project-two"]).registry;
  assert.equal(refreshed.profiles.length, 4);
  const binding = refreshed.bindings.find(b => b.role === "implementer" && b.scope.kind === "project")!;
  assert.equal(binding.profileVersion, 2);
  const originalWorker = before.profiles.find(p => p.id.startsWith("implementer"))!;
  const restoredOffline = selectProjectModel(next,{scope:{kind:"global"},role:"implementer",choice:{kind:"profile",
    profileId:originalWorker.id,profileVersion:originalWorker.version,profileHash:originalWorker.hash}},[],["project-one","project-two"]).registry;
  assert.deepEqual(restoredOffline.bindings.filter(b=>b.scope.kind==="global"),before.bindings);
  const inheritedOffline = selectProjectModel(restoredOffline,{scope,role:"implementer",choice:{kind:"inherit"}},[],["project-one","project-two"]).registry;
  assert.deepEqual(inheritedOffline.bindings,before.bindings);
});

test("model choices reject foreign catalog, extra authority, unsupported roles and differing resident profiles", () => {
  const r = registry(), projects = ["project-one", "project-two"];
  const reject = (raw: unknown, catalogs = [catalog()]) => assert.throws(() => selectProjectModel(r, raw, catalogs, projects));
  reject(choose("implementer"), []);
  reject({ ...choose("implementer"), catalog: catalog() });
  reject({ ...choose("implementer"), role: "researcher" });
  reject(choose("implementer", "missing-model"));
  reject({ ...choose("implementer"), choice: { ...choose("implementer").choice, effort: "missing-strength" } });
  reject(choose("implementer", "other-future-model", { kind: "resident", residentId: "master" }));
  reject(choose("coordinator", "other-future-model", { kind: "project", projectId: "project-one" }));
  reject({ scope: { kind: "global" }, role: "implementer", choice: { kind: "inherit" } });
  const old = r.profiles.find(p => p.id.startsWith("implementer"))!;
  reject({ scope: { kind: "global" }, role: "implementer", choice: { kind: "profile", profileId: old.id, profileVersion: old.version, profileHash: "0".repeat(64) } });
  const routeOnly = savedSetupCodexCatalog(catalog().models, catalog().observedAt);
  reject(choose("implementer", "other-future-model", { kind: "global" }, routeOnly), [routeOnly]);
});

test("runtime projection distinguishes saved, boot-loaded and live admitted profiles without rewriting old choices", () => {
  const old = configuration(), original = JSON.stringify(old), next = configuration(selectProjectModel(old.modelRegistry,
    choose("implementer", "other-future-model"), [catalog()], ["project-one", "project-two"]).registry, "b".repeat(64));
  const active = { active: true, versionedModels: true };
  assert.equal(projectModelRuntime(old, old, active, [catalog()]).status, "ready");
  assert.equal(projectModelRuntime(old, old, { active: true }, [catalog()]).status, "unavailable");
  assert.equal(projectModelRuntime(old, old, active, []).status, "unavailable");
  const pending = projectModelRuntime(next, old, active, [catalog()]);
  assert.equal(pending.status, "restart-required");
  assert.equal(pending.loaded[0]!.roles.implementer!.profile.model, "future/provider-model");
  assert.equal(pending.selected[0]!.roles.implementer!.profile.model, "other-future-model");
  assert.equal(projectModelRuntime(next, next, active, [catalog()]).status, "ready");
  assert.equal(JSON.stringify(old), original);
});

test("M3 settings includes catalog choices, separate human confirmation and parsable independent scripts", () => {
  const html = projectSetupPageHtml(), scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.ok(scripts.length >= 2); for (const match of scripts) new Script(match[1]!);
  for (const token of ["model-confirm", "model-scope", "model-runtime", "model-profile", "model-activate", "/api/setup/model-activation", "select_model", "negi:setup-updated"])
    assert.ok(html.includes(token), token);
});

test("model activation HTTP requires authentication, same origin, exact hash and a live versioned host", async () => {
  let calls=0,active=true,versionedModels=true;
  const hash="a".repeat(64),handler=createProjectSetupHttp({} as never,{token:"model-activation-fixture"},
    ()=>({legacyConfigured:false,active,versionedModels}),{} as never,()=>[],async()=>null,{
      inspect(){throw Error("POST must not use a status projection as authority")},
      async activate(expected){calls++;assert.equal(expected,hash);return {scope:"new-tasks",status:"active",active:{version:2,hash},saved:{version:2,hash},canActivate:false,holdReason:null,reason:"fixture applied"}}
    });
  const server=createServer((req,res)=>{void handler(req,res,new URL(req.url!,"http://127.0.0.1")).then(done=>{if(!done){res.statusCode=404;res.end()}})});
  await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
  const base=`http://127.0.0.1:${(server.address() as {port:number}).port}`,url=base+"/api/setup/model-activation";
  const headers={cookie:"ebi_auth=model-activation-fixture",origin:base,"content-type":"application/json"};
  const post=(body:unknown,h=headers)=>fetch(url,{method:"POST",headers:h,body:JSON.stringify(body)});
  try{
    assert.equal((await post({configurationHash:hash},{...headers,cookie:""})).status,401);
    assert.equal((await post({configurationHash:hash},{...headers,origin:"https://foreign.invalid"})).status,403);
    assert.equal((await fetch(url,{headers})).status,405);
    for(const body of [{configurationHash:hash,model:"foreign"},{configurationHash:"invalid"},{hash},null])
      assert.equal((await post(body)).status,409);
    active=false;assert.equal((await post({configurationHash:hash})).status,409);active=true;
    versionedModels=false;assert.equal((await post({configurationHash:hash})).status,409);versionedModels=true;
    assert.equal(calls,0);
    const response=await post({configurationHash:hash});assert.equal(response.status,200);
    const value=await response.json();assert.equal(value.modelGeneration.active.hash,hash);
    assert.equal(value.executionStarted,false);assert.equal(value.providerTurnStarted,false);assert.equal(calls,1);
  }finally{await new Promise<void>(resolve=>server.close(()=>resolve()))}
});

test("model setup awaits a fresh catalog for reads, previews and saves and retains the resident constraint", async () => {
  const current = configuration(), observed = catalog();let catalogReads = 0, saves = 0, held = false;
  const preview = { configuration: current };
  const store = {
    async writerHeld() { return false; }, async history() { return [current]; },
    async preview(_change: unknown, _hash: string, catalogs: unknown) { assert.deepEqual(catalogs, [observed]);return preview; },
    async save(_change: unknown, _hash: string, _expected: string, _id: string, catalogs: unknown, validate: (p: typeof preview) => Promise<void>) {
      assert.deepEqual(catalogs, [observed]);await validate(preview);saves++;return preview;
    }
  };
  const handler = createProjectSetupHttp({} as never, { token: "async-catalog-fixture" },
    () => ({ legacyConfigured: false, active: false }), store as never,
    async () => { await new Promise(resolve => setImmediate(resolve));catalogReads++;return [observed]; },
    async () => held ? { state: "held" } : { state: "none" });
  const server = createServer((req, res) => { void handler(req, res, new URL(req.url!, "http://127.0.0.1")); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const headers = { cookie: "ebi_auth=async-catalog-fixture", origin: base, "content-type": "application/json" };
  const post = (route: string, body: unknown) => fetch(base + "/api/setup/configuration-" + route, { method: "POST", headers, body: JSON.stringify(body) });
  try {
    const response = await fetch(base + "/api/setup/models", { headers });assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).catalogs, [observed]);
    const body = { change: { kind: "select_model", selection: choose("coordinator") }, expectedCurrentHash: current.hash };
    assert.equal((await post("preview", body)).status, 200);
    assert.equal((await post("save", { ...body, expectedHash: "b".repeat(64), requestId: "fixture" })).status, 200);
    held = true;assert.equal((await post("preview", body)).status, 409);
    assert.equal((await post("save", { ...body, expectedHash: "b".repeat(64), requestId: "fixture" })).status, 409);
    assert.equal(saves, 1);assert.equal(catalogReads, 5);
  } finally { server.closeAllConnections();await new Promise<void>(resolve => server.close(() => resolve())); }
});
