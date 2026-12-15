import {liveTaskApplicationReadIO,type TaskApplicationReadIO,type TaskApplicationReadProofs} from "./taskApplicationReadIO.ts";
// Host-owned backup and intent, outside provider outputs. No mutation replay.
import { createHash } from "node:crypto";
import { lstat, mkdir, open, readdir, realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { HumanReviewProofStore, isReviewRequestId, type TaskApplicationReceipt } from "./humanReviewProof.ts";
import { readVersionedReviewFile } from "./versionedTaskReview.ts";
import { canonicalTaskBindingHash, canonicalTaskBindingJson } from "./taskModelBinding.ts";
import { applicationPathSafe, assertTaskApplicationManifestCapacity } from "./versionedTaskApplication.ts";
import type { TaskApplicationOperationView } from "../../shared/taskApplication.ts";
import { processTreeExitEvidencePath } from "../master/windowsProcessTree.ts";
import type { TaskApplicationManifest } from "../../shared/taskApplication.ts";
import type { captureTaskApplication } from "./versionedTaskApplication.ts";
import { applicationNativeCompletionExpectation, requireApplicationNativeCompletion } from "./taskApplicationCompletionEvidence.ts";
import { readNativeReadyCheckpoint, validateNativeIntentBinding, assertCompletionReadyLink } from "./taskApplicationCheckpoint.ts";
import { TASK_APPLICATION_NATIVE_EVIDENCE_SCHEMA, TASK_APPLICATION_NATIVE_CHECKPOINT_SCHEMA, type TaskApplicationNativeCheckpoint } from "./taskApplicationNative.ts";
import {applicationRecoveryAuthority,requireRecoveryRelease} from "./taskApplicationRecoveryEvidence.ts";
import { assertApplicationObjectRef, validateApplicationObjectState, validateApplicationObjectPair,
  TASK_APPLICATION_OBJECT_STATE_LIMIT, type TaskApplicationObjectState, type NativeApplicationManifest } from "./taskApplicationObjectEvidence.ts";

const hash = (value: Buffer | string) => createHash("sha256").update(value).digest("hex");
const normalized = (value: string) => process.platform === "win32" ? resolve(value).toLowerCase() : resolve(value);
function check(value: unknown, reason: string): asserts value { if (!value) throw Error("Task application: " + reason); }
function contained(root: string, path: string) {
  const rel = relative(normalized(root), normalized(path)); return rel !== "" && rel !== ".." && !rel.startsWith("..\\") && !rel.startsWith("../") && !isAbsolute(rel);
}
export function applicationRootsSeparate(left: string, right: string) {
  return normalized(left) !== normalized(right) && !contained(left, right) && !contained(right, left);
}
const same = (a: unknown, b: unknown) => canonicalTaskBindingJson(a) === canonicalTaskBindingJson(b);
const fields = (value: unknown, wanted: string[]) => Boolean(value && typeof value === "object" && !Array.isArray(value) &&
  Object.keys(value).sort().join() === [...wanted].sort().join());
const physical = (value: unknown) => fields(value, ["dev", "ino"]) && Object.values(value as object).every(v =>
  typeof v === "string" && /^(?:0|[1-9][0-9]{0,20})$/.test(v));

/** Validate the actual native transaction before its operation-specific
 * evidence. A filename or an outcome word alone cannot establish completion. */
export function validateNativeApplicationArtifacts(manifest: NativeApplicationManifest, operationId: string, outcome: string,
  journal: Buffer, postimage: any, binding?: { checkpoint: TaskApplicationNativeCheckpoint; nativeReadyRef: string; intentRef: string }) {
  if (binding) journal=validateNativeIntentBinding(journal,binding.checkpoint,binding.nativeReadyRef,binding.intentRef);
  check(["applied", "rolled_back"].includes(outcome) && journal.length > 0 && journal.length <= 1_000_000 && journal.at(-1) === 10,
    "terminal journal unavailable");
  const text = new TextDecoder("utf-8", { fatal: true }).decode(journal);
  check(Buffer.from(text).equals(journal), "journal encoding differs");
  const rows = text.slice(0, -1).split("\n").map(line => JSON.parse(line));
  check(rows.length >= 4 && rows.length <= 403 && rows.every(row => row?.schema === "negi-task-application-native-journal/1") &&
    fields(rows[0], ["schema", "phase", "operationId", "files"]) && rows[0].phase === "acquired" &&
    rows[0].operationId === operationId && rows[0].files === manifest.files.length, "journal acquisition differs");
  const files = new Map(manifest.files.map(file => [file.path, file]));
  const applied = new Set<string>(), restored = new Set<string>(), identities = new Map<string, unknown>();
  let step = 0, pending: any = null, lastOutcome: string | null = null;
  for (const row of rows.slice(1)) {
    if (row.phase === "outcome") {
      check(!pending && (fields(row, ["schema", "phase", "operationId", "outcome"]) ||
        fields(row, ["schema", "phase", "operationId", "outcome", "reason"]) && typeof row.reason === "string" && row.reason.length <= 4096) &&
        row.operationId === operationId && ["applied", "rolled_back"].includes(row.outcome), "journal outcome differs");
      check(row.outcome === "applied" ? lastOutcome === null && applied.size === files.size && restored.size === 0 :
        lastOutcome !== "rolled_back" && [...applied].every(path => restored.has(path)), "journal outcome sequence differs");
      lastOutcome = row.outcome; continue;
    }
    const declaration = files.get(row.path); check(declaration, "journal path outside intent");
    if (row.phase === "apply-start" || row.phase === "rollback-start") {
      // A known write/flush failure may occur after apply-start and before its
      // done row. Native restores that same current file first, then prior files.
      // No other pending transition can establish a complete terminal result.
      const interrupted = pending?.phase === "apply-start" && row.phase === "rollback-start" &&
        row.path === pending.path && row.operation === pending.operation && lastOutcome === null;
      check((!pending || interrupted) && fields(row, ["schema", "phase", "step", "path", "operation", "beforeSha256", "afterSha256"]) &&
        row.step === ++step && row.operation === declaration.operation && row.beforeSha256 === (declaration.before?.sha256 ?? null) &&
        row.afterSha256 === (declaration.after?.sha256 ?? null) &&
        (row.phase === "apply-start" ? lastOutcome === null && !applied.has(row.path) && restored.size === 0 :
          lastOutcome !== "rolled_back" && (applied.has(row.path) || interrupted) && !restored.has(row.path)),
        "journal step differs");
      if (interrupted) applied.add(row.path);
      pending = row; continue;
    }
    check(pending && fields(row, ["schema", "phase", "step", "path", "operation", "identity", "sha256"]) &&
      row.phase === pending.phase.replace("-start", "-done") && row.step === pending.step && row.path === pending.path &&
      row.operation === pending.operation && physical(row.identity), "journal completion differs");
    const apply = row.phase === "apply-done";
    const expected = apply ? declaration.operation === "delete" ? declaration.before : declaration.after :
      declaration.operation === "add" ? declaration.after : declaration.before;
    check(row.sha256 === expected?.sha256, "journal completed bytes differ");
    (apply ? applied : restored).add(row.path); identities.set(row.path, row.identity); pending = null;
  }
  check(!pending && rows.at(-1).phase === "outcome" && lastOutcome === outcome &&
    (outcome === "applied" ? applied.size === files.size && restored.size === 0 : [...applied].every(path => restored.has(path))),
    "journal terminal sequence incomplete");
  const side = outcome === "applied" ? "after" : "before";
  const objectEvidence = postimage?.schema === "negi-task-application-postimage/2";
  check(fields(postimage, ["schema", "operationId", "side", "target", "files", ...(objectEvidence ? ["originalObjectStateRef", "objectStateRef"] : [])]) &&
    ["negi-task-application-postimage/1", "negi-task-application-postimage/2"].includes(postimage.schema) && postimage.operationId === operationId && postimage.side === side &&
    same(postimage.target, manifest.target) && Array.isArray(postimage.files) && postimage.files.length === manifest.files.length,
    "postimage identity differs");
  for (const [i, file] of postimage.files.entries()) {
    const declaration = manifest.files[i], expected = declaration[side];
    check(fields(file, ["path", "info", "parents"]) && file.path === declaration.path &&
      (expected === null ? file.info === null : fields(file.info, ["dev", "ino", "sha256", "bytes"]) &&
        physical({ dev: file.info.dev, ino: file.info.ino }) && file.info.sha256 === expected.sha256 && file.info.bytes === expected.bytes &&
        (!identities.has(file.path) || same({ dev: file.info.dev, ino: file.info.ino }, identities.get(file.path)))) &&
      Array.isArray(file.parents) && file.parents.length > 0 && file.parents.length <= 128 &&
      file.parents.every((parent: any) => fields(parent, ["path", "dev", "ino"]) && typeof parent.path === "string" &&
        physical({ dev: parent.dev, ino: parent.ino }) && (normalized(parent.path) === normalized(manifest.target.repository) || contained(manifest.target.repository, parent.path))) &&
      file.parents.some((parent: any) => normalized(parent.path) === normalized(manifest.target.repository)), "postimage paths or bytes differ");
    const ancestors: string[] = []; let parent = dirname(join(manifest.target.repository, declaration.path));
    for (;;) {
      ancestors.push(normalized(parent));
      if (normalized(parent) === normalized(manifest.target.repository)) break;
      const next = dirname(parent); check(next !== parent, "postimage ancestry outside target"); parent = next;
    }
    // Existing files require every ancestor.  A removed add can also have its
    // newly created nearest parents removed; only that missing prefix is valid.
    const firstIndex = expected === null ? ancestors.length - file.parents.length : 0;
    check(firstIndex >= 0 && file.parents.length === ancestors.length - firstIndex &&
      file.parents.every((parent: any, index: number) => normalized(parent.path) === ancestors[firstIndex + index]),
      "postimage parent sequence differs");
  }
}

export function validateApplicationArtifacts(manifest: TaskApplicationManifest, operationId: string, outcome: string,
  journal: Buffer, postimage: any, verification: any, binding?: { checkpoint: TaskApplicationNativeCheckpoint; nativeReadyRef: string; intentRef: string }) {
  validateNativeApplicationArtifacts(manifest, operationId, outcome, journal, postimage, binding);
  check(fields(verification, ["schema", "operationId", "outcome", "checks"]) && verification.schema === "negi-task-application-verification/1" &&
    verification.operationId === operationId && ["passed", "failed", "not_run"].includes(verification.outcome) && Array.isArray(verification.checks) &&
    verification.checks.length <= 31 && (outcome === "applied" ? verification.outcome === "passed" && verification.checks.length > 0 &&
      verification.checks.every((c: any) => c.passed === true) : verification.outcome === "not_run" ? verification.checks.length === 0 :
      verification.outcome === "failed" && verification.checks.some((c: any) => c.passed === false)),
    "verification result differs");
}
async function directory(path: string) {
  const stat = await lstat(path); check(stat.isDirectory() && !stat.isSymbolicLink() && normalized(await realpath(path)) === normalized(path), "storage directory unsafe");
}
export function applicationPhaseId(operationId: string, phase: TaskApplicationReceipt["action"]) {
  check(isReviewRequestId(operationId) && operationId === operationId.toLowerCase(), "operation identity invalid");
  const raw = hash("negi-task-application/1\0" + operationId + "\0" + phase);
  return raw.slice(0, 8) + "-" + raw.slice(8, 12) + "-5" + raw.slice(13, 16) + "-a" + raw.slice(17, 20) + "-" + raw.slice(20, 32);
}
export async function applicationPinnedFile(root: string, name: string, bytes: Buffer) {
  check(/^[a-zA-Z0-9._-]{1,100}$/.test(name) && bytes.length <= 10_000_000, "backup name or size invalid");
  await directory(root); const path = join(root, name), file = await open(path, "wx", 0o600);
  try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
  check((await readVersionedReviewFile(path, 10_000_000)).equals(bytes), "backup publication changed");
  return `${path}#sha256=${hash(bytes)}`;
}
export async function readApplicationArtifact(root: string, reference: string, limit = 200_000, io:TaskApplicationReadIO=liveTaskApplicationReadIO) {
  const match = /^(.*)#sha256=([a-f0-9]{64})$/.exec(reference);
  check(match && contained(root, match[1]), "application reference outside storage");
  const bytes = await io.readFile(match[1], limit);
  check(hash(bytes) === match[2], "application artifact changed"); return bytes;
}
interface BundleBase {
  operationId: string; manifestRef: string;
  files: Array<{ path: string; beforeRef: string | null; afterRef: string | null }>;
  gitPins: Array<{ path: string; reference: string | null }>;
}
type Bundle = BundleBase & ({ schema: "negi-task-application-bundle/1" } |
  { schema: "negi-task-application-bundle/2"; originalObjectStateRef: string } |
  { schema: "negi-task-application-bundle/3"; originalObjectStateRef: string; nativeReadyRef: string });
export async function readApplicationObjectState(root: string, reference: string, manifest: TaskApplicationManifest,
  operationId: string, phase: TaskApplicationObjectState["phase"],io:TaskApplicationReadIO=liveTaskApplicationReadIO) {
  assertApplicationObjectRef(root, reference, phase);
  const bytes = await readApplicationArtifact(root, reference, TASK_APPLICATION_OBJECT_STATE_LIMIT,io);
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  check(Buffer.from(text).equals(bytes), "object evidence encoding differs");
  const state: unknown = JSON.parse(text);
  validateApplicationObjectState(manifest, operationId, phase, state);
  return state;
}
export async function taskApplicationRoot(proofs: HumanReviewProofStore, runId: string) {
  check(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(runId), "run identity invalid");
  await directory(proofs.root);
  const root = join(proofs.root, "target-applications"), run = join(root, runId);
  for (const path of [root, run]) { await mkdir(path).catch(error => { if (error.code !== "EEXIST") throw error; }); await directory(path); }
  return run;
}
export async function reserveApplication(proofs: HumanReviewProofStore, runId: string, operationId: string) {
  check(isReviewRequestId(operationId) && operationId === operationId.toLowerCase(), "operation identity invalid");
  const root = join(await taskApplicationRoot(proofs, runId), operationId);
  try { await mkdir(root); await directory(root); return { root, created: true }; }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; await directory(root); return { root, created: false }; }
}
export async function saveApplicationIntent(proofs: HumanReviewProofStore, root: string, operationId: string,
  capture: Awaited<ReturnType<typeof captureTaskApplication>>, gitPins: Array<{ path: string; bytes: string | null }>, confirmationId: string,
  originalObjectStateRef?: string, nativeReadyRef?: string) {
  const manifest = capture.manifest;
  assertTaskApplicationManifestCapacity(manifest);
  check(capture.previewSha256 === canonicalTaskBindingHash(manifest) && capture.captured.length === manifest.files.length &&
    capture.captured.length > 0 && capture.captured.length <= 100, "captured manifest differs");
  let capturedBytes = 0;
  for (const [i, file] of capture.captured.entries()) {
    const declared = manifest.files[i];
    check(file.path === declared.path && applicationPathSafe(file.path) &&
      (file.before === null ? declared.before === null : declared.before?.sha256 === hash(file.before) && declared.before.bytes === file.before.length) &&
      (file.after === null ? declared.after === null : declared.after?.sha256 === hash(file.after) && declared.after.bytes === file.after.length), "captured backup bytes differ");
    capturedBytes += (file.before?.length ?? 0) + (file.after?.length ?? 0);
    check(capturedBytes <= 20_000_000, "captured backup exceeds bound");
  }
  check(normalized(root) === normalized(join(await taskApplicationRoot(proofs, manifest.runId), operationId)), "operation storage identity differs");
  check(applicationRootsSeparate(manifest.target.repository, root), "backup must be outside target");
  if (originalObjectStateRef !== undefined) await readApplicationObjectState(root, originalObjectStateRef, manifest, operationId, "before");
  const confirmation = await proofs.read(confirmationId);
  check(confirmation?.action === "task-apply" && confirmation.runId === manifest.runId && confirmation.caseId === manifest.reviewId &&
    confirmation.artifactSha256 === manifest.artifactSha256 && confirmation.verificationRef === null &&
    same(confirmation.data, { operationId, configSha256: manifest.configSha256, previewSha256: capture.previewSha256,
      acceptanceRef: manifest.acceptanceRef, repository: manifest.target.repository, head: manifest.target.head, ref: manifest.target.ref ?? "detached" }), "human application confirmation differs");
  const manifestRef = await applicationPinnedFile(root, "manifest.json", Buffer.from(JSON.stringify(manifest) + "\n"));
  const files: Bundle["files"] = [];
  for (const [index, file] of capture.captured.entries()) files.push({ path: file.path,
    beforeRef: file.before === null ? null : await applicationPinnedFile(root, `before-${index}.bin`, file.before),
    afterRef: file.after === null ? null : await applicationPinnedFile(root, `after-${index}.bin`, file.after) });
  const pinnedGit: Bundle["gitPins"] = [];
  check(gitPins.length > 0 && gitPins.length <= 40, "Git pin count invalid");
  let gitBytes = 0;
  for (const [i, pin] of gitPins.entries()) {
    gitBytes += pin.bytes === null ? 0 : Buffer.from(pin.bytes, "base64").length;
    check(gitBytes <= 10_000_000, "Git pin bundle exceeds bound");
    pinnedGit.push({ path: pin.path, reference: pin.bytes === null ? null :
    await applicationPinnedFile(root, `git-${i}.bin`, Buffer.from(pin.bytes, "base64")) });
  }
  check(nativeReadyRef === undefined || originalObjectStateRef !== undefined,"checkpoint needs original object evidence");
  const bundle: Bundle = originalObjectStateRef === undefined ?
    { schema: "negi-task-application-bundle/1", operationId, manifestRef, files, gitPins: pinnedGit } :
    nativeReadyRef === undefined ? { schema: "negi-task-application-bundle/2", operationId, manifestRef, files, gitPins: pinnedGit, originalObjectStateRef } :
    { schema:"negi-task-application-bundle/3",operationId,manifestRef,files,gitPins:pinnedGit,originalObjectStateRef,nativeReadyRef };
  const bundleRef = await applicationPinnedFile(root, "bundle.json", Buffer.from(JSON.stringify(bundle) + "\n"));
  const signed = await proofs.createTaskApplicationReceipt({ runId: manifest.runId, configSha256: manifest.configSha256, bindingHash: manifest.bindingHash,
    operationId, action: "intent", data: { manifestRef, bundleRef, confirmationRef: "user:http-application:" + confirmationId, previewSha256: capture.previewSha256,
      ...(nativeReadyRef ? {nativeReadyRef}: {}) } },
    applicationPhaseId(operationId, "intent"));
  return { ...signed, root, manifest, bundle };
}
export async function readApplicationIntent(proofs: TaskApplicationReadProofs, runId: string, operationId: string,io:TaskApplicationReadIO=liveTaskApplicationReadIO) {
  const signed = await proofs.readTaskApplicationReceiptById(applicationPhaseId(operationId, "intent"));
  if (!signed) return null;
  const receipt = signed.receipt;
  check(receipt.runId === runId && receipt.operationId === operationId && receipt.action === "intent", "intent identity differs");
  const root = join(proofs.root, "target-applications", runId, operationId); await io.assertDirectory(root);
  const manifest: TaskApplicationManifest = JSON.parse((await readApplicationArtifact(root, receipt.data.manifestRef,200_000,io)).toString("utf8"));
  assertTaskApplicationManifestCapacity(manifest);
  const bundle: Bundle = JSON.parse((await readApplicationArtifact(root, receipt.data.bundleRef, 10_000_000,io)).toString("utf8"));
  const checkpointEvidence = bundle?.schema === "negi-task-application-bundle/3";
  const objectEvidence = bundle?.schema === "negi-task-application-bundle/2" || checkpointEvidence;
  check(manifest.schema === "negi-task-application-capture/1" && manifest.runId === runId && manifest.configSha256 === receipt.configSha256 &&
    manifest.bindingHash === receipt.bindingHash && canonicalTaskBindingHash(manifest) === receipt.data.previewSha256 &&
    fields(bundle, ["schema", "operationId", "manifestRef", "files", "gitPins", ...(objectEvidence ? ["originalObjectStateRef"] : []), ...(checkpointEvidence ? ["nativeReadyRef"]:[])]) &&
    (checkpointEvidence ? bundle.nativeReadyRef===receipt.data.nativeReadyRef : !Object.hasOwn(receipt.data,"nativeReadyRef")) &&
    ["negi-task-application-bundle/1", "negi-task-application-bundle/2", "negi-task-application-bundle/3"].includes(bundle.schema) && bundle.operationId === operationId && bundle.manifestRef === receipt.data.manifestRef &&
    Array.isArray(manifest.files) && manifest.files.length > 0 && manifest.files.length <= 100 &&
    Array.isArray(bundle.files) && bundle.files.length === manifest.files.length && bundle.files.every((file, i) =>
      fields(file, ["path", "beforeRef", "afterRef"]) && applicationPathSafe(file.path) && file.path === manifest.files[i].path) &&
    Array.isArray(bundle.gitPins) && bundle.gitPins.length > 0 && bundle.gitPins.length <= 40, "intent bundle differs");
  check(applicationRootsSeparate(root, manifest.target.repository), "intent backup inside target");
  const originalObjectStateRef = bundle.schema !== "negi-task-application-bundle/1" ? bundle.originalObjectStateRef : null;
  const originalObjectState = originalObjectStateRef === null ? null :
    await readApplicationObjectState(root, originalObjectStateRef, manifest, operationId, "before",io);
  const human = /^user:http-application:([a-f0-9-]{36})$/.exec(receipt.data.confirmationRef), confirmation = human && await proofs.read(human[1]);
  check(confirmation?.action === "task-apply" && confirmation.runId === runId && confirmation.caseId === manifest.reviewId &&
    confirmation.artifactSha256 === manifest.artifactSha256 && confirmation.verificationRef === null && same(confirmation.data,
    { operationId, configSha256: manifest.configSha256, previewSha256: receipt.data.previewSha256, acceptanceRef: manifest.acceptanceRef,
      repository: manifest.target.repository, head: manifest.target.head, ref: manifest.target.ref ?? "detached" }), "intent human confirmation unavailable");
  let total = 0;
  const files = [];
  for (const [i, file] of bundle.files.entries()) {
    const before = file.beforeRef === null ? null : await readApplicationArtifact(root, file.beforeRef, 10_000_000,io);
    const after = file.afterRef === null ? null : await readApplicationArtifact(root, file.afterRef, 10_000_000,io);
    check((before === null ? null : hash(before)) === (manifest.files[i].before?.sha256 ?? null) &&
      (after === null ? null : hash(after)) === (manifest.files[i].after?.sha256 ?? null), "backup bytes differ");
    total += (before?.length ?? 0) + (after?.length ?? 0); check(total <= 20_000_000, "backup exceeds bound");
    files.push({ path: file.path, before: before?.toString("base64") ?? null, after: after?.toString("base64") ?? null });
  }
  const gitPins = []; const paths = new Set<string>(); let gitBytes = 0;
  for (const pin of bundle.gitPins) {
    check(fields(pin, ["path", "reference"]) && typeof pin.path === "string" && isAbsolute(pin.path) && resolve(pin.path) === pin.path &&
      (contained(manifest.target.gitDirectory, pin.path) || contained(manifest.target.commonDirectory, pin.path) ||
        normalized(pin.path) === normalized(join(manifest.target.repository, ".git"))) && !paths.has(normalized(pin.path)), "Git backup path invalid");
    paths.add(normalized(pin.path));
    const bytes = pin.reference === null ? null : await readApplicationArtifact(root, pin.reference, 10_000_000,io);
    gitBytes += bytes?.length ?? 0; check(gitBytes <= 10_000_000, "Git backup exceeds bound");
    gitPins.push({ path: pin.path, bytes: bytes?.toString("base64") ?? null });
  }
  const checkpoint = checkpointEvidence ? await readNativeReadyCheckpoint(proofs,{kind:"application",root,runId,operationId,configSha256:receipt.configSha256,bindingHash:receipt.bindingHash},
    receipt.data.nativeReadyRef,applicationPhaseId(operationId,"native-ready"),{operationId,repository:manifest.target.repository,
      gitDirectory:manifest.target.gitDirectory,commonDirectory:manifest.target.commonDirectory,stateRoot:root,gitPins,files},originalObjectStateRef!,undefined,io) : null;
  return { ...signed, root, manifest, files, gitPins, originalObjectStateRef, originalObjectState, checkpoint,
    nativeSchema: checkpoint ? TASK_APPLICATION_NATIVE_CHECKPOINT_SCHEMA : TASK_APPLICATION_NATIVE_EVIDENCE_SCHEMA };
}

