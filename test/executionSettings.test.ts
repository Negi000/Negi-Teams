import assert from "node:assert/strict";
import { test } from "node:test";
import { typedInvocationFixture } from "./helpers/providerInvocationFixture.ts";
import { createExecutionSettings, parseExecutionSettings, assertExecutionSettingsHistory, assertExecutionSettingsPublication,
  assertExecutionSettingsProjects, resolveExecutionSettings, type ExecutionSettings } from "../src/server/orchestration/executionSettings.ts";
import { createExecutionRoleBinding, createRoleDefinition, createWorkflowTemplate, createExecutionPolicy } from "../src/server/orchestration/executionAssignment.ts";
import { createTypedExecutionProfile } from "../src/server/orchestration/providerExecutionContract.ts";

const ref=(v:{id:string;version:number;hash:string})=>({id:v.id,version:v.version,hash:v.hash});
export function settingsFixture(){
  const f=typedInvocationFixture(),binding=f.assignment.roles[0].binding;
  const settings=createExecutionSettings({version:1,previousSettingsHash:null,roles:[f.role],profiles:[f.profile],bindings:[binding],
    workflows:[f.assignment.workflow],policies:[f.assignment.policy],catalogs:[f.catalog],selectedBindings:[ref(binding)],
    selections:[{scope:{kind:"global"},planner:ref(f.role),workflow:ref(f.assignment.workflow),policy:ref(f.assignment.policy)}]});
  return {...f,binding,settings};
}
function input(settings:ExecutionSettings){const {schema:ignoredSchema,state:ignoredState,hash:ignoredHash,...value}=settings;return value;}
function next(settings:ExecutionSettings){return {...input(settings),version:settings.version+1,previousSettingsHash:settings.hash};}

test("five settings independently change model, role/workflow and policy, restoring old selections offline",()=>{
  const f=settingsFixture(),original=JSON.stringify(f.settings);
  const profile=createTypedExecutionProfile({id:f.profile.id,version:2,adapterId:f.catalog.adapterId,adapterVersion:f.catalog.adapterVersion,
    providerId:f.catalog.providerId,accountRef:f.catalog.accountRef,model:f.profile.model,parameters:{effort:"low"},
    requiredInputModalities:["text"],requiredCapabilities:["interrupt"]},f.catalog);
  const binding=createExecutionRoleBinding({id:f.binding.id,version:2,scope:f.binding.scope,role:f.binding.role,profile});
  const model=createExecutionSettings({...next(f.settings),profiles:[f.profile,profile],bindings:[f.binding,binding],selectedBindings:[ref(binding)]});
  assertExecutionSettingsPublication(f.settings,model,[f.catalog]);
  assert.deepEqual(model.roles,f.settings.roles);assert.deepEqual(model.workflows,f.settings.workflows);assert.deepEqual(model.policies,f.settings.policies);
  const role=createRoleDefinition({id:f.role.id,version:2,title:f.role.title,instructions:"別の手順で同じ文書を確認する。",inputs:f.role.inputs,
    outputs:f.role.outputs,requiredInputModalities:f.role.requiredInputModalities,requiredCapabilities:f.role.requiredCapabilities,access:f.role.access});
  const workflow=createWorkflowTemplate({id:f.assignment.workflow.id,version:2,title:"新版の仕事順序",steps:[{id:"edit-new",role:ref(role),dependsOn:[],contextFrom:[]}]});
  const bound=createExecutionRoleBinding({id:binding.id,version:3,scope:binding.scope,role:ref(role),profile});
  const job=createExecutionSettings({...next(model),roles:[f.role,role],workflows:[f.assignment.workflow,workflow],bindings:[...model.bindings,bound],
    selectedBindings:[ref(bound)],selections:[{scope:{kind:"global"},planner:ref(role),workflow:ref(workflow),policy:ref(f.assignment.policy)}]});
  assertExecutionSettingsPublication(model,job,[]);assert.deepEqual(job.profiles,model.profiles);
  const oldPolicy=f.assignment.policy,policy=createExecutionPolicy({id:oldPolicy.id,version:2,filesystem:oldPolicy.filesystem,network:"denied",
    tools:oldPolicy.tools,verificationRequirements:["fixed-check","extra-check"],humanReview:"required"});
  const changed=createExecutionSettings({...next(job),policies:[oldPolicy,policy],selections:[{...job.selections[0],policy:ref(policy)}]});
  assertExecutionSettingsPublication(job,changed,[]);assert.deepEqual(changed.profiles,job.profiles);assert.deepEqual(changed.workflows,job.workflows);
  const restored=createExecutionSettings({...next(changed),selectedBindings:f.settings.selectedBindings,selections:f.settings.selections});
  assertExecutionSettingsPublication(changed,restored,[]);
  const resolved=resolveExecutionSettings(restored,"project-next");assert.equal(resolved.sources.global[0].profile.hash,f.profile.hash);
  assert.equal(resolved.workflow.hash,f.assignment.workflow.hash);assert.equal(resolved.policy.hash,oldPolicy.hash);
  assert.equal(JSON.stringify(f.settings),original);assert.equal(resolved.state,"staged");
});

