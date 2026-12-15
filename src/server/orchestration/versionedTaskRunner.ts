import { versionedTaskDispatchEnvelope, verifyVersionedTaskDispatchEvidence } from "./versionedTaskLedgerEvidence.ts";
// Explicit V2 participant. Production startup deliberately does not install this
// writer until signed Task/origin admission and recovery are connected.
import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { lstat, mkdir, open, readFile, realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { AppServerProcess, type AppServerExit } from "../master/appServerProcess.ts";
import type { CodexAppServerClient, CodexTurnObservation } from "../master/appServerClient.ts";
import { TaskExecutionTrace, type TaskExecutionPhase } from "../taskExecutionTrace.ts";

import { boundedAppServerArgs, subscriptionChildEnv } from "../master/boundedAppServer.ts";
import { observeWindowsRootLaunch, matchesProcessTreeReceipt, type WindowsProcessTree,
  type ProcessTreeIdentity, type ProcessTreeReceipt } from "../master/windowsProcessTree.ts";
import { TASK_RUNTIME_PROFILE } from "../master/taskRuntimePackage.ts";
import { HumanReviewProofStore, type TaskExecutionReceipt } from "./humanReviewProof.ts";
import { savedSetupCodexCatalog } from "./modelRegistry.ts";
import { assertTaskRolePinTrustedCatalog, canonicalTaskBindingHash, canonicalTaskBindingJson } from "./taskModelBinding.ts";
import { parseVersionedTaskExecutionConfig, taskExecutionConfigSha256, type VersionedTaskExecutionConfig } from "./taskExecutionConfig.ts";
import { TaskExecutionOwner, inspectVersionedTaskExecutionOwner, readOriginalVersionedTaskExecutionOwner,
  assertOriginalVersionedTaskExecutionOwner, type VersionedTaskExecutionIdentity } from "./taskExecutionOwner.ts";
import { snapshotOriginalTaskRuntimeAccountEvidence, publishOriginalTaskRuntimeAccountReceipt, readOriginalTaskRuntimeAccountReceipt,
  assertOriginalTaskRuntimeParticipant, assertTaskRuntimeParticipantAdmission,
  type TaskRuntimeAccountResult, type TaskRuntimeAdmission } from "../master/taskRuntimeFactory.ts";
import { readPreparedTaskWorktree, assertPreparedTaskWorktreeUnchanged, withPreparedTaskWorktreeRead,
  type PreparedTaskWorktree, type PreparedTaskWorktreeClaim } from "./versionedTaskAuthority.ts";
import { readTaskArtifactRef, taskExecutionEvidence } from "./taskExecutionReceipts.ts";
import { FileScheduler, versionedTaskScheduledWork, versionedTaskSchedulerEvent } from "./scheduler.ts";
import { VersionedFileTaskLedger, parseVersionedTaskContract, versionedTaskEvent, type VersionedContractRef, type VersionedTaskAction,
  type VersionedTaskSnapshot, type VersionedTaskVerifier, type VersionedTaskBindingReplay } from "./versionedTaskLedger.ts";
import { assertVaultRunOutputPaths, assertVerificationCoverage } from "./vaultRunConfig.ts";
import { verifyConfiguredCheckout } from "./checkoutVerification.ts";
import type { AttemptUsage } from "./singleTask.ts";
import { resolveTaskExecutionPolicy } from "./taskExecutionPolicy.ts";
import { captureVersionedGitResult, pinVersionedVerifiedResult } from "./versionedTaskReview.ts";
import { CodexTaskAdapter, codexTaskInvocationOptions } from "./codexTaskAdapter.ts";
import { createProviderInvocation, createProviderTurnInvocation, legacyProviderInvocationDispatch, assertLegacyProviderInvocationEvidence } from "./providerInvocation.ts";
import type { TaskProviderAdmissionEvidence, TaskProviderAdmissionEvidenceContext } from "./taskProviderAdmission.ts";
import { isTaskProviderAdmissionPublicationId, type TaskProviderAdmissionReceipt } from "./taskProviderAdmissionReceipt.ts";
import { readOriginalTaskRuntimeCorrectionDispatch, type TaskRuntimeCorrectionDispatch } from "./versionedTaskModelCorrection.ts";

class TaskWaitLimitError extends Error {
  constructor(readonly condition: "cancelled" | "deadline") {
    super(condition === "cancelled" ? "Task wait cancelled" : "Task time limit expired");
  }
}

/** Original, live runner scope. Diagnostic copies and signed history do not
 * reconstitute it. It grants no account provenance or model execution. */
export interface TaskRuntimeLaunchContext { readonly schema: "negi-task-runtime-launch-context/1" }
type RuntimeAdmissionPublication = Readonly<{ receipt: TaskProviderAdmissionReceipt; evidenceRef: string }>;
type RuntimeLaunchPublication = {
  result: TaskRuntimeAccountResult; publicationId: string | null; pending: Promise<RuntimeAdmissionPublication> | null;
  evidence: TaskProviderAdmissionEvidence | null; receipt: TaskProviderAdmissionReceipt | null; evidenceRef: string | null;
};
type RuntimeLaunchState = {
  worktree: PreparedTaskWorktree; active: boolean; invalid: boolean;
  claim: PreparedTaskWorktreeClaim | null;
  owner: TaskExecutionOwner; tree: WindowsProcessTree | null; registered: boolean; exited: boolean;
  registering: boolean; exiting: boolean;
  processTreeRoot: string;
  scope: Readonly<VersionedTaskExecutionIdentity & { requestSha256: string; invocationSha256: string }>;
  refresh: () => Promise<void>;
  configuredAccountRef: string;
  providerSettings: Readonly<ReturnType<typeof codexTaskInvocationOptions> & { promptSha256: string; deadline: number }>;
  publication: RuntimeLaunchPublication | null;
  publish: ((result: TaskRuntimeAccountResult, worktree: PreparedTaskWorktree, claim: PreparedTaskWorktreeClaim) => Promise<RuntimeAdmissionPublication>) | null;
};
const runtimeLaunchContexts = new WeakMap<object, RuntimeLaunchState>();
const consumedCorrectionDispatches = new WeakSet<object>();
const accountReferencePattern = /^account-[a-f0-9]{64}$/;
type RuntimeLaunchIssuerBinding = Pick<RuntimeLaunchState,
  "worktree" | "scope" | "owner" | "refresh" | "configuredAccountRef" | "providerSettings">;
function createRuntimeLaunchContext(binding: RuntimeLaunchIssuerBinding): TaskRuntimeLaunchContext {
  const context = Object.freeze({ schema: "negi-task-runtime-launch-context/1" as const });
  const state: RuntimeLaunchState = { ...binding, scope: Object.freeze({ ...binding.scope }),
    providerSettings: Object.freeze({ ...binding.providerSettings, task: Object.freeze({ ...binding.providerSettings.task }) }),
    processTreeRoot: join(readOriginalVersionedTaskExecutionOwner(binding.owner).directory, "process-trees"),
    claim: null, tree: null, registered: false, exited: false, registering: false, exiting: false, active: true, invalid: false,
    publication: null, publish: null };
  state.publish = (result, worktree, claim) => publishOriginalTaskRuntimeLaunchAdmission(context, state, worktree, claim, result);
  runtimeLaunchContexts.set(context, state); return context;
}
/** The correction workflow alone issues this original capability after its
 * signed request/start, live owner and actual scheduler claim are fixed. No
 * caller-supplied callback, parsed receipt or context data is an issuer. */
export async function issueTaskRuntimeCorrectionLaunchContext(dispatch: TaskRuntimeCorrectionDispatch): Promise<TaskRuntimeLaunchContext> {
  if (arguments.length !== 1) throw Error("Correction launch requires one original dispatch");
  const binding = readOriginalTaskRuntimeCorrectionDispatch(dispatch);
  if (consumedCorrectionDispatches.has(dispatch)) throw Error("Original correction dispatch already consumed");
  consumedCorrectionDispatches.add(dispatch); // reserve before the first await
  let context: TaskRuntimeLaunchContext | undefined;
  try {
    await binding.refresh(); await assertPreparedTaskWorktreeUnchanged(binding.worktree);
    const worktree = readPreparedTaskWorktree(binding.worktree), owned = readOriginalVersionedTaskExecutionOwner(binding.owner);
    const { requestSha256: _request, invocationSha256: _invocation, ...identity } = binding.scope;
    if (!same(owned.identity, identity) || worktree.runId !== identity.runId || worktree.configSha256 !== identity.configSha256 ||
        worktree.bindingHash !== identity.bindingHash || normalized(worktree.checkout) !== normalized(binding.providerSettings.cwd) ||
        Date.now() >= binding.providerSettings.deadline) throw Error();
    context = createRuntimeLaunchContext(binding);
    await binding.refresh(); readOriginalTaskRuntimeCorrectionDispatch(dispatch);
    return context;
  } catch {
    if (context) { const state = runtimeLaunchContexts.get(context)!; state.invalid = true; state.active = false; }
    throw Error("Original correction dispatch launch context unavailable");
  }
}
/** Closing an original context cannot create, restore or revive authority. */
export function closeTaskRuntimeLaunchContext(context: TaskRuntimeLaunchContext): void {
  if (arguments.length !== 1) throw Error("Task context close requires one original context");
  const state = context && typeof context === "object" ? runtimeLaunchContexts.get(context) : undefined;
  if (!state) throw Error("Original Task runtime context required");
  state.active = false;
}
function originalRuntimeLaunchContext(value: unknown, worktree: PreparedTaskWorktree): RuntimeLaunchState {
  const state = value !== null && typeof value === "object" ? runtimeLaunchContexts.get(value) : undefined;
  if (!state || !state.active || state.invalid || state.worktree !== worktree)
    throw Error("Task runtime launch context invalid: original active context and matching worktree required");
  return state;
}
export function readTaskRuntimeLaunchContext(context: TaskRuntimeLaunchContext, worktree: PreparedTaskWorktree) {
  if (arguments.length !== 2) throw Error("Task runtime context inspection requires two original capabilities");
  const state = originalRuntimeLaunchContext(context, worktree);
  return Object.freeze({ schema: "negi-task-runtime-launch-diagnostic/1" as const, diagnosticOnly: true as const,
    ...state.scope, processTreeRoot: state.processTreeRoot,
    executionEnabled: false as const, accountProvenanceVerified: false as const });
}
/** Fixed values captured from the original signed invocation, never caller
 * settings. This data cannot reconstruct the live context or its claim. */
export function readTaskRuntimeLaunchProviderSettings(context: TaskRuntimeLaunchContext, worktree: PreparedTaskWorktree,
  claim: PreparedTaskWorktreeClaim) {
  if (arguments.length !== 3) throw Error("Task provider settings require three original capabilities");
  const state = originalRuntimeLaunchContext(context, worktree);
  if (state.claim !== claim || !state.registered || !state.tree || state.exited || Date.now() >= state.providerSettings.deadline)
    return poisonRuntimeLaunch(state, "Task original provider settings unavailable");
  return state.providerSettings;
}
/** Consume once, with the exact original physical-checkout claim held by the
 * factory. The claim is never serialized or recoverable from a diagnostic. */
export async function bindTaskRuntimeLaunchContext(context: TaskRuntimeLaunchContext, worktree: PreparedTaskWorktree,
  claim: PreparedTaskWorktreeClaim): Promise<void> {
  if (arguments.length !== 3) throw Error("Task runtime context binding requires three original capabilities");
  const state = originalRuntimeLaunchContext(context, worktree);
  if (state.claim) throw Error("Task runtime launch context already consumed");
  state.claim = claim;
  await assertTaskRuntimeLaunchContextUnchanged(context, worktree, claim);
}
export async function assertTaskRuntimeLaunchContextUnchanged(context: TaskRuntimeLaunchContext, worktree: PreparedTaskWorktree,
  claim: PreparedTaskWorktreeClaim): Promise<void> {
  if (arguments.length !== 3) throw Error("Task runtime context verification requires three original capabilities");
  const state = originalRuntimeLaunchContext(context, worktree);
  try {
    if (state.claim !== claim) throw Error("Task runtime original launch claim differs");
    await withPreparedTaskWorktreeRead(worktree, claim, state.refresh);
    originalRuntimeLaunchContext(context, worktree);
  } catch { state.invalid = true; throw Error("Task runtime launch context invalidated"); }
}

const admissionTaskFields = ["runId", "configSha256", "bindingHash", "claimKey", "attemptId", "intentId", "requestSha256"] as const;
function poisonRuntimeLaunch(state: RuntimeLaunchState, reason: string): never {
  state.invalid = true;
  throw Error(reason);
}
function admissionEvidenceContext(evidence: TaskProviderAdmissionEvidence): TaskProviderAdmissionEvidenceContext {
  return Object.freeze({ task: evidence.task, selection: evidence.selection, process: evidence.process });
}
function assertOriginalAdmissionEvidence(state: RuntimeLaunchState, evidence: TaskProviderAdmissionEvidence,
  publicationId: string): TaskProviderAdmissionEvidenceContext {
  const expectedTask = {
    runId: state.scope.runId, configSha256: state.scope.configSha256, bindingHash: state.scope.bindingHash,
    claimKey: state.scope.claimKey, attemptId: state.scope.attemptId, intentId: state.scope.intentId,
    requestSha256: state.scope.requestSha256,
  };
  if (Object.keys(evidence.task).sort().join() !== [...admissionTaskFields].sort().join() ||
      !same(evidence.task, expectedTask) ||
      !accountReferencePattern.test(state.configuredAccountRef) ||
      evidence.selection.accountRef !== state.configuredAccountRef || evidence.observedAccountRef !== state.configuredAccountRef ||
      !state.tree || !state.registered || state.exited || state.tree.identity.schema !== "negi-windows-job/2" ||
      !same(evidence.process.tree, state.tree.identity))
    return poisonRuntimeLaunch(state, "Task runtime account admission evidence differs from the original launch");
  if (!isTaskProviderAdmissionPublicationId(publicationId))
    return poisonRuntimeLaunch(state, "Task runtime account admission publication identity is unavailable");
  return admissionEvidenceContext(evidence);
}
async function publishOriginalTaskRuntimeLaunchAdmission(context: TaskRuntimeLaunchContext, state: RuntimeLaunchState,
  worktree: PreparedTaskWorktree, claim: PreparedTaskWorktreeClaim, result: TaskRuntimeAccountResult): Promise<RuntimeAdmissionPublication> {
  if (!state.tree || !state.registered || state.exited)
    throw Error("Task runtime original child is not registered for account admission");
  if (state.publication && state.publication.result !== result)
    return poisonRuntimeLaunch(state, "Task runtime account admission result differs from the original result");
  const publication = state.publication ?? { result, publicationId: null, pending: null,
    evidence: null, receipt: null, evidenceRef: null };
  state.publication = publication;
  if (publication.pending) return publication.pending;
  let operation: Promise<RuntimeAdmissionPublication> | undefined;
  operation = (async () => {
    try {
      // The publisher below performs the full live pre/post checks. These
      // synchronous snapshots compare the original private result and scope
      // without repeating those expensive checks around the same write.
      const first = snapshotOriginalTaskRuntimeAccountEvidence(result, context, worktree, claim);
      const expected = assertOriginalAdmissionEvidence(state, first.evidence, first.publicationId);
      if (publication.publicationId && publication.publicationId !== first.publicationId)
        return poisonRuntimeLaunch(state, "Task runtime account admission publication identity changed");
      const publicationId = first.publicationId;
      publication.publicationId = publicationId;
      const written = await publishOriginalTaskRuntimeAccountReceipt(result, context, worktree, claim);
      if (!same(written.receipt.evidence, first.evidence) || written.receipt.id !== publicationId)
        return poisonRuntimeLaunch(state, "Task runtime account admission readback changed");
      const second = snapshotOriginalTaskRuntimeAccountEvidence(result, context, worktree, claim);
      const secondContext = assertOriginalAdmissionEvidence(state, second.evidence, second.publicationId);
      if (second.publicationId !== publication.publicationId || !same(second.evidence, first.evidence) ||
          !same(secondContext, expected))
        return poisonRuntimeLaunch(state, "Task runtime account admission result changed during publication");
      originalRuntimeLaunchContext(context, worktree);
      publication.evidence = second.evidence; publication.receipt = written.receipt; publication.evidenceRef = written.evidenceRef;
      return Object.freeze({ receipt: written.receipt, evidenceRef: written.evidenceRef });
    } catch (error) {
      state.invalid = true;
      throw error;
    } finally {
      if (publication.pending === operation) publication.pending = null;
    }
  })();
  if (!operation) throw Error("Task runtime account admission publication unavailable");
  publication.pending = operation;
  return operation;
}
/** Compare the observed account reference against the original signed binding.
 * The expected value is private launch state; a caller cannot supply a pin. */
export async function assertTaskRuntimeLaunchConfiguredAccount(context: TaskRuntimeLaunchContext, worktree: PreparedTaskWorktree,
  claim: PreparedTaskWorktreeClaim, accountRef: string): Promise<void> {
  if (arguments.length !== 4) throw Error("Task runtime configured account assertion requires four original capabilities");
  const state = originalRuntimeLaunchContext(context, worktree), expected = state.configuredAccountRef;
  if (typeof accountRef !== "string" || typeof expected !== "string" ||
      !accountReferencePattern.test(accountRef) || !accountReferencePattern.test(expected) || accountRef !== expected)
    return poisonRuntimeLaunch(state, "Task runtime configured account differs from the original signed binding");
  try {
    await assertTaskRuntimeLaunchContextUnchanged(context, worktree, claim);
    const closing = originalRuntimeLaunchContext(context, worktree);
    if (closing.configuredAccountRef !== expected || closing.configuredAccountRef !== accountRef)
      return poisonRuntimeLaunch(closing, "Task runtime configured account changed during assertion");
  } catch (error) { state.invalid = true; throw error; }
}
/** Publish one signed, result-gated account admission sidecar. The original
 * run closure and original result own publication; serialized evidence is inert. */
export async function publishTaskRuntimeLaunchAdmission(context: TaskRuntimeLaunchContext, worktree: PreparedTaskWorktree,
  claim: PreparedTaskWorktreeClaim, result: TaskRuntimeAccountResult): Promise<RuntimeAdmissionPublication> {
  if (arguments.length !== 4) throw Error("Task runtime account admission publication requires four original capabilities");
  const state = originalRuntimeLaunchContext(context, worktree);
  if (!state.publish) return poisonRuntimeLaunch(state, "Task runtime account admission publisher is unavailable");
  return state.publish(result, worktree, claim);
}
/** Re-open the original private result and signed proof before any later use. */
export async function assertTaskRuntimeLaunchAdmissionUnchanged(context: TaskRuntimeLaunchContext, worktree: PreparedTaskWorktree,
  claim: PreparedTaskWorktreeClaim, result: TaskRuntimeAccountResult, evidenceRef: string): Promise<void> {
  if (arguments.length !== 5) throw Error("Task runtime account admission assertion requires five original capabilities");
  const state = originalRuntimeLaunchContext(context, worktree), publication = state.publication;
  if (!publication || !publication.publicationId || publication.result !== result || publication.evidenceRef !== evidenceRef || !publication.receipt || !publication.evidence)
    return poisonRuntimeLaunch(state, "Task runtime account admission publication differs from the original result");
  if (!state.tree || !state.registered || state.exited)
    return poisonRuntimeLaunch(state, "Task runtime original child is unavailable for account admission");
  try {
    const saved = await readOriginalTaskRuntimeAccountReceipt(result, context, worktree, claim, evidenceRef);
    assertOriginalAdmissionEvidence(state, saved.evidence, saved.publicationId);
    if (saved.publicationId !== publication.publicationId || !same(saved.evidence, publication.evidence))
      return poisonRuntimeLaunch(state, "Task runtime account admission result changed");
    if (!same(saved.receipt, publication.receipt)) return poisonRuntimeLaunch(state, "Task runtime account admission proof changed");
    originalRuntimeLaunchContext(context, worktree);
  } catch (error) {
    state.invalid = true;
    throw error;
  }
}
/** Called only with the original contained tree. This records lifecycle, not
 * account/model authority. A copied process identity cannot register a child. */
export async function registerTaskRuntimeLaunchProcess(context: TaskRuntimeLaunchContext, worktree: PreparedTaskWorktree,
  claim: PreparedTaskWorktreeClaim, tree: WindowsProcessTree): Promise<void> {
  if (arguments.length !== 4) throw Error("Task runtime process registration requires original capabilities");
  const state = originalRuntimeLaunchContext(context, worktree);
  if (state.tree || state.registering) throw Error("Task runtime dispatch already owns a child");
  state.registering = true;
  try {
  await assertTaskRuntimeLaunchContextUnchanged(context, worktree, claim);
  const proof = observeWindowsRootLaunch(tree), checkout = readPreparedTaskWorktree(worktree).checkout;
  if (!proof || tree.identity.schema !== "negi-windows-job/2" || proof.schema !== "negi-windows-root-launch/4" ||
      proof.id !== tree.identity.id || proof.rootPid !== tree.identity.rootPid || proof.parentPid !== process.pid ||
      proof.abi !== TASK_RUNTIME_PROFILE.abi || proof.descriptor !== TASK_RUNTIME_PROFILE.descriptor ||
      proof.imageSha256 !== TASK_RUNTIME_PROFILE.imageSha256 || !proof.taskPaths || normalized(proof.taskPaths.checkout.path) !== normalized(checkout) ||
      normalized(proof.taskPaths.evidence.path) !== normalized(state.processTreeRoot))
    throw Error("Task runtime original child differs from dispatch");
  state.tree = tree;
  await TaskExecutionOwner.prototype.started.call(state.owner, "implementer", tree.identity.rootPid, tree.identity);
  state.registered = true;
  await assertTaskRuntimeLaunchContextUnchanged(context, worktree, claim);
  } catch (error) { state.invalid = true; throw error; }
  finally { state.registering = false; }
}
/** Read-only identity copy, for the original runner's process participant. No
 * process, stream, RPC client or authority is returned. */
export function readTaskRuntimeLaunchProcess(context: TaskRuntimeLaunchContext, worktree: PreparedTaskWorktree) {
  if (arguments.length !== 2) throw Error("Task runtime process inspection requires original capabilities");
  const state = originalRuntimeLaunchContext(context, worktree);
  if (!state.tree || !state.registered || state.exited) throw Error("Task runtime original child unavailable");
  return Object.freeze({ diagnosticOnly: true as const, pid: state.tree.identity.rootPid,
    treeIdentity: Object.freeze({ ...state.tree.identity }) });
}
export async function recordTaskRuntimeLaunchExit(context: TaskRuntimeLaunchContext, worktree: PreparedTaskWorktree,
  claim: PreparedTaskWorktreeClaim, tree: WindowsProcessTree, receipt: Readonly<ProcessTreeReceipt>): Promise<void> {
  if (arguments.length !== 5) throw Error("Task runtime exit requires original capabilities");
  const state = originalRuntimeLaunchContext(context, worktree);
  if (state.tree !== tree || !state.registered || state.exited || state.exiting || !matchesProcessTreeReceipt(tree.identity, receipt) || receipt.activeProcesses !== 0)
    throw Error("Task runtime original child exit differs");
  state.exiting = true;
  try {
  await assertTaskRuntimeLaunchContextUnchanged(context, worktree, claim);
  await TaskExecutionOwner.prototype.exited.call(state.owner, "implementer", tree.identity.rootPid, receipt);
  state.exited = true;
  } catch (error) { state.invalid = true; throw error; }
  finally { state.exiting = false; }
}
/** A receipt copy cannot replace the private factory's recorded owner exit. */
export function assertTaskRuntimeLaunchExitRecorded(context: TaskRuntimeLaunchContext, worktree: PreparedTaskWorktree,
  pid: number | null, identity: ProcessTreeIdentity, receipt: Readonly<ProcessTreeReceipt>): void {
  if (arguments.length !== 5) throw Error("Task exit assertion requires five original-bound inputs");
  const state = originalRuntimeLaunchContext(context, worktree);
  if (!state.tree || !state.registered || !state.exited || pid !== state.tree.identity.rootPid ||
      !same(identity, state.tree.identity) || !matchesProcessTreeReceipt(state.tree.identity, receipt))
    throw Error("Task runtime original child stop was not recorded");
}

export interface VersionedTaskClient extends Pick<CodexAppServerClient,
  "initialize" | "discoverModels" | "startThread" | "startTurn" | "waitForTurn" | "waitForTurnOperations"> {
  /** Ordinary legacy participant only; original factory participants omit it. */
  readChatgptAccountReference?: CodexAppServerClient["readChatgptAccountReference"];
}
export interface VersionedTaskProcess {
  client: VersionedTaskClient; pid: number | null; treeIdentity: ProcessTreeIdentity | null;
  stop: () => Promise<AppServerExit>;
  /** Original factory account participant; available only for a prepared
   * private launch context. These opaque values never expose backend IDs. */
  verifyAccount?: () => Promise<TaskRuntimeAccountResult>;
  publishAdmission?: (result: TaskRuntimeAccountResult) => Promise<TaskRuntimeAdmission>;
}
export interface VersionedTaskRunnerOptions {
  versionedTasks?: true;
  config: VersionedTaskExecutionConfig;
  configSha256: string;
  contract: VersionedContractRef;
  plan: { text: string; outputRef: string };
  scheduler: FileScheduler;
  proofs: HumanReviewProofStore;
  /** The ORIGINAL setup account authority, separate from Task plan receipts. */
  accountReference: (providerId: string, opaqueAccountId: string) => Promise<string>;
  /** Must authenticate ORIGINAL signed config, contract, context and plan origin.
   * Today's registry defaults are not an authority for an existing Task. */
  verifyBinding: VersionedTaskVerifier;
  withBindingReplay?: VersionedTaskBindingReplay;
  withBindingAppendReview?: VersionedTaskBindingReplay;
  /** Trusted host readonly projection with this connection's binding replay.
   * The callback must finish before admission, signing, append or provider IO. */
  withConnectedRead?: <T>(read: (binding: Pick<VersionedTaskRunnerOptions,
    "verifyBinding" | "withBindingReplay">) => Promise<T>) => Promise<T>;
  /** Authenticates historical human decisions; current checkout freshness is a separate pre-accept gate. */
  verifyAcceptance?: VersionedTaskVerifier;
  /** Reader participant for immutable result revisions. No revision writer is enabled by this hook. */
  verifyResultRevision?: VersionedTaskVerifier;
  /** Executes under that authority's lock. Required before every provider IO. */
  admit: <T>(operation: () => Promise<T>) => Promise<T>;
  /** Required current selected Knowledge gate for preparation/provider work.
   * Historical metadata/repair uses admit; the authority handles old Tasks. */
  admitExecution: <T>(operation: () => Promise<T>) => Promise<T>;
  turnTimeoutMs: number;
  signal?: AbortSignal;
  /** An original signed prepared-worktree capability. When supplied, only the
   * explicit host launch participant receives the matching live runner scope. */
  preparedWorktree?: PreparedTaskWorktree;
  /** Trusted host dependency injection only; never browser/model input. */
  launch?: (owner: TaskExecutionOwner, context?: TaskRuntimeLaunchContext) => Promise<VersionedTaskProcess>;
  verify?: (owner: TaskExecutionOwner, signal: AbortSignal) => Promise<{ outcome: "passed" | "failed" | "unknown"; evidenceRef: string }>;
}
const hash = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const exec = promisify(execFile);
const same = (a: unknown, b: unknown) => canonicalTaskBindingJson(a) === canonicalTaskBindingJson(b);
const normalized = (path: string) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
async function canonicalFile(path: string, limit: number): Promise<Buffer> {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > limit || normalized(await realpath(path)) !== normalized(path))
    throw Error("Task input file unsafe");
  return readTaskArtifactRef(dirname(path), `${path}#sha256=${hash(await readFile(path))}`, limit);
}
async function writeNew(path: string, bytes: Buffer) {
  if (bytes.length > 2_000_000) throw Error("Task artifact exceeds bound");
  const file = await open(path, "wx", 0o600);
  try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
  return `${path}#sha256=${hash(bytes)}`;
}
function usage(result: CodexTurnObservation, threadId: string): AttemptUsage | null {
  if (!result.lastUsage) return null;
  const token = (key: string) => { const value = result.lastUsage![key];
    return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null; };
  const inputTokens = token("inputTokens"), outputTokens = token("outputTokens"), cachedInputTokens = token("cachedInputTokens"),
    reasoningOutputTokens = token("reasoningOutputTokens");
  if ([inputTokens, outputTokens, cachedInputTokens, reasoningOutputTokens].every(v => v === null) ||
      inputTokens !== null && cachedInputTokens !== null && cachedInputTokens > inputTokens ||
      outputTokens !== null && reasoningOutputTokens !== null && reasoningOutputTokens > outputTokens) return null;
  return { scope: "unknown", inputTokens, outputTokens, cachedInputTokens, reasoningOutputTokens, billing: "unknown", costUsd: null,
    sourceRef: `app-server:thread/tokenUsage/updated:${threadId}:${result.turnId}:last` };
}