/** Signed terminal result, without inferring native release. Recovery must
 * independently prove that release before publishing a released receipt. */
export async function readCompletedApplicationResult(proofs: TaskApplicationReadProofs, runId: string, operationId: string,io:TaskApplicationReadIO=liveTaskApplicationReadIO) {
    const intent = await readApplicationIntent(proofs, runId, operationId,io); check(intent, "application intent unavailable");
    const signed = await proofs.readTaskApplicationReceiptById(applicationPhaseId(operationId, "result"));
    check(signed, "application result unavailable");
    const result = signed.receipt;
    check(result.action === "result" && result.runId === runId && result.operationId === operationId &&
      result.configSha256 === intent.receipt.configSha256 && result.bindingHash === intent.receipt.bindingHash &&
      result.data.intentRef === intent.evidenceRef, "application result identity differs");
    const journal = await readApplicationArtifact(intent.root, result.data.journalRef, 1_000_000,io);
    const verification = JSON.parse((await readApplicationArtifact(intent.root, result.data.verificationRef, 10_000_000,io)).toString("utf8"));
    const postimage = JSON.parse((await readApplicationArtifact(intent.root, result.data.postimageRef, 10_000_000,io)).toString("utf8"));
    validateApplicationArtifacts(intent.manifest, operationId, result.data.outcome, journal, postimage, verification,intent.checkpoint ?
      {checkpoint:intent.checkpoint,nativeReadyRef:intent.receipt.data.nativeReadyRef,intentRef:intent.evidenceRef}:undefined);
    check((postimage.schema === "negi-task-application-postimage/2") === (intent.originalObjectState !== null), "object evidence version differs");
    let terminalObjectState = null;
    if (intent.originalObjectState !== null) {
      check(postimage.originalObjectStateRef === intent.originalObjectStateRef, "original object evidence reference differs");
      check(result.data.outcome === "applied" || result.data.outcome === "rolled_back", "object evidence outcome differs");
      const terminal = await readApplicationObjectState(intent.root, postimage.objectStateRef, intent.manifest, operationId, result.data.outcome,io);
      validateApplicationObjectPair(intent.manifest, operationId, intent.originalObjectState, terminal, postimage, journal);
      terminalObjectState = terminal;
    }
    check(Array.isArray(verification.checks) && verification.checks.length <= 31, "application checks unavailable");
    for (const command of verification.checks) {
      check(typeof command.exitRef === "string" && typeof command.passed === "boolean", "application check invalid");
      const match = /^(.*)#sha256=([a-f0-9]{64})$/.exec(command.exitRef);
      check(match && contained(intent.root, match[1]), "verification exit outside operation");
      const proof = await io.readExitEvidence(dirname(match[1]), command.identity);
      check(proof && normalized(processTreeExitEvidencePath(dirname(match[1]), command.identity)) === normalized(match[1]) &&
        proof.sha256 === match[2] && (!command.passed || proof.receipt.rootCode === 0), "verification exit evidence unavailable");
    }
    return { intent, signed, result, postimage, terminalObjectState, verification };
}
/** Private verified history reader. It grants no mutation or undo authority. */
export async function readReleasedApplication(proofs: TaskApplicationReadProofs, runId: string, operationId: string,io:TaskApplicationReadIO=liveTaskApplicationReadIO) {
    const history = await readCompletedApplicationResult(proofs, runId, operationId,io);
    const { result, signed } = history;
    const released = await proofs.readTaskApplicationReceiptById(applicationPhaseId(operationId, "released"));
    check(released?.receipt.action === "released" && released.receipt.runId === runId && released.receipt.operationId === operationId &&
      released.receipt.configSha256 === result.configSha256 && released.receipt.bindingHash === result.bindingHash &&
      released.receipt.data.resultRef === signed.evidenceRef && result.data.outcome !== "held", "native release unconfirmed");
    if (released.receipt.data.nativeRecoveryFinishRef) {
      const authority=await applicationRecoveryAuthority(proofs,history,io);
      await requireRecoveryRelease(proofs,authority.scope,authority.base,released.receipt.data.nativeRecoveryFinishRef,released.receipt.data.recoveryReleaseRef,io);
    } else if (released.receipt.data.nativeFinishRef) {
      const { intent, postimage } = history, { manifest } = intent;
      const expected = applicationNativeCompletionExpectation({ operationId, repository: manifest.target.repository,
        gitDirectory: manifest.target.gitDirectory, commonDirectory: manifest.target.commonDirectory, stateRoot: intent.root,
        gitPins: intent.gitPins, files: intent.files }, { outcome: result.data.outcome as "applied" | "rolled_back",
        journalRef: result.data.journalRef, objectStateRef: postimage.objectStateRef },undefined,intent.checkpoint?.sources,intent.nativeSchema);
      const finished = await requireApplicationNativeCompletion(proofs, { kind: "application", root: intent.root, runId, operationId,
        configSha256: manifest.configSha256, bindingHash: manifest.bindingHash, resultRef: signed.evidenceRef }, expected,
        applicationPhaseId(operationId, "native-finish"), released.receipt.data.nativeFinishRef,io);
      if(intent.checkpoint) assertCompletionReadyLink(intent.checkpoint,finished.completion);
    }
    return { ...history, released };
}
/** Observation requires both the signed terminal evidence and the subsequent
 * exact native release acknowledgement. A result alone cannot reopen a writer. */
