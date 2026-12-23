// Both peers compute the operator's approval from the same public description.
// The commitment also binds the private preview (including checkout and receipt).
import {createHash} from "node:crypto";
import {z} from "zod";
import type {previewResume} from "./task3Resume.ts";

const digest=z.string().regex(/^[a-f0-9]{64}$/);
export const reviewPath=z.string().regex(/^[a-zA-Z0-9_./-]{1,512}$/)
  .refine(path=>path.split("/").every(p=>p && p!=="." && p!==".."));
const schema=z.strictObject({
  version:z.number().int().positive(),expires:z.number().int().positive(),
  path:reviewPath,before:digest,after:digest.nullable(),result:digest,commitment:digest
});
export type Proposal=z.infer<typeof schema>;
const sha=(s:string)=>createHash("sha256").update(s).digest("hex");

export function proposalFor({summary:s,approval}:Awaited<ReturnType<typeof previewResume>>):Proposal{
  const {step}=s;
  return schema.parse({version:s.remote.version,expires:s.expires,path:step.path,before:sha(step.expected),
    after:step.replaceWith===undefined?null:sha(step.replaceWith),result:s.result,
    commitment:sha("negi-private-preview/1:"+approval)});
}
export function proposalApproval(taskId:string,remote:{epoch:number;checkpoint:string;workflowSha256:string},
    p:Proposal){
  return sha(JSON.stringify(["negi-review/1",taskId,remote.epoch,remote.checkpoint,remote.workflowSha256,
    p.version,p.expires,p.path,p.before,p.after,p.result,p.commitment]));
}
export function parseProposal(encoded:string){
  if(!/^[A-Za-z0-9_-]{1,1600}$/.test(encoded))throw Error("Invalid proposal");
  const bytes=Buffer.from(encoded,"base64url");
  return schema.parse(JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes)));
}