async function versionedTaskRuntime(raw: VersionedTaskRunnerOptions) {
  if (raw.versionedTasks !== true || !raw.verifyBinding || !raw.admit || !raw.accountReference || !raw.scheduler.versionedTasks)
    throw Error("V2 runner held until signed admission and matching participants are installed");
  // Clone mutable registrations before an await. Function dependencies remain host owned.
  const options = { ...raw, config: parseVersionedTaskExecutionConfig(raw.config), contract: structuredClone(raw.contract), plan: structuredClone(raw.plan) };
  const { config, contract, scheduler, proofs } = options, binding = config.binding, profile = binding.roles.implementer.profile;
  if (options.preparedWorktree !== undefined) {
    if (!options.launch) throw Error("Original prepared worktree requires an explicit Task runtime launch participant");
    const prepared = readPreparedTaskWorktree(options.preparedWorktree);
    if (prepared.runId !== config.runId || prepared.configSha256 !== options.configSha256 || prepared.bindingHash !== binding.hash ||
        prepared.baseSha !== binding.baseSha || normalized(prepared.checkout) !== normalized(config.checkout))
      throw Error("Task runtime prepared worktree differs from signed dispatch");
    await assertPreparedTaskWorktreeUnchanged(options.preparedWorktree);
  }
  const policy = resolveTaskExecutionPolicy(binding.permissionPolicy);
  if (profile.adapterId !== "codex-app-server" || profile.adapterVersion !== "negi-codex-adapter.1" || profile.providerId !== "openai")
    throw Error("Task adapter unsupported; no fallback is permitted");
  if (!Number.isSafeInteger(options.turnTimeoutMs) || options.turnTimeoutMs < 1 || !contract.scope?.allowedPaths.length ||
      !contract.verification?.length || !contract.limits || options.turnTimeoutMs > contract.limits.timeLimitMinutes * 60_000)
    throw Error("Task execution bounds missing");
  await assertVaultRunOutputPaths(config);
  const assertNoIgnored = async () => {
    const ignored = await exec("git", ["ls-files", "--others", "--ignored", "--exclude-standard", "-z"], { cwd: config.checkout,
      env: subscriptionChildEnv(), windowsHide: true, timeout: 10_000, maxBuffer: 1_000_000 });
    if (ignored.stdout.length) throw Error("Task ignored files require a separate preservation policy");
  };
  const checkoutEntry = await lstat(config.checkout);
  const assertCheckout = async () => {
    const current = await lstat(config.checkout);
    if (!current.isDirectory() || current.isSymbolicLink() || current.dev !== checkoutEntry.dev || current.ino !== checkoutEntry.ino ||
        normalized(await realpath(config.checkout)) !== normalized(config.checkout)) throw Error("Task checkout identity changed");
    const git = async (args: string[]) => (await exec("git", args, { cwd: config.checkout, env: subscriptionChildEnv(),
      windowsHide: true, timeout: 10_000, maxBuffer: 1_000_000 })).stdout.trim();
    if (normalized(await git(["rev-parse", "--show-toplevel"])) !== normalized(config.checkout) ||
        await git(["rev-parse", "HEAD"]) !== binding.baseSha || await git(["status", "--porcelain", "--untracked-files=all"]))
      throw Error("Task checkout base changed or existing work is dirty");
    await assertNoIgnored();
  };
  const proofRoot = await realpath(proofs.root);
  if (normalized(proofRoot) !== normalized(config.approvedPlan.proofDirectory)) throw Error("Task proof authority differs");
  for (const writable of [config.checkout, config.vault]) {
    const rel = relative(normalized(await realpath(writable)), normalized(proofRoot));
    if (!rel || !rel.startsWith("..") && !isAbsolute(rel)) throw Error("Task proof authority inside writable root");
  }
  if (normalized(scheduler.path) !== normalized(config.schedulerPath)) throw Error("Task scheduler differs");
  const snapshot = await canonicalFile(config.snapshot, 2_000_000), context = await canonicalFile(config.contextPack.path, 2_000_000);
  if (taskExecutionConfigSha256(config, hash(snapshot)) !== options.configSha256 ||
      hash(context) !== binding.contextSha256 || !same(contract.contextPack, config.contextPack)) throw Error("Task pinned inputs changed");
  const exported = JSON.parse(snapshot.toString("utf8"));
  if (!exported || Object.keys(exported).sort().join() !== "contract,schema" || exported.schema !== "negi-task-contract/2" ||
      !same(parseVersionedTaskContract(exported.contract, binding), contract)) throw Error("Task contract differs from fixed V2 snapshot");
  assertVerificationCoverage(contract.verification, config.verification);
  if (!options.plan.text || Buffer.byteLength(options.plan.text) > 2_000_000 || !/^.+#sha256=[a-f0-9]{64}$/.test(options.plan.outputRef) ||
      hash(options.plan.text) !== options.plan.outputRef.slice(-64)) throw Error("Task plan bytes changed");
  const planPath = options.plan.outputRef.slice(0, options.plan.outputRef.lastIndexOf("#sha256="));
  const planBytes = await readTaskArtifactRef(dirname(planPath), options.plan.outputRef);
  if (!planBytes.equals(Buffer.from(options.plan.text))) throw Error("Task plan artifact differs from dispatch text");
  const { prompt, threadOptions, request, requestSha256 } = versionedTaskDispatchEnvelope(config, options.configSha256, contract, options.plan.text, context.toString("utf8"));
  const artifactRoot = join(config.outputDir, "artifacts");
  const ledger = new VersionedFileTaskLedger(join(config.outputDir, "run.jsonl"), { versionedTasks: true,
    withBindingReplay: options.withBindingReplay,
    withBindingAppendReview: options.withBindingAppendReview,
    ...taskExecutionEvidence(proofs, artifactRoot, config.outputDir), verifyAcceptance: options.verifyAcceptance,
    verifyResultRevision: options.verifyResultRevision, verifyBinding: async review => {
      if (!await options.verifyBinding(review)) return false;
      if (review.event.taskBinding.configSha256 !== options.configSha256 || review.event.taskBinding.bindingHash !== binding.hash ||
          review.event.taskBinding.runId !== config.runId) return false;
      if (review.event.action.type !== "dispatch_intent") return true;
      const action = review.event.action;
      const bytes = await canonicalFile(join(artifactRoot, `${action.attemptId}.request.json`), 32_000);
      const saved = JSON.parse(bytes.toString("utf8"));
      if (!same(saved.request, request) || action.requestSha256 !== requestSha256 || Object.keys(saved).sort().join() !== "evidenceRef,request") return false;
      const receipt = await proofs.readTaskExecutionReceipt(saved.evidenceRef);
      return verifyVersionedTaskDispatchEvidence(config, options.configSha256, request, saved, receipt, review);
    } });
  return { options, config, contract, scheduler, proofs, binding, profile, policy, assertCheckout, assertNoIgnored,
    prompt, threadOptions, request, requestSha256, artifactRoot, ledger };
}

