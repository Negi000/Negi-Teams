// Comparisons over already authenticated original inputs. No loading, signing,
// admission, provider calls or current defaults belong in these functions.
import { createHash } from "node:crypto";
import { canonicalTaskBindingHash, canonicalTaskBindingJson } from "./taskModelBinding.ts";
import { resolveTaskExecutionPolicy } from "./taskExecutionPolicy.ts";
import type { VersionedTaskExecutionConfig } from "./taskExecutionConfig.ts";
import type { HumanReviewReceipt, TaskExecutionReceipt } from "./humanReviewProof.ts";
import type { RegisteredReviewCase } from "./reviewService.ts";
import type { VersionedContractRef, VersionedTaskReview } from "./versionedTaskLedger.ts";

const same = (a: unknown, b: unknown) => canonicalTaskBindingJson(a) === canonicalTaskBindingJson(b);
const hash = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
export function verifyVersionedTaskBindingEvidence(config: VersionedTaskExecutionConfig,
  fixed: { configSha256: string; contract: VersionedContractRef; plan: { outputRef: string } }, review: VersionedTaskReview): boolean {
  const header = review.event.taskBinding;
  if (header.runId !== config.runId || header.configSha256 !== fixed.configSha256 || header.bindingHash !== config.binding.hash) return false;
  if (review.state && (!same(review.state.binding, config.binding) || !same(review.state.contract, fixed.contract))) return false;
  const action = review.event.action;
  if (action.type === "create") return same(action.binding, config.binding) && same(action.contract, fixed.contract) && action.configSha256 === fixed.configSha256;
  if (action.type === "adopt_approved_plan") return action.approvalRef === fixed.contract.approvedPlan.approvalRef && action.outputRef === fixed.plan.outputRef;
  return true;
}

export function versionedTaskWorkerPrompt(contract: VersionedContractRef, plan: string, context: string) {
  return `固定された契約に沿って一件を実装し、変更内容と未解決事項を報告してください。\n` +
    `追加のモデル・subagent・別モデルCLI・新規チャットは起動せず、この一件を直接扱ってください。\n` +
    `目的: ${contract.objective}\n受入条件: ${contract.acceptance.join(" / ")}\n` +
    `対象: ${contract.scope!.in.join(" / ")}\n対象外: ${contract.scope!.out.join(" / ")}\n変更可能パス: ${contract.scope!.allowedPaths.join(" / ")}\n` +
    `不変条件: ${contract.invariants?.join(" / ") ?? "契約の条件を維持"}\n差戻し条件: ${contract.escalation?.join(" / ") ?? "不明な場合は保留"}\n` +
    `必要な検証: ${contract.verification!.join(" / ")}\n` +
    `ターン終了後、ランナーが登録済みの固定検証を実行します。追加の検証を推測で実行せず、結果待ちと報告してください。\n` +
    `検証合格や人間受入を自己申告で確定しないでください。\n` +
    `契約: ${contract.vaultId} v${contract.version} sha256=${contract.sha256}\n基準SHA: ${contract.baseSha}\n` +
    `承認された計画:\n${plan}\n\nVault Context Pack:\n${context}`;
}
/** The complete host dispatch envelope, shared with the original runner. */
export function versionedTaskDispatchEnvelope(config: VersionedTaskExecutionConfig, configSha256: string,
  contract: VersionedContractRef, plan: string, context: string) {
  const binding = config.binding, profile = binding.roles.implementer.profile;
  const policy = resolveTaskExecutionPolicy(binding.permissionPolicy);
  const prompt = versionedTaskWorkerPrompt(contract, plan, context);
  const threadOptions = { cwd: config.checkout, model: profile.model, sandbox: policy.sandbox,
    task: { providerId: profile.providerId, effort: profile.effort } };
  const request = { schema: "negi-task-dispatch/1", configSha256, bindingHash: binding.hash,
    permissionPolicy: policy, thread: threadOptions, turn: { promptSha256: hash(prompt), effort: profile.effort }, planSha256: hash(plan) };
  return { prompt, threadOptions, request, requestSha256: canonicalTaskBindingHash(request) };
}
export function verifyVersionedTaskDispatchEvidence(config: VersionedTaskExecutionConfig, configSha256: string,
  expectedRequest: unknown, saved: unknown, receipt: TaskExecutionReceipt, review: VersionedTaskReview): boolean {
  const action = review.event.action;
  if (action.type !== "dispatch_intent" || !saved || typeof saved !== "object" || Array.isArray(saved)) return false;
  const row = saved as { request: unknown; evidenceRef: unknown }, requestSha256 = canonicalTaskBindingHash(expectedRequest);
  return Object.keys(row).sort().join() === "evidenceRef,request" && typeof row.evidenceRef === "string" &&
    same(row.request, expectedRequest) && action.requestSha256 === requestSha256 &&
    receipt.action === "request" && receipt.runId === config.runId && receipt.configSha256 === configSha256 &&
    receipt.bindingHash === config.binding.hash && receipt.attemptId === action.attemptId && receipt.intentId === review.event.key &&
    same(receipt.data, { requestSha256, permissionPolicySha256: config.binding.permissionPolicy.sha256 });
}
/** Task notification uses its own event key; it is not a Review Buffer event. */
export function verifyVersionedTaskHumanDecisionEvidence(runId: string, item: RegisteredReviewCase,
  receipt: HumanReviewReceipt | null, review: VersionedTaskReview): boolean {
  const action = review.event.action;
  if (!review.state || action.type !== "accept" && action.type !== "revoke_acceptance") return false;
  return Boolean(receipt && receipt.action === (action.type === "accept" ? "accept" : "revoke") && receipt.caseId === item.id &&
    receipt.runId === runId && receipt.artifactSha256 === item.verifiedArtifactSha256 && receipt.at === review.event.at &&
    review.event.key === `task-human:${receipt.id}:${receipt.action}` &&
    (action.type === "accept" ? receipt.verificationRef === item.evidencePath &&
      receipt.data.evidenceSha256 === item.evidenceSha256 : Boolean(receipt.data.reason?.trim())));
}
