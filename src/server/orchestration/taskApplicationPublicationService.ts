// Separate metadata/native-cleanup host capabilities. No target writer,
// original command replay, paths or commands from clients.
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { HumanReviewProofStore, isReviewRequestId } from "./humanReviewProof.ts";
import { canonicalTaskBindingHash } from "./taskModelBinding.ts";
import { applicationOperationIds } from "./taskApplicationStore.ts";
import { inspectTaskApplicationPublication, reconcileTaskApplicationRelease, reconcileTaskApplicationUndoRelease } from "./taskApplicationReleaseRecovery.ts";
import {inspectTaskApplicationNativeRecovery} from "./taskApplicationRecoveryPreview.ts";
import {recoverTaskApplicationNative} from "./taskApplicationNativeRecovery.ts";
import type { TaskApplicationPublicationPage, TaskApplicationPublicationResult,TaskApplicationNativeRecoveryPreview,TaskApplicationNativeRecoveryResult } from "../../shared/taskApplicationRecovery.ts";

type Identity = { runId: string; configSha256: string; bindingHash: string };
const sha = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
function check(value: unknown, reason: string): asserts value { if (!value) throw Error("Application publication: " + reason); }
export async function taskApplicationPublicationPage(proofs: HumanReviewProofStore, identity: Identity, enabled: boolean,
  offset = 0, catalogSha256?: string, nativeEnabled=false): Promise<TaskApplicationPublicationPage> {
  check(Number.isSafeInteger(offset) && offset >= 0 && offset <= 99 && (catalogSha256 === undefined || sha(catalogSha256)), "page identity invalid");
  const page: TaskApplicationPublicationPage = { schema: nativeEnabled?"negi-task-application-publication-page/2":"negi-task-application-publication-page/1",...(nativeEnabled?{nativeRecoveryEnabled:true as const}:{}),runId: identity.runId,
    configSha256: identity.configSha256, enabled, status: enabled ? "ready" : "unavailable", offset,
    catalogSha256: null, nextOffset: null, entries: [] };
  if (!enabled) return page;
  try {
    const ids = await applicationOperationIds(proofs, identity.runId);
    check(ids.length <= 100 && offset <= ids.length, "catalog exceeds bound or page is missing");
    const operations = [];
    for (const operationId of ids) {
      let undo = false;
      try {
        const stat = await lstat(join(proofs.root, "target-applications", identity.runId, operationId, "undo"));
        check(stat.isDirectory() && !stat.isSymbolicLink(), "undo reservation unsafe"); undo = true;
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
      operations.push({ operationId, undo });
    }
    const digest = canonicalTaskBindingHash({ ...identity, operations });
    check((offset === 0 || catalogSha256 !== undefined) && (catalogSha256 === undefined || catalogSha256 === digest), "catalog changed");
    page.catalogSha256 = digest;
    for (const { operationId, undo } of operations.slice(offset, offset + 10)) {
      page.entries.push(await inspectTaskApplicationPublication(proofs, identity, operationId, "application"));
      if (undo) page.entries.push(await inspectTaskApplicationPublication(proofs, identity, operationId, "undo"));
    }
    page.nextOffset = offset + 10 < ids.length ? offset + 10 : null;
    return page;
  } catch { return { ...page, status: "held", catalogSha256: null, entries: [], nextOffset: null }; }
}
export async function recoverTaskApplicationPublication(proofs: HumanReviewProofStore, identity: Identity,
  operationId: string, kind: "application" | "undo", previewSha256: string, assertWritable?: () => void): Promise<TaskApplicationPublicationResult> {
  check(isReviewRequestId(operationId) && operationId === operationId.toLowerCase() && (kind === "application" || kind === "undo") && sha(previewSha256), "operation identity invalid");
  const current = await inspectTaskApplicationPublication(proofs, identity, operationId, kind);
  check(current.previewSha256 === previewSha256 && current.status !== "held", "fresh preview required");
  if (current.status === "recoverable") {
    if (kind === "application") await reconcileTaskApplicationRelease(proofs, identity.runId, operationId, assertWritable);
    else await reconcileTaskApplicationUndoRelease(proofs, identity.runId, operationId, assertWritable);
  }
  const entry = await inspectTaskApplicationPublication(proofs, identity, operationId, kind);
  return { schema: "negi-task-application-publication-result/1", runId: identity.runId, configSha256: identity.configSha256, entry };
}
export async function taskApplicationNativeRecoveryPreview(proofs:HumanReviewProofStore,identity:Identity,operationId:string,kind:"application"|"undo",enabled:boolean,
 includePublication=false):Promise<TaskApplicationNativeRecoveryPreview> {
 check(isReviewRequestId(operationId)&&operationId===operationId.toLowerCase()&&(kind==="application"||kind==="undo"),"native operation identity invalid");
 const page:TaskApplicationNativeRecoveryPreview={schema:"negi-task-application-native-recovery-preview/1",runId:identity.runId,configSha256:identity.configSha256,enabled,
  entry:{operationId,kind,status:"held",outcome:null,canRecover:false,previewSha256:null,note:enabled?"復旧の条件を確認できません。保留しています。保護の有無は未確認です。":"このTaskでは終了状態の復旧を利用できません。"}};
 if(!enabled)return page;
 check((await applicationOperationIds(proofs,identity.runId)).includes(operationId),"native operation is not registered");
 const metadata=await inspectTaskApplicationPublication(proofs,identity,operationId,kind);
 if(metadata.status==="saved"||includePublication&&metadata.status==="recoverable")return {...page,entry:metadata};
 if(metadata.status==="recoverable")return {...page,entry:{...page.entry,note:"終了の署名を確認しました。保存状態を更新し、状態の保存を完了してください。"}};
 try {
  const native=await inspectTaskApplicationNativeRecovery(proofs,identity,operationId,kind);
  return {...page,entry:{...metadata,status:"native_recoverable",outcome:native.outcome,canRecover:true,previewSha256:native.previewSha256,
   note:"保存済みの完了内容と現在の状態を確認しました。必要な保護の解放と、結果の保存を完了できます。"}};
 } catch {return page}
}
export async function recoverTaskApplicationNativeRequest(proofs:HumanReviewProofStore,identity:Identity,operationId:string,kind:"application"|"undo",previewSha256:string,
 assertWritable?:()=>void):Promise<TaskApplicationNativeRecoveryResult> {
 check(isReviewRequestId(operationId)&&operationId===operationId.toLowerCase()&&(kind==="application"||kind==="undo")&&sha(previewSha256),"native operation identity invalid");
 check((await applicationOperationIds(proofs,identity.runId)).includes(operationId),"native operation is not registered");
 const fresh=await inspectTaskApplicationNativeRecovery(proofs,identity,operationId,kind);
 check(fresh.previewSha256===previewSha256,"fresh native inspection required");
 assertWritable?.();
 await recoverTaskApplicationNative(proofs,identity.runId,operationId,kind,
  {authorization:{schema:"negi-task-application-recovery-authorization/1",inspection:fresh.inspection,previewSha256},assertWritable});
 const entry=await inspectTaskApplicationPublication(proofs,identity,operationId,kind);
 check(entry.status==="saved","native recovery result unavailable");
 return {schema:"negi-task-application-native-recovery-result/1",runId:identity.runId,configSha256:identity.configSha256,entry};
}
