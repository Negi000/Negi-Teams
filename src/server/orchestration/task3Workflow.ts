// Resolved /3 step inputs. This pure module grants no process or provider authority.
import { canonicalTaskBindingHash as hash } from "./taskModelBinding.ts";
import { parseTypedTaskExecutionConfig, type TypedTaskExecutionConfig } from "./typedTaskExecutionConfig.ts";
import { assertExecutionContractDataBudget } from "./providerExecutionContract.ts";

export interface Task3StepOutput { name: string; text: string }
export interface Task3StepOutcome {
  schema: "negi-task3-step-outcome/1"; claimId: string; requestSha256: string; profileHash: string;
  status: "completed" | "failed" | "interrupted"; threadId: string; turnId: string;
  outputs: Task3StepOutput[]; usage: null;
}
export type Task3PreTurnFailureStage = "package" | "preparing" | "spawn" | "initialize" | "identity" |
  "challenge" | "accept" | "scope-revalidation";
export type Task3PreTurnTermination = { kind: "not-started" } | {
  kind: "signed-job-zero";
  identity: { schema: "negi-windows-job/2"; id: string; rootPid: number; supervisorPid: number; helperSha256: string; publicKey: string };
  evidenceRef: string; evidenceSha256: string;
};
/** This replay-only record never enters the ordinary provider outcome parser. */
export interface Task3PreTurnFailureOutcome {
  schema: "negi-task3-pre-turn-failure/1"; claimId: string; requestSha256: string; profileHash: string;
  status: "failed"; outputs: []; usage: null; launchId: string; startupGrantSha256: string; policySha256: string;
  stage: Task3PreTurnFailureStage; termination: Task3PreTurnTermination;
}
export type Task3StepJournalOutcome = Task3StepOutcome | Task3PreTurnFailureOutcome;
export interface Task3StepRequest {
  schema: "negi-task3-step-request/1"; claimId: string; runId: string; projectId: string;
  configSha256: string; assignmentHash: string; stepId: string; cwd: string;
  role: TypedTaskExecutionConfig["assignment"]["roles"][number]["definition"];
  binding: TypedTaskExecutionConfig["assignment"]["roles"][number]["binding"];
  policy: TypedTaskExecutionConfig["assignment"]["policy"];
  effectiveFilesystem: "read-only" | "workspace-write";
  contract: TypedTaskExecutionConfig["contract"]; context: TypedTaskExecutionConfig["context"];
  predecessors: { stepId: string; outcomeSha256: string; outputs: Task3StepOutput[] }[];
}
export function workflowCheck(value: unknown, reason: string): asserts value {
  if (!value) throw Error("Task3 workflow: " + reason);
}
export function workflowFreeze<T>(value: T): T {
  const clone = structuredClone(value);
  const freeze = (item: unknown): void => {
    if (!item || typeof item !== "object") return;
    for (const child of Object.values(item)) freeze(child);
    Object.freeze(item);
  };
  freeze(clone); return clone;
}
/** Deterministic IDs are retained forever; an unacknowledged claim cannot be retried. */
export type Task3NativeProgressPhase = "process-bound" | "turn-requesting" | "turn-acknowledged" | "result-observed";
export function task3StepIdentity(config: TypedTaskExecutionConfig, stepId: string, phase: "claim" | "outcome" | "recovery" | Task3NativeProgressPhase) {
  const digest = hash({ domain: "task3-workflow/1", configSha256: config.configSha256, stepId, phase });
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-5${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
}
export function task3WorkflowOrder(config: Pick<TypedTaskExecutionConfig, "assignment">) {
  return orderedWorkflowSteps(config.assignment.workflow);
}

/** Shared by planning, the approval preview and execution. */
export function orderedWorkflowSteps(workflow: TypedTaskExecutionConfig["assignment"]["workflow"]) {
  const steps = workflow.steps, ordered: typeof steps = [], visited = new Set<string>(), visiting = new Set<string>();
  const visit = (id: string): void => {
    if (visited.has(id)) return;
    const step = steps.find(step => step.id === id); workflowCheck(step, "missing workflow step");
    workflowCheck(!visiting.has(id), "cyclic workflow dependencies");
    visiting.add(id);
    for (const dependency of step.dependsOn) visit(dependency);
    visiting.delete(id);
    visited.add(id);
    ordered.push(step);
  };
  for (const step of steps) visit(step.id); return ordered;
}
export function task3StepRequest(configValue: TypedTaskExecutionConfig, stepId: string,
    completed: ReadonlyMap<string, Task3StepOutcome>): Task3StepRequest {
  const config = parseTypedTaskExecutionConfig(configValue), assignment = config.assignment;
  const step = assignment.workflow.steps.find(step => step.id === stepId); workflowCheck(step, "step not approved");
  workflowCheck(step.dependsOn.every(id => completed.get(id)?.status === "completed"), "dependency not completed");
  const role = assignment.roles.find(role => role.definition.id === step.role.id)!;
  const request: Task3StepRequest = { schema: "negi-task3-step-request/1", claimId: task3StepIdentity(config, stepId, "claim"),
    runId: config.runId, projectId: config.projectId, configSha256: config.configSha256, assignmentHash: assignment.hash,
    stepId, cwd: config.checkout, role: role.definition, binding: role.binding, policy: assignment.policy,
    effectiveFilesystem: role.definition.access, contract: config.contract, context: config.context,
    predecessors: step.contextFrom.map(id => {
      const outcome = completed.get(id); workflowCheck(outcome?.status === "completed", "context not completed");
      return { stepId: id, outcomeSha256: hash(outcome), outputs: structuredClone(outcome.outputs) };
    }) };
  assertExecutionContractDataBudget(request); return workflowFreeze(request);
}
/** Outcomes are host-adapter observations, never accepted from HTTP or model tools.
 * Their profile hash must cover the complete saved model/parameters/account binding.
 * A production adapter still needs independent native/provider enforcement. */
export function parseTask3StepOutcome(value: unknown, request: Task3StepRequest): Task3StepOutcome {
  assertExecutionContractDataBudget(value); const row = value as Task3StepOutcome;
  workflowCheck(row && Object.keys(row).sort().join() === "claimId,outputs,profileHash,requestSha256,schema,status,threadId,turnId,usage" &&
    row.schema === "negi-task3-step-outcome/1" && row.claimId === request.claimId && row.requestSha256 === hash(request) &&
    row.profileHash === request.binding.profile.hash && ["completed", "failed", "interrupted"].includes(row.status) && row.usage === null,
  "outcome scope or profile differs");
  for (const id of [row.threadId, row.turnId]) workflowCheck(typeof id === "string" && id.length > 0 && id.length <= 1024 && !/[\x00-\x1f\x7f]/.test(id), "provider identity invalid");
  workflowCheck(Array.isArray(row.outputs) && row.outputs.length <= 32, "outputs invalid");
  const names = new Set<string>();
  for (const output of row.outputs) {
    workflowCheck(output && Object.keys(output).sort().join() === "name,text" && request.role.outputs.includes(output.name) &&
      !names.has(output.name) && typeof output.text === "string" && !output.text.includes("\0") && Buffer.byteLength(output.text) <= 16_000,
    "output fields, declaration or bound differs"); names.add(output.name);
  }
  workflowCheck(row.status !== "completed" || request.role.outputs.every(name => names.has(name)), "declared output missing");
  workflowCheck(Buffer.byteLength(JSON.stringify(row)) <= 128_000, "outcome exceeds bound");
  return workflowFreeze(row);
}

/** Shape and request binding only; the workflow journal separately authenticates
 * the failure receipt and any signed Job-zero evidence before replaying this. */
export function parseTask3PreTurnFailureOutcome(value: unknown, request: Task3StepRequest): Task3PreTurnFailureOutcome {
  assertExecutionContractDataBudget(value); const row = value as Task3PreTurnFailureOutcome;
  workflowCheck(row && Object.keys(row).sort().join() === "claimId,launchId,outputs,policySha256,profileHash,requestSha256,schema,stage,startupGrantSha256,status,termination,usage" &&
    row.schema === "negi-task3-pre-turn-failure/1" && row.claimId === request.claimId && row.requestSha256 === hash(request) &&
    row.profileHash === request.binding.profile.hash && row.status === "failed" && Array.isArray(row.outputs) && row.outputs.length === 0 && row.usage === null &&
    typeof row.launchId === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(row.launchId) &&
    /^[0-9a-f]{64}$/.test(row.startupGrantSha256) && /^[0-9a-f]{64}$/.test(row.policySha256) &&
    ["package", "preparing", "spawn", "initialize", "identity", "challenge", "accept", "scope-revalidation"].includes(row.stage),
  "pre-turn failure scope or stage differs");
  const termination = row.termination as Task3PreTurnTermination;
  if (termination?.kind === "not-started") {
    workflowCheck(Object.keys(termination).sort().join() === "kind", "pre-turn termination fields differ");
  } else {
    const identity = termination?.identity;
    workflowCheck(termination?.kind === "signed-job-zero" && Object.keys(termination).sort().join() === "evidenceRef,evidenceSha256,identity,kind" &&
      typeof termination.evidenceRef === "string" && termination.evidenceRef.length > 0 && termination.evidenceRef.length <= 4096 && !/[\x00-\x1f\x7f]/.test(termination.evidenceRef) &&
      /^[0-9a-f]{64}$/.test(termination.evidenceSha256) && identity && Object.keys(identity).sort().join() === "helperSha256,id,publicKey,rootPid,schema,supervisorPid" &&
      identity.schema === "negi-windows-job/2" && typeof identity.id === "string" && /^[0-9a-f-]{36}$/.test(identity.id) &&
      Number.isSafeInteger(identity.rootPid) && identity.rootPid > 0 && Number.isSafeInteger(identity.supervisorPid) && identity.supervisorPid > 0 &&
      identity.rootPid !== identity.supervisorPid && /^[0-9a-f]{64}$/.test(identity.helperSha256) && typeof identity.publicKey === "string" && identity.publicKey.length <= 4096,
    "signed Job-zero reference invalid");
  }
  workflowCheck(Buffer.byteLength(JSON.stringify(row)) <= 128_000, "pre-turn failure exceeds bound");
  return workflowFreeze(row);
}

/** Journal replay only; the ordinary host outcome contract remains strict. */
export function parseTask3StepJournalOutcome(value: unknown, request: Task3StepRequest): Task3StepJournalOutcome {
  const schema = value && typeof value === "object" && !Array.isArray(value) ? (value as { schema?: unknown }).schema : undefined;
  return schema === "negi-task3-pre-turn-failure/1" ? parseTask3PreTurnFailureOutcome(value, request) : parseTask3StepOutcome(value, request);
}