/** Authenticated replay for service status/restart. No registration, scheduler
 * mutation, provider launch, or retry occurs while reading an existing Task. */
export async function readVersionedTask(raw: VersionedTaskRunnerOptions) {
  const runtime = await versionedTaskRuntime(raw);
  // Status does not reserve the configuration writer. Every saved event still
  // authenticates its original binding; dispatch takes admission separately.
  return runtime.ledger.read();
}

/** Same authenticated reader/writer for host-owned human decision synchronization. */
export async function openVersionedTaskLedger(raw: VersionedTaskRunnerOptions) {
  return (await versionedTaskRuntime(raw)).ledger;
}

/** Separate durable preparation from dispatch so a shared service can queue
 * Tasks without occupying a process or relying on an aborted runner invocation. */
export async function prepareVersionedTask(raw: VersionedTaskRunnerOptions) {
  if (typeof raw.admitExecution !== "function") throw Error("V2 runner held until current execution admission is installed");
  const runtime = await versionedTaskRuntime(raw);
  const { options, config, contract, binding, ledger, scheduler, assertCheckout } = runtime;
  const identity = { runId: config.runId, configSha256: options.configSha256, binding };
  const append = (key: string, action: VersionedTaskAction) => ledger.append(versionedTaskEvent(identity, `${config.runId}:${key}`, new Date().toISOString(), action));
  // Even a no-op admission checks the signed origin before local registration.
  await options.admitExecution(async () => undefined);
  const initial = await ledger.read();
  let state = initial.state;
  if (state && !same(state.contract, contract)) throw Error("Task contract differs from persisted signed registration");
  const savedPlan = initial.events.find(event => event.action.type === "adopt_approved_plan")?.action;
  if (savedPlan && (savedPlan.type !== "adopt_approved_plan" || savedPlan.approvalRef !== contract.approvedPlan.approvalRef ||
      savedPlan.outputRef !== options.plan.outputRef)) throw Error("Task plan differs from persisted signed registration");
  if (state && (state.attempts.length || !["queued", "ready_for_worker"].includes(state.status)))
    throw Error("Existing Task requires inspection; automatic retry is prohibited");
  // Replay comes first: a completed/uncertain Task is expected to contain its
  // own edits, and its receipts must still be authenticated before refusing retry.
  await options.admitExecution(assertCheckout);
  if (!state) state = await append("create", { type: "create", configSha256: options.configSha256, binding, contract });
  if (state.status === "queued" && state.attempts.length === 0)
    state = await append("plan", { type: "adopt_approved_plan", approvalRef: contract.approvedPlan.approvalRef, outputRef: options.plan.outputRef });
  if (state.status !== "ready_for_worker" || state.attempts.length) throw Error("Existing Task requires inspection; automatic retry is prohibited");
  const work = versionedTaskScheduledWork(config, options.configSha256);
  const saved = (await scheduler.read()).state?.entries.find(entry => entry.work.id === work.id);
  if (!saved) await scheduler.append(versionedTaskSchedulerEvent(work, `${config.runId}:submit`, new Date().toISOString(), { type: "submit", work }));
  else if (!same(saved.work, work) || saved.status !== "queued") throw Error("Task scheduler registration changed or already dispatched");
  return { ...runtime, state, work, append };
}

