// Private explicit undo; public service/HTTP must authenticate the separate
// human confirmation. Never accepts paths/commands/model output as authority.
import { lstat, realpath } from "node:fs/promises";
import { resolve } from "node:path";
import { HumanReviewProofStore } from "./humanReviewProof.ts";
import { applicationNativeCompletionExpectation } from "./taskApplicationCompletionEvidence.ts";
import { persistApplicationNativeCompletion, reconcileTaskApplicationUndoRelease } from "./taskApplicationReleaseRecovery.ts";
import { canonicalTaskBindingJson } from "./taskModelBinding.ts";
import { applicationPinnedFile, readApplicationArtifact, readReleasedApplication } from "./taskApplicationStore.ts";
import { captureApplicationUndoPreview, assertApplicationUndoHostState } from "./taskApplicationUndoPreview.ts";
import { TASK_APPLICATION_NATIVE_UNDO_SCHEMA, TASK_APPLICATION_NATIVE_UNDO_HELPER_SHA256, TASK_APPLICATION_NATIVE_HELPER_SHA256,
  TASK_APPLICATION_NATIVE_OWNER_HELPER_SHA256, withTaskApplicationNativeUndoCheckpoint, type TaskApplicationNativeUndoCheckpointControl,
  type TaskApplicationNativeUndoControl, type TaskApplicationNativeInput, type TaskApplicationNativeUndoData } from "./taskApplicationNative.ts";
import { applicationUndoData, applicationUndoInput, applicationUndoPhaseId, assertUndoConfirmation, observeApplicationUndo,
  reserveApplicationUndo, undoCheck, undoConfirmationData, undoFilePlan, undoHash, undoOriginalRefs, validateUndoArtifacts,
  readApplicationUndoIntent,
  type TaskApplicationUndoPlan, type TaskApplicationUndoView } from "./taskApplicationUndoStore.ts";
const same = (a: unknown, b: unknown) => canonicalTaskBindingJson(a) === canonicalTaskBindingJson(b);
import { saveNativeReadyCheckpoint } from "./taskApplicationCheckpoint.ts";
interface Options { proofs: HumanReviewProofStore; runId: string; operationId: string; confirmationId: string; previewSha256: string; }
interface Dependencies { native?: <T>(input: TaskApplicationNativeInput, undo: TaskApplicationNativeUndoData,
  run: (control: TaskApplicationNativeUndoControl) => Promise<T>) => Promise<T>; }

/** Must only be invoked for a new explicit authenticated human confirmation.
 * Repeated execute is observation; confirmation is not an automatic retry. */
export async function confirmTaskApplicationUndo(options: Options) {
  const history = await readReleasedApplication(options.proofs, options.runId, options.operationId);
  const preview = await captureApplicationUndoPreview(options.proofs, options.runId, options.operationId);
  undoCheck(preview.status === "ready" && preview.previewSha256 === options.previewSha256 && preview.resultRef === history.signed.evidenceRef,
    "confirmed undo preview changed");
  await options.proofs.createCommitted({ id: options.confirmationId, action: "task-rollback", caseId: history.intent.manifest.reviewId,
    runId: options.runId, artifactSha256: history.intent.manifest.artifactSha256, verificationRef: null,
    data: undoConfirmationData(history, options.previewSha256) });
  return { confirmationId: options.confirmationId, previewSha256: options.previewSha256 };
}

