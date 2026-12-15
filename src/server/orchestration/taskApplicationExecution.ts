// Private host transaction. Callers must hold the current accepted source and
// acceptance locks throughout this operation. No browser paths or commands.
import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, realpath } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { HumanReviewProofStore } from "./humanReviewProof.ts";
import { captureTaskApplication, taskApplicationGitPins, assertTaskApplicationRestored, assertTaskApplicationManifestCapacity } from "./versionedTaskApplication.ts";
import { captureVersionedGitResult, readVersionedReviewFile, versionedGitReadEnvironment, VERSIONED_GIT_READ_OPTIONS } from "./versionedTaskReview.ts";
import { canonicalTaskBindingJson } from "./taskModelBinding.ts";
import { applicationOperationIds, applicationPhaseId, applicationPinnedFile, applicationRootsSeparate, observeApplication,
  readApplicationArtifact, readApplicationIntent, reserveApplication, saveApplicationIntent, validateApplicationArtifacts } from "./taskApplicationStore.ts";
import { readApplicationObjectState } from "./taskApplicationStore.ts";
import { validateApplicationObjectPair } from "./taskApplicationObjectEvidence.ts";
import { withTaskApplicationNativeCheckpoint, type TaskApplicationNativeCheckpointControl, type TaskApplicationNativeEvidenceControl, type TaskApplicationNativeInput } from "./taskApplicationNative.ts";
import { saveNativeReadyCheckpoint } from "./taskApplicationCheckpoint.ts";
import { applicationNativeCompletionExpectation } from "./taskApplicationCompletionEvidence.ts";
import { persistApplicationNativeCompletion, reconcileTaskApplicationRelease } from "./taskApplicationReleaseRecovery.ts";
import { WindowsProcessTree, prepareWindowsProcessTreeSupervisor, resolveWindowsCommand, readProcessTreeExitEvidence, processTreeExitEvidencePath,
  type ProcessTreeIdentity } from "../master/windowsProcessTree.ts";
import type { VerificationCommand } from "./vaultRunConfig.ts";
import type { TaskApplicationOperationView } from "../../shared/taskApplication.ts";

type Capture = Awaited<ReturnType<typeof captureTaskApplication>>;
type Check = { requirement: string; passed: boolean; outputSha256: string; stderrSha256: string; exitRef: string; identity: ProcessTreeIdentity };
export interface TaskApplicationVerification {
  outcome: "passed" | "failed";
  checks: Check[];
}
interface Options {
  proofs: HumanReviewProofStore;
  operationId: string;
  previewSha256: string;
  configSha256: string;
  checkout: string;
  capture: Capture;
  /** Fresh authenticated source/acceptance and clean target under native pins. */
  recapture: () => Promise<Capture>;
  /** Source only: target now contains the accepted change and is no longer clean. */
  assertSource: () => Promise<void>;
  commands: VerificationCommand[];
}
/** Test dependencies remain in the private host boundary. They are never
 * configuration fields, provider tools or HTTP inputs. */
interface Dependencies {
  native?: <T>(input: TaskApplicationNativeInput, run: (control: TaskApplicationNativeEvidenceControl) => Promise<T>) => Promise<T>;
  verify?: (repository: string, root: string, commands: VerificationCommand[]) => Promise<TaskApplicationVerification>;
}
const hash = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const same = (a: unknown, b: unknown) => canonicalTaskBindingJson(a) === canonicalTaskBindingJson(b);
function check(value: unknown, reason: string): asserts value { if (!value) throw Error("Task application: " + reason); }
const normalized = (path: string) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);

function assertVerificationCommands(fixed: VerificationCommand[]) {
  check(Array.isArray(fixed) && fixed.length <= 30 && Buffer.byteLength(JSON.stringify(fixed)) <= 200_000 && fixed.every(c =>
    typeof c.requirement === "string" && c.requirement.trim().length > 0 && c.requirement.length <= 1000 &&
    typeof c.program === "string" && c.program.trim().length > 0 && c.program.length <= 4096 && !c.program.includes("\0") &&
    Array.isArray(c.args) && c.args.length <= 1000 && c.args.every(a => typeof a === "string" && !a.includes("\0")) &&
    Number.isSafeInteger(c.timeoutMs) && c.timeoutMs > 0 && c.timeoutMs <= 3_600_000), "fixed verification commands invalid");
}

/** Each fixed command and its descendants belong to a native Windows Job.
 * An unconfirmed exit throws; it is never a known check failure or retry. */
