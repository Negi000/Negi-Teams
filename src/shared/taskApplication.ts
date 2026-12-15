/** Read-only preparation for applying a human-accepted V2 result. A ready
 * preview is not an application receipt and never authorizes a file writer. */
export interface TaskApplicationFile {
  path: string;
  operation: "add" | "modify" | "delete";
  before: { sha256: string; bytes: number; mode: string; blob: string } | null;
  after: { sha256: string; bytes: number; mode: string } | null;
}
export interface TaskApplicationTarget {
  repository: string;
  gitDirectory: string;
  commonDirectory: string;
  head: string;
  ref: string | null;
  /** The original Task did not record a destination branch. */
  originalRefKnown: false;
  identitySha256: string;
  gitStateSha256: string;
}
export interface TaskApplicationManifest {
  schema: "negi-task-application-capture/1";
  runId: string;
  configSha256: string;
  bindingHash: string;
  resultRevision: number;
  resultRef: string;
  reviewId: string;
  artifactSha256: string;
  acceptanceRef: string;
  pathIdentitySha256: string;
  target: TaskApplicationTarget;
  files: TaskApplicationFile[];
}
export interface TaskApplicationPreview {
  schema: "negi-task-application-preview/1";
  runId: string;
  configSha256: string;
  status: "unavailable" | "needs_review" | "held" | "ready";
  holdReason: "pending" | "conflict" | "unknown" | null;
  note: string;
  reviewId: string | null;
  canApply: boolean;
  previewSha256: string | null;
  manifest: TaskApplicationManifest | null;
}

export interface TaskApplicationOperationView {
  operationId: string;
  status: "applied" | "rolled_back" | "held";
  resultRef: string | null;
  note: string;
  canRollback: boolean;
}

export interface TaskApplicationHistory {
  schema: "negi-task-application-history/1";
  runId: string;
  configSha256: string;
  operations: TaskApplicationOperationView[];
}

/** Public observation of an original operation. These are saved historical
 * facts, not a claim that today's working tree still matches them. */
export interface TaskApplicationActionState {
  schema: "negi-task-application-action-state/1";
  runId: string; configSha256: string; operationId: string;
  application: { status: "applied" | "rolled_back" | "held";
    holdReason: "preparation_unknown" | "result_unknown" | "finish_unknown" | "proof_unknown" | null; note: string };
  undo: { status: "not_requested" | "rolled_back" | "held"; note: string };
  canInspectUndo: boolean;
}
export interface TaskApplicationActionHistory {
  schema: "negi-task-application-actions/1";
  runId: string; configSha256: string; enabled: boolean;
  status: "ready" | "held" | "unavailable";
  entries: TaskApplicationActionState[];
}
export interface TaskApplicationUndoActionPreview {
  schema: "negi-task-application-undo-action-preview/1";
  runId: string; configSha256: string; operationId: string;
  status: "ready" | "held" | "unavailable"; canRollback: boolean;
  previewSha256: string | null; note: string;
  files: Array<{ path: string; action: "remove_added_file" | "restore_original_object" | "restore_original_bytes" }>;
}
export interface TaskApplicationActionResult {
  schema: "negi-task-application-action-result/1";
  kind: "application" | "undo";
  state: TaskApplicationActionState;
  /** Operation evidence is durable even when the conversation notice failed. */
  notificationPending: boolean;
}
