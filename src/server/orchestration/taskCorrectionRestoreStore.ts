// Private correction restoration evidence. Historical reads never open the
// current checkout and never manufacture acceptance or a verification Job.
import { createHash } from "node:crypto";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { HumanReviewProofStore, isReviewRequestId } from "./humanReviewProof.ts";
import { canonicalTaskBindingHash, canonicalTaskBindingJson } from "./taskModelBinding.ts";
import { correctionRestorePhaseId, type TaskCorrectionRestoreReceipt } from "./taskCorrectionRestoreReceipt.ts";
import { applicationPhaseId, applicationPinnedFile, readApplicationArtifact, validateNativeApplicationArtifacts } from "./taskApplicationStore.ts";
import { applicationPathSafe, assertTaskApplicationCapacity } from "./versionedTaskApplication.ts";
import { readVersionedReviewFile, parseVersionedGitResult } from "./versionedTaskReview.ts";
import { readNativeReadyCheckpoint, assertCompletionReadyLink } from "./taskApplicationCheckpoint.ts";
import { applicationNativeCompletionExpectation, requireApplicationNativeCompletion } from "./taskApplicationCompletionEvidence.ts";
import { assertApplicationObjectRef, validateApplicationObjectState, validateApplicationObjectPair,
  TASK_APPLICATION_OBJECT_STATE_LIMIT, type NativeApplicationManifest, type TaskApplicationObjectState } from "./taskApplicationObjectEvidence.ts";
import type { TaskApplicationNativeInput } from "./taskApplicationNative.ts";
import type { captureCorrectionRestorePreview } from "./versionedTaskCorrectionRestore.ts";
import type { VersionedSchedulerCorrectionRestoreVerifier } from "./scheduler.ts";

export type CorrectionRestoreCapture = Awaited<ReturnType<typeof captureCorrectionRestorePreview>>;
export interface CorrectionRestoreScope { runId: string; configSha256: string; bindingHash: string; requestId: string; operationId: string; }
export interface CorrectionRestoreBundle {
  schema: "negi-task-correction-restore-bundle/1";
  operationId: string; previewSha256: string;
  plan: CorrectionRestoreCapture["plan"];
  input: TaskApplicationNativeInput;
  snapshot: CorrectionRestoreCapture["snapshot"];
  candidateResult: CorrectionRestoreCapture["candidate"]["result"];
}
export interface CorrectionRestoreOperation {
  status: "held" | "released";
  outcome: "restored" | "candidate-retained" | null;
  resultRef: string | null; releasedRef: string | null;
  bundle: CorrectionRestoreBundle | null;
}
const LIMIT = 64_000_000;
const hash = (b: string | Buffer) => createHash("sha256").update(b).digest("hex");
const same = (a: unknown, b: unknown) => canonicalTaskBindingJson(a) === canonicalTaskBindingJson(b);
function check(v: unknown, why: string): asserts v { if (!v) throw Error("Correction restore evidence: " + why); }
const fields = (v: any, names: string[]) => Boolean(v && typeof v === "object" && !Array.isArray(v) &&
  Object.keys(v).sort().join() === names.slice().sort().join());
const sha = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);

/** Exact leaf, flushed once and read back. This bounded native packet is kept
 * outside the generic 2 MB Task artifact reader and its existing limits. */
