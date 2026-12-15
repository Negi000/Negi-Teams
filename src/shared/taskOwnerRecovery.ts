/**
 * Public, deliberately small projections for original owner recovery.
 *
 * The server keeps the signed owner dossier and native lease details private.
 * These contracts are the only shapes that may cross the authenticated Task
 * HTTP boundary.
 */
export type TaskOwnerRecoveryStatus = "recoverable" | "recovered" | "held" | "unavailable";

export interface TaskOwnerRecoveryPreview {
  schema: "negi-task-owner-recovery-preview/1";
  runId: string;
  configSha256: string;
  enabled: boolean;
  status: TaskOwnerRecoveryStatus;
  outcome: "verified" | "failed" | null;
  sourceSha256: string | null;
  note: string;
}

export interface TaskOwnerRecoveryResult {
  schema: "negi-task-owner-recovery-result/1";
  runId: string;
  configSha256: string;
  status: "recovered";
  outcome: "verified" | "failed";
  schedulerChanged: boolean;
}
