import { test } from "node:test";
import assert from "node:assert/strict";
import { createExecutionSettings } from "../src/server/orchestration/executionSettings.ts";
import { task3NativePolicyFixture } from "./helpers/task3NativePolicyFixture.ts";
import { OfficialTask3Plan, type OfficialPlanInput } from "../src/server/orchestration/officialTask3Plan.ts";

const input = {
  model:"gpt-6.3-astra",effort:"medium",cwd:process.cwd(),profile_id:"walk",steps:["inspect","edit"],
  task:{title:"Walk",objective:"Implement mood",inScope:["mood"],outOfScope:["dependencies"],allowedPaths:["mood.mjs"],
    invariants:["preserve verifier"],acceptance:["pass boundaries"],escalation:["scope conflict"],
    references:[{id:"walk",version:1,sha256:"4".repeat(64)}],maxAttempts:1,timeLimitMinutes:10},
};
function setup(fault = "", request: OfficialPlanInput = input) {
  const stages:string[]=[];
  const p = new OfficialTask3Plan(stage=>stages.push(stage)), calls:string[] = [];
  const rpc = { async request(method:string, args:any):Promise<any> {
    calls.push(method);
    if(method==="account/read") return {account:{type:fault==="key"?"apiKey":"chatgpt"},requiresOpenaiAuth:true};
    if(method==="model/list") return {data:[{model:input.model,inputModalities:[fault==="image"?"image":"text"],
      supportedReasoningEfforts:[{reasoningEffort:fault==="effort"?"low":"medium"}]}],nextCursor:null};
    if(method==="thread/start") {
      if(!args.baseInstructions.includes("replacement")){
        assert.ok(args.baseInstructions.includes(JSON.stringify(request.steps??["edit-document"])));
        assert.match(args.baseInstructions,/single-line Japanese/);
      }
      assert.deepEqual(args.environments,[]); assert.deepEqual(args.dynamicTools,[]);
      assert.ok(args.ephemeral && args.isolatedDynamicTools);
      return {...args,thread:{id:"t"},reasoningEffort:"medium",instructionSources:fault==="instructions"?["global"]:[],
        isolatedDynamicTools:fault!=="isolation", sandbox:{type:"readOnly",networkAccess:fault==="network"}};
    }
    assert.equal(method,"turn/start");
    if(args.outputSchema.required[0]==="replacement"){
      const text=JSON.stringify({replacement:"export const x=1;\n"});
      p.observe("item/completed",{threadId:"t",turnId:"turn",item:{type:fault==="tool"?"commandExecution":"agentMessage",text}});
      p.observe("turn/completed",{threadId:"t",turn:{id:"turn",status:"completed"}});
      return {turn:{id:"turn"}};
    }
    assert.deepEqual(args.outputSchema.required,request.steps ?? ["edit-document"]);
    if (request.workflow) {
      const text = args.input[0].text, { execution } = JSON.parse(text);
      assert.equal(execution.settingsHash,request.workflow.settings.hash);
      assert.equal(execution.steps[0].filesystem,"read-only");
      assert.ok(!execution.steps[0].effectiveTools.includes("apply_patch"));
      assert.deepEqual(execution.hostChecks,["fixed-check"]);
      assert.doesNotMatch(text,/accountRef|instructions|catalogHash|bindings/);
    }
    if (fault==="lost") throw Error("missing ack");
    const text=fault==="json"?"not JSON":JSON.stringify(fault==="line"?{inspect:"one\ntwo",edit:"ok"}:
      fault==="limit"?{inspect:"x".repeat(500),edit:"ok"}:request.workflow?{"edit-document":"inspect"}:fault==="wrong-step"?{another:"read",edit:"write"}:fault==="extra"?{inspect:"read", edit:"write", allowedPaths:["*"]}:{edit:"write",inspect:"read"});
    p.observe("item/completed",{threadId:"t",turnId:fault==="other"?"foreign":"turn",item:{type:fault==="tool"?"commandExecution":"agentMessage",text}});
    if (fault!=="timeout") p.observe("turn/completed",{threadId:"t",turn:{id:"turn",status:"completed"}});
    return {turn:{id:"turn"}};
  }};
  return {calls,stages,draft:()=>p.draft(rpc,{...input,text:"sample",digest:"x"},async()=>{calls.push("marker");},30),
    run:()=>p.run(rpc,request,async digest=>{
    assert.match(digest,/^[a-f0-9]{64}$/); calls.push("marker");
    if (fault==="marker") throw Error("marker exists");
  },30)};
}
test("host retains the T3 scope, orders actions and records before a single turn",async()=>{
  const f=setup(), result=await f.run();
  assert.deepEqual(result.proposal.task,{...input.task,implementationPlan:["[inspect] read","[edit] write"]});
  assert.equal(result.diagnosticOnly,true);
  assert.deepEqual(f.calls,["account/read","model/list","thread/start","marker","turn/start"]);
  await assert.rejects(f.run(),/already attempted/);
});
for (const fault of ["key","image","effort","instructions","network","isolation","marker"]) {
  test("no official planning turn after "+fault+" failure",async()=>{
    const f=setup(fault); await assert.rejects(f.run()); assert.ok(!f.calls.includes("turn/start"));
  });
}
for (const fault of ["tool","other","extra","lost","timeout"]) {
  test("reject and never resend after "+fault,async()=>{
    const f=setup(fault); await assert.rejects(f.run()); await assert.rejects(f.run(),/already attempted/);
    assert.equal(f.calls.filter(m=>m==="turn/start").length,1);
  });
}

