// Original /3 launch scope. This is the host-side prerequisite for a future
// native factory/issuer, not a provider connection or model-turn admission.
import { dirname, join } from "node:path";
import { mkdir, open } from "node:fs/promises";
import { createHash, createPublicKey, generateKeyPairSync, randomBytes, randomUUID, sign, verify as verifySignature, type KeyObject } from "node:crypto";
import { encodeTask3NativeStep, type Task3NativeEncoding } from "./task3NativePolicy.ts";
import { Task3NativeSamplingTrace } from "./task3NativeSamplingTrace.ts";
import { assertOriginalTask3CompletingPendingStep, assertOriginalTask3PendingStep, assertTask3PendingStepActive,
  readOriginalTask3CompletingPendingStep, readOriginalTask3PendingStep, recordTask3NativeProgress, recordTask3NativeResult, type Task3PendingStep } from "./task3WorkflowJournal.ts";
import { assertOriginalTask3StepAdmission, readOriginalTask3StepClaim } from "./task3StepScheduling.ts";
import type { Task3WorkflowStepAdmission } from "./task3WorkflowAdmission.ts";
import { readTask3PreparedWorktreeContext, type PreparedTask3Worktree, type PreparedTask3WorktreeClaim } from "./task3WorktreeAuthority.ts";
import { isSelectedAccountSource, assertSelectedSourceCheckoutDisjoint, selectedAccountSourceUsesAuthority,
  prepareSelectedAccountTask3Run, readPreparedSelectedAccountRun, type SelectedAccountSource, type PreparedSelectedAccountRun } from "./selectedAccountSource.ts";
import { isProtectedAccountReferenceAuthority, assertProtectedAccountCheckoutDisjoint, type ProtectedAccountReferenceAuthority } from "./protectedAccountReference.ts";
import { readTaskArtifactRef } from "./taskExecutionReceipts.ts";
import { canonicalTaskBindingHash as hash, canonicalTaskBindingJson as json } from "./taskModelBinding.ts";
import { workflowCheck as check, workflowFreeze, type Task3PreTurnFailureOutcome, type Task3PreTurnFailureStage } from "./task3Workflow.ts";
import { TASK3_RUNTIME_PROFILE, task3RuntimeLocation, task3RuntimeDescriptor, verifyTask3RuntimePackage,
  assertTask3RuntimePackageUnchanged, type VerifiedTask3RuntimePackage } from "../master/task3RuntimePackage.ts";
import { WindowsProcessTree, bindWindowsRootConnection, verifyWindowsRootConnection, processTreeExitEvidencePath, readProcessTreeExitEvidence,
  revokeWindowsRootConnection, type ProcessTreeIdentity, type WindowsRootConnectionLease, type ProcessTreeReceipt } from "../master/windowsProcessTree.ts";
import { WINDOWS_ATTESTED_SUPERVISOR, windowsLaunchPathIdentity, type WindowsRootLaunchProof } from "../master/windowsRootAttestation.ts";
import { getWindowsTaskJobSource } from "../master/windowsTaskJobSource.ts";
import { captureWindowsTaskPathsBinding, assertWindowsTaskPathsBindingUnchanged,
  type WindowsTaskPathsBinding } from "../master/windowsTaskPaths.ts";
import { assertCredentialHomeBindingUnchanged } from "../master/credentialHomeBinding.ts";
import { AppServerTransport, AppServerRemoteError, AppServerTimeoutError } from "../master/appServerTransport.ts";
import { assertAccountInitialization, parseAccountIdentityResponse, isPassiveInitializationNotice } from "../master/accountIdentityResponse.ts";
import { directoryChain, pathsOverlap, pathIdentity } from "../master/accountCandidatePaths.ts";
import { startOwnedScopeWatchdog } from "../master/ownedScopeWatchdog.ts";
import { CodexTask3Adapter } from "./codexTask3Adapter.ts";
import { Task3NativeTurn, task3LiveOutputEnabled, task3NativeOutputInstruction } from "./task3NativeTurn.ts";
import type { Task3StepOutcome } from "./task3Workflow.ts";
import { TaskExecutionTrace } from "../taskExecutionTrace.ts";

