// Managed-login onboarding only. This metadata observation never grants Task
// dispatch, model execution, settlement or a retry of an unknown result.
import { createHash, randomBytes } from "node:crypto";
import { mkdir, lstat, open } from "node:fs/promises";
import { join, resolve } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readManagedSubscriptionSource, prepareConnectionRoot, type ManagedSubscriptionSource } from "./codexSubscription.ts";
import { openProtectedAccountReferenceAuthority, type ProtectedAccountReferenceAuthority } from "./protectedAccountReference.ts";
import { openSelectedAccountSource, type SelectedAccountSource } from "./selectedAccountSource.ts";
import { directoryChain, assertDirectoryChain, pathsOverlap, pathIdentity } from "../master/accountCandidatePaths.ts";
import { ACCOUNT_RUNTIME_PROFILE, accountRuntimeLocation, assertExternalAccountRuntimeDisjoint, verifyAccountRuntimePackage,
  assertAccountRuntimePackageUnchanged } from "../master/accountRuntimePackage.ts";
import { captureCredentialHomeBinding, assertCredentialHomeBindingUnchanged } from "../master/credentialHomeBinding.ts";
import { WindowsProcessTree, bindWindowsRootConnection, verifyWindowsRootConnection,
  revokeWindowsRootConnection, readProcessTreeExitEvidence } from "../master/windowsProcessTree.ts";
import { WINDOWS_ATTESTED_SUPERVISOR, verifyWindowsSupervisorImage, windowsLaunchPathIdentity } from "../master/windowsRootAttestation.ts";
import { windowsJobSource } from "../master/windowsJobSource.ts";
import { AppServerTransport, AppServerRemoteError } from "../master/appServerTransport.ts";
import { assertAccountInitialization, parseAccountIdentityResponse, isPassiveInitializationNotice } from "../master/accountIdentityResponse.ts";

const exec = promisify(execFile), sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const authorityRoot = "D:\\NegiTeamsData\\account-reference";
const authorityMarker = '{"schema":"negi-managed-account-authority/1"}\n';
const enrollmentSchema = "negi-managed-account-enrollment/1" as const;
export interface ManagedAccountEnrollment { readonly schema: typeof enrollmentSchema }
const enrollments = new WeakMap<object, { authority: ProtectedAccountReferenceAuthority; source: SelectedAccountSource;
  assertAuthorityUnchanged(): Promise<void>;
  evidence: Readonly<{ descriptor: string; rootPid: number; signedJobZero: true; exitEvidenceSha256: string }> }>();
const enrollmentOwners = new Map<string, { active: boolean; terminationUnconfirmed: boolean }>();
export interface SavedManagedSubscriptionSelection { readonly schema: "negi-saved-managed-selection/1" }
const savedSelections = new WeakMap<object, { root: string; assertUnchanged(): Promise<void>; matches(value: string): boolean }>();

/** Read existing nonsecret metadata only. This does not prepare a home, read
 * credentials, create an authority or recover a process-local enrollment. */
