// Private native writer. Its caller owns binding replay and the Review result
// source gate. No route/provider can supply paths, bytes or native commands.
import { createHash } from "node:crypto";
import { lstat, realpath } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { captureCorrectionRestorePreview } from "./versionedTaskCorrectionRestore.ts";
import { captureVersionedTaskRevisionSource, type VersionedTaskRevisionSourceOptions } from "./versionedTaskRevisionSource.ts";
import { readCorrectionBeforeBlob } from "./versionedTaskCorrectionSnapshot.ts";
import { captureVersionedGitResult, readVersionedReviewFile } from "./versionedTaskReview.ts";
import { canonicalTaskBindingHash, canonicalTaskBindingJson } from "./taskModelBinding.ts";
import { captureTaskCorrectionTarget, taskApplicationGitPins } from "./versionedTaskApplication.ts";
import { applicationPhaseId, applicationPinnedFile, applicationRootsSeparate, reserveApplication,
  readApplicationArtifact, validateNativeApplicationArtifacts } from "./taskApplicationStore.ts";
import { withTaskApplicationNativeCheckpoint } from "./taskApplicationNative.ts";
import { saveNativeReadyCheckpoint, assertCompletionReadyLink } from "./taskApplicationCheckpoint.ts";
import { applicationNativeCompletionExpectation } from "./taskApplicationCompletionEvidence.ts";
import { persistApplicationNativeCompletion } from "./taskApplicationReleaseRecovery.ts";
import { validateApplicationObjectPair } from "./taskApplicationObjectEvidence.ts";
import { correctionRestorePhaseId } from "./taskCorrectionRestoreReceipt.ts";
import { versionedTaskCorrectionRestoreWork, versionedTaskScheduledWork, versionedTaskSchedulerEvent } from "./scheduler.ts";
import { correctionRestoreManifest, pinCorrectionRestoreArtifact, readCorrectionRestoreObjects, readCorrectionRestoreOperation,
  validateCorrectionRestoreBundle, requireCorrectionRestoreConfirmation, type CorrectionRestoreBundle, type CorrectionRestoreOperation } from "./taskCorrectionRestoreStore.ts";