export interface Task3RuntimeLaunchContext { readonly schema: "negi-task3-runtime-launch-context/1" }
export interface Task3RuntimeLaunchInputs {
  pending: Task3PendingStep;
  admission: Task3WorkflowStepAdmission;
  worktree: PreparedTask3Worktree;
  claim: PreparedTask3WorktreeClaim;
  source: SelectedAccountSource;
  authority: ProtectedAccountReferenceAuthority;
}
type Original = ReturnType<typeof readOriginalTask3PendingStep>;
type Source = Awaited<ReturnType<typeof readTask3PreparedWorktreeContext>>;
interface State {
  inputs: Task3RuntimeLaunchInputs; original: Original; prepared: Source;
  contextText: string; expiresAtUnixMs: number; monotonicDeadline: bigint;
  active: boolean; invalid: boolean; launchAttempted: boolean; refreshing: Promise<string> | null;
}
const contexts = new WeakMap<object, State>();
const consumedPending = new WeakSet<object>();
const launchTrace = new TaskExecutionTrace();
function alive(state: State) {
  try {
    assertTask3PendingStepActive(state.inputs.pending);
    const now = Date.now();
    check(state.active && !state.invalid && Number.isSafeInteger(now) && now >= Date.parse(state.original.startedAt) &&
      now < state.expiresAtUnixMs && process.hrtime.bigint() < state.monotonicDeadline, "Task3 original launch context closed, invalid or expired");
  } catch (error) { state.invalid = true; throw error; }
}
function original(value: Task3RuntimeLaunchContext) {
  const state = value && typeof value === "object" ? contexts.get(value) : undefined;
  check(state, "original Task3 launch context required"); alive(state); return state;
}
function checkedInputs(value: Task3RuntimeLaunchInputs) {
  const keys = ["pending", "admission", "worktree", "claim", "source", "authority"];
  check(value && typeof value === "object" && !Array.isArray(value) && Reflect.ownKeys(value).length === keys.length &&
    keys.every(key => Object.getOwnPropertyDescriptor(value, key)?.enumerable && "value" in Object.getOwnPropertyDescriptor(value, key)!),
  "Task3 launch requires exact original inputs");
  const inputs = Object.freeze({ ...value });
  check(isSelectedAccountSource(inputs.source) && isProtectedAccountReferenceAuthority(inputs.authority) &&
    inputs.source.authorityRef === inputs.authority.authorityRef, "Task3 original account source/authority required");
  return inputs;
}
async function checkLaunchInputs(inputs: Task3RuntimeLaunchInputs, pinned: Original, assertLive: () => void,
  acceptWorktree: (worktree: Source) => void, beforeWorktree?: () => Promise<void>) {
  return launchTrace.measure("task3-launch-refresh", async () => {
    assertLive();
    const pending = () => launchTrace.measure("task3-launch-pending", () => assertOriginalTask3PendingStep(inputs.pending));
    await pending(); assertLive();
    check(json(readOriginalTask3PendingStep(inputs.pending)) === json(pinned), "Task3 original pending request changed");
    const shared = await launchTrace.measure("task3-launch-admission", () =>
      readOriginalTask3StepClaim(inputs.admission, pinned.config, pinned.request, async () => {
        assertLive();
        if (beforeWorktree) { await beforeWorktree(); assertLive(); }
        const worktree = await launchTrace.measure("task3-launch-worktree", () => readTask3PreparedWorktreeContext(inputs.worktree, inputs.claim));
        acceptWorktree(worktree); assertLive();
        await launchTrace.measure("task3-launch-account", async () => {
          await assertProtectedAccountCheckoutDisjoint(inputs.authority, pinned.request.cwd); assertLive();
          await assertSelectedSourceCheckoutDisjoint(inputs.source, pinned.request.cwd); assertLive();
          // The source disjointness check already closes with a fresh observation
          // of its own authority. A distinct handle may pin different exclusions.
          if (!selectedAccountSourceUsesAuthority(inputs.source, inputs.authority)) {
            await inputs.authority.assertUnchanged(); await inputs.source.assertUnchanged(); assertLive();
          }
        });
      }));
    await pending(); assertLive();
    return hash(shared);
  });
}
function refresh(state: State) {
  return checkLaunchInputs(state.inputs, state.original, () => alive(state), worktree => {
    check(json(worktree) === json(state.prepared), "Task3 original prepared worktree changed");
  });
}
export async function issueTask3RuntimeLaunchContext(value: Task3RuntimeLaunchInputs): Promise<Task3RuntimeLaunchContext> {
  check(arguments.length === 1, "Task3 launch requires one original input set");
  const inputs = checkedInputs(value), pinned = readOriginalTask3PendingStep(inputs.pending);
  check(pinned.request.binding.profile.providerId === "openai" && pinned.request.binding.profile.accountRef === inputs.source.accountRef,
    "Task3 selected account differs from approved profile");
  check(!consumedPending.has(inputs.pending), "Task3 pending step already consumed by a launch context");
  consumedPending.add(inputs.pending); // irreversible before the first await
  const issuance: { state?: State } = {};
  let contextInput: { text: string; now: number; monotonicNow: bigint } | undefined;
  try {
    // Use one observation with the context artifact inside the opening and
    // closing checks, and the fresh worktree read after the context artifact.
    await checkLaunchInputs(inputs, pinned, () => {
      if (issuance.state) alive(issuance.state);
      else assertTask3PendingStepActive(inputs.pending);
    }, prepared => {
      check(json(prepared.config) === json(pinned.config), "Task3 worktree differs from original step config");
      check(contextInput, "Task3 original context not read");
      const { now, monotonicNow, text: contextText } = contextInput;
      const started = Date.parse(pinned.startedAt);
      const duration = prepared.source.limits.timeLimitMinutes * 60_000, expiresAtUnixMs = started + duration;
      check(Number.isSafeInteger(started) && Number.isSafeInteger(now) && started <= now && Number.isSafeInteger(duration) && duration > 0 &&
        Number.isSafeInteger(expiresAtUnixMs) && expiresAtUnixMs > now, "Task3 original workflow deadline invalid or expired");
      issuance.state = { inputs, original: pinned, prepared, contextText, expiresAtUnixMs,
        monotonicDeadline: monotonicNow + BigInt(expiresAtUnixMs - now) * 1_000_000n,
        active: true, invalid: false, launchAttempted: false, refreshing: null };
    }, async () => {
      const now = Date.now(), monotonicNow = process.hrtime.bigint();
      const bytes = await readTaskArtifactRef(dirname(pinned.config.context.path),
        pinned.config.context.path + "#sha256=" + pinned.config.context.sha256);
      const text = bytes.toString("utf8");
      check(Buffer.from(text).equals(bytes), "Task3 original context is not valid UTF8");
      contextInput = { text, now, monotonicNow };
    });
    const state = issuance.state;
    check(state, "Task3 launch inputs not initialized");
    const context = Object.freeze({ schema: "negi-task3-runtime-launch-context/1" as const });
    contexts.set(context, state); return context;
  } catch (error) { if (issuance.state) issuance.state.invalid = true; throw error; }
}
export function readTask3RuntimeLaunchContext(value: Task3RuntimeLaunchContext) {
  const state = original(value), request = state.original.request;
  return workflowFreeze({ schema: "negi-task3-runtime-launch-diagnostic/1", diagnosticOnly: true,
    runId: request.runId, stepId: request.stepId, claimId: request.claimId, configSha256: request.configSha256,
    requestSha256: hash(request), profileHash: request.binding.profile.hash,
    accountRef: state.inputs.source.accountRef, sourceRef: state.inputs.source.sourceRef,
    authorityRef: state.inputs.authority.authorityRef, startedAt: state.original.startedAt,
    expiresAtUnixMs: state.expiresAtUnixMs, launchAttempted: state.launchAttempted,
    executionEnabled: false, accountProvenanceVerified: false });
}
function observeLaunchContext(state: State): Promise<string> {
  if (!state.refreshing) {
    const reading = refresh(state).catch(error => { state.invalid = true; throw error; });
    state.refreshing = reading;
    void reading.then(() => { if (state.refreshing === reading) state.refreshing = null; },
      () => { if (state.refreshing === reading) state.refreshing = null; });
  }
  return state.refreshing;
}
export async function assertTask3RuntimeLaunchContext(value: Task3RuntimeLaunchContext) {
  await observeLaunchContext(original(value)); original(value);
}
/** Only the original host factory may use this callback to allocate its owned
 * process. A lost spawn ACK consumes the attempt; it cannot retry or reissue. */
export function consumeTask3RuntimeLaunch<T>(value: Task3RuntimeLaunchContext,
  operation: (inputs: ReturnType<typeof runtimeInputs>) => Promise<T>): Promise<T> {
  return consumeOriginalLaunch(value, operation);
}
async function consumeOriginalLaunch<T>(value: Task3RuntimeLaunchContext,
  operation: (inputs: ReturnType<typeof runtimeInputs>) => Promise<T>,
  confirmResult: (result: T) => Promise<void> = () => assertTask3RuntimeLaunchContext(value)): Promise<T> {
  const state = original(value);
  check(!state.launchAttempted, "Task3 native launch already attempted; reconcile original process");
  state.launchAttempted = true;
  try {
    await assertTask3RuntimeLaunchContext(value); original(value);
    const result = await operation(runtimeInputs(state));
    await confirmResult(result); original(value); return result;
  } catch (error) { state.invalid = true; throw error; }
}
function runtimeInputs(state: State) {
  return workflowFreeze({ config: state.original.config, request: state.original.request,
    contract: state.prepared.source, contextText: state.contextText,
    startedAt: state.original.startedAt, expiresAtUnixMs: state.expiresAtUnixMs,
    sourceRef: state.inputs.source.sourceRef, authorityRef: state.inputs.authority.authorityRef,
    accountRef: state.inputs.source.accountRef, executionEnabled: false as const, accountProvenanceVerified: false as const });
}
export interface Task3SignedNativeStartup {
  readonly launchId: string;
  readonly issuerPublicKey: string;
  readonly grantJson: string;
  readonly grantSha256: string;
}
/** Produce the startup signature only while consuming the original launch.
 * The host factory must pin these exact bytes/key in its original process
 * attestation. This is not the subsequent same-child native admission grant. */
