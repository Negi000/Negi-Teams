// Only the signed outputs explicitly referenced by this workflow step may
// cross the transfer connection. Never serialize a journal or a role binding.
import {TASK3_PLANNER_CODEC} from "./codexExecutionCatalog.ts";
import {TASK3_NATIVE_CODEC} from "./task3NativePolicy.ts";
import {z} from "zod";
import {createHash} from "node:crypto";
import type {Task3WorktreeSource} from "./task3ExecutionAuthority.ts";
import type {Task3WorkflowJournal} from "./task3WorkflowJournal.ts";

const token=z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,149}$/);
export const handoffContext=z.strictObject({
  config:z.string(),workflow:z.string(),step:token,objective:z.string(),acceptance:z.array(z.string()),
  role:token,model:token.nullable(),effort:token.nullable(),
  predecessors:z.array(z.strictObject({stepId:token,outputs:z.array(z.strictObject({name:z.string(),text:z.string()}))}))
});

export function projectHandoffContext({config,source}:Pick<Task3WorktreeSource,"config"|"source">,id:string,
    evidence:Awaited<ReturnType<Task3WorkflowJournal["completedEvidence"]>>,
    results:readonly import("./transferLedger.ts").StepResult[]=[]){
  const assignment=config.assignment;
  const step=assignment.workflow.steps.find(s=>s.id===id);
  const role=assignment.roles.find(r=>r.definition.id===step?.role.id);
  if(!role||!step||evidence.has(id))throw Error("Step unavailable");
  const profile=role.binding.profile;
  // The signed editor uses the native execution profile. Earlier handoffs
  // used the planner profile. Only forward settings the Pi can reproduce.
  const codex=[TASK3_NATIVE_CODEC,TASK3_PLANNER_CODEC].some(codec=>
    profile.adapterId===codec.adapterId&&profile.providerId===codec.providerId&&profile.adapterVersion===codec.adapterVersion)&&
    typeof profile.parameters.effort==="string"&&Object.keys(profile.parameters).length===1;
  return handoffContext.parse({config:config.configSha256,workflow:assignment.workflow.hash,
    step:id,role:role.definition.id,objective:source.objective,acceptance:source.acceptance,
    model:codex?profile.model:null,effort:codex?profile.parameters.effort:null,
    predecessors:step.contextFrom.map(stepId=>{
      const local=results.find(r=>r.stepId===stepId);
      if(local){
        if(evidence.has(stepId))throw Error("Conflicting step results");
        return {stepId,outputs:[{name:"handoff",text:local.changed?"承認済みの編集を反映しました。":"ファイルを照合しました。"},
          {name:"checkpoint",text:local.checkpoint}]};
      }
      const result=evidence.get(stepId)?.outcome;
      if(result?.status!=="completed")throw Error("Predecessor is not confirmed");
      return {stepId,outputs:result.outputs};
    })});
}

export function handoffPrompt(context:z.infer<typeof handoffContext>,path:string,content:string){
  const {objective,acceptance,predecessors,role,step}=context;
  const text=JSON.stringify({objective,acceptance,role,step,predecessors,path,content});
  return {text,digest:createHash("sha256").update(text).digest("hex")};
}
