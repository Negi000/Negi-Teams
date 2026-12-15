// Production resident Masters must enforce the registered tool policy before
// launch. A filesystem read-only sandbox does not constrain inherited MCPs.
// Current App Server integration has no verified per-process empty MCP allowlist
// or web-search boundary. Keep it closed; metadata-only inspection is separate.
// Re-enable only with an enforced provider contract, not an empty merged table,
// a version string, a prompt instruction, or a browser-supplied opt-out.
export const RESIDENT_MASTER_TOOL_POLICY_HOLD_MESSAGE = "統括のツール制限を強制できないため、計画処理を保留しています。既存の依頼は再送していません。";
export class ResidentMasterToolIsolationHeldError extends Error {
  constructor() {
    super(RESIDENT_MASTER_TOOL_POLICY_HOLD_MESSAGE);
    this.name = "ResidentMasterToolIsolationHeldError";
  }
}
export function assertResidentMasterToolIsolation(): void {
  throw new ResidentMasterToolIsolationHeldError();
}