export async function readSavedManagedSubscriptionSelection(root: string): Promise<SavedManagedSubscriptionSelection | null> {
  if (process.platform !== "win32") return null;
  root = resolve(root);
  if (!/^D:\\/i.test(root)) throw Error("Saved connection requires its D drive home");
  let chain: Awaited<ReturnType<typeof directoryChain>>, selection: Awaited<ReturnType<typeof boundedFile>>;
  try { chain = await directoryChain(root); selection = await boundedFile(join(root, "selection.json"), 8192); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
  const marker = await boundedFile(join(root, "connection-owner.json"), 128);
  if (marker.bytes.toString("utf8") !== '{"schema":"negi-codex-connection-home/1"}\n') throw Error("Saved connection owner invalid");
  const text = selection.bytes.toString("utf8"), value = JSON.parse(text);
  if (!Buffer.from(text).equals(selection.bytes) || !value || typeof value !== "object" || Array.isArray(value) ||
    Object.keys(value).sort().join() !== "accountRef,authorityRef,referenceVersion,schema,sourceId,version" ||
    value.schema !== "negi-selected-account-source/1" || value.sourceId !== "managed-codex-subscription" || value.version !== 1 ||
    value.referenceVersion !== "protected-account-v1" || typeof value.authorityRef !== "string" || !/^authority-[a-f0-9]{64}$/.test(value.authorityRef) ||
    typeof value.accountRef !== "string" || !/^account-[a-f0-9]{64}$/.test(value.accountRef)) throw Error("Saved connection selection invalid");
  let invalid = false;
  const assertUnchanged = async () => {
    if (invalid) throw Error("Saved connection invalidated");
    try {
      await assertDirectoryChain(root, chain);
      for (const [name, pin, limit] of [["connection-owner.json", marker, 128], ["selection.json", selection, 8192]] as const) {
        const fresh = await boundedFile(join(root, name), limit);
        if (fresh.identity !== pin.identity || fresh.sha256 !== pin.sha256) throw Error("Saved connection changed");
      }
      await assertDirectoryChain(root, chain);
    } catch (error) { invalid = true; throw error; }
  };
  await assertUnchanged();
  const capability: SavedManagedSubscriptionSelection = Object.freeze({ schema: "negi-saved-managed-selection/1" });
  savedSelections.set(capability, { root, assertUnchanged, matches: next => next === text });
  return capability;
}

export async function assertSavedManagedSubscriptionSelection(value: SavedManagedSubscriptionSelection, root: string, selection?: string) {
  const saved = value && typeof value === "object" ? savedSelections.get(value) : undefined;
  if (!saved || saved.root !== resolve(root)) throw Error("Original saved connection required");
  await saved.assertUnchanged();
  if (selection !== undefined && !saved.matches(selection)) throw Error("Saved account differs; explicit reconciliation required");
}
export function assertManagedEnrollmentAvailable(root: string) {
  const state = enrollmentOwners.get(pathIdentity(root));
  if (state?.active || state?.terminationUnconfirmed) throw Error("Managed account observation is busy or termination is unconfirmed");
}
// A supervisor error can contain local paths and child stderr. Expose only
// fixed categories, independently of whether a signed exit was observed.
export function enrollmentLaunchStage(error: unknown) {
  if (!(error instanceof Error)) return "launch";
  if (error.message === "Job supervisor startup timed out") return "launch-timeout";
  if (error.message.startsWith("Job supervisor exited before containment")) return "launch-early-exit";
  if (error.message === "Job supervisor channel closed before containment") return "launch-channel";
  if (error.message === "Fixed Windows supervisor image changed; revalidation required") return "launch-image";
  return "launch";
}

export class ManagedAccountEnrollmentError extends Error {
  constructor(readonly stage: string, readonly terminationConfirmed: boolean, readonly remoteCode: number | null) {
    super("Managed account enrollment unavailable");
  }
}
/** Only original completed native onboarding supplies these capabilities.
 * Public selection/status JSON is not accepted here. */
export async function readManagedAccountEnrollment(value: ManagedAccountEnrollment) {
  const state = value && typeof value === "object" ? enrollments.get(value) : undefined;
  if (!state) throw Error("Original managed account enrollment required");
  await state.assertAuthorityUnchanged(); await state.source.assertUnchanged(); await state.assertAuthorityUnchanged();
  return Object.freeze({ authority: state.authority, source: state.source });
}
export function inspectManagedAccountEnrollment(value: ManagedAccountEnrollment) {
  const state = value && typeof value === "object" ? enrollments.get(value) : undefined;
  if (!state) throw Error("Original managed account enrollment required");
  return state.evidence;
}
function identity(s: { dev: bigint; ino: bigint; size: bigint; nlink: bigint; mtimeNs: bigint; ctimeNs: bigint }) {
  return [s.dev, s.ino, s.size, s.nlink, s.mtimeNs, s.ctimeNs].join(":");
}
async function boundedFile(path: string, limit: number) {
  const chain = await directoryChain(join(path, "..")), before = await lstat(path, { bigint: true });
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1n || before.size > BigInt(limit)) throw Error("Managed metadata identity invalid");
  const file = await open(path, "r");
  try {
    if (identity(before) !== identity(await file.stat({ bigint: true }))) throw Error("Managed metadata changed");
    const buffer = Buffer.alloc(limit + 1); let length = 0;
    while (length < buffer.length) { const r = await file.read(buffer, length, buffer.length - length, length); if (!r.bytesRead) break; length += r.bytesRead; }
    const bytes = Buffer.from(buffer.subarray(0, length));
    if (bytes.length > limit || BigInt(bytes.length) !== before.size || identity(before) !== identity(await file.stat({ bigint: true })) ||
      identity(before) !== identity(await lstat(path, { bigint: true }))) throw Error("Managed metadata changed");
    await assertDirectoryChain(join(path, ".."), chain);
    return Object.freeze({ bytes, identity: identity(before), sha256: sha(bytes) });
  } finally { await file.close(); }
}
async function publishNew(path: string, bytes: string | Buffer) {
  const f = await open(path, "wx", 0o600);
  try { await f.writeFile(bytes); await f.sync(); } finally { await f.close(); }
}
async function protectedAuthority(sourceRoot: string, existingOnly = false) {
  if (process.platform !== "win32" || pathsOverlap(sourceRoot, authorityRoot)) throw Error("Managed authority scope invalid");
  const parent = "D:\\NegiTeamsData"; await directoryChain(parent);
  let fresh = false;
  if (!existingOnly) try { await mkdir(authorityRoot); fresh = true; } catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
  await directoryChain(authorityRoot);
  if (fresh) {
    const { stdout } = await exec("C:\\Windows\\System32\\whoami.exe", ["/user", "/fo", "csv", "/nh"], { windowsHide: true });
    const sid = stdout.match(/S-1-5-21-\d+-\d+-\d+-\d+/)?.[0]; if (!sid) throw Error("Managed authority owner unavailable");
    await exec("C:\\Windows\\System32\\icacls.exe", [authorityRoot, "/inheritance:r", "/grant:r", `*${sid}:(OI)(CI)F`, "*S-1-5-18:(OI)(CI)F"], { windowsHide: true });
    // Newly generated local authority material only. No Codex credential or
    // existing server key is copied or adopted. The marker commits creation last.
    await publishNew(join(authorityRoot, "server-signing-key"), randomBytes(32));
    await publishNew(join(authorityRoot, "reference-secret"), randomBytes(32).toString("hex"));
    await publishNew(join(authorityRoot, "owner.json"), authorityMarker);
  }
  const marker = await boundedFile(join(authorityRoot, "owner.json"), 128);
  if (marker.bytes.toString("utf8") !== authorityMarker) throw Error("Managed authority owner invalid");
  const secret = await boundedFile(join(authorityRoot, "reference-secret"), 64);
  if (!/^[a-f0-9]{64}$/.test(secret.bytes.toString("utf8"))) throw Error("Managed authority secret invalid");
  let authority: ProtectedAccountReferenceAuthority;
  try { authority = await openProtectedAccountReferenceAuthority({ root: authorityRoot, secret: secret.bytes.toString("utf8"),
    excludedRoots: [sourceRoot, accountRuntimeLocation().applicationRoot] }); }
  finally { secret.bytes.fill(0); }
  let invalid = false;
  const assertUnchanged = async () => {
    if (invalid) throw Error("Managed authority metadata invalidated");
    try {
      for (const [name, pin, limit] of [["owner.json", marker, 128], ["reference-secret", secret, 64]] as const) {
        const fresh = await boundedFile(join(authorityRoot, name), limit);
        try { if (fresh.identity !== pin.identity || fresh.sha256 !== pin.sha256) throw Error("Managed authority metadata changed"); }
        finally { fresh.bytes.fill(0); }
      }
      await authority.assertUnchanged();
      if (invalid) throw Error("Managed authority metadata invalidated");
    } catch { invalid = true; throw Error("Managed authority metadata invalidated"); }
  };
  await assertUnchanged();
  return Object.freeze({ authority, assertUnchanged });
}

