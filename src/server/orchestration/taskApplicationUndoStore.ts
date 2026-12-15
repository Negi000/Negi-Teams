import {liveTaskApplicationReadIO,type TaskApplicationReadIO,type TaskApplicationReadProofs} from "./taskApplicationReadIO.ts";
// Private signed undo history. A reserved or intended operation is observed,
// never replayed; only a result with its separate release is completed.
import { createHash } from "node:crypto";
import { lstat, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { HumanReviewProofStore, isReviewRequestId } from "./humanReviewProof.ts";
import { canonicalTaskBindingHash, canonicalTaskBindingJson } from "./taskModelBinding.ts";
import { readApplicationArtifact, readReleasedApplication } from "./taskApplicationStore.ts";
import { validateApplicationObjectState } from "./taskApplicationObjectEvidence.ts";
import type { TaskApplicationObjectState } from "./taskApplicationObjectEvidence.ts";
import type { TaskApplicationNativeInput, TaskApplicationNativeUndoData, TaskApplicationNativeCheckpoint, TaskApplicationNativeCompletion } from "./taskApplicationNative.ts";
import { readNativeReadyCheckpoint, validateNativeIntentBinding, assertCompletionReadyLink } from "./taskApplicationCheckpoint.ts";
import { applicationNativeCompletionExpectation, requireApplicationNativeCompletion } from "./taskApplicationCompletionEvidence.ts";
import {undoRecoveryAuthority,requireRecoveryRelease} from "./taskApplicationRecoveryEvidence.ts";

export type ApplicationHistory = Awaited<ReturnType<typeof readReleasedApplication>>;
export interface TaskApplicationUndoPlan {
  schema: "negi-task-application-undo-plan/1" | "negi-task-application-undo-plan/2";
  nativeReadyRef?: string; originalObjectStateRef?: string;
  runId: string; operationId: string; previewSha256: string;
  original: { intentRef: string; resultRef: string; releasedRef: string; beforeStateRef: string; appliedStateRef: string };
  plan: { files: Array<{ path: string; action: "remove_added_file" | "restore_original_object" | "restore_original_bytes" }>; removeDirectories: false };
  native: { schema: string; ownerSha256: string; applicationSha256: string; undoSha256: string; packetSha256: string };
}
export interface TaskApplicationUndoView {
  runId: string; operationId: string; status: "unavailable" | "held" | "rolled_back";
  canRollback: false; note: string; resultRef: string | null;
}
const same = (a: unknown, b: unknown) => canonicalTaskBindingJson(a) === canonicalTaskBindingJson(b);
export const undoHash = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const fields = (value: any, keys: string[]) => value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).sort().join() === [...keys].sort().join();
export function undoCheck(value: unknown, reason: string): asserts value { if (!value) throw Error("Task application undo: " + reason); }
export function applicationUndoPhaseId(operationId: string, phase: "intent" | "result" | "native-ready" | "native-finish" | "native-recovery-intent" | "native-recovery-finish" | "released") {
  undoCheck(isReviewRequestId(operationId) && operationId === operationId.toLowerCase(), "operation identity invalid");
  const hash = undoHash("negi-task-application-undo/1\0" + operationId + "\0" + phase);
  return hash.slice(0, 8) + "-" + hash.slice(8, 12) + "-5" + hash.slice(13, 16) + "-a" + hash.slice(17, 20) + "-" + hash.slice(20, 32);
}
export function applicationUndoRoot(history: ApplicationHistory) { return join(history.intent.root, "undo"); }
export async function reserveApplicationUndo(history: ApplicationHistory) {
  const root = applicationUndoRoot(history);
  try { await mkdir(root); return { root, created: true }; }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const stat = await lstat(root); undoCheck(stat.isDirectory() && !stat.isSymbolicLink(), "undo reservation unsafe"); return { root, created: false }; }
}
export function applicationUndoData(history: ApplicationHistory): TaskApplicationNativeUndoData {
  const { intent, terminalObjectState } = history;
  undoCheck(history.result.data.outcome === "applied" && intent.originalObjectState && terminalObjectState, "signed object authority unavailable");
  return { applicationRoot: intent.root, beforeState: intent.originalObjectState, appliedState: terminalObjectState,
    parents: history.postimage.files.map((file: any) => ({ path: file.path, parents: file.parents })) };
}
export function applicationUndoInput(history: ApplicationHistory): TaskApplicationNativeInput {
  const { intent } = history, target = intent.manifest.target;
  return { operationId: history.result.operationId,
    repository: target.repository, gitDirectory: target.gitDirectory, commonDirectory: target.commonDirectory,
    stateRoot: applicationUndoRoot(history), gitPins: intent.gitPins, files: intent.files };
}
export function undoOriginalRefs(history: ApplicationHistory): TaskApplicationUndoPlan["original"] {
  undoCheck(history.intent.originalObjectStateRef && history.postimage.objectStateRef, "object references unavailable");
  return { intentRef: history.intent.evidenceRef, resultRef: history.signed.evidenceRef, releasedRef: history.released.evidenceRef,
    beforeStateRef: history.intent.originalObjectStateRef, appliedStateRef: history.postimage.objectStateRef };
}
export function undoFilePlan(history: ApplicationHistory): TaskApplicationUndoPlan["plan"] {
  return { files: history.intent.manifest.files.map(file => ({ path: file.path,
    action: file.operation === "add" ? "remove_added_file" : file.operation === "delete" ? "restore_original_object" : "restore_original_bytes" })), removeDirectories: false };
}
export function undoConfirmationData(history: ApplicationHistory, previewSha256: string) {
  const manifest = history.intent.manifest;
  return { operationId: history.result.operationId, configSha256: manifest.configSha256, previewSha256,
    originalIntentRef: history.intent.evidenceRef, originalResultRef: history.signed.evidenceRef, originalReleasedRef: history.released.evidenceRef,
    planSha256: canonicalTaskBindingHash(undoFilePlan(history)) };
}
export async function assertUndoConfirmation(proofs: TaskApplicationReadProofs, history: ApplicationHistory, confirmationId: string, previewSha256: string) {
  const confirmation = await proofs.read(confirmationId), manifest = history.intent.manifest;
  undoCheck(confirmation?.action === "task-rollback" && confirmation.runId === manifest.runId && confirmation.caseId === manifest.reviewId &&
    confirmation.artifactSha256 === manifest.artifactSha256 && confirmation.verificationRef === null &&
    same(confirmation.data, undoConfirmationData(history, previewSha256)), "separate human undo confirmation differs");
  return confirmation;
}
export function validateApplicationUndoPlan(history: ApplicationHistory, plan: TaskApplicationUndoPlan) {
  const manifest = history.intent.manifest, operationId = history.result.operationId;
  const checkpoint=plan.schema==="negi-task-application-undo-plan/2";
  undoCheck(fields(plan, ["schema", "runId", "operationId", "previewSha256", "original", "plan", "native",...(checkpoint?["nativeReadyRef","originalObjectStateRef"]:[])]) &&
    ["negi-task-application-undo-plan/1","negi-task-application-undo-plan/2"].includes(plan.schema) && plan.runId === manifest.runId && plan.operationId === operationId &&
    /^[a-f0-9]{64}$/.test(plan.previewSha256) && same(plan.original, undoOriginalRefs(history)) && same(plan.plan, undoFilePlan(history)) &&
    fields(plan.native, ["schema", "ownerSha256", "applicationSha256", "undoSha256", "packetSha256"]) &&
    plan.native.schema === (checkpoint ? "negi-task-application-undo-native/2" : "negi-task-application-undo-native/1") && Object.entries(plan.native).filter(([key]) => key !== "schema").every(([,value]) => /^[a-f0-9]{64}$/.test(value)), "undo plan differs");
  undoCheck(plan.native.packetSha256 === undoHash(JSON.stringify({ schema: plan.native.schema, ...applicationUndoInput(history), ...applicationUndoData(history) })),
    "undo native packet differs from original authority");
  return checkpoint;
}
export function validateUndoArtifacts(history: ApplicationHistory, plan: TaskApplicationUndoPlan, journal: Buffer,
  state: unknown, quarantine: any, postimage: any, binding?: {checkpoint:TaskApplicationNativeCheckpoint;nativeReadyRef:string;intentRef:string}) {
  const checkpoint = validateApplicationUndoPlan(history, plan);
  undoCheck(Boolean(binding) === checkpoint, "undo journal checkpoint binding differs");
  if(binding) journal=validateNativeIntentBinding(journal,binding.checkpoint,binding.nativeReadyRef,binding.intentRef);
  const manifest = history.intent.manifest, operationId = history.result.operationId;
  validateApplicationObjectState(manifest, operationId, "rolled_back", state);
  undoCheck(same(state.files, history.intent.originalObjectState?.files), "restored original object differs");
  const rows = journal.toString("utf8").trimEnd().split("\n").map(row => JSON.parse(row));
  undoCheck(rows.length === 3 + manifest.files.length * 2 && rows.every(row => row.schema === "negi-task-application-native-journal/1") &&
    fields(rows[0], ["schema", "phase", "operationId", "files"]) && rows[0].phase === "acquired" && rows[0].operationId === operationId && rows[0].files === manifest.files.length &&
    fields(rows[1], ["schema", "phase", "operationId", "packetSha256"]) && rows[1].phase === "undo-bound" && rows[1].operationId === operationId && rows[1].packetSha256 === plan.native.packetSha256,
    "undo journal acquisition differs");
  for (const [i, file] of [...manifest.files].reverse().entries()) {
    const start = rows[2 + i * 2], done = rows[3 + i * 2];
    const object = (file.operation === "add" ? history.terminalObjectState : history.intent.originalObjectState)!.files.find(row => row.path === file.path)!.object!;
    undoCheck(fields(start, ["schema", "phase", "step", "path", "operation", "beforeSha256", "afterSha256"]) &&
      start.phase === "rollback-start" && start.step === i + 1 && start.path === file.path && start.operation === file.operation &&
      start.beforeSha256 === (file.before?.sha256 ?? null) && start.afterSha256 === (file.after?.sha256 ?? null) &&
      fields(done, ["schema", "phase", "step", "path", "operation", "identity", "sha256"]) && done.phase === "rollback-done" &&
      done.step === start.step && done.path === file.path && done.operation === file.operation && same(done.identity, { dev: object.dev, ino: object.ino }) && done.sha256 === object.sha256,
      "undo journal completed object differs");
  }
  const final = rows.at(-1);
  undoCheck(fields(final, ["schema", "phase", "operationId", "outcome"]) && final.phase === "outcome" && final.operationId === operationId && final.outcome === "rolled_back", "undo journal outcome differs");
  const expectedQuarantine = (gitStorage: boolean) => [...manifest.files].reverse().filter(file => file.operation === "add").map(file => {
    const index = manifest.files.findIndex(declared => declared.path === file.path) + 1;
    return { path: file.path, name: gitStorage ? `negi-retained-undo-${operationId}-${index}.bin` : `undo-added-${index}.bin`,
      object: history.terminalObjectState!.files.find(row => row.path === file.path)!.object };
  });
  const backup = history.terminalObjectState!.files.find(file => file.location === "backup");
  const layouts = backup ? [backup.backupName?.startsWith("negi-retained-original-") === true] : [false, true];
  undoCheck(fields(quarantine, ["schema", "operationId", "files"]) && quarantine.schema === "negi-task-application-undo-quarantine/1" &&
    quarantine.operationId === operationId && layouts.some(layout => same(quarantine.files, expectedQuarantine(layout))), "retained added object differs");
  const expectedPostimage = { schema: "negi-task-application-undo-postimage/1", operationId, target: manifest.target,
    files: (state as TaskApplicationObjectState).files.map(file => ({ path: file.path,
      info: file.object ? { dev: file.object.dev, ino: file.object.ino, bytes: file.object.bytes, sha256: file.object.sha256 } : null,
      parents: history.postimage.files.find((row: any) => row.path === file.path).parents })) };
  undoCheck(same(postimage, expectedPostimage), "undo postimage differs");
}
/** Reopen the signed plan and all linked authority before any undo command. */
export async function readApplicationUndoIntent(proofs: TaskApplicationReadProofs, runId: string, operationId: string,io:TaskApplicationReadIO=liveTaskApplicationReadIO) {
    const history = await readReleasedApplication(proofs, runId, operationId,io), root = applicationUndoRoot(history);
    const intent = await proofs.readTaskApplicationUndoReceiptById(applicationUndoPhaseId(operationId, "intent"));
    undoCheck(intent, "undo intent unavailable");
    const manifest = history.intent.manifest;
    const validScope = (receipt: { runId: string; configSha256: string; bindingHash: string; operationId: string }) => receipt.runId === runId &&
      receipt.configSha256 === manifest.configSha256 && receipt.bindingHash === manifest.bindingHash && receipt.operationId === operationId;
    undoCheck(validScope(intent.receipt) && intent.receipt.action === "intent", "undo intent scope differs");
    const confirmation = /^user:http-application-undo:([a-f0-9-]{36})$/.exec(intent.receipt.data.confirmationRef);
    undoCheck(confirmation, "undo confirmation reference differs");
    await assertUndoConfirmation(proofs, history, confirmation[1], intent.receipt.data.previewSha256);
    const plan: TaskApplicationUndoPlan = JSON.parse((await readApplicationArtifact(root, intent.receipt.data.planRef, 2_000_000,io)).toString("utf8"));
    const hasCheckpoint = validateApplicationUndoPlan(history, plan);
    undoCheck(plan.previewSha256 === intent.receipt.data.previewSha256, "undo preview differs");
    undoCheck(hasCheckpoint ? typeof plan.nativeReadyRef==="string" && plan.nativeReadyRef===intent.receipt.data.nativeReadyRef &&
      typeof plan.originalObjectStateRef==="string" : !Object.hasOwn(intent.receipt.data,"nativeReadyRef"),"undo ready link differs");
    const checkpoint=hasCheckpoint ? await readNativeReadyCheckpoint(proofs,{kind:"undo",root,runId,operationId,configSha256:manifest.configSha256,bindingHash:manifest.bindingHash},
      plan.nativeReadyRef!,applicationUndoPhaseId(operationId,"native-ready"),applicationUndoInput(history),plan.originalObjectStateRef!,applicationUndoData(history),io) : null;
    if(checkpoint) {
      const copied=JSON.parse((await readApplicationArtifact(root,plan.originalObjectStateRef!,2_000_000,io)).toString("utf8"));
      undoCheck(same(copied,history.intent.originalObjectState),"undo copied before state differs");
      undoCheck(plan.native.schema===checkpoint.nativeSchema && plan.native.packetSha256===checkpoint.packetSha256 &&
        same(checkpoint.sources,{ownerSha256:plan.native.ownerSha256,applicationSha256:plan.native.applicationSha256,undoSha256:plan.native.undoSha256}),"undo plan checkpoint tuple differs");
    }
    return { history, root, intent, plan, checkpoint };
}
/** Validated undo result without a release claim; no native command is sent. */
export async function readCompletedApplicationUndoResult(proofs: TaskApplicationReadProofs, runId: string, operationId: string,io:TaskApplicationReadIO=liveTaskApplicationReadIO) {
    const { history, root, intent, plan, checkpoint } = await readApplicationUndoIntent(proofs, runId, operationId,io);
    const manifest = history.intent.manifest;
    const validScope = (receipt: { runId: string; configSha256: string; bindingHash: string; operationId: string }) => receipt.runId === runId &&
      receipt.configSha256 === manifest.configSha256 && receipt.bindingHash === manifest.bindingHash && receipt.operationId === operationId;
    const result = await proofs.readTaskApplicationUndoReceiptById(applicationUndoPhaseId(operationId, "result"));
    undoCheck(result && validScope(result.receipt) && result.receipt.action === "result" && result.receipt.data.intentRef === intent.evidenceRef,
      "undo result missing or different");
    const data = result.receipt.data;
    undoCheck(data.outcome === "rolled_back", "undo result outcome differs");
    const journal = await readApplicationArtifact(root, data.journalRef, 1_000_000,io);
    const state = JSON.parse((await readApplicationArtifact(root, data.objectStateRef, 2_000_000,io)).toString("utf8"));
    const quarantine = JSON.parse((await readApplicationArtifact(root, data.quarantineRef, 2_000_000,io)).toString("utf8"));
    const postimage = JSON.parse((await readApplicationArtifact(root, data.postimageRef, 2_000_000,io)).toString("utf8"));
    validateUndoArtifacts(history, plan, journal, state, quarantine, postimage,checkpoint ? {checkpoint,nativeReadyRef:plan.nativeReadyRef!,intentRef:intent.evidenceRef}:undefined);
    return { history, root, intent, result, plan, state, quarantine, postimage, checkpoint };
}
/** Validated signed terminal and native release; no mutation or observation fallback. */
export async function readReleasedApplicationUndo(proofs:TaskApplicationReadProofs,runId:string,operationId:string,io:TaskApplicationReadIO=liveTaskApplicationReadIO) {
    const completed=await readCompletedApplicationUndoResult(proofs, runId, operationId,io);
    const { result, history, root, plan, checkpoint } = completed;
    const released = await proofs.readTaskApplicationUndoReceiptById(applicationUndoPhaseId(operationId, "released"));
    undoCheck(released && released.receipt.action === "released" && released.receipt.runId === runId && released.receipt.operationId === operationId &&
      released.receipt.configSha256 === result.receipt.configSha256 && released.receipt.bindingHash === result.receipt.bindingHash &&
      released.receipt.data.resultRef === result.evidenceRef, "undo native release unconfirmed");
    if (released.receipt.data.nativeRecoveryFinishRef) {
      const authority=await undoRecoveryAuthority(proofs,completed,applicationUndoInput(history),applicationUndoData(history),io);
      await requireRecoveryRelease(proofs,authority.scope,authority.base,released.receipt.data.nativeRecoveryFinishRef,released.receipt.data.recoveryReleaseRef,io);
    } else if (released.receipt.data.nativeFinishRef) {
      const expected = applicationNativeCompletionExpectation(applicationUndoInput(history), { outcome: "rolled_back",
        journalRef: result.receipt.data.journalRef, objectStateRef: result.receipt.data.objectStateRef,
        quarantineRef: result.receipt.data.quarantineRef }, applicationUndoData(history), { ownerSha256: plan.native.ownerSha256,
          applicationSha256: plan.native.applicationSha256, undoSha256: plan.native.undoSha256 },plan.native.schema as TaskApplicationNativeCompletion["nativeSchema"]);
      const finished=await requireApplicationNativeCompletion(proofs, { kind: "undo", root, runId, operationId, configSha256: result.receipt.configSha256,
        bindingHash: result.receipt.bindingHash, resultRef: result.evidenceRef }, expected, applicationUndoPhaseId(operationId, "native-finish"),
        released.receipt.data.nativeFinishRef,io);
      if(checkpoint) assertCompletionReadyLink(checkpoint,finished.completion);
    }
    return {...completed,released};
}
export async function observeApplicationUndo(proofs: HumanReviewProofStore, runId: string, operationId: string): Promise<TaskApplicationUndoView> {
  const held: TaskApplicationUndoView = { runId, operationId, status: "held", canRollback: false, note: "戻す操作の状態を照合する必要があります。再実行していません。", resultRef: null };
  try {
    const intent = await proofs.readTaskApplicationUndoReceiptById(applicationUndoPhaseId(operationId, "intent"));
    if (!intent) {
      const root = applicationUndoRoot(await readReleasedApplication(proofs, runId, operationId));
      try { await lstat(root); return held; } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        return { ...held, status: "unavailable", note: "戻す操作は開始されていません。" }; }
    }
    const {result}=await readReleasedApplicationUndo(proofs,runId,operationId);
    return { ...held, status: "rolled_back", resultRef: result.evidenceRef, note: "元の反映を戻し、確認したobjectと実行記録を保存しました。" };
  } catch { return held; }
}
