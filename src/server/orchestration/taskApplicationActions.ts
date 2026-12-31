// Host projections and eligibility only. No client paths, commands or model
// output can select an authority. Old private /1 receipts remain unchanged.
import {lstat,opendir,realpath} from "node:fs/promises";
import {join,resolve} from "node:path";
import {HumanReviewProofStore,isReviewRequestId} from "./humanReviewProof.ts";
import {applicationOperationIds,applicationPhaseId,readApplicationIntent,observeApplication,readReleasedApplication} from "./taskApplicationStore.ts";
import {applicationUndoPhaseId,observeApplicationUndo} from "./taskApplicationUndoStore.ts";
import {captureApplicationUndoPreview} from "./taskApplicationUndoPreview.ts";
import type {TaskApplicationActionState,TaskApplicationActionHistory,TaskApplicationUndoActionPreview} from "../../shared/taskApplication.ts";
export type ApplicationActionIdentity={runId:string;configSha256:string;bindingHash:string};
function check(value:unknown,reason:string):asserts value {if(!value)throw Error("Application action: "+reason)}
export function applicationActionId(operationId:string){check(isReviewRequestId(operationId)&&operationId===operationId.toLowerCase(),"operation identity invalid")}
/** Signed envelopes live outside operation directories. Include both domains
 * so a lost backup directory cannot make an old operation disappear from the
 * start gate. Stream the global proof namespace without a permanent global
 * receipt limit. Only this run's operation set is retained/bounded in memory.
 * A run index/migration for latency is a separate retention concern. */
