// Private publication reconciliation. It never starts native code, verification,
// a model or a target writer; never deletes a guard or infers exit from a PID.
import { HumanReviewProofStore } from "./humanReviewProof.ts";
import { canonicalTaskBindingJson } from "./taskModelBinding.ts";
import { canonicalTaskBindingHash } from "./taskModelBinding.ts";
import { assertCompletionReadyLink } from "./taskApplicationCheckpoint.ts";
import type { TaskApplicationNativeCheckpoint } from "./taskApplicationNative.ts";
import type { TaskApplicationPublicationEntry } from "../../shared/taskApplicationRecovery.ts";
import { applicationPhaseId, applicationPinnedFile, observeApplication,
  readCompletedApplicationResult } from "./taskApplicationStore.ts";
import { applicationUndoData, applicationUndoInput, applicationUndoPhaseId, observeApplicationUndo,
  readCompletedApplicationUndoResult } from "./taskApplicationUndoStore.ts";
import { TASK_APPLICATION_NATIVE_OWNER_HELPER_SHA256, TASK_APPLICATION_NATIVE_HELPER_SHA256, TASK_APPLICATION_NATIVE_UNDO_HELPER_SHA256,
  type TaskApplicationNativeCompletion, type TaskApplicationNativeInput, type TaskApplicationNativeUndoResult } from "./taskApplicationNative.ts";

import { applicationNativeCompletionExpectation, validateApplicationNativeCompletion, requireApplicationNativeCompletion,
  type NativeCompletionExpectation, type ApplicationNativeCompletionScope as Scope } from "./taskApplicationCompletionEvidence.ts";
const same = (a: unknown, b: unknown) => canonicalTaskBindingJson(a) === canonicalTaskBindingJson(b);
function check(value: unknown, reason: string): asserts value { if (!value) throw Error("Application release recovery: " + reason); }

/** Called inside the bridge's confirmed-finish callback, before its caller can
 * lose the acknowledgement. It may fail; an unsigned artifact is no authority. */
export async function persistApplicationNativeCompletion(proofs: HumanReviewProofStore, scope: Scope,
  completion: TaskApplicationNativeCompletion, expected: NativeCompletionExpectation) {
  validateApplicationNativeCompletion(completion, expected);
  check(same(completion.sources, { ownerSha256: TASK_APPLICATION_NATIVE_OWNER_HELPER_SHA256, applicationSha256: TASK_APPLICATION_NATIVE_HELPER_SHA256,
    undoSha256: scope.kind === "undo" ? TASK_APPLICATION_NATIVE_UNDO_HELPER_SHA256 : null }),
    "live native completion source tuple differs");
  check(completion.operationId === scope.operationId, "completion scope differs");
  const completionRef = await applicationPinnedFile(scope.root, "native-completion.json", Buffer.from(JSON.stringify(completion) + "\n"));
  const input = { runId: scope.runId, operationId: scope.operationId, configSha256: scope.configSha256, bindingHash: scope.bindingHash,
    action: "native-finish" as const, data: { resultRef: scope.resultRef, completionRef } };
  return scope.kind === "application" ? proofs.createTaskApplicationReceipt(input, applicationPhaseId(scope.operationId, "native-finish")) :
    proofs.createTaskApplicationUndoReceipt(input, applicationUndoPhaseId(scope.operationId, "native-finish"));
}

async function publishRelease(proofs: HumanReviewProofStore, scope: Scope, nativeFinishRef: string) {
  const input = { runId: scope.runId, operationId: scope.operationId, configSha256: scope.configSha256, bindingHash: scope.bindingHash,
    action: "released" as const, data: { resultRef: scope.resultRef, nativeFinishRef } };
  if (scope.kind === "application") await proofs.createTaskApplicationReceipt(input, applicationPhaseId(scope.operationId, "released"));
  else await proofs.createTaskApplicationUndoReceipt(input, applicationUndoPhaseId(scope.operationId, "released"));
}

