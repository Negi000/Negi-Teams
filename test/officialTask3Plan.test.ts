import { test } from "node:test";
import assert from "node:assert/strict";
import { OfficialTask3Plan } from "../src/server/orchestration/officialTask3Plan.ts";

const input = {
  model:"gpt-6.3-astra",effort:"medium",cwd:process.cwd(),profile_id:"walk",steps:["inspect","edit"],
  task:{title:"Walk",objective:"Implement mood",inScope:["mood"],outOfScope:["dependencies"],allowedPaths:["mood.mjs"],
    invariants:["preserve verifier"],acceptance:["pass boundaries"],escalation:["scope conflict"],
    references:[{id:"walk",version:1,sha256:"4".repeat(64)}],maxAttempts:1,timeLimitMinutes:10},
};
function setup(fault = "") {
  const p = new OfficialTask3Plan(), calls:string[] = [];
  const rpc = { async request(method:string, args:any):Promise<any> {
    calls.push(method);
    if(method==="account/read") return {account:{type:fault==="key"?"apiKey":"chatgpt"},requiresOpenaiAuth:true};
    if(method==="model/list") return {data:[{model:input.model,inputModalities:[fault==="image"?"image":"text"],
      supportedReasoningEfforts:[{reasoningEffort:fault==="effort"?"low":"medium"}]}],nextCursor:null};
    if(method==="thread/start") {
      assert.deepEqual(args.environments,[]); assert.deepEqual(args.dynamicTools,[]);
      assert.ok(args.ephemeral && args.isolatedDynamicTools);
      return {...args,thread:{id:"t"},reasoningEffort:"medium",instructionSources:fault==="instructions"?["global"]:[],
        isolatedDynamicTools:fault!=="isolation", sandbox:{type:"readOnly",networkAccess:fault==="network"}};
    }
    assert.equal(method,"turn/start");
    assert.deepEqual(args.outputSchema.required,input.steps);
    if (fault==="lost") throw Error("missing ack");
    const text=JSON.stringify(fault==="extra"?{inspect:"read", edit:"write", allowedPaths:["*"]}:{edit:"write",inspect:"read"});
    p.observe("item/completed",{threadId:"t",turnId:fault==="other"?"foreign":"turn",item:{type:fault==="tool"?"commandExecution":"agentMessage",text}});
    if (fault!=="timeout") p.observe("turn/completed",{threadId:"t",turn:{id:"turn",status:"completed"}});
    return {turn:{id:"turn"}};
  }};
  return {calls,run:()=>p.run(rpc,input,async digest=>{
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
