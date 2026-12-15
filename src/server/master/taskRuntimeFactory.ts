// Trusted host composition only. Raw process, streams, arbitrary RPC, backend
// account IDs and model turns never leave this module.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { lstat, mkdir, realpath } from "node:fs/promises";
import { dirname, win32 } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { AppServerTransport } from "./appServerTransport.ts";
import { CodexAppServerClient, type AppServerClientConnectionHandlers, type CodexThreadOptions } from "./appServerClient.ts";
import { TaskProviderNotificationScope, isGlobalTaskProviderWarning } from "./taskProviderNotifications.ts";
import { parseAccountIdentityResponse, assertAccountInitialization, isPassiveInitializationNotice } from "./accountIdentityResponse.ts";
import { assertLocalCanonicalPath, pathsOverlap } from "./accountCandidatePaths.ts";
import { assertCredentialHomeBindingUnchanged, type CredentialHomeBinding } from "./credentialHomeBinding.ts";
import { TASK_RUNTIME_PROFILE, taskRuntimeLocation, verifyTaskRuntimePackage,
  assertTaskRuntimePackageUnchanged, type VerifiedTaskRuntimePackage } from "./taskRuntimePackage.ts";
import { captureWindowsTaskPathsBinding, assertWindowsTaskPathsBindingUnchanged,
  type WindowsTaskPathsBinding } from "./windowsTaskPaths.ts";
import { WINDOWS_ATTESTED_SUPERVISOR, windowsLaunchPathIdentity, type WindowsRootLaunchProof } from "./windowsRootAttestation.ts";
import { getWindowsTaskJobSource } from "./windowsTaskJobSource.ts";
import { WindowsProcessTree, observeWindowsRootLaunch, bindWindowsRootConnection,
  verifyWindowsRootConnection, revokeWindowsRootConnection, matchesProcessTreeReceipt,
  readProcessTreeExitEvidence, type WindowsRootConnectionLease, type ProcessTreeReceipt } from "./windowsProcessTree.ts";
import { isProtectedAccountReferenceAuthority, assertProtectedAccountCheckoutDisjoint,
  publishProtectedAccountAdmissionReceipt, readProtectedAccountAdmissionReceipt,
  type ProtectedAccountReferenceAuthority } from "../orchestration/protectedAccountReference.ts";
import { isSelectedAccountSource, prepareSelectedAccountRun, readPreparedSelectedAccountRun,
  releasePreparedSelectedAccountRun, assertSelectedSourceCheckoutDisjoint,
  type SelectedAccountSource, type PreparedSelectedAccountRun } from "../orchestration/selectedAccountSource.ts";
import { readPreparedTaskWorktree, assertPreparedTaskWorktreeClaimUnchanged, claimPreparedTaskWorktree,
  releasePreparedTaskWorktreeClaim, type PreparedTaskWorktree, type PreparedTaskWorktreeClaim } from "../orchestration/versionedTaskAuthority.ts";
import { readTaskRuntimeLaunchContext, bindTaskRuntimeLaunchContext, assertTaskRuntimeLaunchContextUnchanged,
  assertTaskRuntimeLaunchConfiguredAccount, publishTaskRuntimeLaunchAdmission, assertTaskRuntimeLaunchAdmissionUnchanged,
  registerTaskRuntimeLaunchProcess, recordTaskRuntimeLaunchExit,
  readTaskRuntimeLaunchProviderSettings,
  type TaskRuntimeLaunchContext, type VersionedTaskProcess, type VersionedTaskClient } from "../orchestration/versionedTaskRunner.ts";
import { parseTaskProviderAdmissionEvidence, type TaskProviderAdmissionEvidence } from "../orchestration/taskProviderAdmission.ts";
import { parseTaskProviderAdmissionReceiptReference } from "../orchestration/taskProviderAdmissionReceipt.ts";

const location = taskRuntimeLocation();
const profile = Object.freeze({ ...TASK_RUNTIME_PROFILE,
  supervisorSourceSha256: createHash("sha256").update(getWindowsTaskJobSource()).digest("hex"),
  rpcTimeoutMs: 12_000, stopTimeoutMs: 15_000, idleTimeoutMs: 30_000, initializationTimeoutMs: 60_000,
  accountVerificationTimeoutMs: 60_000, admissionPublicationTimeoutMs: 60_000,
  providerMaxLineBytes: 4 * 1024 * 1024,
});
const held = Object.freeze({ registered: false as const, executionEnabled: false as const,
  taskModelTurnsEnabled: false as const, accountProvenanceVerified: false as const, liveAdmissionConnected: false as const });

export interface HeldTaskRuntimeConnection {
  readonly schema: "negi-held-task-runtime-connection/1";
  readonly packageId: string; readonly sourceRef: string; readonly checkout: string;
  readonly rootProofSchema: "negi-windows-root-launch/4";
  readonly sameChildConnectionVerified: true;
  readonly originalDispatchContextBound: boolean;
  readonly registered: false; readonly executionEnabled: false; readonly taskModelTurnsEnabled: false;
  readonly accountProvenanceVerified: false; readonly liveAdmissionConnected: false;
}
export interface TaskRuntimeTermination {
  readonly schema: "negi-task-runtime-termination/1";
  readonly rootReceipt: Readonly<ProcessTreeReceipt>;
  readonly exitEvidenceSha256: string;
  readonly runtimeAndEvidenceRetained: true;
  readonly executionEnabled: false; readonly accountProvenanceVerified: false;
}
export interface TaskRuntimeSession {
  initialize(): Promise<HeldTaskRuntimeConnection>;
  verifyAccount(): Promise<TaskRuntimeAccountResult>;
  publishAdmission(result: TaskRuntimeAccountResult): Promise<TaskRuntimeAdmission>;
  stop(): Promise<TaskRuntimeTermination>;
}
/** Only this module's private same-child nonce path can issue these objects. */
export interface TaskRuntimeAccountResult { readonly schema: "negi-task-runtime-account-result/1" }
export interface TaskRuntimeAdmission { readonly schema: "negi-task-runtime-admission/1" }
export interface TaskRuntimeParticipant extends VersionedTaskProcess {
  readonly schema: "negi-task-runtime-participant/1";
  verifyAccount(): Promise<TaskRuntimeAccountResult>;
  publishAdmission(result: TaskRuntimeAccountResult): Promise<TaskRuntimeAdmission>;
}
export interface TaskRuntimeFactory {
  launch(worktree: PreparedTaskWorktree, context?: TaskRuntimeLaunchContext): Promise<TaskRuntimeSession>;
  launchParticipant(worktree: PreparedTaskWorktree, context: TaskRuntimeLaunchContext): Promise<TaskRuntimeParticipant>;
  inspect(): Readonly<{ closed: boolean; terminationUnconfirmed: boolean; activeSessions: number;
    pendingLaunch: boolean; retainedRuns: number; ownedWorktreeClaims: number; executionEnabled: false }>;
  stop(): Promise<void>;
}

