// Independent, read-only view of a single Core. Neither a handoff nor an
// execution capability. Both local configurations must name the same projects.
import {isAbsolute} from "node:path";
import {z} from "zod";
import type {Participants} from "../participants/store.ts";
import {listenPeer,peerAddress,PeerDenied,readPeer,sha} from "./peerTransport.ts";

const id=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/);
const file=z.string().refine(isAbsolute);
const common={
  projects:z.array(id).min(1).max(32).refine(ids=>new Set(ids).size===ids.length),
  ca:file,cert:file,key:file,peerSha256:z.string().regex(/^[a-f0-9]{64}$/),
  port:z.number().int().min(1).max(65535)
};
const address=z.string().refine(peerAddress);
const config=z.discriminatedUnion("mode",[
  z.strictObject({...common,mode:z.literal("send"),bind:address}),
  z.strictObject({...common,mode:z.literal("receive"),hostname:address})
]);

const count=z.number().int().nonnegative();
const task=z.strictObject({
  taskId:z.string().uuid(),
  stage:z.enum(["pending","planning","needs-reconciliation","expired","cancelled","revoked",
    "completed","failed","not-sent","interrupted","registered","active","ready","uncertain","closed",
    "checking","paused","applied","rolled-back",
    "offered","received","claimed","review","verified","accepted","published","recalled","redirected"]),
  owner:z.strictObject({host:id,agent:id}).optional(),
  completed:count.optional(),total:count.optional(),
  approval:z.enum(["requested","granted","expired"]).optional()
}).refine(t=>(t.completed===undefined?t.total===undefined:t.total!==undefined && t.completed<=t.total)
  && (!t.approval || t.stage==="received"));
const board=z.array(z.strictObject({project:id,tasks:z.array(task).max(30),more:z.boolean()})).min(1).max(32);

export type ProjectProgress={
  read:(previous?:string)=>Promise<{tag:string;groups:z.infer<typeof board>}|null>;
  close:()=>void;
};

export async function openProjectProgress(input:unknown,store:Pick<Participants,"projectProgress">|undefined,
    held:()=>boolean,localStage?:(draftId:string,config:string)=>string):Promise<ProjectProgress>{
  const c=config.parse(input);
  const projects=c.projects.sort();
  const scope=sha(JSON.stringify(["negi-projects/1",projects]));
  let closed=false;
  const available=()=>!closed && !held();
  const read=async(previous?:string,extended=true)=>{
    if(!available())throw Error("board held");
    const data=c.mode==="send"?store!.projectProgress(projects,localStage):
      await readPeer(c,"/v1/projects",{"x-negi-projects":scope,"x-negi-local-results":"1",...(previous?{"If-None-Match":previous}:{})});
    if(!available())throw Error("board held");
    if(data===undefined && previous)return null;
    const groups=board.parse(data);
    if(groups.length!==projects.length || groups.some((g,i)=>g.project!==projects[i]))
      throw new PeerDenied("unexpected project set");
    // Older strict viewers recognize acceptance but cannot distinguish a
    // local application from its undo. Hash the actual wire representation.
    if(!extended)for(const group of groups)for(const task of group.tasks){
      if(task.stage==="applied" || task.stage==="rolled-back")task.stage="accepted";
      if(task.stage==="checking" || task.stage==="paused")task.stage="registered";
    }
    const tag='"'+sha(JSON.stringify(groups))+'"';
    return tag===previous?null:{tag,groups};
  };
  let stop:(()=>void)|undefined;
  if(c.mode==="send"){
    if(!store)throw Error("board requires a participant store");
    stop=await listenPeer(c,async(req,res)=>{
      if(req.method!=="GET" || req.url!=="/v1/projects" || req.headers["x-negi-projects"]!==scope ||
        Number(req.headers["content-length"]??0)!==0)throw Error("invalid progress request");
      if(!available()){res.writeHead(503).end();return;}
      // A storage hold is temporary. Only an explicit denial ends the subscription.
      let reply;
      try{reply=await read(req.headers["if-none-match"],req.headers["x-negi-local-results"]==="1");}
      catch{res.writeHead(503).end();return;}
      if(!reply){res.writeHead(304).end();return;}
      const bytes=Buffer.from(JSON.stringify(reply.groups));
      res.writeHead(200,{"Content-Type":"application/json","Content-Length":bytes.length,"ETag":reply.tag}).end(bytes);
    },5000);
  }
  return {read,close:()=>{closed=true;stop?.();}};
}
