// Shared transport only. Each listener owns its routes and authorization scope.
import {createServer,request} from "node:https";
import {type IncomingMessage,type ServerResponse} from "node:http";
import {checkServerIdentity,type TLSSocket} from "node:tls";
import {isIP} from "node:net";
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";

type Common={ca:string;cert:string;key:string;peerSha256:string;port:number};
function check(ok:unknown):asserts ok {if(!ok)throw Error("T3.5 peer unavailable");}
export type Peer=Common & {hostname:string};
export async function credentials(c:Pick<Common,"ca"|"cert"|"key">){
  const [ca,cert,key]=await Promise.all([c.ca,c.cert,c.key].map(path=>readFile(path)));
  return {ca,cert,key,minVersion:"TLSv1.3" as const,rejectUnauthorized:true};
}
export const sha=(bytes:Buffer|string)=>createHash("sha256").update(bytes).digest("hex");

export function verifyPeer(c:Peer):typeof checkServerIdentity {
  return (name,cert)=>checkServerIdentity(name,cert) ??
    (sha(cert.raw)===c.peerSha256?undefined:Error("unexpected transfer peer"));
}

export function peerAddress(address:string) {
  const [a,b]=address.split(".").map(Number);
  return isIP(address)===4 && (address==="127.0.0.1" || (a===100 && b>=64 && b<=127));
}

export async function listenPeer(c:Common & {bind:string},
    handle:(req:IncomingMessage,res:ServerResponse)=>void|Promise<void>, timeout:number){
  check(peerAddress(c.bind));
  const tls=await credentials(c);
  const server=createServer({...tls,requestCert:true,handshakeTimeout:5000,requestTimeout:10000,
    headersTimeout:5000,maxHeaderSize:4096},async(req,res)=>{
    const socket=req.socket as TLSSocket;
    res.setHeader("Connection","close");
    res.setHeader("Cache-Control","no-store");
    try{
      check(socket.authorized && sha(socket.getPeerCertificate().raw)===c.peerSha256 &&
        !req.headers["transfer-encoding"]);
      await handle(req,res);
    }catch{
      if(!res.headersSent)res.writeHead(403).end();
      else res.destroy();
    }
  });
  server.maxConnections=4;
  server.setTimeout(timeout,s=>s.destroy());
  await new Promise<void>((resolve,reject)=>{
    server.once("error",reject);
    server.listen(c.port,c.bind,()=>resolve());
  });
  return ()=>{server.close();server.closeAllConnections();};
}

export class PeerDenied extends Error {}

export async function readPeer(c:Peer,path:"/v1/offer"|"/v1/progress"|"/v1/projects",headers?:Record<string,string>):Promise<unknown>{
  const max=path==="/v1/projects"?524288:path==="/v1/progress"?2048:65536;
  const tls=await credentials(c);
  return new Promise((resolve,reject)=>{
    const req=request({...tls,hostname:c.hostname,port:c.port,agent:false,
      checkServerIdentity:verifyPeer(c),method:"GET",path,headers,signal:AbortSignal.timeout(path==="/v1/offer"?10000:4000)},res=>{
      void (async()=>{
        if(res.statusCode===403)throw new PeerDenied("peer denied access");
        if(path!=="/v1/offer" && res.statusCode===304){res.resume();return;}
        const size=Number(res.headers["content-length"]);
        check(res.statusCode===200 && Number.isSafeInteger(size) && size>0 && size<=max);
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