type SignedInputs = { original: ReturnType<typeof runtimeInputs>; encoding: Task3NativeEncoding; startup: Task3SignedNativeStartup };
export function consumeTask3SignedNativeLaunch<T>(value: Task3RuntimeLaunchContext,
  operation: (inputs: SignedInputs) => Promise<T>): Promise<T> {
  return consumeSignedOriginal(value, inputs => operation(inputs));
}
// This private continuation is also used by the concrete factory below. Only
// that fixed implementation receives the key; no exported callback does.
function consumeSignedOriginal<T>(value: Task3RuntimeLaunchContext,
  operation: (inputs: SignedInputs, key: KeyObject) => Promise<T>, confirmResult?: (result: T) => Promise<void>): Promise<T> {
  return consumeOriginalLaunch(value, async fixed => {
    const prompt = "Approved Task contract:\n" + json(fixed.contract) + "\nOriginal context:\n" + fixed.contextText +
      "\nOriginal approved step and predecessor outputs:\n" + json(fixed.request) + task3NativeOutputInstruction(fixed.request);
    const encoding = encodeTask3NativeStep(fixed.config, fixed.request, prompt, fixed.expiresAtUnixMs, Date.now());
    const launchId = randomUUID();
    const payload = json({ schema: "negi-task3-signed-startup/1", launchId,
      policySha256: encoding.policySha256, requestSha256: encoding.policy.requestSha256,
      configSha256: fixed.config.configSha256, claimId: fixed.request.claimId,
      contractSha256: fixed.config.contract.sha256, contextSha256: fixed.config.context.sha256,
      accountRef: fixed.accountRef, sourceRef: fixed.sourceRef, authorityRef: fixed.authorityRef,
      notBeforeUnixMs: Date.parse(fixed.startedAt), expiresAtUnixMs: fixed.expiresAtUnixMs });
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const spki = publicKey.export({ type: "spki", format: "der" });
    check(spki.length === 44 && spki.subarray(0, 12).toString("hex") === "302a300506032b6570032100", "Task3 issuer key encoding unsupported");
    const signature = sign(null, Buffer.from("negi-task3-signed-startup/1\n" + payload, "utf8"), privateKey).toString("hex");
    const grantJson = json({ payload, signature });
    check(Buffer.byteLength(grantJson) <= 16_384, "Task3 startup grant exceeds bound");
    const startup = workflowFreeze({ launchId, issuerPublicKey: spki.subarray(12).toString("hex"), grantJson,
      grantSha256: hash(JSON.parse(grantJson)) });
    // The ephemeral private key never leaves this call or enters a file/env.
    return operation({ original: fixed, encoding, startup }, privateKey);
  }, confirmResult);
}
export function closeTask3RuntimeLaunchContext(value: Task3RuntimeLaunchContext) {
  const state = value && typeof value === "object" ? contexts.get(value) : undefined;
  check(state, "original Task3 launch context required for close"); state.active = false;
  for (const runtime of nativeByContext.get(value) ?? []) invalidateNative(runtime);
}

/** One fixed approved turn. No arbitrary RPC, prompt, account, policy or IDs. */
export interface Task3NativeRuntime {
  readonly schema: "negi-task3-native-runtime/1";
  inspect(): Readonly<{ admissionRecorded: boolean; executionEnabled: boolean; stopped: boolean;
    providerError: ReturnType<Task3NativeTurn["providerErrorDiagnostic"]>;
    samplingTrace: ReturnType<Task3NativeSamplingTrace["snapshot"]> }>;
  execute(signal: AbortSignal): Promise<Task3StepOutcome>;
  liveCommandOutput(): ReturnType<Task3NativeTurn["liveCommandOutput"]>;
  requestInterrupt(): boolean;
  stop(): Promise<Readonly<{ receipt: ProcessTreeReceipt; exitEvidenceSha256: string }>>;
}
export class Task3NativeLaunchError extends Error {
  constructor() { super("Task3 native admission unavailable; inspect original launch failure before retrying"); }
}
type Selection = ReturnType<typeof readPreparedSelectedAccountRun>;
type NativeExecutionStage = "before-thread" | "thread-start" | "thread-observation" |
  "turn-start" | "turn-observation" | "termination" | "publication";
type NativeInvalidation = "owner-revoked" | "abort" | "process-exit" | "transport-close" |
  "unknown-frame" | "server-request" | "unexpected-notification" | "invalid-turn-notification" |
  "stderr-limit" | "process-binding" | "credential-binding" | "task-paths" | "runtime-package" |
  "shared-claim" | "original-context" | "interrupt-unconfirmed";
type NativeExecutionFailure = Readonly<{ stage: NativeExecutionStage; invalidatedBy: NativeInvalidation | null;
  failedNotice: string | null; threadRequestIssued: boolean; turnRequestIssued: boolean;
  providerError: ReturnType<Task3NativeTurn["providerErrorDiagnostic"]>;
  signedJobZeroConfirmed: boolean; remoteCode: number | null; rpcTimedOut: boolean }>;
const nativeExecutionFailures = new WeakMap<object, NativeExecutionFailure>();

/** Bounded diagnostic metadata. A request marker means the host entered the
 * transport call. It establishes neither delivery nor a safe retry. */
export function inspectTask3NativeExecutionFailure(error: unknown): NativeExecutionFailure | null {
  return error instanceof Error ? nativeExecutionFailures.get(error) ?? null : null;
}

type NativeRenewal = { proof: WindowsRootLaunchProof; sharedClaimSha256: string };
type NativeState = {
  context: Task3RuntimeLaunchContext; fixed: SignedInputs; prepared: PreparedSelectedAccountRun; selection: Selection;
  runtimePackage: VerifiedTask3RuntimePackage; paths: { runtime: string; evidence: string; control: string };
  binding: WindowsTaskPathsBinding; args: string[]; envSha256: string; descriptor: string;
  tree: WindowsProcessTree; lease: WindowsRootConnectionLease | null; transport: AppServerTransport | null;
  rootProbe: Promise<WindowsRootLaunchProof | null> | null;
  invalid: boolean; phase: "initializing" | "recorded" | "executing" | "stopping" | "stopped";
  sharedClaimSha256: string | null; recordedSha256: string | null;
  watch: ReturnType<typeof startOwnedScopeWatchdog> | null; renewing: Promise<NativeRenewal> | null;
  stopping: Promise<Readonly<{ receipt: ProcessTreeReceipt; exitEvidenceSha256: string }>> | null;
  turn: Task3NativeTurn | null; turnAcknowledged: boolean; invalidatedBy: NativeInvalidation | null; samplingTrace: Task3NativeSamplingTrace;
};
const nativeSessions = new WeakMap<object, NativeState>();
const nativeByContext = new WeakMap<object, Set<NativeState>>();
const nativeFailures = new WeakMap<object, Readonly<{ nativeSpawnAttempted: boolean; signedJobZeroConfirmed: boolean;
  terminationConfirmed: boolean; retainedRun: boolean; executionEnabled: false; stage: string; remoteCode: number | null;
  spawnCheck?: NativeInvalidation | "launch" | "connection" | "progress-record" }>>();
type NativeExitProof = { tree: WindowsProcessTree; identity: ProcessTreeIdentity; evidenceRoot: string;
  receipt: ProcessTreeReceipt; exitEvidenceSha256: string };
type NativeStartupFailureState = { context: Task3RuntimeLaunchContext; launch: State; fixed: SignedInputs; stage: Task3PreTurnFailureStage;
  nativeSpawnAttempted: boolean; exitProof: NativeExitProof | null };