export async function executeTaskApplicationUndo(options: Options, dependencies: Dependencies = {}): Promise<TaskApplicationUndoView> {
  const { proofs, runId, operationId, previewSha256 } = options;
  const history = await readReleasedApplication(proofs, runId, operationId);
  // No signed phase or preexisting reservation can authorize a new writer.
  const prior = await proofs.readTaskApplicationUndoReceiptById(applicationUndoPhaseId(operationId, "intent"));
  if (prior) return reconcileTaskApplicationUndoRelease(proofs, runId, operationId);
  await assertUndoConfirmation(proofs, history, options.confirmationId, previewSha256);
  const preview = await captureApplicationUndoPreview(proofs, runId, operationId);
  undoCheck(preview.status === "ready" && preview.previewSha256 === previewSha256, "undo preview changed before acquisition");
  const reservation = await reserveApplicationUndo(history);
  if (!reservation.created) return reconcileTaskApplicationUndoRelease(proofs, runId, operationId);
  const input = applicationUndoInput(history), undo = applicationUndoData(history), manifest = history.intent.manifest;
  const native = dependencies.native ?? withTaskApplicationNativeUndoCheckpoint;
  await native(input, undo, async control => {
    const checkpointControl="checkpoint" in control ? control as TaskApplicationNativeUndoCheckpointControl : null;
    undoCheck(dependencies.native || checkpointControl,"native undo checkpoint capability missing");
    const checkpoint=checkpointControl?.checkpoint;
    const ready=checkpoint ? await saveNativeReadyCheckpoint(proofs,{kind:"undo",root:reservation.root,runId,operationId,
      configSha256:manifest.configSha256,bindingHash:manifest.bindingHash},checkpoint,applicationUndoPhaseId(operationId,"native-ready"),input,control.originalObjectStateRef,undo) : null;
    control.assertHeld();
    const fresh = await readReleasedApplication(proofs, runId, operationId);
    undoCheck(same(undoOriginalRefs(fresh), undoOriginalRefs(history)), "original application authority changed");
    await assertUndoConfirmation(proofs, fresh, options.confirmationId, previewSha256);
    await assertApplicationUndoHostState(fresh, "applied");
    const copiedBefore = JSON.parse((await readApplicationArtifact(reservation.root, control.originalObjectStateRef, 2_000_000)).toString("utf8"));
    undoCheck(same(copiedBefore, undo.beforeState), "native original state differs");
    const nativeSchema=checkpoint?.nativeSchema ?? TASK_APPLICATION_NATIVE_UNDO_SCHEMA;
    const plan: TaskApplicationUndoPlan = { schema: checkpoint ? "negi-task-application-undo-plan/2" : "negi-task-application-undo-plan/1", runId, operationId, previewSha256,
      ...(ready ? {nativeReadyRef:ready.evidenceRef,originalObjectStateRef:control.originalObjectStateRef}:{}),
      original: undoOriginalRefs(fresh), plan: undoFilePlan(fresh), native: { schema: nativeSchema,
        ownerSha256: TASK_APPLICATION_NATIVE_OWNER_HELPER_SHA256, applicationSha256: TASK_APPLICATION_NATIVE_HELPER_SHA256,
        undoSha256: TASK_APPLICATION_NATIVE_UNDO_HELPER_SHA256,
        packetSha256: undoHash(JSON.stringify({ schema: nativeSchema, ...input, ...undo })) } };
    const planRef = await applicationPinnedFile(reservation.root, "undo-plan.json", Buffer.from(JSON.stringify(plan) + "\n"));
    const intent = await proofs.createTaskApplicationUndoReceipt({ runId, operationId, configSha256: manifest.configSha256, bindingHash: manifest.bindingHash,
      action: "intent", data: { planRef, confirmationRef: "user:http-application-undo:" + options.confirmationId, previewSha256,
        ...(ready ? {nativeReadyRef:ready.evidenceRef}: {}) } }, applicationUndoPhaseId(operationId, "intent"));
    const linked = await readApplicationUndoIntent(proofs, runId, operationId);
    undoCheck(linked.intent.evidenceRef === intent.evidenceRef && same(linked.plan, plan) &&
      same(undoOriginalRefs(linked.history), undoOriginalRefs(fresh)), "linked undo intent unavailable");
    if(checkpointControl && ready) {
      undoCheck(linked.checkpoint && linked.plan.nativeReadyRef === ready.evidenceRef &&
        same(linked.checkpoint, checkpoint), "linked undo checkpoint differs");
      await checkpointControl.bindIntent(linked.plan.nativeReadyRef, linked.intent.evidenceRef);
    }
    control.assertHeld();
    const result = await control.rollback();
    undoCheck(result.outcome === "rolled_back" && result.objectStateRef && result.quarantineRef, "native undo outcome unconfirmed");
    await assertApplicationUndoHostState(fresh, "restored");
    const state = JSON.parse((await readApplicationArtifact(reservation.root, result.objectStateRef, 2_000_000)).toString("utf8"));
    const quarantine = JSON.parse((await readApplicationArtifact(reservation.root, result.quarantineRef, 2_000_000)).toString("utf8"));
    const journal = await readApplicationArtifact(reservation.root, result.journalRef, 1_000_000);
    // Native retains these exact parents until finish. Do not infer ownership
    // of parent directories or remove them when the added file is absent.
    const files = [];
    for (const row of state.files) {
      const parents = history.postimage.files.find((file: any) => file.path === row.path).parents;
      for (const parent of parents) {
        const stat = await lstat(parent.path, { bigint: true });
        undoCheck(stat.isDirectory() && !stat.isSymbolicLink() && resolve(await realpath(parent.path)) === parent.path &&
          String(stat.dev) === parent.dev && String(stat.ino) === parent.ino, "restored ancestor changed");
      }
      files.push({ path: row.path, info: row.object ? { dev: row.object.dev, ino: row.object.ino, bytes: row.object.bytes, sha256: row.object.sha256 } : null, parents });
    }
    const postimage = { schema: "negi-task-application-undo-postimage/1", operationId, target: manifest.target, files };
    validateUndoArtifacts(linked.history, linked.plan, journal, state, quarantine, postimage,checkpoint && ready ?
      {checkpoint,nativeReadyRef:ready.evidenceRef,intentRef:intent.evidenceRef}:undefined);
    const postimageRef = await applicationPinnedFile(reservation.root, "undo-postimage.json", Buffer.from(JSON.stringify(postimage) + "\n"));
    control.assertHeld();
    const signed = await proofs.createTaskApplicationUndoReceipt({ runId, operationId, configSha256: manifest.configSha256, bindingHash: manifest.bindingHash,
      action: "result", data: { intentRef: intent.evidenceRef, journalRef: result.journalRef, objectStateRef: result.objectStateRef,
        postimageRef, quarantineRef: result.quarantineRef, outcome: "rolled_back" } }, applicationUndoPhaseId(operationId, "result"));
    let nativeFinishRef: string | null = null;
    await control.finish(async completion => {
      const finished = await persistApplicationNativeCompletion(proofs, { kind: "undo", root: reservation.root, runId, operationId,
        configSha256: manifest.configSha256, bindingHash: manifest.bindingHash, resultRef: signed.evidenceRef }, completion,
        applicationNativeCompletionExpectation(input, result, undo,checkpoint?.sources,checkpoint?.nativeSchema));
      nativeFinishRef = finished.evidenceRef;
    });
    undoCheck(nativeFinishRef, "native undo finish publication unconfirmed");
    await readApplicationArtifact(reservation.root, result.journalRef, 1_000_000);
    await proofs.createTaskApplicationUndoReceipt({ runId, operationId, configSha256: manifest.configSha256, bindingHash: manifest.bindingHash,
      action: "released", data: { resultRef: signed.evidenceRef, nativeFinishRef } }, applicationUndoPhaseId(operationId, "released"));
  });
  return observeApplicationUndo(proofs, runId, operationId);
}
