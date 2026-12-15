import { StagedTaskAuthorityChangedError } from "./versionedTaskApprovalEvidence.ts";

export type TaskStartupHoldReason = "task-contract-authority-changed";

/** Publish only a known diagnosis, never an exception message or private path. */
export function taskStartupHoldReason(error: unknown): TaskStartupHoldReason | null {
  return error instanceof StagedTaskAuthorityChangedError ? "task-contract-authority-changed" : null;
}