test("registered workflow pins the draft and rejects conflicting or changed settings before RPC",async()=>{
  const { role, assignment, profile, catalog } = task3NativePolicyFixture({access:"read-only"});
  const { workflow, policy } = assignment, binding = assignment.roles[0]!.binding;
  const ref = ({id,version,hash}:{id:string;version:number;hash:string}) => ({id,version,hash});
  const settings = createExecutionSettings({version:1,previousSettingsHash:null,roles:[role],profiles:[profile],
    bindings:[binding],workflows:[workflow],policies:[policy],catalogs:[catalog],selectedBindings:[ref(binding)],
    selections:[{scope:{kind:"global"},planner:ref(role),workflow:ref(workflow),policy:ref(policy)}]});
  const {steps,...base}=input;
  const request={...base,workflow:{projectId:"walk",settings}};
  const result=await setup("",request).run();
  assert.deepEqual(result.workflowSource,{projectId:"walk",settingsHash:settings.hash});
  assert.deepEqual(result.proposal.task.implementationPlan,["[edit-document] inspect"]);
  const conflict=setup("",{...request,steps} as unknown as OfficialPlanInput);
  await assert.rejects(conflict.run(),/ambiguous/);
  assert.deepEqual(conflict.calls,[]);
  settings.hash="0".repeat(64);
  const changed=setup("",request);
  await assert.rejects(changed.run(),/hash differs/);
  assert.deepEqual(changed.calls,[]);
});

test("handoff draft accepts only one tool-free subscription turn",async()=>{
  const f=setup();
  assert.equal(await f.draft(),"export const x=1;\n");
  assert.deepEqual(f.calls.slice(-2),["marker","turn/start"]);
  await assert.rejects(f.draft());
  for(const fault of ["key","network","effort","instructions","isolation","tool"]){
    const rejected=setup(fault);
    await assert.rejects(rejected.draft());
    if(fault!=="tool")assert.ok(!rejected.calls.includes("marker"));
  }
});

test("diagnostics distinguish a missing acknowledgement, incomplete response and rejected content", async()=>{
  for(const [fault,expected] of [
    ["marker",[]],
    ["lost",["dispatch"]],
    ["timeout",["dispatch","acknowledged","timeout"]],
    ["other",["dispatch","acknowledged","unconfirmed"]],
    ["json",["dispatch","acknowledged","response","json"]],
    ["limit",["dispatch","acknowledged","response","planLimit"]],
    ["line",["dispatch","acknowledged","response","action"]],
    ["extra",["dispatch","acknowledged","response","stepKeys"]],
    ["wrong-step",["dispatch","acknowledged","response","stepKeys"]],
  ] as const){
    const f=setup(fault);
    await assert.rejects(f.run());
    assert.deepEqual(f.stages,expected);
    assert.equal(f.calls.filter(x=>x==="turn/start").length,fault==="marker"?0:1);
  }
  const ok=setup();
  await ok.run();
  assert.deepEqual(ok.stages,["dispatch","acknowledged","response"]);
});