async function prepareApplicationVerification(repository: string, root: string, commands: VerificationCommand[]) {
  check(process.platform === "win32", "native verification requires Windows");
  const fixed = structuredClone(commands);
  assertVerificationCommands(fixed);
  const trustedRoot = join(root, "verification-jobs"); await mkdir(trustedRoot);
  const env = versionedGitReadEnvironment();
  // Prepare the supervisor before changing the checkout. Resolve commands
  // against the applied tree, where an approved change may supply one.
  await prepareWindowsProcessTreeSupervisor(trustedRoot, repository);
  return async (): Promise<TaskApplicationVerification> => {
    const checks: Check[] = [];
    for (const command of [...fixed, { requirement: "git diff --check", program: "git",
      args: [...VERSIONED_GIT_READ_OPTIONS, "diff", "--check"], timeoutMs: 30_000 }]) {
      const executable = await resolveWindowsCommand(command.program, repository, env);
      const tree = await WindowsProcessTree.launch({ executable, args: command.args, cwd: repository, env, trustedRoot });
      const stdout: Buffer[] = [], stderr: Buffer[] = []; let length = 0, interrupted = false;
      const stop = () => { interrupted = true; void tree.stop().catch(() => {}); };
      const collect = (chunks: Buffer[]) => (chunk: Buffer | string) => {
        const bytes = Buffer.from(chunk); length += bytes.length;
        if (length > 1_000_000) stop(); else chunks.push(bytes);
      };
      tree.child.stdout.on("data", collect(stdout)); tree.child.stderr.on("data", collect(stderr));
      const timer = setTimeout(stop, command.timeoutMs);
      try {
        const exited = await tree.exited;
        check(exited.receipt && !exited.error, "verification process exit unconfirmed");
        const proof = await readProcessTreeExitEvidence(trustedRoot, tree.identity);
        check(proof && same(proof.receipt, exited.receipt), "durable verification exit unconfirmed");
        checks.push({ requirement: command.requirement, passed: !interrupted && exited.receipt.rootCode === 0,
          outputSha256: hash(Buffer.concat(stdout)), stderrSha256: hash(Buffer.concat(stderr)),
          exitRef: `${processTreeExitEvidencePath(trustedRoot, tree.identity)}#sha256=${proof.sha256}`, identity: tree.identity });
      } finally { clearTimeout(timer); }
    }
    return { outcome: checks.every(c => c.passed) ? "passed" : "failed", checks };
  };
}

/** Snapshot owned identities while the native handles still exclude edits.
 * A later explicit undo must revalidate these identities as well as bytes. */
