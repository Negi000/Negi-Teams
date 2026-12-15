import { createHash } from "node:crypto";
import { join } from "node:path";
import { decodeHumanReviewReceipt, decodeSignedTaskReceipt, decodeTask3PlannerSourceReceipt, isReviewRequestId, task3PlannerSourceReference, taskReceiptReference,
  type HumanReviewProofStore, type SignedTaskReceiptKind, type SignedTaskReceiptTypes } from "./humanReviewProof.ts";
import type { ReadOnlyArchive } from "./storageArchiveSession.ts";
import { TASK3_PLANNER_SOURCE_MAX_BYTES } from "./task3PlannerSourceEvidence.ts";

export type ArchivedTaskProofReader=Pick<HumanReviewProofStore,"root"|"read"|"readTaskExecutionReceipt"|"readTaskExecutionReceiptById"|
  "readTaskResultRevisionReceipt"|"readTaskResultRevisionReceiptById"|"readTaskPlannerReceipt"|"findTaskPlannerDraft"|
  "readTaskApplicationReceipt"|"readTaskApplicationReceiptById"|"readTaskApplicationUndoReceiptById"|"readTaskAuthorityReceipt"|
  "readTask3PlannerSourceReceipt">;

/** Original logical proof namespace, with only immutable archive reads.
 * The returned object has no signing, publication, writer or admission method.
 * The enclosing Task/Review verifier must still check each receipt's scope. */
export async function openArchivedTaskProofs(snapshot:ReadOnlyArchive,root:string,maxReceiptBytes=24_000):Promise<ArchivedTaskProofReader> {
  snapshot.assertActive();
  if(!Number.isSafeInteger(maxReceiptBytes)||maxReceiptBytes<24_000||maxReceiptBytes>2_000_000||
    (await snapshot.stat(root))?.kind!=="directory")throw Error("Archived proof root or bound invalid");
  const key=await snapshot.readFile(join(root,"server-signing-key"),32);
  if(key.length!==32)throw Error("Archived proof key invalid");
  const readSigned=async<K extends SignedTaskReceiptKind>(kind:K,reference:string):Promise<SignedTaskReceiptTypes[K]>=>{
    snapshot.assertActive();
    const {id}=taskReceiptReference(kind,reference);
    const bytes=await snapshot.readFile(join(root,`task-${kind}-${id}.json`),kind==="planner"?96_000:24_000);
    return decodeSignedTaskReceipt(kind,reference,bytes,key,maxReceiptBytes);
  };
  const discover=async<K extends SignedTaskReceiptKind>(kind:K,id:string):Promise<{receipt:SignedTaskReceiptTypes[K];evidenceRef:string}|null>=>{
    snapshot.assertActive();
    if(!isReviewRequestId(id)||id!==id.toLowerCase())throw Error("Archived receipt identity invalid");
    const path=join(root,`task-${kind}-${id}.json`);
    if(await snapshot.stat(path)===null)return null;
    const bytes=await snapshot.readFile(path,kind==="planner"?96_000:24_000);
    const evidenceRef=`task-${kind}:${id}#sha256=${createHash("sha256").update(bytes).digest("hex")}`;
    return {receipt:decodeSignedTaskReceipt(kind,evidenceRef,bytes,key,maxReceiptBytes),evidenceRef};
  };
  async function readTaskAuthorityReceipt(id:string){
      snapshot.assertActive();
      if(!isReviewRequestId(id))return null;
      const path=join(root,id.toLowerCase()+".json");
      const info=await snapshot.stat(path);
      if(info===null)return null;
      if(info.kind!=="file"||info.size!>maxReceiptBytes)throw Error("Archived review receipt exceeds bound or is not a file");
      const bytes=await snapshot.readFile(path,maxReceiptBytes);
      return {receipt:decodeHumanReviewReceipt(id,bytes,key,maxReceiptBytes),bytes};
  }
  return Object.freeze({
    root,
    async read(id:string){return (await readTaskAuthorityReceipt(id))?.receipt??null;},
    readTaskAuthorityReceipt,
    readTaskExecutionReceipt:(reference:string)=>readSigned("execution",reference),
    readTaskExecutionReceiptById:(id:string)=>discover("execution",id),
    readTaskResultRevisionReceipt:(reference:string)=>readSigned("revision",reference),
    readTaskResultRevisionReceiptById:(id:string)=>discover("revision",id),
    readTaskPlannerReceipt:(reference:string)=>readSigned("planner",reference),
    async readTask3PlannerSourceReceipt(reference:string){
      snapshot.assertActive();
      const {id}=task3PlannerSourceReference(reference);
      return decodeTask3PlannerSourceReceipt(reference,await snapshot.readFile(join(root,`task-planner-${id}.json`),TASK3_PLANNER_SOURCE_MAX_BYTES),key);
    },
    async findTaskPlannerDraft(id:string){
      const saved=await discover("planner",id);
      if(saved&&saved.receipt.schema!=="negi-task-planner-receipt/2")throw Error("Saved versioned planner draft required");return saved;
    },
    readTaskApplicationReceipt:(reference:string)=>readSigned("application",reference),
    readTaskApplicationReceiptById:(id:string)=>discover("application",id),
    readTaskApplicationUndoReceiptById:(id:string)=>discover("application-undo",id),
  });
}
