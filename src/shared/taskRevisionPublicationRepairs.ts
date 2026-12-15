/** Browser projection only. Paths, receipt refs and event bytes stay on host. */
export interface TaskRevisionPublicationRepairInspection {
  schema: "negi-task-revision-publication-repair-inspection/1";
  runId: string; configSha256: string; bindingHash: string; adoptionRequestId: string; revision: number;
  status: "repairable" | "published"; previewSha256: string;
  targets: Array<{ kind: "task" | "review"; observedBytes: number; completeBytes: number;
    partialBytes: number; bytesToAppend: number; finalSha256: string }>;
  modelTurnStarted: false; checksRerun: false;
}
export interface TaskRevisionPublicationRepairPage {
  schema: "negi-task-revision-publication-repairs/1";
  runId: string; configSha256: string | null; enabled: boolean; offset: number;
  nextOffset: number | null; catalogSha256: string | null;
  entries: Array<{ adoptionRequestId: string; revision: number | null;
    status: "prepared" | "superseded" | "repairable" | "published" | "needs_reconciliation";
    note: string; inspection: TaskRevisionPublicationRepairInspection | null }>;
}
