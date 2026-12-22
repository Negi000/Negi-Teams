// Native /3 wire encoding only. These bytes are data, never a signed Task,
// worktree claim, process admission, account observation or execution capability.
// A host factory must authenticate all originals before publishing/using them.
import { createHash } from "node:crypto";
import { win32 } from "node:path";
import { parseTypedTaskExecutionConfig, type TypedTaskExecutionConfig } from "./typedTaskExecutionConfig.ts";
import { assertExecutionContractDataBudget } from "./providerExecutionContract.ts";
import { canonicalTaskBindingJson as json } from "./taskModelBinding.ts";
import { task3StepIdentity, workflowCheck as check, workflowFreeze, type Task3StepRequest } from "./task3Workflow.ts";

export const TASK3_NATIVE_CODEC = Object.freeze({ adapterId: "codex-app-server", adapterVersion: "negi-codex-task3.1", providerId: "openai" });
const nativeTools = ["apply_patch", "exec_command", "view_image", "write_stdin"] as const;
const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
const digest = (value: unknown) => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const same = (left: unknown, right: unknown) => json(left) === json(right);
const unicode = (text: string) => Buffer.from(text, "utf8").toString("utf8") === text;

export interface Task3NativePolicy {
  schema: "negi-task3-native-policy/1";
  runId: string; projectId: string; claimId: string; stepId: string; roleId: string;
  configSha256: string; assignmentHash: string; roleDefinitionHash: string; bindingHash: string;
  profileHash: string; policyHash: string; accountRef: string; providerId: string; adapterId: string; adapterVersion: string;
  model: string; parameters: { effort?: string }; cwd: string;
  filesystem: "read-only" | "workspace-write"; network: "denied" | "allowed"; tools: string[];
  instructionsSha256: string; promptSha256: string; requestSha256: string; expiresAtUnixMs: number;
}
export interface Task3NativeEncoding {
  policy: Task3NativePolicy;
  policyJson: string;
  policySha256: string;
  threadParameters: {
    cwd: string; model: string; modelProvider: string; sandbox: "read-only" | "workspace-write";
    approvalPolicy: "on-request"; approvalsReviewer: "user"; ephemeral: false; baseInstructions: string;
    config: { sandbox_workspace_write: { network_access: boolean; exclude_tmpdir_env_var: true; exclude_slash_tmp: true }; model_reasoning_effort?: string };
  };
  turnInput: { input: [{ type: "text"; text: string; text_elements: [] }]; effort?: string };
}
function localWindowsPath(path: string) {
  check(typeof path === "string" && path.length >= 4 && path.length <= 2048 && win32.isAbsolute(path) &&
    /^[A-Z]:\\/.test(path) && !path.includes("/") && !path.includes("~") && unicode(path), "native checkout path codec unsupported");
  for (const part of path.slice(3).split("\\")) {
    check(part && part !== "." && part !== ".." && !/[. ]$/.test(part) && !/[\x00-\x1f\x7f-\x9f<>\"|?*:]/.test(part) &&
      !/^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[1-9]|LPT[1-9])$/i.test(part.split(".", 1)[0]!), "native checkout path codec unsupported");
  }
}
type ToolAssignment = TypedTaskExecutionConfig["assignment"];
type ToolRole = Pick<ToolAssignment["roles"][number], "definition" | "binding">;
export function projectTask3NativeTools(assignment: Pick<ToolAssignment, "workflow" | "policy"> & { roles: ToolRole[] }, role: ToolRole) {
  const profile = role.binding.profile;
  if (profile.adapterId !== TASK3_NATIVE_CODEC.adapterId || profile.adapterVersion !== TASK3_NATIVE_CODEC.adapterVersion ||
    profile.providerId !== TASK3_NATIVE_CODEC.providerId) return undefined;
  const selected = assignment.policy.tools;
  if (!Array.isArray(selected) || new Set(selected).size !== selected.length) return undefined;
  const preset = same(selected, ["provider-native"]);
  if (!preset && !selected.every(tool => nativeTools.includes(tool as typeof nativeTools[number]))) return undefined;
  if (!preset && selected.includes("apply_patch") && role.definition.access === "read-only" &&
    !assignment.roles.some(({ definition }) => definition.access === "workspace-write" &&
      assignment.workflow.steps.some(step => step.role.id === definition.id))) return undefined;
  return (preset ? nativeTools : selected).filter(tool => role.definition.access !== "read-only" || tool !== "apply_patch").sort();
}
function assertRequest(config: TypedTaskExecutionConfig, request: Task3StepRequest) {
  assertExecutionContractDataBudget(request);
  check(request && typeof request === "object" && !Array.isArray(request), "native step request required");
  const step = config.assignment.workflow.steps.find(step => step.id === request.stepId);
  check(step, "native step not in approved workflow");
  const role = config.assignment.roles.find(role => role.definition.id === step.role.id);
  check(role, "native role unavailable");
  const { predecessors, ...fixed } = request;
  check(same(fixed, { schema: "negi-task3-step-request/1", claimId: task3StepIdentity(config, step.id, "claim"),
    runId: config.runId, projectId: config.projectId, configSha256: config.configSha256, assignmentHash: config.assignment.hash,
    stepId: step.id, cwd: config.checkout, role: role.definition, binding: role.binding, policy: config.assignment.policy,
    effectiveFilesystem: role.definition.access, contract: config.contract, context: config.context }), "native request differs from fixed Task");
  check(Array.isArray(predecessors) && same(predecessors.map(row => row.stepId), step.contextFrom), "native predecessor order differs");
  for (const predecessor of predecessors) {
    const sourceStep = config.assignment.workflow.steps.find(step => step.id === predecessor.stepId)!;
    const sourceRole = config.assignment.roles.find(role => role.definition.id === sourceStep.role.id)!.definition;
    check(Object.keys(predecessor).sort().join() === "outcomeSha256,outputs,stepId" && digest(predecessor.outcomeSha256) &&
      Array.isArray(predecessor.outputs) && predecessor.outputs.length <= 32 &&
      new Set(predecessor.outputs.map(output => output.name)).size === predecessor.outputs.length &&
      predecessor.outputs.every(output => Object.keys(output).sort().join() === "name,text" && sourceRole.outputs.includes(output.name) &&
        typeof output.text === "string" && !output.text.includes("\0") && Buffer.byteLength(output.text) <= 16_000) &&
      sourceRole.outputs.every(name => predecessor.outputs.some(output => output.name === name)), "native predecessor data invalid");
  }
  // This structural check cannot authenticate predecessors; the host must read
  // their original signed workflow receipts before issuing a launch context.
  return role;
}
function supportedProfile(profile: Task3StepRequest["binding"]["profile"], access: Task3StepRequest["effectiveFilesystem"]) {
  check(profile.adapterId === TASK3_NATIVE_CODEC.adapterId && profile.adapterVersion === TASK3_NATIVE_CODEC.adapterVersion &&
    profile.providerId === TASK3_NATIVE_CODEC.providerId, "native adapter route unsupported; no fallback");
  check(profile.capabilityEvidence.accountIdentity === "verified" && profile.capabilityEvidence.inputModalities.includes("text") &&
    profile.capabilityEvidence.executionCapabilities.includes(access === "read-only" ? "read-only-tool-isolation" : "workspace-write"),
  "native role capability unavailable");
  check(typeof profile.model === "string" && profile.model.length > 0 && Buffer.byteLength(profile.model) <= 200 &&
    !/[\x00-\x1f\x7f-\x9f]/.test(profile.model) && unicode(profile.model), "native model codec unsupported");
  check(profile.parameterSchema.definitions.length <= 1 && profile.parameterSchema.definitions.every(definition =>
    definition.name === "effort" && definition.kind === "enum"), "native parameter schema unsupported; no fallback");
  const parameters = structuredClone(profile.parameters);
  check(Object.keys(parameters).every(key => key === "effort") && (parameters.effort === undefined ||
    typeof parameters.effort === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(parameters.effort)), "native parameters unsupported; no fallback");
  return parameters;
}
/** Validate the executing roles before any slot. The separate planner origin
 * remains in the assignment for evidence and may use its historical adapter. */
