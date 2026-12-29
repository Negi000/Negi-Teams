// One operator-approved checkpoint and peer. Never mount on
// the participant or management server. Reviews use relative paths only.
import {z} from "zod";
import {parseProposal} from "./transferProposal.ts";
import { createServer, request } from "node:https";
import { checkServerIdentity, type TLSSocket } from "node:tls";
import { isIP } from "node:net";
import { createHash } from "node:crypto";
import { readFile, lstat } from "node:fs/promises";
import type { Participants } from "../participants/store.ts";
import type { Task3ExecutionHost } from "./task3ExecutionHost.ts";
import { exportGitHandoff, inspectGitHandoff, restoreGitHandoff, type HandoffScope } from "./task3GitHandoff.ts";

type Common={
  scope:HandoffScope; checkpoint:string; expires:number; port:number;
  ca:string; cert:string; key:string; peerSha256:string;
};
type Offer=Common & {discoverable?:boolean;bind:string; owner:{host:string;agent:string}};
export type Destination=Common & {hostname:string;repository:string;checkout:string;hooksRoot:string};
const limit=24*1024*1024;
function check(ok:unknown):asserts ok {if(!ok)throw Error("T3.5 transfer held");}
function live(c:Common){
  check(Number.isSafeInteger(c.expires)&&c.expires>Date.now()&&
    /^[0-9a-f]{64}$/.test(c.checkpoint)&&/^[0-9a-f]{64}$/.test(c.peerSha256)&&
    Number.isInteger(c.port)&&c.port>0&&c.port<=65535&&Number.isSafeInteger(c.scope.epoch)&&c.scope.epoch>=1);
}
type Peer=Pick<Common,"ca"|"cert"|"key"|"peerSha256"|"port"> & {hostname:string};
async function credentials(c:Pick<Common,"ca"|"cert"|"key">){
  const [ca,cert,key]=await Promise.all([c.ca,c.cert,c.key].map(path=>readFile(path)));
  return {ca,cert,key,minVersion:"TLSv1.3" as const,rejectUnauthorized:true};
}
const sha=(bytes:Buffer|string)=>createHash("sha256").update(bytes).digest("hex");

export function transferEvidence(c:Pick<Offer,"owner"|"checkpoint"|"peerSha256">){
  return sha(JSON.stringify(["negi-transfer/1",c.owner.host,c.owner.agent,c.checkpoint,c.peerSha256]));
}

const label=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/);
const progressSchema=z.strictObject({
  phase:z.enum(["waiting","offered","received","claimed","review","verified","accepted","published","cancelled","redirected"]),
  version:z.number().int().nonnegative(),completed:z.number().int().nonnegative(),total:z.number().int().nonnegative(),
  host:label.optional(),agent:label.optional(),
  stepApproval:z.enum(["requested","granted","expired"]).optional()
}).refine(p=>p.completed<=p.total && (!!p.host===!!p.agent) && (!p.stepApproval || p.phase==="received"));

export function progressLink(c:Pick<Common,"scope"|"checkpoint"|"expires">){
  const {pin,target,epoch,repositoryId}=c.scope;
  const id=sha(JSON.stringify([pin.project,pin.taskId,pin.generation,epoch,target.host,target.agent,repositoryId,c.checkpoint,c.expires]));
  return {id,project:pin.project,taskId:pin.taskId,expires:c.expires};
}

// Never include the raw plan, approval, paths, results or project-wide sequence.
// The tag also changes on publication, which does not advance the step version.
export function progressReply(value:unknown,previous?:string){
  const progress=progressSchema.parse(value);
  const tag='"'+sha(JSON.stringify(progress))+'"';
  return previous===tag?null:{tag,progress};
}

