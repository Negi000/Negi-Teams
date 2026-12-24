// Historical Task3 preparation comparisons. Authentication, compiler/planner
// verification and fresh execution admission are separate participants.
import { isAbsolute } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { createHash } from "node:crypto";
import { canonicalTaskBindingHash } from "./taskModelBinding.ts";
import { assertExecutionContractDataBudget } from "./providerExecutionContract.ts";
import { parseSourcedExecutionAssignment, type SourcedExecutionAssignment } from "./sourcedExecutionAssignment.ts";
import type { HumanReviewReceipt } from "./humanReviewProof.ts";
import type { Task3PlannerSourceData } from "./task3PlannerSourceEvidence.ts";

export const TASK3_PREPARATION_MAX_BYTES = 500_000;
export const task3InputNames = {
  taskRef: "task.md", sourceRef: "source.json", contextRef: "context.txt", planRef: "plan.txt",
  proposalRef: "proposal.json", plannerEvidenceRef: "planner.json", compilerManifestRef: "compiler/manifest.json",
  knowledgeSelectionRef: "knowledge-selection.json", dependencyInventoryRef: "dependency-inventory.json", stagingRef: "staging.json",
} as const;
export type Task3PreparationArtifacts = { [K in keyof typeof task3InputNames]: string };
export interface Task3AssignmentPreparation {
  schema: "negi-task3-assignment-preparation/1"; state: "prepared";
  requestId: string; assignment: SourcedExecutionAssignment; artifacts: Task3PreparationArtifacts; hash: string;
}
function check(value: unknown, message: string): asserts value { if (!value) throw Error("Task3 preparation: " + message); }
function object(value: unknown): Record<string, unknown> { check(value && typeof value === "object" && !Array.isArray(value), "object required"); return value as Record<string, unknown>; }
function keys(value: Record<string, unknown>, wanted: string[]) { check(Object.keys(value).sort().join() === [...wanted].sort().join(), "fields invalid"); }
export function task3PreparationRequestId(value: unknown): string {
  check(typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value), "request identity invalid"); return value;
}
export function parseTask3PreparationArtifacts(value: unknown): Task3PreparationArtifacts {
  assertExecutionContractDataBudget(value);
  const row = object(value); keys(row, Object.keys(task3InputNames));
  for (const reference of Object.values(row)) {
    const match = typeof reference === "string" && /^(.+)#sha256=([0-9a-f]{64})$/.exec(reference);
    check(match && isAbsolute(match[1]) && reference.length <= 2048 && !/[\0\r\n]/.test(reference), "artifact reference invalid");
  }
  return Object.fromEntries(Object.keys(task3InputNames).map(key => [key, row[key]])) as Task3PreparationArtifacts;
}
export function createTask3AssignmentPreparation(requestId: string, assignment: SourcedExecutionAssignment,
  artifacts: Task3PreparationArtifacts): Task3AssignmentPreparation {
  assertExecutionContractDataBudget([requestId, assignment, artifacts]);
  const pinned = parseSourcedExecutionAssignment(assignment), id = task3PreparationRequestId(requestId), inputs = parseTask3PreparationArtifacts(artifacts);
  check(pinned.runId === "task-" + id && pinned.planner.evidenceRef === inputs.plannerEvidenceRef, "run or planner artifact differs");
  check(inputs.taskRef.endsWith("#sha256=" + pinned.contractSha256) && inputs.contextRef.endsWith("#sha256=" + pinned.contextSha256), "contract or context differs");
  const core = { schema: "negi-task3-assignment-preparation/1" as const, state: "prepared" as const, requestId: id, assignment: pinned, artifacts: inputs };
  const result = { ...core, hash: canonicalTaskBindingHash(core) };
  check(Buffer.byteLength(JSON.stringify({ requestId: id, preview: result }) + "\n", "utf8") <= TASK3_PREPARATION_MAX_BYTES, "publication exceeds bound");
  assertExecutionContractDataBudget(result); return result;
}
export function parseTask3AssignmentPreparation(value: unknown): Task3AssignmentPreparation {
  assertExecutionContractDataBudget(value);
  const row = object(value); keys(row, ["schema", "state", "requestId", "assignment", "artifacts", "hash"]);
  check(row.schema === "negi-task3-assignment-preparation/1" && row.state === "prepared", "schema or state unsupported");
  const rebuilt = createTask3AssignmentPreparation(String(row.requestId), row.assignment as SourcedExecutionAssignment, row.artifacts as Task3PreparationArtifacts);
  check(isDeepStrictEqual(rebuilt, value), "noncanonical preparation or hash differs"); return rebuilt;
}