const nativeStartupFailures = new WeakMap<object, NativeStartupFailureState>();
const consumedNativeStartupFailures = new WeakSet<object>();
type NativeFailureReason = "challenge-mismatch" | "deadline-elapsed" | "native-rpc-rejected" | "validation-unconfirmed";
const nativeFailureReasons = new WeakMap<object, NativeFailureReason>();
function failureReason(context: Task3RuntimeLaunchContext, cause: unknown): NativeFailureReason {
  // Classify only our own fixed validation text. Never retain or return a
  // backend error string, account identifier, nonce or RPC payload.
  if (cause instanceof Error && cause.message === "Task3 workflow: original native Task3 challenge differs") return "challenge-mismatch";
  const state = contexts.get(context);
  if (state && (Date.now() >= state.expiresAtUnixMs || process.hrtime.bigint() >= state.monotonicDeadline)) return "deadline-elapsed";
  return cause instanceof AppServerRemoteError ? "native-rpc-rejected" : "validation-unconfirmed";
}
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
function exact(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value) && Reflect.ownKeys(value).length === keys.length &&
    keys.every(key => { const d = Object.getOwnPropertyDescriptor(value, key); return d?.enumerable && "value" in d; });
}
function retainNativeStartupFailure(error: Task3NativeLaunchError, context: Task3RuntimeLaunchContext, fixed: SignedInputs | null,
  stage: string, nativeSpawnAttempted: boolean, exitProof: NativeExitProof | null) {
  const launch = contexts.get(context);
  if (!launch || !fixed || !["package", "preparing", "spawn", "initialize", "identity", "challenge", "accept", "scope-revalidation"].includes(stage)) return;
  nativeStartupFailures.set(error, { context, launch, fixed, stage: stage as Task3PreTurnFailureStage,
    nativeSpawnAttempted, exitProof });
}
function assertOriginalStartupGrant(failure: NativeStartupFailureState) {
  const { fixed, launch } = failure, startup = fixed.startup;
  check(Object.keys(startup).sort().join() === "grantJson,grantSha256,issuerPublicKey,launchId" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(startup.launchId) &&
    /^[0-9a-f]{64}$/.test(startup.grantSha256) && /^[0-9a-f]{64}$/.test(startup.issuerPublicKey) &&
    sha(fixed.encoding.policyJson) === fixed.encoding.policySha256 && json(fixed.encoding.policy) === fixed.encoding.policyJson &&
    fixed.encoding.policy.requestSha256 === sha(json(fixed.original.request)), "original native startup differs");
  const envelope = JSON.parse(startup.grantJson) as Record<string, unknown>;
  check(exact(envelope, ["payload", "signature"]) && typeof envelope.payload === "string" && typeof envelope.signature === "string" &&
    /^[0-9a-f]{128}$/.test(envelope.signature) && startup.grantJson === json(envelope) && hash(envelope) === startup.grantSha256,
    "original native startup grant envelope differs");
  const payload = JSON.parse(envelope.payload) as Record<string, unknown>, request = failure.fixed.original.request;
  const expected = { schema: "negi-task3-signed-startup/1", launchId: startup.launchId,
    policySha256: fixed.encoding.policySha256, requestSha256: fixed.encoding.policy.requestSha256,
    configSha256: fixed.original.config.configSha256, claimId: request.claimId,
    contractSha256: fixed.original.config.contract.sha256, contextSha256: fixed.original.config.context.sha256,
    accountRef: fixed.original.accountRef, sourceRef: fixed.original.sourceRef, authorityRef: fixed.original.authorityRef,
    notBeforeUnixMs: Date.parse(fixed.original.startedAt), expiresAtUnixMs: fixed.original.expiresAtUnixMs };
  check(exact(payload, Object.keys(expected)) && json(payload) === json(expected) && envelope.payload === json(payload),
    "original native startup grant payload differs");
  const prefix = Buffer.from("302a300506032b6570032100", "hex"), key = createPublicKey({
    key: Buffer.concat([prefix, Buffer.from(startup.issuerPublicKey, "hex")]), format: "der", type: "spki" });
  check(verifySignature(null, Buffer.from("negi-task3-signed-startup/1\n" + envelope.payload, "utf8"), key,
    Buffer.from(envelope.signature, "hex")), "original native startup signature invalid");
  check(json(launch.original) === json({ config: fixed.original.config, request, startedAt: fixed.original.startedAt }) &&
    json(fixed.original) === json(runtimeInputs(launch)), "original native launch bindings changed");
}
async function assertNativeFailureBindings(failure: NativeStartupFailureState, pending: Task3PendingStep) {
  const { context, launch } = failure, { inputs, original: pinned } = launch;
  check(contexts.get(context) === launch && inputs.pending === pending && failure.context === context &&
    launch.launchAttempted && json(launch.original) === json(pinned) &&
    json(readOriginalTask3CompletingPendingStep(pending)) === json(pinned) &&
    isSelectedAccountSource(inputs.source) && isProtectedAccountReferenceAuthority(inputs.authority) &&
    inputs.source.authorityRef === inputs.authority.authorityRef && inputs.source.accountRef === pinned.request.binding.profile.accountRef &&
    failure.fixed.original.accountRef === inputs.source.accountRef && failure.fixed.original.sourceRef === inputs.source.sourceRef &&
    failure.fixed.original.authorityRef === inputs.authority.authorityRef, "original completing launch changed");
  assertOriginalStartupGrant(failure);
  await assertOriginalTask3CompletingPendingStep(pending);
  await assertOriginalTask3StepAdmission(inputs.admission, pinned.config, pinned.request);
  const shared = await readOriginalTask3StepClaim(inputs.admission, pinned.config, pinned.request);
  const prepared = await readTask3PreparedWorktreeContext(inputs.worktree, inputs.claim);
  check(json(prepared) === json(launch.prepared) && json(prepared.config) === json(pinned.config), "original prepared worktree changed");
  const contextBytes = await readTaskArtifactRef(dirname(pinned.config.context.path),
    pinned.config.context.path + "#sha256=" + pinned.config.context.sha256);
  check(contextBytes.toString("utf8") === launch.contextText && Buffer.from(launch.contextText, "utf8").equals(contextBytes),
    "original Task3 context artifact changed");
  await assertProtectedAccountCheckoutDisjoint(inputs.authority, pinned.request.cwd);
  await assertSelectedSourceCheckoutDisjoint(inputs.source, pinned.request.cwd);
  await inputs.authority.assertUnchanged(); await inputs.source.assertUnchanged();
  await assertOriginalTask3CompletingPendingStep(pending);
  check(contexts.get(context) === launch && inputs.pending === pending && json(readOriginalTask3CompletingPendingStep(pending)) === json(pinned),
    "original completing launch changed during revalidation");
  return hash(shared);
}
async function assertNativeFailureExitProof(failure: NativeStartupFailureState) {
  if (!failure.nativeSpawnAttempted) {
    check(failure.exitProof === null, "unattempted native launch has exit proof"); return null;
  }
  const proof = failure.exitProof;
  check(proof && proof.tree.identity.schema === "negi-windows-job/2" && json(proof.tree.identity) === json(proof.identity),
    "original signed Job-zero proof required");
  const reference = processTreeExitEvidencePath(proof.evidenceRoot, proof.identity), evidence = await readProcessTreeExitEvidence(proof.evidenceRoot, proof.identity);
  check(evidence && evidence.sha256 === proof.exitEvidenceSha256 && json(evidence.receipt) === json(proof.receipt) &&
    evidence.receipt.activeProcesses === 0, "original signed Job-zero proof changed");
  return workflowFreeze({ kind: "signed-job-zero" as const, identity: proof.identity as Extract<ProcessTreeIdentity, { schema: "negi-windows-job/2" }>,
    evidenceRef: reference + "#sha256=" + evidence.sha256, evidenceSha256: evidence.sha256 });
}
/** Consume only the launch factory's original, one-use startup failure after
 * rechecking all saved authority and owned Job-zero evidence around the read. */
