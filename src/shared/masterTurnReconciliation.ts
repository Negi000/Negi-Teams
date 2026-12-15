/** A read-only inspection never grants another dispatch or releases capacity. */
export interface MasterTurnInspectionView {
  schema: "negi-master-turn-inspection/1";
  workId: string;
  threadId: string;
  turnId: string;
  model: string;
  effort: string;
  requestSha256: string;
  dispatchSha256: string;
  providerSha256: string;
  localEvidenceSha256: string;
  providerStatus: "completed" | "failed" | "interrupted" | "inProgress" | null;
  configuredAccountMatched: boolean;
  originalDispatchAccountVerified: false;
  itemInventory: null | { complete: boolean; itemCount: number; itemTypes: string[];
    sha256: string; noExecutableItems: boolean };
  heldReasons: Array<"provider-inspection-unavailable" | "configured-account-unavailable" |
    "provider-not-terminal" | "item-inventory-incomplete" | "original-dispatch-account-unverified" |
    "original-process-tree-unverified">;
  observedAt: string;
  canClose: false;
  schedulerSettled: false;
  executionStarted: false;
  automaticResend: false;
}
