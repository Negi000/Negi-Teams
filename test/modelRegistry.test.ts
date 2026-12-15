import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { assertModelRegistryHistory, emptyModelRegistry, LOGICAL_ROLES, parseModelRegistry, providerCatalog,
  registerExecutionProfile, resolveRoleProfile, savedSetupCodexCatalog, setRoleBinding,
  type ExecutionProfileInput, type ModelRegistry, type ProviderCatalog, type RoleBinding } from "../src/server/orchestration/modelRegistry.ts";
import { parseVaultRunConfig } from "../src/server/orchestration/vaultRunConfig.ts";

const models = [{ model: "future/model-a", efforts: ["new-effort", "medium"], inputModalities: ["image", "text"] },
  { model: "future-model-b", efforts: ["medium"], inputModalities: ["text"] },
  { model: "no-reasoning", efforts: [], inputModalities: ["text"] }];
const catalog = () => providerCatalog({adapterId:"fixture",adapterVersion:"1",providerId:"provider-a",accountRef:"account-a",
  accountIdentity:"verified",observedAt:"2026-10-09T00:00:00.000Z",models,executionCapabilities:["workspace-write","interrupt"]});
const input = (changes:Partial<ExecutionProfileInput>={}):ExecutionProfileInput => ({id:"standard",version:1,
  adapterId:"fixture",adapterVersion:"1",providerId:"provider-a",accountRef:"account-a",model:"future/model-a",
  effort:"new-effort",requiredInputModalities:["text"],...changes});
function registered() { return registerExecutionProfile(emptyModelRegistry(),input(),[catalog()]); }
function bound(registry:ModelRegistry,role:RoleBinding["role"],scope:RoleBinding["scope"]={kind:"global"},index=0) {
  const p=registry.profiles[index];
  return setRoleBinding(registry,{scope,role,profileId:p.id,profileVersion:p.version,profileHash:p.hash},["project-a","project-b"]);
}
const requirements={inputModalities:["text"],executionCapabilities:[]};

test("new model/effort names and one model for all roles require no source-level role/model mapping",()=>{
  let registry=registered();
  for(const role of LOGICAL_ROLES)registry=bound(registry,role);
  for(const role of LOGICAL_ROLES)assert.equal(resolveRoleProfile(registry,role,"project-a",[catalog()],requirements).model,"future/model-a");
  assert.equal(registry.profiles.length,1);
  assert.equal(registry.bindings.length,5);
  const returned=resolveRoleProfile(registry,"implementer","project-a",[catalog()],requirements);
  returned.requiredInputModalities.push("invented");assert.deepEqual(registry.profiles[0].requiredInputModalities,["text"]);
});

test("project binding and explicit override win without changing other roles or global defaults",()=>{
  let registry=bound(registered(),"implementer");registry=bound(registry,"reviewer");
  registry=registerExecutionProfile(registry,input({id:"other",model:"future-model-b",effort:"medium"}),[catalog()]);
  const other=registry.profiles.find(p=>p.id==="other")!;
  registry=setRoleBinding(registry,{scope:{kind:"project",projectId:"project-a"},role:"implementer",profileId:other.id,profileVersion:1,profileHash:other.hash},["project-a"]);
  assert.equal(resolveRoleProfile(registry,"implementer","project-a",[catalog()],requirements).model,"future-model-b");
  assert.equal(resolveRoleProfile(registry,"implementer","project-b",[catalog()],requirements).model,"future/model-a");
  assert.equal(resolveRoleProfile(registry,"reviewer","project-a",[catalog()],requirements).model,"future/model-a");
  const first=registry.profiles.find(p=>p.id==="standard")!;
  assert.equal(resolveRoleProfile(registry,"implementer","project-a",[catalog()],requirements,
    {profileId:first.id,profileVersion:1,profileHash:first.hash}).model,"future/model-a");
  assert.throws(()=>resolveRoleProfile(registry,"implementer","project-a",[catalog()],requirements,
    {profileId:"missing",profileVersion:1,profileHash:first.hash}),/No exact/);
});