/** Read-only authenticated-host preview, independent of today's acceptance or
 * checkout. The original signed result fixes this metadata publication. */
export async function inspectTaskApplicationPublication(proofs: HumanReviewProofStore,
  identity: { runId: string; configSha256: string; bindingHash: string }, operationId: string,
  kind: "application" | "undo"): Promise<TaskApplicationPublicationEntry> {
  const held: TaskApplicationPublicationEntry = { operationId, kind, status: "held", outcome: null,
    canRecover: false, previewSha256: null, note: "終了証拠を照合できません。保存済みの内容を保持し、操作の再実行を保留しています。" };
  try {
    check(kind === "application" || kind === "undo", "publication kind invalid");
    let scope: Scope, expected: NativeCompletionExpectation, outcome: "applied" | "rolled_back";
    let checkpoint:TaskApplicationNativeCheckpoint|null=null;
    if (kind === "application") {
      const h = await readCompletedApplicationResult(proofs, identity.runId, operationId), { manifest } = h.intent;
      scope = { kind, root: h.intent.root, runId: identity.runId, operationId, configSha256: manifest.configSha256,
        bindingHash: manifest.bindingHash, resultRef: h.signed.evidenceRef };
      outcome = h.result.data.outcome as "applied" | "rolled_back";
      expected = applicationNativeCompletionExpectation({ operationId, repository: manifest.target.repository,
        gitDirectory: manifest.target.gitDirectory, commonDirectory: manifest.target.commonDirectory,
        stateRoot: h.intent.root, gitPins: h.intent.gitPins, files: h.intent.files },
      { outcome, journalRef: h.result.data.journalRef, objectStateRef: h.postimage.objectStateRef },undefined,h.intent.checkpoint?.sources,h.intent.nativeSchema);
      checkpoint=h.intent.checkpoint;
    } else {
      const h = await readCompletedApplicationUndoResult(proofs, identity.runId, operationId), { manifest } = h.history.intent;
      scope = { kind, root: h.root, runId: identity.runId, operationId, configSha256: manifest.configSha256,
        bindingHash: manifest.bindingHash, resultRef: h.result.evidenceRef };
      outcome = "rolled_back";
      expected = applicationNativeCompletionExpectation(applicationUndoInput(h.history),
        { outcome, journalRef: h.result.receipt.data.journalRef, objectStateRef: h.result.receipt.data.objectStateRef,
          quarantineRef: h.result.receipt.data.quarantineRef }, applicationUndoData(h.history),
        { ownerSha256: h.plan.native.ownerSha256, applicationSha256: h.plan.native.applicationSha256, undoSha256: h.plan.native.undoSha256 },h.plan.native.schema as TaskApplicationNativeCompletion["nativeSchema"]);
      checkpoint=h.checkpoint;
    }
    check(scope.configSha256 === identity.configSha256 && scope.bindingHash === identity.bindingHash, "registered configuration differs");
    const phase = (name: "released" | "native-finish") => kind === "application" ? applicationPhaseId(operationId, name) : applicationUndoPhaseId(operationId, name);
    const released = kind === "application" ? await proofs.readTaskApplicationReceiptById(phase("released")) :
      await proofs.readTaskApplicationUndoReceiptById(phase("released"));
    if (released) {
      const observed = kind === "application" ? await observeApplication(proofs, identity.runId, operationId) :
        await observeApplicationUndo(proofs, identity.runId, operationId);
      check(observed.status === outcome, "release evidence differs");
      // Linked records keep the same preview digest before and after repair.
      const finishRef = released.receipt.data.nativeFinishRef ?? released.evidenceRef;
      return { ...held, status: "saved", outcome, previewSha256: canonicalTaskBindingHash({ ...scope, nativeFinishRef: finishRef }),
        note: outcome === "applied" ? "反映と終了状態の保存を確認しました。" : "元に戻した結果と終了状態の保存を確認しました。" };
    }
    const finished = await requireApplicationNativeCompletion(proofs, scope, expected, phase("native-finish"));
    if(checkpoint) assertCompletionReadyLink(checkpoint,finished.completion);
    return { ...held, status: "recoverable", outcome, canRecover: true,
      previewSha256: canonicalTaskBindingHash({ ...scope, nativeFinishRef: finished.evidenceRef }),
      note: "終了を確認できました。ファイルを変更せず、保存済みの結果から状態の保存を完了できます。" };
  } catch { return held; }
}

