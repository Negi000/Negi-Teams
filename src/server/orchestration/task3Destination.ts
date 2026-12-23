// Registration is local, immutable for the lifetime of the service. Browser
// actions select the current ledger step, never a path, command or new content.
import {randomUUID} from "node:crypto";
import {isAbsolute} from "node:path";
import {z} from "zod";
import {receiveTransfer,resumeRequest,type Destination} from "./task3Transfer.ts";
import {executeResume,previewResume,recoverResume,requestResumeReview} from "./task3Resume.ts";
import {proposalApproval,proposalFor,reviewPath} from "./transferProposal.ts";

const step=z.strictObject({id:z.string().min(1),path:reviewPath,expected:z.string(),replaceWith:z.string().optional()});
const entry=z.strictObject({step,receipt:z.string().refine(isAbsolute)});
const registration=z.looseObject({
  repository:z.string().refine(isAbsolute),checkout:z.string().refine(isAbsolute),hooksRoot:z.string().refine(isAbsolute),
  hostname:z.string().min(1),port:z.number().int().positive(),expires:z.number().int().positive(),
  ca:z.string().refine(isAbsolute),cert:z.string().refine(isAbsolute),key:z.string().refine(isAbsolute),
  checkpoint:z.string().regex(/^[a-f0-9]{64}$/),peerSha256:z.string().regex(/^[a-f0-9]{64}$/),
  scope:z.strictObject({repositoryId:z.string(),baseSha:z.string(),epoch:z.number().int().positive(),
    pin:z.strictObject({taskId:z.string().uuid(),project:z.string().min(1),revision:z.number().int().positive(),
      planningId:z.string(),authority:z.string(),draftId:z.string(),config:z.string(),approval:z.string(),generation:z.number().int().positive()}),
    target:z.strictObject({host:z.string(),agent:z.string()}),allowedPaths:z.array(z.string())})
});
const action=z.strictObject({registration:z.string().uuid(),
  operation:z.enum(["receive","status","request","execute","recover"]),
  approval:z.string().regex(/^[0-9a-f]{64}$/).optional(),version:z.number().int().positive().optional()});

export function createDestination(input:unknown,held:()=>boolean=()=>false){
  const {steps,step:single,receipt,...config}=registration.parse(structuredClone(input));
  if(steps!==undefined && (single!==undefined||receipt!==undefined))throw Error("Ambiguous destination");
  const entries=z.array(entry).min(1).parse(steps??[{step:single,receipt}]);
  if(new Set(entries.map(x=>x.step.id)).size!==entries.length ||
    new Set(entries.map(x=>x.receipt)).size!==entries.length)throw Error("Duplicate destination");
  const c:Destination=config;
  const {taskId,project}=c.scope.pin;
  const info={registration:randomUUID(),taskId,project,host:c.scope.target.host,agent:c.scope.target.agent,expires:c.expires};
  let busy=false;
  async function run(raw:unknown){
    const a=action.parse(raw);
    if(busy || held() || a.registration!==info.registration || Date.now()>=c.expires)throw Error("Destination held");
    busy=true;
    try{
      if(a.operation==="receive")return await receiveTransfer(c);
      const remote=await resumeRequest(c,"preview");
      const progress={phase:remote.phase,version:remote.version,completed:remote.completed,next:remote.next?.id??null};
      const local=entries.find(x=>x.step.id===progress.next);
      if(a.operation==="status" && (remote.phase!=="received" || !local))return progress;
      if(!local || held())throw Error("No registered step");
      const cfg={...c,...local};
      if(a.operation==="recover"){
        if(remote.phase!=="claimed"||remote.version!==a.version)throw Error("Not pending");
        return await recoverResume(cfg);
      }
      if(remote.phase!=="received")throw Error("No pending step");
      if(a.operation==="execute"){
        if(!a.approval || a.version!==remote.version)throw Error("Missing approval");
        return await executeResume(cfg,a.approval);
      }
      if(a.operation==="request"){
        if(!a.approval||a.version!==remote.version)throw Error("Preview changed");
        const result=await requestResumeReview(cfg,a.approval);
        return {...progress,approval:result.approval,deadline:result.expires};
      }
      const preview=await previewResume(cfg);
      const p=proposalFor(preview);
      if(p.version!==remote.version)throw Error("Transfer changed");
      return {...progress,approval:proposalApproval(taskId,remote,p),step:local.step};
    }finally{busy=false;}
  }
  return {info,run};
}
export type LocalDestination=ReturnType<typeof createDestination>;
