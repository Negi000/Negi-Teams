/** Safe public projection. Internal artifacts, target paths and commands never
 * cross this boundary. Terminal cleanup has a separate host capability and
 * requires a fresh read-only native inspection plus human confirmation. */
export interface TaskApplicationPublicationEntry {
  operationId: string;
  kind: "application" | "undo";
  status: "held" | "recoverable" | "saved";
  outcome: "applied" | "rolled_back" | null;
  canRecover: boolean;
  previewSha256: string | null;
  note: string;
}
export interface TaskApplicationPublicationPage {
  schema: "negi-task-application-publication-page/1"|"negi-task-application-publication-page/2";
  nativeRecoveryEnabled?:true;
  runId: string;
  configSha256: string;
  enabled: boolean;
  status: "ready" | "held" | "unavailable";
  catalogSha256: string | null;
  offset: number;
  nextOffset: number | null;
  entries: TaskApplicationPublicationEntry[];
}
export interface TaskApplicationNativeRecoveryPreview {
 schema:"negi-task-application-native-recovery-preview/1";
 runId:string;configSha256:string;enabled:boolean;
 entry:Omit<TaskApplicationPublicationEntry,"status">&{status:TaskApplicationPublicationEntry["status"]|"native_recoverable"};
}
export interface TaskApplicationNativeRecoveryResult {
 schema:"negi-task-application-native-recovery-result/1";
 runId:string;configSha256:string;entry:TaskApplicationPublicationEntry;
}
export interface TaskApplicationPublicationResult {
  schema: "negi-task-application-publication-result/1";
  runId: string;
  configSha256: string;
  entry: TaskApplicationPublicationEntry;
}