/** Repair only the publication gap after a previously observed normal native
 * finish. Old records, partial operations and unobserved exits remain held. */
export async function reconcileTaskApplicationRelease(proofs: HumanReviewProofStore, runId: string, operationId: string, assertWritable?: () => void) {
  try {
    const h = await readCompletedApplicationResult(proofs, runId, operationId), { manifest } = h.intent;
    check(h.intent.originalObjectState && h.terminalObjectState, "native V2 result unavailable");
    const input: TaskApplicationNativeInput = { operationId, repository: manifest.target.repository, gitDirectory: manifest.target.gitDirectory,
      commonDirectory: manifest.target.commonDirectory, stateRoot: h.intent.root, gitPins: h.intent.gitPins, files: h.intent.files };
    const result = { outcome: h.result.data.outcome as "applied" | "rolled_back", journalRef: h.result.data.journalRef, objectStateRef: h.postimage.objectStateRef };
    const scope: Scope = { kind: "application", root: h.intent.root, runId, operationId, configSha256: manifest.configSha256,
      bindingHash: manifest.bindingHash, resultRef: h.signed.evidenceRef };
    const finished = await requireApplicationNativeCompletion(proofs, scope, applicationNativeCompletionExpectation(input, result,undefined,h.intent.checkpoint?.sources,h.intent.nativeSchema),
      applicationPhaseId(operationId, "native-finish"));
    if(h.intent.checkpoint) assertCompletionReadyLink(h.intent.checkpoint,finished.completion);
    assertWritable?.();
    await publishRelease(proofs, scope, finished.evidenceRef);
  } catch { /* Incomplete, changed or unsigned evidence cannot authorize release. */ }
  return observeApplication(proofs, runId, operationId);
}
export async function reconcileTaskApplicationUndoRelease(proofs: HumanReviewProofStore, runId: string, operationId: string, assertWritable?: () => void) {
  try {
    const h = await readCompletedApplicationUndoResult(proofs, runId, operationId), { manifest } = h.history.intent;
    const result: TaskApplicationNativeUndoResult = { outcome: "rolled_back", journalRef: h.result.receipt.data.journalRef,
      objectStateRef: h.result.receipt.data.objectStateRef, quarantineRef: h.result.receipt.data.quarantineRef };
    const expected = applicationNativeCompletionExpectation(applicationUndoInput(h.history), result, applicationUndoData(h.history),
      { ownerSha256: h.plan.native.ownerSha256, applicationSha256: h.plan.native.applicationSha256, undoSha256: h.plan.native.undoSha256 },h.plan.native.schema as TaskApplicationNativeCompletion["nativeSchema"]);
    // The persisted undo plan additionally fixes the sources at its own intent.
    check(expected.packetSha256 === h.plan.native.packetSha256 && same(expected.sources, { ownerSha256: h.plan.native.ownerSha256,
      applicationSha256: h.plan.native.applicationSha256, undoSha256: h.plan.native.undoSha256 }), "undo native intent differs");
    const scope: Scope = { kind: "undo", root: h.root, runId, operationId, configSha256: manifest.configSha256,
      bindingHash: manifest.bindingHash, resultRef: h.result.evidenceRef };
    const finished = await requireApplicationNativeCompletion(proofs, scope, expected, applicationUndoPhaseId(operationId, "native-finish"));
    if(h.checkpoint) assertCompletionReadyLink(h.checkpoint,finished.completion);
    assertWritable?.();
    await publishRelease(proofs, scope, finished.evidenceRef);
  } catch { /* Never replay undo or repair a target to manufacture this proof. */ }
  return observeApplicationUndo(proofs, runId, operationId);
}
