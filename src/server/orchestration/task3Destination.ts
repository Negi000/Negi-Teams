// Registration is local, immutable for the lifetime of the service. Browser
// A local editor can propose text for the current write step, never a path or command.
import type {CodexSubscriptionConnection} from "./codexSubscription.ts";
import {localChecks,reviewTransfer} from "./task3TransferVerification.ts";
import {handoffContext,handoffPrompt} from "./task3HandoffContext.ts";
import {lstat,open} from "node:fs/promises";
import {createHash,randomUUID} from "node:crypto";
import {isAbsolute,join} from "node:path";
import {parseWorkflowTemplate} from "./executionAssignment.ts";
import {orderedWorkflowSteps} from "./task3Workflow.ts";
import {readHandoffText} from "./task3WorktreeGit.ts";
import {z} from "zod";
import {returnHandoff,receiveTransfer,resumeRequest,type Destination} from "./task3Transfer.ts";
import {localDraft} from "./task3LocalDraft.ts";
import {storage,executeResume,previewResume,recoverResume,requestResumeReview} from "./task3Resume.ts";
import {proposalApproval,proposalFor,reviewPath} from "./transferProposal.ts";

const step=z.strictObject({id:z.string().min(1),path:reviewPath,expected:z.string(),replaceWith:z.string().optional()});
const entry=z.strictObject({step,receipt:z.string().refine(isAbsolute)});
const registration=z.looseObject({
  verification:z.never().optional(),
  receiptRoot:z.string().refine(isAbsolute).optional(),file:reviewPath.optional(),
  repository:z.string().refine(isAbsolute),checkout:z.string().refine(isAbsolute),hooksRoot:z.string().refine(isAbsolute),
  hostname:z.string().min(1),port:z.number().int().positive(),expires:z.number().int().positive(),
  ca:z.string().refine(isAbsolute),cert:z.string().refine(isAbsolute),key:z.string().refine(isAbsolute),
  checkpoint:z.string().regex(/^[a-f0-9]{64}$/),peerSha256:z.string().regex(/^[a-f0-9]{64}$/),
  scope:z.strictObject({repositoryId:z.string(),baseSha:z.string(),epoch:z.number().int().positive(),
    pin:z.strictObject({taskId:z.string().uuid(),project:z.string().min(1),revision:z.number().int().positive(),
      planningId:z.string(),authority:z.string(),draftId:z.string(),config:z.string(),approval:z.string(),generation:z.number().int().positive()}),
    target:z.strictObject({host:z.string(),agent:z.string()}),allowedPaths:z.array(z.string())})
});
export const discoveredOffer=registration.pick({scope:true,checkpoint:true,expires:true}).strict();
const action=z.strictObject({registration:z.string().uuid(),
  operation:z.enum(["collect","final","verify","receive","status","context","suggest","prepare","request","execute","recover"]),
  replacement:z.string().refine(s=>Buffer.byteLength(s)<=65536 && !s.includes("\0") &&
    Buffer.from(s).toString("utf8")===s).optional(),
  consent:z.string().regex(/^[a-f0-9]{64}$/).optional(),
  approval:z.string().regex(/^[0-9a-f]{64}$/).optional(),version:z.number().int().positive().optional()});