export async function pinCorrectionRestoreArtifact(root: string, name: "bundle.json" | "plan.json", bytes: Buffer) {
  check(["bundle.json", "plan.json"].includes(name) && Buffer.isBuffer(bytes) && bytes.length > 0 &&
    bytes.length <= (name === "bundle.json" ? LIMIT : 2_000_000), "artifact capacity");
  if (name === "bundle.json") {
    const chunks: Array<{ ref: string; bytes: number }> = [];
    for (let offset = 0; offset < bytes.length; offset += 8_000_000) {
      const chunk = bytes.subarray(offset, offset + 8_000_000), leaf = `bundle-${String(chunks.length).padStart(3, "0")}.raw`;
      chunks.push({ ref: await applicationPinnedFile(root, leaf, chunk), bytes: chunk.length });
    }
    const index = Buffer.from(JSON.stringify({ schema: "negi-task-correction-restore-bundle-index/1", bytes: bytes.length,
      sha256: hash(bytes), chunks }) + "\n");
    return applicationPinnedFile(root, name, index);
  }
  const path = join(root, name), file = await open(path, "wx", 0o600);
  try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
  check((await readVersionedReviewFile(path, 2_000_000)).equals(bytes), "artifact readback differs");
  return path + "#sha256=" + hash(bytes);
}
async function exactArtifact(root: string, name: string, ref: string, limit: number) {
  check(ref.startsWith(join(root, name) + "#sha256=") && sha(ref.slice((join(root, name) + "#sha256=").length)), "exact artifact leaf differs");
  return readApplicationArtifact(root, ref, limit);
}
function json(bytes: Buffer) { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
async function readBundleArtifact(root: string, ref: string) {
  const index = json(await exactArtifact(root, "bundle.json", ref, 24_000));
  check(fields(index, ["schema", "bytes", "sha256", "chunks"]) && index.schema === "negi-task-correction-restore-bundle-index/1" &&
    Number.isSafeInteger(index.bytes) && index.bytes > 0 && index.bytes <= LIMIT && sha(index.sha256) &&
    Array.isArray(index.chunks) && index.chunks.length === Math.ceil(index.bytes / 8_000_000), "bundle index capacity or fields");
  const chunks: Buffer[] = [];
  for (const [i, chunk] of index.chunks.entries()) {
    check(fields(chunk, ["ref", "bytes"]) && chunk.bytes === Math.min(8_000_000, index.bytes - i * 8_000_000), "bundle chunk capacity");
    const bytes = await exactArtifact(root, `bundle-${String(i).padStart(3, "0")}.raw`, chunk.ref, 8_000_000);
    check(bytes.length === chunk.bytes, "bundle chunk length differs"); chunks.push(bytes);
  }
  const bytes = Buffer.concat(chunks); check(bytes.length === index.bytes && hash(bytes) === index.sha256, "full bundle hash differs");
  return json(bytes);
}
function matches(receipt: TaskCorrectionRestoreReceipt, scope: CorrectionRestoreScope, action: TaskCorrectionRestoreReceipt["action"]) {
  check(receipt.action === action && receipt.runId === scope.runId && receipt.configSha256 === scope.configSha256 &&
    receipt.bindingHash === scope.bindingHash && receipt.requestId === scope.requestId && receipt.operationId === scope.operationId,
  "signed operation scope differs");
}
function raw(value: unknown) {
  if (value === null) return null;
  check(typeof value === "string" && value.length <= 14_000_000, "raw bytes capacity");
  const bytes = Buffer.from(value, "base64");
  check(bytes.length <= 10_000_000 && bytes.toString("base64") === value, "raw bytes encoding");
  return { sha256: hash(bytes), bytes: bytes.length };
}
export function correctionRestoreManifest(bundle: CorrectionRestoreBundle): NativeApplicationManifest {
  return { target: bundle.plan.target, files: bundle.input.files.map(f => ({ path: f.path,
    operation: f.before === null ? "add" : f.after === null ? "delete" : "modify", before: raw(f.before), after: raw(f.after) })) };
}
export function validateCorrectionRestoreBundle(value: unknown, scope: CorrectionRestoreScope, root: string): CorrectionRestoreBundle {
  const b = value as CorrectionRestoreBundle, p = b?.plan, input = b?.input, snap = b?.snapshot;
  check(fields(b, ["schema", "operationId", "previewSha256", "plan", "input", "snapshot", "candidateResult"]) &&
    b.schema === "negi-task-correction-restore-bundle/1" && b.operationId === scope.operationId && sha(b.previewSha256), "bundle fields");
  check(fields(p, ["schema", "requestId", "runId", "configSha256", "bindingHash", "source", "candidateResultRef", "beforeFilesRef",
    "candidateResultSha256", "originalResultSha256", "target", "gitPinsSha256", "files"]) && p.schema === "negi-task-correction-restore-plan/1" &&
    p.requestId === scope.requestId && p.runId === scope.runId && p.configSha256 === scope.configSha256 && p.bindingHash === scope.bindingHash &&
    canonicalTaskBindingHash(p) === b.previewSha256, "plan scope or preview differs");
  check(fields(input, ["operationId", "repository", "gitDirectory", "commonDirectory", "stateRoot", "gitPins", "files"]) &&
    input.operationId === scope.operationId && input.stateRoot === root && input.repository === p.target.repository &&
    input.gitDirectory === p.target.gitDirectory && input.commonDirectory === p.target.commonDirectory &&
    canonicalTaskBindingHash(input.gitPins) === p.gitPinsSha256, "native input scope differs");
  check(Array.isArray(input.files) && input.files.length > 0 && input.files.length <= 100 &&
    p.files.length === input.files.length && new Set(input.files.map(f => f.path)).size === input.files.length, "native file capacity");
  const manifest = correctionRestoreManifest(b); let total = 0;
  for (const [i, f] of input.files.entries()) {
    const declared = p.files[i], actual = manifest.files[i];
    check(fields(f, ["path", "before", "after"]) && applicationPathSafe(f.path) &&
      fields(declared, ["path", "candidateSha256", "originalSha256", "candidateBytes", "originalBytes"]) &&
      declared.path === f.path && declared.candidateSha256 === (actual.before?.sha256 ?? null) &&
      declared.originalSha256 === (actual.after?.sha256 ?? null) && declared.candidateBytes === (actual.before?.bytes ?? null) &&
      declared.originalBytes === (actual.after?.bytes ?? null) && declared.candidateSha256 !== declared.originalSha256, "native raw declaration differs");
    total += (actual.before?.bytes ?? 0) + (actual.after?.bytes ?? 0);
  }
  check(total <= 20_000_000 && JSON.stringify(input).length <= 48_000_000, "native packet capacity");
  assertTaskApplicationCapacity(p.target, input.files.map(f => f.path));
  check(fields(snap, ["schema", "requestId", "runId", "configSha256", "bindingHash", "result", "target", "gitPins", "files"]) &&
    snap.schema === "negi-model-correction-before/1" && snap.requestId === scope.requestId && snap.runId === scope.runId &&
    snap.configSha256 === scope.configSha256 && snap.bindingHash === scope.bindingHash && same(snap.gitPins, input.gitPins) &&
    snap.target.repository === p.target.repository && snap.target.identitySha256 === p.target.identitySha256 &&
    snap.target.head === p.target.head && snap.target.ref === p.target.ref, "original snapshot scope differs");
  check(Array.isArray(snap.files) && snap.files.length <= 10_000 && new Set(snap.files.map(f => f.path)).size === snap.files.length &&
    snap.files.every(f => fields(f, ["path", "blobRef", "bytes"]) && applicationPathSafe(f.path) &&
      (f.blobRef === null ? f.bytes === null : typeof f.blobRef === "string" && /#sha256=[a-f0-9]{64}$/.test(f.blobRef) &&
        Number.isSafeInteger(f.bytes) && f.bytes! >= 0 && f.bytes! <= 10_000_000)), "original raw snapshot declarations differ");
  parseVersionedGitResult(snap.result); parseVersionedGitResult(b.candidateResult);
  check(canonicalTaskBindingHash(snap.result) === p.originalResultSha256 && canonicalTaskBindingHash(b.candidateResult) === p.candidateResultSha256,
    "original or candidate Git result differs");
  for (const f of manifest.files) {
    const original = snap.files.find(s => s.path === f.path);
    check((original?.blobRef?.slice(-64) ?? null) === (f.after?.sha256 ?? null) && (original?.bytes ?? null) === (f.after?.bytes ?? null),
      "restore bytes differ from original snapshot");
  }
  return b;
}
export async function readCorrectionRestoreObjects(root: string, ref: string, manifest: NativeApplicationManifest,
  operationId: string, phase: "before" | "applied" | "rolled_back") {
  assertApplicationObjectRef(root, ref, phase);
  const state = json(await readApplicationArtifact(root, ref, TASK_APPLICATION_OBJECT_STATE_LIMIT));
  validateApplicationObjectState(manifest, operationId, phase, state);
  return state as TaskApplicationObjectState;
}
/** The authenticated admission path publishes this decision before invoking
 * the writer. The writer can only verify it, never self-issue a human action. */
export async function requireCorrectionRestoreConfirmation(proofs: HumanReviewProofStore, scope: CorrectionRestoreScope,
  previewSha256: string, confirmationRef: string) {
  const match = /^user:http-task-correction-restore:([a-f0-9-]{36})$/.exec(confirmationRef);
  check(match && sha(previewSha256), "confirmation authority differs");
  const confirmation = await proofs.read(match[1]);
  check(confirmation?.action === "operation" && confirmation.runId === scope.runId && confirmation.caseId === scope.requestId &&
    confirmation.artifactSha256 === previewSha256 && confirmation.verificationRef === null &&
    same(confirmation.data, { kind: "task-correction-restore", requestId: scope.requestId, operationId: scope.operationId,
      configSha256: scope.configSha256, bindingHash: scope.bindingHash, previewSha256 }), "human restore confirmation differs");
  return confirmation;
}

/** Signed result, native object journal, equality report and actual drained
 * child exit are all required. No live checkout equality is inferred here. */
export async function readCorrectionRestoreOperation(proofs: HumanReviewProofStore, scope: CorrectionRestoreScope): Promise<CorrectionRestoreOperation> {
  check(isReviewRequestId(scope.requestId) && isReviewRequestId(scope.operationId), "operation identity");
  const held: CorrectionRestoreOperation = { status: "held", outcome: null, resultRef: null, releasedRef: null, bundle: null };
  const intent = await proofs.readTaskCorrectionRestoreReceiptById(correctionRestorePhaseId(scope.operationId, "intent"));
  if (!intent) return held;
  matches(intent.receipt, scope, "intent");
  const child = await proofs.correctionRestoreTransport(scope.runId, scope.operationId);
  const root = join(child.root, "target-applications", scope.runId, scope.operationId);
  const nativeIntent = await child.readTaskApplicationReceiptById(applicationPhaseId(scope.operationId, "intent"));
  check(nativeIntent?.evidenceRef === intent.receipt.data.nativeIntentRef && nativeIntent.receipt.action === "intent" &&
    nativeIntent.receipt.runId === scope.runId && nativeIntent.receipt.configSha256 === scope.configSha256 &&
    nativeIntent.receipt.bindingHash === scope.bindingHash && nativeIntent.receipt.operationId === scope.operationId &&
    nativeIntent.receipt.data.manifestRef === intent.receipt.data.planRef && nativeIntent.receipt.data.confirmationRef === intent.receipt.data.confirmationRef &&
    nativeIntent.receipt.data.nativeReadyRef === intent.receipt.data.nativeReadyRef, "native intent differs");
  const bundle = validateCorrectionRestoreBundle(await readBundleArtifact(root, nativeIntent.receipt.data.bundleRef), scope, root);
  check(same(json(await exactArtifact(root, "plan.json", intent.receipt.data.planRef, 2_000_000)), bundle.plan) &&
    nativeIntent.receipt.data.previewSha256 === bundle.previewSha256, "signed plan differs");
  await requireCorrectionRestoreConfirmation(proofs, scope, bundle.previewSha256, intent.receipt.data.confirmationRef);
  const ready = await child.readTaskApplicationReceiptById(applicationPhaseId(scope.operationId, "native-ready"));
  check(ready?.evidenceRef === intent.receipt.data.nativeReadyRef, "signed ready reference differs");
  const checkpoint = json(await exactArtifact(root, "native-ready.json", ready.receipt.data.checkpointRef, 2_000_000));
  const originalObjectStateRef = JSON.parse(checkpoint.readyFrame).objectStateRef;
  const cp = await readNativeReadyCheckpoint(child, { kind: "application", root, ...scope }, ready.evidenceRef,
    applicationPhaseId(scope.operationId, "native-ready"), bundle.input, originalObjectStateRef);
  const result = await proofs.readTaskCorrectionRestoreReceiptById(correctionRestorePhaseId(scope.operationId, "result"));
  if (!result) return { ...held, bundle };
  matches(result.receipt, scope, "result"); check(result.receipt.data.intentRef === intent.evidenceRef, "result intent differs");
  const nativeResult = await child.readTaskApplicationReceiptById(applicationPhaseId(scope.operationId, "result"));
  check(nativeResult?.evidenceRef === result.receipt.data.nativeResultRef && nativeResult.receipt.action === "result" &&
    nativeResult.receipt.runId === scope.runId && nativeResult.receipt.configSha256 === scope.configSha256 &&
    nativeResult.receipt.bindingHash === scope.bindingHash && nativeResult.receipt.operationId === scope.operationId &&
    nativeResult.receipt.data.intentRef === nativeIntent.evidenceRef && nativeResult.receipt.data.postimageRef === result.receipt.data.postimageRef &&
    nativeResult.receipt.data.outcome === (result.receipt.data.outcome === "restored" ? "applied" : "rolled_back"), "native terminal differs");
  const outcome = nativeResult.receipt.data.outcome as "applied" | "rolled_back", manifest = correctionRestoreManifest(bundle);
  const journal = await exactArtifact(root, "application.journal.jsonl", nativeResult.receipt.data.journalRef, 1_000_000);
  const postimage = json(await exactArtifact(root, "postimage.json", result.receipt.data.postimageRef, 2_000_000));
  validateNativeApplicationArtifacts(manifest, scope.operationId, outcome, journal, postimage,
    { checkpoint: cp, nativeReadyRef: intent.receipt.data.nativeReadyRef, intentRef: nativeIntent.evidenceRef });
  const before = await readCorrectionRestoreObjects(root, postimage.originalObjectStateRef, manifest, scope.operationId, "before");
  check(postimage.originalObjectStateRef === JSON.parse(cp.readyFrame).objectStateRef, "ready object differs");
  const terminal = await readCorrectionRestoreObjects(root, postimage.objectStateRef, manifest, scope.operationId, outcome);
  validateApplicationObjectPair(manifest, scope.operationId, before, terminal, postimage, journal);
  const equality = json(await exactArtifact(root, "restore-equality.json", nativeResult.receipt.data.verificationRef, 2_000_000));
  check(same(equality, { schema: "negi-task-correction-restore-equality/1", operationId: scope.operationId, previewSha256: bundle.previewSha256,
    outcome: result.receipt.data.outcome, gitResultSha256: outcome === "applied" ? bundle.plan.originalResultSha256 : bundle.plan.candidateResultSha256,
    gitPinsSha256: bundle.plan.gitPinsSha256, originalRawSha256: outcome === "applied" ? canonicalTaskBindingHash(bundle.snapshot.files) : null }),
    "full raw/Git equality report differs");
  const released = await proofs.readTaskCorrectionRestoreReceiptById(correctionRestorePhaseId(scope.operationId, "released"));
  if (!released) return { ...held, outcome: result.receipt.data.outcome as CorrectionRestoreOperation["outcome"], resultRef: result.evidenceRef, bundle };
  matches(released.receipt, scope, "released"); check(released.receipt.data.resultRef === result.evidenceRef, "release result differs");
  const finished = await requireApplicationNativeCompletion(child, { kind: "application", root, ...scope, resultRef: nativeResult.evidenceRef },
    applicationNativeCompletionExpectation(bundle.input, { outcome, journalRef: nativeResult.receipt.data.journalRef, objectStateRef: postimage.objectStateRef },
      undefined, cp.sources, cp.nativeSchema), applicationPhaseId(scope.operationId, "native-finish"), released.receipt.data.nativeFinishRef);
  assertCompletionReadyLink(cp, finished.completion);
  return { status: "released", outcome: result.receipt.data.outcome as CorrectionRestoreOperation["outcome"],
    resultRef: result.evidenceRef, releasedRef: released.evidenceRef, bundle };
}

/** Called on append and replay with the original saved scheduler prefix.
 * Historical authority is entirely receipt based; no scheduler recursion. */
export function correctionRestoreSchedulerVerifier(proofs: HumanReviewProofStore): VersionedSchedulerCorrectionRestoreVerifier {
  return async ({ event, work }) => {
    if (event.action.type !== "settle" && event.action.type !== "reconcile") return false;
    try {
      const operationId = work.id.slice("correction-restore-".length);
      const intent = await proofs.readTaskCorrectionRestoreReceiptById(correctionRestorePhaseId(operationId, "intent"));
      if (!intent || !work.parentId) return false;
      const scope = { runId: work.parentId, configSha256: work.configSha256, bindingHash: work.bindingHash,
        requestId: intent.receipt.requestId, operationId };
      const result = await readCorrectionRestoreOperation(proofs, scope);
      return result.status === "released" && result.releasedRef === event.action.evidenceRef &&
        result.bundle?.input.repository === work.checkout && event.action.actualCostUsd === null &&
        event.action.outcome === (result.outcome === "restored" ? "verified" : "failed");
    } catch { return false; }
  };
}
