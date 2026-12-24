// This authenticates a Core operator's acceptance of the destination report.
// It cannot stand in for the native checkout journal or authorize a write.
import {join} from "node:path";
import {Task3WorkflowJournal} from "./task3WorkflowJournal.ts";
import {createHash} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import type {Participants} from "../participants/store.ts";
import type {Task3ExecutionAuthority,Task3WorktreeSource} from "./task3ExecutionAuthority.ts";
import {canonicalTaskBindingHash as hash} from "./taskModelBinding.ts";
import {orderedWorkflowSteps} from "./task3Workflow.ts";
import {verificationPolicy} from "./task3TransferVerification.ts";
import {inspectTransferTarget} from "./versionedTaskApplication.ts";

type Accepted=ReturnType<Participants["acceptedTransfer"]>;
function check(ok:unknown):asserts ok{if(!ok)throw Error("Transfer acceptance changed");}

function describe(r:Accepted,{config,source,verification}:Task3WorktreeSource){
  const {scope,verified,steps,initial,results}=r;
  const {pin}=scope;
  check(verified?.acceptedAt && r.phase==="review" && r.cursor===steps.length && initial>0 &&
    config.configSha256===pin.config && config.assignment.baseSha===scope.baseSha &&
    isDeepStrictEqual(config.assignment.workflow,r.workflow) &&
    isDeepStrictEqual([...source.scope.allowedPaths].sort(),[...scope.allowedPaths].sort()) &&
    verificationPolicy(source.verification,verification)===verified.policy);
  const plan=orderedWorkflowSteps(config.assignment.workflow);
  check(plan.length===steps.length && results?.length===steps.length-initial &&
    results.at(-1)?.checkpoint===r.current);
  for(const [i,step] of plan.entries()){
    const role=config.assignment.roles.find(x=>x.definition.id===step.role.id);
    check(role && step.id===steps[i].id && role.definition.access===steps[i].access);
    if(i<initial)continue;
    const result=results[i-initial];
    check(result.stepId===step.id && (!result.changed || role.definition.access==="workspace-write"));
  }
  return {scope,version:r.version,verified,results,initial,checkpoint:r.current,
    workflow:config.assignment.workflow.hash,assignment:config.assignment.hash};
}

export async function recordTransferAcceptance(authority:Task3ExecutionAuthority,current:()=>Accepted,
    assertWritable:()=>void,expectedReceipt?:string){
  const r=current(),{taskId,draftId,approval}=r.scope.pin;
  const registered=await authority.readRegistration(draftId);
  check(registered.hash===approval);
  const {snapshot,repository}=await authority.withRegisteredWorktreeRead(draftId,async source=>({
    snapshot:describe(r,source),repository:source.repository
  }));
  // Authenticate the original host's stopping point independently of the
  // destination report. Never claim remote steps as native completions.
  await Task3WorkflowJournal.readExisting(join(authority.root,"runs",draftId,"workflow"),registered.config,async journal=>{
    check(journal);
    const view=await journal.status();
    check(view.configSha256===r.scope.pin.config && (view.phase==="ready"||view.phase==="waiting-for-capacity") &&
      view.steps.length===r.steps.length && view.steps.every((step,i)=>
        step.id===r.steps[i].id && step.status===(i<r.initial?"completed":"waiting")));
  });
  const domain="task3-transfer-acceptance/1";
  const receipt={id:taskId,action:"operation" as const,caseId:domain+":"+taskId,
    runId:registered.config.runId,artifactSha256:hash(snapshot),verificationRef:null,
    data:{domain,draftId,config:r.scope.pin.config,checkpoint:r.current,verification:snapshot.verified.digest,
      version:String(r.version),acceptedAt:String(snapshot.verified.acceptedAt)}};
  const store=authority.registrations;
  const fresh=()=>{assertWritable();check(isDeepStrictEqual(current(),r));};
  const signed=await store.withTaskAuthority(async()=>{
    fresh();
    if(expectedReceipt===undefined)await store.createCommitted(receipt);
    const reread=await store.readTaskAuthorityReceipt(taskId);
    check(reread);
    const {schema,at,source,...saved}=reread.receipt;
    check(source==="authenticated-browser" && isDeepStrictEqual(receipt,saved));
    return createHash("sha256").update(reread.bytes).digest("hex");
  });
  check(expectedReceipt===undefined || signed===expectedReceipt);
  const target=await inspectTransferTarget(repository,r.scope.baseSha);
  fresh();
  return {receiptSha256:signed,target};
}