test("unsupported model/effort/modality or different provider/account/adapter never falls back",()=>{
  for(const changes of [{model:"missing"},{effort:"high"},{effort:null},{requiredInputModalities:["audio"]},
    {providerId:"provider-b"},{accountRef:"account-b"},{adapterVersion:"2"}])
    assert.throws(()=>registerExecutionProfile(emptyModelRegistry(),input(changes),[catalog()]));
  assert.throws(()=>registerExecutionProfile(emptyModelRegistry(),input(),[]));
  assert.throws(()=>registerExecutionProfile(emptyModelRegistry(),input(),[catalog(),catalog()]));
  const plain=registerExecutionProfile(emptyModelRegistry(),input({model:"no-reasoning",effort:null}),[catalog()]);
  assert.equal(plain.profiles[0].effort,null);
  assert.throws(()=>registerExecutionProfile(emptyModelRegistry(),input({model:"no-reasoning",effort:"medium"}),[catalog()]));
});

test("role/profile input cannot grant permissions or inject tools, credentials or scheduling fields",()=>{
  for(const extra of [{permissions:"write"},{network:true},{tools:["shell"]},{maxWorkers:99},{apiKey:"secret"},{executable:"other"}])
    assert.throws(()=>registerExecutionProfile(emptyModelRegistry(),{...input(),...extra},[catalog()]),/fields/);
  const registry=bound(registered(),"researcher");
  assert.throws(()=>resolveRoleProfile(registry,"researcher","project-a",[catalog()],
    {inputModalities:["text"],executionCapabilities:["read-only-tool-isolation"]}),/cannot enforce/);
  assert.throws(()=>setRoleBinding(registry,{...registry.bindings[0],permissions:"write"},["project-a"]),/fields/);
  const native=savedSetupCodexCatalog(models,"2026-10-09T00:00:00.000Z");
  assert.equal(native.executionCapabilities.includes("read-only-tool-isolation"),false);
});

test("profile versions remain append-only, exact hashes are required and binding rollback preserves versions",()=>{
  const first=bound(registered(),"implementer"),next=registerExecutionProfile(first,input({version:2,effort:"medium"}),[catalog()]);
  assertModelRegistryHistory(first,next);
  const switched=bound(next,"implementer",{kind:"global"},1),rolledBack=bound(switched,"implementer");
  assert.equal(resolveRoleProfile(switched,"implementer","project-a",[catalog()],requirements).effort,"medium");
  assert.equal(resolveRoleProfile(rolledBack,"implementer","project-a",[catalog()],requirements).effort,"new-effort");
  assert.equal(rolledBack.profiles.length,2);assertModelRegistryHistory(next,rolledBack);
  assert.throws(()=>registerExecutionProfile(first,input(),[catalog()]),/repeated/);
  assert.throws(()=>registerExecutionProfile(first,input({version:3}),[catalog()]),/gap/);
  assert.throws(()=>assertModelRegistryHistory(first,emptyModelRegistry()),/removed or rewritten/);
  assert.throws(()=>parseModelRegistry({...first,profiles:first.profiles.map(p=>({...p,effort:"medium"}))}),/hash differs/);
  assert.throws(()=>setRoleBinding(first,{...first.bindings[0],profileHash:"0".repeat(64)},[]),/missing or changed/);
});

test("catalog data is copied, deterministic and hash checked; malformed or ambiguous catalogs are held",()=>{
  const actual=catalog(),reordered=providerCatalog({...actual,models:[...models].reverse()});
  assert.equal(actual.hash,reordered.hash);
  assert.notStrictEqual(actual.models[0],models[0]);
  const tampered=structuredClone(actual);tampered.models[0].efforts.push("invented");
  assert.throws(()=>registerExecutionProfile(emptyModelRegistry(),input(),[tampered]),/changed/);
  for(const bad of [{observedAt:"unknown"},{models:[models[0],models[0]]},
    {models:[{...models[0],efforts:["medium","medium"]}]},{executionCapabilities:["everything"]}])
    assert.throws(()=>providerCatalog({...actual,...bad} as Omit<ProviderCatalog,"schema"|"hash">));
});

test("retired catalogs do not invalidate historical registry reads; future resolution is held",()=>{
  const registry=bound(registered(),"implementer"),bytes=JSON.stringify(registry);
  assert.deepEqual(parseModelRegistry(JSON.parse(bytes)),registry);
  const changed=providerCatalog({...catalog(),models:[models[1]]});
  assert.throws(()=>resolveRoleProfile(registry,"implementer","project-a",[changed],requirements),/unavailable/);
  assert.equal(JSON.stringify(registry),bytes);
});

