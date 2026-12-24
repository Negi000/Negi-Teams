// Local operator only. No executable, model, instruction or path from the wire.
// One exact file operation in a private, quiescent standalone checkout per grant.
// This never fabricates a native provider outcome or a T3 verification.
import {proposalFor,proposalApproval} from "./transferProposal.ts";
import {createHash} from "node:crypto";
import {lstat,open,realpath,readFile} from "node:fs/promises";
import {dirname,join,resolve,relative,isAbsolute,sep} from "node:path";
import {inspectGitHandoff,projectResumeFile} from "./task3GitHandoff.ts";
import {readHandoffFile} from "./task3WorktreeGit.ts";
import {resumeRequest,type Destination} from "./task3Transfer.ts";

type Local=Destination & {receipt:string;step:{id:string;path:string;expected:string;replaceWith?:string}};
const sha=(value:string)=>createHash("sha256").update(value).digest("hex");
function check(ok:unknown):asserts ok {if(!ok)throw Error("T3.5 resume held");}
const absent=async(path:string)=>lstat(path).then(()=>false,(e:NodeJS.ErrnoException)=>{
  if(e.code==="ENOENT")return true;throw e;
});
export async function storage(c:Destination & {receipt:string}){
  check(isAbsolute(c.receipt)&&resolve(c.receipt)===c.receipt&&await realpath(dirname(c.receipt))===dirname(c.receipt));
  for(const dir of [c.checkout,c.repository,c.hooksRoot]){
    const p=relative(await realpath(dir),c.receipt);
    check(isAbsolute(p)||p.startsWith(".."+sep));
  }
}
async function inspect(c:Local){
  await storage(c);
  const remote=await resumeRequest(c,"preview");
  const {step}=c;
  check(typeof remote.workflowSha256==="string" && /^[0-9a-f]{64}$/.test(remote.workflowSha256) &&
    remote.phase==="received" && remote.epoch===c.scope.epoch+1 && remote.next?.id===step.id &&
    typeof step.expected==="string" && Buffer.byteLength(step.expected)<=65536 &&
    (step.replaceWith===undefined || (remote.next.access==="workspace-write" &&
      typeof step.replaceWith==="string" && step.expected!==step.replaceWith && Buffer.byteLength(step.replaceWith)<=65536)));
  const tree=await inspectGitHandoff(c.scope,c);
  check(tree.checkpoint===remote.checkpoint && await absent(c.receipt) && await absent(c.receipt+".intent"));
  const result=await projectResumeFile(c.scope,c,tree,step.path,step.expected,step.replaceWith);
  const summary={task:c.scope.pin.taskId,revision:c.scope.pin.revision,host:c.scope.target,
    config:c.scope.pin.config,base:c.scope.baseSha,checkout:c.checkout,
    source:c.peerSha256,expires:c.expires,remote,step,result,receipt:c.receipt};
  return {summary,approval:sha(JSON.stringify(summary))};
}
export function previewResume(input:Local){return inspect(structuredClone(input));}

// Registration does not claim the step or send file bytes. Keep preview() a pure read.
export async function requestResumeReview(input:Local,expected?:string){
  const c=structuredClone(input);
  const preview=await inspect(c);
  const p=proposalFor(preview);
  const approval=proposalApproval(preview.summary.task,preview.summary.remote,p);
  check(expected===undefined||expected===approval);
  const reply=await resumeRequest(c,"review",{"x-version":String(p.version),
    "x-approval":approval,"x-proposal":Buffer.from(JSON.stringify(p)).toString("base64url")});
  check(reply.approval===approval && Number.isSafeInteger(reply.expires) &&
    reply.expires<=p.expires && reply.expires>Date.now());
  return {summary:preview.summary,approval,expires:reply.expires,executionAuthorized:false};
}

export async function executeResume(input:Local,approved:string){
  const c=structuredClone(input);
  const preview=await inspect(c);
  const {summary}=preview;
  const {remote}=summary;
  check(preview.approval===approved || proposalApproval(summary.task,remote,proposalFor(preview))===approved);
  const grant=await resumeRequest(c,"claim",{"x-version":String(remote.version),"x-current":remote.checkpoint,
    "x-approval":approved});
  check(grant.version===remote.version+1&&/^[a-f0-9]{64}$/.test(grant.claim)&&Date.now()<c.expires);
  const {path,expected,replaceWith}=c.step;
  const before=await inspectGitHandoff(c.scope,c);
  check(before.checkpoint===remote.checkpoint);
  const bytes=await readHandoffFile(c.checkout,path,Buffer.byteLength(expected),sha(expected));
  check(bytes.equals(Buffer.from(expected))&&Date.now()<c.expires);
  const record={task:c.scope.pin.taskId,source:c.checkpoint,previous:remote.checkpoint,
    version:grant.version,claim:grant.claim,result:summary.result};
  async function persist(filename:string){
    const handle=await open(filename,"wx",0o600);
    try{
      await handle.writeFile(JSON.stringify(record));
      await handle.sync();
    }finally{await handle.close();}
  }
  if(replaceWith!==undefined){
    check(record.previous!==record.result);
    await persist(c.receipt+".intent");
    const name=join(c.checkout,path);
    check(await realpath(name)===name);
    const file=await open(name,"r+");
    try{
      const st=await file.stat({bigint:true}),named=await lstat(name,{bigint:true});
      check(st.isFile()&&named.isFile()&&st.nlink===1n&&st.dev===named.dev&&st.ino===named.ino&&
        st.size===BigInt(bytes.length)&&(await file.readFile()).equals(bytes));
      const content=Buffer.from(replaceWith);
      check((await file.write(content,0,content.length,0)).bytesWritten===content.length);
      await file.truncate(content.length);
      await file.sync();
    }finally{await file.close();}
    await readHandoffFile(c.checkout,path,Buffer.byteLength(replaceWith),sha(replaceWith));
  }
  const after=await inspectGitHandoff(c.scope,c);
  const others=(tree:typeof before)=>JSON.stringify(tree.summary.files.filter(f=>f.path!==path));
  check(after.checkpoint===summary.result && others(before)===others(after) && (replaceWith!==undefined || before.checkpoint===after.checkpoint));
  await persist(c.receipt);
  return recoverResume(c);
}

export async function recoverResume(input:Destination & {receipt:string}){
  const c=structuredClone(input);
  await storage(c);
  // A write may have reached disk just before the receipt was created.
  // A read-only check cannot be inferred from an unchanged checkout.
  const incomplete=await absent(c.receipt);
  const path=incomplete?c.receipt+".intent":c.receipt;
  const st=await lstat(path);
  check(st.isFile()&&st.nlink===1&&st.size<=2048);
  const record=JSON.parse(await readFile(path,"utf8"));
  if(incomplete)check(/^[0-9a-f]{64}$/.test(record.previous)&&record.previous!==record.result);
  check(record.task===c.scope.pin.taskId && record.source===c.checkpoint &&
    record.result===(await inspectGitHandoff(c.scope,c)).checkpoint);
  return resumeRequest(c,"finish",{"x-version":String(record.version),"x-claim":record.claim,"x-result":record.result});
}