const same = (a: unknown, b: unknown) => canonicalTaskBindingJson(a) === canonicalTaskBindingJson(b);
const hash = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const normalized = (p: string) => process.platform === "win32" ? resolve(p).toLowerCase() : resolve(p);
function check(v: unknown, why: string): asserts v { if (!v) throw Error("Correction restore execution: " + why); }
async function file(path: string): Promise<Buffer | null> {
  try { return await readVersionedReviewFile(path, 10_000_000); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; return null; }
}
async function postimage(bundle: CorrectionRestoreBundle, side: "before" | "after", originalObjectStateRef: string, objectStateRef: string) {
  const files = [];
  for (const f of bundle.input.files) {
    const path = join(bundle.input.repository, f.path), expected = f[side], bytes = await file(path);
    check(bytes === null ? expected === null : expected !== null && bytes.equals(Buffer.from(expected, "base64")), "postimage raw bytes differ");
    let info = null;
    if (bytes !== null) {
      const stat = await lstat(path, { bigint: true });
      check(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1n && normalized(await realpath(path)) === normalized(path), "postimage file unsafe");
      info = { dev: String(stat.dev), ino: String(stat.ino), sha256: hash(bytes), bytes: bytes.length };
    }
    const parents = []; let parent = dirname(path);
    for (;;) {
      try {
        const stat = await lstat(parent, { bigint: true });
        check(stat.isDirectory() && !stat.isSymbolicLink() && normalized(await realpath(parent)) === normalized(parent), "postimage parent unsafe");
        parents.push({ path: parent, dev: String(stat.dev), ino: String(stat.ino) });
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
      if (normalized(parent) === normalized(bundle.input.repository)) break;
      const next = dirname(parent); check(next !== parent, "postimage outside target"); parent = next;
    }
    files.push({ path: f.path, info, parents });
  }
  return { schema: "negi-task-application-postimage/2", operationId: bundle.operationId, side, target: bundle.plan.target,
    files, originalObjectStateRef, objectStateRef };
}
async function assertRawEquality(options: VersionedTaskRevisionSourceOptions, bundle: CorrectionRestoreBundle, side: "before" | "after") {
  const ctx = { config: options.runner.config, configSha256: options.runner.configSha256, title: options.title, contract: options.runner.contract };
  const paths = [...new Set([...bundle.snapshot.files.map(f => f.path), ...bundle.input.files.map(f => f.path)])];
  for (const path of paths) {
    const changed = bundle.input.files.find(f => f.path === path), original = bundle.snapshot.files.find(f => f.path === path);
    const encoded = changed?.[side];
    const expected = encoded !== undefined ? encoded === null ? null : Buffer.from(encoded, "base64") :
      original ? await readCorrectionBeforeBlob(ctx, bundle.plan.requestId, original) : null;
    const actual = await file(join(bundle.input.repository, path));
    check(actual === null ? expected === null : expected !== null && actual.equals(expected), "full raw snapshot differs");
  }
}

/** The live path claims the shared checkout writer, signs the exact ready and
 * intent, restores raw bytes and proves full Git/raw equality. Existing IDs
 * default to receipt observation. Explicit resume may claim a queued operation
 * only before native authority exists; uncertain native work is never replayed.
 * Public admission and dead-host recovery are deliberately separate callers. */
export async function executeTaskCorrectionRestore(options: VersionedTaskRevisionSourceOptions,
  requestId: string, operationId: string, previewSha256: string, confirmationRef: string, resumeQueued = false): Promise<CorrectionRestoreOperation> {
  check(process.platform === "win32", "native restoration requires Windows");
  const { runner } = options, { config, configSha256, proofs, scheduler } = runner;
  const scope = { runId: config.runId, configSha256, bindingHash: config.binding.hash, requestId, operationId };
  check(typeof resumeQueued === "boolean", "queued admission invalid");
  await requireCorrectionRestoreConfirmation(proofs, scope, previewSha256, confirmationRef);
  const work = versionedTaskCorrectionRestoreWork(versionedTaskScheduledWork(config, configSha256), operationId);
  const schedule = (await scheduler.read()).state;
  const prior = schedule?.entries.find(e => e.work.id === work.id);
  if (prior) {
    check(same(prior.work, work), "saved restore work differs");
    const saved = await readCorrectionRestoreOperation(proofs, scope);
    check(saved.bundle === null || saved.bundle.previewSha256 === previewSha256, "operation owns a different preview");
    const originalIntent = await proofs.readTaskCorrectionRestoreReceiptById(correctionRestorePhaseId(operationId, "intent"));
    check(!originalIntent || originalIntent.receipt.data.confirmationRef === confirmationRef, "operation owns a different confirmation");
    if (saved.status === "released" && ["running", "needs_reconciliation"].includes(prior.status)) {
      await scheduler.append(versionedTaskSchedulerEvent(work, work.id + ":release", new Date().toISOString(), {
        type: prior.status === "running" ? "settle" : "reconcile", workId: work.id,
        outcome: saved.outcome === "restored" ? "verified" : "failed", evidenceRef: saved.releasedRef!, actualCostUsd: null }));
    }
    if (!resumeQueued || prior.status !== "queued" || prior.claimKey !== null) return saved;
    check(!originalIntent && saved.bundle === null, "queued restore already has native authority");
    try {
      await lstat(join(proofs.root, "correction-restore-transports", config.runId, operationId));
      throw Error("Correction restore execution: queued native transport must be reconciled");
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
  check(!schedule?.entries.some(e => e.work.id !== work.id && "purpose" in e.work && e.work.purpose === "correction_restore" &&
    e.work.parentId === config.runId && ["queued", "running", "needs_reconciliation"].includes(e.status)), "earlier restore operation is unresolved");
  const capture = await captureCorrectionRestorePreview(options, requestId);
  check(capture.previewSha256 === previewSha256, "confirmed preview changed");
  if (!prior) await scheduler.append(versionedTaskSchedulerEvent(work, work.id + ":submit", new Date().toISOString(), { type: "submit", work }));
  if (!await scheduler.tryClaim(work.id, work.id + ":claim"))
    return { status: "held", outcome: null, resultRef: null, releasedRef: null, bundle: null };
  try {
    await proofs.withTaskAuthority(async () => {
      const child = await proofs.correctionRestoreTransport(config.runId, operationId, true);
      await child.withTaskAuthority(async () => {
        const reserved = await reserveApplication(child, config.runId, operationId);
        check(reserved.created && applicationRootsSeparate(reserved.root, config.checkout), "restore state already reserved or inside checkout");
        const input = { operationId, repository: capture.plan.target.repository, gitDirectory: capture.plan.target.gitDirectory,
          commonDirectory: capture.plan.target.commonDirectory, stateRoot: reserved.root, gitPins: capture.gitPins, files: capture.files };
        const bundle: CorrectionRestoreBundle = { schema: "negi-task-correction-restore-bundle/1", operationId, previewSha256,
          plan: capture.plan, input, snapshot: capture.snapshot, candidateResult: capture.candidate.result };
        validateCorrectionRestoreBundle(bundle, scope, reserved.root);
        const bundleRef = await pinCorrectionRestoreArtifact(reserved.root, "bundle.json", Buffer.from(JSON.stringify(bundle) + "\n"));
        const planRef = await pinCorrectionRestoreArtifact(reserved.root, "plan.json", Buffer.from(JSON.stringify(bundle.plan) + "\n"));
        await withTaskApplicationNativeCheckpoint(input, async control => {
          const nativeScope = { kind: "application" as const, root: reserved.root, ...scope };
          const ready = await child.withTaskExecutionPublication(() => saveNativeReadyCheckpoint(child, nativeScope, control.checkpoint,
            applicationPhaseId(operationId, "native-ready"), input, control.originalObjectStateRef));
          const fresh = await captureCorrectionRestorePreview(options, requestId);
          check(fresh.previewSha256 === previewSha256 && same(fresh.plan, capture.plan) && same(fresh.files, capture.files), "restore changed under native guard");
          control.assertHeld();
          await requireCorrectionRestoreConfirmation(proofs, scope, previewSha256, confirmationRef);
          const nativeIntent = await child.withTaskExecutionPublication(() => child.createTaskApplicationReceipt({ runId: config.runId, configSha256, bindingHash: config.binding.hash,
            operationId, action: "intent", data: { manifestRef: planRef, bundleRef, confirmationRef, previewSha256, nativeReadyRef: ready.evidenceRef } },
            applicationPhaseId(operationId, "intent")));
          const intent = await proofs.withTaskExecutionPublication(() => proofs.createTaskCorrectionRestoreReceipt({ ...scope, action: "intent",
            data: { planRef, confirmationRef, nativeReadyRef: ready.evidenceRef, nativeIntentRef: nativeIntent.evidenceRef } },
            correctionRestorePhaseId(operationId, "intent")));
          await readCorrectionRestoreOperation(proofs, scope);
          await control.bindIntent(ready.evidenceRef, nativeIntent.evidenceRef); control.assertHeld();
          const result = await control.apply();
          check(result.outcome === "applied" || result.outcome === "rolled_back", "native result unconfirmed");
          check(result.objectStateRef, "native terminal object missing");
          const side = result.outcome === "applied" ? "after" : "before", outcome = result.outcome === "applied" ? "restored" : "candidate-retained";
          const gitResult = await captureVersionedGitResult(config.checkout);
          check(canonicalTaskBindingHash(gitResult) === (side === "after" ? bundle.plan.originalResultSha256 : bundle.plan.candidateResultSha256),
            "full Git result differs");
          await assertRawEquality(options, bundle, side);
          const target = await captureTaskCorrectionTarget(config.checkout, gitResult);
          check(target.identitySha256 === bundle.plan.target.identitySha256 && target.head === bundle.plan.target.head &&
            target.ref === bundle.plan.target.ref && same(await taskApplicationGitPins(target), bundle.input.gitPins), "target or Git pins changed");
          const source = await captureVersionedTaskRevisionSource(options, side === "before");
          check(same(source.source, bundle.plan.source), "Task, Review or feedback changed during restore");
          const image = await postimage(bundle, side, control.originalObjectStateRef, result.objectStateRef);
          const journal = await readApplicationArtifact(reserved.root, result.journalRef, 1_000_000), manifest = correctionRestoreManifest(bundle);
          validateNativeApplicationArtifacts(manifest, operationId, result.outcome, journal, image,
            { checkpoint: control.checkpoint, nativeReadyRef: ready.evidenceRef, intentRef: nativeIntent.evidenceRef });
          validateApplicationObjectPair(manifest, operationId,
            await readCorrectionRestoreObjects(reserved.root, control.originalObjectStateRef, manifest, operationId, "before"),
            await readCorrectionRestoreObjects(reserved.root, result.objectStateRef, manifest, operationId, result.outcome), image, journal);
          const verificationRef = await applicationPinnedFile(reserved.root, "restore-equality.json", Buffer.from(JSON.stringify({
            schema: "negi-task-correction-restore-equality/1", operationId, previewSha256, outcome,
            gitResultSha256: canonicalTaskBindingHash(gitResult), gitPinsSha256: bundle.plan.gitPinsSha256,
            originalRawSha256: side === "after" ? canonicalTaskBindingHash(bundle.snapshot.files) : null }) + "\n"));
          const postimageRef = await applicationPinnedFile(reserved.root, "postimage.json", Buffer.from(JSON.stringify(image) + "\n"));
          control.assertHeld();
          const signedNative = await child.withTaskExecutionPublication(() => child.createTaskApplicationReceipt({ runId: config.runId, configSha256, bindingHash: config.binding.hash,
            operationId, action: "result", data: { intentRef: nativeIntent.evidenceRef, journalRef: result.journalRef,
              verificationRef, postimageRef, outcome: result.outcome } }, applicationPhaseId(operationId, "result")));
          const signed = await proofs.withTaskExecutionPublication(() => proofs.createTaskCorrectionRestoreReceipt({ ...scope, action: "result",
            data: { intentRef: intent.evidenceRef, nativeResultRef: signedNative.evidenceRef, postimageRef, outcome } }, correctionRestorePhaseId(operationId, "result")));
          await readCorrectionRestoreOperation(proofs, scope);
          let finishRef: string | null = null;
          await control.finish(async completion => {
            assertCompletionReadyLink(control.checkpoint, completion);
            finishRef = (await child.withTaskExecutionPublication(() => persistApplicationNativeCompletion(child, { ...nativeScope, resultRef: signedNative.evidenceRef }, completion,
              applicationNativeCompletionExpectation(input, result, undefined, control.checkpoint.sources, control.checkpoint.nativeSchema)))).evidenceRef;
          });
          check(finishRef, "confirmed native finish unavailable");
          await proofs.withTaskExecutionPublication(() => proofs.createTaskCorrectionRestoreReceipt({ ...scope, action: "released",
            data: { resultRef: signed.evidenceRef, nativeFinishRef: finishRef! } }, correctionRestorePhaseId(operationId, "released")));
        });
      });
    });
    const completed = await readCorrectionRestoreOperation(proofs, scope); check(completed.status === "released", "signed release missing");
    await scheduler.append(versionedTaskSchedulerEvent(work, work.id + ":release", new Date().toISOString(), { type: "settle", workId: work.id,
      outcome: completed.outcome === "restored" ? "verified" : "failed", evidenceRef: completed.releasedRef!, actualCostUsd: null }));
    return completed;
  } catch (error) {
    // A missing acknowledgement or postcheck never grants another writer.
    // The native bridge retains its own unresolved protection independently.
    const entry = (await scheduler.read()).state?.entries.find(e => e.work.id === work.id);
    if (entry?.status === "running") await scheduler.append(versionedTaskSchedulerEvent(work, work.id + ":unknown", new Date().toISOString(), {
      type: "unknown", workId: work.id, reason: "Native correction restoration requires receipt reconciliation" }));
    throw error;
  }
}