type FactoryState = {
  source: SelectedAccountSource; authority: ProtectedAccountReferenceAuthority;
  closed: boolean; terminationUnconfirmed: boolean; retained: Set<PreparedSelectedAccountRun>;
  claims: Set<PreparedTaskWorktreeClaim>;
  abort: AbortController; active: Set<TaskRuntimeSession>; pending: Promise<TaskRuntimeSession> | null;
};
type Admission = {
  owner: FactoryState; worktree: PreparedTaskWorktree; claim: PreparedTaskWorktreeClaim;
  dispatch?: TaskRuntimeLaunchContext;
  prepared: PreparedSelectedAccountRun; namespace: string;
  home: CredentialHomeBinding; runtimePackage: VerifiedTaskRuntimePackage; binding: WindowsTaskPathsBinding;
  paths: Readonly<{ bootstrap: string; checkout: string; source: string; outputParent: string; runtime: string; evidence: string }>;
  args: readonly string[]; envSha256: string;
};
type Phase = "new" | "initializing" | "ready" | "verifying-account" | "publishing-admission" | "provider-io" | "stopping" | "stopped" | "invalid";
type SessionState = {
  session: TaskRuntimeSession; tree: WindowsProcessTree; client: BoundTaskClient; admission: Admission;
  phase: Phase; invalidated: boolean; timer: NodeJS.Timeout | null;
  receipt: Readonly<ProcessTreeReceipt> | null; stopPromise: Promise<TaskRuntimeTermination> | null;
  accountAttempted: boolean; accountResult: TaskRuntimeAccountResult | null; publishedAdmission: TaskRuntimeAdmission | null;
};
type AccountResultState = {
  session: SessionState; evidence: TaskProviderAdmissionEvidence; publicationId: string; invalid: boolean;
};
type PublishedAdmissionState = { session: SessionState; result: TaskRuntimeAccountResult; evidenceRef: string };
type ParticipantState = { participant: TaskRuntimeParticipant; client: VersionedTaskClient; session: SessionState };
type ProviderMethod = "discoverModels" | "startThread" | "startTurn" | "waitForTurn" | "waitForTurnOperations";
const factories = new WeakMap<object, FactoryState>();
const owners = new Map<string, TaskRuntimeFactory>();
const sessions = new WeakMap<object, SessionState>();
const admissions = new WeakMap<WindowsProcessTree, Admission>();
const accountResults = new WeakMap<object, AccountResultState>();
const publishedAdmissions = new WeakMap<object, PublishedAdmissionState>();
const participants = new WeakMap<object, ParticipantState>();
const participantClients = new WeakMap<object, ParticipantState>();

function originalFactory(value: unknown): FactoryState {
  const state = value !== null && typeof value === "object" ? factories.get(value) : undefined;
  if (!state) throw Error("Original Task runtime factory required");
  return state;
}
function originalSession(value: unknown): SessionState {
  const state = value !== null && typeof value === "object" ? sessions.get(value) : undefined;
  if (!state) throw Error("Original Task runtime session required");
  return state;
}
function assertOpen(owner: FactoryState): void {
  if (owner.closed || owner.terminationUnconfirmed || owner.abort.signal.aborted) throw Error("Task runtime factory unavailable");
}
function releaseOwnedClaim(owner: FactoryState, claim: PreparedTaskWorktreeClaim): void {
  releasePreparedTaskWorktreeClaim(claim);
  owner.claims.delete(claim);
}
function assertOwnedTree(tree: WindowsProcessTree, proof: WindowsRootLaunchProof): Admission {
  const admission = admissions.get(tree);
  if (!admission || tree.identity.schema !== "negi-windows-job/2" ||
      proof.schema !== "negi-windows-root-launch/4" || proof.envPolicy !== "credential-task-direct-sanitized-v1" ||
      proof.id !== tree.identity.id || proof.rootPid !== tree.identity.rootPid || proof.supervisorPid !== tree.identity.supervisorPid ||
      proof.imageSha256 !== profile.imageSha256 || proof.imageSizeBytes !== profile.imageSizeBytes ||
      windowsLaunchPathIdentity(proof.imagePath) !== windowsLaunchPathIdentity(location.executable) ||
      proof.abi !== profile.abi || proof.descriptor !== profile.descriptor || !isDeepStrictEqual(proof.args, admission.args) ||
      proof.envSha256 !== admission.envSha256 || proof.parentPid !== process.pid ||
      windowsLaunchPathIdentity(proof.cwd) !== windowsLaunchPathIdentity(admission.paths.bootstrap) ||
      proof.helperSha256 !== WINDOWS_ATTESTED_SUPERVISOR.sha256 || proof.supervisorSourceSha256 !== profile.supervisorSourceSha256 ||
      !isDeepStrictEqual(proof.credentialPin, admission.home.credentialPin) ||
      !isDeepStrictEqual(proof.taskPaths, admission.binding.taskPaths)) throw Error("Task root admission invalid");
  return admission;
}
async function assertSources(admission: Admission, observedAccountRef?: string): Promise<void> {
  if (admission.dispatch && observedAccountRef !== undefined)
    await assertTaskRuntimeLaunchConfiguredAccount(admission.dispatch, admission.worktree, admission.claim, observedAccountRef);
  else if (admission.dispatch) await assertTaskRuntimeLaunchContextUnchanged(admission.dispatch, admission.worktree, admission.claim);
  else if (observedAccountRef !== undefined) throw Error("Task account verification requires original dispatch");
  else await assertPreparedTaskWorktreeClaimUnchanged(admission.worktree, admission.claim);
  await assertProtectedAccountCheckoutDisjoint(admission.owner.authority, admission.paths.checkout);
  await assertSelectedSourceCheckoutDisjoint(admission.owner.source, admission.paths.checkout);
  await admission.owner.source.assertUnchanged();
  await admission.owner.authority.assertUnchanged();
  await assertCredentialHomeBindingUnchanged(admission.home, admission.namespace,
    [admission.paths.outputParent, admission.paths.bootstrap]);
  await assertWindowsTaskPathsBindingUnchanged(admission.binding);
  await assertTaskRuntimePackageUnchanged(admission.runtimePackage);
  await assertPackageCheckoutDisjoint(admission.paths.checkout, admission.runtimePackage);
}

