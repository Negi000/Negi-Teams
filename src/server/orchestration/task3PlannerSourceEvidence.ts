// Proposal-time source proof for the new settings participant. A parser or
// signed planner proof does not authorize a Task or a repository publication.
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { CodexDynamicCallObservation } from "../master/appServerClient.ts";
import type { MasterConversationResult } from "./masterConversations.ts";
import { assertExecutionContractDataBudget } from "./providerExecutionContract.ts";
import { parseExecutionSettingsSource, type ExecutionSettingsSource } from "./sourcedExecutionAssignment.ts";
import { readTaskPlannerProposal } from "./taskPlannerProposal.ts";
import { canonicalTaskBindingHash } from "./taskModelBinding.ts";
import type { AssignmentPlannerProvenance, SettingVersionRef } from "./executionAssignment.ts";
import { resolveExecutionSettings } from "./executionSettings.ts";
import type { SavedExecutionSettings } from "./savedProjectConfigurationEvidence.ts";
import type { LivePlannerContext } from "./taskPlannerProvenance.ts";
import { taskPlannerConversationEvidence } from "./taskPlannerEvidence.ts";

export const TASK3_PLANNER_SOURCE_MAX_BYTES = 128_000;
export interface Task3PlannerSourceData {
  runId: string; projectId: string; projectExecutionId: string;
  configuration: { version: number; hash: string }; settingsSource: ExecutionSettingsSource;
  baseSha: string; planner: Omit<AssignmentPlannerProvenance, "evidenceRef">;
  observation: CodexDynamicCallObservation; accountRef: string;
  context: LivePlannerContext & { conversationSha256: string };
  argumentsJson: string; planSha256: string;
}
export interface Task3PlannerSourceReceipt {
  schema: "negi-task3-planner-source/1"; source: "server-task3-planner";
  id: string; at: string; data: Task3PlannerSourceData;
}
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
function check(value: unknown, reason: string): asserts value { if (!value) throw Error("Task3 planner source: " + reason); }
function object(value: unknown): Record<string, unknown> { check(value && typeof value === "object" && !Array.isArray(value), "object required"); return value as Record<string, unknown>; }
function keys(row: Record<string, unknown>, names: string[]) { check(Object.keys(row).sort().join() === [...names].sort().join(), "fields invalid"); }
function label(value: unknown, maximum = 200): asserts value is string { check(typeof value === "string" && value.length > 0 && value.length <= maximum && !/[\0\r\n]/.test(value), "identity invalid"); }
const ref = (value: SettingVersionRef) => ({ id: value.id, version: value.version, hash: value.hash });
export function task3PlannerSourceId(origin: { masterId: string; threadId: string; turnId: string; callId: string }): string {
  [origin.masterId, origin.threadId, origin.turnId, origin.callId].forEach(value => label(value));
  const bytes = createHash("sha256").update("negi-task3-planner-source/1\0" + JSON.stringify([origin.masterId, origin.threadId, origin.turnId, origin.callId])).digest().subarray(0, 16);
  bytes[6] = (bytes[6]! & 15) | 64; bytes[8] = (bytes[8]! & 63) | 128;
  const hex = bytes.toString("hex"); return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
export function parseTask3PlannerSourceData(value: unknown): Task3PlannerSourceData {
  assertExecutionContractDataBudget(value); const row = object(value);
  keys(row, ["runId", "projectId", "projectExecutionId", "configuration", "settingsSource", "baseSha", "planner", "observation", "accountRef", "context", "argumentsJson", "planSha256"]);
  for (const name of ["projectId", "projectExecutionId"]) check(typeof row[name] === "string" && /^[A-Za-z0-9._-]{1,100}$/.test(String(row[name])), "project identity invalid");
  const configuration = object(row.configuration); keys(configuration, ["version", "hash"]);
  check(Number.isSafeInteger(configuration.version) && Number(configuration.version) >= 1 && Number(configuration.version) <= 100000 && /^[0-9a-f]{64}$/.test(String(configuration.hash)), "configuration invalid");
  const source = parseExecutionSettingsSource(row.settingsSource);
  check(source.configuration.version <= Number(configuration.version) && (source.configuration.version !== configuration.version || source.configuration.hash === configuration.hash), "source revision differs");
  check(typeof row.baseSha === "string" && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(row.baseSha), "base invalid");
  const planner = object(row.planner); keys(planner, ["role", "masterId", "threadId", "turnId", "callId", "workId", "settingsSha256", "turnRequestSha256", "profileHash"]);
  const role = object(planner.role); keys(role, ["id", "version", "hash"]);
  check(typeof role.id === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(role.id) && Number.isSafeInteger(role.version) && Number(role.version) >= 1 && Number(role.version) <= 100000 && /^[0-9a-f]{64}$/.test(String(role.hash)), "role invalid");
  for (const field of ["masterId", "threadId", "turnId", "callId", "workId"]) label(planner[field]);
  check(/^[A-Za-z0-9_-]{1,100}$/.test(String(planner.masterId)) && /^master-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(String(planner.workId)), "master identity invalid");
  for (const field of ["settingsSha256", "turnRequestSha256", "profileHash"]) check(/^[0-9a-f]{64}$/.test(String(planner[field])), "planner digest invalid");
  const observation = object(row.observation); keys(observation, ["threadId", "turnId", "callId", "tool", "argumentsSha256", "cwd", "model", "providerId", "effort"]);
  for (const name of ["threadId", "turnId", "callId", "model", "providerId", "effort"]) label(observation[name]);
  label(observation.cwd, 2048); check(observation.tool === "negi_propose_task", "unsupported operation");
  check(["threadId", "turnId", "callId"].every(field => observation[field] === planner[field]), "observation origin differs");
  check(typeof row.accountRef === "string" && /^account-[0-9a-f]{64}$/.test(row.accountRef), "account invalid");
  const context = object(row.context); keys(context, ["masterId", "workId", "conversationRequestId", "settingsSha256", "requestRef", "providerRef", "conversationSha256"]);
  check(["masterId", "workId", "settingsSha256"].every(field => context[field] === planner[field]) && typeof context.conversationRequestId === "string" &&
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(context.conversationRequestId) && /^[0-9a-f]{64}$/.test(String(context.conversationSha256)), "conversation origin invalid");
  for (const name of ["requestRef", "providerRef"]) { label(context[name], 2200); check(/^.+#sha256=[0-9a-f]{64}$/.test(String(context[name])), "turn ref invalid"); }
  check(String(context.requestRef).endsWith("#sha256=" + planner.turnRequestSha256), "turn hash differs");
  check(typeof row.argumentsJson === "string" && Buffer.byteLength(row.argumentsJson) <= 20_000 && !row.argumentsJson.includes("\0") &&
    sha(row.argumentsJson) === observation.argumentsSha256, "proposal bytes differ");
  const proposal = readTaskPlannerProposal(JSON.parse(row.argumentsJson));
  check(proposal.profile_id === row.projectExecutionId && sha(proposal.task.implementationPlan.join("\n")) === row.planSha256, "project or plan differs");
  const id = task3PlannerSourceId(planner as unknown as Parameters<typeof task3PlannerSourceId>[0]); check(row.runId === "task-" + id, "run differs");
  return structuredClone(value) as Task3PlannerSourceData;
}
export function parseTask3PlannerSourceReceipt(value: unknown): Task3PlannerSourceReceipt {
  assertExecutionContractDataBudget(value); const row = object(value); keys(row, ["schema", "source", "id", "at", "data"]);
  check(row.schema === "negi-task3-planner-source/1" && row.source === "server-task3-planner" && typeof row.at === "string" && Number.isFinite(Date.parse(row.at)), "receipt schema or time invalid");
  const data = parseTask3PlannerSourceData(row.data); check(row.id === data.runId.slice(5), "receipt identity differs");
  check(Buffer.byteLength(JSON.stringify(value)) < TASK3_PLANNER_SOURCE_MAX_BYTES - 100, "receipt exceeds bound");
  return structuredClone(value) as Task3PlannerSourceReceipt;
}
export function assertTask3PlannerSavedSettings(data: Task3PlannerSourceData, saved: SavedExecutionSettings) {
  const pinned = parseTask3PlannerSourceData(data); check(isDeepStrictEqual(pinned.settingsSource, saved.source), "saved source differs");
  const settings = resolveExecutionSettings(saved.settings, pinned.projectId), role = settings.roleDefinitions.find(row => row.id === settings.planner.id)!;
  const binding = [...settings.sources.project, ...settings.sources.global].find(row => row.role.id === role.id)!;
  const profile = binding.profile;
  check(isDeepStrictEqual(ref(role), pinned.planner.role) && profile.hash === pinned.planner.profileHash && profile.accountRef === pinned.accountRef &&
    profile.model === pinned.observation.model && profile.providerId === pinned.observation.providerId &&
    profile.adapterId === "codex-app-server" && profile.adapterVersion === "negi-codex-adapter.1" &&
    Object.keys(profile.parameters).join() === "effort" && profile.parameters.effort === pinned.observation.effort,
    "observed planner differs from selected original profile; unsupported resident parameters held");
  check(profile.capabilityEvidence.accountIdentity === "verified", "planner account unverified");
  return { settings, role, profile };
}
const postApprovalPlanGuidance = "このターンは計画案の保存だけを行います。契約の目的、範囲、制約、手順、合格条件には、後で承認された場合に担当が行う作業を書いてください。" +
  "計画を保存する段階だけの『実行しない』という条件は、承認後の作業を禁止する条件として契約へ入れないでください。" +
  "承認後の作業にも適用される利用者の制約は保持し、承認後に行う作業が不明なら案を保存する前に確認してください。\n\n利用者の元の依頼:\n";

export function task3PlannerInput(saved: SavedExecutionSettings, projectId: string, text: string, separatePlanningFromExecution = true): string {
  assertExecutionContractDataBudget([saved, projectId, text]);
  check(typeof text === "string" && text.trim().length > 0 && Buffer.byteLength(text) <= 20_000 && !text.includes("\0"), "input invalid");
  return task3PlannerInputPrefix(saved, projectId) + (separatePlanningFromExecution ? postApprovalPlanGuidance : "") + text;
}
/** Version 1 is retained only to authenticate historical request bytes. New
 * requests and the live issuer always require the project-bound version 2. */
export function task3PlannerInputPrefix(saved: SavedExecutionSettings, projectId: string, version: 1 | 2 = 2): string {
  check(version === 1 || version === 2, "planner input version unsupported");
  const settings = resolveExecutionSettings(saved.settings, projectId), role = settings.roleDefinitions.find(row => row.id === settings.planner.id)!;
  check(saved.settings.hash === saved.source.settingsHash && role.access === "read-only", "read-only planning role required");
  return JSON.stringify({ schema: "negi-task3-planner-input/" + version, ...(version === 2 ? { projectId } : {}), settingsSource: parseExecutionSettingsSource(saved.source),
    role: ref(role), instructions: role.instructions, workflow: ref(settings.workflow), policy: ref(settings.policy) }) + "\n\n";
}
/** Reuse original signed conversation comparison, without old Task2 draft or
 * execution receipt authority. Caller authenticates that conversation. */
export function task3PlannerConversationEvidence(data: Task3PlannerSourceData, requestBytes: Buffer, providerBytes: Buffer,
  conversation: MasterConversationResult | null): string {
  const { role: ignored, ...planner } = data.planner;
  const fields = { ...data.observation, ...data.context, ...planner, conversationSha256: data.context.conversationSha256 };
  return taskPlannerConversationEvidence(fields, requestBytes, providerBytes, conversation);
}
export function task3PlannerSourceHash(data: Task3PlannerSourceData) { return canonicalTaskBindingHash(parseTask3PlannerSourceData(data)); }
