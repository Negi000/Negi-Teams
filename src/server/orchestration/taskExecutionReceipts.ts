// Server-observed evidence in the existing signing store. This supplies V2
// provider evidence, not the independent signed Task/origin admission authority.
import { createHash } from "node:crypto";
import { lstat, open, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { canonicalTaskBindingHash, canonicalTaskBindingJson } from "./taskModelBinding.ts";
import { HumanReviewProofStore, type TaskExecutionReceipt } from "./humanReviewProof.ts";
import type { VersionedTaskLedgerOptions, VersionedTaskReview } from "./versionedTaskLedger.ts";

export async function readTaskArtifactRef(root: string, reference: string, limit = 2_000_000): Promise<Buffer> {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 2_000_000) throw Error("Task artifact read bound invalid");
  const at = reference.lastIndexOf("#sha256="), path = reference.slice(0, at), digest = reference.slice(at + 8);
  if (at < 1 || !/^[0-9a-f]{64}$/.test(digest)) throw Error("Task artifact reference invalid");
  const normalize = (value: string) => process.platform === "win32" ? value.toLowerCase() : value;
  const actualRoot = await realpath(root), actual = await realpath(path), rel = relative(normalize(actualRoot), normalize(actual));
  if (!rel || rel.startsWith("..") || isAbsolute(rel) || normalize(resolve(path)) !== normalize(actual)) throw Error("Task artifact outside registered output");
  const before = await lstat(path, { bigint: true });
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1n || before.size > BigInt(limit)) throw Error("Task artifact unsafe");
  const handle = await open(path, "r");
  try {
    const first = await handle.stat({ bigint: true });
    if (first.dev !== before.dev || first.ino !== before.ino || first.nlink !== 1n || first.size !== before.size ||
      first.mtimeNs !== before.mtimeNs || first.ctimeNs !== before.ctimeNs) throw Error("Task artifact changed");
    const buffer = Buffer.alloc(Number(before.size) + 1); let length = 0;
    while (length < buffer.length) { const part = await handle.read(buffer, length, buffer.length - length, length); if (!part.bytesRead) break; length += part.bytesRead; }
    const bytes = buffer.subarray(0, length), last = await handle.stat({ bigint: true }), published = await lstat(path, { bigint: true });
    if (length > limit || first.size !== BigInt(length) || first.size !== last.size || first.mtimeNs !== last.mtimeNs || first.ctimeNs !== last.ctimeNs || last.nlink !== 1n ||
        published.dev !== first.dev || published.ino !== first.ino || published.nlink !== 1n || published.isSymbolicLink() ||
        published.size !== last.size || published.mtimeNs !== last.mtimeNs || published.ctimeNs !== last.ctimeNs ||
        createHash("sha256").update(bytes).digest("hex") !== digest) throw Error("Task artifact changed");
    return bytes;
  } finally { await handle.close(); }
}

export function taskExecutionEvidence(proofs: Pick<HumanReviewProofStore,"readTaskExecutionReceipt">, artifactRoot: string, outputRoot: string,
    readArtifact:typeof readTaskArtifactRef=readTaskArtifactRef):
    Pick<VersionedTaskLedgerOptions, "verifyProviderIdentity" | "verifyDispatchObservation" | "verifyCompletion" | "verifyReconciliation" | "verifyVerification"> {
  async function receipt(review: VersionedTaskReview, expected: TaskExecutionReceipt["action"], reference: string,
    responseSha256?: string): Promise<TaskExecutionReceipt> {
    const action = review.event.action, state = review.state;
    if (!state || !("attemptId" in action)) throw Error("Task receipt attempt unavailable");
    const attempt = state.attempts.find(attempt => attempt.id === action.attemptId);
    const value = await proofs.readTaskExecutionReceipt(reference);
    if (!attempt || value.action !== expected || value.runId !== state.runId || value.configSha256 !== state.configSha256 ||
        value.bindingHash !== state.binding.hash || value.attemptId !== attempt.id || value.intentId !== attempt.dispatch.intentId ||
        responseSha256 !== undefined && canonicalTaskBindingHash(value.data) !== responseSha256) throw Error("Task receipt scope differs");
    return value;
  }
  const same = (left: unknown, right: unknown) => canonicalTaskBindingJson(left) === canonicalTaskBindingJson(right);
  return {
    verifyProviderIdentity: async review => {
      const action = review.event.action;
      if (action.type !== "bind_thread" && action.type !== "bind_provider") return false;
      const value = await receipt(review, action.type === "bind_thread" ? "thread" : "turn", action.evidenceRef, action.responseSha256);
      return action.type === "bind_thread" ? same(value.data, { threadId: action.threadId }) :
        same(value.data, { threadId: action.threadId, turnId: action.turnId });
    },
    verifyDispatchObservation: async review => {
      const action = review.event.action;
      if (action.type !== "observe_dispatch") return false;
      const value = await receipt(review, "settings", action.evidenceRef, action.responseSha256);
      return same(value.data, { providerId: action.providerId, model: action.model, effort: action.effort, accountRef: action.accountRef });
    },
    verifyCompletion: async review => {
      const action = review.event.action;
      if (action.type !== "complete_attempt") return false;
      const value = await receipt(review, "completion", action.evidenceRef, action.responseSha256);
      if (!same(value.data, { threadId: action.threadId, turnId: action.turnId, outputRef: action.outputRef, status: "completed",
        usageSha256: canonicalTaskBindingHash(action.usage ?? null) })) return false;
      await readArtifact(artifactRoot, action.outputRef);
      return true;
    },
    // Only a runner's proven pre-turn failure is supported here. Unknown remote
    // outcomes require the separate explicit recovery authority, never a retry.
    verifyReconciliation: async review => {
      const action = review.event.action;
      if (action.type !== "fail_attempt") return false;
      const value = await receipt(review, "failure", action.evidenceRef);
      return same(value.data, { knownNoTurn: true, reasonCode: action.reason });
    },
    verifyVerification: async review => {
      const action = review.event.action, state = review.state, attempt = state?.attempts.at(-1);
      if (action.type !== "verify" || !state || !attempt) return false;
      const value = await proofs.readTaskExecutionReceipt(action.evidenceRef);
      if (value.action !== "verification" || value.runId !== state.runId || value.configSha256 !== state.configSha256 ||
          value.bindingHash !== state.binding.hash || value.attemptId !== attempt.id || value.intentId !== attempt.dispatch.intentId ||
          value.data.outcome !== action.outcome || typeof value.data.evidenceRef !== "string") return false;
      if (action.outcome !== "unknown") await readArtifact(outputRoot, value.data.evidenceRef);
      return same(value.data, { outcome: action.outcome, evidenceRef: value.data.evidenceRef });
    },
  };
}