export async function serveTransfer(input:Offer,store:Pick<Participants,"transferExecution"|"resumeTransfer"> &
    Partial<Pick<Participants,"requestTransferReview"|"transferProgress">>,
    host:Pick<Task3ExecutionHost,"handoffPacket"> & Partial<Pick<Task3ExecutionHost,"handoffContext"|"handoffPolicy"|"collectHandoff"|"assertHandoffIdle">>,
    progressAllowed?:()=>boolean){
  const c=structuredClone(input);
  const [a,b]=c.bind.split(".").map(Number);
  check(isIP(c.bind)===4 && (c.bind==="127.0.0.1" || (a===100 && b>=64 && b<=127)));
  check(c.owner.host!==c.scope.target.host &&
    [c.owner.host,c.owner.agent,c.scope.target.host,c.scope.target.agent].every(v=>
      typeof v==="string" && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/.test(v)));
  live(c);
  const tls=await credentials(c);
  const evidence=transferEvidence(c);
  let busy=false,closed=false;
  const server=createServer({...tls,requestCert:true,handshakeTimeout:5000,requestTimeout:10000,
    headersTimeout:5000,maxHeaderSize:4096},async(req,res)=>{
    const socket=req.socket as TLSSocket;
    res.setHeader("Connection","close");
    res.setHeader("Cache-Control","no-store");
    if(busy){res.writeHead(409).end();return;}
    busy=true;
    try{
      live(c);
      check(!closed && socket.authorized && sha(socket.getPeerCertificate().raw)===c.peerSha256 &&
        !req.headers["transfer-encoding"]);
      if(c.discoverable===true && req.method==="GET" && req.url==="/v1/offer"){
        check((req.headers["content-length"]??"0")==="0");
        const body=Buffer.from(JSON.stringify({scope:c.scope,checkpoint:c.checkpoint,expires:c.expires}));
        check(body.length<=65536);
        res.writeHead(200,{"Content-Length":body.length,"Content-Type":"application/json"}).end(body);
        return;
      }
      check(req.headers["x-checkpoint"]===c.checkpoint);
      if(req.method==="GET" && req.url==="/v1/progress"){
        check(progressAllowed?.() && store.transferProgress && (req.headers["content-length"]??"0")==="0"
          && req.headers["x-progress-id"]===progressLink(c).id);
        // First-generation receivers reject unknown fields. Only send the
        // additional state to receivers that explicitly support it.
        const includeApproval=req.headers["x-negi-step-approval"]==="1";
        const reply=progressReply(store.transferProgress(c.scope,evidence,includeApproval),req.headers["if-none-match"]);
        if(!reply){res.writeHead(304).end();return;}
        const body=Buffer.from(JSON.stringify(reply.progress));
        res.writeHead(200,{"Content-Length":body.length,"Content-Type":"application/json","ETag":reply.tag}).end(body);
        return;
      }
      if(req.method==="POST" && req.url==="/v1/result"){
        const size=Number(req.headers["content-length"]);
        check(host.collectHandoff && Number.isSafeInteger(size) && size>0 && size<=limit);
        const current=()=>store.resumeTransfer(c.scope.pin.taskId,evidence,{action:"preview"});
        const state=current();
        check("next" in state && state.phase==="review" && state.verified && state.workflow &&
          state.verified.digest===req.headers["x-digest"] && state.checkpoint===req.headers["x-current"]);
        const chunks:Buffer[]=[];
        let total=0;
        for await(const chunk of req){total+=chunk.length;check(total<=size);chunks.push(chunk);}
        live(c);
        check(!closed && req.complete && total===size && current().version===state.version);
        await host.collectHandoff(c.scope,state.checkpoint,Buffer.concat(chunks));
        res.writeHead(204).end();
        return;
      }
      check((req.headers["content-length"]??"0")==="0");
      if(req.method==="GET" && req.url==="/v1/packet"){
        const {packet:data,boundary,workflow}=await host.handoffPacket(c.scope,c.checkpoint);
        live(c);
        check(!closed && !socket.destroyed && data.length<=limit);
        host.assertHandoffIdle?.();
        const state=store.transferExecution(c.scope,c.owner,c.checkpoint,evidence,"offer",boundary,c.peerSha256,workflow);
        if(state==="transferred"){res.writeHead(204).end();return;}
        res.writeHead(200,{"Content-Length":data.length,"Content-Type":"application/octet-stream"}).end(data);
      }else if(req.url==="/v1/resume" && req.headers["x-action"]==="context"){
        check(req.method==="GET" && host.handoffContext);
        const current=()=>store.resumeTransfer(c.scope.pin.taskId,evidence,{action:"preview"});
        const snapshot=current();
        check("next" in snapshot && snapshot.phase==="received" && snapshot.next && snapshot.workflow &&
          String(snapshot.version)===req.headers["x-version"]);
        const context=await host.handoffContext(c.scope,snapshot.next.id,snapshot.results??[]);
        live(c);
        const data=Buffer.from(JSON.stringify(context));
        check(!closed && data.length<=256*1024 && current().version===snapshot.version);
        res.writeHead(200,{"Content-Length":data.length,"Content-Type":"application/json"}).end(data);
      }else if(req.url==="/v1/resume" && ["policy","verified"].includes(String(req.headers["x-action"]))){
        const task=c.scope.pin.taskId;
        const state=store.resumeTransfer(task,evidence,{action:"preview"});
        check("next" in state && state.phase==="review" && state.workflow && host.handoffPolicy &&
          String(state.version)===req.headers["x-version"]);
        const policy=await host.handoffPolicy(c.scope);
        live(c);
        check(!closed && !socket.destroyed);
        const report=req.headers["x-action"]==="verified";
        check(report ? req.method==="POST" && req.headers["x-policy"]===policy &&
          req.headers["x-current"]===state.checkpoint && typeof req.headers["x-digest"]==="string" : req.method==="GET");
        const reply=report?store.resumeTransfer(task,evidence,{action:"verified",version:state.version,
          checkpoint:state.checkpoint,policy,digest:String(req.headers["x-digest"])}):{policy,collect:!!host.collectHandoff};
        const data=Buffer.from(JSON.stringify(reply));
        res.writeHead(200,{"Content-Length":data.length,"Content-Type":"application/json"}).end(data);
      }else if(req.url==="/v1/resume"){
        const action=req.headers["x-action"];
        const version=Number(req.headers["x-version"]);
        const field=(name:string)=>{const v=req.headers[name];check(typeof v==="string");return v;};
        check(action==="preview" ? req.method==="GET" :
          req.method==="POST" && (action==="claim"||action==="finish"||action==="review") && Number.isSafeInteger(version));
        const review=()=>{
          const p=parseProposal(field("x-proposal"));
          check(store.requestTransferReview && p.version===version && p.expires<=c.expires);
          return store.requestTransferReview(c.scope.pin.taskId,evidence,p,field("x-approval"));
        };
        const reply=action==="review"?review():store.resumeTransfer(c.scope.pin.taskId,evidence,
          action==="preview"?{action}:action==="claim"?{action,version,approval:field("x-approval"),checkpoint:field("x-current")}:
          {action:"finish",version,claim:field("x-claim"),result:field("x-result")});
        const json=Buffer.from(JSON.stringify(reply));
        res.writeHead(200,{"Content-Length":json.length,"Content-Type":"application/json"}).end(json);
      }else{
        check(req.method==="POST" && req.url==="/v1/receipt");
        check(store.transferExecution(c.scope,c.owner,c.checkpoint,evidence,"accept")==="transferred");
        res.writeHead(204).end();
      }
    }catch{res.writeHead(403).end();}
    finally{busy=false;}
  });
  server.maxConnections=4;
  server.setTimeout(120000,s=>s.destroy());
  await new Promise<void>((resolve,reject)=>{
    server.once("error",reject);
    server.listen(c.port,c.bind,()=>resolve());
  });
  const close=()=>{closed=true;clearInterval(timer);server.close();server.closeAllConnections();};
  const timer=setInterval(()=>{if(Date.now()>=c.expires)close();},1000);
  timer.unref();
  return close;
}