/** One original managed-source operation. Callers cannot choose paths, image,
 * account ID, nonce, transport, backend endpoint or signer. */
export async function enrollManagedSubscriptionAccount(value: ManagedSubscriptionSource, restoreOnly = false): Promise<{ enrollment: ManagedAccountEnrollment; selectionRef: string }> {
  const managed = readManagedSubscriptionSource(value);
  if (restoreOnly !== !!managed.savedSelection) throw Error("Original saved selection handoff required");
  if (managed.savedSelection) await assertSavedManagedSubscriptionSelection(managed.savedSelection, managed.root);
  assertManagedEnrollmentAvailable(managed.root);
  try { assertExternalAccountRuntimeDisjoint(managed.root, authorityRoot); }
  catch { throw new ManagedAccountEnrollmentError("package", true, null); }
  const ownership = { active: true, terminationUnconfirmed: false };
  enrollmentOwners.set(pathIdentity(managed.root), ownership);
  let stage = "source", tree: WindowsProcessTree | null = null, transport: AppServerTransport | null = null;
  let nativeAttempted = false, zero = false, invalid = false, exitEvidenceSha256: string | null = null;
  let stopPromise: Promise<void> | null = null, evidence = "";
  const alive = () => { managed.assertActive(); if (invalid || managed.signal.aborted) throw Error("Managed source closed"); };
  const stop = () => {
    const owned = tree;
    if (!owned) return Promise.resolve();
    return stopPromise ??= Promise.resolve().then(async () => {
      const receipt = await owned.stop(15_000), exit = await readProcessTreeExitEvidence(evidence, owned.identity);
      if (!exit || JSON.stringify(exit.receipt) !== JSON.stringify(receipt)) throw Error("Managed observation termination unconfirmed");
      zero = true; exitEvidenceSha256 = exit.sha256; transport?.close();
    });
  };
  const invalidate = () => { if (invalid) return; invalid = true; transport?.close(Error("Managed observation revoked")); void stop().catch(() => {}); };
  const deadline = setTimeout(invalidate, 90_000); deadline.unref();
  const aborted = () => invalidate(); managed.signal.addEventListener("abort", aborted, { once: true });
  try {
    alive(); await prepareConnectionRoot(managed.root, !!managed.savedSelection); alive();
    const rootChain = await directoryChain(managed.root), markerPath = join(managed.root, "connection-owner.json");
    const marker = await boundedFile(markerPath, 128);
    if (marker.bytes.toString("utf8").trim() !== '{"schema":"negi-codex-connection-home/1"}') throw Error("Managed home owner invalid");
    stage = "authority";
    const authorityState = await protectedAuthority(managed.root, !!managed.savedSelection), authority = authorityState.authority; alive();
    stage = "package"; const runtimePackage = await verifyAccountRuntimePackage(); alive();
    // Check before reserving a run so an OS update does not look like a lost child.
    stage = "supervisor-image"; await verifyWindowsSupervisorImage(); alive();
    stage = "workspace";
    const runs = join(managed.root, "runs");
    try { await mkdir(runs); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
    await directoryChain(runs); alive();
    const run = join(runs, "enroll-" + randomBytes(16).toString("hex")); await mkdir(run);
    const cwd = join(run, "cwd"), output = join(run, "out"), home = join(managed.root, "home");
    await mkdir(cwd); await mkdir(output); evidence = output; alive();
    const homeBinding = await captureCredentialHomeBinding(home, managed.root, [cwd, output]); alive();
    const env = { CODEX_HOME: home, HOME: output, USERPROFILE: output, TEMP: output, TMP: output, APPDATA: output, LOCALAPPDATA: output,
      PATH: "C:\\Windows\\System32;C:\\Windows", SystemRoot: "C:\\Windows", WINDIR: "C:\\Windows" };
    const envSha256 = sha(JSON.stringify(Object.keys(env).sort().map(k => [k, env[k as keyof typeof env]])));
    const supervisorSourceSha256 = sha(windowsJobSource);
    const owner = Object.freeze({ managedEnrollment: true });
    nativeAttempted = true; stage = "launch";
    tree = await WindowsProcessTree.launch({ executable: accountRuntimeLocation().executable, args: [...ACCOUNT_RUNTIME_PROFILE.args],
      cwd, env, trustedRoot: output, signal: managed.signal, rootAttestation: { imageSha256: ACCOUNT_RUNTIME_PROFILE.imageSha256,
        abi: ACCOUNT_RUNTIME_PROFILE.abi, descriptor: ACCOUNT_RUNTIME_PROFILE.descriptor, credentialPin: homeBinding.credentialPin } });
    stage = "bind";
    const ownedTree = tree;
    const lease = bindWindowsRootConnection(ownedTree, owner, ownedTree.child.stdout, ownedTree.child.stdin);
    let stderrBytes = 0;
    ownedTree.child.stderr.on("data", bytes => { stderrBytes += bytes.length; if (stderrBytes > 65_536) invalidate(); });
    transport = new AppServerTransport(ownedTree.child.stdout, ownedTree.child.stdin, { timeoutMs: 20_000, maxLineBytes: 8192,
      onClose: () => { if (!stopPromise) invalidate(); }, onUnknownMessage: invalidate, onServerRequest: invalidate,
      onNotification: (method, params) => { if (!isPassiveInitializationNotice(method, params)) invalidate(); } });
    const guard = async () => {
      alive(); await assertDirectoryChain(managed.root, rootChain); alive();
      const freshMarker = await boundedFile(markerPath, 128);
      if (freshMarker.identity !== marker.identity || freshMarker.sha256 !== marker.sha256) throw Error("Managed home owner changed");
      await authorityState.assertUnchanged(); alive();
      await assertCredentialHomeBindingUnchanged(homeBinding, managed.root, [cwd, output]); alive();
      await assertAccountRuntimePackageUnchanged(runtimePackage); alive();
      const proof = await verifyWindowsRootConnection(lease, owner, ownedTree.child.stdout, ownedTree.child.stdin); alive();
      if (!proof || proof.schema !== "negi-windows-root-launch/3" || proof.id !== ownedTree.identity.id ||
        proof.rootPid !== ownedTree.identity.rootPid || proof.supervisorPid !== ownedTree.identity.supervisorPid || proof.parentPid !== process.pid ||
        proof.imageSha256 !== ACCOUNT_RUNTIME_PROFILE.imageSha256 || proof.imageSizeBytes !== ACCOUNT_RUNTIME_PROFILE.imageSizeBytes ||
        windowsLaunchPathIdentity(proof.imagePath) !== windowsLaunchPathIdentity(accountRuntimeLocation().executable) ||
        proof.abi !== ACCOUNT_RUNTIME_PROFILE.abi || proof.descriptor !== ACCOUNT_RUNTIME_PROFILE.descriptor ||
        proof.supervisorSourceSha256 !== supervisorSourceSha256 || proof.helperSha256 !== WINDOWS_ATTESTED_SUPERVISOR.sha256 ||
        proof.envPolicy !== "credential-direct-sanitized-v1" || proof.envSha256 !== envSha256 ||
        pathIdentity(proof.cwd) !== pathIdentity(cwd) || JSON.stringify(proof.args) !== JSON.stringify(ACCOUNT_RUNTIME_PROFILE.args) ||
        JSON.stringify(proof.credentialPin) !== JSON.stringify(homeBinding.credentialPin)) throw Error("Managed original process differs");
    };
    stage = "launch-proof";
    await guard(); stage = "initialize";
    const initialized = await transport.request("initialize", { clientInfo: { name: "negi_managed_account", version: "1" }, capabilities: { experimentalApi: false } });
    assertAccountInitialization(initialized, ACCOUNT_RUNTIME_PROFILE.descriptor, home); await guard();
    transport.notify("initialized", {}); await guard();
    stage = "identity"; const nonce = randomBytes(32).toString("hex");
    const accountId = parseAccountIdentityResponse(await transport.request("account/identity/read", { nonce }), nonce);
    await guard(); const accountRef = await authority.derive("openai", accountId); await guard();
    stage = "stop"; revokeWindowsRootConnection(lease, owner); await stop();
    // Stopping has completed before publishing a selection. Recheck the exact
    // managed source/key/package without attempting to revive a closed pipe.
    alive(); await assertDirectoryChain(managed.root, rootChain);
    await assertCredentialHomeBindingUnchanged(homeBinding, managed.root, [cwd, output]); await authorityState.assertUnchanged();
    await assertAccountRuntimePackageUnchanged(runtimePackage); alive();
    stage = "selection";
    const selection = JSON.stringify({ schema: "negi-selected-account-source/1", sourceId: "managed-codex-subscription", version: 1,
      referenceVersion: authority.referenceVersion, authorityRef: authority.authorityRef, accountRef }) + "\n";
    const selectionPath = join(managed.root, "selection.json");
    if (managed.savedSelection) await assertSavedManagedSubscriptionSelection(managed.savedSelection, managed.root, selection);
    else try { await publishNew(selectionPath, selection); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST" || (await boundedFile(selectionPath, 8192)).bytes.toString("utf8") !== selection)
        throw Error("Existing selection differs; explicit reconciliation required");
    }
    alive();
    const source = await openSelectedAccountSource({ root: managed.root, authority,
      excludedRoots: [authorityRoot, accountRuntimeLocation().applicationRoot] });
    await authorityState.assertUnchanged(); await source.assertUnchanged(); alive();
    // The selected-source opener captures its own pin. It must still describe
    // the same credentials whose backend identity was observed above.
    await assertCredentialHomeBindingUnchanged(homeBinding, managed.root, [cwd, output]); alive();
    if (!zero || !exitEvidenceSha256) throw Error("Original managed exit evidence unavailable");
    if (source.accountRef !== accountRef) throw Error("Selected account differs from observed backend identity");
    if (managed.savedSelection) { await assertSavedManagedSubscriptionSelection(managed.savedSelection, managed.root, selection); alive(); }
    const enrollment = Object.freeze({ schema: enrollmentSchema });
    enrollments.set(enrollment, { authority, source, assertAuthorityUnchanged: authorityState.assertUnchanged,
      evidence: Object.freeze({ descriptor: ACCOUNT_RUNTIME_PROFILE.descriptor,
      rootPid: ownedTree.identity.rootPid, signedJobZero: true, exitEvidenceSha256 }) });
    return Object.freeze({ enrollment, selectionRef: source.sourceRef });
  } catch (error) {
    try { await stop(); } catch { /* retained original evidence; no retry */ }
    if (stage === "launch") stage = enrollmentLaunchStage(error);
    if (nativeAttempted && !zero) ownership.terminationUnconfirmed = true;
    throw new ManagedAccountEnrollmentError(stage, !nativeAttempted || zero, error instanceof AppServerRemoteError ? error.code : null);
  } finally { ownership.active = false; clearTimeout(deadline); managed.signal.removeEventListener("abort", aborted); transport?.close(); }
}