export async function runVersionedTask(raw: VersionedTaskRunnerOptions): Promise<VersionedTaskSnapshot> {
  const trace = new TaskExecutionTrace();
  const runtime = await trace.measure("runner-prepare", () => prepareVersionedTask(raw));
  const { options, config, contract, scheduler, proofs, binding, profile, assertCheckout, assertNoIgnored,
    prompt, request, requestSha256, artifactRoot, ledger, work, append: appendEvent } = runtime;
  const append: typeof appendEvent = (key, action) => trace.measure("runner-append", () => appendEvent(key, action));
  let state = runtime.state;
  if (options.signal?.aborted) return state;
  const attemptId = randomUUID(), intentId = `${config.runId}:dispatch`;
  const invocation = createProviderInvocation({ binding, configSha256: options.configSha256, attemptId, intentId,
    roleId: "implementer", stepId: null, cwd: config.checkout, planSha256: hash(options.plan.text), promptSha256: hash(prompt), operation: { kind: "thread-start" } });
  if (canonicalTaskBindingHash(legacyProviderInvocationDispatch(invocation)) !== requestSha256)
    throw Error("Task provider invocation differs from original dispatch envelope");
  const claim = await trace.measure("runner-claim", () => scheduler.tryClaim(work.id, `${config.runId}:claim`));
  if (!claim) return state;
  const ownerIdentity: VersionedTaskExecutionIdentity = { runId: config.runId, configSha256: options.configSha256,
    bindingHash: binding.hash, claimKey: claim.claimKey!, attemptId, intentId };
  let owner: TaskExecutionOwner | undefined, provider: VersionedTaskProcess | undefined;
  let launchContext: TaskRuntimeLaunchContext | undefined;
  let runtimeAccount: TaskRuntimeAccountResult | undefined, runtimePublication: TaskRuntimeAdmission | undefined;
  let remotePossible = false, launched = false, processEnded = false;
  const deadline = Date.now() + options.turnTimeoutMs;
  const originalReceipts = new Map<TaskExecutionReceipt["action"], { receipt: TaskExecutionReceipt; evidenceRef: string }>();
  const checkTime = () => {
    if (options.signal?.aborted) throw new TaskWaitLimitError("cancelled");
    if (Date.now() >= deadline) throw new TaskWaitLimitError("deadline");
  };
  const boundedWait = <T>(pending: Promise<T>) => new Promise<T>((accept, reject) => {
    const cancelled = () => { clearTimeout(timer); options.signal?.removeEventListener("abort", cancelled);
      reject(new TaskWaitLimitError(options.signal?.aborted ? "cancelled" : "deadline")); };
    const timer = setTimeout(cancelled, Math.max(1, deadline - Date.now()));
    options.signal?.addEventListener("abort", cancelled, { once: true });
    if (options.signal?.aborted) cancelled();
    pending.then(value => { clearTimeout(timer); options.signal?.removeEventListener("abort", cancelled); accept(value); },
      error => { clearTimeout(timer); options.signal?.removeEventListener("abort", cancelled); reject(error); });
  });
  const admit = <T>(phase: TaskExecutionPhase, operation: () => Promise<T>) =>
    trace.measure(phase, () => options.admitExecution(async () => {
      checkTime();
      if (launchContext && runtimePublication) await originalAdmission();
      const value = await operation();
      if (launchContext && runtimePublication) await originalAdmission();
      if (launchContext) checkTime(); return value;
    }));
  const originalAdmission = async () => {
    if (!provider || !launchContext || !options.preparedWorktree || !runtimeAccount || !runtimePublication)
      throw Error("Original Task participant account admission unavailable");
    await assertTaskRuntimeParticipantAdmission(provider, runtimeAccount, runtimePublication, launchContext, options.preparedWorktree);
  };
  const sign = async (action: TaskExecutionReceipt["action"], data: TaskExecutionReceipt["data"]) => {
    const value = await trace.measure("runner-sign", () => proofs.createTaskExecutionReceipt({ runId: config.runId, configSha256: options.configSha256,
      bindingHash: binding.hash, attemptId, intentId, action, data }));
    if (["request", "thread", "settings"].includes(action)) originalReceipts.set(action, value);
    return { responseSha256: canonicalTaskBindingHash(data), evidenceRef: value.evidenceRef };
  };
  const readAccount = async () => {
    checkTime();
    if (launchContext) { await originalAdmission(); checkTime(); return profile.accountRef; }
    const client = provider!.client, read = client.readChatgptAccountReference;
    if (typeof read !== "function") throw Error("Legacy Task account participant unavailable");
    const ref = await read.call(client, id => options.accountReference(profile.providerId, id));
    checkTime();
    if (ref !== profile.accountRef) throw Error("Task account identity changed or unavailable");
    return ref;
  };
  const account = () => admit("runner-account", readAccount);
  const stop = async () => {
    if (!provider || processEnded) return;
    const result = await trace.measure("runner-stop", () => provider!.stop());
    if (!provider.treeIdentity || !result.treeReceipt) throw Error("Task process tree exit unconfirmed");
    if (launchContext) {
      assertTaskRuntimeLaunchExitRecorded(launchContext, options.preparedWorktree!, provider.pid, provider.treeIdentity, result.treeReceipt);
    } else await owner!.exited("implementer", provider.pid, result.treeReceipt);
    processEnded = true;
  };
  const finish = async (outcome: "verified" | "failed", evidenceRef: string, noProviderLaunch = false) => {
    await owner!.finish();
    await scheduler.append(versionedTaskSchedulerEvent(work, `${config.runId}:settle`, new Date().toISOString(),
      { type: "settle", workId: work.id, outcome, evidenceRef, actualCostUsd: null }), async () => {
        const current = (await ledger.read()).state;
        const view = await inspectVersionedTaskExecutionOwner(config.outputDir, ownerIdentity);
        return view.status === "finished" && (view.jobExit === "confirmed" ||
          noProviderLaunch && !launched && view.jobExit === "none" && view.childPids.length === 0) && current !== null &&
          (outcome === "verified" ? current.status === "ready_for_review" && current.verification?.outcome === "passed" && current.verification.evidenceRef === evidenceRef :
            current.status === "blocked" && (current.verification?.evidenceRef === evidenceRef || current.attempts.at(-1)?.state === "failed"));
      });
  };
  try {
    await mkdir(artifactRoot, { recursive: true });
    if (normalized(await realpath(artifactRoot)) !== normalized(artifactRoot)) throw Error("Task artifact root aliased");
    const signedRequest = await sign("request", { requestSha256, permissionPolicySha256: binding.permissionPolicy.sha256 });
    await writeNew(join(artifactRoot, `${attemptId}.request.json`), Buffer.from(JSON.stringify({ request, evidenceRef: signedRequest.evidenceRef }) + "\n"));
    state = await append("dispatch", { type: "dispatch_intent", attemptId, requestSha256 });
    owner = await trace.measure("runner-owner", () => TaskExecutionOwner.acquireRecoverableVersioned(config.outputDir, ownerIdentity));
    await admit("runner-launch", async () => {
      await assertCheckout();
      await owner!.launching("implementer");
      launched = true;
      if (options.preparedWorktree) {
        const worktree = options.preparedWorktree, originalOwner = owner!, requestProof = originalReceipts.get("request")!;
        const originalReceipt = structuredClone(requestProof.receipt), expectedRequest = structuredClone(request);
        const requestFile = join(artifactRoot, `${attemptId}.request.json`);
        const requestBytes = Buffer.from(JSON.stringify({ request: expectedRequest, evidenceRef: requestProof.evidenceRef }) + "\n");
        const scope = Object.freeze({ ...ownerIdentity, requestSha256, invocationSha256: invocation.hash });
        const refresh = async () => {
          checkTime();
          await assertOriginalVersionedTaskExecutionOwner(originalOwner);
          const owned = readOriginalVersionedTaskExecutionOwner(originalOwner);
          if (normalized(owned.directory) !== normalized(config.outputDir) || !same(owned.identity, ownerIdentity))
            throw Error("Task runtime owner differs from original dispatch");
          const receipt = await proofs.readTaskExecutionReceipt(requestProof.evidenceRef);
          if (!same(receipt, originalReceipt) || receipt.action !== "request" || receipt.runId !== scope.runId ||
              receipt.configSha256 !== scope.configSha256 || receipt.bindingHash !== scope.bindingHash ||
              receipt.attemptId !== scope.attemptId || receipt.intentId !== scope.intentId ||
              !same(receipt.data, { requestSha256, permissionPolicySha256: binding.permissionPolicy.sha256 }) ||
              !(await canonicalFile(requestFile, 32_000)).equals(requestBytes)) throw Error("Original Task dispatch publication changed");
          const replay = await ledger.read(), attempt = replay.state?.attempts.at(-1);
          if (replay.state?.status !== "working" || !attempt || attempt.id !== attemptId || attempt.state !== "running" ||
              attempt.dispatch.intentId !== intentId || attempt.dispatch.requestSha256 !== requestSha256 ||
              !replay.events.some(event => event.key === intentId && event.action.type === "dispatch_intent" &&
                event.action.attemptId === attemptId && event.action.requestSha256 === requestSha256))
            throw Error("Task runtime original dispatch no longer active");
          const scheduled = (await scheduler.read()).state?.entries.find(entry => entry.work.id === work.id);
          if (!scheduled || scheduled.status !== "running" || scheduled.claimKey !== ownerIdentity.claimKey || !same(scheduled.work, work))
            throw Error("Task runtime scheduler claim changed");
          await assertOriginalVersionedTaskExecutionOwner(originalOwner);
          checkTime();
        };
        await assertPreparedTaskWorktreeUnchanged(worktree); await refresh(); await assertPreparedTaskWorktreeUnchanged(worktree);
        const fixedProviderSettings = codexTaskInvocationOptions(invocation);
        launchContext = createRuntimeLaunchContext({ worktree, scope, refresh, owner: originalOwner,
          configuredAccountRef: profile.accountRef,
          providerSettings: Object.freeze({ ...fixedProviderSettings,
            task: Object.freeze({ ...fixedProviderSettings.task }), promptSha256: invocation.promptSha256, deadline }) });
      }
      if (options.launch) provider = await options.launch(owner!, launchContext);
      else {
        if (process.platform !== "win32") throw Error("V2 Task requires contained Windows process launch");
        provider = await AppServerProcess.launchContained({ executable: config.adapterLaunch.executable, args: boundedAppServerArgs(true),
          cwd: config.checkout, env: subscriptionChildEnv(), stderrLimitBytes: 0 }, owner!.processTreeRoot);
      }
      // Retain and register the handle before the closing admission check so
      // rejection can still stop the contained process and record its exit.
      if (!provider.treeIdentity) throw Error("Task provider process containment unavailable");
      if (launchContext) {
        assertOriginalTaskRuntimeParticipant(provider, launchContext, options.preparedWorktree!);
        const context = runtimeLaunchContexts.get(launchContext);
        if (!context?.tree || !context.registered || context.exited || provider.pid !== context.tree.identity.rootPid ||
            !same(provider.treeIdentity, context.tree.identity)) throw Error("Task runtime process participant differs from original child");
      } else await owner!.started("implementer", provider.pid, provider.treeIdentity);
    });
    // Metadata has no thread/turn side effects. Authenticate this bounded group
    // once, with the same fresh opening/closing checks and native admission.
    // Check cancellation/deadline between RPCs so a late response cannot start
    // the next one. The independent account/admission gates below remain fresh.
    await admit("runner-provider-preparation", async () => {
      await trace.measure("runner-initialize", () => provider!.client.initialize());
      checkTime();
      if (launchContext) {
        const participant = provider!;
        assertOriginalTaskRuntimeParticipant(participant, launchContext, options.preparedWorktree!);
        runtimeAccount = await trace.measure("runner-account", () => participant.verifyAccount());
        checkTime();
        runtimePublication = await participant.publishAdmission(runtimeAccount);
        await originalAdmission(); checkTime();
      } else await trace.measure("runner-account", readAccount);
      const models = await trace.measure("runner-models", async () => {
        checkTime(); const value = await provider!.client.discoverModels(); checkTime(); return value;
      });
      assertTaskRolePinTrustedCatalog(binding.roles.implementer, [savedSetupCodexCatalog(models, new Date().toISOString(), profile.accountRef)]);
      checkTime();
    });
    await account();
    const adapter = new CodexTaskAdapter(provider!.client);
    const thread = await admit("runner-thread-start", async () => { await assertCheckout(); remotePossible = true; return adapter.startThread(invocation); });
    if (thread.rerouted || thread.resolvedModel !== profile.model || thread.modelProvider !== profile.providerId || thread.observedEffort === undefined ||
        profile.effort !== null && thread.observedEffort !== profile.effort)
      throw Error("Task effective settings unavailable or changed");
    state = await append("thread", { type: "bind_thread", attemptId, threadId: thread.threadId, ...await sign("thread", { threadId: thread.threadId }) });
    const accountRef = await account();
    const typedObservation = adapter.observeThread(accountRef);
    const observed = { providerId: thread.modelProvider, model: thread.resolvedModel, effort: thread.observedEffort, accountRef };
    state = await append("settings", { type: "observe_dispatch", attemptId, ...observed, ...await sign("settings", observed) });
    const requestProof = originalReceipts.get("request")!, threadProof = originalReceipts.get("thread")!, settingsProof = originalReceipts.get("settings")!;
    assertLegacyProviderInvocationEvidence(invocation, typedObservation,
      { request: requestProof.receipt, thread: threadProof.receipt, settings: settingsProof.receipt });
    const turnInvocation = createProviderTurnInvocation(invocation, thread.threadId);
    await account();
    const turnId = await admit("runner-turn-start", async () => {
      await assertCheckout();
      await writeNew(join(artifactRoot, `${attemptId}.provider-invocation.json`), Buffer.from(JSON.stringify({
        schema: "negi-task-provider-invocation-evidence/1", request: invocation, turnRequest: turnInvocation, observation: typedObservation,
        receipts: { request: requestProof.evidenceRef, thread: threadProof.evidenceRef, settings: settingsProof.evidenceRef },
      }) + "\n"));
      return adapter.startTurn(turnInvocation, prompt);
    });
    const turn = { threadId: thread.threadId, turnId };
    state = await append("turn", { type: "bind_provider", attemptId, ...turn, ...await sign("turn", turn) });
    // Settlement inspects an already terminal turn. Wait for the provider first;
    // an in-progress turn must not be mistaken for an unknown dispatch and stopped.
    const terminal = await boundedWait(admit("runner-wait", () => provider!.client.waitForTurn(turnId, Math.max(1, deadline - Date.now()))));
    const result = await boundedWait(admit("runner-wait-operations", () => provider!.client.waitForTurnOperations(turnId, Math.max(1, deadline - Date.now()))));
    if (result.turnId !== terminal.turnId || result.status !== terminal.status || result.finalText !== terminal.finalText)
      throw Error("Task terminal result changed during operation settlement");
    if (result.turnId !== turnId || result.status !== "completed" || result.finalText === null) throw Error("Task remote outcome unconfirmed");
    await account();
    const outputRef = await writeNew(join(artifactRoot, `${attemptId}.md`), Buffer.from(result.finalText));
    const observedUsage = usage(result, thread.threadId);
    const completion = { ...turn, outputRef, status: "completed", usageSha256: canonicalTaskBindingHash(observedUsage) };
    state = await append("completion", { type: "complete_attempt", attemptId, ...turn, outputRef, usage: observedUsage, ...await sign("completion", completion) });
    await stop();
    checkTime();
    await assertNoIgnored();
    const beforeVerification = await trace.measure("runner-capture-before", () => captureVersionedGitResult(config.checkout));
    const verificationAbort = new AbortController(), cancelVerification = () => verificationAbort.abort();
    const verificationTimer = setTimeout(cancelVerification, Math.max(1, deadline - Date.now()));
    options.signal?.addEventListener("abort", cancelVerification, { once: true });
    if (options.signal?.aborted) cancelVerification();
    let verification: Awaited<ReturnType<typeof verifyConfiguredCheckout>> | { outcome: "unknown"; evidenceRef: string };
    try { verification = await trace.measure("runner-verification", () => options.verify ? options.verify(owner!, verificationAbort.signal) : verifyConfiguredCheckout({ runId: config.runId,
      checkout: config.checkout, outputDir: config.outputDir, baseSha: binding.baseSha, allowedPaths: contract.scope!.allowedPaths,
      requiredVerification: contract.verification!, commands: config.verification, processOwner: owner }, verificationAbort.signal));
      // Cancellation cannot become a passing verification through a late result.
      if (verificationAbort.signal.aborted) throw Error("Task verification cancelled or expired");
    } finally { clearTimeout(verificationTimer); options.signal?.removeEventListener("abort", cancelVerification); }
    await assertNoIgnored();
    const verifiedResult = await trace.measure("runner-capture-after", () => captureVersionedGitResult(config.checkout));
    if (!same(beforeVerification, verifiedResult)) throw Error("Task result changed during fixed verification");
    const evidence = await sign("verification", verification);
    if (verification.outcome === "passed") await trace.measure("runner-publish-result", () => pinVersionedVerifiedResult(config, options.configSha256, state, verifiedResult, evidence.evidenceRef, proofs));
    state = await append("verification", { type: "verify", outcome: verification.outcome, evidenceRef: evidence.evidenceRef });
    if (verification.outcome === "unknown") throw Error("Task verification outcome unconfirmed");
    await trace.measure("runner-finish", () => finish(verification.outcome === "passed" ? "verified" : "failed", evidence.evidenceRef));
    return state;
  } catch (error) {
    // Diagnostics stay local and bounded: no provider error text/account/quota is copied.
    const unknownReason = error instanceof TaskWaitLimitError
      ? error.condition === "deadline" ? "Task time limit expired before completion confirmation" : "Task cancelled before completion confirmation"
      : "Task dispatch outcome or owned process exit unconfirmed";
    try { await stop(); } catch { /* preserve process guard and scheduler lease */ }
    try {
      const current = (await ledger.read()).state;
      if (current?.status === "working") {
        if (!remotePossible && owner && (!launched || provider && processEnded)) {
          const reason = launched ? "pre-turn-admission-or-capability-failed" : "pre-launch-admission-failed";
          const evidence = await sign("failure", { knownNoTurn: true, reasonCode: reason });
          state = await append("failure", { type: "fail_attempt", attemptId, reason, evidenceRef: evidence.evidenceRef });
          await finish("failed", evidence.evidenceRef, !launched);
          return state;
        }
        state = await append("unknown", { type: "provider_unknown", attemptId, reason: unknownReason });
      } else if (current?.status === "verifying") {
        const evidence = await sign("verification", { outcome: "unknown", evidenceRef: "runner:verification-unconfirmed" });
        state = await append("verification-unknown", { type: "verify", outcome: "unknown", evidenceRef: evidence.evidenceRef });
      } else if (current) state = current;
    } finally {
      await owner?.hold();
    }
    await scheduler.append(versionedTaskSchedulerEvent(work, `${config.runId}:unknown`, new Date().toISOString(),
      { type: "unknown", workId: work.id, reason: launched ? "Task execution requires explicit reconciliation" : "Task dispatch admission not durably completed" }));
    return state;
  } finally {
    if (launchContext) closeTaskRuntimeLaunchContext(launchContext);
  }
}