function verifyPeer(c:Peer):typeof checkServerIdentity {
  return (name,cert)=>checkServerIdentity(name,cert) ??
    (sha(cert.raw)===c.peerSha256?undefined:Error("unexpected transfer peer"));
}

// Only a locally configured peer can discover the currently offered checkpoint.
// No TLS settings, credentials or local paths are exchanged.
export function discoverTransfer(c:Peer){
  return readPeer(c,"/v1/offer");
}

export async function readTransferProgress(c:Peer & Common,previous?:string){
  live(c);
  const value=await readPeer(c,"/v1/progress",{"x-checkpoint":c.checkpoint,
    "x-progress-id":progressLink(c).id,"x-negi-step-approval":"1",...(previous?{"If-None-Match":previous}:{})});
  live(c);
  if(value===undefined){check(previous);return null;}
  return progressReply(value,previous);
}

async function readPeer(c:Peer,path:"/v1/offer"|"/v1/progress",headers?:Record<string,string>):Promise<unknown>{
  const tls=await credentials(c);
  return new Promise((resolve,reject)=>{
    const req=request({...tls,hostname:c.hostname,port:c.port,agent:false,
      checkServerIdentity:verifyPeer(c),method:"GET",path,headers,signal:AbortSignal.timeout(path==="/v1/progress"?4000:10000)},res=>{
      void (async()=>{
        if(path==="/v1/progress" && res.statusCode===304){res.resume();return;}
        const size=Number(res.headers["content-length"]);
        check(res.statusCode===200 && Number.isSafeInteger(size) && size>0 && size<=(path==="/v1/progress"?2048:65536));
        const chunks:Buffer[]=[];
        let total=0;
        for await(const chunk of res){total+=chunk.length;check(total<=size);chunks.push(chunk);}
        check(res.complete && total===size);
        return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
      })().then(resolve,e=>{res.destroy();reject(e);});
    });
    req.on("error",reject);
    req.end();
  });
}