async function actionCatalog(proofs:HumanReviewProofStore,identity:ApplicationActionIdentity) {
 const root=await lstat(proofs.root),canonical=await realpath(proofs.root),normal=(value:string)=>process.platform==="win32"?resolve(value).toLowerCase():resolve(value);
 check(root.isDirectory()&&!root.isSymbolicLink()&&normal(canonical)===normal(proofs.root),"proof catalog unsafe");
 const ids=new Set(await applicationOperationIds(proofs,identity.runId)),undos=new Set<string>();
 for await(const entry of await opendir(proofs.root,{bufferSize:32})){
  const name=entry.name;if(!name.toLowerCase().startsWith("task-application-"))continue;
  const match=/^task-application-(undo-)?([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\.json$/.exec(name);check(match,"unknown application receipt namespace");
  const saved=match[1]?await proofs.readTaskApplicationUndoReceiptById(match[2]):await proofs.readTaskApplicationReceiptById(match[2]);check(saved,"signed catalog changed");
  const row=saved.receipt;if(row.runId!==identity.runId)continue;
  check(row.configSha256===identity.configSha256&&row.bindingHash===identity.bindingHash,"signed catalog registration differs");applicationActionId(row.operationId);
  ids.add(row.operationId);if(match[1])undos.add(row.operationId);check(ids.size<=100,"operation catalog bound exceeded");
 }
 // Native reservations precede new signed phases. Include reservations that
 // appeared during enumeration; no current-process writer shares our slot.
 for(const id of await applicationOperationIds(proofs,identity.runId))ids.add(id);
 check(ids.size<=100,"operation catalog bound exceeded");return {ids:[...ids].sort(),undos};
}
/** Look for old signed phases before considering a new capture/reservation.
 * Missing storage cannot turn a signed old operation into a fresh writer. */
export async function applicationActionExists(proofs:HumanReviewProofStore,identity:ApplicationActionIdentity,operationId:string) {
 applicationActionId(operationId);let signed=false;
 for(const name of ["native-ready","intent","result","native-finish","native-recovery-intent","native-recovery-finish","released"] as const){
  const receipt=await proofs.readTaskApplicationReceiptById(applicationPhaseId(operationId,name));
  if(!receipt)continue;const row=receipt.receipt;
  check(row.runId===identity.runId&&row.operationId===operationId&&row.configSha256===identity.configSha256&&row.bindingHash===identity.bindingHash,"original operation belongs to another registration");signed=true;
 }
 return signed||(await actionCatalog(proofs,identity)).ids.includes(operationId);
}
async function undoExists(proofs:HumanReviewProofStore,identity:ApplicationActionIdentity,operationId:string) {
 for(const name of ["native-ready","intent","result","native-finish","native-recovery-intent","native-recovery-finish","released"] as const){
  const signed=await proofs.readTaskApplicationUndoReceiptById(applicationUndoPhaseId(operationId,name));if(!signed)continue;
  const row=signed.receipt;check(row.runId===identity.runId&&row.operationId===operationId&&row.configSha256===identity.configSha256&&row.bindingHash===identity.bindingHash,"undo registration differs");return true;
 }
 try {const stat=await lstat(join(proofs.root,"target-applications",identity.runId,operationId,"undo"));check(stat.isDirectory()&&!stat.isSymbolicLink(),"undo storage unsafe");return true}
 catch(error){if((error as NodeJS.ErrnoException).code==="ENOENT")return false;throw error}
}
// One local registration has exactly one application. Read the signed terminal
// evidence for that operation, never the board cache or a transferred result.
export async function releasedTask3Application(proofs:HumanReviewProofStore,operationId:string,configSha256:string) {
 applicationActionId(operationId);
 const signed=await proofs.readTaskApplicationReceiptById(applicationPhaseId(operationId,"released"));
 if(!signed)return;
 const identity=signed.receipt;
 check(identity.action==="released"&&identity.operationId===operationId&&identity.configSha256===configSha256,"application registration differs");
 const history=await readReleasedApplication(proofs,identity.runId,operationId);
 check(history.released.evidenceRef===signed.evidenceRef&&history.intent.manifest.reviewId==="task3-checkout:"+operationId,"application review differs");
 if(await undoExists(proofs,identity,operationId))return;
 return history;
}
export async function releasedTask3BoardStage(proofs:HumanReviewProofStore,operationId:string,configSha256:string) {
 const history=await releasedTask3Application(proofs,operationId,configSha256);
 if(!history)return;
 const {result}=history;
 if(result.data.outcome==="applied")return "applied" as const;
 if(result.data.outcome==="rolled_back")return "rolled-back" as const;
}
export async function readApplicationAction(proofs:HumanReviewProofStore,identity:ApplicationActionIdentity,operationId:string,enabled:boolean):Promise<TaskApplicationActionState> {
 applicationActionId(operationId);const catalog=await actionCatalog(proofs,identity);check(catalog.ids.includes(operationId),"operation not registered");
 return observeAction(proofs,identity,operationId,enabled,catalog.undos.has(operationId));
}
async function observeAction(proofs:HumanReviewProofStore,identity:ApplicationActionIdentity,operationId:string,enabled:boolean,signedUndo:boolean):Promise<TaskApplicationActionState> {
 const application=await observeApplication(proofs,identity.runId,operationId);
 let reason:TaskApplicationActionState["application"]["holdReason"]=null;
 if(application.status==="held"){
  reason="proof_unknown";
  try {const intent=await readApplicationIntent(proofs,identity.runId,operationId);
   reason=!intent?"preparation_unknown":!await proofs.readTaskApplicationReceiptById(applicationPhaseId(operationId,"result"))?"result_unknown":"finish_unknown";
  }catch{/* Cannot infer a phase from invalid evidence. */}
 }
 const undoRequested=signedUndo||await undoExists(proofs,identity,operationId),undo=undoRequested?await observeApplicationUndo(proofs,identity.runId,operationId):null;
 const notes={preparation_unknown:"反映の開始を照合できません。新しい反映は開始せず、保存状態を確認してください。",result_unknown:"反映の完了を照合できません。現在の編集を保持し、保存状態を確認してください。",finish_unknown:"結果の記録はありますが、操作の終了と結果保存を照合できません。保存状態を確認してください。",proof_unknown:"反映の記録を照合できません。現在の編集を保持し、保存状態を確認してください。"};
 return {schema:"negi-task-application-action-state/1",runId:identity.runId,configSha256:identity.configSha256,operationId,
  application:{status:application.status,holdReason:reason,note:reason?notes[reason]:application.note},
  undo:{status:undo?undo.status==="rolled_back"?"rolled_back":"held":"not_requested",note:undo?.note??"元に戻す操作の保存記録はありません。"},
  canInspectUndo:enabled&&application.status==="applied"&&!undoRequested};
}
export async function applicationActionHistory(proofs:HumanReviewProofStore,identity:ApplicationActionIdentity,enabled:boolean):Promise<TaskApplicationActionHistory> {
 const page:TaskApplicationActionHistory={schema:"negi-task-application-actions/1",runId:identity.runId,configSha256:identity.configSha256,enabled,status:"ready",entries:[]};
 try {const catalog=await actionCatalog(proofs,identity);
  for(const id of catalog.ids)page.entries.push(await observeAction(proofs,identity,id,enabled,catalog.undos.has(id)));return page;
 }catch{return {...page,status:"held",entries:[]}}
}
export async function applicationUndoActionPreview(proofs:HumanReviewProofStore,identity:ApplicationActionIdentity,operationId:string,enabled:boolean):Promise<TaskApplicationUndoActionPreview> {
 const state=await readApplicationAction(proofs,identity,operationId,enabled);
 const page:TaskApplicationUndoActionPreview={schema:"negi-task-application-undo-action-preview/1",runId:identity.runId,configSha256:identity.configSha256,operationId,
  status:"unavailable",canRollback:false,previewSha256:null,files:[],note:"この操作を元に戻すことはできません。保存状態を確認してください。"};
 if(!state.canInspectUndo)return page;
 const history=await readReleasedApplication(proofs,identity.runId,operationId);
 check(history.intent.manifest.configSha256===identity.configSha256&&history.intent.manifest.bindingHash===identity.bindingHash,"undo configuration differs");
 const preview=await captureApplicationUndoPreview(proofs,identity.runId,operationId);
 return {...page,status:preview.status,canRollback:preview.status==="ready",previewSha256:preview.previewSha256,files:preview.plan?.files??[],
  note:preview.status==="ready"?"現在の反映内容と退避した元のファイルを確認しました。表示した変更を元に戻せます。":preview.note};
}
export async function applicationUndoAlreadyRequested(proofs:HumanReviewProofStore,identity:ApplicationActionIdentity,operationId:string){
 applicationActionId(operationId);const catalog=await actionCatalog(proofs,identity);check(catalog.ids.includes(operationId),"operation not registered");return catalog.undos.has(operationId)||await undoExists(proofs,identity,operationId);
}
