import { readdir } from "node:fs/promises";
import { HumanReviewProofStore, isReviewRequestId, type HumanReviewReceipt } from "./humanReviewProof.ts";

/** Human approval files share one bounded catalog across Task versions. */
export const TASK_APPROVAL_CATALOG_LIMIT = 100;

export interface TaskApprovalCatalogEntry {
  id: string;
  receipt: HumanReviewReceipt;
}
export interface TaskApprovalCatalog {
  human: TaskApprovalCatalogEntry[];
  ignored: string[];
}

const auxiliary = /^task-(execution|planner)-([0-9a-f-]{36})\.json(?:\.pending-([0-9a-f-]{36}))?$/i;
const human = /^([0-9a-f-]{36})\.json$/i;
const hold = () => { throw Error("shared human approval catalog is full or requires reconciliation"); };

/**
 * Read every human receipt while the caller owns the shared writer lock.
 * Unknown names, malformed receipt bytes, and partial receipts are held for
 * recovery; Task execution/planner evidence has a separate strict namespace.
 */
export async function readTaskApprovalCatalog(proofs: HumanReviewProofStore): Promise<TaskApprovalCatalog> {
  const humanEntries: TaskApprovalCatalogEntry[] = [], ignored: string[] = [];
  for (const name of await readdir(proofs.root)) {
    if (name === "server-signing-key") { ignored.push(name); continue; }
    const execution = auxiliary.exec(name);
    if (execution && isReviewRequestId(execution[2]!) && (!execution[3] || isReviewRequestId(execution[3]))) {
      ignored.push(name); continue;
    }
    const match = human.exec(name);
    if (!match || !isReviewRequestId(match[1]!)) return hold();
    const id = match[1]!.toLowerCase(), receipt = await proofs.read(id);
    if (!receipt || receipt.id !== id) return hold();
    humanEntries.push({ id, receipt });
  }
  if (humanEntries.length > TASK_APPROVAL_CATALOG_LIMIT) return hold();
  return { human: humanEntries, ignored };
}

/** Check capacity immediately before publishing a new human receipt. */
export async function assertTaskApprovalCatalogCapacity(proofs: HumanReviewProofStore): Promise<TaskApprovalCatalog> {
  const catalog = await readTaskApprovalCatalog(proofs);
  if (catalog.human.length >= TASK_APPROVAL_CATALOG_LIMIT) return hold();
  return catalog;
}