export async function consumeTask3NativeStartupFailure(error: unknown, pending: Task3PendingStep): Promise<Task3PreTurnFailureOutcome> {
  check(error instanceof Task3NativeLaunchError, "original native Task3 failure required");
  const failure = nativeStartupFailures.get(error);
  check(failure && !consumedNativeStartupFailures.has(error), "original native Task3 failure required");
  consumedNativeStartupFailures.add(error);
  const diagnostic = nativeFailures.get(error);
  check(diagnostic && failure.launch.inputs.pending === pending && failure.nativeSpawnAttempted === diagnostic.nativeSpawnAttempted &&
    (!failure.nativeSpawnAttempted ? diagnostic.terminationConfirmed && failure.exitProof === null :
      diagnostic.signedJobZeroConfirmed && diagnostic.terminationConfirmed && failure.exitProof !== null),
  "native startup failure not eligible for no-turn completion");
  const firstSharedClaim = await assertNativeFailureBindings(failure, pending);
  const termination = await assertNativeFailureExitProof(failure) ?? { kind: "not-started" as const };
  const secondSharedClaim = await assertNativeFailureBindings(failure, pending);
  const repeatedTermination = await assertNativeFailureExitProof(failure) ?? { kind: "not-started" as const };
  check(firstSharedClaim === secondSharedClaim && json(termination) === json(repeatedTermination),
    "original native startup authority changed during failure read");
  const request = failure.launch.original.request;
  return workflowFreeze({ schema: "negi-task3-pre-turn-failure/1", claimId: request.claimId, requestSha256: hash(request),
    profileHash: request.binding.profile.hash, status: "failed", outputs: [], usage: null,
    launchId: failure.fixed.startup.launchId, startupGrantSha256: failure.fixed.startup.grantSha256,
    policySha256: failure.fixed.encoding.policySha256, stage: failure.stage, termination });
}
function nativeOpen(state: NativeState) {
  check(!state.invalid && state.phase !== "stopping" && state.phase !== "stopped", "native Task3 connection closed");
  original(state.context);
}
function invalidateNative(state: NativeState, reason: NativeInvalidation = "owner-revoked") {
  state.invalidatedBy ??= reason;
  state.invalid = true;
  state.turn?.fail();
  state.transport?.close(Error("Task3 native connection revoked"));
  void stopNative(state).catch(() => {});
}
async function probeNativeRoot(state: NativeState) {
  // The supervisor accepts one challenge at a time. Serialize only that
  // exchange, so a stop does not wait for the watchdog's worktree scans.
  while (state.rootProbe) await state.rootProbe;
  nativeOpen(state);
  check(state.lease, "original native connection lease missing");
  const pending = verifyWindowsRootConnection(state.lease, state, state.tree.child.stdout, state.tree.child.stdin);
  state.rootProbe = pending;
  try { return await pending; } finally { state.rootProbe = null; }
}
function requestNativeInterrupt(state: NativeState): boolean {
  const observed = state.turn;
  if (!observed) return false;
  if (observed.hasTerminal()) return true;
  if (state.phase !== "executing" || !state.turnAcknowledged || state.invalid) return false;
  return observed.requestInterrupt(async target => {
    // Interruption can only reduce the current child's authority. Use a fresh
    // proof of the same process and pipe without delaying behind full renewal.
    nativeOpen(state);
    check(await probeNativeRoot(state), "original Task3 interrupt connection unavailable");
    if (observed.hasTerminal()) return;
    nativeOpen(state); observed.assertHealthy();
    // A rejection or lost interrupt ACK can race a genuine terminal. Leave
    // the original observation open until it settles or the interrupt expires.
    await launchTrace.measure("task3-native-interrupt-rpc", () => state.transport!.request("turn/interrupt", target)).catch(() => {});
  }, () => invalidateNative(state, "interrupt-unconfirmed"));
}
function stopNative(state: NativeState): NonNullable<NativeState["stopping"]> {
  if (state.stopping) return state.stopping;
  state.phase = "stopping"; state.invalid = true;
  state.turn?.close();
  state.watch?.close(); state.watch = null;
  if (state.lease) revokeWindowsRootConnection(state.lease, state);
  // Set the promise before closing a stream, whose onClose can run synchronously.
  state.stopping = Promise.resolve().then(async () => {
    const receipt = await state.tree.stop(15_000);
    const exit = await readProcessTreeExitEvidence(state.paths.evidence, state.tree.identity);
    check(exit && json(exit.receipt) === json(receipt), "original Task3 signed Job-zero unavailable");
    state.phase = "stopped"; state.transport?.close();
    nativeByContext.get(state.context)?.delete(state);
    return Object.freeze({ receipt, exitEvidenceSha256: exit.sha256 });
  });
  return state.stopping;
}
async function renewNative(state: NativeState): Promise<NativeRenewal> {
  nativeOpen(state);
  if (!state.renewing) {
    let scope: NativeInvalidation = "process-binding";
    const reading = launchTrace.measure("task3-native-renew", async () => {
      nativeOpen(state);
      const originalState = original(state.context), inputs = originalState.inputs;
      const proof = await probeNativeRoot(state);
      nativeOpen(state);
      check(proof && proof.schema === "negi-windows-root-launch/4" && proof.parentPid === process.pid &&
        proof.id === state.tree.identity.id && proof.rootPid === state.tree.identity.rootPid &&
        proof.supervisorPid === state.tree.identity.supervisorPid && proof.imageSha256 === TASK3_RUNTIME_PROFILE.imageSha256 &&
        proof.imageSizeBytes === TASK3_RUNTIME_PROFILE.imageSizeBytes &&
        windowsLaunchPathIdentity(proof.imagePath) === windowsLaunchPathIdentity(task3RuntimeLocation().executable) &&
        proof.abi === TASK3_RUNTIME_PROFILE.abi && proof.descriptor === state.descriptor &&
        proof.helperSha256 === WINDOWS_ATTESTED_SUPERVISOR.sha256 && proof.supervisorSourceSha256 === sha(getWindowsTaskJobSource()) &&
        proof.envPolicy === "credential-task-direct-sanitized-v1" && proof.envSha256 === state.envSha256 &&
        windowsLaunchPathIdentity(proof.cwd) === windowsLaunchPathIdentity(state.selection.paths.taskCwd) &&
        json(proof.args) === json(state.args) && json(proof.credentialPin) === json(state.selection.home.credentialPin) &&
        json(proof.taskPaths) === json(state.binding.taskPaths), "original Task3 process binding differs");
      scope = "credential-binding";
      check(readPreparedSelectedAccountRun(state.prepared).source === inputs.source, "original selected source changed");
      await assertCredentialHomeBindingUnchanged(state.selection.home, state.selection.namespace,
        [state.selection.paths.runRoot, state.selection.paths.taskCwd]); nativeOpen(state);
      scope = "task-paths";
      await assertWindowsTaskPathsBindingUnchanged(state.binding); nativeOpen(state);
      scope = "runtime-package";
      await assertTask3RuntimePackageUnchanged(state.runtimePackage); nativeOpen(state);
      // The closing claim observation in the full scope also supplies the
      // digest. A refresh started before the native checks cannot supply it.
      scope = "original-context";
      if (originalState.refreshing) await originalState.refreshing;
      nativeOpen(state);
      const sharedClaimSha256 = await observeLaunchContext(originalState); nativeOpen(state);
      scope = "shared-claim";
      if (state.sharedClaimSha256) check(sharedClaimSha256 === state.sharedClaimSha256, "original shared capacity or claim changed");
      return { proof, sharedClaimSha256 };
    }).catch(error => {
      if (state.phase !== "stopping" && state.phase !== "stopped") invalidateNative(state, scope);
      throw error;
    });
    state.renewing = reading;
    void reading.then(() => {
      if (state.renewing !== reading) return;
      state.renewing = null;
      state.watch?.rechecked();
    },
      () => { if (state.renewing === reading) state.renewing = null; });
  }
  const renewal = await state.renewing; nativeOpen(state); return renewal;
}
/** A watchdog observation started before a protocol boundary cannot fence the
 * next request. Share only a renewal started after that boundary. */