async function connect(input:Destination){
  const c=structuredClone(input);
  live(c);
  const tls=await credentials(c);
  function exchange(receipt:boolean,headers?:Record<string,string>,packet?:Buffer){
    live(c);
    return new Promise<Buffer|null>((resolve,reject)=>{
      const req=request({...tls,hostname:c.hostname,port:c.port,agent:false,
        checkServerIdentity:verifyPeer(c),
        method:receipt?"POST":"GET",path:packet?"/v1/result":headers?"/v1/resume":receipt?"/v1/receipt":"/v1/packet",
        headers:{"x-checkpoint":c.checkpoint,...headers,...(packet?{"content-length":packet.length}:{})},signal:AbortSignal.timeout(120000)},res=>{
        void (async()=>{
          if(res.statusCode===204){res.resume();return null;}
          const size=Number(res.headers["content-length"]);
          check((headers || !receipt) && res.statusCode===200 && Number.isSafeInteger(size)&&size>0&&size<=(headers?256*1024:limit));
          const chunks:Buffer[]=[];
          let total=0;
          for await(const chunk of res){total+=chunk.length;check(total<=size);chunks.push(chunk);}
          check(res.complete && total===size);
          return Buffer.concat(chunks);
        })().then(resolve,e=>{res.destroy();reject(e);});
      });
      req.on("error",reject);
      req.end(packet);
    });
  }
  return exchange;
}

export async function returnHandoff(c:Destination,checkpoint:string,digest:string){
  const exchange=await connect(c);
  const packet=await exportGitHandoff(c.scope,c,checkpoint);
  check(await exchange(true,{"x-current":checkpoint,"x-digest":digest},packet)===null);
}

export async function resumeRequest(c:Destination,action:"preview"|"claim"|"finish"|"review"|"context"|"policy"|"verified",fields:Record<string,string>={}){
  const exchange=await connect(c);
  const reply=await exchange(action!=="preview"&&action!=="context"&&action!=="policy",{...fields,"x-action":action});
  check(reply);
  return JSON.parse(reply.toString("utf8"));
}

export async function receiveTransfer(input:Destination){
  const c=structuredClone(input);
  const exchange=await connect(c);
  const packet=await exchange(false);
  live(c);
  const existing=await lstat(c.checkout).catch(e=>{if(e.code!=="ENOENT")throw e;return null;});
  if(!existing){
    check(packet);
    await restoreGitHandoff(c.scope,c,c.checkpoint,packet);
  }else{
    // Lost receipt or client restart. Never rewrite even a single existing file.
    check(existing.isDirectory() && (await inspectGitHandoff(c.scope,c)).checkpoint===c.checkpoint);
  }
  if(packet)await exchange(true);
  return {checkpoint:c.checkpoint,received:true,executionAuthorized:false};
}