export function createDestination(input:unknown,held:()=>boolean=()=>false,
    connection?:Pick<CodexSubscriptionConnection,"suggestHandoff"> & {status():{selectedAccount?:{selectionRef:string}}},
    profiles:readonly {active:boolean;project:string;repository:string;allowedPaths:string[];
      config:{verification:import("./vaultRunConfig.ts").VerificationCommand[]}}[]=[]){
  const {steps,step:single,receipt,receiptRoot,file,...config}=registration.parse(structuredClone(input));
  if(steps!==undefined && (single!==undefined||receipt!==undefined))throw Error("Ambiguous destination");
  const c:Destination=config;
  const target=file??(c.scope.allowedPaths.length===1?c.scope.allowedPaths[0]:undefined);
  if(file && !receiptRoot)throw Error("File selection requires plan mode");
  if(receiptRoot && (steps!==undefined||single!==undefined||receipt!==undefined||!target||
    !reviewPath.safeParse(target).success||!c.scope.allowedPaths.some(p=>target===p||target.startsWith(p+"/"))))
    throw Error("Expected a single local file within the approved scope");
  const entries=receiptRoot?[]:z.array(entry).min(1).parse(steps??[{step:single,receipt}]);
  if(new Set(entries.map(x=>x.step.id)).size!==entries.length ||
    new Set(entries.map(x=>x.receipt)).size!==entries.length)throw Error("Duplicate destination");
  const {taskId,project}=c.scope.pin;
  // Reuse exactly one active local project. Registration files and peers
  // cannot introduce executables or expand the approved project scope.
  const matches=profiles.filter(p=>p.active && p.project===project && p.repository===c.repository &&
    c.scope.allowedPaths.every(path=>p.allowedPaths.some(root=>path===root||path.startsWith(root+"/"))));
  const verification=matches.length===1?localChecks.parse(matches[0].config.verification):undefined;
  const info={registration:randomUUID(),taskId,project,host:c.scope.target.host,agent:c.scope.target.agent,expires:c.expires};
  let busy=false;
  // A UI hint for this registration only. Never use it to authorize application.
  let acknowledged:{checkpoint:string;digest:string}|undefined;
  let draft:{version:number;replacement:string}|undefined;
  async function run(raw:unknown){
    const a=action.parse(raw);
    if((a.operation==="prepare")!==(a.replacement!==undefined))throw Error("Unexpected edit");
    if(busy || held() || a.registration!==info.registration || Date.now()>=c.expires)throw Error("Destination held");
    busy=true;
    try{
      if(a.operation==="receive")return await receiveTransfer(c);
      const remote=await resumeRequest(c,"preview");
      const plan=remote.workflow?orderedWorkflowSteps(parseWorkflowTemplate(remote.workflow))
        .map((s,i)=>({...s,access:remote.access[i]})):undefined;
      const progress={phase:remote.phase,version:remote.version,completed:remote.completed,next:remote.next?.id??null,plan};
      if(remote.phase==="review" && plan && receiptRoot && verification){
        const confirmation=acknowledged && acknowledged.checkpoint===remote.checkpoint &&
          acknowledged.digest===remote.verified?.digest?{returned:true}:{};
        if(a.operation==="collect"){
          if(!remote.verified || a.version!==remote.version || a.approval!==remote.verified.digest)throw Error("Report changed");
          acknowledged=undefined;
          await returnHandoff(c,remote.checkpoint,remote.verified.digest);
          acknowledged={checkpoint:remote.checkpoint,digest:remote.verified.digest};
          return {...progress,canReview:true,verified:remote.verified,returned:true};
        }
        if(a.operation==="status")return {...progress,canReview:true,verified:remote.verified,...confirmation};
        if(a.operation==="final" || a.operation==="verify"){
          if(a.version!==remote.version || (a.operation==="verify" && !a.approval))throw Error("Review changed");
          const final=await reviewTransfer(c,receiptRoot,verification,remote,a.operation==="verify"?a.approval:undefined,held);
          if("returned" in final && final.returned && final.verified)
            acknowledged={checkpoint:remote.checkpoint,digest:final.verified.digest};
          return {...progress,...confirmation,final,...("version" in final?{version:final.version}:{})};
        }
      }
      const registered=entries.find(x=>x.step.id===progress.next);
      const index=remote.completed.length;
      const automatic=receiptRoot && target && plan && plan[index]?.id===progress.next &&
        plan[index].access===remote.next.access &&
        plan.slice(0,index).every((step,i)=>step.id===remote.completed[i]);
      if(a.operation==="status" && (remote.phase!=="received" || (!registered && !automatic)))return progress;
      if((!registered && !automatic)||held())throw Error("No registered step");
      const version=remote.phase==="claimed"?remote.version-1:remote.version;
      // Claiming increments the version once. Recovery must locate the pre-claim receipt.
      const receipt=registered?.receipt??join(receiptRoot!,taskId+"-"+c.scope.epoch+"-"+version+".json");
      if(a.operation==="recover"){
        if(remote.phase!=="claimed"||remote.version!==a.version)throw Error("Not pending");
        const result=await recoverResume({...c,receipt});
        return result.phase==="review" ? {...result,canReview:!!(plan && verification && receiptRoot)} : result;
      }
      if(remote.phase!=="received")throw Error("No pending step");
      const editable=!!automatic && remote.next.access==="workspace-write";
      const step=registered?.step??{id:progress.next,path:target!,expected:await readHandoffText(c.checkout,target!),
        ...(editable && draft && draft.version===version?{replaceWith:draft.replacement}:{})};
      const cfg={...c,receipt,step};
      const binding=createHash("sha256").update(JSON.stringify([c.scope,c.peerSha256,remote.checkpoint,
        remote.workflowSha256,version,step.id,step.path,step.expected])).digest("hex");
      let restored=false;
      if(editable && !registered && a.operation==="status"){
        await storage(cfg);
        const saved=await localDraft(receipt+".draft",binding);
        if(saved!==undefined){
          step.replaceWith=action.shape.replacement.parse(saved);
          restored=!draft;
          draft={version,replacement:saved};
        }
      }
      if(editable && step.replaceWith===undefined && (a.operation==="request"||a.operation==="execute"))
        throw Error("Edit not prepared");
      if(a.operation==="execute"){
        if(!a.approval || a.version!==remote.version)throw Error("Missing approval");
        const result=await executeResume(cfg,a.approval);
        draft=undefined;
        return result.phase==="review" ? {...result,canReview:!!(plan && verification && receiptRoot)} : result;
      }
      if(a.operation==="request"){
        if(!a.approval||a.version!==remote.version)throw Error("Preview changed");
        const result=await requestResumeReview(cfg,a.approval);
        return {...progress,approval:result.approval,comparison:createHash("sha256").update(result.approval).digest("hex"),deadline:result.expires};
      }
      const preview=await previewResume(cfg);
      const p=proposalFor(preview);
      if(p.version!==remote.version)throw Error("Transfer changed");
      const approval=proposalApproval(taskId,remote,p);
      let replacement=a.replacement;
      if(a.operation==="context" || a.operation==="suggest"){
        if(!automatic || a.version!==version || a.approval!==approval)throw Error("Step changed");
        const context=handoffContext.parse(await resumeRequest(c,"context",{"x-version":String(version)}));
        const current=plan[index];
        if(context.config!==c.scope.pin.config||context.workflow!==remote.workflow.hash||context.step!==current.id||
          context.role!==current.role.id||JSON.stringify(context.predecessors.map(x=>x.stepId))!==JSON.stringify(current.contextFrom))
          throw Error("Context mismatch");
        const prompt=handoffPrompt(context,step.path,step.expected);
        const {model,effort}=context;
        const selection=connection?.status().selectedAccount?.selectionRef;
        const attempted=await lstat(receipt+".codex").then(()=>true,(error:NodeJS.ErrnoException)=>{
          if(error.code==="ENOENT")return false;
          throw error;
        });
        const consent=!attempted && editable && selection && model && effort && step.replaceWith===undefined ?
          createHash("sha256").update(JSON.stringify([approval,prompt.digest,model,effort,selection])).digest("hex"):null;
        if(a.operation==="context")return {context,consent,attempted};
        if(!consent || !connection || !model || !effort || a.consent!==consent)throw Error("Suggestion held");
        let marked=false;
        replacement=await connection.suggestHandoff({...prompt,model,effort},async()=>{
          if(held()||connection.status().selectedAccount?.selectionRef!==selection||
            (await previewResume(cfg)).approval!==preview.approval)throw Error("Changed before dispatch");
          const marker=await open(receipt+".codex","wx",0o600);
          try{await marker.writeFile(consent);await marker.sync();}finally{await marker.close();}
          marked=true;
        });
        if(!marked || held() || (await previewResume(cfg)).approval!==preview.approval)throw Error("Step changed");
      }
      if(a.operation==="prepare"||a.operation==="suggest"){
        if(!editable || a.version!==version || a.approval!==approval || replacement===undefined)
          throw Error("Edit not allowed");
        const edited={...step,replaceWith:replacement};
        const updated=proposalFor(await previewResume({...cfg,step:edited}));
        if(updated.version!==version)throw Error("Transfer changed");
        if(!registered)await localDraft(receipt+".draft",binding,replacement);
        draft={version,replacement};
        return {...progress,approval:proposalApproval(taskId,remote,updated),step:edited,editable};
      }
      return {...progress,approval,step,editable,restored,hasContext:!!automatic};
    }finally{busy=false;}
  }
  return {info,run};
}
export type LocalDestination=ReturnType<typeof createDestination>;
