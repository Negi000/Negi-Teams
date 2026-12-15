// Evidence reads only. Live defaults retain native file checks; archive callers
// pass an immutable reader explicitly. No writer, lease or provider is exposed.
import { lstat, realpath } from "node:fs/promises";
import { resolve } from "node:path";
import { readVersionedReviewFile } from "./versionedTaskReview.ts";
import { readProcessTreeExitEvidence, type ProcessTreeIdentity, type ProcessTreeReceipt } from "../master/windowsProcessTree.ts";
import type { HumanReviewProofStore } from "./humanReviewProof.ts";

export type TaskApplicationReadProofs = Pick<HumanReviewProofStore,"root"|"read"|"readTaskApplicationReceiptById"|"readTaskApplicationUndoReceiptById">;
export interface TaskApplicationReadIO {
  readFile(path:string,limit:number):Promise<Buffer>;
  assertDirectory(path:string):Promise<void>;
  assertFileIdentity(path:string,identity:{dev:string;ino:string}):Promise<void>;
  readExitEvidence(root:string,identity:ProcessTreeIdentity):Promise<{receipt:ProcessTreeReceipt;sha256:string}|null>;
}
const normal=(path:string)=>process.platform==="win32"?resolve(path).toLowerCase():resolve(path);
export const liveTaskApplicationReadIO:TaskApplicationReadIO=Object.freeze({
  readFile:readVersionedReviewFile,
  async assertDirectory(path:string) {
    const stat=await lstat(path);
    if(!stat.isDirectory()||stat.isSymbolicLink()||normal(await realpath(path))!==normal(path))throw Error("Task application: storage directory unsafe");
  },
  async assertFileIdentity(path:string,identity:{dev:string;ino:string}) {
    const stat=await lstat(path,{bigint:true});
    if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1n||String(stat.dev)!==identity.dev||String(stat.ino)!==identity.ino)
      throw Error("Native recovery: recovery progress object differs");
  },
  readExitEvidence:readProcessTreeExitEvidence,
});
