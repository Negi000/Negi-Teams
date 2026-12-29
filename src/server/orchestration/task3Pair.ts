import {join,isAbsolute} from "node:path";
import {z} from "zod";
import type {Participants} from "../participants/store.ts";
import type {Task3ExecutionHost} from "./task3ExecutionHost.ts";
import {createDestination,discoveredOffer,type LocalDestination} from "./task3Destination.ts";
import {discoverTransfer,serveTransfer,transferEvidence,progressLink,progressReply,readTransferProgress} from "./task3Transfer.ts";
import {reviewPath} from "./transferProposal.ts";

const id=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/);
const endpoint=z.strictObject({host:id,agent:id});
const path=z.string().refine(isAbsolute);
const shared={project:id,repositoryId:id,target:endpoint,port:z.number().int().min(1).max(65535),
  ca:path,cert:path,key:path,peerSha256:z.string().regex(/^[a-f0-9]{64}$/)};
const config=z.discriminatedUnion("mode",[
  z.strictObject({...shared,mode:z.literal("send"),bind:z.string(),owner:endpoint}),
  z.strictObject({...shared,mode:z.literal("receive"),hostname:z.string().min(1),repository:path.optional(),
    checkoutRoot:path,receiptRoot:path,hooksRoot:path,file:reviewPath.optional()})
]);

// Parse the optional read-only service separately. An invalid board must
// neither disable a working transfer nor override its peer or credentials.
export function splitPairSettings(raw:unknown){
  const {progress,...pair}=z.looseObject({progress:z.unknown().optional()}).parse(raw);
  const board=progress===undefined?undefined:()=>{
    const peer=config.parse(pair);
    const {projects,port}=z.strictObject({projects:z.array(id),port:z.number()}).parse(progress);
    if(port===peer.port)throw Error("Progress and transfer require distinct ports");
    const {mode,ca,cert,key,peerSha256}=peer;
    return {mode,ca,cert,key,peerSha256,projects,port,
      ...(peer.mode==="send"?{bind:peer.bind}:{hostname:peer.hostname})};
  };
  return {pair,board};
}

const send=z.strictObject({taskId:z.string().uuid(),planningId:z.string(),generation:z.number().int().positive()});
type Host=Pick<Task3ExecutionHost,"registeredOffer"|"handoffPacket"|"handoffPolicy"|"handoffContext"|"collectHandoff"|"readOnly">;
type Args=Parameters<typeof createDestination>;
function check(ok:unknown):asserts ok{if(!ok)throw Error("Pair unavailable");}

export class PairBlocked extends Error {
  constructor(readonly reason:"scope-occupied"|"profile-mismatch"){super("Pair unavailable");}
}

export function createPair(raw:unknown,held:()=>boolean,host:Host|null,connection:Args[2],profiles:Args[3]=[]){
  const parsed=config.parse(raw);
  // Resolve defaults from local registration only, before contacting a peer.
  const c=parsed.mode==="send"?parsed:{...parsed,repository:parsed.repository??localRepository(parsed.project)};
  function localRepository(project:string){
    const matches=profiles.filter(p=>p.active && p.project===project);
    if(matches.length!==1)throw new PairBlocked("profile-mismatch");
    return path.parse(matches[0].repository);
  }
  let active:{taskId:string;expires:number;stop:()=>void}|undefined;
  let sync:{link:ReturnType<typeof progressLink>;read:(previous?:string)=>Promise<ReturnType<typeof progressReply>>}|undefined;
  let destination:LocalDestination|undefined;
  let busy=false,closed=false;
  const blocked=()=>closed||held();
  function progressInfo(){
    if(!blocked() && sync && sync.link.expires>Date.now())return sync.link;
  }
  async function progress(id:string,previous?:string){
    const current=sync;
    check(current && id===progressInfo()?.id);
    const reply=await current.read(previous);
    check(current===sync && id===progressInfo()?.id);
    return reply;
  }
  function info(){
    if(blocked())return;
    return {mode:c.mode,project:c.project,target:c.target,
      ...(active && active.expires>Date.now()?{taskId:active.taskId,expires:active.expires}:{})};
  }
  function receiver(){
    return !blocked() && destination && destination.info.expires>Date.now()?destination:undefined;
  }
  async function start(input:unknown,store?:Participants,authority?:string){
    check(!blocked()&&!busy);
    busy=true;
    try{
      if(c.mode==="receive"){
        z.strictObject({}).parse(input);
        check(!receiver());
        const {scope,checkpoint,expires}=discoveredOffer.parse(await discoverTransfer(c));
        const {pin,target,allowedPaths}=scope;
        check(!blocked() && expires>Date.now() && expires<=Date.now()+65*60_000 &&
          pin.project===c.project && scope.repositoryId===c.repositoryId &&
          target.host===c.target.host && target.agent===c.target.agent &&
          allowedPaths.length && allowedPaths.every(p=>reviewPath.safeParse(p).success));
        if(profiles.filter(p=>p.active && p.project===pin.project && p.repository===c.repository &&
          allowedPaths.every(a=>p.allowedPaths.some(root=>a===root||a.startsWith(root+"/")))).length!==1)throw new PairBlocked("profile-mismatch");
        const checkout=join(c.checkoutRoot,pin.taskId+"-"+scope.epoch);
        const offer={...c,checkout,scope,checkpoint,expires};
        destination=createDestination(offer,blocked,connection,profiles);
        sync={link:progressLink(offer),read:previous=>readTransferProgress(offer,previous)};
        return;
      }
      const {taskId,planningId,generation}=send.parse(input);
      check(host && !host.readOnly && store && authority && (!active||active.expires<=Date.now()));
      const row=store.executionSource(planningId);
      check(row && row.taskId===taskId && row.authority===authority && row.project===c.project &&
        row.phase==="completed" && row.state==="closed" && row.generation===generation && row.draftId);
      const prior=store.transferStatus(taskId);
      const pin={taskId,planningId,generation,authority,project:c.project,revision:Number(row.revision),
        draftId:String(row.draftId),config:String(row.config),approval:String(row.approval)};
      const {repositoryId,target}=c;
      if(prior)check(prior.evidence===transferEvidence({...c,checkpoint:prior.checkpoint}) && !prior.verified?.acceptedAt && ["offered","received","claimed","review"].includes(prior.phase)
        && prior.scope.pin.generation===generation && prior.scope.repositoryId===repositoryId &&
        prior.scope.target.host===target.host && prior.scope.target.agent===target.agent &&
        prior.owner.host===c.owner.host && prior.owner.agent===c.owner.agent);
      const offer=prior?{scope:prior.scope,checkpoint:prior.checkpoint}:
        await host.registeredOffer({pin,repositoryId,target,epoch:1});
      check(!blocked() && store.executionSource(planningId)?.generation===generation);
      if(!prior)store.assertEditAvailable(c.project,offer.scope.allowedPaths,repositoryId);
      const expires=Date.now()+60*60_000;
      const config={...c,...offer,expires,discoverable:true};
      const stop=await serveTransfer(config,store,host,()=>!blocked());
      if(blocked()){stop();throw Error("Pair closed");}
      active={taskId,expires,stop};
      const evidence=transferEvidence(config);
      sync={link:progressLink(config),read:async previous=>progressReply(store.transferProgress(offer.scope,evidence),previous)};
    }finally{busy=false;}
  }
  return {repository:{project:c.project,repositoryId:c.repositoryId},info,receiver,progressInfo,progress,start,close(){closed=true;active?.stop();}};
}
export type Task3Pair=ReturnType<typeof createPair>;