async function renewNativeAfterBoundary(state: NativeState): Promise<NativeRenewal> {
  if (state.renewing) await state.renewing;
  return renewNative(state);
}
function checkedChallenge(raw: unknown, state: NativeState, accountNonce: string, backendIdentitySha256: string) {
  const keys = ["schema", "launchId", "startupGrantSha256", "policySha256", "connectionId", "processId", "nonce",
    "backendIdentitySha256", "accountNonce", "expiresAtUnixMs"];
  check(exact(raw, keys) && raw.schema === "negi-task3-admission-challenge/1" &&
    raw.launchId === state.fixed.startup.launchId && raw.startupGrantSha256 === state.fixed.startup.grantSha256 &&
    raw.policySha256 === state.fixed.encoding.policySha256 && raw.processId === state.tree.identity.rootPid &&
    raw.backendIdentitySha256 === backendIdentitySha256 && raw.accountNonce === accountNonce &&
    raw.expiresAtUnixMs === state.fixed.original.expiresAtUnixMs && typeof raw.nonce === "string" && /^[a-f0-9]{64}$/.test(raw.nonce) &&
    typeof raw.connectionId === "string" && /^(0|[1-9][0-9]{0,19})$/.test(raw.connectionId) &&
    BigInt(raw.connectionId) <= 0xffffffffffffffffn, "original native Task3 challenge differs");
  return workflowFreeze(raw);
}
/** Uses only the original runtime's private connection and signed inputs. A
 * failed/lost RPC consumes the native scope; no retry or diagnostic recovery. */
async function executeNative(state: NativeState, signal: AbortSignal): Promise<Task3StepOutcome> {
  try { nativeOpen(state); }
  catch (error) {
    if (error instanceof Error && state.stopping) {
      const signedJobZeroConfirmed = await state.stopping.then(() => true, () => false);
      nativeExecutionFailures.set(error, Object.freeze({ stage: "before-thread", invalidatedBy: state.invalidatedBy,
        failedNotice: null, threadRequestIssued: false, turnRequestIssued: false, providerError: null, signedJobZeroConfirmed, remoteCode: null, rpcTimedOut: false }));
    }
    throw error;
  }
  check(TASK3_RUNTIME_PROFILE.modelTurnsEnabled, "native Task3 model execution is held");
  check(state.phase === "recorded" && state.recordedSha256 && !state.turn && signal instanceof AbortSignal && !signal.aborted,
    "native Task3 turn already attempted or stopped");
  state.phase = "executing";
  const observed = state.turn = new Task3NativeTurn(state.fixed.original.request, task3LiveOutputEnabled());
  let stage: NativeExecutionStage = "before-thread";
  let threadRequestIssued = false, turnRequestIssued = false;
  const stop = () => { invalidateNative(state, "abort"); };
  signal.addEventListener("abort", stop, { once: true });
  try {
    // Register before the first await so close/abort also stops a pending RPC.
    if (signal.aborted) stop();
    const pending = original(state.context).inputs.pending;
    const client = { request: async (method: string, params: unknown) => {
      check(method === "thread/start" || method === "turn/start", "native Task3 model RPC unsupported");
      // Adapter construction and thread policy observation are local. The
      // fresh check here fences the corresponding request after both.
      await renewNativeAfterBoundary(state); observed.assertHealthy(); check(!signal.aborted, "native Task3 turn stopped");
      if (method === "turn/start") {
        stage = "turn-start";
        check(state.recordedSha256, "native Task3 admission acknowledgement missing");
        await recordTask3NativeProgress(pending, "turn-requesting", state.recordedSha256);
        nativeOpen(state); observed.assertHealthy(); check(!signal.aborted, "native Task3 turn stopped before sending");
        observed.beginTurn();
        turnRequestIssued = true;
      } else {
        stage = "thread-start";
        threadRequestIssued = true;
      }
      const result = await launchTrace.measure(method === "thread/start" ? "task3-native-thread-rpc" : "task3-native-turn-rpc",
        () => state.transport!.request(method, params));
      // Bind returned IDs before replaying notifications; deep revalidation
      // follows at the owner boundary before the next request/publication.
      nativeOpen(state); observed.assertHealthy(); return result;
    } };
    const fixed = state.fixed, policy = fixed.encoding.policy;
    const adapter = new CodexTask3Adapter(client, fixed.original.config, fixed.original.request,
      fixed.encoding.turnInput.input[0].text, fixed.original.expiresAtUnixMs);
    const threadId = await adapter.startThread();
    stage = "thread-observation";
    observed.bindThread(threadId);
    adapter.observeThread({ threadId, accountRef: fixed.original.accountRef, policySha256: fixed.encoding.policySha256,
      filesystem: policy.filesystem, network: policy.network, tools: policy.tools });
    const turnId = await adapter.startTurn();
    stage = "turn-observation";
    observed.bindTurn(turnId);
    await recordTask3NativeProgress(pending, "turn-acknowledged", hash([threadId, turnId]));
    state.turnAcknowledged = true;
    const outcome = await observed.completion;
    nativeOpen(state); observed.assertHealthy();
    await recordTask3NativeResult(pending, outcome);
    await renewNative(state); observed.assertHealthy(); check(!signal.aborted, "native Task3 turn stopped before publication");
    // Promise/turn completion alone cannot free the shared execution slot.
    // Prove the original owned tree has drained before returning an outcome.
    stage = "termination";
    await stopNative(state);
    stage = "publication";
    await assertTask3RuntimeLaunchContext(state.context);
    observed.assertHealthy();
    return outcome;
  } catch (error) {
    observed.fail();
    const signedJobZeroConfirmed = await stopNative(state).then(() => true, () => false);
    if (error instanceof Error) nativeExecutionFailures.set(error, Object.freeze({ stage,
      invalidatedBy: state.invalidatedBy, failedNotice: observed.failedNotification(), threadRequestIssued, turnRequestIssued, signedJobZeroConfirmed,
      providerError: observed.providerErrorDiagnostic(),
      remoteCode: error instanceof AppServerRemoteError ? error.code : null,
      rpcTimedOut: error instanceof AppServerTimeoutError }));
    throw error;
  } finally { signal.removeEventListener("abort", stop); }
}
async function writeNativeControl(path: string, text: string) {
  check(Buffer.byteLength(text) <= 65_536, "native Task3 control input exceeds bound");
  const file = await open(path, "wx", 0o600);
  try { await file.writeFile(text); await file.sync(); } finally { await file.close(); }
}
/** Diagnostic only. Even a genuine, confirmed startup failure does not settle a
 * workflow or release its shared capacity without a matching terminal record. */
export function inspectTask3NativeLaunchFailure(error: Task3NativeLaunchError) {
  const result = nativeFailures.get(error); check(result, "original native Task3 failure required"); return result;
}
/** Diagnostic classification only, with no raw provider/credential data. */
export function inspectTask3NativeLaunchFailureReason(error: Task3NativeLaunchError) {
  check(nativeFailures.has(error), "original native Task3 failure required");
  const reason = nativeFailureReasons.get(error); check(reason, "original native Task3 failure reason unavailable"); return reason;
}
/** One concrete original launch path: no caller executable, source path, signer,
 * transport, RPC callback or override. It initializes/account-checks/records
 * admission before exposing one fixed approved turn. The package's model hold
 * is checked before any thread request. The private key dies with launch. */