async function postimage(capture: Capture, operationId: string, side: "before" | "after") {
  const files = [];
  for (const file of capture.captured) {
    const path = join(capture.manifest.target.repository, file.path), expected = file[side];
    let info: { dev: string; ino: string; sha256: string; bytes: number } | null = null;
    try {
      const stat = await lstat(path, { bigint: true });
      check(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1n && normalized(await realpath(path)) === normalized(path), "postimage file unsafe");
      const bytes = await readVersionedReviewFile(path, 10_000_000);
      check(expected !== null && bytes.equals(expected), "postimage bytes differ");
      info = { dev: String(stat.dev), ino: String(stat.ino), sha256: hash(bytes), bytes: bytes.length };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT" || expected !== null) throw error;
    }
    const parents = []; let parent = dirname(path);
    for (;;) {
      try {
        const stat = await lstat(parent, { bigint: true });
        check(stat.isDirectory() && !stat.isSymbolicLink() && normalized(await realpath(parent)) === normalized(parent), "postimage parent unsafe");
        parents.push({ path: parent, dev: String(stat.dev), ino: String(stat.ino) });
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
      if (normalized(parent) === normalized(capture.manifest.target.repository)) break;
      const next = dirname(parent); check(next !== parent, "postimage parent outside target"); parent = next;
    }
    files.push({ path: file.path, info, parents });
  }
  return { schema: "negi-task-application-postimage/1", operationId, side, target: capture.manifest.target, files };
}

export async function executeTaskApplication(raw: Options, dependencies: Dependencies = {}): Promise<TaskApplicationOperationView> {
  const options = { ...raw, capture: structuredClone(raw.capture), commands: structuredClone(raw.commands) };
  // structuredClone turns Buffers into Uint8Array; retain private exact buffers.
  options.capture.captured = raw.capture.captured.map(f => ({ path: f.path, before: f.before === null ? null : Buffer.from(f.before), after: f.after === null ? null : Buffer.from(f.after) }));
  const { manifest } = options.capture, { runId } = manifest;
  // Reserve the actual serialized references, including path escaping, before
  // any mutation. The rolled-back leaf is the longest terminal leaf.
  const objectRoot = join(options.proofs.root, "target-applications", runId, options.operationId);
  const snapshotReferences = { originalObjectStateRef: join(objectRoot, "object-before.json") + "#sha256=" + "a".repeat(64),
    objectStateRef: join(objectRoot, "object-rolled-back.json") + "#sha256=" + "a".repeat(64) };
  assertTaskApplicationManifestCapacity(manifest, Buffer.byteLength(JSON.stringify(snapshotReferences)) + 100);
  assertVerificationCommands(options.commands);
  check(options.configSha256 === manifest.configSha256 && options.previewSha256 === options.capture.previewSha256 &&
    options.previewSha256 === hash(canonicalTaskBindingJson(manifest)), "confirmed application preview differs");
  const existingIntent = await options.proofs.readTaskApplicationReceiptById(applicationPhaseId(options.operationId, "intent"));
  if (existingIntent) {
    check(existingIntent.receipt.action === "intent" && existingIntent.receipt.runId === runId &&
      existingIntent.receipt.configSha256 === options.configSha256 && existingIntent.receipt.bindingHash === manifest.bindingHash &&
      existingIntent.receipt.data.previewSha256 === options.previewSha256, "operation already owns a different application");
    return reconcileTaskApplicationRelease(options.proofs, runId, options.operationId);
  }
  // A repeated operation ID observes its original evidence, even if the request
  // acknowledgement was lost. It never starts a new native session.
  const operations = await applicationOperationIds(options.proofs, runId);
  if (operations.includes(options.operationId)) return reconcileTaskApplicationRelease(options.proofs, runId, options.operationId);
  for (const id of operations) check((await reconcileTaskApplicationRelease(options.proofs, runId, id)).status !== "held", "earlier application is unresolved");
  const reserved = await reserveApplication(options.proofs, runId, options.operationId);
  if (!reserved.created) return reconcileTaskApplicationRelease(options.proofs, runId, options.operationId);
  check(applicationRootsSeparate(reserved.root, manifest.target.repository) && applicationRootsSeparate(reserved.root, options.checkout), "backups must be outside both checkouts");
  const overrideVerify = dependencies.verify;
  const verify = overrideVerify ? () => overrideVerify(manifest.target.repository, reserved.root, options.commands) :
    await prepareApplicationVerification(manifest.target.repository, reserved.root, options.commands);
  const gitPins = await taskApplicationGitPins(manifest.target);
  const native = dependencies.native ?? withTaskApplicationNativeCheckpoint;
  const nativeInput = { operationId: options.operationId, repository: manifest.target.repository, gitDirectory: manifest.target.gitDirectory,
    commonDirectory: manifest.target.commonDirectory, stateRoot: reserved.root, gitPins,
    files: options.capture.captured.map(f => ({ path: f.path, before: f.before?.toString("base64") ?? null, after: f.after?.toString("base64") ?? null })) };
  await native(nativeInput, async control => {
    const checkpointControl="checkpoint" in control ? control as TaskApplicationNativeCheckpointControl : null;
    check(dependencies.native || checkpointControl,"native checkpoint capability missing");
    const checkpoint=checkpointControl?.checkpoint;
    const ready=checkpoint ? await saveNativeReadyCheckpoint(options.proofs,{kind:"application",root:reserved.root,runId,operationId:options.operationId,
      configSha256:manifest.configSha256,bindingHash:manifest.bindingHash},checkpoint,applicationPhaseId(options.operationId,"native-ready"),nativeInput,control.originalObjectStateRef) : null;
    control.assertHeld();
    const fresh = await options.recapture();
    check(fresh.previewSha256 === options.previewSha256 && same(fresh.manifest, manifest) &&
      same(await taskApplicationGitPins(manifest.target), gitPins), "application changed under native guard");
    const confirmationId = randomUUID();
    await options.proofs.createCommitted({ id: confirmationId, action: "task-apply", caseId: manifest.reviewId, runId,
      artifactSha256: manifest.artifactSha256, verificationRef: null, data: { operationId: options.operationId, configSha256: manifest.configSha256,
        previewSha256: options.previewSha256, acceptanceRef: manifest.acceptanceRef, repository: manifest.target.repository,
        head: manifest.target.head, ref: manifest.target.ref ?? "detached" } });
    const originalObjectState = await readApplicationObjectState(reserved.root, control.originalObjectStateRef, manifest, options.operationId, "before");
    const intent = await saveApplicationIntent(options.proofs, reserved.root, options.operationId, options.capture, gitPins, confirmationId, control.originalObjectStateRef,ready?.evidenceRef);
    if(checkpointControl && ready) {
      const linked=await readApplicationIntent(options.proofs,runId,options.operationId);
      check(linked?.evidenceRef===intent.evidenceRef && linked.checkpoint,"linked checkpoint intent unavailable");
      await checkpointControl.bindIntent(ready.evidenceRef,intent.evidenceRef);
    }
    await options.assertSource(); control.assertHeld();
    let result = await control.apply();
    check(result.outcome !== "held", "native application outcome unconfirmed");
    let verification: TaskApplicationVerification | { outcome: "not_run"; checks: [] } = { outcome: "not_run", checks: [] };
    if (result.outcome === "applied") {
      // Any source/identity/postcheck uncertainty holds the native guard. Only a
      // completed fixed check with a signed native Job exit may request restore.
      await options.assertSource();
      await postimage(options.capture, options.operationId, "after");
      check(same(await taskApplicationGitPins(manifest.target), gitPins), "Git metadata changed after application");
      const accepted = await captureVersionedGitResult(options.checkout), applied = await captureVersionedGitResult(manifest.target.repository);
      check(same(accepted, applied), "applied result differs from accepted source or scope");
      verification = await verify();
      check(verification.outcome === "passed" || verification.outcome === "failed", "verification outcome unconfirmed");
      await options.assertSource(); control.assertHeld();
      check(same(await taskApplicationGitPins(manifest.target), gitPins), "Git metadata changed during verification");
      if (verification.outcome === "failed") {
        result = await control.rollback(); check(result.outcome === "rolled_back", "restore outcome unconfirmed");
      } else check(same(await captureVersionedGitResult(manifest.target.repository), accepted), "verification changed the applied result");
    }
    if (result.outcome === "rolled_back") await assertTaskApplicationRestored(manifest.target);
    const journal = await readApplicationArtifact(reserved.root, result.journalRef, 1_000_000);
    const snapshot = { ...await postimage(options.capture, options.operationId, result.outcome === "applied" ? "after" : "before"),
      schema: "negi-task-application-postimage/2", originalObjectStateRef: control.originalObjectStateRef, objectStateRef: result.objectStateRef };
    check(same(await taskApplicationGitPins(manifest.target), gitPins), "Git metadata changed before publication");
    const verificationArtifact = { schema: "negi-task-application-verification/1", operationId: options.operationId, ...verification };
    validateApplicationArtifacts(manifest, options.operationId, result.outcome, journal, snapshot, verificationArtifact,checkpoint && ready ?
      {checkpoint,nativeReadyRef:ready.evidenceRef,intentRef:intent.evidenceRef}:undefined);
    check(result.objectStateRef !== null, "native object evidence unavailable");
    const terminalObjectState = await readApplicationObjectState(reserved.root, result.objectStateRef, manifest, options.operationId, result.outcome);
    validateApplicationObjectPair(manifest, options.operationId, originalObjectState, terminalObjectState, snapshot, journal);
    const verificationRef = await applicationPinnedFile(reserved.root, "verification.json", Buffer.from(JSON.stringify(verificationArtifact) + "\n"));
    const postimageRef = await applicationPinnedFile(reserved.root, "postimage.json", Buffer.from(JSON.stringify(snapshot) + "\n"));
    control.assertHeld();
    const signed = await options.proofs.createTaskApplicationReceipt({ runId, configSha256: manifest.configSha256, bindingHash: manifest.bindingHash,
      operationId: options.operationId, action: "result", data: { intentRef: intent.evidenceRef, journalRef: result.journalRef,
        verificationRef, postimageRef, outcome: result.outcome } }, applicationPhaseId(options.operationId, "result"));
    // Native finish must not append/change the already signed journal.
    let nativeFinishRef: string | null = null;
    await control.finish(async completion => {
      const finished = await persistApplicationNativeCompletion(options.proofs, { kind: "application", root: reserved.root, runId,
        operationId: options.operationId, configSha256: manifest.configSha256, bindingHash: manifest.bindingHash, resultRef: signed.evidenceRef },
        completion, applicationNativeCompletionExpectation(nativeInput, result,undefined,checkpoint?.sources,checkpoint?.nativeSchema));
      nativeFinishRef = finished.evidenceRef;
    });
    check(nativeFinishRef, "native finish publication unconfirmed");
    await readApplicationArtifact(reserved.root, result.journalRef, 1_000_000);
    await options.proofs.createTaskApplicationReceipt({ runId, configSha256: manifest.configSha256, bindingHash: manifest.bindingHash,
      operationId: options.operationId, action: "released", data: { resultRef: signed.evidenceRef, nativeFinishRef } }, applicationPhaseId(options.operationId, "released"));
  });
  return observeApplication(options.proofs, runId, options.operationId);
}