test("all version families retain original definitions and catalog authority; no Task default or foreign project",()=>{
  const f=settingsFixture();assertExecutionSettingsPublication(null,f.settings,[f.catalog]);
  assert.throws(()=>assertExecutionSettingsPublication(null,f.settings,[]),/trusted observation/);
  for(const key of ["roles","workflows","profiles","bindings","policies","catalogs"] as const){
    const changed=structuredClone(f.settings) as unknown as Record<string,unknown>;changed[key]=[];
    assert.throws(()=>parseExecutionSettings(changed));
  }
  const wrong=createExecutionSettings({...next(f.settings),previousSettingsHash:"9".repeat(64)});
  assert.throws(()=>assertExecutionSettingsHistory(f.settings,wrong),/previous settings/);
  const task=createExecutionRoleBinding({id:"task-bound",version:1,scope:{kind:"task",projectId:"project-next",runId:"task-next"},role:ref(f.role),profile:f.profile});
  assert.throws(()=>createExecutionSettings({...input(f.settings),bindings:[task],selectedBindings:[ref(task)]}),/Task binding/);
  const foreign=createExecutionSettings({...input(f.settings),selections:[{...f.settings.selections[0],scope:{kind:"project",projectId:"foreign"}}]});
  assert.throws(()=>assertExecutionSettingsProjects(foreign,["project-next"]),/project missing/);
  const partial=createExecutionSettings({...input(f.settings),selections:[{...f.settings.selections[0],scope:{kind:"project",projectId:"project-next"}}]});
  assert.throws(()=>assertExecutionSettingsProjects(partial,["project-next","other-active"],["project-next","other-active"]),/no selection/);
  assert.doesNotThrow(()=>assertExecutionSettingsProjects(partial,["project-next","other-archived"],["project-next"]));
});

test("project overrides win, and stale highest-priority role versions hold without default fallback",()=>{
  const f=settingsFixture();
  const project=createExecutionRoleBinding({id:"project-author",version:1,scope:{kind:"project",projectId:"project-next"},role:ref(f.role),profile:f.profile});
  const settings=createExecutionSettings({...input(f.settings),bindings:[f.binding,project],selectedBindings:[ref(f.binding),ref(project)]});
  assert.equal(resolveExecutionSettings(settings,"project-next").sources.project[0].hash,project.hash);
  assert.equal(resolveExecutionSettings(settings,"other-project").sources.global[0].hash,f.binding.hash);
  const role=createRoleDefinition({id:f.role.id,version:2,title:f.role.title,instructions:"新版の役割。",inputs:f.role.inputs,outputs:f.role.outputs,
    requiredInputModalities:f.role.requiredInputModalities,requiredCapabilities:f.role.requiredCapabilities,access:f.role.access});
  const stale=createExecutionRoleBinding({id:"project-author",version:2,scope:project.scope,role:ref(role),profile:f.profile});
  const updated=createExecutionSettings({...next(settings),roles:[f.role,role],bindings:[f.binding,project,stale],selectedBindings:[ref(f.binding),ref(stale)]});
  assert.throws(()=>resolveExecutionSettings(updated,"project-next"),/role version differs/);
  assert.equal(resolveExecutionSettings(updated,"other-project").sources.global[0].hash,f.binding.hash);
});

test("unknown fields, accessors, sparse data, cycles, missing refs and unsafe writer policy are held",()=>{
  const f=settingsFixture();assert.deepEqual(parseExecutionSettings(f.settings),f.settings);
  assert.throws(()=>parseExecutionSettings({...f.settings,authority:"granted"}));
  let reads=0;const getter={...f.settings};Object.defineProperty(getter,"roles",{enumerable:true,get(){reads++;return f.settings.roles;}});
  assert.throws(()=>parseExecutionSettings(getter));assert.equal(reads,0);
  const sparse={...f.settings,roles:new Array(1)};assert.throws(()=>parseExecutionSettings(sparse));
  const cycle:Record<string,unknown>={};cycle.self=cycle;assert.throws(()=>parseExecutionSettings(cycle));
  assert.throws(()=>createExecutionSettings({...input(f.settings),selectedBindings:[{...ref(f.binding),hash:"7".repeat(64)}]}),/missing/);
  const policy=createExecutionPolicy({id:"unsafe",version:1,filesystem:"workspace-write",network:"denied",tools:["provider-native"],verificationRequirements:[],humanReview:"not-required"});
  const unsafe=createExecutionSettings({...input(f.settings),policies:[policy],selections:[{...f.settings.selections[0],policy:ref(policy)}]});
  assert.throws(()=>assertExecutionSettingsProjects(unsafe,["project-next"]),/writer policy/);
  const many=Array.from({length:21},(_,i)=>createRoleDefinition({id:"large-role-"+i,version:1,title:"容量確認",instructions:"x".repeat(16000),
    inputs:[],outputs:["report"],requiredInputModalities:["text"],requiredCapabilities:[],access:"read-only"}));
  assert.throws(()=>createExecutionSettings({...input(f.settings),roles:[f.role,...many]}),/byte bound/);
});
