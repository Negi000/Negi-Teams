/** Public projection only. Native identities, paths, signatures and journal bytes
 * remain inside the registered host's scheduler recovery protocol. */
export interface SchedulerPrefixInspection {
  schema: "negi-scheduler-prefix-inspection/1";
  previewSha256: string;
  head: { seq: number; sha256: string };
  expectedBytes: number;
  observedBytes: number;
  missingBytes: number;
  status: "repairable" | "saved";
  modelTurnStarted: false;
  checksRerun: false;
}
