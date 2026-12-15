// Server-owned policy for the first code Task participant. Model profiles cannot
// define permissions. This baseline does not claim native tool/MCP isolation.
import { canonicalTaskBindingHash } from "./taskModelBinding.ts";
const policy = {
  schema: "negi-task-permission-policy/1", id: "code-workspace-v1",
  adapterId: "codex-app-server", adapterVersion: "negi-codex-adapter.1", providerId: "openai", loginMethod: "chatgpt",
  sandbox: "workspace-write", networkAccess: false, excludeTmpdirEnvVar: true, excludeSlashTmp: true,
  editableRoot: "registered-checkout", allowedPathsEnforcement: "fixed-verification",
  ignoredFiles: "none-at-admission-and-completion",
  approvalPolicy: "on-request", approvalsReviewer: "user", escalations: "declined",
  dynamicTools: "none", nativeTools: "provider-configured", nativeToolIsolation: "not-asserted",
  multiAgent: false, processContainment: "windows-job-membership", externalBrokers: "not-contained",
} as const;
export const CODE_TASK_PERMISSION_POLICY = Object.freeze({ id: policy.id, sha256: canonicalTaskBindingHash(policy) });
export function resolveTaskExecutionPolicy(reference: { id: string; sha256: string }) {
  if (reference.id !== CODE_TASK_PERMISSION_POLICY.id || reference.sha256 !== CODE_TASK_PERMISSION_POLICY.sha256)
    throw Error("Task permission policy unknown or changed; no fallback is permitted");
  return structuredClone(policy);
}
