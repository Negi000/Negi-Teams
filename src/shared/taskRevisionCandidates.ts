export interface TaskRevisionCandidateView {
  requestId: string; revision: number | null; checkAttempt: number | null;
  status: "queued" | "validated" | "failed" | "abandoned" | "needs_reconciliation";
  canAbandon: boolean; reason: string | null; note: string;
}
export interface TaskRevisionCandidatePage {
  runId: string; configSha256: string; catalogSha256: string;
  items: TaskRevisionCandidateView[]; nextOffset: number | null;
}
