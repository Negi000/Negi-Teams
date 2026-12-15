// Pure comparisons shared by live replay and archive-only provenance readers.
// Callers authenticate receipts and supply the original signed conversation.
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import type { MasterConversationResult } from "./masterConversations.ts";
import type { TaskPlannerReceipt } from "./humanReviewProof.ts";
import type { VersionedPlannerAuthorityRequest } from "./versionedTaskAuthority.ts";
import { assertTaskPlannerProposal } from "./taskPlannerProposal.ts";
import { parseTaskPlannerDraft } from "./taskPlannerDraft.ts";
import { canonicalTaskBindingHash } from "./taskModelBinding.ts";

const hash = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const normalize = (path: string) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
function check(value: unknown, message: string): asserts value { if (!value) throw Error("Planner provenance: " + message); }

export function assertTaskPlannerReceiptBinding(request: VersionedPlannerAuthorityRequest, receipt: TaskPlannerReceipt): void {
  check(receipt.schema === "negi-task-planner-receipt/2", "saved proposal-time draft required");
  const data = receipt.data, binding = request.binding, profile = binding.roles.coordinator.profile;
  const draft = parseTaskPlannerDraft(JSON.parse(data.draftJson));
  check(request.catalogsRef === draft.catalogsRef, "original catalog artifact required");
  check(Object.entries(binding.planner).every(([key, value]) => data[key] === value) &&
    data.projectExecutionId === request.projectExecutionId && data.profileHash === profile.hash &&
    data.model === profile.model && data.providerId === profile.providerId && data.effort === profile.effort &&
    data.accountRef === profile.accountRef && data.planSha256 === hash(request.plan.text) &&
    data.argumentsJson === JSON.stringify(request.proposal) && data.argumentsSha256 === hash(JSON.stringify(request.proposal)) &&
    request.contract.sha256 === binding.contractSha256 && request.contract.baseSha === binding.baseSha, "plan binding differs");
  assertTaskPlannerProposal(request.proposal, request.projectExecutionId, request.contract, request.plan.text);
}

export function assertTaskPlannerTurnPaths(data: Record<string, string>, turnRoot: string, masterId: string): void {
  check(data.masterId === masterId && /^master-[0-9a-f-]{36}$/.test(data.workId), "Master registration differs");
  for (const [field, name] of [["requestRef", "request.json"], ["providerRef", "provider.json"]])
    check(normalize(data[field].split("#sha256=")[0]) === normalize(join(turnRoot, data.workId, name)), "turn artifact path differs");
}

export function taskPlannerConversationEvidence(data: Record<string, string>, requestBytes: Buffer, providerBytes: Buffer,
  conversation: MasterConversationResult | null): string {
  const request = JSON.parse(requestBytes.toString("utf8")), provider = JSON.parse(providerBytes.toString("utf8"));
  check(request.schemaVersion === "negi-master-turn/1" && request.masterId === data.masterId && request.workId === data.workId &&
    request.threadId === data.threadId && request.model === data.model && request.effort === data.effort &&
    normalize(request.cwd) === normalize(data.cwd) && typeof request.text === "string" && hash(request.text) === request.inputSha256 &&
    hash(requestBytes) === data.turnRequestSha256 && Object.keys(provider).sort().join() === "threadId,turnId,workId" &&
    provider.workId === data.workId && provider.threadId === data.threadId && provider.turnId === data.turnId, "turn artifacts differ");
  check(conversation?.stage === "completed" && conversation.identity && !conversation.identity.rerouted &&
    conversation.request.masterId === data.masterId && conversation.identity.threadId === data.threadId &&
    conversation.identity.resolvedModel === data.model && conversation.identity.modelProvider === data.providerId &&
    conversation.request.model === data.model && conversation.request.effort === data.effort &&
    conversation.request.provider === data.providerId && conversation.request.settingsSha256 === data.settingsSha256 &&
    normalize(conversation.request.cwd) === normalize(data.cwd), "signed conversation differs");
  const digest = canonicalTaskBindingHash({ request: conversation.request, stage: conversation.stage,
    identity: conversation.identity, reason: conversation.reason });
  check(!data.conversationSha256 || data.conversationSha256 === digest, "conversation changed");
  return digest;
}