export function parseTask3PreparationPublication(bytes: Buffer, id: string) {
  const row = object(JSON.parse(bytes.toString("utf8")));
  keys(row, ["requestId", "preview"]);
  check(row.requestId === id, "publication identity differs");
  const preview = parseTask3AssignmentPreparation(row.preview);
  check(preview.requestId === id, "publication preparation identity differs");
  return { requestId: id, preview };
}
/** Check new proposal-time fields before the host authenticates its independent
 * server proof. The evidence's own ref is excluded to avoid a hash cycle. */
export function assertTask3PlannerEvidence(preview: Task3AssignmentPreparation,
  bytes: { plannerEvidenceRef: Buffer; planRef: Buffer; proposalRef: Buffer }): void {
  const pinned = parseTask3AssignmentPreparation(preview), { evidenceRef: ignored, ...planner } = pinned.assignment.planner;
  const evidence = JSON.parse(bytes.plannerEvidenceRef.toString("utf8")); assertExecutionContractDataBudget(evidence);
  const hash = (value: Buffer) => createHash("sha256").update(value).digest("hex");
  const independent = evidence.schema === "negi-task3-planner-evidence/2";
  if ("kind" in planner) {
    check(independent && planner.requestId===pinned.requestId &&
      evidence.sourceProofRef==="official-plan:"+pinned.requestId+"#sha256="+planner.receiptSha256,
      "official source proof differs");
  } else if (independent) check(typeof evidence.sourceProofRef === "string" &&
    new RegExp("^task3-planner:" + pinned.requestId + "#sha256=[0-9a-f]{64}$").test(evidence.sourceProofRef), "source proof reference differs");
  const expected = { schema: independent ? "negi-task3-planner-evidence/2" : "negi-task3-planner-evidence/1", runId: pinned.assignment.runId, projectId: pinned.assignment.projectId,
    configuration: pinned.assignment.configuration, settingsSource: pinned.assignment.settingsSource, planner,
    baseSha: pinned.assignment.baseSha, contractSha256: pinned.assignment.contractSha256, contextSha256: pinned.assignment.contextSha256,
    planSha256: hash(bytes.planRef), proposalSha256: hash(bytes.proposalRef), ...(independent ? { sourceProofRef: evidence.sourceProofRef } : {}) };
  check(isDeepStrictEqual(evidence, expected), "new planner evidence differs; legacy receipts cannot substitute");
}

export function assertTask3PlannerPreparedSource(assignment: SourcedExecutionAssignment, data: Task3PlannerSourceData | import("./task3PreparationInputs.ts").OfficialPreparationSource["receipt"]["data"],
  bytes: { planRef: Buffer; proposalRef: Buffer }) {
  const { evidenceRef: ignored, ...origin } = assignment.planner;
  check(data.runId === assignment.runId && data.projectId === assignment.projectId && data.baseSha === assignment.baseSha &&
    isDeepStrictEqual(data.settingsSource, assignment.settingsSource) && isDeepStrictEqual(origin, data.planner) &&
    bytes.proposalRef.toString("utf8") === data.argumentsJson && createHash("sha256").update(bytes.planRef).digest("hex") === data.planSha256,
    "preparation differs from original planner source");
}
/** Only pass a receipt already authenticated against the original signing key.
 * This domain confirms preparation, never an executable V1/V2/Task3 config. */
export function assertTask3PreparationReceipt(preview: Task3AssignmentPreparation, receipt: HumanReviewReceipt | null,
  publicationSha256: string): void {
  const pinned = parseTask3AssignmentPreparation(preview);
  check(receipt?.schema === "negi-human-review/1" && receipt.source === "authenticated-browser" && receipt.id === pinned.requestId &&
    receipt.action === "operation" && receipt.caseId === "task3-preparation:" + pinned.assignment.runId &&
    receipt.runId === pinned.assignment.runId && receipt.artifactSha256 === pinned.hash && receipt.verificationRef === null &&
    isDeepStrictEqual(receipt.data, { domain: "task3-preparation/1", publicationSha256,
      assignmentHash: pinned.assignment.hash, settingsSourceHash: canonicalTaskBindingHash(pinned.assignment.settingsSource) }), "signed preparation differs");
}
