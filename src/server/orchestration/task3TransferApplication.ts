import {publishTaskResult,type Publication} from "./task3TransferPublish.ts";
import {randomUUID} from "node:crypto";
import {prepareStandaloneMove} from "./task3WorktreeGit.ts";
import {lstat,mkdir,realpath,rename,rm} from "node:fs/promises";
import {join} from "node:path";
import {isDeepStrictEqual as same} from "node:util";
import type {TaskApplicationTarget} from "../../shared/taskApplication.ts";
import type {Task3ExecutionAuthority} from "./task3ExecutionAuthority.ts";
import {exportGitHandoff,inspectCollectedSource,restoreGitHandoff,type HandoffScope} from "./task3GitHandoff.ts";
import {recordTransferAcceptance} from "./task3TransferAcceptance.ts";
import {captureTransferApplication} from "./versionedTaskApplication.ts";
import {captureVersionedGitResult} from "./versionedTaskReview.ts";
import {applicationActionExists,applicationUndoActionPreview,readApplicationAction} from "./taskApplicationActions.ts";
import {executeTaskApplication} from "./taskApplicationExecution.ts";
import {confirmTaskApplicationUndo,executeTaskApplicationUndo} from "./taskApplicationUndoExecution.ts";
import {linuxTransferAction} from "./task3TransferLinux.ts";

function check(ok:unknown):asserts ok{if(!ok)throw Error("Transfer result changed");}
async function location(root:string,checkpoint:string){
  check(/^[a-f0-9]{64}$/.test(checkpoint) && await realpath(root)===root);
  const dir=join(root,"return-"+checkpoint);
  const exists=await lstat(dir).then(s=>{check(s.isDirectory()&&!s.isSymbolicLink());return true;},
    (e:NodeJS.ErrnoException)=>{if(e.code!=="ENOENT")throw e;return false;});
  return {dir,exists,checkout:join(dir,"tree")};
}

export async function collectTransfer(authority:Pick<Task3ExecutionAuthority,"withRegisteredWorktreeRead">,
    scope:HandoffScope,checkpoint:string,packet:Buffer,writable:()=>void){
  let staging:string|undefined;
  try{
    // The authority performs closing signed reads and releases its configuration
    // writer AFTER the callback. Never publish or acknowledge inside the callback.
    const ready=await authority.withRegisteredWorktreeRead(scope.pin.draftId,async ({worktreeRoot,repository,source,config})=>{
      check(config.configSha256===scope.pin.config && config.assignment.baseSha===scope.baseSha &&
        same([...source.scope.allowedPaths].sort(),[...scope.allowedPaths].sort()));
      const {dir,checkout,exists}=await location(worktreeRoot,checkpoint);
      if(exists){
        check(packet.equals(await exportGitHandoff(scope,{repository,checkout},checkpoint)));
        return;
      }
      const pending=join(worktreeRoot,"collect-"+randomUUID());
      await mkdir(pending,{mode:0o700});
      staging=pending;
      const hooksRoot=join(pending,"hooks"),tree=join(pending,"tree");
      await mkdir(hooksRoot);
      await restoreGitHandoff(scope,{repository,checkout:tree,hooksRoot},checkpoint,packet);
      await prepareStandaloneMove(tree,checkout,scope.baseSha);
      return {worktreeRoot,dir,pending};
    });
    if(!ready)return;
    check(!(await location(ready.worktreeRoot,checkpoint)).exists);
    writable();
    await rename(ready.pending,ready.dir);
    staging=undefined;
  }finally{
    if(staging)await rm(staging,{recursive:true,force:true});
  }
}