export async function observeApplication(proofs: HumanReviewProofStore, runId: string, operationId: string): Promise<TaskApplicationOperationView> {
  const held: TaskApplicationOperationView = { operationId, status: "held", resultRef: null, canRollback: false,
    note: "反映の終了と保護の解放を照合できません。保存済みの内容を保持しています。" };
  try {
    const { result, signed } = await readReleasedApplication(proofs, runId, operationId);
    return { operationId, status: result.data.outcome === "applied" ? "applied" : "rolled_back", resultRef: signed.evidenceRef, canRollback: false,
      note: result.data.outcome === "applied" ? "受入版の反映と固定検証を確認しました。" : "反映を取り消し、変更前の内容に戻しました。" };
  } catch { return held; }
}
/** A directory with no valid intent is held; observation never creates a new
 * operation, repairs files or resumes a mutation after a lost acknowledgement. */
export async function applicationOperationIds(proofs: HumanReviewProofStore, runId: string) {
  check(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(runId), "run identity invalid");
  const root = join(proofs.root, "target-applications", runId);
  try {
    await directory(root); const entries = await readdir(root);
    check(entries.every(id => isReviewRequestId(id) && id === id.toLowerCase()), "unknown application namespace");
    for (const id of entries) await directory(join(root, id));
    return entries.sort();
  }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
}