export function launchTask3NativeRuntime(value: Task3RuntimeLaunchContext): Promise<Task3NativeRuntime> {
  check(arguments.length === 1, "Task3 native launch requires one original context");
  let entered = false, concrete: NativeState | null = null, fixedForFailure: SignedInputs | null = null;
  return consumeSignedOriginal(value, async (fixed, key) => {
    entered = true; fixedForFailure = fixed;
    let prepared: PreparedSelectedAccountRun | null = null, state: NativeState | null = null;
    let tree: WindowsProcessTree | null = null, nativeAttempted = false, evidencePath = "", exitProof: NativeExitProof | null = null;
    let stage = "package";
    let spawnCheck: "launch" | "connection" | "progress-record" = "launch";
    try {
      const owner = original(value), inputs = owner.inputs;
      const runtimePackage = await verifyTask3RuntimePackage(); original(value);
      const checkout = await directoryChain(fixed.original.request.cwd);
      const packageDirectory = runtimePackage.directories.find(row => pathIdentity(row.path) === pathIdentity(task3RuntimeLocation().packageRoot));
      check(packageDirectory && !pathsOverlap(task3RuntimeLocation().packageRoot, fixed.original.request.cwd) &&
        !checkout.some(row => row.identity === packageDirectory.identity) &&
        !runtimePackage.directories.some(row => row.identity === checkout[0]!.identity), "Task3 package overlaps checkout");
      await assertSelectedSourceCheckoutDisjoint(inputs.source, task3RuntimeLocation().packageRoot);
      await assertProtectedAccountCheckoutDisjoint(inputs.authority, task3RuntimeLocation().packageRoot);
      original(value);
      stage = "preparing";
      prepared = await prepareSelectedAccountTask3Run(inputs.source); await assertTask3RuntimeLaunchContext(value);
      const selection = readPreparedSelectedAccountRun(prepared);
      check(selection.source === inputs.source, "Task3 original selection differs");
      const paths = { runtime: join(selection.paths.runRoot, "runtime"), evidence: join(selection.paths.runRoot, "evidence"),
        control: join(selection.paths.runRoot, "control") };
      for (const path of Object.values(paths)) { await mkdir(path); original(value); }
      evidencePath = paths.evidence;
      const binding = await captureWindowsTaskPathsBinding(selection.paths.taskCwd, fixed.original.request.cwd,
        paths.runtime, paths.evidence, selection.home.credentialPin); original(value);
      const policyPath = join(paths.control, "policy.json"), grantPath = join(paths.control, "startup.json");
      await writeNativeControl(policyPath, fixed.encoding.policyJson); original(value);
      await writeNativeControl(grantPath, fixed.startup.grantJson); original(value);
      const args = ["--runtime-home", paths.runtime, "--checkout", fixed.original.request.cwd,
        "--policy-path", policyPath, "--policy-sha256", fixed.encoding.policySha256,
        "--launch-grant-path", grantPath, "--launch-grant-sha256", fixed.startup.grantSha256,
        "--issuer-public-key", fixed.startup.issuerPublicKey];
      const env = { CODEX_HOME: selection.paths.codexHome, HOME: paths.runtime, USERPROFILE: paths.runtime,
        TEMP: paths.runtime, TMP: paths.runtime, APPDATA: paths.runtime, LOCALAPPDATA: paths.runtime,
        PATH: "C:\\Windows\\System32;C:\\Windows", SystemRoot: "C:\\Windows", WINDIR: "C:\\Windows" };
      const envSha256 = sha(JSON.stringify(Object.keys(env).sort().map(name => [name, env[name as keyof typeof env]])));
      const descriptor = task3RuntimeDescriptor(fixed.encoding.policy.tools);
      await assertTask3RuntimePackageUnchanged(runtimePackage); await assertTask3RuntimeLaunchContext(value);
      nativeAttempted = true;
      stage = "spawn";
      tree = await WindowsProcessTree.launch({ executable: task3RuntimeLocation().executable, args, cwd: selection.paths.taskCwd,
        env, trustedRoot: paths.evidence, taskRootAttestation: { imageSha256: TASK3_RUNTIME_PROFILE.imageSha256,
          abi: TASK3_RUNTIME_PROFILE.abi, descriptor, credentialPin: selection.home.credentialPin, taskPaths: binding.taskPaths } });
      state = { context: value, fixed, prepared, selection, runtimePackage, paths, binding, args, envSha256, descriptor,
        tree, lease: null, transport: null, rootProbe: null, invalid: false, phase: "initializing", sharedClaimSha256: null, recordedSha256: null,
        watch: null, renewing: null, stopping: null, turn: null, turnAcknowledged: false, invalidatedBy: null,
        samplingTrace: new Task3NativeSamplingTrace() };
      const live = state;
      concrete = live;
      let owned = nativeByContext.get(value); if (!owned) nativeByContext.set(value, owned = new Set()); owned.add(live);
      spawnCheck = "connection";
      live.lease = bindWindowsRootConnection(tree, live, tree.child.stdout, tree.child.stdin);
      tree.child.stderr.on("data", (chunk: Buffer) => {
        if (!live.samplingTrace.observe(chunk)) invalidateNative(live, "stderr-limit");
      });
      live.transport = new AppServerTransport(tree.child.stdout, tree.child.stdin, { timeoutMs: 12_000, maxLineBytes: 2 * 1024 * 1024,
        onClose: () => { if (live.phase !== "stopping" && live.phase !== "stopped") invalidateNative(live, "transport-close"); },
        onUnknownMessage: () => invalidateNative(live, "unknown-frame"), onServerRequest: () => invalidateNative(live, "server-request"),
        onNotification: (method, params) => {
          if (isPassiveInitializationNotice(method, params)) return;
          if (live.turn && live.phase === "executing") {
            try { live.turn.notification(method, params); } catch { invalidateNative(live, "invalid-turn-notification"); }
          } else invalidateNative(live, "unexpected-notification");
        } });
      live.watch = startOwnedScopeWatchdog(() => renewNative(live), () => invalidateNative(live));
      void tree.exited.then(() => { if (live.phase !== "stopping" && live.phase !== "stopped") invalidateNative(live, "process-exit"); });
      const { proof: openedProof } = await renewNative(live);
      spawnCheck = "progress-record";
      await recordTask3NativeProgress(inputs.pending, "process-bound", json({ identity: tree.identity,
        evidenceRoot: paths.evidence, rootProofSha256: hash(openedProof) }));
      nativeOpen(live);
      stage = "initialize";
      const init = await launchTrace.measure("task3-native-initialize-rpc", () =>
        live.transport!.request("initialize", { clientInfo: { name: "negi_task3_runtime", version: "1" },
          capabilities: { experimentalApi: false } }));
      assertAccountInitialization(init, descriptor, paths.runtime);
      await renewNativeAfterBoundary(live);
      live.transport.notify("initialized", {}); nativeOpen(live);
      // The original factory generates this nonce and observes the response on
      // its one bound child pipe. Neither caller data nor cached account/read counts.
      const accountNonce = randomBytes(32).toString("hex");
      stage = "identity";
      const identity = await launchTrace.measure("task3-native-account-identity-rpc", () =>
        live.transport!.request("account/identity/read", { nonce: accountNonce }));
      const accountId = parseAccountIdentityResponse(identity, accountNonce);
      const accountRef = await inputs.authority.derive("openai", accountId);
      check(accountRef === inputs.source.accountRef && accountRef === fixed.original.accountRef, "Task3 backend account differs");
      const backendIdentitySha256 = sha(Buffer.concat([Buffer.from("negi-task3-backend-account/1\0"), Buffer.from(accountId)]));
      stage = "challenge";
      // This request only advances the original child's nonce exchange. Prove
      // the live pipe here and authenticate the full scope before signing.
      check(await launchTrace.measure("task3-native-root-probe", () => probeNativeRoot(live)),
        "original Task3 challenge connection unavailable");
      nativeOpen(live);
      const challenge = checkedChallenge(await launchTrace.measure("task3-native-admission-challenge-rpc", () =>
        live.transport!.request("task3/admission/challenge", {})), live, accountNonce, backendIdentitySha256);
      // Start the full check after the challenge. Signing and issuing the
      // acceptance RPC below have no asynchronous boundary between them.
      const { proof, sharedClaimSha256 } = await renewNativeAfterBoundary(live);
      live.sharedClaimSha256 = sharedClaimSha256;
      // All hash references below are derived here from authenticated originals;
      // no signing function accepts references from HTTP, a model or a callback.
      const payload = json({ ...challenge, schema: "negi-task3-execution-admission/1",
        configSha256: fixed.original.config.configSha256, requestSha256: fixed.encoding.policy.requestSha256,
        claimId: fixed.original.request.claimId, accountRef, sourceRef: fixed.original.sourceRef,
        authorityRef: fixed.original.authorityRef, rootProofSha256: hash(proof), sharedClaimSha256, maxTurns: 1 });
      check(Buffer.byteLength(payload) <= 8192, "Task3 execution admission exceeds bound"); nativeOpen(live);
      const signature = sign(null, Buffer.from("negi-task3-execution-admission/1\n" + payload), key).toString("hex");
      const expected = sha(Buffer.concat([Buffer.from("negi-task3-recorded-admission/1\0" + payload), Buffer.from([0]), Buffer.from(signature)]));
      nativeOpen(live);
      stage = "accept";
      const recorded = await launchTrace.measure("task3-native-admission-accept-rpc", () =>
        live.transport!.request("task3/admission/accept", { payload, signature }));
      check(exact(recorded, ["schema", "admissionSha256", "recorded", "executionEnabled"]) &&
        recorded.schema === "negi-task3-recorded-admission/1" && recorded.admissionSha256 === expected &&
        recorded.recorded === true && recorded.executionEnabled === TASK3_RUNTIME_PROFILE.modelTurnsEnabled, "Task3 native admission acknowledgement differs");
      live.recordedSha256 = expected;
      const session: Task3NativeRuntime = Object.freeze({ schema: "negi-task3-native-runtime/1" as const,
        inspect(this: Task3NativeRuntime) { const own = nativeSessions.get(this); check(own, "original Task3 native runtime required");
          return Object.freeze({ admissionRecorded: own.recordedSha256 !== null,
            executionEnabled: TASK3_RUNTIME_PROFILE.modelTurnsEnabled && !own.invalid && own.phase === "recorded", stopped: own.phase === "stopped",
            providerError: own.turn?.providerErrorDiagnostic() ?? null, samplingTrace: own.samplingTrace.snapshot() }); },
        execute(this: Task3NativeRuntime, signal: AbortSignal) {
          const own = nativeSessions.get(this); check(own, "original Task3 native runtime required"); return executeNative(own, signal);
        },
        liveCommandOutput(this: Task3NativeRuntime) {
          const own = nativeSessions.get(this); check(own, "original Task3 native runtime required");
          return own.phase === "executing" && !own.invalid && own.turnAcknowledged ? own.turn?.liveCommandOutput() ?? null : null;
        },
        requestInterrupt(this: Task3NativeRuntime) {
          const own = nativeSessions.get(this); check(own, "original Task3 native runtime required"); return requestNativeInterrupt(own);
        },
        stop(this: Task3NativeRuntime) { const own = nativeSessions.get(this); check(own, "original Task3 native runtime required"); return stopNative(own); } });
      nativeSessions.set(session, live); return session;
    } catch (cause) {
      const reason = failureReason(value, cause);
      // Capture only the fixed check name before shutdown. Never include native errors or paths.
      const failureCheck = state?.invalidatedBy ?? spawnCheck;
      if (state) { try {
        const stopped = await stopNative(state);
        if (state.tree.identity.schema === "negi-windows-job/2") exitProof = { tree: state.tree,
          identity: workflowFreeze(structuredClone(state.tree.identity)), evidenceRoot: state.paths.evidence,
          receipt: stopped.receipt, exitEvidenceSha256: stopped.exitEvidenceSha256 };
      } catch {} }
      else if (tree) { try {
        const receipt = await tree.stop(15_000), exit = await readProcessTreeExitEvidence(evidencePath, tree.identity);
        if (tree.identity.schema === "negi-windows-job/2" && exit && json(exit.receipt) === json(receipt)) exitProof = { tree,
          identity: workflowFreeze(structuredClone(tree.identity)), evidenceRoot: evidencePath,
          receipt, exitEvidenceSha256: exit.sha256 };
      } catch {} }
      const jobZero = exitProof !== null;
      const error = new Task3NativeLaunchError();
      nativeFailures.set(error, Object.freeze({ nativeSpawnAttempted: nativeAttempted, signedJobZeroConfirmed: jobZero,
        terminationConfirmed: !nativeAttempted || jobZero, retainedRun: prepared !== null, executionEnabled: false as const,
        stage, ...(stage === "spawn" ? { spawnCheck: failureCheck } : {}),
        remoteCode: cause instanceof AppServerRemoteError ? cause.code : null }));
      nativeFailureReasons.set(error, reason);
      retainNativeStartupFailure(error, value, fixed, stage, nativeAttempted, exitProof);
      throw error;
    }
  }, async session => {
    const live = nativeSessions.get(session);
    check(live, "original Task3 native runtime required");
    // The closing renewal starts after the child's acknowledgement. It
    // authenticates the native scope and the original launch inputs together
    // before the session can be returned to the caller.
    await renewNativeAfterBoundary(live); nativeOpen(live); live.phase = "recorded";
  }).catch(async error => {
    // Closing failure must drain the concrete child before rejecting its caller.
    if (!entered) throw error;
    const reason = failureReason(value, error);
    const owned = concrete ? [concrete] : [];
    const stopped = await Promise.allSettled(owned.map(stopNative));
    if (nativeFailures.has(error)) throw error;
    const failure = new Task3NativeLaunchError();
    const confirmed = owned.length > 0 && stopped.every(result => result.status === "fulfilled");
    const exitProof = confirmed && concrete ? { tree: concrete.tree, identity: workflowFreeze(structuredClone(concrete.tree.identity)),
      evidenceRoot: concrete.paths.evidence, receipt: (stopped[0] as PromiseFulfilledResult<Awaited<ReturnType<typeof stopNative>>>).value.receipt,
      exitEvidenceSha256: (stopped[0] as PromiseFulfilledResult<Awaited<ReturnType<typeof stopNative>>>).value.exitEvidenceSha256 } : null;
    nativeFailures.set(failure, Object.freeze({ nativeSpawnAttempted: owned.length > 0,
      signedJobZeroConfirmed: confirmed, terminationConfirmed: confirmed || owned.length === 0,
      retainedRun: owned.length > 0, executionEnabled: false as const, stage: "scope-revalidation", remoteCode: null }));
    nativeFailureReasons.set(failure, reason);
    retainNativeStartupFailure(failure, value, fixedForFailure, "scope-revalidation", owned.length > 0, exitProof);
    throw failure;
  });
}
