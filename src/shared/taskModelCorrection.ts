/** Browser projections contain no process handles, credentials or executable inputs. */
export interface TaskModelCorrectionPreview {
  schema: "negi-task-model-correction-preview/1";
  runId: string;
  sourceSha256: string;
  revision: number;
  artifactSha256: string;
  objective: string;
  allowedPaths: string[];
  feedback: Array<{ id: string; kind: string; scope: string; text: string }>;
  requested: { providerId: string; model: string; effort: string | null };
}
export interface TaskModelCorrectionState {
  schema: "negi-task-model-correction-state/1";
  runId: string;
  requestId: string;
  status: "queued" | "editing" | "checking" | "checks_queued" | "edited" | "preparation_pending" | "ready_for_adoption" |
    "published" | "failed" | "cancelled" | "needs_reconciliation";
  note: string;
  modelTurnStarted: boolean | null;
  fixedChecksPassed: boolean | null;
  revision: number | null;
  reviewId: string | null;
  canStop: boolean;
  canResume: boolean;
}
export interface TaskModelCorrectionAdoptionPreview {
  schema: "negi-task-model-correction-adoption-preview/1";
  runId: string;
  requestId: string;
  previewSha256: string;
  revision: number;
  artifactSha256: string;
  patch: string;
  files: Array<{ path: string; sha256: string | null; newText: string | null }>;
  feedback: Array<{ id: string; text: string }>;
  requested: { providerId: string; model: string; effort: string | null };
  fixedChecksPassed: true;
  /** Adopting a revision does not accept its quality or apply it to the repository. */
  humanAcceptance: null;
}

export interface TaskModelCorrectionRestorePreview {
  schema: "negi-task-model-correction-restore-preview/1";
  runId: string;
  requestId: string;
  previewSha256: string;
  candidatePatch: string;
  originalPatch: string;
  files: Array<{
    path: string;
    candidateSha256: string | null;
    originalSha256: string | null;
    candidateBytes: number | null;
    originalBytes: number | null;
    candidateText: string | null;
    originalText: string | null;
    candidateTextStatus: "absent" | "text" | "binary" | "too_large";
    originalTextStatus: "absent" | "text" | "binary" | "too_large";
  }>;
}

export interface TaskModelCorrectionRestoreState {
  schema: "negi-task-model-correction-restore-state/1";
  runId: string;
  requestId: string;
  operationId: string;
  previewSha256: string;
  status: "queued" | "restoring" | "restored" | "candidate_retained" | "cancelled" | "needs_reconciliation";
  note: string;
  canResume: boolean;
  canCancel: boolean;
  /** A fresh source/checkout check is still required before a new request. */
  canStartNew: boolean;
}