export type TransferAction={operation:"preview"|"apply"|"undo"|Publication;receiptSha256:string;previewSha256?:string};
export async function transferApplication(authority:Task3ExecutionAuthority,current:Parameters<typeof recordTransferAcceptance>[1],
    input:TransferAction,writable:()=>void,hold:(target:TaskApplicationTarget)=>Promise<unknown>){
  const original=current(),{scope,current:checkpoint}=original;
  const {taskId,draftId:operationId}=scope.pin;
  const fresh=()=>{writable();check(same(original,current()));};
  const {receiptSha256,target}=await recordTransferAcceptance(authority,current,fresh,input.receiptSha256);
  const {repository,config,worktreeRoot,verification}=await authority.withRegisteredWorktreeRead(operationId,async x=>x);
  check(config.configSha256===scope.pin.config);
  const proofs=authority.registrations;
  const identity={runId:config.runId,configSha256:config.configSha256,bindingHash:config.assignment.hash};
  const {operation,previewSha256}=input;
  const publishing=operation==="publication"||operation==="commit"||operation==="remote"||operation==="push";
  let appliedPin:string|undefined;
  async function nativeState(){
    const state=await readApplicationAction(proofs,identity,operationId,true);
    if(state.application.status==="rolled_back" || state.undo.status==="rolled_back")return {status:"rolled_back"};
    if(!state.canInspectUndo)return {status:"held"};
    const undo=await applicationUndoActionPreview(proofs,identity,operationId,true);
    return {status:"applied",files:undo.files,previewSha256:undo.canRollback?undo.previewSha256:null};
  }
  if(process.platform==="win32" && await applicationActionExists(proofs,identity,operationId)){
    const state=await nativeState();
    if(publishing){
      check(state.status==="applied"&&state.previewSha256);
      appliedPin=state.previewSha256;
    }else{
      if(operation==="preview")return state;
      check(operation==="undo" && previewSha256 && state.previewSha256===previewSha256);
      const options={proofs,runId:config.runId,operationId,confirmationId:randomUUID(),previewSha256};
      fresh();
      await confirmTaskApplicationUndo(options);
      fresh();
      await executeTaskApplicationUndo(options);
      return nativeState();
    }
  }
  const {dir,checkout,exists}=await location(worktreeRoot,checkpoint);
  if(!exists){check(operation==="preview");return {status:"missing"};}
  const result=await captureVersionedGitResult(checkout);
  const assertSource=async()=>{
    check((await inspectCollectedSource(scope,{repository,checkout})).checkpoint===checkpoint);
    fresh();
  };
  await assertSource();
  const recapture=async()=>{
    const capture=await captureTransferApplication({repository,checkout,result,identity:{...identity,
      resultRevision:0,resultRef:join(proofs.root,taskId+".json")+"#sha256="+receiptSha256,
      reviewId:"task3-transfer:"+operationId,artifactSha256:receiptSha256,acceptanceRef:"user:http-review:"+taskId}},scope,checkpoint);
    let remaining=256*1024;
    for(const file of capture.captured){
      for(const bytes of [file.before,file.after]){
        if(!bytes)continue;
        remaining-=bytes.length;
        check(remaining>=0 && bytes.length<=65536 && !bytes.includes(0) && Buffer.from(bytes.toString("utf8")).equals(bytes));
      }
    }
    fresh();
    return capture;
  };
  const linux=process.platform==="linux"?linuxTransferAction({proofs,dir,repository,result,taskId,
    runId:config.runId,receiptSha256,fresh,recapture}):null;
  if(linux){
    const previous=await linux.previous(publishing?{...input,operation:"preview"}:input);
    if(publishing){
      check(previous?.status==="applied"&&previous.previewSha256);
      appliedPin=previous.previewSha256;
    }else if(previous)return previous;
  }
  if(publishing){
    check(appliedPin);
    return publishTaskResult({operation,previewSha256,taskId,receiptSha256,application:appliedPin,
      proofs,runId:identity.runId,repository,dir,checkout,result,fresh});
  }
  check(operation!=="undo");
  if(!target.ready||(!linux&&process.platform!=="win32")){
    check(operation==="preview");
    return {status:"held"};
  }
  const capture=await recapture();
  const pinned=capture.manifest.target;
  check(pinned.ref && pinned.ref===target.ref && pinned.head===target.head);
  if(!linux)check(!await hold(pinned));
  if(operation==="preview")return {status:"ready",head:pinned.head,ref:pinned.ref,
    previewSha256:capture.previewSha256,files:capture.captured.map(({path,before,after})=>({
      path,before:before?.toString("utf8")??null,after:after?.toString("utf8")??null}))};
  check(previewSha256===capture.previewSha256);
  fresh();
  if(linux)return linux.apply(capture);
  await executeTaskApplication({proofs,operationId,previewSha256,configSha256:config.configSha256,
    checkout,capture,commands:verification,assertSource,recapture});
  return nativeState();
}
