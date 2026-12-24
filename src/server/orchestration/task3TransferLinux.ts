// Pi: only reversible tracked text edits. Git never stages or resets user files.
// An interrupted operation without a signed outcome remains held across restarts.
import {execFileSync} from "node:child_process";
import {lstat,mkdir} from "node:fs/promises";
import {join} from "node:path";
import {isDeepStrictEqual as same} from "node:util";
import type {HumanReviewProofStore} from "./humanReviewProof.ts";
import {canonicalTaskBindingHash as hash} from "./taskModelBinding.ts";
import type {TransferAction} from "./task3TransferApplication.ts";
import {captureTaskCorrectionDispatchTarget,captureTransferApplication,assertTaskApplicationRestored} from "./versionedTaskApplication.ts";
import {captureVersionedGitResult,VERSIONED_GIT_READ_OPTIONS,versionedGitReadEnvironment,type VersionedGitResult} from "./versionedTaskReview.ts";

function check(ok:unknown):asserts ok{if(!ok)throw Error("Transfer target changed");}
type Capture=Awaited<ReturnType<typeof captureTransferApplication>>;
export function linuxTransferAction({proofs,dir,repository,result,taskId,runId,receiptSha256,fresh,recapture}:{
  proofs:HumanReviewProofStore;dir:string;repository:string;result:VersionedGitResult;taskId:string;runId:string;
  receiptSha256:string;fresh:()=>void;recapture:()=>Promise<Capture>}){
  check(result.patch && result.files.every(x=>x.newText===null && x.sha256));
  const domain="task3-transfer-linux/1";
  function proof(phase:string){
    const h=hash({domain,taskId,phase});
    const id=[h.slice(0,8),h.slice(8,12),"5"+h.slice(13,16),"a"+h.slice(17,20),h.slice(20,32)].join("-");
    return {id,action:"operation" as const,caseId:domain+":"+taskId,runId,artifactSha256:receiptSha256,verificationRef:null};
  }
  async function committed(phase:string){
    const expected=proof(phase);
    const saved=await proofs.readTaskAuthorityReceipt(expected.id);
    if(!saved)return null;
    const {schema,at,source,data,...actual}=saved.receipt;
    check(source==="authenticated-browser"&&same(expected,actual)&&data?.phase===phase);
    return data;
  }
  async function started(phase:string){
    return lstat(join(dir,phase)).then(()=>true,(e:NodeJS.ErrnoException)=>{
      if(e.code!=="ENOENT")throw e;return false;
    });
  }
  function git(...args:string[]){
    execFileSync("git",[...VERSIONED_GIT_READ_OPTIONS,...args],{cwd:repository,env:versionedGitReadEnvironment(),
      input:result.patch,timeout:15000,stdio:"pipe"});
  }
  function patch(reverse:boolean,dry:boolean){
    git("apply","--whitespace=nowarn",...(reverse?["--reverse"]:[]),...(dry?["--check"]:[]),"-");
  }
  async function applied(){
    const target=await captureTaskCorrectionDispatchTarget(repository);
    git("diff","--cached","--quiet","HEAD","--");
    check(same(result,await captureVersionedGitResult(repository)));
    patch(true,true);
    return target;
  }
  const files=result.files.map(({path})=>({path}));
  return {
    async previous(input:TransferAction){
      const undo=await committed("undo");
      if(undo||await started("undo")){
        check(input.operation==="preview");
        return {status:undo?"rolled_back":"held"};
      }
      const saved=await committed("apply");
      if(!saved){
        if(!await started("apply"))return null;
        check(input.operation==="preview");
        return {status:"held"};
      }
      check(input.operation!=="apply");
      const target=await applied();
      check(hash(target)===saved.after);
      const previewSha256=hash({receiptSha256,target,operation:"undo"});
      if(input.operation==="preview")return {status:"applied",files,previewSha256};
      check(input.previewSha256===previewSha256);
      await mkdir(join(dir,"undo"));
      check(same(target,await applied()));
      fresh();
      patch(true,false);
      await assertTaskApplicationRestored({...target,gitStateSha256:String(saved.before)});
      await proofs.createCommitted({...proof("undo"),data:{phase:"undo",previewSha256}});
      return {status:"rolled_back"};
    },
    async apply(capture:Capture){
      const before=capture.manifest.target;
      patch(false,true);
      check((await recapture()).previewSha256===capture.previewSha256);
      await mkdir(join(dir,"apply"));
      fresh();
      patch(false,false);
      const target=await applied();
      check(same(before,{...target,gitStateSha256:before.gitStateSha256}));
      await proofs.createCommitted({...proof("apply"),data:{phase:"apply",before:before.gitStateSha256,
        after:hash(target),previewSha256:capture.previewSha256}});
      return {status:"applied",files,previewSha256:hash({receiptSha256,target,operation:"undo"})};
    }
  };
}