export function assertTask3NativeConfiguration(value: TypedTaskExecutionConfig) {
  const config = parseTypedTaskExecutionConfig(value); localWindowsPath(config.checkout);
  const used = new Set(config.assignment.workflow.steps.map(step => step.role.id));
  const roles = config.assignment.roles.filter(role => used.has(role.definition.id));
  for (const role of roles) {
    supportedProfile(role.binding.profile, role.definition.access);
    check(projectTask3NativeTools(config.assignment, role), "native tool policy codec unsupported; no fallback");
    check(unicode(role.definition.instructions), "native instructions contain invalid Unicode");
  }
  return roles.map(role => role.binding.profile);
}
/** New codec; the legacy /2 adapter/profile remains unchanged. Unsupported
 * routes/parameters/policies reject before a host can allocate or claim work.
 * Deadline and prompt must come from the original host-owned Task context. */
export function encodeTask3NativeStep(value: TypedTaskExecutionConfig, request: Task3StepRequest, prompt: string,
  expiresAtUnixMs: number, nowUnixMs: number): Task3NativeEncoding {
  const config = parseTypedTaskExecutionConfig(value), role = assertRequest(config, request); localWindowsPath(request.cwd);
  const profile = request.binding.profile, parameters = supportedProfile(request.binding.profile, request.effectiveFilesystem);
  const tools = projectTask3NativeTools(config.assignment, role);
  check(tools, "native tool policy codec unsupported; no fallback");
  check(Number.isSafeInteger(nowUnixMs) && nowUnixMs >= 0 && Number.isSafeInteger(expiresAtUnixMs) && expiresAtUnixMs > nowUnixMs,
    "native original deadline invalid or expired");
  check(typeof prompt === "string" && prompt.length > 0 && !prompt.includes("\0") && Buffer.byteLength(prompt) <= 512_000 && unicode(prompt), "native prompt invalid");
  check(unicode(request.role.instructions), "native instructions contain invalid Unicode");
  const effort = parameters.effort as string | undefined;
  const policy: Task3NativePolicy = { schema: "negi-task3-native-policy/1", runId: request.runId, projectId: request.projectId,
    claimId: request.claimId, stepId: request.stepId, roleId: request.role.id, configSha256: request.configSha256,
    assignmentHash: request.assignmentHash, roleDefinitionHash: request.role.hash, bindingHash: request.binding.hash,
    profileHash: profile.hash, policyHash: request.policy.hash, accountRef: profile.accountRef, providerId: profile.providerId,
    adapterId: profile.adapterId, adapterVersion: profile.adapterVersion, model: profile.model,
    parameters: effort === undefined ? {} : { effort }, cwd: request.cwd, filesystem: request.effectiveFilesystem,
    network: request.policy.network, tools, instructionsSha256: sha(request.role.instructions),
    promptSha256: sha(prompt), requestSha256: sha(json(request)), expiresAtUnixMs };
  const policyJson = json(policy);
  check(Buffer.byteLength(policyJson) <= 128_000, "native policy exceeds codec bound");
  return workflowFreeze({ policy, policyJson, policySha256: sha(policyJson), threadParameters: {
    cwd: policy.cwd, model: policy.model, modelProvider: policy.providerId, sandbox: policy.filesystem,
    approvalPolicy: "on-request" as const, approvalsReviewer: "user" as const, ephemeral: false as const, baseInstructions: request.role.instructions,
    config: { sandbox_workspace_write: { network_access: policy.network === "allowed", exclude_tmpdir_env_var: true as const, exclude_slash_tmp: true as const },
      ...(effort === undefined ? {} : { model_reasoning_effort: effort }) },
  }, turnInput: { input: [{ type: "text" as const, text: prompt, text_elements: [] }], ...(effort === undefined ? {} : { effort }) } });
}