test("fresh observations and unrelated models keep the pin; changed capabilities or unverified accounts cannot execute",()=>{
  const registry=bound(registered(),"implementer"),fresh=providerCatalog({...catalog(),observedAt:"2026-10-10T00:00:00.000Z",
    models:[...models,{model:"new-model-added",efforts:[],inputModalities:["text"]}]});
  assert.notEqual(fresh.hash,catalog().hash);
  assert.equal(resolveRoleProfile(registry,"implementer","project-a",[fresh],requirements).hash,registry.profiles[0].hash);
  for(const changed of [providerCatalog({...catalog(),executionCapabilities:["workspace-write","interrupt","read-only-tool-isolation"]}),
    providerCatalog({...catalog(),models:models.map(m=>m.model==="future/model-a"?{...m,efforts:[...m.efforts,"ultra"]}:m)})])
    assert.throws(()=>resolveRoleProfile(registry,"implementer","project-a",[changed],requirements),/evidence changed/);
  const native=savedSetupCodexCatalog(models,"2026-10-09T00:00:00.000Z"),nativeInput=input({adapterId:native.adapterId,adapterVersion:native.adapterVersion,
    providerId:native.providerId,accountRef:native.accountRef}),staged=bound(registerExecutionProfile(emptyModelRegistry(),nativeInput,[native]),"implementer");
  assert.equal(staged.profiles[0].capabilityEvidence.accountIdentity,"route-only");
  assert.throws(()=>resolveRoleProfile(staged,"implementer","project-a",[native],requirements),/verified account identity/);
  assert.throws(()=>resolveRoleProfile(staged,"implementer","project-a",[providerCatalog({...native,accountIdentity:"verified"})],requirements),/verified account identity/);
});

test("scope and exact references are checked; future registry bytes cannot be executed by the V1 Task parser",()=>{
  const registry=registered(),p=registry.profiles[0],binding={scope:{kind:"project",projectId:"unknown"},role:"implementer",profileId:p.id,profileVersion:1,profileHash:p.hash};
  assert.throws(()=>setRoleBinding(registry,binding,["project-a"]),/project missing/);
  assert.throws(()=>setRoleBinding(registry,{...binding,scope:{kind:"resident",residentId:"master"}},[]),/coordinator/);
  assert.throws(()=>setRoleBinding(registry,{...binding,role:"coordinator",scope:{kind:"resident",residentId:"unknown"}},[]),/registered CR-04/);
  assert.throws(()=>parseModelRegistry({...registry,permissionClass:"write"}),/fields/);
  assert.throws(()=>parseVaultRunConfig({schema:"negi-task-execution/2",modelRegistry:registry}));
  const forged=structuredClone(p);forged.effort="medium";
  const {hash:_hash,...core}=forged;forged.hash=createHash("sha256").update(JSON.stringify(core)).digest("hex");
  assert.throws(()=>assertModelRegistryHistory(registry,{...registry,profiles:[forged]}),/removed or rewritten/);
});

test("verified native catalog uses only an account pseudonym; another account cannot resolve its profile",()=>{
  const accountRef="account-"+"1".repeat(64),native=savedSetupCodexCatalog(models,"2026-10-09T00:00:00.000Z",accountRef);
  assert.equal(native.accountIdentity,"verified");assert.equal(native.accountRef,accountRef);
  const profile=input({adapterId:native.adapterId,adapterVersion:native.adapterVersion,providerId:native.providerId,accountRef});
  const registry=bound(registerExecutionProfile(emptyModelRegistry(),profile,[native]),"implementer");
  assert.equal(resolveRoleProfile(registry,"implementer","project-a",[native],requirements).model,profile.model);
  const other=savedSetupCodexCatalog(models,"2026-10-09T00:00:00.000Z","account-"+"2".repeat(64));
  assert.throws(()=>resolveRoleProfile(registry,"implementer","project-a",[other],requirements),/no unique trusted catalog/);
  assert.throws(()=>savedSetupCodexCatalog(models,native.observedAt,"raw-account-id"),/local pseudonym/);
});
