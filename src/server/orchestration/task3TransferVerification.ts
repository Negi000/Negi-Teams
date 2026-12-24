// Only trusted local registration can supply commands. The source exposes a
// digest of the approved T3 checks, never a remote command to execute.
import {createHash} from "node:crypto";
import {mkdir,readFile,lstat,realpath} from "node:fs/promises";
import {join,isAbsolute,basename} from "node:path";
import {z} from "zod";
import {assertVerificationCoverage,type VerificationCommand} from "./vaultRunConfig.ts";
import {verifyConfiguredCheckout} from "./checkoutVerification.ts";
import {inspectGitHandoff} from "./task3GitHandoff.ts";
import {task3GitBaseTree,task3WorktreeDelta,task3ReviewText} from "./task3WorktreeGit.ts";
import {storage} from "./task3Resume.ts";
import {returnHandoff,resumeRequest,type Destination} from "./task3Transfer.ts";

export const localChecks=z.array(z.strictObject({
  requirement:z.string().min(1).max(1000),program:z.string().min(1).max(2048).refine(isAbsolute),
  args:z.array(z.string().max(2048)).max(30),timeoutMs:z.number().int().min(1).max(120000)
})).min(1).max(10);
const hash=(s:string|Buffer)=>createHash("sha256").update(s).digest("hex");
export function verificationPolicy(required:readonly string[],commands:readonly VerificationCommand[]){
  assertVerificationCoverage(required,commands);
  // Windows and Pi register their own absolute Node executable. Keep the
  // remaining commands and every argument, requirement and timeout exact.
  return hash(JSON.stringify(localChecks.parse(commands).map(c=>
    ["node","node.exe"].includes(basename(c.program))?{...c,program:"node"}:c)));
}
function check(value:unknown):asserts value{if(!value)throw Error("Unconfirmed transfer review");}

export async function reviewTransfer(c:Destination,root:string,commands:VerificationCommand[],
    remote:{version:number;checkpoint:string;verified?:{digest:string;policy:string;acceptedAt?:number}},
    consent:string|undefined,held:()=>boolean){
  const {version,checkpoint,verified}=remote;
  const {baseSha,allowedPaths,pin}=c.scope;
  const policy=verificationPolicy(commands.map(x=>x.requirement),commands);
  const headers={"x-version":String(version)};
  const peer=await resumeRequest(c,"policy",headers);
  check(peer.policy===policy);
  const runId=hash(JSON.stringify([pin.taskId,pin.config,checkpoint,policy,commands]));
  const outputDir=join(root,runId);
  await storage({...c,receipt:outputDir});
  const snapshot=async()=>{
    const tree=await inspectGitHandoff(c.scope,c);
    check(tree.checkpoint===checkpoint && tree.summary.files.length && !held() && Date.now()<c.expires);
    return tree.summary.files;
  };
  const files=await snapshot();
  const delta=await task3WorktreeDelta(c.checkout,await task3GitBaseTree(c.repository,baseSha),"self-contained-shallow");
  check(JSON.stringify(delta.map(x=>x.path))===JSON.stringify(files.map(x=>x.path)));
  const preview=[];
  let remaining=256*1024;
  for(const change of delta){
    const text=await task3ReviewText(c.repository,c.checkout,change,65536);
    check((!change.before||text.before!==null)&&(!change.after||text.after!==null));
    remaining-=Buffer.byteLength(text.before??"")+Buffer.byteLength(text.after??"");
    check(remaining>=0);
    preview.push({path:change.path,...text});
  }
  await snapshot();
  const approval=hash(JSON.stringify([runId,version,preview,peer.collect===true]));
  const detail={commands,preview,approval,collect:peer.collect===true};
  if(!consent){
    if(verified)check(verified.policy===policy);
    const attempted=await lstat(outputDir).then(()=>true,(e:NodeJS.ErrnoException)=>{
      if(e.code==="ENOENT")return false;
      throw e;
    });
    return {...detail,attempted,verified};
  }
  check(!verified && consent===approval);
  for(const {program} of commands)check((await lstat(program)).isFile() && await realpath(program)===program);
  const latest=await resumeRequest(c,"preview");
  check(latest.version===version && latest.phase==="review" && !held());
  // Exclusive directory creation also fences a second click after a restart.
  await mkdir(outputDir,{mode:0o700});
  await snapshot();
  const result=await verifyConfiguredCheckout({runId,checkout:c.checkout,outputDir,baseSha,
    allowedPaths,requiredVerification:commands.map(x=>x.requirement),commands});
  await snapshot();
  const filename=join(outputDir,"verification.json");
  const st=await lstat(filename);
  check(st.isFile() && st.nlink===1 && st.size<=128000 && await realpath(filename)===filename);
  const bytes=await readFile(filename);
  const digest=hash(bytes);
  check(result.evidenceRef.endsWith("#sha256="+digest));
  const proof=JSON.parse(bytes.toString("utf8"));
  if(result.outcome!=="passed" || JSON.stringify(proof.changedPaths)!==JSON.stringify(files.map(x=>x.path)))
    return {...detail,failed:true,failures:proof.checks.filter((x:{passed:boolean})=>!x.passed).map((x:{requirement:string})=>x.requirement),attempted:true};
  const saved=await resumeRequest(c,"verified",{...headers,"x-policy":policy,"x-current":checkpoint,"x-digest":digest});
  check(saved.verified?.digest===digest);
  // A lost upload reply must never cause the verification commands to run again.
  const returned=peer.collect!==true?undefined:!held() &&
    await returnHandoff(c,checkpoint,digest).then(()=>true,()=>false);
  return {...detail,verified:saved.verified,version:saved.version,returned};
}
