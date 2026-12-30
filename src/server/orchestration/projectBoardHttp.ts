import type { IncomingMessage, ServerResponse } from "node:http";
import type { ProjectProgress } from "./projectProgress.ts";
import { PeerDenied } from "./peerTransport.ts";
import { json } from "./developmentIntake.ts";

// Both callers authenticate and restrict this to the local operator first.
export async function sendProjectBoard(req: IncomingMessage, res: ServerResponse,
  projects: ProjectProgress | "duplicate" | "configuration" | undefined) {
  const previous=req.headers["if-none-match"];
  if(!projects || typeof projects==="string")json(res,404,{});
  else if(req.method!=="GET")json(res,405,{});
  else if(previous!==undefined && !/^"[0-9a-f]{64}"$/.test(previous))json(res,400,{});
  else try{
    const reply=await projects.read(previous);
    if(!reply)res.writeHead(304,{"Cache-Control":"no-store"}).end();
    else {res.setHeader("ETag",reply.tag);json(res,200,reply.groups);}
  }catch(error){json(res,error instanceof PeerDenied?403:503,{});}
}