// Both inputs have already been authenticated by their original owners. Use
// the fixed package namespace, never a caller-supplied protected-roots list.
async function assertPackageCheckoutDisjoint(checkout: string, runtimePackage: VerifiedTaskRuntimePackage): Promise<void> {
  if (pathsOverlap(checkout, location.packageRoot)) throw Error("Task checkout overlaps runtime package");
  const packageRoot = runtimePackage.directories.find(row => windowsLaunchPathIdentity(row.path) === windowsLaunchPathIdentity(location.packageRoot));
  if (!packageRoot) throw Error("Task runtime package root unavailable");
  let leafIdentity = "";
  for (let current = checkout, depth = 0;; depth++) {
    if (depth >= 128) throw Error("Task checkout ancestry too deep");
    const info = await lstat(current, { bigint: true });
    if (!info.isDirectory() || info.isSymbolicLink() || windowsLaunchPathIdentity(await realpath(current)) !== windowsLaunchPathIdentity(current))
      throw Error("Task checkout directory alias rejected");
    const identity = [info.dev, info.ino, info.mode].join(":");
    if (!depth) leafIdentity = identity;
    if (identity === packageRoot.identity) throw Error("Task checkout overlaps physical runtime package");
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  if (runtimePackage.directories.some(row => row.identity === leafIdentity)) throw Error("Task checkout contains physical runtime package");
}

/** The exact child streams and live /4 lease stay private for the whole session. */
class BoundTaskClient {
  #lease: WindowsRootConnectionLease;
  #transport: AppServerTransport | null = null;
  #closed = false;
  #stderrBytes = 0;
  #identityAttempted = false;
  #identityRpcRequested = false;
  #verifiedAccountRef: string | null = null;
  #initialization: unknown = null;
  #codec: CodexAppServerClient | null = null;
  #codecHandlers: AppServerClientConnectionHandlers | null = null;
  #providerGuard: (() => Promise<void>) | null = null;
  #providerActive: (() => boolean) | null = null;
  #notices = new TaskProviderNotificationScope();
  constructor(private readonly tree: WindowsProcessTree, onClose: () => void) {
    const proof = observeWindowsRootLaunch(tree);
    if (!proof) throw Error("Task root unavailable");
    assertOwnedTree(tree, proof);
    this.#lease = bindWindowsRootConnection(tree, this, tree.child.stdout, tree.child.stdin);
    const invalidate = () => {
      this.#closed = true; revokeWindowsRootConnection(this.#lease, this);
      this.#codecHandlers?.onClose(Error("Task runtime connection closed")); onClose();
    };
    this.#transport = new AppServerTransport(tree.child.stdout, tree.child.stdin, {
      timeoutMs: profile.rpcTimeoutMs, maxLineBytes: profile.modelTurnsEnabled ? profile.providerMaxLineBytes : 8192, onClose: invalidate,
      onUnknownMessage: () => this.close(), onServerRequest: () => this.close(),
      onNotification: (method, params) => this.notification(method, params),
    });
    if (this.#closed) this.#transport.close(Error("Task connection closed during binding"));
    tree.child.stderr.on("data", (chunk: Buffer | string) => {
      this.#stderrBytes += Buffer.isBuffer(chunk) ? chunk.length : Buffer.byteLength(chunk);
      if (this.#stderrBytes > 65_536) this.close();
    });
    tree.child.stderr.on("error", () => this.close());
  }
  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    revokeWindowsRootConnection(this.#lease, this);
    this.#transport?.close(Error("Task runtime connection closed"));
  }
  get identityRpcRequested(): boolean { return this.#identityRpcRequested; }
  get stderrBytes(): number { return this.#stderrBytes; }
  bindProvider(guard: () => Promise<void>, active: () => boolean): void {
    if (this.#providerGuard || this.#closed) throw Error("Task provider connection already consumed");
    this.#providerGuard = guard; this.#providerActive = active;
  }
  private notification(method: string, params: unknown): void {
    if (isPassiveInitializationNotice(method, params)) return;
    if (!this.#providerActive?.() || !this.#codecHandlers || !this.#codec) {
      // The native router can send a global warning after initialize but before
      // this host has an account admission or codec. Discard only fixed data;
      // it cannot establish readiness, an account result or provider authority.
      if (isGlobalTaskProviderWarning(method, params)) return;
      this.close(); return;
    }
    // This native metadata notice has no thread/turn identity. It is never
    // forwarded, persisted or treated as account or Task authority.
    if (method === "account/rateLimits/updated" && params && typeof params === "object" && !Array.isArray(params) &&
        Object.keys(params).join() === "rateLimits" && (params as Record<string, unknown>).rateLimits !== null &&
        typeof (params as Record<string, unknown>).rateLimits === "object" && !Array.isArray((params as Record<string, unknown>).rateLimits)) return;
    try { this.deliver(this.#notices.receive(method, params)); } catch { this.close(); }
  }
  private deliver(notices: readonly Readonly<{ method: string; params: unknown }>[]): void {
    for (const notice of notices) {
      if (this.#closed || !this.#providerActive?.() || !this.#codecHandlers || !this.#codec) throw Error("Task notification admission unavailable");
      this.#codecHandlers.onNotification(notice.method, notice.params);
      if (this.#codec.dispatchBlocked) throw Error("Task notification requires reconciliation");
    }
  }
  private codec(): CodexAppServerClient {
    if (this.#codec) return this.#codec;
    const owner = this;
    this.#codec = CodexAppServerClient.fromConnection(handlers => {
      owner.#codecHandlers = handlers;
      return Object.freeze({
        async request(method: string, params: unknown): Promise<unknown> {
          // Initialize the reused codec from this child's already authenticated
          // handshake. No second parser or second initialize RPC is created.
          if (method === "initialize" && owner.#initialization !== null) return structuredClone(owner.#initialization);
          if (!profile.modelTurnsEnabled || !["model/list", "thread/start", "turn/start"].includes(method) || !owner.#providerGuard || !owner.#transport)
            throw Error("Task runtime provider operation held");
          await owner.#providerGuard();
          const result = await owner.#transport.request(method, params);
          await owner.#providerGuard();
          return result;
        },
        notify(method: string, params: unknown) {
          if (method !== "initialized" || owner.#initialization === null || !isDeepStrictEqual(params, {})) throw Error("Task codec notification unavailable");
        },
        respond() { owner.close(); throw Error("Task host server requests are held"); },
        rejectServerRequest() { owner.close(); throw Error("Task host server requests are held"); },
        close() { owner.close(); },
        get pendingCount() { return owner.#transport?.pendingCount ?? 0; },
      });
    });
    return this.#codec;
  }
  async providerMethod<K extends ProviderMethod>(method: K, args: Parameters<CodexAppServerClient[K]>): Promise<Awaited<ReturnType<CodexAppServerClient[K]>>> {
    if (!profile.modelTurnsEnabled || this.#closed || !this.#providerGuard) throw Error("Task runtime provider operation held");
    const codec = this.codec(); await codec.initialize();
    if (method === "startThread") this.#notices.beginThread();
    if (method === "startTurn") this.#notices.beginTurn();
    const value = await Reflect.apply(codec[method], codec, args) as Awaited<ReturnType<CodexAppServerClient[K]>>;
    // Native lifecycle frames can follow the RPC response in the same chunk.
    // Drain only after the reused codec has accepted that response's identity.
    if (method === "startThread") this.deliver(this.#notices.acceptThread(codec.currentThread!.threadId));
    if (method === "startTurn") this.deliver(this.#notices.acceptTurn(value as string));
    return value;
  }
  async renew(observedAccountRef?: string): Promise<void> {
    try {
      if (this.#closed) throw Error();
      const proof = await verifyWindowsRootConnection(this.#lease, this, this.tree.child.stdout, this.tree.child.stdin);
      if (!proof) throw Error();
      await assertSources(assertOwnedTree(this.tree, proof), observedAccountRef);
      if (this.#closed) throw Error();
    } catch { this.close(); throw Error("Task runtime connection verification failed"); }
  }
  async initialize(): Promise<void> {
    try {
      await this.renew();
      if (!this.#transport) throw Error();
      const result = await this.#transport.request("initialize", {
        clientInfo: { name: "negi_task_runtime", version: "26" }, capabilities: { experimentalApi: false },
      });
      const admission = admissions.get(this.tree);
      if (!admission) throw Error();
      assertAccountInitialization(result, profile.descriptor, admission.paths.runtime);
      await this.renew();
      this.#transport.notify("initialized", {});
      await this.renew();
      this.#initialization = structuredClone(result);
    } catch { this.close(); throw Error("Task runtime initialization failed"); }
  }
  async verifyAccountReference(): Promise<string> {
    if (this.#identityAttempted) throw Error("Task account identity already consumed");
    this.#identityAttempted = true;
    try {
      const admission = admissions.get(this.tree);
      if (!admission?.dispatch) throw Error();
      // Reject a selected account that differs from the signed Task before
      // requesting any backend observation. The nonce is never caller input.
      await this.renew(admission.owner.source.accountRef);
      if (!this.#transport || this.#closed) throw Error();
      const nonce = randomBytes(32).toString("hex");
      this.#identityRpcRequested = true;
      const accountId = parseAccountIdentityResponse(await this.#transport.request("account/identity/read", { nonce }), nonce);
      const accountRef = await admission.owner.authority.derive("openai", accountId);
      if (accountRef !== admission.owner.source.accountRef) throw Error();
      await this.renew(accountRef);
      if (this.#closed) throw Error();
      this.#verifiedAccountRef = accountRef;
      return accountRef;
    } catch { this.close(); throw Error("Task runtime account verification failed"); }
  }
  async renewAccount(accountRef: string): Promise<void> {
    if (!this.#verifiedAccountRef || this.#verifiedAccountRef !== accountRef) throw Error("Task account result unavailable");
    await this.renew(accountRef);
  }
}

function originalAccountResult(value: unknown): AccountResultState {
  const state = value !== null && typeof value === "object" ? accountResults.get(value) : undefined;
  if (!state || state.invalid || state.session.accountResult !== value || state.session.invalidated ||
      state.session.admission.owner.closed || state.session.admission.owner.abort.signal.aborted ||
      state.session.phase !== "ready" && state.session.phase !== "publishing-admission" && state.session.phase !== "provider-io")
    throw Error("Original live Task runtime account result required");
  return state;
}
/** Original-capability metadata only. This synchronous snapshot performs no
 * freshness check and cannot replace a live admission or receipt verification. */
export function snapshotOriginalTaskRuntimeAccountEvidence(result: TaskRuntimeAccountResult, context: TaskRuntimeLaunchContext,
  worktree: PreparedTaskWorktree, claim: PreparedTaskWorktreeClaim) {
  if (arguments.length !== 4) throw Error("Task account snapshot requires four original capabilities");
  const owned = originalAccountResult(result), state = owned.session, admission = state.admission;
  try {
    if (admission.dispatch !== context || admission.worktree !== worktree || admission.claim !== claim) throw Error();
    readTaskRuntimeLaunchProviderSettings(context, worktree, claim);
    return Object.freeze({ evidence: parseTaskProviderAdmissionEvidence(owned.evidence), publicationId: owned.publicationId });
  } catch { owned.invalid = true; invalidate(state); throw Error("Task runtime account result invalidated"); }
}
/** Internal host composition seam. The returned copy is serialized evidence,
 * never a replacement for the original result or its live child connection. */
export async function readOriginalTaskRuntimeAccountEvidence(result: TaskRuntimeAccountResult, context: TaskRuntimeLaunchContext,
  worktree: PreparedTaskWorktree, claim: PreparedTaskWorktreeClaim) {
  if (arguments.length !== 4) throw Error("Task account evidence requires four original capabilities");
  const owned = originalAccountResult(result), state = owned.session, admission = state.admission;
  try {
    if (admission.dispatch !== context || admission.worktree !== worktree || admission.claim !== claim) throw Error();
    await state.client.renewAccount(owned.evidence.observedAccountRef);
    originalAccountResult(result);
    return Object.freeze({ evidence: owned.evidence, publicationId: owned.publicationId });
  } catch { owned.invalid = true; invalidate(state); throw Error("Task runtime account result invalidated"); }
}
/** Only the original same-child result selects this signer, namespace and
 * publication identity. Signed data alone grants no live admission. */
export async function publishOriginalTaskRuntimeAccountReceipt(result: TaskRuntimeAccountResult, context: TaskRuntimeLaunchContext,
  worktree: PreparedTaskWorktree, claim: PreparedTaskWorktreeClaim) {
  if (arguments.length !== 4) throw Error("Task account publication requires four original capabilities");
  const owned = originalAccountResult(result), state = owned.session;
  try {
    const first = await readOriginalTaskRuntimeAccountEvidence(result, context, worktree, claim);
    const evidence = first.evidence;
    const saved = await publishProtectedAccountAdmissionReceipt(state.admission.owner.authority, evidence,
      { task: evidence.task, selection: evidence.selection, process: evidence.process }, first.publicationId);
    const second = await readOriginalTaskRuntimeAccountEvidence(result, context, worktree, claim);
    if (second.publicationId !== first.publicationId || !isDeepStrictEqual(second.evidence, evidence) ||
        !isDeepStrictEqual(saved.receipt.evidence, evidence)) throw Error();
    return saved;
  } catch { owned.invalid = true; invalidate(state); throw Error("Task runtime account publication invalidated"); }
}
export async function readOriginalTaskRuntimeAccountReceipt(result: TaskRuntimeAccountResult, context: TaskRuntimeLaunchContext,
  worktree: PreparedTaskWorktree, claim: PreparedTaskWorktreeClaim, evidenceRef: string) {
  if (arguments.length !== 5) throw Error("Task account receipt read requires five original capabilities");
  const owned = originalAccountResult(result), state = owned.session;
  try {
    if (parseTaskProviderAdmissionReceiptReference(evidenceRef).id !== owned.publicationId) throw Error();
    const first = await readOriginalTaskRuntimeAccountEvidence(result, context, worktree, claim), evidence = first.evidence;
    const receipt = await readProtectedAccountAdmissionReceipt(state.admission.owner.authority, evidenceRef,
      { task: evidence.task, selection: evidence.selection, process: evidence.process });
    const second = await readOriginalTaskRuntimeAccountEvidence(result, context, worktree, claim);
    if (second.publicationId !== first.publicationId || !isDeepStrictEqual(second.evidence, evidence) ||
        !isDeepStrictEqual(receipt.evidence, evidence)) throw Error();
    return Object.freeze({ receipt, evidence: second.evidence, publicationId: second.publicationId });
  } catch { owned.invalid = true; invalidate(state); throw Error("Task runtime account receipt invalidated"); }
}
export function inspectTaskRuntimeAccountResult(result: TaskRuntimeAccountResult) {
  if (arguments.length !== 1) throw Error("Task account inspection requires one original result");
  const state = originalAccountResult(result);
  return Object.freeze({ schema: "negi-task-runtime-account-diagnostic/1" as const, diagnosticOnly: true as const,
    sameChildAccountResponseObserved: true as const, signedAdmissionPublished: state.session.publishedAdmission !== null, ...held });
}
export async function assertTaskRuntimeAdmissionUnchanged(value: TaskRuntimeAdmission): Promise<void> {
  if (arguments.length !== 1) throw Error("Task admission verification requires one original publication");
  const state = value !== null && typeof value === "object" ? publishedAdmissions.get(value) : undefined;
  if (!state || state.session.publishedAdmission !== value) throw Error("Original Task runtime admission required");
  const result = originalAccountResult(state.result), admission = state.session.admission;
  try {
    if (result.session !== state.session || !admission.dispatch) throw Error();
    await assertTaskRuntimeLaunchAdmissionUnchanged(admission.dispatch, admission.worktree, admission.claim, state.result, state.evidenceRef);
    originalAccountResult(state.result);
  } catch { result.invalid = true; invalidate(state.session); throw Error("Task runtime admission invalidated"); }
}

function originalParticipant(value: unknown): ParticipantState {
  const state = value !== null && typeof value === "object" ? participants.get(value) : undefined;
  if (!state) throw Error("Original Task runtime participant required");
  return state;
}
function originalParticipantClient(value: unknown): ParticipantState {
  const state = value !== null && typeof value === "object" ? participantClients.get(value) : undefined;
  if (!state) throw Error("Original Task runtime participant client required");
  return state;
}
export function inspectTaskRuntimeParticipant(value: TaskRuntimeParticipant) {
  if (arguments.length !== 1) throw Error("Task participant inspection requires one original participant");
  const owned = originalParticipant(value);
  return Object.freeze({ ...inspectTaskRuntimeSession(owned.session.session), schema: "negi-task-runtime-participant-diagnostic/1" as const,
    originalFactoryParticipant: true as const, legacyRawAccountMethodExposed: false as const });
}
/** Identity check only; live native/source/signed checks occur through the
 * original admission assertion before and after provider operations. */
export function assertOriginalTaskRuntimeParticipant(value: unknown, context: TaskRuntimeLaunchContext,
  worktree: PreparedTaskWorktree): asserts value is TaskRuntimeParticipant {
  if (arguments.length !== 3) throw Error("Task participant assertion requires three original capabilities");
  const owned = originalParticipant(value), state = owned.session, admission = state.admission;
  try {
    if (admission.dispatch !== context || admission.worktree !== worktree || state.invalidated ||
        admission.owner.closed || admission.owner.abort.signal.aborted || state.phase === "invalid" || state.phase === "stopped" || state.phase === "stopping") throw Error();
    readTaskRuntimeLaunchContext(context, worktree);
  } catch { invalidate(state); throw Error("Task runtime participant invalidated"); }
}
function participantAdmission(owned: ParticipantState, result: TaskRuntimeAccountResult, publication: TaskRuntimeAdmission): void {
  const account = originalAccountResult(result), published = publishedAdmissions.get(publication);
  if (account.session !== owned.session || published?.session !== owned.session || published.result !== result ||
      owned.session.publishedAdmission !== publication) throw Error("Original matching Task participant admission required");
}
export async function assertTaskRuntimeParticipantAdmission(value: unknown, result: TaskRuntimeAccountResult, publication: TaskRuntimeAdmission,
  context: TaskRuntimeLaunchContext, worktree: PreparedTaskWorktree): Promise<void> {
  if (arguments.length !== 5) throw Error("Task participant admission requires five original capabilities");
  const owned = originalParticipant(value);
  try {
    assertOriginalTaskRuntimeParticipant(value, context, worktree);
    participantAdmission(owned, result, publication);
    await assertTaskRuntimeAdmissionUnchanged(publication);
    assertOriginalTaskRuntimeParticipant(value, context, worktree);
    participantAdmission(owned, result, publication);
  } catch { invalidate(owned.session); throw Error("Task runtime participant admission invalidated"); }
}
function participantHasAdmission(owned: ParticipantState): boolean {
  const state = owned.session;
  try {
    if (!state.accountResult || !state.publishedAdmission || !state.admission.dispatch) return false;
    assertOriginalTaskRuntimeParticipant(owned.participant, state.admission.dispatch, state.admission.worktree);
    participantAdmission(owned, state.accountResult, state.publishedAdmission); return true;
  } catch { return false; }
}
async function renewParticipantAdmission(owned: ParticipantState): Promise<void> {
  const state = owned.session, admission = state.admission;
  if (!state.accountResult || !state.publishedAdmission || !admission.dispatch) throw Error("Original Task participant admission required");
  await assertTaskRuntimeParticipantAdmission(owned.participant, state.accountResult, state.publishedAdmission, admission.dispatch, admission.worktree);
}
function participantSettings(owned: ParticipantState) {
  const admission = owned.session.admission;
  if (!admission.dispatch) throw Error("Original Task participant dispatch required");
  assertOriginalTaskRuntimeParticipant(owned.participant, admission.dispatch, admission.worktree);
  return readTaskRuntimeLaunchProviderSettings(admission.dispatch, admission.worktree, admission.claim);
}
async function participantOperation<K extends ProviderMethod>(owned: ParticipantState, method: K,
  args: Parameters<CodexAppServerClient[K]>): Promise<Awaited<ReturnType<CodexAppServerClient[K]>>> {
  const state = owned.session, settings = participantSettings(owned);
  if (!state.accountResult || !state.publishedAdmission) throw Error("Original Task participant admission required");
  participantAdmission(owned, state.accountResult, state.publishedAdmission);
  // The fixed v24 image remains held. No caller, JSON, callback or environment
  // option can enable model RPCs; a later reviewed image/profile is required.
  if (!profile.modelTurnsEnabled) throw Error("Task runtime model execution held by fixed package profile");
  if (state.phase !== "ready") throw Error("Task participant operation already pending or unavailable");
  state.phase = "provider-io"; clearTimer(state);
  state.timer = setTimeout(() => invalidate(state), Math.max(1, settings.deadline - Date.now()));
  try {
    await renewParticipantAdmission(owned);
    const value = await state.client.providerMethod(method, args);
    await renewParticipantAdmission(owned);
    if (state.phase !== "provider-io" || state.invalidated) throw Error();
    ready(state); return value;
  } catch { invalidate(state); try { await stopSession(state); } catch {} throw Error("Task runtime provider operation unavailable"); }
}
function taskData(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value)) || Reflect.ownKeys(value).length !== keys.length) throw Error("Fixed Task provider arguments required");
  const result = Object.create(null) as Record<string, unknown>;
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) throw Error("Fixed Task provider data required");
    result[key] = descriptor.value;
  }
  return result;
}
function fixedThreadOptions(owned: ParticipantState, input: unknown): CodexThreadOptions {
  const settings = participantSettings(owned), value = taskData(input, ["cwd", "model", "sandbox", "task"]), task = taskData(value.task, ["providerId", "effort"]);
  if (value.cwd !== settings.cwd || value.model !== settings.model || value.sandbox !== settings.sandbox ||
      task.providerId !== settings.task.providerId || task.effort !== settings.task.effort) throw Error("Task provider settings differ from original signed invocation");
  return Object.freeze({ cwd: settings.cwd, model: settings.model, sandbox: settings.sandbox, task: Object.freeze({ ...settings.task }) });
}
function fixedWait(owned: ParticipantState, turnId: string, timeoutMs: number): [string, number] {
  const settings = participantSettings(owned);
  if (typeof turnId !== "string" || !turnId || turnId.length > 200 || /[\0\r\n]/.test(turnId) || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1)
    throw Error("Task provider wait arguments invalid");
  return [turnId, Math.max(1, Math.min(timeoutMs, settings.deadline - Date.now()))];
}
function createParticipant(session: TaskRuntimeSession): TaskRuntimeParticipant {
  const state = originalSession(session), admission = state.admission;
  if (!admission.dispatch) throw Error("Original Task participant dispatch required");
  const client: VersionedTaskClient = Object.freeze({
    async initialize(this: VersionedTaskClient) {
      if (arguments.length) throw Error("Task participant initialization takes no overrides");
      await originalParticipantClient(this).session.session.initialize();
    },
    async discoverModels(this: VersionedTaskClient) {
      if (arguments.length) throw Error("Task participant model discovery takes no overrides");
      return participantOperation(originalParticipantClient(this), "discoverModels", []);
    },
    async startThread(this: VersionedTaskClient, options: CodexThreadOptions) {
      if (arguments.length !== 1) throw Error("Task participant thread arguments invalid");
      const owned = originalParticipantClient(this);
      return participantOperation(owned, "startThread", [fixedThreadOptions(owned, options)]);
    },
    async startTurn(this: VersionedTaskClient, text: string, effort: string | null) {
      if (arguments.length !== 2) throw Error("Task participant turn arguments invalid");
      const owned = originalParticipantClient(this), settings = participantSettings(owned);
      if (typeof text !== "string" || createHash("sha256").update(text).digest("hex") !== settings.promptSha256 || effort !== settings.task.effort)
        throw Error("Task provider prompt or effort differs from original signed invocation");
      return participantOperation(owned, "startTurn", [text, effort]);
    },
    async waitForTurn(this: VersionedTaskClient, turnId: string, timeoutMs: number) {
      if (arguments.length !== 2) throw Error("Task participant wait arguments invalid");
      const owned = originalParticipantClient(this);
      return participantOperation(owned, "waitForTurn", fixedWait(owned, turnId, timeoutMs));
    },
    async waitForTurnOperations(this: VersionedTaskClient, turnId: string, timeoutMs: number) {
      if (arguments.length !== 2) throw Error("Task participant settlement arguments invalid");
      const owned = originalParticipantClient(this);
      return participantOperation(owned, "waitForTurnOperations", fixedWait(owned, turnId, timeoutMs));
    },
  });
  const participant: TaskRuntimeParticipant = Object.freeze({ schema: "negi-task-runtime-participant/1" as const,
    client, pid: state.tree.identity.rootPid, treeIdentity: Object.freeze({ ...state.tree.identity }),
    async verifyAccount(this: TaskRuntimeParticipant) {
      if (arguments.length) throw Error("Task participant account verification takes no overrides");
      return originalParticipant(this).session.session.verifyAccount();
    },
    async publishAdmission(this: TaskRuntimeParticipant, result: TaskRuntimeAccountResult) {
      if (arguments.length !== 1) throw Error("Task participant publication requires one original result");
      return originalParticipant(this).session.session.publishAdmission(result);
    },
    async stop(this: TaskRuntimeParticipant) {
      if (arguments.length) throw Error("Task participant stop takes no overrides");
      const owned = originalParticipant(this), end = await owned.session.session.stop();
      return { code: end.rootReceipt.rootCode, signal: null, error: null, stderrBytes: owned.session.client.stderrBytes, treeReceipt: end.rootReceipt };
    },
  });
  const owned = { participant, client, session: state };
  participants.set(participant, owned); participantClients.set(client, owned);
  state.client.bindProvider(() => renewParticipantAdmission(owned), () => participantHasAdmission(owned));
  assertOriginalTaskRuntimeParticipant(participant, admission.dispatch, admission.worktree);
  return participant;
}

function invalidateAccount(state: SessionState): void {
  if (state.accountResult) {
    const account = accountResults.get(state.accountResult);
    if (account) account.invalid = true;
  }
}
function ready(state: SessionState): void {
  if (state.invalidated || state.admission.owner.closed || state.admission.owner.abort.signal.aborted ||
      state.phase === "invalid" || state.phase === "stopping" || state.phase === "stopped") throw Error("Task runtime session unavailable");
  state.phase = "ready"; armSessionTimer(state, profile.idleTimeoutMs);
}
/** Local authority/source checks belong to the immutable original Task budget.
 * Wire requests retain the transport's separate 12-second timeout. Passive
 * sessions without a dispatch retain their bounded inspection phase limits. */
function armSessionTimer(state: SessionState, passiveTimeoutMs: number): void {
  clearTimer(state);
  const admission = state.admission;
  const remaining = admission.dispatch ?
    readTaskRuntimeLaunchProviderSettings(admission.dispatch, admission.worktree, admission.claim).deadline - Date.now() : passiveTimeoutMs;
  if (!Number.isSafeInteger(remaining) || remaining <= 0) throw Error("Task runtime deadline expired");
  state.timer = setTimeout(() => invalidate(state), remaining);
}

function clearTimer(state: SessionState): void {
  if (state.timer) clearTimeout(state.timer);
  state.timer = null;
}
function invalidate(state: SessionState): void {
  invalidateAccount(state);
  if (state.phase === "stopping" || state.phase === "stopped") return;
  state.invalidated = true; state.phase = "invalid"; clearTimer(state); state.client.close();
  void stopSession(state).catch(() => {});
}
async function confirmedExit(tree: WindowsProcessTree, evidence: string): Promise<{
  receipt: Readonly<ProcessTreeReceipt>; sha256: string;
}> {
  const receipt = await tree.stop(profile.stopTimeoutMs), exit = await tree.exited;
  if (tree.identity.schema !== "negi-windows-job/2" || receipt.schema !== "negi-windows-job/2" ||
      exit.error || exit.code !== 0 || !matchesProcessTreeReceipt(tree.identity, receipt) || receipt.activeProcesses !== 0)
    throw Error("Task runtime termination unconfirmed");
  const durable = await readProcessTreeExitEvidence(evidence, tree.identity);
  if (!durable || !isDeepStrictEqual(durable.receipt, receipt)) throw Error("Task runtime exit evidence unavailable");
  return { receipt: Object.freeze({ ...receipt }), sha256: durable.sha256 };
}
function stopSession(state: SessionState): Promise<TaskRuntimeTermination> {
  if (state.stopPromise) return state.stopPromise;
  invalidateAccount(state);
  state.phase = "stopping"; clearTimer(state); state.client.close();
  state.stopPromise = (async () => {
    try {
      const exit = await confirmedExit(state.tree, state.admission.paths.evidence);
      state.receipt = exit.receipt;
      state.admission.owner.active.delete(state.session);
      // Task runtime/history and native signed evidence are retained, including
      // on a failed admission. Account-observation cleanup must not delete them.
      await assertSources(state.admission);
      if (state.admission.dispatch) await recordTaskRuntimeLaunchExit(state.admission.dispatch, state.admission.worktree,
        state.admission.claim, state.tree, exit.receipt);
      releaseOwnedClaim(state.admission.owner, state.admission.claim);
      state.phase = state.invalidated ? "invalid" : "stopped";
      return Object.freeze({ schema: "negi-task-runtime-termination/1" as const, rootReceipt: exit.receipt,
        exitEvidenceSha256: exit.sha256, runtimeAndEvidenceRetained: true as const,
        executionEnabled: false as const, accountProvenanceVerified: false as const });
    } catch {
      state.phase = "invalid";
      if (!state.receipt) state.admission.owner.terminationUnconfirmed = true;
      throw Error("Task runtime termination verification failed");
    }
  })();
  return state.stopPromise;
}
const sessionMethods = {
  async initialize(this: TaskRuntimeSession): Promise<HeldTaskRuntimeConnection> {
    const state = originalSession(this);
    if (arguments.length || state.phase !== "new") throw Error("Task runtime session unavailable or initialized");
    state.phase = "initializing";
    try {
      armSessionTimer(state, profile.initializationTimeoutMs);
      await state.client.initialize();
      if (state.phase !== "initializing" || state.invalidated || state.admission.owner.closed) throw Error();
      ready(state);
      return Object.freeze({ schema: "negi-held-task-runtime-connection/1" as const,
        packageId: profile.packageId, sourceRef: state.admission.owner.source.sourceRef, checkout: state.admission.paths.checkout,
        originalDispatchContextBound: state.admission.dispatch !== undefined,
        rootProofSchema: "negi-windows-root-launch/4" as const, sameChildConnectionVerified: true as const, ...held });
    } catch { invalidate(state); try { await stopSession(state); } catch {} throw Error("Task runtime initialization unavailable"); }
  },
  async verifyAccount(this: TaskRuntimeSession): Promise<TaskRuntimeAccountResult> {
    const state = originalSession(this);
    if (arguments.length || state.phase !== "ready" || state.accountAttempted || !state.admission.dispatch)
      throw Error("Task account verification unavailable or already consumed");
    state.accountAttempted = true; state.phase = "verifying-account";
    try {
      armSessionTimer(state, profile.accountVerificationTimeoutMs);
      const accountRef = await state.client.verifyAccountReference(), admission = state.admission;
      if (state.phase !== "verifying-account" || state.invalidated || !admission.dispatch) throw Error();
      const proof = observeWindowsRootLaunch(state.tree), scope = readTaskRuntimeLaunchContext(admission.dispatch, admission.worktree);
      if (!proof || state.tree.identity.schema !== "negi-windows-job/2") throw Error();
      assertOwnedTree(state.tree, proof);
      const { runId, configSha256, bindingHash, claimKey, attemptId, intentId, requestSha256 } = scope;
      const evidence = parseTaskProviderAdmissionEvidence({ schema: "negi-task-account-admission-evidence/1",
        task: { runId, configSha256, bindingHash, claimKey, attemptId, intentId, requestSha256 },
        selection: { sourceRef: admission.owner.source.sourceRef, sourceVersion: admission.owner.source.version,
          accountRef, referenceVersion: admission.owner.source.referenceVersion, authorityRef: admission.owner.authority.authorityRef },
        process: { tree: state.tree.identity, rootStartToken: proof.startToken, imageSha256: proof.imageSha256,
          supervisorSourceSha256: proof.supervisorSourceSha256, launchProofSha256: createHash("sha256").update(JSON.stringify(proof)).digest("hex"),
          envSha256: admission.envSha256, credentialPinSha256: createHash("sha256").update(JSON.stringify(admission.home.credentialPin)).digest("hex") },
        observedAccountRef: accountRef, at: new Date().toISOString() });
      const result = Object.freeze({ schema: "negi-task-runtime-account-result/1" as const });
      accountResults.set(result, { session: state, evidence, publicationId: randomUUID(), invalid: false });
      state.accountResult = result; ready(state);
      return result;
    } catch { invalidate(state); try { await stopSession(state); } catch {} throw Error("Task runtime account verification unavailable"); }
  },
  async publishAdmission(this: TaskRuntimeSession, result: TaskRuntimeAccountResult): Promise<TaskRuntimeAdmission> {
    const state = originalSession(this);
    if (arguments.length !== 1 || state.phase !== "ready" || originalAccountResult(result).session !== state || !state.admission.dispatch)
      throw Error("Task runtime admission publication unavailable");
    state.phase = "publishing-admission";
    try {
      armSessionTimer(state, profile.admissionPublicationTimeoutMs);
      if (state.publishedAdmission) {
        await assertTaskRuntimeAdmissionUnchanged(state.publishedAdmission);
        ready(state); return state.publishedAdmission;
      }
      const admission = state.admission;
      const saved = await publishTaskRuntimeLaunchAdmission(admission.dispatch!, admission.worktree, admission.claim, result);
      if (state.phase !== "publishing-admission" || state.invalidated || originalAccountResult(result).session !== state) throw Error();
      const publication = Object.freeze({ schema: "negi-task-runtime-admission/1" as const });
      publishedAdmissions.set(publication, { session: state, result, evidenceRef: saved.evidenceRef });
      state.publishedAdmission = publication; ready(state);
      return publication;
    } catch { invalidate(state); try { await stopSession(state); } catch {} throw Error("Task runtime admission publication unavailable"); }
  },
  async stop(this: TaskRuntimeSession): Promise<TaskRuntimeTermination> {
    const state = originalSession(this);
    if (arguments.length) throw Error("Task runtime stop takes no overrides");
    return stopSession(state);
  },
};

/** Copies only; diagnostic JSON never reconstitutes a session or a live lease. */
export function inspectTaskRuntimeSession(session: TaskRuntimeSession) {
  if (arguments.length !== 1) throw Error("Task runtime inspection takes one original session");
  const state = originalSession(session);
  return Object.freeze({ schema: "negi-task-runtime-session-diagnostic/1" as const, diagnosticOnly: true as const,
    phase: state.phase, rootPid: state.tree.identity.rootPid, treeId: state.tree.identity.id,
    checkout: state.admission.paths.checkout, runtimeHome: state.admission.paths.runtime, evidenceRoot: state.admission.paths.evidence,
    originalDispatchContextBound: state.admission.dispatch !== undefined,
    accountVerificationAttempted: state.accountAttempted, accountIdentityRpcRequested: state.client.identityRpcRequested,
    accountAdmissionPublished: state.publishedAdmission !== null,
    signedJobZeroConfirmed: state.receipt !== null, ...held });
}

async function launchOwned(owner: FactoryState, worktree: PreparedTaskWorktree, claim: PreparedTaskWorktreeClaim,
  dispatch?: TaskRuntimeLaunchContext): Promise<TaskRuntimeSession> {
  let prepared: PreparedSelectedAccountRun | null = null, tree: WindowsProcessTree | null = null;
  let sessionState: SessionState | null = null;
  let nativeAttempted = false, evidence = "";
  try {
    assertOpen(owner);
    // An absent/unapproved package fails before reading a source credential or
    // creating a selected-source run. The template itself admits no launch.
    const runtimePackage = await verifyTaskRuntimePackage(); assertOpen(owner);
    if (dispatch) await bindTaskRuntimeLaunchContext(dispatch, worktree, claim);
    else await assertPreparedTaskWorktreeClaimUnchanged(worktree, claim);
    assertOpen(owner);
    const { checkout } = readPreparedTaskWorktree(worktree);
    await assertProtectedAccountCheckoutDisjoint(owner.authority, checkout);
    await assertSelectedSourceCheckoutDisjoint(owner.source, checkout);
    if (dispatch) {
      const ownerOutput = dirname(readTaskRuntimeLaunchContext(dispatch, worktree).processTreeRoot);
      await assertProtectedAccountCheckoutDisjoint(owner.authority, ownerOutput);
      await assertSelectedSourceCheckoutDisjoint(owner.source, ownerOutput);
    }
    await assertPackageCheckoutDisjoint(checkout, runtimePackage); assertOpen(owner);
    await owner.source.assertUnchanged(); await owner.authority.assertUnchanged(); assertOpen(owner);
    prepared = await prepareSelectedAccountRun(owner.source); assertOpen(owner);
    const selection = readPreparedSelectedAccountRun(prepared);
    if (selection.source !== owner.source || pathsOverlap(checkout, selection.namespace)) throw Error();
    const paths = Object.freeze({ bootstrap: selection.paths.taskCwd, checkout,
      source: selection.paths.codexHome, outputParent: selection.paths.runRoot,
      runtime: win32.join(selection.paths.runRoot, "runtime"), evidence: dispatch ? readTaskRuntimeLaunchContext(dispatch, worktree).processTreeRoot :
        win32.join(selection.paths.runRoot, "evidence") });
    await mkdir(paths.runtime); await mkdir(paths.evidence, { recursive: dispatch !== undefined }); assertOpen(owner); evidence = paths.evidence;
    const binding = await captureWindowsTaskPathsBinding(paths.bootstrap, checkout, paths.runtime, paths.evidence, selection.home.credentialPin);
    const args = Object.freeze(["--runtime-home", paths.runtime, "--checkout", checkout]);
    const env = { CODEX_HOME: paths.source, HOME: paths.runtime, USERPROFILE: paths.runtime,
      TEMP: paths.runtime, TMP: paths.runtime, APPDATA: paths.runtime, LOCALAPPDATA: paths.runtime,
      PATH: "C:\\Windows\\System32;C:\\Windows", SystemRoot: "C:\\Windows", WINDIR: "C:\\Windows" };
    const envSha256 = createHash("sha256").update(JSON.stringify(Object.keys(env).sort().map(key => [key, env[key as keyof typeof env]]))).digest("hex");
    const admission: Admission = { owner, worktree, claim, dispatch, prepared, namespace: selection.namespace, home: selection.home, runtimePackage, binding, paths, args, envSha256 };
    await assertSources(admission); assertOpen(owner);
    nativeAttempted = true;
    // From the first native attempt this run is retained, whether its launch
    // returns a tree, loses its proof, or later produces a confirmed Job-zero.
    owner.retained.add(prepared);
    tree = await WindowsProcessTree.launch({ executable: location.executable, args: [...args], cwd: paths.bootstrap, env,
      trustedRoot: paths.evidence, signal: owner.abort.signal,
      taskRootAttestation: { imageSha256: profile.imageSha256, abi: profile.abi, descriptor: profile.descriptor,
        credentialPin: selection.home.credentialPin, taskPaths: binding.taskPaths } });
    admissions.set(tree, admission);
    if (dispatch) await registerTaskRuntimeLaunchProcess(dispatch, worktree, claim, tree);
    await assertSources(admission); assertOpen(owner);
    let earlyClose = false, onClose = () => { earlyClose = true; };
    const client = new BoundTaskClient(tree, () => onClose());
    const session = Object.freeze({ ...sessionMethods });
    const state: SessionState = { session, tree, client, admission, phase: "new", invalidated: false,
      timer: null, receipt: null, stopPromise: null, accountAttempted: false, accountResult: null, publishedAdmission: null };
    sessionState = state;
    sessions.set(session, state); owner.active.add(session);
    onClose = () => invalidate(state);
    if (earlyClose) { invalidate(state); await stopSession(state); throw Error(); }
    armSessionTimer(state, profile.idleTimeoutMs);
    void tree.exited.then(() => invalidate(state));
    return session;
  } catch {
    if (sessionState) {
      try { await stopSession(sessionState); }
      catch { if (!sessionState.receipt) owner.terminationUnconfirmed = true; }
    } else if (tree) {
      try { await confirmedExit(tree, evidence); }
      catch { owner.terminationUnconfirmed = true; }
    } else if (nativeAttempted) {
      // A failed launch may have created a child before its proof was lost.
      // Retain the original run and poison this owner; never retry or release it.
      owner.terminationUnconfirmed = true;
    } else if (prepared) {
      try { await releasePreparedSelectedAccountRun(prepared); releaseOwnedClaim(owner, claim); }
      catch { owner.retained.add(prepared); owner.closed = true; owner.abort.abort(); }
    } else {
      releaseOwnedClaim(owner, claim);
    }
    throw Error("Task runtime launch unavailable");
  }
}

const factoryMethods = {
  async launchParticipant(this: TaskRuntimeFactory, worktree: PreparedTaskWorktree, dispatch: TaskRuntimeLaunchContext): Promise<TaskRuntimeParticipant> {
    originalFactory(this);
    if (arguments.length !== 2) throw Error("Task participant launch requires original worktree and dispatch");
    const session = await factoryMethods.launch.call(this, worktree, dispatch);
    try { return createParticipant(session); }
    catch { try { await session.stop(); } catch {} throw Error("Task runtime participant launch unavailable"); }
  },
  async launch(this: TaskRuntimeFactory, worktree: PreparedTaskWorktree, dispatch?: TaskRuntimeLaunchContext): Promise<TaskRuntimeSession> {
    const owner = originalFactory(this);
    if (arguments.length !== 1 && arguments.length !== 2) throw Error("Task runtime launch arguments require original capabilities and no overrides");
    if (arguments.length === 2) readTaskRuntimeLaunchContext(dispatch!, worktree);
    const { checkout } = readPreparedTaskWorktree(worktree);
    assertLocalCanonicalPath(checkout);
    if (checkout.length <= 3 || checkout.length > 2048) throw Error("Task checkout invalid");
    assertOpen(owner);
    if (owner.pending || owner.active.size) throw Error("Task runtime factory busy");
    const claim = claimPreparedTaskWorktree(worktree);
    owner.claims.add(claim);
    const pending = launchOwned(owner, worktree, claim, dispatch); owner.pending = pending;
    try { return await pending; }
    finally { if (owner.pending === pending) owner.pending = null; }
  },
  inspect(this: TaskRuntimeFactory) {
    const owner = originalFactory(this);
    if (arguments.length) throw Error("Task runtime inspection takes no overrides");
    return Object.freeze({ closed: owner.closed, terminationUnconfirmed: owner.terminationUnconfirmed,
      activeSessions: owner.active.size, pendingLaunch: owner.pending !== null,
      retainedRuns: owner.retained.size, ownedWorktreeClaims: owner.claims.size, executionEnabled: false as const });
  },
  async stop(this: TaskRuntimeFactory): Promise<void> {
    const owner = originalFactory(this);
    if (arguments.length) throw Error("Task runtime stop takes no overrides");
    owner.closed = true; owner.abort.abort();
    if (owner.pending) try { await owner.pending; } catch {}
    const results = await Promise.allSettled([...owner.active].map(session => session.stop()));
    if (results.some(result => result.status === "rejected") || owner.terminationUnconfirmed)
      throw Error("Task runtime factory termination unconfirmed");
  },
};

/** Captures original host-owned capabilities. There are no callbacks, paths,
 * credentials, executables, RPC clients or override knobs in this constructor. */
export function createTaskRuntimeFactory(authority: ProtectedAccountReferenceAuthority, source: SelectedAccountSource): TaskRuntimeFactory {
  if (arguments.length !== 2 || !isProtectedAccountReferenceAuthority(authority) || !isSelectedAccountSource(source) ||
      source.authorityRef !== authority.authorityRef || source.referenceVersion !== authority.referenceVersion)
    throw Error("Original matching Task account authority and source required");
  const existing = owners.get(authority.authorityRef);
  if (existing) {
    if (originalFactory(existing).source.sourceRef !== source.sourceRef) throw Error("Task factory is already bound to another source");
    return existing;
  }
  const factory = Object.freeze({ ...factoryMethods });
  factories.set(factory, { source, authority, closed: false, terminationUnconfirmed: false, retained: new Set(),
    claims: new Set(),
    abort: new AbortController(), active: new Set(), pending: null });
  owners.set(authority.authorityRef, factory);
  return factory;
}
